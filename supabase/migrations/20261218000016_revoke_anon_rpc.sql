-- Supabase grants EXECUTE on new public functions to anon directly (not via PUBLIC).
-- These two only make sense for signed-in members; the role check inside already refuses anon.
revoke execute on function public.record_agent_run(uuid, text, text, jsonb, jsonb, text) from anon;
revoke execute on function public.save_forecast_snapshot(uuid, text, date, text, int, char, jsonb, bigint, jsonb, jsonb, jsonb) from anon;
-- Stop granting EXECUTE on future public functions to anon by default; grant explicitly when needed.
alter default privileges for role postgres in schema public revoke execute on functions from anon;
