/**
 * Invented Turkish companies for measuring forecasts. How customers pay is written down here, so a result on them shows how a method
 * reacts to that behaviour. It says nothing about how often real companies behave so: these figures are never an accuracy claim.
 */
import { addDays, addMonths, weekStart } from "../../src/lib/finance/dates";
import type { Invoice, ISODate, Payment, PaymentPromise, Transaction, Workspace } from "../../src/lib/finance/types";

export const PATTERNS = {
  "zamanında öder": { delay: 4, spread: 3, stop: 0, promise: 0 },
  "geç öder ama öder": { delay: 28, spread: 12, stop: 0, promise: 0 },
  "bir kısmı ödemeyi bırakır": { delay: 12, spread: 8, stop: 0.34, promise: 0 },
  "söz verir ve tutar": { delay: 30, spread: 15, stop: 0, promise: 0.85 },
  "söz verir ve tutmaz": { delay: 30, spread: 15, stop: 0, promise: 0.25 },
} as const;
export type Pattern = keyof typeof PATTERNS;

function rng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function company(pattern: Pattern, { asOf = "2026-12-20", weeks = 70, customers = 9, opening = 90_000_000, seed = 7 }: { asOf?: ISODate; weeks?: number; customers?: number; opening?: number; seed?: number } = {}): Workspace {
  const p = PATTERNS[pattern], r = rng(seed), start = addDays(weekStart(asOf), -7 * weeks), stopsAt = addDays(asOf, -7 * 22);
  const invoices: Invoice[] = [], payments: Payment[] = [], transactions: Transaction[] = [], promises: PaymentPromise[] = [];
  const bank = (bookedOn: ISODate, amountMinor: number, direction: Transaction["direction"], counterparty: string, category: string, x: Partial<Transaction> = {}): Transaction => {
    const t: Transaction = { id: `t${transactions.length}`, accountId: "a", bookedOn, direction, amountMinor, currency: "TRY", category, counterparty, description: null, source: "import", ...x };
    transactions.push(t); return t;
  };
  for (let w = 0; w < weeks; w++) for (let c = 0; c < customers; c++) {
    if (r() > 0.6) continue;
    const issueDate = addDays(start, w * 7 + Math.floor(r() * 5)), dueDate = addDays(issueDate, 30), totalMinor = Math.round((800_000 + r() * 2_400_000) / 100) * 100, id = `i${invoices.length}`;
    if (issueDate > asOf) continue;
    invoices.push({ id, kind: "receivable", number: `S-${invoices.length + 1}`, customerId: `c${c}`, supplierId: null, issueDate, dueDate, currency: "TRY", subtotalMinor: totalMinor, taxMinor: 0, totalMinor, status: "open" });
    let paidOn = addDays(dueDate, Math.max(-5, Math.round(p.delay + (r() * 2 - 1) * p.spread)));
    if (c < customers * p.stop && paidOn > stopsAt) continue; // nothing more comes from this customer
    if (p.promise && paidOn > addDays(dueDate, 12)) {
      const recordedOn = addDays(dueDate, 10), promisedOn = addDays(recordedOn, 5 + Math.floor(r() * 15)), keeps = r() < p.promise;
      paidOn = keeps ? promisedOn : addDays(promisedOn, 20 + Math.floor(r() * 40));
      if (recordedOn <= asOf) promises.push({ id: `p${promises.length}`, customerId: `c${c}`, invoiceId: id, amountMinor: totalMinor, currency: "TRY", promisedOn, recordedOn, paidBeforeMinor: 0, channel: "phone", note: null, responsibleId: null, replacesId: null,
        supersededAt: null, cancelledAt: null, cancelReason: null, checkedUnpaidOn: null, createdAt: `${recordedOn}T09:00:00Z` });
    }
    if (paidOn > asOf) continue;
    const t = bank(paidOn, totalMinor, "inflow", `Müşteri ${c + 1}`, "revenue", { customerId: `c${c}` });
    payments.push({ id: `y${payments.length}`, invoiceId: id, paidOn, amountMinor: totalMinor, currency: "TRY", transactionId: t.id });
    invoices.at(-1)!.status = "paid";
  }
  for (let d = addMonths(start.slice(0, 8) + "01", 1); d <= asOf; d = addMonths(d, 1)) { bank(d, 22_000_000, "outflow", "Personel", "payroll"); bank(addDays(d, 4), 4_500_000, "outflow", "Kira Ltd", "rent"); }
  for (let w = 0; w < weeks; w++) bank(addDays(start, w * 7 + 2), Math.round(2_000_000 + r() * 1_500_000), "outflow", `Gider ${w % 5}`, "other");
  transactions.sort((a, b) => a.bookedOn.localeCompare(b.bookedOn));
  return { organization: { id: "o", name: "Uydurma A.Ş.", baseCurrency: "TRY", isDemo: false }, asOf, accounts: [{ id: "a", name: "Banka", kind: "bank", currency: "TRY", openingBalanceMinor: opening, openingBalanceDate: start }],
    transactions, customers: Array.from({ length: customers }, (_, c) => ({ id: `c${c}`, name: `Müşteri ${c + 1}`, country: "TR", defaultCurrency: "TRY", paymentTermsDays: 30 })), suppliers: [], invoices, payments, rates: [], collections: { promises, contacts: [], disputes: [], tasks: [] } };
}
