import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { fill } from "@/lib/i18n/dictionaries";
import { detectRisks, riskScore } from "@/lib/risk/engine";
import { riskFingerprint } from "@/lib/risk/persist";
import { loadRiskRegister } from "@/lib/data/persisted";
import { canWrite } from "@/lib/finance/types";
import { methodText, riskText, riskTitle } from "@/lib/risk/text";
import { date, money, pct } from "@/lib/format";
import { Badge, Card, Empty, Kpi, PageHeader } from "@/components/ui";
import { EvidenceList } from "@/components/evidence";
import { RiskReviewForm, RunScanButton } from "@/components/intel-forms";

export default async function RisksPage() {
  const [{ t, locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const risks = detectRisks(ws);
  const reg = await loadRiskRegister(ws);
  const byFp = new Map(reg.events.map((e) => [e.fingerprint, e]));
  const writable = canWrite(ws);
  const cur = ws.organization.baseCurrency;
  const title = (key: string | null, params: Record<string, string | number>, fallback: string) =>
    key ? riskTitle(key, params, locale) : fallback;
  const liveFps = new Set(risks.map(riskFingerprint));
  const noLonger = reg.events.filter((e) => e.resolvedAt && !liveFps.has(e.fingerprint));

  return (
    <>
      <PageHeader title={t.risk.title} intro={t.risk.scoreHelp} />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label={t.kpi.risk} value={`${riskScore(risks)}/100`} />
        {(["critical", "high", "medium", "low"] as const).map((s) => <Kpi key={s} label={t.sev[s]} value={risks.filter((r) => r.severity === s).length} />)}
      </div>

      <Card title={t.intel.register} className="mb-6" action={writable ? <RunScanButton t={t} /> : undefined}>
        {ws.organization.isDemo ? <p className="text-sm text-muted">{t.intel.demoNoPersist}</p> : (
          <div className="space-y-1 text-sm">
            <p>{reg.lastScan
              ? <>{t.intel.lastScan}: <span className="font-medium">{new Date(reg.lastScan.createdAt).toLocaleString(locale === "tr" ? "tr-TR" : "en-GB")}</span> · {reg.lastScan.riskCount} · {reg.lastScan.score}/100 · <code className="text-xs">{reg.lastScan.engine}</code></>
              : t.intel.noScan}</p>
            <p className="text-xs text-muted">{t.intel.scanHelp}</p>
          </div>
        )}
      </Card>

      {!risks.length && <Empty>{t.common.noData}</Empty>}
      <div className="space-y-4">
        {risks.map((r) => {
          const ev = byFp.get(riskFingerprint(r));
          const text = riskText(r, cur, locale);
          return (
            <details key={r.id} className="group rounded-lg border border-line bg-surface">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-4 py-3">
                <Badge tone={r.severity}>{t.sev[r.severity]}</Badge>
                <span className="flex-1 font-medium">{title(r.titleKey, r.titleParams, r.titleKey)}</span>
                {!ws.organization.isDemo && <span className="text-xs text-muted">{ev ? t.intel.statuses[ev.status] : t.intel.notRecorded}</span>}
                <span className="tabular text-sm text-neg">{money(r.impactMinor, cur, locale)}</span>
                <span className="text-xs text-muted">{r.evidence.length} · {t.common.evidence}</span>
              </summary>
              <div className="grid grid-cols-1 gap-4 border-t border-line px-4 py-4 text-sm lg:grid-cols-2">
                <div className="space-y-3">
                  <div><div className="text-xs uppercase tracking-wider text-muted">{t.risk.explanation}</div><p>{text.explanation}</p></div>
                  <div><div className="text-xs uppercase tracking-wider text-muted">{t.risk.mitigation}</div><p>{text.mitigation}</p></div>
                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <dt className="text-muted">{t.common.confidence}</dt>
                    <dd>{r.confidence === null ? t.common.notStat : `${pct(r.confidence, locale)} — ${text.confidenceBasis}`}</dd>
                    <dt className="text-muted">{t.common.method}</dt><dd>{methodText(r.method, locale)}</dd>
                    {ev ? (<>
                      <dt className="text-muted">{t.intel.firstSeen}</dt><dd>{date(ev.detectedAt.slice(0, 10), locale)}</dd>
                      <dt className="text-muted">{t.intel.lastSeen}</dt><dd>{date(ev.lastSeenAt.slice(0, 10), locale)}</dd>
                      <dt className="text-muted">{t.common.status}</dt><dd>{t.intel.statuses[ev.status]}{ev.reviewedAt ? ` · ${t.intel.reviewed} ${date(ev.reviewedAt.slice(0, 10), locale)}` : ""}</dd>
                      {ev.reviewNote && (<><dt className="text-muted">{t.intel.note}</dt><dd>{ev.reviewNote}</dd></>)}
                      <dt className="text-muted">{t.intel.recorded}</dt><dd><Link className="text-gold hover:underline" href={`/app/evidence?event=${ev.id}`}>{ev.evidenceCount} →</Link></dd>
                    </>) : (<><dt className="text-muted">{t.risk.detected}</dt><dd>{date(r.detectedAt, locale)}</dd></>)}
                  </dl>
                  {ev && (ev.notes.length > 0 || ev.versions > 1) && (
                    <details className="text-xs"><summary className="cursor-pointer text-muted">{fill(t.hard.risk.history, { n: ev.notes.length, v: ev.versions })}</summary>
                      <ul className="mt-2 space-y-1">{ev.notes.map((n, i) => <li key={i}>{date(n.at.slice(0, 10), locale)} · {n.author ?? "—"} · {n.kind === "comment" ? t.hard.risk.comment : t.intel.statuses[n.status as keyof typeof t.intel.statuses]}{n.body ? `: ${n.body}` : ""}</li>)}</ul>
                      <p className="mt-2 text-muted">{t.hard.risk.kept}</p></details>
                  )}
                  {ev && (writable || ws.organization.role === "analyst") && <RiskReviewForm t={t} id={ev.id} status={ev.status} decide={writable} />}
                </div>
                <div><div className="mb-1 text-xs uppercase tracking-wider text-muted">{t.common.evidence}</div><EvidenceList refs={r.evidence} ws={ws} locale={locale} /></div>
              </div>
            </details>
          );
        })}
      </div>

      {noLonger.length > 0 && (
        <Card title={`${t.intel.noLonger} (${noLonger.length})`} className="mt-6">
          <p className="mb-2 text-xs text-muted">{t.intel.noLongerHelp}</p>
          <ul className="divide-y divide-line text-sm">
            {noLonger.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 py-2">
                <Badge tone={e.severity}>{t.sev[e.severity]}</Badge>
                <span className="flex-1">{title(e.titleKey, e.titleParams, e.title)}</span>
                <span className="text-xs text-muted">{t.intel.statuses[e.status]} · {t.intel.lastSeen} {date(e.lastSeenAt.slice(0, 10), locale)}</span>
                <Link className="text-xs text-gold hover:underline" href={`/app/evidence?event=${e.id}`}>{e.evidenceCount} · {t.common.evidence}</Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
