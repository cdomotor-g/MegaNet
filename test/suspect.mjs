// 🕵️ Suspect repeater (suspect-finder.js), held to the rule it writes out, and
// Echoes' delay spread (multipath.js) that its simulation quotes. Node only.
//
//   * A repeater that hears every bad station and no good one comes first.
//   * A good station through a suspect costs it 2 points; a weak hop in adds 1.
//   * 'records' keeps to the pass ranges on file; 'radio' sets them aside, and
//     then counts a good station against a suspect only when its address falls
//     in the blocks the bad stations would need opened.
//   * A second hop is listed only where it scores apart from its first
//     repeater, and every repeater suspect lists its ways on.
//   * A station that got better counts only within DATE_DAYS of one that got
//     worse through the same suspect.
//   * Delay spread: none with no echoes; one equal echo τ late gives τ/2.
//
// Run:  npm run suspect
//       npm run suspect -- -v    also print what passed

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

const ctx = { console, Math };
vm.createContext(ctx);
for (const f of ['propagation-physics.js', 'bit-model.js', 'multipath.js', 'suspect-finder.js']) {
  vm.runInContext(fs.readFileSync(repo(f), 'utf8'), ctx, { filename: f });
}
vm.runInContext('this.SF = SuspectFinder; this.MP = Multipath;', ctx);
const { SF, MP } = ctx;

// A small made-up network. A hears bad1, bad2 (bad2 weakly) and is recorded
// for 100-109. B hears bad1 and good1, recorded for 100-119. C hears bad2 only
// by radio (not recorded). A → B and B → C are hops on.
const H = {
  'bad1>A': 20, 'bad2>A': 3, 'good1>A': -10, 'good2>A': -5,
  'bad1>B': 25, 'good1>B': 30, 'bad2>B': -3,
  'bad2>C': 12, 'good2>C': 18,
  'A>B': 10, 'A>C': 4, 'B>C': 20, 'B>A': 10, 'C>A': 4,
};
const hop = (a, b) => (b in { A: 1, B: 1, C: 1 } && `${a}>${b}` in H ? H[`${a}>${b}`] : null);
const repeaters = [
  { id: 'A', name: 'A', windows: [[100, 109]] },
  { id: 'B', name: 'B', windows: [[100, 119]] },
  { id: 'C', name: 'C', windows: [[300, 309]] },
];
const stations = [
  { id: 'bad1', name: 'bad1', addrs: [101], mark: 'bad' },
  { id: 'bad2', name: 'bad2', addrs: [105, 106], mark: 'worse', date: '2026-07-01' },
  { id: 'good1', name: 'good1', addrs: [112], mark: 'good' },
  { id: 'good2', name: 'good2', addrs: [400], mark: 'better', date: '2026-07-20' },
];

// ── records ──
let r = SF.score({ stations, repeaters, hop }, { mode: 'records', hearDb: 0, okDb: 6 });
const one = id => r.suspects.find(s => s.id === id);
ok('records: A first', r.suspects[0].id === 'A', r.suspects.map(s => `${s.id}:${s.points}`).join(' '));
ok('records: A = 2+2 bad, +1 weak bad2', one('A').points === 5, String(one('A').points));
ok('records: B = 2 for bad1, −2 for good1', one('B').points === 0, String(one('B') && one('B').points));
ok('records: C passes nothing marked bad (not in its windows)', !one('C'));
ok('records: A lists its ways on, strongest first', one('A').onward.map(x => x.id).join() === 'B,C' && one('A').onward[1].weak === true,
  JSON.stringify(one('A').onward));
ok('records: A misses nobody', one('A').missed.length === 0);
ok('records: counts', r.bad === 2 && r.good === 1 && r.better === 1);

// ── radio ──
r = SF.score({ stations, repeaters, hop }, { mode: 'radio', hearDb: 0, okDb: 6 });
ok('radio: C now explains bad2 (not on record)', one('C') && one('C').explains.length === 1 && one('C').recorded === false);
ok('radio: good1 (112) is outside the block B needs for bad1 (101), so not against it', one('B').against.length === 0,
  JSON.stringify(one('B').blocks));
ok('radio: blocks join addresses under BLOCK_GAP apart', JSON.stringify(SF.blocksOf([{ addrs: [101] }, { addrs: [105, 140] }])) === '[[101,105],[140,140]]');
ok('radio: better (good2, 400) is not in C\'s block, so not counted', one('C').better.length === 0);

// ── better within DATE_DAYS ──
const st2 = stations.map(s => (s.id === 'good2' ? { ...s, addrs: [107] } : s));
const H2 = { ...H, 'good2>A': 9 };
const hop2 = (a, b) => (`${a}>${b}` in H2 ? H2[`${a}>${b}`] : null);
r = SF.score({ stations: st2, repeaters, hop: hop2 }, { mode: 'records', hearDb: 0, okDb: 6 });
ok('better 19 days after a worse through A: +1', one('A').points === 6 && one('A').better.length === 1, String(one('A').points));
const st3 = st2.map(s => (s.id === 'good2' ? { ...s, date: '2026-10-01' } : s));
r = SF.score({ stations: st3, repeaters, hop: hop2 }, { mode: 'records', hearDb: 0, okDb: 6 });
ok('better 92 days after: not counted', one('A').points === 5 && one('A').better.length === 0, String(one('A').points));

// ── hearDb ──
r = SF.score({ stations, repeaters, hop }, { mode: 'records', hearDb: 5, okDb: 6 });
ok('hearDb 5: A no longer hears bad2 (3 dB)', one('A').explains.length === 1);

// ── second hops ──
// A good station A hears (good3, 108) that B's windows (100-107) leave out:
// the hop A → B passes both bad stations and not it, so it scores apart.
const reps2 = [{ id: 'A', name: 'A', windows: [[100, 109]] }, { id: 'B', name: 'B', windows: [[100, 107]] }, repeaters[2]];
r = SF.score({ stations: stations.concat([{ id: 'good3', name: 'good3', addrs: [108], mark: 'good' }]), repeaters: reps2,
  hop: (a, b) => (a === 'good3' && b === 'A' ? 30 : hop(a, b)) }, { mode: 'records', hearDb: 0, okDb: 6 });
const hp = r.suspects.find(s => s.kind === 'hop' && s.r1 === 'A' && s.r2 === 'B');
ok('a hop that filters out a good station scores apart and is listed', !!hp && hp.points > r.suspects.find(s => s.id === 'A').points,
  r.suspects.map(s => `${s.id}:${s.points}`).join(' '));
ok('…and it carries its hop figure', hp && hp.hopDb === 10);
r = SF.score({ stations, repeaters, hop }, { mode: 'records', hearDb: 0, okDb: 6 });
ok('a hop scoring the same as its first repeater is dropped', !r.suspects.some(s => s.kind === 'hop' && s.r1 === 'A'));
r = SF.score({ stations, repeaters, hop }, { mode: 'records', hearDb: 0, okDb: 6, twoHop: false });
ok('twoHop off: no hop suspects', !r.suspects.some(s => s.kind === 'hop'));

// ── nothing marked bad ──
r = SF.score({ stations: stations.filter(s => s.mark === 'good'), repeaters, hop }, {});
ok('no bad stations: no suspects', r.suspects.length === 0);

// ── delay spread ──
ok('delay spread: none without echoes', MP.delaySpread([]).rms === 0);
const ds = MP.delaySpread([{ rho: 1, delay_us: 10 }]);
ok('delay spread: one equal echo 10 µs late → 5 µs rms', Math.abs(ds.rms - 5) < 1e-9 && ds.max === 10, JSON.stringify(ds));
ok('delay spread: a weak echo barely spreads', MP.delaySpread([{ rho: 0.1, delay_us: 10 }]).rms < 1.1);

console.log(failures ? `✗ ${failures} failed, ${passes} passed` : `✓ suspect: ${passes} checks passed`);
process.exit(failures ? 1 : 0);
