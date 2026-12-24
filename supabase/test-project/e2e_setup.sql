-- TEST PROJECT ONLY. This is not a migration and must never be run on the live project.
--
-- The signed-in browser tests need confirmed users, but sign-up sends an e-mail and the test project must not send any.
-- This function creates one confirmed user. It works only with the setup secret (web/.env.e2e, not in Git; only its
-- SHA-256 is stored here: put your own in place of the marker below) and only for addresses under e2e.meridian.test, a domain that cannot exist.
create or replace function public.e2e_create_user(p_secret text, p_email text, p_password text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := gen_random_uuid();
begin
  if encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex') <> 'PUT_THE_SHA256_OF_YOUR_SECRET_HERE' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_email !~ '^[a-z0-9-]+@e2e\.meridian\.test$' or length(p_password) < 20 then
    raise exception 'invalid' using errcode = '22023';
  end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', p_email, extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (uid::text, uid, jsonb_build_object('sub', uid::text, 'email', p_email, 'email_verified', true), 'email', now(), now(), now());
  return uid;
end $$;
revoke all on function public.e2e_create_user(text, text, text) from public, authenticated;
grant execute on function public.e2e_create_user(text, text, text) to anon;

-- The code that a password-reset or verification mail would carry, for the challenge of the browser that asked for it.
-- It lets the tests follow such a link although no mail is sent. Same secret, same address limit. p_age makes it old.
create or replace function public.e2e_open_link(p_secret text, p_email text, p_method text, p_challenge text, p_age interval default '0')
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid; code uuid := gen_random_uuid();
begin
  if encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex') <> 'PUT_THE_SHA256_OF_YOUR_SECRET_HERE' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_email !~ '^[a-z0-9-]+@e2e\.meridian\.test$' or p_method not in ('recovery', 'email/signup') then
    raise exception 'invalid' using errcode = '22023';
  end if;
  select u.id into strict uid from auth.users u where u.email = p_email;
  insert into auth.flow_state (id, user_id, auth_code, code_challenge_method, code_challenge, provider_type, provider_access_token, provider_refresh_token, created_at, updated_at, authentication_method, auth_code_issued_at, email_optional)
  values (gen_random_uuid(), uid, code::text, 's256', p_challenge, 'email', '', '', now() - p_age, now() - p_age, p_method, now() - p_age, false);
  return code;
end $$;
revoke all on function public.e2e_open_link(text, text, text, text, interval) from public, authenticated;
grant execute on function public.e2e_open_link(text, text, text, text, interval) to anon;

-- Moves one promise into the past, as if it had been recorded earlier: the application only accepts promises for today or later.
-- Same secret. It exists so that a test can show a promise that was not kept without waiting for days.
create or replace function public.e2e_age_promise(p_secret text, p_id uuid, p_days int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if encode(extensions.digest(coalesce(p_secret, ''), 'sha256'), 'hex') <> 'PUT_THE_SHA256_OF_YOUR_SECRET_HERE' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_days not between 1 and 300 then raise exception 'invalid' using errcode = '22023'; end if;
  update public.payment_promises set promised_on = promised_on - p_days, recorded_on = recorded_on - p_days, created_at = created_at - make_interval(days => p_days) where id = p_id;
end $$;
revoke all on function public.e2e_age_promise(text, uuid, int) from public, authenticated;
grant execute on function public.e2e_age_promise(text, uuid, int) to anon;
