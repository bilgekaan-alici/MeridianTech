"use client";
import { useActionState, useState, useTransition } from "react";
import { aiOpening, approveReminder, cancelReminder, saveReminder, type DraftResult } from "@/lib/actions/email";
import type { Dict } from "@/lib/i18n/dictionaries";
import { fill } from "@/lib/i18n/dictionaries";

const input = "mt-1 w-full rounded border border-line bg-surface px-2 py-1.5 text-sm";
const primary = "rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40";
const ghost = "rounded border border-line px-3 py-1.5 text-xs disabled:opacity-40";
const Msg = ({ t, s }: { t: Dict; s: DraftResult }) => s && <p role="status" className={`text-xs ${s.ok ? "text-pos" : "text-neg"}`}>{t.loop.msg[s.msg] ?? t.loop.msg.failed}</p>;
const form = (o: Record<string, string>) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.set(k, v); return fd; };

export interface MailText { subject: string; body: string }
export interface OpenDraft extends MailText { id: string; version: number; to: string; language: "tr" | "en" }

/** Write → store the draft and look at the exact mail → approve that version → send. Nothing is sent before the last step. */
export function CollectionMail({ t, customerId, address, replyTo, from, canSend, texts, language, stage, invoices, draft }: {
  t: Dict; customerId: string; address: string; replyTo: string; from: string; canSend: boolean; texts: Record<"tr" | "en", MailText>; language: "tr" | "en"; stage: string; invoices: string[]; draft: OpenDraft | null;
}) {
  const m = t.mail, l = t.loop.mail;
  const [step, setStep] = useState<"closed" | "edit" | "preview">("closed");
  const [v, setV] = useState({ to: draft?.to ?? address, subject: draft?.subject ?? texts[language].subject, body: draft?.body ?? texts[language].body });
  const [lang, setLang] = useState(draft?.language ?? language);
  const [stored, setStored] = useState(draft ? { id: draft.id, version: draft.version } : null);
  const [approved, setApproved] = useState(false);
  const [ai, setAi] = useState("");
  const [writing, write] = useTransition();
  const [saved, save, saving] = useActionState(async (p: DraftResult, fd: FormData) => {
    const r = await saveReminder(p, fd);
    if (r?.ok && r.draft) { setStored(r.draft); setStep("preview"); setApproved(false); }
    return r;
  }, null);
  const [state, send, pending] = useActionState(async (p: DraftResult, fd: FormData) => {
    const r = await approveReminder(p, fd);
    if (r?.ok || r?.msg === "send_failed") { setStep("closed"); setStored(null); }
    return r;
  }, null);
  const [dropped, drop, dropping] = useActionState(async (p: DraftResult, fd: FormData) => { const r = await cancelReminder(p, fd); if (r?.ok) { setStored(null); setStep("closed"); } return r; }, null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const suggest = () => write(async () => {
    const r = await aiOpening(customerId, lang);
    if (r?.state === "ok" && r.text) {
      const at = v.body.indexOf("\n\n"); // after the greeting
      setV({ ...v, body: at < 0 ? `${r.text}\n\n${v.body}` : `${v.body.slice(0, at)}\n\n${r.text}${v.body.slice(at)}` });
      setAi(fill(l.aiNote, { model: r.model ?? "" }));
    } else setAi(r?.state === "rejected" ? l.aiRejected : (t.ai.state as Record<string, string>)[r?.state ?? "unavailable"] ?? t.loop.msg.failed);
  });

  if (step === "closed") return (
    <div className="mt-3 space-y-2"><button type="button" className={ghost} onClick={() => setStep("edit")}>{m.open}</button><Msg t={t} s={state ?? dropped} /></div>
  );
  if (step === "edit") return (
    <form action={save} className="mt-3 space-y-3 rounded border border-line p-3">
      {Object.entries({ id: stored?.id ?? "", customerId, stage, language: lang, invoices: invoices.join(",") }).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}
      <label className="block text-sm"><span className="text-muted">{l.lang}</span>
        <select value={lang} className={input} onChange={(e) => { const x = e.target.value as "tr" | "en"; setLang(x); setV({ ...v, ...texts[x] }); setAi(""); }}><option value="tr">{l.tr}</option><option value="en">{l.en}</option></select></label>
      <label className="block text-sm"><span className="text-muted">{m.to}</span><input name="to" type="email" required maxLength={254} value={v.to} onChange={set("to")} className={input} /></label>
      <label className="block text-sm"><span className="text-muted">{m.subject}</span><input name="subject" required maxLength={200} value={v.subject} onChange={set("subject")} className={input} /></label>
      <label className="block text-sm"><span className="text-muted">{m.body}</span><textarea name="body" required rows={12} maxLength={10000} value={v.body} onChange={set("body")} className={input} /></label>
      <p className="text-xs text-muted">{l.rule}</p>
      <div className="flex flex-wrap gap-2"><button disabled={saving} className={primary}>{m.preview}</button><button type="button" disabled={writing} className={ghost} onClick={suggest}>{writing ? l.aiBusy : l.ai}</button><button type="button" className={ghost} onClick={() => setStep("closed")}>{m.cancel}</button></div>
      {ai && <p role="status" className="text-xs text-muted">{ai}</p>}
      <Msg t={t} s={saved?.ok ? null : saved} />
    </form>
  );
  return (
    <form action={send} className="mt-3 space-y-3 rounded border border-gold p-3">
      <input type="hidden" name="id" value={stored?.id ?? ""} /><input type="hidden" name="version" value={stored?.version ?? 0} />
      <p className="text-xs text-muted">{l.draftSaved}</p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted">{m.from}</dt><dd>{from}</dd><dt className="text-muted">{m.replyTo}</dt><dd>{replyTo}</dd>
        <dt className="text-muted">{m.to}</dt><dd className="break-all font-medium">{v.to}</dd><dt className="text-muted">{m.subject}</dt><dd>{v.subject}</dd>
      </dl>
      <pre tabIndex={0} className="max-h-96 overflow-auto whitespace-pre-wrap rounded border border-line bg-surface-2 p-3 text-xs">{v.body}</pre>
      {canSend ? <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="approved" required checked={approved} onChange={(e) => setApproved(e.target.checked)} className="mt-1" /><span>{fill(m.approve, { to: v.to })}</span></label>
        : <p className="text-xs text-muted">{t.loop.msg.not_configured}</p>}
      <div className="flex flex-wrap gap-2">{canSend && <button disabled={!approved || pending} className={primary}>{pending ? m.sending : m.send}</button>}<button type="button" className={ghost} onClick={() => setStep("edit")}>{m.back}</button>
        {stored && <button type="submit" formNoValidate disabled={dropping} className={ghost} formAction={() => drop(form({ id: stored.id }))}>{l.cancelDraft}</button>}</div>
      <Msg t={t} s={state?.ok ? null : state} />
    </form>
  );
}
