-- 0135_brisbane_council_sensors.sql — Brisbane City Council's own list of its
-- telemetry sensors, kept beside the stations, and the station changes it
-- settles. Approved by the owner on 24 Dec 2026 (Brisbane time).
--
-- Source: the Council's open data, dataset "Telemetry sensors - rainfall and
-- stream heights - metadata" (data.brisbane.qld.gov.au), read on 23 Dec 2026
-- and compared with the register in investigations/bcc-relays/ (MegaNet
-- c5167e54). 98 sensors: 52 rainfall, 46 stream height.
--
-- What it does
--   1 · meganet.council_sensor: one row a Council sensor, as the Council
--       publishes it (its sensor ID, its location ID, its name, type, unit and
--       position), linked to the register station it is. Public to read: it is
--       the Council's open data. Not part of the stations document.
--   2 · Two new stations the register did not have: Carseldine (Kentia St) AL
--       (1792 rain, 1793 water level) and Kenmore (District Kindergarten) AL
--       (1602 rain).
--   3 · Hawthorne AL gets its rain gauge, 1607 (the Council lists it; the
--       register had only the water level and battery).
--   4 · Eight stations moved to the Council's position (0.7–1.3 km off).
--       Alderley AL's new spot is in the Brisbane basin, not the Pine.
--
-- Only rows still as the comparison found them are changed, so an editor's
-- later choice stands. Idempotent and forward-only.
--
-- On a database built from nothing the register is not loaded yet (0022), so
-- there is no radio system for a new station to use: the list is kept with no
-- station links, and the station changes are left to the register load.

-- ── 1 · The Council's list ───────────────────────────────────────────────────
create table if not exists meganet.council_sensor (
  council          text        not null,
  sensor_id        text        not null,
  alert_id         integer     not null,
  location_id      text        not null,
  name             text        not null,
  sensor_type      text        not null,
  unit             text        not null default '',
  lat              numeric,
  lon              numeric,
  in_readings      boolean     not null default true,
  station_id       text        references meganet.station (id) on delete set null,
  source           text        not null default '',
  as_at            date,
  updated_at       timestamptz not null default now(),
  updated_by       text,
  primary key (council, sensor_id)
);

comment on table meganet.council_sensor is
  'A council''s own published list of its telemetry sensors, as it publishes them, '
  'each linked to the register station it is (0135). Brisbane City Council''s open data first.';
comment on column meganet.council_sensor.in_readings is
  'False where the council lists the sensor but publishes no readings for it.';

create index if not exists council_sensor_alert_idx   on meganet.council_sensor (alert_id);
create index if not exists council_sensor_station_idx on meganet.council_sensor (station_id);

alter table meganet.council_sensor enable row level security;
drop policy if exists council_sensor_read_all on meganet.council_sensor;
create policy council_sensor_read_all on meganet.council_sensor for select using (true);
grant select on meganet.council_sensor to anon, authenticated;

-- ── 2 · The two new stations ─────────────────────────────────────────────────
insert into meganet.station (id, ord, name, station_number, lat, lon, roles, radio_network_ids,
                             catchment_ids, alert_ids, satcom, rm_system_id, enabled, notes,
                             hub_id, station_type, updated_by)
select v.id, (select coalesce(pg_catalog.max(ord), 0) from meganet.station) + v.n, v.name, v.num,
       v.lat, v.lon, '{field}', '{}', v.catch, v.ids,
       '{"enabled": false, "provider": "", "terminal_id": ""}'::jsonb, 1, true, v.note,
       'brisbane', v.kind, '0135'
  from (values
    (1, 'carseldine_kentia_st_al', 'Carseldine (Kentia St) AL', '540847',
        -27.357101, 153.005109, '{pine}'::text[], '{"rainfall": 1792, "water_level": 1793}'::jsonb,
        'auto_water_level',
        'Added from Brisbane City Council''s open data (sensors E1792, E1793, location 540847, "Kentia St, Carseldine"), 23 Dec 2026.'),
    (2, 'kenmore_district_kindergarten_al', 'Kenmore (District Kindergarten) AL', '',
        -27.508343, 152.940648, '{brisbane}'::text[], '{"rainfall": 1602}'::jsonb,
        'auto_rain_gauge',
        'Added from Brisbane City Council''s open data (sensor E1602, Council location 16021603, "Kenmore District Kindergarten, Kenmore"), 23 Dec 2026. No Bureau number on file.')
  ) as v (n, id, name, num, lat, lon, catch, ids, kind, note)
 where exists (select 1 from meganet.rm_system where id = 1)
   and not exists (select 1 from meganet.station s where s.id = v.id)
   and not exists (select 1 from meganet.station s where v.num <> '' and s.station_number = v.num and s.deleted_at is null);

insert into meganet.sensor (station_id, sensor_id, type, ord, alert_id, updated_by)
select v.st, v.sid, v.type, v.ord, v.a, '0135'
  from (values
    ('carseldine_kentia_st_al',          '540847.0.R.1792',   'Rainfall',    1, 1792),
    ('carseldine_kentia_st_al',          '540847.0.H.1793',   'Water Level', 2, 1793),
    ('kenmore_district_kindergarten_al', '16021603.0.R.1602', 'Rainfall',    1, 1602)
  ) as v (st, sid, type, ord, a)
 where exists (select 1 from meganet.station s where s.id = v.st and s.updated_by = '0135')
on conflict (station_id, sensor_id, type) do nothing;

-- ── 3 · Hawthorne AL's rain gauge ────────────────────────────────────────────
insert into meganet.sensor (station_id, sensor_id, type, ord, alert_id, updated_by)
select 'hawthorne_al', '540685.0.R.1607', 'Rainfall',
       (select coalesce(pg_catalog.max(ord), 0) + 1 from meganet.sensor where station_id = 'hawthorne_al'),
       1607, '0135'
 where exists (select 1 from meganet.station where id = 'hawthorne_al' and deleted_at is null)
   and not exists (select 1 from meganet.sensor where alert_id = 1607)
on conflict (station_id, sensor_id, type) do nothing;

update meganet.station
   set alert_ids = alert_ids || '{"rainfall": 1607}'::jsonb, updated_by = '0135'
 where id = 'hawthorne_al' and deleted_at is null and not (alert_ids ? 'rainfall');

-- ── 4 · Eight stations to the Council's position ─────────────────────────────
-- Only where the station still stands where the comparison found it; the old
-- position stays in the station history (0056).
update meganet.station st
   set lat = v.lat, lon = v.lon, updated_by = '0135'
  from (values
    ('kelvin_grove_al', -27.4369, 153.0044, -27.444481, 153.005314),
    ('alderley_al', -27.424, 153.003, -27.429908, 153.00603),
    ('misty_morn_al', -27.5167, 152.9333, -27.511376, 152.926662),
    ('pullen_pullen_creek_al', -27.560556, 152.893333, -27.549567, 152.890822),
    ('calamvale_al', -27.615, 153.044444, -27.610187, 153.050145),
    ('carole_park_al', -27.601667, 152.951111, -27.599501, 152.959274),
    ('mt_gravatt_al', -27.547, 153.072, -27.54476, 153.06369),
    ('stretton_gowan_rd_a', -27.6417, 153.0667, -27.634866, 153.057562)
  ) as v (id, old_lat, old_lon, lat, lon)
 where st.id = v.id and st.deleted_at is null
   and st.lat = v.old_lat and st.lon = v.old_lon;

update meganet.station
   set catchment_ids = '{brisbane}', updated_by = '0135'
 where id = 'alderley_al' and catchment_ids = '{pine}';

-- ── 1 again · the rows, now every station exists ────────────────────────────
insert into meganet.council_sensor (council, sensor_id, alert_id, location_id, name, sensor_type,
                                    unit, lat, lon, in_readings, station_id, source, as_at, updated_by)
select 'Brisbane City Council', v.sid, v.a, v.loc, v.name, v.type, v.unit, v.lat, v.lon, v.inr,
       (select s.id from meganet.station s where s.id = v.st),
       'data.brisbane.qld.gov.au: Telemetry sensors - rainfall and stream heights - metadata',
       date '2026-12-23', '0135'
  from (values
  (1507, 'E1507', '540110', '3 WAYS Brisbane Forest Park Mt. Nebo', 'Rainfall', 'mm', -27.443587, 152.826974, true, 'three_ways_al'),
  (1512, 'E1512', '540117', 'ABQ-2 Mt Coot -tha', 'Rainfall', 'mm', -27.464228, 152.947741, true, 'mt_coot_tha_al'),
  (1515, 'E1515', '540099', 'Chadston Close, Kenmore Hills', 'Rainfall', 'mm', -27.504712, 152.924885, true, 'kenmore_hills_al'),
  (1518, 'E1518', '540098', 'Wacol Sewage Treatment Plant, Wacol', 'Rainfall', 'mm', -27.579353, 152.907165, true, 'wacol_al'),
  (1524, 'E1524', '540130', 'Mayne Railway Yards, Bowen Hills', 'Rainfall', 'mm', -27.441126, 153.034819, true, 'bowen_hills_al'),
  (1525, 'E1525', '540130', 'Mayne Railway Yards, Bowen Hills', 'Stream Height AHD', 'm', -27.441126, 153.034819, true, 'bowen_hills_al'),
  (1527, 'E1527', '540129', 'Doughboy Parade, Hemmant', 'Rainfall', 'mm', -27.44881, 153.125969, true, 'hemmant_al'),
  (1528, 'E1528', '540129', 'Doughboy Parade, Hemmant', 'Stream Height AHD', 'm', -27.44881, 153.125969, true, 'hemmant_al'),
  (1531, 'E1531', '540118', 'Bancroft Park, Kelvin Grove', 'Stream Height AHD', 'm', -27.444481, 153.005314, true, 'kelvin_grove_al'),
  (1539, 'E1539', '540111', 'Osborne Rd, Everton Park', 'Rainfall', 'mm', -27.403391, 152.978646, true, 'mitchelton_osborne_rd_al'),
  (1540, 'E1540', '540111', 'Osborne Rd, Everton Park', 'Stream Height AHD', 'm', -27.403391, 152.978646, true, 'mitchelton_osborne_rd_al'),
  (1548, 'E1548', '540134', 'Joachim St, Holland Park West', 'Rainfall', 'mm', -27.521486, 153.055421, true, 'holland_pk_west_al'),
  (1549, 'E1549', '540134', 'Joachim St, Holland Park West', 'Stream Height AHD', 'm', -27.521486, 153.055421, true, 'holland_pk_west_al'),
  (1554, 'E1554', '540132', 'Caswell St, East Brisbane', 'Rainfall', 'mm', -27.489611, 153.049787, true, 'east_brisbane_al'),
  (1555, 'E1555', '540132', 'Caswell St, East Brisbane', 'Stream Height AHD', 'm', -27.489611, 153.049787, true, 'east_brisbane_al'),
  (1557, 'E1557', '540548', 'U/S Nudgee Rd, Nundah', 'Rainfall', 'mm', -27.407093, 153.073602, true, 'toombul_nudgee_rd_al_b'),
  (1558, 'E1558', '540548', 'U/S Nudgee Rd, Nundah', 'Stream Height AHD', 'm', -27.407093, 153.073602, true, 'toombul_nudgee_rd_al_b'),
  (1560, 'E1560', '540124', 'Burralong St, Deagon', 'Rainfall', 'mm', -27.33418, 153.058401, true, 'deagon_al'),
  (1561, 'E1561', '540124', 'Burralong St, Deagon', 'Stream Height AHD', 'm', -27.33418, 153.058401, true, 'deagon_al'),
  (1563, 'E1563', '540120', 'Brickyard Rd, Geebung', 'Rainfall', 'mm', -27.382354, 153.0588, true, 'geebung_al'),
  (1564, 'E1564', '540120', 'Brickyard Rd, Geebung', 'Stream Height AHD', 'm', -27.382354, 153.0588, true, 'geebung_al'),
  (1566, 'E1566', '540114', 'Aspley Reservoir, Aspley', 'Rainfall', 'mm', -27.373988, 153.009476, true, 'aspley_res_al'),
  (1570, 'E1570', '540113', 'Stringybark Drive, Aspley', 'Stream Height AHD', 'm', -27.370485, 153.005329, true, 'aspley_stringybark_dr_al'),
  (1572, 'E1572', '540121', 'Collins Rd, Everton Hills', 'Rainfall', 'mm', -27.380613, 152.979177, true, 'everton_hills_al'),
  (1573, 'E1573', '540121', 'Collins Rd, Everton Hills', 'Stream Height AHD', 'm', -27.380613, 152.979177, true, 'everton_hills_al'),
  (1575, 'E1575', '540478', 'McCord St, Gordon Park', 'Rainfall', 'mm', -27.416507, 153.032495, true, 'mccord_st_al'),
  (1576, 'E1576', '540478', 'McCord St, Gordon Park', 'Stream Height AHD', 'm', -27.416507, 153.032495, true, 'mccord_st_al'),
  (1578, 'E1578', '540239', 'Sedgley Park, Alderley', 'Rainfall', 'mm', -27.429908, 153.00603, true, 'alderley_al'),
  (1580, 'E1580', '540278', 'Byrneside St, Wynnum', 'Stream Height AHD', 'm', -27.440702, 153.169379, true, 'wynnum_byrneside_tce_al'),
  (1588, 'E1588', '540274', 'Mouth of Oxley Ck, Graceville', 'Stream Height AHD', 'm', -27.524684, 152.994663, true, 'oxley_ck_mouth_al'),
  (1594, 'E1594', '540286', 'Mouth of Breakfast Ck, Newstead', 'Stream Height AHD', 'm', -27.441564, 153.047296, true, 'breakfast_ck_mouth_al'),
  (1596, 'E1596', '540240', 'Tarana St, Camp Hill', 'Rainfall', 'mm', -27.495396, 153.073013, true, 'camp_hill_tarana_st_al'),
  (1602, 'E1602', '16021603', 'Kenmore District Kindergarten, Kenmore', 'Rainfall', 'mm', -27.508343, 152.940648, true, 'kenmore_district_kindergarten_al'),
  (1607, 'E1607', '540685', 'Hawthorne AL', 'Rainfall', 'mm', -27.46025, 153.053569, false, 'hawthorne_al'),
  (1702, 'E1702', '540122', 'Pineapple St, Carseldine', 'Stream Height AHD', 'm', -27.352887, 153.032022, true, 'zillmere_pineapple_st_al'),
  (1706, 'E1706', '540128', 'Old Cleveland Rd, Carindale', 'Rainfall', 'mm', -27.501018, 153.105435, true, 'carindale_al'),
  (1707, 'E1707', '540128', 'Old Cleveland Rd, Carindale', 'Stream Height AHD', 'm', -27.501018, 153.105435, true, 'carindale_al'),
  (1710, 'E1710', '540804', 'Royal Pde, Ashgrove', 'Stream Height AHD', 'm', -27.44655, 152.97014, true, 'ashgrove_royal_pde_al'),
  (1722, 'E1722', '540061', 'Fortrose St, Kenmore', 'Stream Height AHD', 'm', -27.511376, 152.926662, true, 'misty_morn_al'),
  (1727, 'E1727', '540097', 'Oxley Ck at New Beith', 'Stream Height AHD', 'm', -27.730453, 152.946878, true, 'new_beith_al'),
  (1736, 'E1736', '540029', 'Inala/Durack Bowls Club, Inala', 'Rainfall', 'mm', -27.588438, 152.987051, true, 'inala_al'),
  (1739, 'E1739', '540225', 'Wynnum Sewage Treatment Plant, Lytton', 'Rainfall', 'mm', -27.418952, 153.163377, true, 'lytton_al'),
  (1742, 'E1742', '540297', 'Pullenvale Hall, Pullenvale', 'Rainfall', 'mm', -27.523464, 152.88626, true, 'pullenvale_al'),
  (1745, 'E1745', '540296', 'Pinjarra & Moggill Rds, Pinjarra Hills', 'Stream Height AHD', 'm', -27.549567, 152.890822, true, 'pullen_pullen_creek_al'),
  (1747, 'E1747', '540470', 'Dulcie St, Salisbury', 'Rainfall', 'mm', -27.549406, 153.037578, true, 'salisbury_al'),
  (1749, 'E1749', '540281', 'Anzac Park, Toowong', 'Rainfall', 'mm', -27.48022, 152.979381, true, 'toowong_al'),
  (1752, 'E1752', '540802', 'Queens Parade, Brighton', 'Rainfall', 'mm', -27.2989, 153.056, true, 'brighton_queens_pde_al'),
  (1755, 'E1755', '540282', 'Harman Rec. Res., Manly', 'Rainfall', 'mm', -27.460602, 153.182091, true, 'manly_al'),
  (1761, 'E1761', '540466', 'Upper Kedron Rec. Res.,Upper Kedron', 'Rainfall', 'mm', -27.41044, 152.922531, true, 'upper_kedron_al'),
  (1763, 'E1763', '540636', 'Trouts Road, Everton Park', 'Stream Height AHD', 'm', -27.392514, 152.996723, true, 'everton_park_trouts_rd_al'),
  (1764, 'E1764', '540201', 'Moggill (BCC) AL', 'Stream Height AHD', 'm', -27.587144, 152.864111, true, 'moggill_aitchenson'),
  (1765, 'E1765', '540682', 'Jindalee (BCC) AL', 'Stream Height AHD', 'm', -27.531969, 152.928725, true, 'jindalee_boat_ramp_park_al_b'),
  (1792, 'E1792', '540847', 'Kentia St, Carseldine', 'Rainfall', 'mm', -27.357101, 153.005109, true, 'carseldine_kentia_st_al'),
  (1793, 'E1793', '540847', 'Kentia St, Carseldine', 'Stream Height AHD', 'm', -27.357101, 153.005109, true, 'carseldine_kentia_st_al'),
  (1803, 'E1803', '540127', 'Greenwood St, Wishart', 'Rainfall', 'mm', -27.559989, 153.104185, true, 'wishart_greenwood_st_al'),
  (1804, 'E1804', '540127', 'Greenwood St, Wishart', 'Stream Height AHD', 'm', -27.559989, 153.104185, true, 'wishart_greenwood_st_al'),
  (1809, 'E1809', '540801', 'Rachele Close, Forest Lake', 'Rainfall', 'mm', -27.631476, 152.953555, true, 'forest_lake_rachele_cl_al'),
  (1830, 'E1830', '540126', 'Edwards Park (Merion Pl), Carindale', 'Rainfall', 'mm', -27.528264, 153.105826, true, 'mansfield_al'),
  (1831, 'E1831', '540126', 'Edwards Park (Merion Pl), Carindale', 'Stream Height AHD', 'm', -27.528264, 153.105826, true, 'mansfield_al'),
  (1836, 'E1836', '540125', 'Gagarra St, Eight Mile Plains', 'Rainfall', 'mm', -27.583147, 153.089181, true, 'eight_mile_plains_al'),
  (1837, 'E1837', '540322', 'Wynnum Bowls Club, Wynnum', 'Rainfall', 'mm', -27.44344, 153.167319, true, 'wynnum_bowls_al'),
  (1838, 'E1838', '540372', 'Luggage Point Sewage Treatment Plant', 'Rainfall', 'mm', -27.381052, 153.147312, true, 'luggage_point_al'),
  (1839, 'E1839', '540371', 'Jude St Reservoir, Bracken Ridge', 'Rainfall', 'mm', -27.321035, 153.032052, true, 'bracken_ridge_res_al'),
  (1842, 'E1842', '540467', 'Pinnaroo Cemetery, Bridgeman Downs', 'Rainfall', 'mm', -27.348574, 152.992468, true, 'albany_creek_al'),
  (1843, 'E1843', '540468', 'Cannery Ck (d/s Nudgee Rd), Northgate', 'Stream Height AHD', 'm', -27.392896, 153.082018, true, 'cannery_ck_al'),
  (1844, 'E1844', '540469', 'Pound Ck, Hendra Pony Club, Nundah', 'Rainfall', 'mm', -27.400186, 153.07558, true, 'hendra_al'),
  (1845, 'E1845', '540469', 'Pound Ck, Hendra Pony Club, Nundah', 'Stream Height AHD', 'm', -27.400186, 153.07558, true, 'hendra_al'),
  (1847, 'E1847', '540432', 'Marshall Rd (Behind Bunnings), Rocklea', 'Stream Height AHD', 'm', -27.553681, 153.009734, true, 'marshall_rd_al'),
  (1849, 'E1849', '540433', 'Muriel Ave, Moorooka', 'Stream Height AHD', 'm', -27.542053, 153.013724, true, 'muriel_ave_al'),
  (1850, 'E1850', '540431', 'Frank Sleeman Pk, Boondall', 'Rainfall', 'mm', -27.361689, 153.057626, true, 'frank_sleeman_park_al'),
  (1851, 'E1851', '540431', 'Frank Sleeman Pk, Boondall', 'Stream Height AHD', 'm', -27.361689, 153.057626, true, 'frank_sleeman_park_al'),
  (1852, 'E1852', '540465', 'Green Hill Reservoir, Russell Tce Chapel Hill', 'Rainfall', 'mm', -27.495048, 152.957743, true, 'green_hill_res_al'),
  (1854, 'E1854', '540378', 'Brumby Circuit, Sumner', 'Stream Height AHD', 'm', -27.565807, 152.930385, true, 'wolston_creek_al'),
  (1855, 'E1855', '540684', 'Port Office Gauge', 'Stream Height AHD', 'm', -27.471705, 153.030841, true, 'brisbane_port_office_al'),
  (1856, 'E1856', '540683', 'St Lucia AL', 'Stream Height AHD', 'm', -27.504001, 153.005872, true, 'st_lucia_al'),
  (1857, 'E1857', '540685', 'Hawthorne AL', 'Stream Height AHD', 'm', -27.46025, 153.053569, true, 'hawthorne_al'),
  (1873, 'E1873', '540785', 'Baroona Rd, Bardon', 'Rainfall', 'mm', -27.465, 152.991, true, 'rosalie_baroona_rd_al'),
  (1879, 'E1879', '540791', 'Chandler (Bacton Rd) AL', 'Rainfall', 'mm', -27.510199, 153.15368, true, 'chandler_bacton_rd_al'),
  (1884, 'E1884', '540799', 'Lugg Street, Bardon', 'Stream Height AHD', 'm', -27.449165, 152.991398, true, 'ithaca_lugg_st_al'),
  (1886, 'E1886', '540800', 'Rosewood Place, Murarrie', 'Rainfall', 'mm', -27.465266, 153.094268, true, 'murarrie_rosewood_pl_al'),
  (1888, 'E1888', '540803', 'BCC Asphalt Plant, Eagle Farm', 'Rainfall', 'mm', -27.439465, 153.083616, true, 'eagle_farm_bcc_asphalt_plant_al'),
  (1890, 'E1890', '540805', 'Oxley Creek, U/S Ipswich Mtwy', 'Stream Height AHD', 'm', -27.56468, 152.99039, true, 'oxley_ck_ipswich_rd_al'),
  (1892, 'E1892', '540822', 'Arnwood Pl, Ekibin', 'Stream Height AHD', 'm', -27.513348, 153.039186, true, 'ekibin_park_south_al'),
  (2020, 'E2020', '540071', 'Corinda High School, Corinda', 'Rainfall', 'mm', -27.546892, 152.988372, true, 'corinda_high_al'),
  (2023, 'E2023', '540071', 'Corinda High School, Corinda', 'Stream Height AHD', 'm', -27.546892, 152.988372, true, 'corinda_high_al'),
  (2108, 'E2108', '40788', 'Johnson Rd (Adermann Br), Forestdale', 'Rainfall', 'mm', -27.655308, 153.000406, true, 'forestdale_johnson_rd_al'),
  (2111, 'E2111', '40788', 'Johnson Rd (Adermann Br), Forestdale', 'Stream Height AHD', 'm', -27.655308, 153.000406, true, 'forestdale_johnson_rd_al'),
  (2114, 'E2114', '40784', 'Beaudesert Rd (Telstra Exchange),Calamvale', 'Rainfall', 'mm', -27.610187, 153.050145, true, 'calamvale_al'),
  (2116, 'E2116', '40785', 'Blunder Ck at Richlands', 'Rainfall', 'mm', -27.599501, 152.959274, true, 'carole_park_al'),
  (2121, 'E2121', '40789', 'King Ave, Durack', 'Stream Height AHD', 'm', -27.593567, 152.996778, true, 'durack_king_ave_al'),
  (2125, 'E2125', '40796', 'Beatty Rd, Acacia Ridge', 'Stream Height AHD', 'm', -27.584692, 153.01001, true, 'beatty_rd_al'),
  (2129, 'E2129', '40791', 'Musgrave Rd, Coopers Plains', 'Stream Height AHD', 'm', -27.56194, 153.026996, true, 'coopers_plains_al'),
  (2138, 'E2138', '40790', 'Griffith Uni, Mt Gravatt Campus', 'Rainfall', 'mm', -27.54476, 153.06369, true, 'mt_gravatt_al'),
  (2141, 'E2141', '540279', 'Rickertt Rd, Ransome', 'Rainfall', 'mm', -27.485587, 153.17128, true, 'ransome_al'),
  (2142, 'E2142', '540279', 'Rickertt Rd, Ransome', 'Stream Height AHD', 'm', -27.485587, 153.17128, true, 'ransome_al'),
  (6205, 'E6205', '540234', 'Stretton (Gowan Rd) AL', 'Rainfall', 'mm', -27.634866, 153.057562, true, 'stretton_gowan_rd_a'),
  (6748, 'E6748', '540198', 'Brisbane City Gauge AL', 'Rainfall', 'mm', -27.4698, 153.0343, true, 'brisbane_city_al'),
  (6749, 'E6749', '540198', 'Brisbane City Gauge AL', 'Stream Height AHD', 'm', -27.4698, 153.0343, true, 'brisbane_city_al')
  ) as v (a, sid, loc, name, type, unit, lat, lon, inr, st)
on conflict (council, sensor_id) do nothing;

do $$
declare n integer;
begin
  select count(*) into n from meganet.council_sensor where council = 'Brisbane City Council' and station_id is not null;
  if n < 98 and exists (select 1 from meganet.rm_system where id = 1) then
    raise exception '0135 did not take: % of 98 Council sensors linked to a station', n;
  end if;
end
$$;

-- DB_SCHEMA_VERSION in core.js goes 134 → 135 once this is applied.
insert into meganet.app_meta (key, value)
values ('schema_version', '135')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
