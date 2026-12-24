import { NextResponse } from "next/server";
import { isSameOrigin } from "@/lib/security/origin";
import { declaredTooLarge } from "@/lib/security/body";
import { z } from "zod";
import { INVOICE_FIELDS, invoiceKey, validateInvoiceRows, DEFAULT_TERMS_DAYS } from "@/lib/import/invoices";
import { resolveParties } from "@/lib/import/parties";
import { fetchAll } from "@/lib/data/fetch-all";
import { MAX_IMPORT_BYTES, parseTabular } from "@/lib/import/parse-file";
import { finishImportFile, safeFileName, storeImportFile, jsonField } from "@/lib/import/store-file";
import { clientKey, rateLimit, userLimit } from "@/lib/ratelimit";
import { audit } from "@/lib/supabase/audit";
import { orgContext } from "@/lib/supabase/org-context";

const MapSchema = z.object(Object.fromEntries(INVOICE_FIELDS.map((f) => [f, z.string().max(200).optional()])));
const Kind = z.enum(["receivable", "payable"]);
const Options = z.object({ lines: z.enum(["sum", "repeat"]).optional(), paidOnDue: z.boolean().optional(), plain: z.boolean().optional() });

/**
 * Imports receivable or payable invoices. Creates missing customers/suppliers
 * by name, inserts invoices (existing numbers are skipped, never overwritten)
 * and records the paid amount of newly inserted invoices as a payment.
 * The original file (multipart: file + map + kind) is kept in private storage and parsed here.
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
  const kindP = Kind.safeParse(form?.get("kind"));
  const options = Options.safeParse(jsonField(form?.get("options") ?? "{}"));
  if (!(file instanceof File) || !map.success || !kindP.success || !options.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const { sb, org, base, userId } = ctx;
  const kind = kindP.data;
  const bytes = await file.arrayBuffer();
  const tab = await parseTabular(file.name, bytes);
  if (!tab.ok) return NextResponse.json({ error: tab.error }, { status: tab.error === "too_large" ? 413 : 422 });
  const records = tab.rows;
  const stored = await storeImportFile(ctx, { name: file.name, bytes, ext: tab.ext }, kind);
  if (!stored.ok) return NextResponse.json({ error: stored.error }, { status: 502 });
  const fileName = safeFileName(file.name);
  const fail = async (error: string, status = 400, extra: Record<string, unknown> = {}) => {
    await finishImportFile(ctx, stored.fileId, false, 0, error);
    return NextResponse.json({ error, ...extra }, { status });
  };

  // A voided number may be re-entered by hand, but a bulk re-import must not bring the mistake back.
  const { data: voided, error: ve } = await sb.from("invoices").select("number").eq("organization_id", org).eq("kind", kind).eq("status", "void");
  if (ve) return fail("lookup_failed", 500);
  const voidedKeys = new Set((voided ?? []).map((v) => invoiceKey(v.number as string)));
  const read = validateInvoiceRows(records, map.data, base, [], { ...options.data, kind }).filter((r) => r.row && !r.duplicate).map((r) => r.row!).filter((r) => !voidedKeys.has(invoiceKey(r.number)));
  if (!read.length) {
    await finishImportFile(ctx, stored.fileId, true, 0);
    return NextResponse.json({ inserted: 0, skipped: records.length, fileId: stored.fileId });
  }

  // 1. Parties: create the ones that don't exist yet (unique per organization + name).
  const partyTable = kind === "receivable" ? "customers" : "suppliers";
  const saved = await fetchAll<{ name: string; tax_id: string | null }>((from, to) => sb.from(partyTable).select("name,tax_id", { count: "exact" }).eq("organization_id", org).order("id").range(from, to)).catch(() => null);
  if (!saved) return fail("party_lookup_failed", 500);
  const { rows, conflicts, taxIds } = resolveParties(read, saved.map((x) => ({ name: x.name, taxId: x.tax_id })));
  // Rows held back because a saved company with that name has another tax number: named in the answer, never dropped silently.
  const held = conflicts.map((r) => r.number);
  if (!rows.length) {
    await finishImportFile(ctx, stored.fileId, true, 0, "party_conflict");
    return NextResponse.json({ inserted: 0, skipped: records.length, held, fileId: stored.fileId });
  }
  const names = [...new Set(rows.map((r) => r.party))];
  const firstCurrency = new Map(rows.map((r) => [r.party, r.currency] as const));
  const up = await sb.from(partyTable).upsert(
    names.map((name) => ({ organization_id: org, name, tax_id: taxIds.get(name) ?? null, default_currency: firstCurrency.get(name), payment_terms_days: DEFAULT_TERMS_DAYS })),
    { onConflict: "organization_id,name", ignoreDuplicates: true },
  );
  if (up.error) return fail("party_create_failed");
  // In groups: the names travel in the address of the request, which has a maximum length.
  const partyId = new Map<string, string>();
  for (let i = 0; i < names.length; i += 50) {
    const { data, error: pe } = await sb.from(partyTable).select("id,name").eq("organization_id", org).in("name", names.slice(i, i + 50));
    if (pe || !data) return fail("party_lookup_failed");
    for (const p of data) partyId.set(p.name as string, p.id as string);
  }
  if (names.some((x) => !partyId.has(x))) return fail("party_lookup_failed");

  // 2. Invoices: existing (organization, kind, number) rows are left untouched.
  const payload = rows.map((r) => ({
    organization_id: org, kind, number: r.number,
    customer_id: kind === "receivable" ? partyId.get(r.party) : null,
    supplier_id: kind === "payable" ? partyId.get(r.party) : null,
    issue_date: r.issueDate, due_date: r.dueDate, currency: r.currency,
    subtotal_minor: r.totalMinor - r.taxMinor, tax_minor: r.taxMinor, total_minor: r.totalMinor, status: "open" as const, // paid status follows the payments below (DB trigger)
    imported_file_id: stored.fileId,
  }));
  const { data: inserted, error } = await sb.from("invoices").upsert(payload, { onConflict: "organization_id,kind,number,voided_at", ignoreDuplicates: true }).select("id,number,currency");
  if (error) return fail("insert_failed");

  // 3. Payments only for invoices created by this import.
  const byNumber = new Map(rows.map((r) => [r.number, r]));
  const payments = (inserted ?? []).flatMap((inv) => {
    const r = byNumber.get(inv.number as string);
    return r && r.paidMinor > 0 && r.paidOn ? [{ organization_id: org, invoice_id: inv.id, paid_on: r.paidOn, amount_minor: r.paidMinor, currency: inv.currency }] : [];
  });
  const unpaid: string[] = [];
  if (payments.length && (await sb.from("payments").insert(payments)).error) {
    // One refused payment refuses the whole group, and importing the file again would skip these invoices:
    // save the others one by one and name the ones that are missing.
    const numberOf = new Map((inserted ?? []).map((x) => [x.id as string, x.number as string]));
    for (const p of payments) if ((await sb.from("payments").insert(p)).error) unpaid.push(numberOf.get(p.invoice_id as string)!);
  }
  const n = inserted?.length ?? 0;
  await finishImportFile(ctx, stored.fileId, true, n, unpaid.length ? "payment_insert_failed" : undefined);
  await audit(sb, org, userId, "invoices.imported", stored.fileId, { file: fileName, ...options.data, sha256: stored.sha256, kind, rows: records.length, inserted: n, payments: payments.length - unpaid.length, payments_failed: unpaid.length, parties: names.length, held: held.length, same_file_before: stored.reused });
  return NextResponse.json({ inserted: n, skipped: records.length - n, unpaid, held, fileId: stored.fileId });
}
