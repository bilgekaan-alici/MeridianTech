import { describe, expect, it } from "vitest";
import { toCsv, withoutSecrets } from "./tables";

describe("export", () => {
  it("writes CSV that Excel reads: BOM, quoting, nested values, nulls", () => {
    expect(toCsv([{ a: 1, b: 'x "y", z', c: null }, { a: -5, b: "ş\nğ", d: { k: 1 } }]))
      .toBe('\uFEFFa,b,c,d\r\n1,"x ""y"", z",,\r\n-5,"ş\nğ",,"{""k"":1}"\r\n');
  });
  it("neutralises formulas in text but keeps negative numbers", () => {
    expect(toCsv([{ a: "=HYPERLINK(1)", b: "@x", c: -3 }])).toBe("\uFEFFa,b,c\r\n'=HYPERLINK(1),'@x,-3\r\n");
  });
  it("never includes invitation token hashes", () => {
    expect(withoutSecrets("organization_invitations", [{ id: 1, token_hash: "h" }])).toEqual([{ id: 1 }]);
  });
});
