import { describe, expect, it } from "vitest";
import { buildCsp, newNonce } from "./csp";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("buildCsp", () => {
  it("allows scripts only by nonce in production", () => {
    const csp = buildCsp({ nonce: "abc123", isDev: false, supabaseUrl: "https://proj.supabase.co" });
    const script = directive(csp, "script-src");
    expect(script).toContain("'nonce-abc123'");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(directive(csp, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(csp, "object-src")).toBe("object-src 'none'");
  });

  it("adds eval and local websockets only in development", () => {
    const csp = buildCsp({ nonce: "n", isDev: true });
    expect(directive(csp, "script-src")).toContain("'unsafe-eval'");
    expect(directive(csp, "connect-src")).toContain("ws://localhost:*");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("connects only to this origin and the Supabase project", () => {
    const csp = buildCsp({ nonce: "n", isDev: false, supabaseUrl: "https://proj.supabase.co/rest/v1" });
    expect(directive(csp, "connect-src")).toBe("connect-src 'self' https://proj.supabase.co wss://proj.supabase.co");
    expect(directive(buildCsp({ nonce: "n", isDev: false, supabaseUrl: "not a url" }), "connect-src")).toBe("connect-src 'self'");
  });
});

describe("newNonce", () => {
  it("is base64 of 16 random bytes and differs per call", () => {
    const a = newNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(newNonce()).not.toBe(a);
  });
});
