-- MeridianTech — Ledger integrity and payment reversal.
--
-- 1. Financial records are never hard-deleted through the API, and the rows that carry
--    amounts (transactions, invoices, payments) change only through audited functions.
-- 2. Every insert, update and delete on ledger tables is written to audit_logs by a
--    trigger, whatever client made it (app, REST API, SQL).
-- 3. A payment entered by mistake is reversed with a reason, never deleted.

-- ======================================================================== 1. no hard deletes
do $$
declare t text;
begin
  foreach t in array array['financial_accounts','customers','suppliers','transactions','invoices','invoice_items',
                           'payments','imported_files','risk_events','evidence_records'] loop
    execute format('drop policy if exists %I on public.%I', t || '_delete', t);
    execute format('revoke delete on public.%I from authenticated', t);
  end loop;
end $$;
revoke delete on public.reconciliation_matches, public.document_extractions, public.risk_scans from authenticated;

-- Amount-bearing rows: no direct UPDATE. Status changes come from triggers and functions below.
revoke update on public.transactions, public.invoices, public.invoice_items, public.payments from authenticated;
drop policy if exists transactions_update on public.transactions;
drop policy if exists invoices_update on public.invoices;
drop policy if exists invoice_items_update on public.invoice_items;
drop policy if exists payments_update on public.payments;

-- Decisions on proposals and extractions go through the functions only.
drop policy if exists recon_update on public.reconciliation_matches;
drop policy if exists document_extractions_update on public.document_extractions;
revoke update on public.reconciliation_matches, public.document_extractions from authenticated;

-- A proposal may only pair records of its own organization.
drop policy if exists recon_insert on public.reconciliation_matches;
create policy recon_insert on public.reconciliation_matches for insert with check (
  has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]) and status = 'proposed'
  and exists (select 1 from public.transactions t where t.id = reconciliation_matches.transaction_id and t.organization_id = reconciliation_matches.organization_id)
  and exists (select 1 from public.invoices i where i.id = reconciliation_matches.invoice_id and i.organization_id = reconciliation_matches.organization_id)
  and (reconciliation_matches.payment_id is null or exists (select 1 from public.payments p where p.id = reconciliation_matches.payment_id and p.organization_id = reconciliation_matches.organization_id)));

drop policy if exists document_extractions_insert on public.document_extractions;
create policy document_extractions_insert on public.document_extractions for insert with check (
  has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]) and created_by = auth.uid()
  and status in ('needs_review', 'failed')
  and exists (select 1 from public.imported_files f where f.id = document_extractions.imported_file_id and f.organization_id = document_extractions.organization_id));

-- Members may append their own audit entries, but only as themselves and only as 'user'.
drop policy if exists audit_insert on public.audit_logs;
create policy audit_insert on public.audit_logs for insert
  with check (is_org_member(organization_id) and actor_id = auth.uid() and actor_kind = 'user');

-- A new invoice has no payments yet, so it starts open (or draft); paid status is derived.
create or replace function private.invoice_insert_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status not in ('open', 'draft') then new.status := 'open'; end if;
  new.voided_at := null; new.voided_by := null; new.void_reason := null;
  return new;
end $$;
revoke all on function private.invoice_insert_guard() from public, anon, authenticated;
drop trigger if exists invoices_insert_guard on public.invoices;
create trigger invoices_insert_guard before insert on public.invoices
  for each row execute function private.invoice_insert_guard();

-- ======================================================================== 2. audit trail
-- actor_id must exist in public.users; a caller without a users row (or SQL/service role)
-- is recorded as 'system' with the raw uid in metadata.
create or replace function private.audit_actor(out actor uuid, out kind text)
language sql stable security definer set search_path = public as $$
  select u.id, case when auth.uid() is null then 'system' when u.id is null then 'system' else 'user' end
  from (select 1) one left join users u on u.id = auth.uid();
$$;
revoke all on function private.audit_actor() from public, anon, authenticated;

create or replace function private.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; diff jsonb; org uuid; target text; a record;
begin
  select * into a from private.audit_actor();
  if tg_op = 'UPDATE' then
    o := to_jsonb(old); n := to_jsonb(new);
    select coalesce(jsonb_object_agg(k, jsonb_build_object('old', o -> k, 'new', n -> k)), '{}'::jsonb) into diff
      from jsonb_object_keys(n) k where k <> 'updated_at' and (o -> k) is distinct from (n -> k);
    if diff = '{}'::jsonb then return null; end if;
    org := coalesce((n ->> 'organization_id')::uuid, case when tg_table_name = 'organizations' then (n ->> 'id')::uuid end);
    target := coalesce(n ->> 'id', n ->> 'user_id');
    insert into audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
      values (org, a.actor, a.kind, tg_table_name || '.update', tg_table_name, target,
              jsonb_build_object('changes', diff, 'via', 'trigger', 'uid', auth.uid()));
  else
    o := to_jsonb(old);
    org := (o ->> 'organization_id')::uuid;
    -- rows removed by deleting the organization itself leave no trail (the trail goes too)
    if org is null or not exists (select 1 from organizations where id = org) then return null; end if;
    insert into audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
      values (org, a.actor, a.kind, tg_table_name || '.delete', tg_table_name, coalesce(o ->> 'id', o ->> 'user_id'),
              jsonb_build_object('row', o, 'via', 'trigger', 'uid', auth.uid()));
  end if;
  return null;
end $$;
revoke all on function private.audit_row_change() from public, anon, authenticated;

-- One entry per statement and organization, so a 5,000-row import is one audit row.
create or replace function private.audit_insert_batch() returns trigger
language plpgsql security definer set search_path = public as $$
declare a record; g record; org uuid; amts jsonb;
begin
  select * into a from private.audit_actor();
  for g in
    select r ->> 'organization_id' org_txt, count(*) n, to_jsonb((array_agg(coalesce(r ->> 'id', r ->> 'user_id')))[1:20]) ids
    from (select to_jsonb(x) r from new_rows x) s
    group by 1
  loop
    org := g.org_txt::uuid;
    if org is null or not exists (select 1 from organizations where id = org) then continue; end if;
    select jsonb_object_agg(cur, total) into amts from (
      select r ->> 'currency' cur, sum(coalesce((r ->> 'amount_minor')::bigint, (r ->> 'total_minor')::bigint)) total
      from (select to_jsonb(x) r from new_rows x) z
      where r ->> 'organization_id' = g.org_txt and r ? 'currency' and (r ? 'amount_minor' or r ? 'total_minor')
      group by 1) t;
    insert into audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
      values (org, a.actor, a.kind, tg_table_name || '.insert', tg_table_name,
              case when g.n = 1 then g.ids ->> 0 end,
              jsonb_strip_nulls(jsonb_build_object('rows', g.n, 'ids', g.ids, 'amounts', amts, 'via', 'trigger', 'uid', auth.uid())));
  end loop;
  return null;
end $$;
revoke all on function private.audit_insert_batch() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['transactions','invoices','invoice_items','payments','financial_accounts','customers','suppliers','organization_members'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit_ins', t);
    execute format('create trigger %I after insert on public.%I referencing new table as new_rows for each statement execute function private.audit_insert_batch()', t || '_audit_ins', t);
    execute format('drop trigger if exists %I on public.%I', t || '_audit_upd_del', t);
    execute format('create trigger %I after update or delete on public.%I for each row execute function private.audit_row_change()', t || '_audit_upd_del', t);
  end loop;
end $$;
drop trigger if exists organizations_audit_upd on public.organizations;
create trigger organizations_audit_upd after update on public.organizations
  for each row execute function private.audit_row_change();

-- ======================================================================== 3. payment reversal
alter table public.payments
  add column if not exists reversed_at timestamptz,
  add column if not exists reversed_by uuid references public.users(id),
  add column if not exists reversal_reason text;
alter table public.payments drop constraint if exists payments_reversal_fields;
alter table public.payments add constraint payments_reversal_fields check (
  (reversed_at is null and reversed_by is null and reversal_reason is null)
  or (reversed_at is not null and reversal_reason is not null and char_length(btrim(reversal_reason)) between 3 and 500));

alter table public.reconciliation_matches drop constraint if exists reconciliation_matches_status_check;
alter table public.reconciliation_matches add constraint reconciliation_matches_status_check
  check (status in ('proposed', 'approved', 'rejected', 'reversed'));

-- Same guarantees as before, now counting only live payments, plus: a payment never changes
-- except to be linked to a bank line once, or to be reversed; a reversed payment is final.
create or replace function private.check_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare inv record; tx record; paid bigint; alloc bigint;
begin
  if tg_op = 'UPDATE' then
    if old.reversed_at is not null then raise exception 'payment is reversed' using errcode = '23514'; end if;
    if (new.id, new.organization_id, new.invoice_id, new.paid_on, new.amount_minor, new.currency, new.created_at)
       is distinct from (old.id, old.organization_id, old.invoice_id, old.paid_on, old.amount_minor, old.currency, old.created_at)
       or (old.transaction_id is not null and new.transaction_id is distinct from old.transaction_id)
       or (new.reversed_at is not null and new.transaction_id is distinct from old.transaction_id) then
      raise exception 'payment is immutable' using errcode = '23514';
    end if;
    if new.reversed_at is not null then return new; end if;
  elsif new.reversed_at is not null or new.reversed_by is not null or new.reversal_reason is not null then
    raise exception 'a new payment cannot be reversed' using errcode = '23514';
  end if;

  select id, organization_id, total_minor, currency, kind, status into inv from invoices where id = new.invoice_id for update;
  if inv.id is null then raise exception 'invoice not found' using errcode = '23503'; end if;
  if inv.organization_id <> new.organization_id then raise exception 'organization mismatch' using errcode = '42501'; end if;
  if inv.status = 'void' then raise exception 'invoice is void' using errcode = '23514'; end if;
  if inv.currency <> new.currency then raise exception 'payment currency must equal invoice currency' using errcode = '23514'; end if;
  select coalesce(sum(amount_minor), 0) into paid from payments where invoice_id = new.invoice_id and id <> new.id and reversed_at is null;
  if paid + new.amount_minor > inv.total_minor then raise exception 'payments exceed invoice total' using errcode = '23514'; end if;
  if new.transaction_id is not null then
    select id, organization_id, amount_minor, currency, direction into tx from transactions where id = new.transaction_id for update;
    if tx.id is null or tx.organization_id <> new.organization_id then raise exception 'transaction not found' using errcode = '23503'; end if;
    if tx.currency <> new.currency then raise exception 'transaction currency must equal invoice currency' using errcode = '23514'; end if;
    if (inv.kind = 'receivable' and tx.direction <> 'inflow') or (inv.kind = 'payable' and tx.direction <> 'outflow') then
      raise exception 'transaction direction does not match invoice kind' using errcode = '23514';
    end if;
    select coalesce(sum(amount_minor), 0) into alloc from payments where transaction_id = new.transaction_id and id <> new.id and reversed_at is null;
    if alloc + new.amount_minor > tx.amount_minor then raise exception 'allocations exceed transaction amount' using errcode = '23514'; end if;
  end if;
  return new;
end $$;

-- Invoice status follows its live payments (the app no longer writes it).
create or replace function private.refresh_invoice_status() returns trigger
language plpgsql security definer set search_path = public as $$
declare total bigint; paid bigint; s invoice_status;
begin
  select total_minor into total from invoices where id = new.invoice_id;
  select coalesce(sum(amount_minor), 0) into paid from payments where invoice_id = new.invoice_id and reversed_at is null;
  s := case when paid >= total then 'paid' when paid > 0 then 'partially_paid' else 'open' end;
  update invoices set status = s, updated_at = now()
    where id = new.invoice_id and status <> 'void' and status <> s and not (status = 'draft' and s = 'open');
  return null;
end $$;
revoke all on function private.refresh_invoice_status() from public, anon, authenticated;
drop trigger if exists payments_refresh_invoice on public.payments;
create trigger payments_refresh_invoice after insert or update on public.payments
  for each row execute function private.refresh_invoice_status();

-- Void: blocked only by live payments, so an invoice whose payments were all reversed can be voided.
create or replace function private.check_invoice_void()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'void' and
     (new.status, new.organization_id, new.kind, new.number, new.customer_id, new.supplier_id, new.issue_date, new.due_date, new.currency,
      new.subtotal_minor, new.tax_minor, new.total_minor, new.external_uuid, new.voided_at, new.voided_by, new.void_reason)
     is distinct from
     (old.status, old.organization_id, old.kind, old.number, old.customer_id, old.supplier_id, old.issue_date, old.due_date, old.currency,
      old.subtotal_minor, old.tax_minor, old.total_minor, old.external_uuid, old.voided_at, old.voided_by, old.void_reason) then
    raise exception 'invoice is void and cannot be changed' using errcode = '23514';
  end if;
  if old.status <> 'void' and new.status = 'void'
     and (old.status not in ('open', 'draft') or exists (select 1 from payments where invoice_id = old.id and reversed_at is null)) then
    raise exception 'invoice has payments' using errcode = '23514';
  end if;
  return new;
end $$;

create or replace function public.reverse_payment(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare p record; inv_id uuid; n_matches int;
begin
  select invoice_id into inv_id from payments where id = p_id;
  if inv_id is null then raise exception 'payment not found' using errcode = '23503'; end if;
  perform 1 from invoices where id = inv_id for update;           -- same lock order as check_payment()
  select * into p from payments where id = p_id for update;
  if not has_org_role(p.organization_id, array['owner','admin','finance_manager']::org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p.reversed_at is not null then raise exception 'payment already reversed' using errcode = '23514'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then raise exception 'reason required' using errcode = '23514'; end if;

  update payments set reversed_at = now(), reversed_by = auth.uid(), reversal_reason = btrim(p_reason) where id = p.id;
  -- the bank line becomes free to match again; the approved match stays as history
  update reconciliation_matches set status = 'reversed', decision_note = left(coalesce(decision_note || ' · ', '') || 'Payment reversed: ' || btrim(p_reason), 500)
    where payment_id = p.id and status = 'approved';
  get diagnostics n_matches = row_count;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (p.organization_id, auth.uid(), 'payment.reversed', 'payments', p.id::text,
            jsonb_build_object('invoice_id', p.invoice_id, 'amount_minor', p.amount_minor, 'currency', p.currency, 'paid_on', p.paid_on,
                               'transaction_id', p.transaction_id, 'reason', btrim(p_reason), 'matches_reversed', n_matches));
end $$;
revoke all on function public.reverse_payment(uuid, text) from public, anon;
grant execute on function public.reverse_payment(uuid, text) to authenticated;

-- ======================================================================== decision functions
-- They now run with owner rights because direct UPDATE was revoked above. Each one loads the
-- record first, checks the caller's role in that record's organization, and touches nothing
-- outside it; check_payment() still guards every payment.
create or replace function public.approve_reconciliation_match(match_id uuid, note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare m record; pay_id uuid;
begin
  select * into m from reconciliation_matches where id = match_id for update;
  if m.id is null then raise exception 'match not found' using errcode = '23503'; end if;
  if not has_org_role(m.organization_id, array['owner','admin','finance_manager']::org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if m.status <> 'proposed' then raise exception 'match already decided' using errcode = '23514'; end if;

  if m.action = 'link_payment' then
    update payments set transaction_id = m.transaction_id
      where id = m.payment_id and organization_id = m.organization_id and transaction_id is null and reversed_at is null
      returning id into pay_id;
    if pay_id is null then raise exception 'payment already linked or missing' using errcode = '23514'; end if;
  else
    insert into payments (organization_id, invoice_id, paid_on, amount_minor, currency, transaction_id)
      select m.organization_id, m.invoice_id, t.booked_on, m.amount_minor, m.currency, m.transaction_id
      from transactions t where t.id = m.transaction_id and t.organization_id = m.organization_id
      returning id into pay_id;
    if pay_id is null then raise exception 'transaction not found' using errcode = '23503'; end if;
  end if;

  update reconciliation_matches set status = 'approved', payment_id = pay_id, decided_by = auth.uid(), decided_at = now(), decision_note = note
    where id = m.id;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (m.organization_id, auth.uid(), 'reconciliation.approved', 'reconciliation_matches', m.id::text,
            jsonb_build_object('transaction_id', m.transaction_id, 'invoice_id', m.invoice_id, 'amount_minor', m.amount_minor, 'action', m.action, 'payment_id', pay_id));
  return pay_id;
end $$;

alter function public.reject_reconciliation_match(uuid, text) security definer;
alter function public.confirm_document_extraction(uuid, invoice_kind, text, text, text, date, date, char, bigint, bigint, text) security definer;
alter function public.reject_document_extraction(uuid, text) security definer;
alter function public.void_invoice(uuid, text) security definer;

