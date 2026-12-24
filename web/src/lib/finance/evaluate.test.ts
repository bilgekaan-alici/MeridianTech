import { describe, expect, it } from "vitest";
import { company, PATTERNS, type Pattern } from "../../../test/data/companies";
import { buildDemoWorkspace, withDemoCollections } from "../data/demo";
import { certainty, KINDS } from "./certainty";
import { addDays, weekStart } from "./dates";
import { cashPosition, makeCtx } from "./engine";
import { asKnown, evaluateMethods, METHODS, PROMOTION, trialDates, verdict, type MethodResult } from "./evaluate";
import { projectWithPromises } from "./expectations";
import { BASELINE, project } from "./twin";
import type { Workspace } from "./types";

const lira = (n: number | null) => (n === null ? "az veri" : Math.round(n / 100).toLocaleString("tr-TR")), pct = (n: number | null) => (n === null ? "az veri" : `%${Math.round(n * 100)}`);

describe("nothing from the future reaches a trial", () => {
  const d = "2026-08-30", at = (x: string) => `${x}T10:00:00Z`;
  it("later payments, voids, reversals, promises, moves and closed disputes are undone", () => {
    const w = company("söz verir ve tutmaz"), inv = w.invoices.find((i) => i.issueDate < "2026-07-01" && w.payments.some((p) => p.invoiceId === i.id && p.paidOn > d))!;
    const later = w.invoices.find((i) => i.issueDate > d)!, q = w.collections!.promises.find((p) => p.recordedOn < d)!, reversed = { ...w.payments[0], id: "r", paidOn: "2026-08-01", reversedAt: at("2026-10-01") };
    const ws: Workspace = { ...w, reversedPayments: [reversed, { ...reversed, id: "r2", reversedAt: at("2026-08-02") }], invoices: w.invoices.map((i) => (i.id === inv.id ? { ...i, status: "void", voidedAt: at("2026-10-05") } : i)),
      collections: { promises: [{ ...q, cancelledAt: at("2026-10-01"), checkedUnpaidOn: "2026-10-01" }, { ...q, id: "late", createdAt: at("2026-09-02") }], contacts: [], tasks: [],
        disputes: [{ id: "d", customerId: "c1", invoiceId: inv.id, reason: "price", amountMinor: null, note: null, outcome: "will_pay", openedAt: at("2026-08-01"), closedAt: at("2026-09-15") } as never] } };
    const k = asKnown(ws, d);
    expect(k.invoices.find((i) => i.id === inv.id)).toMatchObject({ status: "open" });
    expect(k.invoices.some((i) => i.id === later.id)).toBe(false);
    expect(k.payments.every((p) => p.paidOn <= d)).toBe(true);
    expect(k.payments.map((p) => p.id)).toContain("r"); // on that day it still counted
    expect(k.payments.map((p) => p.id)).not.toContain("r2");
    expect(k.collections!.promises).toEqual([expect.objectContaining({ id: q.id, cancelledAt: null, checkedUnpaidOn: null })]);
    expect(k.collections!.disputes).toEqual([expect.objectContaining({ closedAt: null, outcome: null })]);
  });
  it("a forecast of a past day is the same whatever happened afterwards", () => {
    const w = company("söz verir ve tutar"), days = trialDates(w), wild: Workspace = { ...w, transactions: [...w.transactions, { ...w.transactions[0], id: "x", bookedOn: addDays(days[0], 1), amountMinor: 9e9 }],
      payments: w.payments.map((p) => (p.paidOn > days[0] ? { ...p, amountMinor: 1 } : p)), collections: { ...w.collections!, promises: w.collections!.promises.filter((p) => p.recordedOn <= days[0]) } };
    for (const day of days) {
      expect(project(asKnown(wild, day)).weeks).toEqual(project(asKnown(w, day)).weeks);
      expect(projectWithPromises(asKnown(wild, day)).weeks).toEqual(projectWithPromises(asKnown(w, day)).weeks);
    }
  });
});

describe("the comparison of methods", () => {
  it("checked by hand: one weekly payment that never changes", () => {
    const asOf = "2026-12-21", start = addDays(weekStart(asOf), -7 * 40), tx = (i: number, minor: number) => ({ id: `t${i}`, accountId: "a", bookedOn: addDays(start, i * 7 + 6), direction: "outflow" as const, amountMinor: minor, currency: "TRY" as const, category: "other", counterparty: null, description: null, source: "manual" as const });
    const ws: Workspace = { ...company("zamanında öder", { weeks: 1 }), asOf, invoices: [], payments: [], customers: [], collections: undefined, accounts: [{ id: "a", name: "B", kind: "bank", currency: "TRY", openingBalanceMinor: 3_550, openingBalanceDate: start }], transactions: Array.from({ length: 40 }, (_, i) => tx(i, 100)) };
    const r = evaluateMethods(ws).results.find((x) => x.method === "naive")!;
    expect(r.all).toMatchObject({ mae: 0, wape: 0, bias: 0 });
    // 3.550 lasts 35 weeks: weeks 36 to 40 end below zero, and the mean foresees each of them every time
    expect(r.shortfall.happened).toBeGreaterThan(0);
    expect(r.shortfall).toMatchObject({ foreseen: r.shortfall.happened, falseAlarms: 0, recall: 1 });
  });
  it("every method is judged on the same weeks, and too little history gives no figure", () => {
    const e = evaluateMethods(company("geç öder ama öder"));
    expect(new Set(e.results.map((r) => `${r.all.pairs}/${r.all.weeks}`)).size).toBe(1);
    expect(e.results.map((r) => r.method)).toEqual([...METHODS]);
    const short = evaluateMethods(company("geç öder ama öder", { weeks: 19 }));
    expect(short).toMatchObject({ enough: false, verdict: { promote: false } });
    for (const r of short.results) expect(r.all.mae).toBeNull();
    expect(evaluateMethods({ ...company("zamanında öder"), transactions: [] })).toMatchObject({ dates: [], weeks: 0, enough: false });
  });
  it("a shortfall that never happened has no detection rate", () => {
    const e = evaluateMethods(company("zamanında öder", { opening: 9_000_000_000 }));
    for (const r of e.results) { expect(r.shortfall.happened).toBe(0); expect(r.shortfall.recall).toBeNull(); }
  });
  it("invented records never promote a method", () => {
    const v = evaluateMethods(withDemoCollections(buildDemoWorkspace("2026-12-19"))).verdict;
    expect(v.promote).toBe(false);
    expect(v.why).toContain("invented_records");
  });
  it("v5 is proposed only when every condition holds", () => {
    const acc = (mae: number, bias = 0) => ({ pairs: 100, weeks: 30, mae, wape: 0.2, bias }), row = (method: MethodResult["method"], mae: number, x: Partial<MethodResult> = {}): MethodResult => ({ method, name: method, all: acc(mae), near: acc(mae), middle: acc(mae), far: acc(mae), byData: { fuller: acc(mae), thinner: acc(mae) }, shortfall: { happened: 4, foreseen: 3, falseAlarms: 1, compared: 100, recall: 0.75 }, ...x });
    const others = [row("v4", 100), row("naive", 120)];
    expect(verdict([...others, row("v5", 90)], PROMOTION.weeks, PROMOTION.promises, false)).toEqual({ promote: true, why: [] });
    expect(verdict([...others, row("v5", 91)], 30, 10, false).why).toEqual(["not_clearly_better"]);
    expect(verdict([...others, row("v5", 90)], 25, 9, false).why).toEqual(["few_weeks", "few_promises"]);
    expect(verdict([...others, row("v5", 90, { near: acc(101), all: acc(90, 5), shortfall: { happened: 4, foreseen: 2, falseAlarms: 0, compared: 100, recall: 0.5 } })], 30, 10, false).why).toEqual(["worse_near", "more_optimistic", "misses_shortfalls"]);
  });
  it("the invented companies, printed with SHOW_EVAL=1", () => {
    const rows: Record<string, string>[] = [];
    // The last one is the same company with so little money in the bank that about half of the last 20 weeks end below zero.
    const ends = (w: Workspace) => Array.from({ length: 20 }, (_, i) => cashPosition(makeCtx(w), addDays(weekStart(w.asOf), -1 - 7 * i))).sort((a, b) => a - b), tight = -ends(company("bir kısmı ödemeyi bırakır", { opening: 0 }))[10];
    for (const [name, opening] of [...(Object.keys(PATTERNS) as Pattern[]).map((n) => [n, undefined] as const), ["bir kısmı ödemeyi bırakır", tight] as const]) {
      const e = evaluateMethods(company(name, { opening }), { count: 12 });
      expect(e.enough).toBe(true);
      for (const r of e.results) rows.push({ şirket: `${name}${opening !== undefined ? ", az nakit" : ""}`, yöntem: r.method, hafta: String(r.all.weeks), "hata (TL)": lira(r.all.mae), WAPE: pct(r.all.wape), "yön (TL)": lira(r.all.bias), "1-4": pct(r.near.wape), "5-8": pct(r.middle.wape), "9-13": pct(r.far.wape), "eksi hafta": `${r.shortfall.foreseen}/${r.shortfall.happened}, boş alarm ${r.shortfall.falseAlarms}`, sonuç: e.verdict.promote ? "önerilir" : e.verdict.why.join(",") });
      if (opening !== undefined) for (const r of e.results) expect(r.shortfall.happened).toBeGreaterThan(0);
      if (name === "bir kısmı ödemeyi bırakır") { const by = Object.fromEntries(e.results.map((r) => [r.method, r.near.bias!])); expect(by.v4).toBeGreaterThan(by.conservative); } // the known optimism of v4
    }
    if (process.env.SHOW_EVAL) console.table(rows);
  }, 60_000);
});

describe("how sure each part of a forecast is", () => {
  const ws = company("söz verir ve tutmaz"), v4 = project(ws), v5 = projectWithPromises(ws);
  it("the parts are the whole: every lira of the inflow is in exactly one of them", () => {
    for (const p of [v4, v5, project(ws, { ...BASELINE, financingMinor: 5_000_000, financingWeek: 2 })]) {
      const c = certainty(p, ws.asOf), a = c.amounts;
      expect(a.contractual + a.late + a.promised + a.overdue + a.estimated + Math.max(0, a.assumed)).toBe(p.weeks.reduce((s, w) => s + w.inflow, 0));
      expect(a.confirmed).toBe(cashPosition(makeCtx(ws)));
      for (const k of KINDS) if (k !== "assumed") expect(a[k], k).toBeGreaterThanOrEqual(0);
    }
  });
  it("late money is never shown as certain: v4 counts it under its own name, v5 leaves it out", () => {
    const a = certainty(v4, ws.asOf).amounts, b = certainty(v5, ws.asOf).amounts;
    expect(a.overdue).toBeGreaterThan(0);
    expect([a.promised, a.outside]).toEqual([0, 0]);
    expect(b.overdue).toBe(0);
    expect(b.outside).toBeGreaterThan(0);
    expect(b.promised).toBeGreaterThan(0);
    expect(certainty(project(ws, { ...BASELINE, financingMinor: 700 }), ws.asOf).amounts.assumed).toBe(700);
  });
  it("an invoice past its due date is never shown as not late", () => {
    const one = (dueDate: string, history: number): Workspace => ({ ...ws, transactions: [], collections: undefined, customers: ws.customers.slice(0, 1),
      invoices: [...Array.from({ length: 4 }, (_, i) => ({ ...ws.invoices[0], id: `h${i}`, customerId: "c0", issueDate: "2026-05-01", dueDate: "2026-06-01", totalMinor: 1_000, status: "paid" as const })), { ...ws.invoices[0], id: "x", customerId: "c0", issueDate: "2026-11-01", dueDate, totalMinor: 5_000, status: "open" as const }],
      payments: Array.from({ length: 4 }, (_, i) => ({ id: `y${i}`, invoiceId: `h${i}`, paidOn: addDays("2026-06-01", history), amountMinor: 1_000, currency: "TRY" as const, transactionId: null })) });
    const at = (dueDate: string, history: number) => { const a = certainty(project(one(dueDate, history)), "2026-12-20").amounts; return [a.contractual, a.late, a.overdue]; };
    expect(at("2026-12-25", 20)).toEqual([5_000, 0, 0]);
    expect(at("2026-12-10", 20)).toEqual([0, 5_000, 0]); // usual day: 30 December
    expect(at("2026-11-20", 20)).toEqual([0, 0, 5_000]); // usual day passed on 10 December
  });
  it("nothing expected: no share, no division by zero", () => expect(certainty(project({ ...ws, transactions: [], invoices: [], payments: [], collections: undefined }), ws.asOf).weakShare).toBeNull());
});
