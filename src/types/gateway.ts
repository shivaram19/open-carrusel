// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
export type GatewayState = "draft" | "staged" | "approved" | "exported";

export interface GatewayNote {
  id: string;
  /** null = carousel-level note */
  slideId: string | null;
  actor: string;
  text: string;
  ts: string;
}

export interface GatewayEntry {
  state: GatewayState;
  /** 6 pre-posting attestations (see research-backed-fundamentals.md §7); all true required to approve */
  checks: boolean[];
  notes: GatewayNote[];
  updatedAt: string;
}

export interface GatewayData {
  carousels: Record<string, GatewayEntry>;
}

export interface GatewayLogEvent {
  ts: string;
  carouselId: string;
  slideId: string | null;
  from: string;
  to: string;
  actor: string;
  note?: string;
}
