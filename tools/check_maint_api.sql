-- tools/check_maint_api.sql — the maintainer API's keys (0129): minted by an
-- administrator for named stations and shown once, checked by their hash; a
-- key sees only its own stations; writes only when it may, only for its own
-- stations, within its day, and changes only what it sent in itself; every
-- write attributed maint:<label>; the council's contacts neither read nor
-- changed; every call logged, refusals included; nothing open to a browser.
--
-- Run after every migration and stations.json, as the CI job does:
--
--   psql -v ON_ERROR_STOP=1 -f tools/check_maint_api.sql
--
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

create temporary table _check (ord serial, name text, ok boolean, note text) on commit drop;

create or replace function pg_temp.check_that(p_name text, p_ok boolean, p_note text default '')
returns void language sql as $$
  insert into _check (name, ok, note) values (p_name, coalesce(p_ok, false), p_note);
$$;

-- The SQLSTATE a statement ends with, or 'ok'.
create or replace function pg_temp.state_of(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- As a browser role would: 'ok' or the SQLSTATE, rolled back either way.
create or replace function pg_temp.as_role(p_role text, p_claims text, p_sql text)
returns text language plpgsql as $$
begin
  begin
    execute pg_catalog.format('set local role %I', p_role);
    perform pg_catalog.set_config('request.jwt.claims', p_claims, true);
    execute p_sql;
    raise exception using errcode = 'MNRLB', message = 'ok';
  exception
    when sqlstate 'MNRLB' then return 'ok';
    when others then return sqlstate;
  end;
end;
$$;

create or replace function pg_temp.as_admin(p_sql text)
returns jsonb language plpgsql as $$
declare
  v jsonb;
begin
  perform pg_catalog.set_config('request.jwt.claims',
    '{"role":"authenticated","email":"maint-admin@example.test","sub":"00000000-0000-4000-8000-0000000c1f02"}', true);
  execute p_sql into v;
  perform pg_catalog.set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  perform pg_catalog.set_config('request.jwt.claims', '', true);
  return pg_catalog.jsonb_build_object('error', sqlstate, 'message', sqlerrm);
end;
$$;

-- The Worker's calls arrive as service_role, which is what lets save_* run.
create or replace function pg_temp.as_worker(p_sql text)
returns jsonb language plpgsql as $$
declare
  v jsonb;
begin
  perform pg_catalog.set_config('role', 'service_role', true);
  perform pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);
  execute p_sql into v;
  perform pg_catalog.set_config('role', 'none', true);
  perform pg_catalog.set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  perform pg_catalog.set_config('role', 'none', true);
  perform pg_catalog.set_config('request.jwt.claims', '', true);
  return pg_catalog.jsonb_build_object('error', sqlstate, 'message', sqlerrm);
end;
$$;

create or replace function pg_temp.hash(p_token text)
returns text language sql as $$
  select encode(sha256(convert_to(p_token, 'utf8')), 'hex');
$$;

-- ── Fixtures ─────────────────────────────────────────────────────────────────

insert into meganet.rm_system (id, ord, name)
values (-986, -986, 'check_maint_api placeholder')
on conflict (id) do nothing;

insert into meganet.station (id, ord, name, station_number, rm_system_id, lat, lon, inspection_config_key) values
  ('_check_mt_a', -991, 'Check Maint A', '998381', -986, -31.5, 161.0, 'alert'),
  ('_check_mt_b', -992, 'Check Maint B', '998382', -986, -31.6, 161.1, 'alert'),
  ('_check_mt_x', -993, 'Check Maint X', '998383', -986, -31.7, 161.2, 'alert')
on conflict (id) do nothing;

insert into meganet.editor_allow (entry, note) values
  ('maint-editor@example.test', 'check_maint_api — rolled back'),
  ('maint-admin@example.test',  'check_maint_api — rolled back')
on conflict (entry) do nothing;

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-0000000c1f01', 'maint-editor@example.test', now()),
  ('00000000-0000-4000-8000-0000000c1f02', 'maint-admin@example.test', now())
on conflict (id) do nothing;
update meganet.app_user set role = 'admin' where id = '00000000-0000-4000-8000-0000000c1f02';

-- A visit an editor typed into the app, at a station the key is for, and one
-- at a station it is not for; and a maintenance record with council contacts.
insert into meganet.inspection (id, station_id, config_key, inspected_on, remarks, updated_by) values
  ('00000000-0000-4000-8000-00000000a001', '_check_mt_a', 'alert', '2026-01-10', 'typed in the app', 'maint-editor@example.test'),
  ('00000000-0000-4000-8000-00000000a002', '_check_mt_x', 'alert', '2026-01-11', 'somebody else''s station', 'maint-editor@example.test');
insert into meganet.maintenance_activity (id, station_id, visited_on, council_contact_name, council_contact_email, council_contact_phone, remarks)
values ('00000000-0000-4000-8000-00000000b001', '_check_mt_a', '2026-01-12', 'A Council Officer', 'officer@example.test', '07 0000 0000', 'gauge boards cleaned');

create temporary table _keys (k text primary key, kv jsonb) on commit drop;
insert into _keys values
  ('ro',   pg_temp.as_admin($q$select meganet.admin_create_maint_token('Check Read Only', array['_check_mt_a'])$q$)),
  ('rw',   pg_temp.as_admin($q$select meganet.admin_create_maint_token('Check Writer', array['_check_mt_a', '998382'], true, 3)$q$)),
  ('rw2',  pg_temp.as_admin($q$select meganet.admin_create_maint_token('Check Other Writer', array['_check_mt_a'], true)$q$));

-- ── Checks ───────────────────────────────────────────────────────────────────

do $$
declare
  ro    jsonb := (select kv from _keys where k = 'ro');
  rw    jsonb := (select kv from _keys where k = 'rw');
  rw2   jsonb := (select kv from _keys where k = 'rw2');
  rid   bigint := (ro ->> 'id')::bigint;
  wid   bigint := (rw ->> 'id')::bigint;
  w2id  bigint := (rw2 ->> 'id')::bigint;
  v     jsonb;
  ins   jsonb;
  mnt   jsonb;
  f     text;
begin
  perform pg_temp.check_that('schema_version is at least 129',
    (select value::integer >= 129 from meganet.app_meta where key = 'schema_version'));
  perform pg_temp.check_that('all four tables have RLS on',
    (select bool_and(relrowsecurity) from pg_catalog.pg_class
      where oid in (to_regclass('meganet.maint_token'), to_regclass('meganet.maint_token_station'),
                    to_regclass('meganet.maint_record'), to_regclass('meganet.maint_api_log'))));

  -- Minting
  perform pg_temp.check_that('a minted key starts fnm_ and is 68 characters',
    rw ->> 'token' ~ '^fnm_[0-9a-f]{64}$', rw::text);
  perform pg_temp.check_that('only its hash is kept',
    (select token_hash = pg_temp.hash(rw ->> 'token') from meganet.maint_token where id = wid)
    and not exists (select 1 from meganet.maint_token where token_hash = rw ->> 'token'));
  perform pg_temp.check_that('a Bureau number names a station too',
    (select array_agg(station_id order by station_id) from meganet.maint_token_station where token_id = wid)
      = array['_check_mt_a', '_check_mt_b'], rw::text);
  perform pg_temp.check_that('a key minted with no write flag reads only',
    (select not can_write from meganet.maint_token where id = rid));
  v := pg_temp.as_admin($q$select meganet.admin_create_maint_token('Check Nowhere', array['no_such_station_zz'])$q$);
  perform pg_temp.check_that('an unknown station is named, not dropped',
    v ->> 'error' = '22023' and v ->> 'message' like '%no_such_station_zz%', v::text);
  v := pg_temp.as_admin($q$select meganet.admin_create_maint_token('Check Empty', array[]::text[])$q$);
  perform pg_temp.check_that('a key needs a station', v ->> 'error' = '22023', v::text);
  v := pg_temp.as_admin($q$select meganet.admin_create_maint_token('check writer', array['_check_mt_a'])$q$);
  perform pg_temp.check_that('two live keys cannot share a label', v ->> 'error' = '23505', v::text);
  perform pg_temp.check_that('an editor who is not an administrator cannot mint one',
    pg_temp.as_role('authenticated',
      '{"role":"authenticated","email":"maint-editor@example.test","sub":"00000000-0000-4000-8000-0000000c1f01"}',
      $q$select meganet.admin_create_maint_token('Check Sneaky', array['_check_mt_a'])$q$) <> 'ok');

  -- Nothing of it open to a browser
  foreach f in array array[
      'select meganet.maint_check(''x'')', 'select meganet.maint_stations(1)',
      'select meganet.maint_inspection(1, gen_random_uuid())',
      'select meganet.maint_save_inspection(1, ''{}''::jsonb)',
      'select meganet.maint_as(''x'')', 'select * from meganet.maint_token',
      'select * from meganet.maint_api_log'] loop
    perform pg_temp.check_that('anon is refused: ' || f, pg_temp.as_role('anon', '{"role":"anon"}', f) = '42501');
    perform pg_temp.check_that('an editor is refused: ' || f, pg_temp.as_role('authenticated',
      '{"role":"authenticated","email":"maint-editor@example.test","sub":"00000000-0000-4000-8000-0000000c1f01"}', f) = '42501');
  end loop;

  -- Who is this key
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_check(%L)', pg_temp.hash(rw ->> 'token')));
  perform pg_temp.check_that('a key is found by its hash, with what it may do',
    (v ->> 'id')::bigint = wid and (v ->> 'can_write')::boolean and (v ->> 'stations')::int = 2, v::text);
  perform pg_temp.check_that('a key is not found by itself',
    pg_temp.as_worker(pg_catalog.format('select meganet.maint_check(%L)', rw ->> 'token')) is null);

  -- Reading: scope
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_stations(%s)', rid));
  perform pg_temp.check_that('a key lists only its own stations',
    jsonb_array_length(v) = 1 and v -> 0 ->> 'id' = '_check_mt_a', v::text);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_inspections(%s, %L)', rid, '_check_mt_a'));
  perform pg_temp.check_that('it reads its station''s visits',
    jsonb_array_length(v) = 1 and v -> 0 ->> 'remarks' = 'typed in the app', v::text);
  perform pg_temp.check_that('another station''s visits are nothing to it',
    pg_temp.as_worker(pg_catalog.format('select meganet.maint_inspections(%s, %L)', rid, '_check_mt_x')) is null);
  perform pg_temp.check_that('another station''s visit is nothing to it, even by id',
    pg_temp.as_worker(pg_catalog.format('select meganet.maint_inspection(%s, %L)', rid, '00000000-0000-4000-8000-00000000a002')) is null);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_inspection(%s, %L)', rid, '00000000-0000-4000-8000-00000000a001'));
  perform pg_temp.check_that('its own station''s visit comes whole, with its measurements',
    v ->> 'id' = '00000000-0000-4000-8000-00000000a001' and v ? 'measurements' and v ? 'serials'
    and not (v ->> 'sent_by_this_key')::boolean, v::text);
  perform pg_temp.check_that('…but not who last edited it (0145)',
    v::text !~ 'maint-editor@example.test' and not (v ? 'updated_by'), v::text);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_maintenance(%s, %L)', rid, '_check_mt_a'));
  perform pg_temp.check_that('maintenance records come without the council''s contacts',
    jsonb_array_length(v) = 1 and v -> 0 ->> 'remarks' = 'gauge boards cleaned'
    and not (v -> 0 ? 'council_contact_name') and not (v -> 0 ? 'council_contact_email')
    and not (v -> 0 ? 'council_contact_phone'), v::text);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_maintenance_doc(%s, %L)', rid, '00000000-0000-4000-8000-00000000b001'));
  perform pg_temp.check_that('…and so does one record',
    v ->> 'id' = '00000000-0000-4000-8000-00000000b001' and not (v ? 'council_contact_email'), v::text);
  perform pg_temp.check_that('…and neither carries the name of who last edited it (0145)',
    not (v ? 'updated_by') and not (v ? 'created_by')
    and not (pg_temp.as_worker(pg_catalog.format('select meganet.maint_maintenance(%s, %L)', rid, '_check_mt_a')) -> 0 ? 'updated_by'));
  perform pg_temp.check_that('the scrub takes an uploader out of attachments, nested, and leaves the rest',
    meganet.maint_scrub_people('{"a": 1, "updated_by": "x", "attachments": [{"file": "p.jpg", "uploaded_by": "y"}]}'::jsonb)
      = '{"a": 1, "attachments": [{"file": "p.jpg"}]}'::jsonb);
  perform pg_temp.check_that('a key''s write allowance is counted under a lock on the key (0144)',
    pg_get_functiondef('meganet.maint_may_write(bigint, text, text, uuid)'::regprocedure) ~* 'for update');
  perform pg_temp.check_that('a refused read is logged as refused',
    exists (select 1 from meganet.maint_api_log where token_id = rid and action = 'inspections'
             and station_id = '_check_mt_x' and not ok));

  -- Writing: who may
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_inspection(%s, %L::jsonb)', rid,
         '{"station_id":"_check_mt_a","inspected_on":"2026-02-01"}'));
  perform pg_temp.check_that('a read-only key cannot write', v ->> 'refused' = '42501', v::text);
  perform pg_temp.check_that('…and the refusal is in the log',
    exists (select 1 from meganet.maint_api_log where token_id = rid and action = 'save_inspection' and not ok));
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_inspection(%s, %L::jsonb)', wid,
         '{"station_id":"_check_mt_x","inspected_on":"2026-02-01"}'));
  perform pg_temp.check_that('a writer cannot write for another station', v ->> 'refused' = '42501', v::text);

  ins := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_inspection(%s, %L::jsonb)', wid,
         '{"id":"00000000-0000-4000-8000-00000000a001","station_id":"_check_mt_a","inspected_on":"2026-02-01","remarks":"sent in","origin":"import","source_ref":"forged"}'));
  perform pg_temp.check_that('a writer files a new visit for its station',
    ins ->> 'id' is not null and ins ->> 'remarks' = 'sent in' and ins ->> 'config_key' = 'alert', ins::text);
  perform pg_temp.check_that('an id it sends does not take over an existing record',
    ins ->> 'id' <> '00000000-0000-4000-8000-00000000a001'
    and (select remarks from meganet.inspection where id = '00000000-0000-4000-8000-00000000a001') = 'typed in the app', ins::text);
  perform pg_temp.check_that('it is attributed to the key, as a form, with no source',
    (select updated_by = 'maint:Check Writer' and origin = 'form' and source_ref is null
       from meganet.inspection where id = (ins ->> 'id')::uuid));
  perform pg_temp.check_that('the key is recorded as having made it',
    exists (select 1 from meganet.maint_record where token_id = wid and kind = 'inspection' and record_id = (ins ->> 'id')::uuid));

  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_inspection(%s, %L::jsonb, %L::uuid, %L::timestamptz)', wid,
         '{"station_id":"_check_mt_a","inspected_on":"2026-02-01","remarks":"sent in, corrected"}', ins ->> 'id', ins ->> 'updated_at'));
  perform pg_temp.check_that('it changes what it sent, given the updated_at it read',
    v ->> 'remarks' = 'sent in, corrected', v::text);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_inspection(%s, %L::jsonb, %L::uuid, %L::timestamptz)', wid,
         '{"station_id":"_check_mt_a","inspected_on":"2026-02-01","remarks":"stale"}', ins ->> 'id', '2020-01-01T00:00:00Z'));
  perform pg_temp.check_that('a stale change is refused as in the app (PT409)', v ->> 'refused' = 'PT409', v::text);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_inspection(%s, %L::jsonb, %L::uuid, null)', wid,
         '{"station_id":"_check_mt_a","inspected_on":"2026-02-01","remarks":"overwritten"}', '00000000-0000-4000-8000-00000000a001'));
  perform pg_temp.check_that('it cannot change a visit typed into the app', v ->> 'refused' = '42501', v::text);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_inspection(%s, %L::jsonb, %L::uuid, null)', w2id,
         '{"station_id":"_check_mt_a","inspected_on":"2026-02-01","remarks":"overwritten"}', ins ->> 'id'));
  perform pg_temp.check_that('another key cannot change what this key sent', v ->> 'refused' = '42501', v::text);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_inspection(%s, %L::jsonb, %L::uuid, null)', wid,
         '{"station_id":"_check_mt_b","inspected_on":"2026-02-01"}', ins ->> 'id'));
  perform pg_temp.check_that('a record cannot move to another station', v ->> 'refused' = '22023', v::text);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_inspection(%s, %L::jsonb)', wid,
         '{"station_id":"_check_mt_a"}'));
  perform pg_temp.check_that('the app''s own checks still apply, and are answered, not raised',
    v ->> 'refused' = '22023' and v ->> 'message' like '%date%', v::text);
  perform pg_temp.check_that('…and logged',
    exists (select 1 from meganet.maint_api_log where token_id = wid and action = 'save_inspection' and not ok and detail like '%date%'));

  -- Maintenance: council contacts kept; inspection_id must be this station's
  mnt := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_maintenance(%s, %L::jsonb)', wid,
         pg_catalog.jsonb_build_object('station_id', '_check_mt_a', 'visited_on', '2026-02-02', 'remarks', 'Bentley work',
           'council_contact_email', 'forged@example.test', 'inspection_id', ins ->> 'id')::text));
  perform pg_temp.check_that('a writer files a maintenance record, without setting council contacts',
    mnt ->> 'id' is not null and mnt ->> 'remarks' = 'Bentley work'
    and (select council_contact_email from meganet.maintenance_activity where id = (mnt ->> 'id')::uuid) = '', mnt::text);
  -- The day: 3 for this key; two saves have landed (create, change), the
  -- maintenance record is the third, so the next is refused.
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_maintenance(%s, %L::jsonb)', wid,
         '{"station_id":"_check_mt_a","visited_on":"2026-02-03"}'));
  perform pg_temp.check_that('a key''s day is a day (PT429)', v ->> 'refused' = 'PT429', v::text);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_save_maintenance(%s, %L::jsonb)', w2id,
         '{"station_id":"_check_mt_a","visited_on":"2026-02-03","inspection_id":"00000000-0000-4000-8000-00000000a002"}'));
  perform pg_temp.check_that('inspection_id must be a visit to the same station', v ->> 'refused' = '22023', v::text);

  -- Changing and revoking
  v := pg_temp.as_admin(pg_catalog.format('select meganet.admin_set_maint_token(%s, array[%L], false, null)', wid, '_check_mt_b'));
  perform pg_temp.check_that('an administrator changes a key''s stations and write flag',
    (v ->> 'stations')::int = 1 and not (v ->> 'can_write')::boolean, v::text);
  perform pg_temp.check_that('…and the key at once sees only the new station',
    pg_temp.as_worker(pg_catalog.format('select meganet.maint_inspections(%s, %L)', wid, '_check_mt_a')) is null);
  v := pg_temp.as_admin(pg_catalog.format('select meganet.admin_maint_tokens()'));
  perform pg_temp.check_that('the Admin list counts calls and never shows a hash',
    jsonb_array_length(v) >= 3 and not (v::text like '%' || pg_temp.hash(rw ->> 'token') || '%')
    and (select (x ->> 'records')::int = 2 from jsonb_array_elements(v) x where (x ->> 'id')::bigint = wid), v::text);
  v := pg_temp.as_admin(pg_catalog.format('select meganet.admin_maint_log(%s, 50)', wid));
  perform pg_temp.check_that('the Admin tab reads a key''s log', jsonb_array_length(v) >= 5, v::text);
  perform pg_temp.as_admin(pg_catalog.format('select meganet.admin_revoke_maint_token(%s)', rid));
  perform pg_temp.check_that('a revoked key is not found',
    pg_temp.as_worker(pg_catalog.format('select meganet.maint_check(%L)', pg_temp.hash(ro ->> 'token'))) is null);
  v := pg_temp.as_worker(pg_catalog.format('select meganet.maint_stations(%s)', rid));
  perform pg_temp.check_that('…and its id answers PT401', v ->> 'error' = 'PT401', v::text);
end
$$;

-- ── The verdict ──────────────────────────────────────────────────────────────

select lpad(ord::text, 2) as "#",
       case when ok then 'ok  ' else 'FAIL' end as result,
       name,
       case when ok then '' else left(coalesce(note, ''), 200) end as detail
  from _check order by ord;

do $$
declare
  n integer;
begin
  select count(*) into n from _check where not ok;
  if n > 0 then
    raise exception '% of % checks failed', n, (select count(*) from _check);
  end if;
  raise notice 'all % checks passed', (select count(*) from _check);
end
$$;

rollback;
