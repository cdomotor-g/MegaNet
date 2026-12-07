#!/usr/bin/env node
// Flood-Net — modelled radio links for an investigation, pass ranges or not.
//
//   node tools/investigations/link_model.mjs --ids a,b,c --out data/investigations/<dir>/link_model.json
//   node tools/investigations/link_model.mjs --csv data/investigations/<dir>/area_summary.csv --out …
//   … --move limpinwood_bald_mountain=-28.2975,153.2325   (a what-if: one station stood elsewhere)
//
// The fade margins Flood-Net saves (meganet.link_fade_margin) cover only the
// links the pass ranges draw, so they cannot show a range that is out of date.
// This runs the app's own best repeater finder (map-bestrep.js) for each
// station: its own hop to every repeater and base within 60 km, whatever the
// pass ranges say, on the same model the map and the link budget card use. It
// serves this checkout on loopback, opens it in a browser, and lets the app
// read the live station list and terrain as it would for anyone. Repeaters are
// stations too: list them, and their figures are their hops on.
//
// --csv takes the station ids from the file's first column. Each station takes
// a few seconds. Writes { _source, fields, stations: { id: [[hub, km, carries,
// first_db, verdict], …] } }. carries: the hub's recorded pass ranges include
// the station's addresses. first_db: null where the model refused the path.
//
// --move id=lat,lon (repeatable as id=lat,lon;id2=lat,lon) stands a station at another point for this
// run only, with no elevation of its own, so the terrain gives its ground: a what-if for a register
// position that may be off. The output's _source says so.
//
// Needs Playwright's Chromium, as pdf.mjs does (CHROMIUM_PATH for your own).

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { startServer } = await import(pathToFileURL(path.join(ROOT, 'test', 'lib', 'server.mjs')).href);

function playwright() {
  const req = createRequire(import.meta.url);
  try { return req('playwright'); } catch (_) { /* the test suite's copy */ }
  const test = createRequire(path.join(ROOT, 'test', 'package.json'));
  try { return test('playwright'); } catch (_) { /* it lists only playwright-core */ }
  return test('playwright-core');
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
}

const out = arg('--out');
let ids = (arg('--ids') || '').split(',').filter(Boolean);
if (arg('--csv')) ids = fs.readFileSync(arg('--csv'), 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split(',')[0]);
const moves = (arg('--move') || '').split(';').filter(Boolean).map(m => {
  const [id, ll] = m.split('='); const [lat, lon] = ll.split(',').map(Number);
  return { id, lat, lon };
});
if (!out || !ids.length) {
  console.error('usage: link_model.mjs (--ids a,b,c | --csv file.csv) --out file.json');
  process.exit(2);
}

const server = await startServer(ROOT);
const { chromium } = playwright();
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage();
  await page.goto(server.url('/index.html?tab=map'));
  await page.waitForFunction(() => typeof MapBestRepeater !== 'undefined' && typeof state !== 'undefined' && state.data
    && Array.isArray(state.data.stations) && state.data.stations.length > 0, null, { timeout: 120_000 });
  for (const m of moves) {
    const ok = await page.evaluate(m => {
      const s = state.data.stations.find(x => x.id === m.id);
      if (!s) return false;
      s.lat = m.lat; s.lon = m.lon; s.elevation_ahd = null;
      return true;
    }, m);
    console.log(`  moved ${m.id} to ${m.lat}, ${m.lon}: ${ok ? 'done' : 'not in the station list'}`);
  }
  const stations = {};
  for (const [i, id] of ids.entries()) {
    const res = await page.evaluate(async id => {
      if (!state.data.stations.find(s => s.id === id)) return { missing: true };
      MapBestRepeater.pickStation(id);
      const t0 = Date.now();
      await MapBestRepeater.run();
      while (MapBestRepeater.status().kind !== 'done' && Date.now() - t0 < 120_000) await new Promise(r => setTimeout(r, 500));
      const r1 = v => (v == null || !isFinite(v) ? null : Math.round(v * 10) / 10);
      return { status: MapBestRepeater.status().kind,
        rows: MapBestRepeater.results().map(r => [r.id, r1(r.km), !!r.carries,
          r.first && typeof r.first.margin === 'number' ? r1(r.first.margin) : null, (r.first && r.first.verdict) || null]) };
    }, id);
    if (res.missing) console.log(`  ${id}: not in the station list`);
    else if (res.status !== 'done') console.log(`  ${id}: did not finish (${res.status})`);
    else stations[id] = res.rows;
    if ((i + 1) % 10 === 0) console.log(`  ${i + 1} of ${ids.length}`);
  }
  const doc = {
    _source: `Flood-Net best repeater finder (map-bestrep.js), run ${new Date().toISOString().slice(0, 10)} by `
      + 'tools/investigations/link_model.mjs against the live station list: each station\'s own hop to every repeater '
      + 'and base within 60 km (and any whose pass ranges carry it), Longley-Rice over ~30 m terrain, omnidirectional '
      + 'antennas, the station\'s radio on file. first_db: modelled fade margin, station to hub, dB. carries: the hub\'s '
      + 'recorded pass ranges include the station\'s addresses. Modelled, nothing measured.'
      + (moves.length ? ` What-if: ${moves.map(m => `${m.id} stood at ${m.lat}, ${m.lon} (ground from the terrain)`).join('; ')}, `
        + 'not its registered position.' : ''),
    fields: ['hub', 'km', 'carries', 'first_db', 'verdict'],
    stations,
  };
  fs.writeFileSync(out, JSON.stringify(doc));
  console.log(`✓ ${out}: ${Object.keys(stations).length} of ${ids.length} stations`);
} finally {
  await browser.close();
  await server.close();
}
