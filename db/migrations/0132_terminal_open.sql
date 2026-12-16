-- 0132 — a terminal on a base station, from the Base Stations tab.
--
-- RPi ALERT 0.26 can open a terminal for Flood-Net's administrators when its
-- owner turns remote.terminal on at the Pi (it is off as it comes, and only the
-- Pi can change it). Asking for one is a new request, terminal.open, queued by
-- admin_base_station_command() like the others: the Worker (worker/terminal.js)
-- makes a session number and a key for that one session, and the Pi, at its
-- next check-in, calls out to floodwarning.net/api/term/pi/* with them. What
-- opens is the Pi's login prompt.
--
--   1. base_station_verb_check() learns terminal.open and its arguments.
--
-- Nothing else changes: still administrators only, still ten minutes to be
-- collected, still at most 20 waiting.

-- ── 1. The request ───────────────────────────────────────────────────────────

create or replace function meganet.base_station_verb_check(p_verb text, p_args jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_patch jsonb;
begin
  if p_args is null or pg_catalog.jsonb_typeof(p_args) <> 'object' then
    return 'the request''s arguments are an object';
  end if;
  if pg_catalog.octet_length(p_args::text) > 8192 then
    return 'the request''s arguments are at most 8 KB';
  end if;
  case coalesce(p_verb, '')
    when 'status', 'device.rescan', 'send-now', 'stations.refresh', 'agent.restart', 'reboot',
         'update.check', 'update.install', 'access.sync' then
      return null;
    when 'log' then
      if p_args ? 'lines' and (pg_catalog.jsonb_typeof(p_args -> 'lines') <> 'number'
                               or (p_args ->> 'lines')::numeric not between 1 and 400) then
        return 'log: lines, 1–400';
      end if;
      return null;
    when 'config.set' then
      v_patch := p_args -> 'patch';
      if v_patch is null or pg_catalog.jsonb_typeof(v_patch) <> 'object' or v_patch = '{}'::jsonb then
        return 'config.set: the settings to change, as an object';
      end if;
      if v_patch ?| array['web', 'hotspot', 'remote', 'version'] then
        return 'the web page''s password and port, its own Wi-Fi network, and what the base station lets Flood-Net do, are set on the base station itself';
      end if;
      if v_patch ? 'meganet' and (pg_catalog.jsonb_typeof(v_patch -> 'meganet') <> 'object'
          or exists (select 1 from pg_catalog.jsonb_object_keys(v_patch -> 'meganet') k where k not in ('enabled', 'receptions'))) then
        return 'of the Flood-Net settings, only whether to send (enabled, receptions) may be changed from here — never the token or where readings go';
      end if;
      return null;
    when 'device.restart', 'device.forget' then
      if pg_catalog.jsonb_typeof(p_args -> 'key') <> 'string' or pg_catalog.length(p_args ->> 'key') not between 1 and 200 then
        return p_verb || ': key — the receiver''s, as its status names it';
      end if;
      return null;
    when 'update.auto' then
      if pg_catalog.jsonb_typeof(p_args -> 'on') <> 'boolean' then
        return 'update.auto: on, true or false';
      end if;
      return null;
    when 'terminal.open' then
      -- 0132: a terminal through floodwarning.net (worker/terminal.js). The
      -- base station opens it only if its owner turned remote.terminal on at
      -- the Pi, and it is a login prompt there: an account on the Pi and its
      -- own password are still needed.
      if pg_catalog.jsonb_typeof(p_args -> 'sid') <> 'string' or (p_args ->> 'sid') !~ '^[0-9a-f]{32}$' then
        return 'terminal.open: sid, 32 hex digits';
      end if;
      if pg_catalog.jsonb_typeof(p_args -> 'key') <> 'string' or (p_args ->> 'key') !~ '^[A-Za-z0-9_-]{32,64}$' then
        return 'terminal.open: key, 32–64 letters, digits, - or _';
      end if;
      if p_args ? 'by' and (pg_catalog.jsonb_typeof(p_args -> 'by') <> 'string' or pg_catalog.length(p_args ->> 'by') > 200) then
        return 'terminal.open: by, at most 200 characters';
      end if;
      if exists (select 1 from pg_catalog.jsonb_object_keys(p_args) k where k not in ('sid', 'key', 'by')) then
        return 'terminal.open: sid, key and by only';
      end if;
      return null;
    else
      return 'a base station cannot be asked to "' || pg_catalog.left(coalesce(p_verb, ''), 40) || '"';
  end case;
end;
$$;

comment on function meganet.base_station_verb_check(text, jsonb) is
  'Why a request may not be made of a base station, or null if it may (0049, decision 2; terminal.open 0132): the fixed list of verbs, their arguments, and config.set kept away from the token, the endpoints, the web page and the station''s own remote settings. Internal.';

-- create or replace keeps 0049's grants: service_role only, as before.

-- ── Schema version ───────────────────────────────────────────────────────────
-- DB_SCHEMA_VERSION in core.js goes 131 → 132 once this is applied.

insert into meganet.app_meta (key, value)
values ('schema_version', '132')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;

notify pgrst, 'reload schema';
