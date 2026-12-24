-- 020: two-factor authentication (TOTP) enforced in the database.
-- A user who has a verified factor must use a session that passed the second step (JWT claim aal = 'aal2').
-- With only a password (aal1) such a user sees and changes nothing: the membership helpers used by every
-- organization policy and by the definer functions return false. Users without a factor are unaffected.

create or replace function private.mfa_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified');
$$;
revoke all on function private.mfa_ok() from public, anon, authenticated;

-- Same check, callable from policies that do not go through the membership helpers.
create or replace function public.mfa_satisfied() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.mfa_ok();
$$;
revoke all on function public.mfa_satisfied() from public, anon;
grant execute on function public.mfa_satisfied() to authenticated;

-- Membership helpers (all organization policies, storage policies and definer functions use these).
create or replace function public.is_org_member(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from organization_members m where m.organization_id = org and m.user_id = auth.uid())
     and private.mfa_ok();
$$;

create or replace function public.has_org_role(org uuid, allowed org_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from organization_members m
                where m.organization_id = org and m.user_id = auth.uid() and m.role = any(allowed))
     and private.mfa_ok();
$$;

create or replace function private.can_manage(org uuid, target_role org_role) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select case when m.role = 'owner' then true
                               when m.role = 'admin' then private.role_rank(target_role) < private.role_rank('admin')
                               else false end
                   from organization_members m where m.organization_id = org and m.user_id = auth.uid()), false)
     and private.mfa_ok();
$$;

-- Policies that do not use the helpers: the user's own row / co-members, and creating an organization.
create policy users_mfa on public.users as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));
create policy organizations_mfa on public.organizations as restrictive for all to authenticated
  using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));

-- Definer functions that do not use the helpers and change membership.
create or replace function public.leave_organization(p_org uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cur org_role;
begin
  if not private.mfa_ok() then raise exception 'second factor required' using errcode = '42501'; end if;
  select role into cur from organization_members where organization_id = p_org and user_id = auth.uid() for update;
  if cur is null then raise exception 'member not found' using errcode = '23503'; end if;
  if cur = 'owner' and (select count(*) from organization_members where organization_id = p_org and role = 'owner') = 1 then
    raise exception 'last owner' using errcode = '23514';
  end if;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (p_org, auth.uid(), 'member.left', 'organization_members', auth.uid()::text, jsonb_build_object('role', cur));
  delete from organization_members where organization_id = p_org and user_id = auth.uid();
end $$;

create or replace function public.accept_invitation(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare i record; uid uuid := auth.uid(); mail text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if not private.mfa_ok() then raise exception 'second factor required' using errcode = '42501'; end if;
  select * into i from organization_invitations where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') for update;
  if i.id is null then raise exception 'invitation not found' using errcode = '23503'; end if;
  if i.accepted_at is not null or i.revoked_at is not null or i.expires_at <= now() then raise exception 'invitation closed' using errcode = '23514'; end if;
  if mail <> i.email then raise exception 'invitation is for another email' using errcode = '42501'; end if;
  insert into users (id, email) values (uid, mail) on conflict (id) do nothing;
  insert into organization_members (organization_id, user_id, role) values (i.organization_id, uid, i.role)
    on conflict (organization_id, user_id) do nothing;
  update organization_invitations set accepted_at = now(), accepted_by = uid where id = i.id;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (i.organization_id, uid, 'member.joined', 'organization_members', uid::text, jsonb_build_object('role', i.role, 'invitation_id', i.id));
  return i.organization_id;
end $$;

-- Audit actions written by the app for MFA changes.
alter policy audit_insert on public.audit_logs with check (
  is_org_member(organization_id)
  and actor_id = (select auth.uid())
  and actor_kind = 'user'
  and action = any (array[
    'account.created', 'account.updated', 'document.upload_rejected', 'document.uploaded', 'file.downloaded',
    'invoice.created', 'invoices.imported', 'organization.tax_id_updated', 'payment.recorded',
    'reconciliation.proposed', 'risk.reviewed', 'risk.scan', 'scenario.created', 'scenario.deleted',
    'scenario.updated', 'transactions.imported', 'user.password_changed', 'user.mfa_enabled', 'user.mfa_disabled'
  ]::text[])
);

-- Rate-limit bucket for code attempts (on top of Supabase Auth's own limits).
create or replace function public.consume_rate_limit(p_bucket text) returns integer
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); lim int; win int; r record; t timestamptz := clock_timestamp();
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select l.n, l.w into lim, win from (values ('import', 10, 60), ('documents', 60, 60), ('agents', 20, 60), ('invite', 20, 3600),
    ('password', 5, 900), ('mfa', 10, 300)) l(b, n, w) where l.b = p_bucket;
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
