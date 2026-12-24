/** Reporting periods. Pure calendar logic; an unfinished period ends at `asOf` and is flagged partial. */
import { addDays, addMonths, diffDays, isValidISODate, weekStart } from "../finance/dates";
import type { ISODate } from "../finance/types";

export const REPORT_KINDS = ["weekly", "monthly", "cash-flow", "receivables", "risk", "board"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const isReportKind = (s: string): s is ReportKind => (REPORT_KINDS as readonly string[]).includes(s);

export type Grain = "week" | "month" | "quarter" | "year" | "date";
export interface Period {
  key: string;
  grain: Grain;
  start: ISODate;
  end: ISODate;       // last day covered by the report (never after asOf)
  fullEnd: ISODate;   // last day of the calendar period
  partial: boolean;
}

export const GRAINS: Record<ReportKind, Grain[]> = {
  weekly: ["week"], monthly: ["month"], "cash-flow": ["month", "quarter", "year"], receivables: ["date"], risk: ["date"], board: ["quarter"],
};

const make = (grain: Grain, key: string, start: ISODate, fullEnd: ISODate, asOf: ISODate): Period | null =>
  start > asOf ? null : { key, grain, start, fullEnd, end: fullEnd > asOf ? asOf : fullEnd, partial: fullEnd > asOf };

/** The calendar period of `grain` that contains day `d`. */
export function periodAt(grain: Grain, d: ISODate, asOf: ISODate): Period | null {
  const y = d.slice(0, 4), m = Number(d.slice(5, 7));
  switch (grain) {
    case "week": { const s = weekStart(d); return make(grain, `W${s}`, s, addDays(s, 6), asOf); }
    case "month": { const s = `${d.slice(0, 7)}-01`; return make(grain, d.slice(0, 7), s, addDays(addMonths(s, 1), -1), asOf); }
    case "quarter": { const q = Math.ceil(m / 3); const s = `${y}-${String(q * 3 - 2).padStart(2, "0")}-01`; return make(grain, `${y}-Q${q}`, s, addDays(addMonths(s, 3), -1), asOf); }
    case "year": return make(grain, y, `${y}-01-01`, `${y}-12-31`, asOf);
    case "date": return make(grain, d, d, d, asOf);
  }
}

/** Parses a `?period=` value; null when malformed, in the future or not offered for this report. */
export function parsePeriod(kind: ReportKind, key: string | undefined, asOf: ISODate): Period | null {
  if (!key) return null;
  let m: RegExpMatchArray | null;
  const at = (grain: Grain, d: ISODate) => (GRAINS[kind].includes(grain) && isValidISODate(d) ? periodAt(grain, d, asOf) : null);
  if ((m = key.match(/^W(\d{4}-\d{2}-\d{2})$/))) return at("week", m[1]);
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return at("date", key);
  if (/^\d{4}-\d{2}$/.test(key)) return at("month", `${key}-01`);
  if ((m = key.match(/^(\d{4})-Q([1-4])$/))) return at("quarter", `${m[1]}-${String(Number(m[2]) * 3 - 2).padStart(2, "0")}-01`);
  if (/^\d{4}$/.test(key)) return at("year", `${key}-01-01`);
  return null;
}

/**
 * Comparison period. An unfinished period is compared with the same number of
 * days of the one before it, so "month to date" is never set against a full month.
 */
export function previousPeriod(p: Period): Period {
  if (p.grain === "date") { const d = addDays(p.end, -30); return { ...p, key: d, start: d, end: d, fullEnd: d, partial: false }; }
  const prev = periodAt(p.grain, addDays(p.start, -1), addDays(p.start, -1))!;
  if (!p.partial) return prev;
  const end = addDays(prev.start, diffDays(p.end, p.start));
  return end < prev.fullEnd ? { ...prev, end, partial: true } : prev;
}

const LIMIT: Record<Grain, number> = { week: 12, month: 12, quarter: 8, year: 3, date: 7 };

/** Selectable periods, newest first, going back no further than the first record. */
export function periodOptions(kind: ReportKind, asOf: ISODate, first: ISODate | null): Period[] {
  const out: Period[] = [];
  for (const grain of GRAINS[kind]) {
    if (grain === "date") {
      out.push(periodAt("date", asOf, asOf)!);
      for (let d = addDays(`${asOf.slice(0, 7)}-01`, -1), n = 1; n < LIMIT.date && first && d >= first; n++, d = addDays(`${d.slice(0, 7)}-01`, -1)) out.push(periodAt("date", d, asOf)!);
      continue;
    }
    let p = periodAt(grain, asOf, asOf)!;
    for (let n = 0; n < LIMIT[grain]; n++) {
      out.push(p);
      const d = addDays(p.start, -1);
      if (!first || d < first) break;
      p = periodAt(grain, d, asOf)!;
    }
  }
  return out;
}

/**
 * Last complete period when the records cover it from its first day, otherwise
 * the current one to date. A quarter that ended more than 45 days ago is old news
 * for a board, so the running quarter is offered instead.
 */
export function defaultPeriod(kind: ReportKind, asOf: ISODate, first: ISODate | null): Period {
  const grain = GRAINS[kind][0];
  const cur = periodAt(grain, asOf, asOf)!;
  if (grain === "date" || !cur.partial) return cur;
  const last = periodAt(grain, addDays(cur.start, -1), asOf)!;
  if (grain === "quarter" && diffDays(asOf, last.end) > 45) return cur;
  return first !== null && first <= last.start ? last : cur;
}
