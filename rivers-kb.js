// MegaNet — rivers-kb.js
//
//   RiversKb   💧 the Rivers & Catchments tab: where the rivers the stations
//              stand on are, how big their basins are, what flows into what,
//              and how long a flood takes to get from one gauge to the next.
//
//   One basin at a time (the picker at the top), drawn two ways that morph
//   into each other: the real map (every river, its width by the land that
//   drains through it, every gauge in place), and a transit map — the same
//   rivers and gauges with every bend straightened, the way a train map
//   draws a railway, with the travel time on each leg. On the transit map a
//   flood can be sent down from any gauge; on the real map a raindrop dropped
//   anywhere runs down to the mouth. Below them: the travel times as a table,
//   the basin's size against the others and against places people know, every
//   river in the network as length against area, the floods on record, and a
//   short quiz.
//
// Everything comes from data/rivers-kb.json, which tools/build_rivers_kb.py
// works out from files already in the repo (the Geofabric rivers and
// catchment areas, the Queensland basin outlines, stations.json and the flood
// peak records). The travel times are estimates from past flood peaks, and
// the page says so wherever one is shown.
//
// After core.js (esc, escAttr, termHtml), before init.js. Reaches across to
// app.js for goToStation, switchTab, resetStationFilters, newSearchRow and
// renderMain, only from a button press. Nothing runs at load.
//
// The chosen basin is a per-device convenience in localStorage under
// floodnet-rivers; every access is wrapped, and the tab works the same without
// it.

const RiversKb = (function () {
  const SRC = 'data/rivers-kb.json';
  const STORE = 'floodnet-rivers';
  let D = null;          // the file, once read
  let loading = null;
  let failed = '';

  const S = {
    basin: 'brisbane',
    mode: 'transit',     // 'real' | 'transit'
    t: 1,                // 0 = real map, 1 = transit map; in between while morphing
    stop: null,          // the gauge whose details are showing
    flood: null,         // index into the basin's floods, lit on the drawing
    wave: null,          // { route, hours, at, start, dur, reached }
    drop: null,          // { pts, at, text }
    allBasins: false,
    cmp: null,           // basin compared with on the shape drawing
    quiz: null,
    anim: 0,
  };

  // ── Words that mean something here ────────────────────────────────────────
  const WORDS = {
    'Basin': 'All the land whose rain drains to one river system and on to the sea or an inland lake. Queensland is split into 77 of them, each with a number; the New South Wales ones here are named after their river.',
    'Catchment': 'The land that drains to one point on a river, such as a gauge. A gauge\'s catchment is the part of its basin upstream of it: the further down the river, the bigger.',
    'Drains': 'The area of land whose rain runs past this point, in square kilometres. It is the best single measure of how big a river is at a place.',
    'Tributary': 'A smaller river or creek that flows into a bigger one. Where it joins is a junction.',
    'Mouth': 'Where a river ends: the sea, a lake, or the bigger river it flows into. Distances on this page are measured up the river from it.',
    'Gauge': 'A station that measures the water level (river height). Only gauges are drawn on the river maps; rain gauges are counted but not drawn.',
    'Transit map': 'A drawing that keeps the order of the gauges and which river joins which, and straightens every bend, the way a train map draws a railway. Distances on it are not to scale.',
    'Travel time': 'How long a flood peak takes to get from one gauge to the next one downstream. Here it is worked out from past floods: the middle (median) gap between a peak at the upper gauge and the crest at the lower one, over at least three floods. An estimate, not the Bureau\'s published figure.',
    'Range': 'The middle half of the past floods\' travel times: a quarter of them were quicker than the first figure, a quarter slower than the second.',
    'Minor flood level': 'The height at the gauge where the Bureau classes a flood as minor: low-lying areas next to the river go under and some roads may close.',
    'Moderate flood level': 'The height where the Bureau classes a flood as moderate: some buildings may be affected and main roads may close.',
    'Major flood level': 'The height where the Bureau classes a flood as major: many buildings flooded, towns may be cut off.',
    'Record peak': 'The highest flood peak in the records Flood-Net holds for this gauge (the Bureau\'s peak listings). Older floods may have gone higher before the gauge was there.',
    'Floods above minor': 'How many times, in a year, a gauge in this basin peaked at or above its minor flood level. One flood that reaches ten gauges counts ten.',
  };
  function term(w, text) { return typeof termHtml === 'function' ? termHtml(text || w, WORDS[w]) : esc(text || w); }

  // Places people know, for scale. Areas from the Australian Bureau of
  // Statistics (Tasmania, Victoria, Greater Sydney) and the UK Office for
  // National Statistics (England), rounded.
  const PLACES = [
    { name: 'Greater Sydney', area: 12368 },
    { name: 'Tasmania', area: 68401 },
    { name: 'England', area: 130279 },
    { name: 'Victoria', area: 227444 },
  ];

  // ── Storage ───────────────────────────────────────────────────────────────
  function loadPrefs() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (v && typeof v.basin === 'string') S.basin = v.basin;
      if (v && (v.mode === 'real' || v.mode === 'transit')) { S.mode = v.mode; S.t = v.mode === 'real' ? 0 : 1; }
    } catch (_) { /* a convenience only */ }
  }
  function savePrefs() {
    try { localStorage.setItem(STORE, JSON.stringify({ basin: S.basin, mode: S.mode })); } catch (_) { /* ignore */ }
  }
  function still() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) { return false; }
  }

  // ── The data ──────────────────────────────────────────────────────────────
  function dec(s, q = 1000) {
    const pts = []; let i = 0, lat = 0, lon = 0;
    while (i < s.length) {
      for (let k = 0; k < 2; k++) {
        let sh = 0, r = 0, b;
        do { b = s.charCodeAt(i++) - 63; r |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20);
        const v = (r & 1) ? ~(r >> 1) : (r >> 1);
        if (k === 0) lat += v; else lon += v;
      }
      pts.push([lat / q, lon / q]);
    }
    return pts;
  }

  function load() {
    if (D || loading) return loading;
    loading = fetch(SRC).then(r => { if (!r.ok) throw new Error(`${r.status}`); return r.json(); }).then(doc => {
      D = doc;
      D.basinById = {};
      for (const b of D.basins) D.basinById[b.id] = b;
      D.legFrom = {};
      for (const l of D.legs) D.legFrom[l.a] = l;
      D.riverBasin = {};
      D.rivers.forEach((r, i) => { r.i = i; r.kids = []; });
      D.rivers.forEach(r => { if (r.parent != null) D.rivers[r.parent].kids.push(r.i); });
      D.byBasin = {};
      for (const r of D.rivers) (D.byBasin[r.basin] = D.byBasin[r.basin] || []).push(r.i);
      if (!D.basinById[S.basin]) S.basin = D.basinById.brisbane ? 'brisbane' : D.basins[0].id;
      paintAll();
    }).catch(e => { failed = String(e && e.message || e); paintAll(); });
    return loading;
  }

  function basin() { return D && D.basinById[S.basin]; }
  function stop(k) { return D.stops[k]; }
  function riverName(i) { return D.rivers[i] ? D.rivers[i].name : ''; }
  function fmtArea(a) { return a == null ? '—' : a >= 10000 ? `${Math.round(a / 1000).toLocaleString()} 000 km²` : `${Math.round(a).toLocaleString()} km²`; }
  function fmtKm(k) { return k >= 100 ? `${Math.round(k)} km` : `${(+k).toFixed(1)} km`; }
  function fmtH(h) {
    if (h == null) return '—';
    if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
    if (h < 48) return `${h < 10 ? (+h).toFixed(1).replace(/\.0$/, '') : Math.round(h)} h`;
    const d = h / 24; return `${d < 10 ? d.toFixed(1).replace(/\.0$/, '') : Math.round(d)} days`;
  }
  function shortName(n, max = 15) { return n.length > max ? n.slice(0, max - 1) + '…' : n; }

  // ── The basin's rivers: which are kept on the transit map ──────────────────
  function basinRivers(bid) { return (D.byBasin[bid] || []).map(i => D.rivers[i]); }

  // Rivers with a gauge, the rivers they flow into inside the basin, and
  // nothing else: a creek with no gauge on it has nothing to show there.
  function transitRivers(bid) {
    const keep = new Set();
    for (const r of basinRivers(bid)) {
      if (!r.stops.length) continue;
      let j = r.i;
      while (j != null && D.rivers[j].basin === bid && !keep.has(j)) { keep.add(j); j = D.rivers[j].parent; }
    }
    return keep;
  }

  // ── The transit map's layout ──────────────────────────────────────────────
  // Every river runs left to right, its source on the left and its mouth on
  // the right, so the water always moves the same way across the screen. A
  // tributary leaves its river at 45° and then runs level, one row out; the
  // tributaries on one side are nested, the one nearest the mouth outermost,
  // so no two lines cross: each leaves at 45° for one row, goes straight out
  // to its own row (clear of the inner ones, which all join further up), and
  // runs level from there. A tributary's own tributaries go further out on the
  // same side. Rows are RH apart and the stops along a line G apart.
  const G = 92, RH = 46;

  function layout(bid) {
    const keep = transitRivers(bid);
    const kids = i => D.rivers[i].kids.filter(c => keep.has(c));
    const H = {};
    const height = i => H[i] != null ? H[i] : (H[i] = 1 + kids(i).reduce((s, c) => s + height(c), 0));
    // The river system with the most gauges first: it is the one the box opens on.
    const gauges = i => D.rivers[i].stops.length + kids(i).reduce((s, c) => s + gauges(c), 0);
    const roots = [...keep].filter(i => !keep.has(D.rivers[i].parent)).sort((a, b) => gauges(b) - gauges(a) || D.rivers[b].area - D.rivers[a].area);
    const pos = {};       // stop key → [x, y]
    const lines = {};     // river i → [[x, y, stopKey|null], …] mouth first
    const corner = {};    // river i → { join: [x, y], corner: [x, y] }
    const exits = [];
    let y = 0, minX = 0;

    function place(i, x0, y0, dir, isRoot) {
      const r = D.rivers[i];
      const ks = kids(i);
      const side = {};
      if (isRoot) {
        // Balance the two sides, the biggest subtrees first.
        let up = 0, dn = 0;
        for (const c of [...ks].sort((a, b) => height(b) - height(a))) {
          if (up <= dn) { side[c] = -1; up += height(c); } else { side[c] = 1; dn += height(c); }
        }
      } else for (const c of ks) side[c] = dir;
      // Rows: on each side, the most upstream tributary innermost.
      const base = {};
      for (const s of [-1, 1]) {
        let b = 1;
        ks.filter(c => side[c] === s).sort((a, c) => D.rivers[c].at - D.rivers[a].at)
          .forEach(c => { base[c] = b; b += height(c); });
      }
      const ev = [
        ...r.stops.map(k => ({ km: D.stops[k].km, k })),
        ...ks.map(c => ({ km: D.rivers[c].at || 0, c })),
      ].sort((a, b) => a.km - b.km);
      const line = [[x0, y0, null]];
      let x = x0 - (isRoot ? G * 0.6 : G * 0.5);
      for (const e of ev) {
        if (e.k) { pos[e.k] = [x, y0]; line.push([x, y0, e.k]); }
        else {
          const s = side[e.c], b = base[e.c];
          line.push([x, y0, null]);
          // One row out at 45°, then straight out to its own row, then level.
          const c1 = [x - RH, y0 + s * RH], cx = x - RH, cy = y0 + s * b * RH;
          corner[e.c] = { join: [x, y0], corner: c1, corner2: [cx, cy] };
          place(e.c, cx, cy, s, false);
          if (b > 1) lines[e.c].unshift([c1[0], c1[1], null]);
          lines[e.c].unshift([x, y0, null]);
        }
        x -= G;
      }
      line.push([x + G * 0.55, y0, null]);
      lines[i] = line;
      minX = Math.min(minX, x);
    }

    for (const i of roots) {
      const r = D.rivers[i];
      const ks = kids(i);
      // How far each side reaches, to stack the trees.
      let up = 0, dn = 0;
      for (const c of [...ks].sort((a, b) => height(b) - height(a))) { if (up <= dn) up += height(c); else dn += height(c); }
      y += up * RH + (y ? RH : 0);
      place(i, 0, y, 1, true);
      exits.push({ i, x: 0, y, into: r.parent != null ? D.rivers[r.parent].name : r.into || null });
      y += dn * RH + RH * 0.6;
    }
    let top = Infinity, bottom = -Infinity, left = Infinity;
    for (const l of Object.values(lines)) for (const [px, py] of l) { top = Math.min(top, py); bottom = Math.max(bottom, py); left = Math.min(left, px); }
    if (!isFinite(top)) { top = 0; bottom = 0; left = -200; }
    return { pos, lines, corner, exits, roots, keep, box: [left - 30, top - 46, 0 + 170, bottom + 40] };
  }

  // ── The real map's projection ─────────────────────────────────────────────
  // The real map fills a box RW wide at the drawing's right-hand end, where
  // the transit map's mouths are, so both are in view when it opens.
  function realFrame(bid, X0, W, Hh) {
    const rs = basinRivers(bid);
    const b = basin();
    let box = b.box && b.box.slice();
    if (!box) {
      box = [180, 0, 0, -90];
      for (const r of rs) for (const ln of r.lines) for (const [la, lo] of dec(ln)) {
        box[0] = Math.min(box[0], lo); box[2] = Math.max(box[2], lo); box[1] = Math.min(box[1], la); box[3] = Math.max(box[3], la);
      }
    }
    const lat0 = (box[1] + box[3]) / 2, c = Math.cos(lat0 * Math.PI / 180);
    const sx = (box[2] - box[0]) * c, sy = box[3] - box[1];
    const k = Math.min((W - 40) / (sx || 1), (Hh - 40) / (sy || 1));
    const ox = X0 + (W - sx * k) / 2, oy = (Hh - sy * k) / 2;
    return ([la, lo]) => [ox + (lo - box[0]) * c * k, oy + (box[3] - la) * k];
  }

  // Everything both drawings need, worked out once per basin.
  let cache = null;
  function geo() {
    if (cache && cache.bid === S.basin) return cache;
    const bid = S.basin, b = basin();
    const L = layout(bid);
    const [bx0, by0, bx1, by1] = L.box;
    const TW = bx1 - bx0, TH = by1 - by0;
    const W = Math.max(860, TW), Hh = Math.max(520, TH);
    const RW = Math.min(W, 1000);
    const P = realFrame(bid, W - RW, RW, Hh);
    // Transit coordinates into the same frame as the real map.
    const tx = ([x, y]) => [x - bx0 + (W - TW) / 2, y - by0 + (Hh - TH) / 2];
    const real = {}, transit = {};
    for (const k in L.pos) { const s = D.stops[k]; real[k] = P([s.lat, s.lon]); transit[k] = tx(L.pos[k]); }
    const rivers = basinRivers(bid).map(r => ({ r, runs: r.lines.map(ln => dec(ln).map(p => ({ ll: p, xy: P(p) }))) }));
    const mouthReal = i => { const r = D.rivers[i]; return P(dec(r.lines[0]).slice(0, 1)[0]); };
    // A transit line's real twin, point for point, so one can morph into the other.
    const lines = {};
    for (const i in L.lines) {
      const tl = L.lines[i];
      const rl = tl.map(([x, y, k], n) => {
        if (k) return real[k];
        if (n === tl.length - 1) { const prev = [...tl].reverse().find(p => p[2]); return prev ? real[prev[2]] : mouthReal(+i); }
        return mouthReal(+i);
      });
      // A junction point on a line is where a tributary leaves it: its real
      // twin is that tributary's mouth.
      tl.forEach(([x, y, k], n) => {
        if (k || n === 0 || n === tl.length - 1) return;
        const c = Object.keys(L.corner).find(ci => L.corner[ci].join[0] === x && L.corner[ci].join[1] === y && D.rivers[ci].parent === +i);
        if (c != null) rl[n] = mouthReal(+c);
      });
      lines[i] = { t: tl.map(p => tx(p)), r: rl, keys: tl.map(p => p[2]) };
    }
    const outline = (b.rings || []).map(ring => dec(ring).map(P));
    cache = { bid, W, Hh, L, P, real, transit, rivers, lines, outline, tx };
    return cache;
  }

  // ── The basin drawing ─────────────────────────────────────────────────────
  const lerp = (a, b, t) => a + (b - a) * t;
  const mix = (p, q, t) => [lerp(p[0], q[0], t), lerp(p[1], q[1], t)];
  const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const pth = pts => pts.map((p, n) => `${n ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');

  function floodClassOf(k) {
    if (S.flood == null) return 0;
    const h = D.history[S.basin];
    const f = h && h.floods[S.flood];
    return f && f.at ? (f.at[k] || 0) : 0;
  }

  function basinSvg() {
    const g = geo();
    const t = ease(S.t);
    const out = [];
    const maxA = Math.max(...g.rivers.map(x => x.r.area), 1);
    // The basin's outline and every river, fading as the drawing straightens.
    if (t < 1) {
      const o = 1 - t;
      for (const ring of g.outline) out.push(`<path class="rk-outline" d="${pth(ring)}Z" opacity="${o.toFixed(2)}"/>`);
      for (const { r, runs } of g.rivers) {
        const w = 0.7 + 4.5 * Math.sqrt(r.area / maxA);
        for (const run of runs) out.push(`<path class="rk-real" d="${pth(run.map(p => p.xy))}" stroke-width="${w.toFixed(2)}" opacity="${o.toFixed(2)}"><title>${esc(r.name)} — drains ${esc(fmtArea(r.area))}</title></path>`);
      }
    }
    // The gauged rivers, morphing.
    const tops = [];
    for (const i in g.lines) {
      const ln = g.lines[i];
      const pts = ln.t.map((p, n) => mix(ln.r[n], p, t));
      const r = D.rivers[i];
      const d = pth([...pts].reverse());   // drawn source to mouth, so the dashes run downstream
      out.push(`<path class="rk-line" d="${d}" style="--rk-w:${(2.5 + 4 * Math.sqrt(r.area / maxA)).toFixed(1)}px" opacity="${(0.35 + 0.65 * t).toFixed(2)}"><title>${esc(r.name)}</title></path>`);
      if (t > .98 && !still()) out.push(`<path class="rk-flow" d="${d}"/>`);
      if (t > .9) {
        // The river's name at its upstream end, like a line's terminus.
        const a = ln.t[ln.t.length - 1];
        tops.push(`<text class="rk-rname" x="${(a[0] - 6).toFixed(1)}" y="${(a[1] + 4).toFixed(1)}" text-anchor="end" opacity="${((t - .9) * 10).toFixed(2)}">${esc(r.name)}</text>`);
      }
    }
    // Where each root river goes on to.
    if (t > .9) {
      for (const e of g.L.exits) {
        const [x, y] = g.tx([e.x, e.y]);
        const into = e.into ? `on into the ${esc(e.into)}` : 'to its mouth';
        out.push(`<g class="rk-exit" opacity="${((t - .9) * 10).toFixed(2)}"><path d="M${x},${y}L${x + 26},${y}" marker-end="url(#rk-arrow)"/><text x="${x + 32}" y="${y + 4}">${into}</text></g>`);
      }
    }
    // Travel times on the legs.
    if (t > .95) {
      for (const k in g.real) {
        const l = D.legFrom[k];
        if (!l || l.h == null || !g.transit[l.b]) continue;
        const a = g.transit[k], b = g.transit[l.b];
        const sameRow = Math.abs(a[1] - b[1]) < 1;
        const m = sameRow ? [(a[0] + b[0]) / 2, a[1] + 15] : [a[0] + 18, a[1] + 15];
        out.push(`<text class="rk-leg" x="${m[0].toFixed(1)}" y="${m[1].toFixed(1)}"><title>${esc(stop(k).name)} to ${esc(stop(l.b).name)}: typically ${esc(fmtH(l.h))} (${esc(fmtH(l.lo))}–${esc(fmtH(l.hi))}), from ${l.n} past floods, ${esc(fmtKm(l.km))} of river</title>${esc(fmtH(l.h))}</text>`);
      }
    }
    out.push(...tops);
    // The gauges.
    const w = S.wave;
    for (const k in g.real) {
      const s = stop(k);
      const p = mix(g.real[k], g.transit[k], t);
      const fc = floodClassOf(k);
      const reached = w && w.reached && w.reached[k] != null;
      const cls = ['rk-stop', S.stop === k ? 'is-on' : '', fc ? `fc${fc}` : '', reached ? 'is-wet' : ''].join(' ');
      const label = t > .5 ? `<text class="rk-sname" x="${p[0].toFixed(1)}" y="${(p[1] - 9).toFixed(1)}" opacity="${Math.min(1, (t - .5) * 2).toFixed(2)}">${esc(shortName(s.name))}</text>` : '';
      const arr = reached ? `<text class="rk-arr" x="${p[0].toFixed(1)}" y="${(p[1] + 26).toFixed(1)}">+${esc(fmtH(w.reached[k]))}</text>` : '';
      out.push(`<g class="${cls}" tabindex="0" role="button" data-k="${esc(k)}" aria-label="${esc(`${s.name}, ${riverName(s.river)}`)}"
        onclick="RiversKb.pick('${escAttr(k)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();RiversKb.pick('${escAttr(k)}')}">
        <circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${S.stop === k ? 7.5 : 5.5}"/>${label}${arr}</g>`);
    }
    // A flood wave on its way.
    if (w && w.dot) out.push(`<circle class="rk-wave" cx="${w.dot[0].toFixed(1)}" cy="${w.dot[1].toFixed(1)}" r="10"/>`);
    // A raindrop on its way.
    const d = S.drop;
    if (d && d.shown && d.shown.length > 1) {
      out.push(`<path class="rk-trail" d="${pth(d.shown)}"/>`);
      const p = d.shown[d.shown.length - 1];
      out.push(`<path class="rk-drop" d="M${p[0]},${p[1] - 11}C${p[0] + 7},${p[1] - 2} ${p[0] + 5},${p[1] + 5} ${p[0]},${p[1] + 5}C${p[0] - 5},${p[1] + 5} ${p[0] - 7},${p[1] - 2} ${p[0]},${p[1] - 11}Z"/>`);
    }
    const name = S.mode === 'real' ? 'The real map' : 'The transit map';
    const z = zoom();
    return `<svg class="rk-svg ${S.mode === 'real' ? 'is-real' : 'is-transit'}" viewBox="0 0 ${g.W} ${g.Hh}" width="${Math.round(g.W * z)}" height="${Math.round(g.Hh * z)}"
      aria-label="${esc(`${name} of the ${basin().name} basin. Each gauge on it is a button; the travel times are also in the table below.`)}"
      onclick="RiversKb.mapClick(event)">
      <defs><marker id="rk-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" class="rk-arrowhead"/></marker></defs>
      ${out.join('')}</svg>`;
  }

  // How big the drawing is drawn: S.zoom when the reader has chosen, else as
  // much of it as fits the box across, but never so small a name is unreadable.
  function zoom() {
    if (S.zoom) return S.zoom;
    const el = document.getElementById('rk-draw');
    const w = el && el.clientWidth ? el.clientWidth - 2 : 900;
    return Math.max(0.9, Math.min(1, w / geo().W));
  }
  function setZoom(how) {
    const z = zoom();
    S.zoom = how === 'fit' ? null : Math.max(0.3, Math.min(2, how === 'in' ? z * 1.25 : z / 1.25));
    paintBasin(true);
  }

  function paintBasin(home) {
    const el = document.getElementById('rk-draw');
    if (!el) return;
    el.innerHTML = basinSvg();
    if (!S.wave) { const c = document.getElementById('rk-clock'); if (c) c.textContent = ''; }
    if (home) toMouth();
  }
  // Scroll the box to the biggest river's mouth: the right-hand end, level
  // with the first river.
  function toMouth() {
    const el = document.getElementById('rk-draw');
    if (!el) return;
    const g = geo(), z = zoom();
    const e = g.L.exits[0];
    el.scrollLeft = el.scrollWidth;
    if (e) el.scrollTop = Math.max(0, g.tx([e.x, e.y])[1] * z - el.clientHeight / 2);
  }

  function morphTo(mode) {
    if (!D) return;
    S.mode = mode; savePrefs();
    S.drop = null;
    if (mode === 'real') S.wave = null;
    paintToolbar();
    const goal = mode === 'real' ? 0 : 1;
    if (still()) { S.t = goal; paintBasin(); return; }
    const from = S.t, t0 = performance.now(), dur = 1400;
    const id = ++S.anim;
    const step = now => {
      if (id !== S.anim) return;
      const u = Math.min(1, (now - t0) / dur);
      S.t = from + (goal - from) * u;
      paintBasin();
      if (u < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ── A gauge picked ────────────────────────────────────────────────────────
  function pick(k) {
    S.stop = S.stop === k ? null : k;
    paintBasin();
    paintStop();
    if (S.stop) {
      const box = document.getElementById('rk-stop');
      if (box && box.scrollIntoView && window.innerWidth < 760) box.scrollIntoView({ block: 'nearest' });
    }
  }

  function downstreamChain(k) {
    const chain = [k];
    const seen = new Set(chain);
    let cur = k;
    while (D.legFrom[cur] && !seen.has(D.legFrom[cur].b)) { cur = D.legFrom[cur].b; chain.push(cur); seen.add(cur); }
    return chain;
  }

  function stopHtml() {
    if (!D) return '';
    const k = S.stop;
    if (!k) return `<p class="muted">Pick a gauge on the drawing (or press Tab to reach them) for what is known about it: its river, how much land drains to it, its flood levels, its highest recorded flood and how long a flood takes to reach the next gauge down.</p>`;
    const s = stop(k);
    const l = D.legFrom[k];
    const up = Object.values(D.legs).filter(x => x.b === k);
    const fc = s.fc ? `<li>${term('Minor flood level', 'Minor')} ${s.fc[0] ?? '—'} m · ${term('Moderate flood level', 'moderate')} ${s.fc[1] ?? '—'} m · ${term('Major flood level', 'major')} ${s.fc[2] ?? '—'} m on the gauge</li>` : '';
    const rec = s.rec ? `<li>${term('Record peak')}: ${s.rec[1]} m on ${esc(s.rec[0])}</li>` : '';
    const leg = l ? `<li>Next gauge down: <button type="button" class="link-btn" onclick="RiversKb.pick('${escAttr(l.b)}')">${esc(stop(l.b).name)}</button>, ${esc(fmtKm(l.km))} of river; ${l.h != null
      ? `a flood typically takes <strong>${esc(fmtH(l.h))}</strong> to get there (${esc(fmtH(l.lo))}–${esc(fmtH(l.hi))} over ${l.n} past floods)`
      : 'no travel time yet — too few floods recorded at both gauges'}</li>` : '<li>No gauge further down on this drawing.</li>';
    const ups = up.length ? `<li>Gauges just upstream: ${up.map(x => `<button type="button" class="link-btn" onclick="RiversKb.pick('${escAttr(x.a)}')">${esc(stop(x.a).name)}</button>${x.h != null ? ` (${esc(fmtH(x.h))})` : ''}`).join(', ')}</li>` : '';
    const ids = s.ids.map(id => `<button type="button" onclick="RiversKb.toStation('${escAttr(id)}')">📍 Open ${esc(stationLabel(id))} on the Stations tab</button>`).join('');
    return `<h4 id="rk-stop-h" tabindex="-1">${esc(s.name)}</h4>
      <ul class="rk-facts">
        <li>On the ${esc(riverName(s.river))}, ${esc(fmtKm(s.km))} up from its ${term('Mouth', 'mouth')}</li>
        ${s.area != null ? `<li>${term('Drains')} ${esc(fmtArea(s.area))} — its ${term('Catchment', 'catchment')}</li>` : ''}
        ${fc}${rec}${leg}${ups}
      </ul>
      <div class="button-row">${ids}<button type="button" onclick="RiversKb.wave('${escAttr(k)}')">🌊 Send a flood down from here</button></div>`;
  }
  function stationLabel(id) {
    const s = typeof state !== 'undefined' && state.data && state.data.stations.find(x => x.id === id);
    return s ? s.name : id;
  }
  function paintStop() { const el = document.getElementById('rk-stop'); if (el) el.innerHTML = stopHtml(); }

  // ── A flood wave ──────────────────────────────────────────────────────────
  function wave(k) {
    if (!D) return;
    S.stop = k;
    S.drop = null;
    if (S.mode !== 'transit') { S.mode = 'transit'; S.t = 1; paintToolbar(); }
    const g = geo();
    const chain = downstreamChain(k).filter(x => g.transit[x]);
    // Speed for the legs with no travel time: the basin's own median.
    const speeds = D.legs.filter(l => l.h && l.km && g.transit[l.a]).map(l => l.km / l.h).sort((a, b) => a - b);
    const v = speeds.length ? speeds[Math.floor(speeds.length / 2)] : 3;
    const reachedAt = { [k]: 0 };
    let guessed = 0;
    for (let n = 1; n < chain.length; n++) {
      const l = D.legFrom[chain[n - 1]];
      const h = l.h != null ? l.h : (guessed++, l.km / v);
      reachedAt[chain[n]] = reachedAt[chain[n - 1]] + h;
    }
    // The route through the drawing: gauge to gauge, round each junction.
    const route = [];
    for (let n = 0; n < chain.length; n++) {
      const a = chain[n];
      route.push({ p: g.transit[a], h: reachedAt[a] });
      if (n === chain.length - 1) break;
      let ri = stop(a).river;
      const rb = stop(chain[n + 1]).river;
      const mids = [];
      while (ri !== rb && ri != null && g.L.corner[ri]) {
        const cn = g.L.corner[ri];
        mids.push(g.tx(cn.corner2), g.tx(cn.corner), g.tx(cn.join));
        ri = D.rivers[ri].parent;
      }
      // Times at the corners, by distance along the way.
      const pts = [g.transit[a], ...mids, g.transit[chain[n + 1]]];
      const segs = pts.slice(1).map((p, j) => Math.hypot(p[0] - pts[j][0], p[1] - pts[j][1]));
      const tot = segs.reduce((s, x) => s + x, 0) || 1;
      let acc = 0;
      mids.forEach((p, j) => { acc += segs[j]; route.push({ p, h: reachedAt[a] + (reachedAt[chain[n + 1]] - reachedAt[a]) * acc / tot }); });
    }
    const total = reachedAt[chain[chain.length - 1]];
    const dur = still() ? 0 : Math.max(3500, Math.min(14000, total * 220));
    S.wave = { route, total, reached: { [k]: 0 }, dot: g.transit[k], guessed, chain, reachedAt };
    const msg = chain.length < 2
      ? `${stop(k).name} has no gauge downstream of it on this drawing, so the flood has nowhere to go.`
      : `From ${stop(k).name}, a flood would take about ${fmtH(total)} to reach ${stop(chain[chain.length - 1]).name}, ${chain.length - 1} gauge${chain.length > 2 ? 's' : ''} down.${guessed ? ` ${guessed} of the legs have no travel time of their own, so they are guessed at the basin's typical speed (about ${v.toFixed(1)} km/h) — the figure is rougher for it.` : ''}`;
    setNote(msg);
    paintStop();
    const id = ++S.anim;
    if (!dur) { for (const c of chain) S.wave.reached[c] = reachedAt[c]; S.wave.dot = null; paintBasin(); return; }
    const t0 = performance.now();
    const step = now => {
      if (id !== S.anim || !S.wave) return;
      const hNow = Math.min(1, (now - t0) / dur) * total;
      for (const c of chain) if (reachedAt[c] <= hNow + 1e-9) S.wave.reached[c] = reachedAt[c];
      let j = 0;
      while (j < route.length - 1 && route[j + 1].h < hNow) j++;
      const a = route[j], b = route[Math.min(j + 1, route.length - 1)];
      const u = b.h > a.h ? (hNow - a.h) / (b.h - a.h) : 1;
      S.wave.dot = mix(a.p, b.p, Math.max(0, Math.min(1, u)));
      const clock = document.getElementById('rk-clock');
      if (clock) clock.textContent = `+${fmtH(hNow)}`;
      paintBasin();
      if (hNow < total) requestAnimationFrame(step);
      else { S.wave.dot = null; paintBasin(); }
    };
    requestAnimationFrame(step);
  }

  // ── A raindrop ────────────────────────────────────────────────────────────
  function svgPoint(ev) {
    const svg = ev.currentTarget;
    const pt = svg.createSVGPoint ? svg.createSVGPoint() : null;
    if (!pt || !svg.getScreenCTM) return null;
    pt.x = ev.clientX; pt.y = ev.clientY;
    const m = svg.getScreenCTM(); if (!m) return null;
    const q = pt.matrixTransform(m.inverse());
    return [q.x, q.y];
  }

  function mapClick(ev) {
    if (!D || S.mode !== 'real' || S.t > 0.02) return;
    if (ev.target && ev.target.closest && ev.target.closest('.rk-stop')) return;
    const p = svgPoint(ev);
    if (p) drop(p);
  }

  function nearestOn(rivers, p, skip) {
    let best = null;
    for (const x of rivers) {
      if (skip && skip(x)) continue;
      x.runs.forEach((run, j) => run.forEach((q, n) => {
        const d = Math.hypot(q.xy[0] - p[0], q.xy[1] - p[1]);
        if (!best || d < best.d) best = { d, x, j, n };
      }));
    }
    return best;
  }

  function drop(p) {
    const g = geo();
    const start = nearestOn(g.rivers, p);
    if (!start) return;
    const path = [{ xy: p, ll: null }];
    const passed = [];
    let { x, j, n } = start;
    let guard = 0;
    while (x && guard++ < 60) {
      passed.push(x.r);
      // Down this run to its start, then hop to the run it leaves from.
      for (let m = n; m >= 0; m--) path.push(x.runs[j][m]);
      if (j !== 0) {
        const here = x.runs[j][0].xy;
        const nx = nearestOn([x], here, null);
        let bestRun = null;
        x.runs.forEach((run, jj) => { if (jj === j) return; run.forEach((q, nn) => { const d = Math.hypot(q.xy[0] - here[0], q.xy[1] - here[1]); if (!bestRun || d < bestRun.d) bestRun = { d, jj, nn }; }); });
        if (bestRun && bestRun.d < 30 && bestRun.jj < j) { j = bestRun.jj; n = bestRun.nn; passed.pop(); continue; }
        void nx;
      }
      // At the river's mouth: on into the river it joins, if it is here.
      const par = x.r.parent;
      const into = par != null ? g.rivers.find(y => y.r.i === par) : null;
      if (!into) break;
      const m = x.runs[0][0].xy;
      const nb = nearestOn([into], m);
      x = into; j = nb.j; n = nb.n;
    }
    const last = passed[passed.length - 1];
    const ll = path.filter(q => q.ll).map(q => q.ll);
    let kmTot = 0;
    for (let i = 1; i < ll.length; i++) kmTot += hav(ll[i - 1], ll[i]);
    const names = [...new Set(passed.map(r => r.name))];
    const pts = path.map(q => q.xy);
    // The gauges it passes: any on these rivers close to its path.
    const found = [];
    for (const r of passed) for (const k of r.stops) {
      const s = g.real[k]; if (!s) continue;
      const at = pts.findIndex(q => Math.hypot(q[0] - s[0], q[1] - s[1]) < 4);
      if (at >= 0) found.push([at, k]);
    }
    const gauges = found.sort((a, b) => a[0] - b[0]).map(x => x[1]);
    const onward = last && last.parent != null ? ` and then leaves the basin, on into the ${D.rivers[last.parent].name}` : last && last.into ? ` and then leaves the basin, on into the ${last.into}` : ', and reaches its mouth';
    const text = `A raindrop here runs into the ${names[0]}${names.length > 1 ? `, then ${names.slice(1).join(', then ')}` : ''}, passing ${gauges.length} gauge${gauges.length === 1 ? '' : 's'}${gauges.length ? ` (${gauges.slice(0, 6).map(k => stop(k).name).join(', ')}${gauges.length > 6 ? ', …' : ''})` : ''}${onward} — about ${fmtKm(kmTot)} of river.`;
    S.drop = { pts, shown: [pts[0]] };
    setNote(text);
    const id = ++S.anim;
    if (still()) { S.drop.shown = pts; paintBasin(); return; }
    const t0 = performance.now(), dur = Math.max(2500, Math.min(7000, pts.length * 6));
    const step = now => {
      if (id !== S.anim || !S.drop) return;
      const u = Math.min(1, (now - t0) / dur);
      S.drop.shown = pts.slice(0, Math.max(2, Math.ceil(u * pts.length)));
      paintBasin();
      if (u < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function hav(a, b) {
    const R = Math.PI / 180;
    const h = Math.sin((b[0] - a[0]) * R / 2) ** 2 + Math.cos(a[0] * R) * Math.cos(b[0] * R) * Math.sin((b[1] - a[1]) * R / 2) ** 2;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function setNote(text) {
    const el = document.getElementById('rk-note');
    if (el) el.textContent = text;
  }

  // ── Panels ────────────────────────────────────────────────────────────────
  function introHtml() {
    const b = basin();
    const opts = [...D.basins].sort((x, y) => x.name.localeCompare(y.name))
      .map(x => `<option value="${esc(x.id)}" ${x.id === S.basin ? 'selected' : ''}>${esc(x.name)}${x.no ? ` (${esc(x.no)})` : ''}</option>`).join('');
    const rs = basinRivers(S.basin);
    const legs = D.legs.filter(l => stop(l.a) && D.rivers[stop(l.a).river].basin === S.basin);
    const rank = [...D.basins].filter(x => x.area).sort((x, y) => y.area - x.area).findIndex(x => x.id === S.basin) + 1;
    return `<section class="panel rk-intro" aria-labelledby="rk-h">
      <h3 id="rk-h">💧 Rivers &amp; Catchments</h3>
      <p>Where the rivers our stations stand on are, how big the land is that drains into them, which river flows into which, and how long a flood takes to get from one ${term('Gauge', 'gauge')} to the next. Pick a ${term('Basin', 'basin')}:</p>
      <div class="rk-pick">
        <label for="rk-basin">Basin</label>
        <select id="rk-basin" onchange="RiversKb.setBasin(this.value)">${opts}</select>
        <button type="button" onclick="RiversKb.toBasinStations()">📍 Show its stations on the Stations tab</button>
      </div>
      <div class="rk-locator">${locatorSvg()}
        <dl class="rk-tiles">
          <div><dt>Area</dt><dd>${esc(fmtArea(b.area))}</dd></div>
          <div><dt>Size rank</dt><dd>${rank ? `${rank} of ${D.basins.filter(x => x.area).length}` : '—'}</dd></div>
          <div><dt>Named rivers drawn</dt><dd>${rs.length}</dd></div>
          <div><dt>Stations</dt><dd>${b.n} <span class="muted">(${b.wl} river, ${b.rain} rain)</span></dd></div>
          <div><dt>${term('Travel time', 'Travel times')}</dt><dd>${legs.filter(l => l.h != null).length} of ${legs.length} legs</dd></div>
          <div><dt>Part of</dt><dd>${esc(b.division || '—')}</dd></div>
        </dl>
      </div>
    </section>`;
  }

  // Queensland's basins, the chosen one lit. A shortcut for the picker above:
  // every basin on it is in the list.
  function locatorSvg() {
    const W = 260, Hh = 270;
    const box = [137.9, -29.3, 153.6, -10.0];
    const c = Math.cos(-20 * Math.PI / 180), k = Math.min(W / ((box[2] - box[0]) * c), Hh / (box[3] - box[1]));
    const P = ([la, lo]) => [(lo - box[0]) * c * k, (box[3] - la) * k];
    const paths = D.basins.filter(b => b.rings && b.rings.length).map(b => b.rings.map(r =>
      `<path class="rk-loc${b.id === S.basin ? ' is-on' : ''}" d="${pth(dec(r).map(P))}Z" onclick="RiversKb.setBasin('${escAttr(b.id)}')"><title>${esc(b.name)}</title></path>`).join('')).join('');
    const nsw = basin().rings && basin().rings.length ? '' : `<text x="${W - 4}" y="${Hh - 4}" text-anchor="end" class="rk-loc-note">${esc(basin().name)} is in New South Wales, off this map</text>`;
    return `<svg class="rk-locsvg" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Queensland's basins, the chosen one shaded. Choose a basin from the list above; clicking one here does the same.">${paths}${nsw}</svg>`;
  }

  function toolbarHtml() {
    const real = S.mode === 'real';
    return `<button type="button" aria-pressed="${real}" onclick="RiversKb.morph('real')">🗺️ Real map</button>
      <button type="button" aria-pressed="${!real}" onclick="RiversKb.morph('transit')">🚇 ${term('Transit map')}</button>
      <span class="rk-hint muted">${real ? 'Click anywhere on the map to drop a raindrop and follow it down.' : 'Pick a gauge, then 🌊 send a flood down from it.'}</span>
      <span class="rk-zoom"><button type="button" onclick="RiversKb.zoom('out')" aria-label="Zoom out">－</button><button type="button" onclick="RiversKb.zoom('fit')">Fit</button><button type="button" onclick="RiversKb.zoom('in')" aria-label="Zoom in">＋</button></span>
      <span class="rk-clock" id="rk-clock" aria-hidden="true"></span>`;
  }
  function paintToolbar() { const el = document.getElementById('rk-tools'); if (el) el.innerHTML = toolbarHtml(); }

  function drawHtml() {
    return `<section class="panel rk-drawpanel" aria-labelledby="rk-draw-h">
      <h3 id="rk-draw-h">🗺️ The ${esc(basin().name)} basin, and the same rivers straightened out</h3>
      <p class="muted">The real map shows every named river, its width by the land that drains through it. The transit map keeps only the rivers with a gauge, keeps their order and which joins which, and straightens every bend: water always runs left to right, the number on a leg is how long a flood typically takes. Switch between them to watch one turn into the other.</p>
      <div class="rk-tools" id="rk-tools">${toolbarHtml()}</div>
      <div class="rk-drawwrap" id="rk-draw" tabindex="0" role="region" aria-label="The basin drawing; scrolls when it is bigger than the box"></div>
      <p class="rk-note" id="rk-note" role="status" aria-live="polite"></p>
      <div class="rk-stop" id="rk-stop">${stopHtml()}</div>
    </section>`;
  }

  function legsHtml() {
    const g = geo();
    const legs = D.legs.filter(l => g.transit[l.a] && g.transit[l.b]);
    const timed = legs.filter(l => l.h != null).sort((a, b) => stop(a.a).river - stop(b.a).river || stop(b.a).km - stop(a.a).km);
    if (!legs.length) return `<section class="panel" aria-labelledby="rk-legs-h"><h3 id="rk-legs-h">⏱️ ${term('Travel time', 'Travel times')}</h3><p class="muted">No two gauges in this basin are on the same river line, so there is no leg to time.</p></section>`;
    const rows = timed.map(l => {
      const a = stop(l.a), b = stop(l.b);
      return `<tr><td><button type="button" class="link-btn" onclick="RiversKb.pickAndShow('${escAttr(l.a)}')">${esc(a.name)}</button></td>
        <td>${esc(b.name)}</td><td>${esc(riverName(a.river))}${a.river !== b.river ? ` → ${esc(riverName(b.river))}` : ''}</td>
        <td class="num">${esc(fmtKm(l.km))}</td><td class="num"><strong>${esc(fmtH(l.h))}</strong></td><td class="num">${esc(fmtH(l.lo))}–${esc(fmtH(l.hi))}</td><td class="num">${l.n}</td></tr>`;
    }).join('');
    return `<section class="panel" aria-labelledby="rk-legs-h">
      <h3 id="rk-legs-h">⏱️ ${term('Travel time', 'Travel times')}, gauge to gauge</h3>
      <p class="muted">${timed.length} of the ${legs.length} legs between neighbouring gauges in this basin have a travel time. ${esc(D.meta.travel_note)} A leg without one has too few floods recorded at both ends, or floods whose timing was too scattered to trust.</p>
      ${timed.length ? `<div class="table-wrap medium" role="region" tabindex="0" aria-label="Travel times, scrollable">
      <table><caption>How long a flood takes between neighbouring gauges in the ${esc(basin().name)} basin</caption>
        <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">River</th><th scope="col">Distance</th><th scope="col">${term('Travel time', 'Typical')}</th><th scope="col">${term('Range')}</th><th scope="col">Floods</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : ''}
    </section>`;
  }

  // Every basin by area, with places people know marked for scale.
  function sizeHtml() {
    const list = [...D.basins].filter(b => b.area).sort((a, b) => b.area - a.area);
    const shown = S.allBasins ? list : list.slice(0, 18);
    if (!shown.some(b => b.id === S.basin) && basin().area) shown.push(basin());
    const max = Math.max(list[0].area, ...PLACES.map(p => p.area));
    const W = 620, rowH = 18, left = 150, Hh = shown.length * rowH + 30;
    const sx = a => left + (W - left - 70) * a / max;
    const bars = shown.map((b, n) => {
      const y = 10 + n * rowH;
      return `<g class="rk-bar${b.id === S.basin ? ' is-on' : ''}" onclick="RiversKb.setBasin('${escAttr(b.id)}')">
        <text x="${left - 6}" y="${y + 12}" text-anchor="end">${esc(shortName(b.name, 22))}</text>
        <rect x="${left}" y="${y + 2}" width="${(sx(b.area) - left).toFixed(1)}" height="${rowH - 5}" style="--rk-d:${n * 25}ms"><title>${esc(b.name)}: ${esc(fmtArea(b.area))}</title></rect>
        <text class="rk-barval" x="${(sx(b.area) + 4).toFixed(1)}" y="${y + 12}">${esc(fmtArea(b.area))}</text></g>`;
    }).join('');
    const refs = PLACES.map(p => `<g class="rk-ref"><line x1="${sx(p.area).toFixed(1)}" x2="${sx(p.area).toFixed(1)}" y1="4" y2="${Hh - 18}"/><text x="${sx(p.area).toFixed(1)}" y="${Hh - 4}" text-anchor="middle">${esc(p.name)}</text></g>`).join('');
    const b = basin();
    const near = b.area ? [...PLACES].sort((x, y) => Math.abs(Math.log(x.area / b.area)) - Math.abs(Math.log(y.area / b.area)))[0] : null;
    const ratio = near ? b.area / near.area : 0;
    const say = near ? (ratio >= 1.15 ? `about ${ratio.toFixed(ratio < 3 ? 1 : 0)} times the size of ${near.name}` : ratio <= 0.87 ? `about ${Math.round(ratio * 100)}% of the size of ${near.name}` : `about the size of ${near.name}`) : '';
    return `<section class="panel" aria-labelledby="rk-size-h">
      <h3 id="rk-size-h">📏 How big is it?</h3>
      ${say ? `<p>The ${esc(b.name)} basin covers ${esc(fmtArea(b.area))} — <strong>${esc(say)}</strong>.</p>` : `<p class="muted">The ${esc(b.name)} basin has no outline in Flood-Net's files, so its size here is the land draining through its biggest river's mouth.</p>`}
      <div class="rk-chartwrap"><svg class="rk-bars" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Basins by area, largest first, with Greater Sydney, Tasmania, England and Victoria marked for scale. The list of basins is in the picker at the top.">${refs}${bars}</svg></div>
      <button type="button" onclick="RiversKb.toggleAll()">${S.allBasins ? 'Show the biggest 18' : `Show all ${list.length} basins`}</button>
      ${shapeHtml()}
    </section>`;
  }

  // Two basins' outlines at one scale, side by side.
  function shapeHtml() {
    const withShape = D.basins.filter(b => b.rings && b.rings.length);
    if (!basin().rings || !basin().rings.length) return '';
    if (!S.cmp || S.cmp === S.basin || !D.basinById[S.cmp]) {
      // Default: the basin nearest in size, for a fair look.
      const b = basin();
      S.cmp = withShape.filter(x => x.id !== b.id).sort((x, y) => Math.abs(Math.log(x.area / b.area)) - Math.abs(Math.log(y.area / b.area)))[0].id;
    }
    const pair = [basin(), D.basinById[S.cmp]];
    const deg = pair.map(b => { const c = Math.cos((b.box[1] + b.box[3]) / 2 * Math.PI / 180); return [(b.box[2] - b.box[0]) * c, b.box[3] - b.box[1]]; });
    const W = 300, Hh = 260;
    const k = Math.min(...deg.map(([w, h]) => Math.min((W - 20) / w, (Hh - 30) / h)));
    const kmPer100 = 100 / k * 111.2;
    const svgs = pair.map((b, n) => {
      const c = Math.cos((b.box[1] + b.box[3]) / 2 * Math.PI / 180);
      const [w, h] = deg[n];
      const ox = (W - w * k) / 2, oy = (Hh - 20 - h * k) / 2;
      const P = ([la, lo]) => [ox + (lo - b.box[0]) * c * k, oy + (b.box[3] - la) * k];
      return `<figure class="rk-shape"><svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="${esc(`${b.name}, ${fmtArea(b.area)}, drawn at the same scale as the other`)}">
        ${b.rings.map(r => `<path class="rk-shape-${n ? 'b' : 'a'}" d="${pth(dec(r).map(P))}Z"/>`).join('')}
        <g class="rk-scale"><line x1="10" x2="110" y1="${Hh - 8}" y2="${Hh - 8}"/><text x="114" y="${Hh - 4}">${Math.round(kmPer100)} km</text></g></svg>
        <figcaption>${esc(b.name)} · ${esc(fmtArea(b.area))}</figcaption></figure>`;
    }).join('');
    const opts = withShape.filter(b => b.id !== S.basin).sort((a, b) => a.name.localeCompare(b.name))
      .map(b => `<option value="${esc(b.id)}" ${b.id === S.cmp ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
    return `<h4>Side by side, at one scale</h4>
      <div class="rk-pick"><label for="rk-cmp">Compare with</label><select id="rk-cmp" onchange="RiversKb.setCmp(this.value)">${opts}</select></div>
      <div class="rk-shapes">${svgs}</div>`;
  }

  // Every river in the network: how long against how much land drains into it.
  function scatterHtml() {
    const W = 640, Hh = 380, L = 54, B = 40;
    const rs = D.rivers.filter(r => r.main > 1 && r.area > 1);
    const lx = v => L + (W - L - 12) * (Math.log10(v) - 0) / (Math.log10(3000) - 0);
    const ly = v => Hh - B - (Hh - B - 12) * (Math.log10(v) - 1) / (Math.log10(400000) - 1);
    const dots = rs.map(r => {
      const on = r.basin === S.basin;
      return `<circle class="rk-dot${on ? ' is-on' : ''}" cx="${lx(r.main).toFixed(1)}" cy="${ly(r.area).toFixed(1)}" r="${on ? 4.2 : 2.6}" onclick="RiversKb.setBasin('${escAttr(r.basin || '')}')"><title>${esc(r.name)} (${esc(D.basinById[r.basin] ? D.basinById[r.basin].name : 'outside these basins')}): ${esc(fmtKm(r.main))} long, drains ${esc(fmtArea(r.area))}</title></circle>`;
    });
    // The chosen basin's on top.
    dots.sort((a, b) => (a.includes('is-on') ? 1 : 0) - (b.includes('is-on') ? 1 : 0));
    const xt = [1, 10, 100, 1000].map(v => `<g class="rk-tick"><line x1="${lx(v)}" x2="${lx(v)}" y1="12" y2="${Hh - B}"/><text x="${lx(v)}" y="${Hh - B + 16}" text-anchor="middle">${v.toLocaleString()} km</text></g>`).join('');
    const yt = [10, 100, 1000, 10000, 100000].map(v => `<g class="rk-tick"><line x1="${L}" x2="${W - 12}" y1="${ly(v)}" y2="${ly(v)}"/><text x="${L - 6}" y="${ly(v) + 4}" text-anchor="end">${v >= 1000 ? `${v / 1000}k` : v}</text></g>`).join('');
    const mine = basinRivers(S.basin).sort((a, b) => b.area - a.area).slice(0, 3);
    return `<section class="panel" aria-labelledby="rk-sc-h">
      <h3 id="rk-sc-h">📈 Every river: how long, and how much land ${term('Drains', 'drains')} into it</h3>
      <p class="muted">Each dot is a named river in Flood-Net's patch of the country (${rs.length} of them), the ${esc(basin().name)} basin's in colour. Both scales go up ten times a step. A river high and to the left drains a lot of land for its length (a fan of tributaries); low and to the right is long and narrow. Click a dot to switch to its basin.</p>
      <div class="rk-chartwrap"><svg class="rk-scatter" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="${esc(`Rivers by length and area. The ${basin().name} basin's biggest: ${mine.map(r => `${r.name}, ${fmtKm(r.main)}, ${fmtArea(r.area)}`).join('; ')}.`)}">
        ${xt}${yt}<text class="rk-axis" x="${(L + W) / 2}" y="${Hh - 6}" text-anchor="middle">Length of its main line, up from its mouth</text>
        <text class="rk-axis" transform="translate(12 ${(Hh - B) / 2}) rotate(-90)" text-anchor="middle">Land draining to its mouth, km²</text>
        ${dots.join('')}</svg></div>
    </section>`;
  }

  // The country's biggest rivers, for scale.
  function nationalHtml() {
    const n = D.national.slice(0, 14);
    const max = n[0].area;
    const mine = basinRivers(S.basin).sort((a, b) => b.area - a.area)[0];
    const rows = [...n];
    if (mine && !n.some(x => x.name === mine.name)) rows.push({ name: mine.name, area: mine.area, len: mine.len, mine: true });
    const W = 620, rowH = 20, left = 170, Hh = rows.length * rowH + 14;
    const bars = rows.map((r, i) => {
      const y = 6 + i * rowH;
      const w = (W - left - 90) * r.area / max;
      return `<g class="rk-bar${r.mine || (mine && r.name === mine.name) ? ' is-on' : ''}"><text x="${left - 6}" y="${y + 13}" text-anchor="end">${esc(r.name)}</text>
        <rect x="${left}" y="${y + 3}" width="${Math.max(1, w).toFixed(1)}" height="${rowH - 6}" style="--rk-d:${i * 30}ms"><title>${esc(r.name)}: drains ${esc(fmtArea(r.area))}; its reaches total ${esc(fmtKm(r.len))}</title></rect>
        <text class="rk-barval" x="${(left + w + 4).toFixed(1)}" y="${y + 13}">${esc(fmtArea(r.area))}</text></g>`;
    }).join('');
    return `<section class="panel" aria-labelledby="rk-nat-h">
      <h3 id="rk-nat-h">🇦🇺 Against the country's biggest rivers</h3>
      <p class="muted">The rivers in eastern Australia that the most land drains into${mine ? `, with the ${esc(basin().name)} basin's biggest, the ${esc(mine.name)}, lit` : ''}. The Murray–Darling's rivers lead because rain from four states ends up in them; most of Queensland's west drains inland to Lake Eyre instead.</p>
      <div class="rk-chartwrap"><svg class="rk-bars" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="${esc(`The biggest rivers by area drained: ${n.slice(0, 5).map(r => `${r.name} ${fmtArea(r.area)}`).join(', ')}, and more.`)}">${bars}</svg></div>
    </section>`;
  }

  function historyHtml() {
    const h = D.history[S.basin];
    if (!h) return `<section class="panel" aria-labelledby="rk-fl-h"><h3 id="rk-fl-h">🌊 Floods on record</h3><p class="muted">Flood-Net holds no flood peaks above a flood level for this basin's gauges.</p></section>`;
    const ys = Object.keys(h.years).map(Number);
    const y0 = Math.min(...ys), y1 = Math.max(...ys);
    const max = Math.max(...Object.values(h.years));
    const W = 640, Hh = 160, L = 30, B = 22;
    const bw = (W - L - 6) / (y1 - y0 + 1);
    const bars = ys.map(y => {
      const v = h.years[y];
      const bh = (Hh - B - 8) * v / max;
      return `<rect x="${(L + (y - y0) * bw).toFixed(1)}" y="${(Hh - B - bh).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" height="${bh.toFixed(1)}"><title>${y}: ${v} gauge peak${v === 1 ? '' : 's'} above minor</title></rect>`;
    }).join('');
    const step = (y1 - y0) > 60 ? 20 : (y1 - y0) > 25 ? 10 : 5;
    const ticks = [];
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) ticks.push(`<text x="${(L + (y - y0 + .5) * bw).toFixed(1)}" y="${Hh - 6}" text-anchor="middle">${y}</text>`);
    const floods = h.floods.map((f, i) => `<li><button type="button" aria-pressed="${S.flood === i}" onclick="RiversKb.showFlood(${i})">
        ${esc(fmtDates(f.start, f.end))}</button> — ${f.gauges} gauges above minor, ${f.major} of them above major${f.moderate ? `, ${f.moderate} above moderate` : ''}</li>`).join('');
    return `<section class="panel" aria-labelledby="rk-fl-h">
      <h3 id="rk-fl-h">🌊 Floods on record</h3>
      <p class="muted">${term('Floods above minor')} at the basin's gauges each year, from the Bureau's peak listings Flood-Net holds (${y0}–${y1}; older years have fewer gauges, so fewer floods are counted).</p>
      <div class="rk-chartwrap"><svg class="rk-years" viewBox="0 0 ${W} ${Hh}" role="img" aria-label="${esc(`Floods above minor by year, ${y0} to ${y1}; the busiest year had ${max}.`)}">${bars}${ticks.join('')}</svg></div>
      <h4>The floods that reached the most gauges</h4>
      <p class="muted">Pick one to light its gauges on the transit map, by the worst flood level each reached.</p>
      <ul class="rk-floods">${floods}</ul>
      <p class="rk-key"><span class="rk-sw fc1"></span> above minor <span class="rk-sw fc2"></span> above moderate <span class="rk-sw fc3"></span> above major</p>
    </section>`;
  }
  function fmtDates(a, b) {
    const f = s => new Date(s + 'T00:00:00Z').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return a === b ? f(a) : `${f(a)} – ${f(b)}`;
  }

  // ── A short quiz ──────────────────────────────────────────────────────────
  function newQuestion() {
    const big = D.basins.filter(b => b.area);
    const pickOne = a => a[Math.floor(Math.random() * a.length)];
    if (Math.random() < 0.5) {
      let a = pickOne(big), b = pickOne(big);
      while (b.id === a.id) b = pickOne(big);
      return { q: `Which basin is bigger: ${a.name} or ${b.name}?`, opts: [a.name, b.name], ans: a.area > b.area ? 0 : 1,
        why: `${a.name} is ${fmtArea(a.area)}, ${b.name} ${fmtArea(b.area)}.` };
    }
    const kids = D.rivers.filter(r => r.parent != null && r.stops.length);
    const r = pickOne(kids);
    const right = D.rivers[r.parent];
    const others = [...new Set(D.rivers.filter(x => x.basin === r.basin && x.i !== right.i && x.i !== r.i).map(x => x.name))];
    const wrong = [];
    while (wrong.length < 2 && others.length) wrong.push(others.splice(Math.floor(Math.random() * others.length), 1)[0]);
    while (wrong.length < 2) { const x = pickOne(D.rivers); if (x.name !== right.name && x.name !== r.name && !wrong.includes(x.name)) wrong.push(x.name); }
    const opts = [right.name, ...wrong].sort(() => Math.random() - 0.5);
    return { q: `The ${r.name} flows into which river?`, opts, ans: opts.indexOf(right.name),
      why: `It joins the ${right.name} ${fmtKm(r.at || 0)} up from that river's mouth.` };
  }
  function quizHtml() {
    if (!S.quiz) S.quiz = { n: 0, right: 0, cur: newQuestion(), said: null };
    const z = S.quiz, c = z.cur;
    const opts = c.opts.map((o, i) => {
      const st = z.said == null ? '' : i === c.ans ? ' is-right' : i === z.said ? ' is-wrong' : '';
      return `<button type="button" class="rk-opt${st}" ${z.said != null ? 'disabled' : ''} onclick="RiversKb.answer(${i})">${esc(o)}</button>`;
    }).join('');
    const fb = z.said == null ? '' : `${z.said === c.ans ? '✅ Right.' : '❌ Not quite.'} ${esc(c.why)}`;
    return `<section class="panel" aria-labelledby="rk-qz-h">
      <h3 id="rk-qz-h">🧠 Test yourself</h3>
      <p class="rk-q">${esc(c.q)}</p>
      <div class="button-row rk-opts">${opts}</div>
      <p class="rk-fb" role="status" aria-live="polite">${fb}</p>
      <div class="button-row"><button type="button" onclick="RiversKb.nextQ()">Next question</button><span class="muted">${z.right} right out of ${z.n}</span></div>
    </section>`;
  }
  function answer(i) {
    const z = S.quiz; if (!z || z.said != null) return;
    z.said = i; z.n++; if (i === z.cur.ans) z.right++;
    repaint('rk-quiz', quizHtml);
  }
  function nextQ() { const z = S.quiz; z.cur = newQuestion(); z.said = null; repaint('rk-quiz', quizHtml); }

  function wordsHtml() {
    const rows = Object.entries(WORDS).map(([w, m]) => `<dt>${esc(w)}</dt><dd>${esc(m)}</dd>`).join('');
    const src = D.meta.sources.map(s => `<li>${esc(s)}</li>`).join('');
    return `<details class="panel rk-words"><summary><h3 class="rk-inline-h">What the words on this page mean</h3></summary><dl>${rows}</dl></details>
      <section class="panel rk-src" aria-labelledby="rk-src-h"><h3 id="rk-src-h">Where this comes from</h3><ul>${src}</ul>
        <p class="small muted">Worked out by <code>tools/build_rivers_kb.py</code> on ${esc(D.meta.built)}: ${D.meta.counts.rivers} rivers, ${D.meta.counts.stops} gauges placed on them, ${D.meta.counts.timed} of ${D.meta.counts.legs} legs timed. Small creeks the national river layer leaves out (Oxley Creek, the Mooloolah) and gauges on them are not drawn. Flow (how much water, in cubic metres a second) is not on this page: Flood-Net holds no flow records yet.</p></section>`;
  }

  // ── Render ────────────────────────────────────────────────────────────────
  function bodyHtml() {
    if (failed) return `<section class="panel"><h3>💧 Rivers &amp; Catchments</h3><p>Could not read the river data (${esc(failed)}). It is a file this site serves, so check the connection and open the tab again.</p></section>`;
    if (!D) return `<section class="panel"><h3>💧 Rivers &amp; Catchments</h3><p class="muted">Reading the rivers…</p></section>`;
    return `${introHtml()}${drawHtml()}${legsHtml()}<div id="rk-hist">${historyHtml()}</div>${sizeHtml()}${scatterHtml()}${nationalHtml()}<div id="rk-quiz">${quizHtml()}</div>${wordsHtml()}`;
  }
  function render() {
    loadPrefs();
    return `<div class="page rk-page" style="--page-max:1100px"><h2 class="sr-only">Rivers &amp; Catchments</h2><div class="stack" id="rk-body">${bodyHtml()}</div></div>`;
  }
  function init() { return load(); }
  function paintAll() {
    cache = cache && cache.bid === S.basin ? cache : null;
    const el = document.getElementById('rk-body');
    if (!el) return;
    el.innerHTML = bodyHtml();
    // The drawing's size depends on the box it is in, known only now.
    if (D) paintBasin(true);
  }
  function repaint(id, fn) { const el = document.getElementById(id); if (el) el.innerHTML = fn(); }

  // ── Actions ───────────────────────────────────────────────────────────────
  function setBasin(id) {
    if (!D || !D.basinById[id] || id === S.basin) return;
    S.basin = id; S.stop = null; S.flood = null; S.wave = null; S.drop = null; S.anim++;
    cache = null; savePrefs();
    paintAll();
    const sel = document.getElementById('rk-basin'); if (sel) sel.focus({ preventScroll: true });
  }
  function setCmp(id) { S.cmp = id; const el = document.querySelector('.rk-shapes'); if (el) paintAll(); }
  function toggleAll() { S.allBasins = !S.allBasins; paintAll(); }
  function showFlood(i) {
    S.flood = S.flood === i ? null : i;
    S.wave = null;
    repaint('rk-hist', historyHtml);
    if (S.mode !== 'transit') morphTo('transit'); else paintBasin();
    const h = document.getElementById('rk-draw-h'); if (h && h.scrollIntoView && S.flood != null) h.scrollIntoView({ block: 'start', behavior: still() ? 'auto' : 'smooth' });
  }
  function pickAndShow(k) {
    S.stop = k;
    paintBasin(); paintStop();
    const h = document.getElementById('rk-stop-h'); if (h) { h.focus({ preventScroll: true }); if (h.scrollIntoView) h.scrollIntoView({ block: 'center' }); }
  }
  function toStation(id) { if (typeof goToStation === 'function') goToStation(id); }
  // The Stations tab, filtered to the basin's name: the basins layer lights it
  // and the list holds its stations.
  function toBasinStations() {
    const b = basin(); if (!b) return;
    if (typeof resetStationFilters === 'function') resetStationFilters();
    if (typeof state !== 'undefined' && typeof newSearchRow === 'function') state.filters.searches = [newSearchRow(b.name.replace(/ River.*$/, '').replace(/ \(Qld\)$/, ''))];
    if (typeof switchTab === 'function') switchTab('stations');
  }

  return {
    render, init, setBasin, zoom: setZoom, setCmp, toggleAll, morph: morphTo, pick, pickAndShow, wave, mapClick,
    showFlood, answer, nextQ, toStation, toBasinStations,
    // For the tests.
    _data: () => D, _layout: bid => D && layout(bid), WORDS,
  };
})();
