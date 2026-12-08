// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
"use client";

import { useCallback, useEffect, useState } from "react";
import { Puzzle, Loader2, Check } from "lucide-react";
import type { PluginSummary } from "@/types/plugin";

interface PresetPreview {
  exampleSlideHtml?: string;
  aspectRatio?: unknown;
}

const FONTS_LINK =
  '<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">';

const ASPECT_CLASS: Record<string, string> = {
  "1:1": "aspect-square",
  "4:5": "aspect-[4/5]",
  "9:16": "aspect-[9/16]",
};

function previewAspectClass(aspectRatio: unknown): string {
  return (
    (typeof aspectRatio === "string" && ASPECT_CLASS[aspectRatio]) ||
    "aspect-[4/5]"
  );
}

function hasStylePreset(p: PluginSummary): boolean {
  return p.capabilities.includes("style-preset");
}

function wrapPreview(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">${FONTS_LINK}<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;}</style></head><body>${html}</body></html>`;
}

interface PluginsPanelProps {
  onApplied?: (presetId: string) => void;
}

export function PluginsPanel({ onApplied }: PluginsPanelProps) {
  const [plugins, setPlugins] = useState<PluginSummary[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [presets, setPresets] = useState<Record<string, PresetPreview>>({});
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/plugins");
      if (!res.ok) {
        setLoadError(true);
        return;
      }
      const data: { plugins: PluginSummary[]; warnings: string[] } =
        await res.json();
      setPlugins(data.plugins);
      setWarnings(data.warnings ?? []);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const fetchPreset = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/plugins/${id}/preset`);
      if (!res.ok) return;
      const sp: PresetPreview = await res.json();
      if (sp.exampleSlideHtml) {
        setPresets((prev) => ({ ...prev, [id]: sp }));
      }
    } catch {
      // preview is best-effort
    }
  }, []);

  useEffect(() => {
    for (const p of plugins) {
      if (p.enabled && hasStylePreset(p) && !presets[p.id]) {
        fetchPreset(p.id);
      }
    }
  }, [plugins, presets, fetchPreset]);

  const toggle = async (plugin: PluginSummary) => {
    setBusyId(plugin.id);
    setApplyError(null);
    try {
      const res = await fetch(`/api/plugins/${plugin.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !plugin.enabled }),
      });
      if (!res.ok) return;
      setPlugins((prev) =>
        prev.map((p) =>
          p.id === plugin.id ? { ...p, enabled: !p.enabled } : p
        )
      );
    } catch {
      // network error — state unchanged
    } finally {
      setBusyId(null);
    }
  };

  const applyPreset = async (plugin: PluginSummary) => {
    setBusyId(plugin.id);
    setApplyError(null);
    setAppliedId(null);
    try {
      const res = await fetch(`/api/plugins/${plugin.id}/apply`, {
        method: "POST",
      });
      if (res.ok) {
        setAppliedId(plugin.id);
        const data: { presetId?: unknown } = await res.json();
        if (typeof data.presetId === "string") {
          onApplied?.(data.presetId);
        }
      } else {
        const data: { error?: string } = await res.json();
        setApplyError(data.error ?? "Apply failed");
      }
    } catch {
      setApplyError("Apply failed");
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3">
      <div className="flex items-center gap-2 px-1">
        <Puzzle className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-sm font-medium">Plugins</h2>
      </div>

      {warnings.map((w) => (
        <div
          key={w}
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          role="alert"
        >
          {w}
        </div>
      ))}

      {loadError && (
        <div
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          role="alert"
        >
          Couldn&apos;t load plugins — check the server
        </div>
      )}

      {!loadError && plugins.length === 0 && (
        <p className="text-xs text-muted-foreground px-1">
          No plugins installed.
        </p>
      )}

      {plugins.map((plugin) => {
        const preview =
          plugin.enabled && hasStylePreset(plugin)
            ? presets[plugin.id]
            : undefined;
        const busy = busyId === plugin.id;
        return (
          <div
            key={plugin.id}
            className="rounded-lg border border-border bg-background p-3 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{plugin.name}</p>
                <p className="text-xs text-muted-foreground">
                  {plugin.kind} · v{plugin.version}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={plugin.enabled}
                aria-label={`Enable ${plugin.name}`}
                disabled={busy}
                onClick={() => toggle(plugin)}
                className={`relative shrink-0 h-5 w-9 rounded-full transition-colors disabled:opacity-50 ${
                  plugin.enabled ? "bg-accent" : "bg-muted"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    plugin.enabled ? "translate-x-4.5" : "translate-x-0.5"
                  }`}
                />
              </button>
            </div>

            {plugin.description && (
              <p className="text-xs text-muted-foreground">
                {plugin.description}
              </p>
            )}

            {plugin.enabled && hasStylePreset(plugin) && preview?.exampleSlideHtml && (
              <div className="space-y-2">
                <iframe
                  title={`${plugin.name} preview`}
                  sandbox=""
                  srcDoc={wrapPreview(preview.exampleSlideHtml)}
                  className={`w-full ${previewAspectClass(preview.aspectRatio)} rounded-md border border-border bg-background`}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => applyPreset(plugin)}
                  className="w-full text-xs font-medium rounded-md border border-accent text-accent bg-accent/10 hover:bg-accent/20 transition-colors px-3 py-1.5 disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin inline" />
                  ) : appliedId === plugin.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 inline" /> Applied
                    </>
                  ) : (
                    "Use as style preset"
                  )}
                </button>
              </div>
            )}

            {plugin.enabled && plugin.kind === "marketing" && (
              <p className="text-xs text-muted-foreground">
                Rules active in every chat session.
              </p>
            )}
          </div>
        );
      })}

      {applyError && (
        <p className="text-xs text-destructive px-1">{applyError}</p>
      )}
    </div>
  );
}
