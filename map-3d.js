// MegaNet — map-3d.js
//
//   Map3D   the Stations map in three dimensions: the ground with its real
//           relief, the same base map draped over it, the same pins, the same
//           links, and — when asked for — the line of sight over each hop
//           drawn as a vertical sheet between the ray and the ground under it.
//           And, until turned off, water rising through the heights of the
//           ground in view: an animation of how the land lies, not flood
//           modelling (see "The rising water").
//
// After core.js, before init.js — index.html holds the order and the reasons.
// Reaches back to core.js for `state`, cssVar, announce, esc, escAttr, destPoint, ROLE_LABEL,
// acmaHaversineKm and the words for moving a 3-D view (viewMoveWords,
// viewKeyWords); across to terrain.js for the ground profile, to
// path-profile.js for the physics (pathAnalyse, pathPropOf, stationAntenna, earthBulge, rmSystemOf,
// PATH_DEFAULT_*), to map-controls.js for the panel it is opened from, to
// map-sites.js for what the repeater site finder drew (MapSites.drawn, select,
// dimOthers), to map-draw.js for Draw & measure (MapDraw.drawn, drawnLive,
// click3d, move3d, select, finishLine, flatAgain), to map-photos.js for the
// field photos' pins (MapPhotos.drawn, badgeHtml, conePath, open), to map-polar.js for the polar
// coverage plot's image (MapPolar.drawn), to map-multipath.js for 〰️ Echoes'
// own layer (MapMultipath.on3d, off3d), to map-leader.js for the
// station card's leader (MapLeader.sync, reveal), to flood-stages.js for the
// twin's rise (FloodStages.cycle, RISE_S, HOLD_S, DRAIN_S), to site-features.js
// for the stations' site features (SiteFeatures.drawn, LOOK, MIN_ZOOM,
// glyphSvg, popupHtml, refresh; SITE_FEATURE_KINDS' dashes), to map-mini.js
// for the minimap (MapMini.camera, element), and to app.js for
// showStationCard, primaryRole and the base-map choice. Every one of those is called from
// inside this file's own functions, so its position among the modules is free.
//
// ── Why a second map rather than a 3-D Leaflet ───────────────────────────────
// Leaflet draws into a 2-D canvas and has no camera: there is no pitch, no
// bearing and no z, and no amount of work on top of it produces one. A
// three-dimensional view is a different renderer, and the honest way to have
// one is to have one — so this is a MapLibre GL map in WebGL, living in the
// same rectangle, fed by the same data, and torn down when it is not being
// looked at.
//
// The seam is the thing to understand. This module does **not** re-derive what
// to draw. `refreshMapLayers()` in app.js has already decided which stations
// are on the map, which links are drawn, which are hidden, which are culled by
// the distance slider, what colour each line is under whichever colouring is
// running (MapFreq / MapFade / MapLos), which pins are matches and which were
// pulled in by a pass range, and what the focus dim has done to all of it. All
// of that lands on ordinary Leaflet layers in `state.mapLines` and
// `state.mapMarkers`, each carrying its geometry and its resolved style. So
// this module **mirrors those two arrays** into GeoJSON and lets MapLibre drape
// them over the terrain.
//
// That is the whole reason 3-D cannot drift from 2-D: there is no second
// opinion for it to drift towards. A colouring added to the Stations map next
// year is in the 3-D view the day it lands, because the 3-D view is reading the
// lines that colouring painted. The alternative — re-running passRangeLinks(),
// backboneLinks(), the filters and the three classifiers here — is a
// second implementation of eleven modules' decisions, and the first time the
// two disagreed the map would be lying in one of its two modes with nothing to
// say which.
//
// The repeater site finder is mirrored the same way and kept apart from the
// network. MapSites draws its search area, rings, paths and numbered pins on
// Leaflet layers of its own and hands them over through `MapSites.drawn()`;
// this file reads them into a source of its own (`mn-sites`) and DOM markers
// of its own, and never into `mn-links` / `mn-stations`, which are the
// network's and nothing else's — the check holds those two to exactly what
// `state.mapLines` and `state.mapMarkers` hold. MapSites also owns one number
// this view applies: how much of *everything else* to show while the finder
// is in use (`dimOthers()`, 1 when it is idle), which fades the network's
// links, pins, the What is here mark and the sheets — and not the base map or
// the elevation drape, which are the ground the candidates stand on and have
// sliders of their own, exactly as in 2-D.
//
// The field photos' pins are the third thing mirrored, and on the same terms
// (#200): `MapPhotos.drawn()` is the pins that module put on the 2-D map —
// after its one query, FieldPhotos.spots() and its merge — and this file reads
// them into a source (`mn-photos`) and DOM markers of its own. It never asks
// for a photo. "Photos around here" is the 2-D map's question, and the 2-D map
// under the canvas follows the camera (see "One view"), so it is asked about
// the ground the camera is looking at.
//
// The pin being moved (map-move-pin.js) is the fourth, and the only one that
// talks back: `MapMovePin.drawn()` is read into a source (`mn-movepin`) and a
// draggable DOM marker, and a drag or a click on the terrain is handed to
// `MapMovePin.moveTo()` / `pick()` with MapLibre's own coordinate for it —
// never Leaflet's, which for a pixel on a tilted view is somewhere else.
//
// Draw & measure (map-draw.js) is the fifth, and talks back the most. What it
// drew — pins, lines, circles, boxes, notes and their measurements — is read
// off `MapDraw.drawn()` as ground and draped on the terrain (`mn-draw`), with
// the pins, notes and labels as DOM markers wearing 2-D's own markup; what is
// being clicked out — the dashed ghost, the snap's ring, the profile cursor —
// comes off `drawnLive()` into a source of its own (`mn-draw-live`), because
// it changes with every mousemove and the shapes do not. And the tools are
// driven from here while this view is up: an armed tool takes the click ahead
// of everything else, as it does in 2-D, and the click, the pointer's moves
// and the double click that finishes a line go to MapDraw with the terrain's
// own coordinate and a `view` of this camera (drawView), so a vertex lands
// on the hillside under the pointer and the snap is to the pin drawn there.
//
// A station's site features (site-features.js) are the sixth, and the
// photos' arrangement again: `SiteFeatures.drawn()` is every feature that
// module put on the 2-D map — the access tracks, the orifice and cable runs,
// the pits, benchmarks and gauge boards — read into a source of its own
// (`mn-sitefeat`). The lines are draped, so an access track runs up the
// valley it was driven up; the points stand on the ground as 2-D's own
// glyphs, under the station pins as their pane is in 2-D. A hover says what
// one is and a click opens 2-D's own popup over it. It asks the database
// nothing; what SiteFeatures does differently while this view is up — a lower
// zoom floor, for a camera that sees kilometres — is that file's ("Tilted").
//
// The route to a station (map-drive.js) is the seventh, and the photos'
// arrangement once more: `MapDrive.plan()` is what 🛣️ Route on map drew — the
// stretches in the order they are driven, each with 2-D's own colours — read
// into a source of its own (`mn-drive`) and draped, so the road climbs the
// range it climbs. And it is the one thing here that can take the camera:
// while the route is driven (map-drive-mode.js), the camera is put where the
// car is, heading up and tilted, every frame, and what would otherwise move
// with it holds still (see "Driving", below).
//
// The Queensland cadastre — Map display's property boundaries (map-lots.js)
// and road parcels (map-roads.js), the layers Queensland Globe draws — is
// draped like the elevation ramp rather than mirrored like the pins: each of
// those files hands over a tile template for its own export, styled by its own
// code (`tiles()`), and this file adds it as a raster source when that layer's
// switch is on (syncCadastre). Not a mirror of what they drew in 2-D, because
// that is one box around the middle of the view and a tilted camera sees to
// the horizon.
//
// ── Why the library is fetched rather than listed in index.html ──────────────
// MapLibre is ~1 MB of WebGL renderer. Leaflet is in index.html because half
// the tabs are unusable without it; this is one optional mode on one tab, and
// most sessions never open it. So it is imported on the first ⛰️ press and
// never again — which also means `npm run smoke`, which opens all twenty tabs
// and never presses anything, does not pay for it and is not exposed to it.
//
// ── Why it is imported, and pinned to 6.x (#190) ─────────────────────────────
// MapLibre 6 ships ESM only: `dist/maplibre-gl.mjs`, no UMD file, nothing a
// plain `<script src>` can load. 5.24.0 was the last UMD build, and it was this
// file's pin until #190 — when 5.x had gone five months without a release while
// 6.x had shipped thirteen minors, so staying put was already staying on a line
// nobody fixes. A bundler was never on the table (docs/floodwarning-net.md: no
// build step; #129 says why). What was left is what digital-twin.js already
// does for three.js: a dynamic `import()` of the pinned build from inside
// loadLib(). `import()` is a call made from a function, not a change to what
// kind of page this is — index.html stays classic scripts in one global scope,
// and `npm run toplevel`, `names` and `smoke` still parse and run this file as
// one. The module's exports are what `ml` holds; there is no `maplibregl`
// global any more, and nothing here wants one.
//
// The two things that wanted checking rather than assuming, and how they came
// out:
//   * **The worker.** The ESM build finds `maplibre-gl-worker.mjs` beside
//     itself (import.meta.url), and a page may not start a worker from another
//     origin. MapLibre 6 handles that itself: a worker URL on another origin is
//     started as a same-origin `blob:` module worker whose one line imports the
//     real file, over CORS, which unpkg answers with `*`. So nothing is set
//     here — no setWorkerUrl, no copy of the worker on this origin.
//   * **file://.** The module itself imports from a file:// page as from any
//     other: it is on https://unpkg.com with `*` on it. Its worker does not.
//     On a file:// page Chromium will not start a *module* worker from a
//     `blob:` URL at all — not MapLibre's, not a one-line one — though it
//     starts a classic one, which is all 5.x ever used. So off http(s) this
//     file fetches the worker itself, takes off the one line that makes it a
//     module (its closing `export{…}`: it has no imports and no
//     import.meta), and hands it to MapLibre as a classic script — a data: URL
//     whose last word is `.cjs`, the ending MapLibre reads as "classic", which
//     it then starts from a `blob:` as it would any other worker on another
//     origin (classicWorker below). Over http(s) none of that runs and the
//     worker is MapLibre's own. test/map3d.mjs opens the 3-D view from a
//     file:// page as well, so a MapLibre that changes how it starts its
//     worker fails there rather than in a field laptop's browser.
//
// What would move the pin: a 6.x minor is an ordinary upgrade (the version
// below, the `maplibre-gl` devDependency in test/package.json, and
// `npm run map3d`). A 7.0 is a reading of its changelog first — 6.0 removed
// `map.transform`, which pinScale() used to read.
//
// ── Every failure here is loud ───────────────────────────────────────────────
// terrain.js's rule, and it reaches further in 3-D than it does in a profile:
// a hillside that failed to load is *flat ground* on screen, and flat ground
// between two stations reads as a clear path. So a DEM that cannot be had, a
// WebGL context that cannot be created and a library that cannot be fetched
// each say so in the panel, in as many words, rather than leaving a plausible
// picture on screen.
const Map3D = (function () {
  // ── the library ──
  // The ESM build, imported (see the header). It starts its worker from
  // `maplibre-gl-worker.mjs` in the same directory, so the two are one pin.
  const LIB_VER = '6.13.0';
  const LIB_JS  = `https://unpkg.com/maplibre-gl@${LIB_VER}/dist/maplibre-gl.mjs`;
  const LIB_CSS = `https://unpkg.com/maplibre-gl@${LIB_VER}/dist/maplibre-gl.css`;
  const LIB_WORKER = `https://unpkg.com/maplibre-gl@${LIB_VER}/dist/maplibre-gl-worker.mjs`;

  // The same terrarium tiles terrain.js already decodes for every elevation
  // profile in this app — same host, same encoding, same ~30 m SRTM, same
  // keyless open data — read here by MapLibre's own decoder instead. Two
  // consumers of one source rather than two sources, so the relief on screen
  // and the clearance in the profile card are the same ground.
  const DEM_URL     = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
  // The service itself serves to z15 (z16 is a 404), but the data behind it is
  // ~30 m SRTM and past z12 the tiles are resampling their own pixels —
  // terrain.js stops there for that reason and so does this, so the relief on
  // screen and the clearance in the profile card are the same ground at the
  // same resolution. Declaring it is also what makes MapLibre *overzoom* the
  // z12 tile rather than fetch four times as many for no more terrain.
  const DEM_MAXZOOM = 12;
  // raster-dem defaults to 512 in the style spec and these tiles are 256. Get
  // this wrong and MapLibre reads each tile as covering a quarter of the ground
  // it covers: the relief still renders, and every hill is in the wrong place.
  const DEM_TILE_PX = 256;

  // How far from the pointer a radio path still counts as clicked, in screen
  // pixels. A line layer draws at two or three of them, and MapLibre hit-tests
  // exactly what it drew: at 70° of pitch a bare point query asks the user to
  // land on a two-pixel target that is also foreshortened. Leaflet gives its
  // polylines this tolerance for free; MapLibre has no equivalent, so the box
  // is written out here.
  const LINK_HIT_PX = 5;
  // And a pin's. A pin is billboarded but still shrinks with distance
  // (`circle-pitch-scale`), so one a few kilometres up a tilted view is a dot
  // of two or three pixels — and a near miss on it used to be a click on the
  // path running into it, which opened the path card instead. A finger is
  // given more. The pin the pointer is actually on still wins (stationAt).
  const PIN_HIT_PX = 6;
  const PIN_HIT_PX_TOUCH = 12;

  // The pitch the camera opens at, and the pitch the tilt button puts it back
  // to. Named because two things now depend on it being the same number: the
  // camera build below and ⛰️'s tilt control, which flattens to nil on the
  // first press and returns *here* on the second (see resetTilt).
  const PITCH_HOME = 62;

  // ── The elevation drape (#194) ──────────────────────────────────────────
  // `MapElevation` paints ground height into a colour ramp on the 2-D map, and
  // until this it simply vanished when the map was tilted: it is a Leaflet tile
  // layer, and every Leaflet pane is under the canvas in this mode. Which is
  // the one layer whose absence is *least* obvious here, because the 3-D view
  // already shows relief through shading — the hills are still there, just no
  // longer coloured by height, and nothing says the switch stopped applying.
  //
  // It is drawn here as a raster source served by a custom MapLibre protocol.
  // The protocol fetches the same terrarium tile from the same URL and hands it
  // to **MapElevation's own painter**, so the bands, the hillshade and the
  // relief switch are that file's and there is no second copy of them here.
  // That is this module's standing rule (see the header) applied to a raster
  // instead of to a line: the first thing that computes its own answer is the
  // first place the two modes can disagree.
  //
  // `?r=` is in the tile template rather than being ignored: MapLibre caches by
  // URL and the relief switch changes the pixels behind the same z/x/y, so the
  // token is what makes a toggle repaint instead of showing yesterday's tiles.
  const ELEV_PROTO = 'mn-elev';

  const SHEET_SAMPLES = 48;   // per hop. MapLos uses 64 for a yes/no verdict;
                              // a sheet is a picture and reads the same at 48,
                              // at three quarters of the tiles
  const SHEET_CONC    = 3;    // profiles in flight; Terrain dedups tiles beneath
  const SHEET_MAX     = 80;   // hops given a sheet at once — see sheetBudget()

  let ml       = null;   // the library's module namespace, once imported
  let libP     = null;   // the in-flight load, so two presses fetch once
  let libErr   = null;   // why the library could not be had, if it could not
  let map      = null;   // the MapLibre map, while 3-D is open
  let leaflet  = null;   // the Leaflet map it shadows (Map3D.attach)
  let host     = null;   // the div it draws into
  let ready    = false;  // style loaded — nothing may be added before this
  let demFails = 0;      // DEM tiles the renderer could not fetch
  let elevReg  = false;  // the elevation protocol, registered once per page
  let elevKey  = null;   // the tile template the drape is currently built on
  let refKey   = null;   // the reference services draped over the base (syncBaseRefs)
  let polarGen = null;   // which of MapPolar's paints is draped (#188), or null
  let areasKey = null;   // which picture of Views' repeater areas is draped, or null
  let groundGen = 0;     // the trees asked for last; an older answer is dropped
  let groundTimer = null;
  let groundMeta;        // the buildings tiles' meta.json: undefined unknown, null not built
  let groundTrees = null; // what the last trees answer said ({ trees, capped, … }) for the note
  let areasTimer = null; // a redraw of it, waiting for the camera to settle
  let cadKeys  = {};     // cadastre layer id → the tile template it is built on (syncCadastre)
  let cadGen   = 0;      // bumped per syncCadastre, so a template resolved late is dropped
  let cadFails = {};     // cadastre layer id → tiles the service would not give
  let sheets   = { rows: [], pick: [], queue: [], running: 0, gen: 0,
                   done: 0, failed: 0, dropped: 0, inView: 0 };
  let buf      = null;   // { data, count } — the sheet geometry, in mercator (rebuildSheets)
  let sitePins = [];     // the site finder's pins and site marks, as ml.Markers
  let photoPins = [];    // the field photos' badges: [{ marker, pin }] (syncPhotos)
  let photoKey  = null;  // what they were last built from, so a pan that finds the same photos rebuilds nothing
  let pinMarker = null;  // the move-pin mode's pin, draggable on the terrain (syncMovePin)
  let placePins = [];    // 📍 Find a place's numbered pins, as ml.Markers (syncPlaces)
  let placePop  = null;  // …and the callout one of them opened
  let pinDragging = false; // …while a drag of it is under way, when the mode's own echo must not move it
  let drawPins  = [];    // Draw & measure's pins, notes and measurements, as ml.Markers (syncDrawPins)
  let drawKey   = null;  // what they and the `mn-draw` source were last built from
  let drawTool  = null;  // the tool the cursor and the double click were last set for
  let liveHint  = null;  // the snap's station name, as an ml.Marker (syncDrawLive)
  let liveHintKey = null; // …and what it was built for
  let liveDot   = null;  // the profile cursor's reading, likewise
  let sfKey     = null;  // what the site features' source was last built from (syncSiteFeat)
  let sfImgs    = {};    // site feature kind → its glyph's image: 'loading', 'ready' or 'failed'
  let sfGen     = 0;     // bumped per map, so a glyph that loads after its map has gone is dropped
  let sfPopup   = null;  // the popup a click on a site feature opened (clickedSiteFeat)
  let tip      = null;   // the hover label naming the pin or path under the pointer (hoverNow)
  let tipKey   = null;   // …and what it names, so a still pointer rebuilds nothing
  let tipAt    = null;   // the pointer's last spot on the canvas
  let tipFrame = 0;      // the frame the next look under the pointer waits for
  let dimK     = 1;      // MapSites.dimOthers(), as last applied — 1 when idle
  let lfHeld   = [];     // Leaflet's own handlers this file switched off (holdLeaflet)
  let lfMoving = false;  // the 2-D map was moved, and the camera has not followed yet
  let lfQuiet  = false;  // this file is moving one map to match the other
  let lfZoom   = null;   // the 2-D map's zoom as this file last left it
  let drive    = null;   // { gesture } while a drive has the camera (see "Driving")
  let routeTimer = null; // the address told of a camera that has stopped (routeSyncSoon)
  let puck     = null;   // the car, an arrow lying on the ground (ml.Marker), while driving
  let tags     = new Map(); // station id → the ml.Marker naming it, while driving
  let driveEase = false; // the drive's first frame eases in from wherever the camera was

  // ── base maps ────────────────────────────────────────────────────────────
  // The five the 2-D map already offers, as MapLibre raster sources. They are
  // the same hosts and the same attributions makeBaseLayers() uses
  // (map-controls.js) because they are the same tiles: the 3-D view is meant to
  // read as *this map, in relief*, and a base map that changed when you tilted
  // would be a different map.
  //
  // Leaflet's `{s}` subdomain placeholder has no MapLibre equivalent — the spec
  // takes a list of URLs and rotates them itself — so each entry that used one
  // is expanded here.
  const BASES = {
    'OSM-Topo': {
      tiles: ['a', 'b', 'c'].map(s => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
      maxzoom: 17,
      attribution: 'Map data: © OpenStreetMap contributors, SRTM | Style: © OpenTopoMap (CC-BY-SA)',
    },
    'OpenStreetMap': {
      // The bare host, with no `a.`/`b.`/`c.` in front of it. The OSMF tile
      // policy asks for exactly this URL and says the subdomain forms "may be
      // slower or withdrawn without notice" — they are a leftover from HTTP/1.1
      // connection limits that HTTP/2 made pointless. The 2-D layer in
      // map-controls.js asks for the same URL (#189).
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      maxzoom: 19,
      attribution: '© OpenStreetMap contributors',
    },
    'Satellite': {
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      maxzoom: 19,
      attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    },
    // The canvases stop at level 16 (map-controls.js, makeBaseLayers).
    'Dark': {
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
      maxzoom: 16,
      attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community',
    },
    'Light': {
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
      maxzoom: 16,
      attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community',
    },
  };

  // ── the roads and names over a base that has none ──────────────────────
  // The 2-D map lays Esri's reference tiles over the three bases that arrive
  // without names (map-controls.js, makeBaseLabels): Satellite takes the
  // places and the roads with their names and route shields, Dark and Light
  // the names drawn for each. Until 9 Nov 2026 the 3-D view drew the base
  // alone, so tilting a satellite map took every road off it ("Need roads in
  // 3d", the owner). They are draped here, the same tiles in the same order —
  // places, then the roads over them — over the base and the elevation ramp
  // and under everything else, where their pane (250) sits in 2-D: over the
  // ramp (245), under every overlay. Asked for when the style loads and when
  // the base changes (syncBaseRefs); a base with names of its own takes none.
  const BASE_REFS = {
    'Satellite': ['Reference/World_Boundaries_and_Places', 'Reference/World_Transportation'],
    'Dark':      ['Canvas/World_Dark_Gray_Reference'],
    'Light':     ['Canvas/World_Light_Gray_Reference'],
  };
  const REF_IDS = ['mn-ref-0', 'mn-ref-1'];
  // The credit the 2-D Satellite base carries for them ("Labels © …"); the
  // canvases' own credit already names the same sources.
  const REF_CREDIT = 'Labels © Esri, HERE, Garmin, © OpenStreetMap contributors';

  // Which of them the 2-D map is currently showing. addBaseLayers() records it
  // on the Leaflet map as `mnBaseName` — with several blended, the most opaque
  // of them, since the drape is one raster — and null when every base is off.
  // That, like anything unrecognised, falls back to the
  // plain OSM sheet, which is the one that carries roads, localities and
  // watercourses as *names* — what a 3-D view of unfamiliar country is for.
  function baseName() {
    const n = leaflet && leaflet.mnBaseName;
    return BASES[n] ? n : 'OpenStreetMap';
  }

  // ── loading the library ──────────────────────────────────────────────────
  // The tile template the drape is built from, carrying whatever the relief
  // switch currently says. Null when the overlay is off.
  function elevTiles() {
    if (typeof MapElevation === 'undefined' || !MapElevation.active()) return null;
    return `${ELEV_PROTO}://{z}/{x}/{y}?r=${MapElevation.relief() ? 1 : 0}`;
  }

  // One <img>, decoded, or a rejection. `crossOrigin` because the pixels are
  // read back out of a canvas straight after — without it the canvas is
  // tainted and `getImageData` throws, which is the same reason
  // MapElevation's own createTile sets it.
  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload  = () => resolve(img);
      img.onerror = () => reject(new Error('elevation tile unavailable'));
      img.src = url;
    });
  }

  // The painted canvas as PNG bytes, which is what a custom protocol hands
  // back for a raster tile.
  function canvasBytes(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(b => (b ? resolve(b.arrayBuffer())
                            : reject(new Error('elevation tile could not be encoded'))),
                    'image/png');
    });
  }

  // Registered against the library rather than against a map: protocols are
  // global to MapLibre, this one is idempotent, and a map that is torn down and
  // rebuilt (every render of the Stations tab) must not re-register it.
  //
  // A tile that cannot be had throws, which MapLibre reports as a source error
  // and draws as nothing. That is deliberately *not* counted and said out loud
  // the way a missing DEM tile is, and the difference is the point: flat ground
  // where a hill should be reads as a clear path and is the one wrong answer
  // worth a warning, while a gap in this drape shows the base map through it
  // and is visibly a gap.
  function registerElevProtocol() {
    if (elevReg || !ml || typeof ml.addProtocol !== 'function') return;
    elevReg = true;
    ml.addProtocol(ELEV_PROTO, async (params) => {
      const m = /:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url || '');
      if (!m) throw new Error('bad elevation tile url');
      const z = +m[1], x = +m[2], y = +m[3];
      const img = await loadImage(MapElevation.tileUrl(z, x, y));
      return { data: await canvasBytes(MapElevation.paintedTile(img, z, y)) };
    });
  }

  // A module that failed to fetch is remembered as failed by the browser's
  // module map: import() of the same URL again rejects at once, with no
  // request. So each try after a failure keys the URL with a query — a fresh
  // specifier, a fresh fetch — which unpkg ignores (digital-twin.js does the
  // same). The worker's URL is the module's own directory, so the key does not
  // follow it there.
  let libTry = 0;
  function loadLib() {
    if (ml) return Promise.resolve(ml);
    if (libP) return libP;
    if (!document.getElementById('mn-maplibre-css')) {
      const css = document.createElement('link');
      css.id = 'mn-maplibre-css';
      css.rel = 'stylesheet';
      css.href = LIB_CSS;
      document.head.appendChild(css);
    }
    const url = libTry ? `${LIB_JS}?r=${libTry}` : LIB_JS;
    libP = import(url).catch(() => {
      throw new Error('the 3-D renderer could not be fetched');
    }).then(async m => {
      if (!m || typeof m.Map !== 'function') throw new Error('the 3-D renderer loaded but defined nothing');
      if (!/^https?:$/.test(location.protocol)) m.setWorkerUrl(await classicWorker());
      ml = m;
      registerElevProtocol();
      return ml;
    }).catch(err => {
      // A failed fetch is remembered as a failure but not as an answer: the
      // next press tries again, because "offline for a moment" is the common
      // case and a mode that stays broken for the session over one dropped
      // request is worse than one that retries.
      libErr = err.message || String(err);
      libP = null;
      libTry++;
      throw err;
    });
    return libP;
  }

  // The worker as a classic script, for a page that cannot start a module one
  // (file://; the header says why). The `\n//.cjs` is a comment to the
  // script and, as the URL's last four characters, MapLibre's sign that it is
  // classic. A worker that no longer ends in one `export{…}` is not one this
  // knows how to turn, and says so rather than starting something broken.
  async function classicWorker() {
    let res;
    try { res = await fetch(LIB_WORKER); } catch (_) { res = null; }
    if (!res || !res.ok) throw new Error('the 3-D renderer\u2019s worker could not be fetched');
    const src = (await res.text()).replace(/;?\s*export\s*\{[^}]*\}\s*;?(\s*\/\/# sourceMappingURL=\S*)?\s*$/, ';\n');
    if (/\bexport\s*\{/.test(src.slice(-400))) {
      throw new Error('the 3-D renderer\u2019s worker cannot be started from a page opened as a file');
    }
    return 'data:text/javascript;charset=utf-8,' + encodeURIComponent(src + '\n//.cjs');
  }

  // ── the ground under a hop ───────────────────────────────────────────────
  // MapLos' endpoint rules, and for MapLos' reason: a surveyed elevation_ahd
  // beats a tile pixel at a station, the station's configured antenna height
  // beats the 4 m field default, and the map states the network as filed rather
  // than following the profile card's what-if overrides.
  function endParams(s) {
    const sys = typeof rmSystemOf === 'function' ? rmSystemOf(s) : null;
    return {
      elev: s && s.elevation_ahd != null ? s.elevation_ahd : null,
      agl:  s && typeof stationAntenna === 'function' ? stationAntenna(s, sys).agl
          : sys && sys.antenna_height_m != null ? sys.antenna_height_m : PATH_DEFAULT_AGL,
    };
  }

  function freqFor(a, b) {
    for (const s of [a, b]) {
      const r = s && s.repeater;
      if (r && r.rx_mhz > 0) return r.rx_mhz;
    }
    return PATH_DEFAULT_MHZ;
  }

  // ── the mirror: what 2-D drew, as GeoJSON ────────────────────────────────
  // Read off the Leaflet layers rather than recomputed. `options.color` is the
  // colour the line ended up, after MapFreq recorded the channel, MapLos
  // painted an obstruction and MapFade banded a margin — i.e. after every
  // decision the 2-D map made. `mnLinkRole` separates the white casings from
  // the cores that carry the meaning: the cores are mirrored, and the casing
  // is drawn here under every one of them from the core itself
  // (`mn-links-casing`), so it is never a second line to keep in step.
  //
  // What is *not* copied verbatim is how strong and how wide a line is, and
  // that is the one place this view departs from 2-D on purpose. Link opacity
  // opens at 25 % (since 2026-10-23): on the flat map that is a line over its
  // own white casing, crisp at its full 1.5 px. Draped on tilted ground it is
  // a line rendered into the terrain's texture and seen at a slant — an
  // east–west link at 62° of pitch is under a pixel tall — at a quarter
  // strength, under the rising water's blue; and the links were simply not
  // there. So a line here is drawn at LINK_3D_OP of its strength at least, and
  // LINK_3D_WIDTH times as wide. The floor scales the line's own opacity
  // rather than replacing it, so the focus dim's fifth and a blast or a
  // colouring's translucency keep their proportions; a slider set above the
  // floor is drawn as set.
  const LINK_3D_OP     = 0.85;
  const LINK_3D_WIDTH  = 1.6;
  const LINK_3D_CASING = 2.5;   // px the white casing shows past the line, both sides together
  //
  // ── A line's full strength, not what the 2-D drawing mode left of it ──────
  // Views (map-views.js) can draw the 2-D lines fainter than their strength on
  // purpose: under the Flow dashes, or near nothing outside the spotlight in
  // Tails. That is a way of drawing the flat map, and this view draws plain
  // lines, so it mirrors `mnFullOpacity` — the strength Line strength (the
  // slider, or auto-contrast, and Balance) gives the line before any drawing
  // mode — where the line carries one, and `options.opacity` where it does
  // not. The focus dim is a statement about the network, not a drawing mode,
  // and is kept: a dimmed line is drawn at MAP_FOCUS_DIM_LINE_MIX of its
  // strength here too, as `options.opacity` already had it.
  function lineStrength(l) {
    if (l.mnFullOpacity != null && isFinite(l.mnFullOpacity)) {
      const dimMix = typeof MAP_FOCUS_DIM_LINE_MIX === 'number' ? MAP_FOCUS_DIM_LINE_MIX : 0.2;
      return l.mnFullOpacity * (l.mnFocusDimmed ? dimMix : 1);
    }
    return l.options.opacity == null ? 1 : l.options.opacity;
  }
  // The strength the floor lifts to LINK_3D_OP: a plain field line's in 2-D.
  // That was the Link opacity slider until Views; with auto-contrast or
  // Balance it is what they make of it (MapViews.fullOpacity for a field
  // core), or every view that turns auto-contrast down would turn the 3-D
  // links down with it, which is the problem the floor is here to solve.
  function liftBase() {
    if (typeof MapViews !== 'undefined' && typeof MapViews.fullOpacity === 'function') {
      try {
        const r = Number(MapViews.fullOpacity({ mnLinkRole: 'core', options: {} }));
        if (r > 0 && isFinite(r)) return r;
      } catch (_) { /* the slider's value, below */ }
    }
    return Number(state.mapLinkOpacity);
  }
  // How Views draws the paths (map-views.js), read once per mirror: the 3-D
  // view follows Flow and Tails as far as a 3-D line can (owner, 8 Nov 2026:
  // "i see no flow in 3d mode"). Flow: the field paths faint under moving
  // dashes (the mn-links-flow layer, below) and the backbone in Flow's amber;
  // Tails: the field paths faint, since a tail is a flat-map drawing. Lines,
  // or Views not loaded: as the 2-D map has them.
  const VIEWS_3D_TAILS = 0.3;     // a field path's share of its strength in 3-D under Tails
  const VIEWS_3D_FLOW_MIN = 0.3;  // …and the least it keeps under Flow's Lines underneath
  const VIEWS_3D_BB_MIN = 0.85;   // the backbone under Flow, never fainter than this
  function viewsDrawing() {
    try {
      if (typeof MapViews === 'undefined' || typeof MapViews.settings !== 'function') return null;
      return MapViews.settings();
    } catch (_) { return null; }
  }
  function linkFeatures() {
    const out = [];
    const vd = viewsDrawing();
    const drawMode = vd ? vd.draw : 'lines';
    const flowing = drawMode === 'flow' && vd.flow && vd.flow.mode !== 'live';
    const fieldMul = drawMode === 'tails' ? VIEWS_3D_TAILS
      : drawMode === 'flow' ? Math.max(VIEWS_3D_FLOW_MIN, Number(vd.flow && vd.flow.under) || 0) : 1;
    const amber = typeof cssVar === 'function' ? cssVar('--map-backbone-flow', '#ffb703') : '#ffb703';
    const v = liftBase();
    const lift = v > 0 && isFinite(v) ? Math.max(v, LINK_3D_OP) / v : 1;
    const casingMix = typeof MAP_LINK_CASING_MIX === 'number' ? MAP_LINK_CASING_MIX : 0.75;
    for (const l of (state.mapLines || [])) {
      const role = l.mnLinkRole;
      if (role === 'casing' || role === 'backbone-casing') continue;
      const pts = typeof l.getLatLngs === 'function' ? l.getLatLngs() : null;
      if (!pts || pts.length < 2) continue;
      let op = Math.min(1, lineStrength(l) * lift);
      let colour = l.options.color || '#ff6f00';
      if (role === 'core') op *= fieldMul;
      else if (flowing && role === 'backbone') { op = Math.max(op, VIEWS_3D_BB_MIN); colour = amber; }
      else if (flowing && role === 'backbone-dash') op = 0;   // the moving pulses say "backbone" now
      const props = {
        colour,
        width:  (l.options.weight || 2) * LINK_3D_WIDTH + (role === 'backbone' ? 1 : 0),
        op,
        // The casing's, as 2-D mixes it from the core's. A dash has none: it
        // lies on its own core, which has one already.
        cop:    role === 'backbone-dash' ? 0 : op * casingMix,
        // A backbone path is three stacked Leaflet lines: a casing, a
        // coloured core and a black dashed overlay. The casing is drawn off
        // the core (`cop`); the dash is kept and drawn as a real dash, which is what
        // says "backbone" once the core has taken the colouring's colour.
        dash:   role === 'backbone-dash' ? 1 : 0,
      };
      // And who the path joins, which is what makes it clickable here (#196).
      // Styling alone was enough while these lines were only drawn; a click
      // has to get back to a *link*, and the mirror is built from Leaflet
      // lines that already know — app.js hangs the same three ids on every
      // polyline it draws so the 2-D handler can read them off `e.target`.
      // Copying them across is the whole of the identity: MapLibre feature
      // properties have to be primitives, and these are ids.
      //
      // Set only when present. `rid2` is what tells a backbone path from a
      // field link at click time, exactly as it does in 2-D, so it has to be
      // absent rather than undefined — a property explicitly set to
      // undefined survives into the feature and would read as a backbone with
      // nothing at the far end.
      if (l.mnLinkStationId   != null) props.sid  = l.mnLinkStationId;
      if (l.mnLinkRepeaterId  != null) props.rid  = l.mnLinkRepeaterId;
      if (l.mnLinkRepeaterId2 != null) props.rid2 = l.mnLinkRepeaterId2;
      props.dim = l.mnFocusDimmed ? 1 : 0;   // for Flow's dashes (below)
      out.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'LineString', coordinates: pts.map(p => [p.lng, p.lat]) },
      });
    }
    return { type: 'FeatureCollection', features: out };
  }

  // The pins, likewise: `fillColor` is the role colour (grey for a gauge read
  // by hand, black for a TM station), `color` the ring the filter put on it (white, amber for a match,
  // cyan for a station a pass range pulled in), `mnOutline` the Bureau's
  // pink for its forecast and information locations (`mnOutlineDash` the
  // information location's dashes), and the
  // opacities are the focus dim. Circles rather than MapLibre Markers on
  // purpose — a Marker is a DOM node each, and this map draws ~3,174 of them —
  // and so a river height gauge's 2-D triangle is a circle here, of the size
  // its circle would have been (pinR). Every click, snap, dim and leader in
  // this view reads this one circle layer, whose depth test against the
  // terrain is measured (styleSpec, below); the grey and the outline carry
  // over, and the shape is the one thing 3-D leaves to 2-D.
  // The What is here pick, as nothing or as one point. Read off MapHere rather
  // than kept here: the pick belongs to that tool and this view is showing it,
  // which is the same relationship the pins and links have with the 2-D map.
  function hereFeature() {
    const p = (typeof MapHere !== 'undefined' && MapHere.point) ? MapHere.point() : null;
    return {
      type: 'FeatureCollection',
      features: p ? [{ type: 'Feature', properties: {},
                       geometry: { type: 'Point', coordinates: [p[1], p[0]] } }] : [],
    };
  }

  // A pin's radius as a circle. A river height gauge is a triangle in 2-D
  // (map-symbols.js), drawn round a circle of this size and so carrying a
  // larger radius; MapLibre has no triangle to draw, so here it is the circle
  // it would have been — a river gauge the same size as its neighbours rather
  // than a fatter dot.
  function pinR(m) {
    const r = m.mnRadius || 5;
    return m.mnSymbol && m.mnSymbol.triangle && typeof MapSymbols !== 'undefined'
      ? r / MapSymbols.TRI_SCALE : r;
  }

  // An information location's dashed outline. MapLibre strokes a circle solid
  // and no other way, so the dashes are an image on a symbol layer: 2-D's ring
  // (map-symbols.js) at 2-D's weight and dash, centred OUTLINE_W / 2 outside
  // the pin's own stroke, drawn the first time a pin of that size asks for it
  // (styleimagemissing), at twice the pixels so it is not soft on a phone. The
  // id carries the pin's outer edge, to the half pixel.
  const SLS_DASH = 'mn-sls-dash-';
  const SLS_OUTLINE_W = 2.5;

  function slsDashId(edge) {
    return SLS_DASH + (Math.round(edge * 2) / 2);
  }

  function addSlsDashImage(id) {
    if (!map || map.hasImage(id) || typeof MapSymbols === 'undefined') return;
    const edge = Number(id.slice(SLS_DASH.length));
    if (!(edge > 0)) return;
    const PX = 2;
    const rr = edge + SLS_OUTLINE_W / 2;
    const box = Math.ceil(2 * (rr + SLS_OUTLINE_W));
    const cv = document.createElement('canvas');
    cv.width = cv.height = box * PX;
    const cx = cv.getContext('2d');
    cx.setTransform(PX, 0, 0, PX, 0, 0);
    cx.setLineDash(MapSymbols.INFORMATION_DASH);
    cx.lineWidth = SLS_OUTLINE_W;
    cx.lineCap = 'butt';
    cx.strokeStyle = MapSymbols.INFORMATION;
    cx.beginPath();
    cx.arc(box / 2, box / 2, rr, 0, Math.PI * 2, false);
    cx.stroke();
    map.addImage(id, cx.getImageData(0, 0, cv.width, cv.height), { pixelRatio: PX });
  }

  function stationFeatures() {
    const out = [];
    for (const m of (state.mapMarkers || [])) {
      const ll = typeof m.getLatLng === 'function' ? m.getLatLng() : null;
      if (!ll) continue;
      out.push({
        type: 'Feature',
        properties: {
          id:   m.mnStationId,
          fill: m.options.fillColor || '#1565c0',
          ring: m.options.color || '#ffffff',
          r:    pinR(m),
          w:    m.options.weight || 2,
          op:   m.options.fillOpacity == null ? 1 : m.options.fillOpacity,
          // The Bureau's pink outline (map-symbols.js), or ''; and for an
          // information location's dashed one, the image that draws it.
          outline: m.options.mnOutline || '',
          dash: m.options.mnOutline && m.options.mnOutlineDash
            ? slsDashId(pinR(m) + (m.options.weight || 2)) : '',
        },
        geometry: { type: 'Point', coordinates: [ll.lng, ll.lat] },
      });
    }
    return { type: 'FeatureCollection', features: out };
  }

  // ── the repeater site finder, mirrored ──────────────────────────────────
  // What MapSites drew on the 2-D map, read off its own lines' layer group:
  // each layer carries an `mn3d` tag saying what it is, so nothing here has to
  // guess a search area from a radius or a path from a weight. Styles come off
  // the layers as the network's do — a band colour the finder chose is the
  // colour drawn here.
  //
  // The search area is an L.Circle, which MapLibre has no primitive for, so it
  // becomes a polygon: bearings stepped through destPoint, which is the circle
  // the finder actually searched (its test is acmaHaversineKm from the middle)
  // rather than Leaflet's screen-space approximation of one.
  const SITE_RING_SIDES = 96;

  function siteFeatures() {
    const out = [];
    const d = typeof MapSites !== 'undefined' && MapSites.drawn ? MapSites.drawn() : null;
    if (!d || !d.lines) return { type: 'FeatureCollection', features: out };
    d.lines.eachLayer(l => {
      const o = l.options || {};
      const base = { colour: o.color || '#0b5cab', width: o.weight || 2,
                     op: o.opacity == null ? 1 : o.opacity };
      if (l.mn3d === 'area') {
        const c = l.getLatLng(), km = l.getRadius() / 1000;
        const ring = [];
        for (let i = 0; i < SITE_RING_SIDES; i++) {
          const p = destPoint(c.lat, c.lng, 360 * i / SITE_RING_SIDES, km);
          ring.push([p[1], p[0]]);
        }
        ring.push(ring[0]);
        out.push({ type: 'Feature',
                   properties: { kind: 'area', ...base, fillOp: o.fillOpacity == null ? 0.2 : o.fillOpacity },
                   geometry: { type: 'Polygon', coordinates: [ring] } });
      } else if (l.mn3d === 'target') {
        const ll = l.getLatLng();
        out.push({ type: 'Feature', properties: { kind: 'target', ...base, r: o.radius || 9 },
                   geometry: { type: 'Point', coordinates: [ll.lng, ll.lat] } });
      } else if (l.mn3d === 'link') {
        const pts = l.getLatLngs();
        if (!pts || pts.length < 2) return;
        out.push({ type: 'Feature', properties: { kind: 'link', ...base, dash: o.dashArray ? 1 : 0 },
                   geometry: { type: 'LineString', coordinates: pts.map(p => [p.lng, p.lat]) } });
      }
    });
    return { type: 'FeatureCollection', features: out };
  }

  // The numbered pins and the sites' own marks, as DOM markers carrying the
  // 2-D markup verbatim — so the CSS that styles them on the flat map styles
  // them here, and a pin is recognisably the same pin in both modes. DOM
  // rather than a symbol layer on purpose: a symbol needs a `glyphs` URL,
  // which is another off-origin host for a font this map otherwise never
  // needs, and fails silently (the error listener below swallows it). The
  // cost argument against DOM markers (stationFeatures' ~3,174) does not
  // apply at five pins and forty marks. MapLibre stands them on the terrain
  // and fades them where a hill is in front, which is the honest picture.
  //
  // A pin click is the finder's own select(), and stops here: the pin sits
  // on MapLibre's canvas container inside the Leaflet container, and a click
  // allowed to bubble would also reach MapLibre's click (a What is here pick)
  // and Leaflet's (the focus clear). Enter and Space do the same, for the
  // keyboard, and focus is put back on the rebuilt pin that replaced the one
  // pressed — select() redraws, and a redraw that drops focus on the body
  // loses a keyboard user's place.
  function syncSitePins() {
    const was = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.mnSiteRank : null;
    for (const p of sitePins) p.remove();
    sitePins = [];
    const d = typeof MapSites !== 'undefined' && MapSites.drawn ? MapSites.drawn() : null;
    if (!map || !ml || !d) return;
    let refocus = null;
    // The sites' marks live in the lines' group (under the network in 2-D)
    // and the pins in their own; here both are markers on the terrain, the
    // marks first so a candidate standing on a site is drawn over its mark.
    const each = fn => { if (d.lines) d.lines.eachLayer(fn); if (d.pins) d.pins.eachLayer(fn); };
    // A site's mark sits under the station's own pin in 2-D (its pane is below
    // the network's canvas), so at full strength the station's colour is what
    // shows and the mark only appears once the network is faded. A DOM marker
    // here is above every WebGL circle whatever it is, so the same stacking
    // is kept by drawing the marks only while the network is faded — the
    // ring on the terrain says where each site is either way.
    const faded = typeof MapSites !== 'undefined' && MapSites.dimOthers ? Number(MapSites.dimOthers()) < 1 : false;
    each(l => {
      if (l.mn3d !== 'site' && l.mn3d !== 'tmark') return;
      if (l.mn3d === 'tmark' && !faded) return;
      const icon = l.options.icon && l.options.icon.options;
      if (!icon || !icon.html) return;
      const el = document.createElement('div');
      el.className = 'mn-site-icon mn-site-3d';
      el.innerHTML = icon.html;
      if (l.mn3d === 'site') {
        const rank = l.mnSiteRank;
        const label = l.options.title || `Repeater site #${rank}`;
        el.title = label;
        el.setAttribute('aria-label', label);
        el.setAttribute('role', 'button');
        el.tabIndex = 0;
        el.dataset.mnSiteRank = String(rank);
        const pick = e => { e.stopPropagation(); e.preventDefault(); MapSites.select(rank); };
        el.addEventListener('click', pick);
        el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') pick(e); });
        if (was === String(rank)) refocus = el;
      } else {
        // A site's mark is a picture of where it is, not a control: the ring
        // is on the terrain already and the station itself is clickable.
        el.setAttribute('role', 'presentation');
        el.setAttribute('aria-hidden', 'true');
        el.style.pointerEvents = 'none';
      }
      const ll = l.getLatLng();
      sitePins.push(new ml.Marker({ element: el, anchor: 'center', opacityWhenCovered: 0.35 })
        .setLngLat([ll.lng, ll.lat]).addTo(map));
    });
    if (refocus) refocus.focus({ preventScroll: true });
    standOnGround();
  }

  function syncSites() {
    if (!map || !ready) return;
    const s = map.getSource('mn-sites');
    if (s) s.setData(siteFeatures());
    syncSitePins();
  }

  // ── The field photos, mirrored (#200) ───────────────────────────────────
  // A 📷 per spot from zoom 12, signed in, with a cone each way the cameras
  // faced — whatever MapPhotos drew, where it drew it, and nothing when it drew
  // nothing. Its three reasons for nothing (signed out, zoomed out, switched
  // off) are that file's, and so is the note under its switch that says which.
  //
  // One 2-D pin is three things here, because the 2-D pin's parts sit in two
  // different places in the stacking and a DOM marker is above every WebGL
  // layer whatever it is — the site marks' problem (syncSitePins), met here
  // by splitting the pin rather than by hiding part of it:
  //
  //   * the **dot** on the point, a circle in `mn-photos` under the station
  //     pins. In 2-D the dot and the cones are a pane under the network's
  //     canvas, where the station pins are drawn, so that a photo taken beside
  //     a station never covers it, and a photo taken *at* one — most of them —
  //     has its dot exactly on the station's middle.
  //   * the **cones**, a symbol per heading in the same source and also under
  //     the pins, drawn from 2-D's own outline (MapPhotos.conePath) and
  //     laid in the ground's plane — `icon-rotation-alignment` and
  //     `icon-pitch-alignment: map` turn each with the bearing and tip it with
  //     the camera, so it points where that camera pointed from any angle.
  //     Not draped: a cone is a direction, not an area (#200 asks no more).
  //   * the **badge** with the count, a DOM marker carrying 2-D's markup
  //     verbatim, standing up off the point at any pitch so the count reads.
  //     It stands up and to the right of the point, as in 2-D, so it clears a
  //     station's pin there. It is the button — a click, Enter or Space opens
  //     the carousel the 2-D pin opens (MapPhotos.open) and stops there,
  //     since a click let through would also be MapLibre's (a What is here
  //     pick) and Leaflet's (the focus clear). A DOM node rather than a
  //     symbol because it has to be pressed and reached by the keyboard, and a
  //     symbol is neither: a feature the renderer has to be asked about is
  //     the pin 2-D had while its photos were under the network's canvas,
  //     seen and never pressed. It fades where a hill is in front of the spot,
  //     as the finder's pins do.
  //
  // Rebuilt only when what MapPhotos drew changed. It draws again after every
  // pan that settles, and most of those find the same photos — rebuilding
  // then would drop the keyboard focus from a badge for no change at all, and
  // the viewer hands the focus back to the badge that opened it.
  const PHOTO_CONE = 'mn-photo-cone';
  const PHOTO_COVERED = 0.35;

  function photoFeatures(pins) {
    const out = [];
    for (const g of pins) {
      out.push({ type: 'Feature', properties: { kind: 'dot', n: g.n },
                 geometry: { type: 'Point', coordinates: [g.lon, g.lat] } });
      for (const h of g.cones) {
        out.push({ type: 'Feature', properties: { kind: 'cone', heading: h },
                   geometry: { type: 'Point', coordinates: [g.lon, g.lat] } });
      }
    }
    return { type: 'FeatureCollection', features: out };
  }

  // The cone as an image, once per map: 2-D's own outline and 2-D's own
  // colours, at the size 2-D draws it (a 40 px box, the point at its middle,
  // opening north), at twice the pixels so it is not soft on a phone.
  function addConeImage() {
    if (!map || map.hasImage(PHOTO_CONE) || typeof MapPhotos === 'undefined' || !MapPhotos.conePath) return;
    const PX = 2, BOX = 40;
    const cv = document.createElement('canvas');
    cv.width = cv.height = BOX * PX;
    const cx = cv.getContext('2d');
    const path = new Path2D(MapPhotos.conePath);
    cx.setTransform(PX, 0, 0, PX, BOX * PX / 2, BOX * PX / 2);
    cx.fillStyle = cssVar('--photo', '#ffc400');
    cx.globalAlpha = 0.45;
    cx.fill(path);
    cx.globalAlpha = 1;
    cx.strokeStyle = cssVar('--photo-ink', '#3a2a00');
    cx.lineWidth = 1;
    cx.stroke(path);
    map.addImage(PHOTO_CONE, cx.getImageData(0, 0, cv.width, cv.height), { pixelRatio: PX });
  }

  function syncPhotos() {
    if (!map || !ready) return;
    const pins = typeof MapPhotos !== 'undefined' && MapPhotos.drawn ? MapPhotos.drawn() : [];
    const key = JSON.stringify(pins);
    if (key === photoKey) return;
    photoKey = key;
    const s = map.getSource('mn-photos');
    if (s) s.setData(photoFeatures(pins));
    syncPhotoPins(pins);
  }

  function syncPhotoPins(pins) {
    const was = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.mnPhotoId : null;
    for (const p of photoPins) p.marker.remove();
    photoPins = [];
    if (!map || !ml) return;
    let refocus = null;
    for (const pin of pins) {
      const el = document.createElement('div');
      el.className = 'mn-photo-icon mn-photo-3d';
      el.innerHTML = `<span class="mn-photo-pin">${MapPhotos.badgeHtml(pin)}</span>`;
      el.title = pin.title;
      el.setAttribute('aria-label', pin.title);
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.dataset.mnPhotoId = pin.ids[0];
      const press = e => { e.stopPropagation(); e.preventDefault(); MapPhotos.open(pin); };
      el.addEventListener('click', press);
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') press(e); });
      if (was && was === pin.ids[0]) refocus = el;
      const marker = new ml.Marker({ element: el, anchor: 'center',
                                     opacity: String(dimK), opacityWhenCovered: String(PHOTO_COVERED * dimK) })
        .setLngLat([pin.lon, pin.lat]).addTo(map);
      if (dimK === 0) el.style.pointerEvents = 'none';
      photoPins.push({ marker, pin });
    }
    if (refocus) refocus.focus({ preventScroll: true });
    standOnGround();
  }

  // ── A station's site features (site-features.js) ────────────────────────
  // Whatever SiteFeatures drew, where it drew it, and nothing when it drew
  // nothing — signed out, switched off and too far out are each that file's
  // reason and its note's words. Two kinds of thing, as in 2-D:
  //
  //   * the **lines** — an access track, an orifice run, a cable run — draped
  //     on the terrain in 2-D's colour over 2-D's dark casing, at 2-D's widths
  //     (SiteFeatures.LOOK), dashed where 2-D dashes them, and heavier when
  //     picked. Between the network's links and the sketches, where their
  //     canvas puts them in 2-D. From the 3-D floor SiteFeatures keeps.
  //   * the **points** — 2-D's own glyph for each kind, made into an image
  //     from its markup the first time a kind is drawn (addSfImage), stood up
  //     off the ground like the pins and under them, as their pane is under
  //     the markers' in 2-D. Until the image is made, or if it cannot be, a
  //     plain dot in the kind's colour stands in. Only once the camera is as
  //     close as 2-D's own floor puts the flat map: further out a pit is a
  //     pixel from its station's pin, and a crowd of them is a smudge on it.
  //     A picked one is ringed amber, as 2-D's is.
  //
  // Each is a target for the hover label and the click (siteFeatAt), and a
  // click opens the popup 2-D opens — the same words and the same ✏️ Edit,
  // which leaves this view for the flat map the mode maps on.
  //
  // Rebuilt only when what SiteFeatures drew changed: it draws again after
  // every pan that settles, and most find the same features.
  const SF_LAYERS = ['mn-sitefeat-pt', 'mn-sitefeat-dot', 'mn-sitefeat-line', 'mn-sitefeat-dash'];
  const SF_IMG_PX = 2;     // the glyph's image at twice its pixels, as the cone's is
  const SF_GLYPH  = 20;    // …which are 2-D's: a 20 px glyph

  function sfIcon(kind) { return `mn-sf:${kind}`; }

  // The 2-D glyph's own markup as an image, once per kind per map. An SVG in
  // an <img> needs its namespace, which inline markup in a page does not.
  function addSfImage(kind) {
    const id = sfIcon(kind);
    if (!map || sfImgs[kind] || typeof SiteFeatures === 'undefined' || !SiteFeatures.glyphSvg) return;
    sfImgs[kind] = 'loading';
    const gen = sfGen;
    const px = SF_GLYPH * SF_IMG_PX;
    const svg = SiteFeatures.glyphSvg(kind, px).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
    const img = new Image();
    img.onload = () => {
      if (gen !== sfGen || !map) return;
      try {
        const cv = document.createElement('canvas');
        cv.width = cv.height = px;
        const cx = cv.getContext('2d');
        cx.drawImage(img, 0, 0, px, px);
        if (!map.hasImage(id)) map.addImage(id, cx.getImageData(0, 0, px, px), { pixelRatio: SF_IMG_PX });
        sfImgs[kind] = 'ready';
      } catch (_) { sfImgs[kind] = 'failed'; }
      sfKey = null;      // the dot that stood in gives way to the glyph
      syncSiteFeat();
    };
    img.onerror = () => { if (gen === sfGen) sfImgs[kind] = 'failed'; };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  // GeoJSON is longitude first; SiteFeatures, like Leaflet, latitude first.
  function siteFeatFeatures(list) {
    return { type: 'FeatureCollection', features: list.map(d => ({
      type: 'Feature',
      properties: { id: d.id, station: d.station, kind: d.kind, sel: !!d.sel, colour: d.colour,
                    dash: d.dash || '', icon: !d.line && sfImgs[d.kind] === 'ready' ? sfIcon(d.kind) : '' },
      geometry: d.line
        ? { type: 'LineString', coordinates: d.pts.map(p => [p[1], p[0]]) }
        : { type: 'Point', coordinates: [d.pts[0][1], d.pts[0][0]] },
    })) };
  }

  function sfList() {
    return typeof SiteFeatures !== 'undefined' && SiteFeatures.drawn ? SiteFeatures.drawn() : [];
  }

  function syncSiteFeat() {
    if (!map || !ready) return;
    const list = sfList();
    for (const d of list) if (!d.line) addSfImage(d.kind);
    const key = JSON.stringify(list);
    if (key === sfKey) return;
    sfKey = key;
    const src = map.getSource('mn-sitefeat');
    if (src) src.setData(siteFeatFeatures(list));
    // A popup about a feature no longer drawn — signed out, switched off,
    // deleted — goes with it, rather than describing a line that is not there.
    if (sfPopup && !list.some(d => d.id === sfPopup.mnId)) sfPopup.remove();
  }

  // The dashes 2-D draws in Leaflet's pixels, in MapLibre's unit for them —
  // the line's own width. Every kind's dash is SITE_FEATURE_KINDS' (a kind the
  // database adds is drawn solid), so the expression is built once, from it.
  function sfDash() {
    const kinds = typeof SITE_FEATURE_KINDS !== 'undefined' ? SITE_FEATURE_KINDS : [];
    const w = sfLook().weight;
    const dashes = [...new Set(kinds.map(k => k.dash).filter(Boolean))];
    if (!dashes.length) return ['literal', [1, 0]];
    return ['match', ['get', 'dash'],
      ...dashes.flatMap(d => [d, ['literal', String(d).split(',').map(n => Number(n) / w)]]),
      ['literal', [1, 0]]];
  }

  function sfLook() {
    return (typeof SiteFeatures !== 'undefined' && SiteFeatures.LOOK)
      || { weight: 3.5, weightSel: 5, casing: '#14181c', casingWeight: 7, casingWeightSel: 10,
           casingOpacity: 0.55, casingOpacitySel: 0.8 };
  }

  // The site feature a click or a hover at this spot means — its feature's
  // properties, with what SiteFeatures says of it — or null. The points first,
  // as a point on a line is the more particular thing; a line with the
  // paths' tolerance, for the paths' reason.
  function siteFeatAt(point) {
    if (!map || dimK === 0) return null;
    const pad = LINK_HIT_PX;
    const box = [[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]];
    const layers = SF_LAYERS.filter(l => map.getLayer(l));
    if (!layers.length) return null;
    const hits = map.queryRenderedFeatures(box, { layers });
    const f = hits.find(h => h.geometry && h.geometry.type === 'Point') || hits[0];
    if (!f || !f.properties) return null;
    const d = sfList().find(x => x.id === f.properties.id);
    return d ? { ...f.properties, title: d.title, sub: d.sub, name: d.name } : null;
  }

  function siteFeatTip(p) {
    return { head: p.title, sub: `${p.name} · ${p.sub} · click for more` };
  }

  // ── The route to a station, draped (map-drive.js) ───────────────────────
  // MapDrive.plan() is what 2-D drew: the stretches in the order they are
  // driven, each with its look, and where the drive starts. While the route
  // is being driven, the stretches are the drive's own copy of it
  // (DriveMode.plan) — the route it is following, which stays on screen while
  // a new one is asked for from where the car has gone — and the start's dot
  // goes: the car is past it. Rebuilt whenever either says it changed; a
  // route is a few thousand points at most and changes when it is asked for,
  // not as the car moves.
  //
  // The widths are 2-D's at the zooms the network is looked at from, and
  // grow past them: a draped line is drawn into the ground at the tile's own
  // scale and seen at a slant, and the road ahead of a car at zoom 16 would be
  // a hairline at 2-D's 4.5 px.
  const ROUTE_GAP_PX = 10;    // 2-D's '2,8' dots: one every ten pixels
  function routeWidth(extra) {
    const w = ['+', ['get', 'w'], extra];
    return ['interpolate', ['linear'], ['zoom'], 11, w, 14, ['*', w, 1.4], 17, ['*', w, 2.2]];
  }

  function routePlan() {
    const d = typeof DriveMode !== 'undefined' && DriveMode.plan ? DriveMode.plan() : null;
    if (d) return d;
    return typeof MapDrive !== 'undefined' && MapDrive.plan ? MapDrive.plan() : null;
  }

  function routeFeatures() {
    const p = routePlan();
    const out = [];
    for (const l of (p && p.legs) || []) {
      if (!l.pts || l.pts.length < 2) continue;
      out.push({ type: 'Feature',
        properties: { kind: l.kind, colour: l.look.color, casing: l.look.casing, w: l.look.weight },
        geometry: { type: 'LineString', coordinates: l.pts.map(q => [q[1], q[0]]) } });
    }
    if (p && p.start && !drive) {
      out.push({ type: 'Feature',
        properties: { kind: 'start', colour: p.startLook.color, casing: p.startLook.casing, w: 0 },
        geometry: { type: 'Point', coordinates: [p.start[1], p.start[0]] } });
    }
    return { type: 'FeatureCollection', features: out };
  }

  // The route's layers are shown only while there is a route: MapLibre counts
  // a source as in use, and puts its credit in the ⓘ, whenever a shown layer
  // draws from it — and a route's credit with no route on the map is a credit
  // for nothing.
  const ROUTE_LAYERS = ['mn-drive-casing', 'mn-drive-gap-casing', 'mn-drive-line', 'mn-drive-gap',
                        'mn-drive-start', 'mn-drive-start-dot'];
  function syncRoute() {
    if (!map || !ready) return;
    const src = map.getSource('mn-drive');
    if (!src) return;
    const data = routeFeatures();
    src.setData(data);
    const vis = data.features.length ? 'visible' : 'none';
    for (const id of ROUTE_LAYERS) {
      if (map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== vis) map.setLayoutProperty(id, 'visibility', vis);
    }
  }

  // ── Driving (map-drive-mode.js) ─────────────────────────────────────────
  // While a drive is followed the camera is the drive's: DriveMode puts it
  // where the car is, heading up, tilted and close, every frame (driveFrame),
  // with the car an arrow lying on the road a little below the middle of the
  // view, so most of the screen is the road ahead. What would otherwise move
  // with the camera holds still for it — the 2-D map under the canvas (put
  // where the drive ended when it ends: onCameraEnd), the minimap, the
  // rising water and the sheets, the needle and the quad — and what is not
  // about the road goes: the radio paths, which draped at this zoom read as
  // roads; the hover label and the hint; and the click on a pin, whose card
  // would cover the road. The pins stay, and the stations nearest ahead are
  // named over theirs (driveTags).
  //
  // A drag, a pinch or a turn by hand is the driver looking round: the drive
  // is told (`gesture`), stops putting the camera back, and offers to. It is
  // heard from the press itself (onDrivePress), not from MapLibre's own
  // events: putting the camera somewhere stops MapLibre's gestures (jumpTo
  // calls stop()), so a camera put over the car every frame stopped every
  // drag before it had moved far enough to begin. So while a button or a
  // finger is down on the view the camera is held still under it; a press
  // that moves past DRIVE_PRESS_PX, a wheel or a camera key is a look
  // round; and one let go where it went down is a tap, and the drive goes on
  // following.
  const DRIVE_LINKS = ['mn-links-casing', 'mn-links'];
  const DRIVE_PRESS_PX = 4;

  function lookedRound() {
    if (!drive) return;
    drive.press = null;
    if (drive.gesture) drive.gesture();
  }

  function onDrivePress(e) {
    if (!drive || !map || !map.getCanvasContainer().contains(e.target)) return;
    drive.press = { x: e.clientX, y: e.clientY };
  }

  function onDriveMove(e) {
    if (drive && drive.press && Math.hypot(e.clientX - drive.press.x, e.clientY - drive.press.y) > DRIVE_PRESS_PX) lookedRound();
  }

  function onDriveUp() { if (drive) drive.press = null; }

  function onDriveWheel(e) {
    if (drive && map && map.getCanvasContainer().contains(e.target)) lookedRound();
  }

  function onDriveKey(e) {
    if (drive && map && e.target === map.getCanvas() && /^(Arrow\w+|\+|-|=|_)$/.test(e.key)) lookedRound();
  }

  function listenForDrive(on) {
    if (!host) return;
    const how = on ? 'addEventListener' : 'removeEventListener';
    host[how]('pointerdown', onDrivePress, true);
    host[how]('wheel', onDriveWheel, { capture: true, passive: true });
    host[how]('keydown', onDriveKey, true);
    document[how]('pointermove', onDriveMove, true);
    document[how]('pointerup', onDriveUp, true);
    document[how]('pointercancel', onDriveUp, true);
  }

  function puckEl() {
    const el = document.createElement('div');
    el.className = 'mn-drive-puck';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<svg viewBox="0 0 48 48" width="48" height="48"><circle cx="24" cy="24" r="21" class="mn-drive-puck-halo"/>'
      + '<path d="M24 7 L37 38 L24 31 L11 38 Z" class="mn-drive-puck-arrow"/></svg>';
    return el;
  }

  // Applied when the drive takes the camera, and again on a style that loads
  // while it has it.
  function holdForDrive() {
    if (!map || !ready || !drive) return;
    for (const id of DRIVE_LINKS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none');
    dropWater();
    syncFlow3d();   // Flow's dashes go with the links they run on
    hideTip();
    if (typeof MapMini !== 'undefined' && MapMini.camera) MapMini.camera(null);
    syncRoute();
    foldCredit();
  }

  // ── The credits, under the map ────────────────────────────────────────
  // 2-D's credits left the map for the line under it long ago
  // (mapAttributionBelow, map-controls.js) because a box of them over the
  // map is in the way of whatever wants that corner. This view's had stayed
  // on it, in MapLibre's bottom-right corner — which stands on the minimap —
  // so opened, they were three lines across the middle of the map, over the
  // ground being looked at. So, while this view is up, the line under the map
  // carries *its* credits in place of 2-D's (whose layers are under this
  // canvas and not being looked at): MapLibre's own words, copied as MapLibre
  // writes them (a MutationObserver on its list, which it rewrites as sources
  // come and go), and MapLibre's ⓘ put away (`credit-below`, styles.css).
  // Except while driving: the line is not on screen then (the drive has the
  // whole panel), and the credits are the ⓘ over the map, folded (foldCredit).
  let creditObs = null;

  function creditStrip() {
    const lf = leaflet && leaflet.getContainer && leaflet.getContainer();
    const after = lf && ((lf.closest && lf.closest('.mn-map-stage')) || lf);
    const strip = after && after.nextElementSibling;
    return strip && strip.classList.contains('mn-map-attrib') ? strip : null;
  }

  function creditBelow() {
    if (creditObs) { creditObs.disconnect(); creditObs = null; }
    const inner = host && host.querySelector('.maplibregl-ctrl-attrib-inner');
    if (inner && typeof MutationObserver === 'function') {
      creditObs = new MutationObserver(syncCredit);
      creditObs.observe(inner, { childList: true, subtree: true, characterData: true });
    }
    syncCredit();
  }

  function syncCredit() {
    const strip = creditStrip();
    const inner = host && host.querySelector('.maplibregl-ctrl-attrib-inner');
    const on = !!(strip && map && inner && state.map3d);
    if (host) host.classList.toggle('credit-below', on);
    if (!strip) return;
    let line = strip.querySelector('.mn-map3d-credit');
    if (!on) {
      if (line) line.remove();
      strip.classList.remove('has-3d');
      return;
    }
    if (!line) {
      line = document.createElement('div');
      line.className = 'mn-map3d-credit';
      strip.appendChild(line);
    }
    if (line.innerHTML !== inner.innerHTML) line.innerHTML = inner.innerHTML;
    strip.classList.add('has-3d');
  }

  function dropCredit() {
    if (creditObs) { creditObs.disconnect(); creditObs = null; }
    const strip = creditStrip();
    if (strip) {
      const line = strip.querySelector('.mn-map3d-credit');
      if (line) line.remove();
      strip.classList.remove('has-3d', 'is-open');
    }
    if (host) host.classList.remove('credit-below');
  }

  // The credits, folded to their ⓘ while driving. MapLibre opens them the
  // first time they have anything to say — as the sources load, after the
  // drive has started — and folds them at the first drag, and a drive never
  // drags: on a phone they were six lines over the car. So they are folded
  // again after every update of them (build(): MapLibre's own listener was
  // added first), unless the driver has opened them with the ⓘ.
  function foldCredit() {
    if (!drive || drive.creditOpen || !host) return;
    const credit = host.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show');
    if (credit) credit.classList.remove('maplibregl-compact-show');
  }

  // …and given back. The camera keeps where the car was and its heading, and
  // is lifted out of the street: back to this view's own tilt, at a zoom that
  // shows the country round it. Its moveend puts the 2-D map there. A jump,
  // not an ease: the map's panel is going back into the page as this runs,
  // and MapLibre 6's resize() stops an ease part-way (it asks the map, not
  // its camera, whether it is moving) — which left the drive's padding on a
  // camera nobody was driving.
  function releaseDrive() {
    listenForDrive(false);
    if (puck) { try { puck.remove(); } catch (_) {} }
    puck = null;
    for (const m of tags.values()) { try { m.remove(); } catch (_) {} }
    tags.clear();
    if (host) host.classList.remove('is-driving');
    if (!map || !ready) return;
    for (const id of DRIVE_LINKS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible');
    syncWater();
    syncFlow3d();
    syncRoute();
    if (typeof MapMini !== 'undefined' && MapMini.camera) MapMini.camera(map);
    map.jumpTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, pitch: PITCH_HOME,
                 zoom: Math.min(map.getZoom(), 14) });
    syncCamera();
  }

  // The stations to name: the drive's list, nearest first, cut to the ones
  // this camera can see — in front of it and inside the canvas, standing on
  // the ground where MapLibre draws them — and to `max` of them besides the
  // station driven to. A name for a pin off the edge of the view is a name
  // over nothing. What was named is handed back.
  // Where a name goes: over its pin, or under it when the banner leaves no
  // room over it, slid sideways to stay whole — or null when it cannot. Its
  // box comes from its words, wide enough to judge an overlap by without
  // laying the name out first.
  const TAG_H = 22, TAG_LIFT = 10;
  function tagPlace(t, p, w, hi, lo) {
    const width = 6.6 * (String(t.name).length + String(t.dist).length + (t.dest ? 3 : 1)) + 18;
    if (width > w - 4 || p.y < hi || p.y > lo) return null;
    const dx = Math.max(2 - (p.x - width / 2), Math.min(0, (w - 2) - (p.x + width / 2)));
    const above = p.y - TAG_LIFT - TAG_H >= hi;
    if (!above && p.y + TAG_LIFT + TAG_H > lo) return null;
    const top = above ? p.y - TAG_LIFT - TAG_H : p.y + TAG_LIFT;
    return { l: p.x + dx - width / 2, r: p.x + dx + width / 2, t: top, b: top + TAG_H,
             offset: [Math.round(dx), Math.round((above ? -1 : 1) * (TAG_LIFT + TAG_H / 2))] };
  }

  function driveTagsNow(list, { max = Infinity, top = 0, bottom = Infinity } = {}) {
    if (!map || !ready || !drive) return [];
    const keep = new Set();
    const shown = [];
    const boxes = [];
    const w = map.getContainer().clientWidth;
    const lo = Math.min(isFinite(bottom) ? bottom : Infinity, map.getContainer().clientHeight);
    const hi = isFinite(top) ? top : 0;
    let others = 0;
    for (const t of list || []) {
      if (!t || t.id == null || !isFinite(t.lat) || !isFinite(t.lon)) continue;
      if (!t.dest && others >= max) continue;
      const ll = new ml.LngLat(t.lon, t.lat);
      if (pinScale(ll) == null) continue;
      const p = map.project(ll);
      if (!p || !isFinite(p.x) || !isFinite(p.y)) continue;
      // Whole, between the banner and the foot, and clear of every name
      // already given — the station driven to first, then the nearest.
      const box = tagPlace(t, p, w, hi, lo);
      if (!box) continue;
      if (boxes.some(o => box.l < o.r + 4 && box.r > o.l - 4 && box.t < o.b + 2 && box.b > o.t - 2)) continue;
      boxes.push(box);
      if (!t.dest) others++;
      shown.push(t);
      keep.add(t.id);
      let m = tags.get(t.id);
      if (!m) {
        const el = document.createElement('div');
        el.className = 'mn-drive-tag';
        el.setAttribute('aria-hidden', 'true');
        m = new ml.Marker({ element: el, anchor: 'center', offset: box.offset }).setLngLat([t.lon, t.lat]).addTo(map);
        tags.set(t.id, m);
      } else {
        m.setLngLat([t.lon, t.lat]);
        m.setOffset(box.offset);
      }
      const el = m.getElement();
      const key = `${t.name}|${t.dist}|${t.dest ? 1 : 0}`;
      if (el.dataset.key !== key) {
        el.dataset.key = key;
        el.classList.toggle('is-dest', !!t.dest);
        el.innerHTML = `<span class="mn-drive-tag-n">${t.dest ? '🏁 ' : ''}${esc(t.name)}</span> <span class="mn-drive-tag-d">${esc(t.dist)}</span>`;
      }
    }
    for (const [id, m] of tags) if (!keep.has(id)) { try { m.remove(); } catch (_) {} tags.delete(id); }
    return shown;
  }

  // ── 📍 Find a place's pins (places.js) ──────────────────────────────────
  // Leaflet markers, and so under this canvas like every other 2-D pane: with
  // 3-D on, a place gone to moved the camera there and left its pin out of
  // sight, which read as a pin that had not landed. So each pin is drawn here
  // as well — read from Places.pins(), never kept here — as a DOM marker in
  // 2-D's own markup (the blue 📍 and its number), standing on the terrain,
  // faded where a hill is in front of it as the photos' badges are. Pressed,
  // it opens 2-D's callout, the same words and the same ✕ to take it off.
  const PLACE_COVERED = 0.4;

  function syncPlaces() {
    for (const m of placePins) { try { m.remove(); } catch (_) {} }
    placePins = [];
    if (placePop) { try { placePop.remove(); } catch (_) {} placePop = null; }
    if (!map || !ready || !ml || typeof Places === 'undefined' || !Places.pins) return;
    for (const p of Places.pins()) {
      const el = document.createElement('div');
      el.className = 'mn-place-icon mn-place-3d';
      el.innerHTML = p.html;
      el.title = p.title;
      el.setAttribute('aria-label', p.title);
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.dataset.mnPlacePin = String(p.n);
      const press = e => {
        e.stopPropagation(); e.preventDefault();
        if (placePop) { try { placePop.remove(); } catch (_) {} }
        const html = Places.pinPopupHtml(p.n);
        if (!html) return;
        // Offset up the pin, so the callout's tip is at the pin's head and
        // not over the point it marks.
        placePop = new ml.Popup({ className: 'mn-place-popup', maxWidth: '320px', offset: [0, -26] })
          .setLngLat([p.lon, p.lat]).setHTML(html).addTo(map);
        const pop = placePop;
        pop.on('close', () => { if (placePop === pop) placePop = null; });
      };
      el.addEventListener('click', press);
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') press(e); });
      const marker = new ml.Marker({ element: el, anchor: 'center', opacityWhenCovered: String(PLACE_COVERED) })
        .setLngLat([p.lon, p.lat]).addTo(map);
      placePins.push(marker);
    }
    standOnGround();
  }

  // ── The pin being moved (map-move-pin.js) ───────────────────────────────
  // MapMovePin's marker is a Leaflet L.Marker, and this canvas covers every
  // Leaflet pane: armed in 3-D, the mode came up with its panel in the corner
  // and its pin out of sight and out of reach, and a click on the ground fell
  // through to Leaflet with the flat map's coordinate for that pixel. So the
  // pin is drawn here as well, the photos' way — read from MapMovePin.drawn(),
  // never re-derived: the dashed leader and the "was here" ring in a source of
  // their own (`mn-movepin`), and the pin itself as a draggable DOM marker
  // wearing 2-D's own icon, so it is the same amber pin in both views. A drag
  // hands every position back through MapMovePin.moveTo() with the terrain's
  // own coordinate, and a click on the ground is routed there by the click
  // handler below, ahead of the paths and What is here.
  function movePinFeatures(d) {
    const out = [];
    if (d && d.from) {
      out.push({ type: 'Feature', properties: { kind: 'leader' },
                 geometry: { type: 'LineString', coordinates: [[d.from[1], d.from[0]], [d.at[1], d.at[0]]] } });
      out.push({ type: 'Feature', properties: { kind: 'ghost' },
                 geometry: { type: 'Point', coordinates: [d.from[1], d.from[0]] } });
    }
    return { type: 'FeatureCollection', features: out };
  }

  function syncMovePin() {
    if (!map || !ready) return;
    const d = typeof MapMovePin !== 'undefined' && MapMovePin.drawn ? MapMovePin.drawn() : null;
    const live = !!(d && d.onMap);
    const src = map.getSource('mn-movepin');
    if (src) src.setData(movePinFeatures(live ? d : null));
    if (!live) {
      if (pinMarker) { try { pinMarker.remove(); } catch (_) {} }
      pinMarker = null;
      pinDragging = false;
      return;
    }
    if (!pinMarker && ml) {
      const el = document.createElement('div');
      el.className = 'mn-movepin-icon mn-movepin-3d';
      el.innerHTML = '<div class="mn-movepin"><i class="mn-movepin-ring"></i><i class="mn-movepin-dot"></i></div>';
      el.title = `Drag to where ${d.name} stands`;
      pinMarker = new ml.Marker({ element: el, anchor: 'center', draggable: true })
        .setLngLat([d.at[1], d.at[0]]).addTo(map);
      pinMarker.on('dragstart', () => { pinDragging = true; });
      pinMarker.on('drag', () => {
        const p = pinMarker.getLngLat();
        MapMovePin.moveTo(p.lat, p.lng, { silent: true });
      });
      pinMarker.on('dragend', () => {
        pinDragging = false;
        const p = pinMarker.getLngLat();
        MapMovePin.moveTo(p.lat, p.lng);
      });
      // A press on the pin is the start of a drag, not a click on the ground
      // under it — which would move the pin to wherever MapLibre thinks that
      // pixel is, a hair from where it was.
      el.addEventListener('click', e => e.stopPropagation());
    } else if (!pinDragging) {
      pinMarker.setLngLat([d.at[1], d.at[0]]);
    }
    standOnGround();
  }

  // ── Draw & measure (map-draw.js) ────────────────────────────────────────
  // The sketches, as ground. A line is its vertices; a circle is the ring of
  // points its Google Earth export is (MapDraw's ringFor — the circle on the
  // sphere, not Leaflet's screen-space one, as the finder's search area is
  // here); a box is its four corners. All of it is draped on the terrain in
  // one block with the network's links, so a path drawn across a valley
  // follows the valley floor and a circle lies on the hills it takes in. The
  // ring is one Polygon feature that both the fill and the line layer read —
  // a line layer draws a polygon's outline.
  function drawFeatures(d) {
    const out = [];
    for (const s of d.shapes) {
      const props = { id: s.id, colour: s.colour, width: s.sel ? 4 : 2.5 };
      if (s.ring) {
        out.push({ type: 'Feature', properties: props,
                   geometry: { type: 'Polygon', coordinates: [s.ring.map(p => [p[1], p[0]])] } });
      } else if (s.path && s.path.length >= 2) {
        out.push({ type: 'Feature', properties: props,
                   geometry: { type: 'LineString', coordinates: s.path.map(p => [p[1], p[0]]) } });
      }
    }
    return { type: 'FeatureCollection', features: out };
  }

  // What is being clicked out: the dashed preview, the ring round the station
  // the next click would land on (2-D's, less the stroke Leaflet centres on
  // the radius and MapLibre puts outside it), and the profile cursor's dot.
  function liveFeatures(l) {
    const out = [];
    const pt = (p, props) => out.push({ type: 'Feature', properties: props,
                                        geometry: { type: 'Point', coordinates: [p[1], p[0]] } });
    if (l.ghost) {
      out.push({ type: 'Feature', properties: { kind: 'ghost', colour: l.ghost.colour },
                 geometry: { type: 'LineString', coordinates: l.ghost.path.map(p => [p[1], p[0]]) } });
    }
    if (l.hint) pt(l.hint.at, { kind: 'hint', colour: l.hint.colour, r: Math.max(1, l.hint.ring - 1) });
    if (l.dot)  pt(l.dot.at,  { kind: 'dot', colour: l.dot.colour });
    return { type: 'FeatureCollection', features: out };
  }

  // Whether a draw tool is armed, which is when every click here is a vertex.
  function drawArmed() {
    return !!(state.draw && state.draw.tool) && typeof MapDraw !== 'undefined' && !!MapDraw.click3d;
  }

  // How this camera sees the ground, for MapDraw's snap and profile cursor —
  // the three answers its own flatView() gives for Leaflet (map-draw.js). The
  // pins worth measuring are the ones the renderer drew inside the snap's box
  // round the pointer, asked of its own index rather than by projecting all
  // ~3,174 on every mousemove, each placed where it stands on the terrain.
  // A point the camera cannot place — behind it, where project() answers
  // with a mirror image — is null, and is never the nearest thing.
  function drawView(point) {
    const at = { x: point.x, y: point.y };
    const place = (lat, lon) => {
      const ll = new ml.LngLat(lon, lat);
      const p = map.project(ll);
      return p && isFinite(p.x) && isFinite(p.y) && pinScale(ll) != null ? { x: p.x, y: p.y } : null;
    };
    return {
      at,
      px: place,
      stations(r) {
        const list = [], pts = [], seen = new Set();
        if (dimK === 0) return { list, pts };    // out of sight is out of reach (see the click)
        const box = [[at.x - r, at.y - r], [at.x + r, at.y + r]];
        for (const f of map.queryRenderedFeatures(box, { layers: ['mn-stations'] })) {
          const id = f.properties && f.properties.id;
          if (id == null || seen.has(id)) continue;
          seen.add(id);
          const m = (state.mapMarkers || []).find(x => x.mnStationId === id);
          if (!m || !m.mnStation) continue;
          list.push(m);
          pts.push(place(m.mnStation.lat, m.mnStation.lon));
        }
        return { list, pts };
      },
    };
  }

  // ── What is under the pointer ───────────────────────────────────────────
  // The station a click or a hover at this spot means, or null. The pin the
  // pointer is on, if it is on one — the renderer's own answer, so two pins
  // overlapping are settled as the picture settles them — and otherwise the
  // nearest pin within PIN_HIT_PX of it. Nothing while the site finder has
  // the network at nought (see the click: out of sight is out of reach).
  function stationAt(point) {
    if (!map || dimK === 0) return null;
    const on = map.queryRenderedFeatures([point.x, point.y], { layers: ['mn-stations'] })[0];
    if (on && on.properties && on.properties.id != null) return on.properties.id;
    const pad = coarse() ? PIN_HIT_PX_TOUCH : PIN_HIT_PX;
    const box = [[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]];
    let best = null, bestD = Infinity;
    for (const f of map.queryRenderedFeatures(box, { layers: ['mn-stations'] })) {
      const id = f.properties && f.properties.id;
      if (id == null || !f.geometry) continue;
      const p = map.project(f.geometry.coordinates);
      const d = p && isFinite(p.x) && isFinite(p.y) ? Math.hypot(p.x - point.x, p.y - point.y) : Infinity;
      if (best == null || d < bestD) { best = id; bestD = d; }
    }
    return best;
  }

  // The radio path a click or a hover at this spot means — its feature's
  // properties (sid / rid / rid2, linkFeatures) — or null.
  function linkAt(point) {
    if (!map || dimK === 0) return null;
    const pad = LINK_HIT_PX;
    const box = [[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]];
    const f = map.queryRenderedFeatures(box, { layers: ['mn-links'] })[0];
    return f && f.properties ? f.properties : null;
  }

  function markerStation(id) {
    const m = (state.mapMarkers || []).find(x => x.mnStationId === id);
    return m && m.mnStation ? m.mnStation : null;
  }

  // ── The hover label ─────────────────────────────────────────────────────
  // What a pin or a path is, said where the pointer is, before it is clicked:
  // the station's name and kind, or the two ends of the path. 2-D has its
  // labels and its fanned stacks for this; a tilted view has neither, and
  // without it the only way to learn what a pin across the valley was is to
  // open its card. One look per frame, however fast the pointer moves, and
  // the label is rebuilt only when what it names changes. It takes no
  // pointer, and it is the pointer's alone — the card a click opens is the
  // keyboard's and the screen reader's way to the same words.
  function hoverAt(point) {
    tipAt = point;
    if (!tipFrame) tipFrame = requestAnimationFrame(hoverNow);
  }

  function hoverNow() {
    tipFrame = 0;
    if (!map || !tipAt) return;
    // A drive has the camera, and nothing on the map is a target ("Driving").
    if (drive) { hideTip(); return; }
    const canvas = map.getCanvas();
    // An armed tool's crosshair is syncDrawTool's, and every click is a vertex.
    if (drawArmed()) { hideTip(); return; }
    // The click's precedence, so the label names what a click would open.
    const sid = stationAt(tipAt);
    if (sid != null) {
      canvas.style.cursor = 'pointer';
      showTip('s:' + sid, () => stationTip(sid));
      return;
    }
    const moving = typeof MapMovePin !== 'undefined' && MapMovePin.armed() && MapMovePin.onMap();
    if (!moving) {
      const pad = LINK_HIT_PX;
      const box = [[tipAt.x - pad, tipAt.y - pad], [tipAt.x + pad, tipAt.y + pad]];
      if (map.queryRenderedFeatures(box, { layers: ['mn-draw-line'] }).length) {
        canvas.style.cursor = 'pointer';
        hideTip();
        return;
      }
      const sf = siteFeatAt(tipAt);
      if (sf) {
        canvas.style.cursor = 'pointer';
        showTip(`f:${sf.id}`, () => siteFeatTip(sf));
        return;
      }
      const line = linkAt(tipAt);
      if (line) {
        canvas.style.cursor = 'pointer';
        showTip(`l:${line.sid}:${line.rid}:${line.rid2}`, () => linkTip(line));
        return;
      }
    }
    canvas.style.cursor = '';
    hideTip();
  }

  function stationTip(id) {
    const s = markerStation(id);
    if (!s) return null;
    const role = typeof primaryRole === 'function' && s.roles ? primaryRole(s) : null;
    const kind = role && typeof ROLE_LABEL !== 'undefined' ? ROLE_LABEL[role] : '';
    return { head: s.name || `Station ${id}`,
             sub: [kind, 'click for its card'].filter(Boolean).join(' · ') };
  }

  function linkTip(p) {
    const name = id => { const s = markerStation(id); return s && s.name ? s.name : `Station ${id}`; };
    if (p.rid2 != null) {
      return { head: `${name(p.rid)} ↔ ${name(p.rid2)}`, sub: 'Backbone path · click for the path card' };
    }
    if (p.sid != null && p.rid != null) {
      return { head: `${name(p.sid)} → ${name(p.rid)}`, sub: 'Radio path · click for the path card' };
    }
    return null;
  }

  function showTip(key, words) {
    if (!host) return;
    if (key !== tipKey) {
      const w = words();
      if (!w) { hideTip(); return; }
      if (!tip) {
        tip = document.createElement('div');
        tip.className = 'map3d-tip';
        tip.setAttribute('aria-hidden', 'true');
        host.appendChild(tip);
      }
      tip.replaceChildren();
      const head = document.createElement('strong');
      head.textContent = w.head;
      tip.appendChild(head);
      if (w.sub) {
        const sub = document.createElement('span');
        sub.textContent = w.sub;
        tip.appendChild(sub);
      }
      tipKey = key;
    }
    tip.hidden = false;
    // Below and right of the pointer, and turned back inside the view at its
    // right and bottom edges.
    const GAP = 14;
    const W = host.clientWidth, H = host.clientHeight;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let x = tipAt.x + GAP, y = tipAt.y + GAP;
    if (x + w > W - 4) x = Math.max(4, tipAt.x - GAP - w);
    if (y + h > H - 4) y = Math.max(4, tipAt.y - GAP - h);
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  function hideTip() {
    if (tip) tip.hidden = true;
    tipKey = null;
  }

  // Everything MapDraw drew, or with `live` only what is being clicked out.
  // The shapes are rebuilt only when they changed — this runs on every
  // mousemove while a shape is being clicked out, and rebuilding the markers
  // then would drop a keyboard user's focus for no change at all.
  function syncDraw(live) {
    if (!map || !ready || typeof MapDraw === 'undefined' || !MapDraw.drawn) return;
    syncDrawLive();
    if (live) return;
    const d = MapDraw.drawn();
    syncDrawTool(d.tool);
    const key = JSON.stringify(d.shapes);
    if (key === drawKey) return;
    drawKey = key;
    const s = map.getSource('mn-draw');
    if (s) s.setData(drawFeatures(d));
    syncDrawPins(d);
  }

  // The cursor says a tool is armed, as 2-D's crosshair does (styles.css,
  // `.mn-drawing`, which reaches in here) — so a pointer left over a pin when
  // the tool went up is not left saying "click me". And a double click
  // finishes a line rather than zooming, which in 2-D is the map's own
  // double-click zoom switched off while the line tool is armed.
  function syncDrawTool(tool) {
    if (tool === drawTool) return;
    drawTool = tool;
    if (tool) map.getCanvas().style.cursor = '';
    if (tool === 'line') map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
  }

  // The pins and notes, and every shape's measurement, as DOM markers wearing
  // 2-D's markup and classes — so styles.css draws them here as it does
  // there, and a pin is recognisably the same pin in both views. DOM rather
  // than a symbol layer for syncSitePins' reasons: a symbol needs a glyphs
  // host for its font, and cannot be pressed or reached by the keyboard. A
  // pin or a note pressed selects it, as a click on it does in 2-D (where the
  // panel's row is the keyboard's way to it; here the marker is focusable
  // too), and stops there, for the finder's pins' reason. While a tool is
  // armed they let the click through to the ground (styles.css), as 2-D's do.
  // The colour is set on the element rather than written into its markup.
  function syncDrawPins(d) {
    const was = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.mnDrawId : null;
    for (const m of drawPins) m.remove();
    drawPins = [];
    if (!map || !ml) return;
    let refocus = null;
    const add = (el, at, opts) => drawPins.push(
      new ml.Marker({ element: el, opacityWhenCovered: '0.35', ...opts }).setLngLat([at[1], at[0]]).addTo(map));
    for (const s of d.shapes) {
      if (s.kind === 'pin' || s.kind === 'text') {
        const el = document.createElement('div');
        const ink = document.createElement(s.kind === 'pin' ? 'i' : 'span');
        if (s.kind === 'pin') {
          el.className = `mn-draw-pin mn-draw-3d${s.sel ? ' sel' : ''}`;
          ink.style.background = s.colour;
          ink.style.outlineColor = s.colour;
        } else {
          el.className = `mn-draw-textbox mn-draw-3d${s.sel ? ' sel' : ''}`;
          ink.style.borderColor = s.colour;
          ink.textContent = s.text;
        }
        el.appendChild(ink);
        el.title = s.name;
        el.setAttribute('aria-label', s.name);
        el.setAttribute('aria-pressed', String(!!s.sel));
        el.setAttribute('role', 'button');
        el.tabIndex = 0;
        el.dataset.mnDrawId = s.id;
        const pick = e => { e.stopPropagation(); e.preventDefault(); MapDraw.select(s.id); };
        el.addEventListener('click', pick);
        el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') pick(e); });
        if (was === s.id) refocus = el;
        // A pin hangs off its point (2-D's iconAnchor is its foot); a note's
        // box centres itself on its point in CSS, so its corner goes there.
        add(el, s.point, { anchor: s.kind === 'pin' ? 'bottom' : 'top-left' });
      }
      if (s.label && s.labelAt) {
        const el = document.createElement('div');
        el.className = 'mn-draw-label mn-draw-3d';
        el.style.borderColor = s.colour;
        // A line's label may carry its fade margin and its ground in
        // miniature: MapDraw's own markup (labelHtml), its text escaped there.
        if (s.labelHtml) el.innerHTML = s.labelHtml;
        else el.textContent = s.label;
        // Over a pin, as 2-D's tooltip is; on the middle of everything else.
        const pin = s.kind === 'pin';
        add(el, s.labelAt, { anchor: pin ? 'bottom' : 'center', offset: pin ? [0, -18] : [0, 0] });
      }
    }
    if (refocus) refocus.focus({ preventScroll: true });
    standOnGround();
  }

  // The live half: the source every mousemove, and two labels — the name of
  // the station a click would snap to, rebuilt only when that station
  // changes, and the profile cursor's ground height, moved and re-worded in
  // place, as 2-D's tooltip is.
  function syncDrawLive() {
    const l = MapDraw.drawnLive();
    const src = map.getSource('mn-draw-live');
    if (src) src.setData(liveFeatures(l));
    const hk = l.hint ? JSON.stringify([l.hint.at, l.hint.name, l.hint.colour]) : null;
    if (hk !== liveHintKey) {
      liveHintKey = hk;
      if (liveHint) { liveHint.remove(); liveHint = null; }
      if (l.hint && l.hint.name && ml) {
        const el = document.createElement('div');
        el.className = 'mn-draw-label mn-draw-3d';
        el.style.borderColor = l.hint.colour;
        el.textContent = l.hint.name;
        liveHint = new ml.Marker({ element: el, anchor: 'bottom', offset: [0, -(l.hint.ring + 2)] })
          .setLngLat([l.hint.at[1], l.hint.at[0]]).addTo(map);
      }
    }
    if (!l.dot) {
      if (liveDot) { liveDot.remove(); liveDot = null; }
    } else if (ml) {
      if (!liveDot) {
        const el = document.createElement('div');
        el.className = 'mn-profile-label mn-draw-3d';
        liveDot = new ml.Marker({ element: el, anchor: 'bottom', offset: [0, -8] }).setLngLat([l.dot.at[1], l.dot.at[0]]).addTo(map);
      }
      const el = liveDot.getElement();
      el.textContent = l.dot.label;
      el.hidden = !l.dot.label;
      liveDot.setLngLat([l.dot.at[1], l.dot.at[0]]);
    }
  }

  function dropDraw() {
    for (const m of drawPins) { try { m.remove(); } catch (_) {} }
    drawPins = [];
    if (liveHint) { try { liveHint.remove(); } catch (_) {} }
    if (liveDot)  { try { liveDot.remove(); } catch (_) {} }
    liveHint = null; liveDot = null; liveHintKey = null;
    drawKey = null;
    drawTool = null;
  }

  // ── Standing the DOM markers on the ground ──────────────────────────────
  // A marker is placed on the ground as far as the terrain has loaded when it
  // is added, and MapLibre places its markers again as tiles land only for the
  // ones that were there when the terrain was set — its 'terrain' event is
  // what starts that. Every marker this file makes is added after (style.load
  // sets the terrain first, and the finder and the photos build theirs again
  // as they change), so each stood where it was put: at sea level wherever the
  // tile under it was still on its way — on a hillside, tens of pixels below
  // its own point — until the camera next moved. Measured on the photos'
  // badges (npm run photos), and the finder's pins are made the same way. So
  // both are placed again after each frame until the map has loaded, the
  // condition MapLibre's own markers wait for, one chain of it at a time.
  let standing = false;
  function standOnGround() {
    if (standing || !map) return;
    standing = true;
    const again = () => {
      if (!map) { standing = false; return; }
      for (const m of sitePins) m.setLngLat(m.getLngLat());
      for (const p of photoPins) p.marker.setLngLat(p.marker.getLngLat());
      for (const m of drawPins) m.setLngLat(m.getLngLat());
      for (const m of placePins) m.setLngLat(m.getLngLat());
      if (pinMarker && !pinDragging) pinMarker.setLngLat(pinMarker.getLngLat());
      if (map.loaded() && !map.isMoving()) { standing = false; return; }
      map.once('render', again);
    };
    again();
  }

  // ── everything else, dimmed ─────────────────────────────────────────────
  // The site finder's slider, applied to what this view draws of the network:
  // the links, the pins, the What is here mark and the sheets. Not the base
  // raster and not the elevation drape — in 2-D those are the tile, elevation
  // and base-label panes the slider leaves alone, because they have sliders of
  // their own and are the ground being judged — and not the finder's own
  // layers, which are the point. Multiplied into the existing opacities rather
  // than replacing them, so the focus dim and a colouring's own translucency
  // survive; and restored to the plain `['get', 'op']` at 1, so an idle finder
  // leaves the style exactly as styleSpec() wrote it.
  function applyDim() {
    if (!map || !ready) return;
    const v = typeof MapSites !== 'undefined' && MapSites.dimOthers ? Number(MapSites.dimOthers()) : 1;
    dimK = isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
    const op = dimK === 1 ? ['get', 'op'] : ['*', ['get', 'op'], dimK];
    const set = (id, prop, value) => { if (map.getLayer(id)) map.setPaintProperty(id, prop, value); };
    set('mn-links', 'line-opacity', op);
    set('mn-links-casing', 'line-opacity', dimK === 1 ? ['get', 'cop'] : ['*', ['get', 'cop'], dimK]);
    set('mn-stations', 'circle-opacity', op);
    set('mn-stations', 'circle-stroke-opacity', op);
    set('mn-stations-outline', 'circle-stroke-opacity', op);
    set('mn-stations-outline-dash', 'icon-opacity', op);
    set('mn-here-ring', 'circle-stroke-opacity', dimK);
    set('mn-here-dot', 'circle-opacity', dimK);
    set('mn-here-dot', 'circle-stroke-opacity', dimK);
    // The field photos, which in 2-D are a pane of their own above the
    // slider's floor and so are "everything else" too. At nought a badge is
    // out of reach as well as out of sight, as the panes are (a transparent
    // node still takes the click that lands on it).
    set('mn-photos-dot', 'circle-opacity', dimK);
    set('mn-photos-dot', 'circle-stroke-opacity', dimK);
    set('mn-photos-cones', 'icon-opacity', dimK);
    for (const p of photoPins) {
      p.marker.setOpacity(String(dimK), String(PHOTO_COVERED * dimK));
      p.marker.getElement().style.pointerEvents = dimK === 0 ? 'none' : '';
    }
    // And the site features, whose pane is above that floor too.
    const L_ = sfLook();
    const cop = ['case', ['get', 'sel'], L_.casingOpacitySel, L_.casingOpacity];
    set('mn-sitefeat-casing', 'line-opacity', dimK === 1 ? cop : ['*', cop, dimK]);
    set('mn-sitefeat-line', 'line-opacity', dimK);
    set('mn-sitefeat-dash', 'line-opacity', dimK);
    set('mn-sitefeat-sel', 'circle-stroke-opacity', dimK);
    set('mn-sitefeat-dot', 'circle-opacity', dimK);
    set('mn-sitefeat-dot', 'circle-stroke-opacity', dimK);
    set('mn-sitefeat-pt', 'icon-opacity', dimK);
    map.triggerRepaint();              // the sheets read dimK in their own render
  }

  // ── the sheets ───────────────────────────────────────────────────────────
  //
  // One hop, as a vertical surface between the line of sight and the ground
  // under it. The geometry is a triangle strip: at each of SHEET_SAMPLES points
  // along the path, a vertex on the ground and a vertex on the ray.
  //
  // The maths is pathAnalyse's, not a second version of it, and the one
  // transform it needs is worth stating because getting it wrong would draw a
  // picture that disagrees with the profile card about whether a path is clear.
  //
  // A Radio Mobile profile — and path-profile.js, which is written to read like
  // one — keeps the line of sight *straight* and bends the earth up underneath
  // it: `bulged = ground + earthBulge(d1, d2, k)`, and clearance is
  // `los - bulged`. A 3-D view cannot do that: the ground is drawn where the
  // DEM says it is, because that is what the base map is draped over. So the
  // bulge is moved to the other side of the subtraction instead —
  //
  //     clearance = los - (ground + bulge) = (los - bulge) - ground
  //
  // — and the sheet's top edge is drawn at `los - bulge`: a ray that sags
  // towards the horizon exactly as far as the earth curves away under it. The
  // same clearance, the same verdict, the same number, in the frame the terrain
  // is already in.
  //
  // Vertical exaggeration multiplies both edges, so the sheet stays glued to
  // the hillside it belongs to and its apparent thickness scales with the
  // relief around it. The **colour** is computed from the true metres before
  // that multiplication, so a 2× view is a taller picture of the same answer
  // rather than a kinder one.
  function sheetFor(a, b) {
    const pa = endParams(a), pb = endParams(b);
    return Terrain.profile([[a.lat, a.lon], [b.lat, b.lon]], SHEET_SAMPLES).then(prof => {
      if (!prof || !prof.ok) return null;
      const an = pathAnalyse(prof, {
        elevA: pa.elev, elevB: pb.elev, aglA: pa.agl, aglB: pb.agl,
        freqMhz: freqFor(a, b),
      });
      if (!an || !an.ok || !an.pts || an.pts.length < 2) return null;
      const lat = prof.lat, lon = prof.lon;
      const row = [];
      for (let i = 0; i < an.pts.length; i++) {
        const p = an.pts[i];
        if (p.ground == null || lat[i] == null) continue;
        const ray = p.los - p.bulge;               // the ray, in the terrain's own frame
        // r1 is zero at both ends (d1 or d2 is zero), so the ratio there is not
        // a reading — the ends take the nearest interior sample's colour by
        // being given a clearance and no ratio, which the ramp treats as clear.
        row.push({
          lat: lat[i], lon: lon[i],
          ground: p.ground,
          ray: Math.max(ray, p.ground),            // never draw the sheet below ground
          ratio: p.ratio,
        });
      }
      return row.length >= 2 ? row : null;
    }).catch(() => null);
  }

  // Which hops get one. Terrain tiles are the cost, so the budget is spent on
  // what is being looked at: hops whose midpoint is in the current view,
  // nearest the centre first, capped. Whatever the cap drops is *counted and
  // reported* — a silent cap on a picture reads as "that is all of them", which
  // on this map means "none of the rest is obstructed".
  function sheetBudget() {
    if (!map || !state.data) return { pick: [], inView: 0, dropped: 0 };
    const b = map.getBounds();
    const byId = new Map(state.data.stations.map(s => [s.id, s]));
    const c = map.getCenter();
    const cand = [];
    for (const l of (state.mapLines || [])) {
      const role = l.mnLinkRole;
      if (role !== 'core' && role !== 'backbone') continue;
      const a = byId.get(l.mnLinkStationId != null ? l.mnLinkStationId : l.mnLinkRepeaterId);
      const z = byId.get(l.mnLinkRepeaterId2 != null ? l.mnLinkRepeaterId2 : l.mnLinkRepeaterId);
      if (!a || !z || a.lat == null || z.lat == null || a.id === z.id) continue;
      const mlat = (a.lat + z.lat) / 2, mlon = (a.lon + z.lon) / 2;
      if (!b.contains([mlon, mlat])) continue;
      cand.push({ a, z, d: acmaHaversineKm(c.lat, c.lng, mlat, mlon),
                  key: a.id < z.id ? `${a.id}|${z.id}` : `${z.id}|${a.id}` });
    }
    // One sheet per pair: a backbone path is drawn as a core and a dash, and
    // two identical surfaces in the same place is z-fighting, not emphasis.
    const seen = new Set();
    const uniq = cand.filter(x => (seen.has(x.key) ? false : (seen.add(x.key), true)));
    uniq.sort((x, y) => x.d - y.d);
    return { pick: uniq.slice(0, SHEET_MAX), inView: uniq.length,
             dropped: Math.max(0, uniq.length - SHEET_MAX) };
  }

  // Which hops are sheeted, and what each one measured — keyed by the pair, so
  // panning away and back costs nothing and the exaggeration slider costs
  // nothing at all.
  //
  // That last one is not a micro-optimisation, it is the difference between a
  // slider and a re-survey. `map.setTerrain()` fires `moveend`, so an
  // exaggeration change arrives here looking exactly like a pan — and a queue
  // that rebuilt on every arrival threw away every profile and re-fetched the
  // terrain behind it each time the slider moved a tenth. None of it can
  // change: a sheet's ground heights and Fresnel ratios are metres above sea
  // level and have nothing to do with how tall the picture is drawn.
  //
  // MapLos' cache is the model, one level down: it remembers verdicts and this
  // remembers the geometry behind one. It is not persisted, because it is
  // hundreds of samples a hop rather than a one-word verdict, and it is dropped
  // with the map.
  const sheetMem = new Map();   // 'idA|idB' → row of {lat, lon, ground, ray, ratio}

  function queueSheets() {
    sheets.gen++;
    sheets.queue = [];
    // `running` is deliberately NOT reset here. It counts promises that are in
    // flight, which is a fact about the world rather than about a generation:
    // the profiles the last round started are still running whatever this round
    // thinks, and they will each decrement it when they land. Zeroing it made
    // them decrement past zero, and `pending` — queued plus running — went
    // negative, which the panel renders as "-3 still measuring…".
    buf = null;
    if (!state.map3dSheets || !map || !ready) {
      sheets.pick = [];
      collect();
      rebuildSheets();
      return;
    }
    const { pick, inView, dropped } = sheetBudget();
    sheets.inView = inView;
    sheets.dropped = dropped;
    // What is already measured stays measured. Only the pairs that are new to
    // the view are queued, and `rows` is rebuilt from the cache each time so a
    // hop that has panned out of view stops being drawn.
    sheets.pick = pick;
    for (const p of pick) {
      if (!sheetMem.has(p.key)) sheets.queue.push({ ...p, gen: sheets.gen });
    }
    collect();
    rebuildSheets();
    pumpSheets();
  }

  // What is drawn, in the order the budget picked — nearest the centre of the
  // view first, always. Built from the cache rather than accumulated as results
  // land, so the list does not depend on the order tiles happened to arrive in:
  // the same view produces the same buffer whether the sheets were measured
  // just now or three pans ago, which is what makes the picture stable under a
  // slider and the check able to say so.
  function collect() {
    sheets.rows = [];
    sheets.done = sheets.failed = 0;
    for (const p of (sheets.pick || [])) {
      if (!sheetMem.has(p.key)) continue;
      // `null` is a remembered failure: a hop whose terrain could not be had
      // does not get asked again every time the map moves a pixel.
      const hit = sheetMem.get(p.key);
      if (hit) { sheets.rows.push(hit); sheets.done++; } else sheets.failed++;
    }
  }

  function pumpSheets() {
    while (sheets.running < SHEET_CONC && sheets.queue.length) {
      const job = sheets.queue.shift();
      sheets.running++;
      sheetFor(job.a, job.z).then(row => {
        // Remembered whichever generation asked for it — it was real work, and
        // a rebuild that happened while it was in flight does not unmake the
        // ground it measured. Bounded with the rest of the map's memory: the
        // cache dies with the GL context in close().
        sheetMem.set(job.key, row || null);
        if (job.gen !== sheets.gen) return;
        collect();
      }).finally(() => {
        // Always, and before the generation guard: this promise has landed, so
        // the in-flight count owes it a decrement whichever round queued it.
        // Clamped because close() swaps the whole ledger out from under any
        // profile still running, and a counter that can go negative is a
        // counter the panel can quote.
        sheets.running = Math.max(0, sheets.running - 1);
        if (job.gen !== sheets.gen) { pumpSheets(); return; }
        if (!sheets.queue.length && !sheets.running) rebuildSheets();
        else if (sheets.done % 8 === 0) rebuildSheets();   // show progress, not a wait
        setNote();
        pumpSheets();
      });
    }
    setNote();
  }

  // Every sheet in one buffer, drawn in one call: a draw call per hop would be
  // 80 a frame. Plain triangles, two to each stretch of a hop between samples,
  // rather than one long strip stitched from hop to hop: a strip's joins have
  // to be exactly degenerate, and the ones this used to make were not — the
  // triangle across each join was a real one, a pale wedge from the end of one
  // hop to the start of the next, wherever those were on the map.
  //
  // Each vertex carries, beside where it is and its colour, which edge it is on
  // (−1 the ground, +1 the ray) and which way the hop runs there, so the shader
  // can give the sheet its thickness (see the layer).
  const SHEET_STRIDE = 7;       // floats a vertex: x, y, z, the hop's dx, dy, colour, edge
  function rebuildSheets() {
    if (!ml || !map) return;
    const exag = state.map3dExag || 1;
    const out = [];
    for (const row of sheets.rows) {
      if (row.length < 2) continue;
      const g = [], r = [], t = [];
      for (const p of row) {
        g.push(ml.MercatorCoordinate.fromLngLat({ lng: p.lon, lat: p.lat }, p.ground * exag));
        r.push(ml.MercatorCoordinate.fromLngLat({ lng: p.lon, lat: p.lat }, p.ray * exag));
        // The ramp reads the Fresnel ratio, which is what pathAnalyse's verdict
        // reads: ≥0.6 clear, ≥0 marginal, <0 obstructed. Clamped either side so
        // a wildly clear hop is one green and not a gradient to white.
        t.push(p.ratio == null ? 1 : Math.max(0, Math.min(1, p.ratio / 0.6)));
      }
      const n = row.length;
      // Which way the hop runs at each sample, over the ground: from the one
      // before to the one after (one side only at the ends).
      const dir = g.map((_, i) => {
        const a = g[Math.max(0, i - 1)], b = g[Math.min(n - 1, i + 1)];
        return [b.x - a.x, b.y - a.y];
      });
      const v = (i, top) => {
        const c = top ? r[i] : g[i];
        out.push(c.x, c.y, c.z, dir[i][0], dir[i][1], t[i], top ? 1 : -1);
      };
      for (let i = 0; i + 1 < n; i++) {
        v(i, false); v(i, true);  v(i + 1, false);
        v(i, true);  v(i + 1, true); v(i + 1, false);
      }
    }
    const count = out.length / SHEET_STRIDE;
    buf = count >= 3 ? { data: new Float32Array(out), count } : null;
    if (map.getLayer('mn-sheets')) map.triggerRepaint();
    setNote();
  }

  // ── the custom layer ─────────────────────────────────────────────────────
  // A 3-D custom layer, so MapLibre gives it the same depth buffer the terrain
  // wrote into: a sheet behind a ridge is hidden by the ridge, which is the
  // whole reading — a curtain that disappears into a hill is a hop that does
  // not clear it.
  //
  // ── Its thickness ──
  // A sheet is a surface with no thickness, and most of the time the camera
  // sees it nearly edge-on. Tens of metres of clearance over a hop seen from
  // ten kilometres up and 62° over is under a pixel tall, and a surface under
  // a pixel tall is drawn as whichever pixels its triangles happen to cross:
  // a dotted, flickering thread that comes and goes as the camera moves.
  // Looked down on from overhead, it is nothing at all.
  //
  // So every sheet is drawn SHEET_PX wider than it is, on screen: each vertex
  // is moved half that, across the hop as the screen shows it, the ray's to the
  // side the sky is on and the ground's to the other. From overhead that is a
  // band SHEET_PX wide along the hop in the hop's colours; at a slant, a sheet
  // never less than SHEET_PX tall; close in, a sheet with a pixel or two more
  // round it. The ground's half goes into the hill and is hidden there by the
  // depth test, as the sheet's foot always was. And where the ground is above
  // the line, where the sheet has closed to nothing, the band is still there,
  // red, rather than the hop going missing exactly where it is blocked.
  //
  // Which side is the sky's is read off the projection of straight up at that
  // vertex, not off the ray's own vertex: where the sheet has closed the two
  // are one point and say nothing. Along a straight hop it is the same side
  // the whole way unless the hop runs straight at the camera, where the band
  // can pinch for a sample.
  const SHEET_PX    = 4;      // CSS px
  const SHEET_ALPHA = 0.42;
  const sheetLayer = {
    id: 'mn-sheets', type: 'custom', renderingMode: '3d',
    onAdd(m, gl) {
      // Screen directions are taken as the derivative of the projection along a
      // direction (w = 0) rather than by projecting a second point a step away:
      // a step of a metre is 2.5e-8 in mercator units, under float precision at
      // the coordinates a hop sits at.
      const vs = `#version 300 es
        uniform mat4 u_matrix;
        uniform vec2 u_half;
        uniform float u_px;
        in vec3 a_pos;
        in vec2 a_dir;
        in float a_t;
        in float a_side;
        out float v_t;
        vec2 onScreen(vec4 c, vec4 d) { return (d.xy * c.w - c.xy * d.w) * u_half; }
        void main() {
          v_t = a_t;
          vec4 c = u_matrix * vec4(a_pos, 1.0);
          gl_Position = c;
          if (c.w <= 0.0) return;
          vec2 along = onScreen(c, u_matrix * vec4(a_dir, 0.0, 0.0));
          vec2 up    = onScreen(c, u_matrix * vec4(0.0, 0.0, 1.0, 0.0));
          float len = length(along);
          if (len <= 0.0) return;
          vec2 n = vec2(-along.y, along.x) / len;
          if (dot(n, up) < 0.0) n = -n;
          gl_Position.xy += n * (a_side * 0.5 * u_px) / u_half * c.w;
        }`;
      const fs = `#version 300 es
        precision highp float;
        uniform vec3 u_bad;
        uniform vec3 u_mid;
        uniform vec3 u_good;
        uniform float u_alpha;
        in float v_t;
        out vec4 fragColor;
        void main() {
          vec3 c = v_t < 0.5 ? mix(u_bad, u_mid, v_t * 2.0)
                             : mix(u_mid, u_good, (v_t - 0.5) * 2.0);
          fragColor = vec4(c * u_alpha, u_alpha);
        }`;
      const mk = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        return sh;
      };
      this.map = m;
      this.prog = gl.createProgram();
      gl.attachShader(this.prog, mk(gl.VERTEX_SHADER, vs));
      gl.attachShader(this.prog, mk(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(this.prog);
      this.attrs = [['a_pos', 3, 0], ['a_dir', 2, 3], ['a_t', 1, 5], ['a_side', 1, 6]]
        .map(([name, size, at]) => ({ loc: gl.getAttribLocation(this.prog, name), size, at }));
      this.uMat   = gl.getUniformLocation(this.prog, 'u_matrix');
      this.uHalf  = gl.getUniformLocation(this.prog, 'u_half');
      this.uPx    = gl.getUniformLocation(this.prog, 'u_px');
      this.uBad   = gl.getUniformLocation(this.prog, 'u_bad');
      this.uMid   = gl.getUniformLocation(this.prog, 'u_mid');
      this.uGood  = gl.getUniformLocation(this.prog, 'u_good');
      this.uAlpha = gl.getUniformLocation(this.prog, 'u_alpha');
      this.vbo = gl.createBuffer();
      this.uploaded = null;
    },
    onRemove(m, gl) {
      if (this.prog) gl.deleteProgram(this.prog);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      this.prog = this.vbo = this.uploaded = this.map = null;
    },
    render(gl, args) {
      if (!buf || !this.prog || drive) return;
      // MapLibre 5 hands `render` a RenderArgs object whose
      // defaultProjectionData.mainMatrix is the one to use (it is the globe-safe
      // path as well as the mercator one). Earlier majors passed the matrix
      // itself as a bare array. Both are accepted here, and a shape that is
      // neither draws nothing rather than throwing on every frame — an
      // exception in a render loop is a dead tab, not a bug report.
      const mat = Array.isArray(args) ? args
        : args && args.defaultProjectionData ? args.defaultProjectionData.mainMatrix
        : args && args.modelViewProjectionMatrix ? args.modelViewProjectionMatrix
        : null;
      if (!mat) return;
      const dpr = this.map && this.map.getPixelRatio ? this.map.getPixelRatio() : (window.devicePixelRatio || 1);
      gl.useProgram(this.prog);
      gl.uniformMatrix4fv(this.uMat, false, mat);
      gl.uniform2f(this.uHalf, gl.drawingBufferWidth / 2, gl.drawingBufferHeight / 2);
      gl.uniform1f(this.uPx, SHEET_PX * dpr);
      gl.uniform3fv(this.uBad,  rgb(cssVar('--map-line-blocked', '#d81b60')));
      gl.uniform3fv(this.uMid,  rgb(cssVar('--warn', '#f9a825')));
      gl.uniform3fv(this.uGood, rgb(cssVar('--ok', '#2e7d32')));
      // The site finder's dim reaches the sheets too: they are the network's
      // hops, and a candidate's path is hard to read through a curtain.
      gl.uniform1f(this.uAlpha, SHEET_ALPHA * dimK);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
      if (this.uploaded !== buf) {
        gl.bufferData(gl.ARRAY_BUFFER, buf.data, gl.DYNAMIC_DRAW);
        this.uploaded = buf;
      }
      const stride = SHEET_STRIDE * 4;
      for (const a of this.attrs) {
        if (a.loc < 0) continue;
        gl.enableVertexAttribArray(a.loc);
        gl.vertexAttribPointer(a.loc, a.size, gl.FLOAT, false, stride, a.at * 4);
      }
      // Premultiplied alpha, because that is what MapLibre's own framebuffer
      // is in; ONE_MINUS_SRC_ALPHA against a straight-alpha colour double-darkens
      // everything behind the sheet.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      // A sheet is a surface with two sides and it is meant to be readable from
      // both; and depth *testing* stays on (that is the occlusion) while depth
      // *writing* goes off, so two crossing sheets blend rather than one of
      // them winning the whole overlap.
      gl.disable(gl.CULL_FACE);
      gl.depthMask(false);
      gl.drawArrays(gl.TRIANGLES, 0, buf.count);
      gl.depthMask(true);
      for (const a of this.attrs) if (a.loc >= 0) gl.disableVertexAttribArray(a.loc);
    },
  };

  // '#rrggbb' → [r, g, b] in 0..1, for a shader uniform. Anything that is not a
  // six-digit hex falls back to mid grey rather than to NaN, which renders as
  // nothing at all and would read as "no sheet here".
  function rgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
    if (!m) return new Float32Array([0.5, 0.5, 0.5]);
    const n = parseInt(m[1], 16);
    return new Float32Array([((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]);
  }

  // ── building and taking down the map ─────────────────────────────────────
  function styleSpec() {
    const base = BASES[baseName()];
    // How 2-D draws a site feature's line, and the zoom its points start at
    // here: 2-D's floor, less the step between the two maps' zooms (build()).
    const L_ = sfLook();
    const SF_PT_MIN = Math.max(0, ((typeof SiteFeatures !== 'undefined' && SiteFeatures.MIN_ZOOM) || 16) - 1);
    return {
      version: 8,
      sources: {
        'mn-base': { type: 'raster', tiles: base.tiles, tileSize: 256,
                     maxzoom: base.maxzoom, attribution: base.attribution },
        'mn-dem':  { type: 'raster-dem', tiles: [DEM_URL], tileSize: DEM_TILE_PX,
                     maxzoom: DEM_MAXZOOM, encoding: 'terrarium',
                     attribution: Terrain.attribution },
        'mn-links':    { type: 'geojson', data: linkFeatures() },
        'mn-stations': { type: 'geojson', data: stationFeatures() },
        'mn-here':     { type: 'geojson', data: hereFeature() },
        'mn-sites':    { type: 'geojson', data: siteFeatures() },
        // Filled by syncPhotos() once the style has loaded, after the cone's
        // image is added — a symbol laid out before its image exists is a
        // console warning and a missing cone.
        'mn-photos':   { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        // The move-pin mode's leader and "was here" ring (syncMovePin).
        'mn-movepin':  { type: 'geojson', data: movePinFeatures(null) },
        // Draw & measure's shapes, and what is being clicked out (syncDraw).
        // Empty here and filled once the style has loaded, as the photos are,
        // so the one place they are built is the one place they are rebuilt.
        'mn-draw':      { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        'mn-draw-live': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        // The stations' site features (syncSiteFeat), filled the same way.
        'mn-sitefeat':  { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
        // The route to a station (syncRoute), filled the same way, with the
        // router's credit — the route panel's own line, which is out of sight
        // while the route is driven.
        'mn-drive':     { type: 'geojson', data: { type: 'FeatureCollection', features: [] },
                          attribution: 'Route © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors, by Valhalla' },
      },
      layers: [
        { id: 'mn-base', type: 'raster', source: 'mn-base' },
        // ── The route to a station (map-drive.js, syncRoute) ─────────────
        // Under the links and over the ground's rasters, where its pane is in
        // 2-D (395, under the links at 400) — GROUND lists the four, so a
        // cadastre switched on later goes under them. 2-D's casing, then the
        // road's blue or the track's green, and what is not mapped dotted
        // white on a dark casing, each dot of the casing under a dot of the
        // line: MapLibre measures a dash in the line's own width, so the two
        // patterns are 2-D's ten pixels apart divided by each one's width.
        { id: 'mn-drive-casing', type: 'line', source: 'mn-drive',
          filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'kind'], 'gap']],
          layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
          paint: { 'line-color': ['get', 'casing'], 'line-opacity': 0.85, 'line-width': routeWidth(3.5) } },
        { id: 'mn-drive-gap-casing', type: 'line', source: 'mn-drive',
          filter: ['==', ['get', 'kind'], 'gap'],
          layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
          paint: { 'line-color': ['get', 'casing'], 'line-opacity': 0.85, 'line-width': routeWidth(3.5),
                   'line-dasharray': ['literal', [0, ROUTE_GAP_PX / 6]] } },
        { id: 'mn-drive-line', type: 'line', source: 'mn-drive',
          filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'kind'], 'gap']],
          layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
          paint: { 'line-color': ['get', 'colour'], 'line-width': routeWidth(0) } },
        { id: 'mn-drive-gap', type: 'line', source: 'mn-drive',
          filter: ['==', ['get', 'kind'], 'gap'],
          layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
          paint: { 'line-color': ['get', 'colour'], 'line-width': routeWidth(0),
                   'line-dasharray': ['literal', [0, ROUTE_GAP_PX / 2.5]] } },
        // The elevation drape goes between the base and the links, and is added
        // by syncElevation() rather than declared here: it is off by default,
        // its tile template carries the relief switch, and a source whose URL
        // has to change is easier to add and drop than to edit in place.
        // The links, draped: MapLibre lays a line layer on the terrain surface,
        // which is the first of the two depictions — a line that tracks across
        // the ground. Each over a white casing as in 2-D, drawn from the core
        // itself (see linkFeatures), which is what keeps a line readable over
        // the rising water, a satellite image or a dark base as it is there.
        { id: 'mn-links-casing', type: 'line', source: 'mn-links',
          filter: ['==', ['get', 'dash'], 0],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color':   '#ffffff',
            'line-width':   ['+', ['get', 'width'], LINK_3D_CASING],
            'line-opacity': ['get', 'cop'],
            'line-opacity-transition': { duration: 0, delay: 0 },
          } },
        { id: 'mn-links', type: 'line', source: 'mn-links',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color':   ['get', 'colour'],
            'line-width':   ['get', 'width'],
            'line-opacity': ['get', 'op'],
            // No easing on the opacities the site finder's slider multiplies
            // (applyDim): a drag has to move the picture with the thumb, and
            // MapLibre's default 300 ms transition makes it trail behind.
            'line-opacity-transition': { duration: 0, delay: 0 },
            'line-dasharray': ['case', ['==', ['get', 'dash'], 1],
                               ['literal', [2, 3]], ['literal', [1, 0]]],
          } },
        // ── The repeater site finder (map-sites.js) ──────────────────────
        // Its own source, between the network's links and its pins — the
        // place its lines' pane takes in 2-D (342, under the station canvas
        // at 400). Its numbered pins are DOM markers over all of it, as their
        // pane is over that canvas in 2-D (syncSitePins). The fill and the
        // lines are draped, and sit in one block with mn-links so the terrain
        // renders them in the same pass; the rings stand on the ground like
        // the pins. Dashes are the 2-D ones divided by the line width, which
        // is MapLibre's unit for them: '6 6' at 1.5 for the search area,
        // '7 6' at 3 for a cut path.
        { id: 'mn-sites-fill', type: 'fill', source: 'mn-sites',
          filter: ['==', ['get', 'kind'], 'area'],
          paint: { 'fill-color': ['get', 'colour'], 'fill-opacity': ['get', 'fillOp'] } },
        { id: 'mn-sites-area', type: 'line', source: 'mn-sites',
          filter: ['==', ['get', 'kind'], 'area'],
          paint: { 'line-color': ['get', 'colour'], 'line-width': ['get', 'width'],
                   'line-opacity': ['get', 'op'], 'line-dasharray': ['literal', [4, 4]] } },
        { id: 'mn-sites-links', type: 'line', source: 'mn-sites',
          filter: ['==', ['get', 'kind'], 'link'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': ['get', 'colour'], 'line-width': ['get', 'width'],
                   'line-opacity': ['get', 'op'],
                   'line-dasharray': ['case', ['==', ['get', 'dash'], 1],
                                      ['literal', [2.33, 2]], ['literal', [1, 0]]] } },
        // ── A station's site features (site-features.js, syncSiteFeat) ──
        // The lines: an access track, an orifice run, a cable run — 2-D's
        // casing, then the run in its kind's colour, solid with round ends or
        // dashed and squared off, as 2-D draws them. Over the network's links
        // and the finder's paths and under the sketches, draped with them.
        { id: 'mn-sitefeat-casing', type: 'line', source: 'mn-sitefeat',
          filter: ['==', ['geometry-type'], 'LineString'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': L_.casing,
                   'line-width': ['case', ['get', 'sel'], L_.casingWeightSel, L_.casingWeight],
                   'line-opacity': ['case', ['get', 'sel'], L_.casingOpacitySel, L_.casingOpacity],
                   'line-opacity-transition': { duration: 0, delay: 0 } } },
        { id: 'mn-sitefeat-line', type: 'line', source: 'mn-sitefeat',
          filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'dash'], '']],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': ['get', 'colour'],
                   'line-width': ['case', ['get', 'sel'], L_.weightSel, L_.weight],
                   'line-opacity-transition': { duration: 0, delay: 0 } } },
        { id: 'mn-sitefeat-dash', type: 'line', source: 'mn-sitefeat',
          filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!=', ['get', 'dash'], '']],
          layout: { 'line-cap': 'butt', 'line-join': 'round' },
          paint: { 'line-color': ['get', 'colour'],
                   'line-width': ['case', ['get', 'sel'], L_.weightSel, L_.weight],
                   'line-dasharray': sfDash(),
                   'line-opacity-transition': { duration: 0, delay: 0 } } },
        // ── Draw & measure (map-draw.js, syncDraw) ───────────────────────
        // Over the network and the finder, as a sketch is drawn over the map
        // it is about, and draped in the same block as them. 2-D's styling:
        // a 12% fill, a 2.5 px line (4 when it is the selected shape), and the
        // ghost's '5,5' dash at 2 px, which in MapLibre's units of the line's
        // width is 2.5 and 2.5.
        { id: 'mn-draw-fill', type: 'fill', source: 'mn-draw',
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { 'fill-color': ['get', 'colour'], 'fill-opacity': 0.12 } },
        { id: 'mn-draw-line', type: 'line', source: 'mn-draw',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': ['get', 'colour'], 'line-width': ['get', 'width'] } },
        { id: 'mn-draw-ghost', type: 'line', source: 'mn-draw-live',
          filter: ['==', ['get', 'kind'], 'ghost'],
          layout: { 'line-join': 'round' },
          paint: { 'line-color': ['get', 'colour'], 'line-width': 2,
                   'line-dasharray': ['literal', [2.5, 2.5]] } },
        { id: 'mn-sites-targets', type: 'circle', source: 'mn-sites',
          filter: ['==', ['get', 'kind'], 'target'],
          paint: { 'circle-radius': ['get', 'r'], 'circle-color': 'rgba(0,0,0,0)',
                   'circle-stroke-color': ['get', 'colour'], 'circle-stroke-width': ['get', 'width'],
                   'circle-stroke-opacity': ['get', 'op'] } },
        // ── The field photos (#200, syncPhotos) ──────────────────────────
        // Over the links and under the station pins — 2-D's photo pane sits
        // at 420, over the network's canvas and under the markers at 600 —
        // the cones first and the dot on them, as 2-D's markup has it. The
        // badges are DOM markers over all of it.
        { id: 'mn-photos-cones', type: 'symbol', source: 'mn-photos',
          filter: ['==', ['get', 'kind'], 'cone'],
          layout: { 'icon-image': PHOTO_CONE, 'icon-rotate': ['get', 'heading'],
                    'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map',
                    'icon-allow-overlap': true, 'icon-ignore-placement': true },
          paint: { 'icon-opacity-transition': { duration: 0, delay: 0 } } },
        { id: 'mn-photos-dot', type: 'circle', source: 'mn-photos',
          filter: ['==', ['get', 'kind'], 'dot'],
          // 2-D's dot: 8 px across with its 1.5 px ring. MapLibre strokes
          // outside the radius, so the radius is what is left inside.
          paint: { 'circle-radius': 2.5, 'circle-color': cssVar('--photo', '#ffc400'),
                   'circle-stroke-color': cssVar('--photo-ink', '#3a2a00'), 'circle-stroke-width': 1.5,
                   'circle-opacity-transition':        { duration: 0, delay: 0 },
                   'circle-stroke-opacity-transition': { duration: 0, delay: 0 } } },
        // The site features' points, over the photos and under the pins, as
        // their pane (425) is between the photos' (420) and the markers' in
        // 2-D: the amber ring round a picked one, then 2-D's glyph — or a dot
        // in its colour while the glyph is made (addSfImage). Billboarded like
        // the pins, and only as close in as 2-D draws them (see the section).
        { id: 'mn-sitefeat-sel', type: 'circle', source: 'mn-sitefeat', minzoom: SF_PT_MIN,
          filter: ['all', ['==', ['geometry-type'], 'Point'], ['get', 'sel']],
          paint: { 'circle-radius': 12, 'circle-color': 'rgba(0,0,0,0)',
                   'circle-stroke-color': '#ffc400', 'circle-stroke-width': 3,
                   'circle-stroke-opacity-transition': { duration: 0, delay: 0 } } },
        { id: 'mn-sitefeat-dot', type: 'circle', source: 'mn-sitefeat', minzoom: SF_PT_MIN,
          filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'icon'], '']],
          paint: { 'circle-radius': 5, 'circle-color': ['get', 'colour'],
                   'circle-stroke-color': L_.casing, 'circle-stroke-width': 1.6,
                   'circle-opacity-transition':        { duration: 0, delay: 0 },
                   'circle-stroke-opacity-transition': { duration: 0, delay: 0 } } },
        { id: 'mn-sitefeat-pt', type: 'symbol', source: 'mn-sitefeat', minzoom: SF_PT_MIN,
          filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'icon'], '']],
          layout: { 'icon-image': ['get', 'icon'],
                    'icon-allow-overlap': true, 'icon-ignore-placement': true },
          paint: { 'icon-opacity-transition': { duration: 0, delay: 0 } } },
        // Where the route starts: 2-D's ringed dot, standing on the ground
        // under the pins as its pane is under theirs.
        { id: 'mn-drive-start', type: 'circle', source: 'mn-drive',
          filter: ['==', ['get', 'kind'], 'start'], layout: { visibility: 'none' },
          paint: { 'circle-radius': 5.5, 'circle-color': '#ffffff',
                   'circle-stroke-color': ['get', 'casing'], 'circle-stroke-width': 3 } },
        { id: 'mn-drive-start-dot', type: 'circle', source: 'mn-drive',
          filter: ['==', ['get', 'kind'], 'start'], layout: { visibility: 'none' },
          paint: { 'circle-radius': 3, 'circle-color': ['get', 'colour'] } },
        // The Bureau's forecast and information locations' outlines
        // (map-symbols.js): 2-D's pink, as a ring round the pin's own —
        // solid for a forecast location, dashed for an information one.
        // MapLibre strokes outside the radius, so the pin reaches r + w and
        // the outline starts there. Under the pins and never a target — a
        // click is the pin's. The dashed ring is an image (addSlsDashImage),
        // centred on the pin, billboarded as the circles are.
        { id: 'mn-stations-outline', type: 'circle', source: 'mn-stations',
          filter: ['all', ['!=', ['get', 'outline'], ''], ['==', ['get', 'dash'], '']],
          paint: {
            'circle-radius':       ['+', ['get', 'r'], ['get', 'w']],
            'circle-color':        'rgba(0,0,0,0)',
            'circle-stroke-color': ['get', 'outline'],
            'circle-stroke-width': 2.5,
            'circle-stroke-opacity': ['get', 'op'],
            'circle-stroke-opacity-transition': { duration: 0, delay: 0 },
          } },
        //
        // "cooperative", not "always" (icon-allow-overlap): MapLibre gives a
        // symbol it is told to always show no depth at all — a billboarded
        // icon is drawn at z 0 — so the far plane that ends the terrain and
        // the circle pins with it never ended these. Tilted towards the
        // horizon, every information location out past the last of the
        // ground (853 of them across the state) stood in the sky as a ring
        // with no pin in it. Placed cooperatively, an icon is held to
        // placement's own distance cut-off — nothing further than five times
        // the camera's distance to the middle of the view, where a pin is a
        // fifth of its size and under a pixel — and to the edge of the
        // screen. Nothing on this map collides with it: every symbol layer
        // here ignores placement, so no ring is ever hidden by another.
        { id: 'mn-stations-outline-dash', type: 'symbol', source: 'mn-stations',
          filter: ['!=', ['get', 'dash'], ''],
          layout: { 'icon-image': ['get', 'dash'],
                    'icon-overlap': 'cooperative', 'icon-ignore-placement': true },
          paint: { 'icon-opacity': ['get', 'op'],
                   'icon-opacity-transition': { duration: 0, delay: 0 } } },
        { id: 'mn-stations', type: 'circle', source: 'mn-stations',
          paint: {
            'circle-color':        ['get', 'fill'],
            'circle-radius':       ['get', 'r'],
            'circle-stroke-color': ['get', 'ring'],
            'circle-stroke-width': ['get', 'w'],
            'circle-opacity':      ['get', 'op'],
            'circle-stroke-opacity': ['get', 'op'],
            'circle-opacity-transition':        { duration: 0, delay: 0 },
            'circle-stroke-opacity-transition': { duration: 0, delay: 0 },
            // Left billboarded (the default, `circle-pitch-alignment: viewport`)
            // rather than laid flat on the ground: at 70° of pitch a
            // map-aligned circle is a thin ellipse, and a station pin has to
            // stay a readable dot at every camera angle.
            //
            // What it is NOT doing is deciding whether a pin behind a hill is
            // drawn. MapLibre depth-tests circle layers against the terrain by
            // itself — measured, not assumed: the same two pins either side of
            // a ridge both render with terrain off and only the near one with
            // it on. On this map that is information rather than a defect (a
            // station you can see over the ground is a station you have line of
            // sight to), but it is also a pin that is *missing*, so the panel
            // note says it out loud rather than leaving somebody to conclude a
            // station is not there.
          } },
        // ── Where the last What is here pick was (#194) ───────────────────
        // The 2-D map marks it with a Leaflet marker, which is under the
        // canvas in this mode — so a pick made here would answer about a point
        // with nothing on the map to say which point. Same cyan as
        // `.mn-here-ring` / `.mn-here-dot` in styles.css, as a ring and a dot,
        // drawn over the pins because it is the thing just asked about.
        { id: 'mn-here-ring', type: 'circle', source: 'mn-here',
          paint: { 'circle-radius': 11, 'circle-color': 'rgba(0,0,0,0)',
                   'circle-stroke-color': '#00e5ff', 'circle-stroke-width': 2,
                   'circle-stroke-opacity-transition': { duration: 0, delay: 0 } } },
        { id: 'mn-here-dot', type: 'circle', source: 'mn-here',
          paint: { 'circle-radius': 3.5, 'circle-color': '#00e5ff',
                   'circle-stroke-color': 'rgba(0,0,0,.5)', 'circle-stroke-width': 2,
                   'circle-opacity-transition':        { duration: 0, delay: 0 },
                   'circle-stroke-opacity-transition': { duration: 0, delay: 0 } } },
        // ── The pin being moved: 2-D's dashed leader and hollow "was here"
        // ring, in 2-D's colours (map-move-pin.js), over everything — it is
        // the thing being operated. The pin itself is a DOM marker.
        { id: 'mn-movepin-leader', type: 'line', source: 'mn-movepin', filter: ['==', ['get', 'kind'], 'leader'],
          layout: { 'line-cap': 'round' },
          paint: { 'line-color': cssVar('--accent', '#0b5cab'), 'line-width': 2, 'line-dasharray': [2.5, 2.5] } },
        { id: 'mn-movepin-ghost', type: 'circle', source: 'mn-movepin', filter: ['==', ['get', 'kind'], 'ghost'],
          paint: { 'circle-radius': 9, 'circle-color': 'rgba(0,0,0,0)',
                   'circle-stroke-color': cssVar('--muted', '#6b7a89'), 'circle-stroke-width': 2 } },
        // ── Draw & measure, live: the ring round the station a click would
        // snap to, and the elevation profile's cursor — 2-D's blue dot with
        // its white casing, over everything, as each is the thing being
        // pointed at. Their labels are DOM markers (syncDrawLive).
        { id: 'mn-draw-hint', type: 'circle', source: 'mn-draw-live', filter: ['==', ['get', 'kind'], 'hint'],
          paint: { 'circle-radius': ['get', 'r'], 'circle-color': 'rgba(0,0,0,0)',
                   'circle-stroke-color': ['get', 'colour'], 'circle-stroke-width': 2 } },
        { id: 'mn-draw-dot', type: 'circle', source: 'mn-draw-live', filter: ['==', ['get', 'kind'], 'dot'],
          paint: { 'circle-radius': 4, 'circle-color': ['get', 'colour'],
                   'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.95 } },
      ],
      sky: {
        'sky-color': cssVar('--map3d-sky', '#7fb3e8'),
        'horizon-color': cssVar('--map3d-horizon', '#dfeaf5'),
        'fog-color': cssVar('--map3d-fog', '#e8eef5'),
        'fog-ground-blend': 0.6,
        'horizon-fog-blend': 0.6,
      },
    };
  }

  // The base's roads and names (BASE_REFS), added, swapped or dropped to
  // match the base the 2-D map is showing. Nothing is asked again while the
  // base keeps the same ones.
  function syncBaseRefs() {
    if (!map || !ready) return;
    const svcs = BASE_REFS[baseName()] || [];
    const key = svcs.join('|');
    if (key === refKey && svcs.every((_, i) => map.getLayer(REF_IDS[i]))) return;
    for (const id of REF_IDS) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
    refKey = key;
    svcs.forEach((svc, i) => {
      const id = REF_IDS[i];
      // The canvases' names stop where the canvases do, at 16, and are
      // stretched past it with them; Satellite's go on natively.
      map.addSource(id, {
        type: 'raster', tileSize: 256, maxzoom: svc.startsWith('Canvas/') ? 16 : 19,
        tiles: [`https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`],
        ...(svc.startsWith('Reference/') ? { attribution: REF_CREDIT } : {}),
      });
      map.addLayer({ id, type: 'raster', source: id }, under(id));
    });
  }

  // Add, drop or restyle the elevation drape to match what Map display says.
  // Called when the style loads, and from MapElevation whenever its switch, its
  // slider or its relief toggle moves.
  //
  // Opacity is a paint property and is set in place; the tile template is not,
  // so a relief toggle rebuilds the source. That asymmetry is MapLibre's rather
  // than a choice: `setPaintProperty` cannot change where tiles come from, and
  // the renderer will not refetch a URL it already holds.
  function syncElevation() {
    if (!map || !ready) return;
    const key = elevTiles();
    if (key !== elevKey) {
      if (map.getLayer('mn-elev')) map.removeLayer('mn-elev');
      if (map.getSource('mn-elev')) map.removeSource('mn-elev');
      elevKey = key;
      if (key) {
        map.addSource('mn-elev', {
          type: 'raster', tiles: [key], tileSize: MapElevation.TILE_PX,
          maxzoom: MapElevation.MAX_NATIVE, attribution: MapElevation.attribution,
        });
        // Above the base it is painted over, below everything the network draws
        // on top of it — the same place it occupies in 2-D, where its pane sits
        // at 245 between the base tiles and the overlays.
        map.addLayer({ id: 'mn-elev', type: 'raster', source: 'mn-elev',
                       paint: { 'raster-opacity': elevOpacity() } }, under('mn-elev'));
      }
      return;
    }
    if (key) map.setPaintProperty('mn-elev', 'raster-opacity', elevOpacity());
  }

  // ── The Queensland cadastre (map-lots.js, map-roads.js) ────────────────
  // Draped between the elevation ramp and the links, roads over lots — the
  // order their panes take in 2-D (336 and 338, over the ramp at 245 and under
  // the network). Each is on when its Map display switch is, and each file's
  // tiles() says what to fetch and how it is styled, so the lines here are the
  // lines there. Called when the style loads and from either switch.
  //
  // Their own zoom floors, as tile minzooms: past them nothing is asked, and a
  // far slope that would need a coarser tile is left bare — at that distance a
  // property line is a smear, and a smear of lot lines reads as texture.
  //
  // MapLots' one export carries the easements and the land tenure tint too
  // (map-lots.js, its header), so its layer is on while any of its three
  // switches is, and its template says which of them it holds.
  const CAD = [
    { id: 'mn-lots',  name: 'property boundary',
      on: () => !!(state.mapLots || state.mapEasements || state.mapTenure),
      mod: () => (typeof MapLots !== 'undefined' ? MapLots : null) },
    { id: 'mn-roads', name: 'road parcel', on: () => !!state.mapRoads,
      mod: () => (typeof MapRoads !== 'undefined' ? MapRoads : null) },
  ];
  // The ground's raster stack, bottom up: a layer added later goes under the
  // first of the ones above it that exists, so the order never depends on
  // which was added first.
  const GROUND = ['mn-base', 'mn-elev', ...REF_IDS, 'mn-water', 'mn-areas', 'mn-polar', 'mn-lots', 'mn-roads',
                  'mn-drive-casing', 'mn-drive-gap-casing', 'mn-drive-line', 'mn-drive-gap',
                  'mn-links-casing', 'mn-links'];

  // More map layers (map-feeds.js, #296): its pictures are draped the way the
  // cadastre is — its areas under the property lines, its lines over the road
  // parcels — and the power network, weed records and tide gauges it drew as
  // shapes go over those (syncFeedShapes). Both read what the 2-D layer has
  // on and drew; nothing here asks a service a question of its own.
  function feedDrapes() {
    if (typeof MapFeeds === 'undefined' || typeof MapFeeds.drapes !== 'function') return [];
    return MapFeeds.drapes().map(f => ({
      id: `mn-feed-${f.id}`, name: f.label, by: f.by, band: f.band,
      on: () => MapFeeds.enabled(f.id),
      mod: () => ({ tiles: () => MapFeeds.tiles(f.id) }),
    }));
  }
  const drapes = () => CAD.concat(feedDrapes());
  const FEED_SHAPES = ['mn-feed-net-ug', 'mn-feed-net', 'mn-feed-points'];

  function ground() {
    const fd = feedDrapes();
    const g = GROUND.slice();
    g.splice(g.indexOf('mn-lots'), 0, ...fd.filter(f => f.band === 'areas').map(f => f.id));
    g.splice(g.indexOf('mn-roads') + 1, 0, ...fd.filter(f => f.band !== 'areas').map(f => f.id), ...FEED_SHAPES);
    return g;
  }

  function under(id) {
    const G = ground();
    const above = G.slice(G.indexOf(id) + 1);
    return above.find(l => map.getLayer(l)) || 'mn-links-casing';
  }

  function dropCadastre(id) {
    if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(id)) map.removeSource(id);
    delete cadKeys[id];
  }

  function syncCadastre() {
    if (!map || !ready) return;
    const gen = ++cadGen;
    for (const c of drapes()) {
      const mod = c.mod();
      if (!c.on() || !mod || typeof mod.tiles !== 'function') { dropCadastre(c.id); continue; }
      mod.tiles().then(t => {
        if (gen !== cadGen || !map || !ready || !c.on()) return;
        if (cadKeys[c.id] === t.url && map.getLayer(c.id)) return;
        dropCadastre(c.id);
        cadFails[c.id] = 0;
        map.addSource(c.id, { type: 'raster', tiles: [t.url], tileSize: t.size,
                              minzoom: t.minzoom, maxzoom: t.maxzoom, attribution: t.attribution });
        map.addLayer({ id: c.id, type: 'raster', source: c.id,
                       paint: { 'raster-opacity': t.opacity } }, under(c.id));
        cadKeys[c.id] = t.url;
        setNote();
      }).catch(() => {});
    }
    setNote();
  }

  // The shapes More map layers drew in 2-D (MapFeeds.shapes()): the power
  // network as lines on the ground, underground dashed; the weed records and
  // tide gauges as dots. Sources made once and their data replaced.
  function syncFeedShapes() {
    if (!map || !ready) return;
    const sh = typeof MapFeeds !== 'undefined' && typeof MapFeeds.shapes === 'function'
      ? MapFeeds.shapes() : null;
    const empty = { type: 'FeatureCollection', features: [] };
    const want = { 'mn-feed-lines': sh ? sh.lines : empty, 'mn-feed-pts': sh ? sh.points : empty };
    const any = want['mn-feed-lines'].features.length || want['mn-feed-pts'].features.length;
    if (!any && !map.getSource('mn-feed-lines')) return;
    for (const [src, data] of Object.entries(want)) {
      if (map.getSource(src)) map.getSource(src).setData(data);
      else map.addSource(src, { type: 'geojson', data });
    }
    if (!map.getLayer('mn-feed-net-ug')) {
      map.addLayer({ id: 'mn-feed-net-ug', type: 'line', source: 'mn-feed-lines', filter: ['==', ['get', 'ug'], true],
        layout: { 'line-cap': 'butt' },
        paint: { 'line-color': ['get', 'colour'], 'line-width': ['get', 'width'], 'line-dasharray': [3, 2] } },
        under('mn-feed-net-ug'));
    }
    if (!map.getLayer('mn-feed-net')) {
      map.addLayer({ id: 'mn-feed-net', type: 'line', source: 'mn-feed-lines', filter: ['!=', ['get', 'ug'], true],
        paint: { 'line-color': ['get', 'colour'], 'line-width': ['get', 'width'] } }, under('mn-feed-net'));
    }
    if (!map.getLayer('mn-feed-points')) {
      map.addLayer({ id: 'mn-feed-points', type: 'circle', source: 'mn-feed-pts',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'kind'], 'tide'], 7, 4],
          'circle-color': ['get', 'colour'], 'circle-opacity': ['get', 'opacity'],
          'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5,
          'circle-pitch-alignment': 'map',
        } }, under('mn-feed-points'));
    }
  }

  // ── Polar radio coverage (map-polar.js, #188) ──────────────────────────
  // The plot MapPolar painted for the 2-D map, draped on the relief: coverage
  // running up a valley and stopping at a ridge, with the ridge in view — the
  // picture the plot was always trying to be. The same picture, not a second
  // computation: one image in Web Mercator over the plot's box, which an image
  // source stretches over the same four corners Leaflet's overlay does, and
  // the terrain then carries like any other raster, so it lies on the ground
  // rather than over it. Moving the threshold is a repaint of levels MapPolar
  // already holds (its own separation, and MapFade's) — a new image here and
  // not one terrain tile asked for again.
  //
  // Between the elevation ramp and the cadastre, the order the 2-D panes take
  // (245, 332, 336). Called when the style loads and on every paint or clear.
  function syncPolar() {
    if (!map || !ready) return;
    const d = typeof MapPolar !== 'undefined' && MapPolar.drawn ? MapPolar.drawn() : null;
    if (!d) {
      if (map.getLayer('mn-polar')) map.removeLayer('mn-polar');
      if (map.getSource('mn-polar')) map.removeSource('mn-polar');
      if (polarGen !== null) { polarGen = null; setNote(); }
      return;
    }
    if (d.gen === polarGen && map.getLayer('mn-polar')) return;
    const b = d.box;
    const coordinates = [[b.west, b.north], [b.east, b.north], [b.east, b.south], [b.west, b.south]];
    const src = map.getSource('mn-polar');
    if (src && src.updateImage && map.getLayer('mn-polar')) {
      // In place: a repaint swaps the picture without the layer blinking out.
      src.updateImage({ url: d.url, coordinates });
      map.setPaintProperty('mn-polar', 'raster-opacity', d.opacity);
    } else {
      if (map.getLayer('mn-polar')) map.removeLayer('mn-polar');
      if (src) map.removeSource('mn-polar');
      map.addSource('mn-polar', { type: 'image', url: d.url, coordinates });
      map.addLayer({ id: 'mn-polar', type: 'raster', source: 'mn-polar',
                     paint: { 'raster-opacity': d.opacity, 'raster-fade-duration': 0 } }, under('mn-polar'));
    }
    polarGen = d.gen;
    setNote();
  }

  // ── Views' repeater areas (map-paths.js; Run 2's N3, option B) ──────────
  // With Which paths set to Areas, the flat map shades each repeater's
  // stations instead of drawing their paths — and this view, which only
  // mirrors lines, showed the backbone and nothing else. MapPaths hands over
  // the same shading for the camera's box (drawn3d), and it is draped here as
  // the polar plot is: an image source over the box's four corners, carried
  // by the terrain. A box is the camera's, padded, so a small turn needs no
  // new picture; one is drawn again when the camera settles somewhere the
  // picture does not cover, or the areas change. Over the elevation ramp and
  // the water, under the polar plot and the cadastre.
  const AREAS_PAD = 0.25;
  function dropAreas() {
    if (map && map.getLayer('mn-areas')) map.removeLayer('mn-areas');
    if (map && map.getSource('mn-areas')) map.removeSource('mn-areas');
    if (areasKey !== null) { areasKey = null; setNote(); }
  }
  function syncAreas(force) {
    if (!map || !ready) return;
    const P = typeof MapPaths !== 'undefined' && MapPaths.areas3d ? MapPaths : null;
    const on = P ? P.areas3d() : null;
    if (!on) { dropAreas(); return; }
    const b = map.getBounds();
    const view = { west: b.getWest(), east: b.getEast(), north: Math.min(85, b.getNorth()), south: Math.max(-85, b.getSouth()) };
    const had = areasKey && areasKey.box;
    const inside = had && areasKey.gen === on.gen && view.west >= had.west && view.east <= had.east
      && view.north <= had.north && view.south >= had.south;
    if (inside && !force && map.getLayer('mn-areas')) return;
    const dx = (view.east - view.west) * AREAS_PAD, dy = (view.north - view.south) * AREAS_PAD;
    const box = { west: view.west - dx, east: view.east + dx, north: Math.min(85, view.north + dy), south: Math.max(-85, view.south - dy) };
    const d = P.drawn3d(box);
    if (!d) { dropAreas(); return; }
    const coordinates = [[box.west, box.north], [box.east, box.north], [box.east, box.south], [box.west, box.south]];
    const src = map.getSource('mn-areas');
    if (src && src.updateImage && map.getLayer('mn-areas')) {
      src.updateImage({ url: d.url, coordinates });
    } else {
      if (map.getLayer('mn-areas')) map.removeLayer('mn-areas');
      if (src) map.removeSource('mn-areas');
      map.addSource('mn-areas', { type: 'image', url: d.url, coordinates });
      map.addLayer({ id: 'mn-areas', type: 'raster', source: 'mn-areas',
                     paint: { 'raster-opacity': 1, 'raster-fade-duration': 0 } }, under('mn-areas'));
    }
    const first = areasKey === null;
    areasKey = { gen: on.gen, box };
    if (first) setNote();
  }
  function queueAreas() {
    if (areasTimer) clearTimeout(areasTimer);
    areasTimer = setTimeout(() => { areasTimer = null; syncAreas(false); }, 200);
  }

  // ── Trees and buildings (EPIC #276, #278) ──────────────────────────────
  // What stands round a station, stood on the relief when the view is close:
  // - **buildings**, a zoom-14 tile at a time, each tile from one of two places
  //   and never from both (docs/ground-cover-sources.md, "Buildings"):
  //   · the State's LiDAR-drawn outlines (Queensland, where surveyed), kept
  //     for us as zoom-14 vector tiles in R2 and served by /api/ground
  //     (worker/ground.js; built by tools/ground/qld-buildings.mjs), drawn up
  //     to each outline's measured roof height above the ground;
  //   · Overture Maps' buildings — OpenStreetMap's outlines, and Microsoft's
  //     machine-drawn ones where OpenStreetMap has none — for every tile the
  //     State has nothing in: the rest of Queensland, and New South Wales.
  //     Read straight from Overture's one file (see "Overture's buildings"),
  //     drawn up to their `height`, or 3.2 m a floor where they give floors
  //     instead, or one storey where they give neither;
  // - **trees** from Meta and WRI's canopy heights, read through /api/canopy
  //   (worker/canopy.js) by ground-cover.js, which finds each tree top and
  //   hands back a trunk and a crown to draw up from the ground.
  // All are MapLibre fill-extrusions, so they stand on the terrain and hide
  // behind hills. Only close in: buildings from MapLibre zoom 14 (their tiles'
  // own), trees from 14.5, within 1.5 km of the centre, so a wide view asks
  // for nothing. Under the pins and What is here, over the draped ground.
  //
  // The buildings are one source fed by a protocol of this file's own
  // (`mn-ground://z/x/y`, registered once a page, as the drape's is). For each
  // tile it asks the State's tile first and hands that back if there is one;
  // only a tile the State has none for (204, 404, or a store that cannot be
  // reached just now) is asked of Overture. So a tile holds the State's
  // buildings or Overture's, and the same house is never drawn twice — at the
  // price that a tile the edge of a survey runs through shows the State's
  // buildings and none past the edge. Until meta.json says the State's tiles
  // are built, and outside the bounds it gives, the State is not asked at all.
  // The two sources' layers keep their own names ('buildings', 'building'),
  // so each has its own fill-extrusion, in the same colour.
  //
  // Each build of the source has its own tile URLs (`?b=`): MapLibre's worker
  // keeps what it made of a tile it over-zooms, by URL, for as long as the
  // map lasts — a source taken off and put back included — so a tile that was
  // empty while Overture was out of reach would stay empty after it came back.
  const GROUND_BLD_Z = 14;
  const GROUND_TREES_Z = 14.5;
  const GROUND_BOX_M = 1500;
  const GROUND_COLOURS = { building: '#d9d1c3', crown: '#3f8f45', trunk: '#6b4a2e' };
  const GROUND_PROTO = 'mn-ground';
  const GROUND_SRC = 'mn-bld';
  const FLOOR_M = 3.2;        // a floor, for an Overture building that gives floors and no height
  const ONE_STOREY_M = 3.5;   // …and one that gives neither
  const OVT_MIN_M = 3;        // …and never lower than this: most of Overture's heights in
                              // Queensland are Microsoft's estimates from photos, and run low
                              // (a median of 1 m at Tenterfield), so a house would be a slab
  // `num_floors` is asked for with `has` first: a `*` on a missing one is an
  // error, not a null, and an error in a coalesce is not passed over — MapLibre
  // draws the whole building at 0 m instead.
  const OVT_HEIGHT = ['max', OVT_MIN_M, ['to-number', ['coalesce', ['get', 'height'],
    ['case', ['has', 'num_floors'], ['*', ['to-number', ['get', 'num_floors']], FLOOR_M], ONE_STOREY_M]], ONE_STOREY_M]];
  const EMPTY_FC = { type: 'FeatureCollection', features: [] };
  const groundOn = () => !!state.map3dGround && !drive;
  const groundBefore = () => (map.getLayer('mn-sites-targets') ? 'mn-sites-targets' : undefined);
  let groundReg = false;   // the protocol, registered once per page
  let groundBuild = 0;     // the source's builds so far; its tile URLs carry the number
  let groundCache = new Map();   // z/x/y → a tile being fetched or lately fetched (sharedTile)
  // Where each tile in view came from ('state', 'overture' or 'none'), the last
  // few hundred of them, and the counts — for the panel and the check.
  let groundFrom = new Map();
  let groundTally = { state: 0, overture: 0, none: 0, failed: 0 };
  function dropGround() {
    if (!map) return;
    for (const id of ['mn-trees', 'mn-buildings', 'mn-buildings-ovt']) if (map.getLayer(id)) map.removeLayer(id);
    for (const id of ['mn-trees', GROUND_SRC]) if (map.getSource(id)) map.removeSource(id);
    groundTrees = null;
  }
  // Whether the State's buildings tiles have been built yet, asked once a session.
  function buildingsMeta() {
    if (groundMeta !== undefined) return Promise.resolve(groundMeta);
    return fetch('/api/ground/qld-buildings/meta.json')
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(m => (groundMeta = m && typeof m === 'object' ? m : null));
  }

  // ── Overture's buildings ──
  // One PMTiles file for the whole world, read a tile at a time by the
  // `pmtiles` library with range requests, so a view costs a few hundred KB
  // of it. ground-cover.js opens it (GroundCover.overture: the library from
  // unpkg, pinned, on the first tile that needs it; the release looked up in
  // Overture's catalogue, the child marked latest, once a page) and shares it
  // with the digital twin, which reads the same tiles (#280). Any of it
  // failing leaves the State's tiles drawing and the panel saying so; the next
  // build of the source tries again.
  const OVT_CREDIT = '© OpenStreetMap contributors, Overture Maps Foundation (ODbL)';
  let ovt = null;     // { p, file, release, failed }: this build of the source's hold on the file
  function overture() {
    if (ovt) return ovt.p;
    const o = ovt = { p: null, file: null, release: null, failed: false };
    const open = typeof GroundCover !== 'undefined' && typeof GroundCover.overture === 'function'
      ? GroundCover.overture() : Promise.resolve(null);
    o.p = open.then(r => {
      if (!r || !r.file) { o.failed = true; return null; }
      o.file = r.file;
      o.release = r.release;
      return o;
    }, () => { o.failed = true; return null; })
      .then(r => { if (ovt === o && map) setNote(); return r; });
    return o.p;
  }

  // A tile's corners, west, south, east, north, in degrees.
  function tileBox(z, x, y) {
    const n = 2 ** z, lon = v => v / n * 360 - 180;
    const lat = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v / n))) * 180 / Math.PI;
    return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
  }
  // Whether the State may have drawn buildings in this tile: its tiles are
  // built, and the tile touches their bounds.
  function stateMayHave(z, x, y) {
    if (!groundMeta) return false;
    const b = groundMeta.bounds;
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) return true;
    const t = tileBox(z, x, y);
    return t[0] <= b[2] && t[2] >= b[0] && t[1] <= b[3] && t[3] >= b[1];
  }
  function tileFrom(key, from) {
    groundTally[from]++;
    groundFrom.delete(key);
    groundFrom.set(key, from);
    if (groundFrom.size > 400) groundFrom.delete(groundFrom.keys().next().value);
  }
  // One tile's bytes: the State's, or else Overture's, or else none (an
  // empty tile, which MapLibre draws as nothing without calling it an error).
  async function groundTile(z, x, y, signal) {
    const key = `${z}/${x}/${y}`;
    if (stateMayHave(z, x, y)) {
      let res = null;
      try { res = await fetch(`${location.origin}/api/ground/qld-buildings/${key}.pbf`, { signal }); } catch (err) {
        if (signal && signal.aborted) throw err;
      }
      if (res && res.status === 200) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength) { tileFrom(key, 'state'); return buf; }
      }
    }
    const o = await overture();
    if (signal && signal.aborted) throw new DOMException('The tile is no longer wanted', 'AbortError');
    let got = null;
    if (o) {
      try { got = await o.file.getZxy(z, x, y, signal); } catch (err) {
        if (signal && signal.aborted) throw err;
        groundTally.failed++;
        setNote();
        throw err;
      }
    }
    if (got && got.data && got.data.byteLength) { tileFrom(key, 'overture'); return got.data; }
    tileFrom(key, 'none');
    return new ArrayBuffer(0);
  }
  // Past zoom 14 MapLibre asks for a zoom-14 tile once for every piece of it
  // on screen — up to sixteen at zoom 16 — and one of Overture's is a few
  // hundred KB. So each tile is fetched once and shared while it is wanted: a
  // copy to each asker (MapLibre hands the bytes it is given to its worker,
  // which leaves nothing behind), the fetch called off only when every asker
  // has gone, and the last few dozen kept for the next pan.
  const GROUND_KEEP = 32;
  function sharedTile(z, x, y, signal) {
    const key = `${z}/${x}/${y}`;
    let e = groundCache.get(key);
    if (e) groundCache.delete(key);
    else {
      const ctl = new AbortController();
      e = { ctl, users: 0, done: false };
      e.p = groundTile(z, x, y, ctl.signal);
      e.p.then(() => { e.done = true; }, () => { if (groundCache.get(key) === e) groundCache.delete(key); });
    }
    groundCache.set(key, e);
    while (groundCache.size > GROUND_KEEP) groundCache.delete(groundCache.keys().next().value);
    e.users++;
    return new Promise((resolve, reject) => {
      let left = false;
      const leave = () => {
        if (left) return false;
        left = true;
        e.users--;
        if (signal) signal.removeEventListener('abort', gone);
        return true;
      };
      function gone() {
        if (!leave()) return;
        if (!e.done && e.users <= 0) { e.ctl.abort(); if (groundCache.get(key) === e) groundCache.delete(key); }
        reject(new DOMException('The tile is no longer wanted', 'AbortError'));
      }
      if (signal) {
        if (signal.aborted) { gone(); return; }
        signal.addEventListener('abort', gone, { once: true });
      }
      e.p.then(d => { if (leave()) resolve(d.slice(0)); }, err => { if (leave()) reject(err); });
    });
  }
  function registerGroundProtocol() {
    if (groundReg || !ml || typeof ml.addProtocol !== 'function') return;
    groundReg = true;
    ml.addProtocol(GROUND_PROTO, async (params, abort) => {
      const m = /:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url || '');
      if (!m) throw new Error('bad buildings tile url');
      return { data: await sharedTile(+m[1], +m[2], +m[3], abort && abort.signal) };
    });
  }

  function syncGround() {
    if (!map || !ready) return;
    if (!groundOn()) { groundGen++; dropGround(); setNote(); return; }
    const gen = ++groundGen;
    buildingsMeta().then(meta => {
      if (gen !== groundGen || !map || !ready || !groundOn() || map.getSource(GROUND_SRC)) return;
      registerGroundProtocol();
      // A new source asks Overture afresh if it could not be had last time.
      if (ovt && ovt.failed) ovt = null;
      groundBuild++;
      groundCache = new Map();
      groundFrom = new Map();
      groundTally = { state: 0, overture: 0, none: 0, failed: 0 };
      map.addSource(GROUND_SRC, {
        type: 'vector', tiles: [`${GROUND_PROTO}://{z}/{x}/{y}?b=${groundBuild}`],
        minzoom: GROUND_BLD_Z, maxzoom: GROUND_BLD_Z,
        attribution: [meta && meta.attribution ? String(meta.attribution) : '', OVT_CREDIT].filter(Boolean).join('; '),
      });
      const paint = h => ({ 'fill-extrusion-color': GROUND_COLOURS.building, 'fill-extrusion-height': h,
                            'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.92 });
      map.addLayer({ id: 'mn-buildings', type: 'fill-extrusion', source: GROUND_SRC, 'source-layer': 'buildings',
        minzoom: GROUND_BLD_Z, paint: paint(['get', 'h']) }, groundBefore());
      // Overture marks a few buildings as under the ground; those are left out.
      map.addLayer({ id: 'mn-buildings-ovt', type: 'fill-extrusion', source: GROUND_SRC, 'source-layer': 'building',
        minzoom: GROUND_BLD_Z, filter: ['!=', ['get', 'is_underground'], true], paint: paint(OVT_HEIGHT) }, groundBefore());
      setNote();
    });
    if (!map.getSource('mn-trees')) {
      map.addSource('mn-trees', { type: 'geojson', data: EMPTY_FC,
        attribution: typeof GroundCover !== 'undefined' ? GroundCover.ATTRIBUTION : '' });
      map.addLayer({ id: 'mn-trees', type: 'fill-extrusion', source: 'mn-trees', minzoom: GROUND_TREES_Z,
        paint: { 'fill-extrusion-color': ['match', ['get', 'kind'], 'trunk', GROUND_COLOURS.trunk, GROUND_COLOURS.crown],
                 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'base'],
                 'fill-extrusion-opacity': 0.95 } }, groundBefore());
    }
    const src = map.getSource('mn-trees');
    if (map.getZoom() < GROUND_TREES_Z || typeof GroundCover === 'undefined' || typeof GroundCover.trees !== 'function') {
      src.setData(EMPTY_FC);
      groundTrees = null;
      setNote();
      return;
    }
    // Round the centre, and never past what is on screen.
    const c = map.getCenter(), b = map.getBounds();
    const dLat = GROUND_BOX_M / 111320, dLon = GROUND_BOX_M / (111320 * Math.cos(c.lat * Math.PI / 180));
    const box = { west: Math.max(b.getWest(), c.lng - dLon), east: Math.min(b.getEast(), c.lng + dLon),
                  south: Math.max(b.getSouth(), c.lat - dLat), north: Math.min(b.getNorth(), c.lat + dLat) };
    GroundCover.trees(box).then(fc => {
      if (gen !== groundGen || !map || !map.getSource('mn-trees')) return;
      map.getSource('mn-trees').setData(fc);
      groundTrees = Object.assign({ trees: Math.round((fc.features || []).length / 2) }, fc.meta || {});
      setNote();
    }).catch(() => { if (gen === groundGen) { groundTrees = { error: true }; setNote(); } });
  }
  function queueGround() {
    if (groundTimer) clearTimeout(groundTimer);
    groundTimer = setTimeout(() => { groundTimer = null; syncGround(); }, 350);
  }
  // What the panel says about them. Overture's part is said as it stands —
  // not asked yet, read, or not to be had — and the State's as its tiles do.
  function groundNoteHtml() {
    if (!groundOn()) return '';
    const n = groundTrees && !groundTrees.error ? Number(groundTrees.trees) || 0 : null;
    const trees = groundTrees && groundTrees.error ? 'the tree heights could not be read just now'
      : n == null ? 'trees once you zoom in close'
      : `${n.toLocaleString()} tree${n === 1 ? '' : 's'} within 1.5 km${groundTrees.capped ? ' (the tallest, where there are more)' : ''}`;
    const known = groundMeta !== undefined, stateOn = !!groundMeta, ovtOn = known && !(ovt && ovt.failed);
    const stateWord = 'the State’s outlines measured by laser survey from the air (LiDAR) where Queensland has surveyed';
    const ovtWord = 'Overture Maps’ (OpenStreetMap’s and Microsoft’s outlines)';
    const away = 'could not be reached just now';
    const bld = !known ? 'buildings close in'
      : stateOn && ovtOn ? `buildings from ${stateWord}, and from ${ovtWord} everywhere else`
      : stateOn ? `buildings from ${stateWord} only — <span class="txt-warn">Overture Maps’ buildings, for
          everywhere else, ${away}</span>`
      : ovtOn ? `buildings from ${ovtWord} (the State’s laser-measured ones are not ready yet)`
      : `<span class="txt-warn">no buildings: Overture Maps’ ${away}, and the State’s are not ready yet</span>`;
    const failed = groundTally.failed ? ` <span class="txt-warn">${groundTally.failed} of Overture’s
      tile${groundTally.failed === 1 ? '' : 's'} could not be read, so some buildings are missing.</span>` : '';
    const heights = [stateOn ? 'building heights are the State’s measured roofs' : '',
      ovtOn ? `${stateOn ? 'or' : 'building heights are'} Overture’s where it gives one — a building with no
        height given is drawn one storey (${ONE_STOREY_M} m) tall, and none lower than ${OVT_MIN_M} m` : ''].filter(Boolean).join(', ');
    return `Trees and buildings: ${trees}; ${bld}.${failed} Tree heights are Meta and WRI’s, from satellite photos of
      2010–2020${heights ? `; ${heights}` : ''}.<br>`;
  }

  // ── Flow in 3-D (map-flow.js's dashes, as MapLibre can draw them) ──────
  // Two line layers on the links' own source, over them: the field paths'
  // dashes and the backbone's pulses on its amber, white and warm white —
  // the 2-D Flow's sizes, gaps and speeds, with the backbone's a little
  // slower. White rather than each path's colour: 2-D gives its coloured
  // dashes a white edge, which is what reads on the satellite photo, and a
  // path's own colour alone (the slate blue of one colour) is lost on it. A MapLibre dash pattern cannot be slid along a line, so
  // the pattern itself is stepped: each step starts the line a unit later in
  // the pattern, and the dashes run start to end — station to repeater,
  // repeater on to the base — the way the 2-D Flow runs. Only while Views
  // draws Flow (not Live readings, which is ⏱️ Latency's) and nobody is
  // driving; they stand still unless Flow is playing (Play, the device's
  // reduced-motion setting, Presenting).
  //
  // Lengths in a dash pattern are line widths. 2-D's field dashes are 6 px
  // on and 44 off at 42 px a second; the backbone's 16 on and 56 off at 0.7
  // of that.
  const FLOW_3D = [
    { id: 'mn-links-flow', bb: false, w: 2, on: 3, gap: 22, pxs: 42 },
    { id: 'mn-links-flow-bb', bb: true, w: 3, on: 5, gap: 19, pxs: 42 * 0.7 },
  ];
  const FLOW_3D_FRAME_MS = 1000 / 30;   // no more often than this
  const flow3d = { raf: null, last: 0, shift: {}, ms: 0 };
  // The pattern `shift` units along: a dash `on` long and a gap, the line
  // starting `shift` units into the gap before it.
  function flowDash(on, gap, shift) {
    return shift <= gap ? [0, shift, on, gap - shift] : [shift - gap, gap, on - (shift - gap), 0];
  }
  function flow3dOn() {
    const vd = viewsDrawing();
    return !!(vd && vd.draw === 'flow' && vd.flow && vd.flow.mode !== 'live' && map && ready && !drive);
  }
  function flow3dMoving() {
    const vd = viewsDrawing();
    // A page out of view gets no frames, so the loop waits there by itself.
    if (!vd || state.presenting) return false;
    return vd.flow.playing != null ? !!vd.flow.playing : !reducedMotion();
  }
  function stopFlow3d() {
    if (flow3d.raf) cancelAnimationFrame(flow3d.raf);
    flow3d.raf = null;
    flow3d.last = 0;
  }
  function frameFlow3d(t) {
    flow3d.raf = null;
    if (!map || !map.getLayer(FLOW_3D[0].id) || !flow3dOn() || !flow3dMoving()) return;
    if (!flow3d.last) flow3d.last = t;
    if (t - flow3d.last >= FLOW_3D_FRAME_MS) {
      const vd = viewsDrawing();
      const speed = Math.max(0.25, Number(vd && vd.flow && vd.flow.speed) || 1);
      // The dashes' own clock: it stands while they do, and a late frame
      // moves them no further than a tenth of a second would.
      flow3d.ms += Math.min(t - flow3d.last, 100) * speed;
      flow3d.last = t;
      for (const L of FLOW_3D) {
        const period = L.on + L.gap;
        const k = Math.floor((flow3d.ms / 1000) * L.pxs / L.w) % period;
        if (k === flow3d.shift[L.id] || !map.getLayer(L.id)) continue;
        flow3d.shift[L.id] = k;
        map.setPaintProperty(L.id, 'line-dasharray', ['literal', flowDash(L.on, L.gap, k)]);
      }
    }
    flow3d.raf = requestAnimationFrame(frameFlow3d);
  }
  function syncFlow3d() {
    if (!map || !ready) return;
    if (!flow3dOn()) {
      stopFlow3d();
      for (const L of FLOW_3D) if (map.getLayer(L.id)) map.removeLayer(L.id);
      return;
    }
    if (map.getLayer('mn-links')) {
      for (const L of FLOW_3D) {
        if (map.getLayer(L.id)) continue;
        const ids = map.getStyle().layers.map(x => x.id);
        // Over the links and the field dashes, under whatever was over them.
        const after = ids[Math.max(ids.indexOf('mn-links'), ids.indexOf(FLOW_3D[0].id)) + 1];
        map.addLayer({
          id: L.id, type: 'line', source: 'mn-links',
          filter: ['all', ['==', ['get', 'dash'], 0], ['>', ['get', 'op'], 0.02],
                   L.bb ? ['has', 'rid2'] : ['!', ['has', 'rid2']]],
          layout: { 'line-cap': 'butt', 'line-join': 'round' },
          paint: {
            'line-color': L.bb ? '#fff4cc' : '#ffffff',
            'line-width': L.w,
            // A path the focus has dimmed keeps its dashes, faint, as 2-D's do.
            'line-opacity': ['case', ['==', ['get', 'dim'], 1], 0.25, 0.95],
            'line-dasharray': ['literal', flowDash(L.on, L.gap, flow3d.shift[L.id] || 0)],
          },
        }, after);
      }
    }
    if (flow3dMoving()) { if (!flow3d.raf) flow3d.raf = requestAnimationFrame(frameFlow3d); } else stopFlow3d();
  }

  // ── The rising water ───────────────────────────────────────────────────
  // Water rising through the heights of the ground in view — from a metre
  // under the lowest, or sea level where the view reaches the sea, to a
  // metre over the highest — held at the top for a
  // moment, let out, and round again: the digital twin's flood water
  // (digital-twin.js, "the flood water") over the whole view rather than one
  // station's patch, and for a different question. Not how high a river gets,
  // but how the land lies: which pins, roads and lots stand above which, and
  // where the low country runs. A scale up the right of the view says the
  // height and holds it (waterScaleHtml). On unless Rising water in the 3-D
  // panel is turned off, and remembered when it is.
  //
  // It is a `color-relief` layer — MapLibre colouring the ground by its own
  // height off a DEM source, draped on the terrain like any raster. The ramp
  // is the water: the twin's colour at the line, darker with depth, clear
  // above it. Moving the line is a new ramp, which re-drapes the terrain tiles
  // in view (a style change does) and fetches nothing. So the shoreline is the
  // ground's own contour at that height, on the same terrarium tiles the relief
  // is built from, and runs up a valley as the valley does.
  //
  // On a source of its own, though the tiles are the same: MapLibre asks that
  // a colour relief and the terrain not share one, and says so in the console
  // when they do.
  //
  // What it is not is flood modelling, and it says so along the foot of the
  // view in the twin's red for as long as it is on (waterCaveatHtml), and in
  // the panel note. The line is level across the view, and every hollow under
  // it is wet whether a river could reach it or not — the twin asks which
  // ground joins the channel by its gauge; this has no channel to ask about.
  const WATER_DEM      = 'mn-water-dem';
  const WATER_FPS      = 15;   // the ramp at most this often — each is a re-drape of the view
  const WATER_LINE_HZ  = 8;    // the scale's reading, at most this often
  const WATER_GRID     = 8;    // points across the canvas, each way, read for the ground's range —
                               // each is a read back from the GPU (MapLibre's unproject on terrain)
  const WATER_MIN_SPAN = 10;   // m: flat ground still gets a rise worth watching
  const WATER_LABEL_PX = 26;   // the least room between two heights named up the scale
  const WATER_CLEAR    = ['interpolate', ['linear'], ['elevation'], 0, 'rgba(0,0,0,0)', 1, 'rgba(0,0,0,0)'];

  // `lo`/`hi`, the ground's range in view in m; `level`, where the water
  // stands. `anim` null is "as the browser prefers" — rising, unless it asks
  // for reduced motion — and `hold` is where still water stands, in m (null:
  // halfway). Both last the session, as the twin's do, and outlive a rebuild.
  let water = { lo: null, hi: null, level: null, anim: null, hold: null, t0: 0,
                lastDraw: 0, lastLine: 0, raf: 0, rangeTimer: 0, colours: null, scale: null };
  let waterClock = null;   // the check's seam: a shorter cycle (Map3D._waterClock)

  // Not while a drive has the camera: an animation over the road ahead is
  // the last thing a driver needs, and the switch is left as it was.
  function waterShown() { return !!state.map3dWater && !!map && ready && !drive; }

  function reducedMotion() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) { return false; }
  }
  // Presenting (#279): the water stands still on a shared screen.
  function waterAnimating() {
    if (typeof state !== 'undefined' && state.presenting) return false;
    return water.anim == null ? !reducedMotion() : water.anim;
  }

  // The twin's cycle: the rise, the hold at the top and the drain, in seconds.
  function waterClockOpts() {
    return waterClock || { rise: FloodStages.RISE_S, hold: FloodStages.HOLD_S, drain: FloodStages.DRAIN_S };
  }

  // The twin's water colour at the line and, below, halfway to its deepest AEP
  // blue, as the tokens hold them — read once per build rather than once per
  // frame. See-through at both, so the roads, lots and names under the water
  // still read: the point is what stands where, and the water is a level.
  function waterColours() {
    const line = rgb(cssVar('--flood-water-below', '#3d8bfd')), navy = rgb(cssVar('--flood-water-aep-last', '#15227a'));
    const deep = line.map((x, i) => x + (navy[i] - x) * 0.55);
    const rgba = (c, a) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
    return { line: rgba(line, 0.42), deep: rgba(deep, 0.62), clear: rgba(line, 0),
             swatch: cssVar('--flood-water-below', '#3d8bfd') };
  }

  // The ramp for water standing at `L` m: clear above the line, the line's
  // colour just under it, darkening to the deepest a fifth of the range down
  // (three metres at least), so a valley floor reads deeper than its banks.
  // The step at the line is a few centimetres of ramp: MapLibre interpolates
  // between the stops and between the ground's own pixels, which keeps the
  // edge sharp without a jag.
  function waterRamp(L) {
    const span = water.hi - water.lo, c = water.colours;
    const deep = Math.max(3, span * 0.2), edge = Math.max(0.05, span / 4000);
    return ['interpolate', ['linear'], ['elevation'], L - deep, c.deep, L - edge, c.line, L, c.clear];
  }

  // The lowest and highest ground in view: the terrain under a grid of points
  // across the canvas, in metres — the terrain's reading carries the
  // exaggeration and the ramp does not. Only ground a tile has been drawn for
  // counts: elsewhere MapLibre answers 0, which is sea level rather than an
  // answer, so the sky over the horizon and a tile still on its way leave no
  // mark. Null while nothing is drawn yet.
  function waterGround() {
    const c = map.getCanvas(), w = c.clientWidth, h = c.clientHeight;
    const t = map.terrain;
    if (!w || !h || !t) return null;
    const ex = (map.getTerrain() || {}).exaggeration || 1;
    const read = typeof t.getDrawnElevationForLngLat === 'function'
      ? ll => t.getDrawnElevationForLngLat(ll) : ll => map.queryTerrainElevation(ll);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < WATER_GRID; i++) {
      for (let j = 0; j < WATER_GRID; j++) {
        const ll = map.unproject([(i + 0.5) / WATER_GRID * w, (j + 0.5) / WATER_GRID * h]);
        const e = ll ? read(ll) : null;
        if (e == null || !isFinite(e)) continue;
        lo = Math.min(lo, e / ex);
        hi = Math.max(hi, e / ex);
      }
    }
    return isFinite(lo) ? { lo, hi } : null;
  }

  // The range read again: after the camera stops, and as terrain tiles land.
  // Rising, the water keeps its place in the cycle, so a new range moves it
  // with the scale; held, it keeps its height.
  //
  // Never below 0 m. Zoomed out to the coast, the lowest ground in view is the
  // sea floor, thousands of metres down, and a rise from there spends nearly
  // all of its time under the sea, which the ramp draws as water at every
  // level anyway (it is below the line). So the water starts at sea level, or
  // a metre under the lowest ground when that is higher.
  function rangeWater() {
    water.rangeTimer = 0;
    if (!waterShown() || !map.getLayer('mn-water')) return;
    const g = waterGround();
    if (!g) return;
    let lo = Math.max(0, g.lo), hi = Math.max(0, g.hi);
    if (hi - lo < WATER_MIN_SPAN) {
      lo = Math.max(0, (lo + hi) / 2 - WATER_MIN_SPAN / 2);
      hi = lo + WATER_MIN_SPAN;
    }
    lo = Math.max(0, Math.floor(lo) - 1);
    hi = Math.ceil(hi) + 1;
    if (lo === water.lo && hi === water.hi) return;
    water.lo = lo;
    water.hi = hi;
    if (waterAnimating()) waterTick(performance.now(), true);
    else setWaterLevel(water.hold != null ? water.hold : (lo + hi) / 2);
    layoutWaterScale();
  }

  function queueWaterRange(ms = 300) {
    if (!waterShown()) return;
    clearTimeout(water.rangeTimer);
    water.rangeTimer = setTimeout(rangeWater, ms);
  }

  // The water at `L` m, kept inside the range and to the centimetre — a finer
  // step is a re-drape that changes nothing on screen. True when it moved.
  function setWaterLevel(L) {
    if (!map || !map.getLayer('mn-water') || water.lo == null) return false;
    const v = Math.round(Math.max(water.lo, Math.min(water.hi, L)) * 100) / 100;
    if (v === water.level) return false;
    water.level = v;
    map.setPaintProperty('mn-water', 'color-relief-color', waterRamp(v));
    return true;
  }

  // One frame of the rise (`now` on the rAF clock). `force` draws whatever the
  // frame rate says, for a range that has just changed under it.
  function waterTick(now, force = false) {
    if (water.lo == null) return;
    if (!force && now - water.lastDraw < 1000 / WATER_FPS) return;
    water.lastDraw = now;
    const f = FloodStages.cycle(Math.max(0, (now - water.t0) / 1000), waterClockOpts());
    setWaterLevel(water.lo + f * (water.hi - water.lo));
    if (force || now - water.lastLine >= 1000 / WATER_LINE_HZ) { water.lastLine = now; syncWaterScale(); }
  }

  // The loop runs only while the water is rising. Under the twin, which covers
  // this canvas, it draws nothing and its clock runs on.
  function waterFrame(now) {
    water.raf = 0;
    if (!waterShown() || !waterAnimating()) return;
    water.raf = requestAnimationFrame(waterFrame);
    if (!twinUp()) waterTick(now);
  }

  // The clock set to where the water is now, so that a rise carries on from
  // there rather than from the bottom.
  function reanchorWater() {
    const f = water.level == null || water.lo == null || water.hi === water.lo ? 0
      : Math.max(0, Math.min(1, (water.level - water.lo) / (water.hi - water.lo)));
    water.t0 = performance.now() - f * waterClockOpts().rise * 1000;
    water.lastDraw = 0;
  }

  function playWater() {
    if (water.raf || !waterShown() || !waterAnimating()) return;
    reanchorWater();
    water.raf = requestAnimationFrame(waterFrame);
  }

  function stopWater() {
    if (water.raf) cancelAnimationFrame(water.raf);
    water.raf = 0;
  }

  // Add, drop or start the water to match the switch. Called when the style
  // loads and from the switch. The layer goes in clear: a ramp needs a range,
  // and the range needs terrain drawn, which comes a few frames later.
  function syncWater() {
    if (!map || !ready) return;
    if (!state.map3dWater || drive) { dropWater(); return; }
    if (!map.getSource(WATER_DEM)) {
      map.addSource(WATER_DEM, { type: 'raster-dem', tiles: [DEM_URL], tileSize: DEM_TILE_PX,
                                 maxzoom: DEM_MAXZOOM, encoding: 'terrarium' });
    }
    if (!map.getLayer('mn-water')) {
      water.colours = waterColours();
      water.level = null;
      map.addLayer({ id: 'mn-water', type: 'color-relief', source: WATER_DEM,
                     paint: { 'color-relief-color': WATER_CLEAR } }, under('mn-water'));
    }
    addWaterChrome();
    // The clock first, so that the first rise starts from the foot.
    if (waterAnimating()) playWater();
    rangeWater();
    syncWaterScale();
  }

  function dropWater() {
    stopWater();
    clearTimeout(water.rangeTimer);
    water.rangeTimer = 0;
    if (map) {
      if (map.getLayer('mn-water')) map.removeLayer('mn-water');
      if (map.getSource(WATER_DEM)) map.removeSource(WATER_DEM);
    }
    water.lo = water.hi = water.level = null;
    water.scale = null;
    dropWaterChrome();
  }

  // ── The scale and the caveat, over the view ──
  // The twin's flood scale in its own dress (styles.css, .twin-flood-scale),
  // stood up the right of the view under ↺ and over MapLibre's zoom and
  // compass: ⏸ or ▶ and the height at its head, and a track from the lowest
  // ground in view at its foot to the highest at its head, the water filling
  // it, with round heights marked and named up its side. Press a height and
  // the water stands there; press or drag the track and it follows the
  // pointer; the arrow keys move it, Page Up and Page Down mark to mark, Home
  // and End to the foot and the head. Anything but ▶ holds it still.
  //
  // Heights are said as m AHD, with a ≈: they are the terrain tiles' ~30 m
  // SRTM, above the EGM96 geoid, which in Queensland is within about a metre
  // of AHD — near enough to read the lie of the land by, and the panel note
  // says it is not near enough for anything else.
  function waterHeight(m) { return `≈ ${Number(m).toFixed(1)} m AHD`; }

  function waterScaleHtml() {
    return `<div class="twin-flood-scale map3d-water-scale" id="map3d-water-scale" role="group" aria-label="Rising water">
        <div class="twin-scale-top">
          <div class="twin-scale-head">
            <button type="button" class="twin-scale-play" id="map3d-water-play" onclick="Map3D.toggleWaterAnim()"><span class="twin-scale-play-icon" aria-hidden="true">⏸</span><span class="sr-only">Pause the rise</span></button>
            <span class="twin-scale-now" id="map3d-water-now"></span>
          </div>
        </div>
        <div class="twin-scale-body">
          <div class="twin-scale-track" id="map3d-water-track" role="slider" tabindex="0" aria-orientation="vertical"
               aria-label="Water level" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"
               title="Drag to stand the water at a height; Page Up and Page Down go mark to mark">
            <span class="twin-scale-water" aria-hidden="true"></span>
            <span class="twin-scale-marks" id="map3d-water-marks" aria-hidden="true"></span>
            <span class="twin-scale-thumb" aria-hidden="true"></span>
          </div>
          <div class="twin-scale-labels" id="map3d-water-labels"></div>
        </div>
      </div>`;
  }

  // Along the foot, in the twin's red and its three lengths (styles.css picks
  // the longest that fits), the whole of it for a screen reader. It takes no
  // pointer, so a drag that starts on it moves the camera.
  const WATER_CAVEAT = 'Not flood modelling. The water is one level surface rising through the heights of the ground in '
    + 'view, filling every hollow below it whether a river could reach it or not, on ~30 m terrain whose heights are '
    + 'within about a metre of AHD. It is an animation to read the lie of the land by — not a flood map, a flood level '
    + 'or a forecast.';

  function waterCaveatHtml() {
    return `<div class="map3d-caveat" id="map3d-water-caveat"><p class="twin-caveat" role="note"><span class="twin-caveat-long" aria-hidden="true">⚠ Not flood modelling — an animation of the ground’s heights, not a flood map or a forecast. Indicative only.</span><span class="twin-caveat-mid" aria-hidden="true">⚠ Not flood modelling — not a flood map or a forecast.</span><span class="twin-caveat-short" aria-hidden="true">⚠ Not flood modelling</span><span class="sr-only">${esc(WATER_CAVEAT)}</span></p></div>`;
  }

  function addWaterChrome() {
    if (!host || document.getElementById('map3d-water-scale')) return;
    host.insertAdjacentHTML('beforeend', waterScaleHtml() + waterCaveatHtml());
    host.classList.add('has-water');
    const box = document.getElementById('map3d-water-scale');
    // A click on the scale is the scale's, not the 2-D map's under the canvas
    // (whose own click clears the focused repeater): the "?"'s reason.
    if (typeof L !== 'undefined' && L.DomEvent) {
      L.DomEvent.disableClickPropagation(box);
      L.DomEvent.disableScrollPropagation(box);
    }
    wireWaterTrack(document.getElementById('map3d-water-track'));
    if (hudRo) hudRo.observe(box);
    // The credits, the scale bar, the zoom and the compass stand on the caveat
    // now (styles.css), and the hint on them.
    placeHud();
    layoutWaterScale();
  }

  function dropWaterChrome() {
    for (const id of ['map3d-water-scale', 'map3d-water-caveat']) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (hudRo) hudRo.unobserve(el);
      el.remove();
    }
    if (host) { host.classList.remove('has-water'); placeHud(); }
  }

  // Px down the track for a height, and the height at a px down it.
  function waterY(m, px) { return (water.hi - m) / (water.hi - water.lo) * px; }

  // A round step for the named heights: 1, 2, 2.5 or 5 times a power of ten,
  // the first that names no more than `n` of them up the range.
  function niceStep(span, n) {
    const raw = span / Math.max(1, n), mag = Math.pow(10, Math.floor(Math.log10(raw)));
    for (const k of [1, 2, 2.5, 5]) if (k * mag >= raw) return k * mag;
    return 10 * mag;
  }

  // The marks and the names, for the range and the track's height now. Again
  // whenever either changes — a new range, a resize of the view.
  function layoutWaterScale() {
    const track = document.getElementById('map3d-water-track');
    const marks = document.getElementById('map3d-water-marks'), labels = document.getElementById('map3d-water-labels');
    const box = document.getElementById('map3d-water-scale');
    if (!track || !marks || !labels || !box) return;
    const known = water.lo != null;
    box.classList.toggle('is-waiting', !known);
    if (!known) { marks.innerHTML = labels.innerHTML = ''; syncWaterScale(); return; }
    const px = Math.max(0, track.clientHeight);
    const step = niceStep(water.hi - water.lo, Math.max(1, Math.floor(px / WATER_LABEL_PX)));
    const heights = [];
    for (let m = Math.ceil(water.lo / step) * step; m <= water.hi + 1e-9; m += step) heights.push(Math.round(m * 100) / 100);
    water.scale = { px, step, heights };
    marks.innerHTML = heights.map(m => `<span class="twin-scale-mark" style="--y:${waterY(m, px).toFixed(1)}px"></span>`).join('');
    const had = labels.contains(document.activeElement) ? document.activeElement.dataset.m : null;
    labels.innerHTML = heights.map(m => {
      const words = `Stand the water at ${waterHeight(m)}`;
      return `<button type="button" class="twin-scale-label" data-m="${m}" aria-pressed="false" style="--y:${waterY(m, px).toFixed(1)}px"
                onclick="Map3D.waterAt(${m})" title="${escAttr(words)}" aria-label="${escAttr(words)}">${esc(`${m} m`)}</button>`;
    }).join('');
    if (had != null) { const back = labels.querySelector(`[data-m="${CSS.escape(had)}"]`); if (back) back.focus(); }
    track.setAttribute('aria-valuemin', String(water.lo));
    track.setAttribute('aria-valuemax', String(water.hi));
    syncWaterScale();
  }

  // What changes as the water moves: the water in the track, the thumb, ⏸ or
  // ▶, the reading, which height it is held at — cheap enough for every frame.
  function syncWaterScale() {
    const track = document.getElementById('map3d-water-track');
    if (!track) return;
    const anim = waterAnimating();
    const play = document.getElementById('map3d-water-play');
    if (play) {
      const verb = anim ? 'Pause the rise' : 'Play the rise';
      const [icon, sr] = play.children;
      if (icon && icon.textContent !== (anim ? '⏸' : '▶')) icon.textContent = anim ? '⏸' : '▶';
      if (sr && sr.textContent !== verb) sr.textContent = verb;
      const title = water.level == null ? verb : `${verb} — the water is at ${waterHeight(water.level)}`;
      if (play.title !== title) play.title = title;
    }
    const now = document.getElementById('map3d-water-now');
    const reading = water.level == null ? 'Reading the ground…' : waterHeight(water.level);
    if (now && now.textContent !== reading) now.textContent = reading;
    if (water.level == null || water.lo == null) return;
    const f = (water.level - water.lo) / (water.hi - water.lo);
    track.style.setProperty('--level', f.toFixed(4));
    track.style.setProperty('--sw', water.colours ? water.colours.swatch : 'var(--flood-water-below)');
    const val = String(water.level);
    if (track.getAttribute('aria-valuenow') !== val) track.setAttribute('aria-valuenow', val);
    const words = `${waterHeight(water.level)}, on a scale from ${waterHeight(water.lo)} to ${waterHeight(water.hi)}`;
    if (track.getAttribute('aria-valuetext') !== words) track.setAttribute('aria-valuetext', words);
    const held = !anim && water.hold != null ? String(water.hold) : null;
    for (const el of document.querySelectorAll('#map3d-water-labels .twin-scale-label')) {
      const on = el.dataset.m === held ? 'true' : 'false';
      if (el.getAttribute('aria-pressed') !== on) el.setAttribute('aria-pressed', on);
    }
  }

  // What the check reads (Map3D._water).
  function waterNow() {
    const layer = map && map.getLayer('mn-water');
    return { on: !!state.map3dWater, layer: !!layer, type: layer ? layer.type : null,
             source: layer ? layer.source : null, lo: water.lo, hi: water.hi, level: water.level,
             rising: waterAnimating(), looping: !!water.raf, hold: water.hold,
             ramp: layer ? map.getPaintProperty('mn-water', 'color-relief-color') : null,
             scale: water.scale ? { step: water.scale.step, heights: water.scale.heights.slice() } : null };
  }

  // The water held at `m` m: the rise stopped, the scale saying where.
  function holdWater(m) {
    if (water.lo == null) return;
    water.anim = false;
    stopWater();
    water.hold = Math.round(Math.max(water.lo, Math.min(water.hi, m)) * 100) / 100;
    setWaterLevel(water.hold);
    syncWaterScale();
  }

  // The track: pressed, the water goes there; dragged, it follows; let go,
  // it stays. The keys as the twin's: an arrow a fifth of the step between
  // marks, Page Up and Page Down to the next mark, Home and End the foot and
  // the head.
  function wireWaterTrack(track) {
    if (!track) return;
    const at = y => {
      const r = track.getBoundingClientRect();
      const f = r.height ? 1 - Math.max(0, Math.min(1, (y - r.top) / r.height)) : 0;
      return water.lo + f * (water.hi - water.lo);
    };
    let scrub = null;
    track.addEventListener('pointerdown', e => {
      if (e.button !== 0 || water.lo == null) return;
      e.preventDefault();
      try { track.setPointerCapture(e.pointerId); } catch (_) {}
      track.focus({ preventScroll: true });
      scrub = e.pointerId;
      track.classList.add('is-dragging');
      holdWater(at(e.clientY));
    });
    track.addEventListener('pointermove', e => { if (scrub === e.pointerId) holdWater(at(e.clientY)); });
    const end = e => {
      if (scrub !== e.pointerId) return;
      scrub = null;
      track.classList.remove('is-dragging');
      announce(`Water held at ${waterHeight(water.level)}`);
    };
    track.addEventListener('pointerup', end);
    track.addEventListener('pointercancel', end);
    track.addEventListener('keydown', e => {
      if (water.lo == null || water.level == null) return;
      const step = water.scale ? water.scale.step : (water.hi - water.lo) / 10;
      const marks = water.scale ? water.scale.heights : [];
      const by = { ArrowUp: step / 5, ArrowRight: step / 5, ArrowDown: -step / 5, ArrowLeft: -step / 5 }[e.key];
      let to = null;
      if (by != null) to = water.level + by;
      else if (e.key === 'PageUp') to = marks.find(m => m > water.level + 0.005) ?? water.hi;
      else if (e.key === 'PageDown') to = [...marks].reverse().find(m => m < water.level - 0.005) ?? water.lo;
      else if (e.key === 'Home') to = water.lo;
      else if (e.key === 'End') to = water.hi;
      if (to == null) return;
      e.preventDefault();
      e.stopPropagation();
      holdWater(to);
    });
  }

  // Keep a click off the 2-D map underneath. The canvas is a child of the
  // Leaflet container, so every click on it bubbles into Leaflet's own
  // container listener and the 2-D map fires a `click` — which `initMap()`
  // wires to `clearMapFocusRepeater()` and map-here.js to its own pick. A
  // click this file has answered must not be answered again down there, with a
  // coordinate from the other camera.
  function stopBubbling(e) {
    const ev = e && e.originalEvent;
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
  }

  function elevOpacity() {
    const n = Number(state.mapElevOpacity);
    return isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
  }

  // ── One view, whichever map is drawing it ─────────────────────────────────
  // Everything in this app that moves "the map" moves the Leaflet one: a row of
  // the station list (focusStationOnMap), the Repeaters listening card, Zoom to
  // station, the fit a new filter makes, the place search, the site finder's
  // answer. Each is a setView, fitBounds or flyTo on state.map — and in 3-D
  // that map is under the canvas, so every one of them moved a map nobody could
  // see while the camera stayed where it was.
  //
  // So the camera follows the 2-D map, rather than every one of those callers
  // learning that there is a second map to move. It is the header's rule again:
  // this file does not decide where to go, it reads where the 2-D map went.
  //
  // Following is half of it. The other half is the 2-D map following the
  // camera, quietly, whenever the camera stops — the operator's own drag, tilt
  // and zoom, and the follow's own ease. Without that, "where the 2-D map is"
  // would be wherever 3-D was opened, and three things read it:
  //   * the callers above: focusStationOnMap goes to max(zoom, 16), and a stale
  //     zoom of 4 pulled a camera the operator had brought down to a street
  //     back out (to 10, when a row asked for 11);
  //   * a move to where the 2-D map already stands is no move at all to
  //     Leaflet — a zero pan, with no movestart — so a row whose station the
  //     camera had panned away from would go nowhere the second time;
  //   * leaving 3-D, which shows the 2-D map where it is. That is now where the
  //     camera was looking, give or take the tilt.
  //
  // A move to follow is a Leaflet `movestart` this file did not cause, then its
  // `moveend`. Not a bare `moveend`: invalidateSize() fires one with no
  // movestart every time the side panel or the window changes width, and
  // following those would throw the camera back on every slide of the panel.
  //
  // And Leaflet's own handlers are off while the canvas is over the map. The
  // canvas is a child of Leaflet's container, so a drag, a wheel or a double
  // click on the 3-D view bubbled down and dragged and zoomed the 2-D map too —
  // out of sight, and by the wrong amounts, since the two cameras do not agree
  // on what a pixel is — and a mousedown handed keyboard focus to Leaflet's
  // container, so the arrow keys panned the hidden map instead of this one.
  // With the camera following the 2-D map, a drag that moved both would also
  // be a drag that fought itself. Leaflet's zoom buttons are not a handler and
  // stay: with the follow they zoom the 3-D view, which they never did.
  const LF_HANDLERS = ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom', 'boxZoom', 'keyboard'];

  // A Leaflet map that has been taken down has no panes left. A render of the
  // Stations tab, and leaving it, both remove the old map before this file
  // lets go of it.
  function leafletLive() {
    return !!(leaflet && leaflet.getPane('mapPane'));
  }

  function holdLeaflet() {
    lfHeld = LF_HANDLERS.filter(k => leaflet[k] && leaflet[k].enabled());
    for (const k of lfHeld) leaflet[k].disable();
    leaflet.on('movestart', onLeafletStart);
    leaflet.on('moveend', onLeafletEnd);
    lfZoom = leaflet.getZoom();
    lfMoving = false;
  }

  // Given back as they were — but not to a map that has been taken down, where
  // switching a handler on is listeners on a detached node, or a throw.
  function releaseLeaflet() {
    if (!leaflet) return;
    leaflet.off('movestart', onLeafletStart);
    leaflet.off('moveend', onLeafletEnd);
    if (leafletLive()) {
      for (const k of lfHeld) { try { leaflet[k].enable(); } catch (_) {} }
    }
    lfHeld = [];
    lfMoving = false;
  }

  function onLeafletStart() {
    if (!lfQuiet) lfMoving = true;
  }

  function onLeafletEnd() {
    if (lfQuiet || !lfMoving) return;
    lfMoving = false;
    follow();
  }

  // The camera to where the 2-D map has gone, keeping the tilt and the heading,
  // which are the operator's. The zoom is the 2-D map's less one (build() says
  // why) — but only when the 2-D zoom actually changed. A move that kept it (a
  // row at max(zoom, 16) from a camera already closer than that) keeps the
  // camera's own zoom, rather than rounding it to Leaflet's whole steps. Eased
  // when the place is in view and jumped to when it is not, which is Leaflet's
  // own rule for a pan; jumped to as well when the zoom changes by more than
  // Leaflet animates (zoomAnimationThreshold, 4), which is its rule for a zoom;
  // and never animated for someone who has asked for less motion.
  //
  // The ease freezes the terrain height under the camera for its length and
  // settles it at the end — `freezeElevation`, which is what MapLibre's own
  // gestures ask for. Without it MapLibre 5 sets the freeze when the ease
  // starts and never lifts it: the camera keeps the ground height of wherever
  // the ease was aimed, and after the next jump project() and unproject()
  // answer for ground that is not under them any more (a pin drawn at one
  // place is reported seven pixels from it) until somebody drags the map.
  //
  // The frozen height is the start's, though, and the end settles the ground
  // under the camera without moving the camera: the place aimed at lands off
  // the middle by however far the two heights are apart, in pixels of the
  // zoom it lands at. From the whole country down to a row's zoom 16 that was
  // a station 26 px off the middle (it was half a pixel at 11). A jump puts
  // the centre on the ground where it is, so a zoom Leaflet would not animate
  // is not animated here either.
  function follow() {
    if (!map || !leafletLive() || drive) return;
    const c = leaflet.getCenter(), z = leaflet.getZoom();
    const zoom = z === lfZoom ? map.getZoom() : Math.max(0, z - 1);
    lfZoom = z;
    const to = { center: [c.lng, c.lat], zoom };
    const still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    lfQuiet = true;
    try {
      const far = Math.abs(zoom - map.getZoom()) > (leaflet.options.zoomAnimationThreshold ?? 4);
      if (still || far || !map.getBounds().contains(to.center)) map.jumpTo(to);
      else map.easeTo({ ...to, duration: 500, freezeElevation: true });
    } finally { lfQuiet = false; }
  }

  // …and the 2-D map to where the camera has stopped. Not while a move of the
  // 2-D map's own is still on its way here — setting its view now would stop
  // that move part-way, and it would never be followed — unless this stop is
  // the operator's own gesture, which wins. And nothing at all when it is
  // already there, so a camera that stops where the follow put it does not set
  // every `moveend` listener on the 2-D map (labels, rivers, contours…)
  // running again for no move.
  function onCameraEnd(e) {
    // A drive moves the camera every frame; the 2-D map is put where it ended.
    if (lfQuiet || !map || !leafletLive() || drive) return;
    if (lfMoving && !(e && e.originalEvent)) return;
    lfMoving = false;
    const c = map.getCenter(), z = map.getZoom() + 1;
    const p = leaflet.latLngToContainerPoint([c.lat, c.lng]), sz = leaflet.getSize();
    if (Math.abs(p.x - sz.x / 2) < 1 && Math.abs(p.y - sz.y / 2) < 1
        && Math.abs(leaflet.getZoom() - z) < 0.5) {
      lfZoom = leaflet.getZoom();
      return;
    }
    lfQuiet = true;
    try { leaflet.setView([c.lat, c.lng], z, { animate: false }); }
    finally { lfQuiet = false; }
    lfZoom = leaflet.getZoom();
  }

  function build() {
    const c = leaflet.getCenter(), z = leaflet.getZoom();
    map = new ml.Map({
      container: host,
      style: styleSpec(),
      center: [c.lng, c.lat],
      // Leaflet and MapLibre share the Web Mercator zoom scale, but Leaflet's
      // 256 px tiles and MapLibre's reading of the same number differ by one
      // step — the same ground at Leaflet z12 is MapLibre z11.
      zoom: Math.max(0, z - 1),
      pitch: PITCH_HOME,
      bearing: 0,
      maxPitch: 85,
      // Pan, tilt, rotate and zoom are the whole point of this mode, so every
      // one of them is on, including the keyboard's — which is the only way a
      // keyboard user tilts anything.
      dragRotate: true, pitchWithRotate: true, touchPitch: true, keyboard: true,
      attributionControl: { compact: true },
      // A map nobody is looking at must not keep a GPU busy. MapLibre only
      // repaints on demand anyway; this stops the one case where it would not.
      refreshExpiredTiles: false,
      // Presenting (#279): one pixel per screen pixel — a quarter of the work
      // on a high-density screen, and nothing a shared screen loses.
      ...(typeof state !== 'undefined' && state.presenting ? { pixelRatio: 1 } : {}),
      // ~50 tiles of base plus the DEM behind them. The default is unbounded in
      // practice, and this map is opened over a network that spans a state.
      maxTileCacheSize: 120,
    });
    map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new ml.ScaleControl({ unit: 'metric' }), 'bottom-left');
    // The credits, in the line under the map rather than over it (creditBelow).
    creditBelow();
    // The canvas is what takes focus and the keys, and MapLibre names it
    // "Map". Its name says how it is driven, as the twin's canvas does.
    map.getCanvas().setAttribute('aria-label', `Three-dimensional map. ${viewKeyWords()}`);

    // The two camera buttons in the ⛰️ cluster are a readout as well as a
    // control — the needle points where north has gone and the quad shows how
    // far the camera has dropped — so they follow the drag rather than waiting
    // for it to end. Both events fire per frame while a right-drag is running
    // and each costs two `innerHTML` writes on a 15 px SVG; `moveend` was the
    // alternative and it is the wrong one, because the whole value of a needle
    // is that it moves *with* the map you are turning.
    // Not while a drive turns the camera every frame: the two are behind its
    // screen, and are drawn again when it ends (releaseDrive).
    map.on('rotate', () => { if (!drive) syncCamera(); });
    map.on('pitch', () => { if (!drive) syncCamera(); });

    // The station card's leader (map-leader.js) is drawn over this canvas while
    // it is up, to where MapLibre puts the pin (pinAt) — so it is redrawn in
    // every frame MapLibre draws, which is every way the pin can move on
    // screen: a drag, a tilt, an ease, and a terrain tile landing under it and
    // lifting it. Not `move`: that is the camera only, and fires before the
    // frame it changes, where `render` is that frame.
    map.on('render', syncLeader);

    // An information location's dashed outline, drawn the first time a pin of
    // its size asks for it — a new size comes with a selection's grow or a
    // health ring's weight, and is drawn then rather than guessed at here.
    map.on('styleimagemissing', e => {
      if (e && typeof e.id === 'string' && e.id.startsWith(SLS_DASH)) addSlsDashImage(e.id);
    });

    map.on('style.load', () => {
      ready = true;
      map.setTerrain({ source: 'mn-dem', exaggeration: state.map3dExag || 1 });
      // The sheets go over everything draped on the ground and under every
      // pin, ring and badge stood on it: a hop's sheet starts at the pin it
      // comes from, and drawn over it, the pin was behind a coloured film.
      map.addLayer(sheetLayer, 'mn-sites-targets');
      // 〰️ Echoes' spreading shell and its rays, when it is showing: a layer
      // of its own that map-multipath.js adds and draws (its on3d()).
      if (typeof MapMultipath !== 'undefined') MapMultipath.on3d(map, ml);
      syncBaseRefs();
      syncElevation();
      syncCadastre();
      // …and More map layers' lines and dots (map-feeds.js, #296).
      syncFeedShapes();
      // A polar plot drawn before 3-D was opened is draped now (#188).
      syncPolar();
      // …and Views' repeater areas, when Which paths is Areas.
      syncAreas(true);
      // …and the trees and buildings, close in (#278).
      syncGround();
      // …and Flow's moving dashes, when Views draws Flow.
      syncFlow3d();
      // The finder may have drawn before 3-D was opened, and its pins are DOM
      // markers that the style cannot declare — so they are added here, and
      // the slider's factor is read once the layers it applies to exist.
      syncSites();
      // The field photos likewise — the 2-D pins are usually there already —
      // with the cone's image first, since the symbols need it to lay out.
      addConeImage();
      syncPhotos();
      // And a pin being moved, armed before 3-D was opened.
      syncMovePin();
      // And the pins Find a place has dropped.
      syncPlaces();
      // And whatever Draw & measure has on the map, with its tool if armed.
      syncDraw();
      // And the stations' site features, with SiteFeatures asked to look
      // again at the floor it keeps for this view.
      syncSiteFeat();
      if (typeof SiteFeatures !== 'undefined' && SiteFeatures.refresh) SiteFeatures.refresh();
      // And the route to a station, and a drive that already has the camera.
      syncRoute();
      holdForDrive();
      // And the rising water, unless it has been turned off.
      syncWater();
      applyDim();
      queueSheets();
      setNote();
      syncCamera();
    });
    // The water's range is the ground in view: read again when the camera
    // stops, and as the terrain's tiles land under it.
    map.on('moveend', () => queueWaterRange());
    map.on('sourcedata', e => { if (e && e.sourceId === 'mn-dem' && e.tile) queueWaterRange(); });

    // A DEM tile that will not come is flat ground on screen, and flat ground
    // reads as a clear path. It is counted and said out loud (see noteHtml).
    map.on('error', e => {
      const src = e && e.sourceId;
      if (src === 'mn-dem') { demFails++; setNote(); }
      // A cadastre tile that will not come is a stretch of ground with no
      // boundaries on it, which reads as one big lot. Counted and said.
      if (src in cadKeys) { cadFails[src] = (cadFails[src] || 0) + 1; setNote(); }
    });
    map.on('moveend', () => { if (state.map3dSheets && !drive) queueSheets(); });
    // The 2-D map under the canvas goes where the camera stopped (see "One
    // view" above).
    map.on('moveend', onCameraEnd);
    // A tilt or a turn moves no 2-D view, so the address is told itself.
    map.on('moveend', routeSyncSoon);
    map.on('moveend', queueAreas);
    map.on('moveend', queueGround);
    // ── Clicking a pin (#193) ──────────────────────────────────────────────
    // A pin in 3-D does what a pin in 2-D does, less the one thing this mode
    // has no way to draw. onStationClick() in app.js opens a Leaflet callout
    // on the marker and then paints the card; there are no Leaflet layers on
    // screen here, so the callout half has nowhere to go and the rest is
    // mirrored in the order 2-D runs it:
    //
    //   1. an armed link-budget picker owns the click. mapPickStation() guards
    //      itself on `picking` and returns whether it took the click, so this
    //      is the same fast path 2-D takes without re-reading the flag.
    //   2. a repeater toggles the focus dim, which is a *2-D* overlay — and
    //      that is the point rather than a problem: it restyles the lines and
    //      pins this view is mirroring, so refreshMapLayers() → Map3D.sync()
    //      lands the dim on the terrain a frame later.
    //   3. and the card, which is what was asked for.
    //
    // The station is looked up off `state.mapMarkers` rather than out of
    // `state.data`, for this file's standing reason: that array is what the
    // mirror is built from, so a pin that can be clicked here is by
    // construction a pin the 2-D map drew, with the 2-D map's own idea of what
    // station it is.
    //
    // **One handler, because the precedence matters.** In 2-D these are two
    // separate listeners that never both run, and Leaflet is what keeps them
    // apart: its canvas renderer calls `fakeStop` when a click lands on a
    // layer, which stops the map firing a click of its own, so a pin click is
    // never also a What is here pick. MapLibre has no equivalent — a
    // layer-scoped listener and a plain one both fire, in registration order —
    // so the order is written out here instead of relied upon.
    map.on('click', e => {
      // A drive has the camera: a tap is not a pin's card over the road.
      if (drive) { stopBubbling(e); return; }
      // Draw & measure, armed: the click is a vertex wherever it lands — on a
      // pin, on a path or on bare ground — ahead of everything below, because
      // in 2-D arming a tool takes every pin and line out of the pointer's way
      // (`.mn-drawing`) so that the click beside a site reaches the map. With
      // the terrain's coordinate, never the 2-D map's, and this camera's view
      // of the ground for the snap (drawView). The move-pin mode and What is
      // here each disarm the tools on the way in, so neither is passed over.
      if (drawArmed()) {
        MapDraw.click3d(e.lngLat.lat, e.lngLat.lng, drawView(e.point));
        stopBubbling(e);
        return;
      }
      // With the site finder's "everything else" slider at nought the network
      // is drawn at zero opacity, and MapLibre still hit-tests a feature it
      // draws invisibly — so the pins and paths are left out of the question
      // altogether, as the 2-D panes are (map-sites.js applyDim), and a click
      // on empty-looking ground is a click on empty ground.
      // A pin is the one under the pointer, or the nearest within PIN_HIT_PX
      // of it (stationAt) — a pin up a tilted view is too small a target to
      // be asked to land on exactly.
      const hid = dimK === 0;
      const id  = stationAt(e.point);
      if (id != null) { clickedStation(id, e); return; }
      // The move-pin mode, armed: anything but a pin is ground the pin is
      // being put on, with the terrain's own coordinate for it — ahead of
      // the paths (a line crossing the spot is not what was meant) and of
      // What is here, which arming the mode disarmed. A pin stays a pin,
      // as in 2-D, where pins keep their clicks to themselves.
      if (typeof MapMovePin !== 'undefined' && MapMovePin.armed() && MapMovePin.onMap()) {
        MapMovePin.pick(e.lngLat.lat, e.lngLat.lng);
        stopBubbling(e);
        return;
      }
      // Then a path (#196). Pins are asked first and the order is not
      // arbitrary: a pin sits on the end of every line it belongs to, so
      // asking the lines first would make the station at a link's end the one
      // station on the map nobody could open.
      //
      // The box rather than the point is LINK_HIT_PX's reason for existing.
      // queryRenderedFeatures takes either, and a two-pixel line tilted away
      // from the camera is not a target — this is the tolerance Leaflet
      // gives the same polylines in 2-D, restated because MapLibre has none.
      const pad  = LINK_HIT_PX;
      const near = [[e.point.x - pad, e.point.y - pad],
                    [e.point.x + pad, e.point.y + pad]];
      // A drawn line or outline is a target as thin as a path, and is asked
      // first: a line drawn along a link — the link budget's "Profile this
      // path" draws exactly that — would otherwise be the one shape on the
      // map that could not be picked off it.
      const drawn = id => {
        if (typeof MapDraw === 'undefined') return false;
        stopBubbling(e);
        MapDraw.select(id);
        return true;
      };
      const stroke = map.queryRenderedFeatures(near, { layers: ['mn-draw-line'] })[0];
      if (stroke && stroke.properties && drawn(stroke.properties.id)) return;
      // Then a site feature, over the paths as it is drawn over them: an
      // access track ends at the pin a link starts from.
      const feat = siteFeatAt(e.point);
      if (feat) { clickedSiteFeat(feat, e); return; }
      const line = hid ? null : linkAt(e.point);
      if (line) { clickedLink(line, e); return; }
      // Then the inside of a drawn circle or box, which in 2-D is the shape's
      // too and selects it — after the paths, since a link crossing a circle
      // is the more particular thing under the pointer.
      const area = map.queryRenderedFeatures(e.point, { layers: ['mn-draw-fill'] })[0];
      if (area && area.properties && drawn(area.properties.id)) return;
      // Empty ground, with the pick armed: this is the bridge (#194). The 2-D
      // map's own click carries `latlng` for that pixel on the *Leaflet* map,
      // and in this mode that is a different camera — its own centre, zoom,
      // pitch and bearing — so the answer it gives is confidently about the
      // wrong ground, ~150 m out with the camera barely moved and unbounded
      // after a pan. The renderer knows where the pointer actually is on the
      // terrain; that is what MapHere gets, and the Leaflet click is stopped so
      // it cannot also arrive with the other number.
      if (typeof MapHere !== 'undefined' && MapHere.armed()
          && MapHere.pick(e.lngLat.lat, e.lngLat.lng)) {
        stopBubbling(e);
        return;
      }
      // Find a place's Tap the map to drop pins, by the same bridge and for
      // the same reason: the pin goes on the ground under the pointer.
      if (typeof Places !== 'undefined' && Places.dropping && Places.dropping()
          && Places.dropAt(e.lngLat.lat, e.lngLat.lng)) {
        stopBubbling(e);
        return;
      }
      // Empty ground with nothing armed is left to bubble into the Leaflet
      // container below, where the 2-D map's own click handler clears the
      // focused repeater and the ACMA highlight. Neither of those reads a
      // coordinate, so the wrong projection cannot hurt them — and they are
      // the one thing in the 2-D click that is still worth having here.
    });

    // The pointer's moves, for Draw & measure: the ghost and the snap's ring
    // follow it while a tool is armed, and with none armed, running it along
    // the profiled line moves the profile's cursor — each judged on this
    // camera (drawView), as the click is. Leaflet's own mousemove arrives from
    // under the canvas too, and MapDraw ignores it while this view is up.
    map.on('mousemove', e => {
      if (typeof MapDraw === 'undefined' || !MapDraw.move3d) return;
      MapDraw.move3d(e.lngLat.lat, e.lngLat.lng, drawView(e.point));
    });
    // A double click finishes a line, as in 2-D. Its two clicks have already
    // gone in as vertices, as they do there.
    map.on('dblclick', e => {
      if (!drawArmed() || state.draw.tool !== 'line') return;
      stopBubbling(e);
      if (e.preventDefault) e.preventDefault();
      MapDraw.finishLine();
    });

    // A pin. The same things onStationClick() in app.js does, less the Leaflet
    // callout, which has nowhere to open in this mode:
    //
    //   1. an armed link-budget picker owns the click. mapPickStation() guards
    //      itself on `picking` and returns whether it took the click, which is
    //      the same fast path 2-D takes.
    //   2. a repeater toggles the focus dim. That is a *2-D* overlay, and that
    //      is the point rather than a problem: it restyles the lines and pins
    //      this view is mirroring, so refreshMapLayers() → Map3D.sync() lands
    //      the dim on the terrain a frame later.
    //   3. and the card.
    //
    // The station is looked up off `state.mapMarkers` rather than out of
    // `state.data`, for this file's standing reason: that array is what the
    // mirror is built from, so a pin that can be clicked here is by
    // construction a pin the 2-D map drew, with the 2-D map's own idea of what
    // station it is.
    function clickedStation(id, e) {
      stopBubbling(e);
      if (typeof LinkBudget !== 'undefined' && LinkBudget.mapPickStation(id)) return;
      const marker = (state.mapMarkers || []).find(m => m.mnStationId === id);
      const st = marker && marker.mnStation;
      if (st && st.roles && st.roles.includes('repeater')
          && typeof setMapFocusRepeater === 'function') {
        setMapFocusRepeater(state.mapFocusRepeaterId === st.id ? null : st.id);
      }
      if (typeof showStationCard === 'function') showStationCard(id);
      // A card opened over the pin it is about slides the camera off it, so
      // the leader has somewhere to go — the 2-D click's last step.
      if (typeof MapLeader !== 'undefined') MapLeader.reveal();
    }
    // A path. The same two branches MapBackbone.onLineClick takes in 2-D, but
    // read off the properties linkFeatures() copied across rather than off
    // `e.target`: there is no Leaflet layer here to be the target, and that
    // handler's `L.DomEvent.stopPropagation` would have no Leaflet event to
    // stop. The branch itself is the 2-D one unchanged — a path with a
    // repeater at both ends is a backbone path, anything else is a field link
    // — because it is the same `open()` on the other side and it has to
    // be told the same thing.
    //
    // The draw-tool guard comes across with it, for the reason it exists in
    // 2-D: while a tool is armed a click on a line belongs to the drawing, and
    // opening a card here would answer a question nobody asked while the map
    // was still waiting for a vertex.
    // A site feature: 2-D's own popup, where the click landed on the
    // terrain. One at a time, as Leaflet's are.
    function clickedSiteFeat(p, e) {
      stopBubbling(e);
      const html = typeof SiteFeatures !== 'undefined' && SiteFeatures.popupHtml
        ? SiteFeatures.popupHtml(p.station, p.id) : '';
      if (!html) return;
      if (sfPopup) sfPopup.remove();
      const pop = new ml.Popup({ className: 'mn-sf-popup', maxWidth: '300px' })
        .setLngLat(e.lngLat).setHTML(html).addTo(map);
      pop.mnId = p.id;
      pop.on('close', () => { if (sfPopup === pop) sfPopup = null; });
      sfPopup = pop;
    }
    function clickedLink(p, e) {
      if (state.draw && state.draw.tool) return;
      stopBubbling(e);
      if (typeof MapBackbone === 'undefined') return;
      if (p.rid2 != null) MapBackbone.open('backbone', p.rid, p.rid2);
      else if (p.sid != null && p.rid != null) MapBackbone.open('field', p.sid, p.rid);
    }
    // Hovering: the pointer and the label say what a click here would open —
    // a pin, a path, or a drawn shape — judged by the click's own tolerances
    // and precedence (hoverNow), not by MapLibre's layer-scoped enter and
    // leave, which hit-test the bare drawn pixels and so said "not clickable"
    // over a spot a click would take. Not while a button is down: that is a
    // drag of the camera, and the label goes until it stops.
    map.on('mousemove', e => {
      // The ground's height under the pointer, when its switch is on
      // (map-height.js) — read here, where e.lngLat is the ground the
      // pointer is on rather than the flat map's idea of it.
      if (typeof MapHeight !== 'undefined' && MapHeight.enabled()) {
        MapHeight.move3d(e.lngLat.lat, e.lngLat.lng, e.originalEvent, map.getZoom(), leaflet && leaflet.getContainer());
      }
      if (e.originalEvent && e.originalEvent.buttons) { hideTip(); return; }
      hoverAt(e.point);
    });
    map.on('mouseout', () => { tipAt = null; hideTip(); if (typeof MapHeight !== 'undefined') MapHeight.hide(); });
    map.on('movestart', hideTip);
    // The credits kept folded while driving (foldCredit), and the ⓘ heard.
    map.on('sourcedata', foldCredit);
    map.on('styledata', foldCredit);
    host.addEventListener('click', e => {
      const b = drive && e.target && e.target.closest && e.target.closest('.maplibregl-ctrl-attrib-button');
      const c = b && b.closest('.maplibregl-ctrl-attrib');
      if (c) drive.creditOpen = c.classList.contains('maplibregl-compact-show');
    });
    // A drag, a pinch, a wheel or a key on the canvas while a drive has the
    // camera: the driver looking round ("Driving"). This file's own moves
    // carry no originalEvent.
    map.on('movestart', e => { if (drive && drive.gesture && e && e.originalEvent) drive.gesture(); });
  }

  function syncLeader() {
    if (typeof MapLeader !== 'undefined') MapLeader.sync();
  }

  // ── The station card's leader, over the canvas ──────────────────────────
  // How large MapLibre draws a pin at this spot, as a multiple of its 2-D
  // size — or null for a spot behind the camera, where project() answers with
  // a point mirrored through it rather than with nothing.
  //
  // A circle layer scales with distance from the camera (`circle-pitch-scale`
  // is left at its default, 'map'): the shader multiplies the radius by
  // cameraToCenterDistance / w, w being the spot's depth in front of the
  // camera. At 62° a pin at the foot of the view is drawn about 1.6 times its
  // 2-D size and one out towards the horizon a fraction of it, so a ring at the
  // 2-D radius would cut through the one and hang loose round the other.
  //
  // MapLibre has no public read of w, and since 6.0 no `map.transform` to read
  // it from either (this used to take the transform's pixel matrix one row
  // down). So it is worked out from what the map does say. w is the spot's
  // depth along the camera's line of sight, and the camera stands d pixels
  // back from the centre of the view along that line — d being what makes a
  // pixel at the centre a pixel on the ground, (height / 2) / tan(fov / 2) —
  // so w = d + (spot − centre) · ahead, every term in world pixels at this
  // zoom: across by the Mercator distance times the world's size (512-pixel
  // tiles), up by metres times the same scale at the centre's latitude, which
  // is how MapLibre stands its terrain. `ahead` is the line of sight, tipped
  // `pitch` off straight down towards the bearing. Roll turns the picture
  // about that line and leaves depths alone. A spot behind the camera has
  // w ≤ 0, and is null, as project() mirrors it.
  function pinScale(lngLat) {
    const ll = ml.LngLat.convert(lngLat), c = map.getCenter();
    const h = map.getContainer().clientHeight;
    const fov = map.getVerticalFieldOfView() * Math.PI / 180;
    if (!h || !(fov > 0)) return 1;
    const d = (h / 2) / Math.tan(fov / 2);
    const world = 512 * Math.pow(2, map.getZoom());
    const perM = world / (2 * Math.PI * 6371008.8 * Math.cos(c.lat * Math.PI / 180));
    const mp = ml.MercatorCoordinate.fromLngLat(ll), mc = ml.MercatorCoordinate.fromLngLat(c);
    const zp = map.getTerrain() ? (map.queryTerrainElevation(ll) || 0) : 0;
    const zc = map.getTerrain() ? map.getCenterElevation() : 0;
    const pitch = map.getPitch() * Math.PI / 180, brg = map.getBearing() * Math.PI / 180;
    // x east, y south (Mercator's y runs down the map), z up.
    const ahead = [Math.sin(brg) * Math.sin(pitch), -Math.cos(brg) * Math.sin(pitch), -Math.cos(pitch)];
    const w = d + ahead[0] * (mp.x - mc.x) * world + ahead[1] * (mp.y - mc.y) * world
                + ahead[2] * (zp - zc) * perM;
    return w > 0 ? d / w : null;
  }

  function makeHost() {
    const el = leaflet && leaflet.getContainer();
    if (!el) return null;
    let h = el.querySelector('#map3d');
    if (!h) {
      h = document.createElement('div');
      h.id = 'map3d';
      // Above every Leaflet pane (the popup pane, the highest, is 700) and below
      // the control *corners* — `.leaflet-top` / `.leaflet-bottom`, which are
      // positioned at 1000 and so stack their contents as a unit, whatever
      // `.leaflet-control`'s own 800 suggests. styles.css holds the window and
      // the reasoning; the value is there, not here.
      //
      // The effect is what matters: the 3-D view covers the 2-D map completely
      // while the on-map panels, the base-map picker and the corner buttons
      // stay where they are and keep working. That is what lets one set of
      // controls drive both modes instead of two sets drifting apart. (Above
      // a phone's width the Stations map's controls are in the side panel's
      // strip, off the map altogether, where no canvas can reach them; the
      // window still matters for the phone, and for the zoom and the cards.)
      el.appendChild(h);
    }
    return h;
  }

  // ── How to move it: the hint at the foot of the view ────────────────────
  // Somebody new to this mode was watched failing to find the tilt: a drag
  // pans, as it does on the flat map, and nothing on screen said that the
  // other half of the camera is on the right button. So the view says how it
  // is moved, in the words the digital twin's hint uses (viewMoveWords,
  // core.js — the two views move the same way, and say so the same way), at
  // the foot of the canvas where the twin's is, with the same "?".
  //
  // It is up in full when the mode opens and folds to its "?" after HUD_MS,
  // on every device — unlike the twin's, which folds only on a phone. The twin
  // is a few minutes at one site on a stage that keeps a strip for it; this is
  // the network map, looked at for an hour, whose foot is the scale and the
  // zoom. The "?" brings it back for as long again, and pressed while it is up
  // puts it away. Not a toast: a toast here is the outcome of something done,
  // at the foot of the window rather than of the view, and gone for good.
  //
  // It takes no pointer, so a drag that starts on it still moves the camera;
  // the "?" does, and its clicks are kept off the 2-D map under it, whose own
  // click would clear the focused repeater.
  const HUD_MS = 12000;
  let hudMs = HUD_MS;    // the check's seam: sooner (Map3D._hud)
  let hudTimer = 0;
  let hudRo = null;      // keeps the hint above the foot's furniture (placeHud)

  function coarse() {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  }

  function hudWords() {
    return `${viewMoveWords(coarse())} The compass and tilt buttons under ⛰️ put north up and the camera overhead again.`;
  }

  function addHud() {
    if (!host) return;
    const hud = document.createElement('p');
    hud.className = 'map3d-hud';
    hud.id = 'map3d-hud';
    hud.textContent = hudWords();
    const q = document.createElement('button');
    q.type = 'button';
    q.className = 'map3d-hud-q';
    q.id = 'map3d-hud-q';
    q.textContent = '?';
    q.setAttribute('aria-controls', 'map3d-hud');
    q.addEventListener('click', toggleHud);
    if (typeof L !== 'undefined' && L.DomEvent) L.DomEvent.disableClickPropagation(q);
    host.appendChild(hud);
    host.appendChild(q);
    // Stood on whatever is at the foot of the view. MapLibre's credits open
    // across most of it when the map is built — four lines on a phone — and
    // close to an ⓘ on the first drag; the hint sits above them either way,
    // and drops when they close.
    if (typeof ResizeObserver === 'function') {
      // …and the rising water's scale stands on the zoom and compass, and is
      // laid out for its height.
      hudRo = new ResizeObserver(() => { placeHud(); layoutWaterScale(); });
      for (const el of host.querySelectorAll('.maplibregl-ctrl-attrib, .maplibregl-ctrl-scale, .maplibregl-ctrl-bottom-right')) hudRo.observe(el);
      hudRo.observe(host);
      const box = document.getElementById('map3d-water-scale');
      if (box) hudRo.observe(box);
      const offer = document.getElementById('map-twin-offer');
      if (offer) hudRo.observe(offer);
      // …and the zoom, compass and credits stand on the minimap, which is
      // re-measured when it is put away, brought back or resized.
      const mini = miniBox();
      if (mini) hudRo.observe(mini);
    }
    placeHud();
    // Its few seconds start once there is a map to read it over: a slow
    // phone can take that long to draw the first frame of terrain.
    hudShow({ wait: true });
    if (map) map.once('load', () => { if (hudTimer === -1) hudShow(); });
  }

  // The Stations map's minimap (map-mini.js), which the stylesheet lifts over
  // this canvas: its element, or null.
  function miniBox() {
    return typeof MapMini !== 'undefined' && MapMini.element ? MapMini.element() : null;
  }

  // How far up the foot's furniture reaches, as `--map3d-foot` on the host,
  // which the stylesheet stands the hint and its "?" on.
  //
  // First, the minimap in the bottom-right corner, over this canvas: how far
  // up it reaches (`--map3d-mini`) and in from the right (`--map3d-mini-w`),
  // with `has-mini` while it is there. The stylesheet stands MapLibre's
  // bottom-right corner — the zoom, the compass and the credits' ⓘ — on it,
  // where they would otherwise be under it, and keeps the hint clear of its
  // side (`hud-beside-mini`) while the hint is beside it rather than above it.
  // Set before anything is measured, since the corner moves with it.
  function placeHud() {
    if (!host) return;
    const hb = host.getBoundingClientRect();
    const mini = miniBox();
    const mb = mini ? mini.getBoundingClientRect() : null;
    const hasMini = !!(mb && mb.width && mb.height && mb.left < hb.right && mb.top < hb.bottom);
    const reach = hasMini ? Math.max(0, Math.round(hb.bottom - mb.top)) : 0;
    host.classList.toggle('has-mini', hasMini);
    host.classList.toggle('hud-beside-mini', hasMini);
    host.style.setProperty('--map3d-mini', `${reach}px`);
    host.style.setProperty('--map3d-mini-w', `${hasMini ? Math.max(0, Math.round(hb.right - mb.left)) : 0}px`);
    let top = hb.bottom;
    const scale = host.querySelector('.maplibregl-ctrl-scale');
    const sr = scale ? scale.getBoundingClientRect() : null;
    if (sr && sr.height) top = sr.top;
    // The credits, lifted onto the minimap with the corner, are the foot's
    // only while they still come down into the hint's way — as they do over
    // a minimap put away, which is one button high. The hint's height, and
    // its gap (--sp-2, 8 px) under it and over it.
    const credits = host.querySelector('.maplibregl-ctrl-attrib');
    const cr = credits ? credits.getBoundingClientRect() : null;
    const hud = document.getElementById('map3d-hud');
    const clear = hb.bottom - top + (hud ? hud.offsetHeight : 0) + 16;
    if (cr && cr.height && (!hasMini || hb.bottom - cr.bottom < clear)) top = Math.min(top, cr.top);
    const foot = Math.max(0, Math.round(hb.bottom - top));
    host.style.setProperty('--map3d-foot', `${foot}px`);
    // Stood on the credits above the minimap, the hint has the width back.
    if (hasMini && foot >= reach) host.classList.remove('hud-beside-mini');
    // …and on the right, how far up the zoom and compass reach, which the
    // rising water's scale stands on.
    const br = host.querySelector('.maplibregl-ctrl-bottom-right');
    const rb = br ? br.getBoundingClientRect() : null;
    host.style.setProperty('--map3d-foot-r', `${rb && rb.height ? Math.max(0, Math.round(hb.bottom - rb.top)) : 0}px`);
    // …and at the top, how far down the digital twin's offer reaches while it
    // is up (map-twin.js): a card across the top of the map at close zoom,
    // over this canvas, which the scale's head would otherwise be under.
    const offer = document.getElementById('map-twin-offer');
    const ob = offer && !offer.hidden ? offer.getBoundingClientRect() : null;
    host.style.setProperty('--map3d-top', `${ob && ob.height ? Math.max(0, Math.round(ob.bottom - hb.top)) : 0}px`);
  }

  // `wait`: up, with no clock yet (hudTimer -1) until the map has drawn.
  function hudShow({ wait = false } = {}) {
    clearTimeout(hudTimer);
    const hud = document.getElementById('map3d-hud'), q = document.getElementById('map3d-hud-q');
    if (hud) hud.classList.remove('is-folded');
    if (q) { q.setAttribute('aria-expanded', 'true'); q.title = 'Hide how to move the view'; q.setAttribute('aria-label', q.title); }
    hudTimer = wait ? -1 : setTimeout(hudFold, hudMs);
  }

  function hudFold() {
    clearTimeout(hudTimer);
    hudTimer = 0;
    const hud = document.getElementById('map3d-hud'), q = document.getElementById('map3d-hud-q');
    if (hud) hud.classList.add('is-folded');
    if (q) { q.setAttribute('aria-expanded', 'false'); q.title = 'How to move the view'; q.setAttribute('aria-label', q.title); }
  }

  // The "?": the hint for another HUD_MS, or — pressed while it is up — away now.
  function toggleHud() {
    const hud = document.getElementById('map3d-hud');
    if (hud && !hud.classList.contains('is-folded')) hudFold();
    else hudShow();
  }

  // The note only. Called on every sheet that lands and every DEM tile that
  // does not, so it must not rebuild the panel under a pointer that is using it.
  function setNote() {
    const el = document.getElementById('map-3d-note');
    if (el) el.innerHTML = noteHtml();
  }

  // The whole panel, and the corner button with it. Called when the *mode*
  // changes, which is the only time the panel's controls change shape.
  function repaintPanel() {
    const body = document.getElementById('map-3d-panel-body');
    if (body && body.parentNode) body.outerHTML = Map3D.panelHtml();
    for (const btn of document.querySelectorAll('.mn-map-3d')) {
      btn.setAttribute('aria-pressed', state.map3d ? 'true' : 'false');
      // Lit while 3-D is on — in the map's corner. In the side panel's rail
      // the button is gold while its pane is the one open and ringed while
      // 3-D is on behind another, which is the rail's to say (app.js,
      // syncDockLive, called below).
      if (typeof syncDockLive !== 'function') btn.classList.toggle('is-on', !!state.map3d);
    }
    if (typeof syncDockLive === 'function') syncDockLive();
    syncCamera();
  }

  // ── The camera buttons (#192) ──────────────────────────────────────────────
  // 🧭 and the tilt quad, in the ⛰️ cluster — in the side panel's strip, a
  // phone's rail included (MapChrome decides where; nothing here needs to know,
  // because they are found by class wherever they stand). They exist
  // because the two things a right-drag does are the two things it is hardest
  // to undo: a map turned 37° is a map you have to turn 37° back by hand, and
  // a camera dropped to the horizon cannot be raised by any gesture a mouse
  // wheel offers. `levelCamera()` has always done both at once from inside the
  // panel; these are its halves, one press each, without opening anything.
  //
  // They are drawn from the camera rather than labelled once, and that is half
  // of what they are for. A needle at 0° tells you the map is north-up; a
  // needle at 37° is how you *find out* it is not — which is a question
  // somebody four drags into a hillside does not know to ask.
  //
  // Hidden while the map is flat: Leaflet has no camera at all, so in 2-D
  // north is always up and the tilt is always nil, and a control that cannot do
  // anything should not be occupying a corner of the map (map-controls.js says
  // the same thing at more length about flyouts).

  // The needle, pointing at where north has gone. Bearing is the map's
  // rotation, so the needle turns the other way.
  function northIcon(deg) {
    const r = -(((Number(deg) || 0) % 360 + 360) % 360);
    return `<svg class="mn-compass" viewBox="0 0 16 16" width="15" height="15"`
         + ` aria-hidden="true" style="transform: rotate(${r.toFixed(1)}deg)">`
         + `<polygon class="mn-compass-n" points="8,1.5 10.8,8.4 5.2,8.4"/>`
         + `<polygon class="mn-compass-s" points="8,14.5 10.8,7.6 5.2,7.6"/></svg>`;
  }

  // A patch of ground, seen from wherever the camera is. Square when it is
  // straight overhead, foreshortened into a trapezoid as it drops — the same
  // picture the view itself is showing, which is what makes it readable without
  // a legend. Clamped against MapLibre's own maxPitch so the far edge cannot
  // cross the near one.
  function tiltIcon(deg) {
    const k  = Math.max(0, Math.min(1, (Number(deg) || 0) / 85));
    const tw = 6 - 3.6 * k;                    // the far edge, foreshortened
    const y  = (4 + 1.6 * k).toFixed(1);       // …and dropping towards the horizon
    return `<svg class="mn-tilt" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">`
         + `<polygon points="${(8 - tw).toFixed(1)},${y} ${(8 + tw).toFixed(1)},${y}`
         + ` 14,12.6 2,12.6"/></svg>`;
  }

  // The digital twin is the other camera these two buttons drive. While it is
  // up (map-twin.js) it covers this canvas and the 2-D map alike, so it is the
  // camera on screen, and a 🧭 that turned the hidden 3-D map under it — or
  // was not there at all over a flat one — would be the same button doing a
  // different thing in each view. So the buttons read and drive the twin then
  // (DigitalTwin.camera, faceNorth, toggleTilt), and MapTwin tells this file
  // when it goes up and down.
  function twinUp() {
    return typeof MapTwin !== 'undefined' && MapTwin.active() && typeof DigitalTwin !== 'undefined'
      && typeof DigitalTwin.camera === 'function';
  }

  // Both buttons, redrawn and relabelled from the camera. Called on every
  // rotate and every pitch while 3-D is open, and by repaintPanel() when the
  // mode itself changes — which is what shows them and what puts them away —
  // and by the twin when its camera moves or it comes and goes.
  function syncCamera() {
    const twin = twinUp();
    const tc = twin ? DigitalTwin.camera() : null;
    const on = twin || (!!state.map3d && !!map);
    const b  = tc ? tc.bearing : (on && !twin ? Math.round(((map.getBearing() % 360) + 360) % 360) % 360 : 0);
    const p  = tc ? tc.pitch : (on && !twin ? Math.round(map.getPitch()) : 0);
    const home = tc ? tc.home : PITCH_HOME;
    const what = twin ? 'view' : 'map';
    for (const el of document.querySelectorAll('.mn-map-north')) {
      el.hidden = !on;
      const ico = el.querySelector('.mn-mapctl-ico');
      if (ico) ico.innerHTML = northIcon(b);
      // The label carries the reading, because the needle does not: an operator
      // who cannot see it has no other way to be told the map is turned.
      label(el, b ? `Face north again — the ${what} is turned ${b}°` : 'Facing north already');
      // …and the name it wears in the side panel's rail with its names on,
      // which the label above always contains.
      railName(el, b ? 'Face north' : 'Facing north');
    }
    for (const el of document.querySelectorAll('.mn-map-tilt')) {
      el.hidden = !on;
      const ico = el.querySelector('.mn-mapctl-ico');
      if (ico) ico.innerHTML = tiltIcon(p);
      // Two presses rather than one, and the label always says which one this
      // is. A reset that only ever flattens leaves the operator who pressed it
      // by accident with no way back that does not involve discovering the
      // right-drag; the second press is that way back.
      label(el, tc && tc.pov ? 'Look straight down — out of the POV, from overhead'
              : p > 1 ? `Look straight down — the camera is tilted ${p}°`
              : `Tilt back to ${home}°`);
      railName(el, (tc && tc.pov) || p > 1 ? 'Look straight down' : 'Tilt back');
    }
  }

  function railName(el, text) {
    const n = el.querySelector('.dock-name');
    if (n && n.textContent !== text) n.textContent = text;
  }

  // The tooltip and the accessible name are the same sentence, as they are on
  // every other button MapChrome makes.
  function label(el, text) {
    el.title = text;
    el.setAttribute('aria-label', text);
  }

  function noteHtml() {
    if (libErr) {
      return `<span class="txt-bad">The 3-D view could not start — ${esc(libErr)}.</span>
              It needs its renderer from unpkg.com and terrain tiles from
              elevation-tiles-prod, so a blocked network or an offline session
              has no 3-D view. The 2-D map is unaffected.`;
    }
    if (!state.map3d) {
      return `Tilt the map and see the ground it is drawn on. The same base map,
              the same pins and the same links, draped over ~30 m SRTM terrain.
              Terrain and tiles are fetched for the view you are looking at,
              so a session costs what you look at and no more.`;
    }
    const bits = [];
    if (demFails) {
      bits.push(`<span class="txt-warn">${demFails} terrain tile${demFails === 1 ? '' : 's'}
                 could not be fetched — that ground is drawn flat, which reads as
                 a clear path and is not one.</span>`);
    }
    for (const c of drapes()) {
      const n = cadFails[c.id] || 0;
      if (!n || !cadKeys[c.id]) continue;
      bits.push(c.by
        ? `<span class="txt-warn">${n} tile${n === 1 ? '' : 's'} of ${esc(c.name)} could not be
           fetched from ${esc(c.by)} — a gap there is not nothing there.</span>`
        : `<span class="txt-warn">${n} ${c.name} tile${n === 1 ? '' : 's'} could not be
                 fetched from the Queensland spatial service — no line there is not no
                 boundary there.</span>`);
    }
    if (state.map3dSheets) {
      if (sheets.done) bits.push(`${sheets.done} hop${sheets.done === 1 ? '' : 's'} sheeted`);
      const pending = sheets.queue.length + sheets.running;
      if (pending) bits.push(`${pending} still measuring…`);
      if (sheets.dropped) {
        bits.push(`<span class="txt-warn">${sheets.dropped} of ${sheets.inView} hops in view
                   were not sheeted — the cap is ${SHEET_MAX}. Zoom in to sheet the rest;
                   an unsheeted hop is not a clear one.</span>`);
      }
      if (sheets.failed) {
        bits.push(`<span class="txt-warn">${sheets.failed} could not be measured —
                   terrain tiles unreachable?</span>`);
      }
      if (!bits.length) bits.push('no hops in view to sheet');
    }
    // The plot's own caveat travels with it (#188): draped on real relief it
    // looks more like an answer than it did as a flat wash, and is exactly as
    // optimistic as it was.
    const P_ = typeof pathPropOf === 'function' ? pathPropOf({}) : { model: 'cover' };
    const groundNote = groundNoteHtml();
    const areasNote = areasKey === null ? '' : `Each repeater’s area (Views › Which paths › Areas) is draped on the
      ground in its colour; the field stations’ paths are left out, as on the flat map.<br>`;
    const polar = polarGen === null ? '' : `Polar radio coverage is draped on the ground:
      bare terrain${P_.model === 'cover' ? '' : ` less the ${P_.allowance} dB field allowance`},
      no antenna patterns, no trees and no terminal clutter — ${P_.model === 'cover'
        ? 'the best case' : 'the field model’s average, which a mast under a canopy can fall short of'}.
      The elevation profile card is the authority for any path about to be built.<br>`;
    // The rising water's caveat, as strong here as along the foot of the view.
    const flood = state.map3dWater ? `<span class="txt-warn"><strong>The rising water is not flood
      modelling.</strong></span> It is one level surface rising through the heights of the ground
      in view and round again — level across the whole view, and every hollow under it wet
      whether a river could reach it or not. Its heights are the terrain’s, ~30 m SRTM above
      the EGM96 geoid, within about a metre of AHD: near enough to read the lie of the land by,
      not to read a flood level off. It is not a flood map or a forecast — a station’s flood
      classes and the digital twin are the place for those.<br>` : '';
    const caveat = `A pin behind a hill is hidden by it — which is worth knowing both
      ways round: a station you cannot see from here has no line of sight from here,
      and a station you are looking for may be over the next ridge rather than absent.
      Relief is ~30 m SRTM above the EGM96 geoid, and the sheet is the
      Path profile tool’s own geometry — k-factor earth, filed antenna heights,
      no trees. Green clears the 60% Fresnel zone, amber is inside it, red is
      blocked. Indicative, like the profile.`;
    return `${bits.length ? bits.join(' · ') + '<br>' : ''}${flood}${groundNote}${areasNote}${polar}${caveat}`;
  }

  return {
    // initMap calls this on every render of the Stations tab, with the map it
    // has just built. 3-D does not survive a rebuild — the container it drew
    // into went with the old map — so it is closed rather than re-parented.
    attach(m) {
      close();
      leaflet = m;
    },

    active() { return !!state.map3d; },

    // ── For the station card's leader (map-leader.js) ──
    // What it is drawn over while this view is up: the canvas's container,
    // which lies edge to edge over the Leaflet one, so its pixels are the ones
    // the card is measured in. Null until there is ground to draw on.
    overlay() { return state.map3d && map && ready ? host : null; },

    // Where a station's pin stands on this canvas, and how large: { x, y, r }.
    // `r` is what Leaflet's getRadius() would say of a 2-D pin drawn the same
    // size — its edge less half its stroke, Leaflet stroking across the radius
    // — so the leader's ring stands the same gap off the pin's edge in both
    // views. MapLibre strokes outside the radius, and scales the whole of it
    // with depth (pinScale). Null when there is no map yet, or the spot is
    // behind the camera.
    pinAt(latlng, marker) {
      if (!map || !ready || !latlng) return null;
      const ll = new ml.LngLat(latlng.lng, latlng.lat);
      const p = map.project(ll);
      const k = pinScale(ll);
      if (!p || !isFinite(p.x) || !isFinite(p.y) || k == null) return null;
      // stationFeatures()' own numbers for this pin. A station the filters
      // have taken off the map has none drawn, and is ringed as the 2-D
      // leader rings it, as a bare 5 px dot.
      if (!marker) return { x: p.x, y: p.y, r: 5 * k };
      const w = marker.options.weight || 2;
      return { x: p.x, y: p.y, r: (pinR(marker) + w) * k - w / 2 };
    },

    // Slide the camera — zoom, tilt and heading kept — until `latlng` stands
    // at `pt` on the canvas: MapLeader.reveal(), bringing a pin out from under
    // the card. A pan by the pixels of the gap would be the 2-D answer and on
    // a tilted view it is the wrong one; MapLibre's `offset` puts the point
    // itself there. freezeElevation for follow()'s reason, and the 2-D map
    // follows when it stops (onCameraEnd), as it does after a drag.
    panPinTo(latlng, pt) {
      if (!map || !ready || !host) return;
      const still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      map.easeTo({
        center: [latlng.lng, latlng.lat],
        offset: [pt.x - host.clientWidth / 2, pt.y - host.clientHeight / 2],
        duration: still ? 0 : 300,
        freezeElevation: true,
      });
    },

    // The ⛰️ corner button, and the panel's own switch.
    toggle() { return state.map3d ? (close(), Promise.resolve(false)) : open(); },
    // The camera's tilt and turn while this view is up, whole degrees, for the
    // address (route.js) — and a link's way back to it: open, then tilt and
    // turn as the sender had it.
    camera() {
      if (!state.map3d || !map) return null;
      return { pitch: Math.round(map.getPitch()), bearing: Math.round(((map.getBearing() % 360) + 360) % 360) % 360 };
    },
    openAt(cam) {
      const go = () => {
        if (!map || !cam) return;
        try { map.jumpTo({ pitch: Math.max(0, Math.min(85, Number(cam.pitch) || 0)), bearing: Number(cam.bearing) || 0 }); } catch (_) {}
      };
      if (state.map3d) { go(); return Promise.resolve(true); }
      return open().then(ok => { if (ok) go(); return ok; });
    },

    // refreshMapLayers has rebuilt every line and pin, so the mirror is stale.
    // Cheap when 3-D is shut, which is almost always: two early returns.
    sync() {
      if (!state.map3d || !map || !ready) return;
      const ls = map.getSource('mn-links'), ss = map.getSource('mn-stations');
      if (ls) ls.setData(linkFeatures());
      if (ss) ss.setData(stationFeatures());
      const hs = map.getSource('mn-here');
      if (hs) hs.setData(hereFeature());
      queueSheets();
    },

    // The vertical sheets. Off by default and not remembered — MapLos'
    // reasoning, and the same cost: this one fetches terrain tiles per hop.
    setSheets(on) {
      state.map3dSheets = !!on;
      queueSheets();
      setNote();
      announce(on ? 'Line-of-sight sheets on' : 'Line-of-sight sheets off');
    },

    // Trees and buildings (#278). On by default and remembered when turned
    // off, as the water is.
    setGround(on) {
      state.map3dGround = !!on;
      // Switched on again: ask afresh whether the buildings are built.
      if (on && groundMeta === null) groundMeta = undefined;
      try { localStorage.setItem('mn-3d-ground', on ? 'on' : 'off'); } catch (_) {}
      syncGround();
      setNote();
      announce(on ? 'Trees and buildings on — drawn when you zoom in close' : 'Trees and buildings off');
    },
    // For the check: what the trees and buildings are showing — and, for the
    // buildings, where each tile in view came from.
    _ground() {
      return { on: !!state.map3dGround, trees: groundTrees, meta: groundMeta === undefined ? 'unknown' : !!groundMeta,
               treesLayer: !!(map && map.getLayer('mn-trees')), buildingsLayer: !!(map && map.getLayer('mn-buildings')),
               overtureLayer: !!(map && map.getLayer('mn-buildings-ovt')),
               overture: !ovt ? 'unasked' : ovt.failed ? 'failed' : ovt.file ? 'ready' : 'opening',
               release: ovt && ovt.release, tally: { ...groundTally }, from: Object.fromEntries(groundFrom) };
    },
    // …and its seam: forget the State's meta.json and Overture's file, as a
    // new page would, so the next build of the source asks both again.
    _groundForget() { groundMeta = undefined; ovt = null; if (typeof GroundCover !== 'undefined' && GroundCover.forgetOverture) GroundCover.forgetOverture(); },

    // The rising water (see "The rising water"). On by default and remembered
    // when turned off: an animation somebody has said they do not want is not
    // one to bring back every time they tilt the map.
    setWater(on) {
      state.map3dWater = !!on;
      try { localStorage.setItem('mn-3d-water', on ? 'on' : 'off'); } catch (_) {}
      syncWater();
      setNote();
      announce(on ? 'Rising water on — an animation of the ground’s heights, not flood modelling' : 'Rising water off');
    },

    // ⏸ and ▶ at the head of the water's scale. Paused, the water stands where
    // it is; played, it rises on from there.
    toggleWaterAnim() {
      if (!waterShown()) return;
      if (waterAnimating()) {
        water.anim = false;
        stopWater();
        if (water.level != null) holdWater(water.level);
        syncWaterScale();
        announce(water.level != null ? `Water held at ${waterHeight(water.level)}` : 'Water held');
      } else {
        water.anim = true;
        water.hold = null;
        playWater();
        syncWaterScale();
        announce('Water rising');
      }
    },

    // A height named up the scale, pressed: the water stands there.
    waterAt(m) {
      if (!waterShown() || !isFinite(Number(m))) return;
      holdWater(Number(m));
      announce(`Water held at ${waterHeight(water.level)}`);
    },

    // Vertical exaggeration. Remembered, because it is how this operator reads
    // a landscape rather than something they are doing right now.
    setExaggeration(x) {
      const v = Math.max(1, Math.min(3, Number(x) || 1));
      state.map3dExag = v;
      try { localStorage.setItem('mn-3d-exag', String(v)); } catch (_) {}
      const out = document.getElementById('map-3d-exag-out');
      if (out) out.textContent = `${v.toFixed(1)}×`;
      if (map && ready) {
        map.setTerrain({ source: 'mn-dem', exaggeration: v });
        rebuildSheets();
      }
    },

    // The 2-D base mix changed which base leads it (🗺️ Map display), so the
    // drape changes with it.
    // The raster source's tiles cannot be swapped in place, so the source is
    // replaced and the layer re-added above the links — which keeps the layer
    // order right without rebuilding the map, the terrain or the sheets.
    baseChanged() {
      if (!state.map3d || !map || !ready) return;
      const base = BASES[baseName()];
      if (map.getLayer('mn-base')) map.removeLayer('mn-base');
      if (map.getSource('mn-base')) map.removeSource('mn-base');
      map.addSource('mn-base', { type: 'raster', tiles: base.tiles, tileSize: 256,
                                 maxzoom: base.maxzoom, attribution: base.attribution });
      // Under the elevation drape and the cadastre when they are there, and
      // under the links either way — a base re-added over the top of the ramp
      // would put the picker's choice where Map display's overlays belong.
      map.addLayer({ id: 'mn-base', type: 'raster', source: 'mn-base' }, under('mn-base'));
      // …and the roads and names that ride with it, or none (BASE_REFS).
      syncBaseRefs();
    },

    // Map display's elevation switch, its opacity slider or its relief toggle
    // moved (map-elevation.js). A no-op unless 3-D is actually open.
    elevationChanged() { syncElevation(); },

    // Map display's property boundaries or road parcels switch moved
    // (map-lots.js, map-roads.js). A no-op unless 3-D is actually open.
    cadastreChanged() { syncCadastre(); },
    // From MapFeeds: its lines, weed records or tide gauges were redrawn (#296).
    feedsChanged() { syncFeedShapes(); },
    // From MapPolar: the 2-D plot was painted or cleared (#188).
    polarChanged() { syncPolar(); },
    // From MapViews: Presenting went on or off (#279).
    presentingChanged() {
      if (!map) return;
      try { if (typeof map.setPixelRatio === 'function') map.setPixelRatio(state.presenting ? 1 : (window.devicePixelRatio || 1)); } catch (_) { /* the next open takes it */ }
      if (state.presenting) stopWater(); else playWater();
      syncFlow3d();
    },
    // From MapViews: how the paths are drawn changed (Lines, Flow, Tails, what
    // moves, Play): the mirror's strengths and colours, and the moving dashes.
    viewsChanged() {
      if (!state.map3d || !map || !ready) return;
      const ls = map.getSource('mn-links');
      if (ls) ls.setData(linkFeatures());
      syncFlow3d();
    },
    // For the check: whether Flow's dashes are on the 3-D view, and moving.
    _flow3d() {
      return { layer: !!(map && map.getLayer('mn-links-flow')), bbLayer: !!(map && map.getLayer('mn-links-flow-bb')),
               moving: !!flow3d.raf, step: JSON.stringify(flow3d.shift) };
    },
    // From MapPaths: a build, perhaps with new areas (or none): redrawn only
    // when the areas themselves changed (their gen), or are gone.
    areasChanged() {
      if (!map || !ready) return;
      const on = typeof MapPaths !== 'undefined' && MapPaths.areas3d ? MapPaths.areas3d() : null;
      if (!on) { dropAreas(); return; }
      if (!areasKey || areasKey.gen !== on.gen) syncAreas(true);
    },

    // What is here picked a point, or closed. Same shape, and for the same
    // reason: the pick is that tool's and this view is only showing it.
    hereChanged() {
      if (!map || !ready) return;
      const s = map.getSource('mn-here');
      if (s) s.setData(hereFeature());
    },

    // The site finder redrew (MapSites.draw — its one choke point): new sites,
    // a new answer, another candidate picked, or all of it cleared. Its
    // layers are re-read and its pins rebuilt, and the dim with them, because
    // whether the dim applies at all depends on whether there is anything
    // there. Two early returns while 3-D is shut, which is almost always.
    sitesChanged() {
      if (!map || !ready) return;
      syncSites();
      applyDim();
    },

    // The finder's slider moved without anything it drew changing.
    dimChanged() { applyDim(); },

    // MapPhotos drew its pins again, or took them all down (#200): a pan that
    // settled, a zoom past 12, the switch, signing in or out, a photo added,
    // moved or removed. Two early returns while 3-D is shut, and nothing
    // rebuilt when what it drew is what it drew last time.
    photosChanged() { syncPhotos(); },
    // The move-pin mode's pin changed: armed, moved, saved or cancelled.
    movePinChanged() { syncMovePin(); },
    // Find a place dropped a pin, took one off, or drew them all again on a
    // new 2-D map. Two early returns while 3-D is shut.
    placesChanged() { syncPlaces(); },
    // …and wants one's callout open: here, where the 2-D one would be under
    // this canvas. False while 3-D is shut, so 2-D opens its own.
    openPlace(n) {
      if (!map || !ready || !state.map3d) return false;
      const m = placePins.find(x => x.getElement().dataset.mnPlacePin === String(n));
      if (!m) return false;
      m.getElement().click();
      return true;
    },
    // Draw & measure drew again (MapDraw.render, setTool), or with `live`
    // only what is being clicked out moved — the ghost, the snap's ring, the
    // profile cursor. Two early returns while 3-D is shut.
    drawChanged(live) { syncDraw(!!live); },
    // SiteFeatures drew again, or took them all down: a pan that settled, the
    // switch, signing in or out, a feature saved or shown from the card. Two
    // early returns while 3-D is shut.
    siteFeaturesChanged() { syncSiteFeat(); },
    // What the tilted camera sees, as [south, west, north, east], or null
    // while 3-D is shut. A tilted camera looks kilometres past the flat map
    // under it, which shrinks as you zoom in, so the stations whose site
    // features are drawn here are picked from this box (site-features.js).
    viewBounds() {
      if (!map || !ready || !state.map3d) return null;
      const b = map.getBounds();
      return [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()];
    },
    // 🛣️ Route on map drew again or took its route down (map-drive.js), or a
    // drive took the route over or let it go (map-drive-mode.js). Two early
    // returns while 3-D is shut.
    routeChanged() { syncRoute(); },

    // ── For the drive (map-drive-mode.js; "Driving" above) ──
    // The camera handed to a drive, or taken back. `gesture` is called when
    // somebody moves the camera by hand while the drive has it. Handed over
    // before the style has loaded, it is applied when it does.
    drive(on, opts = {}) {
      if (on) {
        drive = { gesture: typeof opts.gesture === 'function' ? opts.gesture : null, press: null };
        driveEase = true;
        if (host) host.classList.add('is-driving');
        listenForDrive(true);
        holdForDrive();
        return true;
      }
      if (!drive) return false;
      drive = null;
      driveEase = false;
      releaseDrive();
      return true;
    },
    driving() { return !!drive; },

    // One frame of the drive: the car at { lat, lon } pointing `heading` and,
    // while the drive is following it (`follow`), the camera over the car at
    // `bearing`, `pitch` and `zoom`, padded `pad` ({ top, bottom }, pixels)
    // so the car stands where the drive wants it between its banner and its
    // foot. The first frame eases in from wherever the camera was; the rest
    // jump, because the drive moves the car smoothly itself, frame by frame.
    // False with no ground to draw on yet.
    driveFrame(f) {
      if (!drive || !map || !ready || !f || !isFinite(f.lat) || !isFinite(f.lon)) return false;
      const ll = [f.lon, f.lat];
      if (!puck) puck = new ml.Marker({ element: puckEl(), rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(ll).addTo(map);
      else puck.setLngLat(ll);
      puck.setRotation(isFinite(f.heading) ? f.heading : 0);
      // Not under a press, which may be the start of a drag ("Driving").
      if (!f.follow || drive.press) return true;
      const h = map.getContainer().clientHeight || 0;
      const pad = f.pad && isFinite(f.pad.top) && isFinite(f.pad.bottom) && f.pad.top + f.pad.bottom < h
        ? { top: Math.max(0, f.pad.top), bottom: Math.max(0, f.pad.bottom) }
        : { top: Math.round(h * 0.44), bottom: 0 };
      const cam = { center: ll, padding: { ...pad, left: 0, right: 0 } };
      if (isFinite(f.bearing)) cam.bearing = f.bearing;
      if (isFinite(f.pitch)) cam.pitch = f.pitch;
      if (isFinite(f.zoom)) cam.zoom = f.zoom;
      // Back to the car after somebody looked round: eased, as the first frame is.
      if (f.ease) driveEase = true;
      if (driveEase) {
        driveEase = false;
        if (!reducedMotion()) { map.easeTo({ ...cam, duration: 900 }); return true; }
      }
      // An ease under way — the first frame's, or a re-centre's — is let finish.
      // MapLibre 6's map answers isMoving() for its camera, not isEasing().
      if (map.isMoving()) return true;
      map.jumpTo(cam);
      return true;
    },

    // The stations named while driving: from [{ id, lat, lon, name, dist,
    // dest }], nearest first, those in view between `top` and `bottom` (the
    // drive's banner and foot, pixels down the view) and clear of each other,
    // at most `max` besides the one driven to, each over its pin
    // (driveTagsNow). The rest go. Returns those named.
    driveTags(list, opts = {}) { return driveTagsNow(list, opts); },

    // The drive's 🗺️: straight down, north up, the points given in view.
    // The drive has stopped following when it asks.
    driveOverview(pts) {
      if (!drive || !map || !ready || !pts || pts.length < 2) return false;
      const b = new ml.LngLatBounds();
      for (const p of pts) b.extend([p[1], p[0]]);
      map.jumpTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      const el = map.getContainer();
      const padY = Math.min(140, Math.round(el.clientHeight * 0.2));
      const padX = Math.min(48, Math.round(el.clientWidth * 0.1));
      map.fitBounds(b, { padding: { top: padY, bottom: padY, left: padX, right: padX }, maxZoom: 16,
                         duration: reducedMotion() ? 0 : 700 });
      return true;
    },

    // For the check: the drive here — the car, the names, the camera, and
    // what the route's source and the links' layers hold.
    _drive() {
      const c = map && map.getCenter();
      const src = map && map.getSource('mn-drive');
      const at = puck ? puck.getLngLat() : null;
      return {
        on: !!drive,
        host: !!(host && host.classList.contains('is-driving')),
        puck: at ? { lat: at.lat, lon: at.lng, rotation: puck.getRotation() } : null,
        tags: [...tags].map(([id, m]) => ({ id, text: m.getElement().textContent,
                                            dest: m.getElement().classList.contains('is-dest') })),
        camera: map ? { lat: c.lat, lon: c.lng, zoom: map.getZoom(), pitch: map.getPitch(),
                        bearing: map.getBearing(), padding: map.getPadding() } : null,
        links: map && ready && map.getLayer('mn-links') ? (map.getLayoutProperty('mn-links', 'visibility') || 'visible') : null,
        water: !!(map && ready && map.getLayer('mn-water')),
        route: src ? src.serialize().data : null,
      };
    },

    // Put the camera back overhead without leaving 3-D — the gesture that gets
    // somebody un-lost after a rotate, and the one thing a tilted map makes
    // genuinely hard to do by hand. Both halves at once; the two corner buttons
    // below are each of them on its own.
    levelCamera() {
      if (map) map.easeTo({ pitch: 0, bearing: 0, duration: 400 });
    },

    // North, keeping whatever tilt the operator has chosen. The 🧭 button —
    // the twin's camera while the twin is up (twinUp).
    resetNorth() {
      if (twinUp()) { DigitalTwin.faceNorth(); return; }
      if (!map) return;
      map.easeTo({ bearing: 0, duration: 400 });
      announce('Facing north');
    },

    // Tilt, keeping whatever bearing they are on — and a press at a time.
    // Flat is the reset, PITCH_HOME is the way back, and the button's own label
    // says which press this is (syncCamera). A control that only flattens is a
    // control somebody presses once and then has to find the right-drag to
    // undo, which is the gesture they were avoiding by reaching for a button.
    resetTilt() {
      if (twinUp()) { DigitalTwin.toggleTilt(); return; }
      if (!map) return;
      const flat = map.getPitch() <= 1;
      map.easeTo({ pitch: flat ? PITCH_HOME : 0, duration: 400 });
      announce(flat ? `Tilted back to ${PITCH_HOME} degrees` : 'Looking straight down');
    },

    // What app.js builds those two buttons' icons out of, so the markup for a
    // needle and a foreshortened quad lives with the camera it describes rather
    // than in the file that decides where in the corner they go.
    northIcon, tiltIcon,

    // The twin's camera moved, or the twin came up or went (digital-twin.js,
    // map-twin.js): the two buttons redrawn from whichever camera is showing.
    cameraChanged() { syncCamera(); },

    // The twin's offer came up or went (map-twin.js): the rising water's scale
    // stands under it while it is up, and its size is watched from now on.
    offerChanged(el) {
      if (el && hudRo) hudRo.observe(el);
      placeHud();
    },

    // The "?" at the foot of the view.
    toggleHud,
    // For the check: how long the hint stays up before it folds.
    _hud(ms) { hudMs = ms == null ? HUD_MS : ms; },

    // The 3-D panel, in the idiom every other on-map panel is written in:
    // `.filter-check` switches, a `.filter-range` slider, bare buttons and a
    // `.filter-note` under them. Re-rendered in place by rerenderMap3dPanel()
    // rather than by rebuilding the map, so entering 3-D does not throw away
    // the panel that was used to enter it.
    panelHtml() {
      const on = !!state.map3d;
      const ex = state.map3dExag || 1;
      return `
        <div class="map3d-panel" id="map-3d-panel-body">
          <div class="map3d-actions">
            <button type="button" id="map-3d-toggle" class="${on ? 'map3d-leave' : 'primary'}"
                    aria-pressed="${on}" onclick="Map3D.toggle()"
                    title="${on ? 'Leave 3-D — back to the flat map. This is the way out: ⛰️ in the side panel only puts these settings away'
                                : 'Enter 3-D — tilt the map and see the ground it is drawn on'}">
              ${on ? 'Leave 3-D' : 'Enter 3-D'}
            </button>
            <button type="button" onclick="Map3D.levelCamera()" ${on ? '' : 'disabled'}
                    title="Point the camera straight down and north-up again — the 🧭 and tilt
                           buttons under ⛰️ do one each">Level the camera</button>
          </div>
          <label class="filter-check"
                 title="A surface between each hop's line of sight and the ground under it, shaded green where it clears the 60% Fresnel zone and red where the ground is above the line. Costs terrain tiles, so it is off until asked for.">
            <input type="checkbox" ${state.map3dSheets ? 'checked' : ''}
                   ${on ? '' : 'disabled'}
                   onchange="Map3D.setSheets(this.checked)">
            Line-of-sight sheets
          </label>
          <label class="filter-check"
                 title="Water rising through the heights of the ground in view, from the lowest to the highest and round again, with a scale up the right of the view to pause it or stand it at a height — to read how the land lies and what stands above what. An animation, not flood modelling. On until turned off, and remembered.">
            <input type="checkbox" id="map-3d-water" ${state.map3dWater ? 'checked' : ''}
                   ${on ? '' : 'disabled'}
                   onchange="Map3D.setWater(this.checked)">
            Rising water
          </label>
          <label class="filter-check"
                 title="Trees from Meta and WRI's canopy heights, and buildings from the State's laser-survey (LiDAR) outlines where Queensland has surveyed and from Overture Maps (OpenStreetMap and Microsoft) everywhere else, stood on the ground as tall as they are measured, or one storey where no height is given — drawn only when you zoom in close, the trees within 1.5 km of the centre. On until turned off, and remembered.">
            <input type="checkbox" id="map-3d-ground" ${state.map3dGround ? 'checked' : ''}
                   ${on ? '' : 'disabled'}
                   onchange="Map3D.setGround(this.checked)">
            Trees and buildings
          </label>
          <label class="filter-range${on ? '' : ' is-off'}">
            <span>Vertical exaggeration
              <strong id="map-3d-exag-out" aria-hidden="true">${ex.toFixed(1)}×</strong></span>
            <input type="range" id="map-3d-exag" min="1" max="3" step="0.1" value="${ex}"
                   aria-label="Vertical exaggeration"
                   aria-valuetext="${ex.toFixed(1)} times"
                   ${on ? '' : 'disabled'}
                   oninput="Map3D.setExaggeration(this.value)">
          </label>
          <p class="filter-note map3d-moving"><strong>Moving it</strong> — the digital twin
            moves the same way, and the ? at the foot of the view says it again.<br>
            Mouse: ${esc(viewMoveWords(false))}<br>
            Touch: ${esc(viewMoveWords(true))}<br>
            Keys, once the view is clicked: ${esc(viewKeyWords())}<br>
            The minimap stays in the bottom-right corner, flat, with the ground the
            camera sees outlined on it in red; click it or drag it to send the camera
            there.</p>
          <p class="filter-note">The base map is the one Layers has on — the most
            opaque of them, if several are blended — with the roads and place names
            the 2-D map lays over it (Satellite's roads, Dark's and Light's names) — and the
            pins and links are the ones the 2-D map has drawn — the same filters, the same
            colouring, the same hidden and culled sets. So are the field photos’ 📷 — the
            ones around the middle of the view, which is where the 2-D map is: it follows
            the camera, and a photo out towards the horizon is drawn once the camera goes
            to it. Signed in, so are the stations’ site features — access tracks, orifice
            and cable runs draped on the ground, and closer in the pits, benchmarks and
            boards — for the stations around the middle of the view. Property boundaries and road parcels — the Queensland cadastre, as
            Queensland Globe draws it — are on when their switches in Layers are, and
            drawn closer in than about 1:36,000 and 1:72,000, the same as in 2-D.</p>
          <p class="filter-note" id="map-3d-note">${noteHtml()}</p>
        </div>`;
    },

    noteHtml,

    // Registered from initMap as its own teardown key, so leaving the Stations
    // tab takes the GL context down with it rather than leaving one live behind
    // whatever tab replaced it. `map.remove()` is MapLibre's own full teardown:
    // the context, the workers and every tile with it.
    stop() { close(); },

    // For the check (test/map3d.mjs): what the mirror and the sheets currently
    // say, in metres and degrees, without a browser having to read a WebGL
    // buffer back. The geometry in `buf` is the same numbers run through
    // MercatorCoordinate, so asserting these asserts the picture — and asserting
    // them in metres is what makes the assertions arithmetic rather than
    // "whatever the shader drew".
    _mirror() { return { links: linkFeatures(), stations: stationFeatures() }; },
    // …and the site finder's mirror, kept out of _mirror() on purpose: that
    // one is asserted to be exactly the network, and these are not it.
    _sites() {
      // `drawn` is what the renderer's source actually holds (serialize() is
      // MapLibre's own public read-back), so a check can tell "the mirror
      // would say" from "the map was told".
      const src = map && map.getSource('mn-sites');
      return { features: siteFeatures(), pins: sitePins.length, dim: dimK,
               source: !!src, drawn: src ? src.serialize().data : null };
    },
    // …and the field photos': the badges as the markers stand (where MapLibre
    // was told each is, and what it opens), and what the dot-and-cone source
    // holds. Kept out of _mirror() for _sites()' reason.
    // For the check: the move-pin mode's drawing here — where the pin stands
    // and what the leader and ring source holds.
    _movePin() {
      const src = map && map.getSource('mn-movepin');
      const data = src ? src.serialize().data : null;
      const at = pinMarker ? pinMarker.getLngLat() : null;
      return {
        pin: at ? { lat: at.lat, lon: at.lng, draggable: pinMarker.isDraggable() } : null,
        features: data && data.features ? data.features.map(f => ({ kind: f.properties.kind, coordinates: f.geometry.coordinates })) : [],
      };
    },
    // For the check: Draw & measure here — what the two sources hold, and
    // the markers standing for the pins, notes and measurements.
    _draw() {
      const data = id => { const s = map && map.getSource(id); return s ? s.serialize().data : null; };
      return {
        shapes: data('mn-draw'), live: data('mn-draw-live'),
        pins: drawPins.map(m => {
          const ll = m.getLngLat(), el = m.getElement();
          return { lat: ll.lat, lon: ll.lng, cls: el.className, text: el.textContent,
                   id: el.dataset.mnDrawId || null };
        }),
        hint: liveHint ? liveHint.getElement().textContent : null,
        dot:  liveDot ? liveDot.getElement().textContent : null,
        dblZoom: !!(map && map.doubleClickZoom.isEnabled()),
      };
    },
    // For the check: the site features here — what the source holds, which
    // glyphs have their image, and what the popup a click opened says.
    _siteFeat() {
      const src = map && map.getSource('mn-sitefeat');
      return { source: !!src, drawn: src ? src.serialize().data : null, images: { ...sfImgs },
               popup: sfPopup && sfPopup.isOpen() ? sfPopup.getElement().textContent : null };
    },
    _photos() {
      const src = map && map.getSource('mn-photos');
      return {
        pins: photoPins.map(({ marker, pin }) => {
          const ll = marker.getLngLat();
          return { lat: ll.lat, lon: ll.lng, ids: pin.ids.slice(), n: pin.n, cones: pin.cones.slice(),
                   label: marker.getElement().getAttribute('aria-label') };
        }),
        source: !!src, drawn: src ? src.serialize().data : null, image: !!(map && map.hasImage(PHOTO_CONE)),
      };
    },
    _sheets() { return { rows: sheets.rows.length, done: sheets.done,
                         failed: sheets.failed, dropped: sheets.dropped,
                         inView: sheets.inView, verts: buf ? buf.count : 0,
                         // Queued plus in flight — the only honest "is it
                         // finished". `rows` and `done` count the same thing,
                         // so a caller waiting for those to agree waits for
                         // nothing (test/map3d.mjs found this the hard way).
                         pending: sheets.queue.length + sheets.running }; },
    _sheetRows() { return sheets.rows; },
    // For the check: the rising water as it stands — the range read off the
    // ground, the level, whether it is rising, and the ramp MapLibre was given.
    _water: waterNow,
    // …with the range read again first, off the ground drawn now.
    _waterRange() { rangeWater(); return waterNow(); },
    // …and its seam: a shorter cycle, in seconds ({ rise, hold, drain }), or
    // null for the twin's.
    _waterClock(c) { waterClock = c || null; if (waterAnimating() && water.raf) reanchorWater(); },
    // The same profile the sheet is built from, computed on demand for one
    // named pair — so the check can hold the sheet against pathAnalyse's own
    // numbers rather than against a copy of them.
    _sheetFor(a, b) { return sheetFor(a, b); },
    _map() { return map; },
    // The imported library, or null before the first ⛰️ press (#190): with no
    // `maplibregl` global any more, this is how the check sees the lazy load.
    _lib() { return ml; },
    _pinScale(ll) { return map && ml ? pinScale(ll) : null; },
  };

  // ── open / close ─────────────────────────────────────────────────────────
  // Declared below the return because nothing here runs at load (#142) and the
  // pair reads better next to each other than split around the public face.
  // Views (map-views.js) draws the 2-D paths with a factor of their own —
  // faint under Flow, nothing outside Tails' spotlight — and none while this
  // view is up; nothing about the flat map moves when it opens or closes, so
  // it is told: the lines restyled, auto-contrast held or worked out again,
  // and its overlays drawn or cleared.
  function viewsFlatChanged() {
    if (!state.map || typeof MapViews === 'undefined' || typeof MapViews.afterBuild !== 'function') return;
    try { MapViews.afterBuild(); } catch (e) { console.error('Map3D: Views', e); }
  }

  // The address carries the camera's tilt and turn while this view is up
  // (route.js, `3d`), so a link opens it the same way (the owner, 8 Nov 2026).
  function routeSync() {
    if (typeof Route !== 'undefined' && typeof Route.sync === 'function') { try { Route.sync(); } catch (_) {} }
  }
  // …once the camera has stopped, and not while a drive moves it every frame:
  // a browser stops taking address changes made many times a second.
  function routeSyncSoon() {
    clearTimeout(routeTimer);
    routeTimer = setTimeout(() => { routeTimer = null; if (!drive) routeSync(); }, 400);
  }

  function open() {
    if (state.map3d || !leaflet) return Promise.resolve(false);
    host = makeHost();
    if (!host) return Promise.resolve(false);
    host.classList.add('is-loading');
    // The flat map's ground height readout (map-height.js) is about a point
    // this view is about to stand somewhere else: its own moves bring it back.
    if (typeof MapHeight !== 'undefined') MapHeight.hide();
    return loadLib().then(() => {
      state.map3d = true;
      demFails = 0;
      libErr = null;
      host.classList.remove('is-loading');
      host.classList.add('is-on');
      build();
      // The minimap follows this camera, and outlines what it sees, until
      // close() takes it back (map-mini.js, "Over the 3-D view").
      if (typeof MapMini !== 'undefined' && MapMini.camera) MapMini.camera(map);
      holdLeaflet();
      repaintPanel();
      addHud();
      // The site features' floor is lower while this view is up ("Tilted",
      // site-features.js): asked to look again now, not at the next pan.
      if (typeof SiteFeatures !== 'undefined' && SiteFeatures.refresh) SiteFeatures.refresh();
      viewsFlatChanged();
      announce(`3-D view on. ${viewMoveWords(coarse())} ${viewKeyWords()}`);
      routeSync();
      return true;
    }).catch(() => {
      host.classList.remove('is-loading');
      repaintPanel();
      announce('The 3-D view could not start.');
      return false;
    });
  }

  function close() {
    // Leaflet's handlers back, and the follow off, before anything else — this
    // runs on every attach() and every stop(), open or not.
    releaseLeaflet();
    // The ground height readout (map-height.js) was following this view's
    // pointer; the flat map's next move puts it back.
    if (typeof MapHeight !== 'undefined') MapHeight.hide();
    // The finder's pins are markers on this map; they would go with it, but
    // each also holds listeners on it, so they are taken off first.
    for (const p of sitePins) { try { p.remove(); } catch (_) {} }
    sitePins = [];
    // The photos' badges likewise; and what they were built from, so the next
    // map builds its own rather than deciding it has them already.
    for (const p of photoPins) { try { p.marker.remove(); } catch (_) {} }
    photoPins = [];
    photoKey = null;
    // And the pin being moved, whose mode goes on in 2-D without it.
    if (pinMarker) { try { pinMarker.remove(); } catch (_) {} }
    pinMarker = null;
    pinDragging = false;
    // And Find a place's pins, which stay its own and come back with the next map.
    for (const m of placePins) { try { m.remove(); } catch (_) {} }
    placePins = [];
    if (placePop) { try { placePop.remove(); } catch (_) {} }
    placePop = null;
    // And the credits, which the line under the map gives back to 2-D's.
    dropCredit();
    // And Draw & measure's markers; its shapes are in state and come back
    // with the next map.
    dropDraw();
    // And the drive's car and names, which go with the map. The drive itself
    // goes on, and hands the next map its camera (DriveMode.attach).
    if (puck) { try { puck.remove(); } catch (_) {} }
    puck = null;
    for (const m of tags.values()) { try { m.remove(); } catch (_) {} }
    tags.clear();
    listenForDrive(false);
    drive = null;
    driveEase = false;
    // The site features' source, its glyphs and its popup go with the map,
    // and a glyph still loading for this one is dropped when it lands.
    sfKey = null;
    sfImgs = {};
    sfGen++;
    sfPopup = null;
    standing = false;   // a chain waiting on this map's next frame waits for ever
    dimK = 1;
    // The hover label is on the host and goes with it.
    if (tipFrame) cancelAnimationFrame(tipFrame);
    tipFrame = 0;
    tip = null;
    tipKey = null;
    tipAt = null;
    clearTimeout(hudTimer);   // the hint goes with the host it is drawn on
    hudTimer = 0;
    if (hudRo) { hudRo.disconnect(); hudRo = null; }
    // The rising water's loop and its range go with the map; its scale and
    // caveat with the host. Whether it rises or is held stays for the next.
    stopWater();
    clearTimeout(water.rangeTimer);
    water.rangeTimer = 0;
    water.lo = water.hi = water.level = null;
    water.scale = null;
    // The minimap back on the 2-D map before this one goes.
    if (map && typeof MapMini !== 'undefined' && MapMini.camera) MapMini.camera(null);
    // 〰️ Echoes' layer goes with the map; its animation goes back to 2-D.
    if (typeof MapMultipath !== 'undefined') MapMultipath.off3d();
    if (map) { try { map.remove(); } catch (_) {} }
    map = null;
    ready = false;
    buf = null;
    elevKey = null;   // the drape goes with the map; the next one builds its own
    refKey = null;    // and the base's roads and names
    polarGen = null;  // and the polar plot's
    areasKey = null;  // and the repeater areas'
    stopFlow3d();     // and Flow's dashes
    groundGen++; groundTrees = null;  // and the trees' (the buildings' meta is kept for the session)
    if (groundTimer) { clearTimeout(groundTimer); groundTimer = null; }
    if (areasTimer) { clearTimeout(areasTimer); areasTimer = null; }
    cadKeys = {};     // and so do the cadastre's
    cadFails = {};
    cadGen++;
    // Hundreds of samples a hop, and every one of them re-derivable from tiles
    // Terrain still has cached. It goes with the map.
    sheetMem.clear();
    sheets = { rows: [], pick: [], queue: [], running: 0, gen: sheets.gen + 1,
               done: 0, failed: 0, dropped: 0, inView: 0 };
    if (host) { host.classList.remove('is-on', 'is-loading'); host.remove(); }
    host = null;
    if (state.map3d) {
      state.map3d = false;
      repaintPanel();
      announce('3-D view off');
      routeSync();
      // …and the site features back to the flat map's floor.
      if (typeof SiteFeatures !== 'undefined' && SiteFeatures.refresh) SiteFeatures.refresh();
      // Leaflet's handlers are back as they were when 3-D opened; Draw &
      // measure sets its double click again for whichever tool is armed now.
      if (typeof MapDraw !== 'undefined' && MapDraw.flatAgain) MapDraw.flatAgain();
      viewsFlatChanged();
    }
    // The leader was drawn over the canvas and went with it; it is put back
    // on the 2-D map's own pane.
    syncLeader();
  }
})();
if (typeof window !== 'undefined') window.Map3D = Map3D;
