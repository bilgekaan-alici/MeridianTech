"use client";
import { startTransition, useActionState, useState, type ReactNode } from "react";
import { cancelPromise, closeDispute, completeTask, confirmUnpaid, logContact, openDispute, recordPromises, reschedulePromise, saveContactDetails, setReminders, setTask, type LoopResult } from "@/lib/actions/collections";
import type { Dict } from "@/lib/i18n/dictionaries";
import type { Member } from "@/lib/data/email";

type Action = (s: LoopResult, fd: FormData) => Promise<LoopResult>;
const field = "mt-1 w-full rounded border border-line bg-surface px-2 py-1.5 text-sm";
const btn = "rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40";
const ghost = "rounded border border-line px-2.5 py-1.5 text-xs hover:border-gold disabled:opacity-40";
const Label = ({ text, children }: { text: string; children: ReactNode }) => <label className="block text-sm"><span className="text-muted">{text}</span>{children}</label>;
const Msg = ({ t, s }: { t: Dict; s: LoopResult }) => s && <span role="status" className={`text-xs ${s.ok ? "text-pos" : "text-neg"}`}>{t.loop.msg[s.msg] ?? t.loop.msg.failed}</span>;

function Form({ t, action, fields, children, onDone, onClose }: { t: Dict; action: Action; fields: Record<string, string>; children: ReactNode; onDone: (s: LoopResult) => void; onClose: () => void }) {
  const [state, run, pending] = useActionState(async (p: LoopResult, fd: FormData) => { const r = await action(p, fd); if (r?.ok) onDone(r); return r; }, null);
  return (
    // Not action={run}: React empties such a form after every try, also when the entry was refused.
    <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => run(fd)); }} className="w-full space-y-3 rounded border border-line p-3">
      {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
      <div className="flex flex-wrap items-center gap-2"><button disabled={pending} className={btn}>{t.loop.act.save}</button><button type="button" className={ghost} onClick={onClose}>{t.loop.act.close}</button><Msg t={t} s={state} /></div>
    </form>
  );
}

/** One button, one server action. */
export function OneClick({ t, action, fields, label }: { t: Dict; action: "unpaid" | "done"; fields: Record<string, string>; label: string }) {
  const [state, run, pending] = useActionState({ unpaid: confirmUnpaid, done: completeTask }[action], null);
  return <form action={run} className="inline-flex items-center gap-2">{Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}<button disabled={pending} className={ghost}>{label}</button><Msg t={t} s={state} /></form>;
}

export interface OpenInvoice { id: string; number: string; currency: string; open: string; /** Preselected: not promised or disputed, and overdue. */ pick: boolean; disputed: boolean }
export interface PartyInfo { contactName: string; phone: string; email: string; language: string; stopped: boolean }
type Panel = "promise" | "contact" | "dispute" | "task" | "stop" | "details";

/** Everything a person can record about one customer. Each form writes one thing and keeps the invoice untouched. */
export function CustomerActions({ t, customerId, invoices, members, me, today, info, task, only }: {
  t: Dict; customerId: string; invoices: OpenInvoice[]; members: Member[]; me: string; today: string; info: PartyInfo; task: { assigned: string; date: string; note: string } | null; only?: Panel[];
}) {
  const l = t.loop, [open, setOpen] = useState<Panel | null>(null), [done, setDone] = useState<LoopResult>(null), [picked, setPicked] = useState<Set<string>>(new Set(invoices.filter((i) => i.pick).map((i) => i.id)));
  const props = { t, onDone: (s: LoopResult) => { setDone(s); setOpen(null); }, onClose: () => setOpen(null) };
  const channels = <Label text={l.f.channel}><select name="channel" className={field}>{Object.entries(l.channel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Label>;
  const noteField = (v = "") => <Label text={l.f.note}><textarea name="note" rows={2} maxLength={500} defaultValue={v} className={field} /></Label>;
  const person = (name: string, v: string) => <Label text={l.responsible}><select name={name} defaultValue={v} className={field}><option value="">{l.nobody}</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Label>;
  const panels: Record<Panel, ReactNode> = {
    promise: (
      <Form {...props} action={recordPromises} fields={{ customerId }}>
        <fieldset className="space-y-2"><legend className="text-sm text-muted">{l.f.invoice}</legend>
          {invoices.filter((i) => !i.disputed).map((i) => (
            <div key={i.id} className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex flex-1 items-center gap-2"><input type="checkbox" name="invoice" value={i.id} checked={picked.has(i.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(i.id); else n.delete(i.id); return n; })} />{i.number}</label>
              <input name={`amount_${i.id}`} aria-label={`${l.f.amount} ${i.number}`} defaultValue={i.open} disabled={!picked.has(i.id)} inputMode="decimal" className="tabular w-32 rounded border border-line bg-surface px-2 py-1 text-right text-sm disabled:opacity-40" /><span className="text-xs text-muted">{i.currency}</span>
            </div>
          ))}
        </fieldset>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3"><Label text={l.f.date}><input name="date" type="date" required min={today} className={field} /></Label>{channels}{person("responsible", me)}</div>
        {noteField()}<p className="text-xs text-muted">{l.f.promiseHelp}</p>
      </Form>
    ),
    contact: (
      <Form {...props} action={logContact} fields={{ customerId }}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{channels}<Label text={l.f.outcome}><select name="outcome" className={field}>{Object.entries(l.outcome).filter(([k]) => k !== "promised").map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Label></div>{noteField()}
      </Form>
    ),
    dispute: (
      <Form {...props} action={openDispute} fields={{}}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Label text={l.f.invoice}><select name="invoiceId" className={field}>{invoices.filter((i) => !i.disputed).map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}</select></Label>
          <Label text={l.f.reason}><select name="reason" className={field}>{Object.entries(l.reason).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Label>
        </div>
        <Label text={l.f.part}><input name="amount" inputMode="decimal" className={field} /></Label>{noteField()}
      </Form>
    ),
    task: (
      <Form {...props} action={setTask} fields={{ customerId }}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{person("assigned", task?.assigned ?? me)}<Label text={l.followUp}><input name="date" type="date" required min={today} defaultValue={task && task.date >= today ? task.date : ""} className={field} /></Label></div>{noteField(task?.note)}
      </Form>
    ),
    stop: (
      <Form {...props} action={setReminders} fields={{ customerId, stopped: info.stopped ? "no" : "yes" }}>
        <p className="text-sm">{info.stopped ? l.act.resume : l.act.stop}</p>{!info.stopped && <Label text={l.f.reason}><input name="reason" maxLength={200} className={field} /></Label>}
      </Form>
    ),
    details: (
      <Form {...props} action={saveContactDetails} fields={{ customerId }}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Label text={l.f.contactName}><input name="contactName" maxLength={120} defaultValue={info.contactName} className={field} /></Label><Label text={l.f.phone}><input name="phone" type="tel" minLength={5} maxLength={40} defaultValue={info.phone} className={field} /></Label>
          <Label text={l.f.email}><input name="email" type="email" maxLength={254} defaultValue={info.email} className={field} /></Label>
          <Label text={l.f.language}><select name="language" defaultValue={info.language} className={field}><option value="">{l.f.none}</option><option value="tr">{l.mail.tr}</option><option value="en">{l.mail.en}</option></select></Label>
        </div>
      </Form>
    ),
  };
  const names: Record<Panel, string> = { promise: l.act.promise, contact: l.act.contact, dispute: l.act.dispute, task: l.act.task, stop: info.stopped ? l.act.resume : l.act.stop, details: l.act.details };
  const usable = invoices.some((i) => !i.disputed);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {(only ?? (Object.keys(names) as Panel[])).filter((k) => usable || (k !== "promise" && k !== "dispute")).map((k) => <button key={k} type="button" aria-expanded={open === k} className={open === k ? btn : ghost} onClick={() => { setOpen(open === k ? null : k); setDone(null); }}>{names[k]}</button>)}
        <Msg t={t} s={done} />
      </div>
      {open && panels[open]}
    </div>
  );
}

/** Move or cancel a promise that is still in force. */
export function PromiseActions({ t, id, amount, today }: { t: Dict; id: string; amount: string; today: string }) {
  const l = t.loop, [open, setOpen] = useState<"move" | "cancel" | null>(null);
  const props = { t, fields: { id }, onDone: () => setOpen(null), onClose: () => setOpen(null) };
  if (!open) return <span className="flex flex-wrap gap-2"><button type="button" className={ghost} onClick={() => setOpen("move")}>{l.act.move}</button><button type="button" className={ghost} onClick={() => setOpen("cancel")}>{l.act.cancel}</button></span>;
  return open === "move" ? (
    <Form {...props} action={reschedulePromise}><div className="grid min-w-64 grid-cols-2 gap-3"><Label text={l.f.newDate}><input name="date" type="date" required min={today} className={field} /></Label><Label text={l.f.amount}><input name="amount" required defaultValue={amount} inputMode="decimal" className={field} /></Label></div><Label text={l.f.note}><input name="note" maxLength={500} className={field} /></Label></Form>
  ) : <Form {...props} action={cancelPromise}><Label text={l.f.reason}><input name="reason" required maxLength={200} className={field} /></Label></Form>;
}

export function DisputeActions({ t, id }: { t: Dict; id: string }) {
  const l = t.loop, [open, setOpen] = useState(false);
  if (!open) return <button type="button" className={ghost} onClick={() => setOpen(true)}>{l.act.closeDispute}</button>;
  return <Form t={t} action={closeDispute} fields={{ id }} onDone={() => setOpen(false)} onClose={() => setOpen(false)}><Label text={l.f.outcome}><select name="outcome" className={field}>{Object.entries(l.closed).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Label></Form>;
}
