-- MeridianTech — Voiding invoices.
-- A wrong invoice is voided with a reason, never deleted: the row, who voided it
-- and why stay on record. Void is final, and an invoice with payments cannot be
-- voided. The number and ETTN become usable again so it can be re-entered correctly.

alter table public.invoices
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid references public.users(id),
  add column if not exists void_reason text;

update public.invoices set voided_at = updated_at, void_reason = 'Voided before reasons were recorded'
  where status = 'void' and voided_at is null;

alter table public.invoices add constraint invoices_void_fields check (
  (status = 'void' and voided_at is not null and void_reason is not null and char_length(btrim(void_reason)) between 3 and 500)
  or (status <> 'void' and voided_at is null and voided_by is null and void_reason is null));

-- One live invoice per number; voided ones keep theirs (voided_at tells them apart).
-- Not a partial index: PostgREST upserts can only target a full column list.
alter table public.invoices drop constraint if exists invoices_organization_id_kind_number_key;
alter table public.invoices add constraint invoices_org_kind_number_live_key
  unique nulls not distinct (organization_id, kind, number, voided_at);
drop index if exists public.invoices_org_external_uuid_uq;
create unique index invoices_org_external_uuid_uq on public.invoices (organization_id, external_uuid)
  where external_uuid is not null and voided_at is null;

-- A document whose invoice was voided can be uploaded again (the open-ETTN index ignores 'voided').
alter table public.document_extractions drop constraint if exists document_extractions_status_check;
alter table public.document_extractions add constraint document_extractions_status_check
  check (status in ('needs_review', 'confirmed', 'rejected', 'failed', 'voided'));

-- Holds for every writer, not only the function below. The UPDATE already owns the
-- row lock that private.check_payment() takes, so a concurrent payment cannot slip in.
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
     and (old.status not in ('open', 'draft') or exists (select 1 from payments where invoice_id = old.id)) then
    raise exception 'invoice has payments' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.check_invoice_void() from public, anon, authenticated;

drop trigger if exists invoices_void_guard on public.invoices;
create trigger invoices_void_guard before update on public.invoices
  for each row execute function private.check_invoice_void();

create or replace function public.void_invoice(p_id uuid, p_reason text)
returns void language plpgsql security invoker set search_path = public as $$
declare i record; n_matches int; n_docs int;
begin
  select * into i from invoices where id = p_id for update;
  if i.id is null then raise exception 'invoice not found' using errcode = '23503'; end if;
  if not has_org_role(i.organization_id, array['owner','admin','finance_manager']::org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  if i.status = 'void' then raise exception 'invoice already void' using errcode = '23514'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then raise exception 'reason required' using errcode = '23514'; end if;

  update invoices set status = 'void', voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason), updated_at = now() where id = i.id;

  -- open proposals for this invoice can no longer be approved
  update reconciliation_matches set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = 'Invoice voided'
    where invoice_id = i.id and status = 'proposed';
  get diagnostics n_matches = row_count;
  update document_extractions set status = 'voided' where invoice_id = i.id and status = 'confirmed';
  get diagnostics n_docs = row_count;
  if n_docs > 0 then update imported_files set status = 'parsed' where id = i.imported_file_id and status = 'committed'; end if;

  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (i.organization_id, auth.uid(), 'invoice.voided', 'invoices', i.id::text,
            jsonb_build_object('number', i.number, 'kind', i.kind, 'total_minor', i.total_minor, 'currency', i.currency, 'reason', btrim(p_reason),
                               'previous_status', i.status, 'proposals_rejected', n_matches, 'documents_voided', n_docs));
end $$;
revoke all on function public.void_invoice(uuid, text) from public, anon;
grant execute on function public.void_invoice(uuid, text) to authenticated;
