-- 0134_hartigans_hill_pass_ranges.sql — Hartigans Hill (58215 Murwillumbah)
-- pass ranges as now set in the repeater, read off its own settings by the
-- owner on 23 December 2026 (photo of the seven repeater slots).
--
-- Replaces the three ranges from the October 2019 North Coast diagram
-- (3450–3459, 7148–7183, 7185–7199) with the seven now set:
--   #1 7091–7183  #2 7185–7200  #3 3450–3490  #4 7470–7475
--   #5 7560–7584  #6 2201–2226  #7 2342–2407
-- Exclusions are untouched (there are none on record).
--
-- Idempotent and forward-only: running it again leaves the same seven rows.

delete from meganet.pass_range
 where repeater_id = 'murwillumbah_hartigans_hill' and kind = 'pass'
   and (lo, hi) not in (values (7091, 7183), (7185, 7200), (3450, 3490), (7470, 7475),
                               (7560, 7584), (2201, 2226), (2342, 2407));

insert into meganet.pass_range (repeater_id, kind, lo, hi, ord, updated_at, updated_by)
select 'murwillumbah_hartigans_hill', 'pass', v.lo, v.hi, v.ord, pg_catalog.now(), '0134'
  from (values (7091, 7183, 0), (7185, 7200, 1), (3450, 3490, 2), (7470, 7475, 3),
               (7560, 7584, 4), (2201, 2226, 5), (2342, 2407, 6)) as v (lo, hi, ord)
 where exists (select 1 from meganet.repeater r where r.station_id = 'murwillumbah_hartigans_hill')
on conflict (repeater_id, kind, lo, hi) do update set ord = excluded.ord;

update meganet.repeater
   set notes = 'Pass ranges read off the repeater''s own settings, 23 Dec 2026 (were the North Coast ERTS diagram of 01/10/2019). Feeds Mullumbimby (Chincogan) and Tweed Heads (Duranbah).',
       updated_at = pg_catalog.now(), updated_by = '0134'
 where station_id = 'murwillumbah_hartigans_hill'
   and notes is distinct from 'Pass ranges read off the repeater''s own settings, 23 Dec 2026 (were the North Coast ERTS diagram of 01/10/2019). Feeds Mullumbimby (Chincogan) and Tweed Heads (Duranbah).';

-- An editor with the station open from before this must reload, not save over it.
update meganet.station set updated_at = pg_catalog.now()
 where id = 'murwillumbah_hartigans_hill' and deleted_at is null
   and updated_at < '2026-12-23';

do $$
declare n integer;
begin
  if exists (select 1 from meganet.repeater where station_id = 'murwillumbah_hartigans_hill') then
    select count(*) into n from meganet.pass_range
     where repeater_id = 'murwillumbah_hartigans_hill' and kind = 'pass';
    if n <> 7 then
      raise exception '0134 did not take: Hartigans Hill has % pass ranges, not 7', n;
    end if;
  end if;
end
$$;

select meganet.stations_doc_refresh();

-- DB_SCHEMA_VERSION in core.js goes 133 → 134 once this is applied.
insert into meganet.app_meta (key, value)
values ('schema_version', '134')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
