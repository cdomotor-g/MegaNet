// 📜 ACMA licences (map-acma.js), held to what it claims.
//
// On the committed register copy (data/acma-station-licences.json) and the
// committed stations, with no network beyond the site itself:
//
//   0. the panel    a pane of the side panel, opened with a real click on 📜
//                   in its strip, in Tools straight after ⚖️; the register's
//                   date and counts said; every marked word with a meaning,
//                   and the same words in a fold.
//   1. the links    ACMA's licence document address built the way ACMA
//                   builds it (the owner's own example, to the character).
//   2. the map      Draw puts a circle round every point-to-multipoint base
//                   and a line on every point-to-point link, of the ticked
//                   holders only; the filters cut what is drawn.
//   3. the states   every transmitting station is in exactly one state, and
//                   each state is what the file says: a current transmitter
//                   within 500 m, inside a circle, or neither — worked out
//                   again here from the file, apart from the module.
//   4. the search   a station by its number answers with its state; a
//                   licence by its number zooms to it and lists its entries
//                   with ACMA's document; a frequency finds its licences.
//   5. coverage     a ring on every transmitting station, the counts, the
//                   stations with none and what would cover each, the CSVs.
//   6. the card     "ACMA licences near here" on a station's card: the
//                   verdict the panel gives, the nearest licences with their
//                   documents, the words in a fold, and Show on the map.
//   7. the guide    not legal advice, said first; every source a link to
//                   legislation.gov.au or acma.gov.au.
//   8. the rail     live while something is on; 🧹 Clear the selection takes
//                   all of it off.
//   9. coverage     the Licence coverage view (19 Nov 2026): every station in
//      view         one of three bands that rest on its state; the bubbles
//                   wear them zoomed out and hold back the rings inside;
//                   point-to-point ovals; low-power licences' 2 km circles;
//                   same-frequency overlaps worked out again from the file;
//                   Check a spot; 🗺️ Map views turning it all on and off.
//
//   npm run acmamap          (or: node acma-map.mjs)
//   npm run acmamap -- -v    also print what passed

import { readFileSync } from 'node:fs';
import { startServer } from './lib/server.mjs';
import { launchBrowser } from './lib/browser.mjs';
import { applyNetworkPolicy } from './lib/network.mjs';
import { pressDock, reachDock } from './lib/dock-press.mjs';

const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const LOAD_TIMEOUT = Number(process.env.SMOKE_LOAD_TIMEOUT || 60_000);

let failures = 0, passes = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { passes++; if (VERBOSE) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`); return; }
  failures++;
  console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`);
};
const J = v => JSON.stringify(v);

const FILE = JSON.parse(readFileSync(new URL('../data/acma-station-licences.json', import.meta.url), 'utf8'));

const server  = await startServer();
const browser = await launchBrowser();
const errors  = [];

const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true });
const page = await context.newPage();
await applyNetworkPolicy(page, server.origin);
page.on('pageerror', e => errors.push(String(e)));
await page.goto(server.url(), { waitUntil: 'load', timeout: LOAD_TIMEOUT });
await page.waitForFunction(() => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations),
  null, { timeout: LOAD_TIMEOUT });
await page.evaluate(() => { try { localStorage.removeItem('mn-acma-lic-v1'); } catch (_) { /* none */ } });
await page.evaluate(() => switchTab('stations'));
await page.waitForFunction(() => !!state.map && state.mapMarkers.length > 0, null, { timeout: LOAD_TIMEOUT });
await page.waitForFunction(() => !state.map._animatingZoom, null, { timeout: LOAD_TIMEOUT });

await pressDock(page, 'map-acma');
await page.waitForFunction(() => MapAcma.loaded(), null, { timeout: LOAD_TIMEOUT });
await page.waitForTimeout(400);

// ── 0. the panel ─────────────────────────────────────────────────────────────
console.log('\nThe panel');

const panel = await page.evaluate(() => {
  const wrap = document.querySelector('.mn-mapctl[data-panel="acma"]');
  const strip = [...document.querySelectorAll('#help-panel .dock-strip button')];
  const at = sel => strip.findIndex(b => b.matches(sel));
  const body = wrap && wrap.querySelector('.mn-mapctl-body');
  return {
    present: !!wrap, docked: !!wrap && !!wrap.closest('#help-panel .dock-pane'),
    shown: !!(body && body.getClientRects().length), showing: dockShowing(),
    title: wrap && wrap.querySelector('.mn-mapctl-title')?.textContent,
    group: strip.find(b => b.dataset.dock === 'map-acma')?.closest('.dock-group')?.dataset.group,
    // Last in 📻 Radio's list since the rail went by job, after the comparison.
    job: dockJobOf('map-acma'), radio: dockJobKeys('radio'),
    status: (document.getElementById('acmalic-status')?.textContent || '').replace(/\s+/g, ' '),
    words: document.querySelectorAll('.lic-panel > .bestrep-words dt').length,
    terms: [...document.querySelectorAll('.lic-panel .term, .lic-panel .term-chip')].map(e => [e.textContent.trim(), (e.getAttribute('title') || '').length]),
    tours: ['acma-search', 'acma-show', 'acma-cover', 'acma-guide'].map(t => !!document.querySelector(`.lic-panel [data-tour="${t}"]`)),
    live: MapAcma.live(), summary: MapAcma.summary(),
  };
});
ok('📜 ACMA licences is a pane of the side panel, open from its button in the strip',
   panel.present && panel.docked && panel.shown && panel.showing === 'map-acma' && panel.title === 'ACMA licences', J({ ...panel, terms: 0, summary: 0 }));
ok('…in Radio\'s list, straight after the repeater comparison', panel.job === 'radio'
   && panel.radio.indexOf('map-acma') === panel.radio.indexOf('map-repcompare') + 1, J(panel));
ok('it says how many licences of how many holders, and the day the register copy was made',
   panel.status.includes(`${FILE.licences.length} licences of ${FILE.holders.length} holders`) && /\d{1,2} [A-Z][a-z]{2} \d{4}/.test(panel.status), panel.status);
ok('the register copy read is the committed one, whole',
   panel.summary.licences === FILE.licences.length && panel.summary.holders.length === FILE.holders.length
   && panel.summary.asAt === FILE.meta.source_date, J({ n: panel.summary.licences, at: panel.summary.asAt }));
ok('nothing is drawn, and the rail is not lit, until something is asked for', !panel.live && !panel.summary.show && !panel.summary.cover, J(panel.live));
ok('every marked word has a meaning of a sentence or more', panel.terms.length >= 8 && panel.terms.every(t => t[1] >= 40),
   J(panel.terms.filter(t => t[1] < 40)));
ok('the words of the panel are listed in a fold, a dozen or more', panel.words >= 12, String(panel.words));
ok('each part of the panel carries its tour hook', panel.tours.every(Boolean), J(panel.tours));

// ── 1. the links ─────────────────────────────────────────────────────────────
console.log('\nACMA’s own pages');

const links = await page.evaluate(() => ['1463975/1', '433505/1', '10053639/1', '17942/1', '1620447/2', 'nonsense'].map(n => MapAcma.pdfUrl(n)));
ok('a licence’s document is at the address ACMA gives it — the owner’s example, to the character',
   links[0] === 'https://backend.acma.gov.au/rrl/v1/licences/pdf?blobUrl=https%3A%2F%2Fcdn.acma.gov.au%2Frrl%2Flicences%2F1%2F463%2F1463975%2F1.pdf&licenceNumber=1463975-1.pdf', links[0]);
ok('…for a six-figure number, a middle part under 100, a five-figure number and a second issue alike',
   links[1].includes(encodeURIComponent('/rrl/licences/0/433/433505/1.pdf')) && links[2].includes(encodeURIComponent('/rrl/licences/10/53/10053639/1.pdf'))
   && links[3].includes(encodeURIComponent('/rrl/licences/0/17/17942/1.pdf')) && links[4].includes(encodeURIComponent('/rrl/licences/1/620/1620447/2.pdf'))
   && links[4].endsWith('licenceNumber=1620447-2.pdf'), J(links.slice(1, 5)));
ok('…and nothing for what is not a licence number', links[5] === '', links[5]);

// ── 2. the map ───────────────────────────────────────────────────────────────
console.log('\nThe licences on the map');

// What the file says should be drawn, worked out here.
const kindOf = l => (/multipoint/i.test(l[2]) ? 'pmp' : 'ptp');
const devsOf = i => FILE.devices.filter(d => d[0] === i);
const txSitesOf = i => [...new Set(devsOf(i).filter(d => d[2] === 'T').map(d => d[1]))];
const expectCircles = FILE.licences.reduce((n, l, i) => n + (kindOf(l) === 'pmp' ? txSitesOf(i).length : 0), 0);
// A low-power licence — every transmitter 8.3 W EIRP or less, no service area of
// its own in its conditions — gets a second, 2 km circle at each transmitter.
const stated = l => l[7].some(c => /service area of (\d+(?:\.\d+)?)\s*km/i.test(FILE.conditions[c]));
const lowOf = (l, i) => { const e = Math.max(0, ...devsOf(i).filter(d => d[2] === 'T').map(d => Number(d[7]) || 0)); return kindOf(l) === 'pmp' && e > 0 && e <= 8.3 + 1e-6; };
const lowCircles = FILE.licences.reduce((n, l, i) => n + (lowOf(l, i) && !stated(l) ? txSitesOf(i).length : 0), 0);
const allSites = new Set(FILE.devices.map(d => d[1])).size;

await page.click('#acmalic-show');
await page.waitForTimeout(600);
const drawn = await page.evaluate(() => {
  let circles = 0, lines = 0, rings = 0;
  state.map.eachLayer(l => {
    if (l.options && l.options.pane === 'mnAcmaLicArea') { if (l instanceof L.Circle) circles++; else if (l instanceof L.Polyline) lines++; }
    if (l.options && l.options.pane === 'mnAcmaLicSite' && l instanceof L.CircleMarker) rings++;
  });
  const ptp = MapAcma.licences().map(n => MapAcma.licence(n)).filter(l => l.kind === 'ptp');
  return { circles, lines, rings, low: MapAcma.drawn().low, ovals: MapAcma.drawn().ovals, links: ptp.reduce((n, l) => n + l.links.length, 0), ptp: ptp.length, ptpNoLink: ptp.filter(l => !l.links.length).length,
    live: MapAcma.live(), legend: (document.querySelector('.mn-mapctl[data-panel="legend"]')?.textContent || '').includes('ACMA licences'),
    shown: (document.getElementById('acmalic-shown')?.textContent || '').replace(/\s+/g, ' ') };
});
ok('Draw puts a circle round every point-to-multipoint base in the file, and a 2 km one inside each low-power licence’s',
   drawn.circles === expectCircles + lowCircles && expectCircles > 100 && drawn.low === lowCircles && lowCircles > 0, J({ drawn: drawn.circles, expectCircles, lowCircles, low: drawn.low }));
ok('…an oval round both ends of every point-to-point link, the link down its middle, both ends from the file',
   drawn.links > 0 && drawn.lines === 2 * drawn.links && drawn.ovals === drawn.links && drawn.ptpNoLink === 0, J(drawn));
ok('…and a ring to press at every licensed site', drawn.rings === allSites, J({ rings: drawn.rings, allSites }));
ok('the rail is lit and the legend says what the shapes mean', drawn.live && drawn.legend, J({ live: drawn.live, legend: drawn.legend }));
ok('the panel says a circle is the service area ACMA plans on, which a station must be inside to be covered', /service area — the ground ACMA plans the licence to serve, which a station must be inside to be covered/.test(drawn.shown), drawn.shown);

// Hovering the ground inside a circle lists the licence — every licence whose area the cursor is in.
const areaHov = await page.evaluate(() => {
  const c = MapAcma.core(), l = c.D.lics.find(x => x.kind === 'pmp' && x.txSites.length && c.standing(x) !== 'lapsed'), site = l.txSites[0];
  state.map.setView([site.lat, site.lon], 11, { animate: false });
  const pt = state.map.latLngToContainerPoint([site.lat, site.lon]);
  const r = state.map.getContainer().getBoundingClientRect();
  const all = MapAcma.licencesAt(site.lat + 0.002, site.lon + 0.002, x => c.standing(x) !== 'lapsed').map(h => h.l.no);
  return { no: l.no, all, x: r.left + pt.x + 30, y: r.top + pt.y + 30 };
});
await page.waitForTimeout(400);
await page.mouse.move(areaHov.x - 40, areaHov.y - 40);
await page.mouse.move(areaHov.x, areaHov.y, { steps: 4 });
await page.waitForTimeout(500);
const tip = await page.evaluate(() => (document.querySelector('.lic-cover-tip') || {}).textContent || '');
ok('hovering inside a circle names the licences that cover that ground', /cover(s)? this spot/.test(tip) && (tip.includes(areaHov.no) || areaHov.all.length > 6), tip.slice(0, 200));
await page.mouse.move(5, 5);
await page.waitForTimeout(400);

// The What's here card lists the licences over the picked point, above the land section.
const here = await page.evaluate(async () => {
  const c = MapAcma.core(), l = c.D.lics.find(x => x.kind === 'pmp' && x.txSites.length && c.standing(x) !== 'lapsed'), site = l.txSites[0];
  MapHere.arm(true); MapHere.pick(site.lat + 0.002, site.lon + 0.002);
  await new Promise(r => setTimeout(r, 600));
  const card = document.getElementById('here-card');
  const a = document.getElementById('mn-here-acma'), land = card && card.querySelector('[data-mn-land]');
  return { no: l.no, text: a ? a.textContent.replace(/\s+/g, ' ') : '', above: !!(a && land && (a.compareDocumentPosition(land) & Node.DOCUMENT_POSITION_FOLLOWING)) };
});
ok('the What’s here card lists the licences over the point, above the land section', /ACMA licensing/.test(here.text) && here.text.includes(here.no) && here.above, here.text.slice(0, 200));

const bureauPmp = FILE.licences.reduce((n, l, i) => n + (FILE.holders[l[5]][4] === 'bureau' && kindOf(l) === 'pmp' ? txSitesOf(i).length * (lowOf(l, i) && !stated(l) ? 2 : 1) : 0), 0);
await page.locator('#acmalic-classes input[type="checkbox"]').first().click();
await page.waitForTimeout(400);
const noBureau = await page.evaluate(() => { let c = 0; state.map.eachLayer(l => { if (l.options && l.options.pane === 'mnAcmaLicArea' && l instanceof L.Circle) c++; }); return c; });
ok('unticking the Bureau takes exactly its circles off', noBureau === expectCircles + lowCircles - bureauPmp, J({ noBureau, expectCircles, bureauPmp }));
await page.locator('#acmalic-classes input[type="checkbox"]').first().click();
await page.selectOption('#acmalic-standing', 'soon');
await page.waitForTimeout(400);
const soon = await page.evaluate(() => ({ s: MapAcma.summary(), all: MapAcma.licences().map(n => MapAcma.licence(n)).filter(l => l.standing === 'soon').length }));
ok('Status: expiring shows only the licences within 90 days of expiry', soon.s.shown === soon.all && soon.s.shown === soon.s.soon, J({ shown: soon.s.shown, all: soon.all }));
await page.selectOption('#acmalic-standing', 'all');
await page.waitForTimeout(300);

// ── 3. the states ────────────────────────────────────────────────────────────
console.log('\nA station’s licensing state');

const st = await page.evaluate(() => {
  const located = s => s.lat != null && s.lon != null && s.lat !== '' && s.lon !== '';
  const tx = s => !!s.repeater || (s.roles || []).includes('repeater') || stationAlertIds(s).length > 0;
  const rows = state.data.stations.filter(s => located(s) && tx(s)).map(s => {
    const a = MapAcma.assess(s.id);
    return { id: s.id, lat: Number(s.lat), lon: Number(s.lon), state: a.state, chans: a.chans, site: a.site[0] || null, area: a.area[0] || null, nearest: a.nearest,
      beyond: a.beyond[0] || null, relay: a.relay };
  });
  const quiet = state.data.stations.filter(s => located(s) && !tx(s));
  return { rows, counts: MapAcma.counts(), quiet: quiet.length, quietStates: [...new Set(quiet.slice(0, 300).map(s => MapAcma.stateOf(s).state))],
    nopos: state.data.stations.filter(s => !located(s)).length };
});
const tally = s => st.rows.filter(r => r.state === s).length;
ok('every transmitting station is in exactly one of four states, and the counts are theirs',
   st.counts.site === tally('site') && st.counts.area === tally('area') && st.counts.beyond === tally('beyond') && st.counts.none === tally('none')
   && st.counts.site + st.counts.area + st.counts.beyond + st.counts.none === st.rows.length, J(st.counts));
ok('a station with no ALERT address that is not a repeater is “not a transmitter”, never “none found”',
   st.counts.na === st.quiet && st.quietStates.length === 1 && st.quietStates[0] === 'na' && st.counts.nopos === st.nopos, J({ na: st.counts.na, quiet: st.quiet, s: st.quietStates }));

// The same answer from the file alone: haversine, 500 m, 30 km, in force, on its channel.
const hav = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742.0176 * Math.asin(Math.sqrt(x)); };
const today = new Date().toISOString().slice(0, 10);
const lic = FILE.licences.map((l, i) => {
  const conds = l[7].map(c => FILE.conditions[c]);
  const m = conds.map(c => /service area of (\d+(?:\.\d+)?)\s*km/i.exec(c)).find(Boolean);
  const tx = devsOf(i).filter(d => d[2] === 'T');
  return { no: l[0], kind: kindOf(l), current: /^granted/i.test(l[1]) && l[4] >= today, R: m ? Number(m[1]) : 30,
    f: [...new Set(tx.map(d => d[3]))], sites: [...new Set(tx.map(d => d[1]))].map(s => FILE.sites[s]) };
});
const mine = r => {
  let site = false, area = false;
  for (const l of lic) {
    if (!l.current) continue;
    if (r.chans.length && l.f.length && !l.f.some(f => r.chans.some(c => Math.abs(f - c) < 0.002))) continue;
    const km = Math.min(...l.sites.map(s => hav(r.lat, r.lon, s[2], s[3])));
    if (km <= 0.5) site = true; else if (l.kind === 'pmp' && km <= l.R) area = true;
  }
  return site ? 'site' : area ? 'area' : 'none';
};
// "Beyond a licence's area" is "none" as far as the file alone can say: what
// lifts it is a repeater that carries the station, which the file knows
// nothing of. That half is held just below, against the stations themselves.
const wrong = st.rows.filter(r => mine(r) !== (r.state === 'beyond' ? 'none' : r.state));
ok(`all ${st.rows.length} are what the file says, worked out again here apart from the module`, wrong.length === 0,
   J(wrong.slice(0, 5).map(r => [r.id, r.state, mine(r)])));
const far = await page.evaluate(rows => rows.map(r => {
  const via = state.data.stations.find(x => String(x.id) === String(r.via));
  const C = Frequencies.carriersOf(state.data.stations.find(x => String(x.id) === String(r.id)));
  const c = C && via ? C.all.find(x => x.r === via) : null;
  const lic = MapAcma.licence(r.no);
  const site = lic ? lic.sites.find(q => lic.txSites.includes(q.id) && acmaHaversineKm(q.lat, q.lon, Number(via.lat), Number(via.lon)) <= 0.5) : null;
  return { id: r.id, repeater: !!via && (!!via.repeater || (via.roles || []).includes('repeater')), carries: !!c, inRange: !!c && c.km <= C.maxKm,
    atBase: !!site, current: !!lic && lic.standing !== 'lapsed', pmp: !!lic && lic.kind === 'pmp' };
}), st.rows.filter(r => r.state === 'beyond').map(r => ({ id: r.id, via: r.beyond.via, no: r.beyond.no })));
ok('“beyond a licence’s area” rests on a repeater that carries the station, within the Max TX distance, standing at a point-to-multipoint base in force',
   far.length > 20 && far.every(f => f.repeater && f.carries && f.inRange && f.atBase && f.current && f.pmp), J(far.filter(f => !(f.repeater && f.carries && f.inRange && f.atBase && f.current && f.pmp)).slice(0, 4)));
ok('…is further out than that licence’s radius, and is never said of a repeater',
   st.rows.filter(r => r.state === 'beyond').every(r => r.beyond.gap > 0 && r.beyond.txKm > r.beyond.radius && !r.relay), '');
ok('“licence at the site” rests on a transmitter within 500 m; “inside a licence’s area” on a point-to-multipoint base within its radius',
   st.rows.filter(r => r.state === 'site').every(r => r.site && r.site.txKm <= 0.5)
   && st.rows.filter(r => r.state === 'area').every(r => r.area && r.area.kind === 'pmp' && r.area.txKm > 0.5 && r.area.txKm <= 30.0001), '');
ok('“none found” names the nearest licence that would cover it, and a gap above nothing',
   st.rows.filter(r => r.state === 'none' && r.nearest).every(r => r.nearest.gap > 0 && r.nearest.kind === 'pmp')
   && st.rows.filter(r => r.state === 'none' && r.nearest).length > 0, '');
const quietBase = await page.evaluate(() => {
  const b = state.data.stations.find(s => (s.roles || []).includes('base') && !(s.roles || []).includes('repeater') && !s.repeater && stationAlertIds(s).length === 0 && s.lat != null);
  return b ? { state: MapAcma.stateOf(b).state, verdict: MapAcma.verdict(b.id) } : null;
});
ok('a base station only receives: not a transmitter, and its verdict says so',
   !!quietBase && quietBase.state === 'na' && /base stations only receive/.test(quietBase.verdict) && !/Flood-Net’s/.test(quietBase.verdict) && /nothing here to license/.test(quietBase.verdict), J(quietBase));
ok('there are stations in each state to look at', tally('site') > 20 && tally('area') > 100 && tally('beyond') > 20 && tally('none') > 10, J(st.counts));

const atSite = st.rows.find(r => r.state === 'site'), inArea = st.rows.find(r => r.state === 'area'), none = st.rows.find(r => r.state === 'none' && r.nearest);
const beyondRow = st.rows.find(r => r.state === 'beyond'), relayRow = st.rows.find(r => r.state === 'area' && r.relay);
const verdicts = await page.evaluate(ids => ids.map(id => (id == null ? '' : MapAcma.verdict(id))), [atSite.id, inArea.id, none.id, beyondRow.id, relayRow ? relayRow.id : null]);
ok('the verdict of a licensed site names the licence', verdicts[0].startsWith('Licensed at this site:') && verdicts[0].includes(atSite.site.no), verdicts[0]);
ok('…of a station inside a circle says no licence names the site, which licence covers it, and that the circle is a planning radius or the licence’s own',
   /^No licence names this site/.test(verdicts[1]) && verdicts[1].includes(inArea.area.no) && /(service area ACMA plans such a licence on|service area written on that licence)/.test(verdicts[1]), verdicts[1]);
ok('…of a station beyond a circle names the repeater it reports through and that licence, and says it needs a licence of its own (ACMA)',
   /outside every licence’s area on its channel/.test(verdicts[3]) && verdicts[3].includes(beyondRow.beyond.no) && /ACMA confirmed in December 2026/.test(verdicts[3])
   && /it needs a licence of its own/.test(verdicts[3]) && !/still covers it/.test(verdicts[3]), verdicts[3]);
ok('…and of a repeater inside a circle says a circle covers it only as a fill-in, and that it normally needs its own licence',
   !relayRow || (/it is a repeater/.test(verdicts[4]) && /only as a fill-in/.test(verdicts[4]) && /needs a licence naming its own site/.test(verdicts[4])), verdicts[4]);
ok('…and where none was found it never says unlicensed as a fact',
   /^No licence found for this site in the register copy of/.test(verdicts[2]) && /not the same as unlicensed/.test(verdicts[2])
   && verdicts[2].includes(none.nearest.no) && !/\bis unlicensed\b/i.test(verdicts[2]), verdicts[2]);

// The radius is a setting: a smaller circle covers fewer.
await page.fill('#acmalic-radius', '10');
await page.locator('#acmalic-radius').dispatchEvent('change');
await page.waitForTimeout(500);
const small = await page.evaluate(() => MapAcma.counts());
ok('a 10 km radius leaves the licensed sites as they were and puts fewer stations inside a circle',
   small.site === st.counts.site && small.area < st.counts.area && small.none > st.counts.none, J(small));
await page.fill('#acmalic-radius', '30');
await page.locator('#acmalic-radius').dispatchEvent('change');
await page.waitForTimeout(500);

// ── 4. the search ────────────────────────────────────────────────────────────
console.log('\nThe search');

const stn = await page.evaluate(id => { const s = state.data.stations.find(x => x.id === id); return { id: s.id, name: s.name, number: s.station_number }; }, atSite.id);
await page.fill('#acmalic-find', String(stn.number || stn.name));
await page.waitForTimeout(300);
const hit = page.locator('#acmalic-hits .lic-hit', { hasText: stn.name }).first();
ok('a station typed by its number is offered with its licensing state beside it',
   await hit.count() === 1 && /Licence at the site/.test(await hit.textContent()), await page.locator('#acmalic-hits').textContent());
await hit.click();
await page.waitForFunction(id => { const p = MapAcma.summary().picked; return p && p.type === 'station' && String(p.id) === String(id); }, stn.id, { timeout: 10_000 });
await page.waitForTimeout(600);
const pickedSt = await page.evaluate(() => {
  const el = document.getElementById('acmalic-picked');
  return { text: (el?.textContent || '').replace(/\s+/g, ' '), state: el?.querySelector('.lic-verdict')?.dataset.licState,
    rows: el?.querySelectorAll('.lic-near').length, pdf: [...(el?.querySelectorAll('.lic-links a') || [])].map(a => a.href) };
});
ok('picking it puts its verdict and the licences near it in the panel, each with ACMA’s document',
   pickedSt.state === 'site' && pickedSt.text.includes(atSite.site.no) && pickedSt.rows >= 1
   && pickedSt.pdf.length >= 1 && pickedSt.pdf.every(h => h.startsWith('https://backend.acma.gov.au/rrl/v1/licences/pdf?blobUrl=')), J({ ...pickedSt, text: pickedSt.text.slice(0, 200) }));

const ptpNo = FILE.licences.find(l => kindOf(l) === 'ptp')[0];
await page.fill('#acmalic-find', ptpNo.split('/')[0]);
await page.waitForTimeout(300);
await page.locator('#acmalic-hits .lic-hit', { hasText: ptpNo }).first().click();
await page.waitForFunction(no => { const p = MapAcma.summary().picked; return p && p.type === 'licence' && p.id === no; }, ptpNo, { timeout: 10_000 });
await page.waitForTimeout(800);
const pickedLic = await page.evaluate(no => {
  const el = document.getElementById('acmalic-picked'), l = MapAcma.licence(no), b = state.map.getBounds();
  return { text: (el?.textContent || '').replace(/\s+/g, ' '), devs: el?.querySelectorAll('.lic-devs li').length,
    links: [...(el?.querySelectorAll('.lic-links a') || [])].map(a => a.href), pdf: MapAcma.pdfUrl(no),
    inView: l.sites.every(s => b.contains([s.lat, s.lon])), ends: l.sites.length, link: l.links.length };
}, ptpNo);
ok('a licence typed by its number is found, and picking it zooms the map to both ends of the link',
   pickedLic.inView && pickedLic.ends >= 2 && pickedLic.link >= 1, J({ inView: pickedLic.inView, ends: pickedLic.ends }));
ok('…and lists what it transmits and receives, where, with ACMA’s licence document and the register',
   pickedLic.devs >= 2 && /Transmits at/.test(pickedLic.text) && /Receives at/.test(pickedLic.text) && pickedLic.links[0] === pickedLic.pdf
   && pickedLic.links.some(h => h.startsWith('https://www.acma.gov.au/register-radiocommunication-licences-rrl')), J({ devs: pickedLic.devs, links: pickedLic.links }));

await page.fill('#acmalic-find', '151.95');
await page.waitForTimeout(300);
const freq = await page.evaluate(() => [...document.querySelectorAll('#acmalic-hits .lic-hit')].map(b => b.textContent.replace(/\s+/g, ' ')));
ok('a frequency finds the licences on it', freq.length >= 1 && freq.every(t => /151\.95/.test(t)), J(freq.slice(0, 3)));
await page.fill('#acmalic-find', 'zzz-no-such-thing');
await page.waitForTimeout(200);
ok('and nothing matching says what can be typed', /Nothing matches/.test(await page.locator('#acmalic-hits').textContent()), '');
await page.fill('#acmalic-find', '');

// ── 5. coverage ──────────────────────────────────────────────────────────────
console.log('\nWhich stations are licensed');

await page.evaluate(() => MapAcma.unpick());
await page.click('#acmalic-cover');
await page.waitForTimeout(800);
const cov = await page.evaluate(() => {
  let rings = 0;
  state.map.eachLayer(l => { if (l.options && l.options.pane === 'mnAcmaLicCover' && l instanceof L.CircleMarker) rings++; });
  const n = k => Number(document.querySelector(`#acmalic-counts li[data-state="${k}"] strong`)?.textContent);
  const csv = MapAcma.stationsCsv().trim().split('\n'), lcsv = MapAcma.licencesCsv().trim().split('\n');
  return { rings, held: MapAcma.drawn().held, shown: { site: n('site'), area: n('area'), beyond: n('beyond'), none: n('none'), na: n('na') }, counts: MapAcma.counts(),
    beyondSummary: (document.querySelector('#acmalic-beyond > summary')?.textContent || '').trim(),
    beyondRows: document.querySelectorAll('#acmalic-beyond-table tbody tr').length,
    csvBeyond: csv.filter(l => l.includes(',Beyond a licence’s area,')).length,
    noneSummary: (document.querySelector('#acmalic-none > summary')?.textContent || '').trim(),
    noneRows: document.querySelectorAll('#acmalic-none-table tbody tr').length,
    owners: document.querySelectorAll('#acmalic-owners tbody tr').length,
    csvHead: csv.find(l => l.startsWith('station_id')), csvRows: csv.filter(l => !l.startsWith('#') && !l.startsWith('station_id')).length,
    csvNone: csv.filter(l => l.includes(',None found,')).length, csvSays: csv[2],
    lcsvRows: lcsv.filter(l => !l.startsWith('#') && !l.startsWith('licence,')).length, n: MapAcma.summary().licences };
});
ok('a ring on every transmitting station not inside one of the map’s bubbles, and no other', cov.rings + cov.held === st.rows.length, J({ rings: cov.rings, held: cov.held, tx: st.rows.length }));
ok('the counts on the panel are the counts', cov.shown.site === cov.counts.site && cov.shown.area === cov.counts.area
   && cov.shown.beyond === cov.counts.beyond && cov.shown.none === cov.counts.none && cov.shown.na === cov.counts.na, J(cov.shown));
ok('the stations beyond a licence’s area are listed, each with the repeater it reports through',
   cov.beyondSummary.startsWith(`${cov.counts.beyond} station`) && cov.beyondRows === Math.min(cov.counts.beyond, 150), J({ s: cov.beyondSummary, rows: cov.beyondRows }));
ok('the stations with none found are listed, with what would cover each',
   cov.noneSummary.startsWith(`${cov.counts.none} station`) && cov.noneRows === Math.min(cov.counts.none, 150), J({ s: cov.noneSummary, rows: cov.noneRows }));
ok('there is a line for every holder with licences', cov.owners === FILE.holders.length, String(cov.owners));
ok('the stations CSV has a line for every transmitting station, its state in words, and the caution at its head',
   cov.csvRows === st.rows.length && cov.csvNone === cov.counts.none && cov.csvBeyond === cov.counts.beyond && /not the same as unlicensed/.test(cov.csvSays)
   && /station_number.*state.*licence.*gap_km.*reports_through/.test(cov.csvHead), J({ rows: cov.csvRows, none: cov.csvNone, beyond: cov.csvBeyond }));
ok('the licences CSV has a line for every licence', cov.lcsvRows === cov.n, J({ rows: cov.lcsvRows, n: cov.n }));

const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15_000 }), page.click('#acmalic-save')]);
ok('Save stations CSV saves a file named floodnet-…', /^floodnet-acma-licensing-stations-\d{4}-\d{2}-\d{2}\.csv$/.test(download.suggestedFilename()), download.suggestedFilename());

await page.click('#acmalic-none > summary');
await page.selectOption('#acmalic-none-sort', 'name');
await page.waitForTimeout(300);
// None found, by owner: every none-found station counted once, split by how
// far outside a circle it is; an owner's row narrows the list to its stations.
const byOwner = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('#acmalic-none-owner-table tbody tr')].map(tr => [...tr.children].map(td => td.textContent.trim()));
  const n = v => (v === '—' ? 0 : Number(v));
  return { rows, total: rows.reduce((s, r) => s + n(r[1]), 0), split: rows.every(r => n(r[1]) === n(r[2]) + n(r[3]) + n(r[4])) };
});
if (process.env.ACMA_PRINT) console.log(JSON.stringify(byOwner.rows));
ok('none found is also listed by owner: every such station once, split into just past a circle, well outside, and no base on its channel',
   byOwner.rows.length > 0 && byOwner.total === cov.counts.none && byOwner.split, J({ total: byOwner.total, none: cov.counts.none }));
await page.evaluate(() => document.querySelector('#acmalic-none-owner-table tbody tr').click());
const narrowed = await page.evaluate(() => ({ n: document.querySelectorAll('#acmalic-none-table tbody tr').length,
  owners: [...new Set([...document.querySelectorAll('#acmalic-none-table tbody tr td:nth-child(2)')].map(td => td.textContent.trim()))] }));
ok('clicking an owner lists only its stations', narrowed.owners.length === 1 && narrowed.n > 0, J(narrowed));
await page.evaluate(() => MapAcma.set('noneOwner', ''));
const sorted = await page.evaluate(() => [...document.querySelectorAll('#acmalic-none-table tbody tr td:first-child')].slice(0, 30).map(td => td.firstChild.textContent.trim()));
ok('the list sorts by name when asked', sorted.every((n, i) => i === 0 || sorted[i - 1].localeCompare(n) <= 0), J(sorted.slice(0, 5)));

// ── 6. the card ──────────────────────────────────────────────────────────────
console.log('\nThe station card');

await page.evaluate(() => MapAcma.clear());
await page.evaluate(id => showStationCard(id), inArea.id);
await page.waitForFunction(id => { const el = document.getElementById(`mn-lic-card-${id}`); return el && el.querySelector('.lic-verdict[data-lic-state]'); }, inArea.id, { timeout: 15_000 });
const card = await page.evaluate(id => {
  const el = document.getElementById(`mn-lic-card-${id}`);
  const group = el.closest('[data-grp]');
  return { tour: el.dataset.tour, group: group ? group.dataset.grp : '',
    state: el.querySelector('.lic-verdict').dataset.licState, verdict: el.querySelector('.lic-verdict').textContent.replace(/\s+/g, ' '),
    mine: MapAcma.verdict(id), rows: [...el.querySelectorAll('.lic-near-list > .lic-near')].map(li => li.textContent.replace(/\s+/g, ' ')),
    kms: [...el.querySelectorAll('ul.lic-near-list:not(details ul) .lic-km')].map(e => e.textContent),
    pdf: [...el.querySelectorAll('.lic-near .lic-links a')].map(a => a.href), words: el.querySelectorAll('.lic-words dt').length,
    caution: /not legal advice/.test(el.querySelector('.lic-words').textContent), head: el.querySelector('.stn-card-rhs-head').textContent.trim(),
    terms: [...el.querySelectorAll('.term, .term-chip')].every(e => (e.getAttribute('title') || '').length >= 40) };
}, inArea.id);
ok('a station’s card has “ACMA licences near here” under Radio, with its tour hook', card.head === 'ACMA licences near here' && card.tour === 'card-licences' && /radio/i.test(card.group), J({ head: card.head, group: card.group }));
ok('it leads with the same verdict the tool gives', card.state === 'area' && card.verdict.includes(card.mine), card.verdict.slice(0, 200));
ok('then the nearest licences, nearest first, each with its distance, holder, type, frequency and ACMA’s document',
   card.rows.length >= 2 && card.rows.every(r => /(km|m) [NSEW]/.test(r) && /(PMP|PTP)/.test(r) && /MHz/.test(r))
   && card.pdf.length === card.rows.length && card.pdf.every(h => h.startsWith('https://backend.acma.gov.au/rrl/v1/licences/pdf?blobUrl=')), J(card.rows.slice(0, 2)));
ok('its words are on hover and in a fold, with the caution', card.terms && card.words >= 10 && card.caution, J({ words: card.words }));

await page.evaluate(id => document.querySelector(`#mn-lic-card-${CSS.escape(String(id))} .lic-foot button`).click(), inArea.id);
await page.waitForFunction(id => { const p = MapAcma.summary().picked; return p && p.type === 'station' && String(p.id) === String(id); }, inArea.id, { timeout: 10_000 });
await page.waitForTimeout(600);
const handed = await page.evaluate(() => ({ showing: dockShowing(), drawn: MapAcma.drawn(), live: MapAcma.live() }));
ok('Show on the map opens the tool on that station, with the licence it rests on drawn', handed.showing === 'map-acma' && handed.drawn.areas >= 1 && handed.live, J(handed));

// ── 7. the guide ─────────────────────────────────────────────────────────────
console.log('\nThe guide');

const guide = await page.evaluate(() => {
  const g = document.getElementById('acmalic-guide');
  return { first: g.querySelector('.lic-disclaimer')?.textContent.replace(/\s+/g, ' ') || '', secs: [...g.querySelectorAll('.lic-guide-sec')].map(d => d.dataset.guide),
    srcs: [...g.querySelectorAll('a')].map(a => a.href), dated: [...g.querySelectorAll('.lic-sources li')].map(li => li.textContent.replace(/\s+/g, ' ')),
    cites: g.querySelectorAll('button.ld-cite').length,
    text: g.textContent.replace(/\s+/g, ' ') };
});
ok('the guide says first that it is a guide, not legal advice, and to check with ACMA', /guide, not legal advice/.test(guide.first) && /check with ACMA/.test(guide.first), guide.first);
ok('it covers why, the types, how far a licence reaches, power, what a site should hold, renewal and reading the register',
   ['why', 'types', 'reach', 'power', 'site', 'renew', 'read', 'sources'].every(k => guide.secs.includes(k)), J(guide.secs));
ok('every claim’s source is a link to the Federal Register of Legislation or to ACMA',
   guide.srcs.length >= 25 && guide.srcs.every(h => /^https:\/\/www\.(legislation|acma)\.gov\.au\//.test(h)), J(guide.srcs.filter(h => !/^https:\/\/www\.(legislation|acma)\.gov\.au\//.test(h))));
ok('…and each is listed once more with its date', guide.dated.length >= 12 && guide.dated.every(t => /(20\d\d)/.test(t)), J(guide.dated.slice(0, 2)));
ok('it answers the 30 km question: beyond it a gauge needs its own licence (ACMA), the law’s words and the licence state no distance, 30 km is ACMA’s planning rule',
   /needs a licence of its own/.test(guide.text) && /ACMA confirmed in December 2026/.test(guide.text) && /The law’s words set no distance/.test(guide.text) && /The licence states no distance/.test(guide.text) && /30 km is ACMA’s planning rule/.test(guide.text)
   && /Every base station only receives/.test(guide.text) && !/base that transmits/i.test(guide.text)
   && /All stations must be contained within the service area/.test(guide.text) && /100 mW EIRP/.test(guide.text), '');
ok('…with a way to read each rule in the saved document, and the label a transmitter at a shared site must carry',
   guide.cites >= 5 && /frequency assignment number and the words “Do Not\s+Remove”/.test(guide.text), J({ cites: guide.cites }));

// ── 7b. the label, and the way to the lesson ─────────────────────────────────
console.log('\nThe transmitter label, and the Knowledge base');

const label = await page.evaluate(id => {
  const a = MapAcma.assess(id), lic = MapAcma.licence(a.site[0].no);
  MapAcma.pickLicence(lic.no, { stay: true });
  return { note: a.label, fans: lic.fans };
}, atSite.id);
await page.waitForTimeout(500);
label.detail = await page.evaluate(() => (document.getElementById('acmalic-picked')?.textContent || '').replace(/\s+/g, ' '));
const fanInFile = FILE.devices.filter(d => d[2] === 'T' && d[13]).length, txInFile = FILE.devices.filter(d => d[2] === 'T').length;
ok('the register copy carries every transmitter’s frequency assignment number', fanInFile === txInFile && txInFile > 400 && /^\d{6,10}$/.test(FILE.devices.find(d => d[2] === 'T')[13]), J({ fanInFile, txInFile }));
ok('a licensed site over 2 W EIRP is told the label its transmitter must carry at a shared site, with the number',
   label.fans.length >= 1 && (label.note === '' || (label.note.includes(label.fans[0]) && /Do Not Remove/.test(label.note))), label.note);
ok('a picked licence lists each transmitter’s frequency assignment number', label.fans.every(f => label.detail.includes(f)), label.detail.slice(0, 200));
await page.evaluate(() => MapAcma.unpick());

// ── 9. the Licence coverage view ─────────────────────────────────────────────
console.log('\nThe Licence coverage view');

await page.evaluate(() => { MapAcma.clear(); MapAcma.unpick(); });
await page.evaluate(() => MapViews.apply('licensing'));
await page.waitForTimeout(1200);
const view = await page.evaluate(() => {
  const s = MapAcma.summary();
  const tx = state.data.stations.filter(x => x.lat != null && x.lat !== '' && (!!x.repeater || (x.roles || []).includes('repeater') || stationAlertIds(x).length > 0));
  const rows = tx.map(x => ({ id: x.id, a: MapAcma.stateOf(x).state, b: MapAcma.band(x.id), relay: !!x.repeater || (x.roles || []).includes('repeater') }));
  return { active: MapViews.active(), on: state.mapLicensing, show: s.show, cover: s.cover, bands: MapAcma.bands(), counts: MapAcma.counts(), rows,
    view: MapViews.VIEWS.find(v => v.id === 'licensing'), legend: (document.querySelector('.mn-mapctl[data-panel="legend"]')?.textContent || '').replace(/\s+/g, ' '),
    chips: [...document.querySelectorAll('#acmalic-bands li[data-band] .term')].map(e => !!e.getAttribute('title')) };
});
ok('the Licence coverage view is one of the technicians’ views, and pressing it turns the circles and the rings on',
   view.view && view.view.group === 'tech' && view.active === 'licensing' && view.on === true && view.show && view.cover, J({ active: view.active, on: view.on }));
ok('every transmitting station is in one band, and the bands add up to the states',
   view.rows.every(r => r.b && ['covered', 'unsure', 'none'].includes(r.b.band))
   && view.bands.covered + view.bands.unsure + view.bands.none === view.rows.length && view.bands.na === view.counts.na
   && view.bands.none === view.counts.none + view.counts.beyond, J({ bands: view.bands, counts: view.counts }));
ok('…covered rests on a licence at the site or a circle, uncertain on a repeater in another’s circle or a low-power licence’s wider circle, not covered on none found or beyond',
   view.rows.every(r => (r.b.band === 'covered' ? ['site', 'area'].includes(r.a) && !(r.a === 'area' && r.relay)
     : r.b.band === 'unsure' ? (r.a === 'area' && ['relay', 'lowpower'].includes(r.b.why))
     : r.a === 'none' || (r.a === 'beyond' && r.b.why === 'beyond'))) && view.rows.filter(r => r.a === 'area' && r.relay).every(r => r.b.why === 'relay'),
   J(view.rows.filter(r => !r.b).slice(0, 3)));
ok('…the band words carry their meanings, and the legend says the colours', view.chips.length === 4 && view.chips.every(Boolean)
   && /Licensing — a ring on every transmitting station/.test(view.legend) && /bubbles take the same colours/.test(view.legend), view.legend.slice(0, 200));

// Zoomed out, with the bubbles on: they wear the bands, and the rings inside them are held back.
await page.evaluate(() => { MapCluster.setOn(true); MapCluster.setHow('worst'); state.map.setView([-27.5, 152.8], 8, { animate: false }); });
await page.waitForTimeout(1200);
const bub = await page.evaluate(() => {
  const st = MapCluster._state();
  const colours = { covered: cssVar('--lic-site', '#2e7d32'), unsure: cssVar('--lic-unsure', '#e08a00'), none: cssVar('--lic-none', '#c62828'), na: cssVar('--muted', '#888888') };
  const rank = ['na', 'covered', 'unsure', 'none'];
  const bad = st.bubbles.filter(b => {
    const bands = b.ids.map(id => (MapAcma.band(id) || { band: 'na' }).band);
    const tx = bands.filter(x => x !== 'na');
    const worst = tx.length ? tx.reduce((a, c) => (rank.indexOf(c) > rank.indexOf(a) ? c : a)) : 'na';
    return String(b.fill).toLowerCase() !== String(colours[worst]).toLowerCase();
  });
  const tipped = [...document.querySelectorAll('.leaflet-tooltip')].length;
  return { n: st.bubbles.length, bad: bad.length, held: MapAcma.drawn().held, rings: MapAcma.drawn().rings, clustered: st.clustered, sample: bad.slice(0, 2) };
});
ok('zoomed out, every bubble wears the worst band among its stations', bub.n > 5 && bub.bad === 0, J({ n: bub.n, bad: bub.bad, sample: bub.sample }));
ok('…and the rings of the stations inside a bubble are held back, the rest drawn', bub.held > 0 && bub.rings + bub.held === view.rows.length, J({ held: bub.held, rings: bub.rings }));
await page.evaluate(() => MapAcma.set('colourBy', 'state'));
await page.waitForTimeout(600);
const byState = await page.evaluate(() => {
  const st = MapCluster._state();
  const c = { site: cssVar('--lic-site', '#2e7d32'), area: cssVar('--lic-area', '#0277bd'), beyond: cssVar('--lic-beyond', '#a56a00'), none: cssVar('--lic-none', '#c62828'), na: cssVar('--muted', '#888888') };
  return { fills: [...new Set(st.bubbles.map(b => String(b.fill).toLowerCase()))], allowed: Object.values(c).map(x => String(x).toLowerCase()) };
});
ok('Colour by: each licensing state puts the bubbles in the four states’ colours', byState.fills.every(f => byState.allowed.includes(f)), J(byState));
await page.evaluate(() => { MapAcma.set('colourBy', 'band'); MapCluster.setOn(false); });
await page.waitForTimeout(400);

// Same-frequency overlaps, worked out again here from the file.
await page.evaluate(() => MapAcmaCheck.set('laps', true));
await page.waitForTimeout(800);
const lap = await page.evaluate(() => ({ which: MapAcmaCheck.which(), list: MapAcmaCheck.overlaps(), drawn: MapAcmaCheck.drawn().laps,
  rows: document.querySelectorAll('#acmachk-lap-table tbody tr').length, live: MapAcma.live() }));
{
  const cur = new Set(lic.filter(l => l.current && l.kind === 'pmp').map(l => l.no));
  const txs = [];
  FILE.licences.forEach((l, i) => {
    if (!cur.has(l[0])) return;
    const L0 = lic[i];
    for (const si of txSitesOf(i)) txs.push({ no: l[0], h: l[5], si, s: FILE.sites[si], R: L0.R, f: L0.f });
  });
  const want = new Set();
  const all = new Set();
  for (let i = 0; i < txs.length; i++) for (let j = i + 1; j < txs.length; j++) {
    const a = txs[i], b = txs[j];
    if (a.si === b.si) continue;
    const f = a.f.find(x => b.f.some(y => Math.abs(x - y) < 0.002));
    if (f == null) continue;
    const d = hav(a.s[2], a.s[3], b.s[2], b.s[3]);
    if (d <= 0.2 || d >= a.R + b.R) continue;
    all.add([a.s[0], b.s[0]].sort().join('|') + '|' + f.toFixed(4));
    if (a.h === b.h) continue;
    want.add([a.s[0], b.s[0]].sort().join('|') + '|' + f.toFixed(4));
  }
  const got = new Set(lap.list.map(o => [o.aSite, o.bSite].sort().join('|') + '|' + o.f.toFixed(4)));
  ok(`the ${want.size} same-frequency overlaps between two holders’ transmitters are the file’s, worked out again here`,
     lap.which === 'other' && want.size > 0 && got.size === want.size && [...want].every(k => got.has(k)), J({ want: want.size, got: got.size }));
  const every = await page.evaluate(() => { MapAcmaCheck.set('which', 'all'); const n = MapAcmaCheck.overlaps().length; MapAcmaCheck.set('which', 'other'); return n; });
  ok(`…and Every overlap is all ${all.size} of them, one holder’s own included`, every === all.size && all.size > want.size, J({ every, all: all.size }));
}
ok('…each shaded on the map and listed deepest first', lap.drawn === lap.list.length && lap.rows === Math.min(80, lap.list.length)
   && lap.list.every((o, i) => i === 0 || lap.list[i - 1].depth >= o.depth) && lap.live, J({ drawn: lap.drawn, rows: lap.rows }));

// Check a spot: next to a licensed point-to-multipoint transmitter, and in the desert.
const pmpSite = (() => { const i = FILE.licences.findIndex((l, k) => kindOf(l) === 'pmp' && lic[k].current && !lowOf(l, k)); return FILE.sites[txSitesOf(i)[0]]; })();
const spots = await page.evaluate(([lat, lon]) => {
  MapAcmaCheck.spotAt(lat + 0.05, lon + 0.05);
  const near = MapAcmaCheck.spot();
  const box = (document.getElementById('acmachk-spot')?.textContent || '').replace(/\s+/g, ' ');
  const pin = MapAcmaCheck.drawn().spot;
  MapAcmaCheck.spotAt(-24.5, 133.5);
  const far = MapAcmaCheck.spot();
  return { near, box, pin, far };
}, [pmpSite[2], pmpSite[3]]);
ok('Check a spot: a few km from a licensed repeater is covered, inside its circle, and says so',
   spots.near && spots.near.band === 'covered' && spots.near.inside.length > 0 && /^Covered/.test(spots.box.replace(/^\s*Covered\s*/, 'Covered ')) && spots.pin >= 2,
   J({ band: spots.near && spots.near.band, box: spots.box.slice(0, 160), pin: spots.pin }));
ok('…and in the middle of the desert is none found, with the nearest circle and how far past it',
   spots.far && spots.far.band === 'none' && spots.far.inside.length === 0 && spots.far.nearest && spots.far.nearest.gap > 100 && /^None found/.test(spots.far.text), J(spots.far && spots.far.text));
await page.evaluate(() => MapAcmaCheck.clear());

// The hover: a station's licensing under its name, a bubble's by band, none found first.
await page.evaluate(() => MapViews.apply('licensing'));
await page.waitForTimeout(800);
const hov = await page.evaluate(() => {
  const tx = state.data.stations.filter(x => x.lat != null && x.lat !== '');
  const pick = b => tx.find(x => (MapAcma.band(x.id) || {}).band === b);
  const council = tx.find(x => { const r = MapAcma.band(x.id); return r && r.cls === 'council' && r.band !== 'none'; });
  const base = tx.find(x => (x.roles || []).includes('base') && !(x.roles || []).includes('repeater') && !x.repeater && stationAlertIds(x).length === 0);
  const h = x => (x ? MapAcma.hoverHtml(x) : '');
  // A real hover on a covered pin, through app.js's own handler.
  const cov = pick('covered');
  const m = state.mapMarkers.find(k => k.mnStation && String(k.mnStation.id) === String(cov.id));
  let tipText = '';
  if (m) { onStationPinOver({ target: m }); const t = document.querySelector('.leaflet-tooltip.mn-pin-lic'); tipText = t ? t.textContent.replace(/\s+/g, ' ') : ''; clearStationPinHover(); }
  const list = tx.slice(0, 400);
  const tip = MapAcma.clusterTipHtml(list, { how: 'worst' });
  const d = document.createElement('div'); d.innerHTML = tip;
  return { covered: h(cov), none: h(pick('none')), unsure: h(pick('unsure')), base: h(base), council: h(council), tipText, name: cov.name,
    lines: [...d.querySelectorAll('.lic-tip-line')].map(e => ({ t: e.textContent.trim(), dot: e.style.getPropertyValue('--dot') })),
    tagged: !!d.querySelector('.lic-other-tag') };
});
ok('hovering a station in the view says its band and the licence it rests on, under its name',
   /Covered/.test(hov.covered) && /\d+\/\d+/.test(hov.covered) && hov.tipText.startsWith(hov.name) && /Covered/.test(hov.tipText),
   J({ tip: hov.tipText.slice(0, 120) }));
ok('…not covered names the nearest licence, uncertain says why, a base station that it only receives',
   /Not covered/.test(hov.none) && /Uncertain/.test(hov.unsure) && /only receives/.test(hov.base), J({ none: hov.none.slice(0, 160), base: hov.base.slice(0, 120) }));
ok('…and a station under a council’s licence says it is not the Bureau’s', /Council licence — not the Bureau’s/.test(hov.council), hov.council.slice(0, 200));
ok('a bubble’s hover lists its stations a line per band in the band’s colour, none found first and not a transmitter last',
   hov.lines.length >= 3 && /not covered/i.test(hov.lines[0].t) && /not a transmitter/.test(hov.lines[hov.lines.length - 1].t)
   && hov.lines.every(l => !!l.dot) && hov.tagged, J(hov.lines));

// The Views section's linked boxes: the tool's holder classes, both ways.
const linked = await page.evaluate(async () => {
  const box = document.getElementById('mv-lic-council');
  if (!box) return { box: false };
  box.click();
  await new Promise(r => setTimeout(r, 400));
  const off = MapAcma.summary().cls.council;
  const tool = document.querySelector('#acmalic-classes input[onchange*="cls:council"]');
  const toolOff = tool ? tool.checked : null;
  MapAcma.set('cls:council', true);
  await new Promise(r => setTimeout(r, 400));
  return { box: true, off, toolOff, back: !!(document.getElementById('mv-lic-council') || {}).checked, legend: !!document.querySelector('.mv-lic legend .term') };
});
ok('the Views section shows whose licences are drawn, and its boxes and the tool’s are the same switch',
   linked.box && linked.off === false && linked.toolOff !== true && linked.back && linked.legend, J(linked));

// A Bureau address's first landing: the Bureau's licences only, then whatever was ticked.
const bom = await page.evaluate(async () => {
  const real = Auth.email;
  Auth.email = () => 'someone@bom.gov.au';
  MapViews.apply('radio'); MapAcma._resetPrefs();
  MapViews.apply('licensing');
  await new Promise(r => setTimeout(r, 500));
  const first = MapAcma.summary().cls;
  MapAcma.set('cls:council', true);
  MapViews.apply('radio'); MapViews.apply('licensing');
  await new Promise(r => setTimeout(r, 500));
  const again = MapAcma.summary().cls;
  Auth.email = () => 'someone@example.com';
  MapViews.apply('radio'); MapAcma._resetPrefs(); MapViews.apply('licensing');
  await new Promise(r => setTimeout(r, 500));
  const outside = MapAcma.summary().cls;
  Auth.email = real;
  return { first, again, outside };
});
ok('signed in with a Bureau address, the first Licence coverage view shows only the Bureau’s licences',
   bom.first.bureau && !bom.first.council && !bom.first.other, J(bom.first));
ok('…a council ticked back on is remembered the next time', bom.again.bureau && bom.again.council && !bom.again.other, J(bom.again));
ok('…and anybody else starts with every holder', bom.outside.bureau && bom.outside.council && bom.outside.other, J(bom.outside));

// Another view puts it all away again.
await page.evaluate(() => MapViews.apply('radio'));
await page.waitForTimeout(800);
const offAgain = await page.evaluate(() => ({ on: state.mapLicensing, s: MapAcma.summary(), rings: MapAcma.drawn().rings }));
ok('pressing another view turns the licence coverage off', offAgain.on === false && !offAgain.s.show && !offAgain.s.cover && offAgain.rings === 0, J(offAgain));

// ── 8. the rail, and clearing ────────────────────────────────────────────────
console.log('\nThe rail and Clear the selection');

await page.evaluate(() => { MapAcma.set('show', true); MapAcma.set('cover', true); });
await page.click('#help-panel .dock-tab[data-dock="stations"]').catch(() => {});
await page.waitForTimeout(300);
const rail = await page.evaluate(() => ({ live: MapAcma.live(), tool: typeof dockToolLive === 'function' ? dockToolLive('map-acma') : null }));
ok('with its pane put away the tool still says it has something on', rail.live && rail.tool !== false, J(rail));
await page.evaluate(() => clearStationsMapMarks());
await page.waitForTimeout(300);
const gone = await page.evaluate(() => {
  let shapes = 0;
  state.map.eachLayer(l => { if (l instanceof L.Path && ['mnAcmaLicArea', 'mnAcmaLicSite', 'mnAcmaLicCover'].includes(l.options.pane)) shapes++; });
  return { live: MapAcma.live(), s: MapAcma.summary(), shapes };
});
ok('Clear the selection takes the licences, the rings and the picked station off the map',
   !gone.live && !gone.s.show && !gone.s.cover && gone.s.picked === null && gone.shapes === 0, J({ live: gone.live, shapes: gone.shapes }));
ok('…and leaves the holders and the radius as they were set', gone.s.radius === 30 && gone.s.holders.every(h => h.on), J(gone.s.radius));

await page.evaluate(() => MapAcma.learn('km30'));
await page.waitForTimeout(500);
const lesson = await page.evaluate(() => ({ tab: state.tab || (document.querySelector('.tab-btn.active') || {}).dataset?.tab, page: !!document.getElementById('rlc-page'),
  at: document.activeElement ? document.activeElement.id : '' }));
ok('What the rules say opens the Knowledge base’s Radio Licensing lesson at the 30 km question', lesson.page && lesson.at === 'rlc-km30-h', J(lesson));

ok('no page errors', errors.length === 0, errors.join(' | '));

await browser.close();
await server.close();
console.log(`\n${failures ? 'FAIL' : 'PASS'} — ${passes} passed, ${failures} failed.`);
process.exit(failures ? 1 : 0);
