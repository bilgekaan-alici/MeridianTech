import "server-only";
import { z } from "zod";
import { estimateCost, getLlm, LlmError, type LlmFailure, type LlmProvider } from "../ai/provider";
import { supabaseServer } from "../supabase/server";
import type { Workspace } from "../finance/types";
import { buildFacts, type Fact } from "./facts";
import { buildPrompt, checkNarrative, factsHash, isUsable, NarrativeSchema, type Narrative } from "./narrate";

/** Why there is no model narrative; the caller shows the template and this reason. */
export type LlmState = "ok" | "cached" | "not_configured" | "disabled" | "limit" | "demo" | "forbidden" | "rejected" | LlmFailure;
export interface LlmRun { state: LlmState; model?: string; narrative?: Narrative; facts?: Fact[]; hash?: string }

type Sb = Pick<Awaited<ReturnType<typeof supabaseServer>>, "rpc" | "from">;
const CACHE_MINUTES = 60;
const Saved = z.object({ llm: z.object({ hash: z.string(), model: z.string(), raw: NarrativeSchema }) });

export async function runLlm(sb: Sb, ws: Workspace, agent: string, locale: "en" | "tr", question: string, provider?: LlmProvider | null): Promise<LlmRun & { raw?: z.infer<typeof NarrativeSchema> }> {
  const llm = provider === undefined ? await getLlm() : provider;
  if (!llm) return { state: "not_configured" };
  const facts = buildFacts(agent, ws, locale);
  const hash = factsHash(agent, llm.model, locale, question, facts);

  // A saved answer to exactly the same input. It is checked against the facts again, so a stored row is never trusted as it is.
  const since = new Date(Date.now() - CACHE_MINUTES * 60_000).toISOString();
  const { data: old } = await sb.from("ai_insights").select("output").eq("organization_id", ws.organization.id).eq("agent_key", agent).eq("narrative_mode", "llm")
    .gte("created_at", since).eq("output->llm->>hash", hash).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const saved = Saved.safeParse(old?.output);

  // The permission is checked for saved answers too: begin_ai_call only runs for new ones.
  const { data: org } = await sb.from("organizations").select("ai_enabled").eq("id", ws.organization.id).maybeSingle();
  if (!org?.ai_enabled) return { state: "disabled" };
  if (saved.success) {
    const narrative = checkNarrative(saved.data.llm.raw, facts, question);
    if (isUsable(narrative)) return { state: "cached", model: saved.data.llm.model, narrative, facts, hash };
  }

  const { data, error } = await sb.rpc("begin_ai_call", { p_org: ws.organization.id, p_agent: agent, p_provider: llm.name, p_model: llm.model });
  const call = (data as { call_id: string | null; state: "ok" | "disabled" | "limit" | "rate_limited" }[] | null)?.[0];
  if (error || !call) return { state: error?.code === "42501" ? "forbidden" : "unavailable" };
  if (call.state !== "ok") return { state: call.state };

  const t0 = Date.now();
  const finish = (status: "ok" | "rejected" | "failed", model = llm.model, u = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }) =>
    sb.rpc("finish_ai_call", { p_id: call.call_id, p_status: status, p_model: model, p_input: u.inputTokens, p_output: u.outputTokens, p_cached: u.cachedTokens, p_cost: estimateCost(model, u), p_ms: Date.now() - t0 });
  try {
    const r = await llm.generate({ ...buildPrompt(agent, facts, locale, question), schema: NarrativeSchema });
    const narrative = checkNarrative(r.data, facts, question);
    const ok = isUsable(narrative);
    await finish(ok ? "ok" : "rejected", r.model, r.usage);
    return ok ? { state: "ok", model: r.model, narrative, facts, hash, raw: r.data } : { state: "rejected" };
  } catch (e) {
    const err = e instanceof LlmError ? e : new LlmError("unavailable");
    await finish("failed", err.model, err.usage);
    return { state: err.code };
  }
}
