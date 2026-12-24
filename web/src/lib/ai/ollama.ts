import "server-only";
import { z } from "zod";
import { LlmError, type LlmProvider, type LlmResult, type LlmUsage } from "./provider";

/** Local models are slow on ordinary hardware. Stays below the route's maxDuration. */
const TIMEOUT_MS = 110_000;
/** Includes the reasoning. A graphics card that writes 40 tokens a second reaches the time limit at about this length. */
const MAX_OUTPUT = 4096;

/**
 * A model on the operator's own Ollama server: no key, and nothing leaves that machine. Uses Ollama's native address
 * because its OpenAI-compatible one cannot set the context size, and a prompt over the default size is cut without an error.
 */
export function ollamaProvider(baseUrl: string, model: string, get: typeof fetch = fetch): LlmProvider {
  return {
    name: "ollama", model,
    async generate<T extends z.ZodType>({ system, prompt, schema }: { system: string; prompt: string; schema: T }): Promise<LlmResult<z.infer<T>>> {
      // Turkish text needs up to one token per two characters.
      const need = Math.ceil((system.length + prompt.length) / 2) + MAX_OUTPUT;
      const signal = AbortSignal.timeout(TIMEOUT_MS); // for both attempts together
      const ask = (think: boolean) => get(`${baseUrl}/api/chat`, {
        method: "POST", redirect: "error", cache: "no-store", signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model, stream: false, think, format: bounded(z.toJSONSchema(schema)),
          options: { temperature: 0, num_predict: MAX_OUTPUT, num_ctx: Math.min(32_768, Math.ceil(need / 4096) * 4096) },
          messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
        }),
      });
      let r: Response;
      try {
        // Without reasoning, qwen3:8b copied the figures correctly but misread what they mean. Models that cannot reason answer 400.
        r = await ask(true);
        if (r.status === 400) r = await ask(false);
      } catch (e) {
        throw new LlmError((e as Error).name === "TimeoutError" ? "timeout" : "unavailable");
      }
      if (r.status === 404) throw new LlmError("no_model"); // not pulled
      if (r.status === 429 || r.status === 503) throw new LlmError("rate_limited"); // its queue is full
      if (!r.ok) throw new LlmError("unavailable");
      const reply = Reply.safeParse(await r.json().catch(() => null));
      if (!reply.success) throw new LlmError("unavailable");
      const d = reply.data, usage: LlmUsage = { inputTokens: d.prompt_eval_count, outputTokens: d.eval_count, cachedTokens: 0 };
      if (d.done_reason === "length") throw new LlmError("invalid_output", usage, d.model); // cut off
      let json: unknown;
      try { json = JSON.parse(d.message.content); } catch { throw new LlmError("invalid_output", usage, d.model); }
      const parsed = schema.safeParse(json);
      if (!parsed.success) throw new LlmError("invalid_output", usage, d.model);
      return { data: parsed.data, model: d.model, usage };
    },
  };
}
/** Small models can repeat list entries until the output limit, which loses the whole answer. The server enforces these limits while it writes. */
function bounded(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(bounded);
  if (!node || typeof node !== "object") return node;
  const o = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, bounded(v)])) as Record<string, unknown>;
  if (o.type === "array") o.maxItems ??= (o.items as { type?: string }).type === "object" ? 6 : 10;
  return o;
}
const Reply = z.object({ model: z.string(), message: z.object({ content: z.string() }), done_reason: z.string().optional(), prompt_eval_count: z.number().int().default(0), eval_count: z.number().int().default(0) });
