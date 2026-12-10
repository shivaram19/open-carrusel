// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// Doctor route: GET returns the cached report (or { ran: false }); POST runs
// the seven verify scripts sequentially, caches the report, returns it.
import { execFile } from "child_process";
import { existsSync } from "fs";
import path from "path";
import { promisify } from "util";
import { NextResponse } from "next/server";
import { readDoctorReport, writeDoctorReport } from "@/lib/observatory";
import type { DoctorReport, DoctorRun } from "@/lib/observatory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const execFileAsync = promisify(execFile);

const SCRIPTS = [
  "verify:plugins",
  "verify:knowledge",
  "verify:traces",
  "verify:gateway",
  "verify:chat",
  "verify:prompts",
  "verify:observatory",
] as const;

const TAIL_LINES = 20;

/** Stale/corrupt cache (e.g. an old scripts/doctor.mjs-format file) must not
 *  surface as a malformed report — treat it like "never ran". */
function isDoctorReport(v: unknown): v is DoctorReport {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Partial<DoctorReport>;
  return typeof r.ts === "string" && Array.isArray(r.runs);
}

export async function GET() {
  const report = await readDoctorReport();
  if (!report || !isDoctorReport(report)) return NextResponse.json({ ran: false });
  return NextResponse.json(report);
}

export async function POST() {
  // Deployment honesty: the container image ships no dev tooling (verify
  // scripts compile TS via the repo's local typescript). A doctor button that
  // silently fails would be a lying dashboard — say so instead.
  if (!existsSync(path.join(process.cwd(), "node_modules", "typescript"))) {
    return NextResponse.json(
      { error: "doctor runner is operator-side in this deployment — run npm run doctor on the operator machine" },
      { status: 503 }
    );
  }
  try {
    const runs: DoctorRun[] = [];
    for (const script of SCRIPTS) {
      const started = Date.now();
      let ok = true;
      let output = "";
      try {
        const { stdout, stderr } = await execFileAsync("npm", ["run", script], {
          timeout: 120000,
          // Chatty scripts (tsc, next) can exceed the 1 MB default on a
          // passing run, which would false-red the doctor — allow headroom.
          maxBuffer: 32 * 1024 * 1024,
        });
        output = `${stdout}${stderr}`;
      } catch (err) {
        // A failing script must not stop the remaining runs.
        ok = false;
        const e = err as { stdout?: string | Buffer; stderr?: string | Buffer; message?: string };
        output = `${e.stdout?.toString() ?? ""}${e.stderr?.toString() ?? ""}${e.message ?? ""}`;
      }
      const tail = output
        .split("\n")
        .filter((l) => l.length > 0)
        .slice(-TAIL_LINES)
        .join("\n");
      runs.push({ script, ok, durationMs: Date.now() - started, tail });
    }
    const report: DoctorReport = {
      ts: new Date().toISOString(),
      allOk: runs.every((r) => r.ok),
      runs,
    };
    await writeDoctorReport(report);
    return NextResponse.json(report);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "doctor run failed" },
      { status: 500 }
    );
  }
}
