import { describe, expect, it } from "vitest";
import { declaredTooLarge, MULTIPART_OVERHEAD } from "./body";

const req = (len?: string) => new Request("http://localhost/api/import", { method: "POST", headers: len === undefined ? {} : { "content-length": len } });

describe("declaredTooLarge", () => {
  const max = 10 * 1024 * 1024;
  it("allows a body up to the limit plus multipart framing", () => {
    expect(declaredTooLarge(req(String(max)), max)).toBe(false);
    expect(declaredTooLarge(req(String(max + MULTIPART_OVERHEAD)), max)).toBe(false);
  });
  it("refuses a declared body above that", () => {
    expect(declaredTooLarge(req(String(max + MULTIPART_OVERHEAD + 1)), max)).toBe(true);
    expect(declaredTooLarge(req("1000000000"), max)).toBe(true);
  });
  it("leaves requests without a usable Content-Length to the later size checks", () => {
    expect(declaredTooLarge(req(), max)).toBe(false);
    expect(declaredTooLarge(req("abc"), max)).toBe(false);
  });
});
