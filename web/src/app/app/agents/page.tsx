import { AGENTS } from "@/lib/agents/agents";
import { getDict } from "@/lib/i18n/server";
import { fill } from "@/lib/i18n/dictionaries";
import { getWorkspace } from "@/lib/data/provider";
import { orgContext } from "@/lib/supabase/org-context";
import { dateTime } from "@/lib/format";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { AgentConsole } from "./console";
import { aiSettings } from "@/lib/data/ai";

interface Run {
  id: string; agent: string; claim: string; verified: boolean; evidenceCount: number; mode: "template" | "llm"; at: string;
  evidence: { table: string; label: string | null; detail: string | null }[];
}

/** Saved agent runs of the active organization with the evidence the database accepted. */
async function recentRuns(orgId: string): Promise<Run[]> {
  const ctx = await orgContext(false);
  if (!ctx.ok || ctx.org !== orgId) return [];
  const { data, error } = await ctx.sb.from("ai_insights")
    .select("id, agent_key, claim, verified, evidence_count, narrative_mode, created_at, evidence_records(source_table, label, detail)")
    .eq("organization_id", ctx.org).order("created_at", { ascending: false }).limit(15);
  if (error) throw new Error("agent_runs_load_failed");
  type E = { source_table: string; label: string | null; detail: string | null };
  return (data ?? []).map((r) => ({
    id: r.id, agent: r.agent_key, claim: r.claim, verified: r.verified, evidenceCount: r.evidence_count, mode: r.narrative_mode === "llm" ? "llm" : "template", at: r.created_at,
    evidence: ((r.evidence_records ?? []) as E[]).map((e) => ({ table: e.source_table, label: e.label, detail: e.detail })),
  }));
}

export default async function AgentsPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const ai = await aiSettings(ws);
  const runs = ws.organization.isDemo ? [] : await recentRuns(ws.organization.id);
  const name = (k: string) => AGENTS.find((a) => a.key === k)?.name[locale] ?? k;
  return (
    <>
      <PageHeader title={t.agents.title} intro={t.agents.intro} />
      <p className="mb-4 rounded border border-line bg-surface-2 px-3 py-2 text-xs text-muted">{ws.organization.isDemo ? t.ai.demo : !ai.configured ? t.ai.notConfigured : !ai.enabled ? t.ai.disabled : fill(t.ai.on, { model: ai.model, used: ai.calls, limit: ai.limit ?? "∞" })}</p>
      <AgentConsole agents={AGENTS.map((a) => ({ key: a.key, name: a.name[locale], responsibility: a.responsibility[locale], tools: a.tools }))} t={t} canAsk={ai.configured && ai.enabled && !ws.organization.isDemo} />
      {!ws.organization.isDemo && (
        <Card title={t.agents.history} className="mt-6">
          <p className="mb-3 text-xs text-muted">{t.agents.historyHelp}</p>
          {runs.length ? (
            <Table head={[t.agents.when, t.agents.agent, t.agents.claim, t.common.evidence, t.agents.mode]}>
              {runs.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap">{dateTime(r.at, locale)}</Td>
                  <Td>{name(r.agent)}</Td>
                  <Td className="min-w-64 max-w-md whitespace-normal">{r.claim || "—"}</Td>
                  <Td>
                    {r.verified ? <Badge tone="low">{fill(t.agents.evidenceStored, { n: r.evidenceCount })}</Badge> : <Badge tone="high">{t.agents.unverified}</Badge>}
                    {r.evidence.length > 0 && (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-gold">{t.agents.showEvidence}</summary>
                        <ul className="mt-1 space-y-0.5 text-muted">{r.evidence.map((e, i) => <li key={i}><code>{e.table}</code> · {e.label ?? "—"}{e.detail ? ` · ${e.detail}` : ""}</li>)}</ul>
                      </details>
                    )}
                  </Td>
                  <Td>{t.agents.modes[r.mode]}</Td>
                </tr>
              ))}
            </Table>
          ) : <p className="text-sm text-muted">{t.agents.noHistory}</p>}
        </Card>
      )}
    </>
  );
}
