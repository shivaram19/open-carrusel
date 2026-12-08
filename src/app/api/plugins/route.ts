// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
import { NextResponse } from "next/server";
import { listPluginSummaries } from "@/lib/plugins";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const { plugins, warnings } = await listPluginSummaries();
  return NextResponse.json({ plugins, warnings });
}
