/** What a company still has to add, what is doubtful in its records, and whether they are enough for a forecast. */
import { isUncategorized } from "../reports/data";
import { weeklyActualNet } from "./backtest";
import { diffDays } from "./dates";
import { makeCtx, openItems, toBase } from "./engine";
import { canWrite, type Workspace } from "./types";

export const STEPS = ["company", "bank", "receivables", "balance", "payments", "contacts", "action", "team"] as const;
export type Step = (typeof STEPS)[number];
/** The first useful answer (who owes what, whom to call first) needs these; the rest makes it better. */
export const FIRST_VALUE: readonly Step[] = ["company", "receivables", "action"];
export type Issue = "no_balance" | "stale_bank" | "uncategorized" | "no_rate" | "no_party" | "no_payables" | "old_unpaid" | "unmatched";
export type ForecastBasis = "none" | "short" | "enough";

/** Below this many whole weeks of bank records the forecast is not shown as usable at all; below the second it carries a warning. */
export const MIN_FORECAST_WEEKS = 4, ENOUGH_FORECAST_WEEKS = 13, STALE_BANK_DAYS = 10;

export interface Readiness {
  steps: { step: Step; done: boolean }[]; done: number; firstValue: boolean;
  issues: { issue: Issue; count: number }[];
  forecast: { basis: ForecastBasis; weeks: number };
}

export function readiness(ws: Workspace, extra: { members: number; addresses: number }): Readiness {
  const ctx = makeCtx(ws), receivables = ws.invoices.filter((i) => i.kind === "receivable" && i.status !== "void"), open = openItems(ctx, "receivable");
  const c = ws.collections, linked = new Set(ws.payments.map((p) => p.transactionId).filter(Boolean));
  const has: Record<Step, boolean> = {
    company: true, bank: ws.transactions.length > 0, receivables: receivables.length > 0,
    balance: ws.accounts.some((a) => a.openingBalanceMinor !== 0),
    payments: ws.payments.length > 0,
    contacts: extra.addresses > 0 || ws.customers.some((x) => !!x.phone || !!x.contactName),
    action: !!c && c.promises.length + c.contacts.length + c.tasks.length + c.disputes.length > 0,
    team: extra.members > 1,
  };
  const last = ws.transactions.reduce<string | null>((m, t) => (t.bookedOn <= ws.asOf && (m === null || t.bookedOn > m) ? t.bookedOn : m), null);
  const noRate = open.filter((x) => x.outstandingBaseMinor === null).length + ws.transactions.filter((t) => toBase(ctx, 1_000_000, t.currency, t.bookedOn, t.id) === null).length;
  const bankIn = ws.transactions.filter((t) => t.direction === "inflow" && !linked.has(t.id) && diffDays(ws.asOf, t.bookedOn) <= 60).length;
  const found: [Issue, number][] = [
    ["no_balance", has.bank && !has.balance ? 1 : 0],
    ["stale_bank", last !== null && diffDays(ws.asOf, last) > STALE_BANK_DAYS ? diffDays(ws.asOf, last) : 0],
    ["no_rate", noRate],
    ["no_party", receivables.filter((i) => !i.customerId).length],
    ["old_unpaid", open.filter((x) => x.daysOverdue > 180).length],
    ["unmatched", open.length ? bankIn : 0],
    ["no_payables", has.receivables && !ws.invoices.some((i) => i.kind === "payable") ? 1 : 0],
    ["uncategorized", ws.transactions.filter((t) => isUncategorized(t.category)).length],
  ];
  const weeks = weeklyActualNet(ws).length, steps = STEPS.map((step) => ({ step, done: has[step] }));
  return {
    steps, done: steps.filter((s) => s.done).length, firstValue: FIRST_VALUE.every((s) => has[s]),
    issues: found.filter(([, n]) => n > 0).map(([issue, count]) => ({ issue, count })),
    forecast: { weeks, basis: weeks < MIN_FORECAST_WEEKS ? "none" : weeks < ENOUGH_FORECAST_WEEKS ? "short" : "enough" },
  };
}

/** Whether today's forecast should be saved by itself: enough records, a person who may write, and none in the last 7 days. */
export const weeklyForecastDue = (ws: Workspace, last: string | null): boolean =>
  canWrite(ws) && (last === null || diffDays(ws.asOf, last) >= 7) && weeklyActualNet(ws).length >= ENOUGH_FORECAST_WEEKS;
