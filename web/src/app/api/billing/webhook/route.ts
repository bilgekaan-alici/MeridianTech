import { logEvent } from "@/lib/log";
import { NextResponse } from "next/server";
import { billingProvider } from "@/lib/billing/provider";
import { supabaseService } from "@/lib/supabase/service";

const MAX_BYTES = 1_000_000;
const done = (outcome: string) => NextResponse.json({ received: true, outcome });

/**
 * Payment provider events. The signature proves the sender; the event itself only says which subscription to look at.
 * Its current state is then read from the provider, so late or reordered events cannot bring back an old state.
 * Any answer other than 2xx makes the provider try again.
 */
export async function POST(req: Request) {
  const provider = billingProvider(), mode = provider.mode();
  if (mode === "off") return NextResponse.json({ error: "billing_not_configured" }, { status: 503 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413 });
  const body = await req.text();
  if (body.length > MAX_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413 });

  const event = await provider.verify(body, req.headers);
  if (!event) return NextResponse.json({ error: "bad_signature" }, { status: 400 });
  if (event.live !== (mode === "live")) return done("other_mode");
  if (!event.subscription) return done("ignored");

  try {
    const fetchedAt = new Date().toISOString();
    const state = await provider.read(event.subscription);
    if (!state) return done("not_ours");
    if (state.status === "incomplete") return done("waiting_for_payment");
    if (!state.plan) throw new Error("price is not one of the configured plans");
    const { data, error } = await supabaseService().rpc("apply_subscription", {
      p_event_id: event.id, p_event_type: event.type, p_org: state.org, p_customer: state.customer, p_subscription: state.subscription,
      p_provider_status: state.status, p_plan: state.plan, p_period_end: state.periodEnd, p_cancel_at: state.cancelAt, p_fetched_at: fetchedAt,
    });
    if (error) throw new Error(`database: ${error.code}`);
    return done(String(data));
  } catch (e) {
    logEvent("error", "billing_webhook", { type: event.type, id: event.id, message: (e as Error).message });
    return NextResponse.json({ error: "not_processed" }, { status: 500 });
  }
}
