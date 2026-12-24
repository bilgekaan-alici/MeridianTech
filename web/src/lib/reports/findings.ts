/** Key findings, assumptions and coverage notes. Each one states a computed value; nothing is generated text. */
import { makeCtx } from "../finance/engine";
import { PRESETS } from "../finance/twin";
import { categoryName } from "../categories";
import { riskText } from "../risk/text";
import type { Locale } from "../i18n/dictionaries";
import { dueWithin, invoiced, spending, type ReportData } from "./data";
import type { ReportKind } from "./period";
import type { ReportText } from "./text";

export type Tone = "good" | "bad" | "warn" | "info";
export type Params = Record<string, string | number | null>;
export interface Finding { key: keyof ReportText["f"]; params: Params; tone: Tone }
export interface Note<K> { key: K; params: Params }

type F = Finding[];
const add = (out: F, key: Finding["key"], params: Params = {}, tone: Tone = "info") => { out.push({ key, params, tone }); };

function cash(d: ReportData, out: F) {
  const now = d.statement.closingMinor, before = d.previousStatement?.closingMinor ?? null;
  if (now === null) return add(out, "noBalance", {}, "warn");
  if (before === null) return add(out, "cashLevel", { cashMinor: now });
  const delta = now - before;
  add(out, delta > 0 ? "cashUp" : delta < 0 ? "cashDown" : "cashFlat", { deltaMinor: Math.abs(delta), cashMinor: now }, delta > 0 ? "good" : delta < 0 ? "bad" : "info");
}

function flows(d: ReportData, out: F, compare: boolean) {
  const s = d.statement;
  if (!s.count) return add(out, "noMovement", {}, "warn");
  add(out, "flows", { inMinor: s.inflowMinor, outMinor: s.outflowMinor, netMinor: s.netMinor }, s.netMinor < 0 ? "warn" : "good");
  if (!compare || !d.previousStatement?.count) return;
  const delta = s.netMinor - d.previousStatement.netMinor;
  if (delta) add(out, delta > 0 ? "netBetter" : "netWorse", { deltaMinor: Math.abs(delta) }, delta > 0 ? "good" : "bad");
}

function runway(d: ReportData, out: F) {
  if (!d.hasCash) return;
  const k = d.kpis;
  if (!k.burnMonths) return add(out, "runwayUnknown", {}, "warn");
  if (k.runwayMonths === null) return add(out, "noBurn", { months: k.burnMonths }, "good");
  add(out, "runway", { months: k.burnMonths, runwayNum: k.runwayMonths }, k.runwayMonths < 6 ? "bad" : "info");
}

function outlook(d: ReportData, out: F, stress: boolean) {
  const b = d.baseline, p = d.pessimistic;
  if (!b || !p || !d.coverage.txTotal) return;
  if (b.firstNegativeWeek !== null) add(out, "forecastNeg", { weekDate: b.weeks[b.firstNegativeWeek - 1].weekStart }, "bad");
  else if (b.minBalanceWeek === 0) add(out, "forecastOk", {}, "good");
  else add(out, "forecastLow", { minMinor: b.minBalance, weekDate: b.weeks[b.minBalanceWeek - 1].weekStart });
  if (!stress) return;
  if (p.firstNegativeWeek !== null) add(out, "stressNeg", { weekDate: p.weeks[p.firstNegativeWeek - 1].weekStart }, "bad");
  else add(out, "stress", { endMinor: p.endingBalance });
}

function overdue(d: ReportData, out: F) {
  if (!d.coverage.receivables) return add(out, "noInvoices", {}, "warn");
  if (!d.ar.overdueCount) return add(out, "noOverdue", {}, "good");
  add(out, "overdue", { overdueMinor: d.ar.overdueMinor, sharePct: d.ar.totalMinor ? d.ar.overdueMinor / d.ar.totalMinor : null, count: d.ar.overdueCount }, "warn");
}

function riskCount(d: ReportData, out: F) {
  if (!d.risks.length) return add(out, "noRisks", {}, "good");
  const severe = d.risks.filter((r) => r.severity === "high" || r.severity === "critical").length;
  add(out, severe ? "risks" : "risksMild", { count: d.risks.length, severe }, severe ? "bad" : "warn");
}

export function findings(kind: ReportKind, d: ReportData, locale: Locale): Finding[] {
  const out: F = [];
  const spend = spending(d.statement);
  const base = d.ws.organization.baseCurrency;
  switch (kind) {
    case "weekly": {
      cash(d, out); flows(d, out, false);
      const sum = (k: "receivable" | "payable") => dueWithin(d.ws, k, d.period.end, 7).reduce((s, x) => s + (x.baseMinor ?? 0), 0);
      const inMinor = sum("receivable"), outMinor = sum("payable");
      if (d.hasInvoices) add(out, inMinor && outMinor ? "due" : inMinor ? "dueIn" : outMinor ? "dueOut" : "dueNone", { inMinor, outMinor });
      outlook(d, out, false); overdue(d, out); riskCount(d, out);
      break;
    }
    case "monthly": {
      cash(d, out); flows(d, out, true);
      const total = spend.reduce((s, x) => s + x.amountMinor, 0);
      if (spend.length) add(out, "topSpend", { category: categoryName(spend[0].category, locale), totalMinor: spend[0].amountMinor, sharePct: spend[0].amountMinor / total });
      if (d.previousStatement) {
        const before = new Map(spending(d.previousStatement).map((x) => [x.category, x.amountMinor]));
        const up = spend.map((x) => ({ ...x, delta: x.amountMinor - (before.get(x.category) ?? 0) })).sort((a, b) => b.delta - a.delta)[0];
        if (up && up.delta > 0) add(out, "spendUp", { category: categoryName(up.category, locale), deltaMinor: up.delta }, "warn");
      }
      const bill = invoiced(makeCtx(d.ws), "receivable", d.period.start, d.period.end);
      if (bill.count) add(out, "billed", { count: bill.count, totalMinor: bill.totalMinor });
      runway(d, out); overdue(d, out); riskCount(d, out);
      break;
    }
    case "cash-flow": {
      cash(d, out); flows(d, out, true);
      const op = d.statement.sections.find((s) => s.cls === "operating");
      if (op) add(out, "operating", { netMinor: op.netMinor }, op.netMinor < 0 ? "warn" : "good");
      if (d.coverage.foreignCurrencies.length && d.statement.fxEffectMinor && !d.statement.unconverted) add(out, "fx", { deltaMinor: d.statement.fxEffectMinor });
      if (d.coverage.offBalance) add(out, "offBalance", { count: d.coverage.offBalance }, "warn");
      break;
    }
    case "receivables": {
      overdue(d, out);
      if (!d.coverage.receivables) break;
      if (d.previousAr) { const x = d.ar.overdueMinor - d.previousAr.overdueMinor; if (x) add(out, x > 0 ? "overdueUp" : "overdueDown", { deltaMinor: Math.abs(x) }, x > 0 ? "bad" : "good"); }
      if (d.ar.aging["90+"]) add(out, "over90", { totalMinor: d.ar.aging["90+"] }, "bad");
      const top = [...d.ar.customers].sort((a, b) => b.totalMinor - a.totalMinor)[0];
      if (top && d.ar.totalMinor) add(out, "topDebtor", { customer: top.name, totalMinor: top.totalMinor, sharePct: top.totalMinor / d.ar.totalMinor });
      if (d.ar.dsoDays !== null) add(out, "dso", { days: d.ar.dsoDays });
      break;
    }
    case "risk": {
      riskCount(d, out);
      if (d.previousScore !== null) { const x = d.score - d.previousScore; if (x) add(out, x > 0 ? "scoreUp" : "scoreDown", { delta: Math.abs(x) }, x > 0 ? "bad" : "good"); }
      const top = d.risks.filter((r) => r.impactMinor !== null).sort((a, b) => Math.abs(b.impactMinor!) - Math.abs(a.impactMinor!))[0];
      if (top) add(out, "topRisk", { title: riskText(top, base, locale).title, impactMinor: Math.abs(top.impactMinor!) }, "warn");
      outlook(d, out, true);
      break;
    }
    case "board": cash(d, out); flows(d, out, true); runway(d, out); outlook(d, out, true); overdue(d, out); riskCount(d, out); break;
  }
  return out;
}

export function assumptions(kind: ReportKind, d: ReportData): Note<keyof ReportText["a"]>[] {
  const keys: (keyof ReportText["a"])[] = ["snapshot"];
  if (d.period.partial && d.previous) keys.push("partial");
  if (kind === "cash-flow") keys.push("statement", "classes");
  if (kind !== "cash-flow" && kind !== "receivables" && d.baseline) keys.push("forecast");
  if ((kind === "weekly" || kind === "risk" || kind === "board") && d.pessimistic) keys.push("pessimistic");
  if ((kind === "monthly" || kind === "board") && d.hasCash) keys.push("runway");
  if (kind === "receivables") keys.push("dso");
  if ((kind === "receivables" || kind === "weekly") && d.collections.length) keys.push("priority");
  if (kind === "risk") keys.push("score");
  if (kind !== "cash-flow" && kind !== "receivables") keys.push("rules");
  if (d.coverage.foreignCurrencies.length) keys.push("fx");
  const p = PRESETS.pessimistic, o = PRESETS.optimistic;
  const params = { revNum: Math.abs(p.revenueChangePct), expNum: p.expenseChangePct, delayNum: p.customerDelayDays, optRevNum: o.revenueChangePct, optExpNum: Math.abs(o.expenseChangePct) };
  return keys.map((key) => ({ key, params }));
}

export function coverageNotes(d: ReportData): Note<keyof ReportText["c"]>[] {
  const c = d.coverage, out: Note<keyof ReportText["c"]>[] = [];
  const n = (key: keyof ReportText["c"], params: Params = {}) => out.push({ key, params });
  if (c.txTotal) n("tx", { inPeriod: c.txInPeriod, total: c.txTotal, firstDate: c.firstTx, lastDate: c.lastTx }); else n("noTx");
  if (c.txTotal && c.startsBeforeRecords && d.period.grain !== "date") n("before");
  if (c.staleDays !== null && c.staleDays > 7) n("stale", { days: c.staleDays });
  n("inv", { ar: c.receivables, ap: c.payables, pay: c.payments });
  if (!d.hasInvoices) n("noInvoices");
  if (c.voided) n("voided", { n: c.voided });
  if (c.accounts) n("accounts", { n: c.accounts, fromDate: c.balanceKnownFrom }); else n("noAccounts");
  if (c.offBalance) n("off", { n: c.offBalance });
  if (c.transfers) n("transfers", { n: c.transfers });
  if (c.uncategorized) n("uncategorized", { n: c.uncategorized });
  if (!c.foreignCurrencies.length) n("single", { cur: d.ws.organization.baseCurrency });
  else if (c.lastRate) n("fx", { list: c.foreignCurrencies.join(", "), sources: c.rateSources.join(", "), rateDate: c.lastRate });
  else n("fxMissing", { list: c.foreignCurrencies.join(", ") });
  if (c.simulatedFx) n("simulated");
  const unconverted = Math.max(d.kpis.unconvertedRecords, d.statement.unconverted, d.ar.withoutRate);
  if (unconverted) n("unconverted", { n: unconverted });
  return out;
}
