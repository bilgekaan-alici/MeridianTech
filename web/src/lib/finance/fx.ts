import type { Currency, ExchangeRate, ISODate } from "./types";

export type Conversion =
  | { ok: true; amountMinor: number; rate: number; rateDate: ISODate | null; simulated: boolean }
  | { ok: false; reason: "rate_unavailable" };

/**
 * Index rates for lookup. Uses the most recent rate dated ON OR BEFORE the
 * requested date — never a future rate, never "today's" rate for history.
 */
export class FxTable {
  private byPair = new Map<string, ExchangeRate[]>();

  constructor(rates: ExchangeRate[]) {
    for (const r of rates) {
      const k = `${r.base}/${r.quote}`;
      const list = this.byPair.get(k) ?? [];
      list.push(r);
      this.byPair.set(k, list);
    }
    for (const list of this.byPair.values()) list.sort((a, b) => (a.rateDate < b.rateDate ? -1 : 1));
  }

  private direct(base: Currency, quote: Currency, on: ISODate): { rate: number; r: ExchangeRate } | null {
    const list = this.byPair.get(`${base}/${quote}`);
    if (list) {
      const r = latestOnOrBefore(list, on);
      if (r) return { rate: r.rate, r };
    }
    const inv = this.byPair.get(`${quote}/${base}`);
    if (inv) {
      const r = latestOnOrBefore(inv, on);
      if (r) return { rate: 1 / r.rate, r };
    }
    return null;
  }

  rate(from: Currency, to: Currency, on: ISODate): { rate: number; rateDate: ISODate | null; simulated: boolean } | null {
    if (from === to) return { rate: 1, rateDate: null, simulated: false };
    const d = this.direct(from, to, on);
    if (d) return { rate: d.rate, rateDate: d.r.rateDate, simulated: d.r.isSimulated };
    // Cross via USD.
    if (from !== "USD" && to !== "USD") {
      const a = this.direct(from, "USD", on);
      const b = this.direct("USD", to, on);
      if (a && b) {
        return {
          rate: a.rate * b.rate,
          rateDate: a.r.rateDate < b.r.rateDate ? a.r.rateDate : b.r.rateDate,
          simulated: a.r.isSimulated || b.r.isSimulated,
        };
      }
    }
    return null;
  }

  convert(amountMinor: number, from: Currency, to: Currency, on: ISODate): Conversion {
    const r = this.rate(from, to, on);
    if (!r) return { ok: false, reason: "rate_unavailable" };
    return { ok: true, amountMinor: Math.round(amountMinor * r.rate), rate: r.rate, rateDate: r.rateDate, simulated: r.simulated };
  }
}

function latestOnOrBefore(sorted: ExchangeRate[], on: ISODate): ExchangeRate | null {
  let lo = 0, hi = sorted.length - 1, ans: ExchangeRate | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid].rateDate <= on) { ans = sorted[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}
