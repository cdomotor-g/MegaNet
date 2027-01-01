-- 0144_maint_write_limit_lock.sql — a maintainer key's daily write allowance is
-- counted under a lock on the key.
--
-- Forward-only, idempotent, no begin/commit — see db/README.md.
--
-- maint_may_write() is 0129's as it stood, with a row lock on the key's record
-- taken before the count, as 0127 does. create or replace keeps its grants.

create or replace function meganet.maint_may_write(p_token bigint, p_kind text, p_station text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v      meganet.maint_token%rowtype;
  v_used bigint;
begin
  v := meganet.maint_require(p_token);
  -- Saves on one key run one at a time, so the count below includes the last
  -- one's log row (0144). 0127 does the same with its token row.
  perform 1 from meganet.maint_token k where k.id = p_token for update;
  if not v.can_write then
    return pg_catalog.jsonb_build_object('code', '42501', 'message', 'this key reads only — ask the Flood-Net administrator to let it write');
  end if;
  if not meganet.maint_in_scope(p_token, p_station) then
    return pg_catalog.jsonb_build_object('code', '42501', 'message',
      pg_catalog.format('%s is not one of this key''s stations', coalesce(p_station, 'a record with no station_id')));
  end if;
  if p_id is not null and not exists (select 1 from meganet.maint_record r
                                       where r.kind = p_kind and r.record_id = p_id and r.token_id = p_token) then
    return pg_catalog.jsonb_build_object('code', '42501', 'message', 'this key may change only records it sent in itself');
  end if;
  select pg_catalog.count(*) into v_used from meganet.maint_api_log l
   where l.token_id = p_token and l.ok and l.action like 'save_%' and l.at > pg_catalog.now() - interval '24 hours';
  if v_used >= v.day_limit then
    return pg_catalog.jsonb_build_object('code', 'PT429', 'message',
      pg_catalog.format('this key has written its %s records for the last 24 hours', v.day_limit));
  end if;
  return null;
end;
$$;

insert into meganet.app_meta (key, value) values ('schema_version', '144')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
