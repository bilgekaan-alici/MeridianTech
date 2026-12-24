import { NextResponse } from "next/server";
import { z } from "zod";
import { PdfReadError, renderPdfPage } from "@/lib/documents/pdf";
import { MIME, sniff } from "@/lib/documents/sniff";
import { clientKey, rateLimit } from "@/lib/ratelimit";
import { orgContext } from "@/lib/supabase/org-context";

export const runtime = "nodejs";
const BUCKET = "financial-documents";

/**
 * The original beside the review form, as a picture: a PDF page is drawn on the server, so nothing active inside the
 * file reaches the browser. Members of the document's organization only (RLS on the row and on the storage folder).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.string().uuid().safeParse((await params).id);
  const page = z.coerce.number().int().min(1).max(20).safeParse(new URL(req.url).searchParams.get("page") ?? "1");
  if (!id.success || !page.success) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!rateLimit(`preview:${clientKey(req)}`, 60).ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const ctx = await orgContext(false);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { data } = await ctx.sb.from("document_extractions").select("imported_files(storage_path)").eq("organization_id", ctx.org).eq("id", id.data).maybeSingle();
  const path = (data?.imported_files as unknown as { storage_path: string } | null)?.storage_path;
  if (!path) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const dl = await ctx.sb.storage.from(BUCKET).download(path);
  if (dl.error || !dl.data) return NextResponse.json({ error: "storage_failed" }, { status: 502 });
  const buf = Buffer.from(await dl.data.arrayBuffer());
  const type = sniff(buf);
  const headers = { "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" };
  if (type === "png" || type === "jpeg") return new NextResponse(new Uint8Array(buf), { headers: { ...headers, "Content-Type": MIME[type], "X-Pages": "1" } });
  if (type !== "pdf") return NextResponse.json({ error: "unsupported_format" }, { status: 415 });
  try {
    const { png, pages } = await renderPdfPage(buf, page.data, 1100);
    return new NextResponse(new Uint8Array(png), { headers: { ...headers, "Content-Type": "image/png", "X-Pages": String(pages) } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof PdfReadError ? e.code : "render_failed" }, { status: 422 });
  }
}
