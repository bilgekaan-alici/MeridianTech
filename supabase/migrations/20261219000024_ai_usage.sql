-- 024: language-model calls. Off until an owner or admin turns them on for the organization, counted against the
-- plan's monthly limit before the call is made, and recorded with model, tokens and estimated cost.

insert into public.ai_agents (key, name, responsibility, allowed_tools) values
  ('cfo', 'CFO Agent', 'Overall financial position, priorities and decisions to prepare', array['get_kpis','get_forecast','get_receivables_aging','run_risk_engine','run_scenario'])
on conflict (key) do nothing;

-- Limits per plan. web/src/lib/plans.ts shows the same numbers; test/db/ai.test.ts fails when they differ. null = unlimited.
create table private.plan_limits (
  plan text primary key, seats int, transactions_per_month int, agent_runs_per_month int, documents_per_month int
);
alter table private.plan_limits enable row level security;
revoke all on private.plan_limits from public, anon, authenticated;
insert into private.plan_limits values
  ('starter', 3, 2000, 100, 100), ('growth', 10, 20000, 1000, 1000), ('business', 50, 200000, 10000, 10000), ('enterprise', null, null, null, null);

-- A canceled subscription falls back to the starter limits.
create or replace function private.effective_plan(p_org uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select case when s.status = 'canceled' then 'starter' else s.plan end from public.subscriptions s where s.organization_id = p_org), 'starter')
$$;
revoke all on function private.effective_plan(uuid) from public;

-- Permission to send figures and names to the language-model provider.
alter table public.organizations add column ai_enabled boolean not null default false;

create or replace function private.audit_ai_setting() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
  values (new.id, auth.uid(), 'user', 'organization.ai_processing', 'organizations', new.id::text, jsonb_build_object('enabled', new.ai_enabled));
  return new;
end $$;
revoke all on function private.audit_ai_setting() from public;
create trigger audit_ai_setting after update of ai_enabled on public.organizations
  for each row when (old.ai_enabled is distinct from new.ai_enabled) execute function private.audit_ai_setting();

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid,
  agent_key text not null references public.ai_agents(key),
  provider text not null check (length(provider) <= 40),
  model text not null check (length(model) <= 100),
  status text not null default 'started' check (status in ('started', 'ok', 'rejected', 'failed')),
  input_tokens int not null default 0 check (input_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  cached_tokens int not null default 0 check (cached_tokens >= 0),
  cost_microusd bigint check (cost_microusd >= 0),
  duration_ms int check (duration_ms >= 0),
  created_at timestamptz not null default now()
);
create index ai_usage_org_time_idx on public.ai_usage (organization_id, created_at desc);
create index ai_usage_agent_idx on public.ai_usage (agent_key);
alter table public.ai_usage enable row level security;
create policy ai_usage_select on public.ai_usage for select to authenticated using (public.is_org_member(organization_id));
revoke all on public.ai_usage from anon;
revoke insert, update, delete, truncate on public.ai_usage from authenticated;
grant select on public.ai_usage to authenticated;

insert into private.rate_limit_rules values ('ai', 10, 60);

-- Reserves one call: 'ok' with an id, or the reason it may not be made. A call that fails still counts.
create or replace function public.begin_ai_call(p_org uuid, p_agent text, p_provider text, p_model text)
returns table (call_id uuid, state text)
language plpgsql security definer set search_path = '' as $$
declare v_limit int;
begin
  if not public.has_org_role(p_org, array['owner','admin','finance_manager','analyst']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  call_id := null;
  if not exists (select 1 from public.organizations o where o.id = p_org and o.ai_enabled) then state := 'disabled'; return next; return; end if;
  if public.consume_rate_limit('ai') > 0 then state := 'rate_limited'; return next; return; end if;
  perform pg_advisory_xact_lock(hashtext('ai_usage:' || p_org::text));
  select l.agent_runs_per_month into v_limit from private.plan_limits l where l.plan = private.effective_plan(p_org);
  if v_limit is not null and (select count(*) from public.ai_usage u where u.organization_id = p_org and u.created_at >= date_trunc('month', now())) >= v_limit then
    state := 'limit'; return next; return;
  end if;
  insert into public.ai_usage (organization_id, user_id, agent_key, provider, model) values (p_org, auth.uid(), p_agent, p_provider, p_model) returning id into call_id;
  state := 'ok';
  return next;
end $$;
revoke all on function public.begin_ai_call(uuid, text, text, text) from public, anon;
grant execute on function public.begin_ai_call(uuid, text, text, text) to authenticated;

-- Result of a reserved call: once, by the user who started it.
create or replace function public.finish_ai_call(p_id uuid, p_status text, p_model text, p_input int, p_output int, p_cached int, p_cost bigint, p_ms int)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('ok', 'rejected', 'failed') then raise exception 'invalid status'; end if;
  update public.ai_usage set status = p_status, model = coalesce(nullif(p_model, ''), model), input_tokens = greatest(coalesce(p_input, 0), 0), output_tokens = greatest(coalesce(p_output, 0), 0),
         cached_tokens = greatest(coalesce(p_cached, 0), 0), cost_microusd = p_cost, duration_ms = p_ms
   where id = p_id and user_id = auth.uid() and status = 'started' and public.is_org_member(organization_id);
  return found;
end $$;
revoke all on function public.finish_ai_call(uuid, text, text, int, int, int, bigint, int) from public, anon;
grant execute on function public.finish_ai_call(uuid, text, text, int, int, int, bigint, int) to authenticated;
