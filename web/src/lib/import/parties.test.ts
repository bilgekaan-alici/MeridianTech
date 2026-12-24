import { describe, expect, it } from "vitest";
import { samePartyNames } from "./parties";

describe("one customer, one record", () => {
  it("uses the saved spelling when only case, Turkish letters or punctuation differ", () => {
    const m = samePartyNames(["EGE LOJİSTİK A.Ş.", "Ege  Lojistik AŞ", "Işık Gıda"], ["Ege Lojistik A.Ş.", "IŞIK GIDA"]);
    expect([...m.values()]).toEqual(["Ege Lojistik A.Ş.", "Ege Lojistik A.Ş.", "IŞIK GIDA"]);
  });
  it("joins two spellings inside one new file", () => {
    expect([...samePartyNames(["Kuzey Yapı Ltd.", "KUZEY YAPI LTD"], []).values()]).toEqual(["Kuzey Yapı Ltd.", "Kuzey Yapı Ltd."]);
  });
  it("does not join names that say something different", () => {
    expect([...samePartyNames(["Ege Lojistik", "Ege Lojistik 2"], ["Ege Lojistik A.Ş."]).values()]).toEqual(["Ege Lojistik", "Ege Lojistik 2"]);
  });
  it("does not choose between two saved records, and keeps names without Latin letters apart", () => {
    expect(samePartyNames(["ABC Ltd"], ["ABC LTD", "Abc Ltd."]).get("ABC Ltd")).toBe("ABC Ltd");
    expect([...samePartyNames(["Ελλάς", "Россия"], []).values()]).toEqual(["Ελλάς", "Россия"]);
  });
});
