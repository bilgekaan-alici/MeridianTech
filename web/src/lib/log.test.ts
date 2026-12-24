import { afterEach, expect, it, vi } from "vitest";
import { onRequestError } from "@/instrumentation";
import { clean, logEvent } from "./log";

afterEach(() => vi.restoreAllMocks());

it("takes personal data and secrets out of log texts", () => {
  expect(clean("mail to ayse.k@example.com.tr failed")).toBe("mail to [address] failed");
  expect(clean("key sk_live_abc123 and whsec_x9 and eyJhbGciOi.eyJzdWIi.sig")).toBe("key [key] and [key] and [token]");
  expect(clean("iban TR33 0006 1005 1978 6457 8413 26 rejected")).not.toMatch(/\d{4}/);
  expect(clean("amount 1.250.000,50 for 1234567890")).toBe("amount [number] for [number]");
  expect(clean("GET /app/transactions?q=maas")).toBe("GET /app/transactions");
  expect(clean("x".repeat(900))).toHaveLength(300);
  expect(clean("price a0000000-0000-4000-8000-000000000001 code 23505")).toBe("price a0000000-0000-4000-8000-000000000001 code 23505");
});

it("writes one JSON line for a failed request, without its query", async () => {
  const out = vi.spyOn(console, "error").mockImplementation(() => {});
  await onRequestError(Object.assign(new Error("load failed for ayse@example.com"), { digest: "d1" }), { path: "/app/customers?q=ayse", method: "GET", headers: {} }, { routerKind: "App Router", routePath: "/app/customers", routeType: "render", renderSource: "react-server-components", revalidateReason: undefined });
  const line = JSON.parse(out.mock.calls[0][0] as string);
  expect(line).toMatchObject({ level: "error", event: "request_failed", method: "GET", route: "/app/customers", type: "render", digest: "d1", message: "load failed for [address]" });
  expect(JSON.stringify(line)).not.toContain("q=");
});

it("a warning is not an error", () => {
  const e = vi.spyOn(console, "error").mockImplementation(() => {}), w = vi.spyOn(console, "warn").mockImplementation(() => {});
  logEvent("warn", "slow_load", { ms: 4000 });
  expect([e.mock.calls.length, w.mock.calls.length]).toEqual([0, 1]);
});
