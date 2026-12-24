import { describe, expect, it } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { backtest, weeklyActualNet } from "./backtest";

const demo = buildDemoWorkspace("2026-12-18");
const since = (day: string) => ({ ...demo, transactions: demo.transactions.filter((t) => t.bookedOn >= day) });

describe("weekly history", () => {
  it("starts with the first record, not with invented zero weeks", () => {
    expect(weeklyActualNet(demo)).toHaveLength(52);
    const w = weeklyActualNet(since("2026-11-23"));
    expect(w[0].weekStart).toBe("2026-11-23");
    expect(w).toHaveLength(3);
    expect(weeklyActualNet({ ...demo, transactions: [] })).toEqual([]);
  });
  it("gives no model comparison below 8 weeks of data", () => {
    expect(backtest(since("2026-11-23"))).toMatchObject({ insufficient: true, results: [], selected: null });
    expect(backtest(demo).insufficient).toBe(false);
  });
});
