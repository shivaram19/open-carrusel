// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
import { Badge } from "@/components/ui/badge";
import type { GatewayState } from "@/types/gateway";

const VARIANTS: Record<GatewayState, "secondary" | "accent" | "success" | "info"> = {
  draft: "secondary",
  staged: "accent",
  approved: "success",
  exported: "info",
};

export function GatewayStateChip({ state }: { state: GatewayState }) {
  return (
    <Badge variant={VARIANTS[state]} className="text-[10px] uppercase tracking-wide" title={`Gateway state: ${state}`}>
      {state}
    </Badge>
  );
}
