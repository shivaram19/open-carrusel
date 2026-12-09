// AI provider configuration for the chat path.
// Research basis: single config seam so model/provider changes touch one file
// (Google Cloud "prompt-first" guidance — keep model config out of prompts/logic).
export function getOpenAIKey(): string | null {
  return process.env.OPENAI_API_KEY || process.env.AI_API_KEY || null;
}

export function getAiModel(): string {
  return process.env.AI_MODEL || "gpt-4o-mini";
}

export function isAiAvailable(): boolean {
  return getOpenAIKey() !== null;
}
