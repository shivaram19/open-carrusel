// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
import { NextResponse } from "next/server";
import { getGatewayEntry, setChecks, transition } from "@/lib/gateway";
import type { GatewayState } from "@/types/gateway";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  let body: { to?: GatewayState; note?: string; checks?: boolean[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { to, note, checks } = body;
  if (!to || !["draft", "staged", "approved", "exported"].includes(to)) {
    return NextResponse.json({ error: "Invalid target state" }, { status: 400 });
  }
  if (Array.isArray(checks)) {
    await setChecks(id, checks);
  }
  const result = await transition(id, to, typeof note === "string" ? note : undefined);
  if (!result.ok) {
    const entry = await getGatewayEntry(id);
    return NextResponse.json(
      { error: result.error, currentState: entry.state },
      { status: 409 }
    );
  }
  return NextResponse.json({ entry: result.entry });
}
