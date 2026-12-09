// MegaNet — map-suspect.js
//
//   MapSuspect   🕵️ Suspect repeater, a Radio tool on the Stations map: mark
//                which stations send bad data and which don't (or got worse,
//                or better, from a date), and it ranks every repeater, and every
//                second hop between two repeaters, by how well it explains that
//                pattern — with the pass ranges on file, or with them set aside
//                for the case where a range has been opened that the records
//                don't show. Then it can simulate each hop of the leading
//                suspects with 〰️ Echoes' ray tracer and rank by what the
//                hills would do to the frames.
//
// After core.js, before init.js — index.html holds the order and the reasons.
// Reaches back to core.js for state, esc, escAttr, cssVar, announce, termHtml
// and acmaHaversineKm; across to suspect-finder.js for the points
// (SuspectFinder.score), map-fade.js for each hop's fade margin (MapFade.work,
// the figure the fade margin layer and the best repeater finder use),
// map-backbone.js for repeaterOpenWindows, map-multipath.js for the per-hop
// simulation (MapMultipath.simulate, openPair), link-budget.js for the Radio
// link card (LinkBudget.setOpen, pick), map-controls.js for the panel
// (MapChrome.panel), glyphs.js for its picture, and app.js for
// stationAlertIds, setDockTab, switchTab, mapNote and rerenderMapLegend. All of
// it from inside its own functions, so this file's position is free
// (`npm run toplevel`).
//
// ── Why this exists ──────────────────────────────────────────────────────────
// Flood-Net investigation 07 (northern NSW, Dec 2026): several stations send
// bad data, and one idea is that a repeater has had a pass range opened that
// it shouldn't have, so the copies of those stations now also go through a
// repeater with a poor path or poor gear. The pass ranges on file can't show
// that. The 'radio' mode sets them aside and asks only who could hear whom on
// the model; the bad hop may be the second one, so it weighs hops between
// repeaters as well. The worked example (PRESETS) loads the investigation's
// stations and marks.
//
// ── What it is not ───────────────────────────────────────────────────────────
// A guide to where to look first. Every figure is modelled (Longley–Rice over
// ~30 m terrain, omnidirectional antennas, the radios on file); nothing is
// measured, and points are not a measure of cause.

const MapSuspect = (function () {
  const LINE_PANE = 'mnSuspectLines', LINE_Z = 409;
  const PANE      = 'mnSuspect',      PANE_Z = 663;
  const DEF_KM = 60, MIN_KM = 10, MAX_KM = 120;
  const CONCURRENCY = 3;
  const SIM_TOP = 3;               // suspects whose hops are simulated
  const SIM_HOPS = 4;              // hops in per suspect, worst first
  const SHOWN = 10;
  const HIT_CAP = 8;
  const STORE = 'mn-suspect-v1';

  const MARKS = {
    bad: { text: 'Bad', colour: ['--map-fade-bad', '#e53935'] },
    worse: { text: 'Worse from', colour: ['--warn', '#f9a825'] },
    good: { text: 'Good', colour: ['--map-fade-good', '#00c853'] },
    better: { text: 'Better from', colour: ['--accent', '#0b5cab'] },
  };

  // The worked example: Flood-Net investigation 07's stations as the owner
  // marked them from the ARRO graphs, 9 Dec 2026 (dates unconfirmed).
  const PRESETS = {
    nnsw07: {
      name: 'Northern NSW, investigation 07',
      mode: 'radio',
      marks: {
        boat_harbour_rous_r: ['worse', '2026-07-01'], tyalgum_br_tya: ['worse', '2026-07-15'],
        banora_sewerage_tre: ['worse', '2026-09-25'], kynnumboon: ['bad'], cudgera_ck_potts: ['bad'],
        brays_creek_misty_mountain: ['good'], limpinwood_bald_mountain: ['good'], chillingham: ['good'],
        durrumbul_brunswick: ['good'], jiggi_gwynne_rd: ['good'],
        eungella_oxley_rive: ['better', '2026-07-01'], mullumbimby_chincoga: ['better', '2026-07-01'],
      },
    },
  };

  const cfg = load();
  let map = null, body = null, layer = null, lineLayer = null;
  let marks = new Map();   // station id → { mark, date }
  let hitQ = '';
  let job = null;          // { cancelled } while a pass is in flight
  let found = null;        // { result, hops: Map, reps, at, mode }
  let selectedId = null;
  let showAll = false;
  let sims = new Map();    // 'a>b' → { state: 'pending'|'done'|'failed', summary?, error? }
  let status = { kind: 'idle', text: '' };
  let simBusy = false;     // the leading suspects' hops being simulated

  function load() {
    let o = {};
    try { o = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (_) { o = {}; }
    return {
      mode: o.mode === 'radio' ? 'radio' : 'records',
      hearDb: Number.isFinite(o.hearDb) ? o.hearDb : 0,
      km: o.km > 0 ? o.km : DEF_KM,
      twoHop: o.twoHop !== false,
      simulate: o.simulate !== false,
      rank: o.rank === 'sim' ? 'sim' : 'points',
    };
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(cfg)); } catch (_) { /* private mode */ } }

  function okDb() { return isFinite(state.mapFadeOkDb) ? state.mapFadeOkDb : 6; }
  function goodDb() { return state.mapFadeGoodDb > 0 ? state.mapFadeGoodDb : 15; }
  function stations() { return (state.data && state.data.stations) || []; }
  function byId(id) { return stations().find(s => s.id === id) || null; }
  const placed = s => !!s && s.lat != null && s.lon != null;
  const isRep = s => !!s && Array.isArray(s.roles) && s.roles.includes('repeater') && !!s.repeater;
  const addrsOf = s => (typeof stationAlertIds === 'function' ? stationAlertIds(s) : []);
  const kmBetween = (a, b) => acmaHaversineKm(Number(a.lat), Number(a.lon), Number(b.lat), Number(b.lon));

  // ── The words ───────────────────────────────────────────────────────────────

  function words() {
    const O = okDb(), G = goodDb();
    return {
      suspect: 'A repeater, or a hop from one repeater on to another, that the bad copies could be made at: a poor path into it, poor gear there, or something on the air near it. A place to look first, never a finding.',
      points: `How well a suspect fits the marks: +2 for each bad station whose copies would go through it, +1 more if that station's own hop into it is under ${O} dB, −2 for each good station that would go through it too, +1 for a station that got better from a date within ${SuspectFinder.DATE_DAYS} days of one that got worse through it. A guide, not a measure of cause.`,
      explains: 'The bad stations (bad, or worse from a date) whose copies would go through this suspect, each with its modelled hop into it. A legacy ALERT frame has no checksum, so a frame damaged on any hop arrives as a real-looking reading.',
      against: 'Good stations whose copies would go through this suspect as well. A station that stays clean through a suspect is evidence against it.',
      records: 'Only the pass ranges on file: a repeater passes a station when one of its ALERT addresses is in the repeater\'s ranges and the modelled hop reaches it.',
      radio: 'The pass ranges set aside, for when one may have been opened that the records don\'t show: a repeater could pass any station it hears. Good stations count against it only when their addresses fall in the blocks of addresses the bad ones would need opened.',
      hear: 'The weakest modelled hop taken as heard, in dB of fade margin. 0 dB means the signal just reaches what the receiver needs; lower it to let in weaker hops, raise it to keep only strong ones.',
      second: 'A hop from one repeater on to another. The bad copies could be made on the second hop — the repeater that hears the first one — rather than on the first.',
      wayon: `The repeaters that could hear this one, with the modelled hop. Under ${O} dB is weak: where a second-hop problem could sit.`,
      margin: `Fade margin: how many dB the signal is modelled to arrive above what the receiver needs, one way. Good from ${G} dB, ok from ${O}, weak below. Modelled, not measured.`,
      block: 'The blocks of ALERT addresses the bad stations it hears hold. A pass range is a block, low to high; somebody would have had to open these for this repeater to pass them all.',
      worse: 'A station whose data got worse from the date given (on the ARRO graph, say). It counts as a bad station.',
      better: 'A station whose data got better from the date given. It fits a change at a suspect that also carries a station that got worse within a month of it.',
      sim: 'The hop run through 〰️ Echoes\' ray tracer: the ground that throws a copy of the signal on to the receiver, how much later and weaker each copy arrives, and 3,000 ALERT frames sent through the copies adding and cancelling, at the hop’s own fade margin (the one the finder worked out).',
      damaged: 'Of the simulated frames, the share that arrive with a wrong value or address that would pass as real (no checksum to catch it). Frames lost outright are not counted here.',
      fade: 'The deepest the echoes take the signal on 1 frame in 100, in dB against its average, as the copies add and cancel.',
      spread: 'Delay spread: how smeared in time the copies arrive, in µs, weighted by strength. A bit lasts 3,333 µs, so tens of µs smear nothing; echoes here matter by fading the signal.',
    };
  }

  const GLOSSARY = [
    ['suspect', 'Suspect'], ['points', 'Points'], ['explains', 'Explains'], ['against', 'Against'],
    ['records', 'Pass ranges on file'], ['radio', 'Radio links only'], ['hear', 'Heard at'],
    ['second', 'Second hop'], ['wayon', 'Ways on'], ['margin', 'Fade margin'], ['block', 'Address blocks'],
    ['worse', 'Worse from'], ['better', 'Better from'], ['sim', 'Simulated'], ['damaged', 'Damaged frames'],
    ['fade', 'Deepest fade'], ['spread', 'Delay spread'],
  ];
  function term(k, text) { return termHtml(text || (GLOSSARY.find(g => g[0] === k) || [k, k])[1], words()[k]); }
  function glossaryHtml() {
    const w = words();
    return `<details class="bestrep-words"><summary>What the words on this panel mean</summary>
      <dl>${GLOSSARY.map(([k, label]) => `<dt>${esc(label)}</dt><dd>${esc(w[k])}</dd>`).join('')}</dl>
    </details>`;
  }

  const dbText = v => (v == null || !isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`);
  const band = v => (v == null || !isFinite(v) ? 'none' : v >= goodDb() ? 'good' : v >= okDb() ? 'ok' : 'bad');
  const BANDS = { good: ['--map-fade-good', '#00e676'], ok: ['--map-fade-ok', '#ffab00'], bad: ['--map-fade-bad', '#e53935'], none: ['--muted', '#888888'] };
  const bandColour = b => cssVar(BANDS[b][0], BANDS[b][1]);
  const dbHtml = v => `<span class="suspect-db suspect-${band(v)}">${esc(dbText(v))}</span>`;
  const pct = v => (v == null || !isFinite(v) ? '—' : `${(v * 100).toFixed(v < 0.01 && v > 0 ? 1 : 0)}%`);

  // ── The marks ───────────────────────────────────────────────────────────────

  function hits() {
    const q = hitQ.trim().toLowerCase();
    if (!q) return [];
    return stations().filter(s => placed(s) && !marks.has(s.id)
      && (`${s.name} ${s.station_number || ''} ${s.id} ${addrsOf(s).join(' ')}`).toLowerCase().includes(q)).slice(0, HIT_CAP);
  }
  function hitsHtml() {
    return hits().map(s => `<button type="button" class="polar-hit" onclick="MapSuspect.add('${escAttr(s.id)}')">${esc(s.station_number ? `${s.station_number} - ` : '')}${esc(s.name)}</button>`).join('');
  }

  function marksHtml() {
    if (!marks.size) return '<p class="small txt-muted">No stations marked yet. Add them below, or load the worked example.</p>';
    const rows = [...marks.entries()].map(([id, m]) => {
      const s = byId(id);
      const dated = m.mark === 'worse' || m.mark === 'better';
      return `<tr>
        <td>${esc(s ? `${s.station_number ? `${s.station_number} - ` : ''}${s.name}` : id)}${isRep(s) ? ' <span class="small txt-muted">(repeater)</span>' : ''}</td>
        <td><select aria-label="How ${escAttr(s ? s.name : id)}'s data looks" onchange="MapSuspect.mark('${escAttr(id)}', this.value)">
          ${Object.entries(MARKS).map(([k, v]) => `<option value="${k}" ${m.mark === k ? 'selected' : ''}>${esc(v.text)}</option>`).join('')}
        </select></td>
        <td>${dated ? `<input type="date" value="${esc(m.date || '')}" aria-label="From when"
              onchange="MapSuspect.date('${escAttr(id)}', this.value)">` : ''}</td>
        <td><button type="button" class="link-btn" aria-label="Take ${escAttr(s ? s.name : id)} off the list"
              onclick="MapSuspect.remove('${escAttr(id)}')">✕</button></td>
      </tr>`;
    }).join('');
    const n = k => [...marks.values()].filter(m => m.mark === k).length;
    return `<table class="suspect-marks"><thead><tr><th>Station</th><th>Its data</th><th>From</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <p class="small txt-muted">${n('bad') + n('worse')} bad (${n('worse')} ${term('worse', 'worse from a date')}), ${n('good')} good,
        ${n('better')} ${term('better', 'better from a date')}.</p>`;
  }

  // ── The run ─────────────────────────────────────────────────────────────────

  function readiness() {
    if (!state.data) return { ok: false, why: 'No stations are loaded.' };
    const ms = [...marks.entries()].map(([id, m]) => ({ s: byId(id), m })).filter(x => placed(x.s));
    if (!ms.some(x => x.m.mark === 'bad' || x.m.mark === 'worse')) return { ok: false, why: 'Mark at least one station as bad, or worse from a date.' };
    if (typeof MapFade === 'undefined' || !MapFade.work) return { ok: false, why: 'The fade margin model is not loaded.' };
    return { ok: true, ms };
  }

  async function lanes(list, n, fn, mine) {
    let i = 0;
    const lane = async () => { while (i < list.length && !mine.cancelled) await fn(list[i++]); };
    await Promise.all(Array.from({ length: Math.min(n, list.length) }, lane));
  }

  function setStatus(kind, text) {
    status = { kind, text: text || '' };
    const el = document.getElementById('suspect-status');
    if (el) el.innerHTML = statusHtml();
    const btn = document.getElementById('suspect-run');
    if (btn) btn.disabled = kind === 'running' || !readiness().ok;
    const cancel = document.getElementById('suspect-cancel');
    if (cancel) cancel.hidden = kind !== 'running';
  }
  function statusHtml() {
    if (status.kind === 'running') return `<span class="busy-dot" aria-hidden="true"></span> ${esc(status.text)}`;
    if (status.kind === 'blocked') return `⚠️ ${esc(status.text)}`;
    if (!found) return esc(readiness().ok ? 'Ready: press Find the suspects.' : readiness().why);
    return esc(status.text);
  }

  async function run() {
    const r = readiness();
    if (!r.ok) { setStatus('blocked', r.why); return false; }
    if (job) job.cancelled = true;
    const mine = job = { cancelled: false };
    found = null; selectedId = null; showAll = false;
    const marked = r.ms.map(x => x.s);
    // Every repeater within the distance of any marked station.
    const reps = stations().filter(s => isRep(s) && placed(s) && marked.some(m => kmBetween(m, s) <= cfg.km));
    const hops = new Map();
    const pairs = [];
    for (const s of marked) for (const rp of reps) if (s.id !== rp.id && kmBetween(s, rp) <= cfg.km) pairs.push([s, rp]);
    let done = 0;
    const work = async ([a, b]) => {
      let fig = null;
      try { fig = await MapFade.work(a, b); } catch (_) { fig = null; }
      if (mine.cancelled) return;
      hops.set(`${a.id}>${b.id}`, fig && fig.margin != null ? fig.margin : null);
      done++;
      if (done % 3 === 0 || done === total) setStatus('running', `Working out each station's hop to the repeaters near it — ${done} of ${total}`);
    };
    let total = pairs.length;
    setStatus('running', `Working out each station's hop to the repeaters near it — 0 of ${total}`);
    render();
    await lanes(pairs, CONCURRENCY, work, mine);
    if (mine.cancelled) return false;
    // The hops on: from each repeater that hears a bad station, to every other.
    if (cfg.twoHop) {
      const badIds = new Set(r.ms.filter(x => x.m.mark === 'bad' || x.m.mark === 'worse').map(x => x.s.id));
      const firsts = reps.filter(rp => [...badIds].some(id => { const v = hops.get(`${id}>${rp.id}`); return v != null && v >= cfg.hearDb; }));
      const lm = state.mapMaxLinkKm > 0 ? state.mapMaxLinkKm : 100;
      const on = [];
      for (const a of firsts) for (const b of reps) if (a.id !== b.id && kmBetween(a, b) <= lm && !hops.has(`${a.id}>${b.id}`)) on.push([a, b]);
      done = 0; total = on.length;
      setStatus('running', `Working out the hops between repeaters — 0 of ${total}`);
      await lanes(on, CONCURRENCY, async p => {
        await work(p);
        if (!mine.cancelled && done % 3 === 0) setStatus('running', `Working out the hops between repeaters — ${done} of ${total}`);
      }, mine);
      if (mine.cancelled) return false;
    }
    const input = {
      stations: r.ms.map(x => ({ id: x.s.id, name: x.s.name, addrs: addrsOf(x.s), mark: x.m.mark, date: x.m.date || null })),
      repeaters: reps.map(s => ({ id: s.id, name: s.name, windows: typeof repeaterOpenWindows === 'function' ? repeaterOpenWindows(s.repeater) : [] })),
      hop: (a, b) => (hops.has(`${a}>${b}`) ? hops.get(`${a}>${b}`) : null),
    };
    const result = SuspectFinder.score(input, { mode: cfg.mode, hearDb: cfg.hearDb, okDb: okDb(), twoHop: cfg.twoHop });
    found = { result, hops, reps, mode: cfg.mode, at: Date.now() };
    selectedId = result.suspects.length ? result.suspects[0].id : null;
    job = null;
    setStatus('done', result.suspects.length
      ? `${result.suspects.length} suspect${result.suspects.length === 1 ? '' : 's'} for ${result.bad} bad station${result.bad === 1 ? '' : 's'}.`
      : 'No repeater within reach would hear any of the bad stations on the model.');
    draw(); render();
    if (typeof rerenderMapLegend === 'function') rerenderMapLegend();
    if (result.suspects[0]) announce(`First suspect: ${nameOf(result.suspects[0])}, ${result.suspects[0].points} points.`);
    if (cfg.simulate) simulateTop(mine);
    return true;
  }

  // ── The simulation of each hop ──────────────────────────────────────────────
  // The leading suspects' hops through 〰️ Echoes' ray tracer, one at a time
  // (each fetches its terrain), kept by pair so a hop on two suspects is run
  // once.

  function hopsOf(sp) {
    const into = sp.kind === 'hop' ? sp.r1 : sp.r1;
    const ins = sp.explains.slice().sort((a, b) => a.db - b.db).slice(0, SIM_HOPS).map(x => [x.id, into]);
    if (sp.kind === 'hop') ins.push([sp.r1, sp.r2]);
    else if (sp.onward && sp.onward.length) {
      const weakest = sp.onward.slice().sort((a, b) => a.db - b.db)[0];
      ins.push([sp.r1, weakest.id]);
    }
    return ins;
  }

  async function simulateTop(mine) {
    if (typeof MapMultipath === 'undefined' || !MapMultipath.simulate || !found) return;
    const top = found.result.suspects.slice(0, SIM_TOP);
    const todo = [];
    for (const sp of top) for (const [a, b] of hopsOf(sp)) { const k = `${a}>${b}`; if (!sims.has(k) && !todo.some(t => t.k === k)) todo.push({ k, a, b }); }
    let n = 0;
    simBusy = true;
    try {
    for (const t of todo) {
      if (mine.cancelled || job) return;
      sims.set(t.k, { state: 'pending' });
      setStatus('running', `Simulating each hop of the first ${top.length} suspects with Echoes — ${++n} of ${todo.length}`);
      let out;
      try { out = await MapMultipath.simulate(t.a, t.b, { marginDb: marginOf(t.a, t.b) }); } catch (e) { out = { ok: false, error: String(e) }; }
      if (mine.cancelled) return;
      sims.set(t.k, out.ok ? { state: 'done', summary: out.summary } : { state: 'failed', error: out.error });
      render();
    }
    } finally { simBusy = false; }
    if (!mine.cancelled && !job) setStatus('done', `${found.result.suspects.length} suspects; the hops of the first ${top.length} simulated.`);
    render();
  }

  // The hop's fade margin as the finder worked it out (MapFade), for the
  // simulation to send its frames at.
  function marginOf(a, b) {
    const v = found && found.hops.get(`${a}>${b}`);
    return v != null && Number.isFinite(v) ? v : undefined;
  }

  // A suspect's worst simulated hop, for ranking by the simulation.
  function simOf(sp) {
    const got = hopsOf(sp).map(([a, b]) => sims.get(`${a}>${b}`)).filter(x => x && x.state === 'done').map(x => x.summary);
    if (!got.length) return null;
    return {
      damaged: Math.max(...got.map(g => g.damaged || 0)),
      fade: Math.min(...got.map(g => g.fadeP1)),
      spread: Math.max(...got.map(g => g.spreadUs || 0)),
      n: got.length,
    };
  }

  function ranked() {
    if (!found) return [];
    const list = found.result.suspects.slice();
    if (cfg.rank === 'sim') {
      list.sort((a, b) => {
        const sa = simOf(a), sb = simOf(b);
        if (!sa !== !sb) return sa ? -1 : 1;
        if (sa && sb && sb.damaged !== sa.damaged) return sb.damaged - sa.damaged;
        if (sa && sb && sa.fade !== sb.fade) return sa.fade - sb.fade;
        return a.rank - b.rank;
      });
    }
    return list;
  }

  // ── The panel ───────────────────────────────────────────────────────────────

  function nameOf(sp) { return sp.kind === 'hop' ? `${sp.r1Name} → ${sp.r2Name}` : sp.r1Name; }

  function hopRowHtml(a, b, db, note) {
    const sa = byId(a), sb = byId(b);
    const sim = sims.get(`${a}>${b}`);
    const s = sim && sim.state === 'done' ? sim.summary : null;
    return `<li>
      <span>${esc(sa ? sa.name : a)} → ${esc(sb ? sb.name : b)}</span> ${dbHtml(db)}${note ? ` <span class="small txt-muted">${esc(note)}</span>` : ''}
      ${s ? `<span class="small suspect-sim">${term('damaged', 'damaged')} ${pct(s.damaged)} · ${term('fade', 'fade')} ${s.fadeP1.toFixed(0)} dB ·
        ${term('spread', 'spread')} ${s.spreadUs.toFixed(1)} µs · ${s.echoes} echo${s.echoes === 1 ? '' : 'es'}</span>`
        : sim && sim.state === 'pending' ? '<span class="small txt-muted">simulating…</span>'
        : sim && sim.state === 'failed' ? `<span class="small txt-muted">not simulated: ${esc(sim.error || '')}</span>` : ''}
      <span class="suspect-links">
        <button type="button" class="link-btn" onclick="MapSuspect.openLink('${escAttr(a)}','${escAttr(b)}')" title="Open this hop in the Radio link card">〽️ Radio link</button>
        <button type="button" class="link-btn" onclick="MapSuspect.openEchoes('${escAttr(a)}','${escAttr(b)}')" title="Open this hop in Echoes, traced">〰️ Echoes</button>
        ${!s && !(sim && sim.state === 'pending') ? `<button type="button" class="link-btn" onclick="MapSuspect.simulate('${escAttr(a)}','${escAttr(b)}')" title="Run this hop through Echoes' ray tracer here">Simulate</button>` : ''}
      </span>
    </li>`;
  }

  function detailHtml(sp) {
    const into = sp.r1;
    const lines = sp.explains.map(x => hopRowHtml(x.id, into, x.db, x.mark === 'worse' ? 'got worse' : ''));
    const against = sp.against.map(x => hopRowHtml(x.id, into, x.db, 'good'));
    return `<div class="suspect-detail">
      <p class="small"><b>${term('explains')}</b> ${sp.explains.length} of ${found.result.bad} bad station${found.result.bad === 1 ? '' : 's'}${
        sp.missed.length ? ` — not ${sp.missed.map(m => esc(m.name)).join(', ')}` : ''}.</p>
      <ul class="suspect-hops">${lines.join('')}</ul>
      ${sp.kind === 'hop' ? `<p class="small"><b>${term('second')}</b></p><ul class="suspect-hops">${hopRowHtml(sp.r1, sp.r2, sp.hopDb, '')}</ul>` : ''}
      ${against.length ? `<p class="small"><b>${term('against')}</b></p><ul class="suspect-hops">${against.join('')}</ul>` : ''}
      ${sp.better.length ? `<p class="small">${term('better', 'Got better')} through it: ${sp.better.map(x => `${esc(x.name)} (${esc(x.date || '')})`).join(', ')}.</p>` : ''}
      ${sp.blocks ? `<p class="small">${term('block')}: ${sp.blocks.map(b => (b[0] === b[1] ? b[0] : `${b[0]}–${b[1]}`)).join(', ')}${
        sp.recorded ? '' : ' — not all in its pass ranges on file'}.</p>` : ''}
      ${sp.onward && sp.onward.length ? `<p class="small"><b>${term('wayon')}</b>: ${sp.onward.slice(0, 6).map(x =>
        `${esc(x.name)} ${dbHtml(x.db)}`).join(', ')}</p>
        <ul class="suspect-hops">${hopRowHtml(sp.r1, sp.onward.slice().sort((a, b) => a.db - b.db)[0].id,
          sp.onward.slice().sort((a, b) => a.db - b.db)[0].db, 'its weakest way on')}</ul>` : ''}
    </div>`;
  }

  function resultHtml(sp, i) {
    const on = sp.id === selectedId;
    const sim = simOf(sp);
    return `<li class="suspect-row${on ? ' is-on' : ''}">
      <button type="button" class="suspect-head" aria-expanded="${on}" onclick="MapSuspect.select('${escAttr(sp.id)}')">
        <b>${i + 1}. ${esc(nameOf(sp))}</b>
        <span class="small">${sp.points} ${term('points', 'pts')} · ${term('explains', 'explains')} ${sp.explains.length}/${found.result.bad}
          ${sp.against.length ? ` · ${term('against', 'against')} ${sp.against.length}` : ''}
          ${sp.weakest != null ? ` · weakest in ${dbText(sp.weakest)}` : ''}
          ${sp.kind === 'hop' ? ` · ${term('second', 'second hop')} ${dbText(sp.hopDb)}` : ''}
          ${!sp.recorded ? ' · <span class="suspect-flag" title="Some of these stations are not in this repeater\'s pass ranges on file: it would need a range opened.">not on record</span>' : ''}
          ${sim ? ` · ${term('sim', 'simulated')}: worst ${pct(sim.damaged)} damaged` : ''}</span>
      </button>
      ${on ? detailHtml(sp) : ''}
    </li>`;
  }

  function panelHtml() {
    if (!state.data) return '<p class="filter-note">No stations are loaded.</p>';
    const list = ranked();
    const shown = showAll ? list : list.slice(0, SHOWN);
    const ready = readiness();
    return `<div class="sites-panel suspect-panel" data-tour="suspect-panel">
      <p class="small">Mark the stations whose data is bad and those whose data is fine. This ranks every repeater, and every
        ${term('second', 'second hop')} between two, by how well it explains the pattern — the copies of every bad station going
        through it, and none of the good ones.</p>
      <fieldset class="sites-fs">
        <legend>The stations</legend>
        <div class="sites-row">
          <button type="button" onclick="MapSuspect.preset('nnsw07')" title="Investigation 07's stations as the owner marked them from the ARRO graphs, dates unconfirmed">Load the worked example: ${esc(PRESETS.nnsw07.name)}</button>
          <button type="button" onclick="MapSuspect.addSelected()">Add the selected station</button>
          <a class="small" href="investigations/2026-12-northern-nsw-bad-routes.html" target="_blank" rel="noopener">Read investigation 07 ↗</a>
        </div>
        <div class="sites-row">
          <input type="search" id="suspect-find" class="polar-find" autocomplete="off" spellcheck="false" value="${esc(hitQ)}"
                 placeholder="Add a station: name, number or ALERT address" aria-label="Add a station by name, station number or ALERT address"
                 oninput="MapSuspect.setSearch(this.value)">
        </div>
        <div class="polar-hits" id="suspect-hits" aria-live="polite">${hitsHtml()}</div>
        <div id="suspect-marks">${marksHtml()}</div>
      </fieldset>
      <fieldset class="sites-fs">
        <legend>Who passes what</legend>
        <label class="filter-field"><input type="radio" name="suspect-mode" value="records" ${cfg.mode === 'records' ? 'checked' : ''}
          onchange="MapSuspect.set('mode', 'records')"> ${term('records')}</label>
        <label class="filter-field"><input type="radio" name="suspect-mode" value="radio" ${cfg.mode === 'radio' ? 'checked' : ''}
          onchange="MapSuspect.set('mode', 'radio')"> ${term('radio', 'Ignore the pass ranges: radio links only')}</label>
        <label class="draw-field"><span>${term('hear')}</span>
          <input type="number" id="suspect-hear" value="${cfg.hearDb}" step="1" min="-20" max="30" onchange="MapSuspect.set('hearDb', this.value)">
          <b class="lb-flag">dB</b></label>
        <label class="draw-field"><span>Repeaters within</span>
          <input type="number" id="suspect-km" value="${cfg.km}" step="5" min="${MIN_KM}" max="${MAX_KM}" onchange="MapSuspect.set('km', this.value)">
          <b class="lb-flag">km</b></label>
        <label class="filter-field"><input type="checkbox" ${cfg.twoHop ? 'checked' : ''} onchange="MapSuspect.set('twoHop', this.checked)">
          Weigh ${term('second', 'second hops')} too</label>
        <label class="filter-field"><input type="checkbox" ${cfg.simulate ? 'checked' : ''} onchange="MapSuspect.set('simulate', this.checked)">
          ${term('sim', 'Simulate')} the first ${SIM_TOP} suspects' hops with 〰️ Echoes</label>
        <label class="filter-field"><span>Rank by</span>
          <select onchange="MapSuspect.set('rank', this.value)">
            <option value="points" ${cfg.rank === 'points' ? 'selected' : ''}>Points: who hears whom</option>
            <option value="sim" ${cfg.rank === 'sim' ? 'selected' : ''}>The simulation: worst hop's damaged frames</option>
          </select></label>
      </fieldset>
      <div class="sites-actions">
        <button type="button" id="suspect-run" class="primary" onclick="MapSuspect.run()" ${ready.ok && status.kind !== 'running' ? '' : 'disabled'}>Find the suspects</button>
        <button type="button" id="suspect-cancel" onclick="MapSuspect.cancel()" ${status.kind === 'running' ? '' : 'hidden'}>Cancel</button>
        <button type="button" onclick="MapSuspect.clear()" ${marks.size || found ? '' : 'disabled'}>Clear</button>
      </div>
      <p class="filter-note" id="suspect-status" aria-live="polite">${statusHtml()}</p>
      ${found ? `<p class="small txt-muted">${found.mode === 'radio' ? 'Pass ranges set aside' : 'Pass ranges on file'}; heard at ${dbText(found.result.hearDb)} or better.
        ${term('points', 'Points')}: +2 each bad station through it, +1 if its hop in is under ${okDb()} dB, −2 each good one, +1 a station that got better near the date one got worse.</p>
        <ol class="sites-results suspect-results">${shown.map(resultHtml).join('')}</ol>
        ${list.length > SHOWN ? `<button type="button" class="link-btn" onclick="MapSuspect.toggleAll()">${showAll ? `Show the first ${SHOWN}` : `Show all ${list.length}`}</button>` : ''}` : ''}
      ${glossaryHtml()}
      <p class="filter-note">Indicative: ~30 m terrain and omnidirectional antennas, the fade margin layer's model, and nothing measured. Points are a guide to where to look first, not a measure of cause.</p>
    </div>`;
  }

  function render() {
    if (!body) return;
    const focusId = document.activeElement && body.contains(document.activeElement) ? document.activeElement.id : null;
    body.innerHTML = panelHtml();
    if (focusId) { const el = document.getElementById(focusId); if (el) el.focus({ preventScroll: true }); }
  }

  // ── Drawing ─────────────────────────────────────────────────────────────────

  function clearLayers() {
    if (layer) { layer.remove(); layer = null; }
    if (lineLayer) { lineLayer.remove(); lineLayer = null; }
  }

  function draw() {
    clearLayers();
    if (!map || typeof L === 'undefined') return;
    if (!map.getPane(LINE_PANE)) { const p = map.createPane(LINE_PANE); p.style.zIndex = LINE_Z; p.style.pointerEvents = 'none'; }
    if (!map.getPane(PANE)) map.createPane(PANE).style.zIndex = PANE_Z;
    lineLayer = L.layerGroup([], { pane: LINE_PANE }).addTo(map);
    layer = L.layerGroup([], { pane: PANE }).addTo(map);
    const sp = found && found.result.suspects.find(x => x.id === selectedId);
    if (sp) {
      const r1 = byId(sp.r1), r2 = sp.r2 ? byId(sp.r2) : null;
      const line = (a, b, db, dash, w) => {
        if (!placed(a) || !placed(b)) return;
        L.polyline([[a.lat, a.lon], [b.lat, b.lon]], {
          pane: LINE_PANE, color: bandColour(band(db)), weight: w || 3, opacity: 0.9, dashArray: dash || null, interactive: false,
        }).addTo(lineLayer);
      };
      for (const x of sp.explains) line(byId(x.id), r1, x.db, null, 3.5);
      for (const x of sp.against) line(byId(x.id), r1, x.db, '4 6', 2);
      if (r2) line(r1, r2, sp.hopDb, null, 5);
      for (const r of [r1, r2]) {
        if (!placed(r)) continue;
        L.circleMarker([r.lat, r.lon], { pane: PANE, radius: 14, color: cssVar('--map-fade-bad', '#e53935'), weight: 3, fill: false })
          .bindTooltip(`Suspect: ${esc(r.name)}`).addTo(layer);
      }
    }
    for (const [id, m] of marks) {
      const s = byId(id);
      if (!placed(s)) continue;
      const c = cssVar(MARKS[m.mark].colour[0], MARKS[m.mark].colour[1]);
      L.circleMarker([s.lat, s.lon], { pane: PANE, radius: 7, color: '#000', weight: 1, fillColor: c, fillOpacity: 0.95 })
        .bindTooltip(`${esc(s.name)} — ${esc(MARKS[m.mark].text)}${m.date ? ` ${esc(m.date)}` : ''}`).addTo(layer);
    }
  }

  function legendHtml() {
    if (!found && !marks.size) return '';
    return `<span class="legend-item"><span class="small">🕵️ Suspect repeater — dots: the marked stations (red bad, amber worse from a date,
      green good, blue better from a date); red ring: the suspect picked; lines: each station's modelled hop into it, coloured by fade margin
      (green ${goodDb()} dB or more, yellow ${okDb()}, red below), dashed for good stations that would go through it too.</span></span>`;
  }

  // ── Opening the other tools ─────────────────────────────────────────────────

  function openPane(panel, dockKey) {
    const wrap = document.querySelector(`.mn-mapctl[data-panel="${panel}"]`);
    if (!wrap) return false;
    if (wrap.classList.contains('is-docked')) { if (typeof setDockTab === 'function') setDockTab(dockKey); }
    else if (!wrap.classList.contains('is-open')) { const btn = wrap.querySelector('.mn-mapctl-btn'); if (btn) btn.click(); }
    return true;
  }

  function onStations(go) {
    if (state.activeTab === 'stations' && map) { go(); return; }
    if (typeof switchTab === 'function') switchTab('stations');
    let tries = 0;
    const step = () => { if (map && document.querySelector('.mn-mapctl[data-panel="suspect"]')) go(); else if (++tries < 40) setTimeout(step, 100); };
    setTimeout(step, 60);
  }

  // ── The API ─────────────────────────────────────────────────────────────────

  return {
    attach(m) {
      map = m;
      MapChrome.panel(m, {
        id: 'suspect', icon: '🕵️', dockIcon: Glyphs.rail('suspect'), title: 'Suspect repeater',
        btnLabel: 'Suspect repeater — which repeater or hop could explain the stations sending bad data',
        group: 'tools', order: 27.5,
        html: () => panelHtml(),
        onMount(el) { body = el; },
      });
      draw();
    },
    detach() {
      if (job) { job.cancelled = true; job = null; }
      clearLayers();
      body = null;
      map = null;
    },
    active() { return !!found; },
    live() { return marks.size > 0 || !!job || !!found; },
    legendHtml,
    run,
    cancel() { if (job) { job.cancelled = true; job = null; } setStatus('idle', 'Cancelled.'); render(); },
    clear() {
      if (job) { job.cancelled = true; job = null; }
      marks = new Map(); found = null; selectedId = null; hitQ = ''; status = { kind: 'idle', text: '' };
      draw(); render();
      if (typeof rerenderMapLegend === 'function') rerenderMapLegend();
    },
    preset(key) {
      const p = PRESETS[key];
      if (!p) return;
      marks = new Map();
      let missing = 0;
      for (const [id, [mark, date]] of Object.entries(p.marks)) { if (byId(id)) marks.set(id, { mark, date: date || '' }); else missing++; }
      cfg.mode = p.mode; save();
      found = null; selectedId = null;
      draw(); render();
      if (missing && map && typeof mapNote === 'function') mapNote(`${missing} of the example's stations are not in the station list.`, 4000);
    },
    // A list of marks from elsewhere (a saved set, the agent of a page):
    // [{ id, mark, date? }]. Stations not in the list are skipped.
    loadMarks(list) {
      marks = new Map();
      for (const x of list || []) if (x && byId(x.id) && MARKS[x.mark]) marks.set(x.id, { mark: x.mark, date: x.date || '' });
      found = null; selectedId = null; draw(); render();
      return marks.size;
    },
    add(id) {
      if (!byId(id)) return;
      if (!marks.has(id)) marks.set(id, { mark: 'bad', date: '' });
      hitQ = ''; found = null; draw(); render();
    },
    addSelected() {
      const id = state.selectedId;
      if (!id || !byId(id)) { if (map && typeof mapNote === 'function') mapNote('Select a station on the map or in the station list first.', 4000); return; }
      this.add(id);
    },
    remove(id) { marks.delete(id); found = null; draw(); render(); },
    mark(id, v) { const m = marks.get(id); if (m && MARKS[v]) { m.mark = v; found = null; draw(); render(); } },
    date(id, v) { const m = marks.get(id); if (m) { m.date = String(v || ''); found = null; } },
    setSearch(v) { hitQ = String(v || ''); const el = document.getElementById('suspect-hits'); if (el) el.innerHTML = hitsHtml(); },
    set(key, value) {
      if (key === 'mode') cfg.mode = value === 'radio' ? 'radio' : 'records';
      else if (key === 'hearDb') { const v = Number(value); if (Number.isFinite(v)) cfg.hearDb = v; }
      else if (key === 'km') { const v = Number(value); if (v >= MIN_KM && v <= MAX_KM) cfg.km = v; }
      else if (key === 'twoHop') cfg.twoHop = !!value;
      else if (key === 'simulate') cfg.simulate = !!value;
      else if (key === 'rank') { cfg.rank = value === 'sim' ? 'sim' : 'points'; save(); render(); return; }
      save();
      if (found) { found = null; selectedId = null; draw(); }
      render();
    },
    select(id) { selectedId = selectedId === id ? null : id; draw(); render(); },
    toggleAll() { showAll = !showAll; render(); },
    async simulate(a, b) {
      if (typeof MapMultipath === 'undefined' || !MapMultipath.simulate) return;
      const k = `${a}>${b}`;
      sims.set(k, { state: 'pending' }); render();
      const out = await MapMultipath.simulate(a, b, { marginDb: marginOf(a, b) });
      sims.set(k, out.ok ? { state: 'done', summary: out.summary } : { state: 'failed', error: out.error });
      render();
    },
    openLink(a, b) {
      if (typeof LinkBudget === 'undefined') return;
      if (typeof setDockTab === 'function') setDockTab('paths');
      if (LinkBudget.setOpen) LinkBudget.setOpen(true);
      LinkBudget.pick('a', a);
      LinkBudget.pick('b', b);
    },
    openEchoes(a, b) {
      if (typeof MapMultipath === 'undefined' || !MapMultipath.openPair) return;
      openPane('multipath', 'map-multipath');
      MapMultipath.openPair(a, b);
    },
    // From anywhere (the search, a station card): the tool open, with this
    // station added.
    openFor(id) { onStations(() => { openPane('suspect', 'map-suspect'); if (id) this.add(id); }); },
    // For tests and the agent of a page.
    result() { return found ? { mode: found.mode, suspects: ranked().map(s => ({ ...s, sim: simOf(s) })) } : null; },
    marks() { return [...marks.entries()].map(([id, m]) => ({ id, ...m })); },
    sims() { return [...sims.entries()].map(([k, v]) => ({ k, ...v })); },
    busy() { return !!job || simBusy; },
  };
})();
if (typeof window !== 'undefined') window.MapSuspect = MapSuspect;
