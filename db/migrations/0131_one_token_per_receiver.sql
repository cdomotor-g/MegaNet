-- 0131 — a receiver belongs to one live ingest token.
--
-- A base station reports under a receiver code (its point_id without the
-- stick and frequency suffix). From now on a code reported by one live token
-- cannot be reported by another: the second token's report or reception is
-- refused (SQLSTATE 42501) until an administrator revokes the first. A
-- replaced Pi therefore gets its new token, and the old one is revoked.
--
--   1. meganet.receiver_key(text)   the code, as base_station_name spells it.
--   2. an index on it, so the check below is a lookup.
--   3. BEFORE INSERT triggers on ingest_point_report and reception.
--   4. base_station_name takes the name from the live token's current label.

-- ── 1–2. The key ─────────────────────────────────────────────────────────────

create or replace function meganet.receiver_key(p_point text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select pg_catalog.regexp_replace(p_point, '-sdr\d+(-[\d.]+)?$', '');
$$;

comment on function meganet.receiver_key(text) is
  'A point_id without its stick and frequency suffix: the receiver it belongs to (0131).';

create index if not exists ingest_point_report_receiver_key
  on meganet.ingest_point_report (meganet.receiver_key(point_id));

-- ── 3. One live token a receiver ────────────────────────────────────────────

create or replace function meganet.receiver_owner_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.ingest_token_id is null or new.point_id is null then
    return new;
  end if;
  if exists (
    select 1
      from meganet.ingest_point_report r
      join meganet.ingest_token t on t.id = r.ingest_token_id and t.revoked_at is null
     where meganet.receiver_key(r.point_id) = meganet.receiver_key(new.point_id)
       and r.ingest_token_id <> new.ingest_token_id
  ) then
    raise exception 'receiver % belongs to another ingest token', meganet.receiver_key(new.point_id)
      using errcode = '42501';
  end if;
  return new;
end
$$;

comment on function meganet.receiver_owner_guard() is
  'BEFORE INSERT on ingest_point_report and reception: refuses a receiver another live ingest token already reports (0131).';

revoke all on function meganet.receiver_owner_guard() from public, anon, authenticated;

drop trigger if exists receiver_owner_guard on meganet.ingest_point_report;
create trigger receiver_owner_guard before insert on meganet.ingest_point_report
  for each row execute function meganet.receiver_owner_guard();

drop trigger if exists receiver_owner_guard on meganet.reception;
create trigger receiver_owner_guard before insert on meganet.reception
  for each row execute function meganet.receiver_owner_guard();

-- ── 4. The public name follows the live token ───────────────────────────────

create or replace view meganet.base_station_name as
select distinct on (receiver)
       name, receiver, station_id, last_seen_at
  from (select pg_catalog.btrim(t.label) as name,
               'serial-monitor/' || meganet.receiver_key(p.point_id) as receiver,
               p.host_station_id as station_id,
               pg_catalog.max(p.last_seen_at) over (partition by meganet.receiver_key(p.point_id)) as last_seen_at,
               p.reported_at,
               p.id
          from meganet.ingest_point_report p
          join meganet.ingest_token t on t.id = p.ingest_token_id and t.revoked_at is null
         where pg_catalog.btrim(coalesce(t.label, '')) <> ''
           and pg_catalog.btrim(coalesce(p.point_id, '')) <> '') x
 order by receiver, reported_at desc, id desc;

-- ── Check that it took ──────────────────────────────────────────────────────

do $$
begin
  if pg_catalog.has_function_privilege('anon', 'meganet.receiver_owner_guard()', 'execute') then
    raise exception '0131 did not take: the guard is open to a browser';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_trigger g
       where g.tgname = 'receiver_owner_guard' and not g.tgisinternal) <> 2 then
    raise exception '0131 did not take: the guard is not on both tables';
  end if;
  if exists (select 1 from meganet.base_station_name group by receiver having pg_catalog.count(*) > 1) then
    raise exception '0131 did not take: base_station_name has a receiver twice';
  end if;
  if not pg_catalog.has_table_privilege('anon', 'meganet.base_station_name', 'select') then
    raise exception '0131 did not take: base_station_name is not readable';
  end if;
end
$$;

-- ── Schema version ───────────────────────────────────────────────────────────
-- DB_SCHEMA_VERSION in core.js goes 130 → 131 once this is applied.

insert into meganet.app_meta (key, value)
values ('schema_version', '131')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
