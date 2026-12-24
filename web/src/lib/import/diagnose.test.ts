/** Synthetic files only: none of them came from a real company or program. They show what the check says, not that a program is supported. */
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { checkCsv, diagnose, qualityScore, type ImportKind } from "./diagnose";
import { guessInvoiceMapping, validateInvoiceRows, type InvoiceImportOptions } from "./invoices";
import { parseTabular } from "./parse-file";
import { resolveParties } from "./parties";
import { dateKind, guessMapping, validateRows } from "./transactions";

const bytesOf = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
async function check(name: string, bytes: ArrayBuffer, kind: ImportKind = "receivable", options: InvoiceImportOptions = {}, existingNumbers: string[] = []) {
  const parsed = await parseTabular(name, bytes);
  if (!parsed.ok) throw new Error(parsed.error);
  const map = kind === "transactions" ? guessMapping(parsed.headers, "TRY") : guessInvoiceMapping(parsed.headers, "TRY");
  const results = kind === "transactions" ? validateRows(parsed.rows, map, "TRY") : validateInvoiceRows(parsed.rows, map, "TRY", existingNumbers, { ...options, kind });
  return diagnose({ name, bytes: bytes.byteLength, parsed, kind, map, results, existingNumbers, options });
}
const MESSY = `Paraşüt - Satış Faturaları;;;;;;;
Fatura No;Müşteri;VKN;Fatura Tarihi;Vade Tarihi;Genel Toplam;Para Birimi;Durum;Not
F-1;Ege Lojistik A.Ş.;1234567890;01.11.2026;01.12.2026;12.500,00;TRY;Ödenecek;x
F-2;Deniz Gıda;1111111111;05.11.2026;;8.000,50;;Askıda;
F-3;;;07.11.2026;07.12.2026;900,00;TRY;Ödenecek;
F-4;Marmara;;31.02.2026;07.12.2026;900,00;TRY;Ödenecek;
F-5;Marmara;;10.11.2026;10.12.2026;abc;TRY;Ödenecek;
F-6;Marmara;;10.11.2026;10.12.2026;700,00;TRY;İptal;
F-1;Ege Lojistik A.Ş.;1234567890;01.11.2026;01.12.2026;12.500,00;TRY;Ödenecek;x
F-7;Marmara;;12.11.2026;12.12.2026;100,00;TRY;Ödenecek;
`;

describe("the check of an invoice list", () => {
  it("says what the file is, what every row becomes, and why", async () => {
    const c = await check("satislar.csv", bytesOf(MESSY), "receivable", {}, ["F-7"]);
    expect(c.file).toMatchObject({ type: "csv", content: "text", encoding: "utf-8", separator: ";", headerLine: 2, rows: 8 });
    expect(c.program).toEqual({ name: "Paraşüt", seenIn: "above_columns" });
    expect(c.outcomes).toEqual({ accepted: 2, rejected: 4, already_saved: 1, repeated: 1, merged: 0 });
    expect(c.rows.map((r) => [r.line, r.outcome])).toEqual([[3, "accepted"], [4, "accepted"], [5, "rejected"], [6, "rejected"], [7, "rejected"], [8, "rejected"], [9, "repeated"], [10, "already_saved"]]);
    expect(Object.fromEntries(c.reasons.map((r) => [r.reason, r.rows]))).toEqual({ "missing customer/supplier": 1, "invalid issue date (use YYYY-MM-DD or DD.MM.YYYY)": 1, "invalid total (must be > 0)": 1, "cancelled invoice": 1 });
    expect(c.rows[1].assumptions).toEqual(["currency_assumed", "due_date_filled", "tax_id_left_out"]);
    expect(c.parties).toEqual({ missing: 1, taxIdColumn: true, taxIds: 3, invalidTaxIds: 1 });
    expect(c.unknownStatuses).toEqual([{ word: "askida", rows: 1 }]);
    expect(c.unusedColumns).toEqual([{ column: "Not", filled: 2 }]);
    expect(c).toMatchObject({ equalRows: 1, repeatedNumbers: 1, amounts: { style: "comma", unreadable: 1, ambiguous: 0 }, currency: { inColumn: 7, assumed: 1 } });
  });
  it("every row of the file is in the report exactly once", async () => {
    const c = await check("satislar.csv", bytesOf(MESSY));
    expect(c.rows).toHaveLength(c.file.rows);
    expect(Object.values(c.outcomes).reduce((a, b) => a + b)).toBe(c.file.rows);
    for (const r of c.rows) expect(r.outcome === "rejected").toBe(r.reasons.length > 0);
  });
  it("holds no customer name, amount or tax number", async () => {
    const c = await check("satislar.csv", bytesOf(MESSY)), all = JSON.stringify(c) + checkCsv(c, ["a", "b", "c", "d"], { outcome: String, reason: String, assumption: String });
    for (const secret of ["Ege", "Deniz", "Marmara", "1234567890", "12.500", "12500", "8.000", "F-1"]) expect(all).not.toContain(secret);
  });
  it("the quality score is the weighted mean of the counted shares", async () => {
    const c = await check("satislar.csv", bytesOf(MESSY)), m = c.quality.measures, w = m.reduce((s, x) => s + x.weight, 0);
    expect(c.quality.score).toBe(Math.floor((m.reduce((s, x) => s + (x.weight * x.good) / x.of, 0) / w) * 100 + 1e-9));
    expect(qualityScore([])).toBeNull();
    expect(qualityScore([{ key: "rows_read", good: 999, of: 1000, weight: 1 }])).toBe(99);
  });
  it("a clean list gets 100 and assumes nothing", async () => {
    const c = await check("logo_rapor.csv", bytesOf("Fatura No,Müşteri,VKN,Fatura Tarihi,Vade Tarihi,Genel Toplam,Para Birimi\nA1,Ege,1234567890,2026-11-01,2026-12-01,100.00,TRY\nA2,Deniz,1234567890,2026-11-02,2026-12-02,250.50,TRY\n"));
    expect(c).toMatchObject({ quality: { score: 100 }, assumptions: [], reasons: [], program: { name: "Logo", seenIn: "file_name" } });
  });
  it("amounts that can be read in two ways are refused and counted, never guessed", async () => {
    const c = await check("x.csv", bytesOf("Fatura No;Müşteri;Fatura Tarihi;Genel Toplam\nA1;Ege;01.11.2026;12.500\nA2;Ege;01.11.2026;3.750\n"));
    expect(c).toMatchObject({ outcomes: { accepted: 0, rejected: 2 }, amounts: { style: "not_shown", ambiguous: 2, unreadable: 0 } });
  });
  it("reads a workbook and an old Windows text too", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Mikro Cari Rapor"], ["Fatura No", "Müşteri", "Fatura Tarihi", "Genel Toplam"], ["A1", "Ege", "01.11.2026", 1500.5]]), "S");
    expect(await check("r.xlsx", XLSX.write(wb, { type: "array", bookType: "xlsx" }))).toMatchObject({ file: { content: "workbook", encoding: null, headerLine: 2 }, program: { name: "Mikro" }, outcomes: { accepted: 1 } });
    const old = Uint8Array.from("Fatura No;Müşteri;Fatura Tarihi;Genel Toplam\nA1;Iþýk;01.11.2026;10,00\n", (ch) => ch.charCodeAt(0));
    expect((await check("r.csv", old.buffer as ArrayBuffer)).file.encoding).toBe("windows-1254");
  });
});

describe("dates that can be read in two ways", () => {
  it("each written form", () => expect(["2026-12-31", "31.12.2026", "03.04.2026", "31/12/2026", "03/04/2026", "04/04/2026", "12/25/2026", "x"].map(dateKind)).toEqual(["plain", "plain", "plain", "day_first", "either", "plain", "month_first", "unreadable"]));
  const list = (...days: string[]) => bytesOf(`Fatura No,Müşteri,Fatura Tarihi,Genel Toplam\n${days.map((d, i) => `A${i},Ege,${d},10.00`).join("\n")}\n`);
  it("one American date makes the unclear ones unsafe: before, 03/04/2026 was saved as 3 April", async () => {
    const c = await check("x.csv", list("12/25/2026", "03/04/2026", "2026-11-01"));
    expect(c.outcomes).toMatchObject({ accepted: 1, rejected: 2 });
    expect(c.dates[0].order).toBe("month_first_suspected");
    expect(c.rows[1].reasons).toEqual(["ambiguous date"]);
  });
  it("without one, the Turkish order is used, and the report says whether the file proves it", async () => {
    expect(await check("x.csv", list("03/04/2026", "25/12/2026"))).toMatchObject({ dates: [{ order: "day_first_proven" }], outcomes: { accepted: 2 } });
    const c = await check("x.csv", list("03/04/2026", "05/06/2026"));
    expect(c).toMatchObject({ dates: [{ order: "day_first_assumed" }], outcomes: { accepted: 2 } });
    expect(c.rows[0].assumptions).toContain("day_first_assumed");
  });
  it("the same for bank movements", async () => {
    const c = await check("b.csv", bytesOf("Tarih,Tutar,Açıklama\n12/25/2026,-10.00,a\n03/04/2026,-11.00,b\n2026-11-01,-12.00,c\n2026-11-01,-12.00,c\n"), "transactions");
    expect(c.outcomes).toEqual({ accepted: 1, rejected: 2, already_saved: 0, repeated: 1, merged: 0 });
  });
});

describe("tax numbers in an invoice list", () => {
  const A = "1234567890", B = "9876543217", row = (party: string, taxId?: string) => ({ party, taxId });
  it("one name with two numbers in a file is held back", async () => {
    const c = await check("x.csv", bytesOf(`Fatura No,Müşteri,VKN,Fatura Tarihi,Genel Toplam\nA1,Ege,${A},2026-11-01,10.00\nA2,EGE,${B},2026-11-01,10.00\nA3,Deniz,${A},2026-11-01,10.00\n`));
    expect(c.reasons).toEqual([{ reason: "one name with two tax numbers", rows: 2 }]);
  });
  it("the same number is the same company, whatever its name", () => expect(resolveParties([row("Ege Loj.", A)], [{ name: "Ege Lojistik A.Ş.", taxId: A }]).rows).toEqual([row("Ege Lojistik A.Ş.", A)]));
  it("the same name with another number never joins the saved record", () => {
    const r = resolveParties([row("EGE", B), row("Ege")], [{ name: "Ege", taxId: A }]);
    expect(r).toMatchObject({ conflicts: [row("EGE", B)], rows: [row("Ege")] });
  });
  it("a new company gets its number; a saved one without a number is not changed", () => {
    expect([...resolveParties([row("Yeni", A), row("yeni")], []).taxIds]).toEqual([["Yeni", A]]);
    expect([...resolveParties([row("Ege", A)], [{ name: "Ege", taxId: null }]).taxIds]).toEqual([]);
  });
});
