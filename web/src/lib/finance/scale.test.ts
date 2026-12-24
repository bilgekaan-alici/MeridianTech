import { expect, it } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { buildReport } from "../reports/data";
import { defaultPeriod, parsePeriod } from "../reports/period";
import { detectRisks } from "../risk/engine";
import { addDays } from "./dates";
import { computeKpis, makeCtx } from "./engine";
import { compareForecasts } from "./expectations";
import { project } from "./twin";
import type { Workspace } from "./types";

/** A business-plan-sized company: 20,000 bank lines, 5,000 invoices and their payments, 300 customers. */
function large(parties = 300): Workspace {
  const d = buildDemoWorkspace("2026-12-19"), day = (i: number) => addDays(d.asOf, -(i % 540));
  const customers = Array.from({ length: parties }, (_, i) => ({ ...d.customers[0], id: `c${i}`, name: `Customer ${i}` }));
  const invoices = Array.from({ length: 5000 }, (_, i) => ({ ...d.invoices.find((x) => x.kind === "receivable")!, id: `i${i}`, number: `N${i}`, customerId: `c${i % parties}`, currency: d.organization.baseCurrency, issueDate: day(i), dueDate: addDays(day(i), 30), totalMinor: 10000, status: "open" as const }));
  const payments = invoices.filter((_, i) => i % 5).map((x, i) => ({ id: `p${i}`, invoiceId: x.id, paidOn: addDays(x.issueDate, 35), amountMinor: 10000, currency: x.currency }));
  const transactions = Array.from({ length: 20000 }, (_, i) => ({ ...d.transactions[i % d.transactions.length], id: `t${i}`, bookedOn: day(i), customerId: i % 2 ? `c${i % parties}` : null }));
  return { ...d, customers, invoices, payments, transactions };
}

/** Processor time of this process: a busy computer makes the clock run on, not this. */
const cpu = (f: () => unknown) => { const s = process.cpuUsage(); f(); const e = process.cpuUsage(s); return Math.round((e.user + e.system) / 1000); };

it("stays quick on a large company", () => {
  const ws = large(), took: Record<string, number> = {};
  const time = (k: string, f: () => unknown) => { took[k] = cpu(f); };
  time("kpis", () => computeKpis(makeCtx(ws)));
  time("projection", () => project(ws));
  time("risks", () => detectRisks(ws));
  time("report", () => buildReport(ws, parsePeriod("monthly", "2026-11", ws.asOf) ?? defaultPeriod("monthly", ws.asOf, null)));
  time("forecasts with promises", () => compareForecasts(ws, { delayDays: 14, partialPct: 50 }));
  if (process.env.SHOW_TIMES) console.log(took);
  for (const [k, ms] of Object.entries(took)) expect(ms, k).toBeLessThan(k === "forecasts with promises" ? 6000 : 3000);
}, 60_000);

/** Counted, not timed, so the answer is the same on every computer: how often the bank lines are read. */
function reads(ws: Workspace, f: (ws: Workspace) => unknown): number {
  let n = 0;
  const transactions = ws.transactions.map((t) => { const { direction, ...rest } = t; return Object.defineProperty(rest, "direction", { enumerable: true, get: () => { n++; return direction; } }) as typeof t; });
  f({ ...ws, transactions });
  return n;
}
it("ten times the customers do not mean more passes over the bank lines", () => {
  const few = large(30), many = large(300);
  for (const f of [project, (w: Workspace) => buildReport(w, parsePeriod("monthly", "2026-11", w.asOf)!)]) {
    const a = reads(few, f), b = reads(many, f);
    expect(a).toBeGreaterThan(20_000);
    expect(b / a).toBeLessThan(1.1);
  }
}, 60_000);
