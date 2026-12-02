// A repeater's stations, range by range (repeater-passes.js), Node only.
//
//   Building      pass ranges merged and sorted; each range's IDs, the
//                 stations that hold them, how many are free and excluded;
//                 the repeater's own ID; an ID two stations share; nothing
//                 for a station with no pass ranges.
//   Agreeing      every ID the list says is passed is one app.js's rule
//                 (passRangeCoversId) passes, and the other way round.
//   On the card   the section's numbers and names, the marks and their
//                 meanings, the folds open for a short list and shut for a
//                 long one, nothing for a field station.
//   The words     every term has a meaning of its own.
//
// Run:  npm run rptpasses
//       npm run rptpasses -- -v    also print what passed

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
const J = x => JSON.stringify(x);

// The stations: a repeater passing 4000–4009 and 4005–4020 (overlapping, so
// one range 4000–4020) and 6100–6104, skipping 4003–4004; field stations on
// them, one ID two stations share, the repeater's own ID inside its range, a
// proposed and a decommissioned station, and one outside every range.
const rep = { id: 'rpt', name: 'Mt Test RF', roles: ['repeater'],
  repeater: { pass_ranges: [{ low: 6100, high: 6104 }, { low: 4005, high: 4020 }, { low: 4000, high: 4009 }],
              exclusions: [{ low: 4003, high: 4004 }] },
  ids: [{ id: 4020, types: ['Repeater'] }] };
const st = (id, name, ids, more = {}) => ({ id, name, roles: ['field'], ids, ...more });
const stations = [
  rep,
  st('a', 'Alpha Creek AL', [{ id: 4001, types: ['Rain'] }, { id: 4002, types: ['Stage'] }]),
  st('b', 'Bravo Weir', [{ id: 4003, types: ['Rain'] }]),                       // excluded
  st('c', 'Charlie Bridge', [{ id: 4010, types: ['Stage'] }]),
  st('d', 'Delta Gully', [{ id: 4010, types: ['Rain'] }]),                       // shares 4010
  st('e', 'Echo Planned', [{ id: 6101, types: [] }], { proposed: true }),
  st('f', 'Foxtrot Old', [{ id: 6102, types: ['Rain'] }], { decommissioned: true }),
  st('g', 'Golf Far', [{ id: 7000, types: ['Rain'] }]),                          // outside
  st('h', 'Hotel Dry', []),
];

const ctx = vm.createContext({ console, Math, Number, String, Array, JSON, Object, Set, Map, Date, Error,
  isFinite, parseInt, parseFloat, window: {} });
const core = fs.readFileSync(repo('core.js'), 'utf8');
const grab = name => { const m = core.match(new RegExp(`^function ${name}\\([^]*?\\n}\\n`, 'm')); if (!m) throw new Error(`core.js: no ${name}`); return m[0]; };
const app = fs.readFileSync(repo('app.js'), 'utf8');
const covers = app.match(/^function passRangeCoversId\([^]*?\n}\n/m)[0];
vm.runInContext([grab('esc'), grab('escAttr'), grab('termHtml'), covers,
  `var state = { data: { stations: ${J(stations)} } };`,
  'function stationAlertIdTypes(s) { return s.ids || []; }',
  fs.readFileSync(repo('repeater-passes.js'), 'utf8'),
  ';this.RepeaterPasses = RepeaterPasses; this.passRangeCoversId = passRangeCoversId;'].join('\n'), ctx, { filename: 'repeater-passes.js' });
const R = ctx.RepeaterPasses;

// ── building ──
console.log('\nBuilding\n');
ok('merged: overlapping ranges become one, sorted', J(R.merged(rep.repeater.pass_ranges)) === J([{ low: 4000, high: 4020 }, { low: 6100, high: 6104 }]));
ok('merged: touching spans join, empty ones drop', J(R.merged([{ low: 5, high: 6 }, { low: 1, high: 4 }, { low: 9, high: 8 }])) === J([{ low: 1, high: 6 }]));
const index = R.idIndex(stations, s => s.ids);
const b = R.build(rep, index);
ok('two ranges', b.nRanges === 2 && J(b.ranges.map(r => [r.low, r.high])) === J([[4000, 4020], [6100, 6104]]));
const r1 = b.ranges[0], r2 = b.ranges[1];
ok('4000–4020: IDs 4001, 4002, 4003, 4010 and 4020 listed', J(r1.rows.map(x => x.id)) === J([4001, 4002, 4003, 4010, 4020]), J(r1.rows.map(x => x.id)));
ok('4003 is marked excluded, the others not', r1.rows.find(x => x.id === 4003).excluded && r1.rows.filter(x => x.excluded).length === 1);
ok('4000–4020: 4 IDs passed (4001, 4002, 4010, 4020)', r1.used === 4, String(r1.used));
ok('4000–4020: 2 excluded, 15 free (21 − 2 − 4)', r1.excluded === 2 && r1.free === 15, `${r1.excluded} / ${r1.free}`);
ok('4000–4020: 3 stations — Alpha, Charlie, Delta; not Bravo (excluded), not the repeater itself', r1.stations === 3, String(r1.stations));
ok('4010 is held by two stations, by name', J(r1.rows.find(x => x.id === 4010).owners.map(o => o.st.name)) === J(['Charlie Bridge', 'Delta Gully']));
ok('4020 is the repeater\'s own', r1.rows.find(x => x.id === 4020).owners[0].self === true);
ok('the skip is named inside its range', J(r1.skips) === J([{ low: 4003, high: 4004 }]) && r2.skips.length === 0);
ok('6100–6104: the proposed and the decommissioned station, 3 free', J(r2.rows.map(x => x.id)) === J([6101, 6102]) && r2.free === 3 && r2.stations === 2);
ok('Golf Far (7000) is in no range', !b.ranges.some(r => r.rows.some(x => x.id === 7000)));
ok('in all: passing 6 IDs from 5 stations', b.passing === 6 && b.stations === 5, `${b.passing} / ${b.stations}`);
ok('nothing for a station with no pass ranges', R.build({ id: 'x', repeater: { pass_ranges: [] } }, index) === null && R.build({ id: 'x' }, index) === null);

// ── agreeing with app.js ──
console.log('\nAgreeing\n');
const listed = new Set(b.ranges.flatMap(r => r.rows.filter(x => !x.excluded).map(x => x.id)));
const rule = new Set(index.ids.filter(id => ctx.passRangeCoversId(rep.repeater, id)));
ok('the IDs listed as passed are exactly the ones passRangeCoversId passes', J([...listed].sort()) === J([...rule].sort()), `${J([...listed])} vs ${J([...rule])}`);

// ── on the card ──
console.log('\nOn the card\n');
const html = R.cardHtml(rep);
const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('headed "Stations it repeats"', text.includes('Stations it repeats'));
ok('says passing 6 IDs from 5 stations in 2 pass ranges', /Passing 6 IDs from 5 stations, in 2 pass ranges/.test(text), text.slice(0, 200));
ok('each range by its numbers', text.includes('4000–4020') && text.includes('6100–6104'));
ok('numbers and names side by side', /4001 Alpha Creek AL/.test(text) && /4010 Charlie Bridge/.test(text));
ok('what each measures', text.includes('Rain') && text.includes('Stage'));
ok('a name is a link to its card', html.includes(`RepeaterPasses.open('a')`) && !html.includes(`RepeaterPasses.open('rpt')`));
ok('the marks: Excluded, Shared, This repeater, Proposed, Decommissioned',
  ['Excluded', 'Shared', 'This repeater', 'Proposed', 'Decommissioned'].every(w => html.includes(`>${w}</span>`)));
ok('"Skips 4003–4004" under its range', text.includes('Skips 4003–4004'));
ok('a short list opens its folds', (html.match(/<details class="rpp-range" open>/g) || []).length === 2);
ok('every row is an <li> the card\'s search finds', (html.match(/<li class="rpp-row/g) || []).length === 8);
ok('the section has its tour hook', html.includes('data-tour="card-passes"'));
ok('nothing for a field station', R.cardHtml(stations[1]) === '');
ok('nothing for a repeater with no pass ranges', R.cardHtml({ id: 'z', name: 'Z', roles: ['repeater'], repeater: { pass_ranges: [] } }) === '');
// A long list: folds start shut.
const many = Array.from({ length: 40 }, (_, i) => st(`m${i}`, `Many ${i}`, [{ id: i < 20 ? 5000 + i : 5030 + i - 20, types: ['Rain'] }]));
const big = { id: 'big', name: 'Big RF', roles: ['repeater'], repeater: { pass_ranges: [{ low: 5000, high: 5019 }, { low: 5030, high: 5059 }] } };
vm.runInContext(`state = { data: { stations: ${J([big, ...many])} } };`, ctx);
const bigHtml = R.cardHtml(big);
ok('a long list (40 rows over 2 ranges) starts with its folds shut', bigHtml.includes('<details class="rpp-range">') && !bigHtml.includes('<details class="rpp-range" open>'));
ok('…and a long list scrolls as a named region, a tab stop', bigHtml.includes('role="region" tabindex="0"') && bigHtml.includes('aria-label="Stations in pass range 5000–5019"'));

// ── the words ──
console.log('\nThe words\n');
ok('every word in the glossary has a meaning', R.GLOSSARY.every(([k]) => typeof R.WORDS[k] === 'string' && R.WORDS[k].length > 40));
ok('every meaning on the card is one of the words', [...html.matchAll(/title="([^"]+)"/g)].map(m => m[1])
  .filter(t => !t.startsWith('Open ')).every(t => Object.values(R.WORDS).some(w => w.replace(/'/g, '&#39;') === t || w === t || w.replace(/'/g, '&#x27;') === t)));
ok('no meaning just repeats its word', R.GLOSSARY.every(([k, l]) => R.WORDS[k].toLowerCase() !== l.toLowerCase()));
ok('the fold of words is on the card', text.includes('What the words here mean'));
// Its class names are its own: .rp-range was already a slider's on another
// tab, and borrowing it laid every fold out in two columns.
const css = fs.readFileSync(repo('styles.css'), 'utf8');
const at = css.indexOf("/* A repeater's stations, range by range (repeater-passes.js)");
const end = css.indexOf('/* The station card\'s rows', at);
ok('its block is in styles.css', at > 0 && end > at);
ok('no rule outside that block styles an rpp- class', !/\.rpp-/.test(css.slice(0, at) + css.slice(end)));
ok('every class it writes is styled or plain (no stray names)', [...new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap(m => m[1].split(/\s+/)))]
  .filter(c => c.startsWith('rpp-')).every(c => css.slice(at, end).includes('.' + c) || ['rpp-sum', 'rpp-words', 'rpp-chip--proposed'].includes(c)));
ok('says Flood-Net\'s words, never MegaNet', !/MegaNet/.test(html));

console.log(`\n${passes} passed, ${failures} failed\n`);
process.exit(failures ? 1 : 0);
