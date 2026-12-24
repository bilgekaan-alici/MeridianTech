import "server-only";
import { logEvent } from "../log";
import { z } from "zod";
import { weeklyActualNet } from "../finance/backtest";
import { makeCtx, openItems, toBase, paymentsOf } from "../finance/engine";
import type { Workspace } from "../finance/types";

/**
 * The Python service in /ml. It receives amounts, dates and record ids (never names) and returns statistics.
 * It is optional: every caller must handle `off` (not configured) and `down` (no valid answer in time).
 */
export type Ml<T> = { state: "ok"; data: T } | { state: "off" | "down" };
const TIMEOUT_MS = 8_000;

const base = { model_version: z.string(), insufficient_data: z.boolean() };
const n = z.number();
export const HealthSchema = z.object({ status: z.literal("ok"), model_version: z.string() });
export const ForecastSchema = z.object({
  ...base, selected_model: z.string(), history_weeks: n, weekly_forecast: z.array(n).max(52),
  candidates: z.array(z.object({ name: z.string(), mae: n.nullable(), rmse: n.nullable() })),
});
export const AnomalySchema = z.object({ ...base, checked: n, skipped_groups: z.array(z.string()), anomalies: z.array(z.object({ id: z.string(), group: z.string(), score: n, typical: n, amount: n })) });
export const TrendSchema = z.object({ ...base, weeks: n, direction: z.enum(["up", "down", "none"]).nullable(), slope_per_week: n.nullable(), low: n.nullable(), high: n.nullable() });
export const RiskSchema = z.object({
  ...base, paid_invoices: n, portfolio_late_rate: n.nullable(),
  invoices: z.array(z.object({ id: z.string(), customer: z.string(), late_probability: n.min(0).max(1), customer_paid_invoices: n })),
  evaluation: z.object({ test_invoices: n, brier: n, brier_portfolio_rate_only: n, better_than_baseline: z.boolean() }).nullable(),
});

async function call<T extends z.ZodType>(path: string, schema: T, body?: unknown, timeout = TIMEOUT_MS): Promise<Ml<z.infer<T>>> {
  const url = process.env.ML_SERVICE_URL?.replace(/\/$/, "");
  if (!url) return { state: "off" };
  const token = process.env.ML_SERVICE_TOKEN;
  try {
    const r = await fetch(url + path, {
      method: body === undefined ? "GET" : "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeout),
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const parsed = r.ok ? schema.safeParse(await r.json()) : null;
    if (!parsed?.success) { logEvent("error", "ml_failed", { path, message: r.ok ? "unexpected answer" : `status ${r.status}` }); return { state: "down" }; }
    return { state: "ok", data: parsed.data };
  } catch (e) {
    logEvent("error", "ml_failed", { path, message: (e as Error).name });
    return { state: "down" };
  }
}

export const mlHealth = () => call("/health", HealthSchema, undefined, 2500);

const major = (minor: number) => minor / 100;

/** The four analyses for a workspace. Incomplete current week left out, as in the in-process backtest. */
export async function mlAnalyses(ws: Workspace) {
  const ctx = makeCtx(ws);
  const weeks = weeklyActualNet(ws);
  const points = weeks.map((w) => ({ date: w.weekStart, net: major(w.net) }));
  const items = ws.transactions.filter((t) => t.direction === "outflow" && t.bookedOn <= ws.asOf).flatMap((t) => {
    const v = toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id);
    return v ? [{ id: t.id, group: t.category, amount: major(v) }] : [];
  }).slice(-50_000);
  const paid = ws.invoices.filter((i) => i.kind === "receivable" && i.customerId && i.status !== "void").flatMap((i) => {
    const ps = paymentsOf(ws.payments, i.id).filter((p) => p.paidOn <= ws.asOf);
    if (!ps.length || ps.reduce((s, p) => s + p.amountMinor, 0) < i.totalMinor) return [];
    return [{ customer: i.customerId!, due: i.dueDate, paid: ps.reduce((m, p) => (p.paidOn > m ? p.paidOn : m), ps[0].paidOn) }];
  });
  const open = openItems(ctx, "receivable").filter((x) => x.daysOverdue <= 0 && x.invoice.customerId).map((x) => ({ id: x.invoice.id, customer: x.invoice.customerId! }));
  const [forecast, trend, anomalies, risk] = await Promise.all([
    call("/v1/forecast/cashflow", ForecastSchema, { points, horizon_weeks: 13 }), call("/v1/trend", TrendSchema, { points }),
    call("/v1/anomalies", AnomalySchema, { items }), call("/v1/receivables-risk", RiskSchema, { paid, open }),
  ]);
  return { forecast, trend, anomalies, risk };
}
