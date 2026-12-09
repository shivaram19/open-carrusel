// Function tools exposed to the chat model.
// Each tool is a thin typed wrapper over an existing, separately verified
// lib function in carousels.ts — replacing the old agent's untyped Bash
// file edits with parameterized mutations (same reliability argument as
// parameterized queries over string-built SQL).
import {
  getCarousel,
  addSlide,
  updateSlide,
  deleteSlide,
  reorderSlides,
  updateCarousel,
} from "./carousels";
import { MAX_SLIDES } from "@/types/carousel";

const HTML_PREVIEW_CHARS = 2000;

export interface AiToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const AI_TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "get_carousel",
      description:
        "Get the current state of the carousel being edited: name, aspect ratio, caption, hashtags, and all slides with their ids, order, HTML, and notes. Call this before making changes if you are unsure of current slide ids or content.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "add_slide",
      description: `Append a new slide to the carousel. HTML may include inline CSS. Maximum ${MAX_SLIDES} slides total; the tool reports failure at the cap. If this slide will be the carousel's LAST slide, it must contain exactly one call-to-action (follow, save, share, comment, DM, or link in bio).`,
      parameters: {
        type: "object",
        properties: {
          html: { type: "string", description: "Full HTML for the slide" },
          notes: { type: "string", description: "Operator-facing notes (optional)" },
        },
        required: ["html"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_slide",
      description:
        "Replace the HTML and/or notes of an existing slide. Previous HTML is kept in version history automatically. Use get_carousel first to learn slide ids.",
      parameters: {
        type: "object",
        properties: {
          slideId: { type: "string" },
          html: { type: "string" },
          notes: { type: "string" },
        },
        required: ["slideId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_slide",
      description: "Remove a slide by id. Remaining slides are re-ordered automatically.",
      parameters: {
        type: "object",
        properties: { slideId: { type: "string" } },
        required: ["slideId"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "reorder_slides",
      description:
        "Set the order of all slides. Pass every slide id in the desired sequence (from get_carousel).",
      parameters: {
        type: "object",
        properties: {
          slideIds: { type: "array", items: { type: "string" } },
        },
        required: ["slideIds"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_carousel_meta",
      description:
        "Update carousel metadata: name, Instagram caption, or hashtags. Omit fields you don't want to change.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          caption: { type: "string" },
          hashtags: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    },
  },
];

function truncate(html: string): string {
  return html.length > HTML_PREVIEW_CHARS
    ? html.slice(0, HTML_PREVIEW_CHARS) + "\n…[truncated]"
    : html;
}

export async function executeTool(
  carouselId: string,
  name: string,
  argsJson: string
): Promise<string> {
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(argsJson || "{}");
  } catch {
    return JSON.stringify({ ok: false, error: "Invalid JSON arguments" });
  }
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);

  switch (name) {
    case "get_carousel": {
      const carousel = await getCarousel(carouselId);
      if (!carousel) return JSON.stringify({ ok: false, error: "Carousel not found" });
      return JSON.stringify({
        ok: true,
        id: carousel.id,
        name: carousel.name,
        aspectRatio: carousel.aspectRatio,
        caption: carousel.caption ?? null,
        hashtags: carousel.hashtags ?? [],
        slides: carousel.slides.map((s) => ({
          id: s.id,
          order: s.order,
          html: truncate(s.html),
          notes: s.notes,
        })),
      });
    }
    case "add_slide": {
      const html = str(args.html);
      if (!html) return JSON.stringify({ ok: false, error: "html is required" });
      const slide = await addSlide(carouselId, html, str(args.notes) ?? "");
      if (!slide) {
        return JSON.stringify({
          ok: false,
          error: `Could not add slide (carousel missing or ${MAX_SLIDES}-slide cap reached)`,
        });
      }
      return JSON.stringify({ ok: true, slideId: slide.id, order: slide.order });
    }
    case "update_slide": {
      const slideId = str(args.slideId);
      if (!slideId) return JSON.stringify({ ok: false, error: "slideId is required" });
      const updates: { html?: string; notes?: string } = {};
      const html = str(args.html);
      const notes = str(args.notes);
      if (html !== undefined) updates.html = html;
      if (notes !== undefined) updates.notes = notes;
      if (Object.keys(updates).length === 0) {
        return JSON.stringify({ ok: false, error: "Nothing to update — pass html and/or notes" });
      }
      const slide = await updateSlide(carouselId, slideId, updates);
      if (!slide) return JSON.stringify({ ok: false, error: "Slide not found" });
      return JSON.stringify({ ok: true, slideId: slide.id });
    }
    case "delete_slide": {
      const slideId = str(args.slideId);
      if (!slideId) return JSON.stringify({ ok: false, error: "slideId is required" });
      const ok = await deleteSlide(carouselId, slideId);
      return JSON.stringify({ ok, error: ok ? undefined : "Slide not found" });
    }
    case "reorder_slides": {
      const slideIds = Array.isArray(args.slideIds)
        ? args.slideIds.filter((x): x is string => typeof x === "string")
        : null;
      if (!slideIds) return JSON.stringify({ ok: false, error: "slideIds must be an array of strings" });
      // Set-equality guard: reorderSlides REPLACES the slide array, so a
      // partial list would silently drop unlisted slides from the carousel.
      const current = await getCarousel(carouselId);
      if (!current) return JSON.stringify({ ok: false, error: "Carousel not found" });
      const currentIds = new Set(current.slides.map((s) => s.id));
      if (slideIds.length !== currentIds.size || slideIds.some((id) => !currentIds.has(id))) {
        return JSON.stringify({
          ok: false,
          error:
            "slideIds must list EVERY slide id exactly once. Call get_carousel for the current ids.",
        });
      }
      const ok = await reorderSlides(carouselId, slideIds);
      return JSON.stringify({ ok, error: ok ? undefined : "Reorder failed" });
    }
    case "set_carousel_meta": {
      const updates: {
        name?: string;
        caption?: string;
        hashtags?: string[];
      } = {};
      const name = str(args.name);
      const caption = str(args.caption);
      if (name !== undefined) updates.name = name;
      if (caption !== undefined) updates.caption = caption;
      if (Array.isArray(args.hashtags)) {
        updates.hashtags = args.hashtags.filter((x): x is string => typeof x === "string");
      }
      const carousel = await updateCarousel(carouselId, updates);
      if (!carousel) return JSON.stringify({ ok: false, error: "Carousel not found" });
      return JSON.stringify({ ok: true });
    }
    default:
      return JSON.stringify({ ok: false, error: `Unknown tool: ${name}` });
  }
}
