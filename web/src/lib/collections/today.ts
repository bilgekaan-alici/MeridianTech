/** What needs a person today, and what changed since yesterday. Everything is read from records; nothing is stored here. */
import { addDays } from "../finance/dates";
import { makeCtx, openItems, toBase } from "../finance/engine";
import type { Currency, ISODate, Workspace } from "../finance/types";
import { evaluatePromises, PROMISE_GRACE_DAYS, type PromiseView } from "./promises";

export interface Change { kind: "paid" | "overdue" | "promised" | "missed" | "kept" | "disputed"; customerId: string; invoiceId: string; number: string; amountMinor: number; currency: Currency; on: ISODate }
export interface Today {
  /** Passed promises for which the books have no newer data: a person must look. */
  toCheck: PromiseView[];
  dueToday: PromiseView[];
  /** Broken promises on invoices that are still open and have no newer promise. */
  missed: PromiseView[];
  tasks: { id: string; customerId: string; followUpOn: ISODate; assignedTo: string | null; note: string | null; late: boolean }[];
  changes: Change[];
  /** Expected from promises in force within 7 days, base currency. */
  promised7Minor: number;
}

export function openBroken(ws: Workspace, views: PromiseView[]): PromiseView[] {
  const open = new Set(openItems(makeCtx(ws), "receivable").map((x) => x.invoice.id));
  const last = new Map<string, PromiseView>();
  for (const v of views) if (v.status !== "cancelled" && v.status !== "rescheduled") last.set(v.invoice.id, v);
  return [...last.values()].filter((v) => v.broken && open.has(v.invoice.id));
}

export function today(ws: Workspace, views = evaluatePromises(ws)): Today {
  const asOf = ws.asOf, yesterday = addDays(asOf, -1), ctx = makeCtx(ws), changes: Change[] = [];
  const invoices = new Map(ws.invoices.map((i) => [i.id, i]));
  const add = (kind: Change["kind"], id: string, amountMinor: number, on: ISODate) => {
    const i = invoices.get(id);
    if (i && i.kind === "receivable") changes.push({ kind, customerId: i.customerId ?? "", invoiceId: id, number: i.number, amountMinor, currency: i.currency, on });
  };
  for (const p of ws.payments) if (p.paidOn >= yesterday && p.paidOn <= asOf) add("paid", p.invoiceId, p.amountMinor, p.paidOn);
  for (const x of openItems(ctx, "receivable")) if (x.daysOverdue === 1) add("overdue", x.invoice.id, x.outstandingMinor, asOf);
  for (const v of views) {
    if (v.status !== "cancelled" && v.promise.recordedOn >= yesterday) add("promised", v.invoice.id, v.promise.amountMinor, v.promise.recordedOn);
    if (v.broken) {
      const on = v.promise.checkedUnpaidOn ?? addDays(v.promise.promisedOn, PROMISE_GRACE_DAYS + 1);
      if (on >= yesterday && on <= asOf) add("missed", v.invoice.id, v.remainingMinor, on);
    }
    if (v.status === "fulfilled" && v.completedOn && v.completedOn >= yesterday) add("kept", v.invoice.id, v.promise.amountMinor, v.completedOn);
  }
  for (const d of ws.collections?.disputes ?? []) if (d.openedAt.slice(0, 10) >= yesterday) add("disputed", d.invoiceId, d.amountMinor ?? invoices.get(d.invoiceId)?.totalMinor ?? 0, d.openedAt.slice(0, 10));
  return {
    toCheck: views.filter((v) => v.status === "awaiting_data"), dueToday: views.filter((v) => v.inForce && v.promise.promisedOn === asOf), missed: openBroken(ws, views),
    tasks: (ws.collections?.tasks ?? []).filter((t) => t.status === "open" && t.followUpOn <= asOf).map((t) => ({ id: t.id, customerId: t.customerId, followUpOn: t.followUpOn, assignedTo: t.assignedTo, note: t.note, late: t.followUpOn < asOf })),
    changes: changes.sort((a, b) => b.on.localeCompare(a.on)),
    promised7Minor: views.filter((v) => v.inForce && v.promise.promisedOn <= addDays(asOf, 7)).reduce((s, v) => s + (toBase(ctx, v.remainingMinor, v.promise.currency, asOf, v.promise.id) ?? 0), 0),
  };
}
