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
// The pure parts (pickValues, match, strays, verdict, queryPath) take plain
// values, for test/alert-test.mjs.
//
// Exposes: AlertSend.
// Requires at call time: core.js (esc, escAttr, termHtml, announce),
// datastore.js (dbSelect), serial-radio.js (SerialRadio), app.js (switchTab),
// alert-test.js (AlertTest, for the repaint and the lock).

const AlertSend = (function () {
  const POLL_MS = 5000;
  const SKEW_MS = 120000;           // a value is matched from this long before its send
  const RETRY_MS = 3000, RETRIES = 10;   // BUSY / WAIT: try again, for up to 30 s
  const V_MIN = 1, V_MAX = 2046;
  const DEMO_WAIT_MS = 8000;        // the demo radio's simulated relay comes 3.5–5.5 s after a send    // 0 and 2047 (full scale) mean something to people reading them
  const LIMITS = { rounds: [1, 10, 3], apartS: [5, 300, 20], waitS: [30, 900, 120] };

  const WORDS = {
    send: 'Flood-Net has the radio on the Serial Monitor send the test address itself, one burst at a time, the way a field station sends a reading.',
    value: 'A number from 1 to 2046 that Flood-Net picks at random for each send. A reading only counts as yours when it has your address and that exact value, so an old message or someone else\'s cannot pass for one of yours.',
    round: 'One burst from the radio, with its own value. Several, a while apart, show the path works more than once and not by luck.',
    base: 'Flood-Net received the address with that value through a base station after the send: the repeater heard the radio and a base heard the repeater.',
    lag: 'How long after the send Flood-Net received it: the repeater\'s delay, any further hops and the base station\'s upload. Rough to a few seconds, as this computer\'s clock and the database\'s can differ.',
    heard: 'The radio decoded the address and value after sending them. It does not hear itself, so this is a repeater passing the burst back on the frequency the radio listens on.',
    local: 'A copy that reached Flood-Net through a Serial Monitor (this radio, most likely, hearing the repeater) rather than a base station. It shows the repeater passed it on, not that a base heard it.',
    stray: 'A reading at a test address with a value Flood-Net did not send. It is not counted: someone else may be using the address, or it is an older message.',
    confirmed: 'At least two sends (or the only one, if one was asked for) reached a base with the values that were sent.',
    licence: 'Sending on a network\'s frequency needs a radio licence that covers it, and the network operator\'s OK. The radio sends on the frequency it is listening on.',
  };
  const GLOSSARY = [['send', 'Send from the radio'], ['value', 'Value'], ['round', 'Send (round)'], ['base', 'Reached a base'], ['lag', 'After'],
                    ['heard', 'Heard back'], ['local', 'Via a Serial Monitor'], ['stray', 'Stray'], ['confirmed', 'Confirmed'], ['licence', 'Licence']];

  // What to do about each refusal that ends a run (the radio's reasons, §7.2).
  const STOPS = {
    UNKNOWN: 'This radio\'s firmware has no TX command yet. Update it with the installer at cdomotor-g.github.io/quansheng_alert_ALL (any build from 29 Nov 2026 on), then try again.',
    NOTINAPP: 'The radio is not in its ALERT app. Open the app on the radio, then try again.',
    LOCKED: 'The radio will not transmit on this frequency: its own transmit rules (the F LOCK setting) refuse it, or the channel is not FM.',
    BATT: 'The radio\'s battery is too low to transmit. Charge it, then try again.',
    RANGE: 'The radio refused the address or value as out of range.',
    ARGS: 'The radio did not understand the command — is its firmware current?',
  };

  // ── 1. pure ────────────────────────────────────────────────────────────────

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

  const isLocal = p => /^serial-monitor\//.test(String(p || ''));
  const when = r => Date.parse(r.received_at || r.reading_ts || '');

  // Database rows → each send's arrival, or null. `sends`: [{ id, value, at }],
  // at = when the burst went out (ms), null for one that was never sent.
  function match(rows, sends) {
    return sends.map(s => {
      if (!s || s.at == null) return null;
      const mine = (rows || []).filter(r => Number(r.alert_id) === Number(s.id) && Number(r.value_raw) === Number(s.value)
        && when(r) >= s.at - SKEW_MS);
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

  // ── 2. state ───────────────────────────────────────────────────────────────
  // ack: ticked for this page load only — a licence is not a preference.
  const S = { ack: false, radio: '', addr: null, rounds: LIMITS.rounds[2], apartS: LIMITS.apartS[2], waitS: LIMITS.waitS[2], runs: {}, active: null };

  const clamp = (v, [lo, hi, def]) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def; };
  const fmtT = t => { const d = new Date(t); return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''; };
  const radioList = () => (typeof SerialRadio !== 'undefined' && SerialRadio.radios ? SerialRadio.radios() : []);
  function chosenRadio() {
    const list = radioList();
    return list.find(r => r.id === S.radio) || list[0] || null;
  }
  function repaint() { if (typeof AlertTest !== 'undefined' && AlertTest.repaint) AlertTest.repaint(); }
  function sleep(ms, run) {
    return new Promise(res => {
      const end = Date.now() + ms;
      const tick = () => (run.stopped || Date.now() >= end ? res() : setTimeout(tick, Math.min(250, end - Date.now())));
      tick();
    });
  }

  // ── 3. the panel ───────────────────────────────────────────────────────────

  // P: AlertTest.current() — the plan the card is showing.
  function panelHtml(P) {
    if (!P || !P.station || !P.ids || !P.ids.length) return '';
    const head = `<h3 class="atp-h" id="atp-send-h">📡 ${termHtml('Send from the radio', WORDS.send)}</h3>`;
    const wrap = body => `<section class="panel atp-send" aria-labelledby="atp-send-h">${head}${body}${wordsHtml()}</section>`;
    if (P.proto !== 'alert') return wrap('<p class="small txt-muted">The radio sends legacy ALERT only. Send ALERT2 test IDs from the station\'s own logger.</p>');
    const list = radioList();
    if (!list.length) {
      return wrap(`<p class="small">Plug a UV-K5 V3 or UV-K1 running the ALERT receiver firmware into this computer and connect it on the Serial Monitor tab.
        Flood-Net can then send these addresses itself and check each one arrived, ${S.rounds} times over with values it picks.</p>
        <div class="button-group"><button type="button" onclick="typeof switchTab === 'function' && switchTab('serial')">Open the Serial Monitor</button></div>`);
    }
    const R = chosenRadio();
    S.radio = R.id;
    const busy = !!S.active;
    const out = [];
    const freq = R.freqMhz ? `<strong>${esc(R.freqMhz)} MHz</strong>` : 'the frequency it listens on';
    out.push(list.length > 1
      ? `<label class="tdp-ctl">Radio <select id="ats-radio" onchange="AlertSend.set('radio', this.value)"${busy ? ' disabled' : ''}>${list.map(r =>
          `<option value="${escAttr(r.id)}"${r.id === R.id ? ' selected' : ''}>${esc(r.name)}${r.demo ? ' (demo)' : ''}</option>`).join('')}</select></label>`
      : '');
    out.push(`<p class="small">${esc(R.name)} sends on ${freq}, the frequency it listens on.
      Check that is ${esc(P.station.name)}'s input frequency before you send.${R.demo ? ' <strong>This is the demo radio:</strong> nothing really goes on air, so nothing reaches Flood-Net.' : ''}</p>`);
    if (P.fallback) out.push(`<p class="small txt-warn">These addresses are also passed on by other repeaters (named in the table above), so an arrival may have come through them.</p>`);
    out.push(`<div class="atp-controls">
        <label class="tdp-ctl">${termHtml('Sends', WORDS.round)} <input type="number" id="ats-rounds" min="${LIMITS.rounds[0]}" max="${LIMITS.rounds[1]}" value="${S.rounds}" onchange="AlertSend.set('rounds', this.value)"${busy ? ' disabled' : ''}></label>
        <label class="tdp-ctl">Seconds apart <input type="number" id="ats-apart" min="${LIMITS.apartS[0]}" max="${LIMITS.apartS[1]}" value="${S.apartS}" onchange="AlertSend.set('apartS', this.value)"${busy ? ' disabled' : ''}></label>
        <label class="tdp-ctl">Wait for arrivals, s <input type="number" id="ats-wait" min="${LIMITS.waitS[0]}" max="${LIMITS.waitS[1]}" value="${S.waitS}" onchange="AlertSend.set('waitS', this.value)"${busy ? ' disabled' : ''}></label>
      </div>`);
    out.push(`<label class="small ats-ack"><input type="checkbox" id="ats-ack" ${S.ack ? 'checked' : ''} onchange="AlertSend.set('ack', this.checked)"${busy ? ' disabled' : ''}>
      I hold a ${termHtml('licence', WORDS.licence)} that covers sending on this frequency, and the network's OK to send test readings.</label>`);
    const can = S.ack && !busy;
    if (P.mode === 'steps') {
      out.push(`<p class="small">Put the attenuator for each step in line, then press its button. Each sends ${S.rounds} time${S.rounds === 1 ? '' : 's'}, ${S.apartS} s apart.</p>`);
      out.push(`<div class="button-group">${P.ids.map((id, i) => `<button type="button" onclick="AlertSend.start(${Number(id)}, ${Number((P.steps || [])[i])})"${can ? '' : ' disabled'}>📡 ${id} at ${Number((P.steps || [])[i])} dB</button>`).join('')}</div>`);
    } else {
      const addr = P.ids.includes(S.addr) ? S.addr : P.ids[0];
      out.push(`<div class="atp-controls">
        <label class="tdp-ctl">Address <select id="ats-addr" onchange="AlertSend.set('addr', this.value)"${busy ? ' disabled' : ''}>${P.ids.map(id =>
          `<option value="${Number(id)}"${id === addr ? ' selected' : ''}>${Number(id)}</option>`).join('')}</select></label>
        <button type="button" onclick="AlertSend.start(${Number(addr)}, null)"${can ? '' : ' disabled'}>📡 Send ${S.rounds} and check</button></div>`);
    }
    if (busy) out.push(`<div class="button-group"><button type="button" onclick="AlertSend.stop()">■ ${S.active.waiting ? 'Stop checking' : 'Stop sending'}</button></div>`);
    else if (!S.ack) out.push('<p class="small txt-muted">Tick the licence box to send.</p>');
    const runs = Object.values(S.runs).filter(r => P.ids.includes(r.id)).sort((a, b) => b.started - a.started);
    runs.forEach(run => out.push(runHtml(run)));
    return wrap(out.join(''));
  }

  function runHtml(run) {
    const v = verdict(run.sends, run.arrivals, Date.now(), run.demo ? DEMO_WAIT_MS : S.waitS * 1000);
    const rows = run.sends.map((s, i) => {
      const a = run.arrivals[i];
      const heard = run.heard[i];
      const sent = s.at != null
        ? esc(fmtT(s.at)) + (s.tx ? ` <span class="small txt-muted">${s.tx.ms} ms</span>` : '')
        : s.err ? `<span class="txt-warn">not sent: ${esc(s.err)}</span>` : '<span class="txt-muted">sending…</span>';
      const base = s.at == null ? '' : a && a.base.length
        ? `<strong class="txt-ok">yes</strong> ${esc(fmtT(a.rx))} <span class="small txt-muted">(${a.lagS >= 0 ? '+' : ''}${a.lagS} s) via ${esc(a.base.slice(0, 2).join(', '))}${a.rssi != null ? `, ${a.rssi} dBm` : ''}</span>`
        : a && a.local.length ? `<span class="txt-warn">${termHtml('only via a Serial Monitor', WORDS.local)}</span>` : '<span class="txt-muted">not yet</span>';
      return `<tr><th scope="row" class="tdp-num">${i + 1}</th><td class="tdp-num">${Number(s.value)}</td><td>${sent}</td><td>${base}</td><td>${s.at == null ? '' : heard ? '<span class="txt-ok">yes</span>' : '<span class="txt-muted">—</span>'}</td></tr>`;
    }).join('');
    const say = {
      idle: run.stopped ? 'Stopped before anything was sent.' : 'Sending…',
      waiting: `Waiting for arrivals: ${v.got} of ${v.of} so far reached a base. Still checking every ${POLL_MS / 1000} s, ${v.left} s to go.`,
      confirmed: `<strong>${termHtml('Confirmed', WORDS.confirmed)}.</strong> ${v.got} of ${v.of} sends reached a base with the values sent: ${esc(run.name)} heard the radio and passed it to a base.`,
      partial: `<strong>Partly.</strong> ${v.got} of ${v.of} sends reached a base — not enough to call it reliable. Send again, or try more power or another spot.`,
      none: `<strong>Nothing reached a base</strong> in ${S.waitS} s after the last send. Read the note above the table before taking that as a fail.`,
    }[v.state];
    const demoSay = v.state === 'idle' ? say : run.done
      ? `Demo finished: ${run.sends.filter(s => s.at != null).length} sent, ${run.heard.filter(Boolean).length} heard back from a pretend repeater. With a real radio this is where the database's answer goes.`
      : 'Demo: sending, and listening for the pretend repeater.';
    const cls = run.demo ? '' : { confirmed: 'atp-good', partial: 'atp-fair', none: 'atp-none', waiting: '', idle: '' }[v.state];
    const relayed = run.heard.some(Boolean);
    const str = run.strays.length
      ? `<p class="small txt-warn">${termHtml('Stray', WORDS.stray)} at ${run.id} since the first send: ${run.strays.slice(0, 4).map(x => `value ${x.value} at ${esc(fmtT(x.rx))}`).join(', ')}${run.strays.length > 4 ? ` and ${run.strays.length - 4} more` : ''}. Not counted — someone else may be using this address.</p>` : '';
    return `<div class="ats-run" id="ats-run-${run.id}">
      <p class="small"><strong>Address ${run.id}</strong>${run.step != null ? ` at ${run.step} dB` : ''} — started ${esc(fmtT(run.started))}${run.demo ? ' on the demo radio' : ''}.</p>
      <div class="table-wrap" role="region" tabindex="0" aria-label="Sends to address ${run.id}"><table class="tdp-table atp-table">
        <thead><tr><th scope="col" class="tdp-num">${termHtml('Send', WORDS.round)}</th><th scope="col" class="tdp-num">${termHtml('Value', WORDS.value)}</th><th scope="col">Sent</th>
          <th scope="col">${termHtml('Reached a base', WORDS.base)} <span class="small txt-muted">(${termHtml('after', WORDS.lag)})</span></th><th scope="col">${termHtml('Heard back', WORDS.heard)}</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <div class="atp-verdict ${cls}" role="status" aria-live="polite"><p>${run.demo ? demoSay : say}</p>${
        relayed ? `<p class="small">The radio heard a repeater pass ${run.sends.filter((s, i) => run.heard[i]).length === 1 ? 'one send' : 'sends'} back on its own frequency, so the repeater did hear it.</p>` : ''}${
        run.demo ? '<p class="small txt-muted">Demo radio: nothing went on air, so Flood-Net is not asked.</p>' : ''}${
        run.note ? `<p class="small txt-warn">${esc(run.note)}</p>` : ''}${
        run.err ? `<p class="small txt-warn">Could not read what Flood-Net received (${esc(run.err)}). Signing in may help.</p>` : ''}</div>
      ${str}</div>`;
  }

  function wordsHtml() {
    return `<details class="tdp-more"><summary>What the words in Send from the radio mean</summary>
      <dl class="tds-words small">${GLOSSARY.map(([k, l]) => `<dt>${esc(l)}</dt><dd>${esc(WORDS[k])}</dd>`).join('')}</dl></details>`;
  }

  // ── 4. actions ─────────────────────────────────────────────────────────────

  function set(k, v) {
    if (k === 'ack') S.ack = !!v;
    else if (k === 'radio') S.radio = String(v || '');
    else if (k === 'addr') S.addr = Number(v);
    else if (LIMITS[k]) S[k] = clamp(v, LIMITS[k]);
    repaint();
  }

  // Send one burst, riding out a busy channel or the radio's 2 s gap.
  async function sendOne(rid, id, value, run) {
    for (let k = 0; k < RETRIES; k++) {
      try {
        return await SerialRadio.transmit(rid, id, value);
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

  async function poll(run) {
    const sent = run.sends.filter(s => s.at != null);
    run.heard = run.sends.map(s => s.at != null && SerialRadio.heard(run.radio, s.id, s.value, s.at).length > 0);
    if (sent.length && !run.demo && typeof dbSelect === 'function') {
      try {
        const rows = await dbSelect(queryPath([run.id], Math.min(...sent.map(s => s.at)) - SKEW_MS, Date.now()));
        run.arrivals = match(rows, run.sends);
        run.strays = strays(rows, run.sends);
        run.err = '';
      } catch (e) {
        run.err = String((e && e.message) || e).slice(0, 80);
      }
    }
    // Every send made and the answer in, or the wait over: the run is done.
    // A demo run waits only for the demo's simulated relay.
    if (run.waiting && !run.done && verdict(run.sends, run.arrivals, Date.now(), run.demo ? DEMO_WAIT_MS : S.waitS * 1000).state !== 'waiting') finish(run);
    else repaint();
  }

  function finish(run) {
    if (run.done) { repaint(); return; }
    clearInterval(run.timer);
    run.timer = 0;
    run.done = true;
    if (S.active === run) S.active = null;
    const v = verdict(run.sends, run.arrivals, Date.now(), run.demo ? DEMO_WAIT_MS : S.waitS * 1000);
    if (typeof announce === 'function' && !run.demo) {
      announce(v.state === 'confirmed' ? `Address ${run.id}: confirmed, ${v.got} of ${v.of} reached a base.`
        : v.state === 'idle' ? `Address ${run.id}: nothing sent.` : `Address ${run.id}: ${v.got} of ${v.of} reached a base.`);
    }
    repaint();
  }

  async function start(id, step) {
    const P = typeof AlertTest !== 'undefined' ? AlertTest.current() : null;
    const R = chosenRadio();
    if (S.active || !S.ack || !R || !P || !(P.ids || []).includes(Number(id))) return;
    if (!P.locked && AlertTest.lock) AlertTest.lock();       // keep the addresses, start the planner's clock
    const prev = S.runs[id];
    if (prev && prev.timer) clearInterval(prev.timer);
    const avoid = prev ? prev.sends.map(s => s.value) : [];
    const run = S.runs[id] = { id: Number(id), step: step == null ? null : Number(step), radio: R.id, demo: R.demo,
      name: (P.station && P.station.name) || 'the repeater', started: Date.now(),
      sends: [], arrivals: [], heard: [], strays: [], stopped: false, halt: false, waiting: false, done: false, note: '', err: '', timer: 0 };
    S.active = run;
    run.timer = setInterval(() => poll(run), POLL_MS);
    const values = pickValues(S.rounds, Math.random, avoid);
    for (let i = 0; i < values.length && !run.stopped && !run.halt; i++) {
      if (i) await sleep(S.apartS * 1000, run);
      if (run.stopped) break;
      const s = { id: run.id, value: values[i], at: null, tx: null, err: '' };
      run.sends.push(s);
      run.arrivals.push(null); run.heard.push(false);
      repaint();
      try {
        s.tx = await sendOne(run.radio, run.id, s.value, run);
        s.at = Date.now() - (Number(s.tx.ms) || 0);      // the reply comes once the burst is over
        run.note = '';
      } catch (e) {
        s.err = e.reason || String((e && e.message) || e).slice(0, 60);
        if (e.reason !== 'BUSY') {
          // The radio will refuse the rest too. What did go out can still arrive.
          run.note = STOPS[e.reason] || String((e && e.message) || e);
          run.halt = true;
        }
      }
      repaint();
    }
    if (run.stopped) return;                               // stop() has finished it
    run.waiting = true;
    if (!run.sends.some(s => s.at != null)) { finish(run); return; }
    poll(run);
  }

  function stop() {
    const run = S.active;
    if (!run) return;
    run.stopped = true;
    if (!run.note) run.note = 'Stopped. Sends already made can still arrive: press Check Flood-Net above to look again.';
    finish(run);
  }

  return { WORDS, panelHtml, set, start, stop,
           // Pure, for the tests.
           pickValues, match, strays, verdict, queryPath, SKEW_MS };
})();
if (typeof window !== 'undefined') window.AlertSend = AlertSend;
