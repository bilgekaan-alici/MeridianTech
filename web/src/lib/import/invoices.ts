/**
 * Invoice import (receivables or payables): column mapping, validation and
 * duplicate detection by invoice number. Pure functions — used by the browser
 * preview AND re-run on the server before anything is written.
 */
import { z } from "zod";
import { CURRENCIES, type Currency } from "../finance/types";
import { addDays, isValidISODate } from "../finance/dates";
import { matchHeaders, normHeader, rowCurrency, withoutCode } from "./headers";
import { isTaxId, partyKey } from "./parties";
import { clean, dateKind, monthFirst, numberStyle, parseAmount, parseDate, safeText } from "./transactions";

export const INVOICE_FIELDS = ["number", "party", "issueDate", "dueDate", "total", "tax", "currency", "paidAmount", "remaining", "paidOn", "status", "type", "taxId"] as const;
export type InvoiceField = (typeof INVOICE_FIELDS)[number];
export type InvoiceMapping = Partial<Record<InvoiceField, string>>;
export const INVOICE_REQUIRED: InvoiceField[] = ["number", "party", "issueDate", "total"];
export const DEFAULT_TERMS_DAYS = 30;

/** Best name first. Names that can mean the amount without tax ("ara toplam", "net tutar") are left out on purpose. */
export const INVOICE_ALIASES: Record<InvoiceField, string[]> = {
  number: ["fatura numarası", "fatura no", "fatura belge no", "belge numarası", "belge no", "evrak numarası", "evrak no", "fiş no", "çek no", "invoice number", "invoice no", "invoice", "number", "fatura", "no"],
  party: ["müşteri / tedarikçi", "müşteri ünvanı", "müşteri adı", "müşteri", "tedarikçi ünvanı", "tedarikçi adı", "tedarikçi", "cari hesap ünvanı", "cari ünvanı", "cari ünvan", "cari hesap adı", "cari adı", "cari hesap", "cari",
    "firma ünvanı", "firma adı", "firma", "alıcı ünvanı", "satıcı ünvanı", "ünvanı", "ünvan", "müşteri ismi", "firma ismi", "cari ismi", "cari isim", "cari ünvanı 1", "borçlu", "keşideci", "ad soyad", "adı soyadı", "isim", "customer", "supplier", "vendor", "client", "party", "counterparty"],
  issueDate: ["fatura tarihi", "düzenleme tarihi", "düzenlenme tarihi", "belge tarihi", "evrak tarihi", "fiş tarihi", "kesim tarihi", "tarih", "issue date", "invoice date", "date"],
  dueDate: ["vade tarihi", "son ödeme tarihi", "vade", "vadesi", "vade günü", "son ödeme günü", "due date", "due"],
  total: ["genel toplam", "kdv dahil toplam", "toplam (kdv dahil)", "toplam tutar (kdv dahil)", "kdv dahil tutar", "tutar (kdv dahil)", "vergiler dahil toplam tutar", "vergiler dahil toplam", "ödenecek tutar", "fatura toplamı", "fatura tutarı", "fatura bedeli", "toplam tutar", "toplam", "tutar", "tutarı", "meblağ", "bedel", "alacak tutarı", "borç tutarı", "alacak", "borç",
    "grand total", "total", "gross", "amount"],
  tax: ["toplam kdv", "kdv toplamı", "kdv tutarı", "hesaplanan kdv", "kdv", "vergi tutarı", "vergi", "tax", "vat"],
  currency: ["para birimi", "döviz cinsi", "döviz türü", "döviz kodu", "döviz", "currency", "ccy"],
  paidAmount: ["ödenen tutar", "tahsil edilen tutar", "tahsil edilen", "toplam ödenen", "ödenen", "tahsilat tutarı", "tahsilat", "paid amount", "amount paid", "paid"],
  remaining: ["kalan tutar", "kalan meblağ", "kalan bakiye", "kalan borç", "kalan alacak", "kalan", "ödenmemiş tutar", "açık tutar", "bakiye", "remaining", "amount due", "outstanding", "balance"],
  paidOn: ["ödeme tarihi", "tahsilat tarihi", "paid on", "payment date", "paid date"],
  status: ["fatura durumu", "belge durumu", "durumu", "durum", "status"],
  taxId: ["vergi numarası", "vergi no", "vkn", "vkn/tckn", "vkn tckn", "tckn", "vergi kimlik no", "vergi kimlik numarası", "vergi no / tc kimlik no", "vergi/tc kimlik no", "tax id", "tax number", "vat number"],
  type: ["fatura türü", "fatura tipi", "belge türü", "belge tipi", "fiş türü", "tür", "tip", "type"],
};

export function guessInvoiceMapping(headers: string[], base?: Currency): InvoiceMapping {
  const m = matchHeaders(headers, INVOICE_ALIASES, INVOICE_FIELDS), out = base === "TRY" && !m.currency ? matchHeaders(headers, INVOICE_ALIASES, INVOICE_FIELDS, true) : m;
  // Both "Borç" and "Alacak" means an account statement: which one is the invoice is for a person to say.
  const names = headers.map(normHeader), side = /^(borc|alacak)( tutari)?( tl)?$/;
  if (out.total && side.test(normHeader(out.total)) && names.some((n) => n.startsWith("borc")) && names.some((n) => n.startsWith("alacak"))) delete out.total;
  return out;
}

/** True when the chosen name does not say whether the amount includes tax, so a person has to look. */
export const unclearTotal = (header: string | undefined) => !!header && ["toplam", "tutar", "tutari", "meblag", "bedel", "toplam tutar", "total", "amount"].includes(normHeader(header).replace(/ (tl|try)$/, ""));

export const InvoiceRowSchema = z.object({
  number: z.string().min(1).max(60),
  party: z.string().min(1).max(200),
  issueDate: z.string().refine(isValidISODate),
  dueDate: z.string().refine(isValidISODate),
  currency: z.enum(CURRENCIES),
  totalMinor: z.number().int().positive().max(1e13),
  taxMinor: z.number().int().min(0),
  paidMinor: z.number().int().min(0),
  paidOn: z.string().refine(isValidISODate).nullable(),
  /** Only a number with right check digits; the import never saves another one. */
  taxId: z.string().refine(isTaxId).optional(),
});
export type InvoiceRow = z.infer<typeof InvoiceRowSchema>;

/** `merged`: a further line of an invoice whose lines were added up; the amount is in the first one. */
export interface InvoiceRowResult { index: number; row?: InvoiceRow; errors: string[]; duplicate: boolean; merged?: boolean }

/** Answers only the person importing can give. Without them the rows in question are refused, never guessed. */
export interface InvoiceImportOptions {
  kind?: "receivable" | "payable";
  /** One invoice on several rows: "sum" adds the rows up, "repeat" means each row repeats the whole total. */
  lines?: "sum" | "repeat";
  /** Use the due date (at the latest today) when a paid amount has no payment date. */
  paidOnDue?: boolean;
  /** A plain list without invoice numbers or invoice dates: they are filled in (see `fillPlainList`). */
  plain?: boolean;
  today?: string;
}

/** Columns still needed. A plain list can do without a number, and without an invoice date when it has a due date. */
export const missingInvoiceColumns = (map: InvoiceMapping, plain = false): InvoiceField[] =>
  INVOICE_REQUIRED.filter((f) => !map[f] && !(plain && (f === "number" || (f === "issueDate" && map.dueDate))));

const NUMBER_COLUMN = "#number", ISSUED_COLUMN = "#issued";
const shortHash = (s: string) => { let h = 5381; for (const c of s) h = (h * 33 + c.codePointAt(0)!) % 36 ** 6; return h.toString(36).toUpperCase().padStart(6, "0"); };

/**
 * Many small companies keep "customer, amount, due date" and nothing else. The number is made from exactly these three, so the
 * same list imported again adds nothing; equal rows get #2, #3. The invoice date is taken as 30 days before the due date
 * (the usual term, the other way round) and at the latest today.
 */
function fillPlainList(records: Record<string, unknown>[], map: InvoiceMapping, base: Currency, today: string): { records: Record<string, unknown>[]; map: InvoiceMapping } {
  const val = (r: Record<string, unknown>, f: InvoiceField) => (map[f] ? clean(r[map[f]!]) : null), used = new Map<string, number>();
  const style = numberStyle(records.map((r) => withoutCode(val(r, "total") ?? "")));
  const out = records.map((r, i) => {
    const party = val(r, "party"), total = val(r, "total"), d = val(r, "dueDate") ?? val(r, "issueDate"), day = d ? parseDate(d) : null, add: Record<string, unknown> = {};
    if (!map.number && party && total && day) {
      const n = `L-${day.replace(/-/g, "")}-${shortHash(`${partyKey(party)}|${parseAmount(withoutCode(total), style)}|${rowCurrency(val(r, "currency"), [total], map.total, base)}`)}`, k = (used.get(n) ?? 0) + 1;
      used.set(n, k); add[NUMBER_COLUMN] = k === 1 ? n : `${n}#${k}`;
    }
    else if (!map.number) add[NUMBER_COLUMN] = `L-?${i + 1}`; // refused below for what is missing, not for its number
    if (!map.issueDate && day) { const i = addDays(day, -DEFAULT_TERMS_DAYS); add[ISSUED_COLUMN] = i < today ? i : today; }
    return { ...r, ...add };
  });
  return { records: out, map: { ...map, number: map.number ?? NUMBER_COLUMN, issueDate: map.issueDate ?? (map.dueDate ? ISSUED_COLUMN : undefined) } };
}

/** Rows that share an invoice number but are not the same row twice, and rows of amounts without any number between invoices. */
function splitInvoices(records: Record<string, unknown>[], map: InvoiceMapping, sum: boolean): { groups: Map<string, number[]>; unnumbered: Set<string> } {
  const val = (i: number, f: InvoiceField) => (map[f] ? clean(records[i][map[f]!]) : null);
  const all = new Map<string, number[]>(), loose = new Map<string, number>();
  let last: string | null = null, lastNumbered = -1;
  records.forEach((_, i) => {
    const n = val(i, "number");
    if (n) { last = invoiceKey(n); lastNumbered = i; all.set(last, [...(all.get(last) ?? []), i]); }
    else if (last && val(i, "total") && !val(i, "party") && !val(i, "issueDate")) loose.set(last, Math.max(loose.get(last) ?? -1, i));
  });
  // One such row at the very end is a total line of the report; between invoices they are lines of an invoice.
  const inside = [...loose.values()].some((i) => i < lastNumbered);
  const groups = new Map([...all].filter(([, rows]) => rows.length > 1 && (sum || new Set(rows.map((i) => JSON.stringify(Object.values(records[i])))).size > 1)));
  return { groups, unnumbered: new Set(inside ? loose.keys() : []) };
}

export const invoiceKey = (number: string) => number.trim().toLowerCase();

export function invoiceStatus(r: Pick<InvoiceRow, "totalMinor" | "paidMinor">): "open" | "partially_paid" | "paid" {
  return r.paidMinor >= r.totalMinor ? "paid" : r.paidMinor > 0 ? "partially_paid" : "open";
}

export function validateInvoiceRows(raw: Record<string, unknown>[], given: InvoiceMapping, defaultCurrency: Currency, existingNumbers: string[] = [], options: InvoiceImportOptions = {}): InvoiceRowResult[] {
  const { records, map } = options.plain ? fillPlainList(raw, given, defaultCurrency, options.today ?? new Date().toISOString().slice(0, 10)) : { records: raw, map: given };
  const { groups, unnumbered } = splitInvoices(records, map, options.lines === "sum");
  const seen = new Set(existingNumbers.map(invoiceKey));
  const written = (r: Record<string, unknown>, f: InvoiceField) => (map[f] ? clean(r[map[f]!]) : null), MONEY = ["total", "tax", "paidAmount", "remaining"] as const;
  const value = (r: Record<string, unknown>, f: InvoiceField) => { const v = written(r, f); return v && (MONEY as readonly string[]).includes(f) ? withoutCode(v) : v; };
  const style = numberStyle(records.flatMap((r) => MONEY.map((f) => value(r, f))));
  const DATES = ["issueDate", "dueDate", "paidOn"] as const, american = monthFirst(raw.flatMap((r) => DATES.map((f) => (given[f] ? clean(r[given[f]!]) : null))));
  // One name with two tax numbers in one file is two companies: nobody can tell from the name alone which one a row means.
  const numbersOf = new Map<string, Set<string>>();
  for (const r of records) { const p = value(r, "party"), x = value(r, "taxId"); if (p && x && isTaxId(x)) numbersOf.set(partyKey(p), (numbersOf.get(partyKey(p)) ?? new Set()).add(x)); }
  return records.map((rec, index) => {
    const errors: string[] = [];
    const get = (f: InvoiceField) => value(rec, f);
    const number = get("number");
    if (!number) errors.push("missing invoice number");
    const party = get("party");
    if (!party) errors.push("missing customer/supplier");
    if (party && (numbersOf.get(partyKey(party))?.size ?? 0) > 1) errors.push("one name with two tax numbers");
    if (american && DATES.some((f) => given[f] && dateKind(clean(rec[given[f]!]) ?? "") === "either")) errors.push("ambiguous date");
    const i = get("issueDate"); const issue = i ? parseDate(i) : null;
    if (!issue && map.issueDate === ISSUED_COLUMN) { if (!get("dueDate")) errors.push("invalid due date"); }
    else if (!issue) errors.push("invalid issue date (use YYYY-MM-DD or DD.MM.YYYY)");
    const d = get("dueDate"); let due = d ? parseDate(d) : null;
    if (d && !due) errors.push("invalid due date");
    if (!d && issue) due = addDays(issue, DEFAULT_TERMS_DAYS);
    if (issue && due && due < issue) errors.push("due date is before issue date");
    const key = number ? invoiceKey(number) : null;
    const group = key ? groups.get(key) : undefined;
    const add = group && options.lines === "sum" ? group : null;
    if (group && !options.lines) errors.push("same invoice number on several rows");
    if (key && unnumbered.has(key)) errors.push("invoice continues on rows without a number");
    if (group) for (const f of ["party", "issueDate", "dueDate", "currency", "paidAmount", "remaining", "paidOn", ...(options.lines === "repeat" ? ["total", "tax"] as const : [])] as const) {
      if (map[f] && new Set(group.map((x) => clean(records[x][map[f]!]))).size > 1) { errors.push("rows of this invoice contradict each other"); break; }
    }
    if (add && add[0] !== index && !errors.length) return { index, errors: [], duplicate: false, merged: true };
    /** The amount of this row, or of all rows of the invoice. null when one of them cannot be read. */
    const amount = (f: "total" | "tax") => {
      const xs = (add ?? [index]).map((x) => { const v = value(records[x], f); return v ? parseAmount(v, style) : f === "tax" ? 0 : null; });
      return xs.includes(null) ? null : xs.reduce<number>((a, b) => a + b!, 0);
    };
    const total = amount("total");
    if (total === null || total <= 0) errors.push("invalid total (must be > 0)");
    const tax = amount("tax");
    if (tax === null || tax < 0 || (total !== null && tax > total)) errors.push("invalid tax");
    const pa = get("paidAmount"), re = get("remaining"); let paid = pa ? parseAmount(pa, style) : 0;
    if (re && total !== null) {
      const left = parseAmount(re, style);
      if (left === null || left < 0 || left > total) errors.push("invalid remaining amount (0 … total)");
      else if (!pa) paid = total - left;
      else if (paid !== null && paid + left !== total) errors.push("paid and remaining amounts do not add up to the total");
    }
    if (paid === null || paid < 0 || (total !== null && paid > total)) errors.push("invalid paid amount (0 … total)");
    if (!pa && !re && total !== null) {
      // No amounts, only a word: "Ödendi" means the whole total, "Kısmen ödendi" does not say how much.
      const st = normHeader(get("status") ?? "");
      if (/kismen|kismi|partial|partly/.test(st)) errors.push("partly paid, but the amount is missing");
      else if (/^(odendi|tahsil edildi|paid)$/.test(st)) paid = total;
    }
    const po = get("paidOn"); let paidOn = po ? parseDate(po) : null;
    if (po && !paidOn) errors.push("invalid payment date");
    if ((paid ?? 0) > 0 && !po && options.paidOnDue && issue && due) {
      const today = options.today ?? new Date().toISOString().slice(0, 10);
      paidOn = due > today ? (issue > today ? issue : today) : due;
    }
    if ((paid ?? 0) > 0 && !paidOn) errors.push("payment date required when a paid amount is given");
    const c = rowCurrency(get("currency"), MONEY.map((f) => written(rec, f)), map.total, defaultCurrency);
    if (c === "conflict") errors.push("currency and amount contradict each other");
    else if (!(CURRENCIES as readonly string[]).includes(c)) errors.push(`unsupported currency ${c}`);
    const words = normHeader(`${get("status") ?? ""} ${get("type") ?? ""}`);
    if (/\b(iptal|redded|void|voided|cancell?ed)/.test(words)) errors.push("cancelled invoice");
    else if (/\b(iade|return|credit note)/.test(words)) errors.push("return invoice");
    else if (/\b(taslak|draft|proforma)/.test(words)) errors.push("draft invoice");
    else if (options.kind === "receivable" && /\b(alis|satin alma|gider|purchase)/.test(normHeader(get("type") ?? ""))) errors.push("purchase invoice among sales invoices");
    if (errors.length) return { index, errors, duplicate: false };
    const parsed = InvoiceRowSchema.safeParse({
      number: number!.slice(0, 60), party: safeText(party)!.slice(0, 200), issueDate: issue, dueDate: due, currency: c,
      totalMinor: total, taxMinor: tax, paidMinor: paid, paidOn: (paid ?? 0) > 0 ? paidOn : null, ...(isTaxId(get("taxId") ?? "") ? { taxId: get("taxId") } : {}),
    });
    if (!parsed.success) return { index, errors: parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`), duplicate: false };
    const k = invoiceKey(parsed.data.number);
    const duplicate = seen.has(k);
    seen.add(k);
    return { index, row: parsed.data, errors: [], duplicate };
  });
}
