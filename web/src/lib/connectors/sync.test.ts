import { describe, expect, it } from "vitest";
import { ConnectorError, runSync, type Connector, type RemoteInvoice, type SyncStore } from "./sync";

const inv = (id: string, o: object = {}) => ({ externalId: id, kind: "receivable", number: `F-${id}`, party: "Test Ltd", issueDate: "2026-12-01", dueDate: "2026-12-31", currency: "TRY", totalMinor: 100_00, ...o });
type Page = { items: unknown[]; next: string | null } | Error;
/** A pretend provider: each address answers from its list of answers, the last one again and again. */
function fake(pages: Record<string, Page[]>) {
  const calls: (string | null)[] = [], waits: number[] = [];
  const c: Connector = { key: "fake", async page(cursor) { calls.push(cursor); const list = pages[cursor ?? "start"], p = list.length > 1 ? list.shift()! : list[0]; if (p instanceof Error) throw p; return p; } };
  return { c, calls, waits, sleep: async (ms: number) => { waits.push(ms); } };
}
function memory() {
  const rows = new Map<string, RemoteInvoice>(); let at: string | null = null;
  const store: SyncStore = { cursor: async () => at, async save(items, next) {
    const s = { added: 0, changed: 0, same: 0 };
    for (const i of items) { const o = rows.get(i.externalId); s[!o ? "added" : JSON.stringify(o) === JSON.stringify(i) ? "same" : "changed"]++; rows.set(i.externalId, i); }
    at = next; return s;
  } };
  return { rows, store };
}

describe("a connection's run", () => {
  it("reads every page, and a second run adds nothing", async () => {
    const pages = () => fake({ start: [{ items: [inv("1"), inv("2")], next: "b" }], b: [{ items: [inv("3")], next: null }] }), m = memory();
    expect(await runSync(pages().c, m.store)).toMatchObject({ status: "ok", pages: 2, read: 3, added: 3 });
    expect(await runSync(pages().c, m.store)).toMatchObject({ status: "ok", added: 0, changed: 0, same: 3 });
    expect(m.rows.size).toBe(3);
  });
  it("keeps bad records out, says where they are without quoting them, and counts repeats once", async () => {
    const f = fake({ start: [{ items: [inv("1"), inv("2", { totalMinor: 10.5, party: "Gizli A.Ş." }), inv("3", { dueDate: "2026-11-01" }), { nonsense: true }, inv("1")], next: null }] }), m = memory();
    const r = await runSync(f.c, m.store);
    expect(r).toMatchObject({ status: "partial", read: 5, added: 1, duplicates: 1 });
    expect(r.invalid.map((x) => x.at)).toEqual([1, 2, 3]);
    expect(r.invalid[0].fields).toEqual(["totalMinor"]);
    expect(JSON.stringify(r)).not.toContain("Gizli");
  });
  it("tries again after a temporary failure and waits as long as the provider asks, within reason", async () => {
    const f = fake({ start: [new ConnectorError("temporary", 5000), new ConnectorError("temporary", 9e9), { items: [inv("1")], next: null }] });
    expect(await runSync(f.c, memory().store, f.sleep)).toMatchObject({ status: "ok", added: 1 });
    expect(f.waits).toEqual([5000, 30_000]);
  });
  it("gives up after three attempts, keeps what it stored, and continues from there next time", async () => {
    const m = memory(), broken = fake({ start: [{ items: [inv("1")], next: "b" }], b: [new ConnectorError("temporary")] });
    expect(await runSync(broken.c, m.store, broken.sleep)).toMatchObject({ status: "partial", added: 1 });
    expect(broken.calls).toEqual([null, "b", "b", "b"]);
    const well = fake({ b: [{ items: [inv("2")], next: null }] });
    expect(await runSync(well.c, m.store)).toMatchObject({ status: "ok", added: 1 });
    expect([...m.rows.keys()]).toEqual(["1", "2"]);
  });
  it("an ended permission asks the person, without trying again", async () => {
    const f = fake({ start: [new ConnectorError("auth")] });
    expect((await runSync(f.c, memory().store, f.sleep)).status).toBe("reauthorize");
    expect(f.calls).toHaveLength(1);
  });
  it("a provider that repeats the same page does not keep it running", async () => {
    const f = fake({ start: [{ items: [inv("1")], next: "b" }], b: [{ items: [inv("2")], next: "b" }] });
    expect(await runSync(f.c, memory().store)).toMatchObject({ status: "partial", pages: 2 });
  });
});
