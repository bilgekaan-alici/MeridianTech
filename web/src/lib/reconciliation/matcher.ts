/**
 * Bank transaction ↔ invoice reconciliation — deterministic proposal engine.
 *
 * The engine only PROPOSES matches. Nothing is applied until an authorized
 * user approves a proposal (see approve_reconciliation_match in the DB).
 *
 * Match score: additive points from observable evidence, capped at 1. It is a
 * rule-based ranking signal, NOT a statistical probability.
 *
 *   reference      invoice number appears in the bank description   +0.40
 *   amount_exact   transaction amount equals the open amount         +0.35
 *   amount_partial transaction is smaller than the open amount       +0.10
 *   counterparty   bank counterparty ≈ customer/supplier name        +0.25 × similarity
 *   payment_record an unlinked recorded payment has the same amount
 *                  and a date within the window                      +0.30
 *   near_due       booked within ±7 days of the due date             +0.05
 *   multi_invoice  amount equals the sum of several open invoices
 *                  of the same counterparty                          +0.30
 *
 * Hard filters: same currency; invoice kind matches direction (receivable ↔
 * inflow, payable ↔ outflow); invoice not void/draft; transaction not booked
 * more than 3 days before the invoice issue date.
 */
import { addDays, diffDays } from "../finance/dates";
import type { Invoice, Payment, Transaction, Workspace } from "../finance/types";

export const RECON_ENGINE_VERSION = "recon-rules-v1";

export interface ReconConfig {
  minScore: number;          // proposals below this are not shown
  dateWindowDays: number;    // window for matching a recorded payment date to a bank date
  maxSubsetInvoices: number; // cap for the many-invoice subset search
}
export const DEFAULT_RECON_CONFIG: ReconConfig = { minScore: 0.45, dateWindowDays: 5, maxSubsetInvoices: 12 };

export interface Reason { code: "reference" | "amount_exact" | "amount_partial" | "counterparty" | "payment_record" | "near_due" | "multi_invoice" | "alternatives"; points: number; params?: Record<string, string | number> }

export interface Proposal {
  transactionId: string;
  invoiceId: string;
  amountMinor: number;
  currency: Invoice["currency"];
  action: "create_payment" | "link_payment";
  paymentId: string | null;
  score: number;
  reasons: Reason[];
  groupKey: string | null; // set when one transaction covers several invoices
}

export interface DuplicateAlert {
  kind: "paid_invoice_again" | "repeated_transaction";
  transactionIds: string[];
  invoiceId: string | null;
  amountMinor: number;
  currency: Invoice["currency"];
}

export interface ReconResult {
  proposals: Proposal[];
  unmatched: string[];            // unreconciled transactions with no candidate ≥ minScore
  duplicates: DuplicateAlert[];
  engineVersion: string;
}

/** Pairs that already have an open/approved proposal or were rejected by a user. */
export interface ReconHistory { openPairs: Set<string>; rejectedPairs: Set<string>; openAllocByTx: Map<string, number>; openAllocByInvoice: Map<string, number> }
export const pairKey = (txId: string, invId: string) => `${txId}|${invId}`;
export const emptyHistory = (): ReconHistory => ({ openPairs: new Set(), rejectedPairs: new Set(), openAllocByTx: new Map(), openAllocByInvoice: new Map() });

// ------------------------------------------------------------------ text helpers

const TR: Record<string, string> = { ı: "i", İ: "i", ş: "s", Ş: "s", ğ: "g", Ğ: "g", ü: "u", Ü: "u", ö: "o", Ö: "o", ç: "c", Ç: "c" };
const STOP = new Set(["as", "a.s", "ltd", "sti", "şti", "inc", "llc", "gmbh", "san", "tic", "ve", "and", "co", "corp", "limited", "sirketi", "the", "ltd.sti", "plc", "sa", "bv", "ag"]);
export function normalize(s: string | null | undefined): string {
  return (s ?? "").replace(/[ıİşŞğĞüÜöÖçÇ]/g, (c) => TR[c]).toLowerCase();
}
export function tokens(s: string | null | undefined): string[] {
  return normalize(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP.has(t));
}
/** Share of the party-name tokens that appear in the bank text (0..1). */
export const nameSimilarity = (partyName: string, bankText: string): number => shareOf(tokens(partyName), new Set(tokens(bankText)));
const shareOf = (name: string[], words: Set<string>) => (name.length ? name.filter((t) => words.has(t)).length / name.length : 0);
/** Invoice number found in the bank text. Numeric-only numbers must match a whole token. */
export const hasReference = (invoiceNumber: string, bankText: string): boolean => refersTo(refKey(invoiceNumber), readBankText(bankText));
const refKey = (invoiceNumber: string) => { const n = normalize(invoiceNumber).replace(/[^a-z0-9]/g, ""); return { n, numeric: /^\d+$/.test(n) }; };
/** One bank line's text in the forms the comparisons need, prepared once and not again for every invoice. */
const readBankText = (bankText: string) => { const text = normalize(bankText); return { words: new Set(tokens(bankText)), numbers: new Set(text.split(/[^0-9]+/)), compact: text.replace(/[^a-z0-9]/g, "") }; };
const refersTo = (ref: ReturnType<typeof refKey>, bank: ReturnType<typeof readBankText>) => ref.n.length >= 4 && (ref.numeric ? bank.numbers.has(ref.n) : bank.compact.includes(ref.n));

// ------------------------------------------------------------------ engine

const round3 = (x: number) => Math.round(Math.min(1, x) * 1000) / 1000;

export function reconcile(ws: Workspace, history: ReconHistory = emptyHistory(), cfg: ReconConfig = DEFAULT_RECON_CONFIG): ReconResult {
  const partyName = new Map<string, string>([...ws.customers, ...ws.suppliers].map((p) => [p.id, p.name]));
  const invoiceParty = (i: Invoice) => partyName.get((i.kind === "receivable" ? i.customerId : i.supplierId) ?? "") ?? "";

  // Allocations already made (payments) or pending (open proposals).
  const paidByInv = new Map<string, number>();
  const linkedByTx = new Map<string, number>();
  for (const p of ws.payments) {
    paidByInv.set(p.invoiceId, (paidByInv.get(p.invoiceId) ?? 0) + p.amountMinor);
    if (p.transactionId) linkedByTx.set(p.transactionId, (linkedByTx.get(p.transactionId) ?? 0) + p.amountMinor);
  }
  const invOpen = new Map<string, number>();
  for (const i of ws.invoices) {
    if (i.status === "void" || i.status === "draft") continue;
    invOpen.set(i.id, Math.max(0, i.totalMinor - (paidByInv.get(i.id) ?? 0) - (history.openAllocByInvoice.get(i.id) ?? 0)));
  }
  // Everything looked up per bank line is grouped or prepared here, so the work per line does not grow with all payments.
  const unlinkedPayments = new Map<string, Payment[]>(), linkedTxs = new Map<string, Set<string>>();
  for (const p of ws.payments) {
    if (p.transactionId) linkedTxs.set(p.invoiceId, (linkedTxs.get(p.invoiceId) ?? new Set()).add(p.transactionId));
    else { const g = unlinkedPayments.get(p.invoiceId); if (g) g.push(p); else unlinkedPayments.set(p.invoiceId, [p]); }
  }
  const candidates = new Map<string, Invoice[]>(), refs = new Map<string, ReturnType<typeof refKey>>(), names = new Map<string, string[]>();
  for (const i of ws.invoices) {
    if (i.status === "void" || i.status === "draft") continue;
    const k = `${i.kind}|${i.currency}`, g = candidates.get(k), name = invoiceParty(i);
    if (g) g.push(i); else candidates.set(k, [i]);
    refs.set(i.id, refKey(i.number));
    if (!names.has(name)) names.set(name, tokens(name));
  }
  const usedPayments = new Set<string>();

  const txs = [...ws.transactions].sort((a, b) => a.bookedOn.localeCompare(b.bookedOn) || a.id.localeCompare(b.id));
  const proposals: Proposal[] = [], proposed = new Set<string>();
  const unmatched: string[] = [];
  const duplicates: DuplicateAlert[] = [];

  // Without a reference, a name, a payment record or the exact amount an invoice reaches 0.15 at most: too little to be
  // proposed, and too far from any proposal to be named as an alternative. Nearly all pairs are of this kind.
  const skipWeak = cfg.minScore - 0.1 > 0.15;

  for (const tx of txs) {
    let remaining = tx.amountMinor - (linkedByTx.get(tx.id) ?? 0) - (history.openAllocByTx.get(tx.id) ?? 0);
    if (remaining <= 0) continue;
    const kind: Invoice["kind"] = tx.direction === "inflow" ? "receivable" : "payable";
    const bankText = `${tx.counterparty ?? ""} ${tx.description ?? ""}`;
    const bank = readBankText(bankText), similar = new Map<string, number>();
    const refersToInvoice = (i: Invoice) => refersTo(refs.get(i.id)!, bank);
    const similarity = (i: Invoice) => {
      const name = invoiceParty(i);
      let v = similar.get(name);
      if (v === undefined) similar.set(name, v = shareOf(names.get(name)!, bank.words));
      return v;
    };
    const lastIssue = addDays(tx.bookedOn, 3);
    const eligible = (candidates.get(`${kind}|${tx.currency}`) ?? []).filter((i) => i.issueDate <= lastIssue && !history.rejectedPairs.has(pairKey(tx.id, i.id)) && !history.openPairs.has(pairKey(tx.id, i.id)));

    // Duplicate signal: exact amount + reference/counterparty to an invoice that is already fully paid.
    for (const i of eligible) {
      if ((invOpen.get(i.id) ?? 0) > 0 || i.totalMinor !== tx.amountMinor) continue;
      const linked = linkedTxs.get(i.id);
      if (linked && !linked.has(tx.id) && (refersToInvoice(i) || similarity(i) >= 0.6))
        duplicates.push({ kind: "paid_invoice_again", transactionIds: [tx.id], invoiceId: i.id, amountMinor: tx.amountMinor, currency: tx.currency });
    }

    type Cand = { inv: Invoice; score: number; reasons: Reason[]; amount: number; action: Proposal["action"]; paymentId: string | null; strong: boolean };
    const cands: Cand[] = [];
    for (const inv of eligible) {
      const ref = refersToInvoice(inv);
      if (skipWeak && !ref && remaining !== invOpen.get(inv.id) && !unlinkedPayments.has(inv.id) && similarity(inv) < 0.5) continue;
      const reasons: Reason[] = [];
      let score = 0;
      let strong = false;
      if (ref) { score += 0.4; strong = true; reasons.push({ code: "reference", points: 0.4, params: { number: inv.number } }); }
      const sim = similarity(inv);
      if (sim >= 0.5) { const pts = round3(0.25 * sim); score += pts; strong = true; reasons.push({ code: "counterparty", points: pts, params: { name: invoiceParty(inv), similarity: Math.round(sim * 100) } }); }
      const nearDue = Math.abs(diffDays(tx.bookedOn, inv.dueDate)) <= 7;

      // (a) a recorded payment without a bank line → link it
      const pay = unlinkedPayments.get(inv.id)?.find((p) => !usedPayments.has(p.id) && p.amountMinor === remaining && p.currency === tx.currency && Math.abs(diffDays(p.paidOn, tx.bookedOn)) <= cfg.dateWindowDays);
      if (pay) {
        const r = [...reasons, { code: "payment_record" as const, points: 0.3, params: { paidOn: pay.paidOn } }];
        cands.push({ inv, score: score + 0.3, reasons: r, amount: pay.amountMinor, action: "link_payment", paymentId: pay.id, strong: true });
        continue;
      }
      // (b) open amount → create a payment
      const open = invOpen.get(inv.id) ?? 0;
      if (open <= 0) continue;
      const amount = Math.min(remaining, open);
      if (remaining === open) { score += 0.35; strong = true; reasons.push({ code: "amount_exact", points: 0.35 }); }
      else if (remaining < open) { score += 0.1; reasons.push({ code: "amount_partial", points: 0.1, params: { open } }); }
      if (nearDue) { score += 0.05; reasons.push({ code: "near_due", points: 0.05, params: { dueDate: inv.dueDate } }); }
      cands.push({ inv, score, reasons, amount, action: "create_payment", paymentId: null, strong });
    }
    cands.sort((a, b) => b.score - a.score || a.inv.dueDate.localeCompare(b.inv.dueDate));
    const best = cands[0];

    if (best && best.strong && best.score >= cfg.minScore && (remaining <= (invOpen.get(best.inv.id) ?? 0) || best.action === "link_payment" || refersToInvoice(best.inv))) {
      const close = cands.filter((c) => c !== best && best.score - c.score < 0.1).length;
      const reasons = close ? [...best.reasons, { code: "alternatives" as const, points: 0, params: { count: close } }] : best.reasons;
      proposals.push({ transactionId: tx.id, invoiceId: best.inv.id, amountMinor: best.amount, currency: tx.currency, action: best.action, paymentId: best.paymentId, score: round3(best.score - (close ? 0.05 : 0)), reasons, groupKey: null });
      proposed.add(tx.id);
      if (best.paymentId) usedPayments.add(best.paymentId);
      else invOpen.set(best.inv.id, (invOpen.get(best.inv.id) ?? 0) - best.amount);
      remaining -= best.amount;
      if (remaining <= 0) continue;
    }

    // (c) one transaction covering several invoices of one counterparty
    if (remaining > 0 && !proposed.has(tx.id)) {
      const byParty = new Map<string, Invoice[]>();
      for (const inv of eligible) {
        if ((invOpen.get(inv.id) ?? 0) <= 0 || similarity(inv) < 0.5) continue;
        const k = (kind === "receivable" ? inv.customerId : inv.supplierId) ?? "";
        byParty.set(k, [...(byParty.get(k) ?? []), inv]);
      }
      for (const invs of byParty.values()) {
        if (invs.length < 2) continue;
        const sorted = invs.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, cfg.maxSubsetInvoices);
        const subset = exactSubset(sorted.map((i) => invOpen.get(i.id) ?? 0), remaining);
        if (!subset || subset.length < 2) continue;
        const sim = similarity(sorted[0]);
        const score = round3(0.3 + 0.25 * sim + (subset.some((ix) => refersToInvoice(sorted[ix])) ? 0.2 : 0));
        if (score < cfg.minScore) continue;
        const groupKey = `${tx.id}:multi`;
        for (const ix of subset) {
          const inv = sorted[ix];
          const amt = invOpen.get(inv.id) ?? 0;
          proposals.push({ transactionId: tx.id, invoiceId: inv.id, amountMinor: amt, currency: tx.currency, action: "create_payment", paymentId: null, score, groupKey,
            reasons: [{ code: "multi_invoice", points: 0.3, params: { count: subset.length } }, { code: "counterparty", points: round3(0.25 * sim), params: { name: invoiceParty(inv), similarity: Math.round(sim * 100) } }] });
          invOpen.set(inv.id, 0);
        }
        proposed.add(tx.id);
        remaining = 0;
        break;
      }
    }
    if (!proposed.has(tx.id) && (linkedByTx.get(tx.id) ?? 0) === 0 && (history.openAllocByTx.get(tx.id) ?? 0) === 0) unmatched.push(tx.id);
  }

  // Repeated transaction signal: same direction, amount, currency and counterparty within 7 days.
  const seen = new Map<string, Transaction[]>();
  for (const tx of txs) {
    const who = tokens(tx.counterparty).join(" ");
    if (!who) continue;
    const k = `${tx.direction}|${tx.currency}|${tx.amountMinor}|${who}`;
    const prior = (seen.get(k) ?? []).filter((p) => diffDays(tx.bookedOn, p.bookedOn) <= 7);
    if (prior.length) duplicates.push({ kind: "repeated_transaction", transactionIds: [prior[prior.length - 1].id, tx.id], invoiceId: null, amountMinor: tx.amountMinor, currency: tx.currency });
    seen.set(k, [...(seen.get(k) ?? []), tx]);
  }

  return { proposals, unmatched, duplicates, engineVersion: RECON_ENGINE_VERSION };
}

/** Smallest-first exact subset-sum over ≤ 12 values (bitmask search). Returns indexes or null. */
export function exactSubset(values: number[], target: number): number[] | null {
  const n = Math.min(values.length, 12);
  let best: number[] | null = null;
  for (let mask = 1; mask < 1 << n; mask++) {
    let s = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) s += values[i];
    if (s !== target) continue;
    const idx = Array.from({ length: n }, (_, i) => i).filter((i) => mask & (1 << i));
    if (!best || idx.length < best.length) best = idx;
  }
  return best;
}

/** Status of a bank transaction for the reconciliation view. */
export function txReconStatus(tx: Transaction, payments: Payment[]): "reconciled" | "partial" | "unreconciled" {
  const linked = payments.filter((p) => p.transactionId === tx.id).reduce((s, p) => s + p.amountMinor, 0);
  if (linked === 0) return "unreconciled";
  return linked >= tx.amountMinor ? "reconciled" : "partial";
}
