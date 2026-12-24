import "server-only";
import { z } from "zod";
import { estimateCost, getLlm, LlmError, type LlmProvider } from "../ai/provider";
import type { Stage } from "../collections/sequence";
import type { supabaseServer } from "../supabase/server";
import type { LlmState } from "./llm-run";

/**
 * One or two opening sentences for a reminder, written by a language model. It learns the situation, never an amount, a
 * date or an invoice number, and a reply with a digit, link or address is discarded: every figure in the mail comes from
 * the records. The result goes into the text field of a draft; a person edits and approves it like any other text.
 */
export interface OpeningInput { stage: Stage; brokenPromise: boolean; usuallyOnTime: boolean | null; language: "tr" | "en" }
const Schema = z.object({ opening: z.string() });

export function openingPrompt(i: OpeningInput): { system: string; prompt: string } {
  const lang = i.language === "tr" ? "Turkish, formal (siz)" : "English";
  return {
    system: `You write the opening of a payment reminder that a small company sends to a business customer. Write one or two polite, plain sentences in ${lang}. They stand between the greeting and the list of invoices.
Do not write numbers, amounts, dates, invoice numbers, names, links, a greeting or a signature. Do not threaten, mention legal steps, offer discounts or advertise anything. Do not claim anything that is not in the situation.`,
    prompt: `Situation:
- ${{ before_due: "The invoices are not due yet; this is a friendly notice in advance.", due_day: "The invoices are due today.", early: "The invoices became overdue a short time ago.", late: "The invoices have been overdue for some time." }[i.stage]}
${i.brokenPromise ? "- The customer had named a payment day, and the payment did not arrive.\n" : ""}${i.usuallyOnTime ? "- The customer usually pays on time.\n" : ""}Write the opening.`,
  };
}

/** The usable text, or null. */
export function checkOpening(raw: string): string | null {
  const s = raw.replace(/\s+/g, " ").trim();
  return s.length >= 20 && s.length <= 500 && !/[\p{N}<>@#]|https?:|www\.|%|[€$£₺]/iu.test(s) ? s : null;
}

type Sb = Pick<Awaited<ReturnType<typeof supabaseServer>>, "rpc" | "from">;
export async function suggestOpening(sb: Sb, org: string, input: OpeningInput, provider?: LlmProvider | null): Promise<{ state: LlmState; text?: string; model?: string }> {
  const llm = provider === undefined ? await getLlm() : provider;
  if (!llm) return { state: "not_configured" };
  const { data, error } = await sb.rpc("begin_ai_call", { p_org: org, p_agent: "collections", p_provider: llm.name, p_model: llm.model });
  const call = (data as { call_id: string | null; state: "ok" | "disabled" | "limit" | "rate_limited" }[] | null)?.[0];
  if (error || !call) return { state: error?.code === "42501" ? "forbidden" : "unavailable" };
  if (call.state !== "ok") return { state: call.state };
  const t0 = Date.now();
  const finish = (status: "ok" | "rejected" | "failed", model = llm.model, u = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }) =>
    sb.rpc("finish_ai_call", { p_id: call.call_id, p_status: status, p_model: model, p_input: u.inputTokens, p_output: u.outputTokens, p_cached: u.cachedTokens, p_cost: estimateCost(model, u), p_ms: Date.now() - t0 });
  try {
    const r = await llm.generate({ ...openingPrompt(input), schema: Schema }), text = checkOpening(r.data.opening);
    await finish(text ? "ok" : "rejected", r.model, r.usage);
    return text ? { state: "ok", text, model: r.model } : { state: "rejected" };
  } catch (e) {
    const err = e instanceof LlmError ? e : new LlmError("unavailable");
    await finish("failed", err.model, err.usage);
    return { state: err.code };
  }
}
