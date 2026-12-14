// MegaNet — kb-a2-config.js
//
//   KbA2Config   🎚️ ERT-A2 Sensor Setup, a view of the Radio Simulators tab
//                beside the ERT-A2 simulator: the three sensor set-ups in the
//                owner's ERT-A2 configuration guide, told a step at a time,
//                each step with a picture of the A2's console.
//
//                 1  where every change is made (I/O Setup) and saved
//                    (Show/Save Configuration)
//                 2  the four settings that decide what an input sends and
//                    shows, and what each set-up sets them to
//                 3  a river level from mm to steps (Analog 1)
//                 4  rain at 0.2 mm, a report every tip (Digital 3)
//                 5  rain at 0.2 mm, a report every 5 tips (Digital 3)
//                 6  ten tips under each rain set-up, side by side
//                 7  where this came from, and what the words mean
//
// The pictures are not photographs: each is a still of the ERT-A2
// simulator's own demo (a2-firmware.js, the 'cfg-*' paths), drawn by
// A2Firmware.shot() from A2Terminal (a2-terminal.js) when the page opens — so
// a picture cannot drift from the simulator, and ▶ Show me plays the same
// step there. The words of each step are the demo's own (STEPS[…].do), one
// list for both. The tip table is A2Terminal too: the settings keyed in, ten
// tips counted.
//
// The guide is the source of the three set-ups. The simulator's menus come
// from PuTTY logs of real units, but no log shows the Analog 1 menu or the
// Display Scaling prompt: those follow the guide, and the page says so.
//
// After core.js (esc, escAttr, termHtml) and a2-terminal.js and
// a2-firmware.js, read at call time; app.js's switchTab is called only from
// a button. Nothing runs at load: renderMain() calls render() and init().
//
// Exposes: render, init, showMe, tipRows, WORDS, SETUPS.

const KbA2Config = (function () {
  // ── The words ──────────────────────────────────────────────────────────────
  // One list: the headings, the first use in the text and the fold at the foot.
  const WORDS = {
    io: ['I/O Setup', 'The A2\'s menu of inputs (Main Menu, b). Every change in this guide is made here, one input at a time.'],
    raw: ['Raw', 'What the input reads now, before any scaling: tips counted on a digital input, milliamps on a 4–20 mA one.'],
    scaling: ['Scaling (per count)', 'What one tip adds to the count the station reports. 1: each tip is a count. 0.2: five tips make a count. On a 4–20 mA input, Scale is how many counts the sensor\'s full range is.'],
    dscale: ['Display Scaling', 'What one count is worth in the Display Units, for the screen and the log. 0.2 shows a count as 0.2 mm; 50 shows a river step as 50 mm; 1 shows the count itself.'],
    units: ['Display Units', 'The unit written after a value on the A2\'s screen, such as mm. Cleared (with the spacebar), the value shows as a bare number of counts or steps.'],
    sens: ['Report Sensitivity', 'How far the count must move, since the station last sent, before it sends again. 1 means every change of one count is sent.'],
    count: ['count', 'The whole number the station sends over the radio for an input. What it is worth on the ground is what Display Scaling says.'],
    step: ['step', 'One count of the river sensor: the smallest change in level it reports. In the guide\'s set-up a step is 50 mm.'],
    sensRow: ['Sens', 'Report Sensitivity, as the A2\'s tables print it: the counts, then in brackets what they are worth when Display Scaling is not 1 — 1(50mm) is one step, worth 50 mm.'],
    display: ['Display', 'How the A2 will show this input: its Display Units, with x and the Display Scaling in front when that is not 1 — x0.2mm.'],
    value: ['Value', 'What the input reads now, in its Display Units: the count times Display Scaling.'],
    tip: ['tip', 'One tip of the tipping-bucket rain gauge: 0.2 mm of rain on the gauges this guide is for.'],
    simulated: ['Simulated', 'Drawn by Flood-Net\'s ERT-A2 simulator, not taken from a real unit. The menus are from real units\' logs; the station address, the date and the numbers are illustrations.'],
  };
  const w = (k, text) => termHtml(text || WORDS[k][0], WORDS[k][1]);

  // ── The three set-ups ──────────────────────────────────────────────────────
  // Each the guide's own lines, the demo path that does it, and the steps
  // shown (a step's picture at its still moment, or at `at`).
  const SETUPS = [
    {
      id: 'river', path: 'cfg-river', icon: '🌊', input: 'Analog 1',
      title: 'Water level: from mm to increments',
      lede: 'The river sensor sends its level in steps — one count a step — and the A2 shows the steps themselves rather than millimetres.',
      guide: ['Select Analogue 1 from the I/O Setup menu.', 'Select Display Units.', 'Delete the mm value by using the spacebar.',
        'Select Display Scaling.', 'Change this from 50 to 1.', 'Ensure Report Sensitivity is set to 1.'],
      set: { scaling: 'as it is', dscale: '50 → 1', units: 'mm → none', sens: '1' },
      sends: 'every step (50 mm)', shows: 'steps: 75, not 3750mm',
      steps: [['c-ai1'], ['c-ai-units', 2.9], ['c-ai-dscale'], ['c-ai-sens', 1.6], ['c-save']],
    },
    {
      id: 'rain1', path: 'cfg-rain1', icon: '🌧️', input: 'Digital 3',
      title: 'Rain: from 1 mm to 0.2 mm, sent every tip',
      lede: 'Each tip of the bucket is a count, shown as 0.2 mm — the bucket\'s real size — and every tip is sent.',
      guide: ['Select Digital 3 from the I/O Setup menu.', 'Select Scaling (per count).', 'Ensure this is set to 1.',
        'Select Display Scaling.', 'Change this from 1 to 0.2.', 'Ensure Report Sensitivity is set to 1.'],
      set: { scaling: '1', dscale: '1 → 0.2', units: 'mm', sens: '1' },
      sends: 'every tip', shows: '0.2 mm a tip',
      steps: [['c-di3'], ['c-di-scale1', 1.6], ['c-di-dscale02'], ['c-di-sens', 1.6], ['c-save'], ['c-tips1']],
    },
    {
      id: 'rain5', path: 'cfg-rain5', icon: '🖐️', input: 'Digital 3',
      title: 'Rain: from 1 mm to 0.2 mm, sent every 5 tips',
      lede: 'Five tips make a count, so the station sends once every 5 tips — a fifth of the reports — and each count is 1 mm of rain.',
      guide: ['Select Digital 3 from the I/O Setup menu.', 'Select Scaling (per count).', 'Change this from 1 to 0.2.',
        'Ensure Display Scaling is set to 1.', 'Ensure Report Sensitivity is set to 1.'],
      set: { scaling: '1 → 0.2', dscale: '1', units: 'mm', sens: '1' },
      sends: 'every 5th tip', shows: '1 mm a count (5 tips)',
      steps: [['c-di3'], ['c-di-scale02'], ['c-di-dscale1', 1.6], ['c-di-sens', 1.6], ['c-save'], ['c-tips5']],
    },
  ];
  const byId = id => SETUPS.find(s => s.id === id);

  // ── Ten tips, counted by the simulator ─────────────────────────────────────
  // The gauge unit, logged in, Digital 3 keyed to a set-up's Scaling and
  // Display Scaling, then tipped: what it shows after each tip, and whether
  // it sent.
  function tipRows(scale, dscale, n = 10) {
    const T = A2Terminal;
    const e = T.create({ profile: 'gauge', awake: true });
    T.key(e, 'a'); T.type(e, 'kb');
    T.keys(e, ['b', 'c', 'c']); T.type(e, scale);
    T.key(e, 'f'); T.type(e, dscale);
    T.takeEvents(e);
    const out = [];
    for (let i = 0; i < n; i++) {
      T.tip(e);
      const ev = T.takeEvents(e).filter(x => x.k === 'tip').pop();
      out.push({ shows: e.cfg.inputs.DI3.value, sent: !!(ev && ev.sends) });
    }
    return out;
  }

  // ── The page ───────────────────────────────────────────────────────────────
  function shot(path, sid, at, caption) {
    const html = typeof A2Firmware !== 'undefined' ? A2Firmware.shot(path, sid, at) : '';
    return `<figure class="a2c-shot">${html || '<p class="table-empty">The simulator did not load.</p>'}
      <figcaption>${caption}</figcaption></figure>`;
  }
  const showBtn = (path, sid, label = '▶ Show me in the simulator') =>
    `<button type="button" class="btn a2c-show" onclick="KbA2Config.showMe('${path}'${sid ? `, '${sid}'` : ''})">${label}</button>`;

  function settingsTable() {
    const row = (k, f) => `<tr><th scope="row">${w(k)}</th>${SETUPS.map(s => `<td>${esc(f(s))}</td>`).join('')}</tr>`;
    return `<div class="table-wrap"><table class="a2c-table">
      <caption>What each set-up sets</caption>
      <thead><tr><th scope="col">Setting</th>${SETUPS.map(s => `<th scope="col"><a href="#a2c-${s.id}">${s.icon} ${esc(s.title)}</a><br><span class="small">${esc(s.input)}</span></th>`).join('')}</tr></thead>
      <tbody>
        ${row('scaling', s => s.set.scaling)}
        ${row('dscale', s => s.set.dscale)}
        ${row('units', s => s.set.units)}
        ${row('sens', s => s.set.sens)}
        <tr><th scope="row">Sends</th>${SETUPS.map(s => `<td><strong>${esc(s.sends)}</strong></td>`).join('')}</tr>
        <tr><th scope="row">Shows</th>${SETUPS.map(s => `<td>${esc(s.shows)}</td>`).join('')}</tr>
      </tbody></table></div>`;
  }

  function setupHtml(s, n) {
    const STEPS = typeof A2Firmware !== 'undefined' ? A2Firmware.STEPS : {};
    const steps = s.steps.map(([sid, at], k) => {
      const st = STEPS[sid];
      if (!st) return '';
      // A step pictured at its prompt (at) shows the value typed, before Enter.
      const when = at != null ? ' The prompt, before Enter.' : '';
      return `<li class="a2c-step">
        <div class="a2c-step-text">
          <h4>${k + 1}. ${esc(st.title)}</h4>
          <p>${st.do}</p>
          ${st.warn ? `<p class="a2c-warn" role="note"><span aria-hidden="true">⚠️</span> ${esc(st.warn)}</p>` : ''}
          ${showBtn(s.path, sid, '▶ Show me')}
        </div>
        ${shot(s.path, sid, at, `${esc(s.title)}, step ${k + 1}: ${esc(st.title)}.${when} ${w('simulated')}.`)}
      </li>`;
    }).join('');
    return `<section class="panel a2c-setup" id="a2c-${s.id}" aria-labelledby="a2c-${s.id}-h">
      <h3 id="a2c-${s.id}-h"><span aria-hidden="true">${s.icon}</span> ${n}. ${esc(s.title)}</h3>
      <p>${esc(s.lede)}</p>
      <div class="a2c-guide">
        <p class="small"><strong>The guide says</strong> (from <a href="#a2c-start">the Main Menu → I/O Setup</a>):</p>
        <ol class="a2c-guide-list">${s.guide.map(g => `<li>${esc(g)}</li>`).join('')}<li>Save it in Show/Save Configuration.</li></ol>
        ${showBtn(s.path)}
      </div>
      <h4 class="a2c-steps-h">Step by step, on the A2's console</h4>
      <p class="small">It starts at the I/O Setup menu, on a station set up as the quick set-up leaves one: rain 1 mm a tip on Digital 3, the river in 50 mm steps on Analog 1.</p>
      <ol class="a2c-steps">${steps}</ol>
    </section>`;
  }

  function tipsHtml() {
    const a = tipRows('1', '0.2'), b = tipRows('0.2', '1');
    const cells = rows => rows.map(r => `<td class="${r.sent ? 'a2c-sent' : ''}">${esc(r.shows)}${r.sent ? '<br><span aria-label="sent">📡</span>' : ''}</td>`).join('');
    const sent = rows => rows.filter(r => r.sent).length;
    return `<section class="panel" id="a2c-tips" aria-labelledby="a2c-tips-h">
      <h3 id="a2c-tips-h"><span aria-hidden="true">🌧️</span> 6. Ten ${w('tip', 'tips')}, both ways</h3>
      <p>The simulator's rain gauge tipped ten times under each rain set-up: what the A2 shows after each tip, and 📡 where it sends a report.
        Set to every tip, the ten tips send ${sent(a)} reports; set to every 5 tips, ${sent(b)}. When the first of those comes depends on where the count
        stood before; after it, every fifth tip.</p>
      <div class="table-wrap"><table class="a2c-table a2c-tiptable">
        <caption>Digital 3 after each tip (simulated)</caption>
        <thead><tr><th scope="col">Set-up</th>${a.map((_, i) => `<th scope="col">Tip ${i + 1}</th>`).join('')}</tr></thead>
        <tbody>
          <tr><th scope="row"><a href="#a2c-rain1">🌧️ Every tip</a><br><span class="small">Scaling 1, Display Scaling 0.2</span></th>${cells(a)}</tr>
          <tr><th scope="row"><a href="#a2c-rain5">🖐️ Every 5 tips</a><br><span class="small">Scaling 0.2, Display Scaling 1</span></th>${cells(b)}</tr>
        </tbody></table></div>
      <p class="small">Try it yourself: <strong>Interactive</strong> on the ERT-A2 simulator, unit <em>Rain and river field station</em>, and the
        <strong>🌧️ Tip the rain gauge</strong> button.</p>
    </section>`;
  }

  function wordsHtml() {
    return `<details class="panel a2c-words" id="a2c-words">
      <summary><h3>What the words on this page mean</h3></summary>
      <dl>${Object.values(WORDS).map(([t, m]) => `<dt>${esc(t)}</dt><dd>${esc(m)}</dd>`).join('')}</dl>
    </details>`;
  }

  function render() {
    const io = typeof A2Firmware !== 'undefined' ? shot('cfg-river', 'c-io', null, `The I/O Setup menu: every input's ${w('raw')}, ID and ${w('value')}, then the inputs to pick from. ${w('simulated')}.`) : '';
    return `<div class="page a2c-page" id="a2c-page" style="--page-max:1100px">
      <h2 class="a2c-title"><span aria-hidden="true">🎚️</span> ERT-A2 sensor setup</h2>
      <p class="a2c-lede">Three ways to set up an ELPRO ERT-A2's rain gauge and river sensor, from a field reference guide for its configuration:
        a river level sent in ${w('step', 'steps')} rather than millimetres, and rain at 0.2 mm a ${w('tip')} — sent every tip, or every 5 tips.
        Each step shows the A2's console as you will see it, drawn by Flood-Net's <button type="button" class="link-btn" onclick="KbA2Config.showMe()">💾 ERT-A2 simulator</button>,
        where ▶ Show me plays it.</p>
      <nav class="a2c-toc" aria-label="On this page"><ol>
        <li><a href="#a2c-start">Where the changes are made</a></li>
        <li><a href="#a2c-four">The four settings</a></li>
        ${SETUPS.map(s => `<li><a href="#a2c-${s.id}">${s.icon} ${esc(s.title)}</a></li>`).join('')}
        <li><a href="#a2c-tips">Ten tips, both ways</a></li>
        <li><a href="#a2c-words">What the words mean</a></li>
      </ol></nav>

      <section class="panel" id="a2c-start" aria-labelledby="a2c-start-h">
        <h3 id="a2c-start-h"><span aria-hidden="true">🧭</span> 1. Where the changes are made</h3>
        <div class="a2c-step a2c-step--solo">
          <div class="a2c-step-text">
            <p>Log in on the A2's USB port (PuTTY, 9600 baud, <strong>a) Engineer</strong>). <strong>All configuration changes are made in
              ${w('io')}</strong>: from the Main Menu press <strong>b</strong>. Pick the input — <strong>c) Digital 3</strong> is the rain gauge,
              <strong>e) Analog 1</strong> the river sensor — and its menu lists the settings, the same letters on both.</p>
            <p>A prompt holds the setting as it is, the cursor after it: <strong>Enter</strong> keeps it; <strong>Backspace</strong> it away and type
              the new one to change it. The A2 says <strong>Config NOT Saved</strong> until it is saved.</p>
            <p><strong>Save every change in Show/Save Configuration</strong>: Enter back up to the Main Menu, <strong>g</strong>, then <strong>y</strong>
              at <em>Save Current Config? (y/n)</em>. Not saved, a change is lost when the console times out.</p>
          </div>
          ${io}
        </div>
      </section>

      <section class="panel" id="a2c-four" aria-labelledby="a2c-four-h">
        <h3 id="a2c-four-h"><span aria-hidden="true">🎛️</span> 2. The four settings</h3>
        <p>An input counts — tips, or steps of the river sensor — and the station sends that ${w('count')}. Four settings decide what is counted,
          what it is shown as, and when it is sent:</p>
        <ul class="a2c-four">
          <li>${w('scaling')} — what one tip adds to the count.</li>
          <li>${w('dscale')} — what one count is worth on the A2's screen and in its log.</li>
          <li>${w('units')} — the unit written after it.</li>
          <li>${w('sens')} — how far the count must move before the station sends.</li>
        </ul>
        <p>In the input's table, ${w('sensRow')} and Offset print the counts, then what they are worth — <code>1(50mm)</code> — and
          ${w('display')} the units. Only the count goes over the radio: Display Scaling and Display Units change what the A2 shows, not what
          it sends, so whoever reads the reports must know what a count is worth.</p>
        ${settingsTable()}
      </section>

      ${SETUPS.map((s, i) => setupHtml(s, i + 3)).join('')}
      ${tipsHtml()}

      <section class="panel small a2c-note" aria-labelledby="a2c-note-h">
        <h3 id="a2c-note-h">Where this came from</h3>
        <p>The three set-ups are a field reference guide's for the ERT-A2's configuration; each <em>The guide says</em> gives its lines, with one slip of the pen tidied. The
          console is Flood-Net's simulator, written from PuTTY logs of real ERT-A2s on host firmware v1.7. No log shows the <strong>Analog 1
          menu</strong> or the <strong>Display Scaling</strong> prompt, so those follow the guide and the Digital 3 menu beside them; how a
          real unit words them may differ a little. The station address, dates and readings on the screens are illustrations.</p>
      </section>
      ${wordsHtml()}
    </div>`;
  }

  function init() {}

  // ▶ Show me: the ERT-A2 simulator, on a demo, at a step.
  function showMe(path, sid) {
    if (typeof switchTab === 'function') switchTab('a2firmware');
    if (!path || typeof A2Firmware === 'undefined') return;
    A2Firmware.path(path, true);
    if (sid) { const k = A2Firmware.PATHS[path].steps.indexOf(sid); if (k >= 0) A2Firmware.step(k); }
  }

  return { render, init, showMe, tipRows, WORDS, SETUPS };
})();

if (typeof window !== 'undefined') window.KbA2Config = KbA2Config;
