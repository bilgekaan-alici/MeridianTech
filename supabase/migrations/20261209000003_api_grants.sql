-- MeridianTech — explicit Data API grants.
-- Newer Supabase projects may not auto-grant table access to API roles.
-- Grants only open the door; Row Level Security (migration 002) decides which rows.

grant usage on schema public to anon, authenticated;

-- Signed-in users: table privileges, filtered by RLS policies.
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.is_org_member(uuid), public.has_org_role(uuid, org_role[]) to authenticated;

-- Anonymous visitors: no access to any financial table.
revoke all on all tables in schema public from anon;

-- Audit log stays append-only even at the privilege level.
revoke update, delete on public.audit_logs from authenticated;
-- Billing/usage are written only by the server (service role).
revoke insert, update, delete on public.subscriptions, public.usage_records from authenticated;
-- Reference data is read-only for users.
revoke insert, update, delete on public.exchange_rates, public.model_versions, public.ai_agents, public.roles from authenticated;
