/**
 * In-process mirror of ml/app/forecasting.py baselines so model evaluation works
 * even when the Python service is offline. Chronological split, no shuffling.
 */
import { addDays, weekStart } from "./dates";
import { makeCtx, toBase } from "./engine";
import type { Workspace } from "./types";

/** Net flow of complete weeks. Weeks before the first record are left out: they are unknown, not zero. */
export function weeklyActualNet(ws: Workspace, weeks = 52): { weekStart: string; net: number }[] {
  const ctx = makeCtx(ws);
  const last = addDays(weekStart(ws.asOf), -7); // last complete week
  const oldest = ws.transactions.reduce<string | null>((m, t) => (m === null || t.bookedOn < m ? t.bookedOn : m), null);
  if (oldest === null) return [];
  const window = addDays(last, -(weeks - 1) * 7), start = weekStart(oldest);
  const first = start > window ? start : window;
  const map = new Map<string, number>();
  for (let d = first; d <= last; d = addDays(d, 7)) map.set(d, 0);
  for (const t of ws.transactions) {
    const w = weekStart(t.bookedOn);
    if (!map.has(w)) continue;
    const v = toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id);
    if (v !== null) map.set(w, map.get(w)! + (t.direction === "inflow" ? v : -v));
  }
  return [...map].map(([weekStart, net]) => ({ weekStart, net }));
}

const models: Record<string, (train: number[], h: number) => number[]> = {
  mean: (tr, h) => Array(h).fill(tr.reduce((a, b) => a + b, 0) / (tr.length || 1)),
  moving_average_4w: (tr, h) => { const s = tr.slice(-4); return Array(h).fill(s.reduce((a, b) => a + b, 0) / (s.length || 1)); },
  "exp_smoothing_a0.3": (tr, h) => { let l = tr[0] ?? 0; for (const x of tr.slice(1)) l = 0.3 * x + 0.7 * l; return Array(h).fill(l); },
};

export interface Backtest {
  insufficient: boolean;
  split: number | null;
  results: { name: string; mae: number; rmse: number; predictions: number[] }[];
  selected: string | null;
  actual: { weekStart: string; net: number }[];
}

export function backtest(ws: Workspace): Backtest {
  const actual = weeklyActualNet(ws);
  const y = actual.map((a) => a.net);
  if (y.length < 8 || y.every((v) => v === 0)) return { insufficient: true, split: null, results: [], selected: null, actual };
  const split = y.length - Math.max(4, Math.floor(y.length / 5));
  const train = y.slice(0, split), test = y.slice(split);
  const results = Object.entries(models).map(([name, fn]) => {
    const p = fn(train, test.length);
    const err = test.map((v, i) => v - p[i]);
    return { name, mae: Math.round(err.reduce((s, e) => s + Math.abs(e), 0) / err.length), rmse: Math.round(Math.sqrt(err.reduce((s, e) => s + e * e, 0) / err.length)), predictions: p.map(Math.round) };
  });
  const selected = results.reduce((a, b) => (b.mae < a.mae ? b : a)).name;
  return { insufficient: false, split, results, selected, actual };
}
