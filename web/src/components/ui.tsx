import Link from "next/link";
import clsx from "clsx";
import type { ReactNode } from "react";

export const cn = clsx;

export function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border border-line bg-surface", className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-[13px] font-semibold uppercase tracking-wider text-muted">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Kpi({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "pos" | "neg" | "warn" }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={cn("tabular mt-1 text-2xl font-semibold", tone === "pos" && "text-pos", tone === "neg" && "text-neg", tone === "warn" && "text-warn")}>{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

const sevClass: Record<string, string> = {
  low: "bg-surface-2 text-muted border-line",
  medium: "bg-gold-soft text-warn border-transparent",
  high: "bg-[color-mix(in_oklab,var(--neg)_14%,transparent)] text-neg border-transparent",
  critical: "bg-neg text-surface border-transparent",
};
export function Badge({ children, tone = "low" }: { children: ReactNode; tone?: string }) {
  return <span className={cn("inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide", sevClass[tone] ?? sevClass.low)}>{children}</span>;
}

export function PageHeader({ title, intro, actions }: { title: string; intro?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">
        <h1 className="display text-3xl text-ink">{title}</h1>
        {intro && <p className="mt-2 text-sm text-muted">{intro}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto" tabIndex={0}>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs uppercase tracking-wider text-muted">
            {head.map((h, i) => <th key={i} className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody className="tabular">{children}</tbody>
      </table>
    </div>
  );
}
export const Td = ({ children, className }: { children: ReactNode; className?: string }) => <td className={cn(!className?.includes("whitespace-") && "whitespace-nowrap", "border-b border-line px-3 py-2", className)}>{children}</td>;

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded border border-dashed border-line p-8 text-center text-sm text-muted">{children}</div>;
}

export function ButtonLink({ href, children, variant = "primary" }: { href: string; children: ReactNode; variant?: "primary" | "ghost" }) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors",
      variant === "primary" ? "bg-gold text-navy hover:opacity-90" : "border border-line text-ink hover:bg-surface-2")}>
      {children}
    </Link>
  );
}
