// MegaNet — alert2.js
//
//   Alert2   the ALERT2 / ERT-A2 tab: decodes ELPRO ERT-A2 output, ASCII or
//            binary, pasted in or read off a PuTTY session log.
//
// After core.js, before init.js — index.html holds the order and the reasons.
// The most connected of the ten modules M2 moved. It reaches back to core.js for
// state, esc, escAttr, csvEscape, dlText, stationSensors, bucketSizeMm and —
// since #142, so the stop-list is not a name in someone else's file —
// registerTabTeardown and registerLiveMap, plus removeMap (#143 — which now
// carries the try/catch stopMap() used to spell out, and the half of that
// hazard a try/catch could never have caught);
// across to app.js for renderMain, addBaseLayers, MAP_HOME and stationAlertIds,
// plus switchTab and goToStation from inline handlers; and sideways to Packets
// for the shared codec. All of it from inside functions this module exports —
// the IIFE body declares 28 tables, regexes and constants and calls nothing — so
// packets.js is free to load after this file. #133 flagged the
// Alert2/Serial/Packets ordering as something to check; checked, it does not
// bind, and it does not bind because init.js is still the only file that
// executes at load.
//
// ⚠ This file carries one of the app's 4 literal NUL bytes — U+0000 inside a
// string literal at line 1449, used as a compound-key separator (#129).
// Any tool that round-trips this file as text and normalises control characters
// destroys that key silently. `npm run concat` in test/ is what catches it.
//
// Moved out of app.js byte-for-byte by M2 (#133) of #129.

// ── ALERT2 / ERT-A2 tab ─────────────────────────────────────────────────────────
//
// Decoder for what an ELPRO ERT-A2 writes to its RS232 port: the NHWC ALERT2
// IND API's MANT PDU string (IND API v1.1 §5.2, the "N" string) — one
// comma-separated line per received ALERT2 frame, 24 fixed fields of receiver
// and MANT header followed by the frame's payload as hex bytes.
//
//   ALERT2A,1,9999,ELPRO,N,1,2026,6,8,19,10,41.296,0,0,0,0,0,1,0,0,0,7,7,9999,74,64,F0,7E,18,15,00
//   └ tag  │ │    │     │ │ └─ arrival time ─────┘ └─ MANT header ──┘ │  │    └── payload ──────┘
//          │ │    │     │ └ time quality (1 = receiver clock locked)  │  └ source address
//          │ │    │     └ string type: N, the MANT PDU               └ payload length, bytes
//          │ │    └ agency id
//          │ └ IND source address (this ERT-A2)
//          └ API version
//
// The fields were first named from a 444-frame capture, because no spec was to
// hand, and four of those names were wrong in ways that lost data (#209). They
// are the spec's now: IND API v1.1 §5.2 for the line, MANT v1.2 Fig 2-2 for the
// header bits, Application Layer v1.3 §2–3 for the payload.
//
// Two things in the header decide how the rest is read. **Field 18 is the MANT
// port**: 1 is ALERT concentration — a repeater's bundle of legacy ALERT
// readings, each a 13-bit address and an 11-bit value, the same pair the ALERT
// Packets tab decodes, which is why both tabs agree on a reading — and 0 is a
// self-report, an ALERT2 gauge's own report of its sensors. Neither says the
// frame is clean or dirty; the line carries no such verdict. And fields 14, 16
// and 17 say whether a PDU ID, a list of the repeaters the frame came through
// and a destination address sit between field 24 and the payload.
//
// The payload opens with an application control byte (version, whether a time
// stamp follows, a test flag, an optional PDU id) and, usually, a 16-bit time
// stamp counting seconds from the most recent 00:00 or 12:00 — see placeStamp.
//
// Live capture is the destination, not the starting point. Web Serial is closed
// off on managed machines, so this ingests what an operator can get today: text
// pasted out of PuTTY, or a PuTTY session log picked off disk — and the log can
// be watched as it grows (log-follow.js): picked, where the browser's File
// System Access picker is allowed, or dragged onto the tab, which still works
// where a policy has switched that picker off. The Serial Monitor's ERT-A2 card
// is the same decoder fed live, from a port or from the same followed log.
//
// And a third way in, for an editor: Flood-Net's reception log (parseRx), what
// a receiver sending to Flood-Net — a Raspberry Pi's RTL-SDR, the Serial
// Monitor — heard, record by record, with each record's bytes decoded again
// here and checked against the receiver's own decode. Its view "Where the IDs
// come from" asks of each legacy address which concentrator heard it and
// whether it was misheard on the way in (legacyWord, concentrators, twins).
//
// And a fourth, for a rig in the field with no computer on it: a data logger's
// table (parseTable). A Campbell logger on the ERT-A2's serial port, running a
// program that decodes each frame, writes a row per reading — a TOA5 file —
// and so might any other logger, under headings of its own. logger-table.js
// works out which column is which from the headings; parseTable puts the rows
// back into frames, so the table reads exactly as a PuTTY log does: the
// summary, the map, the readings and the frames. Export PDF writes all of that
// to one file to send on (exportPdf, through pdf-doc.js).

const Alert2 = (function () {

  // ── protocol ──────────────────────────────────────────────────────────────────

  const TAG = 'ALERT2A';
  const PORT_SELF = 0;             // MANT port: Application Layer self-reporting protocol
  const PORT_CONC = 1;             // MANT port: ALERT concentration
  const REC_BYTES = 4;             // one concentration record
  const HALF_DAY = 43200;          // seconds the payload's time stamp counts up to
  const STAMP_TOL_MS = 10 * 60000; // how far a placed stamp may sit from its reference

  // The 24 fixed fields of the MANT PDU string, in order (IND API v1.1 §5.2).
  // `role` drives the colour of the chip in the frame anatomy; `sure` is true
  // where the meaning is established — by the spec, for every field here now.
  const FIELDS = [
    { k: 'tag',      label: 'Protocol tag',      role: 'ident', sure: true,
      note: 'Always ALERT2A — the ALERT2 IND API\'s ASCII output. ELPRO calls it the ALERT2 ASCII Protocol; the binary protocol on the USB port is a different, longer framing (method 2).' },
    { k: 'version',  label: 'API version',       role: 'ident', sure: true,
      note: 'The IND API version the line follows. 1 on every frame observed.' },
    { k: 'decoder',  label: 'IND source address', role: 'addr', sure: true,
      note: 'The receiver — the ERT-A2 this serial cable is plugged into. Configured on the unit itself.' },
    { k: 'agency',   label: 'Agency ID',         role: 'ident', sure: true,
      note: 'The receiver\'s agency string. ELPRO here.' },
    { k: 'frameType', label: 'String type',      role: 'ident', sure: true,
      note: 'N — the MANT PDU string, the one this tab reads. The API also defines P (the AirLink PDU), C and A (concentration already decoded) and S (status).' },
    { k: 'timeLock', label: 'Time quality',      role: 'time',  sure: true, num: true,
      note: '1 when the receiver\'s clock is locked (NTP), 0 when it is not — fields 7–12 are worth comparing with the frame\'s own stamp only on a 1.' },
    { k: 'year',     label: 'Year',              role: 'time',  sure: true, num: true },
    { k: 'month',    label: 'Month',             role: 'time',  sure: true, num: true },
    { k: 'day',      label: 'Day',               role: 'time',  sure: true, num: true },
    { k: 'hour',     label: 'Hour',              role: 'time',  sure: true, num: true },
    { k: 'minute',   label: 'Minute',            role: 'time',  sure: true, num: true },
    { k: 'second',   label: 'Second',            role: 'time',  sure: true, num: true,
      note: 'Fractional, to milliseconds. Fields 7–12 are when the frame arrived at the receiver, by the receiver\'s own clock — zeros if it has none. The transmitter\'s time is the stamp in the payload.' },
    { k: 'mantVer',  label: 'MANT version',      role: 'status', sure: true, num: true,
      note: 'Two bits. 0 is the only version defined.' },
    { k: 'protoId',  label: 'Protocol ID',       role: 'status', sure: true, num: true,
      note: '0 best efforts; 1 the end-to-end reliable datagram service, which puts a MANT PDU ID after the source address.' },
    { k: 'tsReq',    label: 'Time-stamp request', role: 'status', sure: true, num: true,
      note: '1 asks the first IND with good time to stamp the payload on its way.' },
    { k: 'pathReq',  label: 'Add-path request',  role: 'status', sure: true, num: true,
      note: '1 asks every repeater to add its address: a count and the addresses then follow the source address — which repeaters this copy came through.' },
    { k: 'daInHdr',  label: 'Destination in header', role: 'status', sure: true, num: true,
      note: '1 puts a destination address straight after the source address.' },
    { k: 'port',     label: 'Port',              role: 'ident', sure: true, num: true,
      note: 'Which application protocol the payload is: 0 a self-report (an ALERT2 gauge\'s own report), 1 ALERT concentration (legacy ALERT readings a repeater gathered). It decides how the payload is read, and says nothing about whether the frame is clean.' },
    { k: 'reserved', label: 'Reserved bits',     role: 'status', sure: true, num: true,
      note: 'Three bits, 0. MANT 1.2 (2025) takes the top one as an encrypted-payload flag.' },
    { k: 'ack',      label: 'EERDS ACK',         role: 'status', sure: true, num: true,
      note: 'Acknowledges a reliable-datagram PDU.' },
    { k: 'addedHdr', label: 'Added header',      role: 'status', sure: true, num: true,
      note: 'Kept for extensions; 0 means the payload follows the header directly.' },
    { k: 'hopLimit', label: 'Hop limit',         role: 'status', sure: true, num: true,
      note: 'How many more repeats the frame may take; 7 means no limit. It is not a reception quality — no field of this line is a signal level or a verdict.' },
    { k: 'payLen',   label: 'Payload length',    role: 'len',   sure: true, num: true,
      note: 'Payload size in bytes — which is what tells a wrapped or truncated line from a complete one.' },
    { k: 'source',   label: 'Source address',    role: 'addr',  sure: true, num: true,
      note: 'The IND that originated the frame: for a self-report, the gauge; for ALERT concentration, the repeater that gathered the legacy readings — whose own identities are the ALERT ids inside. A unit concentrating what it hears itself carries its own address here, the same as field 3.' },
  ];
  const N_FIELDS = FIELDS.length;   // 24

  // The recommended sensor IDs (Application Layer §2.2.2, Fig 2-5). Recommended,
  // not mandatory: a site may number its sensors otherwise, so a station's own
  // record wins where it has one (resolve).
  const SENSOR_NAMES = {
    0: 'Rain', 1: 'Air temperature', 2: 'Relative humidity', 3: 'Barometric pressure',
    4: 'Wind speed', 5: 'Wind direction', 6: 'Peak wind speed', 7: 'Stage', 8: 'Battery voltage',
    201: 'Clock status', 202: 'IND temperature', 203: 'Messages received', 204: 'Messages sent', 205: 'Status bits',
    255: 'Time stamp',
  };
  const REPORT_TYPES = {
    1: 'General Sensor Report', 2: 'Tipping Bucket Rain Gauge Report',
    3: 'Multi-Sensor Report (US units)', 4: 'Multi-Sensor Report (metric)', 5: 'Multi-Sensor Report (IND)',
    7: 'Time Series Data Report', 250: 'SET command', 251: 'GET command',
  };

  // ── one four-byte concentration record ────────────────────────────────────────
  //
  //   byte 0   AAAAAAAA   address bits 7–0
  //   byte 1   DDDAAAAA   data bits 10–8, then address bits 12–8
  //   byte 2   DDDDDDDD   data bits 7–0
  //   byte 3   TTTTTTTT   time offset: seconds the reading was held before the
  //                       frame was exported (Application Layer §3.3.2)
  //
  // Same 13-bit address and 11-bit value as ABF/EIF, packed into bytes instead of
  // async words. FORMATS.a2c in the Decoder's ALERT Packets view draws this same layout.
  // There is no status in it: whether a record is good is the frame's to say
  // (readPayload), and its fourth byte only says when the reading was taken.
  function decodeRecord(b, off) {
    const alertId = ((b[1] & 0x1f) << 8) | b[0], value = ((b[1] >> 5) << 8) | b[2];
    return {
      off,
      bytes:   [b[0], b[1], b[2], b[3]],
      alertId,
      value,
      offset:  b[3],
      ones:    onesOf(alertId, value),
      ok:      true,
    };
  }

  const FULL_SCALE = 2047;          // 11 bits all set: over-range or a dead sensor

  // ── the legacy ALERT word a record was made from ──────────────────────────────
  //
  // A concentration record is a legacy ALERT transmission re-packed (Application
  // Layer v1.3 §3.3.1). Some repeater — the concentrator, which the frame names
  // as its source address — heard a legacy station's four-byte word over the
  // air, decoded it to its address and value, and kept only those two numbers
  // ("information on the original type of ALERT message is not retained").
  // Rebuilt in ALERT Binary format, the one Australian networks send (Appendix
  // 2, Fig 5-5-1; FORMATS.abf in the Decoder's ALERT Packets view), the word was
  //
  //   byte 1   0 1 A5  A4  A3 A2 A1 A0
  //   byte 2   0 1 A11 A10 A9 A8 A7 A6
  //   byte 3   1 1 D4  D3  D2 D1 D0 A12
  //   byte 4   1 1 D10 D9  D8 D7 D6 D5
  //
  // — two marker bits and six data bits a byte, and no checksum. So a word the
  // concentrator misheard is wrapped and sent on exactly as a good one is, and
  // ALERT2's error correction, which covers only the ALERT2 hop, delivers the
  // damage intact: a clean ALERT2 frame vouches for the ALERT2 hop and says
  // nothing about the legacy one before it.
  //
  // What a misheard word looks like, from a Pi's reception log in October
  // 2026: 1s. A real reading has about half its 24 bits set, and a clean
  // concentrator sent 1–4 % of its records with 18 or more; one concentrator
  // sent 61 %, and those were nearly all of the addresses that matched no
  // station or one hundreds of kilometres away. Bits read as 1 are what an
  // async receiver gives when the tone it is decoding drops out under it and
  // the line falls back to mark. BIT_HEAVY is a fingerprint, not a verdict: a
  // real address with many 1s carrying a high value crosses it too. What
  // settles it is the concentrator's share (concentrators()) and whether a
  // clean concentrator heard the same transmission (twins()).
  const BIT_HEAVY = 18;             // of the 24 address and value bits

  function bits1(n) { let c = 0; while (n) { c += n & 1; n >>>= 1; } return c; }
  function onesOf(alertId, value) { return bits1(alertId & 0x1fff) + bits1(value & 0x7ff); }

  function legacyWord(alertId, value) {
    const a = alertId & 0x1fff, v = value & 0x7ff;
    const data = [a & 0x3f, (a >> 6) & 0x3f, ((v & 0x1f) << 1) | (a >> 12), (v >> 5) & 0x3f];
    return {
      data,
      bytes: data.map((d, i) => (i < 2 ? 0x40 : 0xC0) | d),
      ones:  data.map(bits1),
      total: onesOf(a, v),
      full:  data.filter(d => d === 0x3f).length,   // bytes whose six data bits all read 1
      heavy: onesOf(a, v) >= BIT_HEAVY,
    };
  }

  // ── the frame's own time ──────────────────────────────────────────────────────
  //
  // The payload's time stamp counts seconds from the most recent 00:00 or 12:00
  // (Application Layer §2.1.2 and §3.2.2): sixteen bits cannot hold a day, so it
  // is a half-day count, and read as seconds since midnight every frame stamped
  // after noon lands twelve hours early. The spec says the half-days are UTC's.
  // Whether this network's devices keep UTC or local time is #157 Part 5's open
  // question, so neither is assumed: the stamp is put on the half-day nearest a
  // reference — when the frame arrived — once counting from UTC's 00:00 and
  // 12:00 and once from local time's, and whichever lands within ten minutes of
  // the reference is the frame's time, with which of the two it was. Both is a
  // computer on UTC (or twelve hours from it), where the two are one; neither is
  // a clock more than ten minutes out, and the caller decides what that means —
  // `utc` and `local` are the two placements either way.
  function placeStamp(stamp, refMs, tolMs) {
    if (stamp == null || refMs == null || !isFinite(refMs)) return null;
    const tol = tolMs == null ? STAMP_TOL_MS : tolMs;
    const ms = stamp * 1000, h = HALF_DAY * 1000;
    // The epoch is a UTC midnight, so UTC's half-days are whole multiples of 12 h.
    const u0 = Math.floor(refMs / h) * h;
    const utc = nearest([u0 - h, u0, u0 + h].map(t => t + ms), refMs);
    // Local half-days from the calendar, so a day a clock change makes 23 or 25
    // hours long still starts at its own 00:00 and turns at its own 12:00.
    const d = new Date(refMs);
    const local = nearest([-1, 0, 1].flatMap(k => [0, 12].map(hr =>
      new Date(d.getFullYear(), d.getMonth(), d.getDate() + k, hr).getTime() + ms)), refMs);
    const okU = Math.abs(utc - refMs) <= tol, okL = Math.abs(local - refMs) <= tol;
    const base = okU && okL ? (utc === local ? 'either' : Math.abs(utc - refMs) <= Math.abs(local - refMs) ? 'utc' : 'local')
               : okU ? 'utc' : okL ? 'local' : null;
    return { ms: base === 'local' ? local : base ? utc : null, base, utc, local };
  }
  function nearest(ts, ref) { return ts.reduce((a, b) => Math.abs(b - ref) < Math.abs(a - ref) ? b : a); }

  // ── capture ingest ────────────────────────────────────────────────────────────

  // PuTTY stamps this line into the log every time a session starts, so a log
  // reused across sessions has them scattered through the middle of the data —
  // and, as in the reference capture, one can land mid-line and cut a frame in
  // half. Both halves have to be recognised for what they are rather than
  // silently mangling the frames either side.
  // Both runs of "=~" are matched greedily so the whole banner is one match. A
  // lazier pattern chops the same line into three, which inflates the count and
  // leaves the text between the pieces looking like data.
  const BANNER = /(?:=~){3,}=?[^\n]*?(?:=~){3,}=?/g;
  const BANNER_TS = /PuTTY log (\d{4})\.(\d\d)\.(\d\d) (\d\d):(\d\d):(\d\d)/;

  // Some operators configure their terminal to stamp each line. There is no one
  // format, so rather than matching a list this takes whatever sits in front of
  // the ALERT2A tag, strips the brackets and tries to read a time out of it —
  // and if it can't, keeps it as an opaque label rather than throwing the line
  // away. The ERT-A2's own clock is in the frame regardless, so a prefix that
  // won't parse costs nothing.
  function parsePrefix(s) {
    const text = String(s || '').trim().replace(/^[[(<]\s*|\s*[\])>]$|[-–—:\s]+$/g, '').trim();
    if (!text) return null;
    let m = text.match(/(\d{4})[-/.](\d\d?)[-/.](\d\d?)[ T](\d\d?):(\d\d)(?::(\d\d)(?:[.,](\d{1,3}))?)?/);
    if (m) return { text, ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0), +((m[7] || '0').padEnd(3, '0'))), dated: true };
    m = text.match(/(\d\d?)[-/.](\d\d?)[-/.](\d{4})[ T](\d\d?):(\d\d)(?::(\d\d)(?:[.,](\d{1,3}))?)?/);
    if (m) return { text, ms: Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0), +((m[7] || '0').padEnd(3, '0'))), dated: true };
    m = text.match(/^(\d\d?):(\d\d):(\d\d)(?:[.,](\d{1,3}))?$/);
    if (m) return { text, sod: +m[1] * 3600 + +m[2] * 60 + +m[3], dated: false };
    return { text, dated: false };
  }

  // A hex payload field, and nothing else: this is what says a stray line is the
  // tail of a wrapped frame rather than noise. Frames wrap when the receiving
  // terminal folds a long line, which puts the break at a comma — so the tail
  // starts with one, or is bare hex pairs.
  const HEX_TAIL = /^,?(?:[0-9A-Fa-f]{1,2})(?:\s*,\s*[0-9A-Fa-f]{1,2})*,?$/;

  // The fields between field 24 and the payload, there only when the header's
  // flags say so (§5.2 items 15–18), in this order: the destination address
  // (field 17 = 1), the MANT PDU ID (field 14, the protocol ID, = 1), and the
  // number of repeater addresses appended followed by the addresses (field
  // 16 = 1). How many there are, or null while the line is too short to say.
  function optionalCount(v) {
    if (v.length < N_FIELDS) return null;
    const on = i => Number(v[i]) === 1;
    let n = 0;
    if (on(16)) n++;
    if (on(13)) n++;
    if (on(15)) {
      if (v.length <= N_FIELDS + n) return null;
      const c = Number(v[N_FIELDS + n]);
      if (!Number.isInteger(c) || c < 0) return null;
      n += 1 + c;
    }
    return n;
  }

  // How many payload bytes a frame is still waiting for. This is what stops the
  // tail-gluing from being a guess: a complete frame never adopts the next line,
  // however much that line looks like hex. The reference capture has a PuTTY
  // banner landing mid-line and leaving a stray "A" behind — a perfectly good
  // hex byte, which without this check gets welded onto the frame above it.
  function shortfall(text) {
    const f = text.split(',');
    if (f.length <= N_FIELDS) return Infinity;          // header itself is incomplete
    const opt = optionalCount(f);
    if (opt == null) return Infinity;                   // still inside the optional fields
    const want = Number(f[N_FIELDS - 2]);               // field 23, the payload length
    return Number.isFinite(want) ? want - (f.length - N_FIELDS - opt) : 0;
  }

  // Split a capture into frame texts. Returns the pieces in file order along with
  // everything deliberately dropped, so the summary can account for every line
  // rather than quietly losing some.
  function splitCapture(text) {
    const frames = [];              // { text, lineNo, prefix, wrapped }
    const banners = [];             // { lineNo, ms }
    const junk = [];                // { lineNo, text, why }

    String(text || '').split(/\r?\n/).forEach((rawLine, i) => {
      const lineNo = i + 1;
      // A banner can sit anywhere in the line, so cut around it and treat the
      // remains as separate pieces rather than testing the line as a whole.
      const pieces = [];
      let last = 0;
      BANNER.lastIndex = 0;
      let m;
      while ((m = BANNER.exec(rawLine)) !== null) {
        if (m.index > last) pieces.push(rawLine.slice(last, m.index));
        const b = m[0].match(BANNER_TS);
        banners.push({ lineNo, ms: b ? Date.UTC(+b[1], +b[2] - 1, +b[3], +b[4], +b[5], +b[6]) : null });
        last = m.index + m[0].length;
      }
      if (last < rawLine.length) pieces.push(rawLine.slice(last));
      if (!pieces.length) return;

      pieces.forEach(piece => {
        const line = piece.trim();
        if (!line) return;
        const at = line.indexOf(TAG);
        if (at >= 0) {
          frames.push({ text: line.slice(at), lineNo, prefix: parsePrefix(line.slice(0, at)), wrapped: false });
          return;
        }
        // No tag: either the tail of the frame above, or something else entirely.
        const prev = frames.length ? frames[frames.length - 1] : null;
        if (prev && HEX_TAIL.test(line) && shortfall(prev.text) > 0) {
          prev.text = prev.text.replace(/,\s*$/, '') + ',' + line.replace(/^,\s*/, '');
          prev.wrapped = true;
          return;
        }
        junk.push({ lineNo, text: line, why: frames.length ? 'not an ALERT2A line' : 'before the first ALERT2A line' });
      });
    });
    return { frames, banners, junk };
  }

  // ── frame parse ───────────────────────────────────────────────────────────────

  function blankFrame(o) {
    return Object.assign({ warn: [], error: null, damaged: null, hdr: {}, payload: null,
                           records: [], reports: [], sensors: [] }, o);
  }

  // Something about the frame's structure does not add up — a payload shorter or
  // longer than its header says, bytes left over after the last whole record, a
  // report running off the end. Its readings are kept and shown, and are not
  // vouched for: they are `ok: false`, and nothing sends them.
  function damage(f, why) {
    (f.damaged || (f.damaged = [])).push(why);
    f.warn.push(why);
  }

  function parseFrame(src, seq) {
    const f = blankFrame({
      seq, lineNo: src.lineNo, raw: src.text, wrapped: src.wrapped, prefix: src.prefix,
      fields: src.text.split(',').map(s => s.trim()),
    });
    const v = f.fields;

    if (v[0] !== TAG) { f.error = 'does not start with ' + TAG; return f; }
    if (v.length < N_FIELDS + 1) {
      f.error = 'truncated — ' + v.length + ' fields, at least ' + (N_FIELDS + 1) + ' expected'
              + (v.length < N_FIELDS ? '' : ' (header complete, payload missing)');
      return f;
    }

    const num = i => { const n = Number(v[i]); return Number.isFinite(n) ? n : null; };
    const h = f.hdr;
    FIELDS.forEach((spec, i) => { h[spec.k] = spec.num ? num(i) : v[i]; });

    // When the frame arrived, by the receiver's own clock. Built as local time
    // because that is how an operator reading the log will think about it —
    // which is why placeStamp's answer here is about the stamp *against this
    // clock*, and the Serial Monitor's, against the computer's, is the one that
    // can say UTC or local outright.
    if ([h.year, h.month, h.day, h.hour, h.minute, h.second].every(x => x !== null) && h.year > 0) {
      const s = Math.floor(h.second);
      h.clockMs = new Date(h.year, h.month - 1, h.day, h.hour, h.minute, s,
                           Math.round((h.second - s) * 1000)).getTime();
      h.clockSod = h.hour * 3600 + h.minute * 60 + h.second;
    } else {
      h.clockMs = null; h.clockSod = null;
      if (h.year !== 0) f.warn.push('the date/time fields did not parse as numbers');
    }

    // The optional fields, then the payload.
    let at = N_FIELDS;
    if (h.daInHdr === 1) h.dest = num(at++);
    if (h.protoId === 1) h.pduId = num(at++);
    if (h.pathReq === 1) {
      const n = num(at);
      if (n == null || !Number.isInteger(n) || n < 0 || at + 1 + n > v.length) {
        f.error = 'field ' + (at + 1) + ' should count the repeater addresses the add-path service appended, and reads ' + v[at];
        return f;
      }
      h.path = v.slice(at + 1, at + 1 + n).map(Number);
      at += 1 + n;
      if (h.path.some(x => !Number.isInteger(x))) { f.error = 'an appended repeater address is not a number'; return f; }
    }
    f.payAt = at;

    const hex = v.slice(at);
    const bad = hex.findIndex(x => !/^[0-9A-Fa-f]{1,2}$/.test(x));
    if (bad >= 0) { f.error = 'payload field ' + (at + bad + 1) + ' is not a hex byte (' + v[at + bad] + ')'; return f; }
    const bytes = hex.map(x => parseInt(x, 16));

    if (h.payLen !== bytes.length) {
      damage(f, 'payload length says ' + h.payLen + ' byte' + (h.payLen === 1 ? '' : 's')
              + ' but ' + bytes.length + ' arrived — the line is ' + (bytes.length < h.payLen ? 'cut short' : 'over-long'));
    }
    readPayload(f, bytes);
    return f;
  }

  // The application-layer payload, and the readings inside it. Identical on
  // both wire formats — the ASCII line spells these bytes out one hex field at
  // a time and the binary frame carries them whole — so both paths decode it
  // here, routed by the port the MANT header named.
  //
  //   control   bits 0–1 version (0), bit 2 a time stamp follows, bit 3 test
  //             data, bits 4–6 an application PDU id (7 = off), bit 7 a second
  //             control byte follows — §2.1.1, the same for both protocols
  //   [stamp]   16 bits, seconds since the most recent 00:00 or 12:00
  //   then      four-byte concentration records (port 1), or self-report
  //             reports, each type / length / value (port 0)
  function readPayload(f, bytes) {
    if (!bytes.length) { f.error = 'no payload bytes'; return f; }
    const c = bytes[0];
    const ctl = { byte: c, version: c & 3, ts: !!(c & 4), test: !!(c & 8), apdu: (c >> 4) & 7, ext: !!(c & 0x80) };
    f.payload = { bytes, ctl, stamp: null, hdrLen: 1, body: [] };
    if (ctl.version !== 0) {
      f.error = 'the control byte 0x' + hx(c) + ' says application layer version ' + ctl.version + '; only version 0 is defined';
      return f;
    }
    let at = 1;
    if (ctl.ext) {
      if (bytes.length < 2) { f.error = 'the control byte promises a second one, and the payload ends'; return f; }
      ctl.byte2 = bytes[at++];
    }
    if (ctl.ts) {
      if (bytes.length < at + 2) { f.error = 'the payload ends before the time stamp its control byte promises'; return f; }
      f.payload.stamp = (bytes[at] << 8) | bytes[at + 1];
      at += 2;
      if (f.payload.stamp >= HALF_DAY) f.warn.push('the time stamp reads ' + f.payload.stamp + ' s, past the 43,199 a half-day count can reach');
    }
    f.payload.hdrLen = at;
    f.payload.body = bytes.slice(at);

    const port = f.hdr.port;
    if (port === PORT_SELF) readSelfReport(f);
    else if (port === PORT_CONC || port == null) {
      if (port == null) f.warn.push('no MANT header to name the port — read as ALERT concentration');
      readConcentration(f);
    } else {
      f.warn.push('port ' + port + ' is not one this decoder reads (0 self-report, 1 ALERT concentration) — its bytes are shown raw');
    }
    if (f.damaged) {
      f.records.forEach(r => { r.ok = false; });
      f.sensors.forEach(s => { s.ok = false; });
    }
    return f;
  }

  function readConcentration(f) {
    const p = f.payload, body = p.body;
    const whole = Math.floor(body.length / REC_BYTES);
    if (body.length % REC_BYTES) damage(f, (body.length % REC_BYTES) + ' byte(s) left over after the last complete reading');
    for (let i = 0; i < whole; i++) {
      const r = decodeRecord(body.slice(i * REC_BYTES, i * REC_BYTES + REC_BYTES), p.hdrLen + i * REC_BYTES);
      r.frame = f; r.idx = i;
      f.records.push(r);
    }
  }

  // Self-reports (§2.1): one or more reports, each a type, an extensible length
  // (one byte to 127; above that the top bit is set and the next fifteen bits
  // are the length) and that many bytes. The General Sensor Report and the
  // tipping bucket report are read into sensor values; every other type is kept
  // as its bytes, named, and is not an error — the spec adds types as it goes.
  function readSelfReport(f) {
    const p = f.payload, b = p.body;
    let at = 0;
    while (at < b.length) {
      const start = at, type = b[at++];
      if (at >= b.length) { damage(f, 'the report at payload byte ' + (p.hdrLen + start) + ' has a type and no length'); break; }
      let len = b[at++];
      if (len & 0x80) {
        if (at >= b.length) { damage(f, 'the report at payload byte ' + (p.hdrLen + start) + ' is cut short inside its length'); break; }
        len = ((len & 0x7f) << 8) | b[at++];
      }
      if (at + len > b.length) {
        damage(f, 'the report at payload byte ' + (p.hdrLen + start) + ' claims ' + len + ' bytes and ' + (b.length - at) + ' remain');
        break;
      }
      const rep = { off: p.hdrLen + start, valOff: p.hdrLen + at, type, len,
                    name: REPORT_TYPES[type] || 'report type ' + type, bytes: b.slice(start, at + len), sensors: [] };
      const val = b.slice(at, at + len);
      if (type === 1) readGsr(f, rep, val);
      else if (type === 2) readTbrg(f, rep, val);
      else rep.kept = true;
      f.reports.push(rep);
      at += len;
    }
    f.reports.forEach(rep => rep.sensors.forEach(s => f.sensors.push(s)));
  }

  function sensorValue(f, rep, id, fl, bytes, off) {
    return Object.assign({ frame: f, report: rep, source: f.hdr.source, sensor: id,
                           name: SENSOR_NAMES[id] || null, fl, bytes, off, ok: true }, flValue(fl, bytes));
  }

  // General Sensor Report (§2.2): sensor id, value format/length, value — again
  // and again to the end of the report.
  function readGsr(f, rep, v) {
    let at = 0;
    while (at < v.length) {
      if (at + 2 > v.length) { damage(f, 'a sensor in the General Sensor Report at payload byte ' + (rep.valOff + at) + ' is cut short'); return; }
      const id = v[at], fl = v[at + 1], n = fl & 0x0f;
      if (at + 2 + n > v.length) { damage(f, 'sensor ' + id + ' claims ' + n + ' value bytes and ' + (v.length - at - 2) + ' remain'); return; }
      rep.sensors.push(sensorValue(f, rep, id, fl, v.slice(at + 2, at + 2 + n), rep.valOff + at));
      at += 2 + n;
    }
  }

  // Tipping bucket (§2.3): sensor id, format/length, the bucket's running count,
  // then one byte per tip in the report period — seconds before the report.
  function readTbrg(f, rep, v) {
    if (v.length < 2) { damage(f, 'the tipping bucket report is cut short'); return; }
    const id = v[0], fl = v[1], n = fl & 0x0f;
    if (2 + n > v.length) { damage(f, 'the tipping bucket count claims ' + n + ' bytes and ' + (v.length - 2) + ' remain'); return; }
    const s = sensorValue(f, rep, id, fl, v.slice(2, 2 + n), rep.valOff);
    s.tips = v.slice(2 + n);
    rep.sensors.push(s);
  }

  // A value's format and length byte (§2.2.3): the high nibble the format, the
  // low nibble the length in bytes. A combination the spec does not define is
  // skipped by its length, as §2.2.4 says, rather than failing the report.
  function flValue(fl, b) {
    const fmt = fl >> 4, n = fl & 0x0f;
    const uint = () => b.reduce((a, x) => a * 256 + x, 0);
    const sized = [1, 2, 3, 4, 8].includes(n);
    if (fmt === 0x1 && sized) return { value: uint(), type: n + '-byte unsigned' };
    if (fmt === 0x2 && sized) {
      const u = uint(), span = Math.pow(2, 8 * n);
      return { value: u >= span / 2 ? u - span : u, type: n + '-byte signed' };
    }
    if (fmt === 0x3 && n === 2) return fp2(b);
    if (fmt === 0x3 && (n === 4 || n === 8)) {
      const dv = new DataView(Uint8Array.from(b).buffer);
      return { value: n === 4 ? dv.getFloat32(0) : dv.getFloat64(0), type: n === 4 ? 'float32' : 'float64', float: true };
    }
    if (fmt === 0x4 && n >= 1) {
      let text;
      try { text = new TextDecoder('utf-8').decode(Uint8Array.from(b)); } catch (_) { text = b.map(hx).join(' '); }
      return { value: null, text, type: 'text' };
    }
    if (fl === 0xD1) return { value: b[0], type: 'seconds before transmission', time: true };
    if (fl === 0xE2) return { value: uint(), type: 'half-day time stamp', time: true };
    if (fl === 0xF4) return { value: uint(), type: 'POSIX time', time: true };
    return { value: null, type: 'format/length 0x' + hx(fl) + ', which the spec does not define — skipped by its length' };
  }

  // FP2 (Application Layer appendix 3): sign, a two-bit negative decimal
  // exponent, a thirteen-bit mantissa to 7,999 — so every value it holds is
  // exact in decimal, which is why it is rounded back to that here.
  function fp2(b) {
    const w = (b[0] << 8) | b[1], s = w >> 15, e = (w >> 13) & 3, m = w & 0x1fff;
    if (e === 0 && m === 8191) return { value: s ? -Infinity : Infinity, type: 'FP2', float: true };
    if (s && e === 0 && m === 8190) return { value: NaN, type: 'FP2', float: true };
    if (m > 7999) return { value: null, type: 'FP2 with mantissa ' + m + ', past the 7,999 it allows' };
    return { value: (s ? -1 : 1) * Number((m / Math.pow(10, e)).toFixed(e)), type: 'FP2', float: true };
  }

  // ── the second wire format: ELPRO's binary framing (USB) ──────────────────────
  //
  // The ASCII protocol above is what the ERT-A2 writes to its secondary RS232
  // port, and it has no RSSI in it — 24 fixed fields, none of which is a signal
  // level. ELPRO's own Ranger software reports RSSI for every packet, and its
  // "Serial Data" pane shows why: over the USB port the unit speaks a different,
  // binary framing, and that one carries the number.
  //
  // Nothing here is a command sent to the unit. This decodes what the USB port
  // emits; whether Ranger has to ask for it first is not something a receive-only
  // capture can answer, and the reference material says so rather than guessing.
  //
  //   "ALERT2"  <len>  <TLV> <TLV> ...
  //   \_ 6 ASCII bytes, the frame sync
  //             \_ one byte: how many bytes of TLV follow
  //
  // Every element is tag / length / value. A tag byte with the top bit set is
  // the first of a two-byte tag; otherwise the tag is that one byte. Length is
  // always a single byte, so an element carries at most 255 bytes — which is why
  // the fixed receive buffer below is 24 and not something larger.
  const BIN_MAGIC = [0x41, 0x4C, 0x45, 0x52, 0x54, 0x32];   // "ALERT2"
  const BIN_FILL  = 0xA1;    // what the fixed receive buffer is padded out with
  const BIN_BUF   = 24;      // that buffer's size, constant across the capture

  // `sure` carries the same meaning as it does for the ASCII fields: established
  // by cross-checking against Ranger's own decode of the same traffic, as against
  // merely constant on every frame seen.
  const BIN_TAGS = {
    '75':   { label: 'Interface version', role: 'ident', kind: 'u8', sure: false,
              note: '1 on every frame observed — the same value the ASCII line carries as field 2.' },
    '18':   { label: 'Source address', role: 'addr', kind: 'u16', sure: true,
              note: 'Matched Ranger\'s Source column on every frame. On a unit configured as a repeater the source and decoder addresses are the same number, so this capture cannot say which of the two it is.' },
    '77':   { label: 'Agency ID', role: 'ident', kind: 'ascii', sure: true,
              note: 'ASCII, length-delimited. ELPRO here, matching Ranger\'s Agency ID column.' },
    '15':   { label: 'As received', role: 'len', kind: 'container', sure: true,
              note: 'The air-link PDU exactly as it landed in the receive buffer, length and fill included.' },
    '14':   { label: 'Decoded', role: 'len', kind: 'container', sure: true,
              note: 'The same PDU split into header and payload, with the receive measurements appended. This is the element the RSSI lives in.' },
    '8410': { label: 'PDU length', role: 'len', kind: 'u16', sure: true,
              note: 'Bytes of air-link PDU in the buffer below. Equalled header + payload on every frame.' },
    '8411': { label: 'Receive buffer', role: 'status', kind: 'buf', sure: true,
              note: 'Fixed ' + BIN_BUF + '-byte buffer: a two-byte length, the PDU, then 0xA1 fill to the end. The PDU here was byte-identical to the split copy in the decoded element on every frame.' },
    '8412': { label: 'Field 8412', role: 'status', kind: 'u8', sure: false,
              note: '0 on every frame observed; meaning not established.' },
    '8400': { label: 'MANT header', role: 'time', kind: 'mant', sure: true,
              note: 'The MANT header (MANT v1.2 Fig 2-2), the same bits the ASCII line spells out as fields 13–24: version, protocol ID and the three request flags; the port and the reserved and ACK bits; the added-header bit, the hop limit and the top of the payload length; the rest of the length; the source address — then a destination address, a PDU ID and the appended repeater addresses, when their flags are set. 00 10 70 on every frame captured so far: port 1, ALERT concentration, hop limit 7.' },
    '8401': { label: 'Payload', role: 'ident', kind: 'payload', sure: true,
              note: 'The application-layer payload — the same bytes the ASCII line spells out one hex field at a time, read by the port the header names.' },
    '9C2F': { label: 'RSSI', role: 'rssi', kind: 'i8', sure: true,
              note: 'Signed 8-bit, dBm. Equalled Ranger\'s RSSI column exactly on all 44 cross-checked frames — no scaling, no offset. This is the field the ASCII protocol has no equivalent of.' },
  };

  // Wire order, with nesting depth, for the reference table. Not derivable from
  // the object above: JS orders integer-like keys numerically, and every tag but
  // 9C2F is one, so iterating BIN_TAGS gives a sequence no frame is ever in.
  const BIN_ORDER = [
    ['75', 0], ['18', 0], ['77', 0],
    ['15', 0], ['8410', 1], ['8411', 1], ['8412', 1],
    ['14', 0], ['8400', 1], ['8401', 1], ['9C2F', 1],
  ];

  // Hex out of whatever the operator pasted. Ranger's Serial Data pane wraps
  // mid-frame at whatever width the window happens to be, so line breaks mean
  // nothing here and the bytes are treated as one stream — the "ALERT2" sync
  // below is what finds the frame boundaries, not the newlines.
  //
  // Two prefixes do have to come off first, because their digits are hex too and
  // would otherwise be read as data: a bracketed terminal timestamp, and the
  // offset column of a hex dump. Both are stripped per line, before anything is
  // treated as a byte.
  const HEXDUMP_OFF   = /^\s*[0-9A-Fa-f]{4,8}h?\s*:\s*/;      // "0000C0:" / "0000c0h:"
  const HEXDUMP_ASCII = /\|[^|]*\|\s*$/;                      // hexdump -C's right-hand pane
  const LINE_PREFIX   = /^\s*[[(<][^\])>]*[\])>]\s*[-–—:]?\s*/;

  function hexStream(text) {
    const bytes = [];
    const marks = [];       // { at, lineNo } — byte index each line's data starts at
    const stats = { lines: 0, hexLines: 0, prefixes: 0, dumps: 0, oddTokens: 0, junk: [] };

    String(text || '').split(/\r?\n/).forEach((rawLine, i) => {
      const lineNo = i + 1;
      if (!rawLine.trim()) return;
      stats.lines++;
      let line = rawLine;
      if (LINE_PREFIX.test(line))   { line = line.replace(LINE_PREFIX, '');   stats.prefixes++; }
      if (HEXDUMP_OFF.test(line))   { line = line.replace(HEXDUMP_OFF, '');   stats.dumps++; }
      if (HEXDUMP_ASCII.test(line)) { line = line.replace(HEXDUMP_ASCII, ''); }
      const toks = line.replace(/0[xX]/g, ' ').split(/[^0-9A-Fa-f]+/).filter(Boolean);
      if (!toks.length) { stats.junk.push({ lineNo, text: rawLine.trim().slice(0, 80), why: 'no hex on the line' }); return; }

      const at = bytes.length;
      let took = 0;
      toks.forEach(t => {
        // A single digit is a byte written without its leading zero, which is
        // what a "%X" dump does — pad it. Any other odd length is genuinely
        // ambiguous, and guessing where the missing nibble goes would shift
        // every byte after it, so it is dropped and counted instead.
        if (t.length === 1) t = '0' + t;
        else if (t.length % 2) { stats.oddTokens++; return; }
        for (let k = 0; k < t.length; k += 2) bytes.push(parseInt(t.slice(k, k + 2), 16));
        took += t.length / 2;
      });
      if (took) { marks.push({ at, lineNo }); stats.hexLines++; }
    });
    return { bytes, marks, stats };
  }

  // Which source line a byte offset came from. Binary search, because a long
  // capture is tens of thousands of lines and every frame asks this once.
  function lineAt(marks, at) {
    let lo = 0, hi = marks.length - 1, best = marks.length ? marks[0].lineNo : 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (marks[mid].at <= at) { best = marks[mid].lineNo; lo = mid + 1; } else hi = mid - 1;
    }
    return best;
  }

  // Tag / length / value, flat. Returns what it managed to read plus whatever
  // went wrong, rather than throwing — a capture cut off mid-frame is normal and
  // should produce one reported bad frame, not a dead panel.
  function tlvRead(bytes, from, to, depth, out) {
    let at = from;
    while (at < to) {
      const t0 = bytes[at];
      const wide = (t0 & 0x80) !== 0;
      if (wide && at + 1 >= to) return 'tag at byte ' + at + ' runs off the end of the element';
      const tag = wide ? ((t0 << 8) | bytes[at + 1]) : t0;
      const hex = wide ? hx(t0) + hx(bytes[at + 1]) : hx(t0);
      at += wide ? 2 : 1;
      if (at >= to) return 'element ' + hex + ' has no length byte';
      const len = bytes[at]; at++;
      if (at + len > to) return 'element ' + hex + ' claims ' + len + ' bytes but only ' + (to - at) + ' remain';
      out.push({ tag: hex, len, depth, off: at, val: bytes.slice(at, at + len), spec: BIN_TAGS[hex] || null });
      at += len;
    }
    return null;
  }

  function u16(v, i) { return (v[i] << 8) | v[i + 1]; }
  function i8(b)     { return b > 127 ? b - 256 : b; }

  // The MANT header's bits (MANT v1.2 Fig 2-2), most significant first — the
  // same fields the ASCII line gives one at a time as 13–24 and after:
  //
  //   byte 0   VV PPP T A D   version, protocol ID, time-stamp request,
  //                           add-path request, destination address in header
  //   byte 1   OOOO RRR K     port, reserved (MANT 1.2: encrypted + two), ACK
  //   byte 2   H LLL NNNN     added header, hop limit, payload length 11–8
  //   byte 3   NNNNNNNN       payload length 7–0
  //   4–5      source address
  //   then     [destination address, 2] [PDU ID, 1] [count, 1 + addresses, 2 each]
  function readMant(v, f) {
    const fields = {
      mantVer: v[0] >> 6, protoId: (v[0] >> 3) & 7, tsReq: (v[0] >> 2) & 1, pathReq: (v[0] >> 1) & 1, daInHdr: v[0] & 1,
      port: v[1] >> 4, reserved: (v[1] >> 1) & 7, ack: v[1] & 1,
      addedHdr: v[2] >> 7, hopLimit: (v[2] >> 4) & 7,
    };
    const out = { fields, payLen: ((v[2] & 0x0f) << 8) | v[3], addr: u16(v, 4), len: v.length };
    let at = 6;
    const need = (n, what) => {
      if (at + n <= v.length) return true;
      f.warn.push('the MANT header\'s flags promise ' + what + ', and the header ends');
      return false;
    };
    if (fields.daInHdr && need(2, 'a destination address')) { fields.dest = u16(v, at); at += 2; }
    if (fields.protoId === 1 && need(1, 'a PDU ID')) { fields.pduId = v[at]; at += 1; }
    if (fields.pathReq && need(1, 'a count of repeater addresses')) {
      const n = v[at]; at += 1;
      if (need(2 * n, n + ' repeater address' + (n === 1 ? '' : 'es'))) {
        fields.path = [];
        for (let k = 0; k < n; k++, at += 2) fields.path.push(u16(v, at));
      }
    }
    return out;
  }

  // One binary frame, from the sync byte to the end of its declared length.
  function parseBinFrame(bytes, at, lineNo, seq) {
    const len   = bytes[at + 6];
    const end   = at + 7 + len;
    const raw   = bytes.slice(at, end);
    const f = blankFrame({
      seq, lineNo, kind: 'bin', byteOff: at, bytes: raw,
      raw: raw.map(hx).join(' '),
      wrapped: false, prefix: null, fields: [], tlv: [],
    });
    const h = f.hdr;
    // Nothing in the binary frame is the receiver's own clock — the ASCII line's
    // date and time fields have no counterpart here, and Ranger's own display
    // stamps its rows from the PC. So the only time a binary capture has is the
    // one inside the payload, and the skew check has nothing to compare.
    h.clockMs = null; h.clockSod = null; h.port = null;
    h.decoder = null; h.hopLimit = null; h.rssi = null;

    const err = tlvRead(raw, 7, raw.length, 0, f.tlv);
    if (err) { f.error = err; return f; }

    const top = {};
    f.tlv.forEach(e => { top[e.tag] = e; });
    // The two containers hold the elements that matter, so they are unpacked in
    // place: the flat list stays in wire order with `depth` marking the nesting,
    // which is what the anatomy view draws.
    ['15', '14'].forEach(tagHex => {
      const c = top[tagHex];
      if (!c) return;
      const kids = [];
      const kerr = tlvRead(c.val, 0, c.val.length, 1, kids);
      if (kerr) { f.warn.push('inside element ' + tagHex + ': ' + kerr); return; }
      kids.forEach(k => { k.off += c.off; top[k.tag] = k; });
      const i = f.tlv.indexOf(c);
      f.tlv.splice(i + 1, 0, ...kids);
    });

    if (top['75']) h.version = top['75'].val[0];
    if (top['18'] && top['18'].len >= 2) h.source = u16(top['18'].val, 0);
    if (top['77']) h.agency = String.fromCharCode.apply(null, top['77'].val);
    if (top['9C2F'] && top['9C2F'].len >= 1) h.rssi = i8(top['9C2F'].val[0]);
    else f.warn.push('no RSSI element (9C2F) in this frame');

    const mant = top['8400'];
    if (mant && mant.len >= 6) {
      h.mant = readMant(mant.val, f);
      Object.assign(h, h.mant.fields);
      h.payLen = h.mant.payLen;
      if (h.source == null) h.source = h.mant.addr;
      else if (h.mant.addr !== h.source)
        f.warn.push('the MANT header address (' + h.mant.addr + ') and the frame\'s source address (' + h.source + ') disagree');
    }

    const pay = top['8401'];
    if (!pay) { f.error = 'no payload element (8401) — nothing to decode'; return f; }
    if (h.payLen != null && h.payLen !== pay.len)
      f.warn.push('the MANT header says ' + h.payLen + ' payload bytes but the payload element carries ' + pay.len);
    h.payLen = pay.len;

    // The received copy and the decoded copy are the same PDU twice over. When
    // they disagree the frame is damaged in a way neither copy admits to on its
    // own, so it is worth saying rather than picking one.
    const buf = top['8411'];
    if (buf && buf.len >= 2 && mant) {
      const pdu = u16(buf.val, 0);
      if (pdu !== mant.len + pay.len)
        f.warn.push('the receive buffer says ' + pdu + ' PDU bytes, but the header and payload add up to ' + (mant.len + pay.len));
      const copy = buf.val.slice(2, 2 + Math.min(pdu, buf.len - 2));
      const split = mant.val.concat(pay.val);
      if (copy.length === split.length && copy.some((b, i) => b !== split[i]))
        f.warn.push('the received copy of the PDU and the decoded copy are not the same bytes');
    }
    if (top['8410'] && top['8410'].len >= 2 && mant) {
      const n = u16(top['8410'].val, 0);
      if (n !== mant.len + pay.len) f.warn.push('the PDU length element says ' + n + ', not ' + (mant.len + pay.len));
    }

    readPayload(f, pay.val);
    return f;
  }

  // Split a hex capture into frames. Frame sync is the "ALERT2" magic and the
  // length byte behind it: anything between one frame's end and the next sync is
  // counted and skipped, which is what makes a wrapped pane, a stray timestamp
  // or a log that starts mid-frame all harmless.
  function splitBinary(text) {
    const { bytes, marks, stats } = hexStream(text);
    const n = bytes.length;
    const scan = scanBinary(bytes, at => lineAt(marks, at));
    let { at, stray } = scan, tail = null;
    if (at + 7 <= n) {
      // The log stops part-way through a frame. Reported, not decoded: half a
      // frame decodes to readings that were never sent.
      tail = { at, want: bytes[at + 6] + 7, got: n - at, lineNo: lineAt(marks, at) };
      at = n;
    }
    stray += Math.max(0, n - at);
    return { frames: scan.frames, stats, stray, tail, total: n };
  }

  // The frames in a byte array, whole ones only. Stops at the first frame the
  // bytes run out in the middle of, or where too few are left to hold a sync,
  // and says where (`at`) — the rest is a pasted capture's tail, or a live
  // feed's next frame still arriving. "ALERT2A," is the RS232 port's ASCII line
  // and never a binary frame (whose first element is 0x75, never a comma), so
  // a feed carrying both does not read its text lines as frames.
  function scanBinary(bytes, lineOf) {
    const frames = [];
    const n = bytes.length;
    let at = 0, stray = 0;
    while (at + 7 <= n) {
      let sync = true;
      for (let k = 0; k < 6; k++) if (bytes[at + k] !== BIN_MAGIC[k]) { sync = false; break; }
      if (sync && bytes[at + 6] === 0x41 && bytes[at + 7] === 0x2C) sync = false;
      if (!sync) { at++; stray++; continue; }
      const len = bytes[at + 6];
      if (at + 7 + len > n) break;
      frames.push(parseBinFrame(bytes, at, lineOf ? lineOf(at) : 0, frames.length));
      at += 7 + len;
    }
    return { frames, at, stray };
  }

  // A live feed's raw bytes (a port, or a log PuTTY wrote "All session
  // output" into), as against hex text: the whole frames, and how many bytes
  // were used — the caller keeps the rest for the next chunk. Bytes that cannot
  // start a sync any more are counted as stray and used up too.
  function parseBinBytes(bytes) {
    const scan = scanBinary(bytes, null);
    let used = scan.at, stray = scan.stray;
    if (used + 7 > bytes.length) {
      // No frame can start before the last six bytes unless they open with
      // part of the sync, so everything ahead of that is spent.
      let keep = bytes.length;
      for (let k = Math.max(used, bytes.length - 6); k < bytes.length; k++) {
        let ok = true;
        for (let j = 0; k + j < bytes.length && j < 6; j++) if (bytes[k + j] !== BIN_MAGIC[j]) { ok = false; break; }
        if (ok) { keep = k; break; }
      }
      stray += keep - used;
      used = keep;
    }
    return { frames: scan.frames, used, stray };
  }

  function parseBin(text) {
    const split = splitBinary(text);
    const frames = split.frames;
    const good = frames.filter(f => !f.error);
    const recs = [], sensors = [];
    good.forEach(f => { f.records.forEach(r => recs.push(r)); f.sensors.forEach(x => sensors.push(x)); });
    const s = split.stats;

    const ingest = [];
    if (s.hexLines) ingest.push(s.hexLines + ' line' + (s.hexLines === 1 ? '' : 's') + ' of hex read as one byte stream');
    if (s.prefixes) ingest.push(s.prefixes + ' bracketed prefix' + (s.prefixes === 1 ? '' : 'es') + ' stripped before the hex');
    if (s.dumps)    ingest.push(s.dumps + ' hex-dump offset column' + (s.dumps === 1 ? '' : 's') + ' stripped');
    if (s.oddTokens) ingest.push(s.oddTokens + ' token' + (s.oddTokens === 1 ? '' : 's') + ' with an odd number of digits dropped — they cannot be split into bytes');
    if (split.stray) ingest.push(split.stray + ' byte' + (split.stray === 1 ? '' : 's') + ' outside any frame skipped');
    if (split.tail)  ingest.push('the capture stops ' + (split.tail.want - split.tail.got) + ' byte(s) into a frame at line ' + split.tail.lineNo);

    return {
      text, mode: 'bin', frames, records: recs, sensors,
      stats: {
        mode: 'bin',
        frames: frames.length,
        wrapped: 0, prefixed: s.prefixes,
        errors: frames.filter(f => f.error).length,
        warned: good.filter(f => f.warn.length).length,
        records: recs.length,
        sensors: sensors.length,
        selfReports: good.filter(f => f.hdr.port === PORT_SELF).length,
        tests: good.filter(f => f.payload && f.payload.ctl.test).length,
        badRecords: recs.filter(r => !r.ok).length + sensors.filter(x => !x.ok).length,
        banners: 0, junk: s.junk,
        bytes: split.total, stray: split.stray, ingest,
        decoders: [], agencies: [...new Set(good.map(f => f.hdr.agency).filter(Boolean))],
        sources: [...new Set(good.map(f => f.hdr.source).filter(x => x != null))],
        firstMs: null, lastMs: null,
        skew: null, skewN: 0, skewSpread: null, bases: null,
      },
    };
  }

  // ── capture-level parse ───────────────────────────────────────────────────────

  // A loop, not Math.max(...xs): spreading a per-row array of more than about
  // 125,000 items overflows the stack (a few months of logger table). Same
  // answers, empty included (-Infinity / Infinity).
  function maxOf(xs) { let m = -Infinity; for (let i = 0; i < xs.length; i++) m = Math.max(m, xs[i]); return m; }
  function minOf(xs) { let m = Infinity; for (let i = 0; i < xs.length; i++) m = Math.min(m, xs[i]); return m; }

  function median(xs) {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function parseAscii(text) {
    const split = splitCapture(text);
    const frames = split.frames.map((src, i) => parseFrame(src, i));

    const good = frames.filter(f => !f.error);
    const recs = [], sensors = [];
    good.forEach(f => { f.records.forEach(r => recs.push(r)); f.sensors.forEach(x => sensors.push(x)); });

    // Each frame's stamp, put on the half-day nearest when the receiver says it
    // arrived (placeStamp), and how far the receiver's clock sits from it.
    // Measured on frames whose structure adds up, from a receiver whose clock
    // is set: a damaged frame's stamp may itself be nonsense.
    const bases = { local: 0, utc: 0, either: 0, none: 0 };
    const skews = [];
    good.forEach(f => {
      if (!f.payload || f.payload.stamp == null || !f.hdr.clockMs) return;
      f.time = placeStamp(f.payload.stamp, f.hdr.clockMs);
      if (f.damaged) return;
      bases[f.time.base || 'none']++;
      // Against the placement that matched — or, where neither did, against the
      // half-day the receiver's own clock is counting, which is the reading the
      // old seconds-since-midnight one was trying to be, less its twelve hours.
      skews.push((f.hdr.clockMs - (f.time.ms != null ? f.time.ms : f.time.local)) / 1000);
    });
    const skew = median(skews);

    const clocks = good.map(f => f.hdr.clockMs).filter(x => x);
    return {
      text, mode: 'ascii', frames, records: recs, sensors,
      stats: {
        mode:      'ascii',
        frames:    frames.length,
        wrapped:   frames.filter(f => f.wrapped).length,
        prefixed:  frames.filter(f => f.prefix).length,
        errors:    frames.filter(f => f.error).length,
        warned:    good.filter(f => f.warn.length).length,
        records:   recs.length,
        sensors:   sensors.length,
        selfReports: good.filter(f => f.hdr.port === PORT_SELF).length,
        tests:     good.filter(f => f.payload && f.payload.ctl.test).length,
        badRecords: recs.filter(r => !r.ok).length + sensors.filter(x => !x.ok).length,
        banners:   split.banners.length,
        junk:      split.junk,
        decoders:  [...new Set(good.map(f => f.hdr.decoder))],
        sources:   [...new Set(good.map(f => f.hdr.source))],
        agencies:  [...new Set(good.map(f => f.hdr.agency))],
        firstMs:   clocks.length ? minOf(clocks) : null,
        lastMs:    clocks.length ? maxOf(clocks) : null,
        skew, skewN: skews.length,
        skewSpread: skews.length ? maxOf(skews) - minOf(skews) : null,
        bases,
      },
    };
  }

  // ── the third way in: Flood-Net's reception log ──────────────────────────────
  //
  // A receiver sending to Flood-Net — a Raspberry Pi decoding ALERT2 off the
  // air with an RTL-SDR, or the Serial Monitor's ERT-A2 card — logs every
  // concentration record it hears to meganet.reception (0047, 0072): its four
  // bytes, the frame's source address (the concentrator), the repeaters it came
  // through, its hop limit and stamp, and the receiver's own decode of the
  // address and value. Editors read a window of it with reception_window().
  //
  // One frame is the rows sharing a receiver, a moment heard, a source, a stamp
  // and a path. What the log does not keep is the MANT header's other bits and
  // the payload's control byte, so those are not drawn — but every record's
  // bytes are, and are decoded here afresh: where the receiver's own decode of
  // a record disagrees with its bytes, the frame says so, which is the check
  // that Flood-Net and the receiver read ALERT2 the same way.
  function parseRx(rows, opts) {
    const o = opts || {};
    const groups = new Map();
    let other = 0;
    (rows || []).forEach(e => {
      if (!e || e.protocol !== 'alert2') { other++; return; }
      const d = e.detail || {};
      const k = [e.point_id, e.heard_at, d.source, d.stamp, (d.path || []).join('>')].join('|');
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    });
    const frames = [];
    let mismatched = 0, rebuilt = 0;
    [...groups.values()].sort((x, y) => Date.parse(x[0].heard_at) - Date.parse(y[0].heard_at)).forEach(g => {
      const e0 = g[0], d = e0.detail || {}, t = Date.parse(e0.heard_at), seq = frames.length;
      const stamp = d.stamp != null && Number.isFinite(Number(d.stamp)) ? Number(d.stamp) : null;
      const f = blankFrame({ kind: 'rx', seq, lineNo: seq + 1, fields: [],
        rx: { point: e0.point_name || e0.point_id, heardMs: t, snr: d.snr_db, fixed: d.fixed, freq: d.freq_mhz,
              app: d.app, fmt: d.fmt, duplicate: g.some(e => (e.detail || {}).duplicate) } });
      f.hdr = { source: d.source != null ? Number(d.source) : null, path: Array.isArray(d.path) ? d.path.map(Number) : null,
                hopLimit: d.hop_limit != null ? Number(d.hop_limit) : null, port: d.port != null ? Number(d.port) : null,
                decoder: null, agency: null, clockMs: Number.isFinite(t) ? t : null,
                rssi: e0.rssi_dbm != null ? Number(e0.rssi_dbm) : null };
      f.payload = { bytes: [], ctl: { test: false, logged: true }, stamp, hdrLen: 0, body: [] };
      g.forEach(e => {
        if (e.alert_id == null) {
          if (e.ok === false) f.error = 'the receiver could not decode this frame' + (e.fault ? ' (' + e.fault + ')' : '');
          else { f.selfReport = true; if (f.hdr.port == null) f.hdr.port = PORT_SELF; }
          return;
        }
        if (f.hdr.port == null) f.hdr.port = PORT_CONC;
        const hex = String(e.payload_hex || '');
        let b = /^[0-9A-Fa-f]{8}$/.test(hex) ? hex.match(/../g).map(x => parseInt(x, 16)) : null;
        const aid = Number(e.alert_id), val = Number(e.value_raw), held = (e.detail || {}).before_s;
        if (!b) {
          // No bytes kept: rebuilt from the receiver's decode, so there is nothing to check it against.
          b = [aid & 0xff, ((val >> 8) << 5) | ((aid >> 8) & 0x1f), val & 0xff, Number(held) || 0];
          rebuilt++;
        }
        const r = decodeRecord(b, f.records.length * REC_BYTES);
        r.frame = f; r.idx = f.records.length; r.ok = e.ok !== false; r.logged = { alertId: aid, value: val, before: held };
        if (r.alertId !== aid || r.value !== val || (held != null && Number(held) !== r.offset)) {
          mismatched++;
          f.warn.push('the receiver logged ' + aid + ' = ' + val + (held != null ? ', held ' + held + ' s' : '')
                    + ', and its own bytes ' + b.map(hx).join(' ') + ' decode to ' + r.alertId + ' = ' + r.value + ', held ' + r.offset + ' s');
        }
        f.records.push(r);
      });
      if (g.some(e => e.alert_id != null && e.ok === false)) damage(f, 'the receiver logged this frame as not decoded cleanly');
      if (f.damaged) f.records.forEach(r => { r.ok = false; });
      if (stamp != null && f.hdr.clockMs) f.time = placeStamp(stamp, f.hdr.clockMs);
      f.raw = 'heard ' + clockText(f.hdr.clockMs) + ' by ' + f.rx.point
            + (f.hdr.source != null ? ' · source ' + f.hdr.source : '')
            + (f.hdr.path && f.hdr.path.length ? ' · via ' + f.hdr.path.join(' → ') : ' · direct')
            + (f.hdr.hopLimit != null ? ' · hop limit ' + f.hdr.hopLimit : '')
            + (stamp != null ? ' · stamp ' + stamp : '')
            + (f.rx.snr != null ? ' · SNR ' + f.rx.snr + ' dB' : '')
            + (f.rx.fixed ? ' · ' + f.rx.fixed + ' bit' + (f.rx.fixed === 1 ? '' : 's') + ' corrected' : '')
            + ' · ' + f.records.map(r => r.bytes.map(hx).join('')).join(' ');
      frames.push(f);
    });

    const good = frames.filter(f => !f.error);
    const recs = [];
    good.forEach(f => f.records.forEach(r => recs.push(r)));
    const bases = { local: 0, utc: 0, either: 0, none: 0 };
    good.forEach(f => { if (f.time && !f.damaged) bases[f.time.base || 'none']++; });
    // Where the receiver is: the reception log carries its position on every
    // row (exact from a GPS, else the station it is filed under).
    const lats = (rows || []).map(e => e && e.lat).filter(x => x != null && isFinite(x));
    const lons = (rows || []).map(e => e && e.lon).filter(x => x != null && isFinite(x));
    const clocks = good.map(f => f.hdr.clockMs).filter(x => x);
    const ingest = [];
    ingest.push((rows || []).length.toLocaleString() + ' reception' + ((rows || []).length === 1 ? '' : 's') + ' from Flood-Net' + (o.label ? ' — ' + String(o.label).replace(/[<>&"]/g, '') : ''));
    if (other) ingest.push(other.toLocaleString() + ' not ALERT2, set aside');
    ingest.push(mismatched
      ? '<b>' + mismatched + ' record' + (mismatched === 1 ? '' : 's') + ' where the receiver\'s decode disagrees with its own bytes</b> — open the frames marked with a warning'
      : 'every record\'s bytes decode here to the address, value and hold the receiver logged');
    if (rebuilt) ingest.push(rebuilt + ' record' + (rebuilt === 1 ? '' : 's') + ' logged without bytes, rebuilt from the receiver\'s decode');
    return {
      text: '', mode: 'rx', frames, records: recs, sensors: [],
      receiver: lats.length && lons.length ? { lat: median(lats), lon: median(lons) } : null,
      stats: {
        mode: 'rx', frames: frames.length, wrapped: 0, prefixed: 0,
        errors: frames.filter(f => f.error).length,
        warned: good.filter(f => f.warn.length).length,
        records: recs.length, sensors: 0,
        selfReports: good.filter(f => f.selfReport).length, tests: 0,
        badRecords: recs.filter(r => !r.ok).length,
        banners: 0, junk: [], ingest, mismatched, rebuilt,
        decoders: [], agencies: [],
        receivers: [...new Set(good.map(f => f.rx.point))],
        sources: [...new Set(good.map(f => f.hdr.source).filter(x => x != null))],
        firstMs: clocks.length ? minOf(clocks) : null,
        lastMs: clocks.length ? maxOf(clocks) : null,
        skew: null, skewN: 0, skewSpread: null, bases,
      },
    };
  }

  // ── the fourth way in: a data logger's table ──────────────────────────────────
  //
  // LoggerTable (logger-table.js) has worked out which column is which; this
  // puts the rows back into frames. Rows of one frame share a source, a stamp
  // and a count of readings, number 1, 2, 3 in order, and were logged within a
  // few seconds of each other; a table without those numbers gets a frame per
  // row. Like the reception log, a row keeps a record's four bytes and not the
  // MANT header's other bits or the payload's control byte, so those are not
  // drawn — and where the row has both the bytes and the logger's own decode,
  // the two are checked against each other.
  function parseTable(text, overrides) {
    const t = typeof LoggerTable !== 'undefined' ? LoggerTable.read(text, overrides) : null;
    const frames = [];
    let mismatched = 0, rebuilt = 0, setAside = 0, copies = 0, prev = null, cur = null;
    const hints = new Map();
    (t && t.ok ? t.rows : []).forEach(row => {
      const same = cur && prev && row.recNo != null && prev.recNo != null && row.recNo === prev.recNo + 1
        && row.source === prev.source && row.stamp === prev.stamp && row.nRecs === prev.nRecs && row.copy === prev.copy
        && (row.ms == null || prev.ms == null || Math.abs(row.ms - prev.ms) <= 5000);
      prev = row;
      let b = row.bytes;
      if (!b && (row.alertId == null || row.value == null)) { setAside++; return; }
      if (!same) {
        cur = blankFrame({ kind: 'table', seq: frames.length, lineNo: row.lineNo, fields: [], rows: [],
                           tbl: { copy: row.copy, timeText: row.timeText } });
        cur.hdr = { source: row.source, path: row.path, hopLimit: row.hopLimit, port: row.port, dest: row.dest, pduId: row.pduId,
                    timeLock: row.timeLock, nRecs: row.nRecs, decoder: null, agency: null, clockMs: row.ms,
                    rssi: row.rssi, snr: row.snr };
        cur.payload = { bytes: [], ctl: { test: !!row.test, logged: true }, stamp: row.stamp, hdrLen: 0, body: [] };
        frames.push(cur);
        if (row.copy) copies++;
      }
      const f = cur;
      if (!b) {
        // No bytes in the table: rebuilt from the logger's decode, so there is nothing to check it against.
        const aid = row.alertId, val = row.value;
        b = [aid & 0xff, ((val >> 8) << 5) | ((aid >> 8) & 0x1f), val & 0xff, Number(row.offset) || 0];
        rebuilt++;
      }
      const r = decodeRecord(b, f.records.length * REC_BYTES);
      r.frame = f; r.idx = f.records.length; r.lineNo = row.lineNo;
      r.logged = { alertId: row.alertId, value: row.value, before: row.offset };
      r.tbl = { stationName: row.stationName, sensorName: row.sensorName, stationNumber: row.stationNumber,
                extras: row.extras, timeText: row.timeText, loggerRec: row.loggerRec, copy: row.copy };
      if (row.bytes && ((row.alertId != null && row.alertId !== r.alertId) || (row.value != null && row.value !== r.value)
                     || (row.offset != null && row.offset !== r.offset))) {
        mismatched++;
        f.warn.push('line ' + row.lineNo + ': the logger wrote ' + row.alertId + ' = ' + row.value
                  + (row.offset != null ? ', held ' + row.offset + ' s' : '') + ', and its own bytes ' + b.map(hx).join(' ')
                  + ' decode to ' + r.alertId + ' = ' + r.value + ', held ' + r.offset + ' s');
      }
      if (row.damaged) damage(f, 'the logger program marked line ' + row.lineNo + ' as damaged');
      if (!hints.has(r.alertId) && (row.stationName || row.stationNumber != null))
        hints.set(r.alertId, { name: row.stationName, number: row.stationNumber, sensor: row.sensorName });
      f.records.push(r);
      f.rows.push(row);
    });

    const bases = { local: 0, utc: 0, either: 0, none: 0 };
    const skews = [];
    frames.forEach(f => {
      if (f.damaged) f.records.forEach(r => { r.ok = false; });
      if (f.hdr.nRecs != null && f.hdr.nRecs !== f.records.length)
        f.warn.push('the frame carried ' + f.hdr.nRecs + ' reading' + (f.hdr.nRecs === 1 ? '' : 's') + ', and the table has '
                  + f.records.length + ' of ' + (f.hdr.nRecs === 1 ? 'it' : 'them'));
      if (f.payload.stamp != null && f.hdr.clockMs) {
        f.time = placeStamp(f.payload.stamp, f.hdr.clockMs);
        if (!f.damaged) {
          bases[f.time.base || 'none']++;
          skews.push((f.hdr.clockMs - (f.time.ms != null ? f.time.ms : f.time.local)) / 1000);
        }
      }
      const lines = f.rows.map(x => x.lineNo);
      f.raw = 'logged ' + (f.hdr.clockMs ? clockText(f.hdr.clockMs) : f.tbl.timeText || '—')
            + ' · table line' + (lines.length > 1 ? 's ' + lines[0] + '–' + lines[lines.length - 1] : ' ' + lines[0])
            + (f.hdr.source != null ? ' · source ' + f.hdr.source : '')
            + (f.hdr.path ? (f.hdr.path.length ? ' · via ' + f.hdr.path.join(' → ') : ' · direct') : '')
            + (f.hdr.hopLimit != null ? ' · hop limit ' + f.hdr.hopLimit : '')
            + (f.payload.stamp != null ? ' · stamp ' + f.payload.stamp : '')
            + (f.hdr.rssi != null ? ' · ' + f.hdr.rssi + ' dBm' : '')
            + (f.tbl.copy ? ' · copy ' + f.tbl.copy : '')
            + ' · ' + f.records.map(r => r.bytes.map(hx).join('')).join(' ');
    });
    const skew = median(skews);
    const recs = [];
    frames.forEach(f => f.records.forEach(x => recs.push(x)));
    const clocks = frames.map(f => f.hdr.clockMs).filter(x => x);

    const ingest = [];
    if (!t) ingest.push('<b>this does not look like a table</b> — a logger table has a heading row and one row per reading');
    else if (!t.ok) ingest.push('<b>no column could be read as the reading</b> — the table needs a column of record bytes (four hex bytes), or an ALERT ID column and a value column. Say which column is which under <i>Columns read</i>');
    else {
      const m = t.meta;
      // The parse runs with no page behind it (the tests), so not core.js's esc.
      const esc = x => String(x == null ? '' : x).replace(/[<>&"]/g, '');
      ingest.push(t.total.toLocaleString() + ' row' + (t.total === 1 ? '' : 's')
        + (m && m.kind === 'toa5' ? ' from a Campbell ' + esc(m.model) + ' logger, station name ' + esc(m.station)
             + (m.program ? ', program ' + esc(m.program) : '') + (m.table ? ', table ' + esc(m.table) : '') : ''));
      const read = t.columns.filter(c => c.field).length;
      ingest.push(read + ' of ' + t.columns.length + ' columns understood, the rest kept as the logger wrote them');
      ingest.push(mismatched
        ? '<b>' + mismatched + ' row' + (mismatched === 1 ? '' : 's') + ' where the logger\'s decode disagrees with its own bytes</b> — open the frames marked with a warning'
        : t.columns.some(c => c.field === 'hex') && t.columns.some(c => c.field === 'alertId')
          ? 'every row\'s bytes decode here to the address and value the logger wrote' : '');
      if (rebuilt) ingest.push(rebuilt + ' reading' + (rebuilt === 1 ? '' : 's') + ' had no bytes, rebuilt from the logger\'s decode');
      if (setAside) ingest.push(setAside + ' row' + (setAside === 1 ? '' : 's') + ' with no reading in, set aside');
      if (copies) ingest.push(copies + ' frame' + (copies === 1 ? ' was' : 's were') + ' a copy of one already heard (the logger\'s Copy column)');
      if (t.skipped.length) ingest.push(t.skipped.length + ' row' + (t.skipped.length === 1 ? '' : 's') + ' of words under the headings skipped');
    }
    return {
      text, mode: 'table', frames, records: recs, sensors: [], table: t, loggerHints: hints,
      stats: {
        mode: 'table', frames: frames.length, wrapped: 0, prefixed: 0,
        errors: frames.filter(f => f.error).length,
        warned: frames.filter(f => f.warn.length).length,
        records: recs.length, sensors: 0, selfReports: 0,
        tests: frames.filter(f => f.payload.ctl.test).length,
        badRecords: recs.filter(r => !r.ok).length,
        banners: 0, junk: [], ingest: ingest.filter(Boolean), mismatched, rebuilt, copies,
        decoders: [], agencies: [],
        sources: [...new Set(frames.map(f => f.hdr.source).filter(x => x != null))],
        firstMs: clocks.length ? minOf(clocks) : null,
        lastMs: clocks.length ? maxOf(clocks) : null,
        skew, skewN: skews.length,
        skewSpread: skews.length ? maxOf(skews) - minOf(skews) : null,
        bases,
      },
    };
  }

  // Which format a capture is in. The two are unmistakable from a few bytes —
  // one starts every line with the literal word ALERT2A, the other carries the
  // same word as hex — so sniffing beats making the operator classify a paste
  // they may not have looked at. A file holding both (an operator logging one
  // port after the other into the same file) reads as whichever yields more
  // frames, and the summary says which was chosen.
  const BIN_MAGIC_HEX = /4\s*1\W*4\s*C\W*4\s*5\W*5\s*2\W*5\s*4\W*3\s*2/i;

  function parse(text, mode, overrides) {
    const src = String(text || '');
    if (mode === 'ascii') return parseAscii(src);
    if (mode === 'bin')   return parseBin(src);
    if (mode === 'table') return parseTable(src, overrides);

    const hasAscii = src.indexOf(TAG) >= 0;
    const hasBin   = BIN_MAGIC_HEX.test(src);
    // A logger's table names neither, and says so in its heading row.
    if (!hasAscii && typeof LoggerTable !== 'undefined' && LoggerTable.looksLike(src)) return mark(parseTable(src, overrides), 'auto');
    if (hasAscii && !hasBin) return mark(parseAscii(src), 'auto');
    if (hasBin && !hasAscii) return mark(parseBin(src), 'auto');
    if (!hasAscii && !hasBin) return mark(parseAscii(src), 'auto');   // nothing recognisable; the ASCII path reports why
    const a = parseAscii(src), b = parseBin(src);
    const aN = a.stats.frames - a.stats.errors, bN = b.stats.frames - b.stats.errors;
    return mark(bN > aN ? b : a, 'auto');
  }

  function mark(p, how) { p.detected = how; return p; }

  // ── station resolution ────────────────────────────────────────────────────────
  //
  // An ALERT address is only unique within a region. MegaNet's database is
  // national, so ids get reused — 604 of its 5122 addresses belong to more than
  // one station, and a Queensland reading whose id is also a Victorian station's
  // will match both. The capture itself settles most of them: every frame in a
  // file came through one receiver, so the readings are all from one corner of
  // the country. Addresses that match exactly one station fix where that corner
  // is, and an ambiguous address then resolves to whichever candidate is near it.
  //
  // What this deliberately does not do is force a winner. Two stations 6 km apart
  // sharing the same ids (Wamuran McClintock Rd and Wamuran Eureka Ct do) cannot
  // be told apart by anything in the frame, and guessing between them would be
  // worse than saying so — those are reported as ambiguous, with a pin so an
  // operator who knows the answer can record it for the rest of the capture.

  const GAP_KM = 100;   // how much closer the winner must be before it is called resolved
  // How far from the receiver (or, with no position for it, from the middle of
  // the capture) a matched station is called far. Not a radio range — an ALERT2
  // repeater on a range carries a long way, and a concentrator can be gathering
  // a network a state line away. It is the distance past which a match is
  // worth a second look: on the Pi capture behind it, real stations came in
  // from 180 km and misheard words landed from 200 km to 1,600 km.
  const FAR_KM = 250;

  // A median weighted by how much each value counts. The capture's middle is
  // fixed by its anchors, and an anchor heard two hundred times is a station;
  // one heard once may be a misheard word that happens to match one.
  function wmedian(xs, ws) {
    const order = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b]);
    const half = ws.reduce((a, b) => a + b, 0) / 2;
    let acc = 0;
    for (const i of order) { acc += ws[i]; if (acc >= half) return xs[i]; }
    return null;
  }

  const idx = { src: null, byId: null, byA2: null };
  function alertIndex() {
    if (!state.data || !Array.isArray(state.data.stations)) return new Map();
    if (idx.src !== state.data) {
      idx.src = state.data;
      idx.byId = new Map();
      // An ALERT2 gauge is named by its own address — the station's
      // alert2_station_id — and a sensor by its slot on it (0024).
      idx.byA2 = new Map();
      state.data.stations.forEach(s => {
        if (s.alert2_station_id == null) return;
        const k = Number(s.alert2_station_id);
        if (!idx.byA2.has(k)) idx.byA2.set(k, []);
        idx.byA2.get(k).push(s);
      });
      state.data.stations.forEach(s => {
        const types = new Map();
        stationSensors(s).forEach(se => {
          if (!se || se.alert_id == null) return;
          if (!types.has(se.alert_id)) types.set(se.alert_id, new Set());
          if (se.type) types.get(se.alert_id).add(se.type);
        });
        types.forEach((tset, aid) => {
          if (!idx.byId.has(aid)) idx.byId.set(aid, []);
          idx.byId.get(aid).push({ station: s, types: [...tset] });
        });
      });
    }
    return idx.byId;
  }

  function kmApart(aLat, aLon, bLat, bLon) {
    const dLat = (aLat - bLat) * 111.32;
    const dLon = (aLon - bLon) * 111.32 * Math.cos((aLat + bLat) / 2 * Math.PI / 180);
    return Math.sqrt(dLat * dLat + dLon * dLon);
  }

  function resolve(parsed) {
    const byId = alertIndex();
    const seen = new Map(), clean = new Map();
    parsed.records.forEach(r => {
      if (!r.ok) return;
      seen.set(r.alertId, (seen.get(r.alertId) || 0) + 1);
      const ones = r.ones != null ? r.ones : onesOf(r.alertId, r.value || 0);
      if (ones < BIT_HEAVY) clean.set(r.alertId, (clean.get(r.alertId) || 0) + 1);
    });

    const anchors = [], weights = [];
    seen.forEach((n, aid) => {
      const c = byId.get(aid), w = clean.get(aid) || 0;
      if (w && c && c.length === 1 && c[0].station.lat != null && c[0].station.lon != null) { anchors.push(c[0].station); weights.push(w); }
    });
    // Median, not mean: one station on the far side of the country would drag a
    // mean far enough to start picking the wrong candidates for everything else.
    // Weighted by the anchor's readings that do not look misheard, because a
    // receiver hearing a concentrator that mishears sees hundreds of one-off
    // addresses, each matching a station somewhere in the country — counted
    // one apiece they outvote the real network and walk the middle of the
    // capture interstate.
    const centre = anchors.length
      ? { lat: wmedian(anchors.map(s => s.lat), weights), lon: wmedian(anchors.map(s => s.lon), weights), n: anchors.length }
      : null;
    // Distances are from the receiver where the capture says where it is (the
    // reception log does), and from that middle otherwise.
    // Or from where the person reading said the receiver was (receiverPos),
    // which wins: it is the one thing they told the tab outright.
    const set = receiverPos();
    const rx = set || (parsed.receiver && parsed.receiver.lat != null && parsed.receiver.lon != null ? parsed.receiver : null);
    const ref = rx ? { lat: rx.lat, lon: rx.lon, kind: 'receiver', how: set ? 'set' : 'log', label: set ? set.label : '',
                       desc: set ? set.desc || '' : '', stationNumber: set ? set.stationNumber || null : null,
                       stationId: set && set.stationId != null ? set.stationId : null }
              : centre ? { lat: centre.lat, lon: centre.lon, kind: 'capture' } : null;

    const out = new Map();
    seen.forEach((count, aid) => {
      const cands = (byId.get(aid) || []).map(c => {
        const st = c.station;
        const others = stationAlertIds(st).filter(x => x !== aid);
        return {
          station: st, types: c.types,
          distKm: (ref && st.lat != null && st.lon != null) ? kmApart(ref.lat, ref.lon, st.lat, st.lon) : null,
          siblings: others.filter(x => seen.has(x)).length,
          siblingsTotal: others.length,
        };
      });
      cands.sort((a, b) => ((a.distKm == null ? Infinity : a.distKm) - (b.distKm == null ? Infinity : b.distKm))
                        || (b.siblings - a.siblings));

      const pin = state.a2.picks[aid];
      // A logger table may say which station it means, by number.
      const hint = parsed.loggerHints ? parsed.loggerHints.get(aid) : null;
      const byNumber = hint && hint.number != null
        ? cands.filter(c => c.station.station_number != null && String(c.station.station_number) === String(hint.number)) : [];
      let conf, chosen = null;
      if (!cands.length) conf = 'unknown';
      else if (pin != null && cands.some(c => c.station.id === pin)) { chosen = cands.find(c => c.station.id === pin); conf = 'pinned'; }
      else if (cands.length === 1) { chosen = cands[0]; conf = 'sole'; }
      else if (byNumber.length === 1) { chosen = byNumber[0]; conf = 'logger'; }
      else {
        chosen = cands[0];
        const a = cands[0], b = cands[1];
        if (a.distKm != null && b.distKm != null && b.distKm - a.distKm >= GAP_KM) conf = 'resolved';
        else if (a.siblings > b.siblings) conf = 'likely';
        else conf = 'ambiguous';
      }
      out.set(aid, { aid, count, cands, chosen, conf,
                     kind: chosen ? kindOf(chosen.types) : null,
                     far: !!(chosen && chosen.distKm != null && chosen.distKm > FAR_KM),
                     // Only worth asking the bundled national address file about
                     // ids MegaNet has never heard of.
                     // A logger table's own name for it comes first: it is
                     // the name the network that sent it gives it.
                     fileName: cands.length ? null
                       : hint && hint.name ? { text: hint.name, logger: true } : Packets.stationName(aid) });
    });
    // Self-report values, by gauge and sensor slot. No geography to settle:
    // an ALERT2 address is the gauge's own, set when it was commissioned, so it
    // matches one station or none — two is a database to fix, and says so.
    const byA2 = new Map();
    (parsed.sensors || []).forEach(x => {
      const key = a2Key(x.source, x.sensor);
      const e = byA2.get(key);
      if (e) { e.count++; return; }
      const sts = (idx.byA2 && x.source != null ? idx.byA2.get(Number(x.source)) : null) || [];
      const st = sts.length === 1 ? sts[0] : null;
      const se = st ? stationSensors(st).find(z => z && z.alert2_sensor_id != null && Number(z.alert2_sensor_id) === x.sensor) : null;
      const types = se && se.type ? [se.type] : [];
      byA2.set(key, { key, count: 1, cands: sts.map(z => ({ station: z, types: [] })),
                      chosen: st ? { station: st, types } : null,
                      conf: !sts.length ? 'unknown' : st ? 'sole' : 'ambiguous',
                      kind: kindOf(types.length ? types : [SENSOR_NAMES[x.sensor] || '']), fileName: null, a2: true });
    });
    return { byAlertId: out, byA2, centre, ref, anchors: anchors.length,
             far: [...out.values()].filter(r => r.far).length,
             ambiguous: [...out.values()].filter(r => r.conf === 'ambiguous' || r.conf === 'likely').length,
             unknown: [...out.values()].filter(r => r.conf === 'unknown').length
                    + [...byA2.values()].filter(r => r.conf === 'unknown').length };
  }

  // The identity a self-report value is stored under (0024): a2:<gauge>/<sensor>.
  function a2Key(source, sensor) { return source + '/' + sensor; }

  function kindOf(types) {
    const t = (types || []).join(' ').toLowerCase();
    if (/batt/.test(t)) return 'battery';
    if (/rain/.test(t)) return 'rain';
    if (/level|stage|ahd|height/.test(t)) return 'level';
    return null;
  }

  // Engineering values are an interpretation laid over the reading, not part of
  // it, so only the two that the reference capture actually supports are offered.
  // Battery values cluster at 130–142 across 213 readings, which is 13.0–14.2 V
  // and nothing else; rainfall counts step up one at a time, which is a tipping
  // bucket. Water level is left as raw counts because its scale is set per site
  // and the capture gives no way to tell which — a number invented here would
  // read like a measurement.
  //
  // `st` is the station the address resolved to, if any (see rowsFor /
  // stationRollup). When it carries a recorded TBRGbucketSize that wins; the
  // per-capture "mm per tip" box (a.mmPerTip, default 0.2) is a fallback for
  // everything else, not the only source any more. Either way the rule text
  // says which one was used — a converted millimetre value that doesn't say
  // that is exactly the kind of number that ends up in a report.
  function engValue(kind, raw, st) {
    const a = state.a2;
    if (!a.eng) return null;
    if (kind === 'battery' && a.battDiv > 0) return { text: (raw / a.battDiv).toFixed(1) + ' V',  rule: 'raw ÷ ' + a.battDiv };
    if (kind === 'rain') {
      const bucket = bucketSizeMm(st);
      const mmPerTip = bucket.recorded ? bucket.mm : a.mmPerTip;
      if (!(mmPerTip > 0)) return null;
      const mm = raw * mmPerTip;
      const source = bucket.recorded ? `recorded for ${st.name}`
                   : st ? `assumed — not recorded for ${st.name}`
                        : 'assumed — no station resolved';
      return { text: (Math.round(mm * 100) / 100) + ' mm',
               rule: 'raw × ' + mmPerTip + ' mm per tip (' + source + '), cumulative' };
    }
    return null;
  }

  // ── formatting helpers ────────────────────────────────────────────────────────

  function hx(b)   { return b.toString(16).toUpperCase().padStart(2, '0'); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function hms(sod) {
    if (sod == null) return '—';
    const s = Math.floor(sod);
    return pad2(Math.floor(s / 3600)) + ':' + pad2(Math.floor(s / 60) % 60) + ':' + pad2(s % 60);
  }
  function clockText(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
         + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  function isoText(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
         + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  // "12 h 00 m 01 s", for the clock-skew note. Signed, because which way the
  // clock is wrong is the whole point.
  function durText(sec) {
    const neg = sec < 0; let s = Math.round(Math.abs(sec));
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60);   s -= m * 60;
    const bits = [];
    if (h) bits.push(h + ' h');
    if (m) bits.push(m + ' m');
    if (s || !bits.length) bits.push(s + ' s');
    return (neg ? '−' : '') + bits.join(' ');
  }

  const CONF = {
    sole:      { badge: 'ok',   text: 'unique',    note: 'only one station in the database carries this address' },
    pinned:    { badge: 'ok',   text: 'pinned',    note: 'you chose this station for this address' },
    logger:    { badge: 'ok',   text: 'by logger', note: 'several stations share this address; the logger table named this one by its station number' },
    resolved:  { badge: 'ok',   text: 'resolved',  note: 'several stations share this address; the others are far outside this capture\'s area' },
    likely:    { badge: 'warn', text: 'likely',    note: 'several nearby candidates — this one has more of its other addresses in the capture' },
    ambiguous: { badge: 'bad',  text: 'ambiguous', note: 'candidates too close together to choose between — pin one below' },
    unknown:   { badge: 'bad',  text: 'no match',  note: 'no station in the database carries this address' },
  };

  // ── derived views over the parse ──────────────────────────────────────────────

  // The parse is cached against the exact text it came from, so switching views,
  // toggling a scale or pinning a station re-renders without re-reading the
  // capture — but pasting one character does re-read it.
  function current() {
    const a = state.a2;
    // Receptions read from the datastore stand in for a capture until one is
    // pasted: the box wins whenever it holds anything.
    if (a.rx && !a.text.trim()) {
      const rkey = 'rx|' + a.rx.loadedAt + '|' + a.rxPoint;
      if (!a.parsed || a.parsedKey !== rkey) {
        const rows = a.rxPoint ? a.rx.rows.filter(e => e.point_id === a.rxPoint) : a.rx.rows;
        const pt = rows.length ? rows[0].point_name || rows[0].point_id : 'every receiver';
        a.parsed = parseRx(rows, { label: pt + ', ' + clockText(a.rx.from) + ' → ' + clockText(a.rx.to)
                                          + (a.rx.capped ? ' — the newest ' + a.rx.rows.length.toLocaleString() + ' receptions of the window' : '') });
        a.parsedKey = rkey;
      }
      return a.parsed;
    }
    const key = a.mode + ' ' + JSON.stringify(a.tableMap || {}) + ' ' + a.text;
    if (!a.parsed || a.parsedKey !== key) {
      a.parsed = a.text.trim() ? parse(a.text, a.mode, a.tableMap) : null;
      a.parsedKey = key;
    }
    return a.parsed;
  }

  // One row per reading: a concentration record's ALERT id and value, or a
  // self-report's gauge, sensor and value — in capture order, so a frame's
  // readings stay together whichever kind it carried.
  function rowsFor(p, res) {
    const a = state.a2;
    const rows = [];
    p.frames.forEach(f => {
      if (f.error) return;
      f.records.forEach(r => {
        const info = res.byAlertId.get(r.alertId);
        const st = info && info.chosen ? info.chosen.station : null;
        const kind = info ? info.kind : null;
        if (a.onlyErrors && r.ok && !f.warn.length) return;
        if (a.hideUnknown && !st) return;
        if (a.hideHeavy && r.ones >= BIT_HEAVY) return;
        rows.push({ r, f, info, st, kind, key: selKey(st, r.alertId), eng: engValue(kind, r.value, st) });
      });
      f.sensors.forEach(x => {
        const info = res.byA2 ? res.byA2.get(a2Key(x.source, x.sensor)) : null;
        const st = info && info.chosen ? info.chosen.station : null;
        const kind = info ? info.kind : null;
        if (a.onlyErrors && x.ok && !f.warn.length) return;
        if (a.hideUnknown && !st) return;
        rows.push({ x, r: x, f, info, st, kind, key: selKey(st, 'a2:' + a2Key(x.source, x.sensor)),
                    eng: a2Eng(x, kind, st) });
      });
    });
    return rows;
  }

  // A self-report value carries its own units — the gauge's, whatever it was
  // set up to send — so the counts-to-units scales are offered only where the
  // value is a whole count, the way the concentration records' always are.
  function a2Eng(x, kind, st) {
    return x.value != null && !x.float && !x.time && Number.isInteger(x.value) ? engValue(kind, x.value, st) : null;
  }

  // How a self-report value reads, with its format where that is not obvious.
  function a2ValueText(x) {
    if (x.text != null) return '"' + x.text + '"';
    if (x.value == null) return '—';
    return String(x.value);
  }

  // When a reading was taken, as one shows it: the clock time the frame's
  // stamp was placed at (placeStamp), less the seconds a repeater held it — or,
  // with nothing to place it against (the USB framing carries no clock), the
  // half-day count read both ways, since it cannot say which half it is. `sort`
  // orders readings either way.
  function readingWhen(f, offset) {
    const t = f.payload && f.payload.stamp;
    if (t == null) return f.hdr.clockMs ? { text: clockText(f.hdr.clockMs).slice(11), sort: f.hdr.clockMs } : { text: '—', sort: null };
    if (f.time) {
      const ms = (f.time.ms != null ? f.time.ms : f.time.local) - (offset || 0) * 1000;
      return { text: clockText(ms).slice(11), sort: ms, iso: isoText(ms) };
    }
    const h = (((t - (offset || 0)) % HALF_DAY) + HALF_DAY) % HALF_DAY;
    return { text: hms(h) + ' or ' + hms(h + HALF_DAY), sort: h };
  }

  // A concentration record's own time in the half-day: the frame's stamp less
  // the seconds the repeater held the reading (its fourth byte). Null for a
  // frame that carries no stamp.
  function recStamp(f, r) {
    const t = f.payload && f.payload.stamp;
    if (t == null) return null;
    return (((t - ((r && r.offset) || 0)) % HALF_DAY) + HALF_DAY) % HALF_DAY;
  }

  // What the table and the map agree to call one thing. A station carries three
  // or four ALERT addresses — rain, level, battery — and is one pin, so clicking
  // it has to light up every row it sent, not just the address that happens to
  // be under the cursor. Addresses that match no station keep their own key so
  // they still select as a unit, they just have nowhere to be drawn.
  function selKey(st, aid) { return st ? 'S' + st.id : 'A' + aid; }

  function stationRollup(p, res) {
    const by = new Map();
    p.frames.forEach(f => {
      if (f.error) return;
      f.records.forEach(r => {
        if (!r.ok) return;
        let e = by.get(r.alertId);
        if (!e) by.set(r.alertId, e = { aid: r.alertId, n: 0, heavy: 0, first: null, last: null, min: Infinity, max: -Infinity, lastVal: null, rssi: [] });
        e.n++;
        if (r.ones >= BIT_HEAVY) e.heavy++;
        const w = readingWhen(f, r.offset);
        if (w.sort != null && (e.first === null || w.sort < e.first.sort)) e.first = w;
        if (w.sort == null || e.last === null || w.sort >= e.last.sort) { e.last = w; e.lastVal = r.value; }
        e.min = Math.min(e.min, r.value);
        e.max = Math.max(e.max, r.value);
        if (f.hdr.rssi != null) e.rssi.push(f.hdr.rssi);
      });
    });
    p.frames.forEach(f => {
      if (f.error) return;
      f.sensors.forEach(x => {
        if (!x.ok || x.value == null || !Number.isFinite(x.value)) return;
        const aid = 'a2:' + a2Key(x.source, x.sensor);
        let e = by.get(aid);
        if (!e) by.set(aid, e = { aid, a2: x, n: 0, first: null, last: null, min: Infinity, max: -Infinity, lastVal: null, rssi: [] });
        e.n++;
        const w = readingWhen(f, 0);
        if (w.sort != null && (e.first === null || w.sort < e.first.sort)) e.first = w;
        if (w.sort == null || e.last === null || w.sort >= e.last.sort) { e.last = w; e.lastVal = x.value; }
        e.min = Math.min(e.min, x.value);
        e.max = Math.max(e.max, x.value);
        if (f.hdr.rssi != null) e.rssi.push(f.hdr.rssi);
      });
    });
    return [...by.values()].map(e => {
      const info = e.a2 ? (res.byA2 ? res.byA2.get(a2Key(e.a2.source, e.a2.sensor)) : null) : res.byAlertId.get(e.aid);
      const st = info && info.chosen ? info.chosen.station : null;
      return Object.assign(e, { info, st, key: selKey(st, e.aid),
                                kind: info ? info.kind : null, eng: engValue(info ? info.kind : null, e.lastVal, st),
                                rssiMed: median(e.rssi), rssiBest: e.rssi.length ? maxOf(e.rssi) : null,
                                rssiWorst: e.rssi.length ? minOf(e.rssi) : null });
    }).sort((x, y) => (typeof x.aid === 'number' ? 0 : 1) - (typeof y.aid === 'number' ? 0 : 1)
                    || (typeof x.aid === 'number' ? x.aid - y.aid : String(x.aid).localeCompare(String(y.aid), undefined, { numeric: true })));
  }

  // ── RSSI ──────────────────────────────────────────────────────────────────────
  //
  // The whole reason the binary format is worth reading. The bands are indicative
  // rather than a specification: the reference capture runs −81 to −114 dBm and
  // an ERT-A2 is usable to about −115, so the scale is laid out over the range a
  // real network actually occupies. It colours the map pins and the table cells,
  // and it is deliberately the same scale in both.
  //
  // The colours are tokens, not literals (#140). These are drawn on the page's
  // own ground — a bar beside a number, a legend dot, a map pin — so unlike the
  // bit cells, which paint their own ground, they have to clear 3:1 against
  // whichever theme is up, and measured they did not: "weak" was 2.46:1 on the
  // dark panel. `token` is what the CSS reads; `color` stays as the light
  // theme's literal, and is the fallback for the one consumer that cannot take
  // a var() — Leaflet, which needs a resolved colour for the pin fill.
  const RSSI_BANDS = [
    { max: Infinity, min: -90,      token: '--rssi-strong',   color: '#137a3b', label: 'strong',   note: 'above −90 dBm' },
    { max: -90,      min: -100,     token: '--rssi-good',     color: '#5a9e18', label: 'good',     note: '−90 to −100 dBm' },
    { max: -100,     min: -107,     token: '--rssi-fair',     color: '#b98511', label: 'fair',     note: '−100 to −107 dBm' },
    { max: -107,     min: -112,     token: '--rssi-marginal', color: '#d4691f', label: 'marginal', note: '−107 to −112 dBm' },
    { max: -112,     min: -Infinity, token: '--rssi-weak',    color: '#b3261e', label: 'weak',    note: 'below −112 dBm' },
  ];

  // In CSS, the token itself — so a theme change repaints the bar and the dot
  // without this tab re-rendering. Resolved to a literal only for Leaflet.
  const bandVar   = b => 'var(' + b.token + ')';
  const bandColor = b => cssVar(b.token, b.color);
  function rssiBand(v) {
    if (v == null) return null;
    return RSSI_BANDS.find(b => v > b.min && v <= b.max) || RSSI_BANDS[RSSI_BANDS.length - 1];
  }
  function rssiCell(v) {
    if (v == null) return '<span class="spec">—</span>';
    const b = rssiBand(v);
    return '<span class="a2-rssi" style="--rssi:' + bandVar(b) + '" title="' + esc(b.label + ' — ' + b.note) + '">'
         + v + '<i>dBm</i></span>';
  }

  // ── rendering: shared bits ────────────────────────────────────────────────────

  function stationCell(info) {
    if (!info) return '<span class="stn none">—</span>';
    if (info.conf === 'unknown') {
      const f = info.fileName;
      return f && !f.none
        ? '<span class="stn">' + esc(f.text) + '</span> ' + (f.logger
            ? '<span class="badge warn" title="No station in Flood-Net carries this address; this is the name the logger table gave it">logger\'s name</span>'
            : '<span class="badge warn">address file</span>')
        : '<span class="stn none">no match</span>';
    }
    const c = CONF[info.conf];
    return stationLink(info.chosen.station)
         + (info.conf === 'sole' ? '' : ' <span class="badge ' + c.badge + '" title="' + esc(c.note) + '">' + c.text + '</span>')
         + (info.far ? ' <span class="badge warn" title="' + esc('This station is ' + Math.round(info.chosen.distKm)
             + ' km away. A match that far out is worth checking on the Where the IDs come from view: a misheard legacy word lands on whatever station happens to carry the address it turned into.')
             + '">' + Math.round(info.chosen.distKm) + ' km</span>' : '');
  }

  // What the distances are measured from.
  function refName(res) {
    return res && res.ref ? (res.ref.kind === 'receiver' ? 'the receiver' + (res.ref.label ? ' at ' + res.ref.label : '') : 'the middle of this capture') : 'nowhere yet';
  }

  // A named station is a station the operator will want to look at in full —
  // its sensors, its network, its position — and all of that already exists one
  // tab across. goToStation selects the row there, scrolls it into view and
  // pans that map to it, so the name is the shortest path to the rest of what
  // MegaNet knows about the site the reading came from.
  //
  // stopPropagation because these rows are themselves clickable: without it,
  // following the link would also fire the row's own map selection on the way
  // out of a tab that is about to be replaced.
  //
  // A button, not an href-less anchor (#140): the action is in-page, and an
  // anchor without a real href is invisible to the keyboard.
  function stationLink(st) {
    return '<button type="button" class="link-btn stn a2-stlink" onclick="event.stopPropagation();goToStation(\''
         + escAttr(st.id) + '\')" title="Open ' + escAttr(st.name) + ' on the Stations tab">'
         + esc(st.name) + '</button>';
  }

  function valueCell(row) {
    if (row.x) {
      const eng = row.eng ? '<div class="spec a2-follow" title="' + esc(row.eng.rule) + '">' + esc(row.eng.text) + '</div>' : '';
      return '<span class="val">' + esc(a2ValueText(row.x)) + '</span> <span class="spec">' + esc(row.x.type) + '</span>' + eng;
    }
    const full = (row.r.value === FULL_SCALE
      ? ' <span class="badge warn" title="11 bits all set — over-range, or a sensor reading nothing">full scale</span>' : '')
      + (row.r.ones >= BIT_HEAVY
      ? ' <span class="badge warn" title="' + row.r.ones + ' of its 24 address and value bits are 1 — what a legacy word misheard before it was concentrated looks like. See Where the IDs come from.">looks misheard</span>' : '');
    const eng = row.eng ? '<div class="spec a2-follow" title="' + esc(row.eng.rule) + '">' + esc(row.eng.text) + '</div>' : '';
    return '<span class="val">' + row.r.value + '</span>' + full + eng;
  }

  function typeCell(info, x) {
    if (x && (!info || !info.chosen || !info.chosen.types.length))
      return '<span class="spec">' + esc(x.name ? x.name + (x.sensor <= 8 ? ' (usual ID)' : '') : 'sensor ' + x.sensor) + '</span>';
    if (!info || !info.chosen) return '<span class="spec">—</span>';
    return '<span class="spec">' + esc(info.chosen.types.join(', ') || '—') + '</span>';
  }

  // ── rendering: frame anatomy ──────────────────────────────────────────────────
  //
  // The point of this view: every byte on the wire, coloured by what it means,
  // sitting directly above the reading it produced. The packed byte gets its own
  // bit row because that is the one place the encoding stops being obvious —
  // three bits of data value living in the top of an address byte.

  function fieldChips(f) {
    let html = '<div class="a2-chips">';
    FIELDS.forEach((spec, i) => {
      const v = f.fields[i];
      if (v === undefined) return;
      html += '<span class="a2-chip r-' + spec.role + (spec.sure ? '' : ' unsure') + '" title="'
            + esc(spec.label + (spec.note ? ' — ' + spec.note : '')) + '">'
            + '<b>' + esc(v) + '</b><i>' + esc(spec.label) + '</i></span>';
    });
    html += '</div>';
    return html;
  }

  // The binary frame's equivalent. A TLV stream has no fixed field list to lay
  // out, so this draws what the frame actually contained, in wire order, with
  // the two containers' children indented under them — and the value rendered
  // as whatever its tag says it is rather than as bare hex.
  function tlvChips(f) {
    let html = '<div class="a2-tlv">';
    f.tlv.forEach(e => {
      const spec = e.spec;
      const role = spec ? spec.role : 'bad';
      const label = spec ? spec.label : 'unknown element';
      const note = spec ? spec.note : 'Not an element this decoder has seen; its bytes are shown raw.';
      html += '<div class="a2-tlvrow" style="--depth:' + e.depth + '">'
            + '<span class="a2-chip r-' + role + (spec && spec.sure ? '' : ' unsure')
            + '" title="' + esc(label + ' — ' + note) + '"><b>' + e.tag + '</b><i>' + esc(label) + '</i></span>'
            + '<code class="a2-tlvlen">' + e.len + ' B</code>'
            + '<span class="a2-tlvval">' + tlvValue(e) + '</span>'
            + '</div>';
    });
    html += '</div>';
    return html;
  }

  function tlvValue(e) {
    const raw = '<code>' + e.val.map(hx).join(' ') + '</code>';
    const kind = e.spec ? e.spec.kind : null;
    if (kind === 'container') return '<span class="spec">' + e.len + ' bytes of nested elements, below</span>';
    if (kind === 'u8'  && e.len >= 1) return '<b>' + e.val[0] + '</b> ' + raw;
    if (kind === 'u16' && e.len >= 2) return '<b>' + u16(e.val, 0) + '</b> ' + raw;
    if (kind === 'i8'  && e.len >= 1) return rssiCell(i8(e.val[0])) + ' ' + raw;
    if (kind === 'ascii') return '<b>' + esc(String.fromCharCode.apply(null, e.val)) + '</b> ' + raw;
    if (kind === 'mant' && e.len >= 6) {
      const m = readMant(e.val, { warn: [] }), x = m.fields;
      return 'port <b>' + x.port + '</b> <span class="spec">(' + (x.port === PORT_SELF ? 'self-report' : x.port === PORT_CONC ? 'ALERT concentration' : 'unknown') + ')</span> · '
           + 'hop limit <b>' + x.hopLimit + '</b> · '
           + '<b>' + m.payLen + '</b> <span class="spec">payload bytes</span> · '
           + '<b>' + m.addr + '</b> <span class="spec">source</span>'
           + (x.dest != null ? ' · destination <b>' + x.dest + '</b>' : '')
           + (x.pduId != null ? ' · PDU ID <b>' + x.pduId + '</b>' : '')
           + (x.path ? ' · via <b>' + (x.path.join(' → ') || 'none yet') + '</b>' : '') + ' ' + raw;
    }
    if (kind === 'buf' && e.len >= 2) {
      const n = u16(e.val, 0);
      const pad = Math.max(0, e.len - 2 - n);
      return '<code>' + e.val.slice(2, 2 + n).map(hx).join(' ') + '</code>'
           + (pad ? ' <span class="spec">+ ' + pad + ' × ' + hx(BIN_FILL) + ' fill</span>' : '');
    }
    if (kind === 'payload') return '<span class="spec">decoded below</span> ' + raw;
    return raw;
  }

  // A reception-log frame's equivalent of the header chips: what the receiver
  // wrote down about it.
  function rxChips(f) {
    const h = f.hdr, x = f.rx;
    const chip = (v, label, role, note) => '<span class="a2-chip r-' + role + '" title="' + esc(label + (note ? ' — ' + note : '')) + '">'
      + '<b>' + esc(String(v)) + '</b><i>' + esc(label) + '</i></span>';
    return '<div class="a2-chips">'
      + chip(x.point, 'Receiver', 'ident', 'the Flood-Net point that heard it')
      + chip(clockText(h.clockMs), 'Heard', 'time', 'by the receiver\'s clock')
      + (h.source != null ? chip(h.source, 'Source address', 'addr', 'the concentrator: the ALERT2 station that heard the legacy words and wrapped them') : '')
      + chip(h.path && h.path.length ? h.path.join(' → ') : 'direct', 'Path', 'addr', 'the repeaters the add-path service named, first to last')
      + (h.hopLimit != null ? chip(h.hopLimit, 'Hop limit', 'status', 'repeats it may still take') : '')
      + (f.payload.stamp != null ? chip(f.payload.stamp, 'Stamp', 'time', 'seconds since the most recent 00:00 or 12:00') : '')
      + (x.snr != null ? chip(x.snr + ' dB', 'SNR', 'status') : '')
      + (h.rssi != null ? chip(h.rssi + ' dBm', 'RSSI', 'status') : '')
      + (x.fixed != null ? chip(x.fixed, 'Bits corrected', 'status', 'by ALERT2\'s error correction on the way to this receiver — the ALERT2 hop only') : '')
      + (x.freq != null ? chip(x.freq + ' MHz', 'Frequency', 'ident') : '')
      + (x.app ? chip(x.app, 'Decoder', 'ident') : '')
      + '</div>';
  }

  // A logger table's frame: what the logger wrote about it. Each chip's
  // meaning is the one the Columns read panel gives the column.
  function tableChips(f) {
    const h = f.hdr, lines = (f.rows || []).map(x => x.lineNo);
    const m = k => (typeof LoggerTable !== 'undefined' && LoggerTable.field(k) ? LoggerTable.field(k).meaning : '');
    const chip = (v, label, role, note) => '<span class="a2-chip r-' + role + '" title="' + esc(label + (note ? ' — ' + note : '')) + '">'
      + '<b>' + esc(String(v)) + '</b><i>' + esc(label) + '</i></span>';
    return '<div class="a2-chips">'
      + chip(lines.length > 1 ? lines[0] + '–' + lines[lines.length - 1] : lines[0], 'Table line' + (lines.length > 1 ? 's' : ''), 'ident', 'where this frame\'s rows sit in what was pasted')
      + chip(h.clockMs ? clockText(h.clockMs) : f.tbl.timeText || '—', 'Logged', 'time', m('time'))
      + (h.source != null ? chip(h.source, 'Source address', 'addr', m('source')) : '')
      + (h.path ? chip(h.path.length ? h.path.join(' → ') : 'direct', 'Path', 'addr', m('path')) : '')
      + (h.hopLimit != null ? chip(h.hopLimit, 'Hop limit', 'status', m('hopLimit')) : '')
      + (f.payload.stamp != null ? chip(f.payload.stamp, 'Stamp', 'time', m('stamp')) : '')
      + (h.rssi != null ? chip(h.rssi + ' dBm', 'RSSI', 'status', m('rssi')) : '')
      + (h.snr != null ? chip(h.snr + ' dB', 'SNR', 'status', m('snr')) : '')
      + (h.nRecs != null ? chip(h.nRecs, 'Readings in frame', 'len', m('nRecs')) : '')
      + (h.dest != null ? chip(h.dest, 'Destination', 'addr', m('dest')) : '')
      + (h.pduId != null ? chip(h.pduId, 'PDU ID', 'ident', m('pduId')) : '')
      + (h.timeLock != null ? chip(h.timeLock, 'Time quality', 'time', m('timeLock')) : '')
      + (f.tbl.copy != null ? chip(f.tbl.copy, 'Copy', 'status', m('copy')) : '')
      + '</div>';
  }

  // The rx and table kinds keep a record's four bytes and not the rest of the
  // payload, so the strip starts at the first record.
  const logged = f => f.kind === 'rx' || f.kind === 'table';

  function payloadStrip(f) {
    const p = f.payload;
    const cell = (txt, lbl, cls, attrs) =>
      '<span class="a2-byte ' + cls + '"' + (attrs || '') + '><b>' + esc(txt) + '</b><i>' + esc(lbl) + '</i></span>';
    let html = '<div class="a2-bytes">';
    // The reception log and a logger table keep the records and not the bytes ahead of them.
    if (!logged(f)) {
      html += '<span class="a2-bgroup">' + cell(hx(p.bytes[0]), 'control', 'r-ident');
      let at = 1;
      if (p.ctl.ext) html += cell(hx(p.bytes[at++]), 'control 2', 'r-ident');
      if (p.ctl.ts) { html += cell(hx(p.bytes[at]), 'time hi', 'r-time') + cell(hx(p.bytes[at + 1]), 'time lo', 'r-time'); }
      html += '</span>';
    }
    f.records.forEach((r, i) => {
      const at = ' data-rec="' + i + '"';
      html += '<span class="a2-bgroup" data-rec="' + i + '">'
            + cell(hx(r.bytes[0]), 'id lo', 'r-addr', at)
            + cell(hx(r.bytes[1]), 'val hi + id hi', 'r-pack', at)
            + cell(hx(r.bytes[2]), 'val lo', 'r-data', at)
            + cell(hx(r.bytes[3]), 'offset', r.ok ? 'r-status' : 'r-status bad', at)
            + '</span>';
    });
    f.reports.forEach((rep, i) => {
      const at = ' data-rec="r' + i + '"';
      const hdr = rep.bytes.length - rep.len;
      html += '<span class="a2-bgroup" data-rec="r' + i + '">'
            + cell(hx(rep.bytes[0]), 'type', 'r-ident', at)
            + rep.bytes.slice(1, hdr).map(b => cell(hx(b), 'length', 'r-len', at)).join('');
      if (rep.sensors.length && !rep.kept) {
        rep.sensors.forEach(x => {
          const k = x.off - rep.valOff;
          const v = rep.bytes.slice(hdr + k, hdr + k + 2 + x.bytes.length);
          html += cell(hx(v[0]), 'sensor', 'r-addr', at) + cell(hx(v[1]), 'format', 'r-len', at)
                + v.slice(2).map(b => cell(hx(b), 'value', x.ok ? 'r-data' : 'r-bad', at)).join('');
          (x.tips || []).forEach(t => { html += cell(hx(t), 'tip', 'r-time', at); });
        });
      } else {
        html += rep.bytes.slice(hdr).map(b => cell(hx(b), 'kept', 'r-status', at)).join('');
      }
      html += '</span>';
    });
    const used = p.hdrLen + f.records.length * REC_BYTES + f.reports.reduce((a, r) => a + r.bytes.length, 0);
    if (!logged(f) && used < p.bytes.length && (f.records.length || f.reports.length || f.damaged)) {
      html += '<span class="a2-bgroup">';
      p.bytes.slice(used).forEach(b => { html += cell(hx(b), 'spare', 'r-bad'); });
      html += '</span>';
    }
    html += '</div>';
    return html;
  }

  // byte 1, bit by bit: DDD AAAAA. Reuses the ALERT Packets bit cells so the two
  // tabs draw a packed field the same way.
  function packedBits(b1) {
    let cells = '', labels = '';
    for (let i = 7; i >= 0; i--) {
      const isData = i >= 5;
      cells  += '<div class="bit ' + (isData ? 'f-D' : 'f-A') + '">' + ((b1 >> i) & 1) + '</div>';
      labels += '<span>' + (isData ? 'D' + (i + 3) : 'A' + (i + 8)) + '</span>';
    }
    return '<div class="bitword"><div class="bitrow">' + cells + '</div><div class="lblrow">' + labels + '</div></div>';
  }

  function recordBlock(r, i, res) {
    const info = res.byAlertId.get(r.alertId);
    const st   = info && info.chosen ? info.chosen.station : null;
    const eng = engValue(info ? info.kind : null, r.value, st);
    const [b0, b1, b2, b3] = r.bytes;
    return '<div class="a2-rec' + (r.ok ? '' : ' bad') + '" data-rec="' + i + '">'
      + '<div class="a2-rec-head">Reading ' + (i + 1) + ' <span class="spec">' + (r.frame && r.frame.kind === 'rx' ? 'as logged'
          : r.frame && r.frame.kind === 'table' ? 'table line ' + r.lineNo : 'payload bytes ' + r.off + '–' + (r.off + 3))
      + ' · <code>' + r.bytes.map(hx).join(' ') + '</code></span></div>'
      + '<div class="a2-rec-body">'
      +   '<div class="a2-rec-bits">' + packedBits(b1) + '<div class="spec">the packed byte</div></div>'
      +   '<div class="a2-rec-maths">'
      +     '<div><span class="swatch" style="--dot:var(--c-addr)"></span>ALERT id'
      +       ' <code>(0x' + hx(b1) + ' &amp; 0x1F) &lt;&lt; 8 | 0x' + hx(b0) + '</code> = <span class="val">' + r.alertId + '</span>'
      +       ' &nbsp;' + stationCell(info) + typeCellInline(info) + '</div>'
      +     '<div><span class="swatch" style="--dot:var(--c-data)"></span>Value'
      +       ' <code>(0x' + hx(b1) + ' &gt;&gt; 5) &lt;&lt; 8 | 0x' + hx(b2) + '</code> = <span class="val">' + r.value + '</span>'
      +       (eng ? ' &nbsp;<b>' + esc(eng.text) + '</b> <span class="spec">(' + esc(eng.rule) + ')</span>' : '')
      +       (r.value === FULL_SCALE ? ' <span class="badge warn">full scale</span>' : '') + '</div>'
      +     '<div><span class="swatch" style="--dot:var(--c-status)"></span>Time offset <code>0x' + hx(b3) + '</code> = '
      +       '<span class="val">' + b3 + ' s</span> — held ' + b3 + ' s before the frame was exported'
      +       (recStamp(r.frame, r) != null ? ', so it was taken at <b>' + esc(readingWhen(r.frame, r.offset).text) + '</b>' : '')
      +       (r.ok ? '' : ' · <span class="txt-bad">the frame around it does not add up, so the reading is not vouched for</span>') + '</div>'
      +     '<div><span class="swatch" style="--dot:var(--c-ident)"></span>' + wrappedText(r.frame) + '</div>'
      +     '<div><span class="swatch" style="--dot:var(--c-hd)"></span>' + legacyText(r) + '</div>'
      +     (r.tbl ? '<div><span class="swatch" style="--dot:var(--c-crc)"></span>' + loggerText(r) + '</div>' : '')
      +   '</div>'
      + '</div></div>';
  }

  // What the logger table said of the reading besides its bytes: its own name
  // for the station and sensor, and every column it worked out for itself.
  function loggerText(r) {
    const t = r.tbl, bits = [];
    if (t.stationName || t.sensorName)
      bits.push('The logger calls it <b>' + esc([t.stationName, t.sensorName].filter(Boolean).join(', ')) + '</b>'
              + (t.stationNumber != null ? ' (station ' + esc(String(t.stationNumber)) + ')' : ''));
    else if (t.stationNumber != null) bits.push('The logger gives station ' + esc(String(t.stationNumber)));
    const ex = Object.entries(t.extras || {});
    if (ex.length) bits.push('it also wrote ' + ex.map(([k, v]) => '<code>' + esc(k) + '</code> ' + esc(v)).join(' · '));
    return (bits.join('; ') || 'The logger wrote nothing else about it') + '.';
  }

  // ── where a legacy reading came from ──────────────────────────────────────────

  // The ALERT2 station a source address is, where Flood-Net knows one.
  function a2Station(addr) {
    alertIndex();
    const sts = addr != null && idx.byA2 ? idx.byA2.get(Number(addr)) || [] : [];
    return sts.length === 1 ? sts[0] : null;
  }

  // Who turned the legacy transmission into this record. The frame's source
  // address is the concentrator — the repeater that heard the legacy station
  // over the air (§3.1: "used primarily at forwarding repeaters") — and a
  // receiver that concentrates what it hears itself puts its own address there,
  // the same as field 3.
  function wrappedText(f) {
    const h = f.hdr;
    if (h.source == null) return 'The frame does not say which repeater concentrated it.';
    if (h.decoder != null && String(h.source) === String(h.decoder))
      return 'Concentrated by <b>this receiver</b> — source address ' + esc(String(h.source)) + ' is its own (field 3), so it heard '
           + 'the legacy ALERT transmission itself and wrapped it; no other ALERT2 station was involved.';
    const st = a2Station(h.source);
    return 'Concentrated by <b>ALERT2 station ' + esc(String(h.source)) + '</b>' + (st ? ' (' + stationLink(st) + ')' : ' — not an ALERT2 address Flood-Net knows')
         + (h.path && h.path.length ? ', relayed through ' + h.path.map(x => esc(String(x))).join(' → ') : '')
         + '. That station heard the legacy transmission; this receiver heard only its ALERT2 frame, so the reading\'s accuracy is the concentrator\'s.'
         + ' <button type="button" class="link-btn" onclick="event.stopPropagation();Alert2.traceSource(' + Number(h.source) + ')" '
         + 'title="Everything this concentrator sent, and how much of it looks misheard">See this concentrator ▸</button>';
  }

  // The legacy word, rebuilt (legacyWord), and what its 1s say.
  function legacyText(r) {
    const w = legacyWord(r.alertId, r.value);
    const bytes = w.bytes.map((b, i) => '<code title="' + w.ones[i] + ' of its 6 data bits are 1">' + hx(b) + '</code>').join(' ');
    return 'Rebuilt as the legacy ALERT Binary word it came from: ' + bytes + ' — <b>' + w.total + ' of 24</b> address and value bits are 1'
      + (w.heavy ? ' <span class="badge warn" title="' + esc('A real reading has about half its bits set. ' + BIT_HEAVY + ' or more is what a word misheard before it was concentrated looks like — the tone dropped out and the bits read as 1. A real address with many 1s and a high value crosses it too; the concentrator\'s share, and a clean copy heard by another concentrator, settle it.') + '">looks misheard</span>' : '')
      + (w.full ? ' · ' + w.full + ' byte' + (w.full === 1 ? '' : 's') + ' read all 1s' : '')
      + '. <button type="button" class="link-btn" onclick="event.stopPropagation();Alert2.openInPackets(' + r.alertId + ',' + r.value + ')" '
      + 'title="The ALERT Packets encoder draws the 40-bit over-the-air word, start, stop and marker bits included">Draw it on ALERT Packets ▸</button>'
      + ' <button type="button" class="link-btn" onclick="event.stopPropagation();Alert2.trace(' + r.alertId + ')" '
      + 'title="Every copy of this address in the capture, by concentrator">Trace ' + r.alertId + ' ▸</button>';
  }

  // A self-report's report: its readings by sensor, or — for a type this tab
  // does not read — its name and its bytes, kept.
  function reportBlock(f, rep, i, res) {
    let html = '<div class="a2-rec" data-rec="r' + i + '">'
      + '<div class="a2-rec-head">' + esc(rep.name) + ' <span class="spec">type ' + rep.type + ', ' + rep.len
      + ' byte' + (rep.len === 1 ? '' : 's') + ' at payload byte ' + rep.off + ' · <code>' + rep.bytes.map(hx).join(' ') + '</code></span></div>'
      + '<div class="a2-rec-body"><div class="a2-rec-maths">';
    if (rep.kept) html += '<div class="spec">Kept as its bytes — not a report type this tab reads, and not an error.</div>';
    rep.sensors.forEach(x => {
      const info = res.byA2 ? res.byA2.get(a2Key(x.source, x.sensor)) : null;
      const st = info && info.chosen ? info.chosen.station : null;
      const eng = a2Eng(x, info ? info.kind : null, st);
      html += '<div><span class="swatch" style="--dot:var(--c-addr)"></span>Sensor <b>' + x.sensor + '</b>'
        + (x.name ? ' <span class="spec">(' + esc(x.name) + (x.sensor <= 8 ? ', the spec\'s usual ID' : '') + ')</span>' : '')
        + ' · format <code>0x' + hx(x.fl) + '</code> ' + esc(x.type)
        + ' = <span class="val">' + esc(a2ValueText(x)) + '</span>'
        + (eng ? ' &nbsp;<b>' + esc(eng.text) + '</b> <span class="spec">(' + esc(eng.rule) + ')</span>' : '')
        + (x.tips ? ' <span class="spec">· ' + x.tips.length + ' tip' + (x.tips.length === 1 ? '' : 's') + ' this period'
            + (x.tips.length ? ', ' + x.tips.join(', ') + ' s before the report' : '') + '</span>' : '')
        + ' &nbsp;' + (info ? stationCell(info) : '') + typeCellInline(info)
        + ' <span class="spec">· stored as <code>a2:' + esc(a2Key(x.source, x.sensor)) + '</code></span>' + '</div>';
    });
    return html + '</div></div></div>';
  }

  function typeCellInline(info) {
    if (!info || !info.chosen || !info.chosen.types.length) return '';
    return ' <span class="spec">' + esc(info.chosen.types.join(', ')) + '</span>';
  }

  // The frame's time, as short as it can be said: the clock time it was placed
  // at, or the half-day count alone where there is nothing to place it against.
  function frameTimeText(f) {
    if (!f.payload || f.payload.stamp == null) return 'no stamp';
    if (f.time && f.time.ms != null) return clockText(f.time.ms).slice(11);
    return hms(f.payload.stamp) + ' into the half-day';
  }

  function controlText(c) {
    return 'Control byte <code>0x' + hx(c.byte) + '</code>: version ' + c.version + ', '
      + (c.ts ? 'a time stamp follows' : 'no time stamp') + ', '
      + (c.test ? '<b>test data</b> (sent while the site was set up or serviced)' : 'not test data') + ', '
      + (c.apdu === 7 ? 'PDU id off' : 'PDU id ' + c.apdu)
      + (c.ext ? ', a second control byte <code>0x' + hx(c.byte2) + '</code> follows' : '') + '.';
  }

  // The stamp, and where it lands against the receiver's clock (placeStamp).
  function stampText(f) {
    const t = f.payload.stamp;
    if (t == null) return 'The frame carries no time stamp of its own'
      + (f.hdr.clockMs ? ', so it is timed by when the receiver says it arrived, <b>' + clockText(f.hdr.clockMs) + '</b>.' : '.');
    let out = 'Time stamp <b>' + hms(t) + '</b> into the half-day (' + t + ' s since the most recent 00:00 or 12:00).';
    if (!f.hdr.clockMs) return out;
    const p = f.time;
    out += ' The receiver says it arrived at <b>' + clockText(f.hdr.clockMs) + '</b>';
    if (p && p.base === 'local')       out += ', which puts it at <b>' + clockText(p.ms) + '</b>, counting from the same 00:00 and 12:00 as the receiver\'s clock.';
    else if (p && p.base === 'utc')    out += ', which puts it at <b>' + clockText(p.ms) + '</b> — counting from UTC\'s 00:00 and 12:00, this computer\'s UTC offset away from the receiver\'s clock.';
    else if (p && p.base === 'either') out += ', which puts it at <b>' + clockText(p.ms) + '</b>. This computer is on UTC (or twelve hours from it), so the frame cannot say whether the stamp is UTC or local time.';
    else out += ' — more than ten minutes from where the stamp lands on either UTC\'s half-days or local time\'s, so one of the two clocks is wrong.';
    return out;
  }

  // What the header says beyond the fixed fields: a destination, a PDU id, the
  // repeaters a copy came through.
  function headerText(f) {
    const h = f.hdr, bits = [];
    if (h.hopLimit != null) bits.push('hop limit ' + h.hopLimit + (h.hopLimit === 7 ? ' (no limit)' : ''));
    if (h.dest != null) bits.push('destination ' + h.dest);
    if (h.pduId != null) bits.push('PDU ID ' + h.pduId);
    if (h.path) bits.push(h.path.length ? 'came through ' + h.path.join(' → ') : 'add-path asked, no repeater yet');
    return bits.length ? ' Header: ' + bits.join(' · ') + '.' : '';
  }

  function frameCard(f, res, open) {
    const badges = [];
    if (f.error)             badges.push('<span class="badge bad">error</span>');
    else if (f.warn.length)  badges.push('<span class="badge warn">' + f.warn.length + ' warning' + (f.warn.length > 1 ? 's' : '') + '</span>');
    else                     badges.push('<span class="badge ok">clean</span>');
    if (f.wrapped) badges.push('<span class="badge warn">re-joined</span>');

    const bin = f.kind === 'bin', rx = f.kind === 'rx', tbl = f.kind === 'table';
    if (bin) badges.push('<span class="badge ok" title="Read from the binary framing the USB port emits">USB</span>');
    if (rx) badges.push('<span class="badge" title="From Flood-Net\'s reception log: each record\'s bytes as the receiver heard them. The header\'s other bits and the control byte are not kept.">log</span>');
    if (tbl) badges.push('<span class="badge" title="From a data logger\'s table: each reading\'s bytes as the logger wrote them down. The header\'s other bits and the control byte are not kept.">logger</span>');
    if (tbl && f.tbl.copy) badges.push('<span class="badge" title="The logger had already heard this reading — usually again, by another repeater">repeat</span>');
    if (rx && f.rx.duplicate) badges.push('<span class="badge" title="The receiver had already heard this frame by another path">repeat</span>');
    const self = f.hdr.port === PORT_SELF;
    if (self) badges.push('<span class="badge" title="Port 0 — an ALERT2 gauge\'s own report">self-report</span>');
    if (f.payload && f.payload.ctl.test)
      badges.push('<span class="badge warn" title="The control byte\'s test flag: sent while the site was being set up or serviced">test</span>');

    const n = f.records.length + f.sensors.length;
    const summary = f.error
      ? esc(f.error)
      : frameTimeText(f) + ' · ' + n + ' reading' + (n === 1 ? '' : 's')
        + (f.hdr.rssi != null ? ' · ' + f.hdr.rssi + ' dBm' : '')
        + ' · ' + f.records.map(r => r.alertId + ':' + r.value)
                   .concat(f.sensors.map(x => 'a2:' + a2Key(x.source, x.sensor) + '=' + a2ValueText(x))).join('  ');

    let body = '<div class="a2-raw"><code>' + esc(f.raw) + '</code></div>';
    if (f.prefix) {
      // What the terminal put in front of the frame. Shown rather than silently
      // dropped, so it is obvious the line was stripped and not mis-parsed.
      const when = f.prefix.dated ? new Date(f.prefix.ms).toISOString().replace('T', ' ').replace('.000Z', '')
                 : f.prefix.sod != null ? hms(f.prefix.sod) : null;
      body += '<div class="spec">Terminal stamped this line <code>' + esc(f.prefix.text) + '</code>'
            + (when ? ' — read as ' + esc(when) : ' — not recognised as a time, so it was set aside') + '.</div>';
    }
    if (f.warn.length) body += '<ul class="a2-warn">' + f.warn.map(w => '<li>' + esc(w) + '</li>').join('') + '</ul>';
    if (!f.error) {
      if (tbl) {
        body += '<h5 class="a2-h">Logger table</h5>' + tableChips(f);
        body += '<div class="spec">What the data logger wrote of this frame, one row per reading. Each reading\'s four '
              + 'bytes are decoded again below, beside what the logger made of them; the MANT header\'s other bits and the payload\'s control byte are not in the table, so they are not drawn.</div>';
      } else if (rx) {
        body += '<h5 class="a2-h">Reception log</h5>' + rxChips(f);
        body += '<div class="spec">What the receiver logged of this frame. It decoded the ALERT2 frame itself and kept each record\'s four '
              + 'bytes, which are decoded again below; the MANT header\'s other bits and the payload\'s control byte are not kept, so they are not drawn.</div>';
      } else if (bin) {
        body += '<h5 class="a2-h">Frame elements</h5>' + tlvChips(f);
        body += '<div class="spec">Tag, length, value — nesting shown by indent. Faded chips are elements that were '
              + 'constant across every frame cross-checked against Ranger, so their meaning is recorded but not established.</div>';
      } else {
        body += '<h5 class="a2-h">Header fields</h5>' + fieldChips(f);
        body += '<div class="spec">Every field named from the ALERT2 IND API v1.1 §5.2 — hover a chip for what it says.</div>';
      }
      const what = self ? 'self-report' : f.hdr.port === PORT_CONC || f.hdr.port == null ? 'ALERT concentration' : 'port ' + f.hdr.port;
      body += rx || tbl
        ? '<h5 class="a2-h">Records — ' + what + ', ' + f.records.length + '</h5>' + (f.records.length ? payloadStrip(f) : '')
        : '<h5 class="a2-h">Payload — ' + what + ', ' + f.payload.bytes.length + ' bytes</h5>' + payloadStrip(f);
      body += '<div class="spec">' + (rx || tbl ? '' : controlText(f.payload.ctl) + ' ') + stampText(f)
            + (bin
                ? ' Received at <b>' + (f.hdr.rssi != null ? f.hdr.rssi + ' dBm' : 'an unreported level')
                  + '</b>. This framing carries no receiver clock, so the payload\'s stamp is the only time in it.'
                : '')
            + headerText(f) + '</div>';
      body += f.records.map((r, i) => recordBlock(r, i, res)).join('');
      body += f.reports.map((rep, i) => reportBlock(f, rep, i, res)).join('');
      if (!f.records.length && !f.reports.length)
        body += '<p class="spec">' + (f.selfReport ? 'A self-report — the reception log keeps one entry for it, not its sensors.' : 'No complete readings in this payload.') + '</p>';
    }
    // A <details>, not a div with a click handler (#140): same reasoning as the
    // ALERT Packets cards — a div's onclick is a mouse-only affordance, where
    // the summary is a disclosure a keyboard and a screen reader get for free.
    return '<details class="fmtcard"' + (open ? ' open' : '') + '>'
      + '<summary class="fmthead">'
      + '<h4>' + (bin || rx || tbl ? 'Frame ' + (f.seq + 1) : 'Line ' + f.lineNo) + '</h4>' + badges.join(' ')
      + '<span class="caret">' + esc(summary.slice(0, 400)) + ' ▾</span></summary>'
      + '<div class="fmtbody">' + body + '</div></details>';
  }

  // ── rendering: panels ─────────────────────────────────────────────────────────

  function statChip(n, label, kind) {
    return '<div class="a2-stat' + (kind ? ' ' + kind : '') + '"><b>' + esc(n) + '</b><span>' + esc(label) + '</span></div>';
  }

  function summaryPanel(p, res) {
    const s = p.stats;
    const clk = s.mode === 'table' ? 'logger\'s' : 'ERT-A2';
    const rssis = p.frames.filter(f => !f.error && f.hdr.rssi != null).map(f => f.hdr.rssi);
    const heavy = p.records.filter(r => r.ok && r.ones >= BIT_HEAVY).length;
    const chips =
        statChip(s.frames - s.errors, 'frames decoded')
      + statChip(s.records + (s.sensors || 0), 'readings')
      + statChip(res.byAlertId.size, 'ALERT addresses')
      + (s.selfReports ? statChip(s.selfReports, 'self-reports') : '')
      + (s.tests ? statChip(s.tests, 'test frames', 'warn') : '')
      + (rssis.length ? statChip(median(rssis) + ' dBm', 'median RSSI') : '')
      + statChip(res.unknown, 'unmatched addresses', res.unknown ? 'warn' : '')
      + (res.far ? statChip(res.far, 'matched over ' + FAR_KM + ' km away', 'warn') : '')
      + (heavy ? statChip(heavy, 'readings that look misheard', heavy / Math.max(1, s.records) > 0.05 ? 'warn' : '') : '')
      + statChip(res.ambiguous, 'need a choice', res.ambiguous ? 'warn' : '')
      + statChip(s.errors + s.badRecords, 'errors', (s.errors + s.badRecords) ? 'bad' : '');

    const ingest = [];
    ingest.push(s.mode === 'bin'
      ? 'Read as the <b>binary framing</b> the ERT-A2 emits on USB'
      : s.mode === 'table'
      ? 'Read as a <b>data logger\'s table</b> of ERT-A2 output, its columns worked out from their headings'
      : s.mode === 'rx'
      ? 'Read from Flood-Net\'s <b>reception log</b> — every concentration record ' + esc((s.receivers || []).join(', ') || 'the receiver') + ' heard, with its four bytes, its concentrator and its path'
      : 'Read as the <b>ALERT2 ASCII protocol</b> the ERT-A2 writes to its RS232 port');
    if (p.detected === 'auto') ingest.push('detected automatically');
    if (s.banners) ingest.push(s.banners + ' PuTTY session banner' + (s.banners === 1 ? '' : 's') + ' skipped');
    if (s.wrapped) ingest.push(s.wrapped + ' wrapped line' + (s.wrapped === 1 ? '' : 's') + ' re-joined');
    if (s.mode !== 'bin' && s.prefixed) ingest.push(s.prefixed + ' line' + (s.prefixed === 1 ? '' : 's') + ' had a terminal timestamp in front, stripped');
    if (s.ingest) s.ingest.forEach(x => ingest.push(x));
    if (s.junk.length) ingest.push(s.junk.length + ' line' + (s.junk.length === 1 ? '' : 's') + ' ignored (line '
      + s.junk.slice(0, 3).map(j => j.lineNo).join(', ') + (s.junk.length > 3 ? ', …' : '') + ')');
    if (s.errors) ingest.push(s.errors + ' frame' + (s.errors === 1 ? '' : 's') + ' could not be decoded');

    const rssiNote = rssis.length
      ? '<div class="spec">RSSI ranges ' + minOf(rssis) + ' to ' + maxOf(rssis)
        + ' dBm across ' + rssis.length + ' frame' + (rssis.length === 1 ? '' : 's') + '.</div>'
      : (s.mode === 'bin' || s.mode === 'rx' || s.mode === 'table' ? '' : '<div class="spec">This format carries no signal level. To get RSSI against each packet, '
        + 'capture the USB port instead and paste the hex — see the protocol reference above.</div>');

    let clock = '';
    if (s.skew !== null) {
      // A few seconds of scatter is the gap between transmission and the receiver
      // getting the frame out of the port. Anything wider is the clock itself
      // moving, which is a different fault and must not be called latency.
      const steady = s.skewSpread == null || s.skewSpread <= 5;
      const spread = steady
        ? (s.skewSpread ? ' (spread ' + Math.round(s.skewSpread) + ' s, which is receive latency)' : '')
        : ', though it ranges over ' + durText(s.skewSpread) + ' — the offset is not constant, so the clock drifted or was reset part-way through this capture';
      clock = '<div class="note compact pkt-block">'
        + (Math.abs(s.skew) < 2
            ? 'The ' + clk + ' clock <b>agrees</b> with the ALERT2 frame time to within a couple of seconds across '
              + s.skewN + ' frame' + (s.skewN === 1 ? '' : 's') + '.'
            : 'The ' + (s.mode === 'table' ? 'logger\'s' : 'ERT-A2 header') + ' clock reads <b>' + durText(s.skew) + ' '
              + (s.skew > 0 ? 'ahead of' : 'behind') + '</b> the ALERT2 frame time across '
              + s.skewN + ' frame' + (s.skewN === 1 ? '' : 's') + spread + '. '
              + (s.mode === 'table'
                  ? 'The frame time comes from the transmitting network and the logged time from the logger\'s own clock, '
                    + 'so it is the logger\'s clock that needs setting — not the readings.'
                  : 'The frame time comes from the transmitting network and the header time from the receiver\'s own RTC, '
                    + 'so it is the unit\'s clock that needs setting — not the readings.'))
        + ' ' + basesText(s.bases)
        + '</div>';
    }

    const idents = [
      s.decoders.length ? 'decoder address ' + esc(s.decoders.join(', ')) : '',
      s.sources.length  ? 'source address '  + esc(s.sources.join(', '))  : '',
      s.agencies.length ? 'agency '          + esc(s.agencies.join(', ')) : '',
    ].filter(Boolean).join(' · ');
    const per = testPeriod(p);
    const span = (s.firstMs && s.lastMs)
      ? '<div class="spec">' + termHtml('Testing period', PERIOD_MEANING) + ': ' + esc(clockText(per.start)) + ' → ' + esc(clockText(per.stop))
        + ' — <b>' + esc(durWords(per.secs)) + '</b>, by the ' + (s.mode === 'table' ? 'logger\'s' : s.mode === 'rx' ? 'receiver\'s' : 'ERT-A2\'s') + ' clock.'
        + (idents ? ' ' + idents.charAt(0).toUpperCase() + idents.slice(1) : '') + '</div>'
      : (idents ? '<div class="spec">' + idents.charAt(0).toUpperCase() + idents.slice(1) + '.</div>' : '');

    const anchors = res.ref && res.ref.kind === 'receiver'
      ? '<div class="spec">Distances, and the choice between stations sharing an address, are measured from the receiver'
        + (res.ref.label ? ' at <b>' + esc(res.ref.label) + '</b>' : '') + ' ('
        + res.ref.lat.toFixed(3) + ', ' + res.ref.lon.toFixed(3) + (res.ref.how === 'set' ? ', where you said it is' : ', where the reception log puts it') + ').</div>'
      : res.centre
      ? '<div class="spec">Ambiguous addresses were judged against the middle of this capture ('
        + res.centre.lat.toFixed(3) + ', ' + res.centre.lon.toFixed(3) + '), fixed by '
        + res.anchors + ' address' + (res.anchors === 1 ? '' : 'es') + ' that match exactly one station, each counted by its readings that do not look misheard.</div>'
      : (state.data ? '<div class="spec">No address in this capture matches exactly one station, so there is nothing to place it geographically — shared addresses are all reported as ambiguous.</div>' : '');

    return `
      <div class="panel">
        <div class="panel-header"><h3>Capture summary</h3></div>
        <div class="a2-stats">${chips}</div>
        ${ingest.length ? '<div class="spec pkt-block">' + ingest.join(' · ') + '.</div>' : ''}
        ${rssiNote}
        ${span}
        ${anchors}
        ${receiverRow(res)}
        ${clock}
      </div>`;
  }

  // ── fade margin ───────────────────────────────────────────────────────────────
  //
  // How far above the level it stops decoding a frame was heard. Measured, it
  // is the RSSI less the ERT-A2's receive sensitivity: −117 dBm for ALERT2,
  // 2-FSK, from ELPRO's datasheet (DS_EL-ERT-A2, August 2020), which does not
  // say at what error rate. Predicted, it is Flood-Net's own path model —
  // NetworkReview.pathMargin, the Network Review's arithmetic — from the
  // station's radio to the receiver location, against the same −117 dBm, so
  // the two columns compare like with like. Flood-Net's planning threshold
  // elsewhere is −110 dBm (link-budget.js, LB_DEFAULT_RX_DBM): 7 dB more
  // cautious, so a margin read against it is 7 dB lower.
  const A2_SENS_DBM = -117;
  const A2_LOW_RSSI_DBM = -112;   // where the unit's own RX light turns red for ALERT2 (user manual, Sept 2025)
  const RX_ANT_DEFAULT = { agl: 6, dbd: 3, loss: 0.5 };   // a field station's 3 dBd collinear on a short mast
  const FM_BANDS = [
    { min: 10, label: 'good', color: '#137a3b' },
    { min: 3, label: 'marginal', color: '#b98511' },
    { min: -Infinity, label: 'poor', color: '#b3261e' },
  ];
  const fmBand = db => db == null ? null : FM_BANDS.find(x => db >= x.min);
  function receiverAnt() {
    const r = receiverPos();
    return Object.assign({}, RX_ANT_DEFAULT, r && r.ant ? r.ant : {});
  }

  // The predicted margin from every station in the summary to the receiver,
  // a few paths at a time. Each path fetches its own terrain, so it is the
  // slow part of the PDF; a station whose radio Flood-Net does not hold, or
  // whose ground cannot be had, says why instead.
  async function predictMargins(stations, ref) {
    const out = new Map();
    if (!ref || ref.kind !== 'receiver' || typeof NetworkReview === 'undefined' || !NetworkReview.pathMargin) return out;
    const ant = receiverAnt();
    const rxSt = ref.stationId != null && state.data ? state.data.stations.find(x => x.id === ref.stationId) : null;
    const RX = { lat: ref.lat, lon: ref.lon, elev: rxSt && rxSt.elevation_ahd != null ? rxSt.elevation_ahd : null,
                 agl: ant.agl, gain: ant.dbd + 2.15, loss: ant.loss, thr: A2_SENS_DBM };
    const f = state.radio && state.radio.freqMhz > 0 ? state.radio.freqMhz : (typeof PATH_DEFAULT_MHZ !== 'undefined' ? PATH_DEFAULT_MHZ : 151.5);
    const jobs = stations.filter(e => e.st.lat != null && e.st.lon != null).slice(0, 80);
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const e = jobs[next++];
        if (Math.abs(e.st.lat - RX.lat) < 1e-5 && Math.abs(e.st.lon - RX.lon) < 1e-5) { out.set(e.st.id, { err: 'here' }); continue; }
        try { out.set(e.st.id, await NetworkReview.pathMargin(NetworkReview.radioOfStation(e.st), RX, f)); }
        catch (_) { out.set(e.st.id, { err: 'model' }); }
      }
    };
    await Promise.race([Promise.all([1, 2, 3, 4].map(worker)), new Promise(r => setTimeout(r, 90000))]);
    return out;
  }
  // Short, for a narrow cell; the note under the table spells them out.
  const PRED_WHY = { radio: 'no radio', terrain: 'no ground', cover: 'no cover', model: 'refused', here: 'at receiver' };

  // Copies heard at one level, together. A repeater re-sending what it heard
  // is one transmitter, so every station it passes on arrives at nearly the
  // same RSSI; a level shared by copies of several stations is a repeater.
  function copyLevels(p, res) {
    const by = new Map();
    p.frames.forEach(f => {
      if (f.error || !f.tbl || !f.tbl.copy || f.hdr.rssi == null) return;
      const k = f.hdr.rssi;
      let g = by.get(k);
      if (!g) by.set(k, g = { rssi: k, n: 0, stations: new Map() });
      f.records.forEach(r => {
        if (!r.ok) return;
        g.n++;
        const info = res.byAlertId.get(r.alertId);
        const name = info && info.chosen ? info.chosen.station.name : 'address ' + r.alertId;
        g.stations.set(name, (g.stations.get(name) || 0) + 1);
      });
    });
    // Levels within 2 dB of each other are one transmitter heard on different moments.
    const levels = [...by.values()].sort((a, b) => b.rssi - a.rssi);
    const groups = [];
    levels.forEach(l => {
      const g = groups.find(x => Math.abs(x.top - l.rssi) <= 2);
      if (g) { g.levels.push(l.rssi); g.n += l.n; l.stations.forEach((c, k) => g.stations.set(k, (g.stations.get(k) || 0) + c)); g.low = Math.min(g.low, l.rssi); }
      else groups.push({ top: l.rssi, low: l.rssi, levels: [l.rssi], n: l.n, stations: new Map(l.stations) });
    });
    return groups.filter(g => g.n).sort((a, b) => b.n - a.n);
  }

  // Stations heard at the same level. Two stations a few kilometres apart in
  // different valleys do not arrive at the same RSSI to the decibel — but if
  // both were passed on by one repeater, what the receiver heard was the
  // repeater, every time, so they do. Stations whose median first-heard RSSI
  // sits within 1 dB of the next, the group spanning no more than 2 dB, are
  // put together; a group of one is a station heard on its own (or alone
  // through its repeater). `sure` weighs how much there is to go on: three or
  // more stations, or every station heard more than once and steady.
  function sameLevelGroups(stations) {
    const rows = stations.filter(e => e.rssiMed != null).sort((a, b) => b.rssiMed - a.rssiMed);
    const groups = [];
    rows.forEach(e => {
      const g = groups[groups.length - 1];
      if (g && g.top - e.rssiMed <= 2 && g.members[g.members.length - 1].rssiMed - e.rssiMed <= 1) { g.members.push(e); g.low = e.rssiMed; }
      else groups.push({ top: e.rssiMed, low: e.rssiMed, members: [e] });
    });
    groups.forEach(g => {
      const steady = g.members.every(e => e.rssi.length > 1 && maxOf(e.rssi) - minOf(e.rssi) <= 2);
      g.sure = g.members.length >= 3 || (g.members.length === 2 && steady) ? 'likely' : 'possible';
      g.readings = g.members.reduce((a, e) => a + e.rssi.length, 0);
    });
    return groups;
  }

  // Which repeater it might be: Flood-Net's repeaters whose pass ranges carry
  // the most of the group's stations, nearest the receiver first. A guess from
  // the network's own records, not from anything in the capture.
  function guessRepeater(g, ref) {
    if (typeof passRelationIndex !== 'function' || !state.data) return [];
    const idx = passRelationIndex(), tally = new Map();
    g.members.forEach(e => (idx.byStation.get(e.st.id) || []).forEach(r => {
      const t = tally.get(r.id) || { r, n: 0 };
      t.n++; tally.set(r.id, t);
    }));
    const km = r => ref && r.lat != null ? kmApart(ref.lat, ref.lon, r.lat, r.lon) : Infinity;
    return [...tally.values()].filter(t => t.n >= 2).sort((a, b) => b.n - a.n || km(a.r) - km(b.r))
      .slice(0, 2).map(t => ({ name: t.r.name, n: t.n, km: km(t.r) }));
  }

  // ── the testing period ────────────────────────────────────────────────────────
  //
  // When the capture started and stopped: the first and last message, by the
  // receiver's (or logger's) clock where the capture has one, and by the
  // frames' own placed stamps where it has none (the USB framing).
  const PERIOD_MEANING = 'From the first message in this capture to the last, and how long that is.';
  function testPeriod(p) {
    const ts = [];
    p.frames.forEach(f => {
      if (f.error) return;
      const t = f.hdr.clockMs || (f.time ? (f.time.ms != null ? f.time.ms : f.time.local) : null);
      if (t) ts.push(t);
    });
    if (!ts.length) return { start: null, stop: null, secs: null };
    const start = minOf(ts), stop = maxOf(ts);
    return { start, stop, secs: (stop - start) / 1000, byClock: p.frames.some(f => f.hdr.clockMs) };
  }
  // A length of time the way a person says it: "42 minutes", "3 hours 5
  // minutes", "1 day 8 hours" — the two largest parts, no zeros.
  function durWords(secs) {
    if (secs == null || !Number.isFinite(secs)) return '—';
    const s = Math.round(secs);
    const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    if (s < 60) return pl(s, 'second');
    const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    if (d) return pl(d, 'day') + (h ? ' ' + pl(h, 'hour') : '');
    if (h) return pl(h, 'hour') + (m ? ' ' + pl(m, 'minute') : '');
    return pl(m, 'minute') + (m < 10 && sec ? ' ' + pl(sec, 'second') : '');
  }

  // ── where the receiver is ─────────────────────────────────────────────────────
  //
  // A capture pasted from a terminal or a data logger says nothing of where the
  // ERT-A2 that heard it was, so distances fall back to the middle of the
  // stations heard (resolve). The person reading can say instead: a station
  // from the list, by name or number, or a latitude and longitude. Then every
  // distance is the path from the receiver, a station far from it is flagged as
  // far, and addresses several stations share are settled by which is nearer
  // it. Kept on this browser, so the next day's capture from the same rig is
  // measured from the same place; Clear goes back to the middle.
  const RX_POS_KEY = 'mn-a2-receiver';
  const RX_ANT_MEANING = 'The antenna the receiver listened on, for Flood-Net\'s predicted fade margin from each station. A field station\'s 3 dBd collinear with 0.5 dB of cable is the starting figure; set its real height above the ground.';
  const RX_DESC_MEANING = 'Your own words for where the receiver was — the site, the mast, the vehicle — whether or not it is a station Flood-Net knows. Printed with the location on the PDF report.';
  const RX_POS_MEANING = 'Where the ERT-A2 that heard these frames was. The Km column, the far-away warnings and the choice between stations sharing an address are measured from here. Without it, they are measured from the middle of the stations heard.';
  function receiverPos() {
    const a = state.a2;
    if (a.rxPos === undefined) {
      a.rxPos = null;
      try {
        const v = JSON.parse(localStorage.getItem(RX_POS_KEY) || 'null');
        if (v && Number.isFinite(v.lat) && Number.isFinite(v.lon)) a.rxPos = v;
      } catch (_) { /* no storage here: nothing set */ }
    }
    return a.rxPos;
  }

  // A latitude and longitude ("-27.56, 151.95", "27.56 S 151.95 E", either
  // order), or a station from the list — by its name, number or Flood-Net id,
  // whole or a part that only one station's name holds.
  function readPlace(text) {
    const t = String(text || '').trim();
    if (!t) return { error: 'Type a station\'s name or number, or a latitude and longitude.' };
    const m = /^(-?\d+(?:\.\d+)?)\s*°?\s*([NSEWnsew])?\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*([NSEWnsew])?$/.exec(t);
    if (m) {
      const sign = (v, h) => Number(v) * (/[sw]/i.test(h || '') ? -1 : 1);
      let a = sign(m[1], m[2]), o = sign(m[3], m[4]);
      // Longitude first, by its letter or by being too big for a latitude.
      if (/[ew]/i.test(m[2] || '') || /[ns]/i.test(m[4] || '') || (Math.abs(a) > 90 && Math.abs(o) <= 90)) [a, o] = [o, a];
      if (Math.abs(a) > 90 || Math.abs(o) > 180) return { error: 'That is not a latitude and longitude Flood-Net can place.' };
      return { lat: a, lon: o, label: a.toFixed(4) + ', ' + o.toFixed(4) };
    }
    const sts = (state.data && state.data.stations || []).filter(x => x && x.lat != null && x.lon != null);
    const q = t.toLowerCase();
    const exact = sts.filter(x => String(x.name || '').toLowerCase() === q || String(x.station_number || '') === t || String(x.id) === t);
    const hits = exact.length ? exact : sts.filter(x => String(x.name || '').toLowerCase().includes(q));
    if (hits.length === 1) return { lat: Number(hits[0].lat), lon: Number(hits[0].lon), label: hits[0].name, stationId: hits[0].id,
                                    stationNumber: hits[0].station_number || null };
    if (!hits.length) return { error: state.data ? 'No station with a position is called that. Try its number, or type a latitude and longitude.' : 'No station file is loaded, so only a latitude and longitude can be placed.' };
    return { error: hits.length + ' stations match — say which: ' + hits.slice(0, 6).map(x => x.name).join(', ') + (hits.length > 6 ? ', …' : '') + '.' };
  }

  function receiverRow(res) {
    const a = state.a2, set = receiverPos();
    const now = set
      ? 'Measured from <b>' + esc(set.label) + '</b>' + (set.stationId == null ? '' : ' (' + set.lat.toFixed(3) + ', ' + set.lon.toFixed(3) + ')') + '.'
      : res && res.ref && res.ref.how === 'log' ? 'Measured from where the reception log puts the receiver.'
      : 'Not set, so distances are from the middle of the stations heard.';
    return '<div class="a2-rxpos pkt-block">'
      + '<label for="a2-rxpos-in">' + termHtml('Receiver location', RX_POS_MEANING) + '</label> '
      + '<input id="a2-rxpos-in" type="text" list="a2-rxpos-list" autocomplete="off" spellcheck="false"'
      + ' placeholder="a station\'s name or number, or latitude, longitude" value="' + escAttr(set ? set.label : '') + '"'
      + ' onfocus="Alert2.fillReceiverList()" onkeydown="if(event.key===\'Enter\'){event.preventDefault();Alert2.setReceiver(this.value);}"> '
      + '<button type="button" class="ghost" onclick="Alert2.setReceiver(document.getElementById(\'a2-rxpos-in\').value)">Use</button> '
      + (set ? '<button type="button" class="ghost" onclick="Alert2.clearReceiver()">Clear</button> ' : '')
      + '<span class="spec" role="status">' + (a.rxPosNote ? esc(a.rxPosNote) : now) + '</span>'
      + '</div>'
      + (set ? '<div class="a2-rxpos pkt-block">'
          + '<label for="a2-rxdesc-in">' + termHtml('Description', RX_DESC_MEANING) + '</label> '
          + '<input id="a2-rxdesc-in" type="text" maxlength="160" spellcheck="true"'
          + ' placeholder="what the place is — e.g. Toowoomba Radar, test rig on the comms tower" value="' + escAttr(set.desc || '') + '"'
          + ' onchange="Alert2.setReceiverDesc(this.value)" onkeydown="if(event.key===\'Enter\'){event.preventDefault();this.blur();}">'
          + ' <span class="spec">printed with the location on the PDF report</span></div>'
          + '<div class="a2-rxpos pkt-block">'
          + '<span>' + termHtml('Receiver antenna', RX_ANT_MEANING) + '</span> '
          + ['agl:height m above ground', 'dbd:gain dBd', 'loss:cable loss dB'].map(x => {
              const [k, lab] = x.split(':'), v = receiverAnt()[k];
              return '<label class="a2-num">' + esc(lab) + ' <input type="number" step="0.5" min="0" value="' + escAttr(String(v))
                + '" onchange="Alert2.setReceiverAnt(\'' + k + '\',this.value)"></label>';
            }).join(' ')
          + ' <span class="spec">for the predicted fade margin on the PDF report</span></div>'
        : '');
  }

  // The station names to pick from, built the first time the box is used.
  function fillReceiverList() {
    if (typeof document === 'undefined' || document.getElementById('a2-rxpos-list') || !state.data) return;
    const dl = document.createElement('datalist');
    dl.id = 'a2-rxpos-list';
    const names = [...new Set(state.data.stations.filter(x => x && x.lat != null && x.lon != null && x.name).map(x => x.name))].sort();
    dl.innerHTML = names.map(n => '<option value="' + escAttr(n) + '"></option>').join('');
    document.body.appendChild(dl);
  }

  function setReceiver(text) {
    const a = state.a2, r = readPlace(text);
    if (r.error) { a.rxPosNote = r.error; announce(r.error); refresh(); return; }
    const old = receiverPos();
    if (old && old.desc) r.desc = old.desc;
    if (old && old.ant) r.ant = old.ant;
    a.rxPos = r; a.rxPosNote = '';
    try { localStorage.setItem(RX_POS_KEY, JSON.stringify(r)); } catch (_) { /* kept for this visit only */ }
    a.mapView = null;
    announce('Distances are now measured from ' + r.label);
    refresh();
  }
  // The description is kept without redrawing the tab, so typing is not lost.
  function setReceiverDesc(text) {
    const r = receiverPos();
    if (!r) return;
    r.desc = String(text || '').trim().slice(0, 160);
    try { localStorage.setItem(RX_POS_KEY, JSON.stringify(r)); } catch (_) { /* kept for this visit only */ }
    announce(r.desc ? 'Receiver described as ' + r.desc : 'Receiver description cleared');
  }
  function setReceiverAnt(k, v) {
    const r = receiverPos(), n = Number(v);
    if (!r || !(k in RX_ANT_DEFAULT) || !Number.isFinite(n) || n < 0) return;
    r.ant = Object.assign({}, receiverAnt(), { [k]: n });
    try { localStorage.setItem(RX_POS_KEY, JSON.stringify(r)); } catch (_) { /* kept for this visit only */ }
  }
  function clearReceiver() {
    const a = state.a2;
    a.rxPos = null; a.rxPosNote = '';
    try { localStorage.removeItem(RX_POS_KEY); } catch (_) { /* nothing kept */ }
    a.mapView = null;
    announce('Receiver location cleared — distances are from the middle of the stations heard');
    refresh();
  }

  // Which half-days the frame stamps count from, against the receiver's clock
  // (placeStamp). The receiver's clock is read as this computer's local time,
  // so "the same half-days" is the stamp agreeing with that clock, and "UTC's"
  // is the two being this computer's UTC offset apart. The Serial Monitor,
  // which holds the stamps against this computer's own clock, can say UTC or
  // local outright — #157 Part 5 is that question.
  function basesText(b) {
    if (!b) return '';
    const n = b.local + b.utc + b.either;
    if (!n) return '';
    const fr = k => k + ' frame' + (k === 1 ? '' : 's');
    if (b.either && !b.local && !b.utc)
      return 'This computer is on UTC (or twelve hours from it), so this capture cannot say whether the stamps are UTC or local time.';
    const parts = [];
    if (b.local) parts.push('<b>' + fr(b.local) + '</b> count from the same 00:00 and 12:00 as the receiver\'s clock');
    if (b.utc) parts.push('<b>' + fr(b.utc) + '</b> from UTC\'s, this computer\'s UTC offset away from it — so one of the two keeps UTC and the other local time, and the spec says the stamps are UTC');
    if (b.none) parts.push(fr(b.none) + ' land more than ten minutes from both');
    return 'Frame stamps count seconds from the most recent 00:00 or 12:00: ' + parts.join('; ') + '.';
  }

  // Columns only one of the two formats can fill are dropped when the capture is
  // the other one, rather than drawn as a column of dashes: the ASCII lines have
  // a receiver clock and no RSSI, the binary frames the reverse.
  function cols(p) {
    return {
      clock: p.frames.some(f => !f.error && f.hdr.clockMs),
      rssi:  p.frames.some(f => !f.error && f.hdr.rssi != null),
    };
  }

  // data-key is what ties a row to its pin. Clicking anywhere in the row selects
  // the station — except the station name itself, which is a link out to the
  // Stations tab and stops the event.
  function rowAttrs(key, extra) {
    return ' class="a2-row' + (state.a2.sel === key ? ' sel' : '') + (extra ? ' ' + extra : '') + '"'
         + ' data-key="' + escAttr(key) + '" onclick="Alert2.select(\'' + escAttr(key) + '\')"';
  }

  // The keyboard's way onto a clickable row (#140, pattern 7b): the ALERT id
  // cell is a .row-open button doing what a click anywhere on the row does.
  // A station link is not enough — an unmatched address has no station link,
  // and that row would be reachable by mouse only.
  function rowOpenBtn(key, label) {
    return '<button type="button" class="row-open" onclick="event.stopPropagation();Alert2.select(\''
         + escAttr(key) + '\')" title="Select — highlight this address in the table and on the map">'
         + label + '</button>';
  }

  function readingsView(p, res) {
    const a = state.a2;
    const c = cols(p);
    const rows = rowsFor(p, res);
    const shown = rows.slice(0, a.limit);
    let html = '<div class="table-wrap a2-tablewrap"><table class="fields a2-table">'
      + '<caption class="sr-only">Decoded readings — one row per reading, in capture order</caption>'
      + '<thead><tr>'
      + '<th scope="col">FRAME TIME</th>' + (c.clock ? '<th scope="col">' + (p.stats.mode === 'rx' ? 'HEARD'
          : p.stats.mode === 'table' ? termHtml('LOGGED', 'When the data logger wrote the row, by its own clock. FRAME TIME is the frame\'s own stamp, set by the network.') : 'ERT-A2 CLOCK') + '</th>' : '')
      + '<th scope="col">ID</th><th scope="col">STATION</th><th scope="col">SENSOR</th><th scope="col">VALUE</th>'
      + (c.rssi ? '<th scope="col">RSSI</th>' : '') + '<th scope="col">' + (p.stats.mode === 'ascii' || p.stats.mode === 'table' ? 'LINE' : 'FRAME') + '</th>'
      + '</tr></thead><tbody>';
    shown.forEach(row => {
      const w = readingWhen(row.f, row.x ? 0 : row.r.offset);
      const id = row.x ? 'a2:' + a2Key(row.x.source, row.x.sensor) : row.r.alertId;
      html += '<tr' + rowAttrs(row.key, row.r.ok ? '' : 'a2-badrow') + '>'
        + '<td><code>' + esc(w.text) + '</code>'
        + (row.f.payload.ctl.test ? ' <span class="badge warn" title="Sent as test data">test</span>' : '') + '</td>'
        + (c.clock ? '<td><span class="spec">' + esc(clockText(row.f.hdr.clockMs)) + '</span></td>' : '')
        + '<td>' + rowOpenBtn(row.key, '<b>' + esc(String(id)) + '</b>') + '</td>'
        + '<td>' + stationCell(row.info) + '</td>'
        + '<td>' + typeCell(row.info, row.x) + '</td>'
        + '<td>' + valueCell(row) + '</td>'
        + (c.rssi ? '<td>' + rssiCell(row.f.hdr.rssi) + '</td>' : '')
        + '<td><button type="button" class="link-btn a2-link" onclick="event.stopPropagation();Alert2.openFrame(' + row.f.seq + ')" '
        + 'title="Open this frame in the anatomy view">'
        + (p.stats.mode === 'ascii' ? row.f.lineNo : p.stats.mode === 'table' ? row.r.lineNo : row.f.seq + 1) + ' ▸</button></td>'
        + '</tr>';
    });
    html += '</tbody></table></div>';
    if (!rows.length) html += '<p class="spec">No readings match the current filters.</p>';
    if (rows.length > shown.length)
      html += '<div class="pkt-block"><button class="ghost" onclick="Alert2.more()">Show '
            + Math.min(ROW_STEP, rows.length - shown.length) + ' more</button> '
            + '<span class="spec">showing ' + shown.length + ' of ' + rows.length + ' readings</span></div>';
    return html;
  }

  function stationsView(p, res) {
    const c = cols(p);
    const roll = stationRollup(p, res);
    let html = '<p class="sub">One row per ALERT address or ALERT2 sensor heard, newest value last. This is the view that answers '
             + '“is that station still reporting, and what is it saying”'
             + (c.rssi ? ' — and, from the USB capture, how well it is being heard.' : '.') + '</p>'
             + '<div class="table-wrap a2-tablewrap"><table class="fields a2-table">'
             + '<caption class="sr-only">Stations heard — one row per ALERT address, newest value last</caption>'
             + '<thead><tr>'
             + '<th scope="col">ID</th><th scope="col">STATION</th><th scope="col">SENSOR</th><th scope="col">HEARD</th>'
             + '<th scope="col">FIRST → LAST</th><th scope="col">RANGE</th><th scope="col">LATEST</th>'
             + (c.rssi ? '<th scope="col">RSSI MEDIAN</th><th scope="col">BEST / WORST</th>' : '')
             + '</tr></thead><tbody>';
    roll.forEach(e => {
      html += '<tr' + rowAttrs(e.key) + '>'
        + '<td>' + rowOpenBtn(e.key, '<b>' + esc(String(e.aid)) + '</b>')
        + (typeof e.aid === 'number' ? ' <button type="button" class="link-btn" onclick="event.stopPropagation();Alert2.trace(' + e.aid + ')" title="Every copy of this address, by the concentrator that sent it">trace</button>' : '') + '</td>'
        + '<td>' + stationCell(e.info) + '</td>'
        + '<td>' + typeCell(e.info, e.a2) + '</td>'
        + '<td>' + e.n + (e.heavy ? ' <span class="badge warn" title="Readings with ' + BIT_HEAVY + ' or more of their 24 bits set">' + e.heavy + ' look misheard</span>' : '') + '</td>'
        + '<td><code>' + esc(e.first ? e.first.text : '—') + '</code> → <code>' + esc(e.last ? e.last.text : '—') + '</code></td>'
        + '<td><span class="spec">' + e.min + ' – ' + e.max + '</span></td>'
        + '<td><span class="val">' + e.lastVal + '</span>'
        + (e.eng ? ' <span class="spec">' + esc(e.eng.text) + '</span>' : '') + '</td>'
        + (c.rssi ? '<td>' + rssiCell(e.rssiMed) + '</td>'
                  + '<td><span class="spec">' + (e.rssiBest == null ? '—' : e.rssiBest + ' / ' + e.rssiWorst) + '</span></td>' : '')
        + '</tr>';
    });
    html += '</tbody></table></div>';
    if (!roll.length) html += '<p class="spec">No valid readings in this capture.</p>';
    return html;
  }

  function framesView(p, res) {
    const a = state.a2;
    const list = a.onlyErrors ? p.frames.filter(f => f.error || f.warn.length) : p.frames;
    const shown = list.slice(0, Math.max(1, Math.floor(a.limit / 4)));
    // A frame opened from a trace or a reading may sit past the first page.
    const want = p.frames.find(f => f.seq === a.frameIdx);
    if (want && !shown.includes(want)) shown.unshift(want);
    let html = '<p class="sub">Every byte of a frame, coloured by meaning, above the readings it produced. '
             + 'Click a line to open it.</p>';
    html += shown.map(f => frameCard(f, res, f.seq === a.frameIdx)).join('');
    if (!list.length) html += '<p class="spec">No frames match the current filter.</p>';
    if (list.length > shown.length)
      html += '<div class="pkt-block"><button class="ghost" onclick="Alert2.more()">Show more</button> '
            + '<span class="spec">showing ' + shown.length + ' of ' + list.length + ' frames</span></div>';
    return html;
  }

  function ambiguityPanel(res) {
    const rows = [...res.byAlertId.values()].filter(r => r.conf === 'ambiguous' || r.conf === 'likely');
    if (!rows.length) return '';
    let html = `
      <div class="panel">
        <div class="panel-header"><h3>Addresses that need a choice <span class="badge warn">${rows.length}</span></h3></div>
        <p class="sub">These ALERT addresses belong to more than one station in the database, and the candidates are
          close enough together that the capture cannot separate them. Pick the right one and it applies to every
          reading on this address for the rest of the capture.</p>`;
    rows.forEach(r => {
      html += '<div class="a2-ambig"><div class="a2-ambig-id">' + r.aid
            + ' <span class="spec">' + r.count + ' reading' + (r.count === 1 ? '' : 's') + '</span></div><div>';
      // Candidates can share a name as well as an address — the database holds
      // more than one pair of same-named records — so the station number goes on
      // the button too. Two identical buttons would be no choice at all.
      const sameName = new Set(r.cands.map(c => c.station.name)).size < r.cands.length;
      r.cands.forEach(c => {
        const on = r.chosen === c;
        const num = c.station.station_number;
        html += '<button class="ghost' + (on ? ' on' : '') + '" onclick="Alert2.pick(' + r.aid + ',\'' + escAttr(c.station.id) + '\')">'
          + esc(c.station.name) + (sameName && num ? ' <small>· ' + esc(num) + '</small>' : '') + '</button>'
          + '<span class="spec"> ' + (c.distKm == null ? 'no coordinates' : Math.round(c.distKm) + ' km from ' + esc(refName(res)))
          + (!sameName && num ? ' · ' + esc(num) : '')
          + ' · ' + c.siblings + '/' + c.siblingsTotal + ' of its other addresses heard'
          + (c.types.length ? ' · ' + esc(c.types.join(', ')) : '') + '</span><br>';
      });
      html += '</div></div>';
    });
    if (Object.keys(state.a2.picks).length)
      html += '<div class="pkt-block"><button class="ghost" onclick="Alert2.clearPicks()">Clear all pinned choices</button></div>';
    html += '</div>';
    return html;
  }

  // ── where the IDs come from ───────────────────────────────────────────────────
  //
  // The question this answers: an ALERT2 receiver says it heard a legacy
  // station hundreds of kilometres away — did it? The chain is
  //
  //   legacy station ──ALERT Binary, no checksum──▶ concentrator (an ALERT2
  //   repeater: decodes the word, keeps address and value) ──ALERT2, error-
  //   corrected──▶ … repeaters … ──▶ this receiver
  //
  // so the frame's source address names who heard the legacy word, and the
  // only hop that can have changed the address is the first. A concentrator
  // whose legacy receiver mishears turns one station into dozens of addresses,
  // each landing on whatever station in the country carries it. Three things
  // tell that apart from a real far-off network: the concentrator's share of
  // words that look misheard (legacyWord), whether its addresses repeat as a
  // station's do, and whether a clean concentrator heard the same transmission
  // at the same second (twins).

  // A record's identity across the copies a receiver hears of one frame (the
  // same frame by two paths is two receptions): its concentrator, the frame's
  // stamp and its four bytes. A frame with no stamp cannot be matched up, so
  // each of its copies counts.
  function recKey(f, r) {
    return f.hdr.source + '/' + (f.payload && f.payload.stamp != null ? f.payload.stamp : '#' + f.seq) + '/' + r.bytes.join('.');
  }

  function concentrators(p, res) {
    const by = new Map(), seen = new Set();
    p.frames.forEach(f => {
      if (f.error || !f.records.length) return;
      const k = String(f.hdr.source);
      let e = by.get(k);
      if (!e) by.set(k, e = { source: f.hdr.source, self: f.hdr.decoder != null && String(f.hdr.source) === String(f.hdr.decoder),
                              station: a2Station(f.hdr.source), frames: 0, copies: 0, records: 0, ids: new Map(),
                              heavy: 0, unknown: 0, far: 0, paths: new Map() });
      e.frames++;
      const path = f.hdr.path && f.hdr.path.length ? f.hdr.path.join(' → ') : 'direct';
      e.paths.set(path, (e.paths.get(path) || 0) + 1);
      f.records.forEach(r => {
        if (!r.ok) return;
        e.copies++;
        const key = recKey(f, r);
        if (seen.has(key)) return;
        seen.add(key);
        e.records++;
        e.ids.set(r.alertId, (e.ids.get(r.alertId) || 0) + 1);
        if (r.ones >= BIT_HEAVY) e.heavy++;
        const info = res.byAlertId.get(r.alertId);
        if (!info || info.conf === 'unknown') e.unknown++;
        else if (info.far) e.far++;
      });
    });
    return [...by.values()].map(e => {
      const n = [...e.ids.values()];
      const share = e.records ? e.heavy / e.records : 0;
      // Clean concentrators ran 1–4 % on the capture behind BIT_HEAVY, the
      // damaged one 61 %. Twenty records is too few to say either way.
      const verdict = e.records < 20 ? 'few' : share >= 0.2 ? 'bad' : share >= 0.08 ? 'warn' : 'ok';
      return Object.assign(e, { nIds: e.ids.size, regular: n.filter(c => c >= 3).length, once: n.filter(c => c === 1).length, share, verdict });
    }).sort((a, b) => b.records - a.records);
  }

  const VERDICT = {
    ok:   { badge: 'ok',   text: 'clean',          note: 'Few of its records look misheard — about what real addresses and values with many 1s account for.' },
    warn: { badge: 'warn', text: 'worth a look',   note: 'More of its records look misheard than a clean concentrator\'s do. Trace its far and unmatched addresses.' },
    bad:  { badge: 'bad',  text: 'mishearing',     note: 'A fifth or more of what it concentrates looks misheard: its legacy receiver is turning stations into addresses that are not theirs. Its far matches are most likely not those stations at all.' },
    few:  { badge: '',     text: 'too few to say', note: 'Fewer than twenty records — not enough to judge.' },
  };

  const pct = x => (x * 100 < 10 ? (x * 100).toFixed(1) : Math.round(x * 100)) + ' %';

  // When a reading was taken, on one clock for the whole capture: the frame's
  // placed stamp less the record's hold (ms), or — unplaced — its half-day
  // count, which only compares with another unplaced one.
  function recTime(f, r) {
    if (f.time) return { t: (f.time.ms != null ? f.time.ms : f.time.local) - (r.offset || 0) * 1000, unit: 'ms' };
    const s = recStamp(f, r);
    return s == null ? null : { t: s * 1000, unit: 'hd' };
  }

  // Readings by the second they were taken, built once a parse.
  function byTime(p) {
    if (p._byTime) return p._byTime;
    const m = new Map();
    p.frames.forEach(f => {
      if (f.error) return;
      f.records.forEach(r => {
        if (!r.ok) return;
        const w = recTime(f, r);
        if (!w) return;
        const k = w.unit + Math.round(w.t / 1000);
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(r);
      });
    });
    return (p._byTime = m);
  }

  // The readings another concentrator heard within two seconds of this one
  // that it could have been made from by bits turning to 1 — every 1 in theirs
  // is a 1 in this one, address and value both. A word with nearly every bit
  // set is consistent with almost anything, so past three candidates this
  // says how many there were rather than pretend to choose.
  function twins(p, r) {
    const f = r.frame, w = recTime(f, r);
    if (!w) return null;
    const idx = byTime(p), base = Math.round(w.t / 1000), out = new Map();
    for (let d = -2; d <= 2; d++) {
      (idx.get(w.unit + (base + d)) || []).forEach(c => {
        if (c === r || String(c.frame.hdr.source) === String(f.hdr.source) || c.ones >= BIT_HEAVY) return;
        if ((c.alertId | r.alertId) !== r.alertId || (c.value | r.value) !== r.value) return;
        const k = c.alertId + ':' + c.value;
        if (!out.has(k)) out.set(k, { r: c, forced: r.ones - c.ones, dt: Math.abs(d) });
      });
    }
    return [...out.values()].sort((a, b) => a.forced - b.forced || a.dt - b.dt);
  }

  function trace(p, res, aid) {
    const info = res.byAlertId.get(aid) || null;
    const by = new Map(), seen = new Set(), copies = [];
    p.frames.forEach(f => {
      if (f.error) return;
      f.records.forEach(r => {
        if (r.alertId !== aid) return;
        copies.push(r);
        const key = recKey(f, r);
        if (seen.has(key)) return;
        seen.add(key);
        const k = String(f.hdr.source);
        let e = by.get(k);
        if (!e) by.set(k, e = { source: f.hdr.source, self: f.hdr.decoder != null && String(f.hdr.source) === String(f.hdr.decoder),
                                recs: [], values: new Map(), heavy: 0, ones: 0 });
        e.recs.push(r);
        e.values.set(r.value, (e.values.get(r.value) || 0) + 1);
        if (r.ones >= BIT_HEAVY) e.heavy++;
        e.ones += r.ones;
      });
    });
    return { aid, info, copies, bySource: [...by.values()].sort((a, b) => b.recs.length - a.recs.length) };
  }

  function sourceName(e) {
    if (e.source == null) return '<span class="spec">not named</span>';
    return '<b>' + esc(String(e.source)) + '</b>'
      + (e.self ? ' <span class="spec">this receiver</span>' : e.station ? ' ' + stationLink(e.station) : '');
  }

  function originView(p, res) {
    const a = state.a2;
    const list = concentrators(p, res);
    let html = '<p class="sub">An ALERT2 frame on port 1 carries <b>legacy ALERT readings</b>: some ALERT2 repeater — the '
      + '<b>concentrator</b>, which the frame names as its source address — heard a legacy station on the legacy channel, decoded its '
      + 'word to an address and a value, and packed the two into three bytes and a time offset (Application Layer v1.3 §3). '
      + 'Legacy ALERT Binary carries <b>no checksum</b>, so a word the concentrator misheard is packed and sent on just as a good one is, '
      + 'and ALERT2\'s error correction — which covers only the ALERT2 hop — delivers the damage intact. A misheard word is a different '
      + 'address, and it lands on whichever station in the country carries that address. Its fingerprint is 1s: a real reading has about '
      + 'half of its 24 bits set; a misheard one has most of them.</p>';

    if (!list.length) return html + '<p class="spec">This capture carries no ALERT concentration records.</p>';

    html += '<h4 class="a2-h">Concentrators — who heard the legacy words</h4>'
      + '<div class="table-wrap a2-tablewrap"><table class="fields a2-table">'
      + '<caption class="sr-only">One row per ALERT2 source address that sent concentration records</caption>'
      + '<thead><tr><th scope="col">SOURCE</th><th scope="col">RECORDS</th><th scope="col">ADDRESSES</th>'
      + '<th scope="col" title="Addresses heard three or more times — a station reports again and again">REPEATING</th>'
      + '<th scope="col" title="Addresses heard once — a misheard word rarely comes out the same way twice">ONCE</th>'
      + '<th scope="col" title="Records with ' + BIT_HEAVY + ' or more of their 24 address and value bits set">LOOK MISHEARD</th>'
      + '<th scope="col">NO STATION</th><th scope="col">OVER ' + FAR_KM + ' KM</th><th scope="col">VERDICT</th></tr></thead><tbody>';
    list.forEach(e => {
      const v = VERDICT[e.verdict];
      const on = a.traceSrc != null && String(a.traceSrc) === String(e.source);
      html += '<tr class="a2-row' + (on ? ' sel' : '') + '" onclick="Alert2.traceSource(' + (e.source == null ? 'null' : Number(e.source)) + ')">'
        + '<td><button type="button" class="row-open" onclick="event.stopPropagation();Alert2.traceSource(' + (e.source == null ? 'null' : Number(e.source)) + ')" '
        + 'title="Show what this concentrator sent">' + sourceName(e) + '</button></td>'
        + '<td>' + e.records.toLocaleString() + (e.copies > e.records ? ' <span class="spec">(' + e.copies.toLocaleString() + ' copies)</span>' : '') + '</td>'
        + '<td>' + e.nIds.toLocaleString() + '</td><td>' + e.regular.toLocaleString() + '</td><td>' + e.once.toLocaleString() + '</td>'
        + '<td><b>' + pct(e.share) + '</b> <span class="spec">' + e.heavy.toLocaleString() + '</span></td>'
        + '<td>' + (e.records ? pct(e.unknown / e.records) : '—') + '</td>'
        + '<td>' + (e.records ? pct(e.far / e.records) : '—') + '</td>'
        + '<td><span class="badge ' + v.badge + '" title="' + esc(v.note) + '">' + v.text + '</span></td></tr>';
    });
    html += '</tbody></table></div>'
      + '<div class="spec">Records count each reading once however many paths brought it here; copies are every reception. '
      + '“No station” and “over ' + FAR_KM + ' km” are measured from ' + esc(refName(res)) + '. Click a concentrator for its addresses.</div>';

    const sel = a.traceSrc !== undefined && a.traceSrc !== null ? list.find(e => String(e.source) === String(a.traceSrc)) : null;
    if (sel) html += sourcePanel(sel, res);

    html += '<h4 class="a2-h">Trace an address</h4>'
      + '<div class="row pkt-block"><label class="a2-num">ALERT address <input id="a2-trace" type="number" min="0" max="8191" step="1" value="'
      + (a.traceId == null ? '' : a.traceId) + '" onkeydown="if(event.key===\'Enter\')Alert2.trace(this.value)"></label>'
      + '<div class="fit"><button class="ghost" onclick="Alert2.trace(document.getElementById(\'a2-trace\').value)">Trace</button></div></div>';
    if (a.traceId != null) html += tracePanel(p, res, trace(p, res, a.traceId));
    return html;
  }

  // One concentrator's addresses: the ones it sends most, and the ones that
  // match a station far away or none — each a click from its trace.
  function sourcePanel(e, res) {
    const row = ([aid, n]) => {
      const info = res.byAlertId.get(aid);
      return '<tr><td><button type="button" class="row-open" onclick="Alert2.trace(' + aid + ')" title="Trace this address">' + aid + '</button></td>'
        + '<td>' + n + '</td><td>' + stationCell(info) + '</td><td>' + typeCell(info) + '</td>'
        + '<td><span class="spec">' + onesOf(aid, 0) + ' of 13</span></td></tr>';
    };
    const ids = [...e.ids.entries()].sort((x, y) => y[1] - x[1]);
    const odd = ids.filter(([aid]) => { const i = res.byAlertId.get(aid); return !i || i.conf === 'unknown' || i.far; });
    const table = (rows, cap) => '<div class="table-wrap a2-tablewrap"><table class="fields a2-table"><caption class="sr-only">' + esc(cap) + '</caption>'
      + '<thead><tr><th scope="col">ID</th><th scope="col">RECORDS</th><th scope="col">STATION</th><th scope="col">SENSOR</th><th scope="col" title="How many of the address\'s own 13 bits are 1">ADDRESS 1s</th></tr></thead><tbody>'
      + rows.map(row).join('') + '</tbody></table></div>';
    const paths = [...e.paths.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, n]) => esc(k) + ' <span class="spec">×' + n + '</span>').join(' · ');
    return '<div class="note compact pkt-block"><b>Source ' + esc(String(e.source)) + '</b>'
      + (e.self ? ' is this receiver itself.' : e.station ? ' is ' + stationLink(e.station) + '.' : ' is not an ALERT2 address Flood-Net knows — which station it is, and where, is the first thing to find out.')
      + ' Its frames came in by ' + paths + '.</div>'
      + '<div class="a2-cols"><div><h5 class="a2-h">Most sent</h5>' + table(ids.slice(0, 15), 'Addresses this concentrator sent most') + '</div>'
      + '<div><h5 class="a2-h">No station, or over ' + FAR_KM + ' km — ' + odd.length + '</h5>'
      + (odd.length ? table(odd.slice(0, 15), 'Addresses this concentrator sent that match no station or a far one') : '<p class="spec">None.</p>') + '</div></div>';
  }

  function tracePanel(p, res, t) {
    const info = t.info;
    let html = '<div class="note compact pkt-block"><b>' + t.aid + '</b> is <code>' + t.aid.toString(2).padStart(13, '0') + '</code> — '
      + onesOf(t.aid, 0) + ' of its 13 address bits are 1. ';
    if (!t.copies.length) return html + 'It is not in this capture.</div>';
    html += 'Heard ' + t.copies.length + ' time' + (t.copies.length === 1 ? '' : 's') + ' from ' + t.bySource.length + ' concentrator' + (t.bySource.length === 1 ? '' : 's') + '.</div>';

    // Who the database says it is.
    const cands = info ? info.cands : [];
    html += '<h5 class="a2-h">Stations carrying ' + t.aid + '</h5>';
    html += cands.length
      ? '<ul class="pkt-cheat">' + cands.map(c => '<li>' + stationLink(c.station)
          + ' <span class="spec">' + (c.types.length ? esc(c.types.join(', ')) + ' · ' : '')
          + (c.distKm == null ? 'no coordinates' : Math.round(c.distKm) + ' km from ' + esc(refName(res)))
          + ' · ' + c.siblings + ' of its ' + c.siblingsTotal + ' other address' + (c.siblingsTotal === 1 ? '' : 'es') + ' heard'
          + (info.chosen === c ? ' · <b>the one this tab chose</b> (' + esc(CONF[info.conf].text) + ')' : '') + '</span></li>').join('') + '</ul>'
        + '<p class="spec">A station really being heard usually brings its other addresses with it; a misheard word brings only itself.</p>'
      : '<p class="spec">No station in Flood-Net carries this address.</p>';

    // By concentrator: what each sent under this address.
    html += '<h5 class="a2-h">By concentrator</h5><div class="table-wrap a2-tablewrap"><table class="fields a2-table">'
      + '<caption class="sr-only">This address, by the concentrator that sent it</caption>'
      + '<thead><tr><th scope="col">SOURCE</th><th scope="col">RECORDS</th><th scope="col">VALUES</th>'
      + '<th scope="col" title="Average of the 24 address and value bits set">MEAN 1s</th><th scope="col">LOOK MISHEARD</th></tr></thead><tbody>';
    t.bySource.forEach(e => {
      e.station = a2Station(e.source);
      const vals = [...e.values.keys()].sort((x, y) => x - y);
      const shown = vals.length > 14 ? vals.slice(0, 7).join(', ') + ' … ' + vals.slice(-5).join(', ') : vals.join(', ');
      html += '<tr><td>' + sourceName(e) + '</td><td>' + e.recs.length + '</td>'
        + '<td><span class="spec">' + vals.length + ' distinct:</span> <code>' + esc(shown) + '</code></td>'
        + '<td>' + (e.ones / e.recs.length).toFixed(1) + '</td>'
        + '<td>' + e.heavy + ' <span class="spec">' + pct(e.heavy / e.recs.length) + '</span></td></tr>';
    });
    html += '</tbody></table></div>'
      + '<p class="spec">A real sensor\'s values move the way the sensor does — a rain count stepping up, a battery sitting near one number. '
      + 'Values that scatter across the range, mostly 1s, from one concentrator while another sends the same address cleanly, are that concentrator\'s misreadings.</p>';

    // The copies themselves, newest last, each with its bytes and its twins.
    const recs = t.bySource.flatMap(e => e.recs).sort((x, y) => (recTime(x.frame, x) || { t: 0 }).t - (recTime(y.frame, y) || { t: 0 }).t);
    const shown = recs.slice(-40);
    html += '<h5 class="a2-h">Readings' + (recs.length > shown.length ? ' — the last ' + shown.length + ' of ' + recs.length : '') + '</h5>'
      + '<div class="table-wrap a2-tablewrap"><table class="fields a2-table"><caption class="sr-only">Every reading of this address</caption>'
      + '<thead><tr><th scope="col">TAKEN</th><th scope="col">SOURCE</th><th scope="col">PATH</th><th scope="col">RECORD</th>'
      + '<th scope="col">LEGACY WORD</th><th scope="col">VALUE</th><th scope="col">1s</th>'
      + '<th scope="col" title="Clean readings another concentrator heard within two seconds that this one could have been made from by bits turning to 1">SAME SECOND, ELSEWHERE</th>'
      + '<th scope="col">FRAME</th></tr></thead><tbody>';
    shown.forEach(r => {
      const f = r.frame, w = legacyWord(r.alertId, r.value);
      let tw = '';
      if (r.ones >= BIT_HEAVY) {
        const list = twins(p, r);
        tw = !list ? '<span class="spec">no time to match on</span>'
          : !list.length ? '<span class="spec">none heard</span>'
          : list.length > 3 ? '<span class="spec">' + list.length + ' readings fit — too many 1s to say which</span>'
          : list.map(x => { const i = res.byAlertId.get(x.r.alertId); const st = i && i.chosen ? i.chosen.station : null;
              return '<b>' + x.r.alertId + '</b>:' + x.r.value + ' <span class="spec">from ' + esc(String(x.r.frame.hdr.source))
                + (st ? ' · ' + esc(st.name) : '') + ' · ' + x.forced + ' bit' + (x.forced === 1 ? '' : 's') + ' forced</span>'; }).join('<br>');
      }
      html += '<tr' + (r.ones >= BIT_HEAVY ? ' class="a2-badrow"' : '') + '>'
        + '<td><code>' + esc(readingWhen(f, r.offset).text) + '</code></td>'
        + '<td>' + esc(String(f.hdr.source)) + '</td>'
        + '<td><span class="spec">' + (f.hdr.path && f.hdr.path.length ? esc(f.hdr.path.join(' → ')) : 'direct') + '</span></td>'
        + '<td><code>' + r.bytes.map(hx).join(' ') + '</code></td>'
        + '<td><code>' + w.bytes.map(hx).join(' ') + '</code></td>'
        + '<td>' + r.value + '</td>'
        + '<td>' + r.ones + (r.ones >= BIT_HEAVY ? ' <span class="badge warn">looks misheard</span>' : '') + '</td>'
        + '<td>' + tw + '</td>'
        + '<td><button type="button" class="link-btn a2-link" onclick="Alert2.openFrame(' + f.seq + ')" title="Open this frame in the anatomy view">'
        + (p.stats.mode === 'ascii' ? f.lineNo : f.seq + 1) + ' ▸</button></td></tr>';
    });
    html += '</tbody></table></div>';
    return html;
  }

  // ── rendering: coverage map ───────────────────────────────────────────────────
  //
  // What a capture is really telling you is who this receiver can hear, and that
  // is a geographic question. One pin per station heard, sized by how much it
  // sent and — on a USB capture — coloured by how well it came in, which turns a
  // list of readings into a picture of the receiver's coverage.
  //
  // The pins and the table are one selection, not two: clicking a pin lights up
  // every row that station sent, and clicking a row lights up its pin. A station
  // carries several ALERT addresses, so the two only line up if they agree on
  // the station being the unit — which is what selKey settles.

  function mapPoints(p, res) {
    const by = new Map();
    p.frames.forEach(f => {
      if (f.error) return;
      f.records.forEach(r => {
        if (!r.ok) return;
        const info = res.byAlertId.get(r.alertId);
        const st = info && info.chosen ? info.chosen.station : null;
        if (!st || st.lat == null || st.lon == null) return;
        let e = by.get(st.id);
        if (!e) by.set(st.id, e = { st, key: selKey(st, r.alertId), aids: new Set(), n: 0, rssi: [], conf: info.conf });
        e.aids.add(r.alertId);
        e.n++;
        if (f.hdr.rssi != null) e.rssi.push(f.hdr.rssi);
      });
      f.sensors.forEach(x => {
        if (!x.ok) return;
        const info = res.byA2 ? res.byA2.get(a2Key(x.source, x.sensor)) : null;
        const st = info && info.chosen ? info.chosen.station : null;
        if (!st || st.lat == null || st.lon == null) return;
        const id = 'a2:' + a2Key(x.source, x.sensor);
        let e = by.get(st.id);
        if (!e) by.set(st.id, e = { st, key: selKey(st, id), aids: new Set(), n: 0, rssi: [], conf: info.conf });
        e.aids.add(id);
        e.n++;
        if (f.hdr.rssi != null) e.rssi.push(f.hdr.rssi);
      });
    });
    return [...by.values()].map(e => Object.assign(e, {
      rssiMed:   median(e.rssi),
      rssiBest:  e.rssi.length ? maxOf(e.rssi) : null,
      rssiWorst: e.rssi.length ? minOf(e.rssi) : null,
    }));
  }

  function mapPanel(p, res) {
    if (!state.data) return `
      <div class="panel">
        <div class="panel-header"><h3>Where these packets came from</h3></div>
        <div class="note compact">No station file loaded, so there is nothing to put on a map. Load <b>stations.json</b> from the header.</div>
      </div>`;
    const pts = mapPoints(p, res);
    const withRssi = pts.filter(e => e.rssiMed != null).length;
    // Addresses, not stations. A station carries three or four of them, so
    // counting pins against addresses reports the difference as missing.
    const unplaced = [...res.byAlertId.values()]
      .filter(r => !r.chosen || r.chosen.station.lat == null || r.chosen.station.lon == null).length;

    const legend = withRssi
      ? '<div class="a2-legend"><span class="spec">Pin colour — RSSI</span>'
        + RSSI_BANDS.map(b => '<span class="a2-lkey" title="' + esc(b.note) + '"><i style="--dot:' + bandVar(b) + '"></i>' + esc(b.label) + '</span>').join('')
        + '<span class="spec">bands are indicative; pin size is how many readings the station sent</span></div>'
      : '<div class="a2-legend"><span class="spec">Pin size is how many readings the station sent. '
        + 'Paste a USB capture instead and the pins colour by RSSI.</span></div>';

    return `
      <div class="panel">
        <div class="panel-header"><h3>Where these packets came from <span class="badge ok">${pts.length} station${pts.length === 1 ? '' : 's'}</span></h3></div>
        <p class="sub">Every station this receiver heard in the capture. Click a pin to light up its readings in the
          table below; click a reading and its pin lights up here. The station name in either place opens it on the
          <button type="button" class="link-btn" onclick="switchTab('stations')">Stations</button> tab.</p>
        <div id="a2-map" class="a2-map"></div>
        ${legend}
        ${pts.length ? '' : '<div class="note compact">None of the addresses in this capture resolved to a station with coordinates, so there is nothing to draw yet.</div>'}
        ${unplaced > 0 && pts.length ? '<div class="spec">' + unplaced + ' address' + (unplaced === 1 ? '' : 'es') + ' in this capture could not be placed — unmatched, ambiguous, or a station with no coordinates on file.</div>' : ''}
      </div>`;
  }

  function initCoverageMap(p, res) {
    stopMap();
    const el = document.getElementById('a2-map');
    if (!el || !state.data || typeof L === 'undefined' || !p || !res) return;
    const a = state.a2;
    const pts = mapPoints(p, res);

    // SVG, not canvas. The big Stations map needs the canvas renderer for its
    // 3,000-odd pins; a capture holds tens, and SVG gives each one a real DOM
    // node — which is what makes bringToFront on a selection safe. The canvas
    // renderer defers that to an animation frame, and a frame that lands after
    // the tab has been left is drawing into a context the removed map took with
    // it.
    const map = a.map = L.map('a2-map');
    // The getter, not the map: stopMap() sets this back to null on the way out
    // of the tab, and the shell has to see that (#142).
    registerLiveMap('Alert2', () => state.a2.map);
    // Leaflet's keyboard handler makes the container a tab stop, so it needs a
    // name — and the name carries the counts, parts 1–2 of the graphic pattern
    // (design-system §3); part 3, the data itself, is the table below the map.
    const withRssi = pts.filter(e => e.rssiMed != null).length;
    el.setAttribute('aria-label',
      'Coverage map — ' + pts.length + ' station' + (pts.length === 1 ? '' : 's')
      + ' this receiver heard, pin size by readings sent'
      + (withRssi ? ', pin colour by signal strength' : ''));
    // A view before any layer is added: Leaflet defers layer adds until the map
    // has one, and a deferred add can otherwise run against a renderer that has
    // not been set up. Replaced by the fit below on the same tick.
    map.setView(MAP_HOME, 4);
    addBaseLayers(map);
    a.mapLayer = L.layerGroup().addTo(map);
    a.mapMarks = new Map();

    const most = Math.max(1, ...pts.map(e => e.n));
    pts.forEach(e => {
      const band = rssiBand(e.rssiMed);
      const m = L.circleMarker([e.st.lat, e.st.lon], {
        radius: 5 + 5 * Math.sqrt(e.n / most),
        color: '#fff', weight: 1.5,
        fillColor: band ? bandColor(band) : cssVar('--muted', '#5a6b7d'), fillOpacity: .85,
      });
      m.a2Key = e.key;
      m.a2Base = { fill: band ? bandColor(band) : cssVar('--muted', '#5a6b7d') };
      m.bindPopup(mapPopup(e));
      m.on('click', () => select(e.key, 'map'));
      m.addTo(a.mapLayer);
      a.mapMarks.set(e.key, m);
    });

    // The receiver, where it is known: a ring of its own, under the pins.
    const rxAt = res.ref && res.ref.kind === 'receiver' ? [res.ref.lat, res.ref.lon] : null;
    if (rxAt) {
      L.circleMarker(rxAt, { radius: 8, color: cssVar('--text', '#14181c'), weight: 3, fillColor: '#fff', fillOpacity: 1 })
        .bindTooltip(esc('Receiver' + (res.ref.label ? ' — ' + res.ref.label : '')), { direction: 'top' })
        .addTo(a.mapLayer).bringToBack();
    }
    if (pts.length) {
      const b = L.latLngBounds(pts.map(e => [e.st.lat, e.st.lon]).concat(rxAt ? [rxAt] : []));
      // A single pin has no extent to fit, and fitBounds on a degenerate box
      // zooms to the tile server's limit.
      if (pts.length === 1) map.setView(b.getCenter(), 11);
      else map.fitBounds(b.pad(0.15));
    }
    // A filter or a scale change re-renders the tab, which throws the map away
    // and builds this one. Restoring the last view means the operator does not
    // lose their pan every time they tick a box.
    if (a.mapView) map.setView(a.mapView.center, a.mapView.zoom);
    map.on('moveend zoomend', () => { a.mapView = { center: map.getCenter(), zoom: map.getZoom() }; });
    setTimeout(() => { try { map.invalidateSize(); } catch (_) {} }, 0);
    applySelection();
  }

  function mapPopup(e) {
    const ids = [...e.aids].sort((x, y) => String(x).localeCompare(String(y), undefined, { numeric: true })).join(', ');
    return '<b>' + esc(e.st.name) + '</b>'
      + (e.st.station_number ? '<br><span class="spec">' + esc(e.st.station_number) + '</span>' : '')
      + '<br>' + e.n + ' reading' + (e.n === 1 ? '' : 's') + ' on address' + (e.aids.size === 1 ? ' ' : 'es ') + ids
      + (e.rssiMed != null
          ? '<br>RSSI <b>' + e.rssiMed + ' dBm</b> median, ' + e.rssiBest + ' best / ' + e.rssiWorst + ' worst'
          : '')
      + '<br><button type="button" class="link-btn" onclick="goToStation(\'' + escAttr(e.st.id) + '\')">Open on the Stations tab →</button>';
  }

  function stopMap() {
    const a = state.a2;
    a.map = removeMap(a.map);
    a.mapLayer = null; a.mapMarks = null;
  }

  // Selection is a highlight, not a filter, so it never re-renders: the rows and
  // the markers already exist and only their styling changes. Re-rendering here
  // would rebuild the map — and lose the pan, the popup and the click that
  // caused it — for something CSS can do.
  function applySelection() {
    const a = state.a2;
    document.querySelectorAll('#a2-view tr.a2-row').forEach(tr => {
      tr.classList.toggle('sel', a.sel != null && tr.dataset.key === a.sel);
    });
    if (a.mapMarks) a.mapMarks.forEach((m, key) => {
      const on = key === a.sel;
      m.setStyle({ color: on ? '#111' : '#fff', weight: on ? 3 : 1.5, fillOpacity: on ? 1 : .85 });
      if (on) m.bringToFront();
    });
  }

  function select(key, from) {
    const a = state.a2;
    a.sel = (a.sel === key) ? null : key;
    applySelection();
    if (a.sel == null) return;
    if (from === 'map') {
      const row = document.querySelector('#a2-view tr.a2-row.sel');
      if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      const m = a.mapMarks && a.mapMarks.get(a.sel);
      if (m && a.map) {
        // Pan only if the pin is off-screen, and never change the zoom. The map
        // opens fitted to the whole capture, which is the view worth keeping —
        // zooming to a pin every time a row is clicked throws that away and
        // leaves the operator re-orienting after each click.
        if (a.map.panInside) a.map.panInside(m.getLatLng(), { padding: [40, 40] });
        else a.map.panTo(m.getLatLng());
        m.openPopup();
      }
    }
  }

  // ── reference ─────────────────────────────────────────────────────────────────

  function referencePanel() {
    const rows = FIELDS.map((spec, i) => '<tr>'
      + '<td><b>' + (i + 1) + '</b></td>'
      + '<td><span class="swatch" style="--dot:var(--c-' + ROLE_VAR[spec.role] + ')"></span>' + esc(spec.label) + '</td>'
      + '<td>' + (spec.sure ? '<span class="badge ok">established</span>' : '<span class="badge warn">constant only</span>') + '</td>'
      + '<td class="spec">' + esc(spec.note || '') + '</td></tr>').join('');
    const binRows = BIN_ORDER.map(([tag, depth]) => {
      const spec = BIN_TAGS[tag];
      return '<tr>'
        + '<td class="a2-el-tag" style="--depth:' + depth + '"><code>' + tag + '</code></td>'
        + '<td><span class="swatch" style="--dot:' + (spec.role === 'rssi' ? 'var(--ok)' : 'var(--c-' + ROLE_VAR[spec.role] + ')') + '"></span>' + esc(spec.label) + '</td>'
        + '<td>' + (spec.sure ? '<span class="badge ok">established</span>' : '<span class="badge warn">constant only</span>') + '</td>'
        + '<td class="spec">' + esc(spec.note || '') + '</td></tr>';
    }).join('');

    return `
      <details class="panel a2-fold">
        <summary>Two ways in — and which one has the RSSI</summary>
        <p class="sub">An ERT-A2 emits two different things on two different ports, and they do not carry the same
          information. This tab reads both; paste either and it works out which it is looking at.</p>

        <div class="a2-methods">
          <div class="a2-method">
            <h4>1 · ALERT2 ASCII protocol <span class="badge">secondary RS232 port</span></h4>
            <p class="spec">One comma-delimited line per received frame: the tag <code>ALERT2A</code>, 23 more
              fixed fields of receiver metadata — including the unit's own real-time clock — then the frame payload
              as hex bytes, one field per byte.</p>
            <div class="a2-raw"><code>ALERT2A,1,9999,ELPRO,N,1,2026,6,8,19,10,41.296,0,0,0,0,0,1,0,0,0,7,7,9999,74,64,F0,7E,18,15,00</code></div>
            <ul class="pkt-cheat">
              <li><b>Gives you</b> the receiver's clock, so a frame can be dated as well as timed, and a line that
                reads as text in any terminal.</li>
              <li><b>Does not give you RSSI.</b> None of the 24 fields is a signal level, and none is a verdict on the
                frame: field 18 is the MANT port and field 22 the hop limit (ALERT2 IND API v1.1 §5.2).</li>
              <li><b>Capture it with</b> PuTTY or any terminal on the RS232 port, and paste or load the log.</li>
            </ul>
          </div>
          <div class="a2-method">
            <h4>2 · ELPRO binary framing <span class="badge ok">USB port</span></h4>
            <p class="spec">What Ranger's own <em>Serial Data</em> pane shows when it is connected over USB: the
              ASCII word <code>ALERT2</code> as six bytes, a length, then tag/length/value elements — and one of
              those elements is the RSSI.</p>
            <div class="a2-raw"><code>41 4C 45 52 54 32 4D 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F …  9C 2F 01 94</code></div>
            <ul class="pkt-cheat">
              <li><b>Gives you RSSI</b> — element <code>9C2F</code>, one signed byte, dBm. <code>94</code> above is
                −108 dBm.</li>
              <li><b>Does not give you the receiver's clock.</b> There is no date or time of day in the framing at
                all; Ranger stamps its own display from the PC. The only time in a binary capture is the payload's
                own time stamp, seconds into the half-day.</li>
              <li><b>Capture it with</b> a terminal on the USB port, or by copying the hex straight out of Ranger's
                Serial Data pane. Paste it here — space-delimited, run together, wrapped mid-frame, it does not
                matter, because the frames are found by the <code>ALERT2</code> sync rather than by the line breaks.</li>
            </ul>
          </div>
        </div>

        <div class="note compact">
          <b>Is Ranger asking for this?</b> The capture is receive-only, so it shows what the USB port emits and
          not what, if anything, Ranger sent to turn it on. Nothing was needed to read it back — a terminal on the
          USB port produces these frames — so the working answer is that the two ports simply speak different
          protocols, and the USB one is the richer of the two. If a unit is ever found emitting nothing on USB
          until spoken to, that is the thing to revisit.
        </div>

        <details>
          <summary class="pkt-summary">Method 1 — ALERT2 ASCII protocol, field reference</summary>

          <p class="spec">Every line is the IND API's MANT PDU string (ALERT2 IND API v1.1 §5.2): <code>ALERT2A</code>,
            23 more fixed fields, then — only when fields 17, 14 and 16 say so — a destination address, a MANT PDU ID
            and a count of repeater addresses followed by the addresses, and then the frame payload as hex bytes, one
            field per byte. Field 23 gives the payload length, which is what distinguishes a complete line from one
            the terminal wrapped or cut short.</p>

          <div class="table-wrap a2-tablewrap"><table class="fields a2-table">
            <caption class="sr-only">The 24 fields of an ALERT2 ASCII line, in order, with how well each meaning is established</caption>
            <thead><tr>
            <th scope="col">#</th><th scope="col">FIELD</th><th scope="col">CONFIDENCE</th><th scope="col">NOTES</th>
          </tr></thead><tbody>${rows}</tbody></table></div>
        </details>

        <details>
          <summary class="pkt-summary">Method 2 — ELPRO binary framing, element reference</summary>

          <p class="spec">Six ASCII bytes <code>41 4C 45 52 54 32</code> (“ALERT2”) sync the frame, one byte gives
            the length of everything that follows, and the rest is tag / length / value. A tag byte with its top
            bit set is the first of a two-byte tag; otherwise the tag is that single byte. Length is always one
            byte. Two elements are containers whose value is more elements — shown indented below.</p>

          <div class="table-wrap a2-tablewrap"><table class="fields a2-table">
            <caption class="sr-only">The elements of the ELPRO binary framing, in wire order, nesting shown by indent</caption>
            <thead><tr>
            <th scope="col">TAG</th><th scope="col">ELEMENT</th><th scope="col">CONFIDENCE</th><th scope="col">NOTES</th>
          </tr></thead><tbody>${binRows}</tbody></table></div>

          <h4 class="a2-h">The same PDU, twice</h4>
          <p class="spec">Element <code>15</code> holds the air-link PDU as it landed — a two-byte length, the PDU,
            then <code>A1</code> fill out to a fixed 24-byte buffer. Element <code>14</code> holds the same bytes
            split into a six-byte MANT header and the payload, with the RSSI appended. Both copies were
            byte-identical on every frame checked, so the decoder reads the split one and reports it when they
            disagree, rather than silently preferring one.</p>

          <h4 class="a2-h">Reading the RSSI by hand</h4>
          <p class="spec">The last four bytes of a frame are almost always <code>9C 2F 01 xx</code>: tag
            <code>9C2F</code>, length 1, then the value. Read <code>xx</code> as a signed byte —
            <code>94</code> → −108, <code>8E</code> → −114, <code>A8</code> → −88. Every value in the two reference
            captures fell between −81 and −114 dBm, which is the range a VHF receiver at the edge of its
            sensitivity actually works over.</p>

          <h4 class="a2-h">How this was established</h4>
          <p class="spec">44 binary frames from Ranger's Serial Data pane were decoded here and compared line for
            line against Ranger's own decode of the same 44 packets. Source address, agency, frame time, every
            ALERT address, every value and every RSSI matched on all 44 — including the multi-reading frames,
            where Ranger lists the readings in a different order. A second capture of 78 frames then parsed to the
            same structure with every byte accounted for: no leftover bytes between frames, no element the decoder
            did not recognise, and nothing it had to warn about. Elements that were constant across all of them are
            marked “constant only” rather than guessed at.</p>
        </details>

        <details>
          <summary class="pkt-summary">Shared by both — the payload, and what the readings mean</summary>

          <h4 class="a2-h">Payload — the control byte and the time stamp</h4>
          <ul class="pkt-cheat">
            <li>Byte 1 — the <b>application control byte</b> (Application Layer v1.3 §2.1.1, §3.2.1): bits 0–1 the
              version (0), bit 2 a time stamp follows, bit 3 <b>test data</b> — sent while a site is set up or
              serviced — bits 4–6 an optional PDU id (7 is off), bit 7 a second control byte follows.
              <code>0x74</code>, on almost every frame, is version 0 with a stamp, not test, PDU id off;
              <code>0x7C</code> is the same flagged as test; <code>0x70</code> carries no stamp.</li>
            <li>Then, when bit 2 says so, the <b>time stamp</b>: sixteen bits of seconds since the most recent 00:00
              or 12:00 — a half-day count, because sixteen bits cannot hold a day. The spec says UTC. Whether this
              network keeps UTC or local time is the open question in #157, so the tab puts the stamp on the
              half-day nearest when the receiver says the frame arrived, in both, and says which one fits.</li>
            <li>Then, by the port the header names: <b>ALERT concentration</b> records (port 1), or the
              <b>self-report</b> a gauge sends of its own sensors (port 0).</li>
          </ul>

          <h4 class="a2-h">ALERT concentration — one reading, four bytes</h4>
          <ul class="pkt-cheat">
            <li><code>byte 0</code> — ALERT address, low 8 bits.</li>
            <li><code>byte 1</code> — <code>DDDAAAAA</code>: value bits 10–8 on top, address bits 12–8 below.
              This is the only part of the encoding that is not obvious by eye — a byte that looks like part of
              the address is carrying the top of the value as well.</li>
            <li><code>byte 2</code> — value, low 8 bits.</li>
            <li><code>byte 3</code> — <b>time offset</b>: the seconds the repeater held the reading before it
              exported the frame (§3.3.2), so the reading's own time is the stamp less this. Not a status — no part
              of a record says whether it is good.</li>
            <li>So address is 13 bits (0–8191) and value 11 bits (0–2047) — the same widths a legacy ALERT
              sensor transmits, which is why the Decoder's ALERT Packets view decodes one of these records to the same
              id and value under its <b>A2C</b> layout. A frame carries one reading or many, repeated to the end
              of the payload, usually the rainfall, water level and battery of one field station.</li>
            <li><b>Who heard it.</b> The four bytes are what the <b>concentrator</b> — the ALERT2 station the frame names as
              its source address — kept of a legacy ALERT word it heard over the air: the address and the value, the word
              itself thrown away (§3.3.1). Legacy ALERT Binary has no checksum, so a word the concentrator misheard is kept
              and sent on as faithfully as a good one, and ALERT2's error correction only vouches for the hops after it.
              A misheard word is mostly 1s and usually lands on a station far away; the <b>Where the IDs come from</b> view
              sorts that out, concentrator by concentrator.</li>
          </ul>

          <h4 class="a2-h">Self-reports — an ALERT2 gauge's own readings</h4>
          <ul class="pkt-cheat">
            <li>One or more reports, each a type, a length (one byte to 127; above that the top bit is set and the
              length is the next fifteen bits) and that many bytes (§2.1).</li>
            <li><b>Type 1, the General Sensor Report</b> (§2.2): sensor id, a format/length byte, the value — again and
              again. The format is the high nibble: 1 unsigned, 2 signed, 3 floating point (FP2, IEEE single or
              double), 4 text; the low nibble is how many bytes. Sensor ids 0–8 are usually rain, air temperature,
              humidity, pressure, wind speed, direction and gust, stage and battery voltage — recommended by the spec,
              not required, so a station's own record of its sensors wins.</li>
            <li><b>Type 2, the tipping bucket</b> (§2.3): sensor id, format/length, the bucket's running count, then a
              byte per tip in the period — seconds before the report.</li>
            <li>Any other type is shown as its bytes, named, and is not an error. Each value is stored under the
              gauge's own ALERT2 address and its sensor id, <code>a2:&lt;gauge&gt;/&lt;sensor&gt;</code> — the
              identity Flood-Net keeps relayed ALERT2 readings under (0024).</li>
          </ul>

          <h4 class="a2-h">How this was established</h4>
          <p class="spec">From the NHWC specifications: ALERT2 IND API v1.1 §5.2 (Feb 2016) for the line, MANT v1.2
            Fig 2-2 (Jan 2025) for the header bits, and Application Layer v1.3 §2–3 (Nov 2019) for the payload. They
            were checked against a 444-frame capture from a test ERT-A2 and the same traffic decoded by ELPRO's Ranger
            software: addresses, values and times matched Ranger's record for record. The one frame of the 444 the
            first decoder called corrupt is the test rig's own General Sensor Report — port 0, hop limit 1: battery
            129, stage −1247, rain 8 — byte for byte. 339 of the 348 addresses heard matched a station in Flood-Net.
            The engineering scales below are interpretations, not part of the protocol.</p>

          <h4 class="a2-h">Engineering values</h4>

          <ul class="pkt-cheat">
            <li><b>Battery</b> — raw ÷ 10 volts. 213 battery readings in the reference capture fell between 130
              and 142, which is 13.0–14.2 V and nothing else plausible.</li>
            <li><b>Rainfall</b> — a cumulative tip count, ×&nbsp;mm per tip. Counts step up one at a time
              in the capture, which is a tipping bucket; the millimetres per tip is a site configuration
              (<code>TBRGbucketSize</code>) and wins when the address resolves to a station that carries
              one. Otherwise it falls back to the input below, 0.2&nbsp;mm by default — either way the
              value shown says whether it was recorded for that site or assumed.</li>
            <li><b>Water level</b> — left as raw counts. The scale is set per site and nothing in the capture
              reveals it, so no conversion is offered.</li>
            <li><b>2047</b> on any sensor is all eleven bits set: over-range, or a sensor reading nothing.</li>
          </ul>
        </details>

        <details>
          <summary class="pkt-summary">Getting the capture out of the ERT-A2</summary>

          <p class="spec">Web Serial would let this page read the unit directly, and is the point this tool is
            building towards — everything below is the interim, and the traffic it decodes is the argument for
            opening that up.</p>

          <h4 class="a2-h">Pasting</h4>
          <p class="spec">Either format goes straight into the box: an ASCII log as it comes out of PuTTY, or hex
            copied out of Ranger's Serial Data pane. The hex ingest strips a bracketed timestamp or a hex-dump
            offset column off the front of each line first — their digits are hex too, and would otherwise be read
            as data — then treats everything left as one byte stream and finds the frames by their sync word. That
            is what makes Ranger's pane usable directly: it wraps at whatever width the window happens to be, and
            here that does not matter.</p>

          <h4 class="a2-h">Loading a file</h4>
          <p class="spec"><b>Choose log file…</b> works in every browser and reads the file once, as it stood at
            that moment. UTF-16 logs are detected by their byte-order mark rather than assumed away.</p>

          <h4 class="a2-h">Watching a file</h4>
          <p class="spec">PuTTY writes its session log continuously (Session → Logging has <em>Flush log file
            frequently</em> on by default, so the file is not held back until the session closes), and a watched log
            is re-read as it grows, so the decode keeps up with the unit without a serial port being involved.
            <b>Drag the log onto this tab</b> from File Explorer — or the folder PuTTY logs into, to watch whichever
            log in it is newest. That works in every browser, and it still works on a managed machine whose policy
            has switched the browser's file picker off (<code>DefaultFileSystemReadGuardSetting</code>), because a
            dropped file is read through a different API that the policy does not cover. Where the picker is
            allowed, <b>Watch a log file…</b> does the same from a dialog. A file picked with <b>Choose log file…</b>
            cannot be watched: the browser refuses to read it again once it has changed, which is what made the
            first attempt at this fail. The Serial Monitor's ERT-A2 card follows a log the same way, as a live
            dashboard.</p>
        </details>
      </details>`;
  }

  const ROLE_VAR = { ident: 'ident', addr: 'addr', time: 'time', status: 'status', len: 'hd' };

  // ── sample ────────────────────────────────────────────────────────────────────
  // Real lines from a test ERT-A2, chosen to exercise every ingest path: plain
  // frames, a multi-reading frame, a line the terminal wrapped, a PuTTY banner
  // dropped mid-capture, a line carrying a terminal timestamp, the rig's own
  // self-report, and a line cut off at the end of the log. Every one was
  // received after noon, so every stamp counts from 12:00.
  const SAMPLE = [
    'ALERT2A,1,9999,ELPRO,N,1,2026,6,8,19,10,41.296,0,0,0,0,0,1,0,0,0,7,7,9999,74,64,F0,7E,18,15,00',
    'ALERT2A,1,9999,ELPRO,N,1,2026,6,8,19,28,32.582,0,0,0,0,0,1,0,0,0,7,11,9999,74,69,20,2D,13,8A,00,2C,13,0C,00',
    // The same 15-byte frame a narrow terminal window folds in two. Nothing in
    // the protocol wraps: this is the terminal, and the tail has to be sewn back
    // on or the frame reads as one truncated line and one line of noise.
    'ALERT2A,1,9999,ELPRO,N,1,2026,6,8,19,29,46.068,0,0,0,0,0,1,0,0,0,7,15,9999,74,69,69,1F,08,89,00,1D,08,39,00',
    ',1E,08,02,00',
    '[2026-06-08 19:39:43.586] ALERT2A,1,9999,ELPRO,N,1,2026,6,8,19,39,43.586,0,0,0,0,0,1,0,0,0,7,15,9999,74,6B,BE,65,08,86,00,66,C8,2F,00,69,08,00,00',
    'ALERT2A,1,9999,ELPRO,N,1,2026,6,8,20,19,13.761,0,0,0,0,0,1,0,0,0,7,11,9999,74,75,00,B5,08,84,00,24,08,08,00',
    // The one frame in 444 the first decoder called corrupt, and it is not: port
    // 0 (field 18), hop limit 1 (field 22), and a General Sensor Report — the
    // test rig's battery 129, stage −1247 and rain 8 (#209).
    'ALERT2A,1,9999,ELPRO,N,1,2026,6,8,20,51,10.161,0,0,0,0,0,0,0,0,0,1,19,9999,74,7C,7E,01,0E,08,11,81,07,23,FF,FB,21,00,14,00,00,00,08',
    'A=~=~=~=~=~=~=~=~=~=~=~= PuTTY log 2026.08.10 14:35:06 =~=~=~=~=~=~=~=~=~=~=~=',
    'ALERT2A,1,9999,ELPRO,N,1,2026,6,8,21,14,57.981,0,0,0,0,0,1,0,0,0,7,7,9999,74,86,1C,0E,10,0A,00',
    'ALERT2A,1,9999,ELPRO,N,1,2026,6,8,22,15,20.039,0,0,0,0,0,1,0,0,0,7,7,9',
  ].join('\n');

  // The same unit's USB port, in the binary framing — real frames from the
  // Ranger capture these were decoded against, so the RSSI figures are the ones
  // Ranger reported for them. Chosen to exercise the hex ingest as well: one,
  // two and three-reading frames, a frame the pane wrapped mid-way, a line
  // carrying a terminal timestamp in front of the hex, and a capture that stops
  // part-way through a frame.
  const SAMPLE_BIN = [
    '41 4C 45 52 54 32 4D 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F 15 24 84 10 02 00 0D 84 11 18 00 0D 00 10 70 07 27 0F 74 86 1C 0E 10 0A 00 A1 A1 A1 A1 A1 A1 A1 A1 A1 84 12 01 00 14 17 84 00 06 00 10 70 07 27 0F 84 01 07 74 86 1C 0E 10 0A 00 9C 2F 01 94',
    '41 4C 45 52 54 32 51 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F 15 24 84 10 02 00 11 84 11 18 00 11 00 10 70 0B 27 0F 74 86 6F DF 92 41 00 CE 12 00 00 A1 A1 A1 A1 A1 84 12 01 00 14 1B 84 00 06 00 10 70 0B 27 0F 84 01 0B 74 86 6F DF 92 41 00 CE 12 00 00 9C 2F 01 8E',
    '41 4C 45 52 54 32 51 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F 15 24 84 10 02 00 11 84 11 18 00 11 00 10 70 0B 27 0F 74 86 AF 87 09 8C 00 86 29 5B 00 A1 A1 A1 A1 A1 84 12 01 00 14 1B 84 00 06 00 10 70 0B 27 0F 84 01 0B 74 86 AF 87 09 8C 00 86 29 5B 00 9C 2F 01 93',
    // Ranger's Serial Data pane wraps at the width of the window, so a frame is
    // routinely cut in half like this. Nothing has to sew it back together: the
    // sync word and the length byte find the frame, and the line break is noise.
    '41 4C 45 52 54 32 4D 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F 15 24 84 10 02 00 0D 84 11 18 00 0D 00 10 70 07 27 0F 74 86 E8',
    '9A 15 06 00 A1 A1 A1 A1 A1 A1 A1 A1 A1 84 12 01 00 14 17 84 00 06 00 10 70 07 27 0F 84 01 07 74 86 E8 9A 15 06 00 9C 2F 01 98',
    '41 4C 45 52 54 32 4D 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F 15 24 84 10 02 00 0D 84 11 18 00 0D 00 10 70 07 27 0F 74 87 17 98 88 5A 00 A1 A1 A1 A1 A1 A1 A1 A1 A1 84 12 01 00 14 17 84 00 06 00 10 70 07 27 0F 84 01 07 74 87 17 98 88 5A 00 9C 2F 01 97',
    '41 4C 45 52 54 32 55 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F 15 24 84 10 02 00 15 84 11 18 00 15 00 10 70 0F 27 0F 74 87 DF 65 08 8B 00 66 C8 2F 00 69 08 00 00 A1 84 12 01 00 14 1F 84 00 06 00 10 70 0F 27 0F 84 01 0F 74 87 DF 65 08 8B 00 66 C8 2F 00 69 08 00 00 9C 2F 01 95',
    // The digits in that timestamp are all valid hex. Stripped as a prefix, not
    // read as bytes — which is the whole reason the ingest looks at lines at all.
    '[2026-08-10 14:45:09] 41 4C 45 52 54 32 4D 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F 15 24 84 10 02 00 0D 84 11 18 00 0D 00 10 70 07 27 0F 74 88 08 25 10 0B 00 A1 A1 A1 A1 A1 A1 A1 A1 A1 84 12 01 00 14 17 84 00 06 00 10 70 07 27 0F 84 01 07 74 88 08 25 10 0B 00 9C 2F 01 93',
    '41 4C 45 52 54 32 4D 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F 15 24 84 10 02 00 0D 84 11 18 00 0D 00 10 70 07 27 0F 74 89 34 CD 14 8C 00 A1 A1 A1 A1 A1 A1 A1 A1 A1 84 12 01 00 14 17 84 00 06 00 10 70 07 27 0F 84 01 07 74 89 34 CD 14 8C 00 9C 2F 01 95',
    '41 4C 45 52 54 32 4D 75 01 01 18 02 27 0F 77 05 45 4C 50 52',
  ].join('\n');

  // ── rendering: the tab ────────────────────────────────────────────────────────

  const ROW_STEP = 400;

  // The paste box is a bar pinned to the top of the tab: paste, and the page below
  // decodes at once and stays in view while you read it. The other ways in (a file,
  // a watched log, the reception log) and the long explanation fold away under it.
  function inputPanel() {
    const a = state.a2;
    const w = a.watch;
    return `
      <div class="panel a2-capture">
        <div class="a2-capbar">
          <textarea id="a2-text" class="a2-input" spellcheck="false" rows="3"
                  aria-label="Capture — paste an ALERT2 ASCII log, USB hex or a data logger's table here"
                  placeholder="ALERT2A,1,9999,ELPRO,N,1,2026,6,8,19,10,41.296,0,0,0,0,0,1,0,0,0,7,7,9999,74,64,F0,7E,18,15,00&#10;41 4C 45 52 54 32 4D 75 01 01 18 02 27 0F 77 05 45 4C 50 52 4F …"
                  oninput="state.a2.text=this.value" onpaste="Alert2.onPaste()">${esc(a.text)}</textarea>
          <div class="a2-capbtns">
            <button class="primary" onclick="Alert2.decode()" title="Decode what is in the box (pasting decodes on its own)">Decode</button>
            <button class="ghost" onclick="Alert2.loadSample('ascii')">Sample — RS232 ASCII</button>
            <button class="ghost" onclick="Alert2.loadSample('bin')">Sample — USB hex</button>
            <button class="ghost" onclick="Alert2.loadSample('table')" title="Rows from a Campbell logger recording a field rig's ERT-A2">Sample — logger table</button>
            <button class="ghost" onclick="Alert2.clear()">Clear</button>
          </div>
        </div>
        <div id="a2-status" class="note compact pkt-block"${a.source ? '' : ' hidden'}>${esc(a.source)}</div>
        ${a.watchErr ? '<div class="note compact warn pkt-block">' + a.watchErr + '</div>' : ''}
        <details class="a2-more"${(a.moreOpen || a.rx || w || a.rxNote) ? ' open' : ''} ontoggle="state.a2.moreOpen=this.open">
          <summary>Other ways to load a capture, and what each one holds</summary>
          <p class="sub">Three things can go in here. Paste an <b>ALERT2 ASCII log</b> from the RS232 port —
          session banners, wrapped lines and terminal timestamps are all handled, so paste it as it comes. Or paste
          the <b>hex from the USB port</b>, straight out of Ranger's Serial Data pane or any terminal: that one
          carries the RSSI. Or paste a <b>data logger's table</b> — a Campbell TOA5 file, or any CSV with a heading
          row, one row per reading: Flood-Net works out which column is which from the headings, and lists what it
          decided under <i>Columns read</i> so a wrong guess can be put right. Any of these, pick a file instead if
          that is easier. Or, signed in as an editor, read what a
          receiver sending to Flood-Net heard — a Raspberry Pi's RTL-SDR or the Serial Monitor — out of the
          <b>reception log</b>.</p>
          <div class="a2-modes">
          <span class="spec">Read as</span>
          ${modeBtn('auto', 'Auto-detect', 'Look at the capture and decide — right for anything pasted whole')}
          ${modeBtn('ascii', 'ALERT2A ASCII', 'The comma-delimited protocol on the secondary RS232 port')}
          ${modeBtn('bin', 'USB hex', 'The binary framing the USB port emits — the one with RSSI in it')}
          ${modeBtn('table', 'Logger table', 'A data logger\'s table of ERT-A2 output: a Campbell TOA5 file, or any CSV with a heading row')}
        </div>
          <div class="row pkt-block">
            <div class="fit"><button class="ghost" onclick="Alert2.chooseFile()">Choose log file…</button></div>
            ${w ? '<div class="fit"><button class="ghost" onclick="Alert2.stopWatching()">Stop watching ' + esc(w.name) + '</button></div>'
                : LogFollow.canPick() ? '<div class="fit"><button class="ghost" onclick="Alert2.watchFile()">Watch a log file…</button></div>' : ''}
          </div>
          ${rxRow()}
          <input type="file" id="a2-file" accept=".txt,.log,.csv,.hex,.dat,text/plain" hidden onchange="Alert2.onFile(this)">
        ${w ? '' : '<div class="spec a2-drop-hint">To <b>watch a log as PuTTY writes it</b>, drag the file — or the folder it logs into — onto this tab from File Explorer. It is re-read as it grows, and that works even where IT has switched the browser\'s file picker off.</div>'}
        </details>
      </div>`;
  }

  // Reading the reception log. A window, then — once it is loaded — which of
  // the receivers in it to look at. The box wins while it holds a capture, so
  // the note says so rather than leave a load looking like it did nothing.
  const RX_WINDOWS = { '1h': { ms: 3600e3, label: 'hour' }, '6h': { ms: 6 * 3600e3, label: '6 hours' }, '24h': { ms: 86400e3, label: '24 hours' } };
  const RX_LIMIT = 50000;   // the most reception_window() returns

  function rxRow() {
    const a = state.a2, rx = a.rx;
    const opt = (v, label, on) => '<option value="' + escAttr(v) + '"' + (on ? ' selected' : '') + '>' + esc(label) + '</option>';
    const pts = rx && rx.points.length > 1
      ? '<label class="a2-num">receiver <select onchange="Alert2.setRxPoint(this.value)">'
        + rx.points.map(x => opt(x.id, x.name + ' (' + x.n.toLocaleString() + ')', x.id === a.rxPoint)).join('')
        + opt('', 'all of them (' + rx.rows.length.toLocaleString() + ')', a.rxPoint === '') + '</select></label>'
      : '';
    return '<div class="row pkt-block">'
      + '<div class="fit"><button class="ghost" onclick="Alert2.loadReceptions()" title="Every ALERT2 concentration record a receiver sending to Flood-Net heard, with its bytes, its concentrator and its path — editors only">From Flood-Net — reception log</button></div>'
      + '<label class="a2-num">the last <select onchange="Alert2.setRxWindow(this.value)">'
      + Object.keys(RX_WINDOWS).map(k => opt(k, RX_WINDOWS[k].label, a.rxWindow === k)).join('') + '</select></label>'
      + pts + '</div>'
      + (a.rxNote ? '<div class="note compact pkt-block">' + esc(a.rxNote)
          + (rx && a.text.trim() ? ' The capture in the box is what is shown — clear it to see the receptions.' : '') + '</div>' : '');
  }

  // aria-pressed, because .on is a colour: the pressed state has to reach a
  // reader that never sees the accent background (#140).
  function modeBtn(id, label, title) {
    const on = state.a2.mode === id;
    return '<button class="a2-vtab' + (on ? ' on' : '') + '" aria-pressed="' + on + '" title="' + esc(title)
         + '" onclick="Alert2.setMode(\'' + id + '\')">' + esc(label) + '</button>';
  }

  function optionsRow() {
    const a = state.a2;
    const cb = (key, label, title) => '<label class="a2-cb" title="' + esc(title || '') + '">'
      + '<input type="checkbox" ' + (a[key] ? 'checked' : '') + ' onchange="Alert2.setOpt(\'' + key + '\',this.checked)"> ' + esc(label) + '</label>';
    return '<div class="a2-opts">'
      + cb('onlyErrors', 'Only problems', 'Show just the frames and readings something is wrong with')
      + cb('hideUnknown', 'Hide unmatched addresses', 'Drop readings whose ALERT address matches no station in the database')
      + cb('hideHeavy', 'Hide readings that look misheard', 'Drop concentration records with ' + BIT_HEAVY + ' or more of their 24 address and value bits set')
      + cb('eng', 'Engineering values', 'Convert battery and rainfall counts, using the scales below')
      // Labels, not spans: the caption beside a number box has to *be* its name,
      // or the box announces as an unlabelled spinbutton (#140).
      + '<label class="a2-num" title="Fallback only — a station carrying a recorded TBRGbucketSize uses that instead">'
      + 'mm per tip (fallback) <input type="number" step="0.1" min="0" value="' + a.mmPerTip
      + '" oninput="Alert2.setOpt(\'mmPerTip\',this.value)"></label>'
      + '<label class="a2-num">battery ÷ <input type="number" step="1" min="1" value="' + a.battDiv
      + '" oninput="Alert2.setOpt(\'battDiv\',this.value)"></label>'
      + '</div>';
  }

  function viewPanel(p, res) {
    const a = state.a2;
    const tab = (id, label) => '<button class="a2-vtab' + (a.view === id ? ' on' : '') + '" aria-pressed="' + (a.view === id) + '" onclick="Alert2.setView(\'' + id + '\')">' + esc(label) + '</button>';
    let body;
    if (a.view === 'frames')        body = framesView(p, res);
    else if (a.view === 'stations') body = stationsView(p, res);
    else if (a.view === 'origin')   body = originView(p, res);
    else                            body = readingsView(p, res);
    return `
      <div class="panel">
        <div class="panel-header"><h3>Decoded</h3></div>
        <div class="a2-vtabs">${tab('readings', 'Readings')}${tab('stations', 'By station')}${tab('frames', 'Frame anatomy')}${tab('origin', 'Where the IDs come from')}
          <span class="a2-vspacer"></span>
          <button class="ghost" onclick="Alert2.exportCsv()">Export CSV</button>
          <button class="ghost" onclick="Alert2.exportJson()">Export JSON</button>
          <button class="ghost" onclick="Alert2.exportPdf()" title="A PDF of the summary, the map, the stations and every reading the filters leave — one file to email or keep">Export PDF</button>
        </div>
        ${optionsRow()}
        <div id="a2-view">${body}</div>
      </div>`;
  }

  // ── Columns read: what each heading of a logger table was taken to be ───────
  //
  // Every column, its heading and first value, what it was read as and why —
  // by its heading, by its values, or by the person reading — with a choice to
  // put a wrong guess right. A choice is kept by heading, so it survives
  // pasting the next day's table from the same logger program.
  const HOW = {
    heading:  { text: 'by heading', note: 'The heading is one of the names this kind of column goes by.' },
    values:   { text: 'by values',  note: 'The heading was not one Flood-Net knows, so it went by what is in the column: four hex bytes, dates, or signal levels between −140 and −20.' },
    override: { text: 'your choice', note: 'You chose what this column is. Kept for tables with the same heading until you undo it.' },
  };
  function columnsPanel(p) {
    const t = p.table;
    if (!t || typeof LoggerTable === 'undefined') return '';
    const groups = { core: 'The reading', link: 'How it arrived', place: 'Where it is from', logger: 'The logger\'s own' };
    const options = cur => '<option value=""' + (cur ? '' : ' selected') + '>kept as it is</option>'
      + Object.keys(groups).map(g => '<optgroup label="' + escAttr(groups[g]) + '">'
          + LoggerTable.FIELDS.filter(f => f.group === g)
              .map(f => '<option value="' + f.k + '"' + (cur === f.k ? ' selected' : '') + '>' + esc(f.label) + '</option>').join('')
          + '</optgroup>').join('');
    const read = t.columns.filter(c => c.field).length;
    const mine = Object.keys(state.a2.tableMap || {}).length;
    const rows = t.columns.map(c => {
      const f = c.field ? LoggerTable.field(c.field) : null;
      const how = c.how && HOW[c.how];
      return '<tr><th scope="row"><code>' + esc(c.heading) + '</code>' + (c.unit ? ' <span class="spec">' + esc(c.unit) + '</span>' : '') + '</th>'
        + '<td><code>' + esc(String(c.sample).slice(0, 40)) + '</code></td>'
        + '<td><select aria-label="' + escAttr('What the column ' + c.heading + ' is') + '" onchange="Alert2.setColumn(' + c.i + ',this.value)">'
        + options(c.field) + '</select></td>'
        + '<td>' + (f ? '<span class="spec">' + esc(f.meaning) + '</span>'
                      : '<span class="spec">' + esc(c.extra || 'Not one Flood-Net reads') + ' — shown and exported with each reading as the logger wrote it.</span>') + '</td>'
        + '<td>' + (how ? '<span class="term-chip badge' + (c.how === 'heading' ? ' ok' : '') + '" title="' + escAttr(how.note) + '">' + esc(how.text) + '</span>' : '') + '</td></tr>';
    }).join('');
    const key = Object.keys(HOW).map(k => '<li><b>' + esc(HOW[k].text) + '</b> — ' + esc(HOW[k].note) + '</li>').join('');
    return `
      <div class="panel">
        <details class="a2-more a2-colmap"${!t.ok || state.a2.colsOpen ? ' open' : ''} ontoggle="state.a2.colsOpen=this.open">
          <summary><b>Columns read</b> — ${read} of ${t.columns.length} understood${t.ok ? '' : ', and the reading itself not found: say which column is which below'}</summary>
          <p class="sub">What Flood-Net took each heading of this table to be. Different logger programs name their columns
            differently and put them in a different order, so they are read by heading and, failing that, by what is in them.
            If a guess is wrong, choose what the column really is; the choice is kept for tables with the same heading.</p>
          ${mine ? '<div class="pkt-block"><button class="ghost" onclick="Alert2.resetColumns()">Undo my ' + mine + ' choice' + (mine === 1 ? '' : 's') + '</button></div>' : ''}
          <div class="table-wrap"><table class="fields a2-table">
            <caption class="sr-only">Columns of the pasted table and what each was read as</caption>
            <thead><tr><th scope="col">HEADING</th><th scope="col">FIRST VALUE</th><th scope="col">READ AS</th><th scope="col">WHAT IT IS</th>
              <th scope="col">${termHtml('HOW', 'How Flood-Net decided: by the heading\'s name, by the values in the column, or by your choice.')}</th></tr></thead>
            <tbody>${rows}</tbody>
          </table></div>
          <details class="a2-more"><summary>What the words on this panel mean</summary><ul class="spec">${key}</ul></details>
        </details>
      </div>`;
  }

  function render() {
    const p = current();
    const res = p ? resolve(p) : null;
    return `
    <div class="pkt a2 page" style="--page-max:1280px" ondragover="Alert2.dragOver(event)" ondrop="Alert2.dropFile(event)">

      <div class="panel">
        <div class="panel-header"><h2>ALERT2 / ERT-A2 Serial Decoder</h2></div>
        <p class="sub">Decodes what an ELPRO ERT-A2 puts on its serial ports: receiver metadata, the frame's own
          timestamp, the signal level it came in at, and the ALERT readings packed into its payload — each one
          matched back to a station in the Flood-Net database and put on the map. The readings inside are ordinary
          13-bit ALERT addresses and 11-bit values, the same ones the
          <button type="button" class="link-btn" onclick="switchTab('packets')">ALERT Packets</button> tab decodes one at a time.</p>
        ${state.data ? '' : '<div class="note compact">No station file loaded — addresses will decode but nothing will be named or mapped. Load <b>stations.json</b> from the header to see station names.</div>'}
      </div>

      ${inputPanel()}
      ${p ? '' : '<div class="note compact">Paste a capture above, or press a Sample button, and it decodes straight away, right here.</div>'}
      ${p ? summaryPanel(p, res) : ''}
      ${p && p.table ? columnsPanel(p) : ''}
      ${p && res ? ambiguityPanel(res) : ''}
      ${p && res ? mapPanel(p, res) : ''}
      ${p ? viewPanel(p, res) : ''}
      ${referencePanel()}

    </div>`;
  }

  // ── event handlers ────────────────────────────────────────────────────────────

  function refresh() { renderMain(); }

  function readBox() {
    const el = document.getElementById('a2-text');
    if (el) state.a2.text = el.value;
  }
  // Pasting is the cue to decode: wait a tick for the browser to put the text in the box.
  function onPaste()    { setTimeout(decode, 0); }
  function decode()     { readBox(); state.a2.limit = ROW_STEP; refresh(); }
  function clear()      { state.a2.text = ''; state.a2.parsed = null; state.a2.parsedKey = ''; state.a2.source = ''; state.a2.sel = null; state.a2.mapView = null;
                          state.a2.rx = null; state.a2.rxNote = ''; state.a2.traceSrc = null; stopWatch(); refresh(); }

  async function loadReceptions() {
    const a = state.a2, win = RX_WINDOWS[a.rxWindow] || RX_WINDOWS['1h'];
    if (typeof dbRpc !== 'function') { a.rxNote = 'The datastore is not loaded on this page.'; refresh(); return; }
    a.rxNote = 'Asking Flood-Net for the last ' + win.label + ' of receptions…';
    refresh();
    try {
      const to = Date.now(), from = to - win.ms;
      const r = await dbRpc('reception_window', { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString(), p_limit: RX_LIMIT });
      const all = Array.isArray(r) ? r : [];
      const rows = all.filter(e => e && e.protocol === 'alert2');
      const counts = new Map(), names = new Map();
      rows.forEach(e => { counts.set(e.point_id, (counts.get(e.point_id) || 0) + 1); if (!names.has(e.point_id)) names.set(e.point_id, e.point_name || e.point_id); });
      const points = [...counts.entries()].sort((x, y) => y[1] - x[1]).map(([id, n]) => ({ id, n, name: names.get(id) }));
      a.rx = { rows, from, to, points, loadedAt: Date.now(), capped: all.length >= RX_LIMIT };
      if (!points.some(x => x.id === a.rxPoint)) a.rxPoint = points.length ? points[0].id : '';
      stopWatch();
      a.text = ''; a.parsed = null; a.parsedKey = ''; a.sel = null; a.mapView = null; a.traceSrc = null; a.limit = ROW_STEP;
      a.source = '';
      a.rxNote = rows.length
        ? rows.length.toLocaleString() + ' ALERT2 reception' + (rows.length === 1 ? '' : 's') + ' from ' + points.length + ' receiver' + (points.length === 1 ? '' : 's')
          + ' in the last ' + win.label + (a.rx.capped ? ' — the newest ' + RX_LIMIT.toLocaleString() + ' receptions of every kind, which is all one request returns; a shorter window covers it whole' : '') + '.'
        : 'No ALERT2 receptions in the last ' + win.label + (all.length ? ' — ' + all.length.toLocaleString() + ' of other kinds.' : '.');
      if (!rows.length) a.rx = null;
    } catch (err) {
      a.rxNote = err.status === 404 ? 'This database does not keep receptions.'
        : err.status === 401 || err.status === 403 || /editor/i.test(err.message) ? 'The reception log is for editors — sign in with an editor account to read it.'
        : 'Could not read the reception log: ' + err.message;
    }
    refresh();
  }
  // A new window re-reads the log when one is already shown.
  function setRxWindow(w) { if (!RX_WINDOWS[w]) return; state.a2.rxWindow = w; if (state.a2.rx) loadReceptions(); }
  function setRxPoint(id) { state.a2.rxPoint = id; state.a2.sel = null; state.a2.mapView = null; state.a2.traceSrc = null; refresh(); }
  function more()       { state.a2.limit += ROW_STEP; refresh(); }
  function setView(v)   { state.a2.view = v; refresh(); }
  // Changing format changes which capture is on screen, so the selection and the
  // map's remembered view belong to the old one and go with it.
  function setMode(m)   { state.a2.mode = m; state.a2.sel = null; state.a2.mapView = null; refresh(); }

  function loadSample(which) {
    const bin = which === 'bin', tbl = which === 'table' && typeof LoggerTable !== 'undefined';
    state.a2.text = tbl ? LoggerTable.SAMPLE : bin ? SAMPLE_BIN : SAMPLE;
    state.a2.mode = 'auto';
    state.a2.sel = null; state.a2.mapView = null;
    state.a2.source = tbl
      ? 'Sample capture — rows from a Campbell CR300 logging a field rig\'s ERT-A2 in the Lockyer Valley, November 2026.'
      : bin
      ? 'Sample capture — real binary frames off a test ERT-A2\'s USB port, the ones this decoder was checked against Ranger with.'
      : 'Sample capture — real ALERT2 ASCII lines from a test ERT-A2\'s RS232 port.';
    state.a2.limit = ROW_STEP;
    refresh();
  }

  function setOpt(key, val) {
    const a = state.a2;
    if (key === 'mmPerTip' || key === 'battDiv') {
      const n = Number(val);
      a[key] = Number.isFinite(n) ? n : a[key];
      // Typing in a number box must not re-render the field out from under the
      // cursor, so only the parts that read the scale are redrawn.
      const view = document.getElementById('a2-view');
      const p = current(); const res = p ? resolve(p) : null;
      if (view && p && res) {
        view.innerHTML = a.view === 'frames' ? framesView(p, res)
                       : a.view === 'stations' ? stationsView(p, res)
                       : a.view === 'origin' ? originView(p, res) : readingsView(p, res);
        attachRecHover(view);
      }
      return;
    }
    a[key] = val;
    refresh();
  }

  // A column of a logger table read as something else (Columns read).
  function setColumn(i, k) {
    const p = current();
    const c = p && p.table ? p.table.columns[i] : null;
    if (!c) return;
    state.a2.tableMap = Object.assign({}, state.a2.tableMap, { [c.heading]: k || '' });
    state.a2.colsOpen = true;
    state.a2.sel = null; state.a2.mapView = null;
    announce(k ? c.heading + ' is read as ' + LoggerTable.field(k).label : c.heading + ' is kept as it is');
    refresh();
  }
  function resetColumns() { state.a2.tableMap = {}; state.a2.sel = null; state.a2.mapView = null; refresh(); }

  // An address traced, or a concentrator opened, on the Where the IDs come
  // from view — from anywhere a reading shows its address.
  function traceId(aid) {
    const n = Number(aid);
    state.a2.traceId = Number.isInteger(n) && n >= 0 && n <= 8191 ? n : null;
    state.a2.view = 'origin';
    refresh();
    setTimeout(() => {
      const el = document.getElementById('a2-trace');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 0);
  }
  function traceSource(src) {
    const a = state.a2;
    a.traceSrc = a.view === 'origin' && a.traceSrc != null && String(a.traceSrc) === String(src) ? null : src;
    a.view = 'origin';
    refresh();
  }
  // The rebuilt legacy word, drawn by the encoder that already draws them.
  function openInPackets(aid, value) {
    switchTab('packets');
    if (typeof Packets !== 'undefined' && Packets.prefillEncoder) Packets.prefillEncoder('abf', aid, value);
  }

  function openFrame(seq) {
    state.a2.view = 'frames';
    state.a2.frameIdx = seq;
    refresh();
    setTimeout(() => {
      const card = document.querySelector('#a2-view details.fmtcard[open]');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 0);
  }

  function pick(aid, stationId) {
    if (state.a2.picks[aid] === stationId) delete state.a2.picks[aid];
    else state.a2.picks[aid] = stationId;
    refresh();
  }
  function clearPicks() { state.a2.picks = {}; refresh(); }

  // ── file ingest ───────────────────────────────────────────────────────────────

  function status(msg) {
    const el = document.getElementById('a2-status');
    if (el) { el.textContent = msg; el.hidden = !msg; }
    state.a2.source = msg;
  }

  function chooseFile() {
    const el = document.getElementById('a2-file');
    if (el) { el.value = ''; el.click(); }
  }

  // PuTTY writes its log in whatever the terminal's character set is, so a UTF-16
  // BOM is possible even though ANSI is usual. Sniff it rather than assuming.
  function decodeBuffer(buf) {
    const u8 = new Uint8Array(buf);
    if (u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf);
    if (u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf);
    return new TextDecoder('utf-8').decode(buf).replace(/^﻿/, '');
  }

  function onFile(input) {
    const f = input && input.files && input.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      state.a2.text = decodeBuffer(reader.result);
      state.a2.limit = ROW_STEP;
      state.a2.source = 'Loaded ' + f.name + ' (' + (f.size / 1024).toFixed(1) + ' kB), read once at '
                      + clockText(Date.now()) + '.';
      refresh();
    };
    reader.onerror = () => status('Could not read ' + f.name + ': ' + (reader.error && reader.error.message));
    reader.readAsArrayBuffer(f);
  }

  // Watching a log as it grows. How the file is re-read — and why a dropped
  // file can be watched where the picker is blocked by policy, and a chosen
  // one never can — is log-follow.js's header. A refusal used to end in a bare
  // `return`, which is exactly what a managed machine looks like: the button
  // there, pressing it doing nothing. Every refusal is said now, with the way
  // round it (LogFollow.refusal).
  async function watchFile() {
    const a = state.a2;
    a.watchErr = '';
    const r = await LogFollow.pick();
    if (!r) return;                                   // dismissed: not a fault
    if (r.error) { a.watchErr = LogFollow.refusal(r.error); refresh(); return; }
    beginWatch(r.src);
  }

  function dragOver(e) {
    if (!LogFollow.isFileDrag(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }
  // A drop anywhere on the tab, or anywhere on the page while it is up (the
  // document guard in init) — a file let fall beside the target must not make
  // the browser navigate away to show it.
  function dropFile(e) {
    if (e.defaultPrevented || !LogFollow.isFileDrag(e)) return;
    e.preventDefault();
    if (state.activeTab !== 'alert2') return;
    const r = LogFollow.fromDrop(e.dataTransfer);    // synchronously: the items die with the event
    if (r.error) { state.a2.watchErr = esc(r.error.message); refresh(); return; }
    beginWatch(r.src);
  }

  // PuTTY writes bytes as they came off the port, which is ASCII; a log saved
  // as UTF-16 carries a byte-order mark, read here as onFile reads it.
  function decoderFor(u8, from) {
    if (from === 0 && u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le');
    if (from === 0 && u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be');
    return new TextDecoder('utf-8');
  }

  function beginWatch(src) {
    const a = state.a2;
    stopWatch();
    a.watchErr = '';
    a.text = '';
    a.limit = ROW_STEP;
    a.sel = null;
    a.mapView = null;
    const w = a.watch = { src, name: src.name, follower: null, dec: null, changed: false };
    const label = () => src.via === 'folder' ? w.name + ' (newest in ' + src.folder + ')' : w.name;
    w.follower = LogFollow.start(src, {
      fromStart: true,
      intervalMs: src.live ? a.watchMs : undefined,
      onData: (u8, m) => {
        if (a.watch !== w) return;
        if (!w.dec) w.dec = decoderFor(u8, m.from);
        a.text += w.dec.decode(u8, { stream: true });
        w.name = m.name || w.name;
        w.changed = true;
      },
      onReset: (why, name) => {
        if (a.watch !== w) return;
        a.text = ''; w.dec = null; w.name = name || w.name; w.changed = true;
      },
      onError: (e, fatal) => {
        if (a.watch !== w) return;
        if (fatal) {
          stopWatch();
          a.watchErr = '<b>Stopped watching ' + esc(label()) + '.</b> ' + esc(LogFollow.trouble(e, src, true));
          announce('Stopped watching ' + w.name);
          if (state.activeTab === 'alert2') refresh();
        } else status(LogFollow.trouble(e, src, false));
      },
      onTick: f => {
        if (a.watch !== w) return;
        const changed = w.changed;
        w.changed = false;
        if (changed && state.activeTab === 'alert2') refresh();
        status(src.live
          ? 'Watching ' + label() + ' — re-read every ' + (a.watchMs / 1000) + ' s, last at ' + clockText(Date.now())
            + ' (' + (f.bytes / 1024).toFixed(1) + ' kB read' + (f.trimmed ? ', its last ' + (LogFollow.FIRST_MAX / 1048576) + ' MB only' : '') + ').'
          : 'Read ' + w.name + ' once — this browser cannot keep reading a dropped file; drop it again for what has been added.');
      },
    });
    // The live-surface policy (design-system §4): a stream announces when it
    // starts and stops, never per re-read — the status line under the box
    // updates every tick and is read on demand.
    announce('Watching ' + src.name + ' — decoding as the log grows');
    refresh();
  }

  function stopWatch() {
    const w = state.a2.watch;
    if (!w) return;
    if (w.follower) w.follower.stop();
    state.a2.watch = null;
  }

  // The button's own handler. stopWatch alone left the button still reading
  // "Stop watching …" until something else happened to re-render.
  function stopWatching() {
    const w = state.a2.watch;
    stopWatch();
    state.a2.watchErr = '';
    if (w) announce('Stopped watching ' + w.name);
    refresh();
  }

  // ── export ────────────────────────────────────────────────────────────────────

  const FORMAT_NAME = { bin: 'usb-binary', rx: 'reception-log', table: 'logger-table' };

  // What a logger table said of a reading besides its bytes, as export columns:
  // its own names, then every column it worked out for itself, by heading.
  function loggerCols(r) {
    if (!r.tbl) return {};
    const out = { logger_station: r.tbl.stationName || '', logger_sensor: r.tbl.sensorName || '',
                  logger_station_number: r.tbl.stationNumber == null ? '' : r.tbl.stationNumber,
                  logger_copy: r.tbl.copy == null ? '' : r.tbl.copy, logger_time: r.tbl.timeText || '' };
    Object.entries(r.tbl.extras || {}).forEach(([k, v]) => { out['logger_' + k] = v; });
    return out;
  }

  function exportRows() {
    const p = current();
    if (!p) return [];
    const res = resolve(p);
    const out = [];
    // The stamp put on the half-day the receiver's clock says it arrived in
    // (placeStamp) — or, where it lands more than ten minutes from that clock
    // on both UTC's half-days and local time's, on the receiver's own half-day,
    // so a clock that is out still dates the readings, and stamp_base says so.
    const when = (f, offset) => {
      if (!f.time) return '';
      const ms = f.time.ms != null ? f.time.ms : f.time.local;
      return isoText(ms - (offset || 0) * 1000);
    };
    const common = f => ({
      format: FORMAT_NAME[f.kind] || 'rs232-ascii',
      line: f.lineNo,
      ert_a2_clock: isoText(f.hdr.clockMs),
      stamp_base: f.time ? (f.time.base || 'none') : '',
      decoder: f.hdr.decoder == null ? '' : f.hdr.decoder,
      source: f.hdr.source == null ? '' : f.hdr.source,
      port: f.hdr.port == null ? '' : f.hdr.port,
      hop_limit: f.hdr.hopLimit == null ? '' : f.hdr.hopLimit,
      path: f.hdr.path ? f.hdr.path.join(' ') : '',
      test: f.payload && f.payload.ctl.test ? 'yes' : '',
      rssi_dbm: f.hdr.rssi == null ? '' : f.hdr.rssi,
    });
    const place = (info, st) => ({
      station: st ? st.name : (info && info.fileName && !info.fileName.none ? info.fileName.text : ''),
      station_number: st ? (st.station_number || '') : '',
      lat: st && st.lat != null ? st.lat : '',
      lon: st && st.lon != null ? st.lon : '',
      match: info ? info.conf : 'unknown',
      sensor: info && info.chosen ? info.chosen.types.join(' / ') : '',
    });
    p.frames.forEach(f => {
      if (f.error) return;
      f.records.forEach(r => {
        const info = res.byAlertId.get(r.alertId);
        const st = info && info.chosen ? info.chosen.station : null;
        const eng = engValue(info ? info.kind : null, r.value, st);
        const t = recStamp(f, r);
        out.push(Object.assign({ frame_time: t == null ? '' : readingWhen(f, r.offset).text, stamp_s: t == null ? '' : t,
                                 alert2_datetime: when(f, r.offset) }, common(f), {
          alert_id: r.alertId, a2_sensor: '',
        }, place(info, st), {
          value: r.value,
          engineering: eng ? eng.text : '',
          time_offset_s: r.offset,
          ok: r.ok ? 'yes' : 'no',
          bytes: r.bytes.map(hx).join(' '),
          ones_of_24: r.ones,
          looks_misheard: r.ones >= BIT_HEAVY ? 'yes' : '',
          km_away: info && info.chosen && info.chosen.distKm != null ? Math.round(info.chosen.distKm) : '',
        }, r.tbl ? { line: r.lineNo } : {}, loggerCols(r)));
      });
      f.sensors.forEach(x => {
        const info = res.byA2 ? res.byA2.get(a2Key(x.source, x.sensor)) : null;
        const st = info && info.chosen ? info.chosen.station : null;
        const eng = a2Eng(x, info ? info.kind : null, st);
        const pl = place(info, st);
        if (!pl.sensor && x.name) pl.sensor = x.name;
        out.push(Object.assign({ frame_time: f.payload.stamp == null ? '' : readingWhen(f, 0).text,
                                 stamp_s: f.payload.stamp == null ? '' : f.payload.stamp,
                                 alert2_datetime: when(f, 0) }, common(f), {
          alert_id: '', a2_sensor: x.sensor,
        }, pl, {
          value: x.text != null ? x.text : x.value == null ? '' : x.value,
          engineering: eng ? eng.text : '',
          time_offset_s: '',
          ok: x.ok ? 'yes' : 'no',
          bytes: x.bytes.map(hx).join(' '),
          ones_of_24: '',
          looks_misheard: '',
          km_away: info && info.chosen && info.chosen.distKm != null ? Math.round(info.chosen.distKm) : '',
        }));
      });
    });
    return out;
  }

  function exportCsv() {
    const rows = exportRows();
    if (!rows.length) return;
    // Every column any row has, in the order they first appear: a logger
    // table's own columns are on some readings and not others.
    const seen = new Set();
    rows.forEach(r => Object.keys(r).forEach(k => seen.add(k)));
    const cols = [...seen];
    const csv = [cols.join(',')].concat(rows.map(r => cols.map(c => csvEscape(r[c])).join(','))).join('\n');
    dlText('alert2-readings.csv', csv);
  }

  function exportJson() {
    const p = current();
    if (!p) return;
    const rssis = p.frames.filter(f => !f.error && f.hdr.rssi != null).map(f => f.hdr.rssi);
    dlText('alert2-readings.json', JSON.stringify({
      generated: new Date().toISOString(),
      capture: { format: FORMAT_NAME[p.stats.mode] || 'rs232-ascii',
                 receiver: (() => { const r = resolve(p).ref; return r && r.kind === 'receiver' ? { lat: r.lat, lon: r.lon, label: r.label || null, description: r.desc || null, station_number: r.stationNumber || null, from: r.how === 'set' ? 'set by hand' : 'reception log' } : null; })(),
                 testing_period: (() => { const t = testPeriod(p); return t.start ? { start: isoText(t.start), stop: isoText(t.stop), seconds: Math.round(t.secs), duration: durWords(t.secs) } : null; })(),
                 logger: p.table ? { meta: p.table.meta, columns: p.table.columns.map(c => ({ heading: c.heading, read_as: c.field || null, how: c.how || null })) } : undefined,
                 frames: p.stats.frames, records: p.stats.records, self_report_values: p.stats.sensors || 0,
                 errors: p.stats.errors,
                 clock_skew_seconds: p.stats.skew, stamp_bases: p.stats.bases,
                 rssi_dbm: rssis.length
                   ? { n: rssis.length, median: median(rssis), best: maxOf(rssis), worst: minOf(rssis) }
                   : null },
      readings: exportRows(),
    }, null, 2));
  }

  // ── PDF ───────────────────────────────────────────────────────────────────────
  //
  // What the tab shows, as one file to send on: the capture summary, the map,
  // then three tables — the stations heard (one row a station, however many
  // sensors it sent), the sensors heard (one row an ALERT address, the tab's
  // By station view) and every reading the filters leave, not just the rows
  // drawn so far — and, for a logger table, how its columns were read. Drawn
  // with PdfDoc (pdf-doc.js), so it is real text and comes down like any other
  // export. Each section opens on a coloured band the width of the page, so
  // scrolling fast through a long report still shows where one table ends.
  //
  // The map is the satellite photograph the Satellite base uses
  // (map-controls.js), with Esri's place names over it, fetched tile by tile, drawn onto a canvas and put in
  // as one picture, the pins drawn over it on the same Web Mercator grid. Esri
  // serves those tiles to any page (access-control-allow-origin: *) and the
  // report credits them as the map does. Where a tile cannot be had — offline,
  // or refused — the pins are drawn on a grid of latitude and longitude instead,
  // and the report says so.
  const PDF_TILES = [
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  ];
  const PDF_TILE_CREDIT = 'Imagery © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community · Labels © Esri, HERE, Garmin, © OpenStreetMap contributors';
  const PDF_PX = 1.6;   // picture pixels per point: sharp enough to print, place names still readable

  // Web Mercator, the projection the tiles are drawn in: world pixels at zoom z.
  function mercPx(lat, lon, z) {
    const n = 256 * Math.pow(2, z), s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
    return { x: (lon + 180) / 360 * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
  }
  function mercLat(y, z) {
    const n = 256 * Math.pow(2, z);
    return Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
  }

  // The zoom and the window onto the world that fit every pin into a box
  // w by h points, with a margin.
  function pdfMapView(pts, w, h) {
    const lats = pts.map(e => e.st.lat), lons = pts.map(e => e.st.lon);
    const N = maxOf(lats), S = minOf(lats), W = minOf(lons), E = maxOf(lons);
    const wpx = w * PDF_PX, hpx = h * PDF_PX;
    let z = 13, a, b;
    for (; z > 3; z--) {
      a = mercPx(N, W, z); b = mercPx(S, E, z);
      if ((b.x - a.x) * 1.15 + 60 <= wpx && (b.y - a.y) * 1.15 + 60 <= hpx) break;
    }
    a = mercPx(N, W, z); b = mercPx(S, E, z);
    return { z, x0: (a.x + b.x) / 2 - wpx / 2, y0: (a.y + b.y) / 2 - hpx / 2, wpx: Math.round(wpx), hpx: Math.round(hpx) };
  }

  // The map's picture: the tiles under the view, fetched, drawn onto a canvas
  // and handed back as JPEG bytes — or null where that cannot be done, and the
  // report draws its grid instead.
  async function pdfTiles(v) {
    if (typeof document === 'undefined' || typeof fetch !== 'function' || typeof createImageBitmap !== 'function') return null;
    const n = Math.pow(2, v.z);
    const tx0 = Math.floor(v.x0 / 256), tx1 = Math.floor((v.x0 + v.wpx - 1) / 256);
    const ty0 = Math.max(0, Math.floor(v.y0 / 256)), ty1 = Math.min(n - 1, Math.floor((v.y0 + v.hpx - 1) / 256));
    const count = (tx1 - tx0 + 1) * (ty1 - ty0 + 1);
    if (count > 120) return null;
    const one = (tpl, tx, ty) => fetch(tpl.replace('{z}', v.z).replace('{y}', ty).replace('{x}', ((tx % n) + n) % n), { mode: 'cors', credentials: 'omit' })
      .then(r => r.ok ? r.blob() : Promise.reject(new Error(r.status)))
      .then(bl => createImageBitmap(bl)).then(bmp => ({ tx, ty, bmp })).catch(() => null);
    const layers = PDF_TILES.map(tpl => {
      const jobs = [];
      for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push(one(tpl, tx, ty));
      return Promise.all(jobs);
    });
    const got = await Promise.race([Promise.all(layers), new Promise(r => setTimeout(() => r(null), 15000))]);
    if (!got || !got[0].some(Boolean)) return null;
    const cv = document.createElement('canvas');
    cv.width = v.wpx; cv.height = v.hpx;
    const g = cv.getContext('2d');
    g.fillStyle = '#26323a'; g.fillRect(0, 0, v.wpx, v.hpx);
    got.forEach(layer => layer.forEach(t => { if (t) g.drawImage(t.bmp, Math.round(t.tx * 256 - v.x0), Math.round(t.ty * 256 - v.y0)); }));
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.86));
    if (!blob) return null;
    return { bytes: new Uint8Array(await blob.arrayBuffer()), short: got[0].filter(Boolean).length < count };
  }

  // One row a station, from every reading it sent: which of its sensors were
  // heard, how often, how well, and when. Addresses that match no station are
  // handed back on their own, since they have no station to sit under.
  function stationSummary(p, res) {
    const by = new Map(), loose = new Map();
    const SHORT = { rain: 'Rain', level: 'Level', battery: 'Battery' };
    const add = (f, r, info, id, offset, value) => {
      const st = info && info.chosen ? info.chosen.station : null;
      if (!st) {
        const u = loose.get(id) || { id, n: 0, name: info && info.fileName && !info.fileName.none ? info.fileName.text : '' };
        u.n++; loose.set(id, u);
        return;
      }
      let e = by.get(st.id);
      if (!e) by.set(st.id, e = { st, ids: new Set(), sensors: new Map(), n: 0, copies: 0, heavy: 0, rssi: [],
                                  first: null, last: null, confs: new Set(), sources: new Set(), km: null, batt: null, copyRssi: [] });
      e.ids.add(id);
      const kind = info.kind;
      const label = SHORT[kind] || (info.chosen.types && info.chosen.types[0]) || (r && r.name) || 'Sensor';
      e.sensors.set(label, (e.sensors.get(label) || 0) + 1);
      e.n++;
      const copy = (r && r.tbl && r.tbl.copy) || (f.tbl && f.tbl.copy);
      if (copy) e.copies++;
      if (r && r.ones != null && r.ones >= BIT_HEAVY) e.heavy++;
      // First-heard readings only: a copy came again, usually by a repeater,
      // so its level is the repeater's and says nothing of this station.
      if (f.hdr.rssi != null) (copy ? e.copyRssi : e.rssi).push(f.hdr.rssi);
      if (f.hdr.source != null) e.sources.add(f.hdr.source);
      if (info.conf !== 'sole') e.confs.add(info.conf);
      if (info.chosen.distKm != null) e.km = info.chosen.distKm;
      const w = readingWhen(f, offset);
      if (w.sort != null && (!e.first || w.sort < e.first.sort)) e.first = w;
      if (w.sort != null && (!e.last || w.sort >= e.last.sort)) e.last = w;
      if (kind === 'battery' && value != null && (!e.batt || w.sort == null || w.sort >= e.batt.sort))
        e.batt = { sort: w.sort, value, eng: engValue('battery', value, st) };
    };
    p.frames.forEach(f => {
      if (f.error) return;
      f.records.forEach(r => { if (r.ok) add(f, r, res.byAlertId.get(r.alertId), r.alertId, r.offset, r.value); });
      f.sensors.forEach(x => {
        if (!x.ok) return;
        const info = res.byA2 ? res.byA2.get(a2Key(x.source, x.sensor)) : null;
        add(f, x, info, 'a2:' + a2Key(x.source, x.sensor), 0, Number.isFinite(x.value) ? x.value : null);
      });
    });
    const stations = [...by.values()].map(e => Object.assign(e, {
      rssiMed: median(e.rssi), rssiBest: e.rssi.length ? maxOf(e.rssi) : null, rssiWorst: e.rssi.length ? minOf(e.rssi) : null,
      fmMeasured: e.rssi.length ? median(e.rssi) - A2_SENS_DBM : null,
    })).sort((a, b) => b.n - a.n || String(a.st.name).localeCompare(String(b.st.name)));
    return { stations, loose: [...loose.values()].sort((a, b) => b.n - a.n) };
  }

  async function exportPdf() {
    const p = current();
    if (!p || typeof PdfDoc === 'undefined') return;
    const res = resolve(p);
    const s = p.stats;
    if (typeof Toast !== 'undefined' && Toast.note) Toast.note('Making the PDF — fetching the map…');
    const doc = PdfDoc.create({ landscape: true, title: 'Flood-Net ERT-A2 capture report' });
    const M = 36, PW = doc.width, PH = doc.height, IW = PW - 2 * M, FOOT = PH - M - 16;
    const INK = [20, 24, 28], MUTED = [92, 102, 112], RULE = [200, 205, 210], SHADE = [240, 243, 246];
    // The section band: strong enough to catch the eye on a fast scroll.
    const BAND = [16, 62, 92], BAND_SUB = [196, 218, 234], BAND_SOFT = [62, 104, 132], HEAD = [219, 230, 239];
    const plain = h => String(h == null ? '' : h).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    let y = 0;
    const newPage = () => { doc.page(); y = M; };
    const need = h => { if (y + h > FOOT) newPage(); };
    const para = (t, o) => {
      const st = Object.assign({ size: 8.5, color: MUTED }, o || {});
      PdfDoc.wrap(plain(t), st.w || IW, st.size, st.bold).forEach(l => { need(st.size + 3); doc.text(st.x || M, y + st.size, l, st); y += st.size + 3; });
    };
    // A section's heading: a band across the page, its title on the left and
    // what it holds on the right.
    const heading = (t, sub) => {
      need(70);
      if (y > M) y += 10;
      doc.rect(M, y, IW, 26, { fill: BAND });
      doc.text(M + 10, y + 17.5, t, { size: 13.5, bold: true, color: [255, 255, 255] });
      if (sub) doc.text(M + IW - 10, y + 17, PdfDoc.fit(sub, IW - PdfDoc.width(t, 13.5, true) - 40, 9), { size: 9, color: BAND_SUB, align: 'right' });
      y += 34;
    };

    // A table: columns of { h, w (share of the width), get(row) → text, color?(row), dot? }.
    // Nothing is cut short: a cell too long for its column wraps on to more
    // lines and its row grows to fit, headings too. A row { sub: text } is a
    // subheading across the whole table, for a group of the rows under it.
    // On a new page the table carries on under a slimmer band saying which it is.
    function table(cols, rows, o) {
      const size = (o && o.size) || 7.5, lh = size + 2.5, pad = 2.5;
      const total = cols.reduce((a, c) => a + c.w, 0);
      const xs = [], ws = []; let x = M;
      cols.forEach(c => { xs.push(x); ws.push(IW * c.w / total); x += IW * c.w / total; });
      const heads = cols.map((c, i) => PdfDoc.wrap(c.h, ws[i] - 6, size, true));
      const headH = maxOf(heads.map(l => l.length)) * lh + 2 * pad + 1;
      const head = () => {
        doc.rect(M, y, IW, headH, { fill: HEAD });
        heads.forEach((ls, i) => ls.forEach((l, k) => doc.text(xs[i] + 3, y + pad + size + k * lh, l, { size, bold: true, color: BAND })));
        y += headH;
      };
      const carryOn = () => {
        newPage();
        if (o && o.title) {
          doc.rect(M, y, IW, 17, { fill: BAND_SOFT });
          doc.text(M + 10, y + 12, o.title + ' — continued', { size: 9.5, bold: true, color: [255, 255, 255] });
          y += 21;
        }
        head();
      };
      need(headH + 3 * (lh + 2 * pad)); head();
      let n = 0;
      rows.forEach(r => {
        if (r && r.sub != null) {
          const ls = PdfDoc.wrap(plain(r.sub), IW - 14, size + 0.5, true);
          const h = ls.length * (lh + 0.5) + 2 * pad + 3;
          if (y + h + lh + 2 * pad > FOOT) carryOn();
          doc.rect(M, y, IW, h, { fill: [205, 221, 233] });
          doc.rect(M, y, 3, h, { fill: BAND });
          ls.forEach((l, k) => doc.text(M + 9, y + pad + 1.5 + size + k * (lh + 0.5), l, { size: size + 0.5, bold: true, color: BAND }));
          y += h; n = 0;
          return;
        }
        const cells = cols.map((c, i) => {
          const v = plain(c.get(r)), col = c.color ? c.color(r) : null, dot = !!(col && c.dot);
          return { col, dot, lines: PdfDoc.wrap(v, ws[i] - 6 - (dot ? 8 : 0), size, c.bold) };
        });
        const h = maxOf(cells.map(cl => cl.lines.length)) * lh + 2 * pad;
        if (y + h > FOOT) carryOn();
        if (n++ % 2) doc.rect(M, y, IW, h, { fill: [247, 249, 251] });
        cells.forEach((cl, i) => {
          const c = cols[i];
          if (cl.dot) doc.circle(xs[i] + 6, y + pad + lh / 2 - 0.3, 2.6, { fill: cl.col });
          cl.lines.forEach((l, k) => doc.text(xs[i] + 3 + (cl.dot ? 8 : 0), y + pad + size + k * lh, l,
                                               { size, bold: c.bold, color: cl.col && !cl.dot ? cl.col : INK }));
        });
        y += h;
      });
      doc.line(M, y, M + IW, y, { color: RULE });
      y += 6;
    }

    const rssis = p.frames.filter(f => !f.error && f.hdr.rssi != null).map(f => f.hdr.rssi);
    const heavy = p.records.filter(r => r.ok && r.ones >= BIT_HEAVY).length;
    const summary = stationSummary(p, res);
    const roll = stationRollup(p, res);
    const filt = [state.a2.onlyErrors && 'only problems', state.a2.hideUnknown && 'unmatched addresses hidden', state.a2.hideHeavy && 'readings that look misheard hidden'].filter(Boolean);

    // ── page 1: the summary and the map
    newPage();
    doc.rect(M, y, IW, 32, { fill: BAND });
    doc.text(M + 12, y + 21.5, 'Flood-Net — ERT-A2 capture report', { size: 17, bold: true, color: [255, 255, 255] });
    doc.text(M + IW - 12, y + 20.5, 'Made ' + clockText(Date.now()), { size: 9, color: BAND_SUB, align: 'right' });
    y += 40;
    const fmtName = { ascii: 'ALERT2 ASCII lines from the ERT-A2\'s RS232 port', bin: 'binary frames from the ERT-A2\'s USB port',
                      rx: 'Flood-Net\'s reception log', table: 'a data logger\'s table of ERT-A2 output' }[s.mode] || s.mode;
    doc.text(M, y + 9, PdfDoc.fit('Read as ' + fmtName + (state.a2.source ? ' · ' + state.a2.source : ''), IW, 9), { size: 9, color: MUTED });
    y += 18;

    // Where the receiver was, and when the testing ran: two boxes across the page.
    {
      const bh = 54, gap = 12, bw1 = IW * 0.5 - gap / 2, bw2 = IW - bw1 - gap, x2 = M + bw1 + gap;
      const box = (x, w, title) => {
        doc.rect(x, y, w, bh, { fill: SHADE });
        doc.rect(x, y, 4, bh, { fill: BAND });
        doc.text(x + 12, y + 12, title, { size: 7.5, bold: true, color: BAND });
      };
      const r = res.ref;
      box(M, bw1, 'RECEIVER LOCATION');
      if (r && r.kind === 'receiver') {
        const main = r.desc || r.label || 'The receiver';
        doc.text(M + 12, y + 29, PdfDoc.fit(main, bw1 - 24, 12.5, true), { size: 12.5, bold: true, color: INK });
        const bits = [];
        if (r.desc && r.label && r.label !== r.desc) bits.push(r.label);
        if (r.stationNumber) bits.push('station ' + r.stationNumber);
        bits.push(r.lat.toFixed(4) + ', ' + r.lon.toFixed(4));
        bits.push(r.how === 'set' ? 'set on the tab' : 'from the reception log');
        doc.text(M + 12, y + 44, PdfDoc.fit(bits.join(' · '), bw1 - 24, 8.5), { size: 8.5, color: MUTED });
      } else {
        doc.text(M + 12, y + 29, 'Not set', { size: 12.5, bold: true, color: INK });
        doc.text(M + 12, y + 44, PdfDoc.fit(r ? 'Distances are measured from the middle of the stations heard (' + r.lat.toFixed(3) + ', ' + r.lon.toFixed(3) + ').'
                                              : 'No station could be placed, so no distances are given.', bw1 - 24, 8.5), { size: 8.5, color: MUTED });
      }
      const per = testPeriod(p);
      box(x2, bw2, 'TESTING PERIOD' + (per.start ? (per.byClock ? ' — by the ' + (s.mode === 'table' ? 'logger\'s' : s.mode === 'rx' ? 'receiver\'s' : 'ERT-A2\'s') + ' clock' : ' — by the frames\' own time stamps') : ''));
      const cw = (bw2 - 24) / 3;
      [['Start', per.start ? clockText(per.start) : '—', 'first message'], ['Stop', per.stop ? clockText(per.stop) : '—', 'last message'],
       ['Duration', durWords(per.secs), '']].forEach(([k, v, sub], i) => {
        const cx = x2 + 12 + i * cw;
        doc.text(cx, y + 24, k, { size: 7.5, color: MUTED });
        doc.text(cx, y + 38, PdfDoc.fit(v, cw - 8, 11, true), { size: 11, bold: true, color: INK });
        if (sub) doc.text(cx, y + 49, sub, { size: 7, color: MUTED });
      });
      y += bh + 10;
    }

    const stats = [
      [summary.stations.length, 'stations heard'], [roll.length, 'sensors heard'],
      [s.records + (s.sensors || 0), 'readings'], [s.frames - s.errors, 'frames decoded'],
      rssis.length ? [median(rssis) + ' dBm', 'median RSSI'] : null,
      rssis.length ? [maxOf(rssis) + ' / ' + minOf(rssis), 'best / worst dBm'] : null,
      [res.unknown, 'unmatched addresses'], [res.ambiguous, 'need a choice'],
      heavy ? [heavy, 'look misheard'] : null, s.copies ? [s.copies, 'repeat copies'] : null,
      [s.errors + s.badRecords, 'errors'],
    ].filter(Boolean);
    const left = IW * 0.42;
    const sw = 84, sh = 34;
    const perRow = Math.max(1, Math.floor((left + 6) / (sw + 6)));
    const statTop = y;
    stats.forEach((st, i) => {
      const cx = M + (i % perRow) * (sw + 6), cy = statTop + Math.floor(i / perRow) * (sh + 6);
      doc.rect(cx, cy, sw, sh, { fill: i < 2 ? HEAD : SHADE });
      doc.text(cx + 6, cy + 15, PdfDoc.fit(String(st[0]), sw - 12, 12, true), { size: 12, bold: true, color: i < 2 ? BAND : INK });
      doc.text(cx + 6, cy + 27, PdfDoc.fit(st[1], sw - 12, 7), { size: 7, color: MUTED });
    });
    y = statTop + Math.ceil(stats.length / perRow) * (sh + 6) + 4;

    const notes = [];
    if (s.ingest) s.ingest.forEach(x => notes.push(x));
    if (s.sources && s.sources.length) notes.push('Source address' + (s.sources.length === 1 ? ' ' : 'es ') + s.sources.join(', ') + '.');
    if (s.skew != null) notes.push('The ' + (s.mode === 'table' ? 'logger\'s' : 'ERT-A2\'s') + ' clock reads ' + durText(s.skew) + ' '
      + (s.skew >= 0 ? 'ahead of' : 'behind') + ' the frames\' own stamps (median of ' + s.skewN + ').');
    if (p.table && p.table.meta && p.table.meta.kind === 'toa5') {
      const m = p.table.meta;
      notes.push('Logger: Campbell ' + m.model + ', serial ' + m.serial + ', OS ' + m.os + ', program ' + m.program + ', table ' + m.table + '.');
    }
    if (filt.length) notes.push('Filters on: ' + filt.join(', ') + '.');
    notes.push('Distances (Km) are measured from ' + refName(res)
      + (res.ref ? ' (' + res.ref.lat.toFixed(3) + ', ' + res.ref.lon.toFixed(3) + ')' : '')
      + (res.ref && res.ref.how === 'set' ? ', as set on the tab.' : res.ref && res.ref.kind === 'capture' ? ' — no receiver location was set.' : '.'));
    // The fade-margin note, boxed at the foot of the column; the other notes
    // above it stop short of it rather than run on to the next page.
    const ant = receiverAnt(), rxSet = res.ref && res.ref.kind === 'receiver';
    const fmText = 'Fade margin ≈ RSSI − receive sensitivity: the dB a signal could fade before the ERT-A2 stops decoding it. '
      + 'ELPRO\'s datasheet gives the ERT-A2 ' + A2_SENS_DBM + ' dBm for ALERT2 (2-FSK); its RX light turns red at ' + A2_LOW_RSSI_DBM + ' dBm. '
      + 'Stations heard puts the measured margin (median first-heard RSSI less ' + A2_SENS_DBM + ' dBm) beside the margin Flood-Net predicts for each path'
      + (rxSet ? ' to the receiver (' + ant.dbd + ' dBd antenna, ' + ant.agl + ' m up, ' + ant.loss + ' dB cable)' : ' — set a receiver location on the tab for it')
      + ', both against ' + A2_SENS_DBM + ' dBm. Flood-Net plans to −110 dBm, so its planning margins read 7 dB lower.';
    const fmLines = rssis.length ? PdfDoc.wrap(fmText, left - 20, 7.5) : [];
    const fmH = fmLines.length ? 20 + fmLines.length * 10 : 0;
    const noteStop = FOOT - (fmH ? fmH + 10 : 0);
    let cut = false;
    notes.forEach(n => PdfDoc.wrap(plain('• ' + n), left, 8).forEach(l => {
      if (cut || y + 11 > noteStop) { cut = true; return; }
      doc.text(M, y + 8, l, { size: 8, color: MUTED }); y += 11;
    }));
    if (fmH) {
      const by0 = Math.max(y + 6, FOOT - fmH);
      doc.rect(M, by0, left, fmH, { fill: SHADE });
      doc.rect(M, by0, 4, fmH, { fill: BAND });
      doc.text(M + 12, by0 + 12, 'FADE MARGIN', { size: 7.5, bold: true, color: BAND });
      fmLines.forEach((l, i) => doc.text(M + 12, by0 + 24 + i * 10, l, { size: 7.5, color: INK }));
    }

    // The map, on the right of page 1.
    const pts = mapPoints(p, res);
    const mx = M + left + 18, my = statTop, mw = IW - left - 18, mh = FOOT - 6 - statTop;
    doc.rect(mx, my, mw, 18, { fill: BAND });
    doc.text(mx + 8, my + 12.5, 'Where these packets came from — ' + pts.length + ' station' + (pts.length === 1 ? '' : 's'), { size: 9.5, bold: true, color: [255, 255, 255] });
    const ax = mx, ay = my + 18, aw = mw, ah = mh - 18 - 26;
    let tilesNote = '';
    if (pts.length) {
      const rxRef = res.ref && res.ref.kind === 'receiver' ? res.ref : null;
      const v = pdfMapView(rxRef ? pts.concat([{ st: { lat: rxRef.lat, lon: rxRef.lon } }]) : pts, aw, ah);
      const pic = await pdfTiles(v).catch(() => null);
      const X = lon => ax + (mercPx(0, lon, v.z).x - v.x0) / PDF_PX;
      const Yp = lat => ay + (mercPx(lat, 0, v.z).y - v.y0) / PDF_PX;
      if (pic) doc.image(ax, ay, aw, ah, pic.bytes, v.wpx, v.hpx);
      else doc.rect(ax, ay, aw, ah, { fill: [250, 250, 248] });
      tilesNote = pic ? (pic.short ? 'Some map tiles could not be fetched and are left blank. ' : '') + PDF_TILE_CREDIT
                      : 'The map tiles could not be fetched (offline, or refused), so the stations are drawn on a grid of latitude and longitude.';
      doc.clip(ax, ay, aw, ah);
      // Latitude and longitude at a round step: lines without tiles, ticks with.
      const n = 256 * Math.pow(2, v.z);
      const latT = mercLat(v.y0, v.z), latB = mercLat(v.y0 + v.hpx, v.z);
      const lonL = v.x0 / n * 360 - 180, lonR = (v.x0 + v.wpx) / n * 360 - 180;
      const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10].find(st => (latT - latB) / st <= 6) || 10;
      const dp = step < 0.1 ? 2 : 1;
      for (let lat = Math.ceil(latB / step) * step; lat <= latT; lat += step) {
        const yy = Yp(lat);
        if (pic) doc.line(ax, yy, ax + 6, yy, { color: [90, 90, 90], w: 0.6 });
        else doc.line(ax, yy, ax + aw, yy, { color: [222, 225, 229], w: 0.4 });
        if (yy < ay + 24 || yy > ay + ah - 24) continue;
        const t = Math.abs(lat).toFixed(dp) + '°' + (lat < 0 ? 'S' : 'N');
        doc.rect(ax + 7, yy - 3.5, PdfDoc.width(t, 6) + 3, 8, { fill: [255, 255, 255] });
        doc.text(ax + 8.5, yy + 2.5, t, { size: 6, color: [70, 76, 84] });
      }
      for (let lon = Math.ceil(lonL / step) * step; lon <= lonR; lon += step) {
        const xx = X(lon);
        if (pic) doc.line(xx, ay + ah - 6, xx, ay + ah, { color: [90, 90, 90], w: 0.6 });
        else doc.line(xx, ay, xx, ay + ah, { color: [222, 225, 229], w: 0.4 });
        if (xx < ax + 24 || xx > ax + aw - 110) continue;
        const t = lon.toFixed(dp) + '°E', tw = PdfDoc.width(t, 6);
        doc.rect(xx - tw / 2 - 1.5, ay + ah - 14.5, tw + 3, 8, { fill: [255, 255, 255] });
        doc.text(xx, ay + ah - 8.5, t, { size: 6, color: [70, 76, 84], align: 'center' });
      }
      // Names first and pins over them, so where names crowd a pin still
      // shows. Each name goes beside its pin on whichever side (right, left,
      // above, below) collides with no name already placed and no other pin;
      // the busiest stations choose first, and a name with no free side takes
      // the right and lets the pins sit on it. On the photograph, white on a
      // dark ground; on the plain grid, dark on white.
      const maxN = maxOf(pts.map(e => e.n));
      const sorted = [...pts].sort((a, b) => b.n - a.n);
      const pinR = e => 3.5 + 5 * Math.sqrt(e.n / maxN);
      const pins = sorted.map(e => ({ x: X(e.st.lon), y: Yp(e.st.lat), r: pinR(e) }));
      const placed = [];
      const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      const hitsPin = (bx, self) => pins.some((q, j) => j !== self && q.x + q.r > bx.x && q.x - q.r < bx.x + bx.w && q.y + q.r > bx.y && q.y - q.r < bx.y + bx.h);
      const LS = 6.5, LH = 9;
      const labelFill = pic ? [24, 30, 36] : [255, 255, 255], labelInk = pic ? [255, 255, 255] : INK;
      const labels = sorted.slice(0, 60).map((e, i) => ({ t: PdfDoc.fit(e.st.name, 120, LS, true), i }));
      if (rxRef) labels.unshift({ t: 'Receiver' + (rxRef.label ? ' — ' + PdfDoc.fit(rxRef.desc || rxRef.label, 140, LS, true) : ''), rx: true });
      labels.forEach(l => {
        const pin = l.rx ? { x: X(rxRef.lon), y: Yp(rxRef.lat), r: 9 } : pins[l.i];
        const w = PdfDoc.width(l.t, LS, true) + 4, g = pin.r + 2;
        const sides = l.rx
          ? [{ x: pin.x - w / 2, y: pin.y + g }, { x: pin.x - w / 2, y: pin.y - g - LH }, { x: pin.x + g, y: pin.y - LH / 2 }, { x: pin.x - g - w, y: pin.y - LH / 2 }]
          : [{ x: pin.x + g, y: pin.y - LH / 2 }, { x: pin.x - g - w, y: pin.y - LH / 2 }, { x: pin.x - w / 2, y: pin.y - g - LH }, { x: pin.x - w / 2, y: pin.y + g }];
        const inside = bx => bx.x >= ax + 2 && bx.x + bx.w <= ax + aw - 2 && bx.y >= ay + 2 && bx.y + bx.h <= ay + ah - 2;
        const boxes = sides.map(sd => ({ x: sd.x, y: sd.y, w, h: LH }));
        const box = boxes.find(bx => inside(bx) && !placed.some(q => hits(q, bx)) && !hitsPin(bx, l.rx ? -1 : l.i))
                 || boxes.find(bx => inside(bx) && !placed.some(q => hits(q, bx))) || boxes[0];
        placed.push(box);
        doc.rect(box.x, box.y, box.w, box.h, { fill: l.rx ? [255, 255, 255] : labelFill });
        doc.text(box.x + 2, box.y + 6.6, l.t, { size: LS, bold: true, color: l.rx ? INK : labelInk });
      });
      [...sorted].reverse().forEach(e => {
        const b = rssiBand(e.rssiMed);
        doc.circle(X(e.st.lon), Yp(e.st.lat), pinR(e), { fill: b ? b.color : '#2f6fb8', stroke: [255, 255, 255], w: 1.2 });
      });
      // The receiver, where it is known: a ring over everything, so a station
      // at the same place still shows through it.
      if (rxRef) {
        const rx = X(rxRef.lon), ry = Yp(rxRef.lat);
        doc.circle(rx, ry, 9, { stroke: [255, 255, 255], w: 3.2 });
        doc.circle(rx, ry, 9, { stroke: INK, w: 1.4 });
        [[-13, 0, -9.5, 0], [9.5, 0, 13, 0], [0, -13, 0, -9.5], [0, 9.5, 0, 13]].forEach(([x1, y1, x2, y2]) => doc.line(rx + x1, ry + y1, rx + x2, ry + y2, { color: [255, 255, 255], w: 1.6 }));
      }
      // A scale bar, true at the middle of the map.
      const midLat = (latT + latB) / 2;
      const kmPerPt = 40075 * Math.cos(midLat * Math.PI / 180) / n * PDF_PX;
      const bar = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find(km => km / kmPerPt >= 45) || 1000;
      const bw = bar / kmPerPt, bx = ax + aw - 14 - bw, by = ay + ah - 14;
      doc.rect(bx - 5, by - 11, bw + 10, 16, { fill: [255, 255, 255] });
      doc.line(bx, by, bx + bw, by, { color: INK, w: 1.4 });
      doc.text(bx + bw / 2, by - 3, bar + ' km', { size: 6.5, bold: true, color: INK, align: 'center' });
      doc.unclip();
      doc.rect(ax, ay, aw, ah, { stroke: RULE });
    } else {
      doc.rect(ax, ay, aw, ah, { stroke: RULE });
      doc.text(ax + 8, ay + 18, state.data ? 'No address in this capture resolved to a station with a position.' : 'No station file was loaded, so nothing could be placed.', { size: 8, color: MUTED });
    }
    // The legend and the credit, under the map.
    let lx = ax + 2;
    const ly = ay + ah + 10;
    if (rssis.length) RSSI_BANDS.forEach(b => {
      doc.circle(lx + 3, ly - 2.5, 3, { fill: b.color });
      doc.text(lx + 9, ly, b.label, { size: 6.5, color: MUTED });
      lx += 14 + PdfDoc.width(b.label, 6.5);
    });
    doc.text(lx + 4, ly, rssis.length ? 'pin colour is RSSI (median); size is readings sent' : 'pin size is readings sent', { size: 6.5, color: MUTED });
    if (tilesNote) doc.text(ax + 2, ly + 10, PdfDoc.fit(tilesNote, aw - 4, 6), { size: 6, color: MUTED });

    // ── the stations heard: one row a station
    if (typeof Toast !== 'undefined' && Toast.note && res.ref && res.ref.kind === 'receiver') Toast.note('Working out the predicted fade margin from each station to the receiver…');
    const pred = await predictMargins(summary.stations, res.ref);
    newPage();
    const ns = summary.stations.length, nl = summary.loose.length;
    heading('Stations heard', ns + ' station' + (ns === 1 ? '' : 's') + ' · ' + roll.length + ' sensor' + (roll.length === 1 ? '' : 's')
      + (nl ? ' · ' + nl + ' address' + (nl === 1 ? '' : 'es') + ' no station claims' : '') + ' · busiest first');
    const bandCol = v => { const b = rssiBand(v); return b ? b.color : null; };
    const anySrc = new Set(summary.stations.flatMap(e => [...e.sources])).size > 1;
    const anyCopies = summary.stations.some(e => e.copies);
    table([
      { h: 'Station', w: 18, get: e => e.st.name, bold: true },
      { h: 'Number', w: 6, get: e => e.st.station_number || '' },
      { h: 'Sensors heard', w: 12, get: e => [...e.sensors.keys()].join(', ') },
      { h: 'Readings', w: 6, get: e => e.n + (e.heavy ? ' (' + e.heavy + ' misheard?)' : '') },
    ].concat(anyCopies ? [{ h: 'Copies', w: 5, get: e => e.copies || '' }] : [])
     .concat([
      { h: 'First – last heard', w: 14, get: e => (e.first ? e.first.text : '—') + ' – ' + (e.last ? e.last.text : '—') },
    ]).concat(rssis.length ? [
      { h: 'RSSI median', w: 8, get: e => e.rssiMed == null ? '—' : e.rssiMed + ' dBm', color: e => bandCol(e.rssiMed), dot: true },
      { h: 'Best/worst', w: 7, get: e => e.rssiBest == null ? '—' : e.rssiBest + ' / ' + e.rssiWorst },
      { h: 'Measured FM', w: 8, bold: true, get: e => e.fmMeasured == null ? '—' : (e.fmMeasured > 0 ? '+' : '') + Math.round(e.fmMeasured) + ' dB',
        color: e => { const b = fmBand(e.fmMeasured); return b ? b.color : null; } },
      { h: 'Predicted FM', w: 8, bold: true, get: e => {
          const f = pred.get(e.st.id);
          if (!f) return res.ref && res.ref.kind === 'receiver' ? '—' : 'no receiver';
          if (f.err) return '— ' + (PRED_WHY[f.err] || f.err);
          return (f.m > 0 ? '+' : '') + Math.round(f.m) + ' dB';
        }, color: e => { const f = pred.get(e.st.id); const b = f && !f.err ? fmBand(f.m) : null; return b ? b.color : null; } },
    ] : []).concat(anySrc ? [{ h: 'Sources', w: 7, get: e => [...e.sources].join(', ') }] : [])
     .concat([
      { h: 'Battery', w: 6, get: e => e.batt ? (e.batt.eng ? e.batt.eng.text : e.batt.value) : '' },
      { h: 'Km', w: 4, get: e => e.km == null ? '' : Math.round(e.km) },
      { h: 'Match', w: 7, get: e => e.confs.size ? [...e.confs].map(c => (CONF[c] || {}).text || c).join(', ') : 'unique' },
    ]), summary.stations, { title: 'Stations heard' });
    if (nl) para('Addresses no station claims: ' + summary.loose.map(u => u.id + (u.name ? ' (' + u.name + ')' : '') + ' × ' + u.n).join(' · ') + '.');
    para('FM is fade margin. Predicted FM is Flood-Net\'s path model from the station to the receiver; where it has none, the cell says why: no radio (Flood-Net holds no radio figures for the station), no ground or no cover (the terrain or land cover could not be fetched), refused (the model would not run the path), at receiver (the station is the receiver). ');
    para('RSSI and the measured fade margin are from first-heard readings only: a copy heard again came by a repeater, so its level is the repeater\'s (see Heard again, below). '
       + 'Fade margins are against the ERT-A2\'s ' + A2_SENS_DBM + ' dBm sensitivity, both columns alike; take 7 dB off either to read it against Flood-Net\'s planning threshold of −110 dBm. '
       + 'Green 10 dB and over, amber 3 to 10, red under 3.');
    para('Km is how far the station is from ' + refName(res) + '. Battery is the latest battery reading the station sent. '
       + 'Match says how its addresses were tied to it: unique where only it carries them, otherwise as in the sensors table.');

    // ── stations at the same level: likely one repeater
    const levels = sameLevelGroups(summary.stations);
    const shared = levels.filter(g => g.members.length > 1);
    if (shared.length) {
      const inShared = shared.reduce((a, g) => a + g.members.length, 0);
      heading('Stations at the same level — likely one repeater', inShared + ' of ' + summary.stations.filter(e => e.rssiMed != null).length
        + ' stations in ' + shared.length + ' group' + (shared.length === 1 ? '' : 's'));
      para('Two stations in different places almost never arrive at the same signal level. When several do, the receiver was most likely hearing one '
         + 'repeater passing all of them on, and the measured fade margin is that repeater\'s path, not the stations\'. Each row is a set of stations whose '
         + 'first-heard RSSI sits within 1 dB of the next (2 dB across the set). Likely: three or more stations, or two each heard more than once at a steady level; '
         + 'possible: too few readings to be sure. Flood-Net\'s guess is the repeater whose pass ranges carry most of them, nearest the receiver first — '
         + 'from the network\'s records, not from anything in the capture. Each group opens on a shaded row; its stations are listed under it. '
         + 'A predicted fade margin well below the measured one is another sign the station was heard through a repeater.');
      y += 2;
      const lvRows = [];
      shared.forEach(g => {
        const gs = guessRepeater(g, res.ref);
        lvRows.push({ sub: '+' + Math.round(g.top - A2_SENS_DBM) + ' dB measured fade margin · RSSI ' + (g.top === g.low ? g.top : g.low + ' to ' + g.top) + ' dBm · '
          + g.members.length + ' stations · ' + g.readings + ' first-heard readings · ' + g.sure + ' one repeater · Flood-Net\'s guess: '
          + (gs.length ? gs.map(x => x.name + ' (carries ' + x.n + ' of ' + g.members.length + (Number.isFinite(x.km) ? ', ' + Math.round(x.km) + ' km from the receiver' : '') + ')').join('; ')
                       : 'none of its repeaters carries these together') });
        g.members.forEach(e => lvRows.push(e));
      });
      table([
        { h: 'Station', w: 24, bold: true, get: e => e.st.name },
        { h: 'Number', w: 7, get: e => e.st.station_number || '' },
        { h: 'Sensors heard', w: 15, get: e => [...e.sensors.keys()].join(', ') },
        { h: 'First-heard readings', w: 8, get: e => e.rssi.length },
        { h: 'RSSI median', w: 9, get: e => e.rssiMed + ' dBm', color: e => bandCol(e.rssiMed), dot: true },
        { h: 'Best / worst', w: 8, get: e => e.rssiBest + ' / ' + e.rssiWorst },
        { h: 'Measured FM', w: 8, bold: true, get: e => (e.fmMeasured > 0 ? '+' : '') + Math.round(e.fmMeasured) + ' dB',
          color: e => { const b = fmBand(e.fmMeasured); return b ? b.color : null; } },
        { h: 'Predicted FM', w: 8, bold: true, get: e => { const f = pred.get(e.st.id); return !f ? '—' : f.err ? '— ' + (PRED_WHY[f.err] || f.err) : (f.m > 0 ? '+' : '') + Math.round(f.m) + ' dB'; },
          color: e => { const f = pred.get(e.st.id); const b = f && !f.err ? fmBand(f.m) : null; return b ? b.color : null; } },
        { h: 'Km', w: 5, get: e => e.km == null ? '' : Math.round(e.km) },
      ], lvRows, { title: 'Stations at the same level' });
      const alone = levels.filter(g => g.members.length === 1).map(g => g.members[0]);
      if (alone.length) para('At a level of their own, so most likely heard directly (or alone through a repeater): '
        + alone.map(e => e.st.name + ' (' + e.rssiMed + ' dBm)').join(' · ') + '.');
    }

    // ── heard again: copies, by the level they arrived at
    const groups = copyLevels(p, res);
    if (groups.length) {
      const firstMed = name => { const e = summary.stations.find(x => x.st.name === name); return e && e.rssiMed != null ? e.rssiMed : null; };
      heading('Heard again — likely through a repeater', groups.reduce((a, g) => a + g.n, 0) + ' copies at ' + groups.length + ' signal level' + (groups.length === 1 ? '' : 's'));
      para('A reading the logger had already heard, arriving a second or so later, came again by another transmitter — a repeater passing it on. '
         + 'A repeater is one transmitter, so every station it passes on arrives at nearly the same level: one row here is one level (within 2 dB), '
         + 'and several stations at one level is almost certainly one repeater. Its fade margin is the repeater\'s, not the stations\'.');
      y += 2;
      table([
        { h: 'Copies arrived at', w: 9, bold: true, get: g => (g.top === g.low ? g.top : g.low + ' to ' + g.top) + ' dBm', color: g => bandCol(g.top), dot: true },
        { h: 'Copies', w: 5, get: g => g.n },
        { h: 'Stations', w: 5, get: g => g.stations.size },
        { h: 'Likely', w: 16, get: g => g.stations.size >= 3 ? 'one repeater, passing on ' + g.stations.size + ' stations' : g.stations.size === 2 ? 'probably one repeater' : 'one station heard twice' },
        { h: 'Path FM', w: 6, get: g => { const m = g.top - A2_SENS_DBM; return '+' + Math.round(m) + ' dB'; },
          color: g => { const b = fmBand(g.top - A2_SENS_DBM); return b ? b.color : null; } },
        { h: 'Stations it passed on (copies), with their first-heard RSSI', w: 57, get: g => [...g.stations.entries()].sort((a, b) => b[1] - a[1])
            .map(([k, c]) => { const m = firstMed(k); return k + ' ×' + c + (m != null ? ' (' + m + ')' : ''); }).join(' · ') },
      ], groups, { title: 'Heard again' });
    }

    // ── the sensors heard: one row an ALERT address (the tab's By station view)
    const stName = e => e.st ? e.st.name : e.info && e.info.fileName && !e.info.fileName.none ? e.info.fileName.text + (e.info.fileName.logger ? ' (logger\'s name)' : ' (address file)') : 'no match';
    const sensorOf = info => info && info.chosen && info.chosen.types && info.chosen.types.length ? info.chosen.types.join(' / ') : '';
    const confText = info => info ? (info.conf === 'unknown' ? 'no match' : (CONF[info.conf] || {}).text || info.conf) : '';
    heading('Sensors heard', roll.length + ' sensor' + (roll.length === 1 ? '' : 's') + ' — one row an ALERT address, by ID');
    table([
      { h: 'ID', w: 5, get: e => e.aid, bold: true },
      { h: 'Station', w: 22, get: stName },
      { h: 'Sensor', w: 11, get: e => sensorOf(e.info) },
      { h: 'Match', w: 7, get: e => confText(e.info) + (e.info && e.info.far ? ', ' + Math.round(e.info.chosen.distKm) + ' km' : '') },
      { h: 'Heard', w: 5, get: e => e.n + (e.heavy ? ' (' + e.heavy + ' misheard?)' : '') },
      { h: 'First – last', w: 16, get: e => (e.first ? e.first.text : '—') + ' – ' + (e.last ? e.last.text : '—') },
      { h: 'Range', w: 8, get: e => e.min + ' – ' + e.max },
      { h: 'Latest', w: 10, get: e => e.lastVal + (e.eng ? ' (' + e.eng.text + ')' : '') },
    ].concat(rssis.length ? [
      { h: 'RSSI median', w: 8, get: e => e.rssiMed == null ? '—' : e.rssiMed + ' dBm', color: e => bandCol(e.rssiMed), dot: true },
      { h: 'Best / worst', w: 8, get: e => e.rssiBest == null ? '—' : e.rssiBest + ' / ' + e.rssiWorst },
    ] : []), roll, { title: 'Sensors heard' });

    // ── every reading
    const readRows = rowsFor(p, res);
    heading('Readings', readRows.length.toLocaleString() + ' reading' + (readRows.length === 1 ? '' : 's') + ', in the order heard'
      + (filt.length ? ' · filters on: ' + filt.join(', ') : ''));
    const c = cols(p);
    table([
      { h: 'Frame time', w: 9, get: row => readingWhen(row.f, row.x ? 0 : row.r.offset).text },
    ].concat(c.clock ? [{ h: s.mode === 'rx' ? 'Heard' : s.mode === 'table' ? 'Logged' : 'ERT-A2 clock', w: 13, get: row => clockText(row.f.hdr.clockMs) }] : [])
     .concat([
      { h: 'ID', w: 5, get: row => row.x ? 'a2:' + a2Key(row.x.source, row.x.sensor) : row.r.alertId, bold: true },
      { h: 'Station', w: 22, get: row => row.st ? row.st.name : row.info && row.info.fileName && !row.info.fileName.none ? row.info.fileName.text : 'no match' },
      { h: 'Sensor', w: 11, get: row => sensorOf(row.info) || (row.r.tbl ? row.r.tbl.sensorName : '') || (row.x ? row.x.name || '' : '') },
      { h: 'Value', w: 12, get: row => (row.x ? a2ValueText(row.x) : row.r.value) + (row.eng ? ' (' + row.eng.text + ')' : '') + (row.r.ok ? '' : ' — not vouched for') },
    ]).concat(c.rssi ? [{ h: 'RSSI', w: 8, get: row => row.f.hdr.rssi == null ? '—' : row.f.hdr.rssi + ' dBm', color: row => bandCol(row.f.hdr.rssi), dot: true }] : [])
     .concat([
      { h: 'Source', w: 5, get: row => row.f.hdr.source == null ? '' : row.f.hdr.source },
      { h: s.mode === 'ascii' || s.mode === 'table' ? 'Line' : 'Frame', w: 5, get: row => s.mode === 'table' ? row.r.lineNo : s.mode === 'ascii' ? row.f.lineNo : row.f.seq + 1 },
      { h: 'Notes', w: 10, get: row => [row.f.payload && row.f.payload.ctl.test ? 'test' : '', row.r.tbl && row.r.tbl.copy ? 'copy ' + row.r.tbl.copy : '',
                                        row.r.ones >= BIT_HEAVY ? 'looks misheard' : '', row.f.warn.length ? row.f.warn.length + ' warning' + (row.f.warn.length === 1 ? '' : 's') : ''].filter(Boolean).join(', ') },
    ]), readRows, { title: 'Readings' });

    // ── how a logger table's columns were read
    if (p.table) {
      heading('Columns read', p.table.columns.filter(x => x.field).length + ' of ' + p.table.columns.length + ' understood');
      para('What Flood-Net took each heading of the logger table to be: by its heading, by the values in it, or by the choice of the person reading.');
      y += 4;
      table([
        { h: 'Heading', w: 18, get: col => col.heading, bold: true },
        { h: 'First value', w: 14, get: col => col.sample },
        { h: 'Read as', w: 14, get: col => col.field ? LoggerTable.field(col.field).label : 'kept as it is' },
        { h: 'How', w: 8, get: col => col.how ? HOW[col.how].text : '' },
        { h: 'What it is', w: 46, get: col => col.field ? LoggerTable.field(col.field).meaning : (col.extra || 'not one Flood-Net reads') },
      ], p.table.columns, { title: 'Columns read' });
    }

    // ── what the words mean
    heading('What the words in this report mean');
    [
      ['Station / sensor', 'a station is one site; a sensor is one of its ALERT addresses — its rain gauge, its water level, its battery — each of which sends readings of its own.'],
      ['Frame time', 'when the reading was taken, from the frame\'s own stamp (seconds since 00:00 or 12:00) less the seconds a repeater held it.'],
      ['RSSI', 'how strongly the frame was heard, in dBm. Bands: strong above −90, good −90 to −100, fair −100 to −107, marginal −107 to −112, weak below −112.'],
      ['Source', 'the ALERT2 station that sent the frame — for legacy readings, the repeater that heard them and wrapped them up.'],
      ['Match', 'how an ALERT address was tied to a station: unique (only one carries it), resolved (the others are far away), by logger (the logger named it by station number), likely, ambiguous, pinned (chosen by hand), or no match.'],
      ['Looks misheard', BIT_HEAVY + ' or more of the reading\'s 24 address and value bits set — the mark of a legacy word a repeater misheard.'],
      ['Copy', 'a reading the logger had already heard once, usually again by another repeater.'],
      ['Fade margin', 'how many dB a signal sits above the level the receiver stops decoding at: measured, the RSSI less the ERT-A2\'s ' + A2_SENS_DBM + ' dBm sensitivity; predicted, Flood-Net\'s path model for the same. Good 10 dB and over, marginal 3 to 10, poor under 3.'],
    ].forEach(([k, v]) => { need(14); doc.text(M, y + 9, k, { size: 8.5, bold: true, color: INK }); para(v, { x: M + 100, w: IW - 100 }); y += 2; });

    // Footers, now the page count is known.
    const N = doc.pageCount;
    for (let i = 0; i < N; i++) {
      doc.onPage(i);
      doc.line(M, PH - M + 6, M + IW, PH - M + 6, { color: RULE });
      doc.text(M, PH - M + 18, 'Flood-Net · ERT-A2 decoder · floodwarning.net', { size: 7, color: MUTED });
      doc.text(M + IW, PH - M + 18, 'Page ' + (i + 1) + ' of ' + N, { size: 7, color: MUTED, align: 'right' });
    }
    const stamp = new Date();
    const name = 'ert-a2-report-' + stamp.getFullYear() + pad2(stamp.getMonth() + 1) + pad2(stamp.getDate()) + '-' + pad2(stamp.getHours()) + pad2(stamp.getMinutes()) + '.pdf';
    dlText(name, doc.bytes(), 'application/pdf');
    if (typeof announce === 'function') announce('PDF report downloaded — ' + N + ' page' + (N === 1 ? '' : 's'));
  }

  // ── init ──────────────────────────────────────────────────────────────────────

  function init() {
    // The coverage map is built on a div the next tab throws away, so leaving
    // has to take it down. Named in app.js's stop-list until #142; it says so
    // here now, and the registry is keyed by name so re-running init() is free.
    registerTabTeardown('Alert2', stop);
    document.removeEventListener('dragover', dragOver);
    document.removeEventListener('drop', dropFile);
    document.addEventListener('dragover', dragOver);
    document.addEventListener('drop', dropFile);
    // Station names come from the same two sources as the Decoder's ALERT Packets view, and
    // the national address file is the fallback for addresses MegaNet has never
    // seen. It loads once for both tabs.
    Packets.loadStationsFile();
    const view = document.getElementById('a2-view');
    if (view) attachRecHover(view);
    const p = current();
    initCoverageMap(p, p ? resolve(p) : null);
  }

  // Leaving the tab: the div this map was built on is about to be replaced.
  // The watch, like the capture, carries on — only the page-wide drop guard goes.
  function stop() {
    stopMap();
    document.removeEventListener('dragover', dragOver);
    document.removeEventListener('drop', dropFile);
  }

  // Hovering a reading lights up the four bytes it came out of, and vice versa.
  function attachRecHover(root) {
    root.querySelectorAll('.fmtbody').forEach(card => {
      const mark = (i, on) => card.querySelectorAll('[data-rec="' + i + '"]').forEach(el => el.classList.toggle('hl', on));
      card.querySelectorAll('[data-rec]').forEach(el => {
        const i = el.dataset.rec;
        el.addEventListener('mouseenter', () => mark(i, true));
        el.addEventListener('mouseleave', () => mark(i, false));
      });
    });
  }

  // parse/decodeRecord are the codec on its own, with no DOM behind it — the
  // form a live feed would call, and the form this is testable in. parse takes
  // the mode, so both wire formats are reachable without a page.
  return { render, init, stop, onPaste, decode, clear, loadSample, more, setView, setMode, setOpt,
           openFrame, pick, clearPicks, select, trace: traceId, traceSource, openInPackets,
           loadReceptions, setRxWindow, setRxPoint, parseRx, concentrators, twins, traceAddress: trace,
           chooseFile, onFile, watchFile, stopWatch, stopWatching, dragOver, dropFile, exportCsv, exportJson, exportPdf,
           setColumn, resetColumns, parseTable, exportRows, setReceiver, setReceiverDesc, setReceiverAnt, clearReceiver, copyLevels, sameLevelGroups, A2_SENS_DBM, fillReceiverList, readPlace, testPeriod, durWords,
           parse, parseAscii, parseBin, decodeRecord, legacyWord, onesOf, BIT_HEAVY, FAR_KM,
           // for the Serial Monitor's ERT-A2 card (serial-ert.js), which decodes
           // the same two wire formats as they arrive rather than pasted whole
           parseBinBytes, hexStream, resolve, engValue, stationCell, rssiCell,
           placeStamp, a2Key, a2Eng, a2ValueText, PORT_SELF, PORT_CONC,
           samples: () => ({ ascii: SAMPLE, bin: SAMPLE_BIN }) };
})();

