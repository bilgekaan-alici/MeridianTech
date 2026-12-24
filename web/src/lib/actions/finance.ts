"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CURRENCIES } from "../finance/types";
import { isValidISODate } from "../finance/dates";
import { parseAmount } from "../import/transactions";
import { audit } from "../supabase/audit";
import { orgContext } from "../supabase/org-context";
import { samePartyNames } from "../import/parties";
import { fetchAll } from "../data/fetch-all";

/** Message keys are translated on the client (t.forms.msg). */
/** `at` changes on every successful save, so a form can remount and clear itself. */
export type ActionResult = { ok: boolean; msg: string; at?: number } | null;

const date = z.string().refine(isValidISODate, "date");
const money = z.string().transform((s, c) => {
  const v = parseAmount(s || "0");
  if (v === null) { c.addIssue({ code: "custom", message: "amount" }); return z.NEVER; }
  return v;
});
const text = (max: number) => z.string().trim().min(1).max(max).transform((s) => (/^[=+\-@]/.test(s) ? `'${s}` : s));
const fail = (msg: string): ActionResult => ({ ok: false, msg });
const firstIssue = (e: z.ZodError) => String(e.issues[0]?.message && e.issues[0].message.length < 20 ? e.issues[0].message : e.issues[0]?.path[0] ?? "invalid");

// ------------------------------------------------------------------ invoices

const InvoiceForm = z.object({
  kind: z.enum(["receivable", "payable"]),
  number: text(60),
  party: text(200),
  issueDate: date,
  dueDate: date,
  currency: z.enum(CURRENCIES),
  total: money,
  tax: money,
});

export async function createInvoice(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = InvoiceForm.safeParse(Object.fromEntries(fd));
  if (!p.success) return fail(firstIssue(p.error));
  const f = p.data;
  if (f.total <= 0) return fail("amount");
  if (f.tax < 0 || f.tax > f.total) return fail("tax");
  if (f.dueDate < f.issueDate) return fail("dueBeforeIssue");
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org, userId } = ctx;

  const table = f.kind === "receivable" ? "customers" : "suppliers";
  const saved = await fetchAll<{ name: string }>((from, to) => sb.from(table).select("name", { count: "exact" }).eq("organization_id", org).order("id").range(from, to)).catch(() => null);
  if (!saved) return fail("saveFailed");
  const partyName = samePartyNames([f.party], saved.map((x) => x.name)).get(f.party)!;
  const up = await sb.from(table).upsert({ organization_id: org, name: partyName, default_currency: f.currency }, { onConflict: "organization_id,name", ignoreDuplicates: true });
  if (up.error) return fail("saveFailed");
  const { data: party } = await sb.from(table).select("id").eq("organization_id", org).eq("name", partyName).maybeSingle();
  if (!party) return fail("saveFailed");

  const { data, error } = await sb.from("invoices").insert({
    organization_id: org, kind: f.kind, number: f.number,
    customer_id: f.kind === "receivable" ? party.id : null, supplier_id: f.kind === "payable" ? party.id : null,
    issue_date: f.issueDate, due_date: f.dueDate, currency: f.currency,
    subtotal_minor: f.total - f.tax, tax_minor: f.tax, total_minor: f.total, status: "open",
  }).select("id").single();
  if (error) return fail(error.code === "23505" ? "duplicateNumber" : "saveFailed");
  await audit(sb, org, userId, "invoice.created", data.id, { kind: f.kind, number: f.number, source: "manual" });
  revalidatePath("/app", "layout");
  return { ok: true, msg: "invoiceSaved", at: Date.now() };
}

const PaymentForm = z.object({ invoiceId: z.string().uuid(), paidOn: date, amount: money });

/** Records a payment against an invoice. Does not touch bank balances — cash comes from bank transactions. */
export async function recordPayment(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = PaymentForm.safeParse(Object.fromEntries(fd));
  if (!p.success) return fail(firstIssue(p.error));
  const f = p.data;
  if (f.amount <= 0) return fail("amount");
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org, userId } = ctx;
  const { data: inv } = await sb.from("invoices").select("id,number,total_minor,currency,issue_date,status").eq("organization_id", org).eq("id", f.invoiceId).maybeSingle();
  if (!inv) return fail("notFound");
  if (inv.status === "void") return fail("voidInvoice");
  if (f.paidOn < inv.issue_date) return fail("paymentBeforeIssue");
  const { data: prior } = await sb.from("payments").select("amount_minor").eq("invoice_id", inv.id).is("reversed_at", null);
  const paidSoFar = (prior ?? []).reduce((s, x) => s + Number(x.amount_minor), 0);
  const total = Number(inv.total_minor);
  if (paidSoFar + f.amount > total) return fail("overpayment");

  const { error } = await sb.from("payments").insert({ organization_id: org, invoice_id: inv.id, paid_on: f.paidOn, amount_minor: f.amount, currency: inv.currency });
  // The payments_integrity trigger re-checks the total under a row lock (concurrent requests),
  // and payments_refresh_invoice sets the invoice status from its live payments.
  if (error) return fail(error.code === "23514" && /exceed/.test(error.message) ? "overpayment" : "saveFailed");
  await audit(sb, org, userId, "payment.recorded", inv.id, { number: inv.number, amount_minor: f.amount, paid_on: f.paidOn });
  revalidatePath("/app", "layout");
  return { ok: true, msg: "paymentSaved" };
}

/**
 * Voids an invoice entered by mistake. Nothing is deleted: void_invoice (SQL, invoker rights)
 * stores the reason, closes open match proposals, frees the number/ETTN for re-entry and writes
 * the audit log in one transaction. Refused when the invoice has payments; cannot be undone.
 */
export async function voidInvoice(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = z.object({ invoiceId: z.string().uuid(), reason: z.string().trim().min(3).max(500) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return fail(p.error.issues[0]?.path[0] === "reason" ? "voidReasonRequired" : "invalid");
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org } = ctx;
  const { data: inv } = await sb.from("invoices").select("id").eq("organization_id", org).eq("id", p.data.invoiceId).maybeSingle();
  if (!inv) return fail("notFound");
  const { error } = await sb.rpc("void_invoice", { p_id: inv.id, p_reason: p.data.reason });
  if (error) {
    if (error.code === "42501") return fail("forbidden");
    if (/has payments/.test(error.message)) return fail("hasPayments");
    if (/already void/.test(error.message)) return fail("voidInvoice");
    return fail("saveFailed");
  }
  revalidatePath("/app", "layout");
  return { ok: true, msg: "invoiceVoided" };
}

/**
 * Reverses a payment entered by mistake. Nothing is deleted: reverse_payment (SQL) records who
 * reversed it and why, frees its bank line for matching again, refreshes the invoice status and
 * writes the audit log in one transaction. A reversed payment is final.
 */
export async function reversePayment(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = z.object({ paymentId: z.string().uuid(), reason: z.string().trim().min(3).max(500) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return fail(p.error.issues[0]?.path[0] === "reason" ? "voidReasonRequired" : "invalid");
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org } = ctx;
  const { data: pay } = await sb.from("payments").select("id").eq("organization_id", org).eq("id", p.data.paymentId).maybeSingle();
  if (!pay) return fail("paymentNotFound");
  const { error } = await sb.rpc("reverse_payment", { p_id: pay.id, p_reason: p.data.reason });
  if (error) {
    if (error.code === "42501") return fail("forbidden");
    if (/already reversed/.test(error.message)) return fail("alreadyReversed");
    return fail("saveFailed");
  }
  revalidatePath("/app", "layout");
  return { ok: true, msg: "paymentReversed" };
}

// ------------------------------------------------------------------ accounts

const AccountForm = z.object({
  id: z.string().uuid().or(z.literal("")).optional(),
  name: text(80),
  kind: z.enum(["bank", "cash", "card", "other"]),
  currency: z.enum(CURRENCIES),
  openingBalance: money,
  openingDate: date,
});

export async function saveAccount(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = AccountForm.safeParse(Object.fromEntries(fd));
  if (!p.success) return fail(firstIssue(p.error));
  const f = p.data;
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org, userId } = ctx;
  const row = { name: f.name, kind: f.kind, currency: f.currency, opening_balance_minor: f.openingBalance, opening_balance_date: f.openingDate, updated_at: new Date().toISOString() };
  const res = f.id
    ? await sb.from("financial_accounts").update(row).eq("organization_id", org).eq("id", f.id).select("id").maybeSingle()
    : await sb.from("financial_accounts").insert({ ...row, organization_id: org }).select("id").single();
  if (res.error || !res.data) return fail("saveFailed");
  await audit(sb, org, userId, f.id ? "account.updated" : "account.created", res.data.id, { opening_balance_minor: f.openingBalance, opening_balance_date: f.openingDate, currency: f.currency });
  revalidatePath("/app", "layout");
  return { ok: true, msg: "accountSaved" };
}
