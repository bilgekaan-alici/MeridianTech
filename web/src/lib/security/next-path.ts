/**
 * Where to go after sign-in/sign-up. Only an invitation link is accepted, so the
 * parameter can never become an open redirect.
 */
export function safeNext(v: unknown): string | null {
  return typeof v === "string" && /^\/invite\/[0-9a-f]{64}$/.test(v) ? v : null;
}

/** A path on this site, or null. Browsers read a backslash as a slash, so "/\\evil.com" would leave the site. */
export function sameSitePath(v: string | null): string | null {
  if (!v?.startsWith("/") || /[\\\u0000-\u001f]/.test(v)) return null;
  try {
    const u = new URL(v, "http://same.site");
    return u.origin === "http://same.site" ? u.pathname + u.search : null;
  } catch { return null; }
}
