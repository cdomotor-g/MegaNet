#!/usr/bin/env bash
# tools/backup/verify-restore.sh — after restore-db.sh, is what came back the database?
#
#   RESTORE_URL=… WORK=<restore-db.sh's folder> [DATABASE_URL=… live, read-only] tools/backup/verify-restore.sh
#
# Every table the manifest lists must be there. The three tables whose rows the
# archive keeps must be empty; every other table that had rows must have them,
# within reason of the live estimate (pg_class.reltuples, which can lag). With
# DATABASE_URL, the station, sensor and inspection tables are counted exactly
# on the live side too (small tables, cheap) and must match within 1%.
set -euo pipefail
: "${RESTORE_URL:?}"; : "${WORK:?}"
cd "$WORK"
fail=0
printf '%-34s %12s %12s  %s\n' table live~ restored ok
for row in $(jq -c '.tables[]' manifest.json); do
  t=$(jq -r .table <<<"$row"); live=$(jq -r .approx_rows <<<"$row")
  n=$(psql "$RESTORE_URL" -X -At -c "select count(*) from meganet.\"$t\"" 2>/dev/null) || n=missing
  ok=yes
  if [ "$n" = missing ]; then ok=NO; 
  elif jq -e --arg t "meganet.$t" '.rows_left_out_of | index($t)' manifest.json >/dev/null; then [ "$n" = 0 ] || ok=NO
  elif [ "$live" -gt 100 ]; then
    # reltuples is an estimate; a real loss is far outside this.
    [ "$n" -ge $((live / 2)) ] && [ "$n" -le $((live * 2 + 1000)) ] || ok=NO
  fi
  [ "$ok" = yes ] || fail=1
  printf '%-34s %12s %12s  %s\n' "$t" "$live" "$n" "$ok"
done
if [ -n "${DATABASE_URL:-}" ]; then
  for t in station sensor inspection; do
    a=$(psql "$DATABASE_URL" -X -At -c "select count(*) from meganet.$t"); b=$(psql "$RESTORE_URL" -X -At -c "select count(*) from meganet.$t")
    d=$(( a > b ? a - b : b - a ))
    if [ $((d * 100)) -le "$a" ]; then echo "exact $t: live $a, restored $b — same"; else echo "::error::exact $t: live $a, restored $b"; fail=1; fi
  done
fi
errs=$(cat errors.txt 2>/dev/null || echo 0)
echo "restore errors: $errs"
[ "$errs" = 0 ] || fail=1
[ "$fail" = 0 ] && echo "RESTORE TEST PASSED" || { echo "::error::RESTORE TEST FAILED"; exit 1; }
