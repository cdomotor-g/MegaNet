// MegaNet — quansheng-sim.js
//
// QuanshengSim — the 📻 Quansheng Path Test Simulator tab, beside the 💾
// ERT-A2 Simulator. It is the 📡 Send from the radio panel of the Pass Ranges
// tab's 🧪 Path test (alert-send.js) — the very same panel, built by
// AlertSend.make — wired to a pretend UV-K5 V3, a pretend repeater, a pretend
// base station and a pretend database instead of the Serial Monitor's radio
// and Flood-Net's readings. Nothing goes on air and nothing is written.
//
// What the pretend network does with each burst, by the scenario picked:
//   good      the repeater hears it, passes it back (the radio hears that) and
//             on to a base, which posts it to Flood-Net 6–15 s later
//   deaf      the repeater never hears the radio
//   oneway    the repeater hears it and a base posts it, but the radio cannot
//             hear the repeater pass it back
//   nobase    the repeater hears it and passes it back, but no base hears the
//             repeater
//   slow      as good, but the base posts it about a minute late
//   busy      as good, but the channel is busy for the first few seconds
// and, for every burst, the path: the signal at the repeater is the burst's
// power less what this spot loses, with a dB or so of fading either way. The
// "Path margin at 1 W" slider is how far above the repeater's threshold a 1 W
// burst arrives here, so the ⚡ fade-margin test should read it back.
//
// The timings are shortened (sends 3 s apart, not 20) so a run fits in a
// minute or two. Under the panel, what the pretend radio said over its USB
// console, line by line — the lines a real one sends (docs/ALERT_SERIAL.md
// in cdomotor-g/quansheng_alert_v3).
//
// The pretend network's rule (hears) is pure, for test/alert-test.mjs.
//
// Exposes: QuanshengSim.
// Requires at call time: core.js (esc, termHtml, registerTabTeardown),
// alert-send.js (AlertSend.make), path-anim.js (PathAnim), quansheng.js
// (Quansheng.TX_POWERS, txMs), app.js (switchTab).

const QuanshengSim = (function () {
  const RADIO = { id: 'sim', name: 'Simulated UV-K5 V3', demo: false, freqMhz: '151.5000' };
  const PLAN = { proto: 'alert', mode: 'one', locked: true, station: { name: 'Mt Pretend' }, ids: [5093, 5094, 5095] };
  const SCENARIOS = {
    good: 'Everything works',
    deaf: 'The repeater does not hear the radio',
    oneway: 'The radio cannot hear the repeater back',
    nobase: 'No base station hears the repeater',
    slow: 'The base station posts late',
    busy: 'The channel is busy at first',
  };
  const WORDS = {
    scenario: 'What the pretend network does with each burst: everything working, or one part of the path broken, to see how the panel tells them apart.',
    margin: 'How far above the repeater\'s threshold a 1 W burst arrives at this pretend spot, in dB. The ⚡ fade-margin test should read this back, to within a power step.',
  };

  const S = { scenario: 'good', marginDb: 12, busyUntil: 0, lastTx: 0, heard: [], rows: [], log: [], timers: new Set() };

  // Does the pretend repeater hear a burst of `dbm`? margin: dB over the
  // threshold at 1 W (30 dBm); fade: this burst's luck, in dB.
  function hears(dbm, margin, fade) {
    return dbm - 30 + Number(margin) + Number(fade || 0) >= 0;
  }

  const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const later = (ms, fn) => { const t = setTimeout(() => { S.timers.delete(t); fn(); }, ms); S.timers.add(t); };
  const powers = () => (typeof Quansheng !== 'undefined' && Quansheng.TX_POWERS) || [{ level: 'HIGH', dbm: 37 }];
  function say(line, dir) {
    S.log.push({ t: Date.now(), line, dir: dir || 'in' });
    if (S.log.length > 40) S.log.shift();
  }

  // ── the pretend radio and network ──────────────────────────────────────────

  async function transmit(rid, id, value, opts) {
    const o = opts || {};
    const cmd = typeof Quansheng !== 'undefined' ? Quansheng.txCommand(id, value, o) : `TX ${id} ${value}`;
    say(cmd, 'out');
    const now = Date.now();
    const fail = reason => { say('ERR,' + reason); throw Object.assign(new Error(reason), { reason }); };
    if (now < S.busyUntil) fail('BUSY');
    if (now - S.lastTx < 2000) fail('WAIT');
    const pwr = o.power || 'HIGH';
    const p = powers().find(x => x.level === pwr) || powers()[powers().length - 1];
    const ms = typeof Quansheng !== 'undefined' ? Quansheng.txMs(1, 300) : 463;
    await new Promise(res => later(ms, res));
    S.lastTx = Date.now();
    say(`EVT,,,TX,${id} ${value} ABF x1 ${ms} ms ${RADIO.freqMhz} MHz ${pwr} RX ${RADIO.freqMhz} MHz`);
    say(`OK,TX,${id},${value},ABF,1,300,${ms},${RADIO.freqMhz},${pwr},${RADIO.freqMhz}`);
    const sc = S.scenario;
    const fade = gauss() * 1.2;
    if (sc !== 'deaf' && hears(p.dbm, S.marginDb, fade)) {
      const relayAt = 3000 + Math.random() * 2000;
      if (sc !== 'oneway') {
        later(relayAt, () => {
          S.heard.push({ id: Number(id), value: Number(value), t: Date.now() });
          say(`DEC,…,${id},…,${value},ABF,STD,1,0,-${Math.round(80 + Math.random() * 15)},…  (the repeater, passing it back)`);
          repaint();
        });
      }
      if (sc !== 'nobase') {
        const lag = sc === 'slow' ? 55000 + Math.random() * 10000 : 6000 + Math.random() * 9000;
        later(relayAt + lag, () => {
          S.rows.push({ alert_id: Number(id), value_raw: Number(value), received_at: new Date().toISOString(),
            path: 'mt-pretend/pretend-base', dup_paths: [], rssi_dbm: Math.round(-95 - Math.random() * 10) });
          repaint();
        });
      }
    }
    return { id: Number(id), value: Number(value), format: 'ABF', copies: 1, leadMs: 300, ms, freqMhz: RADIO.freqMhz, power: pwr };
  }

  const heard = (rid, id, value, since) => S.heard.filter(d => d.t >= since && d.id === Number(id) && d.value === Number(value));
  const select = async () => S.rows.slice();

  // The panel, built the first time it is wanted (alert-send.js loads first,
  // but nothing here should lean on that at load).
  let built = null;
  function panelOf() {
    if (built || typeof AlertSend === 'undefined' || !AlertSend.make) return built;
    built = AlertSend.make({
    ack: true,                             // nothing goes on air here
    ns: 'QuanshengSim.send',
    where: 'Quansheng path test simulator',
    pollMs: 1000,
    limits: { rounds: [1, 10, 2], apartS: [2, 60, 3], waitS: [20, 300, 90], tries: [1, 3, 2], everyM: [1, 10, 1], times: [1, 10, 3] },
    radios: () => [RADIO],
    transmit, heard, select,
    plan: () => PLAN,
    repaint: () => repaint(),
    otherHtml: () => `<p class="small ats-other">Ready for the real thing? <button type="button" class="link-btn" data-tour="to-live"
        onclick="typeof switchTab === 'function' && switchTab('passranges')">🧪 Open the live Path test on Pass Ranges</button> — pick the repeater,
        connect the radio on the Serial Monitor, and this panel sends for real.</p>`,
    });
    return built;
  }

  // ── the page ───────────────────────────────────────────────────────────────

  function controlsHtml() {
    const panel = panelOf();
    const busy = panel && (panel.state.active || panel.state.auto.on) ? ' disabled' : '';
    return `<fieldset class="qsim-ctl" data-tour="sim-scenario"><legend>The pretend network</legend>
      <label class="tdp-ctl">${termHtml('Scenario', WORDS.scenario)}
        <select id="qsim-scenario" onchange="QuanshengSim.set('scenario', this.value)"${busy}>${Object.entries(SCENARIOS).map(([k, v]) =>
          `<option value="${k}"${k === S.scenario ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      <label class="tdp-ctl"><span>${termHtml('Path margin at 1 W', WORDS.margin)} <output id="qsim-margin-out">${S.marginDb} dB</output></span>
        <input type="range" id="qsim-margin" min="-10" max="25" step="1" value="${S.marginDb}"
          oninput="document.getElementById('qsim-margin-out').textContent = this.value + ' dB'" onchange="QuanshengSim.set('marginDb', this.value)"${busy}></label>
      <button type="button" onclick="QuanshengSim.reset()"${busy}>↺ Start again</button>
    </fieldset>`;
  }

  function logHtml() {
    const lines = S.log.slice(-14).map(l => `<li class="qsim-${l.dir}"><span class="qsim-dir" aria-hidden="true">${l.dir === 'out' ? '&gt;' : '&lt;'}</span> ${esc(l.line)}</li>`).join('');
    return `<details class="tdp-more qsim-log"${S.log.length ? ' open' : ''}><summary>What the pretend radio said over USB</summary>
      ${lines ? `<ol class="qsim-lines small">${lines}</ol>` : '<p class="small txt-muted">Nothing yet. Press a 📡 or ⚡ button above.</p>'}
      <p class="small txt-muted">&gt; is what Flood-Net sent the radio; &lt; is what came back. A real radio's lines are longer: these are cut to the parts the panel reads.</p></details>`;
  }

  function bodyHtml() {
    const panel = panelOf();
    if (!panel) return '<p class="table-empty">The simulator needs the Path test\'s panel (alert-send.js), which has not loaded.</p>';
    return `${controlsHtml()}<div class="atp">${panel.panelHtml(PLAN)}</div>${logHtml()}`;
  }

  function render() {
    return `<div class="page qsim-page" id="qsim-page" style="--page-max:1100px">
      <h2 class="qsim-title"><span aria-hidden="true">📻</span> The Quansheng path test simulator</h2>
      <p class="qsim-lede">A UV-K5 V3 on the bench, and a pretend repeater (${esc(PLAN.station.name)}), base station and database. Below is the
        <strong>same 📡 Send from the radio panel</strong> as the 🧪 Path test on the Pass Ranges tab: send a test address and watch the strip
        follow it from the radio to the repeater, back, and on to a base and Flood-Net — or run the <strong>⚡ fade-margin test</strong>, which
        steps the radio's power down. Pick a scenario to break one part of the path and see how the panel shows it. Nothing goes on air.</p>
      <p class="small">Also on the bench: <button type="button" class="link-btn" onclick="typeof switchTab === 'function' && switchTab('a2firmware')">💾 the ERT-A2 Simulator</button>.</p>
      <div id="qsim-body">${bodyHtml()}</div>
    </div>`;
  }

  function repaint() {
    const el = typeof document !== 'undefined' && document.getElementById('qsim-body');
    if (el) el.innerHTML = bodyHtml();
  }

  function set(k, v) {
    if (k === 'scenario' && SCENARIOS[v]) S.scenario = v;
    else if (k === 'marginDb') S.marginDb = Math.max(-10, Math.min(25, Math.round(Number(v) || 0)));
    if (S.scenario === 'busy') S.busyUntil = Date.now() + 7000;
    repaint();
  }

  function stopAll() {
    const panel = built;
    if (panel && panel.state.auto.on) panel.stopAuto();
    if (panel && panel.state.active) panel.stop();
    S.timers.forEach(t => clearTimeout(t));
    S.timers.clear();
  }

  function reset() {
    stopAll();
    S.heard = []; S.rows = []; S.log = []; S.lastTx = 0;
    if (S.scenario === 'busy') S.busyUntil = Date.now() + 7000;
    if (built) { built.state.runs = {}; Object.assign(built.state.auto, { log: [], note: '' }); }
    repaint();
  }

  function init() {
    if (typeof registerTabTeardown === 'function') registerTabTeardown('QuanshengSim', stopAll);
  }

  return { render, init, set, reset, repaint, get send() { return panelOf(); }, hears, SCENARIOS, WORDS };
})();
if (typeof window !== 'undefined') window.QuanshengSim = QuanshengSim;
