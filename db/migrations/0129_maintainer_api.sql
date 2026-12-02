-- 0129_maintainer_api.sql — The maintainer API: a key per contractor, for the
-- stations that contractor maintains — their inspection history, maintenance
-- records and field photos to read, and (when the key may write) inspections
-- and maintenance records to send in.
--
-- Forward-only, idempotent, no begin/commit — see db/README.md:
--
--   psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f db/migrations/0129_maintainer_api.sql
--
-- ── The shape of it ──────────────────────────────────────────────────────────
--
-- A contractor's script or AI agent calls https://floodwarning.net/api/maint/v1/*
-- (REST) or /api/maint/mcp (MCP) with its key (worker/maint.js). The Worker
-- hashes the key and asks this database every question with the project's
-- secret key, through the maint_* functions below — never a table directly.
-- Each function is handed the key's id and decides, here, whether that key
-- may see or change what it asks for:
--
--   * Scope. A key names the stations it is for (maint_token_station). A record
--     of any other station is no record: a list leaves it out and a fetch
--     answers nothing, exactly as if it did not exist.
--   * Writing. A key may write only when an administrator said so (can_write),
--     only for its own stations, only as many records a day as its allowance,
--     and may change only records it created itself (maint_record) — never a
--     visit typed into the app, imported from the archive, or sent in by
--     another key. Every write is attributed 'maint:<label>' in updated_by.
--   * Left out of what it reads: the council contact name, email and phone on
--     a maintenance record, and the archive's ID-line facts (key numbers,
--     phone numbers). A write never changes the council contacts either.
--   * The log. Every call that reaches a maint_* function leaves a row in
--     maint_api_log — which key, what, which station or record, whether it was
--     allowed — and the Admin tab shows a key's recent rows.
--
-- What the records' own words hold — remarks, access and safety notes — is
-- read as an approved account reads it (0064): the people who go to the site
-- need it. That is why scope is per station and not the whole network.
--
-- Neither table is granted to anon or authenticated: the Admin tab reaches
-- them only through the admin_* functions, and the Worker runs as
-- service_role. The read-only agent API (worker/api.js) knows nothing of any
-- of this, and nothing here is added to its READABLE_RELATIONS.

-- ── 1. The keys ──────────────────────────────────────────────────────────────

create table if not exists meganet.maint_token (
  id            bigint      generated always as identity primary key,
  label         text        not null,
  token_hash    text        not null unique,
  can_write     boolean     not null default false,
  day_limit     integer     not null default 50,
  expires_at    timestamptz,
  created_at    timestamptz not null default now(),
  created_by    text        not null default '',
  revoked_at    timestamptz,
  last_used_at  timestamptz,

  constraint maint_token_label check (pg_catalog.length(pg_catalog.btrim(label)) between 1 and 120),
  constraint maint_token_hash  check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint maint_token_day   check (day_limit between 1 and 1000)
);

comment on table meganet.maint_token is
  'A key per contractor for the maintainer API (0129, worker/maint.js). Only the SHA-256 of the key is kept; the key itself is shown once, when minted. can_write: may it send inspections and maintenance records in. day_limit: records written in any 24 hours. No grant to anon or authenticated: read through admin_maint_tokens().';

create index if not exists maint_token_live_idx on meganet.maint_token (pg_catalog.lower(label)) where revoked_at is null;

create table if not exists meganet.maint_token_station (
  token_id   bigint not null references meganet.maint_token (id) on delete cascade,
  station_id text   not null references meganet.station (id) on delete cascade,
  primary key (token_id, station_id)
);

comment on table meganet.maint_token_station is
  'The stations a maintainer key is for (0129). A record of any other station is invisible to the key.';

create index if not exists maint_token_station_station_idx on meganet.maint_token_station (station_id);

-- What each key created: the records it may change again.
create table if not exists meganet.maint_record (
  token_id   bigint      not null references meganet.maint_token (id),
  kind       text        not null,
  record_id  uuid        not null,
  created_at timestamptz not null default now(),
  primary key (kind, record_id),
  constraint maint_record_kind check (kind in ('inspection', 'maintenance'))
);

comment on table meganet.maint_record is
  'Each inspection or maintenance record a maintainer key created (0129). A key may change only the records listed here against it.';

create table if not exists meganet.maint_api_log (
  id          bigint      generated always as identity primary key,
  token_id    bigint      not null references meganet.maint_token (id),
  at          timestamptz not null default now(),
  action      text        not null,
  station_id  text,
  record_id   uuid,
  ok          boolean     not null,
  detail      text        not null default '',

  constraint maint_api_log_action check (pg_catalog.length(action) between 1 and 60),
  constraint maint_api_log_detail check (pg_catalog.length(detail) <= 500)
);

comment on table meganet.maint_api_log is
  'One row per maintainer API call that reached the database (0129): which key, what it asked, the station or record, whether it was allowed. Writes that succeed count against the key''s day_limit.';

create index if not exists maint_api_log_token_idx on meganet.maint_api_log (token_id, at desc);

alter table meganet.maint_token         enable row level security;
alter table meganet.maint_token_station enable row level security;
alter table meganet.maint_record        enable row level security;
alter table meganet.maint_api_log       enable row level security;

-- ── 2. Helpers ───────────────────────────────────────────────────────────────

-- Station ids or Bureau numbers → station ids. Raises naming what it could
-- not find, so an administrator sees a typo rather than a key short a station.
create or replace function meganet.maint_resolve_stations(p_stations text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_in   text;
  v_id   text;
  v_out  text[] := '{}';
  v_miss text[] := '{}';
begin
  foreach v_in in array coalesce(p_stations, '{}') loop
    v_in := pg_catalog.btrim(v_in);
    v_id := null;
    continue when v_in = '';
    select s.id into v_id from meganet.station s
     where s.deleted_at is null and (s.id = v_in or s.station_number = v_in)
     order by (s.id = v_in) desc limit 1;
    if v_id is null then
      v_miss := v_miss || v_in;
    elsif not (v_id = any (v_out)) then
      v_out := v_out || v_id;
    end if;
  end loop;
  if pg_catalog.cardinality(v_miss) > 0 then
    raise exception 'no station called %', pg_catalog.array_to_string(v_miss, ', ')
      using errcode = '22023', hint = 'use station ids (abergowrie_br_al) or Bureau numbers';
  end if;
  return v_out;
end;
$$;

create or replace function meganet.maint_log(p_token bigint, p_action text, p_station text, p_record uuid, p_ok boolean, p_detail text default '')
returns void
language sql
security definer
set search_path = ''
as $$
  insert into meganet.maint_api_log (token_id, action, station_id, record_id, ok, detail)
  values (p_token, pg_catalog.left(p_action, 60), p_station, p_record, p_ok, pg_catalog.left(coalesce(p_detail, ''), 500));
$$;

-- The live key, or an exception the Worker turns into 401.
create or replace function meganet.maint_require(p_token bigint)
returns meganet.maint_token
language plpgsql
security definer
set search_path = ''
as $$
declare
  v meganet.maint_token%rowtype;
begin
  select * into v from meganet.maint_token
   where id = p_token and revoked_at is null and (expires_at is null or expires_at > pg_catalog.now());
  if not found then
    raise exception 'this key is not live' using errcode = 'PT401';
  end if;
  update meganet.maint_token set last_used_at = pg_catalog.now()
   where id = p_token and (last_used_at is null or last_used_at < pg_catalog.now() - interval '1 minute');
  return v;
end;
$$;

create or replace function meganet.maint_in_scope(p_token bigint, p_station text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_station is not null and exists (
    select 1 from meganet.maint_token_station ts where ts.token_id = p_token and ts.station_id = p_station);
$$;

-- ── 3. The Admin tab: list, mint, set stations, revoke, log ──────────────────

create or replace function meganet.admin_maint_tokens()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform meganet.admin_require();
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'id',           t.id,
             'label',        t.label,
             'can_write',    t.can_write,
             'day_limit',    t.day_limit,
             'expires_at',   t.expires_at,
             'created_at',   t.created_at,
             'created_by',   t.created_by,
             'revoked_at',   t.revoked_at,
             'last_used_at', t.last_used_at,
             'stations',     coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
                                         from meganet.maint_token_station ts join meganet.station s on s.id = ts.station_id
                                        where ts.token_id = t.id), '[]'::jsonb),
             'calls_today',  (select pg_catalog.count(*) from meganet.maint_api_log l
                               where l.token_id = t.id and l.at > pg_catalog.now() - interval '24 hours'),
             'writes_today', (select pg_catalog.count(*) from meganet.maint_api_log l
                               where l.token_id = t.id and l.ok and l.action like 'save_%'
                                 and l.at > pg_catalog.now() - interval '24 hours'),
             'refused_today', (select pg_catalog.count(*) from meganet.maint_api_log l
                               where l.token_id = t.id and not l.ok and l.at > pg_catalog.now() - interval '24 hours'),
             'records',      (select pg_catalog.count(*) from meganet.maint_record r where r.token_id = t.id))
           order by t.revoked_at is not null, t.last_used_at desc nulls last, t.id desc)
      from meganet.maint_token t), '[]'::jsonb);
end;
$$;

comment on function meganet.admin_maint_tokens() is
  'Every maintainer key, for the Admin tab (0129): label, its stations, whether it may write, daily allowance, end date, who made it, last used, revoked, and its calls counted. Never the hash. Administrators only.';

create or replace function meganet.admin_create_maint_token(
         p_label      text,
         p_stations   text[],
         p_can_write  boolean     default false,
         p_day_limit  integer     default 50,
         p_expires_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label    text := pg_catalog.btrim(coalesce(p_label, ''));
  v_day      integer := coalesce(p_day_limit, 50);
  v_stations text[];
  v_token    text;
  v_id       bigint;
begin
  perform meganet.admin_require();
  if v_label = '' then
    raise exception 'a key needs a label — name the contractor it is for' using errcode = '22023';
  end if;
  if pg_catalog.length(v_label) > 120 then
    raise exception 'a label of at most 120 characters, please' using errcode = '22023';
  end if;
  if v_day < 1 or v_day > 1000 then
    raise exception 'a daily allowance between 1 and 1000 records, please' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= pg_catalog.now() then
    raise exception 'the end date has already passed' using errcode = '22023';
  end if;
  v_stations := meganet.maint_resolve_stations(p_stations);
  if pg_catalog.cardinality(v_stations) = 0 then
    raise exception 'a key needs at least one station — the ones this contractor maintains' using errcode = '22023';
  end if;
  if exists (select 1 from meganet.maint_token t
              where pg_catalog.lower(t.label) = pg_catalog.lower(v_label) and t.revoked_at is null) then
    raise exception 'a live key is already called % — choose another label, or revoke that one first', v_label
      using errcode = '23505';
  end if;

  -- Two random UUIDs, hyphens stripped: 244 random bits from the OS's CSPRNG.
  -- fnm_ so a key is recognisable at a glance — and by secret scanners.
  v_token := 'fnm_' || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '')
                    || pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', '');
  insert into meganet.maint_token (label, token_hash, can_write, day_limit, expires_at, created_by)
  values (v_label, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_token, 'utf8')), 'hex'),
          coalesce(p_can_write, false), v_day, p_expires_at, meganet.actor())
  returning id into v_id;
  insert into meganet.maint_token_station (token_id, station_id)
  select v_id, s from pg_catalog.unnest(v_stations) s;

  return pg_catalog.jsonb_build_object('id', v_id, 'label', v_label, 'can_write', coalesce(p_can_write, false),
                                       'day_limit', v_day, 'expires_at', p_expires_at,
                                       'stations', pg_catalog.cardinality(v_stations), 'token', v_token);
end;
$$;

comment on function meganet.admin_create_maint_token(text, text[], boolean, integer, timestamptz) is
  'Mint a maintainer key from the Admin tab (0129) for the stations named (ids or Bureau numbers): the plaintext is returned once and only its SHA-256 is kept. A label must be unique among live keys. Administrators only.';

create or replace function meganet.admin_set_maint_token(
         p_id        bigint,
         p_stations  text[],
         p_can_write boolean,
         p_day_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stations text[];
begin
  perform meganet.admin_require();
  if not exists (select 1 from meganet.maint_token where id = p_id and revoked_at is null) then
    raise exception 'no live maintainer key %', p_id using errcode = 'P0002';
  end if;
  if p_day_limit is not null and (p_day_limit < 1 or p_day_limit > 1000) then
    raise exception 'a daily allowance between 1 and 1000 records, please' using errcode = '22023';
  end if;
  if p_stations is not null then
    v_stations := meganet.maint_resolve_stations(p_stations);
    if pg_catalog.cardinality(v_stations) = 0 then
      raise exception 'a key needs at least one station — revoke it instead' using errcode = '22023';
    end if;
    delete from meganet.maint_token_station where token_id = p_id and not (station_id = any (v_stations));
    insert into meganet.maint_token_station (token_id, station_id)
    select p_id, s from pg_catalog.unnest(v_stations) s
    on conflict do nothing;
  end if;
  update meganet.maint_token
     set can_write = coalesce(p_can_write, can_write),
         day_limit = coalesce(p_day_limit, day_limit)
   where id = p_id;
  return (select pg_catalog.jsonb_build_object('id', t.id, 'label', t.label, 'can_write', t.can_write, 'day_limit', t.day_limit,
                   'stations', (select pg_catalog.count(*) from meganet.maint_token_station ts where ts.token_id = t.id))
            from meganet.maint_token t where t.id = p_id);
end;
$$;

comment on function meganet.admin_set_maint_token(bigint, text[], boolean, integer) is
  'Change a live maintainer key (0129): its stations (replaced; null leaves them), whether it may write, its daily allowance (null leaves each). Takes effect within the minute the Worker remembers a key. Administrators only.';

create or replace function meganet.admin_revoke_maint_token(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row meganet.maint_token%rowtype;
begin
  perform meganet.admin_require();
  update meganet.maint_token set revoked_at = pg_catalog.now()
   where id = p_id and revoked_at is null
  returning * into v_row;
  if not found then
    select * into v_row from meganet.maint_token where id = p_id;
    if not found then
      raise exception 'no maintainer key %', p_id using errcode = 'P0002';
    end if;
  end if;
  return pg_catalog.jsonb_build_object('id', v_row.id, 'label', v_row.label, 'revoked_at', v_row.revoked_at);
end;
$$;

comment on function meganet.admin_revoke_maint_token(bigint) is
  'Revoke a maintainer key (0129): refused from its next request, within the minute the Worker remembers a key. Records it sent stay. Nothing un-revokes. Administrators only.';

create or replace function meganet.admin_maint_log(p_id bigint, p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform meganet.admin_require();
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'at', l.at, 'action', l.action, 'station_id', l.station_id, 'record_id', l.record_id,
             'ok', l.ok, 'detail', l.detail) order by l.at desc)
      from (select * from meganet.maint_api_log
             where token_id = p_id order by at desc
             limit greatest(1, least(coalesce(p_limit, 100), 500))) l), '[]'::jsonb);
end;
$$;

comment on function meganet.admin_maint_log(bigint, integer) is
  'A maintainer key''s most recent calls, newest first (0129). Administrators only.';

-- ── 4. The Worker: who is this key ───────────────────────────────────────────

-- p_hash is the SHA-256 (hex) of the key the request carried; the key itself
-- never reaches the database. Null for no key, a revoked one or an expired one.
create or replace function meganet.maint_check(p_hash text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
           'id', t.id, 'label', t.label, 'can_write', t.can_write, 'day_limit', t.day_limit,
           'expires_at', t.expires_at,
           'stations', (select pg_catalog.count(*) from meganet.maint_token_station ts where ts.token_id = t.id),
           'writes_today', (select pg_catalog.count(*) from meganet.maint_api_log l
                             where l.token_id = t.id and l.ok and l.action like 'save_%'
                               and l.at > pg_catalog.now() - interval '24 hours'))
    from meganet.maint_token t
   where t.token_hash = p_hash
     and t.revoked_at is null
     and (t.expires_at is null or t.expires_at > pg_catalog.now());
$$;

-- ── 5. Reading ───────────────────────────────────────────────────────────────

create or replace function meganet.maint_stations(p_token bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform meganet.maint_require(p_token);
  perform meganet.maint_log(p_token, 'stations', null, null, true);
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'id', s.id, 'name', s.name, 'station_number', s.station_number, 'awrc_number', s.awrc_number,
             'alert_ids', s.alert_ids, 'lat', s.lat, 'lon', s.lon, 'owner', s.owner, 'hub_id', s.hub_id,
             'inspection_config_key', s.inspection_config_key, 'decommissioned', s.decommissioned,
             'inspections', (select pg_catalog.count(*) from meganet.inspection i
                              where i.station_id = s.id and i.deleted_at is null),
             'last_inspected_on', (select pg_catalog.max(i.inspected_on) from meganet.inspection i
                                    where i.station_id = s.id and i.deleted_at is null),
             'maintenance_records', (select pg_catalog.count(*) from meganet.maintenance_activity m
                                      where m.station_id = s.id and m.deleted_at is null),
             'photos', (select pg_catalog.count(*) from meganet.field_photo f
                         where f.station_id = s.id and f.deleted_at is null)) order by s.name)
      from meganet.maint_token_station ts
      join meganet.station s on s.id = ts.station_id and s.deleted_at is null
     where ts.token_id = p_token), '[]'::jsonb);
end;
$$;

-- A station's visits, newest first: the archive's and the app's alike.
create or replace function meganet.maint_inspections(p_token bigint, p_station text, p_since date default null, p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform meganet.maint_require(p_token);
  if not meganet.maint_in_scope(p_token, p_station) then
    perform meganet.maint_log(p_token, 'inspections', p_station, null, false, 'not one of this key''s stations');
    return null;
  end if;
  perform meganet.maint_log(p_token, 'inspections', p_station, null, true);
  return coalesce((
    select pg_catalog.jsonb_agg(x order by x ->> 'inspected_on' desc)
      from (select pg_catalog.jsonb_build_object(
                     'id', h.id, 'station_id', h.station_id, 'station_name', h.station_name, 'cbm_no', h.cbm_no,
                     'config_key', h.config_key, 'config_label', h.config_label,
                     'inspected_on', h.inspected_on, 'date_precision', h.date_precision, 'date_raw', h.date_raw,
                     'origin', h.origin, 'inspector', h.inspector, 'remarks', h.remarks,
                     'measurement_count', h.measurement_count,
                     'sent_by_this_key', exists (select 1 from meganet.maint_record r
                                                  where r.kind = 'inspection' and r.record_id = h.id and r.token_id = p_token)) as x
              from meganet.inspection_history h
             where h.station_id = p_station
               and (p_since is null or h.inspected_on >= p_since)
             order by h.inspected_on desc
             limit greatest(1, least(coalesce(p_limit, 100), 500))) w), '[]'::jsonb);
end;
$$;

-- One visit, everything under it; an archived visit with its workbook cells.
create or replace function meganet.maint_inspection(p_token bigint, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_station text;
  v_doc     jsonb;
begin
  perform meganet.maint_require(p_token);
  select station_id into v_station from meganet.inspection where id = p_id and deleted_at is null;
  if not meganet.maint_in_scope(p_token, v_station) then
    perform meganet.maint_log(p_token, 'inspection', v_station, p_id, false, 'no such record for this key');
    return null;
  end if;
  perform meganet.maint_log(p_token, 'inspection', v_station, p_id, true);
  v_doc := meganet.inspection_doc(p_id);
  return v_doc
      || pg_catalog.jsonb_build_object(
           'sent_by_this_key', exists (select 1 from meganet.maint_record r
                                        where r.kind = 'inspection' and r.record_id = p_id and r.token_id = p_token),
           'measurements', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(m) - 'inspection_id' order by m.ord)
                                       from meganet.inspection_measurement m where m.inspection_id = p_id), '[]'::jsonb));
end;
$$;

-- What a maintenance record says, less the council's contact details.
create or replace function meganet.maint_maintenance_shape(p_doc jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select p_doc - 'council_contact_name' - 'council_contact_email' - 'council_contact_phone';
$$;

create or replace function meganet.maint_maintenance(p_token bigint, p_station text, p_since date default null, p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform meganet.maint_require(p_token);
  if not meganet.maint_in_scope(p_token, p_station) then
    perform meganet.maint_log(p_token, 'maintenance', p_station, null, false, 'not one of this key''s stations');
    return null;
  end if;
  perform meganet.maint_log(p_token, 'maintenance', p_station, null, true);
  return coalesce((
    select pg_catalog.jsonb_agg(x order by x ->> 'visited_on' desc)
      from (select meganet.maint_maintenance_shape(pg_catalog.to_jsonb(m) - 'source_ref' - 'deleted_at')
                   || pg_catalog.jsonb_build_object('sent_by_this_key', exists (
                        select 1 from meganet.maint_record r
                         where r.kind = 'maintenance' and r.record_id = m.id and r.token_id = p_token)) as x
              from meganet.maintenance_activity m
             where m.station_id = p_station and m.deleted_at is null
               and (p_since is null or m.visited_on >= p_since)
             order by m.visited_on desc
             limit greatest(1, least(coalesce(p_limit, 100), 500))) w), '[]'::jsonb);
end;
$$;

create or replace function meganet.maint_maintenance_doc(p_token bigint, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_station text;
begin
  perform meganet.maint_require(p_token);
  select station_id into v_station from meganet.maintenance_activity where id = p_id and deleted_at is null;
  if not meganet.maint_in_scope(p_token, v_station) then
    perform meganet.maint_log(p_token, 'maintenance_record', v_station, p_id, false, 'no such record for this key');
    return null;
  end if;
  perform meganet.maint_log(p_token, 'maintenance_record', v_station, p_id, true);
  return meganet.maint_maintenance_shape(meganet.maintenance_activity_doc(p_id))
      || pg_catalog.jsonb_build_object('sent_by_this_key', exists (
           select 1 from meganet.maint_record r
            where r.kind = 'maintenance' and r.record_id = p_id and r.token_id = p_token));
end;
$$;

-- A station's field photos, newest first. The storage paths are for the
-- Worker, which turns them into signed links and drops them.
create or replace function meganet.maint_photos(p_token bigint, p_station text, p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform meganet.maint_require(p_token);
  if not meganet.maint_in_scope(p_token, p_station) then
    perform meganet.maint_log(p_token, 'photos', p_station, null, false, 'not one of this key''s stations');
    return null;
  end if;
  perform meganet.maint_log(p_token, 'photos', p_station, null, true);
  return coalesce((
    select pg_catalog.jsonb_agg(x order by x ->> 'taken_at' desc nulls last)
      from (select pg_catalog.jsonb_build_object(
                     'id', f.id, 'station_id', f.station_id, 'title', f.title, 'caption', f.caption,
                     'taken_at', f.taken_at, 'taken_local', f.taken_local, 'lat', f.lat, 'lon', f.lon,
                     'heading_deg', f.heading_deg, 'content_type', f.content_type, 'byte_size', f.byte_size,
                     'width', f.width, 'height', f.height, 'sha256', f.sha256, 'origin', f.origin,
                     'created_at', f.created_at,
                     'storage_bucket', f.storage_bucket, 'storage_path', f.storage_path, 'thumb_path', f.thumb_path) as x
              from meganet.field_photo f
             where f.station_id = p_station and f.deleted_at is null
             order by f.taken_at desc nulls last, f.created_at desc
             limit greatest(1, least(coalesce(p_limit, 50), 200))) w), '[]'::jsonb);
end;
$$;

-- ── 6. Writing ───────────────────────────────────────────────────────────────

-- Whether this key may write this record of this station now: null if it
-- may, else {code, message}. p_id null is a new record. A refusal is an answer,
-- not an exception, so the log row the caller writes for it is kept.
create or replace function meganet.maint_may_write(p_token bigint, p_kind text, p_station text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v      meganet.maint_token%rowtype;
  v_used bigint;
begin
  v := meganet.maint_require(p_token);
  if not v.can_write then
    return pg_catalog.jsonb_build_object('code', '42501', 'message', 'this key reads only — ask the Flood-Net administrator to let it write');
  end if;
  if not meganet.maint_in_scope(p_token, p_station) then
    return pg_catalog.jsonb_build_object('code', '42501', 'message',
      pg_catalog.format('%s is not one of this key''s stations', coalesce(p_station, 'a record with no station_id')));
  end if;
  if p_id is not null and not exists (select 1 from meganet.maint_record r
                                       where r.kind = p_kind and r.record_id = p_id and r.token_id = p_token) then
    return pg_catalog.jsonb_build_object('code', '42501', 'message', 'this key may change only records it sent in itself');
  end if;
  select pg_catalog.count(*) into v_used from meganet.maint_api_log l
   where l.token_id = p_token and l.ok and l.action like 'save_%' and l.at > pg_catalog.now() - interval '24 hours';
  if v_used >= v.day_limit then
    return pg_catalog.jsonb_build_object('code', 'PT429', 'message',
      pg_catalog.format('this key has written its %s records for the last 24 hours', v.day_limit));
  end if;
  return null;
end;
$$;

-- Who a write is attributed to: meganet.actor() reads the request's claims, so
-- for this one transaction they say 'maint:<label>'. The role is untouched —
-- still the Worker's service_role, which is what lets save_* run.
create or replace function meganet.maint_as(p_label text)
returns void
language sql
security definer
set search_path = ''
as $$
  select pg_catalog.set_config('request.jwt.claims',
           pg_catalog.jsonb_build_object('email', 'maint:' || p_label)::text, true);
$$;

-- The fields a sender may not set, whatever it sends.
create or replace function meganet.maint_clean_doc(p_doc jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_doc, '{}'::jsonb)
         - 'origin' - 'source_ref' - 'deleted_at' - 'created_at' - 'updated_at' - 'updated_by'
         - 'source_workbook' - 'source_sheet' - 'source_block_ref' - 'source_row' - 'source_notes'
         - 'date_precision' - 'date_raw' - 'station_match' - 'station_key'
         - 'attachments' - 'measurements' - 'sent_by_this_key';
$$;

-- An inspection sent in. Without p_id, a new one; with it, a change to one
-- this key sent before, and p_expected_updated_at must be the updated_at it
-- last read (a stale change is refused with PT409, as in the app).
--
-- Answers the saved document, or {refused: <SQLSTATE>, message} — a refusal
-- by this file's rules or by save_inspection()'s own checks. Either way the
-- call is in the log: the save runs in a block of its own, so a refused save
-- undoes only itself.
create or replace function meganet.maint_save_inspection(p_token bigint, p_doc jsonb, p_id uuid default null, p_expected_updated_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text;
  v_doc   jsonb := meganet.maint_clean_doc(p_doc);
  v_st    text := nullif(v_doc ->> 'station_id', '');
  v_no    jsonb;
  v_out   jsonb;
  v_new   uuid;
begin
  v_label := (meganet.maint_require(p_token)).label;
  v_no := meganet.maint_may_write(p_token, 'inspection', v_st, p_id);
  if v_no is null and p_id is not null
     and exists (select 1 from meganet.inspection where id = p_id and station_id is distinct from v_st) then
    v_no := pg_catalog.jsonb_build_object('code', '22023', 'message', 'a record cannot move to another station');
  end if;
  if v_no is not null then
    perform meganet.maint_log(p_token, 'save_inspection', v_st, p_id, false, v_no ->> 'message');
    return pg_catalog.jsonb_build_object('refused', v_no ->> 'code', 'message', v_no ->> 'message');
  end if;
  if coalesce(v_doc ->> 'config_key', '') = '' then
    v_doc := v_doc || pg_catalog.jsonb_build_object('config_key',
               (select s.inspection_config_key from meganet.station s where s.id = v_st));
  end if;
  v_doc := (v_doc - 'id') || pg_catalog.jsonb_build_object('origin', 'form')
        || case when p_id is null then '{}'::jsonb else pg_catalog.jsonb_build_object('id', p_id) end;
  begin
    perform meganet.maint_as(v_label);
    v_out := meganet.save_inspection(v_doc, case when p_id is null then null else p_expected_updated_at end);
    v_new := (v_out ->> 'id')::uuid;
    if p_id is null then
      insert into meganet.maint_record (token_id, kind, record_id) values (p_token, 'inspection', v_new);
    end if;
  exception when others then
    perform meganet.maint_log(p_token, 'save_inspection', v_st, p_id, false, sqlerrm);
    return pg_catalog.jsonb_build_object('refused', sqlstate, 'message', sqlerrm);
  end;
  perform meganet.maint_log(p_token, 'save_inspection', v_st, v_new, true, case when p_id is null then 'created' else 'changed' end);
  return v_out || pg_catalog.jsonb_build_object('sent_by_this_key', true);
end;
$$;

create or replace function meganet.maint_save_maintenance(p_token bigint, p_doc jsonb, p_id uuid default null, p_expected_updated_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text;
  v_doc   jsonb := meganet.maint_maintenance_shape(meganet.maint_clean_doc(p_doc));
  v_st    text := nullif(v_doc ->> 'station_id', '');
  v_insp  uuid;
  v_keep  record;
  v_no    jsonb;
  v_out   jsonb;
  v_new   uuid;
begin
  v_label := (meganet.maint_require(p_token)).label;
  v_no := meganet.maint_may_write(p_token, 'maintenance', v_st, p_id);
  if v_no is null and p_id is not null
     and exists (select 1 from meganet.maintenance_activity where id = p_id and station_id is distinct from v_st) then
    v_no := pg_catalog.jsonb_build_object('code', '22023', 'message', 'a record cannot move to another station');
  end if;
  if v_no is null and coalesce(v_doc ->> 'inspection_id', '') <> '' then
    if (v_doc ->> 'inspection_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_no := pg_catalog.jsonb_build_object('code', '22023', 'message', 'inspection_id is not a record id');
    else
      v_insp := (v_doc ->> 'inspection_id')::uuid;
      if not exists (select 1 from meganet.inspection i
                      where i.id = v_insp and i.deleted_at is null and i.station_id = v_st) then
        v_no := pg_catalog.jsonb_build_object('code', '22023', 'message', 'inspection_id is not a visit to this station');
      end if;
    end if;
  end if;
  if v_no is not null then
    perform meganet.maint_log(p_token, 'save_maintenance', v_st, p_id, false, v_no ->> 'message');
    return pg_catalog.jsonb_build_object('refused', v_no ->> 'code', 'message', v_no ->> 'message');
  end if;
  -- The council's contacts are not the sender's to set or to clear: a change
  -- keeps what the record had.
  if p_id is not null then
    select council_contact_name, council_contact_email, council_contact_phone into v_keep
      from meganet.maintenance_activity where id = p_id;
    v_doc := v_doc || pg_catalog.jsonb_build_object(
               'council_contact_name', coalesce(v_keep.council_contact_name, ''),
               'council_contact_email', coalesce(v_keep.council_contact_email, ''),
               'council_contact_phone', coalesce(v_keep.council_contact_phone, ''));
  end if;
  v_doc := (v_doc - 'id') || pg_catalog.jsonb_build_object('origin', 'form')
        || case when p_id is null then '{}'::jsonb else pg_catalog.jsonb_build_object('id', p_id) end;
  begin
    perform meganet.maint_as(v_label);
    v_out := meganet.save_maintenance_activity(v_doc, case when p_id is null then null else p_expected_updated_at end);
    v_new := (v_out ->> 'id')::uuid;
    if p_id is null then
      insert into meganet.maint_record (token_id, kind, record_id) values (p_token, 'maintenance', v_new);
    end if;
  exception when others then
    perform meganet.maint_log(p_token, 'save_maintenance', v_st, p_id, false, sqlerrm);
    return pg_catalog.jsonb_build_object('refused', sqlstate, 'message', sqlerrm);
  end;
  perform meganet.maint_log(p_token, 'save_maintenance', v_st, v_new, true, case when p_id is null then 'created' else 'changed' end);
  return meganet.maint_maintenance_shape(v_out) || pg_catalog.jsonb_build_object('sent_by_this_key', true);
end;
$$;

comment on function meganet.maint_save_inspection(bigint, jsonb, uuid, timestamptz) is
  'An inspection sent in through the maintainer API (0129): only by a key that may write, for one of its stations, within its day; a change only to a record that key created. Origin form, attributed maint:<label>. Returns the saved document.';
comment on function meganet.maint_save_maintenance(bigint, jsonb, uuid, timestamptz) is
  'A maintenance record sent in through the maintainer API (0129), on the same terms as maint_save_inspection. The council contact fields are neither read nor changed.';

-- ── Who may run what ─────────────────────────────────────────────────────────

do $$
declare
  f text;
  admin_fns constant text[] := array[
    'meganet.admin_maint_tokens()',
    'meganet.admin_create_maint_token(text, text[], boolean, integer, timestamptz)',
    'meganet.admin_set_maint_token(bigint, text[], boolean, integer)',
    'meganet.admin_revoke_maint_token(bigint)',
    'meganet.admin_maint_log(bigint, integer)'];
  worker_fns constant text[] := array[
    'meganet.maint_check(text)',
    'meganet.maint_stations(bigint)',
    'meganet.maint_inspections(bigint, text, date, integer)',
    'meganet.maint_inspection(bigint, uuid)',
    'meganet.maint_maintenance(bigint, text, date, integer)',
    'meganet.maint_maintenance_doc(bigint, uuid)',
    'meganet.maint_photos(bigint, text, integer)',
    'meganet.maint_save_inspection(bigint, jsonb, uuid, timestamptz)',
    'meganet.maint_save_maintenance(bigint, jsonb, uuid, timestamptz)'];
  inner_fns constant text[] := array[
    'meganet.maint_resolve_stations(text[])',
    'meganet.maint_log(bigint, text, text, uuid, boolean, text)',
    'meganet.maint_require(bigint)',
    'meganet.maint_in_scope(bigint, text)',
    'meganet.maint_maintenance_shape(jsonb)',
    'meganet.maint_may_write(bigint, text, text, uuid)',
    'meganet.maint_as(text)',
    'meganet.maint_clean_doc(jsonb)'];
begin
  foreach f in array admin_fns || worker_fns || inner_fns loop
    execute 'revoke all on function ' || f || ' from public';
  end loop;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticator') then
    raise notice 'No authenticator role — not a Supabase project, skipping Data API setup.';
    return;
  end if;
  foreach f in array inner_fns || worker_fns || admin_fns loop
    execute 'revoke all on function ' || f || ' from anon, authenticated';
  end loop;
  -- The Admin tab's: authenticated, and each asks admin_require() too.
  foreach f in array admin_fns loop
    execute 'grant execute on function ' || f || ' to authenticated, service_role';
  end loop;
  -- The Worker's: the project's secret key only.
  foreach f in array worker_fns loop
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
  revoke all on meganet.maint_token, meganet.maint_token_station, meganet.maint_record, meganet.maint_api_log from anon, authenticated;
  notify pgrst, 'reload schema';
end
$$;

-- ── Did it take ──────────────────────────────────────────────────────────────

do $$
declare
  f text;
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticator') then
    return;
  end if;
  foreach f in array array['meganet.maint_check(text)', 'meganet.maint_stations(bigint)',
                           'meganet.maint_inspection(bigint, uuid)', 'meganet.maint_photos(bigint, text, integer)',
                           'meganet.maint_save_inspection(bigint, jsonb, uuid, timestamptz)',
                           'meganet.maint_save_maintenance(bigint, jsonb, uuid, timestamptz)',
                           'meganet.maint_as(text)', 'meganet.maint_require(bigint)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '0129 did not take: % is open to a browser', f;
    end if;
  end loop;
  if has_table_privilege('anon', 'meganet.maint_token', 'select')
     or has_table_privilege('authenticated', 'meganet.maint_token', 'select')
     or has_table_privilege('authenticated', 'meganet.maint_api_log', 'select') then
    raise exception '0129 did not take: a maintainer table is readable from a browser';
  end if;
  if not has_function_privilege('authenticated', 'meganet.admin_create_maint_token(text, text[], boolean, integer, timestamptz)', 'execute') then
    raise exception '0129 did not take: the Admin tab cannot mint a maintainer key';
  end if;
end
$$;

-- ── Schema version ───────────────────────────────────────────────────────────
-- DB_SCHEMA_VERSION in core.js goes 128 → 129 once this is applied.

insert into meganet.app_meta (key, value)
values ('schema_version', '129')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
