-- Rows created from an imported file may only point at a file of the same organization.
-- (RLS checks the row's own organization_id; this closes the cross-tenant reference.)
create or replace function private.check_imported_file_org() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.imported_file_id is not null and not exists (
    select 1 from public.imported_files f where f.id = new.imported_file_id and f.organization_id = new.organization_id
  ) then
    raise exception 'imported file belongs to another organization' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function private.check_imported_file_org() from public;

drop trigger if exists transactions_file_org on public.transactions;
create trigger transactions_file_org before insert on public.transactions
  for each row execute function private.check_imported_file_org();
drop trigger if exists invoices_file_org on public.invoices;
create trigger invoices_file_org before insert on public.invoices
  for each row execute function private.check_imported_file_org();

-- A file row records where its object lives; it must stay inside the organization's folder.
alter table public.imported_files drop constraint if exists imported_files_path_in_org;
alter table public.imported_files add constraint imported_files_path_in_org
  check (split_part(storage_path, '/', 1) = organization_id::text);

-- Users may only move a file through its statuses; what it is and where it lives never changes.
revoke update on public.imported_files from authenticated;
grant update (status, row_count, error_summary) on public.imported_files to authenticated;

-- Table-level privileges the API never needs. TRUNCATE in particular is not subject to RLS.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('revoke truncate, references, trigger on public.%I from anon, authenticated', t);
  end loop;
end $$;
alter default privileges for role postgres in schema public revoke truncate, references, trigger on tables from anon, authenticated;
