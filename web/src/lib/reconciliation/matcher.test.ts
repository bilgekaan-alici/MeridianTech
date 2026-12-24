import { describe, expect, it } from "vitest";
import { emptyHistory, exactSubset, hasReference, nameSimilarity, pairKey, reconcile, txReconStatus } from "./matcher";
import type { Invoice, Payment, Transaction, Workspace } from "../finance/types";

const inv = (id: string, number: string, total: number, o: Partial<Invoice> = {}): Invoice => ({
  id, kind: "receivable", number, customerId: "c1", supplierId: null, issueDate: "2026-05-01", dueDate: "2026-05-31",
  currency: "TRY", subtotalMinor: total, taxMinor: 0, totalMinor: total, status: "open", ...o,
});
const tx = (id: string, amount: number, o: Partial<Transaction> = {}): Transaction => ({
  id, accountId: "a", bookedOn: "2026-06-01", direction: "inflow", amountMinor: amount, currency: "TRY", category: "revenue",
  counterparty: "Atlas Lojistik A.Ş.", description: null, source: "import", ...o,
});
function ws(p: Partial<Workspace>): Workspace {
  return {
    organization: { id: "o", name: "T", baseCurrency: "TRY", isDemo: false }, asOf: "2026-06-30", accounts: [], transactions: [],
    customers: [{ id: "c1", name: "Atlas Lojistik A.Ş.", country: "TR", defaultCurrency: "TRY", paymentTermsDays: 30 }, { id: "c2", name: "Mavi Yazılım", country: "TR", defaultCurrency: "TRY", paymentTermsDays: 30 }],
    suppliers: [{ id: "s1", name: "Cloudstack Hosting", country: "US", defaultCurrency: "TRY", paymentTermsDays: 30 }],
    invoices: [], payments: [], rates: [], ...p,
  };
}

describe("text helpers", () => {
  it("matches names across Turkish characters and company suffixes", () => {
    expect(nameSimilarity("Atlas Lojistik A.Ş.", "EFT ATLAS LOJISTIK AS ODEME")).toBe(1);
    expect(nameSimilarity("Mavi Yazılım", "Atlas Lojistik")).toBe(0);
  });
  it("requires whole-token matches for numeric invoice numbers", () => {
    expect(hasReference("INV-2026-014", "Ödeme inv2026014 fatura")).toBe(true);
    expect(hasReference("10045", "Ref 10045 ödeme")).toBe(true);
    expect(hasReference("10045", "Ref 110045 ödeme")).toBe(false);
    expect(hasReference("12", "12")).toBe(false); // too short to be evidence
  });
  it("finds the smallest exact subset", () => {
    expect(exactSubset([500, 300, 200, 700], 1000)).toEqual([1, 3]);
    expect(exactSubset([500, 300], 900)).toBeNull();
  });
});

describe("reconcile", () => {
  it("proposes an exact match with reference and counterparty evidence", () => {
    const r = reconcile(ws({ invoices: [inv("i1", "FTR-2026-001", 100000)], transactions: [tx("t1", 100000, { description: "FTR-2026-001 ödemesi" })] }));
    expect(r.proposals).toHaveLength(1);
    expect(r.proposals[0]).toMatchObject({ transactionId: "t1", invoiceId: "i1", amountMinor: 100000, action: "create_payment" });
    expect(r.proposals[0].reasons.map((x) => x.code)).toEqual(expect.arrayContaining(["reference", "amount_exact", "counterparty"]));
    expect(r.proposals[0].score).toBeGreaterThanOrEqual(0.9);
  });

  it("handles partial payments across several transactions without over-allocating", () => {
    const r = reconcile(ws({
      invoices: [inv("i1", "FTR-2026-002", 100000)],
      transactions: [tx("t1", 40000, { description: "FTR-2026-002 kısmi" }), tx("t2", 60000, { bookedOn: "2026-06-10", description: "FTR-2026-002 kalan" })],
    }));
    expect(r.proposals.map((p) => [p.transactionId, p.amountMinor])).toEqual([["t1", 40000], ["t2", 60000]]);
  });

  it("splits one transaction over several invoices of the same customer when the sum is exact", () => {
    const r = reconcile(ws({
      invoices: [inv("i1", "A-1001", 30000), inv("i2", "A-1002", 50000, { dueDate: "2026-06-05" }), inv("i3", "A-1003", 45000)],
      transactions: [tx("t1", 80000)],
    }));
    expect(r.proposals).toHaveLength(2);
    expect(new Set(r.proposals.map((p) => p.invoiceId))).toEqual(new Set(["i1", "i2"]));
    expect(r.proposals.every((p) => p.groupKey === "t1:multi")).toBe(true);
  });

  it("links an existing recorded payment instead of creating a second one", () => {
    const payments: Payment[] = [{ id: "p1", invoiceId: "i1", paidOn: "2026-06-02", amountMinor: 100000, currency: "TRY", transactionId: null }];
    const r = reconcile(ws({ invoices: [inv("i1", "FTR-9", 100000, { status: "paid" })], payments, transactions: [tx("t1", 100000)] }));
    expect(r.proposals[0]).toMatchObject({ action: "link_payment", paymentId: "p1", amountMinor: 100000 });
  });

  it("never matches across currencies or directions, and leaves weak matches unmatched", () => {
    const r = reconcile(ws({
      invoices: [inv("i1", "FTR-2026-003", 100000, { currency: "EUR" }), inv("i2", "BILL-77", 100000, { kind: "payable", customerId: null, supplierId: "s1" })],
      transactions: [tx("t1", 100000, { description: "FTR-2026-003" }), tx("t2", 100000, { counterparty: "Unknown", bookedOn: "2026-06-03" })],
    }));
    expect(r.proposals).toHaveLength(0);
    expect(r.unmatched).toEqual(["t1", "t2"]);
  });

  it("respects rejected pairs and pending allocations", () => {
    const h = emptyHistory();
    h.rejectedPairs.add(pairKey("t1", "i1"));
    const r = reconcile(ws({ invoices: [inv("i1", "FTR-2026-004", 100000)], transactions: [tx("t1", 100000, { description: "FTR-2026-004" })] }), h);
    expect(r.proposals).toHaveLength(0);
  });

  it("flags a second payment of an invoice that is already paid through the bank", () => {
    const payments: Payment[] = [{ id: "p1", invoiceId: "i1", paidOn: "2026-06-01", amountMinor: 100000, currency: "TRY", transactionId: "t1" }];
    const r = reconcile(ws({
      invoices: [inv("i1", "FTR-2026-005", 100000, { status: "paid" })], payments,
      transactions: [tx("t1", 100000, { description: "FTR-2026-005" }), tx("t2", 100000, { bookedOn: "2026-06-04", description: "FTR-2026-005" })],
    }));
    expect(r.duplicates.map((d) => d.kind)).toEqual(expect.arrayContaining(["paid_invoice_again", "repeated_transaction"]));
    expect(r.proposals).toHaveLength(0);
  });

  it("reports transaction reconciliation status from linked payments", () => {
    const t = tx("t1", 100000);
    expect(txReconStatus(t, [])).toBe("unreconciled");
    expect(txReconStatus(t, [{ id: "p", invoiceId: "i", paidOn: "2026-06-01", amountMinor: 40000, currency: "TRY", transactionId: "t1" }])).toBe("partial");
  });
});

import { riskFingerprint } from "../risk/persist";
describe("riskFingerprint", () => {
  it("is stable across scans: subject kept, changing numbers ignored", () => {
    const a = riskFingerprint({ ruleKey: "late_payment", titleParams: { customer: "Atlas ", days: 40 } });
    const b = riskFingerprint({ ruleKey: "late_payment", titleParams: { days: 75, customer: "atlas" } });
    expect(a).toBe(b);
    expect(a).toBe("late_payment:customer=atlas");
    expect(riskFingerprint({ ruleKey: "cash_shortage", titleParams: { week: 3 } })).toBe("cash_shortage");
  });
});
