import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildDemoWorkspace } from "../data/demo";
import { mlAnalyses, mlHealth } from "./client";

beforeEach(() => { vi.stubEnv("ML_SERVICE_URL", "http://ml.test/"); vi.stubEnv("ML_SERVICE_TOKEN", "tok"); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const answer = (f: (url: string, init: RequestInit) => Response | Promise<Response>) => { const m = vi.fn(async (u: string, i: RequestInit) => f(u, i)); vi.stubGlobal("fetch", m); return m; };

it("is off without an address, and makes no request", async () => {
  vi.stubEnv("ML_SERVICE_URL", "");
  const m = answer(() => new Response());
  expect(await mlHealth()).toEqual({ state: "off" });
  expect(m).not.toHaveBeenCalled();
});
it("is down on an error status, an unexpected answer or a network failure, and logs no data", async () => {
  answer(() => new Response("{}", { status: 500 }));
  expect(await mlHealth()).toEqual({ state: "down" });
  answer(() => Response.json({ status: "ok" }));
  expect(await mlHealth()).toEqual({ state: "down" });
  answer(() => { throw new TypeError("fetch failed"); });
  expect(await mlHealth()).toEqual({ state: "down" });
});
it("sends the token, ids and amounts, but no names", async () => {
  const ws = buildDemoWorkspace("2026-12-18");
  const m = answer(() => new Response("{}", { status: 503 }));
  const r = await mlAnalyses(ws);
  expect(Object.values(r).map((x) => x.state)).toEqual(["down", "down", "down", "down"]);
  expect(m.mock.calls.map(([u]) => u).sort()).toEqual(["anomalies", "forecast/cashflow", "receivables-risk", "trend"].map((p) => `http://ml.test/v1/${p}`));
  const sent = m.mock.calls.map(([, i]) => String(i.body)).join("");
  for (const p of [...ws.customers, ...ws.suppliers]) expect(sent).not.toContain(p.name);
  expect(m.mock.calls.every(([, i]) => (i.headers as Record<string, string>).Authorization === "Bearer tok")).toBe(true);
  expect(JSON.parse(String(m.mock.calls.find(([u]) => u.endsWith("risk"))![1].body)).paid.length).toBeGreaterThan(10);
});

/** Against a running service: ML_TEST_URL=http://127.0.0.1:8000 ML_TEST_TOKEN=... npx vitest run src/lib/ml */
it.runIf(process.env.ML_TEST_URL)("the real service answers all four analyses in the expected shape", async () => {
  vi.stubEnv("ML_SERVICE_URL", process.env.ML_TEST_URL!); vi.stubEnv("ML_SERVICE_TOKEN", process.env.ML_TEST_TOKEN!);
  expect((await mlHealth()).state).toBe("ok");
  const r = await mlAnalyses(buildDemoWorkspace("2026-12-18"));
  for (const x of Object.values(r)) expect(x).toMatchObject({ state: "ok", data: { insufficient_data: false } });
  vi.stubEnv("ML_SERVICE_TOKEN", "wrong");
  expect((await mlAnalyses(buildDemoWorkspace("2026-12-18"))).trend.state).toBe("down");
});
