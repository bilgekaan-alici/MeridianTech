import { describe, expect, it } from "vitest";
import { addDays } from "../finance/dates";
import { makeCtx } from "../finance/engine";
import type { Invoice, InvoiceDispute, Payment, Workspace } from "../finance/types";
import { invoiceStates, medianDelay, paymentStatus } from "./payment-status";
import { customerProfile } from "./profile";

const D = "2026-06-30";
const inv = (id: string, due: string, o: Partial<Invoice> = {}): Invoice => ({ id, kind: "receivable", number: id, customerId: "a", supplierId: null, issueDate: addDays(due, -30), dueDate: due, currency: "TRY", subtotalMinor: 1000, taxMinor: 0, totalMinor: 1000, status: "open", ...o });
const pay = (invoiceId: string, paidOn: string, amountMinor = 1000): Payment => ({ id: `${invoiceId}-${paidOn}`, invoiceId, paidOn, amountMinor, currency: "TRY" });
const make = (invoices: Invoice[], payments: Payment[] = [], o: { bank?: string | null; disputes?: string[] } = {}) => {
  const bank = o.bank === undefined ? D : o.bank;
  return makeCtx({
    organization: { id: "o", name: "O", baseCurrency: "TRY", isDemo: false }, asOf: D, accounts: [], suppliers: [], rates: [], invoices, payments,
    customers: [{ id: "a", name: "A", country: null, defaultCurrency: null, paymentTermsDays: 30 }],
    transactions: bank ? [{ id: "t", accountId: null, bookedOn: bank, direction: "outflow", amountMinor: 1, currency: "TRY", category: "x", counterparty: null, description: null, source: "import" }] : [],
    collections: { promises: [], contacts: [], tasks: [], disputes: (o.disputes ?? []).map((invoiceId): InvoiceDispute => ({ id: invoiceId, customerId: "a", invoiceId, reason: "price", amountMinor: null, note: null, outcome: null, openedAt: "2026-06-01T00:00:00Z", closedAt: null })) },
  } satisfies Workspace);
};
const states = (ctx: ReturnType<typeof make>) => Object.fromEntries(invoiceStates(ctx, "a").map((r) => [r.invoiceId, [r.state, r.days]]));
const score = (ctx: ReturnType<typeof make>) => customerProfile(ctx, "a", []);

describe("each invoice is in one state", () => {
  it("separates paid late, overdue, partly paid, not due, disputed and unknown", () => {
    const ctx = make([inv("paid", "2026-05-01"), inv("late", "2026-06-10"), inv("part", "2026-06-20"), inv("soon", "2026-07-10"), inv("disp", "2026-05-20"), inv("marked", "2026-05-20", { status: "paid" }), inv("gone", "2026-05-20", { status: "void" })],
      [pay("paid", "2026-05-08"), pay("part", "2026-06-22", 400)], { disputes: ["disp"] });
    expect(states(ctx)).toEqual({ paid: ["settled", 7], late: ["overdue", 20], part: ["partial", 10], soon: ["not_due", -10], disp: ["disputed", null], marked: ["unverified", null] });
  });
  it("does not call an invoice unpaid when the bank data end before its due date", () => {
    expect(states(make([inv("i", "2026-06-10")], [], { bank: "2026-06-05" }))).toEqual({ i: ["unverified", null] });
    expect(states(make([inv("i", "2026-06-10")], [], { bank: null }))).toEqual({ i: ["unverified", null] });
    // known to be unpaid only up to the last bank line, not up to today
    expect(states(make([inv("i", "2026-06-10")], [], { bank: "2026-06-15" }))).toEqual({ i: ["overdue", 5] });
  });
});

describe("what may be said about a customer", () => {
  it("no payments and nothing due: nothing", () => {
    expect(paymentStatus(make([inv("i", "2026-07-10")]), "a")).toMatchObject({ observedDelayDays: null, delayAtLeastDays: null, typical: null, longestWaitDays: null, judged: 0 });
    expect(paymentStatus(make([]), "a")).toMatchObject({ observedDelayDays: null, judged: 0, typical: null });
  });
  it("only overdue invoices: certainly late, but no observed delay and no score", () => {
    const ctx = make([inv("a1", "2026-06-10"), inv("a2", "2026-06-01"), inv("a3", "2026-05-01"), inv("a4", "2026-04-01")]);
    expect(paymentStatus(ctx, "a")).toMatchObject({ observedDelayDays: null, delayAtLeastDays: null, typical: null, late: 4, judged: 4, longestWaitDays: 90 });
    expect(score(ctx)).toMatchObject({ score: null, avgDelayDays: null });
  });
  it("a partial payment is not a finished one", () => {
    expect(paymentStatus(make([inv("i", "2026-06-10")], [pay("i", "2026-06-09", 999)]), "a")).toMatchObject({ counts: { partial: 1, settled: 0 }, observedDelayDays: null, late: 1 });
  });
  it("two paid invoices are too few for an estimate or a score; three are enough", () => {
    const old = ["2026-03-01", "2026-04-01", "2026-05-01"], w = (n: number) => make(old.slice(0, n).map((d, i) => inv(`o${i}`, d)), old.slice(0, n).map((d, i) => pay(`o${i}`, addDays(d, 4))));
    expect([paymentStatus(w(2), "a").typical, score(w(2)).score]).toEqual([null, null]);
    expect([paymentStatus(w(3), "a").typical, score(w(3)).score]).toEqual([{ days: 4, moreThan: null, paid: 3, waiting: 0 }, 100 - 40 - 4]);
  });
  it("a customer who stopped paying does not keep the full score of the paid invoices", () => {
    const old = ["2026-01-01", "2026-02-01", "2026-03-01"], late = ["2026-04-01", "2026-05-01", "2026-06-01"], paid = old.map((d, i) => pay(`o${i}`, d));
    const good = make(old.map((d, i) => inv(`o${i}`, d)), paid), stopped = make([...old.map((d, i) => inv(`o${i}`, d)), ...late.map((d, i) => inv(`l${i}`, d))], paid);
    expect(score(good).score).toBe(100);
    // half of six invoices late: −20; mean delay so far (0+0+0+90+60+29)/6 = 29.8 → −30
    expect(score(stopped)).toMatchObject({ score: 50, onTimeShare: 0.5, avgDelayDays: 0 });
    expect(paymentStatus(stopped, "a")).toMatchObject({ observedDelayDays: 0, delayAtLeastDays: 29.8 });
  });
});

describe("median with unpaid invoices", () => {
  it("equals the plain median when everything is paid", () => expect(medianDelay([1, 3, 10], [])).toEqual({ days: 3, moreThan: null }));
  it("an invoice that waits longer than the others were paid pushes it later", () => {
    // days 2 and 5 paid out of 4: half are paid by day 5
    expect(medianDelay([2, 5], [30, 40])).toEqual({ days: 5, moreThan: null });
    // 1 of 4 paid: no half yet, so only a minimum can be given
    expect(medianDelay([2], [30, 40, 50])).toEqual({ days: null, moreThan: 50 });
  });
  it("an invoice not yet due neither helps nor harms", () => expect(medianDelay([4, 4, 4], [-20, -10])).toEqual({ days: 4, moreThan: null }));
});
