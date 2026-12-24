import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appUrl, isEmailConfigured, sendLogged, sendMail, toHtml } from "./send";
import { invitationMail, securityMail } from "./templates";

/** The few SMTP commands needed to receive a message. */
let received: string[] = []; let server: Server;
async function smtp(rejectRcpt = false) {
  server = createServer((s) => {
    let data = false, buf = "";
    s.write("220 test\r\n");
    s.on("error", () => {});
    s.on("data", (d) => {
      buf += d.toString("utf8");
      if (data) { if (buf.includes("\r\n.\r\n")) { received.push(buf); buf = ""; data = false; s.write("250 queued\r\n"); } return; }
      for (let i; (i = buf.indexOf("\r\n")) >= 0;) {
        const l = buf.slice(0, i).toUpperCase(); buf = buf.slice(i + 2);
        if (l.startsWith("DATA")) { data = true; s.write("354 go\r\n"); } else if (l.startsWith("RCPT") && rejectRcpt) s.write("550 no such user\r\n"); else if (l.startsWith("QUIT")) s.end("221 bye\r\n"); else s.write("250 ok\r\n");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  vi.stubEnv("SMTP_HOST", "127.0.0.1"); vi.stubEnv("SMTP_PORT", String((server.address() as AddressInfo).port)); vi.stubEnv("EMAIL_FROM", "no-reply@example.test"); vi.stubEnv("SMTP_USER", "");
}
beforeEach(() => { received = []; vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { server?.close(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const db = (o: { error?: { message: string; code?: string } } = {}) => {
  const calls: [string, Record<string, unknown>][] = [];
  return { calls, sb: { rpc: async (f: string, a: Record<string, unknown>) => { calls.push([f, a]); return f === "begin_email" ? { data: o.error ? null : "m1", error: o.error ?? null } : { data: true, error: null }; } } as unknown as Parameters<typeof sendLogged>[0] };
};

describe("sending", () => {
  it("does nothing without settings", async () => {
    vi.stubEnv("SMTP_HOST", "");
    expect(isEmailConfigured()).toBe(false);
    const d = db();
    expect(await sendLogged(d.sb, "o", "invitation", { to: "a@example.test", subject: "s", text: "t" })).toEqual({ ok: false, code: "not_configured" });
    expect(d.calls).toEqual([]);
  });
  it("delivers to the server, and a name or subject cannot add headers", async () => {
    await smtp();
    const r = await sendMail({ to: "c@example.test", subject: "Hi\r\nBcc: x@evil.test", text: "Body", fromName: "Acme\r\nBcc: y@evil.test", replyTo: "me@example.test" });
    expect(r.ok).toBe(true);
    const head = received[0].split("\r\n\r\n")[0];
    expect(head).toMatch(/^Reply-To: me@example\.test/m);
    expect(head).not.toMatch(/^Bcc:/im);
  });
  it("registers first and records acceptance or failure", async () => {
    await smtp();
    const d = db();
    expect(await sendLogged(d.sb, "o", "invitation", { to: "a@example.test", subject: "s", text: "https://x/invite/secret" })).toEqual({ ok: true });
    expect(d.calls.map(([f]) => f)).toEqual(["begin_email", "finish_email"]);
    expect(d.calls[0][1].p_body).toBeNull();
    server.close(); await smtp(true);
    const e = db();
    expect(await sendLogged(e.sb, "o", "invitation", { to: "a@example.test", subject: "s", text: "t" })).toEqual({ ok: false, code: "failed" });
    expect(e.calls[1][1]).toMatchObject({ p_ok: false, p_error: "EENVELOPE" });
  });
  it("sends nothing when the database refuses", async () => {
    await smtp();
    for (const [error, code] of [[{ message: "duplicate email" }, "duplicate"], [{ message: "rate limited" }, "rate_limited"], [{ message: "x", code: "42501" }, "forbidden"]] as const)
      expect(await sendLogged(db({ error }).sb, "o", "invitation", { to: "a@example.test", subject: "s", text: "t" })).toEqual({ ok: false, code });
    expect(received).toEqual([]);
  });
});
describe("content", () => {
  it("escapes markup and links addresses", () => expect(toHtml('<b>"x"</b> https://a.test/y')).toMatch(/&lt;b&gt;&quot;x&quot;&lt;\/b&gt; <a href="https:\/\/a\.test\/y">/));
  it("only accepts a web address for links", () => { vi.stubEnv("APP_URL", "javascript:x"); expect(appUrl()).toBeNull(); vi.stubEnv("APP_URL", "https://app.test/"); expect(appUrl()).toBe("https://app.test"); });
  it("has both languages", () => {
    expect(invitationMail("tr", { org: "Acme", role: "İzleyici", link: "L", days: 7 }).text).toContain("L");
    expect(securityMail("en", "mfa_disabled", new Date(0)).text).toContain("1970-01-01 00:00 UTC");
  });
});
