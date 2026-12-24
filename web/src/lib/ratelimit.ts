/**
 * Two layers:
 * - rateLimit(): in-memory, per server instance, keyed by client IP. A cheap first
 *   line that also covers anonymous demo use; it does not hold across instances.
 * - userLimit(): counted in the database (public.consume_rate_limit), keyed by the
 *   signed-in user, so it holds across instances. The limits are defined in SQL,
 *   not here, so a client calling the RPC directly cannot choose its own.
 */
const hits = new Map<string, { count: number; reset: number }>();

export function rateLimit(key: string, limit = 30, windowMs = 60_000): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.reset < now) { hits.set(key, { count: 1, reset: now + windowMs }); return { ok: true, retryAfter: 0 }; }
  h.count++;
  return h.count > limit ? { ok: false, retryAfter: Math.ceil((h.reset - now) / 1000) } : { ok: true, retryAfter: 0 };
}

export type LimitBucket = "import" | "documents" | "agents" | "invite" | "password" | "mfa" | "export" | "billing";

/** Fails closed: if the counter cannot be read, the request is refused. */
export async function userLimit(
  sb: { rpc: (fn: "consume_rate_limit", args: { p_bucket: string }) => PromiseLike<{ data: unknown; error: unknown }> },
  bucket: LimitBucket,
): Promise<{ ok: boolean; retryAfter: number }> {
  const { data, error } = await sb.rpc("consume_rate_limit", { p_bucket: bucket });
  if (error || typeof data !== "number") return { ok: false, retryAfter: 60 };
  return { ok: data === 0, retryAfter: data };
}

export function clientKey(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}
