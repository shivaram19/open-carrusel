// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
export type PromptLabel = "production" | "staging" | null;

export interface PromptVersion {
  id: string;
  content: string;
  label: PromptLabel;
  createdAt: string;
}

export interface PromptStore {
  name: string;
  versions: PromptVersion[];
}

export interface EvalReportSummary {
  ts: string;
  passed: boolean;
  reportFile: string;
  scenarioPasses: Record<string, boolean>;
}

export interface PromptStatus {
  active: PromptVersion | null;
  staging: PromptVersion | null;
  lastEval: EvalReportSummary | null;
}
