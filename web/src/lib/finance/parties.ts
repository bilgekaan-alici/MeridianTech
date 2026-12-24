/**
 * Which customer or supplier a bank line belongs to. An imported line does not say it, and without it the forecast counts
 * the same money twice: once as an open invoice, once in the average of "other" money coming in.
 */
import { tokens } from "../reconciliation/matcher";
import type { Party, Transaction, Workspace } from "./types";

/** A fact: an approved match (a payment that points to the bank line) names the invoice, and the invoice names the party. */
export function linkedByPayments(ws: Workspace): Transaction[] {
  const invoice = new Map(ws.invoices.map((i) => [i.id, i])), found = new Map<string, { customerId: string | null; supplierId: string | null } | null>();
  for (const p of ws.payments) {
    const i = p.transactionId ? invoice.get(p.invoiceId) : undefined;
    if (!i) continue;
    const next = { customerId: i.kind === "receivable" ? i.customerId : null, supplierId: i.kind === "payable" ? i.supplierId : null }, before = found.get(p.transactionId!);
    // One bank line for the invoices of two parties belongs to neither.
    found.set(p.transactionId!, before === undefined || (before && before.customerId === next.customerId && before.supplierId === next.supplierId) ? next : null);
  }
  return ws.transactions.map((t) => { const f = t.customerId || t.supplierId ? null : found.get(t.id); return f ? { ...t, ...f } : t; });
}

/** Parties whose every name word stands in the bank text. One short word ("Ada") proves nothing. */
function finder(parties: Party[]) {
  const byWord = new Map<string, { id: string; words: string[] }[]>();
  for (const p of parties) {
    const words = [...new Set(tokens(p.name))];
    if (!words.length || (words.length === 1 && words[0].length < 5)) continue;
    const longest = words.reduce((a, b) => (b.length > a.length ? b : a));
    byWord.set(longest, [...(byWord.get(longest) ?? []), { id: p.id, words }]);
  }
  return (text: string): string | null => {
    const has = new Set(tokens(text)), hits = [...has].flatMap((w) => byWord.get(w) ?? []).filter((p) => p.words.every((w) => has.has(w)));
    // "Ege Lojistik Depo" also contains "Ege Lojistik": the longer name wins, equal ones decide nothing.
    const most = Math.max(0, ...hits.map((h) => h.words.length)), best = hits.filter((h) => h.words.length === most);
    return best.length === 1 ? best[0].id : null;
  };
}

const cache = new WeakMap<Transaction[], { ws: Workspace; out: Transaction[] }>();
/** An assumption, used only inside the forecast: lines without a party get the one whose full name is in the bank text. */
export function assumedParties(ws: Workspace): Transaction[] {
  const hit = cache.get(ws.transactions);
  if (hit && hit.ws.customers === ws.customers && hit.ws.suppliers === ws.suppliers) return hit.out;
  const customer = finder(ws.customers), supplier = finder(ws.suppliers);
  const out = ws.transactions.map((t) => {
    if (t.customerId || t.supplierId) return t;
    const text = `${t.counterparty ?? ""} ${t.description ?? ""}`, id = t.direction === "inflow" ? customer(text) : supplier(text);
    return id ? { ...t, ...(t.direction === "inflow" ? { customerId: id } : { supplierId: id }) } : t;
  });
  cache.set(ws.transactions, { ws, out });
  return out;
}
