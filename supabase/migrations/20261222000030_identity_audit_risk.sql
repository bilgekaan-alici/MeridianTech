-- 030: who a document belongs to, who wrote an audit entry, and what the risk engine found.
-- Adds functions and two tables, and takes away three direct write permissions the functions replace. No financial record changes.
--  1. A document never joins two companies by name alone. The same tax number decides; otherwise a person does.
--  2. audit_logs is written only by database functions: person and time come from the session, never from the caller, and
--     nobody can change or remove an entry.
--  3. A risk finding is written only by the scan, a decision or a comment only by a person. Every version of a finding is kept.

-- ================================================================ shared
-- Records that are only ever added. They go only when their whole organization is erased (migration 022).
create function private.append_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.organizations where id = old.organization_id) then return old; end if;
  raise exception '% cannot be changed or removed', tg_table_name using errcode = '42501';
end $$;
revoke all on function private.append_only() from public, anon, authenticated;

-- ================================================================ 1. identity of a customer or supplier
-- The same rule as partyKey() in web/src/lib/import/parties.ts: letter case, Turkish letters, spaces and punctuation do not count.
create function private.party_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(nullif(regexp_replace(lower(translate(regexp_replace(normalize(replace(p_name, '₺', ' tl '), NFKD), '[\u0300-\u036f]', '', 'g'), 'Iı', 'ii')), '[^a-z0-9%]+', '', 'g'), ''), btrim(p_name))
$$;
revoke all on function private.party_key(text) from public, anon, authenticated;

-- VKN (10 digits) or TCKN (11 digits): form and check digits only, as in web/src/lib/documents/tr-ids.ts. Not a registry lookup.
create function private.valid_tax_id(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare d int[]; s int := 0; t int; r int;
begin
  if p ~ '^[0-9]{10}$' then
    d := regexp_split_to_array(p, '')::int[];
    for i in 1..9 loop
      t := (d[i] + 10 - i) % 10;
      r := (t * (2 ^ (10 - i))::int) % 9;
      if t <> 0 and r = 0 then r := 9; end if;
      s := s + r;
    end loop;
    return (10 - s % 10) % 10 = d[10];
  elsif p ~ '^[1-9][0-9]{10}$' then
    d := regexp_split_to_array(p, '')::int[];
    t := (((d[1] + d[3] + d[5] + d[7] + d[9]) * 7 - (d[2] + d[4] + d[6] + d[8])) % 10 + 10) % 10;
    select sum(x) into s from unnest(d[1:10]) x;
    return d[10] = t and d[11] = s % 10;
  end if;
  return false;
end $$;
revoke all on function private.valid_tax_id(text) from public, anon, authenticated;

-- Approves a document. The record it belongs to is: the one with the same tax number; else the one the person chose
-- (p_party_id); else a new one, when the person said so (p_new_party) or no record has this name.
-- Refusals: 'party decision required', 'tax id mismatch', 'party name taken'.
create function public.confirm_document(
  p_id uuid, p_kind invoice_kind, p_number text, p_party text, p_party_tax_id text, p_issue date, p_due date, p_currency char(3),
  p_subtotal bigint, p_tax bigint, p_note text default null, p_party_id uuid default null, p_new_party boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare e record; v_table text := case when p_kind = 'receivable' then 'customers' else 'suppliers' end;
  v_tax text := nullif(btrim(p_party_tax_id), ''); v_name text := btrim(p_party); v_same uuid[]; v_named uuid[]; v_party uuid; v_party_tax text; v_basis text; inv_id uuid;
begin
  select * into e from document_extractions where id = p_id for update;
  -- The same answer for a missing document and for another company's one.
  if e.id is null or not has_org_role(e.organization_id, array['owner','admin','finance_manager']::org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  if e.status <> 'needs_review' then raise exception 'extraction already decided' using errcode = '23514'; end if;
  if p_subtotal < 0 or p_tax < 0 or p_subtotal + p_tax <= 0 then raise exception 'invalid amounts' using errcode = '23514'; end if;
  if coalesce(v_name, '') = '' or p_kind is null then raise exception 'party name required' using errcode = '23514'; end if;
  if v_tax is not null and not private.valid_tax_id(v_tax) then raise exception 'invalid tax id' using errcode = '23514'; end if;
  -- Two documents of one new company approved at the same moment must not create it twice.
  perform pg_advisory_xact_lock(hashtext('party:' || e.organization_id::text));

  execute format('select coalesce(array_agg(id) filter (where tax_id = $2), ''{}''), coalesce(array_agg(id) filter (where private.party_key(name) = private.party_key($3)), ''{}'')
                  from public.%I where organization_id = $1', v_table) into v_same, v_named using e.organization_id, v_tax, v_name;
  if p_party_id is not null then
    execute format('select id, tax_id from public.%I where id = $1 and organization_id = $2', v_table) into v_party, v_party_tax using p_party_id, e.organization_id;
    if v_party is null then raise exception 'party not found' using errcode = '23503'; end if;
    if v_tax is not null and ((v_party_tax is not null and v_party_tax <> v_tax) or (cardinality(v_same) > 0 and not v_party = any (v_same))) then
      raise exception 'tax id mismatch' using errcode = '23514';
    end if;
    v_basis := case when v_party = any (v_same) then 'tax_id' else 'chosen' end;
  elsif cardinality(v_same) = 1 then v_party := v_same[1]; v_basis := 'tax_id';
  elsif cardinality(v_same) > 1 or (cardinality(v_named) > 0 and not p_new_party) then
    raise exception 'party decision required' using errcode = '23514';
  else
    execute format('insert into public.%I (organization_id, name, tax_id, default_currency) values ($1, $2, $3, $4) on conflict (organization_id, name) do nothing returning id', v_table)
      into v_party using e.organization_id, v_name, v_tax, p_currency;
    if v_party is null then raise exception 'party name taken' using errcode = '23514'; end if;
    v_basis := 'new';
  end if;
  -- A record without a tax number receives it from the approved document. A number that is there is never replaced.
  if v_tax is not null and v_basis = 'chosen' then
    execute format('update public.%I set tax_id = $1, updated_at = now() where id = $2 and tax_id is null', v_table) using v_tax, v_party;
  end if;

  insert into invoices (organization_id, kind, number, customer_id, supplier_id, issue_date, due_date, currency, subtotal_minor, tax_minor, total_minor, status, imported_file_id, external_uuid)
  values (e.organization_id, p_kind, p_number, case when p_kind = 'receivable' then v_party end, case when p_kind = 'payable' then v_party end,
          p_issue, p_due, p_currency, p_subtotal, p_tax, p_subtotal + p_tax, 'open', e.imported_file_id, e.document_uuid)
  returning id into inv_id;
  update document_extractions set status = 'confirmed', confirmed_kind = p_kind::text, invoice_id = inv_id, decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = e.id;
  update imported_files set status = 'committed', row_count = 1 where id = e.imported_file_id;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (e.organization_id, auth.uid(), 'document.confirmed', 'invoices', inv_id::text,
            jsonb_build_object('extraction_id', e.id, 'format', e.format, 'number', p_number, 'kind', p_kind, 'total_minor', p_subtotal + p_tax, 'edited', (e.extracted ->> 'number') is distinct from p_number,
                               'party', jsonb_build_object('id', v_party, 'basis', v_basis, 'name_on_document', v_name, 'tax_id_on_document', v_tax, 'same_name', to_jsonb(v_named))));
  return inv_id;
end $$;
revoke all on function public.confirm_document(uuid, invoice_kind, text, text, text, date, date, char, bigint, bigint, text, uuid, boolean) from public, anon;
grant execute on function public.confirm_document(uuid, invoice_kind, text, text, text, date, date, char, bigint, bigint, text, uuid, boolean) to authenticated;

-- The old name follows the new rules, so an older version of the app cannot join two companies either.
create or replace function public.confirm_document_extraction(
  p_id uuid, p_kind invoice_kind, p_number text, p_party text, p_party_tax_id text,
  p_issue date, p_due date, p_currency char(3), p_subtotal bigint, p_tax bigint, p_note text default null)
returns uuid language sql security definer set search_path = public as $$
  select public.confirm_document(p_id, p_kind, p_number, p_party, p_party_tax_id, p_issue, p_due, p_currency, p_subtotal, p_tax, p_note, null, false)
$$;

-- ================================================================ 2. audit entries
-- What the application may report, who may report it, and the record it must be about. The caller gives neither person nor
-- time. The database cannot see a download or an export itself, so 'via' says that the application reported it.
create function public.record_audit_event(p_org uuid, p_action text, p_target uuid default null, p_details jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_roles org_role[]; v_table text; v_ok boolean; v_writer org_role[] := array['owner','admin','finance_manager'];
begin
  select r.roles, r.tab into v_roles, v_table from (values
    ('account.created', v_writer, 'financial_accounts'), ('account.updated', v_writer, 'financial_accounts'), ('invoice.created', v_writer, 'invoices'), ('payment.recorded', v_writer, 'invoices'),
    ('document.uploaded', v_writer, 'document_extractions'), ('document.upload_rejected', v_writer, null), ('invoices.imported', v_writer, 'imported_files'), ('transactions.imported', v_writer, 'imported_files'),
    ('reconciliation.proposed', v_writer, null), ('scenario.created', v_writer || 'analyst'::org_role, 'financial_scenarios'), ('scenario.updated', v_writer || 'analyst'::org_role, 'financial_scenarios'),
    ('scenario.deleted', array['owner','admin']::org_role[], 'financial_scenarios'), ('organization.tax_id_updated', array['owner','admin']::org_role[], 'organizations'),
    ('data.exported', null, null), ('file.downloaded', null, 'imported_files'),
    ('user.password_changed', null, 'users'), ('user.mfa_enabled', null, 'users'), ('user.mfa_disabled', null, 'users'), ('user.sessions_revoked', null, 'users')
  ) r(action, roles, tab) where r.action = p_action;
  if not found then raise exception 'unknown audit action' using errcode = '42501'; end if;
  if p_action = 'data.exported' and coalesce(p_details ->> 'scope', '') <> 'me' then v_roles := array['owner','admin']::org_role[]; end if;
  if uid is null or not is_org_member(p_org) or (v_roles is not null and not has_org_role(p_org, v_roles)) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_details is null or jsonb_typeof(p_details) <> 'object' or octet_length(p_details::text) > 8000 then raise exception 'invalid details' using errcode = '22023'; end if;

  if v_table = 'users' then p_target := uid;
  elsif v_table = 'organizations' then p_target := p_org;
  elsif v_table is null then p_target := null;
  else
    -- A deleted scenario must be gone; every other record must be there, and a reviewed upload must be the person's own (an imported file may be one that a colleague stored before).
    execute format('select exists (select 1 from public.%I x where x.id = $1 and x.organization_id = $2 %s)', v_table,
      case when p_action = 'document.uploaded' then 'and x.created_by = $3' else 'and $3 is not null' end)
      into v_ok using p_target, p_org, uid;
    if p_target is null or v_ok = (p_action = 'scenario.deleted') then raise exception 'record not found' using errcode = '23503'; end if;
  end if;
  if p_action in ('user.mfa_enabled', 'user.mfa_disabled') and not exists (select 1 from auth.mfa_factors f where f.user_id = uid and f.status = 'verified') then
    raise exception 'no second factor' using errcode = '23514';
  end if;
  insert into audit_logs (organization_id, actor_id, actor_kind, action, target_table, target_id, metadata)
    values (p_org, uid, 'user', p_action, v_table, p_target::text, p_details || jsonb_build_object('via', 'app'));
end $$;
revoke all on function public.record_audit_event(uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.record_audit_event(uuid, text, uuid, jsonb) to authenticated;

drop policy audit_insert on public.audit_logs;
revoke insert, update, delete, truncate on public.audit_logs from anon, authenticated, service_role;
grant insert on public.audit_logs to service_role;
create trigger audit_logs_append_only before update or delete on public.audit_logs for each row execute function private.append_only();

-- ================================================================ 3. risk findings
-- Every version of what the engine found, as it was found.
create table public.risk_findings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  risk_event_id uuid not null references public.risk_events(id) on delete cascade,
  scan_id uuid references public.risk_scans(id),
  engine_version text not null,
  content jsonb not null,
  found_at timestamptz not null default now()
);
create index risk_findings_event on public.risk_findings (risk_event_id, found_at desc);
create index risk_findings_org on public.risk_findings (organization_id);
create index risk_findings_scan on public.risk_findings (scan_id);
-- What people decided or wrote about it.
create table public.risk_notes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  risk_event_id uuid not null references public.risk_events(id) on delete cascade,
  author_id uuid references public.users(id),
  kind text not null check (kind in ('decision', 'comment')),
  status risk_status,
  body text check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  check (case when kind = 'decision' then status is not null else body is not null and status is null end)
);
create index risk_notes_event on public.risk_notes (risk_event_id, created_at desc);
create index risk_notes_org on public.risk_notes (organization_id);
create index risk_notes_author on public.risk_notes (author_id);

alter table public.risk_findings enable row level security;
alter table public.risk_notes enable row level security;
create policy risk_findings_select on public.risk_findings for select to authenticated using (public.is_org_member(organization_id));
create policy risk_notes_select on public.risk_notes for select to authenticated using (public.is_org_member(organization_id));
revoke all on public.risk_findings, public.risk_notes from anon, authenticated;
grant select on public.risk_findings, public.risk_notes to authenticated;
create trigger risk_findings_append_only before update or delete on public.risk_findings for each row execute function private.append_only();
create trigger risk_notes_append_only before update or delete on public.risk_notes for each row execute function private.append_only();

create function private.risk_content(r public.risk_events) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('rule_key', r.rule_key, 'title', r.title, 'title_key', r.title_key, 'title_params', r.title_params, 'severity', r.severity, 'confidence', r.confidence,
    'impact_minor', r.impact_minor, 'explanation', r.explanation, 'mitigation', r.mitigation, 'method', r.method)
$$;
revoke all on function private.risk_content(public.risk_events) from public, anon, authenticated;

-- What is stored today becomes the first kept version and the first decision.
insert into public.risk_findings (organization_id, risk_event_id, scan_id, engine_version, content, found_at)
  select r.organization_id, r.id, r.scan_id, coalesce(s.engine_version, 'unknown'), private.risk_content(r), r.last_seen_at from public.risk_events r left join public.risk_scans s on s.id = r.scan_id;
insert into public.risk_notes (organization_id, risk_event_id, author_id, kind, status, body, created_at)
  select organization_id, id, reviewed_by, 'decision', status, nullif(review_note, ''), reviewed_at from public.risk_events where reviewed_at is not null;

-- The result of one scan, in one transaction. A person's decision stays; a risk marked as handled that is found again is open again.
create function public.record_risk_scan(p_org uuid, p_as_of date, p_engine text, p_score int, p_risks jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); v_scan uuid; it jsonb; ev jsonb; r risk_events; v_id uuid; v_new boolean; v_content jsonb; v_seen uuid[] := '{}';
  n_new int := 0; n_upd int := 0; n_ev int := 0; n_gone int; n int;
begin
  if uid is null or not has_org_role(p_org, array['owner','admin','finance_manager']::org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_risks is null or jsonb_typeof(p_risks) <> 'array' or jsonb_array_length(p_risks) > 1000 or p_as_of is null or coalesce(p_engine, '') !~ '^[a-z0-9.-]{1,60}$' then raise exception 'invalid scan' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('risk-scan:' || p_org::text));
  insert into risk_scans (organization_id, as_of, engine_version, risk_count, score, created_by) values (p_org, p_as_of, p_engine, jsonb_array_length(p_risks), p_score, uid) returning id into v_scan;
  for it in select value from jsonb_array_elements(p_risks) loop
    if coalesce(it ->> 'fingerprint', '') = '' then raise exception 'invalid scan' using errcode = '22023'; end if;
    insert into risk_events as x (organization_id, fingerprint, rule_key, title, title_key, title_params, severity, confidence, impact_minor, explanation, mitigation, method, scan_id, last_seen_at, status, detected_at)
      values (p_org, it ->> 'fingerprint', it ->> 'rule_key', it ->> 'title', it ->> 'title_key', coalesce(it -> 'title_params', '{}'), (it ->> 'severity')::risk_severity, (it ->> 'confidence')::numeric,
              (it ->> 'impact_minor')::bigint, it ->> 'explanation', it ->> 'mitigation', it ->> 'method', v_scan, now(), 'open', now())
      on conflict (organization_id, fingerprint) do update set rule_key = excluded.rule_key, title = excluded.title, title_key = excluded.title_key, title_params = excluded.title_params, severity = excluded.severity,
        confidence = excluded.confidence, impact_minor = excluded.impact_minor, explanation = excluded.explanation, mitigation = excluded.mitigation, method = excluded.method, scan_id = excluded.scan_id,
        last_seen_at = excluded.last_seen_at, resolved_at = null, status = case when x.status = 'mitigated' then 'open'::risk_status else x.status end
      where not x.id = any (v_seen)
      returning x.id, (x.xmax = 0) into v_id, v_new;
    if v_id is null then continue; end if; -- the same subject twice in one scan: the first, more severe one stays
    v_seen := v_seen || v_id;
    if v_new then n_new := n_new + 1; else n_upd := n_upd + 1; end if;
    select * into r from risk_events where id = v_id;
    v_content := private.risk_content(r);
    if v_content is distinct from (select f.content from risk_findings f where f.risk_event_id = v_id order by f.found_at desc, f.id desc limit 1) then
      insert into risk_findings (organization_id, risk_event_id, scan_id, engine_version, content, found_at) values (p_org, v_id, v_scan, p_engine, v_content, clock_timestamp());
    end if;
    -- Evidence is added, never replaced; a row that is not this organization's is left out.
    for ev in select value from jsonb_array_elements(coalesce(it -> 'evidence', '[]')) loop
      insert into evidence_records (organization_id, risk_event_id, source_table, source_id, label, detail, calculation_method, assumptions, result)
        select p_org, v_id, v.source_table, v.source_id, v.label, v.detail, coalesce(r.method, r.rule_key), '{}', jsonb_build_object('severity', r.severity, 'impact_minor', r.impact_minor, 'engine', p_engine, 'scan_id', v_scan)
        from private.verified_evidence(p_org, jsonb_build_array(ev)) v on conflict (risk_event_id, source_table, source_id) do nothing;
      get diagnostics n = row_count; n_ev := n_ev + n;
    end loop;
    v_id := null;
  end loop;
  update risk_events set resolved_at = now() where organization_id = p_org and fingerprint is not null and resolved_at is null and not id = any (v_seen);
  get diagnostics n_gone = row_count;
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (p_org, uid, 'risk.scan', 'risk_scans', v_scan::text, jsonb_build_object('engine', p_engine, 'detected', jsonb_array_length(p_risks), 'created', n_new, 'updated', n_upd, 'no_longer_detected', n_gone, 'evidence', n_ev));
  return jsonb_build_object('scan', v_scan, 'created', n_new, 'updated', n_upd, 'gone', n_gone, 'evidence', n_ev);
end $$;

-- A decision (owner, administrator, finance manager) or a comment (also analysts). Neither touches what the engine found.
create function public.review_risk(p_id uuid, p_status risk_status, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_rule text; v_note text := nullif(btrim(p_note), '');
begin
  select organization_id, rule_key into v_org, v_rule from risk_events where id = p_id for update;
  if v_org is null or not has_org_role(v_org, array['owner','admin','finance_manager']::org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_status is null then raise exception 'status required' using errcode = '22023'; end if;
  update risk_events set status = p_status, review_note = v_note, reviewed_by = auth.uid(), reviewed_at = now() where id = p_id;
  insert into risk_notes (organization_id, risk_event_id, author_id, kind, status, body) values (v_org, p_id, auth.uid(), 'decision', p_status, v_note);
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id, metadata)
    values (v_org, auth.uid(), 'risk.reviewed', 'risk_events', p_id::text, jsonb_build_object('status', p_status, 'rule', v_rule, 'note', v_note));
end $$;
create function public.comment_risk(p_id uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare v_org uuid;
begin
  select organization_id into v_org from risk_events where id = p_id;
  if v_org is null or not has_org_role(v_org, array['owner','admin','finance_manager','analyst']::org_role[]) then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into risk_notes (organization_id, risk_event_id, author_id, kind, body) values (v_org, p_id, auth.uid(), 'comment', btrim(p_body));
  insert into audit_logs (organization_id, actor_id, action, target_table, target_id) values (v_org, auth.uid(), 'risk.commented', 'risk_events', p_id::text);
end $$;
revoke all on function public.record_risk_scan(uuid, date, text, int, jsonb), public.review_risk(uuid, risk_status, text), public.comment_risk(uuid, text) from public, anon;
grant execute on function public.record_risk_scan(uuid, date, text, int, jsonb), public.review_risk(uuid, risk_status, text), public.comment_risk(uuid, text) to authenticated;

-- From here on nobody writes a finding or its evidence directly.
revoke insert, update, delete on public.risk_events, public.risk_scans, public.evidence_records from anon, authenticated;
