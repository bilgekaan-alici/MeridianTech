import "server-only";
import { supabaseServer } from "../supabase/server";
import { fetchAll } from "./fetch-all";
import { loadMemberships, pickActive } from "../supabase/active-org";
import type { Workspace } from "../finance/types";
import { linkedByPayments } from "../finance/parties";

/**
 * Loads the signed-in user's active organization through the user-scoped
 * client, so Row Level Security enforces tenant isolation in the database.
 * Returns null when there is no session or no membership.
 */
export async function loadSupabaseWorkspace(asOf: string): Promise<Workspace | null> {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  const memberships = await loadMemberships(sb, user.id);
  const m = await pickActive(memberships);
  if (!m) return null;
  const oid = m.orgId;
  type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  type Own = "financial_accounts" | "customers" | "suppliers" | "invoices" | "payments" | "payment_promises" | "collection_contacts" | "invoice_disputes" | "collection_tasks";
  const own = (table: Own) => fetchAll<Row>((from, to) => sb.from(table).select("*", { count: "exact" }).eq("organization_id", oid).order("id").range(from, to));
  // Tables of migration 028. A database without them still works, only without promises and follow-ups.
  const missing = (e: unknown) => ["PGRST205", "42P01"].includes((e as { code?: string } | null)?.code ?? "");
  const hasCollections = sb.from("payment_promises").select("id").limit(1).then((r) => { if (r.error && !missing(r.error)) throw new Error("workspace_load_failed"); return !r.error; });
  const collections = hasCollections.then((yes) => (yes ? Promise.all([own("payment_promises"), own("collection_contacts"), own("invoice_disputes"), own("collection_tasks")]) : null));
  const [acc, txn, cus, sup, inv, pay, fx, coll] = await Promise.all([
    own("financial_accounts"),
    fetchAll<Row>((from, to) => sb.from("transactions").select("*", { count: "exact" }).eq("organization_id", oid).order("booked_on", { ascending: false }).order("id").range(from, to)),
    own("customers"), own("suppliers"), own("invoices"), own("payments"),
    fetchAll<Row>((from, to) => sb.from("exchange_rates").select("*", { count: "exact" }).order("rate_date").order("id").range(from, to)),
    collections,
  ]);
  const payment = (r: Row) => ({ id: r.id, invoiceId: r.invoice_id, paidOn: r.paid_on, amountMinor: Number(r.amount_minor), currency: r.currency, transactionId: r.transaction_id, reversedAt: r.reversed_at, reversalReason: r.reversal_reason });
  const party = (r: Row) => ({ id: r.id, name: r.name, country: r.country, defaultCurrency: r.default_currency, paymentTermsDays: r.payment_terms_days });
  const ws: Workspace = {
    organization: { id: oid, name: m.name, baseCurrency: m.baseCurrency, isDemo: m.isDemo, role: m.role, taxId: m.taxId },
    memberships: memberships.map((x) => ({ orgId: x.orgId, name: x.name, role: x.role })),
    asOf,
    // Oldest first: an import without a chosen account goes to the first one.
    accounts: acc.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0)).map((r) => ({ id: r.id, name: r.name, kind: r.kind, currency: r.currency, openingBalanceMinor: Number(r.opening_balance_minor), openingBalanceDate: r.opening_balance_date })),
    transactions: txn.map((r) => ({ id: r.id, accountId: r.account_id, bookedOn: r.booked_on, direction: r.direction, amountMinor: Number(r.amount_minor), currency: r.currency, category: r.category, counterparty: r.counterparty, description: r.description, customerId: r.customer_id, supplierId: r.supplier_id, isRecurring: r.is_recurring, source: r.source })),
    customers: cus.map((r) => ({ ...party(r), contactName: r.contact_name, phone: r.phone, language: r.preferred_language, remindersStoppedAt: r.reminders_stopped_at, remindersStoppedReason: r.reminders_stopped_reason })),
    suppliers: sup.map(party),
    invoices: inv.map((r) => ({ id: r.id, kind: r.kind, number: r.number, customerId: r.customer_id, supplierId: r.supplier_id, issueDate: r.issue_date, dueDate: r.due_date, currency: r.currency, subtotalMinor: Number(r.subtotal_minor), taxMinor: Number(r.tax_minor), totalMinor: Number(r.total_minor), status: r.status, voidedAt: r.voided_at, voidReason: r.void_reason })),
    payments: pay.filter((r) => !r.reversed_at).map(payment),
    reversedPayments: pay.filter((r) => r.reversed_at).map(payment),
    rates: fx.map((r) => ({ base: r.base, quote: r.quote, rate: Number(r.rate), rateDate: r.rate_date, source: r.source, isSimulated: r.is_simulated })),
    ...(coll && { collections: {
      promises: coll[0].map((r) => ({ id: r.id, customerId: r.customer_id, invoiceId: r.invoice_id, amountMinor: Number(r.amount_minor), currency: r.currency, promisedOn: r.promised_on, recordedOn: r.recorded_on, paidBeforeMinor: Number(r.paid_before_minor), channel: r.channel, note: r.note,
        responsibleId: r.responsible_id, replacesId: r.replaces_id, supersededAt: r.superseded_at, cancelledAt: r.cancelled_at, cancelReason: r.cancel_reason, checkedUnpaidOn: r.checked_unpaid_on, createdAt: r.created_at })),
      contacts: coll[1].map((r) => ({ id: r.id, customerId: r.customer_id, invoiceId: r.invoice_id, channel: r.channel, outcome: r.outcome, note: r.note, createdBy: r.created_by, createdAt: r.created_at })),
      disputes: coll[2].map((r) => ({ id: r.id, customerId: r.customer_id, invoiceId: r.invoice_id, reason: r.reason, amountMinor: r.amount_minor === null ? null : Number(r.amount_minor), note: r.note, outcome: r.outcome, openedAt: r.opened_at, closedAt: r.closed_at })),
      tasks: coll[3].map((r) => ({ id: r.id, customerId: r.customer_id, assignedTo: r.assigned_to, followUpOn: r.follow_up_on, note: r.note, status: r.status, doneAt: r.done_at })),
    } }),
  };
  return { ...ws, transactions: linkedByPayments(ws) };
}
