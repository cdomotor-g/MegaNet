#!/usr/bin/env bash
# Flood-Net — pi4-usb.sh
#
# EXPERIMENT, never yet run on a real Pi. Gets a Raspberry Pi 4 Model B that is
# already running ready to have its SD card flashed over its USB-C cable by
# Flood-Net's "Add a base station" guide (base-station-usb.js).
#
#   sudo bash pi4-usb.sh         fetch and check Raspberry Pi's flashing system,
#                                and put it on this card. Restarts nothing.
#   sudo bash pi4-usb.sh go      restart into it, once.
#   sudo bash pi4-usb.sh undo    take it off again.
#
# Nothing in the Pi is changed for good: no fuse, no bootloader setting. It adds
# one folder and tryboot.txt to the card's boot partition and leaves every file
# that was there alone. The Pi reads tryboot.txt instead of config.txt for the
# one start that `reboot "0 tryboot"` asks for, and the next start, whatever the
# reason for it, is the usual one ("Fail-safe OS updates (tryboot)" in Raspberry
# Pi's documentation). So a Pi that does not turn up on the computer is put
# right by unplugging it and plugging it in again. What cannot be undone is
# pressing Erase in Flood-Net afterwards: that replaces the whole card.
#
# The flashing system is Raspberry Pi's own (rpi-sb-provisioner), fetched from
# their GitHub at a fixed commit and refused if its SHA-256 differs. It runs
# from memory, which is why the card can be written while it is running.

set -euo pipefail

URL=https://raw.githubusercontent.com/raspberrypi/rpi-sb-provisioner/1ea2a1b014be3a8ef0aecb46e7f0abe94b7aa576/host-support/fastboot-gadget-pi4-family.img
SHA=315323b86cae19841ece79675013602fe39e5f6549b8c4b8ed703aa34e823abe
MODEL=/proc/device-tree/model
BOOT=/boot/firmware
DIR=floodnet-usb
MARK='# Flood-Net pi4-usb.sh made this file.'
NEED_KB=61440

die() { echo "Stopped: $*" >&2; exit 1; }
ours() { [ -f "$BOOT/tryboot.txt" ] && [ "$(head -n 1 "$BOOT/tryboot.txt")" = "$MARK" ]; }

[ "$(id -u)" = 0 ] || die "run it with sudo."
mountpoint -q "$BOOT" || die "$BOOT is not there, so this is not a card this can use."
model=$(tr -d '\0' < "$MODEL" 2>/dev/null || true)
case $model in
  'Raspberry Pi 4 Model B'*) ;;
  *) die "this is ${model:-not a Raspberry Pi}. It works only on a Raspberry Pi 4 Model B." ;;
esac

prepare() {
  if [ -e "$BOOT/tryboot.txt" ] && ! ours; then die "the card already has a tryboot.txt that something else made. It was left alone."; fi
  if [ -e "$BOOT/autoboot.txt" ]; then die "the card has an autoboot.txt, so it starts in a way this was not written for."; fi
  undo quiet
  [ "$(df -Pk "$BOOT" | awk 'NR==2 {print $4}')" -ge "$NEED_KB" ] || die "the card's boot partition has less than 60 MB free."

  tmp=$(mktemp -d)
  trap 'umount "$tmp/in" 2>/dev/null || true; rm -rf -- "$tmp"' EXIT
  echo "Fetching Raspberry Pi's flashing system (28 MB)..."
  curl -fsSL --retry 2 -o "$tmp/usb.img" "$URL" || die "it could not be fetched. Nothing was changed."
  echo "$SHA  $tmp/usb.img" | sha256sum -c --status || die "what came is not the file expected. Nothing was changed."
  mkdir "$tmp/in"
  mount -o loop,ro "$tmp/usb.img" "$tmp/in"

  # tryboot.txt goes on last, so a half-made copy is never one that starts.
  mkdir -p "$BOOT/$DIR/overlays"
  local f
  for f in zImage rootfs.cpio.zst cmdline.txt bcm2711-rpi-4-b.dtb overlays/README overlays/overlay_map.dtb overlays/dwc2.dtbo overlays/disable-bt.dtbo overlays/disable-wifi.dtbo; do
    cp "$tmp/in/$f" "$BOOT/$DIR/$f"
  done
  sync
  for f in $(cd "$BOOT/$DIR" && find . -type f); do
    cmp -s "$tmp/in/$f" "$BOOT/$DIR/$f" || die "the card did not keep $f. Run it again with undo."
  done
  # os_prefix has the firmware take the system's files from our folder; its own
  # (start4.elf, fixup4.dat) are the ones already on the card.
  cat > "$BOOT/$DIR/tryboot.new" <<END
$MARK
# Used for one start only, after: reboot "0 tryboot"
[all]
arm_64bit=1
arm_boost=0
enable_uart=1
os_prefix=$DIR/
kernel=zImage
initramfs rootfs.cpio.zst followkernel
dtoverlay=dwc2,dr_mode=peripheral
dtoverlay=disable-bt
dtoverlay=disable-wifi
END
  mv "$BOOT/$DIR/tryboot.new" "$BOOT/tryboot.txt"
  sync
  echo
  echo "Ready. Nothing has been restarted, and this Pi still starts as it always has."
  echo "Check first that its power comes from the computer's USB cable. Then:"
  echo "  sudo bash $0 go"
}

go() {
  ours || die "it is not ready yet. Run it without go first."
  echo "Restarting into the flashing system. This Pi stops receiving now."
  echo "If Flood-Net does not find it within two minutes, unplug it and plug it in again: it starts as before."
  sync
  reboot '0 tryboot'
}

undo() {
  if ours; then rm -f -- "$BOOT/tryboot.txt"; fi
  rm -rf -- "${BOOT:?}/${DIR:?}"
  sync
  [ "${1:-}" = quiet ] || echo "Taken off. The card is as it was."
}

case ${1:-} in
  '') prepare ;;
  go) go ;;
  undo) undo ;;
  *) die "use it with nothing, go, or undo." ;;
esac
