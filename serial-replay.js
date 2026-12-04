// MegaNet — serial-replay.js
//
//   SerialReplay   a saved serial session (serial-log.js) played back into a
//                  card of its own — a Quansheng radio's dashboard, an ERT-A2's,
//                  a GPS's or a plain stream — as it arrived, at the speed you
//                  pick: to see what the radio heard on a field trip, when, and
//                  what it was asked.
//
// After serial-log.js, before serial.js, which makes the card (Serial.addReplay)
// and draws this file's controls where a followed log's line would be
// (Serial.followHtml). Nothing here runs at load.
//
// The bytes go through the same pipeline a port's do (Serial.feed → the card's
// own parser), with the clock wound back to when each one arrived: while a
// chunk is fed, and while the card paints, Date.now() answers the recording's
// time (Serial.withClock / Serial.atClock). So a reading is timed when it was
// heard, "2 min ago" means two minutes before the playhead, and the signal
// chart's window ends at the playhead, not at today.
//
// A replay card is receive-only and invisible to the network: it has no port,
// its console is off, nothing it decodes is sent to Flood-Net or written to the
// reception log (serial-ingest.js and reception-log.js treat it as a demo), its
// GPS position is offered to nobody (serial-gps.js), and it is not recorded
// again. Going back means starting the card again from nothing and feeding it
// up to the new place, a few thousand chunks a tick so a long session does not
// freeze the page.

const SerialReplay = (function () {
  const TICK_MS = 100, BUDGET = 3000, GAP_MS = 10000;
  const SPEEDS = [[1, '1×'], [2, '2×'], [10, '10×'], [60, '60×'], [600, '600×']];

  function C(id) { const c = Serial.findConn(id); return c && c.replay ? c : null; }

  // A log from SerialLog.load or SerialLog.parse: { s, events }.
  function open(log) {
    const ev = log.events.filter(e => e.k !== 'end');
    const t0 = log.s.started || (ev[0] && ev[0].t) || Date.now();
    const t1 = Math.max(t0, ev.length ? ev[ev.length - 1].t : t0, log.s.ended || 0);
    const kind = log.s.kind;
    const conn = Serial.addReplay(kind, log.s.mode, {
      name: 'Replay — ' + (log.s.name || 'serial session'),
      portLabel: 'Recorded ' + new Date(t0).toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
        + (log.s.port ? ' · ' + log.s.port : ''),
      replay: { log, ev, i: 0, t0, t1, at: t0, goal: t0, speed: 1, skip: true, playing: false, timer: null, last: 0, untimed: !!log.s.untimed },
    });
    announce(conn.name + ' — replay card added');
    if (log.s.untimed) seek(conn.id, t1); else play(conn.id);
  }

  // ── the engine ────────────────────────────────────────────────────────────
  function feedOne(c, e) {
    Serial.withClock(e.t, () => {
      if (e.k === 'rx') Serial.feed(c, e.d);
      else if (e.k === 'tx') Serial.logLine(c, '» ' + String(e.d).replace(/[\r\n]+$/, ''), 'tx');
      else if (e.k === 'note') Serial.logLine(c, '(recorded) ' + e.d, 'sys');
    });
  }

  // Feed everything up to the goal, at most BUDGET chunks a tick; the playhead
  // reaches the goal only once all of it is in.
  function advance(c) {
    const rp = c.replay, ev = rp.ev;
    let n = 0;
    const many = ev.length - rp.i > 200 && rp.i < ev.length && ev[Math.min(ev.length - 1, rp.i + 200)].t <= rp.goal;
    if (many) c.bulk = true;
    while (rp.i < ev.length && ev[rp.i].t <= rp.goal && n < BUDGET) { feedOne(c, ev[rp.i++]); n++; }
    if (many) { c.bulk = false; Serial.repaint(c); }
    const behind = rp.i < ev.length && ev[rp.i].t <= rp.goal;
    rp.at = behind ? ev[rp.i - 1].t : Math.min(rp.goal, rp.t1);
    return !behind;
  }

  function tick(id) {
    const c = C(id);
    if (!c) return;
    const rp = c.replay, now = performance.now();
    if (rp.playing) {
      const dt = Math.min(1000, now - rp.last);
      const caughtUp = !(rp.i < rp.ev.length && rp.ev[rp.i].t <= rp.goal);
      rp.goal = Math.min(rp.t1, rp.goal + dt * rp.speed);
      // A long silence in the recording is passed over, leaving a second of it.
      const next = rp.ev[rp.i];
      if (rp.skip && caughtUp && next && next.t - rp.goal > GAP_MS) rp.goal = Math.max(rp.goal, next.t - 1000);
    }
    rp.last = now;
    const caught = advance(c);
    if (rp.playing && caught && rp.at >= rp.t1) {
      rp.playing = false;
      announce(c.name + ' — reached the end of the recording');
      paintControls(c);
    }
    if (!rp.playing && caught) stopTimer(rp);
    paintBar(c);
  }

  function startTimer(c) {
    const rp = c.replay;
    rp.last = performance.now();
    if (!rp.timer) rp.timer = setInterval(() => tick(c.id), TICK_MS);
  }
  function stopTimer(rp) { if (rp.timer) { clearInterval(rp.timer); rp.timer = null; } }

  // Back to before the first chunk: a fresh card fed from the start.
  function reset(c) {
    const rp = c.replay;
    Serial.resetCard(c);
    rp.i = 0; rp.at = rp.t0;
  }

  // ── controls ──────────────────────────────────────────────────────────────
  function play(id) {
    const c = C(id); if (!c) return;
    const rp = c.replay;
    if (rp.at >= rp.t1 && rp.i >= rp.ev.length) { reset(c); rp.goal = rp.t0; }
    rp.playing = true;
    startTimer(c);
    paintControls(c);
  }
  function pause(id) {
    const c = C(id); if (!c) return;
    c.replay.playing = false;
    c.replay.goal = c.replay.at;
    paintControls(c);
  }
  function toggle(id) { const c = C(id); if (c) (c.replay.playing ? pause : play)(id); }
  function restart(id) {
    const c = C(id); if (!c) return;
    reset(c);
    c.replay.goal = c.replay.t0;
    play(id);
  }
  function seek(id, t) {
    const c = C(id); if (!c) return;
    const rp = c.replay;
    t = Math.max(rp.t0, Math.min(rp.t1, +t));
    if (t < rp.at) reset(c);
    rp.goal = t;
    startTimer(c);
    tick(id);
  }
  function seekOffset(id, sec) { const c = C(id); if (c) seek(id, c.replay.t0 + sec * 1000); }
  function toEnd(id) { const c = C(id); if (c) { pause(id); seek(id, c.replay.t1); } }
  function setSpeed(id, v) { const c = C(id); if (c) c.replay.speed = Math.max(1, +v || 1); }
  function setSkip(id, on) { const c = C(id); if (c) c.replay.skip = !!on; }

  // serial.js, when the card goes.
  function stop(c) { if (c && c.replay) stopTimer(c.replay); }

  // ── drawing ───────────────────────────────────────────────────────────────
  function hms(t) { const d = new Date(t), p = n => String(n).padStart(2, '0'); return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); }
  function dur(ms) {
    let s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    return h ? h + ' h ' + String(m).padStart(2, '0') + ' min' : m ? m + ' min ' + String(s).padStart(2, '0') + ' s' : s + ' s';
  }
  function timeText(c) {
    const rp = c.replay;
    if (rp.untimed) return 'This file holds no times — all of it is shown at once.';
    return hms(rp.at) + ' · ' + dur(rp.at - rp.t0) + ' of ' + dur(rp.t1 - rp.t0) + (rp.goal > rp.at + 1500 ? ' · catching up…' : '');
  }

  // Where a followed log's line would be (Serial.followHtml).
  function barHtml(c) {
    const rp = c.replay, id = c.id, len = Math.max(1, Math.round((rp.t1 - rp.t0) / 1000));
    const speeds = SPEEDS.map(([v, l]) => '<option value="' + v + '"' + (rp.speed === v ? ' selected' : '') + '>' + l + '</option>').join('');
    return '<div class="srp-bar" role="group" aria-label="Replay controls — ' + esc(c.name) + '">'
      + '<button type="button" class="primary" id="srp-play-' + id + '" onclick="SerialReplay.toggle(\'' + id + '\')"' + (rp.untimed ? ' disabled' : '') + '>'
      + (rp.playing ? 'Pause' : 'Play') + '</button>'
      + '<button type="button" class="ghost" onclick="SerialReplay.restart(\'' + id + '\')"' + (rp.untimed ? ' disabled' : '') + '>From the start</button>'
      + '<button type="button" class="ghost" onclick="SerialReplay.toEnd(\'' + id + '\')">Jump to the end</button>'
      + '<label class="ser-check">' + termHtml('Speed', 'How much faster than it happened the recording plays: at 60×, an hour of it takes a minute.')
      + ' <select onchange="SerialReplay.setSpeed(\'' + id + '\',this.value)">' + speeds + '</select></label>'
      + '<label class="ser-check"><input type="checkbox"' + (rp.skip ? ' checked' : '') + ' onchange="SerialReplay.setSkip(\'' + id + '\',this.checked)"> '
      + termHtml('skip quiet stretches', 'When nothing arrived for more than 10 seconds of the recording, jump to a second before the next thing that did.') + '</label>'
      + '<input type="range" class="srp-scrub" id="srp-scrub-' + id + '" min="0" max="' + len + '" step="1" value="' + Math.round((rp.at - rp.t0) / 1000) + '"'
      + ' aria-label="Where in the recording, in seconds from its start" onchange="SerialReplay.seekOffset(\'' + id + '\',this.value)"' + (rp.untimed ? ' disabled' : '') + '>'
      + '<span class="srp-time" id="srp-time-' + id + '">' + esc(timeText(c)) + '</span>'
      + '</div>'
      + '<p class="srp-note small">Replaying a saved session. The times on this card are when things arrived in the recording. Nothing is sent to the device '
      + 'or to Flood-Net from here.' + (rp.log.s.cut ? ' <span class="txt-warn">The recording was cut short — a power cut or a crash — so it stops where that happened.</span>' : '') + '</p>';
  }

  function paintBar(c) {
    const rp = c.replay;
    const t = document.getElementById('srp-time-' + c.id);
    if (t) t.textContent = timeText(c);
    const r = document.getElementById('srp-scrub-' + c.id);
    if (r && document.activeElement !== r) r.value = String(Math.round((rp.at - rp.t0) / 1000));
  }
  function paintControls(c) {
    const b = document.getElementById('srp-play-' + c.id);
    if (b) b.textContent = c.replay.playing ? 'Pause' : 'Play';
    paintBar(c);
  }

  return { open, play, pause, toggle, restart, seek, seekOffset, toEnd, setSpeed, setSkip, stop, barHtml };
})();

if (typeof window !== 'undefined') window.SerialReplay = SerialReplay;
