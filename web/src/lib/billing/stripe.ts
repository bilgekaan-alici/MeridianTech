import "server-only";
import Stripe from "stripe";
import { appUrl } from "../email/send";
import { PAID_PLANS, type BillingMode, type BillingProvider, type PaidPlan, type SubscriptionState } from "./provider";

const PRICE_ENV: Record<PaidPlan, string> = { starter: "STRIPE_PRICE_STARTER", growth: "STRIPE_PRICE_GROWTH", business: "STRIPE_PRICE_BUSINESS" };

export const priceOf = (plan: PaidPlan): string | null => process.env[PRICE_ENV[plan]] || null;
export const planOfPrice = (price: string | undefined): PaidPlan | null => (price ? PAID_PLANS.find((p) => priceOf(p) === price) ?? null : null);

/**
 * `live` needs a live key AND STRIPE_LIVE_MODE=true, so pasting a live key by mistake does not start real charges.
 * `off` also covers an incomplete setup: checkout must not take a payment that the webhook could not record.
 */
export function billingMode(): BillingMode {
  const e = process.env, key = e.STRIPE_SECRET_KEY ?? "";
  if (!e.STRIPE_WEBHOOK_SECRET || !e.SUPABASE_SERVICE_ROLE_KEY || !e.NEXT_PUBLIC_SUPABASE_URL || !appUrl() || !PAID_PLANS.every((p) => priceOf(p))) return "off";
  if (/^(sk|rk)_test_/.test(key)) return "test";
  return /^(sk|rk)_live_/.test(key) && e.STRIPE_LIVE_MODE === "true" ? "live" : "off";
}

export const stripeClient = (): Stripe => new Stripe(process.env.STRIPE_SECRET_KEY!, { timeout: 15_000, maxNetworkRetries: 1, telemetry: false, httpClient: Stripe.createFetchHttpClient() });

const iso = (sec: number | null | undefined) => (sec ? new Date(sec * 1000).toISOString() : null);

/** The parts of a subscription that MeridianTech keeps. null when it was not created by this application. */
export function readSubscription(s: Stripe.Subscription): SubscriptionState | null {
  const org = s.metadata?.organization_id;
  if (!org || !/^[0-9a-f-]{36}$/.test(org)) return null;
  const item = s.items.data[0];
  const periodEnd = item?.current_period_end ?? null;
  return {
    org, customer: typeof s.customer === "string" ? s.customer : s.customer.id, subscription: s.id, status: s.status, plan: planOfPrice(item?.price.id),
    periodEnd: iso(periodEnd), cancelAt: iso(s.cancel_at ?? (s.cancel_at_period_end ? periodEnd : null)),
  };
}

/** The subscription an event is about, or null for events that do not change one. */
export function subscriptionIdOf(e: Stripe.Event): string | null {
  const id = (v: string | { id: string } | null | undefined) => (typeof v === "string" ? v : v?.id ?? null);
  switch (e.type) {
    case "checkout.session.completed": return id(e.data.object.subscription);
    case "customer.subscription.created": case "customer.subscription.updated": case "customer.subscription.deleted":
    case "customer.subscription.paused": case "customer.subscription.resumed": return e.data.object.id;
    case "invoice.paid": case "invoice.payment_failed": return id(e.data.object.parent?.subscription_details?.subscription);
    default: return null;
  }
}

export const stripeProvider: BillingProvider = {
  mode: billingMode,
  async checkout({ plan, org, userId, customer, email, back, locale }) {
    const metadata = { organization_id: org };
    const session = await stripeClient().checkout.sessions.create({
      mode: "subscription", line_items: [{ price: priceOf(plan)!, quantity: 1 }], client_reference_id: org, metadata, subscription_data: { metadata },
      ...(customer ? { customer } : { customer_email: email }), locale, success_url: `${back}?checkout=done`, cancel_url: `${back}?checkout=cancelled`,
    }, { idempotencyKey: `checkout:${org}:${userId}:${plan}:${Math.floor(Date.now() / 60_000)}` }); // a double click opens one session
    return session.url;
  },
  portal: async ({ customer, back, locale }) => (await stripeClient().billingPortal.sessions.create({ customer, return_url: back, locale })).url,
  async verify(body, headers) {
    const signature = headers.get("stripe-signature");
    if (!signature) return null;
    try {
      const e = await stripeClient().webhooks.constructEventAsync(body, signature, process.env.STRIPE_WEBHOOK_SECRET!);
      return { id: e.id, type: e.type, live: e.livemode, subscription: subscriptionIdOf(e) };
    } catch {
      return null;
    }
  },
  read: async (id) => readSubscription(await stripeClient().subscriptions.retrieve(id)),
};
