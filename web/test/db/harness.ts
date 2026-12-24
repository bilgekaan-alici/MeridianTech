/**
 * Runs every file in supabase/migrations on an in-process Postgres (PGlite) with small stand-ins for the
 * parts Supabase provides: the auth and storage schemas, the API roles, the http extension and pg_cron.
 * Nothing here talks to a network or to the live project.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const MIGRATIONS = resolve(__dirname, "../../../supabase/migrations");

const STUBS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema extensions; create schema storage; create schema cron;
grant usage on schema auth, storage to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, encrypted_password text, phone text, raw_user_meta_data jsonb default '{}', banned_until timestamptz, created_at timestamptz default now());
create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade);
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  factor_type text not null default 'totp', status text not null, created_at timestamptz default now());
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, created_at timestamptz default now());
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to authenticated;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
create type extensions.http_response as (status int, content_type text, content text);
create function extensions.http_get(u text) returns extensions.http_response language sql as $$ select null::extensions.http_response $$;
create function extensions.http_set_curlopt(a text, b text) returns boolean language sql as $$ select true $$;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job values (n, s, c) on conflict (jobname) do update set schedule = s, command = c returning 1::bigint $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname = n returning true $$;
`;

/** Extensions that exist only on Supabase; their functions are stubbed above. */
const skipExtensions = (sql: string) => sql.replace(/^create extension if not exists (http|pg_cron|pg_net)\b.*$/gim, "");

export interface Actor { id: string; email: string; aal?: "aal1" | "aal2" }

export class TestDb {
  private constructor(readonly pg: PGlite) {}

  static async create(): Promise<TestDb> {
    const pg = await PGlite.create({ extensions: { pgcrypto } });
    await pg.exec(STUBS);
    for (const f of readdirSync(MIGRATIONS).filter((x) => x.endsWith(".sql")).sort()) {
      try { await pg.exec(skipExtensions(readFileSync(resolve(MIGRATIONS, f), "utf8"))); }
      catch (e) { throw new Error(`${f}: ${(e as Error).message}`); }
    }
    return new TestDb(pg);
  }

  /** As the database owner: fixtures and checks that must see everything. */
  async admin<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pg.query<T>(sql, params)).rows;
  }

  /** One request as a signed-in user, the way PostgREST runs it: own transaction, role and JWT claims. */
  async as<T = Record<string, unknown>>(who: Actor | null, sql: string, params: unknown[] = []): Promise<T[]> {
    return this.pg.transaction(async (tx) => {
      const claims = who ? { sub: who.id, email: who.email, role: "authenticated", aal: who.aal ?? "aal1" } : { role: "anon" };
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await tx.exec(`set local role ${who ? "authenticated" : "anon"}`);
      return (await tx.query<T>(sql, params)).rows;
    });
  }

  /** SQLSTATE of the refusal, or "ok" with the affected row count when the statement was accepted. */
  async attempt(who: Actor | null, sql: string, params: unknown[] = []): Promise<{ code: string; rows: number }> {
    try { return { code: "ok", rows: (await this.as(who, sql, params)).length }; }
    catch (e) { return { code: (e as { code?: string }).code ?? "error", rows: 0 }; }
  }

  async addUser(n: number, email: string): Promise<Actor> {
    const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    await this.admin("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    await this.admin("insert into public.users (id, email) values ($1, $2) on conflict do nothing", [id, email]);
    return { id, email };
  }

  async close() { await this.pg.close(); }
}
