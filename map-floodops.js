// Flood-Net — map-floodops.js
//
//   MapFloodOps   FloodOps on the Stations map: which river gauges are rising
//                 and how fast, the rise drawn as a pulse that runs down the
//                 river from each one, where a rise or a peak could reach the
//                 gauges below it, the gauges past their peak, how full each
//                 gauge is toward its flood levels, the rain that fell on the
//                 basins of the rising rivers, and the stations that went
//                 quiet or sent broken readings while it happened.
//
// Every figure here is MODELLED from recent readings and from how past floods
// moved between gauges. None of it is a forecast, a prediction or a flood
// warning, and the legend and every popup say so.
//
// After core.js, before init.js — index.html holds the order. Reaches back to
// core.js for `state`, esc, escAttr and termHtml, to datastore.js for
// dbSelect, to group-plots.js for gaugesOf, to map-rain.js for the rain each
// gauge counted and its time-lapse, to app.js for rerenderMapLegend,
// refreshMapLayers, and showStationCard, isPhoneNav and stnCardFromPopup (a
// mark opens its station's card), and to map-leader.js for reveal. All from inside its own functions, behind typeof, so its
// place among the modules is free. map-views.js turns it on (its `floodOps`
// knob) for the FloodOps views; app.js attaches it, lists its controls and its
// legend.
//
// ── What it reads ───────────────────────────────────────────────────────────
// data/rivers-kb.json: each river drawn mouth-first (so which way it flows is
// known), the gauges on it and the river it flows into, and the hours a past
// flood took from one gauge to the next. A leg with no hours of its own moves
// at its basin's typical speed, and says that it is rougher. The readings are
// meganet.reading_hourly — the hourly rollup, cheap on the database — for the
// last two days, and the raw readings for the last hour or two, which the
// rollup has not reached yet.
//
// ── What a level reading is ─────────────────────────────────────────────────
// A water level arrives as a raw count. River gauges on ALERT send it in
// 50 mm steps (the ERT-A2 set-up guide's step, kb-a2-config.js), so that is
// the starting scale; the person can change it, remembered on this device and
// shown on every figure that leans on it. Rising and falling, and when a gauge
// peaked, come from the counts alone. A gauge whose readings do not fit the
// scale (a tide gauge in millimetres, a count wrapped past 2047, a height far
// past its record) is left out of the rings rather than drawn.

const MapFloodOps = (function () {
  const SRC = 'data/rivers-kb.json';
  const HOUR = 3600e3;
  const TZ = 'Australia/Brisbane';
  const FRAMES = 24;            // the time slider: the last 24 hours, an hour a frame, as the rain's time-lapse
  const BACK_H = 30;            // hours read before the first frame, to see a rise begin or a peak pass
  const TAIL_H = 2;             // the last hours read raw, ahead of the hourly rollup
  const CHUNK = 60, AT_ONCE = 4, PAGE = 1000, ROW_CAP = 120000;
  const TTL = 5 * 60e3;         // read again this often while on
  const PLAY_MS = 900;
  const UP_KM = 3;              // the pulse starts this far above a rising gauge
  const MAX_TRAVEL_H = 72;      // a rise is walked down the river this far at most
  const SNAP_KM = 4;            // a gauge further than this from its river's line is not placed on it
  const PANE = 'mnFloodOps', PANE_Z = 346;
  const MARK_PANE = 'mnFloodOpsMarks', MARK_PANE_Z = 612;

  const MODES = {
    off:       { label: 'Off' },
    rising:    { label: 'Rising rivers', pulse: true, arrows: true, peaks: true, rise: true },
    levels:    { label: 'Flood levels', pulse: true, arrows: true, rings: true, peaks: true },
    rainriver: { label: 'Rain to river', pulse: true, arrows: true, rain: true },
    network:   { label: 'Network in flood', pulse: true, network: true },
  };
  const SCALES = {
    unknown: { label: 'Not known', m: null },
    step50: { label: 'A 50 mm step', m: 0.05 },
    mm: { label: 'Millimetres', m: 0.001 },
    cm: { label: 'Centimetres', m: 0.01 },
  };
  // Colours: literal hexes, because they go into SVG attributes and divIcon
  // styles that do not read the page's custom properties.
  // The three rates step from light to dark as well as from yellow through
  // red to plum, so they stay apart for a person who sees colour differently
  // and on a washed-out screen: yellow beside orange was too close to tell
  // (Dec 2026). Falling and peak passed are cool colours, away from them all.
  const RATE = [
    { k: 'slow', label: 'Rising slowly', c: '#f2b705' },
    { k: 'fast', label: 'Rising fast', c: '#e4572e' },
    { k: 'vfast', label: 'Rising very fast', c: '#7b1e7a' },
  ];
  const FALL_C = '#1971c2', PEAK_C = '#0ca678', STEADY_C = '#868e96', QUIET_C = '#495057', BROKEN_C = '#e8590c';
  const CLASS_C = ['#fab005', '#f76707', '#e03131'];    // minor, moderate, major

  // The words on screen that mean something particular here: the legend's
  // hover titles and its "What the words mean" fold are built from this list.
  const WORDS = [
    ['Modelled', 'Worked out by this map from the gauges\' recent readings and from how past floods moved between gauges. Not a forecast, not a prediction and not a flood warning: the river can do something else entirely.'],
    ['Rising', 'The gauge reads higher than it did three hours earlier, by more than its readings wander on their own, and it was not falling in the last hour.'],
    ['Rate of rise', 'How fast the level is climbing over the last three hours. Without a gauge scale it is counted in raw readings an hour (slow under 10, very fast from 50); with one, in metres an hour (slow under 0.05, very fast from 0.2).'],
    ['Pulse', 'The river drawn thick from just above each rising gauge down to where the rise could have got to by now, moving at the speed past floods took between the gauges. Modelled, not seen.'],
    ['Yet to rise', 'A gauge below a rising one that has not risen itself. The time beside it is when the rise could reach it, going by past floods — not a forecast.'],
    ['Peak passed', 'The gauge rose, reached its highest at the time shown and has fallen since, by more than its readings wander on their own.'],
    ['Peak could reach', 'When the peak that passed a gauge upstream could reach this one, adding the hours past floods took on each leg. Not a forecast.'],
    ['Rougher', 'No past flood timed this leg, so the time uses the typical speed of floods in the same basin instead.'],
    ['Flood levels', 'The minor, moderate and major flood levels on record for the gauge. The ring fills toward the next one; its colour is the last one reached.'],
    ['Time to level', 'How long the gauge would take to reach its next flood level if it kept rising at its rate over the last three hours. Rivers rarely do: modelled, not a forecast.'],
    ['Gauge scale', 'What one raw level reading is worth. River gauges on ALERT send their level in 50 mm steps, so that is the starting choice; a gauge whose readings do not fit it (a tide gauge sent in millimetres, a reading that has wrapped past 2047) is left out rather than drawn.'],
    ['Rain on the basin', 'The rain the network\'s own gauges counted inside the river basin in the last 1, 3 and 24 hours: the average of those gauges, and the most any one of them counted.'],
    ['Gone quiet', 'A station that was reporting most hours before and has sent nothing in the last two hours.'],
    ['Broken readings', 'Readings dropped as corrupt in the last six hours: a lone jump far from the readings either side of it, the kind a damaged radio message makes.'],
  ];
  const MEANING = Object.fromEntries(WORDS);
  const term = (t, key) => (typeof termHtml === 'function' ? termHtml(t, MEANING[key || t]) : esc(t));
  const NOT_FORECAST = 'Modelled from recent readings and past floods. Not a forecast, a prediction or a flood warning: follow the official flood warnings.';

  // ── Settings, remembered on this device ───────────────────────────────────

  function readPref(key, ok, def) {
    let v = null;
    try { v = localStorage.getItem(key); } catch (_) { /* private window */ }
    return v != null && ok(v) ? v : def;
  }
  function writePref(key, v) {
    try { localStorage.setItem(key, String(v)); } catch (_) { /* this session only */ }
  }
  const prefs = {
    scale: () => readPref('mn-floodops-scale', v => !!SCALES[v], 'step50'),
  };
  const mode = () => (typeof state !== 'undefined' && MODES[state.mapFloodOps] ? state.mapFloodOps : 'off');
  const on = () => mode() !== 'off';
  const M = () => MODES[mode()];

  // ── Time ──────────────────────────────────────────────────────────────────

  const top = now => Math.floor(now / HOUR) * HOUR;
  // The frames: the same hours as the rain's time-lapse, the last one the hour
  // so far. A frame is shown as it stood at its end.
  function frameEnd(i, now) {
    const t0 = top(now) - (FRAMES - 1 - i) * HOUR;
    return Math.min(t0 + HOUR, now);
  }
  function clock(ms) {
    return new Date(ms).toLocaleTimeString('en-AU', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
      .replace(/\s+/g, ' ');
  }
  const dayKey = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });
  function when(ms, now) {
    const k = dayKey(ms);
    const d = k === dayKey(now) ? 'today' : k === dayKey(now - 86400e3) ? 'yesterday'
      : k === dayKey(now + 86400e3) ? 'tomorrow'
        : new Date(ms).toLocaleDateString('en-AU', { timeZone: TZ, weekday: 'long' });
    return `${clock(ms)} ${d}`;
  }
  const hoursWords = h => (h < 1 ? 'under an hour' : h < 1.5 ? 'about an hour' : `about ${Math.round(h)} hours`);

  let frame = FRAMES - 1;      // the frame on show; the last is now, kept live
  let playing = null;          // our own playback timer when the rain is not on
  let following = false;       // set while a frame comes from the rain's time-lapse

  // ── The rivers ────────────────────────────────────────────────────────────

  let KB = null, kbP = null, kbFail = null;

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
  function km(a, b) {
    const la = (a[0] + b[0]) / 2 * Math.PI / 180;
    const dy = (b[0] - a[0]) * 110.574, dx = (b[1] - a[1]) * 111.320 * Math.cos(la);
    return Math.hypot(dx, dy);
  }
  const median = arr => {
    const a = arr.filter(Number.isFinite).sort((x, y) => x - y);
    if (!a.length) return NaN;
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };

  // A river's main channel, mouth first: its reaches chained end to start,
  // with the distance from the mouth at every point. Built when first asked.
  function pathOf(ri) {
    const r = KB.rivers[ri];
    if (!r) return null;
    if (r.path) return r.path;
    const lines = (r.lines || []).map(s => dec(s)).filter(l => l.length > 1);
    const pts = [];
    if (lines.length) {
      pts.push(...lines[0]);
      const used = new Set([0]);
      for (;;) {
        const end = pts[pts.length - 1];
        let best = -1, bd = 0.6;
        lines.forEach((l, j) => {
          if (used.has(j)) return;
          const d = km(end, l[0]);
          if (d < bd) { bd = d; best = j; }
        });
        if (best < 0) break;
        used.add(best);
        pts.push(...lines[best].slice(1));
      }
    }
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + km(pts[i - 1], pts[i]));
    r.path = { pts, cum, len: cum[cum.length - 1] || 0 };
    return r.path;
  }
  // Where a point falls along a river: km from the mouth, and how far off.
  function project(ri, p) {
    const P = pathOf(ri);
    if (!P || P.pts.length < 2) return null;
    let best = { d: Infinity, k: 0 };
    const cos = Math.cos(p[0] * Math.PI / 180);
    for (let i = 1; i < P.pts.length; i++) {
      const a = P.pts[i - 1], b = P.pts[i];
      const ax = a[1] * cos, ay = a[0], bx = b[1] * cos, by = b[0], px = p[1] * cos, py = p[0];
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
      const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const d = km(p, q);
      if (d < best.d) best = { d, k: P.cum[i - 1] + (P.cum[i] - P.cum[i - 1]) * t };
    }
    return best;
  }
  // The point km k from the mouth, and the run of points between two kms
  // (drawn from hi to lo — downstream — so a dash runs with the water).
  function pointAt(P, k) {
    k = Math.max(0, Math.min(P.len, k));
    let i = 1;
    while (i < P.cum.length - 1 && P.cum[i] < k) i++;
    const span = P.cum[i] - P.cum[i - 1];
    const t = span ? (k - P.cum[i - 1]) / span : 0;
    const a = P.pts[i - 1], b = P.pts[i];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  function runDown(ri, hi, lo) {
    const P = pathOf(ri);
    if (!P || P.pts.length < 2 || hi <= lo) return [];
    hi = Math.min(P.len, hi); lo = Math.max(0, lo);
    const out = [pointAt(P, hi)];
    for (let i = P.cum.length - 1; i >= 0; i--) if (P.cum[i] < hi && P.cum[i] > lo) out.push(P.pts[i]);
    out.push(pointAt(P, lo));
    return out;
  }
  // Where a river meets the one it flows into, km up that one.
  function joinKm(ri) {
    const r = KB.rivers[ri];
    if (r.joinK !== undefined) return r.joinK;
    const P = pathOf(ri);
    let k = null;
    if (r.parent != null && P && P.pts.length) {
      const pr = project(r.parent, P.pts[0]);
      if (pr && pr.d < SNAP_KM * 2) k = pr.k;
      else if (r.at != null) k = r.at;
    }
    r.joinK = k;
    return k;
  }
  // The water's way from (ri, k) down to (rb, kb): pieces { ri, hi, lo } and
  // their length, or null when the one does not drain to the other.
  function chain(ri, k, rb, kb) {
    const pieces = [];
    let guard = 0;
    while (ri !== rb && guard++ < 40) {
      if (ri == null) return null;
      pieces.push({ ri, hi: k, lo: 0 });
      const jk = joinKm(ri);
      if (jk == null) return null;
      k = jk; ri = KB.rivers[ri].parent;
    }
    if (ri !== rb || kb > k + 0.5) return null;
    pieces.push({ ri, hi: k, lo: kb });
    return { pieces, km: pieces.reduce((s, p) => s + Math.max(0, p.hi - p.lo), 0) };
  }
  // Walk d km down from (ri, k): pieces, and where it stopped.
  function walk(ri, k, d) {
    const pieces = [];
    let guard = 0;
    while (d > 0 && ri != null && guard++ < 40) {
      if (k >= d) { pieces.push({ ri, hi: k, lo: k - d }); return { pieces, ri, k: k - d }; }
      pieces.push({ ri, hi: k, lo: 0 });
      d -= k;
      const jk = joinKm(ri);
      if (jk == null) return { pieces, ri, k: 0 };
      k = jk; ri = KB.rivers[ri].parent;
    }
    return { pieces, ri, k };
  }
  const piecesLatLngs = pieces => {
    const out = [];
    for (const p of pieces) {
      const run = runDown(p.ri, p.hi, p.lo);
      if (out.length && run.length) run.shift();
      out.push(...run);
    }
    return out;
  };

  function loadKb() {
    if (KB || kbP) return kbP || Promise.resolve(KB);
    kbP = fetch(SRC).then(r => { if (!r.ok) throw new Error(`rivers ${r.status}`); return r.json(); }).then(doc => {
      const legFrom = {};
      for (const l of doc.legs || []) legFrom[l.a] = l;
      // A basin's typical speed, km an hour, from its timed legs; the
      // network's for a basin with none.
      const speeds = {}, all = [];
      for (const l of doc.legs || []) {
        if (!(l.h > 0.5) || !(l.km > 0)) continue;
        const s = doc.stops[l.a];
        const b = s && doc.rivers[s.river] && doc.rivers[s.river].basin;
        (speeds[b] = speeds[b] || []).push(l.km / l.h);
        all.push(l.km / l.h);
      }
      const speed = {};
      for (const b of Object.keys(speeds)) speed[b] = median(speeds[b]);
      const basins = (doc.basins || []).map(b => ({
        id: b.id, name: b.name, box: b.box,
        rings: (Array.isArray(b.rings) ? b.rings : []).map(s => dec(s)),
      }));
      KB = { rivers: doc.rivers, stops: doc.stops, legFrom, speed, speedAll: median(all) || 3, basins };
      // Each gauge on its river's line, km from the mouth.
      for (const [key, s] of Object.entries(KB.stops)) {
        s.key = key;
        const pr = s.river != null ? project(s.river, [s.lat, s.lon]) : null;
        s.pk = pr && pr.d <= SNAP_KM ? pr.k : null;
      }
      kbP = null;
      return KB;
    }).catch(e => { kbFail = String((e && e.message) || e); kbP = null; throw e; });
    return kbP;
  }
  // The hours a leg takes, and whether that is the basin's rougher speed.
  function legHours(l) {
    if (l.h > 0) return { h: l.h, rough: false };
    if (l.h != null && l.n) return { h: 0.25, rough: false };   // past floods crested at both nearly together
    const s = KB.stops[l.a];
    const b = s && KB.rivers[s.river] && KB.rivers[s.river].basin;
    const v = KB.speed[b] || KB.speedAll;
    return { h: Math.max(0.25, (l.km || 0) / v), rough: true };
  }

  // ── The gauges and their readings ─────────────────────────────────────────

  let gaugeMemo = { data: undefined };
  function gauges() {
    const data = typeof state !== 'undefined' ? state.data : null;
    if (gaugeMemo.data === data && gaugeMemo.kb === KB) return gaugeMemo;
    const byId = new Map();
    for (const st of (data && data.stations) || []) byId.set(String(st.id), st);
    const of = typeof GroupPlots !== 'undefined' && GroupPlots.gaugesOf ? GroupPlots.gaugesOf : () => [];
    const level = [];          // { stop, st, addr }
    const seen = new Set();
    if (KB) {
      for (const s of Object.values(KB.stops)) {
        for (const id of s.ids || []) {
          const st = byId.get(String(id));
          if (!st) continue;
          const ga = of(st, 'level').find(g => g.addr);
          if (!ga || seen.has(ga.addr)) continue;
          seen.add(ga.addr);
          level.push({ stop: s, st, addr: ga.addr });
          break;
        }
      }
    }
    // Every located station's level and rain gauges, for Network in flood.
    const every = [];
    const seenAll = new Set();
    for (const st of (data && data.stations) || []) {
      const lat = Number(st.lat), lon = Number(st.lon);
      if (st.lat == null || !isFinite(lat) || !isFinite(lon)) continue;
      for (const kind of ['level', 'rain']) {
        for (const ga of of(st, kind)) {
          if (!ga.addr || seenAll.has(ga.addr)) continue;
          seenAll.add(ga.addr);
          every.push({ st, addr: ga.addr, kind, lat, lon });
        }
      }
    }
    gaugeMemo = { data, kb: KB, level, every };
    return gaugeMemo;
  }

  function addrParam(addrs) {
    const list = addrs.map(a => `"${String(a).replace(/["\\]/g, '')}"`).join(',');
    return `addr=in.(${encodeURIComponent(list).replace(/%2C/g, ',')})`;
  }
  async function paged(path, budget) {
    const rows = [];
    for (;;) {
      const page = await dbSelect(`${path}&limit=${PAGE}&offset=${rows.length}`);
      if (!Array.isArray(page) || !page.length) break;
      rows.push(...page);
      budget.rows += page.length;
      if (page.length < PAGE) break;
      if (budget.rows >= ROW_CAP) { budget.capped = true; break; }
    }
    return rows;
  }

  let rd = null, rdP = null, rdErr = null, beat = null;

  async function readAll(addrs, now) {
    const from = top(now) - (FRAMES - 1 + BACK_H) * HOUR;
    const rawFrom = top(now) - (TAIL_H - 1) * HOUR;
    const iso = ms => encodeURIComponent(new Date(ms).toISOString());
    const chunks = [];
    for (let i = 0; i < addrs.length; i += CHUNK) chunks.push(addrs.slice(i, i + CHUNK));
    const budget = { rows: 0, capped: false };
    const hourly = [], raw = [];
    let next = 0;
    const worker = async () => {
      while (next < chunks.length && !budget.capped) {
        const c = chunks[next++];
        // Bounded on the rollup's key and the raw table's time index.
        const [h, r] = await Promise.all([
          paged(`reading_hourly?${addrParam(c)}&bucket=gte.${iso(from)}&bucket=lt.${iso(rawFrom)}`
            + '&select=addr,bucket,raw_min,raw_max,raw_last,val_last,n&order=addr.asc,bucket.asc', budget),
          paged(`reading?${addrParam(c)}&reading_ts=gte.${iso(rawFrom)}`
            + '&select=addr,reading_ts,value_raw,value&order=addr.asc,reading_ts.asc', budget),
        ]);
        hourly.push(...h); raw.push(...r);
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, chunks.length) }, worker));
    // Hours, oldest first: { last, min, max, n } per hour, or null.
    const nH = FRAMES + BACK_H;
    const series = new Map();
    const row = addr => {
      if (!series.has(addr)) series.set(addr, Array(nH).fill(null));
      return series.get(addr);
    };
    const num = v => (v == null || v === '' ? NaN : Number(v));
    for (const r of hourly) {
      const i = Math.round((Date.parse(r.bucket) - from) / HOUR);
      const v = num(r.raw_last);
      if (!(i >= 0 && i < nH) || !isFinite(v)) continue;
      row(r.addr)[i] = { last: v, min: num(r.raw_min), max: num(r.raw_max), n: Number(r.n) || 1, heard: Date.parse(r.bucket) + HOUR - 1 };
    }
    for (const r of raw) {
      const t = Date.parse(r.reading_ts), v = num(r.value_raw);
      const i = Math.floor((t - from) / HOUR);
      if (!(i >= 0 && i < nH) || !isFinite(v)) continue;
      const S = row(r.addr);
      const h = S[i] && S[i].raw ? S[i] : (S[i] = { last: v, min: v, max: v, n: 0, raw: true, heard: t });
      h.last = v; h.min = Math.min(h.min, v); h.max = Math.max(h.max, v); h.n++; h.heard = t;
    }
    return { at: now, from, series, rows: budget.rows, capped: budget.capped, addrs: addrs.length };
  }

  function wanted() {
    const g = gauges();
    const addrs = g.level.map(x => x.addr);
    if (M().network) for (const x of g.every) if (!addrs.includes(x.addr)) addrs.push(x.addr);
    return addrs;
  }

  function ensure(force) {
    if (!on()) return Promise.resolve(null);
    const now = Date.now();
    return loadKb().then(() => {
      const addrs = wanted();
      const key = addrs.length + ':' + mode();
      if (!force && rd && rd.key === key && now - rd.at < TTL) return rd;
      if (rdP && rdP.key === key) return rdP.promise;
      const promise = readAll(addrs, now).then(d => {
        d.key = key; rd = d; rdErr = null; rdP = null;
        model = null;
        return d;
      }, e => { rdErr = String((e && e.message) || e); rdP = null; throw e; });
      rdP = { key, promise };
      return promise;
    });
  }

  // ── Reading one gauge ─────────────────────────────────────────────────────

  // An ALERT level count is 11 bits, so it wraps: a gauge just under its zero
  // reads 2047, 2046 ... and one past the top starts again at 0. Each count is
  // put back beside the one before it (a step of more than half the range is
  // the wrap, not a move), so a level dipping below zero reads -1, -2 and is
  // never taken for a jump of a hundred metres.
  const WRAP = 2048;
  const nearTo = (x, ref) => x - WRAP * Math.round((x - ref) / WRAP);

  // A level series cleaned: counts unwrapped as above, a lone jump far from
  // the readings either side of it dropped as corrupt (a damaged radio
  // message), and an hour with no reading keeps the last one — a level gauge
  // reports when it changes.
  function cleanLevel(S) {
    let prev = null;
    const vals = S.map(h => {
      if (!h || !isFinite(h.last)) return null;
      const v = prev == null ? h.last : nearTo(h.last, prev);
      prev = v;
      return v;
    });
    // The hour's lowest and highest, unwrapped beside its own last reading.
    const lows = S.map((h, i) => (h && isFinite(h.min) && vals[i] != null ? Math.min(nearTo(h.min, vals[i]), nearTo(h.max, vals[i])) : null));
    const highs = S.map((h, i) => (h && isFinite(h.max) && vals[i] != null ? Math.max(nearTo(h.min, vals[i]), nearTo(h.max, vals[i])) : null));
    const idx = vals.map((v, i) => (v == null ? -1 : i)).filter(i => i >= 0);
    let broken = 0;
    const bad = new Set();
    for (let j = 0; j < idx.length; j++) {
      const i = idx[j], v = vals[i];
      const p = j > 0 ? vals[idx[j - 1]] : null, n = j < idx.length - 1 ? vals[idx[j + 1]] : null;
      if (p == null || n == null) continue;
      const K = Math.max(30, 4 * Math.abs(p - n));
      if (Math.abs(v - p) > K && Math.abs(v - n) > K) { bad.add(i); broken++; }
    }
    // A spike inside an hour: the hour's top or bottom far past its own last
    // reading and its neighbours'.
    const spikyHour = S.map((h, i) => {
      if (highs[i] == null) return false;
      const ref = [vals[i], vals[i - 1], vals[i + 1]].filter(v => v != null);
      const lo = Math.min(...ref), hi = Math.max(...ref);
      const K = Math.max(30, 4 * (hi - lo));
      return highs[i] - hi > K || lo - lows[i] > K;
    });
    const L = [];
    let last = null;
    for (let i = 0; i < S.length; i++) {
      if (vals[i] != null && !bad.has(i)) last = vals[i];
      L.push(last);
    }
    return { L, bad, spikyHour, broken };
  }

  // What a level gauge was doing at the end of hour j (an index into the
  // hours read): rising, falling, past its peak or steady, with its rate.
  function stateAt(C, j, scaleM) {
    const L = C.L;
    const v = L[j];
    if (v == null) return { k: 'none' };
    const v3 = L[Math.max(0, j - 3)] != null ? L[Math.max(0, j - 3)] : v;
    const v1 = L[Math.max(0, j - 1)] != null ? L[Math.max(0, j - 1)] : v;
    const thr = scaleM ? Math.max(scaleM >= 0.05 ? 2 : 4, 0.02 / scaleM) : 6;      // counts over three hours that mean a real move
    const rate = (v - v3) / 3;                                // counts an hour
    const w0 = Math.max(0, j - 24);
    let mx = -Infinity, mxI = j, mn = Infinity;
    for (let i = w0; i <= j; i++) if (L[i] != null && L[i] > mx) { mx = L[i]; mxI = i; }
    for (let i = w0; i <= mxI; i++) if (L[i] != null && L[i] < mn) mn = L[i];
    const out = { k: 'steady', v, rate, thr };
    if (v - v3 >= thr && v >= v1 - thr / 3) {
      out.k = 'rising';
      // The rise began at the last low point before it.
      let lo = Infinity, loI = j;
      for (let i = Math.max(0, j - BACK_H); i <= j; i++) if (L[i] != null && L[i] <= lo + thr / 2) { if (L[i] < lo) lo = L[i]; loI = i; }
      for (let i = j; i >= Math.max(0, j - BACK_H); i--) if (L[i] != null && L[i] <= lo + thr / 2) { loI = i; break; }
      out.onsetI = loI;
    } else if (v3 - v >= thr) out.k = 'falling';
    if (out.k !== 'rising' && mxI <= j - 2 && mx - mn >= 3 * thr && v <= mx - thr) {
      out.k = 'peaked';
      out.peakI = mxI;
      out.peak = mx;
    }
    return out;
  }

  function rateBand(rate, scaleM) {
    const x = scaleM ? rate * scaleM : rate;
    const [a, b] = scaleM ? [0.05, 0.2] : [10, 50];
    return x >= b ? RATE[2] : x >= a ? RATE[1] : RATE[0];
  }
  const rateWords = (rate, scaleM) => (scaleM
    ? `${(rate * scaleM).toFixed(2)} m an hour`
    : `${Math.round(rate)} reading${Math.round(rate) === 1 ? '' : 's'} an hour (gauge scale not set)`);

  // Heights in metres under the chosen scale, if this gauge's readings fit
  // it: none below zero, none far past the gauge's record.
  function heightOf(stop, v, scaleM) {
    if (!scaleM || v == null) return null;
    const h = v * scaleM;
    const rec = stop.rec && Number(stop.rec[1]);
    const major = stop.fc && Number(stop.fc[2]);
    const cap = Math.max(isFinite(rec) ? rec : 0, isFinite(major) ? major : 0);
    if (h < -0.5 || (cap > 0 && h > cap * 1.6 + 1)) return { m: h, fits: false };
    return { m: h, fits: true };
  }

  // ── The model at one moment ───────────────────────────────────────────────

  let model = null;            // { frame, at, ... }

  function hourIndex(t) { return Math.min(rd.series.size ? FRAMES + BACK_H - 1 : 0, Math.floor((t - rd.from) / HOUR)); }

  function build(now) {
    if (!rd || !KB) return null;
    const T = frameEnd(frame, now);
    if (model && model.T === T && model.rdAt === rd.at && model.mode === mode() && model.scale === prefs.scale()) return model;
    const j = Math.floor((T - 1 - rd.from) / HOUR);
    const scaleM = SCALES[prefs.scale()].m;
    const hourEnd = i => rd.from + (i + 1) * HOUR;
    const g = gauges();
    const at = new Map();      // stop key -> { stop, st, addr, s, C }
    for (const x of g.level) {
      const S = rd.series.get(x.addr);
      if (!S) continue;
      const C = cleanLevel(S);
      const s = stateAt(C, j, scaleM);
      if (s.k === 'none') continue;
      at.set(x.stop.key, { ...x, s, C });
    }
    // Each rising gauge's rise walked down the river at past floods' pace.
    const reaches = [], ahead = new Map();       // ahead: stop key -> earliest { t, from, rough, kind }
    const note = (key, t, from, rough, kind) => {
      const a = ahead.get(key);
      if (!a || t < a.t) ahead.set(key, { t, from, rough, kind });
    };
    for (const x of at.values()) {
      if (x.s.k !== 'rising' || x.stop.pk == null) continue;
      const onset = hourEnd(x.s.onsetI);
      let left = Math.min(MAX_TRAVEL_H, Math.max(0.5, (T - onset) / HOUR));
      const band = rateBand(x.s.rate, scaleM);
      const P = pathOf(x.stop.river);
      const up = { ri: x.stop.river, hi: Math.min(P.len, x.stop.pk + UP_KM), lo: x.stop.pk };
      const pieces = [up];
      let cur = x.stop, t = onset, rough = false, guard = 0, front = null;
      while (guard++ < 30) {
        const leg = KB.legFrom[cur.key];
        const b = leg && KB.stops[leg.b];
        const c = b && b.pk != null && cur.pk != null ? chain(cur.river, cur.pk, b.river, b.pk) : null;
        if (!c) { front = { ri: cur.river, k: cur.pk, end: true }; break; }
        const lh = legHours(leg);
        rough = rough || lh.rough;
        if (left < lh.h) {
          const w = walk(cur.river, cur.pk, c.km * (left / lh.h));
          pieces.push(...w.pieces);
          front = { ri: w.ri, k: w.k };
          // The gauge it is heading for, and when the rise could get there.
          const bx = at.get(b.key);
          if (!bx || bx.s.k !== 'rising') note(b.key, t + lh.h * HOUR, x, rough, 'rise');
          // A thinner line on to it: the reach yet to rise.
          const rest = chain(w.ri, w.k, b.river, b.pk);
          if (rest) reaches.push({ kind: 'ahead', band, latlngs: piecesLatLngs(rest.pieces) });
          break;
        }
        pieces.push(...c.pieces);
        left -= lh.h; t += lh.h * HOUR;
        const bx = at.get(b.key);
        if (!bx || bx.s.k !== 'rising') note(b.key, t, x, rough, 'rise');
        cur = b;
      }
      reaches.push({ kind: 'risen', band, latlngs: piecesLatLngs(pieces), from: x, front });
    }
    // Each passed peak walked down to the gauges below that have not peaked.
    const peaks = new Map();     // stop key -> { t, from, rough }
    for (const x of at.values()) {
      if (x.s.k !== 'peaked' || x.stop.pk == null) continue;
      let cur = x.stop, t = hourEnd(x.s.peakI), rough = false, guard = 0;
      while (guard++ < 30) {
        const leg = KB.legFrom[cur.key];
        const b = leg && KB.stops[leg.b];
        if (!b) break;
        const lh = legHours(leg);
        rough = rough || lh.rough;
        t += lh.h * HOUR;
        if (t - hourEnd(x.s.peakI) > MAX_TRAVEL_H * HOUR) break;
        const bx = at.get(b.key);
        if (bx && bx.s.k === 'peaked') break;      // its own peak says more
        const p = peaks.get(b.key);
        if (!p || t < p.t) peaks.set(b.key, { t, from: x, rough });
        cur = b;
      }
    }
    // Network in flood: who went quiet, who sent broken readings.
    const net = [];
    if (M().network) {
      for (const y of g.every) {
        const S = rd.series.get(y.addr);
        if (!S) continue;
        const busy = S.slice(Math.max(0, j - 8), Math.max(0, j - 1)).filter(h => h && h.n > 0).length;
        const lately = S.slice(Math.max(0, j - 1), j + 1).some(h => h && h.n > 0);
        let brokenN = 0;
        if (y.kind === 'level') {
          const C = cleanLevel(S);
          for (let i = Math.max(0, j - 5); i <= j; i++) if (C.bad.has(i) || C.spikyHour[i]) brokenN++;
        }
        if (busy >= 5 && !lately) net.push({ ...y, k: 'quiet', lastHeard: lastHeard(S, j) });
        else if (brokenN >= 2) net.push({ ...y, k: 'broken', n: brokenN });
      }
    }
    model = { T, j, rdAt: rd.at, mode: mode(), scale: prefs.scale(), scaleM, at, reaches, ahead, peaks, net };
    return model;
  }
  function lastHeard(S, j) {
    for (let i = j; i >= 0; i--) if (S[i] && S[i].n > 0) return S[i].heard;
    return null;
  }

  // ── Rain on the basins ────────────────────────────────────────────────────

  function inRing(p, ring) {
    let c = false;
    for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
      const a = ring[i], b = ring[k];
      if ((a[0] > p[0]) !== (b[0] > p[0]) && p[1] < (b[1] - a[1]) * (p[0] - a[0]) / (b[0] - a[0]) + a[1]) c = !c;
    }
    return c;
  }
  function basinOf(lat, lon) {
    for (const b of KB.basins) {
      const [w, s, e, n] = b.box || [];
      if (lon < w || lon > e || lat < s || lat > n) continue;
      if (b.rings.some(r => inRing([lat, lon], r))) return b;
    }
    return null;
  }
  // The rain on each basin that holds a rising (or just peaked) gauge.
  function basinRain(m) {
    if (typeof MapRain === 'undefined' || !MapRain.rainIn || !state.mapRain) return [];
    const want = new Map();
    for (const x of m.at.values()) {
      if (x.s.k !== 'rising' && x.s.k !== 'peaked') continue;
      const b = x.basinMemo !== undefined ? x.basinMemo : (x.basinMemo = basinOf(x.stop.lat, x.stop.lon));
      if (!b) continue;
      const w = want.get(b.id);
      if (!w || (x.stop.area || 0) > (w.anchor.stop.area || 0)) want.set(b.id, { b, anchor: x });
    }
    if (!want.size) return [];
    const spans = [1, 3, 24].map(h => ({ h, list: MapRain.rainIn(m.T - h * HOUR, m.T) }));
    if (spans.some(s => !s.list)) return [];
    const out = [];
    for (const { b, anchor } of want.values()) {
      const row = { b, anchor, spans: [] };
      for (const s of spans) {
        const inside = s.list.filter(r => {
          if (!basinByAddr.has(r.addr)) basinByAddr.set(r.addr, basinOf(Number(r.lat), Number(r.lon)));
          const rb = basinByAddr.get(r.addr);
          return rb && rb.id === b.id;
        });
        if (!inside.length) { row.spans.push(null); continue; }
        const mean = inside.reduce((a, r) => a + r.mm, 0) / inside.length;
        const most = inside.reduce((a, r) => (r.mm > a.mm ? r : a), inside[0]);
        row.spans.push({ h: s.h, mean, most, n: inside.length, partial: s.list.partial });
      }
      if (row.spans.some(Boolean)) out.push(row);
    }
    return out;
  }
  // MapRain.rainIn hands back one list per window; remember each gauge's
  // basin across calls by address.
  const basinByAddr = new Map();

  // ── Drawing ───────────────────────────────────────────────────────────────

  let map = null, svg = null, layer = null, marks = null, seq = 0, timer = null;

  function ensureLayers() {
    if (!map) return;
    if (!map.getPane(PANE)) {
      const p = map.createPane(PANE);
      p.style.zIndex = PANE_Z;
      p.style.pointerEvents = 'none';
    }
    if (!map.getPane(MARK_PANE)) map.createPane(MARK_PANE).style.zIndex = MARK_PANE_Z;
    if (!svg) svg = L.svg({ pane: PANE, padding: 0.5 });
    if (!layer) layer = L.layerGroup().addTo(map);
    if (!marks) marks = L.layerGroup().addTo(map);
  }
  function clearLayers() {
    if (layer) layer.clearLayers();
    if (marks) marks.clearLayers();
  }

  const small = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 640px)').matches;

  function arrowIcon(x, extra) {
    const s = x.s;
    let c = STEADY_C, glyph = '•', cls = 'is-steady';
    if (s.k === 'rising') { const b = rateBand(s.rate, model.scaleM); c = b.c; glyph = '▲'; cls = `is-rising is-${b.k}`; }
    else if (s.k === 'falling') { c = FALL_C; glyph = '▼'; cls = 'is-falling'; }
    else if (s.k === 'peaked') { c = PEAK_C; glyph = '▼'; cls = 'is-peaked'; }
    const ring = extra && extra.ring ? extra.ring : '';
    const label = extra && extra.label ? `<span class="fo-mark-label">${extra.label}</span>` : '';
    return L.divIcon({
      className: `fo-mark ${cls}`,
      html: `${ring}<span class="fo-mark-dot" style="--c:${c}">${glyph}</span>${label}`,
      iconSize: [22, 22], iconAnchor: [11, 11],
    });
  }
  // The ring toward the next flood level, as a conic fill.
  function ringHtml(x) {
    const st = x.stop;
    const fc = (st.fc || []).map(Number);
    const h = heightOf(st, x.s.v, model.scaleM);
    if (!h || !h.fits || !fc.length || !fc.every(isFinite)) return null;
    let reached = -1;
    fc.forEach((v, i) => { if (h.m >= v) reached = i; });
    const next = fc[reached + 1];
    const base = reached >= 0 ? fc[reached] : 0;
    const f = next != null ? Math.max(0, Math.min(1, (h.m - base) / (next - base))) : 1;
    const c = reached >= 0 ? CLASS_C[reached] : '#4dabf7';
    const nc = next != null ? CLASS_C[reached + 1] : c;
    return {
      html: `<span class="fo-ring" style="--f:${Math.round(f * 360)}deg;--c:${nc};--b:${c}"></span>`,
      h, reached, next, nextI: reached + 1, fc,
    };
  }
  const CLASS_W = ['minor', 'moderate', 'major'];

  // ── A mark opens its station's card ─────────────────────────────────────
  // A FloodOps mark sits over the station's own pin (its pane is above the
  // pins), so a click on it never reached the pin and opened only the popup.
  // It now opens the station card too, as a pin does (app.js
  // onStationPinClick), and the popup stays up beside it with what the card
  // does not say: the rate of rise, when a rise or a peak could get here, the
  // flood levels. On a phone, as with a pin, the sheet follows the tap only
  // when it is already open; otherwise the popup's Details pill opens it.
  const phone = () => (typeof isPhoneNav === 'function' ? isPhoneNav() : small());
  function openCard(st) {
    if (!st || st.id == null || typeof showStationCard !== 'function') return;
    if (phone() && !(typeof state !== 'undefined' && state.stnCard && state.stnCard.id)) return;
    showStationCard(st.id);
    if (typeof MapLeader !== 'undefined' && MapLeader.reveal) MapLeader.reveal();
  }
  function cardPill(st) {
    if (!st || st.id == null || !phone() || typeof stnCardFromPopup !== 'function') return '';
    const label = typeof pillText === 'function' ? pillText('ℹ️', 'Details &amp; actions') : 'Details &amp; actions';
    return `<div class="mn-popup-actions pill-row pill-list"><button type="button" class="pill mn-popup-details" onclick="stnCardFromPopup('${escAttr(String(st.id))}', event)"
      title="Open the station card — the full details and every action">${label}</button></div>`;
  }

  function popupHtml(x, now) {
    const m = model, s = x.s;
    const rows = [];
    const name = esc(x.stop.name || x.st.name || x.st.id);
    const word = { rising: 'Rising', falling: 'Falling', peaked: 'Peak passed', steady: 'Steady' }[s.k] || 'Steady';
    rows.push(`<b>${name}</b> — ${term(word, word === 'Peak passed' ? 'Peak passed' : word === 'Rising' ? 'Rising' : null)}`);
    if (s.k === 'rising') rows.push(`${term('Rate of rise')}: ${esc(rateWords(s.rate, m.scaleM))}, since about ${esc(when(rd.from + (s.onsetI + 1) * HOUR, now))}`);
    if (s.k === 'peaked') rows.push(`Highest about ${esc(when(rd.from + (s.peakI + 1) * HOUR, now))}`);
    const a = m.ahead.get(x.stop.key);
    if (a) rows.push(`${term('Yet to rise')}: the rise at ${esc(a.from.stop.name)} could reach here about ${esc(when(a.t, now))}${a.rough ? ` (${term('rougher', 'Rougher')})` : ''}`);
    const p = m.peaks.get(x.stop.key);
    if (p) rows.push(`${term('Peak could reach', 'Peak could reach')} here about ${esc(when(p.t, now))}, from ${esc(p.from.stop.name)}${p.rough ? ` (${term('rougher', 'Rougher')})` : ''}`);
    const fc = (x.stop.fc || []).map(Number);
    if (fc.length && fc.every(isFinite)) {
      rows.push(`${term('Flood levels')}: minor ${fc[0]} m · moderate ${fc[1]} m · major ${fc[2]} m`);
      const h = heightOf(x.stop, s.v, m.scaleM);
      if (!m.scaleM) rows.push(`Height not shown: set the ${term('gauge scale', 'Gauge scale')} in the FloodOps settings`);
      else if (h && !h.fits) rows.push(`Its readings do not fit ${esc(SCALES[m.scale].label.toLowerCase())} (that would be ${h.m.toFixed(1)} m), so no ring`);
      else if (h) {
        rows.push(`About ${h.m.toFixed(2)} m, if one reading is ${m.scale === 'step50' ? 'a 50 mm step' : m.scale === 'mm' ? 'a millimetre' : 'a centimetre'}`);
        const r = ringHtml(x);
        if (r && r.next != null && s.k === 'rising' && s.rate > 0) {
          const hrs = (r.next - h.m) / (s.rate * m.scaleM);
          rows.push(`${term('Time to level')}: ${CLASS_W[r.nextI]} in ${esc(hoursWords(hrs))} at this rate`);
        }
      }
    }
    rows.push(`<span class="fo-pop-note">${esc(NOT_FORECAST)}</span>`);
    return `<div class="fo-pop">${rows.map(r => `<div>${r}</div>`).join('')}${cardPill(x.st)}</div>`;
  }

  function paint() {
    if (!map || !on()) { clearLayers(); return; }
    ensureLayers();
    clearLayers();
    const now = Date.now();
    const m = build(now);
    if (!m) return;
    const mo = M();
    const phone = small();
    const zoom = map.getZoom();
    const showLabels = zoom >= (phone ? 11 : 10);
    // The pulse: thick, moving with the water, from above each rising gauge
    // to where its rise could be now; thin and dashed on to the next gauge.
    if (mo.pulse) {
      for (const r of m.reaches) {
        if (r.latlngs.length < 2) continue;
        const risen = r.kind === 'risen';
        const w = (risen ? 7 : 3) * (mo.network ? 0.6 : 1);
        const base = L.polyline(r.latlngs, {
          renderer: svg, pane: PANE, interactive: false,
          color: r.band.c, weight: w, opacity: risen ? (mo.network ? 0.5 : 0.55) : 0.7,
          dashArray: risen ? null : '2 7', lineCap: 'round', className: risen ? 'fo-reach' : 'fo-ahead',
        });
        layer.addLayer(base);
        if (risen) {
          layer.addLayer(L.polyline(r.latlngs, {
            renderer: svg, pane: PANE, interactive: false,
            color: '#ffffff', weight: Math.max(2, w - 3), opacity: 0.85, dashArray: '10 26', lineCap: 'round',
            className: 'fo-pulse',
          }));
          if (r.front && !r.front.end) {
            const P = pathOf(r.front.ri);
            if (P) {
              layer.addLayer(L.circleMarker(pointAt(P, r.front.k), {
                renderer: svg, pane: PANE, interactive: false, radius: 4,
                color: r.band.c, weight: 2, fillColor: '#ffffff', fillOpacity: 1, className: 'fo-front',
              }));
            }
          }
        }
      }
    }
    // The gauges: a mark each, coloured by what it is doing.
    if (!mo.network) {
      const showIt = x => x.s.k !== 'steady' || m.ahead.has(x.stop.key) || m.peaks.has(x.stop.key) || (mo.rings && ringHtml(x));
      for (const x of m.at.values()) {
        if (!showIt(x)) continue;
        const lat = Number(x.st.lat != null ? x.st.lat : x.stop.lat), lon = Number(x.st.lon != null ? x.st.lon : x.stop.lon);
        if (!isFinite(lat) || !isFinite(lon)) continue;
        let label = '';
        const a = m.ahead.get(x.stop.key), p = m.peaks.get(x.stop.key);
        if (showLabels) {
          if (mo.peaks && p && (mo.rings || !a)) label = `Peak ~${esc(clock(p.t))}`;
          else if (mo.rise !== false && a && !mo.rings) label = `Rise ~${esc(clock(a.t))}`;
          else if (x.s.k === 'peaked' && mo.peaks) label = `Peaked ${esc(clock(rd.from + (x.s.peakI + 1) * HOUR))}`;
        }
        let ring = '';
        if (mo.rings) {
          const r = ringHtml(x);
          if (r) {
            ring = r.html;
            if (showLabels && x.s.k === 'rising' && r.next != null && x.s.rate > 0) {
              const hrs = (r.next - r.h.m) / (x.s.rate * m.scaleM);
              if (hrs < 48) label = `${CLASS_W[r.nextI]} ~${esc(hoursWords(hrs).replace('about ', ''))}`;
            }
          }
        }
        const yet = a && x.s.k !== 'rising';
        // Which label keeps its place when two want the same spot: the gauge
        // rising fastest first, then a rise still to come, then a peak.
        const prio = x.s.k === 'rising' ? 10 + x.s.rate : a ? 5 : p ? 3 : 1;
        const mk = L.marker([lat, lon], {
          pane: MARK_PANE, icon: arrowIcon(x, { ring, label: label ? `${yet ? '◌ ' : ''}${label}` : '' }),
          keyboard: true, title: `${x.stop.name}: FloodOps and its station card`, riseOnHover: true, foPrio: prio,
        });
        mk.bindPopup(() => popupHtml(x, Date.now()), { className: 'fo-popup', maxWidth: 300, autoPanPadding: [24, 24] });
        mk.on('click', () => openCard(x.st));
        marks.addLayer(mk);
      }
    }
    // Rain on the basins of the rising rivers, beside the largest such gauge.
    if (mo.rain) {
      for (const row of basinRain(m)) {
        const x = row.anchor;
        const fig = row.spans.map(s => (s ? `<span><b>${fmtMm(s.mean)}</b> mm ${s.h} h</span>` : `<span>— ${''}</span>`)).join('');
        const most = row.spans[2] || row.spans[1] || row.spans[0];
        const html = `<div class="fo-rain-box"><div class="fo-rain-h">${esc(row.b.name)}</div><div class="fo-rain-figs">${fig}</div>${
          most ? `<div class="fo-rain-most">most ${fmtMm(most.most.mm)} mm, ${most.n} gauge${most.n === 1 ? '' : 's'}</div>` : ''}</div>`;
        const mk = L.marker([Number(x.stop.lat), Number(x.stop.lon)], {
          pane: MARK_PANE, interactive: true, keyboard: false,
          icon: L.divIcon({ className: 'fo-rain', html, iconSize: [0, 0], iconAnchor: [-14, 10] }),
        });
        mk.bindPopup(() => `<div class="fo-pop"><div><b>${esc(row.b.name)}</b> — ${term('Rain on the basin')}</div>${
          row.spans.map(s => (s ? `<div>Last ${s.h} h: average ${fmtMm(s.mean)} mm over ${s.n} gauge${s.n === 1 ? '' : 's'}; most ${fmtMm(s.most.mm)} mm at ${esc(s.most.name)}${s.partial ? ' (readings start later than this window)' : ''}</div>` : '')).join('')
        }<div class="fo-pop-note">Measured by the network's own rain gauges, as of ${esc(when(m.T, Date.now()))}.</div></div>`, { className: 'fo-popup', maxWidth: 300 });
        marks.addLayer(mk);
      }
    }
    // Network in flood.
    if (mo.network) {
      for (const y of m.net) {
        const quiet = y.k === 'quiet';
        const mk = L.marker([y.lat, y.lon], {
          pane: MARK_PANE, title: `${y.st.name || y.st.id}: ${quiet ? 'gone quiet' : 'broken readings'}`,
          icon: L.divIcon({
            className: `fo-net ${quiet ? 'is-quiet' : 'is-broken'}`,
            html: `<span class="fo-net-dot" style="--c:${quiet ? QUIET_C : BROKEN_C}">${quiet ? '⏸' : '⚡'}</span>`,
            iconSize: [20, 20], iconAnchor: [10, 10],
          }),
        });
        mk.bindPopup(() => `<div class="fo-pop"><div><b>${esc(y.st.name || y.st.id)}</b> — ${y.kind} gauge</div><div>${
          quiet ? `${term('Gone quiet')}: last heard ${y.lastHeard ? esc(when(y.lastHeard, Date.now())) : 'before these readings'}`
            : `${term('Broken readings')}: ${y.n} of the last 6 hours`}</div>${cardPill(y.st)}</div>`, { className: 'fo-popup', maxWidth: 280 });
        mk.on('click', () => openCard(y.st));
        marks.addLayer(mk);
      }
    }
    placeSoon();
  }
  const fmtMm = v => (v >= 100 ? String(Math.round(v)) : (Math.round(v * 10) / 10).toFixed(1));

  // ── Where each gauge's label sits ─────────────────────────────────────────
  // A label goes beside its own mark, clear of its ring, on whichever side
  // (right, left, above, below, then the corners) overlaps no other label and
  // the fewest station pins. A label that cannot miss every other label is
  // hidden, and shows when the pointer is on its mark; its popup says the
  // same. Worked out on screen, after every paint and pan, and only for the
  // marks in view. The labels that matter most choose first.
  let placeT = null, placeF = 0;
  function placeSoon() {
    if (typeof requestAnimationFrame !== 'function') return;
    cancelAnimationFrame(placeF);
    placeF = requestAnimationFrame(placeLabels);
    clearTimeout(placeT);
    placeT = setTimeout(placeLabels, 450);     // the station pins may be redrawn just after
  }
  const GAP = 4;
  const over = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
  function placeLabels() {
    if (!map || !marks || typeof document === 'undefined') return;
    const view = map.getContainer().getBoundingClientRect();
    const near = r => r.r > view.left - 120 && r.l < view.right + 120 && r.b > view.top - 60 && r.t < view.bottom + 60;
    const R = r => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });
    const pins = [];
    const pane = map.getPane('markerPane');
    if (pane) {
      for (const el of pane.querySelectorAll('.leaflet-marker-icon')) {
        const r = R(el.getBoundingClientRect());
        if (r.r > r.l && near(r)) pins.push(r);
      }
    }
    const items = [];
    marks.eachLayer(mk => {
      const el = mk.getElement && mk.getElement();
      const lab = el && el.querySelector('.fo-mark-label');
      const dot = el && el.querySelector('.fo-mark-dot');
      if (!dot) {
        const rain = el && el.querySelector('.fo-rain-box');
        if (rain) { const r = R(rain.getBoundingClientRect()); if (near(r)) pins.push(r); }
        return;
      }
      const ring = el.querySelector('.fo-ring');
      const d = (ring || dot).getBoundingClientRect();
      const self = R(d);
      if (!near(self)) return;
      pins.push(self);
      if (!lab) return;
      const box = el.getBoundingClientRect();
      items.push({ lab, self, box, prio: mk.options.foPrio || 0, cx: (d.left + d.right) / 2, cy: (d.top + d.bottom) / 2,
        rad: Math.max(13, (d.right - d.left) / 2) });
    });
    items.sort((a, b) => b.prio - a.prio);
    const placed = [];
    for (const it of items) {
      const { lab } = it;
      lab.classList.remove('is-hidden');
      const w = lab.offsetWidth, h = lab.offsetHeight;
      if (!w) continue;
      const g = it.rad + GAP, k = it.rad * 0.7 + GAP;
      const spots = [
        [g, -h / 2], [-g - w, -h / 2], [-w / 2, -g - h], [-w / 2, g],
        [k, -k - h], [k, k], [-k - w, -k - h], [-k - w, k],
      ];
      let best = null;
      for (const [dx, dy] of spots) {
        const r = { l: it.cx + dx, t: it.cy + dy, r: it.cx + dx + w, b: it.cy + dy + h };
        let hitL = 0, hitP = 0;
        for (const q of placed) hitL += over(r, q);
        for (const q of pins) if (q !== it.self) hitP += over(r, q);
        const score = hitL * 100 + hitP;
        if (!best || score < best.score) best = { r, dx, dy, hitL, score };
        if (!score) break;
      }
      lab.style.left = `${Math.round(it.cx + best.dx - it.box.left)}px`;
      lab.style.top = `${Math.round(it.cy + best.dy - it.box.top)}px`;
      if (best.hitL > 0) lab.classList.add('is-hidden');
      else placed.push(best.r);
    }
  }

  // ── Running ───────────────────────────────────────────────────────────────

  function rerender() {
    if (typeof rerenderMapLegend === 'function') rerenderMapLegend();
    const box = typeof document !== 'undefined' && document.getElementById('floodops-controls');
    if (box) box.outerHTML = controlsHtml();
  }
  function run(force) {
    if (!map || !on()) return;
    const mine = ++seq;
    ensure(force).then(() => {
      if (mine !== seq || !map) return;
      model = null;
      paint();
      rerender();
    }, () => {
      if (mine !== seq) return;
      paint();
      rerender();
    });
    rerender();
  }
  function startBeat() {
    clearInterval(beat);
    beat = setInterval(() => {
      if (!map || !on() || playing) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      run(true);
    }, TTL);
  }
  function onZoom() { if (on() && rd) paint(); }
  function onMove() { if (on() && rd) placeSoon(); }

  function setFrameQuiet(i) {
    frame = Math.max(0, Math.min(FRAMES - 1, Math.round(i)));
    model = null;
    paint();
    const now = Date.now();
    // The slider is in the settings and in the legend card: both move.
    for (const s of document.querySelectorAll('.fo-time-range input')) {
      s.value = String(frame); s.setAttribute('aria-valuetext', frameWords(now));
    }
    for (const w of document.querySelectorAll('.fo-time-when')) w.textContent = frameWords(now);
    if (typeof rerenderMapLegend === 'function') rerenderMapLegend();
  }
  const frameWords = now => (frame === FRAMES - 1 ? 'now' : `as it stood at ${when(frameEnd(frame, now), now)}`);
  const rainLapse = () => typeof MapRain !== 'undefined' && state.mapRain && MapRain.frame && MapRain.lapseIndex;

  // ── Controls and the legend ───────────────────────────────────────────────

  function timeHtml() {
    const now = Date.now();
    const p = !!playing || (rainLapse() && MapRain.lapsePlaying && MapRain.lapsePlaying());
    return `<div class="fo-time">
      <button type="button" onclick="MapFloodOps.${p ? 'pause' : 'play'}()" aria-pressed="${p}">${p ? '⏸ Pause' : '▶ Play the last 24 h'}</button>
      <label class="fo-time-range"><span>Showing <strong class="fo-time-when">${esc(frameWords(now))}</strong></span>
        <input type="range" min="0" max="${FRAMES - 1}" step="1" value="${frame}"
               aria-label="FloodOps time" aria-valuetext="${escAttr(frameWords(now))}"
               oninput="MapFloodOps.frame(+this.value)"></label>
      ${rainLapse() ? '<span class="small">Moves the rain\'s time-lapse with it.</span>' : ''}
    </div>`;
  }

  function controlsHtml() {
    const md = mode();
    const sc = prefs.scale();
    return `<div class="fo-controls" id="floodops-controls">
      <label class="filter-select"><span>FloodOps</span>
        <select aria-label="FloodOps" onchange="MapFloodOps.setMode(this.value)">${
          Object.entries(MODES).map(([k, v]) => `<option value="${k}"${k === md ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}
        </select></label>
      ${md !== 'off' ? `
      <label class="filter-select" title="${escAttr(MEANING['Gauge scale'])}"><span>Gauge scale: one level reading is</span>
        <select aria-label="Gauge scale" onchange="MapFloodOps.setScale(this.value)">${
          Object.entries(SCALES).map(([k, v]) => `<option value="${k}"${k === sc ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}
        </select></label>
      ${timeHtml()}
      <p class="filter-note">${esc(NOT_FORECAST)}</p>` : ''}
    </div>`;
  }

  function noteHtml() {
    if (kbFail) return `The rivers did not load (${esc(kbFail)}).`;
    if (rdErr) return `The readings did not load (${esc(rdErr)}). ${rd ? 'Showing the last ones read.' : ''}`;
    if (rdP || !rd) return 'Reading the gauges…';
    const m = model;
    if (!m) return '';
    const n = k => [...m.at.values()].filter(x => x.s.k === k).length;
    if (M().network) return `${m.net.filter(x => x.k === 'quiet').length} gone quiet · ${m.net.filter(x => x.k === 'broken').length} with broken readings`;
    return `${n('rising')} rising · ${n('peaked')} past their peak · ${n('falling')} falling, of ${m.at.size} river gauges heard${rd.capped ? ' (not all read: too many readings)' : ''}`;
  }

  function legendHtml() {
    const mo = M();
    const sw = (c, t, k) => `<span class="fo-key"><span class="fo-key-sw" style="--c:${c}"></span>${term(t, k)}</span>`;
    const keys = [];
    if (mo.pulse) keys.push(`<span class="fo-key"><span class="fo-key-line"></span>${term('Pulse')}: rise moving down</span>`,
      `<span class="fo-key"><span class="fo-key-line is-ahead"></span>${term('Yet to rise')}</span>`);
    if (!mo.network) {
      keys.push(...RATE.map(r => sw(r.c, r.label, 'Rate of rise')), sw(FALL_C, '▼ Falling'), sw(PEAK_C, 'Peak passed'));
    }
    if (mo.rings) keys.push(`<span class="fo-key">${CLASS_W.map((w, i) => `<span class="fo-key-sw" style="--c:${CLASS_C[i]}"></span>${w}`).join(' ')} — ${term('Flood levels')}</span>`);
    if (mo.network) keys.push(sw(QUIET_C, '⏸ Gone quiet', 'Gone quiet'), sw(BROKEN_C, '⚡ Broken readings', 'Broken readings'));
    if (mo.rain) keys.push(`<span class="fo-key">${term('Rain on the basin')}: 1, 3 and 24 h</span>`);
    const words = WORDS.filter(([w]) => mo.network ? ['Modelled', 'Pulse', 'Gone quiet', 'Broken readings'].includes(w)
      : !['Gone quiet', 'Broken readings'].includes(w) && (mo.rain || w !== 'Rain on the basin') && (mo.rings || !['Flood levels', 'Time to level'].includes(w)));
    return `<div class="legend-floodops">
      <span class="small"><strong>FloodOps · ${esc(mo.label)}</strong> — ${term('Modelled')}, not a forecast or prediction. ${esc(noteHtml())}</span>
      <div class="fo-keys">${keys.join('')}</div>
      ${timeHtml()}
      <details class="fo-words"><summary>What the words on this map mean</summary>
        <dl>${words.map(([w, d]) => `<dt>${esc(w)}</dt><dd>${esc(d)}</dd>`).join('')}</dl></details>
      <span class="small fo-disclaim">${esc(NOT_FORECAST)}</span>
    </div>`;
  }

  return {
    attach(m) {
      map = m;
      m.on('zoomend', onZoom);
      m.on('moveend', onMove);
      if (on()) { run(false); startBeat(); }
    },
    detach() {
      clearInterval(beat); clearTimeout(timer); clearInterval(playing); playing = null;
      if (map) { map.off('zoomend', onZoom); map.off('moveend', onMove); }
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(placeF);
      clearTimeout(placeT);
      if (layer && map) map.removeLayer(layer);
      if (marks && map) map.removeLayer(marks);
      layer = marks = svg = null;
      map = null;
      seq++;
    },
    active() { return !!(map && on()); },
    mode,
    controlsHtml,
    legendHtml,
    noteHtml,
    WORDS,
    MODES: Object.keys(MODES),

    setMode(k) {
      if (!MODES[k]) return;
      const was = mode();
      state.mapFloodOps = k;
      writePref('mn-floodops', k);
      if (k === 'off') {
        clearInterval(beat); clearInterval(playing); playing = null; seq++;
        clearLayers();
      } else if (map) {
        if (was === 'off' || MODES[k].network !== MODES[was].network) run(false); else { model = null; paint(); }
        startBeat();
      }
      rerender();
    },
    setScale(k) {
      if (!SCALES[k]) return;
      writePref('mn-floodops-scale', k);
      model = null;
      paint();
      rerender();
    },
    refresh() { run(true); },

    // The time: a frame of the last 24 hours. With the rain on, its
    // time-lapse moves with it and it with the time-lapse (follow).
    frame(i) {
      if (playing) { clearInterval(playing); playing = null; rerender(); }
      setFrameQuiet(i);
      if (rainLapse() && !following) {
        following = true;
        // Back at now, the rain goes back to its own window too.
        try { if (frame === FRAMES - 1) MapRain.stopLapse(); else MapRain.frame(frame); } finally { following = false; }
      }
    },
    play() {
      if (rainLapse()) { MapRain.play(); rerender(); return; }
      clearInterval(playing);
      if (frame >= FRAMES - 1) setFrameQuiet(0);
      playing = setInterval(() => {
        if (frame >= FRAMES - 1) { clearInterval(playing); playing = null; rerender(); return; }
        setFrameQuiet(frame + 1);
      }, PLAY_MS);
      rerender();
    },
    pause() {
      if (rainLapse() && MapRain.lapsePlaying && MapRain.lapsePlaying()) MapRain.pause();
      clearInterval(playing); playing = null;
      rerender();
    },
    // Called by map-rain.js when its time-lapse shows a frame (i) or stops (null).
    follow(i) {
      if (following || !on()) return;
      following = true;
      try { setFrameQuiet(i == null ? FRAMES - 1 : i); } finally { following = false; }
    },
    // Whether the rain should read a further day back, for Rain to river's
    // 24-hour figures at the oldest frame.
    rainWanted() { return on() && !!M().rain; },

    // For the checks (test/floodops.mjs).
    _test: { dec, cleanLevel, stateAt, legHours: l => legHours(l), rateBand, heightOf, inRing, chain, walk, pathOf, project,
      load: loadKb, kb: () => KB, setReadings: d => { rd = d; model = null; }, build: now => build(now), frameEnd },
  };
})();

