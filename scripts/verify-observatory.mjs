#!/usr/bin/env node
// Doctor for the observatory seam: compiles src/lib/observatory.ts, cross-checks
// readTraces against a direct line count, verifies replay determinism on the
// newest resolvable trace, parses the real eval-reports dir, and round-trips
// the doctor-report cache. Passes cleanly when no traces exist yet (nothing to
// check) except the cache roundtrip. Exit 0 = all checks pass, 1 = failure.
// Compiles into node_modules/.cache scratch dir (same pattern as
// verify-prompts.mjs).
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const SRC = path.join(ROOT, "src");
const SCRATCH = path.join(ROOT, "node_modules", ".cache", "verify-observatory");
const TSCONFIG = path.join(SCRATCH, "tsconfig.verify.json");
const TRACES_DIR = path.join(ROOT, "data", "traces");
const DOCTOR_CACHE = path.join(ROOT, "data", "doctor-report.json");
const CHECK = "✓", FAIL = "✗", SKIP = "○";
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
    strict: true,
    baseUrl: SRC,
    paths: { "@/*": ["*"] },
    rootDir: SRC,
    outDir: SCRATCH,
  },
  files: [path.join(SRC, "lib", "observatory.ts")],
}));
try {
  execFileSync("npx", ["tsc", "-p", TSCONFIG], { cwd: ROOT, stdio: "pipe" });
  check(true, "observatory lib compiles");
} catch (e) {
  check(false, "observatory lib compiles");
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
const observatory = require(path.join(SCRATCH, "lib", "observatory.js"));
const { ensurePromptStore } = require(path.join(SCRATCH, "lib", "prompts.js"));

// --- (b) readTraces row count vs independent direct line count ---
let traceFiles = [];
try {
  traceFiles = readdirSync(TRACES_DIR).filter((f) => f.endsWith(".jsonl"));
} catch { /* dir absent */ }

let directLines = 0;
for (const f of traceFiles) {
  const content = readFileSync(path.join(TRACES_DIR, f), "utf-8");
  for (const line of content.split("\n")) {
    if (line.trim()) directLines += 1;
  }
}

const { rows, facets } = await observatory.readTraces({});
const CAP = 500;
const expectedRows = Math.min(directLines, CAP);
check(
  rows.length === expectedRows,
  "readTraces({}) row count matches direct line count",
  `${rows.length} vs ${expectedRows} (total ${directLines})`
);
if (directLines > 0) {
  check(
    facets.total === directLines,
    "facets.total covers the full matching set",
    `${facets.total}`
  );
}

// --- (c) replay determinism on the newest resolvable trace row ---
const store = await ensurePromptStore();
const knownIds = new Set(store.versions.map((v) => v.id));
// rows are newest-file-first but chronological within a file — reversing gives
// newest-row-first across the whole set.
const resolvable = [...rows].reverse().find((r) => knownIds.has(r.promptVersion));
if (!resolvable) {
  console.log(`  ${SKIP}  no trace with a resolvable promptVersion — replay determinism not checked`);
} else {
  const a = await observatory.replayTrace(resolvable);
  const b = await observatory.replayTrace(resolvable);
  check(
    a.systemPrompt === b.systemPrompt,
    "replayTrace is deterministic (byte-identical systemPrompt)",
    `version ${resolvable.promptVersion}, ${a.systemPrompt.length} chars`
  );
  check(
    typeof a.note === "string" && a.note.length > 0,
    "replay result carries reconstruction note"
  );
}

// --- (d) readEvalTrend against the real reports dir ---
let trend = [];
let trendThrew = null;
try {
  trend = await observatory.readEvalTrend();
} catch (e) {
  trendThrew = e;
}
check(trendThrew === null, "readEvalTrend parses real eval-reports dir", trendThrew?.message ?? "");
const trendOk = trend.every(
  (e) => typeof e.ts === "string" && typeof e.passed === "boolean" && typeof e.reportFile === "string"
);
check(trendOk, "eval trend entries carry ts + passed booleans", `${trend.length} report(s)`);

// --- (e) doctor-report cache roundtrip (always run; snapshot + restore in
// finally so a previously cached real report is never destroyed) ---
const fixture = {
  ts: new Date().toISOString(),
  allOk: true,
  runs: [{ script: "verify:observatory", ok: true, durationMs: 1, tail: "roundtrip" }],
};
let hadPrior = false;
let prior = null;
try {
  prior = readFileSync(DOCTOR_CACHE, "utf-8");
  hadPrior = true;
} catch {
  hadPrior = false;
}
try {
  await observatory.writeDoctorReport(fixture);
  const cached = await observatory.readDoctorReport();
  check(
    cached !== null &&
      cached.ts === fixture.ts &&
      cached.allOk === fixture.allOk &&
      JSON.stringify(cached.runs) === JSON.stringify(fixture.runs),
    "doctor-report cache roundtrip via writeData/readDataSafe"
  );
} catch (e) {
  check(false, "doctor-report cache roundtrip", e.message);
} finally {
  if (hadPrior) writeFileSync(DOCTOR_CACHE, prior);
  else rmSync(DOCTOR_CACHE, { force: true });
}

console.log("");
if (failures > 0) { console.log(`  ${failures} check(s) failed`); process.exit(1); }
console.log("  all observatory checks passed");
process.exit(0);
