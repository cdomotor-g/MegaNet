# Base stations — checking in, being asked, and the team keys

The **Base Stations** tab (in the Admin group, administrators only) lists every
ingest point Flood-Net has issued a token to, and for the base stations whose
software checks in, how each one is: whether it is checking in, its receivers
and what they have decoded, its uplink and queue, its power, temperature, disk
and clock, its software — beside the latest
[RPi ALERT release](https://github.com/cdomotor-g/RPi_ALERT/releases/latest),
in amber when it is behind — and its settings. Open one and you can ask it to change
a setting, restart a receiver or itself, look for receivers, install an update,
fetch its SSH keys again, or show its log — without going to site.

Below the list are the team's **SSH public keys**, which a base station whose
owner allows it installs for its maintenance login.

This page is for an administrator using the tab, and for whoever writes a base
station's software. The database side is
[`db/migrations/0049_base_stations.sql`](../db/migrations/0049_base_stations.sql)
(and [`0068_base_station_spectrum.sql`](../db/migrations/0068_base_station_spectrum.sql),
the waterfall) and [`db/README.md`](../db/README.md); `tools/check_base_stations.sql` holds the
functions to the contract described here.

## Adding one — SD card to online

**➕ Add a base station**, at the top of the tab, is a guide in five steps
(`base-station-setup.js`). [floodwarning.net/#add-base-station](https://floodwarning.net/#add-base-station)
opens it directly.

| Step | What happens | Where |
|---|---|---|
| 1. Pi | say which Raspberry Pi it is | anywhere |
| 2. Flash | **Open Raspberry Pi Imager** starts Imager on RPi ALERT's list of images | a computer, Imager 2.0.3 or newer |
| 3. Settings | name, station, channels, Wi-Fi and web page password, written to the card's **bootfs** drive as `rpi-alert.conf` | Chrome or Edge on a computer; any other browser downloads the file |
| 4. Start | card, receiver, network, power | at the Pi |
| 5. Online | the Pi asks for its token, an administrator checks the code and approves, and the guide says when it has checked in | anywhere, a phone included |

**Flood-Net cannot flash a card in a card reader.** No web page may write a whole
drive: a browser's USB access leaves out storage devices, and its file access stops
at files. So Imager writes the image, and Flood-Net does what is on either side of it.

**There is an experiment that needs no card reader, for a Pi 5 or a Pi 4 B**
(`base-station-usb.js`, a fold at the end of step 2 when one is chosen). A Pi 5
plugged in with its power button held is not a drive: it waits to be sent something
to start. Flood-Net sends it Raspberry Pi's own small Linux (fetched from their
GitHub at fixed commits, refused if its SHA-256 differs), which writes the image to
the card in the Pi and then the settings. **It has only ever run against a pretend
Pi, in `test/base-station-usb.mjs`.** On Windows it needs the USB driver that
Raspberry Pi Imager 2.1 installs. A Pi 3 B cannot do it. Imager 2.1 can do the same
job for a Pi 5 over the same cable.

**A Pi 4 B gets there another way, and has to be working already.** Raspberry Pi's own
way to make one wait on USB blows a fuse in it for good, so it is not used.
`tools/pi4-usb.sh`, run on the Pi, puts Raspberry Pi's flashing system (fixed commit,
SHA-256 checked) in a folder of its own on the boot partition, with a `tryboot.txt`.
`sudo bash pi4-usb.sh go` then starts it **once** (`reboot "0 tryboot"`), from memory,
and the Pi shows up on the computer ready to be written. Any later start is the usual
one, so unplugging it and plugging it in again puts it back; `undo` takes the files off.
Its USB-C socket is also its power socket, so it must be running from the computer's
cable before `go`. After flashing, the receiver makes a new code and needs approving
again, and its old token should be revoked. The script is tested on a pretend card only.

**The passwords stay in the browser.** They go into the file on the card (or the
download) and nowhere else: not to Flood-Net, not into the page's markup, not
into storage. Closing the guide or signing out forgets them. The Pi wipes them
from the card once it has read them.

What the file says is decided by RPi ALERT, not here: `vendor/rpi-alert/card.js`
is a copy of its set-up page's own code, tested there against the Pi's reader.
`tools/vendor/sync-rpi-alert.sh` refreshes it.

## Flood-Net never connects to a base station

```
 base station ──HTTPS, X-Ingest-Token──▶ meganet.base_station_checkin()  ◀── the Base Stations tab
              ◀── "next in 60 s" + anything asked                         (an administrator, signed in)
```

**A base station checks in; nothing reaches it.** About once a minute it calls
`base_station_checkin()` over the same HTTPS door, with the same ingest token, as
its readings — so it works wherever readings get out, behind any NAT, firewall or
cellular modem, and there is no port to open, no tunnel, and nothing listening on
the station for anybody to find. What an administrator asks waits in the
database until that check-in collects it, and the answer comes back with the one
after.

So the tab never shows a request as done until the station has said so. Opening
a station tells it — in the answer to its next check-in — to check in every five
seconds for the next three minutes, renewed while the panel stays open; that is
what makes the second request quick even when the first waits out the station's
minute.

## What a base station may be asked

Only these. The database refuses anything else (`base_station_verb_check()`),
and the station's software is expected to hold itself to the same list again —
the reference agent does.

| Request | Arguments | |
|---|---|---|
| `status` | — | send the whole status with the next check-in |
| `log` | `lines` 1–400 | the last lines of its own log |
| `config.set` | `patch` (an object) | change settings, through the station's own checks |
| `device.restart`, `device.forget` | `key` | restart a receiver; forget an unplugged one |
| `device.rescan` | — | look for receivers |
| `send-now`, `stations.refresh` | — | send what is queued now; download the station register again |
| `agent.restart`, `reboot` | — | done once the answer has been delivered |
| `update.check`, `update.install` | — | check for, and install, the latest release |
| `update.auto` | `on` true/false | install new releases by itself, or not |
| `access.sync` | — | fetch its SSH key lists again |
| `terminal.open` | `sid`, `key`, `by` | open a terminal (below) — only where its owner allowed one |

**Never a shell, a file, a key, or a secret** — the one way to a shell is the
station's own login prompt, through a terminal its owner turned on (below). `config.set` may not touch the
station's ingest token or where its readings go (of `meganet.*`, only `enabled`
and `receptions`), its web page's password or port (`web.*`), or how much it
lets Flood-Net do (`remote.*`) — the database refuses such a patch, and so does the
station. Flood-Net cannot widen its own reach, and there is no power-off: a station
on a hill that was told to shut down needs somebody to drive there.

**A stick's frequency correction changes only when a patch says so.** A
patch's `receivers.sdrDevices` replaces the station's list whole. From RPi
ALERT 0.15.2 the station works out each stick's correction before and after —
as it finds them: the stick's entry by key, else an RPi ALERT 0.4 entry by its
serial, else the shared one — and refuses a patch that would change one
without giving that stick a `ppm` (or changing the shared one it already
followed), naming the stick and what it would have lost. A stick without its
correction goes on decoding, so nothing else would show it, but every carrier
it measures is off by that much, and with them the fingerprints Station Health
tells transmitters apart by. The form here keeps each stick's correction as
the station sent it, and carries a 0.4 entry's into the stick's own when the
stick is changed; a patch written by hand is where this bites — give `ppm` in
the entry of every stick with a correction of its own.

**An open station's panel** is laid out as RPi ALERT's own page is (0.21): its **Overview**
— health, uplink, software, receivers, SSH access, and the settings folded into sections
(*This station*, *RTL-SDR — every stick*, one for each stick, *Sound, screen and clock*), each
saying on one line what it is set to — and what reads like a log on tabs of its own: **Requests**
(what was asked from here, and what became of each; the tab counts those still on their way) and
**Log** (the last lines of the station's log, when asked for). The tab and the open folds outlive a
poll; another station opens on its Overview, folds shut. The changes typed in any fold go as one
request with *Send the changes*.

**Each stick's channels and window.** The settings form lists the channels
every stick decodes (its own channel first, then its more channels: `151.500,
151.525, 152.400 EIF`, a format named only where it is not the stick's) and each
stick's own list — blank, it follows every stick's. A stick decoding a channel
far from the others needs a wider window, and every channel's decoder works
through all of it, so that is what makes a stick costly; the list shows what
was hiding there. From RPi ALERT 0.20, *No narrower than* and *No wider than*
keep a window on *Automatic* between two widths, for every stick or one: a
widest keeps a stick light whatever it is given, and a channel it cannot hold
is not decoded. Under each stick, *Now:* says what it decodes, in what window
and why (`window` in its status: `auto`, `needs`, `min`, `max`, `capped`), and
what its window leaves out — the station plans the window, so a change shows
there with its next check-in.

**Each request is done once.** The check-in hands a request over once (it is
`sent` from then on, and never handed over again), at most ten a check-in. A
request not collected within **ten minutes expires** rather than running hours
later when a station that was offline comes back; at most **20 wait** for any one
station (`PT429` beyond); a request still waiting can be cancelled. One already
handed over cannot be called back.

## The station decides how much

The station's owner sets, on the station and never from here, what Flood-Net may
do (`remote.mode` in the reference agent):

| | |
|---|---|
| `manage` (the default) | its health here, and the requests above |
| `report` | its health only; the tab offers nothing to ask, the database refuses any request, and anything that was waiting fails saying why |
| `off` | no check-ins at all. Switched off while running, it says so once, so the tab shows *turned off on the station* rather than a station that went quiet |

A station that posts readings but whose software does not check in is listed as
**not managed**, with when it last posted and the receivers its reports name
(`0045`). Its token is under **Admin → Ingest tokens**, as before.

## Reading the list

| State | |
|---|---|
| **online** | checked in within three of its own intervals (at least three minutes) |
| **quiet** | not for longer than that, but within the hour |
| **offline** | not for over an hour |
| **turned off on the station** | it said it is not checking in any more |
| **not managed** | it has never checked in |

Ages are worked out on the database's clock, which every answer carries, so a
laptop whose clock is five minutes out does not call every station quiet. Since
`0059` the database says which state a station is in
(`meganet.base_station_state()`), and the tab shows that — the same definition
its findings below are opened on, so the tab and an alert cannot disagree.

**Needs a look** says, worst first: a refused token, under-voltage now or since
boot (a weak supply drops USB receivers), a temperature of 65 °C or more (75 is
red), throttling, a clock not set yet (readings are held until it is), under
500 MB of disk, over 500 readings waiting to be sent, receivers that are not
receiving, and a receiver that has **decoded nothing for hours** — which the
receiver's own row says too, beside its count.

## What its radios hear

Under an open base station's panel is a **waterfall** of what its SDR sticks
hear (`0068`): every stick on one picture, frequency across and time down,
newest at the top, each stick's span and channel labels in its own colour. The
last hour comes in ten-second slices, six hours in minutes, a day in four-minute
slices; bright is strong, against each stick's own noise floor (0–40 dB). The
bursts the station heard are marked on their channels — decoded, and heard but
not decoded — since the spectrum is a few short looks a second and can miss one,
and under the picture the busiest channels are listed in words. Point at it for
the frequency, the level over the floor, and what was heard on the channel there.

A stick's outer tenth either side is the **edge of its window**: the RTL2832U's
filter rolls off there, and a signal just past one edge folds back in at the
other, which is why the station keeps its channels out of it. Where another
stick hears the same frequency in the middle of its own window, that is what is
drawn; where only an edge reaches, the picture is darkened and hatched, and the
tip says so. At Test Bench in October 2026, 151.575 just past the top of a
240 kHz window showed as "packets" on 151.337 at its bottom edge — the same
bursts, minute for minute, and no station of its own.

It costs the station nothing new. Its decoders work the spectrum out anyway;
each stick keeps the strongest every slice of its band has been since the last
check-in and sends that row with it, 256 bytes. So the picture is a check-in
behind — a minute normally, five seconds while the station is open, which is
also how often its rows come — and a gap in it is a time the station was not
checking in. Two days of rows are kept. It needs RPi ALERT 0.13.5 or later on
the station; an older one, or a station with no SDR stick, has no waterfall.

## Steady signals

A waterfall shows a bright band that never goes away and says nothing about it.
Under the waterfall, **Steady signals** (`0111`) finds those bands and says, for
each: how wide and how strong it is, how much of the time it is there and since
when, what it probably is, whether it matters, and what to do.

**How a band is found.** Each spectrum row is the strongest every frequency was
in its minute. On the hour the database folds a stick's rows into two lines
(`base_station_spectrum_hourly`, ninety days kept): the level each frequency was
at or above in nine minutes of ten, and its usual (median) level. What stays in
the first, hour after hour, was there in nearly every minute — a carrier or a
noise source, not a station sending a burst and stopping. A band is what stands
5 dB or more above the frequencies either side of it; one that shows only in
the usual level is *busy, not constant*. A stick is judged once it has three
hours, and a band counts if it is there a quarter of the hours — so one that
comes with the sun is still found.

**How it is told what it is** — only from what can be checked from here, most
certain first, with the reasons listed under each answer:

| It is put down to | When |
|---|---|
| **A channel it decodes** | the station decoded bursts on that frequency (from Channel by channel). If fewer than half decode under something steady, it says a carrier may be sitting under the traffic |
| **The stick's own centre spike** | it is at the exact middle of the stick's window, where every RTL-SDR draws a line of its own |
| **Made inside this stick or its lead** | another stick hears that frequency in the middle of its window and has nothing there; or the stick was retuned and the band kept its place in the window instead of its frequency |
| **A harmonic of a computer clock** | a bare carrier within 5 kHz of a multiple of a clock that runs beside the stick — wired Ethernet's 25 MHz (150.000), the stick's own 28.8 MHz crystal, a Raspberry Pi's 19.2 or 54 MHz, USB's 12, 24 and 48 |
| **Solar gear** / **something that runs at night** | it is there in 70% of daylight hours and under 20% of night hours, or the reverse (local time from the station's longitude) |
| **A licensed transmitter** | the ACMA's register has a licence within 6.25 kHz of it within 100 km — named, with its site and distance |
| **At the window's edge** | it is in the stick's outer tenth, where a signal from just outside folds back in |
| **Broadband noise** | it is 100 kHz wide or more |
| **Electrical noise from nearby gear** | its frequency wanders by 1.5 kHz or more from hour to hour, which a licensed transmitter does not do |
| **On the air, and no licence found** | another stick hears it too, or it kept its frequency through a retune, and the extract has nobody there |
| **Not identified yet** | none of the above — typically one stick, never retuned — with the test that would settle it |

It never calls something unlicensed while the licence files are still loading,
and a weak band another stick does not show is said to prove nothing.

**Whether it matters** is decided separately, by where the band is and how
strong: **yes** when it sits on a channel the station decodes (a burst weaker
than it will not be read); **possibly** when it is within 25 kHz of one and
20 dB or more over its surroundings, or 30 dB over anywhere (it uses up the
stick's range, and a stick on automatic gain turns itself down for it);
otherwise **no**.

Each stick's window is drawn as a line — solid for what is always there, faint
for its usual level, its bands numbered to the table and its channels ticked —
and a stick whose **noise floor** moves by 4 dB or more through the day says
so, and whether it is highest by day or at night. Folded under the table: the
tests that tell causes apart (antenna off, the other stick, moving the window,
10 dB less gain, the clock, switching things off, listening on a handheld),
what can be done from least effort to most (leave it, a setting, tidying the
hut, a filter, a call to the licence holder, the ACMA), when a band is worth
[reporting to the ACMA](https://www.acma.gov.au/radio-reception-and-interference),
and what the words mean. **Save as CSV** writes the table.

The reasoning is `base-station-bands.js` (`BandSmarts`), run in the browser and
held to known answers by `npm run bsbands`; the database only folds the hours
(`roll_up_spectrum()`, hourly at minute 13) and hands them over
(`admin_base_station_bands()`, two or seven days). It needs RPi ALERT 0.13.5 or
later, as the waterfall does.

## What comes in through each

Under the list, **What comes in through each** (`0111`,
`admin_base_station_ingest()`) is a row a base station over the last day, week
or month, from the reception rollups:

- **Stations** — the different transmitters it decoded three times or more (a
  legacy ALERT sensor ID or an ALERT2 station address each count as one), and
  how many of them **only** this base station decoded;
- **Legacy ALERT** and **ALERT2**, apart — messages decoded of those heard and
  the rate, the stations on each, how many are **not in the register**;
- the **ALERT2 share** of what it decoded, what it decodes **a day**, and a bar
  a day, the two protocols stacked;
- the same **by receiver**, and when it last heard anything.

A line above adds it up for the network. A message heard by two base stations
counts for both; drive surveys are left out. **Save as CSV** writes the table.

Resting the pointer on a day's bar says that day's numbers: the total, then a
line a protocol — decoded of heard, from how many stations, and its share of
the day.

Under the table, **Whose it is** (`0112`) breaks the same decoded messages
down, for all base stations together or one of them:

- by **Owner** (from the Bureau's Service Level Specification, else the owner
  recorded on the station), **Radio network**, **Bureau region**, **Catchment**
  and **Council area**, as the station register has them;
- by **Kind of sensor** — what the legacy sensor behind the ID measures, and
  for ALERT2 whether the station sending is a repeater or a field station;
- by **Relay path** — the repeaters an ALERT2 message came through;
- **Station by station**, and **Day by day** (the bars' numbers as a table).

Each row gives its stations, its legacy ALERT and ALERT2 messages and its
share. IDs **not in the register** are a row of their own, and so is what was
decoded from an ID heard fewer than three times or with no ID (**Too few to
count, or no ID**). The database names each counted station; the grouping is
done in the browser, which holds the owners. **Save this breakdown as CSV**
writes every row of the one on screen.

A station owned jointly is counted under each of its owners, so the owner rows
can add up to more than the total; each share is of the total.

**Open a row** (▸, or a click anywhere on it; `0124`) for the stations in it,
busiest first. A line on top says how many there are, how much the busiest five
carry, how many have **gone quiet** (decoded earlier in the period but not at
all yesterday or today, UTC), what kinds of sensor they are and which base
stations heard them, with the whole row drawn a bar a day. Then a line a
station: its IDs (a register station's legacy IDs and ALERT2 address together;
under *Station by station*, each ID apart), legacy ALERT and ALERT2 decoded,
its share of the row, the days it was decoded on, **a bar a day** to its own
scale (rest the pointer on a bar for that day's numbers), and where it was
heard. **Save these stations as CSV** writes them with a column a day. Every
row but *Relay path*, *Day by day* and *Too few to count* opens. The days come
from the same rollup rows the rest of the table reads, so opening a row asks
the database for nothing more.

**Sorting.** Click a heading of the breakdown, or of the stations in an opened
row, to sort by it — words A to Z, numbers biggest first — and again for the
other way; ▲ or ▼ says which. *Too few to count* stays at the foot. Both
tables start busiest first, and the CSVs follow the order on screen.

### Not in the register — whose are they?

**Not in the register** (`0114`; also the button on that row of any other
breakdown) lists every station decoded that the register does not hold.
Nothing on the air names an owner, so it lays out what narrows it down:

- **Which frequency, and who is licensed on it** — the stations and messages on
  each frequency, beside every holder the ACMA's register has on that frequency
  (within 6 kHz) within 300 km of the base station, nearest first. The licence
  holder of a network is the agency to ask.
- **Which transmitter the base station heard them from** (ALERT2) — the last
  address in each message's relay path, which is the repeater the base station
  itself received, with how many stations come through it and its signal.
- **Station by station** — messages and messages a day, frequency, where it
  was heard from, mean SNR, the first day the daily records have it, and
  clues: an ALERT2 address that also relays others is a repeater; a legacy ID
  is shown beside the nearest IDs the register does hold, since agencies are
  given IDs in blocks.

**Save this breakdown as CSV** writes every station with all its licence
holders and paths. Adding the station to the register, with its ALERT2 address
or sensor IDs, takes it off the list.

## Channel by channel

Under the waterfall, **Channel by channel** (`0081`) takes the last day, week or
month of what the station heard and sets each frequency beside two other
sources: what Flood-Net's register puts there — the TX and RX of repeaters
within 250 km and the other frequencies stations list — and what the ACMA has
licensed within 100 km (the RRL extract in `data/acma-devices.json`). Each
frequency gets a word:

| | |
|---|---|
| **Expected** | it decoded something there, and the register has it |
| **Licensed to …, not in the register** | decoded, the ACMA licenses it (to the licensee named), the register has nothing — a gap in the register, often another agency's network |
| **Not expected, and no licence found** | decoded, and neither has it — unlicensed, a licence outside the extract, a mirror image or intermodulation; look into it |
| **Bursts, but none decode** | heard, never read |
| **Expected here, not listened to** | the register has it nearby and no stick is on it |
| **Listened to, nothing heard** | a stick is on it and nothing came |
| **Listed on a stick, outside its window** / **…which is not receiving** | set, but not decoded |

and notes under it: IDs that are the register's stations more than 400 km away
(another network using the same IDs — Test Bench hears IDs the register gives to
Victorian gauges), IDs the register does not have, ALERT2 sources none of which
are in the register, legacy ALERT on an ALERT2 link (each burst a wasted decode
attempt), a channel heard earlier that no stick listens to now. Beside them:
what was heard and decoded per protocol and on how many days, the stations
decoded most, the register's entries, the licensees, and which stick listens
now. Licences on frequencies the station neither hears nor lists are folded
away beneath. It reads the hourly rollups, so the last hour may not be in yet,
and a month comes by the day.

## Signal across what it hears

Under that, **Signal across what it hears** (`0083`) is each of the station's
receivers' own SNR, day by day. Station Health follows every transmitter's
signal against its own past, counting only bursts its own carrier says it sent
([station-health.md → Transmitter signal](station-health.md#transmitter-signal));
a receiver's antenna, cable, gain or the noise at its site moves everything it
hears at once, so each day the server works out how far all of a receiver's
transmitters sat from their usual — the median, three or more — and takes it
out before judging any of them. This panel shows that shift as the receiver's:

- **Last 7 days** — its shift against the thirty days before, and what it
  says: *steady*, or *everything it hears is weaker* (or stronger) by 3 dB or
  more, with its **noise floor** beside it to say which — weaker with the floor
  where it was is the signal (the antenna, its cable or a connector, the
  preamp or the gain); with the floor up as well, it is new noise at the site;
- **Biggest step** — the largest move between three days and the three after,
  and when, if it is past the band;
- its last 90 days as a line, the band ±3 dB, and how many transmitters the
  latest day was judged from.

A receiver and protocol a row (ALERT and ALERT2 come from two decoders). The
noise floor is the receiver's own, uncalibrated dBFS, from the reception
rollups. It is judged hourly (`refresh_transmitter_findings()`, into
`receiver_snr_day`) and asked for when a station is opened and every half hour
while it stays open (`admin_base_station_signal()`, administrators only). It
needs RPi ALERT 0.14 or later (the carrier), and three transmitters heard on
their own carriers in a day.

## Noticed with the tab closed

Every five minutes the database works out, by itself (`pg_cron`,
`meganet.refresh_base_station_findings()`, `0059`):

- **A base station not heard from** — quiet is a warning, offline is critical,
  by the states above. A station turned off on the station is not a fault, and
  a revoked token is forgotten.
- **A receiver that runs and hears nothing.** A heartbeat carries each
  receiver's count of decoded frames but not when the last one was — an SDR's
  "seconds since data" is empty — so a stick running with its antenna off passed
  every test there was. The database now remembers each count and when it last
  moved: an SDR or an ERT-A2 whose count has not moved for **6 hours** is a
  warning (a busy channel decodes something every few minutes), any other
  receiver after 12, and a day is critical. A restart resets the count, which
  counts as a move. A GPS, and a receiver set aside on the station, are not
  judged; one the station stops naming is forgotten.

Each is a row in `meganet.health_finding` that opens on the run it is first
true, is kept up to date while it stays true, and clears on the run it stops —
what #216's alerts act on. While a base station is away, nothing new is known
about its receivers: what was found about them stands, and nothing is added.
These findings are about equipment only administrators see, so only
administrators can read them.

`tools/check_health_findings.sql` proves each — opening, getting worse, held,
cleared — against Postgres.

## Told when one goes offline

A finding is something a person has to open a tab to see. On the night of
10 November 2026 a base station lost its internet link at 22:18 and stayed cut
off until its operator switched it off and on at 06:27; it was down as *offline*
the whole night, and nobody was told. Two things came of it.

**The administrators are emailed** (`0113`,
`meganet.send_base_station_mail()`, `pg_cron` every five minutes):

- **Offline** — one message when a base station has not checked in for **30
  minutes**, saying when it was last heard, whether it is on Wi-Fi or Ethernet,
  and what it does by itself to get back. Half an hour, not at once: a router
  restarting in the small hours is a few minutes of quiet, and the station's
  own first tries (below) come in that time.
- **Back** — one message when it checks in again, with how long it was away
  and, where the station says, what brought it back.
- Once per finding, however long it stays open, and **at most three "offline"
  messages a station in 24 hours**, so a link that comes and goes does not fill
  an inbox. Several stations in one run are one message.
- To Flood-Net's administrators — the people who can read base station findings
  — at the address their account mail goes to. Under the list on the Base
  Stations tab, one switch turns the messages off for all of them, and the wait
  can be 10 minutes to two hours. Nothing is sent until the mail key is set
  (`docs/accounts.md`); who else should hear, and about what, is #216.

A message names the base station by its label and nothing else: no address of
the station, none of a person. `tools/check_base_station_mail.sql` proves it,
with the sender stood in for.

**A base station gets its own link back** (RPi ALERT 0.23). When no Flood-Net
door has answered for two minutes it works out what kind of trouble it is, then
joins its Wi-Fi network again, renews the connection, restarts its networking at
fifteen minutes and, as the last resort, reboots itself at 45 — each reboot in
one outage after a longer wait, and never during a survey, with a phone on its
hotspot, or during an update. It keeps a record of every outage that survives
the reboot and sends it in its status as `recovery`. On the tab, a station's
**Uplink** says what it does *if it loses touch* — or that its software is too
old to do anything — and *Last lost touch*: when, for how long, what kind of
trouble, each thing it tried and what brought it back, as the station tells it.
**Settings › This station › When it loses touch with Flood-Net** changes it from
here: everything, everything but the reboot, or nothing.

A check-in cannot be made while the link is down, so that record always arrives
afterwards. Something that reads these records and the findings together, and
acts on them, is EPIC #288.

## Its connection over time

The Admin tab's **Base station connections** (`admin-links.js`, `0080`) is the
record the findings above do not keep: when each station stopped checking in,
when it came back, and what changed. A trigger on `base_station` compares each
check-in with the one before it:

- **A gap** — more than three idle periods and at least three minutes, the same
  line as *quiet* above — is a **dropout** when the heartbeat's uptime (`up`)
  spans it (the computer stayed up: the connection), a **restart** when the
  computer started again inside it (power, or a reboot), and a **software
  restart** when only the agent did (`agent_up`). A station that said `off` is
  not gapped.
- **A new address** — the network it calls from, kept only as its block
  (`168.140.x.x`, `2406:2d40::/32`) with a fingerprint keyed with the token's
  hash, so a new address in the same block is seen too. IPv4 and IPv6 are
  followed apart, and an IPv6 address by its /64, whose host half a computer
  changes daily.
- **A new route** — through floodwarning.net's Worker, or straight to Supabase.

Before `0080` the record comes from the readings: an arrival gap of five
minutes or more with readings heard inside it, held and sent on the station's
return, is a dropout; with none, *no readings* — nothing heard and nothing
sent, cause unknown, and not counted against uptime.

The card shows each station's uptime since it was first seen, its dropouts
and restarts, the longest gap, how long it has been connected and its network;
a row a day, midnight to midnight in the browser's time zone, with each gap
where it fell; and the gaps by hour of the day, which says so in words when
they cluster — Test Bench's three nine-minute dropouts at about 3 am on 17, 21
and 24 Oct 2026 look like its Starlink dish's overnight update. The **Connection
log** under it lists every event with when it was lost and when it came back.
`tools/check_base_station_links.sql` proves the record against Postgres and
`npm run adminlinks` the card.

## The team SSH keys

Every base station running the reference agent has the same maintenance login,
`alert`, with no password: SSH keys open it, one per person. Whoever sets a
station up can put keys on it from its SD card, and its owner can tell it to
follow a list kept somewhere else — a team's GitHub accounts, or **this list**.

- **Public keys only, but a listed key is a real login.** The list is never
  pushed: a station fetches it, with its own ingest token, only if its owner
  turned that on. A station that does take it lets anyone holding a listed key
  log in as `alert`, which has passwordless sudo: root-level control of that
  station. Only a Flood-Net administrator can add a key. The tab shows which
  stations take it.
- **They work only from a private network** (the site's LAN, a VPN; carrier-grade
  NAT such as Tailscale's 100.64.0.0/10 is left out) unless the station's owner says otherwise — so a station
  that ends up with a public address is not opened to the internet by a list
  somebody else keeps.
- **One key per person, with whose it is.** When somebody moves on, take their
  key off: stations that take the list drop it at their next fetch — within a
  minute for one checking in (the check-in answers with the list's hash, and a
  station whose copy differs fetches again), and within the hour otherwise.
  Taken-off keys stay on the record for 90 days, with who took them off.
- **Checked before it is listed.** Ed25519, ECDSA and security keys, and RSA of
  2048 bits or more; the fingerprint shown is the one `ssh-keygen -l` prints. A
  key already on the list is refused.

Making a key, if you have none: `ssh-keygen -t ed25519` (Windows 10 and later
have it too, in PowerShell). The public half is `~/.ssh/id_ed25519.pub` — that
one line is what goes in the box.

## A terminal

From RPi ALERT 0.26 an administrator can open a terminal on a base station from its
panel (*Terminal → Open a terminal…*) — **only where the station's owner allowed it,
at the station itself**: the station's dashboard, *Terminal → Who may open one*, or
`remote_terminal = yes` on its SD card. It is off as it comes, and Flood-Net cannot
turn it on (`config.set` may not touch `remote.*`). Where it is off the panel says
*Off* and how its owner turns it on.

What opens is **the station's own login prompt**: whoever opens it still needs an
account on the station and that account's password, as at its keyboard. The station
writes every session down (who asked, when, how long, and what its screen showed),
allows two at once, and ends one after 15 minutes without a key and after 4 hours in
all.

```
 the page ──WebSocket /api/term/view──▶ Flood-Net's Worker ◀──HTTPS /api/term/pi/in, /out── base station
           (the page's key)            (one Durable Object       (the station's key, long-polled:
                                        per session)              nothing listens on it)
```

1. **Open** — `POST /api/term/open {station}` with the administrator's own session.
   The Worker asks the database who this is (`whoami`) and, where Cloudflare Access
   let the request in, that it is the same person; makes a session number and two
   keys, one for the page and one for the station; and queues `terminal.open
   {sid, key, by}` with `admin_base_station_command()`, **as that administrator** —
   so the database decides, as for every request (0132 adds the verb).
2. **The station picks it up** at its next check-in and calls the Worker itself,
   over HTTPS, with its key: it waits up to 25 s for keys typed on the page, and
   posts what its screen shows. It never accepts a connection.
3. **The page** holds a WebSocket with its own key; a page that reconnects within a
   minute gets the last screenful again.
4. **It ends** when either side closes it, when the station's session ends, when
   the station has not picked it up within ten minutes, when the page has been gone
   a minute, or after four hours. The Worker keeps nothing of what passed through
   but that last screenful while the session lasts; the station's record is the
   record.

Each side's key works only for its own side: the page's cannot post a screen or
read the keys, the station's cannot type. A wrong key, an unknown session and an
ended one get 404 / 403 / 410, which the station reads as *over*.

## For whoever writes a base station's software

Any software holding an ingest token can be a base station here; nothing in the
tab is specific to one device. The station calls two functions, both with the
headers its readings use:

```
POST <project>/rest/v1/rpc/base_station_checkin
apikey: <publishable key>
X-Ingest-Token: mgn_…
Content-Profile: meganet
Content-Type: application/json

{"payload": {
  "v": 1,
  "agent":  {"app": "…", "version": "0.6.0"},
  "mode":   "manage",                      // manage | report | off
  "idle_s": 60,                            // how often it checks in unwatched, 30–900
  "beat":   {…},                           // every check-in, ≤ 2 KB
  "status": {…},                           // when it changed, ≤ 16 KB
  "results": [{"id": 17, "ok": true, "result": …}, {"id": 18, "ok": false, "error": "…"}],
  "keys_hash": "…",                        // the team-key list it holds, if it takes it
  "spectra": [{"key": "sdr-serial:00000001", "center_hz": 151935000, "rate": 1200000,
               "span_s": 60, "floor_db": -45.5, "bins": "AAIE…"}]   // since 0068, optional
}}
```

and is answered

```json
{"next_s": 60, "watch": false, "want_status": false,
 "commands": [{"id": 19, "verb": "log", "args": {"lines": 200}}],
 "keys_hash": "…", "label": "Mt Stuart base", "at": "2026-10-05T04:12:00Z"}
```

- **`next_s`** is when to check in next: the station's own `idle_s` normally,
  **5** while an administrator has it open, **2** while more requests wait than
  one check-in carries, and `null` when it said `off`. Spread a fleet out with a
  little jitter; check in again at once after doing something, to deliver the
  answer.
- **`results`** answers requests by id — at most 20 a check-in, each a `result`
  of up to 64 KB (a larger one is kept as `{"truncated": true}`) or an `error`,
  of which the first 1,000 characters are kept. A station can only answer its own
  requests, and only ones handed over or still waiting.
- **`want_status`** asks for the whole status with the next check-in.
- **`spectra`** (since `0068`) is a row per SDR stick for the waterfall: the
  strongest each bin of the stick's spectrum was since the last check-in, a
  byte a bin (16–1,024 of them, lowest frequency first) in half-dB steps over
  `floor_db`, base64; `key` is the stick's key in the status's `receivers`,
  `center_hz` and `rate` what it was tuned to, `span_s` how long the row covers.
  At most eight a check-in and one a stick in four seconds; a row that does not
  fit is left out without failing the check-in.
- **`beat`** and **`status`** are what the tab draws. The beat keeps the last
  status, so a check-in carrying only a beat costs a few hundred bytes. The
  fields the tab reads are those of the reference agent: in the beat, `up`,
  `agent_up`, `temp`, `load`, `mem_free`, `disk_free`, `uv`, `uv_boot`,
  `throttled`, `clock`, `q`, `hold`, `rxq`, `stored`, `refused`, `last_ok`, and `rx`
  — one `[key, state, decoded, seconds since data]` per receiver; in the status,
  `name`, `host`, `clock`, `location`, `meganet`, `receivers`, `update`, `access`,
  `remote` and `config`. **Never put a secret in either**: no token, no
  password hash, no private key. Fingerprints and key comments are what the
  `access` part is for.

The team keys, if its owner allows it:

```
POST <project>/rest/v1/rpc/base_station_keys        (the same headers; body {"payload": {}})
→ {"hash": "…", "keys": [{"key": "ssh-ed25519 AAAA…", "comment": "Jo Bloggs", "fingerprint": "SHA256:…"}]}
```

Fetch it hourly and whenever a check-in's `keys_hash` differs from the copy held.
Keep the last good copy through a network outage; drop the list when Flood-Net
refuses the token. Restrict the keys yourself (`from="10.0.0.0/8,…"` in
`authorized_keys`) — the list carries none, since only the station knows what
"local" means where it is.

A `404` from either function is a Flood-Net without `0049`: check in again an hour
later. A `401` (`PT401`) is a token Flood-Net does not accept: back off, and keep
sending nothing else on it.

## Security, in one place

- Nothing listens on a base station for Flood-Net, and nothing Flood-Net sends is
  run as a command: requests are one of a fixed list, checked twice. A terminal is
  the station's own login prompt, only where its owner turned it on at the
  station, and the station records every session (*A terminal*).
- The ingest token authenticates the station to Flood-Net, as for its readings;
  TLS authenticates Flood-Net to the station. Only an administrator can ask
  (`meganet.admin_require()`, first thing in every function the tab calls), and
  every request records who asked.
- Someone who got into Flood-Net as an administrator could do what administrators
  can: the requests above, of stations set to `manage`. They could not read a
  station's token or passwords, redirect its readings, set its web page's
  password, turn on its terminal, add a key to it, turn its management back on, or run a command (a terminal its owner allowed still asks for an account on the station and its password); and
  team keys work only from a private network unless the station says otherwise.
  `report` or `off`, on the station, takes even that away.
- What the tables hold is reachable only through the functions above: row level
  security on, no policy, no grant.
