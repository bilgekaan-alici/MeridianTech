import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { detectRecurring, makeCtx, monthlyFlows } from "@/lib/finance/engine";
import { weeklyActualNet } from "@/lib/finance/backtest";
import { date, money } from "@/lib/format";
import { Card, PageHeader, Table, Td } from "@/components/ui";
import { FlowChart } from "@/components/charts";

export default async function CashFlowPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const ctx = makeCtx(ws);
  const cur = ws.organization.baseCurrency;
  const m = (v: number) => money(v, cur, locale);
  const months = monthlyFlows(ctx, 12);
  const weeks = weeklyActualNet(ws, 13);
  const recurring = detectRecurring(ws.transactions.filter((x) => !x.customerId && !x.supplierId));
  return (
    <>
      <PageHeader title={t.nav.cashflow} intro={`${t.common.asOf} ${date(ws.asOf, locale)} · ${cur}`} />
      <Card title={t.dash.monthly}>
        <FlowChart cur={cur} locale={locale} labels={{ inflow: t.dash.inflow, outflow: t.dash.outflow }} data={months.map((x) => ({ label: x.month.slice(2), inflow: x.inflowMinor, outflow: x.outflowMinor }))} />
        <Table head={["", t.dash.inflow, t.dash.outflow, t.dash.net]}>
          {months.map((x) => <tr key={x.month}><Td>{x.month}</Td><Td>{m(x.inflowMinor)}</Td><Td>{m(x.outflowMinor)}</Td><Td className={x.netMinor < 0 ? "text-neg" : "text-pos"}>{m(x.netMinor)}</Td></tr>)}
        </Table>
      </Card>
      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title={t.common.weeklyNet}>
          {!weeks.length && <p className="text-sm text-muted">{t.common.notEnoughWeeks}</p>}
          <Table head={[t.common.week, t.dash.net]}>
            {weeks.map((w) => <tr key={w.weekStart}><Td>{date(w.weekStart, locale)}</Td><Td className={w.net < 0 ? "text-neg" : "text-pos"}>{m(w.net)}</Td></tr>)}
          </Table>
        </Card>
        <Card title={`${t.twin.recurring} · ${recurring.length}`}>
          <Table head={[t.common.counterparty, t.common.amount, t.common.interval, t.common.last, t.common.times]}>
            {recurring.map((r) => <tr key={r.key}><Td>{r.counterparty}</Td><Td>{r.direction === "outflow" ? "−" : "+"}{money(r.avgAmountMinor, r.currency, locale)}</Td><Td>~{r.intervalDays} {t.common.days}</Td><Td>{date(r.lastDate, locale)}</Td><Td>{r.occurrences}</Td></tr>)}
          </Table>
        </Card>
      </div>
    </>
  );
}
