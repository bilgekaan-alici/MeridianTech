import "server-only";
import type { z } from "zod";

/** A language-model provider. Agents depend only on this, so another provider is one more file with `generate`. */
export interface LlmProvider {
  name: string;
  model: string;
  generate<T extends z.ZodType>(req: { system: string; prompt: string; schema: T }): Promise<LlmResult<z.infer<T>>>;
}
export interface LlmUsage { inputTokens: number; outputTokens: number; cachedTokens: number }
export interface LlmResult<T> { data: T; model: string; usage: LlmUsage }

export type LlmFailure = "auth" | "rate_limited" | "timeout" | "refused" | "invalid_output" | "unavailable" | "no_model";
/** `usage` is set when the provider did work that is billed although the result cannot be used. */
export class LlmError extends Error {
  constructor(public readonly code: LlmFailure, public readonly usage?: LlmUsage, public readonly model?: string) { super(code); }
}

/** USD per million tokens: input, output, cached input. Used for estimates only; the provider's invoice is what counts. */
const PRICES: Record<string, [number, number, number]> = {
  "claude-opus-5-5": [4, 20, 0.2], "claude-sonnet-5-5": [2, 10, 0.1], "claude-haiku-5-5": [0.1, 0.5, 0.01],
};
/** Estimated cost in millionths of a dollar, or null for a model without a known price. */
export function estimateCost(model: string, u: LlmUsage): number | null {
  const p = PRICES[model];
  return p ? Math.round(u.inputTokens * p[0] + u.outputTokens * p[1] + u.cachedTokens * p[2]) : null;
}

/** The configured provider, or null: then the agents use their fixed templates. */
export async function getLlm(): Promise<LlmProvider | null> {
  const c = llmConfig();
  if (!c) return null;
  if (c.provider === "ollama") return (await import("./ollama")).ollamaProvider(c.baseUrl, c.model);
  return (await import("./anthropic")).anthropicProvider(process.env.ANTHROPIC_API_KEY!, c.model);
}

export type LlmConfig = { provider: "ollama"; model: string; baseUrl: string } | { provider: "anthropic"; model: string };
/**
 * Which model is set up, without secrets. A local model is used only when its name is set. The choice never changes
 * by itself: when Ollama is down, figures are not sent to an outside provider instead.
 */
export function llmConfig(env: Record<string, string | undefined> = process.env): LlmConfig | null {
  const choice = env.AI_PROVIDER || (env.OLLAMA_MODEL ? "ollama" : "anthropic");
  if (choice === "ollama") {
    const baseUrl = (env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
    return env.OLLAMA_MODEL && /^https?:\/\//.test(baseUrl) ? { provider: "ollama", model: env.OLLAMA_MODEL, baseUrl } : null;
  }
  return choice === "anthropic" && env.ANTHROPIC_API_KEY ? { provider: "anthropic", model: env.AI_MODEL || "claude-opus-5-5" } : null;
}
