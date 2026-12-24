/**
 * "Try it with your own file": the collection list from one invoice file, without an account. Everything here runs in the
 * browser; the file and its rows are never sent anywhere. Same parser, checks and points as in the app, so the list a
 * company sees here is the list it gets after signing up.
 */
import { addDays } from "../finance/dates";
import { prioritizeCollections, type CollectionItem } from "../collections/priority";
import { AGING_BUCKETS, agingBucket, makeCtx, openItems, type AgingBucket } from "../finance/engine";
import type { Currency, Customer, Invoice, ISODate, Payment, Workspace } from "../finance/types";
import { DEFAULT_TERMS_DAYS, validateInvoiceRows, type InvoiceImportOptions, type InvoiceMapping, type InvoiceRow } from "../import/invoices";
import { samePartyNames } from "../import/parties";
import { normHeader, withoutCode } from "../import/headers";
import { parseAmount, parseDate } from "../import/transactions";

type Records = Record<string, unknown>[];

/** What a plain list must have. A number, an invoice date and a total are filled from what is there. */
export function missingForTry(map: InvoiceMapping): ("party" | "total" | "dueDate")[] {
  return [...(map.party ? [] : ["party" as const]), ...(map.total || map.remaining ? [] : ["total" as const]), ...(map.dueDate || map.issueDate ? [] : ["dueDate" as const])];
}

/** A list that says how many days late a debt is instead of when it was due: the due date is counted back from today. */
export function dueFromDays(headers: string[], records: Records, today: string, name: string): { headers: string[]; records: Records; due: string } | null {
  const col = headers.find((h) => /^(gecikme|geciken|gecikilen) (gun|gunu|gun sayisi|suresi|suresi gun)$|^(days (late|overdue|past due)|overdue days)$/.test(normHeader(h)));
  if (!col || headers.includes(name)) return null;
  const days = (r: Record<string, unknown>) => /^(-?\d{1,4})( gün| days?)?$/i.exec(String(r[col] ?? "").trim())?.[1];
  if (!records.some(days)) return null;
  return { headers: [...headers, name], due: name, records: records.map((r) => { const d = days(r); return { ...r, [name]: d === undefined ? "" : addDays(today, -Number(d)) }; }) };
}

/**
 * For a list without column names: the only column of dates is the due date, the only column of amounts the amount and the
 * only column of words the customer. With two of a kind nothing is guessed. The reader is asked to look at the choice.
 */
export function guessByContent(headers: string[], records: Records): InvoiceMapping {
  const rows = records.slice(0, 50), is = { date: (s: string) => !!parseDate(s), amount: (s: string) => !parseDate(s) && (parseAmount(withoutCode(s), "comma") ?? parseAmount(withoutCode(s), "dot")) !== null, words: (s: string) => /\p{L}{2}/u.test(s) && !parseDate(s) };
  const only = (test: (s: string) => boolean) => {
    const hits = headers.filter((h) => { const v = rows.map((r) => String(r[h] ?? "").trim()).filter(Boolean); return v.length > 0 && v.filter(test).length >= v.length * 0.8; });
    return hits.length === 1 ? hits[0] : undefined;
  };
  return { party: only((s) => is.words(s) && !is.amount(s)), total: only(is.amount), dueDate: only(is.date) };
}

/** Without a total the open amount is the total. Numbers and invoice dates are filled in by the import (`plain`). */
const prepare = (map: InvoiceMapping): InvoiceMapping => (map.total ? map : { ...map, total: map.remaining, remaining: undefined, paidAmount: undefined, paidOn: undefined, tax: undefined });

export interface TryRow extends InvoiceRow { /** Paid, but the file does not say when. */ paidDateMissing: boolean }
export interface TryResult { rows: TryRow[]; rejected: { line: number; errors: string[] }[]; duplicates: number; assumedTerms: boolean; needsLines: boolean }

const NO_DATE = "payment date required";

export function readRows(records: Records, map: InvoiceMapping, lines: number[], base: Currency, today: ISODate, answer?: InvoiceImportOptions["lines"]): TryResult {
  const m = prepare(map), opt: InvoiceImportOptions = { kind: "receivable", lines: answer, plain: true, today };
  const strict = validateInvoiceRows(records, m, base, [], opt), read = validateInvoiceRows(records, m, base, [], { ...opt, paidOnDue: true });
  return {
    rows: read.flatMap((r, i) => (r.row && !r.duplicate ? [{ ...r.row, paidDateMissing: strict[i].errors.some((e) => e.startsWith(NO_DATE)) }] : [])),
    rejected: read.filter((r) => r.errors.length).map((r) => ({ line: lines[r.index] ?? r.index + 1, errors: r.errors })),
    duplicates: read.filter((r) => r.duplicate).length,
    assumedTerms: !m.dueDate,
    needsLines: !!answer || strict.some((r) => r.errors.includes("same invoice number on several rows")),
  };
}

/** The currency of most invoices; the others are listed in their own currency, never converted without a rate. */
export function mainCurrency(rows: readonly InvoiceRow[], fallback: Currency): Currency {
  const n = new Map<Currency, number>();
  for (const r of rows) n.set(r.currency, (n.get(r.currency) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
}

/** `nameOf` replaces every customer name, for a list that can be shown to somebody else. */
export function toWorkspace(rows: readonly TryRow[], base: Currency, today: ISODate, nameOf?: (n: number) => string): Workspace {
  const spelling = samePartyNames(rows.map((r) => r.party), []), ids = new Map<string, string>();
  for (const s of spelling.values()) if (!ids.has(s)) ids.set(s, `c${ids.size + 1}`);
  const customers: Customer[] = [...ids].map(([name, id], i) => ({ id, name: nameOf ? nameOf(i + 1) : name, country: null, defaultCurrency: null, paymentTermsDays: DEFAULT_TERMS_DAYS }));
  const invoices: Invoice[] = [], payments: Payment[] = [];
  rows.forEach((r, i) => {
    // Paid at an unknown time: it owes nothing, and it must not count as "paid on time" in the customer's history.
    if (r.paidDateMissing && r.paidMinor >= r.totalMinor) return;
    const id = `i${i + 1}`;
    invoices.push({ id, kind: "receivable", number: nameOf ? `F-${i + 1}` : r.number, customerId: ids.get(spelling.get(r.party)!)!, supplierId: null, issueDate: r.issueDate < today ? r.issueDate : today, dueDate: r.dueDate, currency: r.currency,
      subtotalMinor: r.totalMinor - r.taxMinor, taxMinor: r.taxMinor, totalMinor: r.totalMinor, status: r.paidMinor >= r.totalMinor ? "paid" : r.paidMinor > 0 ? "partially_paid" : "open" });
    if (r.paidMinor > 0) payments.push({ id: `p${i + 1}`, invoiceId: id, paidOn: r.paidDateMissing || r.paidOn! > today ? today : r.paidOn!, amountMinor: r.paidMinor, currency: r.currency });
  });
  return { organization: { id: "try", name: "", baseCurrency: base, isDemo: false }, asOf: today, accounts: [], transactions: [], customers, suppliers: [], invoices, payments, rates: [] };
}

export interface CurrencyTotal { currency: Currency; openMinor: number; overdueMinor: number; openCount: number; overdueCount: number; next30Minor: number; aging: Record<AgingBucket, number>; /** Σ late amount × days late. */ lateMinorDays: number }
export interface TrySummary { totals: CurrencyTotal[]; items: CollectionItem[]; customers: number }

export function summarize(ws: Workspace): TrySummary {
  const by = new Map<Currency, CurrencyTotal>(), owing = new Set<string>();
  for (const { invoice, outstandingMinor: m, daysOverdue: d } of openItems(makeCtx(ws), "receivable")) {
    const t = by.get(invoice.currency) ?? { currency: invoice.currency, openMinor: 0, overdueMinor: 0, openCount: 0, overdueCount: 0, next30Minor: 0, lateMinorDays: 0, aging: Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<AgingBucket, number> };
    by.set(invoice.currency, t); owing.add(invoice.customerId!);
    t.openMinor += m; t.openCount++; t.aging[agingBucket(d)] += m;
    if (d > 0) { t.overdueMinor += m; t.overdueCount++; t.lateMinorDays += m * d; } else if (d >= -30) t.next30Minor += m;
  }
  const base = ws.organization.baseCurrency;
  return { totals: [...by.values()].sort((a, b) => Number(b.currency === base) - Number(a.currency === base) || b.openMinor - a.openMinor), items: prioritizeCollections(ws), customers: owing.size };
}

/** Simple interest on the late amounts for the days they are late, at a yearly rate the reader types in. */
export const delayCost = (lateMinorDays: number, yearlyPct: number) => Math.round((lateMinorDays * yearlyPct) / 100 / 365);

/**
 * The invoice list with customer 1, customer 2 … instead of names and F-1, F-2 … instead of numbers. Only dates and amounts are
 * left. Semicolons and decimal commas, as Turkish Excel writes them; the import reads this file again.
 */
export function anonymousCsv(rows: readonly TryRow[], customer: string): string {
  const spelling = samePartyNames(rows.map((r) => r.party), []), n = new Map<string, number>();
  for (const s of spelling.values()) if (!n.has(s)) n.set(s, n.size + 1);
  const amount = (m: number) => (m / 100).toFixed(2).replace(".", ","), day = (d: string) => d.split("-").reverse().join(".");
  const line = (r: TryRow, i: number) => [`F-${i + 1}`, `${customer} ${n.get(spelling.get(r.party)!)}`, day(r.issueDate), day(r.dueDate), amount(r.totalMinor), r.currency, r.paidMinor ? amount(r.paidMinor) : "", r.paidOn && !r.paidDateMissing ? day(r.paidOn) : ""].join(";");
  return "\uFEFF" + ["Fatura No;Müşteri;Fatura Tarihi;Vade Tarihi;Genel Toplam;Para Birimi;Ödenen;Ödeme Tarihi", ...rows.map(line)].join("\r\n") + "\r\n";
}
