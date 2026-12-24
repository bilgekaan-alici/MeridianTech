import Link from "next/link";
import { notFound } from "next/navigation";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { loadExtraction } from "@/lib/data/persisted";
import { toDraft } from "@/lib/documents";
import { LOW_CONFIDENCE } from "@/lib/documents/invoice-text";
import { DocumentPreview } from "@/components/document-preview";
import type { ExtractionIssue } from "@/lib/documents/types";
import { canWrite, CURRENCIES, type Currency } from "@/lib/finance/types";
import { fill } from "@/lib/i18n/dictionaries";
import { date, money } from "@/lib/format";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { loadParties } from "@/lib/documents/saved-parties";
import { ConfirmDocumentForm } from "@/components/document-forms";

const sevTone = { error: "high", warning: "medium", info: "low" } as const;

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, { t, locale }, ws] = await Promise.all([params, getDict(), getWorkspace()]);
  const found = await loadExtraction(ws, id);
  if (!found) notFound();
  const { row, original, downloadUrl } = found;
  const d = t.docs, x = row.extracted, deciding = row.status === "needs_review" && canWrite(ws);
  const sb = deciding ? await (await import("@/lib/supabase/server")).supabaseServer() : null;
  const [customers, suppliers] = sb ? await Promise.all([loadParties(sb, ws.organization.id, "receivable"), loadParties(sb, ws.organization.id, "payable")]) : [[], []];
  const cur = x.currencyRaw && (CURRENCIES as readonly string[]).includes(x.currencyRaw) ? (x.currencyRaw as Currency) : null;
  const m = (v: number | null | undefined) => (v === null || v === undefined ? "—" : cur ? money(v, cur, locale) : `${(v / 100).toFixed(2)} ${x.currencyRaw ?? ""}`);
  const issueText = (i: ExtractionIssue) => `${i.field}: ${fill(({ ...d.issue, ...t.ocr.issue } as Record<string, string>)[i.code] ?? i.code, Object.fromEntries(Object.entries(i.params ?? {}).map(([k, v]) => [k, typeof v === "number" && (k === "lines" || k === "total" || k === "expected") ? m(v) : v])))}`;
  const visual = x.format !== undefined && x.format !== "ubl-tr";
  const hasErrors = visual || row.issues.some((i) => i.severity === "error");
  const proposal = { receivable: toDraft(x, "receivable"), payable: toDraft(x, "payable") };
  const score = (f: string) => x.confidence?.[f];
  const uncertainFor = (kind: "receivable" | "payable") => {
    if (!visual) return [];
    const side = kind === "receivable" ? "customer" : "supplier";
    const bad = (read: string[], value: unknown) => value === null || read.some((f) => (score(f) ?? 0) < LOW_CONFIDENCE || row.issues.some((i) => i.field === f && i.severity === "error"));
    const p = proposal[kind];
    return Object.entries({
      number: bad(["number"], p.number), party: bad([side], p.partyName), partyTaxId: p.partyTaxId !== null && bad([`${side}TaxId`], p.partyTaxId), currency: bad(["currency"], p.currency),
      issueDate: bad(["issueDate"], p.issueDate), dueDate: x.dueDate !== null && bad(["dueDate"], p.dueDate), subtotal: bad(["subtotal", "total"], p.subtotalMinor), tax: bad(["tax", "total"], p.taxMinor),
    }).filter(([, v]) => v).map(([k]) => k);
  };
  const pct = (f: string) => { const s = score(f); return s === undefined ? null : <span className={`ml-2 text-[11px] ${s < LOW_CONFIDENCE ? "text-warn" : "text-muted"}`} title={t.ocr.scoreHelp}>{t.ocr.score} {Math.round(s * 100)}</span>; };
  const party = (p: typeof x.supplier) => (
    <div className="text-sm">
      <div className="font-medium">{p.name ?? "—"}</div>
      <div className="text-xs text-muted">{p.taxIdScheme ?? "ID"}: {p.taxId ?? "—"}{p.taxOffice ? ` · ${p.taxOffice}` : ""}{p.city ? ` · ${p.city}` : ""}</div>
    </div>
  );

  return (
    <>
      <PageHeader title={`${d.title}: ${row.number ?? row.file.name}`} intro={visual ? t.ocr.intro : d.notVerified} actions={<Link href="/app/documents" className="text-xs text-gold underline">← {d.back}</Link>} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={d.original} action={downloadUrl ? <a href={downloadUrl} className="text-xs text-gold underline" rel="noopener">{d.download}</a> : undefined}>
          <div className="mb-2 text-xs text-muted">{row.file.name} · {(row.file.size / 1024).toFixed(1)} KB · SHA-256 {row.file.sha256?.slice(0, 16)}…</div>
          {visual ? (
            <>
              <DocumentPreview id={row.id} pdf={x.format !== "image-ocr"} t={t} />
              {x.rawText && <details className="mt-3 text-xs"><summary className="cursor-pointer text-muted">{t.ocr.rawText}</summary><pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded border border-line bg-surface-2 p-3 text-[11px]">{x.rawText}</pre></details>}
            </>
          ) : <pre tabIndex={0} className="max-h-[70vh] overflow-auto rounded border border-line bg-surface-2 p-3 text-[11px] leading-snug whitespace-pre-wrap break-all">{original ?? "—"}</pre>}
        </Card>
        <div className="space-y-6">
          <Card title={d.checks} action={<Badge tone={row.status === "needs_review" ? "medium" : "low"}>{d.status[row.status]}</Badge>}>
            {row.issues.length === 0 ? <p className="text-sm text-pos">✓</p> : (
              <ul className="space-y-1 text-sm">
                {row.issues.map((i, k) => <li key={k} className="flex gap-2"><Badge tone={sevTone[i.severity]}>{d.severity[i.severity]}</Badge><span>{issueText(i)}</span></li>)}
              </ul>
            )}
            {(x.withholdingMinor ?? 0) > 0 && <p className="mt-2 text-xs text-warn">{fill(d.withholdingNote, { amount: m(x.withholdingMinor) })}</p>}
          </Card>
          <Card title={d.extracted}>
            <Table head={["", ""]}>
              <tr><Td>{t.forms.number}</Td><Td className="font-mono text-xs">{x.number ?? "—"}{pct("number")}</Td></tr>
              <tr><Td>{d.ettn}</Td><Td className="font-mono text-xs">{x.uuid ?? "—"}</Td></tr>
              <tr><Td>{d.profile} / {d.type}</Td><Td>{x.profile ?? "—"} / {x.typeCode ?? "—"}</Td></tr>
              <tr><Td>{t.forms.issueDate}</Td><Td>{x.issueDate ? date(x.issueDate, locale) : "—"}{pct("issueDate")}</Td></tr>
              <tr><Td>{t.forms.dueDate}</Td><Td>{x.dueDate ? date(x.dueDate, locale) : "—"}{pct("dueDate")}</Td></tr>
              <tr><Td>{t.common.currency}</Td><Td>{x.currencyRaw ?? "—"}{x.documentExchangeRate ? ` · ${d.rate}: ${x.documentExchangeRate}` : ""}{pct("currency")}</Td></tr>
              <tr><Td>{d.seller}</Td><Td>{party(x.supplier)}{pct("supplier")}</Td></tr>
              <tr><Td>{d.buyer}</Td><Td>{party(x.customer)}{pct("customer")}</Td></tr>
              <tr><Td>{d.subtotal}</Td><Td className="tabular">{m(x.taxExclusiveMinor)}{pct("subtotal")}</Td></tr>
              <tr><Td>{t.forms.tax}</Td><Td className="tabular">{m(x.taxMinor)}{pct("tax")}</Td></tr>
              {(x.withholdingMinor ?? 0) > 0 && <tr><Td>Tevkifat</Td><Td className="tabular">−{m(x.withholdingMinor)}</Td></tr>}
              <tr><Td>{d.payable}</Td><Td className="tabular font-medium">{m(x.payableMinor)}{pct("total")}</Td></tr>
              {x.iban && <tr><Td>IBAN</Td><Td className="font-mono text-xs">{x.iban}</Td></tr>}
              <tr><Td>{d.parser}</Td><Td className="text-xs text-muted">{row.parserVersion}</Td></tr>
            </Table>
          </Card>
          {x.taxes.length > 0 && (
            <Card title={d.taxes}>
              <Table head={["", "%", d.subtotal, t.forms.tax]}>
                {x.taxes.map((tx, k) => <tr key={k}><Td>{tx.name ?? tx.code ?? "—"}</Td><Td>{tx.percent ?? "—"}</Td><Td className="tabular">{m(tx.taxableMinor)}</Td><Td className="tabular">{m(tx.taxMinor)}</Td></tr>)}
              </Table>
            </Card>
          )}
          {x.lines.length > 0 && (
            <Card title={`${d.lines} (${x.lines.length})`}>
              <Table head={[t.common.description, d.qty, d.unitPrice, "KDV %", t.common.amount]}>
                {x.lines.slice(0, 200).map((l, k) => <tr key={k}><Td>{l.name ?? "—"}</Td><Td className="tabular">{l.quantity ?? "—"} {l.unitCode ?? ""}</Td><Td className="tabular">{m(l.unitPriceMinor)}</Td><Td>{l.taxPercent ?? "—"}</Td><Td className="tabular">{m(l.lineTotalMinor)}</Td></tr>)}
              </Table>
            </Card>
          )}
          <Card title={d.proposal}>
            {deciding ? (
              <>
                {row.suggestedKind && row.suggestionBasis && <p className="mb-3 text-xs text-muted">{fill(d.suggested, { basis: d.basis[row.suggestionBasis] })}</p>}
                <ConfirmDocumentForm t={t} id={row.id} proposal={proposal} suggestedKind={row.suggestedKind} hasErrors={hasErrors} saved={{ receivable: customers, payable: suppliers }} uncertain={{ receivable: uncertainFor("receivable"), payable: uncertainFor("payable") }}
                  parties={{ receivable: { name: x.customer.name ?? "—", taxId: x.customer.taxId }, payable: { name: x.supplier.name ?? "—", taxId: x.supplier.taxId } }} />
              </>
            ) : row.status === "needs_review" ? <p className="text-xs text-muted">{t.forms.readOnly}</p> : (
              <div className="space-y-1 text-sm">
                <div><Badge tone="low">{d.status[row.status]}</Badge> {row.confirmedKind ? d.kinds[row.confirmedKind] : ""}</div>
                {row.decidedAt && <div className="text-xs text-muted">{d.decided}: {date(row.decidedAt.slice(0, 10), locale)}</div>}
                {row.note && <div className="text-xs text-muted">{row.note}</div>}
                {row.status === "voided" && <p className="text-xs text-warn">{d.voidedNote}</p>}
                {row.invoiceId && <Link href={`/app/invoices?kind=${row.confirmedKind ?? "receivable"}&status=all`} className="text-xs text-gold underline">{d.created} →</Link>}
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
