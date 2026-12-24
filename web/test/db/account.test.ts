import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, type Actor } from "./harness";
import { ORG_A, ORG_B, seed, tenantTables, type World } from "./fixtures";

let db: TestDb; let w: World;
beforeAll(async () => { db = await TestDb.create(); w = await seed(db); }, 120_000);
afterAll(async () => { await db.close(); });
const strong = (x: Actor): Actor => ({ ...x, aal: "aal2" });
const enroll = (x: Actor) => db.admin("insert into auth.mfa_factors (user_id, status) values ($1, 'verified')", [x.id]);
const codesOf = async (x: Actor) => (await db.as<{ c: string[] }>(strong(x), "select generate_mfa_recovery_codes() c"))[0].c;
const use = async (x: Actor, code: string) => (await db.as<{ r: string }>(x, "select use_mfa_recovery_code($1) r", [code]))[0].r;
const resetLimits = () => db.admin("delete from private.rate_limits");

describe("recovery codes", () => {
  it("need a verified factor and a session that passed the second step", async () => {
    expect((await db.attempt(strong(w.manager), "select generate_mfa_recovery_codes()")).code).toBe("42501");
    await enroll(w.manager);
    expect((await db.attempt(w.manager, "select generate_mfa_recovery_codes()")).code).toBe("42501");
  });
  it("are ten different codes, stored only as hashes", async () => {
    const codes = await codesOf(w.manager);
    expect(new Set(codes).size).toBe(10);
    expect(codes.every((c) => /^([0-9a-f]{4}-){3}[0-9a-f]{4}$/.test(c))).toBe(true);
    const stored = JSON.stringify(await db.admin("select * from private.mfa_recovery_codes"));
    for (const c of codes) { expect(stored).not.toContain(c); expect(stored).not.toContain(c.replace(/-/g, "")); }
    expect((await db.attempt(w.manager, "select * from private.mfa_recovery_codes")).code).toBe("42501");
  });
  it("a new set replaces the old one, and another user's code does not work", async () => {
    const old = await codesOf(w.manager); const fresh = await codesOf(w.manager);
    await enroll(w.admin); const others = await codesOf(w.admin);
    expect(await use(w.manager, old[0])).toBe("invalid");
    expect(await use(w.manager, others[0])).toBe("invalid");
    expect(await use(w.manager, "")).toBe("invalid");
    expect(await db.as(w.manager, "select 1 from invoices")).toHaveLength(0); // still locked
    // accepted in capitals and without dashes
    expect(await use(w.manager, fresh[0].replace(/-/g, "").toUpperCase())).toBe("ok");
    expect(await db.as(w.manager, "select 1 from invoices")).not.toHaveLength(0);
    expect(await db.admin("select 1 from auth.mfa_factors where user_id = $1", [w.manager.id])).toHaveLength(0);
    expect(await use(w.manager, fresh[0])).toBe("invalid"); // spent
    expect(await use(w.manager, fresh[1])).toBe("invalid"); // went with the authenticator
  });
  it("logs use and failure", async () => {
    const rows = await db.admin<{ action: string }>("select action from audit_logs where organization_id = $1 and actor_id = $2", [ORG_A, w.manager.id]);
    for (const x of ["user.mfa_recovery_codes_created", "user.mfa_recovery_used", "user.mfa_recovery_failed"]) expect(rows.map((r) => r.action)).toContain(x);
  });
  it("guessing is limited, and failed guesses count", async () => {
    await resetLimits();
    const results: string[] = [];
    for (let i = 0; i < 12; i++) results.push(await use(w.admin, "0000-0000-0000-0000"));
    expect(results.filter((r) => r === "invalid")).toHaveLength(10);
    expect(results.slice(10)).toEqual(["limited", "limited"]);
    await db.admin("delete from auth.mfa_factors"); await resetLimits();
  });
});

describe("deletion requests", () => {
  it("an owner cannot erase the organization with a plain delete", async () => {
    expect((await db.attempt(w.owner, "delete from organizations where id = $1", [ORG_A])).code).toBe("42501");
  });
  it("only an owner can request it for an organization; the last owner cannot leave one behind", async () => {
    for (const x of [w.admin, w.viewer, w.ownerB]) expect((await db.attempt(x, "select request_deletion('organization', $1)", [ORG_A])).code).toBe("42501");
    expect((await db.attempt(w.owner, "select request_deletion('account')")).code).toBe("23514");
  });
  it("can be withdrawn, and others do not see it", async () => {
    const [{ id }] = await db.as<{ id: string }>(w.viewer, "select request_deletion('account', null, 'leaving') id");
    expect((await db.attempt(w.viewer, "select request_deletion('account')")).code).toBe("23505");
    expect(await db.as(w.owner, "select 1 from deletion_requests where id = $1", [id])).toHaveLength(0);
    expect((await db.attempt(w.owner, "select cancel_deletion($1)", [id])).code).toBe("42501");
    expect((await db.attempt(w.viewer, "select cancel_deletion($1)", [id])).code).toBe("ok");
    expect((await db.attempt(w.viewer, "update deletion_requests set status = 'completed'")).code).toBe("42501");
  });
  it("completing an account deletion removes access and identity but keeps the organization's records", async () => {
    const [{ id }] = await db.as<{ id: string }>(w.analyst, "select request_deletion('account') id");
    await expect(db.admin("select private.complete_deletion_request($1)", [id])).rejects.toThrow(/waiting period/);
    await db.admin("update deletion_requests set due_at = now() - interval '1 day' where id = $1", [id]);
    expect((await db.attempt(w.owner, "select private.complete_deletion_request($1)", [id])).code).toBe("42501");
    const before = await db.admin("select id from invoices where organization_id = $1", [ORG_A]);
    await db.admin("select private.complete_deletion_request($1)", [id]);
    expect(await db.admin("select id from invoices where organization_id = $1", [ORG_A])).toEqual(before);
    expect(await db.as(w.analyst, "select 1 from invoices")).toHaveLength(0);
    expect(JSON.stringify(await db.admin("select u.*, a.* from users u join auth.users a using (id) where u.id = $1", [w.analyst.id]))).not.toContain(w.analyst.email);
  });
  it("completing an organization deletion erases that organization only, after its files are gone", async () => {
    const [{ id }] = await db.as<{ id: string }>(w.ownerB, "select request_deletion('organization', $1) id", [ORG_B]);
    await db.admin("update deletion_requests set due_at = now() - interval '1 day' where id = $1", [id]);
    await expect(db.admin("select private.complete_deletion_request($1)", [id])).rejects.toThrow(/stored files/);
    await db.admin("delete from storage.objects where name like $1", [`${ORG_B}/%`]);
    await db.admin("select private.complete_deletion_request($1)", [id]);
    for (const t of (await tenantTables(db)).filter((x) => x !== "deletion_requests")) {
      expect(await db.admin(`select 1 from public.${t} where organization_id = $1`, [ORG_B]), t).toHaveLength(0);
      expect(await db.admin(`select 1 from public.${t} where organization_id = $1`, [ORG_A]), t).not.toHaveLength(0);
    }
  });
});
