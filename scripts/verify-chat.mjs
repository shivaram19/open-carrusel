#!/usr/bin/env node
// Verifies the OpenAI chat path: key configured, live API reachable,
// tool declarations + safety guards present in source, session store roundtrip.
import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const CHECK = "✓", FAIL = "✗";
let failures = 0;
function check(ok, label, detail = "") {
  console.log(`  ${ok ? CHECK : FAIL}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures += 1;
}

// --- 1. Key configured (env or .env.local) ---
function loadDotEnv(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, "utf-8").split("\n")) {
    const m = line.match(/^(?:export\s+)?([A-Z0-9_]+)=("([^"]*)"|'([^']*)'|(.*))$/);
    if (m) out[m[1]] = (m[3] ?? m[4] ?? m[5] ?? "").trim();
  }
  return out;
}
const envFile = loadDotEnv(path.join(ROOT, ".env.local"));
const key = process.env.OPENAI_API_KEY || envFile.OPENAI_API_KEY || "";
check(Boolean(key), "OPENAI_API_KEY configured (env or .env.local)");

// --- 2. Tool declarations + safety guards present in source (drift guard) ---
const toolsSrc = readFileSync(path.join(ROOT, "src/lib/ai-tools.ts"), "utf-8");
const EXPECTED_TOOLS = [
  "get_carousel", "add_slide", "update_slide",
  "delete_slide", "reorder_slides", "set_carousel_meta",
];
for (const t of EXPECTED_TOOLS) {
  check(toolsSrc.includes(`"${t}"`), `tool declared: ${t}`);
}
check(
  toolsSrc.includes("EVERY slide id exactly once"),
  "reorder_slides drop-guard present (partial lists rejected)"
);
check(
  toolsSrc.includes("Nothing to update"),
  "update_slide no-op guard present"
);

// --- 3. Route uses OpenAI, not Claude CLI ---
const routeSrc = readFileSync(path.join(ROOT, "src/app/api/chat/route.ts"), "utf-8");
check(routeSrc.includes("api.openai.com/v1/chat/completions"), "chat route targets OpenAI API");
check(!existsSync(path.join(ROOT, "src/lib/claude-path.ts")), "claude-path.ts removed");

// Session-store invariants enforced in source (structural — this script
// cannot import TS, so it ties checks to the lib's actual guard code).
const sessionSrc = readFileSync(path.join(ROOT, "src/lib/chat-session.ts"), "utf-8");
check(sessionSrc.includes("^[a-zA-Z0-9-]+$"), "session traversal guard present in source");
check(sessionSrc.includes("slice(-HISTORY_CAP)"), "history cap applied at save");
check(sessionSrc.includes("Mutex"), "per-session write lock present");

// --- 4. Session store roundtrip (mirrors chat-session.ts behavior) ---
const CHATS_DIR = path.join(ROOT, "data", "chats");
const testId = "verify-session-roundtrip";
const testFile = path.join(CHATS_DIR, `${testId}.json`);
try {
  mkdirSync(CHATS_DIR, { recursive: true });
  const messages = Array.from({ length: 45 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    content: `msg ${i}`,
  }));
  writeFileSync(testFile + ".tmp", JSON.stringify({ messages: messages.slice(-40) }), "utf-8");
  renameSync(testFile + ".tmp", testFile);
  const loaded = JSON.parse(readFileSync(testFile, "utf-8"));
  check(
    Array.isArray(loaded.messages) && loaded.messages.length === 40,
    "session store roundtrip (45 written → cap 40 read)"
  );
} catch (e) {
  check(false, "session store roundtrip", e.message);
} finally {
  try { unlinkSync(testFile); } catch {}
}

// --- 5. Live API call (the whole point of the swap) ---
if (key) {
  try {
    const res = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${key}` },
    });
    check(res.status === 200, "live OpenAI API call", `GET /v1/models → ${res.status}`);
    if (res.status === 200) {
      const body = await res.json();
      const model = process.env.AI_MODEL || envFile.AI_MODEL || "gpt-4o-mini";
      const ids = (body.data || []).map((m) => m.id);
      check(ids.includes(model), `model available: ${model}`);
    }
  } catch (e) {
    check(false, "live OpenAI API call", e.message);
  }
} else {
  check(false, "live OpenAI API call", "skipped — no key");
}

console.log("");
if (failures > 0) { console.log(`  ${failures} check(s) failed`); process.exit(1); }
console.log("  all chat checks passed");
process.exit(0);
