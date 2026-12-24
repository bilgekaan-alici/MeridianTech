import "server-only";
import { logEvent } from "../log";
import nodemailer, { type Transporter } from "nodemailer";
import type { supabaseServer } from "../supabase/server";

/** Any SMTP server or transactional provider with SMTP access. Without these settings nothing is ever sent. */
export const isEmailConfigured = (): boolean => !!process.env.SMTP_HOST && !!process.env.EMAIL_FROM;

/** Public address of the application, for links in mails. Not taken from the request: a forged Host header must not end up in a mail. */
export const appUrl = (): string | null => {
  const raw = process.env.APP_URL?.replace(/\/$/, "");
  return raw && /^https?:\/\//.test(raw) ? raw : null;
};

const LOCAL = /^(localhost|127\.0\.0\.1|::1)$/;
function transport(): Transporter {
  const host = process.env.SMTP_HOST!, port = Number(process.env.SMTP_PORT || 587);
  return nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: port !== 465 && !LOCAL.test(host), // passwords and mails never travel unencrypted
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD ?? "" } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
}

export interface Mail { to: string; subject: string; text: string; fromName?: string; replyTo?: string }
export type SendResult = { ok: true; messageId: string } | { ok: false; code: string };

const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, " ").trim();
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** The same text as HTML, with links made clickable. Nothing in the text is treated as markup. */
export const toHtml = (text: string): string =>
  `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#14213d;white-space:pre-wrap">${escape(text).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`)}</div>`;

export async function sendMail(m: Mail): Promise<SendResult> {
  if (!isEmailConfigured()) return { ok: false, code: "not_configured" };
  const address = process.env.EMAIL_FROM!;
  try {
    const r = await transport().sendMail({
      from: { name: oneLine(m.fromName ?? "MeridianTech").slice(0, 100), address }, to: { name: "", address: m.to }, replyTo: m.replyTo,
      subject: oneLine(m.subject), text: m.text, html: toHtml(m.text),
    });
    return r.rejected?.length ? { ok: false, code: "rejected" } : { ok: true, messageId: r.messageId };
  } catch (e) {
    const code = String((e as { code?: string }).code ?? "send_failed");
    logEvent("error", "email_failed", { code }); // never the recipient or text
    return { ok: false, code };
  }
}

type Sb = Pick<Awaited<ReturnType<typeof supabaseServer>>, "rpc">;
export type LoggedResult = { ok: true } | { ok: false; code: "not_configured" | "duplicate" | "rate_limited" | "forbidden" | "failed" };

/** Registers an invitation or security mail, sends it, and records the result. Reminders go through approveReminder instead. */
export async function sendLogged(sb: Sb, org: string, kind: "invitation" | "security", mail: Mail): Promise<LoggedResult> {
  if (!isEmailConfigured()) return { ok: false, code: "not_configured" };
  const { data: id, error } = await sb.rpc("begin_email", { p_org: org, p_kind: kind, p_recipient: mail.to, p_subject: oneLine(mail.subject).slice(0, 200), p_body: null, p_customer: null });
  if (error || !id) return { ok: false, code: /duplicate/.test(error?.message ?? "") ? "duplicate" : /rate limited/.test(error?.message ?? "") ? "rate_limited" : error?.code === "42501" ? "forbidden" : "failed" };
  const r = await sendMail(mail);
  await sb.rpc("finish_email", { p_id: id, p_ok: r.ok, p_message_id: r.ok ? r.messageId : null, p_error: r.ok ? null : r.code });
  return r.ok ? { ok: true } : { ok: false, code: "failed" };
}
