// MegaNet — serial-send.js
//
// SerialSend — 📡 Automatic test sends, a fold in every Quansheng card on the
// Serial Monitor. Connect a UV-K5 V3 / UV-K1 running the ALERT receiver
// firmware (cdomotor-g/quansheng_alert_v3), pick the repeater to test, tick
// the licence box, choose the test and how often, press Start: the radio
// sends by itself, over USB, and Flood-Net checks each burst arrived.
//
// It is not a second copy of the sending. The panel is the 📡 Send from the
// radio panel of the 🧪 Path test planner (alert-send.js, AlertSend.make) —
// the same sends, values, checks, ⚡ fade-margin test and 🔁 Send
// automatically scheduler — given this card's radio only, and test addresses
// from the planner's own rule (AlertTest.planFor): addresses only the chosen
// repeater passes on, that no station uses. Nothing here lets a person type
// an address, so a test can never land on a real station's reading.
//
// One panel a card (a radio), built the first time the card is drawn and kept
// while the page is open, so a run carries on when the card is drawn again or
// another tab is open. The addresses are kept from the first send until the
// repeater is changed, so a station-list refresh mid-run cannot move them.
//
// The repeater picked is kept on this device (mn-serial-send), and starts as
// the planner's when nothing has been picked here.
//
// Exposes: SerialSend.
// Requires at call time: core.js (esc, escAttr, termHtml), alert-send.js
// (AlertSend.make, liveEnv), alert-test.js (AlertTest.planFor, repeaters,
// current), serial-radio.js (SerialRadio.radios — through AlertSend.liveEnv),
// serial.js (Serial.findConn), app.js (switchTab).

const SerialSend = (function () {
  const KEY = 'mn-serial-send';
  const WORDS = {
    repeater: 'The repeater whose path this radio is testing. Flood-Net picks test addresses only it passes on, that no station in its area uses and nobody has set aside, so nothing else answers them and no real station\'s readings are touched.',
  };

  const S = { x: null, open: {} };
  const panels = new Map();        // connection id → { panel, locked }

  function load() {
    if (S.x !== null) return;
    let kept = '';
    try { kept = JSON.parse(localStorage.getItem(KEY) || '{}').x || ''; } catch (_) { /* kept per device only */ }
    if (!kept && typeof AlertTest !== 'undefined' && AlertTest.current) { try { kept = AlertTest.current().x || ''; } catch (_) { kept = ''; } }
    S.x = String(kept || '');
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ x: S.x })); } catch (_) { /* fine: kept for this visit */ } }

  const safeId = id => /^[A-Za-z0-9_-]+$/.test(String(id)) ? String(id) : '';
  const conn = id => (typeof Serial !== 'undefined' && Serial.findConn ? Serial.findConn(id) : null);

  // The test plan for a card: the kept one once a run has begun, else the
  // planner's rule for the repeater picked here — legacy ALERT, one ID.
  function planOf(cid) {
    const e = panels.get(cid);
    if (e && e.locked) return e.locked;
    load();
    if (!S.x || typeof AlertTest === 'undefined' || !AlertTest.planFor) return null;
    return AlertTest.planFor(S.x, { proto: 'alert', mode: 'one' });
  }

  function entry(cid) {
    let e = panels.get(cid);
    if (e || typeof AlertSend === 'undefined' || !AlertSend.make) return e || null;
    e = { locked: null, panel: null };
    panels.set(cid, e);
    e.panel = AlertSend.make(AlertSend.liveEnv({
      ns: `SerialSend.at('${cid}')`,
      idp: `ss-${cid}-`,
      radios: () => (typeof SerialRadio !== 'undefined' && SerialRadio.radios ? SerialRadio.radios() : []).filter(r => r.id === cid),
      plan: () => planOf(cid),
      lock: () => { const P = planOf(cid); if (P && P.ids && P.ids.length) e.locked = Object.assign({}, P, { locked: true, ids: P.ids.slice() }); },
      repaint: () => repaint(cid),
      stopNote: 'Stopped. Sends already made can still arrive; the Message Log tab shows every reading Flood-Net receives.',
      noRadioHtml: () => '<p class="small">Connect the radio above (or start the demo radio) to send from it.</p>',
      otherHtml: () => `<p class="small ats-other">To see how the test addresses are chosen, open the
        <button type="button" class="link-btn" onclick="typeof switchTab === 'function' && switchTab('passranges')">🧪 Path test planner on Pass Ranges</button>;
        to try it with nothing on air, the <button type="button" class="link-btn" onclick="typeof switchTab === 'function' && switchTab('qsim')">📻 Quansheng path test simulator</button>.</p>`,
    }));
    return e;
  }

  // For the panel's buttons: SerialSend.at('c1').start(…).
  function at(cid) { const id = safeId(cid); const e = id ? entry(id) : null; return e ? e.panel : null; }

  const isBusy = e => !!(e && e.panel && (e.panel.state.active || e.panel.state.auto.on));

  function summary(c) {
    const e = panels.get(c.id);
    if (!e || !e.panel) return '· send test readings from this radio, by itself';
    const A = e.panel.state.auto;
    if (A.on) return `● Sending automatically, go ${A.i} of ${A.of} — Stop is inside`;
    if (e.panel.state.active) return '● A test is under way — Stop is inside';
    return A.log.length ? `· last run: ${A.log.length} go${A.log.length === 1 ? '' : 'es'}` : '· send test readings from this radio, by itself';
  }

  function bodyHtml(c) {
    const cid = c.id;
    const e = entry(cid);
    if (!e) return '<p class="qs-hint">The sending panel (alert-send.js) has not loaded.</p>';
    if (c.follow || c.phase === 'follow') {
      return '<p class="qs-hint">This card is following a PuTTY log, and PuTTY holds the radio\'s port, so Flood-Net cannot send from here. '
        + 'Close PuTTY and connect the radio on this tab to send test readings from it.</p>';
    }
    load();
    const busy = isBusy(e);
    const reps = typeof AlertTest !== 'undefined' && AlertTest.repeaters ? AlertTest.repeaters() : [];
    const intro = `<p class="qs-hint">Has this radio send test readings itself, on the frequency it listens on, and checks each one reached Flood-Net.
      Pick the repeater to test, tick the licence box, choose the test and how often, and press Start — the sends then go by themselves.
      ${c.demo ? '<strong>This is the demo radio:</strong> nothing goes on air.' : ''}</p>`;
    if (!reps.length) return intro + '<p class="qs-hint txt-muted">The station list has no repeaters with pass ranges yet, so there are no safe test addresses to send. It may still be loading.</p>';
    const pick = `<div class="atp-controls"><label class="tdp-ctl">${termHtml('Repeater to test', WORDS.repeater)}
        <select id="ss-${cid}-x" onchange="SerialSend.setX('${cid}', this.value)"${busy ? ' disabled' : ''}>
          <option value="">Choose a repeater…</option>${reps.map(r => `<option value="${escAttr(r.id)}"${r.id === S.x ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}
        </select></label></div>`;
    if (!S.x) return intro + pick + '<p class="qs-hint">Choose the repeater this radio can reach. Flood-Net then finds addresses only it will answer.</p>';
    const P = planOf(cid);
    if (!P || !P.station) return intro + pick + '<p class="qs-hint txt-warn">That repeater is not in the station list.</p>';
    if (!P.ids || !P.ids.length) {
      return intro + pick + (P.cand ? `<p class="qs-hint txt-warn">Nothing ${esc(P.station.name)} passes on is free of other repeaters, stations and reservations, so there is no safe address to send.</p>`
        : '<p class="qs-hint txt-muted">The address list is still loading — try again in a moment.</p>');
    }
    const kept = e.locked ? '<p class="qs-hint">These addresses are kept until you choose another repeater.</p>' : '';
    return intro + pick + kept + `<div class="atp">${e.panel.panelHtml(P)}</div>`;
  }

  // The fold in the card (serial-radio.js puts it among the card's controls).
  function panel(c) {
    if (!c || c.kind !== 'quansheng' || !safeId(c.id)) return '';
    const id = c.id;
    const busy = isBusy(panels.get(id));
    return `<details class="qs-ctl ssend-ctl" id="ssend-${id}" data-tour="serial-auto-send"${S.open[id] || busy ? ' open' : ''} ontoggle="SerialSend.toggle('${id}', this.open)">
      <summary>📡 Automatic test sends <span class="${busy ? 'ssend-live' : 'qs-dim'}" id="ssend-sum-${id}">${esc(summary(c))}</span></summary>
      <div id="ssend-body-${id}" class="stack">${S.open[id] || busy ? bodyHtml(c) : ''}</div></details>`;
  }

  function repaint(cid) {
    if (typeof document === 'undefined') return;
    const c = conn(cid);
    const sum = document.getElementById('ssend-sum-' + cid);
    if (sum && c) { sum.textContent = summary(c); sum.className = isBusy(panels.get(cid)) ? 'ssend-live' : 'qs-dim'; }
    const el = document.getElementById('ssend-body-' + cid);
    if (!el || !c) return;
    const had = document.activeElement && el.contains(document.activeElement) ? document.activeElement.id : '';
    el.innerHTML = bodyHtml(c);
    if (had) { const x = document.getElementById(had); if (x) x.focus(); }
  }

  function toggle(cid, open) {
    cid = safeId(cid);
    if (!cid || !!S.open[cid] === !!open) return;
    S.open[cid] = !!open;
    if (open) repaint(cid);
  }

  function setX(cid, v) {
    cid = safeId(cid);
    const e = panels.get(cid);
    if (isBusy(e)) return;
    load();
    S.x = String(v || '');
    if (e) e.locked = null;
    save();
    repaint(cid);
  }

  return { WORDS, panel, at, setX, toggle, repaint,
    // For the tests.
    planOf, _panels: panels };
})();
if (typeof window !== 'undefined') window.SerialSend = SerialSend;
