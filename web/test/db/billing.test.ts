import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, type Actor } from "./harness";
import { ID, ORG_A, ORG_B, rid, seed, type World } from "./fixtures";

let db: TestDb; let w: World;
beforeAll(async () => { db = await TestDb.create(); w = await seed(db); }, 120_000);
afterAll(async () => { await db.close(); });

let n = 0;
const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 0, min)).toISOString();
const apply = async (o: { ev?: string; org?: string; sub?: string; status?: string; plan?: string; min: number }) =>
  (await db.admin<{ r: string }>("select apply_subscription($1, 'customer.subscription.updated', $2, 'cus_1', $3, $4, $5, $6, null, $7) r",
    [o.ev ?? `evt_${++n}`, o.org ?? ORG_B, o.sub ?? "sub_1", o.status ?? "active", o.plan ?? "growth", at(1000), at(o.min)]))[0].r;
const sub = async () => (await db.admin<{ plan: string; status: string; provider_ref: string }>("select plan, status, provider_ref from subscriptions where organization_id = $1", [ORG_B]))[0];
const plan = (org: string, p: string) => db.admin("update subscriptions set plan = $2, status = 'active' where organization_id = $1", [org, p]);

describe("subscription state", () => {
  it("cannot be changed by any signed-in user, not even the owner", async () => {
    const call = "select apply_subscription('evt_x', 't', $1, 'c', 's', 'active', 'business', null, null, now())";
    for (const x of [w.ownerB, w.outsider, null]) expect((await db.attempt(x, call, [ORG_B])).code).toBe("42501");
    expect((await db.attempt(w.ownerB, "update subscriptions set plan = 'business'")).code).toBe("42501");
    expect((await db.attempt(w.ownerB, "insert into billing_events (id, organization_id, type, outcome) values ('evt_y', $1, 't', 'applied')", [ORG_B])).code).toBe("42501");
  });
  it("can be changed with the webhook's database role, which is not given the tables behind it", async () => {
    const r = await db.pg.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      const out = (await tx.query<{ r: string }>("select apply_subscription('evt_role', 't', $1, 'cus_1', 'sub_1', 'trialing', 'starter', null, null, $2) r", [ORG_B, at(1)])).rows[0].r;
      await tx.rollback();
      return out;
    });
    expect(r).toBe("applied");
  });
  it("applies an event once, and an older reading never replaces a newer one", async () => {
    expect(await apply({ ev: "evt_a", min: 10 })).toBe("applied");
    expect(await apply({ ev: "evt_a", plan: "business", min: 20 })).toBe("duplicate");
    expect(await apply({ plan: "starter", min: 5 })).toBe("stale");
    expect(await sub()).toEqual({ plan: "growth", status: "active", provider_ref: "sub_1" });
  });
  it("keeps the running subscription when a second one appears, and accepts a new one after cancellation", async () => {
    expect(await apply({ sub: "sub_2", plan: "business", min: 30 })).toBe("other_subscription");
    expect((await sub()).provider_ref).toBe("sub_1");
    expect(await apply({ status: "canceled", min: 40 })).toBe("applied");
    expect((await sub()).status).toBe("canceled");
    expect(await apply({ sub: "sub_2", plan: "business", min: 50 })).toBe("applied");
    expect(await sub()).toEqual({ plan: "business", status: "active", provider_ref: "sub_2" });
  });
  it("refuses unknown plans and states, and reports an organization that is gone", async () => {
    await expect(apply({ sub: "sub_2", plan: "enterprise", min: 60 })).rejects.toThrow(/unsupported plan/);
    await expect(apply({ sub: "sub_2", status: "incomplete", min: 60 })).rejects.toThrow(/unsupported subscription status/);
    expect(await apply({ org: rid("a", 999), min: 60 })).toBe("unknown_organization");
  });
  it("shows the history to owners and admins of that organization only, and audits changes as system", async () => {
    const seen = async (x: Actor) => (await db.as(x, "select 1 from billing_events where organization_id = $1", [ORG_B])).length;
    expect(await seen(w.ownerB)).toBeGreaterThan(3);
    expect(await seen(w.owner)).toBe(0);
    expect((await db.as(w.viewer, "select 1 from billing_events")).length).toBe(0);
    const log = await db.admin<{ action: string; actor_kind: string }>("select action, actor_kind from audit_logs where organization_id = $1 and action like 'subscription.%' order by id", [ORG_B]);
    expect(log.map((l) => l.action)).toEqual(["subscription.changed", "subscription.second_found", "subscription.changed", "subscription.changed"]);
    expect(log.every((l) => l.actor_kind === "system")).toBe(true);
  });
});

describe("plan limits", () => {
  const add = (x: Actor, count: number, tag: string, created = "now()") => db.attempt(x,
    `insert into transactions (organization_id, account_id, booked_on, direction, amount_minor, currency, dedupe_hash, created_at)
     select $1, $2, '2026-12-01', 'inflow', 1, 'TRY', rpad($3 || g::text, 64, 'x'), ${created} from generate_series(1, ${count}) g on conflict (organization_id, dedupe_hash) do nothing`, [ORG_A, rid("a", ID.account), tag]);
  const usage = async (x: Actor, metric: string) => (await db.as<{ used: number; max_allowed: number | null }>(x, "select used, max_allowed from plan_usage($1) where metric = $2", [ORG_A, metric]))[0];

  it("transactions: counts inserted rows, not duplicates, and refuses the whole statement over the limit", async () => {
    await plan(ORG_A, "starter");
    const start = (await usage(w.viewer, "transactions")).used;
    expect((await add(w.manager, 1900, "a")).code).toBe("ok");
    expect((await add(w.manager, 1900, "a")).code).toBe("ok");
    expect(await usage(w.viewer, "transactions")).toEqual({ used: start + 1900, max_allowed: 2000 });
    expect((await add(w.manager, 150, "b")).code).toBe("P0001");
    expect((await usage(w.viewer, "transactions")).used).toBe(start + 1900);
  }, 20_000); // about 1.5 s alone, over 5 s when all database tests share the processor; it checks the rule, not the speed
  it("transactions: deleting or back-dating rows does not free up room", async () => {
    expect((await add(w.manager, 150, "c", "'2020-01-01'")).code).toBe("P0001");
    await db.admin("delete from transactions where organization_id = $1 and dedupe_hash like 'a%x'", [ORG_A]);
    expect((await add(w.manager, 150, "d")).code).toBe("P0001");
    await plan(ORG_A, "growth");
    expect((await add(w.manager, 150, "d")).code).toBe("ok");
  });
  it("seats: open invitations count, existing members stay", async () => {
    await plan(ORG_A, "starter"); // 5 members, 3 seats
    const invite = (x: Actor, org: string, m: string) => db.attempt(x, "select create_invitation($1, $2, 'viewer')", [org, m]);
    expect((await invite(w.owner, ORG_A, "x1@example.test")).code).toBe("P0001");
    expect((await db.as(w.viewer, "select 1 from customers")).length).toBeGreaterThan(0);
    await plan(ORG_B, "starter"); // 1 member, 1 invitation
    expect((await invite(w.ownerB, ORG_B, "x2@example.test")).code).toBe("ok");
    expect((await invite(w.ownerB, ORG_B, "x2@example.test")).code).toBe("ok"); // replaces the open one
    expect((await invite(w.ownerB, ORG_B, "x3@example.test")).code).toBe("P0001");
  });
  it("scenarios and documents stop at the plan's number", async () => {
    const scen = (i: number) => db.attempt(w.manager, "insert into financial_scenarios (organization_id, name, assumptions, created_by) values ($1, $2, '{}', $3)", [ORG_A, `S${i}`, w.manager.id]);
    expect((await Promise.all([1, 2, 3, 4].map(scen))).map((r) => r.code)).toEqual(["ok", "ok", "ok", "ok"]);
    expect((await scen(5)).code).toBe("P0001");
    await db.admin("update private.usage_counters set used = 100 where organization_id = $1 and metric = 'documents'", [ORG_A]);
    expect((await db.attempt(w.manager, "insert into document_extractions (organization_id, imported_file_id, format, parser_version, created_by) values ($1, $2, 'pdf', 't', $3)", [ORG_A, rid("a", ID.file), w.manager.id])).code).toBe("P0001");
  });
  it("usage is visible to members only, and an unlimited plan has no maximum", async () => {
    expect((await db.attempt(w.ownerB, "select * from plan_usage($1)", [ORG_A])).code).toBe("42501");
    await plan(ORG_A, "enterprise");
    expect((await usage(w.viewer, "seats")).max_allowed).toBeNull();
  });
});
