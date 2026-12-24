-- 029: history and retries for background jobs, a small health answer for monitors, and the "results opened" mark
-- of a week. Adds only; no existing row, amount or rule changes.

-- ------------------------------------------------------------------ background jobs
create table private.job_runs (
  id bigint generated always as identity primary key,
  job text not null check (job in ('exchange-rates', 'cleanup')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null check (status in ('ok', 'failed')),
  attempt int not null check (attempt between 1 and 10),
  result int,
  error text check (char_length(error) <= 300)
);
create index job_runs_job_idx on private.job_runs (job, started_at desc);
revoke all on private.job_runs from public, anon, authenticated;

create function private.job_attempts() returns int language sql immutable set search_path = '' as $$ select 3 $$;
revoke all on function private.job_attempts() from public, anon, authenticated;

-- One run of a job. Safe to call again: a day's finished job is not repeated, two calls never run at the same time,
-- and after three failed attempts the day is given up (the next day starts again, and system_health shows the failure).
create function private.run_job(p_job text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_day timestamptz := date_trunc('day', now() at time zone 'Europe/Istanbul') at time zone 'Europe/Istanbul';
  v_start timestamptz := clock_timestamp(); v_tries int; v_n int; v_error text; v_today date := (now() at time zone 'Europe/Istanbul')::date;
begin
  if p_job not in ('exchange-rates', 'cleanup') then raise exception 'unknown job' using errcode = '22023'; end if;
  if not pg_try_advisory_xact_lock(hashtext('job:' || p_job)) then return 'running'; end if;
  select count(*) into v_tries from private.job_runs where job = p_job and started_at >= v_day;
  if p_job = 'exchange-rates' then
    -- Done only when today's bulletin is stored: at the first call it may not be published yet.
    if exists (select 1 from public.exchange_rates where rate_date = v_today and not is_simulated) then return 'done'; end if;
  elsif exists (select 1 from private.job_runs where job = p_job and status = 'ok' and started_at >= v_day) then return 'done'; end if;
  if v_tries >= private.job_attempts() then return 'gave_up'; end if;
  begin
    if p_job = 'exchange-rates' then
      v_n := private.fetch_tcmb_rates(v_today - 5, v_today); -- the last days again: fills a gap from an earlier failure
      if v_n = 0 then v_error := 'no rates received'; end if;
    else
      delete from private.job_runs where started_at < now() - interval '180 days';
      get diagnostics v_n = row_count;
    end if;
  exception when others then v_error := left(sqlstate || ' ' || sqlerrm, 300);
  end;
  insert into private.job_runs (job, started_at, finished_at, status, attempt, result, error)
    values (p_job, v_start, clock_timestamp(), case when v_error is null then 'ok' else 'failed' end, v_tries + 1, v_n, v_error);
  return case when v_error is null then 'ok' else 'failed' end;
end $$;
revoke all on function private.run_job(text) from public, anon, authenticated;

-- 16:00, 17:00 and 19:00 in Istanbul (UTC+3 all year). The name stays, so the old schedule is replaced.
select cron.schedule('tcmb-fx-daily', '0 13,14,16 * * 1-5', $$select private.run_job('exchange-rates')$$);
select cron.schedule('daily-cleanup', '30 1 * * *', $$select private.run_job('cleanup')$$);

-- For uptime monitors and the health address. Anyone may call it: states only, no names, counts, dates or error texts.
create function public.system_health() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    -- A weekend and a public holiday have no bulletin; more than 12 days without one is a fault.
    'rates', case when not exists (select 1 from public.exchange_rates where not is_simulated) then 'waiting'
                  when (select max(rate_date) from public.exchange_rates where not is_simulated) < current_date - 12 then 'down' else 'ok' end,
    'jobs', case when not exists (select 1 from private.job_runs) then 'waiting'
                 when exists (select 1 from (select distinct on (job) job, status from private.job_runs order by job, started_at desc) l where l.status = 'failed')
                   or (select max(started_at) from private.job_runs) < now() - interval '4 days' then 'down' else 'ok' end)
$$;
revoke all on function public.system_health() from public;
grant execute on function public.system_health() to anon, authenticated;

-- ------------------------------------------------------------------ opened results
-- The pilot counts the weeks in which a company used its results. One row per company and day: no person, no page content.
create table public.activity_days (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('results_opened')),
  unique (organization_id, day, kind)
);
alter table public.activity_days enable row level security;
create policy activity_days_select on public.activity_days for select to authenticated using (public.is_org_member(organization_id));
revoke all on public.activity_days from anon;
revoke insert, update, delete, truncate on public.activity_days from authenticated;
grant select on public.activity_days to authenticated;

create function public.mark_results_opened(p_org uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_member(p_org) then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.activity_days (organization_id, day, kind) values (p_org, (now() at time zone 'Europe/Istanbul')::date, 'results_opened')
    on conflict (organization_id, day, kind) do nothing;
end $$;
revoke all on function public.mark_results_opened(uuid) from public, anon;
grant execute on function public.mark_results_opened(uuid) to authenticated;
