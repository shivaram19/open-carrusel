#!/usr/bin/env node
// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// Builds data/knowledge-index.json by calling ensureFreshIndex() from the
// TypeScript lib. Compiles the lib with the repo's own tsc into a
// node_modules/.cache scratch dir (gitignored via node_modules), requires
// the output. No new npm dependencies.
// Exit 0 = index built/fresh, 1 = compile or build failure.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { rmSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const LIB = path.join(ROOT, "src", "lib", "knowledge.ts");
const SCRATCH = path.join(ROOT, "node_modules", ".cache", "knowledge-build");

rmSync(SCRATCH, { recursive: true, force: true });

try {
  execFileSync("npx", [
    "tsc", LIB,
    "--outDir", SCRATCH,
    "--module", "commonjs",
    "--target", "es2022",
    "--esModuleInterop",
    "--skipLibCheck",
  ], { cwd: ROOT, stdio: "pipe" });
} catch (e) {
  console.error("tsc compile failed:");
  console.error(e.stdout?.toString() ?? "");
  console.error(e.stderr?.toString() ?? "");
  process.exit(1);
}

const require = createRequire(import.meta.url);
const { ensureFreshIndex } = require(path.join(SCRATCH, "knowledge.js"));

ensureFreshIndex()
  .then((index) => {
    console.log(`entries: ${index.entries.length}`);
    for (const e of index.entries) console.log(e.path);
  })
  .catch((e) => {
    console.error(`knowledge index build failed: ${e.message}`);
    process.exit(1);
  });
