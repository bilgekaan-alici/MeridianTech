/** What happened in a company over time. Descriptions of its records, not effects of using MeridianTech: other causes are not separated. */
import { evaluatePromises, MIN_HISTORY } from "../collections/promises";
import { firstRecordDate, receivables } from "../reports/data";
import { addDays, addMonths, diffDays, weekStart } from "./dates";
import { paymentsOf } from "./engine";
import type { ISODate, Workspace } from "./types";

export interface MonthOutcome { month: string; end: ISODate; overdueMinor: number; dsoDays: number | null; /** Average days from due date to full payment, of invoices completed in the month. */ avgDelayDays: number | null; settled: number }

/** The last complete months, oldest first. Months before the first record are left out. */
export function monthlyOutcomes(ws: Workspace, count = 6): MonthOutcome[] {
  const first = firstRecordDate(ws), out: MonthOutcome[] = [];
  if (first === null) return out;
  const thisMonth = ws.asOf.slice(0, 8) + "01";
  for (let i = count; i >= 1; i--) {
    const start = addMonths(thisMonth, -i), end = addDays(addMonths(start, 1), -1);
    if (start < first) continue;
    const r = receivables(ws, end), delays: number[] = [];
    for (const inv of ws.invoices) {
      if (inv.kind !== "receivable" || inv.status === "void" || inv.status === "draft") continue;
      const pays = paymentsOf(ws.payments, inv.id);
      if (!pays.length || pays.reduce((s, p) => s + p.amountMinor, 0) < inv.totalMinor) continue;
      const on = pays.reduce((m, p) => (p.paidOn > m ? p.paidOn : m), pays[0].paidOn);
      if (on >= start && on <= end) delays.push(diffDays(on, inv.dueDate));
    }
    out.push({ month: start.slice(0, 7), end, overdueMinor: r.overdueMinor, dsoDays: r.dsoDays, settled: delays.length,
      avgDelayDays: delays.length >= MIN_HISTORY ? Math.round((delays.reduce((a, b) => a + b, 0) / delays.length) * 10) / 10 : null });
  }
  return out;
}

export interface WorkOutcome { promises: { kept: number; finished: number }; tasks: { done: number; due: number; inTime: number } }
export function workOutcomes(ws: Workspace): WorkOutcome {
  const views = evaluatePromises(ws), kept = views.filter((v) => v.status === "fulfilled").length, broken = views.filter((v) => v.broken).length;
  const due = (ws.collections?.tasks ?? []).filter((t) => t.status === "done" || t.followUpOn < ws.asOf);
  return { promises: { kept, finished: kept + broken }, tasks: { due: due.length, done: due.filter((t) => t.status === "done").length, inTime: due.filter((t) => t.doneAt && t.doneAt.slice(0, 10) <= t.followUpOn).length } };
}

export interface UseWeek { weekStart: ISODate; uploaded: boolean; decided: boolean; opened: boolean; complete: boolean }
/** Weeks with a new file, at least one recorded step with a customer, and opened results: the three marks the pilot counts. */
export function useWeeks(ws: Workspace, activity: { uploads: ISODate[]; opened: ISODate[] }, count = 8): UseWeek[] {
  const c = ws.collections, days = (xs: (string | null)[]) => new Set(xs.filter((x): x is string => !!x).map((x) => weekStart(x.slice(0, 10))));
  const uploads = days(activity.uploads), opened = days(activity.opened);
  const decided = days(c ? [...c.contacts.map((x) => x.createdAt), ...c.promises.flatMap((x) => [x.createdAt, x.cancelledAt, x.checkedUnpaidOn]), ...c.disputes.flatMap((x) => [x.openedAt, x.closedAt]), ...c.tasks.map((x) => x.doneAt)] : []);
  return Array.from({ length: count }, (_, i) => {
    const w = addDays(weekStart(ws.asOf), -7 * (count - 1 - i)), m = { uploaded: uploads.has(w), decided: decided.has(w), opened: opened.has(w) };
    return { weekStart: w, ...m, complete: m.uploaded && m.decided && m.opened };
  });
}
