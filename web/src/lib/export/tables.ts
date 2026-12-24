/** What an organization export contains. test/db/export.test.ts fails when a tenant table is missing here. */
export const EXPORT_TABLES = [
  "financial_accounts", "customers", "suppliers", "transactions", "invoices", "invoice_items", "payments",
  "reconciliation_matches", "imported_files", "document_extractions", "financial_scenarios", "financial_forecasts", "forecast_predictions",
  "risk_scans", "risk_events", "risk_findings", "risk_notes", "ai_insights", "evidence_records", "organization_members", "organization_invitations",
  "deletion_requests", "subscriptions", "billing_events", "usage_records", "ai_usage", "email_messages", "audit_logs",
  "collection_contacts", "payment_promises", "invoice_disputes", "collection_tasks", "forecast_invoice_expectations", "activity_days",
] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

/** Columns never exported, even to the owner. */
export const SECRET_COLUMNS: Partial<Record<ExportTable, readonly string[]>> = { organization_invitations: ["token_hash"] };

/** Unique order for paging; tables without an `id` column are listed here. */
export const EXPORT_ORDER: Partial<Record<ExportTable, string>> = { organization_members: "user_id", subscriptions: "organization_id" };

export type Row = Record<string, unknown>;
export const withoutSecrets = (table: ExportTable, rows: Row[]): Row[] => {
  const drop = SECRET_COLUMNS[table];
  return drop ? rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !drop.includes(k)))) : rows;
};

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  let s = typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // a spreadsheet must not run an imported description as a formula
  return /[",\r\n;]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
};

/** UTF-8 CSV with a BOM, so Excel shows Turkish characters correctly. Amounts stay in minor units, as stored. */
export function toCsv(rows: Row[]): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return "\uFEFF" + [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
