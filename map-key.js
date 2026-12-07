// MegaNet — map-key.js
//
//   MapKey   the 🔑 Key button in the Stations map's top-right corner, under
//            AHD, and the small key it opens over the map: what each symbol,
//            line and colour on the map *as it is now* means. Only the layers
//            that are on, and for the stations only the kinds that are in
//            view, each with how many — so it changes as the map is panned,
//            zoomed, filtered or has a layer switched on or off.
//
// After core.js, before init.js — index.html holds the order and the reasons.
// Reaches back to app.js for mapLegendHtml, primaryRole and setDockTab, and
// core.js for state, esc and termHtml — all from inside its own functions.
// Nothing runs at load: app.js attaches the button when it builds the map, and
// rerenderMapLegend() (app.js) refreshes the key with the side panel's legend.
//
// ── Asked for ────────────────────────────────────────────────────────────────
// "a key or legend button … in this corner … an active key … that shows …
// the different symbols and lines and stuff drawn on the current map … depending
// on what's in view and what's turned on and off" (7 Dec 2026).
//
// ── Why a second legend rather than a button to the first ───────────────────
// The full legend is still the side panel's 🔑 pane (Map look › Legend), and it
// is the same words: the key is mapLegendHtml() asked about the view (the
// `view` argument), so a layer's key is written once and the two cannot
// disagree. What the key adds is the view — the station kinds and the filter's
// rings counted for what is on screen, and none of the "also available" list —
// and where it is: on the map, next to the thing it explains, small enough to
// leave open while panning. Its ✕ shuts it; "Full legend" opens the pane.
//
// ── What "in view" decides, and what it does not ─────────────────────────────
// The station pins: their kinds, their shapes and colours (a gauge's triangle,
// grey, black, the Bureau's outlines), the filter's rings, proposed and
// decommissioned — counted off state.mapMarkers inside the map's bounds, pins
// gathered into a cluster included (the cluster's own row says what a cluster
// is). An overlay's rows show while its layer is on: each layer's key already
// lists only what it draws (the survey marks, for one, only the kinds drawn),
// and a layer switched on is one somebody wants explained.
const MapKey = (() => {
  const STORE = 'mn-map-key';
  const WAIT_MS = 120;           // a pan's moveend, then the key — not every frame of it

  // The words on the key that mean something particular here, for the hover
  // and for the key's own "What the words mean" fold.
  const WORDS = {
    inView: 'Only what is on screen right now. Pan or zoom and the key follows: a kind of station '
      + 'with no pin in view drops out, and the numbers are how many pins of each are in view.',
    layersOn: 'Each map layer switched on in Map look › Layers, with its symbols. Switch a layer off '
      + 'and its rows go.',
  };

  let openNow = null;            // read once, the first time anything asks
  const maps = new Set();        // maps wearing the button
  let timer = 0;

  function isOpen() {
    if (openNow === null) {
      try { openNow = localStorage.getItem(STORE) === 'open'; } catch (_) { openNow = false; }
    }
    return openNow;
  }

  // ── Counting what is in view (pure: test/mapkey.mjs) ─────────────────────
  // markers: [{ mnStation: { lat, lon, roles, proposed, decommissioned },
  //             mnHit, mnSymbol: MapSymbols.pin()'s answer }]
  // bounds:  anything with contains([lat, lon]) — a Leaflet LatLngBounds
  // roleOf:  station → 'field' | 'repeater' | 'base'
  function count(markers, bounds, roleOf) {
    const out = { total: 0, roles: {}, hit: 0, proposed: 0, decom: 0, sym: {} };
    for (const m of markers || []) {
      const s = m && m.mnStation;
      if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lon)) continue;
      if (bounds && !bounds.contains([s.lat, s.lon])) continue;
      out.total++;
      const r = roleOf(s);
      out.roles[r] = (out.roles[r] || 0) + 1;
      if (m.mnHit) out.hit++;
      if (s.proposed) out.proposed++;
      if (s.decommissioned) out.decom++;
      const y = m.mnSymbol;
      if (y) {
        for (const k of ['triangle', 'manual', 'tm']) if (y[k]) out.sym[k] = (out.sym[k] || 0) + 1;
        if (y.outline) {
          const k = y.outlineDash ? 'information' : 'forecast';
          out.sym[k] = (out.sym[k] || 0) + 1;
        }
      }
    }
    return out;
  }

  // ── The key's frame (pure apart from the legend it is handed) ────────────
  function cardHtml(legend, view) {
    const n = view ? view.total : 0;
    const what = n ? `${n} station${n === 1 ? '' : 's'} in view` : 'No stations in view';
    const words = Object.entries({ 'In view': WORDS.inView, 'Layers on': WORDS.layersOn })
      .map(([w, m]) => `<li><strong>${esc(w)}</strong> — ${esc(m)}</li>`).join('');
    return `
      <div class="mn-key-head">
        <strong class="mn-key-title">Key</strong>
        <span class="small txt-muted mn-key-sub">${termHtml(what, WORDS.inView)}</span>
        <button type="button" class="mn-key-close" data-key-act="close"
                aria-label="Close the key" title="Close the key">✕</button>
      </div>
      <div class="mn-key-body map-legend">${legend}</div>
      <div class="mn-key-foot">
        <button type="button" class="link-btn small" data-key-act="full"
                title="The whole legend in the side panel, with every layer you can switch on">Full legend ›</button>
        <details class="mn-key-words small"><summary>What the words mean</summary><ul>${words}</ul></details>
      </div>`;
  }

  // ── On the map ────────────────────────────────────────────────────────────
  const live = m => {
    const el = m && m.getContainer && m.getContainer();
    return !!(el && document.contains(el));
  };

  function viewOf(map) {
    let bounds = null;
    try { bounds = map.getBounds(); } catch (_) { /* not laid out yet: count everything */ }
    return count(state.mapMarkers, bounds, primaryRole);
  }

  function paint(map) {
    const b = map._mnKeyBtn;
    if (b) {
      b.setAttribute('aria-pressed', String(isOpen()));
      b.classList.toggle('is-on', isOpen());
    }
    let card = map._mnKeyCard;
    if (!isOpen()) { if (card) card.hidden = true; return; }
    if (!card) {
      card = L.DomUtil.create('div', 'mn-key', map.getContainer());
      card.setAttribute('role', 'region');
      card.setAttribute('aria-label', 'Map key — what the symbols on the map mean');
      L.DomEvent.disableClickPropagation(card);
      L.DomEvent.disableScrollPropagation(card);
      card.addEventListener('click', e => {
        const act = e.target.closest && e.target.closest('[data-key-act]');
        if (!act) return;
        if (act.dataset.keyAct === 'close') setOpen(false);
        if (act.dataset.keyAct === 'full' && typeof setDockTab === 'function') setDockTab('map-legend');
      });
      map._mnKeyCard = card;
    }
    card.hidden = false;
    const view = viewOf(map);
    let legend = '';
    try { legend = mapLegendHtml(view); } catch (e) { console.warn('[map-key]', e); }
    const open = card.querySelector('.mn-key-words');
    const keepOpen = !!(open && open.open);
    card.innerHTML = cardHtml(legend, view);
    if (keepOpen) card.querySelector('.mn-key-words').open = true;
  }

  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const m of [...maps]) {
        if (!live(m)) { maps.delete(m); continue; }
        paint(m);
      }
    }, WAIT_MS);
  }

  function setOpen(on) {
    openNow = !!on;
    try { localStorage.setItem(STORE, on ? 'open' : 'shut'); } catch (_) { /* still set for this session */ }
    for (const m of [...maps]) if (live(m)) paint(m); else maps.delete(m);
  }

  // The button: a small round control under AHD, in 💬's dress.
  function attach(map) {
    if (!map || typeof L === 'undefined') return;
    if (map._mnKeyBtn) { paint(map); return; }
    const ctl = L.control({ position: 'topright' });
    ctl.onAdd = () => {
      const b = L.DomUtil.create('button', 'mn-map-tips mn-map-key');
      b.type = 'button';
      b.innerHTML = '<span aria-hidden="true">🔑</span>';
      b.setAttribute('aria-label', 'Map key — what the symbols, lines and colours on the map mean');
      b.title = 'Key — what the symbols, lines and colours on the map mean, for what is in view and switched on';
      L.DomEvent.disableClickPropagation(b);
      L.DomEvent.on(b, 'click', L.DomEvent.stop);
      L.DomEvent.on(b, 'click', () => setOpen(!isOpen()));
      L.DomEvent.on(b, 'dblclick', L.DomEvent.stop);
      map._mnKeyBtn = b;
      return b;
    };
    ctl.addTo(map);
    maps.add(map);
    map.on('moveend zoomend', () => { if (isOpen()) refresh(); });
    paint(map);
  }

  return { attach, refresh, setOpen, isOpen, count, cardHtml, WORDS };
})();

