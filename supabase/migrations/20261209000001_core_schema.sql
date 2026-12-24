-- MeridianTech — core multi-tenant schema
-- Money is stored as bigint minor units (cents) + ISO-4217 currency.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- enums
create type org_role as enum ('owner','admin','finance_manager','analyst','viewer');
create type txn_direction as enum ('inflow','outflow');
create type invoice_kind as enum ('receivable','payable');
create type invoice_status as enum ('draft','open','partially_paid','paid','void');
create type risk_severity as enum ('low','medium','high','critical');
create type risk_status as enum ('open','acknowledged','mitigated','dismissed');
create type import_status as enum ('uploaded','parsed','needs_review','committed','failed');

-- ---------------------------------------------------------------- identity
create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  locale text not null default 'en' check (locale in ('en','tr')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  base_currency char(3) not null default 'USD' check (base_currency in ('USD','EUR','GBP','TRY')),
  company_size text,
  industry text,
  countries text[] not null default '{}',
  objectives text[] not null default '{}',
  is_demo boolean not null default false,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.roles (
  key org_role primary key,
  description text not null,
  can_write_financials boolean not null,
  can_manage_members boolean not null
);
insert into public.roles values
  ('owner','Full control incl. billing',true,true),
  ('admin','Manage members and data',true,true),
  ('finance_manager','Manage financial data',true,false),
  ('analyst','Read + run analyses/scenarios',false,false),
  ('viewer','Read only',false,false);

create table public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role org_role not null default 'viewer' references public.roles(key),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index on public.organization_members(user_id);

-- ---------------------------------------------------------------- helpers (security definer, fixed search_path)
create or replace function public.is_org_member(org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from organization_members m
                where m.organization_id = org and m.user_id = auth.uid());
$$;

create or replace function public.has_org_role(org uuid, allowed org_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from organization_members m
                where m.organization_id = org and m.user_id = auth.uid()
                  and m.role = any(allowed));
$$;

-- ---------------------------------------------------------------- financial core
create table public.financial_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('bank','cash','card','other')),
  currency char(3) not null check (currency in ('USD','EUR','GBP','TRY')),
  opening_balance_minor bigint not null default 0,
  opening_balance_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  country char(2),
  default_currency char(3),
  payment_terms_days int not null default 30 check (payment_terms_days between 0 and 365),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name)
);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  country char(2),
  default_currency char(3),
  payment_terms_days int not null default 30 check (payment_terms_days between 0 and 365),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name)
);

create table public.imported_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  storage_path text not null,
  original_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 20971520),
  sha256 char(64) not null,
  status import_status not null default 'uploaded',
  row_count int,
  error_summary text,
  uploaded_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, sha256)
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  account_id uuid references public.financial_accounts(id) on delete set null,
  booked_on date not null,
  direction txn_direction not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency in ('USD','EUR','GBP','TRY')),
  category text not null default 'uncategorized',
  counterparty text,
  description text,
  customer_id uuid references public.customers(id) on delete set null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  is_recurring boolean not null default false,
  source text not null default 'manual' check (source in ('manual','import','demo','api')),
  imported_file_id uuid references public.imported_files(id) on delete set null,
  dedupe_hash char(64) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, dedupe_hash)
);
create index on public.transactions(organization_id, booked_on);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind invoice_kind not null,
  number text not null,
  customer_id uuid references public.customers(id) on delete restrict,
  supplier_id uuid references public.suppliers(id) on delete restrict,
  issue_date date not null,
  due_date date not null,
  currency char(3) not null check (currency in ('USD','EUR','GBP','TRY')),
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null check (total_minor = subtotal_minor + tax_minor),
  status invoice_status not null default 'open',
  imported_file_id uuid references public.imported_files(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (due_date >= issue_date),
  check ((kind = 'receivable' and customer_id is not null) or (kind = 'payable' and supplier_id is not null)),
  unique (organization_id, kind, number)
);
create index on public.invoices(organization_id, due_date);

create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  description text not null,
  quantity numeric(14,4) not null default 1,
  unit_price_minor bigint not null,
  line_total_minor bigint not null
);
create index on public.invoice_items(invoice_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  paid_on date not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null,
  transaction_id uuid references public.transactions(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.payments(invoice_id);

-- Global reference data (not tenant-owned). 1 unit of base = rate units of quote.
create table public.exchange_rates (
  id bigserial primary key,
  base char(3) not null,
  quote char(3) not null,
  rate numeric(20,10) not null check (rate > 0),
  rate_date date not null,
  source text not null,
  is_simulated boolean not null default false,
  unique (base, quote, rate_date, source)
);
create index on public.exchange_rates(base, quote, rate_date desc);

-- ---------------------------------------------------------------- intelligence
create table public.model_versions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  version text not null,
  algorithm text not null,
  trained_at timestamptz,
  metrics jsonb not null default '{}',   -- {mae, rmse, n_train, n_test, split_date}
  is_simulated boolean not null default false,
  unique (name, version)
);

create table public.financial_forecasts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  model_version_id uuid references public.model_versions(id),
  horizon_days int not null,
  base_currency char(3) not null,
  assumptions jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table public.forecast_predictions (
  id bigserial primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  forecast_id uuid not null references public.financial_forecasts(id) on delete cascade,
  period_start date not null,
  predicted_net_minor bigint not null,
  predicted_balance_minor bigint not null,
  actual_net_minor bigint,
  unique (forecast_id, period_start)
);

create table public.financial_scenarios (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  assumptions jsonb not null,
  result_summary jsonb,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now()
);

create table public.risk_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  rule_key text not null,
  title text not null,
  severity risk_severity not null,
  confidence numeric(4,3) check (confidence between 0 and 1),  -- null when not statistically supported
  impact_minor bigint,
  explanation text not null,
  mitigation text,
  status risk_status not null default 'open',
  detected_at timestamptz not null default now()
);

create table public.ai_agents (
  key text primary key,
  name text not null,
  responsibility text not null,
  allowed_tools text[] not null
);

create table public.ai_insights (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  agent_key text not null references public.ai_agents(key),
  claim text not null,
  output jsonb not null,
  verified boolean not null default false,  -- true only when evidence attached
  approved_by uuid references public.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.evidence_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  insight_id uuid references public.ai_insights(id) on delete cascade,
  risk_event_id uuid references public.risk_events(id) on delete cascade,
  source_table text not null,
  source_id uuid not null,
  calculation_method text not null,
  assumptions jsonb not null default '{}',
  model_version_id uuid references public.model_versions(id),
  result jsonb,
  created_at timestamptz not null default now(),
  check (insight_id is not null or risk_event_id is not null)
);

create table public.audit_logs (
  id bigserial primary key,
  organization_id uuid references public.organizations(id) on delete cascade,
  actor_id uuid references public.users(id),
  actor_kind text not null default 'user' check (actor_kind in ('user','agent','system')),
  action text not null,
  target_table text,
  target_id text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.audit_logs(organization_id, created_at desc);

-- ---------------------------------------------------------------- commercial
create table public.subscriptions (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  plan text not null default 'starter' check (plan in ('starter','growth','business','enterprise')),
  status text not null default 'trialing' check (status in ('trialing','active','past_due','canceled')),
  provider text,
  provider_ref text,
  current_period_end timestamptz,
  updated_at timestamptz not null default now()
);

create table public.usage_records (
  id bigserial primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  metric text not null,
  quantity int not null check (quantity > 0),
  recorded_at timestamptz not null default now()
);
create index on public.usage_records(organization_id, metric, recorded_at);
