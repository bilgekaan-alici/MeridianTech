import { describe, expect, it } from "vitest";
import { checkNewPassword, currentPasswordErrorMsg, isNetworkError, openedByResetLink, passwordErrorMsg, passwordStrength, signInErrorKey } from "./password";

describe("checkNewPassword", () => {
  it("accepts a long enough password typed twice", () => {
    expect(checkNewPassword("correct horse battery", "correct horse battery")).toBeNull();
  });
  it("rejects short, missing and mismatched input", () => {
    expect(checkNewPassword("short", "short")).toBe("tooShort");
    expect(checkNewPassword(null, null)).toBe("tooShort");
    expect(checkNewPassword("long enough one", "long enough two")).toBe("mismatch");
  });
  it("accepts exactly 10 characters, refuses 9, and never trims", () => {
    expect(checkNewPassword("a1b2c3d4e5", "a1b2c3d4e5")).toBeNull();
    expect(checkNewPassword("a1b2c3d4e", "a1b2c3d4e")).toBe("tooShort");
    expect(checkNewPassword("a1b2c3d4e5 ", "a1b2c3d4e5")).toBe("mismatch");
  });
  it("counts bytes, not characters, against the 72-byte bcrypt limit", () => {
    expect(checkNewPassword("a".repeat(72), "a".repeat(72))).toBeNull();
    expect(checkNewPassword("a".repeat(73), "a".repeat(73))).toBe("tooLong");
    const turkish = "ş".repeat(37); // 2 bytes each → 74 bytes in 37 characters
    expect(checkNewPassword(turkish, turkish)).toBe("tooLong");
  });
});

describe("passwordStrength", () => {
  it("says nothing below the minimum length", () => expect(passwordStrength("Ab1!Ab1!x")).toBeNull());
  it("sees through repeats, sequences and common words", () => {
    for (const p of ["aaaaaaaaaaaa", "1234567890", "password1234", "Şifre12345", "abcdefghijkl", "Istanbul1234"]) expect(passwordStrength(p), p).toBe("weak");
  });
  it("rates longer and mixed passwords higher", () => {
    expect(passwordStrength("kahve-bulut")).toBe("medium");
    expect(passwordStrength("correct horse battery staple")).toBe("strong");
    expect(passwordStrength("vT9#qLm2!xWz")).toBe("strong");
  });
});

describe("signInErrorKey", () => {
  it("tells a connection problem from a wrong password", () => {
    expect(signInErrorKey({ name: "AuthRetryableFetchError", status: 0 }, "sign-in")).toBe("network");
    expect(isNetworkError(new TypeError("fetch failed"))).toBe(true);
    expect(signInErrorKey({ name: "AuthApiError", code: "invalid_credentials", status: 400 }, "sign-in")).toBe("badLogin");
    expect(signInErrorKey({ code: "email_not_confirmed", status: 400 }, "sign-in")).toBe("notConfirmed");
    expect(signInErrorKey({ code: "over_request_rate_limit", status: 429 }, "sign-in")).toBe("tooMany");
  });
  it("does not say that an address is already registered", () => {
    expect(signInErrorKey({ code: "user_already_exists", status: 422 }, "sign-up")).toBe("signUpFailed");
    expect(signInErrorKey({ code: "weak_password", status: 422 }, "sign-up")).toBe("weak");
  });
});

describe("openedByResetLink", () => {
  const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
  const now = 1_800_000_000_000, s = now / 1000;
  it("is true only for a recent reset-link session, also after the second step", () => {
    expect(openedByResetLink(jwt({ amr: [{ method: "recovery", timestamp: s - 60 }] }), now)).toBe(true);
    expect(openedByResetLink(jwt({ amr: [{ method: "totp", timestamp: s }, { method: "recovery", timestamp: s - 60 }] }), now)).toBe(true);
    expect(openedByResetLink(jwt({ amr: [{ method: "recovery", timestamp: s - 3600 }] }), now)).toBe(false);
  });
  it("is false for password sessions and anything unreadable", () => {
    expect(openedByResetLink(jwt({ amr: [{ method: "password", timestamp: s }] }), now)).toBe(false);
    for (const amr of [undefined, "recovery", ["recovery"], [null], [{ method: "recovery" }]]) expect(openedByResetLink(jwt({ amr }), now)).toBe(false);
    expect(openedByResetLink(null, now)).toBe(false);
    expect(openedByResetLink("broken", now)).toBe(false);
  });
});

describe("currentPasswordErrorMsg", () => {
  it("only calls the password wrong when Supabase Auth says so", () => {
    expect(currentPasswordErrorMsg("invalid_credentials")).toBe("wrongCurrent");
    expect(currentPasswordErrorMsg("over_request_rate_limit")).toBe("rateLimited");
    expect(currentPasswordErrorMsg(undefined)).toBe("failed");
  });
});

describe("passwordErrorMsg", () => {
  it("maps Supabase Auth error codes", () => {
    expect(passwordErrorMsg("same_password")).toBe("same");
    expect(passwordErrorMsg("weak_password")).toBe("weak");
    expect(passwordErrorMsg("reauthentication_needed")).toBe("reauth");
    expect(passwordErrorMsg(undefined)).toBe("failed");
    expect(passwordErrorMsg("something_new")).toBe("failed");
  });
});
