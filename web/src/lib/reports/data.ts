/**
 * Report calculations. Pure functions over the workspace records, built on the
 * same engine as the rest of the app so a report can never disagree with the
 * dashboard. Unknown values are null, never zero.
 */
import { prioritizeCollections, type CollectionItem } from "../collections/priority";
import { addDays, diffDays, monthKey, addMonths } from "../finance/dates";
import { AGING_BUCKETS, agingBucket, cashPosition, computeKpis, customerPaymentBehavior, makeCtx, openItems, toBase, type AgingBucket, type Ctx, type Kpis } from "../finance/engine";
import { weeklyActualNet } from "../finance/backtest";
import { PRESETS, project, type Projection } from "../finance/twin";
import { ownTransfers } from "../finance/transfers";
import type { Currency, ISODate, Transaction, Workspace } from "../finance/types";
import { detectRisks, riskScore, type Risk } from "../risk/engine";
import { previousPeriod, type Period } from "./period";

// ------------------------------------------------------------------ snapshot & coverage

/** An opening balance is the balance at the START of its date, i.e. it is known from the end of the day before. */
const knownAt = (openingBalanceDate: ISODate, endOfDay: ISODate) => openingBalanceDate <= addDays(endOfDay, 1);

/** The workspace as it stood at the end of `date`, according to the records that exist today. */
export function snapshot(ws: Workspace, date: ISODate): Workspace {
  return { ...ws, asOf: date, dayOver: ws.dayOver || date < ws.asOf, accounts: ws.accounts.filter((a) => knownAt(a.openingBalanceDate, date)) };
}

export function firstRecordDate(ws: Workspace): ISODate | null {
  let m: ISODate | null = null;
  for (const t of ws.transactions) if (m === null || t.bookedOn < m) m = t.bookedOn;
  for (const i of ws.invoices) if (i.status !== "void" && (m === null || i.issueDate < m)) m = i.issueDate;
  return m;
}

export interface Coverage {
  firstTx: ISODate | null; lastTx: ISODate | null; txInPeriod: number; txTotal: number;
  receivables: number; payables: number; payments: number; voided: number;
  accounts: number; balanceKnownFrom: ISODate | null;
  uncategorized: number; offBalance: number; transfers: number;
  foreignCurrencies: Currency[]; rateSources: string[]; lastRate: ISODate | null; simulatedFx: boolean;
  /** Days between the last recorded transaction and the end of the period. */
  staleDays: number | null;
  startsBeforeRecords: boolean;
}

export function coverage(ws: Workspace, p: Period): Coverage {
  const tx = ws.transactions.filter((t) => t.bookedOn <= p.end);
  const inPeriod = tx.filter((t) => t.bookedOn >= p.start);
  const dates = tx.map((t) => t.bookedOn).sort();
  const inv = ws.invoices.filter((i) => i.issueDate <= p.end);
  const live = inv.filter((i) => i.status !== "void" && i.status !== "draft");
  const snap = snapshot(ws, p.end);
  const base = ws.organization.baseCurrency;
  const foreign = new Set<Currency>([...ws.accounts, ...tx, ...live].map((x) => x.currency).filter((c) => c !== base));
  const rates = ws.rates.filter((r) => r.rateDate <= p.end && (foreign.has(r.base) || foreign.has(r.quote)));
  const byId = new Map(snap.accounts.map((a) => [a.id, a]));
  const first = firstRecordDate(ws);
  return {
    firstTx: dates[0] ?? null, lastTx: dates[dates.length - 1] ?? null, txInPeriod: inPeriod.length, txTotal: tx.length,
    receivables: live.filter((i) => i.kind === "receivable").length, payables: live.filter((i) => i.kind === "payable").length,
    payments: ws.payments.filter((x) => x.paidOn <= p.end).length, voided: inv.filter((i) => i.status === "void").length,
    accounts: snap.accounts.length, balanceKnownFrom: snap.accounts.map((a) => a.openingBalanceDate).sort()[0] ?? null,
    uncategorized: inPeriod.filter((t) => isUncategorized(t.category)).length,
    offBalance: inPeriod.filter((t) => !affectsBalance(t, byId)).length,
    transfers: inPeriod.filter((t) => classifyCategory(t.category) === "transfer" || ownTransfers(ws).has(t.id)).length,
    foreignCurrencies: [...foreign].sort(), rateSources: [...new Set(rates.map((r) => r.source))].sort(),
    lastRate: rates.reduce<ISODate | null>((m, r) => (m === null || r.rateDate > m ? r.rateDate : m), null), simulatedFx: rates.some((r) => r.isSimulated),
    staleDays: dates.length ? diffDays(p.end, dates[dates.length - 1]) : null,
    startsBeforeRecords: first === null || first > p.start,
  };
}

// ------------------------------------------------------------------ cash flow statement

export type FlowClass = "operating" | "investing" | "financing" | "transfer";
export const FLOW_CLASSES: FlowClass[] = ["operating", "investing", "financing", "transfer"];

const fold = (s: string) => s.toLocaleLowerCase("tr").replace(/ı/g, "i").normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Whole-word match on folded text, so "credit card fee" is not mistaken for a bank credit. */
const WORDS: [FlowClass, RegExp][] = [
  ["transfer", /\b(transfers?|virman|hesaplar arasi|internal transfers?)\b/],
  ["financing", /\b(loans?|kredi(?! kart)|kredisi|equity|share capital|sermaye|dividends?|temettu|financing|finansman|shareholder)\b/],
  ["investing", /\b(equipment|capex|fixed assets?|investments?|investing|yatirim|demirbas|sabit kiymet|makine|acquisition)\b/],
];
export function classifyCategory(category: string): FlowClass {
  const c = fold(category).replace(/[_-]+/g, " ");
  return WORDS.find(([, re]) => re.test(c))?.[0] ?? "operating";
}
export const isUncategorized = (c: string) => ["", "uncategorized", "kategorisiz", "other", "diger"].includes(fold(c).trim());

type Acc = { openingBalanceDate: ISODate };
const affectsBalance = (t: Transaction, accounts: Map<string, Acc>) => {
  const a = t.accountId ? accounts.get(t.accountId) : undefined;
  return !!a && t.bookedOn >= a.openingBalanceDate;
};

export interface StatementLine { category: string; inflowMinor: number; outflowMinor: number; netMinor: number; count: number }
export interface StatementSection { cls: FlowClass; lines: StatementLine[]; inflowMinor: number; outflowMinor: number; netMinor: number }
export interface AccountLine { id: string; name: string; currency: Currency; openingMinor: number | null; inflowMinor: number; outflowMinor: number; closingMinor: number; closingBaseMinor: number | null }
export interface CashStatement {
  start: ISODate; end: ISODate;
  sections: StatementSection[];
  inflowMinor: number; outflowMinor: number; netMinor: number; count: number;
  /** null when no account balance is known at that point. */
  openingMinor: number | null; closingMinor: number | null;
  /** Opening balances of accounts first recorded during the period. */
  addedAccountsMinor: number;
  /** Net of movements listed above that belong to no known account balance. */
  offBalanceMinor: number;
  /** Revaluation of foreign-currency balances (plus movements without a rate, see `unconverted`). */
  fxEffectMinor: number;
  unconverted: number;
  accounts: AccountLine[];
}

/** Direct-method cash flow statement that always reconciles opening to closing cash. */
export function cashStatement(ws: Workspace, start: ISODate, end: ISODate): CashStatement {
  const ctx = makeCtx(ws);
  const before = addDays(start, -1);
  const lines = new Map<string, StatementLine>();
  const accounts = new Map(ws.accounts.filter((a) => knownAt(a.openingBalanceDate, end)).map((a) => [a.id, a]));
  // Both sides of a transfer between own accounts are shown as one, whatever category the import gave them.
  const own = ownTransfers(ws);
  let offBalanceMinor = 0, count = 0;
  for (const t of ws.transactions) {
    if (t.bookedOn < start || t.bookedOn > end) continue;
    const v = toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id);
    if (v === null) continue;
    const category = own.has(t.id) ? "transfer" : t.category;
    const l = lines.get(category) ?? lines.set(category, { category, inflowMinor: 0, outflowMinor: 0, netMinor: 0, count: 0 }).get(category)!;
    if (t.direction === "inflow") l.inflowMinor += v; else l.outflowMinor += v;
    l.netMinor = l.inflowMinor - l.outflowMinor;
    l.count++; count++;
    if (!affectsBalance(t, accounts)) offBalanceMinor += t.direction === "inflow" ? v : -v;
  }
  const sections = FLOW_CLASSES.map((cls): StatementSection => {
    const ls = [...lines.values()].filter((l) => classifyCategory(l.category) === cls)
      // money in first, then money out, each starting with the largest
      .sort((a, b) => Number(b.netMinor > 0) - Number(a.netMinor > 0) || Math.abs(b.netMinor) - Math.abs(a.netMinor));
    const sum = (k: "inflowMinor" | "outflowMinor" | "netMinor") => ls.reduce((s, l) => s + l[k], 0);
    return { cls, lines: ls, inflowMinor: sum("inflowMinor"), outflowMinor: sum("outflowMinor"), netMinor: sum("netMinor") };
  }).filter((s) => s.lines.length);

  let opening = 0, closing = 0, added = 0, openKnown = 0, closeKnown = 0;
  const accLines: AccountLine[] = [];
  for (const a of accounts.values()) {
    let open = a.openingBalanceMinor, inflow = 0, outflow = 0;
    const openedBefore = knownAt(a.openingBalanceDate, before);
    for (const t of ws.transactions) {
      if (t.accountId !== a.id || t.bookedOn < a.openingBalanceDate || t.bookedOn > end) continue;
      let amt = t.amountMinor;
      if (t.currency !== a.currency) {
        const c = ctx.fx.convert(t.amountMinor, t.currency, a.currency, t.bookedOn);
        if (!c.ok) { ctx.unconverted.add(t.id); continue; }
        amt = c.amountMinor;
      }
      if (t.bookedOn < start) open += t.direction === "inflow" ? amt : -amt;
      else if (t.direction === "inflow") inflow += amt; else outflow += amt;
    }
    const close = open + inflow - outflow;
    const closeBase = toBase(ctx, close, a.currency, end, a.id);
    if (closeBase !== null) { closing += closeBase; closeKnown++; }
    const openBase = toBase(ctx, open, a.currency, openedBefore ? before : a.openingBalanceDate, a.id);
    if (openBase !== null) { if (openedBefore) { opening += openBase; openKnown++; } else added += openBase; }
    accLines.push({ id: a.id, name: a.name, currency: a.currency, openingMinor: openedBefore ? open : null, inflowMinor: inflow, outflowMinor: outflow, closingMinor: close, closingBaseMinor: closeBase });
  }
  const total = (k: "inflowMinor" | "outflowMinor" | "netMinor") => sections.reduce((s, x) => s + x[k], 0);
  const net = total("netMinor");
  return {
    start, end, sections, inflowMinor: total("inflowMinor"), outflowMinor: total("outflowMinor"), netMinor: net, count,
    openingMinor: openKnown ? opening : null, closingMinor: closeKnown ? closing : null, addedAccountsMinor: added, offBalanceMinor,
    fxEffectMinor: closeKnown ? closing - opening - added - (net - offBalanceMinor) : 0,
    unconverted: ctx.unconverted.size, accounts: accLines,
  };
}

/** Outflow per category, largest first; transfers between own accounts are not spending. */
export function spending(st: CashStatement): { category: string; amountMinor: number }[] {
  return st.sections.filter((s) => s.cls !== "transfer").flatMap((s) => s.lines).filter((l) => l.outflowMinor > 0)
    .map((l) => ({ category: l.category, amountMinor: l.outflowMinor })).sort((a, b) => b.amountMinor - a.amountMinor);
}

// ------------------------------------------------------------------ trends

export interface Bucket { start: ISODate; end: ISODate; inflowMinor: number; outflowMinor: number }

/** Consecutive weeks or months ending with the one that contains `end`; buckets before the first record are dropped. */
export function trend(ws: Workspace, grain: "week" | "month", n: number, end: ISODate): Bucket[] {
  const first = ws.transactions.reduce<ISODate | null>((m, t) => (m === null || t.bookedOn < m ? t.bookedOn : m), null);
  if (first === null) return [];
  const buckets: Bucket[] = [];
  for (let i = n - 1; i >= 0; i--) {
    let s: ISODate, e: ISODate;
    if (grain === "week") { e = addDays(end, -7 * i); s = addDays(e, -6); }
    else { s = `${monthKey(addMonths(`${monthKey(end)}-01`, -i))}-01`; e = addDays(addMonths(s, 1), -1); }
    if (e > end) e = end;
    if (e < first) continue;
    buckets.push({ start: s, end: e, inflowMinor: 0, outflowMinor: 0 });
  }
  const ctx = makeCtx(ws), own = ownTransfers(ws);
  for (const t of ws.transactions) {
    if (own.has(t.id)) continue;
    const b = buckets.find((x) => t.bookedOn >= x.start && t.bookedOn <= x.end);
    if (!b) continue;
    const v = toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id) ?? 0;
    if (t.direction === "inflow") b.inflowMinor += v; else b.outflowMinor += v;
  }
  return buckets;
}

/** Recorded cash balance at the end of up to `points` evenly spaced days, start to end. */
export function balanceHistory(ws: Workspace, start: ISODate, end: ISODate, points = 32): { date: ISODate; balanceMinor: number }[] {
  const days = diffDays(end, start);
  const step = Math.max(1, Math.ceil(days / points));
  const out: { date: ISODate; balanceMinor: number }[] = [];
  for (let d = end; d >= start; d = addDays(d, -step)) {
    const snap = snapshot(ws, d);
    if (snap.accounts.length) out.push({ date: d, balanceMinor: cashPosition(makeCtx(snap)) });
  }
  return out.reverse();
}

// ------------------------------------------------------------------ receivables

export interface CustomerReceivable { id: string; name: string; buckets: Record<AgingBucket, number>; totalMinor: number; overdueMinor: number; maxDays: number; avgDelayDays: number | null; paidInvoices: number }
export interface InvoiceLine { id: string; number: string; party: string; issueDate: ISODate; dueDate: ISODate; currency: Currency; outstandingMinor: number; baseMinor: number | null; daysOverdue: number }
export interface Receivables {
  totalMinor: number; overdueMinor: number; count: number; overdueCount: number;
  aging: Record<AgingBucket, number>;
  customers: CustomerReceivable[]; overdue: InvoiceLine[];
  byCurrency: { currency: Currency; amountMinor: number; baseMinor: number | null }[];
  /** Open receivables ÷ sales invoiced in the last 90 days × 90; null without 90 days of invoices. */
  dsoDays: number | null;
  withoutRate: number;
}

const line = (ws: Workspace, x: ReturnType<typeof openItems>[number]): InvoiceLine => ({
  id: x.invoice.id, number: x.invoice.number, issueDate: x.invoice.issueDate, dueDate: x.invoice.dueDate, currency: x.invoice.currency,
  party: (x.invoice.kind === "receivable" ? ws.customers.find((c) => c.id === x.invoice.customerId) : ws.suppliers.find((c) => c.id === x.invoice.supplierId))?.name ?? "—",
  outstandingMinor: x.outstandingMinor, baseMinor: x.outstandingBaseMinor, daysOverdue: x.daysOverdue,
});

export function receivables(ws: Workspace, date: ISODate): Receivables {
  const snap = snapshot(ws, date);
  const ctx = makeCtx(snap);
  const items = openItems(ctx, "receivable");
  const empty = () => Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<AgingBucket, number>;
  const aging = empty();
  const cust = new Map<string, CustomerReceivable>();
  const cur = new Map<Currency, { currency: Currency; amountMinor: number; baseMinor: number | null }>();
  let total = 0, overdue = 0, withoutRate = 0;
  for (const x of items) {
    const v = x.outstandingBaseMinor;
    const c = cur.get(x.invoice.currency) ?? cur.set(x.invoice.currency, { currency: x.invoice.currency, amountMinor: 0, baseMinor: 0 }).get(x.invoice.currency)!;
    c.amountMinor += x.outstandingMinor;
    c.baseMinor = v === null || c.baseMinor === null ? null : c.baseMinor + v;
    if (v === null) { withoutRate++; continue; }
    const id = x.invoice.customerId ?? "";
    const h = cust.get(id) ?? cust.set(id, { id, name: line(snap, x).party, buckets: empty(), totalMinor: 0, overdueMinor: 0, maxDays: 0, avgDelayDays: null, paidInvoices: 0 }).get(id)!;
    const b = agingBucket(x.daysOverdue);
    aging[b] += v; h.buckets[b] += v; h.totalMinor += v; total += v;
    if (x.daysOverdue > 0) { h.overdueMinor += v; overdue += v; h.maxDays = Math.max(h.maxDays, x.daysOverdue); }
  }
  for (const h of cust.values()) { const b = customerPaymentBehavior(ctx, h.id); h.avgDelayDays = b.avgDelayDays; h.paidInvoices = b.paidInvoices; }

  const since = addDays(date, -89);
  const sales = snap.invoices.filter((i) => i.kind === "receivable" && i.status !== "void" && i.status !== "draft" && i.issueDate <= date);
  const covered = sales.some((i) => i.issueDate <= since);
  const sold = sales.filter((i) => i.issueDate >= since).reduce((s, i) => s + (toBase(ctx, i.totalMinor, i.currency, i.issueDate, i.id) ?? 0), 0);
  return {
    totalMinor: total, overdueMinor: overdue, count: items.length, overdueCount: items.filter((x) => x.daysOverdue > 0).length, aging,
    customers: [...cust.values()].sort((a, b) => b.overdueMinor - a.overdueMinor || b.totalMinor - a.totalMinor),
    overdue: items.filter((x) => x.daysOverdue > 0).sort((a, b) => b.daysOverdue - a.daysOverdue).map((x) => line(snap, x)),
    byCurrency: [...cur.values()].sort((a, b) => (b.baseMinor ?? 0) - (a.baseMinor ?? 0)),
    dsoDays: covered && sold > 0 ? Math.round((total / sold) * 90) : null, withoutRate,
  };
}

/** Open invoices falling due in the `days` after `date` (overdue ones are excluded). */
export function dueWithin(ws: Workspace, kind: "receivable" | "payable", date: ISODate, days: number): InvoiceLine[] {
  const snap = snapshot(ws, date);
  return openItems(makeCtx(snap), kind).filter((x) => x.daysOverdue <= 0 && x.daysOverdue >= -days).sort((a, b) => b.daysOverdue - a.daysOverdue).map((x) => line(snap, x));
}

/** Invoices issued in the period, in base currency. */
export function invoiced(ctx: Ctx, kind: "receivable" | "payable", start: ISODate, end: ISODate): { totalMinor: number; count: number } {
  const xs = ctx.ws.invoices.filter((i) => i.kind === kind && i.status !== "void" && i.status !== "draft" && i.issueDate >= start && i.issueDate <= end);
  return { totalMinor: xs.reduce((s, i) => s + (toBase(ctx, i.totalMinor, i.currency, i.issueDate, i.id) ?? 0), 0), count: xs.length };
}

/** Collections (inflows linked to a customer) in the period, largest first. */
export function topCustomers(ws: Workspace, start: ISODate, end: ISODate): { name: string; amountMinor: number }[] {
  const ctx = makeCtx(ws);
  const m = new Map<string, number>();
  for (const t of ws.transactions) if (t.direction === "inflow" && t.customerId && t.bookedOn >= start && t.bookedOn <= end) m.set(t.customerId, (m.get(t.customerId) ?? 0) + (toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id) ?? 0));
  return [...m].map(([id, amountMinor]) => ({ name: ws.customers.find((c) => c.id === id)?.name ?? "—", amountMinor })).sort((a, b) => b.amountMinor - a.amountMinor);
}

export interface Movement { id: string; date: ISODate; label: string; category: string; direction: "inflow" | "outflow"; amountMinor: number; currency: Currency; baseMinor: number | null }
export function largestMovements(ws: Workspace, start: ISODate, end: ISODate, n: number): Movement[] {
  const ctx = makeCtx(ws);
  return ws.transactions.filter((t) => t.bookedOn >= start && t.bookedOn <= end)
    .map((t) => ({ id: t.id, date: t.bookedOn, label: t.counterparty ?? t.description ?? "—", category: t.category, direction: t.direction, amountMinor: t.amountMinor, currency: t.currency, baseMinor: toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id) }))
    .sort((a, b) => (b.baseMinor ?? 0) - (a.baseMinor ?? 0)).slice(0, n);
}

// ------------------------------------------------------------------ the whole picture

export interface ReportData {
  ws: Workspace; period: Period;
  /** Comparison period; null when the records do not cover it from its first day. */
  previous: Period | null;
  coverage: Coverage;
  statement: CashStatement; previousStatement: CashStatement | null;
  kpis: Kpis; hasCash: boolean;
  ar: Receivables; previousAr: Receivables | null; hasInvoices: boolean;
  risks: Risk[]; score: number; previousScore: number | null;
  /** Projections start from the end of the period; null when no cash balance is known. */
  baseline: Projection | null; pessimistic: Projection | null; optimistic: Projection | null;
  collections: CollectionItem[];
  /** Whole weeks of bank records behind the projections. */
  historyWeeks: number;
}

export function buildReport(ws: Workspace, period: Period): ReportData {
  const snap = snapshot(ws, period.end);
  const first = firstRecordDate(ws);
  const prev = previousPeriod(period);
  const previous = first !== null && first <= prev.start ? prev : null;
  const statement = cashStatement(ws, period.start, period.end);
  const hasCash = statement.closingMinor !== null;
  const baseline = hasCash ? project(snap) : null;
  // Without a known cash balance the projection rules would compare against an invented zero.
  const risks = detectRisks(snap, baseline ?? undefined).filter((r) => hasCash || (r.ruleKey !== "cash_shortage" && r.ruleKey !== "fx_exposure"));
  const prevSnap = previous ? snapshot(ws, previous.end) : null;
  return {
    ws, period, previous, coverage: coverage(ws, period),
    statement, previousStatement: previous ? cashStatement(ws, previous.start, previous.end) : null,
    kpis: computeKpis(makeCtx(snap)), hasCash,
    ar: receivables(ws, period.end), previousAr: previous ? receivables(ws, previous.end) : null,
    hasInvoices: ws.invoices.some((i) => i.status !== "void" && i.status !== "draft" && i.issueDate <= period.end),
    risks, score: riskScore(risks), previousScore: prevSnap?.accounts.length ? riskScore(detectRisks(prevSnap)) : null,
    baseline, pessimistic: hasCash ? project(snap, PRESETS.pessimistic) : null, optimistic: hasCash ? project(snap, PRESETS.optimistic) : null,
    collections: prioritizeCollections(snap, baseline?.minBalance ?? null),
    historyWeeks: weeklyActualNet(snap).length,
  };
}
