# The Serial Monitor's Quansheng ALERT radio card

A Quansheng **UV-K5 V3** or **UV-K1** running the ALERT receiver firmware
([cdomotor-g/quansheng_alert_v3](https://github.com/cdomotor-g/quansheng_alert_v3)),
plugged in by USB-C, becomes a dashboard: its readings, bursts, noise floor and
battery as they arrive, and every control the firmware's console offers. Add one with
**+ Quansheng radio**, or add a **serial device** and choose the radio's port — a port
with the firmware's USB vendor ID (`0x36B7`) becomes a Quansheng card by itself. Press
**Demo Quansheng radio** to see it with nothing plugged in.

| File | What it is |
|---|---|
| `quansheng.js` | The codec: line classes, the HDR schema, DEC/BST/STA/EVT records, console replies, payload and burst re-decoding, the screen, binary 0xABCD frames, and the station-table blob |
| `serial-radio.js` | The dashboard and the console queue |
| `serial.js` | Opens the port (or follows PuTTY's log of it, through `log-follow.js`), reads it, keeps the raw log |
| `test/quansheng.mjs` | Every example line in the firmware's `docs/ALERT_SERIAL.md`, and the station table against the firmware's own lookup |

The firmware's [`docs/ALERT_SERIAL.md`](https://github.com/cdomotor-g/quansheng_alert_v3/blob/main/docs/ALERT_SERIAL.md)
is the source of truth (schema 2); `quansheng.js`'s header summarises the rules a client
gets wrong.

## The dashboard

- **Status** — firmware hash and schema, the radio's clock, battery (with its
  percentage bar), squelch, noise floor and instantaneous RSSI, the flash log's state
  and fill, the station table in use, bursts and decodes since boot, and the link.
- **Signal** — the noise floor (STA, every 10 s), the sensitivity it implies (floor +
  `SNR_REQ`, dashed), RSSI dots, and every burst as a stem from the floor to its peak:
  green when the radio decoded it, amber when it heard it and could not. 5 minutes to 3 hours.
- **Burst bits** — each burst's demodulated 300-baud bits (BST `bits_hex`), newest on
  top. The dashboard re-decodes them (alertmon.py's UART scan, ported) and boxes each
  frame: green for frames the radio reported, amber for frames in the bits it did not.
  Beside each frame, its **lead**: how long the steady tone before it lasted once the
  radio began listening (amber under 33 ms, the 10 idle bits the radio needs). A burst
  with no frame and under 50 bits says **cut short**: it ended before it could hold a
  whole message, usually because the squelch opened after the message had begun.
- **Readings** — every DEC: time, address, station (Flood-Net's name, else the radio's),
  value in engineering units, format, RSSI and a fade-margin bar on the RSSI scale.
  Pick a time to see its 32 payload bits coloured by role, and open it in ALERT Packets.
  Export CSV adds when each arrived and the receive frequency the radio was on then
  (`freq_mhz`). A change of frequency is also written into the saved serial log as a
  line of its own.
- **Stations heard** — per address: last value, how often heard, mean and worst fade
  margin, and an RSSI trend.

## The controls

All go through the console, one command at a time, each ending on its `OK` or `ERR`
(whose reason the card shows in words).

- **Sync clock** — reads the radio's clock, reports how far off it was, and sets it.
  The clock lives in RAM and is lost on every reboot; the card sets it on connect.
- **Radio settings** — every `SET`/`GET` setting: voice, speaker, CSV out, logging,
  unknown addresses, confirm, squelch gate, `SNR_REQ`, debug, frequency, squelch level,
  squelch delay (`SQ_DELAY`, firmware from 2 December 2026 on), the audio census. Each change is checked as the firmware checks it, sent, and read
  back. Frequency, squelch level and census only answer while the ALERT app runs.
- **Flash log** — state, download (all or the newest *n*) as CSV with the DEC field
  names as the header, erase, and format (only when the region holds foreign data).
- **Station table** — state, look up an address (the radio's name beside Flood-Net's),
  and **build Flood-Net's table and upload it**: the same structure `gen_stations.py`
  builds for the firmware — stations.json first, the legacy address file as fallback,
  names to 40 characters — checked against every rule the firmware relies on before it
  is offered for upload. Upload is `STN BEGIN`, 64-byte `STN W` lines, `STN END`, and
  starts over at 32-byte chunks if the radio refuses one. *Save .bin* writes the blob.
- **Screen** — captures the radio's 128 × 64 display, or mirrors it every 2.5 s while
  the console is idle; *Save PNG*.
- **Reboot**, **Events** (BOOT, CENSUS, SET, LOG, STN, CLOCK), and a **console** with
  quick buttons and the raw stream, every line classed as the firmware's document does.

## Following PuTTY's log instead of a port

On a computer whose browser will not open a COM port, open the radio in PuTTY with
logging on (*Session → Logging → All session output*) and drag the log onto the
Serial Monitor tab — the card is recognised from the log's `HDR`/`DEC` lines and the
dashboard fills as PuTTY writes. Step by step:
[`serial-help.html#putty`](serial-help.html#putty).

- **Receive-only.** PuTTY holds the port, so nothing is sent from the card: no
  handshake, no DTR watchdog (PuTTY asserts DTR itself). The console's buttons and
  box copy their command instead — paste it into PuTTY (right-click), press Enter.
- **Replies are read back.** `INFO`, `GET`, `LOG STAT` and `STN INFO` replies typed
  for in PuTTY come through the log and fill the settings, log and station-table
  panels as they pass.
- **Copy clock command** copies `TIME <now>`. Send it first: the clock is lost on
  every reboot, and the log's history is drawn at the times the radio's clock gave
  each record (by when it was read, for records written while the clock was unset).
- Uploading a station table or capturing the screen needs the port, and so the
  card's own **Open / Connect** rather than PuTTY.

## Things to know

- **DTR.** The radio sends only while the host holds DTR, and goes silent for good if a
  send is not collected. The card toggles DTR on open, and again after 25 s with no byte.
- **The baud rate does not matter** — it is a USB CDC port.
- **The K1 jack's UART** carries the same records at **38400 8N1** through a
  USB-serial cable, but not the console. Set the card's baud rate to 38400: the
  dashboard fills as records arrive, and the controls say the radio has not answered.
- **One program per port.** Close `alertterm.py`, CHIRP or any terminal first.
- **DFU.** If the stock bootloader's beacons arrive, the card says the radio is waiting
  to be flashed rather than receiving.
