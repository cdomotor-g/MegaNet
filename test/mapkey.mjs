// map-key.js, the 🔑 key over the Stations map, in a bare Node VM.
//
//   In view   MapKey.count: the pins inside the bounds only, by kind, with the
//             filter's matches, proposed and decommissioned counted; a pin
//             with no position is skipped; no bounds counts every pin.
//   The card  MapKey.cardHtml: the number in view (one / many / none), the
//             legend it is handed, ✕ and Full legend, and the words fold.
//
// Run:  npm run mapkey
//       npm run mapkey -- -v    also print what passed

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { REPO_ROOT } from './lib/paths.mjs';

const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
let failures = 0, passes = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passes++; if (VERBOSE) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`); return; }
  failures++;
  console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`);
};

const read = f => fs.readFileSync(path.join(REPO_ROOT, f), 'utf8');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ctx = { console, Math, JSON, Number, String, Array, Object, Map, Set, setTimeout, clearTimeout,
              localStorage: { getItem: () => null, setItem() {} }, esc,
              termHtml: (t, m) => m ? `<span class="term" title="${esc(m)}">${esc(t)}</span>` : esc(t) };
vm.createContext(ctx);
const MK = vm.runInContext(`${read('map-key.js')}\n;MapKey`, ctx, { filename: 'map-key.js' });

const roleOf = s => s.roles.includes('base') ? 'base' : s.roles.includes('repeater') ? 'repeater' : 'field';
const box = { contains: ([lat, lon]) => lat <= -26 && lat >= -28 && lon >= 151 && lon <= 153 };
const pin = (lat, lon, roles, extra = {}, m = {}) => ({ mnStation: { lat, lon, roles, ...extra }, ...m });

// ── in view ─────────────────────────────────────────────────────────────────
{
  const markers = [
    pin(-27, 152, ['field'], {}, { mnSymbol: { triangle: true, outline: '#f00', outlineDash: null } }),
    pin(-27, 152.1, ['field'], { proposed: true }),
    pin(-27.2, 152.2, ['repeater'], {}, { mnHit: true, mnSymbol: { manual: true, outline: '#f0f', outlineDash: '4,3' } }),
    pin(-26.5, 151.5, ['repeater', 'base'], { decommissioned: true }),
    pin(-20, 145, ['repeater'], {}, { mnSymbol: { tm: true } }),   // out of view
    pin(NaN, 152, ['field']),                    // no position
    { mnStation: null },
  ];
  const v = MK.count(markers, box, roleOf);
  ok('in view: only the pins inside the bounds', v.total === 4, JSON.stringify(v));
  ok('in view: counted by kind', v.roles.field === 2 && v.roles.repeater === 1 && v.roles.base === 1, JSON.stringify(v.roles));
  ok('in view: a kind with nothing in view is absent', !('satcom' in v.roles));
  ok('in view: filter matches, proposed, decommissioned', v.hit === 1 && v.proposed === 1 && v.decom === 1, JSON.stringify(v));
  ok('in view: the shapes and colours pins in view wear', v.sym.triangle === 1 && v.sym.manual === 1
    && v.sym.forecast === 1 && v.sym.information === 1 && !v.sym.tm, JSON.stringify(v.sym));
  const all = MK.count(markers, null, roleOf);
  ok('no bounds: every pin with a position', all.total === 5, JSON.stringify(all));
  const none = MK.count([], box, roleOf);
  ok('nothing: zero and no kinds', none.total === 0 && !Object.keys(none.roles).length);
}

// ── the card ────────────────────────────────────────────────────────────────
{
  const html = MK.cardHtml('<p id="legend-here">L</p>', { total: 3 });
  ok('card: says how many are in view', html.includes('3 stations in view'));
  ok('card: carries the legend it is handed', html.includes('id="legend-here"'));
  ok('card: a close button', /data-key-act="close"/.test(html) && /aria-label="Close the key"/.test(html));
  ok('card: Full legend opens the side panel', /data-key-act="full"/.test(html));
  ok('card: the words fold, readable without hover', html.includes('What the words mean') && html.includes('<strong>In view</strong>'));
  ok('card: "in view" carries its meaning on hover', /class="term" title="Only what is on screen/.test(html));
  ok('card: one station', MK.cardHtml('', { total: 1 }).includes('1 station in view'));
  ok('card: none', MK.cardHtml('', { total: 0 }).includes('No stations in view'));
  ok('card: says Flood-Net, never the old name', !/MegaNet/.test(html));
}

console.log(failures ? `\nmapkey: ${failures} failed, ${passes} passed` : `mapkey: all ${passes} passed`);
process.exit(failures ? 1 : 0);
