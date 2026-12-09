#!/usr/bin/env node
// Flood-Net investigation 07: rank the suspect repeaters and second hops with the
// app's own rule (suspect-finder.js, the 🕵️ Suspect repeater tool's arithmetic),
// over the modelled radio links investigation 04 saved.
//
//   node tools/investigations/northern_nsw_bad_routes_score.mjs
//
// Reads data/investigations/2026-12-northern-nsw-bad-data/{link_model,pass_ranges}.json
// and data/investigations/2026-12-northern-nsw-bad-routes/{addresses,marks}.json;
// writes data/investigations/2026-12-northern-nsw-bad-routes/suspects.json:
// for each set of marks, each mode ('records', 'radio'), the ranked suspects.

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const D04 = path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-data');
const D07 = path.join(ROOT, 'data', 'investigations', '2026-12-northern-nsw-bad-routes');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'suspect-finder.js'), 'utf8') + '\nthis.SuspectFinder = SuspectFinder;', ctx);
const SF = ctx.SuspectFinder;

const lm = read(path.join(D04, 'link_model.json')).stations;
const pr = read(path.join(D04, 'pass_ranges.json')).repeaters;
const addrs = read(path.join(D07, 'addresses.json'));
const marks = read(path.join(D07, 'marks.json'));
const names = Object.fromEntries([...read(path.join(D04, 'area_stations.json')), ...read(path.join(D07, 'area_stations.json'))].map(s => [s.id, s.name]));

// hop(a, b): a's own modelled hop to hub b (link_model rows are [hub, km, carries, first_db, verdict]).
const H = new Map();
for (const [id, rows] of Object.entries(lm)) for (const r of rows) if (r[3] != null) H.set(`${id}>${r[0]}`, r[3]);
const hop = (a, b) => (H.has(`${a}>${b}`) ? H.get(`${a}>${b}`) : null);

const repeaters = Object.entries(pr).map(([id, r]) => ({ id, name: names[id] || id, windows: r.pass || [] }));

const out = { _source: 'suspect-finder.js over investigation 04\'s link_model.json (modelled, nothing measured) and the 2019 pass ranges on file; marks as in marks.json.', sets: {} };
for (const [set, m] of Object.entries(marks.sets)) {
  const stations = Object.entries(m.stations).map(([id, x]) => ({ id, name: names[id] || id, addrs: addrs[id] || [], mark: x.mark, date: x.date || null }));
  out.sets[set] = { label: m.label, stations };
  for (const mode of ['records', 'radio']) {
    const r = SF.score({ stations, repeaters, hop }, { mode, hearDb: 0, okDb: 6, twoHop: true });
    out.sets[set][mode] = r;
    console.log(`\n== ${set} · ${mode} · bad ${r.bad} good ${r.good} better ${r.better}`);
    for (const s of r.suspects.slice(0, 8)) {
      console.log(`${s.rank}. ${s.kind === 'hop' ? `${s.r1Name} → ${s.r2Name} (${s.hopDb} dB)` : s.r1Name}  pts ${s.points}`
        + `  explains ${s.explains.map(x => `${x.name} ${x.db}`).join(', ')}`
        + (s.against.length ? `  | against ${s.against.map(x => `${x.name} ${x.db}`).join(', ')}` : '')
        + (s.better.length ? `  | better ${s.better.map(x => x.name).join(', ')}` : '')
        + (s.blocks ? `  | blocks ${s.blocks.map(b => b.join('-')).join(', ')}` : '') + (s.onward ? `  | on: ${s.onward.slice(0, 4).map(x => `${x.name} ${x.db}`).join(', ')}` : '') + (s.recorded ? '' : '  [not on record]'));
    }
  }
}
fs.writeFileSync(path.join(D07, 'suspects.json'), JSON.stringify(out, null, 1));
