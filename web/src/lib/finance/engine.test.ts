import { describe, expect, it } from "vitest";
import { addDays, addMonths, diffDays, weekStart, isValidISODate } from "./dates";
import { FxTable } from "./fx";
import { agingBucket, computeKpis, customerPaymentBehavior, detectRecurring, makeCtx, runwayMonths } from "./engine";
import { project, BASELINE, explainScenario } from "./twin";
import { buildDemoWorkspace } from "../data/demo";
import { detectRisks } from "../risk/engine";
import type { Currency, ExchangeRate, Invoice, Transaction, Workspace } from "./types";

const rate = (base: Currency, quote: Currency, r: number, d: string): ExchangeRate => ({ base, quote, rate: r, rateDate: d, source: "test", isSimulated: false });

function ws(partial: Partial<Workspace>): Workspace {
  return {
    organization: { id: "o", name: "Test", baseCurrency: "USD", isDemo: false },
    asOf: "2026-06-30", accounts: [], transactions: [], customers: [], suppliers: [], invoices: [], payments: [], rates: [],
    ...partial,
  };
}

describe("dates", () => {
  it("handles month ends and weeks", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(weekStart("2026-12-09")).toBe("2026-12-07"); // Wednesday → Monday
    expect(diffDays("2026-03-01", "2026-02-01")).toBe(28);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(isValidISODate("2026-02-30")).toBe(false);
  });
});

describe("fx", () => {
  const fx = new FxTable([rate("EUR", "USD", 1.1, "2026-01-01"), rate("EUR", "USD", 1.2, "2026-02-01"), rate("USD", "TRY", 40, "2026-01-01")]);
  it("uses the rate dated on or before the transaction, never a later one", () => {
    expect(fx.convert(10000, "EUR", "USD", "2026-01-15")).toMatchObject({ ok: true, amountMinor: 11000, rateDate: "2026-01-01" });
    expect(fx.convert(10000, "EUR", "USD", "2026-02-01")).toMatchObject({ ok: true, amountMinor: 12000 });
  });
  it("marks conversion unavailable before the first rate", () => {
    expect(fx.convert(10000, "EUR", "USD", "2025-12-31")).toEqual({ ok: false, reason: "rate_unavailable" });
  });
  it("inverts and crosses via USD", () => {
    expect(fx.convert(11000, "USD", "EUR", "2026-01-10")).toMatchObject({ ok: true, amountMinor: 10000 });
    expect(fx.convert(10000, "EUR", "TRY", "2026-01-10")).toMatchObject({ ok: true, amountMinor: 440000 });
  });
});

describe("engine", () => {
  const base = ws({
    accounts: [{ id: "a", name: "A", kind: "bank", currency: "USD", openingBalanceMinor: 100_000_00, openingBalanceDate: "2026-01-01" }],
    customers: [{ id: "c", name: "C", country: "US", defaultCurrency: "USD", paymentTermsDays: 30 }],
    invoices: [
      { id: "i1", kind: "receivable", number: "1", customerId: "c", supplierId: null, issueDate: "2026-01-01", dueDate: "2026-01-31", currency: "USD", subtotalMinor: 1000_00, taxMinor: 0, totalMinor: 1000_00, status: "paid" },
      { id: "i2", kind: "receivable", number: "2", customerId: "c", supplierId: null, issueDate: "2026-05-01", dueDate: "2026-05-31", currency: "USD", subtotalMinor: 500_00, taxMinor: 0, totalMinor: 500_00, status: "open" },
    ],
    payments: [{ id: "p1", invoiceId: "i1", paidOn: "2026-02-10", amountMinor: 1000_00, currency: "USD" }],
    transactions: [
      { id: "t1", accountId: "a", bookedOn: "2026-02-10", direction: "inflow", amountMinor: 1000_00, currency: "USD", category: "revenue", counterparty: "C", description: null, customerId: "c", source: "manual" },
      ...[3, 4, 5].map((m): Transaction => ({ id: `out${m}`, accountId: "a", bookedOn: `2026-0${m}-15`, direction: "outflow", amountMinor: 10_000_00, currency: "USD", category: "payroll", counterparty: "Payroll", description: null, source: "manual" })),
    ],
  });

  it("computes cash, AR, overdue and burn from records", () => {
    const k = computeKpis(makeCtx(base));
    expect(k.cashMinor).toBe(100_000_00 + 1000_00 - 30_000_00);
    expect(k.arOutstandingMinor).toBe(500_00);
    expect(k.overdueArCount).toBe(1); // due 05-31, asOf 06-30
    expect(k.netBurnMinor).toBe(10_000_00); // Mar–May each -10k
    expect(k.runwayMonths).toBe(7.1);
  });

  it("measures customer payment delay from actual payments", () => {
    const b = customerPaymentBehavior(makeCtx(base), "c");
    expect(b.avgDelayDays).toBe(10);
    expect(b.lateShare).toBe(1);
  });

  it("buckets aging and runway edge cases", () => {
    expect(agingBucket(0)).toBe("current");
    expect(agingBucket(45)).toBe("31-60");
    expect(agingBucket(120)).toBe("90+");
    expect(runwayMonths(1000, 0)).toBeNull();
  });

  it("detects monthly recurring payments", () => {
    const r = detectRecurring(base.transactions);
    expect(r).toHaveLength(1);
    expect(r[0].counterparty).toBe("Payroll");
    expect(r[0].intervalDays).toBe(31);
  });

  it("handles an empty workspace without throwing", () => {
    const empty = ws({});
    expect(computeKpis(makeCtx(empty)).cashMinor).toBe(0);
    expect(project(empty).weeks).toHaveLength(13);
    expect(detectRisks(empty)).toEqual([]);
  });

  it("does not report a settled invoice as missing a rate", () => {
    const ctx = makeCtx({ organization: { id: "o", name: "T", baseCurrency: "TRY", isDemo: false }, asOf: "2026-06-30", accounts: [], transactions: [], customers: [], suppliers: [], payments: [{ id: "p", invoiceId: "i", paidOn: "2026-06-01", amountMinor: 100, currency: "USD" }], rates: [], invoices: [{ id: "i", kind: "receivable", number: "1", customerId: "c", supplierId: null, issueDate: "2026-05-01", dueDate: "2026-06-01", currency: "USD", subtotalMinor: 100, taxMinor: 0, totalMinor: 100, status: "paid" }] });
    expect(computeKpis(ctx).unconvertedRecords).toBe(0);
  });
  it("counts records without a dated FX rate instead of guessing", () => {
    const w = ws({ ...base, transactions: [{ ...base.transactions[0], id: "eur", currency: "EUR" }] });
    const k = computeKpis(makeCtx(w));
    expect(k.unconvertedRecords).toBeGreaterThan(0);
  });
});

describe("digital twin", () => {
  const demo = buildDemoWorkspace("2026-12-09");
  it("baseline is deterministic and balances", () => {
    const a = project(demo), b = project(demo);
    expect(a).toEqual(b);
    let bal = a.openingBalance;
    for (const w of a.weeks) { bal += w.inflow - w.outflow; expect(w.closingBalance).toBe(bal); }
  });
  it("pessimistic assumptions never improve the ending balance", () => {
    const base = project(demo).endingBalance;
    expect(project(demo, { ...BASELINE, revenueChangePct: -15 }).endingBalance).toBeLessThan(base);
    expect(project(demo, { ...BASELINE, expenseChangePct: 12 }).endingBalance).toBeLessThan(base);
    expect(project(demo, { ...BASELINE, customerDelayDays: 20 }).endingBalance).toBeLessThanOrEqual(base);
  });
  it("stops projecting a monthly payment that has ended", () => {
    const pay = (d: string): Transaction => ({ id: d, accountId: "a", bookedOn: d, direction: "outflow", amountMinor: 100000, currency: "TRY", category: "software", counterparty: "Old Tool", description: null, source: "import" });
    const ws = (asOf: string) => ({ organization: { id: "o", name: "T", baseCurrency: "TRY" as const, isDemo: false }, asOf, accounts: [{ id: "a", name: "A", kind: "bank" as const, currency: "TRY" as const, openingBalanceMinor: 1000000, openingBalanceDate: "2026-01-01" }], transactions: ["2026-05-01", "2026-06-01", "2026-07-01", "2026-08-01"].map(pay), customers: [], suppliers: [], invoices: [], payments: [], rates: [] }) as Workspace;
    const out = (asOf: string) => project(ws(asOf)).weeks.reduce((s, w) => s + w.outflow, 0);
    expect(out("2026-08-10")).toBe(300000);
    expect(out("2026-09-10")).toBeGreaterThan(0); // one payment late: still expected
    expect(out("2026-10-20")).toBe(0);
  });
  it("an exchange-rate change also moves foreign balances held today", () => {
    const ws = { organization: { id: "o", name: "T", baseCurrency: "TRY", isDemo: false }, asOf: "2026-06-30", accounts: [{ id: "a", name: "USD", kind: "bank", currency: "USD", openingBalanceMinor: 100000, openingBalanceDate: "2026-06-30" }], transactions: [], customers: [], suppliers: [], invoices: [], payments: [], rates: [{ base: "USD", quote: "TRY", rate: 40, rateDate: "2026-06-30", source: "t", isSimulated: false }] } as unknown as Workspace;
    expect(project(ws, { ...BASELINE, fxShockPct: 10 }).endingBalance).toBe(4400000);
    expect(project(ws).endingBalance).toBe(4000000);
  });
  it("extra delay also postpones invoices that are already late", () => {
    const w1 = (x: Partial<typeof BASELINE>) => project(demo, { ...BASELINE, ...x }).weeks[0];
    expect(w1({ customerDelayDays: 30 }).scheduledAR).toBeLessThan(w1({}).scheduledAR);
    expect(w1({ customerDelayDays: 30 }).scheduledAR).toBe(0);
  });
  it("the explanation of a scenario adds up to its whole difference", () => {
    const a = { ...BASELINE, revenueChangePct: -15, expenseChangePct: 10, customerDelayDays: 20, fxShockPct: 8, newHires: 2, monthlyCostPerHireMinor: 500000, financingMinor: 10000000 };
    const parts = explainScenario(demo, a);
    expect(parts.reduce((s, x) => s + x.deltaMinor, 0)).toBe(project(demo, a).endingBalance - project(demo).endingBalance);
    expect(parts.find((x) => x.driver === "financing")?.deltaMinor).toBe(10000000);
    expect(explainScenario(demo, BASELINE)).toEqual([]);
  });
  it("hiring cost is applied exactly", () => {
    const base = project(demo).endingBalance;
    const hired = project(demo, { ...BASELINE, newHires: 1, monthlyCostPerHireMinor: 52_000_00, hireStartWeek: 1 }).endingBalance;
    expect(base - hired).toBe(13 * 12_000_00);
  });
});

describe("expense anomaly with short history", () => {
  const tx = (d: string, amt: number): Transaction => ({ id: d, accountId: null, bookedOn: d, direction: "outflow", amountMinor: amt, currency: "USD", category: "infrastructure", counterparty: "Host", description: null, source: "import" });
  it("treats months before the first record as unknown, not zero", () => {
    const w = ws({ asOf: "2026-12-09", transactions: [tx("2026-09-12", 18_500_00), tx("2026-10-12", 19_200_00), tx("2026-11-12", 41_000_00)] });
    const r = detectRisks(w).find((x) => x.ruleKey === "expense_anomaly");
    expect(r?.titleParams.pct).toBe(118); // 41,000 vs avg 18,850 — not 553% vs a zero-padded average
  });
  it("does not flag anomalies with fewer than 2 covered months", () => {
    const w = ws({ asOf: "2026-12-09", transactions: [tx("2026-10-12", 1_000_00), tx("2026-11-12", 9_000_00)] });
    expect(detectRisks(w).some((x) => x.ruleKey === "expense_anomaly")).toBe(false);
  });
});

describe("supplier dependency and revenue volatility", () => {
  const inv = (id: string, sup: string, total: number): Invoice => ({ id, kind: "payable", number: id, customerId: null, supplierId: sup, issueDate: "2026-10-01", dueDate: "2026-10-31", currency: "USD", subtotalMinor: total, taxMinor: 0, totalMinor: total, status: "paid" });
  const sup = (id: string) => ({ id, name: id, country: null, defaultCurrency: null, paymentTermsDays: 30 });
  it("flags a supplier with ≥ 40% of payable invoices", () => {
    const w = ws({ asOf: "2026-12-09", suppliers: [sup("A"), sup("B")], invoices: [inv("1", "A", 700), inv("2", "A", 100), inv("3", "B", 200)] });
    const r = detectRisks(w).find((x) => x.ruleKey === "supplier_dependency");
    expect(r?.titleParams).toMatchObject({ supplier: "A", pct: 80 });
    expect(r?.severity).toBe("high");
  });
  it("needs at least 3 payable invoices", () => {
    const w = ws({ asOf: "2026-12-09", suppliers: [sup("A")], invoices: [inv("1", "A", 700), inv("2", "A", 100)] });
    expect(detectRisks(w).some((x) => x.ruleKey === "supplier_dependency")).toBe(false);
  });
  const rev = (d: string, amt: number): Transaction => ({ id: d, accountId: null, bookedOn: d, direction: "inflow", amountMinor: amt, currency: "USD", category: "revenue", counterparty: "C", description: null, source: "import" });
  it("flags volatile monthly inflows only with ≥ 4 covered months", () => {
    const volatile = [rev("2026-06-10", 100_00), rev("2026-07-10", 900_00), rev("2026-08-10", 100_00), rev("2026-09-10", 900_00), rev("2026-10-10", 100_00), rev("2026-11-10", 900_00)];
    expect(detectRisks(ws({ asOf: "2026-12-09", transactions: volatile })).find((x) => x.ruleKey === "revenue_volatility")?.titleParams).toMatchObject({ months: 6, cv: 80 });
    expect(detectRisks(ws({ asOf: "2026-12-09", transactions: volatile.slice(3) })).some((x) => x.ruleKey === "revenue_volatility")).toBe(false);
    const steady = ["06", "07", "08", "09", "10", "11"].map((m) => rev(`2026-${m}-10`, 500_00));
    expect(detectRisks(ws({ asOf: "2026-12-09", transactions: steady })).some((x) => x.ruleKey === "revenue_volatility")).toBe(false);
  });
});

describe("risk engine on demo", () => {
  it("finds the seeded late payer with traceable evidence", () => {
    const risks = detectRisks(buildDemoWorkspace("2026-12-09"));
    const polaris = risks.find((r) => r.ruleKey === "late_payment" && String(r.titleParams.customer).startsWith("Polaris"));
    expect(polaris).toBeDefined();
    expect(polaris!.evidence.length).toBeGreaterThan(0);
    for (const r of risks) expect(r.evidence.length).toBeGreaterThan(0);
  });
});
