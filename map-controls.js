// MegaNet — map-controls.js
//
//   makeBaseLayers  the shared base-map tile set, as fresh Leaflet layers.
//   makeStateImagery the States' aerial imagery, laid over Satellite.
//   addBaseLayers   put that set on a map, blendable: a checkbox and an
//                   opacity slider per base, in 🗺️ Map display.
//   MapChrome       the map's corner: one column of icons, grouped and
//                   separated by what they are for. An icon is either a panel
//                   — a flyout that opens when the pointer is over it, and
//                   when it is clicked, tapped or opened with Enter, and that
//                   can be pinned open, which docks it into the corner for
//                   good — or a plain button that does one thing. A map that
//                   has a side panel beside it hands the column to that
//                   instead, panels and buttons alike, whenever the side panel
//                   will take them (dockInto) — all but a button built to stay
//                   on the map (`corner`: the Stations map's ↺).
//
// After core.js, before init.js — index.html holds the order and the reasons.
// Reaches back to core.js for state, esc and escAttr, and across to
// map-elevation.js for the Elevation base map — all from inside its own
// functions; the IIFE body only defines, so this file's position among the
// modules is free. The side panel is reached only through the host object a
// map is handed (app.js, stationsDockHost), never by name.
//
// ── Why this file exists (#164) ──────────────────────────────────────────────
// Seven Leaflet maps live in this app — Stations, the Workbench case map, the
// Map Generator's view picker, the Message Log, the Bit Flipper, Network View
// and the ALERT2 decoder — and every one of them wants the same furniture in
// its corners. The base-map picker was already shared (addBaseLayers lived in
// app.js and all seven called it); what was *not* shared was everything else,
// because until this issue the Stations map's own controls were not on the map
// at all. They were three panels in the sidebar beside it, reachable from
// nowhere else.
//
// Moving them onto the map is what this file is for, and moving them meant
// deciding *once* what an on-map control is, rather than three times. So the
// base-map picker moved here too and is built out of the same primitive: one
// answer to "an icon in the corner that opens a panel", used four times on the
// Stations map and available to the other six maps unchanged.
//
// ── The two open states, and why there are two ───────────────────────────────
// A panel that is merely *hovered* is a flyout: it is positioned absolutely,
// opening leftward out of its icon, and it covers the map while the pointer is
// over it. That is the right shape for a glance — nothing below it moves, so
// the icon under the one you are pointing at does not run away from the cursor,
// which is exactly what happens with a stack of Leaflet's own expanding
// controls.
//
// A panel that is *pinned* is docked: it drops back into the corner's own
// column and takes its space there, so two pinned panels stack instead of
// overlapping. Pinning is the operator saying "I am using this one", and a tool
// in use should not be sharing pixels with the map underneath it if it can be
// helped. The pin is remembered between visits (see state.mapPanelsPinned) —
// an operator who pins the legend means it.
//
// ── …and a map that has somewhere better to put all of it (the side panel) ──
// On the Stations map one button stays in the corner, and nothing else does.
// That map has the app's side panel beside it (#help-panel, app.js), and the
// column goes there instead: every panel is moved into a pane of its own with a
// button in the side panel's strip, and every plain button is moved into that
// strip itself, in the same groups and the same order it would have had here.
// The one that stays is ↺, built with `corner` (see button()): it resets the
// map, and a control about the map as a whole is looked for on the map — so it
// is the whole of the top-right corner, where the column used to begin.
//
// It went there in two steps, and the first one is worth remembering because
// it is the one that was wrong. The side panel first took a panel only when
// its 📌 was pressed, and left everything else on the map — which made the
// right-hand edge of the page two different places to look for the same kind
// of thing, with the pin deciding which one a given tool was in that day.
// Map display and Draw & measure were the complaint that started it: pinned in
// the corner they are a 19 rem column over the map, and beside it they are as
// tall and as wide as they need to be and cover nothing. That argument is not
// about the pin, and every tool in the corner has it. So they all go, pinned or
// not, and a pin means nothing there — its button is hidden in the side panel.
//
// It is opt-in per map, and one map opts in: MapChrome.dockInto(map, host).
// The other six keep the corner, because none of them has the side panel
// beside it. The host is asked, every time, whether it will take the controls
// right now (host.accepts), and while it says no they are this file's again:
// flyouts in the corner, with pins that dock them there, exactly as on the
// other six maps. The Stations map's host said no on a phone until a phone's
// side panel became a rail beside the map with its panes as drawers from it —
// the corner was the worst place for them there, two columns of 44 px buttons
// over a quarter of a map the width of the screen — and it says yes at every
// width now; the question stays the host's to answer. What the host is handed
// is the *element*, moved, never a copy: a plain button keeps the class its
// module finds it by (`.mn-map-3d`, …) and the listener MapChrome gave it, and
// a panel moves as its whole wrapper. Why the wrapper and nothing smaller:
// every rule in styles.css that shows, hides or pins a panel is written
// against `.mn-mapctl > .mn-mapctl-body`; Map display's listeners are bound on
// its `.mn-mapctl-content` and its ACMA block is that element's other child;
// and MapPolar and MapSites write into the content node they were handed at
// onMount. A wrapper moved whole keeps all of that, and a body or a content
// node moved on its own breaks some of it.
//
// ── And why the third state has to be "shut" ─────────────────────────────────
// The pin is the *only* way a panel stays on screen, and that is the contract
// rather than an implementation detail: a map is the one surface in this app
// where the content is the whole panel, so anything covering a corner of it
// without being asked to is in the way. Everything below that keeps a flyout
// open is therefore written to expire — hover ends when the pointer moves, the
// click toggle shuts what it can see, and the focus promotion fires only for
// focus the *keyboard* moved.
//
// That last clause is load-bearing, and it was missing. Clicking any control
// inside a panel focuses it, an ungated focusin promoted the panel to open-for-
// real on that focus, and so the ordinary act of using Draw & measure, Base map
// or Map display left its flyout on the map for good — three of them stacked
// over the corner, none of them asked for. The rule to hold to when editing
// this file: **a pointer gesture inside a panel must never leave state behind
// that outlives the pointer.** Only the pin and the icon may do that.

// ── The base-map set ─────────────────────────────────────────────────────────
// Fresh tile-layer instances for the shared base-map set. A Leaflet layer can
// only live on one map at a time, so every map gets its own instances. The
// first entry (OSM-Topo) is the default base layer; everything after it is
// there to be chosen, and an entry added here is on all seven maps at once.
//
// maxZoom is 19 on every layer whose host serves that far — capped there
// rather than at each host's own ceiling — because a Leaflet map takes its zoom
// limits from whichever base is on: a layer allowing 20 would let the operator
// zoom to somewhere the next base they picked could not follow them to, and the
// view would jump back. OSM-Topo's 17 is the exception, and is the host's.
function makeBaseLayers() {
  return {
    'OSM-Topo': L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      attribution: 'Map data: © OpenStreetMap contributors, SRTM | Style: © OpenTopoMap (CC-BY-SA)',
      maxZoom: 17,
    }),
    // The bare host, with no `{s}` for Leaflet to fill with a/b/c (#189). The
    // OSMF tile policy asks for exactly this URL and says the subdomain forms
    // "may be slower or withdrawn without notice" — on a base map that means
    // tiles that quietly stop arriving. Spreading tiles over a., b. and c. was
    // a way round HTTP/1.1's few connections per host; over HTTP/2 one host
    // already carries every tile at once, so the subdomains buy nothing and are
    // not an optimisation to put back. OSM-Topo above keeps its `{s}`: that is
    // OpenTopoMap's own published form, under a different policy.
    'OpenStreetMap': L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors', maxZoom: 19,
    }),
    // The labels credit covers the two Reference/* services that ride along
    // with the imagery (see the label layers in addBaseLayers) — they carry no
    // attribution of their own because they are only ever on when this is.
    'Satellite': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community | Labels © Esri, HERE, Garmin, © OpenStreetMap contributors',
      // Only z18 is asked for and stretched past it: over much of the bush
      // Esri has nothing at z19 and paints "Map data not yet available", and a
      // tile layer cannot fall back tile by tile. The State imagery that rides
      // along with this base (makeStateImagery) is the detail past z18.
      maxZoom: 19, maxNativeZoom: 18,
    }),
    // ── Dark ────────────────────────────────────────────────────────────────
    // Esri's Dark Gray Canvas, which is the genre's whole point: a base drawn
    // deliberately *badly* — no terrain, no landuse, no colour, roads reduced
    // to hairlines — so that whatever you put on top of it is the only thing
    // with any contrast in the frame. Here that is the network. A topo or
    // satellite base is dense and mid-toned edge to edge, so a white-ringed pin
    // and a white-cased link line are competing with the tiles the whole time;
    // on this one nothing else is bright and the pins and links are all there
    // is left to look at.
    //
    // The `mn-base-dark` class carries a CSS filter (styles.css) that takes
    // Esri's mid-grey the rest of the way to near-black. That is a real
    // requirement rather than taste — "mostly blackish" was the brief — and a
    // filter is the cheapest way to it: the alternative was a second tile host,
    // and the label layer that rides along with this base (see addBaseLayers)
    // must NOT be darkened with it or the names stop being readable, which a
    // filter on this layer alone gets for free.
    //
    // Why not CARTO's Dark Matter, the obvious first pick: as of 2026 the
    // keyless basemaps.cartocdn.com tiles come back stamped "API KEY REQUIRED"
    // across the middle. Verified, not assumed — with a browser Origin and
    // Referer, which changes nothing. Esri needs no key, already serves the
    // Satellite base and every label layer in addBaseLayers, and answers with
    // `access-control-allow-origin: *` the way the Map Generator's canvas
    // compositing needs — so this adds a base map without adding a host.
    'Dark': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community',
      // Esri's canvases stop at level 16 and answer every tile past it with
      // "Map data not yet available" across the middle, so 16 is asked for
      // and stretched past it, as Satellite's 18 is.
      className: 'mn-base-dark', maxZoom: 19, maxNativeZoom: 16,
    }),
    // ── Light ───────────────────────────────────────────────────────────────
    // Dark's daytime twin, and the Calm look's ground (looks.js): Esri's Light
    // Gray Canvas — no terrain, no landuse, roads and water in pale greys —
    // so that on a white page the network is the only thing on the map with
    // colour in it. Its names ride along like Dark's (Light_Gray_Reference,
    // addBaseLayers). Same host as Satellite and Dark, no key, the same
    // `access-control-allow-origin: *`.
    'Light': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community',
      maxZoom: 19, maxNativeZoom: 16,
    }),
    // Elevation was a fifth entry here until #186 and is an overlay now, on the
    // Stations map's Map display panel with an opacity slider — see the note at
    // the top of map-elevation.js. The ground and the place names are not
    // alternatives, which is the one thing a radio button cannot say.
  };
}

// Each State's own aerial program, tiled in Web Mercator, as fresh layers to
// lay over Esri's imagery (the Satellite base here, and the photo maps in
// field-photos.js): Queensland's LatestStateProgram (the cache
// digital-twin.js exports from — 10–20 cm in towns, Planet satellite where
// nothing was flown, to z20 nearly everywhere) and NSW's SIX Maps imagery (z20
// in towns, often z18 in the bush). Where a State has no tile at a zoom it
// answers 404, or a transparent PNG past its border, and Esri shows through.
// maxZoom is the caller's: a layer's maxZoom is a map's zoom limit (see above).
function makeStateImagery(opts = {}) {
  const Soft = softTileClass();
  return [
    { id: 'nsw', url: 'https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Imagery/MapServer/tile/{z}/{y}/{x}',
      bounds: [[-37.6, 140.9], [-28.1, 153.7]], attribution: 'Imagery © Spatial Services NSW', soft: true },
    { id: 'qld', url: 'https://spatial-img.information.qld.gov.au/arcgis/rest/services/Basemaps/LatestStateProgram_AllUsers/ImageServer/tile/{z}/{y}/{x}',
      bounds: [[-29.6, 137.6], [-8.9, 153.9]], attribution: 'Imagery © State of Queensland', soft: false },
  ].map(s => {
    const l = new Soft(s.url, { maxNativeZoom: 20, maxZoom: 19, minZoom: 6, ...opts, bounds: s.bounds, attribution: s.attribution,
      crossOrigin: s.soft ? 'anonymous' : false, hideSoft: s.soft });
    l.mnImagery = s.id;
    return l;
  });
}

// ── NSW's stretched tiles ────────────────────────────────────────────────────
// SIX Maps answers every level to 23, but where it holds nothing flown that
// close — most of the bush, past level 18 — it hands back the last real picture
// stretched and smoothed, a 200 OK like any other. Laid over Esri that mush
// replaced the sharp picture the operator had just been looking at, which read
// as the imagery "swapping to something blurry" at the next zoom. A tile from
// level 19 up is checked against its own parent: if it is the parent's quarter
// stretched (they differ by about 1 grey level in ten thousand pixels, where a
// genuinely flown tile differs by about 9) it adds nothing and is left
// invisible, so what is under it shows. Tiles that fail the check's own fetch
// are kept. Needs the host's CORS header, which it sends (`*`); a host that
// does not simply keeps every tile.
const SOFT_FROM_Z = 19;
const SOFT_MAX_DIFF = 3.5;
const softSeen = new Map();
let SoftTiles = null;
function softLoad(url) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = url;
  });
}
function softCheck(layer, coords, tile) {
  const key = `${coords.z}/${coords.x}/${coords.y}`;
  if (softSeen.has(key)) return Promise.resolve(softSeen.get(key));
  const parentUrl = L.Util.template(layer._url, { x: coords.x >> 1, y: coords.y >> 1, z: coords.z - 1 });
  return softLoad(parentUrl).then(parent => {
    const mk = () => { const c = document.createElement('canvas'); c.width = c.height = 256; return c.getContext('2d', { willReadFrequently: true }); };
    const a = mk(), b = mk();
    a.drawImage(tile, 0, 0, 256, 256);
    b.drawImage(parent, (coords.x & 1) * 128, (coords.y & 1) * 128, 128, 128, 0, 0, 256, 256);
    const da = a.getImageData(0, 0, 256, 256).data, db = b.getImageData(0, 0, 256, 256).data;
    let sum = 0, n = 0;
    for (let i = 0; i < da.length; i += 16) {   // every fourth pixel
      sum += Math.abs((da[i] + da[i + 1] + da[i + 2]) - (db[i] + db[i + 1] + db[i + 2])) / 3;
      n++;
    }
    const soft = n > 0 && sum / n < SOFT_MAX_DIFF;
    if (softSeen.size > 4000) softSeen.clear();
    softSeen.set(key, soft);
    return soft;
  });
}
function softTileClass() {
  if (SoftTiles) return SoftTiles;
  SoftTiles = L.TileLayer.extend({
    createTile(coords, done) {
      return L.TileLayer.prototype.createTile.call(this, coords, (err, tile) => {
        if (err || !this.options.hideSoft || coords.z < SOFT_FROM_Z) return done(err, tile);
        softCheck(this, coords, tile).then(
          soft => { tile.style.visibility = soft ? 'hidden' : ''; done(null, tile); },
          () => done(null, tile));
      });
    },
  });
  return SoftTiles;
}

// The place names Esri publishes for the three bases that carry none, as fresh
// layers keyed by base name — addBaseLayers says which and why. They draw in
// the map's `mnBaseLabels` pane, which the caller makes. Shared with the
// Stations map's minimap (map-mini.js), which offers the same names over the
// same bases.
function makeBaseLabels() {
  // The canvases' names stop where the canvases do (level 16 — makeBaseLayers)
  // and are stretched past it with them; Satellite's go on natively.
  const refLayer = svc => L.tileLayer(
    `https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`,
    { pane: 'mnBaseLabels', maxZoom: 19, ...(svc.startsWith('Canvas/') ? { maxNativeZoom: 16 } : {}) }
  );   // attribution rides on the base layer
  return {
    'Satellite': ['Reference/World_Boundaries_and_Places',
                  'Reference/World_Transportation'].map(refLayer),
    'Dark':      ['Canvas/World_Dark_Gray_Reference'].map(refLayer),
    'Light':     ['Canvas/World_Light_Gray_Reference'].map(refLayer),
  };
}

// Add the shared base-layer set to a map and give it the base-map controls.
//
// The picker was L.control.layers until #164, then a MapChrome panel of its own
// (🗺️ Base map) holding four radios. **It is not a choice of one any more.**
// Every base has a checkbox and an opacity slider, so bases stack and blend —
// Satellite at 40 % over OSM-Topo is contour lines on real ground cover, which
// no single base shows. The stack is the list: the first entry is drawn lowest
// and each one after it paints over it (tile-layer zIndex). Nothing has to be
// on; all five off is a blank sheet under the network, which is a legitimate
// thing to look at.
//
// Where the controls are drawn is the caller's business. The Stations map
// passes `{ panel: false }` and puts `map.mnBases.html()` at the top of its own
// 🗺️ Map display flyout (app.js, mapDisplayControlsHtml) — a second icon that
// was only ever "and also, underneath all that…" was one icon too many. Every
// other map has no Map display of its own, so it gets one here, under the same
// icon, id and title, holding just this section: one kind of control in the
// corner, and the same one on all seven maps.
//
// The mix is remembered (localStorage, `mn-base-maps`) and shared by every map
// — it is a preference about how this operator likes the ground to look, not
// about one map. A saved value that is a bare base name, the single-choice
// shape, is read as that base alone at full strength.
function addBaseLayers(map, opts = {}) {
  const layers  = makeBaseLayers();
  const names   = Object.keys(layers);
  const uid     = String(MapChrome.uid());   // ties this map's inputs to this map's layers
  const STORE   = 'mn-base-maps';

  // ── Names over the bases that have none ────────────────────────────────────
  // Three of the five bases arrive without place names on them and are near-
  // useless for orienting around a station that way: Satellite is bare imagery,
  // and the Dark and Light canvases are deliberately stripped. Esri publishes a matching
  // reference service for each, from the same host as the base itself, and
  // these ride along whenever their base is the chosen one — and only then.
  //
  // Satellite takes two: Boundaries_and_Places carries localities and place
  // names down to street level, Transportation carries roads with their names
  // and route shields. Both serve native tiles past our maxZoom of 19. Esri's
  // third reference service, World_Reference_Overlay, was tried and rejected:
  // it repeats the place names and roads these two already draw (misregistered
  // doubles read as a bug), its tiles stop at level 13 and go blank over
  // Australia from about level 9 anyway. River names are already better served
  // on the Stations map by the Waterways overlay (map-rivers.js), which labels
  // every named river in view and draws above these tiles.
  //
  // Dark takes the one built for it, Dark_Gray_Reference, and Light its own,
  // Light_Gray_Reference: Dark's are pale names and
  // hairline boundaries drawn for exactly this base. It is a separate layer
  // rather than the labelled variant of the base because the base is passed
  // through a darkening filter (makeBaseLayers) and the labels must not be —
  // they are the one thing on that map besides the network meant to be read.
  //
  // They live in their own pane just above Leaflet's tilePane (200) so they
  // cover the base but stay under every overlay — the overlay budget
  // (map-survey.js) starts at mnContours' 335. They are on whenever their base
  // is showing, at their base's opacity: a Satellite blended in at 30 % should
  // not bring its names in at full strength over somebody else's.
  if (!map.getPane('mnBaseLabels')) {
    map.createPane('mnBaseLabels').style.zIndex = 250;
  }
  // Satellite also takes the State imagery (makeStateImagery), in the base's
  // own pane and added after it, so it paints over Esri and under the names.
  const labels = makeBaseLabels();
  const companions = {
    'Satellite': [...makeStateImagery(), ...labels['Satellite']],
    'Dark':      labels['Dark'],
    'Light':     labels['Light'],
  };
  // ── What is on, and how strongly ───────────────────────────────────────────
  // { name: { on, op } }, op 0–1. The default is the one the radios had: the
  // first base on at full strength and the rest off — except under the Calm
  // look (looks.js) and Tiles, whose default is Light, or Dark in the dark
  // theme: a pale sheet glaring out of a dark page is the opposite of calm.
  // Instrument's is Dark in any theme, the ground its health-coloured pins
  // were drawn on; Signs' is the street map, the most contrast a base has,
  // or Dark in the dark theme. Every read is guarded — private browsing, a
  // full quota or a hand-edited value must still give a map.
  // No prototype: a name from a shared link such as 'constructor' must not count.
  const pick = Object.create(null);
  const dark = state.theme === 'dark';
  const first = { instrument: 'Dark', signs: dark ? 'Dark' : 'OpenStreetMap' }[state.look]
             || (dark ? 'Dark' : 'Light');
  for (const n of names) pick[n] = { on: n === first, op: 1 };
  // …and in what order, bottom first. Reorderable (drag the ⠿ grip, or arrow
  // keys on it), saved beside the mix as `_order`. A saved order is taken for
  // the names it knows and anything it does not mention keeps its default
  // place after them, so a base added to makeBaseLayers() later still shows.
  let order = names.slice();
  (() => {
    let raw = null;
    try { raw = localStorage.getItem(STORE); } catch (_) { return; }
    if (!raw) return;
    let saved;
    try { saved = JSON.parse(raw); } catch (_) { saved = raw; }
    if (typeof saved === 'string') {              // the old single choice
      if (pick[saved]) for (const n of names) pick[n] = { on: n === saved, op: 1 };
      return;
    }
    if (!saved || typeof saved !== 'object') return;
    if (Array.isArray(saved._order)) {
      const known = [...new Set(saved._order.filter(n => pick[n]))];
      order = [...known, ...names.filter(n => !known.includes(n))];
    }
    for (const n of names) {
      const s = saved[n];
      if (!s || typeof s !== 'object') continue;
      pick[n].on = !!s.on;
      const op = Number(s.op);
      if (Number.isFinite(op)) pick[n].op = Math.max(0, Math.min(1, op));
    }
  })();
  const save = () => {
    try { localStorage.setItem(STORE, JSON.stringify({ ...pick, _order: order })); }
    catch (_) { /* the mix still works for this session */ }
  };

  // Stacking order is list order, stated rather than left to the order the
  // layers happen to be added in — ticking OSM-Topo back on after Satellite
  // must put it back *under* Satellite. The name layers follow their base's
  // place, so a Dark laid over Satellite brings its names over Satellite's.
  function restack() {
    order.forEach((n, i) => {
      layers[n].setZIndex(i + 1);
      for (const c of companions[n] || []) c.setZIndex(i + 1);
    });
  }
  restack();

  // A base at 0 % is ticked but not fetched: it keeps its place in the mix
  // without costing a tile request for pixels nobody can see.
  const showing = n => pick[n].on && pick[n].op > 0;
  // Which aerial photos ride over Satellite: Auto lays each State's program
  // over Esri where it has one (NSW's stretched tiles left out — makeStateImagery),
  // the others pin it to one source. Kept on this device, shared by every map.
  const IMG_KEY = 'mn-imagery-source';
  const IMAGERY = [
    { id: 'auto', label: 'Auto', say: 'Esri everywhere, with each State\u2019s own aerial photos over it where it has them (NSW, Queensland). NSW tiles that are only a stretched copy of a lower zoom are left out, so the sharper picture underneath shows.' },
    { id: 'esri', label: 'Esri only', say: 'Only Esri\u2019s world imagery, with no State photos over it.' },
    { id: 'nsw', label: 'NSW (SIX Maps)', say: 'Spatial Services NSW\u2019s aerial photos over Esri, every tile as NSW serves it, including the stretched ones past about zoom 18 in the bush.' },
    { id: 'qld', label: 'Queensland', say: 'The Queensland Government\u2019s latest aerial and satellite program over Esri.' },
  ];
  let imagery = 'auto';
  try { const v = localStorage.getItem(IMG_KEY); if (IMAGERY.some(o => o.id === v)) imagery = v; } catch (_) { /* private browsing: Auto */ }
  for (const l of companions.Satellite || []) if (l.mnImagery === 'nsw') l.options.hideSoft = imagery !== 'nsw';
  const allows = l => !l.mnImagery || imagery === 'auto' || imagery === l.mnImagery;
  function sync(n) {
    for (const l of [layers[n], ...(companions[n] || [])]) {
      if (showing(n) && allows(l)) { l.setOpacity(pick[n].op); if (!map.hasLayer(l)) l.addTo(map); }
      else if (map.hasLayer(l)) map.removeLayer(l);
    }
  }
  function setImagery(id) {
    if (!IMAGERY.some(o => o.id === id) || id === imagery) return false;
    imagery = id;
    try { localStorage.setItem(IMG_KEY, id); } catch (_) { /* kept for this visit only */ }
    for (const l of companions.Satellite || []) {
      if (!l.mnImagery) continue;
      l.options.hideSoft = l.mnImagery === 'nsw' && imagery !== 'nsw';
      if (map.hasLayer(l)) l.redraw();
    }
    sync('Satellite');
    map.fire('mnimagerychange', { source: imagery });
    return true;
  }

  // Which base this map is "on", published on the map itself as mnBaseName.
  // Map3D needs one name because the 3-D view drapes a single raster over the
  // terrain (map-3d.js); with several blended, the fair answer is the one that
  // dominates the picture — the most opaque, and the upper of two equals.
  // Null when nothing is showing, which Map3D reads as its own fallback.
  function lead() {
    let best = null;
    for (const n of order) if (showing(n) && (!best || pick[n].op >= pick[best].op)) best = n;
    return best;
  }
  function publish() {
    const was = map.mnBaseName;
    map.mnBaseName = lead();
    map.fire('mnbasemix');
    // Only said when the answer moved: a slider drag is dozens of input
    // events, and each baseChanged() replaces the 3-D view's raster source (a
    // no-op unless 3-D is actually open).
    if (map.mnBaseName === was) return;
    if (typeof Map3D !== 'undefined') Map3D.baseChanged();
    // …and to anything else drawing "the base this map is on": the Stations
    // map's minimap, when it is set to match (map-mini.js).
    map.fire('mnbasechange');
  }

  for (const n of names) sync(n);
  map.mnBaseName = lead();

  // ── The controls ───────────────────────────────────────────────────────────
  // One row per base — checkbox, slider, readout — under a heading, as a flat
  // run of elements: Map display's Find box filters its panel row by row off
  // the direct children of #map-display-block (app.js, mapDisplayRows), and
  // this markup is emitted straight into that list. The slider is disabled
  // while its base is off, the way Link opacity is while links are.
  const pct = n => Math.round(pick[n].op * 100);
  function html() {
    return `<div class="map-display-h">Base maps</div>` + order.map(n => `
      <div class="mn-base-row${pick[n].on ? '' : ' is-off'}" data-base-row="${escAttr(n)}">
        <button type="button" class="mn-base-grip" data-base-map="${uid}" data-base="${escAttr(n)}"
                aria-label="Move ${escAttr(n)} — arrow keys up or down, or drag"
                title="Drag to change the stacking order (or focus and use the arrow keys)">⠿</button>
        <label class="filter-check">
          <input type="checkbox" data-base-map="${uid}" data-base="${escAttr(n)}" ${pick[n].on ? 'checked' : ''}>
          ${esc(n)}
        </label>
        <input type="range" min="0" max="100" step="5" value="${pct(n)}"
               data-base-map="${uid}" data-base="${escAttr(n)}"
               aria-label="${escAttr(n)} opacity" aria-valuetext="${pct(n)} per cent"
               ${pick[n].on ? '' : 'disabled'}>
        <span class="mn-base-val" aria-hidden="true">${pct(n)}%</span>
      </div>`).join('') +
      `<p class="filter-note">Tick more than one to blend them — each is drawn
         over the ones listed above it, at its own opacity. Drag a ⠿ grip to
         change the order. Satellite and Dark
         carry place &amp; road names; Dark strips the ground to near-black so
         the pins and links are the only thing left with any contrast.</p>`;
  }

  // Real listeners rather than inline handlers — `layers` is this map's own set
  // and there is no global to reach it through — delegated from `el`, because
  // the Stations map re-renders its Map display block wholesale and a listener
  // on an input would die with the input. `data-base-map` keeps two maps'
  // controls apart should two ever share a container.
  function bind(el) {
    const which = e => {
      const t = e.target;
      return t && t.dataset && t.dataset.baseMap === uid && pick[t.dataset.base] ? t.dataset.base : null;
    };
    const changed = n => { sync(n); publish(); save(); };
    el.addEventListener('change', e => {
      const n = which(e);
      if (!n || e.target.type !== 'checkbox') return;
      pick[n].on = e.target.checked;
      const row = e.target.closest('.mn-base-row');
      if (row) {
        row.classList.toggle('is-off', !pick[n].on);
        const r = row.querySelector('input[type="range"]');
        if (r) r.disabled = !pick[n].on;
      }
      changed(n);
    });
    // `input`, not `change`: the blend is the thing being judged, so it has to
    // move under the thumb rather than when the thumb is let go.
    // ── Reordering ───────────────────────────────────────────────────────────
    // Pointer events on the grip rather than HTML5 drag-and-drop, which never
    // fires for a finger. The row moves in the DOM as the pointer crosses the
    // middle of a neighbour, so what is dragged is what lands; the stack is
    // committed on release. The rows are direct children of the host block
    // (Map display's Find box depends on that), so they move among themselves
    // and never past the heading or the note.
    const rowsIn = box => [...box.querySelectorAll(':scope > .mn-base-row')];
    // The rows are one card in Map display, its top and bottom edges drawn on
    // whichever rows are first and last (app.js, markMapDisplayCards); a row
    // moved in place takes its edge with it until the card is marked again.
    const remark = box => {
      if (box.id === 'map-display-block' && typeof markMapDisplayCards === 'function') markMapDisplayCards(box);
    };
    function commit(box, focusName) {
      remark(box);
      const next = rowsIn(box).map(r => r.dataset.baseRow).filter(n => pick[n]);
      if (next.length !== order.length || next.every((n, i) => n === order[i])) return;
      order = next;
      restack(); publish(); save();
      if (focusName) {
        const g = box.querySelector(`.mn-base-grip[data-base="${CSS.escape(focusName)}"]`);
        if (g) g.focus();
      }
    }
    el.addEventListener('keydown', e => {
      const g = e.target.closest && e.target.closest('.mn-base-grip');
      if (!g || g.dataset.baseMap !== uid) return;
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const row = g.closest('.mn-base-row'), box = row.parentNode;
      const rows = rowsIn(box), i = rows.indexOf(row);
      const j = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (j < 0 || j >= rows.length) return;
      if (j < i) box.insertBefore(row, rows[j]);
      else box.insertBefore(row, rows[j].nextSibling);
      commit(box, g.dataset.base);
    });
    el.addEventListener('pointerdown', e => {
      const g = e.target.closest && e.target.closest('.mn-base-grip');
      if (!g || g.dataset.baseMap !== uid || e.button !== 0) return;
      e.preventDefault();
      const row = g.closest('.mn-base-row'), box = row.parentNode;
      // Listened for on the window, not captured on the grip: moving the row
      // re-inserts the grip, and re-insertion drops a pointer capture.
      row.classList.add('is-dragging');
      const move = ev => {
        if (ev.pointerId !== e.pointerId) return;
        for (const r of rowsIn(box)) {
          if (r === row) continue;
          const b = r.getBoundingClientRect(), mid = b.top + b.height / 2;
          const above = row.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_PRECEDING;
          if (above && ev.clientY < mid) { box.insertBefore(row, r); break; }
          if (!above && ev.clientY > mid) box.insertBefore(row, r.nextSibling);
        }
        remark(box);
      };
      const up = ev => {
        if (ev.pointerId !== e.pointerId) return;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        row.classList.remove('is-dragging');
        commit(box);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    el.addEventListener('input', e => {
      const n = which(e);
      if (!n || e.target.type !== 'range') return;
      const v = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
      pick[n].op = v / 100;
      e.target.setAttribute('aria-valuetext', `${v} per cent`);
      const out = e.target.parentNode.querySelector('.mn-base-val');
      if (out) out.textContent = `${v}%`;
      changed(n);
    });
  }

  // ── Setting the mix from code (Views, map-views.js) ────────────────────────
  // A view says "Satellite" and means the ground should be Satellite, so it
  // needs to set the whole mix at once — which until Views only a person at
  // the rows could do. `mix` is { name: op } with op 0–1 (a number above 0 is
  // that base on at that strength, 0 or below is that base off), or the
  // { name: { on, op } } shape mix() hands out, so a mix read back is a mix
  // that can be put back; a name it leaves out is turned off, keeping its
  // slider where it was. `nextOrder` (or the `_order` the stored shape
  // carries) restacks, by mix order()'s rule: the names it knows, then the
  // rest where they were. A mix naming no base this map has changes nothing
  // — an empty map is never what anybody asked for.
  //
  // It goes the way a person's change does — sync, restack, publish, save —
  // and the rows on screen are put right in place: checkbox, slider, readout,
  // the off look and the order, so an open panel says what the map now shows
  // without waiting for its next render. True when anything changed.
  function set(mix, nextOrder) {
    if (!mix || typeof mix !== 'object') return false;
    const known = names.filter(n => Object.prototype.hasOwnProperty.call(mix, n));
    if (!known.length) return false;
    const clamp01 = v => Math.max(0, Math.min(1, v));
    let changed = false;
    for (const n of names) {
      const v = mix[n];
      let on = false, op = pick[n].op;
      if (typeof v === 'number' && Number.isFinite(v)) {
        on = v > 0;
        if (on) op = clamp01(v);
      } else if (v && typeof v === 'object') {
        on = !!v.on;
        const o = Number(v.op);
        if (Number.isFinite(o)) op = clamp01(o);
      }
      if (pick[n].on !== on || pick[n].op !== op) {
        pick[n] = { on, op };
        changed = true;
      }
    }
    const want = Array.isArray(nextOrder) ? nextOrder : (Array.isArray(mix._order) ? mix._order : null);
    let restacked = false;
    if (want) {
      const head = [...new Set(want.filter(n => pick[n]))];
      const next = [...head, ...order.filter(n => !head.includes(n))];
      if (next.some((n, i) => n !== order[i])) { order = next; restacked = true; }
    }
    if (!changed && !restacked) return false;
    for (const n of names) sync(n);
    if (restacked) restack();
    publish();
    save();
    showRows();
    return true;
  }

  // The rows of this map's controls wherever they are mounted (Map display on
  // the Stations map, the 🗺️ panel on the others), brought to the mix.
  function showRows() {
    if (typeof document === 'undefined') return;
    const boxes = new Set();
    for (const row of document.querySelectorAll('.mn-base-row')) {
      const box = row.querySelector(`input[type="checkbox"][data-base-map="${uid}"]`);
      const n = box && box.dataset.base;
      if (!n || !pick[n]) continue;
      box.checked = pick[n].on;
      row.classList.toggle('is-off', !pick[n].on);
      const r = row.querySelector('input[type="range"]');
      if (r) {
        r.value = String(pct(n));
        r.disabled = !pick[n].on;
        r.setAttribute('aria-valuetext', `${pct(n)} per cent`);
      }
      const out = row.querySelector('.mn-base-val');
      if (out) out.textContent = `${pct(n)}%`;
      if (row.parentNode) boxes.add(row.parentNode);
    }
    // The order: the rows are one contiguous run among the host's children,
    // so each is put back, in order, before whatever followed the run.
    for (const box of boxes) {
      const rows = [...box.querySelectorAll(':scope > .mn-base-row')]
        .filter(r => r.querySelector(`[data-base-map="${uid}"]`));
      if (rows.length < 2) continue;
      const now = rows.map(r => r.dataset.baseRow);
      if (now.length === order.length && now.every((n, i) => n === order[i])) continue;
      const after = rows[rows.length - 1].nextSibling;
      for (const n of order) {
        const r = rows.find(x => x.dataset.baseRow === n);
        if (r) box.insertBefore(r, after);
      }
      if (box.id === 'map-display-block' && typeof markMapDisplayCards === 'function') markMapDisplayCards(box);
    }
  }

  // What a host panel needs, and what a check can read back without scraping
  // the tile panes: a copy of the mix, never the live object. `set` is the one
  // way in from code (above).
  map.mnBases = { imagery: { get: () => imagery, set: setImagery, options: () => IMAGERY.map(o => ({ ...o })) }, html, bind, mix: () => JSON.parse(JSON.stringify(pick)), order: () => order.slice(), set };

  // First in the corner, and first in the group about what the map shows:
  // every other icon in that group is a way of drawing something *over* this.
  if (opts.panel !== false) {
    MapChrome.panel(map, {
      id: 'display', icon: '🗺️', title: 'Layers',
      group: 'show', order: 10,
      html, onMount: bind,
    });
  }
  // The credit line, off the map and under it. Every map calls addBaseLayers,
  // so every map gets it — which is the point (see mapAttributionBelow).
  mapAttributionBelow(map);
  // …and how tall a flyout in its corner may be, for the same reason.
  trackMapHeight(map);
  return layers;
}

// Publish the map's own height to its container as --mn-map-h, so a control
// drawn *inside* the map can be capped against the map rather than against the
// viewport (styles.css, .mn-mapctl-content).
//
// The caps were vh figures — 42vh for a flyout — and a vh figure is only ever
// right for one of the shapes this map takes. The Stations map is min(62vh,
// 720px) in the page, 52dvh on a phone, the full window in full screen and a
// column's worth beside the station list in the side-by-side split, and a panel
// capped at 42vh is a panel with room to spare in two of those and its last
// control cut off by the map's edge in the others. The map knows its own
// height; this is how the stylesheet gets to read it.
function trackMapHeight(map) {
  const el = map.getContainer();
  const sync = () => {
    const h = el.clientHeight;
    if (h > 0) el.style.setProperty('--mn-map-h', `${h}px`);
  };
  map.on('resize', sync);
  sync();
}

// ── The credit line, under the map instead of on it ──────────────────────────
//
// Leaflet puts the attribution control in the map's bottom-right corner, where
// it is a floating box *over* the map — and on this app's maps it is not a
// short one: the Stations map credits four base services, the drainage basins,
// the maintenance hubs, the wind regions and OpenStreetMap, which wraps to two
// full-width lines across the foot of the map.
//
// Anything else that wants the bottom of a map is then underneath it. That is
// how it was found — the move-pin panel's Save and Cancel buttons sit bottom
// left and the credit line was covering them — but the move-pin panel is not
// the problem, it is the first thing to want that corner. A control in a map
// corner is a control an operator is meant to be able to press, and a credit
// line that must always be on screen will always be in the way of one.
//
// So the credit line leaves the map. The control itself stays exactly as it
// is — Leaflet collects attributions from layers as they are added and removed
// and writes them into `_container`, and none of that cares where in the
// document that container sits — and only the container is re-parented, into a
// strip immediately below the map. The credits stay live, stay complete, stay
// attached to the map they describe, and stop covering it.
//
// Called from addBaseLayers, so it applies to all seven maps without any of
// them asking, and to whatever map is written next.
function mapAttributionBelow(map) {
  const ctrl  = map && map.attributionControl;
  const mapEl = map && map.getContainer && map.getContainer();
  const box   = ctrl && ctrl.getContainer && ctrl.getContainer();
  if (!ctrl || !mapEl || !box || !mapEl.parentNode) return null;
  // One strip per map, reused across rebuilds: initMap() tears the Stations
  // map down and builds another on every render of the tab, and a strip per
  // build would stack empty boxes under the map for the life of the page.
  //
  // "Below the map" means below everything drawn over the map, not just below
  // the map element: the Stations map wraps its container and its on-map cards
  // in a stage (.mn-map-stage) precisely so that the cards can be positioned
  // against the map's own rectangle, and a credit line inside that stage would
  // put it back inside the box the cards measure themselves against. Every
  // other map in the app has no stage and no cards, and the strip goes directly
  // under the container.
  const after = (mapEl.closest && mapEl.closest('.mn-map-stage')) || mapEl;
  let strip = after.nextElementSibling;
  if (!strip || !strip.classList.contains('mn-map-attrib')) {
    strip = document.createElement('div');
    strip.className = 'mn-map-attrib';
    after.parentNode.insertBefore(strip, after.nextSibling);
    strip.addEventListener('click', mapAttributionTap);
    strip.addEventListener('focusin', mapAttributionResized);
    strip.addEventListener('focusout', mapAttributionResized);
  }
  strip.textContent = '';
  // The 3-D view's credits, if they were in it, went with the text; it puts
  // them back as it is attached to the new map (map-3d.js, creditBelow).
  strip.classList.remove('has-3d');
  strip.appendChild(box);
  return strip;
}

// On a phone the credit line is one line with an ellipsis (styles.css), and a
// tap on it lays the whole of it out — or folds it back. A tap on one of its
// links while it is cut short opens it rather than following a link the eye
// could only half read; once it is open the links are links. Anywhere the line
// is not cut short — every window wider than a phone, where it wraps — a tap
// does nothing but what the link under it does.
//
// While the 3-D view is up the line is its credits instead (map-3d.js,
// creditBelow), and the one it carries is the one a tap reads.
function mapAttributionTap(e) {
  const strip = e.currentTarget;
  const line = (strip.classList.contains('has-3d') && strip.querySelector('.mn-map3d-credit'))
    || strip.querySelector('.leaflet-control-attribution');
  const open = strip.classList.contains('is-open');
  if (!open && !(line && line.scrollWidth > line.clientWidth + 1)) return;
  if (open && e.target.closest && e.target.closest('a')) return;
  e.preventDefault();
  strip.classList.toggle('is-open', !open);
  mapAttributionResized();
}

// The line laid out in full, or folded back — by a tap, or by focus reaching
// one of its links (styles.css) — is a line of a different height, and on a
// phone's Stations tab it shares a column of fixed height with the map, so the
// map's foot moves with it. Leaflet only watches the window, and a map left
// measured at its old height takes every tap half the difference away from
// where it was aimed. Everywhere else the map's size does not change, and
// Leaflet's own check makes this nothing.
function mapAttributionResized() {
  if (typeof invalidateMapSizes === 'function') invalidateMapSizes(0);
}

// ── The on-map panel ─────────────────────────────────────────────────────────
const MapChrome = (function () {
  // One key holding the pinned set, rather than a key per panel: it is one
  // preference — "which of these do I keep open" — and it is read as a set.
  const STORE = 'mn-map-panels';
  let seq = 0;

  // Where each control came from — its map, the options it was built with and
  // whether it is a panel or a plain button — so that one moved out of its
  // corner can be put back in the same slot. The group and order used to live
  // only on the corner's own elements, and a control that has left the corner
  // no longer knows either.
  const homes = new WeakMap();   // panel wrapper or button → { map, opts, kind, built }

  // ── The corner, and why it is one control now (#192) ─────────────────────
  // Eleven icons had accumulated in the Stations map's top-right corner, each
  // one its own Leaflet control carrying Leaflet's own 10 px margin: a 500-pixel
  // column of identical buttons down the side of a map that is 720 px tall at
  // its tallest. Nothing in it said which of them were about what the map
  // *shows*, which were tools you point *at* it, which were about how much
  // screen it gets, and which single one throws your work away — and the two
  // that are the same feature, the ⛰️ that tilts the map and the ⛰️ that
  // carries the tilt's own settings, were four buttons apart with nothing to
  // say they were related at all.
  //
  // So the corner is **one control holding ordered groups** rather than N
  // controls in whatever order the modules happened to attach. Three things
  // follow, and all three are the point:
  //
  //   **The order is declared.** An icon states which group it is in and where
  //   in it, so addBaseLayers (before), stationsMapPanels (next) and
  //   MapPolar.attach (well after) produce the same column whatever order they
  //   run in — and whoever adds the twelfth icon picks a meaning rather than a
  //   position in a list they cannot see.
  //
  //   **The spacing can say something.** Icons inside a group sit 3 px apart;
  //   the groups are separated by a gap and a hairline (styles.css). The column
  //   reads as five short clusters instead of eleven equal buttons, and it is
  //   ~35 px shorter than the stack it replaced with everything shut — and a
  //   great deal shorter than it on a phone, where the icons are 44 px and the
  //   old column was 200 px taller than the map it was drawn on.
  //
  //   **The grouping is not only pixels.** Each group is a labelled ARIA group,
  //   so a screen reader is told "3-D view" where a sighted operator is shown a
  //   hairline. A separator that existed only in the stylesheet would have made
  //   the corner prettier and no more navigable.
  //
  // The group names are the five questions the corner answers. `show` is what
  // is drawn and how to read it; `tools` is what you arm and point at the map;
  // `3d` is the mode and its camera; `screen` is how much of the page this map
  // is being given; `reset` is the one that takes something away, last, for the
  // reason it has always been last (app.js).
  const GROUPS = {
    show:   'What the map shows',
    tools:  'Tools',
    '3d':   '3-D view',
    screen: 'Screen',
    reset:  'Reset',
  };
  const ORDER = Object.keys(GROUPS);

  // Write the pinned set back, as a comma list.
  function persist() {
    try { localStorage.setItem(STORE, [...state.mapPanelsPinned].join(',')); }
    catch (e) { /* private browsing, a full quota — the pin still works this session */ }
  }

  // The one Leaflet control per map corner that every icon is put inside.
  // Made on first use, so a map that only ever calls addBaseLayers gets a bar
  // with one group in it and nothing else changes for the other six maps.
  function bar(map, position) {
    const bars = map._mnBars || (map._mnBars = {});
    if (bars[position]) return bars[position];
    const ctl = L.control({ position });
    ctl.onAdd = () => {
      const el = L.DomUtil.create('div', 'mn-mapbar');
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', 'Map controls');
      // Once, for the whole column, rather than once per icon: a click
      // anywhere in here is a click on a control and the map underneath must
      // not also take it, and a scroll over a long flyout must not zoom.
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
      return el;
    };
    ctl.addTo(map);
    bars[position] = ctl.getContainer();
    return bars[position];
  }

  // The group inside that bar, made on first use and inserted in ORDER's order
  // however late the module asking for it attaches.
  function slot(map, opts) {
    const el   = bar(map, opts.position || 'topright');
    const name = GROUPS[opts.group] ? opts.group : 'tools';
    const rank = ORDER.indexOf(name);
    let g = el.querySelector(`.mn-mapbar-group[data-group="${name}"]`);
    if (!g) {
      g = L.DomUtil.create('div', 'mn-mapbar-group');
      g.dataset.group = name;
      g.dataset.rank  = String(rank);
      g.setAttribute('role', 'group');
      g.setAttribute('aria-label', GROUPS[name]);
      el.insertBefore(g, [...el.children].find(c => Number(c.dataset.rank) > rank) || null);
    }
    return g;
  }

  // …and the icon's place within it. The same rule one level down and for the
  // same reason: `order` is a number the caller states rather than the moment
  // it happened to call. Gaps of ten, so an icon can be put between two others
  // without renumbering them.
  function place(map, el, opts) {
    const g = slot(map, opts);
    const n = Number(opts.order) || 0;
    el.dataset.order = String(n);
    // Two icons that are one control — the ⛰️ mode and the caret that opens
    // its settings. The stylesheet joins anything carrying the same pair name
    // into a single button with a split bottom; nothing here needs to know
    // which two they are.
    if (opts.pair) el.dataset.pair = opts.pair;
    g.insertBefore(el, [...g.children].find(c => Number(c.dataset.order) > n) || null);
    return el;
  }

  // Which group a control is in, and that group's place in the column — for
  // anything outside the corner that has to put controls in the same order and
  // the same clusters: the side panel's strip.
  function groupOf(opts) {
    return GROUPS[opts.group] ? opts.group : 'tools';
  }

  // A plain button's name for a host, which has to tell one from another
  // across a rebuild of the map (a new element, the same button). Its class
  // is what its own module finds it by, so it is what the host keys it by too.
  function buttonId(opts) {
    return opts.id || String(opts.className || '').trim().split(/\s+/)[0] || '';
  }

  // Everything a host is told about one control: what it is, what to call it
  // and where it stood in the corner, so that it can stand in the same place
  // among the host's own.
  function describe(el, home) {
    const opts  = home.opts;
    const group = groupOf(opts);
    return {
      kind:  home.kind,
      id:    home.kind === 'panel' ? el.dataset.panel : buttonId(opts),
      title: opts.title || '',
      // What a button of the host's own should be called. A panel's btnLabel
      // exists because its icon is not a picture of it (the 3-D caret), and a
      // button in the host's strip is no more a picture of it than the caret.
      label: opts.btnLabel || opts.title || '',
      // …and the short name it wears beside its icon in the host's strip.
      name:  opts.name || opts.title || '',
      icon:  opts.dockIcon || opts.icon,
      group, groupLabel: GROUPS[group], rank: ORDER.indexOf(group),
      order: Number(opts.order) || 0,
      // …and whether the host's strip gives it a button at all (see panel()).
      strip: opts.strip !== false,
      // What the host's rail asks of a tool (app.js, syncDockLive and
      // clearStationsMapMarks): whether it has something on, and how to take
      // it all off. Both optional (see panel()).
      live: typeof opts.live === 'function' ? opts.live : null,
      clear: typeof opts.clear === 'function' ? opts.clear : null,
    };
  }

  // Put one control where its map says it belongs: in the corner, or with the
  // map's host (dockInto). Called when it is built — which is also how a
  // control on a map with no host gets into the corner in the first place —
  // from apply() whenever a panel's state changes, and from redock() when what
  // the host will take has changed. For six maps of the seven there is no host,
  // and this only ever does the first of those.
  //
  // Moving a node blurs whatever inside it had focus, so this returns where
  // focus should go back to, for the caller to put it once the classes agree
  // with the move. Only when focus was inside the control, or on the host's
  // own button for it, to begin with: a control moved because a window was
  // resized must not pull focus to a map somebody is not looking at.
  //
  //   into the host   the same element — unless it was the panel's icon, which
  //                   the side panel hides because it has a button of its own
  //                   for the panel, and then the host says where instead
  //   back again      the same element, and a panel somebody was *inside*
  //                   comes back open for real, or the control they were in
  //                   would be in a shut flyout. Focus on the host's button for
  //                   a panel goes to that panel's icon — or to its pin, when
  //                   it is pinned and docked in the corner with its icon hidden
  function relocate(el) {
    const home = homes.get(el);
    if (!home) return null;
    const host = hostOf(el);
    // A control built to stay on the map (opts.corner) is never offered: it
    // is in the corner whatever the host would take.
    const want = !!(host && !home.opts.corner && host.accepts());
    const docked = el.classList.contains('is-docked');
    if (!want && !docked && !el.parentNode) { place(home.map, el, home.opts); return null; }
    if (want === docked) return null;
    const active = document.activeElement;
    const had = active && active !== document.body && el.contains(active) ? active : null;
    const info = { ...describe(el, home), focused: had };
    const panel = home.kind === 'panel';
    if (want) {
      // Neither of these means anything off the map, and either would come
      // back with it: a panel that returns from the side panel returns shut,
      // unless somebody is in it.
      if (panel) el.classList.remove('is-open', 'is-shut');
      el.classList.add('is-docked');
      if (home.after) el.appendChild(home.after);
      const to = host.adopt(el, { ...info, reason: home.built ? 'back' : 'build' });
      return to || had;
    }
    el.classList.remove('is-docked');
    // Coming back shut is the rule both ways, and it has to be written on the
    // way back too: a pane that was clicked or tabbed into picked up is-open
    // from the focusin promotion (now skipped while docked, below, but a panel
    // docked before that guard existed could still carry it), and it would
    // otherwise come back to the corner as an open flyout over the map that
    // nobody asked for. `had` puts is-open back for the one case that wants it.
    if (panel) el.classList.remove('is-open', 'is-shut');
    if (home.after) home.content.appendChild(home.after);
    const tabHad = !!host.release(el, info);
    place(home.map, el, home.opts);
    if (!panel) return had;
    const pinned = state.mapPanelsPinned.has(el.dataset.panel);
    if (had) {
      if (!pinned) el.classList.add('is-open');
      return had;
    }
    return tabHad ? el.querySelector(pinned ? '.mn-mapctl-pin' : '.mn-mapctl-btn') : null;
  }

  // Push a panel's open/pinned state onto its DOM, and the panel to where its
  // map says it goes. Called on build and again whenever either changes, so
  // the classes, aria-expanded, aria-pressed and the panel's place never drift
  // apart from each other.
  //
  // The pin is only ever *seen* in the corner. The side panel hides it
  // (styles.css), because a pane is already a panel that stays open and a pin
  // there would be a button that changed nothing anyone could see — so what it
  // says is what it does in the corner, whichever of the two it is in now.
  function apply(wrap) {
    const refocus = relocate(wrap);
    const id     = wrap.dataset.panel;
    const pinned = state.mapPanelsPinned.has(id);
    const open   = wrap.classList.contains('is-open');
    const btn    = wrap.querySelector('.mn-mapctl-btn');
    const pin    = wrap.querySelector('.mn-mapctl-pin');
    wrap.classList.toggle('is-pinned', pinned);
    if (btn) btn.setAttribute('aria-expanded', String(open || pinned));
    if (pin) {
      pin.setAttribute('aria-pressed', String(pinned));
      pin.title = pinned ? 'Unpin — collapse to its icon again' : 'Keep this panel open';
      pin.setAttribute('aria-label', pinned ? 'Unpin this panel' : 'Keep this panel open');
    }
    if (refocus && document.contains(refocus)) refocus.focus({ preventScroll: true });
  }

  // One control of either kind to where it belongs, and focus with it. A plain
  // button has no state of its own for apply() to write, only a place.
  function settle(el) {
    const home = homes.get(el);
    if (!home) return;
    if (home.kind === 'panel') { apply(el); return; }
    const refocus = relocate(el);
    if (refocus && document.contains(refocus)) refocus.focus({ preventScroll: true });
  }

  // The host that takes this control's map's corner, if the map has one.
  function hostOf(el) {
    const home = homes.get(el);
    return home && home.map && home.map._mnDockHost ? home.map._mnDockHost : null;
  }

  // Is this control on screen *because the pointer is on it*? Asked before the
  // click handler decides which way to toggle, and gated on the same media
  // query the hover rule in styles.css is gated on — a touch screen reports a
  // stale `:hover` on whatever was tapped last, and reading that would have the
  // first tap on an icon count as "already open" and shut it again.
  function hoverShows(wrap) {
    return window.matchMedia('(hover: hover)').matches && wrap.matches(':hover');
  }

  return {
    // Radio groups and body ids have to be unique across every map on the page.
    uid() { return ++seq; },

    // The corner's groups, for anything that needs to reason about them —
    // `test/mapctl.mjs` asserts the column is in this order and that every
    // group on screen is one of these.
    groups() { return { ...GROUPS }; },

    // Pin or unpin by id, from anywhere. Every control carrying that id is
    // updated, because the same panel can exist on more than one map. A panel
    // that is in a side panel takes the pin and shows nothing for it — it is
    // already open there — and docks in its corner by it when it goes back.
    setPinned(id, on) {
      if (on) state.mapPanelsPinned.add(id);
      else state.mapPanelsPinned.delete(id);
      persist();
      for (const el of document.querySelectorAll(`.mn-mapctl[data-panel="${id}"]`)) apply(el);
    },

    // Hand this map's whole corner to a side panel: every panel and every plain
    // button built on it from now on, whenever the host will take them — all
    // but a button built to stay (`corner`), which the host is never offered.
    // `host` answers three things (app.js, stationsDockHost):
    //
    //   accepts()          will it take this map's controls right now? Asked on
    //                      every build and every redock(), so a no is never
    //                      remembered and a yes is never assumed
    //   adopt(el, info)    here is one. `info` carries its kind ('panel' or
    //                      'button'), its id (a panel's id; a button's first
    //                      class), a label and an icon for a button of the
    //                      host's own (opts.btnLabel else title; opts.dockIcon
    //                      else icon), its corner group — name, label, rank —
    //                      and its order within it, the element inside it that
    //                      had focus if any (`focused`), and the reason:
    //                      'build' (just made) or 'back' (from the corner).
    //                      Returns what focus should go to, or nothing for "the
    //                      element that had it"
    //   release(el, info)  give it back, because accepts() has started saying
    //                      no. Returns true when the host's own button for it
    //                      had focus, which then goes to the control's icon
    //
    // Called once per map, before any of its controls are built.
    dockInto(map, host) {
      if (map) map._mnDockHost = host || null;
    },

    // Ask every control on `map` again where it belongs — for the moment what
    // the host will take may have changed: a window crossing the phone
    // breakpoint, which is where the Stations map's host used to change its
    // answer and is still where it is asked again.
    redock(map) {
      for (const el of (map && map._mnItems) || []) {
        if (!document.contains(el)) continue;
        settle(el);
      }
    },

    // ── A plain corner button ────────────────────────────────────────────────
    // One press, one thing, nothing disclosed: full screen, reset, What is
    // here, the ⛰️ mode and the two camera buttons are all this shape. They
    // were five hand-rolled `L.control` blocks in app.js until the
    // corner became a bar — the same six lines of Leaflet plumbing five times,
    // none of which could say which group it belonged to, and each of which
    // built its icon slightly differently from the panels beside it.
    //
    //   icon      the markup inside the button: an emoji, or an SVG for the two
    //             that have to *show* something that changes (Map3D's compass
    //             needle and its tilt)
    //   title     tooltip and accessible name, one string, as for a panel
    //   ariaLabel optional, and the one place the two come apart: ↺'s tooltip
    //             is a sentence about what it clears, which is the right thing
    //             to read on hover and far too much to hear read out as the
    //             name of a button
    //   onClick   what it does, called with the button
    //   className extra classes — which is how the module that owns a button
    //             finds it again to keep it in step (`.mn-map-3d`, …)
    //   name      optional, the short name it wears beside its icon in the
    //             side panel's rail when the rail shows names. The accessible
    //             name (title, ariaLabel) has to contain it
    //   toggle    a mode whose aria-pressed its module writes later (⛶), so
    //             that the rail draws a switch for it as it does for `pressed`
    //   pressed   this button is a *mode* rather than an action, and starts
    //             in that state. A mode has to say so from the moment it is
    //             built, not from the first time it changes: ℹ️ and ⛰️ are
    //             both toggles, and a toggle with no aria-pressed is a button
    //             that never tells anyone it is on
    //   hidden    built, placed, and not shown: a control that cannot do
    //             anything yet. Its group keeps the space in the order rather
    //             than the column, so showing it later moves nothing above it
    //   group / order / pair   where it goes — see place() above
    //   id        optional: what a host keys it by, when its first class is
    //             not a name of its own
    //   corner    stays in the map's corner even on a map that hands its
    //             corner to a side panel (dockInto): a control that is about
    //             the map as a whole, and is looked for on it. The Stations
    //             map's ↺ is the one — alone in the top-right corner, with
    //             every other control of that map in the side panel
    //
    // Returns the button, for a caller that wants to go on syncing it. It is
    // already in the document — in the corner, or in the host's strip — so a
    // module that finds its button by class on the next line finds it.
    button(map, opts) {
      const b = L.DomUtil.create('button',
        `mn-mapctl-btn${opts.className ? ` ${opts.className}` : ''}`);
      b.type = 'button';
      // The name and the switch are drawn only in the side panel's rail with
      // its names on (styles.css, .dock-name, .rail-switch): in a corner the
      // icon is the button, as it always was.
      b.innerHTML = `<span class="mn-mapctl-ico" aria-hidden="true">${opts.icon || ''}</span>`
        + (opts.name ? `<span class="dock-name" aria-hidden="true">${esc(opts.name)}</span>` : '')
        + (opts.pressed !== undefined || opts.toggle ? '<span class="rail-switch" aria-hidden="true"></span>' : '');
      if (opts.title) b.title = opts.title;
      if (opts.title || opts.ariaLabel) {
        b.setAttribute('aria-label', opts.ariaLabel || opts.title);
      }
      if (opts.pressed !== undefined) b.setAttribute('aria-pressed', String(!!opts.pressed));
      if (opts.hidden) b.hidden = true;
      // A corner button is not a disclosure and has no body to leave behind,
      // so it needs only what every control in here needs: the click must not
      // reach the map. The bar stops it as well; this stops it at the source,
      // which is what survives a handler that repaints its own button.
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, 'click', L.DomEvent.stop);
      if (typeof opts.onClick === 'function') L.DomEvent.on(b, 'click', () => opts.onClick(b));
      homes.set(b, { map, opts, kind: 'button', built: false });
      (map._mnItems || (map._mnItems = [])).push(b);
      settle(b);
      homes.get(b).built = true;
      return b;
    },

    // Build one panel and add it to `map`.
    //
    //   id        stable, and the key the pin is remembered under
    //   icon      the one thing on screen while the panel is shut
    //   title     the button's accessible name, its tooltip and the panel's own
    //             heading — one string, so they cannot disagree
    //   btnLabel  optional, and the one exception to that: an icon that is not
    //             a picture of its panel needs to say what pressing it does.
    //             The 3-D caret is ▾ — "3-D view" is the right heading for the
    //             panel and the wrong tooltip for a chevron
    //   caret     draw the icon as the thin lower half of the control above it
    //             rather than as a button of its own (see `pair`)
    //   position  a Leaflet corner; 'topright' unless a caller says otherwise
    //   group / order / pair   where it goes in that corner — see place()
    //   html      () => string, the panel's contents. Called once, here: what
    //             is inside keeps its own ids and is re-rendered by whatever
    //             owned it before it moved onto the map.
    //   onMount   optional, (bodyEl) => void, for a caller that needs real
    //             listeners rather than inline handlers
    //   pinnable  false drops the pin — a panel nobody would want kept open
    //   name      optional, the short name its button in the side panel
    //             wears beside its icon when the rail shows names; `title`
    //             when it is not given. btnLabel, or title, has to contain it
    //   dockIcon  optional, the glyph its button in the side panel wears when
    //             it is not `icon`
    //   live      optional, () => boolean: the tool has something on — a
    //             result or its inputs on the map, a pick armed. The side
    //             panel rings its button while that is so and its pane is not
    //             the one showing (app.js, syncDockLive)
    //   clear     optional, () => void: take all of that off and disarm it,
    //             without asking and without announcing. 🧹 Clear the
    //             selection and ↺ call it (app.js, clearStationsMapMarks)
    //   strip     false: in the side panel it is a pane with no button of its
    //             own in the strip, opened by another control instead — the
    //             3-D settings, which ⛰️ opens as it tilts the map (app.js,
    //             toggleStations3d). In a corner it is drawn as ever
    //   after     optional, { id, html }: a second card under the panel's
    //             own, for what the panel has *made* rather than what it is
    //             set with — Draw & measure's selected stations (map-draw.js).
    //             A card of its own in the side panel; the foot of the flyout
    //             in the corner, where a second box beside the first would
    //             have nowhere to stand (relocate moves it between the two).
    //             `id` is how its owner finds it to repaint it, and it is
    //             hidden while it is empty, so `html` answers '' when there is
    //             nothing to say
    //
    // Returns the wrapper element. It was the Leaflet control until the corner
    // became a bar; no caller ever used it, and there is no control of its own
    // to return any more — the panel dies with the bar, which dies with the map
    // like any other control.
    panel(map, opts) {
      const id   = opts.id;
      const wrap = L.DomUtil.create('div', 'mn-mapctl');
      wrap.dataset.panel = id;

      const bodyId = `mn-mapctl-body-${id}-${MapChrome.uid()}`;

      const btn = L.DomUtil.create('button',
        `mn-mapctl-btn${opts.caret ? ' is-caret' : ''}`, wrap);
      btn.type = 'button';
      btn.title = opts.btnLabel || opts.title;
      btn.setAttribute('aria-label', opts.btnLabel || opts.title);
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-controls', bodyId);
      btn.innerHTML = `<span class="mn-mapctl-ico" aria-hidden="true">${opts.icon}</span>`;

      const body = L.DomUtil.create('div', 'mn-mapctl-body', wrap);
      body.id = bodyId;

      const head = L.DomUtil.create('div', 'mn-mapctl-head', body);
      const h3   = L.DomUtil.create('h3', 'mn-mapctl-title', head);
      h3.textContent = opts.title;

      if (opts.pinnable !== false) {
        const pin = L.DomUtil.create('button', 'mn-mapctl-pin', head);
        pin.type = 'button';
        pin.innerHTML = '<span aria-hidden="true">📌</span>';
        L.DomEvent.on(pin, 'click', L.DomEvent.stop)
                  .on(pin, 'click', () => MapChrome.setPinned(id, !state.mapPanelsPinned.has(id)));
      }

      const content = L.DomUtil.create('div', 'mn-mapctl-content', body);
      content.innerHTML = typeof opts.html === 'function' ? opts.html() : (opts.html || '');

      // The second card (opts.after), built at the flyout's foot; relocate()
      // stands it under the panel instead once the side panel takes it.
      let after = null;
      if (opts.after) {
        after = L.DomUtil.create('div', 'mn-mapctl-after', content);
        after.id = opts.after.id;
        after.innerHTML = opts.after.html();
      }

      // Click to open, click again to shut. This is the whole of the control
      // on a touch screen, where there is no pointer to hover with, and it is
      // also how a keyboard opens it — the button is a button, so Enter and
      // Space already arrive here. It is a plain disclosure, in other words,
      // and `is-open` is the state aria-expanded reports.
      //
      // What it toggles against is what is **on screen**, not the class on its
      // own. On a mouse the icon cannot be clicked without being hovered
      // first, so the panel is already open by the time the click lands: a
      // bare `toggle('is-open')` there looked like it did nothing, and left
      // the panel open for good — the class it had just set outlived the hover
      // that was doing the showing, and only a second click on the icon could
      // undo it. Clicking a panel you can see shuts it, and `is-shut` is what
      // holds it shut under a pointer that has not moved away yet; the
      // pointerleave below drops that class so the next hover opens it again.
      L.DomEvent.on(btn, 'click', L.DomEvent.stop).on(btn, 'click', () => {
        const hovered = hoverShows(wrap);
        const showing = !wrap.classList.contains('is-shut')
                     && (wrap.classList.contains('is-open') || hovered);
        wrap.classList.toggle('is-open', !showing);
        wrap.classList.toggle('is-shut', showing && hovered);
        apply(wrap);
      });

      // Focus arriving inside a panel that is open on *hover* alone promotes
      // it to open-for-real. Two things go wrong without this, and the second
      // is the one that matters: aria-expanded would read "false" about a
      // panel the operator is typing in, and the panel would shut the moment
      // the mouse moved — with focus inside it, which drops focus to the top
      // of the document. The CSS holds it open while that is settled
      // (.mn-mapctl-body:has(:focus-visible)) and this is what makes the state
      // agree with the pixels.
      //
      // **Keyboard focus only**, and that qualifier is the bug this gate
      // fixes rather than a refinement of it. A *click* on a checkbox, a
      // colour swatch or a draw tool inside the panel focuses that control
      // too, so an ungated promotion fired on every ordinary use of the panel
      // and made it permanent: one tick of "Snap to stations" in Draw &
      // measure, one radio in Base map, one checkbox in Map display, and the
      // flyout stayed on the map until its icon was found and clicked again.
      // That is not a disclosure, it is a panel that will not go away, and
      // with three of them on one corner they stack up over the map.
      //
      // `:focus-visible` is the browser's own answer to "did the keyboard put
      // focus here", so the safety net keeps every case it was built for —
      // including the one that is not a keypress: a text or number field
      // matches it whatever focused it, so the "Place by numbers" inputs still
      // hold their panel open while they are being typed into.
      //
      // The button is excluded on purpose: clicking it focuses it *and* fires
      // the toggle above, and a focusin that opened first would have that
      // toggle close what the click was opening.
      L.DomEvent.on(wrap, 'focusin', e => {
        if (e.target === btn) return;
        // A pane in the side panel is already open, and is-open means nothing
        // there — except that it would come back with the panel to the map's
        // corner, if it were ever handed back, as a flyout left open over it.
        if (wrap.classList.contains('is-docked')) return;
        if (wrap.classList.contains('is-open') || state.mapPanelsPinned.has(id)) return;
        if (!(e.target.matches && e.target.matches(':focus-visible'))) return;
        wrap.classList.add('is-open');
        apply(wrap);
      });

      // The pointer leaving does two things, both about the frame after it.
      // It clears the shut-by-click suppression above, so the icon opens on
      // hover again. And it takes focus off whatever inside the panel a
      // *click* left it on, because the hover rule is about to hide that
      // element with focus still in it — which drops focus to <body> and
      // starts the next Tab at the top of the document. That is the same
      // defect the promotion above exists to prevent, arriving by the door the
      // :focus-visible gate deliberately leaves open. The icon is where the
      // focus came from and where Tab should carry on from, and moving it
      // there after a pointer gesture draws no focus ring.
      L.DomEvent.on(wrap, 'pointerleave', () => {
        wrap.classList.remove('is-shut');
        if (wrap.classList.contains('is-open') || state.mapPanelsPinned.has(id)) return;
        const active = document.activeElement;
        if (active && active !== btn && wrap.contains(active)) btn.focus({ preventScroll: true });
      });

      // Without these, ticking a checkbox in the panel also drops a draw pin
      // on the map underneath it, and scrolling a long panel zooms the map.
      // The bar carries them too, and both are worth having: this is the pair
      // that goes on working if a panel is ever built somewhere else.
      L.DomEvent.disableClickPropagation(wrap);
      L.DomEvent.disableScrollPropagation(wrap);

      // …and without *this*, the one control that repaints its own panel gets
      // the pin anyway. Leaflet's disableClickPropagation does not stop the
      // click; it marks the wrapper and, when the map container later sees the
      // event, walks up from `event.target` looking for that mark. A handler
      // that replaces the panel's innerHTML — MapDraw.setTool() arming a tool
      // is exactly that — has by then detached the button that was clicked, so
      // the walk starts on an orphan, finds no mark, and the map takes the
      // click as its own: arming the line tool dropped its first point under
      // the ✏️ flyout, and the tool came up already waiting for point two.
      //
      // The event path was fixed when the click was dispatched, so this
      // listener still runs on a wrapper whose contents have gone. Stopping
      // here keeps the click off the map without needing the target to still
      // exist. Nothing in this app listens for clicks on document, so nothing
      // downstream loses one.
      L.DomEvent.on(wrap, 'click', L.DomEvent.stopPropagation);

      // Put where it belongs first — the corner, or straight into the host's
      // side panel without ever standing in the corner — then mounted, then the
      // state applied. The first half of that order is a fix rather than a
      // preference: onMount() used to run on a wrapper that was not in the
      // document yet, so anything it looked up by id found nothing — Map
      // display's find term, re-applied from there on every rebuild of the
      // map, was re-applied to no rows at all.
      homes.set(wrap, { map, opts, kind: 'panel', built: false, content, after });
      (map._mnItems || (map._mnItems = [])).push(wrap);
      relocate(wrap);
      if (typeof opts.onMount === 'function') opts.onMount(content);
      apply(wrap);
      homes.get(wrap).built = true;
      return wrap;
    },
  };
})();
