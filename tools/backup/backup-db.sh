#!/usr/bin/env bash
# tools/backup/backup-db.sh — the database's weekly cold backup.
#
#   DATABASE_URL=postgresql://…  SUPABASE_SECRET_KEY=sb_secret_…  tools/backup/backup-db.sh
#
# Dumps the meganet schema with pg_dump (custom format, every table's shape,
# every function, policy and grant), leaving out only the rows of the three raw
# tables the data archive already keeps day by day (reading, reading_raw,
# reception — docs/data-archive.md). Cuts the dump into 64 MiB parts, writes a
# manifest (each part's size and SHA-256, the live table list), and puts them
# through the Worker's create-only /api/backup route (worker/backup.js) into
# R2, manifest last: a backup with no manifest is one that did not finish.
#
# Then reads every part back and checks it before saying it is done.
#
# Environment:
#   DATABASE_URL         the session pooler connection string (db-migrate's secret)
#   SUPABASE_SECRET_KEY  the project's secret key (the archive's secret)
#   BACKUP_URL           default https://floodwarning.net/api/backup
#   BACKUP_DATE          default today, UTC (YYYY-MM-DD)
#   WORK                 a folder to work in; default a new temporary one
#   DRY_RUN=1            dump and check, upload nothing
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is needed}"
BACKUP_URL="${BACKUP_URL:-https://floodwarning.net/api/backup}"
DATE="${BACKUP_DATE:-$(date -u +%F)}"
WORK="${WORK:-$(mktemp -d)}"
EXCLUDED=(meganet.reading meganet.reading_raw meganet.reception)
PART_BYTES=$((64 * 1024 * 1024))
mkdir -p "$WORK"
cd "$WORK"

if [ -z "${DRY_RUN:-}" ]; then : "${SUPABASE_SECRET_KEY:?SUPABASE_SECRET_KEY is needed to upload}"; fi

if [ -z "${DRY_RUN:-}" ]; then
  # One backup a day. A finished one (its manifest is there) is never redone:
  # a second dump is never byte-for-byte the first, and the store is create-only.
  have=$(curl -sS -o /dev/null -w '%{http_code}' -I -H "Authorization: Bearer $SUPABASE_SECRET_KEY" "$BACKUP_URL/db/$DATE/manifest.json" || true)
  if [ "$have" = 200 ]; then echo "Backup $DATE is already kept; nothing to do."; exit 0; fi
fi

echo "== The live table list"
# Catalogue only: no table is read for this.
psql "$DATABASE_URL" -X -q -At -v ON_ERROR_STOP=1 -c "
  select coalesce(json_agg(json_build_object('table', c.relname, 'approx_rows', greatest(c.reltuples, 0)::bigint) order by c.relname), '[]')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'meganet' and c.relkind in ('r', 'p')" > tables.json
SERVER=$(psql "$DATABASE_URL" -X -q -At -c "show server_version")
# How text sorts: a CHECK or index on text only holds in a database that sorts
# the same way (Supabase uses ICU en-US), so the restore checks it.
COLLATION=$(psql "$DATABASE_URL" -X -q -At -c "
  select json_build_object('provider', case datlocprovider when 'i' then 'icu' when 'b' then 'builtin' else 'libc' end,
    'locale', coalesce(to_jsonb(d)->>'datlocale', to_jsonb(d)->>'daticulocale', datcollate), 'collate', datcollate)
  from pg_database d where datname = current_database()")
echo "server $SERVER, $(jq length tables.json) tables"

echo "== pg_dump"
args=()
for t in "${EXCLUDED[@]}"; do args+=(--exclude-table-data="$t"); done
start=$(date +%s)
pg_dump "$DATABASE_URL" --format=custom --compress=9 --schema=meganet "${args[@]}" --file=meganet.dump
echo "dumped $(stat -c %s meganet.dump) bytes in $(( $(date +%s) - start )) s"
pg_restore --list meganet.dump > toc.txt
echo "$(grep -c 'TABLE DATA' toc.txt) tables with their rows, $(grep -c ' TABLE meganet ' toc.txt) table shapes"

echo "== Parts"
split --bytes=$PART_BYTES --numeric-suffixes=1 --suffix-length=2 meganet.dump meganet.dump.part
parts='[]'
for f in meganet.dump.part*; do
  parts=$(jq -c --arg f "$f" --argjson s "$(stat -c %s "$f")" --arg h "$(sha256sum "$f" | cut -d' ' -f1)" \
    '. + [{file: $f, size: $s, sha256: $h}]' <<<"$parts")
done
jq -n --arg date "$DATE" --arg made "$(date -u +%FT%TZ)" --arg server "$SERVER" --argjson collation "$COLLATION" \
      --arg client "$(pg_dump --version)" --arg sha "$(sha256sum meganet.dump | cut -d' ' -f1)" \
      --argjson size "$(stat -c %s meganet.dump)" --argjson parts "$parts" \
      --argjson tables "$(cat tables.json)" --argjson excluded "$(printf '%s\n' "${EXCLUDED[@]}" | jq -R . | jq -s .)" \
  '{format: "floodnet-db-backup/1", date: $date, made_at: $made, server_version: $server, collation: $collation, pg_dump: $client,
    schema: "meganet", rows_left_out_of: $excluded, rows_left_out_because: "kept day by day in the data archive (docs/data-archive.md)",
    dump: {file: "meganet.dump", size: $size, sha256: $sha}, parts: $parts, tables: $tables}' > manifest.json
echo "$(jq '.parts | length' manifest.json) parts"

if [ -n "${DRY_RUN:-}" ]; then echo "Dry run: nothing uploaded. Work folder: $WORK"; exit 0; fi

put() { # file
  local f="$1" h code
  h=$(sha256sum "$f" | cut -d' ' -f1)
  for try in 1 2 3 4; do
    code=$(curl -sS -o put.out -w '%{http_code}' -X PUT --data-binary "@$f" \
      -H "Authorization: Bearer $SUPABASE_SECRET_KEY" -H "X-Backup-Sha256: $h" \
      -H 'Content-Type: application/octet-stream' "$BACKUP_URL/db/$DATE/$f") || code=000
    case "$code" in
      201) echo "  $f: kept"; return 0 ;;
      409) echo "  $f: already kept (a run earlier today); checking it is the same"; return 0 ;;
      000|5*) echo "  $f: $code, trying again"; sleep $((try * 10)) ;;
      *) echo "::error::$f: $code $(head -c 300 put.out)"; return 1 ;;
    esac
  done
  echo "::error::$f: gave up after four tries"; return 1
}

echo "== Upload"
for f in meganet.dump.part*; do put "$f"; done

echo "== Read back"
for f in meganet.dump.part*; do
  want=$(sha256sum "$f" | cut -d' ' -f1)
  got=$(curl -fsS -H "Authorization: Bearer $SUPABASE_SECRET_KEY" "$BACKUP_URL/db/$DATE/$f" | sha256sum | cut -d' ' -f1)
  [ "$got" = "$want" ] || { echo "::error::$f read back as $got, not $want — the manifest is not written, so this backup does not count"; exit 1; }
  echo "  $f: same"
done
put manifest.json
echo "Backup $DATE: $(jq '.dump.size' manifest.json) bytes in $(jq '.parts | length' manifest.json) parts, kept and read back."
