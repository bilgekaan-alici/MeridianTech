/**
 * Which saved customer or supplier a document belongs to. Only the same tax number answers this alone. The same name asks a
 * person, and a similar name is only a suggestion. The database applies the same rules again (migration 030, confirm_document).
 */
import { partyKey } from "../import/parties";
import { normHeader } from "../import/headers";

export interface SavedParty { id: string; name: string; taxId: string | null }
export interface PartyMatch {
  /** tax_id: settled. same_name: a person must choose. new: no saved record has this name or number. */
  kind: "tax_id" | "same_name" | "new";
  match: SavedParty | null;
  /** Records a person may choose: the same name first, then similar names. Never one with another tax number. */
  options: (SavedParty & { why: "same_name" | "similar" })[];
  /** The same name with another tax number: most likely a different company, and never offered. */
  otherNumber: SavedParty[];
}

/** Words that say what kind of company it is, not which one. */
const FORM = new Set(["a", "s", "as", "ltd", "sti", "limited", "sirketi", "anonim", "san", "sanayi", "tic", "ticaret", "ve", "ithalat", "ihracat", "inc", "llc", "gmbh"]);
const words = (name: string) => new Set(normHeader(name).split(" ").filter((w) => w && !FORM.has(w)));
/** Share of common words (Jaccard), 0–1. A plain count, so that the reason can be explained. */
export function nameSimilarity(a: string, b: string): number {
  const x = words(a), y = words(b), both = [...x].filter((w) => y.has(w)).length;
  return x.size && y.size ? both / (x.size + y.size - both) : 0;
}

export function matchParty(name: string, taxId: string | null, saved: readonly SavedParty[]): PartyMatch {
  const tax = taxId?.trim() || null, same = tax ? saved.find((s) => s.taxId === tax) ?? null : null;
  if (same) return { kind: "tax_id", match: same, options: [], otherNumber: [] };
  const key = partyKey(name), named = saved.filter((s) => partyKey(s.name) === key), conflict = (s: SavedParty) => !!tax && !!s.taxId && s.taxId !== tax;
  const similar = saved.filter((s) => !named.includes(s) && !conflict(s)).map((s) => ({ s, score: nameSimilarity(name, s.name) })).filter((x) => x.score >= 0.5).sort((a, b) => b.score - a.score || a.s.name.localeCompare(b.s.name)).slice(0, 5);
  return {
    kind: named.length ? "same_name" : "new", match: null,
    options: [...named.filter((s) => !conflict(s)).map((s) => ({ ...s, why: "same_name" as const })), ...similar.map((x) => ({ ...x.s, why: "similar" as const }))],
    otherNumber: named.filter(conflict),
  };
}
