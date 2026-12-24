import "server-only";
import { after } from "next/server";
import { getLocale } from "../i18n/server";
import type { supabaseServer } from "../supabase/server";
import { isEmailConfigured, sendLogged } from "./send";
import { securityMail, type SecurityEvent } from "./templates";

/** Tells the signed-in person about a change to their account. Sent after the response; a mail problem never blocks the change. */
export async function notifySecurity(sb: Awaited<ReturnType<typeof supabaseServer>>, event: SecurityEvent): Promise<void> {
  if (!isEmailConfigured()) return;
  const { data: { user } } = await sb.auth.getUser();
  if (!user?.email) return;
  const to = user.email, id = user.id, locale = await getLocale(), at = new Date();
  const { loadMemberships, pickActive } = await import("../supabase/active-org");
  const mem = await pickActive(await loadMemberships(sb, id));
  if (!mem) return;
  after(async () => { await sendLogged(sb, mem.orgId, "security", { to, ...securityMail(locale, event, at) }); });
}
