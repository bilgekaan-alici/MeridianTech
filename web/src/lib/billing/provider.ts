import "server-only";
import type { Locale } from "../i18n/dictionaries";
import { stripeProvider } from "./stripe";

/** Plans that can be bought. Enterprise is agreed with a person. */
export const PAID_PLANS = ["starter", "growth", "business"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];
export type BillingMode = "off" | "test" | "live";

/** What MeridianTech keeps of a subscription. The provider's own state is always asked for again, never taken from a message. */
export interface SubscriptionState { org: string; customer: string; subscription: string; status: string; plan: PaidPlan | null; periodEnd: string | null; cancelAt: string | null }
/** A message whose signature was checked. `subscription` is null when it does not change one. */
export interface BillingEvent { id: string; type: string; live: boolean; subscription: string | null }

/**
 * Everything the rest of the application needs from a payment provider. Stripe is the only one written, in test mode:
 * it does not open accounts for companies in Türkiye, so a local provider has to be added before anybody can pay.
 * The database function apply_subscription still records the provider as "stripe"; a second provider needs a migration.
 */
export interface BillingProvider {
  /** "live" needs a deliberate second switch; "off" also covers an incomplete setup. */
  mode(): BillingMode;
  /** Address of the provider's payment page. Card data is typed there, never here. */
  checkout(x: { plan: PaidPlan; org: string; userId: string; customer: string | null; email: string | undefined; back: string; locale: Locale }): Promise<string | null>;
  /** The provider's page for changing the card or plan, invoices and cancelling. */
  portal(x: { customer: string; back: string; locale: Locale }): Promise<string>;
  /** null when the signature is missing or wrong. */
  verify(body: string, headers: Headers): Promise<BillingEvent | null>;
  /** null when the subscription was not made by this application. */
  read(subscription: string): Promise<SubscriptionState | null>;
}

export const billingProvider = (): BillingProvider => stripeProvider;
