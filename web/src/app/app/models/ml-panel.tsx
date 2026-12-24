import type { mlAnalyses } from "@/lib/ml/client";
import { categoryName } from "@/lib/categories";
import { date, money, num, pct } from "@/lib/format";
import { fill, type Dict, type Locale } from "@/lib/i18n/dictionaries";
import type { Workspace } from "@/lib/finance/types";
import { Badge, Card, Table, Td } from "@/components/ui";

type Results = Awaited<ReturnType<typeof mlAnalyses>>;

/** Results of the Python service. Each card shows its own gap when there is no result or not enough data. */
export function MlPanel({ r, ws, t, locale }: { r: Results; ws: Workspace; t: Dict; locale: Locale }) {
  const o = t.mlx, cur = ws.organization.baseCurrency;
  const m = (major: number) => money(Math.round(major * 100), cur, locale);
  const tx = new Map(ws.transactions.map((x) => [x.id, x]));
  const inv = new Map(ws.invoices.map((x) => [x.id, x]));
  const customer = new Map(ws.customers.map((x) => [x.id, x.name]));
  const note = (s: string) => <p className="text-sm text-muted">{s}</p>;
  const version = (v: string) => <p className="mt-3 text-xs text-muted">{o.model}: <code>{v}</code></p>;
  const { forecast: f, trend: tr, anomalies: a, risk: k } = r;
  return (
    <div className="mb-6 grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
      <Card title={o.forecast}>
        {f.state !== "ok" ? note(o.down) : f.data.insufficient_data ? note(fill(o.fewWeeks, { n: f.data.history_weeks })) : (
          <>
            <p className="text-sm">{fill(o.forecastText, { total: m(f.data.weekly_forecast.reduce((s, x) => s + x, 0)), model: f.data.selected_model, weeks: f.data.history_weeks })}</p>
            <Table head={[t.models.model, "MAE", "RMSE"]}>{f.data.candidates.map((c) => <tr key={c.name}><Td className="font-mono text-xs">{c.name}{c.name === f.data.selected_model && <> <Badge tone="medium">{t.models.selected}</Badge></>}</Td><Td>{c.mae === null ? "—" : m(c.mae)}</Td><Td>{c.rmse === null ? "—" : m(c.rmse)}</Td></tr>)}</Table>
            <p className="mt-2 text-xs text-muted">{o.forecastNote}</p>{version(f.data.model_version)}
          </>
        )}
      </Card>
      <Card title={o.trend}>
        {tr.state !== "ok" ? note(o.down) : tr.data.insufficient_data || tr.data.direction === null ? note(fill(o.fewWeeks, { n: tr.data.weeks })) : (
          <>
            <p className="text-sm">{fill(o.trends[tr.data.direction], { slope: m(Math.abs(tr.data.slope_per_week!)), weeks: tr.data.weeks })}</p>
            <p className="mt-2 text-xs text-muted">{fill(o.trendRange, { low: m(tr.data.low!), high: m(tr.data.high!) })}</p>{version(tr.data.model_version)}
          </>
        )}
      </Card>
      <Card title={o.anomalies}>
        {a.state !== "ok" ? note(o.down) : a.data.insufficient_data ? note(o.fewTx) : (
          <>
            {a.data.anomalies.length === 0 ? note(fill(o.noAnomaly, { n: a.data.checked })) : (
              <Table head={[t.common.date, o.record, o.amount, o.typical]}>{a.data.anomalies.slice(0, 10).map((x) => {
                const r2 = tx.get(x.id);
                return <tr key={x.id}><Td className="whitespace-nowrap">{r2 ? date(r2.bookedOn, locale) : "—"}</Td><Td>{r2?.counterparty ?? r2?.description ?? "—"}<span className="block text-xs text-muted">{categoryName(x.group, locale)}</span></Td><Td className="tabular">{m(x.amount)}</Td><Td className="tabular">{m(x.typical)}</Td></tr>;
              })}</Table>
            )}
            <p className="mt-2 text-xs text-muted">{o.anomalyNote}</p>{version(a.data.model_version)}
          </>
        )}
      </Card>
      <Card title={o.risk}>
        {k.state !== "ok" ? note(o.down) : k.data.insufficient_data ? note(fill(o.fewPaid, { n: k.data.paid_invoices })) : (
          <>
            {k.data.invoices.length === 0 ? note(o.noOpen) : (
              <Table head={[o.invoice, t.common.name, o.late, o.history]}>{k.data.invoices.slice(0, 10).map((x) => <tr key={x.id}><Td className="font-mono text-xs">{inv.get(x.id)?.number ?? "—"}</Td><Td>{customer.get(x.customer) ?? "—"}</Td><Td>{pct(x.late_probability, locale)}</Td><Td>{x.customer_paid_invoices}</Td></tr>)}</Table>
            )}
            <p className="mt-2 text-xs text-muted">{fill(o.riskNote, { rate: pct(k.data.portfolio_late_rate!, locale), n: k.data.paid_invoices })}{" "}
              {k.data.evaluation ? fill(k.data.evaluation.better_than_baseline ? o.evalBetter : o.evalWorse, { n: k.data.evaluation.test_invoices, b: num(k.data.evaluation.brier, locale, 3), r: num(k.data.evaluation.brier_portfolio_rate_only, locale, 3) }) : o.noEval}</p>
            {version(k.data.model_version)}
          </>
        )}
      </Card>
    </div>
  );
}
