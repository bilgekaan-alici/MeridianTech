import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { backtest } from "@/lib/finance/backtest";
import { date, money } from "@/lib/format";
import { fill } from "@/lib/i18n/dictionaries";
import { Badge, Card, Empty, PageHeader, Table, Td } from "@/components/ui";
import { ScenarioLines } from "@/components/charts";
import { mlAnalyses, mlHealth } from "@/lib/ml/client";
import { MlPanel } from "./ml-panel";

export default async function ModelsPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const health = await mlHealth();
  const status = health.state === "ok" ? fill(t.models.mlOnline, { v: health.data.model_version }) : health.state === "off" ? t.models.mlOff : t.models.mlDown;
  const ml = health.state === "ok" ? await mlAnalyses(ws) : null;
  const b = backtest(ws);
  const cur = ws.organization.baseCurrency;
  const m = (v: number) => money(v, cur, locale);
  return (
    <>
      <PageHeader title={t.models.title} intro={t.models.intro} />
      <p className="mb-4 text-xs text-muted">{t.models.mlService}: {status}{ws.organization.isDemo ? ` · ${t.models.demoNote}` : ""}</p>
      {ml && <MlPanel r={ml} ws={ws} t={t} locale={locale} />}
      {b.insufficient ? <Empty>{t.models.insufficient}</Empty> : (
        <div className="space-y-6">
          <Card title={fill(t.models.split, { train: b.split!, test: b.actual.length - b.split! })}>
            <Table head={[t.models.model, "MAE", "RMSE", ""]}>
              {b.results.map((r) => (
                <tr key={r.name}><Td className="font-mono text-xs">{r.name}</Td><Td>{m(r.mae)}</Td><Td>{m(r.rmse)}</Td><Td>{r.name === b.selected && <Badge tone="medium">{t.models.selected}</Badge>}</Td></tr>
              ))}
            </Table>
          </Card>
          <Card title={t.models.actualVsPred}>
            <ScenarioLines cur={cur} locale={locale} series={[
              { name: t.models.actual, color: "var(--chart-1)", points: b.actual.slice(b.split!).map((a) => a.net) },
              ...b.results.map((r, i) => ({ name: r.name, color: ["var(--chart-2)", "var(--chart-3)", "var(--pos)"][i], points: r.predictions })),
            ]} />
            <p className="mt-2 text-xs text-muted">{fill(t.models.testWeeks, { from: date(b.actual[b.split!].weekStart, locale), to: date(b.actual[b.actual.length - 1].weekStart, locale) })}</p>
          </Card>
        </div>
      )}
    </>
  );
}
