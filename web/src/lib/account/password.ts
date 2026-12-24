import { tokenClaims } from "./mfa";

/** Rules for a new password, kept free of server code so they can be unit-tested. */
export const PASSWORD_MIN = 10;
/** Supabase Auth hashes with bcrypt, which ignores everything after 72 bytes. */
export const PASSWORD_MAX_BYTES = 72;

export type PasswordInputError = "tooShort" | "tooLong" | "mismatch";
export type PasswordMsg = PasswordInputError | "saved" | "same" | "weak" | "reauth" | "rateLimited" | "failed" | "notSignedIn" | "wrongCurrent" | "network";
export type PasswordResult = { ok: boolean; msg: PasswordMsg } | null;

export function checkNewPassword(password: unknown, confirm: unknown): PasswordInputError | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) return "tooShort";
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return "tooLong";
  if (password !== confirm) return "mismatch";
  return null;
}

const COMMON = /(password|passw0rd|parola|sifre|qwerty|asdf|letmein|welcome|admin|meridian|iloveyou|galatasaray|fenerbahce|besiktas|istanbul|turkiye)/g;
/** 4 or more characters in a row that only count up, down or repeat ("1234", "dcba", "aaaa") add almost nothing. */
function withoutRuns(s: string): string {
  let out = "", i = 0;
  while (i < s.length) {
    let j = i + 1;
    const step = j < s.length ? s.charCodeAt(j) - s.charCodeAt(i) : 9;
    if (Math.abs(step) <= 1) while (j < s.length && s.charCodeAt(j) - s.charCodeAt(j - 1) === step) j++;
    if (j - i >= 4) { out += s[i]; i = j; } else { out += s[i]; i++; }
  }
  return out;
}

export type Strength = "weak" | "medium" | "strong";
/** A rough hint while typing, not a guarantee: Supabase Auth makes the final decision. Null below the minimum length. */
export function passwordStrength(password: string): Strength | null {
  if (password.length < PASSWORD_MIN) return null;
  const plain = password.toLowerCase().replace(/[şŞ]/g, "s").replace(/[ıİi̇]/g, "i").replace(/[çÇ]/g, "c").replace(/[üÜ]/g, "u").replace(/[öÖ]/g, "o").replace(/[ğĞ]/g, "g");
  const rest = withoutRuns(plain.replace(COMMON, "\u0001"));
  const pool = (/[a-zçğıöşü]/.test(password) ? 26 : 0) + (/[A-ZÇĞİÖŞÜ]/.test(password) ? 26 : 0) + (/\d/.test(password) ? 10 : 0) + (/[^\p{L}\d]/u.test(password) ? 20 : 0);
  // Characters that occur again count half.
  const unique = new Set(rest).size, bits = (unique + (rest.length - unique) / 2) * Math.log2(pool || 1);
  return bits < 45 ? "weak" : bits < 65 ? "medium" : "strong";
}

/** True when Supabase Auth could not be reached at all, as opposed to refusing the request. */
export const isNetworkError = (e: unknown): boolean => (e as { name?: string } | null)?.name === "AuthRetryableFetchError" || e instanceof TypeError;

/** Which message to show after a failed sign-in or sign-up. Nothing here reveals whether an account exists to someone without its password. */
export function signInErrorKey(e: { name?: string; code?: string; status?: number }, mode: "sign-in" | "sign-up"): "network" | "tooMany" | "notConfirmed" | "weak" | "badLogin" | "signUpFailed" {
  if (isNetworkError(e)) return "network";
  if (e.status === 429) return "tooMany";
  if (mode === "sign-in") return e.code === "email_not_confirmed" ? "notConfirmed" : "badLogin"; // Supabase checks the password before this
  return e.code === "weak_password" ? "weak" : "signUpFailed";
}

/** How long after opening a reset link a new password can be set without the old one. */
export const RESET_WINDOW_S = 3600;

/**
 * True when this session was opened with a password-reset link within the last hour. Such a user does not
 * know the old password. Read from the signed token (`amr`), never from the page address.
 */
export function openedByResetLink(token: string | null | undefined, now = Date.now()): boolean {
  const amr = tokenClaims(token)?.amr;
  return Array.isArray(amr) && amr.some((m) => m?.method === "recovery" && typeof m.timestamp === "number" && now / 1000 - m.timestamp < RESET_WINDOW_S);
}

/** Maps the error from signing in with the current password to a message key. */
export function currentPasswordErrorMsg(code: string | undefined): "wrongCurrent" | "rateLimited" | "failed" {
  if (code === "invalid_credentials") return "wrongCurrent";
  return code === "over_request_rate_limit" ? "rateLimited" : "failed";
}

/** Maps the error code Supabase Auth returns from updateUser to a message key. */
export function passwordErrorMsg(code: string | undefined): "same" | "weak" | "reauth" | "failed" {
  switch (code) {
    case "same_password": return "same";
    case "weak_password": return "weak";
    case "reauthentication_needed":
    case "reauthentication_not_valid": return "reauth";
    default: return "failed";
  }
}
