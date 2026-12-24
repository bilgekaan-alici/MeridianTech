-- MeridianTech — restrict SECURITY DEFINER functions exposed via /rest/v1/rpc.
-- Trigger functions need no EXECUTE grant to fire.
revoke execute on function public.handle_new_org() from public, anon, authenticated;
-- RLS helpers: signed-in users need EXECUTE for policies to evaluate; they only
-- reveal the caller's own membership. Anonymous callers get nothing.
revoke execute on function public.is_org_member(uuid) from public, anon;
revoke execute on function public.has_org_role(uuid, org_role[]) from public, anon;
-- Helper created by Supabase's "auto-enable RLS" project option (absent on some projects).
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'rls_auto_enable') then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end $$;
