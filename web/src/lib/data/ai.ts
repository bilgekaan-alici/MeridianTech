import "server-only";
import { llmConfig } from "../ai/provider";
import type { Workspace } from "../finance/types";
import { PLANS, type PlanKey } from "../plans";

export interface AiSettings { configured: boolean; provider: "ollama" | "anthropic" | null; enabled: boolean; model: string; calls: number; limit: number | null; tokens: number; costMicroUsd: number }

/** Whether agents may use a language model here, and this month's use. */
export async function aiSettings(ws: Workspace): Promise<AiSettings> {
  const c = llmConfig();
  const off: AiSettings = { configured: !!c, provider: c?.provider ?? null, enabled: false, model: c?.model ?? "", calls: 0, limit: null, tokens: 0, costMicroUsd: 0 };
  if (ws.organization.isDemo) return off;
  const { supabaseServer } = await import("../supabase/server");
  const sb = await supabaseServer();
  const now = new Date(), month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const [org, sub, usage] = await Promise.all([
    sb.from("organizations").select("ai_enabled").eq("id", ws.organization.id).maybeSingle(),
    sb.from("subscriptions").select("plan,status").eq("organization_id", ws.organization.id).maybeSingle(),
    sb.from("ai_usage").select("input_tokens,output_tokens,cost_microusd", { count: "exact" }).eq("organization_id", ws.organization.id).gte("created_at", month).limit(1000),
  ]);
  if (org.error) return off; // the database has not been updated yet
  const plan = (sub.data?.status === "canceled" ? "starter" : sub.data?.plan ?? "starter") as PlanKey;
  const limit = PLANS[plan].agentRunsPerMonth;
  const rows = usage.data ?? [];
  return {
    ...off, enabled: !!org.data?.ai_enabled, calls: usage.count ?? 0, limit: Number.isFinite(limit) ? limit : null,
    tokens: rows.reduce((s, r) => s + r.input_tokens + r.output_tokens, 0), costMicroUsd: rows.reduce((s, r) => s + Number(r.cost_microusd ?? 0), 0),
  };
}
