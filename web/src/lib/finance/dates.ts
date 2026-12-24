import type { ISODate } from "./types";

// Pure UTC calendar-date helpers. No local time zone math on business dates.
const DAY = 86_400_000;

/** A company's records use a few hundred different days, read hundreds of thousands of times: each is parsed once. */
const MAX_KNOWN = 20_000;
function remember<K, V>(f: (k: K) => V): (k: K) => V {
  const known = new Map<K, V>();
  return (k) => {
    let v = known.get(k);
    if (v === undefined) { v = f(k); if (known.size >= MAX_KNOWN) known.clear(); known.set(k, v); }
    return v;
  };
}
export const toTime = remember((d: ISODate): number => Date.parse(d + "T00:00:00Z"));
export const fromTime = remember((t: number): ISODate => new Date(t).toISOString().slice(0, 10));
export const addDays = (d: ISODate, n: number): ISODate => fromTime(toTime(d) + n * DAY);
export const diffDays = (a: ISODate, b: ISODate): number => Math.round((toTime(a) - toTime(b)) / DAY);
export const isValidISODate = (d: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(toTime(d)) && fromTime(toTime(d)) === d;

/** Monday of the ISO week containing d. */
export function weekStart(d: ISODate): ISODate {
  const dow = new Date(toTime(d)).getUTCDay(); // 0=Sun
  return addDays(d, -((dow + 6) % 7));
}

export const monthKey = (d: ISODate): string => d.slice(0, 7);

export function addMonths(d: ISODate, n: number): ISODate {
  const dt = new Date(toTime(d));
  const day = dt.getUTCDate();
  dt.setUTCDate(1);
  dt.setUTCMonth(dt.getUTCMonth() + n);
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(day, last));
  return fromTime(dt.getTime());
}
