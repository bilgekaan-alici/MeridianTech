import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import type { Currency } from "../finance/types";

/** Cookie holding the organization the user last switched to. Only a hint: membership is re-checked on every request. */
export const ORG_COOKIE = "meridian_org";

export interface Membership {
  orgId: string;
  role: string;
  name: string;
  baseCurrency: Currency;
  isDemo: boolean;
  taxId: string | null;
}

type Client = Awaited<ReturnType<typeof import("./server").supabaseServer>>;

/** All organizations the user belongs to, oldest membership first. Throws when the query fails (never falls back silently). */
export const loadMemberships = cache(async (sb: Client, userId: string): Promise<Membership[]> => {
  const { data, error } = await sb.from("organization_members")
    .select("organization_id, role, created_at, organizations(id,name,base_currency,is_demo,tax_id)")
    .eq("user_id", userId).order("created_at").order("organization_id");
  if (error) throw new Error("memberships_load_failed");
  return (data ?? []).flatMap((m) => {
    const o = m.organizations as unknown as { id: string; name: string; base_currency: Currency; is_demo: boolean; tax_id: string | null } | null;
    return o ? [{ orgId: o.id, role: m.role as string, name: o.name, baseCurrency: o.base_currency, isDemo: o.is_demo, taxId: o.tax_id }] : [];
  });
});

/** The organization chosen in the cookie if the user still belongs to it, otherwise the first one. */
export async function pickActive(list: Membership[]): Promise<Membership | null> {
  const want = (await cookies()).get(ORG_COOKIE)?.value;
  return list.find((m) => m.orgId === want) ?? list[0] ?? null;
}

export const orgCookieOptions = {
  httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 365, secure: process.env.NODE_ENV === "production",
};
