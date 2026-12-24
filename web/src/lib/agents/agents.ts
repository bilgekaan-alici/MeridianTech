/**
 * Tool-based CFO agents.
 * - Tools are the ONLY way an agent reads data; each returns JSON + evidence.
 * - No tool can write financial data, move money or contact third parties.
 * - This file writes the narrative from fixed templates. With a language model
 *   configured and allowed, llm-run.ts writes it instead, from the same engine.
 */
import { aging, computeKpis, customerPaymentBehavior, makeCtx, openItems } from "../finance/engine";
import { project, PRESETS, type ScenarioAssumptions } from "../finance/twin";
import { detectRisks } from "../risk/engine";
import { riskText } from "../risk/text";
import { date, money } from "../format";
import { evaluatePromises } from "../collections/promises";
import type { Currency, EvidenceRef, Workspace } from "../finance/types";
import type { Narrative, RawNarrative } from "./narrate";

export type ToolName = "get_kpis" | "get_forecast" | "get_receivables_aging" | "get_customer_payment_stats" | "get_promises" | "run_risk_engine" | "run_scenario";

interface ToolResult { data: unknown; evidence: EvidenceRef[] }

const TOOLS: Record<ToolName, (ws: Workspace, args?: unknown) => ToolResult> = {
  get_kpis: (ws) => ({ data: computeKpis(makeCtx(ws)), evidence: ws.accounts.map((a) => ({ table: "financial_accounts", id: a.id, label: a.name })) }),
  get_forecast: (ws) => { const p = project(ws); return { data: p, evidence: p.evidence }; },
  get_receivables_aging: (ws) => {
    const ctx = makeCtx(ws);
    const items = openItems(ctx, "receivable");
    return { data: { buckets: aging(ctx, "receivable"), items: items.map((x) => ({ number: x.invoice.number, customerId: x.invoice.customerId, daysOverdue: x.daysOverdue, outstandingBaseMinor: x.outstandingBaseMinor })) }, evidence: items.filter((x) => x.daysOverdue > 0).map((x) => ({ table: "invoices", id: x.invoice.id, label: x.invoice.number, detail: `${x.daysOverdue}d overdue` })) };
  },
  get_customer_payment_stats: (ws) => {
    const ctx = makeCtx(ws);
    const stats = ws.customers.map((c) => ({ customer: c.name, ...customerPaymentBehavior(ctx, c.id) }));
    return { data: stats.map((s) => ({ ...s, evidence: undefined })), evidence: stats.flatMap((s) => s.evidence.slice(-2)) };
  },
  get_promises: (ws) => {
    const v = evaluatePromises(ws);
    return { data: v.map((x) => ({ number: x.invoice.number, customerId: x.promise.customerId, status: x.status, broken: x.broken, promisedOn: x.promise.promisedOn, remainingMinor: x.remainingMinor, currency: x.promise.currency })), evidence: v.filter((x) => x.broken || x.inForce).map((x) => ({ table: "payment_promises", id: x.promise.id, label: x.invoice.number, detail: `promised ${x.promise.promisedOn}` })) };
  },
  run_risk_engine: (ws) => { const r = detectRisks(ws); return { data: r, evidence: r.flatMap((x) => x.evidence.slice(0, 3)) }; },
  run_scenario: (ws, args) => { const a = (args as ScenarioAssumptions) ?? PRESETS.pessimistic; const p = project(ws, a); return { data: p, evidence: p.evidence.slice(0, 10) }; },
};

export interface AgentDef { key: string; name: { en: string; tr: string }; responsibility: { en: string; tr: string }; tools: ToolName[] }

export const AGENTS: AgentDef[] = [
  { key: "cfo", name: { en: "CFO Agent", tr: "CFO Ajanı" }, responsibility: { en: "Overall position, priorities and the decisions to prepare. Answers questions.", tr: "Genel durum, öncelikler ve hazırlanması gereken kararlar. Soruları yanıtlar." }, tools: ["get_kpis", "get_forecast", "get_receivables_aging", "run_risk_engine", "run_scenario"] },
  { key: "liquidity", name: { en: "Liquidity Agent", tr: "Likidite Ajanı" }, responsibility: { en: "Monitors cash position, runway and upcoming liquidity gaps.", tr: "Nakit pozisyonunu, runway'i ve yaklaşan likidite açıklarını izler." }, tools: ["get_kpis", "get_forecast"] },
  { key: "collections", name: { en: "Collections Agent", tr: "Tahsilat Ajanı" }, responsibility: { en: "Prioritises overdue receivables using historical payment behavior.", tr: "Vadesi geçmiş alacakları geçmiş ödeme davranışına göre önceliklendirir." }, tools: ["get_promises", "get_receivables_aging", "get_customer_payment_stats"] },
  { key: "risk", name: { en: "Risk Agent", tr: "Risk Ajanı" }, responsibility: { en: "Surfaces emerging financial risks with evidence.", tr: "Ortaya çıkan finansal riskleri kanıtlarıyla gösterir." }, tools: ["run_risk_engine"] },
  { key: "forecast", name: { en: "Forecast Agent", tr: "Tahmin Ajanı" }, responsibility: { en: "Explains the 13-week forecast and its drivers.", tr: "13 haftalık tahmini ve sürücülerini açıklar." }, tools: ["get_forecast"] },
  { key: "analyst", name: { en: "Financial Analyst Agent", tr: "Finansal Analist Ajanı" }, responsibility: { en: "Summarises company data and answers questions about it.", tr: "Şirket verilerini özetler ve sorularını yanıtlar." }, tools: ["get_kpis", "run_risk_engine", "get_receivables_aging"] },
  { key: "scenario", name: { en: "Scenario Agent", tr: "Senaryo Ajanı" }, responsibility: { en: "Stress-tests the pessimistic preset against baseline.", tr: "Kötümser senaryoyu temel senaryoya karşı stres testine tabi tutar." }, tools: ["run_scenario", "get_forecast"] },
];

export interface AgentOutput {
  agent: string;
  findings: string[];
  recommendations: { text: string; requiresApproval: boolean }[];
  evidence: EvidenceRef[];
  toolCalls: { tool: ToolName; at: string; ok: boolean }[];
  verified: boolean;
  generatedAt: string;
  narrativeMode: "template" | "llm";
  /** Set when a language model wrote the narrative: what it was given, its checked statements and its raw reply. */
  llm?: { model: string; hash: string; narrative: Narrative; facts: { id: string; kind: string; text: string }[]; raw?: RawNarrative };
}

const SEVERITY_TR: Record<string, string> = { low: "düşük", medium: "orta", high: "yüksek", critical: "kritik" };

export function runAgent(key: string, ws: Workspace, locale: "en" | "tr" = "en"): AgentOutput {
  const def = AGENTS.find((a) => a.key === key);
  if (!def) throw new Error("unknown_agent");
  const calls: AgentOutput["toolCalls"] = [];
  const results = new Map<ToolName, ToolResult>();
  for (const t of def.tools) {
    try { results.set(t, TOOLS[t](ws)); calls.push({ tool: t, at: new Date().toISOString(), ok: true }); }
    catch { calls.push({ tool: t, at: new Date().toISOString(), ok: false }); }
  }
  const cur = ws.organization.baseCurrency;
  const m = (v: number | null) => money(v, cur, locale);
  const tr = locale === "tr";
  const f: string[] = []; const recs: AgentOutput["recommendations"] = [];
  const kpis = results.get("get_kpis")?.data as ReturnType<typeof computeKpis> | undefined;
  const fc = results.get("get_forecast")?.data as ReturnType<typeof project> | undefined;

  if ((key === "liquidity" || key === "cfo") && kpis && fc) {
    f.push(tr ? `Nakit pozisyonu ${m(kpis.cashMinor)}; aylık net yakım ${m(kpis.netBurnMinor)}.` : `Cash position is ${m(kpis.cashMinor)}; net monthly burn is ${m(kpis.netBurnMinor)}.`);
    f.push(kpis.runwayMonths === null ? (tr ? "Son 3 tam ayda şirket nakit tüketmedi." : "The company was not burning cash over the last 3 complete months.") : (tr ? `Mevcut yakım hızıyla runway ${kpis.runwayMonths} ay.` : `Runway at current burn is ${kpis.runwayMonths} months.`));
    f.push(tr ? `13 haftalık temel projeksiyonda en düşük bakiye ${m(fc.minBalance)} (hafta ${fc.minBalanceWeek}).` : `Lowest projected balance in the 13-week baseline is ${m(fc.minBalance)} (week ${fc.minBalanceWeek}).`);
    if (kpis.overdueArMinor > 0) recs.push({ text: tr ? `${m(kpis.overdueArMinor)} tutarındaki vadesi geçmiş alacakların tahsilini önceliklendirin.` : `Prioritise collecting ${m(kpis.overdueArMinor)} of overdue receivables.`, requiresApproval: false });
    recs.push({ text: tr ? "Büyük tedarikçi ödemelerinin zamanlamasını Senaryo Simülatörü'nde test edin." : "Test the timing of large supplier payments in the Scenario Simulator.", requiresApproval: false });
  }
  if (key === "collections") {
    const ag = results.get("get_receivables_aging")?.data as { buckets: Record<string, number>; items: { number: string; customerId: string; daysOverdue: number; outstandingBaseMinor: number | null }[] };
    const st = results.get("get_customer_payment_stats")?.data as { customer: string; partyId: string; avgDelayDays: number | null; paidInvoices: number }[];
    const overdue = ag.items.filter((i) => i.daysOverdue > 0).sort((a, b) => (b.outstandingBaseMinor ?? 0) - (a.outstandingBaseMinor ?? 0));
    f.push(tr ? `${overdue.length} vadesi geçmiş fatura; 30+ gün kovası ${m((ag.buckets["31-60"] ?? 0) + (ag.buckets["61-90"] ?? 0) + (ag.buckets["90+"] ?? 0))}.` : `${overdue.length} overdue invoices; 30+ day buckets total ${m((ag.buckets["31-60"] ?? 0) + (ag.buckets["61-90"] ?? 0) + (ag.buckets["90+"] ?? 0))}.`);
    for (const s of [...st].filter((s) => s.avgDelayDays !== null).sort((a, b) => b.avgDelayDays! - a.avgDelayDays!).slice(0, 3)) f.push(tr ? `${s.customer}: ${s.paidInvoices} ödenmiş faturada ortalama ${s.avgDelayDays} gün gecikme.` : `${s.customer}: average ${s.avgDelayDays} days late across ${s.paidInvoices} paid invoices.`);
    const pr = results.get("get_promises")?.data as { number: string; customerId: string; broken: boolean; promisedOn: string; remainingMinor: number; currency: Currency; status: string }[];
    const broken = pr.filter((p) => p.broken && p.remainingMinor > 0), waiting = new Set(pr.filter((p) => p.status === "pending" || p.status === "partial").map((p) => p.number)), disputed = new Set((ws.collections?.disputes ?? []).filter((d) => !d.closedAt).map((d) => ws.invoices.find((x) => x.id === d.invoiceId)?.number));
    for (const p of broken.slice(0, 3)) f.push(tr ? `${ws.customers.find((c) => c.id === p.customerId)?.name ?? "?"} ${p.number} için ${date(p.promisedOn, locale)} tarihli sözünü tutmadı (${money(p.remainingMinor, p.currency, locale)}).` : `${ws.customers.find((c) => c.id === p.customerId)?.name ?? "?"} did not keep the promise for ${p.number} of ${date(p.promisedOn, locale)} (${money(p.remainingMinor, p.currency, locale)}).`);
    for (const i of overdue.filter((x) => !waiting.has(x.number) && !disputed.has(x.number)).slice(0, 3)) {
      const name = ws.customers.find((c) => c.id === i.customerId)?.name ?? "";
      recs.push({ text: tr ? `${name} için ${i.number} faturasına hatırlatma taslağı hazırla (${i.daysOverdue} gün, ${m(i.outstandingBaseMinor)}).` : `Draft a reminder to ${name} for ${i.number} (${i.daysOverdue} days, ${m(i.outstandingBaseMinor)}).`, requiresApproval: true });
    }
  }
  if (key === "risk" || key === "analyst" || key === "cfo") {
    const risks = results.get("run_risk_engine")?.data as ReturnType<typeof detectRisks>;
    if (key === "analyst" && kpis) f.push(tr ? `Nakit ${m(kpis.cashMinor)}, alacak ${m(kpis.arOutstandingMinor)}, borç ${m(kpis.apOutstandingMinor)}.` : `Cash ${m(kpis.cashMinor)}, receivables ${m(kpis.arOutstandingMinor)}, payables ${m(kpis.apOutstandingMinor)}.`);
    const counts = risks.reduce<Record<string, number>>((a, r) => ((a[r.severity] = (a[r.severity] ?? 0) + 1), a), {});
    f.push(tr ? `${risks.length} açık risk: ${Object.entries(counts).map(([k, v]) => `${v} ${SEVERITY_TR[k] ?? k}`).join(", ")}.` : `${risks.length} open risks: ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}.`);
    for (const r of risks.slice(0, 3)) { const x = riskText(r, cur, locale); f.push(`[${tr ? SEVERITY_TR[r.severity] : r.severity}] ${x.explanation}`); recs.push({ text: x.mitigation, requiresApproval: r.ruleKey === "late_payment" }); }
  }
  if (key === "forecast" && fc) {
    const tot = (k: keyof (typeof fc.weeks)[number]) => fc.weeks.reduce((s, w) => s + (w[k] as number), 0);
    f.push(tr ? `13 hafta sonunda öngörülen bakiye ${m(fc.endingBalance)} (başlangıç ${m(fc.openingBalance)}).` : `Projected balance after 13 weeks: ${m(fc.endingBalance)} (opening ${m(fc.openingBalance)}).`);
    f.push(tr ? `Planlı tahsilat ${m(tot("scheduledAR"))}, olağan faturalama ${m(tot("runRateIn"))}, planlı ödeme ${m(tot("scheduledAP"))}, tekrarlayan çıkış ${m(tot("recurringOut"))}.` : `Scheduled collections ${m(tot("scheduledAR"))}, run-rate billing ${m(tot("runRateIn"))}, scheduled payables ${m(tot("scheduledAP"))}, recurring outflows ${m(tot("recurringOut"))}.`);
    f.push(tr ? `Yöntem: ${fc.method}.` : `Method: ${fc.method}.`);
    recs.push({ text: tr ? "Tahmin doğruluğunu Model Değerlendirme ekranında gerçekleşenlerle karşılaştırın." : "Compare forecast accuracy against actuals on the Model Evaluation screen.", requiresApproval: false });
  }
  if (key === "scenario" && fc) {
    const s = results.get("run_scenario")?.data as ReturnType<typeof project>;
    f.push(tr ? `Kötümser varsayımlar (gelir −%15, gider +%10, müşteri gecikmesi +20 gün) dönem sonu bakiyeyi ${m(fc.endingBalance)} → ${m(s.endingBalance)} yapar.` : `Pessimistic assumptions (revenue −15%, expenses +10%, customer delay +20 days) move the ending balance from ${m(fc.endingBalance)} to ${m(s.endingBalance)}.`);
    f.push(s.firstNegativeWeek ? (tr ? `Bu senaryoda nakit ${s.firstNegativeWeek}. haftada eksiye düşer.` : `Cash turns negative in week ${s.firstNegativeWeek} under this scenario.`) : (tr ? `En düşük bakiye ${m(s.minBalance)}; nakit eksiye düşmüyor.` : `Lowest balance ${m(s.minBalance)}; cash stays positive.`));
    recs.push({ text: tr ? "Tampon olarak en düşük bakiye farkı kadar kredi limiti hazırlığını değerlendirin." : "Consider arranging a credit facility at least equal to the downside gap as a buffer.", requiresApproval: true });
  }

  const evidence = [...results.values()].flatMap((r) => r.evidence).slice(0, 25);
  return { agent: key, findings: f, recommendations: recs, evidence, toolCalls: calls, verified: evidence.length > 0, generatedAt: new Date().toISOString(), narrativeMode: "template" };
}
