import { describe, expect, it } from "vitest";
import { checkStatement, guessMapping, missingColumns, numberStyle, parseAmount, parseDate, validateRows } from "./transactions";

describe("import parsing", () => {
  it("parses international amount formats", () => {
    expect(parseAmount("1,234.56")).toBe(123456);
    expect(parseAmount("1.234,56")).toBe(123456);
    expect(parseAmount("-50")).toBe(-5000);
    expect(parseAmount("(12.30)")).toBe(-1230);
    expect(parseAmount("₺ 99,9")).toBe(9990);
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("1.2.3")).toBeNull();
    expect(parseAmount("1.234,56-")).toBe(-123456);
    expect(parseAmount("12.500,00 TL")).toBe(1250000);
    expect(parseAmount("1.234.567")).toBe(123456700);
    for (const bad of ["1.23.456,78", "1,2,3.50", "1.234,567", "12,34,567.00", "", "-"]) expect(parseAmount(bad), bad).toBeNull();
  });
  it("reads 12.500 only when the column shows which separator is the decimal one", () => {
    expect(parseAmount("12.500")).toBeNull();
    expect([parseAmount("12.500", "comma"), parseAmount("12.500", "dot"), parseAmount("12,500", "dot")]).toEqual([1250000, null, 1250000]);
    expect([numberStyle(["12.500", "99,90"]), numberStyle(["12,500", "99.90"]), numberStyle(["12.500", "100"]), numberStyle(["99,90", "99.90"])]).toEqual(["comma", "dot", null, null]);
    const rows = (xs: string[]) => validateRows(xs.map((a) => ({ d: "2026-12-01", a })), { date: "d", amount: "a" }, "TRY").map((r) => r.row?.amountMinor ?? r.errors[0]);
    expect(rows(["12.500", "-99,90"])).toEqual([1250000, 9990]);
    expect(rows(["12.500", "100"])).toEqual(["ambiguous amount", 10000]);
  });
  it("parses dates and rejects impossible ones", () => {
    expect(parseDate("2026-03-01")).toBe("2026-03-01");
    expect(parseDate("01.03.2026")).toBe("2026-03-01");
    expect(parseDate("31/02/2026")).toBeNull();
    expect([parseDate("01.03.2026 14:30"), parseDate("2026-03-01T00:00:00"), parseDate("01.03.2026 abc")]).toEqual(["2026-03-01", "2026-03-01", null]);
  });
  it("maps Turkish and English headers", () => {
    expect(guessMapping(["Tarih", "Tutar", "Açıklama"])).toEqual({ date: "Tarih", amount: "Tutar", description: "Açıklama" });
  });
  it("validates, normalises direction and flags duplicates", () => {
    const map = guessMapping(["date", "amount", "currency", "counterparty"]);
    const res = validateRows([
      { date: "2026-01-05", amount: "-100.00", currency: "EUR", counterparty: "Acme" },
      { date: "2026-01-05", amount: "-100.00", currency: "EUR", counterparty: "Acme" },
      { date: "bad", amount: "x", currency: "JPY", counterparty: "" },
      { date: "2026-01-06", amount: "250", currency: "", counterparty: "=cmd()" },
    ], map, "USD");
    expect(res[0].row).toMatchObject({ direction: "outflow", amountMinor: 10000, currency: "EUR" });
    expect(res[0].duplicate).toBe(false);
    expect(res[1].duplicate).toBe(true);
    expect(res[2].errors.length).toBeGreaterThanOrEqual(3);
    expect(res[3].row).toMatchObject({ direction: "inflow", currency: "USD", counterparty: "'=cmd()" });
  });
  it("detects duplicates against existing records", () => {
    const res = validateRows([{ date: "2026-01-05", amount: "5" }], { date: "date", amount: "amount" }, "USD",
      [{ bookedOn: "2026-01-05", direction: "inflow", amountMinor: 500, currency: "USD", counterparty: null, description: null }]);
    expect(res[0].duplicate).toBe(true);
  });
});

describe("statements of Turkish banks", () => {
  const read = (headers: string[], rows: string[][], options = {}, existing: Parameters<typeof validateRows>[3] = []) => {
    const map = guessMapping(headers, "TRY");
    return { map, res: validateRows(rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""]))), map, "TRY", existing, options) };
  };
  const H = ["Tarih", "Açıklama", "Borç", "Alacak", "Bakiye"];

  it("reads separate columns for money out and in", () => {
    const { map, res } = read(H, [["01/12/2026-14:05:33", "EFT", "1.250,50", "", "8.749,50"], ["02-12-2026", "Tahsilat", "0,00", "12.500", "21.249,50"], ["03.12.2026", "Kira", "-1.000,00", "", "20.249,50"]]);
    expect(missingColumns(map)).toEqual([]);
    expect(res.map((r) => [r.row?.bookedOn, r.row?.direction, r.row?.amountMinor])).toEqual([["2026-12-01", "outflow", 125050], ["2026-12-02", "inflow", 1250000], ["2026-12-03", "outflow", 100000]]);
    expect(checkStatement(res)).toEqual({ ok: true, openingMinor: 1000000, openingDate: "2026-12-01", closingMinor: 2024950, currency: "TRY" });
    expect(checkStatement([...res].reverse())).toMatchObject({ ok: true, openingMinor: 1000000, closingMinor: 2024950 });
  });
  it("refuses a row with both, with neither, and a file without any amount column", () => {
    const { res } = read(H, [["01.12.2026", "a", "5,00", "6,00", ""], ["01.12.2026", "b", "", "", ""], ["01.12.2026", "c", "x", "", ""]]);
    expect(res.map((r) => r.errors)).toEqual([["both debit and credit"], ["invalid amount"], ["invalid amount"]]);
    expect(missingColumns(guessMapping(["Tarih", "Açıklama"]))).toEqual(["amount"]);
  });
  it("understands direction words in capitals and as letters", () => {
    const { res } = read(["Tarih", "Tutar", "Borç/Alacak"], ["ÇIKIŞ", "GİRİŞ", "B", "A", "BORÇ", "ALACAK", "Havale"].map((w) => ["01.12.2026", "10,00", w]));
    expect(res.map((r) => r.row?.direction ?? r.errors[0])).toEqual(["outflow", "inflow", "outflow", "inflow", "outflow", "inflow", "unknown direction"]);
  });
  it("ignores a type column that never names a direction only when the amounts are signed", () => {
    const rows = (a: string) => read(["Tarih", "Tutar", "Tür"], [["01.12.2026", a, "EFT"], ["02.12.2026", "20,00", "Havale"]]).res.map((r) => r.row?.direction ?? r.errors[0]);
    expect(rows("-10,00")).toEqual(["outflow", "inflow"]);
    expect(rows("10,00")).toEqual(["unknown direction", "unknown direction"]);
  });
  it("keeps two equal fees when the balance shows that they are two", () => {
    const fees = [["01.12.2026", "EFT ücreti", "5,00", "", "95,00"], ["01.12.2026", "EFT ücreti", "5,00", "", "90,00"]];
    const { res } = read(H, fees);
    expect(res.map((r) => r.duplicate)).toEqual([false, false]);
    expect(res[1].key).toBe(`${res[0].key}|#2`);
    const saved = res.map((r) => r.row!);
    expect(read(H, fees, {}, saved).res.map((r) => r.duplicate)).toEqual([true, true]);
    expect(read(H, fees, {}, saved.slice(0, 1)).res.map((r) => r.duplicate)).toEqual([true, false]);
    // The very same row twice, balance included, is a repeated row.
    expect(read(H, [fees[0], fees[0]]).res[1]).toMatchObject({ duplicate: true, repeat: true });
  });
  it("without a balance, equal rows are separate only when the person says so", () => {
    const h = ["Tarih", "Tutar", "Açıklama"], rows = [["01.12.2026", "-5,00", "EFT ücreti"], ["01.12.2026", "-5,00", "EFT ücreti"]];
    expect(read(h, rows).res.map((r) => r.duplicate)).toEqual([false, true]);
    expect(read(h, rows, { repeats: true }).res.map((r) => r.duplicate)).toEqual([false, false]);
  });
  it("checks the balance between a carried-over line and a total line", () => {
    const rows = [["", "Devreden bakiye", "", "", "100,00"], ["01.12.2026", "a", "5,00", "", "95,00"], ["02.12.2026", "b", "", "5,00", "100,00"], ["", "TOPLAM", "5,00", "5,00", ""]];
    expect(checkStatement(read(H, rows).res)).toMatchObject({ ok: true, openingMinor: 10000, closingMinor: 10000 });
    expect(checkStatement(read(H, [rows[1], ["??", "x", "1,00", "", "94,00"], rows[2]]).res)).toBeNull();
  });
  it("says when the balance does not add up, and nothing when it cannot be checked", () => {
    expect(checkStatement(read(H, [["01.12.2026", "a", "5,00", "", "95,00"], ["02.12.2026", "b", "", "5,00", "80,00"]]).res)).toEqual({ ok: false });
    expect(checkStatement(read(H, [["01.12.2026", "a", "5,00", "", "95,00"], ["02.12.2026", "b", "", "5,00", ""]]).res)).toBeNull();
  });
});
