-- MeridianTech — official CBRT (TCMB) indicative exchange rates.
-- Fetched inside the database (http extension) by a pg_cron job, so no API
-- key or service-role credential is needed anywhere. Stored as
-- 1 USD/EUR/GBP = rate TRY using TCMB "ForexBuying" (döviz alış), the rate
-- commonly used for valuation in Turkish bookkeeping.
create extension if not exists http with schema extensions;
create extension if not exists pg_cron;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.fetch_tcmb_rates(from_date date, to_date date)
returns int language plpgsql security definer set search_path = public, extensions as $$
declare
  d date; url text; resp extensions.http_response; doc xml; body text; n int := 0; cur text; r numeric; unit numeric;
begin
  if to_date - from_date > 400 then raise exception 'range too large'; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '20000');
  perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '10000');
  d := from_date;
  while d <= to_date loop
    if extract(isodow from d) < 6 then
      url := case when d = current_date
        then 'https://www.tcmb.gov.tr/kurlar/today.xml'
        else format('https://www.tcmb.gov.tr/kurlar/%s/%s.xml', to_char(d, 'YYYYMM'), to_char(d, 'DDMMYYYY')) end;
      begin
        resp := extensions.http_get(url);
        if resp.status = 200 then
          -- strip the XML declaration / stylesheet PI before casting text to xml
          body := regexp_replace(resp.content, '<\?[^>]*\?>', '', 'g');
          doc := xmlparse(document body);
          -- today.xml carries its own bulletin date; skip if it is not today's bulletin yet
          if d <> to_date((xpath('/Tarih_Date/@Tarih', doc))[1]::text, 'DD.MM.YYYY') then
            d := d + 1; continue;
          end if;
          foreach cur in array array['USD','EUR','GBP'] loop
            r := nullif((xpath(format('/Tarih_Date/Currency[@CurrencyCode="%s"]/ForexBuying/text()', cur), doc))[1]::text, '')::numeric;
            unit := coalesce(nullif((xpath(format('/Tarih_Date/Currency[@CurrencyCode="%s"]/Unit/text()', cur), doc))[1]::text, '')::numeric, 1);
            if r is not null and r > 0 then
              insert into exchange_rates(base, quote, rate, rate_date, source, is_simulated)
              values (cur, 'TRY', r / unit, d, 'TCMB ForexBuying', false)
              on conflict (base, quote, rate_date, source) do update set rate = excluded.rate;
              n := n + 1;
            end if;
          end loop;
        end if;
      exception when others then
        raise warning 'TCMB fetch failed for %: %', d, sqlerrm;
      end;
    end if;
    d := d + 1;
  end loop;
  return n;
end $$;
revoke all on function private.fetch_tcmb_rates(date, date) from public, anon, authenticated;

-- Weekdays 13:00 UTC (16:00 Istanbul), after TCMB publishes at 15:30 local.
-- Re-fetching the last 5 days fills any gaps from a failed run.
select cron.schedule('tcmb-fx-daily', '0 13 * * 1-5', $$select private.fetch_tcmb_rates(current_date - 5, current_date)$$);

-- One-off history backfill: every minute fetch the 15 days before the earliest
-- stored rate until the target date is reached, then the job removes itself.
-- (A single long call exceeds client/statement timeouts.)
create or replace function private.tcmb_backfill_step(target date)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare earliest date; n int;
begin
  select min(rate_date) into earliest from exchange_rates where source = 'TCMB ForexBuying';
  earliest := coalesce(earliest, current_date + 1);
  if earliest <= target then
    perform cron.unschedule('tcmb-fx-backfill');
    return 'done';
  end if;
  n := private.fetch_tcmb_rates(greatest(target, earliest - 15), earliest - 1);
  return format('fetched %s rows before %s', n, earliest);
end $$;
revoke all on function private.tcmb_backfill_step(date) from public, anon, authenticated;
select cron.schedule('tcmb-fx-backfill', '* * * * *', $$select private.tcmb_backfill_step(current_date - 365)$$);
