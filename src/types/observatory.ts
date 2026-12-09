// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
// Wire shapes for the observatory APIs (/api/doctor, /api/traces,
// /api/traces/replay). Mirrored from src/lib/observatory.ts so client
// components never import the Node-side lib.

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

export interface TraceRow {
  ts: string;
  promptVersion: string;
  plugins: string[];
  knowledge: string[];
  carouselId: string | null;
  slideCountBefore: number;
  slideCountAfter: number | null;
  durationMs: number;
  sessionId: string | null;
  iterations?: number;
  failed?: boolean;
}

export interface TraceFacets {
  promptVersions: string[];
  plugins: string[];
  dates: string[];
  total: number;
}

export interface TraceReadResult {
  rows: TraceRow[];
  facets: TraceFacets;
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
