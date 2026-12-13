// MegaNet — logger-table.js
//
//   LoggerTable   reads a data logger's table of ERT-A2 output — a Campbell
//                 TOA5 file, or any delimited table with a heading row — and
//                 works out which column is which from the headings (December
//                 2026).
//
// After core.js (esc), before alert2.js, which turns what this reads into
// frames; nothing runs at load. index.html holds the order and the reasons.
//
// ── why a table ─────────────────────────────────────────────────────────────────
//
// A field rig that cannot carry a computer can still carry a data logger. A
// Campbell CR300 on the ERT-A2's serial port, running a program that decodes
// each ALERT2 frame as it comes in, writes one row per concentration record:
// the logger's own time and record number, the ALERT address and value, the
// frame's source, hop limit, path and stamp, the RSSI, which record of the
// frame it was, and the record's four bytes in hex. A day or two of that is
// what comes back from the field, and it is the same information the ERT-A2
// tab already shows for a PuTTY log, so it is read into the same frames.
//
// ── why headings, and not positions ────────────────────────────────────────────
//
// Nobody writes the same logger program twice. One names a column
// Last_A2_RSSI, the next RSSI_dBm, the next Signal; one puts the hex last,
// another first; one adds columns of its own working (a flip-bit count, the
// previous value) and another leaves the station name out. What does not
// change is what an ERT-A2 hands over, so this reads by meaning, not by place:
//
//   1. Every heading is boiled down — lower case, separators gone, and the
//      prefixes a program puts on everything (Last_, ALERT_, A2_) stripped —
//      and matched against the names each field goes by (FIELDS, `names`).
//   2. A field no heading claimed is looked for in the values: four hex bytes
//      ("C9 2F 25 00") are a record's bytes, a column of dates is the time,
//      a column of whole numbers between −140 and −20 is the RSSI.
//   3. Whatever is left over is kept, column by column, and shown and exported
//      beside the reading as the logger wrote it — not thrown away.
//
// The person reading can overrule any of it: the tab's "Columns read" panel
// lists every heading with what it was read as, and a choice there wins
// (`overrides`, by heading).
//
// The four bytes are the record itself (alert2.js, decodeRecord). Where a
// table has them, the address and value are read from the bytes and the
// logger's own decode is checked against them, the same check the reception
// log gets; where it has none, the record is rebuilt from the decoded columns.
//
// Exposes: looksLike, read, FIELDS, field, SAMPLE.
// Requires: nothing at load; nothing at call time either — it is plain text in,
//           plain objects out, so the tests run it in Node.

const LoggerTable = (function () {

  // ── what a column can be ────────────────────────────────────────────────────
  //
  // `names` are matched against the boiled-down heading, whole. `unset` is the
  // value a logger program writes for "nothing here" — Campbell programs use
  // −1 — and reads as no value. `group` decides where a field is listed in the
  // Columns read panel: core (the reading), link (how it arrived), logger
  // (what the logger program worked out for itself), place (what it says the
  // reading is from).
  const FIELDS = [
    { k: 'time',      group: 'core', label: 'Logged at',        names: ['timestamp', 'datetime', 'date', 'time', 'ts', 'logged', 'loggedat', 'received', 'receivedat', 'heard', 'heardat', 'rxtime', 'when'],
      meaning: 'When the logger wrote the row, by its own clock.' },
    { k: 'loggerRec', group: 'logger', label: 'Logger row number', names: ['record', 'recnum', 'rn', 'row', 'rowno', 'logrec', 'tablerecord'],
      meaning: 'The logger\'s own count of the rows it has written. Not part of the ALERT2 frame.' },
    { k: 'alertId',   group: 'core', label: 'ALERT ID',          names: ['id', 'alertid', 'address', 'addr', 'aid', 'sensorid', 'alertaddress', 'alertaddr'], unset: true,
      meaning: 'The 13-bit ALERT address of the reading: which sensor at which station sent it.' },
    { k: 'value',     group: 'core', label: 'Value',             names: ['value', 'val', 'valueraw', 'rawvalue', 'raw', 'data', 'reading', 'count'],
      meaning: 'The 11-bit value the reading carried, before any scaling: a tip count, a level, a battery reading.' },
    { k: 'hex',       group: 'core', label: 'Record bytes',      names: ['hex', 'bytes', 'rawhex', 'hexbytes', 'payload', 'payloadhex', 'recordhex', 'rechex', 'word', 'packet', 'wordhex'],
      meaning: 'The reading\'s four bytes as the ERT-A2 passed them on. Where a table has these, the ID and value are read from them and the logger\'s own decode is checked against them.' },
    { k: 'rssi',      group: 'link', label: 'RSSI',              names: ['rssi', 'rssidbm', 'signal', 'signallevel', 'dbm', 'rxlevel', 'rsl', 'signalstrength'],
      meaning: 'How strongly the ERT-A2 heard the frame, in dBm. Nearer zero is stronger: −84 is strong, −110 is close to the edge.' },
    { k: 'snr',       group: 'link', label: 'SNR',               names: ['snr', 'snrdb'],
      meaning: 'How far the signal stood above the noise, in dB.' },
    { k: 'source',    group: 'link', label: 'Source address',    names: ['source', 'src', 'sourceaddr', 'sourceaddress', 'srcaddr', 'concentrator', 'origin', 'from'], unset: true,
      meaning: 'The ALERT2 station that sent the frame — for legacy readings, the repeater that heard them and wrapped them up.' },
    { k: 'path',      group: 'link', label: 'Path',              names: ['path', 'via', 'route', 'repeaters', 'hops'],
      meaning: 'The repeaters the frame came through, first to last. Empty means it came straight from its source.' },
    { k: 'hopLimit',  group: 'link', label: 'Hop limit',         names: ['hoplimit', 'hl', 'ttl'], unset: true,
      meaning: 'How many more repeats the frame was allowed. 7 means no limit. Not a signal level.' },
    { k: 'stamp',     group: 'link', label: 'Frame stamp',       names: ['stamp', 'framestamp', 'stampsec', 'stamps', 'a2stamp', 'sod'], unset: true,
      meaning: 'The frame\'s own time: seconds since the most recent 00:00 or 12:00, set by the network, not by the logger.' },
    { k: 'offset',    group: 'link', label: 'Time offset',       names: ['offset', 'timeoffset', 'held', 'hold', 'before', 'befores', 'age'], unset: true,
      meaning: 'Seconds the repeater held the reading before it sent the frame on.' },
    { k: 'recNo',     group: 'link', label: 'Record in frame',   names: ['recno', 'rec', 'recidx', 'recindex', 'recordindex', 'recinframe', 'index', 'idx', 'slot'], unset: true,
      meaning: 'Which reading of its frame this row is: 1 of 3, 2 of 3 and so on. Rows of the same frame are put back together by it.' },
    { k: 'nRecs',     group: 'link', label: 'Records in frame',  names: ['nrecs', 'nrec', 'numrecs', 'reccount', 'nrecords', 'records', 'recsinframe', 'of'], unset: true,
      meaning: 'How many readings the frame carried.' },
    { k: 'dest',      group: 'link', label: 'Destination',       names: ['dest', 'destination', 'da', 'destaddr'], unset: true,
      meaning: 'The address the frame was sent to, where it named one.' },
    { k: 'pduId',     group: 'link', label: 'PDU ID',            names: ['pduid', 'pdu'], unset: true,
      meaning: 'The frame\'s ID under the reliable-delivery service, where it used it.' },
    { k: 'port',      group: 'link', label: 'Port',              names: ['port', 'mantport'], unset: true,
      meaning: 'What the frame carried: 1 legacy ALERT readings gathered by a repeater, 0 an ALERT2 gauge\'s own report.' },
    { k: 'test',      group: 'link', label: 'Test flag',         names: ['test', 'testflag', 'istest'],
      meaning: 'Set when the frame was sent as test data, while a site was being set up or serviced.' },
    { k: 'timeLock',  group: 'link', label: 'Time quality',      names: ['timelock', 'timequality', 'clocklock', 'locked', 'tq'], unset: true,
      meaning: '1 when the ERT-A2\'s clock was set from a good time source.' },
    { k: 'damaged',   group: 'link', label: 'Damaged',           names: ['damaged', 'bad', 'error', 'err', 'fault', 'crcerr', 'corrupt'],
      meaning: 'Set when the logger program found the frame did not add up. Its readings are shown but not vouched for.' },
    { k: 'copy',      group: 'logger', label: 'Copy',            names: ['copy', 'dup', 'duplicate', 'repeat', 'copies', 'seen', 'copyno'],
      meaning: 'The logger program\'s count of how many times it had already heard this same reading: 0 the first time, 1 the second (usually by another repeater).' },
    { k: 'stationName', group: 'place', label: 'Station name',   names: ['station', 'stationname', 'stn', 'stnname', 'site', 'sitename', 'name', 'location'],
      meaning: 'The station the logger program says the reading is from, from its own table. Used where Flood-Net does not know the address.' },
    { k: 'sensorName', group: 'place', label: 'Sensor',          names: ['sensor', 'sensorname', 'sensortype', 'type', 'kind', 'param', 'parameter', 'variable'],
      meaning: 'What the logger program says the reading measures.' },
    { k: 'stationNumber', group: 'place', label: 'Station number', names: ['stnno', 'stnnum', 'stationno', 'stationnumber', 'stationnum', 'bomno', 'bomnumber', 'bomid', 'siteno', 'sitenumber', 'awrc'], unset: true,
      meaning: 'The Bureau station number the logger program gives the reading. Where several stations share an ALERT address, this picks between them.' },
  ];
  const BY_KEY = new Map(FIELDS.map(f => [f.k, f]));
  function field(k) { return BY_KEY.get(k) || null; }

  // Columns a logger program works out for itself, named so they read as what
  // they are when they are shown — kept as extras, not read into the frame.
  const KNOWN_EXTRAS = {
    shared: 'Shared address (the logger program\'s flag)',
    flipbits: 'Bits different from the last copy (the logger program\'s count)',
    bitheavy: 'Looks misheard (the logger program\'s flag)',
    prev: 'Previous value (the logger program\'s)',
    delta: 'Change from the previous value (the logger program\'s)',
    gaps: 'Seconds since the previous copy (the logger program\'s)',
    gap: 'Seconds since the previous copy (the logger program\'s)',
    fmt: 'Record format (the logger program\'s)',
    format: 'Output format (the logger program\'s)',
    batt: 'Battery (the logger program\'s)',
    vco: 'VCO (the logger program\'s)',
    de: 'DE (the logger program\'s)',
    full16: '16-bit value (the logger program\'s)',
  };

  // ── headings ────────────────────────────────────────────────────────────────

  const PREFIXES = ['last', 'latest', 'alert2', 'alert', 'a2', 'rx'];
  function boil(h) {
    let s = String(h || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    let changed = true;
    while (changed && s) {
      changed = false;
      for (const p of PREFIXES) {
        if (s.startsWith(p) && s.length > p.length) { s = s.slice(p.length); changed = true; break; }
      }
    }
    return s;
  }
  // A heading claims a field when its boiled-down form is one of the field's
  // names — or the name with a unit or type tacked on (rssi_dbm, value_int).
  const TAILS = ['', 'dbm', 'db', 'int', 'num', 'no', 'val', 'raw', 's', 'sec', 'secs', 'hex'];
  function headingField(h) {
    const b = boil(h);
    if (!b) return null;
    for (const f of FIELDS) if (f.names.includes(b)) return f.k;
    for (const f of FIELDS) for (const n of f.names) {
      if (n.length < 3) continue;
      for (const t of TAILS) if (t && b === n + t) return f.k;
    }
    return null;
  }

  // ── values ──────────────────────────────────────────────────────────────────

  const HEX4 = /^\s*(?:0x)?([0-9a-f]{2})[\s:\-]?([0-9a-f]{2})[\s:\-]?([0-9a-f]{2})[\s:\-]?([0-9a-f]{2})\s*$/i;
  function hexBytes(s) {
    const m = HEX4.exec(String(s || ''));
    return m ? [m[1], m[2], m[3], m[4]].map(x => parseInt(x, 16)) : null;
  }
  function num(s) {
    const t = String(s == null ? '' : s).trim();
    if (t === '' || /^nan$/i.test(t) || /^inf/i.test(t)) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  // Times as a logger writes them: ISO or "2026-11-24 14:53:06" (Campbell),
  // "24/11/2026 14:53:06" (day first, the Australian way), or a Unix epoch.
  // Read as local time, because that is the clock the logger was set to.
  function timeMs(s) {
    const t = String(s || '').trim();
    let m = /^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?/.exec(t);
    if (m) return new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0), Math.round(Number(m[7] || 0) * 1000)).getTime();
    m = /^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?/.exec(t);
    if (m) return new Date(+m[3], m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0), Math.round(Number(m[7] || 0) * 1000)).getTime();
    if (/^\d{10}(\.\d+)?$/.test(t)) return Math.round(Number(t) * 1000);
    if (/^\d{13}$/.test(t)) return Number(t);
    return null;
  }
  function flag(s) {
    const t = String(s == null ? '' : s).trim().toLowerCase();
    if (t === '' || t === '-1') return null;
    if (/^(1|true|yes|y|t|on)$/.test(t)) return true;
    if (/^(0|false|no|n|f|off)$/.test(t)) return false;
    const n = num(t);
    return n == null ? null : n > 0;
  }
  function pathOf(s) {
    const t = String(s == null ? '' : s).trim();
    if (!t || t === '-1' || /^(direct|none|-)$/i.test(t)) return [];
    const xs = t.split(/[^0-9]+/).filter(Boolean).map(Number);
    return xs.filter(Number.isFinite);
  }

  // ── delimited text ──────────────────────────────────────────────────────────

  function delimiterOf(lines) {
    const cands = [',', '\t', ';', '|'];
    let best = ',', bestScore = -1;
    cands.forEach(d => {
      const counts = lines.slice(0, 12).map(l => splitRow(l, d).length);
      if (!counts.length) return;
      const mode = counts.sort((a, b) => a - b)[counts.length >> 1];
      const same = counts.filter(c => c === mode).length;
      const score = mode > 1 ? same * mode : 0;
      if (score > bestScore) { best = d; bestScore = score; }
    });
    return best;
  }
  function splitRow(line, d) {
    const out = [];
    let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === d) { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out.map(s => s.trim());
  }

  const isNumeric = s => num(s) != null;
  const isDataCell = s => isNumeric(s) || hexBytes(s) != null || timeMs(s) != null;

  // ── the whole table ─────────────────────────────────────────────────────────

  // Cheap enough to run on every paste: a heading row that names an ALERT ID
  // and a value, or the record bytes — or, with no heading, a column of
  // four-byte hex on most rows.
  function looksLike(text) {
    const t = String(text || '');
    if (!t.trim() || t.indexOf('ALERT2A') >= 0) return false;
    if (/^\s*"?TOA5"?[,\t]/.test(t)) return true;
    try {
      const r = read(t);
      return !!(r && r.ok);
    } catch (_) { return false; }
  }

  function read(text, overrides) {
    const ov = overrides || {};
    const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
    const nonEmpty = lines.map((l, i) => ({ l, i })).filter(x => x.l.trim());
    if (nonEmpty.length < 2) return null;
    const d = delimiterOf(nonEmpty.map(x => x.l));
    const rowsAll = nonEmpty.map(x => ({ lineNo: x.i + 1, cells: splitRow(x.l, d) }));

    // Campbell's TOA5: an environment line, then names, units and processing.
    let meta = null, headerIdx = -1, units = null, proc = null;
    if (/^TOA5$/i.test(rowsAll[0].cells[0])) {
      const c = rowsAll[0].cells;
      meta = { kind: 'toa5', station: c[1] || '', model: c[2] || '', serial: c[3] || '', os: c[4] || '',
               program: (c[5] || '').replace(/^CPU:/i, ''), signature: c[6] || '', table: c[7] || '' };
      headerIdx = 1;
      if (rowsAll[2] && !rowsAll[2].cells.some(isDataCellStrict)) units = rowsAll[2].cells;
      if (rowsAll[3] && units && !rowsAll[3].cells.some(isDataCellStrict)) proc = rowsAll[3].cells;
    } else {
      // The heading row: among the first twenty, the one naming the most fields.
      let bestN = 0;
      rowsAll.slice(0, 20).forEach((r, i) => {
        if (r.cells.length < 2) return;
        const words = r.cells.filter(c => c && !isDataCell(c)).length;
        if (words < r.cells.length * 0.6) return;
        const n = new Set(r.cells.map(headingField).filter(Boolean)).size;
        if (n > bestN) { bestN = n; headerIdx = i; }
      });
      if (bestN < 2) headerIdx = -1;
    }

    const headers = headerIdx >= 0 ? rowsAll[headerIdx].cells.slice() : null;
    const after = headerIdx >= 0 ? rowsAll.slice(headerIdx + 1 + (units ? 1 : 0) + (proc ? 1 : 0)) : rowsAll;
    // Rows below the headings that are words, not data (a units row in a
    // plain CSV), are set aside rather than read as readings.
    const data = [], skipped = [];
    after.forEach(r => { (r.cells.some(isDataCell) ? data : skipped).push(r); });
    if (!data.length) return null;
    // A loop, not Math.max(...rows): spreading every row overflows the stack
    // on a long file (about 200,000 rows).
    const width = data.reduce((w, r) => Math.max(w, r.cells.length), headers ? headers.length : 0);
    const heads = [];
    for (let i = 0; i < width; i++) heads.push(headers && headers[i] ? headers[i] : 'Column ' + (i + 1));

    // 1. by heading
    const cols = heads.map((h, i) => ({ i, heading: h, unit: units ? units[i] || '' : '', proc: proc ? proc[i] || '' : '',
                                         field: null, how: null, sample: '' }));
    const taken = new Set();
    cols.forEach(c => {
      c.sample = (data.find(r => r.cells[c.i] != null && r.cells[c.i] !== '') || { cells: [] }).cells[c.i] || '';
      const k = headers ? headingField(c.heading) : null;
      if (k && !taken.has(k)) { c.field = k; c.how = 'heading'; taken.add(k); }
    });
    // 2. by values, for the fields that matter most
    const colVals = c => data.map(r => r.cells[c.i]).filter(v => v != null && v !== '');
    const share = (c, test) => { const v = colVals(c); return v.length ? v.filter(test).length / v.length : 0; };
    const free = () => cols.filter(c => !c.field);
    if (!taken.has('hex')) {
      const c = free().find(c => share(c, s => hexBytes(s) != null && /[a-f\s]/i.test(s)) >= 0.8);
      if (c) { c.field = 'hex'; c.how = 'values'; taken.add('hex'); }
    }
    if (!taken.has('time')) {
      const c = free().find(c => share(c, s => !isNumeric(s) && timeMs(s) != null) >= 0.8);
      if (c) { c.field = 'time'; c.how = 'values'; taken.add('time'); }
    }
    if (!taken.has('rssi')) {
      const c = free().find(c => {
        const v = colVals(c).map(num);
        return v.length && v.every(x => x != null && Number.isInteger(x) && x >= -140 && x <= -20) && new Set(v).size > 1;
      });
      if (c) { c.field = 'rssi'; c.how = 'values'; taken.add('rssi'); }
    }
    // 3. the person reading's own choices win
    cols.forEach(c => {
      if (!Object.prototype.hasOwnProperty.call(ov, c.heading)) return;
      const k = ov[c.heading];
      cols.forEach(o => { if (o !== c && o.field === k && k) { o.field = null; o.how = null; } });
      c.field = k && BY_KEY.has(k) ? k : null;
      c.how = 'override';
    });
    cols.forEach(c => {
      if (c.field) return;
      const b = boil(c.heading);
      c.extra = KNOWN_EXTRAS[b] || null;
    });

    const at = {};
    cols.forEach(c => { if (c.field) at[c.field] = c.i; });
    const has = k => at[k] != null;
    // Readable at all: the bytes, or an address and a value.
    const ok = has('hex') || (has('alertId') && has('value'));

    const get = (r, k) => has(k) ? r.cells[at[k]] : undefined;
    const numOrUnset = (r, k) => {
      const v = num(get(r, k));
      if (v == null) return null;
      return field(k).unset && v === -1 ? null : v;
    };
    const rows = data.map(r => {
      const timeRaw = get(r, 'time');
      const name = get(r, 'stationName');
      const extras = {};
      cols.forEach(c => { const v = r.cells[c.i]; if (!c.field && v != null && v !== '' && v !== '-1') extras[c.heading] = v; });
      return {
        lineNo: r.lineNo,
        ms: timeRaw != null ? timeMs(timeRaw) : null, timeText: timeRaw || '',
        loggerRec: numOrUnset(r, 'loggerRec'),
        alertId: numOrUnset(r, 'alertId'), value: num(get(r, 'value')),
        bytes: has('hex') ? hexBytes(get(r, 'hex')) : null, hexText: get(r, 'hex') || '',
        rssi: num(get(r, 'rssi')), snr: num(get(r, 'snr')),
        source: numOrUnset(r, 'source'),
        path: has('path') ? pathOf(get(r, 'path')) : null,
        hopLimit: numOrUnset(r, 'hopLimit'), stamp: numOrUnset(r, 'stamp'), offset: numOrUnset(r, 'offset'),
        recNo: numOrUnset(r, 'recNo'), nRecs: numOrUnset(r, 'nRecs'),
        dest: numOrUnset(r, 'dest'), pduId: numOrUnset(r, 'pduId'), port: numOrUnset(r, 'port'),
        test: has('test') ? flag(get(r, 'test')) : null,
        timeLock: numOrUnset(r, 'timeLock'),
        damaged: has('damaged') ? flag(get(r, 'damaged')) : null,
        copy: has('copy') ? num(get(r, 'copy')) : null,
        stationName: name && !/^(unknown|none|n\/a|-)$/i.test(name) ? name : '',
        sensorName: get(r, 'sensorName') || '',
        stationNumber: numOrUnset(r, 'stationNumber'),
        extras,
      };
    });

    return { ok, meta, delimiter: d, headed: !!headers, columns: cols, rows,
             skipped: skipped.map(r => r.lineNo), total: rows.length };
  }

  // A cell that is plainly data in a row that should be words — a TOA5 units
  // row holds "TS", "RN", "dBm", "Smp", never a number.
  function isDataCellStrict(s) { return s !== '' && (isNumeric(s) || hexBytes(s) != null); }

  // A day's worth of the field rig's table, cut to a handful of frames: a
  // three-record frame, one heard twice, an address the logger could not name,
  // and a reading held before it was sent.
  const SAMPLE = [
    '"TOA5","36103","CR300","36103","CR300.11.3.0","CPU:ALERT_Decode.CR300","47553","ALERT"',
    '"TIMESTAMP","RECORD","Last_ALERT_ID","Last_ALERT_VALUE_RAW","Last_ALERT_STATION","Last_ALERT_SENSOR","Last_ALERT_STN_NO","Last_ALERT_SHARED","Last_A2_RSSI","Last_A2_SOURCE","Last_A2_HOPLIMIT","Last_A2_PATH","Last_A2_STAMP","Last_A2_OFFSET","Last_A2_TEST","Last_ALERT_COPY","Last_ALERT_FLIPBITS","Last_ALERT_BITHEAVY","Last_ALERT_PREV","Last_ALERT_DELTA","Last_ALERT_GAP_S","Last_A2_DAMAGED","Last_A2_RECNO","Last_A2_NRECS","Last_A2_DEST","Last_A2_PDUID","Last_A2_TIMELOCK","Last_ALERT_HEX","Last_ALERT_FMT","Last_A2_FORMAT","Last_ALERT_BATT","Last_ALERT_VCO","Last_ALERT_DE","Last_ALERT_FULL16"',
    '"TS","RN","","","","","","","","","","","","","","","","","","","","","","","","","","","","","","","",""',
    '"","","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp","Smp"',
    '"2026-11-24 14:53:06",0,4073,141,"Townson AL","Battery",540716,0,-100,1000,7,"",17938,0,0,0,-1,0,-1,0,-1,0,1,2,-1,-1,-1,"E9 0F 8D 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 14:53:06",1,4072,826,"Townson AL","Rainfall",540716,0,-100,1000,7,"",17938,0,0,0,-1,0,-1,0,-1,0,2,2,-1,-1,-1,"E8 6F 3A 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 15:02:15",2,6596,738,"Crows Nest AL","Rainfall",540161,0,-59,1000,7,"",18488,0,0,0,-1,0,-1,0,-1,0,1,1,-1,-1,-1,"C4 59 E2 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 15:19:23",3,4086,0,"Mulgowie West Overflow (Laidley ","Water Level",540857,0,-100,1000,7,"",19516,0,0,0,-1,0,-1,0,-1,0,1,3,-1,-1,-1,"F6 0F 00 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 15:19:23",4,4087,135,"Mulgowie West Overflow (Laidley ","Battery",540857,0,-100,1000,7,"",19516,0,0,0,-1,0,-1,0,-1,0,2,3,-1,-1,-1,"F7 0F 87 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 15:19:23",5,4085,322,"Mulgowie West Overflow (Laidley ","Rainfall",540857,0,-100,1000,7,"",19516,0,0,0,-1,0,-1,0,-1,0,3,3,-1,-1,-1,"F5 2F 42 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 15:30:46",6,6594,747,"Somerset Dam HW AL-P","Water Level",540159,0,-106,1000,7,"",20199,0,0,0,-1,0,-1,0,-1,0,1,1,-1,-1,-1,"C2 59 EB 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 15:44:38",8,6682,804,"UNKNOWN","",0,0,-104,1000,7,"",21031,0,0,0,-1,0,-1,0,-1,0,1,1,-1,-1,-1,"1A 7A 24 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 16:00:52",9,4048,138,"Goltz Rd AL","Battery",540600,0,-88,1000,7,"",22005,0,0,0,-1,0,-1,0,-1,0,1,2,-1,-1,-1,"D0 0F 8A 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 16:00:52",10,4047,352,"Goltz Rd AL","Rainfall",540600,0,-88,1000,7,"",22005,0,0,0,-1,0,-1,0,-1,0,2,2,-1,-1,-1,"CF 2F 60 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 16:00:54",11,4047,352,"Goltz Rd AL","Rainfall",540600,0,-84,1000,7,"",22007,0,0,1,0,0,-1,0,-1,0,1,1,-1,-1,-1,"CF 2F 60 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 16:39:40",12,6558,1334,"Atkinson Dam AL","Water Level",540479,0,-103,1000,7,"",24332,0,0,0,-1,0,-1,0,-1,0,1,1,-1,-1,-1,"9E B9 36 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 16:49:53",14,6526,290,"Helidon AL","Rainfall",540143,0,-84,1000,7,"",24945,0,0,0,-1,0,-1,0,-1,0,1,1,-1,-1,-1,"7E 39 22 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 17:05:59",32,4031,0,"Upper Lockyer AL","Water Level",540566,0,-84,1000,7,"",25911,0,0,0,-1,0,0,0,4,0,1,1,-1,-1,-1,"BF 0F 00 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-24 19:10:02",43,1912,133,"Mt Cotton West AL","Battery",540380,0,-109,1000,7,"",33354,0,0,0,-1,0,-1,0,-1,0,1,1,-1,-1,-1,"78 07 85 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-25 07:53:48",182,8137,293,"UNKNOWN","",0,0,-84,1000,7,"",35862,0,0,0,-1,0,-1,0,-1,0,1,1,-1,-1,-1,"C9 3F 25 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-25 16:00:43",286,4014,134,"Warrego Highway AL","Battery",540529,0,-89,1000,7,"",21877,0,0,0,-1,0,-1,0,-1,0,1,3,-1,-1,-1,"AE 0F 86 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-25 16:00:43",287,4012,353,"Warrego Highway AL","Rainfall",540529,0,-89,1000,7,"",21877,0,0,0,-1,0,-1,0,-1,0,2,3,-1,-1,-1,"AC 2F 61 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-25 16:00:43",288,4013,19,"Warrego Highway AL","Water Level",540529,0,-89,1000,7,"",21877,0,0,0,-1,0,-1,0,-1,0,3,3,-1,-1,-1,"AD 0F 13 00","A2C","BIN",-1,-1,-1,-1',
    '"2026-11-25 23:05:55",420,4030,0,"Upper Lockyer AL","Rainfall",540566,0,-88,1000,7,"",4190,0,0,0,-1,0,1803,-1803,8,0,1,1,-1,-1,-1,"BE 0F 00 00","A2C","BIN",-1,-1,-1,-1',
  ].join('\n');

  return { looksLike, read, FIELDS, field, boil, headingField, hexBytes, timeMs, SAMPLE };
})();
