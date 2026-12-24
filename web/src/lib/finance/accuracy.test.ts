import { describe, expect, it } from "vitest";
import { buildDemoWorkspace, withDemoCollections } from "../data/demo";
import { actualWeeks, latestPerWeek, measure, pairsOf, type ForecastRun } from "./accuracy";
import { pastTrial } from "./evaluate";
import { addDays } from "./dates";
import { monthlyOutcomes, useWeeks, workOutcomes } from "./outcomes";
import { readiness } from "./readiness";
import type { Transaction, Workspace } from "./types";

const MON = "2026-09-07"; // a Monday
const tx = (bookedOn: string, amountMinor: number, x: Partial<Transaction> = {}): Transaction => ({ id: `t-${bookedOn}-${amountMinor}`, accountId: "a", bookedOn, direction: amountMinor < 0 ? "outflow" : "inflow", amountMinor: Math.abs(amountMinor), currency: "TRY", counterparty: "", description: "", category: "revenue", ...x }) as Transaction;
const ws = (transactions: Transaction[], asOf: string, x: Partial<Workspace> = {}): Workspace => ({ organization: { id: "o", name: "O", baseCurrency: "TRY", isDemo: false }, asOf, accounts: [], transactions, customers: [], suppliers: [], invoices: [], payments: [], rates: [], ...x });
const run = (asOf: string, nets: number[], start: string, id = asOf): ForecastRun => ({ id, asOf, method: "m", weeks: nets.map((n, i) => ({ periodStart: addDays(start, i * 7), predictedNetMinor: n })) });
/** One line on the Sunday of each of the weeks from MON. */
const weekly = (nets: number[]) => nets.map((n, i) => tx(addDays(MON, i * 7 + 6), n));

describe("forecast errors, checked by hand", () => {
  it("mean absolute error, WAPE and bias", () => {
    const w = ws([tx(addDays(MON, -1), 5), ...weekly([100, -200, 300, 400, 100, 100, 100, 100])], addDays(MON, 60));
    const m = measure(pairsOf(w, [run(addDays(MON, -1), [150, -100, 300, 200, 100, 100, 100, 100], MON)]));
    // errors: +50, +100, 0, −200, 0… → absolute 350 of 1400 moved; mean −50 / 8
    expect(m).toEqual({ pairs: 8, weeks: 8, mae: 44, wape: 0.25, bias: -6 });
  });
  it("gives no figure below the minimum sample, however many overlapping forecasts there are", () => {
    const w = ws([tx(addDays(MON, -1), 5), ...weekly([1, 1, 1])], addDays(MON, 30)), r = run(addDays(MON, -1), [1, 1, 1], MON);
    expect(measure(pairsOf(w, [r, { ...r, id: "b" }, { ...r, id: "c" }, { ...r, id: "d" }]))).toEqual({ pairs: 12, weeks: 3, mae: null, wape: null, bias: null });
  });
  it("no division by zero when nothing moved", () => {
    const w = ws([tx(addDays(MON, -1), 5), tx(addDays(MON, 56), 5)], addDays(MON, 60));
    expect(measure(pairsOf(w, [run(addDays(MON, -1), Array(8).fill(10), MON)]))).toMatchObject({ weeks: 8, mae: 10, wape: null, bias: 10 });
  });
  it("leaves out the week in progress, weeks without bank records and lines without a rate", () => {
    const w = ws([tx(MON, 5), tx(addDays(MON, 8), 7), tx(addDays(MON, 13), 7, { currency: "USD" }), tx(addDays(MON, 20), 9)], addDays(MON, 40));
    expect([0, 7, 14, 21, 35].map((d) => actualWeeks(w)(addDays(MON, d)))).toEqual([5, null, 9, null, null]);
    // made on Wednesday: that week is partly over
    expect(pairsOf(w, [run(addDays(MON, 2), [1, 2, 3], MON)]).map((p) => [p.weekStart, p.ahead])).toEqual([[addDays(MON, 14), 2]]);
  });
  it("draws the newest forecast made before each week", () => {
    const w = ws([tx(addDays(MON, -1), 5), ...weekly([10, 20])], addDays(MON, 20));
    expect(latestPerWeek(pairsOf(w, [run(addDays(MON, -1), [1, 2], MON), run(addDays(MON, 6), [3], addDays(MON, 7))])).map((p) => p.predicted)).toEqual([1, 3]);
  });
});

describe("trial on the past", () => {
  it("uses nothing that happened after its date", () => {
    const demo = buildDemoWorkspace("2026-12-19"), trial = pastTrial(demo);
    expect(trial.length).toBeGreaterThanOrEqual(6);
    for (const r of trial) {
      const known = { ...demo, asOf: "2026-12-19", transactions: demo.transactions.filter((t) => t.bookedOn <= r.asOf), payments: demo.payments.filter((p) => p.paidOn <= r.asOf), invoices: demo.invoices.filter((i) => i.issueDate <= r.asOf) };
      expect(pastTrial(known).find((x) => x.asOf === r.asOf), r.asOf).toEqual(r);
      expect(r.weeks[0].periodStart > r.asOf).toBe(true);
    }
    expect(measure(pairsOf(demo, trial)).weeks).toBeGreaterThanOrEqual(8);
  });
  it("needs thirteen weeks of history", () => expect(pastTrial(ws(weekly([1, 2, 3]), addDays(MON, 40)))).toEqual([]));
});

describe("what a company still has to add", () => {
  const none = { members: 1, addresses: 0 };
  it("an empty company: nothing but the company itself, and no usable forecast", () => {
    const r = readiness(ws([], MON), none);
    expect(r.steps.filter((s) => s.done).map((s) => s.step)).toEqual(["company"]);
    expect(r.forecast).toEqual({ weeks: 0, basis: "none" });
    expect(r.issues).toEqual([]);
    expect(r.firstValue).toBe(false);
  });
  it("short history and doubtful records are named", () => {
    const r = readiness(ws(weekly([1, 2, 3, 4, 5]).map((t) => ({ ...t, category: "uncategorized" })), addDays(MON, 60)), none);
    expect(r.forecast.basis).toBe("short");
    expect(r.issues.map((i) => i.issue)).toEqual(["no_balance", "stale_bank", "uncategorized"]);
  });
  it("the demo company is ready", () => {
    const r = readiness(withDemoCollections(buildDemoWorkspace("2026-12-19")), { members: 2, addresses: 1 });
    expect([r.done, r.firstValue, r.forecast.basis]).toEqual([8, true, "enough"]);
  });
});

describe("outcomes over time", () => {
  it("only complete months with records; no average from fewer than three invoices", () => {
    const demo = buildDemoWorkspace("2026-12-19"), m = monthlyOutcomes(demo);
    expect(m.map((x) => x.month)).toEqual(["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    for (const x of m) expect(x.avgDelayDays === null).toBe(x.settled < 3);
    expect(monthlyOutcomes(ws([], MON))).toEqual([]);
    expect(workOutcomes(ws([], MON))).toEqual({ promises: { kept: 0, finished: 0 }, tasks: { due: 0, done: 0, inTime: 0 } });
  });
  it("a week counts only with a file, a step with a customer and opened results", () => {
    const contact = { id: "1", customerId: "c", invoiceId: null, channel: "phone" as const, outcome: "reached" as const, note: null, createdBy: null, createdAt: `${addDays(MON, 1)}T09:00:00Z` };
    const w = ws([], addDays(MON, 8), { collections: { promises: [], contacts: [contact], disputes: [], tasks: [] } });
    const u = useWeeks(w, { uploads: [MON, addDays(MON, 7)], opened: [addDays(MON, 3)] }, 2);
    expect(u.map((x) => [x.uploaded, x.decided, x.opened, x.complete])).toEqual([[true, true, true, true], [true, false, false, false]]);
  });
});
