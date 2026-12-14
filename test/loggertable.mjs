// A data logger's table of ERT-A2 output, read by its headings (December 2026).
//
// A Campbell CR300 on a field rig's ERT-A2 wrote a TOA5 table, one row per
// reading, and the ERT-A2 tab reads it the way it reads a PuTTY log. These
// hold logger-table.js and alert2.js's parseTable to that, and pdf-doc.js to
// writing a file a PDF reader will open:
//
//   * the TOA5 sample's headings map to the fields they are, its logger
//     program's own columns are kept as extras, and its rows go back into
//     frames — the three readings of one frame together, a copy heard again
//     as a frame of its own;
//   * the bytes decode to the address and value the logger wrote;
//   * the same table under other headings, in another order, comma or tab,
//     without a TOA5 line, reads to the same readings — and with no heading
//     the record bytes, the time and the RSSI are found by their values;
//   * a choice in Columns read wins over the guess;
//   * a table with no bytes is rebuilt from its ID and value columns;
//   * an ALERT2 ASCII log is not mistaken for a table;
//   * the PDF writer makes a file with a header, an xref that points at its
//     objects, and its text escaped.
//
// Node only, under a second.
//
// Run:  npm run loggertable
//       npm run loggertable -- -v    also print what passed

process.env.TZ = 'Australia/Brisbane';

import fs from 'node:fs';
import vm from 'node:vm';
import { repo } from './lib/paths.mjs';

const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass });
  if (!pass || VERBOSE) console.log(`  ${pass ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

const ctx = vm.createContext({ console, TextDecoder, Uint8Array, DataView, Date, Math, Number, String,
                               Array, Object, JSON, Set, Map, isFinite, parseInt,
                               state: { data: { stations: [] }, a2: { picks: {} } },
                               stationSensors: s => s.sensors || [],
                               stationAlertIds: s => (s.sensors || []).map(x => x.alert_id),
                               Packets: { stationName: () => null } });
for (const f of ['logger-table.js', 'pdf-doc.js', 'alert2.js'])
  vm.runInContext(fs.readFileSync(repo(f), 'utf8'), ctx, { filename: f });
vm.runInContext('this.LoggerTable = LoggerTable; this.PdfDoc = PdfDoc; this.Alert2 = Alert2;', ctx);
const { LoggerTable, PdfDoc, Alert2 } = ctx;

// ── the TOA5 sample ─────────────────────────────────────────────────────────────
const t = LoggerTable.read(LoggerTable.SAMPLE);
check('the sample reads as a table', t && t.ok);
check('its TOA5 line is read as the logger', t.meta && t.meta.kind === 'toa5' && t.meta.model === 'CR300' && t.meta.table === 'ALERT', JSON.stringify(t.meta));
check('the units and processing rows are not read as readings', t.rows.length === 20, String(t.rows.length));
const by = Object.fromEntries(t.columns.filter(c => c.field).map(c => [c.field, c.heading]));
const want = { time: 'TIMESTAMP', alertId: 'Last_ALERT_ID', value: 'Last_ALERT_VALUE_RAW', hex: 'Last_ALERT_HEX', rssi: 'Last_A2_RSSI',
               source: 'Last_A2_SOURCE', hopLimit: 'Last_A2_HOPLIMIT', path: 'Last_A2_PATH', stamp: 'Last_A2_STAMP',
               offset: 'Last_A2_OFFSET', test: 'Last_A2_TEST', recNo: 'Last_A2_RECNO', nRecs: 'Last_A2_NRECS',
               copy: 'Last_ALERT_COPY', stationName: 'Last_ALERT_STATION', sensorName: 'Last_ALERT_SENSOR',
               stationNumber: 'Last_ALERT_STN_NO', damaged: 'Last_A2_DAMAGED', loggerRec: 'RECORD' };
for (const [k, h] of Object.entries(want)) check(`${h} is read as ${k}`, by[k] === h, String(by[k]));
check('the logger program\'s own columns are kept as extras',
      ['Last_ALERT_FLIPBITS', 'Last_ALERT_PREV', 'Last_ALERT_FMT'].every(h => t.columns.find(c => c.heading === h && !c.field)));
check('a −1 in an extra column reads as nothing there', !('Last_ALERT_PREV' in t.rows[0].extras) && t.rows[0].extras.Last_ALERT_FMT === 'A2C');
check('UNKNOWN is no station name', t.rows.find(r => r.alertId === 6682).stationName === '');

const p = Alert2.parse(LoggerTable.SAMPLE, 'auto');
check('auto-detect reads it as a logger table', p.mode === 'table' && p.detected === 'auto');
const f3 = p.frames.find(f => f.records.length === 3 && f.records[0].alertId === 4086);
check('a three-reading frame comes back together', !!f3 && f3.records.map(r => r.alertId).join() === '4086,4087,4085');
check('its RSSI, source, stamp and hop limit are the frame\'s', f3 && f3.hdr.rssi === -100 && f3.hdr.source === 1000 && f3.payload.stamp === 19516 && f3.hdr.hopLimit === 7);
const copy = p.frames.filter(f => f.records.some(r => r.alertId === 4047));
check('a copy heard again is a frame of its own', copy.length === 2 && copy[1].tbl.copy === 1, copy.map(f => f.tbl.copy).join());
check('every row\'s bytes decode to what the logger wrote', p.stats.mismatched === 0 && p.records.length === 20, String(p.stats.mismatched));
check('the logger\'s names are kept for the station lookup', p.loggerHints.get(4073).name === 'Townson AL' && p.loggerHints.get(4073).number === 540716);
check('a frame stamp is placed against the logger\'s clock', p.frames[0].time && p.frames[0].time.ms != null, JSON.stringify(p.frames[0].time));
Object.assign(ctx.state.a2, { text: LoggerTable.SAMPLE, mode: 'auto', tableMap: {}, onlyErrors: false, hideUnknown: false, hideHeavy: false });
const rows = Alert2.exportRows();
check('the export carries the logger\'s own columns', rows.length === 20 && rows[0].format === 'logger-table'
      && rows[0].logger_station === 'Townson AL' && rows[0].logger_Last_ALERT_FMT === 'A2C' && rows[0].line === 5, JSON.stringify(rows[0]).slice(0, 300));
check('an unknown address takes the logger\'s name', !rows.find(r => r.alert_id === 6682).station);

// ── the same readings under other headings ─────────────────────────────────────
const plain = ['Address,Value,When,Signal (dBm),Bytes,Source,Stamp,Rec,Of',
  '4086,0,24/11/2026 15:19:23,-100,F6 0F 00 00,1000,19516,1,3',
  '4087,135,24/11/2026 15:19:23,-100,F7 0F 87 00,1000,19516,2,3',
  '4085,322,24/11/2026 15:19:23,-100,F5 2F 42 00,1000,19516,3,3'].join('\n');
const q = LoggerTable.read(plain);
check('other headings in another order read the same fields',
      q.ok && ['alertId', 'value', 'time', 'rssi', 'hex', 'source', 'stamp'].every(k => q.columns.some(c => c.field === k)),
      q.columns.map(c => c.heading + '=' + c.field).join(' '));
check('a day-first date is read as one', q.rows[0].ms === new Date(2026, 10, 24, 15, 19, 23).getTime());
check('tab-separated reads the same', LoggerTable.read(plain.replace(/,/g, '\t')).rows.length === 3);
const pq = Alert2.parse(plain, 'auto');
check('and it decodes to the same frame', pq.mode === 'table' && pq.frames.length === 1 && pq.frames[0].records.length === 3,
      pq.frames.map(f => f.records.length).join());

const nohead = ['2026-11-24 15:19:23,"F6 0F 00 00",-100,7', '2026-11-24 15:19:24,"F7 0F 87 00",-98,7',
                '2026-11-24 15:19:25,"C9 2F 25 00",-95,7'].join('\n');
const n = LoggerTable.read(nohead);
check('with no heading, the bytes, the time and the RSSI are found by their values',
      n && n.ok && n.columns[0].field === 'time' && n.columns[1].field === 'hex' && n.columns[2].field === 'rssi' && n.columns[1].how === 'values',
      n && n.columns.map(c => c.field + '/' + c.how).join(' '));

const o = LoggerTable.read(plain, { 'Signal (dBm)': '' });
check('a choice in Columns read wins over the guess', !o.columns.find(c => c.heading === 'Signal (dBm)').field && o.columns.find(c => c.heading === 'Signal (dBm)').how === 'override');

const nobytes = 'TIMESTAMP,ALERT_ID,VALUE,RSSI\n2026-11-24 15:00:00,4041,293,-95\n2026-11-24 15:00:05,4042,141,-96';
const pn = Alert2.parse(nobytes, 'auto');
check('with no bytes, a reading is rebuilt from its ID and value', pn.mode === 'table' && pn.records.length === 2
      && pn.records[0].alertId === 4041 && pn.records[0].value === 293 && pn.stats.rebuilt === 2);

const ascii = Alert2.samples().ascii;
check('an ALERT2 ASCII log is not taken for a table', !LoggerTable.looksLike(ascii) && Alert2.parse(ascii, 'auto').mode === 'ascii');
check('nor is a bare packet', !LoggerTable.looksLike('0x8F2C45A1'));

// ── where the receiver is ───────────────────────────────────────────────────────
ctx.state.data = { stations: [
  { id: 's1', name: 'Goltz Rd AL', station_number: '540600', lat: -27.70, lon: 152.15, sensors: [{ alert_id: 4048 }, { alert_id: 4047 }] },
  { id: 's2', name: 'Crows Nest AL', station_number: '540161', lat: -27.26, lon: 152.05, sensors: [{ alert_id: 6596 }] },
  { id: 's3', name: 'Crows Nest Falls', station_number: '540999', lat: -27.27, lon: 152.11, sensors: [] },
] };
check('a latitude and longitude places the receiver', JSON.stringify(Alert2.readPlace('-27.56, 151.95')) === JSON.stringify({ lat: -27.56, lon: 151.95, label: '-27.5600, 151.9500' }));
check('so does one written with S and E, longitude first', (r => r.lat === -27.56 && r.lon === 151.95)(Alert2.readPlace('151.95 E, 27.56 S')));
check('a station number places it at the station', Alert2.readPlace('540600').label === 'Goltz Rd AL');
check('part of a name that only one station holds does too', Alert2.readPlace('goltz').stationId === 's1');
check('part of a name two stations hold asks which', /2 stations match/.test(Alert2.readPlace('crows nest').error || ''));
check('nonsense says so', !!Alert2.readPlace('nowhere at all').error);
const pr = Alert2.parse(LoggerTable.SAMPLE, 'auto');
ctx.state.a2.rxPos = null;
const r0 = Alert2.resolve(pr);
check('with no receiver set, distances are from the middle of the capture', r0.ref && r0.ref.kind === 'capture');
ctx.state.a2.rxPos = Alert2.readPlace('-27.56, 151.95');
const r1 = Alert2.resolve(pr);
const km = r1.byAlertId.get(4048).chosen.distKm;
check('with one set, they are from it', r1.ref.kind === 'receiver' && r1.ref.how === 'set' && Math.abs(km - 25.1) < 1, String(km));
ctx.state.a2.rxPos = Alert2.readPlace('540600');
check('a station picked as the receiver keeps its number', ctx.state.a2.rxPos.stationNumber === '540600');
ctx.state.a2.rxPos.desc = 'Test rig on the comms tower';
const r2 = Alert2.resolve(pr);
check('and the description travels with it to the report', r2.ref.desc === 'Test rig on the comms tower' && r2.ref.stationNumber === '540600');
ctx.state.a2.rxPos = null;

// ── the testing period ────────────────────────────────────────────────────────
const per = Alert2.testPeriod(pr);
check('the testing period runs from the first message to the last',
      per.start === new Date(2026, 10, 24, 14, 53, 6).getTime() && per.stop === new Date(2026, 10, 25, 23, 5, 55).getTime() && per.byClock);
const words = [[42, '42 seconds'], [60, '1 minute'], [125, '2 minutes 5 seconds'], [42 * 60, '42 minutes'], [3600, '1 hour'],
               [3 * 3600 + 5 * 60, '3 hours 5 minutes'], [86400, '1 day'], [per.secs, '1 day 8 hours']];
words.forEach(([sec, w]) => check(`${sec} s reads "${w}"`, Alert2.durWords(sec) === w, Alert2.durWords(sec)));

// ── heard again ─────────────────────────────────────────────────────────────────
const copiesTbl = LoggerTable.SAMPLE + '\n' + [
  '"2026-11-24 16:53:41",19,4042,138,"West Haldon AL","Battery",541106,0,-84,1000,7,"",25174,0,0,1,0,0,-1,0,-1,0,1,1,-1,-1,-1,"CA 0F 8A 00","A2C","BIN",-1,-1,-1,-1',
  '"2026-11-24 16:53:50",26,4092,9,"Alexander St (Laidley Ck)","Water Level",540856,0,-83,1000,7,"",25182,0,0,1,0,0,-1,0,-1,0,1,1,-1,-1,-1,"FC 0F 09 00","A2C","BIN",-1,-1,-1,-1',
  '"2026-11-24 17:20:00",40,4072,826,"Townson AL","Rainfall",540716,0,-101,1000,7,"",26800,0,0,1,0,0,-1,0,-1,0,1,1,-1,-1,-1,"E8 6F 3A 00","A2C","BIN",-1,-1,-1,-1',
].join('\n');
const pc = Alert2.parse(copiesTbl, 'auto');
const lv = Alert2.copyLevels(pc, Alert2.resolve(pc));
check('copies at one level, within 2 dB, are one group', lv.length === 2 && lv[0].n === 3 && lv[0].top === -83 && lv[0].low === -84, JSON.stringify(lv.map(g => [g.top, g.low, g.n])));
check('and a level of its own is another', lv[1].top === -101 && lv[1].n === 1);
check('the ERT-A2 sensitivity is the datasheet\'s', Alert2.A2_SENS_DBM === -117);

// ── stations at the same level ──────────────────────────────────────────────────
const lv2 = Alert2.sameLevelGroups([
  { st: { name: 'A' }, rssiMed: -100, rssi: [-100, -100] }, { st: { name: 'B' }, rssiMed: -100, rssi: [-100, -101] },
  { st: { name: 'C' }, rssiMed: -101, rssi: [-101] }, { st: { name: 'D' }, rssiMed: -88, rssi: [-88] },
  { st: { name: 'E' }, rssiMed: -59, rssi: [-59] }, { st: { name: 'F' }, rssiMed: -109, rssi: [-109] }, { st: { name: 'G' }, rssiMed: -110, rssi: [-110] },
]);
check('stations within a decibel are one group', lv2.map(g => g.members.map(e => e.st.name).join('')).join(' ') === 'E D ABC FG', lv2.map(g => g.members.map(e => e.st.name).join('')).join(' '));
check('three stations together are likely, two heard once are only possible', lv2[2].sure === 'likely' && lv2[3].sure === 'possible');

// ── the PDF ────────────────────────────────────────────────────────────────────
const doc = PdfDoc.create({ landscape: true, title: 'Test (with brackets)' });
doc.page().text(36, 50, 'Hello (world) \\ — 5 → 6 · 20 °C', { size: 12, bold: true }).circle(100, 100, 5, { fill: '#137a3b' }).rect(30, 30, 100, 20, { stroke: [0, 0, 0] });
doc.page().text(36, 50, 'Page two');
const bytes = doc.bytes();
const txt = Buffer.from(bytes).toString('latin1');
check('the PDF starts as a PDF and ends with %%EOF', txt.startsWith('%PDF-1.4') && txt.trimEnd().endsWith('%%EOF'));
const xref = Number(/startxref\n(\d+)/.exec(txt)[1]);
check('startxref points at the xref table', txt.slice(xref, xref + 4) === 'xref');
const offs = [...txt.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]));
check('every xref entry points at its object', offs.length > 0 && offs.every((x, i) => txt.slice(x).startsWith((i + 1) + ' 0 obj')), offs.join());
check('two pages', /\/Count 2 /.test(txt));
check('brackets and backslashes are escaped, and → spelt out', txt.includes('Hello \\(world\\) \\\\ \\227 5 -> 6 \\267 20 \\260C'));
const idoc = PdfDoc.create({});
idoc.page().image(10, 10, 100, 50, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]), 200, 100).clip(0, 0, 50, 50).unclip();
const itxt = Buffer.from(idoc.bytes()).toString('latin1');
check('a picture goes in as a JPEG the page can draw', /\/Subtype \/Image \/Width 200 \/Height 100 .*\/Filter \/DCTDecode \/Length 8 /.test(itxt)
      && /\/XObject << \/Im1 \d+ 0 R >>/.test(itxt) && itxt.includes('/Im1 Do') && itxt.includes('\xff\xd8\xff\xe0'));
const ixref = Number(/startxref\n(\d+)/.exec(itxt)[1]);
const ioffs = [...itxt.slice(ixref).matchAll(/^(\d{10}) 00000 n $/gm)].map(m => Number(m[1]));
check('and the xref still points at every object', ioffs.every((x, i) => itxt.slice(x).startsWith((i + 1) + ' 0 obj')));
check('text width follows the font', Math.abs(PdfDoc.width('Hello', 10) - 22.78) < 0.01, String(PdfDoc.width('Hello', 10)));
check('fit cuts with an ellipsis', PdfDoc.fit('A long station name here', 40, 8).endsWith('…'));

// ── a long file: a few months of rows (flood-net-private#56) ──────────────────
// Spreading a 200,000-row array into Math.max/min overflows the stack; the file
// must still read, decode and export.
{
  const big = ['Address,Value,When,Signal (dBm),Bytes,Source,Stamp,Rec,Of'];
  for (let i = 0; i < 200000; i++) {
    const sec = i % 60, min = Math.floor(i / 60) % 60, hr = Math.floor(i / 3600) % 24, day = 1 + Math.floor(i / 86400);
    big.push(`4086,0,${String(day).padStart(2, '0')}/11/2026 ${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')},-100,F6 0F 00 00,1000,${i % 60000},1,1`);
  }
  let bigErr = null, bp = null;
  try { bp = Alert2.parse(big.join('\n'), 'auto'); } catch (e) { bigErr = e; }
  check('a 200,000-row logger table reads without overflowing the stack',
        !bigErr && bp && bp.mode === 'table' && bp.records.length === 200000, bigErr ? String(bigErr) : bp && bp.records.length + ' ' + bp.mode);
}

const failed = results.filter(r => !r.pass);
console.log(`loggertable: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
