import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb, type Actor } from "./harness";
import { ID, ORG_A, rid, seed, type World } from "./fixtures";

let db: TestDb; let w: World;
beforeAll(async () => { db = await TestDb.create(); w = await seed(db); }, 120_000);
afterAll(async () => { await db.close(); });

const cust = rid("a", ID.customer), inv = rid("a", ID.invoice), inv2 = rid("a", ID.invoice2); // inv: 10,000 with 1,000 paid
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const promise = (x: Actor, amount: number, date: string, invoice = inv) => db.attempt(x, "select * from record_promises($1, $2, 'phone')", [cust, JSON.stringify([{ invoice, amount, date }])]);
const newPromise = async (amount: number, date: string, invoice = inv) => (await db.as<{ id: string }>(w.manager, "select record_promises($1, $2, 'phone') id", [cust, JSON.stringify([{ invoice, amount, date }])]))[0].id;
/** Moves a promise into the past, as if it had been recorded earlier. */
const age = (id: string, days: number) => db.admin("update payment_promises set promised_on = promised_on - $2::int, recorded_on = recorded_on - $2::int where id = $1", [id, days]);
const clear = () => db.admin("delete from payment_promises where organization_id = $1", [ORG_A]);
const msg = async (x: Actor, sql: string, p: unknown[]) => { try { await db.as(x, sql, p); return "ok"; } catch (e) { return (e as Error).message; } };

describe("promises", () => {
  it("need a writing role in the invoice's organization", async () => {
    await clear();
    for (const x of [w.analyst, w.viewer, w.ownerB, w.outsider]) expect((await promise(x, 100, day(5))).code).toBe("42501");
    expect((await promise(w.manager, 100, day(5))).code).toBe("ok");
  });
  it("never change the invoice, its payments or the bank lines", async () => {
    await clear();
    const state = () => db.admin("select (select md5(string_agg(i::text, '' order by id)) from invoices i) i, (select md5(string_agg(p::text, '' order by id)) from payments p) p, (select md5(string_agg(t::text, '' order by id)) from transactions t) t");
    const before = await state();
    const id = await newPromise(9000, day(5));
    await db.as(w.manager, "select reschedule_promise($1, $2, 9000)", [id, day(9)]);
    expect(await state()).toEqual(before);
  });
  it("cannot exceed what is open, be in the past, or be recorded twice", async () => {
    await clear();
    expect((await promise(w.owner, 9001, day(5))).code).not.toBe("ok");
    expect((await promise(w.owner, 100, day(-1))).code).not.toBe("ok");
    expect((await promise(w.owner, 0, day(5))).code).not.toBe("ok");
    expect((await promise(w.owner, 4000, day(5))).code).toBe("ok");
    expect((await promise(w.owner, 4000, day(5))).code).toBe("23505"); // double click
    expect((await promise(w.owner, 5000, day(20))).code).toBe("ok"); // second instalment
    expect((await promise(w.owner, 1, day(30))).code).not.toBe("ok"); // all promised
  });
  it("keep the amount already paid, and are all saved or none", async () => {
    await clear();
    const id = await newPromise(100, day(5));
    expect(await db.admin("select paid_before_minor::int b, currency, recorded_on = (now() at time zone 'utc')::date today from payment_promises where id = $1", [id])).toEqual([{ b: 1000, currency: "TRY", today: true }]);
    await clear();
    const both = JSON.stringify([{ invoice: inv, amount: 100, date: day(5) }, { invoice: inv2, amount: 999_999, date: day(5) }]);
    expect((await db.attempt(w.owner, "select record_promises($1, $2, 'phone')", [cust, both])).code).not.toBe("ok");
    expect(await db.admin("select 1 from payment_promises where organization_id = $1", [ORG_A])).toHaveLength(0);
  });
  it("moving one keeps the old promise and links the new one", async () => {
    await clear();
    const id = await newPromise(9000, day(5));
    const [{ n }] = await db.as<{ n: string }>(w.manager, "select reschedule_promise($1, $2, 8000) n", [id, day(12)]);
    expect(await db.admin("select replaces_id r, superseded_at is not null s from payment_promises where id = any($1) order by created_at, superseded_at nulls last", [[id, n]])).toEqual([{ r: null, s: true }, { r: id, s: false }]);
    expect(await msg(w.manager, "select reschedule_promise($1, $2, 8000)", [id, day(13)])).toBe("promise closed");
    expect(await msg(w.viewer, "select cancel_promise($1, 'x')", [n])).toBe("forbidden");
    expect(await msg(w.manager, "select cancel_promise($1, ' ')", [n])).toBe("reason required");
    expect(await msg(w.manager, "select cancel_promise($1, 'wrong invoice')", [n])).toBe("ok");
    expect(await db.admin("select 1 from audit_logs where action in ('promise.recorded','promise.rescheduled','promise.cancelled') and target_id = any($1)", [[id, n]])).toHaveLength(3);
  });
  it("a passed promise cannot be cancelled or moved; a person can confirm that no money came", async () => {
    await clear();
    const id = await newPromise(9000, day(0));
    expect(await msg(w.manager, "select confirm_promise_unpaid($1)", [id])).toBe("promise not due");
    await age(id, 4);
    expect(await msg(w.manager, "select cancel_promise($1, 'x')", [id])).toBe("promise date passed");
    expect(await msg(w.manager, "select reschedule_promise($1, $2, 1)", [id, day(3)])).toBe("promise date passed");
    expect(await msg(w.manager, "select confirm_promise_unpaid($1)", [id])).toBe("ok");
    expect((await promise(w.manager, 9000, day(7))).code).toBe("ok"); // a new promise after a broken one
  });
  it("cannot be written, changed or deleted directly", async () => {
    for (const sql of ["update payment_promises set amount_minor = 1", "delete from payment_promises", "delete from collection_contacts", `insert into collection_contacts (organization_id, customer_id, channel, outcome) values ('${ORG_A}', '${cust}', 'phone', 'note')`, "update forecast_invoice_expectations set amount_minor = 1"])
      expect((await db.attempt(w.owner, sql)).code, sql).toBe("42501");
  });
});

describe("contacts, disputes and tasks", () => {
  it("contacts name a customer and its own invoice", async () => {
    expect((await db.attempt(w.manager, "select log_contact($1, 'phone', 'no_answer', 'x', $2)", [cust, inv])).code).toBe("ok");
    expect((await db.attempt(w.manager, "select log_contact($1, 'phone', 'no_answer', 'x', $2)", [cust, rid("b", ID.invoice)])).code).not.toBe("ok");
    expect((await db.attempt(w.ownerB, "select log_contact($1, 'phone', 'no_answer')", [cust])).code).toBe("42501");
  });
  it("one open dispute per invoice, closed once with an outcome", async () => {
    const [{ id }] = await db.as<{ id: string }>(w.manager, "select open_dispute($1, 'price', 500, 'n') id", [inv]);
    expect((await db.attempt(w.manager, "select open_dispute($1, 'price')", [inv])).code).toBe("23505");
    expect((await db.attempt(w.viewer, "select close_dispute($1, 'withdrawn')", [id])).code).toBe("42501");
    expect((await db.attempt(w.manager, "select close_dispute($1, 'withdrawn')", [id])).code).toBe("ok");
    expect(await msg(w.manager, "select close_dispute($1, 'withdrawn')", [id])).toBe("dispute closed");
  });
  it("one open task per customer, assigned to a member only", async () => {
    const set = (who: string, d: string) => db.attempt(w.manager, "select set_collection_task($1, $2, $3, 'call')", [cust, who, d]);
    expect((await set(w.analyst.id, day(2))).code).toBe("ok");
    expect((await set(w.admin.id, day(3))).code).toBe("ok");
    expect((await set(w.ownerB.id, day(3))).code).toBe("23503");
    expect((await set(w.admin.id, day(-1))).code).not.toBe("ok");
    const open = await db.admin<{ id: string; assigned_to: string }>("select id, assigned_to from collection_tasks where customer_id = $1 and status = 'open'", [cust]);
    expect(open).toHaveLength(1);
    expect(open[0].assigned_to).toBe(w.admin.id);
    expect((await db.attempt(w.manager, "select complete_collection_task($1)", [open[0].id])).code).toBe("ok");
    expect((await set(w.admin.id, day(3))).code).toBe("ok");
  });
});

describe("reminders", () => {
  const save = (x: Actor, body: string, invoices = [inv], id: string | null = null) => db.as<{ id: string; version: number }>(x, "select * from save_reminder($1, $2, 'C@example.test', 'Subject', $3, $4, 'early', 'tr')", [id, cust, body, invoices]);
  const why = async (x: Actor, body: string, invoices = [inv]) => { try { await save(x, body, invoices); return "ok"; } catch (e) { return (e as Error).message; } };
  it("only an approved draft can be sent, and only the version that was seen", async () => {
    await clear();
    expect(await why(w.viewer, "Hi")).toBe("forbidden");
    expect(await why(w.manager, " ")).toBe("empty body");
    expect(await why(w.manager, "Hi", [rid("b", ID.invoice)])).toBe("invoice not open");
    const [d] = await save(w.manager, "Hi");
    expect((await db.as<{ r: boolean }>(w.manager, "select finish_email($1, true) r", [d.id]))[0].r).toBe(false); // not approved
    const [e] = await save(w.manager, "Hello", [inv], d.id);
    expect(e).toEqual({ id: d.id, version: 2 });
    expect(await msg(w.admin, "select * from approve_reminder($1, 1)", [d.id])).toBe("draft changed");
    expect((await db.attempt(w.analyst, "select * from approve_reminder($1, 2)", [d.id])).code).toBe("42501");
    expect(await db.as(w.admin, "select * from approve_reminder($1, 2)", [d.id])).toEqual([{ recipient: "c@example.test", subject: "Subject", body: "Hello" }]);
    expect(await msg(w.admin, "select * from approve_reminder($1, 2)", [d.id])).toBe("draft not found");
    expect((await db.as<{ r: boolean }>(w.manager, "select finish_email($1, true) r", [d.id]))[0].r).toBe(false); // not the approver
    expect((await db.as<{ r: boolean }>(w.admin, "select finish_email($1, true, 'm') r", [d.id]))[0].r).toBe(true);
    expect(await db.admin("select status, approved_by = $2 a from email_messages where id = $1", [d.id, w.admin.id])).toEqual([{ status: "accepted", a: true }]);
    const [again] = await save(w.manager, "Hello");
    expect(await msg(w.admin, "select * from approve_reminder($1, 1)", [again.id])).toBe("duplicate email");
  });
  it("a cancelled draft is never sent", async () => {
    const [d] = await save(w.manager, "Cancel me");
    expect(await msg(w.manager, "select cancel_reminder($1)", [d.id])).toBe("ok");
    expect(await msg(w.manager, "select * from approve_reminder($1, 1)", [d.id])).toBe("draft not found");
  });
  it("a promise, a dispute or a stop pauses reminders, also for a draft written before", async () => {
    await clear();
    const [d] = await save(w.manager, "Before the promise");
    const id = await newPromise(9000, day(5));
    expect(await why(w.manager, "x")).toBe("promise in force");
    expect(await msg(w.manager, "select * from approve_reminder($1, 1)", [d.id])).toBe("promise in force");
    await age(id, 9); // date and grace passed
    const [{ id: dis }] = await db.as<{ id: string }>(w.manager, "select open_dispute($1, 'quality') id", [inv]);
    expect(await msg(w.manager, "select * from approve_reminder($1, 1)", [d.id])).toBe("invoice disputed");
    await db.as(w.manager, "select close_dispute($1, 'will_pay')", [dis]);
    await db.as(w.manager, "select set_reminders($1, true, 'asked')", [cust]);
    expect(await msg(w.manager, "select * from approve_reminder($1, 1)", [d.id])).toBe("reminders stopped");
    await db.as(w.manager, "select set_reminders($1, false)", [cust]);
    expect(await msg(w.manager, "select * from approve_reminder($1, 1)", [d.id])).toBe("ok");
  });
});

it("a forecast is saved together with its invoice expectations, or not at all", async () => {
  const save = (exp: unknown, asOf: string) => db.attempt(w.manager, "select save_forecast_with_expectations($1, 'l', $2, 'm', 91, 'TRY', '{}', 0, '{}', $3, $4, $5)", [ORG_A, asOf,
    JSON.stringify([{ periodStart: "2026-12-28", net: 1, balance: 1, inflow: 1, outflow: 0 }]), JSON.stringify([{ table: "payment_promises", id: pid, label: "S-1", detail: "x" }]), JSON.stringify(exp)]);
  await clear();
  const pid = await newPromise(9000, day(5));
  expect((await save([{ invoice: inv, amount: 9000, currency: "TRY", basis: "promise", date: day(5), promise: pid }], "2026-12-20")).code).toBe("ok");
  expect(await db.admin("select 1 from evidence_records where source_table = 'payment_promises' and source_id = $1", [pid])).toHaveLength(1);
  expect((await save([{ invoice: rid("b", ID.invoice), amount: 1, currency: "TRY", basis: "uncertain" }], "2026-12-19")).code).toBe("23503");
  expect(await db.admin("select 1 from financial_forecasts where as_of = '2026-12-19'")).toHaveLength(0);
});
