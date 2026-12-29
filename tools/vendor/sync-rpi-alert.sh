#!/bin/bash
# Refresh vendor/rpi-alert from RPi_ALERT's set-up page, so Flood-Net's Add a
# base station guide writes the same card the set-up page does. Copies the file
# byte for byte, records the commit, runs the check.
#
#   tools/vendor/sync-rpi-alert.sh                 # clone RPi_ALERT's main into a temp dir
#   tools/vendor/sync-rpi-alert.sh ~/src/RPi_ALERT # or use a checkout you have
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
VENDOR="$ROOT/vendor/rpi-alert"
SRC=${1:-}
if [ -z "$SRC" ]; then
  SRC=$(mktemp -d)
  trap 'rm -rf "$SRC"' EXIT
  git clone --depth 1 https://github.com/cdomotor-g/RPi_ALERT "$SRC" >/dev/null
fi
commit=$(git -C "$SRC" rev-parse HEAD)
date=$(git -C "$SRC" log -1 --format=%cs)
cp "$SRC/site/card.js" "$VENDOR/card.js"
cp "$SRC/LICENSE" "$VENDOR/LICENSE"
sed -i -E "s/^commit: .*/commit:     $commit ($date)/" "$VENDOR/SOURCE"
echo "vendor/rpi-alert now at RPi_ALERT $commit ($date)"
git -C "$ROOT" diff --stat -- vendor/rpi-alert || true
cd "$ROOT/test" && npm run -s bssetup
