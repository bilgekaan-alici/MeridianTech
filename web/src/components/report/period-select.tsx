"use client";
import { useRouter } from "next/navigation";

export function PeriodSelect({ kind, value, label, groups }: { kind: string; value: string; label: string; groups: { label: string; options: { key: string; label: string }[] }[] }) {
  const router = useRouter();
  return (
    <label className="inline-flex max-w-full items-center gap-2 text-sm text-muted">
      {label}
      <select value={value} onChange={(e) => router.push(`/app/reports/${kind}?period=${encodeURIComponent(e.target.value)}`)} className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1.5 text-sm text-ink">
        {groups.length === 1
          ? groups[0].options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)
          : groups.map((g) => <optgroup key={g.label} label={g.label}>{g.options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</optgroup>)}
      </select>
    </label>
  );
}
