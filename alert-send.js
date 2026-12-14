// MegaNet — alert-send.js
//
// AlertSend — 📡 Send from the radio, the second half of the 🧪 Path test
// planner (alert-test.js). The planner finds ALERT addresses only one
// repeater passes on. With a Quansheng UV-K5 V3 / UV-K1 on the Serial Monitor
// running the ALERT receiver firmware (cdomotor-g/quansheng_alert_v3), this
// has the radio send them itself, over USB, and then watches the database
// for each one to arrive.
//
// ── How a send is told from a fluke ──────────────────────────────────────────
// Each send carries a value picked at random (1–2046), a different one every
// round. A reading counts for a send only when it has that address AND that
// value, and was received after the send (less SKEW_MS, for the gap between
// this computer's clock and the database's). The address is one no station
// uses, so nothing else should arrive there at all; the value rules out an
// old message, someone else's test, and a reading that was already on its
// way. Anything at the address with a value we did not send is listed as a
// stray and not counted. The verdict wants two sends through (or the only
// one, when one is all that was asked), so one lucky decode is not a pass.
//
// ── Base station, or this radio? ─────────────────────────────────────────────
// The radio does not hear itself, but it does hear a repeater pass the burst
// back on its own frequency, and the Serial Monitor sends what it decodes to
// Flood-Net (path serial-monitor/…). Such a copy shows the repeater relayed it,
// not that a base heard it, so it is shown apart and never counted as "reached
// a base". The ingest folds identical copies into one row, keeping the other
// paths in dup_paths, so both columns are read.
//
// ── The radio side ───────────────────────────────────────────────────────────
// SerialRadio.transmit sends the firmware's TX command (docs/ALERT_SERIAL.md
// §7.6 in quansheng_alert_v3): one burst, on the frequency the radio listens
// on, refused while the channel is busy (retried here a few times) or within
// 2 s of the last. Transmitting needs a licence for the frequency, so nothing
// is sent until the person ticks that they hold one.
//
// ── The fade-margin test, by the radio's own power ───────────────────────────
// The firmware's TX takes PWR=LOW1…HIGH (§7.6): seven levels from under 20 mW
// to about 5 W, about 3 dB apart. ⚡ Step the power down sends the address at
// each, strongest first, a couple of times each, every one with its own value.
// A level got through when one of its sends was heard back from the repeater
// or reached a base. The weakest level with every stronger one through says
// how far below a 1 W (30 dBm), 5 W or 25 W station's power the signal could
// drop here and still be heard: that station's fade margin, to within a step,
// read against the map's Good (15 dB) and floor (6 dB) as the attenuator steps
// are. It is this radio's antenna at this spot; "Station vs this radio" adds
// the difference the station's own antenna and cable make. The watts are the
// firmware README's rough figures unless measured ones are entered.
//
// ── 🔁 Send automatically ─────────────────────────────────────────────────────
// Under the one-ID tests, a scheduler runs either of them (📡 send and check,
// or ⚡ the fade-margin test) every so many minutes, so many times, each go
// with fresh values, and keeps a line a go (which can be saved as a CSV). A
// go starts everyM after the last one started, or as soon as the last is over
// if it ran longer; a refusal from the radio (not in its app, flat, unplugged)
// ends the lot, a busy channel only that go.
//
// ── One panel, three homes ───────────────────────────────────────────────────
// make(env) builds the panel against a radio, a database and a plan given to
// it. The live one (below) uses the Serial Monitor's radio and Flood-Net's
// database (liveEnv); 📡 Automatic test sends on each Quansheng card of the
// Serial Monitor (serial-send.js) is the same, for that card's radio, with
// addresses from the planner's rule; the 📻 Quansheng path test simulator
// (quansheng-sim.js) gives it a pretend radio, repeater, base and database, so
// what it shows is exactly the live panel. PathAnim (path-anim.js) draws the
// strip over all three.
//
// ── 📄 The report ────────────────────────────────────────────────────────────
// Every fade-margin run that sent something is kept, when it finishes, as a
// plain record (fadeSnapshot) under env.reportKey, and fade-report.js
// (FadeReport) makes any of them into a PDF to pass on. ⚡📄 Run the test and
// save a PDF report does the whole test and saves the PDF when the last
// answer is in.
//
// The pure parts (pickValues, match, strays, verdict, queryPath, powerTable,
// fadeLevels, fadeMargin, fadeHeadline, fadeSnapshot, nextGoAt, goSummary)
// take plain values, for test/alert-test.mjs.
//
// Exposes: AlertSend.
// Requires at call time: core.js (esc, escAttr, termHtml, announce),
// datastore.js (dbSelect), serial-radio.js (SerialRadio), app.js (switchTab),
// alert-test.js (AlertTest, for the repaint, the lock and infer), quansheng.js
// (Quansheng.TX_POWERS), path-anim.js (PathAnim, the strip), core.js (dlText,
// for the automatic results' CSV), fade-report.js (FadeReport, the PDF).

const AlertSend = (function () {
  const POLL_MS = 5000;
  const SKEW_MS = 120000;           // a value is matched from this long before its send
  const RETRY_MS = 3000, RETRIES = 10;   // BUSY / WAIT: try again, for up to 30 s
  const V_MIN = 1, V_MAX = 2046;
  const DEMO_WAIT_MS = 8000;        // the demo radio's simulated relay comes 3.5–5.5 s after a send    // 0 and 2047 (full scale) mean something to people reading them
  // everyM / times: 🔁 Send automatically — a test every so many minutes, so many times over.
  const LIMITS = { rounds: [1, 10, 3], apartS: [5, 300, 20], waitS: [30, 900, 120], tries: [1, 3, 2], everyM: [1, 240, 15], times: [1, 96, 4] };
  // Quansheng.TX_POWERS, for when quansheng.js is not loaded (the tests).
  const FALLBACK_POWERS = [
    { level: 'LOW1', w: 0.02, dbm: 13 }, { level: 'LOW2', w: 0.125, dbm: 21 }, { level: 'LOW3', w: 0.25, dbm: 24 },
    { level: 'LOW4', w: 0.5, dbm: 27 },  { level: 'LOW5', w: 1, dbm: 30 },     { level: 'MID', w: 2, dbm: 33 },
    { level: 'HIGH', w: 5, dbm: 37 },
  ];

  const WORDS = {
    send: 'Flood-Net has the radio on the Serial Monitor send the test address itself, one burst at a time, the way a field station sends a reading.',
    value: 'The number each send carries: one from 1 to 2046 that Flood-Net picks at random, unless you typed a value to send. A reading only counts as yours when it has your address and that exact value, so an old message or someone else\'s cannot pass for one of yours.',
    pick: 'Leave it blank and Flood-Net picks each send\'s value at random. Type a number from 0 to 2047 to send that value instead: the first send carries it and any more count up from it (1234, 1235, …), so each one can still be told apart. The fade-margin and automatic tests still pick their own. Pick one no station would send at this address, or the reading lands in its record.',
    round: 'One burst from the radio, with its own value. Several, a while apart, show the path works more than once and not by luck.',
    base: 'Flood-Net received the address with that value through a base station after the send: the repeater heard the radio and a base heard the repeater.',
    lag: 'How long after the send Flood-Net received it: the repeater\'s delay, any further hops and the base station\'s upload. Rough to a few seconds, as this computer\'s clock and the database\'s can differ.',
    heard: 'The radio decoded the address and value after sending them. It does not hear itself, so this is a repeater passing the burst back on the frequency the radio listens on.',
    local: 'A copy that reached Flood-Net through a Serial Monitor (this radio, most likely, hearing the repeater) rather than a base station. It shows the repeater passed it on, not that a base heard it.',
    stray: 'A reading at a test address with a value Flood-Net did not send. It is not counted: someone else may be using the address, or it is an older message.',
    confirmed: 'At least two sends (or the only one, if one was asked for) reached a base with the values that were sent.',
    licence: 'Sending on a network\'s frequency needs a radio licence that covers it, and the network operator\'s OK. The radio sends on the frequency it is listening on.',
    fade: 'Fade margin: how many dB weaker the signal could get at the repeater and still be heard — the room a station has for rain, wet trees and a bad day. Here it is how far below a 1, 5 or 25 W station\'s power the radio could drop and still get through.',
    power: 'The radio\'s own transmit power levels, LOW1 (under 20 mW) to HIGH (about 5 W), each about 3 dB apart. Its firmware sets one for each burst, so no attenuator is needed.',
    tries: 'How many bursts the radio sends at each power level. Two means one lost burst does not mark a level as lost.',
    adj: 'How much stronger the field station\'s own antenna and cable make its signal than this radio\'s, in dB: a Yagi against the radio\'s whip might be +8. Leave 0 to read the margin for a station set up like this radio.',
    band: 'Good is the fade margin the map\'s colouring calls good (15 dB by default); Fair is above the floor but short of good; Poor is under the floor (6 dB by default). Both are set on the map\'s fade-margin card.',
    auto: 'Flood-Net runs the test again by itself, every so many minutes, as many times as asked, and keeps each go\'s result in a table — so a path can be watched for an hour or a day without anyone pressing a button.',
    every: 'How long from the start of one go to the start of the next. When a go takes longer than this (its sends and the wait for arrivals), the next one starts as soon as it is over.',
    go: 'One go of the automatic test: a plain send-and-check, or a whole fade-margin test, with values of its own.',
  };
  const GLOSSARY = [['send', 'Send from the radio'], ['value', 'Value'], ['pick', 'Value to send'], ['round', 'Send (round)'], ['base', 'Reached a base'], ['lag', 'After'],
                    ['heard', 'Heard back'], ['local', 'Via a Serial Monitor'], ['stray', 'Stray'], ['confirmed', 'Confirmed'], ['licence', 'Licence'],
                    ['fade', 'Fade margin'], ['power', 'Power level'], ['tries', 'Sends at each power'], ['adj', 'Station vs this radio'], ['band', 'Good / Fair / Poor'],
                    ['auto', 'Send automatically'], ['every', 'Minutes apart'], ['go', 'Go']];

  // What to do about each refusal that ends a run (the radio's reasons, §7.2).
  const STOPS = {
    UNKNOWN: 'This radio\'s firmware has no TX command yet. Update it with the installer at cdomotor-g.github.io/quansheng_alert_ALL (any build from 29 Nov 2026 on), then try again.',
    NOTINAPP: 'The radio is not in its ALERT app. Open the app on the radio, then try again.',
    LOCKED: 'The radio will not transmit on this frequency: its own transmit rules (the F LOCK setting) refuse it, or the channel is not FM.',
    BATT: 'The radio\'s battery is too low to transmit. Charge it, then try again.',
    RANGE: 'The radio refused the address or value as out of range.',
    ARGS: 'The radio did not understand the command — is its firmware current?',
    PWR: 'This radio\'s firmware cannot set its power for a burst yet. Update it with the installer at cdomotor-g.github.io/quansheng_alert_ALL (any build from 30 Nov 2026 on), then try again.',
    TXF: 'This radio\'s firmware cannot send on one frequency while it listens on another yet. Update it with the installer at cdomotor-g.github.io/quansheng_alert_ALL (any build from 30 Nov 2026 on), then try again.',
    FREQ: 'The radio did not send where it was asked to, so the test stopped. Check its frequency under Radio settings.',
  };

  // ── 1. pure ────────────────────────────────────────────────────────────────

  // n values counting up from a chosen one (0..2047, wrapping past full
  // scale), so each send of a run can still be told from the others.
  function countUp(v, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push((Number(v) + i) % 2048);
    return out;
  }

  // n distinct values in 1..2046, none of `avoid`. rnd() is in [0, 1).
  function pickValues(n, rnd, avoid) {
    const skip = new Set((avoid || []).map(Number));
    const out = [];
    for (let guard = 0; out.length < n && guard < 20000; guard++) {
      const v = V_MIN + Math.floor(rnd() * (V_MAX - V_MIN + 1));
      if (!skip.has(v) && !out.includes(v)) out.push(v);
    }
    return out;
  }

  const fmtT = t => { const d = new Date(t); return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''; };
  const fmtW = w => (w >= 1 ? `${Math.round(w * 10) / 10} W` : `${Math.round(w * 1000)} mW`);

  const isLocal = p => /^serial-monitor\//.test(String(p || ''));
  const when = r => Date.parse(r.received_at || r.reading_ts || '');

  // Database rows → each send's arrival, or null. `sends`: [{ id, value, at }],
  // at = when the burst went out (ms), null for one that was never sent.
  // `floorMs`: nothing at or before it counts — the last arrival of the run
  // before, so a fixed value sent again cannot be confirmed by what the
  // previous run already got.
  function match(rows, sends, floorMs) {
    return sends.map(s => {
      if (!s || s.at == null) return null;
      const from = Math.max(s.at - SKEW_MS, Number(floorMs) > 0 ? Number(floorMs) + 1 : 0);
      const mine = (rows || []).filter(r => Number(r.alert_id) === Number(s.id) && Number(r.value_raw) === Number(s.value)
        && when(r) >= from);
      if (!mine.length) return null;
      const first = mine.reduce((a, r) => (when(r) < when(a) ? r : a));
      const paths = [...new Set(mine.flatMap(r => [r.path].concat(r.dup_paths || [])).filter(Boolean))];
      const rssi = mine.map(r => r.rssi_dbm).filter(x => x != null).map(Number);
      return { rx: when(first), lagS: Math.round((when(first) - s.at) / 1000), paths,
               base: paths.filter(p => !isLocal(p)), local: paths.filter(isLocal), rssi: rssi.length ? Math.max(...rssi) : null };
    });
  }

  // Rows at the test address, since the first send, whose value was never sent.
  function strays(rows, sends) {
    const sent = sends.filter(s => s && s.at != null);
    if (!sent.length) return [];
    const t0 = Math.min(...sent.map(s => s.at)) - SKEW_MS;
    const ids = new Set(sent.map(s => Number(s.id)));
    const vals = new Set(sends.filter(Boolean).map(s => `${s.id}:${s.value}`));
    return (rows || []).filter(r => ids.has(Number(r.alert_id)) && when(r) >= t0 && !vals.has(`${Number(r.alert_id)}:${Number(r.value_raw)}`))
      .map(r => ({ id: Number(r.alert_id), value: Number(r.value_raw), rx: when(r), path: r.path || '' }))
      .sort((a, b) => a.rx - b.rx);
  }

  // Over a whole run: confirmed (enough sends reached a base), waiting (not
  // yet, and the wait is not over), partial (some did, too few), none.
  function verdict(sends, arrivals, nowMs, waitMs) {
    const sent = sends.map((s, i) => ({ s, a: arrivals[i] })).filter(x => x.s && x.s.at != null);
    if (!sent.length) return { state: 'idle', got: 0, of: 0, need: 0 };
    const got = sent.filter(x => x.a && x.a.base.length).length;
    const need = Math.min(2, sent.length);
    const lastAt = Math.max(...sent.map(x => x.s.at));
    const base = { got, of: sent.length, need };
    if (got >= need) return Object.assign({ state: 'confirmed' }, base);
    if (nowMs - lastAt < waitMs) return Object.assign({ state: 'waiting', left: Math.ceil((waitMs - (nowMs - lastAt)) / 1000) }, base);
    return Object.assign({ state: got ? 'partial' : 'none' }, base);
  }

  // The poll: the test addresses' readings since the first send (less the
  // skew), on received_at, which is indexed — never wider than a day.
  function queryPath(ids, sinceMs, nowMs) {
    const t0 = Math.max(Number(sinceMs) || 0, nowMs - 24 * 3600000);
    const list = ids.map(Number).filter(Number.isFinite).join(',');
    return `reading?received_at=gte.${encodeURIComponent(new Date(t0).toISOString())}&protocol=eq.1&alert_id=in.(${list})`
      + '&select=alert_id,value_raw,reading_ts,received_at,path,dup_count,dup_paths,rssi_dbm,snr_db'
      + '&order=received_at.desc&limit=500';
  }

  // ── 1b. the fade-margin test, pure ─────────────────────────────────────────
  // The radio's power levels (Quansheng.TX_POWERS, weakest first), each in dBm
  // — the firmware README's rough figure, or the watts measured for this
  // radio where someone has entered them.
  function powerTable(measured) {
    const base = typeof Quansheng !== 'undefined' && Quansheng.TX_POWERS ? Quansheng.TX_POWERS : FALLBACK_POWERS;
    return base.map(p => {
      const w = measured && Number(measured[p.level]) > 0 ? Number(measured[p.level]) : null;
      return { level: p.level, w: w || p.w, dbm: w ? Math.round(10 * Math.log10(w * 1000) * 10) / 10 : p.dbm, measured: !!w };
    });
  }

  // Each level's sends → { level, dbm, sent, heard, base, through } a level,
  // strongest first. Through: any send at that level was heard back from the
  // repeater or reached a base.
  function fadeLevels(table, sends, arrivals, heard) {
    return table.slice().reverse().map(p => {
      const idx = sends.map((s, i) => (s && s.power === p.level && s.at != null ? i : -1)).filter(i => i >= 0);
      const h = idx.filter(i => heard[i]).length;
      const b = idx.filter(i => arrivals[i] && arrivals[i].base.length).length;
      return { level: p.level, dbm: p.dbm, w: p.w, measured: p.measured, sent: idx.length, heard: h, base: b, through: h + b > 0 };
    });
  }

  // What the levels say about the fade margin of a transmitter of `w` watts at
  // this spot: each level is that much below it (less any gain the station's
  // own antenna and cable have over this radio's, adjDb), so the margin is at
  // least the most it could drop with every level down to there getting
  // through. AlertTest.infer reads it, against the map's Good and floor.
  // → { w, dbm, lo, hi, band, all, none, mixed } — lo/hi in dB, rounded.
  function fadeMargin(levels, w, adjDb, good, ok) {
    const dbm = 10 * Math.log10(w * 1000);
    const tried = levels.filter(l => l.sent);
    const att = l => Math.round((dbm + (Number(adjDb) || 0) - l.dbm) * 10) / 10;
    const inf = inferSteps(tried.map(att), tried.filter(l => l.through).map(att), good, ok);
    return Object.assign({ w, dbm: Math.round(dbm * 10) / 10 }, inf);
  }

  // AlertTest.infer's rule, here too so this file stands alone in its tests.
  function inferSteps(db, arrived, good, ok) {
    if (typeof AlertTest !== 'undefined' && AlertTest.infer) return AlertTest.infer(db, arrived, good, ok);
    const sorted = db.slice().sort((a, b) => a - b);
    const got = new Set(arrived);
    let lo = null, hi = null;
    for (const d of sorted) { if (got.has(d)) lo = d; else { hi = d; break; } }
    const mixed = hi != null && sorted.some(d => d > hi && got.has(d));
    const band = lo == null ? 'none' : lo >= good ? 'good' : hi != null && hi <= ok ? 'poor' : lo >= ok && (hi == null || hi <= good) ? 'fair' : 'unclear';
    return { lo, hi, mixed, band, all: hi == null && lo != null, none: lo == null };
  }

  // What a finished fade-margin run says, in a sentence or two of plain text
  // (the panel's verdict, for the report). margins: fadeMargin at 1, 5, 25 W.
  function fadeHeadline(margins, good) {
    const one = margins[0], five = margins[1] || {};
    if (one.none) return 'Nothing got through at any power. Check the frequency, the address and the antenna before reading anything into it.';
    if (one.band === 'good') return `A 1 W station would have room to spare here: ${one.all ? 'at least' : 'about'} ${one.lo} dB of fade margin, ${good} dB or more being Good.`;
    if (one.band === 'poor') return `Too thin for 1 W. ${five.band === 'good' || five.band === 'fair' ? '5 W would do better: see the table.' : 'Even 5 W falls short here; look at a better spot, a higher antenna or another repeater.'}`;
    if (one.band === 'fair') return `Workable at 1 W, short of Good (${good} dB). The table shows what more power buys.`;
    return `Between ${one.lo} and ${one.hi} dB at 1 W: either side of Good (${good} dB), and the radio's steps are too coarse to tell which. A ${Math.max(3, Math.ceil(good - one.lo))} dB attenuator in line for a second run would settle it.`;
  }

  // A fade-margin run → the plain record the report is made from, and that is
  // kept (FadeReport.store). ctx: { good, ok, where, finished }.
  function fadeSnapshot(run, ctx) {
    ctx = ctx || {};
    const good = Number(ctx.good) > 0 ? Number(ctx.good) : 15, ok = Number(ctx.ok) > 0 ? Number(ctx.ok) : 6;
    const adj = Number(run.adjDb) || 0;
    const levels = fadeLevels(run.table, run.sends, run.arrivals, run.heard);
    const margins = [1, 5, 25].map(w => fadeMargin(levels, w, adj, good, ok));
    return {
      v: 1, id: `${run.started}-${run.id}`, where: String(ctx.where || ''), demo: !!run.demo, stopped: !!run.stopped, halted: !!run.halt,
      station: { name: String(run.name || 'the repeater') }, address: Number(run.id), radio: Object.assign({}, run.radioInfo || {}),
      started: run.started, finished: ctx.finished == null ? null : ctx.finished, tries: run.tries, adjDb: adj, good, ok,
      levels: levels.map(l => Object.assign({}, l, { att: Math.round((30 + adj - l.dbm) * 10) / 10 })),
      margins: margins.map(m => ({ w: m.w, lo: m.lo, hi: m.hi, band: m.band, all: !!m.all, none: !!m.none, mixed: !!m.mixed })),
      mixed: margins.some(m => m.mixed),
      sends: run.sends.map((s, i) => {
        const a = run.arrivals[i];
        return { value: s.value, power: s.power || '', at: s.at, err: s.err || '', heard: !!run.heard[i],
                 base: a ? a.base.slice() : [], local: a ? a.local.slice() : [], lagS: a ? a.lagS : null, rssi: a ? a.rssi : null };
      }),
      strays: (run.strays || []).slice(0, 20).map(x => ({ value: x.value, rx: x.rx })),
      note: String(run.note || ''), err: String(run.err || ''),
      headline: fadeHeadline(margins, good),
    };
  }

  // ── 1c. 🔁 Send automatically, pure ────────────────────────────────────────
  // When the next go starts: `everyMs` after the last one started, or now if
  // that has passed (a go that ran long is not followed by a burst of catch-up).
  function nextGoAt(lastStartMs, everyMs, nowMs) { return Math.max(Number(lastStartMs) + Number(everyMs), Number(nowMs)); }

  // A finished go in a line of the results table: { state, text }. state is
  // the tone (confirmed / partial / none / stopped / demo, or a fade band).
  function goSummary(run, nowMs, waitMs, good, ok) {
    const sent = run.sends.filter(s => s.at != null).length;
    if (run.demo) return { state: 'demo', text: `Demo: ${sent} sent, ${run.heard.filter(Boolean).length} heard back from a pretend repeater.` };
    if (!sent) return { state: 'stopped', text: run.note ? `Nothing sent: ${run.note}` : 'Nothing sent.' };
    if (run.kind === 'fade') {
      const m = fadeMargin(fadeLevels(run.table, run.sends, run.arrivals, run.heard), 1, run.adjDb, good, ok);
      const band = { good: 'Good', fair: 'Fair', poor: 'Poor', unclear: 'not clear', none: 'no reading' }[m.band];
      return { state: m.band, text: m.none ? 'Nothing got through at any power.'
        : `At 1 W: ${m.all ? `at least ${m.lo}` : m.lo === m.hi ? m.lo : `${m.lo} to ${m.hi}`} dB (${band}).` };
    }
    const v = verdict(run.sends, run.arrivals, nowMs, waitMs);
    const heard = run.heard.filter(Boolean).length;
    const tail = heard ? `, ${heard} heard back` : '';
    if (v.state === 'confirmed') return { state: 'confirmed', text: `Confirmed: ${v.got} of ${v.of} reached a base${tail}.` };
    if (v.state === 'partial') return { state: 'partial', text: `Partly: ${v.got} of ${v.of} reached a base${tail}.` };
    return { state: run.stopped ? 'stopped' : 'none', text: `${run.stopped ? 'Stopped: ' : ''}${v.got} of ${v.of} reached a base${tail}.` };
  }

  // ── 2. a panel: the live one, or the simulator's ───────────────────────────
  // The same panel runs against a real radio and database (AlertSend) and
  // against the 📻 Quansheng path test simulator's pretend ones
  // (quansheng-sim.js). env says where it gets them, all read at call time:
  //   ns         the global name the panel's buttons call
  //   radios()   [{ id, name, demo, freqMhz }]
  //   transmit(rid, id, value, opts) → the radio's OK,TX (Quansheng.parseTx);
  //     rejects with e.reason, and e.tx when the burst went out but not as asked
  //   freqHtml(R, P) → what to say about the frequencies the radio sends and
  //     listens on; by default, that it sends where it listens
  //   heard(rid, id, value, sinceMs) → the radio's own decodes since then
  //   select(query) → rows; absent when there is no database to ask
  //   plan() → AlertTest.current()'s shape; lock(); repaint()
  //   noRadioHtml() → what to say with no radio connected
  //   otherHtml() → the link to the simulator, or back to the live test
  //   pollMs, limits, storeKey (for the measured watts), clock() → ms,
  //   ack (the licence box starts ticked: the simulator, where nothing goes on air)
  //   idp: a prefix for the panel's element ids, so two panels can share a page
  //   stopNote: what a stopped run says about looking again (the planner's
  //     Check Flood-Net button, by default)
  function make(env) {
    const NS = env.ns;
    const IDP = env.idp || '';
    const POLL = env.pollMs || POLL_MS;
    const LIM = Object.assign({}, LIMITS, env.limits || {});
    const now = () => (env.clock ? env.clock() : Date.now());
    // ack: ticked for this page load only — a licence is not a preference.
    // value: '' (Flood-Net picks) or the number to send, 0..2047.
    const S = { ack: !!env.ack, radio: '', addr: null, value: '', rounds: LIM.rounds[2], apartS: LIM.apartS[2], waitS: LIM.waitS[2],
                tries: LIM.tries[2], adjDb: 0, measured: loadMeasured(), runs: {}, active: null,
                auto: { kind: 'plain', everyM: LIM.everyM[2], times: LIM.times[2], on: false, id: null, i: 0, of: 0, nextAt: null, log: [], note: '' } };

    function loadMeasured() {
      if (!env.storeKey) return {};
      try { return JSON.parse(localStorage.getItem(env.storeKey) || '{}') || {}; } catch (_) { return {}; }
    }
    function saveMeasured() {
      if (!env.storeKey) return;
      try { localStorage.setItem(env.storeKey, JSON.stringify(S.measured)); } catch (_) { /* fine: kept for this visit */ }
    }

    const clamp = (v, [lo, hi, def]) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };
    const radioList = () => (env.radios ? env.radios() : []) || [];
    function chosenRadio() {
      const list = radioList();
      return list.find(r => r.id === S.radio) || list[0] || null;
    }
    const repaint = () => { if (env.repaint) env.repaint(); };
    function sleep(ms, run) {
      return new Promise(res => {
        const end = now() + ms;
        const tick = () => (run.stopped || now() >= end ? res() : setTimeout(tick, Math.max(0, Math.min(250, end - now()))));
        tick();
      });
    }
    const waitMs = run => (run.demo ? DEMO_WAIT_MS : S.waitS * 1000);
    // 📄 the fade-margin tests kept (fade-report.js loads after this file).
    let kept = null;
    const reports = () => (kept || (typeof FadeReport === 'undefined' ? null : (kept = FadeReport.store(env.reportKey || null))));
    const RW = () => (typeof FadeReport !== 'undefined' ? FadeReport.WORDS : {});
    const goodDb = () => (typeof state !== 'undefined' && state.mapFadeGoodDb > 0 ? state.mapFadeGoodDb : 15);
    const okDb = () => (typeof state !== 'undefined' && state.mapFadeOkDb > 0 ? state.mapFadeOkDb : 6);

    // ── the panel ────────────────────────────────────────────────────────────

    // P: the plan the card is showing (AlertTest.current(), or the simulator's).
    function panelHtml(P) {
      if (!P || !P.station || !P.ids || !P.ids.length) return '';
      const head = `<h3 class="atp-h" id="${IDP}atp-send-h">📡 ${termHtml('Send from the radio', WORDS.send)}</h3>`;
      const other = env.otherHtml ? env.otherHtml() : '';
      const wrap = body => `<section class="panel atp-send" aria-labelledby="${IDP}atp-send-h">${head}${body}${other}${wordsHtml()}</section>`;
      if (P.proto !== 'alert') return wrap('<p class="small txt-muted">The radio sends legacy ALERT only. Send ALERT2 test IDs from the station\'s own logger.</p>');
      const list = radioList();
      if (!list.length) return wrap(env.noRadioHtml ? env.noRadioHtml(S) : '');
      const R = chosenRadio();
      S.radio = R.id;
      const busy = !!S.active || S.auto.on;
      const dis = busy ? ' disabled' : '';
      const out = [];
      const runs = Object.values(S.runs).filter(r => P.ids.includes(r.id)).sort((a, b) => b.started - a.started);
      out.push(nowHtml());
      out.push(stripHtml(runs[0] || null, P));
      const freq = R.freqMhz ? `<strong>${esc(R.freqMhz)} MHz</strong>` : 'the frequency it listens on';
      out.push(list.length > 1
        ? `<label class="tdp-ctl">Radio <select id="${IDP}ats-radio" onchange="${NS}.set('radio', this.value)"${dis}>${list.map(r =>
            `<option value="${esc(r.id)}"${r.id === R.id ? ' selected' : ''}>${esc(r.name)}${r.demo ? ' (demo)' : ''}</option>`).join('')}</select></label>`
        : '');
      const demo = R.demo ? ' <strong>This is the demo radio:</strong> nothing really goes on air, so nothing reaches Flood-Net.' : '';
      out.push(env.freqHtml ? `<p class="small">${env.freqHtml(R, P)}${demo}</p>` : `<p class="small">${esc(R.name)} sends on ${freq}, the frequency it listens on.
        Check that is ${esc(P.station.name)}'s input frequency before you send.${demo}</p>`);
      if (P.fallback) {
        const others = [...new Set((Array.isArray(P.fallback) ? P.fallback : []).flatMap(f => f.others || []))];
        out.push(`<p class="small txt-warn">No address is passed on by ${esc(P.station.name)} alone: these are also passed on by ${others.length
          ? esc(others.slice(0, 4).join(', ')) + (others.length > 4 ? ` and ${others.length - 4} more` : '') : 'other repeaters'}, so an arrival may have come through them.</p>`);
      }
      out.push(`<div class="atp-controls">
          <label class="tdp-ctl">${termHtml('Sends', WORDS.round)} <input type="number" id="${IDP}ats-rounds" min="${LIM.rounds[0]}" max="${LIM.rounds[1]}" value="${S.rounds}" onchange="${NS}.set('rounds', this.value)"${dis}></label>
          <label class="tdp-ctl">Seconds apart <input type="number" id="${IDP}ats-apart" min="${LIM.apartS[0]}" max="${LIM.apartS[1]}" value="${S.apartS}" onchange="${NS}.set('apartS', this.value)"${dis}></label>
          <label class="tdp-ctl">Wait for arrivals, s <input type="number" id="${IDP}ats-wait" min="${LIM.waitS[0]}" max="${LIM.waitS[1]}" value="${S.waitS}" onchange="${NS}.set('waitS', this.value)"${dis}></label>
          ${P.mode === 'steps' ? '' : `<label class="tdp-ctl">${termHtml('Value to send', WORDS.pick)} <input type="number" id="${IDP}ats-value" min="0" max="2047" step="1" placeholder="random" value="${S.value === '' ? '' : Number(S.value)}" onchange="${NS}.set('value', this.value)"${dis}></label>`}
        </div>`);
      out.push(`<label class="small ats-ack"><input type="checkbox" id="${IDP}ats-ack" ${S.ack ? 'checked' : ''} onchange="${NS}.set('ack', this.checked)"${dis}>
        I hold a ${termHtml('licence', WORDS.licence)} that covers sending on this frequency, and the network's OK to send test readings.</label>`);
      const can = S.ack && !busy;
      if (P.mode === 'steps') {
        out.push(`<p class="small">Put the attenuator for each step in line, then press its button. Each sends ${S.rounds} time${S.rounds === 1 ? '' : 's'}, ${S.apartS} s apart.
          No attenuator? Choose <strong>One ID</strong> above: the radio can step its own power down instead.</p>`);
        out.push(`<div class="button-group">${P.ids.map((id, i) => `<button type="button" onclick="${NS}.start(${Number(id)}, ${Number((P.steps || [])[i])})"${can ? '' : ' disabled'}>📡 ${id} at ${Number((P.steps || [])[i])} dB</button>`).join('')}</div>`);
      } else {
        const addr = P.ids.includes(S.addr) ? S.addr : P.ids[0];
        out.push(`<div class="atp-controls">
          <label class="tdp-ctl">Address <select id="${IDP}ats-addr" onchange="${NS}.set('addr', this.value)"${dis}>${P.ids.map(id =>
            `<option value="${Number(id)}"${id === addr ? ' selected' : ''}>${Number(id)}${P.labels && P.labels[id] ? ` — ${esc(P.labels[id])}` : ''}</option>`).join('')}</select></label>
          <button type="button" onclick="${NS}.start(${Number(addr)}, null)"${can ? '' : ' disabled'}>📡 Send ${S.rounds} and check</button></div>`);
        out.push(fadeControlsHtml(addr, can, dis));
        out.push(autoHtml(addr, can, dis));
      }
      if (!busy && !S.ack) out.push('<p class="small txt-muted">Tick the licence box to send.</p>');
      runs.forEach(run => out.push(run.kind === 'fade' ? fadeRunHtml(run) : runHtml(run)));
      return wrap(out.join(''));
    }

    // The strip for the newest run (alert-send's PathAnim), or an idle one.
    function stripHtml(run, P) {
      if (typeof PathAnim === 'undefined') return '';
      const names = { rep: (P.station && P.station.name) || 'Repeater' };
      const t = now();
      if (!run) return PathAnim.html(PathAnim.stages({ now: t }), names, t);
      return PathAnim.html(PathAnim.stages(stageInput(run, t)), names, t);
    }

    function stageInput(run, t) {
      const sent = run.sends.filter(s => s.at != null);
      const ats = sent.map(s => s.at);
      const based = run.arrivals.filter(a => a && a.base.length).map(a => a.rx);
      return { sending: !!run.sending, sent: sent.length, of: run.of, now: t, waitMs: waitMs(run),
               firstAt: ats.length ? Math.min(...ats) : null, lastAt: ats.length ? Math.max(...ats) : null,
               heardAt: run.heardAt, baseAt: based.length ? Math.min(...based) : null,
               done: run.done, demo: run.demo, failed: run.halt && !sent.length };
    }

    function fadeControlsHtml(addr, can, dis) {
      const table = powerTable(S.measured);
      const rows = table.slice().reverse().map(p => `<tr><th scope="row">${esc(p.level)}</th>
          <td class="tdp-num">${fmtW(p.w)}${p.measured ? '' : ' <span class="txt-muted">(rough)</span>'}</td><td class="tdp-num">${p.dbm}</td>
          <td><input type="number" class="ats-watts" min="0" step="0.001" placeholder="${p.w}" value="${S.measured[p.level] || ''}" aria-label="Measured watts at ${escAttr(p.level)}"
            onchange="${NS}.setWatts('${p.level}', this.value)"${dis}></td></tr>`).join('');
      return `<div class="ats-fade" data-tour="fade-test">
        <p class="small"><strong>⚡ ${termHtml('Fade margin test', WORDS.fade)}</strong> — no attenuator needed: the radio sends this address at each of its seven
          power levels, strongest first, ${S.tries} time${S.tries === 1 ? '' : 's'} each, and Flood-Net reads the margin a 1 W, 5 W or 25 W station would have here off the weakest that still got through.</p>
        <div class="atp-controls">
          <label class="tdp-ctl">${termHtml('Sends at each power', WORDS.tries)} <input type="number" id="${IDP}ats-tries" min="${LIM.tries[0]}" max="${LIM.tries[1]}" value="${S.tries}" onchange="${NS}.set('tries', this.value)"${dis}></label>
          <label class="tdp-ctl">${termHtml('Station vs this radio, dB', WORDS.adj)} <input type="number" id="${IDP}ats-adj" min="-20" max="20" step="0.5" value="${S.adjDb}" onchange="${NS}.set('adjDb', this.value)"${dis}></label>
          <button type="button" onclick="${NS}.fade(${Number(addr)})"${can ? '' : ' disabled'}>⚡ Step the power down and check</button>
          ${reports() ? `<button type="button" data-tour="fade-report" onclick="${NS}.fadeReport(${Number(addr)})"${can ? '' : ' disabled'}>⚡📄 Run the test and save a ${termHtml('PDF report', RW().report)}</button>` : ''}
        </div>
        ${reports() ? FadeReport.historyHtml(reports().list(), NS) : ''}
        <details class="tdp-more"><summary>This radio's power levels${table.some(p => p.measured) ? ' (some measured)' : ''}</summary>
          <p class="small">Rough figures from the firmware's own notes; a radio can be a dB or two off them. Measure each level into a dummy load or through
            the ${typeof switchTab === 'function' ? '<button type="button" class="link-btn" onclick="switchTab(\'swr\')">SWR Meter</button>' : 'SWR meter'} and type the watts in for a figure to rely on. Kept on this device.</p>
          <div class="table-wrap" role="region" tabindex="0" aria-label="Power levels"><table class="tdp-table">
            <caption class="sr-only">The radio's power levels</caption>
            <thead><tr><th scope="col">Level</th><th scope="col" class="tdp-num">Watts</th><th scope="col" class="tdp-num">dBm</th><th scope="col">Measured, W</th></tr></thead>
            <tbody>${rows}</tbody></table></div></details>
      </div>`;
    }

    // 🔁 Send automatically: the test chosen, every so many minutes, so many
    // times; then a line a go.
    function autoHtml(addr, can, dis) {
      const A = S.auto;
      const kinds = [['plain', `📡 Send ${S.rounds} and check`], ['fade', '⚡ Fade margin test']];
      const status = A.on ? ''
        : A.note ? `<p class="small${A.noteOk ? '' : ' txt-warn'}" role="status" aria-live="polite">${esc(A.note)}</p>` : '';
      return `<div class="ats-auto" data-tour="auto-send">
        <p class="small"><strong>🔁 ${termHtml('Send automatically', WORDS.auto)}</strong> — set it going and walk away: Flood-Net runs the test above at address
          ${Number(A.on ? A.id : addr)} every so many minutes, with fresh values each time, and lists how each go went.</p>
        <div class="atp-controls">
          <label class="tdp-ctl">Test <select id="${IDP}ats-auto-kind" onchange="${NS}.set('autoKind', this.value)"${dis}>${kinds.map(([k, l]) =>
            `<option value="${k}"${k === A.kind ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          <label class="tdp-ctl">${termHtml('Minutes apart', WORDS.every)} <input type="number" id="${IDP}ats-every" min="${LIM.everyM[0]}" max="${LIM.everyM[1]}" value="${A.everyM}" onchange="${NS}.set('everyM', this.value)"${dis}></label>
          <label class="tdp-ctl">How many times <input type="number" id="${IDP}ats-times" min="${LIM.times[0]}" max="${LIM.times[1]}" value="${A.times}" onchange="${NS}.set('times', this.value)"${dis}></label>
          <button type="button" onclick="${NS}.auto(${Number(addr)})"${can ? '' : ' disabled'}>🔁 Start sending automatically</button>
        </div>
        <p class="small txt-muted">${A.times} go${A.times === 1 ? '' : 'es'}, ${A.everyM} min apart: about ${fmtSpan(Math.max(0, A.times - 1) * A.everyM)} from the first to the last.</p>
        ${status}${autoLogHtml()}</div>`;
    }

    // ── What is under way now, and its Stop button: the bar at the top of the
    // panel while anything runs. It says what is happening this moment, what
    // Stop ends, and what it cannot take back (bursts already on air).
    const fmtLeft = ms => { const t = Math.max(0, Math.ceil(ms / 1000)); return t >= 60 ? `${Math.floor(t / 60)} min ${t % 60} s` : `${t} s`; };

    function phaseText(run) {
      const sent = run.sends.filter(s => s.at != null).length;
      const test = run.kind === 'fade' ? 'Fade margin test' : 'Send and check';
      let say;
      if (run.sending) {
        const s = run.sends[run.sends.length - 1];
        say = run.note && /busy/i.test(run.note) ? 'The channel is busy — waiting for it to clear before the next burst.'
          : `Sending burst ${run.sends.length} of ${run.of}${s && s.power ? ` at ${esc(s.power)} power` : ''}.`;
      } else if (run.waiting) {
        say = `All ${sent} burst${sent === 1 ? '' : 's'} sent. ${run.demo ? 'Listening for the pretend repeater to pass them back' : 'Checking Flood-Net for them to arrive'}: ${fmtLeft(waitMs(run) - (now() - run.lastAt))} to go.`;
      } else {
        say = `${sent} of ${run.of} bursts sent; the next in under ${S.apartS} s.`;
      }
      return { test, now: say, sent, sending: !run.waiting };
    }

    function nowHtml() {
      const A = S.auto, run = S.active;
      if (!A.on && !run) return '';
      const lines = [];
      let stopLabel, stopFn, stopSays;
      if (A.on) {
        const left = A.of - A.i;
        const g = (A.goes || [])[A.i - 1];
        lines.push(A.mode === 'hops'
          ? `<strong>🪜 Testing hop by hop</strong>: address <strong>${A.i} of ${A.of}</strong> — ${Number(A.id)}${g && g.label ? `, ${esc(g.label)}` : ''}.`
          : `<strong>🔁 Sending automatically</strong> to address ${Number(A.id)}: ${A.run === 'fade' ? '⚡ fade margin test' : '📡 send and check'}, ${termHtml('go', WORDS.go)} <strong>${A.i} of ${A.of}</strong>.`);
        if (run) lines.push(`Now: ${phaseText(run).now}`);
        else if (A.nextAt) lines.push(`Now: waiting for the next go, at <strong>${esc(fmtT(A.nextAt))}</strong> (in about ${fmtLeft(A.nextAt - now())}). Nothing is on air.`);
        stopLabel = A.mode === 'hops' ? '■ Stop the hop-by-hop test' : '■ Stop the automatic sends';
        stopFn = 'stopAuto()';
        const unit = A.mode === 'hops' ? ['address', 'addresses'] : ['go', 'goes'];
        stopSays = `Stop ends ${run ? 'the send under way' : 'the wait'}${left > 0 ? ` and cancels the ${left} ${unit[left === 1 ? 0 : 1]} still to come` : ''}. Bursts already sent can still arrive.`;
      } else {
        const ph = phaseText(run);
        lines.push(`<strong>${run.kind === 'fade' ? '⚡' : '📡'} ${ph.test} under way</strong> at address ${Number(run.id)}.`);
        lines.push(`Now: ${ph.now}`);
        stopLabel = ph.sending ? '■ Stop sending' : '■ Stop checking';
        stopFn = 'stop()';
        stopSays = ph.sending ? 'Stop sends no more bursts and stops checking. Bursts already sent can still arrive.'
          : 'Nothing more will be sent; Stop only stops checking Flood-Net for arrivals.';
      }
      lines.push('<span class="small txt-muted">Keep this page open and the computer awake: closing the page or unplugging the radio also stops it.</span>');
      return `<div class="ats-now" role="status" aria-live="polite">
        <span class="ats-now-dot" aria-hidden="true"></span>
        <div class="ats-now-text">${lines.map(l => `<p>${l}</p>`).join('')}</div>
        <div class="ats-now-stop"><button type="button" class="ats-stop" onclick="${NS}.${stopFn}">${stopLabel}</button>
          <p class="small">${stopSays}</p></div></div>`;
    }

    const fmtSpan = m => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);

    function autoLogHtml() {
      const log = S.auto.log;
      if (!log.length) return '';
      const tone = { confirmed: 'txt-ok', good: 'txt-ok', partial: 'txt-warn', fair: 'txt-warn', unclear: 'txt-warn', none: 'txt-bad', poor: 'txt-bad', stopped: 'txt-muted', demo: 'txt-muted' };
      const ok = log.filter(g => g.state === 'confirmed' || g.state === 'good').length;
      const tally = log.every(g => g.state === 'demo') ? `${log.length} demo go${log.length === 1 ? '' : 'es'}: nothing goes on air, so Flood-Net is not asked.`
        : S.auto.mode === 'hops' ? `${ok} of ${log.length} address${log.length === 1 ? '' : 'es'} reached a base.`
        : `${ok} of ${log.length} go${log.length === 1 ? '' : 'es'} ${log[0].kind === 'fade' ? 'rated Good' : 'confirmed'} so far.`;
      const rows = log.map((g, i) => `<tr><th scope="row" class="tdp-num">${i + 1}</th><td>${esc(fmtT(g.started))}</td><td class="tdp-num">${Number(g.id)}</td>
          <td>${g.label ? `🪜 ${esc(g.label)}` : g.kind === 'fade' ? '⚡ Fade margin' : '📡 Send and check'}</td><td><span class="${tone[g.state] || ''}">${esc(g.text)}</span></td></tr>`).join('');
      return `<div class="table-wrap" role="region" tabindex="0" aria-label="Each go of the automatic test"><table class="tdp-table atp-table ats-auto-log">
          <caption class="sr-only">How each go of the automatic test went</caption>
          <thead><tr><th scope="col" class="tdp-num">${termHtml('Go', WORDS.go)}</th><th scope="col">Started</th><th scope="col" class="tdp-num">Address</th><th scope="col">Test</th><th scope="col">Result</th></tr></thead>
          <tbody>${rows}</tbody></table></div>
        <p class="small">${tally}
          ${typeof dlText === 'function' ? `<button type="button" class="link-btn" onclick="${NS}.saveLog()">⬇ Save the results (CSV)</button>` : ''}</p>`;
    }

    function sentCell(s) {
      return s.at != null
        ? esc(fmtT(s.at)) + (s.tx ? ` <span class="small txt-muted">${s.tx.ms} ms</span>` : '')
        : s.err ? `<span class="txt-warn">not sent: ${esc(s.err)}</span>` : '<span class="txt-muted">sending…</span>';
    }

    function notesHtml(run) {
      return `${run.demo ? '<p class="small txt-muted">Demo radio: nothing went on air, so Flood-Net is not asked.</p>' : ''}${
        run.note ? `<p class="small txt-warn">${esc(run.note)}</p>` : ''}${
        run.err ? `<p class="small txt-warn">Could not read what Flood-Net received (${esc(run.err)}). Signing in may help.</p>` : ''}`;
    }

    function straysHtml(run) {
      return run.strays.length
        ? `<p class="small txt-warn">${termHtml('Stray', WORDS.stray)} at ${run.id} since the first send: ${run.strays.slice(0, 4).map(x => `value ${x.value} at ${esc(fmtT(x.rx))}`).join(', ')}${run.strays.length > 4 ? ` and ${run.strays.length - 4} more` : ''}. Not counted — someone else may be using this address.</p>` : '';
    }

    function runHtml(run) {
      const v = verdict(run.sends, run.arrivals, now(), waitMs(run));
      const rows = run.sends.map((s, i) => {
        const a = run.arrivals[i];
        const heard = run.heard[i];
        const base = s.at == null ? '' : a && a.base.length
          ? `<strong class="txt-ok">yes</strong> ${esc(fmtT(a.rx))} <span class="small txt-muted">(${a.lagS >= 0 ? '+' : ''}${a.lagS} s) via ${esc(a.base.slice(0, 2).join(', '))}${a.rssi != null ? `, ${a.rssi} dBm` : ''}</span>`
          : a && a.local.length ? `<span class="txt-warn">${termHtml('only via a Serial Monitor', WORDS.local)}</span>` : '<span class="txt-muted">not yet</span>';
        return `<tr><th scope="row" class="tdp-num">${i + 1}</th><td class="tdp-num">${Number(s.value)}</td><td>${sentCell(s)}</td><td>${base}</td><td>${s.at == null ? '' : heard ? '<span class="txt-ok">yes</span>' : '<span class="txt-muted">—</span>'}</td></tr>`;
      }).join('');
      const say = {
        idle: run.stopped ? 'Stopped before anything was sent.' : 'Sending…',
        waiting: `Waiting for arrivals: ${v.got} of ${v.of} so far reached a base. Still checking every ${POLL / 1000} s, ${v.left} s to go.`,
        confirmed: `<strong>${termHtml('Confirmed', WORDS.confirmed)}.</strong> ${v.got} of ${v.of} sends reached a base with the values sent: ${esc(run.name)} heard the radio and passed it to a base.`,
        partial: `<strong>Partly.</strong> ${v.got} of ${v.of} sends reached a base — not enough to call it reliable. Send again, or try more power or another spot.`,
        none: `<strong>Nothing reached a base</strong> in ${S.waitS} s after the last send. Read the note above the table before taking that as a fail.`,
      }[v.state];
      const demoSay = v.state === 'idle' ? say : run.done
        ? `Demo finished: ${run.sends.filter(s => s.at != null).length} sent, ${run.heard.filter(Boolean).length} heard back from a pretend repeater. With a real radio this is where the database's answer goes.`
        : 'Demo: sending, and listening for the pretend repeater.';
      const cls = run.demo ? '' : { confirmed: 'atp-good', partial: 'atp-fair', none: 'atp-none', waiting: '', idle: '' }[v.state];
      const relayed = run.heard.some(Boolean);
      return `<div class="ats-run" id="${IDP}ats-run-${run.id}">
        <p class="small"><strong>Address ${run.id}</strong>${run.step != null ? ` at ${run.step} dB` : ''} — started ${esc(fmtT(run.started))}${run.demo ? ' on the demo radio' : ''}.</p>
        <div class="table-wrap" role="region" tabindex="0" aria-label="Sends to address ${run.id}"><table class="tdp-table atp-table">
          <thead><tr><th scope="col" class="tdp-num">${termHtml('Send', WORDS.round)}</th><th scope="col" class="tdp-num">${termHtml('Value', WORDS.value)}</th><th scope="col">Sent</th>
            <th scope="col">${termHtml('Reached a base', WORDS.base)} <span class="small txt-muted">(${termHtml('after', WORDS.lag)})</span></th><th scope="col">${termHtml('Heard back', WORDS.heard)}</th></tr></thead>
          <tbody>${rows}</tbody></table></div>
        <div class="atp-verdict ${cls}" role="status" aria-live="polite"><p>${run.demo ? demoSay : say}</p>${
          relayed ? `<p class="small">The radio heard a repeater pass ${run.sends.filter((s, i) => run.heard[i]).length === 1 ? 'one send' : 'sends'} back on its own frequency, so the repeater did hear it.</p>` : ''}${notesHtml(run)}</div>
        ${straysHtml(run)}</div>`;
    }

    // A fade-margin run: a row a power level, then the margin at 1, 5 and 25 W.
    function fadeRunHtml(run) {
      const levels = fadeLevels(run.table, run.sends, run.arrivals, run.heard);
      const over = run.done;
      const cell = (n, of, yes) => (!of ? '' : n ? `<span class="txt-ok">${yes}</span>` : '<span class="txt-muted">—</span>');
      const rows = levels.map(l => {
        const mine = run.sends.filter(s => s.power === l.level);
        const pending = mine.some(s => s.at == null && !s.err);
        const failed = mine.length && mine.every(s => s.err);
        const res = !mine.length ? '<span class="txt-muted">to come</span>'
          : pending ? '<span class="txt-muted">sending…</span>'
          : failed ? `<span class="txt-warn">not sent: ${esc(mine[0].err)}</span>`
          : l.through ? '<strong class="txt-ok">✓ through</strong>'
          : over ? '<span class="txt-bad">✗ lost</span>' : '<span class="txt-muted">waiting…</span>';
        return `<tr><th scope="row">${esc(l.level)}</th><td class="tdp-num">${fmtW(l.w)}</td><td class="tdp-num">${l.dbm}</td>
          <td class="tdp-num">${l.sent}</td><td>${cell(l.heard, l.sent, `yes ×${l.heard}`)}</td><td>${cell(l.base, l.sent, `yes ×${l.base}`)}</td><td>${res}</td></tr>`;
      }).join('');
      const margins = [1, 5, 25].map(w => fadeMargin(levels, w, run.adjDb, goodDb(), okDb()));
      const bandText = { good: 'Good', fair: 'Fair', poor: 'Poor', unclear: 'Not clear', none: 'No reading' };
      const cls = { good: 'atp-good', fair: 'atp-fair', poor: 'atp-poor', unclear: 'atp-unclear', none: 'atp-none' };
      const mtxt = m => (m.none ? 'nothing got through'
        : m.all ? `at least <strong>${m.lo} dB</strong>`
        : m.lo === m.hi ? `${m.lo} dB` : `<strong>${m.lo} to ${m.hi} dB</strong>`);
      const anyThrough = levels.some(l => l.through);
      const verdictRows = margins.map(m => `<tr${m.w === 1 ? ' class="ats-aim"' : ''}><th scope="row">${m.w} W${m.w === 1 ? ' <span class="small txt-muted">(the aim)</span>' : ''}</th>
          <td>${mtxt(m)}</td><td><span class="ats-band ${cls[m.band]}">${bandText[m.band]}</span></td></tr>`).join('');
      const one = margins[0];
      const head = over
        ? (anyThrough
          ? (one.band === 'good' ? `<strong>A 1 W station would have room to spare here</strong>: ${one.all ? 'at least' : 'about'} ${one.lo} dB of ${termHtml('fade margin', WORDS.fade)}, ${goodDb()} dB or more being Good.`
            : one.band === 'poor' || one.none ? `<strong>Too thin for 1 W.</strong> ${margins[1].band === 'good' || margins[1].band === 'fair' ? '5 W would do better — see the table.' : 'Even 5 W falls short here; look at a better spot, a higher antenna or another repeater.'}`
            : one.band === 'fair' ? `<strong>Workable at 1 W, short of Good</strong> (${goodDb()} dB). The table shows what more power buys.`
            : `<strong>Between ${one.lo} and ${one.hi} dB at 1 W</strong> — either side of Good (${goodDb()} dB), and the radio's steps are too coarse to tell which. A ${Math.max(3, Math.ceil(goodDb() - one.lo))} dB attenuator in line for a second run would settle it.`)
          : '<strong>Nothing got through at any power.</strong> Check the frequency, the address and the antenna before reading anything into it.')
        : run.stopped ? 'Stopped.' : run.waiting ? `Waiting for the last answers: ${Math.max(0, Math.ceil((waitMs(run) - (now() - run.lastAt)) / 1000))} s to go.` : 'Stepping the power down…';
      return `<div class="ats-run ats-fade-run" id="${IDP}ats-run-${run.id}">
        <p class="small"><strong>⚡ Fade margin test, address ${run.id}</strong> — started ${esc(fmtT(run.started))}${run.demo ? ' on the demo radio' : ''}; ${run.tries} send${run.tries === 1 ? '' : 's'} at each power${run.adjDb ? `; the station ${run.adjDb > 0 ? '+' : ''}${run.adjDb} dB on this radio` : ''}.</p>
        <div class="table-wrap" role="region" tabindex="0" aria-label="Each power level"><table class="tdp-table atp-table">
          <caption class="sr-only">What got through at each power level</caption>
          <thead><tr><th scope="col">${termHtml('Power', WORDS.power)}</th><th scope="col" class="tdp-num">W</th><th scope="col" class="tdp-num">dBm</th><th scope="col" class="tdp-num">Sent</th>
            <th scope="col">${termHtml('Heard back', WORDS.heard)}</th><th scope="col">${termHtml('Reached a base', WORDS.base)}</th><th scope="col">Result</th></tr></thead>
          <tbody>${rows}</tbody></table></div>
        <div class="atp-verdict ${over ? cls[one.band] : ''}" role="status" aria-live="polite"><p>${head}</p>
          ${anyThrough ? `<div class="table-wrap" role="region" tabindex="0" aria-label="Fade margin by transmitter power"><table class="tdp-table ats-margins">
            <caption class="sr-only">The fade margin a station of each power would have here</caption>
            <thead><tr><th scope="col">A station of</th><th scope="col">${termHtml('Fade margin', WORDS.fade)}</th><th scope="col">${termHtml('Rated', WORDS.band)}</th></tr></thead>
            <tbody>${verdictRows}</tbody></table></div>` : ''}
          ${over && margins.some(m => m.mixed) ? '<p class="small txt-warn">A weaker level got through after a stronger one was lost: a fade, or someone else on the channel. Run it again before trusting the edge.</p>' : ''}
          ${notesHtml(run)}
          ${over && run.recId && reports() ? `<p class="small">${run.report && run.pdf ? `📄 Saved the report as <strong>${esc(run.pdf)}</strong>. ` : ''}<button type="button" class="link-btn" onclick="${NS}.reportPdf('${escAttr(run.recId)}')">📄 ${run.report && run.pdf ? 'Save it again' : 'Save this test as a PDF report'}</button></p>` : ''}</div>
        ${straysHtml(run)}</div>`;
    }

    function wordsHtml() {
      return `<details class="tdp-more"><summary>What the words in Send from the radio mean</summary>
        ${typeof PathAnim !== 'undefined' ? PathAnim.keyHtml() : ''}
        <dl class="tds-words small">${GLOSSARY.map(([k, l]) => `<dt>${esc(l)}</dt><dd>${esc(WORDS[k])}</dd>`).join('')}${
          reports() ? [['report', 'PDF report'], ['kept', 'Past fade margin tests'], ['result', 'Pass / Marginal / Fail']].map(([k, l]) => `<dt>${esc(l)}</dt><dd>${esc(RW()[k])}</dd>`).join('') : ''}</dl></details>`;
    }

    // ── actions ──────────────────────────────────────────────────────────────

    function set(k, v) {
      if (k === 'ack') S.ack = !!v;
      else if (k === 'radio') S.radio = String(v || '');
      else if (k === 'addr') S.addr = Number(v);
      else if (k === 'value') { const n = Number(v); S.value = String(v ?? '').trim() === '' || !Number.isInteger(n) ? '' : Math.max(0, Math.min(2047, n)); }
      else if (k === 'adjDb') { const n = Number(v); S.adjDb = Number.isFinite(n) ? Math.max(-20, Math.min(20, n)) : 0; }
      else if (k === 'autoKind') S.auto.kind = v === 'fade' ? 'fade' : 'plain';
      else if (k === 'everyM' || k === 'times') S.auto[k] = clamp(v, LIM[k]);
      else if (LIM[k]) S[k] = clamp(v, LIM[k]);
      repaint();
    }

    function setWatts(level, v) {
      const n = Number(v);
      if (n > 0 && n < 100) S.measured[level] = n; else delete S.measured[level];
      saveMeasured();
      repaint();
    }

    // Send one burst, riding out a busy channel or the radio's 2 s gap.
    async function sendOne(rid, id, value, run, opts) {
      for (let k = 0; k < RETRIES; k++) {
        try {
          return await env.transmit(rid, id, value, opts);
        } catch (e) {
          if ((e.reason === 'BUSY' || e.reason === 'WAIT') && !run.stopped && k < RETRIES - 1) {
            run.note = e.reason === 'BUSY' ? 'The channel is busy — waiting for it to clear before sending.' : '';
            repaint();
            await sleep(RETRY_MS, run);
            continue;
          }
          throw e;
        }
      }
      throw Object.assign(new Error('the channel stayed busy'), { reason: 'BUSY' });
    }

    function isOver(run) {
      if (run.kind === 'fade') {
        const sent = run.sends.filter(s => s.at != null);
        if (!sent.length) return true;
        const all = run.sends.every((s, i) => s.at == null || run.heard[i] || (run.arrivals[i] && run.arrivals[i].base.length));
        return all || now() - run.lastAt >= waitMs(run);
      }
      return verdict(run.sends, run.arrivals, now(), waitMs(run)).state !== 'waiting';
    }

    async function poll(run) {
      const sent = run.sends.filter(s => s.at != null);
      run.heard = run.sends.map(s => {
        if (s.at == null) return false;
        const h = env.heard ? env.heard(run.radio, s.id, s.value, s.at) : [];
        if (h.length) {
          const t = Math.min(...h.map(d => Number(d.t) || now()));
          if (run.heardAt == null || t < run.heardAt) run.heardAt = t;
        }
        return h.length > 0;
      });
      if (sent.length && !run.demo && env.select) {
        try {
          const rows = await env.select(queryPath([run.id], Math.min(...sent.map(s => s.at)) - SKEW_MS, now()));
          run.arrivals = match(rows, run.sends, run.floor);
          run.strays = strays(rows, run.sends);
          run.err = '';
        } catch (e) {
          run.err = String((e && e.message) || e).slice(0, 80);
        }
      }
      // Every send made and the answer in, or the wait over: the run is done.
      if (run.waiting && !run.done && isOver(run)) finish(run);
      else repaint();
    }

    function finish(run) {
      if (run.done) { repaint(); return; }
      clearInterval(run.timer);
      run.timer = 0;
      run.done = true;
      run.sending = false;
      if (S.active === run) S.active = null;
      if (run.kind === 'fade' && reports() && run.sends.some(s => s.at != null)) {
        const rec = fadeSnapshot(run, { good: goodDb(), ok: okDb(), where: env.where || 'Path test planner', finished: now() });
        reports().add(rec);
        run.recId = rec.id;
        if (run.report) {
          FadeReport.download(rec, WORDS).then(name => { run.pdf = name; if (typeof announce === 'function') announce(`Fade margin report saved: ${name}.`); repaint(); })
            .catch(e => { run.note = `Could not make the PDF report (${String((e && e.message) || e).slice(0, 60)}). Try the button below.`; repaint(); });
        }
      }
      if (run.resolveOver) run.resolveOver();
      if (typeof announce === 'function' && !run.demo) {
        if (run.kind === 'fade') {
          const m = fadeMargin(fadeLevels(run.table, run.sends, run.arrivals, run.heard), 1, run.adjDb, goodDb(), okDb());
          announce(m.none ? `Fade margin test at ${run.id}: nothing got through.` : `Fade margin test at ${run.id}: at 1 W, ${m.all ? 'at least ' : ''}${m.lo} dB.`);
        } else {
          const v = verdict(run.sends, run.arrivals, now(), waitMs(run));
          announce(v.state === 'confirmed' ? `Address ${run.id}: confirmed, ${v.got} of ${v.of} reached a base.`
            : v.state === 'idle' ? `Address ${run.id}: nothing sent.` : `Address ${run.id}: ${v.got} of ${v.of} reached a base.`);
        }
      }
      repaint();
    }

    // A new run at an address: one plain (step: the attenuator's dB, or null)
    // or a fade-margin run (fade: true).
    function begin(id, step, fade, byAuto) {
      const P = env.plan ? env.plan() : null;
      const R = chosenRadio();
      if (S.active || (S.auto.on && !byAuto) || !S.ack || !R || !P || !(P.ids || []).includes(Number(id))) return null;
      if (!P.locked && env.lock) env.lock();               // keep the addresses, start the planner's clock
      const prev = S.runs[id];
      if (prev && prev.timer) clearInterval(prev.timer);
      const run = S.runs[id] = { id: Number(id), step: step == null ? null : Number(step), radio: R.id, demo: !!R.demo, kind: fade ? 'fade' : 'plain',
        name: (P.station && P.station.name) || 'the repeater', started: now(), avoid: prev ? prev.sends.map(s => s.value) : [],
        floor: prev ? Math.max(0, prev.floor || 0, ...(prev.arrivals || []).filter(Boolean).map(a => a.rx || 0)) : 0,
        sends: [], arrivals: [], heard: [], strays: [], heardAt: null, lastAt: null, of: 0, sending: false,
        stopped: false, halt: false, waiting: false, done: false, note: '', err: '', timer: 0,
        radioInfo: { name: R.name || '', freqMhz: R.freqMhz || '', fw: R.fw || '', battV: R.battV || null } };
      run.over = new Promise(res => { run.resolveOver = res; });
      S.active = run;
      run.timer = setInterval(() => poll(run), POLL);
      return run;
    }

    // Send the bursts in `plan` ([{ value, power }]), apart, then wait for answers.
    async function sendAll(run, plan) {
      run.of = plan.length;
      for (let i = 0; i < plan.length && !run.stopped && !run.halt; i++) {
        if (i) await sleep(S.apartS * 1000, run);
        if (run.stopped) break;
        const s = { id: run.id, value: plan[i].value, power: plan[i].power || null, at: null, tx: null, err: '' };
        run.sends.push(s);
        run.arrivals.push(null); run.heard.push(false);
        run.sending = true;
        repaint();
        try {
          s.tx = await sendOne(run.radio, run.id, s.value, run, plan[i].power ? { power: plan[i].power } : undefined);
          s.at = now() - (Number(s.tx.ms) || 0);            // the reply comes once the burst is over
          run.lastAt = s.at;
          run.note = '';
        } catch (e) {
          s.err = e.reason || String((e && e.message) || e).slice(0, 60);
          if (e.tx) {                                        // it went out, but not as asked: it can still arrive
            s.tx = e.tx;
            s.at = now() - (Number(e.tx.ms) || 0);
            run.lastAt = s.at;
          }
          if (e.reason !== 'BUSY') {
            // The radio will refuse the rest too. What did go out can still arrive.
            run.note = (plan[i].power && e.reason === 'ARGS' ? STOPS.PWR : STOPS[e.reason]) || String((e && e.message) || e);
            run.halt = true;
          }
        }
        run.sending = false;
        repaint();
      }
      if (run.stopped) return;                               // stop() has finished it
      run.waiting = true;
      if (!run.sends.some(s => s.at != null)) { finish(run); return; }
      poll(run);
    }

    async function start(id, step, byAuto) {
      const run = begin(id, step, false, byAuto);
      if (!run) return null;
      const values = S.value === '' || byAuto ? pickValues(S.rounds, Math.random, run.avoid) : countUp(S.value, S.rounds);
      await sendAll(run, values.map(value => ({ value })));
      return run;
    }

    // The fade-margin test: every level, strongest first, S.tries sends each.
    async function fade(id, byAuto, report) {
      const run = begin(id, null, true, byAuto);
      if (!run) return null;
      run.report = !!report;
      run.table = powerTable(S.measured);
      run.tries = S.tries;
      run.adjDb = S.adjDb;
      const levels = run.table.slice().reverse();
      const values = pickValues(levels.length * S.tries, Math.random, run.avoid);
      await sendAll(run, values.map((value, i) => ({ value, power: levels[Math.floor(i / S.tries)].level })));
      return run;
    }

    // ⚡📄 The whole fade-margin test, then its PDF report.
    function fadeReport(id) { return fade(id, false, true); }

    // 📄 A kept test as a PDF; '' / an id to forget one, or all.
    function reportPdf(id) {
      const r = reports(), rec = r && r.get(String(id));
      if (!rec) return Promise.resolve(null);
      return FadeReport.download(rec, WORDS);
    }
    async function reportForget(id) {
      const r = reports();
      if (!r) return;
      if (id) r.remove(String(id));
      else {
        const go = typeof confirmDialog !== 'function' || await confirmDialog({
          title: 'Forget every fade margin test kept on this device?',
          message: 'The saved reports are removed from this device. A PDF you already downloaded is not touched.',
          confirm: 'Forget them all', danger: true });
        if (!go) return;
        r.clear();
      }
      repaint();
    }

    function stop() {
      const run = S.active;
      if (!run) return;
      run.stopped = true;
      if (!run.note) run.note = env.stopNote || 'Stopped. Sends already made can still arrive: press Check Flood-Net above to look again.';
      finish(run);
    }

    // 🔁 Send automatically: the chosen test at one address, S.auto.times
    // goes, each starting S.auto.everyM after the last started (or as soon as
    // the last is over, when it ran longer). A go the radio refuses outright
    // (not in its app, a flat battery, unplugged) ends the lot: the next would
    // be refused too. A busy channel only costs that go.
    // Goes in turn: [{ id, kind, label }], each starting everyMs after the
    // last began (0: as soon as it is over). A go the radio refuses outright
    // (not in its app, a flat battery, unplugged) ends the lot: the next
    // would be refused too. A busy channel only costs that go.
    //   mode 'auto': 🔁 one address, again and again; 'hops': 🪜 one address
    //   a hop, once each (serial-send.js's station test).
    async function runGoes(goes, everyMs, mode) {
      const A = S.auto;
      if (A.on || S.active || !S.ack || !chosenRadio() || !goes.length) return;
      const P = env.plan ? env.plan() : null;
      if (!P || !goes.every(g => (P.ids || []).includes(Number(g.id)))) return;
      Object.assign(A, { on: true, mode, goes, id: Number(goes[0].id), i: 0, of: goes.length, nextAt: null, log: [], note: '', noteOk: false, run: goes[0].kind });
      const guard = { get stopped() { return !A.on; } };
      const what = mode === 'hops' ? 'The hop-by-hop test' : 'The automatic sends';
      repaint();
      let lastStart = 0;
      for (let i = 0; i < A.of && A.on; i++) {
        if (i && everyMs > 0) {
          A.nextAt = nextGoAt(lastStart, everyMs, now());
          repaint();
          while (A.on && now() < A.nextAt) { await sleep(Math.min(5000, A.nextAt - now()), guard); repaint(); }
          if (!A.on) break;
        }
        const g = goes[i];
        A.i = i + 1; A.nextAt = null; A.id = Number(g.id); A.run = g.kind;
        lastStart = now();
        const run = g.kind === 'fade' ? await fade(g.id, true) : await start(g.id, null, true);
        if (!run) { A.note = `${what} stopped: the radio is no longer there to send from.`; break; }
        await run.over;
        A.log.push(Object.assign({ id: run.id, kind: run.kind, started: run.started, label: g.label || '' }, goSummary(run, now(), waitMs(run), goodDb(), okDb())));
        if (run.halt) { A.note = `${what} stopped after go ${A.i}: ${run.note || 'the radio refused to send.'}`; break; }
        repaint();
      }
      const was = A.on;
      A.on = false; A.nextAt = null;
      if (was && !A.note) {
        A.note = mode === 'hops' ? `Done: ${A.log.length} address${A.log.length === 1 ? '' : 'es'} tested, one a hop.`
          : `Done: ${A.log.length} go${A.log.length === 1 ? '' : 'es'} at address ${A.id}.`;
        A.noteOk = true;
      }
      if (typeof announce === 'function') announce(A.note || `${what} stopped.`);
      repaint();
    }

    // 🔁 Send automatically: the chosen test at one address, S.auto.times
    // goes, each starting S.auto.everyM after the last started (or as soon as
    // the last is over, when it ran longer).
    function auto(id) {
      const A = S.auto;
      return runGoes(Array.from({ length: A.times }, () => ({ id: Number(id), kind: A.kind })), A.everyM * 60000, 'auto');
    }

    // 🪜 Hop by hop: a send-and-check at each address in turn, straight after
    // one another — items: [{ id, label }].
    function hops(items) {
      return runGoes((items || []).map(x => ({ id: Number(x.id), kind: 'plain', label: String(x.label || '') })), 0, 'hops');
    }

    function stopAuto() {
      const A = S.auto;
      if (!A.on) return;
      A.on = false;
      A.note = `Stopped at ${fmtT(now())} after ${A.log.length} go${A.log.length === 1 ? '' : 'es'}: nothing more will be sent. Sends already made can still arrive.`;
      if (S.active) stop();
      repaint();
    }

    // The results table as a file, one row a go.
    function saveLog() {
      if (typeof dlText !== 'function' || !S.auto.log.length) return;
      const q = v => `"${String(v).replace(/"/g, '""')}"`;
      const lines = ['go,started,address,test,result'].concat(S.auto.log.map((g, i) =>
        [i + 1, new Date(g.started).toISOString(), g.id, g.kind === 'fade' ? 'fade margin' : 'send and check', q(g.text)].join(',')));
      dlText(`floodnet-auto-sends-${new Date(now()).toISOString().slice(0, 10)}.csv`, lines.join('\n') + '\n');
    }

    return { panelHtml, set, setWatts, start, fade, fadeReport, reportPdf, reportForget, stop, auto, hops, stopAuto, saveLog, state: S };
  }

  // ── 3. the live panel ──────────────────────────────────────────────────────
  // The real radio and database, for any panel that sends for real: the
  // planner's below, and the Serial Monitor's (serial-send.js), which adds its
  // own ns, plan and repaint.
  function liveEnv(over) {
    return Object.assign({
      storeKey: 'mn-qs-power',
      reportKey: 'mn-fade-reports',
      radios: () => (typeof SerialRadio !== 'undefined' && SerialRadio.radios ? SerialRadio.radios() : []),
      transmit: (rid, id, value, opts) => SerialRadio.transmit(rid, id, value, opts),
      heard: (rid, id, value, since) => (typeof SerialRadio !== 'undefined' && SerialRadio.heard ? SerialRadio.heard(rid, id, value, since) : []),
      select: q => (typeof dbSelect === 'function' ? dbSelect(q) : Promise.resolve([])),
    }, over || {});
  }

  const live = make(liveEnv({
    ns: 'AlertSend',
    where: 'Path test planner',
    plan: () => (typeof AlertTest !== 'undefined' ? AlertTest.current() : null),
    lock: () => { if (typeof AlertTest !== 'undefined' && AlertTest.lock) AlertTest.lock(); },
    repaint: () => { if (typeof AlertTest !== 'undefined' && AlertTest.repaint) AlertTest.repaint(); },
    noRadioHtml: S => `<p class="small">Plug a UV-K5 V3 or UV-K1 running the ALERT receiver firmware into this computer and connect it on the Serial Monitor tab.
        Flood-Net can then send these addresses itself and check each one arrived, ${S.rounds} times over with values it picks.</p>
        <div class="button-group"><button type="button" onclick="typeof switchTab === 'function' && switchTab('serial')">Open the Serial Monitor</button></div>`,
    otherHtml: () => `<p class="small ats-other">No radio to hand, or new to this? <button type="button" class="link-btn" data-tour="to-sim"
        onclick="typeof switchTab === 'function' && switchTab('qsim')">📻 Try it on the Quansheng path test simulator</button> — the same panel, a pretend radio, repeater and base.</p>`,
  }));

  return Object.assign({ WORDS, make, liveEnv,
    // Pure, for the tests.
    pickValues, countUp, match, strays, verdict, queryPath, powerTable, fadeLevels, fadeMargin, fadeHeadline, fadeSnapshot, nextGoAt, goSummary, SKEW_MS }, live);
})();
if (typeof window !== 'undefined') window.AlertSend = AlertSend;
