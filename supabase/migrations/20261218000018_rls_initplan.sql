-- RLS performance: auth.uid()/auth.role() are wrapped in (select ...) so Postgres evaluates them once
-- per statement instead of once per row (Supabase lint 0003). Policies are scoped to `authenticated`
-- (they could never match for anon anyway). The two SELECT policies on users are merged into one.
-- Behaviour is unchanged.

alter policy agents_read on public.ai_agents to authenticated using (true);
alter policy fx_read on public.exchange_rates to authenticated using (true);
alter policy mv_read on public.model_versions to authenticated using (true);
alter policy roles_read on public.roles to authenticated using (true);

alter policy audit_insert on public.audit_logs to authenticated
  with check (public.is_org_member(organization_id) and actor_id = (select auth.uid()) and actor_kind = 'user');

alter policy document_extractions_insert on public.document_extractions to authenticated
  with check (
    public.has_org_role(organization_id, array['owner','admin','finance_manager']::public.org_role[])
    and created_by = (select auth.uid())
    and status in ('needs_review', 'failed')
    and exists (select 1 from public.imported_files f
                where f.id = document_extractions.imported_file_id
                  and f.organization_id = document_extractions.organization_id));

alter policy org_insert on public.organizations to authenticated
  with check (created_by = (select auth.uid()));
alter policy org_select on public.organizations to authenticated
  using (public.is_org_member(id) or created_by = (select auth.uid()));

alter policy risk_scans_insert on public.risk_scans to authenticated
  with check (public.has_org_role(organization_id, array['owner','admin','finance_manager']::public.org_role[])
              and created_by = (select auth.uid()));

drop policy users_comember_select on public.users;
alter policy users_self_select on public.users rename to users_select;
alter policy users_select on public.users to authenticated
  using (id = (select auth.uid())
         or exists (select 1 from public.organization_members a
                    join public.organization_members b on a.organization_id = b.organization_id
                    where a.user_id = (select auth.uid()) and b.user_id = users.id));
alter policy users_self_insert on public.users to authenticated
  with check (id = (select auth.uid()));
alter policy users_self_update on public.users to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Signed-out visitors get no table access at all. Four tables created after the earlier revoke
-- still carried the default grant (RLS already returned nothing to them).
revoke all on public.document_extractions, public.organization_invitations,
              public.reconciliation_matches, public.risk_scans from anon;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
