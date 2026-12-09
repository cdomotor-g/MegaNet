// MegaNet — map-multipath.js
//
//   MapMultipath   〰️ Echoes, a Radio tool on the Stations map: one station's
//                  signal going out, meeting the land, and arriving at its
//                  target by more than one way. A ring (a dome in 3-D)
//                  spreads from the station; where it reaches a patch of
//                  ground that throws a copy of the signal on to the target,
//                  that patch flashes and the whole bent path — station to
//                  patch to target — appears at once. Beside it, what the
//                  echoes would do to the signal and to ALERT frames, and,
//                  where the network has heard this station, what it heard.
//
// After core.js, before init.js — index.html holds the order and the reasons.
// Reaches back to core.js for state, esc, escAttr, cssVar, announce and
// termHtml; across to terrain.js for Terrain.grid, multipath.js for the sums
// (Multipath.trace, fades, frames, timing, groundAt), path-profile.js for
// rmSystemOf, stationAntenna, radioDefaults, wattsToDbm, fsplDb and
// PATH_DEFAULT_MHZ, link-budget.js for LB_DEFAULT_LOSS_DB and
// LB_DEFAULT_RX_DBM, bit-model.js for BitModel.layout, map-hops.js for the
// station's first hops (MapHops.firstHops), map-controls.js for the panel
// (MapChrome.panel), glyphs.js for its picture, datastore.js for dbSelect
// and dbRpc (the comparison), and app.js for mapNote and rerenderMapLegend.
// map-3d.js hands it the 3-D map (on3d, off3d). All of it from inside its own
// functions — the IIFE body only declares — so this file's position among
// the modules is free (`npm run toplevel`).
//
// ── What is drawn ────────────────────────────────────────────────────────────
// The animation is slowed light. Its clock runs the ring out to the distance
// the slider sets (40 km to start, DEFAULT_KM) in a
// few seconds, and the readout gives the real time the ring stands for —
// 100 km is 334 µs. Each echo flashes when the ring reaches its patch of
// ground, and from then its path is drawn: the leg out as a solid line, the
// leg on to the target the same, both at once, because the time the second
// leg takes is not what the picture is about — where the echo came from is.
// The direct path appears when the ring reaches the target. Then the ring
// carries on to its edge, holds, and starts again.
//
// Mirror bounces (solid) and hillside scatter (dashed) are drawn alike but
// told apart: multipath.js says why there are two kinds.
//
// ── What it costs ────────────────────────────────────────────────────────────
// One terrain lattice over the circle (Terrain.grid, the tiles the polar plot
// uses, ~20 tiles for 100 km), then a second or two of arithmetic. The
// animation moves one circle and a few dots a frame, and in 3-D changes three
// numbers a frame on the graphics card; it stops when the tool is cleared, the
// map goes, or the page is hidden.

const MapMultipath = (function () {
  const PANE = 'mn-multipath';
  const PANE_Z = 645;
  const LATTICE = 512;           // nodes on the long side of the box
  const SNR_AT_THRESHOLD = 10;   // dB Eb/N0 assumed at a receiver's rated threshold
  const SPEEDS = { slow: 12, normal: 6, fast: 3 };   // seconds for the ring to reach its edge
  const HOLD_S = 2.5;
  const SPARK_S = 0.9;
  const DATA_DAYS = 30;
  const DEFAULT_KM = 40;          // how far out the ring goes until the slider says otherwise

  // The words on this tool that mean something particular here.
  const WORDS = {
    echo: 'A second copy of the signal that reaches the target the long way round — off a patch of ground — rather than straight there.',
    bounce: 'An echo off ground tilted just right to act as a mirror between the two antennas (angle in equals angle out). Usually near the straight line, on a valley floor or a gentle slope. Drawn solid.',
    scatter: 'An echo from a hillside both antennas can see, throwing a little of the signal every way. Much weaker than a bounce, but from farther off and later. Drawn dashed.',
    extra: 'How much longer the echo\'s path is than the straight path, in kilometres. Light covers 0.3 km in a microsecond.',
    late: 'How long after the straight signal the echo arrives, in microseconds (millionths of a second). One bit at 300 baud lasts 3,333 µs.',
    ofbit: 'The echo\'s lateness as a share of one bit. Under a few percent, the echo cannot smear one bit into the next; what it does instead is add to or cancel the straight signal.',
    strength: 'How strong the echo is against the straight signal, in dB. 0 dB is as strong; −6 dB is half as strong; −20 dB a tenth. Above 0 the echo is stronger, which happens when the straight path is blocked.',
    turns: 'How many times the echo goes from adding to cancelling and back as the air\'s bending changes over a day. One or more means fades that come and go with the weather.',
    fade: 'How far the signal at the target dips below or rises above its average as the echoes line up with the straight signal or against it.',
    clean: 'A frame read exactly as sent.',
    rejected: 'A frame with bits wrong that its start, stop or check bits gave away, so the receiver threw it out. Lost data, but no wrong number.',
    ghost: 'A frame with bits wrong in the address that still passed its checks: a reading filed against the wrong station.',
    wrong: 'A frame with bits wrong in the value that still passed its checks: the right station, the wrong number.',
    flipRate: 'Of this transmitter\'s bursts in the last week, the share the network caught arriving as a corrupted copy — one or two bits off another copy heard within five seconds (🔀 Bit-Flip Sources).',
    target: 'The repeater or base station that hears this station — for most stations its first hop: the repeater its readings go to, or a base station if it reaches one directly. Any other station can be picked instead.',
    moves: 'How far this echo on its own can push the signal at the target up (lined up with the straight signal) or down (against it), in dB. Under ±1 dB nobody would notice; a frame starts to suffer when a fade is deeper than the link has to spare.',
    margin: 'How far the signal\'s average at the target sits above the weakest the receiver is rated to read, from the radios on file. A rough figure: 〽️ Radio link prices the path properly.',
    swing: 'How far apart the weakest and strongest burst from this station were at a base station over the last 30 days, in dB of signal-to-noise.',
  };
  const term = (k, text) => termHtml(text, WORDS[k]);

  const cfg = { stationId: null, targetId: null, radiusKm: null, speed: 'normal', still: false, floorDb: -60, kinds: { bounce: true, scatter: true } };
  let map = null, body = null;
  let hitQ = '';
  let tgtQ = '';           // the search for a target of the user's own choosing
  let tgtOther = false;    // that search is open
  let status = { kind: 'idle', text: '' };
  let res = null;        // the last run: trace, ends, budget, fades, frames
  let job = 0;           // bumps to cancel a run in flight
  let data = { phase: 'idle', flip: null, links: null, err: '', forKey: '' };

  // ── Stations ──────────────────────────────────────────────────────────────
  const stations = () => (state.data && state.data.stations) || [];
  const byId = id => stations().find(s => s.id === id) || null;
  const placed = s => !!(s && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lon)) && s.lat != null && s.lon != null);
  const isMast = s => !!(s && Array.isArray(s.roles) && (s.roles.includes('repeater') || s.roles.includes('base')));
  const radiusKm = () => (cfg.radiusKm > 0 ? cfg.radiusKm : DEFAULT_KM);

  function kmBetween(a, b) { return acmaHaversineKm(Number(a.lat), Number(a.lon), Number(b.lat), Number(b.lon)); }

  // What the station's readings go to first (🪜 Hops to base's routes), then
  // every other mast within the distance, nearest first.
  function targets(st) {
    if (!placed(st)) return [];
    let first = [];
    try { if (typeof MapHops !== 'undefined' && MapHops.firstHops) first = MapHops.firstHops(st.id); } catch (_) { first = []; }
    const out = [];
    const seen = new Set([st.id]);
    const own = cfg.targetId && !first.includes(cfg.targetId) ? byId(cfg.targetId) : null;
    for (const id of first) {
      const s = byId(id);
      if (s && placed(s) && !seen.has(id)) { out.push({ s, km: kmBetween(st, s), first: true }); seen.add(id); }
    }
    const R = radiusKm();
    stations().filter(s => !seen.has(s.id) && placed(s) && isMast(s))
      .map(s => ({ s, km: kmBetween(st, s), first: false }))
      .filter(x => x.km <= R)
      .sort((a, b) => a.km - b.km)
      .slice(0, 30)
      .forEach(x => out.push(x));
    if (own && placed(own) && own.id !== st.id && !out.some(x => x.s.id === own.id)) out.unshift({ s: own, km: kmBetween(st, own), first: false, own: true });
    return out;
  }

  // A target of the user's own choosing: any placed station but the sender.
  function tgtHits() {
    const q = tgtQ.trim().toLowerCase();
    if (!q) return [];
    return stations().filter(s => s.id !== cfg.stationId && placed(s) && (`${s.name} ${s.station_number || ''} ${s.id}`).toLowerCase().includes(q)).slice(0, 8);
  }
  const roleOf = s => (s.roles || []).includes('repeater') ? 'repeater' : (s.roles || []).includes('base') ? 'base' : 'field station';

  // The station already selected on the map or in the list, if it is one the
  // tool can trace from.
  function selectedStation() {
    const s = state.selectedId ? byId(state.selectedId) : null;
    return placed(s) ? s : null;
  }

  function hits() {
    const q = hitQ.trim().toLowerCase();
    if (!q) return [];
    return stations().filter(s => placed(s) && (`${s.name} ${s.station_number || ''} ${s.id}`).toLowerCase().includes(q)).slice(0, 8);
  }

  // ── The run ───────────────────────────────────────────────────────────────

  function boxFor(a, b, km) {
    const dLat = km / 111.195, dLon = km / (111.195 * Math.cos(Number(a.lat) * Math.PI / 180));
    const pad = 0.03;
    return {
      south: Math.min(Number(a.lat) - dLat, Number(b.lat) - pad), north: Math.max(Number(a.lat) + dLat, Number(b.lat) + pad),
      west: Math.min(Number(a.lon) - dLon, Number(b.lon) - pad), east: Math.max(Number(a.lon) + dLon, Number(b.lon) + pad),
    };
  }

  // An end's ground: its surveyed height, else the ~30 m tile under it (the
  // lattice, a few hundred metres apart, would put a summit mast low), never
  // below the tile — pathAnalyse's rule.
  function endOf(st, G, fine) {
    const tile = Number.isFinite(fine) ? fine : Multipath.groundAt(G, Number(st.lat), Number(st.lon));
    const surveyed = st.elevation_ahd != null && Number.isFinite(Number(st.elevation_ahd)) ? Number(st.elevation_ahd) : null;
    const ground = surveyed == null ? tile : tile == null ? surveyed : Math.max(surveyed, tile);
    const agl = stationAntenna(st, rmSystemOf(st)).agl;
    return { lat: Number(st.lat), lon: Number(st.lon), ground, agl, name: st.name, id: st.id };
  }

  function freqOf(st, tgt) {
    const f = s => (s && s.repeater && s.repeater.rx_mhz > 0 ? Number(s.repeater.rx_mhz) : null);
    return f(tgt) || f(st) || PATH_DEFAULT_MHZ;
  }

  // The straight path's level at the next hop, and the echoes' average on
  // top: the link budget's terms with the radios on file, the straight path
  // priced as free space plus its worst obstruction as one knife edge — a
  // rough figure; 〽️ Radio link is the authority for the path itself.
  function budgetOf(st, tgt, tr, rhos) {
    const a = radioDefaults(st), b = radioDefaults(tgt);
    const dLoss = typeof LB_DEFAULT_LOSS_DB !== 'undefined' ? LB_DEFAULT_LOSS_DB : 2;
    const dThr = typeof LB_DEFAULT_RX_DBM !== 'undefined' ? LB_DEFAULT_RX_DBM : -110;
    const txDbm = wattsToDbm(a.tx_w != null ? a.tx_w : 1);
    const gA = a.gain_dbi != null ? a.gain_dbi : 2.15, gB = b.gain_dbi != null ? b.gain_dbi : 2.15;
    const lA = a.loss_db != null ? a.loss_db : dLoss, lB = b.loss_db != null ? b.loss_db : dLoss;
    const thr = b.rx_dbm != null ? b.rx_dbm : dThr;
    const fspl = fsplDb(tr.direct.km, tr.fMhz);
    const direct = txDbm - lA + gA - fspl - tr.direct.lossDb + gB - lB;
    const avg = direct + 10 * Math.log10(1 + rhos.reduce((s, r) => s + r * r, 0));
    const margin = avg - thr;
    const snr = Math.max(-5, Math.min(40, SNR_AT_THRESHOLD + margin));
    return { txDbm, fspl, obstruction: tr.direct.lossDb, direct, avg, thr, margin, snr };
  }

  // The terrain, the trace and the sums for one pair, drawing nothing: the
  // tool's run below, and 🕵️ Suspect repeater's per-hop simulation
  // (simulate()), both come here. Resolves to { ok, res } or { ok: false, error }.
  function compute(st, tgt, R, onStage) {
    const box = boxFor(st, tgt, R);
    const wKm = (box.east - box.west) * 111.195 * Math.cos(Number(st.lat) * Math.PI / 180);
    const hKm = (box.north - box.south) * 111.195;
    const nx = wKm >= hKm ? LATTICE : Math.max(64, Math.round(LATTICE * wKm / hKm));
    const ny = hKm >= wKm ? LATTICE : Math.max(64, Math.round(LATTICE * hKm / wKm));
    return Terrain.grid(box, nx, ny).then(g => {
      if (!g.ok) return { ok: false, error: g.error || 'The terrain could not be had.' };
      const G = { nx: g.nx, ny: g.ny, elev: g.elev, box };
      return Promise.all([Terrain.sample(Number(st.lat), Number(st.lon), 12), Terrain.sample(Number(tgt.lat), Number(tgt.lon), 12)])
        .catch(() => [null, null])
        .then(([fa, fb]) => {
          const tx = endOf(st, G, fa), rx = endOf(tgt, G, fb);
          if (tx.ground == null || rx.ground == null) return { ok: false, error: 'No ground height at one end.' };
          if (onStage) onStage('trace');
          // Let a status paint before a second or two of arithmetic.
          return new Promise(done => setTimeout(() => {
            const fMhz = freqOf(st, tgt);
            const tr = Multipath.trace(G, tx, rx, { fMhz, radiusKm: R, minDb: -40, minScatterDb: -80, maxPaths: 10, maxScatter: 10 });
            if (!tr.ok) { done({ ok: false, error: tr.error }); return; }
            const used = tr.paths.filter(p => p.db >= -40);
            const rhos = used.map(p => p.rho);
            const budget = budgetOf(st, tgt, tr, rhos);
            const fd = Multipath.fades(rhos);
            const fr = Multipath.frames(rhos, budget.snr, { n: 3000 });
            done({ ok: true, res: { st, tgt, tx, rx, tr, budget, fades: fd, frames: fr, R, at: Date.now(), resolution: g.resolution_m } });
          }, 30));
        });
    });
  }

  function run() {
    const st = byId(cfg.stationId), tgt = byId(cfg.targetId);
    if (!st) { setStatus('blocked', 'Pick a station first.'); return; }
    if (!tgt) { setStatus('blocked', 'Pick the target that hears it.'); return; }
    if (!placed(st) || !placed(tgt)) { setStatus('blocked', 'Both ends need a place on the map.'); return; }
    const R = radiusKm();
    const my = ++job;
    stopAnim();
    clearDrawn();
    res = null;
    setStatus('running', 'Fetching the terrain…');
    compute(st, tgt, R, () => { if (my === job) setStatus('running', 'Following the signal over the ground…'); }).then(out => {
      if (my !== job) return;
      if (!out.ok) { setStatus('blocked', out.error); return; }
      res = out.res;
      const tr = res.tr;
      data = { phase: 'idle', flip: null, links: null, err: '', forKey: '' };
      setStatus('done', '');
      draw();
      sync3d();
      announce(`Echoes: ${tr.paths.length} echo${tr.paths.length === 1 ? '' : 'es'} found between ${st.name} and ${tgt.name}.`);
      loadData();
    });
  }

  // One hop's simulation in a few numbers (simulate(), for 🕵️ Suspect repeater).
  function summaryOf(r) {
    const used = r.tr.paths.filter(p => p.db >= -40);
    const ds = Multipath.delaySpread(used);
    const w = r.frames ? r.frames.withEchoes : null;
    const damaged = w ? (w.counts.wrong + w.counts.ghost) / w.n : null;
    const lost = w ? (w.counts.lost + w.counts.rejected) / w.n : null;
    return {
      echoes: used.length, strongestDb: used.length ? Math.max(...used.map(p => p.db)) : null,
      spreadUs: ds.rms, maxDelayUs: ds.max, obstructionDb: r.tr.direct.lossDb,
      marginDb: r.budget.margin, ownMarginDb: r.budget.given ? r.budget.ownMargin : r.budget.margin, snrDb: r.budget.snr,
      fadeP1: r.fades.p1, fadeP10: r.fades.p10,
      damaged, lost, frames: w ? w.n : 0,
    };
  }

  function setStatus(kind, text) {
    status = { kind, text };
    render();
  }

  // ── 2-D: the ring, the flashes, the rays ─────────────────────────────────

  let layer = null;        // L.layerGroup on PANE
  let ring = null, trail = null, directLine = null, targetMark = null, txMark = null;
  let rays = [];           // { p, lines: [L.Polyline], dot, spark, fired }
  let anim = { raf: 0, t0: 0, paused: false, pausedAt: 0 };

  function colourOf(db) {
    if (db >= -6) return cssVar('--map-line-blocked', '#d81b60');
    if (db >= -20) return cssVar('--warn', '#f9a825');
    // Not the accent: that is the dome's colour, and the sea's on most bases.
    return '#26c6da';
  }
  function weightOf(db) { return Math.max(1.2, Math.min(4.5, 4.5 + db / 12)); }
  function opacityOf(db) { return Math.max(0.35, Math.min(0.95, 0.95 + db / 80)); }
  const shown = p => cfg.kinds[p.kind] && p.db >= cfg.floorDb;

  function clearDrawn() {
    if (layer) { try { layer.clearLayers(); } catch (_) {} }
    ring = trail = directLine = targetMark = txMark = null;
    rays = [];
  }

  function draw() {
    if (!map || !res) return;
    if (!layer) layer = L.layerGroup([], { pane: PANE }).addTo(map);
    clearDrawn();
    const { tx, rx, tr } = res;
    const accent = cssVar('--accent', '#1e88e5');
    txMark = L.circleMarker([tx.lat, tx.lon], { pane: PANE, radius: 7, color: '#fff', weight: 2, fillColor: accent, fillOpacity: 1 })
      .bindTooltip(`${esc(tx.name)} — transmitting`, { direction: 'top' }).addTo(layer);
    targetMark = L.circleMarker([rx.lat, rx.lon], { pane: PANE, radius: 8, color: accent, weight: 2, fill: false, dashArray: '3 3' })
      .bindTooltip(`${esc(rx.name)} — the target`, { direction: 'top' }).addTo(layer);
    directLine = L.polyline([[tx.lat, tx.lon], [rx.lat, rx.lon]], { pane: PANE, color: cssVar('--ok', '#2e7d32'), weight: 3.5, opacity: 0, dashArray: '10 6', interactive: false }).addTo(layer);
    ring = L.circle([tx.lat, tx.lon], { pane: PANE, radius: 1, color: accent, weight: 3, opacity: 0.9, fill: true, fillOpacity: 0.05, interactive: false }).addTo(layer);
    trail = L.circle([tx.lat, tx.lon], { pane: PANE, radius: 1, color: accent, weight: 1, opacity: 0.35, fill: false, interactive: false }).addTo(layer);
    tr.paths.forEach((p, i) => {
      const col = colourOf(p.db);
      const style = { pane: PANE, color: col, weight: weightOf(p.db), opacity: 0, dashArray: p.kind === 'scatter' ? '6 5' : null, interactive: false };
      const lines = [
        L.polyline([[tx.lat, tx.lon], [p.lat, p.lon]], style).addTo(layer),
        L.polyline([[p.lat, p.lon], [rx.lat, rx.lon]], style).addTo(layer),
      ];
      const dot = L.circleMarker([p.lat, p.lon], { pane: PANE, radius: 0, color: '#fff', weight: 1.5, fillColor: col, fillOpacity: 0, opacity: 0 })
        .bindTooltip(echoTip(p, i), { direction: 'top' }).addTo(layer);
      const spark = L.circleMarker([p.lat, p.lon], { pane: PANE, radius: 0, color: '#fff', weight: 2, fillColor: '#fffbe6', fillOpacity: 0, opacity: 0, interactive: false }).addTo(layer);
      rays.push({ p, i, lines, dot, spark });
    });
    startAnim();
  }

  function echoTip(p, i) {
    const t = Multipath.timing(p.delay_us);
    return `<strong>Echo ${i + 1}</strong> — ${p.kind === 'scatter' ? 'hillside scatter' : 'mirror bounce'}<br>`
      + `${fmt(p.dP, 1)} km out · ${fmt(p.excess_m / 1000, 2)} km extra · ${fmt(p.delay_us, 1)} µs late (${fmt(t.ofBit * 100, 2)}% of a bit)<br>`
      + `${fmt(p.db, 1)} dB against the straight signal`;
  }

  function fmt(v, d) { return Number.isFinite(v) ? v.toFixed(d) : '—'; }

  const still = () => cfg.still || !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // The clock: the ring's radius in metres and the share of the cycle.
  function clock(now) {
    const ringS = SPEEDS[cfg.speed] || SPEEDS.normal;
    const R = res ? res.R * 1000 : 1;
    if (still()) return { r: R, done: true };
    const t = ((anim.paused ? anim.pausedAt : now) - anim.t0) / 1000;
    const cyc = ringS + HOLD_S;
    const tc = ((t % cyc) + cyc) % cyc;
    return { r: Math.min(1, tc / ringS) * R, tc, ringS, done: tc >= ringS };
  }

  function startAnim() {
    stopAnim();
    anim.t0 = performance.now();
    anim.paused = false;
    const tick = now => {
      anim.raf = 0;
      if (!res || !map) return;
      frame(now);
      if (!still() && !document.hidden) anim.raf = requestAnimationFrame(tick);
    };
    anim.raf = requestAnimationFrame(tick);
    document.removeEventListener('visibilitychange', onVis);
    document.addEventListener('visibilitychange', onVis);
  }
  function onVis() { if (!document.hidden && res && map && !anim.raf && !still()) startAnim(); }
  function stopAnim() { if (anim.raf) cancelAnimationFrame(anim.raf); anim.raf = 0; }

  function frame(now) {
    const c = clock(now);
    const r = c.r;
    // The 3-D view draws from the same clock.
    if (gl.map) { gl.r = r; try { gl.map.triggerRepaint(); } catch (_) {} }
    paintClock(r);
    if (state.map3d) return;
    if (ring) {
      ring.setRadius(Math.max(1, r));
      ring.setStyle({ opacity: c.done && !still() ? 0.35 : 0.9 });
    }
    if (trail) trail.setRadius(Math.max(1, r * 0.92));
    const dP = res.tr.direct.dP * 1000;
    if (directLine) directLine.setStyle({ opacity: r >= dP ? 0.9 : 0 });
    if (targetMark) targetMark.setStyle({ weight: r >= dP && r < dP + res.R * 40 ? 4 : 2 });
    const ringS = c.ringS || 1;
    for (const ray of rays) {
      const on = shown(ray.p) && r >= ray.p.dP * 1000;
      const op = on ? opacityOf(ray.p.db) : 0;
      for (const l of ray.lines) l.setStyle({ opacity: op });
      ray.dot.setStyle({ opacity: on ? 1 : 0, fillOpacity: on ? 1 : 0 });
      ray.dot.setRadius(on ? 4 : 0);
      // The flash: for SPARK_S after the ring reached it.
      const age = still() ? Infinity : (r - ray.p.dP * 1000) / (res.R * 1000) * ringS;
      if (on && age >= 0 && age < SPARK_S) {
        const k = age / SPARK_S;
        ray.spark.setRadius(5 + 22 * k);
        ray.spark.setStyle({ opacity: 1 - k, fillOpacity: 0.85 * (1 - k) });
      } else if (ray.spark.options.opacity !== 0) {
        ray.spark.setRadius(0);
        ray.spark.setStyle({ opacity: 0, fillOpacity: 0 });
      }
    }
  }

  function paintClock(r) {
    const el = document.getElementById('mp-clock');
    if (!el) return;
    const us = r / Multipath.C * 1e6;
    const n = res ? res.tr.paths.filter(p => shown(p) && r >= p.dP * 1000).length : 0;
    el.textContent = `Wavefront ${(r / 1000).toFixed(1)} km out · ${us.toFixed(0)} µs after the station keyed up · ${n} echo${n === 1 ? '' : 'es'} so far`;
  }

  // ── 3-D: a dome, the rays over the relief, the flashes ──────────────────
  const gl = { map: null, ml: null, r: 0, geom: null, key: '' };

  function on3d(m, ml) {
    gl.map = m; gl.ml = ml; gl.geom = null; gl.key = '';
    try {
      if (m.getLayer && m.getLayer(LAYER3D.id)) m.removeLayer(LAYER3D.id);
      // Over the network's links (a ray under a web of white lines is lost)
      // and under the station dots, so a station can still be clicked through.
      const before = ['mn-stations-outline', 'mn-stations', 'mn-sites-targets'].find(id => m.getLayer && m.getLayer(id));
      m.addLayer(LAYER3D, before);
    } catch (_) { /* a style without the anchor layer: drawn on top */ }
    if (res && !anim.raf) startAnim();
  }
  function off3d() { gl.map = null; gl.ml = null; gl.geom = null; gl.key = ''; }
  function sync3d() { gl.geom = null; if (gl.map) { try { gl.map.triggerRepaint(); } catch (_) {} } }

  function rgba(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    const n = m ? parseInt(m[1], 16) : 0x1e88e5;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, a];
  }

  // Everything the 3-D layer draws, in MapLibre's mercator units, built once
  // per run (and again when the exaggeration or what is shown changes).
  function geom3d() {
    const ml = gl.ml, m = gl.map;
    if (!ml || !m || !res) return null;
    const ex = (m.getTerrain && m.getTerrain() && m.getTerrain().exaggeration) || 1;
    const key = `${res.at}|${ex}|${cfg.floorDb}|${cfg.kinds.bounce}|${cfg.kinds.scatter}`;
    if (gl.geom && gl.key === key) return gl.geom;
    const { tx, rx, tr } = res;
    const M = (lat, lon, alt) => { const c = ml.MercatorCoordinate.fromLngLat({ lng: lon, lat }, alt * ex); return [c.x, c.y, c.z]; };
    const T = M(tx.lat, tx.lon, tx.ground + tx.agl), Rr = M(rx.lat, rx.lon, rx.ground + rx.agl);
    const unit = ml.MercatorCoordinate.fromLngLat({ lng: tx.lon, lat: tx.lat }, 0).meterInMercatorCoordinateUnits();
    // Ribbons: 6 vertices a segment, 13 floats a vertex —
    // pos(3) dir(3) side(1) hit(1) colour(4) dash(1). Dash is how far along
    // the leg the vertex is, in metres, for a dashed leg (scatter), and −1 for
    // a solid one.
    const rib = [];
    const seg = (a, b, hit, col, w, dashed) => {
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const len = dashed ? Math.hypot(d[0], d[1], d[2]) / unit : -1;
      const v = (p, s, at) => rib.push(p[0], p[1], p[2], d[0], d[1], d[2], s * w, hit, col[0], col[1], col[2], col[3], dashed ? at : -1);
      v(a, -1, 0); v(a, 1, 0); v(b, 1, len); v(a, -1, 0); v(b, 1, len); v(b, -1, len);
    };
    const pts = [];   // sparks: pos(3) hit(1) colour(4)
    seg(T, Rr, tr.direct.dP * 1000, rgba(cssVar('--ok', '#2e7d32'), 0.9), 3.5);
    for (const p of tr.paths) {
      if (!shown(p)) continue;
      const P = M(p.lat, p.lon, p.ground + 6);
      const col = rgba(colourOf(p.db), opacityOf(p.db));
      const w = weightOf(p.db) * 1.4 + 1;
      const hit = p.dP * 1000;
      const dashed = p.kind === 'scatter';
      seg(T, P, hit, col, w, dashed);
      seg(P, Rr, hit, col, w, dashed);
      pts.push(P[0], P[1], P[2], hit, col[0], col[1], col[2], 1);
    }
    // The dome: a unit hemisphere, scaled in the shader.
    const dome = [];
    const NL = 18, NS = 48;
    for (let a = 0; a < NL; a++) {
      for (let b = 0; b < NS; b++) {
        const q = (la, lo) => { const t = la / NL * Math.PI / 2, f = lo / NS * 2 * Math.PI; return [Math.cos(t) * Math.cos(f), Math.cos(t) * Math.sin(f), Math.sin(t), la / NL]; };
        const p00 = q(a, b), p01 = q(a, b + 1), p10 = q(a + 1, b), p11 = q(a + 1, b + 1);
        for (const p of [p00, p01, p11, p00, p11, p10]) dome.push(...p);
      }
    }
    gl.geom = { rib: new Float32Array(rib), ribN: rib.length / 13, pts: new Float32Array(pts), ptsN: pts.length / 8,
                dome: new Float32Array(dome), domeN: dome.length / 4, T, unit, ex, gen: (gl.geom ? gl.geom.gen : 0) + 1 };
    gl.key = key;
    return gl.geom;
  }

  function matOf(args) {
    return Array.isArray(args) ? args
      : args && args.defaultProjectionData ? args.defaultProjectionData.mainMatrix
      : args && args.modelViewProjectionMatrix ? args.modelViewProjectionMatrix : null;
  }

  // Where the station and each echo point land on the 3-D canvas, in CSS
  // pixels, through the matrix the layer last drew with: for the tests, to say
  // the layer draws where the map is, not only that it drew.
  function onScreen3d(G) {
    const m = gl.mat, cv = gl.map.getCanvas(), dpr = gl.map.getPixelRatio ? gl.map.getPixelRatio() : 1;
    const at = (x, y, z) => {
      const c = [0, 1, 2, 3].map(i => m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]);
      return c[3] > 0 ? [Math.round((c[0] / c[3] + 1) / 2 * cv.width / dpr), Math.round((1 - c[1] / c[3]) / 2 * cv.height / dpr)] : null;
    };
    const pts = [];
    for (let i = 0; i < G.ptsN; i++) pts.push(at(G.pts[i * 8], G.pts[i * 8 + 1], G.pts[i * 8 + 2]));
    const ll = res ? gl.map.project([res.tx.lon, res.tx.lat]) : null;
    return { station: at(G.T[0], G.T[1], G.T[2]), stationByMap: ll ? [Math.round(ll.x), Math.round(ll.y)] : null, points: pts,
             canvas: [cv.width / dpr, cv.height / dpr] };
  }

  const LAYER3D = {
    id: 'mn-multipath', type: 'custom', renderingMode: '3d',
    onAdd(m, g) {
      const mk = (type, src) => { const sh = g.createShader(type); g.shaderSource(sh, src); g.compileShader(sh); return sh; };
      const prog = (vs, fs) => {
        const p = g.createProgram();
        g.attachShader(p, mk(g.VERTEX_SHADER, vs)); g.attachShader(p, mk(g.FRAGMENT_SHADER, fs)); g.linkProgram(p);
        // A program that did not link draws nothing; say so once rather than
        // leaving an empty 3-D view to explain itself.
        if (!g.getProgramParameter(p, g.LINK_STATUS)) { gl.failed = g.getProgramInfoLog(p) || 'link failed'; console.warn('Echoes 3-D:', gl.failed); }
        return p;
      };
      this.rib = prog(`#version 300 es
        uniform mat4 u_matrix; uniform vec2 u_half; uniform float u_r; uniform float u_dpr;
        in vec3 a_pos; in vec3 a_dir; in float a_side; in float a_hit; in vec4 a_col; in float a_dash;
        out vec4 v_col; out float v_dash;
        vec2 onScreen(vec4 c, vec4 d) { return (d.xy * c.w - c.xy * d.w) * u_half; }
        void main() {
          v_col = a_hit <= u_r ? a_col : vec4(0.0);
          v_dash = a_dash;
          vec4 c = u_matrix * vec4(a_pos, 1.0);
          gl_Position = c;
          if (c.w <= 0.0) return;
          vec2 along = onScreen(c, u_matrix * vec4(a_dir, 0.0));
          float len = length(along);
          if (len <= 0.0) return;
          vec2 n = vec2(-along.y, along.x) / len;
          gl_Position.xy += n * (a_side * 0.5 * u_dpr) / u_half * c.w;
        }`, `#version 300 es
        precision highp float; uniform float u_dashM; in vec4 v_col; in float v_dash; out vec4 fragColor;
        void main() {
          if (v_col.a <= 0.0) discard;
          if (v_dash >= 0.0 && fract(v_dash / u_dashM) > 0.55) discard;
          fragColor = vec4(v_col.rgb * v_col.a, v_col.a);
        }`);
      this.pt = prog(`#version 300 es
        uniform mat4 u_matrix; uniform float u_r; uniform float u_span; uniform float u_dpr;
        in vec3 a_pos; in float a_hit; in vec4 a_col;
        out vec4 v_col; out float v_flash;
        void main() {
          gl_Position = u_matrix * vec4(a_pos, 1.0);
          float age = (u_r - a_hit) / u_span;
          v_col = a_hit <= u_r ? a_col : vec4(0.0);
          v_flash = age >= 0.0 && age < 1.0 ? 1.0 - age : 0.0;
          gl_PointSize = (11.0 + 46.0 * (age >= 0.0 && age < 1.0 ? age : 0.0)) * u_dpr;
        }`, `#version 300 es
        precision highp float; in vec4 v_col; in float v_flash; out vec4 fragColor;
        void main() {
          if (v_col.a <= 0.0) discard;
          vec2 q = gl_PointCoord * 2.0 - 1.0; float d = length(q);
          if (d > 1.0) discard;
          float core = 1.0 - smoothstep(0.0, 0.35, d);
          float glow = v_flash * (1.0 - smoothstep(0.2, 1.0, d));
          vec3 c = mix(v_col.rgb, vec3(1.0, 0.98, 0.85), glow);
          float a = max(core, glow * 0.9);
          fragColor = vec4(c * a, a);
        }`);
      this.dome = prog(`#version 300 es
        uniform mat4 u_matrix; uniform vec3 u_c; uniform float u_rm; uniform float u_ex;
        in vec4 a_u; out float v_lat; out vec2 v_xy;
        void main() {
          v_lat = a_u.w; v_xy = a_u.xy;
          vec3 p = u_c + vec3(a_u.x, -a_u.y, a_u.z * u_ex) * u_rm;
          gl_Position = u_matrix * vec4(p, 1.0);
        }`, `#version 300 es
        precision highp float; uniform vec3 u_col; uniform float u_fade;
        in float v_lat; in vec2 v_xy; out vec4 fragColor;
        void main() {
          float lat = v_lat * 18.0;
          float lon = atan(v_xy.y, v_xy.x) / 6.2831853 * 48.0;
          float lines = max(1.0 - smoothstep(0.0, 0.08, abs(fract(lat) - 0.5) * 2.0 - 0.9),
                            1.0 - smoothstep(0.0, 0.08, abs(fract(lon) - 0.5) * 2.0 - 0.9));
          float rim = v_lat < 0.06 ? 0.55 : 0.0;
          float a = (0.05 + 0.16 * lines + rim) * u_fade;
          fragColor = vec4(u_col * a, a);
        }`);
      this.loc = {};
      const L_ = (p, n) => g.getAttribLocation(p, n), U = (p, n) => g.getUniformLocation(p, n);
      this.loc.rib = { pos: L_(this.rib, 'a_pos'), dir: L_(this.rib, 'a_dir'), side: L_(this.rib, 'a_side'), hit: L_(this.rib, 'a_hit'), col: L_(this.rib, 'a_col'), dash: L_(this.rib, 'a_dash'),
                       dashM: U(this.rib, 'u_dashM'), mat: U(this.rib, 'u_matrix'), half: U(this.rib, 'u_half'), r: U(this.rib, 'u_r'), dpr: U(this.rib, 'u_dpr') };
      this.loc.pt = { pos: L_(this.pt, 'a_pos'), hit: L_(this.pt, 'a_hit'), col: L_(this.pt, 'a_col'),
                      mat: U(this.pt, 'u_matrix'), r: U(this.pt, 'u_r'), span: U(this.pt, 'u_span'), dpr: U(this.pt, 'u_dpr') };
      this.loc.dome = { u: L_(this.dome, 'a_u'), mat: U(this.dome, 'u_matrix'), c: U(this.dome, 'u_c'), rm: U(this.dome, 'u_rm'),
                        ex: U(this.dome, 'u_ex'), col: U(this.dome, 'u_col'), fade: U(this.dome, 'u_fade') };
      this.bufRib = g.createBuffer(); this.bufPt = g.createBuffer(); this.bufDome = g.createBuffer();
      this.gen = -1;
      gl.added = true;
    },
    onRemove(m, g) {
      for (const p of [this.rib, this.pt, this.dome]) if (p) g.deleteProgram(p);
      for (const b of [this.bufRib, this.bufPt, this.bufDome]) if (b) g.deleteBuffer(b);
      this.rib = this.pt = this.dome = null;
      gl.added = false;
    },
    render(g, args) {
      if (!res || !this.rib) return;
      const mat = matOf(args);
      if (!mat) return;
      const G = geom3d();
      if (!G) return;
      gl.frames = (gl.frames || 0) + 1;
      gl.mat = mat;
      if (this.gen !== G.gen) {
        g.bindBuffer(g.ARRAY_BUFFER, this.bufRib); g.bufferData(g.ARRAY_BUFFER, G.rib, g.DYNAMIC_DRAW);
        g.bindBuffer(g.ARRAY_BUFFER, this.bufPt); g.bufferData(g.ARRAY_BUFFER, G.pts, g.DYNAMIC_DRAW);
        g.bindBuffer(g.ARRAY_BUFFER, this.bufDome); g.bufferData(g.ARRAY_BUFFER, G.dome, g.STATIC_DRAW);
        this.gen = G.gen;
      }
      const r = gl.r;
      const dpr = gl.map && gl.map.getPixelRatio ? gl.map.getPixelRatio() : (window.devicePixelRatio || 1);
      const attr = (loc, size, stride, off) => { if (loc < 0) return; g.enableVertexAttribArray(loc); g.vertexAttribPointer(loc, size, g.FLOAT, false, stride * 4, off * 4); };
      const off = (...locs) => { for (const l of locs) if (l >= 0) g.disableVertexAttribArray(l); };
      g.enable(g.BLEND);
      g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
      g.disable(g.CULL_FACE);
      g.depthMask(false);

      // The dome, while the ring is out.
      const R = res.R * 1000;
      if (r > 0 && r < R * 1.001) {
        const D = this.loc.dome;
        g.useProgram(this.dome);
        g.uniformMatrix4fv(D.mat, false, mat);
        g.uniform3f(D.c, G.T[0], G.T[1], G.T[2]);
        g.uniform1f(D.rm, r * G.unit);
        g.uniform1f(D.ex, G.ex);
        const c = rgba(cssVar('--accent', '#1e88e5'), 1);
        g.uniform3f(D.col, c[0], c[1], c[2]);
        g.uniform1f(D.fade, still() ? 0.5 : 1 - 0.5 * (r / R));
        g.bindBuffer(g.ARRAY_BUFFER, this.bufDome);
        attr(D.u, 4, 4, 0);
        g.drawArrays(g.TRIANGLES, 0, G.domeN);
        off(D.u);
      }

      // The rays, and then the flashes, over the relief rather than into it.
      // The trace already priced every leg against the ground; MapLibre's
      // terrain is a coarser mesh than the trace's lattice, and testing against
      // it buries a leg that runs a few metres over a hillside.
      g.disable(g.DEPTH_TEST);
      if (G.ribN) {
        const B = this.loc.rib;
        g.useProgram(this.rib);
        g.uniformMatrix4fv(B.mat, false, mat);
        g.uniform2f(B.half, g.drawingBufferWidth / 2, g.drawingBufferHeight / 2);
        g.uniform1f(B.r, r);
        g.uniform1f(B.dpr, dpr);
        // A dash about 14 px long on screen wherever the camera is: metres a
        // pixel at the map's centre, from its zoom.
        const mPerPx = 40075016.7 * Math.cos(gl.map.getCenter().lat * Math.PI / 180) / (512 * Math.pow(2, gl.map.getZoom()));
        g.uniform1f(B.dashM, Math.max(1, 14 * mPerPx));
        g.bindBuffer(g.ARRAY_BUFFER, this.bufRib);
        attr(B.pos, 3, 13, 0); attr(B.dir, 3, 13, 3); attr(B.side, 1, 13, 6); attr(B.hit, 1, 13, 7); attr(B.col, 4, 13, 8); attr(B.dash, 1, 13, 12);
        g.drawArrays(g.TRIANGLES, 0, G.ribN);
        off(B.pos, B.dir, B.side, B.hit, B.col, B.dash);
      }

      // The flashes, over everything.
      if (G.ptsN) {
        const P = this.loc.pt;
        g.useProgram(this.pt);
        g.uniformMatrix4fv(P.mat, false, mat);
        g.uniform1f(P.r, r);
        g.uniform1f(P.span, still() ? 1e-6 : R * SPARK_S / (SPEEDS[cfg.speed] || SPEEDS.normal));
        g.uniform1f(P.dpr, dpr);
        g.bindBuffer(g.ARRAY_BUFFER, this.bufPt);
        attr(P.pos, 3, 8, 0); attr(P.hit, 1, 8, 3); attr(P.col, 4, 8, 4);
        g.drawArrays(g.POINTS, 0, G.ptsN);
        off(P.pos, P.hit, P.col);
      }
      g.enable(g.DEPTH_TEST);
      g.depthMask(true);
    },
  };

  // ── The panel ─────────────────────────────────────────────────────────────

  function statusHtml() {
    switch (status.kind) {
      case 'running': return `<span class="polar-run">${esc(status.text)}</span>`;
      case 'blocked': return `<span class="txt-warn">${esc(status.text)}</span>`;
      default: return '';
    }
  }

  function pickHtml() {
    const st = byId(cfg.stationId);
    const tg = st ? targets(st) : [];
    const useSel = `<button type="button" class="draw-btn mp-use-sel" onclick="MapMultipath.useSelected()"
                 title="Send from the station selected on the map or in the station list">📍 Use the selected station</button>`;
    const opt = x => `<option value="${esc(x.s.id)}" ${x.s.id === cfg.targetId ? 'selected' : ''}>${x.first ? '★ ' : ''}${esc(x.s.name)} (${roleOf(x.s)}) — ${x.km.toFixed(1)} km</option>`;
    const own = tg.filter(x => x.own), first = tg.filter(x => x.first), rest = tg.filter(x => !x.first && !x.own);
    return `
      <fieldset class="polar-fs">
        <legend>Station sending</legend>
        <div class="draw-btns">${useSel}</div>
        <input type="search" id="mp-find" class="polar-find" autocomplete="off" spellcheck="false"
               value="${esc(hitQ)}" placeholder="…or find one: name or station #" aria-label="Find the station sending"
               oninput="MapMultipath.setSearch(this.value)">
        <div class="polar-hits" id="mp-hits">${hitsHtml()}</div>
        <p class="small polar-picked">${st ? `Sending: <strong>${esc(st.name)}</strong> (${roleOf(st)})` : 'No station picked yet.'}</p>
      </fieldset>
      <fieldset class="polar-fs">
        <legend>${term('target', 'Target')}</legend>
        ${st ? `
          <label class="filter-field">
            <span class="sr-only">Target: the station that hears it</span>
            <select id="mp-target" onchange="MapMultipath.set('targetId', this.value)">
              ${tg.length ? '' : '<option value="" selected>Pick one…</option>'}
              ${own.length ? `<optgroup label="Your pick">${own.map(opt).join('')}</optgroup>` : ''}
              ${first.length ? `<optgroup label="Its first hop (🪜 Hops to base)">${first.map(opt).join('')}</optgroup>` : ''}
              ${rest.length ? `<optgroup label="Other repeaters and bases within ${radiusKm()} km">${rest.map(opt).join('')}</optgroup>` : ''}
              <option value="__other" ${tgtOther ? 'selected' : ''}>Somewhere else — find any station…</option>
            </select>
          </label>
          ${tgtOther ? `
            <input type="search" id="mp-tfind" class="polar-find" autocomplete="off" spellcheck="false"
                   value="${esc(tgtQ)}" placeholder="Target: name or station #" aria-label="Find the target"
                   oninput="MapMultipath.setTargetSearch(this.value)">
            <div class="polar-hits" id="mp-thits">${tgtHitsHtml()}</div>` : ''}
          <p class="small txt-muted">The repeater or base that hears ${esc(st.name)}. ★ is its first hop, from 🪜 Hops to base: the repeater its readings go to, or a base it reaches directly.${first.length ? '' : ' None is on file for this station, so the nearest masts are listed.'}</p>`
          : '<p class="small txt-muted">Pick the station sending first.</p>'}
      </fieldset>
      <fieldset class="polar-fs">
        <legend>How far</legend>
        <label class="filter-field mp-range">
          <span>${termHtml('Out to', `How far from the station the wavefront spreads and the ground is searched for echoes. Starts at ${DEFAULT_KM} km: ground farther off throws back too little to matter.`)}
            <strong id="mp-km">${radiusKm()} km</strong></span>
          <input type="range" min="10" max="150" step="5" value="${radiusKm()}" aria-label="How far out to search, km"
                 oninput="document.getElementById('mp-km').textContent = this.value + ' km'"
                 onchange="MapMultipath.set('radiusKm', this.value)">
        </label>
        <div class="draw-btns">
          <button type="button" class="draw-btn draw-btn-primary" onclick="MapMultipath.run()" ${st && cfg.targetId ? '' : 'disabled'}>Trace the echoes</button>
          ${res ? '<button type="button" class="draw-btn" onclick="MapMultipath.clear()">Clear</button>' : ''}
        </div>
        <p class="filter-note" id="mp-status">${statusHtml()}</p>
      </fieldset>`;
  }

  function tgtHitsHtml() {
    return tgtHits().map(s => `
      <button type="button" class="polar-hit${s.id === cfg.targetId ? ' is-here' : ''}" onclick="MapMultipath.pickTarget('${escAttr(s.id)}')">
        <span>${esc(s.name)} <span class="small txt-muted">(${roleOf(s)})</span></span><span class="small txt-muted">${esc(s.station_number || '')}</span>
      </button>`).join('') || (tgtQ.trim() ? '<p class="small txt-muted">No station by that name.</p>' : '');
  }

  function hitsHtml() {
    return hits().map(s => `
      <button type="button" class="polar-hit${s.id === cfg.stationId ? ' is-here' : ''}" onclick="MapMultipath.pick('${escAttr(s.id)}')">
        <span>${esc(s.name)}</span><span class="small txt-muted">${esc(s.station_number || '')}</span>
      </button>`).join('') || (hitQ.trim() ? '<p class="small txt-muted">No station by that name.</p>' : '');
  }

  function playHtml() {
    if (!res) return '';
    return `
      <div class="mp-play" data-tour="mp-play">
        <p class="small mp-clock" id="mp-clock" aria-live="off">${still() ? 'Every echo at once.' : ''}</p>
        <div class="draw-btns">
          <button type="button" class="draw-btn" onclick="MapMultipath.toggle()" ${still() ? 'disabled' : ''}>${anim.paused ? '▶ Play' : '⏸ Pause'}</button>
          <button type="button" class="draw-btn" onclick="MapMultipath.restart()" ${still() ? 'disabled' : ''}>↻ From the start</button>
          <label class="filter-field mp-inline"><span>Speed</span>
            <select onchange="MapMultipath.set('speed', this.value)">
              ${Object.keys(SPEEDS).map(k => `<option value="${k}" ${cfg.speed === k ? 'selected' : ''}>${k[0].toUpperCase() + k.slice(1)}</option>`).join('')}
            </select></label>
        </div>
        <label class="filter-check"><input type="checkbox" ${cfg.still ? 'checked' : ''} onchange="MapMultipath.set('still', this.checked)"> All at once, no animation</label>
        <label class="filter-check"><input type="checkbox" ${cfg.kinds.bounce ? 'checked' : ''} onchange="MapMultipath.set('bounce', this.checked)"> ${term('bounce', 'Mirror bounces')} (solid)</label>
        <label class="filter-check"><input type="checkbox" ${cfg.kinds.scatter ? 'checked' : ''} onchange="MapMultipath.set('scatter', this.checked)"> ${term('scatter', 'Hillside scatter')} (dashed)</label>
        <label class="filter-field mp-inline"><span>${term('strength', 'Weakest drawn')}</span>
          <select onchange="MapMultipath.set('floorDb', this.value)">
            ${[-20, -40, -60, -80].map(v => `<option value="${v}" ${cfg.floorDb === v ? 'selected' : ''}>${v} dB</option>`).join('')}
          </select></label>
      </div>`;
  }

  function tableHtml() {
    const { tr } = res;
    if (!tr.paths.length) {
      return `<p class="small">No patch of ground within ${res.R} km both ends can see throws a copy of the signal on to ${esc(res.tgt.name)} — on this terrain, the straight path is the only path.</p>`;
    }
    const rows = tr.paths.map((p, i) => {
      const t = Multipath.timing(p.delay_us);
      const up = 20 * Math.log10(1 + p.rho), down = 20 * Math.log10(Math.max(1e-6, 1 - Math.min(p.rho, 0.999999)));
      return `<tr class="${shown(p) ? '' : 'is-dim'}">
        <th scope="row"><span class="mp-sw" style="background:${colourOf(p.db)}"></span>${i + 1}</th>
        <td>${p.kind === 'scatter' ? 'Scatter' : 'Bounce'}</td>
        <td>${fmt(p.dP, 1)}</td>
        <td>${fmt(p.excess_m / 1000, p.excess_m < 100 ? 3 : 2)}</td>
        <td>${fmt(p.delay_us, p.delay_us < 1 ? 3 : 1)}</td>
        <td>${fmt(t.ofBit * 100, 2)}%</td>
        <td>${fmt(p.db, 1)}</td>
        <td>+${fmt(up, 1)} / ${fmt(down, 1)}</td>
        <td>${fmt(p.turns, 1)}</td>
      </tr>`;
    }).join('');
    const strongest = tr.paths.reduce((m, p) => Math.max(m, p.rho), 0);
    return `
      <p class="small">Each row is one patch of ground that throws a copy of the signal on to ${esc(res.tgt.name)}: the numbered
        dots on the map, strongest first. Read across for where it is, how much longer its path is than the straight one, how late
        that makes it, and how strong it is beside the straight signal. ${term('strength', 'Strength')} is the column that decides
        whether it matters: ${strongest < 0.12 ? `here every echo is under a tenth of the straight signal's strength, so none can move it by more than about ±1 dB` : `the strongest here can move the signal by up to ${fmt(20 * Math.log10(1 + strongest), 1)} dB up or ${fmt(-20 * Math.log10(Math.max(1e-6, 1 - Math.min(strongest, 0.999999))), 1)} dB down`} (${term('moves', 'Moves it')}).</p>
      <div class="table-wrap"><table class="data-table mp-table">
        <caption class="sr-only">Echoes found, strongest first</caption>
        <thead><tr><th scope="col">#</th><th scope="col">Kind</th>
          <th scope="col">${termHtml('Out', 'How far from the sending station the patch of ground is, km — where the ring flashes.')} km</th>
          <th scope="col">${term('extra', 'Extra')} km</th>
          <th scope="col">${term('late', 'Late')} µs</th>
          <th scope="col">${term('ofbit', 'Of a bit')}</th>
          <th scope="col">${term('strength', 'Strength')} dB</th>
          <th scope="col">${term('moves', 'Moves it')} dB</th>
          <th scope="col">${term('turns', 'Turns')}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`;
  }

  function summaryHtml() {
    const { tr, budget, fades: fd } = res;
    const top = tr.paths[0];
    const late = tr.paths.reduce((m, p) => Math.max(m, p.delay_us), 0);
    return `
      <p class="small">${esc(res.st.name)} → ${esc(res.tgt.name)}, ${fmt(tr.direct.km, 1)} km straight, at ${fmt(tr.fMhz, 4)} MHz.
        The straight path ${tr.direct.lossDb < 1 ? 'is clear' : `loses ${fmt(tr.direct.lossDb, 0)} dB to the ground in the way`}.
        ${tr.paths.length} ${term('echo', `echo${tr.paths.length === 1 ? '' : 'es'}`)} found
        (${tr.paths.filter(p => p.kind === 'bounce').length} ${term('bounce', 'bounces')}, ${tr.paths.filter(p => p.kind === 'scatter').length} ${term('scatter', 'scatter')}).</p>
      <div class="mp-chips">
        <span class="term-chip" title="${escAttr(WORDS.strength)}">Strongest ${top ? `${fmt(top.db, 1)} dB` : '—'}</span>
        <span class="term-chip" title="${escAttr(WORDS.late)}">Latest ${fmt(late, 0)} µs</span>
        <span class="term-chip" title="${escAttr(WORDS.fade)}">${term('fade', 'Fades')} ${fmt(fd.p10, 1)} to ${fmt(fd.p90, 1)} dB, 1 in 100 below ${fmt(fd.p1, 1)} dB</span>
        <span class="term-chip" title="${escAttr(WORDS.margin)}">Margin ${fmt(budget.margin, 0)} dB</span>
      </div>`;
  }

  // The echo's lateness drawn against one bit: the bit as a long bar, the
  // echo's start as a tick — so the "tail" question answers itself.
  function lateHtml() {
    const late = res.tr.paths.reduce((m, p) => Math.max(m, p.delay_us), 0);
    const t = Multipath.timing(late);
    const W = 280, x = Math.max(1, Math.min(W, W * t.ofBit));
    return `
      <figure class="mp-bitbar">
        <svg viewBox="0 0 ${W + 2} 34" width="100%" height="34" role="img"
             aria-label="One bit, 3,333 microseconds, with the latest echo's start ${fmt(late, 0)} microseconds in">
          <rect x="1" y="6" width="${W}" height="14" rx="2" class="mp-bit"/>
          <rect x="1" y="6" width="${x}" height="14" class="mp-bit-echo"/>
          <line x1="${x + 1}" x2="${x + 1}" y1="2" y2="24" class="mp-bit-tick"/>
          <text x="1" y="32" class="mp-bit-lbl">one bit, 3,333 µs</text>
          <text x="${W}" y="32" text-anchor="end" class="mp-bit-lbl">latest echo ${fmt(late, 0)} µs in (${fmt(t.ofBit * 100, 2)}%)</text>
        </svg>
      </figure>
      <p class="small">The latest echo lands ${fmt(late, 0)} µs after the straight signal: ${fmt(t.ofBit * 100, 2)}% of one bit, so it
        never reaches the tail of the bit before. What the echoes do instead is add to the straight signal or cancel it — by how
        many half-metres longer each path is, which no terrain model is fine enough to know and which the weather moves anyway.
        So the frames below are each sent at a fresh line-up of the echoes, as a day of them would be.</p>`;
  }

  function framesHtml() {
    const f = res.frames;
    if (!f) return '<p class="small txt-muted">The frame model is not on this page.</p>';
    const W = f.withEchoes, O = f.without;
    const pc = (n, of) => `${(100 * n / of).toFixed(n && n / of < 0.001 ? 2 : 1)}%`;
    const row = (k, label) => `<tr><th scope="row">${term(k, label)}</th><td>${pc(W.counts[k], f.n)}</td><td>${pc(O.counts[k], f.n)}</td></tr>`;
    // Where the flips land, word by word.
    const lay = typeof BitModel !== 'undefined' && BitModel.layout ? BitModel.layout() : null;
    const max = Math.max(1, ...W.flipsAt);
    const cells = W.flipsAt.map((n, j) => {
      const c = lay ? lay[j] : null;
      const kind = c ? (c.kind === 'start' || c.kind === 'stop' ? 'frame' : c.kind === 'A' ? 'addr' : c.kind === 'D' ? 'value' : 'check') : 'value';
      return `<span class="mp-cell mp-cell-${kind}" style="--k:${(n / max).toFixed(3)}" title="Bit ${j + 1} (${kind === 'frame' ? 'start or stop' : kind === 'addr' ? 'address' : kind}): ${n} flips in ${f.n} frames"></span>`;
    }).join('');
    const through = W.counts.ghost + W.counts.wrong, through0 = O.counts.ghost + O.counts.wrong;
    return `
      ${whyHtml()}
      <div class="table-wrap"><table class="data-table mp-frames">
        <caption class="small">${f.n.toLocaleString()} ALERT frames at an average ${fmt(res.budget.snr, 0)} dB signal-to-noise (from the ${fmt(res.budget.margin, 0)} dB margin)</caption>
        <thead><tr><th scope="col">Frame</th><th scope="col">With the echoes</th><th scope="col">Straight path only</th></tr></thead>
        <tbody>${row('clean', 'Clean')}${row('rejected', 'Rejected')}${row('ghost', 'Ghost')}${row('wrong', 'Wrong value')}</tbody>
      </table></div>
      <p class="small">Where the wrong bits land (darker, more often), four words of ten bits:</p>
      <div class="mp-cells" role="img" aria-label="Flips by bit position across the frame">${cells}</div>
      <p class="small mp-cells-key"><span class="mp-cell mp-cell-frame"></span> start/stop <span class="mp-cell mp-cell-addr"></span> address
        <span class="mp-cell mp-cell-value"></span> value <span class="mp-cell mp-cell-check"></span> check</p>
      <p class="small">${expectHtml(W, O, through, through0, f.n)}</p>`;
  }

  // Why the frames came out as they did, in one paragraph: the deepest fade
  // the echoes can make against how much the link has to spare.
  function whyHtml() {
    const { fades: fd, budget, tr } = res;
    const deep = -fd.p1, spare = budget.margin;
    const strongest = tr.paths.length ? tr.paths[0] : null;
    let text;
    if (!strongest) {
      text = `No echoes, so the frames are what the straight path gives on its own.`;
    } else if (deep < spare - 3) {
      text = `Why the two columns match: the deepest fade these echoes make — 1 frame in 100 — is ${fmt(deep, 1)} dB, and the signal
        arrives ${fmt(spare, 0)} dB above where bits start to go wrong (its ${term('margin', 'margin')}). A fade has to eat that whole
        margin before a frame suffers, so here the echoes are real but harmless. They start to cost frames when an echo comes
        within a few dB of the straight signal's strength (a blocked straight path does that), or on a link with little to spare.`;
    } else {
      text = `The deepest fade these echoes make — 1 frame in 100 — is ${fmt(deep, 1)} dB, against a ${term('margin', 'margin')} of
        ${fmt(spare, 0)} dB: deep enough, at the worst line-ups, to push the signal down to where bits go wrong.`;
    }
    return `<p class="small mp-why">${text}</p>`;
  }

  // What that would look like in the data, in words.
  function expectHtml(W, O, through, through0, n) {
    const bad = n - W.counts.clean, bad0 = n - O.counts.clean;
    if (bad <= bad0 + Math.max(2, n * 0.002)) {
      return 'The echoes cost next to nothing here: the signal is strong enough that even its fades stay above where bits go wrong. '
        + 'Expect this hop\'s data to look the same with or without them.';
    }
    return `Expect frames to fail in runs rather than one at a time — a line-up of the echoes that cancels lasts minutes to hours,
      and every frame sent through it is weak. A failed frame usually has several bits wrong at once, spread through the frame,
      and is thrown out by its checks (${term('rejected', 'rejected')}), so mostly this shows as gaps in the readings at
      the times the fade sits deep. Now and then one or two flips slip past the checks: ${pc0(through, n)} of frames here,
      against ${pc0(through0, n)} with the straight path alone. Those reach the database as a ${term('ghost', 'ghost')} or a
      ${term('wrong', 'wrong value')}, and are what 🔀 Bit-Flip Sources counts as corrupted copies.`;
  }
  const pc0 = (n, of) => `${(100 * n / of).toFixed(2)}%`;

  // ── The model beside what the network heard ──────────────────────────────

  function loadData() {
    if (!res) return;
    const key = `${res.st.id}>${res.tgt.id}`;
    if (data.forKey === key && data.phase !== 'error') return;
    data = { phase: 'loading', flip: null, links: null, err: '', forKey: key };
    renderData();
    const ids = [res.st.id, res.tgt.id].map(encodeURIComponent).join(',');
    const flipQ = (typeof dbSelect === 'function')
      ? dbSelect(`flip_summary?select=tx,station_id,bursts,flips,rate,clear,clear_rate,fleet_rate,judged_at&station_id=in.(${ids})`).catch(e => ({ __err: e }))
      : Promise.resolve({ __err: new Error('No datastore on this page.') });
    const linkQ = (typeof dbRpc === 'function')
      ? dbRpc('telemetry_links', { p_days: DATA_DAYS }).catch(e => ({ __err: e }))
      : Promise.resolve({ __err: new Error('No datastore on this page.') });
    Promise.all([flipQ, linkQ]).then(([fl, lk]) => {
      if (!res || data.forKey !== key) return;
      const errs = [];
      if (fl && fl.__err) errs.push(`corrupted copies: ${fl.__err.message || 'no answer'}`);
      if (lk && lk.__err) errs.push(`what the base stations heard: ${lk.__err.message || 'no answer'}`);
      data.flip = Array.isArray(fl) ? fl : [];
      data.links = lk && !lk.__err ? linksOf(lk) : [];
      data.err = errs.join(' · ');
      data.phase = 'ready';
      renderData();
    });
  }

  function linksOf(raw) {
    if (!raw || !Array.isArray(raw.cols) || !Array.isArray(raw.rows)) return [];
    const ix = Object.fromEntries(raw.cols.map((c, i) => [c, i]));
    return raw.rows.map(r => ({
      base: r[ix.base], protocol: r[ix.protocol], address: r[ix.address], station_id: r[ix.station_id],
      decoded: Number(r[ix.decoded]) || 0, copies: Number(r[ix.copies]) || 0, relayed: Number(r[ix.relayed]) || 0,
      snr_n: Number(r[ix.snr_n]) || 0, snr_sum: Number(r[ix.snr_sum]) || 0,
      snr_min: r[ix.snr_min] == null ? null : Number(r[ix.snr_min]), snr_max: r[ix.snr_max] == null ? null : Number(r[ix.snr_max]),
      days: Number(r[ix.days]) || 0,
    }));
  }

  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  function dataHtml() {
    if (!res) return '';
    if (data.phase === 'loading' || data.phase === 'idle') return '<p class="small polar-run">Reading what the network heard…</p>';
    const { st, tgt, frames: f, fades: fd } = res;
    const out = [];
    if (data.err) out.push(`<p class="small txt-warn">Could not read ${esc(data.err)}.</p>`);

    // 1. Corrupted copies, against the frames that slip through.
    const mine = (data.flip || []).filter(r => r.station_id === st.id);
    const W = f ? f.withEchoes : null;
    const pred = W ? (W.counts.ghost + W.counts.wrong) / f.n : null;
    if (mine.length) {
      const bursts = mine.reduce((s, r) => s + (Number(r.bursts) || 0), 0);
      const flips = mine.reduce((s, r) => s + (Number(r.flips) || 0), 0);
      const rate = bursts ? flips / bursts : 0;
      const fleet = mine.find(r => r.fleet_rate != null);
      out.push(`<p class="small"><strong>Corrupted copies, last week.</strong> ${esc(st.name)} sent ${bursts.toLocaleString()} bursts;
        ${flips.toLocaleString()} came in as a corrupted copy — a ${term('flipRate', 'flip rate')} of ${(100 * rate).toFixed(2)}%${
        fleet ? ` (the network's typical ${(100 * fleet.fleet_rate).toFixed(2)}%)` : ''}. The model's echoes let through ${pred == null ? '—' : `${(100 * pred).toFixed(2)}%`}.</p>`);
      out.push(`<p class="small mp-verdict">${verdictFlip(rate, pred)}</p>`);
    } else if (data.phase === 'ready') {
      out.push(`<p class="small"><strong>Corrupted copies.</strong> Nothing on file for ${esc(st.name)} in the last week — either none were caught,
        or its bursts are not ones the network can pair (only legacy ALERT bursts heard twice are). The model's echoes let through
        ${pred == null ? '—' : `${(100 * pred).toFixed(2)}%`} of frames${pred != null && pred < 0.001 ? ', which agrees with seeing none' : ''}.</p>`);
    }

    // 2. How much its signal moved at each base station that heard it.
    const rows = (data.links || []).filter(r => r.station_id === st.id && r.snr_n > 0);
    if (rows.length) {
      const tgtIsBase = Array.isArray(tgt.roles) && tgt.roles.includes('base');
      const tName = norm(tgt.name);
      const predSwing = fd.best - fd.p1;
      const body = rows.sort((a, b) => b.snr_n - a.snr_n).slice(0, 8).map(r => {
        const direct = r.relayed < (r.decoded + r.copies) / 2;
        const isHop = tgtIsBase && direct && (norm(r.base).includes(tName) || tName.includes(norm(r.base)));
        const swing = r.snr_max != null && r.snr_min != null ? r.snr_max - r.snr_min : null;
        return `<tr class="${isHop ? 'is-here' : ''}"><th scope="row">${esc(r.base)}${isHop ? ' ★' : ''}</th>
          <td>${direct ? 'straight' : 'through a repeater'}</td><td>${fmt(r.snr_sum / r.snr_n, 1)}</td>
          <td>${swing == null ? '—' : fmt(swing, 1)}</td><td>${r.days}</td></tr>`;
      }).join('');
      const hopRow = rows.find(r => tgtIsBase && r.relayed < (r.decoded + r.copies) / 2 && (norm(r.base).includes(tName) || tName.includes(norm(r.base))));
      out.push(`
        <div class="table-wrap"><table class="data-table mp-table">
          <caption class="small">${esc(st.name)} at the base stations, last ${DATA_DAYS} days (★ the hop modelled here)</caption>
          <thead><tr><th scope="col">Base station</th><th scope="col">Heard</th><th scope="col">Mean SNR dB</th>
            <th scope="col">${term('swing', 'Swing')} dB</th><th scope="col">Days</th></tr></thead>
          <tbody>${body}</tbody></table></div>`);
      out.push(`<p class="small mp-verdict">${hopRow ? verdictSwing(hopRow.snr_max - hopRow.snr_min, predSwing)
        : `The model expects the signal at ${esc(tgt.name)} to swing about ${fmt(predSwing, 0)} dB between its best and its worst 1%.
           ${tgtIsBase ? 'No base station above matches it heard straight, so there is nothing to hold that to.'
             : `${esc(tgt.name)} is a repeater, and what a base hears through it is its own hop, not this one — so these figures describe the route, not this hop.`}`}</p>`);
    } else if (data.phase === 'ready' && !data.err) {
      out.push(`<p class="small">No base station decoded ${esc(st.name)} three times or more in the last ${DATA_DAYS} days.</p>`);
    }
    out.push(`<p class="small txt-muted">From the network's daily and weekly roll-ups (what 📻 Telemetry and 🔀 Bit-Flip Sources read). A signal's
      swing has more in it than echoes — weather, interference, the receiver's own noise — so the data can show more swing than the echoes explain,
      but not much less without saying the echoes are weaker than modelled.</p>`);
    return out.join('');
  }

  function verdictFlip(rate, pred) {
    if (pred == null) return '';
    const lo = Math.max(rate, 1e-5), hi = Math.max(pred, 1e-5);
    if (rate < 0.0005 && pred < 0.0005) return 'They agree: both say hardly any frame gets through damaged on this hop.';
    if (hi / lo <= 3 && lo / hi <= 3) return 'They agree, within a factor of three — the echoes could be most of what is corrupting it.';
    if (rate > pred) return `The network sees more corrupted copies than the echoes explain (${(rate / Math.max(pred, 1e-5)).toFixed(0)}×). Something else is
      likely adding to them — another hop on the route, interference, or a transmitter fault; 🔀 Bit-Flip Sources ranks the candidates.`;
    return `The model expects more than the network sees (${(pred / Math.max(rate, 1e-5)).toFixed(0)}×). The echoes are probably weaker than modelled here —
      trees and rough ground scatter more than ~30 m terrain shows — or the signal is stronger than the radios on file say.`;
  }

  function verdictSwing(obs, pred) {
    if (!Number.isFinite(obs)) return '';
    if (obs + 3 < pred) return `The signal swung ${fmt(obs, 0)} dB at this base, less than the ${fmt(pred, 0)} dB the echoes would give: they are probably weaker than modelled.`;
    if (obs > pred + 10) return `The signal swung ${fmt(obs, 0)} dB, well past the ${fmt(pred, 0)} dB the echoes explain — most of its movement comes from something else (weather, interference, the receiver).`;
    return `The signal swung ${fmt(obs, 0)} dB at this base, in line with the ${fmt(pred, 0)} dB the echoes would give.`;
  }

  function wordsHtml() {
    return `
      <details class="filter-fold mp-words">
        <summary>What the words on this tool mean</summary>
        <dl class="small">${Object.entries({
          Echo: 'echo', Bounce: 'bounce', Scatter: 'scatter', Extra: 'extra', Late: 'late', 'Of a bit': 'ofbit', Strength: 'strength',
          Turns: 'turns', Fades: 'fade', Clean: 'clean', Rejected: 'rejected', Ghost: 'ghost', 'Wrong value': 'wrong',
          'Flip rate': 'flipRate', Swing: 'swing',
        }).map(([t, k]) => `<dt>${esc(t)}</dt><dd>${esc(WORDS[k])}</dd>`).join('')}</dl>
      </details>`;
  }

  function caveatHtml() {
    const res_ = res && res.resolution ? ` (tiles at ~${res.resolution} m)` : '';
    return `<p class="filter-note">A model, and a rough one: ~30 m terrain resampled to a lattice a few hundred metres apart${res_},
      average ground (εr 15, σ 0.005 S/m), no trees or buildings, antennas upright and the same every way. What it is sure of is
      the geometry — where the echoes come from, how much longer their paths are and how late they arrive. How strong each is,
      is an estimate to within several dB. The air bends at k = 4/3.</p>`;
  }

  function panelHtml() {
    if (!state.data) return '<p class="filter-note">No stations are loaded.</p>';
    // Opened with nothing picked and a station selected: start from that one.
    if (!cfg.stationId && selectedStation()) choose(selectedStation().id);
    return `
      <div class="polar-panel mp-panel" data-tour="mp-panel">
        <p class="small">Watch a station's signal spread out, meet the land, and reach its target — the repeater or base that hears it — more than one way.</p>
        ${pickHtml()}
        ${res ? `
          ${playHtml()}
          <h3 class="mp-h">What was found</h3>
          ${summaryHtml()}
          ${tableHtml()}
          <h3 class="mp-h">What to expect in the packets</h3>
          ${lateHtml()}
          ${framesHtml()}
          <h3 class="mp-h">The model beside what the network heard</h3>
          <div id="mp-data">${dataHtml()}</div>` : ''}
        ${wordsHtml()}
        ${caveatHtml()}
      </div>`;
  }

  function render() { if (body) body.innerHTML = panelHtml(); }
  function renderData() { const el = document.getElementById('mp-data'); if (el) el.innerHTML = dataHtml(); }

  function invalidate() {
    job++;
    stopAnim();
    clearDrawn();
    res = null;
    status = { kind: 'idle', text: '' };
    sync3d();
  }

  return {
    attach(m) {
      map = m;
      if (!m.getPane(PANE)) {
        const pane = m.createPane(PANE);
        pane.style.zIndex = PANE_Z;
        pane.style.pointerEvents = 'none';
      }
      layer = null;
      MapChrome.panel(m, {
        id: 'multipath', icon: '〰️', dockIcon: Glyphs.rail('multipath'), title: 'Echoes',
        btnLabel: 'Echoes — a station\'s signal bouncing off the land on its way to the repeater or base that hears it',
        group: 'tools', order: 20.5,
        html: () => panelHtml(),
        onMount(el) { body = el; },
        live: () => !!res,
        clear: () => MapMultipath.clear(),
      });
      if (res) { draw(); }
    },

    detach() {
      job++;
      stopAnim();
      clearDrawn();
      if (layer && map) { try { map.removeLayer(layer); } catch (_) {} }
      layer = null;
      body = null;
      map = null;
    },

    active() { return !!res; },
    run,

    // A station picked: its first hop picked with it.
    pick(id) {
      choose(id);
      const st = byId(id);
      const tg = st ? targets(st) : [];
      if (st && map) mapNote(`Echoes from ${st.name}${tg.length ? ` to ${tg[0].s.name}` : ''}. Press Trace the echoes.`, 5000);
      render();
    },

    // From the station card: the tool open on this station, traced.
    openFor(id) {
      this.pick(id);
      if (cfg.targetId) run();
    },

    // The dock pane opened (app.js setDockTab): drawn again, so it can take
    // up a station selected since.
    shown() { if (body && !res) render(); },

    // The station already selected on the map or in the list.
    useSelected() {
      const s = selectedStation();
      if (!s) { if (map) mapNote('Select a station on the map or in the station list first.', 4000); return; }
      this.pick(s.id);
    },

    // A target from the search, of the user's own choosing.
    pickTarget(id) {
      if (!byId(id)) return;
      cfg.targetId = id; tgtOther = false; tgtQ = '';
      invalidate(); render();
    },
    setTargetSearch(v) { tgtQ = String(v || ''); const el = document.getElementById('mp-thits'); if (el) el.innerHTML = tgtHitsHtml(); },

    setSearch(v) { hitQ = String(v || ''); const el = document.getElementById('mp-hits'); if (el) el.innerHTML = hitsHtml(); },

    set(key, value) {
      if (key === 'targetId') {
        if (value === '__other') {
          tgtOther = true; render();
          const el = document.getElementById('mp-tfind'); if (el) el.focus();
          return;
        }
        cfg.targetId = String(value || '') || null; tgtOther = false; invalidate(); render(); return;
      }
      if (key === 'radiusKm') { const v = Number(value); cfg.radiusKm = v > 0 ? v : null; if (res) run(); else render(); return; }
      if (key === 'speed') { if (SPEEDS[value]) cfg.speed = value; if (res) startAnim(); sync3d(); return; }
      if (key === 'still') { cfg.still = !!value; if (res) { startAnim(); frame(performance.now()); } render(); sync3d(); return; }
      if (key === 'bounce' || key === 'scatter') { cfg.kinds[key] = !!value; if (res) frame(performance.now()); sync3d(); render(); return; }
      if (key === 'floorDb') { cfg.floorDb = Number(value); if (res) frame(performance.now()); sync3d(); render(); }
    },

    toggle() {
      if (!res) return;
      if (anim.paused) {
        anim.t0 += performance.now() - anim.pausedAt;
        anim.paused = false;
        startAnimKeep();
      } else {
        anim.paused = true;
        anim.pausedAt = performance.now();
      }
      render();
      frame(performance.now());
    },

    restart() { if (res) { startAnim(); render(); } },

    clear() {
      invalidate();
      render();
      if (typeof rerenderMapLegend === 'function') rerenderMapLegend();
    },

    on3d, off3d,

    // 🕵️ Suspect repeater's per-hop simulation: the same trace and sums for
    // one pair, drawing nothing and leaving this tool as it is. Resolves to
    // { ok, summary } (summaryOf) or { ok: false, error }.
    simulate(fromId, toId, opt) {
      const st = byId(fromId), tgt = byId(toId);
      if (!placed(st) || !placed(tgt)) return Promise.resolve({ ok: false, error: 'Both ends need a place on the map.' });
      const R = (opt && opt.radiusKm > 0) ? opt.radiusKm : radiusKm();
      // A fade margin from the caller (the Longley–Rice figure the fade margin
      // layer gives the hop) stands in for this tool's own rough budget, so the
      // frames are sent at the signal the rest of the app expects there.
      const given = opt && Number.isFinite(opt.marginDb) ? opt.marginDb : null;
      return compute(st, tgt, R).then(out => {
        if (!out.ok) return out;
        if (given != null) {
          const r = out.res;
          const rhos = r.tr.paths.filter(p => p.db >= -40).map(p => p.rho);
          const snr = Math.max(-5, Math.min(40, SNR_AT_THRESHOLD + given));
          r.budget = { ...r.budget, ownMargin: r.budget.margin, margin: given, snr, given: true };
          r.frames = Multipath.frames(rhos, snr, { n: 3000 });
        }
        return { ok: true, summary: summaryOf(out.res) };
      })
        .catch(e => ({ ok: false, error: (e && e.message) || String(e) }));
    },

    // Opened on one pair and traced: 🕵️ Suspect repeater's "Echoes" link.
    openPair(fromId, toId) {
      if (!byId(fromId) || !byId(toId)) return;
      choose(fromId);
      cfg.targetId = toId; tgtOther = false;
      invalidate();
      render();
      run();
    },

    // For tests and the agent of a page: what the last run found.
    result() {
      if (!res) return null;
      const { tr, budget, fades: fd, frames: fr } = res;
      return { station: res.st.id, target: res.tgt.id, radiusKm: res.R, direct: tr.direct, paths: tr.paths, budget, fades: fd,
               frames: fr ? { n: fr.n, withEchoes: fr.withEchoes.counts, without: fr.without.counts } : null };
    },
    // For the tests: whether the 3-D layer is on the map, how many frames it
    // drew, what it holds, and a shader that would not link.
    state3d() {
      const G = gl.map && res ? geom3d() : null;
      return { map: !!gl.map, added: !!gl.added, frames: gl.frames || 0, failed: gl.failed || null,
               rays: G ? G.ribN / 6 : 0, sparks: G ? G.ptsN : 0, r: gl.r, onScreen: G && gl.mat ? onScreen3d(G) : null };
    },
    dataState() { return { phase: data.phase, flip: data.flip ? data.flip.length : 0, links: data.links ? data.links.length : 0, err: data.err }; },
  };

  // The sending station set, and its first hop (or nearest mast) as target.
  function choose(id) {
    cfg.stationId = id;
    cfg.targetId = null;
    const st = byId(id);
    const tg = st ? targets(st) : [];
    cfg.targetId = tg.length ? tg[0].s.id : null;
    hitQ = ''; tgtQ = ''; tgtOther = false;
    invalidate();
  }

  // Play again from where it was paused, without moving the clock.
  function startAnimKeep() {
    stopAnim();
    const tick = now => {
      anim.raf = 0;
      if (!res || !map) return;
      frame(now);
      if (!still() && !document.hidden && !anim.paused) anim.raf = requestAnimationFrame(tick);
    };
    anim.raf = requestAnimationFrame(tick);
  }
})();
