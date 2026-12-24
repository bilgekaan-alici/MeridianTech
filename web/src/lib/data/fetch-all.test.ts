import { describe, expect, it } from "vitest";
import { fetchAll } from "./fetch-all";

const server = (total: number, cap: number) => {
  const all = Array.from({ length: total }, (_, i) => i);
  const calls: number[] = [];
  return { calls, page: async (from: number, to: number) => { calls.push(from); return { data: all.slice(from, Math.min(to + 1, from + cap)), error: null, count: total }; } };
};

describe("fetchAll", () => {
  it("reads past the 1,000-row response cap without gaps or duplicates", async () => {
    const s = server(2345, 1000);
    const rows = await fetchAll(s.page);
    expect(rows).toEqual(Array.from({ length: 2345 }, (_, i) => i));
    expect(s.calls).toEqual([0, 1000, 2000]);
  });
  it("still reads everything when the server cap is below the page size", async () => {
    expect(await fetchAll(server(950, 300).page)).toHaveLength(950);
  });
  it("makes one request for an empty or small table", async () => {
    const s = server(0, 1000);
    expect(await fetchAll(s.page)).toEqual([]);
    expect(s.calls).toHaveLength(1);
  });
  it("throws instead of returning partial data", async () => {
    await expect(fetchAll(async () => ({ data: null, error: { message: "x" } }))).rejects.toThrow("workspace_load_failed");
    await expect(fetchAll(async (from) => ({ data: from ? [] : [1], error: null, count: 5 }))).rejects.toThrow("workspace_load_incomplete");
  });
});
