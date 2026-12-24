import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { date, money } from "@/lib/format";
import { categoryName } from "@/lib/categories";
import { Card, Empty, PageHeader, Table, Td } from "@/components/ui";

const PAGE = 50;

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const [{ t, locale }, ws, sp] = await Promise.all([getDict(), getWorkspace(), searchParams]);
  const q = (sp.q ?? "").toLocaleLowerCase(locale).trim().slice(0, 80);
  const list = ws.transactions.filter((x) => !q || `${x.counterparty ?? ""} ${x.category} ${categoryName(x.category, locale)} ${x.description ?? ""}`.toLocaleLowerCase(locale).includes(q));
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(sp.page)) || 1));
  const rows = list.slice((page - 1) * PAGE, page * PAGE);
  return (
    <>
      <PageHeader title={t.nav.transactions} intro={`${list.length} ${t.common.records}`} />
      <Card title={<form><input name="q" defaultValue={sp.q} placeholder={t.common.search} aria-label={t.common.search} className="rounded border border-line bg-surface px-2 py-1 text-sm normal-case tracking-normal" /></form>}>
        {!rows.length ? <Empty>{t.common.noData}</Empty> : (
          <Table head={[t.common.date, t.common.counterparty, t.common.category, t.common.description, t.common.amount, t.ux.source]}>
            {rows.map((x) => (
              <tr key={x.id}>
                <Td>{date(x.bookedOn, locale)}</Td><Td>{x.counterparty}</Td><Td>{categoryName(x.category, locale)}</Td><Td className="text-muted">{x.description}</Td>
                <Td className={x.direction === "inflow" ? "text-pos" : ""}>{x.direction === "inflow" ? "+" : "−"}{money(x.amountMinor, x.currency, locale)}</Td>
                <Td className="text-xs text-muted">{t.ux.sources[x.source as keyof typeof t.ux.sources] ?? x.source}</Td>
              </tr>
            ))}
          </Table>
        )}
        <div className="mt-3 flex items-center justify-between text-xs text-muted">
          <span>{page} / {pages}</span>
          <div className="flex gap-3">
            {page > 1 && <Link href={`?q=${encodeURIComponent(sp.q ?? "")}&page=${page - 1}`} aria-label={t.ux.prev}>←</Link>}
            {page < pages && <Link href={`?q=${encodeURIComponent(sp.q ?? "")}&page=${page + 1}`} aria-label={t.ux.next}>→</Link>}
          </div>
        </div>
      </Card>
    </>
  );
}
