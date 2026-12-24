-- 0136_council_sensor_row_stamp.sql — meganet.council_sensor (0135) gets the
-- stamp trigger every public table with an updated_by column carries (0130), so
-- an email address written there is stored as an account id or "an editor".
--
-- Its rows today are stamped '0135', a loader name, so nothing needs cleaning.
-- Idempotent and forward-only.

drop trigger if exists public_row_stamp on meganet.council_sensor;
create trigger public_row_stamp before insert or update on meganet.council_sensor
  for each row execute function meganet.public_row_stamp();

-- DB_SCHEMA_VERSION in core.js goes 135 → 136 once this is applied.
insert into meganet.app_meta (key, value)
values ('schema_version', '136')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;
