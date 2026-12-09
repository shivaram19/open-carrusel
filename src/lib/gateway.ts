// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// Approval gateway: the sole authority on carousel lifecycle states.
// draft → staged → approved → exported (revocable one step back until exported).
import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { readDataSafe, writeData } from "./data";
import type {
  GatewayData,
  GatewayEntry,
  GatewayLogEvent,
  GatewayNote,
  GatewayState,
} from "@/types/gateway";

const FILE = "gateway.json";
const LOG_FILE = "gateway-log.jsonl";
const ROOT = path.resolve(process.cwd());
const LOG_PATH = path.join(ROOT, "data", LOG_FILE);
const ACTOR = "operator"; // internal team, high trust (spec assumption)
export const CHECK_LABELS = [
  "Identity — distinctive asset (color/layout/voice) present and unaltered",
  "Hierarchy — one dominant element a scanner hits first (F-pattern)",
  "One choice — a single, obvious next action (Hick)",
  "Voice — copy passes V9 voice rules",
  "Ending — the last moment is designed (peak-end)",
  "CEP — links a category entry point Adinath owns",
] as const;

// Duplicated textually in scripts/verify-gateway.mjs — intentional.
const LEGAL: Record<GatewayState, GatewayState[]> = {
  draft: ["staged"],
  staged: ["approved", "draft"],
  approved: ["exported", "staged"],
  exported: [],
};
const EXPORTABLE: GatewayState[] = ["approved", "exported"];

export function canTransition(from: GatewayState, to: GatewayState): boolean {
  return (LEGAL[from] ?? []).includes(to);
}

export function canExport(state: GatewayState): boolean {
  return EXPORTABLE.includes(state);
}

async function load(): Promise<GatewayData> {
  return readDataSafe<GatewayData>(FILE, { carousels: {} });
}

async function save(data: GatewayData): Promise<void> {
  await writeData(FILE, data);
}

async function appendLog(event: GatewayLogEvent): Promise<void> {
  await fs.mkdir(path.dirname(LOG_PATH), { recursive: true });
  await fs.appendFile(LOG_PATH, JSON.stringify(event) + "\n");
}

export async function getGatewayEntry(carouselId: string): Promise<GatewayEntry> {
  const data = await load();
  return (
    data.carousels[carouselId] ?? {
      state: "draft",
      checks: [false, false, false, false, false, false],
      notes: [],
      updatedAt: new Date().toISOString(),
    }
  );
}

export interface TransitionResult {
  ok: boolean;
  entry?: GatewayEntry;
  error?: string;
  requiredState?: GatewayState;
}

export async function transition(
  carouselId: string,
  to: GatewayState,
  note?: string
): Promise<TransitionResult> {
  const data = await load();
  const entry = data.carousels[carouselId] ?? (await getGatewayEntry(carouselId));
  if (!canTransition(entry.state, to)) {
    return {
      ok: false,
      error: `Illegal transition: ${entry.state} → ${to}`,
      requiredState: to === "exported" ? "approved" : undefined,
    };
  }
  if (to === "approved" && !entry.checks.every(Boolean)) {
    return { ok: false, error: "Pre-posting checklist incomplete — all 6 attestations required" };
  }
  const from = entry.state;
  entry.state = to;
  entry.updatedAt = new Date().toISOString();
  data.carousels[carouselId] = entry;
  await save(data);
  await appendLog({
    ts: new Date().toISOString(),
    carouselId,
    slideId: null,
    from,
    to,
    actor: ACTOR,
    ...(note ? { note } : {}),
  });
  return { ok: true, entry };
}

/** Mark exported after a successful export call. No-op (ok) if already exported. */
export async function markExported(carouselId: string): Promise<void> {
  const data = await load();
  const entry = data.carousels[carouselId];
  if (!entry || entry.state === "exported") return;
  const from = entry.state;
  entry.state = "exported";
  entry.updatedAt = new Date().toISOString();
  await save(data);
  await appendLog({
    ts: new Date().toISOString(),
    carouselId,
    slideId: null,
    from,
    to: "exported",
    actor: ACTOR,
  });
}

export async function setChecks(
  carouselId: string,
  checks: boolean[]
): Promise<GatewayEntry> {
  const data = await load();
  const entry = data.carousels[carouselId] ?? (await getGatewayEntry(carouselId));
  entry.checks = CHECK_LABELS.map((_, i) => Boolean(checks[i]));
  entry.updatedAt = new Date().toISOString();
  data.carousels[carouselId] = entry;
  await save(data);
  return entry;
}

export async function addNote(
  carouselId: string,
  slideId: string | null,
  text: string
): Promise<GatewayNote | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const data = await load();
  const entry = data.carousels[carouselId] ?? (await getGatewayEntry(carouselId));
  const note: GatewayNote = {
    id: randomUUID(),
    slideId,
    actor: ACTOR,
    text: trimmed.slice(0, 500),
    ts: new Date().toISOString(),
  };
  entry.notes.push(note);
  entry.updatedAt = new Date().toISOString();
  data.carousels[carouselId] = entry;
  await save(data);
  await appendLog({
    ts: new Date().toISOString(),
    carouselId,
    slideId,
    from: "-",
    to: "note",
    actor: ACTOR,
    note: note.text,
  });
  return note;
}
