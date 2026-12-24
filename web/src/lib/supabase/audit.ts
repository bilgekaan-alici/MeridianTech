import "server-only";
import { logEvent } from "../log";
import { asJson } from "./json";
import type { OrgContext } from "./org-context";

type Sb = Extract<OrgContext, { ok: true }>["sb"];
/** Actions the application may report (migration 030, record_audit_event). Everything else is written by the database itself. */
export type AuditAction =
  | "account.created" | "account.updated" | "invoice.created" | "payment.recorded" | "document.uploaded" | "document.upload_rejected" | "invoices.imported" | "transactions.imported"
  | "reconciliation.proposed" | "scenario.created" | "scenario.updated" | "scenario.deleted" | "organization.tax_id_updated" | "data.exported" | "file.downloaded"
  | "user.password_changed" | "user.mfa_enabled" | "user.mfa_disabled" | "user.sessions_revoked";
const TABLE: Partial<Record<AuditAction, string>> = {
  "account.created": "financial_accounts", "account.updated": "financial_accounts", "invoice.created": "invoices", "payment.recorded": "invoices", "document.uploaded": "document_extractions", "invoices.imported": "imported_files",
  "transactions.imported": "imported_files", "reconciliation.proposed": "reconciliation_matches", "scenario.created": "financial_scenarios", "scenario.updated": "financial_scenarios", "scenario.deleted": "financial_scenarios",
  "organization.tax_id_updated": "organizations", "file.downloaded": "imported_files", "user.password_changed": "users", "user.mfa_enabled": "users", "user.mfa_disabled": "users", "user.sessions_revoked": "users",
};

/** The database does not have a function of a newer migration yet. */
export const functionMissing = (e: { code?: string } | null | undefined) => e?.code === "PGRST202";

/**
 * One entry in the audit log. The database takes the person and the time from the session. Returns whether it was written;
 * a failure is logged on the server, and whoever must not go on without it checks the result.
 */
export async function audit(sb: Sb, org: string, userId: string, action: AuditAction, target: string | null = null, details: Record<string, unknown> = {}): Promise<boolean> {
  let { error } = await sb.rpc("record_audit_event", { p_org: org, p_action: action, p_target: target, p_details: asJson(details) });
  // Before migration 030 the application writes the entry itself; that policy checks the person too.
  if (functionMissing(error)) ({ error } = await sb.from("audit_logs").insert({ organization_id: org, actor_id: userId, action, target_table: TABLE[action] ?? null, target_id: target, metadata: asJson(details) }));
  if (error) logEvent("error", "audit_write", { action, code: error.code });
  return !error;
}
