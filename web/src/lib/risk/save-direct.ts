import "server-only";
/**
 * Only for a database without migration 030, where a scan and a decision are still written row by row. Once 030 is on the
 * live project these permissions are gone, nothing calls this file any more, and it can be removed.
 */
import type { orgContext } from "../supabase/org-context";
import type { Enums } from "../supabase/database.types";
import { asJson } from "../supabase/json";
import { RISK_ENGINE_VERSION } from "./persist";

type Ctx = Extract<Awaited<ReturnType<typeof orgContext>>, { ok: true }>;
export interface FoundRisk {
  fingerprint: string; rule_key: string; title: string; title_key: string; title_params: Record<string, string | number>; severity: Enums<"risk_severity">; confidence: number | null; impact_minor: number | null; explanation: string; mitigation: string; method: string;
  evidence: { table: string; id: string; label: string; detail?: string | null }[];
}

export async function saveScanDirectly({ sb, org, userId }: Ctx, asOf: string, score: number, risks: FoundRisk[]): Promise<boolean> {
  const now = new Date().toISOString();
  const scan = await sb.from("risk_scans").insert({ organization_id: org, as_of: asOf, engine_version: RISK_ENGINE_VERSION, risk_count: risks.length, score, created_by: userId }).select("id").single();
  if (scan.error) return false;
  const { data: existing, error } = await sb.from("risk_events").select("id,fingerprint,status,resolved_at").eq("organization_id", org);
  if (error) return false;
  const byFp = new Map((existing ?? []).filter((e) => e.fingerprint).map((e) => [e.fingerprint as string, e])), seen = new Set(risks.map((r) => r.fingerprint));
  let created = 0, evidence = 0;
  for (const { fingerprint, evidence: refs, ...found } of risks) {
    const row = { ...found, title_params: asJson(found.title_params), scan_id: scan.data.id, last_seen_at: now, resolved_at: null }, prev = byFp.get(fingerprint);
    // A user's decision is kept; a risk marked as handled that is found again is open again.
    const res = prev ? await sb.from("risk_events").update({ ...row, status: prev.status === "mitigated" ? "open" : prev.status }).eq("id", prev.id).eq("organization_id", org).select("id").single()
      : await sb.from("risk_events").insert({ ...row, organization_id: org, fingerprint, status: "open", detected_at: now }).select("id").single();
    if (res.error) return false;
    if (!prev) created++;
    const rows = refs.map((e) => ({ organization_id: org, risk_event_id: res.data.id, source_table: e.table, source_id: e.id, label: e.label, detail: e.detail ?? null, calculation_method: found.method, assumptions: {}, result: { severity: found.severity, impact_minor: found.impact_minor, engine: RISK_ENGINE_VERSION, scan_id: scan.data.id } }));
    if (rows.length && (await sb.from("evidence_records").upsert(rows, { onConflict: "risk_event_id,source_table,source_id", ignoreDuplicates: true })).error) return false;
    evidence += rows.length;
  }
  const gone = (existing ?? []).filter((e) => e.fingerprint && !seen.has(e.fingerprint) && !e.resolved_at).map((e) => e.id as string);
  if (gone.length) await sb.from("risk_events").update({ resolved_at: now }).in("id", gone).eq("organization_id", org);
  await sb.from("audit_logs").insert({ organization_id: org, actor_id: userId, action: "risk.scan", target_table: "risk_scans", target_id: scan.data.id, metadata: { engine: RISK_ENGINE_VERSION, detected: risks.length, created, updated: risks.length - created, no_longer_detected: gone.length, evidence } });
  return true;
}

export async function saveReviewDirectly({ sb, org, userId }: Ctx, id: string, status: Enums<"risk_status">, note: string | null): Promise<boolean> {
  const { data, error } = await sb.from("risk_events").update({ status, review_note: note, reviewed_by: userId, reviewed_at: new Date().toISOString() }).eq("id", id).eq("organization_id", org).select("rule_key").maybeSingle();
  if (error || !data) return false;
  await sb.from("audit_logs").insert({ organization_id: org, actor_id: userId, action: "risk.reviewed", target_table: "risk_events", target_id: id, metadata: { status, rule: data.rule_key, note } });
  return true;
}
