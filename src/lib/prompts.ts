// Versioned prompt store: data/prompts/base.json holds ordered versions of
// the system-prompt base content, with at most one "production" and one
// "staging" label. Seeded with PROMPT_BASE_V1 on first access.
import { mkdir, readdir, readFile } from "fs/promises";
import path from "path";
import { readDataSafe, writeData } from "./data";
import { PROMPT_BASE_V1 } from "./prompt-base-v1";
import type {
  EvalReportSummary,
  PromptLabel,
  PromptStatus,
  PromptStore,
  PromptVersion,
} from "@/types/prompts";

const FILE = "prompts/base.json";
const DATA_DIR = path.resolve(process.cwd(), "data");
const EVAL_REPORTS_DIR = path.join(DATA_DIR, "eval-reports");

async function load(): Promise<PromptStore | null> {
  return readDataSafe<PromptStore | null>(FILE, null);
}

async function save(store: PromptStore): Promise<void> {
  // writeData resolves filenames under data/ and only mkdirs DATA_DIR itself
  // (tmp+rename) — create the prompts subdir before the first write.
  await mkdir(path.join(DATA_DIR, "prompts"), { recursive: true });
  await writeData(FILE, store);
}

export async function ensurePromptStore(): Promise<PromptStore> {
  const existing = await load();
  if (existing && existing.versions.length > 0) return existing;
  const store: PromptStore = {
    name: "base",
    versions: [
      {
        id: "v1",
        content: PROMPT_BASE_V1,
        label: "production",
        createdAt: new Date().toISOString(),
      },
    ],
  };
  await save(store);
  return store;
}

export async function getVersionByLabel(
  label: "production" | "staging"
): Promise<PromptVersion | null> {
  const store = await ensurePromptStore();
  return store.versions.find((v) => v.label === label) ?? null;
}

export async function addVersion(
  id: string,
  content: string,
  label: PromptLabel
): Promise<PromptVersion> {
  const store = await ensurePromptStore();
  if (store.versions.some((v) => v.id === id)) {
    throw new Error(`Duplicate prompt version id: ${id}`);
  }
  if (label !== null && store.versions.some((v) => v.label === label)) {
    throw new Error(`Label "${label}" is already held by another version`);
  }
  const version: PromptVersion = { id, content, label, createdAt: new Date().toISOString() };
  store.versions.push(version);
  await save(store);
  return version;
}

export async function promoteStagingToProduction(): Promise<{
  from: string;
  previous: string | null;
}> {
  const store = await ensurePromptStore();
  const staging = store.versions.find((v) => v.label === "staging");
  if (!staging) throw new Error("No staging version to promote");
  const production = store.versions.find((v) => v.label === "production");
  if (production) production.label = null;
  staging.label = "production";
  await save(store);
  return { from: staging.id, previous: production?.id ?? null };
}

async function getLastEvalReport(
  forVersion: string | null
): Promise<EvalReportSummary | null> {
  let files: string[];
  try {
    files = await readdir(EVAL_REPORTS_DIR);
  } catch {
    return null;
  }
  let newest: EvalReportSummary | null = null;
  for (const f of files) {
    if (!f.endsWith(".json")) continue;
    try {
      const raw = await readFile(path.join(EVAL_REPORTS_DIR, f), "utf-8");
      const parsed = JSON.parse(raw) as {
        ts?: string;
        passed?: boolean;
        promptVersion?: unknown;
        scenarios?: { name?: string; passed?: boolean }[];
      };
      if (typeof parsed.ts !== "string") continue;
      // Only surface an eval that was run against the version that is
      // currently active. Reports carry the evaluated version in
      // `promptVersion`; while a staging candidate is being evaluated — or
      // after a promotion, when reports may reference older ids — a report
      // for a different version must not color the active prompt's badge.
      // Missing/malformed field means "unknown version" → not a match.
      if (forVersion === null || parsed.promptVersion !== forVersion) continue;
      const scenarioPasses: Record<string, boolean> = {};
      for (const s of parsed.scenarios ?? []) {
        if (typeof s.name === "string") scenarioPasses[s.name] = s.passed === true;
      }
      const summary: EvalReportSummary = {
        ts: parsed.ts,
        passed: parsed.passed === true,
        reportFile: f,
        scenarioPasses,
      };
      if (!newest || summary.ts > newest.ts) newest = summary;
    } catch {
      // unreadable/corrupt report — skip
    }
  }
  return newest;
}

export async function getPromptStatus(): Promise<PromptStatus> {
  const store = await ensurePromptStore();
  const active = store.versions.find((v) => v.label === "production") ?? null;
  return {
    active,
    staging: store.versions.find((v) => v.label === "staging") ?? null,
    lastEval: await getLastEvalReport(active?.id ?? null),
  };
}
