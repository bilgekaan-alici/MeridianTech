"use client";
import { useActionState, useState, type ReactNode } from "react";
import { createInvoice, recordPayment, reversePayment, saveAccount, voidInvoice, type ActionResult } from "@/lib/actions/finance";
import { CURRENCIES, type Currency, type FinancialAccount } from "@/lib/finance/types";
import type { Dict } from "@/lib/i18n/dictionaries";

const input = "mt-1 w-full rounded border border-line bg-surface px-2 py-1 text-sm";
const btn = "rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40";
const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const minorToInput = (m: number) => (m / 100).toFixed(2);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm"><span className="text-muted">{label}</span>{children}</label>;
}
function Msg({ t, state }: { t: Dict; state: ActionResult }) {
  if (!state) return null;
  const m = t.forms.msg as Record<string, string>;
  return <p className={`text-xs ${state.ok ? "text-pos" : "text-neg"}`}>{m[state.msg] ?? `${m.error}: ${state.msg}`}</p>;
}
function CurrencySelect({ name, value }: { name: string; value: Currency }) {
  return <select name={name} defaultValue={value} className={input}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>;
}

export function NewInvoiceForm({ t, base, kind, parties }: { t: Dict; base: Currency; kind: "receivable" | "payable"; parties: string[] }) {
  const f = t.forms;
  const [state, action, pending] = useActionState(createInvoice, null);
  const [issue, setIssue] = useState(today());
  return (
    <form action={action} key={state?.ok ? `saved-${state.at}` : "form"} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <input type="hidden" name="kind" value={kind} />
      <Field label={f.number}><input name="number" required maxLength={60} className={input} /></Field>
      <Field label={kind === "receivable" ? t.common.customer : t.common.supplier}>
        <input name="party" required maxLength={200} list={`parties-${kind}`} className={input} />
        <datalist id={`parties-${kind}`}>{parties.map((p) => <option key={p} value={p} />)}</datalist>
      </Field>
      <Field label={f.issueDate}><input name="issueDate" type="date" required value={issue} onChange={(e) => setIssue(e.target.value)} className={input} /></Field>
      <Field label={f.dueDate}><input name="dueDate" type="date" required defaultValue={plusDays(issue, 30)} key={issue} className={input} /></Field>
      <Field label={f.total}><input name="total" inputMode="decimal" required placeholder="0,00" className={input} /></Field>
      <Field label={f.tax}><input name="tax" inputMode="decimal" placeholder="0,00" className={input} /></Field>
      <Field label={t.common.currency}><CurrencySelect name="currency" value={base} /></Field>
      <div className="flex items-end gap-3"><button disabled={pending} className={btn}>{f.saveInvoice}</button><Msg t={t} state={state} /></div>
    </form>
  );
}

export function PaymentButton({ t, invoiceId, outstandingMinor, label }: { t: Dict; invoiceId: string; outstandingMinor: number; label: string }) {
  const [state, action, pending] = useActionState(recordPayment, null);
  // The result that was on screen when the form was opened; a newer success closes it, so the rest of a partly paid invoice can be entered next.
  const [openedAt, setOpenedAt] = useState<ActionResult | undefined>(undefined);
  const saved = state?.ok && state !== openedAt;
  if (openedAt === undefined || saved) {
    return (
      <span className="flex flex-wrap items-center gap-2 text-xs">
        {saved && <span role="status" className="text-pos">{(t.forms.msg as Record<string, string>)[state.msg]}</span>}
        <button onClick={() => setOpenedAt(state)} className="text-gold underline-offset-2 hover:underline">{label}</button>
      </span>
    );
  }
  return (
    <form action={action} className="flex items-center gap-1">
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <input name="paidOn" type="date" required defaultValue={today()} className="rounded border border-line bg-surface px-1 py-0.5 text-xs" />
      <input name="amount" inputMode="decimal" required defaultValue={minorToInput(outstandingMinor)} className="w-24 rounded border border-line bg-surface px-1 py-0.5 text-xs" />
      <button disabled={pending} className="rounded bg-gold px-2 py-0.5 text-xs text-navy">✓</button>
      <button type="button" onClick={() => setOpenedAt(undefined)} className="px-1 text-xs text-muted">×</button>
      {!state?.ok && <Msg t={t} state={state} />}
    </form>
  );
}

export function VoidInvoiceButton({ t, invoiceId, number }: { t: Dict; invoiceId: string; number: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(voidInvoice, null);
  const f = t.forms;
  if (!open) return <button onClick={() => setOpen(true)} aria-label={`${f.voidInvoice}: ${number}`} className="text-xs text-muted underline-offset-2 hover:text-neg hover:underline">{f.voidInvoice}</button>;
  return (
    <form action={action} className="min-w-56 space-y-1 rounded border border-line bg-surface-2 p-2">
      <input type="hidden" name="invoiceId" value={invoiceId} />
      <label className="block text-xs"><span className="text-muted">{f.voidReason}</span>
        <input name="reason" required minLength={3} maxLength={500} autoFocus className={input} /></label>
      <p className="text-[11px] text-muted">{f.voidHelp}</p>
      <div className="flex items-center gap-2">
        <button disabled={pending} className="rounded bg-neg px-2 py-0.5 text-xs text-white disabled:opacity-40">{f.voidConfirm}</button>
        <button type="button" onClick={() => setOpen(false)} className="px-1 text-xs text-muted">{f.voidCancel}</button>
      </div>
      <Msg t={t} state={state} />
    </form>
  );
}

/** One payment line, already formatted on the server. */
export interface PaymentLine { id: string; label: string; linked: boolean; reversed?: { at: string; reason: string } }

/** Lists an invoice's payments; a live payment can be reversed with a reason (writable roles only). */
export function PaymentList({ t, invoiceNumber, lines, writable }: { t: Dict; invoiceNumber: string; lines: PaymentLine[]; writable: boolean }) {
  const [open, setOpen] = useState(false);
  const f = t.forms;
  const live = lines.filter((l) => !l.reversed).length;
  return (
    <div className="text-xs">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="text-muted underline-offset-2 hover:underline">
        {f.payments} ({live}{lines.length > live ? ` + ${lines.length - live} ${f.reversed.toLowerCase()}` : ""}) {open ? "▴" : "▾"}
      </button>
      {open && (
        <ul className="mt-1 space-y-1">
          {lines.map((l) => (
            <li key={l.id} className={l.reversed ? "text-muted" : undefined}>
              <span className={l.reversed ? "line-through" : undefined}>{l.label}</span>
              {l.linked && !l.reversed && <span className="text-muted"> · {f.linkedToBank}</span>}
              {l.reversed && <div className="text-[11px]">{f.reversed} · {l.reversed.at} · {l.reversed.reason}</div>}
              {!l.reversed && writable && <ReversePaymentButton t={t} paymentId={l.id} label={`${invoiceNumber} · ${l.label}`} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ReversePaymentButton({ t, paymentId, label }: { t: Dict; paymentId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(reversePayment, null);
  const f = t.forms;
  if (state?.ok) return <span className="ml-2 text-pos">{(f.msg as Record<string, string>)[state.msg]}</span>;
  if (!open) return <button type="button" onClick={() => setOpen(true)} aria-label={`${f.reversePayment}: ${label}`} className="ml-2 text-muted underline-offset-2 hover:text-neg hover:underline">{f.reversePayment}</button>;
  return (
    <form action={action} className="mt-1 min-w-56 space-y-1 rounded border border-line bg-surface-2 p-2">
      <input type="hidden" name="paymentId" value={paymentId} />
      <label className="block"><span className="text-muted">{f.reversalReason}</span>
        <input name="reason" required minLength={3} maxLength={500} autoFocus className={input} /></label>
      <p className="text-[11px] text-muted">{f.reversalHelp}</p>
      <div className="flex items-center gap-2">
        <button disabled={pending} className="rounded bg-neg px-2 py-0.5 text-xs text-white disabled:opacity-40">{f.reversalConfirm}</button>
        <button type="button" onClick={() => setOpen(false)} className="px-1 text-xs text-muted">{f.voidCancel}</button>
      </div>
      <Msg t={t} state={state} />
    </form>
  );
}

export function AccountForm({ t, base, account }: { t: Dict; base: Currency; account?: FinancialAccount }) {
  const f = t.forms;
  const [state, action, pending] = useActionState(saveAccount, null);
  return (
    <form action={action} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-6">
      <input type="hidden" name="id" value={account?.id ?? ""} />
      <Field label={t.common.name}><input name="name" required maxLength={80} defaultValue={account?.name ?? ""} className={input} /></Field>
      <Field label={f.accountKind}>
        <select name="kind" defaultValue={account?.kind ?? "bank"} className={input}>
          {(["bank", "cash", "card", "other"] as const).map((k) => <option key={k} value={k}>{f.kinds[k]}</option>)}
        </select>
      </Field>
      <Field label={t.common.currency}><CurrencySelect name="currency" value={account?.currency ?? base} /></Field>
      <Field label={f.openingBalance}><input name="openingBalance" inputMode="decimal" required defaultValue={account ? minorToInput(account.openingBalanceMinor) : "0.00"} className={input} /></Field>
      <Field label={f.openingDate}><input name="openingDate" type="date" required defaultValue={account?.openingBalanceDate ?? today()} className={input} /></Field>
      <div className="flex items-center gap-3"><button disabled={pending} className={btn}>{account ? f.save : f.addAccount}</button><Msg t={t} state={state} /></div>
    </form>
  );
}
