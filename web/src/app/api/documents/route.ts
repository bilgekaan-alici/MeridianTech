import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { parseXmlDocument, suggestKind } from "@/lib/documents";
import { EXT, MIME, sniff } from "@/lib/documents/sniff";
import { MAX_XML_BYTES } from "@/lib/documents/ubl-tr";
import { readVisualDocument } from "@/lib/documents/visual";
import { isUuid } from "@/lib/documents/tr-ids";
import { clientKey, rateLimit, userLimit } from "@/lib/ratelimit";
import { isSameOrigin } from "@/lib/security/origin";
import { declaredTooLarge } from "@/lib/security/body";
import { asJson } from "@/lib/supabase/json";
import { audit } from "@/lib/supabase/audit";
import { orgContext } from "@/lib/supabase/org-context";

export const runtime = "nodejs";
/** Reading a scan takes seconds per page. */
export const maxDuration = 120;
const MAX_BYTES = 10 * 1024 * 1024; // same as the storage bucket
const BUCKET = "financial-documents";

/** Decode using the XML declaration's encoding (e-Fatura is UTF-8; legacy Turkish encodings are tolerated). */
function decodeXml(buf: Buffer): string {
  const head = buf.subarray(0, 200).toString("latin1");
  const enc = /encoding=["']([\w-]+)["']/i.exec(head)?.[1]?.toLowerCase() ?? "utf-8";
  try { return new TextDecoder(enc).decode(buf); } catch { return new TextDecoder("utf-8").decode(buf); }
}
const safeName = (n: string) => n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-200) || "document";

/**
 * Upload one document (e-invoice XML, PDF, PNG or JPEG): validate → read → store the original in the
 * private bucket → record file + extraction (status needs_review). Never
 * creates financial records; that requires confirmation on the review page.
 */
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "bad_origin" }, { status: 403 });
  const rl = rateLimit(`docs:${clientKey(req)}`, 60);
  if (!rl.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
  if (declaredTooLarge(req, MAX_BYTES)) return NextResponse.json({ error: "too_large" }, { status: 413 });
  const ctx = await orgContext(true);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const ul = await userLimit(ctx.sb, "documents");
  if (!ul.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(ul.retryAfter) } });
  const { sb, org, userId } = ctx;

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "no_file" }, { status: 400 });
  const name = safeName(file.name);
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "too_large" }, { status: 413 });
  if (file.size === 0) return NextResponse.json({ error: "empty" }, { status: 400 });
  const buf = Buffer.from(await file.arrayBuffer());
  const sha = createHash("sha256").update(buf).digest("hex");
  const reject = async (error: string, status = 422) => {
    await audit(sb, org, userId, "document.upload_rejected", null, { file: name, size: file.size, reason: error });
    return NextResponse.json({ error, file: name }, { status });
  };

  // Before the slow part: the database refuses a document over the monthly limit anyway.
  const { data: plan } = await sb.rpc("plan_usage", { p_org: org });
  const docs = (plan as { metric: string; used: number; max_allowed: number | null }[] | null)?.find((x) => x.metric === "documents");
  if (docs && docs.max_allowed !== null && docs.used >= docs.max_allowed) return reject("plan_limit", 402);

  const type = sniff(buf);
  if (!type) return reject("unsupported_format");
  if (type === "xml" && buf.length > MAX_XML_BYTES) return reject("too_large", 413);

  // The same file that is waiting for review or already became an invoice is not read again.
  const { data: existingFile } = await sb.from("imported_files").select("id").eq("organization_id", org).eq("sha256", sha).maybeSingle();
  if (existingFile) {
    const { data: open } = await sb.from("document_extractions").select("id,status").eq("organization_id", org).eq("imported_file_id", existingFile.id).in("status", ["needs_review", "confirmed"]).limit(1).maybeSingle();
    if (open) return NextResponse.json({ id: open.id, status: open.status, duplicate: true, file: name });
  }

  const parsed = type === "xml" ? parseXmlDocument(decodeXml(buf)) : await readVisualDocument(buf, type);
  if (!parsed) return reject("unsupported_format");
  if (!parsed.ok) return reject(parsed.error);
  const inv = parsed.invoice, format = inv.format;
  const docUuid = inv.uuid && isUuid(inv.uuid) ? inv.uuid.toLowerCase() : null;

  // Same ETTN already pending or confirmed → duplicate.
  if (docUuid) {
    const { data: dup } = await sb.from("document_extractions").select("id,status").eq("organization_id", org).eq("document_uuid", docUuid).in("status", ["needs_review", "confirmed"]).maybeSingle();
    if (dup) return NextResponse.json({ id: dup.id, status: dup.status, duplicate: true, file: name });
  }
  const { data: invDup } = docUuid ? await sb.from("invoices").select("id").eq("organization_id", org).eq("external_uuid", docUuid).is("voided_at", null).maybeSingle() : { data: null };
  if (invDup) return reject("invoice_exists", 409);

  let fileId = existingFile?.id as string | undefined;
  if (!fileId) {
    const path = `${org}/documents/${sha}.${EXT[type]}`;
    const up = await sb.storage.from(BUCKET).upload(path, buf, { contentType: MIME[type], upsert: false });
    if (up.error && !/exists|duplicate/i.test(up.error.message)) return NextResponse.json({ error: "storage_failed" }, { status: 502 });
    const f = await sb.from("imported_files").insert({ organization_id: org, storage_path: path, original_name: name, mime_type: MIME[type], size_bytes: buf.length, sha256: sha, status: "needs_review", kind: type === "xml" ? "ubl" : type === "pdf" ? "pdf" : "image", uploaded_by: userId }).select("id").single();
    if (f.error) return NextResponse.json({ error: "save_failed" }, { status: 500 });
    fileId = f.data.id as string;
  } else {
    // Same file again after a rejection or a voided invoice: back to review.
    await sb.from("imported_files").update({ status: "needs_review" }).eq("organization_id", org).eq("id", fileId);
  }

  const { data: orgRow } = await sb.from("organizations").select("name,tax_id").eq("id", org).single();
  const suggestion = suggestKind(inv, { name: orgRow?.name ?? "", taxId: orgRow?.tax_id ?? null });
  const ex = await sb.from("document_extractions").insert({
    organization_id: org, imported_file_id: fileId, format, parser_version: parsed.parserVersion, status: "needs_review",
    document_number: inv.number?.slice(0, 100) ?? null, document_uuid: docUuid, suggested_kind: suggestion.kind, suggestion_basis: suggestion.basis,
    extracted: asJson(inv), issues: asJson(parsed.issues), created_by: userId,
  }).select("id").single();
  if (ex.error && /plan limit/.test(ex.error.message)) return reject("plan_limit", 402);
  if (ex.error) return NextResponse.json({ error: ex.error.code === "23505" ? "duplicate_document" : "save_failed" }, { status: ex.error.code === "23505" ? 409 : 500 });
  await audit(sb, org, userId, "document.uploaded", ex.data.id, { file: name, sha256: sha, format, parser: parsed.parserVersion, number: inv.number, issues: parsed.issues.length });
  return NextResponse.json({ id: ex.data.id, status: "needs_review", file: name, issues: parsed.issues.length });
}
