-- MeridianTech — Shared rate limits.
-- Request limits are counted in the database, so they hold across server instances.

-- ======================================================================== 5. shared rate limits
create table if not exists private.rate_limits (
  user_id uuid not null,
  bucket text not null,
  window_start timestamptz not null,
  hits int not null,
  primary key (user_id, bucket)
);
revoke all on private.rate_limits from public, anon, authenticated;

-- Limits live here, not in the caller, so a client cannot choose its own.
-- Returns 0 when allowed, otherwise the seconds until the window resets.
create or replace function public.consume_rate_limit(p_bucket text)
returns int language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); lim int; win int; r record; t timestamptz := clock_timestamp();
begin
  if uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select l.n, l.w into lim, win from (values ('import', 10, 60), ('documents', 60, 60), ('agents', 20, 60), ('invite', 20, 3600)) l(b, n, w) where l.b = p_bucket;
  if lim is null then raise exception 'unknown bucket' using errcode = '22023'; end if;
  insert into private.rate_limits as rl (user_id, bucket, window_start, hits) values (uid, p_bucket, t, 1)
  on conflict (user_id, bucket) do update set
    window_start = case when rl.window_start + make_interval(secs => win) <= t then t else rl.window_start end,
    hits = case when rl.window_start + make_interval(secs => win) <= t then 1 else rl.hits + 1 end
  returning window_start, hits into r;
  if r.hits > lim then
    return greatest(1, ceil(extract(epoch from (r.window_start + make_interval(secs => win) - t)))::int);
  end if;
  return 0;
end $$;
revoke all on function public.consume_rate_limit(text) from public, anon;
grant execute on function public.consume_rate_limit(text) to authenticated;
