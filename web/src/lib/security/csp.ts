/**
 * Content-Security-Policy for HTML responses, built per request by src/proxy.ts.
 *
 * Scripts: only those carrying this request's nonce (Next.js adds it to its own tags when it finds
 * the nonce in the request's CSP header) and what they load ('strict-dynamic'). No 'unsafe-inline'.
 * 'unsafe-eval' is development-only (React debugging).
 *
 * Styles keep 'unsafe-inline': charts and components set inline `style` attributes, which a nonce
 * cannot cover, and a nonce in style-src would make browsers ignore 'unsafe-inline' and break them.
 */
export function buildCsp({ nonce, isDev, supabaseUrl }: { nonce: string; isDev: boolean; supabaseUrl?: string }): string {
  let supabase = "";
  try {
    supabase = supabaseUrl ? new URL(supabaseUrl).origin : "";
  } catch {
    supabase = "";
  }
  const connect = ["'self'"];
  if (supabase) connect.push(supabase, supabase.replace(/^https:/, "wss:"));
  if (isDev) connect.push("ws://localhost:*", "ws://127.0.0.1:*");

  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** 128 random bits, base64. A fresh value for every request. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
