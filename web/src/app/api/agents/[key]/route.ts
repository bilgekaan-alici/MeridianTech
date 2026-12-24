import { NextResponse } from "next/server";
import { isSameOrigin } from "@/lib/security/origin";
import { AGENTS, runAgent } from "@/lib/agents/agents";
import { getWorkspace } from "@/lib/data/provider";
import { getLocale } from "@/lib/i18n/server";
import { clientKey, rateLimit, userLimit } from "@/lib/ratelimit";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { asJson } from "@/lib/supabase/json";
import { persistableEvidence } from "@/lib/risk/persist";
import { readJsonLimited } from "@/lib/security/body";
import { runLlm, type LlmState } from "@/lib/agents/llm-run";
import { z } from "zod";

export const maxDuration = 120;
const Body = z.object({ question: z.string().trim().max(500).optional() });

export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "bad_origin" }, { status: 403 });
  const { key } = await params;
  if (!AGENTS.some((a) => a.key === key)) return NextResponse.json({ error: "unknown_agent" }, { status: 404 });
  const rl = rateLimit(`agent:${clientKey(req)}`, 20);
  if (!rl.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });

  const body = req.headers.get("content-type")?.includes("json") ? Body.safeParse(await readJsonLimited(req, 4096).catch(() => null)) : null;
  if (body && !body.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const question = body?.data.question ?? "";

  try {
    const [ws, locale] = await Promise.all([getWorkspace(), getLocale()]);
    const output = runAgent(key, ws, locale);
    let ai: LlmState = ws.organization.isDemo ? "demo" : "not_configured";
    const audit = { action: "agent.run", agent: key, actorKind: "user", at: output.generatedAt, tools: output.toolCalls.map((c) => c.tool), persisted: false, evidenceStored: 0 };

    if (isSupabaseConfigured() && !ws.organization.isDemo) {
      const { supabaseServer } = await import("@/lib/supabase/server");
      const sb = await supabaseServer();
      const { data: { user } } = await sb.auth.getUser();
      if (user) {
        const ul = await userLimit(sb, "agents");
        if (!ul.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(ul.retryAfter) } });
        const run = await runLlm(sb, ws, key, locale, question);
        ai = run.state;
        if (run.narrative && run.facts) {
          const n = run.narrative, cited = new Set([...(n.summary?.facts ?? []), ...n.findings.flatMap((x) => x.facts), ...n.recommendations.flatMap((x) => x.facts)]);
          output.narrativeMode = "llm";
          output.findings = [...(n.summary ? [n.summary.text] : []), ...n.findings.map((x) => x.text)];
          output.recommendations = n.recommendations.map((x) => ({ text: x.text, requiresApproval: x.needsApproval }));
          output.evidence = [...new Map(run.facts.filter((x) => cited.has(x.id)).flatMap((x) => x.evidence).map((e) => [`${e.table}:${e.id}`, e])).values()].slice(0, 25);
          output.verified = output.evidence.length > 0;
          output.llm = { model: run.model!, hash: run.hash!, narrative: n, facts: run.facts.filter((x) => cited.has(x.id)).map(({ id, kind, text }) => ({ id, kind, text })), raw: run.raw };
        }
        // A repeated answer is already saved with its evidence.
        if (ai === "cached") return NextResponse.json({ output, audit, ai });
        // One database transaction: the insight, its evidence (only rows that exist in this organization)
        // and the audit entry. "Verified" is set by the database from the evidence actually stored.
        const { data, error } = await sb.rpc("record_agent_run", {
          p_org: ws.organization.id, p_agent: key, p_claim: output.findings[0] ?? "", p_output: asJson(output),
          p_evidence: asJson(persistableEvidence(output.evidence)), p_method: `agent:${key}:${output.narrativeMode}:${audit.tools.join("+")}`,
        });
        const row = (data as { insight_id: string; evidence_count: number }[] | null)?.[0];
        audit.persisted = !error && !!row;
        audit.evidenceStored = row?.evidence_count ?? 0;
        if (row) output.verified = row.evidence_count > 0;
      }
    }
    delete output.llm?.raw;
    return NextResponse.json({ output, audit, ai });
  } catch {
    // Never leak internals; core dashboard keeps working independently.
    return NextResponse.json({ error: "agent_failed" }, { status: 500 });
  }
}
