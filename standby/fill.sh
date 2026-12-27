#!/usr/bin/env bash
# standby/fill.sh — fill the standby from the weekly backup and the archive.
#
#   run    fill it if it is empty, then every minute run what is due: the
#          summaries, and a refill once a newer backup than its own is kept
#   fill   fill it once, now
#   check  what it holds
#   newer  load the days archived since the last fill
#   due 07 what is due at seven minutes past, now
#
# A refill is made beside the running copy and swapped in only when it is whole,
# so a bad backup, or no internet, leaves the standby as it was. Readings the
# standby took itself since the archive's last day are carried across.
set -euo pipefail
# Always run a fill as its own process (bash "$0" fill || …): inside an || bash
# stops stopping at errors, and a half-made copy could be swapped in.

DB=floodnet NEW=floodnet_new OLD=floodnet_old
export PGDATABASE=postgres
: "${STANDBY_KEY:?}" "${PGPASSWORD:?}"
auth=(-H "Authorization: Bearer $STANDBY_KEY")
say() { echo "$(date -u +%FT%TZ) $*"; }
q() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
have() { [ "$(q -c "select count(*) from pg_database where datname = '$1'")" = 1 ]; }
filled() { have $DB && q -d $DB -c 'select backup_date from standby.filled' 2>/dev/null || true; }

# meganet.reading's own columns, less the ones the database works out itself.
cols() { q -d "$1" -c "select string_agg(quote_ident(column_name), ',' order by ordinal_position) from information_schema.columns
                       where table_schema = 'meganet' and table_name = 'reading' and is_generated = 'NEVER'"; }

carry() { # from, to: readings taken in the last ten days that the other has not got
  local c; c=$(cols "$2")
  [ "$c" = "$(cols "$1")" ] || { say "the readings table changed shape: nothing carried across"; return 0; }
  q -d "$1" -c "copy (select $c from meganet.reading where received_at > now() - interval '10 days') to stdout" > /work/carry.tsv
  { echo "create temporary table t as select $c from meganet.reading limit 0;"
    echo "copy t ($c) from stdin;"; cat /work/carry.tsv; echo '\.'
    echo "insert into meganet.reading ($c) select $c from t on conflict do nothing;"; } | q -d "$2"
  say "carried across: $(wc -l < /work/carry.tsv) readings looked at"; rm -f /work/carry.tsv
}

latest() { # day, version, sha: the archive's newest version of that day, as "version sha"
  # The backup lists the days archived before it was made; later ones, and later
  # versions of a day, are found by asking for the next one until there is none.
  local v=$2 sha=$3 code
  while :; do
    code=$(curl -sS --retry 4 --retry-all-errors -m 60 -I "${auth[@]}" -D /work/head -o /dev/null -w '%{http_code}' "$ARCHIVE_URL/reading/${1//-//}.v$((v + 1)).ndjson.gz") || return 1
    case "$code" in
      200) v=$((v + 1)); sha=$(tr -d '\r' < /work/head | awk 'tolower($1) == "x-archive-sha256:" { print $2 }');;
      404) echo "$v $sha"; return 0;;
      *) say "ERROR the archive answered $code for $1" >&2; return 1;;
    esac
  done
}

archive() { # database, days back: archived days of readings it has not loaded yet
  local c day v sha known found n=0; c=$(cols "$1")
  q -d "$1" -c "create table if not exists standby.loaded (day date primary key, sha256 text not null)"
  q -d "$1" -F ' ' -c "select d::date, coalesce(a.version, 0), coalesce(a.sha256, '-'), coalesce(l.sha256, '-')
      from generate_series(current_date - $2, current_date - 1, interval '1 day') d
      left join lateral (select version, sha256 from meganet.archive_day where table_name = 'reading' and day = d::date order by version desc limit 1) a on true
      left join standby.loaded l on l.day = d::date order by 1" > /work/days
  while read -r day v sha known; do
    found=$(latest "$day" "$v" "$sha"); read -r v sha <<<"$found"
    [ "$v" != 0 ] && [ "$sha" != "$known" ] || continue
    curl -fsS --retry 4 --retry-all-errors "${auth[@]}" "$ARCHIVE_URL/reading/${day//-//}.v$v.ndjson.gz" -o /work/day.gz
    [ "$(sha256sum /work/day.gz | cut -d' ' -f1)" = "$sha" ] || { say "ERROR the archive's $day does not match its record"; return 1; }
    # COPY's text format doubles a backslash; JSON has no raw tabs or newlines.
    { echo "set session_replication_role = replica; create temporary table lines (j jsonb); copy lines from stdin;"
      gunzip -c /work/day.gz | sed 's/\\/\\\\/g'; echo '\.'
      echo "insert into meganet.reading ($c) select $(sed 's/[^,]*/r.&/g' <<<"$c") from lines, jsonb_populate_record(null::meganet.reading, j) r on conflict do nothing;"
      echo "insert into standby.loaded values ('$day', '$sha') on conflict (day) do update set sha256 = excluded.sha256;"
    } | q -1 -d "$1"
    n=$((n + 1))
  done < /work/days
  rm -f /work/day.gz /work/days /work/head; say "archive: $n days of readings"
}

fill() {
  local began; began=$(date +%s)
  rm -rf /work/restore; mkdir -p /work/restore
  q -c "drop database if exists $NEW with (force)" -c "create database $NEW template template0 encoding 'UTF8' locale_provider icu icu_locale 'en-US' locale 'en_US.UTF-8'"
  say "restoring the newest backup"
  KEEP_PRIVILEGES=1 STUB_SUPABASE=1 WORK=/work/restore SUPABASE_SECRET_KEY="$STANDBY_KEY" \
    RESTORE_URL="postgresql://$PGUSER@$PGHOST/$NEW" bash /app/restore-db.sh || return 1
  [ "$(cat /work/restore/errors.txt)" = 0 ] || { say "ERROR the restore had errors: the standby is left as it was"; return 1; }
  q -d $NEW -v password="$PGPASSWORD" -f /app/after-restore.sql
  archive $NEW "${FILL_DAYS:-30}"
  if have $DB; then carry $DB $NEW; fi
  q -d $NEW -c "insert into standby.filled (backup_date, readings) select '$(jq -r .date /work/restore/manifest.json)', count(*) from meganet.reading" -c 'analyze'
  # The swap: seconds, and what arrived meanwhile is carried after it.
  if have $DB; then
    q -c "drop database if exists $OLD with (force)"
    q -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$DB'" >/dev/null
    q -c "alter database $DB rename to $OLD"
  fi
  q -c "alter database $NEW rename to $DB"
  if have $OLD; then carry $OLD $DB; q -c "drop database $OLD with (force)"; fi
  rm -rf /work/restore
  q -d $DB -c "notify pgrst, 'reload schema'"
  say "filled from the backup of $(filled) in $(( $(date +%s) - began )) s"
}

check() {
  have $DB || { echo "empty: not filled yet"; return 1; }
  q -d $DB -c "select 'backup ' || backup_date || ', filled ' || filled_at::timestamp(0) || ' UTC' from standby.filled" \
           -c "select count(*) || ' stations' from meganet.station" \
           -c "select count(*) || ' readings, newest received ' || coalesce(max(received_at)::timestamp(0)::text, 'never') || ' UTC' from meganet.reading"
}

job() { local f=$1; [[ $f = *"("* ]] || f="$f()"; q -d $DB -c "set statement_timeout = '4min'" -c "select meganet.$f" >/dev/null 2>/tmp/job.err || say "ERROR $1: $(head -1 /tmp/job.err)"; }

due() { # the live database's own timetable (cron.job), less mail, clean-up and size records
  # The days archived since the last fill, once a day, and their summaries.
  if [ "$1" = 25 ] && [ "${HOUR:-$(date -u +%H)}" = 16 ]; then
    bash "$0" newer && job "roll_up(now() - interval '10 days')" || say "ERROR the archive's newer days were not loaded; trying again tomorrow"
  fi
  case "$1" in *[05]) job refresh_base_station_findings;; esac
  case "$1" in
    07) job roll_up;; 09) job roll_up_receptions;; 11) job roll_up_carriers;;
    13) job refresh_transmitter_findings; job roll_up_spectrum;; 14) job refresh_flip_sources;;
    40) newest=$(curl -fsS -m 30 "${auth[@]}" "$BACKUP_URL/db/" | jq -r '.dates[0] // empty') || { say "could not ask for the newest backup"; return 0; }
        if [[ "$newest" > "$(filled)" ]]; then bash "$0" fill || say "ERROR the refill did not finish; trying again in an hour"; fi;;
  esac
}

case "${1:-run}" in
  fill) fill;;
  check) check;;
  newer) archive $DB 10;;
  due) due "${2:?a minute, 00 to 59}";;
  run)
    until have $DB; do
      bash "$0" fill || { say "ERROR not filled; trying again in ten minutes"; sleep 600; }
    done
    check
    while :; do sleep $((60 - 10#$(date +%S))); due "$(date +%M)"; done;;
  *) echo "run, fill, newer, check or due"; exit 2;;
esac
