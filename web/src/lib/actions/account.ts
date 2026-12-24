"use server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { checkNewPassword, currentPasswordErrorMsg, openedByResetLink, isNetworkError, passwordErrorMsg, type PasswordResult } from "../account/password";
import { notifySecurity } from "../email/notify";
import { userLimit } from "../ratelimit";
import { ORG_COOKIE } from "../supabase/active-org";
import { isSupabaseConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from "../supabase/config";
import { audit } from "../supabase/audit";
import { orgContext } from "../supabase/org-context";

/** Ends the session on this device and clears the chosen organization. */
export async function signOut(): Promise<void> {
  if (isSupabaseConfigured()) {
    const { supabaseServer } = await import("../supabase/server");
    const sb = await supabaseServer();
    await sb.auth.signOut({ scope: "local" });
  }
  (await cookies()).delete(ORG_COOKIE);
  redirect("/sign-in");
}

/**
 * Sets a new password for the signed-in user. The current password is required, except in the first hour
 * after opening a reset link ("forgot password" lands on Settings). Rate-limited per user, so it cannot be
 * used to guess the current password, and written to the audit log.
 */
export async function changePassword(_: PasswordResult, fd: FormData): Promise<PasswordResult> {
  const password = fd.get("password");
  const bad = checkNewPassword(password, fd.get("confirm"));
  if (bad) return { ok: false, msg: bad };
  if (!isSupabaseConfigured()) return { ok: false, msg: "notSignedIn" };
  const { supabaseServer } = await import("../supabase/server");
  const sb = await supabaseServer();
  const { data: { user }, error: noUser } = await sb.auth.getUser();
  if (!user) return { ok: false, msg: isNetworkError(noUser) ? "network" : "notSignedIn" };
  const rl = await userLimit(sb, "password");
  if (!rl.ok) return { ok: false, msg: "rateLimited" };

  const { data: { session } } = await sb.auth.getSession(); // only its access token is read, for the amr claim
  if (!openedByResetLink(session?.access_token)) {
    const current = fd.get("current");
    if (typeof current !== "string" || !current || !user.email) return { ok: false, msg: "wrongCurrent" };
    // A separate client without cookies: checking the password must not replace the user's own session.
    const { createClient } = await import("@supabase/supabase-js");
    const check = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: wrong } = await check.auth.signInWithPassword({ email: user.email, password: current });
    if (wrong) return { ok: false, msg: isNetworkError(wrong) ? "network" : currentPasswordErrorMsg(wrong.code) };
    await check.auth.signOut({ scope: "local" });
  }

  const { error } = await sb.auth.updateUser({ password: password as string });
  if (error) return { ok: false, msg: isNetworkError(error) ? "network" : passwordErrorMsg(error.code) };
  // Whoever was signed in with the old password has to sign in again.
  await sb.auth.signOut({ scope: "others" });

  const { loadMemberships, pickActive } = await import("../supabase/active-org");
  const mem = await pickActive(await loadMemberships(sb, user.id));
  if (mem) await audit(sb, mem.orgId, user.id, "user.password_changed", user.id);
  await notifySecurity(sb, "password_changed");
  return { ok: true, msg: "saved" };
}

/** Ends every other session of the signed-in user and writes it to the audit log. */
export async function signOutOthers(): Promise<{ ok: boolean }> {
  if (!isSupabaseConfigured()) return { ok: false };
  const { supabaseServer } = await import("../supabase/server");
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false };
  const { error } = await sb.auth.signOut({ scope: "others" });
  if (error) return { ok: false };
  const { loadMemberships, pickActive } = await import("../supabase/active-org");
  const mem = await pickActive(await loadMemberships(sb, user.id));
  if (mem) await audit(sb, mem.orgId, user.id, "user.sessions_revoked", user.id);
  return { ok: true };
}

export type ProfileResult = { ok: boolean; msg: "saved" | "failed" | "invalid" } | null;

export async function saveProfile(_: ProfileResult, fd: FormData): Promise<ProfileResult> {
  const name = String(fd.get("fullName") ?? "").trim();
  if (name.length > 120) return { ok: false, msg: "invalid" };
  if (!isSupabaseConfigured()) return { ok: false, msg: "failed" };
  const { supabaseServer } = await import("../supabase/server");
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false, msg: "failed" };
  const { data, error } = await sb.from("users").update({ full_name: name || null }).eq("id", user.id).select("id").maybeSingle();
  if (error || !data) return { ok: false, msg: "failed" };
  revalidatePath("/app", "layout");
  return { ok: true, msg: "saved" };
}

export type DeletionResult = { ok: boolean; msg: "requested" | "withdrawn" | "lastOwner" | "nameMismatch" | "already" | "error" } | null;

/** Records a deletion request (30-day wait, can be withdrawn). It deletes nothing; see migration 022. */
export async function requestDeletion(_: DeletionResult, fd: FormData): Promise<DeletionResult> {
  const kind = fd.get("kind") === "organization" ? "organization" : "account";
  const ctx = await orgContext(kind === "organization" ? ["owner"] : false);
  if (!ctx.ok) return { ok: false, msg: "error" };
  const [{ data: o }, { data: { user } }] = await Promise.all([
    ctx.sb.from("organizations").select("name").eq("id", ctx.org).single(), ctx.sb.auth.getUser(),
  ]);
  const expected = kind === "organization" ? o?.name : user?.email;
  if (!expected || String(fd.get("confirm") ?? "").trim() !== expected.trim()) return { ok: false, msg: "nameMismatch" };
  const { error } = await ctx.sb.rpc("request_deletion", { p_kind: kind, p_org: kind === "organization" ? ctx.org : null, p_reason: String(fd.get("reason") ?? "").slice(0, 500) || null });
  if (error) return { ok: false, msg: error.code === "23505" ? "already" : /last owner/.test(error.message) ? "lastOwner" : "error" };
  revalidatePath("/app/settings");
  return { ok: true, msg: "requested" };
}

export async function withdrawDeletion(_: DeletionResult, fd: FormData): Promise<DeletionResult> {
  const ctx = await orgContext(false);
  if (!ctx.ok) return { ok: false, msg: "error" };
  const { error } = await ctx.sb.rpc("cancel_deletion", { p_id: String(fd.get("id") ?? "") });
  if (error) return { ok: false, msg: "error" };
  revalidatePath("/app/settings");
  return { ok: true, msg: "withdrawn" };
}

/** Owner or admin: allow or stop sending figures and names to the language-model provider. Audited by the database. */
export async function setAiProcessing(_: ProfileResult, fd: FormData): Promise<ProfileResult> {
  const ctx = await orgContext(["owner", "admin"]);
  if (!ctx.ok) return { ok: false, msg: "failed" };
  const { data, error } = await ctx.sb.from("organizations").update({ ai_enabled: fd.get("enabled") === "true" }).eq("id", ctx.org).select("id").maybeSingle();
  if (error || !data) return { ok: false, msg: "failed" };
  revalidatePath("/app", "layout");
  return { ok: true, msg: "saved" };
}
