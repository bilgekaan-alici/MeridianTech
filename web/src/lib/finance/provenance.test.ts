import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { FORECAST_METHOD, forecastInputs } from "./provenance";

describe("forecastInputs (stored with every forecast snapshot)", () => {
  it("records counts and latest dates of what the forecast was computed from", () => {
    const ws = buildDemoWorkspace("2026-12-15");
    const inp = forecastInputs(ws);
    expect(inp.engine).toBe(FORECAST_METHOD);
    expect(inp.asOf).toBe("2026-12-15");
    expect(inp.transactions).toBe(ws.transactions.length);
    expect(inp.invoices).toBe(ws.invoices.length);
    expect(inp.latestTransaction).toBe(ws.transactions.map((t) => t.bookedOn).sort().at(-1));
    expect(inp.latestFxRate).toBe(ws.rates.map((r) => r.rateDate).sort().at(-1));
    expect(inp.openInvoices).toBeLessThanOrEqual(inp.invoices);
  });

  it("holds no amounts or names", () => {
    const inp = forecastInputs(buildDemoWorkspace("2026-12-15"));
    for (const v of Object.values(inp)) expect(typeof v === "number" || typeof v === "string" || v === null).toBe(true);
    expect(JSON.stringify(inp)).not.toMatch(/Minor|name/i);
  });

  it("copes with an empty workspace", () => {
    const ws = { ...buildDemoWorkspace("2026-12-15"), transactions: [], invoices: [], payments: [], rates: [] };
    expect(forecastInputs(ws)).toMatchObject({ transactions: 0, latestTransaction: null, latestFxRate: null, openInvoices: 0 });
  });
});
