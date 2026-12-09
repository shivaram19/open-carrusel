// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
import type { BrandConfig } from "@/types/brand";
import type { Carousel } from "@/types/carousel";
import type { StylePreset } from "@/types/style-preset";
import type { KnowledgeChunk } from "@/types/knowledge";
import { DIMENSIONS, MAX_SLIDES } from "@/types/carousel";

// The fixed prompt text lives in the versioned artifact (prompt-base-v1.ts,
// stored via lib/prompts.ts); this function only builds the dynamic sections
// and injects them at the {{DYNAMIC_SECTIONS}} marker.
export function buildSystemPrompt(
  baseContent: string,
  brand: BrandConfig,
  carousel?: Carousel | null,
  stylePreset?: StylePreset | null,
  pluginFragments: string[] = [],
  knowledgeChunks: KnowledgeChunk[] = []
): string {
  const brandSection = brand.name
    ? `## Brand identity
- Name: ${brand.name}
- Primary: ${brand.colors.primary} | Secondary: ${brand.colors.secondary} | Accent: ${brand.colors.accent}
- Background: ${brand.colors.background} | Surface: ${brand.colors.surface}
- Heading font: "${brand.fonts.heading}" | Body font: "${brand.fonts.body}"
- Logo: ${brand.logoPath ? brand.logoPath : "none"}
- Style: ${brand.styleKeywords.length > 0 ? brand.styleKeywords.join(", ") : "professional, clean"}`
    : `## Brand not configured
Use professional defaults: dark text on white/light backgrounds, Inter font, clean minimal style.`;

  const carouselSection = carousel
    ? `## Current carousel
- ID: ${carousel.id}
- Name: "${carousel.name}"
- Aspect ratio: ${carousel.aspectRatio} (${DIMENSIONS[carousel.aspectRatio].width}x${DIMENSIONS[carousel.aspectRatio].height}px)
- Slides: ${carousel.slides.length}/${MAX_SLIDES}
${carousel.slides.length > 0 ? carousel.slides.map((s) => `  - Slide ${s.order + 1} (ID: ${s.id})${s.notes ? ` — ${s.notes}` : ""}`).join("\n") : "  (no slides yet)"}
${(carousel.referenceImages?.length ?? 0) > 0 ? `\n## Reference images\n${carousel.referenceImages.map((r) => `- "${r.name}" → ${r.absPath}`).join("\n")}` : ""}`
    : "";

  const presetSection = stylePreset
    ? `## Active style preset: "${stylePreset.name}"
Follow these design rules for ALL slides:
${stylePreset.designRules}

${stylePreset.exampleSlideHtml ? `Example slide HTML for reference:\n\`\`\`html\n${stylePreset.exampleSlideHtml.substring(0, 500)}\n\`\`\`` : ""}`
    : "";

  const pluginSection =
    pluginFragments.length > 0
      ? `## Plugin guidance (enabled marketing packs — follow these rules)\n\n${pluginFragments.join("\n\n---\n\n")}`
      : "";

  const knowledgeSection =
    knowledgeChunks.length > 0
      ? `## Knowledge base — Adinath brand rules (retrieved; follow these)
${knowledgeChunks
  .map((c) => `### ${c.title} (source: ${c.path})\n\`\`\`\n${c.excerpt}\n\`\`\``)
  .join("\n\n")}`
      : "";

  const dynamicSections = [
    brandSection,
    carouselSection,
    presetSection,
    pluginSection,
    knowledgeSection,
  ]
    .filter(Boolean)
    .join("\n\n");

  if (!baseContent.includes("{{DYNAMIC_SECTIONS}}")) {
    throw new Error("Prompt base content missing {{DYNAMIC_SECTIONS}} marker");
  }
  return baseContent.replace("{{DYNAMIC_SECTIONS}}", dynamicSections);
}
