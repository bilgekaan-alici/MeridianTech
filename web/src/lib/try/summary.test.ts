import { describe, expect, it } from "vitest";
import { guessInvoiceMapping } from "../import/invoices";
import { parseTabular } from "../import/parse-file";
import { parseDate } from "../import/transactions";
import { sampleCsv } from "./sample";
import { anonymousCsv, delayCost, dueFromDays, guessByContent, mainCurrency, missingForTry, readRows, summarize, toWorkspace } from "./summary";

const T = "2026-12-22";
async function load(csv: string) {
  const f = await parseTabular("x.csv", new TextEncoder().encode(csv).buffer as ArrayBuffer);
  if (!f.ok) throw new Error(f.error);
  const map = guessInvoiceMapping(f.headers, "TRY");
  return { map, read: readRows(f.rows, map, f.lines, "TRY", T) };
}
const sum = (rows: Awaited<ReturnType<typeof load>>["read"]["rows"], nameOf?: (n: number) => string) => summarize(toWorkspace(rows, mainCurrency(rows, "TRY"), T, nameOf));

describe("try with your own file", () => {
  it("reads a plain list of customer, amount and due date", async () => {
    const { map, read } = await load("Müşteri;Tutar;Vade\nAli Ticaret;12.500,00;01.12.2026\nALİ TİCARET;7.500,00;10.01.2027\nVeli Yapı;1.000,50;15.12.26\n");
    expect(missingForTry(map)).toEqual([]);
    expect(read.rejected).toEqual([]);
    const s = sum(read.rows);
    // An invoice that is not due yet must not disappear because its due date stands in for the invoice date.
    expect(s.totals).toMatchObject([{ currency: "TRY", openMinor: 2_100_050, overdueMinor: 1_350_050, openCount: 3, overdueCount: 2, next30Minor: 750_000 }]);
    expect(s.customers).toBe(2);
    expect(s.items[0]).toMatchObject({ customer: "Ali Ticaret", maxOverdueDays: 21 });
  });
  it("takes the open amount when there is no total", async () => {
    const { map, read } = await load("Cari Ünvanı;Vade Tarihi;Kalan Tutar\nAli;01.12.2026;500,00\n");
    expect(missingForTry(map)).toEqual([]);
    expect(sum(read.rows).totals[0].overdueMinor).toBe(50_000);
  });
  it("says which column is missing", () => expect(missingForTry({ number: "No" })).toEqual(["party", "total", "dueDate"]));
  it("counts nothing it could not read, and says which rows", async () => {
    const { read } = await load("Müşteri;Tutar;Vade\nAli;100,00;01.12.2026\nVeli;yüz lira;01.12.2026\nTOPLAM;100,00;\n");
    expect(read.rows).toHaveLength(1);
    expect(read.rejected.map((r) => r.line)).toEqual([3, 4]);
  });
  it("does not treat a payment without a date as paid on time", async () => {
    const { read } = await load("Fatura No;Müşteri;Fatura Tarihi;Vade Tarihi;Genel Toplam;Ödenen\n1;Ali;01.10.2026;01.11.2026;100,00;100,00\n2;Ali;01.10.2026;01.11.2026;100,00;40,00\n");
    expect(read.rows.map((r) => r.paidDateMissing)).toEqual([true, true]);
    const s = sum(read.rows);
    expect(s.totals[0].openMinor).toBe(6_000);
    expect(s.items[0].history).toEqual({ paidInvoices: 0, avgDelayDays: null });
  });
  it("keeps currencies apart", async () => {
    const { read } = await load("Müşteri;Tutar;Vade;Döviz\nAli;100,00;01.12.2026;TL\nVeli;50,00;01.12.2026;USD\nCan;10,00;01.12.2026;TL\n");
    expect(sum(read.rows).totals.map((t) => [t.currency, t.openMinor])).toEqual([["TRY", 11_000], ["USD", 5_000]]);
  });
  it("hides names, and the copy without names gives the same totals", async () => {
    const { read } = await load(sampleCsv(T));
    const hidden = sum(read.rows, (n) => `Müşteri ${n}`), text = anonymousCsv(read.rows, "Müşteri");
    for (const name of new Set(read.rows.map((r) => r.party))) { expect(JSON.stringify(hidden)).not.toContain(name); expect(text).not.toContain(name); }
    expect(text).not.toContain("ORN-");
    const again = await load(text);
    expect(again.read.rejected).toEqual([]);
    expect(sum(again.read.rows).totals).toEqual(sum(read.rows).totals);
    expect(sum(again.read.rows).items.map((i) => i.score)).toEqual(sum(read.rows).items.map((i) => i.score));
  });
  it("understands the names small companies give their columns", async () => {
    for (const head of ["Firma İsmi;Borç Tutarı;Vadesi", "Müşteri İsmi;Alacak Tutarı;Son Ödeme Günü", "Cari İsim;Fatura Bedeli;Vade Günü", "Borçlu;Borç;Vade", "Keşideci;Tutar;Vade"]) {
      const { map, read } = await load(`${head}\nAli;12.500,00;15 Kasım 2026\n`);
      expect(missingForTry(map), head).toEqual([]);
      expect(read.rows[0], head).toMatchObject({ party: "Ali", totalMinor: 1_250_000, dueDate: "2026-11-15" });
    }
  });
  it("does not take a column that may be the last payment for the due date", () => {
    for (const h of ["Son Ödeme", "Ödeme Günü"]) expect(missingForTry(guessInvoiceMapping(["Müşteri", "Bakiye", h], "TRY")), h).toEqual(["dueDate"]);
  });
  it("does not choose between debit and credit", async () => {
    const f = await parseTabular("x.csv", new TextEncoder().encode("Cari Ünvanı;Vade;Borç;Alacak\nAli;01.12.2026;5,00;3,00\n").buffer as ArrayBuffer);
    expect(f.ok && missingForTry(guessInvoiceMapping(f.headers, "TRY"))).toEqual(["total"]);
  });
  it("reads a list without column names, first row included", async () => {
    const f = await parseTabular("x.csv", new TextEncoder().encode("Ali Ticaret;12.500,00;15.11.2026\nVeli;900,00;15.12.2026\n").buffer as ArrayBuffer);
    if (!f.ok) throw new Error(f.error);
    const map = guessByContent(f.headers, f.rows);
    expect(readRows(f.rows, map, f.lines, "TRY", T).rows.map((r) => [r.party, r.totalMinor, r.dueDate])).toEqual([["Ali Ticaret", 1_250_000, "2026-11-15"], ["Veli", 90_000, "2026-12-15"]]);
    expect(guessByContent(["a", "b"], [{ a: "01.12.2026", b: "05.12.2026" }]).dueDate).toBeUndefined();
  });
  it("counts the due date back from the days late", () => {
    const f = dueFromDays(["Müşteri", "Bakiye", "Gecikme Günü"], [{ "Gecikme Günü": "35" }, { "Gecikme Günü": "-5" }, { "Gecikme Günü": "" }, { "Gecikme Günü": "10 gün" }], "2026-12-22", "V")!;
    expect(f.records.map((r) => r.V)).toEqual(["2026-11-17", "2026-12-27", "", "2026-12-12"]);
    expect(dueFromDays(["Müşteri", "Gecikme Tutarı"], [{ "Gecikme Tutarı": "35" }], "2026-12-22", "V")).toBeNull();
  });
  it("works out the cost of a delay", () => expect(delayCost(1_000_000 * 73, 50)).toBe(100_000));
  it("reads dates with the name of the month", () => expect(["15 Aralık 2026 Salı", "3 Oca 2027", "1-Kas-2026", "31 Şubat 2026", "5 Elma 2026"].map(parseDate)).toEqual(["2026-12-15", "2027-01-03", "2026-11-01", null, null]));
  it("reads short years only with dots", () => expect([parseDate("5.12.26"), parseDate("05/12/26"), parseDate("31.02.26")]).toEqual(["2026-12-05", null, null]));
});
