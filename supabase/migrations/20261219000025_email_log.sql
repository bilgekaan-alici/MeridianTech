-- 025: e-mails sent by the application. Every message is registered before it is sent and gets its result afterwards,
-- so a message without a result is visible too. Sign-up and password-reset mails are sent by Supabase Auth, not here.

alter table public.customers add column email text
  check (email is null or (char_length(email) between 3 and 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and email = lower(email)));

create table public.email_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('invitation', 'security', 'collection')),
  recipient text not null check (char_length(recipient) between 3 and 254),
  subject text not null check (char_length(subject) between 1 and 200),
  body text check (char_length(body) <= 10000), -- collection mails only: the text a person approved
  customer_id uuid references public.customers(id) on delete set null,
  status text not null default 'sending' check (status in ('sending', 'accepted', 'failed')),
  error_code text check (char_length(error_code) <= 100),
  provider_message_id text check (char_length(provider_message_id) <= 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index email_messages_org_time_idx on public.email_messages (organization_id, created_at desc);
create index email_messages_customer_idx on public.email_messages (customer_id);
alter table public.email_messages enable row level security;
-- Notices about one person's account are visible to that person only.
create policy email_messages_select on public.email_messages for select to authenticated
  using (public.is_org_member(organization_id) and (kind <> 'security' or created_by = (select auth.uid())));
revoke all on public.email_messages from anon;
revoke insert, update, delete, truncate on public.email_messages from authenticated;
grant select on public.email_messages to authenticated;

insert into private.rate_limit_rules values ('email', 30, 3600);

create or replace function public.begin_email(p_org uuid, p_kind text, p_recipient text, p_subject text, p_body text default null, p_customer uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_to text := lower(btrim(p_recipient));
begin
  if p_kind = 'collection' then
    if not public.has_org_role(p_org, array['owner','admin','finance_manager']::public.org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
    if p_customer is null or not exists (select 1 from public.customers c where c.id = p_customer and c.organization_id = p_org) then raise exception 'customer not found'; end if;
    if coalesce(btrim(p_body), '') = '' then raise exception 'empty body'; end if;
  elsif p_kind = 'invitation' then
    if not public.has_org_role(p_org, array['owner','admin']::public.org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
    if not exists (select 1 from public.organization_invitations i where i.organization_id = p_org and i.email = v_to and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()) then
      raise exception 'no open invitation';
    end if;
  elsif p_kind = 'security' then
    if not public.is_org_member(p_org) or v_to is distinct from (select lower(u.email) from auth.users u where u.id = auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  else
    raise exception 'invalid kind';
  end if;
  if p_kind <> 'security' and public.consume_rate_limit('email') > 0 then raise exception 'rate limited'; end if;
  -- A double click or a retry must not send the same text to a customer twice.
  perform pg_advisory_xact_lock(hashtext('email:' || p_org::text));
  if p_kind = 'collection' and exists (
    select 1 from public.email_messages m where m.organization_id = p_org and m.customer_id = p_customer and m.recipient = v_to and m.subject = p_subject and m.body = p_body
       and m.status <> 'failed' and m.created_at > now() - interval '1 day') then
    raise exception 'duplicate email';
  end if;
  insert into public.email_messages (organization_id, kind, recipient, subject, body, customer_id, created_by)
  values (p_org, p_kind, v_to, p_subject, case when p_kind = 'collection' then p_body end, case when p_kind = 'collection' then p_customer end, auth.uid())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.begin_email(uuid, text, text, text, text, uuid) from public, anon;
grant execute on function public.begin_email(uuid, text, text, text, text, uuid) to authenticated;

create or replace function public.finish_email(p_id uuid, p_ok boolean, p_message_id text default null, p_error text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  update public.email_messages set status = case when p_ok then 'accepted' else 'failed' end, provider_message_id = left(p_message_id, 300), error_code = left(p_error, 100), finished_at = now()
   where id = p_id and created_by = auth.uid() and status = 'sending' returning * into m;
  if not found then return false; end if;
  insert into public.audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
  values (m.organization_id, auth.uid(), 'user', case when p_ok then 'email.sent' else 'email.failed' end, 'email_messages', m.id::text,
          jsonb_build_object('kind', m.kind) || case when m.customer_id is null then '{}'::jsonb else jsonb_build_object('customer', m.customer_id) end);
  return true;
end $$;
revoke all on function public.finish_email(uuid, boolean, text, text) from public, anon;
grant execute on function public.finish_email(uuid, boolean, text, text) to authenticated;
