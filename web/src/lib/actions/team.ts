"use server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { orgContext, ADMIN_ROLES } from "../supabase/org-context";
import { ORG_COOKIE, orgCookieOptions, loadMemberships } from "../supabase/active-org";
import { userLimit } from "../ratelimit";
import { appUrl, isEmailConfigured, sendLogged } from "../email/send";
import { invitationMail } from "../email/templates";
import { getDict } from "../i18n/server";
import { ROLES } from "../team/roles";

/**
 * Team management. Every change goes through a database function that checks the
 * role hierarchy and writes the audit log; these actions only validate input and map
 * errors to messages (t.team.msg).
 */
export type TeamResult = { ok: boolean; msg: string; token?: string; mail?: "sent" | "failed" } | null;

const fail = (msg: string): TeamResult => ({ ok: false, msg });
const role = z.enum(ROLES);
const uuid = z.string().uuid();

function dbMsg(e: { code?: string; message?: string }): string {
  const m = e.message ?? "";
  if (/plan limit/.test(m)) return "planSeats";
  if (/last owner/.test(m)) return "lastOwner";
  if (/already a member/.test(m)) return "alreadyMember";
  if (/invalid email/.test(m)) return "invalidEmail";
  if (/too many open invitations/.test(m)) return "tooManyInvites";
  if (/own role/.test(m)) return "ownRole";
  if (/invitation closed/.test(m)) return "inviteClosed";
  if (/another email/.test(m)) return "wrongEmail";
  if (/not found/.test(m)) return "notFound";
  if (e.code === "42501") return "forbidden";
  return "saveFailed";
}

export async function createInvitation(_: TeamResult, fd: FormData): Promise<TeamResult> {
  const p = z.object({ email: z.string().trim().toLowerCase().email().max(254), role }).safeParse(Object.fromEntries(fd));
  if (!p.success) return fail(p.error.issues[0]?.path[0] === "email" ? "invalidEmail" : "invalid");
  if (p.data.role === "owner") return fail("forbidden");
  const ctx = await orgContext(ADMIN_ROLES);
  if (!ctx.ok) return fail(ctx.error);
  const rl = await userLimit(ctx.sb, "invite");
  if (!rl.ok) return fail("rateLimited");
  const { data, error } = await ctx.sb.rpc("create_invitation", { p_org: ctx.org, p_email: p.data.email, p_role: p.data.role });
  if (error || typeof data !== "string") return fail(error ? dbMsg(error) : "saveFailed");
  revalidatePath("/app/team");
  // The token is shown once; only its SHA-256 is stored.
  let mail: "sent" | "failed" | undefined;
  const base = appUrl();
  if (fd.get("sendMail") === "on" && base && isEmailConfigured()) {
    const [{ t, locale }, { data: org }] = await Promise.all([getDict(), ctx.sb.from("organizations").select("name").eq("id", ctx.org).maybeSingle()]);
    const r = await sendLogged(ctx.sb, ctx.org, "invitation", { to: p.data.email, ...invitationMail(locale, { org: org?.name ?? "MeridianTech", role: t.org.roleName[p.data.role], link: `${base}/invite/${data}`, days: 7 }) });
    mail = r.ok ? "sent" : "failed";
  }
  return { ok: true, msg: "inviteCreated", token: data, mail };
}

export async function revokeInvitation(_: TeamResult, fd: FormData): Promise<TeamResult> {
  const id = uuid.safeParse(fd.get("id"));
  if (!id.success) return fail("invalid");
  const ctx = await orgContext(ADMIN_ROLES);
  if (!ctx.ok) return fail(ctx.error);
  const { error } = await ctx.sb.rpc("revoke_invitation", { p_id: id.data });
  if (error) return fail(dbMsg(error));
  revalidatePath("/app/team");
  return { ok: true, msg: "inviteRevoked" };
}

export async function changeMemberRole(_: TeamResult, fd: FormData): Promise<TeamResult> {
  const p = z.object({ userId: uuid, role }).safeParse(Object.fromEntries(fd));
  if (!p.success) return fail("invalid");
  const ctx = await orgContext(ADMIN_ROLES);
  if (!ctx.ok) return fail(ctx.error);
  const { error } = await ctx.sb.rpc("change_member_role", { p_org: ctx.org, p_user: p.data.userId, p_role: p.data.role });
  if (error) return fail(dbMsg(error));
  revalidatePath("/app", "layout");
  return { ok: true, msg: "roleChanged" };
}

export async function removeMember(_: TeamResult, fd: FormData): Promise<TeamResult> {
  const id = uuid.safeParse(fd.get("userId"));
  if (!id.success) return fail("invalid");
  const ctx = await orgContext(ADMIN_ROLES);
  if (!ctx.ok) return fail(ctx.error);
  const { error } = await ctx.sb.rpc("remove_member", { p_org: ctx.org, p_user: id.data });
  if (error) return fail(dbMsg(error));
  revalidatePath("/app", "layout");
  return { ok: true, msg: "memberRemoved" };
}

export async function leaveOrganization(): Promise<TeamResult> {
  const ctx = await orgContext(false);
  if (!ctx.ok) return fail(ctx.error);
  const { error } = await ctx.sb.rpc("leave_organization", { p_org: ctx.org });
  if (error) return fail(dbMsg(error));
  (await cookies()).delete(ORG_COOKIE);
  revalidatePath("/app", "layout");
  redirect("/app");
}

/** Switches the active organization. The cookie is only a hint; membership is checked here and on every request. */
export async function switchOrganization(fd: FormData): Promise<void> {
  const id = uuid.safeParse(fd.get("orgId"));
  const ctx = await orgContext(false);
  if (!id.success || !ctx.ok) redirect("/app");
  const list = await loadMemberships(ctx.sb, ctx.userId);
  if (list.some((m) => m.orgId === id.data)) (await cookies()).set(ORG_COOKIE, id.data, orgCookieOptions);
  revalidatePath("/app", "layout");
  redirect("/app");
}

/** Accepts an invitation for the signed-in user, makes that organization active and opens it. */
export async function acceptInvitation(_: TeamResult, fd: FormData): Promise<TeamResult> {
  const tok = z.string().regex(/^[0-9a-f]{64}$/).safeParse(fd.get("token"));
  if (!tok.success) return fail("notFound");
  const { isSupabaseConfigured } = await import("../supabase/config");
  if (!isSupabaseConfigured()) return fail("workspace_not_connected");
  const { supabaseServer } = await import("../supabase/server");
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return fail("unauthenticated");
  const { data, error } = await sb.rpc("accept_invitation", { p_token: tok.data });
  if (error || typeof data !== "string") return fail(error ? dbMsg(error) : "saveFailed");
  (await cookies()).set(ORG_COOKIE, data, orgCookieOptions);
  revalidatePath("/app", "layout");
  redirect("/app");
}
