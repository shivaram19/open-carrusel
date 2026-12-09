// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
import { readFile } from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import type { TraceEntry } from "@/lib/traces";
import { replayTrace } from "@/lib/observatory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROOT = path.resolve(process.cwd());
const FILE_RE = /^[0-9-]+\.jsonl$/;

/** Minimal shape check: enough for replayTrace to consume the row. */
function isReplayableTrace(raw: unknown): raw is TraceEntry {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const t = raw as Partial<TraceEntry>;
  return (
    typeof t.ts === "string" &&
    typeof t.promptVersion === "string" &&
    Array.isArray(t.plugins) &&
    Array.isArray(t.knowledge)
  );
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const file = sp.get("file") ?? "";
  const ts = sp.get("ts") ?? "";
  if (!FILE_RE.test(file)) {
    return NextResponse.json({ error: "invalid file" }, { status: 400 });
  }
  if (!ts) {
    return NextResponse.json({ error: "missing ts" }, { status: 400 });
  }

  let content: string;
  try {
    content = await readFile(path.join(ROOT, "data", "traces", file), "utf-8");
  } catch {
    return NextResponse.json({ error: "trace file not found" }, { status: 404 });
  }

  // Timestamps can repeat within a file; the dashboard lists newest-first, so
  // the LAST matching line is the row the user clicked.
  let row: TraceEntry | null = null;
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (isReplayableTrace(parsed) && parsed.ts === ts) row = parsed;
  }
  if (!row) {
    return NextResponse.json({ error: "trace row not found" }, { status: 404 });
  }

  try {
    return NextResponse.json(await replayTrace(row));
  } catch (err) {
    const message = err instanceof Error ? err.message : "replay failed";
    // Unknown prompt version id: the run's inputs are gone from the store —
    // that's a missing resource, not a server error.
    if (message.startsWith("Prompt version not found:")) {
      return NextResponse.json({ error: message }, { status: 404 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
