import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { detectRisks } from "@/lib/risk/engine";
import { project } from "@/lib/finance/twin";
import { RISK_ENGINE_VERSION } from "@/lib/risk/persist";
import { FORECAST_METHOD } from "@/lib/finance/provenance";
import { evidenceText } from "@/lib/evidence-text";
import { methodText, riskTitle } from "@/lib/risk/text";
import { Badge, Card, PageHeader } from "@/components/ui";
import { EvidenceList } from "@/components/evidence";
import { loadEvidenceFor, loadRiskRegister } from "@/lib/data/persisted";
import { date } from "@/lib/format";

export default async function EvidencePage({ searchParams }: { searchParams: Promise<{ id?: string; event?: string }> }) {
  const [{ t, locale }, ws, sp] = await Promise.all([getDict(), getWorkspace(), searchParams]);
  const reg = await loadRiskRegister(ws);
  const event = sp.event ? reg.events.find((e) => e.id === sp.event) ?? null : null;
  const stored = event ? await loadEvidenceFor(ws, event.id) : [];
  const risks = detectRisks(ws);
  const fc = project(ws);
  const items = [
    ...risks.map((r) => ({ id: r.id, kind: "risk", title: riskTitle(r.titleKey, r.titleParams, locale), severity: r.severity, method: r.method, assumptions: {}, evidence: r.evidence, version: RISK_ENGINE_VERSION })),
    { id: "forecast", kind: "forecast", title: t.dash.forecast13, severity: "low", method: fc.method, assumptions: fc.assumptions, evidence: fc.evidence, version: FORECAST_METHOD },
  ];
  const sel = items.find((i) => i.id === sp.id) ?? null;
  return (
    <>
      <PageHeader title={t.ev.title} intro={t.ev.intro} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <Card title={`${t.ux.insights} (${items.length})`}>
          <ul className="divide-y divide-line text-sm">
            {items.map((i) => (
              <li key={i.id}>
                <Link href={`/app/evidence?id=${encodeURIComponent(i.id)}`} className={`flex items-start gap-2 px-1 py-2 hover:text-gold ${sel?.id === i.id ? "text-gold" : ""}`}>
                  <Badge tone={i.severity}>{i.kind === "risk" ? t.ux.kindRisk : t.ux.kindForecast}</Badge><span className="flex-1">{i.title}</span><span className="text-xs text-muted">{i.evidence.length}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={sel ? sel.title : t.common.evidence}>
          {!sel ? <p className="text-sm text-muted">{t.ev.select}</p> : (
            <div className="space-y-4 text-sm">
              <dl className="grid grid-cols-[140px_minmax(0,1fr)] gap-y-1 text-xs">
                <dt className="text-muted">{t.common.method}</dt><dd>{methodText(sel.method, locale)}</dd>
                <dt className="text-muted">{t.ux.modelVersion}</dt><dd>{sel.version}</dd>
                <dt className="text-muted">{t.common.assumptions}</dt><dd>{Object.keys(sel.assumptions).length ? t.ux.baselineAssumptions : "—"}</dd>
                <dt className="text-muted">{t.common.asOf}</dt><dd>{date(ws.asOf, locale)}</dd>
                <dt className="text-muted">{t.ux.data}</dt><dd>{ws.organization.isDemo ? t.ux.demoData : ws.organization.name}</dd>
              </dl>
              <EvidenceList refs={sel.evidence} ws={ws} locale={locale} />
            </div>
          )}
        </Card>
      </div>
      {reg.events.length > 0 && (
        <Card title={`${t.intel.register} — ${t.intel.recorded}`} className="mt-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
            <ul className="divide-y divide-line text-sm">
              {reg.events.map((e) => (
                <li key={e.id}>
                  <Link href={`/app/evidence?event=${e.id}`} className={`flex items-start gap-2 px-1 py-2 hover:text-gold ${event?.id === e.id ? "text-gold" : ""}`}>
                    <Badge tone={e.severity}>{t.intel.statuses[e.status]}</Badge>
                    <span className="flex-1">{e.titleKey ? riskTitle(e.titleKey, e.titleParams, locale) : e.title}</span>
                    <span className="text-xs text-muted">{e.evidenceCount}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {!event ? <p className="text-sm text-muted">{t.ev.select}</p> : (
              <div className="space-y-3 text-sm">
                <dl className="grid grid-cols-[160px_minmax(0,1fr)] gap-y-1 text-xs">
                  <dt className="text-muted">{t.intel.firstSeen}</dt><dd>{date(event.detectedAt.slice(0, 10), locale)}</dd>
                  <dt className="text-muted">{t.intel.lastSeen}</dt><dd>{date(event.lastSeenAt.slice(0, 10), locale)}{event.resolvedAt ? ` · ${t.intel.noLonger}` : ""}</dd>
                  <dt className="text-muted">{t.common.status}</dt><dd>{t.intel.statuses[event.status]}{event.reviewedAt ? ` · ${t.intel.reviewed} ${date(event.reviewedAt.slice(0, 10), locale)}` : ""}</dd>
                  {event.reviewNote && (<><dt className="text-muted">{t.intel.note}</dt><dd>{event.reviewNote}</dd></>)}
                  <dt className="text-muted">{t.common.method}</dt><dd>{stored[0]?.method ? methodText(stored[0].method, locale) : "—"}</dd>
                </dl>
                <ul className="divide-y divide-line">
                  {stored.map((s) => (
                    <li key={s.id} className="py-1.5">
                      <span className="text-xs uppercase tracking-wider text-muted">{s.sourceTable}</span> · <span className="font-medium">{s.label ?? s.sourceId}</span>
                      {s.detail && <span className="text-muted"> — {evidenceText(s.detail, locale)}</span>}
                      <span className="ml-2 text-[11px] text-muted">{date(s.createdAt.slice(0, 10), locale)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Card>
      )}
    </>
  );
}
