/**
 * CSRF defence in depth for JSON/multipart route handlers (Server Actions
 * already check Origin inside Next.js). A state-changing request must carry an
 * Origin header whose host equals the host the request was sent to.
 */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}
