/** How a saved forecast did, invoice by invoice: when the money was expected and when it came. Read from payments; the saved forecast is never changed. */
import { addDays, diffDays } from "./dates";
import { paymentsOf } from "./engine";
import type { Basis } from "./expectations";
import type { Currency, ISODate, Workspace } from "./types";

export interface SavedExpectation { invoiceId: string; expectedOn: ISODate | null; amountMinor: number; currency: Currency; basis: Basis }
export interface ScoreRow extends SavedExpectation {
  number: string; customerId: string | null;
  /** Paid after the forecast date, up to the expected day or today, whichever is first. */
  paidByThenMinor: number;
  completedOn: ISODate | null;
  /** Positive: later than expected. For an unpaid invoice, the days waited so far. */
  daysOff: number | null;
  result: "on_time" | "early" | "late" | "unpaid" | "not_due" | "came_anyway" | "still_uncertain";
}
export interface Scorecard { rows: ScoreRow[]; judged: number; onTime: number; avgDaysOff: number | null }

/** Within this many days of the expected day counts as on time. */
export const TOLERANCE_DAYS = 3;

export function scoreForecast(ws: Workspace, asOf: ISODate, saved: SavedExpectation[]): Scorecard {
  const invoices = new Map(ws.invoices.map((i) => [i.id, i])), used = new Map<string, number>(), rows: ScoreRow[] = [];
  for (const e of [...saved].sort((a, b) => (a.expectedOn ?? "9999").localeCompare(b.expectedOn ?? "9999"))) {
    const inv = invoices.get(e.invoiceId);
    if (!inv || inv.status === "void") continue;
    // Several expectations of one invoice share its payments; each payment counts once.
    const start = used.get(e.invoiceId) ?? 0, pays = paymentsOf(ws.payments, e.invoiceId).filter((p) => p.paidOn > asOf && p.paidOn <= ws.asOf).sort((a, b) => a.paidOn.localeCompare(b.paidOn));
    let sum = 0, completedOn: ISODate | null = null;
    for (const p of pays) { sum += p.amountMinor; if (sum >= start + e.amountMinor) { completedOn = p.paidOn; break; } }
    used.set(e.invoiceId, start + e.amountMinor);
    const until = e.expectedOn === null || e.expectedOn > ws.asOf ? ws.asOf : e.expectedOn;
    const paidByThen = pays.filter((p) => p.paidOn <= until).reduce((s, p) => s + p.amountMinor, 0) - start;
    const daysOff = e.expectedOn === null ? null : completedOn ? diffDays(completedOn, e.expectedOn) : ws.asOf > addDays(e.expectedOn, TOLERANCE_DAYS) ? diffDays(ws.asOf, e.expectedOn) : null;
    const result: ScoreRow["result"] = e.expectedOn === null ? (completedOn ? "came_anyway" : "still_uncertain")
      : completedOn ? (Math.abs(daysOff!) <= TOLERANCE_DAYS ? "on_time" : daysOff! > 0 ? "late" : "early") : daysOff === null ? "not_due" : "unpaid";
    rows.push({ ...e, number: inv.number, customerId: inv.customerId, paidByThenMinor: Math.min(e.amountMinor, Math.max(0, paidByThen)), completedOn, daysOff, result });
  }
  const judged = rows.filter((r) => ["on_time", "early", "late", "unpaid"].includes(r.result));
  return { rows, judged: judged.length, onTime: judged.filter((r) => r.result === "on_time").length, avgDaysOff: judged.length ? Math.round((judged.reduce((s, r) => s + r.daysOff!, 0) / judged.length) * 10) / 10 : null };
}
