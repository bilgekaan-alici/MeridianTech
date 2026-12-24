import { describe, expect, it } from "vitest";
import { collectionDraft, prioritizeCollections } from "./priority";
import type { Invoice, Payment, Workspace } from "../finance/types";

const inv = (id: string, cust: string, total: number, due: string, o: Partial<Invoice> = {}): Invoice => ({
  id, kind: "receivable", number: id.toUpperCase(), customerId: cust, supplierId: null, issueDate: "2026-03-01", dueDate: due,
  currency: "TRY", subtotalMinor: total, taxMinor: 0, totalMinor: total, status: "open", ...o,
});
function ws(invoices: Invoice[], payments: Payment[] = []): Workspace {
  return {
    organization: { id: "o", name: "Acme", baseCurrency: "TRY", isDemo: false }, asOf: "2026-06-30", accounts: [], transactions: [],
    customers: [{ id: "a", name: "Alfa", country: null, defaultCurrency: null, paymentTermsDays: 30 }, { id: "b", name: "Beta", country: null, defaultCurrency: null, paymentTermsDays: 30 }, { id: "c", name: "Gama", country: null, defaultCurrency: null, paymentTermsDays: 30 }],
    suppliers: [], invoices, payments, rates: [],
  };
}

describe("prioritizeCollections", () => {
  it("ranks long-overdue, large balances first and explains why", () => {
    const r = prioritizeCollections(ws([inv("i1", "a", 500000, "2026-03-15"), inv("i2", "b", 100000, "2026-06-20"), inv("i3", "c", 50000, "2026-09-01")]));
    expect(r.map((x) => x.customer)).toEqual(["Alfa", "Beta"]); // Gama: nothing overdue or due within 7 days
    expect(r[0]).toMatchObject({ priority: "high", action: "escalate", maxOverdueDays: 107 });
    expect(r[0].reasons.map((x) => x.code)).toEqual(expect.arrayContaining(["overdue", "share", "history_none"]));
    expect(r[1]).toMatchObject({ action: "reminder", maxOverdueDays: 10 });
  });

  it("uses the customer's own payment history only when it exists", () => {
    const paidLate = inv("p1", "b", 100000, "2026-01-31", { status: "paid" });
    const pays: Payment[] = [{ id: "x", invoiceId: "p1", paidOn: "2026-03-05", amountMinor: 100000, currency: "TRY" }];
    const r = prioritizeCollections(ws([paidLate, inv("i2", "b", 100000, "2026-06-20")], pays));
    expect(r[0].reasons.find((x) => x.code === "history_late")?.params).toMatchObject({ avg: 33, n: 1 });
  });

  it("adds cash impact only when the projection is negative", () => {
    const w = ws([inv("i1", "a", 300000, "2026-06-01")]);
    expect(prioritizeCollections(w, 100000)[0].reasons.some((x) => x.code === "cash_impact")).toBe(false);
    expect(prioritizeCollections(w, -400000)[0].reasons.some((x) => x.code === "cash_impact")).toBe(true);
  });

  it("drafts a reminder listing the real invoices (never sent automatically)", () => {
    const [item] = prioritizeCollections(ws([inv("i1", "a", 500000, "2026-06-10")]));
    const d = collectionDraft(item, "Acme", "tr", (m, c) => `${m / 100} ${c}`, (x) => x);
    expect(d.subject).toContain("Vadesi geçmiş");
    expect(d.body).toContain("I1 — 5000 TRY — vade 2026-06-10 (20 gün gecikmiş)");
  });
});
