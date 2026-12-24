"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { mfaErrorMsg, normalizeRecovery, normalizeTotp, safeAfterMfa, type MfaEnrollStart, type MfaResult, type RecoveryResult } from "../account/mfa";
import { notifySecurity } from "../email/notify";
import { userLimit } from "../ratelimit";
import { audit } from "../supabase/audit";
import { isSupabaseConfigured } from "../supabase/config";

type Sb = Awaited<ReturnType<typeof import("../supabase/server").supabaseServer>>;

async function signedIn(): Promise<{ sb: Sb; userId: string } | null> {
  if (!isSupabaseConfigured()) return null;
  const { supabaseServer } = await import("../supabase/server");
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  return user ? { sb, userId: user.id } : null;
}

/** Written to the active organization's audit log (the session must already satisfy the second step). */
async function note(sb: Sb, userId: string, action: "user.mfa_enabled" | "user.mfa_disabled") {
  const { loadMemberships, pickActive } = await import("../supabase/active-org");
  const mem = await pickActive(await loadMemberships(sb, userId));
  if (mem) await audit(sb, mem.orgId, userId, action, userId);
}

/** Starts TOTP setup: returns the QR code and key once. Nothing is on until a code is confirmed. */
export async function startMfaEnroll(): Promise<MfaEnrollStart> {
  const s = await signedIn();
  if (!s) return { ok: false, msg: "notSignedIn" };
  if (!(await userLimit(s.sb, "mfa")).ok) return { ok: false, msg: "rateLimited" };
  const { data: list, error: listErr } = await s.sb.auth.mfa.listFactors();
  if (listErr || !list) return { ok: false, msg: "failed" };
  if (list.totp.length) return { ok: false, msg: "alreadyOn" };
  // A setup that was started but never confirmed is replaced.
  for (const f of list.all) if (f.factor_type === "totp" && f.status === "unverified") await s.sb.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await s.sb.auth.mfa.enroll({ factorType: "totp", issuer: "MeridianTech", friendlyName: `MeridianTech ${new Date().toISOString().slice(0, 19)}` });
  if (error || !data) return { ok: false, msg: mfaErrorMsg(error?.code) };
  return { ok: true, factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

/** Confirms setup with the first code; the session becomes aal2 and the factor is verified. */
export async function confirmMfaEnroll(_: MfaResult, fd: FormData): Promise<MfaResult> {
  const code = normalizeTotp(fd.get("code"));
  const factorId = z.string().uuid().safeParse(fd.get("factorId"));
  if (!code || !factorId.success) return { ok: false, msg: "badCode" };
  const s = await signedIn();
  if (!s) return { ok: false, msg: "notSignedIn" };
  if (!(await userLimit(s.sb, "mfa")).ok) return { ok: false, msg: "rateLimited" };
  const { error } = await s.sb.auth.mfa.challengeAndVerify({ factorId: factorId.data, code });
  if (error) return { ok: false, msg: mfaErrorMsg(error.code) };
  await note(s.sb, s.userId, "user.mfa_enabled");
  await notifySecurity(s.sb, "mfa_enabled");
  const codes = await newRecoveryCodes(s.sb);
  revalidatePath("/app/settings");
  return codes ? { ok: true, msg: "enabled", codes } : { ok: true, msg: "enabled", codesFailed: true };
}

/** The plain codes exist only in this response; the database keeps hashes. Needs the aal2 session. */
async function newRecoveryCodes(sb: Sb): Promise<string[] | null> {
  const { data, error } = await sb.rpc("generate_mfa_recovery_codes");
  return error || !Array.isArray(data) ? null : (data as string[]);
}

/** Replaces the recovery codes; a current code from the app is required. */
export async function renewRecoveryCodes(_: MfaResult, fd: FormData): Promise<MfaResult> {
  const code = normalizeTotp(fd.get("code"));
  if (!code) return { ok: false, msg: "badCode" };
  const s = await signedIn();
  if (!s) return { ok: false, msg: "notSignedIn" };
  if (!(await userLimit(s.sb, "mfa")).ok) return { ok: false, msg: "rateLimited" };
  const { data: list } = await s.sb.auth.mfa.listFactors();
  const factor = list?.totp[0];
  if (!factor) return { ok: false, msg: "notEnabled" };
  const { error } = await s.sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) return { ok: false, msg: mfaErrorMsg(error.code) };
  const codes = await newRecoveryCodes(s.sb);
  revalidatePath("/app/settings");
  return codes ? { ok: true, msg: "enabled", codes } : { ok: false, msg: "failed" };
}

/** Sign-in without the authenticator: the database checks, spends and limits the code (migration 022). */
export async function redeemRecoveryCode(_: RecoveryResult, fd: FormData): Promise<RecoveryResult> {
  const code = normalizeRecovery(fd.get("code"));
  if (!code) return { ok: false, msg: "invalid" };
  const s = await signedIn();
  if (!s) redirect("/sign-in");
  const { data, error } = await s.sb.rpc("use_mfa_recovery_code", { p_code: code });
  if (error) return { ok: false, msg: "failed" };
  if (data !== "ok") return { ok: false, msg: data === "limited" ? "rateLimited" : "invalid" };
  await notifySecurity(s.sb, "recovery_used");
  redirect("/app/settings?recovered=1");
}

/** Turns two-step verification off; a current code is required even in an aal2 session. */
export async function disableMfa(_: MfaResult, fd: FormData): Promise<MfaResult> {
  const code = normalizeTotp(fd.get("code"));
  if (!code) return { ok: false, msg: "badCode" };
  const s = await signedIn();
  if (!s) return { ok: false, msg: "notSignedIn" };
  if (!(await userLimit(s.sb, "mfa")).ok) return { ok: false, msg: "rateLimited" };
  const { data: list } = await s.sb.auth.mfa.listFactors();
  const factors = list?.totp ?? [];
  if (!factors.length) return { ok: false, msg: "notEnabled" };
  const { error } = await s.sb.auth.mfa.challengeAndVerify({ factorId: factors[0].id, code });
  if (error) return { ok: false, msg: mfaErrorMsg(error.code) };
  await note(s.sb, s.userId, "user.mfa_disabled"); // logged while the second factor still applies
  for (const f of factors) {
    const { error: e } = await s.sb.auth.mfa.unenroll({ factorId: f.id });
    if (e) return { ok: false, msg: "failed" };
  }
  await notifySecurity(s.sb, "mfa_disabled");
  revalidatePath("/app/settings");
  return { ok: true, msg: "disabled" };
}

/** The second step at sign-in. */
export async function verifyMfaLogin(_: MfaResult, fd: FormData): Promise<MfaResult> {
  const next = safeAfterMfa(fd.get("next"));
  const code = normalizeTotp(fd.get("code"));
  if (!code) return { ok: false, msg: "badCode" };
  const s = await signedIn();
  if (!s) redirect("/sign-in");
  if (!(await userLimit(s.sb, "mfa")).ok) return { ok: false, msg: "rateLimited" };
  const { data: list } = await s.sb.auth.mfa.listFactors();
  const factor = list?.totp[0];
  if (!factor) redirect(next);
  const { error } = await s.sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
  if (error) return { ok: false, msg: mfaErrorMsg(error.code) };
  redirect(next);
}
