/**
 * Role hierarchy for team management. Mirrors private.can_manage() in the database,
 * which is the real enforcement; this copy only decides which controls to show.
 */
export const ROLES = ["owner", "admin", "finance_manager", "analyst", "viewer"] as const;
export type Role = (typeof ROLES)[number];

const RANK: Record<Role, number> = { owner: 5, admin: 4, finance_manager: 3, analyst: 2, viewer: 1 };

export const isRole = (r: unknown): r is Role => typeof r === "string" && (ROLES as readonly string[]).includes(r);

/** Owners manage everyone; admins manage finance managers, analysts and viewers; others manage no one. */
export function canManage(actor: string, target: string): boolean {
  if (!isRole(actor) || !isRole(target)) return false;
  if (actor === "owner") return true;
  if (actor === "admin") return RANK[target] < RANK.admin;
  return false;
}

/** Roles the actor may give to someone else (owner is never offered in an invitation). */
export function assignableRoles(actor: string, forInvitation: boolean): Role[] {
  return ROLES.filter((r) => canManage(actor, r) && !(forInvitation && r === "owner"));
}

export const canManageTeam = (actor: string) => actor === "owner" || actor === "admin";
