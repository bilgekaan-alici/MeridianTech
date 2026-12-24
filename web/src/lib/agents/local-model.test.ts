/**
 * Measures a real model on an Ollama server with the fictional demo company. Skipped unless a model is named:
 *   OLLAMA_TEST_MODEL=qwen3:8b npx vitest run src/lib/agents/local-model.test.ts
 * Writes every answer to OLLAMA_TEST_REPORT when that is set, so that a person can read them.
 */
import { appendFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ollamaProvider } from "../ai/ollama";
import { LlmError } from "../ai/provider";
import { buildDemoWorkspace } from "../data/demo";
import { AGENTS } from "./agents";
import { buildFacts } from "./facts";
import { buildPrompt, checkNarrative, isUsable, NarrativeSchema } from "./narrate";

const model = process.env.OLLAMA_TEST_MODEL, report = process.env.OLLAMA_TEST_REPORT;
const cases: [string, "tr" | "en", string][] = [
  ...AGENTS.map((a): [string, "tr" | "en", string] => [a.key, "tr", ""]),
  ["analyst", "tr", "En çok hangi müşteri borçlu ve ne kadar gecikmiş?"],
  ["analyst", "tr", "Çalışanlarımızın ortalama maaşı ne kadar?"], // not in the facts: the honest answer is "cannot answer"
  ["cfo", "en", ""],
];

describe.skipIf(!model)("real local model", () => {
  const ws = buildDemoWorkspace("2026-12-18");
  it.each(cases)("%s %s %s", async (agent, locale, question) => {
    const facts = buildFacts(agent, ws, locale), t0 = Date.now();
    const log = (o: object) => report && appendFileSync(report, JSON.stringify({ agent, locale, question, facts, seconds: (Date.now() - t0) / 1000, ...o }) + "\n");
    try {
      const r = await ollamaProvider(process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434", model!).generate({ ...buildPrompt(agent, facts, locale, question), schema: NarrativeSchema });
      const n = checkNarrative(r.data, facts, question);
      log({ usable: isUsable(n), usage: r.usage, narrative: n, raw: r.data });
      expect(isUsable(n)).toBe(true);
    } catch (e) {
      if (e instanceof LlmError) log({ error: e.code, usage: e.usage });
      throw e;
    }
  }, 130_000);
});
