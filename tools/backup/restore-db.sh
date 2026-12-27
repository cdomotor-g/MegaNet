#!/usr/bin/env bash
# tools/backup/restore-db.sh — get a weekly backup back out of R2 and restore it.
#
#   SUPABASE_SECRET_KEY=sb_secret_…  tools/backup/restore-db.sh [YYYY-MM-DD]          download and check only
#   SUPABASE_SECRET_KEY=…  RESTORE_URL=postgresql://…/scratch  tools/backup/restore-db.sh   …and restore it there
#
# Takes the newest backup unless given a date. Checks every part's SHA-256
# against the manifest, and the joined dump's, before anything is restored.
#
# RESTORE_URL is a database to restore INTO. Never point it at the live
# project: it is for a scratch database, a new Supabase project, or the
# failover server. On a plain Postgres (not Supabase) set STUB_SUPABASE=1 and
# the few things the schema expects from Supabase are made first: the anon,
# authenticated and service_role roles, an auth schema with auth.uid(),
# auth.role() and auth.jwt(), a users table holding only the ids the restored
# rows point at (the accounts themselves are not in this backup), and the
# pgcrypto and uuid-ossp extensions.
#
# KEEP_PRIVILEGES=1 restores the grants too. The standby needs them (standby/);
# a scratch copy only the owner opens does not.
#
# Leaves the joined dump at $WORK/meganet.dump, for pg_restore by hand.
set -euo pipefail

BACKUP_URL="${BACKUP_URL:-https://floodwarning.net/api/backup}"
: "${SUPABASE_SECRET_KEY:?SUPABASE_SECRET_KEY is needed}"
WORK="${WORK:-$(mktemp -d)}"
mkdir -p "$WORK"; cd "$WORK"
auth=(-H "Authorization: Bearer $SUPABASE_SECRET_KEY")

DATE="${1:-}"
if [ -z "$DATE" ]; then
  DATE=$(curl -fsS "${auth[@]}" "$BACKUP_URL/db/" | jq -r '.dates[0] // empty')
  [ -n "$DATE" ] || { echo "No backup is kept yet."; exit 1; }
fi
echo "== Backup $DATE"
curl -fsS "${auth[@]}" "$BACKUP_URL/db/$DATE/manifest.json" -o manifest.json
jq -e '.format == "floodnet-db-backup/1"' manifest.json >/dev/null

: > meganet.dump
for row in $(jq -c '.parts[]' manifest.json); do
  f=$(jq -r .file <<<"$row"); want=$(jq -r .sha256 <<<"$row")
  curl -fsS "${auth[@]}" "$BACKUP_URL/db/$DATE/$f" -o "$f"
  got=$(sha256sum "$f" | cut -d' ' -f1)
  [ "$got" = "$want" ] || { echo "::error::$f is $got, the manifest says $want"; exit 1; }
  cat "$f" >> meganet.dump; rm "$f"
done
got=$(sha256sum meganet.dump | cut -d' ' -f1)
[ "$got" = "$(jq -r .dump.sha256 manifest.json)" ] || { echo "::error::the joined dump does not match the manifest"; exit 1; }
echo "dump checked: $(stat -c %s meganet.dump) bytes, $(pg_restore --list meganet.dump | grep -c 'TABLE DATA') tables with rows"

[ -n "${RESTORE_URL:-}" ] || { echo "No RESTORE_URL: downloaded and checked only. $WORK/meganet.dump"; exit 0; }

q() { psql "$RESTORE_URL" -X -q -v ON_ERROR_STOP=1 "$@"; }
if [ -n "${STUB_SUPABASE:-}" ]; then
  echo "== Supabase stand-ins"
  q <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $f$ select null::uuid $f$;
create or replace function auth.role() returns text language sql stable as $f$ select null::text $f$;
create or replace function auth.jwt() returns jsonb language sql stable as $f$ select null::jsonb $f$;
SQL
fi

want=$(jq -c '.collation // empty' manifest.json)
if [ -n "$want" ]; then
  have=$(psql "$RESTORE_URL" -X -q -At -c "
    select json_build_object('provider', case datlocprovider when 'i' then 'icu' when 'b' then 'builtin' else 'libc' end,
      'locale', coalesce(to_jsonb(d)->>'datlocale', to_jsonb(d)->>'daticulocale', datcollate), 'collate', datcollate)
    from pg_database d where datname = current_database()")
  if [ "$(jq -r '.provider + " " + .locale' <<<"$want")" != "$(jq -r '.provider + " " + .locale' <<<"$have")" ]; then
    echo "::warning::the backup was made in a database that sorts text as $(jq -r '.provider + " " + .locale' <<<"$want"); this one sorts as $(jq -r '.provider + " " + .locale' <<<"$have"). Rows checked against text (a CHECK such as a < b) may refuse to load. Make the database with: createdb --template=template0 --locale-provider=icu --icu-locale=en-US --locale=en_US.UTF-8"
  fi
fi

grants=(--no-privileges); [ -z "${KEEP_PRIVILEGES:-}" ] || grants=()
errors=0
section() { # name
  if pg_restore --dbname="$RESTORE_URL" --no-owner "${grants[@]}" --section="$1" meganet.dump 2> "restore-$1.log"; then
    echo "  $1: clean"
  else
    n=$(grep -c '^pg_restore: error' "restore-$1.log" || true)
    errors=$((errors + n)); echo "  $1: $n errors"; grep '^pg_restore: error' "restore-$1.log" | head -20
  fi
}
echo "== Restore"
section pre-data
section data
if [ -n "${STUB_SUPABASE:-}" ]; then
  # The accounts the rows point at, as bare ids, so the foreign keys can be made.
  # The keys are not made yet (they come with post-data), so read them off the dump.
  pg_restore --section=post-data --file=- meganet.dump | python3 -c '
import re, sys
sql = sys.stdin.read()
for t, col in re.findall(r"ALTER TABLE ONLY ([\w.]+)\s+ADD CONSTRAINT \S+ FOREIGN KEY \((\w+)\) REFERENCES auth\.users\(id\)", sql):
    print(f"insert into auth.users (id) select distinct {col} from {t} where {col} is not null on conflict do nothing;")
' > stub-users.sql
  q -f stub-users.sql
  echo "  stand-in accounts: $(psql "$RESTORE_URL" -X -At -c 'select count(*) from auth.users') ids"
fi
section post-data
echo "restore finished with $errors errors"
echo "$errors" > errors.txt
