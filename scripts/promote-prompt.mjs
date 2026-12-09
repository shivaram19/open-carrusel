#!/usr/bin/env node
// Promotes the staging prompt version to production — but only after
// scripts/eval-prompts.mjs passes against the live API.
// Exit 0 = promoted; 1 = nothing to promote, or eval failed (blocked).
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const SRC = path.join(ROOT, "src");
const SCRATCH = path.join(ROOT, "node_modules", ".cache", "promote-prompt");
const TSCONFIG = path.join(SCRATCH, "tsconfig.promote.json");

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
const {
  ensurePromptStore,
  promoteStagingToProduction,
} = require(path.join(SCRATCH, "lib", "prompts.js"));

const store = await ensurePromptStore();
if (!store.versions.some((v) => v.label === "staging")) {
  console.error("nothing to promote — no staging version");
  process.exit(1);
}

try {
  execFileSync("node", [path.join("scripts", "eval-prompts.mjs")], {
    cwd: ROOT,
    stdio: "inherit",
  });
} catch {
  console.error("eval failed — promotion blocked");
  process.exit(1);
}

const { from, previous } = await promoteStagingToProduction();
console.log(`promoted ${from} → production (previous: ${previous ?? "none"})`);
process.exit(0);
