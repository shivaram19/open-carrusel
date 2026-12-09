// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
"use client";

import { useState } from "react";
import { Download, Loader2, Check, X, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { canExport } from "@/lib/gateway-shared";
import type { GatewayState } from "@/types/gateway";

interface ExportButtonProps {
  carouselId: string;
  slideCount: number;
  gatewayState?: GatewayState;
  onExported?: () => void;
}

export function ExportButton({ carouselId, slideCount, gatewayState, onExported }: ExportButtonProps) {
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [done, setDone] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const exportAllowed = gatewayState === undefined || canExport(gatewayState);

  const handleExport = async () => {
    if (exporting || slideCount === 0 || !exportAllowed) return;
    setExporting(true);
    setDone(false);
    setDismissed(false);
    setError(null);
    setProgress({ current: 0, total: slideCount });

    try {
      const response = await fetch(`/api/carousels/${carouselId}/export`, {
        method: "POST",
      });

      if (!response.ok) {
        if (response.status === 409) {
          const body = (await response.json().catch(() => null)) as {
            error?: string;
            currentState?: string;
          } | null;
          setError(
            body?.error
              ? body.currentState
                ? `${body.error} (current state: ${body.currentState})`
                : body.error
              : "Export blocked by approval gateway"
          );
          return;
        }
        setError("Export failed");
        return;
      }

      // Check if it's SSE (progress) or direct blob (ZIP)
      const contentType = response.headers.get("Content-Type");
      if (contentType?.includes("text/event-stream")) {
        // SSE progress mode
        const reader = response.body?.getReader();
        if (!reader) return;

        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done: streamDone, value } = await reader.read();
          if (streamDone) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (line.startsWith("data: ")) {
              try {
                const data = JSON.parse(line.slice(6));
                if (data.current && data.total) {
                  setProgress({ current: data.current, total: data.total });
                }
                if (data.downloadUrl) {
                  // Trigger download
                  const a = document.createElement("a");
                  a.href = data.downloadUrl;
                  a.download = `carousel-${carouselId}.zip`;
                  a.click();
                  setDone(true);
                  onExported?.();
                }
              } catch {
                // skip
              }
            }
          }
        }
      } else {
        // Direct ZIP download
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `carousel-${carouselId}.zip`;
        a.click();
        URL.revokeObjectURL(url);
        setDone(true);
        onExported?.();
      }
    } catch (err) {
      console.error("Export error:", err);
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <Button
        onClick={handleExport}
        disabled={exporting || slideCount === 0 || !exportAllowed}
        variant="accent"
        size="sm"
        title={
          !exportAllowed
            ? `Export requires "approved" state (currently "${gatewayState}")`
            : undefined
        }
      >
      <span
        key={exporting ? "exporting" : done ? "done" : "idle"}
        className="oc-enter-pop inline-flex items-center gap-2"
      >
        {exporting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>
              {progress.current}/{progress.total}
            </span>
          </>
        ) : done ? (
          <>
            <Check className="h-4 w-4" />
            <span>Downloaded!</span>
          </>
        ) : (
          <>
            <Download className="h-4 w-4" />
            <span>Export PNG</span>
          </>
        )}
      </span>
      </Button>
      {error && !dismissed && (
        <div className="oc-enter-pop flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-destructive">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <p className="text-[11px] font-medium leading-tight">{error}</p>
          <button
            onClick={() => setDismissed(true)}
            className="text-destructive/70 hover:text-destructive transition-colors"
            aria-label="Dismiss"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
      {done && !dismissed && (
        <div className="oc-enter-pop flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5">
          <Check className="h-3.5 w-3.5 text-green-600" />
          <div className="leading-tight">
            <p className="text-[11px] font-medium">Export complete</p>
            <p className="text-xs text-muted-foreground">
              Next: hand-off to the content-scheduler workflow (Instagram publishing).
            </p>
          </div>
          <button
            onClick={() => setDismissed(true)}
            className="text-muted-foreground hover:text-foreground transition-colors"
            aria-label="Dismiss"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}
