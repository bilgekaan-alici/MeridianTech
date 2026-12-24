import "server-only";
import { secondStepOwed } from "../account/mfa";
import { openedByResetLink } from "../account/password";
import { isSupabaseConfigured } from "./config";

export type MfaStatus = { enabled: boolean; owed: boolean; codesLeft: number; resetLink: boolean };

/** Two-step verification state of the signed-in user, or null when nobody is signed in. */
export async function getMfaStatus(): Promise<MfaStatus | null> {
  if (!isSupabaseConfigured()) return null;
  const { supabaseServer } = await import("./server");
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser(); // validated by Supabase Auth
  if (!user) return null;
  const { data: { session } } = await sb.auth.getSession(); // only its access token is read, for the aal claim
  const enabled = (user.factors ?? []).some((f) => f.factor_type === "totp" && f.status === "verified");
  const left = enabled ? await sb.rpc("mfa_recovery_codes_left") : null;
  return { enabled, owed: secondStepOwed(user, session?.access_token), codesLeft: typeof left?.data === "number" ? left.data : 0, resetLink: openedByResetLink(session?.access_token) };
}
