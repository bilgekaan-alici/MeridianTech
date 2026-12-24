export interface Quote { code: string; name: string; usd: number; changePct: number | null }
export interface Fx { code: string; tryRate: number; changePct: number | null }
/** `at`: time of the prices as given by the source. `stale`: the source did not answer, so these are the last known prices. */
export type Part<T> = { state: "ok"; rows: T[]; at: string; stale: boolean } | { state: "off" | "down" };
export interface Markets { crypto: Part<Quote>; metals: Part<Quote>; fx: Part<Fx> }

export const OUNCE_GRAMS = 31.1034768;
export const REFRESH_MS = 60_000;
