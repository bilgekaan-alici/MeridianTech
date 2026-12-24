/** Migration 030: who a document belongs to, who wrote an audit entry, and what the risk engine found. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isValidTckn, isValidVkn } from "../../src/lib/documents/tr-ids";
import { partyKey } from "../../src/lib/import/parties";
import { ID, ORG_A, ORG_B, rid, seed, type World } from "./fixtures";
import { TestDb } from "./harness";

let db: TestDb, w: World;
beforeAll(async () => { db = await TestDb.create(); w = await seed(db); }, 120_000);
afterAll(() => db.close());
const a = (n: number) => rid("a", n);
const vkn = (nine: string) => { for (let d = 0; d < 10; d++) if (isValidVkn(nine + d)) return nine + d; throw new Error("no check digit"); };
const T1 = vkn("123456789"), T2 = vkn("987654321"), T3 = vkn("555111222");

let n = 0;
async function extraction(org = ORG_A) {
  n++;
  const [f] = await db.admin<{ id: string }>("insert into imported_files (organization_id, storage_path, original_name, mime_type, size_bytes, sha256) values ($1, $2, 'x.xml', 'application/xml', 1, $3) returning id", [org, `${org}/x${n}`, String(n).padStart(64, "0")]);
  const [x] = await db.admin<{ id: string }>("insert into document_extractions (organization_id, imported_file_id, format, parser_version, created_by) values ($1, $2, 'ubl-tr', 't', $3) returning id", [org, f.id, w.owner.id]);
  return x.id;
}
const customer = async (name: string, tax: string | null) => (await db.admin<{ id: string }>("insert into customers (organization_id, name, tax_id) values ($1, $2, $3) returning id", [ORG_A, name, tax]))[0].id;
/** Approves a new document for this party; returns the customer it went to, or the refusal. */
async function approve(party: string, tax: string | null, o: { to?: string; fresh?: boolean; who?: World["owner"] } = {}) {
  const id = await extraction();
  try {
    const [r] = await db.as<{ inv: string }>(o.who ?? w.manager, "select confirm_document($1, 'receivable', $2, $3, $4, '2026-11-01', '2026-12-01', 'TRY', 100, 20, null, $5, $6) inv", [id, `D-${n}`, party, tax, o.to ?? null, o.fresh ?? false]);
    return (await db.admin<{ customer_id: string }>("select customer_id from invoices where id = $1", [r.inv]))[0].customer_id;
  } catch (e) {
    expect((await db.admin("select status from document_extractions where id = $1", [id]))[0]).toEqual({ status: "needs_review" });
    return (e as Error).message;
  }
}

describe("a document never joins two companies by name alone", () => {
  it("the same tax number is the same company, whatever the name says", async () => {
    const id = await customer("Yıldız Makina A.Ş.", T1);
    expect(await approve("YILDIZ MAK. SAN. TİC. A.Ş.", T1)).toBe(id);
  });
  it("the same name with another tax number is refused, and never becomes the first company", async () => {
    const id = await customer("Ege Tekstil", T2);
    expect(await approve("EGE TEKSTİL", T3)).toBe("party decision required");
    expect(await approve("Ege Tekstil", T3, { to: id })).toBe("tax id mismatch");
    expect(await approve("Ege Tekstil", T3, { fresh: true })).toBe("party name taken"); // one name, one record: the person has to tell them apart
    const other = await approve("Ege Tekstil (İzmir)", T3);
    expect(other).toMatch(/^[0-9a-f-]{36}$/);
    expect(other).not.toBe(id);
    expect(await db.admin("select tax_id from customers where id = $1", [id])).toEqual([{ tax_id: T2 }]);
  });
  it("the same name without a tax number needs a person, who can choose either way", async () => {
    const id = await customer("Deniz Gıda", null), tax = vkn("222333444");
    expect(await approve("Deniz Gıda", null)).toBe("party decision required");
    expect(await approve("DENİZ GIDA", tax)).toBe("party decision required");
    expect(await approve("Deniz Gıda", tax, { to: id })).toBe(id);
    expect(await db.admin("select tax_id from customers where id = $1", [id])).toEqual([{ tax_id: tax }]); // the empty field is filled …
    expect(await db.admin("select 1 from audit_logs where action = 'customers.update' and target_id = $1 and metadata -> 'changes' ? 'tax_id'", [id])).toHaveLength(1); // … and that is recorded
    expect(await approve("Deniz Gida (yeni)", null, { fresh: true })).not.toBe(id);
  });
  it("a similar name is not the same name, and a chosen record of another number is refused", async () => {
    const id = await customer("Kaya İnşaat", null), made = await approve("Kaya İnşaat Ltd. Şti.", null);
    expect(made).toMatch(/^[0-9a-f-]{36}$/);
    expect(made).not.toBe(id);
    const tax = vkn("777888999"), owner = await customer("Başka Firma", tax);
    expect(await approve("Kaya İnşaat", tax, { to: id })).toBe("tax id mismatch"); // that number already belongs to someone else
    expect(await approve("Kaya İnşaat", tax)).toBe(owner);
  });
  it("one company cannot have two records with the same tax number", async () => {
    const tax = vkn("121212121");
    await customer("Çift 1", tax);
    await expect(customer("Çift 2", tax)).rejects.toThrow("customers_org_tax_id_uq");
  });
  it("refuses a wrong tax number, another company's customer, and a reader; the old function follows the same rules", async () => {
    expect(await approve("Hatalı", "1111111111")).toBe("invalid tax id");
    expect(await approve("Başkası", null, { to: rid("b", ID.customer) })).toBe("party not found");
    expect(await approve("Okur", null, { who: w.viewer })).toBe("forbidden");
    await customer("Eski Yol", null);
    expect((await db.attempt(w.manager, "select confirm_document_extraction($1, 'receivable', 'OLD', 'Eski Yol', null, '2026-11-01', '2026-12-01', 'TRY', 1, 0)", [await extraction()])).code).toBe("23514");
  });
  it("records how the company was decided", async () => {
    const rows = await db.admin<{ b: string }>("select distinct metadata -> 'party' ->> 'basis' b from audit_logs where action = 'document.confirmed' order by 1");
    expect(rows.map((r) => r.b)).toEqual(["chosen", "new", "tax_id"]);
  });
  it("name and tax number rules are the same in the database and in the application", async () => {
    const names = ["EGE LOJİSTİK A.Ş.", "Ege Lojistik A.Ş", "Işık & Çelik (Şti.)", "ığüşöç İĞÜŞÖÇ", "%50 Ltd", "₺ Market", "Ångström Ünïon", "---", "  ", "Bebek  Mağazası-2", "株式会社"];
    for (const x of names) expect((await db.admin<{ k: string }>("select private.party_key($1) k", [x]))[0].k, x).toBe(partyKey(x));
    let seed = 7;
    const digit = () => (seed = (seed * 48271) % 2147483647) % 10;
    const ids = [T1, T2, T3, "10000000146", "10000000147", "", "123", "abcdefghij", ...Array.from({ length: 600 }, (_, i) => Array.from({ length: 10 + (i % 2) }, digit).join(""))];
    const got = await db.admin<{ v: string; ok: boolean }>("select v, private.valid_tax_id(v) ok from unnest($1::text[]) v", [ids]);
    expect(got.filter((r) => r.ok !== (isValidVkn(r.v) || isValidTckn(r.v)))).toEqual([]);
    expect(got.filter((r) => r.ok).length).toBeGreaterThan(20);
  });
});

describe("audit entries", () => {
  const last = async () => (await db.admin<{ actor_id: string; actor_kind: string; action: string; target_table: string; target_id: string; metadata: Record<string, unknown>; fresh: boolean }>("select *, created_at > now() - interval '1 minute' fresh from audit_logs order by id desc limit 1"))[0];
  const report = (who: World["owner"], ...p: unknown[]) => db.attempt(who, `select record_audit_event(${p.map((_, i) => `$${i + 1}`).join(", ")})`, p);
  it("the person and the time come from the session", async () => {
    expect((await report(w.viewer, ORG_A, "file.downloaded", a(ID.file), JSON.stringify({ actor_id: w.owner.id, via: "trigger", created_at: "2001-01-01" }))).code).toBe("ok");
    expect(await last()).toMatchObject({ actor_id: w.viewer.id, actor_kind: "user", target_table: "imported_files", target_id: a(ID.file), fresh: true });
    expect((await last()).metadata.via).toBe("app"); // the caller cannot pretend that the database saw it
  });
  it("only known actions, by someone who may do them, about a record that exists here", async () => {
    const no: [World["owner"], ...unknown[]][] = [
      [w.owner, ORG_A, "invoice.voided", a(ID.invoice)], [w.owner, ORG_A, "risk.scan", a(ID.scan)], [w.owner, ORG_A, "member.joined"],
      [w.viewer, ORG_A, "invoice.created", a(ID.invoice)], [w.manager, ORG_A, "data.exported", null, '{"scope":"organization"}'], [w.manager, ORG_A, "scenario.deleted", a(ID.scenario)],
      [w.ownerB, ORG_A, "file.downloaded", a(ID.file)], [w.outsider, ORG_A, "data.exported", null, '{"scope":"me"}'],
    ];
    for (const [who, ...p] of no) expect((await report(who, ...p)).code, JSON.stringify(p)).toBe("42501");
    for (const p of [[ORG_A, "invoice.created", rid("b", ID.invoice)], [ORG_A, "file.downloaded", null], [ORG_A, "scenario.deleted", a(ID.scenario)]]) expect((await report(w.owner, ...p)).code, JSON.stringify(p)).toBe("23503");
    expect((await report(w.owner, ORG_A, "user.mfa_enabled")).code).toBe("23514"); // no second factor, so nothing to report
    expect((await report(w.owner, ORG_A, "document.upload_rejected", null, JSON.stringify({ x: "y".repeat(9000) }))).code).toBe("22023");
    expect((await report(w.viewer, ORG_A, "data.exported", null, '{"scope":"me"}')).code).toBe("ok");
    // an event about oneself is always about oneself
    expect((await report(w.viewer, ORG_A, "user.password_changed", w.owner.id)).code).toBe("ok");
    expect(await last()).toMatchObject({ actor_id: w.viewer.id, target_id: w.viewer.id });
  });
  it("nobody writes, changes or removes an entry directly, not even the database owner by accident", async () => {
    for (const who of [w.owner, w.viewer]) for (const sql of [`insert into audit_logs (organization_id, actor_id, action, created_at) values ('${ORG_A}', '${who.id}', 'risk.scan', '2001-01-01')`, "update audit_logs set metadata = '{}'", "delete from audit_logs"]) expect((await db.attempt(who, sql)).code, sql).toBe("42501");
    await expect(db.admin("update audit_logs set action = 'x'")).rejects.toThrow("cannot be changed");
    await expect(db.admin("delete from audit_logs where organization_id = $1", [ORG_A])).rejects.toThrow("cannot be changed");
  });
  it("every function that writes the log runs with the database's rights, so taking away direct writing broke none", async () => {
    expect(await db.admin("select p.oid::regprocedure::text f from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public', 'private') and p.prosrc ~* 'insert into (public\\.)?(audit_logs|risk_events|risk_scans|evidence_records)' and not p.prosecdef")).toEqual([]);
  });
});

describe("risk findings", () => {
  const risk = (o: Record<string, unknown> = {}) => ({ fingerprint: "late:x", rule_key: "late", title: "Late", title_key: "risk.late", title_params: { days: 5 }, severity: "high", confidence: null, impact_minor: 500, explanation: "5 days", mitigation: "Call", method: "m", evidence: [{ table: "invoices", id: a(ID.invoice), label: "S-1" }, { table: "invoices", id: rid("b", ID.invoice), label: "not ours" }], ...o });
  const scan = (risks: unknown[], who = w.manager) => db.as<{ r: Record<string, number> }>(who, "select record_risk_scan($1, '2026-11-30', 'risk-rules-v3', 10, $2) r", [ORG_A, JSON.stringify(risks)]).then((x) => x[0].r);
  const event = async () => (await db.admin<Record<string, unknown>>("select * from risk_events where fingerprint = 'late:x' and organization_id = $1", [ORG_A]))[0];
  it("a scan stores findings with checked evidence; the same subject twice counts once", async () => {
    expect(await scan([risk(), risk({ severity: "low" })])).toMatchObject({ created: 1, updated: 0, evidence: 1, gone: 1 }); // gone: the risk of the fixture, which this scan did not find
    expect(await event()).toMatchObject({ severity: "high", status: "open", impact_minor: 500 });
  });
  it("a new scan keeps the earlier version, the evidence and the person's decision", async () => {
    const id = (await event()).id;
    await db.as(w.manager, "select review_risk($1, 'dismissed', 'Known customer')", [id]);
    await db.as(w.analyst, "select comment_risk($1, 'I called them')", [id]);
    expect(await scan([risk()])).toMatchObject({ created: 0, updated: 1, evidence: 0 });
    await scan([risk({ explanation: "9 days", impact_minor: 900, evidence: [{ table: "invoices", id: a(ID.invoice2) }] })]);
    expect(await event()).toMatchObject({ status: "dismissed", review_note: "Known customer", reviewed_by: w.manager.id, explanation: "9 days" });
    const kept = await db.admin<{ c: { explanation: string } }>("select content c from risk_findings where risk_event_id = $1 order by found_at", [id]);
    expect(kept.map((k) => k.c.explanation)).toEqual(["5 days", "9 days"]); // an unchanged finding is not stored again
    expect(await db.admin("select 1 from evidence_records where risk_event_id = $1", [id])).toHaveLength(2);
    expect(await db.admin("select kind, status, body, author_id from risk_notes where risk_event_id = $1 order by created_at", [id])).toEqual([{ kind: "decision", status: "dismissed", body: "Known customer", author_id: w.manager.id }, { kind: "comment", status: null, body: "I called them", author_id: w.analyst.id }]);
  });
  it("handled and found again is open again; not found any more keeps its decision", async () => {
    await db.as(w.manager, "select review_risk($1, 'mitigated')", [(await event()).id]);
    await scan([risk()]);
    expect(await event()).toMatchObject({ status: "open", resolved_at: null });
    expect((await scan([])).gone).toBe(1);
    expect((await event()).resolved_at).not.toBeNull();
  });
  it("creating, deciding, commenting and reading are separate rights", async () => {
    const id = (await event()).id as string;
    for (const who of [w.analyst, w.viewer]) { expect((await db.attempt(who, "select record_risk_scan($1, '2026-11-30', 'x', 0, '[]')", [ORG_A])).code).toBe("42501"); expect((await db.attempt(who, "select review_risk($1, 'open')", [id])).code).toBe("42501"); }
    expect((await db.attempt(w.viewer, "select comment_risk($1, 'x')", [id])).code).toBe("42501");
    expect((await db.attempt(w.analyst, "select comment_risk($1, '  ')", [id])).code).toBe("23514");
    expect((await db.as(w.viewer, "select 1 from risk_findings where risk_event_id = $1", [id])).length).toBeGreaterThan(1);
  });
  it("nobody rewrites a finding, its evidence or a note", async () => {
    for (const sql of ["update risk_events set explanation = 'x'", "update risk_events set severity = 'low'", "update risk_events set status = 'dismissed'", `insert into risk_events (organization_id, rule_key, title, severity, explanation) values ('${ORG_A}', 'k', 't', 'low', 'x')`,
      `insert into evidence_records (organization_id, risk_event_id, source_table, source_id, calculation_method) values ('${ORG_A}', '${a(ID.risk)}', 'invoices', '${a(ID.invoice)}', 'm')`, `insert into risk_scans (organization_id, as_of, engine_version, risk_count, score, created_by) values ('${ORG_A}', '2026-01-01', 'x', 0, 0, '${w.owner.id}')`,
      "update risk_findings set content = '{}'", "delete from risk_findings", "update risk_notes set body = 'x'", "delete from risk_notes"]) expect((await db.attempt(w.owner, sql)).code, sql).toBe("42501");
    await expect(db.admin("update risk_findings set content = '{}'")).rejects.toThrow("cannot be changed");
    await expect(db.admin("delete from risk_notes")).rejects.toThrow("cannot be changed");
  });
});

it("erasing a whole organization still works, and only then do its entries go", async () => {
  await db.admin("delete from evidence_records where organization_id = $1", [ORG_B]);
  await db.admin("delete from invoices where organization_id = $1", [ORG_B]);
  await db.admin("delete from organizations where id = $1", [ORG_B]);
  for (const t of ["audit_logs", "risk_findings", "risk_notes"]) { expect(await db.admin(`select 1 from ${t} where organization_id = $1`, [ORG_B]), t).toHaveLength(0); expect((await db.admin(`select 1 from ${t} where organization_id = $1`, [ORG_A])).length, t).toBeGreaterThan(0); }
});
