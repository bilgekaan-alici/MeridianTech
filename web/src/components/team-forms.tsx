"use client";
import { useActionState, useRef, useState } from "react";
import {
  acceptInvitation, changeMemberRole, createInvitation, leaveOrganization, removeMember, revokeInvitation, switchOrganization, type TeamResult,
} from "@/lib/actions/team";
import type { Dict } from "@/lib/i18n/dictionaries";
import type { Role } from "@/lib/team/roles";

const input = "mt-1 w-full rounded border border-line bg-surface px-2 py-1 text-sm";
const btn = "rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40";

function Msg({ t, state }: { t: Dict; state: TeamResult }) {
  if (!state) return null;
  const m = t.team.msg as Record<string, string>;
  return <p role="status" className={`text-xs ${state.ok ? "text-pos" : "text-neg"}`}>{m[state.msg] ?? `${m.error}: ${state.msg}`}</p>;
}

export function InviteForm({ t, roles, canMail }: { t: Dict; roles: Role[]; canMail: boolean }) {
  const [state, action, pending] = useActionState(createInvitation, null);
  const [copied, setCopied] = useState(false);
  const link = state?.ok && state.token ? `${location.origin}/invite/${state.token}` : null;
  return (
    <div className="space-y-3">
      <form action={action} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
        <label className="block text-sm"><span className="text-muted">{t.team.inviteEmail}</span>
          <input name="email" type="email" required maxLength={254} autoComplete="off" className={input} /></label>
        <label className="block text-sm"><span className="text-muted">{t.team.inviteRole}</span>
          <select name="role" defaultValue={roles.includes("viewer") ? "viewer" : roles[0]} className={input}>
            {roles.map((r) => <option key={r} value={r}>{t.org.roleName[r]}</option>)}
          </select></label>
        <button disabled={pending} className={btn}>{t.team.sendInvite}</button>
        {canMail && <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="sendMail" defaultChecked /> {t.mail.inviteByMail}</label>}
      </form>
      <p className="text-xs text-muted">{canMail ? t.mail.inviteNote : t.team.inviteNote}</p>
      {state?.mail && <p role="status" className={`text-xs ${state.mail === "sent" ? "text-pos" : "text-neg"}`}>{state.mail === "sent" ? t.mail.inviteSent : t.mail.inviteFailed}</p>}
      {link ? (
        <div className="rounded border border-line bg-surface-2 p-3">
          <label className="block text-xs"><span className="text-muted">{t.team.inviteLink}</span>
            <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} className={`${input} font-mono text-xs`} /></label>
          <button type="button" className="mt-2 text-xs text-gold underline" onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true); }}>
            {copied ? t.team.copied : t.team.copy}
          </button>
        </div>
      ) : <Msg t={t} state={state} />}
    </div>
  );
}

export function RevokeInviteButton({ t, id, email }: { t: Dict; id: string; email: string }) {
  const [state, action, pending] = useActionState(revokeInvitation, null);
  if (state?.ok) return <Msg t={t} state={state} />;
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <button disabled={pending} aria-label={`${t.team.revoke}: ${email}`} className="text-xs text-muted underline-offset-2 hover:text-neg hover:underline">{t.team.revoke}</button>
      <Msg t={t} state={state} />
    </form>
  );
}

export function MemberControls({ t, userId, current, roles, email }: { t: Dict; userId: string; current: Role; roles: Role[]; email: string }) {
  const [roleState, roleAction, rolePending] = useActionState(changeMemberRole, null);
  const [rmState, rmAction, rmPending] = useActionState(removeMember, null);
  const [confirm, setConfirm] = useState(false);
  if (rmState?.ok) return <Msg t={t} state={rmState} />;
  return (
    <div className="space-y-1">
      <form action={roleAction} className="flex items-center gap-2">
        <input type="hidden" name="userId" value={userId} />
        <select name="role" defaultValue={current} aria-label={`${t.team.role}: ${email}`} className="rounded border border-line bg-surface px-1 py-0.5 text-xs">
          {roles.map((r) => <option key={r} value={r}>{t.org.roleName[r]}</option>)}
        </select>
        <button disabled={rolePending} className="text-xs text-gold underline-offset-2 hover:underline">{t.team.change}</button>
        {!confirm && <button type="button" onClick={() => setConfirm(true)} aria-label={`${t.team.remove}: ${email}`} className="text-xs text-muted underline-offset-2 hover:text-neg hover:underline">{t.team.remove}</button>}
      </form>
      <Msg t={t} state={roleState} />
      {confirm && (
        <form action={rmAction} className="max-w-xs space-y-1 rounded border border-line bg-surface-2 p-2">
          <input type="hidden" name="userId" value={userId} />
          <p className="text-[11px] text-muted">{t.team.removeHelp}</p>
          <div className="flex items-center gap-2">
            <button disabled={rmPending} className="rounded bg-neg px-2 py-0.5 text-xs text-white disabled:opacity-40">{t.team.removeConfirm}</button>
            <button type="button" onClick={() => setConfirm(false)} className="px-1 text-xs text-muted">{t.team.cancel}</button>
          </div>
          <Msg t={t} state={rmState} />
        </form>
      )}
    </div>
  );
}

export function LeaveOrgButton({ t }: { t: Dict }) {
  const [state, action, pending] = useActionState(leaveOrganization, null);
  const [confirm, setConfirm] = useState(false);
  if (!confirm) return <button type="button" onClick={() => setConfirm(true)} className="text-xs text-muted underline-offset-2 hover:text-neg hover:underline">{t.team.leave}</button>;
  return (
    <form action={action} className="max-w-sm space-y-1 rounded border border-line bg-surface-2 p-2">
      <p className="text-[11px] text-muted">{t.team.leaveHelp}</p>
      <div className="flex items-center gap-2">
        <button disabled={pending} className="rounded bg-neg px-2 py-0.5 text-xs text-white disabled:opacity-40">{t.team.leaveConfirm}</button>
        <button type="button" onClick={() => setConfirm(false)} className="px-1 text-xs text-muted">{t.team.cancel}</button>
      </div>
      <Msg t={t} state={state} />
    </form>
  );
}

export function AcceptInviteForm({ t, token }: { t: Dict; token: string }) {
  const [state, action, pending] = useActionState(acceptInvitation, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="token" value={token} />
      <button disabled={pending} className="w-full rounded bg-gold px-4 py-2 text-sm font-medium text-navy disabled:opacity-50">{t.team.acceptButton}</button>
      <Msg t={t} state={state} />
    </form>
  );
}

/** Shown in the header only when the user belongs to more than one organization. */
export function OrgSwitcher({ label, orgs, active }: { label: string; orgs: { orgId: string; name: string }[]; active: string }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={switchOrganization} className="min-w-0">
      <label className="flex min-w-0 items-center gap-2 text-sm text-muted"><span className="sr-only">{label}</span>
        <select name="orgId" defaultValue={active} onChange={() => form.current?.requestSubmit()} className="max-w-56 truncate rounded border border-line bg-surface px-2 py-1 text-sm">
          {orgs.map((o) => <option key={o.orgId} value={o.orgId}>{o.name}</option>)}
        </select>
      </label>
    </form>
  );
}
