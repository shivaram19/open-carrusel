// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
import { NextResponse } from "next/server";
import { addNote, getGatewayEntry } from "@/lib/gateway";
import { getCarousel } from "@/lib/carousels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  let body: { slideId?: string | null; text?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const slideId = body.slideId ?? null;
  if (slideId) {
    const carousel = await getCarousel(id);
    if (!carousel || !carousel.slides.some((s) => s.id === slideId)) {
      return NextResponse.json({ error: "Slide not found in carousel" }, { status: 404 });
    }
  }
  const note = await addNote(id, slideId, typeof body.text === "string" ? body.text : "");
  if (!note) {
    return NextResponse.json({ error: "Empty note" }, { status: 400 });
  }
  const entry = await getGatewayEntry(id);
  return NextResponse.json({ note, entry }, { status: 201 });
}
