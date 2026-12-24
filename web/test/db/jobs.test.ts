import { afterAll, beforeAll, expect, it } from "vitest";
import { ORG_A, seed, type World } from "./fixtures";
import { TestDb } from "./harness";

let db: TestDb, w: World;
beforeAll(async () => { db = await TestDb.create(); w = await seed(db); }, 120_000);
afterAll(() => db.close());

const run = async (job: string) => (await db.admin<{ r: string }>("select private.run_job($1) r", [job]))[0].r;
const runs = (job: string) => db.admin<{ status: string; attempt: number; error: string | null }>("select status, attempt, error from private.job_runs where job = $1 order by id", [job]);
const health = async () => (await db.as<{ h: Record<string, string> }>(null, "select system_health() h"))[0].h;
/** Replaces the download from the central bank for this test. */
const bank = (body: string) => db.admin(`create or replace function private.fetch_tcmb_rates(from_date date, to_date date) returns int language plpgsql security definer set search_path = '' as $$ begin ${body} end $$`);

it("health answers anyone with states only, and says so when nothing has run yet", async () => {
  expect(await health()).toEqual({ rates: "waiting", jobs: "waiting" });
});

it("a failed download is recorded, tried again, given up after three attempts, and shown", async () => {
  await bank("raise exception 'connection refused';");
  expect([await run("exchange-rates"), await run("exchange-rates"), await run("exchange-rates"), await run("exchange-rates")]).toEqual(["failed", "failed", "failed", "gave_up"]);
  expect((await runs("exchange-rates")).map((r) => r.attempt)).toEqual([1, 2, 3]);
  expect((await runs("exchange-rates"))[0].error).toContain("connection refused");
  expect((await health()).jobs).toBe("down");
});

it("an empty answer is a failure, not a success", async () => {
  await db.admin("delete from private.job_runs");
  await bank("return 0;");
  expect(await run("exchange-rates")).toBe("failed");
});

it("the next attempt repairs it, and a finished day is not repeated", async () => {
  await bank("insert into public.exchange_rates (base, quote, rate, rate_date, source, is_simulated) values ('USD', 'TRY', 40, to_date, 'TCMB ForexBuying', false) on conflict do nothing; return 1;");
  expect([await run("exchange-rates"), await run("exchange-rates")]).toEqual(["ok", "done"]);
  expect((await runs("exchange-rates")).map((r) => r.status)).toEqual(["failed", "ok"]);
  expect([await run("cleanup"), await run("cleanup")]).toEqual(["ok", "done"]);
  expect(await health()).toEqual({ rates: "ok", jobs: "ok" });
  // Nothing ran for days: the scheduler itself has stopped.
  await db.admin("update private.job_runs set started_at = now() - interval '6 days'");
  expect((await health()).jobs).toBe("down");
  await db.admin("update public.exchange_rates set rate_date = current_date - 20");
  expect((await health()).rates).toBe("down");
});

it("jobs cannot be started or read by users, and the schedules call the wrapper", async () => {
  for (const who of [null, w.owner]) {
    expect((await db.attempt(who, "select private.run_job('cleanup')")).code).toBe("42501");
    expect((await db.attempt(who, "select * from private.job_runs")).code).toBe("42501");
  }
  await expect(run("drop-everything")).rejects.toThrow("unknown job");
  const jobs = await db.admin<{ jobname: string; command: string }>("select jobname, command from cron.job where jobname in ('tcmb-fx-daily', 'daily-cleanup') order by 1");
  expect(jobs.map((j) => j.command)).toEqual(["select private.run_job('cleanup')", "select private.run_job('exchange-rates')"]);
});

it("opened results count once a day for the company, without a person", async () => {
  await db.admin("delete from activity_days");
  await db.as(w.viewer, "select mark_results_opened($1)", [ORG_A]);
  await db.as(w.owner, "select mark_results_opened($1)", [ORG_A]);
  expect(await db.as(w.viewer, "select kind from activity_days")).toEqual([{ kind: "results_opened" }]);
  expect((await db.attempt(w.ownerB, "select mark_results_opened($1)", [ORG_A])).code).toBe("42501");
  expect((await db.attempt(w.owner, `insert into activity_days (organization_id, day, kind) values ('${ORG_A}', '2026-01-01', 'results_opened')`)).code).toBe("42501");
});
