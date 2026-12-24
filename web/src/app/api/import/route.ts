import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { isSameOrigin } from "@/lib/security/origin";
import { declaredTooLarge } from "@/lib/security/body";
import { z } from "zod";
import { checkStatement, missingColumns, validateRows, FIELDS } from "@/lib/import/transactions";
import { MAX_IMPORT_BYTES, parseTabular } from "@/lib/import/parse-file";
import { finishImportFile, safeFileName, storeImportFile, jsonField } from "@/lib/import/store-file";
import { clientKey, rateLimit, userLimit } from "@/lib/ratelimit";
import { audit } from "@/lib/supabase/audit";
import { createMainAccount, importAccount, orgContext } from "@/lib/supabase/org-context";

const Options = z.object({ repeats: z.boolean().optional() });
const MapSchema = z.object(Object.fromEntries(FIELDS.map((f) => [f, z.string().max(200).optional()])));

/**
 * Receives the original file (multipart: file + map), keeps it in private storage, parses it
 * on the server and inserts the valid rows under the user's session (RLS enforces role & tenant).
 * Rows come from the stored file, never from the browser, so what is imported is what was kept.
 */
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: "bad_origin" }, { status: 403 });
  const rl = rateLimit(`import:${clientKey(req)}`, 10);
  if (!rl.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  if (declaredTooLarge(req, MAX_IMPORT_BYTES)) return NextResponse.json({ error: "too_large" }, { status: 413 });
  // Session and role first: nobody can make the server read an upload without being allowed to import.
  const ctx = await orgContext(true);
  if (!ctx.ok) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const ul = await userLimit(ctx.sb, "import");
  if (!ul.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(ul.retryAfter) } });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const map = MapSchema.safeParse(jsonField(form?.get("map")));
  const options = Options.safeParse(jsonField(form?.get("options") ?? "{}"));
  const chosen = z.union([z.literal(""), z.string().uuid()]).safeParse(form?.get("account") ?? "");
  if (!(file instanceof File) || !map.success || missingColumns(map.data).length || !options.success || !chosen.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const { sb, org, base, userId } = ctx;
  const account = await importAccount(ctx, chosen.data || null);
  if (account === "unknown") return NextResponse.json({ error: "account_not_found" }, { status: 400 });

  const bytes = await file.arrayBuffer();
  const tab = await parseTabular(file.name, bytes);
  if (!tab.ok) return NextResponse.json({ error: tab.error }, { status: tab.error === "too_large" ? 413 : 422 });
  const records = tab.rows;
  const stored = await storeImportFile(ctx, { name: file.name, bytes, ext: tab.ext }, "transactions");
  if (!stored.ok) return NextResponse.json({ error: stored.error }, { status: 502 });
  const fileName = safeFileName(file.name);

  const checked = validateRows(records, map.data, account?.currency ?? base, [], options.data), statement = checkStatement(checked);
  const rows = checked.filter((r) => r.row && !r.duplicate);
  if (!rows.length) {
    await finishImportFile(ctx, stored.fileId, true, 0);
    return NextResponse.json({ inserted: 0, skipped: records.length, fileId: stored.fileId });
  }
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");

  // Transactions must belong to an account for cash balances to be computed.
  const earliest = rows.reduce((m, r) => (r.row!.bookedOn < m ? r.row!.bookedOn : m), rows[0].row!.bookedOn);
  const accountId = account?.id ?? await createMainAccount(ctx, earliest, statement?.ok && statement.currency === base ? statement.openingMinor : 0);
  if (!accountId) {
    await finishImportFile(ctx, stored.fileId, false, 0, "account_create_failed");
    return NextResponse.json({ error: "account_create_failed" }, { status: 400 });
  }
  // The same fee on the same day at two banks is two movements. The first account keeps the older form, so rows imported before are still recognised.
  const scope = account && !account.main ? `${org}|${accountId}` : org;

  const payload = rows.map((r) => ({
    organization_id: org, account_id: accountId, booked_on: r.row!.bookedOn, direction: r.row!.direction, amount_minor: r.row!.amountMinor,
    currency: r.row!.currency, counterparty: r.row!.counterparty, description: r.row!.description, category: r.row!.category,
    source: "import", dedupe_hash: sha(`${scope}|${r.key!}`), imported_file_id: stored.fileId,
  }));
  // ignoreDuplicates relies on the (organization_id, dedupe_hash) unique constraint.
  const { data, error } = await sb.from("transactions").upsert(payload, { onConflict: "organization_id,dedupe_hash", ignoreDuplicates: true }).select("id");
  if (error) {
    const reason = /plan limit/.test(error.message) ? "plan_limit" : "insert_failed";
    await finishImportFile(ctx, stored.fileId, false, 0, reason);
    return NextResponse.json({ error: reason }, { status: reason === "plan_limit" ? 402 : 400 });
  }
  const n = data?.length ?? 0;
  await finishImportFile(ctx, stored.fileId, true, n);
  await audit(sb, org, userId, "transactions.imported", stored.fileId, { file: fileName, account: accountId, ...options.data, sha256: stored.sha256, rows: records.length, inserted: n, same_file_before: stored.reused });
  return NextResponse.json({ inserted: n, skipped: records.length - n, fileId: stored.fileId });
}
