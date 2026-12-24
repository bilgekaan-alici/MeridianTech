import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { accountBalances, aging, AGING_BUCKETS, computeKpis, makeCtx, monthlyFlows } from "@/lib/finance/engine";
import { project } from "@/lib/finance/twin";
import { certainty } from "@/lib/finance/certainty";
import { fill } from "@/lib/i18n/dictionaries";
import { detectRisks, riskScore } from "@/lib/risk/engine";
import { riskTitle } from "@/lib/risk/text";
import { date, money, num } from "@/lib/format";
import { Badge, ButtonLink, Card, Kpi, PageHeader, Table, Td } from "@/components/ui";
import { TodayCard } from "@/components/collections";
import { loadEmailData } from "@/lib/data/email";
import { loadProblems } from "@/lib/data/ops";
import { lastForecastDay } from "@/lib/data/persisted";
import { canWrite } from "@/lib/finance/types";
import { readiness, weeklyForecastDue } from "@/lib/finance/readiness";
import { RunOnce } from "@/components/background";
import { BasisNote, DataQuality, ProblemCard, SetupCard } from "@/components/setup";
import { FlowChart, ForecastChart } from "@/components/charts";

export default async function Dashboard() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const ctx = makeCtx(ws), mail = await loadEmailData(ws);
  const [problems, lastForecast] = await Promise.all([loadProblems(ws, mail), canWrite(ws) ? lastForecastDay(ws) : null]);
  const ready = readiness(ws, { members: ws.organization.isDemo ? 2 : mail.members.length, addresses: mail.addresses.size });
  const cur = ws.organization.baseCurrency;
  const k = computeKpis(ctx);
  const p = project(ws);
  const lateMinor = certainty(p, ws.asOf).amounts.overdue;
  const risks = detectRisks(ws);
  const score = riskScore(risks);
  const months = monthlyFlows(ctx, 12);
  const ag = aging(ctx, "receivable");
  const m = (v: number | null) => money(v, cur, locale);
  const horizon = (weeks: number) => p.weeks.slice(0, weeks).reduce((s, w) => s + w.net, 0);

  return (
    <>
      <PageHeader title={t.nav.dashboard} intro={`${t.common.asOf} ${date(ws.asOf, locale)} · ${cur}${k.simulatedFx ? ` · ${t.common.simulatedFx}` : ""}${k.unconvertedRecords ? ` · ${k.unconvertedRecords} ${t.common.unconverted}` : ""}`} />

      {weeklyForecastDue(ws, lastForecast) && <RunOnce job="weekly-forecast" />}
      <ProblemCard problems={problems} t={t} />
      <SetupCard r={ready} t={t} />
      {ws.collections && <div className="mb-6"><TodayCard ws={ws} t={t} locale={locale} mail={mail} short /></div>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={t.kpi.cash} value={m(k.cashMinor)} />
        <Kpi label={t.kpi.runway} value={k.burnMonths === 0 ? "—" : k.runwayMonths === null ? "∞" : `${num(k.runwayMonths, locale)} ${t.kpi.months}`} sub={k.burnMonths === 0 ? t.kpi.runwayUnknown : k.runwayMonths === null ? t.kpi.runwayInf : `${t.kpi.netBurn}: ${m(k.netBurnMinor)}`} tone={k.runwayMonths !== null && k.runwayMonths < 6 ? "neg" : undefined} />
        <Kpi label={t.kpi.overdue} value={m(k.overdueArMinor)} sub={`${k.overdueArCount} ${t.kpi.invoicesOverdue}`} tone={k.overdueArMinor > 0 ? "warn" : undefined} />
        <Kpi label={t.kpi.risk} value={`${score}/100`} sub={<Link href="/app/risks" className="underline decoration-line underline-offset-2">{risks.length} · {t.nav.risks}</Link>} tone={score >= 60 ? "neg" : score >= 30 ? "warn" : "pos"} />
        <Kpi label={t.kpi.ar} value={m(k.arOutstandingMinor)} />
        <Kpi label={t.kpi.ap} value={m(k.apOutstandingMinor)} />
        <Kpi label={t.kpi.in30} value={m(k.expectedIn30Minor)} tone="pos" />
        <Kpi label={t.kpi.out30} value={m(k.expectedOut30Minor)} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card title={t.dash.forecast13} className="xl:col-span-2" action={<Link href="/app/twin" className="text-xs text-gold">{t.nav.twin} →</Link>}>
          <BasisNote r={ready} t={t} />
          {ready.forecast.basis === "none" ? <ButtonLink href="/app/imports">{t.nav.imports}</ButtonLink> : (<>
          <ForecastChart cur={cur} locale={locale} labels={{ net: t.dash.net, balance: t.dash.balance }}
            data={p.weeks.map((w) => ({ label: t.common.weekN.replace("{n}", String(w.week)), net: w.net, balance: w.closingBalance }))} />
          <div className="mt-4 grid grid-cols-3 gap-3 text-sm">
            {[[t.dash.w7, 1], [t.dash.w30, 4], [t.dash.w90, 13]].map(([l, n]) => (
              <div key={l as string} className="rounded border border-line px-3 py-2">
                <div className="text-xs text-muted">{t.dash.projectedNet} · {l}</div>
                <div className={`tabular font-semibold ${horizon(n as number) < 0 ? "text-neg" : "text-pos"}`}>{m(horizon(n as number))}</div>
              </div>
            ))}
          </div>
          {lateMinor > 0 && <p className="mt-3 text-sm text-warn">{fill(t.hard.sure.dash, { amount: m(lateMinor) })}</p>}
          </>)}
        </Card>

        <Card title={t.dash.topRisks} action={<Link href="/app/risks" className="text-xs text-gold">{t.common.viewEvidence} →</Link>}>
          <ul className="space-y-3">
            {risks.slice(0, 5).map((r) => (
              <li key={r.id} className="flex items-start gap-2 text-sm">
                <Badge tone={r.severity}>{t.sev[r.severity]}</Badge>
                <span>{riskTitle(r.titleKey, r.titleParams, locale)}</span>
              </li>
            ))}
            {!risks.length && <li className="text-sm text-muted">{t.common.noData}</li>}
          </ul>
        </Card>

        <Card title={t.dash.monthly} className="self-start xl:col-span-2">
          <FlowChart cur={cur} locale={locale} labels={{ inflow: t.dash.inflow, outflow: t.dash.outflow }}
            data={months.map((x) => ({ label: x.month.slice(2), inflow: x.inflowMinor, outflow: x.outflowMinor }))} />
        </Card>

        <div className="space-y-6">
          <DataQuality r={ready} t={t} />
          <Card title={t.dash.aging}>
            {AGING_BUCKETS.map((b) => {
              const total = Object.values(ag).reduce((a, x) => a + x, 0) || 1;
              return (
                <div key={b} className="mb-2 text-sm">
                  <div className="flex justify-between"><span className="text-muted">{t.aging[b]}</span><span className="tabular">{m(ag[b])}</span></div>
                  <div className="mt-1 h-1.5 rounded bg-surface-2"><div className="h-1.5 rounded bg-gold" style={{ width: `${(ag[b] / total) * 100}%` }} /></div>
                </div>
              );
            })}
          </Card>
          <Card title={t.dash.accounts}>
            <Table head={[t.common.name, t.common.amount, cur]}>
              {accountBalances(ctx).map((a) => (
                <tr key={a.accountId}><Td>{a.name}</Td><Td>{money(a.balanceMinor, a.currency, locale)}</Td><Td>{m(a.baseMinor)}</Td></tr>
              ))}
            </Table>
          </Card>
        </div>
      </div>
    </>
  );
}
