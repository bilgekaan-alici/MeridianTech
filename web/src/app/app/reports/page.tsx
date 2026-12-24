import Link from "next/link";
import { getWorkspace } from "@/lib/data/provider";
import { getDict } from "@/lib/i18n/server";
import { firstRecordDate } from "@/lib/reports/data";
import { periodLabel } from "@/lib/reports/labels";
import { defaultPeriod, REPORT_KINDS } from "@/lib/reports/period";
import { reportText } from "@/lib/reports/text";
import { PageHeader } from "@/components/ui";

export default async function ReportsPage() {
  const [{ locale }, ws] = await Promise.all([getDict(), getWorkspace()]);
  const t = reportText[locale];
  const first = firstRecordDate(ws);
  return (
    <>
      <PageHeader title={t.title} intro={t.intro} />
      <ul className="max-w-4xl divide-y divide-line border-y border-line">
        {REPORT_KINDS.map((kind) => (
          <li key={kind}>
            <Link href={`/app/reports/${kind}`} className="group grid grid-cols-1 gap-x-6 gap-y-1 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline">
              <span className="display text-xl text-ink group-hover:underline group-hover:decoration-gold group-hover:underline-offset-4">{t.names[kind]}</span>
              <span className="text-xs text-muted sm:text-right">{periodLabel(defaultPeriod(kind, ws.asOf, first), locale)}</span>
              <span className="max-w-2xl text-sm text-muted">{t.purpose[kind]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
