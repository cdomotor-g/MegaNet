-- 0145_maint_keys_hide_editors.sql — a maintainer key reads records without the
-- names of the people who edited them or uploaded their files.
--
-- Forward-only, idempotent, no begin/commit — see db/README.md.
--
-- What it does: updated_by, created_by, uploaded_by, deleted_by and added_by are
-- taken out of an inspection, a maintenance record and its attachments before
-- they are handed to a key (the owner's decision: hide them).
--
-- maint_maintenance() and maint_maintenance_doc() pick this up through
-- maint_maintenance_shape(); maint_inspection() is 0129's as it stood, with the
-- one line changed. create or replace keeps grants.

create or replace function meganet.maint_scrub_people(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  k text;
  v jsonb;
  o jsonb;
begin
  if pg_catalog.jsonb_typeof(p) = 'object' then
    o := '{}'::jsonb;
    for k, v in select e.key, e.value from pg_catalog.jsonb_each(p) e loop
      if k in ('updated_by', 'created_by', 'uploaded_by', 'deleted_by', 'added_by') then
        continue;
      end if;
      o := o || pg_catalog.jsonb_build_object(k, meganet.maint_scrub_people(v));
    end loop;
    return o;
  elsif pg_catalog.jsonb_typeof(p) = 'array' then
    return coalesce((select pg_catalog.jsonb_agg(meganet.maint_scrub_people(e.value) order by e.ord)
                       from pg_catalog.jsonb_array_elements(p) with ordinality e(value, ord)), '[]'::jsonb);
  end if;
  return p;
end;
$$;

revoke all on function meganet.maint_scrub_people(jsonb) from public;

create or replace function meganet.maint_maintenance_shape(p_doc jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select meganet.maint_scrub_people(p_doc - 'council_contact_name' - 'council_contact_email' - 'council_contact_phone');
$$;

create or replace function meganet.maint_inspection(p_token bigint, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_station text;
  v_doc     jsonb;
begin
  perform meganet.maint_require(p_token);
  select station_id into v_station from meganet.inspection where id = p_id and deleted_at is null;
  if not meganet.maint_in_scope(p_token, v_station) then
    perform meganet.maint_log(p_token, 'inspection', v_station, p_id, false, 'no such record for this key');
    return null;
  end if;
  perform meganet.maint_log(p_token, 'inspection', v_station, p_id, true);
  v_doc := meganet.maint_scrub_people(meganet.inspection_doc(p_id));
  return v_doc
      || pg_catalog.jsonb_build_object(
           'sent_by_this_key', exists (select 1 from meganet.maint_record r
                                        where r.kind = 'inspection' and r.record_id = p_id and r.token_id = p_token),
           'measurements', coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(m) - 'inspection_id' order by m.ord)
                                       from meganet.inspection_measurement m where m.inspection_id = p_id), '[]'::jsonb));
end;
$$;

insert into meganet.app_meta (key, value) values ('schema_version', '145')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
