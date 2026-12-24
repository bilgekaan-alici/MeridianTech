-- Agent runs and forecast snapshots are written in one transaction together with their evidence.
-- An evidence item is stored only if the row it points at exists in the same organization, and an
-- insight is "verified" only when at least one such item was stored. Both records are immutable.

-- ---------------------------------------------------------------- columns
alter table public.evidence_records add column if not exists forecast_id uuid references public.financial_forecasts(id) on delete cascade;
alter table public.evidence_records drop constraint if exists evidence_records_check;
alter table public.evidence_records drop constraint if exists evidence_records_owner_check;
alter table public.evidence_records add constraint evidence_records_owner_check
  check (num_nonnulls(insight_id, risk_event_id, forecast_id) = 1);
create index if not exists evidence_records_forecast on public.evidence_records (forecast_id);

-- What the forecast was computed from (row counts, latest dates, engine) — provenance, not a model.
alter table public.financial_forecasts add column if not exists inputs jsonb not null default '{}';

-- Who ran the agent and how the narrative was produced (template or LLM).
alter table public.ai_insights add column if not exists created_by uuid references public.users(id);
alter table public.ai_insights add column if not exists narrative_mode text not null default 'template'
  check (narrative_mode in ('template', 'llm'));
alter table public.ai_insights add column if not exists evidence_count int not null default 0;

-- ---------------------------------------------------------------- immutability
drop policy if exists ai_insights_update on public.ai_insights;
drop policy if exists ai_insights_delete on public.ai_insights;
drop policy if exists ai_insights_insert on public.ai_insights;
revoke insert, update, delete on public.ai_insights from authenticated;

drop policy if exists evidence_records_update on public.evidence_records;
revoke update on public.evidence_records from authenticated;

drop policy if exists financial_forecasts_insert on public.financial_forecasts;
drop policy if exists financial_forecasts_update on public.financial_forecasts;
drop policy if exists financial_forecasts_delete on public.financial_forecasts;
revoke insert, update, delete on public.financial_forecasts from authenticated;
drop policy if exists forecast_predictions_insert on public.forecast_predictions;
drop policy if exists forecast_predictions_update on public.forecast_predictions;
drop policy if exists forecast_predictions_delete on public.forecast_predictions;
revoke insert, update, delete on public.forecast_predictions from authenticated;

-- ---------------------------------------------------------------- evidence check
-- Keeps only items whose table is allowed and whose row exists in p_org. At most 50 items.
create or replace function private.verified_evidence(p_org uuid, p_items jsonb)
returns table (source_table text, source_id uuid, label text, detail text)
language plpgsql stable security definer set search_path = '' as $$
declare it jsonb; t text; i uuid; ok boolean; n int := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then return; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    exit when n >= 50;
    t := it->>'table';
    if t is null or t not in ('transactions','invoices','payments','customers','suppliers','financial_accounts') then continue; end if;
    if coalesce(it->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then continue; end if;
    i := (it->>'id')::uuid;
    execute format('select exists (select 1 from public.%I where id = $1 and organization_id = $2)', t) into ok using i, p_org;
    if ok then
      source_table := t; source_id := i;
      label := left(it->>'label', 200); detail := left(it->>'detail', 500);
      n := n + 1;
      return next;
    end if;
  end loop;
end $$;
revoke all on function private.verified_evidence(uuid, jsonb) from public;

-- ---------------------------------------------------------------- agent runs
create or replace function public.record_agent_run(p_org uuid, p_agent text, p_claim text, p_output jsonb, p_evidence jsonb, p_method text)
returns table (insight_id uuid, evidence_count int)
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_n int;
begin
  if not public.has_org_role(p_org, array['owner','admin','finance_manager','analyst']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.ai_agents where key = p_agent) then raise exception 'unknown agent'; end if;
  if octet_length(p_output::text) > 262144 then raise exception 'output too large'; end if;

  insert into public.ai_insights (organization_id, agent_key, claim, output, verified, created_by, narrative_mode)
  values (p_org, p_agent, left(coalesce(p_claim, ''), 2000), p_output, false, auth.uid(),
          case when p_output->>'narrativeMode' = 'llm' then 'llm' else 'template' end)
  returning id into v_id;

  insert into public.evidence_records (organization_id, insight_id, source_table, source_id, label, detail, calculation_method, assumptions, result)
  select distinct on (e.source_table, e.source_id) p_org, v_id, e.source_table, e.source_id, e.label, e.detail,
         left(coalesce(p_method, 'agent'), 200), '{}'::jsonb, jsonb_build_object('agent', p_agent)
    from private.verified_evidence(p_org, p_evidence) e;
  get diagnostics v_n = row_count;

  update public.ai_insights set verified = v_n > 0, evidence_count = v_n where id = v_id;
  insert into public.audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
  values (p_org, auth.uid(), 'user', 'agent.run', 'ai_insights', v_id,
          jsonb_build_object('agent', p_agent, 'evidence', v_n, 'evidence_offered', case when jsonb_typeof(p_evidence) = 'array' then jsonb_array_length(p_evidence) else 0 end));
  insight_id := v_id; evidence_count := v_n;
  return next;
end $$;
revoke all on function public.record_agent_run(uuid, text, text, jsonb, jsonb, text) from public;
grant execute on function public.record_agent_run(uuid, text, text, jsonb, jsonb, text) to authenticated;

-- ---------------------------------------------------------------- forecast snapshots
create or replace function public.save_forecast_snapshot(
  p_org uuid, p_label text, p_as_of date, p_method text, p_horizon_days int, p_currency char(3),
  p_assumptions jsonb, p_opening bigint, p_inputs jsonb, p_weeks jsonb, p_evidence jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_n int;
begin
  if not public.has_org_role(p_org, array['owner','admin','finance_manager']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_weeks) <> 'array' or jsonb_array_length(p_weeks) not between 1 and 60 then raise exception 'invalid weeks'; end if;
  -- One snapshot per organization, day and method: a retry or a double click does not add a second one.
  perform pg_advisory_xact_lock(hashtext(p_org::text || p_as_of::text || p_method));
  if exists (select 1 from public.financial_forecasts where organization_id = p_org and as_of = p_as_of and method = p_method) then
    raise exception 'snapshot exists';
  end if;

  insert into public.financial_forecasts (organization_id, horizon_days, base_currency, assumptions, label, as_of, method, opening_balance_minor, created_by, inputs)
  values (p_org, p_horizon_days, p_currency, coalesce(p_assumptions, '{}'), nullif(left(trim(coalesce(p_label, '')), 80), ''), p_as_of,
          left(p_method, 100), p_opening, auth.uid(), coalesce(p_inputs, '{}'))
  returning id into v_id;

  insert into public.forecast_predictions (organization_id, forecast_id, period_start, predicted_net_minor, predicted_balance_minor, inflow_minor, outflow_minor)
  select p_org, v_id, (w->>'periodStart')::date, (w->>'net')::bigint, (w->>'balance')::bigint, (w->>'inflow')::bigint, (w->>'outflow')::bigint
    from jsonb_array_elements(p_weeks) w;

  insert into public.evidence_records (organization_id, forecast_id, source_table, source_id, label, detail, calculation_method, assumptions, result)
  select distinct on (e.source_table, e.source_id) p_org, v_id, e.source_table, e.source_id, e.label, e.detail,
         left(p_method, 200), coalesce(p_assumptions, '{}'), null
    from private.verified_evidence(p_org, p_evidence) e;
  get diagnostics v_n = row_count;

  insert into public.audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
  values (p_org, auth.uid(), 'user', 'forecast.snapshot', 'financial_forecasts', v_id,
          jsonb_build_object('as_of', p_as_of, 'weeks', jsonb_array_length(p_weeks), 'evidence', v_n, 'method', p_method));
  return v_id;
end $$;
revoke all on function public.save_forecast_snapshot(uuid, text, date, text, int, char, jsonb, bigint, jsonb, jsonb, jsonb) from public;
grant execute on function public.save_forecast_snapshot(uuid, text, date, text, int, char, jsonb, bigint, jsonb, jsonb, jsonb) to authenticated;
