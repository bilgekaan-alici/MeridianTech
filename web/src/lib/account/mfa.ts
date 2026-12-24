/** Two-step verification (TOTP) helpers without server code, so they can be unit-tested. */

export type MfaMsg = "enabled" | "disabled" | "badCode" | "rateLimited" | "failed" | "notSignedIn" | "alreadyOn" | "notEnabled" | "unavailable";
/** `codes` is filled once, right after recovery codes were created; `codesFailed` when only that step failed. */
export type MfaResult = { ok: boolean; msg: MfaMsg; codes?: string[]; codesFailed?: boolean } | null;
export type RecoveryResult = { ok: false; msg: "invalid" | "rateLimited" | "failed" } | null;
export type MfaEnrollStart = { ok: true; factorId: string; qr: string; secret: string } | { ok: false; msg: MfaMsg };

/** Accepts "123456", "123 456" or "123-456"; returns the six digits, or null. */
export function normalizeTotp(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const d = v.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(d) ? d : null;
}

/** Accepts a recovery code with or without dashes, in any case; returns its 16 hex digits, or null. */
export function normalizeRecovery(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const d = v.replace(/[\s-]/g, "").toLowerCase();
  return /^[0-9a-f]{16}$/.test(d) ? d : null;
}

/** Maps a Supabase Auth error code from enroll/verify to a message key. */
export function mfaErrorMsg(code: string | undefined): MfaMsg {
  switch (code) {
    case "mfa_verification_failed":
    case "mfa_challenge_expired":
    case "mfa_verification_rejected": return "badCode";
    case "over_request_rate_limit": return "rateLimited";
    case "mfa_totp_enroll_not_enabled":
    case "mfa_totp_verify_not_enabled": return "unavailable";
    default: return "failed";
  }
}

/** Pages that show organization data. A session that still owes its second step is sent to /mfa from these. */
export function needsSecondStep(path: string): boolean {
  return ["/app", "/onboarding", "/invite"].some((p) => path === p || path.startsWith(`${p}/`));
}

/** Where to return after the second step: a same-site path inside the protected area, otherwise /app. */
export function safeAfterMfa(v: unknown): string {
  if (typeof v !== "string" || !v.startsWith("/") || v.startsWith("//") || v.includes("\\")) return "/app";
  try {
    const u = new URL(v, "http://same.site");
    if (u.origin !== "http://same.site" || !needsSecondStep(u.pathname)) return "/app";
    return u.pathname + u.search;
  } catch {
    return "/app";
  }
}

/** The claims of an access token. Only read after Supabase Auth has validated that token (getUser). */
export function tokenClaims(token: string | null | undefined): Record<string, unknown> | null {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const json = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
    return json && typeof json === "object" ? json : null;
  } catch {
    return null;
  }
}

export function tokenAal(token: string | null | undefined): string | null {
  const aal = tokenClaims(token)?.aal;
  return typeof aal === "string" ? aal : null;
}

type FactorLike = { status: string; factor_type?: string };

/** True when the user has a verified factor but the session has not passed the second step. */
export function secondStepOwed(user: { factors?: FactorLike[] | null } | null | undefined, accessToken: string | null | undefined): boolean {
  if (!user?.factors?.some((f) => f.status === "verified")) return false;
  return tokenAal(accessToken) !== "aal2";
}

/** Shows a TOTP setup key in blocks of four for manual entry. */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}
