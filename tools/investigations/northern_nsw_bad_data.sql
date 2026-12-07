-- Flood-Net investigation 04: the read-only queries run by hand through the
-- Supabase connector, 7 December 2026. Each was checked with `explain` first
-- where it touched a big table, and reads a rollup or an index range only
-- (CLAUDE.md, "Querying the live database by hand"). Their answers are quoted in
-- the report; everything else came from the public agent API
-- (northern_nsw_bad_data_fetch.py).

-- 1. Which repeaters pass the two sites' addresses (pass_range is small).
select pr.repeater_id, s.name, s.lat, s.lon, r.rx_mhz, r.tx_mhz, pr.kind, pr.lo, pr.hi
from meganet.pass_range pr
join meganet.station s on s.id = pr.repeater_id
left join meganet.repeater r on r.station_id = pr.repeater_id
where 7153 between pr.lo and pr.hi or 3468 between pr.lo and pr.hi;

-- 2. Every repeater in the area, its channel and pass ranges, and the register's
--    note of what it feeds (the North Coast ERTS pass-range diagram of 2019).
select pr.repeater_id, s.lat, s.lon, r.rx_mhz, r.tx_mhz, r.notes,
       string_agg(pr.kind || ':' || pr.lo || '-' || pr.hi, ' ' order by pr.ord) ranges
from meganet.pass_range pr
join meganet.station s on s.id = pr.repeater_id
left join meganet.repeater r on r.station_id = pr.repeater_id
where s.lat between -31 and -27.6 and s.lon between 152.3 and 153.7
group by 1, 2, 3, 4, 5, 6;

-- 3. Did Flood-Net's own corrupted-copy finder (flip_event) see anything at
--    these addresses? (No rows: it looks only at legacy bursts a Flood-Net
--    receiver hears directly, and these reach us only inside ALERT2.)
select true_addr, count(*) from meganet.flip_event
where true_addr in (7153, 7154, 7155, 3467, 3468, 3469) and day >= '2026-10-15'
group by 1;

-- 4. Hours with a jump: per station and week, the share of hours in
--    reading_hourly whose highest and lowest copy are 256 counts or more apart
--    (an index range on reading_hourly_station_idx; 48 stations in the box).
with s as (select id from meganet.station
           where lat between -28.75 and -27.95 and lon between 152.95 and 153.65
             and deleted_at is null),
h as (select h.station_id,
             floor(extract(epoch from h.bucket - '2026-10-12'::timestamptz) / 604800)::int wk,
             (h.raw_max - h.raw_min >= 256) j
      from meganet.reading_hourly h join s on s.id = h.station_id
      where h.bucket >= '2026-10-12' and h.bucket < '2026-12-07')
select station_id, wk, count(*) hrs, count(*) filter (where j) jump_hrs
from h group by 1, 2 order by 1, 2;

-- 5. What the ALERT2 IDs on the copies' path are in the register.
select id, name, alert2_station_id from meganet.station
where alert2_station_id in (11762, 11056, 10019, 33300);
