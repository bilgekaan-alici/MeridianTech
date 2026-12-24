import Link from "next/link";
import type { EvidenceRef, Workspace } from "@/lib/finance/types";
import { date, money } from "@/lib/format";
import { categoryName } from "@/lib/categories";
import { evidenceLabel, evidenceText } from "@/lib/evidence-text";
import { dictionaries } from "@/lib/i18n/dictionaries";

/** Resolves evidence pointers to the underlying records so users can verify them. */
export function EvidenceList({ refs, ws, locale }: { refs: EvidenceRef[]; ws: Workspace; locale: string }) {
  const t = dictionaries[locale === "tr" ? "tr" : "en"], x2 = t.ux;
  if (!refs.length) return <p className="text-xs text-neg">{x2.noEvidence}</p>;
  return (
    <ul className="divide-y divide-line rounded border border-line text-xs">
      {refs.map((r, i) => {
        const extra = r.detail ? evidenceText(r.detail, locale) : "";
        let detail = extra;
        if (r.table === "invoices") {
          const inv = ws.invoices.find((x) => x.id === r.id);
          if (inv) {
            const party = inv.kind === "receivable" ? ws.customers.find((c) => c.id === inv.customerId)?.name : ws.suppliers.find((s) => s.id === inv.supplierId)?.name;
            detail = `${party} · ${money(inv.totalMinor, inv.currency, locale)} · ${x2.issued} ${date(inv.issueDate, locale)} · ${t.common.due.toLowerCase()} ${date(inv.dueDate, locale)} · ${x2.invoiceStatus[inv.status] ?? inv.status}${extra ? ` · ${extra}` : ""}`;
          }
        } else if (r.table === "transactions") {
          const tx = ws.transactions.find((x) => x.id === r.id);
          if (tx) detail = `${date(tx.bookedOn, locale)} · ${tx.direction === "inflow" ? "+" : "−"}${money(tx.amountMinor, tx.currency, locale)} · ${categoryName(tx.category, locale)}${extra ? ` · ${extra}` : ""}`;
        }
        else if (r.table === "payment_promises") {
          const p = ws.collections?.promises.find((x) => x.id === r.id);
          if (p) detail = `${ws.customers.find((c) => c.id === p.customerId)?.name ?? "?"} · ${money(p.amountMinor, p.currency, locale)} · ${extra}`;
        }
        // The record itself: a customer page for promises and receivables, the filtered list for bank lines.
        const customerId = r.table === "payment_promises" ? ws.collections?.promises.find((x) => x.id === r.id)?.customerId : r.table === "invoices" ? ws.invoices.find((x) => x.id === r.id)?.customerId : r.table === "customers" ? r.id : null;
        const bank = r.table === "transactions" ? ws.transactions.find((x) => x.id === r.id) : undefined, query = bank?.counterparty ?? bank?.description;
        const href = customerId ? `/app/customers/${encodeURIComponent(customerId)}` : query ? `/app/transactions?q=${encodeURIComponent(query)}` : r.table === "invoices" ? "/app/invoices?kind=payable&status=all" : null;
        return (
          <li key={`${r.table}:${r.id}:${i}`} className="flex flex-wrap gap-x-3 gap-y-0.5 px-3 py-1.5">
            <span className="text-muted">{x2.table[r.table as keyof typeof x2.table] ?? r.table}</span>
            {href ? <Link href={href} className="font-medium underline decoration-line underline-offset-2 hover:text-gold">{evidenceLabel(r.label, locale)}</Link> : <span className="font-medium">{evidenceLabel(r.label, locale)}</span>}
            <span className="text-muted">{detail}</span>
          </li>
        );
      })}
    </ul>
  );
}
