// MegaNet — field-camera.js
//
//   FieldCamera   📸 the Field Camera tab: photos taken in Flood-Net, each
//                 stamped at the shutter with where it was taken, which way the
//                 camera faced, how good the fix was, the height, the station
//                 and the time — Solocator's panel, line for line — and filed:
//                 kept on the phone until there is a signal, then uploaded by
//                 themselves into Field Photos under the station on the stamp.
//
// After core.js, photo-meta.js, photo-stamp.js, field-photos.js and
// station-ar.js, before init.js — index.html holds the order and the reasons.
// Reaches back to core.js for state, esc, escAttr, announce, APP_VERSION,
// registerTabTeardown, bearingDeg, termHtml, KM_PER_DEG_LAT and kmPerDegLon; to
// photo-stamp.js for PhotoStamp (the panel and the EXIF); to photo-meta.js for
// PhotoMeta.read and PhotoMeta.record (the same record every other door
// sends); to station-ar.js for the World Magnetic Model and the phone's
// attitude (StationAR.declination, orient, headingOf, pitchOf); to
// field-photos.js for FieldPhotos (its hash, its viewer, and the word that the
// photos changed); to datastore.js for dbSelect, dbRpc, dbCanWrite,
// dbUploadObject and dbRemoveObject; to places.js for Places.locality; to
// elvis.js, terrain.js and geoid.js for the ground's height; to auth.js for
// Auth; to app.js for switchTab, prepareSearch and stationMatchesSearch; and to
// modal.js and toast.js for confirmDialog and Toast. Every one of those is a
// runtime call from inside a function here; nothing executes at load
// (`npm run toplevel`). init.js calls boot(), which opens the photos kept on
// this device and starts sending any that are waiting.
//
// ── The stamp ────────────────────────────────────────────────────────────────
// photo-stamp.js draws it and says why it is Solocator's. This file decides
// what goes in it, at the instant the shutter is pressed:
//
//   where      the GPS's latest fix, its ± and how old it is. A fix is asked
//              for continuously (enableHighAccuracy) while the camera is up,
//              and the ± is on screen, red past 7 m — the Field Photos
//              viewer's own line — so a photo is taken once the fix settles.
//   which way  the back camera's heading, from the phone's compass, turned to
//              true north by the World Magnetic Model where the phone stands —
//              station-ar.js's model and attitude arithmetic, and its two ways
//              of reading a compass (Android's absolute orientation; an
//              iPhone's gyro, kept on north by its compass). Pointed nearly
//              straight up or down a camera faces no direction, and the
//              heading is left out rather than made up.
//   height     the GPS's, with its datum: Android reports height above the
//              ellipsoid (HAE), Apple's devices above sea level (MSL) — forty
//              metres apart in Queensland, so the label is never left off.
//              Where the GPS gives no height, the ground's in AHD, from Elvis
//              (the State's LiDAR) or the terrain tiles put into AHD, says AHD.
//   station    the one picked below, by name and number.
//   place      the town or locality OpenStreetMap names there (Places.locality),
//              where it can be asked; nothing, rather than a guess, offline.
//   time       the phone's clock, with its zone (AEST, or UTC+10:00).
//
// The same facts go into the file's EXIF (PhotoStamp.app1), and into the row
// the database is sent, with what the stamp cannot say: the fix's age, the
// compass's own accuracy where an iPhone gives one, the declination applied,
// the camera's tilt, the ground's height in AHD, and how the station was
// chosen (meta.capture).
//
// ── Which station ────────────────────────────────────────────────────────────
// Suggested from where the phone is and which way it faces: the station you are
// standing at, the one the last photo was filed under (a visit is twenty
// photos of one site), the ones in the camera's view, then the nearest — each
// with how far and which way. With nothing picked, the stamp carries the
// nearest within a kilometre, the database's own rule
// (meganet.field_photo_station_for), so a photo is filed where it would have
// been anyway. A station picked by hand stays picked until the phone is two
// kilometres from it. What is on the stamp is what the photo is filed under —
// the station sent as station_id, never left to the database to work out — so
// the picture and the record cannot disagree; "No station" is sent as a null.
// Only a photo with no station on it that nobody chose (none within a
// kilometre) is left to the database, whose rule is the same one.
//
// ── Kept, then sent ──────────────────────────────────────────────────────────
// A site often has no signal, and a photo that exists only in a page's memory
// is a photo lost when the phone locks. So each photo is written to this
// device first — IndexedDB, the full JPEG, its 480 px thumbnail and its record
// — and sent from there, one at a time, by the same doors the Field Photos tab
// uses: the hash asked of the database first (the same photo twice is one
// photo), the bytes, the thumbnail, then meganet.add_field_photo, and a refused
// row takes its bytes down again. It goes when the device is signed in and the
// network answers; failing that it waits, and is tried again when the browser
// says the network is back, when somebody signs in, when the app is opened, or
// on a back-off of fifteen seconds to ten minutes. Each upload's outcome goes
// to the Review panel's log (log_field_photo_upload) like any other. Once a
// photo is in Flood-Net its bytes are let go here; its line stays a week.
//
// ── Who may send them ────────────────────────────────────────────────────────
// Field photos are editors' (0035): signed out, the camera still works and
// the photos wait on the device, and the tab says so.
//
// ── When the phone takes the camera back ─────────────────────────────────────
// A call, the lock screen, another app (Solocator, the phone's own camera) or
// Safari's download sheet can take the camera from the page at any moment. The
// track then ends, or goes quiet (muted), or simply stops sending frames, and
// the picture stays black until the stream is asked for again — which is what
// the tab does by itself, the moment the page is in view: twice in a row at
// most, then it says the camera stopped and offers Start again. A shutter
// pressed on a camera that has stopped starts it again rather than keeping a
// black photo. And on an iPhone or an iPad, where Safari asks before every
// download, the setting that saves a copy of each photo does not download it as
// it is taken: the photo's bytes are kept past its upload, and its line says
// Save a copy until it is pressed.
//
// ── 🌄 Pano ──────────────────────────────────────────────────────────────────
// A panorama swept by hand, frames grabbed by the compass, joined on one wide
// canvas and kept like any photo — "Pano" below says how.
//
// Issue: the Field Photos epic. Schema: db/migrations/0035_field_photos.sql,
// 0036_photo_review.sql. The rest: docs/field-photos.md, "Taking photos in
// Flood-Net".

const FieldCamera = (function () {
  const RAD = Math.PI / 180;

  const BUCKET = 'field-photos';
  const MATCH_M = 1000;          // the nearest station within this is the one a photo is of (0035)
  const AT_M = 60;               // a station this close (or inside the fix's ±) is where you stand
  const NEAR_KM = 5;             // stations suggested around you…
  const FAR_KM = 25;             // …or out to this, where there is nothing nearer
  const STICKY_KM = 2;           // a station picked by hand stays picked until you are this far from it
  const VIEW_HALF = 33;          // half a phone camera's view across its long side (station-ar.js's 66°)
  const SUGGEST_N = 6;
  const ROUGH_M = 7;             // the ± field-photos.js flags red
  const STALE_MS = 20000;        // a fix older than this is said to be old
  const FLAT_PITCH = 80;         // pointed this far up or down, a camera faces no direction
  const MAX_PX = 4096;           // the long side a photo is kept at
  const QUALITY = 0.9;
  const THUMB_PX = 480;          // field-photos.js's thumbnail, for the library and the twin
  const ICON_PX = 160;           // the line on this tab
  const PREVIEW_MS = 100;        // the stamp over the live picture, redrawn this often
  const MOVED_M = 15;            // the GPS moved this far: suggest again
  const LOCALITY_M = 400;        // …this far: ask the place's name again
  const GROUND_M = 25;           // …this far: ask the ground's height again
  const DECL_KM = 5;             // …this far: ask the magnetic model again
  const SENSOR_WAIT_MS = 2500;   // how long to wait for a compass before saying there is none
  const STALL_MS = 4000;         // no new frame this long, on screen and in view: the picture has stopped
  const MUTE_MS = 1500;          // a camera silenced (muted) this long is asked for again
  const REVIVE_MAX = 2;          // …by itself this many times in a row, before the tab asks
  const REVIVED_MS = 10000;      // frames for this long after a restart: the count starts again
  const SMOOTH = 0.25;           // station-ar.js's smoothing, for the same compass
  const OFFSET_SMOOTH = 0.05;
  const UPRIGHT_U = 0.7;
  const RETRY_MS = [15e3, 30e3, 60e3, 120e3, 300e3, 600e3];
  const KEEP_DONE_MS = 7 * 86400e3;
  const DB_NAME = 'mn-field-camera';
  const SETTINGS_KEY = 'mn-camera';
  const DEFAULT_PROJECT = 'BoM-FWIN';    // what the crews' Solocator photos carry

  // 🌄 Pano: a panorama swept by hand (see "Pano" below).
  const PANO_STEP = 15;          // a frame each time the camera has turned this far…
  const PANO_GAP = 28;           // …but not past this, or the strips would not meet
  const PANO_HALF = 18;          // each frame keeps this much either side of its middle
  const PANO_FEATHER = 4;        // neighbouring strips fade into each other over this
  const PANO_ROLL = 6;           // leaning more than this to one side: no frame, "hold level"
  const PANO_PITCH = 25;         // pointing more than this up or down: no frame, "hold level"
  const PANO_FAST = 45;          // turning faster than this (° a second) blurs: "slower"
  const PANO_STRIP_H = 1440;     // a frame is kept this tall
  const PANO_MAX_W = 8192;       // the panorama's widest
  const PANO_MAX_FRAMES = 40;
  const PANO_SEARCH = 4;         // the pictures may move a neighbour this far from where the compass put it
  const PANO_LOW_PPD = 3;        // …compared at this many pixels a degree
  const PANO_MATCH = 0.6;        // …and believed when they agree this well (a correlation, 0 to 1)

  // Words on this tab that mean something particular here — on hover, and in
  // the tab's "What the words on this page mean" fold.
  const WORDS = {
    pitch: 'How far the camera points up (+) or down (−) from level, in degrees.',
    roll: 'How far the phone leans to one side, in degrees. The line on the picture stays level with the ground and turns green within 1°.',
    pano: `A panorama: one wide photo made by turning slowly on the spot. A frame is taken each time the compass says the camera has turned about ${PANO_STEP}°, and their middles are joined side by side.`,
    level: `Keep the phone upright and square to the ground while you turn: a frame is only taken while it leans less than ${PANO_ROLL}° and points within ${PANO_PITCH}° of level.`,
  };

  // What a photo is of, a tap each — written into its caption, and on the
  // stamp above the place.
  const CAPTIONS = ['Site overview', 'Logger cabinet', 'Antenna and mast', 'Solar and battery', 'Rain gauge',
                    'Staff gauge', 'Water level sensor', 'Upstream', 'Downstream', 'Access', 'Damage'];

  // ── State ──────────────────────────────────────────────────────────────────

  let settings = null;
  let booted = false;
  let wanted = false;            // the camera was on when the tab was left: put it back on return
  let stream = null, track = null, cam = 'off';   // 'off' | 'asking' | 'on' | 'lost' | 'denied' | 'none'
  let camWhy = '';               // why 'none', in words
  let frameAt = 0, frameWatch = false, lastCheck = 0;   // the last frame seen, and whether frames can be seen
  let framesOf = null, checkedAt = 0;                   // the stream frames have been seen from; the last check
  let revives = 0, revived = false, liveAt = 0;         // restarts in a row; one under way; when the stream last came
  let torch = false;
  let zoom = 1, zoomHw = null, pinch = null;   // the zoom asked for; the camera's own range, where it has one; a two-finger pinch under way
  let mapUp = false, mapKey = '';              // the little map over the picture is open; what it was last told
  let watchId = null, gps = null, gpsError = '';
  let compass = 'off';           // 'off' | 'waiting' | 'absolute' | 'ios' | 'relative' | 'none'
  let listening = false, seenRelative = false, sensorTimer = 0;
  let vec = null, iosOff = null, compassAcc = null;
  let decl = 0, declAt = null;
  let suggestAt = null, suggestions = [];
  let pick = null;               // { id, by: 'hand' | 'none' } — what somebody chose; null is "the suggestion"
  let lastId = null;             // the station the last photo was filed under
  let caption = '';
  let find = '';
  let locality = null, localityAt = null, localityAsking = false;
  let ground = null, groundAt = null, groundAsking = false;
  let localityTried = 0, groundTried = 0;   // when an ask last came back empty
  const RETRY_ASK_MS = 60000;              // …and how long before it is asked again
  let raf = 0, lastPaint = 0, wake = null;
  let shooting = false;
  let shots = [];                // what is kept on this device, newest first (records, not bytes)
  let memOnly = false, dbP = null, mem = new Map();
  let pumping = false, pumpTimer = 0;
  let icons = new Map();         // id → object URL of its icon
  let msg = null;
  let pano = null;               // a sweep under way (panoStart)

  const $ = id => document.getElementById(id);

  // ── Small things ───────────────────────────────────────────────────────────

  function known(v) { return v !== null && v !== undefined && v !== '' && isFinite(v); }
  function norm360(x) { return ((x % 360) + 360) % 360; }
  function angleOff(a, b) { const d = Math.abs(norm360(a - b)); return d > 180 ? 360 - d : d; }
  function stations() { return (state.data && state.data.stations) || []; }
  function stationById(id) { return stations().find(s => s.id === id) || null; }
  function located(s) { return !!s && known(s.lat) && known(s.lon); }
  function signedIn() { return typeof dbCanWrite === 'function' && dbCanWrite(); }
  function metres(lat1, lon1, lat2, lon2) {
    const dx = (lon2 - lon1) * kmPerDegLon(lat1) * 1000, dy = (lat2 - lat1) * KM_PER_DEG_LAT * 1000;
    return Math.hypot(dx, dy);
  }
  function fmtM(m) { return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`; }
  const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  function point16(deg) { return POINTS[Math.round(norm360(deg) / 22.5) % 16]; }
  function mb(bytes) { return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`; }
  function uuid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  function isMobile() {
    return (typeof L !== 'undefined' && L.Browser && L.Browser.mobile) || window.matchMedia('(pointer: coarse)').matches;
  }
  // Apple's location service gives height above sea level, everybody else's
  // above the ellipsoid (the W3C's definition) — Chrome and Firefox on Android
  // pass Android's ellipsoidal altitude straight through. Every browser on an
  // iPhone, an iPad or a Mac is Apple's.
  function appleOs() {
    const p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    return /^(iPhone|iPad|iPod|Mac)/i.test(p) || /iPhone|iPad|iPod/.test(navigator.userAgent || '');
  }
  // The phone's zone by the name an Australian reads (AEST, ACDT…). The
  // formatter is made once: the preview asks ten times a second.
  let zoneFmt = null;
  function zoneName(d) {
    try {
      zoneFmt = zoneFmt || new Intl.DateTimeFormat('en-AU', { timeZoneName: 'short' });
      const part = zoneFmt.formatToParts(d).find(x => x.type === 'timeZoneName');
      return part ? part.value : '';
    } catch (_) { return ''; }
  }

  // Safari on an iPhone or an iPad asks before every download, over the page,
  // and the camera can stop while it asks. (An iPad's Safari says it is a Mac;
  // its touch screen gives it away.)
  function asksBeforeDownload() {
    const ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  }

  // ── Settings ───────────────────────────────────────────────────────────────
  // This device's own: the project line, whether photos go up by themselves,
  // whether a copy is saved as each is taken, and whether the place is asked.

  function prefs() {
    if (settings) return settings;
    let s = {};
    try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {}; } catch (_) { s = {}; }
    settings = {
      project: typeof s.project === 'string' ? s.project : DEFAULT_PROJECT,
      auto: s.auto !== false,
      // A copy of each photo on the phone is on by default (settings saved before
      // that carry no copyV, so their old "off" is not held against the new default).
      copy: s.copyV === 2 ? s.copy === true : true,
      place: s.place !== false,
      map: s.map === true,
    };
    return settings;
  }
  function savePrefs() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...prefs(), copyV: 2 })); } catch (_) { /* a private window */ }
  }
  function setPref(key, value) {
    const s = prefs();
    if (key === 'project') s.project = String(value || '').slice(0, 60);
    else s[key] = !!value;
    savePrefs();
    if (key === 'auto' && s.auto) pump();
    if (key === 'place' && !s.place) { locality = null; localityAt = null; }
    if (key === 'place' && s.place) askLocality(true);
    if (key === 'map') { syncMap(); paintControls(); }
    paintReadout();
    paintOutbox();
  }

  // ── Where the phone is ─────────────────────────────────────────────────────

  function startGps() {
    if (watchId != null) return;
    if (!('geolocation' in navigator)) { gpsError = 'this browser has no location'; paintReadout(); return; }
    gpsError = '';
    watchId = navigator.geolocation.watchPosition(onPos, onPosErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  }
  function stopGps() {
    if (watchId != null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  function onPos(p) {
    const c = p.coords;
    gps = {
      lat: c.latitude, lon: c.longitude, acc: known(c.accuracy) ? c.accuracy : null,
      alt: known(c.altitude) ? c.altitude : null, altAcc: known(c.altitudeAccuracy) ? c.altitudeAccuracy : null,
      at: p.timestamp || Date.now(),
    };
    gpsError = '';
    if (!declAt || metres(declAt.lat, declAt.lon, gps.lat, gps.lon) > DECL_KM * 1000) {
      declAt = { lat: gps.lat, lon: gps.lon };
      try { decl = typeof StationAR !== 'undefined' ? StationAR.declination(gps.lat, gps.lon, 0) : 0; } catch (_) { decl = 0; }
    }
    if (!suggestAt || metres(suggestAt.lat, suggestAt.lon, gps.lat, gps.lon) > MOVED_M) resuggest();
    askLocality(false);
    askGround(false);
    paintReadout();
  }
  function onPosErr(e) {
    gpsError = e && e.code === 1 ? 'location was refused — allow it for this site in the browser\'s settings'
             : e && e.code === 3 ? 'no fix yet' : (e && e.message) || 'no fix';
    if (e && e.code === 1) stopGps();
    paintReadout();
  }
  function fixAge() { return gps ? Math.max(0, Date.now() - gps.at) : null; }

  // The town or locality where the phone is, from OpenStreetMap — asked again
  // only after a few hundred metres, and never when the setting is off.
  function askLocality(force) {
    if (!gps || !prefs().place || localityAsking || typeof Places === 'undefined' || !Places.locality) return;
    if (!force && localityAt && metres(localityAt.lat, localityAt.lon, gps.lat, gps.lon) < LOCALITY_M
        && (locality || Date.now() - localityTried < RETRY_ASK_MS)) return;
    localityAsking = true;
    const at = { lat: gps.lat, lon: gps.lon };
    Places.locality(at.lat, at.lon).then(r => {
      localityAsking = false;
      localityAt = at;
      locality = r && r.ok && r.name ? { name: r.name, credit: r.credit || '' } : null;
      if (!locality) localityTried = Date.now();
      paintReadout();
    }, () => { localityAsking = false; localityTried = Date.now(); });
  }

  // The ground's height in AHD: Elvis (the State's LiDAR, where it has some),
  // else the terrain tiles put into AHD by the geoid grid. Printed only where
  // the GPS gives no height; kept with every photo either way.
  function askGround(force) {
    if (!gps || groundAsking) return;
    if (!force && groundAt && metres(groundAt.lat, groundAt.lon, gps.lat, gps.lon) < GROUND_M
        && (ground || Date.now() - groundTried < RETRY_ASK_MS)) return;
    groundAsking = true;
    const at = { lat: gps.lat, lon: gps.lon };
    groundOf(at.lat, at.lon).then(g => {
      groundAsking = false;
      groundAt = at;
      ground = g ? Object.assign(g, { lat: at.lat, lon: at.lon }) : null;
      if (!ground) groundTried = Date.now();
      paintReadout();
    }, () => { groundAsking = false; groundTried = Date.now(); });
  }
  async function groundOf(lat, lon) {
    if (typeof Elvis !== 'undefined') {
      const r = await Elvis.at(lat, lon);
      if (r && r.ok && known(r.height_m)) {
        return { m: r.height_m, datum: 'AHD', source: 'elvis', dataset: r.dataset || null, resolution: r.resolution || null };
      }
    }
    if (typeof Terrain !== 'undefined' && typeof Geoid !== 'undefined') {
      const [h, g] = await Promise.all([Terrain.sample(lat, lon), Geoid.at(lat, lon)]);
      if (known(h) && g && g.ok) return { m: h + g.m, datum: 'AHD', source: 'terrain', dataset: 'SRTM (terrain tiles) + AUSGeoid2020', resolution: '~30 m' };
    }
    return null;
  }

  // ── Which way the camera faces ─────────────────────────────────────────────
  // station-ar.js's compass, read the same way: an Android phone's absolute
  // orientation is the camera's heading against magnetic north; an iPhone's gyro
  // is smooth and its compass is not, so the gyro turns and the compass keeps
  // saying where north is in the gyro's frame, learnt while the phone is held up.

  function startCompass() {
    if (listening || compass === 'waiting') return;
    compass = 'waiting';
    seenRelative = false;
    vec = null; iosOff = null; compassAcc = null;
    const DOE = window.DeviceOrientationEvent;
    if (!DOE) { compass = 'none'; return; }
    const listen = () => {
      if (listening) return;
      listening = true;
      if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onOrient, true);
      window.addEventListener('deviceorientation', onOrient, true);
    };
    // An iPhone asks, and only inside the press — which is why this is the
    // first thing a press of Start does, before anything waits.
    if (typeof DOE.requestPermission === 'function') {
      DOE.requestPermission().then(r => { if (r === 'granted') listen(); else noCompass(); }, noCompass);
    } else {
      listen();
    }
    clearTimeout(sensorTimer);
    sensorTimer = setTimeout(() => { if (compass === 'waiting') noCompass(); }, SENSOR_WAIT_MS);
  }
  function noCompass() {
    if (compass !== 'waiting' && compass !== 'none') return;
    compass = seenRelative ? 'relative' : 'none';
    paintReadout();
  }
  function stopCompass() {
    clearTimeout(sensorTimer);
    if (listening) {
      window.removeEventListener('deviceorientationabsolute', onOrient, true);
      window.removeEventListener('deviceorientation', onOrient, true);
    }
    listening = false;
    compass = 'off';
    vec = null; iosOff = null;
  }
  function onOrient(ev) {
    if (ev.alpha == null || ev.beta == null || ev.gamma == null || typeof StationAR === 'undefined') return;
    const ios = typeof ev.webkitCompassHeading === 'number' && isFinite(ev.webkitCompassHeading) && ev.webkitCompassHeading >= 0;
    const kind = ios ? 'ios' : (ev.type === 'deviceorientationabsolute' || ev.absolute === true) ? 'absolute' : 'relative';
    // Chrome sends a relative stream beside the absolute one: north is in the
    // absolute one only, and the two are never mixed in one smoothed vector.
    if (kind === 'relative') {
      if (compass === 'absolute' || compass === 'ios') return;
      seenRelative = true;
      if (compass !== 'relative') return;
    } else if (compass !== kind) {
      compass = kind;
      vec = null;
    }
    const v = StationAR.orient(ev.alpha, ev.beta, ev.gamma);
    if (!vec) vec = { ...v };
    else for (const k of ['e', 'n', 'u', 'ux', 'uy']) vec[k] += SMOOTH * (v[k] - vec[k]);
    if (kind === 'ios') {
      const acc = ev.webkitCompassAccuracy;
      compassAcc = typeof acc === 'number' && acc >= 0 ? acc : null;
      if (Math.abs(v.u) < UPRIGHT_U) {
        const off = (ev.webkitCompassHeading - StationAR.headingOf(v)) * RAD;
        if (!iosOff) iosOff = { c: Math.cos(off), s: Math.sin(off) };
        else {
          iosOff.c += OFFSET_SMOOTH * (Math.cos(off) - iosOff.c);
          iosOff.s += OFFSET_SMOOTH * (Math.sin(off) - iosOff.s);
        }
      }
    }
  }
  function pitchNow() { return vec && typeof StationAR !== 'undefined' ? StationAR.pitchOf(vec) : null; }
  // True north, or null: no compass, a compass with no north in it, an iPhone
  // not yet held up, or a camera pointed at the sky or the ground.
  function headingNow() {
    if (!vec || typeof StationAR === 'undefined') return null;
    const p = pitchNow();
    if (known(p) && Math.abs(p) > FLAT_PITCH) return null;
    if (compass === 'absolute') return norm360(StationAR.headingOf(vec) + decl);
    if (compass === 'ios') return iosOff ? norm360(StationAR.headingOf(vec) + Math.atan2(iosOff.s, iosOff.c) / RAD + decl) : null;
    return null;
  }

  // ── The picture ────────────────────────────────────────────────────────────

  // Start: the compass first (an iPhone only asks inside the press), then the
  // GPS and the camera.
  function start() {
    wanted = true;
    revives = 0;
    startCompass();
    startGps();
    startCamera();
    holdWake();
    paintStage();
    paintReadout();
  }

  function startCamera() {
    if (stream || cam === 'asking') return;
    const md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) { cam = 'none'; camWhy = 'This browser cannot show the camera here.'; paintStage(); return; }
    cam = 'asking';
    paintStage();
    // The back camera, as large as it will give: a photo is kept at up to
    // MAX_PX along its long side, and a phone's 4:3 is the shape a photo is.
    md.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 } } })
      .then(s => {
        if (!wanted || state.activeTab !== 'camera') { s.getTracks().forEach(t => t.stop()); cam = 'off'; revived = false; return; }
        stream = s;
        track = s.getVideoTracks()[0] || null;
        torch = false;
        zoomHw = zoomCaps();
        zoom = 1;
        cam = 'on';
        liveAt = performance.now();
        watchTrack(track);
        attach();
        if (revived) { revived = false; say('The camera stopped, and has been started again.', 'ok'); }
        else announce('Camera on. Your position, heading and station are printed on each photo.');
      }, err => {
        revived = false;
        const name = err && err.name;
        cam = name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'none';
        camWhy = name === 'NotFoundError' || name === 'OverconstrainedError' ? 'This device has no camera the browser can use.'
               : name === 'NotReadableError' ? 'The camera is busy — another app has it. Close that app and try again.'
               : 'This browser cannot show the camera here.';
        paintStage();
      });
  }

  // The stream onto the tab's <video> — on starting, and again when the tab is
  // drawn afresh under a running camera (the station list arriving re-renders
  // it), which leaves the stream playing into an element that has gone.
  function attach() {
    const v = $('cam-video');
    if (!stream || !v) return;
    const st = $('cam-stage');
    if (st && !st.dataset.pinch) {
      st.dataset.pinch = '1';
      st.addEventListener('pointerdown', pinchDown);
      st.addEventListener('pointermove', pinchMove);
      st.addEventListener('pointerup', pinchUp);
      st.addEventListener('pointercancel', pinchUp);
    }
    if (v.srcObject !== stream) {
      v.muted = true;
      v.setAttribute('playsinline', '');
      v.srcObject = stream;
      v.addEventListener('loadedmetadata', fitStage);
      v.addEventListener('resize', fitStage);
      watchFrames(v);
    }
    v.hidden = false;
    replay();
    fitStage();
    paintStage();
    paintZoom();
    applyZoom();
    syncMap();
    loop();
  }
  function replay() {
    const v = $('cam-video');
    if (!v || !stream) return;
    const played = v.play();
    if (played && played.catch) played.catch(() => {});
  }

  function stopCamera() {
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null; track = null; torch = false; zoomHw = null;
    if (pano && pano.phase === 'sweeping') pano = null;
    paintPano();
    closeMap();
    const v = $('cam-video');
    if (v) { v.srcObject = null; v.hidden = true; v.style.transform = ''; }
    if (cam === 'on' || cam === 'asking' || cam === 'lost') cam = 'off';
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  // ── When the phone takes the camera back ───────────────────────────────────
  // The track ends (another app has the camera), goes quiet (Safari silences
  // a page it has covered), or its frames simply stop. Each is the same black
  // picture, and each is put right the same way: the stream asked for again.

  function watchTrack(t) {
    if (!t) return;
    t.addEventListener('ended', () => { if (t === track) lost(); });
    t.addEventListener('mute', () => setTimeout(() => {
      if (t === track && t.muted && document.visibilityState === 'visible') lost();
    }, MUTE_MS));
    t.addEventListener('unmute', () => { if (t === track) { frameAt = performance.now(); replay(); } });
  }
  // Each frame the picture shows, where the browser can say so — the clock
  // the stall is measured on.
  function watchFrames(v) {
    frameAt = performance.now();
    frameWatch = typeof v.requestVideoFrameCallback === 'function';
    if (!frameWatch) return;
    const s = stream;
    const seen = () => {
      if (!v.isConnected || v.srcObject !== s || stream !== s) return;
      frameAt = performance.now();
      framesOf = s;
      if (revives && frameAt - liveAt > REVIVED_MS) revives = 0;
      v.requestVideoFrameCallback(seen);
    };
    v.requestVideoFrameCallback(seen);
  }
  function onScreen(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
  }
  // Once a second, from the preview's loop. The stall clock runs only while
  // the picture is in view: a browser draws no frames for a video scrolled
  // off the screen or a page out of sight, and that is not a camera stopping.
  // Nor is a page that was too busy to look (a gap between checks), or a
  // browser that has never said it drew a frame of this stream.
  function checkPicture() {
    const v = $('cam-video');
    if (cam !== 'on' || !v) return;
    const now = performance.now();
    const gap = now - checkedAt;
    checkedAt = now;
    if (gap > 2500 || document.visibilityState !== 'visible' || !onScreen(v)) { frameAt = now; return; }
    if (!track || track.readyState === 'ended') { lost(); return; }
    if (v.paused) replay();
    if (frameWatch && framesOf === stream && now - frameAt > STALL_MS) lost();
  }
  // The camera has gone: asked for again now if the page is in view, or when
  // it comes back into view (resume) if not.
  function lost() {
    if (!wanted || state.activeTab !== 'camera' || cam !== 'on') return;
    if (document.visibilityState === 'visible') { revive(); return; }
    stopCamera();
    cam = 'lost';
    paintStage();
  }
  function revive() {
    if (!wanted || state.activeTab !== 'camera' || cam === 'asking') return;
    stopCamera();
    if (revives >= REVIVE_MAX) {
      cam = 'lost';
      revived = false;
      say('The camera stopped and would not start again by itself — press Start the camera again.', 'warn');
      paintStage();
      return;
    }
    revives++;
    revived = true;
    say('The camera stopped — starting it again…', 'warn');
    startCamera();
  }
  // The page back in view with the camera wanted: the picture played again,
  // or asked for again where the phone ended it, or still has it silenced.
  function resume() {
    if (!wanted || state.activeTab !== 'camera' || cam === 'asking' || cam === 'denied' || cam === 'none') return;
    revives = 0;
    frameAt = performance.now();
    if (cam === 'lost' || !stream || !track || track.readyState === 'ended') { revive(); return; }
    replay();
    const t = track;
    if (t.muted) setTimeout(() => { if (t === track && t.muted && document.visibilityState === 'visible') lost(); }, MUTE_MS);
  }

  // Everything the tab started, let go — the camera, the GPS, the compass, the
  // screen held awake. Photos waiting to go up are not stopped: they are the
  // device's, not the tab's.
  function stop() {
    stopCamera();
    stopGps();
    stopCompass();
    releaseWake();
    if (document.fullscreenElement && $('cam-block') && document.fullscreenElement === $('cam-block')) {
      document.exitFullscreen().catch(() => {});
    }
  }
  function off() {
    wanted = false;
    stop();
    paintStage();
    paintReadout();
  }

  // The stage takes the picture's own shape, so what is seen is the whole
  // photo — and the stamp drawn over it is the stamp at the photo's scale.
  function fitStage() {
    const v = $('cam-video'), st = $('cam-stage');
    if (!v || !st || !v.videoWidth || !v.videoHeight) return;
    st.style.setProperty('--cam-aspect', `${v.videoWidth} / ${v.videoHeight}`);
    paintPreview();
  }

  function holdWake() {
    if (!navigator.wakeLock || document.visibilityState !== 'visible' || wake) return;
    navigator.wakeLock.request('screen').then(w => {
      if (!wanted) { w.release(); return; }
      wake = w;
      // The system lets go of it when the page is hidden; asked for again
      // when it comes back (boot's visibilitychange).
      w.addEventListener('release', () => { if (wake === w) wake = null; });
    }, () => {});
  }
  function releaseWake() {
    if (wake) wake.release().catch(() => {});
    wake = null;
  }

  function setTorch(on) {
    if (!track || !track.applyConstraints) return;
    track.applyConstraints({ advanced: [{ torch: !!on }] }).then(() => { torch = !!on; paintControls(); }, () => {
      torch = false; paintControls(); say('This camera will not light its torch from the browser.', 'warn');
    });
  }
  function canTorch() {
    try { return !!(track && track.getCapabilities && track.getCapabilities().torch); } catch (_) { return false; }
  }

  // ── Zoom ───────────────────────────────────────────────────────────────────
  // The camera's own zoom where the browser gives it (most Androids), a
  // digital one — the picture cropped to its middle — where it does not
  // (Safari). Either way the photo is what the stage shows.
  const DIGITAL_MAX = 5;
  function zoomCaps() {
    try {
      const c = track && track.getCapabilities ? track.getCapabilities() : null;
      if (c && c.zoom && isFinite(c.zoom.min) && isFinite(c.zoom.max) && c.zoom.max > c.zoom.min) {
        return { min: c.zoom.min, max: Math.min(c.zoom.max, 10), step: c.zoom.step || 0.1 };
      }
    } catch (_) { /* digital */ }
    return null;
  }
  function zoomBounds() { return zoomHw ? { min: Math.max(1, zoomHw.min), max: zoomHw.max } : { min: 1, max: DIGITAL_MAX }; }
  function setZoom(z) {
    const b = zoomBounds();
    zoom = Math.max(b.min, Math.min(b.max, Number(z) || 1));
    applyZoom();
    const out = $('cam-zoom-out');
    if (out) out.textContent = zoomText();
    const r = $('cam-zoom-range');
    if (r && Number(r.value) !== zoom) r.value = String(zoom);
    document.querySelectorAll('.cam-zoom-step').forEach(b2 => b2.setAttribute('aria-pressed', String(Math.abs(Number(b2.dataset.z) - zoom) < 0.05)));
  }
  function zoomText() { return `${zoom < 10 ? zoom.toFixed(1).replace(/\.0$/, '') : Math.round(zoom)}×`; }
  function applyZoom() {
    const v = $('cam-video');
    if (zoomHw && track && track.applyConstraints) {
      if (v) v.style.transform = '';
      track.applyConstraints({ advanced: [{ zoom }] }).catch(() => {
        // The camera would not take it: fall back to the digital one.
        zoomHw = null;
        applyZoom();
        paintZoom();
      });
    } else if (v) {
      v.style.transform = zoom > 1 ? `scale(${zoom})` : '';
    }
  }
  function zoomSteps() {
    const b = zoomBounds();
    return [1, 2, 3, 5, 8].filter(z => z >= b.min - 0.01 && z <= b.max + 0.01);
  }
  function paintZoom() {
    const el = $('cam-zoom');
    if (!el) return;
    if (cam !== 'on') { el.hidden = true; el.innerHTML = ''; return; }
    const b = zoomBounds();
    el.hidden = false;
    el.innerHTML = `
      <span class="cam-zoom-steps" role="group" aria-label="Zoom">${zoomSteps().map(z => `<button type="button" class="cam-zoom-step"
        data-z="${z}" aria-pressed="${Math.abs(z - zoom) < 0.05}" onclick="FieldCamera.setZoom(${z})">${z}×</button>`).join('')}</span>
      <input type="range" id="cam-zoom-range" class="cam-zoom-range" min="${b.min}" max="${b.max}" step="${zoomHw ? zoomHw.step : 0.1}"
             value="${zoom}" aria-label="Zoom" oninput="FieldCamera.setZoom(this.value)">
      <output id="cam-zoom-out" class="cam-zoom-out small">${zoomText()}</output>`;
  }
  // Two fingers on the picture zoom it.
  function pinchDown(e) {
    if (cam !== 'on' || e.pointerType === 'mouse') return;
    pinch = pinch || { pts: new Map(), d0: 0, z0: 1 };
    pinch.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.pts.size === 2) { pinch.d0 = pinchDist(); pinch.z0 = zoom; }
  }
  function pinchDist() {
    const [a, b] = [...pinch.pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y) || 1;
  }
  function pinchMove(e) {
    if (!pinch || !pinch.pts.has(e.pointerId)) return;
    pinch.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.pts.size === 2 && pinch.d0) setZoom(pinch.z0 * pinchDist() / pinch.d0);
  }
  function pinchUp(e) {
    if (!pinch) return;
    pinch.pts.delete(e.pointerId);
    if (!pinch.pts.size) pinch = null;
  }

  // ── Level: pitch and roll ──────────────────────────────────────────────────
  // How the phone is tilted, drawn over the picture (not on the photo): a
  // horizon line that stays level with the world as the phone rolls, and the
  // two figures. Green within a degree.
  function screenAngle() {
    const so = window.screen && window.screen.orientation;
    if (so && typeof so.angle === 'number') return so.angle;
    return typeof window.orientation === 'number' ? window.orientation : 0;
  }
  function rollNow() { return vec && typeof StationAR !== 'undefined' && StationAR.rollOf ? StationAR.rollOf(vec, screenAngle()) : null; }
  function signed(x) { const r = Math.round(x * 10) / 10; return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(1)}°`; }
  function drawLevel(ctx, w, h) {
    const pitch = pitchNow(), roll = rollNow();
    if (!known(pitch) || !known(roll)) return;
    const u = Math.min(w, h) / 100;
    const flatUp = Math.abs(pitch) > FLAT_PITCH;
    const levelRoll = !flatUp && Math.abs(roll) <= 1;
    const levelPitch = Math.abs(pitch) <= 1;
    const good = '#3ddc84', plain = 'rgba(255,255,255,.9)';
    ctx.save();
    ctx.translate(w / 2, h / 2);
    // the fixed marks: where level is
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = Math.max(1, u * .25);
    for (const sx of [-1, 1]) { ctx.beginPath(); ctx.moveTo(sx * u * 17, 0); ctx.lineTo(sx * u * 21, 0); ctx.stroke(); }
    if (!flatUp) {
      // the world's horizon, turned the way the phone is rolled
      ctx.rotate(roll * RAD);
      ctx.strokeStyle = levelRoll ? good : plain; ctx.lineWidth = Math.max(1.5, u * .45);
      ctx.beginPath(); ctx.moveTo(-u * 15, 0); ctx.lineTo(-u * 4, 0); ctx.moveTo(u * 4, 0); ctx.lineTo(u * 15, 0); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, u * 1.2, 0, 2 * Math.PI); ctx.stroke();
    }
    ctx.restore();
    // the figures, top middle
    const fs = Math.max(12, u * 3.4);
    ctx.save();
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const label = flatUp ? `Pitch ${signed(pitch)} · camera pointing ${pitch > 0 ? 'up' : 'down'}` : `Pitch ${signed(pitch)} · Roll ${signed(roll)}`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(0,0,0,.5)';
    ctx.fillRect(w / 2 - tw / 2 - fs * .6, fs * .5, tw + fs * 1.2, fs * 1.6);
    ctx.fillStyle = levelRoll && levelPitch ? good : '#fff';
    ctx.fillText(label, w / 2, fs * .75);
    ctx.restore();
  }

  // ── The map over the picture ───────────────────────────────────────────────
  // To check the position is right: you, the circle the GPS's ± makes, the
  // way the camera faces, and the stations near you, on the map the Stations
  // tab last used. It is Look Around's map (station-ar-map.js), a corner of the
  // picture; it asks the browser for map tiles and sends nothing of yours.
  function roleOfStation(s) {
    return Array.isArray(s.roles) && typeof primaryRole === 'function' ? primaryRole(s) : 'field';
  }
  function syncMap() {
    const el = $('cam-map');
    if (!el) return;
    if (!prefs().map || cam !== 'on') { closeMap(); return; }
    if (typeof StationArMap === 'undefined') { say('The map is not available on this page.', 'warn'); return; }
    if (!mapUp || !el.classList.contains('leaflet-container')) {
      mapUp = StationArMap.open(el, id => pickStation(id));
      mapKey = '';
      if (!mapUp) { say('The map could not be made here — it needs a connection for its tiles.', 'warn'); return; }
    }
    el.hidden = false;
    StationArMap.resize();
    updateMap();
  }
  function closeMap() {
    const el = $('cam-map');
    if (mapUp && typeof StationArMap !== 'undefined') StationArMap.close();
    mapUp = false; mapKey = '';
    if (el) el.hidden = true;
  }
  function updateMap() {
    if (!mapUp || typeof StationArMap === 'undefined') return;
    const st = chosen();
    const list = suggestions.slice(0, SUGGEST_N).map(x => x.s);
    if (st && !list.includes(st)) list.push(st);
    let km = 0.5;
    if (st && gps && located(st)) km = Math.min(25, Math.max(0.3, metres(gps.lat, gps.lon, st.lat, st.lon) / 1000 * 1.3));
    else if (suggestions.length) km = Math.min(25, Math.max(0.5, suggestions[0].m / 1000 * 1.3));
    const key = `${list.map(s => s.id).join()}|${st ? st.id : ''}|${km.toFixed(1)}`;
    if (key !== mapKey) {
      mapKey = key;
      StationArMap.setStations(list.filter(located).map(s => ({ members: [{ s, role: roleOfStation(s) }] })), st ? st.id : null);
      StationArMap.setHere(gps ? { lat: gps.lat, lon: gps.lon } : null, km);
    } else if (gps) {
      StationArMap.setHere({ lat: gps.lat, lon: gps.lon }, km);
    }
    if (StationArMap.setAccuracy) StationArMap.setAccuracy(gps && known(gps.acc) ? gps.acc : null);
    StationArMap.setView(headingNow(), 60);
  }
  function toggleMap() { setPref('map', !prefs().map); }

  function toggleFull() {
    const el = $('cam-block');
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (el.requestFullscreen) el.requestFullscreen().then(() => fitStage(), () => {});
  }

  // The stamp over the live picture, a few times a second — the same drawing
  // the photo gets, at the size it is shown.
  // The numbers under it follow at a slower pace: they are read, not watched.
  let lastRead = 0;
  function loop() {
    if (raf) return;
    const tick = t => {
      raf = 0;
      if (cam !== 'on' || !$('cam-overlay')) return;
      if (pano) panoTick(t);
      if (t - lastPaint >= PREVIEW_MS) { lastPaint = t; paintPreview(); paintPano(); }
      if (t - lastRead >= 500) { lastRead = t; paintReadout(); updateMap(); }
      if (t - lastCheck >= 1000) { lastCheck = t; checkPicture(); }
      if (cam !== 'on') return;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  function paintPreview() {
    const cv = $('cam-overlay'), st = $('cam-stage');
    if (!cv || !st || typeof PhotoStamp === 'undefined') return;
    const r = st.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    if (cam !== 'on') return;
    // During a sweep the stamp goes on the panorama, not on each frame: the
    // picture is left clear but for the level.
    if (!pano) PhotoStamp.draw(ctx, w, h, facts(new Date()));
    drawLevel(ctx, w, h);
  }

  // ── What the stamp says, now ───────────────────────────────────────────────

  function chosen() {
    if (pick && pick.by === 'none') return null;
    if (pick && pick.by === 'hand') return stationById(pick.id);
    const top = suggestions.find(x => x.m <= MATCH_M);
    return top ? top.s : null;
  }
  function stationHow() {
    if (pick && pick.by === 'none') return 'none';
    if (pick && pick.by === 'hand') return 'picked';
    return chosen() ? 'suggested' : (stations().length ? 'none-near' : 'no-list');
  }

  // Height: the GPS's with its datum; else the ground's in AHD.
  function heightNow() {
    if (gps && known(gps.alt)) return { m: gps.alt, ref: appleOs() ? 'MSL' : 'HAE', source: 'gps', accuracy: gps.altAcc };
    if (ground && known(ground.m)) return { m: ground.m, ref: 'AHD', source: ground.source, accuracy: null };
    return null;
  }

  // The facts at `when` — the stamp's, the EXIF's and the record's.
  function facts(when) {
    const st = chosen();
    const h = heightNow();
    const heading = headingNow();
    return {
      lat: gps ? gps.lat : null, lon: gps ? gps.lon : null, accuracy: gps ? gps.acc : null,
      alt: h ? h.m : null, altRef: h ? h.ref : null, height: h,
      heading, headingRef: 'T', pitch: pitchNow(), roll: rollNow(),
      when: PhotoStamp.moment(when, zoneName(when)),
      station: brief(st), how: stationHow(), suggested: suggestions.map(x => x.s.id),
      project: prefs().project,
      locality: prefs().place && locality ? locality.name : '',
      caption,
    };
  }
  function brief(st) { return st ? { id: st.id, name: st.name, number: st.station_number || '' } : null; }

  // ── Suggestions ────────────────────────────────────────────────────────────
  // The stations a photo here is likely to be of, best first, each with why:
  // where you stand, the last photo's, in the camera's view, nearest.
  function suggest(list, here, heading, last) {
    if (!here || !known(here.lat) || !known(here.lon)) return [];
    const at = Math.max(AT_M, known(here.acc) ? here.acc : 0);
    const box = FAR_KM / 100 + 0.02;
    const near = [];
    for (const s of list) {
      if (!located(s) || Math.abs(s.lat - here.lat) > box || Math.abs(s.lon - here.lon) > box * 1.2) continue;
      const m = metres(here.lat, here.lon, s.lat, s.lon);
      if (m > FAR_KM * 1000) continue;
      const b = bearingDeg(here.lat, here.lon, s.lat, s.lon);
      near.push({ s, m, b, view: known(heading) && m > at && angleOff(heading, b) <= VIEW_HALF });
    }
    near.sort((a, b) => a.m - b.m || (a.s.id < b.s.id ? -1 : 1));
    const pool = near.filter(x => x.m <= NEAR_KM * 1000);
    const from = pool.length ? pool : near.slice(0, SUGGEST_N);
    const rank = x => {
      if (x.m <= at) return 0;
      if (x.s.id === last && x.m <= STICKY_KM * 1000) return 1;
      if (x.view && x.m <= STICKY_KM * 1000) return 2;
      return 3;
    };
    return from
      .map(x => Object.assign(x, { why: ['here', 'last', 'view', 'near'][rank(x)] }))
      .sort((a, b) => rank(a) - rank(b) || a.m - b.m)
      .slice(0, SUGGEST_N);
  }
  function resuggest() {
    if (!gps) { suggestions = []; return; }
    suggestAt = { lat: gps.lat, lon: gps.lon };
    suggestions = suggest(stations(), gps, headingNow(), lastId);
    // A station picked by hand is let go two kilometres from it.
    if (pick && pick.by === 'hand') {
      const s = stationById(pick.id);
      if (!located(s) || metres(gps.lat, gps.lon, s.lat, s.lon) > STICKY_KM * 1000) {
        pick = null;
        say(`${s ? s.name : 'The station you picked'} is more than ${STICKY_KM} km away now, so the stamp is back on the suggestion.`, 'warn');
      }
    }
    paintStation();
  }

  function pickStation(id) {
    const s = stationById(id);
    if (!s) return;
    pick = { id, by: 'hand' };
    find = '';
    paintStation();
    paintPreview();
    announce(`${s.name} will be printed on the photos, and they will be filed under it.`);
  }
  function pickNone() {
    pick = { id: null, by: 'none' };
    paintStation();
    paintPreview();
    announce('No station on the photos.');
  }
  function pickAuto() {
    pick = null;
    resuggest();
    paintPreview();
  }
  function findStation(text) {
    find = String(text || '');
    const el = $('cam-hits');
    if (el) el.innerHTML = hitsHtml();
  }
  // A station by name, number or ALERT address — the Stations tab's own
  // matcher where it is loaded — nearest first when there is a fix.
  function hits(q) {
    const t = String(q || '').trim();
    if (!t) return [];
    const prep = typeof prepareSearch === 'function' ? prepareSearch(t) : null;
    const out = [];
    for (const s of stations()) {
      const ok = prep && typeof stationMatchesSearch === 'function'
        ? stationMatchesSearch(s, prep)
        : (s.name || '').toLowerCase().includes(t.toLowerCase()) || String(s.station_number || '').includes(t);
      if (ok && located(s)) out.push(s);
    }
    if (gps) out.sort((a, b) => metres(gps.lat, gps.lon, a.lat, a.lon) - metres(gps.lat, gps.lon, b.lat, b.lon));
    return out.slice(0, 10);
  }
  function setCaption(text) {
    caption = String(text || '').slice(0, 200);
    const input = $('cam-caption');
    if (input && input.value !== caption) input.value = caption;
    paintCaptions();
    paintPreview();
  }
  function tapCaption(i) {
    const c = CAPTIONS[i];
    setCaption(caption === c ? '' : c);
  }

  // ── The shutter ────────────────────────────────────────────────────────────

  async function shoot() {
    // During a sweep the shutter ends it.
    if (pano) { panoFinish(); return; }
    const v = $('cam-video');
    if (shooting || cam !== 'on' || !v || !v.videoWidth) return;
    // A camera the phone has taken back gives a black photo: started again
    // instead, and the photo left to be taken once the picture is back.
    if (!track || track.readyState !== 'live' || track.muted) {
      revives = 0;
      revive();
      return;
    }
    shooting = true;
    paintControls();
    const when = new Date();
    const f = facts(when);
    flash();
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (_) { /* no buzz */ }
    try {
      const scale = Math.min(1, MAX_PX / Math.max(v.videoWidth, v.videoHeight));
      const W = Math.round(v.videoWidth * scale), H = Math.round(v.videoHeight * scale);
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      // A digital zoom is the middle of the frame; the camera's own is already in it.
      const dz = !zoomHw && zoom > 1 ? zoom : 1;
      const sw = v.videoWidth / dz, sh = v.videoHeight / dz;
      cv.getContext('2d').drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, W, H);
      await keepShot(cv, f, { source: 'camera', zoom });
    } catch (err) {
      say(`The photo could not be kept — ${(err && err.message) || err}.`, 'error');
    } finally {
      shooting = false;
      paintControls();
    }
  }

  // ── Pano ───────────────────────────────────────────────────────────────────
  // A panorama, swept by hand. 🌄 starts it and the phone is turned slowly on
  // the spot. Each time the camera has turned PANO_STEP° the picture is
  // grabbed, turned level by the phone's roll, and its middle kept (a JPEG,
  // so forty of them fit in a phone's memory). The shutter, or a full circle,
  // ends it: the kept middles are laid side by side on one wide canvas by
  // their headings — on a cylinder, at the field of view a phone's camera has
  // (VIEW_HALF, 66° across its long side) — moved a little where two
  // neighbours' pictures agree better than the compass on where they meet
  // (the compass lags and drifts; the pictures do not), the whole chain then
  // held to the compass end to end, faded into each other over PANO_FEATHER°,
  // and kept by keepShot like any other photo, stamp and all.
  //
  // How far the phone has turned is read from its attitude (headingOf), not
  // from true north: an iPhone's gyro turns smoothly where its compass jumps,
  // and a compass with no north in it still knows how far it has turned. True
  // north, where there is one, is added once, for the stamp.

  function sweepAngle() { return vec && typeof StationAR !== 'undefined' ? StationAR.headingOf(vec) : null; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }

  // The frame's shape as it is kept: scaled to PANO_STRIP_H tall, its focal
  // length in those pixels (from the long side's 66°, and the camera's own
  // zoom where it has one), and how much either side of its middle is kept.
  function panoGeom(vw, vh, zf) {
    const s = Math.min(1, PANO_STRIP_H / vh);
    const f = (Math.max(vw, vh) * s / 2) / Math.tan(VIEW_HALF * RAD) * (zf || 1);
    const hfovHalf = Math.atan((vw * s / 2) / f) / RAD;
    const half = Math.min(PANO_HALF, hfovHalf * 0.92);
    return { vw, vh, s, f, hfovHalf, half, w: Math.ceil(2 * f * Math.tan(half * RAD)), h: Math.round(vh * s),
             gap: Math.min(PANO_GAP, 2 * half - PANO_FEATHER - 2) };
  }

  function panoStart() {
    if (pano) { panoCancel(); return; }
    if (cam !== 'on' || shooting) return;
    if (!known(sweepAngle())) {
      say('Pano needs the compass to tell how far the phone has turned, and this browser gives none yet — on a computer there is usually none.', 'warn');
      return;
    }
    // The field of view is known at the camera's widest; a digital zoom would only crop the view.
    if (zoom > zoomBounds().min + 0.01) setZoom(zoomBounds().min);
    pano = { phase: 'sweeping', frames: [], dir: 0, cum: 0, last: null, at: 0, speed: 0,
             raw0: null, a0: 0, trueOff: null, hint: '', grabbing: false, geom: null };
    paintControls();
    paintPano();
    paintPreview();
    say('Pano: hold the phone upright and level, and turn slowly on the spot. Press the shutter to finish.', 'info');
    announce('Panorama started. Turn slowly on the spot, holding the phone level; press the shutter to finish.');
  }
  function panoCancel(why) {
    if (!pano || pano.phase === 'stitching') return;
    pano = null;
    paintControls();
    paintPano();
    say(why || 'Panorama cancelled — nothing kept.', why ? 'warn' : 'info');
  }

  // Every frame of the preview's loop, while a sweep is under way: how far the
  // phone has turned, how fast, whether it is level, and a frame when it has
  // turned far enough — and no further than the strips can still meet.
  function panoTick(now) {
    const p = pano;
    if (!p || p.phase !== 'sweeping') return;
    const raw = sweepAngle();
    if (!known(raw)) { p.hint = 'compass'; return; }
    if (p.last !== null) {
      const d = ((raw - p.last + 540) % 360) - 180;
      p.cum += d;
      const dt = Math.max(16, now - p.at) / 1000;
      p.speed += 0.3 * (Math.abs(d) / dt - p.speed);
    }
    p.last = raw;
    p.at = now;
    const t = headingNow();
    if (known(t)) p.trueOff = t - raw;
    const pitch = pitchNow(), roll = rollNow();
    const level = known(pitch) && known(roll) && Math.abs(roll) <= PANO_ROLL && Math.abs(pitch) <= PANO_PITCH;
    let hint = level ? '' : 'level';
    const n = p.frames.length;
    if (!n) {
      if (level && !p.grabbing) panoGrab(p, raw, pitch, roll);
    } else {
      if (!p.dir && Math.abs(p.cum - p.a0) >= 5) p.dir = Math.sign(p.cum - p.a0);
      const ahead = p.dir ? (p.cum - p.frames[n - 1].a) * p.dir : 0;
      if (p.geom && ahead > p.geom.gap) hint = 'back';
      if (level && !p.grabbing && p.dir && p.geom && ahead >= PANO_STEP && ahead <= p.geom.gap) panoGrab(p, raw, pitch, roll);
    }
    if (!hint && p.speed > PANO_FAST && n) hint = 'fast';
    p.hint = hint;
  }

  function panoGrab(p, raw, pitch, roll) {
    const v = $('cam-video');
    if (!v || !v.videoWidth || !v.videoHeight) return;
    if (p.geom && (p.geom.vw !== v.videoWidth || p.geom.vh !== v.videoHeight)) {
      panoCancel('The picture changed shape (the phone turned on its side?) — the panorama was stopped. Press 🌄 to start again.');
      return;
    }
    if (!p.geom) p.geom = panoGeom(v.videoWidth, v.videoHeight, zoomHw ? zoom : 1);
    const g = p.geom;
    const cv = document.createElement('canvas');
    cv.width = g.w; cv.height = g.h;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#000';
    cx.fillRect(0, 0, g.w, g.h);
    // Levelled: turned back by the phone's roll about the middle of the picture.
    cx.translate(g.w / 2, g.h / 2);
    cx.rotate(-roll * RAD);
    cx.scale(g.s, g.s);
    cx.drawImage(v, -v.videoWidth / 2, -v.videoHeight / 2);
    if (!p.frames.length) {
      p.raw0 = raw; p.a0 = p.cum;
      p.when = new Date();
      p.facts = facts(p.when);
    }
    const frame = { a: p.cum, pitch, roll, cv, blob: null };
    p.frames.push(frame);
    p.grabbing = true;
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) { /* no buzz */ }
    cv.toBlob(b => {
      if (b) { frame.blob = b; frame.cv = null; }
      p.grabbing = false;
    }, 'image/jpeg', 0.9);
    // A full circle, or as many frames as are kept: finished by itself.
    const turned = Math.abs(frame.a - p.a0);
    if (turned + 2 * g.half >= 360 + PANO_FEATHER || p.frames.length >= PANO_MAX_FRAMES) setTimeout(panoFinish, 0);
  }

  async function panoFinish() {
    const p = pano;
    if (!p || p.phase !== 'sweeping') return;
    if (p.frames.length < 2) {
      say('Turn a little further first — a panorama needs at least two frames.', 'warn');
      return;
    }
    p.phase = 'stitching';
    shooting = true;
    paintControls();
    paintPano();
    say('Joining the panorama…', 'info');
    try {
      const out = await panoStitch(p);
      const f = Object.assign({}, p.facts, { heading: out.heading, headingRef: 'T', pitch: out.pitch, roll: 0 });
      flash();
      await keepShot(out.cv, f, { source: 'camera-pano', pano: out.meta });
    } catch (err) {
      say(`The panorama could not be made — ${(err && err.message) || err}.`, 'error');
    } finally {
      if (pano === p) pano = null;
      shooting = false;
      paintControls();
      paintPano();
    }
  }

  // Columns x0…x1 of `ctx` from one kept frame, column x looking theta(x)°
  // off the frame's middle: the frame's column at that angle (f·tan θ from
  // its middle), squeezed by cos θ — a flat picture laid onto a cylinder.
  function panoWarp(ctx, src, g, x0, x1, ppd, theta, top, alpha) {
    const sc = ppd / (g.f * RAD), hh = g.h * sc, cxs = g.w / 2, half = 0.5 / ppd;
    for (let x = x0; x < x1; x++) {
      const t = theta(x + 0.5);
      const xs0 = cxs + g.f * Math.tan((t - half) * RAD), xs1 = cxs + g.f * Math.tan((t + half) * RAD);
      if (xs0 < 0 || xs1 > g.w) continue;
      const al = alpha ? alpha(x + 0.5) : 1;
      if (al <= 0) continue;
      const c = Math.cos(t * RAD);
      ctx.globalAlpha = al;
      ctx.drawImage(src, xs0, 0, Math.max(0.25, xs1 - xs0), g.h, x, top + hh * (1 - c) / 2, 1, hh * c);
    }
    ctx.globalAlpha = 1;
  }

  // A frame small and grey, on the cylinder at PANO_LOW_PPD pixels a degree:
  // what two neighbours are compared on.
  function panoLow(src, g) {
    const sc = PANO_LOW_PPD / (g.f * RAD);
    const w = Math.max(8, Math.round(2 * g.half * PANO_LOW_PPD)), h = Math.max(8, Math.round(g.h * sc));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    panoWarp(cx, src, g, 0, w, PANO_LOW_PPD, x => x / PANO_LOW_PPD - g.half, 0, null);
    const d = cx.getImageData(0, 0, w, h).data;
    const grey = new Float32Array(w * h);
    for (let i = 0; i < grey.length; i++) grey[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2];
    return { w, h, grey, sc };
  }

  // Where frame B sits from frame A, by their pictures: B is d° on from A by
  // the compass and dyPred low pixels lower by the tilt; every shift within
  // PANO_SEARCH° and three pixels of that is tried, and the best kept if the
  // two agree well (a correlation of PANO_MATCH or better) and it is not at
  // the edge of the search (which would mean the answer lies beyond it).
  // Null where the pictures cannot say: sky, fog, a blank wall.
  function panoMatch(A, B, d, dyPred) {
    const ppd = PANO_LOW_PPD, S = Math.round(PANO_SEARCH * ppd), base = Math.round(d * ppd), dy0 = Math.round(dyPred || 0);
    let best = null;
    for (let i = -S; i <= S; i++) {
      const off = base + i;
      const xa0 = Math.max(0, off), xa1 = Math.min(A.w, B.w + off);
      if (xa1 - xa0 < 8) continue;
      for (let dy = dy0 - 3; dy <= dy0 + 3; dy++) {
        const ya0 = Math.max(Math.round(A.h * 0.2), Math.round(B.h * 0.2) + dy);
        const ya1 = Math.min(Math.round(A.h * 0.8), Math.round(B.h * 0.8) + dy);
        if (ya1 - ya0 < 8) continue;
        let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
        for (let y = ya0; y < ya1; y += 2) {
          const ra = y * A.w, rb = (y - dy) * B.w - off;
          for (let x = xa0; x < xa1; x += 2) {
            const va = A.grey[ra + x], vb = B.grey[rb + x];
            n++; sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb;
          }
        }
        const vA = saa - sa * sa / n, vB = sbb - sb * sb / n;
        if (vA <= n || vB <= n) continue;     // flat: nothing to match on
        const r = (sab - sa * sb / n) / Math.sqrt(vA * vB);
        if (!best || r > best.r) best = { r, i, dy };
      }
    }
    if (!best || best.r < PANO_MATCH || Math.abs(best.i) === S) return null;
    return { d: (base + best.i) / ppd, dy: best.dy, r: best.r };
  }

  async function panoStitch(p) {
    const g = p.geom;
    const fr = p.frames.slice().sort((x, y) => x.a - y.a);
    const srcs = [];
    for (const x of fr) srcs.push(x.cv || await createImageBitmap(x.blob));
    const n = fr.length - 1;
    // By the compass and the tilt: each frame's place across (degrees from
    // the first) and its top (pixels, so that every frame's horizon meets).
    const a = fr.map(x => x.a - fr[0].a);
    const tilt = fr.map(x => -g.f * Math.tan((x.pitch || 0) * RAD));
    // By the pictures, neighbour to neighbour…
    const low = srcs.map(s => panoLow(s, g));
    const pos = [0], top = [tilt[0]];
    let matched = 0;
    for (let k = 1; k <= n; k++) {
      const m = panoMatch(low[k - 1], low[k], a[k] - a[k - 1], (tilt[k] - tilt[k - 1]) * low[k].sc);
      if (m) matched++;
      pos.push(pos[k - 1] + (m ? m.d : a[k] - a[k - 1]));
      top.push(top[k - 1] + (m ? m.dy / low[k].sc : tilt[k] - tilt[k - 1]));
    }
    // …then held to the compass and the tilt end to end, the difference
    // shared along the chain — or the compass alone, where the two disagree
    // by more than a quarter of the turn.
    const errX = pos[n] - a[n], errY = top[n] - tilt[n];
    const aligned = matched > 0 && Math.abs(errX) <= Math.max(2, 0.25 * a[n]);
    for (let k = 0; k <= n; k++) {
      const w = a[n] ? a[k] / a[n] : 0;
      pos[k] = aligned ? pos[k] - errX * w : a[k];
      top[k] = aligned ? top[k] - errY * w : tilt[k];
    }
    // The canvas: the turn (a full circle at most), at the frames' own scale
    // or less, and the band of height every frame fills.
    const start = pos[0] - g.half, end = Math.min(pos[n] + g.half, start + 360);
    const ppd = Math.min(g.f * RAD, PANO_MAX_W / (end - start));
    const sc = ppd / (g.f * RAD);
    const c = Math.cos(g.half * RAD);
    let lo = -Infinity, hi = Infinity;
    fr.forEach((x, k) => {
      const m = (g.w / 2) * Math.abs(Math.sin((x.roll || 0) * RAD));   // the corners levelling turned in
      lo = Math.max(lo, top[k] + g.h * (1 - c) / 2 + m);
      hi = Math.min(hi, top[k] + g.h * (1 + c) / 2 - m);
    });
    if (hi - lo < 0.25 * g.h) throw new Error('the phone tipped up and down too far while turning — hold it level and try again');
    const W = Math.max(1, Math.round((end - start) * ppd)), H = Math.max(1, Math.round((hi - lo) * sc));
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingQuality = 'high';
    fr.forEach((x, k) => {
      const seamIn = k ? (pos[k - 1] + pos[k]) / 2 - PANO_FEATHER / 2 : null;
      const L = k ? Math.max(seamIn, pos[k] - g.half) : start;
      const R = k < n ? Math.min((pos[k] + pos[k + 1]) / 2 + PANO_FEATHER / 2, pos[k] + g.half) : pos[k] + g.half;
      const x0 = Math.max(0, Math.floor((L - start) * ppd)), x1 = Math.min(W, Math.ceil((R - start) * ppd));
      panoWarp(ctx, srcs[k], g, x0, x1, ppd, X => X / ppd + start - pos[k], (top[k] - lo) * sc,
        k ? X => clamp((X / ppd + start - seamIn) / PANO_FEATHER, 0, 1) : null);
    });
    srcs.forEach(s => { try { if (s.close) s.close(); } catch (_) { /* a canvas */ } });
    const trueAt = ang => (known(p.trueOff) && known(p.raw0) ? Math.round(norm360(p.raw0 + (ang + fr[0].a - p.a0) + p.trueOff) * 10) / 10 : null);
    const pitches = fr.map(x => x.pitch || 0);
    return {
      cv,
      heading: trueAt((start + end) / 2),
      pitch: pitches.reduce((s, x) => s + x, 0) / pitches.length,
      meta: {
        frames: fr.length, span: Math.round((end - start) * 10) / 10, full: end - start >= 359.5,
        from: trueAt(start), to: trueAt(end), hfov: Math.round(2 * g.hfovHalf * 10) / 10,
        matched, pairs: n, aligned, drift: Math.round(errX * 10) / 10,
      },
    };
  }

  // The strip over the picture: the circle the sweep is going round, the
  // frames taken so far, where the camera points now — and the hint.
  const PANO_HINTS = {
    level: 'Hold level — upright, not leaning, not pointing up or down',
    back: 'Too far without a frame — turn back a little',
    fast: 'Slower — turning fast blurs the frames',
    compass: 'Waiting for the compass…',
  };
  function paintPano() {
    const box = $('cam-pano');
    if (!box) return;
    box.hidden = !pano;
    if (!pano) return;
    const p = pano, g = p.geom, n = p.frames.length;
    const hint = $('cam-pano-hint');
    if (hint) {
      const span = n ? Math.round(Math.abs(p.frames[n - 1].a - p.a0) + 2 * (g ? g.half : PANO_HALF)) : 0;
      const text = p.phase === 'stitching' ? 'Joining the frames…'
        : PANO_HINTS[p.hint] || (!n ? 'Hold the phone level to start'
          : `Turn slowly ${p.dir > 0 ? 'right' : p.dir < 0 ? 'left' : 'right or left'} · ${n} frame${n === 1 ? '' : 's'} · ${Math.min(360, span)}° · shutter to finish`);
      if (hint.textContent !== text) hint.textContent = text;
      hint.classList.toggle('is-warn', !!PANO_HINTS[p.hint] && p.phase !== 'stitching');
      hint.classList.toggle('is-level', p.hint === 'level');
    }
    const bar = $('cam-pano-bar');
    if (!bar) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(bar.clientWidth * dpr)), h = Math.max(1, Math.round(bar.clientHeight * dpr));
    if (bar.width !== w || bar.height !== h) { bar.width = w; bar.height = h; }
    const ctx = bar.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(0, 0, w, h);
    const half = g ? g.half : PANO_HALF, dir = p.dir || 1;
    const X = deg => (deg + half) / 360 * w;
    ctx.fillStyle = 'rgba(61,220,132,.55)';
    for (const fr of p.frames) {
      const at = (fr.a - p.a0) * dir;
      ctx.fillRect(X(at - half), h * 0.2, Math.max(1, X(at + half) - X(at - half)), h * 0.6);
    }
    ctx.fillStyle = '#3ddc84';
    for (const fr of p.frames) ctx.fillRect(X((fr.a - p.a0) * dir) - dpr, h * 0.12, 2 * dpr, h * 0.76);
    if (n) {
      const now = clamp((p.cum - p.a0) * dir, -half, 360 - half);
      ctx.fillStyle = PANO_HINTS[p.hint] ? '#ffb020' : '#fff';
      ctx.fillRect(X(now) - 1.5 * dpr, 0, 3 * dpr, h);
    }
  }

  function flash() {
    const el = $('cam-flash');
    if (!el) return;
    el.classList.remove('is-on');
    void el.offsetWidth;
    el.classList.add('is-on');
  }

  // A photo from the phone's own camera app, or chosen from its gallery: the
  // full sensor, its HDR and its zoom, stamped with the GPS and the station
  // as they are when it comes back. Its own EXIF wins where it has a
  // position, a heading or a time — the camera app knew the shutter, this tab
  // only knows when the photo arrived; a heading it does not have is left off
  // rather than read off a phone that has since been lowered.
  async function fromFiles(list) {
    const files = Array.from(list || []).filter(f => /^image\//.test(f.type || '') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name || ''));
    if (!files.length) return;
    for (const file of files) {
      try {
        const buf = await file.arrayBuffer();
        const meta = PhotoMeta.read(buf);
        let bmp = null;
        try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
        catch (_) { try { bmp = await createImageBitmap(file); } catch (__) { bmp = null; } }
        if (!bmp) throw new Error('this browser cannot draw that photo (a HEIC in Chrome or Firefox — choose Most Compatible in the iPhone\'s camera settings)');
        const when = meta.taken && meta.taken.iso ? new Date(meta.taken.iso) : new Date();
        const f = facts(when);
        f.heading = null;
        f.fixUsed = true;
        // A photo with no position of its own is given the phone's — but only
        // one just taken, as the camera app's is. One from the gallery, taken
        // more than ten minutes ago, is not stamped with where the phone is
        // now: it says nothing of where rather than something wrong.
        const fresh = !(meta.taken && meta.taken.iso) || Math.abs(Date.now() - Date.parse(meta.taken.iso)) < 10 * 60e3;
        if (!meta.gps && !fresh) {
          Object.assign(f, { lat: null, lon: null, accuracy: null, alt: null, altRef: null, height: null, locality: '', fixUsed: false });
          if (!pick) { f.station = null; f.how = 'none-near'; f.suggested = []; }
        }
        if (meta.gps) {
          // Far from where the phone is now (or with no fix to compare), the
          // phone's town and height are not the photo's.
          const near = gps && metres(gps.lat, gps.lon, meta.gps.lat, meta.gps.lon) <= GROUND_M * 4;
          if (!near) Object.assign(f, { alt: null, altRef: null, height: null, locality: '' });
          if (!gps || metres(gps.lat, gps.lon, meta.gps.lat, meta.gps.lon) > LOCALITY_M) f.locality = '';
          f.fixUsed = false;
          f.lat = meta.gps.lat; f.lon = meta.gps.lon;
          f.accuracy = known(meta.gps.accuracy) ? meta.gps.accuracy : null;
          if (known(meta.gps.heading)) { f.heading = meta.gps.heading; f.headingRef = meta.gps.headingRef || 'T'; }
          // Its height too, where it wrote one — above sea level, as EXIF has it.
          if (known(meta.gps.alt)) {
            f.alt = meta.gps.alt; f.altRef = meta.gps.altRef || 'MSL';
            f.height = { m: f.alt, ref: f.altRef, source: 'exif', accuracy: null };
          }
          // Where the photo says it was taken may not be where the phone is
          // now: the station is suggested for the photo's own place, unless
          // somebody has picked one (or none).
          if (!pick) {
            const sug = suggest(stations(), { lat: f.lat, lon: f.lon, acc: f.accuracy }, f.heading, lastId);
            const top = sug.find(x => x.m <= MATCH_M);
            f.station = brief(top ? top.s : null);
            f.how = top ? 'suggested' : (stations().length ? 'none-near' : 'no-list');
            f.suggested = sug.map(x => x.s.id);
          }
        }
        f.pitch = null;
        const scale = Math.min(1, MAX_PX / Math.max(bmp.width, bmp.height));
        const W = Math.round(bmp.width * scale), H = Math.round(bmp.height * scale);
        const cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        cv.getContext('2d').drawImage(bmp, 0, 0, W, H);
        try { bmp.close(); } catch (_) { /* gone */ }
        await keepShot(cv, f, { source: 'camera-app', file: file.name, exif: !!meta.gps });
      } catch (err) {
        say(`${file.name}: not kept — ${(err && err.message) || err}.`, 'error');
      }
    }
    const input = $('cam-files');
    if (input) input.value = '';
  }

  function toBlob(cv, quality) {
    return new Promise((resolve, reject) => cv.toBlob(b => (b ? resolve(b) : reject(new Error('the browser would not encode the photo'))), 'image/jpeg', quality));
  }
  async function scaled(cv, px, quality) {
    const s = Math.min(1, px / Math.max(cv.width, cv.height));
    const t = document.createElement('canvas');
    t.width = Math.max(1, Math.round(cv.width * s)); t.height = Math.max(1, Math.round(cv.height * s));
    const cx = t.getContext('2d');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(cv, 0, 0, t.width, t.height);
    return new Uint8Array(await (await toBlob(t, quality)).arrayBuffer());
  }
  async function sha256(bytes) {
    if (typeof FieldPhotos !== 'undefined' && FieldPhotos.sha256) return FieldPhotos.sha256(bytes);
    const d = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, '0')).join('');
  }

  // Stamp it, write its EXIF, and keep it — the photo, its thumbnail, a small
  // icon for this tab's list, and the record the database will be sent.
  async function keepShot(cv, f, from) {
    const W = cv.width, H = cv.height;
    PhotoStamp.draw(cv.getContext('2d'), W, H, f);
    const raw = new Uint8Array(await (await toBlob(cv, QUALITY)).arrayBuffer());
    const stationLine = PhotoStamp.stationText(f.station);
    const description = [stationLine, f.caption].filter(Boolean).join(' — ');
    const jpeg = PhotoStamp.withExif(raw, PhotoStamp.app1({
      lat: f.lat, lon: f.lon, accuracy: f.accuracy, alt: f.alt, heading: f.heading, headingRef: f.headingRef,
      when: f.when, width: W, height: H, description,
    }));
    const thumb = await scaled(cv, THUMB_PX, 0.82);
    const icon = await scaled(cv, ICON_PX, 0.75);
    const sha = await sha256(jpeg);
    // A panorama says so in its name: floodnet-<station>-<time>-pano.jpg.
    const name = from.pano ? PhotoStamp.fileName(f).replace(/\.jpg$/, '-pano.jpg') : PhotoStamp.fileName(f);
    const meta = PhotoMeta.read(jpeg);
    const record = PhotoMeta.record({
      meta, name, size: jpeg.length, type: 'image/jpeg', converted: false, width: W, height: H, caption: f.caption,
      pos: known(f.lat) && known(f.lon) ? { lat: f.lat, lon: f.lon, placement: 'exif', accuracy: f.accuracy } : null,
      heading: known(f.heading) ? { deg: f.heading, ref: f.headingRef || 'T' } : null,
      altitude: known(f.alt) ? { m: Math.round(f.alt * 100) / 100, ref: f.altRef } : null,
      taken: { local: f.when.local, iso: f.when.iso, source: 'exif', zone: 'exif' },
      pitch: known(f.pitch) ? Math.round(f.pitch * 10) / 10 : null,
    });
    const st = f.station;
    const how = f.how;
    record.meta.capture = {
      app: PhotoStamp.SOFTWARE, version: typeof APP_VERSION !== 'undefined' ? APP_VERSION : null,
      source: from.source, file: from.file || null,
      gps: gps && f.fixUsed !== false ? { fix_at: new Date(gps.at).toISOString(), age_s: Math.round(fixAge() / 1000),
                   altitude_accuracy_m: known(gps.altAcc) ? Math.round(gps.altAcc) : null } : null,
      heading: known(f.heading) ? { source: from.source === 'camera' || from.source === 'camera-pano' ? compass : 'exif', declination: +decl.toFixed(2),
                                    compass_accuracy: compassAcc } : null,
      height: f.height ? { source: f.height.source, ref: f.height.ref } : null,
      ground: ground && known(f.lat) && metres(ground.lat, ground.lon, f.lat, f.lon) <= GROUND_M * 4
        ? { m: Math.round(ground.m * 100) / 100, datum: 'AHD', source: ground.source, dataset: ground.dataset } : null,
      station: { how, suggested: f.suggested || [] },
      locality: f.locality ? { name: f.locality, source: 'OpenStreetMap' } : null,
      tilt: known(f.pitch) ? { pitch: Math.round(f.pitch * 10) / 10, roll: known(f.roll) ? Math.round(f.roll * 10) / 10 : null } : null,
      zoom: from.zoom && from.zoom > 1.01 ? Math.round(from.zoom * 10) / 10 : null,
      pano: from.pano || null,
      project: f.project || null,
    };
    // What is on the stamp is what the photo is filed under: the station, or
    // nobody's when somebody said "No station". With no station on the stamp
    // and nobody having said so — none within a kilometre, or no list on this
    // device — it is left to the database's own rule, which is the same rule.
    if (st) record.station_id = st.id;
    else if (how === 'none') record.station_id = null;

    const shot = {
      id: uuid(), at: f.when.ms, name, bytes: jpeg.length, sha, width: W, height: H,
      station: st ? { id: st.id, name: st.name, number: st.number } : null,
      caption: f.caption || '', lat: f.lat, lon: f.lon, accuracy: f.accuracy, heading: f.heading,
      record, status: 'waiting', tries: 0, next: 0, note: '', rowId: null, doneAt: null,
      icon: icon.buffer.slice(icon.byteOffset, icon.byteOffset + icon.byteLength),
      // A copy Safari would ask about, over the camera: kept for a press instead.
      copy: prefs().copy && asksBeforeDownload() ? 'wanted' : null,
    };
    await putShot(shot, { jpeg, thumb });
    shots.unshift(shot);
    if (st) lastId = st.id;
    persistStorage();
    if (prefs().copy && shot.copy !== 'wanted') saveCopy(shot.id);
    paintOutbox();
    paintControls();
    const where = st ? `filed under ${st.name}` : 'not filed under a station';
    const ready = signedIn() && prefs().auto;
    announce(`Photo taken, ${where}. ${ready ? 'Uploading.' : 'Kept on this device.'}`);
    say(`Photo taken — ${where}${ready ? '; uploading…' : signedIn() ? '; press Upload now to send it.' : '; kept on this device until you sign in.'}`, 'ok');
    pump();
    return shot;
  }

  // Ask the browser to keep this site's storage through a clear-out: a phone
  // short of space evicts a site's data otherwise, photos and all.
  let persistAsked = false;
  function persistStorage() {
    if (persistAsked || !navigator.storage || !navigator.storage.persist) return;
    persistAsked = true;
    navigator.storage.persist().catch(() => {});
  }

  // ── Kept on this device ────────────────────────────────────────────────────
  // IndexedDB, two stores: `shots` (a record each, with its icon) and `bytes`
  // (the photo as <id> and its thumbnail as <id>.thumb). ArrayBuffers rather
  // than Blobs, which older Safari would not store. Without IndexedDB — some
  // private windows — they are held in this page only, and the tab says so.

  function db() {
    if (dbP) return dbP;
    dbP = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined' || !indexedDB) { reject(new Error('this browser keeps no database')); return; }
      let req;
      try { req = indexedDB.open(DB_NAME, 1); } catch (err) { reject(err); return; }
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('shots')) d.createObjectStore('shots', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('bytes')) d.createObjectStore('bytes');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('the database would not open'));
      req.onblocked = () => reject(new Error('the database is held by another tab'));
    });
    dbP.catch(() => { memOnly = true; });
    return dbP;
  }
  function tx(stores, mode, fn) {
    return db().then(d => new Promise((resolve, reject) => {
      const t = d.transaction(stores, mode);
      let out;
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error || new Error('the database refused it'));
      t.onabort = () => reject(t.error || new Error('the database gave up — the device may be out of space'));
      out = fn(t);
    }));
  }
  function bare(shot) { const { _url, ...rest } = shot; return rest; }
  function putShot(shot, b) {
    if (memOnly) { mem.set(shot.id, b); return Promise.resolve(); }
    return tx(['shots', 'bytes'], 'readwrite', t => {
      t.objectStore('shots').put(bare(shot));
      if (b && b.jpeg) t.objectStore('bytes').put(b.jpeg.buffer.slice(b.jpeg.byteOffset, b.jpeg.byteOffset + b.jpeg.byteLength), shot.id);
      if (b && b.thumb) t.objectStore('bytes').put(b.thumb.buffer.slice(b.thumb.byteOffset, b.thumb.byteOffset + b.thumb.byteLength), `${shot.id}.thumb`);
    }).catch(err => {
      if (memOnly) { mem.set(shot.id, b); return; }
      throw err;
    });
  }
  function saveShot(shot) {
    if (memOnly) return Promise.resolve();
    return tx(['shots'], 'readwrite', t => { t.objectStore('shots').put(bare(shot)); }).catch(() => {});
  }
  function bytesOf(id) {
    if (memOnly) {
      const b = mem.get(id);
      return Promise.resolve(b ? { jpeg: b.jpeg || null, thumb: b.thumb || null } : { jpeg: null, thumb: null });
    }
    return tx(['bytes'], 'readonly', t => {
      const o = {}, s = t.objectStore('bytes');
      const a = s.get(id), b = s.get(`${id}.thumb`);
      a.onsuccess = () => { o.jpeg = a.result ? new Uint8Array(a.result) : null; };
      b.onsuccess = () => { o.thumb = b.result ? new Uint8Array(b.result) : null; };
      return o;
    });
  }
  function dropBytes(id) {
    if (memOnly) { mem.delete(id); return Promise.resolve(); }
    return tx(['bytes'], 'readwrite', t => { const s = t.objectStore('bytes'); s.delete(id); s.delete(`${id}.thumb`); }).catch(() => {});
  }
  function dropShot(id) {
    if (memOnly) { mem.delete(id); return Promise.resolve(); }
    return tx(['shots', 'bytes'], 'readwrite', t => {
      t.objectStore('shots').delete(id);
      const s = t.objectStore('bytes'); s.delete(id); s.delete(`${id}.thumb`);
    }).catch(() => {});
  }
  function loadShots() {
    return tx(['shots'], 'readonly', t => {
      const req = t.objectStore('shots').getAll();
      const out = { list: [] };
      req.onsuccess = () => { out.list = req.result || []; };
      return out;
    }).then(o => o.list);
  }

  // ── Sending them ───────────────────────────────────────────────────────────

  function waiting() { return shots.filter(s => s.status === 'waiting' || s.status === 'failed'); }

  // Whether the database has said this account may not add photos (0062: an
  // account waiting for approval, or a member who is not an editor). Until it
  // has answered nothing is assumed — the upload itself is what is refused.
  function notAnEditor() {
    return typeof Auth !== 'undefined' && Auth.known && Auth.known() && !Auth.mayWrite();
  }

  // One at a time, oldest first, whenever there is something to send and
  // somebody signed in who may send it.
  async function pump(force) {
    if (pumping) return;
    clearTimeout(pumpTimer);
    if (!signedIn() || notAnEditor() || (!prefs().auto && !force)) { paintOutbox(); return; }
    pumping = true;
    const logged = [];
    try {
      for (;;) {
        const now = Date.now();
        const next = waiting().filter(s => force || !s.next || s.next <= now).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        const out = await sendOne(next);
        if (out.log) logged.push(out.log);
        if (out.stop) break;
      }
    } finally {
      pumping = false;
    }
    if (logged.length) logOutcomes(logged);
    paintOutbox();
    // The next try, for whatever is still waiting.
    const later = waiting().map(s => s.next || 0).filter(Boolean);
    if (later.length) pumpTimer = setTimeout(() => pump(), Math.max(1000, Math.min(...later) - Date.now()));
  }

  // A network that is not there answers with a TypeError, or a status no
  // database gave; a database that said no answers with its SQLSTATE.
  function offline(err) {
    return err instanceof TypeError || !err || !err.status || err.status >= 500 || err.status === 408 || err.status === 429;
  }

  async function sendOne(shot) {
    shot.status = 'uploading';
    shot.note = 'Uploading…';
    paintShot(shot);
    let path = null, thumbPath = null;
    try {
      // Asked first, so a photo that went up before its answer was lost is not
      // sent twice; the database refuses a second copy anyway.
      const dup = await dbSelect(`field_photo?select=id,station_id,uploaded_by,created_at&sha256=eq.${shot.sha}&limit=1`);
      if (dup.length) {
        await finished(shot, 'already', dup[0].id, `Already in Flood-Net — added by ${dup[0].uploaded_by || 'someone'} on ${String(dup[0].created_at || '').slice(0, 10)}.`);
        return { log: logRow(shot, 'duplicate', dup[0]) };
      }
      const b = await bytesOf(shot.id);
      if (!b.jpeg) {
        shot.status = 'refused';
        shot.note = 'The photo\'s bytes are no longer on this device — it cannot be sent.';
        await saveShot(shot);
        paintShot(shot);
        return { log: logRow(shot, 'failed', null, shot.note) };
      }
      const id = uuid();
      path = `photo/${id}.jpg`;
      thumbPath = b.thumb ? `photo/${id}.thumb.jpg` : null;
      await dbUploadObject(BUCKET, path, new Blob([b.jpeg], { type: 'image/jpeg' }));
      if (thumbPath) await dbUploadObject(BUCKET, thumbPath, new Blob([b.thumb], { type: 'image/jpeg' }));
      const p = Object.assign({}, shot.record, {
        storage_path: path, thumb_path: thumbPath, content_type: 'image/jpeg', byte_size: shot.bytes, sha256: shot.sha,
      });
      let row;
      try {
        row = await dbRpc('add_field_photo', { p_photo: p });
      } catch (err) {
        await takeDown(path, thumbPath);
        path = null;
        if (err && err.status === 409) {
          // A copy of it the phone saved and somebody added first (0091) says so.
          const why = /Field Camera photo again/.test(err.message || '') ? err.message : '';
          await finished(shot, 'already', err.details || null,
            why ? `Already in Flood-Net — ${why}.` : 'Already in Flood-Net — somebody added the same photo a moment ago.');
          return { log: logRow(shot, 'duplicate', null, why) };
        }
        throw err;
      }
      await finished(shot, 'done', row && row.id, 'Uploaded.');
      if (row && typeof FieldPhotos !== 'undefined') {
        try { FieldPhotos.changed(); } catch (_) { /* its own */ }
      }
      return { log: logRow(shot, row && row.lat == null ? 'unplaced' : 'imported', row) };
    } catch (err) {
      if (path) await takeDown(path, thumbPath);
      const why = (err && err.message) || String(err);
      if (err && err.code === '42501') {
        // Signed in, but not as an editor: every photo would be told the same.
        shot.status = 'refused';
        shot.note = `Refused — ${why}. Field photos are added by editors; an administrator can add your address to the list.`;
        shot.code = err.code;
        await saveShot(shot);
        paintShot(shot);
        return { stop: true, log: logRow(shot, 'refused', null, why) };
      }
      if (err && err.denied) {
        // Signed out under us, or a session that ran out: it waits.
        shot.status = 'waiting';
        shot.note = 'Waiting — sign in again to send it.';
        await saveShot(shot);
        paintShot(shot);
        return { stop: true };
      }
      if (offline(err)) {
        shot.tries = (shot.tries || 0) + 1;
        shot.status = 'failed';
        const wait = RETRY_MS[Math.min(RETRY_MS.length - 1, shot.tries - 1)];
        shot.next = Date.now() + wait;
        shot.note = `No connection to Flood-Net (${why}) — trying again in ${wait < 60e3 ? `${wait / 1000} s` : `${wait / 60e3} min`}.`;
        await saveShot(shot);
        paintShot(shot);
        return { stop: true };
      }
      // The database said no — a rule, not the network. Said, and kept: a
      // station deleted since this device's list was loaded can be sent without
      // it (sendUnfiled).
      shot.status = 'refused';
      shot.note = `Refused — ${why}`;
      shot.code = (err && err.code) || null;
      await saveShot(shot);
      paintShot(shot);
      return { log: logRow(shot, 'refused', null, why) };
    }
  }

  async function takeDown(path, thumbPath) {
    try { await dbRemoveObject(BUCKET, path); } catch (_) { /* swept later */ }
    if (thumbPath) { try { await dbRemoveObject(BUCKET, thumbPath); } catch (_) { /* swept later */ } }
  }

  async function finished(shot, status, rowId, note) {
    shot.status = status;
    shot.rowId = typeof rowId === 'string' ? rowId : null;
    shot.note = note;
    shot.doneAt = Date.now();
    shot.next = 0;
    await saveShot(shot);
    // Its bytes stay while a copy of it is still to be saved.
    if (shot.copy !== 'wanted') await dropBytes(shot.id);
    paintShot(shot);
  }

  // What became of it, for the Review panel (0036) — best-effort, as the
  // Field Photos tab's own log is: a log that cannot be written never fails
  // the photo it is about.
  function logRow(shot, outcome, row, reason = '') {
    const r = {
      origin: 'upload', file_name: String(shot.name || 'photo.jpg').slice(0, 300), outcome,
      reason: String(reason || '').slice(0, 1000), sha256: shot.sha, byte_size: shot.bytes,
    };
    if (row && row.id) r.photo_id = row.id;
    if (row && row.station_id) r.station_id = row.station_id;
    return r;
  }
  async function logOutcomes(rows) {
    const batch = uuid();
    try {
      await dbRpc('log_field_photo_upload', { p_rows: rows.map(r => Object.assign({ batch_id: batch }, r)) });
    } catch (_) { /* the Review panel says what it can */ }
    if (typeof PhotoReview !== 'undefined' && PhotoReview.uploadsChanged) {
      try { PhotoReview.uploadsChanged(); } catch (_) { /* its own */ }
    }
  }

  function retry(id) {
    const s = shots.find(x => x.id === id);
    if (!s) return;
    if (s.status === 'failed' || s.status === 'refused') { s.status = 'waiting'; s.next = 0; s.note = ''; }
    pump(true);
  }
  function sendNow() {
    shots.forEach(s => { if (s.status === 'failed') s.next = 0; });
    pump(true);
  }
  // A photo the database refused for its station (one deleted since this
  // device's list was loaded): sent filed under nobody. The stamp keeps the
  // name; the viewer's "File under…" puts it right.
  async function sendUnfiled(id) {
    const s = shots.find(x => x.id === id);
    if (!s) return;
    s.record = Object.assign({}, s.record, { station_id: null });
    s.status = 'waiting'; s.next = 0; s.note = '';
    await saveShot(s);
    pump(true);
  }

  async function removeShot(id) {
    const s = shots.find(x => x.id === id);
    if (!s) return;
    // Not while it is on its way: the upload would finish and file it anyway,
    // and finished() would write it back onto this device.
    if (s.status === 'uploading') { say('That photo is uploading now — wait for it to finish, then remove it.', 'warn'); return; }
    if (s.status !== 'done' && s.status !== 'already') {
      const ok = typeof confirmDialog === 'function'
        ? await confirmDialog({ title: 'Remove this photo?', message: 'It has not been uploaded, and this device holds the only copy.',
                                confirm: 'Remove the photo', danger: true })
        : true;
      if (!ok) return;
    }
    shots = shots.filter(x => x.id !== id);
    forgetIcon(id);
    await dropShot(id);
    paintOutbox();
    paintControls();
  }
  async function clearDone() {
    const gone = shots.filter(s => s.status === 'done' || s.status === 'already');
    shots = shots.filter(s => !gone.includes(s));
    for (const s of gone) { forgetIcon(s.id); await dropShot(s.id); }
    paintOutbox();
  }
  // A copy on this device, the stamped JPEG with its EXIF, named floodnet-….
  async function saveCopy(id) {
    const s = shots.find(x => x.id === id);
    if (!s) return;
    const b = await bytesOf(id).catch(() => ({ jpeg: null }));
    if (!b.jpeg) { say('That photo has been uploaded and its bytes let go here — open it in Field Photos to save it.', 'warn'); return; }
    // On an iPhone or iPad a download is a question over the page; the share
    // sheet's Save Image puts it straight into Photos.
    if (asksBeforeDownload() && navigator.share && navigator.canShare) {
      try {
        const file = new File([b.jpeg], s.name, { type: 'image/jpeg' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file] });
          if (s.copy === 'wanted') {
            s.copy = 'saved';
            await saveShot(s);
            if (s.status === 'done' || s.status === 'already') await dropBytes(s.id);
            paintOutbox();
          }
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;   // closed the sheet: still waiting
      }
    }
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([b.jpeg], { type: 'image/jpeg' })), download: s.name,
    });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    if (s.copy === 'wanted') {
      s.copy = 'saved';
      await saveShot(s);
      if (s.status === 'done' || s.status === 'already') await dropBytes(s.id);
      paintOutbox();
    }
  }
  function openShot(id) {
    const s = shots.find(x => x.id === id);
    if (!s || !s.rowId || typeof FieldPhotos === 'undefined') return;
    FieldPhotos.openOne(s.rowId);
  }

  // ── Booting ────────────────────────────────────────────────────────────────
  // From init.js: open what this device kept, let go of lines a week old, and
  // send whatever is waiting — whichever tab is open. Then again whenever the
  // network comes back or the page comes back into view.
  function boot() {
    if (booted) return;
    booted = true;
    db().then(loadShots).then(list => {
      const now = Date.now();
      const old = list.filter(s => (s.status === 'done' || s.status === 'already') && s.doneAt && now - s.doneAt > KEEP_DONE_MS);
      old.forEach(s => dropShot(s.id));
      // A photo caught mid-upload by a closed page goes back in the queue.
      shots = list.filter(s => !old.includes(s))
        .map(s => (s.status === 'uploading' ? Object.assign(s, { status: 'waiting', note: '' }) : s))
        .sort((a, b) => b.at - a.at);
      paintOutbox();
      pump();
    }, () => { memOnly = true; paintOutbox(); });
    // Turning the phone: the stage takes the new shape at once, filling the
    // screen sideways (styles.css), not a moment later when the stream says.
    const turned = () => { fitStage(); const m = $('cam-map'); if (m && !m.hidden && typeof StationArMap !== 'undefined') StationArMap.resize(); };
    window.addEventListener('resize', turned);
    window.addEventListener('orientationchange', () => setTimeout(turned, 250));
    if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) {
      window.screen.orientation.addEventListener('change', () => setTimeout(turned, 100));
    }
    window.addEventListener('online', () => pump(true));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      pump();
      if (wanted && state.activeTab === 'camera') { holdWake(); resume(); }
    });
    // A page brought back from the browser's history cache has had its camera
    // taken away while it was kept.
    window.addEventListener('pageshow', e => { if (e.persisted) resume(); });
  }

  function authChanged() {
    paintOutbox();
    if (signedIn()) pump(true);
  }

  // ── Rendering ──────────────────────────────────────────────────────────────

  function say(text, kind) {
    msg = text ? { text, kind: kind || 'info' } : null;
    const el = $('cam-msg');
    if (el) el.innerHTML = msgHtml();
  }
  function msgHtml() {
    if (!msg) return '';
    const cls = msg.kind === 'error' ? 'txt-bad' : msg.kind === 'warn' ? 'txt-warn' : msg.kind === 'ok' ? 'txt-ok' : 'txt-muted';
    return `<span class="${cls}">${esc(msg.text)}</span>`;
  }

  function render() {
    const s = prefs();
    return `
  <div class="page cam-page" style="--page-max:1100px">
    <div class="panel cam-panel" id="cam-panel">
      <div class="panel-header"><h2>Field Camera</h2><span class="small" id="cam-sum">${sumHtml()}</span></div>
      <p class="small cam-lead">Photos taken here carry the stamp Solocator prints — the way the camera faced,
        the position and its ±, the height, the time — and the station they are of. Each is kept on this device,
        then goes into <strong>Field Photos</strong> under that station by itself, as soon as there is a signal.
        On the picture, <strong>${termHtml('pitch', WORDS.pitch)}</strong> is how far the camera points up (+) or down (−) and <strong>${termHtml('roll', WORDS.roll)}</strong> is how far the phone
        leans to one side; the line stays level with the ground and turns green within a degree. Pinch or use 1× 2× 3× to zoom, and 🗺️ shows
        where the phone thinks it is on a map. 🌄 <strong>${termHtml('Pano', WORDS.pano)}</strong> makes one wide photo: press it, then turn slowly on
        the spot, <strong>${termHtml('holding level', WORDS.level)}</strong>, and press the shutter to finish (or go all the way round).</p>
      <details class="cam-words small">
        <summary>What the words on this page mean</summary>
        <dl>${[['Pitch', WORDS.pitch], ['Roll', WORDS.roll], ['Pano', WORDS.pano], ['Hold level', WORDS.level]]
          .map(([t, m]) => `<dt>${esc(t)}</dt><dd>${esc(m)}</dd>`).join('')}</dl>
      </details>
      <div class="cam-block" id="cam-block">
        <div class="cam-stage" id="cam-stage" data-theme="dark" style="--cam-aspect: 4 / 3">
          <video id="cam-video" class="cam-video" playsinline muted hidden></video>
          <canvas id="cam-overlay" class="cam-overlay" aria-hidden="true"></canvas>
          <div class="cam-map" id="cam-map" hidden></div>
          <div class="cam-pano" id="cam-pano" hidden>
            <p class="cam-pano-hint" id="cam-pano-hint" role="status" title="${escAttr(WORDS.level)}"></p>
            <canvas class="cam-pano-bar" id="cam-pano-bar" aria-hidden="true"></canvas>
          </div>
          <div class="cam-flash" id="cam-flash" aria-hidden="true"></div>
          <div class="cam-idle" id="cam-idle">${idleHtml()}</div>
        </div>
        <div class="cam-zoom" id="cam-zoom" hidden></div>
        <div class="cam-controls" id="cam-controls">${controlsHtml()}</div>
        <div class="cam-readout small" id="cam-readout" aria-live="off">${readoutHtml()}</div>
      </div>
      <p class="small cam-msg" id="cam-msg" role="status">${msgHtml()}</p>
      <section class="cam-section" aria-labelledby="cam-station-h">
        <h3 id="cam-station-h">Station</h3>
        <div id="cam-station">${stationHtml()}</div>
      </section>
      <section class="cam-section" aria-labelledby="cam-caption-h">
        <h3 id="cam-caption-h">What the photo shows</h3>
        <div class="pill-row" id="cam-captions">${captionsHtml()}</div>
        <label class="cam-field small">Caption, also printed on the photo
          <input type="text" id="cam-caption" maxlength="200" value="${esc(caption)}" placeholder="e.g. Logger cabinet, door open"
                 oninput="FieldCamera.setCaption(this.value)">
        </label>
      </section>
      <details class="cam-section cam-settings">
        <summary>Settings</summary>
        <label class="cam-field small">Project line, printed above the time
          <input type="text" id="cam-project" maxlength="60" value="${esc(s.project)}"
                 oninput="FieldCamera.setPref('project', this.value)">
        </label>
        <label class="cam-check small"><input type="checkbox" id="cam-auto" ${s.auto ? 'checked' : ''}
          onchange="FieldCamera.setPref('auto', this.checked)"> Upload each photo by itself as soon as it can</label>
        <label class="cam-check small"><input type="checkbox" id="cam-copy" ${s.copy ? 'checked' : ''}
          onchange="FieldCamera.setPref('copy', this.checked)"> Also save a copy of each photo on this device${asksBeforeDownload()
            ? ' — on an iPhone or iPad, press Save a copy in the list below and choose Save Image' : ' (to your Downloads folder)'}</label>
        <label class="cam-check small"><input type="checkbox" id="cam-place" ${s.place ? 'checked' : ''}
          onchange="FieldCamera.setPref('place', this.checked)"> Print the town or locality (asks OpenStreetMap where you are)</label>
      </details>
    </div>
    <div class="panel" id="cam-out-panel">
      <div class="panel-header">
        <h2>On this device</h2>
        <div class="button-group" id="cam-out-actions">${outActionsHtml()}</div>
      </div>
      <div id="cam-out">${outboxHtml()}</div>
    </div>
  </div>`;
  }

  function init() {
    prefs();
    if (!booted) boot();
    registerTabTeardown('FieldCamera', stop);
    paintOutbox();
    if (gps) resuggest();
    // Drawn afresh under a running camera: the stream into the new element.
    // Back on the tab with the camera wanted: on again — permission was given
    // in this page already, so nothing is asked.
    if (stream) attach();
    else if (wanted) start();
    else if (gps) paintReadout();
  }

  function idleHtml() {
    if (cam === 'on') return '';
    if (cam === 'asking') return '<p class="cam-idle-text">Asking for the camera…</p>';
    const pickBtn = `<label class="pill cam-pick">📷 Use the camera app or a saved photo
        <input type="file" id="cam-files" accept="image/*" capture="environment" class="sr-only"
               onchange="FieldCamera.fromFiles(this.files)"></label>`;
    if (cam === 'denied') {
      return `<p class="cam-idle-text">The camera was refused. Allow it for this site in the browser's settings, then press
        <button type="button" class="pill" onclick="FieldCamera.start()">Try again</button>, or ${pickBtn}</p>`;
    }
    if (cam === 'none') {
      return `<p class="cam-idle-text">${esc(camWhy || 'This browser cannot show the camera here.')}
        <button type="button" class="pill" onclick="FieldCamera.start()">Try again</button> ${pickBtn}</p>`;
    }
    if (cam === 'lost') {
      return `<div class="cam-idle-text">
        <p>The camera stopped — the phone gave it to something else: a call, another app, the lock screen or a download.</p>
        <button type="button" class="primary cam-start" onclick="FieldCamera.start()">📸 Start the camera again</button>
        ${pickBtn}
      </div>`;
    }
    return `<div class="cam-idle-text">
        <button type="button" class="primary cam-start" onclick="FieldCamera.start()">📸 Start the camera</button>
        <p class="small">The GPS and the compass start with it${isMobile() ? '' : ' — on a computer there is usually no compass, so no heading is printed'}.</p>
        ${pickBtn}
      </div>`;
  }

  function controlsHtml() {
    const on = cam === 'on';
    const last = shots[0];
    const lastUrl = last ? iconUrl(last) : null;
    return `
      <div class="cam-controls-side">
        ${on && canTorch() ? `<button type="button" class="cam-round" aria-pressed="${torch}" aria-label="Torch" title="Torch"
            onclick="FieldCamera.setTorch(${!torch})">🔦</button>` : ''}
        ${on && document.fullscreenEnabled ? `<button type="button" class="cam-round" aria-label="Full screen" title="Full screen"
            onclick="FieldCamera.toggleFull()">⛶</button>` : ''}
        ${on ? `<button type="button" class="cam-round" data-tour="cam-pano" aria-pressed="${!!pano}"
            aria-label="${pano ? 'Cancel the panorama' : 'Pano — take a panorama'}" title="${escAttr(pano ? 'Cancel the panorama' : `Pano — ${WORDS.pano}`)}"
            onclick="FieldCamera.pano()" ${pano && pano.phase === 'stitching' ? 'disabled' : ''}>🌄</button>` : ''}
        ${on ? `<button type="button" class="cam-round" aria-pressed="${!!prefs().map}" aria-label="Map: check your position" title="Map — check your position is right"
            onclick="FieldCamera.toggleMap()">🗺️</button>` : ''}
        ${on ? `<button type="button" class="cam-round" aria-label="Stop the camera" title="Stop the camera"
            onclick="FieldCamera.off()">✕</button>` : ''}
      </div>
      <button type="button" class="cam-shutter${pano ? ' is-pano' : ''}" id="cam-shutter"
        aria-label="${pano ? 'Finish the panorama' : 'Take a photo'}" title="${pano ? 'Finish the panorama' : 'Take a photo'}"
        onclick="FieldCamera.shoot()" ${on && !shooting ? '' : 'disabled'}><span aria-hidden="true"></span></button>
      <div class="cam-controls-side cam-controls-end">
        ${last ? `<button type="button" class="cam-last" aria-label="The last photo: ${esc(last.name)}" title="The last photo"
            onclick="FieldCamera.showList()">${lastUrl ? `<img src="${esc(lastUrl)}" alt="">` : '🖼️'}</button>` : ''}
        ${on ? `<label class="cam-round cam-pick" title="Use the camera app or a saved photo">📷<span class="sr-only">Use the camera app or a saved photo</span>
            <input type="file" id="cam-files" accept="image/*" capture="environment" class="sr-only"
                   onchange="FieldCamera.fromFiles(this.files)"></label>` : ''}
      </div>`;
  }

  // The live numbers under the picture: the fix, the compass, the height.
  function readoutHtml() {
    const bits = [];
    if (gps) {
      const age = fixAge();
      const rough = known(gps.acc) && Math.round(gps.acc) > ROUGH_M;
      bits.push(`<span class="cam-read${rough ? ' is-rough' : ''}">📍 ${gps.lat.toFixed(6)}, ${gps.lon.toFixed(6)}
        ${known(gps.acc) ? `<strong>±${Math.round(gps.acc)} m</strong>${rough ? '<span class="sr-only"> — a rough fix, wider than 7 m</span>' : ''}` : ''}
        ${age > STALE_MS ? ` <span class="txt-warn">(fix ${Math.round(age / 1000)} s old)</span>` : ''}</span>`);
    } else if (watchId != null || gpsError) {
      bits.push(`<span class="cam-read">📍 ${gpsError ? esc(gpsError) : 'Waiting for a GPS fix…'}</span>`);
    }
    const h = headingNow();
    if (compass !== 'off') {
      const word = known(h) ? `${Math.round(h) % 360}° ${PhotoStamp.point8(h)} true` :
        compass === 'waiting' ? 'starting the compass…' :
        compass === 'ios' ? 'hold the phone up to find north' :
        compass === 'relative' ? 'no north from this compass — no heading printed' :
        compass === 'none' ? 'no compass — no heading printed' :
        vec && Math.abs(pitchNow() || 0) > FLAT_PITCH ? 'pointing up or down — no heading' : '…';
      bits.push(`<span class="cam-read">🧭 ${word}${known(h) && known(compassAcc) ? ` (±${Math.round(compassAcc)}°)` : ''}${known(h) ? `, declination ${Math.abs(decl).toFixed(1)}° ${decl < 0 ? 'W' : 'E'}` : ''}</span>`);
    }
    const ht = heightNow();
    if (ht) {
      bits.push(`<span class="cam-read">▲ ${Math.round(ht.m)} m ${ht.ref}${ht.source === 'gps' ? (known(ht.accuracy) ? ` ±${Math.round(ht.accuracy)} m` : '') : ` (ground, ${ht.source === 'elvis' ? 'LiDAR' : 'terrain'})`}</span>`);
    }
    if (ground && ht && ht.source === 'gps') {
      bits.push(`<span class="cam-read">Ground ${ground.m.toFixed(1)} m AHD (${ground.source === 'elvis' ? `Elvis${ground.resolution ? ` ${esc(ground.resolution)}` : ''}` : 'terrain'})</span>`);
    }
    if (prefs().place && locality) bits.push(`<span class="cam-read">${esc(locality.name)}</span>`);
    return bits.join(' ');
  }

  function stationHtml() {
    const st = chosen();
    const how = stationHow();
    const line = st
      ? `<strong>${esc(PhotoStamp.stationText({ name: st.name, number: st.station_number }))}</strong>
         ${gps && located(st) ? `<span class="small txt-muted">${fmtM(metres(gps.lat, gps.lon, st.lat, st.lon))} ${point16(bearingDeg(gps.lat, gps.lon, st.lat, st.lon))}</span>` : ''}
         <span class="small txt-muted">${how === 'picked' ? '· picked by you' : '· suggested — the nearest within a kilometre'}</span>`
      : `<strong>No station</strong> <span class="small txt-muted">${
          how === 'none' ? '· you said so — the photos go into Field Photos filed under nobody'
          : how === 'no-list' ? '· the station list is not loaded, so the database files each photo by distance'
          : gps ? '· none within a kilometre — the photos are filed under nobody unless you pick one'
          : '· waiting for a GPS fix to suggest one'}</span>`;
    const why = { here: 'You\'re at it', last: 'Last photo', view: 'In view', near: 'Near' };
    const chips = suggestions.map(x => {
      const on = st && st.id === x.s.id;
      return `<button type="button" class="pill cam-sug${on ? ' is-on' : ''}" aria-pressed="${on ? 'true' : 'false'}"
          onclick="FieldCamera.pickStation('${escAttr(x.s.id)}')">${esc(x.s.name)}
          <span class="cam-sug-sub">${fmtM(x.m)} ${point16(x.b)} · ${why[x.why]}</span></button>`;
    }).join('');
    return `
      <p class="cam-chosen">${line}</p>
      ${chips ? `<div class="pill-row cam-sugs" role="group" aria-label="Suggested stations">${chips}</div>` : ''}
      <div class="button-group cam-station-actions">
        <label class="cam-field cam-find small">Find a station
          <input type="search" id="cam-find" value="${esc(find)}" placeholder="Name, number or ALERT ID"
                 oninput="FieldCamera.findStation(this.value)"></label>
        ${how === 'picked' || how === 'none' ? '<button type="button" class="pill" onclick="FieldCamera.pickAuto()">Back to the suggestion</button>' : ''}
        ${how !== 'none' ? '<button type="button" class="pill" onclick="FieldCamera.pickNone()">No station</button>' : ''}
      </div>
      <div id="cam-hits">${hitsHtml()}</div>`;
  }
  function hitsHtml() {
    const q = find.trim();
    if (!q) return '';
    const list = hits(q);
    // Nothing spelt that way, or only one or two stations: the names that
    // sound like it (station-suggest.js) — in place of the list, or under it.
    const near = typeof StationSuggest !== 'undefined' && list.length <= StationSuggest.FEW
      ? StationSuggest.stations(q, stations(), { limit: 10, filter: located, matched: list }) : [];
    if (!list.length && !near.length) return `<p class="small txt-muted">No station with a position matches “${esc(q)}”.</p>`;
    const pills = some => `<div class="pill-row cam-hits">${some.map(s => `<button type="button" class="pill" onclick="FieldCamera.pickStation('${escAttr(s.id)}')">${esc(s.name)}
        <span class="cam-sug-sub">${esc(s.station_number || '')}${gps ? ` · ${fmtM(metres(gps.lat, gps.lon, s.lat, s.lon))}` : ''}</span></button>`).join('')}</div>`;
    const also = near.length ? `<p class="small txt-muted">${StationSuggest.leadHtml(q, list.length)}</p>${pills(near)}` : '';
    return list.length ? pills(list) + also : also;
  }

  function captionsHtml() {
    return CAPTIONS.map((c, i) => `<button type="button" class="pill${caption === c ? ' is-on' : ''}" aria-pressed="${caption === c ? 'true' : 'false'}"
        onclick="FieldCamera.tapCaption(${i})">${esc(c)}</button>`).join('');
  }

  function sumHtml() {
    const w = waiting().length, up = shots.filter(s => s.status === 'uploading').length;
    const refused = shots.filter(s => s.status === 'refused').length;
    if (!shots.length) return '';
    const bits = [];
    if (up) bits.push('uploading…');
    if (w) bits.push(`${w} waiting${!signedIn() ? ' — sign in to send' : notAnEditor() ? ' — kept on this device'
      : !prefs().auto ? ' — Upload now sends them' : ''}`);
    if (refused) bits.push(`<span class="txt-bad">${refused} refused</span>`);
    if (!bits.length) bits.push('<span class="txt-ok">all uploaded</span>');
    return bits.join(' · ');
  }

  function outActionsHtml() {
    const w = waiting().length;
    const done = shots.filter(s => s.status === 'done' || s.status === 'already').length;
    return `
      ${w && signedIn() && !notAnEditor() ? '<button type="button" class="primary" onclick="FieldCamera.sendNow()">Upload now</button>' : ''}
      ${w && !signedIn() ? '<button type="button" class="primary" onclick="Auth.open()">Sign in to upload</button>' : ''}
      ${done ? `<button type="button" onclick="FieldCamera.clearDone()">Clear the ${done} uploaded</button>` : ''}`;
  }

  const STATUS = {
    waiting: 'Waiting to upload', uploading: 'Uploading', done: 'In Flood-Net', already: 'Already in Flood-Net',
    failed: 'Waiting for a connection', refused: 'Refused',
  };
  function outboxHtml() {
    const head = memOnly
      ? '<p class="small txt-warn">This browser will not keep photos on the device (a private window?) — they are held by this page only, and are lost if it is closed before they upload.</p>'
      : '';
    if (!shots.length) {
      return `${head}<p class="small txt-muted">No photos taken on this device yet. Each one is kept here until it is in Flood-Net,
        so a site with no signal loses nothing.</p>`;
    }
    const signed = !signedIn()
      ? '<p class="small txt-warn">Signed out: the photos below wait on this device and go up when you <button type="button" class="link-btn" onclick="Auth.open()">sign in</button>.</p>'
      : notAnEditor()
        ? '<p class="small txt-warn">Adding photos to Flood-Net is for editors — Bureau staff, and the people an administrator adds. The photos below stay on this device; Save a copy keeps any of them.</p>'
        : '';
    const kept = shots.filter(s => s.status !== 'done' && s.status !== 'already').reduce((n, s) => n + (s.bytes || 0), 0);
    const copies = shots.filter(s => s.copy === 'wanted').length;
    return `${head}${signed}
      ${kept ? `<p class="small txt-muted">${mb(kept)} of photos waiting on this device.</p>` : ''}
      ${copies ? `<p class="small txt-muted">${copies === 1 ? 'One photo is' : `${copies} photos are`} still to be saved as a copy —
        press <em>Save a copy</em> on each once you have finished taking photos. Safari on an iPhone or iPad asks before every
        download and the camera can stop while it asks, so copies are not saved as the photos are taken.</p>` : ''}
      <ul class="cam-list" aria-label="Photos taken on this device">${shots.map(shotHtml).join('')}</ul>`;
  }
  function shotHtml(s) {
    const url = iconUrl(s);
    const when = new Date(s.at);
    const t = `${when.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })} ${when.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' })}`;
    const cls = s.status === 'refused' ? 'txt-bad' : s.status === 'done' || s.status === 'already' ? 'txt-ok' : s.status === 'failed' ? 'txt-warn' : 'txt-muted';
    const acts = [];
    if (s.rowId) acts.push(`<button type="button" class="pill" onclick="FieldCamera.openShot('${escAttr(s.id)}')">Show it</button>`);
    if (s.status === 'failed' || s.status === 'refused') acts.push(`<button type="button" class="pill" onclick="FieldCamera.retry('${escAttr(s.id)}')">Try again</button>`);
    if (s.status === 'refused' && s.record && s.record.station_id) acts.push(`<button type="button" class="pill" onclick="FieldCamera.sendUnfiled('${escAttr(s.id)}')">Send it filed under no station</button>`);
    if ((s.status !== 'done' && s.status !== 'already') || s.copy === 'wanted') acts.push(`<button type="button" class="pill" onclick="FieldCamera.saveCopy('${escAttr(s.id)}')">Save a copy</button>`);
    if (s.status !== 'uploading') acts.push(`<button type="button" class="pill" onclick="FieldCamera.removeShot('${escAttr(s.id)}')" aria-label="Remove ${esc(s.name)}">Remove</button>`);
    return `<li class="cam-item" id="cam-item-${esc(s.id)}">
        ${url ? `<img class="cam-item-img" src="${esc(url)}" alt="" width="80" height="60">` : '<span class="cam-item-img" aria-hidden="true"></span>'}
        <div class="cam-item-body">
          <div class="cam-item-name">${esc(s.station ? PhotoStamp.stationText(s.station) : 'No station')}
            <span class="small txt-muted">${esc(t)}${s.caption ? ` · ${esc(s.caption)}` : ''}${known(s.accuracy) ? ` · ±${Math.round(s.accuracy)} m` : ''}</span></div>
          <div class="small ${cls}" id="cam-item-note-${esc(s.id)}">${esc(STATUS[s.status] || s.status)}${s.note && s.note !== 'Uploaded.' ? ` — ${esc(s.note)}` : ''}</div>
          <div class="pill-row">${acts.join('')}</div>
        </div>
      </li>`;
  }

  function iconUrl(s) {
    if (icons.has(s.id)) return icons.get(s.id);
    if (!s.icon) return null;
    const url = URL.createObjectURL(new Blob([s.icon], { type: 'image/jpeg' }));
    icons.set(s.id, url);
    return url;
  }
  function forgetIcon(id) {
    const u = icons.get(id);
    if (u) URL.revokeObjectURL(u);
    icons.delete(id);
  }

  function showList() {
    const el = $('cam-out-panel');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function paintStage() {
    const idle = $('cam-idle');
    if (idle) { idle.innerHTML = idleHtml(); idle.hidden = cam === 'on'; }
    const v = $('cam-video');
    if (v && cam !== 'on') v.hidden = true;
    const blk = $('cam-block');
    if (blk) blk.classList.toggle('is-live', cam === 'on');
    paintZoom();
    paintControls();
    if (cam !== 'on') paintPreview();
  }
  function paintControls() {
    const el = $('cam-controls');
    if (el) el.innerHTML = controlsHtml();
  }
  function paintReadout() {
    const el = $('cam-readout');
    if (el) el.innerHTML = readoutHtml();
    // The heading moves the suggestions' "in view"; refreshed with the readout.
    if (gps && state.activeTab === 'camera') {
      const before = suggestions.map(x => `${x.s.id}:${x.why}`).join();
      suggestions = suggest(stations(), gps, headingNow(), lastId);
      if (suggestions.map(x => `${x.s.id}:${x.why}`).join() !== before) paintStation();
    }
  }
  function paintStation() {
    const el = $('cam-station');
    if (!el) return;
    // The find box keeps its caret through a repaint.
    const active = document.activeElement && document.activeElement.id === 'cam-find';
    el.innerHTML = stationHtml();
    if (active) { const f = $('cam-find'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }
  }
  function paintCaptions() {
    const el = $('cam-captions');
    if (el) el.innerHTML = captionsHtml();
  }
  function paintOutbox() {
    const el = $('cam-out');
    if (el) el.innerHTML = outboxHtml();
    const a = $('cam-out-actions');
    if (a) a.innerHTML = outActionsHtml();
    const sum = $('cam-sum');
    if (sum) sum.innerHTML = sumHtml();
  }
  function paintShot(s) {
    const note = $(`cam-item-note-${s.id}`);
    if (!note) { paintOutbox(); return; }
    const li = $(`cam-item-${s.id}`);
    if (li) li.outerHTML = shotHtml(s);
    const sum = $('cam-sum');
    if (sum) sum.innerHTML = sumHtml();
    const a = $('cam-out-actions');
    if (a) a.innerHTML = outActionsHtml();
  }

  return {
    render, init, stop, boot, authChanged,
    start, off, shoot, fromFiles, pano: panoStart, setTorch, toggleFull, setZoom, toggleMap,
    pickStation, pickNone, pickAuto, findStation, setCaption, tapCaption, setPref,
    retry, sendNow, sendUnfiled, removeShot, clearDone, saveCopy, openShot, showList,
    // The arithmetic, for the check — none of it touches the page.
    suggest, CAPTIONS,
    // Read by the check and by nothing else.
    _debug: () => ({
      cam, compass, gps: gps ? { ...gps } : null, gpsError, heading: headingNow(), pitch: pitchNow(), decl,
      watching: watchId != null, listening, tracks: stream ? stream.getTracks().filter(t => t.readyState === 'live').length : 0,
      wanted, chosen: chosen() ? chosen().id : null, how: stationHow(),
      suggestions: suggestions.map(x => ({ id: x.s.id, m: Math.round(x.m), b: Math.round(x.b), why: x.why })),
      locality: locality ? locality.name : null, ground: ground ? { ...ground } : null,
      memOnly, pumping, caption, settings: { ...prefs() },
      frameWatch, revives,
      pano: pano ? { phase: pano.phase, frames: pano.frames.length, cum: pano.cum, dir: pano.dir, hint: pano.hint } : null,
      shots: shots.map(s => ({ id: s.id, name: s.name, status: s.status, note: s.note, rowId: s.rowId, station: s.station ? s.station.id : null,
                               sha: s.sha, bytes: s.bytes, tries: s.tries, record: s.record, copy: s.copy || null })),
    }),
    _facts: () => facts(new Date()),
    // The panorama's arithmetic, for the check.
    _pano: { geom: panoGeom, match: panoMatch },
  };
})();
if (typeof window !== 'undefined') window.FieldCamera = FieldCamera;
