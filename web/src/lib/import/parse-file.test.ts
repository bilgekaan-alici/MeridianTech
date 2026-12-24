import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { MAX_IMPORT_ROWS, parseTabular } from "./parse-file";

const buf = (s: string | Uint8Array) => {
  const u = typeof s === "string" ? new TextEncoder().encode(s) : s;
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
};

describe("parseTabular (shared by browser preview and server import)", () => {
  it("reads CSV rows and drops a UTF-8 byte order mark from the first header", async () => {
    const r = await parseTabular("bank.csv", buf("﻿date,amount,counterparty\n2026-11-03,-1250.00,Kira A.Ş.\n\n2026-11-05,18400,Müşteri\n"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ext).toBe("csv");
    expect(r.rows).toEqual([
      { date: "2026-11-03", amount: "-1250.00", counterparty: "Kira A.Ş." },
      { date: "2026-11-05", amount: "18400", counterparty: "Müşteri" },
    ]);
  });

  it("reads the first sheet of an .xlsx workbook", async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["invoice number", "total"], ["S-1", "120000.00"]]), "Faturalar");
    const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const r = await parseTabular("faturalar.xlsx", out);
    expect(r.ok && r.rows).toEqual([{ "invoice number": "S-1", total: "120000.00" }]);
  });

  it("reads the stored number of an Excel cell, not its display", async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.aoa_to_sheet([["no", "amount", "date"], [10012, 1234, 46000], [10013, 118.125, 46001], [10014, -99.9, 46002]]);
    ws.B2.z = "#,##0"; for (const c of ["C2", "C3", "C4"]) ws[c].z = "yyyy-mm-dd";
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "S");
    const r = await parseTabular("a.xlsx", XLSX.write(wb, { type: "array", bookType: "xlsx" }));
    expect(r.ok && r.rows.map((x) => [x.no, x.amount, x.date])).toEqual([["10012", "1234", "2025-12-09"], ["10013", "118.13", "2025-12-10"], ["10014", "-99.90", "2025-12-11"]]);
  });
  it("rejects content that does not match the extension", async () => {
    expect(await parseTabular("x.xlsx", buf("date,amount\n"))).toEqual({ ok: false, error: "not_matching_type" });
    expect(await parseTabular("x.xls", buf("date,amount\n"))).toEqual({ ok: false, error: "not_matching_type" });
    expect(await parseTabular("x.csv", buf(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0])))).toEqual({ ok: false, error: "not_matching_type" });
  });

  it("rejects empty files, unsupported types and too many rows", async () => {
    expect(await parseTabular("x.csv", new ArrayBuffer(0))).toEqual({ ok: false, error: "empty" });
    expect(await parseTabular("x.pdf", buf("%PDF-1.7"))).toEqual({ ok: false, error: "bad_type" });
    const many = "a\n" + "1\n".repeat(MAX_IMPORT_ROWS + 1);
    expect(await parseTabular("x.csv", buf(many))).toEqual({ ok: false, error: "too_many_rows" });
  });

  it("finds the column names below a title, and keeps the row numbers of the file", async () => {
    const ws = XLSX.utils.aoa_to_sheet([["Deneme Ltd. Şti."], ["Satış Faturaları", "", "01.11.2026 - 30.11.2026"], [], ["FATURA NO", "MÜŞTERİ ÜNVANI", "", "GENEL TOPLAM"], ["A-1", "Ege", "", 1500.5], [], ["A-2", "Marmara", "", 20]]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "S");
    const r = await parseTabular("a.xlsx", XLSX.write(wb, { type: "array", bookType: "xlsx" }));
    expect(r).toMatchObject({ ok: true, headerRow: 4, headers: ["FATURA NO", "MÜŞTERİ ÜNVANI", "GENEL TOPLAM"], lines: [5, 7] });
    expect(r.ok && r.rows[0]).toEqual({ "FATURA NO": "A-1", "MÜŞTERİ ÜNVANI": "Ege", "GENEL TOPLAM": "1500.50" });
  });

  it("uses the first row when no name is known, and tells columns with the same name apart", async () => {
    const r = await parseTabular("a.csv", buf("foo;foo;\n1;2;3\n"));
    expect(r).toMatchObject({ ok: true, headerRow: 1, headers: ["foo", "foo_1", "#3"], rows: [{ foo: "1", foo_1: "2", "#3": "3" }] });
  });

  it("reads Turkish text in the Windows encoding", async () => {
    const r = await parseTabular("a.csv", buf(new Uint8Array([0x4d, 0xdc, 0xde, 0x54, 0x45, 0x52, 0xdd, 0x3b, 0x54, 0x75, 0x74, 0x61, 0x72, 0x0a, 0xdd, 0xfe, 0x3b, 0x35, 0x0a])));
    expect(r.ok && r.rows).toEqual([{ "MÜŞTERİ": "İş", Tutar: "5" }]);
  });

  it("finds the separator below a title and with decimal commas", async () => {
    const r = await parseTabular("a.csv", buf("Satış Faturaları, Kasım\n\nFatura No;Müşteri;Genel Toplam\nA-1;Ege, Lojistik;1.500,50\nA-2;Marmara;20,00\n"));
    expect(r).toMatchObject({ ok: true, headerRow: 3, lines: [4, 5], rows: [{ "Fatura No": "A-1", "Müşteri": "Ege, Lojistik", "Genel Toplam": "1.500,50" }, {}] });
  });

  it("reads an Excel date the same way whatever its display", async () => {
    const ws = XLSX.utils.aoa_to_sheet([["no", "tarih"], [1, 46357], [2, 46357.6]]);
    ws.B2.z = "m/d/yy"; ws.B3.z = "dd.mm.yyyy hh:mm";
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "S");
    const r = await parseTabular("a.xlsx", XLSX.write(wb, { type: "array", bookType: "xlsx" }));
    expect(r.ok && r.rows.map((x) => x.tarih)).toEqual(["2026-12-01", "2026-12-01"]);
  });

  it("reads .xls files that are a web table or tab separated text inside, as banks and programs write them", async () => {
    const html = `<html><body><table><tr><td colspan="4">Hesap Hareketleri</td></tr><tr><th>Tarih</th><th>Açıklama</th><th>Borç</th><th>Alacak</th></tr><tr><td>01.12.2026</td><td>A &amp; B</td><td></td><td>12.500</td></tr></table></body></html>`;
    const r = await parseTabular("ekstre.xls", buf(html));
    expect(r).toMatchObject({ ok: true, ext: "xls", headerRow: 2, rows: [{ Tarih: "01.12.2026", "Açıklama": "A & B", "Borç": "", Alacak: "12.500" }] });
    expect(await parseTabular("ekstre.xls", buf("Tarih\tTutar\n01.12.2026\t-5,00\n"))).toMatchObject({ ok: true, rows: [{ Tarih: "01.12.2026", Tutar: "-5,00" }] });
    expect(await parseTabular("x.xls", buf("<html><script>alert(1)</script></html>"))).toEqual({ ok: false, error: "not_matching_type" });
    expect(await parseTabular("x.xlsx", buf(html))).toEqual({ ok: false, error: "not_matching_type" });
  });

  it("skips a cover sheet, but keeps the first sheet when it has the column names", async () => {
    const cover = XLSX.utils.aoa_to_sheet([["Kasım raporu"]]), list = (no: string) => XLSX.utils.aoa_to_sheet([["Fatura No", "Müşteri", "Genel Toplam"], [no, "Ege", 10]]);
    const book = (...xs: XLSX.WorkSheet[]) => { const wb = XLSX.utils.book_new(); xs.forEach((x, i) => XLSX.utils.book_append_sheet(wb, x, `S${i}`)); return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer; };
    expect(await parseTabular("a.xlsx", book(cover, list("A-1")))).toMatchObject({ ok: true, rows: [{ "Fatura No": "A-1" }] });
    expect(await parseTabular("a.xlsx", book(list("A-1"), list("A-2")))).toMatchObject({ ok: true, rows: [{ "Fatura No": "A-1" }] });
  });
});
