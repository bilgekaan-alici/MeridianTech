"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FIELDS, checkStatement, guessMapping, missingColumns, validateRows, type StatementCheck } from "@/lib/import/transactions";
import { INVOICE_FIELDS, INVOICE_REQUIRED, guessInvoiceMapping, missingInvoiceColumns, unclearTotal, validateInvoiceRows, type InvoiceImportOptions } from "@/lib/import/invoices";
import { MAX_IMPORT_ROWS, parseTabular, type ParsedFile } from "@/lib/import/parse-file";
import type { Currency, FinancialAccount, Transaction } from "@/lib/finance/types";
import type { Dict } from "@/lib/i18n/dictionaries";
import { importErrorText } from "@/lib/evidence-text";
import { date, moneyExact } from "@/lib/format";
import { diagnose, type ImportCheck } from "@/lib/import/diagnose";
import { ImportReport } from "@/components/import-report";
import { Badge, Card, Table, Td } from "@/components/ui";

type Mode = "transactions" | "receivable" | "payable";
const TEMPLATES: Record<Mode, string> = {
  transactions: "date,amount,currency,counterparty,description,category\n2026-11-03,-1250.00,EUR,Lindenhof Offices,Office rent,rent\n2026-11-05,18400.00,USD,Kestrel Health Inc,Invoice AL-2611-03,revenue\n",
  receivable: "invoice number,customer,issue date,due date,total,tax,currency,paid amount,paid on\nS-2026-101,Ege Lojistik A.Ş.,2026-11-01,2026-12-01,120000.00,20000.00,TRY,,\nS-2026-102,Marmara Perakende,2026-10-15,2026-11-14,60000.00,10000.00,TRY,60000.00,2026-11-20\n",
  payable: "invoice number,supplier,issue date,due date,total,tax,currency,paid amount,paid on\nA-7781,Bulut Barındırma Ltd,2026-11-10,2026-12-10,19200.00,3200.00,TRY,,\n",
};

type Existing = Pick<Transaction, "bookedOn" | "direction" | "amountMinor" | "currency" | "counterparty" | "description" | "accountId">[];
type Row = { line: number; repeat?: boolean; merged?: boolean; errors: string[]; duplicate: boolean; cells: (string | null)[]; ok: boolean };

/** The columns chosen last time for a file with the same column names. Only names of columns are kept in the browser, no data. */
const memoryKey = (mode: Mode, headers: string[]) => `meridian-import:${mode}:${headers.join("|")}`.slice(0, 2000);
function remembered(mode: Mode, headers: string[]): Record<string, string | undefined> | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(memoryKey(mode, headers)) ?? "null");
    return v && typeof v === "object" && Object.values(v).every((h) => headers.includes(h)) ? (v as Record<string, string>) : null;
  } catch { return null; }
}

export function Importer({ t, locale, baseCurrency, canCommit, accounts, existing, existingNumbers }: { t: Dict; locale: string; baseCurrency: Currency; canCommit: boolean; accounts: Pick<FinancialAccount, "id" | "name" | "currency">[]; existing: Existing; existingNumbers: { receivable: string[]; payable: string[] } }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("transactions");
  const [headers, setHeaders] = useState<string[]>([]);
  const [records, setRecords] = useState<Record<string, unknown>[]>([]);
  const [parsed, setParsed] = useState<Extract<ParsedFile, { ok: true }> | null>(null);
  const [map, setMap] = useState<Record<string, string | undefined>>({});
  const [info, setInfo] = useState<{ headerRow: number; lines: number[]; known: boolean }>({ headerRow: 1, lines: [], known: false });
  const [options, setOptions] = useState<Pick<InvoiceImportOptions, "lines" | "paidOnDue" | "plain"> & { repeats?: boolean }>({});
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fields: readonly string[] = mode === "transactions" ? FIELDS : INVOICE_FIELDS;
  const required: string[] = mode === "transactions" ? ["date"] : INVOICE_REQUIRED;
  const label = (f: string) => (t.imp.fields as Record<string, string>)[f] ?? f;

  function reset(m: Mode) { setMode(m); setHeaders([]); setRecords([]); setMap({}); setFile(null); setMsg(null); setOptions({}); }
  const errText = (e: string) => (({ too_large: t.imp.tooLarge, bad_type: t.imp.badType, too_many_rows: `${t.imp.tooMany} (max ${MAX_IMPORT_ROWS}).` }) as Record<string, string>)[e]
    ?? (t.imp.fileErrors as Record<string, string>)[e] ?? e;

  async function onFile(f: File) {
    setMsg(null); setHeaders([]); setRecords([]); setFile(null); setOptions({});
    // Same parser as the server, so the preview shows exactly the rows that will be imported.
    const res = await parseTabular(f.name, await f.arrayBuffer());
    if (!res.ok) return setMsg({ ok: false, text: errText(res.error) });
    const h = res.headers, before = remembered(mode, h);
    if (!res.rows.length) return setMsg({ ok: false, text: t.imp.noRows });
    setFile(f); setParsed(res); setHeaders(h); setRecords(res.rows); setInfo({ headerRow: res.headerRow, lines: res.lines, known: !!before });
    setMap(before ?? (mode === "transactions" ? guessMapping(h, baseCurrency) : guessInvoiceMapping(h, baseCurrency)));
  }

  const { results, statement, check } = useMemo((): { results: Row[]; statement: StatementCheck | null; check: ImportCheck | null } => {
    if (!records.length || !parsed || !file) return { results: [], statement: null, check: null };
    const about = { name: file.name, bytes: file.size, parsed, kind: mode, map };
    if (mode === "transactions") {
      // Rows without an account were saved for the first one.
      const same = existing.filter((e) => (e.accountId ?? accounts[0]?.id) === account);
      const checked = validateRows(records, map, accounts.find((a) => a.id === account)?.currency ?? baseCurrency, same, { repeats: options.repeats });
      return { statement: checkStatement(checked), check: diagnose({ ...about, results: checked }), results: checked.map((r) => ({
        line: info.lines[r.index], repeat: r.repeat, errors: r.errors, duplicate: r.duplicate, ok: !!r.row,
        cells: r.row ? [r.row.bookedOn, `${r.row.direction === "outflow" ? "−" : "+"}${(r.row.amountMinor / 100).toFixed(2)} ${r.row.currency}`, r.row.counterparty, r.row.category] : [null, null, null, null],
      })) };
    }
    const opt = { lines: options.lines, paidOnDue: options.paidOnDue, plain: options.plain, kind: mode }, read = validateInvoiceRows(records, map, baseCurrency, existingNumbers[mode], opt);
    return { statement: null, check: diagnose({ ...about, results: read, existingNumbers: existingNumbers[mode], options: opt }), results: read.map((r) => ({
      line: info.lines[r.index], merged: r.merged, errors: r.errors, duplicate: r.duplicate, ok: !!r.row,
      cells: r.row ? [r.row.number, r.row.party, `${r.row.issueDate} → ${r.row.dueDate}`, `${(r.row.totalMinor / 100).toFixed(2)} ${r.row.currency}${r.row.paidMinor ? ` · ${t.imp.paid} ${(r.row.paidMinor / 100).toFixed(2)}` : ""}`] : [null, null, null, null],
    })) };
  }, [records, map, baseCurrency, existing, existingNumbers, mode, t, info, options, account, accounts, parsed, file]);
  const valid = results.filter((r) => r.ok && !r.duplicate);
  const invalid = results.filter((r) => r.errors.length);
  const dupes = results.filter((r) => r.duplicate);
  const missing: string[] = mode === "transactions" ? missingColumns(map) : missingInvoiceColumns(map, options.plain);
  const plain = !!options.plain || (mode !== "transactions" && missing.length > 0 && !missingInvoiceColumns(map, true).length);
  const repeats = !!options.repeats || results.some((r) => r.repeat);
  const severalRows = !!options.lines || results.some((r) => r.errors.includes("same invoice number on several rows"));
  const noPaidDate = !!options.paidOnDue || results.some((r) => r.errors.some((e) => e.startsWith("payment date required")));
  const cols = mode === "transactions" ? [t.common.date, t.common.amount, t.common.counterparty, t.common.category] : [label("number"), label("party"), `${label("issueDate")} → ${label("dueDate")}`, label("total")];

  async function commit() {
    setBusy(true); setMsg(null);
    try {
      const url = mode === "transactions" ? "/api/import" : "/api/import/invoices";
      if (!file) return;
      const body = new FormData();
      body.set("file", file);
      body.set("map", JSON.stringify(map));
      body.set("options", JSON.stringify(options));
      if (mode === "transactions") body.set("account", account); else body.set("kind", mode);
      const r = await fetch(url, { method: "POST", body });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(errText(j.error ?? "import_failed"));
      try { localStorage.setItem(memoryKey(mode, headers), JSON.stringify(map)); } catch { /* private window: the columns are guessed again next time */ }
      setMsg({ ok: !j.unpaid?.length && !j.held?.length, text: `${j.inserted} ${t.imp.committed} (${j.skipped} ${t.imp.skipped}).${j.unpaid?.length ? ` ${t.imp.unpaid} ${j.unpaid.slice(0, 20).join(", ")}${j.unpaid.length > 20 ? ` … (${j.unpaid.length})` : ""}` : ""}${j.held?.length ? ` ${t.hard.check.held} ${j.held.slice(0, 20).join(", ")}${j.held.length > 20 ? ` … (${j.held.length})` : ""}` : ""}` });
      router.refresh();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-6">
      <Card title={t.imp.choose} action={<a download={`meridiantech-${mode}-template.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATES[mode])}`} className="text-xs text-gold">{t.imp.template}</a>}>
        <div className="mb-3 flex flex-wrap gap-1">
          {(["transactions", "receivable", "payable"] as const).map((m) => (
            <button key={m} onClick={() => reset(m)} className={`rounded px-3 py-1 text-xs ${mode === m ? "bg-gold text-navy" : "border border-line text-muted"}`}>{t.imp.modes[m]}</button>
          ))}
        </div>
        <p className="mb-3 text-xs text-muted">{t.imp.modeHelp[mode]}</p>
        {mode === "transactions" && accounts.length > 0 && (
          <label className="mb-3 block max-w-sm text-sm">
            <span className="text-muted">{t.imp.account}</span>
            <select value={account} onChange={(e) => setAccount(e.target.value)} className="mt-1 w-full rounded border border-line bg-surface px-2 py-1">
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}
            </select>
            <span className="mt-1 block text-xs text-muted">{t.imp.accountHelp} <Link href="/app/settings" className="text-gold underline">{t.imp.accountAdd}</Link></span>
          </label>
        )}
        {mode !== "transactions" && (
          <details className="mb-3 text-xs text-muted">
            <summary className="cursor-pointer text-gold">{t.imp.programs}</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">{t.imp.programSteps.map((s) => <li key={s}>{s}</li>)}</ul>
          </details>
        )}
        <input key={mode} type="file" aria-label={t.nav.imports} accept=".csv,.xlsx,.xls" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} className="text-sm file:mr-3 file:rounded file:border-0 file:bg-gold file:px-3 file:py-1.5 file:text-navy" />
        <p className="mt-2 text-xs text-muted">{t.imp.storedNote}</p>
        <p className="mt-2 text-xs text-muted">{t.imp.pdfNote}</p>
        {msg && <p role="status" className={`mt-2 text-sm ${msg.ok ? "text-pos" : "text-neg"}`}>{msg.text}</p>}
      </Card>

      {headers.length > 0 && (
        <Card title={`${t.imp.mapping} · ${file?.name ?? ""}`}>
          <p role="status" className={`mb-3 text-sm ${missing.length ? "text-neg" : "text-pos"}`}>
            {missing.length ? `${t.imp.missingCols} ${missing.map(label).join(", ")}` : info.known ? t.imp.remembered : t.imp.recognised}
            {info.headerRow > 1 && <span className="text-muted"> {t.imp.headerRow} {info.headerRow}.</span>}
          </p>
          {mode !== "transactions" && unclearTotal(map.total) && <p className="mb-3 text-xs text-warn">{t.imp.checkTotal.replace("{c}", map.total!)}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {fields.map((f) => (
              <label key={f} className="text-sm">
                <span className="text-muted">{label(f)}{required.includes(f) && " *"}</span>
                <select value={map[f] ?? ""} onChange={(e) => setMap((m) => ({ ...m, [f]: e.target.value || undefined }))} className="mt-1 w-full rounded border border-line bg-surface px-2 py-1">
                  <option value="">—</option>
                  {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
        </Card>
      )}

      {mode === "transactions" && repeats && (
        <Card title={t.imp.questions}>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={!!options.repeats} onChange={(e) => setOptions({ repeats: e.target.checked || undefined })} />
            <span>{t.imp.repeats}<span className="block text-xs text-muted">{t.imp.repeatsNote}</span></span>
          </label>
        </Card>
      )}

      {mode !== "transactions" && results.length > 0 && (severalRows || noPaidDate || plain) && (
        <Card title={t.imp.questions}>
          {severalRows && (
            <fieldset className="text-sm">
              <legend className="mb-2">{t.imp.linesQuestion}</legend>
              {(["sum", "repeat"] as const).map((v) => (
                <label key={v} className="mr-6 inline-flex items-center gap-2"><input type="radio" name="lines" checked={options.lines === v} onChange={() => setOptions((o) => ({ ...o, lines: v }))} />{t.imp.linesAnswer[v]}</label>
              ))}
            </fieldset>
          )}
          {plain && (
            <label className={`flex items-start gap-2 text-sm ${severalRows ? "mt-4" : ""}`}>
              <input type="checkbox" className="mt-1" checked={!!options.plain} onChange={(e) => setOptions((o) => ({ ...o, plain: e.target.checked || undefined }))} />
              <span>{t.imp.plain}<span className="block text-xs text-muted">{t.imp.plainNote}</span></span>
            </label>
          )}
          {noPaidDate && (
            <label className={`flex items-start gap-2 text-sm ${severalRows || plain ? "mt-4" : ""}`}>
              <input type="checkbox" className="mt-1" checked={!!options.paidOnDue} onChange={(e) => setOptions((o) => ({ ...o, paidOnDue: e.target.checked || undefined }))} />
              <span>{t.imp.paidOnDue}<span className="block text-xs text-muted">{t.imp.paidOnDueNote}</span></span>
            </label>
          )}
        </Card>
      )}

      {check && <ImportReport t={t} check={check} locale={locale} />}

      {results.length > 0 && (
        <Card title={`${t.imp.preview}: ${valid.length} ${t.imp.valid} · ${invalid.length} ${t.imp.invalid} · ${dupes.length} ${t.imp.dupes}`}
          action={<button onClick={commit} disabled={!canCommit || !valid.length || busy} title={canCommit ? "" : t.imp.commitDisabled} className="rounded bg-gold px-3 py-1 text-xs font-medium text-navy disabled:opacity-40">{t.imp.commit} ({valid.length})</button>}>
          {!canCommit && <p className="mb-3 rounded bg-gold-soft px-3 py-2 text-xs">{t.imp.commitDisabled}</p>}
          {statement && (statement.ok
            ? <p className="mb-3 text-xs text-pos">{t.imp.balanceOk.replace("{d}", date(statement.openingDate, locale)).replace("{o}", moneyExact(statement.openingMinor, statement.currency, locale)).replace("{c}", moneyExact(statement.closingMinor, statement.currency, locale))}</p>
            : <p className="mb-3 text-xs text-warn">{t.imp.balanceBad}</p>)}
          <Table head={[t.imp.row, ...cols, t.common.status]}>
            {results.slice(0, 200).map((r) => (
              <tr key={r.line}>
                <Td>{r.line}</Td>
                {r.cells.map((c, i) => <Td key={i}>{c ?? "—"}</Td>)}
                <Td>{r.errors.length ? <span className="text-xs text-neg">{r.errors.map((e) => importErrorText(e, locale)).join("; ")}</span> : r.merged ? <Badge>{t.imp.merged}</Badge> : r.duplicate ? <Badge tone="medium">{t.imp.dupes}</Badge> : <Badge>{t.imp.valid}</Badge>}</Td>
              </tr>
            ))}
          </Table>
          {results.length > 200 && <p className="mt-2 text-xs text-muted">{t.imp.showing} 200 / {results.length}</p>}
        </Card>
      )}
    </div>
  );
}
