import { CURRENCIES, type Currency } from "../finance/types";

/** Column names as programs write them: "MÜŞTERİ ÜNVANI *", "Müşteri Ünvanı" and "musteri unvani" are the same name. */
export function normHeader(raw: string): string {
  return raw.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[İIı]/g, "i").toLowerCase().replace(/₺/g, " tl ").replace(/[^a-z0-9%]+/g, " ").trim();
}

/**
 * The first alias that exists wins, not the first column: with "Toplam" and "Genel Toplam" in one file, the order of
 * the aliases decides. `alsoTl` accepts "Tutar (TL)" or
 * "Tutar USD" for "Tutar"; only when the file has no currency column. The currency in the name is then used (`rowCurrency`).
 */
export function matchHeaders<F extends string>(headers: string[], aliases: Record<F, string[]>, fields: readonly F[], alsoTl = false): Partial<Record<F, string>> {
  const left = new Map<string, string>();
  for (const h of headers) { const n = normHeader(h); if (n && !left.has(n)) left.set(n, h); }
  const out: Partial<Record<F, string>> = {};
  for (const f of fields) {
    const names = aliases[f].map(normHeader);
    const hit = names.find((a) => left.has(a)) ?? (alsoTl ? names.flatMap((a) => ["tl", "try", "usd", "eur", "gbp", "dolar", "euro"].map((c) => `${a} ${c}`)).find((a) => left.has(a)) : undefined);
    if (hit) { out[f] = left.get(hit)!; left.delete(hit); }
  }
  return out;
}

const CURRENCY_WORDS: Record<string, string> = {
  tl: "TRY", trl: "TRY", "turk lirasi": "TRY", lira: "TRY", dolar: "USD", "abd dolari": "USD", "amerikan dolari": "USD", avro: "EUR", euro: "EUR", sterlin: "GBP", "ingiliz sterlini": "GBP",
};
/** "TL" or "Avro" → ISO code. Anything unknown is returned in capitals, and the caller refuses it. */
export function currencyCode(raw: string): string {
  const s = raw.trim(), sign = ({ "$": "USD", "€": "EUR", "£": "GBP", "₺": "TRY" } as Record<string, string>)[s];
  return sign ?? CURRENCY_WORDS[normHeader(s)] ?? s.toUpperCase();
}

/** The one currency a text names ("$1.500", "900 TL", "Tutar (USD)"), or null when it names none or several. */
export function currencyIn(text: string | null | undefined): Currency | null {
  const found = new Set((text?.match(/\p{L}+|[$€£₺]/gu) ?? []).map(currencyCode).filter((c): c is Currency => (CURRENCIES as readonly string[]).includes(c)));
  return found.size === 1 ? [...found][0] : null;
}
/** "1.500,00 USD" → "1.500,00". Only for files, where `rowCurrency` keeps the currency. */
export const withoutCode = (amount: string) => amount.trim().replace(/^(TL|TRY|USD|EUR|GBP)\s*(?=[\d(+-])|\s*(TL|TRY|USD|EUR|GBP)$/gi, "");

/**
 * The currency of a row: its currency column, else the sign beside the amount, else the name of the amount column, else the
 * company's own. "$1.500" must never be saved as 1.500 TL. "conflict" when the column and the sign disagree.
 */
export function rowCurrency(column: string | null, amounts: (string | null)[], header: string | undefined, base: Currency): string {
  const signs = new Set(amounts.map(currencyIn).filter((c) => c !== null)), named = column ? currencyCode(column) : null;
  if (signs.size > 1 || (named && signs.size && !signs.has(named as Currency))) return "conflict";
  return named ?? [...signs][0] ?? currencyIn(header) ?? base;
}
