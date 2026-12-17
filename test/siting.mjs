// 📐 The flood station siting screen: worker/siting.js read against a stand-in
// for the State's services (test/lib/siting-fixture.mjs, never the network),
// and the PDF siting-report.js writes from it.
//
// Run: node siting.mjs (from test/), or npm run siting.

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as siting from '../worker/siting.js';
import { sitingFixture } from './lib/siting-fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = p => path.join(here, '..', p);
const J = v => JSON.stringify(v).slice(0, 300);
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? `\n       ${detail}` : ''}`); }
}

const BILWON = { lat: -16.8419, lon: 145.4433 };
const ALLOWED = new Set(['spatial-img.information.qld.gov.au', 'spatial-gis.information.qld.gov.au', 'api-elevation.fsdf.org.au']);

// ── 1. the screen ────────────────────────────────────────────────────────────
console.log('\nThe siting screen (worker/siting.js)\n');
const F = sitingFixture();
const site = await siting.sitingAt(BILWON.lat, BILWON.lon, { fetch: F.fetch });
const d = site.flood_depth_band;
ok('screening only, said on the answer and on the depth band', site.screening_only === true && d.screening_only === true && /Screening only/.test(d.caution));
ok('the pin: class 5 of 5, over 2.0 m, on the 40 m Barron model', d.at_pin.class === 5 && d.at_pin.band === 'over 2.0 m' && d.model.grid_m === 40 && /Barron/.test(d.model.location), J(d.at_pin));
ok('the ring around it: 8 points read, 40 m away', d.neighbourhood.points_read === 8 && d.neighbourhood.ring_m === 40, J(d.neighbourhood));
const st = site.flood_studies;
ok('the Bilwon study comes first, the pin inside its footprint, with its published documents only',
  st.status === 'ok' && st.studies[0].pin_inside_footprint && /Bilwon/.test(st.studies[0].name) && st.studies[0].documents.length === 2, J(st.studies[0]));
ok('…and its document links are FloodCheck addresses', st.studies[0].documents.every(x => /^https:\/\/floodcheck\.information\.qld\.gov\.au\//.test(x.url)), J(st.studies[0].documents));
ok('no contact names, emails or phones from the catalogue', !/NOT TO BE COPIED|not-to-be-copied|contact/i.test(JSON.stringify(site)));
ok('the nearest State gauge and the ground', site.state_gauges.gauges[0].id === '110003A' && site.ground.height_m_ahd === 411.94, J(site.state_gauges.gauges[0]));
ok('a gauge height is never called a depth at the pin', /not water depths or levels at the pin/.test(site.state_gauges.caution) && site.notes.some(n => /never a depth at the pin/.test(n)));
ok('what was not searched is said', site.not_searched.length >= 3 && site.not_searched.some(s => /council/i.test(s)));
ok('every request a GET to the three open services, nothing of the caller in it',
  F.requests.length > 0 && F.requests.every(r => r.method === 'GET' && ALLOWED.has(new URL(r.url).hostname)), J(F.requests.map(r => new URL(r.url).hostname)));
ok('no key, token or account in any request', F.requests.every(r => !/key=|token=|apikey|authorization/i.test(r.url + JSON.stringify(r.headers))));

const dry = await siting.sitingAt(BILWON.lat, BILWON.lon, { fetch: sitingFixture({ pinClass: null }).fetch });
ok('a pin outside the modelled extent: says the model may miss it, not that it is above flood',
  dry.flood_depth_band.at_pin.class === null && /does not show the pin is above flood/.test(dry.flood_depth_band.summary), dry.flood_depth_band.summary);
const none = await siting.sitingAt(BILWON.lat, BILWON.lon, { fetch: sitingFixture({ mapped: false }).fetch });
ok('no basin model: says nothing about whether it floods', /says nothing about whether it floods/.test(none.flood_depth_band.summary));
const out = await siting.sitingAt(-33.87, 151.21, { fetch: sitingFixture().fetch });
ok('outside Queensland: not applicable, nothing asked of the State', out.flood_depth_band.status === 'not applicable' && out.flood_studies.status === 'not applicable');
const down = await siting.sitingAt(BILWON.lat, BILWON.lon, { fetch: sitingFixture({ down: ['floodcheck', 'studies', 'gauges', 'ground'] }).fetch });
ok('every service down: each part says it could not be read, and the answer still comes',
  ['flood_depth_band', 'flood_studies', 'state_gauges', 'ground'].every(k => down[k].status === 'unavailable'), J(down.flood_depth_band));

// ── 2. the PDF ───────────────────────────────────────────────────────────────
console.log('\nThe siting report PDF (siting-report.js)\n');
const ctx = vm.createContext({ console, Date, Math, Number, String, Array, Object, JSON, RegExp, Uint8Array, Promise, Error });
vm.runInContext(fs.readFileSync(repo('pdf-doc.js'), 'utf8') + '\n;this.PdfDoc = PdfDoc;', ctx, { filename: 'pdf-doc.js' });
vm.runInContext(fs.readFileSync(repo('siting-report.js'), 'utf8') + '\n;this.SitingReport = SitingReport;', ctx, { filename: 'siting-report.js' });
const SR = ctx.SitingReport;

const rep = {
  id: 'bilwon_al', name: 'Bilwon Alert', station_number: '531036', proposed: false,
  position: { lat: BILWON.lat, lon: BILWON.lon, note: 'Flood-Net\'s register position for the station. Check it on site.' },
  caution: 'Screening only. The depth band is a regional, basin-scale model read on its own grid; it is not a depth at the pin.',
  ...site,
  station_flood_levels: {
    flood_classes: { status: 'ok', current: { minor_m: 6, moderate_m: 8, major_m: 10, as_at: '2024-01-01' }, current_m_ahd: null },
    ladder_m_ahd: { status: 'not recorded', levels: [] },
    flood_peaks: { status: 'ok', peaks: [{ date: '2019-02-03', height_m: 9.12 }, { date: '1977-03-01', height_m: 10.4 }], from_gauge: '110003A' },
    caution: 'Flood classes and peaks are heights on the gauge, not design levels and not depths at the pin.',
  },
  disclaimer: 'Flood-Net is not an official source of flood warnings.',
};
const NOW = Date.UTC(2026, 11, 17, 3, 30);
const toS = u8 => Array.from(u8, b => String.fromCharCode(b)).join('');
const plain = s => s.replace(/\)\s*Tj ET\s*BT[^(]*\(/g, ' ');   // the text runs, joined
const pdf = toS(SR.pdfBytes(rep, NOW, {}));
const text = plain(pdf);
const xrefAt = Number(pdf.match(/startxref\n(\d+)/)[1]);
const offs = pdf.slice(xrefAt).match(/^\d{10} 00000 n $/mg).map(l => Number(l.slice(0, 10)));
ok('a well-formed PDF: header, end, and every object where the table says',
  pdf.startsWith('%PDF-1.4') && pdf.trimEnd().endsWith('%%EOF') && offs.every((o, i) => pdf.slice(o).startsWith(`${i + 1} 0 obj`)));
const pages = Number((pdf.match(/\/Count (\d+)/) || [])[1]);
ok('at least two pages: the note, then the appendix of maps and records', pages >= 2, String(pages));
ok('the title, as the sample has it', pdf.includes('(531036 - Bilwon Alert Flood Siting Assessment)') && pdf.includes('(TECHNICAL NOTE)'));
ok('screening only on every page\'s foot', (pdf.match(/screening only, for field inspection, not installation approval/g) || []).length === pages);
ok('the depth band tile: over 2.0 m, class 5 of 5 on a 40 m grid', pdf.includes('(over 2.0 m)') && /class 5 of 5 on a 40 m grid/.test(text));
ok('the design checks, the sample\'s first among them', pdf.includes('Retain for field inspection, not installation approval.') && /common datum/.test(text) && /scour/.test(text) && /debris/.test(text));
ok('the peaks table and its caption: heights on the gauge, not depths at the point',
  pdf.includes('(2019-02-03)') && pdf.includes('(9.12 m)') && /not flood depths or water levels in AHD at the assessment point/.test(text));
ok('the flood study and its document links', pdf.includes('(Bilwon') && /floodcheck\.information\.qld\.gov\.au/.test(text));
ok('what was not searched', /Not searched/.test(text) && /council/i.test(text));
ok('no contact details in the PDF', !/NOT TO BE COPIED|not-to-be-copied/i.test(pdf));
ok('no maps given: three ruled boxes saying so, no images', (pdf.match(/\(Map not available\)/g) || []).length === 3 && !pdf.includes('/DCTDecode'));
const J1 = { bytes: new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9]), w: 8, h: 8 };
const withMaps = toS(SR.pdfBytes(rep, NOW, { logo: J1, imagery: J1, ground: { ...J1, min_m: 400.2, max_m: 432.9 }, depth: { ...J1, legend: [{ label: '0.0 - 0.5 m', rgb: '#a6d8f0' }] } }));
ok('maps given: four images (the logo and A1 to A3), the ground range and the legend',
  (withMaps.match(/\/Subtype \/Image/g) || []).length === 4 && /400\.2 m/.test(plain(withMaps)) && withMaps.includes('(0.0 - 0.5 m)'));
const failed = toS(SR.pdfBytes(rep, NOW, { imagery: { why: 'Not drawn: it took too long.' } }));
ok('a map that failed says why', /Not drawn: it took too long/.test(plain(failed)));

const pdfDown = plain(toS(SR.pdfBytes({ ...rep, ...down }, NOW, {})));
ok('services down: the PDF is still made, and says which did not answer', /did not answer/.test(pdfDown) && /Not available/.test(pdfDown));
const pt = toS(SR.pdfBytes({ caution: 'Screening only.', ...site, query: { lat: -16.8, lon: 145.4 } }, NOW, {}));
ok('a bare point (no station): titled by its position', pt.includes('(-16.80000, 145.40000 Flood Siting Assessment)'));
ok('the file name: floodnet-siting-report-<number>-<name>-<date>.pdf', SR.fileName(rep, NOW) === 'floodnet-siting-report-531036-bilwon-alert-2026-12-17.pdf', SR.fileName(rep, NOW));

// ── 3. the maps' addresses and the pill ──────────────────────────────────────
console.log('\nThe maps and the pill\n');
const box = SR.boxAround(BILWON.lat, BILWON.lon);
const side = (box.north - box.south) * 111320;
ok('each map is about 1 km a side, centred on the pin', Math.abs(side - 1000) < 1 && Math.abs((box.west + box.east) / 2 - BILWON.lon) < 1e-9);
const urls = [SR.imgUrl(box, 640), SR.demUrl(box, 200), SR.depthUrl(box, 640)];
ok('the three map requests go to the State\'s open image services only, with no key', urls.every(u => new URL(u).hostname === 'spatial-img.information.qld.gov.au' && !/key|token/i.test(u)), J(urls));
ok('A3 is FloodCheck\'s depth layer, transparent, to lay over the imagery', /BasinOnePercentAEP\/MapServer\/export/.test(urls[2]) && /transparent=true/.test(urls[2]) && /layers=show:0/.test(urls[2]));
ok('no pill for a station with no position', SR.pillHtml({ id: 'x', lat: null, lon: null }) === '');
const pill = SR.pillHtml({ id: 'bilwon_al', lat: BILWON.lat, lon: BILWON.lon });
ok('the pill: a button that makes the report, saying screening only on hover', /SitingReport\.download\('bilwon_al', this\)/.test(pill) && /Screening only/.test(pill) && /Siting report/.test(pill), pill);

// ── 4. wired in ──────────────────────────────────────────────────────────────
const idx = fs.readFileSync(repo('index.html'), 'utf8'), app = fs.readFileSync(repo('app.js'), 'utf8');
ok('index.html loads it after fade-report.js, with the stamp', /fade-report\.js\?v=[^"]+"><\/script>[\s\S]*?siting-report\.js\?v=/.test(idx));
ok('the station card offers it in its Records group', /SitingReport\.pillHtml\(s\)/.test(app));

console.log(`\n${fail ? 'FAIL' : 'PASS'} ${pass} checks${fail ? `, ${fail} failed` : ''}`);
process.exit(fail ? 1 : 0);
