import { describe, expect, it } from "vitest";
import { sameSitePath } from "./next-path";

describe("sameSitePath", () => {
  it("keeps a path on this site", () => expect(sameSitePath("/app/settings?reset=1")).toBe("/app/settings?reset=1"));
  it.each([null, "", "app", "//evil.com", "/\\evil.com", "/\t/evil.com", "https://evil.com", "javascript:alert(1)"])("refuses %j", (v) => expect(sameSitePath(v)).toBeNull());
});
