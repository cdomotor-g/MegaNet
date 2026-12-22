# Investigation 08: McGarrigal Rd, why is its water level so noisy?

Page: `investigations/2026-12-mcgarrigal-rd.html` (PDF in `investigations/pdf/`), made by
`tools/investigations/mcgarrigal_rd.py`. Every file here was read on 22 Dec 2026 with the read-only queries in
`tools/investigations/mcgarrigal_rd.sql`. Times are Brisbane time. Legacy ALERT on 151.525 MHz only.

| File | What it is |
|---|---|
| `daily.csv` | Each day, 6 Oct – 21 Dec 2026, the readings at address 4063 (McGarrigal Rd's water level) by kind: `level` (a plausible level), `moved` (another address's report moved onto 4063, see below), `ones` (McGarrigal's own last level with bits set to 1), `other` (any other bad value), and the day's largest value. |
| `sources.csv` | For the `moved` readings, which station and address they came from (`station_id:address`, count). |
| `transmitters.csv` | The bad-copy check of 22 Dec 2026 for the four repeaters on McGarrigal's route and the station itself: copies, bad copies, share, and how many of the bad ones had a changed address. |
| `copies.csv` | Every copy of a value of 60 or more at 4063 heard 16–21 Dec: time, receiver, carrier offset (Hz), signal-to-noise (dB), value. |

**Receivers are letters, never names.** A heard the most copies, B the next; C is A's second radio, on the
151.5375 MHz link channel. Receiver A hears two transmitters, which its carrier offsets tell apart (about 520–670 Hz
and 320–470 Hz); they are not yet tied to named repeaters.

**A bad reading** is 16 counts (160 mm) or more away from McGarrigal's own last plausible level.

**A moved report**: another station sent the same value 2 to 15 seconds before it, from an address that becomes 4063
when only 0 bits read as 1 (`(address & ~4063) = 0`). A battery voltage (100–160 counts) rarely matches by chance; a
small level value can, so some of the `moved` count may be chance.

The pass ranges used to say which repeater passes which address are the ones on record in `stations.json`. Mt
Glorious's are a best guess. The radio model of each hop was not run for this investigation.
