import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ollamaProvider } from "./ollama";
import { llmConfig } from "./provider";

const schema = z.object({ text: z.string() });
const reply = (o: object = {}, status = 200) => vi.fn(async () => new Response(JSON.stringify({ model: "m:8b", message: { content: '{"text":"ok"}' }, done_reason: "stop", prompt_eval_count: 12, eval_count: 3, ...o }), { status })) as unknown as typeof fetch & { mock: { calls: [string, RequestInit][] } };
const run = (f: typeof fetch, prompt = "hi") => ollamaProvider("http://127.0.0.1:11434", "m:8b", f).generate({ system: "s", prompt, schema });

describe("Ollama", () => {
  it("asks for JSON in the given shape and returns the checked result with its usage", async () => {
    const f = reply();
    expect(await run(f)).toEqual({ data: { text: "ok" }, model: "m:8b", usage: { inputTokens: 12, outputTokens: 3, cachedTokens: 0 } });
    const [url, init] = f.mock.calls[0], body = JSON.parse(init.body as string);
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(body).toMatchObject({ model: "m:8b", stream: false, format: { type: "object", properties: { text: { type: "string" } } } });
  });
  it("limits lists, so that a model repeating itself still finishes", async () => {
    const f = reply({ message: { content: '{"a":[],"b":[]}' } });
    await ollamaProvider("http://x", "m", f).generate({ system: "s", prompt: "p", schema: z.object({ a: z.array(z.string()), b: z.array(z.object({ c: z.string() })) }) });
    expect(JSON.parse(f.mock.calls[0][1].body as string).format.properties).toMatchObject({ a: { maxItems: 10 }, b: { maxItems: 6 } });
  });
  it("lets the model reason first, and asks again without it when the model cannot", async () => {
    const think: boolean[] = [], ok = reply();
    const f = (async (u: string, init: RequestInit) => { think.push(JSON.parse(init.body as string).think); return think.length === 1 ? new Response("{}", { status: 400 }) : ok(u, init); }) as unknown as typeof fetch;
    expect((await run(f)).data).toEqual({ text: "ok" });
    expect(think).toEqual([true, false]);
  });
  it("makes the context large enough for the prompt", async () => {
    const f = reply();
    await run(f, "x".repeat(20_000));
    expect(JSON.parse(f.mock.calls[0][1].body as string).options.num_ctx).toBeGreaterThanOrEqual(13_000);
  });
  it.each([
    ["no_model", reply({}, 404)], ["rate_limited", reply({}, 503)], ["unavailable", reply({}, 500)], ["unavailable", reply({ message: null })],
    ["invalid_output", reply({ done_reason: "length" })], ["invalid_output", reply({ message: { content: "not json" } })], ["invalid_output", reply({ message: { content: '{"other":1}' } })],
    ["unavailable", (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch],
    ["timeout", (async () => { throw new DOMException("t", "TimeoutError"); }) as unknown as typeof fetch],
  ])("reports %s", async (code, f) => { await expect(run(f)).rejects.toMatchObject({ code }); });
});

describe("choice of provider", () => {
  it("is off without settings, and local as soon as a local model is named", () => {
    expect(llmConfig({})).toBeNull();
    expect(llmConfig({ AI_PROVIDER: "ollama" })).toBeNull();
    expect(llmConfig({ OLLAMA_MODEL: "m:8b", ANTHROPIC_API_KEY: "k" })).toEqual({ provider: "ollama", model: "m:8b", baseUrl: "http://127.0.0.1:11434" });
    expect(llmConfig({ AI_PROVIDER: "ollama", OLLAMA_MODEL: "m", OLLAMA_BASE_URL: "file:///x" })).toBeNull();
  });
  it("uses the outside provider only with its key, and never when Ollama was chosen", () => {
    expect(llmConfig({ ANTHROPIC_API_KEY: "k" })).toEqual({ provider: "anthropic", model: "claude-opus-5-5" });
    expect(llmConfig({ AI_PROVIDER: "anthropic", OLLAMA_MODEL: "m" })).toBeNull();
    expect(llmConfig({ AI_PROVIDER: "ollama", ANTHROPIC_API_KEY: "k" })).toBeNull();
  });
});
