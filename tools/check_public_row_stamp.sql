-- check_public_row_stamp.sql — Prove 0130: public rows carry an account id in
-- updated_by.
--
--   psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_public_row_stamp.sql
--
-- Runs inside a transaction and rolls back, so it is safe against the live
-- database. Run it as the owner (a direct connection). Prints a row per check
-- and exits non-zero if any failed.

\set ON_ERROR_STOP on

begin;

create temporary table _check (ord serial, name text, ok boolean, note text) on commit drop;

create or replace function pg_temp.check_that(p_name text, p_ok boolean, p_note text default '')
returns void language sql as $$
  insert into _check (name, ok, note) values (p_name, coalesce(p_ok, false), p_note);
$$;

do $$
declare
  v text;
  t record;
  n bigint;
begin
  perform pg_temp.check_that('an address no account has becomes "an editor"',
    meganet.public_actor('nobody-at-all@example.test') = 'an editor');
  perform pg_temp.check_that('a role or loader name is returned as it is',
    meganet.public_actor('service_role') = 'service_role' and meganet.public_actor('load_stations_doc') = 'load_stations_doc');
  perform pg_temp.check_that('nothing stays nothing', meganet.public_actor(null) is null);
  perform pg_temp.check_that('a browser cannot call public_actor()',
    not has_function_privilege('anon', 'meganet.public_actor(text)', 'execute')
    and not has_function_privilege('authenticated', 'meganet.public_actor(text)', 'execute'));

  -- Every public table with updated_by has the trigger, and no row holds an address.
  for t in
    select c.relname from pg_class c
      join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'meganet'
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'updated_by' and not a.attisdropped
     where c.relkind = 'r' and a.atttypid = 'text'::regtype and has_table_privilege('anon', c.oid, 'select')
  loop
    execute format('select count(*) from meganet.%I where updated_by ~ %L', t.relname, '@') into n;
    perform pg_temp.check_that(format('%s: updated_by holds no email', t.relname), n = 0, n::text);
    perform pg_temp.check_that(format('%s: has the stamp trigger', t.relname),
      exists (select 1 from pg_trigger g where g.tgrelid = format('meganet.%I', t.relname)::regclass
                 and g.tgname = 'public_row_stamp' and not g.tgisinternal));
  end loop;

  -- A write of an address into a real row comes out as something else.
  select c.relname into v from pg_class c join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'meganet'
   where c.relname = 'radio_network' and c.relkind = 'r';
  if v is not null and exists (select 1 from meganet.radio_network) then
    update meganet.radio_network set updated_by = 'someone@example.test' where ctid = (select ctid from meganet.radio_network limit 1);
    perform pg_temp.check_that('a stamp written as an email is stored as an id or "an editor"',
      not exists (select 1 from meganet.radio_network where updated_by like '%@%'));
  end if;

  -- The LPU type's note.
  if exists (select 1 from meganet.lpu_type) then
    update meganet.lpu_type set note = 'Added by someone@example.test with _check_x on 1 Jan.'
     where key = (select key from meganet.lpu_type limit 1);
    perform pg_temp.check_that('an LPU type note loses the address',
      exists (select 1 from meganet.lpu_type where note = 'Added with _check_x on 1 Jan.'));
  end if;

  perform pg_temp.check_that('a2_source_hold: a browser reads the number, the reason and when, not who',
    has_column_privilege('anon', 'meganet.a2_source_hold', 'reason', 'select')
    and not has_column_privilege('anon', 'meganet.a2_source_hold', 'held_by', 'select')
    and not has_column_privilege('authenticated', 'meganet.a2_source_hold', 'held_by', 'select'));
end
$$;

select ord, case when ok then 'PASS' else 'FAIL' end as result, name, note from _check order by ord;

do $$
begin
  if exists (select 1 from _check where not ok) then
    raise exception 'check_public_row_stamp.sql: % checks failed', (select count(*) from _check where not ok);
  end if;
end
$$;

rollback;
