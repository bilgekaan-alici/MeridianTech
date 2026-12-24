import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { LlmError, type LlmProvider, type LlmResult, type LlmUsage } from "./provider";

const TIMEOUT_MS = 60_000;

/** Claude through the official SDK. `client` is replaced in tests. */
export function anthropicProvider(apiKey: string, model: string, client: Pick<Anthropic, "beta"> = new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: 1 })): LlmProvider {
  return {
    name: "anthropic", model,
    async generate<T extends z.ZodType>({ system, prompt, schema }: { system: string; prompt: string; schema: T }): Promise<LlmResult<z.infer<T>>> {
      let r;
      try {
        r = await client.beta.messages.parse({
          model, max_tokens: 8000, system,
          messages: [{ role: "user", content: prompt }],
          output_config: { effort: "medium", format: betaZodOutputFormat(schema) },
          // When a safety filter declines a request, the API retries it on the provider's fallback model.
          betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        });
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new LlmError("auth");
        if (e instanceof Anthropic.RateLimitError) throw new LlmError("rate_limited");
        if (e instanceof Anthropic.APIConnectionTimeoutError) throw new LlmError("timeout");
        if (e instanceof Anthropic.APIError) throw new LlmError("unavailable");
        throw new LlmError("invalid_output"); // the reply did not match the schema
      }
      const usage: LlmUsage = { inputTokens: r.usage.input_tokens + (r.usage.cache_creation_input_tokens ?? 0), outputTokens: r.usage.output_tokens, cachedTokens: r.usage.cache_read_input_tokens ?? 0 };
      if (r.stop_reason === "refusal") throw new LlmError("refused", usage, r.model);
      if (r.stop_reason !== "end_turn" || r.parsed_output === null || r.parsed_output === undefined) throw new LlmError("invalid_output", usage, r.model);
      return { data: r.parsed_output as z.infer<T>, model: r.model, usage };
    },
  };
}
