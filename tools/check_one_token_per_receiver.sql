-- check_one_token_per_receiver.sql — Prove 0131: a receiver belongs to one live
-- ingest token.
--
--   psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_one_token_per_receiver.sql
--
-- Read-only apart from a rolled-back transaction. Run it as the owner.

\set ON_ERROR_STOP on

begin;

create temporary table _check (ord serial, name text, ok boolean, note text) on commit drop;

create or replace function pg_temp.check_that(p_name text, p_ok boolean, p_note text default '')
returns void language sql as $$
  insert into _check (name, ok, note) values (p_name, coalesce(p_ok, false), p_note);
$$;

do $$
begin
  perform pg_temp.check_that('receiver_key drops the stick and frequency suffix',
    meganet.receiver_key('rpi-83071968-sdr0-151.500') = 'rpi-83071968'
    and meganet.receiver_key('rpi-83071968-sdr2') = 'rpi-83071968'
    and meganet.receiver_key('rpi-83071968') = 'rpi-83071968');
  perform pg_temp.check_that('the guard is on ingest_point_report and on reception',
    (select count(*) from pg_trigger g where g.tgname = 'receiver_owner_guard' and not g.tgisinternal
        and g.tgrelid in ('meganet.ingest_point_report'::regclass, 'meganet.reception'::regclass)) = 2);
  perform pg_temp.check_that('a browser cannot call the guard',
    not has_function_privilege('anon', 'meganet.receiver_owner_guard()', 'execute')
    and not has_function_privilege('authenticated', 'meganet.receiver_owner_guard()', 'execute'));
  perform pg_temp.check_that('no receiver has two live tokens',
    not exists (select 1 from meganet.ingest_point_report r
                  join meganet.ingest_token t on t.id = r.ingest_token_id and t.revoked_at is null
                 group by meganet.receiver_key(r.point_id) having count(distinct r.ingest_token_id) > 1));
  perform pg_temp.check_that('base_station_name has one row a receiver, readable by anybody',
    not exists (select 1 from meganet.base_station_name group by receiver having count(*) > 1)
    and has_table_privilege('anon', 'meganet.base_station_name', 'select'));
end
$$;

select ord, case when ok then 'PASS' else 'FAIL' end as result, name, note from _check order by ord;

do $$
begin
  if exists (select 1 from _check where not ok) then
    raise exception 'check_one_token_per_receiver.sql: % checks failed', (select count(*) from _check where not ok);
  end if;
end
$$;

rollback;
