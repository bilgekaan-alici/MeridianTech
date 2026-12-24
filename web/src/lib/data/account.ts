import "server-only";
import { supabaseServer } from "../supabase/server";

export interface OpenRequest { id: string; requestedAt: string; dueAt: string }
export interface AccountInfo { email: string; fullName: string; orgRequest: OpenRequest | null; accountRequest: OpenRequest | null }

/** The signed-in person's profile and open deletion requests, or null without a usable session. */
export async function loadAccount(orgId: string | null): Promise<AccountInfo | null> {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  const [profile, reqs] = await Promise.all([
    sb.from("users").select("full_name").eq("id", user.id).maybeSingle(),
    sb.from("deletion_requests").select("id, kind, user_id, organization_id, requested_at, due_at").eq("status", "pending"),
  ]);
  const pick = (f: (r: { kind: string; user_id: string; organization_id: string | null }) => boolean): OpenRequest | null => {
    const r = (reqs.data ?? []).find(f);
    return r ? { id: r.id, requestedAt: String(r.requested_at).slice(0, 10), dueAt: String(r.due_at).slice(0, 10) } : null;
  };
  return {
    email: user.email ?? "", fullName: profile.data?.full_name ?? "",
    orgRequest: pick((r) => r.kind === "organization" && r.organization_id === orgId),
    accountRequest: pick((r) => r.kind === "account" && r.user_id === user.id),
  };
}
