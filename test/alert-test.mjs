// The 🧪 Path test planner on the Pass Ranges tab (alert-test.js), Node only.
//
//   Safe        an address is safe for a repeater when only it passes it on, no
//               station holds it in its area (a station in another hub does not
//               count), nothing is set aside, and a decommissioned repeater is
//               not "another repeater". Read through the real
//               AddressSpace.index(), the one the wheel and the grid use.
//   Choose      one ID: the middle of the roomiest runs; several: a run of
//               consecutive safe addresses, snug but with a spare at each end.
//   Fallback    a repeater whose every address is shared is told so, and the
//               nearest are named with who else carries them.
//   Fade margin the steps that arrive say: at least N dB, between N and M dB,
//               nothing arrived, and the band (good / fair / poor / unclear)
//               against the map's own thresholds; a step that arrives after a
//               lost one is flagged.
//   Arrivals    readings rows are counted per address (dup copies included),
//               and the query is bounded by received_at, never wider than a day.
//   Sending     the 📡 panel (alert-send.js): a send told from a fluke by its
//               value, the verdict, a run on a stand-in radio; the strip over
//               it (path-anim.js), each part moving, green, amber or red as it
//               should; the ⚡ fade-margin test by power steps, read at 1, 5 and
//               25 W; the simulator's pretend path (quansheng-sim.js); 🔁 Send
//               automatically, go after go, stopping on a refusal or Stop;
//               and the Serial Monitor's fold (serial-send.js), with only the
//               planner's safe addresses on offer.
//   The card    names the bases that hear the repeater, says a miss cannot tell
//               "it did not hear you" from "no base hears it", escapes names,
//               and every word has a meaning of its own.
//
// Run:  npm run alerttest
//       npm run alerttest -- -v    also print what passed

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

const stations = [
  { id: 'x', name: 'Mt Test', roles: ['repeater'], hub_id: 'brisbane', lat: -27, lon: 153,
    repeater: { pass_ranges: [{ low: 1000, high: 1099 }], exclusions: [{ low: 1040, high: 1044 }] } },
  { id: 'r2', name: 'Other Rptr', roles: ['repeater'], hub_id: 'brisbane', repeater: { pass_ranges: [{ low: 1050, high: 1199 }] } },
  { id: 'r3', name: 'Gone Rptr', roles: ['repeater'], hub_id: 'brisbane', decommissioned: true, repeater: { pass_ranges: [{ low: 1000, high: 1019 }] } },
  { id: 'r4', name: 'Far Rptr', roles: ['repeater'], hub_id: 'cairns', repeater: { pass_ranges: [{ low: 1010, high: 1012 }] } },
  { id: 'f1', name: 'Gauge One', roles: ['field'], hub_id: 'brisbane', sensors: [{ alert_id: 1030 }] },
  { id: 'f3', name: 'Cairns Gauge', roles: ['field'], hub_id: 'cairns', sensors: [{ alert_id: 1005 }] },
  { id: 'b1', name: 'Pi Base', roles: ['base'], hub_id: 'brisbane', lat: -27.1, lon: 153.1, sensors: [] },
  { id: 'y', name: 'Backbone Y', roles: ['repeater'], hub_id: 'brisbane', repeater: { pass_ranges: [{ low: 2000, high: 2010 }] } },
  { id: 'z', name: 'Backbone Z', roles: ['repeater'], hub_id: 'brisbane', repeater: { pass_ranges: [{ low: 2000, high: 2010 }] } },
  { id: 'w', name: 'Backbone W', roles: ['repeater'], hub_id: 'brisbane', repeater: { pass_ranges: [{ low: 2005, high: 2010 }] } },
  { id: 'evil', name: '<img src=x onerror=alert(1)>', roles: ['repeater'], hub_id: 'brisbane', repeater: { pass_ranges: [{ low: 3000, high: 3010 }] } },
];
const hubs = [{ id: 'brisbane', name: 'Brisbane Hub', ord: 1 }, { id: 'cairns', name: 'Cairns Hub', ord: 2 }];

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const store = {};
const ctx = vm.createContext({ console, Math, Number, String, Array, JSON, Object, Set, Map, Date, Error, Promise,
  isFinite, parseInt, parseFloat, window: {}, esc, escAttr: esc,
  termHtml: (t, m) => (m ? `<span class="term" title="${esc(m)}">${esc(t)}</span>` : esc(t)),
  state: { data: { stations, hubs, radio_networks: [] }, mapFadeGoodDb: 15, mapFadeOkDb: 6 },
  localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  passRangeProto: () => ctx.__proto, __proto: 'alert',
  backboneIndex: () => ({ pairs: [{ kind: 'base', a: stations[0], b: stations[6], km: 15.4 }], cover: new Map(), offAir: [] }) });
const load = f => vm.runInContext(fs.readFileSync(repo(f), 'utf8') + `\n;this.${f === 'address-space.js' ? 'AddressSpace' : f === 'alert2-ids.js' ? 'Alert2Ids' : 'AlertTest'} = ${f === 'address-space.js' ? 'AddressSpace' : f === 'alert2-ids.js' ? 'Alert2Ids' : 'AlertTest'};`, ctx, { filename: f });
load('address-space.js'); load('alert2-ids.js'); load('alert-test.js');
const T = ctx.AlertTest, AS = ctx.AddressSpace;

console.log('\nSafe addresses\n');
const I = AS.index();
const C = T.candidates(I, 'x', ['brisbane']);
const exp = [];
for (let a = 1000; a <= 1099; a++) {
  if ((a >= 1040 && a <= 1044) || a >= 1050 || (a >= 1010 && a <= 1012) || a === 1030) continue;
  exp.push(a);
}
ok('only X passes it, nobody holds it, exclusions respected', J(C.safe) === J(exp), J(C.safe.slice(0, 12)));
ok('a decommissioned repeater is not "another repeater"', C.safe.includes(1000) && C.safe.includes(1019));
ok('another hub\'s repeater is another repeater (strict)', !C.safe.includes(1011));
ok('a station in X\'s hub holds 1030', !C.safe.includes(1030) && C.blocked.held === 1);
ok('a station in another hub does not block 1005', C.safe.includes(1005));
ok('the exclusion 1040–1044 is not X\'s to pass', !C.x.carried.includes(1042));
ok('shared ones name who else carries them', C.shared.find(s => s.a === 1060).others.join() === 'Other Rptr');
const C2 = T.candidates(I, 'x', ['brisbane', 'cairns']);
ok('asking both hubs, the Cairns holder blocks 1005', !C2.safe.includes(1005));
ok('an unknown repeater is null', T.candidates(I, 'nope', []) === null);
const Ias = { ...I, allocs: new Map([['brisbane', new Map([[1001, { alert_id: 1001 }]])]]) };
ok('a set-aside address is not safe', !T.candidates(Ias, 'x', ['brisbane']).safe.includes(1001) && T.candidates(Ias, 'x', ['brisbane']).blocked.setAside === 1);

console.log('\nChoosing\n');
ok('runs', J(T.runs([1, 2, 3, 7, 9, 10])) === J([{ lo: 1, hi: 3, n: 3 }, { lo: 7, hi: 7, n: 1 }, { lo: 9, hi: 10, n: 2 }]));
ok('one ID: the middle of each of the roomiest runs', J(T.choose(C.safe, 'one', 0, 5).ids) === J([1004, 1021, 1035, 1047]), J(T.choose(C.safe, 'one', 0, 5).ids));
ok('one ID: at most five', T.choose(Array.from({ length: 200 }, (_, i) => i * 3 + 1), 'one', 0, 5).ids.length === 5);
ok('several: a snug run with a spare each end, centred', J(T.choose(C.safe, 'steps', 5).ids) === J([1033, 1034, 1035, 1036, 1037]), J(T.choose(C.safe, 'steps', 5).ids));
ok('several: consecutive', T.choose(C.safe, 'steps', 5).consecutive === true);
const broken = T.choose([10, 11, 20, 21, 22, 40], 'steps', 5);
ok('several, no run long enough: the roomiest first, not consecutive', J(broken.ids) === J([10, 11, 20, 21, 22]) && broken.consecutive === false, J(broken));
ok('nothing safe: nothing chosen', T.choose([], 'one', 0, 5).ids.length === 0);
ok('steps', J(T.steps(5, 5, 0)) === J([0, 5, 10, 15, 20]) && T.steps(99, 5).length === 10 && T.steps(1, 5).length === 2);

console.log('\nFallback when every address is shared\n');
const CY = T.candidates(I, 'y', ['brisbane']);
ok('Backbone Y has nothing safe', CY.safe.length === 0);
ok('fewest-others first: 2000–2004 (Z) before 2005–2010 (Z, W)', CY.shared[0].a === 2000 && CY.shared[0].others.join() === 'Backbone Z' && CY.shared[CY.shared.length - 1].others.length === 2);

console.log('\nFade margin from the steps\n');
const D = [0, 5, 10, 15, 20];
const inf = got => T.infer(D, got, 15, 6);
ok('arrived to 10, lost at 15: between 10 and 15, fair', J(inf([0, 5, 10])) === J({ lo: 10, hi: 15, mixed: false, band: 'fair', all: false, none: false }), J(inf([0, 5, 10])));
ok('every step: at least 20, good', inf(D).all && inf(D).lo === 20 && inf(D).band === 'good');
ok('nothing: none', inf([]).none && inf([]).band === 'none');
ok('only 0: below the floor, poor', inf([0]).band === 'poor' && inf([0]).hi === 5);
ok('0 and 5: between 5 and 10 — not clear', inf([0, 5]).band === 'unclear');
ok('arrived to 15, lost at 20: good', inf([0, 5, 10, 15]).band === 'good');
ok('a step after a lost one is flagged', inf([0, 10]).mixed === true && inf([0, 10]).lo === 0 && inf([0, 10]).hi === 5);
ok('steps given out of order', T.infer([20, 0, 10, 5, 15], [0, 5], 15, 6).hi === 10);
ok('uses the map\'s own thresholds', T.infer(D, [0, 5], 12, 3).band === 'fair' && T.infer(D, [0, 5], 8, 3).band === 'unclear');

console.log('\nArrivals\n');
const rows = [
  { alert_id: 1004, received_at: '2026-11-27T01:00:05Z', path: 'serial-monitor/pi-1/stick-0', dup_count: 2, rssi_dbm: -98 },
  { alert_id: 1004, received_at: '2026-11-27T01:02:00Z', path: 'pi-2/stick-0', dup_count: 0, rssi_dbm: -91 },
  { alert_id: 1021, received_at: '2026-11-27T01:01:00Z', path: 'pi-1/stick-0' },
  { alert_id: 9999, received_at: '2026-11-27T01:01:00Z' },
];
const ar = T.arrivals(rows, [1004, 1021, 1035], 'alert_id');
ok('copies counted: 2 rows + 2 dups', ar.get(1004).n === 4);
ok('first, last, the paths without the prefix, the best signal', ar.get(1004).first === '2026-11-27T01:00:05Z' && ar.get(1004).last === '2026-11-27T01:02:00Z' && J(ar.get(1004).paths) === J(['pi-1/stick-0', 'pi-2/stick-0']) && ar.get(1004).rssi === -91);
ok('an address that did not arrive is there, empty', ar.get(1035).n === 0);
ok('a stray address is not counted', !ar.has(9999));
const now = Date.parse('2026-11-27T05:00:00Z');
const q = T.queryPath('alert', [1004, 1021], Date.parse('2026-11-27T04:00:00Z'), now);
ok('the query: legacy ALERT, these addresses, from the clock', q.startsWith('reading?received_at=gte.2026-11-27T04%3A00%3A00.000Z&protocol=eq.1&alert_id=in.(1004,1021)') && q.includes('limit=500'), q);
ok('the query never reaches back more than a day', T.queryPath('alert', [1], 0, now).includes('2026-11-26T05%3A00%3A00.000Z'));
ok('ALERT2 asks the ALERT2 column', T.queryPath('alert2', [60001], now - 1000, now).includes('protocol=eq.2&a2_station=in.(60001)'));

console.log('\nThe card\n');
ctx.AlertTest.set('x', 'x');
let html = T.cardHtml();
ok('the plan names the repeater and its safe addresses', html.includes('Mt Test') && html.includes('<th scope="row" class="tdp-num">1021</th>'));
ok('it says how many addresses are safe', /\b\d+ of them are/.test(html.replace(/<[^>]+>/g, '')));
ok('the base that hears it is named, with the distance', html.includes('Pi Base (15 km)'));
ok('a miss cannot tell "it did not hear you" from "no base hears it"', /no base hears/.test(html) && /does not have full coverage/.test(html));
ok('the check and the clock are on the card', html.includes('Check Flood-Net') && html.includes("I've started sending"));
T.set('mode', 'steps');
html = T.cardHtml();
ok('stepped: each address has its attenuation', html.includes('<td>0 dB</td>') && html.includes('<td>20 dB</td>') && html.includes('1033') && html.includes('1037'));
T.lock();
ok('locked: the clock is shown and Start over offered', T.cardHtml().includes('Start over') && T.cardHtml().includes('only messages received after that count'));
ok('locked: kept per device without the whole station in it', !store['mn-alert-test'].includes('Mt Test') && store['mn-alert-test'].includes('"ids":[1033'));
T.set('x', 'y');
ok('another repeater un-keeps them; no safe address says so and names who else carries the nearest', !T.cardHtml().includes('Start over') && /nearest to it/.test(T.cardHtml()) && T.cardHtml().includes('Backbone Z'));
T.set('x', 'evil');
ok('a repeater\'s name is escaped', !T.cardHtml().includes('<img') && T.cardHtml().includes('&lt;img'));
ctx.__proto = 'alert2'; T.set('x', 'x'); T.set('mode', 'one');
html = T.cardHtml();
ok('ALERT2: IDs from the free finder, and it says it cannot promise who relays', html.includes('60000') && /nobody uses/.test(html) && /cannot say that only/.test(html), html.replace(/<[^>]+>/g, ' ').slice(0, 400));

console.log('\nIts own tab\n');
html = T.pageHtml();
ok('the Path Test tab is the card in a page, headed by an h2', html.includes('class="page pt-page"') && html.includes('id="atp-root"') && /<h2 class="atp-h"[^>]*>🧪 Path test planner<\/h2>/.test(html));
ok('the tab opens on the card, not a fold', !/<details class="panel atp"/.test(html));
ok('ALERT IDs points to the tab', T.pointerHtml().includes("switchTab('pathtest')"));
let allocAsked = 0;
ctx.__proto = 'alert'; ctx.AddressSpace.ensureAlloc = () => { allocAsked++; return Promise.resolve(); };
T.pageInit();
ok('opening the tab reads the addresses set aside, as ALERT IDs used to for it', allocAsked === 1);
ctx.__proto = 'alert2';

console.log('\nThe words\n');
ok('every word has a meaning of its own, a sentence long', Object.values(T.WORDS).every(m => typeof m === 'string' && m.length > 40 && /\.$/.test(m)));
ok('every meaning is in the key', Object.keys(T.WORDS).every(k => html.includes(T.WORDS[k].slice(0, 30)) || /^(attn|margin|band|direct|hub|setaside|clock|a2|safe|pass|others)$/.test(k)));

// ── 📡 Send from the radio (alert-send.js) ───────────────────────────────────
console.log('\nSend from the radio: telling a send from a fluke\n');
Object.assign(ctx, { setTimeout, clearTimeout, setInterval, clearInterval });
vm.runInContext(fs.readFileSync(repo('alert-send.js'), 'utf8') + '\n;this.AlertSend = AlertSend;', ctx, { filename: 'alert-send.js' });
const SND = ctx.AlertSend;
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const vals = SND.pickValues(10, rnd, [5, 6, 7]);
ok('values: as many as asked, all different, 1–2046, none of those to avoid',
  vals.length === 10 && new Set(vals).size === 10 && vals.every(v => v >= 1 && v <= 2046 && ![5, 6, 7].includes(v)), J(vals));
const many = SND.pickValues(3000, rnd, []);
ok('values: asking for more than exist stops rather than looping, still all different', many.length <= 2046 && new Set(many).size === many.length);
ok('a typed value: the first send carries it, the rest count up and wrap past 2047', J(SND.countUp(1234, 3)) === J([1234, 1235, 1236]) && J(SND.countUp(2046, 3)) === J([2046, 2047, 0]), J(SND.countUp(2046, 3)));

const t0 = Date.parse('2026-11-29T01:00:00Z');
const iso = ms => new Date(ms).toISOString();
const sSends = [{ id: 1021, value: 777, at: t0 }, { id: 1021, value: 1500, at: t0 + 20000 }, { id: 1021, value: 42, at: null }];
const sRows = [
  { alert_id: 1021, value_raw: 777, received_at: iso(t0 + 38000), path: 'mt-test/pi-base', dup_paths: [], rssi_dbm: -97 },
  { alert_id: 1021, value_raw: 1500, received_at: iso(t0 + 26000), path: 'serial-monitor/laptop1', dup_paths: [], rssi_dbm: -60 },
  { alert_id: 1021, value_raw: 777, received_at: iso(t0 - 600000), path: 'mt-test/pi-base', dup_paths: [] },      // ten minutes before: old
  { alert_id: 1021, value_raw: 99, received_at: iso(t0 + 50000), path: 'mt-test/pi-base', dup_paths: [] },        // not ours
  { alert_id: 1022, value_raw: 777, received_at: iso(t0 + 40000), path: 'mt-test/pi-base', dup_paths: [] },       // another address
];
let sm = SND.match(sRows, sSends);
ok('a reading with the address and the value, after the send, is that send\'s arrival, through a base',
  sm[0] && sm[0].base.includes('mt-test/pi-base') && sm[0].lagS === 38 && sm[0].rssi === -97, J(sm[0]));
ok('a copy only through a Serial Monitor is not a base arrival — it is the radio hearing the repeater',
  sm[1] && !sm[1].base.length && sm[1].local[0] === 'serial-monitor/laptop1');
ok('a send that never went out has no arrival', sm[2] === null);
sRows[1].dup_paths = ['mt-test/pi-base'];
sm = SND.match(sRows, sSends);
ok('…but when the base\'s copy was folded into it as a duplicate, it reached a base after all', sm[1].base.includes('mt-test/pi-base'));
ok('the same value long before the send does not count (only the newer row matched)', sm[0].rx === t0 + 38000);
const st = SND.strays(sRows, sSends);
ok('a reading at the address with a value never sent is a stray; other addresses and old sRows are not',
  st.length === 1 && st[0].value === 99, J(st));
ok('a reading within the clock allowance before the send still counts', SND.match([{ alert_id: 1, value_raw: 5, received_at: iso(t0 - 60000), path: 'b' }],
  [{ id: 1, value: 5, at: t0 }])[0] !== null);
ok('a fixed value sent again is not confirmed by the run before: its last arrival is the floor',
  SND.match([{ alert_id: 1, value_raw: 5, received_at: iso(t0 - 30000), path: 'b' }], [{ id: 1, value: 5, at: t0 }], t0 - 30000)[0] === null
  && SND.match([{ alert_id: 1, value_raw: 5, received_at: iso(t0 - 30000), path: 'b' }, { alert_id: 1, value_raw: 5, received_at: iso(t0 + 9000), path: 'b' }],
       [{ id: 1, value: 5, at: t0 }], t0 - 30000)[0].rx === t0 + 9000);

console.log('\nSend from the radio: the verdict\n');
const W = 120000;
ok('two of three through: confirmed', SND.verdict(sSends, [sm[0], sm[1], null], t0 + 30000, W).state === 'confirmed');
ok('one of two through, still within the wait: waiting', SND.verdict(sSends.slice(0, 2), [sm[0], null], t0 + 30000, W).state === 'waiting');
ok('one of two through, wait over: partly', SND.verdict(sSends.slice(0, 2), [sm[0], null], t0 + 20000 + W + 1, W).state === 'partial');
ok('none through, wait over: none', SND.verdict(sSends.slice(0, 2), [null, null], t0 + 20000 + W + 1, W).state === 'none');
ok('a single send asked for, and through: confirmed', SND.verdict(sSends.slice(0, 1), [sm[0]], t0 + 1000, W).state === 'confirmed');
ok('only a Serial Monitor copy never confirms', SND.verdict(sSends.slice(1, 2), [{ base: [], local: ['serial-monitor/x'] }], t0 + 20000 + W + 1, W).state === 'none');
ok('nothing sent: idle', SND.verdict([{ id: 1, value: 2, at: null }], [null], t0, W).state === 'idle');
const qp = SND.queryPath([1021], t0 - SND.SKEW_MS, t0 + 60000);
ok('the poll is bounded on received_at, legacy ALERT, the one address, with the value and duplicate paths',
  qp.startsWith('reading?received_at=gte.2026-11-29T00%3A58%3A00.000Z&protocol=eq.1&alert_id=in.(1021)') && qp.includes('value_raw') && qp.includes('dup_paths'), qp);
ok('…and never wider than a day', SND.queryPath([1], 0, t0).includes(encodeURIComponent(new Date(t0 - 86400000).toISOString())));

console.log('\nSend from the radio: the panel and a run\n');
ctx.__proto = 'alert'; T.set('x', 'x'); T.set('mode', 'one');
let SP = T.current();
ctx.SerialRadio = undefined;
ok('no radio connected: says how to connect one', /Serial Monitor/.test(SND.panelHtml(SP)) && !SND.panelHtml(SP).includes('ats-ack'));
const txLog = [];
let dbRows = [];
ctx.SerialRadio = {
  radios: () => [{ id: 'c1', name: 'Test V3', demo: false, freqMhz: '151.5000' }],
  transmit: async (rid, id, value) => { txLog.push([rid, id, value]); return { id, value, format: 'ABF', copies: 1, leadMs: 300, ms: 463, freqMhz: '151.5000' }; },
  heard: (rid, id, value) => (value === txLog[0][2] ? [{ id, value }] : []),
};
ctx.dbSelect = async q => { ctx.__lastQuery = q; return dbRows; };
html = SND.panelHtml(SP);
ok('a radio: its frequency is shown and the licence box is unticked', html.includes('151.5000 MHz') && html.includes('id="ats-ack"') && !/id="ats-ack" checked/.test(html));
ok('the send button waits for the licence box', /📡 Send 3 and check<\/button>/.test(html) && /onclick="AlertSend.start\(\d+, null\)" disabled/.test(html));
ok('the panel\'s words are in its own key', Object.values(SND.WORDS).every(w => html.includes(esc(w))) && Object.values(SND.WORDS).every(w => w.length > 40 && /\.$/.test(w)));
await SND.start(SP.ids[0], null);
ok('nothing is sent before the box is ticked', txLog.length === 0);
SND.set('ack', true); SND.set('rounds', 1);
html = SND.panelHtml(T.current());
ok('ticked: the button is live', /📡 Send 1 and check<\/button>/.test(html) && !/AlertSend.start\(\d+, null\)" disabled/.test(html));
const addr = T.current().ids[0];
await SND.start(addr, null);
ok('one send: the radio was asked to send the address with a value in range', txLog.length === 1 && txLog[0][0] === 'c1' && txLog[0][1] === addr && txLog[0][2] >= 1 && txLog[0][2] <= 2046, J(txLog));
ok('starting a run keeps the planner\'s addresses and starts its clock', T.current().locked === true);
dbRows = [{ alert_id: addr, value_raw: txLog[0][2], received_at: new Date(Date.now() + 30000).toISOString(), path: 'mt-test/pi-base', dup_paths: [], rssi_dbm: -101 }];
await new Promise(r => setTimeout(r, 0));
SND.set('rounds', 1);   // repaint; the poll below is what reads the sRows
await new Promise(r => setTimeout(r, 5200));
html = SND.panelHtml(T.current());
ok('the reading with its value arrives: confirmed, through the base, and heard back on the radio',
  /Confirmed/.test(html) && html.includes('via mt-test/pi-base') && /Heard back/.test(html) && html.includes('the repeater did hear it'), html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 600));
ok('the poll asked for that one address, from before the send', ctx.__lastQuery.includes(`alert_id=in.(${addr})`) && ctx.__lastQuery.startsWith('reading?received_at=gte.'));
ctx.SerialRadio.transmit = async () => { throw Object.assign(new Error('NOTINAPP'), { reason: 'NOTINAPP' }); };
await SND.start(addr, null);
html = SND.panelHtml(T.current());
ok('a refusal stops the run and says what to do', html.includes('not in its ALERT app') && html.includes('not sent: NOTINAPP'), html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 900));
SND.stop();
ctx.__proto = 'alert2'; T.set('x', 'x');
ok('ALERT2: the radio cannot send it, and says so', /legacy ALERT only/.test(SND.panelHtml(T.current())));
ctx.__proto = 'alert';

// ── The path strip (path-anim.js) ────────────────────────────────────────────
console.log('\nThe path strip\n');
vm.runInContext(fs.readFileSync(repo('path-anim.js'), 'utf8') + '\n;this.PathAnim = PathAnim;', ctx, { filename: 'path-anim.js' });
const PA = ctx.PathAnim;
const st0 = PA.stages({ now: t0 });
ok('nothing sent: every part idle, and it says ready', Object.values(st0.nodes).every(x => x === 'idle') && /Ready/.test(st0.say));
const stS = PA.stages({ sending: true, sent: 0, of: 2, now: t0 });
ok('sending: the radio and the leg up move', stS.nodes.radio === 'live' && stS.legs.up === 'live' && /burst 1 of 2/.test(stS.say));
const stW = PA.stages({ sent: 1, firstAt: t0, lastAt: t0, now: t0 + 3000, waitMs: W });
ok('sent, nothing back yet: the repeater\'s legs and the base\'s move', stW.legs.up === 'live' && stW.legs.back === 'live' && stW.legs.base === 'live' && stW.nodes.radio === 'ok');
const stH = PA.stages({ sent: 1, firstAt: t0, lastAt: t0, heardAt: t0 + 4000, now: t0 + 8000, waitMs: W });
ok('heard back: the radio and repeater legs go green, the base still moves', stH.legs.up === 'ok' && stH.legs.back === 'ok' && stH.nodes.rep === 'ok' && stH.legs.base === 'live');
const stSlowRep = PA.stages({ sent: 1, firstAt: t0, lastAt: t0, now: t0 + PA.SLOW_HEARD_MS + 1000, waitMs: W });
ok('no word from the repeater after 15 s: amber, and it says so', stSlowRep.legs.up === 'slow' && stSlowRep.tone === 'slow' && /No word back/.test(stSlowRep.say));
const stSlowBase = PA.stages({ sent: 1, firstAt: t0, lastAt: t0, heardAt: t0 + 4000, now: t0 + 61000, waitMs: W });
ok('the base slower than half the wait: amber on the base, green to the repeater', stSlowBase.legs.base === 'slow' && stSlowBase.legs.up === 'ok' && /longer than usual/.test(stSlowBase.say));
const stAll = PA.stages({ sent: 2, firstAt: t0, lastAt: t0 + 5000, heardAt: t0 + 4000, baseAt: t0 + 20000, now: t0 + 30000, waitMs: W, done: true });
ok('through to the database: every part green, and the whole strip with it', Object.values(stAll.nodes).every(x => x === 'ok') && Object.values(stAll.legs).every(x => x === 'ok') && stAll.all && stAll.tone === 'ok');
const stOne = PA.stages({ sent: 1, firstAt: t0, lastAt: t0, baseAt: t0 + 20000, now: t0 + 30000, waitMs: W });
ok('in the database but never heard back: up to the repeater proved, the way back not', stOne.legs.up === 'ok' && stOne.legs.back !== 'ok' && stOne.legs.base === 'ok');
const stDead = PA.stages({ sent: 1, firstAt: t0, lastAt: t0, now: t0 + W + 1, waitMs: W, done: true });
ok('the wait over with nothing: red, and what to check', stDead.legs.up === 'bad' && stDead.nodes.base === 'bad' && stDead.tone === 'bad' && /Check the frequency/.test(stDead.say));
const stNoBase = PA.stages({ sent: 1, firstAt: t0, lastAt: t0, heardAt: t0 + 4000, now: t0 + W + 1, waitMs: W, done: true });
ok('heard back but no base: the repeater is green, the base red, and it points at that hop', stNoBase.nodes.rep === 'ok' && stNoBase.nodes.base === 'bad' && /hop from it to a base/.test(stNoBase.say));
const stDemo = PA.stages({ sent: 1, firstAt: t0, lastAt: t0, heardAt: t0 + 4000, now: t0 + 6000, waitMs: W, demo: true });
ok('the demo radio: the base and Flood-Net are not asked', stDemo.nodes.base === 'skip' && stDemo.legs.net === 'skip');
const sh = PA.html(stH, { rep: '<b>Mt</b>' }, t0 + 500);
ok('the strip: escaped names, a tick on proved parts, its states in words for a screen reader', sh.includes('&lt;b&gt;Mt') && sh.includes('pa-tick') && /role="img" aria-label="The path: radio proved/.test(sh));
ok('…and its dashes keep their phase across repaints', /--pa-phase:-\d+ms/.test(sh));
ok('the strip\'s words are sentences', Object.values(PA.WORDS).every(w => w.length > 30 && /\.$/.test(w)));

// ── The fade-margin test by power steps (alert-send.js) ─────────────────────
console.log('\nThe fade-margin test\n');
const tbl = SND.powerTable({});
ok('the power table: seven levels, weakest first, 1 W at 30 dBm', tbl.length === 7 && tbl[0].level === 'LOW1' && tbl[4].dbm === 30);
ok('a measured level is used instead of the rough one', SND.powerTable({ LOW5: 0.8 })[4].dbm === 29 && SND.powerTable({ LOW5: 0.8 })[4].measured);
const fs1 = [], fa1 = [], fh1 = [];
for (const L of ['HIGH', 'MID', 'LOW5', 'LOW4', 'LOW3', 'LOW2', 'LOW1']) for (let k = 0; k < 2; k++) {
  fs1.push({ id: 1, value: fs1.length + 1, power: L, at: t0 + fs1.length * 5000 });
  const through = ['HIGH', 'MID', 'LOW5', 'LOW4', 'LOW3'].includes(L);
  fh1.push(through && k === 0); fa1.push(through && L !== 'LOW3' ? { base: ['b'], local: [] } : null);
}
const lv = SND.fadeLevels(tbl, fs1, fa1, fh1);
ok('levels strongest first; through when heard back or at a base', lv[0].level === 'HIGH' && lv.map(l => l.through).join() === 'true,true,true,true,true,false,false' && lv[4].heard === 1 && lv[4].base === 0);
const m1 = SND.fadeMargin(lv, 1, 0, 15, 6);
ok('at 1 W: through down to LOW3 (24 dBm), lost at LOW2 (21): 6 to 9 dB, Fair', m1.lo === 6 && m1.hi === 9 && m1.band === 'fair', J(m1));
const m5 = SND.fadeMargin(lv, 5, 0, 15, 6);
ok('at 5 W: 13 to 16 dB', m5.lo === 13 && m5.hi === 16, J(m5));
const m25 = SND.fadeMargin(lv, 25, 0, 15, 6);
ok('at 25 W: 20 to 23 dB, Good', m25.lo === 20 && m25.hi === 23 && m25.band === 'good', J(m25));
ok('the station\'s antenna gain over this radio\'s adds to every margin', SND.fadeMargin(lv, 1, 8, 15, 6).lo === 14);
const mNone = SND.fadeMargin(SND.fadeLevels(tbl, fs1, fs1.map(() => null), fs1.map(() => false)), 1, 0, 15, 6);
ok('nothing through: no reading', mNone.none && mNone.band === 'none');
const mHigh = SND.fadeMargin(SND.fadeLevels(tbl, fs1, fs1.map(() => null), fs1.map(s => s.power === 'HIGH')), 1, 0, 15, 6);
ok('only HIGH through: 1 W falls short — a negative margin, Poor', mHigh.lo === -7 && mHigh.band === 'poor', J(mHigh));

console.log('\nThe fade-margin test: a run on the radio\n');
const pLog = [];
ctx.SerialRadio.transmit = async (rid, id, value, opts) => { pLog.push(opts && opts.power); return { id, value, format: 'ABF', copies: 1, leadMs: 300, ms: 463, freqMhz: '151.5000', power: opts && opts.power }; };
ctx.SerialRadio.heard = () => [];
SND.set('apartS', 5); SND.set('tries', 1);
const pAddr = T.current().ids[0];
dbRows = [];
const fadeP = SND.fade(pAddr);
await new Promise(r => setTimeout(r, 200));
ok('it sends at the strongest level first', pLog[0] === 'HIGH', J(pLog));
SND.stop();
await fadeP;
html = SND.panelHtml(T.current());
ok('the panel offers the test, with the power levels to measure and its own words', /Step the power down/.test(html) && html.includes('Measured watts at LOW1') && html.includes(esc(SND.WORDS.fade)));
ok('a stopped run still shows its table of levels', /Fade margin test, address/.test(html) && /LOW1/.test(html));
ctx.SerialRadio.transmit = async () => { throw Object.assign(new Error('ARGS'), { reason: 'ARGS' }); };
await SND.fade(pAddr);
html = SND.panelHtml(T.current());
ok('firmware without PWR=: the run stops and says to update the radio', html.includes('cannot set its power') && html.includes('quansheng_alert_ALL'), html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 600));
ctx.SerialRadio.transmit = async () => { throw Object.assign(new Error('TXF'), { reason: 'TXF' }); };
await SND.start(pAddr);
html = SND.panelHtml(T.current());
ok('firmware without TXF=: the run stops and says to update the radio', html.includes('cannot send on one frequency while it listens on another') && html.includes('quansheng_alert_ALL'));
ctx.SerialRadio.transmit = async (rid, id, value) => { throw Object.assign(new Error('sent on 150.3000, not 150.2000'), { reason: 'FREQ', tx: { id, value, ms: 463, freqMhz: '150.3000', rxMhz: '151.5000' } }); };
const offRun = await SND.start(pAddr);
ok('a burst that went out, but not where asked: counted as sent (it can still arrive), and the run stops saying so',
  offRun.sends.length === 1 && offRun.sends[0].at != null && offRun.halt && /did not send where it was asked/.test(SND.panelHtml(T.current())));
SND.stop();

// ── 📄 The fade-margin report (fade-report.js) ──────────────────────────────
console.log('\nThe fade-margin report\n');
vm.runInContext(fs.readFileSync(repo('pdf-doc.js'), 'utf8') + '\n;this.PdfDoc = PdfDoc;', ctx, { filename: 'pdf-doc.js' });
vm.runInContext(fs.readFileSync(repo('fade-report.js'), 'utf8') + '\n;this.FadeReport = FadeReport;', ctx, { filename: 'fade-report.js' });
const FR = ctx.FadeReport;
const fRun = o => Object.assign({ id: 5093, name: 'Mt Test', started: t0, sends: fs1, arrivals: fa1.map(a => a && Object.assign({ lagS: 8, rssi: -99 }, a)), heard: fh1,
  table: tbl, tries: 2, adjDb: 0, demo: false, stopped: false, note: '', err: '', strays: [], radioInfo: { name: 'Bench V3', freqMhz: '151.5000', fw: 'v3-test', battV: 7.9 } }, o);
const rec = SND.fadeSnapshot(fRun(), { good: 15, ok: 6, where: 'Serial Monitor', finished: t0 + 300000 });
ok('the record: the repeater, address, radio, every level placed below 1 W, the margins and every send',
  rec.station.name === 'Mt Test' && rec.address === 5093 && rec.radio.fw === 'v3-test' && rec.levels.length === 7 && rec.levels[0].att === -7
  && rec.margins.map(m => m.w).join() === '1,5,25' && rec.sends.length === 14 && rec.sends[0].base[0] === 'b' && rec.id === `${t0}-5093`, J(rec.levels[0]));
ok('…and it is plain values, so it can be kept', JSON.parse(JSON.stringify(rec)).margins[0].lo === 6);
ok('6 to 9 dB at 1 W: Marginal', FR.result(rec).key === 'marginal' && /Workable at 1 W/.test(rec.headline));
ok('the station 10 dB better than this radio: Pass', FR.result(SND.fadeSnapshot(fRun({ adjDb: 10 }), { good: 15, ok: 6 })).key === 'pass');
ok('only HIGH through: Fail', FR.result(SND.fadeSnapshot(fRun({ arrivals: fs1.map(() => null), heard: fs1.map(s => s.power === 'HIGH') }), {})).key === 'fail');
ok('stopped part way: Incomplete, not a fail', FR.result(SND.fadeSnapshot(fRun({ stopped: true, sends: fs1.slice(0, 4), arrivals: fa1.slice(0, 4), heard: fh1.slice(0, 4) }), {})).key === 'incomplete');
ok('the demo radio: Demo, and nothing sent: says so', FR.result(SND.fadeSnapshot(fRun({ demo: true }), {})).key === 'demo'
  && FR.result(SND.fadeSnapshot(fRun({ sends: [{ id: 1, value: 2, at: null, power: 'HIGH', err: 'BUSY' }], arrivals: [null], heard: [false] }), {})).key === 'none');
const pdf = FR.pdfBytes(Object.assign({}, rec, { station: { name: '📡 Mt Test' } }), t0 + 301000, { bytes: new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9]), w: 10, h: 10 }, SND.WORDS);
const pdfS = Array.from(pdf, b => String.fromCharCode(b)).join('');
const xrefAt = Number(pdfS.match(/startxref\n(\d+)/)[1]);
const offs = pdfS.slice(xrefAt).match(/^\d{10} 00000 n $/mg).map(l => Number(l.slice(0, 10)));
ok('the PDF: its header, its end, and every object where the table says it is',
  pdfS.startsWith('%PDF-1.4') && pdfS.trimEnd().endsWith('%%EOF') && pdfS.slice(xrefAt, xrefAt + 4) === 'xref'
  && offs.every((o, i) => pdfS.slice(o).startsWith(`${i + 1} 0 obj`)), J(offs.slice(0, 4)));
ok('…several pages, the logo, the result and the readings in it', /\/Count [2-9]/.test(pdfS) && pdfS.includes('/DCTDecode') && pdfS.includes('(MARGINAL)')
  && pdfS.includes('(Mt Test)') && !pdfS.includes('?Mt') && pdfS.includes('(6 to 9 dB \\(Fair\\))') && pdfS.includes('(LOW3)'));
ok('…and Flood-Net, never the old name', pdfS.includes('Flood-Net') && !/MegaNet/i.test(pdfS));
ok('the file is named floodnet-…pdf after the repeater and address', /^floodnet-fade-margin-report-mt-test-5093-\d{4}-\d\d-\d\d-\d{4}\.pdf$/.test(FR.fileName(rec)), FR.fileName(rec));
const kStore = FR.store('mn-fade-test');
for (let i = 0; i < FR.MAX_KEPT + 3; i++) kStore.add(Object.assign({}, rec, { id: `r${i}`, started: t0 + i }));
ok('tests kept: newest first, only the newest 30', kStore.list().length === FR.MAX_KEPT && kStore.list()[0].id === `r${FR.MAX_KEPT + 2}` && !kStore.get('r0'));
kStore.remove(`r${FR.MAX_KEPT + 2}`);
ok('…one forgotten, then all', !kStore.get(`r${FR.MAX_KEPT + 2}`) && (kStore.clear(), kStore.list().length === 0));
ok('the report\'s words are sentences', Object.values(FR.WORDS).every(w => w.length > 40 && /\.$/.test(w)));

const rGot = [];
const realDl = FR.download;
FR.download = async (r) => { rGot.push(r); return 'floodnet-x.pdf'; };
const rEnv = {
  ns: 'TestRep', idp: 'tr-', ack: true, pollMs: 20, reportKey: 'mn-fade-rep', where: 'Serial Monitor',
  limits: { rounds: [1, 3, 1], apartS: [0, 10, 0], waitS: [1, 60, 2], tries: [1, 3, 1], everyM: [0, 10, 0], times: [1, 5, 1] },
  radios: () => [{ id: 'r', name: 'Bench V3', demo: false, freqMhz: '151.5000', fw: 'v3-test', battV: 7.9 }],
  transmit: async (rid, id, value, opts) => ({ id, value, ms: 0, freqMhz: '151.5000', power: opts && opts.power }),
  heard: (rid, id, value, since) => [],
  select: async () => [],
  plan: () => ({ proto: 'alert', mode: 'one', locked: true, station: { name: 'Mt Test' }, ids: [1021] }),
};
const RP = SND.make(rEnv);
html = RP.panelHtml(rEnv.plan());
ok('the panel offers the test with its PDF report, and a fold of past tests', html.includes('TestRep.fadeReport(1021)') && /Run the test and save a/.test(html)
  && html.includes('Past fade margin tests') && html.includes(esc(FR.WORDS.report)) && html.includes(esc(FR.WORDS.result)));
const repRun = await RP.fadeReport(1021);
await repRun.over;
await new Promise(r => setTimeout(r, 10));
ok('it runs every level, keeps the test and saves its PDF when the last answer is in',
  repRun.sends.length === 7 && rGot.length === 1 && rGot[0].address === 1021 && rGot[0].radio.fw === 'v3-test' && rGot[0].where === 'Serial Monitor'
  && JSON.parse(store['mn-fade-rep']).length === 1, J({ n: repRun.sends.length, got: rGot.length }));
html = RP.panelHtml(rEnv.plan());
ok('…then says where it saved it, offers it again, and lists it as a past test', html.includes('floodnet-x.pdf') && /Save it again/.test(html)
  && html.includes(`TestRep.reportPdf('${repRun.recId}')`) && /Past fade margin tests<\/span> \(1\)|Past fade margin tests[^(]*\(1\)/.test(html));
const plainRun = await RP.fade(1021); await plainRun.over;
ok('a plain fade test is kept too, without a PDF unasked', rGot.length === 1 && JSON.parse(store['mn-fade-rep']).length === 2);
await RP.reportPdf(repRun.recId);
ok('a past test makes its PDF again', rGot.length === 2 && rGot[1].id === repRun.recId);
RP.reportForget(repRun.recId);
ok('…and can be forgotten', JSON.parse(store['mn-fade-rep']).length === 1);
FR.download = realDl;

// ── The simulator's pretend path (quansheng-sim.js) ─────────────────────────
console.log('\nThe simulator\n');
vm.runInContext(fs.readFileSync(repo('quansheng-sim.js'), 'utf8') + '\n;this.QuanshengSim = QuanshengSim;', ctx, { filename: 'quansheng-sim.js' });
const QS = ctx.QuanshengSim;
ok('a 1 W burst is heard with 12 dB of margin, LOW3 (6 dB down) too, LOW2 (9 dB down) just, LOW1 not',
  QS.hears(30, 12, 0) && QS.hears(24, 12, 0) && QS.hears(21, 12, 0) && !QS.hears(13, 12, 0));
ok('a fade of a dB or two can tip a level at the edge', !QS.hears(21, 8, 0) && QS.hears(21, 9, 0) && !QS.hears(21, 9, -0.5));
ok('the simulator builds the same panel, licence box already ticked, linking back to the live test',
  QS.send && QS.send.state.ack === true && (h => /Open the live Path Test tab/.test(h) && h.includes("switchTab('pathtest')"))(QS.send.panelHtml({ proto: 'alert', mode: 'one', station: { name: 'Mt Pretend' }, ids: [5093] })));
ok('every scenario has words, and the simulator\'s own words are sentences',
  Object.keys(QS.SCENARIOS).length === 6 && Object.values(QS.WORDS).every(w => w.length > 40 && /\.$/.test(w)));
ok('the live panel links to the simulator', /switchTab\('qsim'\)/.test(SND.panelHtml(T.current())));

// ── 🔁 Send automatically (alert-send.js) ────────────────────────────────────
console.log('\nSend automatically\n');
ok('the next go: so many minutes after the last began, or now when that has gone by',
  SND.nextGoAt(t0, 600000, t0 + 1000) === t0 + 600000 && SND.nextGoAt(t0, 600000, t0 + 900000) === t0 + 900000);
const gRun = (o) => Object.assign({ kind: 'plain', demo: false, stopped: false, note: '', sends: [{ id: 1, value: 5, at: t0 }, { id: 1, value: 6, at: t0 + 1000 }],
  arrivals: [{ base: ['b'], local: [] }, { base: ['b'], local: [] }], heard: [true, false] }, o);
ok('a go\'s line: confirmed, with what was heard back', /^Confirmed: 2 of 2 reached a base, 1 heard back\.$/.test(SND.goSummary(gRun(), t0 + 5000, W, 15, 6).text));
ok('…partly, and nothing sent', SND.goSummary(gRun({ arrivals: [{ base: ['b'], local: [] }, null] }), t0 + W + 2000, W, 15, 6).state === 'partial'
  && SND.goSummary(gRun({ sends: [{ id: 1, value: 5, at: null, err: 'BUSY' }], arrivals: [null], heard: [false] }), t0, W, 15, 6).state === 'stopped');
ok('…a fade-margin go is read at 1 W', /^At 1 W: 6 to 9 dB \(Fair\)\.$/.test(SND.goSummary({ kind: 'fade', demo: false, sends: fs1, arrivals: fa1, heard: fh1, table: tbl, adjDb: 0 }, t0, W, 15, 6).text));

const aLog = [];
let aRefuseFrom = Infinity;
const aEnv = {
  ns: 'TestAuto', idp: 'ta-', ack: true, pollMs: 20,
  limits: { rounds: [1, 3, 1], apartS: [0, 10, 0], waitS: [1, 60, 5], everyM: [0, 10, 0], times: [1, 5, 3] },
  radios: () => [{ id: 'r', name: 'Bench V3', demo: false, freqMhz: '151.5000' }],
  transmit: async (rid, id, value) => {
    if (aLog.length >= aRefuseFrom) throw Object.assign(new Error('BATT'), { reason: 'BATT' });
    aLog.push({ id, value }); return { id, value, ms: 0, freqMhz: '151.5000' };
  },
  heard: () => [],
  select: async () => aLog.map(x => ({ alert_id: x.id, value_raw: x.value, received_at: new Date().toISOString(), path: 'mt-test/pi-base', dup_paths: [] })),
  plan: () => ({ proto: 'alert', mode: 'one', locked: true, station: { name: 'Mt Test' }, ids: [1021] }),
};
const AP = SND.make(aEnv);
html = AP.panelHtml(aEnv.plan());
ok('the panel offers it under the one-ID tests, with its own words and ids', html.includes('Start sending automatically') && html.includes('id="ta-ats-every"')
  && html.includes(esc(SND.WORDS.auto)) && !html.includes('id="ats-every"'));
await AP.auto(1021);
ok('three goes, one burst each, every one with its own value, each confirmed', aLog.length === 3 && new Set(aLog.map(x => x.value)).size === 3
  && AP.state.auto.log.length === 3 && AP.state.auto.log.every(g => g.state === 'confirmed'), J(AP.state.auto.log));
html = AP.panelHtml(aEnv.plan());
ok('…then a table a go, a count, a way to save it, and the scheduler is free again', /3 of 3 goes confirmed so far/.test(html) && !AP.state.auto.on && /Done: 3 goes/.test(html));
aLog.length = 0; aRefuseFrom = 1;
await AP.auto(1021);
ok('a radio that refuses (a flat battery) ends the automatic sends, and says why', aLog.length === 1 && AP.state.auto.log.length === 2 && /stopped after go 2/.test(AP.state.auto.note) && /battery/.test(AP.state.auto.note), AP.state.auto.note);
aLog.length = 0; aRefuseFrom = Infinity;
AP.set('everyM', 5); AP.set('times', 4);
const aP = AP.auto(1021);
await new Promise(r => setTimeout(r, 150));
html = AP.panelHtml(aEnv.plan());
ok('while it waits for the next go the other buttons are off and Stop is offered', AP.state.auto.on && AP.state.auto.nextAt > Date.now()
  && /■ Stop the automatic sends/.test(html) && /onclick="TestAuto.start\(1021, null\)" disabled/.test(html));
const nowBar = html.slice(html.indexOf('ats-now'), html.indexOf('ats-now') + 2000).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('…in a bar at the top saying what is under way: the test, the go, the next go\'s time, and that nothing is on air',
  html.indexOf('ats-now') < html.indexOf('Sends at each power') && /Sending automatically to address 1021/.test(nowBar) && /go 1 of 4/.test(nowBar)
  && /waiting for the next go, at/.test(nowBar) && /Nothing is on air/.test(nowBar), nowBar);
ok('…and what Stop ends: the wait, and the goes still to come', /Stop ends the wait and cancels the 3 goes still to come/.test(nowBar), nowBar);
await AP.start(1021, null);
ok('…and a hand-pressed send is refused meanwhile', aLog.length === 1);
AP.stopAuto();
await aP;
ok('Stop ends it, says so, and the bar goes', !AP.state.auto.on && AP.state.auto.log.length === 1 && /Stopped at .* after 1 go: nothing more will be sent/.test(AP.state.auto.note)
  && !AP.panelHtml(aEnv.plan()).includes('ats-now'));
aLog.length = 0;
AP.set('apartS', 5); AP.set('rounds', 2);
const one2 = AP.start(1021, null);
await new Promise(r => setTimeout(r, 60));
html = AP.panelHtml(aEnv.plan()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('a single test under way: its own bar, how far it has got, and a Stop that says what it stops',
  /Send and check under way at address 1021/.test(html) && /1 of 2 bursts sent/.test(html) && /■ Stop sending/.test(html) && /sends no more bursts/.test(html), html.slice(0, 500));
AP.stop(); await one2;
AP.set('apartS', 0); AP.set('rounds', 1);
aLog.length = 0;
AP.set('value', '1500');
ok('a Value box is offered, blank for random', /id="TestAuto-ats-value"|ats-value/.test(AP.panelHtml(aEnv.plan())) && /placeholder="random"/.test(AP.panelHtml(aEnv.plan())));
await AP.start(1021, null);
ok('…and a typed value is the one the radio sends', aLog.length === 1 && aLog[0].value === 1500, J(aLog));
AP.set('value', '');
aLog.length = 0;
await AP.start(1021, null);
ok('…cleared, Flood-Net picks again', aLog.length === 1 && aLog[0].value >= 1 && aLog[0].value <= 2046, J(aLog));
AP.set('value', '9999');
ok('…and a value past full scale is held at 2047', AP.state.value === 2047, J(AP.state.value));
AP.set('value', '');
ok('the simulator\'s panel has it too, a minute apart at the least', QS.send.state.auto.everyM === 1);

// ── 📡 Automatic test sends on the Serial Monitor (serial-send.js) ──────────
console.log('\nAutomatic test sends on the Serial Monitor\n');
const one = T.planFor('x', { proto: 'alert', mode: 'one' });
ok('the planner\'s rule, asked for any repeater: the same safe addresses the card picks in One ID', J(one.ids) === J(T.choose(C.safe, 'one', 0, 5).ids) || one.ids.every(id => C.safe.includes(id)), J(one.ids));
ok('…legacy ALERT even while Pass Ranges is showing ALERT2', (ctx.__proto = 'alert2', T.planFor('x', { proto: 'alert', mode: 'one' }).proto === 'alert'));
ctx.__proto = 'alert';
const conns = { c1: { id: 'c1', kind: 'quansheng', name: 'Bench V3', phase: 'open', radio: {} }, c2: { id: 'c2', kind: 'quansheng', name: 'Other', phase: 'open', radio: {} } };
ctx.Serial = { findConn: id => conns[id] || null };
ctx.SerialRadio = { radios: () => [{ id: 'c1', name: 'Bench V3', demo: false, freqMhz: '151.5000' }, { id: 'c2', name: 'Other', demo: false, freqMhz: '151.5000' }],
  transmit: async (rid, id, value) => ({ id, value, ms: 0 }), heard: () => [] };
vm.runInContext(fs.readFileSync(repo('serial-send.js'), 'utf8') + '\n;this.SerialSend = SerialSend;', ctx, { filename: 'serial-send.js' });
const SS = ctx.SerialSend;
let fold = SS.panel(conns.c1);
ok('a fold in a Quansheng card, shut until opened', /<details class="qs-ctl ssend-ctl" id="ssend-c1"/.test(fold) && fold.includes('Automatic test sends') && !/ssend-c1"[^>]* open/.test(fold));
ok('…and none in another kind of card', SS.panel({ id: 'c9', kind: 'ert' }) === '');
SS.toggle('c1', true);
store['mn-serial-send'] = JSON.stringify({ x: '' });
SS.setX('c1', 'x');
fold = SS.panel(conns.c1);
ok('opened, with a repeater picked: the repeater list, then the same send panel, its ids its own', fold.includes('id="ss-c1-x"') && fold.includes('Mt Test')
  && fold.includes('id="ss-c1-ats-ack"') && fold.includes('Start sending automatically') && fold.includes(esc(SS.WORDS.repeater)), fold.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 500));
ok('…for this card\'s radio only, with the buttons calling this card\'s panel', !/ats-radio/.test(fold) && fold.includes(`SerialSend.at('c1').auto(`));
ok('…and nowhere to type an address in: only the safe ones are offered', !/type="number"[^>]*ats-addr/.test(fold) && (fold.match(/<option value="(\d+)"/g) || []).every(o => one.ids.includes(Number(o.match(/\d+/)[0]))));
ok('the repeater picked is kept on this device', JSON.parse(store['mn-serial-send']).x === 'x');
const cPanel = SS.at('c1');
cPanel.set('ack', true); cPanel.set('rounds', 1);
const sP = cPanel.start(one.ids[0], null);
await new Promise(r => setTimeout(r, 30));
SS.setX('c1', 'y');
ok('the addresses are kept from the first send, and the repeater cannot be changed mid-run', SS.planOf('c1').locked && J(SS.planOf('c1').ids) === J(one.ids) && SS.panel(conns.c1).includes('kept until you choose another repeater'));
ok('while a test runs the fold stays open and its heading says Stop is inside', /ssend-c1"[^>]* open/.test((SS.toggle('c1', false), SS.panel(conns.c1)))
  && /class="ssend-live"[^>]*>● A test is under way — Stop is inside/.test(SS.panel(conns.c1)) && SS.panel(conns.c1).includes('ats-now'));
SS.toggle('c1', true);
cPanel.stop(); await sP;
ok('each card has a panel of its own', SS.at('c2') !== cPanel && SS.at('c2').state.ack === false);
ok('a card following a PuTTY log says it cannot send', (SS.toggle('c3', true), /PuTTY holds the radio/.test(SS.panel({ id: 'c3', kind: 'quansheng', phase: 'follow', follow: {} }))));
ok('an odd connection id is refused, not written into the page', SS.panel({ id: 'c1\'"><x', kind: 'quansheng' }) === '' && SS.at('a\'b') === null);

// ── A station's route (station-path.js) ──────────────────────────────────────
console.log('\nA station\'s route\n');
const st2 = [
  { id: 'rA', name: 'Rptr A', roles: ['repeater'], hub_id: 'b', lat: -27, lon: 153, repeater: { rx_mhz: 151.5, tx_mhz: 151.5, pass_ranges: [{ low: 100, high: 199 }] } },
  { id: 'rB', name: 'Rptr B', roles: ['repeater'], hub_id: 'b', lat: -27.5, lon: 153, repeater: { rx_mhz: 151.5, tx_mhz: 152.0, pass_ranges: [{ low: 150, high: 249 }] } },
  { id: 'rFar', name: 'Far Rptr', roles: ['repeater'], hub_id: 'n', lat: -12, lon: 140, repeater: { pass_ranges: [{ low: 100, high: 299 }] } },
  { id: 'f', name: 'Creek AL', station_number: '540001', roles: ['field'], hub_id: 'b', lat: -27.2, lon: 153,
    sensors: [{ alert_id: 160, type: 'Rainfall' }, { alert_id: 161, type: 'Battery' }] },
  { id: 'g', name: 'Other Gauge', roles: ['field'], hub_id: 'b', sensors: [{ alert_id: 170, type: 'Battery' }] },
];
const ctx2 = vm.createContext({ console, Math, Number, String, Array, JSON, Object, Set, Map, Date, isFinite, window: {},
  state: { data: { stations: st2, hubs: [{ id: 'b', name: 'B' }, { id: 'n', name: 'N' }], radio_networks: [] } }, localStorage: { getItem: () => null, setItem() {} } });
vm.runInContext(fs.readFileSync(repo('address-space.js'), 'utf8') + '\n;this.AddressSpace = AddressSpace;', ctx2, { filename: 'address-space.js' });
vm.runInContext(fs.readFileSync(repo('station-path.js'), 'utf8') + '\n;this.StationPath = StationPath;', ctx2, { filename: 'station-path.js' });
const SPx = ctx2.StationPath, I2 = ctx2.AddressSpace.index();
const fSt = st2[3];
ok('found by its number, by an address it holds, by its name', SPx.find(st2, '540001')[0].st.id === 'f' && SPx.find(st2, '170')[0].st.id === 'g'
  && /holds ALERT address 170/.test(SPx.find(st2, '170')[0].why) && SPx.find(st2, 'creek')[0].st.id === 'f' && !SPx.find(st2, 'zzz').length);
ok('its addresses, each with what it reads; the battery picked out', J(SPx.sensorsOf(fSt).map(x => x.id)) === '[160,161]' && J(SPx.batteries(fSt)) === '[161]');
const r2 = SPx.route(I2, fSt, 161);
ok('the route: the repeaters near it that pass its address, nearest first; a far one in another hub is not on it', J(r2.reps.map(x => x.id)) === '["rA","rB"]', J(r2.reps.map(x => x.id)));
ok('stand-ins: the same two repeaters pass them, no station holds them, nearest the station\'s own first', J(SPx.standIns(I2, fSt, r2, 5)) === '[162,159,163,158,164]', J(SPx.standIns(I2, fSt, r2, 5)));
ok('an address only one of them passes is not a stand-in', !SPx.standIns(I2, fSt, r2, 100).some(a => a < 150 || a > 199));
const ck = SPx.check(I2, fSt, r2, 170);
ok('a typed address: who holds it, and that it takes the same route', ck.holders[0].name === 'Other Gauge' && !ck.holders[0].own && ck.same);
ok('…one only Rptr A passes is not the station\'s route, and says who passes it', !SPx.check(I2, fSt, r2, 120).same && J(SPx.check(I2, fSt, r2, 120).passers) === '["Rptr A"]');
ok('…the station\'s own battery is its own, and a battery', SPx.check(I2, fSt, r2, 161).battery && SPx.check(I2, fSt, r2, 161).holders[0].own);
ok('…and a number that is not an address is refused', /1 to 8191/.test(SPx.check(I2, fSt, r2, 9000).bad || ''));
const fq = SPx.freqs(r2);
ok('send on the first repeater\'s input', fq.send === 151.5 && !fq.split);
ok('a repeater that passes bursts on on another frequency is split: listen there, send on its input', SPx.freqs({ reps: [r2.reps[1]] }).split === true && SPx.freqs({ reps: [r2.reps[1]] }).back === 152);
const rq = SPx.recentQuery([160, 161], t0);
ok('the station\'s last day: bounded on received_at, its own addresses', rq.startsWith('reading?received_at=gte.' + encodeURIComponent(new Date(t0 - 86400000).toISOString())) && rq.includes('alert_id=in.(160,161)'));
const up = SPx.usualPaths([{ path: 'a/base1', received_at: '2026-11-30T01:00:00Z', dup_paths: ['b/base2'] }, { path: 'a/base1', received_at: '2026-11-30T02:00:00Z' }, { path: 'serial-monitor/x' }]);
ok('its usual paths, most used first, duplicates counted, a Serial Monitor last', up[0].path === 'a/base1' && up[0].n === 2 && up[1].path === 'b/base2' && up[2].local);

// ── The station test on the Serial Monitor (serial-send.js) ─────────────────
console.log('\nThe station test on the Serial Monitor\n');
vm.runInContext(fs.readFileSync(repo('station-path.js'), 'utf8') + '\n;this.StationPath = StationPath;', ctx, { filename: 'station-path.js' });
const sTx = [];
ctx.SerialRadio.transmit = async (rid, id, value) => { sTx.push({ id, value }); return { id, value, ms: 0 }; };
ctx.SerialRadio.applySetting = async (rid, name, v) => { ctx.__set = [rid, name, v]; };
ctx.dbSelect = async q => (/received_at=gte/.test(q) && /alert_id=in\.\(1030\)/.test(q) && !/value_raw/.test(q)
  ? [{ alert_id: 1030, received_at: new Date().toISOString(), path: 'mt-test/pi-base' }]
  : sTx.map(x => ({ alert_id: x.id, value_raw: x.value, received_at: new Date().toISOString(), path: 'mt-test/pi-base', dup_paths: [] })));
SS.toggle('c1', true);
SS.setMode('c1', 'station');
fold = SS.panel(conns.c1);
ok('By station: a box for the name, number or address', fold.includes('id="ss-c1-q"') && /aria-pressed="true"[^>]*>By station/.test(fold.replace(/\n\s*/g, ' ')) || fold.includes('By station'));
SS.find('c1', 'Gauge One');
await new Promise(r => setTimeout(r, 20));
const SPl = SS.planOf('c1');
ok('one match is chosen straight away; the route is the repeater that passes its address', SPl.sp.st.id === 'f1' && J(SPl.sp.r.reps.map(x => x.id)) === '["x"]', J(SPl.sp && SPl.sp.r.reps.map(x => x.id)));
ok('a stand-in on that route is chosen by default, and the repeater\'s own address follows for hop by hop', SPl.ids[0] === 1029 && SPl.ids.includes(1004) && /only Mt Test/.test(SPl.labels[1004]), J(SPl.ids));
fold = SS.panel(conns.c1);
const fT = fold.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('the page: the route table, the usual path from the last day, the address choice, the panel, hop by hop',
  /Mt Test/.test(fT) && /Usually arrives through \(1 reading/.test(fT) && /mt-test\/pi-base/.test(fT) && /Address to send/.test(fT) && /Send from the radio/.test(fT) && /Test hop by hop/.test(fT), fT.slice(0, 900));
ok('…no battery on record: that choice is offered but off', /no battery address on record/.test(fT) && /value="battery"[^>]* disabled/.test(fold));
ok('…every word has its meaning', Object.values(SS.WORDS).every(w => w.length > 40 && /\.$/.test(w) && fold.includes(esc(w))));
SS.setOwn('c1', '1030');
ok('your own address that is a real station\'s: nothing to send until you tick that you know', !SS.planOf('c1').ids && /show as a real reading/.test(SS.panel(conns.c1)));
SS.setOwnOk('c1', true);
ok('…ticked, it is the address sent', SS.planOf('c1').ids[0] === 1030);
SS.setUse('c1', 'standin');
cPanel.set('waitS', 30);
const hp = SS.hops('c1');
ok('hop by hop: the radio sends while the bar says which address of how many', /Testing hop by hop/.test(SS.panel(conns.c1)) && /Stop the hop-by-hop test/.test(SS.panel(conns.c1)));
await hp;
ok('…each address once, the route\'s first, then the repeater\'s, and each reached a base', J(sTx.slice(-2).map(x => x.id)) === '[1029,1004]'
  && cPanel.state.auto.log.length === 2 && cPanel.state.auto.log.every(g => g.state === 'confirmed') && /Mt Test/.test(cPanel.state.auto.log[1].label), J(cPanel.state.auto.log));
ok('…and the results say how many addresses got through', /2 of 2 addresses reached a base/.test(SS.panel(conns.c1)));

// ── Listen on the output, send on the input (TX TXF=, §7.6) ─────────────────
console.log('\nListen on the first repeater\'s output, send on its input\n');
let radioF = '150.0000';
const ssTx = [];
ctx.SerialRadio.radios = () => [{ id: 'c1', name: 'Bench V3', demo: false, freqMhz: radioF }];
ctx.SerialRadio.applySetting = async (rid, name, v) => { ctx.__set = [rid, name, v]; if (name === 'FREQ_MHZ') radioF = v; };
ctx.SerialRadio.transmit = async (rid, id, value, opts) => { ssTx.push(opts); return { id, value, ms: 0, freqMhz: '151.5000', rxMhz: '152.0000' }; };
stations[0].repeater.rx_mhz = 151.5; stations[0].repeater.tx_mhz = 152.0;
SS.setUse('c1', 'standin');
const pr = SS.pairOf(SS.planOf('c1'));
ok('the first repeater on the route: input 151.5, output 152, so split', pr && pr.input === 151.5 && pr.listen === 152 && pr.split, J(pr));
fold = SS.panel(conns.c1);
const fT2 = fold.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('the page says it sends on the input and listens on the output, with a button to listen there now',
  /Each burst goes out on 151\.5000 MHz , Mt Test's input/.test(fT2) && /listens on 152\.0000 MHz , its output/.test(fT2) && fold.includes('Listen on 152.0000 MHz now'), fT2.slice(0, 1200));
ctx.__set = null;
await SS.sendOn('c1', 'c1', 1029, 5);
ok('before the burst, SET FREQ_MHZ to the output; the burst on the input with TXF=', J(ctx.__set) === '["c1","FREQ_MHZ","152.0000"]'
  && ssTx.at(-1).txMhz === 151.5 && ssTx.at(-1).rxMhz === 152, J({ set: ctx.__set, opts: ssTx.at(-1) }));
ctx.__set = null;
await SS.sendOn('c1', 'c1', 1029, 6, { power: 'LOW2' });
ok('…already listening there: no SET; the power still goes with it', ctx.__set === null && ssTx.at(-1).power === 'LOW2' && ssTx.at(-1).txMhz === 151.5);
ok('…the page now says it is listening there', SS.panel(conns.c1).includes('✓ ready') && !SS.panel(conns.c1).includes('Listen on 152.0000 MHz now'));
stations[0].repeater.tx_mhz = 151.5;
SS.setUse('c1', 'standin');
await SS.sendOn('c1', 'c1', 1029, 7);
ok('input and output the same: listen there, and TXF= left off', radioF === '151.5000' && ssTx.at(-1).txMhz === undefined && ssTx.at(-1).rxMhz === 151.5, J(ssTx.at(-1)));
stations[0].repeater.tx_mhz = 152.0;
SS.setUse('c1', 'standin');
ctx.SerialRadio.transmit = async () => { throw Object.assign(new Error('ARGS'), { reason: 'ARGS' }); };
const oldFw = await SS.sendOn('c1', 'c1', 1029, 8).catch(e => e);
ok('firmware before TXF= (ERR,ARGS): told to update it', oldFw.reason === 'TXF' && /firmware/.test(oldFw.message));
ctx.SerialRadio.applySetting = async () => {};
radioF = '150.0000';
const n0 = ssTx.length;
const noTune = await SS.sendOn('c1', 'c1', 1029, 9).catch(e => e);
ok('the radio will not change frequency: nothing is sent, and it says why', noTune.reason === 'TUNE' && /listen on 152\.0000 MHz/.test(noTune.message) && ssTx.length === n0);
delete stations[0].repeater.rx_mhz; delete stations[0].repeater.tx_mhz;
SS.setUse('c1', 'standin');
ok('no input on record: the radio sends where it listens, as before', SS.pairOf(SS.planOf('c1')) === null);
SS.setMode('c1', 'repeater');
stations[0].repeater.rx_mhz = 151.5; stations[0].repeater.tx_mhz = 152.0;
const prR = SS.pairOf(SS.planOf('c1'));
ok('By repeater: the repeater under test is the first, its own input and output', prR && prR.input === 151.5 && prR.listen === 152 && prR.split, J(prR));
delete stations[0].repeater.rx_mhz; delete stations[0].repeater.tx_mhz;

console.log(`\n${failures ? 'FAIL' : 'PASS'} — ${passes} passed, ${failures} failed.`);
process.exit(failures ? 1 : 0);
