-- MeridianTech — Phase 5: document intelligence (UBL-TR e-Fatura / e-Arşiv XML).
-- An extraction is a claim read from a file. It becomes an invoice only when an
-- authorized user confirms it; confirmation is atomic and audited.

-- ---------------------------------------------------------------- tax identifiers
alter table public.organizations add column if not exists tax_id text check (tax_id ~ '^[0-9]{10,11}$');
alter table public.customers add column if not exists tax_id text check (tax_id ~ '^[0-9]{10,11}$');
alter table public.suppliers add column if not exists tax_id text check (tax_id ~ '^[0-9]{10,11}$');
create unique index if not exists customers_org_tax_id_uq on public.customers (organization_id, tax_id) where tax_id is not null;
create unique index if not exists suppliers_org_tax_id_uq on public.suppliers (organization_id, tax_id) where tax_id is not null;

-- ETTN (e-invoice UUID): the same e-invoice can never become two invoices
alter table public.invoices add column if not exists external_uuid uuid;
create unique index if not exists invoices_org_external_uuid_uq on public.invoices (organization_id, external_uuid) where external_uuid is not null;

-- ---------------------------------------------------------------- private storage limits
update storage.buckets
   set public = false,
       file_size_limit = 10485760,
       allowed_mime_types = array['application/xml', 'text/xml', 'application/pdf', 'text/csv',
                                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel']
 where id = 'financial-documents';

-- ---------------------------------------------------------------- extractions
create table if not exists public.document_extractions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  imported_file_id uuid not null references public.imported_files(id) on delete cascade,
  format text not null check (format in ('ubl-tr', 'pdf')),
  parser_version text not null,
  status text not null default 'needs_review' check (status in ('needs_review', 'confirmed', 'rejected', 'failed')),
  error_code text,
  document_number text check (char_length(document_number) <= 100),
  document_uuid uuid,
  suggested_kind text check (suggested_kind in ('receivable', 'payable')),
  suggestion_basis text check (suggestion_basis in ('tax_id', 'name')),
  extracted jsonb not null default '{}',
  issues jsonb not null default '[]',
  confirmed_kind text check (confirmed_kind in ('receivable', 'payable')),
  invoice_id uuid references public.invoices(id) on delete set null,
  created_by uuid references public.users(id),
  created_at timestamptz not null default now(),
  decided_by uuid references public.users(id),
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) <= 500)
);
create index if not exists document_extractions_org on public.document_extractions (organization_id, created_at desc);
create unique index if not exists document_extractions_open_uuid_uq on public.document_extractions (organization_id, document_uuid)
  where document_uuid is not null and status in ('needs_review', 'confirmed');

alter table public.document_extractions enable row level security;
create policy document_extractions_select on public.document_extractions for select using (is_org_member(organization_id));
create policy document_extractions_insert on public.document_extractions for insert
  with check (has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]) and created_by = auth.uid() and status in ('needs_review', 'failed'));
create policy document_extractions_update on public.document_extractions for update
  using (has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]));
grant select, insert, update on public.document_extractions to authenticated;

-- ---------------------------------------------------------------- confirm / reject
create or replace function public.confirm_document_extraction(
  p_id uuid, p_kind invoice_kind, p_number text, p_party text, p_party_tax_id text,
  p_issue date, p_due date, p_currency char(3), p_subtotal bigint, p_tax bigint, p_note text default null)
returns uuid language plpgsql security invoker set search_path = public as $$
declare e record; party_id uuid; inv_id uuid;
begin
  select * into e from document_extractions where id = p_id for update;
  if e.id is null then raise exception 'extraction not found' using errcode = '23503'; end if;
  if not has_org_role(e.organization_id, array['owner','admin','finance_manager']::org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  if e.status <> 'needs_review' then raise exception 'extraction already decided' using errcode = '23514'; end if;
  if p_subtotal < 0 or p_tax < 0 or p_subtotal + p_tax <= 0 then raise exception 'invalid amounts' using errcode = '23514'; end if;

  if p_kind = 'receivable' then
    select id into party_id from customers where organization_id = e.organization_id
      and ((p_party_tax_id is not null and tax_id = p_party_tax_id) or lower(name) = lower(p_party))
      order by (tax_id is not distinct from p_party_tax_id) desc limit 1;
    if party_id is null then
      insert into customers (organization_id, name, tax_id, default_currency) values (e.organization_id, p_party, p_party_tax_id, p_currency) returning id into party_id;
    elsif p_party_tax_id is not null then
      update customers set tax_id = p_party_tax_id where id = party_id and tax_id is null;
    end if;
  else
    select id into party_id from suppliers where organization_id = e.organization_id
      and ((p_party_tax_id is not null and tax_id = p_party_tax_id) or lower(name) = lower(p_party))
      order by (tax_id is not distinct from p_party_tax_id) desc limit 1;
    if party_id is null then
      insert into suppliers (organization_id, name, tax_id, default_currency) values (e.organization_id, p_party, p_party_tax_id, p_currency) returning id into party_id;
    elsif p_party_tax_id is not null then
      update suppliers set tax_id = p_party_tax_id where id = party_id and tax_id is null;
    end if;
  end if;

  insert into invoices (organization_id, kind, number, customer_id, supplier_id, issue_date, due_date, currency,
                        subtotal_minor, tax_minor, total_minor, status, imported_file_id, external_uuid)
  values (e.organization_id, p_kind, p_number,
          case when p_kind = 'receivable' then party_id end, case when p_kind = 'payable' then party_id end,
          p_issue, p_due, p_currency, p_subtotal, p_tax, p_subtotal + p_tax, 'open', e.imported_file_id, e.document_uuid)
  returning id into inv_id;

  update document_extractions set status = 'confirmed', confirmed_kind = p_kind::text, invoice_id = inv_id,
         decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = e.id;
  update imported_files set status = 'committed', row_count = 1 where id = e.imported_file_id;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (e.organization_id, auth.uid(), 'document.confirmed', 'invoices', inv_id::text,
            jsonb_build_object('extraction_id', e.id, 'format', e.format, 'number', p_number, 'kind', p_kind, 'total_minor', p_subtotal + p_tax,
                               'edited', (e.extracted->>'number') is distinct from p_number));
  return inv_id;
end $$;

create or replace function public.reject_document_extraction(p_id uuid, p_note text default null)
returns void language plpgsql security invoker set search_path = public as $$
declare e record;
begin
  select * into e from document_extractions where id = p_id for update;
  if e.id is null then raise exception 'extraction not found' using errcode = '23503'; end if;
  if not has_org_role(e.organization_id, array['owner','admin','finance_manager']::org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  if e.status <> 'needs_review' then raise exception 'extraction already decided' using errcode = '23514'; end if;
  update document_extractions set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = e.id;
  update imported_files set status = 'parsed' where id = e.imported_file_id and status = 'needs_review';
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (e.organization_id, auth.uid(), 'document.rejected', 'document_extractions', e.id::text, jsonb_build_object('note', p_note, 'number', e.document_number));
end $$;

revoke all on function public.confirm_document_extraction(uuid, invoice_kind, text, text, text, date, date, char, bigint, bigint, text),
                       public.reject_document_extraction(uuid, text) from public, anon;
grant execute on function public.confirm_document_extraction(uuid, invoice_kind, text, text, text, date, date, char, bigint, bigint, text),
                          public.reject_document_extraction(uuid, text) to authenticated;
