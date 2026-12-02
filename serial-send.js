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
//
// Frequencies: the radio listens on the first repeater's output (SET FREQ_MHZ
// before a send, when it is not there already) and sends each burst on that
// repeater's input (TX TXF=, quansheng_alert_v3 docs/ALERT_SERIAL.md §7.6),
// the way the station does. TXF is never saved on the radio.

const SerialSend = (function () {
  const KEY = 'mn-serial-send';
  const WORDS = {
    repeater: 'The repeater whose path this radio is testing. Flood-Net picks test addresses only it passes on, that no station in its area uses and nobody has set aside, so nothing else answers them and no real station\'s readings are touched.',
    route: 'The repeaters on record whose pass ranges include the station\'s address and that are in its area (its hub, or within 250 km), nearest first. The register cannot say which one really hears the station — the hop-by-hop test finds out.',
    standin: 'An address that exactly the same repeaters pass on as the station\'s own, that no station in the area uses and nobody has set aside. A burst on it travels the station\'s route without writing a test reading into the station\'s record.',
    battery: 'The station\'s own battery address, the usual one for a fade-margin test. The test values land in its battery history, far from a real voltage (a value of 1234 reads as 123.4 V), so they are easy to tell from real readings.',
    usual: 'The base stations and other receivers Flood-Net got this station\'s own readings through over the last day, most used first. A test that reaches the same ones has taken the station\'s usual path.',
    hop: 'Hop by hop sends the station-route address, then an address only one repeater passes, for each repeater on the route in turn. The ones that arrive show which repeaters this spot reaches and which of them get through to a base on their own.',
    tune: 'A station sends on its first repeater\'s input frequency, and the repeater passes bursts on on its output frequency (often a different one). The radio listens on the output and sends each test burst on the input, the way the station does, so it can also hear the repeater pass the burst back. Flood-Net sets the radio to listen on the output before the first send.',
  };
  const GLOSSARY = [['repeater', 'Repeater to test'], ['route', 'Route'], ['standin', 'Stand-in address'], ['battery', 'Battery address'], ['usual', 'Usually arrives through'], ['hop', 'Hop by hop'], ['tune', 'The station sends on']];

  // mode: 'repeater' | 'station'. Station test: q (what was typed), stId,
  // use ('standin' | 'battery' | 'own'), stand (the stand-in chosen), own (a
  // typed address), ownOk (the tick to send on someone's address anyway).
  const S = { x: null, mode: 'repeater', q: '', stId: '', use: '', stand: null, own: '', ownOk: false, hits: [], recent: null, open: {} };
  const panels = new Map();        // connection id → { panel, locked }

  function load() {
    if (S.x !== null) return;
    let k = {};
    try { k = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { /* kept per device only */ }
    let x = k.x || '';
    if (!x && typeof AlertTest !== 'undefined' && AlertTest.current) { try { x = AlertTest.current().x || ''; } catch (_) { x = ''; } }
    S.x = String(x || '');
    S.mode = k.mode === 'station' ? 'station' : 'repeater';
    S.stId = String(k.stId || ''); S.q = String(k.q || '');
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ x: S.x, mode: S.mode, stId: S.stId, q: S.q })); } catch (_) { /* fine: kept for this visit */ } }

  const safeId = id => /^[A-Za-z0-9_-]+$/.test(String(id)) ? String(id) : '';
  const conn = id => (typeof Serial !== 'undefined' && Serial.findConn ? Serial.findConn(id) : null);
  const stations = () => (typeof state !== 'undefined' && state.data && state.data.stations) || [];
  const stationById = id => stations().find(s => s.id === id) || null;
  const fmtMhz = f => (f ? `${Number(f).toFixed(4)} MHz` : '');
  const fmtT = t => { const d = new Date(t); return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' }) : ''; };

  // ── the station test's plan ───────────────────────────────────────────────
  // The address to send (a stand-in, the battery, or one typed in), then one
  // address a hop: for each repeater on the route, one only it passes (the
  // planner's rule). P.sp carries the working for the page.
  function stationPlan() {
    if (typeof StationPath === 'undefined' || typeof AddressSpace === 'undefined' || !AddressSpace.index) return null;
    const st = S.stId ? stationById(S.stId) : null;
    if (!st) return null;
    const I = AddressSpace.index();
    if (!I) return { sp: { st, loading: true } };
    const SP = StationPath;
    const sensors = SP.sensorsOf(st);
    const batt = SP.batteries(st);
    const home = batt[0] != null ? batt[0] : sensors.length ? sensors[0].id : null;
    if (home == null) return { sp: { st, noAddr: true } };
    const r = SP.route(I, st, home);
    const stand = SP.standIns(I, st, r, 5);
    const use = S.use || (stand.length ? 'standin' : batt.length ? 'battery' : 'own');
    let sendId = null, own = null, why = '';
    if (use === 'standin') { sendId = stand.includes(S.stand) ? S.stand : stand[0]; why = 'stand-in on the station\'s route'; }
    else if (use === 'battery') { sendId = batt[0]; why = `${st.name}'s battery`; }
    else if (S.own !== '') {
      own = SP.check(I, st, r, S.own);
      const risky = own.holders.some(h => !(h.own && /batt/i.test(h.type)));
      if (!own.bad && (!risky || S.ownOk)) { sendId = own.a; why = own.battery ? `${st.name}'s battery` : own.holders.length ? `held by ${own.holders.map(h => h.name).join(', ')}` : 'your choice'; }
      own.risky = risky;
    }
    const hops = [];
    if (typeof AlertTest !== 'undefined' && AlertTest.planFor) {
      for (const rep of r.reps) {
        const P = AlertTest.planFor(rep.id, { proto: 'alert', mode: 'one' });
        // Only it, when it has an address to itself; else the one fewest
        // others pass (a backbone's repeaters share their ranges), named.
        const a = P && P.ids && P.ids.length ? P.ids[0] : null;
        const fb = a != null && Array.isArray(P.fallback) ? P.fallback.find(f => f.a === a) : null;
        hops.push({ rep, id: a, also: fb ? fb.others : [] });
      }
    }
    const sp = { st, I, r, sensors, batt, stand, use, sendId, own, hops, home, freqs: SP.freqs(r) };
    if (sendId == null) return { sp };
    const ids = [sendId], labels = { [sendId]: why };
    for (const h of hops) {
      if (h.id == null || ids.includes(h.id)) continue;
      ids.push(h.id);
      labels[h.id] = h.also.length ? `${h.rep.name}, also ${h.also.slice(0, 2).join(', ')}${h.also.length > 2 ? ` +${h.also.length - 2}` : ''}` : `only ${h.rep.name}`;
    }
    return { proto: 'alert', mode: 'one', x: 'st:' + st.id, station: { name: r.reps[0] ? r.reps[0].name : st.name }, ids, labels, sp };
  }

  // The test plan for a card: the kept one once a run has begun, else the
  // repeater test's (the planner's rule) or the station test's.
  function planOf(cid) {
    const e = panels.get(cid);
    if (e && e.locked) return e.locked;
    load();
    if (S.mode === 'station') return stationPlan();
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
      where: 'Serial Monitor',
      radios: () => (typeof SerialRadio !== 'undefined' && SerialRadio.radios ? SerialRadio.radios() : []).filter(r => r.id === cid),
      plan: () => planOf(cid),
      lock: () => { const P = planOf(cid); if (P && P.ids && P.ids.length) e.locked = Object.assign({}, P, { locked: true, ids: P.ids.slice() }); },
      repaint: () => repaint(cid),
      transmit: (rid, id, value, opts) => sendOn(cid, rid, id, value, opts),
      freqHtml: (R, P) => panelFreqHtml(R, P),
      stopNote: 'Stopped. Sends already made can still arrive; the Message Log tab shows every reading Flood-Net receives.',
      noRadioHtml: () => '<p class="small">Connect the radio above (or start the demo radio) to send from it.</p>',
      otherHtml: () => `<p class="small ats-other">To see how the test addresses are chosen, open the
        <button type="button" class="link-btn" onclick="typeof switchTab === 'function' && switchTab('passranges')">🧪 Path test planner on Pass Ranges</button>;
        to try it with nothing on air, the <button type="button" class="link-btn" onclick="typeof switchTab === 'function' && switchTab('qsim')">📻 Quansheng path test simulator</button>.</p>`,
    }));
    return e;
  }

  // ── the frequencies: listen on the output, send on the input ─────────────

  const chMhz = f => (typeof Quansheng !== 'undefined' && Quansheng.channelMhz ? Quansheng.channelMhz(f) : Math.round(Number(f) * 80) / 80);
  const sameCh = (a, b) => a != null && b != null && Math.abs(chMhz(a) - chMhz(b)) < 0.0001;

  // The first repeater of a plan — a station test's nearest, or the repeater
  // under test — with its input (where the station sends) and output (where
  // it passes bursts on): { name, input, output, listen, split }. listen is
  // the output, or the input when the register has no output; split when the
  // two differ, so each burst goes out with TXF= on the input. null when the
  // register has no input: the radio then sends where it listens, as set.
  function pairOf(P) {
    if (!P) return null;
    const first = P.sp ? (P.sp.r && P.sp.r.reps && P.sp.r.reps[0]) || null : null;
    const rr = !P.sp && P.station && P.station.repeater ? P.station.repeater : null;
    if (!first && !rr) return null;
    const input = Number(first ? first.rxMhz : rr.rx_mhz) || null;
    const output = Number(first ? first.txMhz : rr.tx_mhz) || null;
    if (!input) return null;
    const listen = output || input;
    return { name: first ? first.name : (P.station && P.station.name) || 'the repeater', input, output, listen, split: !sameCh(input, listen) };
  }

  const radioOf = rid => (typeof SerialRadio !== 'undefined' && SerialRadio.radios ? SerialRadio.radios() : []).find(r => r.id === rid) || null;
  const onMhz = rid => { const R = radioOf(rid); return R && Number(R.freqMhz) ? Number(R.freqMhz) : null; };

  // The radio listening on mhz: SET FREQ_MHZ when it is not (§7.4).
  async function listenOn(rid, mhz) {
    if (sameCh(onMhz(rid), mhz)) return;
    if (typeof SerialRadio !== 'undefined' && SerialRadio.applySetting) await SerialRadio.applySetting(rid, 'FREQ_MHZ', chMhz(mhz).toFixed(4));
    if (!sameCh(onMhz(rid), mhz)) {
      throw Object.assign(new Error(`Could not set the radio to listen on ${fmtMhz(chMhz(mhz))} — is it in its ALERT app? Nothing was sent.`), { reason: 'TUNE' });
    }
  }

  // One burst for the panel: listening on the first repeater's output, sent
  // on its input (TXF=) when the two differ. A build before TXF= answers it
  // ERR,ARGS: the firmware needs updating.
  async function sendOn(cid, rid, id, value, opts) {
    const f = pairOf(planOf(cid));
    const o = Object.assign({}, opts || {});
    if (f) {
      await listenOn(rid, f.listen);
      o.rxMhz = chMhz(f.listen);
      if (f.split) o.txMhz = chMhz(f.input);
    }
    try {
      return await SerialRadio.transmit(rid, id, value, o);
    } catch (e) {
      if (e && e.reason === 'ARGS' && o.txMhz != null) {
        throw Object.assign(new Error('This radio\'s firmware cannot send on one frequency while it listens on another — update it'), { reason: 'TXF' });
      }
      throw e;
    }
  }

  // The panel's line on where the bursts go and where the radio listens.
  function panelFreqHtml(R, P) {
    const f = pairOf(P);
    const on = R && Number(R.freqMhz) ? Number(R.freqMhz) : null;
    if (!f) {
      return `${esc(R.name)} sends on ${on != null ? `<strong>${esc(fmtMhz(on))}</strong>` : 'the frequency it listens on'}, the frequency it listens on: the register has no input frequency for
        ${esc((P && P.station && P.station.name) || 'the repeater')}, so check it is the right one before you send.`;
    }
    const ready = sameCh(on, f.listen) ? ' <span class="txt-ok">✓ listening there</span>' : ' Flood-Net sets the radio to listen there before the first send.';
    return f.split
      ? `Each burst goes out on <strong>${esc(fmtMhz(f.input))}</strong>, ${esc(f.name)}'s input, and ${esc(R.name)} listens on
        <strong>${esc(fmtMhz(f.listen))}</strong>, its output, so it hears ${esc(f.name)} pass the burst back.${ready}`
      : `Each burst goes out on <strong>${esc(fmtMhz(f.input))}</strong>, ${esc(f.name)}'s input${f.output ? ', which it passes bursts on on too' : ''}, and ${esc(R.name)} listens there.${ready}`;
  }

  // For the panel's buttons: SerialSend.at('c1').start(…).
  function at(cid) { const id = safeId(cid); const e = id ? entry(id) : null; return e ? e.panel : null; }

  const isBusy = e => !!(e && e.panel && (e.panel.state.active || e.panel.state.auto.on));

  function summary(c) {
    const e = panels.get(c.id);
    if (!e || !e.panel) return '· send test readings from this radio, by itself';
    const A = e.panel.state.auto;
    if (A.on) return A.mode === 'hops' ? `● Testing hop by hop, ${A.i} of ${A.of} — Stop is inside` : `● Sending automatically, go ${A.i} of ${A.of} — Stop is inside`;
    if (e.panel.state.active) return '● A test is under way — Stop is inside';
    return A.log.length ? `· last run: ${A.log.length} go${A.log.length === 1 ? '' : 'es'}` : '· send test readings from this radio, by itself';
  }

  // ── the page ──────────────────────────────────────────────────────────────

  function modeHtml(cid, busy) {
    const b = (m, label, title) => `<button type="button" class="pr-proto-btn${S.mode === m ? ' active' : ''}" aria-pressed="${S.mode === m}" title="${escAttr(title)}"
      onclick="SerialSend.setMode('${cid}', '${m}')"${busy ? ' disabled' : ''}>${label}</button>`;
    return `<div class="pr-proto" role="group" aria-label="What to test">${b('repeater', 'By repeater', 'You know the repeater: test the path through it alone.')}${
      b('station', 'By station', 'You know the station (its name, number or an ALERT address): test its route back to Flood-Net.')}</div>`;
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
    const intro = `<p class="qs-hint">Has this radio send test readings itself and checks each one reached Flood-Net. Test the path through
      <strong>a repeater</strong> you know, or a <strong>station's</strong> whole route back when you know only the station. Tick the licence box,
      choose the test and how often, and press Start — the sends then go by themselves.
      ${c.demo ? '<strong>This is the demo radio:</strong> nothing goes on air.' : ''}</p>${modeHtml(cid, busy)}`;
    return intro + (S.mode === 'station' ? stationHtml(c, e, busy) : repeaterHtml(c, e, busy)) + wordsHtml();
  }

  function repeaterHtml(c, e, busy) {
    const cid = c.id;
    const reps = typeof AlertTest !== 'undefined' && AlertTest.repeaters ? AlertTest.repeaters() : [];
    if (!reps.length) return '<p class="qs-hint txt-muted">The station list has no repeaters with pass ranges yet, so there are no safe test addresses to send. It may still be loading.</p>';
    const pick = `<div class="atp-controls"><label class="tdp-ctl">${termHtml('Repeater to test', WORDS.repeater)}
        <select id="ss-${cid}-x" onchange="SerialSend.setX('${cid}', this.value)"${busy ? ' disabled' : ''}>
          <option value="">Choose a repeater…</option>${reps.map(r => `<option value="${escAttr(r.id)}"${r.id === S.x ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}
        </select></label></div>`;
    if (!S.x) return pick + '<p class="qs-hint">Choose the repeater this radio can reach. Flood-Net then finds addresses only it will answer.</p>';
    const P = planOf(cid);
    if (!P || !P.station) return pick + '<p class="qs-hint txt-warn">That repeater is not in the station list.</p>';
    if (!P.ids || !P.ids.length) {
      return pick + (P.cand ? `<p class="qs-hint txt-warn">Nothing ${esc(P.station.name)} passes on is free of other repeaters, stations and reservations, so there is no safe address to send.</p>`
        : '<p class="qs-hint txt-muted">The address list is still loading — try again in a moment.</p>');
    }
    const kept = e.locked ? '<p class="qs-hint">These addresses are kept until you choose another repeater.</p>' : '';
    return pick + kept + `<div class="atp">${e.panel.panelHtml(P)}</div>`;
  }

  function stationHtml(c, e, busy) {
    const cid = c.id;
    const dis = busy ? ' disabled' : '';
    const out = [];
    out.push(`<div class="atp-controls"><label class="tdp-ctl">Station name, number or ALERT address
        <input type="search" id="ss-${cid}-q" value="${escAttr(S.q)}" placeholder="e.g. Loudoun, 541155 or 6130" autocomplete="off"
          onkeydown="if (event.key === 'Enter') SerialSend.find('${cid}', this.value)"${dis}></label>
        <button type="button" onclick="SerialSend.find('${cid}', document.getElementById('ss-${cid}-q').value)"${dis}>🔎 Find</button></div>`);
    const st = S.stId ? stationById(S.stId) : null;
    if (S.hits.length && !busy) {
      out.push(`<ul class="ss-hits">${S.hits.map((h, i) => `<li><button type="button" class="link-btn" onclick="SerialSend.choose('${cid}', ${i})">${esc(h.st.name)}</button>
        <span class="small txt-muted">${h.st.station_number ? esc(h.st.station_number) + ' · ' : ''}${esc(h.why)}${h.st.decommissioned ? ' · decommissioned' : ''}</span></li>`).join('')}</ul>`);
    } else if (S.q && !st && !busy) out.push('<p class="qs-hint txt-warn">No station matches that. Try part of its name, its station number, or one of its ALERT addresses.</p>');
    if (!st) return out.join('') + (S.q ? '' : '<p class="qs-hint">Type the station you are standing at (or testing for), then Find.</p>');

    const P = planOf(cid);
    const sp = P && P.sp;
    if (!sp) return out.join('') + '<p class="qs-hint txt-muted">The address list is still loading — try again in a moment.</p>';
    if (sp.loading) return out.join('') + '<p class="qs-hint txt-muted">The address list is still loading — try again in a moment.</p>';
    out.push(`<p><strong>${esc(st.name)}</strong>${st.station_number ? ` <span class="txt-muted">(${esc(st.station_number)})</span>` : ''}${
      sp.sensors && sp.sensors.length ? ` — addresses ${sp.sensors.map(x => `${x.id} <span class="small txt-muted">${esc(x.type)}</span>`).join(', ')}` : ''}</p>`);
    if (sp.noAddr) return out.join('') + '<p class="qs-hint txt-warn">The station list has no ALERT address for this station, so there is no route to test.</p>';
    out.push(routeHtml(cid, sp));
    out.push(recentHtml(cid));
    out.push(freqHtml(c, sp, busy));
    out.push(addrHtml(cid, sp, busy));
    if (P.ids && P.ids.length) {
      if (e.locked) out.push('<p class="qs-hint">These addresses are kept until you choose another station or address.</p>');
      out.push(`<div class="atp">${e.panel.panelHtml(P)}</div>`);
      out.push(hopHtml(cid, e, P, busy));
    }
    return out.join('');
  }

  // The repeaters on the station's route, nearest first, with the bases the
  // register has hearing each.
  function routeHtml(cid, sp) {
    const r = sp.r;
    if (!r.reps.length) {
      return `<p class="qs-hint">${termHtml('Route', WORDS.route)}: no repeater on record near ${esc(sp.st.name)} passes its address ${r.addr}, so its readings most likely go straight to a base station.
        The test still shows whether a base hears this spot.</p>`;
    }
    const idx = typeof backboneIndex === 'function' ? backboneIndex() : null;
    const basesOf = id => (idx && idx.pairs ? idx.pairs.filter(p => p.kind === 'base' && p.a && p.a.id === id).map(p => p.b.name) : []);
    const rows = r.reps.map((x, i) => {
      const b = basesOf(x.id);
      const hop = sp.hops.find(h => h.rep.id === x.id);
      return `<tr><th scope="row" class="tdp-num">${i + 1}</th><td>${esc(x.name)}</td><td class="tdp-num">${x.km != null ? Math.round(x.km) + ' km' : '—'}</td>
        <td class="tdp-num">${x.rxMhz ? Number(x.rxMhz).toFixed(4) : '—'}</td><td class="tdp-num">${x.txMhz ? Number(x.txMhz).toFixed(4) : '—'}</td>
        <td class="small">${b.length ? esc(b.slice(0, 3).join(', ')) + (b.length > 3 ? ` +${b.length - 3}` : '') : '<span class="txt-muted">none on record</span>'}</td>
        <td class="tdp-num">${hop && hop.id != null ? `${hop.id}${hop.also.length ? `<br><span class="small txt-muted">also ${esc(hop.also.slice(0, 2).join(', '))}${hop.also.length > 2 ? ` +${hop.also.length - 2}` : ''}</span>` : ''}` : '<span class="txt-muted">none free</span>'}</td></tr>`;
    }).join('');
    return `<p class="small">${termHtml('Route', WORDS.route)} of its address ${r.addr}: ${r.reps.length} repeater${r.reps.length === 1 ? '' : 's'} on record pass it.</p>
      <div class="table-wrap" role="region" tabindex="0" aria-label="The repeaters on the station's route"><table class="tdp-table atp-table">
        <caption class="sr-only">Repeaters that pass the station's address, nearest first</caption>
        <thead><tr><th scope="col" class="tdp-num">#</th><th scope="col">Repeater</th><th scope="col" class="tdp-num">Away</th>
          <th scope="col" class="tdp-num">Listens, MHz</th><th scope="col" class="tdp-num">Sends, MHz</th><th scope="col">Bases that hear it</th>
          <th scope="col" class="tdp-num">${termHtml('Hop address', WORDS.hop)}</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`;
  }

  function recentHtml(cid) {
    const R = S.recent;
    const again = `<button type="button" class="link-btn" onclick="SerialSend.recent('${cid}')">look again</button>`;
    if (!R || R.stId !== S.stId) return `<p class="small">${termHtml('Usually arrives through', WORDS.usual)}: ${again}</p>`;
    if (R.loading) return `<p class="small txt-muted">${termHtml('Usually arrives through', WORDS.usual)}: asking Flood-Net…</p>`;
    if (R.err) return `<p class="small txt-warn">Could not read the station's recent readings (${esc(R.err)}). Signing in may help. ${again}</p>`;
    if (!R.paths.length) return `<p class="small">${termHtml('Usually arrives through', WORDS.usual)}: <strong>nothing in the last day</strong> — Flood-Net has not received this station since yesterday, so its usual path is not known. ${again}</p>`;
    return `<p class="small">${termHtml('Usually arrives through', WORDS.usual)} (${R.rows} reading${R.rows === 1 ? '' : 's'} in the last day):
      ${R.paths.slice(0, 5).map(p => `<strong>${esc(p.path)}</strong> ×${p.n}${p.local ? ' <span class="txt-muted">(a Serial Monitor)</span>' : ''}${p.last ? ` <span class="txt-muted">last ${esc(fmtT(p.last))}</span>` : ''}`).join(', ')}.
      A test through the same ones has taken the usual path. ${again}</p>`;
  }

  function freqHtml(c, sp, busy) {
    const f = sp.freqs;
    if (!f.send) return '<p class="small txt-muted">The register has no input frequency for the first repeater, so check the station\'s transmit frequency on site and set the radio to it under Radio settings.</p>';
    const R = radioOf(c.id);
    const on = onMhz(c.id);
    const first = sp.r.reps[0];
    const listen = f.back || f.send;
    const same = sameCh(on, listen);
    const out = [`<p class="small">${termHtml('The station sends on', WORDS.tune)} <strong>${fmtMhz(f.send)}</strong>, ${esc(first.name)}'s input${
      f.split ? `, and ${esc(first.name)} passes bursts on on <strong>${fmtMhz(f.back)}</strong>, its output` : ''}.
      The radio listens on ${f.split ? 'the output' : 'that too'} and sends each test burst on the input.
      ${on != null ? `It is listening on <strong>${fmtMhz(on)}</strong>${same ? ' <span class="txt-ok">✓ ready</span>' : ''}.` : 'The radio has not said its frequency yet.'}
      ${R && !same ? `<button type="button" onclick="SerialSend.tune('${c.id}')"${busy ? ' disabled' : ''}>📻 Listen on ${chMhz(listen).toFixed(4)} MHz now</button>
        <span class="txt-muted">(or let the first send do it)</span>` : ''}</p>`];
    if (f.others.length) out.push(`<p class="small txt-muted">Other repeaters on the route listen on ${f.others.map(fmtMhz).join(', ')}. The test goes through the first; to start at another, test it <em>By repeater</em>.</p>`);
    return out.join('');
  }

  function addrHtml(cid, sp, busy) {
    const dis = busy ? ' disabled' : '';
    const radio = (v, html, ok) => `<label class="ss-use"><input type="radio" name="ss-${cid}-use" value="${v}"${sp.use === v ? ' checked' : ''}${ok ? '' : ' disabled'}${dis}
        onchange="SerialSend.setUse('${cid}', '${v}')"> ${html}</label>`;
    const out = ['<fieldset class="ss-addr"><legend>Address to send</legend>'];
    out.push(radio('standin', sp.stand.length
      ? `${termHtml('Stand-in', WORDS.standin)} <select id="ss-${cid}-stand" onchange="SerialSend.setStand('${cid}', this.value)"${dis || (sp.use === 'standin' ? '' : ' disabled')}>${
          sp.stand.map(a => `<option value="${a}"${a === sp.sendId && sp.use === 'standin' ? ' selected' : ''}>${a}</option>`).join('')}</select>
         <span class="small txt-muted">— the same repeaters pass it, and no station uses it. The safest choice.</span>`
      : `${termHtml('Stand-in', WORDS.standin)} <span class="small txt-muted">— none free: every address these exact repeaters pass is used or set aside.</span>`, sp.stand.length > 0));
    out.push(radio('battery', sp.batt.length
      ? `${termHtml('The station\'s battery', WORDS.battery)}, ${sp.batt[0]} <span class="small txt-muted">— the usual address for a fade-margin test. The test values show in its battery history.</span>`
      : `${termHtml('The station\'s battery', WORDS.battery)} <span class="small txt-muted">— this station has no battery address on record.</span>`, sp.batt.length > 0));
    out.push(radio('own', `Another address <input type="number" id="ss-${cid}-own" min="1" max="8191" value="${escAttr(S.own)}" aria-label="An ALERT address of your own choosing"
        onchange="SerialSend.setOwn('${cid}', this.value)"${dis}>`, true));
    if (sp.use === 'own' && sp.own) {
      const o = sp.own;
      if (o.bad) out.push(`<p class="small txt-warn">${esc(o.bad)}</p>`);
      else {
        const who = o.holders.map(h => h.own ? `${esc(h.name)}'s ${esc(h.type || 'own')} address` : `held by ${esc(h.name)}`);
        out.push(`<p class="small${o.risky ? ' txt-warn' : ''}">${o.a}: ${who.length ? who.join('; ') : 'no station in the area uses it'}${o.aside ? '; set aside for a station not yet installed' : ''}.
          ${o.same ? 'The same repeaters pass it as the station\'s address.' : `<strong>Not the station's route:</strong> ${o.passers.length ? `passed by ${esc(o.passers.join(', '))}` : 'no repeater near here passes it'}.`}</p>`);
        if (o.risky) out.push(`<label class="small txt-warn"><input type="checkbox"${S.ownOk ? ' checked' : ''} onchange="SerialSend.setOwnOk('${cid}', this.checked)"${dis}>
          I know a test value sent on ${o.a} will show as a real reading in that station's record, and I want to send on it anyway.</label>`);
      }
    } else if (sp.use === 'own') out.push('<p class="small txt-muted">Type the address to send. Flood-Net says who holds it and whether it takes the station\'s route.</p>');
    out.push('</fieldset>');
    return out.join('');
  }

  function hopHtml(cid, e, P, busy) {
    const items = hopItems(P);
    const can = e.panel.state.ack && !busy && items.length > 1;
    return `<div class="ats-hops panel"><p class="small"><strong>🪜 ${termHtml('Hop by hop', WORDS.hop)}</strong> — sends ${items.map(x => `<strong>${x.id}</strong> (${esc(x.label)})`).join(', then ')},
        one after another, and lists which reached a base. An address only one repeater passes shows whether this spot reaches that repeater and it reaches a base on its own;
        one others pass too (a backbone shares its ranges) narrows it down rather than proving it.</p>
      <div class="button-group"><button type="button" onclick="SerialSend.hops('${cid}')"${can ? '' : ' disabled'}>🪜 Test hop by hop</button>
        ${!e.panel.state.ack ? '<span class="small txt-muted">Tick the licence box above first.</span>' : items.length < 2 ? '<span class="small txt-muted">No repeater on the route has an address of its own to test.</span>' : ''}</div></div>`;
  }

  function hopItems(P) {
    if (!P || !P.ids) return [];
    return P.ids.map(id => ({ id, label: (P.labels && P.labels[id]) || '' }));
  }

  function wordsHtml() {
    return `<details class="tdp-more"><summary>What the words in Automatic test sends mean</summary>
      <dl class="tds-words small">${GLOSSARY.map(([k, l]) => `<dt>${esc(l)}</dt><dd>${esc(WORDS[k])}</dd>`).join('')}</dl></details>`;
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

  // ── actions ───────────────────────────────────────────────────────────────

  function toggle(cid, open) {
    cid = safeId(cid);
    if (!cid || !!S.open[cid] === !!open) return;
    S.open[cid] = !!open;
    if (open) repaint(cid);
  }

  // A change to what is tested: refused mid-run; otherwise the kept
  // addresses go, so the next send takes the new ones.
  function change(cid, fn) {
    cid = safeId(cid);
    const e = panels.get(cid);
    if (!cid || isBusy(e)) return;
    load();
    fn();
    if (e) e.locked = null;
    save();
    repaint(cid);
  }

  const setX = (cid, v) => change(cid, () => { S.x = String(v || ''); });
  const setMode = (cid, m) => change(cid, () => { S.mode = m === 'station' ? 'station' : 'repeater'; });
  function find(cid, q) {
    change(cid, () => {
      S.q = String(q || '').trim().slice(0, 80);
      S.hits = typeof StationPath !== 'undefined' ? StationPath.find(stations(), S.q, 8) : [];
      if (S.hits.length === 1) pick(S.hits[0].st); else S.stId = '';
    });
    if (S.stId) recent(cid);
  }
  function pick(st) { S.stId = st.id; S.hits = []; S.use = ''; S.stand = null; S.own = ''; S.ownOk = false; S.recent = null; }
  function choose(cid, i) {
    const h = S.hits[Number(i)];
    if (!h) return;
    change(cid, () => pick(h.st));
    recent(cid);
  }
  const setUse = (cid, v) => change(cid, () => { S.use = ['standin', 'battery', 'own'].includes(v) ? v : ''; S.ownOk = false; });
  const setStand = (cid, v) => change(cid, () => { S.stand = Number(v); S.use = 'standin'; });
  const setOwn = (cid, v) => change(cid, () => { S.own = String(v || '').trim(); S.use = 'own'; S.ownOk = false; });
  const setOwnOk = (cid, v) => change(cid, () => { S.ownOk = !!v; });

  // The station's own readings over the last day, for the paths they took.
  async function recent(cid) {
    cid = safeId(cid);
    const st = S.stId ? stationById(S.stId) : null;
    if (!cid || !st || typeof StationPath === 'undefined') return;
    const ids = StationPath.sensorsOf(st).map(x => x.id);
    const mine = S.recent = { stId: st.id, loading: true };
    repaint(cid);
    try {
      if (typeof dbSelect !== 'function') throw new Error('no database here');
      const rows = await dbSelect(StationPath.recentQuery(ids, Date.now()));
      if (S.recent !== mine) return;
      S.recent = { stId: st.id, rows: rows.length, paths: StationPath.usualPaths(rows) };
    } catch (err) {
      if (S.recent !== mine) return;
      S.recent = { stId: st.id, err: String((err && err.message) || err).slice(0, 80) };
    }
    repaint(cid);
  }

  // Set the radio to listen on the first repeater's output (SET FREQ_MHZ, §7.4).
  function tune(cid) {
    cid = safeId(cid);
    const e = panels.get(cid);
    const f = pairOf(planOf(cid));
    if (!cid || !f || isBusy(e) || typeof SerialRadio === 'undefined' || !SerialRadio.applySetting) return;
    return Promise.resolve(SerialRadio.applySetting(cid, 'FREQ_MHZ', chMhz(f.listen).toFixed(4))).then(() => repaint(cid));
  }

  // 🪜 Hop by hop: the panel's scheduler, one send at each address in turn.
  function hops(cid) {
    cid = safeId(cid);
    const e = cid ? entry(cid) : null;
    const P = planOf(cid);
    if (!e || isBusy(e) || !P || !P.ids || P.ids.length < 2) return;
    return e.panel.hops(hopItems(P));
  }

  return { WORDS, panel, at, setX, setMode, find, choose, setUse, setStand, setOwn, setOwnOk, recent, tune, hops, toggle, repaint,
    // For the tests.
    planOf, pairOf, sendOn, _panels: panels, _state: S };
})();
if (typeof window !== 'undefined') window.SerialSend = SerialSend;
