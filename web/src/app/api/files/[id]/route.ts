import { NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/supabase/audit";
import { orgContext } from "@/lib/supabase/org-context";

const BUCKET = "financial-documents";

/**
 * Streams an original uploaded file to a member of its organization. The file never gets a
 * public or signed URL: it is read with the user's session (storage RLS checks the folder)
 * and sent as an attachment. Each download is written to the audit log.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const ctx = await orgContext(false);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { data: f, error } = await ctx.sb.from("imported_files").select("id, storage_path, original_name, mime_type")
    .eq("organization_id", ctx.org).eq("id", id.data).maybeSingle();
  if (error) return NextResponse.json({ error: "lookup_failed" }, { status: 500 });
  if (!f) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const dl = await ctx.sb.storage.from(BUCKET).download(f.storage_path as string);
  if (dl.error || !dl.data) return NextResponse.json({ error: "storage_failed" }, { status: 502 });
  await audit(ctx.sb, ctx.org, ctx.userId, "file.downloaded", f.id);
  const name = String(f.original_name);
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new NextResponse(dl.data.stream(), {
    headers: {
      "Content-Type": String(f.mime_type),
      "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
