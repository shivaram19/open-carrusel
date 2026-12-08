#!/usr/bin/env node
// Verifies the trace store: dir layout, per-line JSON schema on recent traces.
// Passes cleanly when no traces exist yet (nothing to check).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const TRACES_DIR = path.join(ROOT, "data", "traces");
const CHECK = "✓", FAIL = "✗";
let failures = 0;
function check(ok, label, detail = "") {
  console.log(`  ${ok ? CHECK : FAIL}  ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures += 1;
}

if (!existsSync(TRACES_DIR)) {
  console.log("  ○  no traces yet — nothing to verify");
  process.exit(0);
}
const files = readdirSync(TRACES_DIR).filter((f) => f.endsWith(".jsonl")).sort();
check(files.length > 0, "trace files present", `${files.length} file(s)`);
if (files.length === 0) process.exit(0);

const REQUIRED = ["ts", "promptVersion", "plugins", "knowledge", "carouselId", "slideCountBefore", "slideCountAfter", "durationMs"];
let checked = 0;
for (const f of files.slice(-3)) {
  const lines = readFileSync(path.join(TRACES_DIR, f), "utf-8").split("\n").filter(Boolean);
  for (const line of lines.slice(-5)) {
    checked += 1;
    let obj;
    try { obj = JSON.parse(line); } catch (e) { check(false, `${f}: line parses`, e.message); continue; }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) { check(false, `${f}: line is an object`, typeof obj); continue; }
    for (const k of REQUIRED) {
      if (!(k in obj)) check(false, `${f}: trace has "${k}"`, `missing`);
    }
  }
}
check(checked > 0 ? failures === 0 : true, `schema on ${checked} recent trace line(s)`);
console.log("");
if (failures > 0) { console.log(`  ${failures} check(s) failed`); process.exit(1); }
console.log("  all trace checks passed");
process.exit(0);
