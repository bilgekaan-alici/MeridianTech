-- MeridianTech — Row Level Security
-- Rule: a user can only see rows of organizations they belong to.
-- Writes to financial data: owner/admin/finance_manager. Members: owner/admin.

alter table public.users enable row level security;
create policy users_self_select on public.users for select using (id = auth.uid());
create policy users_self_update on public.users for update using (id = auth.uid());
create policy users_self_insert on public.users for insert with check (id = auth.uid());

alter table public.roles enable row level security;
create policy roles_read on public.roles for select using (auth.role() = 'authenticated');

alter table public.organizations enable row level security;
create policy org_select on public.organizations for select using (is_org_member(id));
create policy org_insert on public.organizations for insert with check (created_by = auth.uid());
create policy org_update on public.organizations for update using (has_org_role(id, array['owner','admin']::org_role[]));
create policy org_delete on public.organizations for delete using (has_org_role(id, array['owner']::org_role[]));

-- Creator becomes owner automatically.
create or replace function public.handle_new_org() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into organization_members(organization_id, user_id, role) values (new.id, new.created_by, 'owner');
  insert into subscriptions(organization_id) values (new.id);
  insert into audit_logs(organization_id, actor_id, action, target_table, target_id)
    values (new.id, new.created_by, 'organization.created', 'organizations', new.id::text);
  return new;
end $$;
create trigger on_org_created after insert on public.organizations
  for each row execute function public.handle_new_org();

alter table public.organization_members enable row level security;
create policy members_select on public.organization_members for select using (is_org_member(organization_id));
create policy members_manage on public.organization_members for all
  using (has_org_role(organization_id, array['owner','admin']::org_role[]))
  with check (has_org_role(organization_id, array['owner','admin']::org_role[]));

-- Generic policies for tenant-owned financial tables.
do $$
declare t text;
begin
  foreach t in array array[
    'financial_accounts','customers','suppliers','transactions','invoices','invoice_items',
    'payments','imported_files','financial_forecasts','forecast_predictions',
    'risk_events','evidence_records'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select using (is_org_member(organization_id))', t||'_select', t);
    execute format($p$create policy %I on public.%I for insert with check (has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]))$p$, t||'_insert', t);
    execute format($p$create policy %I on public.%I for update using (has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]))$p$, t||'_update', t);
    execute format($p$create policy %I on public.%I for delete using (has_org_role(organization_id, array['owner','admin','finance_manager']::org_role[]))$p$, t||'_delete', t);
  end loop;
end $$;

-- Scenarios & insights: analysts may create too.
do $$
declare t text;
begin
  foreach t in array array['financial_scenarios','ai_insights'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select using (is_org_member(organization_id))', t||'_select', t);
    execute format($p$create policy %I on public.%I for insert with check (has_org_role(organization_id, array['owner','admin','finance_manager','analyst']::org_role[]))$p$, t||'_insert', t);
    execute format($p$create policy %I on public.%I for update using (has_org_role(organization_id, array['owner','admin','finance_manager','analyst']::org_role[]))$p$, t||'_update', t);
    execute format($p$create policy %I on public.%I for delete using (has_org_role(organization_id, array['owner','admin']::org_role[]))$p$, t||'_delete', t);
  end loop;
end $$;

-- Audit log: members read, members append, nobody updates/deletes.
alter table public.audit_logs enable row level security;
create policy audit_select on public.audit_logs for select using (is_org_member(organization_id));
create policy audit_insert on public.audit_logs for insert with check (is_org_member(organization_id) and actor_id = auth.uid());

-- Billing: read for members, writes only via service role (server webhooks).
alter table public.subscriptions enable row level security;
create policy subs_select on public.subscriptions for select using (is_org_member(organization_id));
alter table public.usage_records enable row level security;
create policy usage_select on public.usage_records for select using (is_org_member(organization_id));

-- Reference data: readable by any authenticated user, writable by service role only.
alter table public.exchange_rates enable row level security;
create policy fx_read on public.exchange_rates for select using (auth.role() = 'authenticated');
alter table public.model_versions enable row level security;
create policy mv_read on public.model_versions for select using (auth.role() = 'authenticated');
alter table public.ai_agents enable row level security;
create policy agents_read on public.ai_agents for select using (auth.role() = 'authenticated');

-- Private storage bucket for financial documents: path = <organization_id>/<file>
insert into storage.buckets (id, name, public) values ('financial-documents','financial-documents', false)
  on conflict (id) do nothing;
create policy docs_read on storage.objects for select
  using (bucket_id = 'financial-documents' and is_org_member((storage.foldername(name))[1]::uuid));
create policy docs_write on storage.objects for insert
  with check (bucket_id = 'financial-documents'
              and has_org_role((storage.foldername(name))[1]::uuid, array['owner','admin','finance_manager']::org_role[]));

insert into public.ai_agents(key,name,responsibility,allowed_tools) values
  ('liquidity','Liquidity Agent','Monitors cash position, runway and upcoming shortfalls',array['get_cash_position','get_forecast','get_runway']),
  ('collections','Collections Agent','Analyzes overdue receivables and payment behavior',array['get_receivables_aging','get_customer_payment_stats']),
  ('risk','Risk Agent','Detects abnormal behavior and emerging risks',array['run_risk_engine']),
  ('forecast','Forecast Agent','Produces forecasts and compares to actuals',array['get_forecast','get_forecast_accuracy']),
  ('analyst','Financial Analyst Agent','Executive summaries and Q&A over company data',array['get_cash_position','get_kpis','get_receivables_aging','run_risk_engine']),
  ('scenario','Scenario Agent','Simulates business decisions',array['run_scenario']);
