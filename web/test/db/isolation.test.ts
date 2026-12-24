import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestDb } from "./harness";
import { ID, ORG_A, ORG_B, rid, seed, tenantTables, type World } from "./fixtures";

let db: TestDb; let w: World; let tables: string[];
beforeAll(async () => { db = await TestDb.create(); w = await seed(db); tables = await tenantTables(db); }, 120_000);
afterAll(async () => { await db.close(); });

const a = (n: number) => rid("a", n), b = (n: number) => rid("b", n);
/** Fingerprint of everything organization A owns. */
async function stateOfA() {
  const out: Record<string, string> = {};
  for (const t of tables) out[t] = (await db.admin<{ h: string }>(`select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from public.${t} x where organization_id = $1`, [ORG_A]))[0].h;
  out.organizations = (await db.admin<{ h: string }>("select md5(o::text) h from organizations o where id = $1", [ORG_A]))[0].h;
  return out;
}

describe("reads", () => {
  it("covers every tenant table, with RLS on and a row in both organizations", async () => {
    expect(tables.length).toBeGreaterThanOrEqual(21);
    for (const t of tables) {
      const [{ rls }] = await db.admin<{ rls: boolean }>("select relrowsecurity rls from pg_class where oid = ('public.' || $1)::regclass", [t]);
      expect(rls, `${t} has RLS`).toBe(true);
      for (const org of [ORG_A, ORG_B]) {
        const [{ n }] = await db.admin<{ n: number }>(`select count(*)::int n from public.${t} where organization_id = $1`, [org]);
        expect(n, `${t} fixture for ${org}`).toBeGreaterThan(0);
      }
    }
  });
  it("no row of another organization is visible, in any table", async () => {
    for (const t of tables) {
      for (const who of [w.ownerB, w.outsider]) expect(await db.as(who, `select 1 from public.${t} where organization_id = $1`, [ORG_A]), `${t} as ${who.email}`).toHaveLength(0);
      const orgs = await db.as<{ o: string }>(w.ownerB, `select distinct organization_id o from public.${t}`);
      expect(orgs.every((r) => r.o === ORG_B), t).toBe(true);
    }
    expect(await db.as(w.ownerB, "select 1 from organizations where id = $1", [ORG_A])).toHaveLength(0);
    expect(await db.as(w.ownerB, "select 1 from users where id = $1", [w.owner.id])).toHaveLength(0);
  });
  it("an anonymous caller reads nothing", async () => {
    for (const t of [...tables, "organizations", "users"]) expect((await db.attempt(null, `select 1 from public.${t}`)).code, t).toBe("42501");
  });
  it("files of another organization are not visible, and cannot be added or removed", async () => {
    expect(await db.as(w.ownerB, "select 1 from storage.objects where name like $1", [`${ORG_A}/%`])).toHaveLength(0);
    expect(await db.as(w.viewer, "select 1 from storage.objects where name like $1", [`${ORG_A}/%`])).toHaveLength(1);
    expect((await db.attempt(w.ownerB, "insert into storage.objects (bucket_id, name) values ('financial-documents', $1)", [`${ORG_A}/documents/x.xml`])).code).toBe("42501");
    expect((await db.attempt(w.viewer, "insert into storage.objects (bucket_id, name) values ('financial-documents', $1)", [`${ORG_A}/documents/x.xml`])).code).toBe("42501");
    await db.attempt(w.ownerB, "delete from storage.objects where name like $1", [`${ORG_A}/%`]);
    expect(await db.admin("select 1 from storage.objects where name like $1", [`${ORG_A}/%`])).toHaveLength(1);
  });
});

describe("writes from outside the organization", () => {
  it("no update, delete, copy or takeover changes anything in organization A", async () => {
    const before = await stateOfA();
    for (const t of tables) {
      for (const who of [w.ownerB, w.outsider]) {
        for (const sql of [
          `update public.${t} set organization_id = organization_id where organization_id = '${ORG_A}' returning 1`,
          `update public.${t} set organization_id = '${ORG_B}' where organization_id = '${ORG_A}' returning 1`,
          `delete from public.${t} where organization_id = '${ORG_A}' returning 1`,
          // own rows pushed into A
          `update public.${t} set organization_id = '${ORG_A}' where organization_id = '${ORG_B}' returning 1`,
        ]) {
          const r = await db.attempt(who, sql);
          expect(r.code === "ok" ? r.rows : 0, `${t}: ${sql}`).toBe(0);
        }
      }
    }
    expect(await stateOfA()).toEqual(before);
  });
  it("direct inserts into organization A are refused", async () => {
    const tries: [string, string][] = [
      ["customers", `insert into customers (organization_id, name) values ('${ORG_A}', 'x')`],
      ["accounts", `insert into financial_accounts (organization_id, name, kind, currency) values ('${ORG_A}', 'x', 'bank', 'TRY')`],
      ["transactions", `insert into transactions (organization_id, booked_on, direction, amount_minor, currency, dedupe_hash) values ('${ORG_A}', '2026-01-01', 'inflow', 1, 'TRY', repeat('9',64))`],
      ["payments", `insert into payments (organization_id, invoice_id, paid_on, amount_minor, currency) values ('${ORG_A}', '${a(ID.invoice)}', '2026-01-01', 1, 'TRY')`],
      ["scenarios", `insert into financial_scenarios (organization_id, name, assumptions) values ('${ORG_A}', 'x', '{}')`],
      ["members", `insert into organization_members (organization_id, user_id, role) values ('${ORG_A}', '${w.ownerB.id}', 'owner')`],
      ["audit", `insert into audit_logs (organization_id, actor_id, action) values ('${ORG_A}', '${w.ownerB.id}', 'risk.scan')`],
      ["subscription", `insert into subscriptions (organization_id, plan) values ('${ORG_A}', 'enterprise')`],
      ["invitation", `insert into organization_invitations (organization_id, email, role, token_hash) values ('${ORG_A}', 'a@b.co', 'admin', repeat('9',64))`],
    ];
    for (const [name, sql] of tries) expect((await db.attempt(w.ownerB, sql)).code, name).toBe("42501");
  });
  it("every privileged function refuses another organization's records", async () => {
    const before = await stateOfA();
    const calls: [string, unknown[]][] = [
      ["select approve_reconciliation_match($1)", [a(ID.match)]],
      ["select reject_reconciliation_match($1)", [a(ID.match)]],
      ["select void_invoice($1, 'because')", [a(ID.payable)]],
      ["select reverse_payment($1, 'because')", [a(ID.payment)]],
      ["select confirm_document_extraction($1, 'payable', 'N', 'P', null, '2026-01-01', '2026-01-02', 'TRY', 1, 0)", [a(ID.extraction)]],
      ["select confirm_document($1, 'payable', 'N', 'P', null, '2026-01-01', '2026-01-02', 'TRY', 1, 0)", [a(ID.extraction)]],
      ["select reject_document_extraction($1)", [a(ID.extraction)]],
      ["select record_audit_event($1, 'data.exported')", [ORG_A]],
      ["select record_risk_scan($1, '2026-01-01', 'x', 0, '[]')", [ORG_A]],
      ["select review_risk($1, 'dismissed')", [a(ID.risk)]],
      ["select comment_risk($1, 'x')", [a(ID.risk)]],
      ["select create_invitation($1, 'x@example.test', 'viewer')", [ORG_A]],
      ["select revoke_invitation($1)", [a(ID.invitation)]],
      ["select change_member_role($1, $2, 'owner')", [ORG_A, w.viewer.id]],
      ["select remove_member($1, $2)", [ORG_A, w.viewer.id]],
      ["select record_agent_run($1, 'risk', 'c', '{}', '[]', 'm')", [ORG_A]],
      ["select save_forecast_snapshot($1, 'x', '2026-01-01', 'm', 7, 'TRY', '{}', 0, '{}', '[{\"periodStart\":\"2026-01-01\",\"net\":1,\"balance\":1,\"inflow\":1,\"outflow\":0}]', '[]')", [ORG_A]],
    ];
    for (const [sql, p] of calls) for (const who of [w.ownerB, w.outsider]) expect((await db.attempt(who, sql, p)).code, sql).toBe("42501");
    expect((await db.attempt(w.ownerB, "select leave_organization($1)", [ORG_A])).code).toBe("23503");
    expect(await stateOfA()).toEqual(before);
  });
  it("evidence cannot point at another organization's record", async () => {
    const [r] = await db.as<{ evidence_count: number }>(w.ownerB, "select * from record_agent_run($1, 'risk', 'c', '{}', $2, 'm')", [ORG_B, JSON.stringify([{ table: "invoices", id: a(ID.invoice) }])]);
    expect(r.evidence_count).toBe(0);
  });
});

describe("links between organizations", () => {
  // B writes a row it may write, but references a record that belongs to A.
  const links: [string, () => string][] = [
    ["invoice → customer", () => `insert into invoices (organization_id, kind, number, customer_id, issue_date, due_date, currency, subtotal_minor, total_minor) values ('${ORG_B}', 'receivable', 'X1', '${a(ID.customer)}', '2026-01-01', '2026-01-02', 'TRY', 1, 1)`],
    ["invoice → supplier", () => `insert into invoices (organization_id, kind, number, supplier_id, issue_date, due_date, currency, subtotal_minor, total_minor) values ('${ORG_B}', 'payable', 'X2', '${a(ID.supplier)}', '2026-01-01', '2026-01-02', 'TRY', 1, 1)`],
    ["invoice → file", () => `insert into invoices (organization_id, kind, number, customer_id, imported_file_id, issue_date, due_date, currency, subtotal_minor, total_minor) values ('${ORG_B}', 'receivable', 'X3', '${b(ID.customer)}', '${a(ID.file)}', '2026-01-01', '2026-01-02', 'TRY', 1, 1)`],
    ["transaction → account", () => `insert into transactions (organization_id, account_id, booked_on, direction, amount_minor, currency, dedupe_hash) values ('${ORG_B}', '${a(ID.account)}', '2026-01-01', 'inflow', 1, 'TRY', repeat('5',64))`],
    ["transaction → customer", () => `insert into transactions (organization_id, customer_id, booked_on, direction, amount_minor, currency, dedupe_hash) values ('${ORG_B}', '${a(ID.customer)}', '2026-01-01', 'inflow', 1, 'TRY', repeat('6',64))`],
    ["transaction → file", () => `insert into transactions (organization_id, imported_file_id, booked_on, direction, amount_minor, currency, dedupe_hash) values ('${ORG_B}', '${a(ID.file)}', '2026-01-01', 'inflow', 1, 'TRY', repeat('7',64))`],
    ["line item → invoice", () => `insert into invoice_items (organization_id, invoice_id, description, unit_price_minor, line_total_minor) values ('${ORG_B}', '${a(ID.invoice)}', 'x', 1, 1)`],
    ["payment → invoice", () => `insert into payments (organization_id, invoice_id, paid_on, amount_minor, currency) values ('${ORG_B}', '${a(ID.invoice)}', '2026-01-01', 1, 'TRY')`],
    ["match → invoice", () => `insert into reconciliation_matches (organization_id, transaction_id, invoice_id, amount_minor, currency, action) values ('${ORG_B}', '${b(ID.tx)}', '${a(ID.invoice)}', 1, 'TRY', 'create_payment')`],
    ["extraction → file", () => `insert into document_extractions (organization_id, imported_file_id, format, parser_version, created_by) values ('${ORG_B}', '${a(ID.file)}', 'ubl-tr', 't', '${w.ownerB.id}')`],
    ["evidence → risk", () => `insert into evidence_records (organization_id, risk_event_id, source_table, source_id, calculation_method) values ('${ORG_B}', '${a(ID.risk)}', 'invoices', '${b(ID.invoice)}', 'm')`],
    ["evidence → source", () => `insert into evidence_records (organization_id, risk_event_id, source_table, source_id, calculation_method) values ('${ORG_B}', '${b(ID.risk)}', 'invoices', '${a(ID.invoice)}', 'm')`],
    ["risk → scan", () => `insert into risk_events (organization_id, scan_id, rule_key, title, severity, explanation, fingerprint) values ('${ORG_B}', '${a(ID.scan)}', 'k', 't', 'low', 'x', 'fp2')`],
  ];
  it.each(links)("%s is refused", async (_n, sql) => {
    expect(["42501", "23503"]).toContain((await db.attempt(w.ownerB, sql())).code);
  });
});

describe("roles inside one organization", () => {
  const newCustomer = (n: string) => `insert into customers (organization_id, name) values ('${ORG_A}', '${n}')`;
  it("financial writes: owner, admin and finance manager only", async () => {
    for (const r of ["owner", "admin", "manager"] as const) expect((await db.attempt(w[r], newCustomer(`by ${r}`))).code, r).toBe("ok");
    for (const r of ["analyst", "viewer"] as const) expect((await db.attempt(w[r], newCustomer(`by ${r}`))).code, r).toBe("42501");
    for (const r of ["analyst", "viewer"] as const) {
      expect((await db.attempt(w[r], "select void_invoice($1, 'because')", [a(ID.payable)])).code, r).toBe("42501");
      expect((await db.attempt(w[r], "select approve_reconciliation_match($1)", [a(ID.match)])).code, r).toBe("42501");
      expect((await db.attempt(w[r], "select reverse_payment($1, 'because')", [a(ID.payment)])).code, r).toBe("42501");
    }
  });
  it("amounts cannot be edited and records cannot be deleted directly, even by the owner", async () => {
    for (const sql of ["update invoices set total_minor = 1, subtotal_minor = 1", "update transactions set amount_minor = 1", "update payments set amount_minor = 1", "delete from invoices", "delete from transactions", "delete from payments", "update audit_logs set action = 'x'", "delete from audit_logs", "update subscriptions set plan = 'enterprise'", "update reconciliation_matches set status = 'approved'"])
      expect((await db.attempt(w.owner, sql)).code, sql).toBe("42501");
  });
  it("nobody raises their own role, and an admin cannot touch owners or admins", async () => {
    for (const r of ["admin", "manager", "analyst", "viewer"] as const) {
      expect((await db.attempt(w[r], "select change_member_role($1, $2, 'owner')", [ORG_A, w[r].id])).code, r).toBe("42501");
      expect((await db.attempt(w[r], `update organization_members set role = 'owner' where user_id = '${w[r].id}'`)).code, r).toBe("42501");
    }
    expect((await db.attempt(w.admin, "select change_member_role($1, $2, 'admin')", [ORG_A, w.viewer.id])).code).toBe("42501");
    expect((await db.attempt(w.admin, "select remove_member($1, $2)", [ORG_A, w.owner.id])).code).toBe("42501");
    for (const r of ["manager", "analyst", "viewer"] as const) expect((await db.attempt(w[r], "select create_invitation($1, 'y@example.test', 'viewer')", [ORG_A])).code, r).toBe("42501");
    expect((await db.attempt(w.owner, "select leave_organization($1)", [ORG_A])).code, "last owner").toBe("23514");
  });
  it("audit entries cannot be forged for another person, as the system, or with an invented action", async () => {
    const ins = (actor: string, kind: string, action: string) => `insert into audit_logs (organization_id, actor_id, actor_kind, action) values ('${ORG_A}', '${actor}', '${kind}', '${action}')`;
    expect((await db.attempt(w.viewer, ins(w.owner.id, "user", "risk.scan"))).code).toBe("42501");
    expect((await db.attempt(w.viewer, ins(w.viewer.id, "system", "risk.scan"))).code).toBe("42501");
    expect((await db.attempt(w.viewer, ins(w.viewer.id, "user", "invoice.voided"))).code).toBe("42501");
    expect((await db.attempt(w.viewer, ins(w.viewer.id, "user", "user.sessions_revoked"))).code, "not even one's own: only through record_audit_event").toBe("42501");
  });
});

describe("invitations", () => {
  it("only the invited address can use a token, once", async () => {
    await db.admin("update subscriptions set plan = 'business' where organization_id = $1", [ORG_A]); // room for one more member
    const [{ t }] = await db.as<{ t: string }>(w.owner, "select create_invitation($1, 'outsider@example.test', 'viewer') t", [ORG_A]);
    expect((await db.attempt(w.ownerB, "select accept_invitation($1)", [t])).code).toBe("42501");
    expect((await db.attempt(w.outsider, "select accept_invitation($1)", [t])).code).toBe("ok");
    expect((await db.attempt(w.outsider, "select accept_invitation($1)", [t])).code).toBe("23514");
    expect(await db.as(w.outsider, "select 1 from invoices where organization_id = $1", [ORG_A])).not.toHaveLength(0);
    await db.as(w.owner, "select remove_member($1, $2)", [ORG_A, w.outsider.id]);
    expect(await db.as(w.outsider, "select 1 from invoices")).toHaveLength(0);
  });
});

describe("second factor", () => {
  it("a password-only session of a user with a verified factor sees and changes nothing", async () => {
    await db.admin("insert into auth.mfa_factors (user_id, status) values ($1, 'verified')", [w.admin.id]);
    for (const t of tables) expect(await db.as(w.admin, `select 1 from public.${t}`), t).toHaveLength(0);
    expect((await db.attempt(w.admin, `insert into customers (organization_id, name) values ('${ORG_A}', 'aal1')`)).code).toBe("42501");
    const strong = { ...w.admin, aal: "aal2" as const };
    expect(await db.as(strong, "select 1 from invoices")).not.toHaveLength(0);
    await db.admin("delete from auth.mfa_factors where user_id = $1", [w.admin.id]);
  });
});

describe("an accountant invited by two companies", () => {
  it("sees only those two, with the role each gave, and loses one at once when that company removes them", async () => {
    const acc = await db.addUser(90, "accountant@example.test");
    const orgs = async (t: string) => (await db.as<{ o: string }>(acc, `select distinct organization_id o from public.${t} order by 1`)).map((r) => r.o);
    expect(await orgs("invoices")).toEqual([]); // an account alone opens nothing
    await db.admin("update subscriptions set plan = 'business'");
    await db.admin("insert into organization_members (organization_id, user_id, role) values ($1, $3, 'analyst'), ($2, $3, 'viewer')", [ORG_A, ORG_B, acc.id]);
    expect(await orgs("invoices")).toEqual([ORG_A, ORG_B]);
    expect((await db.attempt(acc, "select void_invoice($1, 'x')", [a(ID.invoice2)])).code).toBe("42501"); // reading is not writing
    expect((await db.attempt(acc, "select remove_member($1, $2)", [ORG_A, w.owner.id])).code).toBe("42501");
    await db.as(w.owner, "select remove_member($1, $2)", [ORG_A, acc.id]);
    for (const t of tables) expect(await db.as(acc, `select 1 from public.${t} where organization_id = $1`, [ORG_A]), t).toHaveLength(0);
    expect(await orgs("invoices")).toEqual([ORG_B]); // the other company is not touched
  });
});
