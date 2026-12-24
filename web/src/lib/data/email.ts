import "server-only";
import type { Workspace } from "../finance/types";
import type { SentReminder, Stage } from "../collections/sequence";

export type MailStatus = "draft" | "cancelled" | "sending" | "accepted" | "failed";
export interface SentMail extends SentReminder { id: string; recipient: string; subject: string; body: string; status: MailStatus; language: "tr" | "en" | null; version: number; at: string }
export interface Member { id: string; name: string }
export interface EmailData { ready: boolean; addresses: Map<string, string>; me: string; meId: string; log: SentMail[]; members: Member[] }

/** Contact addresses, reminders (newest first) and the people who can be responsible. Empty in the demo and before migration 028. */
export async function loadEmailData(ws: Workspace): Promise<EmailData> {
  const none: EmailData = { ready: false, addresses: new Map(), me: "", meId: "", log: [], members: [] };
  if (ws.organization.isDemo || !ws.collections) return none;
  const { supabaseServer } = await import("../supabase/server");
  const sb = await supabaseServer(), org = ws.organization.id;
  const [{ data: { user } }, c, m, u] = await Promise.all([
    sb.auth.getUser(),
    sb.from("customers").select("id,email").eq("organization_id", org).not("email", "is", null).limit(1000),
    sb.from("email_messages").select("id,recipient,subject,body,status,created_at,customer_id,stage,language,invoice_ids,version").eq("organization_id", org).eq("kind", "collection").order("created_at", { ascending: false }).limit(1000),
    sb.from("organization_members").select("user_id, users(email, full_name)").eq("organization_id", org).order("created_at").limit(200),
  ]);
  if (c.error || m.error || u.error) return none;
  return {
    ready: true, me: user?.email ?? "", meId: user?.id ?? "", addresses: new Map(c.data.map((x) => [x.id as string, x.email as string])),
    log: m.data.map((x) => ({ id: x.id, customerId: x.customer_id, recipient: x.recipient, subject: x.subject, body: x.body ?? "", status: x.status as MailStatus, at: x.created_at, stage: x.stage as Stage | null, language: x.language as SentMail["language"], invoiceIds: x.invoice_ids ?? [], version: x.version })),
    members: u.data.map((x) => { const p = x.users as unknown as { email: string; full_name: string | null } | null; return { id: x.user_id as string, name: p?.full_name || p?.email || "?" }; }),
  };
}
