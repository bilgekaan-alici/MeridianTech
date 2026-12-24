/**
 * What an import would do with a file, and why, before anything is saved. Everything is counted from the file and from the
 * same checks that the import itself runs; nothing is estimated. The report names rows by their line and never holds a
 * customer's name, an amount or a tax number, so it can be passed on when a file cannot be read.
 */
import { currencyIn, normHeader, withoutCode } from "./headers";
import { INVOICE_ALIASES, INVOICE_FIELDS, invoiceKey, missingInvoiceColumns, unclearTotal, type InvoiceImportOptions, type InvoiceMapping, type InvoiceRowResult } from "./invoices";
import type { ParsedFile } from "./parse-file";
import { isTaxId } from "./parties";
import { FIELDS, TRANSACTION_ALIASES, clean, dateKind, missingColumns, numberStyle, parseAmount, type DateKind, type Mapping, type RowResult } from "./transactions";

export const CHECK_VERSION = "import-check-v1";
export type ImportKind = "transactions" | "receivable" | "payable";
export type RowOutcome = "accepted" | "rejected" | "already_saved" | "repeated" | "merged";
/** Things the import filled in or took for granted in an accepted row. */
export type Assumption = "due_date_filled" | "currency_assumed" | "day_first_assumed" | "number_made" | "issue_date_made" | "payment_date_made" | "tax_id_left_out" | "tax_id_missing";
export interface CheckedRow { line: number; outcome: RowOutcome; reasons: string[]; assumptions: Assumption[] }
export type MeasureKey = "rows_read" | "dates_clear" | "amounts_clear" | "currency_named" | "party_named" | "tax_ids_valid" | "no_equal_rows";
export interface Measure { key: MeasureKey; good: number; of: number; weight: number }
export interface ImportCheck {
  version: typeof CHECK_VERSION; kind: ImportKind;
  file: { type: string; content: string; encoding: string | null; separator: string | null; bytes: number; headerLine: number; rows: number; columns: number };
  /** Only what is written in the file or its name. Reading a program's column names does not prove that the program made the file. */
  program: { name: string; seenIn: "file_name" | "above_columns" } | null;
  knownColumns: { known: number; of: number };
  columns: { field: string; column: string; how: "by_name" | "chosen"; filled: number }[];
  missingColumns: string[]; unusedColumns: { column: string; filled: number }[]; unclearTotal: string | null;
  dates: { field: string; column: string; kinds: Partial<Record<DateKind, number>>; order: "written_out" | "day_first_proven" | "day_first_assumed" | "month_first_suspected" }[];
  amounts: { style: "comma" | "dot" | "not_shown"; read: number; ambiguous: number; unreadable: number };
  currency: { inColumn: number; besideAmount: number; inColumnName: number; assumed: number };
  parties: { missing: number; taxIdColumn: boolean; taxIds: number; invalidTaxIds: number };
  unknownStatuses: { word: string; rows: number }[];
  equalRows: number; repeatedNumbers: number;
  outcomes: Record<RowOutcome, number>; reasons: { reason: string; rows: number }[]; assumptions: { assumption: Assumption; rows: number }[];
  quality: { score: number | null; measures: Measure[] };
  rows: CheckedRow[];
}

/** Turkish programs and banks whose name may stand above the table or in the file's name. */
const PROGRAMS = ["Paraşüt", "Logo", "Mikro", "Netsis", "Luca", "Zirve", "ETA", "Nebim", "Akınsoft", "Bizim Hesap", "KolayBi", "Uyumsoft", "Foriba", "Vega", "Orka", "Datasoft", "İşbaşı",
  "Ziraat Bankası", "Vakıfbank", "Halkbank", "Garanti BBVA", "Akbank", "Yapı Kredi", "İş Bankası", "QNB", "DenizBank", "TEB", "Kuveyt Türk", "Albaraka", "Enpara", "ING"];
function programOf(name: string, above: string[]): ImportCheck["program"] {
  const has = (text: string, p: string) => ` ${normHeader(text)} `.includes(` ${normHeader(p)} `);
  for (const p of PROGRAMS) if (above.some((l) => has(l, p))) return { name: p, seenIn: "above_columns" };
  for (const p of PROGRAMS) if (has(name.replace(/\.[^.]+$/, ""), p)) return { name: p, seenIn: "file_name" };
  return null;
}

const STATUS = /odendi|odenmedi|odenecek|tahsil|bekl|acik|kapali|kapandi|vade|gecik|kismen|kismi|onay|gonder|basarili|kabul|iptal|redd|iade|taslak|proforma|satis|alis|gider|e fatura|e arsiv|ticari|temel|fatura|paid|unpaid|open|closed|due|overdue|partial|partly|void|cancel|return|credit note|draft|sent|approved|purchase|sales/;

export interface DiagnoseInput {
  name: string; bytes: number; parsed: Extract<ParsedFile, { ok: true }>; kind: ImportKind; map: Mapping & InvoiceMapping;
  results: (RowResult | InvoiceRowResult)[]; existingNumbers?: string[]; options?: InvoiceImportOptions;
}

export function diagnose({ name, bytes, parsed, kind, map, results, existingNumbers = [], options = {} }: DiagnoseInput): ImportCheck {
  const { rows, headers, lines } = parsed, tx = kind === "transactions", chosen = map as Record<string, string | undefined>;
  const fields: readonly string[] = tx ? FIELDS : INVOICE_FIELDS, aliases = (tx ? TRANSACTION_ALIASES : INVOICE_ALIASES) as Record<string, string[]>;
  const at = (r: Record<string, unknown>, f: string) => (chosen[f] ? clean(r[chosen[f]!]) : null), filled = (h: string) => rows.filter((r) => clean(r[h])).length;
  const money = tx ? ["amount", "debit", "credit", "balance"] : ["total", "tax", "paidAmount", "remaining"], dateFields = tx ? ["date"] : ["issueDate", "dueDate", "paidOn"];

  const style = numberStyle(rows.flatMap((r) => money.map((f) => { const v = at(r, f); return v ? withoutCode(v) : null; })));
  const amounts = { style: style ?? "not_shown" as const, read: 0, ambiguous: 0, unreadable: 0 }, clearAmounts = new Set<number>();
  rows.forEach((r, i) => {
    const vs = money.flatMap((f) => { const v = at(r, f); return v ? [withoutCode(v)] : []; });
    let clear = vs.length > 0;
    for (const v of vs) if (parseAmount(v, style) !== null) amounts.read++; else { clear = false; if (parseAmount(v, "comma") !== parseAmount(v, "dot")) amounts.ambiguous++; else amounts.unreadable++; }
    if (clear) clearAmounts.add(i);
  });

  const unclearDates = new Set<number>(), assumedDates = new Set<number>();
  const dates = dateFields.filter((f) => chosen[f]).map((f) => {
    const kinds: Partial<Record<DateKind, number>> = {}, of = rows.map((r) => { const v = at(r, f); return v ? dateKind(v) : null; });
    for (const k of of) if (k) kinds[k] = (kinds[k] ?? 0) + 1;
    const order = kinds.month_first ? "month_first_suspected" as const : !kinds.either ? "written_out" as const : kinds.day_first ? "day_first_proven" as const : "day_first_assumed" as const;
    of.forEach((k, i) => { if (k === "unreadable" || k === "month_first" || (k === "either" && order !== "day_first_proven")) unclearDates.add(i); if (k === "either" && order === "day_first_assumed") assumedDates.add(i); });
    return { field: f, column: chosen[f]!, kinds, order };
  });
  rows.forEach((r, i) => { if (!dateFields.some((f) => at(r, f))) unclearDates.add(i); });

  const mainAmount = tx ? chosen.amount ?? chosen.debit ?? chosen.credit : chosen.total, currency = { inColumn: 0, besideAmount: 0, inColumnName: 0, assumed: 0 }, assumedCurrency = new Set<number>();
  rows.forEach((r, i) => {
    const written = money.map((f) => at(r, f));
    if (!written.some(Boolean)) return;
    if (at(r, "currency")) currency.inColumn++; else if (written.some((v) => currencyIn(v))) currency.besideAmount++; else if (currencyIn(mainAmount)) currency.inColumnName++; else { currency.assumed++; assumedCurrency.add(i); }
  });

  const partyField = tx ? ["counterparty", "description"] : ["party"], noParty = rows.filter((r) => !partyField.some((f) => at(r, f))).length;
  const taxes = tx || !chosen.taxId ? [] : rows.map((r) => at(r, "taxId")), written = taxes.filter(Boolean), invalid = written.filter((x) => !isTaxId(x!)).length;
  const words = new Map<string, number>();
  if (!tx) for (const r of rows) { const w = normHeader(at(r, "status") ?? ""); if (w && !STATUS.test(w)) words.set(w.slice(0, 30), (words.get(w.slice(0, 30)) ?? 0) + 1); }

  const whole = new Map<string, number>(), numbers = new Map<string, number>(), saved = new Set(existingNumbers.map(invoiceKey));
  for (const r of rows) { const k = JSON.stringify(Object.values(r)); whole.set(k, (whole.get(k) ?? 0) + 1); }
  if (!tx) for (const r of rows) { const n = at(r, "number"); if (n) numbers.set(invoiceKey(n), (numbers.get(invoiceKey(n)) ?? 0) + 1); }

  const checked: CheckedRow[] = results.map((r) => {
    const rec = rows[r.index], inv = r as InvoiceRowResult, bank = r as RowResult, assumptions: Assumption[] = [];
    const outcome: RowOutcome = r.errors.length ? "rejected" : inv.merged ? "merged" : !r.duplicate ? "accepted" : (tx ? bank.repeat : !saved.has(invoiceKey(inv.row!.number))) ? "repeated" : "already_saved";
    if (outcome === "accepted") {
      if (assumedDates.has(r.index)) assumptions.push("day_first_assumed");
      if (assumedCurrency.has(r.index)) assumptions.push("currency_assumed");
      if (!tx) {
        if (!at(rec, "dueDate")) assumptions.push("due_date_filled");
        if (options.plain && !chosen.number) assumptions.push("number_made");
        if (options.plain && !chosen.issueDate) assumptions.push("issue_date_made");
        if (inv.row!.paidMinor > 0 && !at(rec, "paidOn")) assumptions.push("payment_date_made");
        const tax = at(rec, "taxId");
        if (!tax) assumptions.push("tax_id_missing"); else if (!isTaxId(tax)) assumptions.push("tax_id_left_out");
      }
    }
    return { line: lines[r.index] ?? r.index + 1, outcome, reasons: r.errors, assumptions };
  });
  const count = <T extends string>(xs: T[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<T, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const outcomes = { accepted: 0, rejected: 0, already_saved: 0, repeated: 0, merged: 0 };
  for (const r of checked) outcomes[r.outcome]++;

  const n = rows.length, equalRows = [...whole.values()].reduce((s, k) => s + k - 1, 0);
  const measures: Measure[] = [
    { key: "rows_read", good: n - outcomes.rejected, of: n, weight: 40 }, { key: "dates_clear", good: n - unclearDates.size, of: n, weight: 15 }, { key: "amounts_clear", good: clearAmounts.size, of: n, weight: 15 },
    { key: "currency_named", good: currency.inColumn + currency.besideAmount + currency.inColumnName, of: n, weight: 10 }, { key: "party_named", good: n - noParty, of: n, weight: 10 },
    { key: "no_equal_rows", good: n - equalRows, of: n, weight: 5 }, ...(taxes.length ? [{ key: "tax_ids_valid" as const, good: written.length - invalid, of: n, weight: 5 }] : []),
  ];
  const used = headers.filter((h) => Object.values(chosen).includes(h)), known = new Set(Object.values(aliases).flat().map(normHeader));
  return {
    version: CHECK_VERSION, kind,
    file: { type: parsed.ext, content: parsed.source.content, encoding: parsed.source.encoding, separator: parsed.source.separator, bytes, headerLine: parsed.headerRow, rows: n, columns: headers.length },
    program: programOf(name, parsed.source.above), knownColumns: { known: headers.filter((h) => known.has(normHeader(h))).length, of: headers.length },
    columns: fields.filter((f) => chosen[f]).map((f) => ({ field: f, column: chosen[f]!, how: aliases[f].map(normHeader).some((a) => normHeader(chosen[f]!) === a || normHeader(chosen[f]!).startsWith(`${a} `)) ? "by_name" : "chosen", filled: filled(chosen[f]!) })),
    missingColumns: tx ? missingColumns(map) : missingInvoiceColumns(map, options.plain), unusedColumns: headers.filter((h) => !used.includes(h)).map((h) => ({ column: h, filled: filled(h) })),
    unclearTotal: !tx && unclearTotal(map.total) ? map.total! : null,
    dates, amounts, currency, parties: { missing: noParty, taxIdColumn: !tx && !!chosen.taxId, taxIds: written.length, invalidTaxIds: invalid },
    unknownStatuses: [...words].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([word, k]) => ({ word, rows: k })),
    equalRows, repeatedNumbers: [...numbers.values()].filter((k) => k > 1).length,
    outcomes, reasons: count(checked.flatMap((r) => r.reasons)).map(([reason, k]) => ({ reason, rows: k })), assumptions: count(checked.flatMap((r) => r.assumptions)).map(([assumption, k]) => ({ assumption, rows: k })),
    quality: { score: qualityScore(measures), measures }, rows: checked,
  };
}

/** The weighted mean of the shares, rounded down, so that 100 means nothing was found. null without rows. */
export function qualityScore(measures: readonly Measure[]): number | null {
  const used = measures.filter((m) => m.of > 0), weight = used.reduce((s, m) => s + m.weight, 0);
  return weight ? Math.floor((used.reduce((s, m) => s + (m.weight * m.good) / m.of, 0) / weight) * 100 + 1e-9) : null;
}

/** One line per row of the file, for Excel. `text` turns codes into the reader's language. */
export function checkCsv(c: ImportCheck, head: [string, string, string, string], text: { outcome: (o: RowOutcome) => string; reason: (r: string) => string; assumption: (a: Assumption) => string }): string {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return "\uFEFF" + [head.map(q).join(";"), ...c.rows.map((r) => [String(r.line), q(text.outcome(r.outcome)), q(r.reasons.map(text.reason).join(", ")), q(r.assumptions.map(text.assumption).join(", "))].join(";"))].join("\r\n") + "\r\n";
}
