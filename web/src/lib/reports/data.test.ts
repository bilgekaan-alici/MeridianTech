import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { aging, burnRate, cashPosition, computeKpis, makeCtx, monthlyFlows } from "../finance/engine";
import type { Invoice, Transaction, Workspace } from "../finance/types";
import { buildReport, cashStatement, classifyCategory, coverage, receivables, snapshot, spending, trend } from "./data";
import { defaultPeriod, parsePeriod, periodAt, periodOptions, previousPeriod, REPORT_KINDS } from "./period";

let n = 0;
const tx = (bookedOn: string, amount: number, o: Partial<Transaction> = {}): Transaction => ({
  id: `t${n++}`, accountId: "a", bookedOn, direction: amount < 0 ? "outflow" : "inflow", amountMinor: Math.abs(amount), currency: "TRY",
  category: amount < 0 ? "rent" : "revenue", counterparty: null, description: null, source: "manual", ...o,
});
const inv = (o: Partial<Invoice>): Invoice => ({
  id: `i${n++}`, kind: "receivable", number: "F1", customerId: "c", supplierId: null, issueDate: "2026-11-01", dueDate: "2026-11-20",
  currency: "TRY", subtotalMinor: 0, taxMinor: 0, totalMinor: 100_00, status: "open", ...o,
});
const ws = (o: Partial<Workspace> = {}): Workspace => ({
  organization: { id: "o", name: "Acme", baseCurrency: "TRY", isDemo: false, role: "owner" }, asOf: "2026-12-14",
  accounts: [{ id: "a", name: "Ana hesap", kind: "bank", currency: "TRY", openingBalanceMinor: 1000_00, openingBalanceDate: "2026-09-01" }],
  transactions: [], customers: [{ id: "c", name: "Müşteri A", country: null, defaultCurrency: null, paymentTermsDays: 30 }], suppliers: [], invoices: [], payments: [], rates: [], ...o,
});

describe("report periods", () => {
  it("covers calendar periods and caps an unfinished one at today", () => {
    expect(periodAt("week", "2026-12-10", "2026-12-14")).toMatchObject({ key: "W2026-12-07", start: "2026-12-07", end: "2026-12-13", partial: false });
    expect(periodAt("month", "2026-12-14", "2026-12-14")).toMatchObject({ start: "2026-12-01", end: "2026-12-14", fullEnd: "2026-12-31", partial: true });
    expect(periodAt("quarter", "2026-12-14", "2026-12-14")).toMatchObject({ key: "2026-Q4", start: "2026-10-01", fullEnd: "2026-12-31" });
    expect(periodAt("month", "2028-02-10", "2028-03-01")).toMatchObject({ end: "2028-02-29" });
  });
  it("compares an unfinished period with the same number of days", () => {
    expect(previousPeriod(periodAt("month", "2026-12-14", "2026-12-14")!)).toMatchObject({ start: "2026-11-01", end: "2026-11-14", partial: true });
    expect(previousPeriod(periodAt("month", "2026-11-05", "2026-12-14")!)).toMatchObject({ key: "2026-10", end: "2026-10-31", partial: false });
    // 1–30 March against February: there are only 28 days to compare with
    expect(previousPeriod(periodAt("month", "2026-03-30", "2026-03-30")!)).toMatchObject({ end: "2026-02-28", partial: false });
    expect(previousPeriod(periodAt("quarter", "2026-01-31", "2026-04-02")!)).toMatchObject({ key: "2025-Q4" });
  });
  it("rejects malformed, future and unsupported periods", () => {
    for (const bad of ["2027-01", "2026-13", "W2026-02-30", "x", "2026-12-14", "2026", "../etc"]) expect(parsePeriod("monthly", bad, "2026-12-14")).toBeNull();
    expect(parsePeriod("monthly", "2026-11", "2026-12-14")).not.toBeNull();
    expect(parsePeriod("cash-flow", "2026", "2026-12-14")).toMatchObject({ grain: "year", partial: true });
  });
  it("defaults to the last complete period only when the records cover it", () => {
    expect(defaultPeriod("monthly", "2026-12-14", "2026-09-01").key).toBe("2026-11");
    expect(defaultPeriod("board", "2026-12-14", "2026-09-01").key).toBe("2026-Q4"); // Q3 is only covered for September
    expect(defaultPeriod("board", "2026-11-10", "2026-07-01").key).toBe("2026-Q3");
    expect(defaultPeriod("board", "2026-12-14", "2026-07-01").key).toBe("2026-Q4"); // Q3 ended more than 45 days ago
    expect(defaultPeriod("weekly", "2026-12-14", null).partial).toBe(true);
  });
  it("offers no period before the first record", () => {
    expect(periodOptions("monthly", "2026-12-14", "2026-09-01").map((p) => p.key)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09"]);
    expect(periodOptions("receivables", "2026-12-14", "2026-09-01").map((p) => p.key)).toEqual(["2026-12-14", "2026-11-30", "2026-10-31", "2026-09-30"]);
    for (const k of REPORT_KINDS) expect(periodOptions(k, "2026-12-14", null).length).toBeGreaterThan(0);
  });
});

describe("cash flow statement", () => {
  it("reconciles opening to closing cash from the records alone", () => {
    const w = ws({ transactions: [tx("2026-10-31", 500_00), tx("2026-11-02", 300_00), tx("2026-11-30", -120_00), tx("2026-12-01", 999_00)] });
    const s = cashStatement(w, "2026-11-01", "2026-11-30");
    expect(s).toMatchObject({ openingMinor: 1500_00, inflowMinor: 300_00, outflowMinor: 120_00, netMinor: 180_00, closingMinor: 1680_00, fxEffectMinor: 0, addedAccountsMinor: 0, offBalanceMinor: 0 });
  });
  it("shows an account added during the period and movements outside any balance on their own lines", () => {
    const w = ws({
      accounts: [...ws().accounts, { id: "b", name: "Yeni", kind: "bank", currency: "TRY", openingBalanceMinor: 400_00, openingBalanceDate: "2026-11-10" }],
      transactions: [tx("2026-11-05", 50_00, { accountId: "b" }), tx("2026-11-12", 70_00, { accountId: "b" }), tx("2026-11-15", -30_00, { accountId: null })],
    });
    const s = cashStatement(w, "2026-11-01", "2026-11-30");
    expect(s).toMatchObject({ openingMinor: 1000_00, netMinor: 90_00, addedAccountsMinor: 400_00, offBalanceMinor: 20_00, closingMinor: 1470_00, fxEffectMinor: 0 });
    expect(s.accounts.find((a) => a.id === "b")!.openingMinor).toBeNull();
  });
  it("separates the exchange rate effect of a foreign currency balance", () => {
    const rate = (rateDate: string, r: number) => ({ base: "USD" as const, quote: "TRY" as const, rate: r, rateDate, source: "TCMB", isSimulated: false });
    const w = ws({
      accounts: [{ id: "a", name: "USD", kind: "bank", currency: "USD", openingBalanceMinor: 100_00, openingBalanceDate: "2026-09-01" }],
      transactions: [tx("2026-11-10", 10_00, { currency: "USD" })], rates: [rate("2026-10-01", 40), rate("2026-11-10", 41), rate("2026-11-30", 42)],
    });
    const s = cashStatement(w, "2026-11-01", "2026-11-30");
    // 100 × 40 = 4,000 → +10 × 41 = 410 → closing 110 × 42 = 4,620; revaluation = 100 × 2 + 10 × 1
    expect(s).toMatchObject({ openingMinor: 4000_00, netMinor: 410_00, closingMinor: 4620_00, fxEffectMinor: 210_00, unconverted: 0 });
  });
  it("reports unknown cash as null, never as zero", () => {
    const s = cashStatement(ws({ accounts: [], transactions: [tx("2026-11-02", 300_00, { accountId: null })] }), "2026-11-01", "2026-11-30");
    expect(s).toMatchObject({ openingMinor: null, closingMinor: null, netMinor: 300_00, fxEffectMinor: 0 });
    const early = cashStatement(ws(), "2026-07-01", "2026-07-31");
    expect(early.closingMinor).toBeNull();
  });
  it("classifies categories by name in both languages", () => {
    expect(["Kredi", "loan repayment", "Temettü", "SERMAYE"].map(classifyCategory)).toEqual(Array(4).fill("financing"));
    expect(["Yatırım", "equipment", "Demirbaş"].map(classifyCategory)).toEqual(Array(3).fill("investing"));
    expect(["Virman", "internal_transfer", "Hesaplar arası"].map(classifyCategory)).toEqual(Array(3).fill("transfer"));
    expect(["rent", "kredi kartı", "credit card", "payroll", ""].map(classifyCategory)).toEqual(Array(5).fill("operating"));
  });
});

describe("reports agree with the rest of the app", () => {
  const demo = buildDemoWorkspace("2026-12-14");
  it("uses the same monthly totals, cash, receivables and aging as the dashboard", () => {
    const ctx = makeCtx(demo), k = computeKpis(ctx);
    for (const m of monthlyFlows(ctx, 6)) {
      const p = parsePeriod("monthly", m.month, demo.asOf)!;
      const s = cashStatement(demo, p.start, p.end);
      expect([s.inflowMinor, s.outflowMinor, s.netMinor]).toEqual([m.inflowMinor, m.outflowMinor, m.netMinor]);
      expect(spending(s).reduce((a, b) => a + b.amountMinor, 0)).toBe(m.outflowMinor);
    }
    const ar = receivables(demo, demo.asOf);
    expect([ar.totalMinor, ar.overdueMinor, ar.overdueCount]).toEqual([k.arOutstandingMinor, k.overdueArMinor, k.overdueArCount]);
    expect(ar.aging).toEqual(aging(makeCtx(demo), "receivable"));
    expect(cashStatement(demo, "2026-12-01", demo.asOf).closingMinor).toBe(k.cashMinor);
    const months = trend(demo, "month", 3, demo.asOf);
    expect(months.map((b) => b.inflowMinor)).toEqual(monthlyFlows(makeCtx(demo), 3).map((m) => m.inflowMinor));
  });
  it("chains periods: one month closes where the next one opens", () => {
    const oct = cashStatement(demo, "2026-10-01", "2026-10-31"), nov = cashStatement(demo, "2026-11-01", "2026-11-30");
    expect(nov.openingMinor).toBe(oct.closingMinor);
  });
  it("does not let later records leak into an earlier period", () => {
    const p = parsePeriod("receivables", "2026-10-31", demo.asOf)!;
    const cut: Workspace = { ...demo, transactions: demo.transactions.filter((t) => t.bookedOn <= p.end), invoices: demo.invoices.filter((i) => i.issueDate <= p.end), payments: demo.payments.filter((x) => x.paidOn <= p.end), rates: demo.rates.filter((r) => r.rateDate <= p.end) };
    const { ws: _a, ...full } = buildReport(demo, p), { ws: _b, ...early } = buildReport(cut, p);
    void _a; void _b;
    expect(full).toEqual(early);
  });
});

describe("incomplete data", () => {
  it("averages burn over covered months only and reports none when there are none", () => {
    const w = ws({ transactions: [tx("2026-11-05", -300_00)] });
    expect(burnRate(makeCtx(w))).toMatchObject({ netBurnMinor: 300_00, months: [{ month: "2026-11" }] });
    expect(computeKpis(makeCtx(ws({ transactions: [tx("2026-12-05", -300_00)] })))).toMatchObject({ burnMonths: 0, netBurnMinor: 0 });
    expect(computeKpis(makeCtx(ws())).burnMonths).toBe(0);
  });
  it("counts a month as complete on its last day only when that day is over", () => {
    const w = ws({ transactions: [tx("2026-10-05", -100_00), tx("2026-11-05", -400_00)] });
    const november = buildReport(w, parsePeriod("monthly", "2026-11", w.asOf)!);
    expect(november.kpis).toMatchObject({ burnMonths: 2, netBurnMinor: 250_00 });
    // the last day itself is still running: only October is complete
    expect(computeKpis(makeCtx({ ...w, asOf: "2026-11-30" }))).toMatchObject({ burnMonths: 1, netBurnMinor: 100_00 });
    expect(buildReport({ ...w, asOf: "2026-11-30" }, parsePeriod("monthly", "2026-11", "2026-11-30")!).kpis.burnMonths).toBe(1);
  });
  it("shows a spending jump in the report of the month it happened in", () => {
    const demo = buildDemoWorkspace("2026-12-14");
    const r = buildReport(demo, parsePeriod("monthly", "2026-11", demo.asOf)!);
    expect(r.risks.find((x) => x.ruleKey === "expense_anomaly")?.titleParams).toMatchObject({ category: "infrastructure" });
  });
  it("offers a comparison only when the records cover the earlier period", () => {
    const w = ws({ transactions: [tx("2026-10-15", 100_00), tx("2026-11-15", 100_00)] });
    expect(buildReport(w, parsePeriod("monthly", "2026-11", w.asOf)!).previous).toBeNull();
    expect(buildReport(w, parsePeriod("monthly", "2026-12", w.asOf)!).previous).not.toBeNull();
  });
  it("leaves invoices without a rate out of the totals and counts them", () => {
    const ar = receivables(ws({ invoices: [inv({}), inv({ currency: "EUR" }), inv({ status: "void", voidedAt: "x", voidReason: "y" })] }), "2026-12-14");
    expect(ar).toMatchObject({ totalMinor: 100_00, withoutRate: 1, count: 2 });
    expect(ar.byCurrency.find((c) => c.currency === "EUR")).toEqual({ currency: "EUR", amountMinor: 100_00, baseMinor: null });
  });
  it("needs 90 days of invoices before it states a collection period", () => {
    expect(receivables(ws({ invoices: [inv({})] }), "2026-12-14").dsoDays).toBeNull();
    expect(receivables(ws({ invoices: [inv({}), inv({ issueDate: "2026-08-01", dueDate: "2026-08-31", status: "paid", totalMinor: 1 })], payments: [] }), "2026-12-14").dsoDays).toBe(90);
  });
  it("notes stale, uncategorized and unlinked movements", () => {
    const w = ws({ transactions: [tx("2026-11-02", 100, { category: "uncategorized" }), tx("2026-11-03", 100, { accountId: null })] });
    expect(coverage(w, parsePeriod("monthly", "2026-11", w.asOf)!)).toMatchObject({ staleDays: 27, uncategorized: 1, offBalance: 1, startsBeforeRecords: true, foreignCurrencies: [] });
  });
  it("knows a balance from the end of the day before its opening date", () => {
    expect(snapshot(ws(), "2026-08-31").accounts).toHaveLength(1);
    expect(snapshot(ws(), "2026-08-30").accounts).toHaveLength(0);
    expect(cashPosition(makeCtx(snapshot(ws(), "2026-08-31")))).toBe(1000_00);
  });
});
