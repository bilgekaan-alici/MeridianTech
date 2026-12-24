"use server";
import { z } from "zod";
import { logEvent } from "../log";
import { billingProvider, PAID_PLANS } from "../billing/provider";
import { appUrl } from "../email/send";
import { getLocale } from "../i18n/server";
import { userLimit } from "../ratelimit";
import { ADMIN_ROLES, orgContext } from "../supabase/org-context";

export type BillingResult = { ok: true; url: string } | { ok: false; msg: "notConfigured" | "forbidden" | "rateLimited" | "alreadySubscribed" | "noSubscription" | "failed" } | null;
const no = (msg: Exclude<BillingResult, { ok: true } | null>["msg"]): BillingResult => ({ ok: false, msg });

async function start() {
  if (billingProvider().mode() === "off") return no("notConfigured");
  const ctx = await orgContext(ADMIN_ROLES);
  if (!ctx.ok) return no("forbidden");
  if (!(await userLimit(ctx.sb, "billing")).ok) return no("rateLimited");
  const { data, error } = await ctx.sb.from("subscriptions").select("provider_customer,provider_ref,provider_status").eq("organization_id", ctx.org).maybeSingle();
  if (error || !data) return no("failed");
  const running = !!data.provider_ref && !["canceled", "incomplete_expired"].includes(data.provider_status ?? "");
  return { ctx, customer: data.provider_customer as string | null, running };
}

/** Opens the provider's payment page. The plan changes only when the provider confirms it to the webhook. */
export async function startCheckout(_: BillingResult, fd: FormData): Promise<BillingResult> {
  const plan = z.enum(PAID_PLANS).safeParse(fd.get("plan"));
  if (!plan.success) return no("failed");
  const s = await start();
  if (!s || !("ctx" in s)) return s;
  if (s.running) return no("alreadySubscribed"); // changed on the provider's page, so nobody pays twice
  const { data: { user } } = await s.ctx.sb.auth.getUser();
  try {
    const url = await billingProvider().checkout({ plan: plan.data, org: s.ctx.org, userId: s.ctx.userId, customer: s.customer, email: user?.email, back: `${appUrl()}/app/billing`, locale: await getLocale() });
    return url ? { ok: true, url } : no("failed");
  } catch (e) {
    logEvent("error", "billing_checkout", { code: (e as { code?: string }).code ?? (e as Error).name });
    return no("failed");
  }
}

/** The provider's own page for changing plan, card and invoices, and for cancelling. */
export async function openPortal(): Promise<BillingResult> {
  const s = await start();
  if (!s || !("ctx" in s)) return s;
  if (!s.customer) return no("noSubscription");
  try {
    return { ok: true, url: await billingProvider().portal({ customer: s.customer, back: `${appUrl()}/app/billing`, locale: await getLocale() }) };
  } catch (e) {
    logEvent("error", "billing_portal", { code: (e as { code?: string }).code ?? (e as Error).name });
    return no("failed");
  }
}
