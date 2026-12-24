import "server-only";
import type { Workspace } from "../finance/types";
import type { EmailData } from "./email";

export interface Problem { id: string; kind: "failedImport" | "failedMail" | "unknownMail"; name: string; href: string }

/** A reminder that has been "sending" for longer than this was interrupted: nobody knows whether it went out. */
const STUCK_MS = 15 * 60_000, SHOWN_DAYS = 14;

/** Files and reminders of the last two weeks that did not work. The status is never changed here. */
export async function loadProblems(ws: Workspace, mail: EmailData, now = Date.now()): Promise<Problem[]> {
  if (ws.organization.isDemo) return [];
  const { supabaseServer } = await import("../supabase/server");
  const since = new Date(now - SHOWN_DAYS * 86_400_000).toISOString();
  const { data } = await (await supabaseServer()).from("imported_files").select("id,original_name").eq("organization_id", ws.organization.id).eq("status", "failed").gte("created_at", since).order("created_at", { ascending: false }).limit(5);
  const name = (id: string | null) => ws.customers.find((c) => c.id === id)?.name ?? "?";
  const mails = mail.log.filter((m) => m.at >= since && (m.status === "failed" || (m.status === "sending" && now - Date.parse(m.at) > STUCK_MS))
    // A later reminder to the same customer that went out settles a failed one.
    && !mail.log.some((x) => x.customerId === m.customerId && x.status === "accepted" && x.at > m.at));
  return [
    ...mails.slice(0, 5).map((m) => ({ id: m.id, kind: m.status === "failed" ? "failedMail" as const : "unknownMail" as const, name: name(m.customerId), href: m.customerId ? `/app/customers/${encodeURIComponent(m.customerId)}` : "/app/collections" })),
    ...(data ?? []).map((f) => ({ id: f.id as string, kind: "failedImport" as const, name: f.original_name as string, href: "/app/imports" })),
  ];
}
