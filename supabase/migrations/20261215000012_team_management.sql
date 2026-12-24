-- MeridianTech — Team management.
-- Members, roles and invitations change only through functions that enforce the role
-- hierarchy: owners manage everyone, admins manage finance managers, analysts and viewers.
-- Before this, any admin could make anyone (including themselves) an owner or remove an owner.

-- ======================================================================== 4. team management
-- Co-members can see each other's email and name (needed for the team page); nothing else.
drop policy if exists users_comember_select on public.users;
create policy users_comember_select on public.users for select using (
  exists (select 1 from organization_members a join organization_members b on a.organization_id = b.organization_id
          where a.user_id = auth.uid() and b.user_id = users.id));

drop policy if exists members_manage on public.organization_members;
revoke insert, update, delete on public.organization_members from authenticated;

create or replace function private.role_rank(r org_role) returns int
language sql immutable set search_path = public as $$
  select case r when 'owner' then 5 when 'admin' then 4 when 'finance_manager' then 3 when 'analyst' then 2 else 1 end;
$$;
revoke all on function private.role_rank(org_role) from public, anon, authenticated;

-- Owners manage everyone; admins manage finance managers, analysts and viewers.
create or replace function private.can_manage(org uuid, target_role org_role) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select case when m.role = 'owner' then true
                               when m.role = 'admin' then private.role_rank(target_role) < private.role_rank('admin')
                               else false end
                   from organization_members m where m.organization_id = org and m.user_id = auth.uid()), false);
$$;
revoke all on function private.can_manage(uuid, org_role) from public, anon, authenticated;

create table if not exists public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null check (char_length(email) between 3 and 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and email = lower(email)),
  role org_role not null check (role <> 'owner'),
  token_hash char(64) not null unique,
  invited_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references public.users(id),
  revoked_at timestamptz,
  revoked_by uuid references public.users(id)
);
create unique index if not exists organization_invitations_open_uq on public.organization_invitations (organization_id, email)
  where accepted_at is null and revoked_at is null;
alter table public.organization_invitations enable row level security;
create policy invitations_select on public.organization_invitations for select
  using (has_org_role(organization_id, array['owner','admin']::org_role[]));
grant select on public.organization_invitations to authenticated;

-- Returns the one-time token; only its SHA-256 is stored.
create or replace function public.create_invitation(p_org uuid, p_email text, p_role org_role)
returns text language plpgsql security definer set search_path = public as $$
declare e text := lower(btrim(coalesce(p_email, ''))); tok text; inv_id uuid;
begin
  if p_role = 'owner' then raise exception 'owner role cannot be invited' using errcode = '22023'; end if;
  if not private.can_manage(p_org, p_role) then raise exception 'forbidden' using errcode = '42501'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(e) > 254 then raise exception 'invalid email' using errcode = '22023'; end if;
  if exists (select 1 from organization_members m join users u on u.id = m.user_id where m.organization_id = p_org and lower(u.email) = e) then
    raise exception 'already a member' using errcode = '23505';
  end if;
  if (select count(*) from organization_invitations where organization_id = p_org and accepted_at is null and revoked_at is null and expires_at > now()) >= 50 then
    raise exception 'too many open invitations' using errcode = '54000';
  end if;
  -- a newer invitation to the same address replaces the open one
  update organization_invitations set revoked_at = now(), revoked_by = auth.uid()
    where organization_id = p_org and email = e and accepted_at is null and revoked_at is null;
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into organization_invitations (organization_id, email, role, token_hash, invited_by)
    values (p_org, e, p_role, encode(sha256(convert_to(tok, 'UTF8')), 'hex'), auth.uid()) returning id into inv_id;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (p_org, auth.uid(), 'member.invited', 'organization_invitations', inv_id::text, jsonb_build_object('email', e, 'role', p_role));
  return tok;
end $$;

create or replace function public.revoke_invitation(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare i record;
begin
  select * into i from organization_invitations where id = p_id for update;
  if i.id is null then raise exception 'invitation not found' using errcode = '23503'; end if;
  if not private.can_manage(i.organization_id, i.role) then raise exception 'forbidden' using errcode = '42501'; end if;
  if i.accepted_at is not null or i.revoked_at is not null then raise exception 'invitation closed' using errcode = '23514'; end if;
  update organization_invitations set revoked_at = now(), revoked_by = auth.uid() where id = i.id;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (i.organization_id, auth.uid(), 'member.invitation_revoked', 'organization_invitations', i.id::text, jsonb_build_object('email', i.email, 'role', i.role));
end $$;

-- What the invitee sees before accepting. Needs the token, so it reveals nothing to others.
create or replace function public.invitation_preview(p_token text)
returns table (organization_name text, role org_role, email text, expires_at timestamptz, state text, email_matches boolean)
language sql stable security definer set search_path = public as $$
  select o.name, i.role, i.email, i.expires_at,
         case when i.accepted_at is not null then 'accepted' when i.revoked_at is not null then 'revoked'
              when i.expires_at <= now() then 'expired' else 'open' end,
         lower(coalesce(auth.jwt() ->> 'email', '')) = i.email
  from organization_invitations i join organizations o on o.id = i.organization_id
  where auth.uid() is not null and i.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
$$;

create or replace function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare i record; uid uuid := auth.uid(); mail text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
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

create or replace function public.change_member_role(p_org uuid, p_user uuid, p_role org_role)
returns void language plpgsql security definer set search_path = public as $$
declare cur org_role;
begin
  if p_user = auth.uid() then raise exception 'cannot change own role' using errcode = '42501'; end if;
  select role into cur from organization_members where organization_id = p_org and user_id = p_user for update;
  if cur is null then raise exception 'member not found' using errcode = '23503'; end if;
  if not (private.can_manage(p_org, cur) and private.can_manage(p_org, p_role)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if cur = p_role then return; end if;
  update organization_members set role = p_role where organization_id = p_org and user_id = p_user;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (p_org, auth.uid(), 'member.role_changed', 'organization_members', p_user::text, jsonb_build_object('from', cur, 'to', p_role));
end $$;

create or replace function public.remove_member(p_org uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare cur org_role;
begin
  if p_user = auth.uid() then raise exception 'use leave_organization' using errcode = '42501'; end if;
  select role into cur from organization_members where organization_id = p_org and user_id = p_user for update;
  if cur is null then raise exception 'member not found' using errcode = '23503'; end if;
  if not private.can_manage(p_org, cur) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from organization_members where organization_id = p_org and user_id = p_user;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (p_org, auth.uid(), 'member.removed', 'organization_members', p_user::text, jsonb_build_object('role', cur));
end $$;

create or replace function public.leave_organization(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare cur org_role;
begin
  select role into cur from organization_members where organization_id = p_org and user_id = auth.uid() for update;
  if cur is null then raise exception 'member not found' using errcode = '23503'; end if;
  if cur = 'owner' and (select count(*) from organization_members where organization_id = p_org and role = 'owner') = 1 then
    raise exception 'last owner' using errcode = '23514';
  end if;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (p_org, auth.uid(), 'member.left', 'organization_members', auth.uid()::text, jsonb_build_object('role', cur));
  delete from organization_members where organization_id = p_org and user_id = auth.uid();
end $$;

revoke all on function public.create_invitation(uuid, text, org_role), public.revoke_invitation(uuid), public.invitation_preview(text),
                       public.accept_invitation(text), public.change_member_role(uuid, uuid, org_role), public.remove_member(uuid, uuid),
                       public.leave_organization(uuid) from public, anon;
grant execute on function public.create_invitation(uuid, text, org_role), public.revoke_invitation(uuid), public.invitation_preview(text),
                          public.accept_invitation(text), public.change_member_role(uuid, uuid, org_role), public.remove_member(uuid, uuid),
                          public.leave_organization(uuid) to authenticated;

