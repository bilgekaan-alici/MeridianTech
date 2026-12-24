-- 026: subscription state from the payment provider, and the plan limits for seats, transactions, documents and scenarios.
-- Only the webhook (service_role) can change a subscription. No card or bank data is stored here.

alter table public.subscriptions
  add column provider_customer text check (char_length(provider_customer) <= 100),
  add column provider_status text check (char_length(provider_status) <= 40),
  add column cancel_at timestamptz,
  add column synced_at timestamptz;

create table public.billing_events (
  id text primary key check (char_length(id) between 3 and 255), -- the provider's event id: the same event is handled once
  organization_id uuid not null references public.organizations(id) on delete cascade,
  type text not null check (char_length(type) <= 100),
  outcome text not null check (outcome in ('applied', 'stale', 'other_subscription')),
  plan text,
  status text,
  created_at timestamptz not null default now()
);
create index billing_events_org_time_idx on public.billing_events (organization_id, created_at desc);
alter table public.billing_events enable row level security;
create policy billing_events_select on public.billing_events for select to authenticated
  using (public.has_org_role(organization_id, array['owner','admin']::public.org_role[]));
revoke all on public.billing_events from anon;
revoke insert, update, delete, truncate on public.billing_events from authenticated;
grant select on public.billing_events to authenticated;

insert into private.rate_limit_rules values ('billing', 10, 3600);

-- p_fetched_at is when the state was read from the provider: an older reading never replaces a newer one,
-- whatever order the events arrive in.
create or replace function public.apply_subscription(
  p_event_id text, p_event_type text, p_org uuid, p_customer text, p_subscription text, p_provider_status text,
  p_plan text, p_period_end timestamptz, p_cancel_at timestamptz, p_fetched_at timestamptz
) returns text
language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; v_status text; v_outcome text;
begin
  v_status := case p_provider_status when 'trialing' then 'trialing' when 'active' then 'active' when 'past_due' then 'past_due'
    when 'canceled' then 'canceled' when 'unpaid' then 'canceled' when 'paused' then 'canceled' when 'incomplete_expired' then 'canceled' end;
  if v_status is null then raise exception 'unsupported subscription status'; end if;
  if p_plan is null or p_plan not in ('starter', 'growth', 'business') then raise exception 'unsupported plan'; end if;

  select * into s from public.subscriptions where organization_id = p_org for update;
  if not found then return 'unknown_organization'; end if;
  if exists (select 1 from public.billing_events where id = p_event_id) then return 'duplicate'; end if;

  if s.provider_ref is not null and s.provider_ref <> p_subscription and coalesce(s.provider_status, '') not in ('canceled', 'incomplete_expired') then
    v_outcome := 'other_subscription'; -- the running subscription stays; the second one needs a person
  elsif s.synced_at is not null and p_fetched_at < s.synced_at then
    v_outcome := 'stale';
  else
    v_outcome := 'applied';
    update public.subscriptions set plan = p_plan, status = v_status, provider = 'stripe', provider_ref = p_subscription, provider_customer = p_customer,
           provider_status = p_provider_status, current_period_end = p_period_end, cancel_at = p_cancel_at, synced_at = p_fetched_at, updated_at = now()
     where organization_id = p_org;
  end if;
  insert into public.billing_events (id, organization_id, type, outcome, plan, status) values (p_event_id, p_org, p_event_type, v_outcome, p_plan, p_provider_status);
  if v_outcome = 'other_subscription' or (v_outcome = 'applied' and (s.plan, s.status, s.cancel_at) is distinct from (p_plan, v_status, p_cancel_at)) then
    insert into public.audit_logs (organization_id, actor_kind, action, target_table, target_id, metadata)
    values (p_org, 'system', case when v_outcome = 'applied' then 'subscription.changed' else 'subscription.second_found' end, 'subscriptions', p_org::text,
            jsonb_build_object('plan', p_plan, 'status', v_status, 'previous_plan', s.plan, 'previous_status', s.status, 'cancel_at', p_cancel_at));
  end if;
  return v_outcome;
end $$;
revoke all on function public.apply_subscription(text, text, uuid, text, text, text, text, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_subscription(text, text, uuid, text, text, text, text, timestamptz, timestamptz, timestamptz) to service_role;

-- Plan limits ---------------------------------------------------------------------------------------
alter table private.plan_limits add column scenarios int;
update private.plan_limits set scenarios = case plan when 'starter' then 5 when 'growth' then 50 when 'business' then 500 end;

-- Monthly counters. Counting rows instead would let deleted or back-dated rows free up room.
create table private.usage_counters (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  metric text not null check (metric in ('transactions', 'documents')),
  month date not null,
  used int not null default 0,
  primary key (organization_id, metric, month)
);
alter table private.usage_counters enable row level security;
revoke all on private.usage_counters from public, anon, authenticated;
insert into private.usage_counters select organization_id, 'transactions', date_trunc('month', now())::date, count(*) from public.transactions where created_at >= date_trunc('month', now()) group by 1;
insert into private.usage_counters select organization_id, 'documents', date_trunc('month', now())::date, count(*) from public.document_extractions where created_at >= date_trunc('month', now()) group by 1;

-- After the statement, so rows skipped as duplicates are not counted. Over the limit, the whole statement is undone.
create or replace function private.count_usage() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record; v_limit int; v_used int;
begin
  for r in select organization_id org, count(*)::int n from added group by 1 order by 1 loop
    insert into private.usage_counters as c values (r.org, tg_argv[0], date_trunc('month', now())::date, r.n)
      on conflict (organization_id, metric, month) do update set used = c.used + excluded.used returning used into v_used;
    select case tg_argv[0] when 'transactions' then l.transactions_per_month else l.documents_per_month end into v_limit
      from private.plan_limits l where l.plan = private.effective_plan(r.org);
    if v_used > v_limit then raise exception 'plan limit: %', tg_argv[0] using errcode = 'P0001'; end if;
  end loop;
  return null;
end $$;
revoke all on function private.count_usage() from public;
create trigger count_usage after insert on public.transactions referencing new table as added for each statement execute function private.count_usage('transactions');
create trigger count_usage after insert on public.document_extractions referencing new table as added for each statement execute function private.count_usage('documents');

-- Members and open invitations share the seats. People who already have access keep it after a downgrade.
create or replace function private.check_seats() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_limit int; v_used int;
begin
  select l.seats into v_limit from private.plan_limits l where l.plan = private.effective_plan(new.organization_id);
  if v_limit is null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('seats:' || new.organization_id::text));
  select count(*) into v_used from public.organization_members m where m.organization_id = new.organization_id;
  if tg_table_name = 'organization_invitations' then
    v_used := v_used + (select count(*) from public.organization_invitations i where i.organization_id = new.organization_id and i.accepted_at is null and i.revoked_at is null and i.expires_at > now());
  end if;
  if v_used >= v_limit then raise exception 'plan limit: seats' using errcode = 'P0001'; end if;
  return new;
end $$;
revoke all on function private.check_seats() from public;
create trigger check_seats before insert on public.organization_members for each row execute function private.check_seats();
create trigger check_seats before insert on public.organization_invitations for each row execute function private.check_seats();

create or replace function private.check_scenarios() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_limit int;
begin
  select l.scenarios into v_limit from private.plan_limits l where l.plan = private.effective_plan(new.organization_id);
  if v_limit is null then return new; end if;
  perform pg_advisory_xact_lock(hashtext('scenarios:' || new.organization_id::text));
  if (select count(*) from public.financial_scenarios s where s.organization_id = new.organization_id) >= v_limit then raise exception 'plan limit: scenarios' using errcode = 'P0001'; end if;
  return new;
end $$;
revoke all on function private.check_scenarios() from public;
create trigger check_scenarios before insert on public.financial_scenarios for each row execute function private.check_scenarios();

-- What the billing screen shows. limit null = unlimited.
create or replace function public.plan_usage(p_org uuid) returns table (metric text, used int, max_allowed int)
language plpgsql stable security definer set search_path = '' as $$
declare l private.plan_limits; m date := date_trunc('month', now())::date;
begin
  if not public.is_org_member(p_org) then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into l from private.plan_limits x where x.plan = private.effective_plan(p_org);
  return query values
    ('seats', (select count(*)::int from public.organization_members o where o.organization_id = p_org)
            + (select count(*)::int from public.organization_invitations i where i.organization_id = p_org and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()), l.seats),
    ('transactions', coalesce((select c.used from private.usage_counters c where c.organization_id = p_org and c.metric = 'transactions' and c.month = m), 0), l.transactions_per_month),
    ('documents', coalesce((select c.used from private.usage_counters c where c.organization_id = p_org and c.metric = 'documents' and c.month = m), 0), l.documents_per_month),
    ('agent_runs', (select count(*)::int from public.ai_usage u where u.organization_id = p_org and u.created_at >= date_trunc('month', now())), l.agent_runs_per_month),
    ('scenarios', (select count(*)::int from public.financial_scenarios s where s.organization_id = p_org), l.scenarios);
end $$;
revoke all on function public.plan_usage(uuid) from public, anon;
grant execute on function public.plan_usage(uuid) to authenticated;
