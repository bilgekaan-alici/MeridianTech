"use server";
/**
 * Reconciliation actions. The engine stores PROPOSALS only; approval runs the
 * approve_reconciliation_match SQL function (invoker rights → RLS applies),
 * which creates/links the payment, updates the invoice status and writes the
 * audit entry atomically. The payments_integrity trigger prevents allocating
 * more than the invoice total or the bank transaction amount.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getWorkspace } from "../data/provider";
import { reconcile, pairKey, emptyHistory } from "../reconciliation/matcher";
import { asJson } from "../supabase/json";
import { audit } from "../supabase/audit";
import { orgContext } from "../supabase/org-context";
import type { ActionResult } from "./finance";

const fail = (msg: string): ActionResult => ({ ok: false, msg });
const dbMsg = (e: { code?: string; message?: string }) =>
  e.code === "42501" ? "forbidden"
  : /exceed/.test(e.message ?? "") ? "overAllocation"
  : /already decided/.test(e.message ?? "") ? "alreadyDecided"
  : /direction|currency/.test(e.message ?? "") ? "mismatch"
  : "saveFailed";

/** Runs the matcher and stores new proposals. Existing open proposals and user rejections are respected. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature required by useActionState
export async function proposeMatches(_: ActionResult, _fd: FormData): Promise<ActionResult> {
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const ws = await getWorkspace();
  if (ws.organization.isDemo || ws.organization.id !== ctx.org) return fail("workspace_not_connected");
  const { sb, org, userId } = ctx;
  const { data: hist, error } = await sb.from("reconciliation_matches").select("transaction_id,invoice_id,amount_minor,status").eq("organization_id", org).in("status", ["proposed", "rejected", "reversed"]);
  if (error) return fail("saveFailed");
  const h = emptyHistory();
  for (const m of hist ?? []) {
    const k = pairKey(m.transaction_id, m.invoice_id);
    // a pair whose payment was reversed was a wrong match: never propose it again
    if (m.status === "rejected" || m.status === "reversed") { h.rejectedPairs.add(k); continue; }
    h.openPairs.add(k);
    h.openAllocByTx.set(m.transaction_id, (h.openAllocByTx.get(m.transaction_id) ?? 0) + Number(m.amount_minor));
    h.openAllocByInvoice.set(m.invoice_id, (h.openAllocByInvoice.get(m.invoice_id) ?? 0) + Number(m.amount_minor));
  }
  const r = reconcile(ws, h);
  if (r.proposals.length) {
    const rows = r.proposals.map((p) => ({
      organization_id: org, transaction_id: p.transactionId, invoice_id: p.invoiceId, amount_minor: p.amountMinor, currency: p.currency,
      action: p.action, payment_id: p.paymentId, score: p.score, reasons: asJson({ items: p.reasons, group: p.groupKey }), proposed_by: "engine", engine_version: r.engineVersion, created_by: userId,
    }));
    // The matcher already skips open pairs. If a concurrent run inserted some meanwhile, the partial
    // unique index rejects the batch (23505) and we insert row by row, skipping the duplicates.
    const ins = await sb.from("reconciliation_matches").insert(rows);
    if (ins.error?.code === "23505") {
      for (const row of rows) {
        const one = await sb.from("reconciliation_matches").insert(row);
        if (one.error && one.error.code !== "23505") return fail("saveFailed");
      }
    } else if (ins.error) return fail("saveFailed");
  }
  await audit(sb, org, userId, "reconciliation.proposed", null, { engine: r.engineVersion, proposals: r.proposals.length, unmatched: r.unmatched.length, duplicates: r.duplicates.length });
  revalidatePath("/app/reconciliation");
  return { ok: true, msg: r.proposals.length ? "proposalsSaved" : "noProposals" };
}

const Decide = z.object({ id: z.string().uuid(), decision: z.enum(["approve", "reject"]), note: z.string().trim().max(500).optional() });

export async function decideMatch(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = Decide.safeParse(Object.fromEntries(fd));
  if (!p.success) return fail("invalid");
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const fn = p.data.decision === "approve" ? "approve_reconciliation_match" : "reject_reconciliation_match";
  const { error } = await ctx.sb.rpc(fn, { match_id: p.data.id, note: p.data.note || null });
  if (error) return fail(dbMsg(error));
  revalidatePath("/app", "layout");
  return { ok: true, msg: p.data.decision === "approve" ? "matchApproved" : "matchRejected" };
}

const Manual = z.object({ transactionId: z.string().uuid(), invoiceId: z.string().uuid(), amount: z.coerce.number().int().positive() });

/** A user-chosen match. It is stored as a proposal by the user and approved in the same step (still audited and trigger-checked). */
export async function manualMatch(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const p = Manual.safeParse(Object.fromEntries(fd));
  if (!p.success) return fail("invalid");
  const ctx = await orgContext(true);
  if (!ctx.ok) return fail(ctx.error);
  const { sb, org, userId } = ctx;
  const [{ data: tx }, { data: inv }] = await Promise.all([
    sb.from("transactions").select("id,currency,direction").eq("organization_id", org).eq("id", p.data.transactionId).maybeSingle(),
    sb.from("invoices").select("id,currency,kind").eq("organization_id", org).eq("id", p.data.invoiceId).maybeSingle(),
  ]);
  if (!tx || !inv) return fail("notFound");
  if (tx.currency !== inv.currency || (inv.kind === "receivable") !== (tx.direction === "inflow")) return fail("mismatch");
  const ins = await sb.from("reconciliation_matches").insert({
    organization_id: org, transaction_id: tx.id, invoice_id: inv.id, amount_minor: p.data.amount, currency: tx.currency, action: "create_payment",
    score: null, reasons: { items: [{ code: "manual", points: 0 }], group: null }, proposed_by: "user", created_by: userId,
  }).select("id").single();
  if (ins.error) return fail(ins.error.code === "23505" ? "alreadyProposed" : "saveFailed");
  const { error } = await sb.rpc("approve_reconciliation_match", { match_id: ins.data.id, note: "manual" });
  if (error) {
    await sb.rpc("reject_reconciliation_match", { match_id: ins.data.id, note: `auto-rejected: ${dbMsg(error)}` });
    return fail(dbMsg(error));
  }
  revalidatePath("/app", "layout");
  return { ok: true, msg: "matchApproved" };
}
