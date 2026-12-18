// The Digital Twin tab (digital-twin.js), held to what it claims about the
// ground it stands a station on, and to the one thing it must never do.
//
// Why this is a check of its own. `smoke` opens the tab and, with every
// elevation and imagery host blocked by the network policy, a tab that says
// "no ground could be read" passes — which is right, and says nothing about a
// tab that read the ground wrongly. `tabs` measures the panels in that same
// state. A twin whose mesh is a pixel off, whose pole floats a centimetre
// above the ground, whose figure stands at the station's height rather than
// its own, or whose .glb Blender opens as an empty scene, leaves every one of
// those assertions green.
//
// So the world is made here, as `map3d` and `terrain` make theirs: the State's
// elevation service is answered with a tiled 32-bit-float GeoTIFF of a
// closed-form surface, built by this file in the exact layout the real service
// uses (128 × 128 tiles, uncompressed, little-endian, GDAL's NoData tag), so
// every height in the mesh is arithmetic. What is asserted:
//
//   The raster       the request is the patch grown by half a sample, so that
//                    the pixel *centres* the service returns land on the mesh
//                    vertices and the middle one on the station. Sampled at
//                    the box's own corners instead, every height would be half
//                    a sample off and nothing would look wrong.
//   The mesh         N × N vertices, each at the height the surface has at its
//                    pixel centre, relative to the station, times the
//                    exaggeration — and only the ground scales.
//   The objects      a 2.000 m × Ø0.300 m pole with its foot at the origin on
//                    the ground, and a 1.75 m figure with its feet on the
//                    ground where it stands, not at the pole's height.
//   The .glb         header, chunks, the ground's positions read back out of
//                    the binary and matched to the scene, the JPEG in it, the
//                    station's coordinates in its header.
//   The fallbacks    an empty raster → the ~30 m tiles, put into AHD from
//                    EGM96 by the geoid grid, and a note that says so (no
//                    grid: left in EGM96, said, no water on it, not cached);
//                    imagery aborted or blank → Esri; nothing at all → a
//                    stage that says so and an empty scene. Never flat ground.
//   The station      the Type 3 pole or the tower, from the record; the kit
//                    inside by telemetry; doors that open on approach; the
//                    ladder up the tower and the deck at the top
//   POV              eye 1.70 m above the ground under the camera; W moves;
//                    Escape returns to orbit.
//   The teardown     the frame loop stops and the renderer goes with the tab,
//                    and the tab rebuilds on return.
//   The lazy load    three.js is not fetched until the tab is opened.
//
// Needs WebGL2, which Playwright's Chromium has through SwiftShader; skips
// rather than fails if that is ever absent, as map3d does.
//
//   node --run twin        (or: npm run twin)
//       npm run twin -- -v    also print what passed

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { startServer } from './lib/server.mjs';
import { launchBrowser } from './lib/browser.mjs';
import { applyNetworkPolicy } from './lib/network.mjs';
import { hillyTerrariumPng, hillyHeightAtWorld } from './lib/terrarium.mjs';
import { TEST_DIR } from './lib/paths.mjs';

// The three.js the harness vendors — the version the module has to ask for,
// or every real visitor gets a 404 the check would not see.
const THREE_VER = JSON.parse(fs.readFileSync(path.join(TEST_DIR, 'package.json'), 'utf8')).devDependencies.three;

const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const LOAD_TIMEOUT  = Number(process.env.SMOKE_LOAD_TIMEOUT || 60_000);
const BUILD_TIMEOUT = Number(process.env.TWIN_TIMEOUT || 90_000);

let failures = 0, passes = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passes++; if (VERBOSE) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`); return; }
  failures++;
  console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`);
};
const near = (a, b, tol) => a != null && b != null && isFinite(a) && isFinite(b) && Math.abs(a - b) <= tol;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── the world ────────────────────────────────────────────────────────────────
// A surface in metres, a function of latitude and longitude, with features a
// few tens of metres across so that a half-sample error is a visible number:
// the longitude term alone slopes up to ~0.6 m per metre.
function groundAt(lat, lon) {
  return 300 + 12 * Math.sin(lon * 5800) + 8 * Math.cos(lat * 7300) + 2 * Math.sin((lat + lon) * 2100);
}

// A GeoTIFF exactly as ArcGIS's exportImage writes one for pixelType=F32: one
// band of little-endian floats, no compression, 128 × 128 tiles padded to the
// full tile, the GDAL NoData tag, and the two GeoTIFF tags that say where the
// pixels are — ModelPixelScale (33550) and ModelTiepoint (33922) — which the
// app checks against its request. `empty` is the other shape the real service
// has: a patch it holds nothing for comes back with every tile's byte count
// at zero. `extent` is [west, south, east, north] of what the raster covers.
function tiffF32(W, H, extent, valueAt, { empty = false } = {}) {
  const TW = 128, TH = 128;
  const ntx = Math.ceil(W / TW), nty = Math.ceil(H / TH), nt = ntx * nty;
  const tileBytes = TW * TH * 4;
  const pw = (extent[2] - extent[0]) / W, ph = (extent[3] - extent[1]) / H;
  const bytesFor = (type, val) => {
    if (type === 2) return val;
    const size = type === 3 ? 2 : type === 4 ? 4 : 8;
    const b = Buffer.alloc(val.length * size);
    val.forEach((v, i) => (type === 3 ? b.writeUInt16LE(v, i * size)
                         : type === 4 ? b.writeUInt32LE(v, i * size) : b.writeDoubleLE(v, i * size)));
    return b;
  };
  // Tags ascending, as TIFF requires. The tile offsets are filled in once the
  // data's position is known; their size is known now.
  const entries = [
    [256, 3, [W]], [257, 3, [H]], [258, 3, [32]], [259, 3, [1]], [262, 3, [1]],
    [277, 3, [1]], [284, 3, [1]], [322, 3, [TW]], [323, 3, [TH]],
    [324, 4, new Array(nt).fill(0)], [325, 4, new Array(nt).fill(0)], [339, 3, [3]],
    [33550, 12, [pw, ph, 0]], [33922, 12, [0, 0, 0, extent[0], extent[3], 0]],
    [42113, 2, Buffer.from('-9999\0', 'latin1')],
  ];
  const ifdSize = 2 + entries.length * 12 + 4;
  const extAt = 8 + ifdSize;
  let extSize = 0;
  for (const [, type, val] of entries) { const n = bytesFor(type, val).length; if (n > 4) extSize += n; }
  const dataAt = extAt + extSize;
  for (let t = 0; t < nt; t++) {
    entries[9][2][t]  = empty ? 0 : dataAt + t * tileBytes;
    entries[10][2][t] = empty ? 0 : tileBytes;
  }
  const buf = Buffer.alloc(dataAt + (empty ? 0 : nt * tileBytes));
  buf.write('II', 0, 'latin1'); buf.writeUInt16LE(42, 2); buf.writeUInt32LE(8, 4);
  let p = 8;
  buf.writeUInt16LE(entries.length, p); p += 2;
  let ext = extAt;
  for (const [tag, type, val] of entries) {
    const bytes = bytesFor(type, val);
    buf.writeUInt16LE(tag, p); buf.writeUInt16LE(type, p + 2); buf.writeUInt32LE(val.length, p + 4);
    if (bytes.length <= 4) bytes.copy(buf, p + 8);
    else { buf.writeUInt32LE(ext, p + 8); bytes.copy(buf, ext); ext += bytes.length; }
    p += 12;
  }
  buf.writeUInt32LE(0, p);
  if (!empty) {
    for (let t = 0; t < nt; t++) {
      const tx = t % ntx, ty = Math.floor(t / ntx);
      const base = dataAt + t * tileBytes;
      for (let r = 0; r < TH; r++) {
        for (let c = 0; c < TW; c++) {
          const x = tx * TW + c, y = ty * TH + r;
          buf.writeFloatLE(x < W && y < H ? valueAt(x, y) : 0, base + (r * TW + c) * 4);
        }
      }
    }
  }
  return buf;
}

// What an ArcGIS ImageServer does to a request box unless told not to
// (`adjustAspectRatio=false`): it keeps the centre and makes the pixels square
// in the image's own units, widening whichever axis is the shorter per pixel.
// Measured live on the State's service: a 402 m box at Brisbane, square in
// metres and so 1/cos(lat) narrower in degrees of longitude, came back 450 m
// north to south. A request box that is square in metres is *not* square in
// degrees, so the snap is the trap the app has to step round, and the fake
// service sets it exactly as the real one does.
function snapExtent(bbox, W, H, adjust) {
  if (adjust === 'false') return bbox.slice();
  const pix = Math.max((bbox[2] - bbox[0]) / W, (bbox[3] - bbox[1]) / H);
  const cx = (bbox[0] + bbox[2]) / 2, cy = (bbox[1] + bbox[3]) / 2;
  return [cx - pix * W / 2, cy - pix * H / 2, cx + pix * W / 2, cy + pix * H / 2];
}

// PNGs: a gradient for the imagery (so the blank-sheet test has variance to
// find) and a flat tile for Esri.
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function pngRgb(W, H, rgbAt) {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const [r, g, b] = rgbAt(x, y);
      const o = y * (W * 3 + 1) + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const GRADIENT = pngRgb(256, 256, (x, y) => [x, y, (x + y) >> 1]);
const GREY     = pngRgb(64, 64, () => [128, 128, 128]);
const FLAT     = pngRgb(8, 8, () => [0x66, 0x99, 0x66]);

// ── the harness ──────────────────────────────────────────────────────────────
const server  = await startServer();
const browser = await launchBrowser();
const errors  = [];

const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, oldMap: true });
const page    = await context.newPage();
await applyNetworkPolicy(page, server.origin);

// What each host does right now — flipped by the fallback phase. `snap` on
// the DEM is a service that ignores adjustAspectRatio=false and snaps anyway,
// which the app has to notice from the GeoTIFF's own tags.
const world = { dem: 'ok', img: 'ok', esri: 'ok', srtm: 'ok' };
const seen  = { dem: [], img: [], esri: 0, srtm: 0, three: 0 };

// Registered after the policy so they are consulted first.
await page.route(/QldDem\/ImageServer\/exportImage/, route => {
  const u = new URL(route.request().url());
  const bbox = (u.searchParams.get('bbox') || '').split(',').map(Number);
  const [W, H] = (u.searchParams.get('size') || '0,0').split(',').map(Number);
  const adjust = u.searchParams.get('adjustAspectRatio');
  seen.dem.push({ bbox, W, H, adjust, format: u.searchParams.get('format'), pixelType: u.searchParams.get('pixelType'),
                  imageSR: u.searchParams.get('imageSR'), bboxSR: u.searchParams.get('bboxSR') });
  if (world.dem === 'abort') return route.abort('blockedbyclient');
  // The raster covers what ArcGIS would return for this request — the box as
  // asked only when the parameter is there — and its tags say so.
  const extent = snapExtent(bbox, W, H, world.dem === 'snap' ? null : adjust);
  const pw = (extent[2] - extent[0]) / W, ph = (extent[3] - extent[1]) / H;
  const body = tiffF32(W, H, extent, (x, y) => groundAt(extent[3] - (y + 0.5) * ph, extent[0] + (x + 0.5) * pw),
                       { empty: world.dem === 'empty' });
  return route.fulfill({ status: 200, contentType: 'image/tiff', body,
                         headers: { 'Access-Control-Allow-Origin': '*' } });
});
await page.route(/LatestStateProgram_AllUsers\/ImageServer\/exportImage/, route => {
  const u = new URL(route.request().url());
  seen.img.push({ adjust: u.searchParams.get('adjustAspectRatio'), size: u.searchParams.get('size') });
  if (world.img === 'abort') return route.abort('blockedbyclient');
  return route.fulfill({ status: 200, contentType: 'image/png', body: world.img === 'blank' ? GREY : GRADIENT,
                         headers: { 'Access-Control-Allow-Origin': '*' } });
});
await page.route(/server\.arcgisonline\.com/, route => {
  seen.esri++;
  if (world.esri === 'abort') return route.abort('blockedbyclient');
  return route.fulfill({ status: 200, contentType: 'image/png', body: FLAT,
                         headers: { 'Access-Control-Allow-Origin': '*' } });
});
await page.route(/elevation-tiles-prod\/terrarium\/(\d+)\/(\d+)\/(\d+)\.png/, route => {
  seen.srtm++;
  if (world.srtm === 'abort') return route.abort('blockedbyclient');
  const m = /terrarium\/(\d+)\/(\d+)\/(\d+)\.png/.exec(route.request().url());
  return route.fulfill({ status: 200, contentType: 'image/png', body: hillyTerrariumPng(+m[1], +m[2], +m[3]),
                         headers: { 'Access-Control-Allow-Origin': '*' } });
});
// The State's road network, asked where the bridges are: none in this world,
// which is an answer — a road network that could not be asked is a note.
await page.route(/RoadsAndTracks\/MapServer\/22\/query|OtherTransport\/MapServer\/160\/query/, route =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ features: [] }),
                  headers: { 'Access-Control-Allow-Origin': '*' } }));
// The State's cadastre, asked for the patch's parcels (twin-cadastre.js): none
// in this world either, which is an answer as the bridges' is — a cadastre
// that could not be asked is a note. `npm run twincadastre` holds the parcels.
await page.route(/LandParcelPropertyFramework\/MapServer/, route =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ type: 'FeatureCollection', features: [] }),
                  headers: { 'Access-Control-Allow-Origin': '*' } }));
await page.route(/api-elevation\.fsdf\.org\.au/, route =>
  route.fulfill({ status: 200, contentType: 'application/json',
                  body: JSON.stringify({ SOURCE: 'QLD Government - https://www.qld.gov.au/', DATASET: 'Check_2026_1m.tif',
                                         'DEM RESOLUTION': '1m', 'HEIGHT AT LOCATION': '301.50m', 'METADATA URL': '' }),
                  headers: { 'Access-Control-Allow-Origin': '*' } }));
// A Realtime room, faked: Playwright's WebSocket routing stands in for the
// project. It answers the protocol the way the real server does (verified
// live before the module was written) — a join, a heartbeat, a presence track
// echoed back as a diff, a leave — keeps every frame the twin sent, and lets
// the check play another visitor in by sending server frames.
const room = { sockets: [], frames: [], state: {} };
const roomSend = obj => { const c = room.sockets.filter(c => c.open).pop(); if (c) c.ws.send(JSON.stringify(obj)); return !!c; };
await page.routeWebSocket(/realtime\/v1\/websocket/, ws => {
  const conn = { ws, url: ws.url(), frames: [], topic: null, joinRef: null, key: null, open: true };
  room.sockets.push(conn);
  ws.onMessage(raw => {
    let m; try { m = JSON.parse(String(raw)); } catch (_) { return; }
    conn.frames.push(m); room.frames.push(m);
    const reply = (status, response = {}) => ws.send(JSON.stringify({ topic: m.topic, event: 'phx_reply', payload: { status, response }, ref: m.ref, join_ref: m.join_ref || null }));
    if (m.event === 'phx_join') {
      conn.topic = m.topic; conn.joinRef = m.ref; conn.key = m.payload && m.payload.config && m.payload.config.presence && m.payload.config.presence.key;
      reply('ok', { postgres_changes: [] });
      ws.send(JSON.stringify({ topic: m.topic, event: 'presence_state', payload: room.state, ref: null }));
    } else if (m.event === 'heartbeat') reply('ok');
    else if (m.event === 'presence') {
      reply('ok');
      ws.send(JSON.stringify({ topic: m.topic, event: 'presence_diff', payload: { joins: { [conn.key]: { metas: [{ phx_ref: 'own', ...(m.payload && m.payload.payload) }] } }, leaves: {} }, ref: null }));
    } else if (m.event === 'phx_leave') {
      reply('ok');
      ws.send(JSON.stringify({ topic: m.topic, event: 'phx_close', payload: {}, ref: null }));
    }
  });
  ws.onClose(() => { conn.open = false; });
});
page.on('request', r => { if (/unpkg\.com\/three@/.test(r.url())) seen.three++; });
page.on('pageerror', e => errors.push(String(e)));

const settled = () => page.waitForFunction(
  () => typeof DigitalTwin !== 'undefined' && !DigitalTwin.debug().status.endsWith('…'),
  null, { timeout: BUILD_TIMEOUT });
const dbg = () => page.evaluate(() => {
  const d = DigitalTwin.debug();
  // Functions do not cross the bridge; the numbers do.
  return { ...d, heightAt: undefined, yAt: undefined, vertexY: undefined };
});

try {
  await page.goto(server.origin + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations),
    null, { timeout: LOAD_TIMEOUT });
  // The lines over the stage stay open: this check reads and presses what is
  // in them, and must not race the fold (twinsite holds the fold itself).
  await page.evaluate(() => DigitalTwin._infoFold(null));

  // ── 0. WebGL, or nothing below this line means anything ───────────────────
  const gl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  });
  if (!gl) {
    console.log('\nSKIP — this Chromium has no WebGL; the Digital Twin cannot be exercised here.\n');
    await browser.close(); server.close();
    process.exit(0);
  }

  console.log('\nThe lazy load\n');
  ok('three.js is not fetched before the tab is opened',
    seen.three === 0 && !(await page.evaluate(() => DigitalTwin.libLoaded())), `${seen.three} request(s)`);

  // A station with a position inside Queensland's service box, and a recorded
  // height, so the Ground truth panel has a comparison to make.
  // A station with a position inside Queensland's service box, a recorded
  // height, and no water-level sensor in its record — a Type 3 pole, whose
  // 2.000 m × Ø0.300 m is what the first sections measure. The tower has its
  // own section.
  const st = await page.evaluate(() => {
    const s = state.data.stations.find(x => isFinite(x.lat) && isFinite(x.lon)
      && x.lat < -10 && x.lat > -28.5 && x.lon > 140 && x.lon < 153.5 && x.elevation_ahd != null
      && DigitalTwin._kind(x).structure === 'pole' && DigitalTwin._kind(x).telemetryKnown && x.station_number);
    return { id: s.id, name: s.name, lat: s.lat, lon: s.lon, elev: s.elevation_ahd, number: String(s.station_number),
             kind: DigitalTwin._kind(s) };
  });

  // ── 1. The scene, built ───────────────────────────────────────────────────
  console.log('\nThe ground, the pole and the figure\n');
  await page.evaluate(id => DigitalTwin.openStation(id), st.id);
  await page.waitForFunction(() => DigitalTwin.debug().built, null, { timeout: BUILD_TIMEOUT });
  await settled();
  let d = await dbg();

  ok('the twin is open on the station, inside the Stations map', d.stationId === st.id && d.embedded
    && await page.evaluate(() => state.activeTab === 'stations' && MapTwin.active() && MapTwin.station() === DigitalTwin.debug().stationId));
  ok('three.js arrived, and only once the tab was opened', d.lib && seen.three >= 1, `${seen.three} request(s)`);
  ok('the ground came from the State\'s service', d.source === 'qld' && d.holes === 0, `${d.source}, ${d.holes} hole(s)`);
  ok('N × N vertices', d.vertices === d.N * d.N && d.N === 201, `${d.vertices}`);
  ok('the default patch is 400 m at 2 m samples', d.size === 400 && near(d.sample_m, 2, 1e-9), `${d.size} m, ${d.sample_m} m`);
  ok('a frame has been drawn', d.frames > 0, `${d.frames}`);
  ok('no warnings on a world that answered', d.notes.length === 0, d.notes.join(' | '));

  // The patch's own raster request — the horizon asks the same service for
  // an 8 km sheet once the patch is standing, and that is not this.
  const mLat = 110.574e3, mLon = 111.320e3 * Math.cos(st.lat * Math.PI / 180);
  const patchDem = () => seen.dem.filter(r => (r.bbox[2] - r.bbox[0]) * mLon < 3000);
  const req = patchDem()[patchDem().length - 1];
  ok('one raster request, as 32-bit floats, in degrees, 201 × 201, with the aspect snap switched off',
    !!req && req.W === 201 && req.H === 201 && req.pixelType === 'F32' && req.format === 'tiff'
      && req.imageSR === '4326' && req.bboxSR === '4326' && req.adjust === 'false', JSON.stringify(req));
  ok('and the imagery request has it switched off too',
    seen.img.length > 0 && seen.img[seen.img.length - 1].adjust === 'false', JSON.stringify(seen.img));
  ok('and the renderer asked for is the version the harness vendors',
    (await page.evaluate(() => DigitalTwin._libUrl())) === `https://unpkg.com/three@${THREE_VER}/build/three.module.min.js`,
    await page.evaluate(() => DigitalTwin._libUrl()));
  // The box is the patch plus one sample — half on each side — so pixel
  // centres are the vertices.
  const reqW = (req.bbox[2] - req.bbox[0]) * mLon, reqH = (req.bbox[3] - req.bbox[1]) * mLat;
  ok('the request box is the patch grown by half a sample on every side',
    near(reqW, 402, 0.05) && near(reqH, 402, 0.05), `${reqW.toFixed(3)} × ${reqH.toFixed(3)} m`);
  ok('and centred on the station',
    near((req.bbox[0] + req.bbox[2]) / 2, st.lon, 1e-7) && near((req.bbox[1] + req.bbox[3]) / 2, st.lat, 1e-7));

  // Heights: the surface at the *vertex's own place on the ground*, from the
  // station's coordinates and the scene's metres — not from the request, and
  // not from what came back. That is the oracle that goes red when the rows
  // land 12% too far apart, which one derived from the returned raster
  // cannot: the raster's row j always holds the raster's row j.
  const STEP = 2, HALF = 200;
  const atXZ = (x, z) => groundAt(st.lat - z / mLat, st.lon + x / mLon);
  const at = (i, j) => atXZ(-HALF + i * STEP, -HALF + j * STEP);
  // Bilinear over the four vertices around a point, as the app reads the
  // grid between samples — the fixture's own heights at those vertices, so
  // the comparison is exact rather than a smooth surface against a facet.
  const atBilinear = (x, z) => {
    const fx = (x + HALF) / STEP, fz = (z + HALF) / STEP;
    const i = Math.min(199, Math.floor(fx)), j = Math.min(199, Math.floor(fz)), tx = fx - i, tz = fz - j;
    return at(i, j) * (1 - tx) * (1 - tz) + at(i + 1, j) * tx * (1 - tz) + at(i, j + 1) * (1 - tx) * tz + at(i + 1, j + 1) * tx * tz;
  };
  const probes = [[0, 0], [100, 100], [200, 200], [37, 150], [150, 37], [0, 200], [200, 0], [101, 100], [100, 99], [100, 50], [50, 100]];
  const got = await page.evaluate(probes => {
    const d = DigitalTwin.debug();
    const step = d.size / (d.N - 1), half = d.size / 2;
    return probes.map(([i, j]) => ({ h: d.heightAt(-half + i * step, -half + j * step), y: d.vertexY(j * d.N + i),
                                     x: d.vertexX(j * d.N + i), z: d.vertexZ(j * d.N + i) }));
  }, probes);
  const h0 = at(100, 100);
  ok('the station\'s own height is the centre pixel', near(d.h0, h0, 1e-3), `${d.h0} vs ${h0}`);
  const heightsRight = probes.every(([i, j], k) => near(got[k].h, at(i, j), 1e-3));
  ok('every probed vertex has the surface\'s height at its own latitude and longitude — 100 m north included', heightsRight,
    probes.map(([i, j], k) => `(${i},${j}) ${got[k].h.toFixed(3)} vs ${at(i, j).toFixed(3)}`).join(', '));
  ok('and its mesh y is that height less the station\'s, at 1×',
    probes.every(([i, j], k) => near(got[k].y, at(i, j) - h0, 1e-3)));
  ok('and every vertex stands where its row and column say: column 0 west, row 0 north',
    probes.every(([i, j], k) => near(got[k].x, -HALF + i * STEP, 1e-3) && near(got[k].z, -HALF + j * STEP, 1e-3)),
    probes.map(([i, j], k) => `(${i},${j}) → ${got[k].x.toFixed(1)},${got[k].z.toFixed(1)}`).join(' '));
  ok('the pole is 2.000 m tall and 0.300 m across',
    d.pole && near(d.pole.h, 2, 1e-9) && near(d.pole.r, 0.15, 1e-9), JSON.stringify(d.pole));
  ok('and its foot is on the ground at the origin',
    d.pole && near(d.pole.baseY, 0, 1e-6) && near(d.pole.x, 0, 1e-9) && near(d.pole.z, 0, 1e-9), JSON.stringify(d.pole));
  // The figure's feet, against the fixture's own ground where it stands —
  // not against the app's yAt(), which is what places it.
  const figGround = d.figure ? atBilinear(d.figure.x, d.figure.z) - h0 : NaN;
  ok('the figure is 1.75 m and stands with its feet on the ground beside the pole',
    d.figure && near(d.figure.h, 1.75, 1e-9) && near(d.figure.baseY, figGround, 1e-3)
      && Math.hypot(d.figure.x, d.figure.z) > 0.6 && Math.hypot(d.figure.x, d.figure.z) < 2 && d.figure.visible,
    JSON.stringify(d.figure) + ` ground there ${figGround}`);
  ok('the imagery is the State\'s, draped', d.imagery === 'qld' && d.textured && seen.img.length >= 1, `${d.imagery} textured:${d.textured}`);

  // The panels around the scene.
  const dom = await page.evaluate(() => {
    const cv = document.getElementById('twin-canvas');
    const truth = document.getElementById('twin-truth');
    const h2 = document.querySelector('#map-twin .map-twin-title');
    const table = document.querySelector('#twin-table table');
    return {
      name: cv.getAttribute('aria-label') || '', tab: cv.tabIndex,
      truth: truth ? truth.textContent : '',
      heading: h2 ? h2.textContent : '',
      caption: table && table.caption ? table.caption.textContent : '',
      cells: table ? table.querySelectorAll('tbody td').length : 0,
      exportOn: !document.getElementById('twin-export').disabled,
      status: document.getElementById('twin-status').textContent,
      inline: [...document.querySelectorAll('#map-twin [style]')]
        .filter(el => !(el.getAttribute('style') || '').split(';').map(s => s.trim()).filter(Boolean)
          .every(s => /^--[\w-]+\s*:/.test(s)))
        .map(el => el.tagName + '[' + el.getAttribute('style') + ']'),
    };
  });
  ok('the canvas is a named control, and its name carries the numbers',
    dom.tab === 0 && /400 m/.test(dom.name) && /relief/.test(dom.name) && dom.name.includes(st.name), dom.name);
  ok('the heading names the station', dom.heading.includes(st.name), dom.heading);
  ok('the status says the size, the source and the imagery',
    /400 m of ground/.test(dom.status) && /Queensland LiDAR/.test(dom.status) && /aerial imagery/.test(dom.status), dom.status);
  ok('the ground table is captioned and holds two lines through the pole', /through/.test(dom.caption) && dom.cells >= 18, `${dom.cells} cells`);
  ok('the export is offered', dom.exportOn);
  ok('no inline style but a token override — the renderer left the canvas alone', dom.inline.length === 0, dom.inline.join(' · '));
  await page.waitForFunction(() => /301\.50/.test(document.getElementById('twin-truth').textContent), null, { timeout: 15_000 }).catch(() => {});
  const truth = await page.evaluate(() => document.getElementById('twin-truth').textContent);
  ok('the Ground truth list quotes the ground at the pin, the recorded height and Elvis\'s answer',
    /Ground at the pin/.test(truth) && /301\.50/.test(truth) && /Check_2026_1m\.tif/.test(truth)
      && truth.includes(`${Number(st.elev).toFixed(1)} m AHD`),
    truth.replace(/\s+/g, ' ').slice(0, 300));

  // ── 2. Exaggeration scales the relief and nothing else ────────────────────
  console.log('\nVertical exaggeration\n');
  const ex = await page.evaluate(probes => {
    DigitalTwin.setExag(2.5);
    const d = DigitalTwin.debug();
    const step = d.size / (d.N - 1), half = d.size / 2;
    return { exag: d.exag, pole: d.pole, figure: d.figure,
             ys: probes.map(([i, j]) => d.vertexY(j * d.N + i)),
             hs: probes.map(([i, j]) => d.heightAt(-half + i * step, -half + j * step)) };
  }, probes);
  ok('at 2.5× every vertex y is 2.5 × its relief', ex.exag === 2.5 && probes.every(([i, j], k) => near(ex.ys[k], (at(i, j) - h0) * 2.5, 1e-3)));
  ok('the heights themselves did not move', probes.every(([i, j], k) => near(ex.hs[k], at(i, j), 1e-3)));
  ok('the pole is still 2 m with its foot at the origin', near(ex.pole.h, 2, 1e-9) && near(ex.pole.baseY, 0, 1e-6));
  const figGround25 = (atBilinear(ex.figure.x, ex.figure.z) - h0) * 2.5;
  ok('and the figure followed the ground under it, 2.5× its relief', near(ex.figure.baseY, figGround25, 1e-3), `${ex.figure.baseY} vs ${figGround25}`);
  await page.evaluate(() => DigitalTwin.setExag(1));

  // ── 2b. The horizon ───────────────────────────────────────────────────────
  // The far ground past the patch: three sheets, one mesh of concentric
  // squares standing on the patch's own edge, the Earth's curve, a sky and
  // haze. The oracles are the fixtures' own worlds read the way the app
  // reads them — the State's closed-form surface at the inner sheet's nodes,
  // the hilly tile world at the outer sheets' — never the app's own sampler.
  console.log('\nThe horizon\n');
  const hzd = (await dbg()).horizon;
  ok('the horizon is up: three shells of far ground to 60 km round the patch, under a sky, in haze',
    hzd.on && hzd.up && !hzd.pending && hzd.km === 60 && hzd.meshes.length === 3 && hzd.sky
      && hzd.fog && hzd.fog.exp2 && near(hzd.fog.density, 2.9e-5, 1e-9) && hzd.far >= 200000,
    JSON.stringify({ on: hzd.on, up: hzd.up, meshes: hzd.meshes.length, sky: hzd.sky, fog: hzd.fog, far: hzd.far }));
  ok('the inner sheet is the State\'s raster at 40 m over ±4 km, the outer two the tiles over ±20 and ±60 km',
    hzd.shells && hzd.shells[0] && hzd.shells[0].source === 'qld' && hzd.shells[0].half === 4000 && near(hzd.shells[0].resolution_m, 40, 1e-6)
      && hzd.shells[1] && hzd.shells[1].source === 'srtm' && hzd.shells[1].half === 20000
      && hzd.shells[2] && hzd.shells[2].source === 'srtm' && hzd.shells[2].half === 60000,
    JSON.stringify(hzd.shells && hzd.shells.map(s => s && { source: s.source, half: s.half, zoom: s.zoom, res: s.resolution_m })));
  const sheetReq = seen.dem.find(r => near((r.bbox[2] - r.bbox[0]) * mLon, 8040, 1));
  ok('the State was asked once for the 8 km sheet — 201 × 201 floats, the same request shape as the patch\'s',
    !!sheetReq && sheetReq.W === 201 && sheetReq.pixelType === 'F32' && sheetReq.adjust === 'false', JSON.stringify(sheetReq));
  ok('the tiles were asked for the outer two, at a coarser zoom for the wider — a handful, not a hundred',
    seen.srtm > 0 && seen.srtm <= 20 && hzd.shells[1].zoom > hzd.shells[2].zoom,
    `${seen.srtm} tiles, zooms ${hzd.shells[1].zoom} and ${hzd.shells[2].zoom}`);
  ok('every sheet is draped with its own imagery', hzd.images && hzd.images.every(s => s === 'qld') && hzd.meshes.every(m => m.textured),
    JSON.stringify(hzd.images));
  ok('the far shell is drawn first, and within a shell the outermost squares first',
    hzd.meshes[2].renderOrder < hzd.meshes[1].renderOrder && hzd.meshes[1].renderOrder < hzd.meshes[0].renderOrder
      && [0, 1, 2].every(k => hzd.meshes[k].renderOrder >= 1),
    hzd.meshes.map(m => m.renderOrder).join(','));
  const orders = await page.evaluate(() => [0, 1, 2].map(k => DigitalTwin.debug().horizon.order(k)));
  ok('…measured: each shell\'s first triangle is on its outer edge and its last on its inner',
    orders.every((o, k) => o.first > o.last && near(o.first, hzd.meshes[k].outerHalf, 1) && near(o.last, hzd.meshes[k].innerHalf, 1)),
    JSON.stringify(orders));
  ok('no vertex of the far ground is inside the patch, and the mesh faces up',
    near(orders[0].minHq, 200, 1e-3) && orders.every(o => o.meanNormalY > 0.9), JSON.stringify(orders.map(o => [o.minHq, o.meanNormalY])));

  // The seam: the innermost square's 800 vertices are the patch's own edge
  // vertices — same place, same height — so there is no crack to see through.
  const edgeIJ = t => (t < 200 ? [t, 0] : t < 400 ? [200, t - 200] : t < 600 ? [600 - t, 200] : [0, 800 - t]);
  const seamT = [0, 1, 57, 199, 200, 333, 400, 401, 599, 600, 777, 799];
  const seam = await page.evaluate(ts => {
    const d = DigitalTwin.debug();
    return ts.map(t => ({ v: d.horizon.vertex(0, t) }));
  }, seamT);
  const seamGot = await page.evaluate(ts => {
    const d = DigitalTwin.debug();
    return ts.map(([i, j]) => ({ x: d.vertexX(j * d.N + i), y: d.vertexY(j * d.N + i), z: d.vertexZ(j * d.N + i) }));
  }, seamT.map(edgeIJ));
  ok('the horizon\'s innermost square is the patch\'s edge, vertex for vertex — same x, z and height',
    seam.every((s, k) => s.v && s.v.inner && s.v.t === seamT[k] && near(s.v.h, 200, 1e-9)
      && near(s.v.x, seamGot[k].x, 1e-4) && near(s.v.z, seamGot[k].z, 1e-4) && near(s.v.y, seamGot[k].y, 1e-4)),
    seam.map((s, k) => `${seamT[k]}: ${s.v && [s.v.x.toFixed(1), s.v.y.toFixed(3), s.v.z.toFixed(1)]} vs ${[seamGot[k].x.toFixed(1), seamGot[k].y.toFixed(3), seamGot[k].z.toFixed(1)]}`).join('; '));

  // The sheets, read as the app reads them. The State's: a node (i, j) of the
  // ±4 km sheet is a pixel centre of the grown request, which the route
  // filled with the surface at that latitude and longitude. The tiles': a
  // node is terrain.js's nearest pixel of the hilly world at the zoom it
  // fetched, on a lattice even in Mercator y.
  const R_EYE = 7320000;
  const drop = (x, z) => Math.max(0, x * x + z * z - 2 * HALF * HALF) / (2 * R_EYE);
  const mercY = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2; };
  const tileXf = (lon, z) => (lon + 180) / 360 * 2 ** z;
  const nodeQld = (g, i, j) => groundAt(g.box.north - (g.box.north - g.box.south) * j / (g.n - 1),
                                        g.box.west + (g.box.east - g.box.west) * i / (g.n - 1));
  const nodeTile = (g, i, j) => {
    const lon = g.box.west + (g.box.east - g.box.west) * i / (g.n - 1);
    const my = mercY(g.box.north) + (mercY(g.box.south) - mercY(g.box.north)) * j / (g.n - 1);
    const side = 256 * 2 ** g.zoom;
    return hillyHeightAtWorld(Math.floor(tileXf(lon, g.zoom) * 256) / side, Math.floor(my * 2 ** g.zoom * 256) / side);
  };
  const sheetAt = (g, x, z) => {
    const lat = st.lat - z / mLat, lon = st.lon + x / mLon;
    const fx = (lon - g.box.west) / (g.box.east - g.box.west) * (g.n - 1);
    const fy = (g.rows === 'merc' ? (mercY(lat) - mercY(g.box.north)) / (mercY(g.box.south) - mercY(g.box.north))
                                  : (g.box.north - lat) / (g.box.north - g.box.south)) * (g.n - 1);
    const node = g.rows === 'merc' ? nodeTile : nodeQld;
    const i = Math.min(g.n - 2, Math.floor(fx)), j = Math.min(g.n - 2, Math.floor(fy)), tx = fx - i, ty = fy - j;
    return node(g, i, j) * (1 - tx) * (1 - ty) + node(g, i + 1, j) * tx * (1 - ty) + node(g, i, j + 1) * (1 - tx) * ty + node(g, i + 1, j + 1) * tx * ty;
  };
  // Where a point stands round its square, as an index into the patch's 800
  // edge vertices — the app's own rule, restated.
  const perimT = (x, z) => {
    const hq = Math.max(Math.abs(x), Math.abs(z));
    if (-z >= Math.abs(x)) return (0 + (x + hq) / (2 * hq)) * 200;
    if (x >= Math.abs(z))  return (1 + (z + hq) / (2 * hq)) * 200;
    if (z >= Math.abs(x))  return (2 + (hq - x) / (2 * hq)) * 200;
    return (3 + (hq - z) / (2 * hq)) * 200;
  };
  const edgeLift = t => {   // the LiDAR edge less the State's sheet under it, at edge vertex t
    const [i, j] = edgeIJ(t % 800);
    return at(i, j) - sheetAt(hzd.shells[0], -HALF + 2 * i, -HALF + 2 * j);
  };
  const liftAt = (x, z) => { const t = perimT(x, z), i = Math.floor(t), w = t - i; return edgeLift(i) * (1 - w) + edgeLift((i + 1) % 800) * w; };
  // Probes: the vertex nearest each place, in the shell that holds it.
  const far = [[0, 0, -240], [0, 130, 250], [0, 0, -1000], [0, 2500, -900], [1, 10000, 3000], [1, -6000, -14000], [2, 0, -40000], [2, 33000, 25000]];
  const farGot = await page.evaluate(far => far.map(([k, x, z]) => {
    const d = DigitalTwin.debug().horizon;
    const i = d.nearest(k, x, z);
    return { k, i, v: d.vertex(k, i) };
  }), far);
  const expectFar = (k, v, exag) => {
    const hq = Math.max(Math.abs(v.x), Math.abs(v.z));
    const w = Math.min(1, Math.max(0, (hq / HALF - 1) / 2));
    const H = sheetAt(hzd.shells[k], v.x, v.z) + (1 - w) * liftAt(v.x, v.z);
    return (H - h0) * exag - drop(v.x, v.z);
  };
  const farOk = farGot.map(({ k, v }) => v && !v.inner && !v.seam && near(v.y, expectFar(k, v, 1), 0.02));
  ok('just outside the patch, the State\'s sheet is lifted to meet the LiDAR edge, the lift fading by three patch-halves out',
    farOk[0] && farOk[1], farGot.slice(0, 2).map(({ k, v }) => v && `(${v.x.toFixed(0)},${v.z.toFixed(0)}) h${v.h.toFixed(0)} y ${v.y.toFixed(3)} vs ${expectFar(k, v, 1).toFixed(3)} seam:${v.seam}`).join('; '));
  ok('beyond that, each vertex stands on its sheet\'s own height at its own latitude and longitude, less the Earth\'s curve',
    farOk.slice(2).every(Boolean), farGot.slice(2).map(({ k, v }) => v && `${k}:(${v.x.toFixed(0)},${v.z.toFixed(0)}) y ${v.y.toFixed(3)} vs ${expectFar(k, v, 1).toFixed(3)} drop ${drop(v.x, v.z).toFixed(3)} seam:${v.seam}`).join('; '));
  const v40 = farGot[6].v;
  ok('…and at 40 km that curve is 109 m, on an Earth the light bends round (R = 7,320 km)',
    v40 && near(drop(v40.x, v40.z), 109, 2) && hzd.earthR === 7320000, v40 && `${drop(v40.x, v40.z).toFixed(1)} m at ${Math.hypot(v40.x, v40.z).toFixed(0)} m`);

  // Exaggeration stretches the far relief with the patch's, and not the curve.
  const ex25 = await page.evaluate(({ far, ts }) => {
    DigitalTwin.setExag(2.5);
    const d = DigitalTwin.debug();
    return { far: far.map(([k, x, z]) => { const i = d.horizon.nearest(k, x, z); return { k, v: d.horizon.vertex(k, i) }; }),
             seam: ts.map(t => d.horizon.vertex(0, t)),
             edge: ts.map(t => { const [i, j] = t < 200 ? [t, 0] : t < 400 ? [200, t - 200] : t < 600 ? [600 - t, 200] : [0, 800 - t]; return d.vertexY(j * d.N + i); }) };
  }, { far, ts: seamT });
  ok('at 2.5× the far ground is 2.5 × its relief less the same curve, and the seam still meets the patch',
    ex25.far.every(({ k, v }) => v && near(v.y, expectFar(k, v, 2.5), 0.02)) && ex25.seam.every((v, k) => near(v.y, ex25.edge[k], 1e-4)),
    ex25.far.map(({ k, v }) => `${k}: ${v.y.toFixed(3)} vs ${expectFar(k, v, 2.5).toFixed(3)}`).join('; '));
  await page.evaluate(() => DigitalTwin.setExag(1));

  // The orbit camera is kept above the far ground too, not only the patch's.
  const cam = await page.evaluate(() => {
    const c = DigitalTwin._orbit({ radius: 880, theta: 0.3, phi: 1.53 });
    const d = DigitalTwin.debug();
    return { c, ground: d.horizon.ringSurface(c.x, c.z), mode: d.mode };
  });
  ok('the orbit camera, out over the far ground, stays above it',
    cam.mode === 'orbit' && Math.max(Math.abs(cam.c.x), Math.abs(cam.c.z)) > 200 && cam.c.y >= cam.ground + 0.9 - 1e-6,
    `camera ${cam.c.x.toFixed(0)},${cam.c.y.toFixed(1)},${cam.c.z.toFixed(0)}; ground there ${cam.ground.toFixed(1)}`);
  await page.evaluate(() => DigitalTwin.resetView());

  // The switch, and its cost.
  const srtmAtToggle = seen.srtm;
  await page.evaluate(() => DigitalTwin.setHorizon(false));
  d = await dbg();
  ok('switched off: the far ground and the haze go, the patch stays, and the setting is kept',
    !d.horizon.up && !d.horizon.on && d.built && d.horizon.fog && !d.horizon.fog.exp2
      && await page.evaluate(() => JSON.parse(localStorage.getItem('mn-twin')).horizon === false),
    JSON.stringify({ up: d.horizon.up, built: d.built, fog: d.horizon.fog }));
  await page.evaluate(() => DigitalTwin.setHorizon(true));
  await settled();
  d = await dbg();
  ok('and back on from memory: three shells, no new tile requests', d.horizon.up && d.horizon.meshes.length === 3 && seen.srtm === srtmAtToggle,
    `${d.horizon.meshes.length} shells, ${seen.srtm - srtmAtToggle} new tile request(s)`);
  await page.evaluate(() => DigitalTwin.setHorizon(false));
  const bare = { srtm: seen.srtm, dem: seen.dem.length, img: seen.img.length };
  await page.evaluate(() => DigitalTwin.rebuild());
  await settled();
  d = await dbg();
  ok('off from the start, a rebuild asks for the patch alone: one raster, one image, no tiles',
    !d.horizon.up && d.built && seen.srtm === bare.srtm && seen.dem.length === bare.dem + 1 && seen.img.length === bare.img + 1,
    `+${seen.srtm - bare.srtm} tiles, +${seen.dem.length - bare.dem} rasters, +${seen.img.length - bare.img} images`);
  await page.evaluate(() => DigitalTwin.setHorizon(true));
  await settled();
  d = await dbg();
  // (The State's sheet is asked for again; the tiles are terrain.js's to
  // remember, and it still has them.)
  ok('switched on again, the sheets are fetched then', d.horizon.up && d.horizon.meshes.length === 3 && seen.dem.length === bare.dem + 2 && d.notes.length === 0,
    `+${seen.dem.length - bare.dem} rasters; ${d.notes.join(' | ')}`);

  // The tiles gone: the State's sheet still stands, the two beyond it are
  // not drawn — never flat — and the notes say so.
  world.srtm = 'abort';
  await page.evaluate(() => { Terrain.clear(); DigitalTwin.rebuild(); });
  await settled();
  d = await dbg();
  ok('tiles gone → the inner sheet from the State stands alone, the outer two are not drawn, and a note says so',
    d.built && d.source === 'qld' && d.horizon.up && d.horizon.meshes.length === 1 && d.horizon.shells[0] && !d.horizon.shells[1] && !d.horizon.shells[2]
      && d.notes.some(n => /2 of the horizon's 3 sheets/.test(n)),
    `${d.horizon.meshes.length} shell(s); ${d.notes.join(' | ')}`);
  world.srtm = 'ok';
  await page.evaluate(() => { Terrain.clear(); DigitalTwin.rebuild(); });
  await settled();
  d = await dbg();
  ok('and back', d.horizon.up && d.horizon.meshes.length === 3 && d.notes.length === 0, d.notes.join(' | '));

  // ── 3. The .glb ───────────────────────────────────────────────────────────
  console.log('\nThe .glb\n');
  const glb = await page.evaluate(async () => {
    const buf = await DigitalTwin.buildGlb();
    const dv = new DataView(buf);
    const magic = dv.getUint32(0, true), version = dv.getUint32(4, true), total = dv.getUint32(8, true);
    const jsonLen = dv.getUint32(12, true), jsonType = dv.getUint32(16, true);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
    const binLen = dv.getUint32(20 + jsonLen, true), binType = dv.getUint32(24 + jsonLen, true);
    const binStart = 28 + jsonLen;
    const ground = json.meshes.find(m => m.name === 'ground');
    const prim = ground && ground.primitives[0];
    const acc = prim && json.accessors[prim.attributes.POSITION];
    const bv = acc && json.bufferViews[acc.bufferView];
    const pos = bv ? new Float32Array(buf.slice(binStart + bv.byteOffset, binStart + bv.byteOffset + bv.byteLength)) : null;
    const d = DigitalTwin.debug();
    const idx = (i, j) => (j * d.N + i) * 3;
    const back = pos ? [[0, 0], [100, 100], [200, 200], [37, 150]].map(([i, j]) => ({ i, j, x: pos[idx(i, j)], y: pos[idx(i, j) + 1], z: pos[idx(i, j) + 2],
                                                                                  want: d.vertexY(j * d.N + i) })) : [];
    const img = json.images && json.images[0];
    const iv = img && json.bufferViews[img.bufferView];
    const jpeg = iv ? Array.from(new Uint8Array(buf, binStart + iv.byteOffset, 3)) : null;
    const mat = prim && json.materials[prim.material];
    return {
      byteLength: buf.byteLength, magic, version, total, jsonLen, jsonType, binLen, binType,
      bufLen: json.buffers[0].byteLength, asset: json.asset, meshes: json.meshes.map(m => m.name),
      nodes: json.nodes.length, sceneNodes: json.scenes[0].nodes.length,
      accCount: acc && acc.count, accMin: acc && acc.min, accMax: acc && acc.max, accType: acc && acc.componentType,
      hasUv: !!(prim && prim.attributes.TEXCOORD_0 != null), hasNormal: !!(prim && prim.attributes.NORMAL != null),
      indices: prim && prim.indices != null ? json.accessors[prim.indices].count : 0,
      back, jpeg, texOnGround: !!(mat && mat.pbrMetallicRoughness.baseColorTexture),
      mime: img && img.mimeType, N: d.N,
    };
  });
  ok('a glTF 2.0 binary: magic, version, total length', glb.magic === 0x46546C67 && glb.version === 2 && glb.total === glb.byteLength,
    `${glb.magic.toString(16)} v${glb.version} ${glb.total}/${glb.byteLength}`);
  ok('a JSON chunk then a BIN chunk, and the lengths add up',
    glb.jsonType === 0x4E4F534A && glb.binType === 0x004E4942 && glb.jsonLen % 4 === 0 && glb.binLen % 4 === 0
      && 12 + 8 + glb.jsonLen + 8 + glb.binLen === glb.total && glb.binLen === glb.bufLen);
  ok('the ground, the pole and the figure are in it, one node each',
    glb.meshes.includes('ground') && glb.meshes.includes('station pole') && glb.meshes.includes('torso') && glb.meshes.includes('head')
      && glb.nodes === glb.meshes.length && glb.sceneNodes === glb.nodes, glb.meshes.join(', '));
  ok('and the horizon and the sky are not — Blender gets the site', !glb.meshes.some(m => /^horizon|^sky/.test(m)), glb.meshes.join(', '));
  ok('the station as built is in it: the gauge, the enclosure and its door, the kit inside',
    ['rain gauge', 'gauge ring', 'enclosure door', 'concrete pad', 'solar panel', 'whip antenna', 'name plate'].every(n => glb.meshes.includes(n))
      && (st.kind.telemetry === 'alert' ? glb.meshes.includes('ERT-A2') : glb.meshes.includes('CR300') && glb.meshes.includes('Beam SBD modem')),
    glb.meshes.filter(n => !/^(leg|boot|arm)$/.test(n)).join(', '));
  ok('the ground has N × N float positions with normals, UVs and an index',
    glb.accCount === glb.N * glb.N && glb.accType === 5126 && glb.hasNormal && glb.hasUv && glb.indices === (glb.N - 1) * (glb.N - 1) * 6,
    `${glb.accCount} positions, ${glb.indices} indices`);
  ok('its bounds are the patch', near(glb.accMin[0], -200, 1e-3) && near(glb.accMax[0], 200, 1e-3) && near(glb.accMin[2], -200, 1e-3) && near(glb.accMax[2], 200, 1e-3),
    `${glb.accMin} … ${glb.accMax}`);
  ok('positions read back out of the binary are the scene\'s, each where its row and column put it',
    glb.back.every(b => near(b.y, b.want, 1e-5) && near(b.x, -200 + 2 * b.i, 1e-4) && near(b.z, -200 + 2 * b.j, 1e-4)),
    JSON.stringify(glb.back));
  ok('the imagery is embedded as a JPEG and the ground\'s material wears it',
    glb.jpeg && glb.jpeg[0] === 0xFF && glb.jpeg[1] === 0xD8 && glb.mime === 'image/jpeg' && glb.texOnGround, `${glb.jpeg} ${glb.mime}`);
  const x = glb.asset.extras || {};
  ok('the header carries the station, its coordinates, the datum and the ruler',
    x.station_id === st.id && near(x.origin.lat, st.lat, 1e-9) && near(x.origin.lon, st.lon, 1e-9) && x.origin.datum === 'AHD'
      && near(x.pole.height_m, 2, 1e-9) && near(x.pole.diameter_m, 0.3, 1e-9) && near(x.figure.height_m, 1.75, 1e-9)
      && x.ground.source === 'qld', JSON.stringify(x).slice(0, 300));

  // ── 3b. Trees and buildings (#280) ────────────────────────────────────────
  // What stands round the station, on the twin's own ground: the trees
  // ground-cover.js finds in the canopy, and the buildings — the State's
  // outlines where its tiles are built and it has one, Overture's for every
  // other tile, never both. The canopy is the Worker's and this server has
  // none, so the trees are handed in (as map3d's 9d does); the State's
  // meta.json and tiles are answered by routes, and Overture's file is a real
  // PMTiles file read by the real `pmtiles` library (network.mjs serves it),
  // found through a catalogue as Overture's is. Every building is placed in
  // metres from the station, so where it stands and how tall is arithmetic.
  console.log('\nTrees and buildings\n');
  {
    const { zxyToTileId } = await import('pmtiles');
    const { mvtTile, square, pmtilesFile } = await import('./lib/vector-tiles.mjs');
    const o0 = (await dbg()).origin;
    const Z = 14, EXT = 4096, n = 2 ** Z;
    const mLatT = await page.evaluate(() => KM_PER_DEG_LAT * 1000);
    const mLonT = await page.evaluate(lat => kmPerDegLon(lat) * 1000, o0.lat);
    const fxOf = lon => (lon + 180) / 360 * n;
    const fyOf = lat => (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n;
    // A square SIZE px across with its middle dx m east and dz m south of the
    // station, nudged off a tile's edge so no tile cuts it in two.
    const SIZE = 20;
    const place = (dx, dz) => {
      for (let k = 0; k < 8; k++) {
        const lat = o0.lat - dz / mLatT, lon = o0.lon + dx / mLonT;
        const fx = fxOf(lon), fy = fyOf(lat), tx = Math.floor(fx), ty = Math.floor(fy);
        const px = (fx - tx) * EXT, py = (fy - ty) * EXT;
        if (px > 40 && px < EXT - 40 && py > 40 && py < EXT - 40) {
          return { dx, dz, tx, ty, x0: Math.round(px - SIZE / 2), y0: Math.round(py - SIZE / 2), key: `${Z}/${tx}/${ty}` };
        }
        dx += 25; dz += 25;
      }
      throw new Error('no spot off a tile edge');
    };
    const centre = { tx: Math.floor(fxOf(o0.lon)), ty: Math.floor(fyOf(o0.lat)) };
    const centreKey = `${Z}/${centre.tx}/${centre.ty}`;
    // The State's: two buildings in the tile the station is in. Overture's:
    // five, one of each kind of height, in whichever tile each falls — and in
    // the station's own tile, a 33 m tower where the State's first one is, which
    // must never be stood up while the State has that tile.
    const stateB = [{ ...place(50, 0), h: 9 }, { ...place(-60, 40), h: 12 }].filter(b => b.key === centreKey);
    const ovtB = [
      { ...place(70, -60), props: { height: 7.5 }, want: 7.5 },
      { ...place(-60, -80), props: { num_floors: 2 }, want: 6.4 },
      { ...place(0, -120), props: {}, want: 3.5 },
      { ...place(110, 90), props: { height: 1 }, want: 3 },
      { ...place(-110, 110), props: { height: 20, is_underground: true }, want: null },
    ];
    const ovtByTile = new Map();
    const addOvt = (key, sq) => { if (!ovtByTile.has(key)) ovtByTile.set(key, []); ovtByTile.get(key).push(sq); };
    for (const b of ovtB) addOvt(b.key, square(b.x0, b.y0, SIZE, b.props));
    for (const b of stateB) addOvt(b.key, square(b.x0, b.y0, SIZE, { height: 33 }));
    const ovtTiles = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const key = `${Z}/${centre.tx + dx}/${centre.ty + dy}`;
      ovtTiles.push({ z: Z, x: centre.tx + dx, y: centre.ty + dy, data: mvtTile('building', ovtByTile.get(key) || []) });
    }
    const ovtFile = pmtilesFile(ovtTiles, zxyToTileId);
    const stateBody = mvtTile('buildings', stateB.map(b => square(b.x0, b.y0, SIZE, { h: b.h })));
    const gw = { metaBuilt: true, ovtDown: false, stateAsked: [], ovtAsked: [], metaAsked: 0, catalogHits: 0 };
    await page.route(/\/api\/ground\/qld-buildings\/meta\.json/, route => {
      gw.metaAsked++;
      return gw.metaBuilt
        ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ layer: 'qld-buildings',
            attribution: '© The State of Queensland — generated building outlines (CC BY 4.0)',
            bounds: [o0.lon - 0.5, o0.lat - 0.5, o0.lon + 0.5, o0.lat + 0.5] }) })
        : route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"qld-buildings has not been built yet"}' });
    });
    await page.route(/\/api\/ground\/qld-buildings\/\d+\/\d+\/\d+\.pbf/, route => {
      const m = /qld-buildings\/(\d+)\/(\d+)\/(\d+)\.pbf/.exec(route.request().url());
      const key = `${m[1]}/${m[2]}/${m[3]}`;
      gw.stateAsked.push(key);
      return key === centreKey && stateB.length
        ? route.fulfill({ status: 200, contentType: 'application/x-protobuf', body: stateBody })
        : route.fulfill({ status: 204, body: '' });
    });
    await page.route(/stac\.overturemaps\.org\/catalog\.json/, route => {
      gw.catalogHits++;
      if (gw.ovtDown) return route.abort('connectionrefused');
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ type: 'Catalog', latest: '2026-10-21.0', links: [
          { rel: 'child', href: 'https://stac.overturemaps.org/2026-10-21.0/catalog.json', latest: true }] }) });
    });
    await page.route(/tiles\.overturemaps\.org\/([^/]+)\/buildings\.pmtiles/, route => {
      const m = /^bytes=(\d+)-(\d+)$/.exec(route.request().headers().range || '');
      if (!m) return route.fulfill({ status: 400, body: 'one range, please' });
      const a = +m[1], b = Math.min(+m[2], ovtFile.file.length - 1);
      if (ovtFile.at.has(a)) gw.ovtAsked.push(ovtFile.at.get(a));
      return route.fulfill({ status: 206, body: ovtFile.file.subarray(a, b + 1), headers: {
        'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${a}-${b}/${ovtFile.file.length}`,
        'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Length, Content-Range' } });
    });
    // The trees, handed in: two in the patch (12 m and 20 m) and one outside it.
    const treeAt = [{ dx: 60, dz: 0, h: 12, r: 3 }, { dx: -40, dz: 70, h: 20, r: 6 }, { dx: 400, dz: 0, h: 15, r: 4 }];
    await page.evaluate(([trees, mLat, mLon, o]) => {
      window.__realTrees = window.__realTrees || GroundCover.trees;
      window.__treesAsked = 0;
      window.__treesFail = false;
      GroundCover.trees = () => {
        window.__treesAsked++;
        if (window.__treesFail) return Promise.reject(new Error('canopy: HTTP 503 from /api/canopy'));
        const feats = [];
        for (const t of trees) {
          const lat = o.lat - t.dz / mLat, lon = o.lon + t.dx / mLon;
          const ring = r => [[0, 1, 2, 3, 4, 5, 6, 7, 0].map(i => [lon + r / mLon * Math.cos((i * 45 + 22.5) * Math.PI / 180), lat + r / mLat * Math.sin((i * 45 + 22.5) * Math.PI / 180)])];
          feats.push({ type: 'Feature', properties: { kind: 'trunk', base: 0, top: 0.35 * t.h, h: t.h, r: t.r }, geometry: { type: 'Polygon', coordinates: ring(0.4) } });
          feats.push({ type: 'Feature', properties: { kind: 'crown', base: 0.3 * t.h, top: t.h, h: t.h, r: t.r }, geometry: { type: 'Polygon', coordinates: ring(t.r) } });
        }
        return Promise.resolve({ type: 'FeatureCollection', features: feats, meta: { trees: trees.length, capped: false } });
      };
    }, [treeAt, mLatT, mLonT, o0]);

    // A clean slate for the buildings' sources, and a build of the patch.
    const coverBuild = async () => {
      gw.stateAsked.length = 0; gw.ovtAsked.length = 0; gw.metaAsked = 0; gw.catalogHits = 0;
      await page.evaluate(() => { GroundCover.forgetOverture(); window.__treesAsked = 0; DigitalTwin.rebuild(); });
      await settled();
      await page.waitForFunction(() => { const c = DigitalTwin.debug().cover; return c.status === 'ok' || c.status === 'off'; }, null, { timeout: BUILD_TIMEOUT })
        .catch(() => {});
      return dbg();
    };
    // Where each building should stand: its middle in metres, its foot on the
    // ground at its lowest corner (1×), its roof that much above.
    const expectB = async (b, h) => page.evaluate(([b, h, SIZE, EXT, n]) => {
      const lonOf = px => (b.tx + px / EXT) / n * 360 - 180;
      const latOf = py => Math.atan(Math.sinh(Math.PI * (1 - 2 * (b.ty + py / EXT) / n))) * 180 / Math.PI;
      const corners = [[b.x0, b.y0], [b.x0 + SIZE, b.y0], [b.x0 + SIZE, b.y0 + SIZE], [b.x0, b.y0 + SIZE]].map(([px, py]) => DigitalTwin._xzOf(latOf(py), lonOf(px)));
      const d = DigitalTwin.debug();
      const base = Math.min(...corners.map(c => (DigitalTwin._heightAt(c.x, c.z) - d.h0) * d.exag));
      return { x: corners.reduce((s, c) => s + c.x, 0) / 4, z: corners.reduce((s, c) => s + c.z, 0) / 4, base, top: base + h };
    }, [b, h, SIZE, EXT, n]);
    const findB = (list, e) => list.find(p => near(p.x, e.x, 0.3) && near(p.z, e.z, 0.3));

    // 1. Built, and Overture there: the State's buildings in its tile, Overture's elsewhere.
    let c = (await coverBuild()).cover;
    const onePlace = c.result && c.result.tiles[centreKey] === 'state';
    ok('on by default: the trees and buildings are asked for once the patch stands, and drawn', c.on && c.status === 'ok' && c.inScene
      && c.drawn && c.drawn.trees === 2 && c.drawn.buildings > 0, JSON.stringify({ status: c.status, drawn: c.drawn, errs: [c.treesError, c.buildingsError] }));
    ok('the State\'s tile where it has one: the tile the station is in is the State\'s, and Overture is not asked for it',
      stateB.length === 0 || (onePlace && gw.stateAsked.includes(centreKey) && !gw.ovtAsked.includes(centreKey)),
      JSON.stringify({ tiles: c.result && c.result.tiles, stateAsked: gw.stateAsked, ovtAsked: gw.ovtAsked }));
    const sGot = [];
    for (const b of stateB) { const e = await expectB(b, b.h); sGot.push({ e, p: findB(c.buildings, e) }); }
    ok('each State building stands where its outline is, on the ground at its lowest corner, as tall as the State measured it',
      stateB.length > 0 && sGot.every(({ e, p }) => p && p.src === 'state' && near(p.base, e.base, 0.02) && near(p.top, e.top, 0.02)),
      JSON.stringify(sGot).slice(0, 600));
    ok('…and Overture\'s 33 m tower over the same spot is not stood beside it — a house is never drawn twice',
      !c.buildings.some(p => p.h === 33), JSON.stringify(c.buildings.map(p => [p.src, p.h])));
    const ovtOut = ovtB.filter(b => !(onePlace && b.key === centreKey));
    const oGot = [];
    for (const b of ovtOut) { const e = await expectB(b, b.want || 0); oGot.push({ b: b.want, e, p: findB(c.buildings, e) }); }
    ok('Overture\'s buildings in the tiles the State has none for, each as tall as its height says',
      oGot.every(({ b, p, e }) => (b == null ? !p : p && p.src === 'overture' && near(p.top, e.top, 0.02))), JSON.stringify(oGot).slice(0, 600));
    // The trees, where they were found and as tall.
    const tGot = await page.evaluate(([trees, mLat, mLon, o]) => {
      const d = DigitalTwin.debug();
      return trees.map(t => {
        const want = DigitalTwin._xzOf(o.lat - t.dz / mLat, o.lon + t.dx / mLon);
        const p = d.cover.trees.find(q => Math.abs(q.x - want.x) < 0.2 && Math.abs(q.z - want.z) < 0.2);
        return { want, p, ground: (DigitalTwin._heightAt(want.x, want.z) - d.h0) * d.exag, h: t.h, r: t.r };
      });
    }, [treeAt, mLatT, mLonT, o0]);
    ok('each tree in the patch stands where it was found, on the ground under it, as tall as it is and as wide as its crown',
      tGot.slice(0, 2).every(t => t.p && near(t.p.base, t.ground, 0.01) && near(t.p.top - t.p.base, t.h, 1e-6) && near(t.p.r, t.r, 1e-6)),
      JSON.stringify(tGot.slice(0, 2)));
    ok('…and the one outside the patch is not drawn', !tGot[2].p, JSON.stringify(tGot[2]));
    const meshes = Object.fromEntries(c.meshes.map(m => [m.name, m]));
    ok('a few draw calls in all: the buildings one mesh, the trees two instanced meshes, in the 3-D view\'s colours',
      c.meshes.length === 3 && meshes.buildings && !meshes.buildings.instanced && meshes.buildings.colour === '#d9d1c3'
        && meshes['tree crowns'] && meshes['tree crowns'].instanced && meshes['tree crowns'].count === 2 && meshes['tree crowns'].colour === '#3f8f45'
        && meshes['tree trunks'] && meshes['tree trunks'].instanced && meshes['tree trunks'].count === 2 && meshes['tree trunks'].colour === '#6b4a2e',
      JSON.stringify(c.meshes));
    ok('the note says how many, and where they come from, with its words explained on hover',
      /In this patch: 2 trees and \d+ buildings?/.test(c.note || '') && /2010–2020/.test(c.note || '') && /none is under 3 m/.test(c.note || '')
        && await page.evaluate(() => [...document.querySelectorAll('#twin-cover-note .term')].length >= 4
          && [...document.querySelectorAll('#twin-cover-note .term')].every(t => (t.getAttribute('title') || '').length > 40)),
      c.note);
    ok('…and the same words, read without hovering, in a fold beside it',
      await page.evaluate(() => { const dts = [...document.querySelectorAll('#twin-panel-scene .lat-words dt')].map(d => d.textContent);
        return ['Tree height', 'Building height', 'LiDAR', 'Overture Maps'].every(w => dts.includes(w)); }));
    const credits = await page.evaluate(() => document.getElementById('twin-attrib').textContent);
    ok('the sources are credited under the stage: Meta and WRI\'s canopy, the State\'s outlines, and Overture\'s where it stood any',
      /CHMv2/.test(credits) && /State of Queensland — generated building outlines/.test(credits)
        && /Overture Maps Foundation/.test(credits) === !!(c.result && c.result.tally.overture), credits);
    ok('…and nothing about them added to the notes', (await dbg()).notes.length === 0, (await dbg()).notes.join(' | '));

    // 2. The exaggeration lifts the ground under them, not them.
    await page.evaluate(() => DigitalTwin.setExag(2));
    const c2 = (await dbg()).cover;
    const s2 = stateB.length ? await expectB(stateB[0], stateB[0].h) : null;
    const p2 = s2 ? findB(c2.buildings, s2) : null;
    const t2 = c2.trees[0];
    const t2Ground = await page.evaluate(t => (DigitalTwin._heightAt(t.x, t.z) - DigitalTwin.debug().h0) * 2, t2);
    ok('at 2× the buildings and trees stand on the stretched ground, as tall as before',
      (!s2 || (p2 && near(p2.base, s2.base, 0.02) && near(p2.top - p2.base, stateB[0].h, 1e-6))) && near(t2.base, t2Ground, 0.01) && near(t2.top - t2.base, t2.h, 1e-6),
      JSON.stringify({ p2, s2, t2, t2Ground }));
    await page.evaluate(() => DigitalTwin.setExag(1));

    // 3. The .glb carries them.
    const g2 = await page.evaluate(async () => {
      const buf = await DigitalTwin.buildGlb();
      const dv = new DataView(buf);
      const jsonLen = dv.getUint32(12, true);
      const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
      const mesh = name => { const m = json.meshes.find(x => x.name === name); return m ? json.accessors[m.primitives[0].attributes.POSITION] : null; };
      return { names: json.meshes.map(m => m.name), crowns: mesh('tree crowns'), trunks: mesh('tree trunks'), buildings: mesh('buildings'),
               extras: json.asset.extras.trees_and_buildings };
    });
    ok('the .glb has the buildings and every tree, each baked where it stands',
      !!g2.buildings && !!g2.crowns && !!g2.trunks && g2.extras && g2.extras.trees === 2 && g2.extras.buildings > 0
        && g2.crowns.count > 0 && g2.crowns.count % 2 === 0 && g2.crowns.max[1] > g2.crowns.min[1] + 10, JSON.stringify(g2).slice(0, 500));

    // 4. Not built: Overture everywhere, and every kind of height it gives.
    gw.metaBuilt = false;
    c = (await coverBuild()).cover;
    const all = [];
    for (const b of ovtB) { const e = await expectB(b, b.want || 0); all.push({ want: b.want, e, p: findB(c.buildings, e) }); }
    ok('the State\'s tiles not built: the State is not asked for a tile, and Overture\'s buildings stand everywhere',
      gw.stateAsked.length === 0 && c.result.state === 'not built' && Object.values(c.result.tiles).every(f => f === 'overture'),
      JSON.stringify({ stateAsked: gw.stateAsked, tiles: c.result.tiles }));
    ok('…as tall as Overture says, 3.2 m a floor, one storey (3.5 m) with neither, never under 3 m, and none it marks under the ground',
      all.every(({ want, p, e }) => (want == null ? !p : p && near(p.top - p.base, want, 1e-6) && near(p.base, e.base, 0.02))),
      JSON.stringify(all.map(a => ({ want: a.want, got: a.p && a.p.top - a.p.base }))));
    ok('…Overture\'s file is the release its catalogue marks latest, looked up once a page',
      c.result.release === '2026-10-21.0' && gw.catalogHits === 1, JSON.stringify({ release: c.result.release, hits: gw.catalogHits }));

    // 5. Overture out of reach, the State not built: no buildings, the trees
    // still stand, the twin is as it was, and the note says what could not be had.
    gw.ovtDown = true;
    const errsBefore = errors.length;
    const d5 = await coverBuild();
    c = d5.cover;
    ok('Overture out of reach: no buildings, the trees still stand, and the twin is built as ever',
      d5.built && d5.frames > 0 && c.status === 'ok' && c.drawn.buildings === 0 && c.drawn.trees === 2 && c.result.overture === 'failed',
      JSON.stringify({ built: d5.built, status: c.status, drawn: c.drawn, result: c.result }));
    ok('…and the note says Overture\'s buildings could not be reached, with nothing thrown',
      /Overture Maps’ buildings could not be reached just now/.test(c.note || '') && errors.length === errsBefore,
      JSON.stringify({ note: c.note, errors: errors.slice(errsBefore) }));
    gw.ovtDown = false;

    // 6. The canopy out of reach: the buildings still stand, and the note says so.
    gw.metaBuilt = true;
    await page.evaluate(() => { window.__treesFail = true; });
    c = (await coverBuild()).cover;
    ok('the tree heights out of reach: the buildings still stand, no trees, and the note says the tree heights could not be reached',
      c.status === 'ok' && c.drawn.trees === 0 && c.drawn.buildings > 0 && /tree heights could not be reached/i.test(c.note || ''),
      JSON.stringify({ drawn: c.drawn, note: c.note }));
    await page.evaluate(() => { window.__treesFail = false; });

    // 7. The switch: off takes them away, is kept, and asks nothing; on asks again.
    await page.evaluate(() => { const cb = document.getElementById('twin-cover'); cb.checked = false; cb.dispatchEvent(new Event('change')); });
    const off = await dbg();
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('mn-twin')).cover);
    ok('the switch takes them away and is remembered off', !off.cover.on && off.cover.status === 'off' && off.cover.meshes.length === 0
      && !off.cover.inScene && kept === false, JSON.stringify({ cover: off.cover, kept }));
    const offBuild = await coverBuild();
    const askedOff = await page.evaluate(() => window.__treesAsked);
    ok('…and a build with it off asks for nothing: no trees, no State tile, no meta.json, no Overture',
      offBuild.built && offBuild.cover.status === 'off' && askedOff === 0 && gw.stateAsked.length === 0 && gw.metaAsked === 0
        && gw.catalogHits === 0 && gw.ovtAsked.length === 0, JSON.stringify({ askedOff, gw: { ...gw, stateAsked: gw.stateAsked.length } }));
    await page.evaluate(() => DigitalTwin.setCover(true));
    await page.waitForFunction(() => DigitalTwin.debug().cover.status === 'ok', null, { timeout: BUILD_TIMEOUT });
    c = (await dbg()).cover;
    ok('…and on again, they are asked for and stand', c.on && c.drawn.trees === 2 && c.drawn.buildings > 0, JSON.stringify(c.drawn));

    await page.evaluate(() => { GroundCover.trees = window.__realTrees; GroundCover.forgetOverture(); });
    await page.unroute(/\/api\/ground\/qld-buildings\/meta\.json/);
    await page.unroute(/\/api\/ground\/qld-buildings\/\d+\/\d+\/\d+\.pbf/);
    await page.unroute(/stac\.overturemaps\.org\/catalog\.json/);
    await page.unroute(/tiles\.overturemaps\.org\/([^/]+)\/buildings\.pmtiles/);
    await page.evaluate(() => DigitalTwin.rebuild());
    await settled();
  }

  // ── 4. The fallbacks, one host at a time ──────────────────────────────────
  console.log('\nThe fallbacks\n');
  world.dem = 'empty';
  await page.evaluate(() => DigitalTwin.rebuild());
  await settled();
  d = await dbg();
  ok('an empty raster → the ~30 m tiles, and the notes say the State holds nothing here',
    d.source === 'srtm' && d.qld === 'empty' && seen.srtm > 0 && d.notes.some(n => /SRTM/.test(n) && /holds nothing/.test(n)), `${d.source}: ${d.notes.join(' | ')}`);
  ok('the tiles\' ground has relief and the scene stands on it', d.built && d.max - d.min > 0.5 && near(d.pole.baseY, 0, 1e-6), `${d.min}–${d.max}`);
  ok('the status names the tiles', /SRTM ~30 m/.test(d.status), d.status);

  // The tiles are heights above EGM96; everything the ground is measured
  // against is AHD. The tile ground is put into AHD by AHD less EGM96 at the
  // patch's middle (geoid.js), and says by how much — and where that number
  // cannot be had the ground stays EGM96, says so, stands no flood level on
  // itself, and is not remembered, so the next build asks again.
  const sepHere = await page.evaluate(s => Geoid.ahdLessEgm96(s.lat, s.lon), st);
  ok('…put into AHD from EGM96 by the geoid grid\'s own number for the place, and the notes say how far',
    d.datum === 'AHD' && Number.isFinite(sepHere) && near(d.geoid, sepHere, 0.005)
      && d.notes.some(n => /heights above the EGM96 geoid, not AHD/.test(n) && /AHD = EGM96 [−+] \d+\.\d\d m here/.test(n) && /put into AHD/.test(n)),
    `${d.datum} ${d.geoid} vs ${sepHere}: ${d.notes.join(' | ')}`);
  const ahdH0 = d.h0;
  await page.route(/geoid-ahd-egm96\.json/, route => route.abort('blockedbyclient'));
  await page.evaluate(() => { Geoid.seed(null); DigitalTwin.rebuild(); });
  await settled();
  d = await dbg();
  ok('no geoid grid: the tile ground is left in EGM96 — exactly that far from the AHD one — and the notes say so',
    d.datum === 'EGM96' && d.egm96 && d.geoid === null && near(ahdH0 - d.h0, sepHere, 0.002)
      && d.notes.some(n => /left in EGM96/.test(n) && /no level in AHD is stood on it/.test(n)),
    `${d.datum} Δ${(ahdH0 - d.h0).toFixed(4)} ${d.notes.join(' | ')}`);
  ok('…and no flood water stands on it', !(d.flood && !d.flood.none), JSON.stringify(d.flood && d.flood.notes));
  await page.unroute(/geoid-ahd-egm96\.json/);
  await page.evaluate(() => DigitalTwin.rebuild());
  await settled();
  d = await dbg();
  ok('…and an EGM96 ground is not remembered: the next build asks again and is in AHD',
    d.datum === 'AHD' && near(d.h0, ahdH0, 1e-4), `${d.datum} ${d.h0} vs ${ahdH0}`);

  // A request that fails is a different fact from a patch the State holds
  // nothing for, and the note has to say which — one means the data is not
  // there, the other means press Rebuild. Two attempts are made before
  // giving up, so the route sees the request twice.
  const demBefore = patchDem().length;
  world.dem = 'abort';
  await page.evaluate(() => DigitalTwin.rebuild());
  await settled();
  d = await dbg();
  ok('a raster request that fails → the tiles, and a note that says to try again, after one retry',
    d.source === 'srtm' && d.qld === 'failed' && patchDem().length === demBefore + 2 && d.notes.some(n => /could not be reached/.test(n) && /Rebuild/.test(n)),
    `${d.source} ${d.qld} requests:${patchDem().length - demBefore} ${d.notes.join(' | ')}`);

  // A service that snaps the box anyway — the default it had before the
  // parameter, or a future that drops it — is caught from the GeoTIFF's own
  // pixel scale, and is a failed request, not a ground 12% out.
  world.dem = 'snap';
  await page.evaluate(() => DigitalTwin.rebuild());
  await settled();
  d = await dbg();
  ok('a raster that came back a different shape from the one asked for is refused, and the note says so',
    d.source === 'srtm' && d.qld === 'failed' && d.notes.some(n => /different extent/.test(n)),
    `${d.source} ${d.qld} ${d.notes.join(' | ')}`);
  world.dem = 'ok';

  // terrain.js keeps the tiles it decoded, so blocking their host after the
  // step above changes nothing until that cache is released — which is what
  // MemMeter's Release button does, and what the app would do offline after
  // a long session.
  world.dem = 'abort'; world.srtm = 'abort';
  await page.evaluate(() => { Terrain.clear(); DigitalTwin.rebuild(); });
  await settled();
  d = await dbg();
  const empty = await page.evaluate(() => ({
    placeholder: !document.getElementById('twin-placeholder').hidden,
    text: document.getElementById('twin-placeholder').textContent,
    exportOn: !document.getElementById('twin-export').disabled,
  }));
  ok('no ground at all → nothing drawn, said out loud, and no export',
    !d.built && /No ground could be read/.test(d.status) && d.notes.some(n => /Nothing is drawn/.test(n)) && empty.placeholder && !empty.exportOn,
    `${d.status} | ${empty.text}`);

  // (terrain.js remembers a failed tile for a minute; the horizon's sheets
  // would be missing until then, so the memory is cleared with the world.)
  // The browser keeps an image it has already had, and would hand the app the
  // earlier sheet without asking the (now blocked) host — so its cache goes too.
  world.dem = 'ok'; world.srtm = 'ok'; world.img = 'abort';
  await (await page.context().newCDPSession(page)).send('Network.clearBrowserCache');
  await page.evaluate(() => { Terrain.clear(); DigitalTwin.rebuild(); });
  await settled();
  d = await dbg();
  ok('imagery aborted → Esri\'s tiles, and a note that says to try again',
    d.built && d.imagery === 'esri' && d.textured && seen.esri > 0 && d.notes.some(n => /Esri/.test(n) && /could not be fetched/.test(n)),
    `${d.imagery} ${d.notes.join(' | ')}`);

  world.img = 'blank';
  await page.evaluate(() => DigitalTwin.rebuild());
  await settled();
  d = await dbg();
  ok('a blank sheet from the State → Esri\'s tiles, and a note that the State holds nothing here',
    d.imagery === 'esri' && d.notes.some(n => /Esri/.test(n) && /holds nothing/.test(n)), `${d.imagery} ${d.notes.join(' | ')}`);

  world.img = 'abort'; world.esri = 'abort';
  await (await page.context().newCDPSession(page)).send('Network.clearBrowserCache');
  await page.evaluate(() => DigitalTwin.rebuild());
  await settled();
  d = await dbg();
  ok('no imagery at all → the height ramp, and a note', d.built && d.imagery === null && !d.textured && d.notes.some(n => /No imagery/.test(n)),
    `${d.imagery} textured:${d.textured} ${d.notes.join(' | ')}`);

  world.img = 'ok'; world.esri = 'ok';
  await page.evaluate(() => DigitalTwin.rebuild());
  await settled();
  d = await dbg();
  ok('and everything back → the State\'s ground and imagery again', d.source === 'qld' && d.imagery === 'qld' && d.notes.length === 0);

  // ── 5. Walking, and a click on the ground ─────────────────────────────────
  console.log('\nWalking\n');
  const walk = await page.evaluate(async () => {
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    DigitalTwin.toggleWalk();
    await frame();
    const d0 = DigitalTwin.debug();
    const cv = document.getElementById('twin-canvas');
    cv.focus();
    cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }));
    await new Promise(r => setTimeout(r, 600));
    cv.dispatchEvent(new KeyboardEvent('keyup', { key: 'w', bubbles: true }));
    await frame();
    const d1 = DigitalTwin.debug();
    const moved = Math.hypot(d1.camera.x - d0.camera.x, d1.camera.z - d0.camera.z);
    const pressed = document.getElementById('twin-walk').getAttribute('aria-pressed');
    const name = cv.getAttribute('aria-label');
    cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await frame();
    return { mode0: d0.mode, cam0: d0.camera, cam1: d1.camera, moved, pressed, name, modeAfter: DigitalTwin.debug().mode,
             pressedAfter: document.getElementById('twin-walk').getAttribute('aria-pressed') };
  });
  // The eye, against the fixture's ground under the camera (at 1×).
  const eye0 = walk.cam0.y - (atBilinear(walk.cam0.x, walk.cam0.z) - h0);
  const eye1 = walk.cam1.y - (atBilinear(walk.cam1.x, walk.cam1.z) - h0);
  ok('POV puts the eye 1.70 m above the ground under the camera', walk.mode0 === 'walk' && near(eye0, 1.7, 0.01), `${eye0}`);
  // 3.2 m/s for 0.6 s is about two metres; the old 1.6 m/s would be one.
  ok('W walks forward at 3.2 m/s, and the eye stays 1.70 m up', walk.moved > 1.0 && walk.moved < 3.5 && near(eye1, 1.7, 0.01), `${walk.moved.toFixed(2)} m, eye ${eye1}`);
  ok('the button reads as pressed and the canvas name says how to move about', walk.pressed === 'true' && /POV/.test(walk.name), walk.name);
  ok('Escape returns to orbit', walk.modeAfter === 'orbit' && walk.pressedAfter === 'false');

  // A point of ground the canvas itself is under: the station card stands
  // over part of the twin (map-twin.js keeps it above the stage), and a
  // click there is the card's.
  const spot = await page.evaluate(() => {
    const cv = document.getElementById('twin-canvas');
    const r = cv.getBoundingClientRect();
    const first = { x: r.left + r.width * 0.5, y: r.top + r.height * 0.62 };
    if (document.elementFromPoint(first.x, first.y) === cv) return first;
    for (const [x, z] of [[-15, 10], [15, 10], [-15, -10], [0, 15], [-30, 0], [10, -20], [-8, 4]]) {
      const p = DigitalTwin._screen(x, DigitalTwin._heightAt(x, z) - DigitalTwin.debug().h0, z);
      if (p && p.inFront && document.elementFromPoint(p.x, p.y) === cv) return p;
    }
    return null;
  });
  if (spot) await page.mouse.click(spot.x, spot.y);
  await sleep(300);
  const picked = await page.evaluate(() => document.getElementById('twin-pick').textContent);
  ok('a click on the ground is answered, in the 🧊 pane, with where it is and how high', /ground \d+\.\d\d m/.test(picked) && /of the pole/.test(picked), `${picked} — at ${JSON.stringify(spot)}`);

  // ── 5b. The station as built: the Type 3 pole ─────────────────────────────
  // What stands at the origin is read from the record. This station has no
  // water-level sensor in its record, so it is the Type 3 pole: the gauge on
  // top, the enclosure on the south face with the kit its telemetry calls
  // for, the plate with its name and number. Its door opens when the POV eye
  // comes close, and closes when it leaves.
  console.log('\nThe station as built\n');
  const kinds = await page.evaluate(() => {
    const K = DigitalTwin._kind;
    return {
      rainAl:   K({ name: 'Somewhere Ck AL', sensors: [{ alert_id: 1, type: 'Rainfall' }, { alert_id: 2, type: 'Battery' }] }),
      riverAl:  K({ name: 'Somewhere Ck AL', sensors: [{ alert_id: 1, type: 'Rainfall' }, { alert_id: 3, type: 'Water Level' }] }),
      riverTm:  K({ name: 'Somewhere Ck TM', location_types: ['Rain Gauge', 'Water Level'] }),
      bubbler:  K({ name: 'Somewhere Ck TM', sensors: [{ type: 'Gas Pressure' }] }),
      legacy:   K({ name: 'Somewhere Ck', alert_ids: { rainfall: 100, water_level: 101 } }),
      repeater: K({ name: 'Mt Somewhere AL', roles: ['field', 'repeater'], sensors: [{ alert_id: 4, type: 'Rainfall' }] }),
      unknown:  K({ name: 'Somewhere Ck', roles: ['field'] }),
      satcom:   K({ name: 'Somewhere Ck', satcom: { enabled: true } }),
      awrcOnly: K({ name: 'Somewhere Ck', awrc_number: '422988', stream: 'SOMEWHERE CREEK' }),
      // Proposals: the type decides the structure with no address assigned,
      // and the Telemetry field names the kit.
      propWater: K({ name: 'Proposed Ck', proposed: true, station_type: 'auto_water_level' }),
      propRain:  K({ name: 'Proposed Ck', proposed: true, station_type: 'auto_rain_gauge', inspection_config_key: 'alert' }),
      propManW:  K({ name: 'Proposed Ck', proposed: true, station_type: 'manual_water_level' }),
      propManR:  K({ name: 'Proposed Ck', proposed: true, station_type: 'manual_rain_gauge' }),
      typeWins:  K({ name: 'Somewhere Ck AL', station_type: 'auto_water_level', sensors: [{ alert_id: 1, type: 'Rainfall' }] }),
      cfgTm:     K({ name: 'Somewhere Ck', station_type: 'auto_rain_gauge', inspection_config_key: 'campbell_datalogger', alert_ids: { rainfall: 100 } }),
      cfgAlone:  K({ name: 'Somewhere Ck', inspection_config_key: 'gas_only' }),
    };
  });
  ok('a rainfall-only AL station is a pole with an ALERT radio',
    kinds.rainAl.structure === 'pole' && kinds.rainAl.telemetry === 'alert' && kinds.rainAl.telemetryKnown, JSON.stringify(kinds.rainAl));
  ok('a Water Level sensor, a Water Level listing, a Gas Pressure sensor or a legacy water_level address makes it a tower',
    ['riverAl', 'riverTm', 'bubbler', 'legacy'].every(k => kinds[k].structure === 'tower' && kinds[k].water),
    JSON.stringify([kinds.riverAl.structure, kinds.riverTm.structure, kinds.bubbler.structure, kinds.legacy.structure]));
  ok('TM in the name, or satcom, is TM telemetry; AL and ALERT addresses are ALERT',
    kinds.riverTm.telemetry === 'tm' && kinds.satcom.telemetry === 'tm' && kinds.legacy.telemetry === 'alert' && kinds.riverAl.telemetry === 'alert');
  ok('a rain-and-repeater is a pole', kinds.repeater.structure === 'pole' && kinds.repeater.repeater);
  ok('a station the record cannot place is a red post rather than a guess, and says what is not known',
    kinds.unknown.structure === 'post' && !kinds.unknown.telemetryKnown && /neither what it measures nor whether/.test(kinds.unknown.unsure)
      && kinds.awrcOnly.structure === 'post' && kinds.satcom.structure === 'post' && /a radio reads it/.test(kinds.satcom.unsure),
    JSON.stringify([kinds.unknown, kinds.satcom.unsure]));
  ok('a proposed automatic water level station is the tower and an automatic rain gauge the pole, with no ALERT address',
    kinds.propWater.structure === 'tower' && kinds.propWater.telemetered && !kinds.propWater.unsure
      && kinds.propRain.structure === 'pole' && kinds.propRain.telemetry === 'alert' && kinds.propRain.telemetryKnown,
    JSON.stringify([kinds.propWater, kinds.propRain]));
  ok('a proposed manual one is the staff gauge or the collector',
    kinds.propManW.structure === 'staff' && kinds.propManR.structure === 'collector', JSON.stringify([kinds.propManW.structure, kinds.propManR.structure]));
  ok('the station type wins over what the sensors say',
    kinds.typeWins.structure === 'tower', JSON.stringify(kinds.typeWins));
  ok('the Telemetry field wins over the ALERT addresses, and alone makes a station automatic',
    kinds.cfgTm.telemetry === 'tm' && kinds.cfgTm.telemetryKnown && kinds.cfgTm.structure === 'pole'
      && kinds.cfgAlone.structure === 'tower' && kinds.cfgAlone.telemetered,
    JSON.stringify([kinds.cfgTm, kinds.cfgAlone]));

  d = await dbg();
  const model = d.model;
  ok('the twin\'s station is the pole its record says, with the right kit inside',
    model && model.structure === 'pole' && model.telemetry === st.kind.telemetry && model.plate.name === st.name && model.plate.number === st.number
      && model.parts.includes('rain gauge') && model.parts.includes('gauge ring') && model.parts.includes('concrete pad')
      && model.parts.includes('solar panel') && model.parts.includes('whip antenna') && model.parts.includes('enclosure door')
      && model.parts.includes('name plate') && model.parts.includes('DIN rail') && model.parts.includes('cable gland')
      && (st.kind.telemetry === 'alert' ? model.parts.includes('ERT-A2') && !model.parts.includes('CR300')
                                        : model.parts.includes('CR300') && model.parts.includes('Beam SBD modem') && !model.parts.includes('ERT-A2')),
    JSON.stringify({ structure: model && model.structure, telemetry: model && model.telemetry, plate: model && model.plate, parts: model && model.parts.length }));
  ok('the pole is still 2.000 m × Ø0.300 m with its foot at the origin, and the label sits over the gauge',
    near(d.pole.h, 2, 1e-9) && near(d.pole.r, 0.15, 1e-9) && near(d.pole.baseY, 0, 1e-6) && near(model.top, 2.35, 1e-6) && model.ladder === null);
  // The door: shut in orbit, shut when the visitor is far, open when they
  // come up to it, shut again when they leave.
  const frames = n => page.evaluate(n => new Promise(r => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const doorFar = await page.evaluate(() => { DigitalTwin._pov({ px: 0, pz: 8, yaw: 0, pitch: 0 }); return DigitalTwin.debug().model.doors; });
  await frames(30);
  const doorFar2 = await page.evaluate(() => DigitalTwin.debug().model.doors);
  ok('eight metres off, the enclosure door is shut',
    doorFar.length === 1 && doorFar[0].name === 'enclosure door' && !doorFar2[0].wanted && near(doorFar2[0].angle, 0, 1e-6), JSON.stringify(doorFar2));
  await page.evaluate(() => DigitalTwin._pov({ px: 0.4, pz: 1.4, yaw: 0, pitch: -0.15 }));
  await page.waitForFunction(() => { const d = DigitalTwin.debug().model.doors[0]; return Math.abs(d.angle - d.open) < 1e-6; }, null, { timeout: 10_000 }).catch(() => {});
  const doorNear = await page.evaluate(() => DigitalTwin.debug().model.doors[0]);
  ok('walked up to it, the door swings open and the kit inside is on view',
    doorNear.wanted && near(doorNear.angle, doorNear.open, 1e-6) && doorNear.open < -1.5, JSON.stringify(doorNear));
  await page.evaluate(() => document.getElementById('twin-canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await page.waitForFunction(() => Math.abs(DigitalTwin.debug().model.doors[0].angle) < 1e-6, null, { timeout: 10_000 }).catch(() => {});
  const doorAfter = await page.evaluate(() => ({ door: DigitalTwin.debug().model.doors[0], mode: DigitalTwin.debug().mode }));
  ok('and shuts again when the visitor leaves', doorAfter.mode === 'orbit' && near(doorAfter.door.angle, 0, 1e-6), JSON.stringify(doorAfter));

  // ── 5c. The station as built: the river-gauge tower ───────────────────────
  // A station whose record has a water-level sensor gets the tower: the mast,
  // the platform 3 m up with its rails, the cabinet with the Kisters HS40
  // above and the power and telemetry below, the ladder up the south side.
  // The visitor walks into the ladder, climbs it, steps onto the deck where
  // the door opens on its own, and climbs down again.
  console.log('\nThe tower\n');
  const tst = await page.evaluate(() => {
    const s = state.data.stations.find(x => isFinite(x.lat) && isFinite(x.lon)
      && x.lat < -10 && x.lat > -28.5 && x.lon > 140 && x.lon < 153.5 && x.elevation_ahd != null
      && DigitalTwin._kind(x).structure === 'tower' && x.station_number);
    return s ? { id: s.id, name: s.name, number: String(s.station_number), kind: DigitalTwin._kind(s) } : null;
  });
  ok('the records hold a station with a water-level sensor inside Queensland', !!tst, tst && tst.name);
  if (tst) {
    await page.evaluate(id => DigitalTwin.openStation(id), tst.id);
    await page.waitForFunction(id => DigitalTwin.debug().built && DigitalTwin.debug().stationId === id, tst.id, { timeout: BUILD_TIMEOUT });
    await settled();
    d = await dbg();
    const tm = d.model;
    ok('the twin\'s station is the tower, its mast 3 m (the 3.0 m default) and Ø0.300 m with its foot at the origin',
      tm && tm.structure === 'tower' && near(d.pole.h, 3, 1e-9) && near(d.pole.r, 0.15, 1e-9) && near(d.pole.baseY, 0, 1e-6), JSON.stringify({ structure: tm && tm.structure, pole: d.pole }));
    const rungs = tm ? tm.parts.filter(n => n === 'ladder rung').length : 0;
    // Rungs every 300 mm: 10 on the base section, then the fly's from 2.15 m up
    // to 0.1 m short of the stiles' top — so how many depends on the ground.
    const wantRungs = tm && tm.ladder ? (() => {
      const rise = 3.05 - tm.ladder.y, len = Math.hypot(rise, rise * 0.25) + 1.0;
      return 10 + Math.floor((len - 0.1 - 2.15) / 0.3 + 1e-9) + 1;
    })() : 0;
    // The ladder's feet are past the 2100 footing (its south edge 1.05 m out),
    // on the ground there — however far below the slab that is.
    ok('the platform, its rails, an extension ladder leaning on the south edge at 1 in 4 down to the ground past the footing, rungs every 300 mm, the gauge and the antenna mast are there',
      tm && tm.deck && near(tm.deck.top, 3.05, 1e-9) && near(tm.deck.half, 0.9, 1e-9) && tm.ladder && near(tm.ladder.run, 0.25, 1e-9)
        && near(tm.ladder.foot, 1.005 + (3.05 - tm.ladder.y) * 0.25, 1e-9) && tm.ladder.foot > 1.05 && Math.abs(tm.ladder.footY - tm.ladder.y) < 0.3 && rungs === wantRungs && tm.parts.includes('platform grating') && tm.parts.filter(n => n === 'handrail').length === 10
        && tm.parts.includes('ladder stile') && tm.parts.includes('ladder guide bracket') && !tm.parts.includes('ladder bracket')
        && tm.parts.includes('rain gauge') && tm.parts.includes('antenna mast') && tm.parts.includes('solar panel'),
      JSON.stringify({ deck: tm && tm.deck, ladder: tm && tm.ladder, rungs, wantRungs, rails: tm && tm.parts.filter(n => n === 'handrail').length }));
    ok('the tower stands on a foundation slab 100 mm proud of the ground, a staff gauge up its mast reading the gauge where its zero is AHD',
      tm && tm.parts.includes('foundation slab') && tm.parts.includes('gauge board') && tm.parts.includes('gauge board graduations')
        && tm.towerStaff && isFinite(tm.towerStaff.base)
        && (d.flood && !d.flood.none && d.flood.zero != null ? tm.towerStaff.onGauge : true),
      JSON.stringify({ staff: tm && tm.towerStaff, zero: d.flood && d.flood.zero }));
    if (d.flood && !d.flood.none && d.flood.towerMarks) {
      const tmk = d.flood.towerMarks;
      ok('the levels that fall on the tower are banded on it, a call-out each, never in the .glb',
        tmk.marks.length > 0 && tmk.callouts.length === tmk.marks.length && !tmk.exported
          && tmk.marks.every(mk => mk.y > 0.1 && mk.y <= 3.05 + 1.1), JSON.stringify(tmk));
    }
    ok('the cabinet holds the Kisters HS40 bubbler above and the Victron, the telemetry, the terminals and the battery below, and the plate names the station',
      tm && ['Kisters HS40 panel', 'HS40 desiccant tube', 'HS40 pressure gauge', 'Kisters HS40 display', 'HS40 valve', 'HS40 compressor control', 'HS40 compressor',
             'Victron charge controller', 'DIN rail', 'battery', 'name plate', 'cabinet door'].every(n => tm.parts.includes(n))
        && (tst.kind.telemetry === 'alert' ? tm.parts.includes('ERT-A2') : tm.parts.includes('CR300') && tm.parts.includes('Beam SBD modem'))
        && tm.plate.name === tst.name && tm.plate.number === tst.number && tm.telemetry === tst.kind.telemetry,
      JSON.stringify({ telemetry: tm && tm.telemetry, plate: tm && tm.plate, missing: tm && ['Kisters HS40 panel', 'Victron charge controller', 'battery', 'cabinet door'].filter(n => !tm.parts.includes(n)) }));
    // The platform height is the station's own (0040): none recorded in the
    // test's register, so the 3.0 m default, and the box says whether this
    // browser may change it.
    const towerBox = await page.evaluate(() => {
      const sel = document.getElementById('twin-tower'), msg = document.getElementById('twin-tower-msg');
      return sel ? { value: sel.value, options: [...sel.options].map(o => o.value), disabled: sel.disabled, msg: msg && msg.textContent } : null;
    });
    ok('the Scene panel offers the tower\'s two platform heights, 3.0 m (the default) chosen, and says whether it can be saved',
      towerBox && towerBox.value === '3.0' && towerBox.options.join() === '3.0,4.5' && !!towerBox.msg
        && (towerBox.disabled ? !/Saved on the station/.test(towerBox.msg) : /default/.test(towerBox.msg)), JSON.stringify(towerBox));
    ok('the note says when the telemetry is a guess',
      tst.kind.telemetryKnown ? !d.notes.some(n => /telemetry/i.test(n)) : d.notes.some(n => /telemetry/i.test(n) && /TM/.test(n)), d.notes.join(' | '));

    // Up the ladder. The visitor stands a metre and a half south of it,
    // facing north, and holds W with Shift.
    const hold = async (keys, ms) => {
      await page.evaluate(keys => { const cv = document.getElementById('twin-canvas'); cv.focus(); for (const k of keys) cv.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); }, keys);
      await sleep(ms);
      await page.evaluate(keys => { const cv = document.getElementById('twin-canvas'); for (const k of keys) cv.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true })); }, keys);
      await frames(3);
    };
    const groundEye = await page.evaluate(() => { const c = DigitalTwin._pov({ px: 0, pz: 3.5, yaw: 0, pitch: 0 }); const d = DigitalTwin.debug(); return { c, level: d.model.level, ground: d.yAt(0, 3.5) }; });
    ok('on the ground south of the ladder, facing it', groundEye.level === 'ground' && near(groundEye.c.y - groundEye.ground, 1.7, 0.01), JSON.stringify(groundEye));
    // W held until the ladder is taken and climbed a little — however fast
    // this machine draws frames.
    await page.evaluate(() => { const cv = document.getElementById('twin-canvas'); cv.focus(); cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true })); });
    await page.waitForFunction(() => { const m = DigitalTwin.debug().model; return m.level === 'ladder' && m.climb > 0.05; }, null, { timeout: 6000 }).catch(() => {});
    await page.evaluate(() => document.getElementById('twin-canvas').dispatchEvent(new KeyboardEvent('keyup', { key: 'w', bubbles: true })));
    await frames(3);
    const onLadder = await page.evaluate(() => { const d = DigitalTwin.debug(); return { level: d.model.level, climb: d.model.climb, walker: d.model.walker, cam: d.camera, footY: d.model.ladder.footY, ladder: d.model.ladder }; });
    ok('walking into the foot of the ladder takes hold of it, and W climbs',
      onLadder.level === 'ladder' && onLadder.climb > 0.05 && near(onLadder.walker.x, 0, 1e-6)
        && near(onLadder.walker.z, onLadder.ladder.stand - onLadder.climb * onLadder.ladder.run, 1e-6)
        && near(onLadder.cam.y - onLadder.footY - onLadder.climb, 1.7, 0.01), JSON.stringify(onLadder));
    await hold(['w', 'Shift'], 2400);
    const onDeck = await page.evaluate(() => { const d = DigitalTwin.debug(); return { level: d.model.level, walker: d.model.walker, cam: d.camera, door: d.model.doors[0] }; });
    ok('at the top the visitor steps onto the platform, eye 1.70 m over the grating, facing the cabinet',
      onDeck.level === 'deck' && near(onDeck.cam.y, 3.05 + 1.7, 0.01) && Math.abs(onDeck.walker.x) < 0.9 && Math.abs(onDeck.walker.z) < 0.9 && near(onDeck.walker.yaw, 0, 1e-6),
      JSON.stringify({ level: onDeck.level, cam: onDeck.cam, walker: onDeck.walker }));
    await page.waitForFunction(() => { const d = DigitalTwin.debug().model.doors[0]; return Math.abs(d.angle - d.open) < 1e-6; }, null, { timeout: 10_000 }).catch(() => {});
    const deckDoor = await page.evaluate(() => DigitalTwin.debug().model.doors[0]);
    ok('and the cabinet door opens on its own', deckDoor.name === 'cabinet door' && deckDoor.when === 'deck' && deckDoor.wanted && near(deckDoor.angle, deckDoor.open, 1e-6), JSON.stringify(deckDoor));
    // The toe boards hold: walking north runs into the cabinet, not off the edge.
    await hold(['w'], 700);
    const held = await page.evaluate(() => DigitalTwin.debug().model);
    ok('the deck holds the visitor: walking on runs up to the cabinet, never off the platform',
      held.level === 'deck' && held.walker.z >= held.deck.front - 1e-6 && Math.abs(held.walker.x) <= 0.9, JSON.stringify(held.walker));
    // Down: turn about, walk out through the hatch onto the ladder, and S down.
    await page.evaluate(() => DigitalTwin._turn({ yaw: Math.PI }));
    await hold(['w'], 900);
    const back = await page.evaluate(() => DigitalTwin.debug().model);
    ok('walking out through the hatch, facing it, is back onto the ladder at the top', back.level === 'ladder' && near(back.climb, back.ladder.height, 0.3), JSON.stringify({ level: back.level, climb: back.climb, h: back.ladder.height }));
    await hold(['s', 'Shift'], 2400);
    const down = await page.evaluate(() => ({ level: DigitalTwin.debug().model.level, door: DigitalTwin.debug().model.doors[0] }));
    ok('S climbs down to the ground, and the door has shut behind', down.level === 'ground' && !down.door.wanted, JSON.stringify(down));
    await page.evaluate(() => document.getElementById('twin-canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await frames(3);
    ok('Escape leaves the POV', (await dbg()).mode === 'orbit');
    // 🧭 Orientation (0044): turned to face east, the tower turns as a whole,
    // and the ladder — now on its east — is walked into and climbed the same
    // way, from the east, facing west. Cancel puts it back.
    await page.evaluate(() => DigitalTwin.toggleOrient());
    await frames(2);
    const orientUi = await page.evaluate(() => ({ panel: !document.getElementById('twin-orient-panel').hidden,
      pressed: document.getElementById('twin-orient-btn').getAttribute('aria-pressed'), f: DigitalTwin._facing() }));
    ok('🧭 Orientation opens its panel on the stage, at the default: facing south, not turned',
      orientUi.panel && orientUi.pressed === 'true' && orientUi.f.deg === 180 && orientUi.f.turn === 0, JSON.stringify(orientUi));
    await page.evaluate(() => DigitalTwin.orientTo(90));
    await frames(2);
    const turned = await page.evaluate(() => ({ f: DigitalTwin._facing(), word: document.getElementById('twin-orient-word').textContent,
      box: document.getElementById('twin-orient-deg').value }));
    ok('set to 90°, the model is turned a quarter anticlockwise from as built, and the panel says E',
      turned.f.deg === 90 && near(turned.f.turn, -Math.PI / 2, 1e-9) && turned.word === 'E' && turned.box === '90', JSON.stringify(turned));
    await page.evaluate(() => DigitalTwin._pov({ px: 3.5, pz: 0, yaw: -Math.PI / 2, pitch: 0 }));
    await page.evaluate(() => { const cv = document.getElementById('twin-canvas'); cv.focus(); cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true })); });
    await page.waitForFunction(() => { const m = DigitalTwin.debug().model; return m.level === 'ladder' && m.climb > 0.05; }, null, { timeout: 6000 }).catch(() => {});
    await page.evaluate(() => document.getElementById('twin-canvas').dispatchEvent(new KeyboardEvent('keyup', { key: 'w', bubbles: true })));
    await frames(3);
    const tLadder = await page.evaluate(() => { const d = DigitalTwin.debug(); return { level: d.model.level, climb: d.model.climb, walker: d.model.walker, ladder: d.model.ladder }; });
    ok('turned, the ladder is on the east and taken from the east, facing west',
      tLadder.level === 'ladder' && near(tLadder.walker.z, 0, 1e-6)
        && near(tLadder.walker.x, tLadder.ladder.stand - tLadder.climb * tLadder.ladder.run, 1e-6)
        && near(tLadder.walker.yaw, -Math.PI / 2, 1e-6), JSON.stringify(tLadder));
    await hold(['w', 'Shift'], 2400);
    const tDeck = await page.evaluate(() => DigitalTwin.debug().model);
    ok('and climbed onto the platform, facing the cabinet on its west',
      tDeck.level === 'deck' && Math.abs(tDeck.walker.x) < 0.9 && Math.abs(tDeck.walker.z) < 0.9 && near(tDeck.walker.yaw, -Math.PI / 2, 1e-6),
      JSON.stringify(tDeck.walker));
    await page.evaluate(() => document.getElementById('twin-canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await page.evaluate(() => DigitalTwin.orientCancel());
    await frames(2);
    const undone = await page.evaluate(() => ({ f: DigitalTwin._facing(), panel: !document.getElementById('twin-orient-panel').hidden }));
    ok('Cancel puts it back facing south and closes the panel', undone.f.deg === 180 && undone.f.turn === 0 && !undone.f.open && !undone.panel, JSON.stringify(undone));
    // Back to the pole station for what follows.
    await page.evaluate(id => DigitalTwin.openStation(id), st.id);
    await page.waitForFunction(id => DigitalTwin.debug().built && DigitalTwin.debug().stationId === id, st.id, { timeout: BUILD_TIMEOUT });
    await settled();
  }

  // ── 5d. The room: exploring together ──────────────────────────────────────
  // The twin joined the station's room when its scene stood (the fake above
  // answered). What went out, and then a visitor played in from the server
  // side: joining, walking, pointing, leaving — measured as the figure drawn.
  console.log('\nThe room\n');
  const conn = room.sockets[room.sockets.length - 1];
  const join = conn && conn.frames.find(f => f.event === 'phx_join');
  const trackF = conn && conn.frames.find(f => f.event === 'presence');
  const pres = (await dbg()).presence;
  ok('the twin joined a public room named for the station, with presence and a per-tab key, publishable key as the token',
    !!join && join.topic === `realtime:twin:${st.id}` && join.payload.config.broadcast.self === false && join.payload.config.presence.enabled === true
      && typeof join.payload.config.presence.key === 'string' && join.payload.config.presence.key.length >= 8 && join.payload.config.private === false
      && join.payload.access_token === 'sb_publishable_PV9VjCM8NQeGAJMuwa5TKA_yX9GWacY' && pres && pres.status === 'joined' && pres.key === join.payload.config.presence.key,
    JSON.stringify({ topic: join && join.topic, config: join && join.payload.config, status: pres && pres.status }));
  ok('the socket dialled the project directly, in protocol 1.0.0 — this origin has no Worker in front of it',
    !!conn && /^wss:\/\/jjprlritvhdqpvphfrnu\.supabase\.co\/realtime\/v1\/websocket\?apikey=.*&vsn=1\.0\.0$/.test(conn.url), conn && conn.url);
  const tp = trackF && trackF.payload && trackF.payload.payload;
  ok('it tracked a name and three colours — no address, no id that outlives the tab',
    !!tp && trackF.payload.type === 'presence' && trackF.payload.event === 'track' && /^Visitor \d{3}$/.test(tp.name)
      && [tp.hat, tp.shirt, tp.pants].every(c => /^#[0-9a-f]{6}$/.test(c)) && !('uid' in tp)
      && !JSON.stringify(tp).includes('@') && trackF.join_ref === join.ref,
    JSON.stringify(tp));
  ok('the line under the stage says only you are here, and what the others would see you as',
    /Only you here.*would see you as Visitor \d{3}/.test(await page.evaluate(() => document.getElementById('twin-peers').textContent)));

  // A visitor who changes a colour is a leave and a join of one key in one
  // diff — the same person, still there, in the new colour, where they were.
  const RETRACK = 'peer-retrack';
  roomSend({ topic: `realtime:twin:${st.id}`, event: 'presence_diff', ref: null,
             payload: { joins: { [RETRACK]: { metas: [{ phx_ref: 'r1', name: 'kim', hat: '#ffffff', shirt: '#00aa00', pants: '#0000ff' }] } }, leaves: {} } });
  await page.waitForFunction(() => DigitalTwin.debug().presence.peers.length === 1, null, { timeout: 5000 }).catch(() => {});
  roomSend({ topic: `realtime:twin:${st.id}`, event: 'broadcast', ref: null,
             payload: { type: 'broadcast', event: 'pose', payload: { key: RETRACK, mode: 'walk', x: -3, z: 2, yaw: 1, pitch: 0, level: 'ground', climb: 0, point: false } } });
  await page.waitForFunction(() => { const a = DigitalTwin.debug().avatars[0]; return a && a.visible; }, null, { timeout: 5000 }).catch(() => {});
  roomSend({ topic: `realtime:twin:${st.id}`, event: 'presence_diff', ref: null,
             payload: { joins: { [RETRACK]: { metas: [{ phx_ref: 'r2', name: 'kim', hat: '#e03030', shirt: '#00aa00', pants: '#0000ff' }] } },
                        leaves: { [RETRACK]: { metas: [{ phx_ref: 'r1', name: 'kim', hat: '#ffffff', shirt: '#00aa00', pants: '#0000ff' }] } } } });
  await page.waitForFunction(() => { const a = DigitalTwin.debug().avatars[0]; return a && a.hat === '#e03030' && a.visible; }, null, { timeout: 5000 }).catch(() => {});
  const retracked = await dbg();
  ok('a visitor who changes their hat is still there, in the new hat, where they stood',
    retracked.presence.peers.length === 1 && retracked.avatars.length === 1 && retracked.avatars[0].hat === '#e03030' && retracked.avatars[0].hatDrawn === '#e03030'
      && retracked.avatars[0].visible && near(retracked.avatars[0].x, -3, 1e-6) && near(retracked.avatars[0].z, 2, 1e-6),
    JSON.stringify(retracked.avatars));
  roomSend({ topic: `realtime:twin:${st.id}`, event: 'presence_diff', ref: null, payload: { joins: {}, leaves: { [RETRACK]: { metas: [{ phx_ref: 'r2' }] } } } });
  await page.waitForFunction(() => DigitalTwin.debug().avatars.length === 0, null, { timeout: 5000 }).catch(() => {});

  // A room flooded with keys: figures for eight, a count for the rest, and
  // the twin listening rather than publishing.
  const flood = {};
  for (let i = 0; i < 12; i++) flood[`flood-${i}`] = { metas: [{ phx_ref: `f${i}`, name: `<b>f${i}</b>`, hat: '#ffd400', shirt: '#ff6a00', pants: '#1f2a44' }] };
  roomSend({ topic: `realtime:twin:${st.id}`, event: 'presence_diff', ref: null, payload: { joins: flood, leaves: {} } });
  await page.waitForFunction(() => DigitalTwin.debug().presence.peers.length === 12, null, { timeout: 5000 }).catch(() => {});
  const flooded = await page.evaluate(() => { const d = DigitalTwin.debug(); const el = document.getElementById('twin-peers'); return { peers: d.presence.peers.length, drawn: d.presence.peers.filter(p => p.drawn).length, avatars: d.avatars.length, spectating: d.presence.spectating, text: el.textContent, html: el.innerHTML }; });
  ok('twelve keys at once: eight figures, "and 4 more", the names escaped, and the twin listening only',
    flooded.peers === 12 && flooded.drawn === 8 && flooded.avatars === 8 && /and 4 more/.test(flooded.text) && /listening only/.test(flooded.text)
      && !/<b>/.test(flooded.html) && /&lt;b&gt;/.test(flooded.html),
    JSON.stringify({ peers: flooded.peers, drawn: flooded.drawn, avatars: flooded.avatars, text: flooded.text.slice(0, 120) }));
  const floodLeaves = {};
  for (let i = 0; i < 12; i++) floodLeaves[`flood-${i}`] = { metas: [{ phx_ref: `f${i}` }] };
  roomSend({ topic: `realtime:twin:${st.id}`, event: 'presence_diff', ref: null, payload: { joins: {}, leaves: floodLeaves } });
  await page.waitForFunction(() => DigitalTwin.debug().presence.peers.length === 0, null, { timeout: 5000 }).catch(() => {});

  // A visitor arrives.
  const PEER = 'peer-abc123';
  const groundAt0 = (x, z) => atBilinear(x, z) - h0;
  await page.evaluate(() => {});
  roomSend({ topic: `realtime:twin:${st.id}`, event: 'presence_diff', ref: null,
             payload: { joins: { [PEER]: { metas: [{ phx_ref: 'p1', name: 'bao', hat: '#ff0000', shirt: '#00aa00', pants: '#0000ff', uid: 'u-2', since: 'now' }] } }, leaves: {} } });
  await page.waitForFunction(() => DigitalTwin.debug().presence.peers.length === 1, null, { timeout: 5000 }).catch(() => {});
  let rd = await dbg();
  ok('a visitor who joins is listed by name, and has a figure waiting for a pose',
    rd.presence.peers.length === 1 && rd.presence.peers[0].name === 'bao' && rd.avatars.length === 1 && !rd.avatars[0].visible
      && rd.avatars[0].hat === '#ff0000' && rd.avatars[0].hatDrawn === '#ff0000'
      && /With you:.*bao/.test(await page.evaluate(() => document.getElementById('twin-peers').textContent)),
    JSON.stringify({ peers: rd.presence.peers.map(p => p.name), avatars: rd.avatars }));
  // …and walks: a first pose, then a second, walked to over the time between.
  const pose = (x, z, extra = {}) => ({ topic: `realtime:twin:${st.id}`, event: 'broadcast', ref: null,
    payload: { type: 'broadcast', event: 'pose', payload: { key: PEER, mode: 'walk', x, z, yaw: 0.5, pitch: 0, level: 'ground', climb: 0, point: false, ...extra } } });
  roomSend(pose(4, 6));
  await page.waitForFunction(() => { const a = DigitalTwin.debug().avatars[0]; return a && a.visible; }, null, { timeout: 5000 }).catch(() => {});
  rd = await dbg();
  const av = rd.avatars[0];
  ok('the first pose puts the figure on the ground where it says, turned the way it looks',
    av && av.visible && near(av.x, 4, 1e-6) && near(av.z, 6, 1e-6) && near(av.y, groundAt0(4, 6), 1e-3) && near(av.yaw, 0.5, 1e-6),
    JSON.stringify({ av, ground: groundAt0(4, 6) }));
  await sleep(250);
  const framesBefore = (await dbg()).frames;
  roomSend(pose(6, 6));
  // The first frame that shows it moved — part way on any machine that draws
  // faster than the walk, at the end on one that does not.
  await page.waitForFunction(() => { const a = DigitalTwin.debug().avatars[0]; return a && a.x > 4; }, null, { timeout: 5000 }).catch(() => {});
  const mid = (await dbg()).avatars[0];
  await page.waitForFunction(() => { const a = DigitalTwin.debug().avatars[0]; return a && a.settled; }, null, { timeout: 5000 }).catch(() => {});
  rd = await dbg();
  const end = rd.avatars[0];
  ok('the second pose is walked to — on the way when first seen, there by the end — and the loop drew the walk',
    mid && mid.x > 4 && mid.x <= 6.001 && end && near(end.x, 6, 1e-6) && end.settled && rd.frames > framesBefore,
    JSON.stringify({ mid: mid && mid.x, end: end && end.x, settled: end && end.settled, frames: [framesBefore, rd.frames] }));
  // …and points: the arm goes up, the laser lands on the ground.
  roomSend(pose(6, 6, { yaw: 0.5, pitch: -0.35, point: true }));
  await page.waitForFunction(() => { const a = DigitalTwin.debug().avatars[0]; return a && a.pointing && a.laser && a.settled; }, null, { timeout: 5000 }).catch(() => {});
  rd = await dbg();
  const pt = rd.avatars[0];
  ok('pointing raises the arm and lays a laser from the hand to the ground, its dot on the terrain',
    pt && pt.pointing && pt.armRaised && pt.laser && pt.laser.len > 1 && pt.laser.len < 60
      && near(pt.laser.dot.y, groundAt0(pt.laser.dot.x, pt.laser.dot.z), 0.15),
    JSON.stringify({ arm: pt && pt.armRaised, laser: pt && pt.laser, ground: pt && pt.laser && groundAt0(pt.laser.dot.x, pt.laser.dot.z) }));
  ok('a figure in orbit is named but not drawn', await (async () => {
    roomSend(pose(6, 6, { mode: 'orbit' }));
    await page.waitForFunction(() => { const a = DigitalTwin.debug().avatars[0]; return a && !a.visible; }, null, { timeout: 5000 }).catch(() => {});
    const t = await page.evaluate(() => document.getElementById('twin-peers').textContent);
    const a = (await dbg()).avatars[0];
    return a && !a.visible && /bao/.test(t) && /looking on/.test(t);
  })());

  // The visitor's own pointer: Space held in the POV, and the latch.
  const own = await page.evaluate(async () => {
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    DigitalTwin._pov({ px: 2, pz: 3, yaw: 0.3, pitch: -0.4 });
    const cv = document.getElementById('twin-canvas'); cv.focus();
    cv.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await frame(); await frame();
    const held = DigitalTwin.debug();
    cv.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
    await frame(); await frame();
    const released = DigitalTwin.debug();
    DigitalTwin.togglePoint();
    await frame(); await frame();
    const latched = { pointing: DigitalTwin.debug().pointing, pressed: document.getElementById('twin-point').getAttribute('aria-pressed'), laser: DigitalTwin.debug().laser };
    cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await frame();
    const left = { pointing: DigitalTwin.debug().pointing, pressed: document.getElementById('twin-point').getAttribute('aria-pressed'), mode: DigitalTwin.debug().mode };
    return { held: { pointing: held.pointing, laser: held.laser, cam: held.camera }, released: { pointing: released.pointing, laser: released.laser }, latched, left };
  });
  ok('Space held in the POV points: a laser from beside the eye with its dot on the ground; released, it goes',
    own.held.pointing && own.held.laser && own.held.laser.len > 0.5 && near(own.held.laser.dot.y, groundAt0(own.held.laser.dot.x, own.held.laser.dot.z), 0.15)
      && !own.released.pointing && !own.released.laser,
    JSON.stringify(own.held) + ' → ' + JSON.stringify(own.released));
  ok('the Point button latches it, reads as pressed, and leaving the POV releases it',
    own.latched.pointing && own.latched.pressed === 'true' && !!own.latched.laser && !own.left.pointing && own.left.pressed === 'false' && own.left.mode === 'orbit',
    JSON.stringify({ latched: own.latched, left: own.left }));

  // What goes out: poses on change, four a second at most, with the tab's own key.
  const sentBefore = conn.frames.filter(f => f.event === 'broadcast').length;
  await page.evaluate(() => DigitalTwin._pov({ px: 0, pz: 8, yaw: 0, pitch: 0 }));
  await page.evaluate(() => { const cv = document.getElementById('twin-canvas'); cv.focus(); cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true })); });
  await sleep(1000);
  await page.evaluate(() => document.getElementById('twin-canvas').dispatchEvent(new KeyboardEvent('keyup', { key: 'w', bubbles: true })));
  await sleep(400);
  const walked = conn.frames.filter(f => f.event === 'broadcast').slice(sentBefore);
  await sleep(1000);
  const idle = conn.frames.filter(f => f.event === 'broadcast').length - sentBefore - walked.length;
  ok('walking for a second sent a few poses — never more than four a second — each with this tab\'s key and metres from the station',
    walked.length >= 2 && walked.length <= 7 && walked.every(f => f.payload.type === 'broadcast' && f.payload.event === 'pose' && f.payload.payload.key === pres.key
      && f.payload.payload.mode === 'walk' && isFinite(f.payload.payload.x) && isFinite(f.payload.payload.z)) && idle <= 1,
    `${walked.length} while walking, ${idle} while still; last ${JSON.stringify(walked[walked.length - 1] && walked[walked.length - 1].payload.payload)}`);
  await page.evaluate(() => document.getElementById('twin-canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));

  // Nothing of the room in the .glb.
  roomSend(pose(5, 5));
  await page.waitForFunction(() => { const a = DigitalTwin.debug().avatars[0]; return a && a.visible; }, null, { timeout: 5000 }).catch(() => {});
  const glbNames = await page.evaluate(async () => {
    const buf = await DigitalTwin.buildGlb();
    const dv = new DataView(buf);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, dv.getUint32(12, true))));
    return json.meshes.map(m => m.name);
  });
  ok('the visitor, their laser and the pointer are not in the .glb', !glbNames.some(n => /visitor|laser/.test(n)) && glbNames.includes('torso'), glbNames.filter(n => /visitor|laser/.test(n)).join(', ') || 'none');

  // The visitor leaves.
  roomSend({ topic: `realtime:twin:${st.id}`, event: 'presence_diff', ref: null, payload: { joins: {}, leaves: { [PEER]: { metas: [{ phx_ref: 'p1' }] } } } });
  await page.waitForFunction(() => DigitalTwin.debug().avatars.length === 0, null, { timeout: 5000 }).catch(() => {});
  rd = await dbg();
  ok('a visitor who leaves is gone from the scene and the line', rd.avatars.length === 0 && rd.presence.peers.length === 0
    && /Only you here/.test(await page.evaluate(() => document.getElementById('twin-peers').textContent)), JSON.stringify(rd.presence.peers));

  // Off: no socket for a rebuild; on again: a fresh room.
  const socketsBefore = room.sockets.length;
  await page.evaluate(() => TwinPresence.setEnabled(false));
  await page.evaluate(() => DigitalTwin.rebuild());
  await settled();
  const roomOff = await dbg();
  ok('switched off, a rebuild opens no socket and the line is gone',
    room.sockets.length === socketsBefore && roomOff.presence.status === 'off' && await page.evaluate(() => document.getElementById('twin-peers').hidden),
    `${room.sockets.length - socketsBefore} new socket(s), status ${roomOff.presence.status}`);
  await page.evaluate(() => TwinPresence.setEnabled(true));
  await page.waitForFunction(() => DigitalTwin.debug().presence.status === 'joined', null, { timeout: 5000 }).catch(() => {});
  ok('switched on, it joins again', (await dbg()).presence.status === 'joined' && room.sockets.length === socketsBefore + 1, `${room.sockets.length - socketsBefore} new socket(s)`);

  // ── 5e. Site features, camera views and a photo lined up (twin-site.js) ───
  // The features are editors-only and come through SiteFeatures' cache; here a
  // signed-in session and two features are stood in for that, and the twin is
  // rebuilt to draw them: an orifice run and a camera view 30 m long.
  console.log('\nSite features, camera views and a photo lined up\n');
  const siteRes = await page.evaluate(async () => {
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const was = { can: window.dbCanWrite, rows: SiteFeatures.rowsFor, row: FieldPhotos.row, sign: FieldPhotos.sign };
    const st = state.data.stations.find(x => x.id === DigitalTwin.debug().stationId);
    const lat = +st.lat, lon = +st.lon, dLat = m => m / 110574, dLon = m => m / (111320 * Math.cos(lat * Math.PI / 180));
    window.dbCanWrite = () => true;
    SiteFeatures.rowsFor = () => Promise.resolve({ error: '', rows: [
      { id: 'f1', station_id: st.id, kind: 'orifice_run', name: '', note: '', pts: [[lat, lon], [lat + dLat(12), lon + dLon(6)]] },
      { id: 'f2', station_id: st.id, kind: 'camera_view', name: 'Option 1', note: '8 m tilt pole, 90° lens',
        pts: [[lat - dLat(20), lon], [lat + dLat(10), lon]] },
    ] });
    FieldPhotos.row = id => (id === 'p1' ? { id: 'p1', station_id: st.id, lat: lat - dLat(15), lon: lon + dLon(3), heading_deg: 0, pitch_deg: -5, fov_deg: 65, width: 4032, height: 3024, storage_path: '' } : null);
    FieldPhotos.sign = () => Promise.resolve([null]);
    DigitalTwin.rebuild();
    for (let i = 0; i < 300 && !(DigitalTwin.debug().built && TwinSite._state().status === 'ok'); i++) await new Promise(r => setTimeout(r, 50));
    await frame();
    const s0 = TwinSite._state();
    const line = document.getElementById('twin-site').textContent;
    const parse = [TwinSite._parseCam('8 m tilt pole, 90° lens'), TwinSite._parseCam('pole 4.5 m'), TwinSite._parseCam('')];
    const box = TwinSite._fitBox(1600, 900, 4 / 3);
    const cam = DigitalTwin.debug().camera;
    TwinSite.viewCamera(0);
    await frame();
    const through = { view: TwinSite._state().view, cam: DigitalTwin.debug().camera, frame: !!document.querySelector('.twin-cam-frame') };
    const cv = document.getElementById('twin-canvas');
    cv.focus();
    cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await frame();
    const back = { view: TwinSite._state().view, cam: DigitalTwin.debug().camera, frame: !!document.querySelector('.twin-cam-frame') };
    DigitalTwin.matchPhoto('p1');
    await frame();
    const photo = { view: TwinSite._state().view, img: !!document.querySelector('.twin-match-img'), panel: !!document.querySelector('.twin-match-panel'), cam: DigitalTwin.debug().camera };
    cv.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await frame();
    const msg = (document.querySelector('.twin-match-msg') || {}).textContent || '';
    TwinSite.leaveView();
    await frame();
    const after = { view: TwinSite._state().view, img: !!document.querySelector('.twin-match-img') };
    window.dbCanWrite = was.can; SiteFeatures.rowsFor = was.rows; FieldPhotos.row = was.row; FieldPhotos.sign = was.sign;
    DigitalTwin.rebuild();
    return { s0, line, parse, box, cam, through, back, photo, msg, after, h0: DigitalTwin.debug().h0 };
  });
  ok('the features are drawn, and the camera view is a camera: 8 m pole, 90° lens, looking north, down at the ground',
    siteRes.s0.status === 'ok' && siteRes.s0.feats === 2 && siteRes.s0.cams.length === 1 && siteRes.s0.cams[0].h === 8 && siteRes.s0.cams[0].fov === 90
      && (siteRes.s0.cams[0].brg < 1 || siteRes.s0.cams[0].brg > 359) && siteRes.s0.cams[0].tilt > 0, JSON.stringify(siteRes.s0));
  ok('the line under the stage lists them, with a way to look through the camera',
    /Site features \(2\)/.test(siteRes.line) && /Orifice run/.test(siteRes.line) && /Option 1/.test(siteRes.line) && /Look through/.test(siteRes.line), siteRes.line);
  ok('a note\'s pole and lens are read, and a 6 m pole and a 70° lens are assumed where it says nothing',
    siteRes.parse[0].h === 8 && siteRes.parse[0].fov === 90 && siteRes.parse[1].h === 4.5 && siteRes.parse[1].fov === 70
      && siteRes.parse[2].h === 6 && !siteRes.parse[2].said.h, JSON.stringify(siteRes.parse));
  ok('a 4:3 photo on a 16:9 stage is fitted to its height, centred', JSON.stringify(siteRes.box) === JSON.stringify([200, 0, 1200, 900]), JSON.stringify(siteRes.box));
  ok('looking through the camera puts the eye on the pole, 8 m over the ground, with the picture\'s edge drawn',
    siteRes.through.view === 'camera' && siteRes.through.frame && near(siteRes.through.cam.z, 20, 1.5)
      && siteRes.through.cam.y - (atBilinear(siteRes.through.cam.x, siteRes.through.cam.z) - siteRes.h0) > 7, JSON.stringify(siteRes.through));
  ok('Escape gives the orbit back where it was', siteRes.back.view === null && !siteRes.back.frame && near(siteRes.back.cam.x, siteRes.cam.x, 0.01)
    && near(siteRes.back.cam.z, siteRes.cam.z, 0.01), JSON.stringify(siteRes.back));
  ok('a photo is laid over the view from where it was taken, 1.5 m up, and the arrow keys nudge it',
    siteRes.photo.view === 'photo' && siteRes.photo.img && siteRes.photo.panel && near(siteRes.photo.cam.z, 15, 1)
      && /turned \+0\.5°/.test(siteRes.msg), JSON.stringify({ photo: siteRes.photo, msg: siteRes.msg }));
  ok('Done takes the photo away', siteRes.after.view === null && !siteRes.after.img, JSON.stringify(siteRes.after));
  await page.waitForFunction(() => DigitalTwin.debug().built, null, { timeout: BUILD_TIMEOUT });
  await settled();

  // ── 6. The teardown, and the return ───────────────────────────────────────
  console.log('\nThe teardown\n');
  const before = (await dbg()).frames;
  await page.evaluate(() => switchTab('stations'));
  await sleep(400);
  const gone = await page.evaluate(() => ({ ...DigitalTwin.debug(), heightAt: 0, yAt: 0, vertexY: 0, canvas: !!document.getElementById('twin-canvas') }));
  const f1 = gone.frames;
  await sleep(400);
  const f2 = (await dbg()).frames;
  ok('leaving the tab takes the renderer and the scene with it', !gone.live && !gone.built && !gone.canvas && gone.contextLost === null);
  const lastConn = room.sockets[room.sockets.length - 1];
  ok('and the room is left: a phx_leave went out and the socket closed',
    !!lastConn && lastConn.frames.some(f => f.event === 'phx_leave') && !lastConn.open && gone.presence && gone.presence.status === 'off',
    JSON.stringify({ frames: lastConn && lastConn.frames.map(f => f.event).slice(-3), open: lastConn && lastConn.open, status: gone.presence && gone.presence.status }));
  ok('and the frame loop has stopped', f1 === f2 && f1 >= before, `${before} → ${f1} → ${f2}`);

  // The station card offers the twin, and opens the tab on that station.
  await page.waitForFunction(() => !!state.map && state.mapMarkers.length > 0, null, { timeout: LOAD_TIMEOUT });
  const pill = await page.evaluate(id => {
    showStationCard(id);
    const b = document.querySelector('#stn-card .mn-twin');
    if (!b) return { present: false };
    b.click();
    return { present: true, tab: state.activeTab, station: DigitalTwin.debug().stationId, text: b.textContent.trim(), up: MapTwin.active() };
  }, st.id);
  ok('the station card carries a Digital twin pill that opens the station\'s twin on the map',
    pill.present && pill.tab === 'stations' && pill.station === st.id && /^🧊/.test(pill.text), JSON.stringify(pill));
  await page.waitForFunction(() => DigitalTwin.debug().built, null, { timeout: BUILD_TIMEOUT });
  await settled();
  // …and drawing again: the frame count has to move past where the teardown
  // left it, or a loop that never restarted passes on the first build's frames.
  await page.waitForFunction(f => DigitalTwin.debug().frames > f, f2, { timeout: 10_000 }).catch(() => {});
  d = await dbg();
  ok('and the twin is rebuilt on return, and drawing', d.built && d.live && d.source === 'qld' && d.frames > f2, `frames ${f2} → ${d.frames}`);

  // ── 7. The radio paths, and the twin inside the Stations map ──────────────
  console.log('\nThe radio paths, in the map and on the tab\n');
  await page.evaluate(() => switchTab('stations'));
  await page.waitForFunction(() => !!state.map && state.mapMarkers.length > 0 && state.mapLines.length > 0,
    null, { timeout: LOAD_TIMEOUT });
  // A station the map has drawn a link for, and every line touching it as the
  // twin will read them: the far end and the colour the 2-D map gave each.
  const linked = await page.evaluate(() => {
    const ends = l => [l.mnLinkStationId, l.mnLinkRepeaterId, l.mnLinkRepeaterId2].filter(v => v != null);
    const core = state.mapLines.find(l => l.mnLinkRole === 'core' && l.mnLinkStationId);
    const s = state.data.stations.find(x => x.id === core.mnLinkStationId);
    const touching = state.mapLines.filter(l => (l.mnLinkRole === 'core' || l.mnLinkRole === 'backbone') && ends(l).includes(s.id));
    const colours = {};
    for (const l of touching) colours[ends(l).find(v => v !== s.id)] = l.options.color;
    return { id: s.id, name: s.name, lat: s.lat, lon: s.lon, far: Object.keys(colours), colours };
  });
  await page.evaluate(() => DigitalTwin.clearCaches());

  // The offer starts off, and off it fetches nothing ahead either: zoom 17
  // with the station on the card and nothing stored is still just the map.
  const demBeforeOff = seen.dem.length;
  await page.evaluate(([id, lat, lon]) => { showStationCard(id); state.map.setView([lat, lon], 17, { animate: false }); },
    [linked.id, linked.lat, linked.lon]);
  await sleep(1500);
  const cold = await page.evaluate(() => { const o = document.getElementById('map-twin-offer');
    return { auto: state.mapTwinAuto, offer: !!o && !o.hidden, active: MapTwin.active(), stored: localStorage.getItem('mn-map-twin-offer') }; });
  ok('the offer starts off: zoom 17 on a station shows no card and fetches nothing ahead',
    cold.auto === false && !cold.offer && !cold.active && cold.stored === null && seen.dem.length === demBeforeOff,
    `${JSON.stringify(cold)} requests +${seen.dem.length - demBeforeOff}`);
  await page.evaluate(() => { state.map.setView(state.map.getCenter(), 10, { animate: false }); MapTwin.setEnabled(true); });

  // Zoom 15 with the station on the card: fetched ahead, nothing handed over.
  const demBeforePrefetch = seen.dem.length;
  await page.evaluate(([id, lat, lon]) => { showStationCard(id); state.map.setView([lat, lon], 15, { animate: false }); },
    [linked.id, linked.lat, linked.lon]);
  await sleep(1500);
  const pre = await page.evaluate(() => ({ active: MapTwin.active(), built: DigitalTwin.debug().built, zoom: state.map.getZoom() }));
  ok('at zoom 15 the station\'s patch is fetched ahead, and the map is still the map',
    seen.dem.length > demBeforePrefetch && !pre.active && !pre.built && pre.zoom === 15,
    `requests +${seen.dem.length - demBeforePrefetch}, active:${pre.active} built:${pre.built} zoom:${pre.zoom}`);

  // Zoom 17: the offer, and nothing handed over until it is pressed.
  await page.evaluate(([lat, lon]) => state.map.setView([lat, lon], 17, { animate: false }), [linked.lat, linked.lon]);
  await page.waitForFunction(() => { const el = document.getElementById('map-twin-offer'); return !!el && !el.hidden; }, null, { timeout: LOAD_TIMEOUT });
  ok('at zoom 17 with the station on the card, the map offers its twin — and is still the map',
    await page.evaluate(() => !MapTwin.active() && !DigitalTwin.debug().built));
  await page.click('#map-twin-offer .map-twin-offer-open');
  await page.waitForFunction(() => MapTwin.active() && DigitalTwin.debug().built, null, { timeout: BUILD_TIMEOUT });
  await settled();
  const inMap = await page.evaluate(() => {
    const d = DigitalTwin.debug();
    const host = document.getElementById('map-twin');
    const cv = document.getElementById('twin-canvas');
    return { active: MapTwin.active(), station: MapTwin.station(), embedded: d.embedded, built: d.built, live: d.live,
             hostOn: !!(host && host.classList.contains('is-on')), inMap: !!(cv && cv.closest('#leaflet-map')),
             paths: d.paths, size: d.size, zoom: state.map.getZoom(),
             dragging: state.map.dragging.enabled(), wheel: state.map.scrollWheelZoom.enabled(),
             back: !!document.querySelector('#map-twin .map-twin-back'), status: d.status,
             cardAbove: (() => { const c = document.getElementById('stn-card'); return c ? getComputedStyle(c).zIndex : null; })(),
             // Beside the side panel the station is in the panel, not over the twin (#299).
             cardDocked: !!document.querySelector('#stn-card.is-docked') };
  });
  ok('pressed, the map hands over to its twin',
    inMap.active && inMap.station === linked.id && inMap.embedded && inMap.built && inMap.live && inMap.hostOn && inMap.inMap && inMap.back,
    JSON.stringify({ ...inMap, paths: undefined }));
  ok('and Leaflet\'s own drag and wheel are held off under it', !inMap.dragging && !inMap.wheel);
  ok('the station card stays above the twin — or is in the side panel beside it', inMap.cardAbove === '760' || inMap.cardDocked, String(inMap.cardAbove));
  const half = inMap.size / 2;
  const P = inMap.paths || { list: [], count: 0 };
  ok('the radio paths are the map\'s own lines: one ray per far end, in the colour the map gave it',
    P.source === 'map' && P.count === linked.far.length && linked.far.length > 0
      && P.list.every(p => linked.colours[p.farId] && p.colour.toLowerCase() === linked.colours[p.farId].toLowerCase()),
    `${P.source} ${P.count} vs ${linked.far.length}: ${JSON.stringify(P.list.map(p => [p.farId, p.colour]))} vs ${JSON.stringify(linked.colours)}`);
  ok('each ray leaves the antenna and ends at the patch\'s edge, or at the far station inside it',
    P.list.every(p => (Math.abs(p.end.x) <= half + 1e-6 && Math.abs(p.end.z) <= half + 1e-6)
      && (near(Math.max(Math.abs(p.end.x), Math.abs(p.end.z)), half, 1e-6) || p.km * 1000 < half + 1)
      && p.agl0 > 0),
    JSON.stringify(P.list.map(p => p.end)));

  // Every far station is named under the stage, and its name is the way
  // there: pressing it moves the map to the far station and the hand-over
  // follows, at this zoom, without rebuilding the tab.
  const line = await page.evaluate(() => {
    const el = document.getElementById('twin-paths');
    return { hidden: el.hidden, text: el.textContent, buttons: [...el.querySelectorAll('button.twin-path')].map(b => b.textContent.trim()) };
  });
  const farNames = await page.evaluate(ids => ids.map(id => state.data.stations.find(s => s.id === id).name), linked.far);
  ok('the paths are listed under the stage by the far station\'s name, distance and bearing',
    !line.hidden && farNames.every(n => line.buttons.includes(n)) && /km at \d+°/.test(line.text) && /^Radio path/.test(line.text.trim()),
    line.text.replace(/\s+/g, ' ').slice(0, 200));
  const followed = await page.evaluate(() => {
    const b = document.querySelector('#twin-paths button.twin-path');
    b.click();
    return true;
  });
  const farId = linked.far[0];
  await page.waitForFunction(id => MapTwin.active() && MapTwin.station() === id && DigitalTwin.debug().built, farId, { timeout: BUILD_TIMEOUT });
  await settled();
  const arrived = await page.evaluate(() => ({ station: MapTwin.station(), zoom: state.map.getZoom(), card: state.stnCard.id, tab: state.activeTab }));
  ok('pressing a far station\'s name goes to it: the map moves at this zoom and hands over to its twin',
    followed && arrived.station === farId && arrived.zoom === 17 && arrived.card === farId && arrived.tab === 'stations', JSON.stringify(arrived));
  // Back to the station under test for what follows — the twin is up, so
  // the map moving under it is the twin following (as a path's name does).
  await page.evaluate(([id, lat, lon]) => { showStationCard(id); state.map.setView([lat, lon], 17, { animate: false }); }, [linked.id, linked.lat, linked.lon]);
  await page.waitForFunction(id => MapTwin.active() && MapTwin.station() === id && DigitalTwin.debug().built, linked.id, { timeout: BUILD_TIMEOUT });
  await settled();

  // A phone: the overlay's head is one row that never shrinks, the stage keeps
  // a picture's worth of height, and nothing spills past the map or sideways.
  await page.setViewportSize({ width: 375, height: 800 });
  await sleep(500);
  const phone = await page.evaluate(() => {
    const r = sel => { const el = document.querySelector(sel); return el ? el.getBoundingClientRect() : null; };
    const head = r('#map-twin .map-twin-head'), stage = r('#twin-stage'), attrib = r('#map-twin .map-twin-attrib'),
          host = r('#map-twin'), map = r('#leaflet-map'), bar = r('#map-twin .map-twin-bar');
    return { active: MapTwin.active(), head, stage, attrib, host, map, bar,
             scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
             labelsHidden: [...document.querySelectorAll('#map-twin .map-twin-label')].every(el => getComputedStyle(el).display === 'none') };
  });
  ok('on a phone the twin is still up, the head is one row above a stage of at least 160 px, and the credit line is inside the map',
    phone.active && phone.bar.height < 60 && phone.head.bottom <= phone.stage.top + 1 && phone.stage.height >= 160
      && phone.attrib.bottom <= phone.map.bottom + 1 && phone.host.width <= phone.map.width + 1 && phone.labelsHidden,
    JSON.stringify({ bar: phone.bar && phone.bar.height, head: phone.head && phone.head.bottom, stageTop: phone.stage && phone.stage.top,
                     stageH: phone.stage && phone.stage.height, attribBottom: phone.attrib && phone.attrib.bottom, mapBottom: phone.map && phone.map.bottom, labels: phone.labelsHidden }));
  ok('and the page does not scroll sideways', phone.scroll <= phone.client + 1, `${phone.scroll} in ${phone.client}`);

  // With notes — three long ones, as a fallback afternoon produces — the head
  // still holds one folded line, the stage keeps most of the map, the fold
  // opens over the stage without moving it, and the map's zoom corner has
  // stood down while ↺ still answers.
  const noted = await page.evaluate(() => {
    // The nav is a drawer at this width, and a drawer left open lays its
    // backdrop over the map: shut, as a phone has it.
    if (typeof setNavCollapsed === 'function') setNavCollapsed(true);
    DigitalTwin._setNotes([
      'This station\'s telemetry is not in its record — no AL or TM in the name, no ALERT addresses, no satcom — so its enclosure is drawn as a TM station\'s: a CR300 logger and a Beam SBD modem.',
      'Queensland\'s aerial imagery could not be fetched, so Esri World Imagery is draped instead. Press Rebuild to ask for it again.',
      '2 of the horizon\'s 3 sheets could not be fetched; the far ground is drawn where it was read.',
    ]);
    const r = el => { const b = el && el.getBoundingClientRect(); return b ? { top: b.top, bottom: b.bottom, height: b.height, width: b.width, left: b.left } : null; };
    const fold = document.getElementById('twin-notes-fold'), sum = fold && fold.querySelector('summary'), list = document.getElementById('twin-notes');
    const stage = document.getElementById('twin-stage'), map = document.getElementById('leaflet-map');
    const zoom = document.querySelector('#leaflet-map .leaflet-top.leaflet-left');
    const reset = document.querySelector('#leaflet-map .mn-map-reset');
    const before = r(stage);
    // The page may be scrolled past the map's top on a phone: a point off the
    // screen hits nothing, so ↺ is brought into view for its probe.
    let hitWhat = null;
    const hitReset = (() => { if (!reset) return null; reset.scrollIntoView({ block: 'center' }); const b = reset.getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); hitWhat = e ? `${e.tagName}#${e.id}.${String(e.className).slice(0, 60)} at ${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}×${Math.round(b.height)} display:${getComputedStyle(reset).display} vis:${getComputedStyle(reset).visibility}` : `nothing at ${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}×${Math.round(b.height)}`; return !!e && (e === reset || reset.contains(e)); })();
    fold.open = true;
    const after = r(stage), listBox = r(list);
    fold.open = false;
    return { hidden: fold.hidden, open: fold.open, count: (document.getElementById('twin-notes-count') || {}).textContent,
             sum: r(sum), stage: before, stageAfter: after, list: listBox, map: r(map),
             zoomShown: !!zoom && getComputedStyle(zoom).display !== 'none', hitReset, hitWhat,
             attrib: r(document.getElementById('twin-attrib')) };
  });
  ok('three long notes fold to one line that says how many, the stage keeps at least half the map, and the credit line stays inside it',
    !noted.hidden && !noted.open && /^3 notes$/.test(noted.count) && noted.sum.height <= 32 && noted.stage.height >= noted.map.height / 2
      && noted.attrib.bottom <= noted.map.bottom + 1,
    JSON.stringify({ count: noted.count, sum: noted.sum && noted.sum.height, stage: noted.stage && noted.stage.height, map: noted.map && noted.map.height }));
  ok('opening the fold lays the list over the stage — the stage does not move, the list fits inside the map',
    noted.stageAfter.top === noted.stage.top && noted.stageAfter.height === noted.stage.height
      && noted.list.top >= noted.sum.bottom - 1 && noted.list.bottom <= noted.map.bottom + 1 && noted.list.height > 40,
    JSON.stringify({ stage: noted.stage, after: noted.stageAfter, list: noted.list }));
  ok('the map\'s zoom corner has stood down while the twin is up, and ↺ still answers a tap',
    !noted.zoomShown && noted.hitReset === true, JSON.stringify({ zoom: noted.zoomShown, hitReset: noted.hitReset, hitWhat: noted.hitWhat }));
  await page.evaluate(() => DigitalTwin._setNotes([]));
  await page.setViewportSize({ width: 1440, height: 900 });
  await sleep(500);
  await page.waitForFunction(id => MapTwin.active() && MapTwin.station() === id, linked.id, { timeout: BUILD_TIMEOUT });

  // ── The 3-D map's controls, in the twin ──────────────────────────────────
  // The twin is opened from the map and moves the way the map's 3-D view
  // does (MapLibre's buttons and keys): a drag moves the ground, a right-drag
  // or a Ctrl-drag turns and tilts, the arrows move it, Shift with them turns
  // and tilts, a double-click zooms in — and the side panel's 🧭 and tilt
  // buttons drive this camera while it is up. It used to be the other way
  // round (a drag orbited, a right-drag panned), which somebody arriving from
  // the map had no way to guess. Driven with a real pointer and real keys, and
  // read back off the rig.
  const rigNow = () => page.evaluate(() => DigitalTwin._rig());
  const paint = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const shifted = (a, b) => Math.hypot(a.target.x - b.target.x, a.target.z - b.target.z);
  const same = (a, b) => Math.abs(a - b) < 1e-9;
  await page.evaluate(() => DigitalTwin.resetView());
  await paint();
  const cvb = await page.locator('#twin-canvas').boundingBox();
  const cvMid = { x: cvb.x + cvb.width / 2, y: cvb.y + cvb.height / 2 };
  const drag = async (dx, dy, button = 'left') => {
    await page.mouse.move(cvMid.x, cvMid.y);
    await page.mouse.down({ button });
    await page.mouse.move(cvMid.x + dx, cvMid.y + dy, { steps: 6 });
    await page.mouse.up({ button });
    await paint();
  };
  const c0 = await rigNow();
  await drag(90, 40);
  const c1 = await rigNow();
  ok('in the twin a drag moves the ground, as on the 3-D map — and keeps the turn and the tilt',
    shifted(c0, c1) > 0.5 && same(c0.theta, c1.theta) && same(c0.phi, c1.phi), JSON.stringify({ c0, c1 }));
  await drag(90, -40, 'right');
  const c2 = await rigNow();
  ok('…a right-drag turns and tilts it — up, towards the horizon — about the same ground',
    !same(c1.theta, c2.theta) && c2.phi > c1.phi && shifted(c1, c2) < 1e-9, JSON.stringify({ c1, c2 }));
  await page.keyboard.down('Control');
  await drag(-60, 30);
  await page.keyboard.up('Control');
  const c3 = await rigNow();
  ok('…and so does a Ctrl-drag, for a mouse with one button', !same(c2.theta, c3.theta) && c3.phi < c2.phi && shifted(c2, c3) < 1e-9,
    JSON.stringify({ c2, c3 }));
  await page.focus('#twin-canvas');
  await page.keyboard.press('ArrowUp');
  const k1 = await rigNow();
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Shift+ArrowLeft');
  const k2 = await rigNow();
  ok('the arrows move it as the map\'s do, and with Shift they tilt (↑ towards the horizon) and turn',
    shifted(c3, k1) > 0.1 && same(c3.theta, k1.theta) && same(c3.phi, k1.phi)
      && k2.phi > k1.phi && k2.theta > k1.theta && shifted(k1, k2) < 1e-9, JSON.stringify({ c3, k1, k2 }));
  await page.mouse.dblclick(cvMid.x, cvMid.y);
  await paint();
  const z1 = await rigNow();
  ok('a double-click zooms in, as on the map', z1.radius < k2.radius * 0.6 && z1.mode === 'orbit', JSON.stringify({ before: k2.radius, after: z1.radius }));
  // The side panel's camera pair: shown over a flat map while the twin is up,
  // reading this camera, and driving it.
  const strip = () => page.evaluate(() => {
    const n = document.querySelector('.mn-map-north'), t = document.querySelector('.mn-map-tilt');
    return { flat3d: !state.map3d, north: n && { hidden: n.hidden, label: n.getAttribute('aria-label') },
             tilt: t && { hidden: t.hidden, label: t.getAttribute('aria-label') }, cam: DigitalTwin.camera(),
             orient: (document.getElementById('twin-orient-btn') || {}).textContent || '' };
  });
  const s0 = await strip();
  ok('the side panel\'s 🧭 and tilt buttons are up while the twin is, the 3-D map shut, and read this camera',
    s0.flat3d && s0.north && !s0.north.hidden && s0.tilt && !s0.tilt.hidden && !!s0.cam
      && (s0.cam.bearing ? s0.north.label.includes(`turned ${s0.cam.bearing}°`) : /Facing north/.test(s0.north.label))
      && s0.tilt.label.includes(`tilted ${s0.cam.pitch}°`), JSON.stringify(s0));
  ok('…and the twin\'s own Orientation button no longer wears the 🧭 that means face north', !/🧭/.test(s0.orient), s0.orient);
  await page.evaluate(() => document.querySelector('.mn-map-north').click());
  await paint();
  const s1 = await strip();
  await page.evaluate(() => document.querySelector('.mn-map-tilt').click());
  await paint();
  const s2 = await strip(), t2 = await rigNow();
  await page.evaluate(() => document.querySelector('.mn-map-tilt').click());
  await paint();
  const s3 = await strip(), t3 = await rigNow();
  ok('🧭 turns the twin to face north', s1.cam.bearing === 0 && /Facing north already/.test(s1.north.label), JSON.stringify(s1));
  ok('…the tilt button looks straight down, and pressed again tilts back to the opening view',
    s2.cam.pitch === 0 && t2.phi < 0.07 && /Tilt back to 60°/.test(s2.tilt.label)
      && Math.abs(t3.phi - 1.05) < 1e-9 && s3.tilt.label.includes('tilted 60°'), JSON.stringify({ s2: s2.tilt, t2: t2.phi, t3: t3.phi }));
  // The stage's own compass is the same reset north, pressed where it is
  // drawn: a real click on the rose, not under anything of the map's.
  await drag(120, 0, 'right');
  const r0 = await rigNow(), b0 = (await strip()).cam.bearing;
  await page.locator('#twin-compass').click();
  await paint();
  const r1 = await rigNow(), b1 = (await strip()).cam.bearing;
  const rose = await page.evaluate(() => { const c = document.getElementById('twin-compass');
    return { tag: c.tagName, label: c.getAttribute('aria-label'), turn: c.style.getPropertyValue('--twin-heading') }; });
  ok('the compass on the stage is a reset-north button: pressed, the twin faces north and keeps its tilt',
    b0 !== 0 && b1 === 0 && same(r0.phi, r1.phi) && rose.tag === 'BUTTON' && /north/i.test(rose.label) && /^-?0\.0deg$/.test(rose.turn),
    JSON.stringify({ b0, b1, phi0: r0.phi, phi1: r1.phi, rose }));
  const hudWords = await page.evaluate(() => ({ hud: document.getElementById('twin-hud').textContent,
                                                words: viewMoveWords(matchMedia('(pointer: coarse)').matches) }));
  ok('the twin\'s hint says how it is moved in the 3-D map\'s own words', hudWords.hud.startsWith(hudWords.words), JSON.stringify(hudWords));
  await page.evaluate(() => DigitalTwin.resetView());
  await paint();

  // Out again by the wheel: past the widest orbit, the map takes over one
  // level out.
  const wheeled = await page.evaluate(async () => {
    const cv = document.getElementById('twin-canvas');
    let n = 0;
    while (MapTwin.active() && n < 80) {
      cv.dispatchEvent(new WheelEvent('wheel', { deltaY: 400, bubbles: true, cancelable: true }));
      await new Promise(r => requestAnimationFrame(r));
      n++;
    }
    return { n, active: MapTwin.active(), zoom: state.map.getZoom(), live: DigitalTwin.debug().live,
             hostOn: document.getElementById('map-twin').classList.contains('is-on'),
             dragging: state.map.dragging.enabled() };
  });
  ok('wheeling out past the edge hands back to the map, one zoom level out, and the renderer goes',
    !wheeled.active && wheeled.zoom === 16 && !wheeled.live && !wheeled.hostOn && wheeled.dragging, JSON.stringify(wheeled));

  // The switch in Map display. Zoom 17 rather than deeper: the topo base the
  // harness's map opens on stops at 17, and Leaflet clamps the map to its
  // layers. (A zoom animation the map may have in flight is waited out
  // first, as map3d does — a view set during one is overruled when it ends.)
  await page.waitForFunction(() => !state.map._animatingZoom, null, { timeout: 10_000 });
  await page.evaluate(([lat, lon]) => { MapTwin.setEnabled(false); state.map.setView([lat, lon], 17, { animate: false }); }, [linked.lat, linked.lon]);
  await sleep(600);
  const off = await page.evaluate(() => ({ active: MapTwin.active(), zoom: state.map.getZoom(), auto: state.mapTwinAuto }));
  ok('switched off, zoom 17 is a map', !off.active && off.zoom === 17 && off.auto === false, JSON.stringify(off));
  await page.evaluate(() => MapTwin.setEnabled(true));
  await page.waitForFunction(() => { const el = document.getElementById('map-twin-offer'); return !!el && !el.hidden; }, null, { timeout: LOAD_TIMEOUT });
  ok('switched on again, the same view offers it', await page.evaluate(() => !MapTwin.active()));
  await page.click('#map-twin-offer .map-twin-offer-open');
  await page.waitForFunction(() => MapTwin.active() && DigitalTwin.debug().built, null, { timeout: BUILD_TIMEOUT });
  await settled();
  // ← Map: the map back as it was, the offer with it.
  await page.evaluate(() => MapTwin.leave());
  await page.waitForFunction(() => !state.map._animatingZoom, null, { timeout: 10_000 });
  await sleep(300);
  const left = await page.evaluate(() => ({ active: MapTwin.active(), zoom: state.map.getZoom(),
                                            offer: !document.getElementById('map-twin-offer').hidden }));
  ok('← Map leaves, at the zoom the map was at, with the offer back on it', !left.active && left.zoom === 17 && left.offer, JSON.stringify(left));

  // Zooming the map out with the twin up — the map's own move — takes the
  // twin down without touching the zoom asked for.
  await page.click('#map-twin-offer .map-twin-offer-open');
  await page.waitForFunction(() => MapTwin.active(), null, { timeout: BUILD_TIMEOUT });
  await page.evaluate(() => state.map.setZoom(12, { animate: false }));
  await page.waitForFunction(() => !MapTwin.active() && !state.map._animatingZoom, null, { timeout: 10_000 });
  ok('zooming the map out takes the twin down at the zoom asked for', (await page.evaluate(() => state.map.getZoom())) === 12);

  // From the overlay to the 🧊 pane: ⚙ Settings opens the side panel on the
  // twin's pane (what the Digital Twin tab's column was), beside the same
  // twin, still embedded, with the paths as the map colours them.
  await page.evaluate(([lat, lon]) => state.map.setView([lat, lon], 17, { animate: false }), [linked.lat, linked.lon]);
  await page.waitForFunction(() => { const el = document.getElementById('map-twin-offer'); return !!el && !el.hidden; }, null, { timeout: LOAD_TIMEOUT });
  await page.click('#map-twin-offer .map-twin-offer-open');
  await page.waitForFunction(() => MapTwin.active() && DigitalTwin.debug().built, null, { timeout: BUILD_TIMEOUT });
  await settled();
  await page.click('#map-twin .map-twin-wide');
  await sleep(300);
  const inPane = await page.evaluate(async () => {
    const d = DigitalTwin.debug();
    const buf = await DigitalTwin.buildGlb();
    const dv = new DataView(buf);
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
    const pane = document.getElementById('dock-pane-twin');
    return { station: d.stationId, embedded: d.embedded, paths: d.paths, up: MapTwin.active(), showing: dockShowing(),
             paneShown: !!pane && !pane.hidden, lead: (document.getElementById('twin-pane-lead') || {}).textContent || '',
             exportOn: !document.getElementById('twin-export').disabled, tab: state.activeTab,
             pathMeshes: json.meshes.filter(m => /^path to /.test(m.name)).length };
  });
  ok('⚙ Settings opens the side panel on the 🧊 pane, beside the same twin, which stays up',
    inPane.showing === 'twin' && inPane.paneShown && inPane.up && inPane.embedded && inPane.station === linked.id
      && inPane.tab === 'stations' && inPane.exportOn && inPane.lead.includes(linked.name),
    JSON.stringify({ ...inPane, paths: undefined }));
  ok('and the .glb carries one mesh per path', inPane.paths && inPane.pathMeshes === inPane.paths.count, `${inPane.pathMeshes} vs ${inPane.paths && inPane.paths.count}`);
  // An old way in to the tab lands here too.
  await page.evaluate(() => { shutDock(); switchTab('twin'); });
  await sleep(300);
  const legacy = await page.evaluate(() => ({ tab: state.activeTab, showing: dockShowing() }));
  ok('switchTab(\'twin\') — the tab that was — lands on Stations with the 🧊 pane open',
    legacy.tab === 'stations' && legacy.showing === 'twin', JSON.stringify(legacy));

  ok('no uncaught page errors', errors.length === 0, errors.join(' | '));
} catch (err) {
  failures++;
  console.log(`  FAIL the check itself threw: ${err.stack || err}`);
} finally {
  await browser.close();
  server.close();
}

console.log(`\n${passes} passed, ${failures} failed\n`);
process.exit(failures ? 1 : 0);
