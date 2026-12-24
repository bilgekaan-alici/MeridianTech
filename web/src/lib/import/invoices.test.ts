import { describe, expect, it } from "vitest";
import { guessInvoiceMapping, invoiceStatus, unclearTotal, missingInvoiceColumns, validateInvoiceRows, type InvoiceImportOptions } from "./invoices";

const map = guessInvoiceMapping(["Fatura No", "Müşteri", "Fatura Tarihi", "Vade Tarihi", "Toplam", "KDV", "Para birimi", "Ödenen", "Ödeme Tarihi"]);

describe("invoice import", () => {
  it("maps Turkish headers", () => {
    expect(map).toEqual({ number: "Fatura No", party: "Müşteri", issueDate: "Fatura Tarihi", dueDate: "Vade Tarihi", total: "Toplam", tax: "KDV", currency: "Para birimi", paidAmount: "Ödenen", paidOn: "Ödeme Tarihi" });
  });

  it("validates, defaults due date to +30 days and flags duplicates", () => {
    const rows = [
      { "Fatura No": "F-1", "Müşteri": "Ege Lojistik", "Fatura Tarihi": "01.11.2026", "Vade Tarihi": "", "Toplam": "120.000,00", "KDV": "20.000,00", "Para birimi": "", "Ödenen": "", "Ödeme Tarihi": "" },
      { "Fatura No": "F-1", "Müşteri": "Ege Lojistik", "Fatura Tarihi": "01.11.2026", "Vade Tarihi": "", "Toplam": "120.000,00", "KDV": "20.000,00", "Para birimi": "", "Ödenen": "", "Ödeme Tarihi": "" },
      { "Fatura No": "F-0", "Müşteri": "X", "Fatura Tarihi": "01.11.2026", "Vade Tarihi": "", "Toplam": "1", "KDV": "", "Para birimi": "", "Ödenen": "", "Ödeme Tarihi": "" },
    ];
    const r = validateInvoiceRows(rows, map, "TRY", ["f-0"]);
    expect(r[0].row).toMatchObject({ dueDate: "2026-12-01", totalMinor: 12_000_000, taxMinor: 2_000_000, currency: "TRY", paidMinor: 0, paidOn: null });
    expect(r[1].duplicate).toBe(true);
    expect(r[2].duplicate).toBe(true); // already in the workspace (case-insensitive)
  });

  it("rejects inconsistent rows", () => {
    const base = { "Fatura No": "F-9", "Müşteri": "X", "Fatura Tarihi": "10.11.2026", "Vade Tarihi": "", "Toplam": "100", "KDV": "", "Para birimi": "", "Ödenen": "", "Ödeme Tarihi": "" };
    const errs = (o: Record<string, string>) => validateInvoiceRows([{ ...base, ...o }], map, "TRY")[0].errors.join(" ");
    expect(errs({ "Vade Tarihi": "01.11.2026" })).toMatch(/before issue/);
    expect(errs({ "KDV": "150" })).toMatch(/invalid tax/);
    expect(errs({ "Ödenen": "200", "Ödeme Tarihi": "20.11.2026" })).toMatch(/paid amount/);
    expect(errs({ "Ödenen": "50" })).toMatch(/payment date required/);
    expect(errs({ "Toplam": "0" })).toMatch(/invalid total/);
    expect(errs({ "Para birimi": "JPY" })).toMatch(/unsupported currency/);
  });

  it("fills a plain list in only when asked, with numbers that stay the same", () => {
    const rows = [{ c: "Ali Ticaret", t: "12.500,00", d: "01.12.2026" }, { c: "Ali Ticaret", t: "12.500,00", d: "01.12.2026" }, { c: "Veli", t: "900,00", d: "20.02.2027" }], m = { party: "c", total: "t", dueDate: "d" }, opt = { plain: true, today: "2026-12-22" };
    expect(missingInvoiceColumns(m)).toEqual(["number", "issueDate"]);
    expect(missingInvoiceColumns(m, true)).toEqual([]);
    expect(missingInvoiceColumns({ party: "c", total: "t" }, true)).toEqual(["issueDate"]);
    expect(validateInvoiceRows(rows, m, "TRY").every((r) => r.errors.length)).toBe(true);
    const a = validateInvoiceRows(rows, m, "TRY", [], opt).map((r) => r.row!);
    expect(new Set(a.map((r) => r.number)).size).toBe(3);
    expect(a.map((r) => [r.issueDate, r.dueDate])).toEqual([["2026-11-01", "2026-12-01"], ["2026-11-01", "2026-12-01"], ["2026-12-22", "2027-02-20"]]);
    // Another order and another spelling of the name: still the same three invoices.
    const again = validateInvoiceRows([rows[2], { ...rows[0], c: "ALİ TİCARET" }, rows[1]], m, "TRY", a.map((r) => r.number), opt);
    expect(again.map((r) => r.duplicate)).toEqual([true, true, true]);
  });
  it("derives status from the paid amount", () => {
    expect(invoiceStatus({ totalMinor: 100, paidMinor: 0 })).toBe("open");
    expect(invoiceStatus({ totalMinor: 100, paidMinor: 40 })).toBe("partially_paid");
    expect(invoiceStatus({ totalMinor: 100, paidMinor: 100 })).toBe("paid");
  });

  it("recognises column names in capitals, with a star, and prefers the total with tax", () => {
    expect(guessInvoiceMapping(["MÜŞTERİ ÜNVANI *", "FATURA NUMARASI", "DÜZENLEME TARİHİ", "VADE TARİHİ", "ARA TOPLAM", "TOPLAM KDV", "TOPLAM", "GENEL TOPLAM", "KALAN TUTAR", "DÖVİZ CİNSİ", "DURUMU"])).toEqual({
      party: "MÜŞTERİ ÜNVANI *", number: "FATURA NUMARASI", issueDate: "DÜZENLEME TARİHİ", dueDate: "VADE TARİHİ", total: "GENEL TOPLAM", tax: "TOPLAM KDV", remaining: "KALAN TUTAR", currency: "DÖVİZ CİNSİ", status: "DURUMU" });
    expect(guessInvoiceMapping(["Ara Toplam", "Net Tutar", "KDV Hariç Toplam"]).total).toBeUndefined();
    expect(guessInvoiceMapping(["Fatura No", "Tutar (TL)"], "TRY").total).toBe("Tutar (TL)");
    expect(guessInvoiceMapping(["Fatura No", "Tutar (TL)"], "USD").total).toBeUndefined();
    expect(guessInvoiceMapping(["Fatura No", "Tutar (TL)", "Döviz"], "TRY").total).toBeUndefined();
    expect([unclearTotal("TOPLAM"), unclearTotal("Tutar (TL)"), unclearTotal("Genel Toplam")]).toEqual([true, true, false]);
  });

  const m = { number: "n", party: "p", issueDate: "i", dueDate: "d", total: "t", tax: "x", currency: "c", paidAmount: "o", remaining: "k", paidOn: "g", status: "s", type: "y" };
  const base = { n: "A-1", p: "Ege", i: "01.11.2026", d: "01.12.2026", t: "100,00" };
  const run = (rows: Record<string, string>[], o: InvoiceImportOptions = {}) => validateInvoiceRows(rows.map((r) => ({ ...base, ...r })), m, "TRY", [], o);

  it("reads TL as TRY, and the paid amount from what remains", () => {
    expect(run([{ c: "TL", k: "40,00", g: "05.12.2026" }])[0].row).toMatchObject({ currency: "TRY", paidMinor: 6000, paidOn: "2026-12-05" });
    expect(run([{ c: "Avro", k: "100,00" }])[0].row).toMatchObject({ currency: "EUR", paidMinor: 0, paidOn: null });
    expect(run([{ k: "100,01" }])[0].errors).toEqual(["invalid remaining amount (0 … total)"]);
    expect(run([{ o: "50,00", k: "40,00", g: "05.12.2026" }])[0].errors).toEqual(["paid and remaining amounts do not add up to the total"]);
  });

  it("uses the due date for a payment without a date only when asked, and never a future one", () => {
    expect(run([{ k: "0,00" }])[0].errors).toEqual(["payment date required when a paid amount is given"]);
    expect(run([{ k: "0,00" }], { paidOnDue: true, today: "2026-12-20" })[0].row?.paidOn).toBe("2026-12-01");
    expect(run([{ k: "0,00" }], { paidOnDue: true, today: "2026-11-15" })[0].row?.paidOn).toBe("2026-11-15");
    expect(run([{ k: "0,00", g: "bozuk" }], { paidOnDue: true })[0].errors).toContain("invalid payment date");
  });

  it("refuses cancelled, returned, draft and misplaced invoices", () => {
    const e = (r: Record<string, string>, o?: InvoiceImportOptions) => run([r], o)[0].errors;
    expect([e({ s: "İPTAL EDİLDİ" }), e({ y: "Satış İade" }), e({ s: "Taslak" }), e({ y: "Alış Faturası" }, { kind: "receivable" })]).toEqual([["cancelled invoice"], ["return invoice"], ["draft invoice"], ["purchase invoice among sales invoices"]]);
    expect([e({ y: "SATIS" }, { kind: "payable" }), e({ y: "Alış" }, { kind: "payable" }), e({ s: "Ödenmedi" })]).toEqual([[], [], []]);
  });

  it("understands a status word when the file has no amounts for it", () => {
    expect(run([{ s: "Ödendi", g: "05.12.2026" }])[0].row?.paidMinor).toBe(10000);
    expect(run([{ s: "Ödendi" }])[0].errors).toEqual(["payment date required when a paid amount is given"]);
    expect(run([{ s: "Kısmen Ödendi" }])[0].errors).toEqual(["partly paid, but the amount is missing"]);
  });

  it("never guesses when one invoice is on several rows", () => {
    const lines: Record<string, string>[] = [{ t: "100,00", x: "20,00" }, { t: "50,00", x: "10,00" }, { n: "A-2", t: "7,00" }];
    expect(run(lines).map((r) => r.errors)).toEqual([["same invoice number on several rows"], ["same invoice number on several rows"], []]);
    const sum = run(lines, { lines: "sum" });
    expect(sum.map((r) => [r.row?.totalMinor, r.row?.taxMinor, r.merged])).toEqual([[15000, 3000, undefined], [undefined, undefined, true], [700, 0, undefined]]);
    expect(run([{ t: "5,00" }, { t: "5,00" }], { lines: "sum" })[0].row?.totalMinor).toBe(1000);
    expect(run(lines, { lines: "repeat" })[0].errors).toEqual(["rows of this invoice contradict each other"]);
    expect(run([{ z: "0" }, { z: "1" }], { lines: "repeat" }).map((r) => [!!r.row, r.duplicate])).toEqual([[true, false], [true, true]]);
    expect(run([{ p: "Ege" }, { p: "Marmara" }], { lines: "sum" })[0].errors).toEqual(["rows of this invoice contradict each other"]);
    expect(run([{ t: "5,00" }, { t: "bozuk" }], { lines: "sum" })[0].row).toBeUndefined();
  });

  it("names invoices that continue on rows without a number, but not a total line at the end", () => {
    const more = { n: "", p: "", i: "", d: "", t: "50,00" };
    expect(run([{}, more, { n: "A-2" }]).map((r) => r.errors[0])).toEqual(["invoice continues on rows without a number", "missing invoice number", undefined]);
    expect(run([{}, { n: "A-2" }, more]).map((r) => r.errors[0])).toEqual([undefined, undefined, "missing invoice number"]);
  });
});
