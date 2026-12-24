/**
 * Which way of forecasting would have been closest here? Every method is run on the records as they stood on the same past
 * Sundays and compared with the same finished weeks. No method is tuned on the result, and nothing after a date is visible to it.
 */
import { evaluatePromises } from "../collections/promises";
import { END_GAP_DAYS, HORIZONS, measure, MIN_WEEKS, pairsOf, type Accuracy, type ForecastRun } from "./accuracy";
import { weeklyActualNet } from "./backtest";
import { addDays, weekStart } from "./dates";
import { cashPosition, makeCtx } from "./engine";
import { dueDateExpectations, projectWithPromises } from "./expectations";
import { FORECAST_METHOD, PROMISE_METHOD } from "./provenance";
import { BASELINE, project, type Projection } from "./twin";
import type { ISODate, Workspace } from "./types";

/** `v4` is the method of the main screens, `v5` knows promises and disputes. The other two are what any method has to beat. */
export const METHODS = ["v4", "v5", "conservative", "naive"] as const;
export type Method = (typeof METHODS)[number];
export const METHOD_NAMES: Record<Method, string> = { v4: FORECAST_METHOD, v5: PROMISE_METHOD, conservative: "overdue-excluded-v1", naive: "mean-of-13-weeks-v1" };

/**
 * The records as they stood at the end of `asOf`: later payments, invoices, promises, voids, reversals and rates are gone, and
 * what was cancelled or closed later is in force again. Not undone, because no date is kept: a record typed in late, a changed
 * customer or category, and today's payment terms.
 */
export function asKnown(ws: Workspace, asOf: ISODate): Workspace {
  const by = (at: string | null | undefined) => !!at && at.slice(0, 10) <= asOf, later = <T>(at: T | null) => (by(at as string | null) ? at : null);
  const undone = (ws.reversedPayments ?? []).filter((p) => p.paidOn <= asOf && p.reversedAt && !by(p.reversedAt));
  return {
    ...ws, asOf, dayOver: true,
    accounts: ws.accounts.filter((a) => a.openingBalanceDate <= addDays(asOf, 1)), rates: ws.rates.filter((r) => r.rateDate <= asOf),
    transactions: ws.transactions.filter((t) => t.bookedOn <= asOf), payments: [...ws.payments.filter((p) => p.paidOn <= asOf), ...undone], reversedPayments: undefined,
    invoices: ws.invoices.filter((i) => i.issueDate <= asOf).map((i) => (i.status === "void" && i.voidedAt && !by(i.voidedAt) || i.status === "paid" || i.status === "partially_paid" ? { ...i, status: "open" as const, voidedAt: null } : i)),
    collections: ws.collections && {
      promises: ws.collections.promises.filter((p) => by(p.createdAt) && p.recordedOn <= asOf).map((p) => ({ ...p, supersededAt: later(p.supersededAt), cancelledAt: later(p.cancelledAt), checkedUnpaidOn: later(p.checkedUnpaidOn) })),
      disputes: ws.collections.disputes.filter((d) => by(d.openedAt)).map((d) => (d.closedAt && !by(d.closedAt) ? { ...d, closedAt: null, outcome: null } : d)),
      contacts: ws.collections.contacts.filter((c) => by(c.createdAt)), tasks: [],
    },
  };
}

/** The dates of the trial, newest first: Sundays with thirteen weeks of history before and at least four whole weeks after them. */
export function trialDates(ws: Workspace, count = 8, stepDays = 14): ISODate[] {
  const first = ws.transactions.reduce<ISODate | null>((m, t) => (m === null || t.bookedOn < m ? t.bookedOn : m), null), out: ISODate[] = [];
  if (first !== null) for (let d = addDays(weekStart(ws.asOf), -29); out.length < count && addDays(d, -91) >= first; d = addDays(d, -stepDays)) out.push(d);
  return out;
}

/** Today's method on the records of earlier Sundays, for a company whose saved forecasts are not old enough yet. */
export const pastTrial = (ws: Workspace, count = 8): ForecastRun[] => trialDates(ws, count).map((asOf) => {
  const p = project(asKnown(ws, asOf));
  return { id: `trial-${asOf}`, asOf, method: p.method.split(":")[0], weeks: p.weeks.map((w) => ({ periodStart: w.weekStart, predictedNetMinor: w.net })) };
});

/** Money already late is left out instead of being counted this week. Everything else is as in v4. */
const conservative = (ws: Workspace): Projection => project(ws, BASELINE, undefined, {
  items: dueDateExpectations(makeCtx(ws), BASELINE).map((e) => (e.basis === "overdue_assumed" ? { ...e, expectedOn: null, basis: "uncertain" as const, why: "overdue" as const } : e)), method: METHOD_NAMES.conservative });

interface Weeks { nets: number[]; starts: ISODate[]; closing: number[] }
function forecast(known: Workspace, method: Method): Weeks {
  if (method !== "naive") {
    const p = method === "v4" ? project(known) : method === "v5" ? projectWithPromises(known) : conservative(known);
    return { nets: p.weeks.map((w) => w.net), starts: p.weeks.map((w) => w.weekStart), closing: p.weeks.map((w) => w.closingBalance) };
  }
  // The day after a Sunday starts a new week, so that Sunday's own week is over and counts.
  const past = weeklyActualNet({ ...known, asOf: addDays(known.asOf, 1) }, 13), mean = past.length ? Math.round(past.reduce((s, x) => s + x.net, 0) / past.length) : 0, start = addDays(known.asOf, 1), opening = cashPosition(makeCtx(known));
  const n = Array.from({ length: 13 }, (_, i) => i);
  return { nets: n.map(() => mean), starts: n.map((i) => addDays(start, i * 7)), closing: n.map((i) => opening + mean * (i + 1)) };
}

/** Weeks that ended with less than nothing in the bank. Counted once per forecast and week. */
export interface Shortfall { /** Weeks below zero that happened. */ happened: number; /** Of these, forecast as below zero. */ foreseen: number; /** Forecast as below zero, but it was not. */ falseAlarms: number; compared: number; /** null: no balance is known, or no week ended below zero, so nothing can be said about finding one. */ recall: number | null }
export type Completeness = "fuller" | "thinner";
export interface MethodResult { method: Method; name: string; all: Accuracy; near: Accuracy; middle: Accuracy; far: Accuracy; byData: Record<Completeness, Accuracy>; shortfall: Shortfall }
export interface Evaluation { dates: ISODate[]; /** Different weeks compared. */ weeks: number; enough: boolean; promises: number; results: MethodResult[]; verdict: Verdict }

/** Fuller: half a year of bank records and at least half of the money received in the last 13 weeks belongs to a known customer. */
export function completeness(known: Workspace): Completeness {
  const first = known.transactions.reduce<ISODate | null>((m, t) => (m === null || t.bookedOn < m ? t.bookedOn : m), null), since = addDays(known.asOf, -91), linked = new Set(known.payments.map((p) => p.transactionId).filter(Boolean));
  let all = 0, named = 0;
  for (const t of known.transactions) if (t.direction === "inflow" && t.bookedOn > since) { all += t.amountMinor; if (t.customerId || linked.has(t.id)) named += t.amountMinor; }
  return first !== null && first <= addDays(known.asOf, -182) && all > 0 && named / all >= 0.5 ? "fuller" : "thinner";
}

export function evaluateMethods(ws: Workspace, { count = 8, stepDays = 14, methods = METHODS }: { count?: number; stepDays?: number; methods?: readonly Method[] } = {}): Evaluation {
  const dates = trialDates(ws, count, stepDays), known = dates.map((d) => asKnown(ws, d)), data = new Map(known.map((k) => [k.asOf, completeness(k)]));
  const made = methods.map((method) => ({ method, runs: known.map((k) => ({ k, f: forecast(k, method) })) }));
  const lastBank = ws.transactions.reduce((m, t) => (t.bookedOn <= ws.asOf && t.bookedOn > m ? t.bookedOn : m), ""), ctx = makeCtx(ws), hasBalance = ws.accounts.length > 0, balance = new Map<ISODate, number>();
  const balanceAt = (end: ISODate) => { let b = balance.get(end); if (b === undefined) balance.set(end, b = cashPosition(ctx, end)); return b; };
  const results = made.map(({ method, runs }): MethodResult => {
    const list: ForecastRun[] = runs.map(({ k, f }) => ({ id: `${method}-${k.asOf}`, asOf: k.asOf, method, weeks: f.starts.map((periodStart, i) => ({ periodStart, predictedNetMinor: f.nets[i] })) }));
    const pairs = pairsOf(ws, list), at = (h: (typeof HORIZONS)[number]["key"]) => { const x = HORIZONS.find((y) => y.key === h)!; return measure(pairs.filter((p) => p.ahead >= x.from && p.ahead <= x.to)); };
    const s = { happened: 0, foreseen: 0, falseAlarms: 0, compared: 0 };
    if (hasBalance) for (const { f } of runs) f.starts.forEach((start, i) => {
      const end = addDays(start, 6);
      if (end >= ws.asOf || lastBank < addDays(end, -END_GAP_DAYS)) return;
      const was = balanceAt(end) < 0, said = f.closing[i] < 0;
      s.compared++; if (was) s.happened++; if (was && said) s.foreseen++; if (!was && said) s.falseAlarms++;
    });
    return { method, name: METHOD_NAMES[method], all: measure(pairs), near: at("near"), middle: at("middle"), far: at("far"),
      byData: { fuller: measure(pairs.filter((p) => data.get(p.asOf) === "fuller")), thinner: measure(pairs.filter((p) => data.get(p.asOf) === "thinner")) },
      shortfall: { ...s, recall: s.happened ? s.foreseen / s.happened : null } };
  });
  const weeks = results[0]?.all.weeks ?? 0;
  const promises = known.reduce((n, k) => n + evaluatePromises(k).filter((v) => v.inForce || v.broken).length, 0);
  return { dates, weeks, enough: weeks >= MIN_WEEKS, promises, results, verdict: verdict(results, weeks, promises, ws.organization.isDemo) };
}

/** Before anything is changed for everybody: half a year of different weeks, and a clear difference, not a lucky one. */
export const PROMOTION = { weeks: 26, promises: 10, betterBy: 0.1 } as const;
export type Verdict = { promote: false; why: ("invented_records" | "few_weeks" | "few_promises" | "not_clearly_better" | "worse_near" | "more_optimistic" | "misses_shortfalls" | "loses_to_naive")[] } | { promote: true; why: [] };
/**
 * Whether v5 did well enough here to be proposed as the default. "promote" is a proposal for one company's records: the default for
 * all is changed by a person, after at least three real companies say the same (docs/FORECAST_EVALUATION.md).
 */
export function verdict(results: MethodResult[], weeks: number, promises: number, invented: boolean): Verdict {
  const of = (m: Method) => results.find((r) => r.method === m), a = of("v4"), b = of("v5"), naive = of("naive"), why: Extract<Verdict, { promote: false }>["why"] = [];
  if (invented) why.push("invented_records");
  if (weeks < PROMOTION.weeks) why.push("few_weeks");
  if (promises < PROMOTION.promises) why.push("few_promises");
  const better = (x: Accuracy, y: Accuracy, by: number) => x.mae !== null && y.mae !== null && x.mae <= y.mae * (1 - by);
  if (!a || !b || !better(b.all, a.all, PROMOTION.betterBy)) why.push("not_clearly_better");
  if (!a || !b || !better(b.near, a.near, 0)) why.push("worse_near");
  if (a && b && (b.all.bias ?? 0) > Math.max(0, a.all.bias ?? 0)) why.push("more_optimistic");
  if (a && b && b.shortfall.foreseen < a.shortfall.foreseen) why.push("misses_shortfalls");
  if (b && naive && b.all.mae !== null && naive.all.mae !== null && b.all.mae > naive.all.mae) why.push("loses_to_naive");
  return why.length ? { promote: false, why } : { promote: true, why: [] };
}
