import "server-only";
import type { Currency } from "../finance/types";
import { isSupabaseConfigured } from "./config";
import { secondStepOwed } from "../account/mfa";

export const WRITE_ROLES = ["owner", "admin", "finance_manager"] as const;
/** Roles allowed to save scenarios (mirrors the financial_scenarios RLS policy). */
export const SCENARIO_ROLES = ["owner", "admin", "finance_manager", "analyst"] as const;
export const ADMIN_ROLES = ["owner", "admin"] as const;

export type OrgContext =
  | { ok: true; sb: Awaited<ReturnType<typeof import("./server").supabaseServer>>; userId: string; org: string; base: Currency; role: string }
  | { ok: false; error: "workspace_not_connected" | "unauthenticated" | "no_organization" | "forbidden"; status: number };

/**
 * Resolves the signed-in user's active organization (see active-org.ts) through the user-scoped client.
 * RLS remains the real enforcement; the role check here only gives a clear
 * error before a write that the database would reject anyway.
 */
export async function orgContext(need: boolean | readonly string[]): Promise<OrgContext> {
  const allowed: readonly string[] | null = need === true ? WRITE_ROLES : need === false ? null : need;
  if (!isSupabaseConfigured()) return { ok: false, error: "workspace_not_connected", status: 503 };
  const { supabaseServer } = await import("./server");
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false, error: "unauthenticated", status: 401 };
  // A user with two-step verification who has not entered the code yet. The database refuses such a session too.
  const { data: { session } } = await sb.auth.getSession();
  if (secondStepOwed(user, session?.access_token)) return { ok: false, error: "unauthenticated", status: 401 };
  const { loadMemberships, pickActive } = await import("./active-org");
  const mem = await pickActive(await loadMemberships(sb, user.id));
  if (!mem) return { ok: false, error: "no_organization", status: 403 };
  if (allowed && !allowed.includes(mem.role)) return { ok: false, error: "forbidden", status: 403 };
  return { ok: true, sb, userId: user.id, org: mem.orgId, base: mem.baseCurrency, role: mem.role };
}

export interface ImportAccount { id: string; currency: Currency; main: boolean }
/** The account chosen for an import, or the first one. null: there is none yet. "unknown": the chosen one is not this organization's. */
export async function importAccount(ctx: Extract<OrgContext, { ok: true }>, chosen: string | null): Promise<ImportAccount | null | "unknown"> {
  const own = () => ctx.sb.from("financial_accounts").select("id,currency").eq("organization_id", ctx.org);
  const { data: first, error } = await own().order("created_at").order("id").limit(1).maybeSingle();
  if (error) return "unknown";
  if (!chosen || chosen === first?.id) return first ? { id: first.id as string, currency: first.currency as Currency, main: true } : null;
  const { data } = await own().eq("id", chosen).maybeSingle();
  return data ? { id: data.id as string, currency: data.currency as Currency, main: false } : "unknown";
}

/** Creates the main account in the base currency, with the balance the first statement started from when the file says so. */
export async function createMainAccount(ctx: Extract<OrgContext, { ok: true }>, openingDate: string, openingMinor = 0): Promise<string | null> {
  const created = await ctx.sb.from("financial_accounts").insert({ organization_id: ctx.org, name: `Main account (${ctx.base})`, kind: "bank", currency: ctx.base, opening_balance_minor: openingMinor, opening_balance_date: openingDate }).select("id").single();
  return created.error ? null : (created.data.id as string);
}
