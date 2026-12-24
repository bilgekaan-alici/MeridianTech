import type { ReactNode } from "react";
import { Badge } from "@/components/ui";
import { categoryName } from "@/lib/categories";
import { AGING_BUCKETS, makeCtx } from "@/lib/finance/engine";
import { ENOUGH_FORECAST_WEEKS } from "@/lib/finance/readiness";
import type { Projection } from "@/lib/finance/twin";
import { reasonText } from "@/lib/collections/text";
import { date, dateTime, money, moneyExact, month, num, pct, phrase } from "@/lib/format";
import { dictionaries, type Locale } from "@/lib/i18n/dictionaries";
import { balanceHistory, dueWithin, invoiced, largestMovements, spending, topCustomers, trend, type InvoiceLine, type ReportData } from "@/lib/reports/data";
import { assumptions, coverageNotes, findings, type Tone } from "@/lib/reports/findings";
import { counted, periodLabel } from "@/lib/reports/labels";
import type { ReportKind } from "@/lib/reports/period";
import { reportText } from "@/lib/reports/text";
import { riskText } from "@/lib/risk/text";
import { ReportChart } from "./chart";
import { Bars, Empty, Figures, Grid, Section, Sub, type Figure, type TableRow } from "./sheet";

export interface RegisterInfo {
  statusOf: (ruleKey: string, titleParams: Record<string, string | number>) => string | null;
  lastScan: { createdAt: string; riskCount: number; score: number } | null;
}
interface Props { kind: ReportKind; d: ReportData; locale: Locale; generatedAt: string; register: RegisterInfo | null }

const ICON: Record<Tone, ReactNode> = {
  good: <path d="M2 7.5 5.5 11 12 3.5" stroke="var(--pos)" />,
  bad: <path d="M3 3l8 8M11 3l-8 8" stroke="var(--neg)" />,
  warn: <path d="M7 2v6M7 11v.5" stroke="var(--warn)" />,
  info: <path d="M2.5 7h9" stroke="var(--muted)" />,
};

const shortDay = (d: string, locale: string) => new Intl.DateTimeFormat(locale === "tr" ? "tr-TR" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const signedMoney = (v: number, m: (v: number) => string) => (v > 0 ? `+${m(v)}` : m(v));

export function Report({ kind, d, locale, generatedAt, register }: Props) {
  const t = reportText[locale], app = dictionaries[locale];
  const cur = d.ws.organization.baseCurrency;
  const m = (v: number | null) => money(v, cur, locale);
  const x = (v: number | null) => moneyExact(v, cur, locale);
  const say = (template: string, params: Record<string, string | number | null>) => phrase(template, params, cur, locale);
  const { period, previous, statement: st, previousStatement: pst, kpis: k } = d;
  const grain = period.grain;

  // ---------------------------------------------------------------- figures
  /** goodWhen: which direction of change is favourable. */
  const delta = (now: number | null, before: number | null | undefined, goodWhen: "up" | "down" | null = "up", show: (v: number) => string = m): Figure["delta"] => {
    if (now === null || before === null || before === undefined) return null;
    const v = now - before;
    if (!v) return { text: `${t.noChange} (${t.vs[grain]})`, tone: "flat" };
    return { text: `${v > 0 ? "▲" : "▼"} ${show(Math.abs(v))} (${t.vs[grain]})`, tone: goodWhen === null ? "flat" : (v > 0) === (goodWhen === "up") ? "good" : "bad" };
  };
  const hasAr = d.coverage.receivables > 0, hasAp = d.coverage.payables > 0;
  const moved = d.coverage.txTotal > 0;
  const fig = {
    cash: { label: t.k.cash, value: m(st.closingMinor), delta: delta(st.closingMinor, pst?.closingMinor) },
    net: { label: t.k.net, value: moved ? m(st.netMinor) : "—", delta: moved ? delta(st.netMinor, pst?.netMinor) : null },
    inflow: { label: t.k.inflow, value: moved ? m(st.inflowMinor) : "—", delta: moved ? delta(st.inflowMinor, pst?.inflowMinor) : null },
    outflow: { label: t.k.outflow, value: moved ? m(st.outflowMinor) : "—", delta: moved ? delta(st.outflowMinor, pst?.outflowMinor, "down") : null },
    overdue: { label: t.k.overdue, value: hasAr ? m(d.ar.overdueMinor) : "—", delta: hasAr ? delta(d.ar.overdueMinor, d.previousAr?.overdueMinor, "down") : null },
    runway: !d.hasCash || !k.burnMonths ? { label: t.k.runway, value: t.unknown }
      : k.runwayMonths === null ? { label: t.k.runway, value: t.notBurning }
      : { label: t.k.runway, value: counted(t.months, k.runwayMonths, locale), sub: `${app.kpi.netBurn}: ${m(k.netBurnMinor)}` },
    lowest: { label: t.k.lowest, value: moved ? m(d.baseline?.minBalance ?? null) : "—" },
    end13: { label: t.k.end13, value: moved ? m(d.baseline?.endingBalance ?? null) : "—" },
    ar: { label: t.k.ar, value: hasAr ? m(d.ar.totalMinor) : "—", delta: hasAr ? delta(d.ar.totalMinor, d.previousAr?.totalMinor, null) : null },
    ap: { label: t.k.ap, value: hasAp ? m(k.apOutstandingMinor) : "—" },
    score: { label: t.k.score, value: t.points.replace("{n}", String(d.score)), delta: delta(d.score, d.previousScore, "down", (v) => num(v, locale)) },
  } satisfies Record<string, Figure>;

  // ---------------------------------------------------------------- shared sections
  const findingList = () => (
    <Section title={t.s.findings} keep>
      <ul className="rep-findings">
        {findings(kind, d, locale).map((f) => (
          <li key={f.key}>
            <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{ICON[f.tone]}</svg>
            <span>{say(t.f[f.key], f.params)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );

  const trendSection = (by: "week" | "month", n: number, table = false) => {
    const b = trend(d.ws, by, n, period.end);
    const name = by === "week" ? t.s.trendWeek : t.s.trendMonth;
    const full = (s: string, e: string) => (by === "month" ? month(s, locale) : `${date(s, locale)} – ${date(e, locale)}`);
    return (
      <Section title={name}>
        {!b.length ? <Empty>{t.empty.noTx}</Empty> : <>
          <ReportChart type="columns" currency={cur} locale={locale} label={name} dataLabel={t.chartData}
            labels={b.map((w) => (by === "month" ? month(w.start, locale, "short") : shortDay(w.start, locale)))} titles={b.map((w) => full(w.start, w.end))}
            series={[{ name: t.th.inflow, values: b.map((w) => w.inflowMinor) }, { name: t.th.outflow, values: b.map((w) => w.outflowMinor) }]} />
          {table && (
            <Grid dense columns={[{ label: by === "month" ? t.th.month : t.th.week }, { label: t.th.inflow, num: true }, { label: t.th.outflow, num: true }, { label: t.th.net, num: true }]}
              rows={b.map((w) => ({ key: w.start, cells: [full(w.start, w.end), m(w.inflowMinor), m(w.outflowMinor), m(w.inflowMinor - w.outflowMinor)] }))} />
          )}
        </>}
      </Section>
    );
  };

  const weak = d.historyWeeks < ENOUGH_FORECAST_WEEKS ? <p className="rep-note font-semibold">{t.shortHistory.replace("{n}", String(d.historyWeeks))}</p> : null;
  const forecastSection = (title: string, table = false) => (
    <Section title={title}>
      {!d.baseline || !d.pessimistic || !moved ? <Empty>{d.hasCash ? t.empty.noTx : t.empty.cash}</Empty> : <>
        <p className="rep-note">{say(t.forecastFrom, { endDate: period.end })}</p>
        {weak}
        <ReportChart type="line" currency={cur} locale={locale} label={title} dataLabel={t.chartData}
          labels={d.baseline.weeks.map((w) => shortDay(w.weekStart, locale))} titles={d.baseline.weeks.map((w) => `${t.th.week}: ${date(w.weekStart, locale)}`)}
          series={[{ name: t.scenarios.baseline, values: d.baseline.weeks.map((w) => w.closingBalance) }, { name: t.scenarios.pessimistic, values: d.pessimistic.weeks.map((w) => w.closingBalance) }]} />
        {table && (
          <Grid dense columns={[{ label: t.th.week }, { label: t.th.inflow, num: true }, { label: t.th.outflow, num: true }, { label: t.th.net, num: true }, { label: t.th.closing, num: true }]}
            rows={d.baseline.weeks.map((w) => ({ key: w.weekStart, cells: [date(w.weekStart, locale), m(w.inflow), m(w.outflow), m(w.net), m(w.closingBalance)] }))} />
        )}
      </>}
    </Section>
  );

  const riskSection = (limit: number, full = false) => (
    <Section title={t.s.risks}>
      {!d.risks.length && <Empty>{t.empty.risks}</Empty>}
      <div>
        {d.risks.slice(0, limit).map((r) => {
          const text = riskText(r, cur, locale);
          const status = register?.statusOf(r.ruleKey, r.titleParams);
          const labels = [...new Set(r.evidence.map((e) => e.label))];
          return (
            <article key={r.id} className="rep-risk">
              <h3><Badge tone={r.severity}>{app.sev[r.severity]}</Badge> {text.title}</h3>
              <dl>
                <dt>{t.explanation}</dt><dd>{text.explanation}</dd>
                <dt>{t.mitigation}</dt><dd>{text.mitigation}</dd>
                {r.impactMinor !== null && <><dt>{t.impactLabel}</dt><dd>{m(Math.abs(r.impactMinor))}</dd></>}
                {full && <>
                  <dt>{t.confidence}</dt><dd>{r.confidence === null ? t.notEstimated : `${pct(r.confidence, locale)} (${text.confidenceBasis})`}</dd>
                  <dt>{t.evidence}</dt><dd>{labels.slice(0, 8).join(", ") || "—"}{labels.length > 8 ? ` (+${labels.length - 8})` : ""}</dd>
                  {register && <><dt>{t.register}</dt><dd>{status ? app.intel.statuses[status as keyof typeof app.intel.statuses] : t.notRecorded}</dd></>}
                </>}
              </dl>
            </article>
          );
        })}
      </div>
      {d.risks.length > limit && <p className="mt-2 text-xs text-muted">{say(t.moreRisks, { n: d.risks.length - limit })}</p>}
    </Section>
  );

  const collectionSection = (limit: number) => (
    <Section title={t.s.collections}>
      {!hasAr ? <Empty>{t.empty.ar}</Empty> : !d.collections.length ? <Empty>{t.empty.collections}</Empty> : (
        <Grid columns={[{ label: t.th.customer, wrap: true }, { label: t.th.priority }, { label: t.th.overdue, num: true }, { label: t.th.days, num: true }, { label: t.th.why, wrap: true }, { label: t.th.action, wrap: true }]}
          rows={d.collections.slice(0, limit).map((c) => ({
            key: c.customerId,
            cells: [c.customer, app.coll.priority[c.priority], c.overdueBaseMinor ? m(c.overdueBaseMinor) : "—", c.maxOverdueDays ? num(c.maxOverdueDays, locale) : "—", c.reasons.filter((r) => r.points > 0).map((r) => `${reasonText(r, locale)}.`).join(" "), app.coll.actions[c.action]],
          }))} />
      )}
    </Section>
  );

  const invoiceGrid = (xs: InvoiceLine[], limit: number, late: boolean) => {
    const rest = xs.slice(limit);
    const foreign = xs.some((i) => i.currency !== cur);
    return <>
      <Grid dense columns={[{ label: t.th.invoice, wrap: true }, { label: t.th.party, wrap: true }, { label: t.th.due }, ...(late ? [{ label: t.th.days, num: true }] : []), { label: t.th.amount, num: true }, ...(foreign ? [{ label: t.th.inBase.replace("{cur}", cur), num: true }] : [])]}
        rows={xs.slice(0, limit).map((i) => ({ key: i.id, cells: [i.number, i.party, date(i.dueDate, locale), ...(late ? [num(i.daysOverdue, locale)] : []), moneyExact(i.outstandingMinor, i.currency, locale), ...(foreign ? [x(i.baseMinor)] : [])] }))} />
      {rest.length > 0 && <p className="mt-2 text-xs text-muted">{say(t.more, { n: rest.length, restMinor: rest.reduce((s, i) => s + (i.baseMinor ?? 0), 0) })}</p>}
    </>;
  };

  // ---------------------------------------------------------------- the six reports
  const body: Record<ReportKind, () => ReactNode> = {
    weekly: () => {
      const moves = largestMovements(d.ws, period.start, period.end, 8);
      const foreign = moves.some((v) => v.currency !== cur);
      const dueIn = dueWithin(d.ws, "receivable", period.end, 7), dueOut = dueWithin(d.ws, "payable", period.end, 7);
      const sign = (v: (typeof moves)[number], a: number) => (v.direction === "inflow" ? a : -a);
      return <>
        <Figures items={[fig.cash, fig.net, fig.overdue, fig.inflow, fig.outflow, fig.lowest]} />
        {findingList()}
        {trendSection("week", 8)}
        {forecastSection(t.s.forecast, true)}
        <Section title={t.s.movements}>
          {!moves.length ? <Empty>{t.empty.tx}</Empty> : (
            <Grid dense columns={[{ label: t.th.date }, { label: t.th.counterparty, wrap: true }, { label: t.th.category, wrap: true }, { label: t.th.amount, num: true }, ...(foreign ? [{ label: t.th.inBase.replace("{cur}", cur), num: true }] : [])]}
              rows={moves.map((v) => ({ key: v.id, cells: [date(v.date, locale), v.label, categoryName(v.category, locale), moneyExact(sign(v, v.amountMinor), v.currency, locale), ...(foreign ? [x(v.baseMinor === null ? null : sign(v, v.baseMinor))] : [])] }))} />
          )}
        </Section>
        <Section title={t.s.next7}>
          {!dueIn.length && !dueOut.length ? <Empty>{d.hasInvoices ? t.empty.due : t.empty.ar}</Empty> : <>
            {dueIn.length > 0 && <><Sub>{t.s.dueIn}</Sub>{invoiceGrid(dueIn, 8, false)}</>}
            {dueOut.length > 0 && <><Sub>{t.s.dueOut}</Sub>{invoiceGrid(dueOut, 8, false)}</>}
          </>}
        </Section>
        {collectionSection(5)}
        {riskSection(3)}
      </>;
    },

    monthly: () => {
      const spend = spending(st), before = new Map((pst ? spending(pst) : []).map((s) => [s.category, s.amountMinor]));
      const total = spend.reduce((s, v) => s + v.amountMinor, 0), totalBefore = [...before.values()].reduce((a, b) => a + b, 0);
      const cats = [...spend, ...[...before.keys()].filter((c) => !spend.some((s) => s.category === c)).map((category) => ({ category, amountMinor: 0 }))];
      const customers = topCustomers(d.ws, period.start, period.end);
      const collected = customers.reduce((s, c) => s + c.amountMinor, 0);
      const ctx = makeCtx(d.ws);
      const bill = invoiced(ctx, "receivable", period.start, period.end), bills = invoiced(ctx, "payable", period.start, period.end);
      return <>
        <Figures items={[fig.inflow, fig.outflow, fig.net, fig.cash, fig.runway, fig.overdue,
          { label: t.k.billed, value: hasAr ? m(bill.totalMinor) : "—" }, { label: t.k.bills, value: hasAp ? m(bills.totalMinor) : "—" }, fig.end13]} />
        {findingList()}
        {trendSection("month", 6, true)}
        <Section title={t.s.spending}>
          {!cats.length ? <Empty>{t.empty.spending}</Empty> : (
            <Grid columns={[{ label: t.th.category, wrap: true }, { label: t.th.current, num: true }, { label: t.th.share, num: true }, { label: t.th.previous, num: true }, { label: t.th.change, num: true }]}
              rows={[
                ...cats.map((s): TableRow => ({ key: s.category, cells: [categoryName(s.category, locale), m(s.amountMinor), total ? pct(s.amountMinor / total, locale) : "—", pst ? m(before.get(s.category) ?? 0) : "—", pst ? signedMoney(s.amountMinor - (before.get(s.category) ?? 0), m) : "—"] })),
                { key: "total", kind: "total", cells: [t.th.total, m(total), total ? pct(1, locale) : "—", pst ? m(totalBefore) : "—", pst ? signedMoney(total - totalBefore, m) : "—"] },
              ]} />
          )}
        </Section>
        <Section title={t.s.customers} keep>
          {!customers.length ? <Empty>{t.empty.customers}</Empty> : <Bars items={customers.slice(0, 8).map((c) => ({ key: c.name, label: c.name, value: c.amountMinor, text: m(c.amountMinor), sub: pct(c.amountMinor / collected, locale) }))} />}
        </Section>
        <Section title={t.s.position} keep>
          {!d.hasInvoices ? <Empty>{t.empty.ar}</Empty> : <Figures items={[fig.ar, fig.ap, fig.overdue]} />}
        </Section>
        {riskSection(5)}
      </>;
    },

    "cash-flow": () => {
      const op = (s: typeof st) => s.sections.find((c) => c.cls === "operating")?.netMinor ?? 0;
      const row = (key: string, label: string, now: number | null, before: number | null | undefined, rowKind?: TableRow["kind"]): TableRow => ({ key, kind: rowKind, cells: [label, x(now), pst ? x(before ?? null) : "—"] });
      const rows: TableRow[] = [row("open", t.st.opening, st.openingMinor, pst?.openingMinor, "sub")];
      for (const cls of new Set([...st.sections, ...(pst?.sections ?? [])].map((s) => s.cls))) {
        const now = st.sections.find((s) => s.cls === cls), was = pst?.sections.find((s) => s.cls === cls);
        rows.push({ key: cls, kind: "group", cells: [t.cls[cls], "", ""] });
        for (const c of new Set([...(now?.lines ?? []), ...(was?.lines ?? [])].map((l) => l.category))) {
          const net = (s: typeof now) => s?.lines.find((l) => l.category === c)?.netMinor ?? 0;
          rows.push(row(`${cls}:${c}`, categoryName(c, locale), net(now), net(was)));
        }
        rows.push(row(`${cls}:net`, `${t.cls[cls]}, ${t.th.net.toLocaleLowerCase(locale)}`, now?.netMinor ?? 0, was?.netMinor ?? 0, "sub"));
      }
      rows.push(row("net", t.st.net, st.netMinor, pst?.netMinor, "total"));
      if (st.addedAccountsMinor || pst?.addedAccountsMinor) rows.push(row("added", t.st.added, st.addedAccountsMinor, pst?.addedAccountsMinor));
      if (st.offBalanceMinor || pst?.offBalanceMinor) rows.push(row("off", t.st.off, -st.offBalanceMinor, pst && -pst.offBalanceMinor));
      const un = Math.max(st.unconverted, pst?.unconverted ?? 0);
      if (st.fxEffectMinor || pst?.fxEffectMinor) rows.push(row("fx", un ? t.st.fxUnconverted.replace("{n}", num(un, locale)) : t.st.fx, st.fxEffectMinor, pst?.fxEffectMinor));
      rows.push(row("close", t.st.closing, st.closingMinor, pst?.closingMinor, "total"));
      const hist = balanceHistory(d.ws, period.start, period.end);
      const foreign = st.accounts.some((a) => a.currency !== cur);
      return <>
        <Figures items={[{ label: t.k.opening, value: m(st.openingMinor) }, { label: t.k.operating, value: moved ? m(op(st)) : "—", delta: moved ? delta(op(st), pst && op(pst)) : null }, { ...fig.cash, label: t.k.closing }]} />
        {findingList()}
        <Section title={t.s.statement}>
          {!st.count && !pst?.count && <Empty>{moved ? t.empty.tx : t.empty.noTx}</Empty>}
          {(moved || d.hasCash) && <Grid columns={[{ label: "", wrap: true }, { label: t.th.current, num: true }, { label: t.th.previous, num: true }]} rows={rows} />}
        </Section>
        <Section title={t.s.balance} keep>
          {hist.length < 2 ? <Empty>{t.empty.cash}</Empty> : (
            <ReportChart type="line" currency={cur} locale={locale} label={t.s.balance} dataLabel={t.chartData} labels={hist.map((h) => shortDay(h.date, locale))} titles={hist.map((h) => date(h.date, locale))}
              series={[{ name: t.s.balance, values: hist.map((h) => h.balanceMinor) }]} />
          )}
        </Section>
        {st.accounts.length > 0 && (
          <Section title={t.s.accounts}>
            <Grid dense columns={[{ label: t.th.account, wrap: true }, { label: t.th.opening, num: true }, { label: t.th.inflow, num: true }, { label: t.th.outflow, num: true }, { label: t.th.closing, num: true }, ...(foreign ? [{ label: t.th.inBase.replace("{cur}", cur), num: true }] : [])]}
              rows={st.accounts.map((a) => ({ key: a.id, cells: [a.name, moneyExact(a.openingMinor, a.currency, locale), moneyExact(a.inflowMinor, a.currency, locale), moneyExact(a.outflowMinor, a.currency, locale), moneyExact(a.closingMinor, a.currency, locale), ...(foreign ? [x(a.closingBaseMinor)] : [])] }))} />
          </Section>
        )}
        {trendSection("month", grain === "year" ? 12 : 6, grain !== "month")}
      </>;
    },

    receivables: () => {
      const ar = d.ar;
      if (!hasAr) return <>{findingList()}<Section title={t.s.aging}><Empty>{t.empty.ar}</Empty></Section></>;
      return <>
        <Figures items={[fig.ar, fig.overdue, { label: t.k.overdueShare, value: ar.totalMinor ? pct(ar.overdueMinor / ar.totalMinor, locale) : "—", sub: t.k.dso + ": " + (ar.dsoDays === null ? t.unknown : counted(t.days, ar.dsoDays, locale)) }]} />
        {findingList()}
        <Section title={t.s.aging} keep>
          <Bars items={AGING_BUCKETS.map((b) => ({ key: b, label: t.aging[b], value: ar.aging[b], text: m(ar.aging[b]), sub: ar.totalMinor ? pct(ar.aging[b] / ar.totalMinor, locale) : undefined }))} />
        </Section>
        {ar.customers.length > 0 && (
          <Section title={t.s.byCustomer}>
            <Grid dense columns={[{ label: t.th.customer, wrap: true }, ...AGING_BUCKETS.map((b) => ({ label: t.aging[b], num: true })), { label: t.th.total, num: true }, { label: t.th.delay, num: true }]}
              rows={[
                ...ar.customers.map((c): TableRow => ({ key: c.id, cells: [c.name, ...AGING_BUCKETS.map((b) => (c.buckets[b] ? m(c.buckets[b]) : "—")), m(c.totalMinor), c.avgDelayDays === null ? "—" : counted(t.days, c.avgDelayDays, locale)] })),
                { key: "total", kind: "total", cells: [t.th.total, ...AGING_BUCKETS.map((b) => m(ar.aging[b])), m(ar.totalMinor), ""] },
              ]} />
          </Section>
        )}
        {ar.byCurrency.some((c) => c.currency !== cur) && (
          <Section title={t.s.byCurrency} keep>
            <Grid dense columns={[{ label: t.th.currency }, { label: t.th.amount, num: true }, { label: t.th.inBase.replace("{cur}", cur), num: true }]}
              rows={ar.byCurrency.map((c) => ({ key: c.currency, cells: [c.currency, moneyExact(c.amountMinor, c.currency, locale), x(c.baseMinor)] }))} />
          </Section>
        )}
        {collectionSection(10)}
        <Section title={t.s.overdue}>{ar.overdue.length ? invoiceGrid(ar.overdue, 40, true) : <Empty>{t.empty.overdue}</Empty>}</Section>
      </>;
    },

    risk: () => {
      const n = (...s: string[]) => num(d.risks.filter((r) => s.includes(r.severity)).length, locale);
      const impacts = d.risks.filter((r) => r.impactMinor !== null).sort((a, b) => Math.abs(b.impactMinor!) - Math.abs(a.impactMinor!));
      const week = (w: number) => t.inWeek.replace("{n}", String(w));
      const scenario = (name: string, p: Projection): TableRow => ({ key: name, cells: [name, m(p.endingBalance), m(p.minBalance), p.minBalanceWeek ? week(p.minBalanceWeek) : "—", p.firstNegativeWeek === null ? t.never : week(p.firstNegativeWeek)] });
      return <>
        <Figures items={[fig.score, { label: t.k.severe, value: n("high", "critical") }, { label: `${t.k.medium} / ${t.k.low}`, value: `${n("medium")} / ${n("low")}` }]} />
        {findingList()}
        {d.risks.length > 0 && (
          <Section title={t.s.impact} keep>
            {!impacts.length ? <Empty>{t.empty.impact}</Empty> : <Bars items={impacts.map((r) => ({ key: r.id, label: riskText(r, cur, locale).title, value: r.impactMinor!, text: m(Math.abs(r.impactMinor!)) }))} />}
          </Section>
        )}
        {riskSection(50, true)}
        <Section title={t.s.stress} keep>
          {!d.baseline || !d.pessimistic || !d.optimistic || !moved ? <Empty>{d.hasCash ? t.empty.noTx : t.empty.cash}</Empty> : <>{weak}
            <Grid columns={[{ label: t.th.scenario }, { label: t.th.end, num: true }, { label: t.th.lowest, num: true }, { label: t.th.lowestWeek, num: true }, { label: t.th.negative, num: true }]}
              rows={[scenario(t.scenarios.baseline, d.baseline), scenario(t.scenarios.optimistic, d.optimistic), scenario(t.scenarios.pessimistic, d.pessimistic)]} />
          </>}
        </Section>
        {register?.lastScan && <p className="mt-3 text-xs text-muted">{t.lastScan.replace("{when}", dateTime(register.lastScan.createdAt, locale)).replace("{count}", num(register.lastScan.riskCount, locale)).replace("{score}", String(register.lastScan.score))}</p>}
      </>;
    },

    board: () => {
      const agenda = d.risks.slice(0, 4).map((r) => ({ id: r.id, ...riskText(r, cur, locale) }));
      return <>
        <Figures items={[fig.cash, fig.runway, fig.end13, fig.inflow, fig.outflow, fig.net, fig.ar, fig.overdue, fig.score]} />
        {findingList()}
        {trendSection("month", 6)}
        {forecastSection(t.s.outlook)}
        {!d.risks.length ? riskSection(0) : (
          <Section title={t.s.agenda}>
            <Grid columns={[{ label: app.common.severity }, { label: t.s.risks, wrap: true }, { label: t.mitigation, wrap: true }]}
              rows={agenda.map((a, i) => ({ key: a.id, cells: [<Badge key="b" tone={d.risks[i].severity}>{app.sev[d.risks[i].severity]}</Badge>, <><strong>{a.title}</strong><br />{a.explanation}</>, a.mitigation] }))} />
          </Section>
        )}
      </>;
    },
  };

  return (
    <article className="report" lang={locale}>
      <header>
        <div className="rep-mark"><strong>MeridianTech</strong><span>{d.ws.organization.name}</span></div>
        <h1 className="rep-title">{t.names[kind]}</h1>
        <dl className="rep-meta">
          <div><dt>{t.company}</dt><dd>{d.ws.organization.name}</dd></div>
          <div><dt>{t.period}</dt><dd>{periodLabel(period, locale)}</dd></div>
          <div><dt>{t.generated}</dt><dd>{dateTime(generatedAt, locale)}</dd></div>
          <div><dt>{t.taxId}</dt><dd>{d.ws.organization.taxId ?? "—"}</dd></div>
          <div><dt>{t.compared}</dt><dd>{previous ? periodLabel(previous, locale) : t.notCompared}</dd></div>
          <div><dt>{t.baseCurrency}</dt><dd>{cur}</dd></div>
        </dl>
        {d.ws.organization.isDemo && <p className="rep-demo">{t.demo}</p>}
      </header>
      {body[kind]()}
      <Section title={t.s.assumptions} keep><ul className="rep-notes">{assumptions(kind, d).map((a) => <li key={a.key}>{say(t.a[a.key], a.params)}</li>)}</ul></Section>
      <Section title={t.s.coverage} keep><ul className="rep-notes">{coverageNotes(d).map((c) => <li key={c.key}>{say(t.c[c.key], c.params)}</li>)}</ul></Section>
      <footer className="rep-foot">{t.footer}</footer>
    </article>
  );
}
