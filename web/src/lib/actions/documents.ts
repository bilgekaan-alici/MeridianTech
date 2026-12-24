"use server";
/**
 * Review decisions for document extractions. Confirmation runs the confirm_document SQL function: the customer or supplier,
 * the invoice, the status and the audit entry in one transaction. Only the same tax number joins a document to a saved
 * company by itself; otherwise a person chooses. The ETTN and invoice-number unique indexes stop duplicates.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CURRENCIES } from "../finance/types";
import { isValidISODate } from "../finance/dates";
import { parseAmount } from "../import/transactions";
import { isValidTckn, isValidVkn } from "../documents/tr-ids";
import { audit, functionMissing } from "../supabase/audit";
import { loadParties } from "../documents/saved-parties";
import { matchParty } from "../documents/party-match";
import { orgContext, ADMIN_ROLES } from "../supabase/org-context";
import type { ActionResult } from "./finance";

const fail = (msg: string): ActionResult => ({ ok: false, msg });
const date = z.string().refine(isValidISODate, "date");
const amount = z.string().max(30).transform((s, c) => {
  const v = parseAmount(s || "0");
  if (v === null || v < 0) { c.addIssue({ code: "custom", message: "amount" }); return z.NEVER; }
  return v;
});
const taxId = z.string().trim().max(11).optional().transform((s) => (s ? s : null))
  .refine((s) => s === null || isValidVkn(s) || isValidTckn(s), "taxIdInvalid");

const Confirm = z.object({
  id: z.string().uuid(),
  kind: z.enum(["receivable", "payable"]),
  number: z.string().trim().min(1).max(60),
  party: z.string().trim().min(1).max(200).transform((s) => (/^[=+\-@]/.test(s) ? `'${s}` : s)),
  partyTaxId: taxId,
  issueDate: date,
  dueDate: date,
  currency: z.enum(CURRENCIES),
  subtotal: amount,
  tax: amount,
  /** The saved record a person chose, "new", or empty when there was nothing to choose. */
  partyChoice: z.string().uuid().or(z.enum(["", "new"])).default(""),
  note: z.string().trim().max(500).optional(),
  ack: z.string().optional(),
});

export async function confirmExtraction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = Confirm.safeParse(Object.fromEntries(fd));
  if (!p.success) {
    const m = p.error.issues[0]?.message ?? "invalid";
    return fail(["date", "amount", "taxIdInvalid"].includes(m) ? m : "invalid");
  }
  const f = p.data;
  if (f.subtotal + f.tax <= 0) return fail("amount");
  if (f.dueDate < f.issueDate) return fail("dueBeforeIssue");
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org } = ctx;
  const { data: ex } = await sb.from("document_extractions").select("id,status,issues,format").eq("organization_id", org).eq("id", f.id).maybeSingle();
  if (!ex) return fail("notFound");
  if (ex.status !== "needs_review") return fail("alreadyDecided");
  // Documents with blocking issues, and everything read from a PDF or scan, need an explicit acknowledgement
  // that the values were checked against the original.
  const hasErrors = ex.format !== "ubl-tr" || ((ex.issues ?? []) as { severity: string }[]).some((i) => i.severity === "error");
  if (hasErrors && f.ack !== "on") return fail("ackRequired");

  const doc = { p_id: f.id, p_kind: f.kind, p_number: f.number, p_party_tax_id: f.partyTaxId, p_issue: f.issueDate, p_due: f.dueDate, p_currency: f.currency, p_subtotal: f.subtotal, p_tax: f.tax, p_note: f.note || null };
  const chosen = f.partyChoice && f.partyChoice !== "new" ? f.partyChoice : null;
  let { error } = await sb.rpc("confirm_document", { ...doc, p_party: f.party, p_party_id: chosen, p_new_party: f.partyChoice === "new" });
  if (functionMissing(error)) {
    // Before migration 030 the database joins by number or by name. It is asked only when that gives exactly what the person chose.
    const saved = await loadParties(sb, org, f.kind), m = matchParty(f.party, f.partyTaxId, saved), to = m.match ?? saved.find((s) => s.id === chosen) ?? null;
    if (m.kind === "same_name" && !f.partyChoice) return fail("partyDecision");
    if (to ? !!f.partyTaxId && !!to.taxId && to.taxId !== f.partyTaxId : saved.some((s) => s.name.toLowerCase() === f.party.toLowerCase())) return fail(to ? "partyTaxMismatch" : "partyNameTaken");
    ({ error } = await sb.rpc("confirm_document_extraction", { ...doc, p_party: to?.name ?? f.party }));
  }
  if (error) {
    if (/party decision required/.test(error.message)) return fail("partyDecision");
    if (/tax id mismatch/.test(error.message)) return fail("partyTaxMismatch");
    if (/party name taken/.test(error.message)) return fail("partyNameTaken");
    if (error.code === "23505") return fail(/external_uuid/.test(error.message) ? "duplicateDocument" : "duplicateNumber");
    if (error.code === "42501") return fail("forbidden");
    if (/already decided/.test(error.message)) return fail("alreadyDecided");
    return fail("saveFailed");
  }
  revalidatePath("/app", "layout");
  return { ok: true, msg: "documentConfirmed" };
}

export async function rejectExtraction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = z.object({ id: z.string().uuid(), note: z.string().trim().max(500).optional() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return fail("invalid");
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const { error } = await ctx.sb.rpc("reject_document_extraction", { p_id: p.data.id, p_note: p.data.note || null });
  if (error) return fail(error.code === "42501" ? "forbidden" : /already decided/.test(error.message) ? "alreadyDecided" : "saveFailed");
  revalidatePath("/app/documents");
  return { ok: true, msg: "documentRejected" };
}

/** Company tax ID, used to tell whether an e-invoice is a sale (receivable) or a purchase (payable). */
export async function saveOrgTaxId(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = z.object({ taxId }).safeParse(Object.fromEntries(fd));
  if (!p.success) return fail("taxIdInvalid");
  const ctx = await orgContext(ADMIN_ROLES);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org, userId } = ctx;
  const { error } = await sb.from("organizations").update({ tax_id: p.data.taxId, updated_at: new Date().toISOString() }).eq("id", org);
  if (error) return fail("saveFailed");
  await audit(sb, org, userId, "organization.tax_id_updated", org, { set: p.data.taxId !== null });
  revalidatePath("/app/settings");
  return { ok: true, msg: "taxIdSaved" };
}
