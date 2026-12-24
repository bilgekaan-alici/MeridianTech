-- 022: MFA recovery codes, data export trail, deletion requests.

-- ================================================================ 1. recovery codes
-- Ten single-use codes, shown once. Only a SHA-256 of user id + code is stored (64 random bits per code).
create table private.mfa_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash char(64) not null unique,
  created_at timestamptz not null default now(),
  used_at timestamptz
);
create index mfa_recovery_codes_user on private.mfa_recovery_codes (user_id);
alter table private.mfa_recovery_codes enable row level security;
revoke all on private.mfa_recovery_codes from public, anon, authenticated;

create or replace function private.recovery_hash(uid uuid, code text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(uid::text || ':' || lower(regexp_replace(coalesce(code, ''), '[^0-9a-fA-F]', '', 'g')), 'UTF8')), 'hex');
$$;
revoke all on function private.recovery_hash(uuid, text) from public, anon, authenticated;

-- A security event goes to the audit log of every organization the user belongs to.
create or replace function private.audit_user_event(p_uid uuid, p_action text, p_meta jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
  select m.organization_id, p_uid, 'user', p_action, 'users', p_uid::text, p_meta from public.organization_members m where m.user_id = p_uid;
$$;
revoke all on function private.audit_user_event(uuid, text, jsonb) from public, anon, authenticated;

-- New codes replace all earlier ones. Needs a session that passed the second step.
create or replace function public.generate_mfa_recovery_codes() returns text[]
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); codes text[] := '{}'; raw text; i int;
begin
  if uid is null or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2'
     or not exists (select 1 from auth.mfa_factors f where f.user_id = uid and f.status = 'verified') then
    raise exception 'second factor required' using errcode = '42501';
  end if;
  delete from private.mfa_recovery_codes where user_id = uid;
  for i in 1..10 loop
    -- first 8 and last 8 hex digits of a v4 UUID are random
    raw := replace(gen_random_uuid()::text, '-', '');
    raw := left(raw, 8) || right(raw, 8);
    insert into private.mfa_recovery_codes (user_id, code_hash) values (uid, private.recovery_hash(uid, raw));
    codes := codes || (substr(raw, 1, 4) || '-' || substr(raw, 5, 4) || '-' || substr(raw, 9, 4) || '-' || substr(raw, 13, 4));
  end loop;
  perform private.audit_user_event(uid, 'user.mfa_recovery_codes_created', '{"codes": 10}'::jsonb);
  return codes;
end $$;

create or replace function public.mfa_recovery_codes_left() returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from private.mfa_recovery_codes where user_id = auth.uid() and used_at is null;
$$;

-- Signing in without the phone: a valid code removes the authenticator, ends every other session and is spent.
-- The user then signs in with the password alone until they set up a new authenticator.
-- Returns 'ok', 'invalid' or 'limited' instead of raising, so that a failed try still counts.
create or replace function public.use_mfa_recovery_code(p_code text) returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); v_id uuid; v_left int;
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if public.consume_rate_limit('mfa') > 0 then return 'limited'; end if;
  update private.mfa_recovery_codes set used_at = now()
    where user_id = uid and used_at is null and code_hash = private.recovery_hash(uid, p_code)
      and exists (select 1 from auth.mfa_factors f where f.user_id = uid and f.status = 'verified')
    returning id into v_id;
  if v_id is null then
    perform private.audit_user_event(uid, 'user.mfa_recovery_failed', '{}'::jsonb);
    return 'invalid';
  end if;
  select count(*) into v_left from private.mfa_recovery_codes where user_id = uid and used_at is null;
  delete from auth.mfa_factors where user_id = uid;
  delete from auth.sessions where user_id = uid and id is distinct from nullif(auth.jwt() ->> 'session_id', '')::uuid;
  -- the remaining codes belonged to the removed authenticator
  delete from private.mfa_recovery_codes where user_id = uid;
  perform private.audit_user_event(uid, 'user.mfa_recovery_used', jsonb_build_object('codes_left_before_reset', v_left));
  return 'ok';
end $$;

revoke all on function public.generate_mfa_recovery_codes(), public.mfa_recovery_codes_left(), public.use_mfa_recovery_code(text) from public, anon;
grant execute on function public.generate_mfa_recovery_codes(), public.mfa_recovery_codes_left(), public.use_mfa_recovery_code(text) to authenticated;

-- ================================================================ 2. deletion requests
-- A request starts a 30-day waiting period and can be withdrawn. Nothing is erased by the request itself, and no
-- job runs it: an operator completes a due request with private.complete_deletion_request (docs/KURULUM.md).
-- organization_id has no foreign key on purpose: the row is the proof that remains after the data is gone.
create table public.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('account', 'organization')),
  user_id uuid not null,
  organization_id uuid,
  organization_name text,
  reason text check (char_length(reason) <= 500),
  status text not null default 'pending' check (status in ('pending', 'cancelled', 'completed')),
  requested_at timestamptz not null default now(),
  due_at timestamptz not null default now() + interval '30 days',
  closed_at timestamptz,
  closed_by uuid,
  check ((kind = 'organization') = (organization_id is not null))
);
create unique index deletion_requests_open_account on public.deletion_requests (user_id) where kind = 'account' and status = 'pending';
create unique index deletion_requests_open_org on public.deletion_requests (organization_id) where kind = 'organization' and status = 'pending';
alter table public.deletion_requests enable row level security;
create policy deletion_requests_select on public.deletion_requests for select to authenticated using (
  (kind = 'account' and user_id = (select auth.uid()) and (select public.mfa_satisfied()))
  or (kind = 'organization' and is_org_member(organization_id)));
revoke all on public.deletion_requests from anon, authenticated;
grant select on public.deletion_requests to authenticated;

create or replace function public.request_deletion(p_kind text, p_org uuid default null, p_reason text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_id uuid; v_name text;
begin
  if uid is null or not private.mfa_ok() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_kind = 'organization' then
    if not has_org_role(p_org, array['owner']::org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
    select name into v_name from organizations where id = p_org;
  elsif p_kind = 'account' then
    p_org := null;
    -- an organization must not be left without an owner
    if exists (select 1 from organization_members m where m.user_id = uid and m.role = 'owner'
               and not exists (select 1 from organization_members o where o.organization_id = m.organization_id and o.role = 'owner' and o.user_id <> uid)
               and not exists (select 1 from deletion_requests d where d.organization_id = m.organization_id and d.kind = 'organization' and d.status = 'pending')) then
      raise exception 'last owner' using errcode = '23514';
    end if;
  else
    raise exception 'unknown kind' using errcode = '22023';
  end if;
  insert into deletion_requests (kind, user_id, organization_id, organization_name, reason)
    values (p_kind, uid, p_org, v_name, nullif(left(btrim(coalesce(p_reason, '')), 500), '')) returning id into v_id;
  if p_kind = 'organization' then
    insert into audit_logs (organization_id, actor_id, action, target_table, target_id) values (p_org, uid, 'organization.deletion_requested', 'deletion_requests', v_id::text);
  else
    perform private.audit_user_event(uid, 'user.deletion_requested', jsonb_build_object('request_id', v_id));
  end if;
  return v_id;
end $$;

create or replace function public.cancel_deletion(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare d record; uid uuid := auth.uid();
begin
  if uid is null or not private.mfa_ok() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into d from deletion_requests where id = p_id for update;
  if d.id is null or not ((d.kind = 'organization' and has_org_role(d.organization_id, array['owner']::org_role[])) or (d.kind = 'account' and d.user_id = uid)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if d.status <> 'pending' then raise exception 'request closed' using errcode = '23514'; end if;
  update deletion_requests set status = 'cancelled', closed_at = now(), closed_by = uid where id = d.id;
  if d.kind = 'organization' then
    insert into audit_logs (organization_id, actor_id, action, target_table, target_id) values (d.organization_id, uid, 'organization.deletion_cancelled', 'deletion_requests', d.id::text);
  else
    perform private.audit_user_event(uid, 'user.deletion_cancelled', jsonb_build_object('request_id', d.id));
  end if;
end $$;
revoke all on function public.request_deletion(text, uuid, text), public.cancel_deletion(uuid) from public, anon;
grant execute on function public.request_deletion(text, uuid, text), public.cancel_deletion(uuid) to authenticated;

-- Operator only (SQL editor). Refuses before the waiting period ends.
-- Organization: its files must already be removed through the Storage API; then every record goes with it.
-- Account: memberships and sign-in data are removed and the identity is replaced by a placeholder. The row itself
-- stays because other people's records name it as author ("posted by"), without saying who it was.
create or replace function private.complete_deletion_request(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare d record; n int;
begin
  if auth.uid() is not null then raise exception 'operator only' using errcode = '42501'; end if;
  select * into d from deletion_requests where id = p_id for update;
  if d.id is null then raise exception 'request not found' using errcode = '23503'; end if;
  if d.status <> 'pending' then raise exception 'request closed' using errcode = '23514'; end if;
  if d.due_at > now() then raise exception 'waiting period ends %', d.due_at using errcode = '23514'; end if;
  if d.kind = 'organization' then
    select count(*) into n from storage.objects where name like d.organization_id::text || '/%';
    if n > 0 then raise exception '% stored files must be removed first', n using errcode = '23514'; end if;
    -- invoices hold their customer and supplier (on delete restrict), so they go first
    delete from evidence_records where organization_id = d.organization_id;
    delete from invoices where organization_id = d.organization_id;
    delete from organizations where id = d.organization_id;
  else
    if exists (select 1 from organization_members m where m.user_id = d.user_id and m.role = 'owner'
               and not exists (select 1 from organization_members o where o.organization_id = m.organization_id and o.role = 'owner' and o.user_id <> d.user_id)) then
      raise exception 'last owner' using errcode = '23514';
    end if;
    delete from organization_members where user_id = d.user_id;
    delete from auth.mfa_factors where user_id = d.user_id;
    delete from auth.sessions where user_id = d.user_id;
    delete from auth.identities where user_id = d.user_id;
    update auth.users set email = 'deleted-' || d.user_id || '@deleted.invalid', encrypted_password = null, raw_user_meta_data = '{}'::jsonb,
      phone = null, banned_until = 'infinity' where id = d.user_id;
    update users set full_name = null, updated_at = now() where id = d.user_id;
    update organization_invitations set email = 'deleted-' || id || '@deleted.invalid' where accepted_by = d.user_id;
  end if;
  update deletion_requests set status = 'completed', closed_at = now() where id = d.id;
  return d.kind || ' deleted';
end $$;
revoke all on function private.complete_deletion_request(uuid) from public, anon, authenticated;

-- ================================================================ 3. audit actions and limits
alter policy audit_insert on public.audit_logs with check (
  is_org_member(organization_id)
  and actor_id = (select auth.uid())
  and actor_kind = 'user'
  and action = any (array[
    'account.created', 'account.updated', 'data.exported', 'document.upload_rejected', 'document.uploaded', 'file.downloaded',
    'invoice.created', 'invoices.imported', 'organization.tax_id_updated', 'payment.recorded',
    'reconciliation.proposed', 'risk.reviewed', 'risk.scan', 'scenario.created', 'scenario.deleted',
    'scenario.updated', 'transactions.imported', 'user.password_changed', 'user.mfa_enabled', 'user.mfa_disabled'
  ]::text[])
);

-- One table of limits instead of a list inside the function, so later migrations add a row.
create table private.rate_limit_rules (bucket text primary key, max_hits int not null check (max_hits > 0), window_seconds int not null check (window_seconds > 0));
alter table private.rate_limit_rules enable row level security;
revoke all on private.rate_limit_rules from public, anon, authenticated;
insert into private.rate_limit_rules values ('import', 10, 60), ('documents', 60, 60), ('agents', 20, 60), ('invite', 20, 3600), ('password', 5, 900), ('mfa', 10, 300), ('export', 10, 3600);

create or replace function public.consume_rate_limit(p_bucket text) returns integer
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); lim int; win int; r record; t timestamptz := clock_timestamp();
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select max_hits, window_seconds into lim, win from private.rate_limit_rules where bucket = p_bucket;
  if lim is null then raise exception 'unknown bucket' using errcode = '22023'; end if;
  insert into private.rate_limits as rl (user_id, bucket, window_start, hits) values (uid, p_bucket, t, 1)
  on conflict (user_id, bucket) do update set
    window_start = case when rl.window_start + make_interval(secs => win) <= t then t else rl.window_start end,
    hits = case when rl.window_start + make_interval(secs => win) <= t then 1 else rl.hits + 1 end
  returning window_start, hits into r;
  if r.hits > lim then
    return greatest(1, ceil(extract(epoch from (r.window_start + make_interval(secs => win) - t)))::int);
  end if;
  return 0;
end $$;
