// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// Approval gateway pure state machine — safe to import from client components.
// The fs-backed persistence layer lives in ./gateway, which re-exports these.
import type { GatewayState } from "@/types/gateway";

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
