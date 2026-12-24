"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { suggestOpening } from "../agents/opening";
import { loopError } from "../collections/errors";
import { collectionDraft, prioritizeCollections } from "../collections/priority";
import { customerProfile } from "../collections/profile";
import { evaluatePromises } from "../collections/promises";
import { STAGES } from "../collections/sequence";
import { getWorkspace } from "../data/provider";
import { isEmailConfigured, sendMail } from "../email/send";
import { makeCtx } from "../finance/engine";
import { orgContext } from "../supabase/org-context";

const address = z.string().trim().toLowerCase().email().max(254);

export type DraftResult = { ok: boolean; msg: string; draft?: { id: string; version: number } } | null;
const Draft = z.object({
  id: z.union([z.literal(""), z.string().uuid()]), customerId: z.string().uuid(), to: address, subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(10_000),
  stage: z.enum(STAGES), language: z.enum(["tr", "en"]), invoices: z.string().transform((x) => x.split(",")).pipe(z.array(z.string().uuid()).min(1).max(500)),
});

/** Stores the text a person wrote or edited. Nothing is sent; the database refuses it while a promise, a dispute or a stop is in the way. */
export async function saveReminder(_: DraftResult, fd: FormData): Promise<DraftResult> {
  const p = Draft.safeParse(Object.fromEntries(Object.keys(Draft.shape).map((k) => [k, fd.get(k) ?? ""])));
  if (!p.success) return { ok: false, msg: "invalid" };
  const ctx = await orgContext(true);
  if (!ctx.ok) return { ok: false, msg: "forbidden" };
  const d = p.data;
  const { data, error } = await ctx.sb.rpc("save_reminder", { p_id: d.id || null, p_customer: d.customerId, p_recipient: d.to, p_subject: d.subject.replace(/\s+/g, " "), p_body: d.body.replace(/\r\n/g, "\n"), p_invoices: d.invoices, p_stage: d.stage, p_language: d.language });
  const row = (data as { id: string; version: number }[] | null)?.[0];
  if (error || !row) return { ok: false, msg: loopError(error) };
  revalidatePath("/app", "layout");
  return { ok: true, msg: "saved", draft: { id: row.id, version: row.version } };
}

export async function cancelReminder(_: DraftResult, fd: FormData): Promise<DraftResult> {
  const id = z.string().uuid().safeParse(fd.get("id"));
  if (!id.success) return { ok: false, msg: "invalid" };
  const ctx = await orgContext(true);
  if (!ctx.ok) return { ok: false, msg: "forbidden" };
  const { error } = await ctx.sb.rpc("cancel_reminder", { p_id: id.data });
  if (error) return { ok: false, msg: loopError(error) };
  revalidatePath("/app", "layout");
  return { ok: true, msg: "saved" };
}

/**
 * Sends one stored reminder. Only a person can start this, from the form that shows the exact text and recipient, and only
 * with the approval box ticked. The database takes the approval for the version that was shown, checks the blocks once
 * more and returns the text; what the browser sent is not used. No agent, schedule or other code path calls this.
 */
export async function approveReminder(_: DraftResult, fd: FormData): Promise<DraftResult> {
  if (fd.get("approved") !== "on") return { ok: false, msg: "notApproved" };
  const p = z.object({ id: z.string().uuid(), version: z.coerce.number().int().positive() }).safeParse({ id: fd.get("id"), version: fd.get("version") });
  if (!p.success) return { ok: false, msg: "invalid" };
  if (!isEmailConfigured()) return { ok: false, msg: "not_configured" };
  const ctx = await orgContext(true);
  if (!ctx.ok) return { ok: false, msg: "forbidden" };
  const [{ data: { user } }, { data: org }] = await Promise.all([ctx.sb.auth.getUser(), ctx.sb.from("organizations").select("name").eq("id", ctx.org).maybeSingle()]);
  const { data, error } = await ctx.sb.rpc("approve_reminder", { p_id: p.data.id, p_version: p.data.version });
  const m = (data as { recipient: string; subject: string; body: string }[] | null)?.[0];
  if (error || !m) return { ok: false, msg: loopError(error) };
  const r = await sendMail({ to: m.recipient, subject: m.subject, text: m.body, fromName: org?.name, replyTo: user?.email });
  await ctx.sb.rpc("finish_email", { p_id: p.data.id, p_ok: r.ok, p_message_id: r.ok ? r.messageId : null, p_error: r.ok ? null : r.code });
  revalidatePath("/app", "layout");
  return r.ok ? { ok: true, msg: "sent" } : { ok: false, msg: "send_failed" };
}

export type OpeningResult = { state: string; text?: string; model?: string } | null;
/** A suggestion for the first sentences of a draft. It only returns text to the form; it stores and sends nothing. */
export async function aiOpening(customerId: string, language: "tr" | "en"): Promise<OpeningResult> {
  const p = z.object({ customerId: z.string().uuid(), language: z.enum(["tr", "en"]) }).safeParse({ customerId, language });
  if (!p.success) return { state: "rejected" };
  const ctx = await orgContext(true);
  if (!ctx.ok) return { state: "forbidden" };
  const ws = await getWorkspace();
  if (ws.organization.id !== ctx.org) return { state: "forbidden" };
  const item = prioritizeCollections(ws).find((x) => x.customerId === p.data.customerId);
  if (!item) return { state: "rejected" };
  const pr = customerProfile(makeCtx(ws), item.customerId, evaluatePromises(ws));
  return suggestOpening(ctx.sb, ctx.org, { stage: collectionDraft(item, "", language, () => "", (d) => d).stage, brokenPromise: item.reasons.some((r) => r.code === "broken_promise"), usuallyOnTime: pr.onTimeShare === null ? null : pr.onTimeShare >= 0.8, language });
}
