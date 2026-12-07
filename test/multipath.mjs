// 〰️ Echoes (multipath.js), held to the physics it claims. Node only, no
// browser: the engine is pure arithmetic over a terrain lattice, so it is fed
// made-up ground whose answer is known by hand.
//
//   * Fresnel's reflection for vertical polarisation: 1 at grazing, the dip
//     at the pseudo-Brewster angle, (√ε − 1)/(√ε + 1) straight down.
//   * Flat ground between two masts: the textbook two-ray bounce, near the
//     middle, its extra path 2·h1·h2/d, as strong as the direct signal.
//   * A mountain off to one side: no mirror on it, but its faces in view of
//     both ends scatter — found there, weak, its extra path and lateness to
//     the metre and the nanosecond, and gone when a wall hides it.
//   * The fades: no echoes, no spread; one equal echo, a total null in the
//     worst case and +6 dB in the best.
//   * The frames: echoes cost frames, never save them, at the same average
//     signal; with no echoes the two runs are identical.
//   * Timing: 300 baud's bit is 3,333 µs; an echo 10 km longer is ~33 µs late.
//
// Run:  npm run multipath
//       npm run multipath -- -v    also print what passed

import fs from 'node:fs';
import vm from 'node:vm';
import { repo } from './lib/paths.mjs';

const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
let failures = 0, passes = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passes++; if (VERBOSE) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`); return; }
  failures++;
  console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`);
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const ctx = { console, Math };
vm.createContext(ctx);
for (const f of ['propagation-physics.js', 'bit-model.js', 'multipath.js']) {
  vm.runInContext(fs.readFileSync(repo(f), 'utf8'), ctx, { filename: f });
}
vm.runInContext('this.MP = Multipath; this.BM = BitModel; this.PH = PropPhysics;', ctx);
const { MP } = ctx;

// A made-up lattice: `height(xKm, yKm)` over a box round (lat0, lon0).
const LAT0 = -28.3, LON0 = 153.1, KM_LAT = 111.195, KM_LON = KM_LAT * Math.cos(LAT0 * Math.PI / 180);
function lattice(height, halfKm, n) {
  const box = { south: LAT0 - halfKm / KM_LAT, north: LAT0 + halfKm / KM_LAT,
                west: LON0 - halfKm / KM_LON, east: LON0 + halfKm / KM_LON };
  const merc = l => Math.log(Math.tan(Math.PI / 4 + l * Math.PI / 360));
  const unmerc = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180 / Math.PI;
  const yN = merc(box.north), yS = merc(box.south);
  const elev = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const lat = unmerc(yN + (yS - yN) * j / (n - 1));
    for (let i = 0; i < n; i++) {
      const lon = box.west + (box.east - box.west) * i / (n - 1);
      elev[j * n + i] = height((lon - LON0) * KM_LON, (lat - LAT0) * KM_LAT);
    }
  }
  return { nx: n, ny: n, elev, box };
}
const at = (xKm, yKm) => ({ lat: LAT0 + yKm / KM_LAT, lon: LON0 + xKm / KM_LON });

console.log('\nFresnel, vertical polarisation\n');
{
  const g0 = MP.gammaV(0.0001, 151.5), g90 = MP.gammaV(Math.PI / 2, 151.5);
  let minPsi = 0, min = 2;
  for (let d = 0.5; d < 90; d += 0.5) { const g = MP.gammaV(d * Math.PI / 180, 151.5).mag; if (g < min) { min = g; minPsi = d; } }
  ok('grazing reflects everything', near(g0.mag, 1, 0.01), g0.mag.toFixed(3));
  ok('straight down is about (√15 − 1)/(√15 + 1)', near(g90.mag, (Math.sqrt(15) - 1) / (Math.sqrt(15) + 1), 0.03), g90.mag.toFixed(3));
  ok('the pseudo-Brewster dip is near 14°', minPsi > 10 && minPsi < 18 && min < 0.2, `${minPsi}° · ${min.toFixed(3)}`);
}

console.log('\nFlat ground — the two-ray bounce\n');
{
  const G = lattice(() => 0, 30, 241);
  const tx = { ...at(-20, 0), ground: 0, agl: 90 }, rx = { ...at(20, 0), ground: 0, agl: 90 };
  const r = MP.trace(G, tx, rx, { radiusKm: 30, tolDeg: 2 });
  ok('traced', r.ok, r.error || '');
  const p = r.ok && r.paths[0];
  ok('one bounce found', !!p, `${r.total} paths of ${r.candidates} candidates`);
  if (p) {
    ok('near the middle', near(p.x / 1000, 20, 6), `${(p.x / 1000).toFixed(1)} km from the transmitter`);
    // 2·h1·h2/d with the heights over the bulge's tangent at the bounce:
    // 90 m less 20²/(2kR) ≈ 23.5 m each.
    ok('its extra path is about 2·h1·h2/d over the bulge', near(p.excess_m, 2 * 66.5 * 66.5 / 40000, 0.1), `${p.excess_m.toFixed(3)} m`);
    ok('a strong echo, within 10 dB of the direct signal', p.db > -10, `${p.db.toFixed(1)} dB`);
    ok('the direct path is clear', r.direct.lossDb < 1, `${r.direct.lossDb.toFixed(1)} dB`);
  }
}

console.log('\nA mountain off to one side\n');
{
  // Masts 40 km apart on a plain with a mountain 15 km north of the line:
  // no mirror there (its faces would have to stand upright), but the faces
  // both ends can see scatter — weak, and late by the detour.
  const peak = (x, y) => Math.max(0, 900 - 140 * Math.hypot(x, y - 15));
  const G = lattice(peak, 45, 361);
  const tx = { ...at(-20, 0), ground: 0, agl: 60 }, rx = { ...at(20, 0), ground: 0, agl: 60 };
  const r = MP.trace(G, tx, rx, { radiusKm: 45, minScatterDb: -90 });
  ok('traced', r.ok, r.error || '');
  const hill = r.ok ? r.paths.filter(q => q.kind === 'scatter' && Math.hypot(q.x / 1000 - 20, q.y / 1000 - 15) < 7) : [];
  ok('the mountain scatters', hill.length > 0, `${r.hillsides} hillsides; on the mountain ${hill.length}`);
  const p = hill[0];
  if (p) {
    ok('on its south side, facing the masts', p.y / 1000 < 15, `${(p.y / 1000).toFixed(1)} km north`);
    ok('weak against the direct signal', p.db < -15, `${p.db.toFixed(1)} dB`);
    const T = [0, 0, 60], kR = 2 * 4 / 3 * 6371000;
    const P = [p.x, p.y, p.ground - (p.x * p.x + p.y * p.y) / kR];
    ok('its first leg is the distance to it', near(p.d1, Math.hypot(P[0], P[1], P[2] - 60), 5), `${p.d1.toFixed(0)} m`);
    ok('late by its extra path over light', near(p.delay_us, p.excess_m / 299.792458, 0.01), `${p.delay_us.toFixed(2)} µs`);
    ok('kilometres extra, microseconds late', p.excess_m > 2000 && p.delay_us > 6 && p.delay_us < 200,
      `${(p.excess_m / 1000).toFixed(1)} km · ${p.delay_us.toFixed(1)} µs`);
    ok('a few percent of a bit at most', MP.timing(p.delay_us).ofBit < 0.06, `${(MP.timing(p.delay_us).ofBit * 100).toFixed(2)}%`);
    ok('how far the weather turns it is worked out', Number.isFinite(p.turns) && p.turns >= 0, `${p.turns.toFixed(2)} turns`);
  }
  // A long wall north of the transmitter hides the mountain from it.
  const walled = (x, y) => (y > 2 && y < 3 && x < 0 ? 3000 : peak(x, y));
  const r2 = MP.trace(lattice(walled, 45, 361), tx, rx, { radiusKm: 45, minScatterDb: -90 });
  const hill2 = r2.ok ? r2.paths.filter(q => q.kind === 'scatter' && Math.hypot(q.x / 1000 - 20, q.y / 1000 - 15) < 7) : [];
  ok('hidden from the transmitter, it is gone', r2.ok && hill2.length === 0, `${hill2.length} on the mountain`);
}

console.log('\nThe echoes together\n');
{
  const none = MP.fades([]);
  ok('no echoes, no spread', none.best === 0 && none.worst === 0 && none.p10 === 0);
  const one = MP.fades([1]);
  ok('one equal echo: +3 dB at best against the average', near(one.best, 3.01, 0.05), one.best.toFixed(2));
  ok('…and a total null at worst', one.worst <= -59, one.worst.toFixed(1));
  ok('…and deep fades one time in ten', one.p10 < -5, one.p10.toFixed(1));
  const weak = MP.fades([0.1]);
  ok('a weak echo barely moves the signal', weak.p1 > -1.5 && weak.best < 1, `${weak.p1.toFixed(2)} to ${weak.best.toFixed(2)}`);
}

console.log('\nFrames\n');
{
  const f = MP.frames([0.9, 0.5], 14, { n: 1500 });
  ok('run', !!f);
  const bad = s => s.n - s.counts.clean;
  ok('echoes cost frames at the same average signal', bad(f.withEchoes) > bad(f.without),
    `${bad(f.withEchoes)} vs ${bad(f.without)} of ${f.n}`);
  const g = MP.frames([], 14, { n: 500 });
  ok('no echoes: both runs the same', JSON.stringify(g.withEchoes.counts) === JSON.stringify(g.without.counts));
  ok('frames add up', Object.values(f.withEchoes.counts).reduce((a, b) => a + b, 0) === f.n);
}

console.log('\nTiming\n');
{
  ok('a bit at 300 baud is 3,333 µs', near(MP.BIT_US, 3333.3, 0.1));
  const t = MP.timing(10000 / 299.792458);
  ok('10 km of extra path is 33 µs, 1% of a bit', near(t.us, 33.36, 0.05) && near(t.ofBit, 0.01, 0.0005), `${t.us.toFixed(2)} µs · ${(t.ofBit * 100).toFixed(2)}%`);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
