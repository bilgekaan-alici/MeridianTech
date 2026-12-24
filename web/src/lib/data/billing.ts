import "server-only";
import type { Workspace } from "../finance/types";
import type { PlanKey } from "../plans";

export const USAGE_METRICS = ["seats", "transactions", "documents", "agent_runs", "scenarios"] as const;
export type UsageMetric = (typeof USAGE_METRICS)[number];
export interface BillingData {
  plan: PlanKey; status: "trialing" | "active" | "past_due" | "canceled"; paid: boolean; running: boolean; periodEnd: string | null; cancelAt: string | null;
  usage: { metric: UsageMetric; used: number; max: number | null }[];
  history: { id: string; type: string; outcome: string; plan: string | null; status: string | null; at: string }[];
}

/** null for the demo, and when the database does not have the billing tables yet. */
export async function loadBilling(ws: Workspace): Promise<BillingData | null> {
  if (ws.organization.isDemo) return null;
  const { supabaseServer } = await import("../supabase/server");
  const sb = await supabaseServer(), org = ws.organization.id;
  const [s, u, h] = await Promise.all([
    sb.from("subscriptions").select("plan,status,provider_ref,provider_status,current_period_end,cancel_at").eq("organization_id", org).maybeSingle(),
    sb.rpc("plan_usage", { p_org: org }),
    sb.from("billing_events").select("id,type,outcome,plan,status,created_at").eq("organization_id", org).order("created_at", { ascending: false }).limit(20),
  ]);
  if (s.error || u.error || !s.data) return null;
  return {
    plan: s.data.plan as PlanKey, status: s.data.status as BillingData["status"], paid: !!s.data.provider_ref, running: !!s.data.provider_ref && !["canceled", "incomplete_expired"].includes(s.data.provider_status ?? ""),
    periodEnd: s.data.current_period_end, cancelAt: s.data.cancel_at,
    usage: (u.data as { metric: UsageMetric; used: number; max_allowed: number | null }[]).map((x) => ({ metric: x.metric, used: x.used, max: x.max_allowed })),
    history: (h.data ?? []).map((x) => ({ id: x.id, type: x.type, outcome: x.outcome, plan: x.plan, status: x.status, at: x.created_at })),
  };
}
