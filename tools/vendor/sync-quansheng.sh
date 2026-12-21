#!/bin/bash
# Refresh vendor/quansheng from the Quansheng setup site, so Flood-Net's
# firmware updater flashes a radio exactly the way the setup site's installer
# does. Copies the two files byte for byte, records the commit, runs the check.
#
#   tools/vendor/sync-quansheng.sh                       # clone quansheng_alert_ALL's main into a temp dir
#   tools/vendor/sync-quansheng.sh ~/src/quansheng_alert_ALL   # or use a checkout you have
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
VENDOR="$ROOT/vendor/quansheng"
SRC=${1:-}
if [ -z "$SRC" ]; then
  SRC=$(mktemp -d)
  trap 'rm -rf "$SRC"' EXIT
  git clone --depth 1 https://github.com/cdomotor-g/quansheng_alert_ALL "$SRC" >/dev/null
fi
commit=$(git -C "$SRC" rev-parse HEAD)
date=$(git -C "$SRC" log -1 --format=%cs)
for f in k5protocol.js k5radio.js; do cp "$SRC/docs/js/$f" "$VENDOR/$f"; done
cp "$SRC/LICENSE" "$VENDOR/LICENSE"
sed -i -E "s/^commit: .*/commit:     $commit ($date)/" "$VENDOR/SOURCE"
echo "vendor/quansheng now at quansheng_alert_ALL $commit ($date)"
git -C "$ROOT" diff --stat -- vendor/quansheng || true
cd "$ROOT/test" && npm run -s qsflash
