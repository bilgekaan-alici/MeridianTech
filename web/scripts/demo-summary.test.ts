// Developer aid: prints demo KPIs (run: npx vitest run scripts/demo-summary.test.ts)
import { it } from "vitest";
import { buildDemoWorkspace } from "../src/lib/data/demo";
import { computeKpis, makeCtx } from "../src/lib/finance/engine";
import { project, PRESETS } from "../src/lib/finance/twin";
import { detectRisks, riskScore } from "../src/lib/risk/engine";

it("prints demo summary", () => {
  const ws = buildDemoWorkspace("2026-12-09");
  const k = computeKpis(makeCtx(ws));
  const f = (n: number) => Math.round(n / 100).toLocaleString("en-US");
  console.log({ cash: f(k.cashMinor), ar: f(k.arOutstandingMinor), ap: f(k.apOutstandingMinor), overdue: f(k.overdueArMinor), burn: f(k.netBurnMinor), gross: f(k.grossBurnMinor), runway: k.runwayMonths, in30: f(k.expectedIn30Minor), out30: f(k.expectedOut30Minor), rev: f(k.revenueLastMonthMinor) });
  for (const [n, a] of Object.entries(PRESETS)) {
    const p = project(ws, a);
    console.log(n, "end", f(p.endingBalance), "min", f(p.minBalance), "w", p.minBalanceWeek, "neg", p.firstNegativeWeek, p.weeks.map((w) => f(w.net)).join(" "));
  }
  const risks = detectRisks(ws);
  console.log("score", riskScore(risks));
  for (const r of risks) console.log(r.severity, r.titleKey, JSON.stringify(r.titleParams), r.confidence);
});
