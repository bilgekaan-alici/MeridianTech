import { describe, expect, it } from "vitest";
import { matchParty, nameSimilarity, type SavedParty } from "./party-match";

const p = (id: string, name: string, taxId: string | null = null): SavedParty => ({ id, name, taxId });
const ids = (xs: SavedParty[]) => xs.map((x) => x.id);

describe("which saved party a document belongs to", () => {
  const saved = [p("1", "Ege Lojistik A.Ş.", "111"), p("2", "Deniz Gıda"), p("3", "Deniz Gıda Sanayi Ltd. Şti."), p("4", "Deniz Tekstil")];
  it("the same tax number settles it, even with another name", () => expect(matchParty("Tamamen Başka Ad", "111", saved)).toMatchObject({ kind: "tax_id", match: { id: "1" }, options: [] }));
  it("the same name asks a person, and similar names are only offered", () => {
    const m = matchParty("DENİZ GIDA", "222", saved);
    expect(m).toMatchObject({ kind: "same_name", match: null });
    expect(m.options.map((o) => [o.id, o.why])).toEqual([["2", "same_name"], ["3", "similar"]]);
  });
  it("the same name with another tax number is never offered", () => {
    const m = matchParty("Ege Lojistik A.Ş.", "999", saved);
    expect(m).toMatchObject({ kind: "same_name", match: null, options: [] });
    expect(ids(m.otherNumber)).toEqual(["1"]);
  });
  it("without a tax number on the document, a saved number does not exclude the record, but a person still decides", () => expect(matchParty("ege lojistik a.ş", null, saved)).toMatchObject({ kind: "same_name", match: null, options: [{ id: "1" }] }));
  it("nothing alike is a new record", () => expect(matchParty("Yeni Firma", null, saved)).toEqual({ kind: "new", match: null, options: [], otherNumber: [] }));
  it("words for the kind of company do not make two names similar", () => {
    expect(nameSimilarity("Ak Sanayi ve Ticaret Ltd. Şti.", "Kara Sanayi ve Ticaret Ltd. Şti.")).toBe(0);
    expect(nameSimilarity("A.Ş.", "A.Ş.")).toBe(0);
    expect(nameSimilarity("Deniz Gıda A.Ş.", "Deniz Gıda")).toBe(1);
  });
});
