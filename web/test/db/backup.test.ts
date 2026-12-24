/** A backup counts only if it can be put back: every test here restores into a second, empty database and compares. */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { check, dump, restore, seal, unseal } from "../../scripts/backup/core.mjs";
import { ORG_A, seed, type World } from "./fixtures";
import { TestDb } from "./harness";

const PASSWORD = "only-for-this-test-0123";
const queryOf = (db: TestDb) => (sql: string, params?: unknown[]) => db.admin<any>(sql, params); // eslint-disable-line @typescript-eslint/no-explicit-any
let source: TestDb, target: TestDb, w: World, backup: Awaited<ReturnType<typeof dump>>;

beforeAll(async () => {
  [source, target] = await Promise.all([TestDb.create(), TestDb.create()]);
  w = await seed(source);
  // Values that a careless copy would damage: a whole number JavaScript cannot hold, Turkish letters, quotes, and nothing at all.
  await source.admin("update customers set name = $1, phone = null where organization_id = $2", ["Işık \"Çelik\" A.Ş.\n'; drop table x; --", ORG_A]);
  await source.admin("update transactions set amount_minor = 9007199254740993, description = '' where organization_id = $1 and amount_minor = 5000", [ORG_A]);
  backup = await dump(queryOf(source));
}, 60_000);
afterAll(() => Promise.all([source.close(), target.close()]));

describe("backup and restore", () => {
  it("covers every table except two of the server's own logs", async () => {
    const all = await source.admin<{ t: string }>("select schemaname || '.' || tablename t from pg_tables where schemaname in ('public', 'private') order by 1");
    const kept = backup.tables.map((t) => `${t.schema}.${t.name}`);
    expect(all.map((x) => x.t).filter((t) => !kept.includes(t))).toEqual(["private.job_runs", "private.rate_limits"]);
    expect(kept).toEqual(expect.arrayContaining(["auth.users", "auth.identities", "auth.mfa_factors", "private.mfa_recovery_codes"]));
  });

  it("a damaged backup leaves the target as it was", async () => {
    const bad = structuredClone(backup), t = bad.tables.find((x) => x.name === "invoices")!;
    t.md5 = "0".repeat(32);
    await expect(restore(queryOf(target), bad)).rejects.toThrow("differs after restoring: public.invoices");
    expect(await target.admin("select 1 from organizations union all select 1 from auth.users")).toEqual([]);
    expect((await target.admin("select 1 from roles")).length).toBeGreaterThan(0);
  });

  it("restores everything exactly, and the result works: isolation, new rows, and the audit log", async () => {
    const r = await restore(queryOf(target), unseal(seal(backup, PASSWORD), PASSWORD));
    expect(r.rows).toBe(backup.tables.reduce((s, t) => s + t.count, 0));
    const again = await dump(queryOf(target));
    expect(again.tables).toEqual(backup.tables);
    expect(await target.admin("select amount_minor::text a from transactions where amount_minor > 1000000")).toEqual([{ a: "9007199254740993" }]);
    expect((await target.as(w.owner, "select id from customers")).length).toBe(1);
    expect((await target.as(w.outsider, "select id from customers")).length).toBe(0);
    expect((await target.attempt(w.viewer, "update customers set name = 'x' returning id")).rows).toBe(0);
    const before = (await target.admin("select id from audit_logs")).length;
    expect((await target.attempt(w.manager, "update customers set name = 'New name' returning id")).rows).toBe(1);
    expect((await target.admin("select id from audit_logs")).length).toBeGreaterThan(before); // triggers are on again and numbering continues
  });

  it("refuses a database that already has companies", async () => {
    await expect(restore(queryOf(source), backup)).rejects.toThrow("already has companies or users");
  });
});

describe("the file", () => {
  it("cannot be read without the password, and every change to it is noticed", () => {
    const f = seal(backup, PASSWORD);
    expect(f.includes(Buffer.from("example.test"))).toBe(false);
    expect(check(unseal(f, PASSWORD)).damaged).toEqual([]);
    expect(() => unseal(f, "another-password-0123")).toThrow("wrong password");
    for (const at of [9, 30, 40, f.length - 1]) { const x = Buffer.from(f); x[at] ^= 1; expect(() => unseal(x, PASSWORD), String(at)).toThrow(); }
    expect(() => seal(backup, "short")).toThrow("16 characters");
    expect(seal(backup, PASSWORD).equals(f)).toBe(false); // a new key every time
  });
});

it("the command itself: backup, check and restore over a real connection", async () => {
  const fresh = await TestDb.create(), dir = mkdtempSync(join(tmpdir(), "mrdn-backup-"));
  const cli = async (db: TestDb | null, ...args: string[]) => {
    const server = db && new PGLiteSocketServer({ db: db.pg, port: 0, host: "127.0.0.1" });
    let port = 0;
    if (server) { server.addEventListener("listening", (e) => { port = (e as CustomEvent<{ port: number }>).detail.port; }); await server.start(); }
    try { return await promisify(execFile)(process.execPath, [resolve(__dirname, "../../scripts/backup/cli.mjs"), ...args], { env: { ...process.env, BACKUP_PASSWORD: PASSWORD, DATABASE_URL: `postgres://postgres:secretword@127.0.0.1:${port}/postgres` } }); }
    finally { await server?.stop(); }
  };
  try {
    expect((await cli(source, "backup", dir)).stdout).toContain("written and opened again");
    const file = join(dir, readdirSync(dir)[0]);
    expect((await cli(null, "check", file)).stdout).toMatch(/^good: /);
    expect((await cli(fresh, "restore", file)).stdout).toContain("restored and compared");
    expect(await fresh.admin("select count(*)::int n from organizations")).toEqual([{ n: 2 }]);
    const refused = await cli(fresh, "restore", file).catch((e) => e as { stderr: string; code: number });
    expect(refused).toMatchObject({ code: 1, stderr: expect.stringContaining("already has companies") });
    writeFileSync(file, "x");
    expect((await cli(null, "check", file).catch((e) => e as { stderr: string })).stderr).toContain("not a MeridianTech backup");
  } finally { rmSync(dir, { recursive: true }); await fresh.close(); }
}, 60_000);

/**
 * The private copy of the real records, only when its path is given: LIVE_BACKUP=<file>. It was taken with an older form of the
 * database, so it is compared value by value. Nothing is printed but table names and counts.
 */
it.skipIf(!process.env.LIVE_BACKUP || !existsSync(process.env.LIVE_BACKUP))("the real backup file can be put back", async () => {
  const file = JSON.parse(readFileSync(process.env.LIVE_BACKUP!, "utf8")) as { tables: Record<string, Record<string, unknown>[]> }, db = await TestDb.create();
  const q = queryOf(db), different: string[] = [];
  let rows = 0;
  await q("begin");
  await q("set local session_replication_role = replica");
  for (const t of Object.keys(file.tables)) await q(`delete from public."${t}"`);
  for (const [t, list] of Object.entries(file.tables)) {
    if (!list.length) continue;
    const cols = Object.keys(list[0]).map((c) => `"${c}"`).join(", ");
    await q(`insert into public."${t}" (${cols}) overriding system value select ${cols} from json_populate_recordset(null::public."${t}", $1::json)`, [JSON.stringify(list)]);
    const back = await q(`select row_to_json(x)::text j from (select ${cols} from public."${t}") x`);
    const norm = (x: Record<string, unknown>) => JSON.stringify(Object.keys(x).sort().map((k) => [k, x[k]]));
    const a = list.map(norm).sort(), b = back.map((r: { j: string }) => norm(JSON.parse(r.j))).sort();
    if (JSON.stringify(a) !== JSON.stringify(b)) different.push(t);
    rows += back.length;
  }
  await q("commit");
  // Every reference between the restored records must lead somewhere, except to sign-in users, which this copy never held.
  const keys = await q("select c.conrelid::regclass::text t, c.confrelid::regclass::text f, a.attname c, b.attname d from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1] join pg_attribute b on b.attrelid = c.confrelid and b.attnum = c.confkey[1] where c.contype = 'f' and array_length(c.conkey, 1) = 1 and c.connamespace = 'public'::regnamespace and c.confrelid::regclass::text not like 'auth.%'");
  const lost: string[] = [];
  for (const k of keys) { const [{ n }] = await q(`select count(*)::int n from ${k.t} x where x."${k.c}" is not null and not exists (select 1 from ${k.f} y where y."${k.d}" = x."${k.c}")`); if (n) lost.push(`${k.t}.${k.c}: ${n}`); }
  console.log(`real backup: ${Object.keys(file.tables).length} tables, ${rows} rows restored, ${keys.length} references checked`);
  await db.close();
  expect({ different, lost }).toEqual({ different: [], lost: [] });
}, 60_000);
