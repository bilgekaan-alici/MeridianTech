import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { makeCtx, outstanding } from "@/lib/finance/engine";
import { diffDays } from "@/lib/finance/dates";
import { canWrite } from "@/lib/finance/types";
import { fill } from "@/lib/i18n/dictionaries";
import { date, money } from "@/lib/format";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { NewInvoiceForm, PaymentButton, PaymentList, VoidInvoiceButton, type PaymentLine } from "@/components/forms";

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ kind?: string; status?: string }> }) {
  const [{ t, locale }, ws, sp] = await Promise.all([getDict(), getWorkspace(), searchParams]);
  const ctx = makeCtx(ws);
  const writable = canWrite(ws);
  const kind = sp.kind === "payable" ? "payable" : "receivable";
  const onlyOpen = sp.status !== "all";
  const rows = ws.invoices.map((i) => ({ i, o: outstanding(ctx, i), od: diffDays(ws.asOf, i.dueDate) }));
  const inTab = (k: string, open: boolean) => rows.filter((x) => x.i.kind === k && (!open || x.o > 0));
  const voidCount = rows.filter((x) => x.i.kind === kind && x.i.status === "void").length;
  const hasPayment = new Set(ws.payments.map((p) => p.invoiceId));
  const linesByInvoice = new Map<string, PaymentLine[]>();
  for (const p of [...ws.payments, ...(ws.reversedPayments ?? [])].sort((a, b) => a.paidOn.localeCompare(b.paidOn))) {
    const line: PaymentLine = {
      id: p.id, label: `${date(p.paidOn, locale)} · ${money(p.amountMinor, p.currency, locale)}`, linked: Boolean(p.transactionId),
      reversed: p.reversedAt ? { at: date(p.reversedAt.slice(0, 10), locale), reason: p.reversalReason ?? "" } : undefined,
    };
    linesByInvoice.set(p.invoiceId, [...(linesByInvoice.get(p.invoiceId) ?? []), line]);
  }
  const voidable = (i: (typeof rows)[number]["i"]) => (i.status === "open" || i.status === "draft") && !hasPayment.has(i.id);
  const list = inTab(kind, onlyOpen)
    .sort((a, b) => (a.i.dueDate < b.i.dueDate ? 1 : -1));
  const party = (id: string | null) => [...ws.customers, ...ws.suppliers].find((p) => p.id === id)?.name ?? "—";
  const tab = (k: string, s: string, label: string) => (
    <Link href={`?kind=${k}&status=${s}`} className={`rounded px-2 py-1 text-xs ${kind === k && (s === "all") === !onlyOpen ? "bg-gold text-navy" : "text-muted"}`}>{label} ({inTab(k, s !== "all").length})</Link>
  );
  const parties = (kind === "receivable" ? ws.customers : ws.suppliers).map((p) => p.name);
  return (
    <>
      <PageHeader title={t.nav.invoices} intro={`${list.length} ${t.common.records}`} />
      <div className="space-y-6">
        {writable && (
          <Card title={`${t.forms.newInvoice} · ${kind === "receivable" ? t.kpi.ar : t.kpi.ap}`}>
            <NewInvoiceForm t={t} base={ws.organization.baseCurrency} kind={kind} parties={parties} />
          </Card>
        )}
        <Card title={<span className="flex gap-1 normal-case tracking-normal">{tab("receivable", "open", `${t.kpi.ar} · ${t.common.open}`)}{tab("receivable", "all", `${t.kpi.ar} · ${t.common.all}`)}{tab("payable", "open", `${t.kpi.ap} · ${t.common.open}`)}{tab("payable", "all", `${t.kpi.ap} · ${t.common.all}`)}</span>}>
          {writable && <p className="mb-3 text-xs text-muted">{t.forms.paymentHelp}</p>}
          <Table head={["#", kind === "receivable" ? t.common.customer : t.common.supplier, t.common.date, t.common.due, t.common.total, t.common.outstanding, t.common.status, ...(writable ? [""] : [])]}>
            {list.map(({ i, o, od }) => (
              <tr key={i.id} className={i.status === "void" ? "text-muted" : undefined}>
                <Td className="font-mono text-xs">{i.number}</Td>
                <Td>{party(i.customerId ?? i.supplierId)}</Td>
                <Td>{date(i.issueDate, locale)}</Td>
                <Td>{date(i.dueDate, locale)}</Td>
                <Td className={i.status === "void" ? "line-through" : undefined}>{money(i.totalMinor, i.currency, locale)}</Td>
                <Td>{i.status === "void" ? "—" : money(o, i.currency, locale)}</Td>
                <Td>{i.status === "void" ? <><Badge>{t.forms.voided}</Badge><div className="mt-1 text-[11px]">{i.voidedAt ? `${date(i.voidedAt.slice(0, 10), locale)} · ` : ""}{i.voidReason}</div></> : o === 0 ? <Badge>{t.common.paid}</Badge> : od > 0 ? <Badge tone={od > 30 ? "high" : "medium"}>{t.common.overdue} {od}{t.common.dayShort}</Badge> : <Badge>{t.common.open}</Badge>}</Td>
                {writable && <Td><div className="flex flex-wrap items-start gap-3">{o > 0 && i.status !== "void" && <PaymentButton t={t} invoiceId={i.id} outstandingMinor={o} label={t.forms.markPaid} />}{voidable(i) && <VoidInvoiceButton t={t} invoiceId={i.id} number={i.number} />}</div>
                  {linesByInvoice.has(i.id) && <div className="mt-1"><PaymentList t={t} invoiceNumber={i.number} lines={linesByInvoice.get(i.id)!} writable={writable} /></div>}</Td>}
              </tr>
            ))}
          </Table>
          {onlyOpen && voidCount > 0 && <p className="mt-3 text-xs text-muted">{fill(t.forms.voidedInAll, { n: voidCount })} <Link href={`?kind=${kind}&status=all`} className="text-gold underline">{t.common.all} →</Link></p>}
          {list.length === 0 && <p className="mt-3 text-sm text-muted">{t.forms.noInvoicesInTab}</p>}
        </Card>
      </div>
    </>
  );
}
