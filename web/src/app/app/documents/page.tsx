import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { loadExtractions } from "@/lib/data/persisted";
import { canWrite, CURRENCIES, type Currency } from "@/lib/finance/types";
import { date, money } from "@/lib/format";
import { Badge, Card, Kpi, PageHeader, Table, Td } from "@/components/ui";
import { DocumentUploader } from "@/components/document-forms";

const tone = { needs_review: "medium", confirmed: "low", rejected: "low", failed: "high", voided: "low" } as const;

export default async function DocumentsPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const rows = await loadExtractions(ws);
  const d = t.docs;
  const count = (s: keyof typeof tone) => rows.filter((r) => r.status === s).length;
  const amount = (minor: number | null, cur: string | null) =>
    minor === null ? "—" : cur && (CURRENCIES as readonly string[]).includes(cur) ? money(minor, cur as Currency, locale) : `${(minor / 100).toFixed(2)} ${cur ?? ""}`;
  return (
    <>
      <PageHeader title={d.title} intro={d.intro} />
      {ws.organization.isDemo ? (
        <p className="mb-4 rounded border border-line bg-surface-2 px-3 py-2 text-xs text-muted">{d.demo}</p>
      ) : (
        <Card title={d.upload} className="mb-6">
          {canWrite(ws) ? <DocumentUploader t={t} /> : <p className="text-xs text-muted">{t.forms.readOnly}</p>}
          <p className="mt-3 text-xs text-muted">{d.supported}</p>
          <p className="mt-1 text-xs text-muted">{d.notVerified}</p>
        </Card>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label={d.status.needs_review} value={count("needs_review")} tone={count("needs_review") ? "warn" : undefined} />
        <Kpi label={d.status.confirmed} value={count("confirmed")} />
        <Kpi label={d.status.rejected} value={count("rejected")} />
        <Kpi label={d.status.failed} value={count("failed")} />
      </div>
      <Card title={d.list}>
        {rows.length === 0 ? <p className="text-sm text-muted">{d.none}</p> : (
          <Table head={[t.common.date, t.forms.number, d.seller, d.buyer, d.payable, d.checks, t.common.status, ""]}>
            {rows.map((r) => {
              const x = r.extracted;
              const errors = r.issues.filter((i) => i.severity === "error").length, warnings = r.issues.filter((i) => i.severity === "warning").length;
              return (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap">{x.issueDate ? date(x.issueDate, locale) : "—"}</Td>
                  <Td className="font-mono text-xs">{r.number ?? "—"}<div className="font-sans text-[11px] text-muted">{r.file.name}</div></Td>
                  <Td>{x.supplier?.name ?? "—"}</Td>
                  <Td>{x.customer?.name ?? "—"}</Td>
                  <Td className="tabular whitespace-nowrap">{amount(x.payableMinor ?? x.taxInclusiveMinor, x.currencyRaw)}</Td>
                  <Td className="text-xs">{errors > 0 && <span className="text-neg">{errors} {d.severity.error} </span>}{warnings > 0 && <span className="text-warn">{warnings} {d.severity.warning}</span>}{!errors && !warnings && <span className="text-pos">✓</span>}</Td>
                  <Td><Badge tone={tone[r.status]}>{d.status[r.status]}</Badge></Td>
                  <Td><Link href={`/app/documents/${r.id}`} className="text-xs text-gold underline">{d.review}</Link></Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
