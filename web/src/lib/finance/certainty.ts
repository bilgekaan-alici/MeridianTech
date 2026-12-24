/** How sure each part of a forecast is. The parts are never added up without their names, because they are not equally likely. */
import { addDays, weekStart } from "./dates";
import type { Expectation } from "./expectations";
import type { Projection } from "./twin";
import type { ISODate } from "./types";

/**
 * confirmed: money in the bank today. contractual: open invoices whose due date has not passed. late: past the due date, but this customer
 * usually pays that late, so the usual day is still ahead. promised: a customer named the day. overdue: even the usual delay is over,
 * counted as arriving this week although nothing says so. estimated: averages and repeating
 * movements, no document behind them. assumed: typed in by the user. outside: open, but no day can be supported, so not in the forecast.
 */
export const KINDS = ["confirmed", "contractual", "late", "promised", "overdue", "estimated", "assumed", "outside"] as const;
export type Kind = (typeof KINDS)[number];
export interface Certainty { amounts: Record<Kind, number>; /** Open invoices expected after the thirteen weeks. */ later: number; /** Share of the expected inflow that rests on neither an invoice with a usual day ahead nor a promise. null: nothing is expected. */ weakShare: number | null }

const kindOf = (e: Expectation, asOf: ISODate): Kind => e.expectedOn === null ? "outside" : e.basis === "promise" ? "promised" : e.basis === "overdue_assumed" ? "overdue" : e.dueDate < asOf ? "late" : "contractual";

/** `fxShockPct` changes the value of foreign invoices; the difference is the user's assumption, not the invoice. */
export function certainty(p: Projection, asOf: ISODate): Certainty {
  const amounts = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>, end = addDays(weekStart(addDays(asOf, 1)), p.weeks.length * 7 - 1);
  let later = 0, invoices = 0;
  amounts.confirmed = p.openingBalance;
  for (const e of p.expectations) {
    const v = e.baseMinor ?? 0;
    if (e.expectedOn !== null && e.expectedOn > end) { later += v; continue; }
    amounts[kindOf(e, asOf)] += v; if (e.expectedOn !== null) invoices += v;
  }
  for (const w of p.weeks) { amounts.estimated += w.recurringIn + w.runRateIn + w.otherIn; amounts.assumed += w.scenarioAdj + w.scheduledAR; }
  amounts.assumed -= invoices;
  const inflow = amounts.contractual + amounts.late + amounts.promised + amounts.overdue + amounts.estimated;
  return { amounts, later, weakShare: inflow > 0 ? (amounts.overdue + amounts.estimated) / inflow : null };
}
