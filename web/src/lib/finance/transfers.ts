/**
 * Money moved between the company's own accounts is neither income nor cost. With two bank statements imported it appears
 * twice, once going out and once coming in, and would raise both monthly figures.
 */
import { normalize, tokens } from "../reconciliation/matcher";
import { diffDays } from "./dates";
import type { Transaction, Workspace } from "./types";

const WORDS = /\b(virman|hesaplar arasi|hesaplarim arasi|kendi hesab\w*|transfers? between own|own account|internal transfers?)\b/;
const MAX_DAYS = 3;

const cache = new WeakMap<Transaction[], { name: string; out: Set<string> }>();
/**
 * Both sides of each transfer. A pair needs the same amount and currency, two different accounts, at most three days, no
 * customer or supplier, and a word that says so in one of the two lines (or the company's own full name). Equal amounts
 * alone prove nothing. A line whose other side is not recorded stays as it is: that money did leave the known accounts.
 */
export function ownTransfers(ws: Workspace): Set<string> {
  const name = ws.organization.name, hit = cache.get(ws.transactions);
  if (hit && hit.name === name) return hit.out;
  const own = [...new Set(tokens(name))], named = own.length > 1 || (own[0]?.length ?? 0) >= 5;
  const says = (t: Transaction) => {
    if (t.category.trim().toLowerCase() === "transfer") return true;
    const text = `${t.category} ${t.counterparty ?? ""} ${t.description ?? ""}`;
    if (WORDS.test(normalize(text).replace(/[_-]+/g, " "))) return true;
    if (!named) return false;
    const has = new Set(tokens(text));
    return own.every((w) => has.has(w));
  };
  const out = new Set<string>(), incoming = new Map<string, Transaction[]>(), key = (t: Transaction) => `${t.currency}|${t.amountMinor}`;
  const free = ws.transactions.filter((t) => t.accountId && !t.customerId && !t.supplierId);
  for (const t of free) if (t.direction === "inflow") incoming.set(key(t), [...(incoming.get(key(t)) ?? []), t]);
  for (const t of free) {
    if (t.direction !== "outflow") continue;
    const gap = (x: Transaction) => Math.abs(diffDays(x.bookedOn, t.bookedOn)), mine = says(t);
    const other = (incoming.get(key(t)) ?? []).filter((x) => x.accountId !== t.accountId && !out.has(x.id) && gap(x) <= MAX_DAYS && (mine || says(x))).sort((a, b) => gap(a) - gap(b))[0];
    if (other) { out.add(t.id); out.add(other.id); }
  }
  cache.set(ws.transactions, { name, out });
  return out;
}
