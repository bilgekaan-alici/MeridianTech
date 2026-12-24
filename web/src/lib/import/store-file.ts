import "server-only";
import { createHash } from "node:crypto";
import type { OrgContext } from "../supabase/org-context";
import { IMPORT_MIME, type ImportExt } from "./parse-file";

const BUCKET = "financial-documents";
type Ctx = Extract<OrgContext, { ok: true }>;

/** Parses a JSON form field; anything unparsable becomes undefined (and fails schema validation). */
export function jsonField(v: unknown): unknown {
  if (typeof v !== "string" || v.length > 20_000) return undefined;
  try { return JSON.parse(v); } catch { return undefined; }
}

export const safeFileName = (n: string) => n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-200) || "import";

/**
 * Keeps the original import file in the private bucket (path starts with the organization id,
 * so storage RLS scopes it) and records it in imported_files. The same bytes are stored once:
 * a second import of the same file reuses the row. Objects cannot be updated or deleted by users.
 */
export async function storeImportFile(
  ctx: Ctx, file: { name: string; bytes: ArrayBuffer; ext: ImportExt }, kind: "transactions" | "receivable" | "payable",
): Promise<{ ok: true; fileId: string; sha256: string; reused: boolean } | { ok: false; error: "storage_failed" | "save_failed" }> {
  const buf = Buffer.from(file.bytes);
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const { data: existing, error: le } = await ctx.sb.from("imported_files").select("id").eq("organization_id", ctx.org).eq("sha256", sha256).maybeSingle();
  if (le) return { ok: false, error: "save_failed" };
  if (existing) return { ok: true, fileId: existing.id as string, sha256, reused: true };

  const path = `${ctx.org}/imports/${sha256}.${file.ext}`;
  const up = await ctx.sb.storage.from(BUCKET).upload(path, buf, { contentType: IMPORT_MIME[file.ext], upsert: false });
  if (up.error && !/exists|duplicate/i.test(up.error.message)) return { ok: false, error: "storage_failed" };
  const ins = await ctx.sb.from("imported_files").insert({
    organization_id: ctx.org, storage_path: path, original_name: safeFileName(file.name), mime_type: IMPORT_MIME[file.ext],
    size_bytes: buf.length, sha256, status: "parsed", kind, uploaded_by: ctx.userId,
  }).select("id").single();
  if (ins.error) return { ok: false, error: "save_failed" };
  return { ok: true, fileId: ins.data.id as string, sha256, reused: false };
}

/** Records the outcome on the file row (status committed/failed, rows inserted). */
export async function finishImportFile(ctx: Ctx, fileId: string, ok: boolean, rows: number, error?: string) {
  await ctx.sb.from("imported_files").update(ok ? { status: "committed", row_count: rows, ...(error ? { error_summary: error } : {}) } : { status: "failed", error_summary: error ?? "insert_failed" })
    .eq("organization_id", ctx.org).eq("id", fileId);
}
