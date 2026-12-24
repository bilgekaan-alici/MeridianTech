"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createBrowserClient } from "@supabase/ssr";
import { checkNewPassword, isNetworkError, PASSWORD_MIN, signInErrorKey } from "@/lib/account/password";
import { PasswordInput } from "@/components/password-input";
import type { Dict } from "@/lib/i18n/dictionaries";

const field = "mt-1 w-full rounded border border-line bg-surface px-3 py-2";

/** `next` is pre-validated by safeNext() (an invitation link) or absent. */
export function AuthForm({ mode, t, configured, url, anon, next, notice }: { mode: "sign-in" | "sign-up"; t: Dict; configured: boolean; url: string; anon: string; next?: string | null; notice?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(notice ? { ok: false, text: notice } : null);
  const [busy, setBusy] = useState(false);

  if (!configured) {
    return (
      <div className="space-y-4 text-sm">
        <p className="rounded bg-gold-soft px-3 py-2">{t.auth.notConfigured}</p>
        <Link href="/app" className="block rounded bg-gold px-4 py-2 text-center font-medium text-navy">{t.auth.exploreDemo}</Link>
      </div>
    );
  }
  const sb = createBrowserClient(url, anon);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg(null);
    if (mode === "sign-up") { const bad = checkNewPassword(password, confirm); if (bad) return setMsg({ ok: false, text: t.account[bad] }); }
    setBusy(true);
    const res = mode === "sign-in"
      ? await sb.auth.signInWithPassword({ email, password })
      : await sb.auth.signUp({ email, password, options: { emailRedirectTo: `${location.origin}/auth/callback?next=${encodeURIComponent(next ?? "/onboarding")}` } });
    setBusy(false);
    // Generic messages: do not reveal whether an account exists.
    if (res.error) { const k = signInErrorKey(res.error, mode); return setMsg({ ok: false, text: k === "weak" || k === "network" ? t.account[k] : t.auth[k] }); }
    setPassword(""); setConfirm("");
    if (mode === "sign-up") return setMsg({ ok: true, text: t.auth.checkEmail });
    const dest = next ?? "/app";
    // Two-step verification: with a verified factor the password alone gives an aal1 session; the code comes next.
    const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    const owed = aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2";
    router.push(owed ? `/mfa?next=${encodeURIComponent(dest)}` : dest); router.refresh();
  }
  async function reset() {
    if (!email) return setMsg({ ok: false, text: t.auth.enterEmail });
    setBusy(true); setMsg(null);
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/auth/callback?next=${encodeURIComponent("/app/settings?reset=1")}` });
    setBusy(false);
    // Only a connection problem is shown. Any other answer could reveal whether the address has an account.
    setMsg(isNetworkError(error) ? { ok: false, text: t.account.network } : { ok: true, text: t.auth.resetSent });
  }

  return (
    <form onSubmit={submit} className="space-y-3 text-sm">
      <label className="block"><span className="text-muted">{t.auth.email}</span>
        <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded border border-line bg-surface px-3 py-2" /></label>
      <PasswordInput t={t} label={t.auth.password} value={password} onChange={setPassword} autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
        minLength={mode === "sign-up" ? PASSWORD_MIN : undefined} strength={mode === "sign-up"} className={field} />
      {mode === "sign-up" && <PasswordInput t={t} label={t.auth.confirm} value={confirm} onChange={setConfirm} autoComplete="new-password" minLength={PASSWORD_MIN} className={field} />}
      <button disabled={busy} className="w-full rounded bg-gold px-4 py-2 font-medium text-navy disabled:opacity-50">{mode === "sign-in" ? t.auth.signIn : t.auth.signUp}</button>
      {mode === "sign-in" && <button type="button" onClick={reset} disabled={busy} className="text-xs text-muted underline">{t.auth.forgot}</button>}
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-pos" : "text-neg"}>{msg.text}</p>}
    </form>
  );
}
