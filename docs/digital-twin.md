# The digital twin

One station's patch of ground in three dimensions: the real relief under it
from the best public elevation model there is, the aerial imagery draped over
it, a **2 m × 300 mm pole** where the station stands and a **1.75 m figure**
beside it for scale. Orbit it, look straight down on it, or walk about in it
at eye height; click the ground for its height; watch the station's flood
levels rise over it as water, coloured by the level it has passed or by its
speed; and download the whole scene as a `.glb` that Blender opens in one
step.

It is `digital-twin.js`, drawn **inside the Stations map** (`map-twin.js`
hosts it: the map offers it from zoom 17, and the 🧊 pill on the card of every
station with a position opens it in one press), with its settings in the
**🧊 pane of the Stations side panel** — find a station and open its twin, the
Scene settings, Ground truth, the ground as numbers and the `.glb`. ⚙ Settings
on the twin's bar opens that pane. `npm run twin` holds it, and `npm run flood`
its flood water (see the end).

It had a tab of its own until September 2026 — the same scene in a second
host, with those settings down its left. Two ways to one thing, each with half
the tools, was one too many; the tab's column became the pane, and an old
link to the tab lands on the Stations tab with the pane open.

**All of it is indicative modelling**, and every twin says so for as long as it
is up: a line of red along the foot of the view, never folded away with the lines over the stage or a
phone's hint — *⚠ Indicative modelling only — the ground, the station and the
flood water are modelled, not surveyed. Not a flood map or a forecast.* It
shortens with the view (three lengths, picked by the stage's width through a
container query, so it is always one line and everything else along the foot
stands a constant height above it), a screen reader is read the whole of it,
and it takes no pointer, so a drag that starts on it still turns the view. A
picture this convincing gets screenshotted and passed round; the caveat is
drawn on the picture so that it goes with it.

---

## Why a renderer of its own, next to ⛰️ 3-D

The Stations map's 3-D view (`map-3d.js`) is the whole network on the
ground — tens of kilometres of terrain at ~30 m, links and pins draped over
it, and a camera that stays a map camera: it tilts and turns, but it never
goes below the terrain and never stands on it. This is the other scale
entirely: a few hundred metres around one site, the ground to 1 m where the
State holds LiDAR, and a camera that can be put at a technician's eye height
beside the pole. Those are different renderers answering different questions,
and the honest thing is two of them rather than one that half-answers both.

## Where the ground comes from, in order

### 1. Queensland's own elevation service

`Elevation/QldDem`, an ArcGIS ImageServer on
`spatial-img.information.qld.gov.au` — the State's publicly available
bare-earth DTMs: **0.5 and 1 m LiDAR where it has been flown, SRTM elsewhere,
in AHD**. It is the same Queensland LiDAR that Elvis (elevation.fsdf.org.au)
lists under "QLD Government", served by the agency that flew it.

Measured against the live service, not read off a page:

| | |
|---|---|
| Native pixel | 0.5 m (the service's `pixelSizeX`); the LiDAR is 0.5–1 m, the fill SRTM |
| One request | `exportImage?bbox=…&bboxSR=4326&imageSR=4326&size=201,201&format=tiff&pixelType=F32` |
| What comes back | a GeoTIFF: one band of 32-bit floats, **uncompressed**, in **128 × 128 tiles**, little-endian, with GDAL's NoData tag (`-9999`). 201 × 201 is ~263 KB in 2–5 s |
| Outside the data | an *empty* TIFF — every tile's byte count is zero — not an error and not zeros |
| CORS | reflects any origin, `null` (file://) included, so no proxy and no key |
| Extent | lon 137.8–160.1, lat −29.7 to −9.0 (the service's own, in degrees, rounded outward); nothing outside it is asked for |

That TIFF is read in a hundred lines of `digital-twin.js` (`readTiffF32`)
with no library: tiles or strips, either byte order, and a refusal for
anything that is not one band of uncompressed floats — a compressed or
integer answer means the service changed, and the fallback ground is the
honest response.

**The request box is the patch grown by half a sample on every side.** An
ImageServer samples a pixel at its centre, and `size` pixels over a bbox have
their centres at `bbox.min + (i + ½) · pixel`. Asked for the patch itself,
every height would land half a sample off and the middle one a metre off the
station, and nothing would look wrong. Grown by half a sample, the 201 pixel
centres are the 201 mesh vertices and the middle one *is* the station.

**And `adjustAspectRatio=false`, which is load-bearing.** A patch that is
square in metres is not square in degrees — a degree of longitude is cos(lat)
of a degree of latitude — and the ImageServer's default (`true`) quietly
widens the shorter axis so the pixels come out square in the image's own
units. Measured live: a 402 m box at Brisbane came back 450 m north to south,
every row 2.24 m apart on the ground where the mesh had them at 2.00 m, the
centre pixel still on the station and nothing to see. With the parameter off
the service honours the box as asked, and the module checks the GeoTIFF's own
`ModelPixelScale` and `ModelTiepoint` against the request rather than trusting
it: a raster that came back a different shape is a failed request, not a
ground. `npm run twin` asserts the URL the tab sends, and its fake service
snaps the extent exactly as the real one does unless the parameter is there,
so the regression is one the check can see.

### Why not Elvis's API for this

Elvis exposes one keyless call a browser can make — the height at a point
(`api-elevation.fsdf.org.au/elevation-at-point`), which `elvis.js` measured
at 1.4–5 s each, no batch, and load-shedding above ~8 in flight. Forty
thousand samples is not a request it can answer. Its bulk download
(`elevation/initiateJob`) is a job that arrives by email, and its other
endpoints (`identify`, `downloadables`) sit behind a CloudFront rule that
refuses anything but its own front end. So Elvis gives this tab the one
number it is best at — the AHD height at the pin and which dataset it came
from, in the Ground truth panel — and the State's raster service gives the
surface.

### 2. AWS Terrain Tiles, via terrain.js

Wherever Queensland's service has nothing — New South Wales stations, the
sea, an outage — the ground is the ~30 m SRTM every profile in this app
reads. `Terrain.grid()` is asked for a lattice at about the tiles' own
spacing (nearest-pixel, as it always is) and that lattice is lifted
bilinearly to the 201 × 201 mesh: sampling the tiles at 2 m directly would
be a staircase of fifteen flat steps across the patch. A patch the State
answered with *some* holes is filled from the tiles cell by cell and the
notes count how many.

A patch built on the tiles says so under the stage, because the difference is
the whole point: at 30 m the channel a gauge sits in is smoothed away and the
bank it stands on is a gentle slope. Elvis lists 1–2 m LiDAR for much of NSW
(`data/elvis/elvis-fill.csv` has 469 NSW stations answered off 1 or 2 m data);
it is not yet a raster source this tab can read, and the note says that too.

**Nothing is ever drawn flat.** A patch neither source could answer is an
empty stage and a status line that says why, never a plane at the station's
height — terrain.js's rule, which reaches further here than in a profile.

### Datum

The ground is in **AHD** — the datum every surveyed `elevation_ahd`, gauge
zero, flood level and bridge deck in the app is in. The State's DTM is AHD
already. The ~30 m tiles are heights above the **EGM96** geoid, and over
Australia the two are not "within about a metre": at the 4,866 stations with
a position, a point's AHD height is its EGM96 height **less 2.07 m**
(Nuriootpa, in the Barossa) to **plus 0.64 m** (the upper Hunter) — less
0.61 m on average, and less 0.34 m at Gatton (*AHD = EGM96 − 0.34 m*). A
flood level in AHD stood on a tile ground in EGM96 is that far out before the
tiles' own error is counted.

So a tile height — the whole ground where the State holds nothing, or the
State's gaps filled — is put into AHD by **AHD less EGM96** at the patch's
middle (`geoid.js`), constant to a centimetre or two across a patch:

    H(AHD) = H(EGM96) + [N(EGM96) − N(AUSGeoid2020)]

`data/geoid-ahd-egm96.json` holds that number every 0.1° from 9° S to 44° S
and 112° E to 154° E (~200 kB, fetched on the first tile ground of a
session), made by `tools/build_geoid_grid.py` from AUSGeoid2020
(© Geoscience Australia, CC BY 4.0) and EGM96 (NGA) as PROJ publishes them.
Bilinear between its nodes it is within 1.6 cm of the two models on average
at the stations, 8.5 cm at the 99th percentile and 21 cm at the worst — the
file's meta records the measurement — an order of magnitude inside the
tiles' own vertical error. The notes and the Ground truth panel say how far
the tiles were moved (*AHD = EGM96 − 0.34 m here*), and the credit line names
the two models.

Where that number cannot be had — the grid would not load, or the patch is
past where AUSGeoid2020 holds a value, ~30 km out to sea (three island
gauges) — the tiles are left in EGM96, the notes and the panel say so, the
ground is not cached (the next build asks again), and **no flood water is
stood on it**: every level is in AHD. The `.glb` header carries the datum,
and the separation where one was applied.

## The imagery

The same shape as the ground:

1. **Queensland's aerial program** —
   `Basemaps/LatestStateProgram_AllUsers`, an ImageServer on the same host:
   the State Remotely Sensed Image Library's photography three years or older
   (10–20 cm in the towns, coarser in the bush), Planet satellite where
   nothing was flown. One `exportImage` JPEG of the patch: 1024 px for a
   patch up to 400 m (0.4 m/px), 2048 for the two wide ones. The service
   answers a patch it has no photography for with a plain grey sheet rather
   than an error; sixty-four pixels on an 8 × 8 lattice tell the two apart by their
   variance (`isBlank`).
2. **Esri World Imagery** tiles, stitched onto one canvas the patch's size,
   where the State's sheet is blank or unreachable — the same host and
   terms as the Stations map's Satellite base.
3. **A height ramp** — dark green through olive and tan to a pale crest —
   where neither can be had, with a note.

The imagery is a texture on the ground mesh; north is up in both the raster
and the JPEG, so the top row of each lands on the mesh's north edge. Within a
1.6 km patch the difference between a Web Mercator square (the tiles) and a
lat/lon one (the mesh) is a uniform scale, which mapping the box's corners to
the texture's corners already absorbs.

## The scene

**Coordinates.** Metres, y up, origin on the ground at the station: x east,
z south (three.js is right-handed with y up, so north is −z). Lat/lon →
metres is the equirectangular step `core.js` already carries
(`KM_PER_DEG_LAT`, `kmPerDegLon`), exact to a few centimetres over the widest
patch offered.

**The patch.** A rectangle of ground that holds the station — by default the
400 m square round it, 201 × 201 samples 2 m apart. *The area*, below, has
the rest: the squares to 6.4 km, widening it past the square, and how finely
any of it is sampled.

**The station as built.** What stands at the origin is the station the
network puts there, read from the record — and where the record cannot say,
nothing is assumed:

- A **Type 3 rainfall station** — the green pole, 2.000 m × Ø0.300 m, the
  tipping-bucket gauge and its ring on top, the enclosure on the south face,
  the solar panel on its bracket to the north, the whip antenna up the east
  side, on a concrete pad — for a *telemetered* station that reports rainfall
  and not a river. A band in the station's role colour rides the pole. A
  repeater that measures nothing is the same pole without the gauge.
- A **river-gauge tower** — a galvanised mast on its flange, a 1.8 m
  grating platform with handrails and toe boards on top of it, the cabinet on the
  platform's north side, the rain gauge on a wing bracket off the cabinet's
  west side, level with its top, the antenna mast with the
  solar panel and the whip at its north-east corner, a staff gauge up the
  mast's south face (3 m tall, or 2.8 m on the low tower so it stays under the
  grating), and an extension ladder — a base section and a
  fly, rungs every 300 mm, tied off at the top — leaning on the platform's
  south edge at the safe 1 in 4 (a metre out at the foot for every four up,
  about 76°) with its stiles running a metre past the landing. The platform
  is **3.0 m** up by default or **4.5 m**, as the standard drawing's table has
  it, both on a **2100 × 2100 mm** footing. Which one is the station's own
  `tower_height` (`0040`), recorded in the database for everybody: an editor
  sets it in the Scene panel's *Tower platform height* (saved the way Move pin
  saves a position) or in the station editor. A station that records none is
  drawn at the 3.0 m default, and the canvas's description says so. It stands on
  its concrete footing, of which only the top is drawn: 2.1 m square, 100 mm
  proud of the ground, the mast at its centre; the ladder's foot stands beyond
  it, on the ground (the step down, the pit and the conduit below the ground
  are not drawn). Anyone walking onto the footing stands on its top. This
  is the tower for a *telemetered* station whose record says it reads a
  river: a sensor typed `Water Level…` or `Gas Pressure`, a legacy
  `water_level` ALERT address, a Bureau listing typed Water Level, or the
  SLS's data type. The staff reads the gauge's own heights where the
  station's gauge zero is surveyed in AHD, and otherwise height over the
  ground the tower stands on.
- A **manual rainfall station** — the depositional collector an observer
  reads: a silver cylinder **Ø200 mm and 300 mm tall** standing on the ground,
  open at the top with its funnel inset.
- A **manual river station** — a white **staff gauge 1 m tall** on the
  ground, graduated as the real plates are: a black E every ten centimetres,
  the metre figures in red.
- A **manual station that reads both** — the two side by side, 1.2 m apart:
  the record has one coordinate for what are often two places on the ground,
  and the notes say so.
- **A red post, 1 m tall**, where the record cannot say what the station is —
  nothing says whether a person or a radio reads it, or nothing says what it
  measures. A Type 3 pole there would be a guess drawn as confidently as a
  fact; the notes say what is known and what is not.

*Manual* is what the Bureau's Service Level Specification says (its gauge
type, by bureau number — the station card's own lookup), or, for a station
the SLS does not carry, being in the Bureau's list of daily-read gauges
(Section 2 of its river height station lists) with nothing in the record
saying a radio reads it. *Telemetered* is a name ending AL, ALERT or TM,
ALERT addresses, satcom, or the SLS saying Automatic. What it measures is the
sensors, the ALERT addresses, the Bureau's location types and the SLS's data
type, together. The SLS file is read once, alongside the ground; a build that
cannot have it decides from the record alone and says so.

Inside each pole and tower enclosure is the kit the network fits, by
telemetry: an **ELPRO ERRTS ERT-A2** radio for an ALERT station (a name ending
AL or ALERT, or ALERT addresses in the record), a **Campbell Scientific
CR300** logger and a **Beam Iridium SBD modem** for a TM station (a name
ending TM, or satcom on). An automatic station whose radio the record cannot
name is drawn as TM, and the notes say so. Every tower cabinet carries a
**Kisters HS40 compressor bubbler** in its upper compartment — panel,
desiccant tube, pressure gauge, display, valves, compressor control and
compressor — and a **Victron** charge controller, the telemetry, the
terminals and the battery below. A plate inside names the station and gives
its number. Everything is primitives, not fetched models, at true size.

**The other stations in the patch** are built too, by the same rules, each
standing on the ground where the record puts it with its name over it — a
river gauge and the rain gauge beside it, a repeater on the ridge above a
town. The nearest forty; the line under the stage (*📡 Also in this patch*)
names every one with its distance and bearing, each name a button that goes
to that station's own twin, as a radio path's far end does. Their enclosure
doors open as the POV visitor walks up; only the centre's tower can be
climbed. They are the site, so they are in the `.glb`.

**Bridges.** The ground is bare earth — a LiDAR DTM is made by taking the
bridges *out* — so a road bridge over a creek is, on that ground, a road that
dives into the creek and climbs the far bank, and the imagery draped on it
dives with it. So each bridge in the patch is built as a deck across the gap:
the deck with the aerial photograph of the road on its top, girders under it,
rails along it and piers down to the bed where there is room for one. Where
they are comes from Queensland's road network — the *Bridges* layer of
RoadsAndTracks and the railway bridges of OtherTransport, one query each for
the patch's box — and, outside Queensland or when it cannot be reached, from
OpenStreetMap through Overpass. Neither answering leaves the ground as it is
and says so in the notes; no deck is ever guessed at.

How high the deck stands:

- **At the crossing height the Bureau lists**, where there is one: the river
  height station lists give the crossing a gauge is read against as a height
  *on the gauge* (a Bridge, Old Bridge or Highway crossing, 0031), and where
  the gauge's zero is surveyed in AHD that is a level — Gatton's Smithfield
  Road Bridge at 3.90 m on a zero of 87.54 m AHD is 91.44 m AHD. It goes on
  the bridge nearest the gauge, within 250 m, level from end to end: it is
  the height the Bureau says the crossing goes under at, which is the deck.
  The flood water, rising, covers it there.
- **Otherwise at its banks**: the ground at each end of the span, or a few
  metres on along the road where the approach meets the abutment, whichever is
  higher, and a straight deck between the two.

**Bridges at and past the patch's edge.** The State is asked over the patch
grown by 15 % of its width (30 m at least), not the patch alone. A bridge that
runs to the edge or stands just past it widens the patch, in 20 m steps and to
no more than 1.5 × the size asked for, so its deck has ground under both ends
(Gatton's Smithfield Road Bridge is 4–20 m past a 400 m patch centred 194 m
away, which made the road dive into the creek; that patch is 460 m). The notes
say so, and *Widen the patch to hold a bridge at its edge* in the Scene panel
turns it off. What still runs out is levelled from the bank that is in the
patch (never from the bare ground at the edge, which is often the creek bed);
a bridge with both ends out is not drawn, and a bridge wholly out is named in
the notes. Two features of one kind within 6 m side by side are one bridge
digitised twice and are drawn once. A layer that drops a request is asked
again before OpenStreetMap is tried.

**Whose crossing.** The listed crossing goes on the *road* bridge nearest the
gauge (a railway only if the crossing is named for one), and it is lent: a
station with no crossing of its own — a proposal beside a gauge — stands the
same bridge at the neighbouring gauge's listed level, within 600 m, and the
line under the stage says whose it is.

The widths are not in either source: a road bridge is 8 m across, a railway's
5 m, a track's 4 m (an OpenStreetMap way that gives its width or its lanes is
drawn at that). The line under the stage says each deck's level and which
rule set it. Bridges are the site: they are in the `.glb`.

**The imagery, sharp where it matters.** The drape is one texture over the
patch — 1,024 px over 400 m, 0.39 m a pixel — while the State has flown most
towns at 10 cm. So round the station, where the State's catalogue holds
imagery at least 1.5 times finer than the drape, a 100 m square is draped
again at 0.098 m a pixel, on a mesh of its own riding the ground a hair above
the patch's; while a pin is being moved, the square follows the pin (in 25 m
steps, one request at the end of a drag, never during one). The status line
says what was flown and when — *10 cm imagery (Lockyer Valley Urban, May
2021) round the station*. It is the view, not the site: not in the `.glb`.

**The doors** open on their own: the pole's enclosure when the POV eye comes
within 2.2 m of it, the tower's cabinet when the visitor is up on the
platform — and close again when they leave, or when the view goes back to
orbit.

**The notes, inside the map.** On the tab the notes are a list under the
status. Inside the Stations map they are folded under a one-line count
("⚠ 2 notes") that opens as a flyout over the stage — the stage never moves
for it — because a map on a phone is 340 px tall and three notes of four
lines each once left it no height at all. The map's zoom corner stands down
while the twin is up (← Map, Escape or a wheel out is the way back), which
gives a phone's bar the room its buttons need.

**The lines over the stage fold away.** The status, the radio paths, the
photos, the water, who else is here, the other stations and bridges, and the
notes are a line each, and together they were most of a small map. They sit
under one button — **▴ Details** on the tab's header and on the map overlay's
bar — and are **open when the twin opens** (the build is saying what it could
and could not get) and **folded ten seconds later**, the stage taking the
height back. The fold waits while the pointer is over the lines or the focus
is in them, and once the button has been pressed either way it stays as it
was left. Folded, the button counts the notes (**▾ ⚠ 2**), so a warning is
never folded out of sight without a mark, and what the status line says from
then on goes to the app's live region instead. A new station — or coming back
to the twin — opens them again. On a phone's map the line naming the other
stations and bridges stands down, as the water's does, and the button to the
tab with them: the bar is one row of 44 px targets.

**The figure.** 1.75 m, hi-vis and a hard hat, built from primitives (a model
is a file to fetch and a licence to carry; a capsule in orange gives a sense
of scale as well as a mesh of a face), a metre east of the pole with its feet
on the ground *there* — not at the pole's height.

**Vertical exaggeration** (1–3×) scales the relief and nothing else. The
station and the figure are their true size at every setting: they are the
ruler.

**Light, sky and haze.** A sun from the north, high, casting a short shadow
the eye reads as "standing on the ground". The sky is a dome that rides with
the camera, shaded from `--twin-zenith` overhead through `--twin-sky` at the
horizon to `--twin-haze` below it — tokens, so the light theme is a day and
the dark one a dusk with the horizon still a line — and the air is
exponential fog in the horizon's colour (95 % at 60 km, 3 % at 5 km, nothing
on the patch) so the far ground fades into the sky rather than ending at an
edge.

**The horizon.** Past the patch's edge the country runs to 60 km, so the site
reads as a place rather than a model on a table:

- *Three sheets of heights*, each 201 × 201 like the patch, about the
  station: ±4 km, ±20 km and ±60 km. The inner one is the State's raster
  resampled to 40 m (one request, AHD like the patch) where its box is inside
  the service's extent, the tiles otherwise; the outer two are the ~30 m
  tiles at the zoom `terrain.js` picks for 200 m and 600 m samples — four to
  nine tiles and one to four, most of them already in its cache from the
  Stations map. Nothing is fetched until the patch is standing, and the
  numbers on the panels never wait on it.
- *One mesh of concentric squares.* The innermost square **is** the patch's
  800 edge vertices — same place, same height, so there is no crack — and
  each square out is ~3 % wider than the last: 200 segments a side to
  1.5 patch-halves, 100 to 4, then 50 to the edge, ~50,000 vertices in all.
  Where a square is finer than the one outside it, its odd vertices are put
  on the line between their neighbours. The tiles' heights just outside the
  patch are lifted by however much they differ from the LiDAR at the edge,
  a lift that fades to nothing by three patch-halves out; the eye sees one
  ground, and the notes still say which is which.
- *The Earth's curve.* Every far vertex is dropped by d²/2R, with R the
  Earth's radius over (1 − 0.13) — the light's own refraction, 7,320 km —
  27 m at 20 km and 245 m at 60 km. That is what puts a horizon where one
  belongs and hides the far side of a plain below it; the depth buffer does
  the rest. The drop starts at the patch's circumscribed circle, so the seam
  is untouched.
- *Drawn outermost first.* A 24-bit depth buffer with a 0.2 m near plane
  cannot tell 40 km from 40.5. Rather than a logarithmic depth (which writes
  `gl_FragDepth` and so loses the polygon offset the wireframe rides on),
  each shell's triangles go in the index outermost square first and the far
  shell is drawn before the near, so where the buffer cannot decide the
  nearer ridge wins. The camera is never more than a few kilometres from the
  station, so its order is the station's.
- *Imagery per sheet* — the State's program, then Esri — at 1024 px: 8, 39
  and 117 m/px, draped as each sheet lands, coloured by height on the
  patch's own scale where none can be had.
- *Scenery, not survey.* Not in the `.glb`, not clickable, coarse on purpose;
  the exaggeration slider stretches it with the patch. It costs one raster,
  five to thirteen tiles and three images (about 2 MB); the Scene panel's
  switch turns it off, and the setting is kept. A sheet that does not arrive
  is a ring not drawn — never flat ground at the station's level — and the
  notes say so.

**The camera.**

The orbit is moved exactly as the Stations map's ⛰️ 3-D view is — the map's
buttons and keys (MapLibre's), since the twin is opened from the map — so a
hand that has learnt one has learnt the other. Until October 2026 it was the
other way round: a drag orbited and a right-drag panned.

| Mode | Pointer | Keys |
|---|---|---|
| Orbit (default) | drag to move the ground; right-drag or Ctrl-drag to turn and tilt (up towards the horizon); wheel to zoom; double-click to zoom in (Shift to zoom out). A finger: drag to move, pinch to zoom, twist to turn, slide two fingers up or down to tilt | arrows move; Shift with the arrows turns (`←` `→`) and tilts (`↑` towards the horizon, `↓` overhead); `+`/`−` zoom; `W A S D` move too; `R` reset; `T` top-down; `F` or `P` for the POV; inside the Stations map, a wheel out past the edge or `Esc` hands back to the map |
| POV | drag to look; wheel to step; Point (a latch) to point | `W A S D` / arrows move at 3.2 m/s, Shift runs at 9; `Q`/`E` turn; Space held points; `Esc` back to orbit |

Inside the Stations map the side panel's **compass** and **tilt** buttons (the
pair under ⛰️) drive the twin's camera while it is up, whether or not the 3-D
map is on: the compass faces north, the tilt looks straight down and, pressed
again, tilts back to the opening view's 60° — from the POV it is the way out of
it, overhead. Both read the twin's camera as they read the map's.

The hint along the stage's foot says how to move it in the 3-D map's own words
(`viewMoveWords`, core.js — the two hints cannot drift apart), in a finger's
words on a touch screen — drag, pinch, twist, two fingers, tap, and *← Map*
rather than a wheel or `Esc` — and on a phone folds to a **?** after five
seconds (see *On a phone* under the scale, below).

The POV eye is 1.70 m above whatever is under it — the ground, a rung, the
grating — and the orbit camera is never let under the hill between it and
the station. At a tower, walking into the foot of the ladder while facing it
takes hold of it: `W` climbs (1.2 m/s, Shift doubles it, and a quarter-metre
nearer the mast for every metre up, as the ladder leans), `S` climbs down,
and at the top the visitor steps onto the platform, where the toe boards
and the cabinet hold them in and the cabinet door swings open. Walking out
through the hatch, facing it, is back onto the ladder. A compass rose over the
stage turns so its N points where north is on screen. A click on the ground
answers with where it is from the pole and how high it is — the twin's "what
is here".

**The table.** Under the stage, one activation away: the ground height along
two lines through the pole (west → east, south → north) at offsets that fit
the patch — part 3 of the design system's chart pattern, so the numbers are
there for whoever cannot see the picture.

## The area

What ground the twin is built on. It used to be a square centred on the
station and no more than 1.6 km across, and for most stations a square is
still the right answer. But a gauge is read against a reach of river, and the
thing worth seeing is often not round it: the bridge Gayndah floods at is a
kilometre down the Burnett from the flume, and there is nothing a twin of the
flume needs upstream of it. So the area is a **rectangle that holds the
station**, said as the metres of ground kept each way from it — west, east,
north and south — and the Scene panel sets it four ways:

- **Ground area** — the squares: 200, 400 (the default), 800, 1,600, 3,200 and
  6,400 m. The size picked is every station's.
- **Metres of ground each way from the station** — four number boxes. Type
  1,200 into *East* and the area runs 1.2 km east of the station and stays
  where it was on the other three sides. 20 m to 6,400 m a side; no side of
  the rectangle longer than 6,400 m.
- **Widen the area to hold a bridge past its edge** — once the patch's own
  bridges are drawn, the State's road network is asked once more for 3 km
  past every edge, and each bridge out there that is not whole in the patch
  is a button: its name where the State has one, how far it is and which way
  (*A road bridge — 1.1 km ESE*). One press rebuilds on the area as it is,
  pushed out on the sides that bridge is past, with 40 m of ground beyond its
  far end for the approach. The nearest five are offered.
- **▭ Draw it on the map** — the twin steps aside (it is not taken down), the
  map comes back zoomed out with the area as it is in a dashed box, and a
  rectangle dragged over it is the new area. One that leaves the station out
  is widened to hold it with 20 m to spare, because the twin is the station's.
  Escape or Cancel puts the twin back as it was. A keyboard has the four
  number boxes instead, and the banner says so.

An area that is not the plain square is **the station's own**: it is kept for
that station on this device (the last 40 stations given one), the Ground area
list says *This station's own — 960 × 400 m*, and **Back to the square** — or
picking a square — puts it away. A station's own area is built exactly as
asked: *Widen a square to hold a bridge at its edge* leaves it alone.

**Where things are.** The scene's origin stays on the ground at the station
whatever the area, so nothing that stands at the station moved; the patch is
what slid. The ground carries its own edges (x₀…x₁ west to east, z₀…z₁ north
to south, metres from the station) and everything that used to ask "is this
within half a patch of the origin" asks the patch instead — the walker, the
orbit's pan, the field photos, the other stations, the bridges, the trees and
buildings, the property boundaries, the flood's fill and its mask.

**How finely it is sampled.** A plain square is 201 × 201, to the last bit as
it always was. Any other shape spends about the same number of samples on its
own rectangle — square cells, the station on a sample — so a long reach is
sampled finer than the square round it would be: 960 × 400 m is 312 × 131
samples 3.1 m apart, where the 1,600 m square that holds the same bridge is
8 m. Past 1.6 km along its longest side an area gets four times the samples
without being asked (the 3,200 m square is 401 × 401 at 8 m; the 6,400 m one
401 × 401 at 16 m). **Ground detail** asks for more anywhere: *Fine* is four
times the samples (a 400 m square every metre — the LiDAR's own spacing),
*Finest* sixteen times, which is slow to build and to draw on a phone. No
side is ever more than 800 samples: the State's service answers 4,096 × 2,048
pixels at most, and a raster asked for is always one request.

**The imagery** follows the shape at the same texels a metre along the longer
side, and twice as many past 1.6 km where the State's service will answer
them — it stops at 4,096 across and 2,048 down, so a reach that runs east–west
is draped finer than one that runs north–south, and the 6,400 m square is
3 m a pixel. The sharp square round the station is unchanged.

**The horizon** stands round whatever the patch is. Round a plain square its
rings are the squares they always were. Round any other area the innermost
ring is the patch's edge as it is — however many samples a side, wherever the
station stands in it — and the next, a hair outside, is the horizon's own 200
a side, the two zipped together triangle by triangle so every edge vertex of
the patch is used at its own height and nothing gapes. From there each side
moves out by its own even ratio until all four stand the same distance from
the station on the first sheet's edge that clears the patch by a quarter. A
sheet the patch has outgrown is not drawn: past a reach of 3.2 km the ±4 km
sheet is under the patch, and the ±20 km one starts at its edge.

**The flow line** (*Flood velocity*) is traced on the same rectangle, to
wherever its edge is — the two ends are looked for on the rectangle a margin
inside the edge rather than on a circle about the station — so a long reach
has its fall read along its whole length. A fine ground is thinned to every
second or third sample for the trace, which visits every one.

**What it costs.** Each change of area is one more raster and one more image
from the State, and a wide or fine one is bigger: 401 × 401 is 640 KB against
the square's 160 KB, Finest is 2.5 MB. A wide area's far corners are also
where the scene's flat-earth step is least exact — about a metre at the
corner of the 6,400 m square — though everything on the ground is placed by
the same step, so nothing is off against anything else.

## Heights under the pointer, and measuring

**The readout.** Point anywhere at the ground and its height is beside the
pointer: in **m AHD**, as a **local gauge height (LGH)** with whose gauge it
is, where the point is from the station, and — where the water now shown
covers it — how deep. A gauge height is what a gauge board would read: the
height above that gauge's zero, which is the height the Bureau's flood
classes, the warnings and the people on the river all speak in. It is the
ground's height in AHD less the gauge zero in AHD, so it needs a gauge:

- **This station's own**, where its zero is surveyed in AHD — the default.
- **Another gauge near by** — the nearest eight within 25 km whose zero is in
  AHD, each with its zero, its distance and its bearing. At Gayndah Flume AL
  the town gauge a kilometre downstream is one of them, and picking it reads
  the ground at the bridge as that gauge would.
- **The channel bed by the station** — the lowest ground within 60 m on this
  model (further out where that is too high for the river — see *Where 0 m is*), for a station with no surveyed zero. A height over the bed, not a
  reading on any gauge, and the panel says so.
- **A level typed in**, in m AHD.

*Gauge heights (LGH) measured from*, in the pane's **Heights and measuring**
panel, picks it; the choice is kept for the station on this device, and every
place a gauge height is shown says whose gauge it is. A station whose zero is
on another datum, or that has none, gets no gauge height until one of the
others is picked — the readout is AHD alone and the panel says why. Nor is
one given on ground that could not be put into AHD.

Past the patch's edge the horizon's ground is read too, and said to be what
it is: *≈ 152 m AHD · far ground, ~30 m data*. The ray is to the ground alone
— not a bridge deck, the station or the water.

The readout is a mouse's. A finger covers what it points at and a keyboard
has no pointer, so both get the same numbers another way: a tap or a click
pins the point (below), and the pane reads **the ground under the middle of
the view** — which the arrow keys move — with **Pin this point** beside it.
*Read out the ground's height under the pointer* switches the readout off.

**Measuring.** A click or a tap on the ground pins the point: **A**, then
**B**, and a third starts over at A. Each is a post on the ground with its
height, and the pane lists it in AHD and LGH with where it is. Two points give
the distance between them, the bearing, how much higher or lower B is, the
slope that is (as a percentage and as 1 in *n*), and a **cross-section** — the
ground cut along the line from A to B, m AHD up the left side and m LGH up the
right, with the water now shown standing in it; the same at eleven points as
a table, for whoever would rather read it. Clear the points takes them off.
They go with the build (they are a question asked of this ground) and are
never in the `.glb`.

The words — AHD, LGH, gauge zero, the channel bed, sample, apart, fall — have
their meanings on hover, and in *What the words here mean* at the foot of the
panel.

## Flood peaks near here

The third panel of the pane, under *Heights and measuring*: what the river
has reached at this station **and at the gauges round it**, set side by side.
A flood is one event read on several gauge boards, and the question asked of
it is nearly always a comparison — how much higher did 2013 come at the weir
than in town, and what would that have read on our gauge.

**The sites.** This station, then the eight nearest gauges within 25 km that
record floods (`flood_peaks`, from the Bureau's record), each on a line with
how far it is and which way, its gauge zero and how many peaks it carries.

**The floods.** Every peak of every site, gathered into the floods they were
and listed newest first. *The same flood* is peaks within three days of each
other at different sites — a flood takes hours to a day or two to pass down a
reach, and the record's date is the day of the peak at that gauge — so the
flood of January 2013 is one group named *27–28 Jan 2013*, with the day
beside each site that peaked on a different one. A peak dated only to a month
joins the one flood of that month the other sites record, where there is
exactly one; a peak dated only to a year stands alone unless another site
says the same year. ★ marks the highest each site records.

**Each peak, four ways.**

| Column | What it is |
|---|---|
| **Own gauge** | The peak as it read on that site's own gauge board — metres above that gauge's own zero. Not comparable between sites: every gauge has a different zero. |
| **m AHD** | The level it reached, where the record places it in AHD. Comparable anywhere. |
| **m LGH** | The same level as a local gauge height on the gauge chosen in *Heights and measuring*: m AHD less that gauge's zero. What that flood would have read on *that* board, had the water been level between the two — which it is not, and the next column is by how much. |
| **Against** *the reference* | The differential: this site's peak less the reference site's peak **in the same flood**, in metres. +1.84 at Wharton Weir against Gayndah in 2013 is the water standing 1.84 m higher at the weir than at the town gauge at their peaks. |

**The reference** is the gauge the gauge heights are measured from — the one
choice, so the readout under the pointer, the cross-section and this table
all speak the same language. **Compare from here** beside any site makes it
that gauge (it is the same as picking it under *Gauge heights (LGH) measured
from*), and every LGH and every difference is worked again. A site whose zero
is not surveyed in AHD cannot be the reference, and says why. With the
channel bed or a typed level as the datum there is no site to compare with:
the gauge heights are over that level and the differences are against this
station.

A peak the record does not place in AHD (the gauge's zero on the day is not
known in AHD) keeps its own gauge height and has a dash in the other three
columns; a flood the reference site has no peak for has a dash in the last.

**Colours.** A peak's row is coloured by the flood level it passed *at its own
gauge* — that gauge's minor, moderate and major classes, then its AEP flood
levels — in the colours the water and the scale use: a swatch before the
site's name (saying the class in words to a screen reader) and its two height
cells tinted. By its level in m AHD on the gauge's own ladder where it has
one, else by its height on the gauge against its classes. No colour: below
minor there, or a gauge with no levels to say by. The key above the table
names the colours.

**Sorting.** The headings are buttons. *Flood* (as it opens) groups the
table flood by flood, newest first; *site*, *Own gauge*, *m AHD*, *m LGH* and
*Against* make it one list sorted by that column — by name A to Z, the
figures highest first — each row then saying its own date. Pressed again, the
other way. A row with nothing in the column sorts last either way. The order
is for the session.

**On the 3-D scale.** A station carries only its own gauge's five largest
floods, and a new gauge has few: Gayndah Flume AL's go back to 2015, where
the old gauge on the same spot and the town gauge 1.3 km down the Burnett
record 1942, 2011 and 2013. So each site with a flood in m AHD has a tick
box, *On the 3-D scale*: ticked, its floods join the station's own on the
water's scale — a mark, a ring on the staff and a name each, *Jan 2013 ·
Gayndah Flume*, colouring nothing, as the station's own floods do — and the
water can be held at any of them. The water is one level over the patch, so
a gauge's level in m AHD is only right a short way along the same reach:
ticked by default are the gauges within 2 km on the same river (by the
station records' stream, else their catchment) that are not a weir's or a
dam's pool; any other can be ticked, and says why it was not. One level a
flood: a flood on the station's own record is drawn from that, and one two
gauges near by recorded from the nearer. A gauge that takes its flood
history from another (`flood_peaks_from`) is not offered — its floods are
that gauge's. ★ on the scale is then the highest of them all, named for its
gauge, and the notes under the view say which gauges' floods are drawn. A
choice that is not the default is kept for the station (settings
`nearPeaks`). Never on borrowed levels, which are another river's.
Nothing is filled in.

These are **recorded heights set beside one another**, not a model: the
difference between two gauges' peaks is the fall of the water surface between
them at their peaks, which need not have happened at the same hour. Nothing
of this panel is drawn on the ground.

## In the Stations map

The same twin is inside the Stations map (`map-twin.js`), and that is the
usual way in. **From zoom 17** — about a kilometre across on a laptop's map,
the moment a pin has become a place — with a station under the view, a card
at the top of the map **offers** that station's twin, whichever view is
showing: the 2-D map or ⛰️ 3-D (whose camera follows the 2-D map's zoom, so
both arrive the same way). It says what the twin would show that the map does
not: the aerial photography over the station, at the resolution and the date
the State's own imagery catalogue gives for that point — *Aerial photography
at 10 cm (Lockyer Valley Urban, May 2021) covers Gatton* — or, outside
Queensland's program, that the imagery is Esri's. **🧊 Open the digital twin**
hands the map's rectangle over; **×** puts the card away for that station
until the map is next zoomed out past 17. **🔍 Zoom to station** on the card
goes all the way in — the deepest zoom the base allows (17 on the topo base,
19 on the others) — so it lands on the offer.

The twin used to take the map over at 17 on its own. It did not ask, and a
map that turns into something else at a zoom level cannot be used at that
zoom level — a pin could not be clicked at 17 without a WebGL scene arriving
over it. Now the map stays a map at every zoom, and the twin is one press
away wherever it has something to add. **← Map** or **Escape** gives the map
back as it was, at the zoom it was at, with the card on it again; wheeling out
past the twin's widest orbit gives it back one level out.

"A station under the view" is, in order: the station on the card (the map's
memory of what you were looking at), the selected station, or the nearest
station to the map's centre — each only if it is within half a patch of the
centre, so a twin is never offered for a pin off the edge of the screen. From
zoom 14 a station under the view has its ground and imagery fetched ahead
into the same bounded caches the tab uses, so the hand-over, when it is asked
for, is a build from memory rather than a wait. The catalogue is asked once a
station and remembered for the session. The switch — **Offer the digital twin
at close zoom** — is in Layers. It starts off for everybody, in every look, and
is remembered once ticked (`mn-map-twin-offer`); off, the twin still opens from
🧊 Digital twin on a station's card and from the 🧊 pane.

⛰️ 3-D and the twin are one idea at two scales, and neither replaces the
other: a map camera cannot be put at eye height, and a site twin cannot show
a 60 km hop. The 3-D view is the network on its terrain — every pin and link,
the line-of-sight sheets — and the twin is the site. Zoom is the one thing
that already says which question is being asked, so zoom is where the offer
comes up.

The overlay is a child of the Leaflet container, above the 3-D canvas and
below the control corners (`#map-twin`, one step above `#map3d`'s window in
`styles.css`); Leaflet's own drag and wheel are held off under it, for
`map-3d.js`'s reason, and the station card stays above both. Its head is one
row that never shrinks — the words come off its buttons below `sm`, as they
do off the banner's — and the status, the paths, the flood water and the
credit line are one line each with the whole text as their tooltip, so a map
340 px tall on a phone still gives the stage a picture's worth of height and
nothing spills over the credit line under the map. Below `sm` the flood
water's line stands down altogether — there is no row to spare — and the
scale on the stage is its control. The twin's scene,
controls and teardown are `digital-twin.js`'s; `map-twin.js` decides *when*
and gives it a host. **Open the tab →** on the overlay opens the Digital Twin
tab on the same station, for the settings, the Ground truth panel and the
`.glb`.

## Moving a station's pin

The twin is the best place there is to put a station's position right: the
ground is the State's LiDAR and, round the station, the imagery is what was
flown — 10–20 cm over most towns. So the move-pin mode (`map-move-pin.js`, the
station card's **📍 Move pin on map**) works here, and in ⛰️ 3-D, as it does on
the flat map:

- **In the twin**, **📍 Move pin** on its bar arms it for the station on the
  stage. An
  **amber post** stands on the ground at the station, taller than what is
  built there so its head shows over it, with a ring at its foot. Drag the
  post across the ground, or click the ground where the station stands: the
  post goes there, a grey ring marks where the station was and a dashed line
  runs along the ground between the two. A panel on the stage reads the
  latitude and longitude back to six places and the distance moved — in
  centimetres under a metre — with **Save position** and **Cancel**. The 10 cm
  drape follows the post. **Escape** ends the move, and only the move.
- **Inside the Stations map**, the overlay's **📍** arms the same mode the
  station card's pill does; its panel is on the stage and the map's own, in the
  corner, stands down while the twin is up. Escape ends the move and leaves the
  twin up.
- **In ⛰️ 3-D**, the pin is drawn on the terrain — the same amber pin, as a
  marker that can be dragged, with its leader and its "was here" ring — and a
  click on the ground puts it where MapLibre says that pixel is on the
  terrain. It used to arm, put its panel in the corner and leave its pin under
  the canvas, where nobody could see or reach it; and a click fell through to
  the flat map, which on a tilted camera is somewhere else.

**Saving.** On the Stations tab the numbers go into the station editor's boxes
and the editor's own Save is pressed, as on the flat map. On the Digital Twin
tab there is no editor, so Save reads the station's **current copy from the
database** (`station_json`, with the stamp that goes with it), changes the
position and nothing else — its lists are left out, so `save_station()` leaves
every one of them as it is — and writes it back through the editor's own
`save_station()`. Somebody else's edit since this tab loaded is kept rather
than written over. Signed out, or with the station list not from the
datastore, the panel says so and the pin stays where it was put. Saved, the
twin is rebuilt standing on the new spot: its ground is a patch centred on
the station.

## Turning a station to the way it faces

Every model is built square to the compass, its front — a pole's enclosure
door, a tower's ladder — on the south and its solar panel and cabinet on the
north. Stations on the ground are not all built that way, so a station records
the way it faces (`facing_deg`, migration `0044`): the bearing its front looks
out, clockwise from true north. Where nothing is recorded it is drawn facing
south (180°), as before.

- **🔄 Orientation**, on the twin's bar (🧭 until October 2026 — the compass is
  the side panel's Face north, which drives the twin too), opens a panel in Move pin's corner (the two are never open
  together; the station trail stands down while it is up). The model turns as
  the numbers change: the bearing box, **⟲ 15° / 15° ⟳**, the slider,
  **👁 Face the view** (orbit round to where the front should be, then press:
  the front turns toward the camera) and **Facing south** (the default).
- **Save orientation** writes the bearing — and nothing else — through
  `save_station()`, then rebuilds the twin, since a turned tower's ladder
  stands on different ground. Saving is an editor's; anybody can turn the model
  to look. **Cancel** puts it back.
- The walk turns with it: the ladder, the hatch and the footing are asked in
  the station's own frame, so a turned tower is climbed the same way. A visitor
  up the ladder or on the deck while it turns goes round with it.
- The neighbours in the patch are drawn at their own recorded bearings.
- The station editor has the same number as **Faces (° from north)**.
  `tools/check_station_facing.sql` proves the database side.

## The radio paths

What joins the station to the rest of the network is drawn from its antenna
as rays, each named twice with the far station, the distance and the bearing
— on the ray beside the pole, where the opening view is looking, and again
at the ray's end, scaled with its distance — and listed under the stage as
words: **Radio paths:** the far station's name, in the ray's colour, then its
distance and bearing. The name is a button that goes there: inside the
Stations map the map moves to the far station at this zoom and the hand-over
follows; on the tab the twin is rebuilt for it. Two sources, and the first is
the one that matters:

- **Inside the Stations map**, the map's own lines — the seam `map-3d.js`
  reads (`state.mapLines`): the same filters, the same colouring (channel,
  fade margin or line of sight, whichever is on), the same hidden and culled
  sets. Nothing is re-derived, so the twin cannot disagree with the map it
  was opened from. `npm run twin` holds the mirror: one ray per far end, in
  the colour the map gave the line.
- **Before the map has drawn its lines** the relations themselves are asked —
  the pass-range and backbone indexes `app.js` draws the lines from, through
  its own functions — in the plain colours. The notes say which, because "as
  the map colours them" and "as recorded" are different claims.

A path's far end is beyond the patch almost always, so the ray runs from the
antenna to the patch's edge along the line of sight to the far antenna (the
station's `rm_system` antenna height, or the 4 m default, at both ends; the
far ground from its recorded height or the terrain tiles). Over a hop this
short the earth's bulge is millimetres and is left out. Vertical exaggeration
scales the ray's rise with the ground's relief — the clearance it shows over
the ground is the true clearance at 1× and stretches with the ground above
that — and the antenna height itself, like the pole, is never scaled. Where
the antenna is higher than the 2 m pole a thin mast joins them, so the ray
leaves from somewhere the eye can see. The rays go into the `.glb` as meshes
named `path to …`.

## Property boundaries, lot numbers and the road reserve

The Queensland cadastre lies on the twin's ground (`twin-cadastre.js`) — the
land parcels Queensland Globe draws, and the Stations map's **Property
boundaries** (`map-lots.js`) and **Road parcels** (`map-roads.js`) — in every
view the twin has, orbit, top-down and the POV, on the tab and inside the
Stations map:

- **Every lot's boundary**, a white line over a dark casing (the map's answer
  to imagery that is white on a roof and dark in a shadow), with **its lot
  number and plan written in it** — *Lot 2 / RP64333* — at the point inside
  the lot furthest from its edges.
- **The road reserve**, outlined and washed in the road colour, with **the
  road's name** written in it. The outline is the reserve's own edge: an edge
  two road parcels share is inside the reserve and is not drawn, a lot's
  frontage is drawn once, in the road colour, and the junction squares the
  DCDB files under `'Unlinked parcel or inter'` are road reserve where they
  share a corner with a road — `map-roads.js`'s rule — so the reserve is one
  piece, with no hole at a junction and no line across it. A reserve the DCDB
  names only "Road" (64,399 of the State's 383,176 road parcels are) is an
  unnamed reserve, never *the road reserve of Road*.
- **Watercourse parcels** named in blue, and **easements** as a white dash
  where they cross a lot — named when the ground is clicked, not written on it.

**What is asked.** One query per patch, of the Land Parcel Property
Framework's *Cadastral parcels* layer (found by name, as `map-roads.js` finds
it), for the patch's box, as GeoJSON to the centimetre and not generalised —
the twin stands on 10 cm imagery, where the map's 10 m generalisation would
show — read in pages of the service's 4,000 up to 8,000 parcels. A 400 m
patch in Gatton is 134 parcels and 67 KB; the densest patch measured, 1.6 km
of central Toowoomba, is 3,365 parcels, 150 KB on the wire and about 0.3 s to
build. Only the *Base* and *Easement* coverage: strata and volumetric parcels
subdivide buildings, and drawn on the ground they are a knot of rectangles
over every block of units (the Surfers Paradise patch is 380 parcels with them
and 217 without). An answer is kept per patch for the session; nothing is
asked while both switches are off, or for a patch outside the service's
extent.

**On the ground exactly.** Each boundary is cut wherever it crosses a grid
line or a cell's diagonal, and each cut point takes the height of the
triangle it is on, so every piece of line lies *in* one of the ground's own
triangles, at every exaggeration — lifted instead, it would float in the POV
and sink into every hummock at a distance. Exactly on the ground, a line wins
the depth test only because the ground is pushed back (the wireframe's
trick), and the 10 cm drape round the station is pulled *forward* over it,
so the lines would vanish exactly where a boundary matters most. Lines cannot
take a polygon offset, so each vertex is moved toward the eye along its own
line of sight — the same pixel, a nearer depth — by three pixels' worth of
the ground's depth at that angle: enough to lie over the drape, nowhere near
enough to show through a bridge deck, a pole or a hill.

**The words** are written on a canvas laid over the stage rather than into
the scene — 3,000 lots would be 3,000 textures. A lot's number goes in when
the lot is big enough on screen to hold it, foreshortened by the angle it is
seen at, so looking down on a town the numbers come in as the camera does,
and in the POV only the lots near the eye are written; a road's name wants
its parcel's length. Nearest first, none overlapping another, a sign the
scene stands up or one of the stage's own controls (the compass, the flood's
scale, the line of help along its foot), none a hill hides, at most 160 — and
the lot the station stands in first, whatever its size.

**What the twin says.** The line under the stage says where the station
stands — *The station stands in Lot 2 on RP64333 (Freehold, 969 m²) · the
road reserve of Railway Street 12 m N · boundaries plotted to ±0.5 m* — or
that it stands in the road reserve, and whose road it is. A click on the
ground adds which parcel the point is in and any easement over it. The
plotting accuracy is the DCDB's own code: 0.1–0.5 m in a surveyed town, 25 m
where the cadastre was compiled off a 1:10,000 map, 126 m in the far west; the
imagery under the lines is flown to 10 cm, so past 5 m the notes say the
boundaries can lie that far from the fences in the photograph. A cadastre that
cannot be asked is a note, and ⟳ Rebuild asks again; over the border the line
says there is no Queensland cadastre in the patch.

**The switches** — *Property boundaries and lot numbers* and *Road parcels* —
are in the Scene panel, on by default and remembered (`mn-twin-cadastre`),
and they hold for the twin inside the Stations map as well. None of it is in
the `.glb`: Blender gets the site, and a boundary is a statement about the
site rather than a part of it.

## Exploring together

With **Explore together** on (the Scene panel; the setting is kept), the twin
joins a room for its station on Supabase Realtime — the project the readings
already live in, so no server of ours — and whoever else has that station's
twin open is drawn in it (`twin-presence.js`):

- **Who.** Each visitor is a figure in the hat, shirt and trouser colours they
  chose (three swatches in the Scene panel, remembered per browser; the
  defaults come from a per-browser id, so a person is the same figure every
  visit), with their name over their head: the local part of a signed-in
  address — the header's own rule — or "Visitor 417" for a stranger. What the
  room carries is that name, the three colours and metres from the station,
  and nothing else: never the address, never the session token, never a
  coordinate on the Earth. It is a public channel, joined with the project's
  publishable key, and that is the rule that keeps it so.
- **Where.** A pose — metres east and south of the station, the look's yaw
  and pitch, the ground/ladder/deck level and the climb, whether they are
  pointing — goes out at most four times a second and only when it changed
  (a keep-alive every five seconds otherwise), and each viewer walks the
  figure from its last pose to the next over the time between. The figure's
  height is worked out where it is drawn, from the level and the ground
  there, because each viewer's ground is exaggerated by their own setting. A
  visitor in orbit rather than the POV is named but not drawn; one who has
  wandered off this viewer's patch is not drawn either.
- **Pointing.** Hold Space in the POV, or press **Point** (a latch), and your
  right arm goes out along your look with a laser to whatever it lands on —
  the ground, the station, the far ground — and a dot there; the others see
  the arm and the laser from your hand, you see the laser from beside your
  eye. Space releases it; Point pressed again does; leaving the POV does.
- **The line under the stage** says who is here ("With you: bao · Visitor
  417"), that you are alone, or why the room could not be reached.
- **The budget.** The project's plan allows a hundred messages a second
  across everything it serves, and a pose to a room of N is N − 1 messages.
  Four a second, only on change, and past four others in the room a visitor
  listens without publishing (the line says so) — five people walking at once
  are eighty messages a second, inside the budget; figures are still drawn
  for up to eight, so a visitor who is listening sees who is there.
- **The wire.** The socket goes the way every database call goes: through
  the site's own Worker where there is one (`/api/db/realtime/v1`, which
  `worker/index.js` carries with the WebSocket upgrade — the fourth service
  on its list), and to the project directly everywhere else. On a network
  that filters by hostname the Worker's route is what makes the room
  reachable at all, and it is the one part of this that a check here cannot
  prove: it wants a socket from a browser on that network.
- **The protocol** is Phoenix's, a hundred lines of JSON written in the
  module rather than fetched as a library — join, heartbeat, presence track,
  presence state and diff, broadcast — every message of which was verified
  against the project before it was written down.
- **The check** stands up a fake room with Playwright's WebSocket routing: it
  reads what the twin sends (the join's config, a track with no address in
  it, poses gated to the rate) and plays a visitor in — joining, walking,
  pointing, leaving — and measures the figure drawn for them. Every other
  check closes off-origin sockets at once, so no run reaches the project.

## Field photos

Where somebody stood with a camera is drawn where they stood
(`docs/field-photos.md` has the rest of it): for every spot in the patch with
field photos — photos within 3 m of each other are one spot — a post at chest
height (1.45 m) on the ground as drawn (the exaggeration slider moves it with
the ground), a camera on it turned the way the first photo there faced and
tilted as it was, a pale wedge the width of the lens's view ahead of it **for
each way a photo from there looked**, and a badge with the count that stays
about one size on screen from across the patch. A click on the badge, the
post or the camera opens the photos taken there; the wedge takes no click,
because it lies on ground people click for its height. The line under the
stage lists every spot by distance and direction from the station, and in the
POV, within 2.5 m of one, *📷 n photos taken here — Enter to look*.

*In the twin* on a photo stands the orbit camera 7 m behind that photo's
camera, looking the way it looked. The photos are asked for by the patch's
box, only for a signed-in editor; signed out, the line says to sign in and
nothing is drawn. None of it goes in the `.glb`.

## Site features, camera views and a photo lined up

`twin-site.js` (TwinSite) draws three things into the twin, through one seam
handed over at build time as the cadastre's is (`loadSite()` in
`digital-twin.js`). All of it is for **signed-in editors**, as the features
are on the map; signed out nothing is asked and nothing is drawn. None of it
goes in the `.glb`.

**The site features** (`docs/site-features.md`) of the station at the centre
*and every station in the patch* — a proposed station beside a gauge carries
its own orifice and cameras — read through `SiteFeatures.rowsFor()`, the same
two-minute cache the station card reads. A point (outlet, pit, benchmark,
board) is a slim post with the map's own glyph on top, facing the eye; a run
(orifice run, cable run, access track) is a flat band in the kind's colour
over a dark casing, laid on the drawn ground a metre at a time and dashed
where the map dashes it. The line under the stage lists them by kind, with
how far and which way each is from the station.

**A camera view** (kind `camera_view`, 0133) is a line from a camera's pole
to the middle of what it should see. The twin stands a pole on the first
point — a footing, a hinged pole, a small cabinet and panel, the camera and
its infrared lamp — and aims the camera at the drawn ground over the last
point. The pole's height and the lens's width are read from the feature's
note where it says them (*8 m pole*, *90° lens*) and are **a 6 m pole and a
70° lens (16:9)** where it does not; the line under the stage marks an
assumed one. What the camera can see is lit on the ground and the water in
the camera's colour: a spotlight at the lens with a 16:9 mask and shadows on,
so hills, banks and bridge decks shade what the lens cannot see (the ground
casts shadows only while a camera view is up). Four lines run from the lens
to the corners of the picture on the ground. *Hide what the cameras see* on
the line turns the lighting and the lines off; **👁 Look through** puts the eye
on the pole with the camera's own lens and draws the picture's 16:9 edge on
the stage — fixed, as the camera is, until Esc or ← Back gives the orbit back
where it was. It answers the siting question for camera gauging (STIV and
its cousins): how much of the water a pole there sees, at low flow and in a
flood — step the flood water while looking through it.

**A photo lined up.** *🖼 Line up in the twin* in the field photo viewer
(placed photos) opens the station's twin and stands the camera where the
photo was taken, 1.5 m over the ground, facing its heading, tilted by its
pitch, with its lens — and lays the photo over the stage at its own shape,
see-through. A phone's position is good to a few metres and its compass to a
few degrees, so the two rarely agree at once: the panel (and a drag, the
wheel and the arrow keys; Shift with an arrow steps) turns, tilts, widens,
raises and steps the camera until the banks and the skyline sit on each
other, and says how far it was nudged. The nudge is kept for the session and
saved nowhere. With the camera views and the station's tower drawn, this is
an indicative photomontage of the proposed works, in the app.

## Flood water

The station's flood levels, stood on the ground as water. It rises from 0 m
on the gauge to the highest level the record holds — **sixteen seconds up,
whatever the range**, so a creek that floods 3 m and a river that floods 16 m
take the same time to watch — is held there for three, let out in one and a
half, and rises again. `flood-stages.js` holds the ladder, the colours and the
cycle (pure: a station record in, numbers and words out); `digital-twin.js`
draws them.

**The colours** are the level the water has passed: a clear blue below minor,
green past minor, yellow past moderate, red past major, and past the AEP
floods magenta through to a dark blue at the rarest — magenta and dark blue
when a station has two AEP levels, the ramp between them shared out when it
has three or four (446 of the 538 stations with AEP levels have all four). The
colour is that of the **furthest level passed in that order** — the classes,
then the AEP floods from the most frequent to the rarest — not of the last one
passed by height, because the two interleave more often than not: of the 115
stations with a major class, an AHD gauge zero and a 1% AEP level, 44 have
major *above* the 1% AEP level. There the water turns magenta before it
reaches major and stays magenta past it, rather than going back to red. The
colour says how rare a flood the water has passed, and it never says less as
the water rises. The tokens are `--flood-water-*` in `styles.css`.

**The levels**, all on one ladder in metres AHD — and stood only on a ground
in AHD (see *Datum*; `FloodStages.onGround`). The flood line says it in a
word (*in m AHD*) with the whole of it on hover, and the Scene panel names
the ground the water stands on and its datum:

- **The flood classes** (minor, moderate, major) are heights *on the gauge*,
  so they are put on the ground through the gauge zero in force — and only a
  zero surveyed to AHD. Of the 1,093 stations with classes, 769 have one;
  196 have a zero on an assumed, a State or an unknown datum, and 127 no
  surveyed zero at all. A class hung from a zero that is not AHD would be
  drawn as confidently as it was wrong, so it is named in the notes (*"…its
  zero is on the assumed datum rather than AHD, so they cannot be put on the
  ground: minor 7 m, moderate 10 m, major 15 m"*) and not drawn.
- **The AEP flood levels** — the row the station card reads
  (`FloodVelocity.pickRow`), already in AHD, so they stand whatever the zero.
- **The floods the river has seen** — HDB's peak flood heights (`0037`,
  `tools/ingest/flood_peaks.py`; `db/README.md` has the rest). The station
  record carries its **five largest floods, one per July–June season, largest
  first**, as `flood_peaks`:

  ```json
  "flood_peaks": [
    { "date": "1893-02-04", "height_m": 16.33, "level_m_ahd": 103.87 },
    { "date": "2011-01-11", "height_m": 15.38, "level_m_ahd": 102.92 }
  ]
  ```

  `height_m` is the height on the gauge as it then stood. `level_m_ahd` is the
  level the water reached, which the database works out through the gauge
  zero **in force on that day** — 129 of these gauges have had more than one,
  and Tinaroo Falls Dam's zero moved by 670 m at the end of 2010 — and leaves
  off where it cannot honestly be had: a zero then on an assumed, a State or
  no datum, or a height that would put the water more than 20 m over the
  gauge's own flood levels (HDB holds a few peaks written in m AHD). **Only a
  peak with a level is drawn**; one without is named in the notes, never
  hung from today's zero. `date` is the day in Queensland where HDB gives the
  hour (its extract is in UTC), else as much of a date as it holds — 1947-01,
  1887. Each is a ring on the staff, smaller than a class's, the highest
  labelled *Highest recorded (date)*, and the rise goes up to it when it is
  the highest level there is — at Gatton, 1893 stands 12 cm over the 0.066%
  AEP level. A flood never colours the water: it is history, not a class.
  A station with no gauge of its own — a proposal beside one — can **take
  its flood history from another station** (`flood_peaks_from`, `0041`, set
  in the station editor): it then has that gauge's floods, placed through
  that gauge's zero, and the notes say whose they are. Proposed Gatton Auto
  takes Gatton's (40444).

**Where 0 m is.** The gauge zero, when it is AHD and sits at the channel the
ground shows — no more than 30 m below the lowest ground by the gauge (a
dam's headwater gauge often reads AHD straight off a zero of 0) and no more
than 10 m above it. Otherwise the lowest ground within 60 m of the station,
and the notes say which and why. A storage's zero is never its bed.

**The channel by the gauge** is the lowest ground within 60 m of the station's
pin — unless that is too high to be the river by the station's own record:
more than 5 m over its gauge zero, or over the lowest of its levels. A pin is
where the hut or pole stands, and that can be up the bank: Gayndah Flume AL's
is 130 m from the Burnett, and the lowest ground within 60 m of it was the
bank's slope at 100.9 m AHD, so no level but major drew any water. Then the
twin looks further — 120 m, 250 m, 500 m — and takes the lowest ground in the
first ring that holds some low enough, and the notes say so.

**Where the water goes.** Not everywhere low. Every sample of the ground
carries the lowest level at which it joins the channel by the gauge — the
least, over every path from the channel to it, of the highest ground on the
path (a priority flood: Dijkstra with *max* for *plus*, once per ground). At a
level, a sample is under water when that is below the level. So a hollow
behind a bank stays dry until the bank is overtopped, and a dam in the next
gully is not flooded by a river it is not joined to. The water itself is one
plane at the level, masked to those samples and cut by the ground in the depth
buffer, so its edge is the true contour wherever the ground makes it.

**The water is only as good as the ground's sampling**, and a bank is where
that shows. The ground is 201 samples a side: 2 m apart at the default 400 m
patch, 8 m at 1600 m. A bank narrower than a few samples is drawn lower than
it is — a step between two samples on a diagonal can pass beside its crest
rather than over it — so water the real bank holds back can cross it here.
The check found this on its own valley first: a bank 4 m wide at the crest
leaked 40 cm under its top at the 2 m spacing, and had to be made
flat-topped to hold. A levee in the twin that fills when it should not is
worth looking at on a smaller patch before it is believed.

**The one simplification worth saying out loud: a level surface through the
whole patch.** A real flood slopes downstream — the AEP sheets give the slope,
a metre in 600 at Gatton — so across a 1.6 km patch the far edges are a
guide, not a map. The line's tooltip says so.

**The staff** is a white post in the channel from 0 m to the top, with a ring
at every level in its colour — the gauge board the water is read against. The
exaggeration slider moves the water and the rings with the ground.

**The levels on a tower.** At a river-gauge tower, every level of the
station's own that falls on the structure — between the foundation slab and
the top of the handrail — is marked on it in the colour the scale gives it: a
band round the mast below the platform, a band round the handrails above it.
The flood classes, the AEP levels and the floods the river has reached are
all marked. Each band has a call-out east of the platform saying what it is
and how high — *Major*, *1% AEP*, *1974 flood* (★ for the highest recorded),
with its height on the gauge and in m AHD. The call-outs are spread so none
sits on another. The heights are the tower's own metres over the ground at
its foot, which is where the water meets the tower at the exaggeration the
twin opens with. Levels borrowed from another station — classes, AEP levels
and the floods it has recorded — are marked the same way, and the notes say
whose they are. The marks show and hide with the water, and
they are not in the `.glb`.

**The scale on the stage** stands the levels up the left of the view, to
scale: ⏸ or ▶ and how high at its head (*14.6 m · moderate*), and under it a
track from 0 m on the gauge at the foot to the highest level at the head, the
water filling it in the colour it has, a mark at every level at its height,
and the level's name beside it — *Major 15.0 m*, *1% AEP 15.1 m*, *Jan 1974
14.6 m*, *Feb 1893 ★ 16.3 m* for the record — on the gauge where every level
has a height on it, else in m AHD. Names are moved off their marks only as far
as they must be not to sit on one another, a crowd of them spread evenly about
where their marks are and a line joining each to its own (`FloodStages.scale`,
pure, so `npm run flood` holds the arithmetic under Node as well as the
drawing in Chromium). Where the stage is too short for every name — the
Stations map on a phone — the least give way and keep their marks: the classes
first, then the highest flood recorded, the AEP levels from the 1%, then the
other floods.

- **Play and pause** at its head.
- **Skip to a level**: press its name, and the water is held there — the name
  says it is the one held.
- **Slide through the levels**: press or drag on the track and the water
  follows the pointer; let go within a few pixels of a mark and it takes that
  level exactly.
- **The keys**, on the track (a slider to a reader): ↑ ↓ a hundredth of the
  way, a tenth with Shift, Page Up and Page Down level to level, Home 0 m and
  End the top.

Anything but ▶ holds the water still. The scale steps aside while a pin is
being moved (its panel has that corner then), and its foot clears the hint
along the stage's foot, however many lines that makes.

**Log.** A toggle beside the scale's head carries its measure: pressed, the
track is *logarithmic*; not, *linear*. The scale opens linear — a metre the
same height all the way up — and a few seconds later turns logarithmic by
itself where the station's levels warrant it, and **Log** lights up. A toggle
rather than a Lin|Log pair, and beside the head rather than under the track,
because a phone's stage is short of both the width the reading needs and the
height the names do. The logarithmic track is measured down from the top:

    t(h) = 1 − ln(1 + (hi − h) / k) / ln(1 + (hi − lo) / k)

0 at the foot and 1 at the head either way; `k`, the bend, is the depth below
the top over which the track is still nearly linear, and under which it opens
out. Down from the top, because that is where a station's levels crowd: at
Gatton (40444) major, the four AEP floods and the 1893 and 2011 floods are seven
levels in the top 1.7 m of a 16.3 m range, a tenth of a linear track, their
names fanned out from their marks; the rise passes all seven in its last second
and a half. Whether the levels warrant it, and which bend, is worked out from
the levels alone on a track of a set height (`FloodStages.logFit`, so it is the
station's answer and not the window's): laid out as the stage lays them out,
how far on average is a name pushed off its mark? The gentlest of a handful of
bends that does about as well as the best is kept — a sharper one than the
levels need spends the track on the top few centimetres — and the levels
warrant it where a linear track pushes the names more than half a name's height
and the bend takes more than a third of that away. Gatton's go from 49 px on
average to 4; a station with only its three classes, metres apart, never
turns, and nearly a third of the stations with levels on the ground do.

The rise runs along the track, so on a logarithmic one it climbs quickly
through the bottom and slowly through the levels — Gatton's water reaches major
two-thirds of the way through the rise instead of in its last tenth. A press or
a drag holds the water where that place on the track stands, and an arrow key
moves it a hundredth of the track, on either measure. The water itself never
moves when the scale does: the marks and names glide to their new places and
the level stays where it was. Pressing **Log**, on or off, is the operator's
choice, kept for that station for the session — rebuilt, it opens as chosen,
and nothing turns it by itself again. The Scene panel's water-level slider
follows the scale's measure too.

**On a phone** — a finger, on a screen whose short side is a phone's, either
way up — the stage is the map's size and little of it, so two things on it
stand down after five seconds and come back for five more when asked:

- **The names** and the lines to them, leaving the marks on the track in their
  colours. A tap on the track brings them back and leaves the water where it
  was (the tap was for the names); a drag moves the water as it always does.
  Focus reaching a name brings them back too, for a keyboard or a screen
  reader. The names are a line tall there as everywhere — the app's 2 rem
  floor for a finger's button had made each 32 px, half over the next.
- **The hint** along the stage's foot folds to the **?** it starts with, and
  the **?** brings it back (pressed while it is up, it puts it away). The
  scale's foot stops above the **?**, so the hint lies over the foot of the
  scale for its five seconds rather than the scale being laid out again.

⏸'s circle is drawn smaller there too, so its pill is a line and a bit tall
rather than a thumb's width; the whole pill, the reading beside ⏸ included, is
what a finger presses to start and stop the rise. A phone's width driven by a
mouse is a narrow window, not a phone, and keeps everything up.

**Turning it off.** Three places, each remembered in the browser (`mn-twin`):

- **The scale** above. On a phone's Stations map it is the only control: the
  line above the stage has no row to spare there, so it stands down.
- **The line** under the stage (in the Stations map, above it): *🌊 Flood
  levels:* ⏸ *Pause the rise* / ▶ *Play the rise*, the reading (*water 10.0 m
  on the gauge, 97.54 m AHD — past moderate*), every level as a button that
  holds the water there, and *Hide the water*.
- **The Scene panel's *Flood water*:** shown or not, animated or not, and a
  slider for the level — moving it holds the water where it is put.

Paused, the water stays where it was caught; a browser that asks for reduced
motion gets still water at the top until ▶ is pressed. While it rises the
scene is redrawn up to 30 times a second — it otherwise draws only when
something moves — and paused it draws nothing at all.

It is a simulation, not the site: **not in the `.glb`**. Editors and visitors
alike see it; the levels are the station card's, and those are public.

### A station with no levels, and a nearby one's

3,710 stations have no heights the twin can put on their ground, and many of
them are a few kilometres up or down a river from one that has. For those the
flood line says so and offers **Use a nearby station's levels…** (a pill on
the stage, where the scale would be, offers it too — on a phone's map it is
the only place that can — and so does the Scene panel's *Flood water*). The offer opens a dialog listing
the **four nearest stations that have levels**: each one's distance and
bearing, its flood heights (the classes on its gauge, the AEP levels in AHD)
and its catchment — the basin by name, the stream, and *same catchment* where
it shares one. **Use these** draws that station's levels here.

The dialog also has a **Datum** column — each lender's gauge zero and the
datum it is on (*Gauge zero 87.54 m AHD (since 1929-09-01)*; *Gauge zero
0.00 m, assumed datum — not AHD*, in the warning colour; *No surveyed gauge
zero*), since that decides what can cross — and says the datum here: what
this ground is and that it is AHD (*Queensland's DTM*, or *~30 m terrain
tiles, put into AHD from EGM96 (AHD = EGM96 − 0.34 m here)*), the height of
the channel by the gauge, and that every height drawn is in metres AHD.

How the heights cross from there to here is the operator's choice, and the
dialog asks:

- **As heights on the gauge, laid over this station's channel** (the
  default). Each level becomes a height over the lowest ground by this gauge:
  a minor class of 3.0 m is water 3.0 m over this channel's bed — at
  85.00 + 3.0 m AHD over a channel at 85.00 m AHD. Only heights *over* the
  other gauge's zero cross, so the datum that zero is on does not matter for
  a class. An AEP level or a recorded flood is in AHD, and is brought down to
  a gauge height through the other gauge's zero — only an AHD one; where its
  zero is not AHD its AEP levels are left out, with a note, and its floods
  are taken at the gauge heights HDB recorded. The better guide across a
  river's fall, which on a creek is a metre a kilometre. The reading says
  *m over the channel*, not *on the gauge*: the gauge they are on is not here.
- **As the same heights in metres AHD** — the other station's own ladder,
  unchanged: right only a short way along the same reach. Its classes cross
  only through an AHD zero; its AEP levels and floods are AHD already. Its
  gauge is not here, so 0 m is this channel and no level is called a height
  on a gauge — a level's title says what it was on the lender's (*7.00 m on
  Gatton's gauge*), and what the lender's own record says about itself is
  marked as its (*From Gatton's record: …*).

Either way the water is in metres AHD on this station's ground in AHD, and
**every datum the levels crossed is said** (`FloodStages.datumWords`): a note
*Datums of the borrowed levels —* with what the lender's heights are measured
from, how they were carried and what they are in here, e.g.

> Gatton: its flood classes are metres on its gauge, over a gauge zero of
> 87.54 m AHD (since 1929-09-01); its AEP levels are metres AHD; the floods it
> has recorded are metres AHD. Carried as heights on Gatton's gauge, 0 m laid
> on this station's channel at 85.00 m AHD: a level h m on that gauge is drawn
> at 85.00 + h m AHD here, whatever datum its zero is on; its AEP levels and
> floods brought down to gauge heights through its AHD zero first. Drawn in
> metres AHD on this station's ground — Queensland's DTM, in AHD.

The same three lines are under *From*, *Carried* and *Here* in the Scene
panel's *Flood water*, and the flood line's *in m AHD, over this channel* (or
*in m AHD, as lent*) carries them on hover.

A station whose own classes are on an assumed or a State datum — which the
twin cannot put on the ground — is offered **its own** first, as heights over
its own channel, and its datums say that zero is not AHD. Borrowed levels are
drawn only in the twin and only for the session; nothing is saved to the
station. The notes, the flood line and the Scene panel all say whose they
are, how far off, and that they are a guide, not a model — and **change** or
**stop** is on the line. A new choice, or stopping, takes every note the last
one brought with it.

## Flood velocity

The station card's indicative flood velocity (`flood-velocity.js`: Manning's
equation, V = (1/n)·R^⅔·S^½, R taken as the depth, held to critical flow) is
worked out again in the twin on the ground the twin can see, in the **Flood
velocity** panel of the 🧊 pane, with every assumption the operator's to
change. The card's *How the velocity is worked out* has a way in: **🧊 Work it
out in the digital twin** opens the station's twin with the water coloured by
its speed, the flow line drawn and the pane at the panel.

**At the station** the panel gives two figures for the water on screen, and
they move with it as it rises — *in the channel by the gauge*, over the twin's
0 m (the gauge zero where it sits at the channel, else the lowest ground
within 60 m; the panel says which), and *at the station's ground*, the twin's
height at the pin. Those are the card's channel and floodplain, measured on
this ground rather than on the sheet's one ground height, which can be at a
point 29 km away. *At every level* tables both for each level the water is
drawn at (the classes, the AEP levels, the floods recorded), each level a
button that holds the water there, and the panel ends with the card's own
figures for comparison.

**The assumptions**, each kept for that station for the session — nothing is
saved to the station, and the panel says to enter on the AEP row in the
station editor whatever should stand; **Back to the card's assumptions** drops
them all:

- **Slope**: the card's (the sheets' same-stream figure, or the default for
  the ground height, said as the card says it); the flow line's (below); or
  one entered, *1:N*. Whichever it is is held between 1:10,000 and 1:50, and
  the panel says when it was.
- **Roughness**, Manning's n for the channel and for the floodplain, each a
  row of Chow's table (*Open-Channel Hydraulics*, 1959, table 5-6, the
  "normal" values): a channel from *clean and straight, full stage* (0.030)
  through the card's *clean and winding, some pools and shoals* (0.040) to
  *very weedy, deep pools, or a floodway with heavy timber* (0.100); a
  floodplain from *short pasture* (0.030) through the card's *light brush and
  trees* (0.060) to *dense willows* (0.150). A roughness the station records
  for its setting (`manning_n`) is where its own setting starts.

**Coloured by speed.** *Colour the water by its speed* (a setting, kept like
the others) gives every sample of the water the same equation with its own
depth — the level less the ground there — and the channel's roughness where
it is under water before the river reaches the station's own feet (its fill
level below the ground at the pin), the floodplain's elsewhere. That is how a
one-dimensional model shares a cross-section's flow among its slices — one
slope, each strip its own depth and roughness — laid over the patch, and no
more than that: no momentum, no backwater, no direction. The bands are
**under 0.5 m/s, 0.5–1, 1–1.5, 1.5–2, 2–3, and 3 and over**, one blue from
pale to deep (`--flood-speed-*`, checked for even steps of lightness): a
magnitude, so a single hue whose depth says more, never a rainbow. The water
is drawn a little more opaque (0.8) so the colours read, a dry sample carries
the palest band so the water's filtered edge fades to slow water as it should,
and a key stands at the stage's foot on the left, above the hint: the bands in
a bar, the speed in the channel by the gauge beside its title (*gauge ≈ 2.4*)
and a mark over the band it is in. The scale on the right still colours its
track by the levels passed. A speed band says nothing of hazard, which is
depth and speed together: this is not a flood map or a hazard map, and the
caveat along the stage's foot stays.

**The flow line.** A line through the station parallel to the flow is the
obvious thing to read a slope along, and on real ground a straight one fails
more often than it works: a river bends inside 400 m, the station stands 20 to
100 m from the channel, and a straight line out of a bend climbs the valley
side. So the line follows the channel (`FloodVelocity.flowLine`): the path of
least cost from the channel by the gauge out to the patch's edge both ways,
where a step costs more the higher it stands above the lowest ground within
20 m of it, and above where the line began. That keeps it on the bed of
whatever channel the gauge is in, round every bend. Its two ends are the two
cheapest places it reaches on a ring near the patch's edge, at least 100°
apart seen from where it started; the lower end is downstream. The slope is
the median of the slopes between pairs of points along it (Theil–Sen), which
a bridge deck, a weir or a pool's flat water moves little. Drawn (*Draw it on
the ground, with arrows downstream*, a setting), it is a white ribbon cased in
near-black with eight arrowheads, riding on the water wherever the water is
over it; the panel has its profile — the ground along it from the upstream end
to the downstream, the fitted slope dashed, the gauge marked, and a pointer
reading off any point.

Two things the line says about itself:

- **No channel stands out** when, at either end, reaching the ring there cost
  less than twice what a metre of the ring typically costs. The usual reason
  is the gauge's 60 m reaching a drain or a gully rather than its river — at
  Waterford and Beenleigh it does. **Trace from the point clicked** traces it
  again from the lowest ground within 12 m of the last point clicked on the
  ground: click the river, then press it. **Trace from the gauge** puts it
  back.
- **It falls too little to tell** when fewer than 60% of its pairs of points
  agree which way it falls — a pool, whose flat water the LiDAR reads as
  ground.

**What the ground can and cannot say.** LiDAR does not see through water: in a
pool its "bed" is the water surface on the day it was flown, flat between
riffles. Measured at 27 Queensland stations against the slope the sheets'
modelled 1% AEP flood surface gives between same-stream gauges, the line's
slope was within a factor of two of the sheets' at 9 of 24 over a 400 m patch
— Gatton's reads 1:5,000 against the sheets' 1:580 — and at 17 of 27 over a
1,600 m one, 13 of the 20 there that it calls clear. The card's default for
the ground height is within a factor of two at 57% of the rows that have a
sheet slope. So the line's slope is offered beside the card's, never in its
place, the panel says how long a reach it was read over, and on a patch under
1,600 m it offers **Read it over 1,600 m**, which rebuilds the twin on the
widest patch. Tracing it costs about 50 ms on a 201 × 201 ground.

**What it is not.** R is the depth, so a deep, narrow channel reads fast — the
card's own caution above 5 m/s — and there is no cross-section, no
discharge, no flow direction off the line, and one level surface through the
patch. It is the card's equation with the twin's ground under it. None of it is
in the `.glb`.

## The Ground truth panel

Side by side: the station's recorded height (surveyed, or modelled with its
`elevation_source`), the ground at the pin from the model the scene stands on,
the difference, what Elvis says at the point and which dataset it read, the
relief in the patch, and the imagery. And the one thing worth knowing about
that difference, from `tools/elvis_station_elevations.py`'s audit of the
whole file: a recorded height well above the ground at the pin usually means
**the coordinate is the gauge down in the channel and the mark is the hut on
the bank** — a flag on the position, not a correction to the height.

## The renderer

three.js, ~750 KB of WebGL, fetched on the first visit to the tab and never
for a session that does not come here — MapLibre's terms in `map-3d.js`.
Like MapLibre 6 it has no UMD build any more: r160 was the last, and it
prints a deprecation warning on every load. So it arrives by a dynamic
`import()` of the pinned ESM build (`three@0.185.1/build/three.module.min.js`,
the last release that ships a minified one) from inside the module, as
`map-3d.js` brings in MapLibre (#190). Those are the two places this app uses
a module, and each is a call from inside a function, not a change to what
kind of page this is (#129): `index.html`
stays classic scripts in one global scope, and `npm run toplevel`, `names`
and `smoke` parse and run `digital-twin.js` as such. The build imports its
core by a relative path, so no import map is needed and file:// still works.

Under the test harness three is served from the `three` devDependency
(`test/lib/network.mjs`), so no check needs the network for it.

## Blender

The **⬇ Download .glb for Blender** button writes a glTF 2.0 binary — written
by the module itself rather than through three's `GLTFExporter`, which would
be a second module to fetch for a format this scene needs a twentieth of.
In it:

- every mesh, one node each, with its transform baked into the vertices: the
  ground (with normals and UVs), the pole and its band, the figure's parts;
- the imagery as an embedded JPEG on the ground's material;
- `asset.extras`: the station id, name and number; the origin's lat/lon, AHD
  height and datum; the ground's source, sample spacing and attribution; the
  imagery's source; the pole and figure dimensions; the exaggeration; when it
  was generated.

Metres, y up, origin on the ground at the pole. **Blender: File → Import →
glTF 2.0**, and it lands z-up (x east, y north, z up) with the imagery on the
ground. `tools/blender/import_twin.py` does the ten clicks after that — units,
a sun from the north, a camera framed on the pole, the header's coordinates
written onto the scene as custom properties, and optionally a render:

```sh
blender --background --python tools/blender/import_twin.py -- twin-loudoun_br_al-400m.glb --render twin.png
```

### Point clouds — not built

No point cloud is read, and no issue tracks reading one. The scene is built to
take them: `three.Points` would draw a cloud in the same metres-from-the-pole
frame the mesh is in, and the `.glb`'s header carries the origin a LAS/LAZ
file's coordinates have to be shifted by. Elvis is the
source: its point-cloud coverage is published as tiles
(`s3-ap-southeast-2.amazonaws.com/fsdf-elevation-tile-cache/POINT_CLOUD/{z}/{x}/{y}.png`,
the same cache `map-elvis-coverage.js` reads the DEM coverage from, and one
whose CORS allows only Elvis's own origin) and the data itself comes from a
download job. A LAZ decoder in the browser is a library decision the way
three.js was, and belongs to whichever issue takes this up.

## What the network has to allow

| Host | For | Notes |
|---|---|---|
| `spatial-img.information.qld.gov.au` | the ground, the imagery, the horizon's inner sheet and its imagery | ArcGIS ImageServers, CORS reflected; a new host for this app — `spatial-gis.information.qld.gov.au` (cadastre, contours, survey marks) is the one already allowed |
| `unpkg.com` | three.js, once a session | already allowed for Leaflet and MapLibre |
| `s3.amazonaws.com` | the ~30 m tiles, as a fallback and for the horizon's outer sheets | already allowed for every profile |
| `server.arcgisonline.com` | Esri imagery, as a fallback | already allowed for the Satellite base |
| `api-elevation.fsdf.org.au` | the height at the pin | already allowed for the station card |
| `spatial-gis.information.qld.gov.au` | where the bridges are (RoadsAndTracks layer 22, OtherTransport layer 160); the patch's parcels (LandParcelPropertyFramework, *Cadastral parcels*) | already allowed for the cadastre, contours and survey marks |
| `overpass-api.de`, `overpass.kumi.systems` | bridges outside Queensland, or when the State cannot be reached | already allowed for the rivers layer |

See `docs/floodwarning-net.md` for why a hostname the Bureau's filter has never
categorised is denied by default, and what to ask for.

## The check

`npm run twin` builds the world itself: the State's service is answered with
a tiled 32-bit-float GeoTIFF of a closed-form surface in the exact layout the
real one uses, so every vertex of the mesh is arithmetic — the half-sample
request box, the heights at the pixel centres, the pole's foot at the origin,
the figure's feet on the ground where it stands, the exaggeration scaling the
relief and nothing else, the station as built (which of the two the record
picks and why, the kit inside by telemetry, the plate, the pole's door
opening on approach and shutting on leaving; the tower's mast, rails, rungs
and cabinet, the ladder taken by walking into it, the deck at the top with
the door opening on its own, the toe boards holding, and the way down), the
room (what the twin sends, a visitor played in and drawn, walked, pointing,
gone; the pointer's own laser on the ground; the notes folded on a phone with
the stage keeping the room), the horizon (its innermost square the patch's edge
vertex for vertex, each far vertex on its sheet's height at its own latitude
and longitude read off the fixture the way `terrain.js` reads a tile, less
the Earth's curve, the lift at the edge fading out, the far shell drawn
first, the switch and what it saves, the tiles gone leaving the State's
sheet alone and a note), the `.glb`'s chunks and positions read back out of
the binary with the horizon left out, each fallback by breaking one host,
walk mode at eye height, and the renderer going with the tab. It needs WebGL2, which Playwright's Chromium
has through SwiftShader, and skips rather than fails without it.

`npm run twinsite` holds what the owner asked the site to be, on a valley
the check makes about whichever station is under test: the collector, the
staff gauge, both, and the red post measured off the scene's own bounding box
(and the pole and the tower where the record is sure); a neighbour 129 m off
built where it is, on its ground, named, and its name going to its twin; a
bridge across the creek at Gatton's listed crossing height and, for a station
with none, at its banks — and a road network that will not answer, said out
loud; the 10 cm drape round the station; a station with no levels offered the
four nearest with theirs, one chosen and drawn over the channel, and stopped;
the lines folding after the delay, waiting while the focus is in them, and
staying as pressed; and the offer at zoom 17, the hand-over only when pressed,
← Map at the same zoom, × until the next zoom in, and Zoom to station all the
way in. `npm run twinpin` moves a pin: on the twin's tab with no map (a real
pointer drags the post, a click puts it, Escape ends only the move, Save
writes the database's current copy with only the position changed and none of
its lists, and the twin rebuilds on the new spot), inside the Stations map's
twin, and in ⛰️ 3-D (the pin on the terrain, a click moved to MapLibre's own
coordinate for the pixel and not the flat map's, a real drag, cancel).

`npm run twinarea` holds the area and the heights read off it, on the same
valley with a second bridge 640–720 m east of the station: an area made one
that can be built, and a plain square sampled as it always was; the far
bridge offered by name and distance and one press building the rectangle
that holds it — the raster asked for (nx × nz, grown by half a sample), the
mesh's corners on the patch's corners and the station's own sample at the
origin, every height the valley's, the bridge drawn whole, the water laid on
this ground in the fill and in the mask as drawn, the horizon's innermost
ring the patch's edge vertex for vertex and its rings ending square on the
first sheet, the area kept for the station; a side typed in, and Back to the
square; the 3.2 km square at 401 a side and Fine on a 400 m one; the twin put
aside, Escape putting it back, and a rectangle dragged on the map that leaves
the station out, widened to hold it; the readout beside a real pointer saying
the ground a ray from it meets, in m AHD and m LGH; whose gauge — the
station's own, the channel bed, a typed level, another gauge near by, each
kept — and a station with no zero given no gauge height; two clicks
pinning A and B, the distance, the fall and the cross-section between them;
and the flood peaks near Gayndah's flume — January 2013 one group across the
flume, the weir and the town, each peak on its own gauge, in m AHD, as a
gauge height and against the reference's, the reference changed to Gayndah
and every figure with it, no cell cut off in the pane.

`npm run twincadastre` holds the cadastre, on a curved valley the check makes
and a neighbourhood it lays over it in the service's own shape — two lots and
a third across Railway Street, a T-junction with North Street whose square
shares its corners with the four road halves, an unlinked remnant, an
easement, a creek, a reserve the DCDB calls "Road", Lot 2 recorded twice and
a strata lot over the station — with the stub honouring the query's `where`
and paging as the live service does. The geometry first, under Node: heights
on the triangles, not bilinear; a boundary cut at every grid line and
diagonal so each piece lies in one triangle; the label point inside an L; the
accuracy codes. Then on the page: the question asked; every line on the mesh
three draws, found by a ray; the reserve one piece, its frontage drawn once;
the station's lot, tenure, area, road and accuracy in words; a click naming
the road, the lot and its easement, the junction and the unnamed reserve; the
labels looking down, standing in the lot, clear of the signs and of the
stage's own controls; **the lines
drawn over the 10 cm drape at a slant** (red with the pull toward the eye taken
out); the exaggeration; the two switches, and nothing asked while both are
off; pages, a coarse plot, a service that will not answer, and New South
Wales; and the twin inside the Stations map.

`npm run flood` holds the water. `flood-stages.js` first, under Node, against
real station records: the classes through the zero in force and only an AHD
one, the AEP row the card reads, the peaks, the colours and the one that never
goes back down, where 0 m is and why, and the cycle. Then the real Gatton
levels — minor 7, moderate 10, major 15 m on a zero of 87.54 m AHD, four AEP
levels from 102.69 to 103.75 m AHD — stood on a valley the check makes the
same way `twin` makes its ground: a channel with its bed at 89 m, a floodplain
at 98 m, a hollow 96 m deep inside a bank whose crest is 103 m, and rising
ground to the east. So where the water should be is arithmetic: below
moderate only the channel is wet, at major the floodplain is and the hollow is
not, past the bank's crest the hollow fills too. Every level is passed in
order in its colour on the slider; the rise is read against its own clock,
not the wall's — SwiftShader draws a handful of frames a second, so what is
asserted is that each frame puts the water where the cycle says for the
moment it was drawn; and the pause, the pill, hiding it, the Stations map's
line (and on a phone its pill), reduced motion, an assumed-datum zero, and
nothing of it in the `.glb`. The flood velocity is held on the same valley:
the two figures at the station are the module's own, the water coloured by
speed is read texel by texel through the plane's UVs against each sample's
own depth and roughness, and the flow line, the roughness, the slope entered,
the trace from a clicked point and the way in from the station card are each
driven for real. `npm run floodlevels` holds `FloodVelocity.flowLine` under
Node on patches of the twin's own shape — a straight channel, a meander, a
weir, a pool, a plane, and a drain against a river.
