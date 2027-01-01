-- 0141_survey_limits.sql — limits on the time and the owner of a site-survey frame.
--
-- Forward-only, idempotent, no begin/commit — see db/README.md.
--
-- What it does: a survey frame must be heard within the last week and not more
-- than an hour ahead; a survey id belongs to the receiver that first used it;
-- and survey_summary() refuses a survey that spans more than 14 days.
--
-- report_receptions() and survey_summary() are 0047's and 0072's as they stood,
-- with those checks added. create or replace keeps their grants.

create or replace function meganet.report_receptions(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token    bigint;
  v_point    text;
  v_recv     text;
  v_rows     jsonb;
  r          jsonb;
  i          integer := -1;
  v_ok       integer := 0;
  v_dup      integer := 0;
  v_rej      jsonb := '[]'::jsonb;
  v_at       timestamptz;
  v_src      text;
  v_lat      double precision;
  v_lon      double precision;
  v_n        integer;
begin
  v_token := meganet.ingest_token_id();
  if payload is null or pg_catalog.jsonb_typeof(payload) <> 'object' then
    raise exception 'report_receptions takes an object' using errcode = '22023';
  end if;
  v_point := pg_catalog.lower(nullif(pg_catalog.btrim(coalesce(payload ->> 'point_id', '')), ''));
  if v_point is null or v_point !~ '^[a-z0-9][a-z0-9._-]{2,63}$' then
    raise exception 'point_id must be 3-64 characters of a-z, 0-9, dot, dash or underscore' using errcode = '22023';
  end if;
  v_recv := pg_catalog.lower(coalesce(payload ->> 'receiver', ''));
  if v_recv not in ('quansheng', 'ert-a2', 'rtl-sdr', 'serial') then
    raise exception 'receiver must be quansheng, ert-a2, rtl-sdr or serial' using errcode = '22023';
  end if;
  v_rows := payload -> 'receptions';
  if pg_catalog.jsonb_typeof(v_rows) <> 'array' then
    raise exception 'receptions must be an array' using errcode = '22023';
  end if;
  if pg_catalog.jsonb_array_length(v_rows) > 1000 then
    raise exception 'batch of % exceeds the 1000-reception limit — split it', pg_catalog.jsonb_array_length(v_rows) using errcode = '22023';
  end if;

  for r in select * from pg_catalog.jsonb_array_elements(v_rows) loop
    i := i + 1;
    begin
      v_at := meganet.as_ts(r -> 'heard_at', 'heard_at');
      if v_at is null then raise exception 'heard_at is missing'; end if;
      if v_at < '1990-01-01' then raise exception 'heard_at % is before 1990 — a dead clock', v_at; end if;
      if v_at > pg_catalog.now() + interval '1 day' then raise exception 'heard_at % is more than a day in the future', v_at; end if;
      -- A frame tagged with a survey: a sensible time, and one receiver's id
      -- per survey (0141).
      if pg_catalog.jsonb_typeof(r -> 'detail') = 'object' and pg_catalog.octet_length((r -> 'detail')::text) <= 2048
         and (r -> 'detail') ? 'survey' then
        if v_at < pg_catalog.now() - interval '7 days' then
          raise exception 'a survey frame heard at % is more than a week old', v_at;
        end if;
        if v_at > pg_catalog.now() + interval '1 hour' then
          raise exception 'a survey frame heard at % is in the future', v_at;
        end if;
        if exists (select 1 from meganet.reception z
                    where z.detail ? 'survey' and z.detail ->> 'survey' = r -> 'detail' ->> 'survey'
                      and z.ingest_token_id <> v_token) then
          raise exception 'that survey belongs to another receiver';
        end if;
      end if;
      v_src := pg_catalog.lower(coalesce(r ->> 'location_source', 'none'));
      if v_src not in ('gps', 'browser', 'manual', 'station', 'heard', 'none') then raise exception 'unknown location_source %', v_src; end if;
      v_lat := case when pg_catalog.jsonb_typeof(r -> 'lat') = 'number' then (r ->> 'lat')::double precision end;
      v_lon := case when pg_catalog.jsonb_typeof(r -> 'lon') = 'number' then (r ->> 'lon')::double precision end;
      if v_lat is null or v_lon is null then v_src := 'none'; v_lat := null; v_lon := null; end if;
      if v_src = 'none' then v_lat := null; v_lon := null; end if;

      insert into meganet.reception
        (ingest_token_id, point_id, receiver, heard_at, protocol, alert_id, value_raw, payload_hex, ok, fault,
         rssi_dbm, level_dbfs, nf_dbm, votes, lat, lon, accuracy_m, location_source, location_approx, speed_mps, heading_deg, detail)
      values
        (v_token, v_point, v_recv, v_at,
         nullif(r ->> 'protocol', ''),
         case when pg_catalog.jsonb_typeof(r -> 'alert_id') = 'number' then (r ->> 'alert_id')::integer end,
         case when pg_catalog.jsonb_typeof(r -> 'value_raw') = 'number' then (r ->> 'value_raw')::integer end,
         nullif(r ->> 'payload_hex', ''),
         coalesce((r ->> 'ok')::boolean, false),
         nullif(r ->> 'fault', ''),
         case when pg_catalog.jsonb_typeof(r -> 'rssi_dbm') = 'number' then (r ->> 'rssi_dbm')::real end,
         case when pg_catalog.jsonb_typeof(r -> 'level_dbfs') = 'number' then (r ->> 'level_dbfs')::real end,
         case when pg_catalog.jsonb_typeof(r -> 'nf_dbm') = 'number' then (r ->> 'nf_dbm')::real end,
         case when pg_catalog.jsonb_typeof(r -> 'votes') = 'number' then (r ->> 'votes')::smallint end,
         v_lat, v_lon,
         case when pg_catalog.jsonb_typeof(r -> 'accuracy_m') = 'number' then (r ->> 'accuracy_m')::real end,
         v_src,
         -- Only GPS may be exact, whatever the caller says.
         v_src <> 'gps',
         case when pg_catalog.jsonb_typeof(r -> 'speed_mps') = 'number' then (r ->> 'speed_mps')::real end,
         case when pg_catalog.jsonb_typeof(r -> 'heading_deg') = 'number' then (r ->> 'heading_deg')::real end,
         case when pg_catalog.jsonb_typeof(r -> 'detail') = 'object' and pg_catalog.octet_length((r -> 'detail')::text) <= 2048 then r -> 'detail' else '{}'::jsonb end)
      on conflict do nothing;
      get diagnostics v_n = row_count;
      if v_n = 1 then v_ok := v_ok + 1; else v_dup := v_dup + 1; end if;
    exception when others then
      v_rej := v_rej || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('i', i, 'why', sqlerrm));
    end;
  end loop;

  return pg_catalog.jsonb_build_object('accepted', v_ok, 'duplicates', v_dup, 'rejected', v_rej);
end;
$$;

create or replace function meganet.survey_summary(p_survey text, p_match_s integer default 10)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_w     interval;
  v_t0    timestamptz;
  v_t1    timestamptz;
  v_paths text[];
  v_head  jsonb;
  v_rows  jsonb;
  v_slots integer;
  v_radio smallint[];
begin
  if not meganet.is_editor() then
    raise exception 'site surveys are for editors' using errcode = '42501';
  end if;
  v_w := pg_catalog.make_interval(secs => greatest(1, least(coalesce(p_match_s, 10), 300)));
  v_radio := array(select p.code from meganet.protocol p where p.key in ('alert', 'alert2'));

  select pg_catalog.min(x.heard_at), pg_catalog.max(x.heard_at),
         pg_catalog.array_agg(distinct 'serial-monitor/' || x.point_id)
    into v_t0, v_t1, v_paths
    from meganet.reception x
   where x.detail ? 'survey' and x.detail ->> 'survey' = p_survey;
  if v_t0 is null then
    return null;
  end if;
  -- The reading scan below covers the survey's whole span: keep it to 14 days (0141).
  if v_t1 - v_t0 > interval '14 days' then
    raise exception 'this survey spans more than 14 days (% to %)', v_t0, v_t1
      using errcode = '22023';
  end if;

  -- Twenty-minute slots with anything heard: how long it was listening.
  select pg_catalog.count(distinct pg_catalog.date_bin(interval '20 minutes', x.heard_at, v_t0))
    into v_slots
    from meganet.reception x
   where x.detail ? 'survey' and x.detail ->> 'survey' = p_survey;

  select pg_catalog.jsonb_build_object(
           'id', p_survey,
           'name', pg_catalog.max(x.detail ->> 'survey_name'),
           'token_label', pg_catalog.max(t.label),
           'first_heard', v_t0, 'last_heard', v_t1,
           'listening_h', pg_catalog.round(v_slots / 3.0, 1),
           'match_s', pg_catalog.date_part('epoch', v_w)::integer,
           'frames', pg_catalog.count(*),
           'ok', pg_catalog.count(*) filter (where x.ok),
           'bad', pg_catalog.count(*) filter (where not x.ok and x.alert_id is not null),
           'undecoded', pg_catalog.count(*) filter (where x.alert_id is null),
           'lat', pg_catalog.avg(x.lat), 'lon', pg_catalog.avg(x.lon),
           'gps', coalesce(pg_catalog.bool_or(x.location_source = 'gps'), false),
           'location_source', pg_catalog.max(x.location_source),
           'points', (select pg_catalog.jsonb_agg(pp order by pp.point_id) from (
                        select y.point_id, y.receiver,
                               pg_catalog.max(case when pg_catalog.jsonb_typeof(meganet.reception_detail(y) -> 'freq_mhz') = 'number' then (meganet.reception_detail(y) ->> 'freq_mhz')::numeric end) as freq_mhz,
                               pg_catalog.count(*) filter (where y.ok) as ok,
                               pg_catalog.count(*) filter (where not y.ok and y.alert_id is not null) as bad,
                               pg_catalog.count(*) filter (where y.alert_id is null) as undecoded
                          from meganet.reception y
                         where y.detail ? 'survey' and y.detail ->> 'survey' = p_survey
                         group by y.point_id, y.receiver) pp))
    into v_head
    from meganet.reception x
    join meganet.ingest_token t on t.id = x.ingest_token_id
   where x.detail ? 'survey' and x.detail ->> 'survey' = p_survey;

  with sv as (
    select x.alert_id, x.value_raw, x.heard_at, x.ok, x.point_id, x.rssi_dbm, x.level_dbfs,
           case when pg_catalog.jsonb_typeof(meganet.reception_detail(x) -> 'snr_db') = 'number' then (meganet.reception_detail(x) ->> 'snr_db')::real
                when x.rssi_dbm is not null and x.nf_dbm is not null then x.rssi_dbm - x.nf_dbm end as snr_db,
           case when pg_catalog.jsonb_typeof(meganet.reception_detail(x) -> 'freq_mhz') = 'number' then (meganet.reception_detail(x) ->> 'freq_mhz')::numeric end as freq_mhz
      from meganet.reception x
     where x.detail ? 'survey' and x.detail ->> 'survey' = p_survey and x.alert_id is not null
  ),
  heard as (
    select s.alert_id,
           pg_catalog.count(*) filter (where s.ok) as ok,
           pg_catalog.count(*) filter (where not s.ok) as bad,
           pg_catalog.min(s.heard_at) filter (where s.ok) as first_heard,
           pg_catalog.max(s.heard_at) filter (where s.ok) as last_heard,
           pg_catalog.percentile_disc(array[0.1, 0.5, 0.9]) within group (order by s.level_dbfs) filter (where s.ok and s.level_dbfs is not null) as level_dbfs,
           pg_catalog.percentile_disc(array[0.1, 0.5, 0.9]) within group (order by s.rssi_dbm) filter (where s.ok and s.rssi_dbm is not null) as rssi_dbm,
           pg_catalog.percentile_disc(0.5) within group (order by s.snr_db) filter (where s.ok and s.snr_db is not null) as snr_db,
           pg_catalog.array_agg(distinct s.freq_mhz) filter (where s.freq_mhz is not null) as freqs,
           pg_catalog.array_agg(distinct s.point_id) as points
      from sv s
     group by s.alert_id
  ),
  -- The site's good frames as transmissions: one per address and value within 5 s.
  svt as (
    select q.alert_id, q.value_raw, q.heard_at
      from (select s.alert_id, s.value_raw, s.heard_at,
                   pg_catalog.lag(s.heard_at) over (partition by s.alert_id, s.value_raw order by s.heard_at) as prev
              from sv s
             where s.ok and s.value_raw is not null) q
     where q.prev is null or q.heard_at - q.prev > interval '5 seconds'
  ),
  only_here as (
    select t.alert_id, pg_catalog.count(*) as n
      from svt t
     where not exists (
             select 1 from meganet.reading r
              where r.addr = 'a:' || t.alert_id
                and r.reading_ts between t.heard_at - v_w and t.heard_at + v_w
                and r.value_raw = t.value_raw
                and not (coalesce(r.path, '') = any (v_paths)
                         and not exists (select 1 from pg_catalog.unnest(r.dup_paths) d where d <> all (v_paths))))
     group by t.alert_id
  ),
  -- What the network stored over the same days, less what only the survey stored.
  net as (
    select q.alert_id, q.value_raw, q.reading_ts
      from (select r.alert_id, r.value_raw, r.reading_ts,
                   pg_catalog.lag(r.reading_ts) over (partition by r.alert_id, r.value_raw order by r.reading_ts) as prev
              from meganet.reading r
             where r.reading_ts between v_t0 and v_t1
               and r.alert_id is not null
               and r.protocol = any (v_radio)
               and not (coalesce(r.path, '') = any (v_paths)
                        and not exists (select 1 from pg_catalog.unnest(r.dup_paths) d where d <> all (v_paths)))) q
     where q.prev is null or q.reading_ts - q.prev > interval '5 seconds'
  ),
  sent as (
    select n.alert_id,
           pg_catalog.count(*) as sent,
           pg_catalog.count(*) filter (where exists (
             select 1 from meganet.reception s
              where s.alert_id = n.alert_id and s.heard_at between n.reading_ts - v_w and n.reading_ts + v_w
                and s.value_raw = n.value_raw and s.ok
                and s.detail ? 'survey' and s.detail ->> 'survey' = p_survey)) as heard_of_sent
      from net n
     where exists (select 1 from meganet.reception s
                    where s.detail ? 'survey' and s.detail ->> 'survey' = p_survey
                      and s.heard_at between n.reading_ts - interval '20 minutes' and n.reading_ts + interval '20 minutes')
     group by n.alert_id
  )
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'alert_id', coalesce(h.alert_id, n.alert_id),
           'ok', coalesce(h.ok, 0), 'bad', coalesce(h.bad, 0),
           'first_heard', h.first_heard, 'last_heard', h.last_heard,
           'level_dbfs', h.level_dbfs, 'rssi_dbm', h.rssi_dbm, 'snr_db', h.snr_db,
           'freqs', h.freqs, 'points', h.points,
           'sent', coalesce(n.sent, 0), 'heard_of_sent', coalesce(n.heard_of_sent, 0),
           'only_here', coalesce(o.n, 0))
           order by coalesce(h.ok, 0) desc, coalesce(h.alert_id, n.alert_id))
    into v_rows
    from heard h
    full join sent n on n.alert_id = h.alert_id
    left join only_here o on o.alert_id = coalesce(h.alert_id, n.alert_id);

  return v_head || pg_catalog.jsonb_build_object('stations', coalesce(v_rows, '[]'::jsonb));
end;
$$;

insert into meganet.app_meta (key, value) values ('schema_version', '141')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
