import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { currencyIn, rowCurrency } from "./headers";
import { guessInvoiceMapping, validateInvoiceRows } from "./invoices";
import { parseTabular } from "./parse-file";
import { guessMapping, validateRows } from "./transactions";

const csv = async (text: string) => { const f = await parseTabular("x.csv", new TextEncoder().encode(text).buffer as ArrayBuffer); if (!f.ok) throw new Error(f.error); return f; };
const invoices = async (text: string) => { const f = await csv(text); return validateInvoiceRows(f.rows, guessInvoiceMapping(f.headers, "TRY"), "TRY"); };

describe("a foreign amount is never saved as lira", () => {
  it("finds the one currency a text names", () => expect(["$1.500", "900 TL", "Tutar (USD)", "1.000,00", "₺5 / $1", "7500TL", "Detaylı Tutar"].map(currencyIn)).toEqual(["USD", "TRY", "USD", null, null, "TRY", null]));
  it("prefers the column, then the sign, then the name of the column", () => {
    expect(rowCurrency("EUR", ["5"], "Tutar (USD)", "TRY")).toBe("EUR");
    expect(rowCurrency(null, ["€5"], "Tutar (USD)", "TRY")).toBe("EUR");
    expect(rowCurrency(null, ["5"], "Tutar (USD)", "TRY")).toBe("USD");
    expect(rowCurrency(null, ["5"], "Tutar", "TRY")).toBe("TRY");
    expect(rowCurrency("TL", ["$5"], "Tutar", "TRY")).toBe("conflict");
  });
  it("in an invoice list", async () => {
    const rows = await invoices("Fatura No;Müşteri;Fatura Tarihi;Genel Toplam\n1;Ali;01.12.2026;$1.500,00\n2;Ali;01.12.2026;1.000,00 EUR\n3;Ali;01.12.2026;250,00 TL\n4;Ali;01.12.2026;250,00\n");
    expect(rows.map((r) => [r.row?.totalMinor, r.row?.currency])).toEqual([[150_000, "USD"], [100_000, "EUR"], [25_000, "TRY"], [25_000, "TRY"]]);
    expect((await invoices("Fatura No;Müşteri;Fatura Tarihi;Genel Toplam (USD)\n1;Ali;01.12.2026;1.500,00\n"))[0].row?.currency).toBe("USD");
    expect((await invoices("Fatura No;Müşteri;Fatura Tarihi;Genel Toplam;Döviz\n1;Ali;01.12.2026;$1.500,00;TL\n"))[0].errors).toEqual(["currency and amount contradict each other"]);
  });
  it("in a bank statement", async () => {
    const f = await csv("Tarih;Açıklama;Tutar\n01.12.2026;A;-$20,00\n02.12.2026;B;35,00 USD\n03.12.2026;C;5,00\n");
    expect(validateRows(f.rows, guessMapping(f.headers, "TRY"), "TRY").map((r) => [r.row?.direction, r.row?.amountMinor, r.row?.currency])).toEqual([["outflow", 2_000, "USD"], ["inflow", 3_500, "USD"], ["inflow", 500, "TRY"]]);
  });
  it("in Excel cells that show the sign only by their format", async () => {
    const ws = XLSX.utils.aoa_to_sheet([["Fatura No", "Müşteri", "Fatura Tarihi", "Genel Toplam"], ...["[$$-409]#,##0.00", '#,##0.00 "€"', "[$₺-41F]#,##0.00", "#,##0.00", '"$"#,##0_);\\("$"#,##0\\)'].map((_, i) => [`${i + 1}`, "Ali", "01.12.2026", 1500.5])]);
    ["[$$-409]#,##0.00", '#,##0.00 "€"', "[$₺-41F]#,##0.00", "#,##0.00", '"$"#,##0_);\\("$"#,##0\\)'].forEach((z, i) => { ws[`D${i + 2}`].z = z; });
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "S");
    const f = await parseTabular("x.xlsx", XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    if (!f.ok) throw new Error(f.error);
    expect(validateInvoiceRows(f.rows, guessInvoiceMapping(f.headers, "TRY"), "TRY").map((r) => [r.row?.totalMinor, r.row?.currency])).toEqual([[150_050, "USD"], [150_050, "EUR"], [150_050, "TRY"], [150_050, "TRY"], [150_050, "USD"]]);
  });
});
