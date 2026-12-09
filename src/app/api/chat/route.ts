// Portions Copyright (c) 2026 Enrique Rocha (@soyenriquerocha) - see LICENSE for original authors
// SPDX-License-Identifier: MIT
// id: er-00809c4b
import { NextRequest, NextResponse } from "next/server";
import { buildSystemPrompt } from "@/lib/chat-system-prompt";
import { getBrand } from "@/lib/brand";
import { getCarousel } from "@/lib/carousels";
import { getPreset } from "@/lib/style-presets";
import { getEnabledPlugins } from "@/lib/plugins";
import { ensureFreshIndex, selectKnowledgeChunkPaths, getKnowledgeChunks } from "@/lib/knowledge";
import { appendTrace } from "@/lib/traces";
import { getOpenAIKey, getAiModel, isAiAvailable } from "@/lib/ai-config";
import { AI_TOOL_DEFINITIONS, executeTool } from "@/lib/ai-tools";
import {
  newSessionId,
  loadSession,
  saveSession,
  withSessionLock,
  isValidSessionId,
  HISTORY_CAP,
  type StoredMessage,
} from "@/lib/chat-session";
import type { KnowledgeChunk } from "@/types/knowledge";

const PROMPT_VERSION = "builtin-default";
const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";
const MAX_TOOL_ITERATIONS = 8;
// Keep under maxDuration (300s) so the abort fires before any platform cap.
const STREAM_TIMEOUT_MS = 280_000;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  if (!isAiAvailable()) {
    return NextResponse.json(
      {
        error:
          "OpenAI API key not found. Set OPENAI_API_KEY in open-carrusel/.env.local",
      },
      { status: 503 }
    );
  }

  let body: {
    message?: string;
    sessionId?: string;
    carouselId?: string;
    stylePresetId?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { message, sessionId, carouselId, stylePresetId } = body;

  if (
    !message ||
    typeof message !== "string" ||
    !message.trim() ||
    message.length > 10000
  ) {
    return NextResponse.json({ error: "Invalid message" }, { status: 400 });
  }
  if (!carouselId || typeof carouselId !== "string") {
    return NextResponse.json({ error: "carouselId is required" }, { status: 400 });
  }
  if (sessionId !== undefined && !isValidSessionId(sessionId)) {
    return NextResponse.json({ error: "Invalid sessionId" }, { status: 400 });
  }

  // Build dynamic system prompt: brand + carousel + preset + enabled plugin fragments + knowledge chunks
  const brand = await getBrand();
  const carousel = await getCarousel(carouselId);
  if (!carousel) {
    return NextResponse.json({ error: "Carousel not found" }, { status: 404 });
  }
  const stylePreset = stylePresetId ? await getPreset(stylePresetId) : null;
  const enabledPlugins = await getEnabledPlugins();
  const pluginFragments = enabledPlugins
    .map((p) => p.promptFragment)
    .filter((f): f is string => Boolean(f));
  let knowledgeChunks: KnowledgeChunk[] = [];
  try {
    const index = await ensureFreshIndex();
    const selectedPaths = selectKnowledgeChunkPaths(index);
    const result = await getKnowledgeChunks(selectedPaths);
    knowledgeChunks = result.chunks;
    if (result.missing.length > 0) {
      console.warn("[chat] knowledge sources omitted (missing):", result.missing);
    }
  } catch (err) {
    console.error("[chat] knowledge index unavailable, proceeding without knowledge chunks", err);
  }
  const systemPrompt =
    buildSystemPrompt(brand, carousel, stylePreset, pluginFragments, knowledgeChunks) +
    TOOL_USAGE_SUFFIX;

  const startedAt = Date.now();
  const knowledgePaths = knowledgeChunks.map((c) => c.path);
  const pluginIds = enabledPlugins.map((p) => p.manifest.id);
  const slideCountBefore = carousel.slides.length;
  const resolvedSessionId = sessionId ?? newSessionId();
  const runMeta = {
    promptVersion: PROMPT_VERSION,
    plugins: pluginIds,
    knowledge: knowledgePaths,
  };

  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), STREAM_TIMEOUT_MS);
  const encoder = new TextEncoder();

  const finish = async (iterationsUsed: number, failed: boolean) => {
    clearTimeout(timeout);
    try {
      const slideCountAfter = (await getCarousel(carouselId).catch(() => null))?.slides
        .length ?? null;
      await appendTrace({
        ts: new Date().toISOString(),
        promptVersion: PROMPT_VERSION,
        plugins: pluginIds,
        knowledge: knowledgePaths,
        carouselId,
        slideCountBefore,
        slideCountAfter,
        durationMs: Date.now() - startedAt,
        sessionId: resolvedSessionId,
        // tool iterations consumed this run — cost observation for Phase 5
        iterations: iterationsUsed,
        failed,
      });
    } catch (e) {
      console.error("[chat] trace write failed", e);
    }
  };

  const stream = new ReadableStream({
    async start(controller) {
      // All sends go through here: a disconnected client must not turn an
      // enqueue into an unhandled throw that loses the done event or trace.
      const send = (obj: unknown, event?: string) => {
        try {
          controller.enqueue(
            encoder.encode(
              event
                ? `event: ${event}\ndata: ${JSON.stringify(obj)}\n\n`
                : `data: ${JSON.stringify(obj)}\n\n`
            )
          );
        } catch {
          // client disconnected — remaining sends are no-ops
        }
      };

      send(runMeta, "meta");

      let iterationsUsed = 0;
      let runText = "";
      let failed = false;

      try {
        await withSessionLock(resolvedSessionId, async () => {
          let history: StoredMessage[] = [];
          try {
            history = await loadSession(resolvedSessionId);
          } catch (err) {
            console.error("[chat] session load failed, starting fresh", err);
          }
          history.push({ role: "user", content: message });
          await saveSession(resolvedSessionId, history).catch(() => {});

          for (let iteration = 1; iteration <= MAX_TOOL_ITERATIONS; iteration++) {
            iterationsUsed = iteration;
            // Cap history for the prompt too: within one run it grows with
            // every tool result, and uncapped it multiplies API cost per call.
            const cappedHistory = history.slice(-HISTORY_CAP);
            const apiResult = await callOpenAI(
              systemPrompt,
              cappedHistory,
              abortController.signal,
              (delta) => {
                runText += delta;
                send({ type: "token", text: delta });
              }
            );

            if ("error" in apiResult) {
              failed = true;
              send({ error: apiResult.error }, "error");
              return;
            }

            if (apiResult.toolCalls.length === 0) {
              history.push({ role: "assistant", content: runText || null });
              break;
            }

            history.push({
              role: "assistant",
              content: apiResult.text || null,
              tool_calls: apiResult.toolCalls.map((tc, idx) => ({
                // streamed tool-call ids arrive on the first delta; if one
                // never arrived, synthesize rather than persist id:"" (OpenAI
                // rejects that with an opaque 400 on the next turn)
                id: tc.id || `call_${iteration}_${idx}`,
                type: "function" as const,
                function: { name: tc.name, arguments: tc.arguments },
              })),
            });

            for (const [idx, tc] of apiResult.toolCalls.entries()) {
              const result = await executeTool(carouselId, tc.name, tc.arguments);
              history.push({
                role: "tool",
                tool_call_id: tc.id || `call_${iteration}_${idx}`,
                content: result,
              });
            }
            await saveSession(resolvedSessionId, history).catch(() => {});

            if (iteration === MAX_TOOL_ITERATIONS) {
              failed = true;
              send(
                {
                  error:
                    "Stopped after the tool-call limit — the carousel may be partially updated. Ask me to continue or review the slides.",
                },
                "error"
              );
              return;
            }
          }

          await saveSession(resolvedSessionId, history).catch(() => {});
        });

        if (!failed) {
          // result carries the FULL run text: the client replaces its buffer
          // with this payload, so a partial one would truncate the message.
          send({ type: "result", text: runText });
        }
        send({ sessionId: resolvedSessionId, exitCode: failed ? 1 : 0 }, "done");
      } catch (err) {
        failed = true;
        const e = err as Error;
        if (e?.name === "AbortError") {
          send({ error: "Stream aborted" }, "error");
        } else {
          console.error("[chat] OpenAI loop error", e);
          send({ error: e?.message ?? "Unexpected chat error" }, "error");
        }
        send({ sessionId: resolvedSessionId, exitCode: 1 }, "done");
      } finally {
        await finish(iterationsUsed, failed);
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },

    cancel() {
      abortController.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

interface ToolCallAccum {
  id: string;
  name: string;
  arguments: string;
}

type OpenAIResult =
  | { text: string; toolCalls: ToolCallAccum[] }
  | { error: string };

async function callOpenAI(
  systemPrompt: string,
  history: StoredMessage[],
  signal: AbortSignal,
  onTextDelta: (delta: string) => void
): Promise<OpenAIResult> {
  const key = getOpenAIKey();
  let response: Response;
  try {
    response = await fetch(OPENAI_CHAT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: getAiModel(),
        stream: true,
        temperature: 0.7,
        messages: [{ role: "system", content: systemPrompt }, ...history],
        tools: AI_TOOL_DEFINITIONS,
        tool_choice: "auto",
      }),
      signal,
    });
  } catch (err) {
    const e = err as Error;
    return {
      error:
        e?.name === "AbortError"
          ? "Request aborted"
          : `Failed to reach OpenAI API: ${e?.message ?? String(err)}`,
    };
  }

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    return {
      error: `OpenAI API error ${response.status}: ${detail.slice(0, 500)}`,
    };
  }

  let text = "";
  const toolCalls = new Map<number, ToolCallAccum>();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const handleLine = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return false;
    const payload = trimmed.slice(5).trim();
    if (payload === "[DONE]") return true;
    let chunk: {
      choices?: {
        delta?: {
          content?: string | null;
          tool_calls?: {
            index?: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }[];
        };
      }[];
    };
    try {
      chunk = JSON.parse(payload);
    } catch {
      return false;
    }
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return false;
    if (typeof delta.content === "string" && delta.content) {
      text += delta.content;
      onTextDelta(delta.content);
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        const existing = toolCalls.get(idx) ?? { id: "", name: "", arguments: "" };
        if (tc.id) existing.id = tc.id;
        if (tc.function?.name) existing.name = tc.function.name;
        if (tc.function?.arguments) existing.arguments += tc.function.arguments;
        toolCalls.set(idx, existing);
      }
    }
    return false;
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (handleLine(line)) break;
      }
    }
    if (buffer.trim()) handleLine(buffer);
  } catch (err) {
    const e = err as Error;
    if (e?.name === "AbortError") {
      return { error: "Request aborted" };
    }
    return { error: `Stream read failed: ${e?.message ?? String(err)}` };
  }

  return { text, toolCalls: [...toolCalls.values()] };
}

const TOOL_USAGE_SUFFIX = `

## Tools available to you

You edit the carousel through typed tools — never through free text alone:
- get_carousel — inspect current slides and their ids before editing
- add_slide — append a slide (provide full HTML with inline CSS, optional notes)
- update_slide — replace HTML/notes of an existing slide by id
- delete_slide — remove a slide by id
- reorder_slides — pass every slide id in the desired order
- set_carousel_meta — update name, Instagram caption, or hashtags

Rules:
1. When the operator asks to create or change slides, make the tool calls. Text alone changes nothing.
2. Call get_carousel first if you don't know the slide ids.
3. After editing, briefly summarize what changed in plain text for the operator.
4. Slide HTML must be self-contained: all CSS inline or in a <style> block inside the HTML.
5. Respect the carousel's aspect ratio and brand rules already given above.`;
