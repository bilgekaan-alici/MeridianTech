-- 028: the collections loop: contacts, promises to pay, disputes, follow-up tasks, approved reminders,
-- and the invoice-level expectation behind a saved forecast.
-- Only adds tables, columns and functions. No existing row is changed. Two functions are replaced (begin_email, finish_email).
--
-- Rules kept by the database, not by the screen:
--  * A promise never changes an invoice, a payment or a bank line. Its result is calculated from payments when it is read.
--  * A promise whose date has passed can no longer be cancelled or moved, so a broken promise stays visible.
--  * A reminder is sent only from a stored draft that a person approved, and not while a promise or a dispute covers the invoice.

create or replace function private.today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'utc')::date $$; -- the application's day (lib/data/provider.ts)
revoke all on function private.today() from public, anon, authenticated;

-- Days after the promised date in which a payment still keeps the promise. Same value as PROMISE_GRACE_DAYS in lib/collections/promises.ts.
create or replace function private.promise_grace() returns int
language sql immutable set search_path = '' as $$ select 3 $$;
revoke all on function private.promise_grace() from public, anon, authenticated;

-- ================================================================ 1. customers: who to talk to, and whether reminders may be sent
alter table public.customers
  add column contact_name text check (char_length(contact_name) between 1 and 120),
  add column phone text check (phone ~ '^[0-9+() /.-]{5,40}$'),
  add column preferred_language text check (preferred_language in ('tr', 'en')),
  add column reminders_stopped_at timestamptz,
  add column reminders_stopped_reason text check (char_length(reminders_stopped_reason) <= 200);

-- ================================================================ 2. tables
create table public.collection_contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  invoice_id uuid references public.invoices(id) on delete cascade,
  channel text not null check (channel in ('phone', 'email', 'meeting', 'message', 'other')),
  outcome text not null check (outcome in ('reached', 'no_answer', 'promised', 'disputed', 'refused', 'says_paid', 'note')),
  note text check (char_length(note) <= 500),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index collection_contacts_org_time_idx on public.collection_contacts (organization_id, created_at desc);
create index collection_contacts_customer_idx on public.collection_contacts (customer_id, created_at desc);
create index collection_contacts_invoice_idx on public.collection_contacts (invoice_id);

create table public.payment_promises (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency in ('USD', 'EUR', 'GBP', 'TRY')),
  promised_on date not null,
  recorded_on date not null,
  -- What had been paid on the invoice when the promise was made: only money after that can keep it.
  paid_before_minor bigint not null default 0 check (paid_before_minor >= 0),
  channel text not null check (channel in ('phone', 'email', 'meeting', 'message', 'other')),
  note text check (char_length(note) <= 500),
  responsible_id uuid,
  replaces_id uuid references public.payment_promises(id) on delete cascade,
  superseded_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text check (char_length(cancel_reason) <= 200),
  -- A person looked at the bank account and the money was not there.
  checked_unpaid_on date,
  checked_by uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  check (promised_on >= recorded_on and promised_on <= recorded_on + 366),
  check (superseded_at is null or cancelled_at is null)
);
create index payment_promises_org_idx on public.payment_promises (organization_id, promised_on);
create index payment_promises_customer_idx on public.payment_promises (customer_id);
create index payment_promises_replaces_idx on public.payment_promises (replaces_id);
-- A double click must not record the same promise twice.
create unique index payment_promises_one_per_day on public.payment_promises (invoice_id, promised_on) where superseded_at is null and cancelled_at is null;

create table public.invoice_disputes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  reason text not null check (reason in ('price', 'quality', 'delivery', 'missing_document', 'already_paid', 'other')),
  amount_minor bigint check (amount_minor > 0), -- null: the whole invoice
  note text check (char_length(note) <= 500),
  outcome text check (outcome in ('will_pay', 'reduced', 'credit_note', 'withdrawn')),
  opened_by uuid,
  opened_at timestamptz not null default now(),
  closed_by uuid,
  closed_at timestamptz,
  check ((closed_at is null) = (outcome is null))
);
create index invoice_disputes_org_idx on public.invoice_disputes (organization_id, opened_at desc);
create index invoice_disputes_customer_idx on public.invoice_disputes (customer_id);
create unique index invoice_disputes_one_open on public.invoice_disputes (invoice_id) where closed_at is null;

create table public.collection_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  assigned_to uuid,
  follow_up_on date not null,
  note text check (char_length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'done')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_by uuid,
  done_at timestamptz,
  check ((status = 'done') = (done_at is not null))
);
create index collection_tasks_org_idx on public.collection_tasks (organization_id, status, follow_up_on);
create unique index collection_tasks_one_open on public.collection_tasks (customer_id) where status = 'open';

create table public.forecast_invoice_expectations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  forecast_id uuid not null references public.financial_forecasts(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  promise_id uuid references public.payment_promises(id) on delete cascade,
  expected_on date,          -- null: no date can be supported, the amount is not in the forecast
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency in ('USD', 'EUR', 'GBP', 'TRY')),
  basis text not null check (basis in ('promise', 'usual_delay', 'due_date', 'overdue_assumed', 'uncertain')),
  created_at timestamptz not null default now(),
  check ((basis = 'uncertain') = (expected_on is null))
);
create index forecast_invoice_expectations_org_idx on public.forecast_invoice_expectations (organization_id);
create index forecast_invoice_expectations_forecast_idx on public.forecast_invoice_expectations (forecast_id);
create index forecast_invoice_expectations_invoice_idx on public.forecast_invoice_expectations (invoice_id);
create index forecast_invoice_expectations_promise_idx on public.forecast_invoice_expectations (promise_id);

-- Members read; every write goes through a function below.
do $$ declare t text; begin
  foreach t in array array['collection_contacts', 'payment_promises', 'invoice_disputes', 'collection_tasks', 'forecast_invoice_expectations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_org_member(organization_id))', t || '_select', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

create trigger collection_contacts_same_org before insert or update of organization_id, customer_id, invoice_id on public.collection_contacts
  for each row execute function private.check_same_org('customer_id', 'customers', 'invoice_id', 'invoices');
create trigger payment_promises_same_org before insert or update of organization_id, customer_id, invoice_id, replaces_id on public.payment_promises
  for each row execute function private.check_same_org('customer_id', 'customers', 'invoice_id', 'invoices', 'replaces_id', 'payment_promises');
create trigger invoice_disputes_same_org before insert or update of organization_id, customer_id, invoice_id on public.invoice_disputes
  for each row execute function private.check_same_org('customer_id', 'customers', 'invoice_id', 'invoices');
create trigger collection_tasks_same_org before insert or update of organization_id, customer_id on public.collection_tasks
  for each row execute function private.check_same_org('customer_id', 'customers');
create trigger forecast_invoice_expectations_same_org before insert or update on public.forecast_invoice_expectations
  for each row execute function private.check_same_org('forecast_id', 'financial_forecasts', 'invoice_id', 'invoices', 'promise_id', 'payment_promises');

-- ================================================================ 3. helpers
create or replace function private.require_writer(p_org uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_org is null or not public.has_org_role(p_org, array['owner','admin','finance_manager']::public.org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_writer(uuid) from public, anon, authenticated;

create or replace function private.require_member(p_org uuid, p_user uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user is not null and not exists (select 1 from public.organization_members m where m.organization_id = p_org and m.user_id = p_user) then
    raise exception 'not a member' using errcode = '23503';
  end if;
end $$;
revoke all on function private.require_member(uuid, uuid) from public, anon, authenticated;

create or replace function private.log_collection(p_org uuid, p_action text, p_table text, p_id uuid, p_meta jsonb default '{}') returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
  values (p_org, auth.uid(), 'user', p_action, p_table, p_id::text, p_meta)
$$;
revoke all on function private.log_collection(uuid, text, text, uuid, jsonb) from public, anon, authenticated;

create or replace function private.paid_minor(p_invoice uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(p.amount_minor), 0)::bigint from public.payments p where p.invoice_id = p_invoice and p.reversed_at is null
$$;
revoke all on function private.paid_minor(uuid) from public, anon, authenticated;

-- ================================================================ 4. contacts, promises, disputes, tasks
create or replace function public.log_contact(p_customer uuid, p_channel text, p_outcome text, p_note text default null, p_invoice uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_id uuid;
begin
  select organization_id into v_org from public.customers where id = p_customer;
  perform private.require_writer(v_org);
  if p_invoice is not null and not exists (select 1 from public.invoices i where i.id = p_invoice and i.customer_id = p_customer) then raise exception 'invoice not found'; end if;
  insert into public.collection_contacts (organization_id, customer_id, invoice_id, channel, outcome, note, created_by)
  values (v_org, p_customer, p_invoice, p_channel, p_outcome, nullif(btrim(p_note), ''), auth.uid()) returning id into v_id;
  perform private.log_collection(v_org, 'collection.contact', 'collection_contacts', v_id, jsonb_build_object('customer', p_customer, 'channel', p_channel, 'outcome', p_outcome));
  return v_id;
end $$;

-- One promise for one invoice. Internal: callers have checked the role and hold the invoice lock.
create or replace function private.add_promise(p_invoice uuid, p_amount bigint, p_date date, p_channel text, p_note text, p_responsible uuid, p_replaces uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare i record; v_paid bigint; v_open bigint; v_covered bigint; v_id uuid; v_today date := private.today();
begin
  select * into i from public.invoices where id = p_invoice;
  if i.kind <> 'receivable' or i.status in ('draft', 'void') then raise exception 'invoice not open'; end if;
  if p_date is null or p_date < v_today or p_date > v_today + 366 then raise exception 'invalid promise date'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'invalid amount'; end if;
  perform private.require_member(i.organization_id, p_responsible);
  v_paid := private.paid_minor(p_invoice);
  v_open := i.total_minor - v_paid;
  if v_open <= 0 then raise exception 'invoice not open'; end if;
  -- What promises still in force cover, less what came in since the first of them.
  select greatest(0, coalesce(sum(p.amount_minor), 0) - (v_paid - coalesce(min(p.paid_before_minor), v_paid)))::bigint into v_covered
    from public.payment_promises p where p.invoice_id = p_invoice and p.superseded_at is null and p.cancelled_at is null and p.promised_on + private.promise_grace() >= v_today;
  if p_amount + v_covered > v_open then raise exception 'promise exceeds open amount'; end if;
  insert into public.payment_promises (organization_id, customer_id, invoice_id, amount_minor, currency, promised_on, recorded_on, paid_before_minor, channel, note, responsible_id, replaces_id, created_by)
  values (i.organization_id, i.customer_id, p_invoice, p_amount, i.currency, p_date, v_today, v_paid, p_channel, nullif(btrim(p_note), ''), p_responsible, p_replaces, auth.uid())
  returning id into v_id;
  return v_id;
end $$;
revoke all on function private.add_promise(uuid, bigint, date, text, text, uuid, uuid) from public, anon, authenticated;

-- p_items: [{"invoice": uuid, "amount": minor units, "date": "YYYY-MM-DD"}], all of one customer. All are saved or none.
create or replace function public.record_promises(p_customer uuid, p_items jsonb, p_channel text, p_note text default null, p_responsible uuid default null)
returns setof uuid
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; it jsonb; v_id uuid; v_first uuid;
begin
  select organization_id into v_org from public.customers where id = p_customer;
  perform private.require_writer(v_org);
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 then raise exception 'invalid items'; end if;
  perform 1 from public.invoices i where i.id in (select (x ->> 'invoice')::uuid from jsonb_array_elements(p_items) x) order by i.id for update;
  for it in select value from jsonb_array_elements(p_items) loop
    if not exists (select 1 from public.invoices i where i.id = (it ->> 'invoice')::uuid and i.customer_id = p_customer and i.organization_id = v_org) then raise exception 'invoice not found'; end if;
    v_id := private.add_promise((it ->> 'invoice')::uuid, (it ->> 'amount')::bigint, (it ->> 'date')::date, p_channel, p_note, p_responsible, null);
    v_first := coalesce(v_first, v_id);
    perform private.log_collection(v_org, 'promise.recorded', 'payment_promises', v_id, jsonb_build_object('customer', p_customer, 'invoice', it ->> 'invoice', 'amount_minor', (it ->> 'amount')::bigint, 'promised_on', it ->> 'date'));
    return next v_id;
  end loop;
  insert into public.collection_contacts (organization_id, customer_id, invoice_id, channel, outcome, note, created_by)
  values (v_org, p_customer, case when jsonb_array_length(p_items) = 1 then (p_items -> 0 ->> 'invoice')::uuid end, p_channel, 'promised', nullif(btrim(p_note), ''), auth.uid());
end $$;

-- Locks the promise and refuses when it is no longer in force.
create or replace function private.promise_in_force(p_id uuid) returns public.payment_promises
language plpgsql security definer set search_path = '' as $$
declare p public.payment_promises;
begin
  select * into p from public.payment_promises where id = p_id;
  perform private.require_writer(p.organization_id);
  perform 1 from public.invoices where id = p.invoice_id for update;
  select * into p from public.payment_promises where id = p_id for update;
  if p.cancelled_at is not null or p.superseded_at is not null then raise exception 'promise closed'; end if;
  return p;
end $$;
revoke all on function private.promise_in_force(uuid) from public, anon, authenticated;

create or replace function public.reschedule_promise(p_id uuid, p_date date, p_amount bigint, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.payment_promises; v_id uuid;
begin
  p := private.promise_in_force(p_id);
  if p.promised_on + private.promise_grace() < private.today() then raise exception 'promise date passed'; end if;
  update public.payment_promises set superseded_at = now() where id = p_id;
  v_id := private.add_promise(p.invoice_id, p_amount, p_date, p.channel, p_note, p.responsible_id, p_id);
  perform private.log_collection(p.organization_id, 'promise.rescheduled', 'payment_promises', v_id,
    jsonb_build_object('customer', p.customer_id, 'replaces', p_id, 'from', p.promised_on, 'to', p_date, 'amount_minor', p_amount));
  return v_id;
end $$;

create or replace function public.cancel_promise(p_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare p public.payment_promises;
begin
  p := private.promise_in_force(p_id);
  if p.promised_on + private.promise_grace() < private.today() then raise exception 'promise date passed'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'reason required'; end if;
  update public.payment_promises set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = left(btrim(p_reason), 200) where id = p_id;
  perform private.log_collection(p.organization_id, 'promise.cancelled', 'payment_promises', p_id, jsonb_build_object('customer', p.customer_id));
end $$;

-- "I looked, the money is not there." Needed when no newer bank data has been imported.
create or replace function public.confirm_promise_unpaid(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare p public.payment_promises;
begin
  p := private.promise_in_force(p_id);
  if p.promised_on >= private.today() then raise exception 'promise not due'; end if;
  update public.payment_promises set checked_unpaid_on = private.today(), checked_by = auth.uid() where id = p_id;
  perform private.log_collection(p.organization_id, 'promise.checked_unpaid', 'payment_promises', p_id, jsonb_build_object('customer', p.customer_id, 'promised_on', p.promised_on));
end $$;

create or replace function public.open_dispute(p_invoice uuid, p_reason text, p_amount bigint default null, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare i record; v_id uuid;
begin
  select * into i from public.invoices where id = p_invoice for update;
  perform private.require_writer(i.organization_id);
  if i.kind <> 'receivable' or i.status in ('draft', 'void', 'paid') then raise exception 'invoice not open'; end if;
  if p_amount > i.total_minor then raise exception 'invalid amount'; end if;
  insert into public.invoice_disputes (organization_id, customer_id, invoice_id, reason, amount_minor, note, opened_by)
  values (i.organization_id, i.customer_id, p_invoice, p_reason, p_amount, nullif(btrim(p_note), ''), auth.uid()) returning id into v_id;
  perform private.log_collection(i.organization_id, 'dispute.opened', 'invoice_disputes', v_id, jsonb_build_object('customer', i.customer_id, 'invoice', p_invoice, 'reason', p_reason));
  return v_id;
end $$;

create or replace function public.close_dispute(p_id uuid, p_outcome text)
returns void
language plpgsql security definer set search_path = '' as $$
declare d record;
begin
  select * into d from public.invoice_disputes where id = p_id for update;
  perform private.require_writer(d.organization_id);
  if d.closed_at is not null then raise exception 'dispute closed'; end if;
  if p_outcome is null then raise exception 'outcome required'; end if;
  update public.invoice_disputes set outcome = p_outcome, closed_at = now(), closed_by = auth.uid() where id = p_id;
  perform private.log_collection(d.organization_id, 'dispute.closed', 'invoice_disputes', p_id, jsonb_build_object('customer', d.customer_id, 'outcome', p_outcome));
end $$;

-- Creates the customer's open follow-up, or changes it.
create or replace function public.set_collection_task(p_customer uuid, p_assigned uuid, p_follow_up date, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_id uuid;
begin
  select organization_id into v_org from public.customers where id = p_customer;
  perform private.require_writer(v_org);
  perform private.require_member(v_org, p_assigned);
  if p_follow_up is null or p_follow_up < private.today() or p_follow_up > private.today() + 366 then raise exception 'invalid follow-up date'; end if;
  insert into public.collection_tasks (organization_id, customer_id, assigned_to, follow_up_on, note, created_by)
  values (v_org, p_customer, p_assigned, p_follow_up, nullif(btrim(p_note), ''), auth.uid())
  on conflict (customer_id) where status = 'open' do update set assigned_to = excluded.assigned_to, follow_up_on = excluded.follow_up_on, note = excluded.note, updated_at = now()
  returning id into v_id;
  perform private.log_collection(v_org, 'collection.task_set', 'collection_tasks', v_id, jsonb_build_object('customer', p_customer, 'assigned_to', p_assigned, 'follow_up_on', p_follow_up));
  return v_id;
end $$;

create or replace function public.complete_collection_task(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare k record;
begin
  select * into k from public.collection_tasks where id = p_id for update;
  perform private.require_writer(k.organization_id);
  if k.status <> 'open' then raise exception 'task closed'; end if;
  update public.collection_tasks set status = 'done', done_at = now(), done_by = auth.uid(), updated_at = now() where id = p_id;
  perform private.log_collection(k.organization_id, 'collection.task_done', 'collection_tasks', p_id, jsonb_build_object('customer', k.customer_id));
end $$;

create or replace function public.set_reminders(p_customer uuid, p_stopped boolean, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  select organization_id into v_org from public.customers where id = p_customer for update;
  perform private.require_writer(v_org);
  update public.customers set reminders_stopped_at = case when p_stopped then now() end, reminders_stopped_reason = case when p_stopped then left(nullif(btrim(p_reason), ''), 200) end where id = p_customer;
  perform private.log_collection(v_org, case when p_stopped then 'reminders.stopped' else 'reminders.resumed' end, 'customers', p_customer);
end $$;

-- ================================================================ 5. approved reminders
alter table public.email_messages drop constraint email_messages_status_check;
alter table public.email_messages add constraint email_messages_status_check check (status in ('draft', 'cancelled', 'sending', 'accepted', 'failed'));
alter table public.email_messages
  add column stage text check (stage in ('before_due', 'due_day', 'early', 'late')),
  add column language text check (language in ('tr', 'en')),
  add column invoice_ids uuid[] not null default '{}',
  add column version int not null default 1,
  add column approved_by uuid,
  add column approved_at timestamptz;

-- Why a reminder about these invoices must not go out now, or null.
create or replace function private.reminder_block(p_customer uuid, p_invoices uuid[]) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (select 1 from public.customers c where c.id = p_customer and c.reminders_stopped_at is not null) then return 'reminders stopped'; end if;
  if coalesce(cardinality(p_invoices), 0) = 0 or exists (
    select 1 from unnest(p_invoices) x where not exists (select 1 from public.invoices i where i.id = x and i.customer_id = p_customer and i.kind = 'receivable' and i.status in ('open', 'partially_paid'))) then
    return 'invoice not open';
  end if;
  if exists (select 1 from public.invoice_disputes d where d.invoice_id = any (p_invoices) and d.closed_at is null) then return 'invoice disputed'; end if;
  if exists (select 1 from public.payment_promises p where p.invoice_id = any (p_invoices) and p.cancelled_at is null and p.superseded_at is null
              and p.promised_on + private.promise_grace() >= private.today() and p.checked_unpaid_on is null) then return 'promise in force'; end if;
  return null;
end $$;
revoke all on function private.reminder_block(uuid, uuid[]) from public, anon, authenticated;

-- Saves a new draft (p_id null) or changes one. Nothing is sent.
create or replace function public.save_reminder(p_id uuid, p_customer uuid, p_recipient text, p_subject text, p_body text, p_invoices uuid[], p_stage text, p_language text)
returns table (id uuid, version int)
language plpgsql security definer set search_path = '' as $$
declare v_org uuid; v_block text; v_to text := lower(btrim(p_recipient));
begin
  select c.organization_id into v_org from public.customers c where c.id = p_customer;
  perform private.require_writer(v_org);
  if coalesce(btrim(p_body), '') = '' then raise exception 'empty body'; end if;
  v_block := private.reminder_block(p_customer, p_invoices);
  if v_block is not null then raise exception '%', v_block; end if;
  if p_id is null then
    if public.consume_rate_limit('email') > 0 then raise exception 'rate limited'; end if;
    return query insert into public.email_messages as m (organization_id, kind, recipient, subject, body, customer_id, created_by, status, stage, language, invoice_ids)
      values (v_org, 'collection', v_to, p_subject, p_body, p_customer, auth.uid(), 'draft', p_stage, p_language, p_invoices) returning m.id, m.version;
  else
    return query update public.email_messages m set recipient = v_to, subject = p_subject, body = p_body, invoice_ids = p_invoices, stage = p_stage, language = p_language, version = m.version + 1
      where m.id = p_id and m.organization_id = v_org and m.customer_id = p_customer and m.status = 'draft' returning m.id, m.version;
    if not found then raise exception 'draft not found'; end if;
  end if;
end $$;

create or replace function public.cancel_reminder(p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  select * into m from public.email_messages where id = p_id and kind = 'collection' for update;
  perform private.require_writer(m.organization_id);
  if m.status <> 'draft' then raise exception 'draft not found'; end if;
  update public.email_messages set status = 'cancelled', finished_at = now() where id = p_id;
  perform private.log_collection(m.organization_id, 'email.cancelled', 'email_messages', p_id, jsonb_build_object('customer', m.customer_id));
end $$;

-- A person approves exactly the version they saw. Returns the text to send; the blocks are checked again at this moment.
create or replace function public.approve_reminder(p_id uuid, p_version int)
returns table (recipient text, subject text, body text)
language plpgsql security definer set search_path = '' as $$
declare m public.email_messages; v_block text;
begin
  select * into m from public.email_messages e where e.id = p_id and e.kind = 'collection';
  perform private.require_writer(m.organization_id);
  perform pg_advisory_xact_lock(hashtext('email:' || m.organization_id::text));
  select * into m from public.email_messages e where e.id = p_id for update;
  if m.status <> 'draft' then raise exception 'draft not found'; end if;
  if m.version is distinct from p_version then raise exception 'draft changed'; end if;
  v_block := private.reminder_block(m.customer_id, m.invoice_ids);
  if v_block is not null then raise exception '%', v_block; end if;
  -- The same text does not go to a customer twice, unless the first attempt failed.
  if exists (select 1 from public.email_messages e where e.customer_id = m.customer_id and e.recipient = m.recipient and e.subject = m.subject and e.body = m.body
      and e.id <> m.id and e.status in ('sending', 'accepted') and e.created_at > now() - interval '1 day') then raise exception 'duplicate email'; end if;
  update public.email_messages e set status = 'sending', approved_by = auth.uid(), approved_at = now() where e.id = p_id;
  perform private.log_collection(m.organization_id, 'email.approved', 'email_messages', p_id, jsonb_build_object('customer', m.customer_id, 'version', m.version));
  return query select m.recipient, m.subject, m.body;
end $$;

-- begin_email: collection mails now need a stored, approved draft. The other two kinds are unchanged.
create or replace function public.begin_email(p_org uuid, p_kind text, p_recipient text, p_subject text, p_body text default null, p_customer uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_to text := lower(btrim(p_recipient));
begin
  if p_kind = 'collection' then
    raise exception 'reminders need an approved draft' using errcode = '42501';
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
  insert into public.email_messages (organization_id, kind, recipient, subject, created_by)
  values (p_org, p_kind, v_to, p_subject, auth.uid()) returning id into v_id;
  return v_id;
end $$;

-- finish_email: the person who approved a reminder reports its result; for the other kinds it is still the sender.
create or replace function public.finish_email(p_id uuid, p_ok boolean, p_message_id text default null, p_error text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare m record;
begin
  update public.email_messages set status = case when p_ok then 'accepted' else 'failed' end, provider_message_id = left(p_message_id, 300), error_code = left(p_error, 100), finished_at = now()
   where id = p_id and coalesce(approved_by, created_by) = auth.uid() and status = 'sending' returning * into m;
  if not found then return false; end if;
  insert into public.audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
  values (m.organization_id, auth.uid(), 'user', case when p_ok then 'email.sent' else 'email.failed' end, 'email_messages', m.id::text,
          jsonb_build_object('kind', m.kind) || case when m.customer_id is null then '{}'::jsonb else jsonb_build_object('customer', m.customer_id) end);
  return true;
end $$;

-- ================================================================ 6. evidence and forecast snapshots
create or replace function private.verified_evidence(p_org uuid, p_items jsonb)
returns table (source_table text, source_id uuid, label text, detail text)
language plpgsql stable security definer set search_path = '' as $$
declare it jsonb; t text; i uuid; ok boolean; n int := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then return; end if;
  for it in select value from jsonb_array_elements(p_items) loop
    exit when n >= 50;
    t := it->>'table';
    if t is null or t not in ('transactions','invoices','payments','customers','suppliers','financial_accounts','payment_promises') then continue; end if;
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

create or replace function private.check_evidence_source() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ok boolean;
begin
  if new.source_table not in ('transactions', 'invoices', 'payments', 'customers', 'suppliers', 'financial_accounts', 'payment_promises') then
    -- exchange_rates is shared reference data and has no organization
    if new.source_table = 'exchange_rates' then return new; end if;
    raise exception 'unknown evidence source' using errcode = '23514';
  end if;
  execute format('select exists (select 1 from public.%I where id = $1 and organization_id = $2)', new.source_table) into v_ok using new.source_id, new.organization_id;
  if not v_ok then raise exception 'evidence source not found in this organization' using errcode = '23503'; end if;
  return new;
end $$;

-- A snapshot together with what it expected of each open invoice, in one transaction.
create or replace function public.save_forecast_with_expectations(
  p_org uuid, p_label text, p_as_of date, p_method text, p_horizon_days int, p_currency char(3),
  p_assumptions jsonb, p_opening bigint, p_inputs jsonb, p_weeks jsonb, p_evidence jsonb, p_expectations jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  v_id := public.save_forecast_snapshot(p_org, p_label, p_as_of, p_method, p_horizon_days, p_currency, p_assumptions, p_opening, p_inputs, p_weeks, p_evidence);
  if jsonb_typeof(p_expectations) is distinct from 'array' or jsonb_array_length(p_expectations) > 20000 then raise exception 'invalid expectations'; end if;
  insert into public.forecast_invoice_expectations (organization_id, forecast_id, invoice_id, promise_id, expected_on, amount_minor, currency, basis)
  select p_org, v_id, (e->>'invoice')::uuid, (e->>'promise')::uuid, (e->>'date')::date, (e->>'amount')::bigint, e->>'currency', e->>'basis'
    from jsonb_array_elements(p_expectations) e;
  return v_id;
end $$;

-- ================================================================ 7. who may call what
do $$ declare f text; begin
  foreach f in array array[
    'log_contact(uuid, text, text, text, uuid)', 'record_promises(uuid, jsonb, text, text, uuid)', 'reschedule_promise(uuid, date, bigint, text)', 'cancel_promise(uuid, text)',
    'confirm_promise_unpaid(uuid)', 'open_dispute(uuid, text, bigint, text)', 'close_dispute(uuid, text)', 'set_collection_task(uuid, uuid, date, text)', 'complete_collection_task(uuid)',
    'set_reminders(uuid, boolean, text)', 'save_reminder(uuid, uuid, text, text, text, uuid[], text, text)', 'cancel_reminder(uuid)', 'approve_reminder(uuid, int)',
    'save_forecast_with_expectations(uuid, text, date, text, int, char, jsonb, bigint, jsonb, jsonb, jsonb, jsonb)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
