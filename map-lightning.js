// MegaNet — map-lightning.js
//
//   MapLightning   lightning strikes on the Stations map: each strike where the
//                  detection network placed it, coloured by how long ago, a
//                  cross for cloud-to-ground and a dot for in-cloud, and the
//                  stations with strikes close by named under the switch.
//
// After core.js, before init.js — index.html holds the order and the reasons.
// Reaches back to core.js for `state`, `esc`, `escAttr` and `termHtml`, to
// app.js for rerenderMapLegend and goToStation, and to dbProxyAvailable — all
// at call time; nothing here runs at load (`npm run toplevel`).
//
// ── Where the strikes come from ─────────────────────────────────────────────
// /api/lightning (worker/lightning.js), which asks Xweather's Lightning API for
// the strikes of the last five minutes within 100 km of the middle of the map.
// Asked once a minute while the layer is on and the page is in view, and again
// when the middle of the map moves more than REASK_KM. Every strike seen is
// kept for KEEP_MS, so an hour's trail builds up behind a storm while the
// layer is on. The 100 km circle asked about is drawn dashed, so nobody reads
// an empty map past it as a fine day.
//
// Until the Worker has its Xweather secrets it says so, and the note offers
// DEMO strikes instead: two made-up storms drifting north-east near the
// middle of the map, so the layer can be tried. Every place a demo strike
// shows says DEMO.
//
// ── The z budget (map-survey.js) ─────────────────────────────────────────────
// Its own pane at 404, over the network's canvas (400) and the rain figures
// (402), under the station pins' panes: a strike sits on the country, a pin
// still takes the click. Pointer events on, for the strike's tooltip.
//
// Colours are literal hexes, for MapWind's reason (Leaflet path options take
// no var()). Hot to cold with age: the newest strike is the brightest.
//
// 2-D only, like the rain: the tilted map does not draw it yet.
const MapLightning = (function () {
  const MIN = 60000;
  const PANE = 'mnLightning', PANE_Z = 404;
  const API_ORIGIN = 'https://floodwarning.net';
  const POLL_MS = MIN;             // ask the feed this often while on and in view
  const KEEP_MS = 60 * MIN;        // keep a strike on the map this long
  const REASK_KM = 40;             // the middle moved this far: ask now
  const NEAR_KM = 10;              // a strike this close to a station counts for it
  const NEAR_MS = 15 * MIN;        // …if it is this recent
  const NEAR_SHOWN = 6;            // stations named in the note
  const DRAW_MAX = 3000;           // newest kept if a storm is bigger than this
  const AU = { s: -44.5, n: -9, w: 112, e: 154.5 };

  const BANDS = [
    { max: 5 * MIN,  color: '#fff176', words: 'under 5 minutes ago' },
    { max: 15 * MIN, color: '#ffa726', words: '5 to 15 minutes ago' },
    { max: 30 * MIN, color: '#ef5350', words: '15 to 30 minutes ago' },
    { max: 60 * MIN, color: '#8e24aa', words: '30 to 60 minutes ago' },
  ];

  // The words on this layer that mean something particular, one list: the
  // legend's hover and the fold under it are built from it.
  const TERMS = {
    cg: ['Cloud-to-ground', 'A strike that reached the ground. The kind that damages equipment and hurts people; drawn as a cross.'],
    ic: ['In-cloud', 'A flash that stayed inside the cloud or went cloud to cloud. It means a storm is active overhead, but nothing was hit; drawn as a dot.'],
    ka: ['kA', 'Kiloamperes: the peak current the network measured. Minus is a negative strike (most of them); plus is a positive strike, rarer and usually stronger.'],
    area: ['Area asked', 'The feed answers for 100 km around the middle of the map. Past the dashed circle nothing was asked, so no strike shown there is not a fine day.'],
    demo: ['DEMO', 'Made-up strikes from two pretend storms, to try the layer while no lightning feed is set up. Not real lightning.'],
  };
  const term = k => (typeof termHtml === 'function' ? termHtml(TERMS[k][0], TERMS[k][1]) : esc(TERMS[k][0]));

  let map = null, layer = null, ring = null, timer = null, seq = 0;
  let feed = null;                 // GET /api/lightning: { configured, source }
  let seen = new Map();            // id → { id, lat, lon, t, type, ka }
  let demo = false, demoAt = null, demoLast = 0;
  let capped = null;               // the day's asks are used: when they start again
  let askedAt = null, askedMs = 0, stale = null;
  let note = { kind: 'off' };

  function apiOrigin() {
    return typeof dbProxyAvailable === 'function' && dbProxyAvailable() ? '' : API_ORIGIN;
  }

  function km(aLat, aLon, bLat, bLon) {
    const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  }

  function bandOf(ageMs) {
    return BANDS.find(b => ageMs < b.max) || null;
  }

  function agoWords(ms) {
    const m = Math.floor(ms / MIN);
    return m < 1 ? 'under a minute ago' : m === 1 ? '1 minute ago' : `${m} minutes ago`;
  }

  // ── The demo storms ───────────────────────────────────────────────────────
  // Two cells near where the map was when the demo started, each 7 km across,
  // drifting north-east at 35 km/h; about six strikes a minute each, six in
  // ten of them in-cloud. A strike's place is the cell's place at its time.
  function cellAt(i, t) {
    const hrs = (t - demoAt.t0) / 3600000;
    const off = i === 0 ? [-0.25, -0.35] : [0.15, 0.2];
    const d = 35 * hrs / 111;                           // degrees moved, roughly
    return [demoAt.lat + off[0] + d * 0.7, demoAt.lon + off[1] + d * 0.7];
  }
  function demoStrikes(from, to) {
    const out = [];
    for (let i = 0; i < 2; i++) {
      for (let t = from; t < to; t += MIN / 6 * (0.5 + Math.random())) {
        const [cLat, cLon] = cellAt(i, t);
        const a = Math.random() * 2 * Math.PI, r = Math.sqrt(Math.random()) * 0.07;
        const ic = Math.random() < 0.6;
        out.push({
          id: `demo-${i}-${Math.round(t)}`, lat: cLat + r * Math.cos(a), lon: cLon + r * Math.sin(a), t,
          type: ic ? 'ic' : 'cg', ka: Math.round((ic ? 5 : 8 + Math.random() * 30) * (Math.random() < 0.9 ? -10 : 10)) / 10,
          demo: true,
        });
      }
    }
    return out;
  }

  // ── Asking ────────────────────────────────────────────────────────────────

  function setNote(kind, extra) {
    note = { kind, ...(extra || {}) };
    const el = document.getElementById('map-lightning-note');
    if (el) el.innerHTML = noteHtml();
  }

  async function feedInfo() {
    if (feed) return feed;
    const r = await fetch(`${apiOrigin()}/api/lightning`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    feed = await r.json();
    return feed;
  }

  function prune(now) {
    for (const [id, s] of seen) if (now - s.t >= KEEP_MS) seen.delete(id);
  }

  async function poll() {
    const mine = ++seq;
    clearTimeout(timer);
    if (!map || !state.mapLightning) return;
    const now = Date.now();
    try {
      if (demo) {
        for (const s of demoStrikes(Math.max(demoLast, now - KEEP_MS), now)) seen.set(s.id, s);
        demoLast = now;
      } else {
        const f = await feedInfo();
        if (mine !== seq) return;
        if (!f.configured) { prune(now); render(); setNote('nofeed'); return; }
        const c = map.getCenter();
        if (!(c.lat >= AU.s && c.lat <= AU.n && c.lng >= AU.w && c.lng <= AU.e)) {
          prune(now); render(); setNote('outside'); schedule(); return;
        }
        if (!askedAt) setNote('loading');
        const r = await fetch(`${apiOrigin()}/api/lightning?at=${c.lat.toFixed(3)},${c.lng.toFixed(3)}`, { cache: 'no-store' });
        const body = await r.json().catch(() => null);
        if (mine !== seq) return;
        if (!r.ok || !body || !Array.isArray(body.strikes)) throw new Error((body && body.error) || `HTTP ${r.status}`);
        for (const s of body.strikes) seen.set(s.id, s);
        askedAt = { lat: body.at[0], lon: body.at[1], radiusKm: body.radius_km, centre: [c.lat, c.lng] };
        askedMs = Date.parse(body.fetched) || askedMs || now;
        // Flood-Net asks the feed at most so many times a day; once that is
        // used, the worker answers with what it already holds, or nothing.
        capped = body.capped ? (Date.parse(body.resets) || true) : null;
        stale = body.capped ? null : (body.stale || null);
        if (map.attributionControl && body.source) map.attributionControl.addAttribution(body.source.credit);
      }
      prune(now);
      render();
      setNote(demo ? 'demo' : 'live');
    } catch (err) {
      if (mine !== seq) return;
      setNote('error', { why: String(err && err.message || err).slice(0, 160) });
    }
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (!map || !state.mapLightning) return;
    timer = setTimeout(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') schedule();
      else poll();
    }, POLL_MS);
  }

  function onMove() {
    if (!map || !state.mapLightning || demo || !feed || !feed.configured || !askedAt) return;
    const c = map.getCenter();
    if (km(askedAt.centre[0], askedAt.centre[1], c.lat, c.lng) > REASK_KM) poll();
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  function clearLayer() {
    if (layer && map) map.removeLayer(layer);
    if (ring && map) map.removeLayer(ring);
    layer = null; ring = null;
  }

  function crossIcon(color) {
    return L.divIcon({
      className: 'mn-ltg-cg',
      iconSize: [14, 14], iconAnchor: [7, 7],
      html: `<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">`
          + `<path d="M7 1v12M1 7h12" stroke="#000" stroke-width="4.5" stroke-linecap="round" opacity=".55"/>`
          + `<path d="M7 1v12M1 7h12" stroke="${color}" stroke-width="2.5" stroke-linecap="round"/></svg>`,
    });
  }

  function tipText(s, now) {
    const kind = s.type === 'ic' ? 'In-cloud flash' : 'Cloud-to-ground strike';
    const amps = s.ka == null ? '' : ` · ${s.ka > 0 ? '+' : ''}${s.ka} kA`;
    return `${s.demo ? 'DEMO — not real. ' : ''}${kind} · ${agoWords(now - s.t)}${amps}`;
  }

  function render() {
    if (!map) return;
    clearLayer();
    if (!state.mapLightning) return;
    const now = Date.now();
    const list = [...seen.values()].sort((a, b) => a.t - b.t).slice(-DRAW_MAX);
    layer = L.layerGroup();
    const icons = new Map();
    for (const s of list) {
      const b = bandOf(now - s.t);
      if (!b) continue;
      let m;
      if (s.type === 'ic') {
        m = L.circleMarker([s.lat, s.lon], { pane: PANE, radius: 3, weight: 1, color: '#000', opacity: 0.5, fillColor: b.color, fillOpacity: 0.9 });
      } else {
        if (!icons.has(b.color)) icons.set(b.color, crossIcon(b.color));
        m = L.marker([s.lat, s.lon], { pane: PANE, icon: icons.get(b.color), keyboard: false });
      }
      m.bindTooltip(tipText(s, now), { direction: 'top' });
      layer.addLayer(m);
    }
    layer.addTo(map);
    if (!demo && askedAt) {
      ring = L.circle([askedAt.lat, askedAt.lon], {
        pane: PANE, radius: askedAt.radiusKm * 1000, interactive: false,
        color: '#ffd54f', weight: 1.5, opacity: 0.7, dashArray: '6 6', fill: false,
      }).addTo(map);
    }
  }

  // The stations with a strike within NEAR_KM in the last NEAR_MS, most first.
  function nearStations(now) {
    const recent = [...seen.values()].filter(s => now - s.t < NEAR_MS);
    if (!recent.length) return [];
    const out = [];
    for (const st of (state.data && state.data.stations) || []) {
      const lat = +st.lat, lon = +st.lon;
      if (st.lat == null || st.lat === '' || !isFinite(lat) || !isFinite(lon)) continue;
      let n = 0, cg = 0, closest = Infinity;
      for (const s of recent) {
        if (Math.abs(s.lat - lat) > 0.1 || Math.abs(s.lon - lon) > 0.12) continue;
        const d = km(lat, lon, s.lat, s.lon);
        if (d <= NEAR_KM) { n++; if (s.type !== 'ic') cg++; closest = Math.min(closest, d); }
      }
      if (n) out.push({ st, n, cg, closest });
    }
    return out.sort((a, b) => b.cg - a.cg || b.n - a.n || a.closest - b.closest);
  }

  // ── Words ─────────────────────────────────────────────────────────────────

  function counts(now) {
    let cg = 0, ic = 0;
    for (const s of seen.values()) { if (now - s.t < KEEP_MS) { if (s.type === 'ic') ic++; else cg++; } }
    return { cg, ic };
  }

  function nearHtml(now) {
    const near = nearStations(now);
    if (!near.length) return `<br>No station has had a strike within ${NEAR_KM} km in the last ${NEAR_MS / MIN} minutes.`;
    const rows = near.slice(0, NEAR_SHOWN).map(x =>
      `<button class="link-btn" onclick="goToStation('${escAttr(x.st.id)}')">${esc(x.st.name || x.st.id)}</button>`
      + ` (${x.n} within ${NEAR_KM} km, ${x.cg} to ground, nearest ${x.closest.toFixed(1)} km)`);
    const more = near.length > NEAR_SHOWN ? ` and ${near.length - NEAR_SHOWN} more` : '';
    return `<br><b>Strikes near stations, last ${NEAR_MS / MIN} minutes:</b> ${rows.join('; ')}${more}.`;
  }

  function cappedHtml() {
    if (!capped) return '';
    const at = typeof capped === 'number'
      ? new Date(capped).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'midnight';
    return `<b>Today's lightning allowance is used up</b>, so no new strikes are shown until ${esc(at)} (midnight in Brisbane). `;
  }

  function noteHtml() {
    const now = Date.now();
    switch (note.kind) {
      case 'off': return 'Lightning strikes from the last hour, coloured by age. Off.';
      case 'loading': return 'Asking the lightning feed…';
      case 'outside': return 'The middle of the map is outside Australia, so the lightning feed was not asked.';
      case 'error': return `The lightning feed could not be read (${esc(note.why || 'no reason given')}). It is asked again in a minute.`;
      case 'nofeed': return 'No lightning feed is set up yet, so there are no real strikes to show. '
        + `<button class="link-btn" onclick="MapLightning.setDemo(true)">Show demo strikes</button> to try the layer.`;
      case 'demo': {
        const c = counts(now);
        return `<b>${term('demo')}:</b> ${c.cg} made-up cloud-to-ground strikes and ${c.ic} in-cloud flashes from two pretend storms. `
          + `Not real lightning. <button class="link-btn" onclick="MapLightning.setDemo(false)">Stop the demo</button>${nearHtml(now)}`;
      }
      case 'live': {
        const c = counts(now);
        const when = askedMs ? new Date(askedMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
        return `${c.cg} cloud-to-ground strikes and ${c.ic} in-cloud flashes seen since the layer was turned on (the last hour at most), `
          + `within 100 km of the middle of the map (the dashed circle). ${when ? `Asked at ${esc(when)}${stale ? ', an older answer: ' + esc(stale) : ''}. ` : ''}`
          + `${cappedHtml()}${esc(feed && feed.source ? feed.source.credit : '')}. Not a warning: for thunderstorm warnings go to the Bureau of Meteorology.${nearHtml(now)}`;
      }
      default: return '';
    }
  }

  function legendHtml() {
    const sw = b => `<span class="legend-item"><span class="legend-sq" style="--dot:${b.color}"></span><span class="small">Strike ${b.words}</span></span>`;
    return `
      <span class="legend-item"><span class="small"><b>⚡ Lightning${demo ? ` — ${term('demo')}` : ''}</b></span></span>
      ${BANDS.map(sw).join('')}
      <span class="legend-item"><span class="small">✚ ${term('cg')} · ● ${term('ic')} · hover a strike for its ${term('ka')}</span></span>
      ${demo ? '' : `<span class="legend-item"><span class="small">┄ ${term('area')}</span></span>`}
      <details class="small"><summary>What the words on this layer mean</summary>
        ${Object.keys(TERMS).map(k => `<p><b>${esc(TERMS[k][0])}</b>: ${esc(TERMS[k][1])}</p>`).join('')}
      </details>`;
  }

  function controlsHtml() {
    return `
    <label class="filter-check"
           title="Lightning strikes from the last hour where the detection network placed them, coloured by age: a cross reached the ground, a dot stayed in the cloud. Stations with strikes close by are named underneath.">
      <input type="checkbox" ${state.mapLightning ? 'checked' : ''}
             onchange="MapLightning.setEnabled(this.checked);rerenderMapLegend()">
      ⚡ Lightning (live strikes)
    </label>
    <p class="filter-note" id="map-lightning-note">${noteHtml()}</p>`;
  }

  function start() {
    if (!map) return;
    setNote(demo ? 'demo' : 'loading');
    poll();
  }

  return {
    controlsHtml,
    legendHtml,
    noteHtml,
    // Does the legend claim the key right now?
    active() { return !!state.mapLightning && !!layer; },

    attach(m) {
      map = m;
      if (!m.getPane(PANE)) {
        const pane = m.createPane(PANE);
        pane.style.zIndex = PANE_Z;
      }
      m.on('moveend', onMove);
      if (state.mapLightning) start();
    },

    detach() {
      clearTimeout(timer);
      if (map) map.off('moveend', onMove);
      clearLayer();
      map = null;
      seq++;
    },

    setEnabled(on) {
      state.mapLightning = on;
      try { localStorage.setItem('mn-lightning', on ? 'on' : 'off'); } catch (_) {}
      if (!on) { clearTimeout(timer); clearLayer(); seq++; setNote('off'); return; }
      start();
    },

    // The demo storms, on or off. They start near where the map is looking.
    setDemo(on) {
      demo = !!on;
      seen = new Map();
      askedAt = null;
      if (demo && map) {
        const c = map.getCenter();
        demoAt = { lat: c.lat, lon: c.lng, t0: Date.now() - KEEP_MS };
        demoLast = 0;
      }
      if (!state.mapLightning) { state.mapLightning = true; try { localStorage.setItem('mn-lightning', 'on'); } catch (_) {} }
      start();
      if (typeof rerenderMapLegend === 'function') rerenderMapLegend();
    },

    // For the checks: what is held, and the stations near it.
    _held() { return [...seen.values()]; },
    _near() { return nearStations(Date.now()).map(x => ({ id: x.st.id, n: x.n, cg: x.cg })); },
  };
})();
if (typeof window !== 'undefined') window.MapLightning = MapLightning;
