-- 0130 — who-edited stamps on public rows use the account id.
--
-- The `updated_by` stamp on stations, sensors, repeaters, pass ranges and the
-- tables that hang off them now holds the editing account's id, not its email
-- address. The members-only change log (station_change) keeps naming the
-- person, because its trigger still has the real identity to hand.
--
--   1. meganet.public_actor(text)  turns an email into its account id (or
--      'an editor' when no account has it any more). Not callable from a
--      browser.
--   2. A BEFORE INSERT/UPDATE trigger, public_row_stamp, on every public table
--      that has an updated_by column, so every write path is covered without
--      rewriting each function that stamps it.
--   3. The rows already there are rewritten, with the tables' own triggers
--      held off for that one statement so no "last changed" date moves.
--   4. station_change_log() recognises the id of the request's own account and
--      records the person as before.
--   5. lpu_type.note no longer names who added a type.
--   6. a2_source_hold is read column by column: the number, the reason, when.
--
-- Checked by tools/check_public_row_stamp.sql.

-- ── 1. Email → account id ────────────────────────────────────────────────────

create or replace function meganet.public_actor(p_by text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_by is null or p_by operator(pg_catalog.!~) '@' then p_by
    else coalesce(
      (select u.id::text from auth.users u
        where pg_catalog.lower(u.email) = pg_catalog.lower(p_by) limit 1),
      'an editor')
  end;
$$;

comment on function meganet.public_actor(text) is
  'An email becomes the account''s id; anything else (a role, a loader name) is returned as it is (0130). Not callable from a browser.';

revoke all on function meganet.public_actor(text) from public, anon, authenticated;

-- ── 2. Stamp public rows with it ─────────────────────────────────────────────

create or replace function meganet.public_row_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_by := meganet.public_actor(new.updated_by);
  return new;
end
$$;

comment on function meganet.public_row_stamp() is
  'BEFORE INSERT/UPDATE on every publicly readable table with an updated_by column: stamps the account id (0130).';

revoke all on function meganet.public_row_stamp() from public, anon, authenticated;

-- ── 3. The tables, and the rows already there ───────────────────────────────

do $$
declare
  t record;
begin
  for t in
    select c.relname
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace and n.nspname = 'meganet'
      join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'updated_by' and not a.attisdropped
     where c.relkind = 'r'
       and a.atttypid = 'text'::pg_catalog.regtype
       and pg_catalog.has_table_privilege('anon', c.oid, 'select')
     order by c.relname
  loop
    execute pg_catalog.format('alter table meganet.%I disable trigger user', t.relname);
    execute pg_catalog.format(
      'update meganet.%I set updated_by = meganet.public_actor(updated_by) where updated_by operator(pg_catalog.~) %L',
      t.relname, '@');
    execute pg_catalog.format('alter table meganet.%I enable trigger user', t.relname);
    execute pg_catalog.format('drop trigger if exists public_row_stamp on meganet.%I', t.relname);
    execute pg_catalog.format(
      'create trigger public_row_stamp before insert or update on meganet.%I '
      'for each row execute function meganet.public_row_stamp()', t.relname);
  end loop;
end
$$;

-- ── 4. The change log keeps naming the person (members read it) ─────────────

create or replace function meganet.station_change_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor  text := meganet.actor();
  -- What the BEFORE trigger above turned this request's identity into.
  v_pub    text := meganet.public_actor(meganet.actor());
  -- Never compared. See the head of 0056 — a new bookkeeping column on
  -- meganet.station is added here, in the migration that adds it.
  v_ignore text[] := array['updated_at', 'updated_by', 'ord'];
begin
  if tg_op = 'INSERT' then
    insert into meganet.station_change (station_id, changed_by, kind)
    select n.id, coalesce(case when n.updated_by = v_pub then v_actor else n.updated_by end, v_actor), 'created'
      from new_rows n;

  elsif tg_op = 'UPDATE' then
    insert into meganet.station_change (station_id, changed_by, kind, before, after)
    select d.id,
           case when d.new_by is not null and d.new_by is distinct from d.old_by
                then (case when d.new_by = v_pub then v_actor else d.new_by end) else v_actor end,
           case when d.before ? 'deleted_at' and d.before -> 'deleted_at' = 'null'::jsonb then 'deleted'
                when d.before ? 'deleted_at' and d.after -> 'deleted_at' = 'null'::jsonb then 'restored'
                else 'edited' end,
           d.before, d.after
      from (
        select n.id, o.updated_by as old_by, n.updated_by as new_by,
               (select pg_catalog.jsonb_object_agg(e.key, e.value)
                  from pg_catalog.jsonb_each(x.was - v_ignore) e
                 where e.value is distinct from x.now -> e.key) as before,
               (select pg_catalog.jsonb_object_agg(e.key, e.value)
                  from pg_catalog.jsonb_each(x.now - v_ignore) e
                 where e.value is distinct from x.was -> e.key) as after
          from new_rows n
          join old_rows o on o.id = n.id
          cross join lateral (select pg_catalog.to_jsonb(o) as was, pg_catalog.to_jsonb(n) as now) x
      ) d
     where d.before is not null;

  else
    insert into meganet.station_change (station_id, changed_by, kind, before)
    select o.id, v_actor, 'removed', pg_catalog.to_jsonb(o) - v_ignore
      from old_rows o;
  end if;

  return null;
end
$$;

revoke all on function meganet.station_change_log() from public;

-- ── 5. The LPU type note ────────────────────────────────────────────────────

create or replace function meganet.lpu_note_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.note := pg_catalog.regexp_replace(new.note, '^Added by \S+@\S+ with', 'Added with');
  return new;
end
$$;

revoke all on function meganet.lpu_note_stamp() from public, anon, authenticated;

alter table meganet.lpu_type disable trigger user;
update meganet.lpu_type
   set note = pg_catalog.regexp_replace(note, '^Added by \S+@\S+ with', 'Added with')
 where note operator(pg_catalog.~) '^Added by \S+@\S+ with';
alter table meganet.lpu_type enable trigger user;

drop trigger if exists lpu_note_stamp on meganet.lpu_type;
create trigger lpu_note_stamp before insert or update on meganet.lpu_type
  for each row execute function meganet.lpu_note_stamp();

-- ── 6. a2_source_hold: a number, a reason and when ──────────────────────────

revoke select on meganet.a2_source_hold from anon, authenticated;
grant select (a2_source, reason, held_at) on meganet.a2_source_hold to anon, authenticated;

-- ── Check that it took ──────────────────────────────────────────────────────

do $$
declare
  t record;
  n bigint;
begin
  for t in
    select c.relname
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'meganet'
      join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'updated_by' and not a.attisdropped
     where c.relkind = 'r' and a.atttypid = 'text'::pg_catalog.regtype
       and pg_catalog.has_table_privilege('anon', c.oid, 'select')
  loop
    execute pg_catalog.format('select pg_catalog.count(*) from meganet.%I where updated_by operator(pg_catalog.~) %L',
                              t.relname, '@') into n;
    if n > 0 then raise exception '0130 did not take: % still has % rows with an email in updated_by', t.relname, n; end if;
    if not exists (select 1 from pg_catalog.pg_trigger g
                    where g.tgrelid = pg_catalog.format('meganet.%I', t.relname)::pg_catalog.regclass
                      and g.tgname = 'public_row_stamp' and not g.tgisinternal) then
      raise exception '0130 did not take: % has no public_row_stamp trigger', t.relname;
    end if;
  end loop;
  if pg_catalog.has_function_privilege('anon', 'meganet.public_actor(text)', 'execute')
     or pg_catalog.has_function_privilege('authenticated', 'meganet.public_actor(text)', 'execute') then
    raise exception '0130 did not take: public_actor() is open to a browser';
  end if;
  if pg_catalog.has_column_privilege('anon', 'meganet.a2_source_hold', 'held_by', 'select')
     or pg_catalog.has_column_privilege('authenticated', 'meganet.a2_source_hold', 'held_by', 'select') then
    raise exception '0130 did not take: a2_source_hold.held_by is still readable';
  end if;
  if exists (select 1 from meganet.lpu_type where note operator(pg_catalog.~) '@') then
    raise exception '0130 did not take: an LPU type note still holds an address';
  end if;
end
$$;

-- ── Schema version ───────────────────────────────────────────────────────────
-- DB_SCHEMA_VERSION in core.js goes 129 → 130 once this is applied.

insert into meganet.app_meta (key, value)
values ('schema_version', '130')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
