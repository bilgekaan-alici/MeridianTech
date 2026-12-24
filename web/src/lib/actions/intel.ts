"use server";
/**
 * Persistence of analyses: risk scans (risk register + evidence), scenarios and
 * forecast snapshots. All writes go through the user-scoped client, so RLS is
 * the final authority; role checks here only give clearer errors.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logEvent } from "../log";
import { getWorkspace } from "../data/provider";
import { dictionaries, fill } from "../i18n/dictionaries";
import { detectRisks, riskScore } from "../risk/engine";
import { RISK_ENGINE_VERSION, persistableEvidence, riskFingerprint } from "../risk/persist";
import { BASELINE, project } from "../finance/twin";
import { projectWithPromises } from "../finance/expectations";
import { FORECAST_METHOD, forecastInputs, PROMISE_METHOD } from "../finance/provenance";
import { weeklyForecastDue } from "../finance/readiness";
import { lastForecastDay } from "../data/persisted";
import type { Workspace } from "../finance/types";
import { asJson } from "../supabase/json";
import { audit, functionMissing } from "../supabase/audit";
import { saveReviewDirectly, saveScanDirectly, type FoundRisk } from "../risk/save-direct";
import { orgContext, SCENARIO_ROLES, ADMIN_ROLES } from "../supabase/org-context";
import type { ActionResult } from "./finance";

const fail = (msg: string): ActionResult => ({ ok: false, msg });
const en = dictionaries.en;

// ------------------------------------------------------------------ risk scan

/** Runs the deterministic risk rules and records the result as a scan + register entries + evidence. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature required by useActionState
export async function runRiskScan(_: ActionResult, _fd: FormData): Promise<ActionResult> {
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const ws = await getWorkspace();
  if (ws.organization.isDemo || ws.organization.id !== ctx.org) return fail("workspace_not_connected");
  const { sb, org } = ctx;
  const risks = detectRisks(ws);
  // Two findings with one subject: the first, more severe one is kept.
  const found = new Map<string, FoundRisk>();
  for (const r of risks) {
    const fingerprint = riskFingerprint(r);
    if (!found.has(fingerprint)) found.set(fingerprint, {
      fingerprint, rule_key: r.ruleKey, title: fill(en.risk[r.titleKey.split(".")[1] as keyof typeof en.risk] as string, r.titleParams), title_key: r.titleKey, title_params: r.titleParams, severity: r.severity,
      confidence: r.confidence, impact_minor: r.impactMinor, explanation: r.explanation, mitigation: r.mitigation, method: r.method, evidence: persistableEvidence(r.evidence),
    });
  }
  const list = [...found.values()], { error } = await sb.rpc("record_risk_scan", { p_org: org, p_as_of: ws.asOf, p_engine: RISK_ENGINE_VERSION, p_score: riskScore(risks), p_risks: asJson(list) });
  if (functionMissing(error) ? !(await saveScanDirectly(ctx, ws.asOf, riskScore(risks), list)) : error) return fail("saveFailed");
  revalidatePath("/app", "layout");
  return { ok: true, msg: "scanSaved" };
}

const Review = z.object({ id: z.string().uuid(), status: z.enum(["open", "acknowledged", "mitigated", "dismissed", "comment"]), note: z.string().trim().max(500).optional() });

/** A decision about a finding, or only a comment. What the engine found and its evidence stay as they were. */
export async function reviewRisk(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = Review.safeParse(Object.fromEntries(fd));
  if (!p.success || (p.data.status === "comment" && !p.data.note)) return fail("invalid");
  const { id, status, note } = p.data;
  const ctx = await orgContext(status === "comment" ? SCENARIO_ROLES : true);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org } = ctx, { data: own } = await sb.from("risk_events").select("id").eq("id", id).eq("organization_id", org).maybeSingle();
  if (!own) return fail("notFound");
  const { error } = status === "comment" ? await sb.rpc("comment_risk", { p_id: id, p_body: note ?? null }) : await sb.rpc("review_risk", { p_id: id, p_status: status, p_note: note || null });
  if (functionMissing(error) && status !== "comment") { if (!(await saveReviewDirectly(ctx, id, status, note || null))) return fail("saveFailed"); }
  else if (error) return fail(error.code === "42501" ? "forbidden" : functionMissing(error) ? "databaseOld" : "saveFailed");
  revalidatePath("/app", "layout");
  return { ok: true, msg: "reviewSaved" };
}

// ------------------------------------------------------------------ scenarios

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const AssumptionsSchema = z.object({
  revenueChangePct: int(-50, 50), expenseChangePct: int(-30, 50), customerDelayDays: int(0, 90),
  delayedCustomerIds: z.array(z.string().max(64)).max(500), supplierDelayDays: int(0, 60),
  newHires: int(0, 20), monthlyCostPerHireMinor: int(0, 1e12), hireStartWeek: int(1, 13),
  fxShockPct: int(-20, 20), financingMinor: int(0, 1e14), financingWeek: int(1, 13),
}).strict();
const ScenarioForm = z.object({ name: z.string().trim().min(1).max(80), assumptions: z.string().max(40000) });

export async function saveScenario(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = ScenarioForm.safeParse(Object.fromEntries(fd));
  if (!p.success) return fail("invalid");
  let raw: unknown;
  try { raw = JSON.parse(p.data.assumptions); } catch { return fail("invalid"); }
  const a = AssumptionsSchema.safeParse(raw);
  if (!a.success) return fail("invalid");
  const ctx = await orgContext(SCENARIO_ROLES);
  if (!ctx.ok) return fail(ctx.error);
  const ws = await getWorkspace();
  if (ws.organization.isDemo || ws.organization.id !== ctx.org) return fail("workspace_not_connected");
  const custIds = new Set(ws.customers.map((c) => c.id));
  const assumptions = { ...a.data, delayedCustomerIds: a.data.delayedCustomerIds.filter((id) => custIds.has(id)) };
  const pr = project(ws, assumptions);
  const summary = { as_of: ws.asOf, base_currency: ws.organization.baseCurrency, opening_minor: pr.openingBalance, ending_minor: pr.endingBalance, min_minor: pr.minBalance, min_week: pr.minBalanceWeek, first_negative_week: pr.firstNegativeWeek, method: pr.method };
  const { sb, org, userId } = ctx;
  const name = p.data.name;
  // Same name (case-insensitive) updates the existing scenario: retries and re-saves never duplicate.
  const { data: prev } = await sb.from("financial_scenarios").select("id").eq("organization_id", org).ilike("name", name.replace(/[%_\\]/g, "\\$&")).maybeSingle();
  const res = prev
    ? await sb.from("financial_scenarios").update({ name, assumptions, result_summary: summary, updated_at: new Date().toISOString() }).eq("id", prev.id).eq("organization_id", org).select("id").single()
    : await sb.from("financial_scenarios").insert({ organization_id: org, name, assumptions, result_summary: summary, created_by: userId }).select("id").single();
  if (res.error) return fail(res.error.code === "23505" ? "duplicateName" : /plan limit/.test(res.error.message) ? "planScenarios" : "saveFailed");
  await audit(sb, org, userId, prev ? "scenario.updated" : "scenario.created", res.data.id, { name, summary });
  revalidatePath("/app/scenarios");
  return { ok: true, msg: "scenarioSaved" };
}

export async function deleteScenario(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const id = z.string().uuid().safeParse(fd.get("id"));
  if (!id.success) return fail("invalid");
  const ctx = await orgContext(ADMIN_ROLES);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org, userId } = ctx;
  const { data, error } = await sb.from("financial_scenarios").delete().eq("id", id.data).eq("organization_id", org).select("id,name").maybeSingle();
  if (error || !data) return fail(error ? "saveFailed" : "notFound");
  await audit(sb, org, userId, "scenario.deleted", data.id, { name: data.name });
  revalidatePath("/app/scenarios");
  return { ok: true, msg: "scenarioDeleted" };
}

// ------------------------------------------------------------------ forecast snapshots

type Saver = Extract<Awaited<ReturnType<typeof orgContext>>, { ok: true }>;

/**
 * One transaction in the database: forecast, weekly predictions, evidence (checked against this organization's rows),
 * and the audit entry. One snapshot per day and method; snapshots cannot be edited.
 */
async function storeForecast({ sb, org }: Saver, ws: Workspace, label: string, promises: boolean) {
  const pr = promises ? projectWithPromises(ws) : project(ws, BASELINE);
  const args = {
    p_org: org, p_label: label, p_as_of: ws.asOf, p_method: promises ? PROMISE_METHOD : FORECAST_METHOD, p_horizon_days: pr.weeks.length * 7,
    p_currency: ws.organization.baseCurrency, p_assumptions: asJson(pr.assumptions), p_opening: pr.openingBalance, p_inputs: asJson({ ...forecastInputs(ws), engine: promises ? PROMISE_METHOD : FORECAST_METHOD }),
    p_weeks: pr.weeks.map((w) => ({ periodStart: w.weekStart, net: w.net, balance: w.closingBalance, inflow: w.inflow, outflow: w.outflow })),
    p_evidence: asJson(persistableEvidence(pr.evidence)),
  };
  // With what was expected of each invoice, so that it can be compared with the payments later.
  const { error } = ws.collections ? await sb.rpc("save_forecast_with_expectations", { ...args, p_expectations: pr.expectations.map((e) => ({ invoice: e.invoiceId, promise: e.promiseId ?? null, date: e.expectedOn, amount: e.amountMinor, currency: e.currency, basis: e.basis })) })
    : await sb.rpc("save_forecast_snapshot", args);
  return error;
}

/** Stores the current 13-week projection so it can later be compared with actual results. */
export async function saveForecastSnapshot(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const label = z.string().trim().max(80).safeParse(fd.get("label") ?? "");
  if (!label.success) return fail("invalid");
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const ws = await getWorkspace();
  if (ws.organization.isDemo || ws.organization.id !== ctx.org) return fail("workspace_not_connected");
  const error = await storeForecast(ctx, ws, label.data, fd.get("method") === "promises" && !!ws.collections);
  if (error) return fail(/snapshot exists/.test(error.message) ? "snapshotExists" : error.code === "42501" ? "forbidden" : "saveFailed");
  revalidatePath("/app/twin");
  return { ok: true, msg: "snapshotSaved" };
}

/**
 * The weekly forecast, saved in the session of a person who may write, when they open the dashboard or the results.
 * Every condition is checked again here. Two tabs at once save one: the database allows one per day.
 */
export async function saveWeeklyForecast(): Promise<void> {
  const ctx = await orgContext(true);
  if (!ctx.ok) return;
  const ws = await getWorkspace();
  if (ws.organization.isDemo || ws.organization.id !== ctx.org || !weeklyForecastDue(ws, await lastForecastDay(ws))) return;
  const error = await storeForecast(ctx, ws, "auto", false);
  if (error && !/snapshot exists/.test(error.message)) logEvent("error", "weekly_forecast", { code: error.code });
}

/** Notes that someone of the company opened the results today (which day, not who). */
export async function markResultsOpened(): Promise<void> {
  const ctx = await orgContext(false);
  if (ctx.ok) await ctx.sb.rpc("mark_results_opened", { p_org: ctx.org }); // absent before migration 029: nothing is noted
}
