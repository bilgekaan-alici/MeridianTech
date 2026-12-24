-- MeridianTech — let the creator read the organization row they just inserted.
-- INSERT ... RETURNING evaluates the SELECT policy before the AFTER trigger
-- creates the owner membership, so is_org_member(id) alone fails.
drop policy org_select on public.organizations;
create policy org_select on public.organizations for select
  using (is_org_member(id) or created_by = auth.uid());
