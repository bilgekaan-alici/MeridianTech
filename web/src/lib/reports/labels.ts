import { date, month, num } from "../format";
import type { Locale } from "../i18n/dictionaries";
import type { Period } from "./period";
import { reportText } from "./text";

/** Reader-facing name of a period, e.g. "Kasım 2026" or "07 Ara 2026 – 13 Ara 2026". */
export function periodLabel(p: Period, locale: Locale): string {
  const t = reportText[locale];
  const toDate = p.partial ? ` (${t.toDate.replace("{endDate}", date(p.end, locale))})` : "";
  switch (p.grain) {
    case "week": return p.start === p.end ? date(p.start, locale) : `${date(p.start, locale)} – ${date(p.end, locale)}`;
    case "month": return month(p.key, locale) + toDate;
    case "quarter": return t.quarter.replace("{q}", p.key.slice(6)).replace("{y}", p.key.slice(0, 4)) + toDate;
    case "year": return p.key + toDate;
    case "date": return t.asOf.replace("{endDate}", date(p.end, locale));
  }
}

/** Fills a "{n} days" / "{nNum} months" template with a formatted number. */
export const counted = (template: string, n: number, locale: Locale) => template.replace(/\{n(Num)?\}/, num(n, locale));
