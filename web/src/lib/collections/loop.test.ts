/** The rules of the collections loop, on small invented companies. */
import { describe, expect, it } from "vitest";
import { addDays } from "../finance/dates";
import { compareForecasts, likelyInBank, promiseExpectations, projectWithPromises } from "../finance/expectations";
import { dsoEffect } from "../finance/dso";
import { makeCtx, openItems } from "../finance/engine";
import { scoreForecast } from "../finance/scorecard";
import { project } from "../finance/twin";
import type { CollectionsData, Currency, Invoice, InvoiceDispute, Payment, PaymentPromise, Transaction, Workspace } from "../finance/types";
import { buildDemoWorkspace } from "../data/demo";
import { detectRisks } from "../risk/engine";
import { methodText, riskText } from "../risk/text";
import { evidenceText } from "../evidence-text";
import { collectionDraft, prioritizeCollections, remindable } from "./priority";
import { customerProfile } from "./profile";
import { evaluatePromises, promiseRecord } from "./promises";
import { nextReminder, stageOf } from "./sequence";
import { reasonText } from "./text";
import { today } from "./today";

const D = "2026-06-30"; // a Tuesday
const inv = (id: string, total: number, due: string, o: Partial<Invoice> = {}): Invoice => ({ id, kind: "receivable", number: id.toUpperCase(), customerId: "a", supplierId: null, issueDate: addDays(due, -30), dueDate: due, currency: "TRY", subtotalMinor: total, taxMinor: 0, totalMinor: total, status: "open", ...o });
const pay = (invoiceId: string, amountMinor: number, paidOn: string, o: Partial<Payment> = {}): Payment => ({ id: `p-${invoiceId}-${paidOn}`, invoiceId, amountMinor, paidOn, currency: "TRY", ...o });
let n = 0;
const promise = (invoiceId: string, amountMinor: number, promisedOn: string, o: Partial<PaymentPromise> = {}): PaymentPromise => ({ id: `s${++n}`, customerId: "a", invoiceId, amountMinor, currency: "TRY", promisedOn, recordedOn: addDays(promisedOn, -10) < D ? addDays(promisedOn, -10) : D, paidBeforeMinor: 0, channel: "phone", note: null, responsibleId: null, replacesId: null, supersededAt: null, cancelledAt: null, cancelReason: null, checkedUnpaidOn: null, createdAt: `2026-01-01T00:00:${String(n).padStart(2, "0")}Z`, ...o });
const dispute = (invoiceId: string, o: Partial<InvoiceDispute> = {}): InvoiceDispute => ({ id: `d-${invoiceId}`, customerId: "a", invoiceId, reason: "price", amountMinor: null, note: null, outcome: null, openedAt: "2026-06-01T00:00:00Z", closedAt: null, ...o });
const bank = (bookedOn: string, amountMinor: number, o: Partial<Transaction> = {}): Transaction => ({ id: `t-${bookedOn}-${amountMinor}`, accountId: "k", bookedOn, direction: "inflow", amountMinor, currency: "TRY", category: "x", counterparty: "Başka Biri", description: null, source: "import", ...o });
const make = (invoices: Invoice[], payments: Payment[] = [], c: Partial<CollectionsData> = {}, o: Partial<Workspace> = {}): Workspace => ({
  organization: { id: "o", name: "Acme", baseCurrency: "TRY", isDemo: false }, asOf: D, accounts: [{ id: "k", name: "Bank", kind: "bank", currency: "TRY", openingBalanceMinor: 1_000_000, openingBalanceDate: "2026-01-01" }],
  transactions: [bank(D, 1)], customers: [{ id: "a", name: "Alfa Tekstil", country: null, defaultCurrency: null, paymentTermsDays: 30 }, { id: "b", name: "Beta Lojistik", country: null, defaultCurrency: null, paymentTermsDays: 30 }],
  suppliers: [], invoices, payments, rates: [], collections: { promises: [], contacts: [], disputes: [], tasks: [], ...c }, ...o,
});
const status = (w: Workspace) => evaluatePromises(w).map((v) => v.status);

describe("the result of a promise comes from payments", () => {
  const i = [inv("i1", 1000, "2026-06-01")];
  it("pending, kept, partly kept and missed", () => {
    expect(status(make(i, [], { promises: [promise("i1", 1000, "2026-07-05")] }))).toEqual(["pending"]);
    expect(status(make(i, [pay("i1", 1000, "2026-06-20")], { promises: [promise("i1", 1000, "2026-06-20")] }))).toEqual(["fulfilled"]);
    expect(evaluatePromises(make(i, [pay("i1", 400, "2026-06-29")], { promises: [promise("i1", 1000, "2026-07-05")] }))[0]).toMatchObject({ status: "partial", inForce: true, broken: false, appliedMinor: 400, remainingMinor: 600 });
    expect(evaluatePromises(make(i, [pay("i1", 400, "2026-06-19")], { promises: [promise("i1", 1000, "2026-06-20")] }))[0]).toMatchObject({ status: "partial", inForce: false, broken: true });
    expect(evaluatePromises(make(i, [], { promises: [promise("i1", 1000, "2026-06-20")] }))[0]).toMatchObject({ status: "missed", broken: true });
  });
  it("three days of grace, not four", () => {
    const at = (d: string) => status(make(i, [pay("i1", 1000, d)], { promises: [promise("i1", 1000, "2026-06-20")] }));
    expect([at("2026-06-23"), at("2026-06-24")]).toEqual([["fulfilled"], ["missed"]]);
  });
  it("without newer data the result is unknown, not missed; a person's check settles it", () => {
    const old = { transactions: [bank("2026-06-18", 1)] };
    expect(evaluatePromises(make(i, [], { promises: [promise("i1", 1000, "2026-06-20")] }, old))[0]).toMatchObject({ status: "awaiting_data", broken: false, inForce: false });
    expect(evaluatePromises(make(i, [], { promises: [promise("i1", 1000, "2026-06-20", { checkedUnpaidOn: "2026-06-24" })] }, old))[0]).toMatchObject({ status: "missed", broken: true });
  });
  it("money paid before the promise does not keep it, and a reversed payment reopens it", () => {
    expect(status(make(i, [pay("i1", 600, "2026-06-10")], { promises: [promise("i1", 400, "2026-06-20", { paidBeforeMinor: 600 })] }))).toEqual(["missed"]);
    const p = [promise("i1", 1000, "2026-06-20")];
    expect(status(make(i, [pay("i1", 1000, "2026-06-20")], { promises: p }))).toEqual(["fulfilled"]);
    expect(status(make(i, [], { promises: p }))).toEqual(["missed"]); // the loader leaves reversed payments out
  });
  it("one payment never keeps two instalments", () => {
    const two = [promise("i1", 500, "2026-06-10"), promise("i1", 500, "2026-06-20")];
    expect(status(make(i, [pay("i1", 500, "2026-06-10")], { promises: two }))).toEqual(["fulfilled", "missed"]);
    expect(status(make(i, [pay("i1", 1000, "2026-06-10")], { promises: two }))).toEqual(["fulfilled", "fulfilled"]);
    expect(status(make(i, [pay("i1", 500, "2026-06-20")], { promises: two }))).toEqual(["missed", "fulfilled"]);
  });
  it("cancelled and moved promises count neither as kept nor as broken", () => {
    const w = make(i, [], { promises: [promise("i1", 1000, "2026-06-10", { cancelledAt: "x" }), promise("i1", 1000, "2026-06-11", { supersededAt: "x" })] });
    expect(status(w)).toEqual(["cancelled", "rescheduled"]);
    expect(promiseRecord(evaluatePromises(w), "a")).toMatchObject({ kept: 0, broken: 0, finished: 0, keptShare: null });
  });
});

describe("the forecast", () => {
  const late = inv("i1", 100_000, "2026-06-01"), next = inv("i2", 50_000, "2026-07-20");
  it("the existing projection is unchanged by promises and disputes", () => {
    const plain = project(make([late, next])), withThem = project(make([late, next], [], { promises: [promise("i1", 100_000, "2026-07-15")], disputes: [dispute("i2")] }));
    expect(withThem).toEqual(plain);
    expect(plain.weeks[0].scheduledAR).toBe(100_000);
  });
  it("a promise moves the money to its week; without one, an overdue invoice is left out and shown as uncertain", () => {
    const none = projectWithPromises(make([late, next]));
    expect(none.weeks.reduce((s, w) => s + w.scheduledAR, 0)).toBe(50_000);
    expect(none.expectations.find((e) => e.invoiceId === "i1")).toMatchObject({ basis: "uncertain", why: "overdue", expectedOn: null });
    const p = projectWithPromises(make([late, next], [], { promises: [promise("i1", 100_000, "2026-07-15")] }));
    expect(p.weeks[2].scheduledAR).toBe(100_000); // week of 13 July
    expect(p.evidence).toContainEqual(expect.objectContaining({ table: "payment_promises", detail: "promised 2026-07-15" }));
    expect(evidenceText("promised 2026-07-15", "tr")).toContain("söz verilen tarih");
    expect(methodText(p.method, "tr")).toContain("v5");
  });
  it("every open amount is counted exactly once, whatever covers it", () => {
    const w = make([late, next, inv("i3", 70_000, "2026-05-01"), inv("i4", 30_000, "2026-06-10")], [pay("i1", 20_000, "2026-06-15")], {
      promises: [promise("i1", 30_000, "2026-07-10", { paidBeforeMinor: 20_000 }), promise("i1", 40_000, "2026-08-10", { paidBeforeMinor: 20_000 }), promise("i3", 70_000, "2026-06-10")], disputes: [dispute("i4", { amountMinor: 10_000 })] });
    const ctx = makeCtx(w);
    for (const opt of [{ delayDays: 0, promisePaidPct: 100 }, { delayDays: 14, promisePaidPct: 33 }, { delayDays: 14, promisePaidPct: 0 }]) {
      const e = promiseExpectations(ctx, opt);
      for (const o of openItems(ctx, "receivable")) expect(e.filter((x) => x.invoiceId === o.invoice.id).reduce((s, x) => s + x.amountMinor, 0), `${o.invoice.id} ${opt.promisePaidPct}`).toBe(o.outstandingMinor);
    }
  });
  it("money that is already in the bank but not matched is not expected again", () => {
    const w = make([next], [], {}, { transactions: [bank(D, 50_000, { counterparty: "Alfa Tekstil", description: "I2 odeme" })] });
    expect(likelyInBank(w).get("i2")).toBe(50_000);
    expect(promiseExpectations(makeCtx(w))).toEqual([expect.objectContaining({ invoiceId: "i2", amountMinor: 50_000, why: "maybe_in_bank", expectedOn: null })]);
  });
  it("compares five views that differ only in receivables", () => {
    const w = make([late, next], [], { promises: [promise("i1", 100_000, "2026-07-15")] }), r = compareForecasts(w, { delayDays: 14, partialPct: 50 });
    const by = Object.fromEntries(r.map((x) => [x.key, x]));
    expect(by.promises.expectedMinor).toBe(150_000);
    expect(by.delayed.projection.weeks.slice(4, 6).map((w) => w.scheduledAR)).toEqual([100_000, 50_000]); // a fortnight later: 29 July and 3 August
  });
  it("compares: partial keeps half, worst keeps none, nothing disappears", () => {
    const w = make([late, next], [], { promises: [promise("i1", 100_000, "2026-07-15")] });
    for (const r of compareForecasts(w, { delayDays: 14, partialPct: 50 })) expect(r.expectedMinor + r.uncertainMinor, r.key).toBe(150_000);
    const by = Object.fromEntries(compareForecasts(w, { delayDays: 14, partialPct: 50 }).map((x) => [x.key, x.expectedMinor]));
    expect(by).toMatchObject({ current: 150_000, promises: 150_000, delayed: 150_000, partial: 100_000, worst: 50_000 });
  });
  it("a customer who paid three promises late is expected late again; with two, the promise is taken as given", () => {
    const paid = ["2026-02-10", "2026-03-10", "2026-04-10"], old = paid.map((d, k) => inv(`o${k}`, 100, d, { status: "paid" })), pays = paid.map((d, k) => pay(`o${k}`, 100, addDays(d, 6)));
    const at = (k: number) => promiseExpectations(makeCtx(make([...old, late], pays, { promises: [...paid.slice(0, k).map((d, j) => promise(`o${j}`, 100, d)), promise("i1", 100_000, "2026-07-15")] }))).find((e) => e.invoiceId === "i1")!;
    expect(at(2)).toMatchObject({ expectedOn: "2026-07-15", support: "insufficient", history: 2 });
    expect(at(3)).toMatchObject({ expectedOn: "2026-07-21", support: "weak", history: 3 });
  });
  it("keeps each currency apart and converts at the dated rate", () => {
    const usd = inv("u", 1000, "2026-06-01", { currency: "USD" as Currency });
    const c = { promises: [promise("u", 1000, "2026-07-15", { currency: "USD" })] };
    const e = promiseExpectations(makeCtx(make([usd], [], c, { rates: [{ base: "USD", quote: "TRY", rate: 40, rateDate: "2026-06-29", source: "t", isSimulated: false }] })))[0];
    expect(e).toMatchObject({ amountMinor: 1000, currency: "USD", baseMinor: 40_000 });
    expect(promiseExpectations(makeCtx(make([usd], [], c)))[0]).toMatchObject({ amountMinor: 1000, baseMinor: null });
  });
});

describe("priority, reminders and risks follow the promise", () => {
  const i = [inv("i1", 100_000, "2026-06-10"), inv("i2", 300_000, "2026-06-15", { customerId: "b" })];
  const top = (c: Partial<CollectionsData>, o: Partial<Workspace> = {}) => prioritizeCollections(make(i, [], c, o)).find((x) => x.customerId === "a")!;
  it("a promise lowers the priority, breaking it raises it above the start", () => {
    const before = top({}), waiting = top({ promises: [promise("i1", 100_000, "2026-07-05")] }), broken = top({ promises: [promise("i1", 100_000, "2026-06-20")] });
    expect([before.action, waiting.action, broken.action]).toEqual(["second_reminder", "wait_promise", "new_promise"]);
    expect(waiting.score).toBeLessThan(before.score);
    expect(broken.score).toBe(before.score + 10);
    expect(reasonText(broken.reasons.find((r) => r.code === "broken_promise")!, "tr")).toContain("20 Haz 2026");
    expect(remindable(waiting)).toEqual([]);
  });
  it("old data asks for a look at the bank first; a dispute asks for a solution", () => {
    expect(top({ promises: [promise("i1", 100_000, "2026-06-20")] }, { transactions: [] }).action).toBe("check_bank");
    expect(top({ disputes: [dispute("i1")] }).action).toBe("solve_dispute");
  });
  it("the draft names only free invoices and the broken date", () => {
    const w = make([i[0], inv("i3", 5000, "2026-06-20")], [], { promises: [promise("i1", 100_000, "2026-07-05")] });
    const d = collectionDraft(prioritizeCollections(w)[0], "Acme", "tr", (m) => String(m), (x) => x);
    expect(d.invoiceIds).toEqual(["i3"]);
    expect(d.body).not.toContain("I1");
    const lost = collectionDraft(top({ promises: [promise("i1", 100_000, "2026-06-20")] }), "Acme", "en", (m) => String(m), (x) => x);
    expect(lost.body).toContain("2026-06-20");
    expect(lost.stage).toBe("late");
  });
  it("a broken promise is an explained risk with its records", () => {
    const r = detectRisks(make(i, [], { promises: [promise("i1", 100_000, "2026-06-20")] })).find((x) => x.ruleKey === "broken_promise")!;
    expect(r).toMatchObject({ impactMinor: -100_000, confidence: null });
    expect(r.evidence.map((e) => e.table)).toEqual(["payment_promises", "invoices"]);
    const t = riskText(r, "TRY", "tr");
    expect(`${t.title} ${t.explanation}`).toContain("sözünü tutmadı");
    expect(t.explanation).not.toContain("{");
    expect(methodText(r.method, "tr")).not.toBe(r.method);
    expect(detectRisks(make(i, [pay("i1", 100_000, "2026-06-29")], { promises: [promise("i1", 100_000, "2026-06-20")] })).some((x) => x.ruleKey === "broken_promise")).toBe(false); // paid late: closed
  });
  it("stages, and what stops the next reminder", () => {
    expect([-3, 0, 1, 14, 15].map(stageOf)).toEqual(["before_due", "due_day", "early", "early", "late"]);
    const c = { customerId: "a", stopped: false, free: [{ id: "i1", daysOverdue: 5 }], promised: 0, disputed: 0 }, mail = (status: string) => [{ customerId: "a", stage: "early" as const, status, invoiceIds: ["i1"] }];
    expect(nextReminder(c, [])).toEqual({ state: "ready", stage: "early" });
    expect(nextReminder(c, mail("accepted")).state).toBe("sent");
    expect(nextReminder(c, mail("failed")).state).toBe("ready");
    expect(nextReminder(c, mail("cancelled")).state).toBe("ready");
    expect(nextReminder(c, mail("draft")).state).toBe("draft");
    expect(nextReminder({ ...c, free: [{ id: "i1", daysOverdue: 20 }] }, mail("accepted"))).toEqual({ state: "ready", stage: "late" });
    expect(nextReminder({ ...c, free: [{ id: "i1", daysOverdue: 61 }] }, []).state).toBe("person");
    expect(nextReminder({ ...c, stopped: true }, []).state).toBe("stopped");
    expect(nextReminder({ ...c, free: [], promised: 1 }, []).state).toBe("promise");
  });
});

describe("customer figures", () => {
  const paid = (k: number, delay: number) => ({ i: inv(`o${k}`, 100, "2026-03-01", { status: "paid" }), p: pay(`o${k}`, 100, addDays("2026-03-01", delay)) });
  it("no rate or score from fewer than three paid invoices", () => {
    const xs = [paid(1, 5), paid(2, 0)], w = make([...xs.map((x) => x.i), inv("i1", 900, "2026-06-10")], xs.map((x) => x.p));
    expect(customerProfile(makeCtx(w), "a", [])).toMatchObject({ paidInvoices: 2, score: null, avgDelayDays: null, onTimeShare: null, avgDaysToPay: null, overdueCount: 1, overdueBaseMinor: 900, lastPaymentOn: "2026-03-06", concentration: 1 });
  });
  it("the score can be recalculated from its parts", () => {
    const xs = [paid(1, 10), paid(2, 0), paid(3, 20), paid(4, 2)], p = customerProfile(makeCtx(make(xs.map((x) => x.i), xs.map((x) => x.p))), "a", []);
    expect(p).toMatchObject({ avgDelayDays: 8, onTimeShare: 0.25, avgDaysToPay: 38, score: 62 });
    expect(100 - p.parts.reduce((s, x) => s + x.points, 0)).toBe(p.score);
  });
});

it("today: what changed and what waits for a person", () => {
  const w = make([inv("i1", 1000, "2026-06-29"), inv("i2", 500, "2026-06-01"), inv("i3", 700, "2026-06-01")], [pay("i2", 200, "2026-06-29")], {
    promises: [promise("i2", 500, "2026-06-26"), promise("i3", 700, D)], tasks: [{ id: "k", customerId: "a", assignedTo: null, followUpOn: "2026-06-28", note: null, status: "open", doneAt: null }] });
  const t = today(w);
  expect(t.changes.map((c) => c.kind).sort()).toEqual(["missed", "overdue", "paid"]);
  expect(t.missed.map((v) => v.invoice.id)).toEqual(["i2"]);
  expect(t.dueToday.map((v) => v.invoice.id)).toEqual(["i3"]);
  expect(t.tasks).toMatchObject([{ late: true }]);
  expect(t.promised7Minor).toBe(700);
});

it("scorecard: expected day against the real one, each payment once", () => {
  const w = make([inv("i1", 1000, "2026-05-01"), inv("i2", 500, "2026-05-01"), inv("i3", 300, "2026-05-01")], [pay("i1", 400, "2026-05-10"), pay("i1", 600, "2026-06-01"), pay("i3", 300, "2026-06-05")]);
  const e = (invoiceId: string, amountMinor: number, expectedOn: string | null) => ({ invoiceId, amountMinor, expectedOn, currency: "TRY" as const, basis: expectedOn ? "promise" as const : "uncertain" as const });
  const s = scoreForecast(w, "2026-05-05", [e("i1", 400, "2026-05-10"), e("i1", 600, "2026-05-20"), e("i2", 500, "2026-06-20"), e("i3", 300, null)]);
  expect(s.rows.map((r) => [r.invoiceId, r.result, r.daysOff])).toEqual([["i1", "on_time", 0], ["i1", "late", 12], ["i2", "unpaid", 10], ["i3", "came_anyway", null]]);
  expect(s).toMatchObject({ judged: 3, onTime: 1, avgDaysOff: 7.3 });
});

it("cash freed by faster payment comes from daily sales", () => {
  const w = make([inv("i0", 90_000, "2026-04-20", { issueDate: "2026-04-02", status: "paid" }), inv("i1", 90_000, "2026-07-30", { issueDate: "2026-06-20" })], [pay("i0", 90_000, "2026-04-20")]);
  expect(dsoEffect(w)).toEqual({ dsoDays: 45, salesPerDayMinor: 2000, steps: [{ days: 5, freedMinor: 10_000 }, { days: 10, freedMinor: 20_000 }, { days: 15, freedMinor: 30_000 }] });
  expect(dsoEffect(make([inv("i1", 1, "2026-07-30")]))).toBeNull();
});

it("a company without promises keeps its ranking", () => {
  const w = buildDemoWorkspace("2026-12-19");
  expect(prioritizeCollections(w).map((x) => [x.customerId, x.score])).toEqual(prioritizeCollections({ ...w, collections: { promises: [], contacts: [], disputes: [], tasks: [] } }).map((x) => [x.customerId, x.score]));
});
