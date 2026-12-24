"use client";
export function PrintButton({ label, title }: { label: string; title?: string }) {
  return <button type="button" title={title} onClick={() => window.print()} className="no-print rounded bg-gold px-3 py-1.5 text-sm font-medium text-navy">{label}</button>;
}
