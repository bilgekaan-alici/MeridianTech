-- 021: a record may only point at records of its own organization.
-- Found by web/test/db/isolation.test.ts: foreign keys check that the target exists, not whose it is, so a
-- member could link their own invoice, bank line, line item, finding or evidence to another organization's
-- record by its id. Nothing of the other organization could be read or changed that way, but the link is wrong.

-- Trigger arguments are pairs: column, target table.
create or replace function private.check_same_org() returns trigger
language plpgsql security definer set search_path = '' as $$
declare i int := 0; v_id uuid; v_ok boolean; n jsonb := to_jsonb(new);
begin
  while i < tg_nargs loop
    v_id := (n ->> tg_argv[i])::uuid;
    if v_id is not null then
      execute format('select exists (select 1 from public.%I where id = $1 and organization_id = $2)', tg_argv[i + 1]) into v_ok using v_id, new.organization_id;
      if not v_ok then raise exception '% not found in this organization', tg_argv[i] using errcode = '23503'; end if;
    end if;
    i := i + 2;
  end loop;
  return new;
end $$;
revoke all on function private.check_same_org() from public, anon, authenticated;

-- Evidence names its source table in a column.
create or replace function private.check_evidence_source() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ok boolean;
begin
  if new.source_table not in ('transactions', 'invoices', 'payments', 'customers', 'suppliers', 'financial_accounts') then
    -- exchange_rates is shared reference data and has no organization
    if new.source_table = 'exchange_rates' then return new; end if;
    raise exception 'unknown evidence source' using errcode = '23514';
  end if;
  execute format('select exists (select 1 from public.%I where id = $1 and organization_id = $2)', new.source_table) into v_ok using new.source_id, new.organization_id;
  if not v_ok then raise exception 'evidence source not found in this organization' using errcode = '23503'; end if;
  return new;
end $$;
revoke all on function private.check_evidence_source() from public, anon, authenticated;

-- Insert, and update only when a link or the organization itself changes: existing rows are not re-checked.
create trigger invoices_same_org before insert or update of organization_id, customer_id, supplier_id on public.invoices
  for each row execute function private.check_same_org('customer_id', 'customers', 'supplier_id', 'suppliers');
create trigger transactions_same_org before insert or update of organization_id, account_id, customer_id, supplier_id on public.transactions
  for each row execute function private.check_same_org('account_id', 'financial_accounts', 'customer_id', 'customers', 'supplier_id', 'suppliers');
create trigger invoice_items_same_org before insert or update of organization_id, invoice_id on public.invoice_items
  for each row execute function private.check_same_org('invoice_id', 'invoices');
create trigger risk_events_same_org before insert or update of organization_id, scan_id on public.risk_events
  for each row execute function private.check_same_org('scan_id', 'risk_scans');
create trigger evidence_same_org before insert on public.evidence_records
  for each row execute function private.check_same_org('insight_id', 'ai_insights', 'risk_event_id', 'risk_events', 'forecast_id', 'financial_forecasts');
create trigger evidence_source_same_org before insert on public.evidence_records
  for each row execute function private.check_evidence_source();

-- Deleting an organization erases its whole financial history in one call. That stays possible only through the
-- documented deletion process (migration 022), not as a plain API request by one owner.
drop policy if exists org_delete on public.organizations;
revoke delete on public.organizations from authenticated;
