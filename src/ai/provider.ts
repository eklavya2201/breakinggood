/**
 * Provider-neutral AI layer. breakinggood works with whichever key you have:
 *
 *   ANTHROPIC_API_KEY  → Claude (official SDK)
 *   OPENAI_API_KEY     → OpenAI
 *   GROQ_API_KEY       → Groq      (OpenAI-compatible)
 *   OPENROUTER_API_KEY → OpenRouter(OpenAI-compatible)
 *   GEMINI_API_KEY     → Google Gemini
 *   OLLAMA_HOST        → local Ollama (OpenAI-compatible, no key)
 *
 * Override with BREAKINGGOOD_PROVIDER / BREAKINGGOOD_MODEL or --provider / --model.
 */

export interface ImageInput {
  mediaType: "image/png" | "image/jpeg";
  base64: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
}

export interface CompleteRequest {
  system: string;
  prompt: string;
  images?: ImageInput[];
  maxTokens?: number;
  /** Called with text chunks as they stream (when the provider supports it). */
  onChunk?: (text: string) => void;
  /** Called with token usage when reported by the provider. */
  onUsage?: (usage: TokenUsage) => void;
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  readonly supportsImages: boolean;
  complete(req: CompleteRequest): Promise<string>;
}

export interface ProviderOptions {
  provider?: string;
  model?: string;
}

/** Shared by every provider so a truncated generation reads the same everywhere. */
export const OUTPUT_LIMIT_MESSAGE =
  "The model hit its output limit before finishing. Try a simpler page.";

export class NoProviderError extends Error {
  constructor() {
    super(
      "No AI provider configured. Set one of ANTHROPIC_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, " +
        "OPENROUTER_API_KEY, GEMINI_API_KEY, or OLLAMA_HOST.",
    );
  }
}

interface ModelPrice {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion?: number;
}

// Approximate USD per 1M tokens for default models.
const MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-5": { inputPerMillion: 5, outputPerMillion: 25, cacheReadPerMillion: 0.5 },
  "anthropic/claude-sonnet-4.5": { inputPerMillion: 3, outputPerMillion: 15, cacheReadPerMillion: 0.3 },
  "gpt-5": { inputPerMillion: 1.25, outputPerMillion: 10, cacheReadPerMillion: 0.125 },
  "gemini-2.5-pro": { inputPerMillion: 1.25, outputPerMillion: 10, cacheReadPerMillion: 0.3125 },
  "llama-3.3-70b-versatile": { inputPerMillion: 0.59, outputPerMillion: 0.79 },
};

export function estimateCostUsd(model: string, usage: TokenUsage): number | null {
  const price = MODEL_PRICES[model];
  if (!price) return null;
  const cacheRead = usage.cacheReadTokens ?? 0;
  const uncachedInput = Math.max(0, usage.inputTokens - cacheRead);
  const inputCost = (uncachedInput / 1_000_000) * price.inputPerMillion;
  const cacheCost = (cacheRead / 1_000_000) * (price.cacheReadPerMillion ?? price.inputPerMillion);
  const outputCost = (usage.outputTokens / 1_000_000) * price.outputPerMillion;
  return inputCost + cacheCost + outputCost;
}

function formatCount(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export function formatUsageLine(model: string, usage: TokenUsage): string | null {
  if (usage.inputTokens <= 0 && usage.outputTokens <= 0) return null;
  const cachePart =
    usage.cacheReadTokens && usage.cacheReadTokens > 0
      ? ` (cache read ${formatCount(usage.cacheReadTokens)})`
      : "";
  const cost = estimateCostUsd(model, usage);
  const costPart = cost !== null ? ` · ~$${cost.toFixed(2)}` : "";
  return `tokens: ${formatCount(usage.inputTokens)} in / ${formatCount(usage.outputTokens)} out${cachePart}${costPart}`;
}
