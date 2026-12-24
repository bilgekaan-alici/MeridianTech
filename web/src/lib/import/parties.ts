/**
 * One customer, one record. "EGE LOJİSTİK A.Ş." in one file and "Ege Lojistik A.Ş" in the next are the same company, and two
 * records would split its debt, its promises and its payment history. Only letter case, Turkish letters, spaces and
 * punctuation are ignored: "Ege Lojistik" and "Ege Lojistik A.Ş." stay two, because nothing in the name proves otherwise.
 */
import { isValidTckn, isValidVkn } from "../documents/tr-ids";
import { normHeader } from "./headers";

export const isTaxId = (s: string) => isValidVkn(s) || isValidTckn(s);

export const partyKey = (name: string) => normHeader(name).replace(/ /g, "") || name.trim();

/** For every name, the spelling to use: the saved one, or the first one of the file. Two saved records with one key are left as they are. */
export function samePartyNames(names: readonly string[], saved: readonly string[]): Map<string, string> {
  const exact = new Set(saved), byKey = new Map<string, string[]>();
  for (const s of saved) { const k = partyKey(s); byKey.set(k, [...(byKey.get(k) ?? []), s]); }
  const out = new Map<string, string>();
  for (const n of names) {
    if (out.has(n)) continue;
    const k = partyKey(n), hits = byKey.get(k) ?? [];
    const use = exact.has(n) || hits.length > 1 ? n : hits[0] ?? n;
    if (!hits.length) byKey.set(k, [use]);
    out.set(n, use);
  }
  return out;
}

/**
 * The record for every imported row. The same tax number is the same company, whatever its name; the same name with two
 * different numbers is two companies, and such a row is held back for a person instead of joining the wrong record.
 */
export function resolveParties<R extends { party: string; taxId?: string }>(rows: readonly R[], saved: readonly { name: string; taxId: string | null }[]): { rows: R[]; conflicts: R[]; taxIds: Map<string, string> } {
  const byTax = new Map(saved.filter((s) => s.taxId).map((s) => [s.taxId!, s.name])), spelling = samePartyNames(rows.map((r) => r.party), saved.map((s) => s.name));
  const numberOf = new Map(saved.map((s) => [s.name, s.taxId])), taxIds = new Map<string, string>(), out: R[] = [], conflicts: R[] = [];
  for (const r of rows) {
    const known = r.taxId ? byTax.get(r.taxId) : undefined, name = known ?? spelling.get(r.party)!, has = numberOf.get(name) ?? taxIds.get(name);
    if (r.taxId && !known && has && has !== r.taxId) { conflicts.push(r); continue; }
    if (r.taxId && !known) { byTax.set(r.taxId, name); if (!numberOf.has(name)) taxIds.set(name, r.taxId); }
    out.push({ ...r, party: name });
  }
  return { rows: out, conflicts, taxIds };
}
