import type { Currency } from "./finance/types";

const tag = (locale: string) => (locale === "tr" ? "tr-TR" : "en-US");

export function money(minor: number | null | undefined, currency: Currency, locale = "en", compact = false): string {
  if (minor === null || minor === undefined) return "—";
  const s = new Intl.NumberFormat(tag(locale), {
    style: "currency", currency,
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 0,
    minimumFractionDigits: 0,
  }).format(minor / 100);
  // Turkish compact notation shortens "bin" (thousand) to "B", which reads as billion.
  return compact && locale === "tr" ? s.replace(/(\s)B$/, "$1bin") : s;
}

export function num(n: number, locale = "en", digits = 1): string {
  return new Intl.NumberFormat(tag(locale), { maximumFractionDigits: digits }).format(n);
}

export function date(d: string, locale = "en"): string {
  // Business dates are calendar dates; format in UTC to avoid off-by-one shifts.
  return new Intl.DateTimeFormat(tag(locale), { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(d + "T00:00:00Z"));
}

export function pct(n: number, locale = "en"): string {
  return new Intl.NumberFormat(tag(locale), { style: "percent", maximumFractionDigits: 0 }).format(n);
}

/** "2026-11" → "November 2026" / "Kasım 2026" */
export function month(m: string, locale = "en", style: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat(tag(locale), { month: style, year: "numeric", timeZone: "UTC" }).format(new Date(`${m.slice(0, 7)}-01T00:00:00Z`));
}

/** Statement figures keep their minor units. */
export function moneyExact(minor: number | null | undefined, currency: Currency, locale = "en"): string {
  if (minor === null || minor === undefined) return "—";
  return new Intl.NumberFormat(tag(locale), { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
}

/** Moment of generation with an explicit time zone, so a printed report is unambiguous. */
export function dateTime(iso: string, locale = "en"): string {
  const tr = locale === "tr";
  const s = new Intl.DateTimeFormat(tag(locale), { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tr ? "Europe/Istanbul" : "UTC" }).format(new Date(iso));
  return `${s} (${tr ? "Türkiye saati" : "UTC"})`;
}

/**
 * Fills a sentence template. The parameter's suffix decides the formatting, so
 * templates and calculations stay free of locale code:
 * …Minor money · …Pct share 0–1 · …Date day · …Month month · …Num decimal.
 */
export function phrase(template: string, params: Record<string, string | number | null | undefined>, currency: Currency, locale = "en"): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = params[k];
    if (v === undefined) return `{${k}}`;
    if (v === null) return "—";
    if (typeof v === "number") return k.endsWith("Minor") ? money(v, currency, locale) : k.endsWith("Pct") ? pct(v, locale) : num(v, locale);
    return k.endsWith("Date") ? date(v, locale) : k.endsWith("Month") ? month(v, locale) : v;
  });
}
