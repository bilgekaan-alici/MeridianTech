"use client";
import { useActionState, useState, type ReactNode } from "react";
import type { ActionResult } from "@/lib/actions/finance";
import { reviewRisk, runRiskScan, saveForecastSnapshot } from "@/lib/actions/intel";
import { decideMatch, manualMatch, proposeMatches } from "@/lib/actions/reconciliation";
import type { Dict } from "@/lib/i18n/dictionaries";

type Action = (s: ActionResult, fd: FormData) => Promise<ActionResult>;
const btn = "rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40";
const ghost = "rounded border border-line px-2 py-1 text-xs hover:border-gold disabled:opacity-40";

function Msg({ t, state }: { t: Dict; state: ActionResult }) {
  if (!state) return null;
  const m = t.forms.msg as Record<string, string>;
  return <span role="status" className={`text-xs ${state.ok ? "text-pos" : "text-neg"}`}>{m[state.msg] ?? `${m.error}: ${state.msg}`}</span>;
}

/** A form whose submit runs one server action; shows a pending state and the translated result. */
function ActionForm({ t, action, fields = {}, children, className, confirm }: { t: Dict; action: Action; fields?: Record<string, string>; children: (pending: boolean) => ReactNode; className?: string; confirm?: string }) {
  const [state, run, pending] = useActionState(action, null);
  return (
    <form action={run} className={className ?? "flex flex-wrap items-center gap-2"} onSubmit={(e) => { if (confirm && !window.confirm(confirm)) e.preventDefault(); }}>
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children(pending)}
      <Msg t={t} state={state} />
    </form>
  );
}

export function RunScanButton({ t }: { t: Dict }) {
  return <ActionForm t={t} action={runRiskScan}>{(p) => <button disabled={p} className={btn}>{p ? "…" : t.intel.runScan}</button>}</ActionForm>;
}

/** `decide`: the person may change the status; otherwise only comment. */
export function RiskReviewForm({ t, id, status, decide }: { t: Dict; id: string; status: string; decide: boolean }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button onClick={() => setOpen(true)} className={ghost}>{t.intel.review}</button>;
  return (
    <ActionForm t={t} action={reviewRisk} fields={{ id }} className="flex flex-wrap items-center gap-2">
      {(p) => (<>
        <select name="status" defaultValue={decide ? status : "comment"} className="rounded border border-line bg-surface px-1 py-1 text-xs" aria-label={t.common.status}>
          {decide && (["open", "acknowledged", "mitigated", "dismissed"] as const).map((s) => <option key={s} value={s}>{t.intel.statuses[s]}</option>)}
          <option value="comment">{t.hard.risk.commentOnly}</option>
        </select>
        <input name="note" maxLength={500} placeholder={t.intel.note} className="min-w-40 flex-1 rounded border border-line bg-surface px-2 py-1 text-xs" />
        <button disabled={p} className={btn}>{t.common.save}</button>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-muted">×</button>
      </>)}
    </ActionForm>
  );
}

export function SnapshotForm({ t, methods = false }: { t: Dict; methods?: boolean }) {
  return (
    <ActionForm t={t} action={saveForecastSnapshot}>
      {(p) => (<>
        <input name="label" maxLength={80} placeholder={t.intel.label} className="rounded border border-line bg-surface px-2 py-1 text-xs" />
        {methods && <select name="method" aria-label={t.loop.fc.method} className="rounded border border-line bg-surface px-2 py-1 text-xs"><option value="current">{t.loop.fc.saveCurrent}</option><option value="promises">{t.loop.fc.savePromises}</option></select>}
        <button disabled={p} className={btn}>{t.intel.saveSnapshot}</button>
      </>)}
    </ActionForm>
  );
}

export function ProposeButton({ t }: { t: Dict }) {
  return <ActionForm t={t} action={proposeMatches}>{(p) => <button disabled={p} className={btn}>{p ? "…" : t.recon.run}</button>}</ActionForm>;
}

export function DecideButtons({ t, id, confirmText }: { t: Dict; id: string; confirmText: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ActionForm t={t} action={decideMatch} fields={{ id, decision: "approve" }} confirm={confirmText}>{(p) => <button disabled={p} className={btn}>{t.recon.approve}</button>}</ActionForm>
      <ActionForm t={t} action={decideMatch} fields={{ id, decision: "reject" }}>{(p) => <button disabled={p} className={ghost}>{t.recon.reject}</button>}</ActionForm>
    </div>
  );
}

export function ManualMatchForm({ t, transactionId, remainingMinor, invoices }: { t: Dict; transactionId: string; remainingMinor: number; invoices: { id: string; label: string; openMinor: number }[] }) {
  const [open, setOpen] = useState(false);
  const [inv, setInv] = useState("");
  if (!invoices.length) return null;
  if (!open) return <button onClick={() => setOpen(true)} className={ghost}>{t.recon.manual}</button>;
  const chosen = invoices.find((i) => i.id === inv);
  const amount = chosen ? Math.min(chosen.openMinor, remainingMinor) : 0;
  return (
    <ActionForm t={t} action={manualMatch} fields={{ transactionId, invoiceId: inv, amount: String(amount) }}>
      {(p) => (<>
        <select value={inv} onChange={(e) => setInv(e.target.value)} className="max-w-64 rounded border border-line bg-surface px-1 py-1 text-xs" aria-label={t.recon.invoice}>
          <option value="">{t.recon.selectInvoice}</option>
          {invoices.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
        <button disabled={p || !inv} className={btn}>{t.recon.approve}</button>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-muted">×</button>
      </>)}
    </ActionForm>
  );
}

export function CopyDraft({ t, subject, body }: { t: Dict; subject: string; body: string }) {
  const [done, setDone] = useState(false);
  const [err, setErr] = useState(false);
  return (
    <div className="space-y-2">
      <div className="text-xs"><span className="text-muted">{t.mail.subject}: </span>{subject}</div>
      <pre tabIndex={0} className="max-h-64 overflow-auto whitespace-pre-wrap rounded border border-line bg-surface-2 p-3 text-xs">{body}</pre>
      <div className="flex items-center gap-3">
        <button className={ghost} onClick={async () => {
          try { await navigator.clipboard.writeText(`${subject}\n\n${body}`); setDone(true); setErr(false); setTimeout(() => setDone(false), 2000); }
          catch { setErr(true); }
        }}>{done ? t.coll.copied : t.coll.copy}</button>
        {err && <span className="text-xs text-neg">{(t.forms.msg as Record<string, string>).error}</span>}
        <span className="text-[11px] text-muted">{t.coll.draftNote}</span>
      </div>
    </div>
  );
}
