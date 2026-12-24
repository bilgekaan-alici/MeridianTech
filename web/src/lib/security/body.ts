/** Room for multipart framing and the small text fields sent next to the file. */
export const MULTIPART_OVERHEAD = 64 * 1024;

/**
 * True when the request says its body is larger than allowed. Checked before the body is read, so an
 * oversized upload is refused without being buffered. A request without Content-Length is not refused
 * here; the per-file size checks after parsing still apply.
 */
export function declaredTooLarge(req: Request, maxBytes: number): boolean {
  const raw = req.headers.get("content-length");
  if (raw === null) return false;
  const len = Number(raw);
  return Number.isFinite(len) && len > maxBytes + MULTIPART_OVERHEAD;
}

/** Parses a JSON body of at most `maxBytes`, counting the bytes that actually arrive. Throws otherwise. */
export async function readJsonLimited(req: Request, maxBytes: number): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new Error("empty");
  const parts: Uint8Array[] = [];
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > maxBytes) { await reader.cancel(); throw new Error("too_large"); }
    parts.push(value);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}
