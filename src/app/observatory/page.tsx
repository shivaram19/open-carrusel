// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Activity, ArrowLeft, Loader2, Play, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SiteFooter } from "@/components/layout/SiteFooter";
import type { PromptStatus } from "@/types/prompts";
import type {
  DoctorReport,
  ReplayResult,
  TraceReadResult,
  TraceRow,
} from "@/types/observatory";

type DoctorState =
  | { kind: "loading" }
  | { kind: "not-run" }
  | { kind: "report"; report: DoctorReport }
  | { kind: "error"; message: string; previous?: DoctorReport };

interface TraceFilterSelection {
  promptVersion?: string;
  plugin?: string;
  date?: string;
}

function isDoctorReport(v: unknown): v is DoctorReport {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Partial<DoctorReport>;
  return typeof r.ts === "string" && Array.isArray(r.runs);
}

function isPromptStatus(v: unknown): v is PromptStatus {
  return typeof v === "object" && v !== null && "active" in v;
}

function selectClass() {
  return "text-xs border border-border rounded-md bg-background px-2 py-1.5 text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";
}

export default function ObservatoryPage() {
  // ---- doctor ----
  const [doctor, setDoctor] = useState<DoctorState>({ kind: "loading" });
  const [doctorRunning, setDoctorRunning] = useState(false);

  // ---- prompt status (vitals: last eval + prompt store) ----
  const [promptStatus, setPromptStatus] = useState<PromptStatus | null>(null);
  const [promptStatusError, setPromptStatusError] = useState(false);

  // ---- traces ----
  const [traces, setTraces] = useState<TraceReadResult | null>(null);
  const [tracesLoading, setTracesLoading] = useState(true);
  const [tracesError, setTracesError] = useState(false);
  const [promptFilter, setPromptFilter] = useState("all");
  const [pluginFilter, setPluginFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");

  // ---- replay ----
  const [replay, setReplay] = useState<{ ts: string; data: ReplayResult } | null>(null);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [replayingTs, setReplayingTs] = useState<string | null>(null);

  const fetchTraces = useCallback(async (filter: TraceFilterSelection) => {
    setTracesLoading(true);
    setTracesError(false);
    try {
      const params = new URLSearchParams();
      if (filter.promptVersion) params.set("promptVersion", filter.promptVersion);
      if (filter.plugin) params.set("plugin", filter.plugin);
      if (filter.date) params.set("date", filter.date);
      const qs = params.toString();
      const res = await fetch(`/api/traces${qs ? `?${qs}` : ""}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setTraces((await res.json()) as TraceReadResult);
    } catch {
      setTracesError(true);
    } finally {
      setTracesLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/doctor")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("bad response"))))
      .then((data: unknown) => {
        if (cancelled) return;
        if (isDoctorReport(data)) setDoctor({ kind: "report", report: data });
        else setDoctor({ kind: "not-run" });
      })
      .catch(() => {
        if (!cancelled) setDoctor({ kind: "error", message: "could not load doctor report" });
      });

    fetch("/api/prompts")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("bad response"))))
      .then((data: unknown) => {
        if (cancelled) return;
        if (isPromptStatus(data)) setPromptStatus(data);
        else setPromptStatusError(true);
      })
      .catch(() => {
        if (!cancelled) setPromptStatusError(true);
      });

    fetchTraces({});
    return () => {
      cancelled = true;
    };
  }, [fetchTraces]);

  const runDoctor = async () => {
    setDoctorRunning(true);
    try {
      const res = await fetch("/api/doctor", { method: "POST" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: unknown = await res.json();
      if (isDoctorReport(data)) setDoctor({ kind: "report", report: data });
      else throw new Error("malformed doctor report");
    } catch (err) {
      // keep last-known-good report on transient failures; render it below
      // the error so a blip never erases the last green state from view
      setDoctor((prev) => ({
        kind: "error",
        message: err instanceof Error ? err.message : "doctor run failed",
        previous: prev.kind === "report" ? prev.report : undefined,
      }));
    } finally {
      setDoctorRunning(false);
    }
  };

  const applyFilters = () => {
    fetchTraces({
      promptVersion: promptFilter === "all" ? undefined : promptFilter,
      plugin: pluginFilter === "all" ? undefined : pluginFilter,
      date: dateFilter === "all" ? undefined : dateFilter,
    });
  };

  const handleReplay = async (row: TraceRow) => {
    setReplayingTs(row.ts);
    setReplayError(null);
    // The traces API rows carry no filename, but daily files are named by
    // their date and ts starts with it: data/traces/<YYYY-MM-DD>.jsonl.
    const file = `${row.ts.slice(0, 10)}.jsonl`;
    try {
      const res = await fetch(
        `/api/traces/replay?file=${file}&ts=${encodeURIComponent(row.ts)}`
      );
      if (res.status === 404) {
        setReplay(null);
        setReplayError("row or prompt version not found");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ReplayResult;
      setReplay({ ts: row.ts, data });
    } catch (err) {
      // keep last-known-good replay panel; show the error alongside it
      setReplayError(err instanceof Error ? `replay failed: ${err.message}` : "replay failed");
    } finally {
      setReplayingTs(null);
    }
  };

  // UTC, not local: row ts values and trace filenames are all UTC-derived,
  // so a local-date comparison would drop early-morning rows east of UTC.
  const today = new Date().toISOString().slice(0, 10);
  const rowsToday = traces?.rows.filter((r) => r.ts.startsWith(today)).length ?? 0;

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      {/* header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Observatory</h1>
          <p className="text-sm text-muted-foreground">
            system health — the iteration loop, visible
          </p>
        </div>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/">
            <ArrowLeft className="h-3.5 w-3.5" />
            back to carousels
          </Link>
        </Button>
      </div>

      {/* doctor */}
      <section className="rounded-lg border border-border bg-surface p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold inline-flex items-center gap-1.5">
            <Stethoscope className="h-4 w-4" />
            Doctor
          </h2>
          <Button size="sm" onClick={runDoctor} disabled={doctorRunning}>
            {doctorRunning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {doctorRunning ? "Running… ~15s" : "Run doctor"}
          </Button>
        </div>

        {doctor.kind === "loading" && (
          <p className="text-xs text-muted-foreground">loading doctor report…</p>
        )}
        {doctor.kind === "not-run" && (
          <p className="text-sm text-muted-foreground">
            doctor not run yet — click Run doctor
          </p>
        )}
        {doctor.kind === "error" && (
          <div className="space-y-2">
            <p className="text-sm text-destructive">{doctor.message}</p>
            {doctor.previous && (
              <p className="text-xs text-muted-foreground">
                last successful report: {new Date(doctor.previous.ts).toLocaleString()} ·{" "}
                {doctor.previous.allOk ? "all green" : "failures"} ·{" "}
                {doctor.previous.runs.length} scripts
              </p>
            )}
          </div>
        )}
        {doctor.kind === "report" && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Badge variant={doctor.report.allOk ? "success" : "destructive"}>
                {doctor.report.allOk ? "all green" : "failures"}
              </Badge>
              <span>
                ran {new Date(doctor.report.ts).toLocaleString()} · {doctor.report.runs.length}{" "}
                scripts
              </span>
            </div>
            <ul className="divide-y divide-border">
              {doctor.report.runs.map((run) => (
                <li key={run.script} className="py-2 space-y-1">
                  <div className="flex items-center gap-2 text-sm">
                    <Badge variant={run.ok ? "success" : "destructive"}>
                      {run.ok ? "✓" : "✗"}
                    </Badge>
                    <span className="font-mono text-xs">{run.script}</span>
                    <span className="text-xs text-muted-foreground ml-auto">
                      {run.durationMs} ms
                    </span>
                  </div>
                  <details>
                    <summary className="text-xs text-muted-foreground cursor-pointer hover:text-foreground">
                      output tail
                    </summary>
                    <pre className="text-xs max-h-40 overflow-auto whitespace-pre-wrap bg-muted rounded-md p-2 mt-1">
                      {run.tail}
                    </pre>
                  </details>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* vitals */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-lg border border-border bg-surface p-4 space-y-1">
          <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide inline-flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            Trace volume
          </h3>
          {traces ? (
            <>
              <p className="text-2xl font-semibold">{traces.facets.total}</p>
              <p className="text-xs text-muted-foreground">
                {rowsToday} today · {traces.rows.length} shown (capped)
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {tracesError ? "traces unavailable" : "loading…"}
            </p>
          )}
        </div>

        <div className="rounded-lg border border-border bg-surface p-4 space-y-2">
          <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Last eval
          </h3>
          {promptStatusError && (
            <p className="text-sm text-muted-foreground">prompt status unavailable</p>
          )}
          {!promptStatusError && promptStatus === null && (
            <p className="text-sm text-muted-foreground">loading…</p>
          )}
          {promptStatus !== null && promptStatus.lastEval === null && (
            <p className="text-sm text-muted-foreground">no eval run yet</p>
          )}
          {promptStatus !== null && promptStatus.lastEval !== null && (
            <>
              <div className="flex items-center gap-2">
                <Badge variant={promptStatus.lastEval.passed ? "success" : "destructive"}>
                  {promptStatus.lastEval.passed ? "passed" : "failed"}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {new Date(promptStatus.lastEval.ts).toLocaleString()}
                </span>
              </div>
              <ul className="text-xs space-y-0.5">
                {Object.entries(promptStatus.lastEval.scenarioPasses).map(([name, ok]) => (
                  <li key={name} className="flex items-center gap-1.5">
                    <span className={ok ? "text-green-600" : "text-destructive"}>
                      {ok ? "✓" : "✗"}
                    </span>
                    <span className="text-muted-foreground">{name}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <div className="rounded-lg border border-border bg-surface p-4 space-y-2">
          <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Prompt store
          </h3>
          {promptStatusError && (
            <p className="text-sm text-muted-foreground">prompt status unavailable</p>
          )}
          {!promptStatusError && promptStatus === null && (
            <p className="text-sm text-muted-foreground">loading…</p>
          )}
          {promptStatus !== null && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" title="production prompt version">
                {promptStatus.active ? promptStatus.active.id : "none"}
              </Badge>
              {promptStatus.staging !== null ? (
                <Badge variant="info" title="staging candidate — promotion requires a full eval pass">
                  {promptStatus.staging.id}
                </Badge>
              ) : (
                <span className="text-xs text-muted-foreground">no staging</span>
              )}
            </div>
          )}
        </div>
      </section>

      {/* trace inspector */}
      <section className="rounded-lg border border-border bg-surface p-4 space-y-3">
        <h2 className="text-sm font-semibold">Trace inspector</h2>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="prompt version filter"
            className={selectClass()}
            value={promptFilter}
            onChange={(e) => setPromptFilter(e.target.value)}
          >
            <option value="all">all prompt versions</option>
            {(traces?.facets.promptVersions ?? []).map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <select
            aria-label="plugin filter"
            className={selectClass()}
            value={pluginFilter}
            onChange={(e) => setPluginFilter(e.target.value)}
          >
            <option value="all">all plugins</option>
            {(traces?.facets.plugins ?? []).map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select
            aria-label="date filter"
            className={selectClass()}
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
          >
            <option value="all">all dates</option>
            {(traces?.facets.dates ?? []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <Button size="sm" variant="outline" onClick={applyFilters} disabled={tracesLoading}>
            {tracesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Apply
          </Button>
        </div>

        {tracesError && <p className="text-sm text-destructive">could not load traces</p>}
        {!tracesError && tracesLoading && traces === null && (
          <p className="text-sm text-muted-foreground">loading traces…</p>
        )}
        {!tracesError && traces !== null && traces.rows.length === 0 && (
          <p className="text-sm text-muted-foreground">no traces match these filters</p>
        )}
        {!tracesError && traces !== null && traces.rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground border-b border-border">
                  <th className="py-1.5 pr-3 font-medium">ts</th>
                  <th className="py-1.5 pr-3 font-medium">prompt</th>
                  <th className="py-1.5 pr-3 font-medium">plugins</th>
                  <th className="py-1.5 pr-3 font-medium">slides</th>
                  <th className="py-1.5 pr-3 font-medium">ms</th>
                  <th className="py-1.5 pr-3 font-medium">iter</th>
                  <th className="py-1.5 pr-3 font-medium">failed</th>
                  <th className="py-1.5 font-medium" />
                </tr>
              </thead>
              <tbody>
                {traces.rows.map((row, idx) => (
                  <tr
                    key={`${row.ts}-${row.sessionId ?? ""}-${idx}`}
                    className="border-b border-border/50"
                  >
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      {new Date(row.ts).toLocaleTimeString()}
                    </td>
                    <td className="py-1.5 pr-3">
                      <Badge variant="secondary">{row.promptVersion}</Badge>
                    </td>
                    <td className="py-1.5 pr-3 text-muted-foreground" title={row.plugins.join(", ")}>
                      {row.plugins.length}
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      {row.slideCountBefore}→{row.slideCountAfter ?? "—"}
                    </td>
                    <td className="py-1.5 pr-3 text-muted-foreground">{row.durationMs}</td>
                    <td className="py-1.5 pr-3 text-muted-foreground">
                      {row.iterations ?? "—"}
                    </td>
                    <td className="py-1.5 pr-3">
                      {row.failed === true && <Badge variant="destructive">yes</Badge>}
                    </td>
                    <td className="py-1.5 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleReplay(row)}
                        disabled={replayingTs !== null}
                      >
                        {replayingTs === row.ts ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        Replay
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {replayError !== null && <p className="text-sm text-destructive">{replayError}</p>}
        {replay !== null && (
          <div className="space-y-2 border border-border rounded-md p-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">replay of {replay.ts}</span>
              <Badge variant="secondary">{replay.data.inputs.promptVersion}</Badge>
              {replay.data.inputs.plugins.map((p) => (
                <Badge key={p} variant="outline">
                  {p}
                </Badge>
              ))}
            </div>
            {replay.data.inputs.knowledge.length > 0 && (
              <div className="text-xs text-muted-foreground space-y-0.5">
                {replay.data.inputs.knowledge.map((k) => (
                  <p key={k}>knowledge: {k}</p>
                ))}
              </div>
            )}
            {replay.data.inputs.missingKnowledge.length > 0 && (
              <p className="text-xs text-destructive">
                missing knowledge: {replay.data.inputs.missingKnowledge.join(", ")}
              </p>
            )}
            <p className="text-xs text-muted-foreground">{replay.data.note}</p>
            <pre className="text-xs max-h-96 overflow-auto whitespace-pre-wrap border border-border rounded-md p-3">
              {replay.data.systemPrompt}
            </pre>
          </div>
        )}
      </section>

      {/* note */}
      <p className="text-xs text-muted-foreground">
        Trace view caps at 500 most recent rows; deeper history is in data/traces/. Replay is a
        static reconstruction of the prompt-version, plugin, and knowledge inputs — the
        carousel&apos;s live state at run time is not recorded.
      </p>

      <SiteFooter />
    </div>
  );
}
