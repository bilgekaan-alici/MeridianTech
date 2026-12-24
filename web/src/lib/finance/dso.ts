/** Days sales outstanding, and the cash freed when customers pay some days sooner. */
import { addDays } from "./dates";
import { makeCtx, openItems, toBase } from "./engine";
import type { Workspace } from "./types";

export interface DsoEffect { dsoDays: number; salesPerDayMinor: number; steps: { days: number; freedMinor: number }[] }
/** Open receivables ÷ sales of the last 90 days × 90 (the reports' definition). Null without 90 days of invoices. A one-off effect, not yearly income. */
export function dsoEffect(ws: Workspace, days: readonly number[] = [5, 10, 15]): DsoEffect | null {
  const ctx = makeCtx(ws), from = addDays(ws.asOf, -89), sales = ws.invoices.filter((i) => i.kind === "receivable" && i.status !== "void" && i.status !== "draft" && i.issueDate <= ws.asOf);
  if (!sales.some((i) => i.issueDate <= from)) return null;
  const sold = sales.filter((i) => i.issueDate >= from).reduce((s, i) => s + (toBase(ctx, i.totalMinor, i.currency, i.issueDate, i.id) ?? 0), 0);
  const open = openItems(ctx, "receivable").reduce((s, x) => s + (x.outstandingBaseMinor ?? 0), 0);
  if (sold <= 0) return null;
  const dsoDays = Math.round((open / sold) * 90);
  return { dsoDays, salesPerDayMinor: Math.round(sold / 90), steps: days.map((d) => ({ days: d, freedMinor: Math.min(open, Math.round((sold / 90) * d)) })) };
}
