import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { evidenceText, importErrorText } from "../evidence-text";
import { project } from "../finance/twin";
import { validateInvoiceRows } from "../import/invoices";
import { validateRows } from "../import/transactions";
import { detectRisks } from "./engine";
import { methodText } from "./text";

describe("Turkish texts for stored English forms", () => {
  const ws = buildDemoWorkspace("2026-12-19"), risks = detectRisks(ws), p = project(ws);
  it("covers the method of every finding and of the projection", () => {
    expect(risks.length).toBeGreaterThan(2);
    for (const m of [...risks.map((r) => r.method), p.method]) { expect(methodText(m, "tr"), m).not.toBe(m); expect(methodText(m, "en")).toBe(m); }
  });
  it("covers every evidence detail", () => {
    for (const d of [...risks.flatMap((r) => r.evidence), ...p.evidence].map((e) => e.detail).filter((d): d is string => !!d)) expect(evidenceText(d, "tr"), d).not.toBe(d);
  });
  it("covers every import error", () => {
    const errors = [
      ...validateRows([{ d: "x", a: "x", r: "x", c: "XXX" }, { d: "2026-01-01", a: "12.500" }], { date: "d", amount: "a", direction: "r", currency: "c" }, "TRY"),
      ...validateInvoiceRows([{ i: "x", u: "x", t: "0", x: "-1", p: "-1", o: "x", c: "XXX" }, { n: "1", s: "A", i: "2026-02-01", u: "2026-01-01", t: "10,00", p: "5,00" }], { number: "n", party: "s", issueDate: "i", dueDate: "u", total: "t", tax: "x", paidAmount: "p", paidOn: "o", currency: "c" }, "TRY"),
    ].flatMap((r) => r.errors);
    expect(errors.length).toBeGreaterThan(10);
    for (const e of errors) expect(importErrorText(e, "tr"), e).not.toMatch(/invalid|missing|unknown|unsupported|required|before|ambiguous|geçersiz değer/);
  });
});
