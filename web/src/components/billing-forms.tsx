"use client";
import { useActionState, useEffect } from "react";
import { openPortal, startCheckout, type BillingResult } from "@/lib/actions/billing";
import type { Dict } from "@/lib/i18n/dictionaries";

const primary = "rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40";

/** Leaves for the provider's page once the server has created it. */
function useLeave(s: BillingResult) { useEffect(() => { if (s?.ok) window.location.assign(s.url); }, [s]); }
const Err = ({ t, s }: { t: Dict; s: BillingResult }) => s && !s.ok && <p role="alert" className="mt-1 text-xs text-neg">{t.bill.msg[s.msg]}</p>;

export function ChoosePlan({ t, plan, label }: { t: Dict; plan: string; label: string }) {
  const [state, action, pending] = useActionState(startCheckout, null);
  useLeave(state);
  return <form action={action}><input type="hidden" name="plan" value={plan} /><button disabled={pending || state?.ok} aria-label={`${t.bill.choose}: ${label}`} className={primary}>{pending || state?.ok ? t.bill.opening : t.bill.choose}</button><Err t={t} s={state} /></form>;
}

export function ManageSubscription({ t }: { t: Dict }) {
  const [state, action, pending] = useActionState(openPortal, null);
  useLeave(state);
  return <form action={action}><button disabled={pending || state?.ok} className={primary}>{pending || state?.ok ? t.bill.opening : t.bill.manage}</button><Err t={t} s={state} /></form>;
}
