-- 0138_unlisted_pump_loggers.sql — seventeen loggers heard on the Brisbane
-- network that the register did not have, named for how they behave. Approved by
-- the owner on 1 Jan 2027 (Brisbane time).
--
-- Each logger is a battery, mostly with a pit level and a counter of the volume
-- pumped. They were grouped by the second their timed checks arrive in, and
-- named from ten weeks of readings. A name claims only what the readings show,
-- with the battery's ALERT address in brackets to tell them apart. None has a
-- proven position, so none is given one, and none has a Bureau number.
--
-- What it does
--   1 · Seventeen stations: no position, no station number, no catchment.
--   2 · Their 45 sensors. Two types are new to the register: 'Pumped Volume',
--       a running count of volume pumped (11 bits, so it wraps at 2048), and
--       'Unknown', an address whose logger is known and whose measurement is not.
--
-- Two things are left out on purpose
--   · 1766, 1768 and 1866 come from these loggers too, but are on record at two
--     Thomson River stations in Victoria and stay there. The notes say so.
--   · station_type and the water_level key of alert_ids stay empty: both mean a
--     river gauge to the app and the public API, and a pit is not a river.
--     The level is in the sensor rows, as 'Water Level'.
--
-- An address somebody has given to another station since is left with it.
-- Idempotent and forward-only. On a database built from nothing the register is
-- not loaded yet (0022), so there is no radio system and nothing is added.

-- ── 1 · The stations ─────────────────────────────────────────────────────────
insert into meganet.station (id, ord, name, station_number, lat, lon, roles, radio_network_ids,
                             catchment_ids, alert_ids, satcom, rm_system_id, enabled, notes,
                             hub_id, station_type, updated_by)
select v.id, (select coalesce(pg_catalog.max(ord), 0) from meganet.station) + v.n, v.name, '',
       null, null, '{field}', '{}', '{}', pg_catalog.jsonb_build_object('battery', v.batt),
       '{"enabled": false, "provider": "", "terminal_id": ""}'::jsonb, 1, true,
       v.note || ' The name says how it behaves, not what or where it is: it is worked out from ten weeks of readings to 1 Jan 2027, not confirmed. No position is known.',
       (select h.id from meganet.hub h where h.id = 'brisbane'), null, '0138'
  from (values
  (1, 'pumped_pit_1510', 'Pumped pit (1510)', 1510,
   'The level fills slowly, then drops in one go about every 5 days. The volume counter is stuck at 0. Its pit level is sent on 1766, left off here because 1766 is on record as the battery of Thomson River D/S Of Thomson Dam in Victoria.'),
  (2, 'pumped_pit_1511', 'Pumped pit (1511)', 1511,
   'The level empties every 9 to 15 hours. Its pit level is sent on 1768, left off here because 1768 is on record as the water level of Thomson River D/S Of Thomson Dam in Victoria. 1861 holds steady at 1550; what it measures is not known. No volume counter found.'),
  (3, 'pit_level_1513', 'Pit level (1513)', 1513,
   'The level stays between 84 and 87 counts with small regular dips. No volume counter found.'),
  (4, 'pumped_pit_1514', 'Pumped pit (1514)', 1514,
   'The level climbs from about 69 to 89 counts, then drops, once or twice a day. No volume counter found.'),
  (5, 'pump_timer_run_1516', 'Pump, timer run (1516)', 1516,
   'Runs in blocks, mostly 5 to 7 am and 3 to 5 pm. No level found.'),
  (6, 'pump_pit_1517', 'Pump pit (1517)', 1517,
   'Pumps at the same slow rate day and night, and more for days after big rain.'),
  (7, 'pumped_pit_takes_storm_water_1519', 'Pumped pit, takes storm water (1519)', 1519,
   'About 8 counts a pump run in dry weather. In storms the counter jumps within minutes.'),
  (8, 'pump_pit_1520', 'Pump pit (1520)', 1520,
   'The busiest of the set, 350 to 540 counts a day, steady around the clock.'),
  (9, 'pump_1522', 'Pump (1522)', 1522,
   'Short bursts, about 10 counts a day, with no clear link to rain or time of day.'),
  (10, 'pump_runs_after_rain_1541', 'Pump, runs after rain (1541)', 1541,
   'Idle in dry weather, runs after rain.'),
  (11, 'pump_runs_after_rain_1544', 'Pump, runs after rain (1544)', 1544,
   'Mostly idle, then pumps for days after big rain.'),
  (12, 'pump_pit_1546', 'Pump pit (1546)', 1546,
   'A small pump, 20 to 50 counts a day, steady around the clock.'),
  (13, 'pit_level_idle_1787', 'Pit level, idle (1787)', 1787,
   'The level sits near 101 counts and the volume near 4. Neither moves.'),
  (14, 'pit_level_geebung_to_boondall_1790', 'Pit level, Geebung to Boondall (1790)', 1790,
   'The level rises within about an hour of rain at Geebung and Boondall, then drains over days, which is where the area in its name comes from. The volume counter is stuck at 694, so it is not pumping.'),
  (15, 'pump_1797', 'Pump (1797)', 1797,
   'Short bursts, mostly in the daytime.'),
  (16, 'unknown_idle_1506', 'Unknown, idle (1506)', 1506,
   '1865 holds steady at 37; what it measures is not known. Its logger also sends 1866, left off here because 1866 is on record as the battery of Thomson River D/S Whitelaws Creek in Victoria.'),
  (17, 'pumped_pit_1872', 'Pumped pit (1872)', 1872,
   'The level climbs from about 220 to 279 counts, then is pumped down every 2 to 3 days.')
  ) as v (n, id, name, batt, note)
 where exists (select 1 from meganet.rm_system where id = 1)
   and not exists (select 1 from meganet.station s where s.id = v.id)
   and not exists (select 1 from meganet.sensor x where x.alert_id = v.batt);

-- ── 2 · Their sensors ────────────────────────────────────────────────────────
insert into meganet.sensor (station_id, sensor_id, type, ord, alert_id, updated_by)
select v.st, v.st || ':' || v.a, v.type, v.ord, v.a, '0138'
  from (values
  ('pumped_pit_1510', 'Battery', 0, 1510), ('pumped_pit_1510', 'Pumped Volume', 1, 1767),
  ('pumped_pit_1511', 'Battery', 0, 1511), ('pumped_pit_1511', 'Unknown', 1, 1861),
  ('pit_level_1513', 'Battery', 0, 1513), ('pit_level_1513', 'Water Level', 1, 1769),
  ('pumped_pit_1514', 'Battery', 0, 1514), ('pumped_pit_1514', 'Water Level', 1, 1770),
  ('pump_timer_run_1516', 'Battery', 0, 1516), ('pump_timer_run_1516', 'Pumped Volume', 1, 1771),
  ('pump_pit_1517', 'Battery', 0, 1517), ('pump_pit_1517', 'Water Level', 1, 1772), ('pump_pit_1517', 'Pumped Volume', 2, 1773),
  ('pumped_pit_takes_storm_water_1519', 'Battery', 0, 1519), ('pumped_pit_takes_storm_water_1519', 'Water Level', 1, 1774), ('pumped_pit_takes_storm_water_1519', 'Pumped Volume', 2, 1791),
  ('pump_pit_1520', 'Battery', 0, 1520), ('pump_pit_1520', 'Water Level', 1, 1775), ('pump_pit_1520', 'Pumped Volume', 2, 1776),
  ('pump_1522', 'Battery', 0, 1522), ('pump_1522', 'Water Level', 1, 1777), ('pump_1522', 'Pumped Volume', 2, 1778),
  ('pump_runs_after_rain_1541', 'Battery', 0, 1541), ('pump_runs_after_rain_1541', 'Water Level', 1, 1779), ('pump_runs_after_rain_1541', 'Pumped Volume', 2, 1780),
  ('pump_runs_after_rain_1544', 'Battery', 0, 1544), ('pump_runs_after_rain_1544', 'Water Level', 1, 1781), ('pump_runs_after_rain_1544', 'Pumped Volume', 2, 1782),
  ('pump_pit_1546', 'Battery', 0, 1546), ('pump_pit_1546', 'Water Level', 1, 1783), ('pump_pit_1546', 'Pumped Volume', 2, 1784),
  ('pit_level_idle_1787', 'Battery', 0, 1787), ('pit_level_idle_1787', 'Water Level', 1, 1785), ('pit_level_idle_1787', 'Pumped Volume', 2, 1786),
  ('pit_level_geebung_to_boondall_1790', 'Battery', 0, 1790), ('pit_level_geebung_to_boondall_1790', 'Water Level', 1, 1788), ('pit_level_geebung_to_boondall_1790', 'Pumped Volume', 2, 1789),
  ('pump_1797', 'Battery', 0, 1797), ('pump_1797', 'Water Level', 1, 1795), ('pump_1797', 'Pumped Volume', 2, 1796),
  ('unknown_idle_1506', 'Battery', 0, 1506), ('unknown_idle_1506', 'Unknown', 1, 1865),
  ('pumped_pit_1872', 'Battery', 0, 1872), ('pumped_pit_1872', 'Water Level', 1, 1870), ('pumped_pit_1872', 'Pumped Volume', 2, 1871)
  ) as v (st, type, ord, a)
 where exists (select 1 from meganet.station s where s.id = v.st and s.updated_by = '0138')
   and not exists (select 1 from meganet.sensor x where x.alert_id = v.a and x.station_id <> v.st)
on conflict (station_id, sensor_id, type) do nothing;

-- ── Check ────────────────────────────────────────────────────────────────────
do $$
declare
  v_missing text;
begin
  if not exists (select 1 from meganet.rm_system where id = 1) then
    return;
  end if;
  select pg_catalog.string_agg(a::text, ', ' order by a) into v_missing
    from pg_catalog.unnest(array[1506, 1510, 1511, 1513, 1514, 1516, 1517, 1519, 1520, 1522, 1541, 1544, 1546, 1767, 1769, 1770, 1771, 1772, 1773, 1774, 1775, 1776, 1777, 1778, 1779, 1780, 1781, 1782, 1783, 1784, 1785, 1786, 1787, 1788, 1789, 1790, 1791, 1795, 1796, 1797, 1861, 1865, 1870, 1871, 1872]) as a
   where not exists (select 1 from meganet.sensor x where x.alert_id = a);
  if v_missing is not null then
    raise exception '0138: no station holds %', v_missing;
  end if;
end $$;

insert into meganet.app_meta (key, value) values ('schema_version', '138')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
