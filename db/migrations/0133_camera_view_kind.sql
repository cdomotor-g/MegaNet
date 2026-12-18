-- 0133_camera_view_kind.sql — A fixed camera at a station, as one of its site
-- features: the camera view, drawn from the pole to what it looks at.
--
-- Forward-only, idempotent, no begin/commit — see db/README.md:
--
--   psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--        -f db/migrations/0133_camera_view_kind.sql
--
-- Why this file exists
-- ────────────────────
-- Camera gauging — STIV and its cousins, which read a river's surface speed
-- from video — is being sited at stations (the first is Gatton, December
-- 2026), and where a camera can go is a question of what it can see from
-- there: over the bank, past the trees, across the water at low flow and in
-- a flood. The digital twin can answer it, if it knows where the pole is and
-- which way the camera looks.
--
-- That is a line: from the pole to the middle of what the camera should see.
-- Its first point is the pole, its last the point the middle of the picture
-- is aimed at; the twin stands a pole on the first, aims the camera at the
-- ground (or the water) over the last, and lights what the camera sees.
-- The pole's height and the lens's width are read from the feature's note
-- when it says them ("8 m pole", "90° lens"), and are a 6 m pole and a 70°
-- lens when it does not — the twin says which (twin-site.js).
--
-- So it is a kind of its own, and a new kind is an insert — 0061 says so, and
-- 0067 did the same. Nothing else changes: the 10 km reach, the 500 points,
-- the editors-only reading and the two doors are 0061's, and hold for this
-- kind as for the rest.
--
-- Depends on 0061. tools/check_station_features.sql proves it.

insert into meganet.station_feature_kind (key, label, geometry, needs_name, ord, note) values
  ('camera_view', 'Camera view', 'LineString', false, 140, 'A fixed camera, drawn from its pole to the middle of what it should see — the twin aims it there.')
on conflict (key) do nothing;

-- ── Schema version ───────────────────────────────────────────────────────────
-- core.js DB_SCHEMA_VERSION goes to 133 in the same commit. The guard means
-- applying it out of order leaves the higher number.

insert into meganet.app_meta (key, value)
values ('schema_version', '133')
on conflict (key) do update set value = excluded.value
  where meganet.app_meta.value::integer < excluded.value::integer;
