import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/billing/webhook/route";
import { billingMode, readSubscription, subscriptionIdOf } from "./stripe";

const ORG = "a0000000-0000-4000-8000-000000000001", SECRET = "whsec_unit";
const ENV = {
  STRIPE_SECRET_KEY: "sk_test_unit", STRIPE_WEBHOOK_SECRET: SECRET, STRIPE_LIVE_MODE: "", STRIPE_PRICE_STARTER: "price_s", STRIPE_PRICE_GROWTH: "price_g", STRIPE_PRICE_BUSINESS: "price_b",
  SUPABASE_SERVICE_ROLE_KEY: "service", NEXT_PUBLIC_SUPABASE_URL: "http://db.test", APP_URL: "https://app.test",
};
const subscription = (o: Record<string, unknown> = {}) => ({
  id: "sub_1", object: "subscription", status: "active", customer: "cus_1", metadata: { organization_id: ORG }, cancel_at: null, cancel_at_period_end: false,
  items: { data: [{ current_period_end: 1_800_000_000, price: { id: "price_g" } }] }, ...o,
});
const event = (type: string, object: unknown, livemode = false) => JSON.stringify({ id: "evt_1", object: "event", type, livemode, data: { object } });
const send = (body: string, secret = SECRET) => POST(new Request("https://app.test/api/billing/webhook", {
  method: "POST", body, headers: { "stripe-signature": new Stripe("sk_test_unit").webhooks.generateTestHeaderString({ payload: body, secret }) },
}));

/** The provider and the database, as the network sees them. */
let calls: { url: string; body: string }[]; let current: unknown; let rpc: { status: number; body: unknown };
beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
  calls = []; current = subscription(); rpc = { status: 200, body: "applied" };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, body: String(init?.body ?? "") });
    return url.startsWith("http://db.test") ? Response.json(rpc.body, { status: rpc.status }) : Response.json(current);
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("configuration", () => {
  it("is off unless everything is set, and a live key alone does not start real charges", () => {
    expect(billingMode()).toBe("test");
    for (const k of Object.keys(ENV).filter((x) => x !== "STRIPE_LIVE_MODE")) { vi.stubEnv(k, ""); expect(billingMode(), k).toBe("off"); vi.stubEnv(k, ENV[k as keyof typeof ENV]); }
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_unit"); expect(billingMode()).toBe("off");
    vi.stubEnv("STRIPE_LIVE_MODE", "true"); expect(billingMode()).toBe("live");
  });
  it("only the webhook may use the client that bypasses row-level security", () => {
    const src = resolve(__dirname, "../..");
    const users = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f) && /supabase\/service|SERVICE_ROLE_KEY/.test(readFileSync(resolve(src, f), "utf8")));
    expect(users.map((f) => f.replace(/\\/g, "/")).sort()).toEqual(["app/api/billing/webhook/route.ts", "lib/billing/stripe.ts", "lib/supabase/service.ts"]);
  });
});

describe("webhook", () => {
  it("refuses a missing or wrong signature before contacting anything", async () => {
    const body = event("customer.subscription.updated", subscription());
    expect((await send(body, "whsec_other")).status).toBe(400);
    expect((await POST(new Request("https://app.test/api/billing/webhook", { method: "POST", body }))).status).toBe(400);
    expect(calls).toEqual([]);
  });
  it("writes the provider's current state, not what the event says", async () => {
    current = subscription({ status: "past_due" });
    const r = await send(event("customer.subscription.updated", subscription({ items: { data: [{ price: { id: "price_b" } }] } })));
    expect(await r.json()).toEqual({ received: true, outcome: "applied" });
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual(["/v1/subscriptions/sub_1", "/rest/v1/rpc/apply_subscription"]);
    expect(JSON.parse(calls[1].body)).toMatchObject({ p_event_id: "evt_1", p_org: ORG, p_plan: "growth", p_provider_status: "past_due", p_customer: "cus_1", p_period_end: "2027-01-15T08:00:00.000Z", p_cancel_at: null });
  });
  it("asks for a retry when the database or the price setup fails", async () => {
    rpc = { status: 500, body: { code: "XX000", message: "x" } };
    expect((await send(event("customer.subscription.updated", subscription()))).status).toBe(500);
    current = subscription({ items: { data: [{ price: { id: "price_unknown" } }] } });
    expect((await send(event("customer.subscription.updated", subscription()))).status).toBe(500);
  });
  it("leaves other events, other modes, unpaid checkouts and foreign subscriptions alone", async () => {
    const outcome = async (body: string) => (await (await send(body)).json()).outcome;
    expect(await outcome(event("customer.created", { id: "cus_1" }))).toBe("ignored");
    expect(await outcome(event("customer.subscription.updated", subscription(), true))).toBe("other_mode");
    current = subscription({ status: "incomplete" });
    expect(await outcome(event("checkout.session.completed", { subscription: "sub_1" }))).toBe("waiting_for_payment");
    current = subscription({ metadata: {} });
    expect(await outcome(event("customer.subscription.created", subscription()))).toBe("not_ours");
    expect(calls.some((c) => c.url.startsWith("http://db.test"))).toBe(false);
  });
});

describe("reading", () => {
  const sub = (o: Record<string, unknown>) => readSubscription(subscription(o) as unknown as Stripe.Subscription);
  it("finds the end date however the cancellation was made", () => {
    expect(sub({ cancel_at_period_end: true })?.cancelAt).toBe("2027-01-15T08:00:00.000Z");
    expect(sub({ cancel_at: 1_700_000_000 })?.cancelAt).toBe("2023-11-14T22:13:20.000Z");
  });
  it("finds the subscription of an invoice", () => {
    const e = (o: unknown) => ({ type: "invoice.payment_failed", data: { object: o } }) as unknown as Stripe.Event;
    expect(subscriptionIdOf(e({ parent: { subscription_details: { subscription: "sub_9" } } }))).toBe("sub_9");
    expect(subscriptionIdOf(e({ parent: null }))).toBeNull();
  });
});
