import { expect, it } from "vitest";
import { TestDb } from "./harness";
it("every migration applies to an empty database", async () => {
  const db = await TestDb.create();
  const t = await db.admin<{ n: number }>("select count(*)::int n from pg_tables where schemaname='public'");
  expect(t[0].n).toBeGreaterThanOrEqual(28);
  await db.close();
}, 120_000);
