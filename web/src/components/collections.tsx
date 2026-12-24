import Link from "next/link";
import { prioritizeCollections, collectionDraft, remindable, type CollectionItem } from "@/lib/collections/priority";
import type { PromiseStatus } from "@/lib/collections/promises";
import { today } from "@/lib/collections/today";
import { amountInput, reminderFor } from "@/lib/collections/view";
import type { EmailData } from "@/lib/data/email";
import { isEmailConfigured } from "@/lib/email/send";
import { canWrite, type Workspace } from "@/lib/finance/types";
import { date, money } from "@/lib/format";
import { fill, type Dict } from "@/lib/i18n/dictionaries";
import { CopyDraft } from "./intel-forms";
import { CollectionMail } from "./email-forms";
import { CustomerActions, OneClick, type OpenInvoice } from "./collection-forms";
import { Badge, Card } from "./ui";

const customer = (id: string) => `/app/customers/${encodeURIComponent(id)}`;
export const STATUS_TONE: Record<PromiseStatus, string> = { pending: "low", partial: "medium", fulfilled: "low", missed: "high", awaiting_data: "medium", cancelled: "low", rescheduled: "low" };

/** What waits for a person, and what changed since yesterday. `short`: the version on the dashboard. */
export function TodayCard({ ws, t, locale, mail, short = false }: { ws: Workspace; t: Dict; locale: string; mail: EmailData; short?: boolean }) {
  const l = t.loop, d = today(ws), name = (id: string) => ws.customers.find((c) => c.id === id)?.name ?? "?", who = (id: string | null) => mail.members.find((m) => m.id === id)?.name;
  const write = canWrite(ws) && mail.ready, drafts = mail.log.filter((m) => m.status === "draft");
  const line = (key: string, id: string, text: React.ReactNode, action?: React.ReactNode) => (
    <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm"><Link href={customer(id)} className="font-medium underline decoration-line underline-offset-2 hover:text-gold">{name(id)}</Link><span className="flex-1 text-muted">{text}</span>{action}</li>
  );
  const promise = (v: (typeof d.missed)[number]) => `${v.invoice.number} · ${money(v.remainingMinor, v.promise.currency, locale)} · ${date(v.promise.promisedOn, locale)}`;
  const groups: [string, React.ReactNode[], string?][] = [
    [l.group.check, d.toCheck.map((v) => line(v.promise.id, v.promise.customerId, promise(v), write && <OneClick t={t} action="unpaid" fields={{ id: v.promise.id }} label={l.act.unpaid} />)), l.checkHelp],
    [l.group.missed, d.missed.map((v) => line(v.promise.id, v.promise.customerId, promise(v)))],
    [l.group.due, d.dueToday.map((v) => line(v.promise.id, v.promise.customerId, promise(v)))],
    [l.group.tasks, d.tasks.map((x) => line(x.id, x.customerId, [date(x.followUpOn, locale) + (x.late ? ` (${l.late})` : ""), who(x.assignedTo), x.note].filter(Boolean).join(" · "), write && <OneClick t={t} action="done" fields={{ id: x.id }} label={l.act.done} />))],
    [l.group.drafts, drafts.map((m) => line(m.id, m.customerId ?? "", m.subject))],
  ];
  const shown = groups.filter(([, x]) => x.length), max = short ? 3 : 20;
  return (
    <Card title={l.today} action={short ? <Link href="/app/collections" className="text-xs text-gold">{t.nav.collections} →</Link> : undefined}>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          {!shown.length && <p className="text-sm text-muted">{l.todayNone}</p>}
          {shown.map(([title, items, help]) => (
            <section key={title}><h3 className="text-xs font-semibold uppercase tracking-wider text-muted">{title} · {items.length}</h3>{help && !short && <p className="mt-1 text-xs text-muted">{help}</p>}
              <ul className="divide-y divide-line">{items.slice(0, max)}</ul>{items.length > max && <p className="text-xs text-muted">+{items.length - max}</p>}</section>
          ))}
        </div>
        <section><h3 className="text-xs font-semibold uppercase tracking-wider text-muted">{l.changes}</h3>
          {!d.changes.length ? <p className="mt-1 text-sm text-muted">{l.noChanges}</p> : (
            <ul className="divide-y divide-line">{d.changes.slice(0, short ? 5 : 20).map((c, i) => (
              <li key={i} className="py-1.5 text-sm"><span className={c.kind === "missed" || c.kind === "overdue" ? "text-neg" : c.kind === "paid" || c.kind === "kept" ? "text-pos" : ""}>{l.change[c.kind]}</span> <span className="text-muted">· {name(c.customerId)} · {c.number} · {money(c.amountMinor, c.currency, locale)}</span></li>
            ))}{d.changes.length > (short ? 5 : 20) && <li className="py-1 text-xs text-muted">+{d.changes.length - (short ? 5 : 20)}</li>}</ul>
          )}</section>
      </div>
    </Card>
  );
}

/** The next reminder for one customer: why there is one or not, and the draft that a person can edit, approve and send. */
export function Reminder({ ws, item, t, locale, mail }: { ws: Workspace; item: CollectionItem; t: Dict; locale: string; mail: EmailData }) {
  const l = t.loop.mail, next = ws.collections ? reminderFor(ws, item, mail.log) : null, c = ws.customers.find((x) => x.id === item.customerId);
  const lang = c?.language ?? (locale === "tr" ? "tr" : "en"), make = (x: "tr" | "en") => collectionDraft(item, ws.organization.name, x, (m, cur) => money(m, cur, x), (d) => date(d, x));
  const texts = { tr: make("tr"), en: make("en") }, text = texts[lang], possible = remindable(item).length > 0 && next?.state !== "stopped", draft = mail.log.find((m) => m.status === "draft" && m.customerId === item.customerId);
  return (
    <div>
      <div className="mb-1 text-xs uppercase tracking-wider text-muted">{t.coll.draft}</div>
      {next && <p className="mb-2 text-sm">{fill(l.state[next.state], { stage: "stage" in next ? l.stage[next.stage] : "" })}</p>}
      {possible && <CopyDraft t={t} subject={text.subject} body={text.body} />}
      {possible && mail.ready && canWrite(ws) && <CollectionMail key={text.invoiceIds.join()} t={t} customerId={item.customerId} address={mail.addresses.get(item.customerId) ?? ""} replyTo={mail.me} canSend={isEmailConfigured()} from={`${ws.organization.name} <${process.env.EMAIL_FROM ?? "—"}>`}
        texts={{ tr: { subject: texts.tr.subject, body: texts.tr.body }, en: { subject: texts.en.subject, body: texts.en.body } }} language={lang} stage={text.stage} invoices={text.invoiceIds}
        draft={draft ? { id: draft.id, version: draft.version, to: draft.recipient, subject: draft.subject, body: draft.body, language: draft.language ?? lang } : null} />}
    </div>
  );
}

export function Actions({ ws, customerId, t, locale, mail, only }: { ws: Workspace; customerId: string; t: Dict; locale: string; mail: EmailData; only?: React.ComponentProps<typeof CustomerActions>["only"] }) {
  if (!ws.collections) return null;
  if (!canWrite(ws) || !mail.ready) return ws.organization.isDemo ? <p className="text-xs text-muted">{t.loop.demo}</p> : null;
  const c = ws.customers.find((x) => x.id === customerId)!, task = ws.collections.tasks.find((x) => x.customerId === customerId && x.status === "open"), disputed = new Set(ws.collections.disputes.filter((d) => !d.closedAt).map((d) => d.invoiceId));
  const item = prioritizeCollections(ws).find((x) => x.customerId === customerId), paid = new Map<string, number>();
  for (const p of ws.payments) paid.set(p.invoiceId, (paid.get(p.invoiceId) ?? 0) + p.amountMinor);
  const invoices: OpenInvoice[] = ws.invoices.filter((i) => i.kind === "receivable" && i.customerId === customerId && (i.status === "open" || i.status === "partially_paid") && i.totalMinor > (paid.get(i.id) ?? 0))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map((i) => ({ id: i.id, number: i.number, currency: i.currency, open: amountInput(i.totalMinor - (paid.get(i.id) ?? 0), locale), disputed: disputed.has(i.id), pick: i.dueDate < ws.asOf && !item?.invoices.find((x) => x.id === i.id)?.cover }));
  return <CustomerActions t={t} customerId={customerId} invoices={invoices} members={mail.members} me={mail.meId} today={ws.asOf} only={only} task={task ? { assigned: task.assignedTo ?? "", date: task.followUpOn, note: task.note ?? "" } : null}
    info={{ contactName: c.contactName ?? "", phone: c.phone ?? "", email: mail.addresses.get(customerId) ?? "", language: c.language ?? "", stopped: !!c.remindersStoppedAt }} />;
}

export const MailStatusBadge = ({ t, status }: { t: Dict; status: keyof Dict["mail"]["status"] }) => <Badge tone={status === "failed" ? "high" : status === "draft" || status === "sending" ? "medium" : "low"}>{t.mail.status[status]}</Badge>;
