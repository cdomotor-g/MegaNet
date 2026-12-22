-- Investigation 08 — McGarrigal Rd AL (540722), noise on its water level.
-- The four exports in data/investigations/2026-12-mcgarrigal-rd/, each query
-- returning one cell of CSV text: paste it into the file named above the query.
--
-- Read-only, as a role that can read meganet.reading, meganet.reception and
-- meganet.flip_summary (the service key's and editors'; none is public). No
-- export names a base station or a token; receivers are letters only:
-- A and B are two receivers on 151.525 MHz, C is A's second radio, on the
-- 151.5375 MHz link that Mt Glorious sends on to Ipswich and Brisbane.
-- Times are Brisbane (UTC+10). Legacy ALERT only.
--
-- Every query on reading or reception is bounded on its indexed time column
-- (reading: station index plus reading_ts; reception: heard_at, six days).


-- ── daily.csv ────────────────────────────────────────────────────────────────
-- Each day's readings at 4063 (the water level), 6 Oct – 21 Dec, sorted into
-- four kinds:
--   level  a plausible level (under 60 counts) not matched to anyone else
--   moved  the same value as another station's reading 15 s before to 2 s
--          after it, from an address in 4032–4062 that turns into 4063 when
--          some of its 0 bits read as 1 (address & ~4063 = 0)
--   ones   McGarrigal's own last level with some 0 bits read as 1
--          (value & last level = last level), not matched to anyone else
--   other  anything else
-- max is the day's largest value.
with b as (select reading_ts ts, value_raw::int v from meganet.reading
 where station_id='mcgarrigal_rd_al' and alert_id=4063 and reading_ts >= '2026-10-06 00:00+10' and reading_ts < '2026-12-22 00:00+10'),
s as (select b.ts, b.v, (select o.station_id||':'||o.alert_id from meganet.reading o
   where o.reading_ts between b.ts - interval '15 s' and b.ts + interval '2 s' and o.value_raw=b.v and o.alert_id between 4032 and 4062
     and (o.alert_id::int & ~4063)=0 order by abs(extract(epoch from o.reading_ts-b.ts)) limit 1) src,
  (select p.value_raw::int from meganet.reading p where p.station_id='mcgarrigal_rd_al' and p.alert_id=4063 and p.reading_ts < b.ts
     and p.reading_ts > b.ts - interval '3 days' and p.value_raw<60 order by p.reading_ts desc limit 1) prev
 from b),
c as (select (ts at time zone 'Australia/Brisbane')::date as dy, v, src,
  case when src is not null then 'moved' when v<60 then 'level' when prev is not null and (v & prev)=prev then 'ones' else 'other' end k from s)
select 'day,level,moved,ones,other,max' || chr(10) || string_agg(x, chr(10) order by dy) daily
from (select dy, dy||','||count(*) filter (where k='level')||','||count(*) filter (where k='moved')||','||count(*) filter (where k='ones')
  ||','||count(*) filter (where k='other')||','||max(v) x from c group by dy) d;


-- ── sources.csv ──────────────────────────────────────────────────────────────
-- The same CTEs as daily.csv: for the "moved" readings, whose reading each one
-- matched (station and address), with how many.
--   select 'source,n' || chr(10) || string_agg(src||','||n, chr(10) order by n desc)
--   from (select src, count(*) n from c where src is not null group by 1) q;


-- ── transmitters.csv ─────────────────────────────────────────────────────────
-- Each transmitter on McGarrigal's routes, as the bad-copy check judged it on
-- 22 Dec 2026 (its last 28 days): bursts our data capture put down to that
-- transmitter by its carrier, how many were bad copies, the share, and how
-- many of those had a changed address.
select 'transmitter,bursts,bad,rate,addr_flips' || chr(10) || string_agg(station_id||','||bursts||','||flips||','||round(rate::numeric,4)
  ||','||coalesce(addr_flips,0), chr(10) order by rate desc) csv
from meganet.flip_summary where station_id in ('toowoomba_al','mt_petersen_al','mt_glorious_al_rptr','schultz_lookout_aler','mcgarrigal_rd_al');


-- ── copies.csv ───────────────────────────────────────────────────────────────
-- Every copy of address 4063 with a value of 60 or more that a receiver heard,
-- 16–21 Dec: when, which receiver (letter), its carrier offset and
-- signal-to-noise where measured, and the value.
with c as (select * from meganet.reception where heard_at >= '2026-12-16 00:00+10' and heard_at < '2026-12-22 00:00+10'
  and protocol='alert' and alert_id between 4062 and 4064),
-- Receivers get letters, never names: on 151.525 MHz, A heard the most of
-- McGarrigal's copies and B the next; C is the radio on the 151.5375 MHz link.
l as (select point_id, case when point_id like '%151.5375' then 'C'
   else chr(64 + (row_number() over (order by count(*) desc))::int) end letter
  from c group by point_id)
select 'time,receiver,carrier_hz,snr_db,value' || chr(10) || string_agg(to_char(heard_at at time zone 'Australia/Brisbane','YYYY-MM-DD HH24:MI:SS.MS')
 ||','||l.letter||','||coalesce(round(cfo_hz)::text,'')||','||coalesce(round(snr_db::numeric,1)::text,'')||','||value_raw, chr(10) order by heard_at) csv
from c join l using (point_id) where c.alert_id=4063 and c.value_raw >= 60;
