/**
 * Explainable rule-based risk engine.
 * `confidence` is only set when a statistic backs it (e.g. a customer's
 * historical late-payment share); otherwise it is null — heuristic rules
 * never pretend to be ML probabilities.
 */
import { customerPaymentBehavior, completeMonths, makeCtx, openItems, toBase, type Ctx } from "../finance/engine";
import { diffDays, addDays } from "../finance/dates";
import { project, type Projection } from "../finance/twin";
import type { EvidenceRef, Workspace } from "../finance/types";
import { evaluatePromises, promiseRecord } from "../collections/promises";
import { openBroken } from "../collections/today";

export type Severity = "low" | "medium" | "high" | "critical";

export interface Risk {
  id: string;
  ruleKey: string;
  titleKey: string;
  titleParams: Record<string, string | number>;
  severity: Severity;
  confidence: number | null;
  confidenceBasis: string | null;
  impactMinor: number | null;
  detectedAt: string;
  /** English text, stored with the risk register. The UI renders `facts` in the reader's language (risk/text.ts). */
  explanation: string;
  mitigation: string;
  facts: Record<string, string | number | null>;
  method: string;
  evidence: EvidenceRef[];
  status: "open";
}

const sevRank: Record<Severity, number> = { low: 1, medium: 2, high: 3, critical: 4 };

/** `p`: the baseline projection of the same workspace, when the caller has it already. */
export function detectRisks(ws: Workspace, p: Projection = project(ws)): Risk[] {
  const ctx = makeCtx(ws);
  const risks: Risk[] = [];
  const now = ws.asOf;
  const push = (r: Omit<Risk, "detectedAt" | "status" | "id">) => risks.push({ ...r, id: `${r.ruleKey}:${risks.length}`, detectedAt: now, status: "open" });

  // R1 — projected cash shortage
  if (p.firstNegativeWeek !== null || p.minBalance < p.openingBalance * 0.25) {
    const neg = p.firstNegativeWeek !== null;
    push({
      ruleKey: "cash_shortage", titleKey: neg ? "risk.cashShortage" : "risk.lowCash",
      titleParams: { week: p.firstNegativeWeek ?? p.minBalanceWeek },
      severity: neg ? (p.firstNegativeWeek! <= 4 ? "critical" : "high") : "medium",
      confidence: null, confidenceBasis: null,
      impactMinor: Math.min(0, p.minBalance) || p.minBalance,
      facts: { minWeek: p.minBalanceWeek, minMinor: p.minBalance, negWeek: p.firstNegativeWeek },
      explanation: `13-week baseline projection reaches its minimum balance in week ${p.minBalanceWeek}. ${neg ? `Balance turns negative in week ${p.firstNegativeWeek}.` : "Balance falls below 25% of today's cash."}`,
      mitigation: "Prioritise collection of overdue receivables, review timing of large payables, and test financing options in the Scenario Simulator.",
      method: p.method, evidence: p.evidence.slice(0, 12),
    });
  }

  // R2 — late payers with overdue balance (confidence = historical late share)
  const overdue = openItems(ctx, "receivable").filter((x) => x.daysOverdue > 0);
  const byCustomer = new Map<string, typeof overdue>();
  for (const x of overdue) (byCustomer.get(x.invoice.customerId!) ?? byCustomer.set(x.invoice.customerId!, []).get(x.invoice.customerId!)!).push(x);
  const arTotal = openItems(ctx, "receivable").reduce((s, x) => s + (x.outstandingBaseMinor ?? 0), 0) || 1;
  for (const [cid, items] of byCustomer) {
    const cust = ws.customers.find((c) => c.id === cid);
    const amt = items.reduce((s, x) => s + (x.outstandingBaseMinor ?? 0), 0);
    const beh = customerPaymentBehavior(ctx, cid);
    const maxOver = Math.max(...items.map((x) => x.daysOverdue));
    const share = amt / arTotal;
    const severity: Severity = maxOver > 60 || share > 0.2 ? "high" : maxOver > 30 ? "medium" : "low";
    push({
      ruleKey: "late_payment", titleKey: "risk.latePayment", titleParams: { customer: cust?.name ?? "?", days: maxOver },
      severity,
      confidence: beh.paidInvoices >= 3 ? Math.round((beh.lateShare ?? 0) * 100) / 100 : null,
      confidenceBasis: beh.paidInvoices >= 3 ? `share of ${beh.paidInvoices} past invoices paid late` : null,
      impactMinor: -amt,
      facts: { count: items.length, days: maxOver, sharePct: share, avgDelayNum: beh.avgDelayDays, paidInvoices: beh.paidInvoices },
      explanation: `${items.length} invoice(s) overdue, up to ${maxOver} days, representing ${(share * 100).toFixed(1)}% of open receivables.${beh.avgDelayDays !== null ? ` Historical average delay: ${beh.avgDelayDays} days.` : ""}`,
      mitigation: "Contact the customer's AP team, confirm payment date, and consider pausing further credit until settled. Draft reminders require human approval.",
      method: "rule: overdue receivables grouped by customer; severity by age & AR share",
      evidence: [...items.map((x): EvidenceRef => ({ table: "invoices", id: x.invoice.id, label: x.invoice.number, detail: `${x.daysOverdue}d overdue` })), ...beh.evidence.slice(-4)],
    });
  }

  // R9 — a promise to pay was not kept and the invoice is still open. One finding per customer.
  const views = evaluatePromises(ws), lost = new Map<string, typeof views>();
  for (const v of openBroken(ws, views)) lost.set(v.promise.customerId, [...(lost.get(v.promise.customerId) ?? []), v]);
  for (const [cid, vs] of lost) {
    const customer = ws.customers.find((c) => c.id === cid)?.name ?? "?", newest = vs[vs.length - 1].promise, record = promiseRecord(views, cid);
    const missing = vs.reduce((s, v) => s + (toBase(ctx, v.remainingMinor, v.promise.currency, now, v.promise.id) ?? 0), 0);
    push({
      ruleKey: "broken_promise", titleKey: "risk.brokenPromise", titleParams: { customer }, severity: record.broken > 1 || missing / arTotal > 0.2 ? "high" : "medium",
      confidence: null, confidenceBasis: null, impactMinor: -missing,
      facts: { customer, count: vs.length, promisedDate: newest.promisedOn, missingMinor: missing, broken: record.broken, finished: record.finished },
      explanation: `${customer} promised payment by ${newest.promisedOn} and ${(missing / 100).toFixed(0)} ${ctx.base} did not arrive. Broken so far: ${record.broken} of ${record.finished} finished promises.`,
      mitigation: "Call the customer, ask for a new date in writing, and leave the amount out of cash plans until then.",
      method: "rule: a promise to pay whose date and 3 days of grace passed without the full amount, on a still open invoice",
      evidence: vs.flatMap((v): EvidenceRef[] => [{ table: "payment_promises", id: v.promise.id, label: v.invoice.number, detail: `promised ${v.promise.promisedOn}` }, { table: "invoices", id: v.invoice.id, label: v.invoice.number }]),
    });
  }

  // R3 — customer concentration (trailing 12m collections)
  const yearAgo = addDays(now, -365);
  const rev = new Map<string, number>(); let revTotal = 0;
  for (const t of ws.transactions) {
    if (t.direction !== "inflow" || !t.customerId || t.bookedOn <= yearAgo || t.bookedOn > now) continue;
    const v = toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id) ?? 0;
    rev.set(t.customerId, (rev.get(t.customerId) ?? 0) + v); revTotal += v;
  }
  for (const [cid, v] of rev) {
    const share = v / (revTotal || 1);
    if (share < 0.25) continue;
    const cust = ws.customers.find((c) => c.id === cid);
    push({
      ruleKey: "concentration", titleKey: "risk.concentration", titleParams: { customer: cust?.name ?? "?", pct: Math.round(share * 100) },
      severity: share > 0.4 ? "high" : "medium", confidence: null, confidenceBasis: null, impactMinor: -v,
      facts: { customer: cust?.name ?? "?", sharePct: share },
      explanation: `${cust?.name} accounts for ${(share * 100).toFixed(1)}% of collections over the last 12 months.`,
      mitigation: "Diversify revenue; review contract renewal dates and termination clauses.",
      method: "rule: customer share of trailing-12m collections ≥ 25%",
      evidence: [{ table: "customers", id: cid, label: cust?.name ?? cid }],
    });
  }

  // R4 — expense anomaly per category (latest complete month vs prior 6, z-score)
  const months = completeMonths(ctx, 7).map((m) => m.month);
  const target = months[months.length - 1]; // last complete month
  // Only months the data actually covers count as history — months before the
  // first transaction are "unknown", not "zero spend".
  const firstMonth = ws.transactions.reduce((m, t) => (t.bookedOn.slice(0, 7) < m ? t.bookedOn.slice(0, 7) : m), "9999-99");
  const prior = months.slice(0, -1).filter((m) => m >= firstMonth);
  const catMonth = new Map<string, Map<string, number>>();
  const catTx = new Map<string, EvidenceRef[]>();
  for (const t of ws.transactions) {
    if (t.direction !== "outflow") continue;
    const m = t.bookedOn.slice(0, 7);
    if (m !== target && !prior.includes(m)) continue;
    const v = toBase(ctx, t.amountMinor, t.currency, t.bookedOn, t.id) ?? 0;
    const cm = catMonth.get(t.category) ?? catMonth.set(t.category, new Map()).get(t.category)!;
    cm.set(m, (cm.get(m) ?? 0) + v);
    if (m === target) (catTx.get(t.category) ?? catTx.set(t.category, []).get(t.category)!).push({ table: "transactions", id: t.id, label: t.counterparty ?? t.category, detail: t.bookedOn });
  }
  for (const [cat, cm] of prior.length >= 2 ? catMonth : new Map<string, Map<string, number>>()) {
    const hist = prior.map((m) => cm.get(m) ?? 0);
    const mean = hist.reduce((a, b) => a + b, 0) / hist.length;
    const sd = Math.sqrt(hist.reduce((s, x) => s + (x - mean) ** 2, 0) / hist.length);
    const cur = cm.get(target) ?? 0;
    if (mean <= 0 || cur <= mean * 1.3) continue;
    const z = sd > 0 ? (cur - mean) / sd : Infinity;
    if (z < 2.5) continue;
    push({
      ruleKey: "expense_anomaly", titleKey: "risk.expenseAnomaly", titleParams: { category: cat, pct: Math.round((cur / mean - 1) * 100), months: hist.length },
      severity: cur > mean * 2 ? "high" : "medium", confidence: null, confidenceBasis: null, impactMinor: -(cur - Math.round(mean)),
      facts: { category: cat, targetMonth: target, currentMinor: cur, averageMinor: Math.round(mean), months: hist.length },
      explanation: `${cat} spend in ${target} was ${(cur / 100).toFixed(0)} vs a ${hist.length}-month average of ${(mean / 100).toFixed(0)} (z=${Number.isFinite(z) ? z.toFixed(1) : "∞"}).`,
      mitigation: "Review the transactions below for one-off or erroneous charges and confirm budget owner approval.",
      method: `statistical: z-score of monthly category spend vs ${hist.length} prior covered months (min 2; z ≥ 2.5 and +30%)`,
      evidence: catTx.get(cat) ?? [],
    });
  }

  // R5 — currency exposure (open AR+AP in non-base currencies)
  const exp = new Map<string, number>();
  for (const x of [...openItems(ctx, "receivable"), ...openItems(ctx, "payable")]) {
    if (x.invoice.currency === ctx.base) continue;
    const v = (x.outstandingBaseMinor ?? 0) * (x.invoice.kind === "receivable" ? 1 : -1);
    exp.set(x.invoice.currency, (exp.get(x.invoice.currency) ?? 0) + v);
  }
  for (const [cur, net] of exp) {
    if (Math.abs(net) < 0.1 * Math.max(1, Math.abs(p.openingBalance))) continue;
    push({
      ruleKey: "fx_exposure", titleKey: "risk.fxExposure", titleParams: { currency: cur },
      severity: Math.abs(net) > 0.3 * Math.abs(p.openingBalance) ? "high" : "medium",
      confidence: null, confidenceBasis: null, impactMinor: -Math.round(Math.abs(net) * 0.05),
      facts: { currency: cur, netMinor: net, shockMinor: Math.round(Math.abs(net) * 0.05) },
      explanation: `Net open ${cur} position ≈ ${(net / 100).toFixed(0)} ${ctx.base}. A 5% adverse move changes cash by ≈ ${(Math.abs(net) * 0.05 / 100).toFixed(0)} ${ctx.base}.`,
      mitigation: "Match currency of inflows and outflows where possible; discuss hedging with your bank (MeridianTech does not execute FX).",
      method: "rule: |net open non-base position| ≥ 10% of cash; impact = 5% shock",
      evidence: [...openItems(ctx, "receivable"), ...openItems(ctx, "payable")].filter((x) => x.invoice.currency === cur).slice(0, 10).map((x) => ({ table: "invoices", id: x.invoice.id, label: x.invoice.number })),
    });
  }

  // R6 — supplier payables overdue
  const apOver = openItems(ctx, "payable").filter((x) => x.daysOverdue > 0);
  if (apOver.length) {
    const amt = apOver.reduce((s, x) => s + (x.outstandingBaseMinor ?? 0), 0);
    push({
      ruleKey: "ap_overdue", titleKey: "risk.apOverdue", titleParams: { count: apOver.length },
      severity: apOver.some((x) => x.daysOverdue > 30) ? "medium" : "low", confidence: null, confidenceBasis: null, impactMinor: -amt,
      facts: { count: apOver.length, days: Math.max(...apOver.map((x) => x.daysOverdue)), totalMinor: amt },
      explanation: `${apOver.length} supplier invoice(s) past due, oldest ${Math.max(...apOver.map((x) => diffDays(now, x.invoice.dueDate)))} days.`,
      mitigation: "Agree revised payment dates with suppliers to protect relationships and avoid late fees.",
      method: "rule: payables past due date with outstanding balance",
      evidence: apOver.map((x) => ({ table: "invoices", id: x.invoice.id, label: x.invoice.number, detail: `${x.daysOverdue}d overdue` })),
    });
  }

  // R7 — supplier dependency: one supplier's share of payable invoices issued in the last 12 months
  const since = addDays(now, -365);
  const apRecent = ws.invoices.filter((i) => i.kind === "payable" && i.status !== "void" && i.issueDate >= since && i.issueDate <= now && i.supplierId);
  if (apRecent.length >= 3) {
    const bySup = new Map<string, number>();
    let apSum = 0;
    for (const i of apRecent) {
      const v = toBase(ctx, i.totalMinor, i.currency, i.issueDate, i.id) ?? 0;
      bySup.set(i.supplierId!, (bySup.get(i.supplierId!) ?? 0) + v);
      apSum += v;
    }
    const [sid, top] = [...bySup.entries()].sort((a, b) => b[1] - a[1])[0];
    const share = apSum > 0 ? top / apSum : 0;
    if (share >= 0.4) {
      const sup = ws.suppliers.find((x) => x.id === sid);
      push({
        ruleKey: "supplier_dependency", titleKey: "risk.supplierDependency", titleParams: { supplier: sup?.name ?? "?", pct: Math.round(share * 100) },
        severity: share >= 0.6 ? "high" : "medium", confidence: null, confidenceBasis: null, impactMinor: null,
        facts: { supplier: sup?.name ?? "?", sharePct: share, invoices: apRecent.length, suppliers: bySup.size },
        explanation: `${sup?.name ?? "One supplier"} accounts for ${Math.round(share * 100)}% of payable invoices issued in the last 12 months (${apRecent.length} invoices, ${bySup.size} suppliers).`,
        mitigation: "Identify an alternative supplier for critical inputs and review contract terms, notice periods and price-adjustment clauses.",
        method: "rule: largest supplier share of payable invoice value (base currency, last 12 months, ≥ 3 invoices) ≥ 40%",
        evidence: apRecent.filter((i) => i.supplierId === sid).slice(0, 12).map((i) => ({ table: "invoices", id: i.id, label: i.number, detail: i.issueDate })),
      });
    }
  }

  // R8 — revenue volatility: coefficient of variation of monthly inflows (complete, covered months)
  const covered = completeMonths(ctx, 6).filter((m) => m.month >= firstMonth);
  if (covered.length >= 4) {
    const xs = covered.map((m) => m.inflowMinor);
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const cv = mean > 0 ? Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length) / mean : 0;
    if (cv >= 0.35) {
      const low = covered.reduce((m, x) => (x.inflowMinor < m.inflowMinor ? x : m), covered[0]);
      push({
        ruleKey: "revenue_volatility", titleKey: "risk.revenueVolatility", titleParams: { months: covered.length, cv: Math.round(cv * 100) },
        severity: cv >= 0.6 ? "high" : "medium", confidence: null, confidenceBasis: null, impactMinor: -Math.round(mean - low.inflowMinor),
        facts: { months: covered.length, cvPct: cv, lowMonth: low.month, lowMinor: low.inflowMinor, averageMinor: Math.round(mean) },
        explanation: `Monthly cash inflows over the last ${covered.length} complete months vary by ${Math.round(cv * 100)}% (coefficient of variation). Lowest month ${low.month}: ${(low.inflowMinor / 100).toFixed(0)} vs average ${(mean / 100).toFixed(0)} ${ctx.base}.`,
        mitigation: "Keep a larger cash buffer, align fixed costs with the low months and plan collections around the volatile customers.",
        method: "statistical: coefficient of variation of monthly inflows (≥ 4 covered complete months) ≥ 35%; impact = average − lowest month",
        evidence: ws.transactions.filter((t) => t.direction === "inflow" && t.bookedOn.slice(0, 7) === low.month).slice(0, 10).map((t) => ({ table: "transactions", id: t.id, label: t.counterparty ?? t.category, detail: t.bookedOn })),
      });
    }
  }

  return risks.sort((a, b) => sevRank[b.severity] - sevRank[a.severity] || (a.impactMinor ?? 0) - (b.impactMinor ?? 0));
}

export function riskScore(risks: Risk[]): number {
  // 0 (calm) .. 100 (severe). Transparent additive heuristic, documented in UI.
  const w: Record<Severity, number> = { low: 4, medium: 10, high: 20, critical: 35 };
  return Math.min(100, risks.reduce((s, r) => s + w[r.severity], 0));
}
export type { Ctx };
