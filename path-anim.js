// MegaNet — path-anim.js
//
// PathAnim — the strip across the top of 📡 Send from the radio (alert-send.js)
// and of the 📻 Quansheng path test simulator (quansheng-sim.js): the radio,
// the repeater, a base station and Flood-Net, drawn left to right, with the
// legs between them —
//
//   📻 radio ──up──▶ 🗼 repeater ──▶ 📡 base ──▶ ☁️ Flood-Net
//            ◀─back─
//
// Each part moves while Flood-Net is waiting on it and settles once it knows:
//   live   the burst is on its way along this leg: dashes run along it
//   ok     proved: solid green with a glow, and a tick on the part
//   slow   longer than usual: the dashes keep running, amber
//   bad    the wait is over and nothing came: red, still
//   skip   not asked (the demo radio never reaches Flood-Net): faint
//   idle   nothing sent yet
// The repeater's legs are proved when the radio hears the repeater pass the
// burst back on its own frequency (the Serial Monitor sees that within
// seconds); the base and Flood-Net when the reading turns up in the database.
// A reading in the database also proves the radio reached the repeater, so a
// path the radio cannot hear back still goes green up to the repeater.
//
// Under the strip one line says what is happening now and when to start
// worrying: SLOW_HEARD_MS for the repeater to pass it back, SLOW_BASE_MS (or
// half the wait, if longer) for a base to deliver it.
//
// stages() is pure — plain numbers in, the parts' states and the line out —
// for test/alert-test.mjs. The dashes keep their place across the panel's
// repaints: the strip carries the animation's phase from the clock
// (--pa-phase), so a repaint every few seconds does not restart them.
//
// Exposes: PathAnim.
// Requires at call time: core.js (esc, termHtml).

const PathAnim = (function () {
  const SLOW_HEARD_MS = 15000;   // a repeater's delay is seconds; past this it has probably not passed it
  const SLOW_BASE_MS = 45000;    // most base stations post within a minute
  const CYCLE_MS = 1200;         // one pass of the dashes (styles.css .pa-line)

  const WORDS = {
    live: 'Moving dashes: Flood-Net is waiting on this part right now.',
    ok: 'Green with a tick: proved. The burst got this far.',
    slow: 'Amber: taking longer than usual. Keep waiting, but this is where to look if it never arrives.',
    bad: 'Red: the wait is over and nothing came through this part.',
    skip: 'Faint: not checked this time (the demo radio sends nothing on air, so Flood-Net is not asked).',
  };

  // in: { sending, sent, of, firstAt, lastAt, heardAt, baseAt, now, waitMs,
  //       done, demo, failed }  — times in ms, null when not yet.
  // out: { nodes: { radio, rep, base, net }, legs: { up, back, base, net },
  //        say, tone: '' | 'ok' | 'slow' | 'bad', all }
  function stages(i) {
    const now = Number(i.now) || 0;
    const waitMs = Number(i.waitMs) || 120000;
    const sent = Number(i.sent) || 0;
    const nodes = { radio: 'idle', rep: 'idle', base: 'idle', net: 'idle' };
    const legs = { up: 'idle', back: 'idle', base: 'idle', net: 'idle' };
    const secs = ms => Math.max(0, Math.round(ms / 1000));
    const dur = ms => (ms >= 120000 ? `${Math.round(ms / 60000)} min` : `${secs(ms)} s`);
    const out = { nodes, legs, say: '', tone: '', all: false };

    if (!sent && !i.sending) {
      if (i.failed) { nodes.radio = 'bad'; out.say = 'The radio did not send. The note below says why.'; out.tone = 'bad'; }
      else out.say = 'Ready. Nothing sent yet.';
      return out;
    }
    nodes.radio = i.sending ? 'live' : 'ok';

    // The repeater: heard back proves both legs; a database arrival proves the way up.
    const sinceLast = i.lastAt != null ? now - i.lastAt : 0;
    if (i.heardAt != null) {
      legs.up = legs.back = nodes.rep = 'ok';
    } else if (i.baseAt != null) {
      legs.up = nodes.rep = 'ok';
      legs.back = i.done ? 'skip' : (sinceLast > SLOW_HEARD_MS ? 'skip' : 'live');
    } else if (!sent) {
      legs.up = 'live';
    } else {
      const s = i.done ? 'bad' : sinceLast > SLOW_HEARD_MS ? 'slow' : 'live';
      legs.up = legs.back = nodes.rep = s;
    }

    // The base station and Flood-Net.
    const sinceFirst = i.firstAt != null ? now - i.firstAt : 0;
    const slowBase = Math.max(SLOW_BASE_MS, waitMs / 2);
    if (i.baseAt != null) {
      legs.base = nodes.base = legs.net = nodes.net = 'ok';
    } else if (i.demo) {
      legs.base = nodes.base = legs.net = nodes.net = 'skip';
    } else if (sent) {
      const s = i.done ? 'bad' : sinceFirst > slowBase ? 'slow' : 'live';
      legs.base = nodes.base = legs.net = nodes.net = s;
    }

    out.all = i.baseAt != null && i.heardAt != null && !i.sending;
    const left = Math.max(0, waitMs - sinceLast);
    if (i.sending) {
      out.say = `Sending burst ${Math.min(sent + 1, i.of || sent + 1)}${i.of ? ` of ${i.of}` : ''} from the radio…`;
    } else if (i.baseAt != null) {
      out.say = i.heardAt != null || i.done
        ? 'Through: the repeater passed it on and a base station delivered it to Flood-Net.'
        : 'Through to Flood-Net. The radio has not heard the repeater pass it back, which is fine: a repeater it cannot hear can still hear it.';
      out.tone = 'ok';
    } else if (i.demo) {
      out.say = i.heardAt != null
        ? 'The pretend repeater passed it back. The demo radio sends nothing on air, so Flood-Net is not asked.'
        : i.done ? 'The pretend repeater did not pass it back.' : 'Listening for the pretend repeater to pass it back…';
      out.tone = i.heardAt != null ? 'ok' : i.done ? 'bad' : '';
    } else if (i.done) {
      out.say = i.heardAt != null
        ? `The repeater passed it back, but no base station delivered it within ${dur(waitMs)}. The repeater is fine; look at the hop from it to a base.`
        : `Nothing came back from the repeater, and nothing reached Flood-Net within ${dur(waitMs)}. Check the frequency, the address and the antenna, or move somewhere higher.`;
      out.tone = 'bad';
    } else if (i.heardAt == null && sinceLast > SLOW_HEARD_MS) {
      out.say = `No word back from the repeater after ${dur(sinceLast)} — it usually takes a few seconds. Still checking Flood-Net for ${dur(left)}; if this radio cannot hear the repeater, the base may still get it.`;
      out.tone = 'slow';
    } else if (i.heardAt == null) {
      out.say = `Sent. Listening for the repeater to pass it back — usually a few seconds (${dur(sinceLast)} so far).`;
    } else if (sinceFirst > slowBase) {
      out.say = `The repeater passed it on, but no base station has delivered it after ${dur(sinceFirst)} — longer than usual. Still checking for ${dur(left)}; if it never comes, look at the hop from the repeater to a base, or whether the base is posting.`;
      out.tone = 'slow';
    } else {
      out.say = `The repeater heard it and passed it on. Waiting for a base station to deliver it to Flood-Net — usually under a minute (${dur(sinceFirst)} so far).`;
    }
    return out;
  }

  // The strip. st: stages()'s answer. names: { radio, rep, base, net }.
  function html(st, names, now) {
    const n = Object.assign({ radio: 'This radio', rep: 'Repeater', base: 'Base station', net: 'Flood-Net' }, names || {});
    const phase = -((Number(now) || Date.now()) % CYCLE_MS) || 0;
    const label = { idle: 'not started', live: 'waiting on it', ok: 'proved', slow: 'slower than usual', bad: 'nothing came', skip: 'not checked' };
    const node = (k, icon) => `<div class="pa-node pa-${st.nodes[k]}" data-part="${k}">
        <span class="pa-icon" aria-hidden="true">${icon}</span>${st.nodes[k] === 'ok' ? '<span class="pa-tick" aria-hidden="true">✓</span>' : ''}
        <span class="pa-name">${esc(n[k])}</span></div>`;
    const leg = (k, extra) => `<span class="pa-line pa-${st.legs[k]}${extra || ''}" data-leg="${k}"></span>`;
    const aria = `The path: radio ${label[st.nodes.radio]}; radio to repeater ${label[st.legs.up]}; repeater back to the radio ${label[st.legs.back]}; `
      + `repeater to a base station ${label[st.legs.base]}; base station to Flood-Net ${label[st.legs.net]}.`;
    return `<div class="pa-wrap${st.all ? ' pa-all' : ''}" data-tour="path-strip">
      <div class="pa-strip" role="img" aria-label="${esc(aria)}" style="--pa-phase:${phase}ms">
        ${node('radio', '📻')}
        <div class="pa-leg pa-leg2">${leg('up')}${leg('back', ' pa-rev')}</div>
        ${node('rep', '🗼')}
        <div class="pa-leg">${leg('base')}</div>
        ${node('base', '📡')}
        <div class="pa-leg">${leg('net', ' pa-net')}</div>
        ${node('net', '☁️')}
      </div>
      <p class="pa-say small${st.tone ? ' pa-say-' + st.tone : ''}" role="status" aria-live="polite">${esc(st.say)}</p>
    </div>`;
  }

  // The colours' meanings, for a key or a words fold.
  function keyHtml() {
    return `<p class="pa-key small">${['live', 'ok', 'slow', 'bad', 'skip'].map(k =>
      `<span class="pa-key-i"><span class="pa-line pa-${k} pa-key-line" aria-hidden="true"></span>${termHtml({ live: 'Moving', ok: 'Green', slow: 'Amber', bad: 'Red', skip: 'Faint' }[k], WORDS[k])}</span>`).join(' ')}</p>`;
  }

  return { stages, html, keyHtml, WORDS, SLOW_HEARD_MS, SLOW_BASE_MS };
})();
if (typeof window !== 'undefined') window.PathAnim = PathAnim;
