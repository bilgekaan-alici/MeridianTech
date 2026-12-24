import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "@/lib/data/demo";
import type { Transaction, Workspace } from "@/lib/finance/types";
import { PRESETS } from "@/lib/finance/twin";
import type { Locale } from "@/lib/i18n/dictionaries";
import { buildReport, firstRecordDate } from "@/lib/reports/data";
import { defaultPeriod, parsePeriod, REPORT_KINDS, type ReportKind } from "@/lib/reports/period";
import { Report } from "./bodies";
import { ticks } from "./chart";

const empty: Workspace = {
  organization: { id: "o", name: "Boş A.Ş.", baseCurrency: "TRY", isDemo: false, role: "owner" }, asOf: "2026-12-14",
  accounts: [], transactions: [], customers: [], suppliers: [], invoices: [], payments: [], rates: [],
};
const tx = (id: string, bookedOn: string, direction: "inflow" | "outflow", amountMinor: number, category: string): Transaction => ({ id, accountId: "a", bookedOn, direction, amountMinor, currency: "TRY", category, counterparty: "Firma", description: null, source: "import" });
/** Bank statement only, no invoices: the shape of a workspace right after its first import. */
const bankOnly: Workspace = {
  ...empty, organization: { ...empty.organization, name: "Banka <b>Ltd</b>", taxId: "1234567890" },
  accounts: [{ id: "a", name: "Ana hesap", kind: "bank", currency: "TRY", openingBalanceMinor: 0, openingBalanceDate: "2026-09-01" }],
  transactions: ["2026-09", "2026-10", "2026-11"].flatMap((m, i) => [tx(`r${i}`, `${m}-05`, "outflow", 45_000_00, "rent"), tx(`p${i}`, `${m}-28`, "outflow", 100_000_00, "payroll"), tx(`s${i}`, `${m}-12`, "inflow", 180_000_50, "revenue")]),
};
const demo = buildDemoWorkspace("2026-12-14");

function text(ws: Workspace, kind: ReportKind, locale: Locale, key?: string) {
  const p = parsePeriod(kind, key, ws.asOf) ?? defaultPeriod(kind, ws.asOf, firstRecordDate(ws));
  const html = renderToStaticMarkup(<Report kind={kind} d={buildReport(ws, p)} locale={locale} generatedAt="2026-12-14T21:30:00Z" register={null} />);
  return { html, plain: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}

describe.each([["demo", demo], ["bank only", bankOnly], ["empty", empty]] as const)("%s workspace", (_, ws) => {
  it.each(REPORT_KINDS.flatMap((k) => [[k, "en"], [k, "tr"]] as const))("renders the %s report in %s without gaps", (kind, locale) => {
    const { html, plain } = text(ws, kind, locale);
    expect(plain).not.toMatch(/undefined|NaN|Infinity|\[object|\{\w+\}/);
    expect(html).not.toMatch(/NaN|undefined/); // chart geometry
    for (const s of locale === "tr" ? ["Varsayımlar", "Veri kapsamı", "Oluşturulma", "Dönem", "Öne çıkan bulgular"] : ["Assumptions", "Data coverage", "Generated", "Period", "Key findings"]) expect(plain).toContain(s);
    expect(plain.includes("DEMO")).toBe(ws.organization.isDemo);
  });
});

describe("report content", () => {
  it("formats Turkish money, dates and time zone", () => {
    const { plain } = text(bankOnly, "cash-flow", "tr", "2026-11");
    expect(plain).toContain("₺180.000,50");
    expect(plain).toContain("-₺100.000,00");
    expect(plain).toContain("Kasım 2026");
    expect(plain).toContain("15 Ara 2026 00:30 (Türkiye saati)"); // 21:30 UTC is already the next day in Türkiye
    expect(plain).toContain("1234567890");
    expect(plain).toContain("Maaş");
  });
  it("explains risks in the reader's language", () => {
    const tr = text(demo, "risk", "tr").plain;
    expect(tr).toContain("fatura");
    expect(tr).not.toMatch(/invoice\(s\)|collections over|Contact the customer|position ≈/);
    expect(text(demo, "risk", "en").plain).toContain("Contact the customer");
  });
  it("does not invent figures for an empty workspace", () => {
    for (const k of REPORT_KINDS) {
      const { plain } = text(empty, k, "tr");
      expect(plain).not.toMatch(/₺\s?0(,00)?(?![.,\d])/);
      expect(plain).toMatch(/kayıtlı|bilinen/i);
    }
    expect(text(empty, "board", "tr").plain).toContain("Bilinmiyor");
  });
  it("says receivables are missing instead of reporting zero", () => {
    const { plain } = text(bankOnly, "receivables", "tr");
    expect(plain).toContain("Kayıtlı satış faturası yok");
    expect(plain).not.toContain("Vadesi geçmiş alacak yok");
  });
  it("escapes names that come from the records", () => {
    expect(text(bankOnly, "board", "en").html).not.toContain("<b>Ltd</b>");
  });
  it("states the scenario assumptions with the signs its wording implies", () => {
    expect(PRESETS.pessimistic.revenueChangePct).toBeLessThan(0);
    expect(PRESETS.pessimistic.expenseChangePct).toBeGreaterThan(0);
    expect(PRESETS.optimistic.revenueChangePct).toBeGreaterThan(0);
    expect(PRESETS.optimistic.expenseChangePct).toBeLessThan(0);
  });
});

describe("chart ticks", () => {
  it("covers the data with round steps and always includes zero", () => {
    for (const [a, b] of [[0, 0], [0, 7], [-350, 1200], [5_000_00, 9_999_99], [-80, -3]]) {
      const t = ticks(a, b);
      expect(t).toContain(0);
      expect(t[0]).toBeLessThanOrEqual(Math.min(0, a));
      expect(t[t.length - 1]).toBeGreaterThanOrEqual(Math.max(0, b));
      expect(t.length).toBeLessThanOrEqual(7);
    }
  });
});
