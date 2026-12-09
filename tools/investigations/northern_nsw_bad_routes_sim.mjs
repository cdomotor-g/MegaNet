#!/usr/bin/env node
// Flood-Net investigation 07: run 🕵️ Suspect repeater (map-suspect.js) in the app
// itself on the worked example, both ways (pass ranges on file, and set aside),
// with each leading suspect's hops simulated by 〰️ Echoes. The page quotes what
// this writes, so the page and the tool agree.
//
//   node tools/investigations/northern_nsw_bad_routes_sim.mjs [--preset nnsw07]
//
// Serves this checkout on loopback, opens it in a browser and lets the app read the
// live station list and terrain as it would for anyone (link_model.mjs's way).
// Writes data/investigations/2026-12-northern-nsw-bad-routes/finder_[<set>_]<mode>.json.
//   --set floodnet   the marks made from Flood-Net's own copies (northern_nsw_bad_routes_weeks.py)
//   --no-sim         skip the per-hop simulation
// Needs Playwright's Chromium (CHROMIUM_PATH for your own, e.g. Edge).

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-routes');
const { startServer } = await import(pathToFileURL(path.join(ROOT, 'test', 'lib', 'server.mjs')).href);

function playwright() {
  const test = createRequire(path.join(ROOT, 'test', 'package.json'));
  try { return test('playwright'); } catch (_) { return test('playwright-core'); }
}
const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const preset = arg('--preset') || 'nnsw07';
// --set <name>: the marks of that set in marks.json instead of the preset.
const set = arg('--set');
const setMarks = set ? Object.entries(JSON.parse(fs.readFileSync(path.join(OUT, 'marks.json'), 'utf8')).sets[set].stations)
  .map(([id, m]) => ({ id, mark: m.mark, date: m.date || '' })) : null;
const simulate = !process.argv.includes('--no-sim');
const modes = (arg('--modes') || 'radio,records').split(',');

const server = await startServer(ROOT);
const { chromium } = playwright();
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage();
  page.on('pageerror', e => console.log('  page error:', e.message));
  await page.goto(server.url('/index.html?tab=map'));
  await page.waitForFunction(() => typeof MapSuspect !== 'undefined' && typeof state !== 'undefined' && state.data
    && Array.isArray(state.data.stations) && state.data.stations.length > 0, null, { timeout: 180_000 });
  for (const mode of modes) {
    const t0 = Date.now();
    await page.evaluate(([p, m, list, sim]) => {
      if (list) MapSuspect.loadMarks(list); else MapSuspect.preset(p);
      MapSuspect.set('mode', m); MapSuspect.set('simulate', sim); MapSuspect.set('twoHop', true);
      return MapSuspect.run();
    }, [preset, mode, setMarks, simulate]);
    // The run returns before the simulation: wait for it.
    await page.waitForFunction(() => !MapSuspect.busy() && MapSuspect.result(), null, { timeout: 1_800_000, polling: 2000 });
    const res = await page.evaluate(() => ({ result: MapSuspect.result(), sims: MapSuspect.sims(), marks: MapSuspect.marks() }));
    const doc = {
      _source: `🕵️ Suspect repeater (map-suspect.js), ${set ? `marks set ${set}` : `preset ${preset}`}, mode ${mode}, run ${new Date().toISOString().slice(0, 10)} by `
        + 'tools/investigations/northern_nsw_bad_routes_sim.mjs against the live station list: hops from the fade margin layer '
        + '(MapFade.work: Longley–Rice over ~30 m terrain, the radios on file), the first three suspects\' hops simulated with '
        + 'Echoes (multipath.js). Modelled, nothing measured.',
      ...res,
    };
    fs.writeFileSync(path.join(OUT, `finder_${set ? `${set}_` : ''}${mode}.json`), JSON.stringify(doc, null, 1));
    console.log(`✓ ${mode}: ${res.result.suspects.length} suspects, ${res.sims.length} hops simulated, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    for (const s of res.result.suspects.slice(0, 6)) {
      console.log(`  ${s.rank}. ${s.kind === 'hop' ? `${s.r1Name} → ${s.r2Name}` : s.r1Name} ${s.points} pts, explains ${s.explains.map(x => `${x.name} ${x.db?.toFixed(1)}`).join(', ')}`
        + (s.against.length ? ` | against ${s.against.map(x => x.name).join(', ')}` : '') + (s.sim ? ` | sim worst ${(s.sim.damaged * 100).toFixed(1)}% fade ${s.sim.fade.toFixed(0)}` : ''));
    }
  }
} finally {
  await browser.close();
  await server.close();
}
