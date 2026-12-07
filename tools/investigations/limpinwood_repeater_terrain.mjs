#!/usr/bin/env node
// Flood-Net — investigation 05: the ground round Limpinwood, for the 3-D model
// and the line-of-sight figures.
//
//   node tools/investigations/limpinwood_repeater_terrain.mjs
//
// Reads the same open terrain tiles the app's terrain.js reads (AWS Terrain
// Tiles, terrarium PNG, ~30 m SRTM, zoom 12), decodes them here, and writes to
// data/investigations/2026-12-limpinwood-repeater/:
//
//   terrain_grid.json   heights on a 0.0025° grid (about 250 m) over the Tweed
//                       caldera and the hills to Tallai, for the 3-D model
//   link_geometry.json  for each radio link drawn: the ground along it every
//                       ~30 m, the straight line between the antennas, the first
//                       Fresnel zone, how far into it the ground reaches, and the
//                       ground both ends can see (where a reflected copy could
//                       come from) with how much longer that way is.
//
// This is geometry only: a sketch of where the ground sits against each path.
// The fade margins quoted in the report are the app's own model (Longley-Rice,
// link_model.json), not these. Antennas 4 m above ground as the app models them,
// and again at 15 m to show how much a taller mast would change.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'data', 'investigations', '2026-12-limpinwood-repeater');
const CACHE = process.env.TILE_CACHE || path.join(os.tmpdir(), 'floodnet-terrarium');   // a scratch copy, not kept
const Z = 12;
const BOX = { s: -28.60, n: -28.02, w: 153.08, e: 153.56 };
const STEP = 0.0025;
const MHZ = 151.5;
const LAMBDA = 299.792458 / MHZ;            // m
const R_EARTH = 6370e3;
const K = 4 / 3;
const AGL = 4;                              // the app's antenna height, repeaters included
const MAST = 15;                            // a taller mast, to show the difference

// ── stations (positions from the register, 7 Dec 2026) ──────────────────────
const ST = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-data',
  'area_stations.json'), 'utf8'));
const pos = Object.fromEntries(ST.map(s => [s.id, s]));

// The links drawn, with the app's modelled fade margin (link_model.json, 7 Dec
// 2026). rec: on the 2019 pass-range record (a feed, or a pass range covering
// the sender's addresses).
const LINKS = [
  ['tyalgum_br_tya', 'limpinwood_bald_mountain', 6.1, true],
  ['tyalgum_br_tya', 'murwillumbah_hartigans_hill', 6.2, false],
  ['limpinwood_bald_mountain', 'murwillumbah_hartigans_hill', -2.4, true],
  ['limpinwood_bald_mountain', 'mullumbimby_chincoga', -11.8, true],
  ['limpinwood_bald_mountain', 'tallai_al', -21.4, false],
  ['eungella_oxley_rive', 'limpinwood_bald_mountain', -12.6, true],
  ['eungella_oxley_rive', 'murwillumbah_hartigans_hill', 23.6, true],
  ['murwillumbah_hartigans_hill', 'tallai_al', 0.1, false],
  ['murwillumbah_hartigans_hill', 'tweed_heads_duranba', 31.8, true],
  ['tweed_heads_duranba', 'tallai_al', 13.4, false],
  ['mullumbimby_chincoga', 'tallai_al', -4.1, false],
  ['kunghur_the_junction', 'mullumbimby_chincoga', -5.6, true],
];
// The links whose reflections are worked out (the hops Tyalgum's copies take).
const REFLECT = new Set(['tyalgum_br_tya>limpinwood_bald_mountain', 'limpinwood_bald_mountain>murwillumbah_hartigans_hill']);

// ── tiles ─────────────────────────────────────────────────────────────────────
function png(buf) {
  let p = 8, w, h, ct, idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); ct = data[9]; if (data[8] !== 8 || data[12]) throw new Error('png: 8-bit, non-interlaced only'); }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : (() => { throw new Error('png: colour type ' + ct); })();
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0,
        c = y && x >= bpp ? out[(y - 1) * stride + x - bpp] : 0;
      let v = src[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + x] = v & 255;
    }
  }
  const e = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) e[i] = out[i * bpp] * 256 + out[i * bpp + 1] + out[i * bpp + 2] / 256 - 32768;
  return { w, h, e };
}
const tx = lon => (lon + 180) / 360 * 2 ** Z;
const ty = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** Z; };
const tiles = new Map();
async function tile(x, y) {
  const k = `${x}/${y}`;
  if (tiles.has(k)) return tiles.get(k);
  const f = path.join(CACHE, `${Z}-${x}-${y}.png`);
  let buf;
  if (fs.existsSync(f)) buf = fs.readFileSync(f);
  else {
    const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`, { headers: { 'User-Agent': 'floodnet-investigation' } });
    if (!r.ok) throw new Error(`tile ${k}: HTTP ${r.status}`);
    buf = Buffer.from(await r.arrayBuffer());
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(f, buf);
  }
  const t = png(buf);
  tiles.set(k, t);
  return t;
}
async function preload() {
  const pad = 0.15;
  for (let x = Math.floor(tx(BOX.w - pad)); x <= Math.floor(tx(BOX.e + pad)); x++)
    for (let y = Math.floor(ty(BOX.n + pad)); y <= Math.floor(ty(BOX.s - pad)); y++) await tile(x, y);
}
function elev(lat, lon) {      // bilinear, from preloaded tiles
  const fx = tx(lon), fy = ty(lat), X = Math.floor(fx), Y = Math.floor(fy);
  const t = tiles.get(`${X}/${Y}`);
  if (!t) throw new Error(`no tile for ${lat},${lon}`);
  const px = Math.min(254.999, (fx - X) * 256 - 0.5), py = Math.min(254.999, (fy - Y) * 256 - 0.5);
  const x0 = Math.max(0, Math.floor(px)), y0 = Math.max(0, Math.floor(py)), ax = Math.max(0, px - x0), ay = Math.max(0, py - y0);
  const g = (x, y) => t.e[y * 256 + x];
  return (g(x0, y0) * (1 - ax) + g(x0 + 1, y0) * ax) * (1 - ay) + (g(x0, y0 + 1) * (1 - ax) + g(x0 + 1, y0 + 1) * ax) * ay;
}

// ── geometry ─────────────────────────────────────────────────────────────────
const M_LAT = 110574, mLon = lat => 111320 * Math.cos(lat * Math.PI / 180);
const LAT0 = (BOX.s + BOX.n) / 2;
const xy = (lat, lon) => [(lon - BOX.w) * mLon(LAT0), (lat - BOX.s) * M_LAT];   // m east, m north of the box's SW corner
const km = (a, b) => Math.hypot((a.lon - b.lon) * mLon((a.lat + b.lat) / 2), (a.lat - b.lat) * M_LAT) / 1000;
const bulge = (d1, d2, k = K) => d1 * d2 / (2 * k * R_EARTH);
const f1 = (d1, d2) => Math.sqrt(LAMBDA * d1 * d2 / (d1 + d2));

function ground(s) { return Math.max(elev(s.lat, s.lon), s.elevation_ahd_m ?? -1e9); }   // as the app: the higher of the two

function profile(a, b, agl) {
  const D = km(a, b) * 1000, n = Math.max(2, Math.round(D / 30));
  const ga = ground(a), gb = ground(b), za = ga + agl, zb = gb + agl;
  const pts = [];
  let worst = { r: Infinity }, cut = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n, d1 = t * D, d2 = D - d1;
    const lat = a.lat + (b.lat - a.lat) * t, lon = a.lon + (b.lon - a.lon) * t;
    const g = i === 0 ? ga : i === n ? gb : elev(lat, lon);
    const geff = g + bulge(d1, d2);               // the ground as the path sees it, earth curvature added
    const los = za + (zb - za) * t, F = f1(d1, d2);
    pts.push([Math.round(d1), Math.round(g * 10) / 10, Math.round(geff * 10) / 10]);
    if (i && i < n) {
      const r = (los - geff) / F;                 // clearance in Fresnel radii: 1 clear, 0.6 the rule of thumb, <0 blocked
      if (r < worst.r) worst = { r, d: d1, h: geff, los, F };
      if (los - geff < 0.6 * F) cut += D / n;
    }
  }
  return { D, ga, gb, za, zb, pts, worst, cut_m: cut };
}

// Ground both antennas can see, and how much longer the way off it is.
function sees(from, zf, lat, lon, zp) {
  const D = km(from, { lat, lon }) * 1000, n = Math.max(2, Math.round(D / 120));
  for (let i = 1; i < n; i++) {
    const t = i / n, g = elev(from.lat + (lat - from.lat) * t, from.lon + (lon - from.lon) * t) + bulge(t * D, (1 - t) * D);
    if (g > zf + (zp - zf) * t + 1) return false;
  }
  return true;
}
function reflections(a, b, prof, grid) {
  const [ax, ay] = xy(a.lat, a.lon), [bx, by] = xy(b.lat, b.lon);
  const direct = Math.hypot(bx - ax, by - ay, prof.zb - prof.za);
  const cells = [];
  for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) {
    const lat = BOX.s + j * STEP, lon = BOX.w + i * STEP, z = grid.h[j * grid.nx + i];
    const [px, py] = xy(lat, lon);
    const dA = Math.hypot(px - ax, py - ay, z - prof.za), dB = Math.hypot(px - bx, py - by, z - prof.zb);
    const extra = dA + dB - direct;
    if (extra > 6000) continue;                               // 20 µs; further off the hops are short and the copies weak
    if (!sees(a, prof.za, lat, lon, z + 2) || !sees(b, prof.zb, lat, lon, z + 2)) continue;
    // How mirror-like: the angle between the ground's slope and the one that would send a's wave to b.
    const gx = (grid.h[j * grid.nx + Math.min(grid.nx - 1, i + 1)] - grid.h[j * grid.nx + Math.max(0, i - 1)]) / (2 * STEP * mLon(LAT0));
    const gy = (grid.h[Math.min(grid.ny - 1, j + 1) * grid.nx + i] - grid.h[Math.max(0, j - 1) * grid.nx + i]) / (2 * STEP * M_LAT);
    const nrm = [-gx, -gy, 1], nl = Math.hypot(...nrm);
    const ua = [(ax - px) / dA, (ay - py) / dA, (prof.za - z) / dA], ub = [(bx - px) / dB, (by - py) / dB, (prof.zb - z) / dB];
    const bis = [ua[0] + ub[0], ua[1] + ub[1], ua[2] + ub[2]], bl = Math.hypot(...bis);
    const off = Math.acos(Math.min(1, (bis[0] * nrm[0] + bis[1] * nrm[1] + bis[2] * nrm[2]) / (bl * nl))) * 180 / Math.PI;
    cells.push([i, j, Math.round(extra), Math.round(off)]);
  }
  return { direct: Math.round(direct), cells };
}

// ── main ─────────────────────────────────────────────────────────────────────
await preload();
const nx = Math.round((BOX.e - BOX.w) / STEP) + 1, ny = Math.round((BOX.n - BOX.s) / STEP) + 1;
const h = new Array(nx * ny);
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = Math.round(elev(BOX.s + j * STEP, BOX.w + i * STEP));
const grid = { nx, ny, h };
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'terrain_grid.json'), JSON.stringify({
  _source: `AWS Terrain Tiles (terrarium, zoom ${Z}, ~30 m SRTM), the tiles the app's terrain.js reads, sampled every ${STEP}° `
    + `by tools/investigations/limpinwood_repeater_terrain.mjs on ${new Date().toISOString().slice(0, 10)}. Heights in metres above `
    + 'the EGM96 geoid (within about 2 m of AHD here). Rows run south to north, columns west to east.',
  box: BOX, step: STEP, nx, ny, h }));

const links = [];
for (const [ai, bi, db, rec] of LINKS) {
  const a = pos[ai], b = pos[bi];
  const p4 = profile(a, b, AGL), p15 = profile(a, b, MAST);
  const L = { from: ai, to: bi, db, recorded: rec, km: Math.round(p4.D / 100) / 10,
    ground_from: Math.round(p4.ga), ground_to: Math.round(p4.gb),
    register_from: a.elevation_ahd_m, register_to: b.elevation_ahd_m,
    tile_from: Math.round(elev(a.lat, a.lon)), tile_to: Math.round(elev(b.lat, b.lon)),
    clear4: Math.round(p4.worst.r * 100) / 100, clear15: Math.round(p15.worst.r * 100) / 100,
    worst_at_km: Math.round(p4.worst.d / 100) / 10, worst_above_line_m: Math.round(p4.worst.h - p4.worst.los),
    worst_f1_m: Math.round(p4.worst.F), cut_km: Math.round(p4.cut_m / 100) / 10,
    profile: p4.pts };
  if (REFLECT.has(`${ai}>${bi}`)) L.reflect = reflections(a, b, p4, grid);
  links.push(L);
  console.log(`${ai} → ${bi}: ${L.km} km, model ${db} dB, worst clearance ${L.clear4} F1 at ${L.worst_at_km} km `
    + `(${L.worst_above_line_m} m vs the line), 15 m masts ${L.clear15}; ends tile ${L.tile_from}/${L.tile_to} m, register ${a.elevation_ahd_m}/${b.elevation_ahd_m}`
    + (L.reflect ? `; ${L.reflect.cells.length} cells seen from both ends` : ''));
}
fs.writeFileSync(path.join(OUT, 'link_geometry.json'), JSON.stringify({
  _source: `Worked out by tools/investigations/limpinwood_repeater_terrain.mjs on ${new Date().toISOString().slice(0, 10)} from the `
    + `same terrain tiles. ${MHZ} MHz (wavelength ${LAMBDA.toFixed(2)} m), earth curvature with k = 4/3, antennas ${AGL} m above `
    + `the ground (clear15: at ${MAST} m). The ground at each end is the higher of the tile and the register's elevation, as the app takes it. `
    + 'clear: the least clearance along the path in first-Fresnel-zone radii (1 fully clear, 0.6 the usual rule of thumb, 0 the ground '
    + 'touches the straight line, below 0 the line is blocked). profile: [m along, ground m, ground with curvature m]. reflect.cells: '
    + '[col, row, extra path m, degrees from mirror-like] for grid cells both antennas can see within 6 km of extra path. '
    + 'db: the app\'s modelled fade margin (link_model.json). Geometry only, nothing measured.',
  mhz: MHZ, lambda_m: LAMBDA, agl: AGL, mast: MAST, k: K, links }));
console.log('✓ wrote', OUT);
