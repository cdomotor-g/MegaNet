-- 0140_base_station_status_sanity.sql — base station status values are range-checked
-- before they are used.
--
-- Forward-only, idempotent, no begin/commit — see db/README.md.
--
-- What it does: a recovery time or a position outside any real range in a base
-- station's status is ignored instead of raising, in base_station_back_words()
-- and in the two Base Stations admin functions; and each of the five-minute mail
-- run's two steps (offline, back online) now fails on its own, with a warning,
-- rather than undoing the other.
--
-- The functions below are 0113's, 0111's and 0124's as they stood, with those
-- guards added. create or replace keeps their grants.

create or replace function meganet.base_station_back_words(p_status jsonb, p_cleared timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    -- Its newest outage, if it ended about when the finding cleared.
    -- A case runs its branches in order, so each guard protects the cast after
    -- it: a number outside any real range is ignored (0140).
    when o is null or pg_catalog.jsonb_typeof(o -> 'ended') <> 'number' then ''
    when not ((o ->> 'ended')::numeric between 0 and 100000000000000) then ''
    when pg_catalog.to_timestamp((o ->> 'ended')::double precision / 1000) not between p_cleared - interval '30 minutes' and p_cleared + interval '10 minutes'
      then ''
    else case o ->> 'how'
      when 'wifi-rejoin'   then ' It says it got back by joining its Wi-Fi network again.'
      when 'net-reconnect' then ' It says it got back by renewing its network connection.'
      when 'net-restart'   then ' It says it got back by restarting its networking.'
      when 'restart-agent' then ' It says it got back by restarting its own software.'
      when 'reboot'        then ' It says it got back by rebooting itself.'
      when 'power'         then ' It says somebody switched it off and on.'
      when 'restart'       then ' It says its software was restarted.'
      else ' It says its link came back without it doing anything.'
    end
  end
  from (select case when pg_catalog.jsonb_typeof(p_status -> 'recovery' -> 'outages') = 'array'
                    then p_status -> 'recovery' -> 'outages' -> 0 end as o) s;
$$;

create or replace function meganet.send_base_station_mail(p_now timestamptz default pg_catalog.now())
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_site    text := coalesce((select m.value from meganet.app_meta m where m.key = 'site_url'),
                             'https://floodwarning.net/');
  v_after   integer := meganet.base_station_mail_after();
  v_admins  text[];
  v_ids     bigint[];
  v_lines   text;
  v_first   text;
  v_n       integer;
  v_held    integer := 0;
  v_down    integer := 0;
  v_back    integer := 0;
begin
  -- Once at a time, as the findings' own run is.
  if not pg_catalog.pg_try_advisory_xact_lock(5900216) then
    return pg_catalog.jsonb_build_object('skipped', 'another run is under way');
  end if;
  if not meganet.base_station_mail_on() then
    return pg_catalog.jsonb_build_object('off', true);
  end if;

  select pg_catalog.array_agg(distinct meganet.mail_address(a.id))
    into v_admins
    from meganet.app_user a
    join auth.users u on u.id = a.id
   where a.role = 'admin'
     and a.status <> 'declined'
     and u.email_confirmed_at is not null;

  begin
  -- 1. Offline: an open finding nobody was told about, its station unheard
  --    for the wait — and not its fourth message in a day.
  with due as (
    select h.id, h.ingest_token_id,
           coalesce(nullif(pg_catalog.btrim(t.label), ''), 'Ingest point ' || h.ingest_token_id) as label,
           b.last_seen_at, b.status, b.version,
           (select count(*) from meganet.base_station_mail m
             where m.ingest_token_id = h.ingest_token_id
               and m.down_told_at > p_now - interval '24 hours') as told_today
      from meganet.health_finding h
      join meganet.base_station b on b.ingest_token_id = h.ingest_token_id
      join meganet.ingest_token t on t.id = h.ingest_token_id
     where h.source = 'base-stations' and h.kind = 'base-station-quiet' and h.cleared_at is null
       and b.last_seen_at <= p_now - v_after * interval '1 minute'
       and not exists (select 1 from meganet.base_station_mail m where m.finding_id = h.id)
  )
  select pg_catalog.array_agg(d.id order by d.last_seen_at) filter (where d.told_today < 3),
         pg_catalog.string_agg(
           '  • ' || d.label || ' — last heard '
             || pg_catalog.to_char(d.last_seen_at at time zone 'Australia/Brisbane', 'DD Mon HH24:MI')
             || ' (' || meganet.health_span(extract(epoch from p_now - d.last_seen_at)) || ' ago). '
             || meganet.base_station_link_words(d.status, d.version),
           E'\n' order by d.last_seen_at) filter (where d.told_today < 3),
         pg_catalog.min(d.label) filter (where d.told_today < 3),
         count(*) filter (where d.told_today < 3),
         count(*) filter (where d.told_today >= 3)
    into v_ids, v_lines, v_first, v_n, v_held
    from due d;

  if v_n > 0 and meganet.account_mail_one(
       v_admins,
       case when v_n = 1 then 'Flood-Net: ' || v_first || ' is offline'
            else 'Flood-Net: ' || v_n || ' base stations are offline' end,
       case when v_n = 1 then 'This base station has stopped checking in:'
            else 'These base stations have stopped checking in:' end
         || E'\n\n' || v_lines || E'\n\n'
         || 'What only its receivers hear is not arriving while it is away. A base station that is still running '
         || 'keeps what it hears and sends it when it is back.' || E'\n\n'
         || 'Base Stations: ' || v_site || '?tab=basestations' || E'\n\n'
         || 'You will be told when it is back. These messages go to Flood-Net''s administrators once a base station '
         || 'has not been heard from for ' || v_after || ' minutes; an administrator can turn them off on the Base Stations tab.') then
    insert into meganet.base_station_mail (finding_id, ingest_token_id, down_told_at)
    select h.id, h.ingest_token_id, pg_catalog.clock_timestamp()
      from meganet.health_finding h
     where h.id = any (v_ids)
    on conflict (finding_id) do nothing;
    v_down := v_n;
  end if;
  exception when others then
    raise warning 'base_station_mail: the offline step failed: %', sqlerrm;
  end;

  begin
  -- 2. Back: a finding that was told about has cleared. Said only of a
  --    station that is checking in again, and only within a day of it — one
  --    that cleared because its token was revoked, or while these messages
  --    were off, is closed without a word.
  update meganet.base_station_mail m
     set up_told_at = pg_catalog.clock_timestamp()
    from meganet.health_finding h
    left join meganet.base_station b on b.ingest_token_id = h.ingest_token_id
   where h.id = m.finding_id and m.up_told_at is null and h.cleared_at is not null
     and (h.cleared_at < p_now - interval '24 hours'
          or b.ingest_token_id is null
          or meganet.base_station_state(b.mode, b.idle_s, b.last_seen_at, p_now) <> 'online');

  with due as (
    select m.finding_id,
           coalesce(nullif(pg_catalog.btrim(t.label), ''), 'Ingest point ' || h.ingest_token_id) as label,
           h.cleared_at, b.status,
           coalesce(case when h.evidence ->> 'last_seen_at' ~ '^\d{4}-\d\d-\d\d' then (h.evidence ->> 'last_seen_at')::timestamptz end, h.first_seen) as away_from
      from meganet.base_station_mail m
      join meganet.health_finding h on h.id = m.finding_id
      join meganet.base_station b on b.ingest_token_id = h.ingest_token_id
      join meganet.ingest_token t on t.id = h.ingest_token_id
     where m.up_told_at is null and h.cleared_at is not null
  )
  select pg_catalog.array_agg(d.finding_id order by d.cleared_at),
         pg_catalog.string_agg(
           '  • ' || d.label || ' — checking in again, after ' || meganet.health_span(extract(epoch from d.cleared_at - d.away_from))
             || ' away (last heard ' || pg_catalog.to_char(d.away_from at time zone 'Australia/Brisbane', 'DD Mon HH24:MI') || ').'
             || meganet.base_station_back_words(d.status, d.cleared_at),
           E'\n' order by d.cleared_at),
         pg_catalog.min(d.label),
         count(*)
    into v_ids, v_lines, v_first, v_n
    from due d;

  if v_n > 0 and meganet.account_mail_one(
       v_admins,
       case when v_n = 1 then 'Flood-Net: ' || v_first || ' is back'
            else 'Flood-Net: ' || v_n || ' base stations are back' end,
       case when v_n = 1 then 'This base station is checking in again:'
            else 'These base stations are checking in again:' end
         || E'\n\n' || v_lines || E'\n\n'
         || 'What it kept while it was away is sent as soon as it is back; the Base Stations tab shows what is still waiting.' || E'\n\n'
         || 'Base Stations: ' || v_site || '?tab=basestations') then
    update meganet.base_station_mail set up_told_at = pg_catalog.clock_timestamp() where finding_id = any (v_ids);
    v_back := v_n;
  end if;
  exception when others then
    raise warning 'base_station_mail: the back-online step failed: %', sqlerrm;
  end;

  return pg_catalog.jsonb_build_object('down', v_down, 'back', v_back, 'held', v_held);
end;
$$;

create or replace function meganet.admin_base_station_bands(p_id bigint, p_days integer default 2)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now   timestamptz := pg_catalog.now();
  v_days  integer := greatest(1, least(7, coalesce(p_days, 2)));
  v_from  timestamptz;
  v_lat   double precision;
  v_lon   double precision;
  v_rows  jsonb;
begin
  perform meganet.admin_require();
  if not exists (select 1 from meganet.ingest_token t where t.id = p_id) then
    raise exception 'no ingest token %', p_id using errcode = '22023';
  end if;
  v_from := pg_catalog.date_trunc('hour', v_now) - pg_catalog.make_interval(days => v_days);

  -- Where it is, as 0081 has it: what it last said, else its host station.
  select coalesce(case when pg_catalog.jsonb_typeof(b.status -> 'location' -> 'lat') = 'number' then case when (b.status -> 'location' ->> 'lat')::numeric between -90 and 90 then (b.status -> 'location' ->> 'lat')::double precision end end,
                  h.lat::double precision),
         coalesce(case when pg_catalog.jsonb_typeof(b.status -> 'location' -> 'lon') = 'number' then case when (b.status -> 'location' ->> 'lon')::numeric between -180 and 180 then (b.status -> 'location' ->> 'lon')::double precision end end,
                  h.lon::double precision)
    into v_lat, v_lon
    from meganet.ingest_token t
    left join meganet.base_station b on b.ingest_token_id = t.id
    left join meganet.station h on h.id = t.host_station_id
   where t.id = p_id;

  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           't', extract(epoch from s.bucket)::bigint, 'key', s.rx_key, 'center_hz', s.center_hz, 'rate', s.rate,
           'n', s.n, 'floor_db', pg_catalog.round(s.floor_db::numeric, 1),
           'low', pg_catalog.translate(pg_catalog.encode(s.low, 'base64'), E'\n', ''),
           'mid', pg_catalog.translate(pg_catalog.encode(s.mid, 'base64'), E'\n', ''))
           order by s.bucket, s.rx_key, s.center_hz, s.rate)
    into v_rows
    from meganet.base_station_spectrum_hourly s
   where s.ingest_token_id = p_id and s.bucket >= v_from;

  return pg_catalog.jsonb_build_object(
    'now', v_now, 'days', v_days, 'from', v_from,
    'to', (select m.value from meganet.app_meta m where m.key = 'spectrum_rolled_to'),
    'site', case when v_lat is not null and v_lon is not null then pg_catalog.jsonb_build_object('lat', v_lat, 'lon', v_lon) end,
    'rows', coalesce(v_rows, '[]'::jsonb));
end;
$$;

create or replace function meganet.admin_base_station_ingest(p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now    timestamptz := pg_catalog.now();
  v_days   integer := greatest(1, least(90, coalesce(p_days, 7)));
  v_from   timestamptz;
  v_to     timestamptz;
  v_out    jsonb;
  v_net    jsonb;
  v_dlist  jsonb;
  c_min    constant integer := 3;   -- decodes before a station counts, as 0081
  c_paths  constant integer := 8;   -- a stranger's paths, the busiest
begin
  perform meganet.admin_require();
  v_from := v_now - pg_catalog.make_interval(days => v_days);

  with src as materialized (
    select r.ingest_token_id as tok, r.point_id, coalesce(r.protocol, 'alert') as protocol, r.station as id, r.path,
           (r.bucket at time zone 'UTC')::date as day, r.n, r.n_ok, r.n_undecoded, r.n_dup, r.n_bad, r.last_heard,
           r.first_heard, r.snr_sum, r.snr_n, r.freq_min, r.freq_max
      from meganet.reception_hourly r
     where v_days <= 14 and r.bucket >= v_from and r.survey is null
    union all
    select r.ingest_token_id, r.point_id, coalesce(r.protocol, 'alert'), r.station, r.path,
           r.bucket, r.n, r.n_ok, r.n_undecoded, r.n_dup, r.n_bad, r.last_heard,
           r.first_heard, r.snr_sum, r.snr_n, r.freq_min, r.freq_max
      from meganet.reception_daily r
     where v_days > 14 and r.bucket >= (v_from at time zone 'UTC')::date and r.survey is null),
  -- A station a base station decoded: the ID, and how often.
  ids as (
    select s.tok, s.protocol, s.id, pg_catalog.sum(s.n_ok)::bigint as ok
      from src s where s.id is not null
     group by s.tok, s.protocol, s.id
    having pg_catalog.sum(s.n_ok) > 0),
  counted as (
    select i.tok, i.protocol, i.id, i.ok,
           case when i.protocol = 'alert2'
                then (select st.id from meganet.station st where st.alert2_station_id = i.id and st.deleted_at is null order by st.id limit 1)
                else (select se.station_id from meganet.sensor se where se.alert_id = i.id order by se.station_id, se.ord limit 1) end as station_id,
           case when i.protocol = 'alert2' then null
                else (select se.type from meganet.sensor se where se.alert_id = i.id order by se.station_id, se.ord limit 1) end as sensor_type,
           case when i.protocol = 'alert2'
                then exists (select 1 from meganet.station st where st.alert2_station_id = i.id and st.deleted_at is null)
                else exists (select 1 from meganet.sensor se where se.alert_id = i.id) end as known,
           not exists (select 1 from ids o where o.protocol = i.protocol and o.id = i.id and o.tok <> i.tok) as only_here
      from ids i where i.ok >= c_min),
  proto as (
    select s.tok, s.protocol,
           pg_catalog.sum(s.n)::bigint as n, pg_catalog.sum(s.n_ok)::bigint as ok,
           pg_catalog.sum(s.n_undecoded)::bigint as undecoded, pg_catalog.sum(s.n_dup)::bigint as dup,
           pg_catalog.sum(s.n_bad)::bigint as bad, pg_catalog.max(s.last_heard) as last
      from src s group by s.tok, s.protocol),
  proto_j as (
    select p.tok, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'protocol', p.protocol, 'n', p.n, 'ok', p.ok, 'undecoded', p.undecoded, 'dup', p.dup, 'bad', p.bad, 'last', p.last,
             'ids', (select pg_catalog.count(*) from counted c where c.tok = p.tok and c.protocol = p.protocol),
             'known', (select pg_catalog.count(*) from counted c where c.tok = p.tok and c.protocol = p.protocol and c.known),
             'only_here', (select pg_catalog.count(*) from counted c where c.tok = p.tok and c.protocol = p.protocol and c.only_here))
             order by p.protocol) as j
      from proto p group by p.tok),
  -- 0124: the UTC days the period has, and each counted station's decoded
  -- messages on each of them, from the same rows — nothing read again.
  dlist as (select distinct s.day from src s),
  idday as (
    select s.tok, s.protocol, s.id, s.day, pg_catalog.sum(s.n_ok)::bigint as ok
      from src s where s.id is not null
     group by s.tok, s.protocol, s.id, s.day
    having pg_catalog.sum(s.n_ok) > 0),
  idday_j as (
    select c.tok, c.protocol, c.id, pg_catalog.jsonb_agg(coalesce(q.ok, 0) order by dl.day) as j
      from counted c
      cross join dlist dl
      left join idday q on q.tok = c.tok and q.protocol = c.protocol and q.id = c.id and q.day = dl.day
     group by c.tok, c.protocol, c.id),
  -- 0112: each station counted, by name: [protocol, id, decoded, the register's
  -- station, its sensor type (legacy), only here] — and since 0124 its decoded
  -- messages a day, one number for each of `day_list`. The tab groups them.
  ids_j as (
    select c.tok, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
             c.protocol, c.id, c.ok, c.station_id, c.sensor_type, c.only_here, coalesce(dd.j, '[]'::jsonb)) order by c.protocol, c.ok desc, c.id) as j
      from counted c
      left join idday_j dd on dd.tok = c.tok and dd.protocol = c.protocol and dd.id = c.id
     group by c.tok),
  -- 0112: the way each ALERT2 message came: its repeater path, named where the
  -- register knows the address.
  path as (
    select s.tok, s.protocol, coalesce(s.path, '{}'::integer[]) as path, pg_catalog.sum(s.n_ok)::bigint as ok,
           pg_catalog.count(distinct s.id) filter (where s.n_ok > 0) as ids
      from src s where s.protocol = 'alert2'
     group by s.tok, s.protocol, coalesce(s.path, '{}'::integer[])
    having pg_catalog.sum(s.n_ok) > 0),
  path_j as (
    select p.tok, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'protocol', p.protocol, 'path', pg_catalog.to_jsonb(p.path), 'ok', p.ok, 'ids', p.ids,
             'names', (select coalesce(pg_catalog.jsonb_agg(
                         (select st.name from meganet.station st where st.alert2_station_id = e.a and st.deleted_at is null order by st.id limit 1)
                         order by e.i), '[]'::jsonb)
                         from pg_catalog.unnest(p.path) with ordinality as e(a, i)))
             order by p.ok desc, p.path) as j
      from path p group by p.tok),
  -- 0114: the stations the register does not hold, each with what might say
  -- whose it is. Summed once by receiver and path, then read per station.
  sdet as (
    select s.tok, s.protocol, s.id, s.point_id, coalesce(s.path, '{}'::integer[]) as path,
           pg_catalog.sum(s.n)::bigint as n, pg_catalog.sum(s.n_ok)::bigint as ok,
           pg_catalog.sum(s.snr_sum) as snr_sum, pg_catalog.sum(s.snr_n)::bigint as snr_n,
           pg_catalog.min(s.freq_min) as fmin, pg_catalog.max(s.freq_max) as fmax,
           pg_catalog.min(s.first_heard) as first, pg_catalog.max(s.last_heard) as last
      from src s
     where exists (select 1 from counted c where c.tok = s.tok and c.protocol = s.protocol and c.id = s.id and not c.known)
     group by s.tok, s.protocol, s.id, s.point_id, coalesce(s.path, '{}'::integer[])),
  strangers_j as (
    select c.tok, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'protocol', c.protocol, 'id', c.id, 'ok', c.ok, 'only_here', c.only_here,
             'n', a.n, 'first', a.first, 'last', a.last, 'snr', a.snr, 'fmin', a.fmin, 'fmax', a.fmax,
             'days', (select pg_catalog.count(distinct s.day) from src s
                       where s.tok = c.tok and s.protocol = c.protocol and s.id = c.id and s.n_ok > 0),
             -- The first day the daily rollup has it at this base station, however long ago.
             'since', (select pg_catalog.min(d.bucket) from meganet.reception_daily d
                        where d.station = c.id and d.ingest_token_id = c.tok and coalesce(d.protocol, 'alert') = c.protocol
                          and d.survey is null and d.n_ok > 0),
             'points', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(q.point_id, q.ok, q.fmin, q.fmax, q.snr) order by q.ok desc, q.point_id)
                          from (select d.point_id, pg_catalog.sum(d.ok)::bigint as ok, pg_catalog.min(d.fmin) as fmin, pg_catalog.max(d.fmax) as fmax,
                                       pg_catalog.round((pg_catalog.sum(d.snr_sum) / nullif(pg_catalog.sum(d.snr_n), 0))::numeric, 1) as snr
                                  from sdet d where d.tok = c.tok and d.protocol = c.protocol and d.id = c.id
                                 group by d.point_id having pg_catalog.sum(d.ok) > 0) q),
             'paths', case when c.protocol = 'alert2' then
                        (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(pg_catalog.to_jsonb(q.path), q.ok, q.snr) order by q.ok desc, q.path)
                           from (select d.path, pg_catalog.sum(d.ok)::bigint as ok,
                                        pg_catalog.round((pg_catalog.sum(d.snr_sum) / nullif(pg_catalog.sum(d.snr_n), 0))::numeric, 1) as snr
                                   from sdet d where d.tok = c.tok and d.protocol = c.protocol and d.id = c.id
                                  group by d.path having pg_catalog.sum(d.ok) > 0
                                  order by pg_catalog.sum(d.ok) desc, d.path limit c_paths) q) end)
             order by c.ok desc, c.protocol, c.id) as j
      from counted c
      cross join lateral (
        select pg_catalog.sum(d.n)::bigint as n, pg_catalog.min(d.first) as first, pg_catalog.max(d.last) as last,
               pg_catalog.min(d.fmin) as fmin, pg_catalog.max(d.fmax) as fmax,
               pg_catalog.round((pg_catalog.sum(d.snr_sum) / nullif(pg_catalog.sum(d.snr_n), 0))::numeric, 1) as snr
          from sdet d where d.tok = c.tok and d.protocol = c.protocol and d.id = c.id) a
     where not c.known
     group by c.tok),
  rx as (
    select s.tok, s.point_id, s.protocol, pg_catalog.sum(s.n)::bigint as n, pg_catalog.sum(s.n_ok)::bigint as ok,
           pg_catalog.count(distinct s.id) filter (where s.n_ok > 0) as ids, pg_catalog.max(s.last_heard) as last
      from src s group by s.tok, s.point_id, s.protocol),
  rx_j as (
    select x.tok, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'point_id', x.point_id, 'protocol', x.protocol, 'n', x.n, 'ok', x.ok, 'ids', x.ids, 'last', x.last,
             'name', (select q.name from meganet.ingest_point_report q
                       where q.ingest_token_id = x.tok and q.point_id = x.point_id order by q.reported_at desc limit 1))
             order by x.point_id, x.protocol) as j
      from rx x group by x.tok),
  day as (
    select s.tok, s.day,
           pg_catalog.sum(s.n_ok) filter (where s.protocol = 'alert')::bigint as alert,
           pg_catalog.sum(s.n_ok) filter (where s.protocol = 'alert2')::bigint as alert2,
           pg_catalog.sum(s.n)::bigint as n,
           pg_catalog.sum(s.n) filter (where s.protocol = 'alert')::bigint as alert_n,
           pg_catalog.sum(s.n) filter (where s.protocol = 'alert2')::bigint as alert2_n,
           pg_catalog.count(distinct s.id) filter (where s.protocol = 'alert' and s.n_ok > 0) as alert_ids,
           pg_catalog.count(distinct s.id) filter (where s.protocol = 'alert2' and s.n_ok > 0) as alert2_ids
      from src s group by s.tok, s.day),
  day_j as (
    select d.tok, pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(d.day, coalesce(d.alert, 0), coalesce(d.alert2, 0), d.n,
             coalesce(d.alert_n, 0), coalesce(d.alert2_n, 0), d.alert_ids, d.alert2_ids) order by d.day) as j
      from day d group by d.tok)
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', t.id, 'label', t.label, 'revoked', t.revoked_at is not null,
           'host_station', (select h.name from meganet.station h where h.id = t.host_station_id),
           'protocols', coalesce(p.j, '[]'::jsonb), 'receivers', coalesce(x.j, '[]'::jsonb), 'days', coalesce(d.j, '[]'::jsonb),
           'ids', coalesce(i.j, '[]'::jsonb), 'paths', coalesce(w.j, '[]'::jsonb),
           'strangers', coalesce(g.j, '[]'::jsonb),
           -- Where it is, as 0081: what it last said, else its host station.
           'site', (select case when z.lat is null or z.lon is null then null else pg_catalog.jsonb_build_object('lat', z.lat, 'lon', z.lon) end
                      from (select coalesce(case when pg_catalog.jsonb_typeof(b.status -> 'location' -> 'lat') = 'number' then case when (b.status -> 'location' ->> 'lat')::numeric between -90 and 90 then (b.status -> 'location' ->> 'lat')::double precision end end,
                                            (select h.lat::double precision from meganet.station h where h.id = t.host_station_id)) as lat,
                                   coalesce(case when pg_catalog.jsonb_typeof(b.status -> 'location' -> 'lon') = 'number' then case when (b.status -> 'location' ->> 'lon')::numeric between -180 and 180 then (b.status -> 'location' ->> 'lon')::double precision end end,
                                            (select h.lon::double precision from meganet.station h where h.id = t.host_station_id)) as lon
                              from (select 1) one left join meganet.base_station b on b.ingest_token_id = t.id) z))
           order by t.label, t.id),
         (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('protocol', w.protocol, 'ids', w.ids, 'known', w.known) order by w.protocol)
            from (select c.protocol, pg_catalog.count(distinct c.id) as ids, pg_catalog.count(distinct c.id) filter (where c.known) as known
                    from counted c group by c.protocol) w),
         (select pg_catalog.jsonb_agg(dl.day order by dl.day) from dlist dl)
    into v_out, v_net, v_dlist
    from meganet.ingest_token t
    left join proto_j p on p.tok = t.id
    left join rx_j x on x.tok = t.id
    left join day_j d on d.tok = t.id
    left join ids_j i on i.tok = t.id
    left join path_j w on w.tok = t.id
    left join strangers_j g on g.tok = t.id
   where p.tok is not null or exists (select 1 from meganet.base_station b where b.ingest_token_id = t.id);

  if v_days <= 14 then
    select pg_catalog.max(r.bucket) + interval '1 hour' into v_to from meganet.reception_hourly r where r.bucket >= v_from;
  else
    select (pg_catalog.max(r.bucket) + 1)::timestamp at time zone 'UTC' into v_to
      from meganet.reception_daily r where r.bucket >= (v_from at time zone 'UTC')::date;
  end if;

  return pg_catalog.jsonb_build_object(
    'now', v_now, 'days', v_days, 'from', v_from, 'to', v_to, 'min_decodes', c_min,
    'stations', coalesce(v_out, '[]'::jsonb), 'network', coalesce(v_net, '[]'::jsonb),
    'day_list', coalesce(v_dlist, '[]'::jsonb));
end;
$$;

insert into meganet.app_meta (key, value) values ('schema_version', '140')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
