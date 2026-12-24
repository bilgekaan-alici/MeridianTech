"use client";
import { useActionState, useState, useTransition } from "react";
import { requestDeletion, saveProfile, withdrawDeletion } from "@/lib/actions/account";
import { EXPORT_TABLES } from "@/lib/export/tables";
import type { OpenRequest } from "@/lib/data/account";
import type { Dict } from "@/lib/i18n/dictionaries";

const input = "mt-1 w-full rounded border border-line bg-surface px-2 py-1 text-sm";
const gold = "rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40";
const ghost = "rounded border border-line px-3 py-1.5 text-xs hover:bg-surface-2 disabled:opacity-40";

export function ProfileForm({ t, fullName, email }: { t: Dict; fullName: string; email: string }) {
  const p = t.profile;
  const [state, action, pending] = useActionState(saveProfile, null);
  return (
    <form action={action} className="grid max-w-md gap-3">
      <p className="text-sm"><span className="text-muted">{p.email}: </span>{email}</p>
      <label className="block text-sm"><span className="text-muted">{p.name}</span><input name="fullName" defaultValue={fullName} maxLength={120} autoComplete="name" className={input} /></label>
      <div className="flex items-center gap-3">
        <button disabled={pending} className={gold}>{p.save}</button>
        {state && <p role="status" className={`text-xs ${state.ok ? "text-pos" : "text-neg"}`}>{p[state.msg]}</p>}
      </div>
    </form>
  );
}

export function ExportPanel({ t, admin }: { t: Dict; admin: boolean }) {
  const d = t.data;
  const [table, setTable] = useState<string>("transactions");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const get = (body: Record<string, string>) => start(async () => {
    setErr(null);
    const fd = new FormData();
    for (const [k, v] of Object.entries(body)) fd.set(k, v);
    const res = await fetch("/api/export", { method: "POST", body: fd }).catch(() => null);
    if (!res?.ok) { setErr(res?.status === 429 ? d.rateLimited : d.failed); return; }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "meridiantech-export";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });
  const row = "flex flex-wrap items-center justify-between gap-3";
  return (
    <div className="space-y-4 text-sm">
      {admin ? (
        <>
          <div className={row}>
            <div className="max-w-xl"><p>{d.all}</p><p className="text-xs text-muted">{d.allHelp}</p></div>
            <button type="button" disabled={busy} className={gold} onClick={() => get({ scope: "organization" })}>{d.download}</button>
          </div>
          <div className={row}>
            <label className="flex items-center gap-2">{d.table}
              <select value={table} onChange={(e) => setTable(e.target.value)} className="rounded border border-line bg-surface px-2 py-1 text-sm">{EXPORT_TABLES.map((x) => <option key={x}>{x}</option>)}</select>
            </label>
            <button type="button" disabled={busy} className={ghost} onClick={() => get({ scope: "table", table })}>{d.download}</button>
          </div>
        </>
      ) : <p className="text-xs text-muted">{d.adminOnly}</p>}
      <div className={row}><p>{d.me}</p><button type="button" disabled={busy} className={ghost} onClick={() => get({ scope: "me" })}>{d.download}</button></div>
      <p role="status" className="min-h-4 text-xs text-muted">{busy ? d.preparing : err && <span className="text-neg">{err}</span>}</p>
    </div>
  );
}

export function DeletionForm({ t, kind, confirmText, open }: { t: Dict; kind: "organization" | "account"; confirmText: string; open: OpenRequest | null }) {
  const d = t.data;
  const title = kind === "organization" ? d.deleteOrg : d.deleteAccount;
  const [state, action, pending] = useActionState(requestDeletion, null);
  const [wState, wAction, wPending] = useActionState(withdrawDeletion, null);
  // While a request is open the only new failure can come from withdrawing it.
  const last = open ? (wState && !wState.ok ? wState : state) : state && !state.ok ? state : wState;
  const status = last && <p role="status" className={`text-xs ${last.ok ? "text-pos" : "text-neg"}`}>{d[last.msg]}</p>;
  if (open) {
    return (
      <form action={wAction} className="space-y-3">
        <h3 className="text-sm font-medium">{title}</h3>
        <p className="text-sm text-warn">{d.pending.replace("{date}", open.requestedAt).replace("{due}", open.dueAt)}</p>
        <input type="hidden" name="id" value={open.id} />
        <button disabled={wPending} className={ghost}>{d.withdraw}</button>
        {status}
      </form>
    );
  }
  return (
    <div className="space-y-2">
      <details className="rounded border border-line p-3">
        <summary className="cursor-pointer text-sm font-medium">{title}</summary>
        <form action={action} className="mt-3 space-y-3">
          <input type="hidden" name="kind" value={kind} />
          <p className="text-xs text-muted">{kind === "organization" ? d.deleteOrgHelp : d.deleteAccountHelp}</p>
          <label className="block text-sm"><span className="text-muted">{d.reason}</span><input name="reason" maxLength={500} className={input} /></label>
          <label className="block text-sm"><span className="text-muted">{d.typeName.replace("{name}", confirmText)}</span><input name="confirm" required autoComplete="off" className={input} /></label>
          <button disabled={pending} className="rounded border border-neg px-3 py-1.5 text-xs text-neg disabled:opacity-40">{d.request}</button>
        </form>
      </details>
      {status}
    </div>
  );
}
