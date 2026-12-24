import Link from "next/link";
import { notFound } from "next/navigation";
import { getWorkspace } from "@/lib/data/provider";
import { loadEmailData } from "@/lib/data/email";
import { getDict } from "@/lib/i18n/server";
import { fill } from "@/lib/i18n/dictionaries";
import { prioritizeCollections } from "@/lib/collections/priority";
import { customerProfile } from "@/lib/collections/profile";
import { evaluatePromises } from "@/lib/collections/promises";
import { amountInput } from "@/lib/collections/view";
import { promiseExpectations } from "@/lib/finance/expectations";
import { makeCtx } from "@/lib/finance/engine";
import { canWrite } from "@/lib/finance/types";
import { date, dateTime, money, num, pct } from "@/lib/format";
import { Badge, Card, Kpi, PageHeader, Table, Td } from "@/components/ui";
import { Actions, Reminder, STATUS_TONE } from "@/components/collections";
import { DisputeActions, PromiseActions } from "@/components/collection-forms";
import { EvidenceList } from "@/components/evidence";

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ t, locale }, ws, p] = await Promise.all([getDict(), getWorkspace(), params]);
  const id = decodeURIComponent(p.id), c = ws.customers.find((x) => x.id === id);
  if (!c) notFound();
  const l = t.loop, x = l.profile, cur = ws.organization.baseCurrency, ctx = makeCtx(ws), views = evaluatePromises(ws), pr = customerProfile(ctx, id, views), mail = await loadEmailData(ws);
  const mine = views.filter((v) => v.promise.customerId === id).reverse(), disputes = (ws.collections?.disputes ?? []).filter((d) => d.customerId === id), write = canWrite(ws) && mail.ready;
  const expected = promiseExpectations(ctx).filter((e) => e.customerId === id), item = prioritizeCollections(ws).find((i) => i.customerId === id), who = (m: string | null) => mail.members.find((y) => y.id === m)?.name;
  const number = (inv: string) => ws.invoices.find((i) => i.id === inv)?.number ?? "—", m = (v: number) => money(v, cur, locale), basis = fill(x.basis, { n: pr.paidInvoices }), days = (v: number | null) => (v === null ? "—" : `${num(v, locale)} ${t.common.days}`), few = pr.score === null;
  const events = [
    ...(ws.collections?.contacts ?? []).filter((y) => y.customerId === id && y.outcome !== "promised").map((y) => ({ at: y.createdAt, text: `${l.channel[y.channel]}: ${l.outcome[y.outcome]}`, note: y.note, by: who(y.createdBy) })),
    ...mine.map(({ promise: y }) => ({ at: y.createdAt, text: `${l.channel[y.channel]} · ${number(y.invoiceId)} · ${fill(l.promiseLine, { amount: money(y.amountMinor, y.currency, locale), date: date(y.promisedOn, locale) })}`, note: y.note, by: who(y.responsibleId) })),
    ...disputes.map((y) => ({ at: y.openedAt, text: `${number(y.invoiceId)} · ${fill(l.disputeLine, { reason: l.reason[y.reason] })}`, note: y.note, by: undefined })),
    ...mail.log.filter((y) => y.customerId === id).map((y) => ({ at: y.at, text: `${fill(l.mailLine, { status: t.mail.status[y.status] })}: ${y.subject}`, note: null, by: y.recipient })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <>
      <PageHeader title={c.name} intro={[c.contactName, c.phone, mail.addresses.get(id)].filter(Boolean).join(" · ") || undefined} actions={<Link href="/app/customers" className="text-xs text-gold">← {t.nav.customers}</Link>} />
      {c.remindersStoppedAt && <p className="mb-4 rounded border border-line p-3 text-sm">{l.stopped}{c.remindersStoppedReason ? ` ${c.remindersStoppedReason}` : ""}</p>}
      <h2 className="display mb-3 text-xl">{x.title}</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={x.total} value={m(pr.outstandingBaseMinor)} sub={pr.withoutRate ? `${pr.withoutRate} ${t.common.unconverted}` : undefined} />
        <Kpi label={x.overdue} value={m(pr.overdueBaseMinor)} sub={fill(x.overdueCount, { n: pr.overdueCount })} tone={pr.overdueBaseMinor > 0 ? "warn" : undefined} />
        <Kpi label={x.last} value={pr.lastPaymentOn ? date(pr.lastPaymentOn, locale) : x.never} />
        <Kpi label={x.share} value={pr.concentration === null ? "—" : pct(pr.concentration, locale)} />
        <Kpi label={x.onTime} value={pr.onTimeShare === null ? "—" : pct(pr.onTimeShare, locale)} sub={few ? x.insufficient : basis} />
        <Kpi label={x.delay} value={days(pr.avgDelayDays)} sub={few ? x.insufficient : basis} />
        <Kpi label={x.toPay} value={days(pr.avgDaysToPay)} sub={few ? x.insufficient : basis} />
        <Kpi label={x.broken} value={pr.promises.broken} sub={fill(x.brokenOf, { b: pr.promises.broken, n: pr.promises.finished })} tone={pr.promises.broken ? "neg" : undefined} />
      </div>
      <Card title={x.score} className="mt-6">
        <p className="text-sm">{pr.score === null ? `${x.insufficient} (${basis})` : <><span className="tabular text-2xl font-semibold">{pr.score}/100</span> <span className="text-muted">= 100{pr.parts.map((y) => ` − ${y.points} (${x.part[y.code]})`).join("")}</span></>}</p>
        <p className="mt-2 text-xs text-muted">{x.method}</p>
        {pr.evidence.length > 0 && <details className="mt-3"><summary className="cursor-pointer text-xs text-gold">{t.common.viewEvidence}</summary><div className="mt-2"><EvidenceList refs={pr.evidence} ws={ws} locale={locale} /></div></details>}
      </Card>

      <Card title={x.known} className="mt-6">
        <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-3">
          {(["settled", "overdue", "partial", "not_due", "disputed", "unverified"] as const).map((s) => <div key={s}><dt className="text-xs text-muted">{x.state[s]}</dt><dd><span className="tabular text-lg font-semibold">{pr.status.counts[s]}</span><span className="block text-[11px] text-muted">{x.stateHelp[s]}</span></dd></div>)}
        </dl>
        <ul className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
          <li>{pr.status.observedDelayDays === null ? x.noObserved : fill(x.observed, { d: num(pr.status.observedDelayDays, locale) })}</li>
          {pr.status.delayAtLeastDays !== null && pr.status.longestWaitDays !== null && <li>{fill(x.atLeast, { d: num(pr.status.delayAtLeastDays, locale) })}</li>}
          {pr.status.longestWaitDays !== null && <li>{fill(x.longest, { d: pr.status.longestWaitDays })}</li>}
          {pr.status.typical && <li className="text-muted">{fill(pr.status.typical.days === null ? x.typicalMore : x.typical, { d: pr.status.typical.days ?? pr.status.typical.moreThan ?? 0, p: pr.status.typical.paid, w: pr.status.typical.waiting })}</li>}
        </ul>
      </Card>

      {!ws.collections && <p className="mt-6 rounded border border-line p-3 text-sm text-muted">{l.needUpdate}</p>}
      <div className="mt-6"><Actions ws={ws} customerId={id} t={t} locale={locale} mail={mail} /></div>

      <Card title={x.openInvoices} className="mt-6">
        {!expected.length ? <p className="text-sm text-muted">{l.fc.none}</p> : <Table head={["#", t.common.amount, t.common.due, x.expected, l.fc.method, t.common.confidence]}>
          {expected.map((e, i) => <tr key={i}><Td className="font-mono text-xs">{e.number}</Td><Td>{money(e.amountMinor, e.currency, locale)}</Td><Td>{date(e.dueDate, locale)}</Td><Td>{e.expectedOn ? date(e.expectedOn, locale) : "—"}</Td><Td>{l.basis[e.basis]}{e.why ? ` (${l.why[e.why]})` : ""}</Td><Td>{fill(l.supportOf, { s: l.support[e.support], n: e.history })}</Td></tr>)}
        </Table>}
      </Card>

      {ws.collections && (
        <Card title={l.promises} className="mt-6">
          {!mine.length ? <p className="text-sm text-muted">{l.noPromises}</p> : (
            <Table head={["#", t.common.amount, l.promisedOn, t.common.status, l.paidInTime, l.responsible, ...(write ? [""] : [])]}>
              {mine.map((v) => <tr key={v.promise.id}><Td className="font-mono text-xs">{v.invoice.number}</Td><Td>{money(v.promise.amountMinor, v.promise.currency, locale)}</Td><Td>{date(v.promise.promisedOn, locale)}</Td>
                <Td><Badge tone={v.broken ? "high" : STATUS_TONE[v.status]}>{l.status[v.status]}</Badge>{v.completedOn && <div className="mt-1 text-[11px] text-muted">{fill(v.broken ? l.completedLate : l.completed, { date: date(v.completedOn, locale) })}</div>}{v.promise.cancelReason && <div className="mt-1 text-[11px] text-muted">{v.promise.cancelReason}</div>}</Td>
                <Td>{money(v.appliedMinor, v.promise.currency, locale)}</Td><Td>{who(v.promise.responsibleId) ?? "—"}</Td>{write && <Td>{v.inForce && <PromiseActions t={t} id={v.promise.id} amount={amountInput(v.promise.amountMinor, locale)} today={ws.asOf} />}</Td>}</tr>)}
            </Table>
          )}
        </Card>
      )}
      {disputes.length > 0 && (
        <Card title={l.disputes} className="mt-6">
          <ul className="divide-y divide-line text-sm">{disputes.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-3 py-2"><span className="font-mono text-xs">{number(d.invoiceId)}</span><span>{l.reason[d.reason]}</span>{d.amountMinor !== null && <span className="tabular">{money(d.amountMinor, ws.invoices.find((i) => i.id === d.invoiceId)?.currency ?? cur, locale)}</span>}<span className="flex-1 text-muted">{fill(l.since, { date: date(d.openedAt.slice(0, 10), locale) })}{d.note ? ` · ${d.note}` : ""}</span>{d.closedAt ? <Badge>{d.outcome ? l.closed[d.outcome] : "—"}</Badge> : write && <DisputeActions t={t} id={d.id} />}</li>)}</ul>
        </Card>
      )}
      {item && <Card className="mt-6"><Reminder ws={ws} item={item} t={t} locale={locale} mail={mail} /></Card>}
      {ws.collections && (
        <Card title={l.timeline} className="mt-6">
          {!events.length ? <p className="text-sm text-muted">{l.noTimeline}</p> : <ol className="divide-y divide-line text-sm">{events.slice(0, 100).map((e, i) => <li key={i} className="flex flex-wrap gap-x-3 py-1.5"><span className="whitespace-nowrap text-xs text-muted">{dateTime(e.at, locale)}</span><span className="flex-1">{e.text}{e.note && <span className="block text-xs text-muted">{e.note}</span>}</span>{e.by && <span className="break-all text-xs text-muted">{e.by}</span>}</li>)}</ol>}
        </Card>
      )}
    </>
  );
}
