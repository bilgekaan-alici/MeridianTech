/**
 * Financial Digital Twin — 13-week deterministic cash projection + scenarios.
 *
 * Components of each projected week (all in base currency, minor units):
 *  1. scheduledAR  open receivables, expected on due date + customer's historical avg delay
 *  2. scheduledAP  open payables, expected on due date
 *  3. recurring    detected monthly patterns (not invoice-linked) projected forward,
 *                  unless more than one expected payment is already missing (ended)
 *  4. runRateIn    per customer: trailing 13-week avg collections, starting in the
 *                  week bills issued today could be paid (terms + avg delay) —
 *                  a proxy for billing not yet issued, avoiding double counting
 *  5. otherOut/In  trailing 13-week avg of remaining unlinked, non-recurring flows; otherOut also holds, per supplier,
 *                  the avg paid to them from the week a bill received today would be due
 * A bank line without a party belongs to the one whose full name is in its text (assumedParties); otherwise the same
 * money would be counted as an open invoice and again in the average. Transfers between own accounts are left out.
 * Future foreign-currency flows use the latest rate available on `asOf`. The exchange-rate
 * assumption changes them and the foreign-currency balances held today (week 1, scenarioAdj).
 */
import { addDays, diffDays, weekStart } from "./dates";
import { accountBalances, customerPaymentBehavior, detectRecurring, makeCtx, cashPosition, openItems, toBase } from "./engine";
import { dueDateExpectations, type Expectation } from "./expectations";
import { assumedParties } from "./parties";
import { ownTransfers } from "./transfers";
import { FORECAST_METHOD } from "./provenance";
import type { EvidenceRef, ISODate, Transaction, Workspace } from "./types";

export interface ScenarioAssumptions {
  revenueChangePct: number;      // applied to run-rate (future) billing
  expenseChangePct: number;      // applied to recurring + other operating outflows
  customerDelayDays: number;     // extra days on receivables
  delayedCustomerIds: string[];  // empty = all customers
  supplierDelayDays: number;     // extra days we take on payables
  newHires: number;
  monthlyCostPerHireMinor: number;
  hireStartWeek: number;         // 1-based
  fxShockPct: number;            // change in value of foreign currencies vs base
  financingMinor: number;        // one-off inflow (e.g. loan, equity)
  financingWeek: number;
}

export const BASELINE: ScenarioAssumptions = {
  revenueChangePct: 0, expenseChangePct: 0, customerDelayDays: 0, delayedCustomerIds: [],
  supplierDelayDays: 0, newHires: 0, monthlyCostPerHireMinor: 0, hireStartWeek: 1,
  fxShockPct: 0, financingMinor: 0, financingWeek: 1,
};

/** Documented preset assumptions — not predictions. */
export const PRESETS: Record<"baseline" | "optimistic" | "pessimistic", ScenarioAssumptions> = {
  baseline: BASELINE,
  optimistic: { ...BASELINE, revenueChangePct: 10, expenseChangePct: -5 },
  pessimistic: { ...BASELINE, revenueChangePct: -15, expenseChangePct: 10, customerDelayDays: 20 },
};

export interface WeekProjection {
  week: number;
  weekStart: ISODate;
  scheduledAR: number;
  scheduledAP: number;
  recurringIn: number;
  recurringOut: number;
  runRateIn: number;
  otherIn: number;
  otherOut: number;
  scenarioAdj: number;
  inflow: number;
  outflow: number;
  net: number;
  closingBalance: number;
}

export interface Projection {
  /** What was expected of each open receivable, in the order used. */
  expectations: Expectation[];
  openingBalance: number;
  weeks: WeekProjection[];
  minBalance: number;
  minBalanceWeek: number;
  firstNegativeWeek: number | null;
  endingBalance: number;
  assumptions: ScenarioAssumptions;
  method: string;
  evidence: EvidenceRef[];
}

const HORIZON = 13;
const TRAILING_DAYS = 91;

/**
 * `receivables` decides when open invoices are expected. Without it the long-standing rule applies (dueDateExpectations);
 * lib/finance/expectations.ts also has the rule that knows promises and disputes.
 */
export function project(ws: Workspace, a: ScenarioAssumptions = BASELINE, horizon = HORIZON, receivables?: { items: Expectation[]; method: string }): Projection {
  const ctx = makeCtx(ws);
  const asOf = ws.asOf;
  const w0 = weekStart(addDays(asOf, 1));
  const weekIndex = (d: ISODate) => {
    const idx = Math.floor(diffDays(weekStart(d), w0) / 7);
    return Math.min(Math.max(idx, 0), horizon - 1); // overdue → week 1 (assumes collection attempt now)
  };
  const fxShock = (v: number, cur: string) => (cur === ctx.base ? v : Math.round(v * (1 + a.fxShockPct / 100)));
  const futureBase = (amount: number, cur: Workspace["accounts"][number]["currency"], id: string) => {
    const v = toBase(ctx, amount, cur, asOf, id);
    return v === null ? 0 : fxShock(v, cur);
  };

  const weeks: WeekProjection[] = Array.from({ length: horizon }, (_, i) => ({
    week: i + 1, weekStart: addDays(w0, i * 7), scheduledAR: 0, scheduledAP: 0, recurringIn: 0, recurringOut: 0,
    runRateIn: 0, otherIn: 0, otherOut: 0, scenarioAdj: 0, inflow: 0, outflow: 0, net: 0, closingBalance: 0,
  }));
  const evidence: EvidenceRef[] = [];
  const horizonEnd = addDays(w0, horizon * 7 - 1);

  // 1. receivables
  const delayCache = new Map<string, number>();
  const expectations = receivables?.items ?? dueDateExpectations(ctx, a);
  for (const e of expectations) {
    if (e.expectedOn === null || e.expectedOn > horizonEnd) continue;
    weeks[weekIndex(e.expectedOn)].scheduledAR += futureBase(e.amountMinor, e.currency, e.invoiceId);
    evidence.push({ table: "invoices", id: e.invoiceId, label: e.number, detail: `expected ${e.expectedOn}` });
    if (e.promiseId) evidence.push({ table: "payment_promises", id: e.promiseId, label: e.number, detail: `promised ${e.promisedOn}` });
  }
  // 2. payables
  for (const it of openItems(ctx, "payable")) {
    const expected = addDays(a.supplierDelayDays && it.invoice.dueDate < asOf ? asOf : it.invoice.dueDate, a.supplierDelayDays);
    if (expected > horizonEnd) continue;
    weeks[weekIndex(expected)].scheduledAP += futureBase(it.outstandingMinor, it.invoice.currency, it.invoice.id);
    evidence.push({ table: "invoices", id: it.invoice.id, label: it.invoice.number, detail: `expected ${expected}` });
  }

  // 3. recurring (unlinked transactions only — invoice flows are already scheduled)
  const trailingStart = addDays(asOf, -TRAILING_DAYS);
  const own = ownTransfers(ws), hist = assumedParties(ws).filter((t) => t.bookedOn <= asOf && !own.has(t.id));
  const unlinked = hist.filter((t) => !t.customerId && !t.supplierId);
  const patterns = detectRecurring(unlinked.filter((t) => t.bookedOn > addDays(asOf, -200)));
  const recurringIds = new Set(patterns.flatMap((p) => p.transactionIds));
  const expMult = 1 + a.expenseChangePct / 100;
  for (const p of patterns) {
    if (diffDays(asOf, p.lastDate) > 2 * p.intervalDays) continue; // ended: neither projected nor averaged
    for (let d = addDays(p.lastDate, p.intervalDays); d <= horizonEnd; d = addDays(d, p.intervalDays)) {
      if (d <= asOf) continue;
      const v = futureBase(p.avgAmountMinor, p.currency, p.key);
      if (p.direction === "inflow") weeks[weekIndex(d)].recurringIn += v;
      else weeks[weekIndex(d)].recurringOut += Math.round(v * expMult);
    }
    evidence.push({ table: "transactions", id: p.transactionIds[p.transactionIds.length - 1], label: `Recurring: ${p.counterparty}`, detail: `${p.occurrences}× every ~${p.intervalDays}d` });
  }

  // 4+5. trailing averages
  const trailing = hist.filter((t) => t.bookedOn > trailingStart);
  const inBase = (t: Transaction) => (toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id) ?? 0) * (t.currency === ctx.base ? 1 : 1 + a.fxShockPct / 100);
  const perWeek = TRAILING_DAYS / 7;
  const weeklyAvg = (pred: (t: Transaction) => boolean) => {
    let s = 0;
    for (const t of trailing) if (pred(t)) s += inBase(t);
    return s / perWeek;
  };
  /** One pass for all parties: a pass per party made the time grow with parties × bank lines. */
  const totalsBy = (direction: Transaction["direction"], party: (t: Transaction) => string | null | undefined, known: readonly { id: string }[]) => {
    const totals = new Map(known.map((x) => [x.id, 0]));
    for (const t of trailing) {
      const id = t.direction === direction ? party(t) : null, sum = id ? totals.get(id) : undefined;
      if (id && sum !== undefined) totals.set(id, sum + inBase(t));
    }
    return totals;
  };
  const collected = totalsBy("inflow", (t) => t.customerId, ws.customers), paidOut = totalsBy("outflow", (t) => t.supplierId, ws.suppliers);
  // Per customer: trailing weekly collections, starting once bills issued from
  // today onward could be collected (terms + historical delay + scenario delay).
  const runRate = ws.customers.map((c) => {
    if (!delayCache.has(c.id)) delayCache.set(c.id, Math.max(0, Math.round(customerPaymentBehavior(ctx, c.id).avgDelayDays ?? 0)));
    const extra = a.customerDelayDays && (a.delayedCustomerIds.length === 0 || a.delayedCustomerIds.includes(c.id)) ? a.customerDelayDays : 0;
    return { weekly: collected.get(c.id)! / perWeek, startWeek: Math.max(1, Math.ceil((c.paymentTermsDays + delayCache.get(c.id)! + extra) / 7)) };
  });
  const supplierRate = ws.suppliers.map((s) => ({ weekly: paidOut.get(s.id)! / perWeek, startWeek: Math.max(1, Math.ceil((s.paymentTermsDays + a.supplierDelayDays) / 7)) }));
  const otherInAvg = weeklyAvg((t) => t.direction === "inflow" && !t.customerId && !recurringIds.has(t.id));
  const otherOutAvg = weeklyAvg((t) => t.direction === "outflow" && !t.supplierId && !recurringIds.has(t.id));

  const revMult = 1 + a.revenueChangePct / 100;
  const hireWeekly = Math.round((a.newHires * a.monthlyCostPerHireMinor * 12) / 52);

  const balances = accountBalances(ctx);
  const revaluation = Math.round(balances.reduce((s, x) => s + (x.currency === ctx.base ? 0 : x.baseMinor ?? 0), 0) * (a.fxShockPct / 100));
  let bal = cashPosition(ctx);
  const opening = bal;
  let minBalance = bal, minBalanceWeek = 0, firstNegativeWeek: number | null = null;
  for (const w of weeks) {
    w.runRateIn = Math.round(runRate.reduce((s, c) => s + (w.week >= c.startWeek ? c.weekly : 0), 0) * revMult);
    w.otherIn = Math.round(otherInAvg);
    w.otherOut = Math.round((otherOutAvg + supplierRate.reduce((s, x) => s + (w.week >= x.startWeek ? x.weekly : 0), 0)) * expMult);
    if (w.week === 1) w.scenarioAdj += revaluation;
    if (hireWeekly && w.week >= a.hireStartWeek) w.scenarioAdj -= hireWeekly;
    if (a.financingMinor && w.week === a.financingWeek) w.scenarioAdj += a.financingMinor;
    w.inflow = w.scheduledAR + w.recurringIn + w.runRateIn + w.otherIn + Math.max(0, w.scenarioAdj);
    w.outflow = w.scheduledAP + w.recurringOut + w.otherOut + Math.max(0, -w.scenarioAdj);
    w.net = w.inflow - w.outflow;
    bal += w.net;
    w.closingBalance = bal;
    if (bal < minBalance) { minBalance = bal; minBalanceWeek = w.week; }
    if (bal < 0 && firstNegativeWeek === null) firstNegativeWeek = w.week;
  }

  return {
    openingBalance: opening, weeks, minBalance, minBalanceWeek, firstNegativeWeek,
    endingBalance: bal, assumptions: a,
    method: (receivables?.method ?? FORECAST_METHOD) + ": scheduled AR/AP + recurring + trailing-13w run-rate",
    evidence, expectations,
  };
}

export type Driver = "revenue" | "expenses" | "customerDelay" | "supplierDelay" | "hiring" | "fx" | "financing" | "combined";
/**
 * Why a scenario ends where it does: the effect of each changed assumption on its own, against the baseline.
 * "combined" is what remains because assumptions act on each other; the parts always add up to the whole difference.
 */
export function explainScenario(ws: Workspace, a: ScenarioAssumptions): { driver: Driver; deltaMinor: number }[] {
  const base = project(ws).endingBalance;
  const only: [Exclude<Driver, "combined">, boolean, Partial<ScenarioAssumptions>][] = [
    ["revenue", a.revenueChangePct !== 0, { revenueChangePct: a.revenueChangePct }],
    ["expenses", a.expenseChangePct !== 0, { expenseChangePct: a.expenseChangePct }],
    ["customerDelay", a.customerDelayDays !== 0, { customerDelayDays: a.customerDelayDays, delayedCustomerIds: a.delayedCustomerIds }],
    ["supplierDelay", a.supplierDelayDays !== 0, { supplierDelayDays: a.supplierDelayDays }],
    ["hiring", a.newHires * a.monthlyCostPerHireMinor !== 0, { newHires: a.newHires, monthlyCostPerHireMinor: a.monthlyCostPerHireMinor, hireStartWeek: a.hireStartWeek }],
    ["fx", a.fxShockPct !== 0, { fxShockPct: a.fxShockPct }],
    ["financing", a.financingMinor !== 0, { financingMinor: a.financingMinor, financingWeek: a.financingWeek }],
  ];
  const parts: { driver: Driver; deltaMinor: number }[] = only.filter(([, on]) => on).map(([driver, , x]) => ({ driver, deltaMinor: project(ws, { ...BASELINE, ...x }).endingBalance - base }));
  const rest = project(ws, a).endingBalance - base - parts.reduce((s, x) => s + x.deltaMinor, 0);
  return (rest ? [...parts, { driver: "combined" as const, deltaMinor: rest }] : parts).sort((x, y) => Math.abs(y.deltaMinor) - Math.abs(x.deltaMinor));
}
