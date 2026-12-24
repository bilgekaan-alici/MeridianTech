import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { computeKpis, makeCtx } from "./engine";
import type { Workspace } from "./types";

/**
 * The dashboard figures worked out a second time from the raw records, without calling the engine, so that a
 * mistake in the engine cannot hide behind a test that uses the same code.
 */
function byHand(ws: Workspace) {
  const base = ws.organization.baseCurrency, day = ws.asOf;
  const quoted = (a: string, b: string, on: string) => ws.rates.filter((r) => r.base === a && r.quote === b && r.rateDate <= on).sort((x, y) => y.rateDate.localeCompare(x.rateDate))[0]?.rate;
  const pair = (a: string, b: string, on: string): number => {
    if (a === b) return 1;
    const direct = quoted(a, b, on), inverse = quoted(b, a, on);
    if (direct) return direct;
    if (inverse) return 1 / inverse;
    if (a !== "USD" && b !== "USD") return pair(a, "USD", on) * pair("USD", b, on);
    throw new Error(`no rate ${a}/${b} on ${on}`);
  };
  const conv = (v: number, cur: string, on: string) => Math.round(v * pair(cur, base, on));
  let cash = 0;
  for (const a of ws.accounts) {
    let v = a.openingBalanceMinor;
    for (const t of ws.transactions) {
      if (t.accountId !== a.id || t.bookedOn < a.openingBalanceDate || t.bookedOn > day) continue;
      const amount = t.currency === a.currency ? t.amountMinor : Math.round(t.amountMinor * pair(t.currency, a.currency, t.bookedOn));
      v += t.direction === "inflow" ? amount : -amount;
    }
    cash += conv(v, a.currency, day);
  }
  const open = { receivable: 0, payable: 0 }, late = { sum: 0, count: 0 };
  for (const i of ws.invoices) {
    if (i.status === "void" || i.status === "draft" || i.issueDate > day) continue;
    let left = i.totalMinor;
    for (const p of ws.payments) if (p.invoiceId === i.id && p.paidOn <= day) left -= p.amountMinor;
    if (left <= 0) continue;
    const v = conv(left, i.currency, day);
    open[i.kind] += v;
    if (i.kind === "receivable" && i.dueDate < day) { late.sum += v; late.count++; }
  }
  let inflow = 0;
  for (const t of ws.transactions) if (t.direction === "inflow" && t.bookedOn.slice(0, 7) === day.slice(0, 7) && t.bookedOn <= day) inflow += conv(t.amountMinor, t.currency, t.bookedOn);
  return { cash, ar: open.receivable, ap: open.payable, overdue: late.sum, overdueCount: late.count, inflow };
}

describe("dashboard figures against the raw records", () => {
  it.each(["2026-12-09", "2026-12-19", "2026-12-31"])("match on %s", (day) => {
    const ws = buildDemoWorkspace(day), k = computeKpis(makeCtx(ws)), h = byHand(ws);
    expect(h.cash).not.toBe(0);
    expect(h.ar).toBeGreaterThan(0);
    expect({ cash: k.cashMinor, ar: k.arOutstandingMinor, ap: k.apOutstandingMinor, overdue: k.overdueArMinor, overdueCount: k.overdueArCount, inflow: k.revenueThisMonthMinor }).toEqual(h);
  });
});
