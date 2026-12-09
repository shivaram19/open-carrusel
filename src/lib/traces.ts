// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// Append-only run traces: every chat run records its exact inputs.
import { appendFile, mkdir } from "fs/promises";
import path from "path";

export interface TraceEntry {
  ts: string;
  promptVersion: string;
  plugins: string[];
  knowledge: string[];
  carouselId: string | null;
  slideCountBefore: number;
  slideCountAfter: number | null;
  durationMs: number;
  sessionId: string | null;
  /** Tool-loop iterations consumed this run (cost observation). */
  iterations?: number;
  /** True when the run ended in an error event. */
  failed?: boolean;
}

const ROOT = path.resolve(process.cwd());
const TRACES_DIR = path.join(ROOT, "data", "traces");

export async function appendTrace(entry: TraceEntry): Promise<void> {
  await mkdir(TRACES_DIR, { recursive: true });
  const day = entry.ts.slice(0, 10); // YYYY-MM-DD
  await appendFile(path.join(TRACES_DIR, `${day}.jsonl`), JSON.stringify(entry) + "\n");
}
