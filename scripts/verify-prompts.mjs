#!/usr/bin/env node
// Doctor for the versioned prompt store (data/prompts/base.json): store shape
// invariants, production content carries the dynamic-section marker + all six
// tool names, no stale-agent markers, staging sanity, and BANNED-term citation
// integrity against ../docs/audience-vocabulary.md.
// Compiles src/lib/prompts.ts into a node_modules/.cache scratch dir (same
// pattern as build-knowledge.mjs). Exit 0 = all checks pass, 1 = failure.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const SRC = path.join(ROOT, "src");
const SCRATCH = path.join(ROOT, "node_modules", ".cache", "verify-prompts");
const TSCONFIG = path.join(SCRATCH, "tsconfig.verify.json");
const CHECK = "✓", FAIL = "✗";
let failures = 0;
function check(ok, label, detail = "") {
  console.log(`  ${ok ? CHECK : FAIL}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures += 1;
}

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
  files: [path.join(SRC, "lib", "prompts.ts")],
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
// Resolve compiled "@/…" specifiers into the scratch dir (mirrors src/ via
// rootDir) — type-only "@/" imports are elided by tsc and never reach this.
{
  const Module = require("node:module");
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (request.startsWith("@/")) request = path.join(SCRATCH, request.slice(2));
    return origResolve.call(this, request, ...rest);
  };
}
const { ensurePromptStore } = require(path.join(SCRATCH, "lib", "prompts.js"));
const { PROMPT_BASE_V1 } = require(path.join(SCRATCH, "lib", "prompt-base-v1.js"));

const store = await ensurePromptStore();

// --- Store shape ---
const versions = store.versions ?? [];
check(versions.length >= 1, "store exists with ≥1 version");
const byLabel = (label) => versions.filter((v) => v.label === label);
check(byLabel("production").length === 1, "exactly one production version", `${byLabel("production").length} found`);
check(byLabel("staging").length <= 1, "at most one staging version", `${byLabel("staging").length} found`);
const ids = versions.map((v) => v.id);
check(new Set(ids).size === ids.length, "version ids unique");

// --- Seed drift: on-disk v1 must byte-equal the compiled TS seed ---
const v1 = versions.find((v) => v.id === "v1");
if (v1) {
  check(
    v1.content === PROMPT_BASE_V1,
    'version "v1" content byte-equals PROMPT_BASE_V1 seed'
  );
}

// --- Production content ---
const production = byLabel("production")[0];
if (production) {
  check(production.content.includes("{{DYNAMIC_SECTIONS}}"), "production carries {{DYNAMIC_SECTIONS}} marker");
  for (const t of ["get_carousel", "add_slide", "update_slide", "delete_slide", "reorder_slides", "set_carousel_meta"]) {
    check(production.content.includes(t), `production mentions tool: ${t}`);
  }
  for (const stale of ["curl -s -X POST", "WebFetch", "Use Read to view", "PUT /api/carousels"]) {
    check(!production.content.includes(stale), `production free of stale marker: "${stale}"`);
  }
}

// --- Staging sanity ---
const staging = byLabel("staging")[0];
if (staging) {
  check(staging.content.includes("{{DYNAMIC_SECTIONS}}"), "staging carries {{DYNAMIC_SECTIONS}} marker");
  if (production) {
    const identical = staging.content === production.content;
    console.log(`  ${identical ? "!" : CHECK}  staging vs production: ${identical ? "identical (informational)" : "differ"}`);
  }
}

// --- Citation integrity: every BANNED term in eval-prompts.mjs appears in the
// doc's "Banned register" SECTION (parent repo may be absent — warn, not fail)
const evalSrc = readFileSync(path.join(ROOT, "scripts", "eval-prompts.mjs"), "utf-8");
const vocabPath = path.join(ROOT, "..", "docs", "audience-vocabulary.md");
const bannedSection = evalSrc.match(/const BANNED = \[([\s\S]*?)\];/);
const terms = [...(bannedSection?.[1] ?? "").matchAll(/\{\s*term:\s*"([^"]+)"/g)].map((m) => m[1]);
if (terms.length === 0) {
  check(false, "BANNED terms extracted from eval-prompts.mjs", "none found");
} else if (!existsSync(vocabPath)) {
  console.log(`  !  ${path.relative(ROOT, vocabPath)} not found — BANNED citation check skipped`);
} else {
  const lines = readFileSync(vocabPath, "utf-8").split("\n");
  const start = lines.findIndex((l) => /^#{1,6}\s+Banned register/.test(l));
  if (start === -1) {
    check(false, 'audience-vocabulary.md has a "Banned register" heading');
  } else {
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
      if (/^#{1,6}\s/.test(lines[i])) { end = i; break; }
    }
    // The doc writes shorthands like "mindful(ness)" — strip parens so the
    // expanded term "mindfulness" still matches its source.
    const section = lines.slice(start + 1, end).join("\n").replace(/[()]/g, "");
    let allCited = true;
    for (const term of terms) {
      if (!section.includes(term)) {
        allCited = false;
        check(false, `BANNED term cited in "Banned register" section: "${term}"`);
      }
    }
    if (allCited) check(true, `all ${terms.length} BANNED terms appear in the "Banned register" section`);
  }
}

// --- Embedded-list drift guard: if a prompt version inlines the banned
// register (marker phrase), its list must equal the governed BANNED terms.
// This is what catches prompt-vs-doc drift the moment a version is edited.
{
  const marker = "BANNED REGISTER (never use";
  for (const v of store.versions) {
    if (!v.content.includes(marker)) continue;
    const embedded = v.content
      .split(marker)[1]
      .split(".")[0]
      .split(":")[1] ?? "";
    const missing = terms.filter((t) => !embedded.includes(t));
    check(
      missing.length === 0,
      `version ${v.id}: embedded banned register matches governed terms`,
      missing.length ? `missing: ${missing.join(", ")}` : `${terms.length} terms present`
    );
  }
}

console.log("");
if (failures > 0) { console.log(`  ${failures} check(s) failed`); process.exit(1); }
console.log("  all prompt checks passed");
process.exit(0);
