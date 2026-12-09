// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
import { NextRequest, NextResponse } from "next/server";
import { readTraces } from "@/lib/observatory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  // Empty searchParam values (?promptVersion=) mean "absent", not
  // exact-match-on-"" — the latter would silently return zero rows.
  const pick = (v: string | null): string | undefined => (v ? v : undefined);
  const filter = {
    promptVersion: pick(sp.get("promptVersion")),
    plugin: pick(sp.get("plugin")),
    date: pick(sp.get("date")),
  };
  return NextResponse.json(await readTraces(filter));
}
