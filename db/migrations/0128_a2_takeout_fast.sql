-- 0128_a2_takeout_fast.sql — take_out_held_relays() made light on the disk.
--
-- Why this file exists
-- ────────────────────
-- Supabase's third warning that the project "is depleting its Disk IO Budget"
-- (29 Nov 2026). The cause was 0126's day-by-day job, meganet-a2-takeout:
--
--   * Its 27 runs that finished (27 Nov 22:28 – 28 Nov 00:38 UTC) read 9.4 GB
--     off the disk between them, 347 MB and 53 s a run: 45 % of everything
--     the database read in the 27 hours after it restarted.
--   * From 28 Nov 00:43 UTC every run, 292 in a row, ran two minutes into the
--     statement timeout and rolled back, stuck on 23 November: a run every
--     five minutes, reading for two of them, for a day.
--
-- Both came from one statement: station_status's newest reading, worked out
-- again for each station and address the day touched, asked as
--   max(reading_ts) where (station_id = X) or (station_id is null and addr = Y)
-- No index serves an OR across two columns, so Postgres walked reading_ts's
-- index backwards over the whole table (1.1 M readings, 613 MB) until a row
-- matched — and for an address noise alone made, which the job leaves with
-- no reading at all, no row ever matches. Asked as two lookups, each is the
-- top entry of its own index (reading_station_idx, reading_pkey): an
-- index-only scan of a page or two.
--
-- The job was paused by hand at 01:00 UTC on 29 Nov (cron.alter_job active
-- false); this file turns it back on. It goes on from 23 November.
--
-- Also: the three temporary tables are analysed once filled, so their joins
-- to reading are planned on their real sizes.

-- ── 1. The function, as 0126 has it but for _held_last ─────────────────────

create or replace function meganet.take_out_held_relays(p_day date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_n integer;
  v_s integer;
begin
  drop table if exists pg_temp._held_rows, pg_temp._roll_hours, pg_temp._roll_days,
                       pg_temp._held_keys, pg_temp._held_last;

  create temporary table _held_rows on commit drop as
  select r.addr, r.reading_ts, r.value_raw, r.station_id, r.alert_id
    from meganet.reading r
    join meganet.reading_raw w on w.id = r.raw_id
   where r.reading_ts >= (p_day::timestamp at time zone 'UTC')
     and r.reading_ts <  ((p_day + 1)::timestamp at time zone 'UTC')
     and r.protocol = 2
     and r.alert_id is not null
     and r.dup_count = 0
     and r.value_raw = pg_catalog.trunc(r.value_raw)
     and r.value_raw between 0 and 999999999
     and w.frame is not null
     and not exists (select 1 from meganet.archive_day a
                      where a.table_name = 'reading' and a.day = p_day
                        and a.released_at is not null)
     and (select pg_catalog.cardinality(x.s) > 0
                 and x.s <@ (select pg_catalog.array_agg(h.a2_source) from meganet.a2_source_hold h)
            from (select meganet.a2_relay_sources(w.frame, r.alert_id, r.value_raw::bigint) as s) x);
  analyze pg_temp._held_rows;

  delete from meganet.reading r
   using pg_temp._held_rows g
   where r.addr = g.addr and r.reading_ts = g.reading_ts and r.value_raw = g.value_raw;

  -- The rollups those rows were counted in (as 0098 rebuilds them).


  create temporary table _roll_hours on commit drop as select distinct addr, pg_catalog.date_trunc('hour', reading_ts) as bucket from pg_temp._held_rows;
  analyze pg_temp._roll_hours;

  delete from meganet.reading_hourly h
   using pg_temp._roll_hours t
   where h.addr = t.addr and h.bucket = t.bucket;

  insert into meganet.reading_hourly (
    addr, bucket, alert_id, a2_station, a2_sensor, station_number, channel,
    station_id, unit,
    n, n_dup, n_val, raw_min, raw_max, raw_sum, raw_last,
    val_min, val_max, val_sum, val_last, first_ts, last_ts, rolled_at)
  select r.addr,
         pg_catalog.date_trunc('hour', r.reading_ts),
         pg_catalog.max(r.alert_id),
         pg_catalog.max(r.a2_station),
         pg_catalog.max(r.a2_sensor),
         pg_catalog.max(r.station_number),
         pg_catalog.max(r.channel),
         pg_catalog.max(r.station_id),
         pg_catalog.max(r.unit),
         pg_catalog.count(*)::integer,
         coalesce(pg_catalog.sum(r.dup_count), 0)::integer,
         pg_catalog.count(r.value)::integer,
         pg_catalog.min(r.value_raw),
         pg_catalog.max(r.value_raw),
         pg_catalog.sum(r.value_raw),
         (pg_catalog.array_agg(r.value_raw order by r.reading_ts desc, r.received_at desc))[1],
         pg_catalog.min(r.value),
         pg_catalog.max(r.value),
         pg_catalog.sum(r.value),
         (pg_catalog.array_agg(r.value order by r.reading_ts desc, r.received_at desc)
            filter (where r.value is not null))[1],
         pg_catalog.min(r.reading_ts),
         pg_catalog.max(r.reading_ts),
         pg_catalog.now()
    from meganet.reading r
    join pg_temp._roll_hours h
      on h.addr = r.addr and r.reading_ts >= h.bucket and r.reading_ts < h.bucket + interval '1 hour'
   group by r.addr, pg_catalog.date_trunc('hour', r.reading_ts)
  on conflict (addr, bucket) do update set
    alert_id = excluded.alert_id, station_number = excluded.station_number,
    a2_station = excluded.a2_station, a2_sensor  = excluded.a2_sensor,
    channel  = excluded.channel,  station_id     = excluded.station_id,
    unit     = excluded.unit,     n              = excluded.n,
    n_dup    = excluded.n_dup,    n_val          = excluded.n_val,
    raw_min  = excluded.raw_min,  raw_max        = excluded.raw_max,
    raw_sum  = excluded.raw_sum,  raw_last       = excluded.raw_last,
    val_min  = excluded.val_min,  val_max        = excluded.val_max,
    val_sum  = excluded.val_sum,  val_last       = excluded.val_last,
    first_ts = excluded.first_ts, last_ts        = excluded.last_ts,
    rolled_at = excluded.rolled_at;

  create temporary table _roll_days on commit drop as
  select distinct t.addr, (t.bucket at time zone 'UTC')::date as day
    from pg_temp._roll_hours t;

  delete from meganet.reading_daily d
   using pg_temp._roll_days t
   where d.addr = t.addr and d.bucket = t.day;

  insert into meganet.reading_daily (
    addr, bucket, alert_id, a2_station, a2_sensor, station_number, channel,
    station_id, unit,
    n, n_dup, n_val, raw_min, raw_max, raw_sum, raw_last,
    val_min, val_max, val_sum, val_last, first_ts, last_ts, rolled_at)
  select h.addr,
         (h.bucket at time zone 'UTC')::date,
         pg_catalog.max(h.alert_id),
         pg_catalog.max(h.a2_station),
         pg_catalog.max(h.a2_sensor),
         pg_catalog.max(h.station_number),
         pg_catalog.max(h.channel),
         pg_catalog.max(h.station_id),
         pg_catalog.max(h.unit),
         pg_catalog.sum(h.n)::integer,
         pg_catalog.sum(h.n_dup)::integer,
         pg_catalog.sum(h.n_val)::integer,
         pg_catalog.min(h.raw_min),
         pg_catalog.max(h.raw_max),
         pg_catalog.sum(h.raw_sum),
         (pg_catalog.array_agg(h.raw_last order by h.bucket desc))[1],
         pg_catalog.min(h.val_min),
         pg_catalog.max(h.val_max),
         pg_catalog.sum(h.val_sum),
         (pg_catalog.array_agg(h.val_last order by h.bucket desc)
            filter (where h.val_last is not null))[1],
         pg_catalog.min(h.first_ts),
         pg_catalog.max(h.last_ts),
         pg_catalog.now()
    from pg_temp._roll_days d
    join meganet.reading_hourly h
      on h.addr = d.addr
     and h.bucket >= (d.day::timestamp at time zone 'UTC')
     and h.bucket <  ((d.day + 1)::timestamp at time zone 'UTC')
   group by h.addr, (h.bucket at time zone 'UTC')::date
  on conflict (addr, bucket) do update set
    alert_id = excluded.alert_id, station_number = excluded.station_number,
    a2_station = excluded.a2_station, a2_sensor  = excluded.a2_sensor,
    channel  = excluded.channel,  station_id     = excluded.station_id,
    unit     = excluded.unit,     n              = excluded.n,
    n_dup    = excluded.n_dup,    n_val          = excluded.n_val,
    raw_min  = excluded.raw_min,  raw_max        = excluded.raw_max,
    raw_sum  = excluded.raw_sum,  raw_last       = excluded.raw_last,
    val_min  = excluded.val_min,  val_max        = excluded.val_max,
    val_sum  = excluded.val_sum,  val_last       = excluded.val_last,
    first_ts = excluded.first_ts, last_ts        = excluded.last_ts,
    rolled_at = excluded.rolled_at;

  -- station_status, again, for every station and address those rows touched:
  -- its newest reading that is left. last_seen_at follows it — a held report
  -- set it, and nothing else heard is on record to keep it later.

  create temporary table _held_keys on commit drop as
  select distinct coalesce(g.station_id, 'a:' || g.alert_id) as station_key, g.station_id, g.addr
    from pg_temp._held_rows g;
  analyze pg_temp._held_keys;

  create temporary table _held_last on commit drop as
  select k.station_key,
         -- Two lookups, not one with an OR: each is the newest entry of its
         -- own index (0128). The OR form could use neither, and walked every
         -- reading newest-first for an address with none left.
         case when k.station_id is not null
              then (select pg_catalog.max(r.reading_ts) from meganet.reading r
                     where r.station_id = k.station_id)
              else (select pg_catalog.max(r.reading_ts) from meganet.reading r
                     where r.addr = k.addr)
         end as last_ts
    from (select distinct on (station_key) station_key, station_id, addr from pg_temp._held_keys) k;

  -- An address nobody is on record for, left with no reading at all: its row
  -- was made by noise.
  delete from meganet.station_status ss
   using pg_temp._held_last l
   where ss.station_key = l.station_key and ss.station_id is null and l.last_ts is null
     and ss.station_key like 'a:%';

  update meganet.station_status ss
     set last_reading_at = l.last_ts,
         last_seen_at    = case when l.last_ts is null then null
                                else least(ss.last_seen_at, l.last_ts) end,
         updated_at      = pg_catalog.now()
    from pg_temp._held_last l
   where ss.station_key = l.station_key
     and (ss.last_reading_at is distinct from l.last_ts or ss.last_seen_at > l.last_ts);

  select pg_catalog.count(*), pg_catalog.count(distinct station_id) into v_n, v_s from pg_temp._held_rows;
  return pg_catalog.jsonb_build_object('day', p_day, 'readings', v_n, 'stations', v_s);
end;
$fn$;

-- ── 2. The job back on ──────────────────────────────────────────────────────

do $$
begin
  if exists (select 1 from pg_catalog.pg_namespace where nspname = 'cron')
     and exists (select 1 from cron.job where jobname = 'meganet-a2-takeout') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'meganet-a2-takeout'), active := true);
  end if;
exception when others then
  raise warning 'meganet-a2-takeout could not be turned back on (%): run select cron.alter_job(...) by hand.', sqlerrm;
end
$$;

-- ── Checks ──────────────────────────────────────────────────────────────────

do $$
begin
  if pg_catalog.pg_get_functiondef('meganet.take_out_held_relays(date)'::regprocedure)
       like '%or (k.station_id is null and r.addr = k.addr)%' then
    raise exception '0128 did not take: _held_last still asks with an OR';
  end if;
  if has_function_privilege('anon', 'meganet.take_out_held_relays(date)', 'execute')
     or has_function_privilege('authenticated', 'meganet.take_out_held_relays(date)', 'execute') then
    raise exception '0128 did not take: take_out_held_relays is open to a browser';
  end if;
end
$$;

-- ── Schema version ───────────────────────────────────────────────────────────
-- DB_SCHEMA_VERSION in core.js goes 127 → 128 once this is applied.

insert into meganet.app_meta (key, value)
values ('schema_version', '128')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
