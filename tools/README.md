# Flood-Net tools

Small command-line helpers that sit alongside the browser app. Unlike the app
itself, most of these need Python (the ACMA tools are stdlib-only; the agent also
needs a network connection and the `anthropic` package). `check_ingest.sql` and
`check_mqtt.sql` need nothing but `psql`.

`check_inspections.sql` is the same idea for the station-inspection schema
(#115): 71 checks over the lookup tables, the form matrix, the applicability
guard and the two write paths `db/migrations/0009_inspections.sql` adds, in a
transaction that rolls back. Ten of them compare a lookup table against the
`Dropdown` sheet of `archive/Inspection sheets for printing.xlsx` verbatim, so a
re-invented option list fails rather than merely looking odd.

`check_attachments.sql` covers the door #149 added on top of that schema: 47
checks over `meganet.attach_file()`, `update_attachment()` and `detach_file()`,
most of them about a *refusal*, since the path convention those functions enforce
is what keeps a private bucket's objects unguessable. `storage_bucket.sql` is the
odd one out in this directory — it **writes**, and does not roll back. It creates
the `inspections` bucket and its four policies, and exists because the previous
plan for that (a twelve-step click-path in an issue) was followed halfway and
nobody noticed.

`check_mqtt.sql` is the companion to `check_ingest.sql` for the MQTT bridge
(#B6): 39 checks over `meganet.station_status`, `meganet.bridge_health` and the
token-checked endpoints the bridge calls, in a transaction that rolls back. The
half of that acceptance which is about a client and a broker rather than about
Postgres is `bridge/test/integration.test.js`.

`check_ingest_points.sql` holds `0045` — the Serial Monitor's receiver cards as base
stations: 33 checks over `meganet.ingest_point_report`, its latest-report view and
`meganet.report_ingest_point()`, token-checked like the bridge's heartbeat. The one
that matters most is the constraint: nothing but a GPS fix may be stored as an exact
location. Plus refusals by name, a change as a new row and a repeat as none, editors
only (never `anon`), and a reading posted through `ingest_http()` carrying the
receiver's path. Same transaction-and-rollback shape, so it is safe against the live
database. The browser half is `npm run serialingest` in `test/`.

`check_receptions.sql` holds `0047`: 10 checks — a batch storing its good rows and
refusing bad ones by index, a retried batch stored once, GPS exact and everything else
approximate (the table refuses otherwise), no position stored as none, and a window
readable by an editor and not by anon.

`check_reading_signal.sql` holds `0050`, a reading's frequency and signal: 16 checks
— `freq_mhz`, `rssi_dbm`, `level_dbfs` and `snr_db` stored from each reading (the
frequency from the envelope too), readable by anon like the rest of a reading; a
frequency in hertz, an RSSI of +300, words, NaN or an underflowing 1e-50 stored as
null and the reading kept, never refused; a duplicate keeping the first copy's
frequency and signal while its path goes to `dup_paths`; a Raspberry Pi's batch
through `ingest_http()` with a token; and the table refusing out-of-range values
written round `ingest()`. Red on a missing round-before-cast, a dropped envelope
frequency and a strict RSSI parse.

`check_alert_copies.sql` holds `0096` (#232), one ALERT burst heard several ways as
one reading: 26 checks — two receivers' copies 0.8 s apart one reading, the second
path in `dup_paths`, the first copy's time, path and frequency kept, the call and its
`reading_raw` row saying duplicates 1; a copy stamped earlier but posted later, and
an ALERT2 concentration record's copy of a legacy one, counted on it; three copies in
one batch one reading; 7.9 s one, 8.5 s two; a copy between two readings counted on
the nearer; while the same value a minute apart, another value a second apart, an
ALERT2 self-report and a station-number reading 1 s apart all stay two; the setting
at 0 (the exact key alone), 30, a word, 600 and missing; and the transaction lock
taken only by a batch with an ALERT address. 13 of the 26 are red against `0050`'s
`ingest()`.

`check_ingest_seen.sql` holds `0052`, a station last seen when it was heard: 15 checks
through `ingest_http()` with a token — a live reading seen at its own time; one posted
three days late seen three days ago, not now, and never dragging back a station heard
since; a dead clock's time (before 1990, a day ahead, an RTC reset to 2000, none, not a
time) seen now, never in the future; a batch or a row marked `backfill` keeping even a
2000 time; the latest of several rows for one address. Run against the live database
before 0052 was applied, rolled back: 15 of 15.

`check_ingest_token_admin.sql` holds `0046`, the Admin tab's token panel: 15 checks
signed in through 0005's triggers as anon, an editor and an administrator — only the
administrator may list, mint or revoke; a minted token is shown once and kept as its
hash, with the administrator as its maker; a live label cannot be used twice; a
minted token opens the door and its receiver shows in the list; a revoke shuts the
door at once and frees the label.

`check_ingest_token_requests.sql` holds `0048`, a base station asking for its token:
38 checks, the devices played by anon holding a token in `X-Ingest-Token` and the
people made through 0005's triggers. A device asks and is told *pending*, an
eight-consonant code and half an hour; only the hash of its own token is kept; a retry
is the same request and the same code; a token of the wrong shape, a label that is not
one line or a description over 4 KB is refused by name. Only an administrator may list,
approve or deny, and the list never carries the hash. Until approval the token opens
nothing; once approved it is the device's own hash, made by the administrator, and
opens the door at once — nothing to collect — while the device is told *approved*
under the label Flood-Net knows it by, never who approved it. A live label cannot be
approved twice, but can be approved as a replacement (the old token revoked in the same
step); denied, withdrawn and expired requests cannot be approved and their tokens
cannot ask again; a request a day past expiry is swept; and the twenty-first waiting
device is told to try later (`PT429`). Confirmed red on four deliberate breaks.

`check_base_station_steady.sql` holds `0111`: 27 checks. An hour of a stick's
spectrum rows folded to one row a tuning — a bin lit in every row kept in the
lowest tenth, one lit in eleven of twenty only in the median — closed hours
only, from a watermark, once, ninety days kept; and each base station's ingest
from the reception rollups, legacy ALERT and ALERT2 apart, a station counted
after three decodes, the register's and the ones only it hears, drive surveys
left out, a month from the daily rollup. Administrators the only callers; the
folding the scheduler's alone.

`check_base_stations.sql` holds `0049`, base stations checking in, and `0068`'s
waterfall: 60 checks, the
stations played by anon holding a token in `X-Ingest-Token` and the people made
through 0005's triggers. The three tables are closed to every role a browser holds,
and anon may check in and fetch the team keys but not list, ask or add. A check-in
without a live token is refused (`PT401`); a first one is answered with a minute
to the next, its label and the keys' hash, and what it said is kept — a heartbeat
alone keeping the status before it; a version, mode or size it cannot take is
refused by name. Only an administrator lists or asks; nothing can be asked of a
station that never checked in, nothing off the list (a shell is not on it), and no
setting that reaches the token, where readings go, the web page or the station's
own remote settings. A request waits under its asker and starts the five-second
check-ins; the next check-in hands it over once, another station cannot answer it,
a failure keeps its reason; a waiting one can be cancelled and a sent one cannot;
one ten minutes old reads as expired and is never handed over; the 21st waiting is
refused (`PT429`), and the backlog goes ten at a time. A station that only reports
is handed nothing, what waited fails saying why, and asking it is refused; one
that turned this off is told no next check-in. Opening a station asks for its whole
status and five-second check-ins, which stop three minutes after. Team keys: an
editor cannot add one; Ed25519 and ECDSA are fingerprinted exactly as `ssh-keygen
-l` prints them; a weak RSA key, a non-key, a duplicate or no owner is refused; a
station fetches them with its token and nobody else can; a key taken off is no
longer served, changes the hash, stays on the record, and can be added again.
The waterfall: the spectrum table closed like the rest; a check-in's rows kept a
stick each with their bytes as sent, a stick's second within four seconds left
out; rows that do not fit — not base64, too short or long, a number that is not
one, no key, the ninth — left out without failing the check-in; two-day-old rows
swept; an editor refused and an unknown station `22023`; an hour in ten-second
slices, a slice's rows folded to each bin's strongest with their floors' mean
and spans' sum, and the receptions by frequency — bursts, decoded, ALERT2, best
signal — not another station's nor a radio with no frequency; a day in
four-minute slices, and `since` returning only what follows.

## `build_map_thumbs.py` — thumbnails and page facts for Radio Path Maps

The Radio Path Maps catalogue shows each map with a thumbnail of the sheet and
what the file says about itself. This builds both from the maps on disk:

```sh
python3 tools/build_map_thumbs.py            # write maps/thumbs/ and FILE_META
python3 tools/build_map_thumbs.py --check    # exit 1 if a thumbnail or FILE_META is stale
```

It reads the catalogue out of `maps-data.js` (through `node`), renders page 1 of
each map with poppler's `pdftoppm` (an image map is resized with Pillow), and
writes a 288 px WebP to `maps/thumbs/<region>/<name>.webp` — about 7 KB each,
300 KB for all 44. `pdfinfo` gives the pages, paper size (A-series by name),
orientation with `/Rotate` applied, the PDF's own created and modified dates,
and whether its producer was a scanner; those, the size on disk and the
thumbnail's path go into the generated `FILE_META` block in `maps-data.js`,
between its two marker comments — never edit that block by hand. A thumbnail no
map uses any more is deleted.

Run it after adding, replacing or removing a map. `--check` asks only whether a
thumbnail exists, not whether its bytes match: another machine's poppler or
libwebp renders different bytes from the same page. `npm run tabs` fails if a
catalogued map has no thumbnail or one that will not load. Needs poppler-utils,
Pillow and node.

## Map boundaries from a KMZ (#179)

`kml_to_geojson.py` turns a KML or KMZ of polygons into a web-sized GeoJSON, with
nothing but the standard library — Douglas-Peucker simplification written out,
because adding shapely to draw a polygon would be the first crack in this repo's
no-build-step rule. `build_geo_layers.py` is the Flood-Net half: the handful of
facts about *these two files* that a general converter has no business knowing —
that the basins arrive in pieces ("Border Rivers 1/2/3", "Stradbroke 1–4",
"Maroochy" twice), that `BASIN_NUMB` reads "416 QLDNSW" and is two fields, and
that one basin name is shouted in lower case.

```bash
python3 tools/build_geo_layers.py --kmz-dir ~/Downloads                    # the layers
python3 tools/build_geo_layers.py --kmz-dir ~/Downloads --write-stations   # and stations.json
python3 tools/build_geo_layers.py --kmz-dir ~/Downloads --check            # fail on drift
```

It writes `data/qld-basins.geojson` (77 basins) and `data/bom-hubs.geojson`
(8 hubs) for the map to draw, and folds each station's basin and hub back into
`stations.json`. The source KMZs are not in the repo; point `--kmz-dir` at
wherever they are. What is simplified and what is dropped is printed, never
silent: the hub file is 5,931 rings for eight hubs and all but ~660 of them are
islets under a square kilometre, which the drawn copy leaves out and the
assignment still uses.

## Access tracks from GPS tracks (0067)

`ingest/access_tracks.py` reads a Google Earth KML of GPS tracks driven to
stations — the 2021 collection, organised into folders of tracks named for a
station's number, pieces cut out of longer drives, and tracks nobody had tied
to a station — and keeps, for each, the one line that is a way in: ending at
the station, starting no more than 10 km out (0061's limit), and with the GPS's
day taken out of it. Points outside Australia go; so do stray fixes, straight
lines drawn across country where the receiver was off (any straight segment
over 800 m near a station is put to Queensland Roads and Tracks, and one that
follows no mapped road or track is a gap), runs up a side road and back, the
drive somewhere else before the last approach, the walk round the gauge, and
the second and third trip over the same road. An unmatched track is tied to a
station only when its name is the station's and it goes there.

```bash
python3 tools/ingest/access_tracks.py ~/Downloads/tracks.kml --out ~/access-tracks
# then, after 0067: psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f ~/access-tracks/load.sql
```

`--out` has to be outside the checkout: the lines are editors-only in the
database (an access track is a route across somebody's land to a locked gate),
so neither the KML nor anything made from it belongs in this public repository.
It gets `load.sql` (one insert, refusing to run twice), `features.json`,
`report.md` (every track and what became of it, and why) and `roads.json` (QRT's
answers, so a rerun asks only about what is new). Every row's note ends in the
import's tag, `[access-tracks:2021-gpx]` by default, which is how to find or
remove one import's rows. The thresholds are constants at the top of the file,
each with the reason for its value.

## The Service Level Specification (#180)

`ingest/sls.py` reads the six station schedules out of each of the Bureau's
flood-warning SLSs the network reaches — `archive/QLD_SLS_current.pdf`,
Queensland's, version 3.7 (December 2025), as the Bureau publishes it at
<https://www.bom.gov.au/qld/flood/brochures/QLD_SLS_current.pdf>, and
`archive/NSW_SLS_Current.pdf`, the one for New South Wales and the ACT, version
3.16 (December 2025), as it publishes it at
<https://www.bom.gov.au/nsw/NSW_SLS_Current.pdf> — into `data/sls-qld.json`,
`data/sls-nsw.json` and, both merged, `data/sls-locations.json`. Queensland's
version 3.1 (September 2018), which it read before, is
`archive/QLD_SLS_v3.1_2018-09.pdf`, and still reads through `--pdf` for a
comparison; which state a document is for is read off its own title.

```bash
pip install pdfplumber                     # the only dependency in this directory
python3 tools/ingest/sls.py                # rewrite the three files
python3 tools/ingest/sls.py --report       # what came out, in prose
python3 tools/ingest/sls.py --check        # fail on drift (CI does this)
python3 tools/ingest/sls.py --pdf archive/QLD_SLS_v3.1_2018-09.pdf \
  --out /tmp/sls-3.1.json --out-locations /tmp/sls-3.1-locations.json
python3 tools/check_sls_merge.py           # meganet.sls_location against the file (CI does this)
```

`check_sls_merge.py` is the other half: the merge rule is in `sls.py` for the
file the app reads and in the view `meganet.sls_location` for the database, and
it loads both documents' rows into the database the PG* variables name — in a
transaction it rolls back, so it is safe against the live one — and compares
the view with `data/sls-locations.json` location by location, a location being
one document's entry for one bureau number. Standard library and `psql`.

The two documents number the same six schedules differently (Bureau-owned is 7
in Queensland's, 6 in the NSW one; information locations are the NSW
document's 3a), so each is filed under its number **and its role**, and each
is merged on its own: the 47 stations both list are two locations, because the
documents disagree about them (GOONDIWINDI's major level is 9.2 m in one and
8.5 m in the other) and neither is the other's to overrule. The NSW document
is found by its bold schedule headings rather than Queensland's footers, adds
an AWRC number and the gauge's datum, stacks a second target (and a second
owner) inside one cell rather than on a second ruled line, lists its Bureau
sites once per data type, and prints six rows with no bureau number; how each
is read is in the tool's own header.

The tables are ruled, so the cell grid recovers exactly — but the grid is not
the same from one page to the next. 3.7's Schedule 2 comes out 17, 18 or 20
columns wide and Schedule 8 15 or 18, because a rule that stops short on one
page is a column boundary on another, so a fixed column index (how 3.1 was
read) files a Major level as a Moderate one on the first page that moves. The
columns are read off each table's own header instead: a heading with headings
under it is a group, one with nothing under it is a column, and every cell is
filed under the column it sits beneath. Each page's columns are checked
against what its schedule must have before a row on it is read.

Read this way, 3.1 comes out as the old reader had it, field for field, except
where the old reader lost something: the peak accuracy of all 219 Schedule 2
rows, nine rows printed without a leading zero, and two Noosa rows filed under
Maroochy because their heading is misprinted "40 – Noosa". What the page prints
that is not a value of its column — `TBC`, `N/A`, `3. 5` — is left out of the
field and written into the row's `source_note`, and three Schedule 2 rows that
give a station two targets keep both, in order, joined by ` / `.

## The Bureau's flood warning station lists (0031, 0032)

`ingest/river_height_stations.py` reads nine documents of the Bureau's
Queensland flood warning station lists out of `archive/river-height-stations/`
— the three station indexes (Sections 1–3: FloodWarn rainfall, daily rainfall,
river height), flood classifications as at 2026 and 2014 (4, 4 (B)), the
crossings (5), the survey details (6), the flood effects (9) and the URBS
details — into `data/river-height-stations.json`, and prints the SQL that
writes them into the database.

```bash
python3 tools/ingest/river_height_stations.py            # rewrite the JSON
python3 tools/ingest/river_height_stations.py --report   # what came out, in prose
python3 tools/ingest/river_height_stations.py --check    # fail on drift (CI does this)
python3 tools/ingest/river_height_stations.py --plan     # the stations --sql would create
python3 tools/ingest/river_height_stations.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

Sections 1–6 are fixed-width, and the column rule under each page's headings is
read as the layout rather than written down here. The trap is the wrapping: a
name too long for its column carries on underneath, on a line with no station
number — sometimes after a page break — and the station name wraps at a word
while the stream is cut mid-word, so the two join differently. The 2014
edition prints the same names unwrapped, and Section 3 prints them in a wider
column; every joined name agrees with both. Section 4 (B) and the URBS details
are tab-aligned and read by the column each figure ends on; Section 9 is an
HTML page of `<pre>` blocks, read the same way.

The SQL is additive: it creates the stations Sections 1–3 list that no station,
live or deleted, carries the number of — named, placed and given a catchment
and hub from the Bureau's own row — then attaches every list only where the
station has none of its own for that edition, and sets the AWRC number, stream
and URBS label only where they are empty. It never writes over a station's
position, name or elevation; `--report` lists where the Bureau puts a station a
kilometre or more from where Flood-Net does, and which new stations sit on top of
an existing one, for a person to decide. Safe to run again. `--sql` reads
`stations.json` to know which stations exist, so snapshot it from the database
first. `check_river_height_details.sql` and `check_bureau_station_lists.sql`
prove the two migrations it writes into.

## The AEP flood level sheets (0033)

`ingest/aep_levels.py` reads the two workbooks in `archive/aep-levels/` —
`QLD_AEP_Levels_1.xlsx` (sheet `FWIN_QLD_V9_2`) and `NSW_AEP_Levels_1.xlsx`,
supplied 26/09/2026 — into `data/aep-levels.json`, and prints the SQL that
attaches each row to the station it describes. Each row is a flood warning
station's ground height and its modelled water level in the 1%, 0.5%, 0.2% and
0.066% AEP floods (m AHD), with the sheet's three scores.

```bash
python3 tools/ingest/aep_levels.py            # rewrite the JSON
python3 tools/ingest/aep_levels.py --report   # what came out, in prose
python3 tools/ingest/aep_levels.py --check    # fail on drift (CI does this)
python3 tools/ingest/aep_levels.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

Standard library only (`ingest/xlsx.py` reads the workbooks). The header row is
checked word for word; a level that falls as the flood gets rarer, a level below
its ground, a confidence score that is not quality × difference, or one number
twice with different rows each raise. A cell's double is kept at the precision
the sheet displays (17.510000000000002 is 17.51).

It also works out the **water surface slope** that the flood velocity needs
(`flood-velocity.js`): the fall of the modelled flood between this station and
its nearest neighbours up- and downstream on the same stream in the same basin,
2–60 km away along the stream (AMTD where both gauges have one, else the
straight line × 1.3), structures excluded. 318 rows get one. The rest take a
default — the median of those slopes among stations at a similar ground height
— written into the JSON's `meta.default_slopes`, and `npm run floodlevels`
holds `flood-velocity.js`'s copy to it.

The SQL attaches by `bureau_key()`, or by position (within ~60 m) for the eleven
QLD rows with no station number, only to live stations and only where the
station has no row from that sheet yet — so it is safe to run again.
`check_aep_levels_and_frequencies.sql` is the database's half.

## HDB's peak flood heights (0037)

`ingest/flood_peaks.py` reads `archive/flood-peaks/all-flood-peaks-2026-09-28.txt`
— HDB's *Peak Flood Heights (Chronological Listing)* for 54 Queensland basins,
run on 28/09/2026 — into `data/flood-peaks.json`: every gauge it lists (1,536,
Flood-Net station or not) and every peak under each (61,039), as printed. It
interprets nothing: which zero a height stands on, and so the level it
reached, is the database's (`meganet.station_flood_peaks()`), because that is
in the gauge survey and the survey can change without this file changing.

```bash
python3 tools/ingest/flood_peaks.py            # rewrite the JSON
python3 tools/ingest/flood_peaks.py --report   # what came out, in prose
python3 tools/ingest/flood_peaks.py --check    # fail on drift (CI does this)
python3 tools/ingest/flood_peaks.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

Standard library only. The report is tab-aligned only nearly — a row with no
site leaves an empty column, seven rows at Waller Rd put the source two tabs
over — so a row is read by its tokens in order: a date (dd/mm/yyyy, mm/yyyy or
yyyy), a time if there is one, the height, a site letter if there is one, then
a source and a type from HDB's two vocabularies. Every line is one of a dozen
known shapes and anything else raises; so do a bureau number listed twice, a
date or time that is not one, and basins dated different days. A row printed
twice, every column the same, is kept once and counted; nothing else is merged.
`NO PEAK HEIGHT DATA EXISTS FOR STATION` stands in for a gauge with no peaks
and does not name it (one is the first line of the Logan-Albert listing, above
any station), so those are counted per basin, and HDB's two `Skipping station`
lines are kept by number. Peaks are written as lists, `[date, time_utc,
height_m, site, source, type]`, one to a line, which the meta names.

`--sql` prints one call to `meganet.load_flood_peaks_doc()` carrying the whole
document, which makes the tables match it (CI loads it that way). The live
database fetches the file from `main` itself: `select
meganet.load_flood_peaks_from_url();`. Then refresh `stations.json`
(`snapshot_stations_json.py`), whose stations now carry `flood_peaks`.
`check_flood_peaks.sql` is the database's half.

## HDB's benchmark details (0101, 0110)

`ingest/benchmarks.py` reads the Bureau's report *Queensland Flood Warning
River Height Stations — Benchmark Details* (printed from HDB on 15/10/2026, 40
pages) into one JSON document: 777 benchmarks at 519 stations, each with its
level, datum (AHD, ASSUM, STATE or UNKNOWN), description and comments, under
the station's bureau number, name and basin.

**The report is not in this repository.** What a benchmark is and where — a
bolt in a tree beside a house — is editors' in the database (`0101`), so the
report and the JSON live in the private repository
`cdomotor-g/flood-net-private` (`benchmarks/`); `ingest/private.py` finds it
beside this checkout, or wherever `FLOODNET_PRIVATE` points. `--source` reads a
copy anywhere else.

```sh
python3 tools/ingest/benchmarks.py            # rewrite the JSON (private repo)
python3 tools/ingest/benchmarks.py --report   # what came out, in prose
python3 tools/ingest/benchmarks.py --check    # fail if the JSON would change
python3 tools/ingest/benchmarks.py --source /path/to/report.txt --report
python3 tools/ingest/benchmarks.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

How it reads the fixed-width page:

- **By column position**, taken from each page's rule of dashes; every page's
  rule must be the first page's. Text in the gap between two columns raises.
- **A basin is carried down** the rows under it; the page head repeats on every
  page and is skipped.
- **A line with no station number carries on the row above** — the station
  name, description and comment wrap, sometimes over a page break — and is
  joined to it with one space. Anything in the number, level or datum column of
  such a line raises.
- **Station numbers keep their leading zeros**; the database matches them to a
  station through `meganet.bureau_key()`.
- **Levels are kept as printed** (104.20 stays 104.20, a negative stays
  negative).
- **A station's rows are together**, under one name and basin; anything else
  raises, as does a datum that is not one of the four, a page out of order, or
  pages dated on different days.
- **A private person's name is left out** (`REDACT`): a name in brackets after
  "contractor" goes, the rest of the comment stays, and `meta.redacted` counts
  which station and column — never the words. Flood-Net keeps no private
  person's name with a site.

`--sql` prints one call to `meganet.load_benchmarks_doc()`, which makes
`meganet.bureau_benchmark` match the document. It does not touch the benchmarks
editors enter in the app (`meganet.station_benchmark_entry`, `0110`).

`cd test && npm run benchmarksingest` runs the reader over two invented pages
in the report's layout — the wraps, the page break, the leading zero, the
negative level, the stray byte, the name left out, and each thing it refuses —
because the real report cannot be here for CI to read.

## The 2024 FldWarn KMZ and the repeater document

`ingest/fldwarn_kmz_2024.py --extract` reads the Bureau's 2024 *FldWarn Stations
and paths* KMZ into `data/fldwarn-2024/kmz.json`. `--sql` writes what was decided
in `review.json` beside it: positions, radio, the stations Flood-Net lacked, and
station types. `ingest/repeater_document.py --sql` puts each row of
`data/ALL_REPEATERS.csv` on its home station, from `data/repeater-document.json`.
Both are standard library only, and every statement they write is guarded, so a
second run changes nothing. `data/fldwarn-2024/README.md` explains the
decisions.

```bash
python3 tools/ingest/fldwarn_kmz_2024.py --extract ~/Downloads/FldWarn*.kmz
python3 tools/ingest/fldwarn_kmz_2024.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
python3 tools/ingest/repeater_document.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

## Station names Radio Mobile cut at 20 characters

`ingest/truncated_names.py --find` lists the stations in `stations.json` whose
name is another list's longer name cut at 20 characters (and maybe then
shortened, Road to Rd), or has an open bracket, and that
`data/station-names/review.json` has not decided yet. Run it after an import.
`--sql` writes the review's renames, each guarded on the name it found, so a
second run changes nothing. Standard library only;
`data/station-names/README.md` explains the decisions.

```bash
python3 tools/ingest/truncated_names.py --find
python3 tools/ingest/truncated_names.py --sql \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

## `ingest/` — the historical inspection workbook (#122)

`ingest/xlsx.py` is a read-only .xlsx reader with nothing but the standard
library, and `ingest/survey.py` is #123's survey of
`QLD All Site Inspections.xlsx` (private: `flood-net-private/inspections/`, see `ingest/private.py`) — 59 worksheets, 1,420 stacked station
blocks and 20,407 dated inspection rows going back to 1980.

```bash
python3 tools/ingest/survey.py           # rewrite the four artefacts
python3 tools/ingest/survey.py --check   # re-run and fail on any drift (CI does this)
```

It writes `inspection_sheet_manifest.json` (one row per worksheet, with a
disposition and the counts #124 reconciles against), `inspection_field_map.json`
(every header label in the workbook mapped onto a canonical field, or listed
unmapped with a reason), `inspection_layouts.json` (all 226 distinct column
layouts, each column carrying its field) and `inspection_survey_counts.json`.
The prose half — block detection, header resolution, value coercion, dates,
provenance, and the three questions still open for @cdomotor-g — is
[`docs/inspection-workbook-parse-spec.md`](../docs/inspection-workbook-parse-spec.md).

`ingest/extract.py` is #124's extractor and `ingest/crosswalk.py` is #125's
station attribution; both write to `inspections/data/` in the private repository and neither opens a
database connection either. **`ingest/load.py` is where all of it reaches
Postgres** (#126):

```bash
python3 tools/ingest/load.py \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

It emits plain SQL on stdout, the same trade `import_stations_json.py` makes: the
output can be read before it is run. 14,982 visits, 1,093 station blocks, 151,532
measured cells and 153 rejects, in about seven seconds — the bulk goes in through
`COPY` into temporary tables and the permanent tables are upserted from those, so
the logic stays at the top and the bottom of the file and the middle is data.

Re-running it is a no-op. Each visit's primary key is a `uuid5` of its workbook
address, so the same cell yields the same id on every run, and the load is a sync
rather than an append: anything the extractor no longer emits is removed, and
nothing with `origin = 'form'` is ever touched. Requires
`db/migrations/0014_inspection_history.sql`, which the generated SQL asserts
before it writes anything.

Neither survey file writes to a database; #124 is the extractor. `xlsx.py` is the piece
worth reusing: it reads merged ranges, `#VALUE!` as an error rather than as a
blank, the real used range (`Johnstone!` declares 16,382 columns and uses 29),
and the text of a threaded comment rather than the "your version of Excel"
stand-in Excel writes beside it.

## `acma_prefilter.py` + `acma_fetch.py` — the ACMA RF interference pipeline

See the "ACMA RF Interference Layer" section of the repo README for the full
picture. In short:

```bash
# 1. reduce the ~68 MB ACMA RRL daily extract to the Flood-Net-relevant subset
python3 tools/acma_prefilter.py --zip spectra_rrl.zip --stations stations.json --out data/acma-raw

# 2. classify + score interference candidates, emit the JSON the map reads
python3 tools/acma_fetch.py --suggest-licences
```

Both are idempotent, stream the big CSVs rather than loading them, and
document every flag under `--help`. `acma_fetch.py --dry-run` prints the
per-mechanism candidate counts without writing anything — it doubles as the
sanity check that frequency units parsed correctly.

## `acma_station_licences.py` — the licences the stations' own transmitters run under

Off the same ACMA extract, the opposite cut to the interference pipeline: not
who else transmits near the receivers, but which licences the network's own
transmitters run under. It keeps the fixed-service licences (point to
multipoint, point to point) of the Bureau of Meteorology, of anybody else with
a licence on a channel the stations use, and of councils with a
point-to-multipoint licence in 148–174 MHz — with both ends of every link and
each licence's special conditions — as `data/acma-station-licences.json` for
the Stations map's **📜 ACMA licences** tool and the station card
(`map-acma.js`). The weekly ACMA refresh runs it; `docs/acma-licences.md` has
the rules it is read by.

```bash
python3 tools/acma_station_licences.py --zip spectra_rrl.zip
```

Standard library only. About 20 seconds over the zip. It writes nothing if it
keeps no licences, so a change in the register's layout cannot empty the file.
Each device row ends with its frequency assignment number (`EFL_FREQ_IDENT`,
"Freq. assign. ID" on the licence document): the number a transmitter's label
must show at a shared site.

## `acma_docs.py` — the words of the licensing documents, page by page

The PDFs kept in `docs/acma/` — RALI FX16, RALI FX19, the Fixed Licence
determination as made and as in force, and its explanatory statement — turned
into `docs/acma/text/<id>.json`, one string a page with the running header and
footer taken off. It is what the app's document reader shows when a 📖 link is
pressed in the Knowledge base's **🪪 Radio Licensing** tab or the ACMA licences
guide (`licence-docs.js`), and what `npm run licensing` holds every quotation
in the app to. `docs/acma/README.md` says where each document came from and
how to replace one.

```bash
python3 tools/acma_docs.py            # rebuild every text file
python3 tools/acma_docs.py --check    # exit 1 if one is stale
```

Needs poppler's `pdftotext` and `pdfinfo` (`poppler-utils`); standard library
otherwise. `docs/acma/text/law.json` — the short extracts of the Act — is
written by hand and left alone.

## `mobile_sectors.py` — every mobile base station sector, for the coverage estimate

Off the same ACMA extract, a different cut: every Telstra, Optus and TPG
(Vodafone) transmitter in the 4G and 5G bands below 6 GHz, one row per sector,
tiled into 1° cells under `data/mobile/` for the **Mobile coverage — estimated**
section on the station and What is here cards (`site-mobile.js`). The weekly
ACMA refresh runs it; `docs/mobile-coverage.md` has what it keeps, what it drops
and the keying errors it repairs.

```bash
python3 tools/mobile_sectors.py --zip spectra_rrl.zip \
    --mocn data/mobile/accc-mocn-sites.csv --out data/mobile
```

`--mocn` is the ACCC's list of Optus regional sites shared with TPG. Without it,
TPG has no regional coverage at all, because those transmitters are on Optus's
licences. Standard library only. It takes about 20 seconds over the zip.

## `coverage_tiles.py` — the carriers' own 4G coverage maps, as map tiles

The ACCC publishes each carrier's predicted 4G coverage once a year, as at 31
January: outdoor, and with an external antenna. That is 0.1–1.4 GB of KML a map.
This rasterises all eight maps (Telstra, Optus, TPG, and the Optus–TPG shared
network) into one tile set under `data/coverage/`: zoom 9 plus overviews, with
every pixel holding all three carriers' levels. The Stations map's **Mobile
coverage** layer (`map-mobile-coverage.js`) draws it, and the station and What
is here cards read a point off it. Needs Pillow and numpy. Takes ~15 minutes.

```bash
# from data.gov.au — what .github/workflows/coverage-tiles.yml runs, by hand, yearly
python3 tools/coverage_tiles.py --fetch 2026 --out data/coverage \
    --mocn-sites data/mobile/accc-mocn-sites.csv
```

Or give the eight files with `--year`, `--telstra`, `--optus`, `--tpg` and
`--mocn` (each OUTDOOR EXT_ANT, `.kml` or the ACCC's `.zip`).
`docs/mobile-coverage.md` has the encoding.

## `council_cameras.py` — the councils' and QLDTraffic's flood and road cameras

Most Queensland councils' disaster dashboards are one product, QIT Plus's
Guardian IMS, and every one answers `GET /dashboard/getCameras` with the
GeoJSON behind its own Flood Cameras page. This reads QIT Plus's public list of
those dashboards (an ArcGIS layer, which carries each council's boundary too),
then each dashboard's camera list, and TMR's own flood cameras from QLDTraffic
(`floodcameras.geojson`, CC BY 4.0), into `data/council-cameras.json` — the file
the Stations map's **Flood & road cameras** layer draws
(`map-cameras.js`) and the Worker's `/api/cameras/*` looks a camera up in
(`worker/cameras.js`). Where each camera is, its name, flood or road, its
picture addresses and the council's note; never a picture. Standard library
only; ~70 requests one at a time, a minute or two.

```bash
python3 tools/council_cameras.py                 # what .github/workflows/council-cameras.yml runs, weekly
python3 tools/council_cameras.py --dry-run       # fetch and report, write nothing
python3 tools/council_cameras.py --save-raw DIR  # keep every answer, then --from-raw DIR rebuilds offline
```

A council that does not answer keeps last week's cameras; a run that has lost
more than 30% of the cameras writes nothing (`--force` writes it), and a week
with no change writes nothing either. `docs/council-cameras.md` has the rest.

## `import_arro_sensors.py` — fold ARRO sensor exports into `stations.json`

ARRO's **Sensors — List by System** report exports one workbook per state with
every sensor it knows about. This script merges those workbooks into
`stations.json`: it repairs station names (the `Site` column is authoritative —
an early import truncated names at 20 characters), fills in missing station
numbers, adds sensors to stations that already exist, and appends the sites that
were missing entirely with their sensors and coordinates.

```bash
pip install xlrd        # the exports are BIFF .xls, not .xlsx

# see what would change without touching stations.json
python3 tools/import_arro_sensors.py --dry-run --report import.md Sensors_*_List_by_System.xls

# apply it
python3 tools/import_arro_sensors.py --report import.md Sensors_*_List_by_System.xls
```

Sites are matched on `station_number` first, then — only for stations that have
no number — on an exact name, then on a name that is a clean 20-character
truncation of exactly one unclaimed site. Everything else is imported as a new
station, so a near-miss never silently overwrites an existing record. The
`--report` file lists every rename, every added sensor, every new station, the
near-matches left for a human to judge, and the names still truncated because
nothing in the inputs can expand them.

`device_id` and `site.db_id` are ARRO-internal ids that the workbooks omit;
they are looked up in `archive/z_Sensors_with_Database_IDs_by_View_NATIONAL.csv`
(override with `--national`). Re-running over the same workbooks is a no-op.

## `import_stations_json.py` + `check_stations_doc.py` — the station list, into Postgres and back out

> **If you just want the data loaded and you have a browser, you do not need
> this.** `select meganet.load_stations_from_url();` in the Supabase SQL editor
> makes the database fetch `stations.json` and load it itself — see `db/README.md`.
> This script is for a database that cannot reach GitHub, or for when you want to
> read the SQL before it runs.

`import_stations_json.py` emits SQL that syncs the `meganet` schema to
`stations.json`. Nothing in it talks to a database, which is deliberate: the
output can be piped into `psql`, attached to a ticket, or simply read before it
is run. (It is ~2.7 MB — too big to paste into a browser SQL editor, which is
what the one-liner above exists for.)

```bash
python3 tools/import_stations_json.py \
  | psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 --single-transaction
```

It is a *sync*, not an append — every row in the file is upserted and every row
not in the file is deleted — and it is idempotent down to `updated_at`: a second
run over the same file changes nothing and restamps nothing, so "when did this
station last change" keeps meaning something. It refuses to emit anything for a
file that does not hang together (a station pointing at a radio network or
catchment that is not defined), and warns about ranges that are inverted and
therefore match no address.

`check_stations_doc.py` is the other half, and the more important one: it proves
the document the database hands back is `stations.json`.

```bash
psql "$MEGANET_DB_URL" -tAc 'select doc from meganet.stations_json' > /tmp/doc.json
python3 tools/check_stations_doc.py /tmp/doc.json      # exit 0 = identical
```

It compares every key, array element and value, treating a key that is *absent*
as different from one that is present and null — because `app.js` tests both
`'lga' in s` and `s.site.db_id`, and those behave differently. Numbers are
compared as decimals, so float drift is caught rather than rounded away. It takes
the API's response as happily as psql's output, so it checks the deployed
endpoint too.

Both are standard library only.

## `snapshot_stations_json.py` — the station list, back out to the file

The other direction from `import_stations_json.py`, and the one that matters now
that the editor writes to the database: `stations.json` in this repo is a copy,
and a copy nobody refreshes becomes a lie. This fetches the current document and
writes the file.

```bash
python3 tools/snapshot_stations_json.py            # fetch, write stations.json
python3 tools/snapshot_stations_json.py --check    # exit 1 if it would change
python3 tools/snapshot_stations_json.py --from -   # from a document on stdin
```

Two things it does that `curl … > stations.json` would not, and they are the
reason it exists. **Key order**: jsonb sorts an object's keys by length and then
by bytes, so a raw dump reorders every key in a 160,000-line file and buries the
change that actually happened; this writes the file's own order, so a line that
moved is a line that changed. **Numbers**: parsed as `Decimal` and written back as
the literal that arrived, so `151.5` does not come back as `151.49999999999997`.

Reads with the published anon key — the same request the browser makes, no secret
involved. `.github/workflows/stations-snapshot.yml` runs it weekly and opens a
pull request; the Export tab has the same snapshot as a button.

Standard library only.

## `check_ingest.sql` — prove the telemetry contract

Not Python: a psql script, so it runs anywhere the database does and needs
nothing installed.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_ingest.sql
```

48 checks, one per line of #75's acceptance — deduplication counted rather than
discarded, a batch with bad rows storing the good ones and reporting each bad one
with a reason, unresolved addresses stored and backfilled later, satellite and
cellular stations addressed by station number instead of an ALERT address,
rollups reconciled against the readings they came from, and the readings ageing
out while the rollups survive.

It prints a row per check and exits non-zero if any failed, so it works from a
workflow as well as by hand. The whole thing runs in a transaction and rolls back:
nothing it writes survives, including the rollups and the retention watermark it
moves, so it is safe against the live database. It has to be run as a role
`meganet.is_editor()` says yes to — a direct psql connection, or the service key.

Run it after applying `db/migrations/0006_telemetry.sql`, and again after touching
anything in it.

## `check_inspections.sql` — prove the inspection schema

Also a psql script, same shape and same guarantees.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_inspections.sql
```

86 checks, one per line of #115's acceptance. Three groups are worth knowing
about. Ten compare a lookup table's labels, in order, against the `Dropdown`
sheet's columns A–L — the acceptance asks for the transcribed values rather than
a re-invented set, and this is what makes that a test instead of an intention.
Eleven check the section matrix against what the six inspection sheets actually
print, including the four places the sheets disagree with a prose summary of the
same workbook. The rest exercise the applicability guard in both directions, the
two rules the sheets print in words and the schema computes, a whole-visit round
trip through `meganet.save_inspection()`, the `PT409` refusals, and the grants —
checking both that the vocabularies *are* reachable by `anon` and that no record
table is.

Run it after applying `db/migrations/0009_inspections.sql`, and again after
touching anything in it.

## `check_inspection_history.sql` — prove the historical archive

Also a psql script, same shape and same guarantees.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_inspection_history.sql
```

78 checks, one per line of #126's acceptance and #122's. They come in two kinds
and the difference is the useful part. The **shape** checks build their own data
and pass against an empty database, so they can be run the moment `0014` is
applied: a `>30` goes in and comes back out as `>30` rather than as 30 or null;
a bound cannot acquire a point estimate, because a check constraint refuses one;
a year-only row says it is a year-only row; an imported ALERT visit may carry a
decoder test and a typed one may not; a parked visit keeps its name and number
and `backfill_inspection_station()` attributes it later without a reload. The
**load** checks need `tools/ingest/load.py` to have been run and say plainly that
they were skipped rather than passing vacuously — 14,982 loaded and 153 rejected
reconciling against #124's own counts, and every projected battery voltage
compared against the measurement it was read from, which is the check that would
catch the section tables and the measurements drifting apart.

Run it after applying `db/migrations/0014_inspection_history.sql`. Run
`check_inspections.sql` beside it: `0014` widens `0009`'s section matrix and
restates its three guards, and those 86 checks are what prove it did not break
them.

## `check_attachments.sql` — prove the attachment door

Also a psql script, same shape and same guarantees.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_attachments.sql
```

47 checks over `db/migrations/0010_attachments.sql`. The largest group is about
refusal, and that is the point: `meganet.attach_file()` is the only way a browser
can write `meganet.attachment`, and most of what it does is say no. It refuses an
object filed under another record's prefix, a camera's own filename as the object
name, an extension the content type does not arrive under, a type that is not in
`meganet.attachment_type`, a file over that type's limit, a role that is not real,
both owners at once, neither owner, a bucket that is not `inspections`, a record
that does not exist and a record that has been soft-deleted.

Two of the checks are worth singling out. One asserts that `authenticated` still
holds `select` on `meganet.attachment` and **none** of the write verbs — the
whole reason 0010 is three functions rather than one `grant`, and a property that
would otherwise decay silently. The other asserts that a caption can be *cleared*
as well as changed, which is why `update_attachment()` takes a patch: a null
argument cannot express the difference between "set this to nothing" and "leave
this alone".

What it deliberately does not check is whether the bucket exists — a database
connection cannot see Storage's own state. That is `storage_bucket.sql`'s verdict
block, below, and it is exactly the half that went missing last time.

Run it after applying `db/migrations/0010_attachments.sql`, and again after
touching anything in it.

## `check_river_height_details.sql` — prove the river height station details

30 checks over `0031`, in a transaction that rolls back: the five tables and
their RLS and grants, the crossing-type and datum vocabularies against the
Bureau's legend, `save_station()` writing the three lists — including leaving a
list the document does not mention alone, and clearing one it sends empty — its
refusals of an unknown code and of a signed-in non-editor, and the loader's
sync and its `document_managed` guard. CI runs it after the stations load.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_river_height_details.sql
```

## `check_bureau_station_lists.sql` — prove the Bureau's index listings and flood effects

20 checks over `0032`, in the same shape: the three tables, their RLS and
grants, the three indexes against the Bureau's section numbers, the station's
three new fields, `save_station()` writing the two lists — blank rows dropped,
a list the document does not mention left alone, one it sends empty cleared —
its refusals of an index nobody prints and of a listing with no index, and the
loader's sync. CI runs it after the stations load.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_bureau_station_lists.sql
```

## `check_aep_levels_and_frequencies.sql` — prove the AEP levels and the frequencies

23 checks over `0033`, in a transaction that rolls back: both tables with RLS
and grants, `save_station()` writing both lists — keeping the digits a figure
was written with, leaving a list the document does not mention alone, clearing
one it sends empty — its refusals of a setting that is neither channel nor
floodplain, a score out of range, an implausible Manning n, a negative slope
and a frequency of zero, and the loader's sync. CI runs it after the stations
load.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_aep_levels_and_frequencies.sql
```

## `check_flood_peaks.sql` — prove HDB's flood peaks

32 checks over `0037`, in a transaction that rolls back: the four tables with
RLS, no write policy and grants (only the service role loads, fetches or
rebuilds), and the eleven triggers; with the extract loaded, its counts, the
kept five against the rule, and three real gauges — Beenleigh's 1887 mark,
Ipswich across its 1975 re-zeroing, Little Nerang Dam's peak written in m AHD
— and a 23:47 UTC peak that is the next day in Queensland; then, on a gauge of
its own, the loader's refusals, a zero for each day and the oldest for a peak
older than the survey, one to a season, and the five following a re-survey, an
editor's save, a renumbering, a deletion and an extract that drops the gauge.
Without the extract it says `skip` for that part. CI loads the extract and runs
it.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_flood_peaks.sql
```

## `check_photo_review.sql` — prove the upload log, the administrator and the equipment register

113 checks over `0036`, in a transaction that rolls back: the five tables with
RLS and their grants, `gdrive` as a way in, and who is an administrator —
signed in as an editor made one, one taken off the editors list, a stranger,
anonymous and the secret key. The upload log's rules, all or nothing (500 rows
a call, a photo only for a file that got in, the clock and the uploader the
server's except for the syncs) and its pruning; proposing, with each collision
refused and named — the same unit waiting, already on the register, or turned
down before from the same photo — and who may propose as an agent; and
deciding: an editor refused, approving with and without corrections, rejecting,
a replaced unit retired and pointing at its replacement, a second of a kind
added alongside, the ambiguous case refused, a unit whose serial was never known
getting it, superseding, and the register's one-live-serial rule underneath the
functions. It signs up three people through the real signup triggers (0005),
and needs the stations loaded no more than check_field_photos.sql does.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_photo_review.sql
```

## `check_proposed_stations.sql` — prove the proposed stations and who may add one

40 checks over `0039`, in a transaction that rolls back: the four station types
and their RLS, no station already in the register proposed and no station
document gaining a key; then, signed in as an editor, an administrator, a
stranger, anonymously and as the secret key, what a proposal has to say (its
type, its year and its place, each missing one refused in words, and a year
dated back and forward) and who may do what — an editor proposing and editing a
proposal but refused a station outright or its establishment, with the detail
`administrator` that tells that refusal from the editors-list one; an
administrator adding outright, establishing (the flag gone, the type and year
kept) and taking back; a stale tab told it is stale first; the two checks on
`meganet.station` holding round `save_station()` — and the whole register back
through `load_stations_doc()` with a proposal in it, rewriting nothing else. It
signs up two people through the real signup triggers (0005) and wants the
stations loaded, as CI has them.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_proposed_stations.sql
```

## `check_tower_height.sql` — prove a tower's recorded platform height

18 checks over `0040`, in a transaction that rolls back: the column, no station
already in the register carrying a height and no document gaining a key; then
an editor recording 4.5 and 3.0 (as a number or as a form's text) and refused
4.0, words and `true`; a stranger and anonymous refused; the column's own check
refusing 4.0 from any other way in; the document saying `tower_height` as a
number, a save of the document as loaded keeping it and a save without it
clearing it; and the whole register back through `load_stations_doc()` with one
height in it, rewriting nothing else. It signs up one editor through the real
signup triggers (0005) and wants the stations loaded, as CI has them.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_tower_height.sql
```

## `check_station_facing.sql` — prove the way a station faces

20 checks over `0044`, in a transaction that rolls back: the column and a
station with none recorded carrying no key; then an editor recording 135, 0,
359.5 and a form's "90", and refused 361, −10, words and `true`; a stranger and
anonymous refused; the column's own check refusing 360 from any other way in;
360 saved as 0, the document saying `facing_deg` as a number, a save of the
document as loaded keeping it and a save without it clearing it; and the whole
register back through `load_stations_doc()` with one bearing in it, rewriting
nothing else. It signs up one editor through the real signup triggers (0005)
and wants the stations loaded, as CI has them.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_station_facing.sql
```

## `check_station_history.sql` — prove the station history and the way back

50 checks over `0056`, in a transaction that rolls back: the change log, its RLS
and its one policy, the three statement-level triggers that write it and the
grants; an editor's save that changes nothing writing nothing and one that
changes two fields writing one `edited` row holding those two, pinned on the
editor at the instant the station was stamped; a number with more digits, the
station's place in the document and its stamp alone writing nothing; a
hand-run `UPDATE` pinned on the connection and a stamped one on its stamp; a
delete and `restore_station()` — refused to anon, a stranger, a missing or
stale stamp, and the station back with its sensors and one `restored` row —
and four restores refused where a save would be (a station number and an ALERT2
address another station now holds, named; a withdrawn network, 0053's guard; a
gauge it borrows floods from, still deleted, `save_station()`'s own sentence);
a field put back through `save_station()` as the History panel does, and
`proposed` put back refused an editor; the whole register through
`load_stations_doc()` — one row for a renamed station and none for the
thousands it only re-placed, nothing the second time, a station dropped for
real kept in the log; and who may read it and write it (editors; nobody). It
signs up one editor through the real signup triggers (0005) and wants the
stations loaded, as CI has them.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_station_history.sql
```

## `check_flood_peaks_from.sql` — prove a station taking another's flood history

23 checks over `0041`, in a transaction that rolls back: with the stations and
the HDB extract loaded, a station beside Gatton with no gauge of its own names
Gatton and gets its five floods, the same dates and levels, the document saying
whose (`flood_peaks_from`, `flood_peaks_gauge`); placed through Gatton's zero
rather than one of its own, and following Gatton's when it moves; gone while
Gatton is deleted and back when it is restored; kept through a save of the
document as loaded and dropped by a save without the key. Refused: naming
itself, a station that is not there, a number, a stranger, anon. A station
with a gauge of its own keeps its own floods whatever it names; and the whole
register back through `load_stations_doc()` with one link in it, rewriting
nothing else.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_flood_peaks_from.sql
```

## `check_stations_doc_cache.sql` — prove the station document is kept, and kept current

34 checks over `0069`, in a transaction that rolls back: the kept copy is the
document to the byte and `stations_doc()` serves it rather than building one;
every table the document reads (seventeen, found in `pg_depend`) is watched,
and a statement on each — or a truncate — notes the transaction, while a read
notes nothing; a station renamed shows in `stations_doc()` inside its own
transaction while the copy waits, and is built in at commit (run here with `SET
CONSTRAINTS ALL IMMEDIATE`, which fires the same trigger); changes built one
after another, a change rolled back to a savepoint leaving nothing behind;
`anon` reads the copy and writes neither table; and `stations_doc_watch()`
putting back a dropped trigger and taking one off a table the document does not
read. CI runs it after the stations and the flood peaks are loaded, which are
committed changes, so the first checks are also the proof that a commit builds
the copy.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/check_stations_doc_cache.sql
```

## `storage_bucket.sql` — create the `inspections` bucket and its policies

The one script here that writes, and the one that does not roll back. Idempotent
and safe to re-run: the bucket is an upsert and each policy is dropped before it
is created.

```bash
psql "$MEGANET_DB_URL" -v ON_ERROR_STOP=1 -f tools/storage_bucket.sql
```

It creates a **private** bucket called `inspections` and four policies on
`storage.objects` granting read, insert, update and delete to exactly the people
`meganet.is_editor()` already allows — the same list as the station editor and the
same list as every inspection table, so there is one list to take somebody off
rather than three. It finishes by asserting all three things it could have got
wrong: the bucket exists, `public` is false, and there are four policies. It
raises rather than printing a row, so a scripted run fails loudly.

**Why it is here and not in `db/migrations/`.** `storage.buckets` and
`storage.objects` are Supabase's, not ours, and `db/README.md` records exactly one
deliberate exception to "everything Flood-Net owns lives in `meganet`". This is not
a second one.

**Why it is a file and not a dashboard click-path.** Because the click-path was
tried. #145 asked for the bucket and the policies in twelve steps; its other half
(applying `0009`) was done, this half was not, the issue was closed as if both
had been, and #149 found the bucket missing underneath a feature that indexes
objects into it. A file can be re-run when you are unsure, diffed when it
changes, and checked at the foot.

Run it once per project, after `db/migrations/0010_attachments.sql`.

## `meganet_agent.py` — ask questions about the network with the Claude API

An agentic Claude API loop that answers natural-language questions about the
station network. Claude runs Python in an Anthropic-hosted **code-execution
sandbox** and, from inside that sandbox, calls a `query_stations` tool that
reads the local `stations.json`. Because the dataset is large (3,000+ stations),
this keeps the raw records out of the model's context — Claude filters and
aggregates in code and only the answer comes back.

**The live alternative.** This tool answers from a local `stations.json`. To
point any agent at the *live* database instead — the same register plus Service
Level Specification entries, flood levels with their datums, health, ingested
readings and inspection numbers — use Flood-Net's read-only API: REST at
`https://floodwarning.net/api/v1` (OpenAPI at
`https://floodwarning.net/api/v1/openapi.json`) or the MCP server at
`https://floodwarning.net/api/mcp`, whose `get_station_dossier` tool returns
everything about one station in one call. No key; rate limited. Setup for each
agent is in [`docs/agent-api.md`](../docs/agent-api.md).

`alert_id` queries match a station's `alert_ids` and its sensors' addresses.
`alert_ids.water_level` is a list rather than a number for a few stations (two
water-level addresses on one site); those are flattened first — they used to
raise `TypeError: unhashable type: 'list'`.

### Setup

```bash
pip install anthropic          # Python 3.9+
export ANTHROPIC_API_KEY=sk-ant-...   # your key; read from the env, never stored
```

### Use

```bash
python3 tools/meganet_agent.py "How many repeaters are in the Burdekin River basin?"
python3 tools/meganet_agent.py --verbose "List field stations in Townsville City LGA"
echo "Which basins have the most stations?" | python3 tools/meganet_agent.py
```

Options: `--model` (default `claude-opus-4-8`), `--max-turns`, `--max-tokens`,
`--stations <path>`, `--verbose` (per-turn trace to stderr).

### The `container_id` fix

This is the pattern that trips people up. When a custom tool is invoked from
*inside* the code-execution sandbox ("code execution with tools", a.k.a.
programmatic tool calling), that tool-use is bound to a sandbox **container**.
The naive agent loop sends the tool results back on the next request without
referencing the container, and the API rejects it:

```
HTTP 400: container_id is required when there are pending tool uses
generated by code execution with tools.
```

The fix: capture `response.container.id` and pass it back as the `container=`
argument on every follow-up request so the API resumes the *same* sandbox:

```python
kwargs = dict(model=model, max_tokens=max_tokens, tools=tools, messages=messages)
if container_id:                 # set once the first response returns a container
    kwargs["container"] = container_id
resp = client.messages.create(**kwargs)
if getattr(resp, "container", None):
    container_id = resp.container.id   # remember it for the next turn
```

See `meganet_agent.py` (`_run_turn` and the loop in `run_agent`) for the full,
commented implementation, including `pause_turn` handling and returning tool
results as *only* `tool_result` blocks (required for programmatic tool calls).

## `pi4-usb.sh` — ready a running Pi 4 to be flashed over USB (experiment)

Run on the Pi itself, from Flood-Net's *Add a base station* guide. It puts Raspberry
Pi's flashing system beside what is on the card and starts it once, on `go`. What it
does and why it can be undone is in its own header and `docs/base-stations.md`.
Checked by `npm run bsusb`; never yet run on a real Pi.

```
sudo bash pi4-usb.sh         # fetch, check, put on the card; restarts nothing
sudo bash pi4-usb.sh go      # restart into it, once
sudo bash pi4-usb.sh undo    # take it off again
```

## `install-rtlsdr-driver.cmd` — the WinUSB driver for an RTL-SDR stick, on Windows

The Serial Monitor's RTL-SDR card reaches the stick over WebUSB, and on Windows a
stick is offered to the browser only once it has the **WinUSB** driver — without it,
it is simply missing from the chooser. This puts Windows' own `winusb.inf` ("WinUsb
Device", signed by Microsoft) on every RTL-SDR stick plugged in that lacks it: no
download, no driver package added, no certificate added to the trusted roots, as
Zadig's are. Double-click it; it lists the sticks first, asks before changing
anything, and asks Windows for admin rights only then. The card links it as a
download under *Getting the stick to the browser*. From a terminal, `-List` only
reports, and `-Yes` installs without asking first:

```bat
tools\install-rtlsdr-driver.cmd
tools\install-rtlsdr-driver.cmd -List
tools\install-rtlsdr-driver.cmd -Yes
```

It knows the two shapes a stick comes in. A Blog V3 or V4 (`0bda:2838`) is a
composite device and takes WinUSB on interface 0 — Zadig's "Bulk-In, Interface
(Interface 0)". Many V2-era and generic sticks (`0bda:2832`) have one interface and
take it on the device itself — Zadig's "RTL2832U", with no "Interface 0" entry to
find, which is how such a stick gets left out. It also writes the
`DeviceInterfaceGUIDs` value WinUSB announces the device by (Chrome finds a
composite stick's interface 0 through it), where none is set.

The file is a batch file and a PowerShell script at once, so a downloaded copy runs
with a double-click and no execution-policy change; it is plain ASCII with CRLF line
ends (`.gitattributes`), because cmd reads its first lines. The sticks it looks for
are `RtlSdr.FILTERS` in `rtlsdr.js`, and `npm run rtlsdr` fails if the two lists
drift apart. Undo: Device Manager → the stick → *Uninstall device*, re-plug.

## Blender: the Digital Twin's `.glb`

`blender/import_twin.py` is the one script here that runs under Blender's
Python rather than the system one. The digital twin (🧊 pane, Stations side panel) downloads a station's
patch of ground — relief, imagery, the 2 m pole and the figure — as a glTF
binary that Blender opens with *File → Import → glTF 2.0* and nothing more;
this script is the ten clicks after that: metres, a sun from the north, a
camera framed on the pole, the station's coordinates (written into the file's
header by the app, and dropped by Blender's importer) carried onto the scene
as custom properties, and optionally a render or a saved `.blend`.

```bash
blender --background --python tools/blender/import_twin.py -- twin-loudoun_br_al-400m.glb --render twin.png
blender --python tools/blender/import_twin.py -- twin.glb          # and stay open
```

`docs/digital-twin.md` has the file's layout and where its ground comes from.

## The geoid grid: AHD from the tiles' EGM96

`build_geoid_grid.py` writes `data/geoid-ahd-egm96.json`, the grid `geoid.js`
reads to put the ~30 m terrain tiles (heights above the EGM96 geoid) into AHD,
the datum every gauge zero and flood level is in. It is **AHD less EGM96**,
`N(EGM96) − N(AUSGeoid2020)`, every 0.1° from 9° S to 44° S and 112° E to
154° E, one byte a node to 2 cm, from the two models as PROJ publishes them on
cdn.proj.org — AUSGeoid2020 (© Geoscience Australia, CC BY 4.0) and EGM96
(NGA). Standard library only, like the rest of this directory: the GeoTIFFs'
deflate and floating-point predictor are undone by hand, and only the tiles a
node falls in are decoded (about four seconds). It measures what interpolating
a 0.1° grid costs against the two models directly, at every station in
`stations.json` and at 20,000 points over the land, and writes that into the
file's meta — 1.6 cm on average at the stations, 21 cm at the worst. Over the
stations the separation runs from −2.07 m (AHD = EGM96 − 2.07 m, in South
Australia's mid-north) to +0.64 m (the upper Hunter).

```bash
python3 tools/build_geoid_grid.py                          # fetch both models
python3 tools/build_geoid_grid.py --egm96 a.tif --ausgeoid b.tif
```

There is nothing to re-run it for unless a model changes; `npm run flood` holds
the file to the numbers above.

## The rivers: `build_rivers.py`

`build_rivers.py` writes `data/rivers-au.json` and the 2° tiles in
`data/rivers-au/`, which the Stations map's *Rivers and creeks* layer draws
(`map-river-lines.js`). The source is the Bureau of Meteorology's Geofabric
v3.3 Surface Hydrology Network, *AHGF Network Stream – Major, Named* — the
principal named watercourses of the 1:250,000 national series, one connected
network, each reach with the area draining through it — read from the keyless,
CORS-open copy Geoscience Australia's Digital Atlas of Australia hosts on
ArcGIS Online (© Commonwealth of Australia (Bureau of Meteorology), CC BY 4.0).

It joins the 168,685 segments into 3,728 rivers — a name's reaches that meet
downstream, or across a lake, a weir pool or a reach the layer leaves out —
cuts each into runs by drainage-area band (20,000, 5,000, 1,000, 250, 50 and
0 km²), simplifies them to about 40 m (the source is good to about 100 m), and
writes them as encoded polylines at 1e-4°. The national file carries every
river's name, area, length and extent and its reaches of 1,000 km² or more
(1.5 MB, about 860 KB compressed); the smaller reaches are in 180 tiles of up
to 32 KB, read only once the map is close enough to draw them. Standard library
only, like the rest of this directory.

```bash
python3 tools/build_rivers.py                                  # fetch and build
python3 tools/build_rivers.py --cache ~/geofabric-pages        # keep the raw pages
```

The fetch is 85 pages of 2,000 segments and takes twenty to thirty minutes;
with `--cache`, a rebuild with other bands or tolerance asks for nothing. There
is nothing to re-run it for unless the Bureau publishes a new version of the
Geofabric. `npm run riverlines` holds the files to their shape.

## The catchments: `build_catchments.py`

`build_catchments.py` writes `data/catchments-au/`, the catchments
`river-catchments.js` shades when a river is selected or a station card asks:
`index.json` (each river's and station's area, and which file holds its
outline) and the outlines, 32 to a file. The source is the Bureau's Geofabric
v3.3 *Hydrology Reporting Catchments* — 53,804 sub-catchments cut from a ~30 m
hydrologically conditioned DEM at every significant node of the stream
network, each draining from one node to the next, 2,699 of the nodes gauging
stations — and the *Surface Hydrology Network*'s link from each river segment
to its sub-catchment, all from the Digital Atlas copy (© Commonwealth of
Australia (Bureau of Meteorology), CC BY 4.0).

A river's catchment is everything upstream of the sub-catchment its lowest
reach is in; a station's is everything above its gauging node when its AWRC
number is one, else above the reach it stands on. A small creek can lie
wholly inside one sub-catchment of the river it joins, where both answers the
sub-catchments give are the river's; so for a river's mouth or a station's
reach that drains under 2,000 km² the network's *fine* catchments are read
too — one per stream segment, minor creeks included, 7 million in all — round
that reach only: a box sized to its drainage area, a 0.1° tile at a time,
links and areas first, grown while what traces above the reach falls short
and is still growing; then rings for only the ones an answer uses (about
2.2 million read, 93,000 used). Every answer is checked against the
network's own drainage area at that point and left out when it is not within
0.6–1.6 of it. The sub-catchments are burnt into one national grid at
0.0025° (~250 m) and the fine catchments into a 0.0005° grid of their own;
each catchment's cells are traced into an outline, simplified to a tolerance
that grows with its size, and a small one's corners cut off.

The one tool here that needs a package: **numpy** (`pip install numpy`), for
a grid of 230 million cells. It also reads `build_rivers.py`'s cached pages,
so a river's index here is its index in `rivers-au.json`.

```bash
python3 tools/build_catchments.py --cache ~/geofabric-catchments --rivers-cache ~/geofabric-rivers
```

The sub-catchment pages are about 50 MB each, 27 of them, forty-five minutes
or so from the service; the fine catchments some 21,000 tiles, twenty-five
minutes at 12 requests in flight. With `--cache` a rebuild asks for nothing
and takes a few minutes. `npm run rivercatchments` holds the files to their shape.

`build_lga_layer.mjs` (Node, not Python) rebuilds `data/lga-boundaries.geojson`,
the council areas the Stations and Repeaters maps draw (`map-councils.js`): the
Australian Bureau of Statistics' ASGS Edition 4 (2026) local government areas,
generalised copy, fetched from the ABS's ArcGIS service, simplified with a
pinned mapshaper (run through npx) so neighbouring councils keep one shared
border, with more detail in Queensland and New South Wales, islands under 2 km²
dropped, and each council given a tint index none of its neighbours has and a
label point inside it. `node tools/build_lga_layer.mjs` fetches and builds;
`--in <file>` builds from a saved download. Its header lists every choice.
