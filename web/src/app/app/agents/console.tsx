"use client";
import { useState } from "react";
import { Bot, ShieldCheck } from "lucide-react";
import type { AgentOutput } from "@/lib/agents/agents";
import type { Dict } from "@/lib/i18n/dictionaries";
import { Badge, Card } from "@/components/ui";
import { useRouter } from "next/navigation";
import { fill } from "@/lib/i18n/dictionaries";

type Agent = { key: string; name: string; responsibility: string; tools: string[] };
type Result = { output: AgentOutput; audit: { action: string; at: string; tools: string[]; persisted: boolean; evidenceStored?: number }; ai: string };

/** Agents that answer a typed question. */
const ASK = ["cfo", "analyst"];

export function AgentConsole({ agents, t, canAsk }: { agents: Agent[]; t: Dict; canAsk: boolean }) {
  const router = useRouter();
  const [results, setResults] = useState<Record<string, Result>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [questions, setQuestions] = useState<Record<string, string>>({});

  async function run(key: string) {
    setBusy(key); setError(null);
    try {
      const r = await fetch(`/api/agents/${key}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: canAsk ? questions[key]?.trim() ?? "" : "" }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "agent_failed");
      setResults((x) => ({ ...x, [key]: j }));
      if (j.audit?.persisted) router.refresh();
    } catch (e) { setError((t.ai.state as Record<string, string>)[(e as Error).message] ?? t.ai.failed); } finally { setBusy(null); }
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {error && <p role="alert" className="rounded border border-neg px-3 py-2 text-sm text-neg xl:col-span-2">{error}</p>}
      {agents.map((a) => {
        const r = results[a.key];
        return (
          <Card key={a.key} title={<span className="flex items-center gap-2"><Bot size={14} />{a.name}</span>}
            action={<button onClick={() => run(a.key)} disabled={busy !== null} className="rounded bg-gold px-3 py-1 text-xs font-medium text-navy disabled:opacity-50">{busy === a.key ? t.agents.running : t.agents.run}</button>}>
            <p className="text-sm">{a.responsibility}</p>
            <div className="mt-2 flex flex-wrap gap-1">{a.tools.map((x) => <code key={x} className="rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">{x}</code>)}</div>
            {ASK.includes(a.key) && (
              <label className="mt-3 block text-sm">
                <span className="text-xs text-muted">{t.ai.question}</span>
                <textarea rows={2} maxLength={500} disabled={!canAsk} placeholder={canAsk ? t.ai.questionHint : t.ai.questionOff} value={questions[a.key] ?? ""}
                  onChange={(e) => setQuestions((q) => ({ ...q, [a.key]: e.target.value }))} className="mt-1 w-full rounded border border-line bg-surface px-2 py-1.5 text-sm disabled:opacity-60" />
              </label>
            )}
            {r && (
              <div className="mt-4 space-y-3 border-t border-line pt-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <Badge tone={r.output.llm ? "medium" : "low"}>{r.output.llm ? t.agents.modes.llm : t.agents.modes.template}</Badge>
                  {r.output.llm ? `${r.output.llm.model}${r.ai === "cached" ? ` · ${t.ai.state.cached}` : ""}` : (t.ai.state as Record<string, string>)[r.ai]}
                </p>
                {r.output.llm ? <ModelNarrative llm={r.output.llm} t={t} /> : (
                  <div>
                    <div className="text-xs uppercase tracking-wider text-muted">{t.agents.findings}</div>
                    <ul className="mt-1 list-disc space-y-1 pl-5">{r.output.findings.map((f, i) => <li key={i}>{f}</li>)}</ul>
                  </div>
                )}
                {r.output.recommendations.length > 0 && (
                  <div>
                    <div className="text-xs uppercase tracking-wider text-muted">{t.agents.recommendations}</div>
                    <ul className="mt-1 space-y-1">{r.output.recommendations.map((x, i) => (
                      <li key={i} className="flex items-start gap-2">{x.requiresApproval && <Badge tone="medium">{t.agents.approval}</Badge>}<span>{x.text}</span></li>
                    ))}</ul>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <ShieldCheck size={13} className={r.output.verified ? "text-pos" : "text-neg"} />
                  {r.output.evidence.length} {t.common.evidence.toLowerCase()} · {t.agents.auditTrail}: {r.audit.action} @ {new Date(r.audit.at).toLocaleTimeString()} · {r.audit.tools.join(", ")}{r.audit.persisted ? ` · ${fill(t.agents.evidenceStored, { n: r.audit.evidenceStored ?? 0 })}` : ""}
                </div>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

/** A model's answer: each statement labelled with what its facts are, and the facts themselves. */
function ModelNarrative({ llm, t }: { llm: NonNullable<AgentOutput["llm"]>; t: Dict }) {
  const n = llm.narrative, a = t.ai;
  const head = "text-xs uppercase tracking-wider text-muted";
  const kind = (k: keyof typeof a.kinds) => <span className="ml-1 whitespace-nowrap rounded bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">{a.kinds[k]}</span>;
  return (
    <>
      {!n.canAnswer && <p className="rounded bg-gold-soft px-3 py-2 text-sm">{a.cannotAnswer}</p>}
      {n.summary && <p className="font-medium">{n.summary.text}{kind(n.summary.kind)}</p>}
      {n.findings.length > 0 && <div><div className={head}>{t.agents.findings}</div><ul className="mt-1 list-disc space-y-1 pl-5">{n.findings.map((f, i) => <li key={i}>{f.text}{kind(f.kind)}</li>)}</ul></div>}
      {n.assumptions.length > 0 && <div><div className={head}>{a.assumptions}</div><ul className="mt-1 list-disc space-y-1 pl-5">{n.assumptions.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      {n.missingData.length > 0 && <div><div className={head}>{a.missing}</div><ul className="mt-1 list-disc space-y-1 pl-5">{n.missingData.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      <details className="text-xs">
        <summary className="cursor-pointer text-gold">{a.basis} ({llm.facts.length})</summary>
        <ul className="mt-1 space-y-1 text-muted">{llm.facts.map((f) => <li key={f.id}>{f.text} <em>{a.kinds[f.kind as keyof typeof a.kinds]}</em></li>)}</ul>
      </details>
      <p className="text-xs text-muted">{a.disclaimer}{n.dropped > 0 ? ` ${fill(a.dropped, { n: n.dropped })}` : ""}</p>
    </>
  );
}
