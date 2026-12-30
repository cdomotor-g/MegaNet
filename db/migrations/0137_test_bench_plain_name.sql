-- 0137_test_bench_plain_name.sql — the workshop base station gets a plain name,
-- a plain id and a rough position.
--
-- Forward-only, idempotent, no begin/commit — see db/README.md:
--
--   psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f db/migrations/0137_test_bench_plain_name.sql
--
-- Why
-- ───
-- The base station with the bench sensors stands at a private address, and its
-- name, its id and its pin said which. The owner's decision (30 December 2026):
-- it is "Test Bench" (`test_bench`), with a pin on a rough spot some way off.
-- The older files that spelt the former name out were reworded in the same
-- commit, so this one finds the row by its station number, 999998, and never
-- says what it was called.
--
-- What changes
-- ────────────
--   station            both rows — the station, and the test rig 0119 merged
--                      into it — under new ids; the pin rough, the height gone
--   every table that   re-pointed at the new id, found through
--   names a station    information_schema so none is missed
--   link_fade_margin   the station's rows dropped: each carries the position it
--                      was worked out from. fade-resweep writes them again
--   health_card        dropped; the next health run writes them again
--   health_finding     the old name and id replaced wherever they were written
--   reading.path       the name the 2026 bench readings were posted under
--   ingest_token       its label, and which station it stands at
--
-- What stays: station_change and station_lpu_change are history, and members'
-- to read. Nor is a receiver's own report changed beyond its station id: it
-- says what the receiver said, and only editors read it.
--
-- A receiver set up before this goes on naming the old id as the station it
-- stands at, which report_ingest_point() stores as nothing. So the public name
-- of a base station now falls back on the station its token stands at.
--
-- On a database built from zero there is nothing to rename and it does nothing.

create or replace view meganet.base_station_name as
select distinct on (receiver)
       name, receiver, station_id, last_seen_at
  from (select pg_catalog.btrim(t.label) as name,
               'serial-monitor/' || meganet.receiver_key(p.point_id) as receiver,
               coalesce(p.host_station_id, t.host_station_id) as station_id,
               pg_catalog.max(p.last_seen_at) over (partition by meganet.receiver_key(p.point_id)) as last_seen_at,
               p.reported_at,
               p.id
          from meganet.ingest_point_report p
          join meganet.ingest_token t on t.id = p.ingest_token_id and t.revoked_at is null
         where pg_catalog.btrim(coalesce(t.label, '')) <> ''
           and pg_catalog.btrim(coalesce(p.point_id, '')) <> '') x
 order by receiver, reported_at desc, id desc;

do $$
declare
  v_old   text;   -- the station's id and name as they were
  v_name  text;
  v_rig   text;   -- the merged rig's id, or null
  v_from  text;
  v_to    text;
  v_tbl   text;
  v_col   text;
  v_hit   boolean;
  v_left  text;
  -- History, and the two tables dropped below rather than re-pointed.
  c_skip  constant text[] := array['station_change', 'station_lpu_change', 'link_fade_margin', 'health_card'];
  c_cols  constant text[] := array['station_id', 'host_station_id', 'station_key', 'repeater_id',
                                   'station_a_id', 'station_b_id', 'flood_peaks_from'];
begin
  select s.id, s.name into v_old, v_name
    from meganet.station s
   where s.station_number = '999998' and s.deleted_at is null;
  if v_old is null or v_old = 'test_bench' then
    return;
  end if;
  if exists (select 1 from meganet.station s where s.id in ('test_bench', 'test_bench_rig')) then
    raise exception '0137: test_bench or test_bench_rig is already another station';
  end if;
  select s.id into v_rig
    from meganet.station s
   where s.deleted_at is not null and s.notes like 'Merged into % on 12 November 2026 (db/migrations/0119)%';

  -- 1 · The new rows, copied from the old. The number moves, never doubles.
  --     The change log is not written while the old rows go: it keeps a removed
  --     row whole, position and all.
  update meganet.station set station_number = '' where id = v_old;
  insert into meganet.station
  select (pg_catalog.jsonb_populate_record(null::meganet.station,
            pg_catalog.to_jsonb(s) || pg_catalog.jsonb_build_object(
              'id', 'test_bench', 'name', 'Test Bench', 'station_number', '999998',
              'lat', -27.54, 'lon', 152.82, 'elevation_ahd', null, 'elevation_source', null,
              'notes', 'The workshop base station, with sensors wired to its logger: a tipping bucket (rain), two SDI-12 level sensors (level_1, level_2) and the supply voltage (battery), posted as station number 999998, plus the logger''s ALERT2 self-test on address 8101. These are bench readings for testing Flood-Net, not gauged rainfall or river levels. Its pin is a rough spot, not where it stands, so a distance or radio path worked out from it is only a guide. Until 12 November 2026 its readings were filed under a separate station, "Test Bench workshop test rig" (test_bench_rig).'))).*
    from meganet.station s where s.id = v_old;
  if v_rig is not null then
    insert into meganet.station
    select (pg_catalog.jsonb_populate_record(null::meganet.station,
              pg_catalog.to_jsonb(s) || pg_catalog.jsonb_build_object(
                'id', 'test_bench_rig', 'name', 'Test Bench workshop test rig',
                'lat', null, 'lon', null, 'elevation_ahd', null,
                'notes', 'Merged into test_bench on 12 November 2026 (db/migrations/0119): '
                         || 'its sensors, station number 999998 and readings are Test Bench''s now.'))).*
      from meganet.station s where s.id = v_rig;
  end if;

  -- 2 · What is worked out from the position, or rebuilt on every run.
  delete from meganet.link_fade_margin where station_a_id in (v_old, v_rig) or station_b_id in (v_old, v_rig);
  delete from meganet.health_card where station_id in (v_old, v_rig);

  -- 3 · Everything that names either station.
  for v_from, v_to in values (v_old, 'test_bench'), (v_rig, 'test_bench_rig')
  loop
    continue when v_from is null;
    for v_tbl, v_col in
      select c.table_name, c.column_name
        from information_schema.columns c
        join information_schema.tables t
          on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
       where c.table_schema = 'meganet' and c.data_type = 'text'
         and c.column_name = any (c_cols) and c.table_name <> all (c_skip)
    loop
      execute pg_catalog.format('update meganet.%I set %I = %L where %I = %L', v_tbl, v_col, v_to, v_col, v_from);
    end loop;
  end loop;

  -- 4 · The name where it is written out. Bench readings were posted under it
  --     between August and September 2026 only: a bounded walk of reading_ts_idx.
  update meganet.reading set path = 'Test Bench'
   where reading_ts >= '2026-08-01' and reading_ts < '2026-09-20' and path = v_name;
  update meganet.reading_newest set path = 'Test Bench' where path = v_name;

  update meganet.health_finding h
     set title    = pg_catalog.replace(h.title, v_name, 'Test Bench'),
         detail   = pg_catalog.replace(h.detail, v_name, 'Test Bench'),
         subject  = pg_catalog.replace(h.subject, v_old, 'test_bench'),
         evidence = pg_catalog.replace(pg_catalog.replace(h.evidence::text, v_name, 'Test Bench'),
                                       v_old, 'test_bench')::jsonb
   where pg_catalog.strpos(h.title || h.detail || h.subject || h.evidence::text, v_name) > 0
      or pg_catalog.strpos(h.subject || h.evidence::text, v_old) > 0;

  update meganet.ingest_token
     set host_station_id = coalesce(host_station_id, 'test_bench'), label = 'Test Bench'
   where label = v_name;
  update meganet.ingest_token_request set label = 'Test Bench' where label = v_name;
  update meganet.ingest_point_report set token_label = 'Test Bench' where token_label = v_name;

  -- 5 · The old rows go, now that nothing points at them.
  alter table meganet.station disable trigger station_change_del;
  delete from meganet.station where id in (v_old, v_rig);
  alter table meganet.station enable trigger station_change_del;
  perform meganet.stations_doc_refresh();

  -- 6 · Did it take. Asked of every column again, skipped tables included.
  for v_tbl, v_col in
    select c.table_name, c.column_name
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
     where c.table_schema = 'meganet' and c.data_type = 'text'
       and c.column_name = any (c_cols) and c.table_name not in ('station_change', 'station_lpu_change')
  loop
    execute pg_catalog.format('select exists (select 1 from meganet.%I where %I in (%L, %L))',
                              v_tbl, v_col, v_old, coalesce(v_rig, v_old)) into v_hit;
    if v_hit then
      v_left := coalesce(v_left || ', ', '') || v_tbl || '.' || v_col;
    end if;
  end loop;
  if v_left is not null then
    raise exception '0137 did not take: the old id is still in %', v_left;
  end if;
  if exists (select 1 from meganet.stations_doc_cache k
              where pg_catalog.strpos(k.doc::text, v_old) > 0 or pg_catalog.strpos(k.doc::text, v_name) > 0) then
    raise exception '0137 did not take: the station document still has the old name or id';
  end if;
  if exists (select 1 from meganet.health_finding h
              where pg_catalog.strpos(h::text, v_old) > 0 or pg_catalog.strpos(h::text, v_name) > 0) then
    raise exception '0137 did not take: a health finding still has the old name or id';
  end if;
  if meganet.resolve_station(null, '999998') is distinct from 'test_bench'
     or meganet.resolve_station(8101, null) is distinct from 'test_bench' then
    raise exception '0137 did not take: 999998 or 8101 does not resolve to test_bench';
  end if;
end
$$;

-- DB_SCHEMA_VERSION in core.js goes 136 → 137 once this is applied.
insert into meganet.app_meta (key, value)
values ('schema_version', '137')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
