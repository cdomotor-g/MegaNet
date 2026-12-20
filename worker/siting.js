// worker/siting.js — what the State's public flood services say at one point,
// for a flood station siting assessment (the station card's Siting report and
// the agent API's /api/v1/stations/{id}/siting and /api/v1/siting?near=).
//
//   sitingAt(lat, lon, deps) → { query, flood_depth_band, flood_studies,
//                                state_gauges, ground, not_searched, notes, sources }
//
// Every part says where it came from and how coarse it is. The regional depth
// band is SCREENING ONLY: it is the State's basin-scale 1% AEP model, read on
// its own grid (40 m where the State says so), and it is never a depth at the
// pin to set a mount height by. Nothing here turns a gauge height into a depth.
//
// What it asks, all GETs of fixed addresses on public, keyless State and
// Commonwealth services, with only the point (held to Queensland) put in them:
//
//   FloodCheck, BasinOnePercentAEP (spatial-img)  identify at the pin and at
//                                                 eight points RING_M round it
//   FloodCheck, FloodStudies (spatial-gis)        the study footprints at the
//                                                 pin and within NEAR_M, and the
//                                                 published documents of those
//                                                 the pin is inside
//   InlandWaters, GroundAndSurfaceWaterMonitoring the State's open stream gauges
//                                                 within GAUGE_NEAR_M
//   Elvis (Geoscience Australia / ICSM)           the ground height at the pin, AHD
//
// The study catalogue also holds contact names, emails and phone numbers. They
// are never asked for (outFields is a fixed list) and never served.
//
// A part that cannot be read is { status: 'unavailable', detail } and the rest
// still answers. Tests swap the fetch with useFetch().

export const FLOODCHECK = 'https://spatial-img.information.qld.gov.au/arcgis/rest/services/FloodCheck/BasinOnePercentAEP/MapServer';
export const STUDIES = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services/FloodCheck/FloodStudies/MapServer';
export const GAUGES = 'https://spatial-gis.information.qld.gov.au/arcgis/rest/services/InlandWaters/GroundAndSurfaceWaterMonitoring/MapServer';
export const ELVIS = 'https://api-elevation.fsdf.org.au/elevation-at-point';
export const FLOODCHECK_APP = 'https://floodcheck.information.qld.gov.au/';
export const FLOODCHECK_TERMS = 'https://www.nrmmrrd.qld.gov.au/legal/terms-conditions-floodcheck';
const DOC_URL = 'https://floodwarning.net/docs/agent-api.md';
export const USER_AGENT = `Flood-Net siting (+${DOC_URL})`;

export const RING_M = 40;            // the neighbourhood the depth band is read over: one 40 m cell each way
export const NEAR_M = 5000;          // studies whose footprint comes this close are listed as nearby
export const GAUGE_NEAR_M = 25000;   // State gauges this close are listed, nearest first
export const GAUGES_MAX = 3;
export const STUDIES_MAX = 8;
export const DOCS_STUDIES_MAX = 4;   // studies whose document lists are read
export const DOCS_MAX = 40;
export const TIMEOUT_MS = 12000;

// Queensland, generously: FloodCheck covers nothing outside it.
export const QLD_BOX = Object.freeze({ west: 137.8, east: 160.1, south: -29.7, north: -9.0 });

// The FloodCheck depth classes, in the order the service's legend gives them.
// The raster's pixel value 1–5 is the class's place in this list.
export const BANDS = Object.freeze([
  Object.freeze({ cls: 1, label: '0.0–0.5 m', min_m: 0, max_m: 0.5 }),
  Object.freeze({ cls: 2, label: '0.5–0.8 m', min_m: 0.5, max_m: 0.8 }),
  Object.freeze({ cls: 3, label: '0.8–1.0 m', min_m: 0.8, max_m: 1.0 }),
  Object.freeze({ cls: 4, label: '1.0–2.0 m', min_m: 1.0, max_m: 2.0 }),
  Object.freeze({ cls: 5, label: 'over 2.0 m', min_m: 2.0, max_m: null }),
]);

// The catalogue's layers. Level 1 has no document table.
const STUDY_LAYERS = Object.freeze([
  { layer: 2, level: 'Level 3', docs: 6 },
  { layer: 0, level: 'Level 2', docs: 5 },
  { layer: 4, level: 'Basin', docs: 7 },
  { layer: 1, level: 'Level 1', docs: null },
]);
const STUDY_FIELDS = 'studyid,studyname,name,sstatus,status,startdate,enddate,lga,town,purpose,outputs,slevel,isgisprovided,url,orgname,org_url';
const DOC_FIELDS = 'docid,studyid,doctitle,doctype,docurl,oktopublish';

export const SOURCES = Object.freeze({
  floodcheck: Object.freeze({
    by: 'State of Queensland — FloodCheck, regional 1% AEP flood depth (Basins study)',
    service: FLOODCHECK, page: FLOODCHECK_APP, terms: FLOODCHECK_TERMS }),
  studies: Object.freeze({
    by: 'State of Queensland — FloodCheck flood study catalogue',
    service: STUDIES, page: FLOODCHECK_APP, terms: FLOODCHECK_TERMS }),
  gauges: Object.freeze({
    by: 'State of Queensland — Water Monitoring Information Portal stream gauges',
    service: GAUGES, page: 'https://water-monitoring.information.qld.gov.au/' }),
  ground: Object.freeze({
    by: 'Elvis — Geoscience Australia / ICSM, elevation at a point (AHD)',
    service: ELVIS, page: 'https://elevation.fsdf.org.au/' }),
});

export const SCREENING = 'Screening only: a regional, basin-scale model read on its own grid. It is not a depth at the pin, a design level or a survey, and it does not set a mount height.';

// ── The fetch, swappable for the tests ───────────────────────────────────────

const realFetch = (u, init) => fetch(u, init);
let FETCH = realFetch;
export function useFetch(fn) { FETCH = typeof fn === 'function' ? fn : realFetch; }

async function getJson(url, f = FETCH, timeoutMs = TIMEOUT_MS) {
  const abort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => abort && abort.abort(), timeoutMs);
  try {
    const res = await f(url, { method: 'GET', redirect: 'manual', signal: abort ? abort.signal : undefined,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    if (!res || res.status !== 200) throw new Error(`HTTP ${res ? res.status : 'none'}`);
    const j = await res.json();
    if (j && j.error) throw new Error(`the service answered with an error${j.error.message ? `: ${j.error.message}` : ''}`);
    return j;
  } finally {
    clearTimeout(timer);
  }
}

// ── Small sums ───────────────────────────────────────────────────────────────

export function inQueensland(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon)
    && lon >= QLD_BOX.west && lon <= QLD_BOX.east && lat >= QLD_BOX.south && lat <= QLD_BOX.north;
}

// A point dn metres north and de metres east of (lat, lon).
export function offset(lat, lon, dn, de) {
  const dLat = dn / 111320;
  const dLon = de / (111320 * Math.cos(lat * Math.PI / 180));
  return { lat: lat + dLat, lon: lon + dLon };
}

export function metresBetween(a, b) {
  const R = 6371008.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function bearingDeg(a, b) {
  const rad = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}
const compass = d => COMPASS[Math.round(d / 45) % 8];
const r6 = v => Math.round(v * 1e6) / 1e6;
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const dateOf = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : new Date(Number(v)).toISOString().slice(0, 10));

export function bandOf(cls) {
  return BANDS.find(b => b.cls === cls) || null;
}

// ── The regional 1% AEP depth band ───────────────────────────────────────────

export function identifyUrl(lat, lon, layers) {
  const p = new URLSearchParams({
    geometry: `${r6(lon)},${r6(lat)}`, geometryType: 'esriGeometryPoint', sr: '4326', layers,
    tolerance: '1', mapExtent: `${r6(lon - 0.01)},${r6(lat - 0.01)},${r6(lon + 0.01)},${r6(lat + 0.01)}`,
    imageDisplay: '400,400,96', returnGeometry: 'false', f: 'json',
  });
  return `${FLOODCHECK}/identify?${p}`;
}

// One identify answer, read. `mapped` is whether a basin model covers the
// point at all; `cls` the depth class there (null where the model is dry).
export function readIdentify(json) {
  const results = (json && Array.isArray(json.results)) ? json.results : [];
  const image = results.find(r => r.layerId === 0) || null;
  const foot = results.find(r => r.layerId === 15) || null;
  const basin = results.find(r => r.layerId === 1) || null;
  const a = (image && image.attributes) || {};
  const f = (foot && foot.attributes) || {};
  const b = (basin && basin.attributes) || {};
  const raw = a['Service Pixel Value'] ?? a['Classify.Pixel Value'] ?? a['Pixel Value'];
  const n = Number(raw);
  const cls = raw != null && raw !== '' && Number.isInteger(n) && n >= 1 && n <= BANDS.length ? n : null;
  const ps = Number(a.LowPS ?? f.LowPS);
  const pick = (...vals) => vals.find(v => v != null && v !== '' && v !== 'Null') ?? null;
  return {
    mapped: !!image,
    cls,
    grid_m: Number.isFinite(ps) && ps > 0 ? ps : null,
    raster: pick(a.Name, f.Name),
    event: pick(a.LEVEL, f.LEVEL),
    study: pick(a.Study, f.Study),
    location: pick(a.Location, f.Location),
    basin: pick(b.TOWN, b.town),
    basin_status: pick(b.STATUS, b.status),
    gauge: pick(b.RIVER_GAUGE, b.river_gauge),
    gauge_type: pick(b.RIVER_GAUGE_TYPE, b.river_gauge_type),
  };
}

const RING = Object.freeze([[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]);

export async function floodDepthBand(lat, lon, f = FETCH) {
  if (!inQueensland(lat, lon)) {
    return { status: 'not applicable', detail: 'FloodCheck covers Queensland only, and this point is outside it.' };
  }
  const ring = RING.map(([n, e]) => ({ dir: compass(bearingDeg({ lat: 0, lon: 0 }, { lat: n, lon: e })),
    ...offset(lat, lon, n * RING_M, e * RING_M) }));
  const [pinJ, ...ringJ] = await Promise.all([
    getJson(identifyUrl(lat, lon, 'all:0,1,15'), f),
    ...ring.map(p => getJson(identifyUrl(p.lat, p.lon, 'all:0'), f).catch(() => null)),
  ]);
  const pin = readIdentify(pinJ);
  const around = ring.map((p, i) => {
    const r = ringJ[i] ? readIdentify(ringJ[i]) : null;
    return { direction: p.dir, lat: r6(p.lat), lon: r6(p.lon), read: !!r,
      mapped: r ? r.mapped : null, class: r && r.cls ? r.cls : null, band: r && r.cls ? bandOf(r.cls).label : null };
  });
  const read = around.filter(x => x.read);
  const wet = read.filter(x => x.class);
  const classes = wet.map(x => x.class);
  const pinBand = pin.cls ? bandOf(pin.cls) : null;
  const grid = pin.grid_m;

  let words;
  if (!pin.mapped) {
    words = 'No FloodCheck basin model covers this point, so there is no regional 1% AEP depth band here. That says nothing about whether it floods.';
  } else if (!pinBand) {
    words = `The pin is outside the modelled 1% AEP flood extent of the ${pin.location || 'basin'} model${grid ? ` (${grid} m grid)` : ''}. A coarse model can miss a creek, a cutting or a low spot; it does not show the pin is above flood.`;
  } else {
    words = `FloodCheck's regional 1% AEP model gives the pin depth class ${pinBand.cls} of ${BANDS.length} (${pinBand.label})`
      + `${grid ? ` on its ${grid} m grid` : ''}${pin.location ? `, ${pin.location}` : ''}.`;
  }
  if (read.length) {
    const lo = classes.length ? bandOf(Math.min(...classes)).label : null;
    const hi = classes.length ? bandOf(Math.max(...classes)).label : null;
    words += ` Of the ${read.length} points ${RING_M} m round it, ${wet.length} ${wet.length === 1 ? 'is' : 'are'} in the modelled flood`
      + `${wet.length ? ` (${lo === hi ? lo : `${lo} to ${hi}`})` : ''}.`;
  }

  return {
    status: 'ok',
    screening_only: true,
    caution: SCREENING,
    summary: words,
    at_pin: {
      mapped: pin.mapped,
      in_modelled_extent: !!pinBand,
      class: pinBand ? pinBand.cls : null,
      classes_in_scale: BANDS.length,
      band: pinBand ? pinBand.label : null,
      min_m: pinBand ? pinBand.min_m : null,
      max_m: pinBand ? pinBand.max_m : null,
    },
    neighbourhood: {
      ring_m: RING_M,
      points_read: read.length,
      points_in_modelled_flood: wet.length,
      lowest_band: classes.length ? bandOf(Math.min(...classes)).label : null,
      highest_band: classes.length ? bandOf(Math.max(...classes)).label : null,
      points: around,
    },
    model: {
      event: pin.event || '1% AEP Event (1 in 100 years)',
      study: pin.study,
      location: pin.location,
      grid_m: grid,
      raster: pin.raster,
      basin: pin.basin,
      basin_status: pin.basin_status,
      basin_gauge: pin.gauge ? `${pin.gauge}${pin.gauge_type ? ` (${pin.gauge_type})` : ''}` : null,
    },
    legend: BANDS.map(b => ({ class: b.cls, band: b.label })),
    source: SOURCES.floodcheck,
  };
}

// ── The flood studies ────────────────────────────────────────────────────────

export function studyQueryUrl(layer, lat, lon, distanceM = 0) {
  const p = new URLSearchParams({
    geometry: `${r6(lon)},${r6(lat)}`, geometryType: 'esriGeometryPoint', inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', outFields: STUDY_FIELDS, returnGeometry: 'false',
    resultRecordCount: String(STUDIES_MAX * 2), f: 'json',
  });
  if (distanceM > 0) { p.set('distance', String(distanceM)); p.set('units', 'esriSRUnit_Meter'); }
  return `${STUDIES}/${layer}/query?${p}`;
}

export function docsQueryUrl(table, studyIds) {
  const ids = studyIds.map(Number).filter(Number.isInteger);
  const p = new URLSearchParams({
    where: `studyid IN (${ids.join(',')}) AND oktopublish=1`, outFields: DOC_FIELDS, returnGeometry: 'false',
    resultRecordCount: String(DOCS_MAX * 2), f: 'json',
  });
  return `${STUDIES}/${table}/query?${p}`;
}

// The catalogue's "../FloodplainMaps/Docs/…" is relative to the FloodCheck app.
export function docUrl(path) {
  const s = String(path || '').trim();
  if (!s) return null;
  if (/^https:\/\//i.test(s)) return s;
  try {
    const u = new URL(s.replace(/\\/g, '/'), `${FLOODCHECK_APP}app/`);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;   // never javascript: or data:
  } catch (_) { return null; }
}

function designOutputs(a) {
  return /\b(design|aep|ari|1%|100 ?y)/i.test(`${a.outputs || ''} ${a.studyname || ''}`);
}

function studyOf(feature, def, inside) {
  const a = (feature && feature.attributes) || {};
  return {
    study_id: Number.isFinite(Number(a.studyid)) ? Number(a.studyid) : null,
    level: def.level,
    name: a.studyname || a.name || null,
    place: a.name || a.town || null,
    status: a.sstatus || a.status || null,
    lga: a.lga || null,
    started: dateOf(a.startdate),
    finished: dateOf(a.enddate),
    pin_inside_footprint: inside,
    design_events: designOutputs(a),
    gis_provided: a.isgisprovided == null ? null : Number(a.isgisprovided) === 1,
    outputs: a.outputs ? clip(a.outputs, 300) : null,
    organisation: a.orgname || null,
    study_url: a.url && /^https?:\/\//i.test(a.url) ? a.url : null,
    documents: [],
  };
}

// Inside the footprint first; then those with design-event outputs; then the
// newest; then by level as the catalogue ranks them. Flood-Net's ordering, a
// suggestion: the study that best fits a site is a judgement for the reader.
export function rankStudies(list) {
  const levelRank = l => ['Level 3', 'Level 2', 'Basin', 'Level 1'].indexOf(l);
  return list.slice().sort((x, y) => (y.pin_inside_footprint - x.pin_inside_footprint)
    || (y.design_events - x.design_events)
    || String(y.finished || '').localeCompare(String(x.finished || ''))
    || levelRank(x.level) - levelRank(y.level));
}

export async function floodStudies(lat, lon, f = FETCH) {
  if (!inQueensland(lat, lon)) {
    return { status: 'not applicable', detail: 'The FloodCheck study catalogue covers Queensland only, and this point is outside it.', studies: [] };
  }
  const asks = STUDY_LAYERS.flatMap(def => [
    getJson(studyQueryUrl(def.layer, lat, lon), f).then(j => ({ def, inside: true, j }), e => ({ def, inside: true, e })),
    getJson(studyQueryUrl(def.layer, lat, lon, NEAR_M), f).then(j => ({ def, inside: false, j }), e => ({ def, inside: false, e })),
  ]);
  const answers = await Promise.all(asks);
  const failed = answers.filter(a => a.e);
  if (failed.length === answers.length) throw failed[0].e;

  const seen = new Map();
  for (const ans of answers.filter(a => !a.e && a.inside).concat(answers.filter(a => !a.e && !a.inside))) {
    for (const feat of (ans.j.features || [])) {
      const s = studyOf(feat, ans.def, ans.inside);
      const key = `${s.level}|${s.study_id ?? s.name}`;
      if (!seen.has(key)) seen.set(key, s);
    }
  }
  const ranked = rankStudies([...seen.values()]);
  const studies = ranked.slice(0, STUDIES_MAX);

  // The published documents of the studies the pin is inside.
  const withDocs = studies.filter(s => s.pin_inside_footprint && s.study_id != null
    && STUDY_LAYERS.find(d => d.level === s.level).docs != null).slice(0, DOCS_STUDIES_MAX);
  const byTable = new Map();
  for (const s of withDocs) {
    const t = STUDY_LAYERS.find(d => d.level === s.level).docs;
    byTable.set(t, [...(byTable.get(t) || []), s]);
  }
  let docsFailed = false;
  await Promise.all([...byTable.entries()].map(async ([table, list]) => {
    try {
      const j = await getJson(docsQueryUrl(table, list.map(s => s.study_id)), f);
      for (const feat of (j.features || [])) {
        const a = feat.attributes || {};
        if (Number(a.oktopublish) !== 1) continue;
        const s = list.find(x => x.study_id === Number(a.studyid));
        if (!s || s.documents.length >= DOCS_MAX) continue;
        s.documents.push({ title: a.doctitle || null, type: a.doctype || null, url: docUrl(a.docurl) });
      }
    } catch (_) { docsFailed = true; }
  }));

  const inside = studies.filter(s => s.pin_inside_footprint);
  const nearby = studies.filter(s => !s.pin_inside_footprint);
  const notes = [
    'Ranked by Flood-Net as a suggestion: studies whose footprint holds the pin first, then those with design-event (AEP) outputs, then the newest.',
    'Document addresses are the catalogue\'s own paths read against the FloodCheck app; Flood-Net has not opened them. If one does not open, find the study by name in FloodCheck.',
  ];
  if (failed.length) notes.push(`${failed.length} of ${answers.length} catalogue searches did not answer, so the list may be short.`);
  if (docsFailed) notes.push('A document list could not be read.');
  return {
    status: 'ok',
    summary: inside.length
      ? `${inside.length} ${inside.length === 1 ? 'study\'s footprint holds' : 'studies\' footprints hold'} the pin; the best fit looks like ${inside[0].name || 'the first listed'} (${inside[0].level}${inside[0].finished ? `, finished ${inside[0].finished.slice(0, 4)}` : ''}).`
      : nearby.length
        ? `No study footprint in the State's catalogue holds the pin; ${nearby.length} come within ${NEAR_M / 1000} km.`
        : `No study in the State's catalogue comes within ${NEAR_M / 1000} km of the pin.`,
    near_m: NEAR_M,
    studies,
    notes,
    source: SOURCES.studies,
  };
}

// ── The nearest State stream gauges ──────────────────────────────────────────

export function gaugesQueryUrl(lat, lon) {
  const p = new URLSearchParams({
    geometry: `${r6(lon)},${r6(lat)}`, geometryType: 'esriGeometryPoint', inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', distance: String(GAUGE_NEAR_M), units: 'esriSRUnit_Meter',
    outFields: 'identifier,title,basin,latitude,longitude', returnGeometry: 'false', resultRecordCount: '200', f: 'json',
  });
  return `${GAUGES}/13/query?${p}`;
}

export async function stateGauges(lat, lon, f = FETCH) {
  if (!inQueensland(lat, lon)) return { status: 'not applicable', detail: 'Queensland\'s gauges only.', gauges: [] };
  const j = await getJson(gaugesQueryUrl(lat, lon), f);
  const here = { lat, lon };
  const gauges = (j.features || []).map(x => x.attributes || {})
    .filter(a => a.identifier && Number.isFinite(Number(a.latitude)) && Number.isFinite(Number(a.longitude)))
    .map(a => {
      const at = { lat: Number(a.latitude), lon: Number(a.longitude) };
      const m = metresBetween(here, at);
      return { id: String(a.identifier), name: a.title ? String(a.title) : String(a.identifier),
        basin: a.basin ? String(a.basin) : null, lat: r6(at.lat), lon: r6(at.lon),
        distance_m: Math.round(m), direction: compass(bearingDeg(here, at)) };
    })
    .sort((x, y) => x.distance_m - y.distance_m)
    .slice(0, GAUGES_MAX);
  return {
    status: 'ok',
    summary: gauges.length ? `Nearest open State stream gauge: ${gauges[0].name} (${gauges[0].id}), ${(gauges[0].distance_m / 1000).toFixed(1)} km ${gauges[0].direction}.`
      : `No open State stream gauge within ${GAUGE_NEAR_M / 1000} km.`,
    caution: 'A gauge\'s heights are metres on its own gauge, not water depths or levels at the pin.',
    gauges,
    source: SOURCES.gauges,
  };
}

// ── The ground ───────────────────────────────────────────────────────────────

export function readElvis(j) {
  const h = j ? String(j['HEIGHT AT LOCATION'] ?? '').trim() : '';
  const m = /^(-?[\d.]+)\s*m?$/i.exec(h);
  if (!m || !Number.isFinite(Number(m[1]))) return null;
  const res = j['DEM RESOLUTION'];
  return {
    height_m_ahd: Math.round(Number(m[1]) * 100) / 100,
    resolution: typeof res === 'string' && res.toLowerCase() !== 'no data' ? res : null,
    dataset: j.DATASET && j.DATASET !== 'No Data' ? String(j.DATASET) : null,
    supplied_by: j.SOURCE ? String(j.SOURCE).split(' - ')[0].trim() || null : null,
  };
}

export async function groundAt(lat, lon, f = FETCH) {
  const j = await getJson(`${ELVIS}?lat=${encodeURIComponent(r6(lat))}&long=${encodeURIComponent(r6(lon))}`, f);
  const g = readElvis(j);
  if (!g) return { status: 'not recorded', detail: 'Elvis holds no elevation for this point (or was too busy to say; ask again).' };
  return {
    status: 'ok',
    ...g,
    datum: 'AHD',
    summary: `Ground ${g.height_m_ahd.toFixed(2)} m AHD at the pin${g.resolution ? ` (${g.resolution} elevation model` : ''}${g.dataset ? `${g.resolution ? ', ' : ' ('}${g.dataset}` : ''}${g.resolution || g.dataset ? ')' : ''}.`,
    caution: 'A height off an elevation model is not a survey of a deck, bed or footing. Survey the mount and the gauge zero on one datum.',
    source: SOURCES.ground,
  };
}

// ── All of it ────────────────────────────────────────────────────────────────

export const NOT_SEARCHED = Object.freeze([
  'Council flood studies and overlays held only on a council\'s own site (most councils publish their own flood mapping outside FloodCheck).',
  'Geoscience Australia\'s Australian Flood Risk Information Portal: it has no open query service Flood-Net uses.',
  'Other states\' flood study catalogues (New South Wales and the Northern Territory).',
  'Consultants\' models, hydraulic model files and reports not published in the State\'s catalogue.',
]);

function unavailable(err) {
  return { status: 'unavailable', detail: `Could not be read just now (${String((err && err.message) || err).slice(0, 120)}). Ask again later.` };
}

export async function sitingAt(lat, lon, deps = {}) {
  const f = deps.fetch || FETCH;
  const settle = p => p.then(v => v, e => unavailable(e));
  const [depth, studies, gauges, ground] = await Promise.all([
    settle(floodDepthBand(lat, lon, f)),
    settle(floodStudies(lat, lon, f)),
    settle(stateGauges(lat, lon, f)),
    settle(groundAt(lat, lon, f)),
  ]);
  return {
    query: { lat: r6(lat), lon: r6(lon), datum: 'GDA2020 / WGS 84 (decimal degrees)' },
    screening_only: true,
    flood_depth_band: depth,
    flood_studies: studies,
    state_gauges: gauges,
    ground,
    not_searched: NOT_SEARCHED,
    notes: [
      SCREENING,
      'Keep this for a field inspection, not for installation approval. Survey the gauge zero, footing, mount and access on one datum, and check debris, scour and loss of access.',
      'A gauge height is a height on that gauge, never a depth at the pin.',
    ],
  };
}
