/**
 * Bank-transaction import: column mapping, validation, normalisation and
 * duplicate detection. Pure functions — used by the browser preview AND
 * re-run on the server before anything is written.
 */
import { z } from "zod";
import { CURRENCIES, type Currency, type Transaction } from "../finance/types";
import { isValidISODate } from "../finance/dates";
import { matchHeaders, normHeader, rowCurrency, withoutCode } from "./headers";

export const FIELDS = ["date", "amount", "debit", "credit", "balance", "currency", "counterparty", "description", "category", "direction"] as const;
export type Field = (typeof FIELDS)[number];
export type Mapping = Partial<Record<Field, string>>;

export const TRANSACTION_ALIASES: Record<Field, string[]> = {
  date: ["işlem tarihi", "tarih", "tarih saat", "işlem tarihi saati", "date", "booking date", "booked on", "value date", "valör tarihi", "valör"],
  amount: ["işlem tutarı", "tutar", "amount", "value", "miktar"],
  // On a statement "borç" is money that left the account and "alacak" is money that came in.
  debit: ["borç", "borç tutarı", "çıkan tutar", "çıkan", "giden", "debit", "debit amount", "withdrawal", "paid out"],
  credit: ["alacak", "alacak tutarı", "giren tutar", "giren", "gelen", "credit", "credit amount", "deposit", "paid in"],
  balance: ["bakiye", "bakiye tutarı", "güncel bakiye", "işlem sonrası bakiye", "balance", "running balance"],
  currency: ["currency", "ccy", "para birimi", "döviz"],
  counterparty: ["counterparty", "payee", "name", "karşı taraf", "karşı taraf adı", "karşı hesap adı", "gönderen alıcı", "alıcı gönderen", "alıcı"],
  description: ["description", "memo", "details", "açıklama", "işlem açıklaması", "işlem"],
  category: ["category", "kategori"],
  direction: ["direction", "borç alacak", "b a", "type", "yön", "tür"],
};

export function guessMapping(headers: string[], base?: Currency): Mapping {
  const m = matchHeaders(headers, TRANSACTION_ALIASES, FIELDS);
  return base === "TRY" && !m.currency ? matchHeaders(headers, TRANSACTION_ALIASES, FIELDS, true) : m;
}

export type NumberStyle = "comma" | "dot"; // the decimal separator
const bare = (raw: string) => raw.replace(/[\s'€$£₺]|TL$|TRY$/g, "").replace(/^[(+-]+|[)-]+$/g, "");

/**
 * How a column writes decimals, from the values that leave no doubt (1.234,56 or 99,9 → comma). null when nothing
 * does, or when the values contradict each other.
 */
export function numberStyle(values: readonly (string | null)[]): NumberStyle | null {
  let comma = false, dot = false;
  for (const v of values) {
    const s = v ? bare(v) : "";
    if (/^(\d+|\d{1,3}(\.\d{3})+),\d{1,2}$/.test(s) || /^\d{1,3}(\.\d{3}){2,}$/.test(s)) comma = true;
    else if (/^(\d+|\d{1,3}(,\d{3})+)\.\d{1,2}$/.test(s) || /^\d{1,3}(,\d{3}){2,}$/.test(s)) dot = true;
  }
  return comma === dot ? null : comma ? "comma" : "dot";
}

/**
 * Accepts 1,234.56 / 1.234,56 / -1234 / (1234.56) / 1.234,56- and returns minor units, or null.
 * 12.500 alone can be twelve thousand five hundred or twelve and a half: it is read only when `style` says which.
 */
export function parseAmount(raw: string, style: NumberStyle | null = null): number | null {
  let s = raw.trim().replace(/[\s'€$£₺]|TL$|TRY$/g, "");
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith("-")) { neg = !neg; s = s.slice(1); } else if (s.startsWith("+")) s = s.slice(1);
  else if (s.endsWith("-")) { neg = !neg; s = s.slice(0, -1); }
  const m = /^(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(s) ?? /^(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  if (m[2] === undefined && /^\d{1,3}[.,]\d{3}$/.test(m[1]) && style !== (m[1].includes(".") ? "comma" : "dot")) return null;
  const v = Number(m[1].replace(/[.,]/g, "")) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return neg && v ? -v : v;
}

/** Accepts YYYY-MM-DD, DD.MM.YYYY, DD/MM/YYYY, DD-MM-YYYY, also followed by a time (31/12/2026-14:05:33 too). Ambiguous US M/D/Y is rejected deliberately. */
export function parseDate(raw: string): string | null {
  const s = raw.trim().replace(/\s*[T -]\s*\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?Z?$/, "");
  if (isValidISODate(s)) return s;
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  // 05.12.26: with dots the day comes first and the year last. 05/12/26 stays refused, it can be an American date.
  const m2 = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2})$/), d = m ?? m2;
  if (d) { const iso = `${m ? d[3] : `20${d[3]}`}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`; return isValidISODate(iso) ? iso : null; }
  // "15 Aralık 2026", "3 Oca 2027", "1-Kas-2026", also with the name of the day behind it.
  const w = normHeader(s).match(/^(\d{1,2}) ([a-z]+) (\d{4})( [a-z]+)?$/), month = w ? MONTHS.findIndex((names) => names.some((n) => w[2] === n || (n.length > 3 && w[2] === n.slice(0, 3)))) + 1 : 0;
  if (w && month) { const iso = `${w[3]}-${String(month).padStart(2, "0")}-${w[1].padStart(2, "0")}`; return isValidISODate(iso) ? iso : null; }
  return null;
}
/**
 * How a written date can be read. "either": 03/04/2026 can be 3 April or 4 March. "month_first": 12/25/2026 exists only the
 * American way. Dots always mean day first; nobody writes 12.25.2026.
 */
export type DateKind = "plain" | "day_first" | "either" | "month_first" | "unreadable";
export function dateKind(raw: string): DateKind {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-]\d{4}(?!\d)/.exec(raw.trim());
  if (parseDate(raw)) return !m || m[1].padStart(2, "0") === m[2].padStart(2, "0") ? "plain" : +m[2] <= 12 && +m[1] <= 12 ? "either" : "day_first";
  return m && +m[1] <= 12 && +m[2] > 12 && +m[2] <= 31 ? "month_first" : "unreadable";
}
/** One American date in a column makes every date in it that can be read both ways unsafe. Such a value is refused, never guessed. */
export const monthFirst = (values: readonly (string | null)[]) => values.some((v) => v && dateKind(v) === "month_first");
const MONTHS = [["ocak", "january"], ["subat", "february"], ["mart", "march"], ["nisan", "april"], ["mayis", "may"], ["haziran", "june"], ["temmuz", "july"], ["agustos", "august"], ["eylul", "september"], ["ekim", "october"], ["kasim", "november"], ["aralik", "december"]];

export const RowSchema = z.object({
  bookedOn: z.string().refine(isValidISODate),
  direction: z.enum(["inflow", "outflow"]),
  amountMinor: z.number().int().positive().max(1e13),
  currency: z.enum(CURRENCIES),
  counterparty: z.string().max(200).nullable(),
  description: z.string().max(500).nullable(),
  category: z.string().min(1).max(60),
});
export type ImportRow = z.infer<typeof RowSchema>;

/** `repeat`: looks exactly like an earlier row of the same file, and nothing in the file says it is a second movement. */
export interface RowResult { index: number; row?: ImportRow; errors: string[]; duplicate: boolean; repeat?: boolean; key?: string; balanceMinor?: number | null }
export interface ImportOptions { /** Equal rows of one file are separate movements: only the person importing can say so. */ repeats?: boolean }

export const clean = (v: unknown) => { const s = String(v ?? "").trim(); return s ? s.replace(/[\u0000-\u001f]/g, "").slice(0, 500) : null; };
/** Neutralise spreadsheet formula injection if the data is ever re-exported. */
export const safeText = (s: string | null) => (s && /^[=+\-@]/.test(s) ? `'${s}` : s);

export function dedupeKey(r: ImportRow): string {
  return [r.bookedOn, r.direction, r.amountMinor, r.currency, (r.counterparty ?? "").toLowerCase(), (r.description ?? "").toLowerCase()].join("|");
}

/** The words and letters banks use for money out and in; null when the word says something else ("EFT", "Havale"). */
export function directionOf(raw: string): "inflow" | "outflow" | null {
  const w = normHeader(raw);
  if (/^[bd]$|^(out|debit|borc|cikis|cikan|giden|gider)/.test(w)) return "outflow";
  if (/^[ac]$|^(in|credit|alacak|giris|giren|gelen|gelir)/.test(w)) return "inflow";
  return null;
}

/** A date, and either one amount column or the columns for money out and in. */
export const missingColumns = (map: Mapping): Field[] => [...(map.date ? [] : ["date" as const]), ...(map.amount || map.debit || map.credit ? [] : ["amount" as const])];

export function validateRows(records: Record<string, unknown>[], map: Mapping, defaultCurrency: Currency, existing: Pick<Transaction, "bookedOn" | "direction" | "amountMinor" | "currency" | "counterparty" | "description">[] = [], options: ImportOptions = {}): RowResult[] {
  const stored = new Map<string, number>();
  for (const e of existing) { const k = dedupeKey({ ...e, category: "x" } as ImportRow); stored.set(k, (stored.get(k) ?? 0) + 1); }
  const inFile = new Map<string, { n: number; balances: Set<number | null> }>();
  const AMOUNTS = ["amount", "debit", "credit", "balance"] as const;
  const written = (rec: Record<string, unknown>, f: Field) => (map[f] ? clean(rec[map[f]!]) : null);
  const value = (rec: Record<string, unknown>, f: Field) => { const v = written(rec, f); return v && (AMOUNTS as readonly string[]).includes(f) ? withoutCode(v) : v; };
  const style = numberStyle(records.flatMap((r) => AMOUNTS.map((f) => value(r, f))));
  // The "type" column of a bank often holds EFT or Havale. It is ignored only when it never names a direction and the signs of the amounts do.
  const signsDecide = !!map.amount && !records.some((r) => directionOf(value(r, "direction") ?? "")) && records.some((r) => (parseAmount(value(r, "amount") ?? "", style) ?? 0) < 0);
  const american = monthFirst(records.map((r) => value(r, "date")));
  return records.map((rec, index) => {
    const errors: string[] = [];
    const get = (f: Field) => value(rec, f);
    const d = get("date"); const date = d ? parseDate(d) : null;
    if (american && d && dateKind(d) === "either") errors.push("ambiguous date");
    if (!date) errors.push("invalid date (use YYYY-MM-DD or DD.MM.YYYY)");
    const read = (f: Field) => {
      const a = get(f), v = a ? parseAmount(a, style) : null;
      if (a && v === null) errors.push(parseAmount(a, "comma") !== parseAmount(a, "dot") ? "ambiguous amount" : "invalid amount");
      return v ?? 0;
    };
    let amt: number, direction: "inflow" | "outflow";
    if (map.amount) {
      amt = read("amount");
      direction = amt < 0 ? "outflow" : "inflow";
      const dir = get("direction");
      if (dir && !signsDecide) {
        const named = directionOf(dir);
        if (named) direction = named; else errors.push("unknown direction");
      }
    } else {
      // Some banks also put a minus before money out; its column already says so.
      const out = Math.abs(read("debit")), into = Math.abs(read("credit"));
      if (out && into) errors.push("both debit and credit");
      amt = out || into; direction = out ? "outflow" : "inflow";
    }
    amt = Math.abs(amt);
    if (!amt && !errors.some((e) => e.endsWith(" amount"))) errors.push("invalid amount");
    const c = rowCurrency(get("currency"), AMOUNTS.map((f) => written(rec, f)), map.amount ?? map.debit ?? map.credit, defaultCurrency);
    if (c === "conflict") errors.push("currency and amount contradict each other");
    else if (!(CURRENCIES as readonly string[]).includes(c)) errors.push(`unsupported currency ${c}`);
    if (errors.length) return { index, errors, duplicate: false };
    const parsed = RowSchema.safeParse({
      bookedOn: date, direction, amountMinor: amt, currency: c,
      counterparty: safeText(get("counterparty")), description: safeText(get("description")),
      category: (get("category") ?? "uncategorized").toLowerCase().replace(/\u0307/g, "").slice(0, 60),
    });
    if (!parsed.success) return { index, errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), duplicate: false };
    const key = dedupeKey(parsed.data), b = get("balance"), balanceMinor = b ? parseAmount(b, style) : null;
    // Two equal fees on one day are two movements when the balance after them differs. The second gets its own key (#2),
    // so the same file again, or a file of an overlapping period, still adds nothing twice.
    const before = inFile.get(key), separate = !before || !!options.repeats || (balanceMinor !== null && !before.balances.has(null) && !before.balances.has(balanceMinor));
    if (!separate) return { index, row: parsed.data, errors: [], duplicate: true, repeat: true, key, balanceMinor };
    const n = (before?.n ?? 0) + 1;
    inFile.set(key, { n, balances: (before?.balances ?? new Set<number | null>()).add(balanceMinor) });
    return { index, row: parsed.data, errors: [], duplicate: n <= (stored.get(key) ?? 0), key: n === 1 ? key : `${key}|#${n}`, balanceMinor };
  });
}

/** Follows the balance column from row to row. When it adds up, no row is missing in between and every direction is right. */
export type StatementCheck = { ok: true; openingMinor: number; openingDate: string; closingMinor: number; currency: Currency } | { ok: false };
export function checkStatement(all: RowResult[]): StatementCheck | null {
  // "Devreden bakiye" above and "Toplam" below the movements are not movements. An unread row between them is a gap.
  const from = all.findIndex((r) => r.row), to = all.findLastIndex((r) => r.row), results = all.slice(Math.max(from, 0), to + 1);
  const xs = results.flatMap((r) => (r.row && r.balanceMinor != null ? [{ on: r.row.bookedOn, cur: r.row.currency, b: r.balanceMinor, s: r.row.direction === "inflow" ? r.row.amountMinor : -r.row.amountMinor }] : []));
  if (xs.length < 2 || xs.length !== results.length || new Set(xs.map((x) => x.cur)).size > 1) return null;
  // Oldest first or newest first: banks do both.
  const list = [xs, [...xs].reverse()].find((l) => l.every((x, i) => i === 0 || l[i - 1].b + x.s === x.b));
  if (!list) return { ok: false };
  return { ok: true, openingMinor: list[0].b - list[0].s, openingDate: list.reduce((m, x) => (x.on < m ? x.on : m), list[0].on), closingMinor: list.at(-1)!.b, currency: list[0].cur };
}
