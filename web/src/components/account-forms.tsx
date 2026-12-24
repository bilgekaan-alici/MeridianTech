"use client";
import { useActionState, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { LogOut } from "lucide-react";
import { changePassword, signOut, signOutOthers } from "@/lib/actions/account";
import { confirmMfaEnroll, disableMfa, redeemRecoveryCode, renewRecoveryCodes, startMfaEnroll, verifyMfaLogin } from "@/lib/actions/mfa";
import { checkNewPassword, PASSWORD_MIN, type PasswordResult } from "@/lib/account/password";
import { PasswordInput } from "./password-input";
import { groupSecret, type MfaMsg, type MfaResult } from "@/lib/account/mfa";
import type { Dict } from "@/lib/i18n/dictionaries";

const input = "mt-1 w-full rounded border border-line bg-surface px-2 py-1 text-sm";

function SignOutSubmit({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="flex items-center gap-1.5 rounded border border-line px-2 py-1 text-xs text-muted hover:text-ink disabled:opacity-50">
      <LogOut size={13} aria-hidden />{pending ? pendingLabel : label}
    </button>
  );
}

export function SignOutButton({ t }: { t: Dict }) {
  return <form action={signOut}><SignOutSubmit label={t.common.signOut} pendingLabel={t.account.signingOut} /></form>;
}

export function PasswordForm({ t, askCurrent }: { t: Dict; askCurrent: boolean }) {
  const a = t.account;
  const empty = { current: "", password: "", confirm: "" };
  const [v, setV] = useState(empty);
  const [state, action, pending] = useActionState(async (prev: PasswordResult, fd: FormData): Promise<PasswordResult> => {
    const bad = checkNewPassword(fd.get("password"), fd.get("confirm")); // the server checks again
    if (bad) return { ok: false, msg: bad };
    try {
      const r = await changePassword(prev, fd);
      if (r?.ok) setV(empty); // only after Supabase confirmed the change
      return r;
    } catch { return { ok: false, msg: "network" }; }
  }, null);
  const set = (k: keyof typeof v) => (x: string) => setV((o) => ({ ...o, [k]: x }));
  return (
    <form action={action} className="grid max-w-md gap-3">
      {askCurrent && <PasswordInput t={t} label={a.currentPassword} name="current" value={v.current} onChange={set("current")} autoComplete="current-password" className={input} />}
      <PasswordInput t={t} label={a.newPassword} name="password" value={v.password} onChange={set("password")} autoComplete="new-password" minLength={PASSWORD_MIN} strength className={input} />
      <PasswordInput t={t} label={a.confirmPassword} name="confirm" value={v.confirm} onChange={set("confirm")} autoComplete="new-password" minLength={PASSWORD_MIN} className={input} />
      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40">{a.save}</button>
        {state && <p role="status" className={`text-xs ${state.ok ? "text-pos" : "text-neg"}`}>{a[state.msg]}</p>}
      </div>
    </form>
  );
}

/** Ends every other session of this account. This browser stays signed in. */
export function SignOutOthersForm({ t }: { t: Dict }) {
  const a = t.account;
  const [state, action, pending] = useActionState(async () => { try { return await signOutOthers(); } catch { return { ok: false }; } }, null);
  return (
    <form action={action} className="mt-5 border-t border-line pt-4">
      <p className="mb-2 max-w-2xl text-xs text-muted">{a.othersHelp}</p>
      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded border border-line px-3 py-1.5 text-xs disabled:opacity-40">{a.others}</button>
        {state && <p role="status" className={`text-xs ${state.ok ? "text-pos" : "text-neg"}`}>{state.ok ? a.othersDone : a.othersFailed}</p>}
      </div>
    </form>
  );
}

const btn = "rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40";

function CodeInput({ label, autoFocus }: { label: string; autoFocus?: boolean }) {
  return (
    <label className="block text-sm"><span className="text-muted">{label}</span>
      <input name="code" required autoFocus={autoFocus} inputMode="numeric" autoComplete="one-time-code" maxLength={7} className={`${input} font-mono tracking-widest`} /></label>
  );
}

function Status({ state, text }: { state: { ok: boolean; msg: MfaMsg } | null; text: Dict["mfa"] }) {
  return state ? <p role="status" className={`text-xs ${state.ok ? "text-pos" : "text-neg"}`}>{text[state.msg]}</p> : null;
}

/** Setup: nothing is switched on until the first code from the app is confirmed. */
function MfaSetup({ t, state, action, pending }: { t: Dict; state: MfaResult; action: (fd: FormData) => void; pending: boolean }) {
  const m = t.mfa;
  const [setup, setSetup] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [startMsg, setStartMsg] = useState<MfaMsg | null>(null);
  const [starting, startTransition] = useTransition();

  if (!setup) {
    return (
      <div className="flex items-center gap-3">
        <button type="button" disabled={starting} className={btn} onClick={() => startTransition(async () => {
          setStartMsg(null);
          const r = await startMfaEnroll();
          if (r.ok) setSetup({ factorId: r.factorId, qr: r.qr, secret: r.secret }); else setStartMsg(r.msg);
        })}>{starting ? m.starting : m.start}</button>
        {startMsg && <p role="status" className="text-xs text-neg">{m[startMsg]}</p>}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[auto_minmax(0,1fr)]">
      {/* eslint-disable-next-line @next/next/no-img-element -- an inline data: URI made by Supabase Auth, nothing to optimize */}
      <img src={setup.qr} alt="QR" width={168} height={168} className="rounded bg-white p-2" />
      <div className="min-w-0">
        <p className="text-sm">{m.scan}</p>
        <p className="mt-3 text-xs text-muted">{m.key}</p>
        <code className="block select-all break-all font-mono text-sm">{groupSecret(setup.secret)}</code>
        <form action={action} className="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="factorId" value={setup.factorId} />
          <CodeInput label={m.code} autoFocus />
          <button disabled={pending} className={btn}>{m.confirm}</button>
          <button type="button" onClick={() => setSetup(null)} className="px-2 py-1.5 text-xs text-muted hover:text-ink">{m.cancel}</button>
        </form>
        <div className="mt-2"><Status state={state} text={m} /></div>
      </div>
    </div>
  );
}

function MfaDisable({ t }: { t: Dict }) {
  const m = t.mfa;
  const [state, action, pending] = useActionState(disableMfa, null);
  return (
    <form action={action} className="grid max-w-md gap-2">
      <p className="text-xs text-muted">{m.disableHelp}</p>
      <div className="flex flex-wrap items-end gap-2">
        <CodeInput label={m.code} />
        <button disabled={pending} className="rounded border border-neg px-3 py-1.5 text-xs text-neg disabled:opacity-40">{m.disable}</button>
      </div>
      <Status state={state} text={m} />
    </form>
  );
}

/** The codes are in memory only: leaving the page without saving them means creating a new set. */
function RecoveryCodes({ t, codes, onDone }: { t: Dict; codes: string[]; onDone: () => void }) {
  const r = t.recovery;
  const [copied, setCopied] = useState(false);
  return (
    <div role="alert" className="max-w-md rounded border border-gold bg-gold-soft p-4">
      <p className="text-sm">{r.save}</p>
      <ul className="my-3 grid select-all grid-cols-1 gap-1 font-mono text-sm sm:grid-cols-2">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="flex gap-2">
        <button type="button" className="rounded border border-line px-3 py-1.5 text-xs" onClick={async () => { await navigator.clipboard.writeText(codes.join("\n")); setCopied(true); }}>{copied ? r.copied : r.copy}</button>
        <button type="button" className={btn} onClick={onDone}>{r.done}</button>
      </div>
    </div>
  );
}

function RecoveryRenew({ t, left, state, action, pending }: { t: Dict; left: number; state: MfaResult; action: (fd: FormData) => void; pending: boolean }) {
  const r = t.recovery;
  return (
    <form action={action} className="grid max-w-md gap-2">
      <h3 className="text-sm font-medium">{r.title}</h3>
      <p className={`text-xs ${left ? "text-muted" : "text-warn"}`}>{left ? r.left.replace("{n}", String(left)) : r.none}</p>
      <p className="text-xs text-muted">{r.createHelp}</p>
      <div className="flex flex-wrap items-end gap-2">
        <CodeInput label={t.mfa.code} />
        <button disabled={pending} className={btn}>{r.create}</button>
      </div>
      {state && !state.ok && <Status state={state} text={t.mfa} />}
    </form>
  );
}

/** Holds the results of both forms, so new codes stay on screen when the page refreshes to the "on" state. */
export function MfaSettings({ t, enabled, codesLeft }: { t: Dict; enabled: boolean; codesLeft: number }) {
  const [setup, setupAction, setupPending] = useActionState(confirmMfaEnroll, null);
  const [renew, renewAction, renewPending] = useActionState(renewRecoveryCodes, null);
  const [seen, setSeen] = useState<string[][]>([]);
  const codes = [renew?.codes, setup?.codes].find((c) => c && !seen.includes(c));
  if (codes) return <RecoveryCodes t={t} codes={codes} onDone={() => setSeen([renew?.codes ?? [], setup?.codes ?? []])} />;
  if (!enabled) return <MfaSetup t={t} state={setup} action={setupAction} pending={setupPending} />;
  return (
    <div className="space-y-6">
      {setup?.codesFailed && !renew?.ok && <p role="alert" className="text-xs text-warn">{t.recovery.createFailed}</p>}
      <RecoveryRenew t={t} left={codesLeft} state={renew} action={renewAction} pending={renewPending} />
      <MfaDisable t={t} />
    </div>
  );
}

/** The second step at sign-in: a code from the app, or a recovery code. */
export function MfaLoginForm({ t, next }: { t: Dict; next: string }) {
  const m = t.mfa, r = t.recovery;
  const [recovery, setRecovery] = useState(false);
  const [state, action, pending] = useActionState(verifyMfaLogin, null);
  const [rec, recAction, recPending] = useActionState(redeemRecoveryCode, null);
  const submit = "w-full rounded bg-gold px-4 py-2 font-medium text-navy disabled:opacity-40";
  return (
    <>
      {recovery ? (
        <form key="recovery" action={recAction} className="space-y-3 text-sm">
          <p className="text-xs text-muted">{r.useHelp}</p>
          <label className="block text-sm"><span className="text-muted">{r.code}</span>
            <input name="code" required autoFocus autoComplete="off" spellCheck={false} maxLength={24} placeholder="xxxx-xxxx-xxxx-xxxx" className={`${input} font-mono`} /></label>
          <button disabled={recPending} className={submit}>{r.submit}</button>
          {rec && <p role="status" className="text-xs text-neg">{rec.msg === "invalid" ? r.invalid : m[rec.msg]}</p>}
        </form>
      ) : (
        <form key="totp" action={action} className="space-y-3 text-sm">
          <input type="hidden" name="next" value={next} />
          <CodeInput label={m.code} autoFocus />
          <button disabled={pending} className={submit}>{m.verify}</button>
          <Status state={state} text={m} />
        </form>
      )}
      <button type="button" onClick={() => setRecovery(!recovery)} className="mt-4 text-xs text-gold underline-offset-2 hover:underline">{recovery ? r.back : r.use}</button>
    </>
  );
}
