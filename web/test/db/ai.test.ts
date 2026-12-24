import { afterAll, beforeAll, expect, it } from "vitest";
import { AGENTS } from "@/lib/agents/agents";
import { PLANS } from "@/lib/plans";
import { TestDb, type Actor } from "./harness";
import { ORG_A, ORG_B, seed, type World } from "./fixtures";

let db: TestDb; let w: World;
beforeAll(async () => { db = await TestDb.create(); w = await seed(db); }, 120_000);
afterAll(async () => { await db.close(); });
const begin = async (x: Actor, org = ORG_A) => (await db.as<{ call_id: string | null; state: string }>(x, "select * from begin_ai_call($1, 'cfo', 'anthropic', 'm')", [org]))[0];
const finish = async (x: Actor, id: string | null) => (await db.as<{ r: boolean }>(x, "select finish_ai_call($1, 'ok', 'm2', 100, 20, 5, 800, 1200) r", [id]))[0].r;

it("needs the organization's permission, which only an admin can give, and the change is audited", async () => {
  expect((await begin(w.analyst)).state).toBe("disabled");
  await db.as(w.analyst, "update organizations set ai_enabled = true where id = $1", [ORG_A]).catch(() => {});
  expect((await begin(w.analyst)).state).toBe("disabled");
  await db.as(w.admin, "update organizations set ai_enabled = true where id = $1", [ORG_A]);
  expect(await db.admin("select 1 from audit_logs where organization_id = $1 and action = 'organization.ai_processing' and actor_id = $2", [ORG_A, w.admin.id])).toHaveLength(1);
  expect((await begin(w.analyst)).state).toBe("ok");
});
it("is refused to viewers and to other organizations", async () => {
  for (const x of [w.viewer, w.ownerB, w.outsider]) expect((await db.attempt(x, "select * from begin_ai_call($1, 'cfo', 'anthropic', 'm')", [ORG_A])).code).toBe("42501");
  expect((await begin(w.ownerB, ORG_B)).state).toBe("disabled");
});
it("records the result once, only for the user who started the call", async () => {
  const { call_id } = await begin(w.manager);
  expect(await finish(w.analyst, call_id)).toBe(false);
  expect(await finish(w.manager, call_id)).toBe(true);
  expect(await finish(w.manager, call_id)).toBe(false);
  expect((await db.as<Record<string, unknown>>(w.viewer, "select status, model, input_tokens, cost_microusd::int c from ai_usage where id = $1", [call_id]))[0]).toEqual({ status: "ok", model: "m2", input_tokens: 100, c: 800 });
  expect((await db.attempt(w.owner, "update ai_usage set cost_microusd = 0")).code).toBe("42501");
});
it("stops at the plan's monthly limit", async () => {
  await db.admin("insert into ai_usage (organization_id, agent_key, provider, model) select $1, 'cfo', 'p', 'm' from generate_series(1, 100)", [ORG_A]);
  expect((await begin(w.owner)).state).toBe("limit");
  await db.admin("update subscriptions set plan = 'growth', status = 'active' where organization_id = $1", [ORG_A]);
  expect((await begin(w.owner)).state).toBe("ok");
  await db.admin("update subscriptions set status = 'canceled' where organization_id = $1", [ORG_A]);
  expect((await begin(w.owner)).state).toBe("limit");
});
it("the limits and agents in the application match the database", async () => {
  const rows = await db.admin<{ plan: keyof typeof PLANS; seats: number | null; transactions_per_month: number | null; agent_runs_per_month: number | null; documents_per_month: number | null; scenarios: number | null }>("select * from private.plan_limits");
  expect(rows).toHaveLength(Object.keys(PLANS).length);
  for (const r of rows) expect([r.seats, r.transactions_per_month, r.agent_runs_per_month, r.documents_per_month, r.scenarios].map((v) => v ?? Infinity), r.plan).toEqual([PLANS[r.plan].seats, PLANS[r.plan].transactionsPerMonth, PLANS[r.plan].agentRunsPerMonth, PLANS[r.plan].documentsPerMonth, PLANS[r.plan].scenarios]);
  expect((await db.admin<{ key: string }>("select key from ai_agents order by 1")).map((r) => r.key)).toEqual(AGENTS.map((a) => a.key).sort());
});
