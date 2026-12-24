import { expect, it } from "vitest";
import { EXPORT_ORDER, EXPORT_TABLES } from "@/lib/export/tables";
import { TestDb } from "./harness";
import { tenantTables } from "./fixtures";

it("the organization export covers every tenant table, and each has its paging column", async () => {
  const db = await TestDb.create();
  expect([...EXPORT_TABLES].sort()).toEqual([...(await tenantTables(db))].sort());
  for (const t of EXPORT_TABLES) {
    const col = EXPORT_ORDER[t] ?? "id";
    expect(await db.admin("select 1 from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = $2", [t, col]), `${t}.${col}`).toHaveLength(1);
  }
  await db.close();
}, 120_000);
