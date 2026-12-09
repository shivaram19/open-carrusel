#!/usr/bin/env node
// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// Builds data/knowledge-index.json by calling ensureFreshIndex() from the
// TypeScript lib. Compiles the lib with the repo's own tsc into a
// node_modules/.cache scratch dir (gitignored via node_modules), requires
// the output. The tsconfig lives in the scratch dir and maps the "@/*"
// path alias (baseUrl = src) — bare `tsc <file>` cannot resolve it.
// No new npm dependencies.
// Exit 0 = index built/fresh, 1 = compile or build failure.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { rmSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const LIB = path.join(ROOT, "src", "lib", "knowledge.ts");
const SRC = path.join(ROOT, "src");
const SCRATCH = path.join(ROOT, "node_modules", ".cache", "knowledge-build");
const TSCONFIG = path.join(SCRATCH, "tsconfig.build.json");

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
  files: [LIB],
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
const { ensureFreshIndex } = require(path.join(SCRATCH, "lib", "knowledge.js"));

ensureFreshIndex()
  .then((index) => {
    console.log(`entries: ${index.entries.length}`);
    for (const e of index.entries) console.log(e.path);
  })
  .catch((e) => {
    console.error(`knowledge index build failed: ${e.message}`);
    process.exit(1);
  });
