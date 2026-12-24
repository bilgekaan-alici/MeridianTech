import { afterAll, beforeAll, expect, it } from "vitest";
import { TestDb, type Actor } from "./harness";
import { ID, ORG_A, rid, seed, type World } from "./fixtures";

let db: TestDb; let w: World;
beforeAll(async () => { db = await TestDb.create(); w = await seed(db); }, 120_000);
afterAll(async () => { await db.close(); });
const cust = rid("a", ID.customer);
const begin = (x: Actor, kind: string, to: string, body: string | null = null, customer: string | null = null) =>
  db.attempt(x, "select begin_email($1, $2, $3, 'Subject', $4, $5) id", [ORG_A, kind, to, body, customer]);

it("collection mails cannot be sent without a stored, approved draft (see collections.test.ts)", async () => {
  for (const x of [w.owner, w.manager, w.viewer]) expect((await begin(x, "collection", "c@example.test", "Hi", cust)).code).toBe("42501");
});
it("invitation mails go only to an open invitation, and no link is stored", async () => {
  expect((await begin(w.admin, "invitation", "stranger@example.test")).code).not.toBe("ok");
  expect((await begin(w.manager, "invitation", "new@example.test")).code).toBe("42501");
  const [{ id }] = await db.as<{ id: string }>(w.admin, "select begin_email($1, 'invitation', 'new@example.test', 'S', 'https://x/invite/token') id", [ORG_A]);
  expect((await db.admin<{ body: string | null }>("select body from email_messages where id = $1", [id]))[0].body).toBeNull();
});
it("security notices go only to the person's own address and only that person sees them", async () => {
  expect((await begin(w.viewer, "security", "owner@example.test")).code).toBe("42501");
  expect((await begin(w.viewer, "security", "viewer@example.test")).code).toBe("ok");
  const seen = (x: Actor) => db.as(x, "select 1 from email_messages where kind = 'security' and recipient = 'viewer@example.test'");
  expect([(await seen(w.viewer)).length, (await seen(w.owner)).length]).toEqual([1, 0]);
});
it("the log cannot be written directly", async () => {
  expect((await db.attempt(w.owner, "update email_messages set status = 'accepted'")).code).toBe("42501");
  expect((await db.attempt(w.owner, "delete from email_messages")).code).toBe("42501");
});
