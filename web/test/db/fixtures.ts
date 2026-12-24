/** Two organizations with at least one row in every tenant table, and a user for each role. */
import type { Actor, TestDb } from "./harness";

export const ORG_A = "a0000000-0000-4000-8000-000000000001";
export const ORG_B = "b0000000-0000-4000-8000-000000000001";
/** Deterministic row id: organization letter + running number. */
export const rid = (org: "a" | "b", n: number) => `${org}1000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const ID = { account: 1, customer: 2, supplier: 3, file: 4, tx: 5, invoice: 6, item: 7, payment: 8, forecast: 9, scenario: 10, scan: 11, risk: 12, insight: 13, evidence: 14, match: 15, extraction: 16, invitation: 17, tx2: 18, invoice2: 19, payable: 20, promise: 21, task: 22, dispute: 23 } as const;

export interface World { owner: Actor; admin: Actor; manager: Actor; analyst: Actor; viewer: Actor; ownerB: Actor; outsider: Actor }

async function seedOrg(db: TestDb, k: "a" | "b", org: string, owner: Actor) {
  const r = (n: number) => rid(k, n);
  await db.admin("insert into organizations (id, name, base_currency, created_by) values ($1, $2, 'TRY', $3)", [org, `Org ${k.toUpperCase()}`, owner.id]);
  const q = (sql: string, p: unknown[] = []) => db.admin(sql, [org, ...p]);
  await q("insert into financial_accounts (organization_id, id, name, kind, currency, opening_balance_minor) values ($1, $2, 'Bank', 'bank', 'TRY', 100000)", [r(ID.account)]);
  await q("insert into customers (organization_id, id, name) values ($1, $2, 'Customer')", [r(ID.customer)]);
  await q("insert into suppliers (organization_id, id, name) values ($1, $2, 'Supplier')", [r(ID.supplier)]);
  await q("insert into imported_files (organization_id, id, storage_path, original_name, mime_type, size_bytes, sha256) values ($1, $2, $3, 'f.xml', 'application/xml', 10, $4)", [r(ID.file), `${org}/documents/f.xml`, k.repeat(64)]);
  await q("insert into transactions (organization_id, id, account_id, booked_on, direction, amount_minor, currency, dedupe_hash) values ($1, $2, $3, '2026-11-01', 'inflow', 5000, 'TRY', $4), ($1, $5, $3, '2026-11-02', 'inflow', 7000, 'TRY', $6)", [r(ID.tx), r(ID.account), "1".repeat(64), r(ID.tx2), "2".repeat(64)]);
  await q("insert into invoices (organization_id, id, kind, number, customer_id, issue_date, due_date, currency, subtotal_minor, tax_minor, total_minor) values ($1, $2, 'receivable', 'S-1', $3, '2026-10-01', '2026-10-31', 'TRY', 10000, 0, 10000), ($1, $4, 'receivable', 'S-2', $3, '2026-10-02', '2026-11-01', 'TRY', 7000, 0, 7000)", [r(ID.invoice), r(ID.customer), r(ID.invoice2)]);
  await q("insert into invoices (organization_id, id, kind, number, supplier_id, issue_date, due_date, currency, subtotal_minor, tax_minor, total_minor) values ($1, $2, 'payable', 'P-1', $3, '2026-10-01', '2026-10-31', 'TRY', 3000, 0, 3000)", [r(ID.payable), r(ID.supplier)]);
  await q("insert into invoice_items (organization_id, id, invoice_id, description, unit_price_minor, line_total_minor) values ($1, $2, $3, 'Item', 10000, 10000)", [r(ID.item), r(ID.invoice)]);
  await q("insert into payments (organization_id, id, invoice_id, paid_on, amount_minor, currency) values ($1, $2, $3, '2026-11-01', 1000, 'TRY')", [r(ID.payment), r(ID.invoice)]);
  await q("insert into financial_forecasts (organization_id, id, horizon_days, base_currency) values ($1, $2, 91, 'TRY')", [r(ID.forecast)]);
  await q("insert into forecast_predictions (organization_id, forecast_id, period_start, predicted_net_minor, predicted_balance_minor) values ($1, $2, '2026-12-01', 1, 1)", [r(ID.forecast)]);
  await q("insert into financial_scenarios (organization_id, id, name, assumptions, created_by) values ($1, $2, 'Plan', '{}', $3)", [r(ID.scenario), owner.id]);
  await q("insert into risk_scans (organization_id, id, as_of, engine_version, risk_count, score) values ($1, $2, '2026-11-01', 't', 1, 10)", [r(ID.scan)]);
  await q("insert into risk_events (organization_id, id, rule_key, title, severity, explanation, fingerprint) values ($1, $2, 'k', 'Risk', 'low', 'x', 'fp')", [r(ID.risk)]);
  await q("insert into risk_findings (organization_id, risk_event_id, scan_id, engine_version, content) values ($1, $2, $3, 't', '{}')", [r(ID.risk), r(ID.scan)]);
  await q("insert into risk_notes (organization_id, risk_event_id, author_id, kind, body) values ($1, $2, $3, 'comment', 'x')", [r(ID.risk), owner.id]);
  await q("insert into ai_insights (organization_id, id, agent_key, claim, output) values ($1, $2, 'risk', 'c', '{}')", [r(ID.insight)]);
  await q("insert into evidence_records (organization_id, id, insight_id, source_table, source_id, calculation_method) values ($1, $2, $3, 'invoices', $4, 'm')", [r(ID.evidence), r(ID.insight), r(ID.invoice)]);
  await q("insert into reconciliation_matches (organization_id, id, transaction_id, invoice_id, amount_minor, currency, action) values ($1, $2, $3, $4, 7000, 'TRY', 'create_payment')", [r(ID.match), r(ID.tx2), r(ID.invoice2)]);
  await q("insert into document_extractions (organization_id, id, imported_file_id, format, parser_version, created_by) values ($1, $2, $3, 'ubl-tr', 't', $4)", [r(ID.extraction), r(ID.file), owner.id]);
  await q("insert into organization_invitations (organization_id, id, email, role, token_hash, invited_by) values ($1, $2, 'new@example.test', 'viewer', $3, $4)", [r(ID.invitation), `${k}`.repeat(64), owner.id]);
  await q("insert into email_messages (organization_id, kind, recipient, subject, customer_id, created_by) values ($1, 'collection', 'c@x.test', 's', $2, $3)", [r(ID.customer), owner.id]);
  await q("insert into payment_promises (organization_id, id, customer_id, invoice_id, amount_minor, currency, promised_on, recorded_on, channel, created_by) values ($1, $2, $3, $4, 7000, 'TRY', '2026-11-20', '2026-11-05', 'phone', $5)", [r(ID.promise), r(ID.customer), r(ID.invoice2), owner.id]);
  await q("insert into collection_contacts (organization_id, customer_id, channel, outcome, created_by) values ($1, $2, 'phone', 'reached', $3)", [r(ID.customer), owner.id]);
  await q("insert into invoice_disputes (organization_id, id, customer_id, invoice_id, reason, outcome, closed_at) values ($1, $2, $3, $4, 'price', 'withdrawn', now())", [r(ID.dispute), r(ID.customer), r(ID.invoice2)]);
  await q("insert into collection_tasks (organization_id, id, customer_id, follow_up_on, status, done_at) values ($1, $2, $3, '2026-11-10', 'done', now())", [r(ID.task), r(ID.customer)]);
  await q("insert into forecast_invoice_expectations (organization_id, forecast_id, invoice_id, expected_on, amount_minor, currency, basis) values ($1, $2, $3, '2026-11-30', 9000, 'TRY', 'due_date')", [r(ID.forecast), r(ID.invoice)]);
  await q("insert into activity_days (organization_id, day, kind) values ($1, '2026-11-01', 'results_opened')");
  await q("insert into billing_events (id, organization_id, type, outcome) values ($2, $1, 't', 'applied')", [`evt_fixture_${k}`]);
  await q("insert into ai_usage (organization_id, user_id, agent_key, provider, model, status) values ($1, $2, 'risk', 'p', 'm', 'ok')", [owner.id]);
  await q("insert into usage_records (organization_id, metric, quantity) values ($1, 'agent_run', 1)");
  await q("insert into deletion_requests (organization_id, kind, user_id, status) values ($1, 'organization', $2, 'cancelled')", [owner.id]);
  await db.admin("insert into storage.objects (bucket_id, name) values ('financial-documents', $1)", [`${org}/documents/f.xml`]);
}

export async function seed(db: TestDb): Promise<World> {
  const names = ["owner", "admin", "manager", "analyst", "viewer", "ownerB", "outsider"] as const;
  const w = {} as World;
  for (const [i, n] of names.entries()) w[n] = await db.addUser(i + 1, `${n.toLowerCase()}@example.test`);
  await seedOrg(db, "a", ORG_A, w.owner);
  await seedOrg(db, "b", ORG_B, w.ownerB);
  await db.admin("update subscriptions set plan = 'business' where organization_id = $1", [ORG_A]); // five members need more than the starter plan
  for (const [u, role] of [[w.admin, "admin"], [w.manager, "finance_manager"], [w.analyst, "analyst"], [w.viewer, "viewer"]] as const)
    await db.admin("insert into organization_members (organization_id, user_id, role) values ($1, $2, $3)", [ORG_A, u.id, role]);
  await db.admin("update subscriptions set plan = 'starter' where organization_id = $1", [ORG_A]);
  return w;
}

/** Tables that hold data of one organization, read from the catalog so a new table is covered automatically. */
export async function tenantTables(db: TestDb): Promise<string[]> {
  const rows = await db.admin<{ t: string }>("select table_name t from information_schema.columns c join pg_tables p on p.schemaname = 'public' and p.tablename = c.table_name where c.table_schema = 'public' and c.column_name = 'organization_id' order by 1");
  return rows.map((r) => r.t);
}
