/**
 * How far forecasts were from what happened. Saved forecasts are compared week by week with the bank records.
 * Nothing is judged that the records cannot answer: a week counts only when it lies wholly after the forecast date,
 * is over, is covered by bank records, and has an exchange rate for every line.
 */
import { addDays, weekStart } from "./dates";
import { makeCtx, signed, toBase } from "./engine";
import type { ISODate, Workspace } from "./types";

export interface ForecastRun { id: string; asOf: ISODate; method: string; weeks: { periodStart: ISODate; predictedNetMinor: number }[] }
export interface Pair { runId: string; method: string; asOf: ISODate; weekStart: ISODate; /** Weeks ahead: 1 is the first whole week after the forecast. */ ahead: number; predicted: number; actual: number }
export interface Accuracy {
  pairs: number; /** Different calendar weeks behind the pairs. Forecasts overlap, so this is the honest sample size. */ weeks: number;
  /** Mean absolute error of one week, minor units. */ mae: number | null;
  /** Sum of absolute errors ÷ sum of absolute actual amounts. Null when nothing moved in those weeks. */ wape: number | null;
  /** Mean of forecast − actual. Positive: the forecast was too optimistic. */ bias: number | null;
}

/** No error figure is shown from fewer different weeks than this. */
export const MIN_WEEKS = 8;
/** The last bank line may be up to this many days before the end of a week that counts as covered (weekend). */
export const END_GAP_DAYS = 2;
export const HORIZONS = [{ key: "near", from: 1, to: 4 }, { key: "middle", from: 5, to: 8 }, { key: "far", from: 9, to: 13 }] as const;

/** Net bank movement of a week, or null when the records do not answer it. */
export function actualWeeks(ws: Workspace): (start: ISODate) => number | null {
  const ctx = makeCtx(ws), net = new Map<ISODate, number | null>();
  let first: ISODate | null = null, last: ISODate | null = null;
  for (const t of ws.transactions) {
    if (t.bookedOn > ws.asOf) continue;
    if (first === null || t.bookedOn < first) first = t.bookedOn;
    if (last === null || t.bookedOn > last) last = t.bookedOn;
    const w = weekStart(t.bookedOn), v = toBase(ctx, signed(t), t.currency, t.bookedOn, t.id), sum = net.get(w);
    net.set(w, v === null || sum === null ? null : (sum ?? 0) + v);
  }
  return (start) => {
    const end = addDays(start, 6);
    if (first === null || last === null || start < first || end >= ws.asOf || last < addDays(end, -END_GAP_DAYS)) return null;
    return net.has(start) ? net.get(start)! : 0;
  };
}

export function pairsOf(ws: Workspace, runs: ForecastRun[]): Pair[] {
  const actual = actualWeeks(ws), out: Pair[] = [];
  for (const r of runs) {
    // The week a forecast was made in is partly over already: its forecast covers only the rest, so it cannot be compared.
    const whole = r.weeks.filter((w) => w.periodStart > r.asOf).sort((a, b) => a.periodStart.localeCompare(b.periodStart));
    whole.forEach((w, i) => {
      const a = actual(w.periodStart);
      if (a !== null) out.push({ runId: r.id, method: r.method, asOf: r.asOf, weekStart: w.periodStart, ahead: i + 1, predicted: w.predictedNetMinor, actual: a });
    });
  }
  return out;
}

export function measure(pairs: Pair[], minWeeks = MIN_WEEKS): Accuracy {
  const weeks = new Set(pairs.map((p) => p.weekStart)).size, n = pairs.length;
  if (weeks < minWeeks) return { pairs: n, weeks, mae: null, wape: null, bias: null };
  const abs = pairs.reduce((s, p) => s + Math.abs(p.predicted - p.actual), 0), moved = pairs.reduce((s, p) => s + Math.abs(p.actual), 0);
  return { pairs: n, weeks, mae: Math.round(abs / n), wape: moved > 0 ? abs / moved : null, bias: Math.round(pairs.reduce((s, p) => s + p.predicted - p.actual, 0) / n) };
}

/** For each finished week, the newest forecast made before it: the line to draw next to what happened. */
export const latestPerWeek = (pairs: Pair[]): Pair[] =>
  [...pairs.reduce((m, p) => { const o = m.get(p.weekStart); return !o || p.asOf > o.asOf ? m.set(p.weekStart, p) : m; }, new Map<string, Pair>()).values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
