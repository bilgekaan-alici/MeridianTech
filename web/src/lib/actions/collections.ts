"use server";
/**
 * Records of the collections loop. Every write is a database function that checks the role and the rules again and writes
 * the audit entry; none of them changes an invoice, a payment or a bank line, and none sends anything.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { loopError } from "../collections/errors";
import { CHANNELS, CONTACT_OUTCOMES, DISPUTE_OUTCOMES, DISPUTE_REASONS } from "../finance/types";
import { parseAmount } from "../import/transactions";
import type { Database } from "../supabase/database.types";
import { orgContext } from "../supabase/org-context";

export type LoopResult = { ok: boolean; msg: string } | null;
const id = z.string().uuid(), day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), note = z.string().trim().max(500);
const member = z.union([z.literal(""), id]).transform((x) => x || null);

type Functions = Database["public"]["Functions"];
async function call<F extends keyof Functions>(fn: F, args: Functions[F]["Args"], ok = "saved"): Promise<LoopResult> {
  const ctx = await orgContext(true);
  if (!ctx.ok) return { ok: false, msg: "forbidden" };
  const { error } = await ctx.sb.rpc(fn, args);
  if (error) return { ok: false, msg: loopError(error) };
  revalidatePath("/app", "layout"); // promises reach the forecast, the risks and the customer figures
  return { ok: true, msg: ok };
}
const read = <T extends z.ZodRawShape>(fd: FormData, shape: T) => z.object(shape).safeParse(Object.fromEntries(Object.keys(shape).map((k) => [k, fd.get(k) ?? ""])));
const bad = (msg = "invalid"): LoopResult => ({ ok: false, msg });

export async function recordPromises(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { customerId: id, date: day, channel: z.enum(CHANNELS), note, responsible: member });
  const invoices = z.array(id).min(1).max(50).safeParse(fd.getAll("invoice"));
  if (!p.success || !invoices.success) return bad();
  const items = [];
  for (const invoice of new Set(invoices.data)) {
    const amount = parseAmount(String(fd.get(`amount_${invoice}`) ?? ""));
    if (amount === null || amount <= 0) return bad("bad_amount");
    items.push({ invoice, amount, date: p.data.date });
  }
  return call("record_promises", { p_customer: p.data.customerId, p_items: items, p_channel: p.data.channel, p_note: p.data.note, p_responsible: p.data.responsible }, "promised");
}

export async function reschedulePromise(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { id, date: day, note }), amount = parseAmount(String(fd.get("amount") ?? ""));
  if (!p.success) return bad();
  if (amount === null || amount <= 0) return bad("bad_amount");
  return call("reschedule_promise", { p_id: p.data.id, p_date: p.data.date, p_amount: amount, p_note: p.data.note });
}

export async function cancelPromise(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { id, reason: z.string().trim().max(200) });
  return p.success ? call("cancel_promise", { p_id: p.data.id, p_reason: p.data.reason }) : bad();
}

export async function confirmUnpaid(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { id });
  return p.success ? call("confirm_promise_unpaid", { p_id: p.data.id }) : bad();
}

export async function logContact(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { customerId: id, channel: z.enum(CHANNELS), outcome: z.enum(CONTACT_OUTCOMES), note });
  return p.success ? call("log_contact", { p_customer: p.data.customerId, p_channel: p.data.channel, p_outcome: p.data.outcome, p_note: p.data.note, p_invoice: null }) : bad();
}

export async function openDispute(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { invoiceId: id, reason: z.enum(DISPUTE_REASONS), note }), raw = String(fd.get("amount") ?? "").trim(), amount = raw ? parseAmount(raw) : null;
  if (!p.success) return bad();
  if (raw && (amount === null || amount <= 0)) return bad("bad_amount");
  return call("open_dispute", { p_invoice: p.data.invoiceId, p_reason: p.data.reason, p_amount: amount, p_note: p.data.note });
}

export async function closeDispute(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { id, outcome: z.enum(DISPUTE_OUTCOMES) });
  return p.success ? call("close_dispute", { p_id: p.data.id, p_outcome: p.data.outcome }) : bad();
}

export async function setTask(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { customerId: id, assigned: member, date: day, note });
  return p.success ? call("set_collection_task", { p_customer: p.data.customerId, p_assigned: p.data.assigned, p_follow_up: p.data.date, p_note: p.data.note }) : bad();
}

export async function completeTask(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { id });
  return p.success ? call("complete_collection_task", { p_id: p.data.id }) : bad();
}

export async function setReminders(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { customerId: id, stopped: z.enum(["yes", "no"]), reason: z.string().trim().max(200) });
  return p.success ? call("set_reminders", { p_customer: p.data.customerId, p_stopped: p.data.stopped === "yes", p_reason: p.data.reason }) : bad();
}

/** Who to talk to at a customer. A plain update under the row rules of the database. */
export async function saveContactDetails(_: LoopResult, fd: FormData): Promise<LoopResult> {
  const p = read(fd, { customerId: id, contactName: z.string().trim().max(120), phone: z.string().trim().regex(/^([0-9+() \/.-]{5,40})?$/), email: z.union([z.literal(""), z.string().trim().toLowerCase().email().max(254)]), language: z.enum(["", "tr", "en"]) });
  if (!p.success) return bad();
  const ctx = await orgContext(true);
  if (!ctx.ok) return bad("forbidden");
  const { data, error } = await ctx.sb.from("customers").update({ contact_name: p.data.contactName || null, phone: p.data.phone || null, email: p.data.email || null, preferred_language: p.data.language || null })
    .eq("id", p.data.customerId).eq("organization_id", ctx.org).select("id").maybeSingle();
  if (error || !data) return bad(error ? loopError(error) : "failed");
  revalidatePath("/app", "layout");
  return { ok: true, msg: "saved" };
}
