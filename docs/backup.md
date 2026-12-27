# The weekly database backup

The data archive ([data-archive.md](data-archive.md)) keeps every day of the
three raw tables forever. This is the backup of **everything else** in the
`meganet` schema: stations, sensors, inspections (site codes included), what
accounts have saved, the rollups, the health tables, and every function,
policy and grant. Before it, the only copy of those was Supabase's own daily
backup, kept seven days, inside the same project it would be restoring.

The field photos have their own second copy, in Supabase Storage:
[field-photos.md](field-photos.md), "The second copy".

## What runs

`.github/workflows/backup-r2.yml`, every Sunday at 17:23 UTC (Monday 3:23 am
Brisbane), and by hand (Actions → *Database backup into R2* → Run workflow, or
`gh workflow run backup-r2.yml --ref main`).

1. `tools/backup/backup-db.sh` runs `pg_dump` (custom format, Postgres 17) of the
   `meganet` schema, leaving out only the **rows** of `reading`, `reading_raw` and
   `reception`, which the archive keeps. Their shapes are in it.
2. It cuts the dump into 64 MiB parts and writes `manifest.json` (each part's
   size and SHA-256, the live table list, the server version).
3. It puts each part through the Worker's `/api/backup` route
   (`worker/backup.js`), reads every part back and checks it, and writes the
   manifest **last**. A date with no manifest did not finish.
4. `tools/backup/restore-db.sh` downloads that backup again and restores it into
   a throwaway Postgres 17 on the runner, and `tools/backup/verify-restore.sh`
   checks every table is there with about the rows the live one has, and
   `station`, `sensor` and `inspection` exactly. A red run is a week with no
   good backup.

## Where it is kept

R2 bucket **`meganet-photos`** (location *Oceania*), under
`_meganet/backup/db/<date>/`. Not `meganet-archive`, which Cloudflare placed in
Eastern North America; a dump holding site codes should not live there.

The route takes the **secret key only**, to write and to read. It is
create-only (a file once kept is never replaced) and has no delete, so nothing
reachable from the web can remove a backup. Neither the photo routes nor the
archive route can reach `_meganet/backup/`.

**Not in it:** `auth.users` (sign-in emails and password hashes). Restoring an
account needs Supabase's own backup, or a separate encrypted copy (see the plan).

## Getting it back

```sh
# into an empty Postgres 17 database:
SUPABASE_SECRET_KEY=sb_secret_… RESTORE_URL=postgresql://…/postgres \
  tools/backup/restore-db.sh               # newest; or name a date: 2026-12-27
RESTORE_URL=postgresql://…/postgres WORK=<the folder it printed> tools/backup/verify-restore.sh
```

The database must sort text the way Supabase does (ICU, `en-US`), or a check on
text, such as `link_fade_margin`'s `station_a_id < station_b_id`, refuses rows
the live table holds: the first real run found exactly that. Make it with
`createdb --template=template0 --locale-provider=icu --icu-locale=en-US --locale=en_US.UTF-8`;
the manifest records how the live one sorts and the restore warns when they differ.

Without `RESTORE_URL` it only downloads, checks and joins the parts into
`meganet.dump`. Into a fresh **Supabase** project, leave `STUB_SUPABASE` unset
(the roles, `auth` and `extensions` are already there). Into plain Postgres, set
`STUB_SUPABASE=1`: it makes stand-ins for the roles, the `extensions` and `auth`
schemas, `auth.uid()`, `auth.role()` and `auth.jwt()`, and a stand-in
`auth.users` row for every account id the dump refers to. The raw tables come
back empty; fill the days you need from the archive (`tools/archive/restore-day.mjs`).

## What it costs

Nothing new: the bucket, the two secrets and the runner minutes already exist.
A week's dump is roughly 100–200 MB compressed, so a year of them is about
10 GB of R2 at about US$0.02 a GB a month once past the free 10 GB. There is no
delete, so it grows; a lifecycle rule on the prefix is the way to cap it.

It reads about 0.9 GB off the database's disk once a week (every table but the
three raw ones), against the 29 GB that queries run by hand read in three weeks
of October and November. Monday 3:23 am Brisbane is a quiet hour.
