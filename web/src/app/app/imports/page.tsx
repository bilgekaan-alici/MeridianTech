import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import Link from "next/link";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { orgContext } from "@/lib/supabase/org-context";
import { dateTime } from "@/lib/format";
import { Connections } from "@/components/connections";
import { Importer } from "./importer";

interface FileRow { id: string; name: string; kind: string; status: string; rows: number | null; size: number; at: string; error: string | null }

/** Original files kept for this organization (newest first), so every import can be traced back to its source. */
async function recentFiles(orgId: string): Promise<FileRow[]> {
  const ctx = await orgContext(false);
  if (!ctx.ok || ctx.org !== orgId) return [];
  const { data, error } = await ctx.sb.from("imported_files").select("id, original_name, kind, status, row_count, size_bytes, created_at, error_summary")
    .eq("organization_id", ctx.org).in("kind", ["transactions", "receivable", "payable"]).order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error("files_load_failed");
  return (data ?? []).map((r) => ({ id: r.id, name: r.original_name, kind: r.kind ?? "", status: r.status, rows: r.row_count, size: r.size_bytes, at: r.created_at, error: r.error_summary }));
}

const canCommitFor = (isDemo: boolean) => isSupabaseConfigured() && !isDemo;

export default async function ImportsPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const files = canCommitFor(ws.organization.isDemo) ? await recentFiles(ws.organization.id) : [];
  const canCommit = canCommitFor(ws.organization.isDemo);
  const existing = ws.transactions.slice(0, 5000).map(({ bookedOn, direction, amountMinor, currency, counterparty, description, accountId }) => ({ bookedOn, direction, amountMinor, currency, counterparty, description, accountId }));
  const existingNumbers = {
    receivable: ws.invoices.filter((i) => i.kind === "receivable").map((i) => i.number),
    payable: ws.invoices.filter((i) => i.kind === "payable").map((i) => i.number),
  };
  return (
    <>
      <PageHeader title={t.imp.title} intro={t.imp.intro} />
      <p className="mb-4 text-xs text-muted">{t.docs.goDocs} <Link href="/app/documents" className="text-gold underline">{t.nav.documents} →</Link></p>
      <Importer t={t} locale={locale} baseCurrency={ws.organization.baseCurrency} canCommit={canCommit} accounts={ws.accounts.map(({ id, name, currency }) => ({ id, name, currency }))} existing={existing} existingNumbers={existingNumbers} />
      {canCommit && (
        <Card title={t.imp.files} className="mt-6">
          {files.length ? (
            <Table head={[t.imp.fileName, t.imp.fileKind, t.imp.fileRows, t.common.status, t.imp.fileAt, ""]}>
              {files.map((f) => (
                <tr key={f.id}>
                  <Td className="max-w-64 truncate">{f.name}<div className="text-[11px] text-muted">{(f.size / 1024).toFixed(1)} KB</div></Td>
                  <Td>{(t.imp.modes as Record<string, string>)[f.kind] ?? f.kind}</Td>
                  <Td>{f.rows ?? "—"}</Td>
                  <Td>{f.status === "failed" ? <span className="text-xs text-neg">{(t.imp.fileErrors as Record<string, string>)[f.error ?? ""] ?? f.error}</span>
                    : <Badge tone={f.status === "committed" ? "low" : "medium"}>{(t.imp.fileStatus as Record<string, string>)[f.status] ?? f.status}</Badge>}</Td>
                  <Td>{dateTime(f.at, locale)}</Td>
                  <Td><a href={`/api/files/${f.id}`} className="text-xs text-gold underline">{t.imp.download}</a></Td>
                </tr>
              ))}
            </Table>
          ) : <p className="text-sm text-muted">{t.imp.noFiles}</p>}
        </Card>
      )}
      <Connections t={t} />
    </>
  );
}
