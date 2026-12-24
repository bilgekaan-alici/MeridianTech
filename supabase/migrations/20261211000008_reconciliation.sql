-- MeridianTech — Phase 3: bank transaction ↔ invoice reconciliation.
-- Proposals are stored with their evidence; nothing touches payments until an
-- authorized user approves. Approval is atomic (one SQL function, invoker
-- rights so RLS still applies) and the payments_integrity trigger still runs.

create table if not exists public.reconciliation_matches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null,
  action text not null check (action in ('create_payment', 'link_payment')),
  payment_id uuid references public.payments(id) on delete set null,
  score numeric(4,3) check (score between 0 and 1),
  reasons jsonb not null default '[]',
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected')),
  proposed_by text not null default 'engine' check (proposed_by in ('engine', 'user')),
  engine_version text,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  decided_by uuid references public.users(id),
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) <= 500)
);
-- at most one open/approved match per transaction-invoice pair; rejected ones are history
create unique index if not exists recon_open_pair_uq on public.reconciliation_matches (organization_id, transaction_id, invoice_id)
  where status in ('proposed', 'approved');
create index if not exists recon_org_status on public.reconciliation_matches (organization_id, status, created_at desc);

alter table public.reconciliation_matches enable row level security;
create policy recon_select on public.reconciliation_matches for select using (is_org_member(organization_id));
create policy recon_insert on public.reconciliation_matches for insert
  with check (has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]) and status = 'proposed');
create policy recon_update on public.reconciliation_matches for update
  using (has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]));
grant select, insert, update on public.reconciliation_matches to authenticated;

-- Approve: creates the payment (or links an existing unlinked payment), marks the
-- match approved, refreshes the invoice status and writes an audit entry.
create or replace function public.approve_reconciliation_match(match_id uuid, note text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare m record; pay_id uuid; paid bigint; inv record;
begin
  select * into m from reconciliation_matches where id = match_id for update;
  if m.id is null then raise exception 'match not found' using errcode = '23503'; end if;
  if not has_org_role(m.organization_id, array['owner','admin','finance_manager']::org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if m.status <> 'proposed' then raise exception 'match already decided' using errcode = '23514'; end if;

  if m.action = 'link_payment' then
    update payments set transaction_id = m.transaction_id
      where id = m.payment_id and organization_id = m.organization_id and transaction_id is null
      returning id into pay_id;
    if pay_id is null then raise exception 'payment already linked or missing' using errcode = '23514'; end if;
  else
    insert into payments (organization_id, invoice_id, paid_on, amount_minor, currency, transaction_id)
      select m.organization_id, m.invoice_id, t.booked_on, m.amount_minor, m.currency, m.transaction_id
      from transactions t where t.id = m.transaction_id
      returning id into pay_id;
  end if;

  update reconciliation_matches set status = 'approved', payment_id = pay_id, decided_by = auth.uid(), decided_at = now(), decision_note = note
    where id = m.id;
  select total_minor into inv from invoices where id = m.invoice_id;
  select coalesce(sum(amount_minor), 0) into paid from payments where invoice_id = m.invoice_id;
  update invoices set status = case when paid >= inv.total_minor then 'paid'::invoice_status when paid > 0 then 'partially_paid'::invoice_status else status end,
    updated_at = now() where id = m.invoice_id and status <> 'void';
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (m.organization_id, auth.uid(), 'reconciliation.approved', 'reconciliation_matches', m.id::text,
            jsonb_build_object('transaction_id', m.transaction_id, 'invoice_id', m.invoice_id, 'amount_minor', m.amount_minor, 'action', m.action, 'payment_id', pay_id));
  return pay_id;
end $$;

create or replace function public.reject_reconciliation_match(match_id uuid, note text default null)
returns void language plpgsql security invoker set search_path = public as $$
declare m record;
begin
  select * into m from reconciliation_matches where id = match_id for update;
  if m.id is null then raise exception 'match not found' using errcode = '23503'; end if;
  if not has_org_role(m.organization_id, array['owner','admin','finance_manager']::org_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if m.status <> 'proposed' then raise exception 'match already decided' using errcode = '23514'; end if;
  update reconciliation_matches set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = note where id = m.id;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (m.organization_id, auth.uid(), 'reconciliation.rejected', 'reconciliation_matches', m.id::text,
            jsonb_build_object('transaction_id', m.transaction_id, 'invoice_id', m.invoice_id, 'note', note));
end $$;

revoke all on function public.approve_reconciliation_match(uuid, text), public.reject_reconciliation_match(uuid, text) from public, anon;
grant execute on function public.approve_reconciliation_match(uuid, text), public.reject_reconciliation_match(uuid, text) to authenticated;
