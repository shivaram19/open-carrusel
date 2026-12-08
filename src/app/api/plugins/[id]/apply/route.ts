// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
import { NextResponse } from "next/server";
import { getEnabledPlugins } from "@/lib/plugins";
import { createPreset } from "@/lib/style-presets";
import { getBrand } from "@/lib/brand";
import { DIMENSIONS, type AspectRatio } from "@/types/carousel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ASPECT_RATIOS = Object.keys(DIMENSIONS) as AspectRatio[];

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const plugins = await getEnabledPlugins();
  const plugin = plugins.find((p) => p.manifest.id === id);
  if (!plugin?.stylePreset) {
    return NextResponse.json({ error: "Plugin not found" }, { status: 404 });
  }

  const sp = plugin.stylePreset;
  const brand = await getBrand();
  const rawAspect = sp.aspectRatio;
  const aspectRatio: AspectRatio =
    typeof rawAspect === "string" && ASPECT_RATIOS.includes(rawAspect as AspectRatio)
      ? (rawAspect as AspectRatio)
      : "4:5";
  const preset = await createPreset({
    name: (sp.name as string) ?? plugin.manifest.name,
    description: (sp.description as string) ?? "",
    brand,
    designRules: (sp.designRules as string) ?? "",
    exampleSlideHtml: (sp.exampleSlideHtml as string) ?? "",
    aspectRatio,
    tags: Array.isArray(sp.tags) ? (sp.tags as string[]) : [],
  });

  return NextResponse.json({ ok: true, presetId: preset.id, ...preset }, { status: 201 });
}
