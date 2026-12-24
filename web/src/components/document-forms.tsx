"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import type { ActionResult } from "@/lib/actions/finance";
import { confirmExtraction, rejectExtraction, saveOrgTaxId } from "@/lib/actions/documents";
import { CURRENCIES } from "@/lib/finance/types";
import { matchParty, type SavedParty } from "@/lib/documents/party-match";
import type { InvoiceDraft } from "@/lib/documents/types";
import type { Dict } from "@/lib/i18n/dictionaries";

const input = "mt-1 w-full rounded border border-line bg-surface px-2 py-1 text-sm";
const btn = "rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy disabled:opacity-40";
const ghost = "rounded border border-line px-3 py-1.5 text-xs hover:border-gold disabled:opacity-40";
const minorToInput = (m: number | null) => (m === null ? "" : (m / 100).toFixed(2));

function Msg({ t, state }: { t: Dict; state: ActionResult }) {
  if (!state) return null;
  const m = t.forms.msg as Record<string, string>;
  return <p role="status" className={`text-xs ${state.ok ? "text-pos" : "text-neg"}`}>{m[state.msg] ?? `${m.error}: ${state.msg}`}</p>;
}

type UploadResult = { file: string; ok: boolean; id?: string; text: string };

/** Uploads files one by one to /api/documents and lists each result. */
export function DocumentUploader({ t }: { t: Dict }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<UploadResult[]>([]);
  const errs = t.docs.errors as Record<string, string>;

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    const out: UploadResult[] = [];
    for (const f of Array.from(files).slice(0, 50)) {
      if (f.size > 10 * 1024 * 1024) { out.push({ file: f.name, ok: false, text: errs.too_large }); continue; }
      const fd = new FormData();
      fd.append("file", f);
      try {
        const res = await fetch("/api/documents", { method: "POST", body: fd });
        const j = await res.json().catch(() => ({}));
        if (res.ok) out.push({ file: f.name, ok: true, id: j.id, text: j.duplicate ? t.docs.duplicate : t.docs.uploaded });
        else out.push({ file: f.name, ok: false, text: errs[j.error] ?? `${errs.save_failed} (${res.status})` });
      } catch {
        out.push({ file: f.name, ok: false, text: errs.network });
      }
      setResults([...out]);
    }
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <label className="block text-sm">
        <span className="text-muted">{t.docs.choose}</span>
        <input type="file" accept=".xml,.pdf,.png,.jpg,.jpeg,application/xml,text/xml,application/pdf,image/png,image/jpeg" multiple disabled={busy} onChange={(e) => { void upload(e.target.files); e.target.value = ""; }}
          className="mt-1 block w-full text-sm file:mr-3 file:rounded file:border-0 file:bg-gold file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-navy" />
      </label>
      {busy && <p className="text-xs text-muted">{t.docs.uploading}</p>}
      {results.length > 0 && (
        <ul className="space-y-1 text-xs">
          {results.map((r, i) => (
            <li key={i} className={r.ok ? "text-pos" : "text-neg"}>
              {r.file}: {r.text} {r.ok && r.id && <Link href={`/app/documents/${r.id}`} className="ml-1 text-gold underline">{t.docs.review} →</Link>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Says which saved company the document will belong to, and asks when only the name is the same. The database checks the same rules. */
function PartyChoice({ t, name, taxId, saved }: { t: Dict; name: string; taxId: string; saved: SavedParty[] }) {
  const m = matchParty(name, taxId, saved), x = t.hard.party, tax = (s: SavedParty) => (s.taxId ? `${t.docs.partyTaxId}: ${s.taxId}` : x.noTaxId);
  if (!name.trim()) return null;
  if (m.match) return <p className="text-xs text-pos sm:col-span-2">{x.byTaxId} {m.match.name}</p>;
  return (
    <fieldset key={`${m.kind}|${m.options.map((o) => o.id).join()}`} className={`space-y-1 rounded border p-3 text-sm sm:col-span-2 ${m.kind === "same_name" ? "border-warn" : "border-line"}`}>
      <legend className="px-1 text-xs text-muted">{m.kind === "same_name" ? x.ask : m.options.length ? x.similarTitle : x.newTitle}</legend>
      {m.otherNumber.map((s) => <p key={s.id} className="text-xs text-warn">{x.otherNumber} {s.name} · {tax(s)}</p>)}
      {m.options.map((o) => <label key={o.id} className="flex items-center gap-2"><input type="radio" name="partyChoice" value={o.id} required /><span>{o.name} <span className="text-xs text-muted">· {tax(o)} · {x.why[o.why]}</span></span></label>)}
      <label className="flex items-center gap-2"><input type="radio" name="partyChoice" value="new" required defaultChecked={m.kind === "new"} />{x.create}</label>
    </fieldset>
  );
}

/** `uncertain`: form fields whose value was read with a low score or not at all; they are marked until edited or confirmed. */
export function ConfirmDocumentForm({ t, id, proposal, suggestedKind, hasErrors, uncertain, parties, saved }: {
  saved: Record<"receivable" | "payable", SavedParty[]>;
  t: Dict; id: string; proposal: { receivable: InvoiceDraft; payable: InvoiceDraft }; uncertain: Record<"receivable" | "payable", string[]>; suggestedKind: "receivable" | "payable" | null; hasErrors: boolean; parties: Record<"receivable" | "payable", { name: string; taxId: string | null }>;
}) {
  const [kind, setKind] = useState<"receivable" | "payable" | null>(suggestedKind);
  const [state, action, pending] = useActionState(confirmExtraction, null);
  const [typed, setTyped] = useState<{ party?: string; taxId?: string }>({});
  const [rState, rAction, rPending] = useActionState(rejectExtraction, null);
  const p = kind ? proposal[kind] : null;
  if (state?.ok) return <div className="space-y-2"><Msg t={t} state={state} /><Link href={`/app/invoices?kind=${kind ?? "receivable"}&status=all`} className="text-xs text-gold underline">{t.nav.invoices} →</Link></div>;
  const mark = (f: string) => (kind && uncertain[kind].includes(f) ? `${input} border-warn bg-gold-soft` : input);
  const hint = (f: string) => kind && uncertain[kind].includes(f) && <span className="text-[11px] text-warn">{t.ocr.checkField}</span>;
  return (
    <div className="space-y-4">
      <fieldset className="space-y-1 text-sm">
        <legend className="text-muted">{t.docs.kind}</legend>
        {(["receivable", "payable"] as const).map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input type="radio" name="kind-choice" checked={kind === k} onChange={() => { setKind(k); setTyped({}); }} />
            {t.docs.kinds[k]} <span className="text-xs text-muted">— {parties[k].name}</span>
          </label>
        ))}
      </fieldset>
      {p && (
        <form action={action} key={kind} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="kind" value={kind!} />
          <label className="block text-sm"><span className="text-muted">{t.forms.number}</span><input name="number" required maxLength={60} defaultValue={p.number ?? ""} className={mark("number")} />{hint("number")}</label>
          <label className="block text-sm"><span className="text-muted">{kind === "receivable" ? t.common.customer : t.common.supplier}</span><input name="party" required maxLength={200} defaultValue={p.partyName ?? ""} onChange={(e) => setTyped({ ...typed, party: e.target.value })} className={mark("party")} />{hint("party")}</label>
          <label className="block text-sm"><span className="text-muted">{t.docs.partyTaxId}</span><input name="partyTaxId" maxLength={11} inputMode="numeric" defaultValue={p.partyTaxId ?? ""} onChange={(e) => setTyped({ ...typed, taxId: e.target.value })} className={mark("partyTaxId")} />{hint("partyTaxId")}</label>
          <PartyChoice t={t} name={typed.party ?? p.partyName ?? ""} taxId={typed.taxId ?? p.partyTaxId ?? ""} saved={saved[kind!]} />
          <label className="block text-sm"><span className="text-muted">{t.common.currency}</span>
            <select name="currency" required defaultValue={p.currency ?? ""} className={mark("currency")}>{!p.currency && <option value="" disabled>—</option>}{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>{hint("currency")}</label>
          <label className="block text-sm"><span className="text-muted">{t.forms.issueDate}</span><input name="issueDate" type="date" required defaultValue={p.issueDate ?? ""} className={mark("issueDate")} />{hint("issueDate")}</label>
          <label className="block text-sm"><span className="text-muted">{t.forms.dueDate}</span><input name="dueDate" type="date" required defaultValue={p.dueDate ?? ""} className={p.dueDateAssumed ? `${input} border-warn` : mark("dueDate")} />{!p.dueDateAssumed && hint("dueDate")}
            {p.dueDateAssumed && <span className="text-[11px] text-warn">{t.docs.dueAssumed}</span>}</label>
          <label className="block text-sm"><span className="text-muted">{t.docs.subtotal}</span><input name="subtotal" inputMode="decimal" required defaultValue={minorToInput(p.subtotalMinor)} className={mark("subtotal")} />{hint("subtotal")}</label>
          <label className="block text-sm"><span className="text-muted">{t.forms.tax}</span><input name="tax" inputMode="decimal" required defaultValue={minorToInput(p.taxMinor)} className={mark("tax")} />{hint("tax")}</label>
          <label className="block text-sm sm:col-span-2"><span className="text-muted">{t.intel.note}</span><input name="note" maxLength={500} className={input} /></label>
          {hasErrors && <label className="flex items-center gap-2 text-xs sm:col-span-2"><input type="checkbox" name="ack" required /> {t.docs.ack}</label>}
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><button disabled={pending} className={btn}>{t.docs.confirm}</button><Msg t={t} state={state} /></div>
        </form>
      )}
      {!kind && <p className="text-xs text-muted">{t.docs.noSuggestion}</p>}
      <form action={rAction} className="flex flex-wrap items-center gap-2 border-t border-line pt-3" onSubmit={(e) => { if (!window.confirm(`${t.docs.reject}?`)) e.preventDefault(); }}>
        <input type="hidden" name="id" value={id} />
        <input name="note" maxLength={500} placeholder={t.intel.note} className="min-w-40 flex-1 rounded border border-line bg-surface px-2 py-1 text-xs" />
        <button disabled={rPending} className={ghost}>{t.docs.reject}</button>
        <Msg t={t} state={rState} />
      </form>
    </div>
  );
}

export function OrgTaxIdForm({ t, value }: { t: Dict; value: string | null }) {
  const [state, action, pending] = useActionState(saveOrgTaxId, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <label className="block text-sm"><span className="text-muted">{t.docs.taxIdLabel}</span>
        <input name="taxId" maxLength={11} inputMode="numeric" pattern="[0-9]{10,11}" defaultValue={value ?? ""} className={input} /></label>
      <button disabled={pending} className={btn}>{t.common.save}</button>
      <Msg t={t} state={state} />
    </form>
  );
}
