"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import type { Dict, Locale } from "@/lib/i18n/dictionaries";
import { fill } from "@/lib/i18n/dictionaries";
import { MAX_IMPORT_ROWS, parseTabular } from "@/lib/import/parse-file";
import { guessInvoiceMapping, unclearTotal, type InvoiceMapping } from "@/lib/import/invoices";
import { importErrorText } from "@/lib/evidence-text";
import { reasonText } from "@/lib/collections/text";
import { collectionDraft, type CollectionItem } from "@/lib/collections/priority";
import { AGING_BUCKETS } from "@/lib/finance/engine";
import { date, money, moneyExact } from "@/lib/format";
import { anonymousCsv, delayCost, dueFromDays, guessByContent, mainCurrency, missingForTry, readRows, summarize, toWorkspace } from "@/lib/try/summary";
import { sampleCsv } from "@/lib/try/sample";
import { tryText } from "@/lib/try/text";
import { Badge, Card, Kpi } from "@/components/ui";

const PICK = ["party", "total", "remaining", "dueDate", "issueDate", "paidAmount", "number"] as const;
const TOP = 10;
/** The reader's own calendar day. */
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
type Loaded = { name: string; sample: boolean; headers: string[]; records: Record<string, unknown>[]; lines: number[]; today: string };

export function TryFile({ t, locale }: { t: Dict; locale: Locale }) {
  const l = tryText[locale];
  const [file, setFile] = useState<Loaded | null>(null), [map, setMap] = useState<InvoiceMapping>({}), [answer, setAnswer] = useState<"sum" | "repeat">();
  const [error, setError] = useState(""), [hide, setHide] = useState(false), [rate, setRate] = useState(""), [guessed, setGuessed] = useState(false);

  async function open(f: File, sample = false) {
    setError(""); setFile(null); setAnswer(undefined);
    const r = await parseTabular(f.name, await f.arrayBuffer());
    if (!r.ok) return setError(({ too_large: t.imp.tooLarge, bad_type: t.imp.badType, too_many_rows: `${t.imp.tooMany} (max ${MAX_IMPORT_ROWS}).` } as Record<string, string>)[r.error] ?? (t.imp.fileErrors as Record<string, string>)[r.error] ?? r.error);
    if (!r.rows.length) return setError(t.imp.noRows);
    const known = guessInvoiceMapping(r.headers, "TRY"), noNames = !Object.values(known).some(Boolean);
    const today = localToday(), late = known.dueDate ? null : dueFromDays(r.headers, r.rows, today, l.countedDue);
    setFile({ name: f.name, sample, headers: late?.headers ?? r.headers, records: late?.records ?? r.rows, lines: r.lines, today });
    setMap(noNames && !late ? guessByContent(r.headers, r.rows) : { ...known, dueDate: late?.due ?? known.dueDate }); setGuessed(noNames && !late);
  }

  const missing = file ? missingForTry(map) : [];
  const read = useMemo(() => (file && !missingForTry(map).length ? readRows(file.records, map, file.lines, "TRY", file.today, answer) : null), [file, map, answer]);
  const sum = useMemo(() => {
    if (!file || !read?.rows.length) return null;
    const ws = toWorkspace(read.rows, mainCurrency(read.rows, "TRY"), file.today, hide ? (n) => `${l.customer} ${n}` : undefined);
    return summarize(ws);
  }, [file, read, hide, l]);

  const main = sum?.totals[0], pct = Number(rate.replace(",", ".")), noDate = read?.rows.filter((r) => r.paidDateMissing && r.paidMinor >= r.totalMinor).length ?? 0;

  function download() {
    const url = URL.createObjectURL(new Blob([anonymousCsv(read!.rows, l.customer)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: locale === "tr" ? "alacak-listesi-adsiz.csv" : "receivables-without-names.csv" });
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-6">
      <Card className="no-print">
        <label className="block text-sm"><span className="mb-2 block font-medium">{l.file}</span>
          <input type="file" accept=".csv,.xlsx,.xls" onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); }} className="max-w-full text-sm file:mr-3 file:rounded file:border-0 file:bg-gold file:px-4 file:py-2 file:text-navy" /></label>
        <p className="mt-3 text-sm">{l.privacy}</p>
        <p className="mt-1 text-sm text-muted">{l.needs}</p>
        <button type="button" onClick={() => void open(new File([sampleCsv(localToday())], "ornek.csv"), true)} className="mt-3 text-sm text-gold underline">{l.sample}</button>
        {error && <p role="alert" className="mt-3 text-sm text-neg">{error}</p>}
      </Card>

      {file && (
        <Card className="no-print">
          <details open={missing.length > 0 || guessed || undefined}>
            <summary className="cursor-pointer text-sm"><span className="font-medium">{l.columns}</span> · <span className="break-all text-muted">{file.name}</span></summary>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {PICK.map((f) => (
                <label key={f} className="text-sm"><span className={(missing as string[]).includes(f) ? "font-medium text-neg" : "text-muted"}>{l[f]}</span>
                  <select value={map[f] ?? ""} onChange={(e) => setMap((m) => ({ ...m, [f]: e.target.value || undefined }))} className="mt-1 w-full rounded border border-line bg-surface px-2 py-1">
                    <option value="">{l.none}</option>{file.headers.map((h) => <option key={h}>{h}</option>)}
                  </select></label>
              ))}
            </div>
          </details>
          {guessed && !missing.length && <p role="note" className="mt-3 text-sm text-warn">{l.guessed}</p>}
          {missing.length > 0 && <p role="alert" className="mt-3 text-sm text-neg">{l.pick} {missing.map((m) => l[m]).join(", ")}</p>}
          {map.dueDate === l.countedDue && <p role="note" className="mt-3 text-sm text-muted">{l.countedNote}</p>}
          {unclearTotal(map.total) && <p className="mt-3 text-xs text-warn">{t.imp.checkTotal.replace("{c}", map.total!)}</p>}
          {read?.needsLines && (
            <fieldset className="mt-4 text-sm"><legend className="mb-2 font-medium">{l.lines}</legend>
              {(["sum", "repeat"] as const).map((v) => <label key={v} className="mr-6 inline-flex items-center gap-2"><input type="radio" name="lines" checked={answer === v} onChange={() => setAnswer(v)} />{l[v]}</label>)}
            </fieldset>
          )}
        </Card>
      )}
      {file?.sample && <p role="note" className="rounded border border-gold bg-gold-soft px-3 py-2 text-sm">{l.sampleNote}</p>}
      {read && !main && !noDate && <p role="alert" className="text-sm text-neg">{l.empty}</p>}

      {file && read && main && sum && (<>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted">{fill(l.asOf, { date: date(file.today, locale) })}</p>
          <div className="no-print flex flex-wrap items-center gap-3 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />{l.hide}</label>
            <button type="button" onClick={() => window.print()} className="rounded border border-line px-3 py-1.5 hover:bg-surface-2">{l.print}</button>
            <button type="button" onClick={download} title={l.anonNote} className="rounded border border-line px-3 py-1.5 hover:bg-surface-2">{l.anon}</button>
          </div>
        </div>
        {sum.totals.map((x) => (
          <div key={x.currency} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label={l.overdue} value={money(x.overdueMinor, x.currency, locale)} tone={x.overdueMinor ? "neg" : undefined} sub={`${fill(l.invoices, { n: x.overdueCount })} · ${fill(l.share, { pct: Math.round((x.overdueMinor / x.openMinor) * 100) })}`} />
            <Kpi label={l.open} value={money(x.openMinor, x.currency, locale)} sub={fill(l.invoices, { n: x.openCount })} />
            <Kpi label={l.next30} value={money(x.next30Minor, x.currency, locale)} />
            {x === main && <Kpi label={l.customers} value={sum.customers} />}
          </div>
        ))}

        <Card title={l.who}>
          {!sum.items.length && <p className="text-sm text-muted">{l.nothing}</p>}
          <ol className="divide-y divide-line">{sum.items.slice(0, TOP).map((it, i) => <Row key={it.customerId} it={it} n={i + 1} t={t} locale={locale} />)}</ol>
          {sum.items.length > TOP && (
            <details className="mt-2"><summary className="cursor-pointer py-2 text-sm text-gold">{fill(l.rest, { n: sum.items.length - TOP })}</summary>
              <ol className="divide-y divide-line">{sum.items.slice(TOP).map((it, i) => <Row key={it.customerId} it={it} n={TOP + i + 1} t={t} locale={locale} />)}</ol></details>
          )}
        </Card>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card title={l.aging}>
            {AGING_BUCKETS.map((b) => (
              <div key={b} className="mb-2 text-sm">
                <div className="flex justify-between"><span className="text-muted">{t.aging[b]}</span><span className="tabular">{money(main.aging[b], main.currency, locale)}</span></div>
                <div className="mt-1 h-1.5 rounded bg-surface-2"><div className="h-1.5 rounded bg-gold" style={{ width: `${(main.aging[b] / main.openMinor) * 100}%` }} /></div>
              </div>
            ))}
          </Card>
          {main.lateMinorDays > 0 && (
            <Card title={l.cost}>
              <label className="block text-sm">{l.rate}<input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className="mt-1 block w-32 rounded border border-line bg-surface px-3 py-2" /></label>
              {pct > 0 && pct <= 1000 && <p role="status" className="mt-3 text-sm font-medium">{fill(l.costText, { amount: money(delayCost(main.lateMinorDays, pct), main.currency, locale) })}</p>}
              <p className="mt-2 text-xs text-muted">{l.costNote}</p>
            </Card>
          )}
        </div>
      </>)}

      {read && (read.rejected.length > 0 || read.duplicates > 0 || read.assumedTerms || noDate > 0) && (
        <Card>
          <ul className="space-y-2 text-sm">
            {read.assumedTerms && <li>{l.terms}</li>}
            {noDate > 0 && <li>{fill(l.noDate, { n: noDate })}</li>}
            {read.duplicates > 0 && <li>{fill(l.dup, { n: read.duplicates })}</li>}
            {read.rejected.length > 0 && <li className="text-warn">{fill(l.notRead, { n: read.rejected.length })}
              <ul className="mt-1 list-disc pl-5 text-xs text-muted">{read.rejected.slice(0, 8).map((r) => <li key={r.line}>{l.line} {r.line}: {r.errors.map((e) => importErrorText(e, locale)).join("; ")}</li>)}
                {read.rejected.length > 8 && <li>{fill(l.more, { n: read.rejected.length - 8 })}</li>}</ul></li>}
          </ul>
        </Card>
      )}

      {main && (
        <Card className="no-print"><h2 className="display text-xl">{l.after}</h2><p className="mt-1 max-w-2xl text-sm text-muted">{l.afterText}</p>
          <Link href="/sign-up" className="mt-3 inline-block rounded-md bg-gold px-4 py-2 text-sm font-medium text-navy">{l.signUp}</Link></Card>
      )}
    </div>
  );
}

function Row({ it, n, t, locale }: { it: CollectionItem; n: number; t: Dict; locale: Locale }) {
  const l = tryText[locale], [copied, setCopied] = useState(false);
  const draft = collectionDraft(it, l.company, locale, (m, c) => moneyExact(m, c, locale), (d) => date(d, locale));
  return (
    <li className="py-3 text-sm" style={{ breakInside: "avoid" }}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="w-5 text-right text-muted">{n}</span>
        <span className="min-w-0 flex-1 break-words font-medium">{it.customer}</span>
        <Badge tone={it.priority}>{t.coll.priority[it.priority]}</Badge>
        <span className="tabular font-semibold">{it.byCurrency.map((b) => money(b.amountMinor, b.currency, locale)).join(" + ")}</span>
      </div>
      <div className="pl-8">
        <p className="mt-1">{t.coll.actions[it.action]}</p>
        <p className="mt-0.5 text-xs text-muted">{it.reasons.filter((r) => r.code !== "history_none").map((r) => reasonText(r, locale)).join(" · ")}</p>
        <details className="no-print mt-1"><summary className="cursor-pointer text-xs text-gold">{l.message}</summary>
          <pre className="mt-2 whitespace-pre-wrap break-words rounded border border-line bg-surface-2 p-3 font-sans text-xs">{draft.body}</pre>
          <button type="button" onClick={() => void navigator.clipboard.writeText(draft.body).then(() => setCopied(true), () => undefined)} className="mt-2 rounded border border-line px-3 py-1 text-xs">{copied ? l.copied : l.copy}</button></details>
      </div>
    </li>
  );
}
