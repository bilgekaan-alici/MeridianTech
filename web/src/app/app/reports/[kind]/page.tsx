import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { Report, type RegisterInfo } from "@/components/report/bodies";
import { PeriodSelect } from "@/components/report/period-select";
import { loadRiskRegister } from "@/lib/data/persisted";
import { getWorkspace } from "@/lib/data/provider";
import type { Workspace } from "@/lib/finance/types";
import { getDict } from "@/lib/i18n/server";
import { buildReport, firstRecordDate } from "@/lib/reports/data";
import { periodLabel } from "@/lib/reports/labels";
import { defaultPeriod, GRAINS, isReportKind, parsePeriod, periodOptions, type ReportKind } from "@/lib/reports/period";
import { reportText } from "@/lib/reports/text";
import { riskFingerprint } from "@/lib/risk/persist";

interface Props { params: Promise<{ kind: string }>; searchParams: Promise<{ period?: string | string[] }> }

async function resolve({ params, searchParams }: Props) {
  const [{ kind }, { period: raw }, { t, locale }, ws] = await Promise.all([params, searchParams, getDict(), getWorkspace()]);
  if (!isReportKind(kind)) notFound();
  const first = firstRecordDate(ws);
  const period = parsePeriod(kind, typeof raw === "string" ? raw : undefined, ws.asOf) ?? defaultPeriod(kind, ws.asOf, first);
  return { kind, period, first, t, locale, ws };
}

/** The browser proposes the page title as the PDF file name. */
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { kind, period, locale, ws } = await resolve(props);
  return { title: `${reportText[locale].names[kind]} - ${ws.organization.name} - ${period.key}` };
}

/** The register describes today's risks, so it is only shown on a report about today. */
async function register(kind: ReportKind, ws: Workspace, end: string): Promise<RegisterInfo | null> {
  if (kind !== "risk" || ws.organization.isDemo || end !== ws.asOf) return null;
  const reg = await loadRiskRegister(ws);
  const status = new Map(reg.events.map((e) => [e.fingerprint, e.status as string]));
  return { lastScan: reg.lastScan, statusOf: (ruleKey, titleParams) => status.get(riskFingerprint({ ruleKey, titleParams })) ?? null };
}

export default async function ReportPage(props: Props) {
  const { kind, period, first, t, locale, ws } = await resolve(props);
  const r = reportText[locale];
  const options = periodOptions(kind, ws.asOf, first);
  if (!options.some((o) => o.key === period.key)) options.push(period);
  return (
    <>
      <div className="no-print mx-auto mb-5 flex max-w-[860px] flex-wrap items-center justify-between gap-3">
        <Link href="/app/reports" className="text-sm text-muted hover:text-ink">← {r.back}</Link>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
          <PeriodSelect kind={kind} value={period.key} label={r.periodLabel}
            groups={GRAINS[kind].map((g) => ({ label: r.grain[g], options: options.filter((o) => o.grain === g).map((o) => ({ key: o.key, label: periodLabel(o, locale) })) }))} />
          <PrintButton label={t.common.print} title={r.pdfHelp} />
        </div>
      </div>
      <Report kind={kind} d={buildReport(ws, period)} locale={locale} generatedAt={new Date().toISOString()} register={await register(kind, ws, period.end)} />
    </>
  );
}
