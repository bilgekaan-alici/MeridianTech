import { describe, expect, it } from "vitest";
import { groupSecret, mfaErrorMsg, needsSecondStep, normalizeRecovery, normalizeTotp, safeAfterMfa, secondStepOwed, tokenAal } from "./mfa";

const jwt = (payload: object) => `h.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.sig`;

describe("normalizeTotp", () => {
  it("accepts six digits with optional space or dash", () => {
    expect(normalizeTotp("123456")).toBe("123456");
    expect(normalizeTotp("123 456")).toBe("123456");
    expect(normalizeTotp("123-456")).toBe("123456");
  });
  it("rejects anything else", () => {
    for (const v of ["12345", "1234567", "abcdef", "", "12345a", null, undefined, 123456]) expect(normalizeTotp(v)).toBeNull();
  });
});

describe("mfaErrorMsg", () => {
  it("maps Supabase Auth codes", () => {
    expect(mfaErrorMsg("mfa_verification_failed")).toBe("badCode");
    expect(mfaErrorMsg("mfa_challenge_expired")).toBe("badCode");
    expect(mfaErrorMsg("over_request_rate_limit")).toBe("rateLimited");
    expect(mfaErrorMsg("mfa_totp_enroll_not_enabled")).toBe("unavailable");
    expect(mfaErrorMsg(undefined)).toBe("failed");
  });
});

describe("needsSecondStep", () => {
  it("covers the pages with organization data only", () => {
    for (const p of ["/app", "/app/settings", "/onboarding", "/invite/abc"]) expect(needsSecondStep(p)).toBe(true);
    for (const p of ["/", "/apple", "/mfa", "/sign-in", "/auth/callback", "/invitex"]) expect(needsSecondStep(p)).toBe(false);
  });
});

describe("safeAfterMfa", () => {
  it("keeps same-site paths inside the protected area", () => {
    expect(safeAfterMfa("/app/risk?tab=open")).toBe("/app/risk?tab=open");
    expect(safeAfterMfa("/invite/abc")).toBe("/invite/abc");
  });
  it("falls back to /app for anything else", () => {
    for (const v of ["//evil.example", "https://evil.example/app", "/\\evil.example", "/sign-in", "/app/../sign-in", "app", "", null, 42]) {
      expect(safeAfterMfa(v)).toBe("/app");
    }
  });
});

describe("tokenAal / secondStepOwed", () => {
  const verified = { factors: [{ status: "verified", factor_type: "totp" }] };
  it("reads the aal claim", () => {
    expect(tokenAal(jwt({ aal: "aal2", sub: "x" }))).toBe("aal2");
    expect(tokenAal(jwt({ sub: "x" }))).toBeNull();
    expect(tokenAal("not-a-token")).toBeNull();
    expect(tokenAal("a.%%%.b")).toBeNull();
    expect(tokenAal(null)).toBeNull();
  });
  it("owes the second step only with a verified factor and no aal2", () => {
    expect(secondStepOwed({ factors: [] }, jwt({ aal: "aal1" }))).toBe(false);
    expect(secondStepOwed({ factors: [{ status: "unverified" }] }, jwt({ aal: "aal1" }))).toBe(false);
    expect(secondStepOwed(null, jwt({ aal: "aal1" }))).toBe(false);
    expect(secondStepOwed(verified, jwt({ aal: "aal1" }))).toBe(true);
    expect(secondStepOwed(verified, null)).toBe(true);
    expect(secondStepOwed(verified, jwt({ aal: "aal2" }))).toBe(false);
  });
});

describe("groupSecret", () => {
  it("groups in fours", () => expect(groupSecret("ABCDEFGHIJ")).toBe("ABCD EFGH IJ"));
});

describe("normalizeRecovery", () => {
  it("accepts a code as shown, without dashes or in capitals, and nothing else", () => {
    for (const v of ["ab12-cd34-ef56-7890", "AB12CD34EF567890", " ab12 cd34 ef56 7890 "]) expect(normalizeRecovery(v)).toBe("ab12cd34ef567890");
    for (const v of ["", "123456", "ab12-cd34-ef56-789", "zz12-cd34-ef56-7890", null, 5]) expect(normalizeRecovery(v)).toBeNull();
  });
});
