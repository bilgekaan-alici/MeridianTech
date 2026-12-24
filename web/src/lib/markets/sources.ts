import "server-only";
import { logEvent } from "../log";
import { z } from "zod";
import type { Fx, Markets, Part, Quote } from "./types";

/**
 * Public market prices for the Markets page. Display only: they never enter balances, forecasts or reports,
 * which use the dated rates in the database.
 *
 * The three services are free, need no key and allow commercial use (pages read on 2026-12-20).
 * The requests carry nothing about the user or the company.
 */
const COINS = ["BTC", "ETH", "BNB", "XRP", "SOL", "TRX", "DOGE", "ADA"];
const CURRENCIES = ["USD", "EUR", "GBP", "CHF", "SAR", "AED", "JPY", "CNY"];
const TIMEOUT_MS = 6_000, RETRY_MS = 15_000;

const price = z.coerce.number().positive().finite();
const change = z.coerce.number().finite();
const CryptoSchema = z.object({
  data: z.array(z.object({ symbol: z.string(), name: z.string(), price_usd: z.unknown(), percent_change_24h: z.unknown() })),
  info: z.object({ time: z.number().positive() }),
});
const MetalSchema = z.object({ price: z.number().positive(), currency: z.literal("USD"), updatedAt: z.iso.datetime() });
const FxSchema = z.array(z.object({ date: z.iso.date(), base: z.literal("USD"), quote: z.string(), rate: z.number().positive() }));

/** MARKET_DATA: empty = the public services, "off" = no outside requests, an address = a stand-in for tests. */
const setting = () => process.env.MARKET_DATA?.trim() ?? "";
const url = (real: string) => {
  const s = setting();
  if (!s) return real;
  const u = new URL(real);
  return `${s.replace(/\/$/, "")}/${u.hostname}${u.pathname}${u.search}`;
};

async function get<T extends z.ZodType>(address: string, schema: T): Promise<z.infer<T>> {
  const r = await fetch(url(address), { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(`status ${r.status}`);
  return schema.parse(await r.json());
}

type Loaded<T> = { rows: T[]; at: string };

async function crypto(): Promise<Loaded<Quote>> {
  const j = await get("https://api.coinlore.net/api/tickers/?start=0&limit=100", CryptoSchema);
  const rows = COINS.flatMap((code) => {
    const c = j.data.find((x) => x.symbol === code);
    const usd = price.safeParse(c?.price_usd), pct = change.safeParse(c?.percent_change_24h);
    return c && usd.success ? [{ code, name: c.name, usd: usd.data, changePct: pct.success ? pct.data : null }] : [];
  });
  if (!rows.length) throw new Error("no known coin");
  return { rows, at: new Date(j.info.time * 1000).toISOString() };
}

/** One after the other: the service may block an address that sends several requests at once. */
async function metals(): Promise<Loaded<Quote>> {
  const gold = await get("https://api.gold-api.com/price/XAU", MetalSchema);
  const silver = await get("https://api.gold-api.com/price/XAG", MetalSchema);
  return {
    rows: [{ code: "XAU", name: "Gold", usd: gold.price, changePct: null }, { code: "XAG", name: "Silver", usd: silver.price, changePct: null }],
    at: gold.updatedAt < silver.updatedAt ? gold.updatedAt : silver.updatedAt,
  };
}

/** Reference rates of the last days; the change is against the day before. */
async function fx(): Promise<Loaded<Fx>> {
  const from = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const quotes = ["TRY", ...CURRENCIES.filter((c) => c !== "USD")];
  const list = await get(`https://api.frankfurter.dev/v2/rates?base=USD&quotes=${quotes.join(",")}&from=${from}`, FxSchema);
  const days = new Map<string, Map<string, number>>();
  for (const r of list) (days.get(r.date) ?? days.set(r.date, new Map()).get(r.date)!).set(r.quote, r.rate);
  const dated = [...days.keys()].filter((d) => days.get(d)!.has("TRY")).sort();
  const last = dated.at(-1), before = dated.at(-2);
  if (!last) throw new Error("no TRY rate");
  const inTry = (day: string | undefined, code: string) => {
    const m = day ? days.get(day) : undefined, t = m?.get("TRY"), q = code === "USD" ? 1 : m?.get(code);
    return t && q ? t / q : null;
  };
  return {
    rows: CURRENCIES.flatMap((code) => {
      const now = inTry(last, code), old = inTry(before, code);
      return now === null ? [] : [{ code, tryRate: now, changePct: old ? (now / old - 1) * 100 : null }];
    }),
    at: last,
  };
}

/** Shares one answer among all users, so the services see at most one request per period however many people look. */
export function cached<T>(name: string, ttlMs: number, load: () => Promise<Loaded<T>>): () => Promise<Part<T>> {
  let good: Loaded<T> | null = null, part: Part<T> | null = null, next = 0, running: Promise<Part<T>> | null = null;
  return async () => {
    if (setting() === "off") return { state: "off" };
    if (part && Date.now() < next) return part;
    running ??= load().then((v): Part<T> => {
      good = v; next = Date.now() + ttlMs;
      return { state: "ok", ...v, stale: false };
    }, (e: unknown): Part<T> => {
      logEvent("error", "markets_failed", { source: name, message: e instanceof z.ZodError ? "unexpected answer" : (e as Error).message });
      next = Date.now() + RETRY_MS;
      return good ? { state: "ok", ...good, stale: true } : { state: "down" };
    }).then((p) => { part = p; running = null; return p; });
    return running;
  };
}

// Shorter than the page's own period (REFRESH_MS), so that each of its requests finds new prices.
const loadCrypto = cached("crypto", 45_000, crypto);
const loadMetals = cached("metals", 45_000, metals);
const loadFx = cached("fx", 30 * 60_000, fx);

export async function getMarkets(): Promise<Markets> {
  const [c, m, f] = await Promise.all([loadCrypto(), loadMetals(), loadFx()]);
  return { crypto: c, metals: m, fx: f };
}
