import { NextResponse } from "next/server";
import { z } from "zod";
import { fetchAll } from "@/lib/data/fetch-all";
import { EXPORT_ORDER, EXPORT_TABLES, toCsv, withoutSecrets, type ExportTable, type Row } from "@/lib/export/tables";
import { clientKey, rateLimit, userLimit } from "@/lib/ratelimit";
import { isSameOrigin } from "@/lib/security/origin";
import { audit } from "@/lib/supabase/audit";
import { ADMIN_ROLES, orgContext } from "@/lib/supabase/org-context";

export const runtime = "nodejs";

const Query = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("organization") }),
  z.object({ scope: z.literal("table"), table: z.enum(EXPORT_TABLES) }),
  z.object({ scope: z.literal("me") }),
]);

/**
 * Data export. organization: every record as JSON (owner, administrator). table: one table as CSV (same roles).
 * me: the signed-in person's own profile, memberships and actions.
 * Reads run with the user's session, so RLS still limits what can leave. An export that cannot be audited is not sent.
 * POST, not GET, so a link on another site cannot trigger it.
 */
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "bad_origin" }, { status: 403 });
  if (!rateLimit(`export:${clientKey(req)}`, 20).ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const form = await req.formData().catch(() => null);
  const q = Query.safeParse(form ? Object.fromEntries(form) : null);
  if (!q.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const ctx = await orgContext(q.data.scope === "me" ? false : ADMIN_ROLES);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { sb, org, userId } = ctx;
  const ul = await userLimit(sb, "export");
  if (!ul.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(ul.retryAfter) } });

  const read = async (t: ExportTable, onlyMine = false) => withoutSecrets(t, await fetchAll<Row>((from, to) => {
    let s = sb.from(t).select("*", { count: "exact" }).eq("organization_id", org);
    if (onlyMine) s = s.eq("actor_id" as "organization_id", userId); // only asked of audit_logs, which has this column
    return s.order(EXPORT_ORDER[t] ?? "id").range(from, to);
  }));
  const day = new Date().toISOString().slice(0, 10);
  let body: string, name: string, type: string;
  try {
    if (q.data.scope === "table") {
      body = toCsv(await read(q.data.table));
      name = `meridiantech-${q.data.table}-${day}.csv`;
      type = "text/csv; charset=utf-8";
    } else {
      const data: Record<string, unknown> = {
        format: "meridian-export-1", exportedAt: new Date().toISOString(),
        note: "Amounts ending in _minor are integers in the smallest unit of the currency (cents, kuruş).",
      };
      if (q.data.scope === "organization") {
        const { data: o, error } = await sb.from("organizations").select("*").eq("id", org).single();
        if (error) throw error;
        data.organization = o;
        for (const t of EXPORT_TABLES) {
          try { data[t] = await read(t); }
          catch (e) {
            // Migrations 029 and 030 may not be applied yet. Any other failure stops the export: a file with silent gaps would be worse than none.
            if (!["activity_days", "risk_findings", "risk_notes"].includes(t) || (e as { code?: string }).code !== "PGRST205") throw e;
            data[t] = "not in this database yet";
          }
        }
      } else {
        const [profile, members] = await Promise.all([
          sb.from("users").select("*").eq("id", userId).single(),
          sb.from("organization_members").select("organization_id, role, created_at, organizations(name)").eq("user_id", userId),
        ]);
        if (profile.error || members.error) throw new Error("read_failed");
        data.profile = profile.data;
        data.memberships = members.data;
        data.actionsInActiveOrganization = await read("audit_logs", true);
      }
      body = JSON.stringify(data, null, 1);
      name = `meridiantech-${q.data.scope === "me" ? "my-data" : "organization"}-${day}.json`;
      type = "application/json; charset=utf-8";
    }
  } catch {
    return NextResponse.json({ error: "export_failed" }, { status: 500 });
  }
  if (!(await audit(sb, org, userId, "data.exported", null, { ...q.data, bytes: Buffer.byteLength(body) }))) return NextResponse.json({ error: "export_failed" }, { status: 500 });
  return new NextResponse(body, {
    headers: { "Content-Type": type, "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
