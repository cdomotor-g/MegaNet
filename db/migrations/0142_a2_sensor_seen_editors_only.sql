-- 0142_a2_sensor_seen_editors_only.sql — the ALERT2 "what each station has sent"
-- view is for signed-in accounts and the service key, not the public.
--
-- Forward-only, idempotent, no begin/commit — see db/README.md.
--
-- The station editor is its only reader, so the grant to anon (0024) goes. No
-- index is added here: building one on the live readings table is a separate,
-- planned step.

revoke select on meganet.a2_sensor_seen from anon;

insert into meganet.app_meta (key, value) values ('schema_version', '142')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
