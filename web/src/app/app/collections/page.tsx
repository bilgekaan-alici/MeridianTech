import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { fill } from "@/lib/i18n/dictionaries";
import { prioritizeCollections } from "@/lib/collections/priority";
import { today } from "@/lib/collections/today";
import { dsoEffect } from "@/lib/finance/dso";
import { project } from "@/lib/finance/twin";
import { reasonText } from "@/lib/collections/text";
import { date, dateTime, money } from "@/lib/format";
import { Badge, Card, Empty, Kpi, PageHeader, Table, Td } from "@/components/ui";
import { Actions, MailStatusBadge, Reminder, TodayCard } from "@/components/collections";
import { loadEmailData } from "@/lib/data/email";

const tone = { high: "high", medium: "medium", low: "low" } as const;

export default async function CollectionsPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const cur = ws.organization.baseCurrency, l = t.loop;
  const items = prioritizeCollections(ws, project(ws).minBalance), mail = await loadEmailData(ws), d = today(ws), dso = dsoEffect(ws);
  const tasks = new Map((ws.collections?.tasks ?? []).filter((x) => x.status === "open").map((x) => [x.customerId, x]));
  const drafts = mail.log.filter((m) => m.status === "draft").length, waiting = d.toCheck.length + d.missed.length + d.tasks.length + drafts, sent = mail.log.filter((m) => m.status !== "draft" && m.status !== "cancelled").slice(0, 20);

  return (
    <>
      <PageHeader title={t.coll.title} intro={t.coll.intro} />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label={l.k.attention} value={waiting} tone={waiting ? "warn" : undefined} />
        <Kpi label={l.k.promised7} value={money(d.promised7Minor, cur, locale)} />
        <Kpi label={l.k.missed} value={d.missed.length} tone={d.missed.length ? "neg" : undefined} />
        <Kpi label={l.k.overdue} value={money(items.reduce((s, i) => s + i.overdueBaseMinor, 0), cur, locale)} />
      </div>
      {ws.collections ? <TodayCard ws={ws} t={t} locale={locale} mail={mail} /> : <p className="mb-4 rounded border border-line p-3 text-sm text-muted">{l.needUpdate}</p>}

      <h2 className="display mb-1 mt-8 text-xl">{l.worklist}</h2>
      <p className="mb-4 text-xs text-muted">{t.common.method}: {t.coll.method}</p>
      {!items.length && <Empty>{t.coll.empty}</Empty>}
      <div className="space-y-4">
        {items.map((it, rank) => {
          const task = tasks.get(it.customerId), who = mail.members.find((m) => m.id === task?.assignedTo)?.name;
          return (
            <details key={it.customerId} className="rounded-lg border border-line bg-surface" open={rank === 0}>
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-4 py-3">
                <span className="w-6 text-right text-sm text-muted">{rank + 1}</span>
                <Badge tone={tone[it.priority]}>{t.coll.priority[it.priority]}</Badge>
                <span className="flex-1"><span className="font-medium">{it.customer}</span><span className="block text-xs text-muted">{t.coll.actions[it.action]}</span></span>
                <span className="text-xs text-muted">{it.maxOverdueDays > 0 ? `${it.maxOverdueDays} ${t.common.days}` : t.aging.current}</span>
                <span className="tabular text-sm">{it.byCurrency.map((b) => money(b.amountMinor, b.currency, locale)).join(" + ")}</span>
                <span className="text-xs text-muted">{t.coll.score} {it.score}</span>
              </summary>
              <div className="grid grid-cols-1 gap-4 border-t border-line px-4 py-4 text-sm lg:grid-cols-2">
                <div className="space-y-3">
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
                    <dt className="text-muted">{l.atRisk}</dt><dd className="tabular">{money(it.overdueBaseMinor, cur, locale)}</dd>
                    {ws.collections && <><dt className="text-muted">{l.responsible}</dt><dd>{who ?? l.nobody}</dd><dt className="text-muted">{l.followUp}</dt><dd>{task ? date(task.followUpOn, locale) : l.noFollowUp}</dd></>}
                  </dl>
                  <div>
                    <div className="text-xs uppercase tracking-wider text-muted">{t.coll.why}</div>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {it.reasons.map((r, i) => <li key={i}>{reasonText(r, locale)}{r.points ? <span className="text-xs text-muted"> (+{r.points})</span> : null}</li>)}
                    </ul>
                  </div>
                  <div>
                    <div className="text-xs uppercase tracking-wider text-muted">{t.nav.invoices}</div>
                    <ul className="divide-y divide-line">
                      {it.invoices.map((i) => (
                        <li key={i.id} className="flex flex-wrap gap-2 py-1">
                          <span className="flex-1">{i.number}{i.cover && <span className="ml-2 text-xs text-muted">{i.cover === "dispute" ? l.cover.dispute : fill(l.cover.promise, { date: date(i.promisedOn!, locale) })}</span>}</span>
                          <span className="text-xs text-muted">{t.common.due} {date(i.dueDate, locale)}</span>
                          <span className={`text-xs ${i.daysOverdue > 0 ? "text-neg" : "text-muted"}`}>{i.daysOverdue > 0 ? `+${i.daysOverdue} ${t.common.dayShort}` : ""}</span>
                          <span className="tabular">{money(i.outstandingMinor, i.currency, locale)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <Actions ws={ws} customerId={it.customerId} t={t} locale={locale} mail={mail} only={["promise", "contact", "dispute", "task"]} />
                  <Link href={`/app/customers/${encodeURIComponent(it.customerId)}`} className="inline-block text-xs text-gold">{l.open} →</Link>
                </div>
                <Reminder ws={ws} item={it} t={t} locale={locale} mail={mail} />
              </div>
            </details>
          );
        })}
      </div>

      <Card title={l.dso.title} className="mt-6">
        {!dso ? <p className="text-sm text-muted">{l.dso.none}</p> : (
          <><p className="text-sm">{fill(l.dso.text, { days: dso.dsoDays, perDay: money(dso.salesPerDayMinor, cur, locale) })}</p>
            <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">{dso.steps.map((s) => <div key={s.days} className="rounded border border-line px-3 py-2"><dt className="text-xs text-muted">{fill(l.dso.step, { n: s.days })}</dt><dd className="tabular font-semibold text-pos">+{money(s.freedMinor, cur, locale)}</dd></div>)}</dl>
            <p className="mt-2 text-xs text-muted">{l.dso.note}</p></>
        )}
      </Card>

      {sent.length > 0 && (
        <Card title={t.mail.log} className="mt-6">
          <Table head={[t.common.date, t.mail.to, t.mail.subject, t.common.status]}>
            {sent.map((x) => <tr key={x.id}><Td className="whitespace-nowrap">{dateTime(x.at, locale)}</Td><Td className="break-all">{x.recipient}</Td><Td>{x.subject}</Td><Td><MailStatusBadge t={t} status={x.status} /></Td></tr>)}
          </Table>
          <p className="mt-2 text-xs text-muted">{t.mail.logNote}</p>
        </Card>
      )}
    </>
  );
}
