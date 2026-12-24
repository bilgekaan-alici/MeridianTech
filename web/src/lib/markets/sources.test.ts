import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Markets } from "./types";

const coins = { data: [{ symbol: "BTC", name: "Bitcoin", price_usd: "46000.5", percent_change_24h: "-2.25" }, { symbol: "ETH", name: "Ethereum", price_usd: "abc", percent_change_24h: null }, { symbol: "XYZ", name: "Unknown", price_usd: "1", percent_change_24h: "0" }], info: { time: 1797778201 } };
const metal = (price: number) => ({ price, currency: "USD", updatedAt: "2026-12-20T14:48:32Z" });
const rates = [["2026-12-17", 40, 0.8], ["2026-12-18", 50, 0.8]].flatMap(([date, t, e]) => [{ date, base: "USD", quote: "TRY", rate: t }, { date, base: "USD", quote: "EUR", rate: e }]);

let calls: string[], broken: string[], answers: Record<string, unknown>;
let load: () => Promise<Markets>;
const host = (u: string) => new URL(u).hostname;

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-20T15:00:00Z"), toFake: ["Date"] });
  vi.stubEnv("MARKET_DATA", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  calls = []; broken = [];
  answers = { "api.coinlore.net": coins, "api.gold-api.com": metal(3110.34768), "api.frankfurter.dev": rates };
  vi.stubGlobal("fetch", async (u: string) => {
    calls.push(u);
    if (broken.includes(host(u))) throw new Error("down");
    return new Response(JSON.stringify(answers[host(u)]));
  });
  vi.resetModules(); // a fresh cache for every test
  load = (await import("./sources")).getMarkets;
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("market prices", () => {
  it("reads prices, leaves out unreadable ones and converts currencies through the dollar", async () => {
    const m = await load();
    expect(m.crypto).toEqual({ state: "ok", at: "2026-12-20T14:50:01.000Z", stale: false, rows: [{ code: "BTC", name: "Bitcoin", usd: 46000.5, changePct: -2.25 }] });
    expect(m.metals).toMatchObject({ state: "ok", rows: [{ code: "XAU", usd: 3110.34768 }, { code: "XAG" }] });
    if (m.fx.state !== "ok") throw new Error("fx");
    expect(m.fx.at).toBe("2026-12-18");
    expect(m.fx.rows.map((r) => r.code)).toEqual(["USD", "EUR"]);
    expect(m.fx.rows[0].tryRate).toBe(50);
    expect(m.fx.rows[0].changePct).toBeCloseTo(25);
    expect(m.fx.rows[1].tryRate).toBeCloseTo(62.5);
  });

  it("asks each source once, however many people look at the same time, and again after a minute", async () => {
    await Promise.all([load(), load(), load()]);
    await load();
    expect(calls).toHaveLength(4);
    vi.setSystemTime(Date.now() + 61_000);
    await load();
    expect(calls.map(host).filter((h) => h === "api.coinlore.net")).toHaveLength(2);
    expect(calls.map(host).filter((h) => h === "api.frankfurter.dev")).toHaveLength(1);
  });

  it("keeps the last known prices, marked as old, when a source stops; then recovers", async () => {
    await load();
    broken = ["api.coinlore.net"];
    vi.setSystemTime(Date.now() + 61_000);
    const m = await load();
    expect(m.crypto).toMatchObject({ state: "ok", stale: true, at: "2026-12-20T14:50:01.000Z" });
    expect(m.metals).toMatchObject({ stale: false });
    broken = [];
    vi.setSystemTime(Date.now() + 16_000);
    expect((await load()).crypto).toMatchObject({ stale: false });
  });

  it("shows nothing instead of a wrong price when an answer has an unexpected form", async () => {
    answers["api.gold-api.com"] = { price: -5, currency: "USD", updatedAt: "2026-12-20T14:48:32Z" };
    answers["api.frankfurter.dev"] = { message: "error" };
    const m = await load();
    expect(m.metals).toEqual({ state: "down" });
    expect(m.fx).toEqual({ state: "down" });
    expect(m.crypto.state).toBe("ok");
  });

  it("sends nothing outside when turned off", async () => {
    vi.stubEnv("MARKET_DATA", "off");
    expect(await load()).toEqual({ crypto: { state: "off" }, metals: { state: "off" }, fx: { state: "off" } });
    expect(calls).toEqual([]);
  });
});
