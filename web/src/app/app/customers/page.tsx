import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { customerPaymentBehavior, makeCtx, openItems } from "@/lib/finance/engine";
import { paymentStatus } from "@/lib/collections/payment-status";
import { money, num, pct } from "@/lib/format";
import { Card, PageHeader, Table, Td } from "@/components/ui";

export default async function CustomersPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const ctx = makeCtx(ws);
  const open = openItems(ctx, "receivable");
  const cur = ws.organization.baseCurrency;
  return (
    <>
      <PageHeader title={t.nav.customers} intro={`${ws.customers.length} ${t.common.records}`} />
      <Card>
        <Table head={[t.common.name, t.common.country, t.common.currency, t.common.terms, t.common.outstanding, t.common.overdue, t.ux.avgDelay, t.ux.lateShare, t.ux.paidInvoices]}>
          {ws.customers.map((c) => {
            const b = customerPaymentBehavior(ctx, c.id), s = paymentStatus(ctx, c.id);
            const mine = open.filter((x) => x.invoice.customerId === c.id);
            const sum = (xs: typeof mine) => xs.reduce((s, x) => s + (x.outstandingBaseMinor ?? 0), 0);
            return (
              <tr key={c.id}>
                <Td className="font-medium"><Link href={`/app/customers/${encodeURIComponent(c.id)}`} className="underline decoration-line underline-offset-2 hover:text-gold">{c.name}</Link></Td><Td>{c.country}</Td><Td>{c.defaultCurrency}</Td><Td>{c.paymentTermsDays} {t.common.days}</Td>
                <Td>{money(sum(mine), cur, locale)}</Td>
                <Td className={sum(mine.filter((x) => x.daysOverdue > 0)) ? "text-neg" : ""}>{money(sum(mine.filter((x) => x.daysOverdue > 0)), cur, locale)}</Td>
                <Td>{b.avgDelayDays === null ? "—" : `${num(b.avgDelayDays, locale)} ${t.common.days}`}</Td>
                <Td>{!s.judged ? "—" : `${pct(s.late / s.judged, locale)} (${s.late}/${s.judged})`}</Td>
                <Td>{b.paidInvoices}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
