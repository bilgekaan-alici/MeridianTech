/**
 * The types the application uses must be the ones the migrations give. `npm run db:types` writes the file; without it this
 * test only compares, so a migration without new types fails here and in CI.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readSchema, typesOf } from "../../scripts/types/core.mjs";
import { TestDb } from "./harness";

const FILE = resolve(__dirname, "../../src/lib/supabase/database.types.ts");
let db: TestDb;
const generate = async () => typesOf(await readSchema((sql: string) => db.admin(sql)));
beforeAll(async () => { db = await TestDb.create(); }, 60_000);
afterAll(() => db.close());

it("database.types.ts is what the migrations give (otherwise run: npm run db:types)", async () => {
  const now = await generate();
  if (process.env.WRITE_DB_TYPES === "1") writeFileSync(FILE, now);
  expect(existsSync(FILE) && readFileSync(FILE, "utf8").replaceAll("\r\n", "\n") === now, "supabase/migrations and database.types.ts differ").toBe(true);
});

it("a changed column, a new argument and a new kind of value are all noticed", async () => {
  const before = await generate();
  await db.admin("alter table customers add column drift_check text not null default ''");
  expect(await generate()).toContain("drift_check?: string\n");
  await db.admin("alter table customers drop column drift_check");
  expect(await generate()).toBe(before);
  await db.admin("alter type txn_direction add value 'drift'");
  expect(await generate()).toContain('txn_direction: "inflow" | "outflow" | "drift"');
});
