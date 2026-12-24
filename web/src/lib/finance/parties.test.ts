import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { assumedParties, linkedByPayments } from "./parties";
import { project } from "./twin";
import type { Invoice, Party, Payment, Transaction, Workspace } from "./types";

const demo = buildDemoWorkspace("2026-12-22");
const party = (id: string, name: string): Party => ({ id, name, country: null, defaultCurrency: "TRY", paymentTermsDays: 30 });
const tx = (id: string, text: string, x: Partial<Transaction> = {}): Transaction => ({ ...demo.transactions[0], id, bookedOn: "2026-12-01", direction: "inflow", amountMinor: 100, currency: "TRY", counterparty: null, description: text, customerId: null, supplierId: null, ...x });
const ws = (x: Partial<Workspace>): Workspace => ({ ...demo, customers: [], suppliers: [], invoices: [], payments: [], transactions: [], ...x });

describe("whose bank line it is", () => {
  it("takes the customer of an approved match, and nobody when one line pays two customers", () => {
    const inv = (id: string, customerId: string) => ({ ...demo.invoices[0], id, kind: "receivable", customerId, supplierId: null }) as Invoice;
    const pay = (id: string, invoiceId: string, transactionId: string) => ({ ...demo.payments[0], id, invoiceId, transactionId }) as Payment;
    const w = ws({ invoices: [inv("i1", "a"), inv("i2", "a"), inv("i3", "b")], transactions: [tx("t1", "x"), tx("t2", "x"), tx("t3", "x")], payments: [pay("p1", "i1", "t1"), pay("p2", "i2", "t1"), pay("p3", "i1", "t2"), pay("p4", "i3", "t2")] });
    expect(linkedByPayments(w).map((t) => t.customerId)).toEqual(["a", null, null]);
  });
  it("assumes a party only from its full name, the longer one first, and never from one short word", () => {
    const customers = [party("a", "Ege Lojistik A.Ş."), party("b", "Ege Lojistik Depo Ltd. Şti."), party("c", "Ada"), party("d", "Kuzey Yapı"), party("e", "KUZEY YAPI Ltd")], suppliers = [party("s", "Bulut Barındırma Ltd")];
    const transactions = ["HAVALE EGE LOJİSTİK AŞ FATURA", "Ege Lojistik Depo", "Ege", "Ada", "Kuzey Yapı", "Bulut Barındırma"].map((x, i) => tx(`t${i}`, x));
    transactions.push(tx("out", "BULUT BARINDIRMA fatura", { direction: "outflow" }));
    expect(assumedParties(ws({ customers, suppliers, transactions })).map((t) => t.customerId ?? t.supplierId)).toEqual(["a", "b", null, null, null, null, "s"]);
  });
  it("gives the same forecast whether the bank lines were linked or only carry the names", () => {
    const bare: Workspace = { ...demo, transactions: demo.transactions.map((t) => ({ ...t, customerId: null, supplierId: null })) };
    expect(project(bare).weeks).toEqual(project(demo).weeks);
  });
  it("goes on paying suppliers after the open bills are paid", () => {
    const late = project(demo).weeks.at(-1)!, none = project({ ...demo, suppliers: [] }).weeks.at(-1)!;
    expect(late.otherOut).toBeGreaterThan(none.otherOut);
  });
});
