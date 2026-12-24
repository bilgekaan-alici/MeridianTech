-- 019: fixes from the 2026-12-18 security scan.
--  1. users.email always equals the auth account's e-mail. Before, a member could set any address,
--     which then showed on the team page and could block an invitation to the real owner of it.
--  2. Risk findings: identity columns are fixed, reviewed_by must be the reviewer, and every change to a
--     finding is written to the audit trail with old and new values (scan bookkeeping excluded).
--  3. audit_logs: a direct insert may only use an action the application writes.
--  4. Rate-limit bucket for password changes; table privileges that no policy used are removed.

-- 1. users.email --------------------------------------------------------------------------------
create or replace function private.users_email_from_auth() returns trigger
language plpgsql security definer set search_path = '' as $$
declare e text;
begin
  select u.email into e from auth.users u where u.id = new.id;
  if e is not null then
    new.email := e;
  elsif tg_op = 'UPDATE' then
    new.email := old.email;
  else
    raise exception 'no e-mail on the auth account' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.users_email_from_auth() from public, anon, authenticated;

create trigger users_email_from_auth before insert or update of email on public.users
  for each row execute function private.users_email_from_auth();

-- An e-mail change confirmed in Supabase Auth is copied to public.users.
create or replace function private.sync_user_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.users set email = new.email, updated_at = now() where id = new.id;
  return null;
end $$;
revoke all on function private.sync_user_email() from public, anon, authenticated;

create trigger sync_public_user_email after update of email on auth.users
  for each row when (new.email is not null and new.email is distinct from old.email)
  execute function private.sync_user_email();

revoke update, delete on public.users from authenticated;
grant update (full_name, locale, updated_at) on public.users to authenticated;

update public.users p set email = a.email from auth.users a where a.id = p.id and a.email is not null and p.email is distinct from a.email;

-- 2. risk findings ------------------------------------------------------------------------------
revoke update on public.risk_events from authenticated;
grant update (rule_key, title, title_key, title_params, severity, confidence, impact_minor, explanation, mitigation, method,
  scan_id, last_seen_at, resolved_at, status, review_note, reviewed_by, reviewed_at) on public.risk_events to authenticated;

create or replace function private.risk_event_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and new.reviewed_by is distinct from old.reviewed_by and new.reviewed_by is distinct from auth.uid() then
    raise exception 'reviewed_by must be the signed-in user' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function private.risk_event_guard() from public, anon, authenticated;

create trigger risk_events_guard before update on public.risk_events
  for each row execute function private.risk_event_guard();

create or replace function private.audit_risk_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); diff jsonb; a record;
begin
  select coalesce(jsonb_object_agg(k, jsonb_build_object('old', o -> k, 'new', n -> k)), '{}'::jsonb) into diff
    from jsonb_object_keys(n) k
    where k not in ('last_seen_at', 'scan_id') and (o -> k) is distinct from (n -> k);
  if diff = '{}'::jsonb then return null; end if;
  select * into a from private.audit_actor();
  insert into audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
    values (new.organization_id, a.actor, a.kind, 'risk_events.update', 'risk_events', new.id::text,
            jsonb_build_object('changes', diff, 'scan_id', new.scan_id, 'via', 'trigger', 'uid', auth.uid()));
  return null;
end $$;
revoke all on function private.audit_risk_change() from public, anon, authenticated;

create trigger risk_events_audit_upd after update on public.risk_events
  for each row execute function private.audit_risk_change();

-- 3. audit_logs: only the actions the application writes --------------------------------------
alter policy audit_insert on public.audit_logs with check (
  is_org_member(organization_id)
  and actor_id = (select auth.uid())
  and actor_kind = 'user'
  and action = any (array[
    'account.created', 'account.updated', 'document.upload_rejected', 'document.uploaded', 'file.downloaded',
    'invoice.created', 'invoices.imported', 'organization.tax_id_updated', 'payment.recorded',
    'reconciliation.proposed', 'risk.reviewed', 'risk.scan', 'scenario.created', 'scenario.deleted',
    'scenario.updated', 'transactions.imported', 'user.password_changed'
  ]::text[])
);

-- 4. password bucket; unused privileges ---------------------------------------------------------
create or replace function public.consume_rate_limit(p_bucket text) returns integer
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); lim int; win int; r record; t timestamptz := clock_timestamp();
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select l.n, l.w into lim, win from (values ('import', 10, 60), ('documents', 60, 60), ('agents', 20, 60), ('invite', 20, 3600), ('password', 5, 900)) l(b, n, w) where l.b = p_bucket;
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

-- Invitations change only through the definer RPCs; risk scans are never updated.
revoke insert, update, delete on public.organization_invitations from authenticated;
revoke update on public.risk_scans from authenticated;
