-- MeridianTech — Phase 2: persistence of scenarios, risk scans, evidence,
-- forecast snapshots and imported files; payment integrity in the database.
-- Additive only: no existing column or row is dropped or rewritten.

-- ---------------------------------------------------------------- scenarios
alter table public.financial_scenarios
  add column if not exists updated_at timestamptz not null default now(),
  add constraint financial_scenarios_name_len check (char_length(name) between 1 and 80),
  add constraint financial_scenarios_assumptions_obj check (jsonb_typeof(assumptions) = 'object');
create unique index if not exists financial_scenarios_org_name_uq on public.financial_scenarios (organization_id, lower(name));

-- ---------------------------------------------------------------- risk scans
create table if not exists public.risk_scans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  as_of date not null,
  engine_version text not null,
  risk_count int not null check (risk_count >= 0),
  score int not null check (score between 0 and 100),
  created_by uuid references public.users(id),
  created_at timestamptz not null default now()
);
create index if not exists risk_scans_org_created on public.risk_scans (organization_id, created_at desc);

alter table public.risk_events
  add column if not exists fingerprint text,
  add column if not exists scan_id uuid references public.risk_scans(id) on delete set null,
  add column if not exists title_key text,
  add column if not exists title_params jsonb not null default '{}',
  add column if not exists method text,
  add column if not exists last_seen_at timestamptz not null default now(),
  add column if not exists resolved_at timestamptz,
  add column if not exists reviewed_by uuid references public.users(id),
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_note text check (char_length(review_note) <= 500);
-- one row per (organization, fingerprint): re-running a scan updates instead of duplicating
create unique index if not exists risk_events_org_fingerprint_uq on public.risk_events (organization_id, fingerprint);
create index if not exists risk_events_org_status on public.risk_events (organization_id, status, last_seen_at desc);

-- ---------------------------------------------------------------- evidence
alter table public.evidence_records add column if not exists label text, add column if not exists detail text;
-- a source record is linked to a given risk event at most once (NULL risk_event_id rows never conflict)
create unique index if not exists evidence_records_risk_source_uq on public.evidence_records (risk_event_id, source_table, source_id);
create index if not exists evidence_records_org on public.evidence_records (organization_id, created_at desc);
create index if not exists evidence_records_insight on public.evidence_records (insight_id);

-- ---------------------------------------------------------------- forecasts
alter table public.financial_forecasts
  add column if not exists label text check (char_length(label) <= 80),
  add column if not exists as_of date,
  add column if not exists method text,
  add column if not exists opening_balance_minor bigint,
  add column if not exists created_by uuid references public.users(id);
create index if not exists financial_forecasts_org_created on public.financial_forecasts (organization_id, created_at desc);
alter table public.forecast_predictions
  add column if not exists inflow_minor bigint, add column if not exists outflow_minor bigint;

-- ---------------------------------------------------------------- imported files
alter table public.imported_files add column if not exists kind text check (kind in ('transactions','receivable','payable','pdf','ubl'));
create index if not exists transactions_imported_file on public.transactions (imported_file_id);

-- ---------------------------------------------------------------- RLS for new table
alter table public.risk_scans enable row level security;
create policy risk_scans_select on public.risk_scans for select using (is_org_member(organization_id));
create policy risk_scans_insert on public.risk_scans for insert
  with check (has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]) and created_by = auth.uid());
grant select, insert on public.risk_scans to authenticated;

-- ---------------------------------------------------------------- payment integrity
-- Enforced in the database so concurrent requests cannot over-allocate:
--  * payment org = invoice org, currency = invoice currency, not void
--  * sum(payments) <= invoice total (invoice row locked while checking)
--  * if linked to a bank transaction: same org, same currency, matching direction,
--    and sum of allocations of that transaction <= its amount
create schema if not exists private;
create or replace function private.check_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv record; tx record; paid bigint; alloc bigint;
begin
  select id, organization_id, total_minor, currency, kind, status into inv from invoices where id = new.invoice_id for update;
  if inv.id is null then raise exception 'invoice not found' using errcode = '23503'; end if;
  if inv.organization_id <> new.organization_id then raise exception 'organization mismatch' using errcode = '42501'; end if;
  if inv.status = 'void' then raise exception 'invoice is void' using errcode = '23514'; end if;
  if inv.currency <> new.currency then raise exception 'payment currency must equal invoice currency' using errcode = '23514'; end if;
  select coalesce(sum(amount_minor), 0) into paid from payments where invoice_id = new.invoice_id and id <> new.id;
  if paid + new.amount_minor > inv.total_minor then raise exception 'payments exceed invoice total' using errcode = '23514'; end if;
  if new.transaction_id is not null then
    select id, organization_id, amount_minor, currency, direction into tx from transactions where id = new.transaction_id for update;
    if tx.id is null or tx.organization_id <> new.organization_id then raise exception 'transaction not found' using errcode = '23503'; end if;
    if tx.currency <> new.currency then raise exception 'transaction currency must equal invoice currency' using errcode = '23514'; end if;
    if (inv.kind = 'receivable' and tx.direction <> 'inflow') or (inv.kind = 'payable' and tx.direction <> 'outflow') then
      raise exception 'transaction direction does not match invoice kind' using errcode = '23514';
    end if;
    select coalesce(sum(amount_minor), 0) into alloc from payments where transaction_id = new.transaction_id and id <> new.id;
    if alloc + new.amount_minor > tx.amount_minor then raise exception 'allocations exceed transaction amount' using errcode = '23514'; end if;
  end if;
  return new;
end $$;
revoke all on function private.check_payment() from public, anon, authenticated;
drop trigger if exists payments_integrity on public.payments;
create trigger payments_integrity before insert or update on public.payments
  for each row execute function private.check_payment();
create index if not exists payments_transaction on public.payments (transaction_id);
