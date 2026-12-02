// MegaNet — repeater-passes.js
//
// RepeaterPasses — on a repeater's station card, under 📻 Radio: the stations
// it repeats. A repeater's pass ranges are stored as bare numbers ("4000-4049",
// the station editor's Pass Ranges box), and the question somebody looking at
// the card has is the other way round: *whose* bursts does it pass on? So each
// pass range is a fold, headed with its numbers and how full it is, and inside
// it every ALERT ID in the range that a station on record holds, with the
// station's name (a link to its own card) and what it measures.
//
//   Stations it repeats
//   Passing 42 IDs from 30 stations, in 3 pass ranges.
//   ▸ 4000–4049   12 stations · 15 IDs · 35 free
//       4001  Beaudesert AL         Rain / Stage
//       4010  (skipped)  Excluded
//   ▸ 6120–6139   …
//
// The marks on a row, each with its meaning on hover and in the fold of words
// at the foot: Excluded (inside a range, but the repeater is set to skip it),
// Shared (two stations hold one ID), This repeater (its own ID inside its own
// range), Proposed and Decommissioned (the station's own state).
//
// The same rule as everywhere else decides what a range carries — app.js's
// passRangeCoversId: inside a pass range and not inside an exclusion — so this
// list, the "Passing N" row above it, the editor's "ALERT IDs in range →
// stations" and the Pass Ranges tab never disagree. The card's own search box
// finds the rows (each is an <li>) and opens the fold a match is in.
//
// After core.js (esc, escAttr, termHtml) and app.js (stationAlertIdTypes,
// passRangeCoversId, passRelationIndex, showStationCard, focusStationOnMap),
// read at call time; app.js's stnCardHtml() calls cardHtml(). Nothing runs at
// load. build() is pure, for the tests (test/repeater-passes.mjs).

const RepeaterPasses = (() => {

  // What the words on the section mean: on hover, and in the fold at its foot.
  const WORDS = {
    range:    'A block of ALERT ID numbers this repeater listens for. A burst sent from any ID inside it is passed on towards a base station; a burst from an ID outside every range is ignored.',
    passing:  'ALERT IDs inside this repeater\'s pass ranges, and not excluded, that a station on record holds: the bursts it actually carries today.',
    free:     'IDs inside the range that no station on record holds and that are not excluded. A new station given one of these is carried with no change to this repeater.',
    excluded: 'An ID inside a pass range that the repeater is set to skip. Its bursts are not passed on, even though the range around it is.',
    shared:   'More than one station on record holds this ID. The repeater passes the burst on, but nobody downstream can tell which station sent it.',
    self:     'This repeater\'s own ID, inside its own pass range.',
    proposed: 'A station planned but not yet built. Its ID is set aside here; nothing is sending on it yet.',
    retired:  'A station taken out of service. Its ID is still on record, so nothing new has been given it, but nothing should be sending on it.',
  };
  const GLOSSARY = [
    ['range', 'Pass range'], ['passing', 'Passing'], ['free', 'Free'], ['excluded', 'Excluded'],
    ['shared', 'Shared'], ['self', 'This repeater'], ['proposed', 'Proposed'], ['retired', 'Decommissioned'],
  ];

  // A fold opens by itself when the whole list is this short or shorter.
  const OPEN_UNDER = 25;

  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const chip = (k, label) => `<span class="term-chip rpp-chip rpp-chip--${k}" title="${esc(WORDS[k])}">${esc(label)}</span>`;

  // Sorted, merged copies of a list of {low, high}: overlapping or touching
  // spans become one, so nothing is counted twice.
  function merged(spans) {
    const out = [];
    [...(spans || [])].filter(r => r && r.high >= r.low).sort((a, b) => a.low - b.low).forEach(r => {
      const last = out[out.length - 1];
      if (last && r.low <= last.high + 1) last.high = Math.max(last.high, r.high);
      else out.push({ low: r.low, high: r.high });
    });
    return out;
  }
  const overlap = (a, lo, hi) => a.reduce((n, e) => n + Math.max(0, Math.min(hi, e.high) - Math.max(lo, e.low) + 1), 0);

  // Every ALERT ID held by a station on record → the stations holding it,
  // each with what it measures on that ID. `idsOf(st)` is [{id, types}].
  function idIndex(stations, idsOf) {
    const byId = new Map();
    for (const st of stations || []) {
      for (const t of idsOf(st) || []) {
        if (t == null || t.id == null) continue;
        if (!byId.has(t.id)) byId.set(t.id, []);
        byId.get(t.id).push({ st, types: t.types || [] });
      }
    }
    for (const v of byId.values()) v.sort((a, b) => String(a.st.name || '').localeCompare(String(b.st.name || '')));
    return { byId, ids: [...byId.keys()].sort((a, b) => a - b) };
  }

  // The repeater's pass ranges, each with the IDs in it that a station holds.
  //   rep      the repeater station ({id, repeater: {pass_ranges, exclusions}})
  //   index    idIndex() over the station list
  // Returns null when it has no pass ranges; otherwise
  //   { ranges: [{low, high, span, used, free, excluded, stations, skips, rows}],
  //     passing, stations, nRanges }
  // where each row is { id, excluded, owners: [{st, types, self}] }.
  function build(rep, index) {
    const cfg = rep && rep.repeater;
    const ranges = merged(cfg && cfg.pass_ranges);
    if (!ranges.length) return null;
    const excl = merged(cfg.exclusions);
    const inExcl = id => excl.some(e => id >= e.low && id <= e.high);
    const allStations = new Set(), allIds = new Set();
    const out = ranges.map(r => {
      const span = r.high - r.low + 1;
      const skipped = overlap(excl, r.low, r.high);
      const rows = [];
      // The index's IDs are sorted: walk only the ones inside the range.
      const ids = index.ids;
      let lo = 0, hi = ids.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (ids[m] < r.low) lo = m + 1; else hi = m; }
      for (let i = lo; i < ids.length && ids[i] <= r.high; i++) {
        const id = ids[i];
        rows.push({ id, excluded: inExcl(id),
          owners: index.byId.get(id).map(o => ({ st: o.st, types: o.types, self: o.st.id === rep.id })) });
      }
      const live = rows.filter(x => !x.excluded);
      const stations = new Set();
      live.forEach(x => x.owners.forEach(o => { if (!o.self) { stations.add(o.st.id); allStations.add(o.st.id); } }));
      live.forEach(x => allIds.add(x.id));
      return {
        low: r.low, high: r.high, span, rows,
        used: live.length,
        excluded: skipped,
        free: Math.max(0, span - skipped - live.length),
        stations: stations.size,
        skips: excl.filter(e => e.high >= r.low && e.low <= r.high)
          .map(e => ({ low: Math.max(e.low, r.low), high: Math.min(e.high, r.high) })),
      };
    });
    return { ranges: out, passing: allIds.size, stations: allStations.size, nRanges: out.length };
  }

  // ── on the card ─────────────────────────────────────────────────────────────

  // The index over the whole station list, built once per file: kept against
  // the pass-range relation index, which app.js drops whenever the station
  // list or a pass range changes.
  let cache = { key: null, index: null };
  function index() {
    const key = typeof passRelationIndex === 'function' ? passRelationIndex() : null;
    if (cache.index && cache.key === key && key) return cache.index;
    const stations = (typeof state !== 'undefined' && state.data && state.data.stations) || [];
    cache = { key, index: idIndex(stations, st => stationAlertIdTypes(st)) };
    return cache.index;
  }

  const spanText = (lo, hi) => (lo === hi ? String(lo) : `${lo}–${hi}`);

  function rowHtml(row) {
    if (!row.owners.length) return '';
    const shared = row.owners.length > 1;
    return row.owners.map((o, i) => {
      const st = o.st;
      const marks = [
        row.excluded ? chip('excluded', 'Excluded') : '',
        shared && i === 0 ? chip('shared', 'Shared') : '',
        o.self ? chip('self', 'This repeater') : '',
        st.proposed ? chip('proposed', 'Proposed') : '',
        st.decommissioned ? chip('retired', 'Decommissioned') : '',
      ].join('');
      const name = o.self
        ? `<span class="rpp-name">${esc(st.name)}</span>`
        : `<button type="button" class="link-btn rpp-name" onclick="RepeaterPasses.open('${escAttr(String(st.id))}')"
             title="${esc(`Open ${st.name}'s station card`)}">${esc(st.name)}</button>`;
      return `<li class="rpp-row${row.excluded ? ' rpp-row--excl' : ''}${i ? ' rpp-row--more' : ''}">
          <span class="rpp-id">${i ? '' : esc(String(row.id))}</span>
          <span class="rpp-who">${name}${marks ? ` <span class="rpp-marks">${marks}</span>` : ''}</span>
          <span class="rpp-what small txt-muted">${esc(o.types.join(' / '))}</span>
        </li>`;
    }).join('');
  }

  function rangeHtml(r, open) {
    const bits = r.used
      ? [plural(r.stations, 'station'), plural(r.used, 'ID')]
      : ['no station on record'];
    bits.push(`${r.free.toLocaleString()} ${termHtml('free', WORDS.free)}`);
    if (r.excluded) bits.push(`${r.excluded} ${termHtml('excluded', WORDS.excluded)}`);
    const skips = r.skips.length
      ? `<p class="small txt-muted rpp-skips">Skips ${r.skips.map(e => spanText(e.low, e.high)).join(', ')}.</p>` : '';
    const list = r.rows.length
      ? `<ul class="rpp-list" role="region" tabindex="0"
             aria-label="${esc(`Stations in pass range ${spanText(r.low, r.high)}`)}">${r.rows.map(rowHtml).join('')}</ul>`
      : '';
    return `<details class="rpp-range"${open ? ' open' : ''}>
        <summary><span class="rpp-span">${esc(spanText(r.low, r.high))}</span>
          <span class="rpp-sum small txt-muted">${bits.join(' · ')}</span></summary>
        ${list}${skips}
      </details>`;
  }

  function wordsHtml() {
    return `<details class="tdp-more rpp-words"><summary>What the words here mean</summary>
      <dl class="tds-words small">${GLOSSARY.map(([k, l]) => `<dt>${esc(l)}</dt><dd>${esc(WORDS[k])}</dd>`).join('')}</dl></details>`;
  }

  // The section, or '' for a station that is not a repeater with pass ranges.
  function cardHtml(s) {
    if (!s || !s.repeater || !(s.roles || []).includes('repeater')) return '';
    const b = build(s, index());
    if (!b) return '';
    const rows = b.ranges.reduce((n, r) => n + r.rows.length, 0);
    const open = rows <= OPEN_UNDER || b.nRanges === 1;
    return `<div class="acma-sect rpp-sect" data-tour="card-passes">
        <span class="small txt-muted stn-card-rhs-head">Stations it repeats</span>
        <p class="small rpp-lead"><strong>${termHtml('Passing', WORDS.passing)} ${plural(b.passing, 'ID')}</strong>
          from ${plural(b.stations, 'station')}, in ${plural(b.nRanges, termHtml('pass range', WORDS.range), termHtml('pass ranges', WORDS.range))}.</p>
        ${b.ranges.map(r => rangeHtml(r, open && r.rows.length > 0)).join('')}
        ${wordsHtml()}
      </div>`;
  }

  // A name pressed: that station's card, and the map on it where it has a place.
  function open(id) {
    const st = typeof state !== 'undefined' && state.data && state.data.stations.find(x => String(x.id) === String(id));
    if (!st) return;
    if (typeof focusStationOnMap === 'function' && state.map) focusStationOnMap(st);
    else if (typeof showStationCard === 'function') showStationCard(st.id);
  }

  return { WORDS, GLOSSARY, cardHtml, open, build, idIndex, merged };
})();
if (typeof window !== 'undefined') window.RepeaterPasses = RepeaterPasses;
