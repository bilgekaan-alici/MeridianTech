import "server-only";
import { fetchAll } from "../data/fetch-all";
import type { OrgContext } from "../supabase/org-context";
import type { SavedParty } from "./party-match";

/** All customers (for a sale) or suppliers (for a purchase) of the organization, with their tax numbers. */
export async function loadParties(sb: Extract<OrgContext, { ok: true }>["sb"], org: string, kind: "receivable" | "payable"): Promise<SavedParty[]> {
  const rows = await fetchAll<{ id: string; name: string; tax_id: string | null }>((from, to) => sb.from(kind === "receivable" ? "customers" : "suppliers").select("id,name,tax_id", { count: "exact" }).eq("organization_id", org).order("id").range(from, to));
  return rows.map((r) => ({ id: r.id, name: r.name, taxId: r.tax_id }));
}
