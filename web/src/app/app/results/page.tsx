import { AccuracyChart, MonthBars } from "@/components/charts";
import { RunOnce } from "@/components/background";
import { Card, Kpi, PageHeader, Table, Td } from "@/components/ui";
import { lastForecastDay, loadActivity, loadForecastRuns } from "@/lib/data/persisted";
import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { HORIZONS, latestPerWeek, measure, MIN_WEEKS, pairsOf, type Accuracy, type Pair } from "@/lib/finance/accuracy";
import { evaluateMethods, pastTrial } from "@/lib/finance/evaluate";
import { monthlyOutcomes, useWeeks as weeksOfUse, workOutcomes } from "@/lib/finance/outcomes";
import { weeklyForecastDue } from "@/lib/finance/readiness";
import type { Currency, Workspace } from "@/lib/finance/types";
import { date, money, num } from "@/lib/format";
import { fill, type Dict } from "@/lib/i18n/dictionaries";
import { getDict } from "@/lib/i18n/server";

function Errors({ pairs, t, cur, locale }: { pairs: Pair[]; t: Dict; cur: Currency; locale: string }) {
  const l = t.ready.results, all = measure(pairs);
  if (all.mae === null) return <p className="text-sm text-muted">{pairs.length ? fill(l.few, { n: all.weeks, m: MIN_WEEKS }) : l.none}</p>;
  const row = (label: string, a: Accuracy) => (
    <tr key={label}><Td>{label}</Td><Td>{a.weeks}</Td><Td>{a.mae === null ? <span className="text-muted">{l.tooFew}</span> : money(a.mae, cur, locale)}</Td>
      <Td>{a.mae === null ? "—" : a.wape === null ? l.undefinedShare : locale === "tr" ? `%${num(a.wape * 100, locale)}` : `${num(a.wape * 100, locale)}%`}</Td>
      <Td>{a.bias === null ? "—" : `${a.bias > 0 ? "+" : ""}${money(a.bias, cur, locale)}${a.bias ? ` · ${a.bias > 0 ? l.optimistic : l.cautious}` : ""}`}</Td></tr>
  );
  return (
    <>
      <Table head={l.cols}>{[...HORIZONS.map((h) => row(l.horizon[h.key], measure(pairs.filter((p) => p.ahead >= h.from && p.ahead <= h.to)))), row(l.all, all)]}</Table>
      <p className="mt-3 text-xs text-muted">{l.explain}</p>
    </>
  );
}

function Comparison({ pairs, t, cur, locale }: { pairs: Pair[]; t: Dict; cur: Currency; locale: string }) {
  const l = t.ready.results, rows = latestPerWeek(pairs).slice(-26);
  if (rows.length < 2) return null;
  return (
    <div className="mb-4">
      <AccuracyChart cur={cur} locale={locale} labels={{ predicted: l.predicted, actual: l.actual }} data={rows.map((p) => ({ label: date(p.weekStart, locale), predicted: p.predicted, actual: p.actual }))} />
      <details className="mt-2"><summary className="cursor-pointer text-xs text-gold">{l.week} · {l.predicted} · {l.actual}</summary>
        <Table head={[l.week, l.ahead, l.predicted, l.actual, l.error]}>
          {rows.map((p) => <tr key={p.weekStart}><Td>{date(p.weekStart, locale)}</Td><Td>{p.ahead}</Td><Td>{money(p.predicted, cur, locale)}</Td><Td>{money(p.actual, cur, locale)}</Td><Td>{money(p.predicted - p.actual, cur, locale)}</Td></tr>)}
        </Table></details>
    </div>
  );
}

function Methods({ ws, t, locale }: { ws: Workspace; t: Dict; locale: string }) {
  const x = t.hard.evaluate, e = evaluateMethods(ws), cur = ws.organization.baseCurrency, share = (a: Accuracy) => (a.wape === null ? "—" : locale === "tr" ? `%${num(a.wape * 100, locale)}` : `${num(a.wape * 100, locale)}%`);
  if (!e.enough) return <p className="text-sm text-muted">{fill(x.few, { n: e.weeks, m: MIN_WEEKS })}</p>;
  return (
    <>
      <Table head={[x.method, x.weeks, x.error, x.share, t.ready.results.horizon.near, t.ready.results.horizon.middle, t.ready.results.horizon.far, x.bias, x.short, x.byData]}>
        {e.results.map((r) => (
          <tr key={r.method}><Td className="font-medium">{x.names[r.method]}</Td><Td>{r.all.weeks}</Td><Td>{money(r.all.mae, cur, locale)}</Td><Td>{share(r.all)}</Td><Td>{share(r.near)}</Td><Td>{share(r.middle)}</Td><Td>{share(r.far)}</Td><Td>{money(r.all.bias, cur, locale)}</Td>
            <Td>{!ws.accounts.length ? x.noBalance : r.shortfall.happened ? fill(x.shortText, { a: r.shortfall.foreseen, n: r.shortfall.happened, f: r.shortfall.falseAlarms }) : fill(x.noShort, { f: r.shortfall.falseAlarms })}</Td>
            <Td>{(["fuller", "thinner"] as const).filter((k) => r.byData[k].pairs).map((k) => `${x.data[k]}: ${share(r.byData[k])}`).join(" · ")}</Td></tr>
        ))}
      </Table>
      <p className="mt-3 text-sm">{e.verdict.promote ? x.propose : `${x.keep} ${e.verdict.why.map((w) => x.why[w]).join(" ")}`}</p>
    </>
  );
}

export default async function ResultsPage({ searchParams }: { searchParams: Promise<{ compare?: string }> }) {
  const [{ t, locale }, ws, sp] = await Promise.all([getDict(), getWorkspace(), searchParams]);
  const l = t.ready.results, cur = ws.organization.baseCurrency, demo = ws.organization.isDemo;
  const [runs, activity, last] = await Promise.all([loadForecastRuns(ws), loadActivity(ws), lastForecastDay(ws)]);
  const saved = pairsOf(ws, runs), methods = [...new Set(runs.map((r) => r.method))], trial = pairsOf(ws, pastTrial(ws));
  const months = monthlyOutcomes(ws), work = workOutcomes(ws);
  const weeks = demo ? [] : weeksOfUse(ws, { uploads: activity.uploads, opened: [...activity.opened, ws.asOf] }); // this page is open now
  const yes = (v: boolean) => <span className={v ? "text-pos" : "text-muted"}>{v ? l.yes : l.no}</span>;
  return (
    <>
      <PageHeader title={l.title} intro={l.intro} />
      {!demo && <RunOnce job="results-opened" />}
      {weeklyForecastDue(ws, last) && <RunOnce job="weekly-forecast" />}
      {demo && <p className="mb-4 text-sm text-muted">{l.demo}</p>}

      <Card title={l.fcTitle}>
        <p className="mb-3 text-sm text-muted">{l.fcIntro}</p>
        {!methods.length && <p className="text-sm text-muted">{l.none}</p>}
        {methods.map((m) => {
          const pairs = saved.filter((p) => p.method === m);
          return (
            <section key={m} className="mb-6">
              <h3 className="mb-2 text-xs text-muted">{l.method}: <span className="font-mono">{m}</span> · {fill(l.savedCount, { n: runs.filter((r) => r.method === m).length })}</h3>
              <Comparison pairs={pairs} t={t} cur={cur} locale={locale} />
              <Errors pairs={pairs} t={t} cur={cur} locale={locale} />
            </section>
          );
        })}
        {!demo && <p className="mt-3 text-xs text-muted">{l.autoNote}</p>}
      </Card>

      <Card title={l.trialTitle} className="mt-6">
        <p className="mb-3 text-sm text-muted">{l.trialIntro}</p>
        {trial.length ? <><Comparison pairs={trial} t={t} cur={cur} locale={locale} /><Errors pairs={trial} t={t} cur={cur} locale={locale} /></> : <p className="text-sm text-muted">{l.trialNone}</p>}
      </Card>

      {trial.length > 0 && (
        <Card title={t.hard.evaluate.title} className="mt-6">
          <p className="mb-3 text-sm text-muted">{t.hard.evaluate.intro}</p>
          {sp.compare ? <Methods ws={ws} t={t} locale={locale} /> : <Link href="/app/results?compare=1" scroll={false} className="text-sm text-gold underline">{t.hard.evaluate.run}</Link>}
        </Card>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 ">
        <Card title={l.collTitle}>
          <p className="mb-3 text-xs text-muted">{l.collIntro}</p>
          {!months.length ? <p className="text-sm text-muted">{l.noMonths}</p> : (<>
            <h3 className="mb-1 text-xs text-muted">{l.overdueChart}</h3>
            <MonthBars cur={cur} locale={locale} name={l.overdue} data={months.map((m) => ({ label: m.month, value: m.overdueMinor }))} />
            <Table head={[l.month, l.overdue, l.late, l.dso, l.paid]}>
              {months.map((m) => <tr key={m.month}><Td>{m.month}</Td><Td>{money(m.overdueMinor, cur, locale)}</Td><Td>{m.avgDelayDays === null ? l.tooFew : num(m.avgDelayDays, locale)}</Td><Td>{m.dsoDays ?? "—"}</Td><Td>{m.settled}</Td></tr>)}
            </Table>
          </>)}
        </Card>
        <div className="space-y-6">
          <Card title={l.workTitle}>
            <div className="space-y-3">
              <Kpi label={l.kept} value={work.promises.finished ? fill(l.ofN, { a: work.promises.kept, n: work.promises.finished }) : "—"} sub={work.promises.finished ? undefined : l.noneYet} />
              <Kpi label={l.tasks} value={work.tasks.due ? fill(l.ofN, { a: work.tasks.done, n: work.tasks.due }) : "—"} sub={work.tasks.due ? fill(l.inTime, { n: work.tasks.inTime }) : l.noneYet} />
            </div>
          </Card>
          {weeks.length > 0 && (
            <Card title={l.useTitle}>
              <p className="mb-2 text-xs text-muted">{l.useIntro}</p>
              <Table head={[l.week, l.uploaded, l.decided, l.opened, l.complete]}>
                {weeks.map((w) => <tr key={w.weekStart}><Td>{date(w.weekStart, locale)}</Td><Td>{yes(w.uploaded)}</Td><Td>{yes(w.decided)}</Td><Td>{yes(w.opened)}</Td><Td>{yes(w.complete)}</Td></tr>)}
              </Table>
            </Card>
          )}
        </div>
      </div>
      <p className="mt-6 text-sm text-muted">{l.notMeasured}</p>
    </>
  );
}
