import { describe, expect, it } from "vitest";
import { assignableRoles, canManage, canManageTeam } from "./roles";
import { safeNext } from "../security/next-path";

describe("team role hierarchy (mirrors private.can_manage)", () => {
  it("lets owners manage every role, including other owners", () => {
    for (const r of ["owner", "admin", "finance_manager", "analyst", "viewer"]) expect(canManage("owner", r)).toBe(true);
  });
  it("lets admins manage only roles below admin", () => {
    expect(canManage("admin", "owner")).toBe(false);
    expect(canManage("admin", "admin")).toBe(false);
    expect(canManage("admin", "finance_manager")).toBe(true);
    expect(canManage("admin", "viewer")).toBe(true);
  });
  it("gives everyone else no management rights", () => {
    for (const a of ["finance_manager", "analyst", "viewer", "nonsense"]) {
      expect(canManageTeam(a)).toBe(false);
      expect(canManage(a, "viewer")).toBe(false);
    }
  });
  it("never offers owner in an invitation", () => {
    expect(assignableRoles("owner", true)).toEqual(["admin", "finance_manager", "analyst", "viewer"]);
    expect(assignableRoles("owner", false)).toContain("owner");
    expect(assignableRoles("admin", true)).toEqual(["finance_manager", "analyst", "viewer"]);
    expect(assignableRoles("viewer", true)).toEqual([]);
  });
});

describe("post-login redirect", () => {
  it("accepts only an invitation path", () => {
    const tok = "a".repeat(64);
    expect(safeNext(`/invite/${tok}`)).toBe(`/invite/${tok}`);
    for (const bad of ["//evil.com", "https://evil.com", "/app", `/invite/${tok}/x`, `/invite/${tok.slice(1)}`, undefined, 3]) expect(safeNext(bad)).toBeNull();
  });
});
