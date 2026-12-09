// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// Observatory: typed seam between the file stores (traces, eval reports,
// doctor cache) and the API routes. Plain fs, defensive parsing, no deps.
import { readdir, readFile } from "fs/promises";
import path from "path";
import type { TraceEntry } from "./traces";
import { readDataSafe, writeData } from "./data";
import { ensurePromptStore } from "./prompts";
import { discoverAllPlugins } from "./plugins";
import { getKnowledgeChunks } from "./knowledge";
import { getBrand } from "./brand";
import { buildSystemPrompt } from "./chat-system-prompt";

const ROOT = path.resolve(process.cwd());
const TRACES_DIR = path.join(ROOT, "data", "traces");
const EVAL_REPORTS_DIR = path.join(ROOT, "data", "eval-reports");
const DOCTOR_FILE = "doctor-report.json";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface TraceFilter {
  promptVersion?: string;
  plugin?: string;
  date?: string;
}

export interface TraceFacets {
  promptVersions: string[];
  plugins: string[];
  dates: string[];
  total: number;
}

export interface TraceReadResult {
  rows: TraceEntry[];
  facets: TraceFacets;
}

export interface EvalTrendEntry {
  ts: string;
  promptVersion: string;
  passed: boolean;
  scenarioPasses: Record<string, boolean>;
  reportFile: string;
}

export interface DoctorRun {
  script: string;
  ok: boolean;
  durationMs: number;
  tail: string;
}

export interface DoctorReport {
  ts: string;
  allOk: boolean;
  runs: DoctorRun[];
}

/** Parse one JSONL line defensively; returns null for anything unusable. */
function parseTraceLine(line: string): TraceEntry | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const t = raw as Partial<TraceEntry>;
  if (typeof t.ts !== "string") return null;
  if (typeof t.promptVersion !== "string") return null;
  if (!Array.isArray(t.plugins)) return null;
  if (!Array.isArray(t.knowledge)) return null;
  return {
    ts: t.ts,
    promptVersion: t.promptVersion,
    plugins: t.plugins.filter((p): p is string => typeof p === "string"),
    knowledge: t.knowledge.filter((k): k is string => typeof k === "string"),
    carouselId: typeof t.carouselId === "string" ? t.carouselId : null,
    slideCountBefore: typeof t.slideCountBefore === "number" ? t.slideCountBefore : 0,
    slideCountAfter: typeof t.slideCountAfter === "number" ? t.slideCountAfter : null,
    durationMs: typeof t.durationMs === "number" ? t.durationMs : 0,
    sessionId: typeof t.sessionId === "string" ? t.sessionId : null,
    iterations: typeof t.iterations === "number" ? t.iterations : undefined,
    failed: typeof t.failed === "boolean" ? t.failed : undefined,
  };
}

function matchesFilter(row: TraceEntry, filter: TraceFilter): boolean {
  if (filter.promptVersion !== undefined && row.promptVersion !== filter.promptVersion) {
    return false;
  }
  if (filter.plugin !== undefined && !row.plugins.includes(filter.plugin)) {
    return false;
  }
  if (filter.date !== undefined && !row.ts.startsWith(filter.date)) {
    return false;
  }
  return true;
}

/**
 * Read traces newest-first (filenames sort desc), filtered, capped at `cap`
 * rows. Facets are computed from the FULL matching set before capping.
 */
export async function readTraces(filter: TraceFilter, cap = 500): Promise<TraceReadResult> {
  const rows: TraceEntry[] = [];
  const promptVersions = new Set<string>();
  const plugins = new Set<string>();
  const dates = new Set<string>();
  let total = 0;

  // A malformed date filter (not YYYY-MM-DD) is ignored rather than throwing:
  // prefix matching on garbage would silently return zero rows, which is
  // harder to diagnose than an unfiltered result.
  const date = filter.date && DATE_RE.test(filter.date) ? filter.date : undefined;
  const effective: TraceFilter = { ...filter, date };

  let files: string[] = [];
  try {
    files = (await readdir(TRACES_DIR)).filter((f) => f.endsWith(".jsonl"));
  } catch {
    return { rows, facets: { promptVersions: [], plugins: [], dates: [], total: 0 } };
  }
  files.sort().reverse(); // newest day first

  for (const file of files) {
    // Daily files are named by their date — anything sorting before the
    // filter date cannot contain a matching row.
    if (date && file.slice(0, 10) < date) continue;
    let content: string;
    try {
      content = await readFile(path.join(TRACES_DIR, file), "utf-8");
    } catch {
      continue;
    }
    for (const line of content.split("\n")) {
      if (!line.trim()) continue;
      const row = parseTraceLine(line);
      if (!row) continue;
      if (!matchesFilter(row, effective)) continue;
      total += 1;
      promptVersions.add(row.promptVersion);
      for (const p of row.plugins) plugins.add(p);
      dates.add(row.ts.slice(0, 10));
      // Keep scanning after the cap so facets/total cover the full set.
      if (rows.length < cap) rows.push(row);
    }
  }

  return {
    rows,
    facets: {
      promptVersions: [...promptVersions].sort(),
      plugins: [...plugins].sort(),
      dates: [...dates].sort().reverse(),
      total,
    },
  };
}

/** Newest-first eval report summaries; defensive per-file parse. */
export async function readEvalTrend(cap = 20): Promise<EvalTrendEntry[]> {
  let files: string[] = [];
  try {
    files = (await readdir(EVAL_REPORTS_DIR)).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const entries: EvalTrendEntry[] = [];
  for (const file of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path.join(EVAL_REPORTS_DIR, file), "utf-8"));
    } catch {
      continue;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const r = raw as {
      ts?: unknown;
      passed?: unknown;
      promptVersion?: unknown;
      scenarios?: unknown;
    };
    if (typeof r.ts !== "string") continue;
    const scenarioPasses: Record<string, boolean> = {};
    if (Array.isArray(r.scenarios)) {
      for (const s of r.scenarios) {
        if (s && typeof s === "object" && typeof (s as { name?: unknown }).name === "string") {
          scenarioPasses[(s as { name: string }).name] =
            (s as { passed?: unknown }).passed === true;
        }
      }
    }
    entries.push({
      ts: r.ts,
      promptVersion: typeof r.promptVersion === "string" ? r.promptVersion : "unknown",
      passed: r.passed === true,
      scenarioPasses,
      reportFile: file,
    });
  }
  entries.sort((a, b) => (a.ts < b.ts ? 1 : -1)); // newest first
  return entries.slice(0, cap);
}

export async function readDoctorReport(): Promise<DoctorReport | null> {
  return readDataSafe<DoctorReport | null>(DOCTOR_FILE, null);
}

export async function writeDoctorReport(report: DoctorReport): Promise<void> {
  await writeData(DOCTOR_FILE, report);
}

export interface ReplayResult {
  systemPrompt: string;
  inputs: {
    promptVersion: string;
    plugins: string[];
    knowledge: string[];
    missingKnowledge: string[];
  };
  note: string;
}

/**
 * Static reconstruction of the exact system prompt a past run injected:
 * prompt version content (any label), plugin fragments by id, knowledge
 * chunks by recorded path. Brand/current-carousel sections are re-derived
 * from today's state and are not part of the replay (see `note`).
 */
export async function replayTrace(row: TraceEntry): Promise<ReplayResult> {
  const store = await ensurePromptStore();
  const version = store.versions.find((v) => v.id === row.promptVersion);
  if (!version) {
    throw new Error(`Prompt version not found: ${row.promptVersion}`);
  }

  const installed = await discoverAllPlugins();
  const fragments: string[] = [];
  for (const id of row.plugins) {
    const plugin = installed.find((p) => p.manifest.id === id);
    if (plugin?.promptFragment) fragments.push(plugin.promptFragment);
  }

  const { chunks, missing } = await getKnowledgeChunks(row.knowledge);
  const brand = await getBrand();

  const systemPrompt = buildSystemPrompt(
    version.content,
    brand,
    null,
    null,
    fragments,
    chunks
  );

  return {
    systemPrompt,
    inputs: {
      promptVersion: version.id,
      plugins: row.plugins,
      knowledge: row.knowledge,
      missingKnowledge: missing,
    },
    note: "Static reconstruction: brand/current-carousel sections are re-derived at run time and are not part of this replay.",
  };
}
