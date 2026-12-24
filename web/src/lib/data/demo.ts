/**
 * Fictional demo workspace — "Aurora Ledger Software (Demo)".
 * Every company, person and figure here is invented. Exchange rates are
 * SIMULATED (flagged isSimulated). Data is regenerated deterministically
 * relative to `asOf` and is never written to a real organization.
 */
import { addDays, addMonths } from "../finance/dates";
import type { Currency, Customer, ExchangeRate, FinancialAccount, Invoice, ISODate, Payment, PaymentPromise, Supplier, Transaction, Workspace } from "../finance/types";

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const firstOfMonth = (d: ISODate) => d.slice(0, 8) + "01";

interface CustSpec { id: string; name: string; country: string; cur: Currency; terms: number; monthly: number; delayMean: number; delaySd: number; growth: number }
const CUSTOMERS: CustSpec[] = [
  { id: "c-helios", name: "Helios Logistics GmbH", country: "DE", cur: "EUR", terms: 30, monthly: 38_000, delayMean: 1, delaySd: 3, growth: 0.01 },
  { id: "c-brightwave", name: "Brightwave Retail Ltd", country: "GB", cur: "GBP", terms: 30, monthly: 22_000, delayMean: 14, delaySd: 6, growth: 0.005 },
  { id: "c-kestrel", name: "Kestrel Health Inc", country: "US", cur: "USD", terms: 45, monthly: 95_000, delayMean: 3, delaySd: 4, growth: 0.015 },
  { id: "c-anatolia", name: "Anatolia Tekstil A.Ş.", country: "TR", cur: "TRY", terms: 30, monthly: 900_000, delayMean: 24, delaySd: 8, growth: 0.03 },
  { id: "c-vantage", name: "Vantage Media BV", country: "NL", cur: "EUR", terms: 30, monthly: 17_500, delayMean: 5, delaySd: 4, growth: 0 },
  { id: "c-polaris", name: "Polaris Freight LLC", country: "US", cur: "USD", terms: 30, monthly: 41_000, delayMean: 32, delaySd: 10, growth: 0.02 },
  { id: "c-cedar", name: "Cedar Analytics Inc", country: "US", cur: "USD", terms: 15, monthly: 12_000, delayMean: 0, delaySd: 2, growth: 0.02 },
  { id: "c-lumen", name: "Lumen Edu SL", country: "ES", cur: "EUR", terms: 30, monthly: 9_500, delayMean: 8, delaySd: 5, growth: 0.01 },
];

interface SuppSpec { id: string; name: string; country: string; cur: Currency; terms: number; monthly: number; category: string }
const SUPPLIERS: SuppSpec[] = [
  { id: "s-cloudstack", name: "Cloudstack Hosting", country: "US", cur: "USD", terms: 30, monthly: 19_500, category: "infrastructure" },
  { id: "s-orbit", name: "Orbit Data Services", country: "IE", cur: "EUR", terms: 30, monthly: 8_200, category: "data" },
  { id: "s-designforge", name: "DesignForge Studio", country: "GB", cur: "GBP", terms: 14, monthly: 6_000, category: "contractors" },
];

/** Simulated mid-rates around plausible levels; TRY drifts weaker over the year. */
function simulatedRates(start: ISODate, end: ISODate, r: () => number): ExchangeRate[] {
  const out: ExchangeRate[] = [];
  let eur = 1.08, gbp = 1.27, tr = 34.5;
  for (let d = start; d <= end; d = addDays(d, 7)) {
    eur += (r() - 0.5) * 0.012; gbp += (r() - 0.5) * 0.014; tr *= 1 + 0.0045 + (r() - 0.5) * 0.004;
    const meta = { rateDate: d, source: "demo-simulated", isSimulated: true } as const;
    out.push({ base: "EUR", quote: "USD", rate: +eur.toFixed(4), ...meta });
    out.push({ base: "GBP", quote: "USD", rate: +gbp.toFixed(4), ...meta });
    out.push({ base: "USD", quote: "TRY", rate: +tr.toFixed(4), ...meta });
  }
  return out;
}

export function buildDemoWorkspace(asOf: ISODate): Workspace {
  const r = rng(20261209);
  const gauss = () => { const u = r() || 1e-9, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const start = firstOfMonth(addMonths(asOf, -13));
  const minor = (major: number) => Math.round(major * 100);

  const accounts: FinancialAccount[] = [
    // Opening cash after a funding round; the USD account carries most of the payroll, so it trends down (runway story).
    { id: "a-usd", name: "Operating Account (USD)", kind: "bank", currency: "USD", openingBalanceMinor: minor(2_650_000), openingBalanceDate: start },
    { id: "a-eur", name: "EU Account (EUR)", kind: "bank", currency: "EUR", openingBalanceMinor: minor(140_000), openingBalanceDate: start },
    { id: "a-gbp", name: "UK Account (GBP)", kind: "bank", currency: "GBP", openingBalanceMinor: minor(45_000), openingBalanceDate: start },
    { id: "a-try", name: "Türkiye Hesabı (TRY)", kind: "bank", currency: "TRY", openingBalanceMinor: minor(1_500_000), openingBalanceDate: start },
  ];
  // Each currency is received into and paid from an account in that currency (no TRY lines in the USD account).
  const acctFor = (c: Currency) => (c === "EUR" ? "a-eur" : c === "GBP" ? "a-gbp" : c === "TRY" ? "a-try" : "a-usd");

  const customers: Customer[] = CUSTOMERS.map((c) => ({ id: c.id, name: c.name, country: c.country, defaultCurrency: c.cur, paymentTermsDays: c.terms }));
  const suppliers: Supplier[] = SUPPLIERS.map((s) => ({ id: s.id, name: s.name, country: s.country, defaultCurrency: s.cur, paymentTermsDays: s.terms }));
  const invoices: Invoice[] = [];
  const payments: Payment[] = [];
  const transactions: Transaction[] = [];
  let seq = 1000;
  const tx = (t: Omit<Transaction, "id" | "source">) => { const id = `t-${++seq}`; transactions.push({ ...t, id, source: "demo" }); return id; };

  // Receivables: one invoice per customer per month
  for (let m = 0; m <= 13; m++) {
    const monthStart = addMonths(start, m);
    for (const [ci, c] of CUSTOMERS.entries()) {
      const issue = addDays(monthStart, ci % 5);
      if (issue > asOf) continue;
      const sub = minor(c.monthly * (1 + c.growth) ** m * (0.97 + r() * 0.06));
      const tax = 0; // B2B cross-border SaaS: reverse charge in demo
      const due = addDays(issue, c.terms);
      const id = `i-${c.id}-${m}`;
      const number = `AL-${issue.slice(2, 4)}${issue.slice(5, 7)}-${String(ci + 1).padStart(2, "0")}`;
      let delay = Math.round(c.delayMean + gauss() * c.delaySd);
      if (c.id === "c-polaris" && m >= 11) delay = 999; // recent Polaris invoices remain unpaid
      const paid = addDays(due, Math.max(-5, delay));
      const isPaid = delay < 900 && paid <= asOf;
      invoices.push({ id, kind: "receivable", number, customerId: c.id, supplierId: null, issueDate: issue, dueDate: due, currency: c.cur, subtotalMinor: sub, taxMinor: tax, totalMinor: sub + tax, status: isPaid ? "paid" : "open" });
      if (isPaid) {
        const tid = tx({ accountId: acctFor(c.cur), bookedOn: paid, direction: "inflow", amountMinor: sub + tax, currency: c.cur, category: "revenue", counterparty: c.name, description: `Payment ${number}`, customerId: c.id });
        payments.push({ id: `p-${id}`, invoiceId: id, paidOn: paid, amountMinor: sub + tax, currency: c.cur });
        void tid;
      }
    }
  }

  // Payables: monthly supplier invoices, mostly paid on due date
  for (let m = 0; m <= 13; m++) {
    const monthStart = addMonths(start, m);
    for (const [si, s] of SUPPLIERS.entries()) {
      const issue = addDays(monthStart, 2 + si * 3);
      if (issue > asOf) continue;
      let amt = s.monthly * (0.95 + r() * 0.1) * (1 + 0.01 * m);
      if (s.id === "s-cloudstack" && m === 11) amt *= 1.9; // demo: infrastructure spike, paid in last full month
      const sub = minor(amt);
      const due = addDays(issue, s.terms);
      const id = `b-${s.id}-${m}`;
      const late = s.id === "s-orbit" && m === 12 ? 999 : Math.round(r() * 3);
      const paid = addDays(due, late);
      const isPaid = late < 900 && paid <= asOf;
      invoices.push({ id, kind: "payable", number: `${s.name.split(" ")[0].toUpperCase().slice(0, 4)}-${issue.slice(2, 7).replace("-", "")}`, customerId: null, supplierId: s.id, issueDate: issue, dueDate: due, currency: s.cur, subtotalMinor: sub, taxMinor: 0, totalMinor: sub, status: isPaid ? "paid" : "open" });
      if (isPaid) {
        tx({ accountId: acctFor(s.cur), bookedOn: paid, direction: "outflow", amountMinor: sub, currency: s.cur, category: s.category, counterparty: s.name, description: `Bill ${id}`, supplierId: s.id });
        payments.push({ id: `p-${id}`, invoiceId: id, paidOn: paid, amountMinor: sub, currency: s.cur });
      }
    }
  }

  // Unlinked recurring + operating flows
  for (let m = 0; m <= 13; m++) {
    const ms = addMonths(start, m);
    const add = (day: number, t: Omit<Transaction, "id" | "source" | "bookedOn">) => { const d = addDays(ms, day); if (d <= asOf) tx({ ...t, bookedOn: d }); };
    add(24, { accountId: "a-usd", direction: "outflow", amountMinor: minor(214_000 * (1 + 0.006 * m)), currency: "USD", category: "payroll", counterparty: "Payroll", description: "Monthly payroll", isRecurring: true });
    add(0, { accountId: "a-eur", direction: "outflow", amountMinor: minor(13_800), currency: "EUR", category: "rent", counterparty: "Lindenhof Offices", description: "Office rent Berlin", isRecurring: true });
    add(4, { accountId: "a-usd", direction: "outflow", amountMinor: minor(6_400 + r() * 300), currency: "USD", category: "software", counterparty: "SaaS subscriptions", description: "Tooling", isRecurring: true });
    add(9, { accountId: "a-gbp", direction: "outflow", amountMinor: minor(3_100), currency: "GBP", category: "insurance", counterparty: "Harbor Mutual", description: "Business insurance", isRecurring: true });
    for (let w = 0; w < 4; w++) {
      add(3 + w * 7, { accountId: "a-usd", direction: "outflow", amountMinor: minor(3_000 + r() * 2_500), currency: "USD", category: "marketing", counterparty: "Ad platforms", description: "Paid acquisition" });
      add(5 + w * 7, { accountId: "a-usd", direction: "outflow", amountMinor: minor(900 + r() * 1_400), currency: "USD", category: "travel", counterparty: "Travel & expenses", description: "T&E" });
    }
    if (m % 3 === 2) add(14, { accountId: "a-usd", direction: "outflow", amountMinor: minor(38_000), currency: "USD", category: "tax", counterparty: "Tax authority", description: "Quarterly estimated tax" });
  }

  return {
    organization: { id: "demo-org", name: "Aurora Ledger Software (Demo)", baseCurrency: "USD", isDemo: true },
    asOf,
    accounts, transactions: transactions.sort((a, b) => (a.bookedOn < b.bookedOn ? 1 : -1)),
    customers, suppliers, invoices, payments,
    rates: simulatedRates(addDays(start, -7), asOf, r),
  };
}

/** Adds fictional promises, contacts, a dispute and a follow-up to the demo, placed on its overdue invoices. */
export function withDemoCollections(ws: Workspace): Workspace {
  const asOf = ws.asOf, at = (d: ISODate) => `${d}T09:00:00Z`;
  const late = (c: string) => ws.invoices.filter((i) => i.customerId === c && (i.status === "open" || i.status === "partially_paid") && i.dueDate < asOf).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const open = (i: Invoice) => i.totalMinor - ws.payments.filter((p) => p.invoiceId === i.id).reduce((s, p) => s + p.amountMinor, 0);
  const promise = (i: Invoice, n: number, made: number, due: number): PaymentPromise => ({
    id: `demo-promise-${n}`, customerId: i.customerId!, invoiceId: i.id, amountMinor: open(i), currency: i.currency, recordedOn: addDays(asOf, made), promisedOn: addDays(asOf, due), paidBeforeMinor: i.totalMinor - open(i),
    channel: "phone", note: null, responsibleId: null, replacesId: null, supersededAt: null, cancelledAt: null, cancelReason: null, checkedUnpaidOn: due < -3 ? addDays(asOf, -1) : null, createdAt: at(addDays(asOf, made)),
  });
  const [broken] = late("c-polaris"), [waiting] = late("c-anatolia"), disputed = ws.customers.filter((c) => c.id !== "c-polaris" && c.id !== "c-anatolia").flatMap((c) => late(c.id))[0] ?? late("c-polaris")[1];
  const promises = [...(broken ? [promise(broken, 1, -12, -5)] : []), ...(waiting ? [promise(waiting, 2, -1, 6)] : [])];
  return { ...ws, collections: {
    promises,
    contacts: promises.map((p) => ({ id: `demo-contact-${p.id}`, customerId: p.customerId, invoiceId: p.invoiceId, channel: "phone", outcome: "promised", note: null, createdBy: null, createdAt: p.createdAt })),
    disputes: disputed ? [{ id: "demo-dispute-1", customerId: disputed.customerId!, invoiceId: disputed.id, reason: "missing_document", amountMinor: null, note: null, outcome: null, openedAt: at(addDays(asOf, -3)), closedAt: null }] : [],
    tasks: broken ? [{ id: "demo-task-1", customerId: broken.customerId!, assignedTo: null, followUpOn: asOf, note: null, status: "open", doneAt: null }] : [],
  } };
}
