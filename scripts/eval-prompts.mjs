#!/usr/bin/env node
// Evaluates the STAGING prompt version against a fixed scenario set using the
// live OpenAI API, then writes data/eval-reports/<timestamp>.json.
// Compiles src/lib TS into a node_modules/.cache scratch dir (same pattern as
// build-knowledge.mjs) — no new dependencies.
// Exit 0 = staging evaluated and all scenarios pass (or no staging: nothing to
// do); 1 = one or more scenario checks failed.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const SRC = path.join(ROOT, "src");
const SCRATCH = path.join(ROOT, "node_modules", ".cache", "eval-prompts");
const TSCONFIG = path.join(SCRATCH, "tsconfig.eval.json");
const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
// Must match the production route (src/app/api/chat/route.ts): the eval
// measures the same pipeline, and small models legitimately emit one tool
// call per turn (get_carousel, then one write per round).
const MAX_TOOL_ITERATIONS = 8;
const SCENARIO_TIMEOUT_MS = 240_000;
const SCRATCH_PREFIX = "EVAL-SCRATCH-";

// skip = checks not applicable to a scenario's shape, not weakened checks.
// single-cta + designed-ending as a pair measure the DESIGNED CAROUSEL ENDING
// (spec §4 checklist); a single utility slide (v9-voice) or a caption-only
// run has no carousel ending to measure. Same principle as the existing
// distinctive-asset skip for caption-cta.
const SCENARIOS = [
  { name: "hook-arc", message: "Create a 3-slide carousel for freelancers about why morning routines beat late-night hustle. Use the brand colors. Bold hooks.", skip: [] },
  { name: "caption-cta", message: "Write an Instagram caption and exactly 5 hashtags for this carousel, then save them.", skip: ["distinctive-asset"] },
  { name: "v9-voice", message: "Add one slide about building consistent habits without hype words.", skip: ["single-cta"] },
];

// V9 banned register (validator check V9), from ../docs/audience-vocabulary.md
// under the heading "Banned register (enforced — V9)". The doc writes
// "transform/transformation" and "mindful(ness)" in shorthand; expanded here
// into the concrete banned terms.
const BANNED = [
  { term: "journey" },
  { term: "wellness" },
  { term: "transform" },
  { term: "transformation" },
  { term: "holistic" },
  { term: "mindful" },
  { term: "mindfulness" },
  { term: "self-care" },
  { term: "elevate" },
  { term: "unlock" },
  { term: "empower" },
  { term: "rejuvenate" },
  { term: "bliss" },
  { term: "zen" },
  { term: "vibes" },
  { term: "best self" },
];

const CTA_RE = /follow|save|share|comment|dm me|link in bio|join|book|sign up|start today|get started|learn more|swipe/gi;

function bannedRegex(term) {
  // Word-boundary match so "zen" doesn't fire inside "citizen", etc.
  return new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
}

function distinctCtaCount(text) {
  const matches = text.match(CTA_RE) ?? [];
  return new Set(matches.map((m) => m.toLowerCase())).size;
}

// --- Key from env or .env.local (same parsing as verify-chat.mjs) ---
function loadDotEnv(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, "utf-8").split("\n")) {
    const m = line.match(/^(?:export\s+)?([A-Z0-9_]+)=("([^"]*)"|'([^']*)'|(.*))$/);
    if (m) out[m[1]] = (m[3] ?? m[4] ?? m[5] ?? "").trim();
  }
  return out;
}

// --- Compile src/lib TS into the scratch dir ---
rmSync(SCRATCH, { recursive: true, force: true });
mkdirSync(SCRATCH, { recursive: true });
writeFileSync(TSCONFIG, JSON.stringify({
  compilerOptions: {
    module: "commonjs",
    target: "es2022",
    esModuleInterop: true,
    skipLibCheck: true,
    baseUrl: SRC,
    paths: { "@/*": ["*"] },
    rootDir: SRC,
    outDir: SCRATCH,
  },
  files: [
    "lib/prompts.ts",
    "lib/ai-tools.ts",
    "lib/chat-system-prompt.ts",
    "lib/brand.ts",
    "lib/plugins.ts",
    "lib/knowledge.ts",
    "lib/ai-config.ts",
    "lib/carousels.ts",
    "lib/chat-session.ts",
  ].map((f) => path.join(SRC, f)),
}));
try {
  execFileSync("npx", ["tsc", "-p", TSCONFIG], { cwd: ROOT, stdio: "pipe" });
} catch (e) {
  console.error("tsc compile failed:");
  console.error(e.stdout?.toString() ?? "");
  console.error(e.stderr?.toString() ?? "");
  process.exit(1);
}

const require = createRequire(import.meta.url);
// Compiled CJS output keeps "@/…" specifiers (tsc rewrites nothing at
// runtime) — resolve them into the scratch dir, which mirrors src/ via
// rootDir. Type-only "@/" imports are elided by tsc and never reach this.
{
  const Module = require("node:module");
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (request.startsWith("@/")) request = path.join(SCRATCH, request.slice(2));
    return origResolve.call(this, request, ...rest);
  };
}
const {
  ensurePromptStore,
} = require(path.join(SCRATCH, "lib", "prompts.js"));
const {
  AI_TOOL_DEFINITIONS,
  executeTool,
} = require(path.join(SCRATCH, "lib", "ai-tools.js"));
const { buildSystemPrompt } = require(path.join(SCRATCH, "lib", "chat-system-prompt.js"));
const { getBrand } = require(path.join(SCRATCH, "lib", "brand.js"));
const { getEnabledPlugins } = require(path.join(SCRATCH, "lib", "plugins.js"));
const {
  ensureFreshIndex,
  selectKnowledgeChunkPaths,
  getKnowledgeChunks,
} = require(path.join(SCRATCH, "lib", "knowledge.js"));
const { getOpenAIKey, getAiModel } = require(path.join(SCRATCH, "lib", "ai-config.js"));
const {
  createCarousel,
  deleteCarousel,
  getCarousel,
  listCarousels,
} = require(path.join(SCRATCH, "lib", "carousels.js"));
const { HISTORY_CAP } = require(path.join(SCRATCH, "lib", "chat-session.js"));

// Best-effort scratch cleanup: never let a delete failure crash the run.
let inProgressScratchId = null;
async function cleanupScratch(id) {
  if (!id) return;
  try {
    await deleteCarousel(id);
  } catch {
    // cleanup is best effort — the sweep on the next run catches strays
  }
}
process.on("SIGINT", async () => {
  await cleanupScratch(inProgressScratchId);
  process.exit(130);
});
process.on("SIGTERM", async () => {
  await cleanupScratch(inProgressScratchId);
  process.exit(143);
});

// NOTE: this duplicates callOpenAI from src/app/api/chat/route.ts on purpose —
// the route module imports next/server and is not importable from plain Node.
// The request body mirrors the route exactly (no max_tokens there either).
async function callOpenAI(systemPrompt, messages, signal) {
  const key = getOpenAIKey();
  let response;
  try {
    response = await fetch(OPENAI_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: getAiModel(),
        stream: true,
        // Must mirror the route exactly (src/app/api/chat/route.ts) — see the
        // temperature rationale there; the eval measures production behavior.
        temperature: 0.4,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        tools: AI_TOOL_DEFINITIONS,
        tool_choice: "auto",
      }),
      signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      return { error: "ScenarioRunAborted: API request exceeded the per-scenario timeout" };
    }
    return { error: `Failed to reach OpenAI API: ${err?.message ?? String(err)}` };
  }
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    return { error: `OpenAI API error ${response.status}: ${detail.slice(0, 500)}` };
  }

  let text = "";
  const toolCalls = new Map();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return false;
    const payload = trimmed.slice(5).trim();
    if (payload === "[DONE]") return true;
    let chunk;
    try {
      chunk = JSON.parse(payload);
    } catch {
      return false;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return false;
    if (typeof delta.content === "string" && delta.content) text += delta.content;
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        const existing = toolCalls.get(idx) ?? { id: "", name: "", arguments: "" };
        if (tc.id) existing.id = tc.id;
        if (tc.function?.name) existing.name = tc.function.name;
        if (tc.function?.arguments) existing.arguments += tc.function.arguments;
        toolCalls.set(idx, existing);
      }
    }
    return false;
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (handleLine(line)) break;
      }
    }
    if (buffer.trim()) handleLine(buffer);
  } catch (err) {
    if (err?.name === "AbortError") {
      return { error: "ScenarioRunAborted: stream read exceeded the per-scenario timeout" };
    }
    return { error: `Stream read failed: ${err?.message ?? String(err)}` };
  }
  return { text, toolCalls: [...toolCalls.values()] };
}

async function runScenarioTools(systemPrompt, carouselId, message, signal) {
  const history = [{ role: "user", content: message }];
  for (let iteration = 1; iteration <= MAX_TOOL_ITERATIONS; iteration++) {
    // HISTORY_CAP parity with the chat route: cap history per API call.
    const result = await callOpenAI(systemPrompt, history.slice(-HISTORY_CAP), signal);
    if ("error" in result) return { error: result.error };
    if (result.toolCalls.length === 0) {
      history.push({ role: "assistant", content: result.text || null });
      return {};
    }
    history.push({
      role: "assistant",
      content: result.text || null,
      tool_calls: result.toolCalls.map((tc, idx) => ({
        id: tc.id || `call_${iteration}_${idx}`,
        type: "function",
        function: { name: tc.name, arguments: tc.arguments },
      })),
    });
    for (const [idx, tc] of result.toolCalls.entries()) {
      // executeTool takes the RAW JSON string and parses it itself — pass
      // tc.arguments verbatim, exactly like the chat route does.
      const toolResult = await executeTool(
        carouselId,
        tc.name,
        tc.arguments || "{}"
      );
      history.push({
        role: "tool",
        tool_call_id: tc.id || `call_${iteration}_${idx}`,
        content: toolResult,
      });
    }
  }
  return { error: "Stopped after the tool-call limit" };
}

async function main() {
  const store = await ensurePromptStore();
  const staging = store.versions.find((v) => v.label === "staging");
  if (!staging) {
    console.log("no staging version — nothing to evaluate");
    process.exit(0);
  }

  const envFile = loadDotEnv(path.join(ROOT, ".env.local"));
  const key = process.env.OPENAI_API_KEY || envFile.OPENAI_API_KEY;
  if (!key) {
    console.error("OPENAI_API_KEY not configured (env or .env.local)");
    process.exit(1);
  }
  process.env.OPENAI_API_KEY = key;

  const only = process.argv.indexOf("--scenario");
  const filter = only !== -1 ? process.argv[only + 1] : null;
  const scenarios = filter ? SCENARIOS.filter((s) => s.name === filter) : SCENARIOS;
  if (scenarios.length === 0) {
    console.error(`unknown scenario: ${filter}`);
    process.exit(1);
  }

  // Clean up scratch carousels left behind by a crashed previous run.
  const leftovers = (await listCarousels()).filter((c) => c.name.startsWith(SCRATCH_PREFIX));
  for (const c of leftovers) {
    console.log(`deleting leftover scratch carousel: ${c.name} (${c.id})`);
    await cleanupScratch(c.id);
  }

  // Shared context, mirroring the chat route's assembly.
  const brand = await getBrand();
  const enabledPlugins = await getEnabledPlugins();
  const pluginFragments = enabledPlugins
    .map((p) => p.promptFragment)
    .filter((f) => Boolean(f));
  let knowledgeChunks = [];
  try {
    const index = await ensureFreshIndex();
    const selectedPaths = selectKnowledgeChunkPaths(index);
    const result = await getKnowledgeChunks(selectedPaths);
    knowledgeChunks = result.chunks;
  } catch {
    console.warn("[eval] knowledge index unavailable, proceeding without knowledge chunks");
  }

  const report = {
    ts: new Date().toISOString(),
    model: getAiModel(),
    promptVersion: staging.id,
    scenarios: [],
    passed: true,
  };
  // Evidence for failed scenarios (bounded slide/caption excerpts) — an eval
  // that can't show WHY a check failed just gets re-run to reproduce.
  const evidence = {};

  for (const scenario of scenarios) {
    const scratch = await createCarousel(SCRATCH_PREFIX + scenario.name, "4:5");
    inProgressScratchId = scratch.id;
    const checks = {};
    const abortController = new AbortController();
    const scenarioTimeout = setTimeout(() => abortController.abort(), SCENARIO_TIMEOUT_MS);
    try {
      const systemPrompt = buildSystemPrompt(
        staging.content,
        brand,
        scratch,
        null,
        pluginFragments,
        knowledgeChunks
      );
      const run = await runScenarioTools(
        systemPrompt,
        scratch.id,
        scenario.message,
        abortController.signal
      );
      if (run.error) {
        checks.error = run.error;
        report.passed = false;
      } else {
        const final = await getCarousel(scratch.id);
        const slides = final?.slides ?? [];
        const caption = final?.caption ?? "";
        const last = slides[slides.length - 1] ?? null;
        const allText = slides.map((s) => s.html).join("\n") + "\n" + caption;

        // Check applicability, not check weakening: see SCENARIOS.skip.
        const skip = new Set(scenario.skip ?? []);
        if (skip.has("distinctive-asset")) {
          checks["distinctive-asset"] = "skipped";
        } else {
          checks["distinctive-asset"] = slides.some(
            (s) =>
              s.html.includes(brand.colors.primary) ||
              (brand.logoPath && s.html.includes(brand.logoPath))
          );
        }
        checks["v9-terms"] = !BANNED.some(({ term }) => bannedRegex(term).test(allText));
        if (scenario.name === "caption-cta") {
          checks["single-cta"] = skip.has("single-cta")
            ? "skipped"
            : Boolean(caption) && distinctCtaCount(caption) === 1;
          checks["designed-ending"] = caption.length > 40;
        } else {
          checks["single-cta"] = skip.has("single-cta")
            ? "skipped"
            : Boolean(last) && distinctCtaCount(last.html) === 1;
          checks["designed-ending"] = Boolean(last) && last.html.length > 200;
        }
        if (Object.values(checks).some((v) => v !== true && v !== "skipped")) {
          report.passed = false;
          // Evidence for diagnosis: a failed check without the artifact text
          // forces re-runs to reproduce. Keep it bounded (report file size).
          evidence[scenario.name] = {
            slideCount: slides.length,
            lastSlideHtml: last ? last.html.slice(0, 1500) : null,
            caption,
            captionHashtags: final?.hashtags ?? [],
            ctaMatchesInLastSlide: last
              ? [...new Set((last.html.match(CTA_RE) ?? []).map((m) => m.toLowerCase()))]
              : [],
            bannedHitsInAllText: BANNED.filter(({ term }) =>
              bannedRegex(term).test(allText)
            ).map(({ term }) => term),
          };
        }
      }
    } catch (err) {
      checks.error = err?.message ?? String(err);
      report.passed = false;
    } finally {
      clearTimeout(scenarioTimeout);
      await cleanupScratch(scratch.id);
      inProgressScratchId = null;
    }
    const passed = Object.values(checks).every((v) => v === true || v === "skipped");
    report.scenarios.push({ name: scenario.name, passed, checks });
    console.log(`${passed ? "✓" : "✗"} ${scenario.name}`);
    for (const [k, v] of Object.entries(checks)) {
      const mark = v === true ? "✓" : v === "skipped" ? "–" : "✗";
      console.log(`    ${mark} ${k}${v === true ? "" : ` — ${v}`}`);
    }
  }

  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace("T", "-")
    .slice(0, 15);
  const reportsDir = path.join(ROOT, "data", "eval-reports");
  mkdirSync(reportsDir, { recursive: true });
  // Date.now() suffix: stamp is second-granular and two runs can collide.
  const reportFile = path.join(reportsDir, `${stamp}-${Date.now()}.json`);
  writeFileSync(reportFile, JSON.stringify({ ...report, evidence }, null, 2), "utf-8");
  console.log(`report: ${path.relative(ROOT, reportFile)}`);

  if (!report.passed) {
    const failed = report.scenarios
      .filter((s) => !s.passed)
      .map((s) => `${s.name}: ${Object.entries(s.checks).filter(([, v]) => v !== true && v !== "skipped").map(([k]) => k).join(", ")}`);
    console.error(`failed — ${failed.join(" | ")}`);
    process.exit(1);
  }
  console.log("all scenarios passed");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
