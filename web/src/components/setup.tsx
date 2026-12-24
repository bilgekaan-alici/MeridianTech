import Link from "next/link";
import { Check, Circle } from "lucide-react";
import type { Readiness, Step } from "@/lib/finance/readiness";
import type { Problem } from "@/lib/data/ops";
import { fill, type Dict } from "@/lib/i18n/dictionaries";
import { Card } from "./ui";

const HREF: Record<Step, string> = { company: "/app", bank: "/app/imports", receivables: "/app/imports", balance: "/app/transactions", payments: "/app/reconciliation", contacts: "/app/customers", action: "/app/collections", team: "/app/team" };

/** What is still missing in a new company. Gone once every step is done. */
export function SetupCard({ r, t }: { r: Readiness; t: Dict }) {
  const l = t.ready.setup;
  if (r.done === r.steps.length) return null;
  return (
    <Card title={l.title} className="mb-6">
      <p className="mb-3 text-sm text-muted">{r.firstValue ? l.first : fill(l.intro, { n: r.done, m: r.steps.length })}</p>
      <ol className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
        {r.steps.map(({ step, done }) => (
          <li key={step} className="flex items-start gap-3 border-b border-line py-2 text-sm">
            {done ? <Check size={16} className="mt-0.5 shrink-0 text-pos" aria-label="✓" /> : <Circle size={16} className="mt-0.5 shrink-0 text-muted" aria-hidden />}
            <span className="min-w-0 flex-1"><span className={done ? "text-muted" : "font-medium"}>{l.step[step][0]}</span>{!done && <span className="block text-xs text-muted">{l.step[step][1]}</span>}</span>
            {!done && <Link href={HREF[step]} aria-label={`${l.go}: ${l.step[step][0]}`} className="shrink-0 text-xs text-gold underline">{l.go} →</Link>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Shown wherever a forecast is shown, when the records behind it are short. */
export function BasisNote({ r, t, className = "mb-4" }: { r: Readiness; t: Dict; className?: string }) {
  if (r.forecast.basis === "enough") return null;
  return <p role="note" className={`${className} rounded border border-gold bg-gold-soft px-3 py-2 text-sm text-ink`}>{fill(t.ready.setup.basis[r.forecast.basis], { n: r.forecast.weeks })}</p>;
}

export function DataQuality({ r, t }: { r: Readiness; t: Dict }) {
  const l = t.ready.setup;
  if (!r.issues.length) return null;
  return (
    <Card title={l.quality}>
      <p className="mb-2 text-xs text-muted">{l.qualityNote}</p>
      <ul className="list-disc space-y-1.5 pl-5 text-sm">{r.issues.map((i) => <li key={i.issue}>{fill(l.issue[i.issue], { n: i.count })}</li>)}</ul>
    </Card>
  );
}

/** Failed files and reminders, so that nothing fails unnoticed. */
export function ProblemCard({ problems, t }: { problems: Problem[]; t: Dict }) {
  const l = t.ready.ops;
  if (!problems.length) return null;
  return (
    <Card title={l.title} className="mb-6">
      <ul className="divide-y divide-line">
        {problems.map((p) => <li key={p.id} className="flex items-start justify-between gap-3 py-1.5 text-sm"><span className="min-w-0 break-words">{fill(l[p.kind], { name: p.name })}</span><Link href={p.href} className="shrink-0 text-xs text-gold underline">{l.open} →</Link></li>)}
      </ul>
    </Card>
  );
}
