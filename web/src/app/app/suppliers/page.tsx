import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { makeCtx, openItems, toBase } from "@/lib/finance/engine";
import { addDays } from "@/lib/finance/dates";
import { money } from "@/lib/format";
import { Card, PageHeader, Table, Td } from "@/components/ui";

export default async function SuppliersPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const ctx = makeCtx(ws);
  const open = openItems(ctx, "payable");
  const cur = ws.organization.baseCurrency;
  const yearAgo = addDays(ws.asOf, -365);
  return (
    <>
      <PageHeader title={t.nav.suppliers} intro={`${ws.suppliers.length} ${t.common.records}`} />
      <Card>
        <Table head={[t.common.name, t.common.country, t.common.currency, t.common.terms, t.common.outstanding, t.common.overdue, t.ux.spend12]}>
          {ws.suppliers.map((s) => {
            const mine = open.filter((x) => x.invoice.supplierId === s.id);
            const sum = (xs: typeof mine) => xs.reduce((a, x) => a + (x.outstandingBaseMinor ?? 0), 0);
            const spend = ws.transactions.filter((x) => x.supplierId === s.id && x.bookedOn > yearAgo).reduce((a, x) => a + (toBase(ctx, x.amountMinor, x.currency, x.bookedOn, x.id) ?? 0), 0);
            return (
              <tr key={s.id}>
                <Td className="font-medium">{s.name}</Td><Td>{s.country}</Td><Td>{s.defaultCurrency}</Td><Td>{s.paymentTermsDays} {t.common.days}</Td>
                <Td>{money(sum(mine), cur, locale)}</Td>
                <Td className={sum(mine.filter((x) => x.daysOverdue > 0)) ? "text-neg" : ""}>{money(sum(mine.filter((x) => x.daysOverdue > 0)), cur, locale)}</Td>
                <Td>{money(spend, cur, locale)}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
