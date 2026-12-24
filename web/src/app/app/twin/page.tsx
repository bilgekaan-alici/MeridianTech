import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { fill } from "@/lib/i18n/dictionaries";
import { project, PRESETS } from "@/lib/finance/twin";
import { date, money, num } from "@/lib/format";
import { ButtonLink, Card, PageHeader, Table, Td } from "@/components/ui";
import { ScenarioLines } from "@/components/charts";
import { SnapshotForm } from "@/components/intel-forms";
import { certainty, KINDS } from "@/lib/finance/certainty";
import { compareForecasts } from "@/lib/finance/expectations";
import { scoreForecast } from "@/lib/finance/scorecard";
import { loadExpectations, loadForecastSnapshots } from "@/lib/data/persisted";
import { makeCtx, signed, toBase } from "@/lib/finance/engine";
import { addDays } from "@/lib/finance/dates";
import { canWrite } from "@/lib/finance/types";
import { readiness } from "@/lib/finance/readiness";
import { BasisNote } from "@/components/setup";
import { FORECAST_METHOD } from "@/lib/finance/provenance";

/** A whole number from the address bar, kept inside its range. */
const whole = (v: string | undefined, fallback: number, max: number) => (v && /^\d{1,3}$/.test(v) ? Math.min(max, Number(v)) : fallback);

export default async function TwinPage({ searchParams }: { searchParams: Promise<{ delay?: string; paid?: string }> }) {
  const [{ t, locale }, ws, sp] = await Promise.all([getDict(), getWorkspace(), searchParams]);
  const l = t.loop.fc, user = { delayDays: whole(sp.delay, 14, 90), partialPct: whole(sp.paid, 50, 100) };
  const compared = ws.collections ? compareForecasts(ws, user) : [], expected = compared.find((c) => c.key === "promises")?.projection.expectations ?? [];
  const cur = ws.organization.baseCurrency;
  const m = (v: number) => money(v, cur, locale);
  const wk = (n: number) => t.common.weekN.replace("{n}", String(n));
  const runs = (["baseline", "optimistic", "pessimistic"] as const).map((k) => ({ k, p: project(ws, PRESETS[k]) }));
  const base = runs[0].p;
  const colors = { baseline: "var(--chart-1)", optimistic: "var(--pos)", pessimistic: "var(--neg)" };
  const snapshots = await loadForecastSnapshots(ws);
  const scores = await Promise.all(snapshots.slice(0, 3).map(async (s) => scoreForecast(ws, s.asOf, await loadExpectations(ws, s.id))));
  const ctx = makeCtx(ws);
  // Actual weekly net from bank transactions, converted with dated rates; lines without a rate are counted as missing.
  const actualNet = (start: string) => {
    const end = addDays(start, 6);
    let sum = 0, missing = 0;
    for (const tx of ws.transactions) {
      if (tx.bookedOn < start || tx.bookedOn > end) continue;
      const v = toBase(ctx, signed(tx), tx.currency, tx.bookedOn, tx.id);
      if (v === null) missing++; else sum += v;
    }
    return { sum, missing, complete: end < ws.asOf };
  };

  const x = t.hard.sure, sure = certainty(base, ws.asOf), with5 = compared.find((c) => c.key === "promises"), sure5 = with5 ? certainty(with5.projection, ws.asOf) : null;
  const pct = (v: number) => (locale === "tr" ? `%${Math.round(v * 100)}` : `${Math.round(v * 100)}%`);

  return (
    <>
      <PageHeader title={t.twin.title} intro={t.twin.intro} actions={<ButtonLink href="/app/scenarios">{t.nav.scenarios} →</ButtonLink>} />
      <BasisNote r={readiness(ws, { members: 0, addresses: 0 })} t={t} />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {runs.map(({ k, p }) => (
          <Card key={k} title={t.twin[k]}>
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-muted">{t.twin.ending}</dt><dd className="tabular font-semibold">{m(p.endingBalance)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">{t.twin.minBalance}</dt><dd className="tabular">{m(p.minBalance)} · {wk(p.minBalanceWeek)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">{t.twin.firstNegative}</dt><dd className={p.firstNegativeWeek ? "text-neg" : ""}>{p.firstNegativeWeek ? wk(p.firstNegativeWeek) : t.twin.never}</dd></div>
            </dl>
            <p className="mt-3 border-t border-line pt-2 text-xs text-muted">
              {t.common.assumptions}: {fill(t.twin.assumeLine, { rev: PRESETS[k].revenueChangePct, opex: PRESETS[k].expenseChangePct, ar: PRESETS[k].customerDelayDays })}
            </p>
          </Card>
        ))}
      </div>

      <Card title={t.dash.balance} className="mt-6">
        <ScenarioLines cur={cur} locale={locale} series={runs.map(({ k, p }) => ({ name: t.twin[k], color: colors[k], points: [p.openingBalance, ...p.weeks.map((w) => w.closingBalance)] }))} />
      </Card>

      <Card title={x.title} className="mt-6">
        <p className="mb-3 text-sm text-muted">{x.intro}</p>
        <Table head={[x.kind, x.main, ...(sure5 ? [x.promises] : [])]}>
          {KINDS.map((k) => (
            <tr key={k}><Td className="min-w-44 whitespace-normal"><span className="font-medium">{x.kinds[k]}</span><span className="block text-xs text-muted">{x.help[k]}</span></Td><Td className={k === "overdue" && sure.amounts[k] ? "text-warn" : ""}>{m(sure.amounts[k])}</Td>{sure5 && <Td>{m(sure5.amounts[k])}</Td>}</tr>
          ))}
        </Table>
        {sure.weakShare !== null && <p className="mt-3 text-sm">{fill(x.weak, { pct: pct(sure.weakShare) })}{sure.later ? ` ${fill(x.later, { amount: m(sure.later) })}` : ""}</p>}
      </Card>

      <Card title={`${t.twin.components} — ${t.twin.baseline}`} className="mt-6">
        <Table head={[t.common.week, t.twin.scheduledAR, t.twin.runRate, t.twin.recurring, t.twin.other, t.twin.scheduledAP, t.dash.net, t.dash.balance]}>
          {base.weeks.map((w) => (
            <tr key={w.week}>
              <Td>W{w.week} · {date(w.weekStart, locale)}</Td>
              <Td>{m(w.scheduledAR)}</Td>
              <Td>{m(w.runRateIn)}</Td>
              <Td>{m(w.recurringIn - w.recurringOut)}</Td>
              <Td>{m(w.otherIn - w.otherOut)}</Td>
              <Td>{m(-w.scheduledAP)}</Td>
              <Td className={w.net < 0 ? "text-neg" : "text-pos"}>{m(w.net)}</Td>
              <Td className="font-medium">{m(w.closingBalance)}</Td>
            </tr>
          ))}
        </Table>
        <p className="mt-3 text-xs text-muted">{t.common.method}: {t.twin.methodText} ({FORECAST_METHOD}). {t.common.evidence}: {base.evidence.length}.</p>
      </Card>

      {ws.collections && (
        <Card title={l.title} className="mt-6">
          <p className="mb-3 text-sm text-muted">{l.intro}</p>
          <form method="get" className="mb-4 flex flex-wrap items-end gap-3 text-sm">
            <label><span className="block text-xs text-muted">{l.delay}</span><input name="delay" type="number" min={0} max={90} defaultValue={user.delayDays} className="tabular mt-1 w-24 rounded border border-line bg-surface px-2 py-1" /></label>
            <label><span className="block text-xs text-muted">{l.paid}</span><input name="paid" type="number" min={0} max={100} defaultValue={user.partialPct} className="tabular mt-1 w-24 rounded border border-line bg-surface px-2 py-1" /></label>
            <button className="rounded bg-gold px-3 py-1.5 text-xs font-medium text-navy">{l.apply}</button>
          </form>
          <Table head={[l.view, l.expected, l.uncertain, l.low, l.end]}>
            {compared.map((c) => (
              <tr key={c.key}><Td className="font-medium">{fill(l[c.key], { n: user.delayDays, p: user.partialPct })}</Td><Td>{m(c.expectedMinor)}</Td><Td>{m(c.uncertainMinor)}</Td>
                <Td className={c.projection.minBalance < 0 ? "text-neg" : ""}>{m(c.projection.minBalance)} · {wk(c.projection.minBalanceWeek)}</Td><Td className="font-medium">{m(c.projection.endingBalance)}</Td></tr>
            ))}
          </Table>
          <p className="mt-3 text-xs text-muted">{l.note}</p>
          <h3 className="mb-1 mt-6 text-sm font-semibold">{l.calendar}</h3>
          <p className="mb-2 text-xs text-muted">{l.calendarNote}</p>
          {[expected.filter((e) => e.expectedOn).sort((a, b) => a.expectedOn!.localeCompare(b.expectedOn!)), expected.filter((e) => !e.expectedOn)].map((rows, i) => (
            <div key={i} className="mb-4">
              {i === 1 && <h3 className="mb-1 text-sm font-semibold">{l.uncertainTitle}</h3>}
              {!rows.length ? <p className="text-sm text-muted">{l.none}</p> : (
                <Table head={[t.loop.profile.expected, t.common.customer, "#", t.common.amount, l.method, t.common.confidence]}>
                  {rows.slice(0, 50).map((e, j) => <tr key={j}><Td>{e.expectedOn ? date(e.expectedOn, locale) : "—"}</Td><Td><Link href={`/app/customers/${encodeURIComponent(e.customerId)}`} className="underline decoration-line underline-offset-2">{ws.customers.find((c) => c.id === e.customerId)?.name ?? "?"}</Link></Td><Td className="font-mono text-xs">{e.number}</Td><Td>{money(e.amountMinor, e.currency, locale)}</Td>
                    <Td>{t.loop.basis[e.basis]}{e.why ? ` (${t.loop.why[e.why]})` : ""}</Td><Td>{fill(t.loop.supportOf, { s: t.loop.support[e.support], n: e.history })}</Td></tr>)}
                </Table>
              )}
              {rows.length > 50 && <p className="text-xs text-muted">+{rows.length - 50}</p>}
            </div>
          ))}
        </Card>
      )}

      <Card title={t.intel.snapshots} className="mt-6" action={canWrite(ws) ? <SnapshotForm t={t} methods={!!ws.collections} /> : undefined}>
        <p className="mb-3 text-xs text-muted">{ws.organization.isDemo ? t.intel.demoNoPersist : t.intel.snapshotHelp}</p>
        {!snapshots.length ? <p className="text-sm text-muted">{t.intel.noSnapshots}</p> : snapshots.slice(0, 3).map((s, si) => {
          const rows = s.weeks.map((w) => ({ w, a: actualNet(w.periodStart) }));
          const done = rows.filter((r) => r.a.complete && r.a.missing === 0);
          const mae = done.length ? Math.round(done.reduce((x, r) => x + Math.abs(r.a.sum - r.w.predictedNetMinor), 0) / done.length) : null;
          return (
            <div key={s.id} className="mb-6 last:mb-0">
              <div className="mb-2 text-sm font-medium">{s.label === "auto" ? t.ready.results.auto : s.label || t.twin.baseline} · {date(s.asOf, locale)}
                <span className="ml-2 text-xs font-normal text-muted">{done.length}/{rows.length} {t.common.week.toLowerCase()}{mae !== null ? ` · MAE ${m(mae)}` : ""}</span>
                {typeof s.inputs.transactions === "number" && (
                  <div className="text-[11px] font-normal text-muted">{fill(t.intel.inputsLine, {
                    tx: Number(s.inputs.transactions), lastTx: s.inputs.latestTransaction ? date(String(s.inputs.latestTransaction), locale) : "—",
                    inv: Number(s.inputs.invoices ?? 0), fx: Number(s.inputs.fxRates ?? 0), ev: s.evidenceCount,
                  })}</div>
                )}
              </div>
              <Table head={[t.common.week, t.intel.predicted, t.intel.actual, t.intel.variance]}>
                {rows.map(({ w, a }, i) => (
                  <tr key={w.periodStart}>
                    <Td>W{i + 1} · {date(w.periodStart, locale)}</Td>
                    <Td>{m(w.predictedNetMinor)}</Td>
                    <Td>{a.complete ? m(a.sum) + (a.missing ? ` (+${a.missing} ?)` : "") : <span className="text-muted">{t.intel.pending}</span>}</Td>
                    <Td className={a.complete ? (a.sum - w.predictedNetMinor < 0 ? "text-neg" : "text-pos") : ""}>{a.complete ? m(a.sum - w.predictedNetMinor) : "—"}</Td>
                  </tr>
                ))}
              </Table>
              {scores[si].rows.length > 0 && (
                <details className="mt-3"><summary className="cursor-pointer text-sm">{l.score}: <span className="text-muted">{scores[si].judged ? fill(l.scoreLine, { ok: scores[si].onTime, n: scores[si].judged, d: num(scores[si].avgDaysOff ?? 0, locale) }) : l.scoreNone}</span></summary>
                  <div className="mt-2"><Table head={["#", t.common.amount, t.loop.profile.expected, l.method, t.common.status, l.diff]}>
                    {scores[si].rows.slice(0, 50).map((r, i) => <tr key={i}><Td className="font-mono text-xs">{r.number}</Td><Td>{money(r.amountMinor, r.currency, locale)}</Td><Td>{r.expectedOn ? date(r.expectedOn, locale) : "—"}</Td><Td>{t.loop.basis[r.basis]}</Td><Td>{l.result[r.result]}</Td><Td>{r.daysOff === null ? "—" : r.daysOff > 0 ? `+${r.daysOff}` : r.daysOff}</Td></tr>)}
                  </Table></div></details>
              )}
            </div>
          );
        })}
      </Card>
    </>
  );
}
