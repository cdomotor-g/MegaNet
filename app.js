// MegaNet — app.js
//
// The middle of the app.js lineage (#129): what has not been lifted out yet.
// Loads after core.js and before the module files and init.js — see the header
// of index.html, where the order is the contract.
//
// What is left here, and why each of it is:
//
//   the theme and file-loading helpers, the side nav, the side panel (the
//   help, the Stations cards and the Stations map's own controls, in one
//   tabbed column) and renderMain()   the app shell. #109 (U0) is the issue
//   that owns it. The side panel reaches across to map-controls.js only as
//   MapChrome's host (stationsDockHost), and MapChrome only ever calls back
//   through that.
//
//   the Stations map core, the station table and its repeater list, and the
//   search machinery all three share   frozen for the whole of #129: 25 of its
//   own names are consumed by 20 other sections, and it is the hub the rest of
//   the app hangs off. #136 (U1) owns the tab.
//
//   the filter helpers, the ACMA RRL layer and RF Environment   #138 (U3), and
//   the last thing in this file with more than one issue interested in it —
//   rf-changes.js and workbench.js both reach back into the ACMA loaders.
//
// It is down from 22,458 lines before M1 (#132) to 21,536 after it, 16,160
// after M2 (#133), 6,221 after M3 (#134) and 3,724 now. M4 (#135) took RF
// Changes and the Interference Workbench, which closes #129: **83% of the
// monolith has an owner, and what is left is three things rather than
// twenty-seven.**
//
// The epic is finished, so the thing to know about this file has changed. It is
// no longer "the monolith, being drained". It is the app shell plus the two
// features nobody has cut yet, and both of those are somebody's issue — #109
// for the shell, #136 for the Stations core, #138 for RF Environment. Two
// agents editing this file at once is now a much narrower risk than it was, but
// it is not gone: read the band table in #113 before assuming a change here is
// yours alone.
//
// Two things to know before editing it:
//
//   Nothing here runs at load. Every top-level binding is a declaration or an
//   IIFE that only defines — init.js is the single thing that executes, and it
//   loads last. So functions in this file may call each other in any direction,
//   forwards included, and a module may be moved out to its own file without
//   its position in the load order mattering. That property is the whole point
//   of M1; do not spend it by adding top-level code that runs on sight.
//
//   It no longer carries a NUL byte. All 3 of the ones that made grep call this
//   file binary went with NetworkView in M3 and are now network-view.js:504 and
//   568×2; the fourth left with Alert2 in M2 and is alert2.js:857. They are
//   U+0000 inside string literals, used as compound-key separators (#129), and
//   any tool that round-trips one of those two files as text and normalises
//   control characters destroys the keys silently. `npm run concat` in test/ is
//   what catches that, over the whole concatenation rather than per file.

// Header buttons are icon + label, so the label is a span inside the button and
// not the button's own text. Writing textContent would throw the icon away.
function setHeaderLabel(id, text) {
  const btn = document.getElementById(id);
  if (!btn) return;
  // .btn-label is the same thing on a button outside the banner (the Admin
  // tab's ⬇️ Load from GitHub), where the icon must survive the rewrite too.
  const label = btn.querySelector('.hdr-label, .btn-label');
  if (label) label.textContent = text;
  else btn.textContent = text;
}

// ── Theme ──────────────────────────────────────────────────────────────────────
// System, Light, Dark or Sunlight (#224) — the choice and its resolution are
// core.js's (themeStored, themeResolve), because state is built from them.
// The banner's 🌗 opens the four as a small dialog; toggleTheme() is the old
// light/dark flip, kept for the palette's quick switch.

const THEME_LABELS = { system: 'System', light: 'Light', dark: 'Dark', sunlight: 'Sunlight' };
const THEME_HINTS = {
  system:   'Light or dark, as this device is set — and changing when it does',
  light:    'Dark ink on light grounds',
  dark:     'Light ink on dark grounds, for a dim room or a long night',
  sunlight: 'Black on white with heavier lines on the map — for a screen read outdoors',
};

// What the page wears now, and everything that paints its own colours told
// it moved. `repaint: false` is the first render's, which has nothing drawn.
function applyTheme({ repaint = true } = {}) {
  const was = document.documentElement.getAttribute('data-theme');
  state.theme = themeResolve(state.themeChoice);
  document.documentElement.setAttribute('data-theme', state.theme);
  setHeaderLabel('btn-theme', THEME_LABELS[state.themeChoice]);
  const btn = document.getElementById('btn-theme');
  if (btn) {
    btn.title = `Theme: ${THEME_LABELS[state.themeChoice]}`
      + (state.themeChoice === 'system' ? ` — ${state.theme} now, as this device is set` : '')
      + '. Choose another.';
  }
  if (!repaint || was === state.theme) return;
  if (state.map) { refreshMapLayers(); MapDraw.render(); MapRivers.repaint(); MapRiverLines.repaint(); RiverCatchments.repaint(); }
  // The ARRO chart writes real colour values into its SVG rather than `var(…)`,
  // so that the PNG export has something to resolve. That is the trade: the
  // chart has to be told the palette moved.
  if (state.activeTab === 'arrodata' || state.activeTab === 'field') ArroData.repaint();
}

function setTheme(choice) {
  if (!THEME_CHOICES.includes(choice)) return;
  state.themeChoice = choice;
  try { localStorage.setItem('mn-theme', choice); } catch (_) {}
  applyTheme();
  const menu = document.getElementById('theme-pick');
  if (menu) announce(`Theme: ${THEME_LABELS[choice]}`);
}

function toggleTheme() {
  setTheme(state.theme === 'dark' ? 'light' : 'dark');
}

// The four, as radios: a pick applies at once and the dialog stays, so two
// can be compared on the page behind it; Escape or × when done.
function openThemeMenu() {
  Modal.open({
    title: 'Theme & layout',
    html: `
      <fieldset class="theme-pick" id="theme-pick">
        <legend class="sr-only">Theme</legend>
        ${THEME_CHOICES.map(c => `
        <label class="theme-opt">
          <input type="radio" name="mn-theme-pick" value="${c}"${state.themeChoice === c ? ' checked' : ''}
                 onchange="setTheme(this.value)">
          <span class="theme-opt-text"><strong>${THEME_LABELS[c]}</strong>
            <span class="small txt-muted">${esc(THEME_HINTS[c])}</span></span>
        </label>`).join('')}
      </fieldset>
      ${typeof Looks !== 'undefined' ? Looks.pickerHtml() : ''}
      ${viewsPickHtml()}`,
  });
  const on = document.querySelector('#theme-pick input:checked');
  if (on) on.focus();
}

// What the bar on the left lists — the Views tab's question, asked here
// beside the theme and the look, since it is the same kind of choice
// (November 2026: 🎛️ Views left the bar; core.js, `bar: false`). The views
// themselves are picked and made on that tab; this says which is on and
// opens it.
function viewsPickHtml() {
  if (typeof NavViews === 'undefined' || !NavViews.current) return '';
  const v = NavViews.current();
  return `
      <fieldset class="theme-pick theme-views" id="theme-views">
        <legend>What the bar lists</legend>
        <p class="small txt-muted">Now: <strong>${esc(v.icon)} ${esc(v.name)}</strong>${v.about ? ` — ${esc(v.about)}` : ''}</p>
        <button type="button" class="pill" onclick="Modal.close(); switchTab('views')">
          <span aria-hidden="true">🎛️</span> Choose or make a view…</button>
      </fieldset>`;
}

// Sunlight draws the map's lines heavier: a 1.5 px radio path is a hairline on
// a phone in the sun. One factor, read where the widths are set.
function mapStrokeScale() {
  return state.theme === 'sunlight' ? 1.6 : 1;
}

// ── File loading ───────────────────────────────────────────────────────────────

const GITHUB_RAW_URL = 'https://raw.githubusercontent.com/cdomotor-g/MegaNet/main/stations.json';

// Where a station list can come from, worst-to-best-understood. The label is
// what the operator reads in the header and on the Radio Mobile Files tab; being able to
// answer "is this the database or a file?" at a glance is the whole point.
const SOURCE_LABELS = {
  api:     'the datastore',
  bundled: 'stations.json (this site)',
  github:  'stations.json (GitHub)',
  file:    'a file on this device',
};

function onFileLoad(input) {
  const f = input.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = e => {
    try {
      loadJson(e.target.result, { kind: 'file', detail: f.name });
    } catch (err) {
      Toast.failed(`Could not load ${f.name}: ${err.message}`);
    }
  };
  reader.readAsText(f);
  input.value = '';
}

// Returns true when the load succeeded. `announce` is what separates a button
// press — where silence would be baffling — from a step in the automatic
// fallback chain, where a message for each source that did not answer would be
// three failures said before the app has drawn anything; the loading card says
// those (#212). (The flag shadows announce() in here, which is why the toast
// says it rather than a call to it.)
async function loadFromUrl(url, { kind = 'github', announce = true } = {}) {
  const btn = document.getElementById('btn-load-gh');
  if (announce && btn) btn.disabled = true;
  if (announce) setHeaderLabel('btn-load-gh', 'Loading…');
  loadStep(kind);
  const t0 = _dbClock();
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await readLoadText(res, kind);
    applyStationDoc(text, { kind, ms: Math.round(_dbClock() - t0), kept: res.headers.get('X-FloodNet-Offline') });
  } catch (err) {
    if (announce) Toast.failed(`Could not load ${SOURCE_LABELS[kind] || url}: ${err && err.message || err}`);
    state.loadError = `${SOURCE_LABELS[kind] || url}: ${err && err.message || err}`;
    loadFailed(kind, err);
    return false;
  } finally {
    if (announce && btn) btn.disabled = false;
    if (announce) setHeaderLabel('btn-load-gh', 'Load from GitHub');
  }
  // Outside the catch on purpose: the data has landed, so this call succeeded.
  // A failure in here is a rendering bug and belongs in the console as one.
  renderAfterLoad();
  return true;
}

function loadFromGitHub() {
  loadFromUrl(GITHUB_RAW_URL, { kind: 'github' });
}

// The station list out of Postgres, assembled by meganet.stations_doc() into the
// exact document this app has always parsed — see db/migrations/0002_stations.sql
// and tools/check_stations_doc.py, which is what makes "exact" a checked claim
// rather than a hopeful one. Nothing downstream of loadJson() knows the
// difference, which is the design: the API returns the file's shape, so the
// other ~17,000 lines never had to care.
//
// It is an RPC rather than a select on the view because PostgREST returns a
// scalar function's result as the response body itself. Selecting the view would
// wrap it as {"doc": …} and cost a 2.3 MB parse-and-restringify in the browser
// purely to unwrap it.
//
// Compression is not negotiated here on purpose: Accept-Encoding is a forbidden
// header name, so fetch() will not let this code set it. Every browser sends it
// anyway and PostgREST honours it, so the document arrives gzipped without
// anyone asking — roughly 2.3 MB becoming a few hundred KB.
// The station document as the load chain asks each source for it — one
// place, because sw.js keeps a copy under the address it was asked at, and
// pwa.js asks again through the worker to have one kept (#213): the request
// it makes has to be the request the chain will make with no signal.
function stationDocRequest(kind) {
  if (kind === 'api') {
    return [`${DB_URL}/rpc/stations_doc`, {
      headers: {
        apikey: DB_ANON_KEY,
        'Accept-Profile': DB_SCHEMA,
        Accept: 'application/json',
      },
      cache: 'no-store',
    }];
  }
  return [kind === 'github' ? GITHUB_RAW_URL : 'stations.json', {}];
}

// How long the opening load waits for the datastore's whole answer before it
// draws the copy this device kept of it last time (sw.js keeps one on every
// answer). The list is most of a megabyte and the datastore takes two or three
// seconds to put it together, so on a good line it is in well inside this; on
// a laptop sharing its line with a Teams call, or a phone on one bar, it can
// be half a minute, and that was half a minute of nothing on any tab that
// needs the stations. The copy is said to be one, and how old (the header),
// the download carries on, and what it brings is used as below.
const LIST_SLOW_MS = 8000;

async function loadFromApi({ announce = true } = {}) {
  loadStep('api');
  const t0 = _dbClock();
  // Only in the opening chain, and only where a copy can have been kept.
  const early = { drawn: null, settled: false, timer: null };
  if (state.load && state.load.busy && typeof Pwa !== 'undefined' && Pwa.keptList) {
    early.timer = setTimeout(async () => {
      const k = await Pwa.keptList('api');
      if (!k || early.settled || state.data) return;
      try {
        applyStationDoc(k.text, { kind: 'api', kept: k.kept, slow: true });
      } catch (_) { return; }            // a copy that does not parse is no copy
      early.drawn = k;
      renderAfterLoad();
    }, LIST_SLOW_MS);
  }
  try {
    const res = await fetch(...stationDocRequest('api'));
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const body = await res.json();
        if (body && body.message) detail = body.message;
      } catch (_) { /* not JSON; the status line stands */ }
      throw new Error(detail);
    }
    const text = await readLoadText(res, 'api');
    early.settled = true;
    clearTimeout(early.timer);
    const source = { kind: 'api', ms: Math.round(_dbClock() - t0), kept: res.headers.get('X-FloodNet-Offline') };
    // The kept copy is on screen: the answer replaces only its label when it
    // is the same list, and is offered — never swapped in under somebody's
    // pointer, filters and open card — when it is not.
    if (early.drawn && state.dataSource && state.dataSource.slow) {
      if (text === early.drawn.text) {
        state.dataSource = stationDocSource(state.data, source);
        state.loadError = null;
        updateHeaderStats();
      } else {
        state.newerList = { text, source };
        updateHeaderStats();
        Toast.note('A newer station list has arrived — Use the newer list, beside the station count, puts it on screen.');
      }
      return true;
    }
    applyStationDoc(text, source);
  } catch (err) {
    early.settled = true;
    clearTimeout(early.timer);
    // Same rejection for DNS failure, CORS refusal, no network, and a project
    // that is down — the browser deliberately does not distinguish
    // them. Record what is known and let the caller fall back.
    state.loadError = `the datastore: ${err && err.message || err}`;
    // …unless the kept copy is already on screen, which is what the worker
    // would have answered with anyway: it stays, now said to be there because
    // the datastore did not answer rather than because it was slow.
    if (early.drawn && state.dataSource && state.dataSource.slow) {
      state.dataSource.slow = false;
      updateHeaderStats();
      return true;
    }
    if (announce) Toast.failed(`Could not load from the datastore: ${err && err.message || err}`);
    loadFailed('api', err);
    return false;
  }
  renderAfterLoad();
  return true;
}

// Use the newer list, beside the station count: the datastore's answer that
// arrived after the kept copy was drawn, put on screen when somebody asks.
function useNewerList() {
  const n = state.newerList;
  if (!n) return;
  state.newerList = null;
  loadJson(n.text, n.source);
  announce(`Station list updated — ${state.data.stations.length} stations`);
}

// The datastore first, then the file — in that order, and saying which one won.
//
// The fallback is not defensive padding. Supabase's Pro plan, which the project
// is on, does not pause it after a week idle the way the free tier did, but an
// outage or a maintenance window still *fails* the read rather than slowing it
// down. Falling back to the committed stations.json turns that from "no data"
// into "yesterday's data" — which is only acceptable because the header then
// says so rather than letting a stale file pass for the database.
//
// Each step says so as it happens (#212): until a list lands, a data tab shows
// which source is being asked and how far through it is, and if none answers,
// what was tried and why each failed — never "No data loaded" while data is on
// its way.
async function autoLoad() {
  state.load = { busy: true, kind: null, got: 0, total: null, about: null, tried: [], retry: false };
  updateHeaderStats();
  const ok = await loadFromApi({ announce: false })
    // The copy committed next to the app. Same file as GitHub raw, one less
    // hop, and it is what this app loaded from before there was a datastore.
    // No such thing over file://, where there is no server to ask.
    || (location.protocol !== 'file:'
        && await loadFromUrl('stations.json', { kind: 'bundled', announce: false }))
    || await loadFromUrl(GITHUB_RAW_URL, { kind: 'github', announce: false });
  loadFinished(ok);
}

// ── The first load, said as it happens (#212) ────────────────────────────────
//
// Until autoLoad() lands a list, every data tab is drawn from state.load: the
// source being asked, how much of it has arrived, and the sources that have
// already failed. The steps below are no-ops outside the automatic chain — a
// button press has its own way of saying what happened.

// The source being asked, as the card says it.
const LOAD_ASKING = {
  api:     'the datastore',
  bundled: 'the copy of stations.json on this site',
  github:  'the copy of stations.json on GitHub',
};

function loadStep(kind) {
  const ld = state.load;
  if (!ld || !ld.busy) return;
  ld.kind = kind;
  ld.got = 0;
  ld.total = null;
  ld.about = null;
  paintLoad();
}

function loadFailed(kind, err) {
  const ld = state.load;
  if (!ld || !ld.busy) return;
  ld.tried.push({ kind, error: String((err && err.message) || err) });
  paintLoad();
}

// The body, read as it arrives so the card can say how far through it is.
//
// A size is only believed when the bytes it counts are the bytes being read.
// A compressed response's Content-Length is the compressed size while the
// stream hands over the expanded one — and a cross-origin response hides
// whether it is compressed at all — so the exact size is taken only from a
// same-origin answer that says it is not encoded. Failing that, the size this
// source had last time on this device stands in as an "about", and a count
// that runs past it drops back to saying how much has arrived.
async function readLoadText(res, kind) {
  const ld = state.load;
  if (!(ld && ld.busy && ld.kind === kind) || !res.body || typeof res.body.getReader !== 'function'
      || typeof TextDecoder === 'undefined') {
    return res.text();
  }
  const len = Number(res.headers.get('Content-Length')) || 0;
  const exact = res.type === 'basic' && len > 0 && !res.headers.get('Content-Encoding') ? len : null;
  const sizeKey = `mn-load-bytes-${kind}`;
  let about = null;
  try { about = Number(localStorage.getItem(sizeKey)) || null; } catch (_) {}
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.byteLength;
    parts.push(decoder.decode(value, { stream: true }));
    ld.got = got;
    ld.total = exact && got <= exact ? exact : null;
    ld.about = !ld.total && about && got <= about ? about : null;
    paintLoad();
  }
  parts.push(decoder.decode());
  try { localStorage.setItem(sizeKey, String(got)); } catch (_) {}
  return parts.join('');
}

// The chain is over: either a list landed (and was drawn on the way), or
// nothing answered and the card turns into one that says so.
//
// What a screen reader is told keeps to the live region's first rule (core.js,
// announce): the list arriving by itself is not news, so a load that works
// says nothing; a load that fails says so once, because the page it leaves is
// not the one that was opened; and Try again, which somebody pressed, says how
// it went either way.
function loadFinished(ok) {
  const ld = state.load;
  if (!ld) return;
  ld.busy = false;
  if (ok) {
    if (ld.retry && state.data) announce(`Station list loaded — ${state.data.stations.length} stations`);
    return;
  }
  // A list loaded by hand while the chain was failing is still a list.
  if (state.data) return;
  updateHeaderStats();
  // Only the card is redrawn: a tab that needs no station list (the Serial
  // Monitor with a radio on it) is not torn down to say that one did not come.
  if (document.getElementById('load-card')) renderMain();
  announce('The station list could not be loaded — every source failed. Try again, or load a file.');
}

// The failure card's ↻ Try again: the whole chain, from the datastore.
function retryLoad() {
  if (state.data || (state.load && state.load.busy)) return;
  autoLoad();
  state.load.retry = true;
  renderMain();
}

// Repaints the card's words and bar in place, and the logo's fill, once a
// frame at most — the body arrives in hundreds of chunks.
let loadPaintQueued = false;
function paintLoad() {
  if (loadPaintQueued) return;
  loadPaintQueued = true;
  const run = () => {
    loadPaintQueued = false;
    const body = document.getElementById('load-body');
    if (!body || state.data || !state.load || !state.load.busy) return;
    body.innerHTML = loadCardInner();
    const logo = document.getElementById('load-logo');
    if (logo) logo.style.setProperty('--p', loadFraction().toFixed(3));
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 16);
}

const _mb = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`;

// How much of the list has arrived, 0..1; 0 while its size is not known.
function loadFraction() {
  const ld = state.load;
  const size = ld && (ld.total || ld.about);
  return size ? Math.min(1, ld.got / size) : 0;
}

// The detailed logo heading the loading card: it fills from pale to vivid as
// the list arrives (--p, kept by paintLoad), breathes while it waits, and a
// green pulse races through the mesh — out of the node nearest the gauge,
// along every link, each node flaring as the pulse reaches it. Drawn once,
// outside the part paintLoad repaints, so the animation is never restarted
// mid-download. Each node is [x %, y %, size %] in icon-512.png; each link a
// pair of nodes, with a control point where the line in the picture bends (the
// bottom link, and the rim from the top node round to the right).
const LOAD_LOGO_NODES = [
  [77.1, 14.4, 4.7], [57.4, 17.0, 2.7], [67.6, 26.6, 3.7], [92.0, 32.4, 6.1],
  [75.1, 42.4, 5.9], [61.5, 42.9, 2.7], [97.9, 46.0, 2.7], [85.7, 54.0, 2.7],
  [71.2, 61.0, 2.7], [92.8, 63.4, 5.9], [82.4, 75.4, 3.7], [68.8, 81.5, 2.8]
];
const LOAD_LOGO_LINKS = [
  [0, 1], [0, 2], [1, 2], [2, 5], [2, 4], [4, 5], [3, 4], [3, 6], [3, 7], [4, 7],
  [4, 8], [7, 8], [7, 9], [8, 9], [6, 9], [8, 10], [9, 10], [10, 11, 74.9, 76.9],
  [0, 3, 86.1, 22.1]
];
const LOAD_LOGO_SOURCE = 5;   // the node beside the gauge
// How fast the pulse runs, in % of the logo a second. ll-shoot (styles.css)
// moves each link's dash 230 % in its 2.4 s cycle, so the two agree only
// while this is 230 / 2.4.
const LOAD_LOGO_SPEED = 230 / 2.4;
function loadLogoHtml() {
  // When the pulse reaches each node: the shortest way to it along the links.
  const N = LOAD_LOGO_NODES;
  const far = (a, b) => Math.hypot(N[a][0] - N[b][0], N[a][1] - N[b][1]);
  const at = N.map((_, i) => i === LOAD_LOGO_SOURCE ? 0 : Infinity);
  const left = new Set(N.keys());
  while (left.size) {
    let u = -1;
    for (const i of left) if (u < 0 || at[i] < at[u]) u = i;
    left.delete(u);
    for (const [a, b] of LOAD_LOGO_LINKS) {
      const v = a === u ? b : b === u ? a : -1;
      if (v >= 0) at[v] = Math.min(at[v], at[u] + far(u, v));
    }
  }
  const sec = d => `${(d / LOAD_LOGO_SPEED).toFixed(3)}s`;
  // Each link carries its pulse once, from whichever end it reaches first.
  const links = LOAD_LOGO_LINKS.map(([a, b, cx, cy]) => {
    if (at[b] < at[a]) [a, b] = [b, a];
    const d = `M${N[a][0]} ${N[a][1]} ${cx == null ? 'L' : `Q${cx} ${cy} `}${N[b][0]} ${N[b][1]}`;
    return `<path class="ll-trail" d="${d}" style="--d:${sec(at[a])}"/><path class="ll-spark" d="${d}" style="--d:${sec(at[a])}"/>`;
  }).join('');
  const nodes = N.map(([x, y, s], i) =>
    `<i style="--x:${x}%;--y:${y}%;--s:${s}%;--d:${sec(at[i])}"></i>`).join('');
  return `<div class="load-logo" id="load-logo" aria-hidden="true" style="--p:${loadFraction().toFixed(3)}">
        <img class="ll-pale" src="assets/icon-512.png" alt="">
        <div class="ll-fill"><img class="ll-vivid" src="assets/icon-512.png" alt=""></div>
        <span class="ll-sheen"></span>
        <svg class="ll-mesh" viewBox="0 0 100 100">${links}</svg>${nodes}
      </div>`;
}

// What the loading card says: the source, the bar, the count, and what has
// already failed. Before autoLoad() has started — the first render comes a
// moment before it — it says it is starting.
function loadCardInner() {
  const ld = state.load || { kind: null, got: 0, total: null, about: null, tried: [] };
  const asking = LOAD_ASKING[ld.kind] || ld.kind;
  const step = !ld.kind ? 'Starting…'
    : ld.tried.length ? `Trying ${asking} instead…` : `Asking ${asking}…`;
  const size = ld.total || ld.about;
  const bar = size ? `value="${ld.got}" max="${size}"` : '';
  const count = !ld.got ? ''
    : ld.total ? `${_mb(ld.got)} of ${_mb(ld.total)}`
    : ld.about ? `${_mb(ld.got)} of about ${_mb(ld.about)}`
    : `${_mb(ld.got)} received`;
  return `
        <h2>Loading the station list…</h2>
        <p class="small" id="load-step">${esc(step)}</p>
        <progress class="load-bar" id="load-bar" ${bar} aria-label="Station list download"></progress>
        <p class="small txt-muted" id="load-got">${count ? esc(count) : '&nbsp;'}</p>
        ${loadTriedHtml(ld.tried)}`;
}

function loadTriedHtml(tried) {
  if (!tried || !tried.length) return '';
  return `<ul class="load-tried small">${tried.map(t =>
    `<li><span class="txt-bad" aria-hidden="true">✗</span> ${esc(SOURCE_LABELS[t.kind] || t.kind)} — <span class="txt-muted">${esc(t.error)}</span></li>`).join('')}</ul>`;
}

// Loading and drawing are deliberately two functions, and the seam between them
// is where "did this work?" gets decided.
//
// Everything here can fail only because the *document* is bad. Drawing it is a
// separate step that can fail for its own reasons — a tab with a bug in it, a
// map library that did not load — and those must not be reported as the source
// having failed. Folded together, a render that threw would send the loader down
// its fallback chain: replacing the database's data with an older file, blaming
// the datastore for a fault in the browser, and then throwing again on the way
// back out. The data being in hand is the success condition.
// Where the loaded list came from, as the header says it.
function stationDocSource(data, source) {
  return {
    kind:  (source && source.kind) || 'file',
    detail: source && source.detail,
    ms:    source && source.ms,
    at:    new Date(),
    // The document's own date, which is the one that answers "how old is this
    // data?" — as opposed to `at`, which only says when it was fetched. A file
    // from GitHub is fresh and its contents may be a month old.
    dated: (data && data.meta && data.meta.updated) || null,
    // With no signal, sw.js answers with the copy it kept and says when it
    // kept it (#213): never passed off as current — the header says it is a
    // saved copy, and how old.
    kept: keptDate(source && source.kept),
    // …and the opening load draws that copy itself when the datastore is slow
    // to answer (loadFromApi), saying so, while the answer is still coming.
    slow: !!(source && source.slow),
  };
}

function applyStationDoc(text, source) {
  const data = JSON.parse(text);
  if (!Array.isArray(data.stations)) throw new Error('Missing "stations" array');
  state.data       = data;
  state.dataSource = stationDocSource(data, source);
  // A newer list waiting to be used is about the list this one replaces.
  state.newerList  = null;
  // Cleared on success: whatever failed on the way to here has been superseded
  // by something that worked, and a stale error under a good load reads as a
  // current problem.
  if (source && source.kind === 'api') state.loadError = null;
  state.memBytes.stationsJson = text.length;
  state.exportNets = null;
  state.filterOpts  = null;         // option lists and the search corpus are
  state.searchIdx   = null;         // both derived from the file
  state.repeaterIdx = null;         // so is the cached repeater-only subset
  state.passRelIdx  = null;         // and so is the pass-range relation
  state.backboneIdx = null;         // and the repeater backbone pairs built on it
  state.delayPlans  = null;         // and the delay plans that walk those pairs
  state.blastIdx    = null;         // and the blast-radius analysis on top of both
  NetworkView.invalidate();         // every node in the graph was a row in the old file
  resetStationFilters();
  state.selectedId = null;
  state.mapSelection.clear();       // the picked ids belonged to the old file
}

// Draw whatever was just loaded. Kept separate from applyStationDoc() — see the
// note there — and called after it in every path.
function renderAfterLoad() {
  updateHeaderStats();
  MemMeter.render();
  renderTabs();
  renderMain();
  // The station and the view a link named, now that there are stations to put
  // them on the map with (route.js, #211).
  if (typeof Route !== 'undefined') Route.afterLoad();
  // SoRT's request for a station's benchmarks finds its station in the list
  // now there is one (sort-benchmarks.js).
  if (typeof SortBenchmarks !== 'undefined') SortBenchmarks.afterLoad();
}

// Parse-and-draw, as it always was. onFileLoad() and anything outside this file
// still get one call that does the whole job.
function loadJson(text, source) {
  applyStationDoc(text, source);
  renderAfterLoad();
}

function updateHeaderStats() {
  const el = document.getElementById('hdr-stats');
  if (!el) return;
  // Before a list has landed, the line says which of the two it is (#212): on
  // its way, or not coming — on every tab, the ones that need no list included.
  if (!state.data) {
    const failed = !!(state.load && !state.load.busy);
    el.textContent = failed ? 'Station list not loaded' : 'Loading stations…';
    el.title = failed ? 'Every source failed — the Stations tab says what was tried, with Try again' : '';
    return;
  }
  const s = state.data.stations;
  const src = state.dataSource;
  // The source rides along with the counts because this line is on screen on
  // every tab. "3174 stations · 88 repeaters" is identical whether it came from
  // the database or from a file committed a month ago, and telling those apart
  // should not require opening a tab and pressing a button.
  const from = !src ? ''
    : src.kept ? ` · saved copy${src.kept instanceof Date ? `, ${keptAge(src.kept)} old` : ''} — ${keptWhy(src.kind, src.slow)}`
    : ` · from ${SOURCE_LABELS[src.kind] || src.kind}`;
  el.textContent =
    `${s.length} stations · ${s.filter(x => x.roles.includes('repeater')).length} repeaters${from}`;
  el.title = src ? dataSourceSummary() : '';
  // The datastore's answer, arrived after the kept copy was drawn and not the
  // same list (loadFromApi): first on the line, where a narrow header that
  // cuts the line short does not cut it off.
  if (state.newerList) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'hdr-newer';
    b.textContent = 'Use the newer list';
    b.title = 'The datastore\'s current station list arrived after the saved copy on screen was drawn, and it is not the same. '
      + 'Press to put it on screen: the tab is drawn again from it.';
    b.addEventListener('click', useNewerList);
    el.prepend(b, ' · ');
  }
}

// One line of plain English about the loaded document: where it came from, when
// it was fetched, and the date the data itself carries. That last one is the
// number that matters — a file fetched a second ago can hold month-old data.
// The time sw.js kept a copy, from its header — or true for a copy whose
// time it did not record; null for a list that came from the network.
function keptDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? true : d;
}

// Why the kept copy is the one showing: no signal at all, or — with one — the
// source it stands in for not answering. A datastore that is down fails a request
// exactly as no network does, and sw.js cannot tell the two apart; the page
// can say which, so "no signal" is never said with a signal.
const KEPT_SOURCE = { api: 'the datastore', bundled: 'this site', github: 'GitHub' };
function keptWhy(kind, slow) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'no signal';
  // Drawn by the page itself while the answer is still coming (loadFromApi).
  if (slow) return `${KEPT_SOURCE[kind] || 'its source'} is slow to answer; the current list is on its way`;
  return `no answer from ${KEPT_SOURCE[kind] || 'its source'}`;
}

// "40 minutes", "5 hours", "3 days" — how old a kept copy is, said plainly.
function keptAge(d) {
  const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} hour${hrs === 1 ? '' : 's'}`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

function dataSourceSummary() {
  const src = state.dataSource;
  if (!src) return 'Nothing loaded yet.';
  const bits = src.kept
    ? [`A copy kept on this device${src.kept instanceof Date ? `, saved ${src.kept.toLocaleString()}` : ''}: ${SOURCE_LABELS[src.kind] || src.kind} ${
        src.slow ? 'is slow to answer, and the current list is still on its way' : 'could not be reached'}`]
    : [`Loaded from ${SOURCE_LABELS[src.kind] || src.kind}`];
  if (src.detail) bits.push(src.detail);
  if (src.ms != null) bits.push(`${src.ms} ms`);
  bits.push(`at ${src.at.toLocaleTimeString()}`);
  if (src.dated) bits.push(`data dated ${src.dated}`);
  return bits.join(' · ');
}

// ── Data helpers ───────────────────────────────────────────────────────────────

// Does the search box's text match this station? Names and station numbers
// match on any substring; a purely numeric query is also tried against the
// station's ALERT addresses, so an operator holding an id from a packet or an
// alarm can type it straight in instead of having to know the site name. Ids
// match from the start (6128 → 6128, 61 → 6128) — a mid-number substring match
// would pull in unrelated addresses that merely share a digit run.
function stationMatchesQuery(s, q) {
  if (!q) return true;
  if (s.name.toLowerCase().includes(q)) return true;
  if ((s.station_number || '').toLowerCase().includes(q)) return true;
  if (/^\d+$/.test(q) && stationAlertIds(s).some(id => String(id).startsWith(q))) return true;
  return false;
}

// ── ALERT address ranges in the search box ───────────────────────────────────
// A repeater's pass ranges are written `4021-4025`, the Pass Ranges tab prints
// them that way, and the station editor's pass-range box takes them that way
// (core.js: parseRangeLines). It is also how the question arrives — "everything
// in the block we re-addressed", "the window this repeater carries" — and until
// now the box was the one place in the app that could not hear it: `4021-4025`
// is no station's name, so it matched nothing at all and the window had to be
// expanded into five addresses by hand. Three windows meant sixteen.
//
// So a term shaped <digits><dash><digits> is a window over ALERT addresses, and
// every station carrying an address inside it is a match. Windows sit alongside
// everything the box already takes rather than replacing any of it: names,
// station numbers, bare addresses and windows can be pasted together in any
// mixture and any number, separated by anything on the list below, and a station
// answering any one of them is in.
//
// The dash is a hyphen, an en or em dash — a range pasted back out of the Pass
// Ranges tab carries an en dash, and a document that autocorrected it an em one
// — or `..`. Everything parseRangeLines accepts, this accepts. No station name
// and no station number in the file has digits either side of a dash, so nothing
// that used to be searched as text is read as a window now.
const ID_RANGE_RE = /^(\d{1,9})\s*(?:-|\u2013|\u2014|\.\.)\s*(\d{1,9})$/;

// One term as [low, high], or null if it is not a window. Written backwards is
// still a window: "4025-4021" is a typo with one obvious reading, and the
// alternative is a term that silently matches nothing.
function parseIdRange(term) {
  const m = ID_RANGE_RE.exec(String(term ?? '').trim());
  if (!m) return null;
  const a = Number(m[1]), b = Number(m[2]);
  return a <= b ? [a, b] : [b, a];
}

// The search box takes a list, not just one term: an operator watching a
// telemetry log copies the addresses coming in, pastes the lot straight into
// the box and sees where those sites are. Commas, semicolons, pipes, tabs and
// new lines all separate, so a spreadsheet column, a CSV row and a log excerpt
// all work as pasted. A run of bare numbers separated by spaces splits too —
// "6128 6129" is two addresses, while "Mt Stuart" is one name, so spaces only
// separate when every piece is a number, or a window (above): "4021-4025
// 4036-4042" is two windows, and "Mt Stuart" is still one name. Terms are
// matched with OR: a station answering any one of them is in.
function parseSearchTerms(text) {
  const terms = [];
  String(text || '').split(/[,;|\t\r\n]+/).forEach(chunk => {
    const term  = chunk.trim();
    if (!term) return;
    const parts = term.split(/\s+/);
    if (parts.length > 1 && parts.every(p => /^\d+$/.test(p) || ID_RANGE_RE.test(p))) terms.push(...parts);
    else terms.push(term);
  });
  return [...new Set(terms.map(t => t.toLowerCase()))];
}

// ── The other ways the same site gets written down (#182) ────────────────────
// "Alligator Ck" and "Alligator Creek" are one place, and which of the two is
// in stations.json is a fact about whoever typed the row rather than about the
// site. This file carries 243 names spelt `Ck` and 218 spelt `Creek`, 196 `Rd`
// against 63 `Road`, 117 `Mt` against 60 `Mount` — so a search that reads them
// as different strings answers with about half of what was asked for, silently,
// and the only clue the operator gets is a count that looks plausible.
//
// So a term's words are expanded through this table before matching. Each group
// is one word and every way this file (or an operator) writes it. Grouped
// rather than keyed, because the relation is symmetric — either spelling has to
// find both — and because one abbreviation can sit in two groups: `St` is
// Street 70 times here and Saint eight, and both readings are wanted.
//
// The table is short and checked rather than long and plausible. Every group was
// counted against the 3,174 names in this file: seventeen of the twenty-five
// have *both* spellings on file and are the ones doing the work, and the other
// eight have one spelling and an abbreviation an operator may well type for it
// (nobody has written `Jct` or `Sth` here yet — somebody will). None was put in
// on the strength of being a plausible abbreviation alone.
//
// Two candidates were dropped because the file said they meant something else,
// and both would have been silent about it:
//
//   `HW`   is *headwater*, not highway. All 17 uses sit on a dam or a weir —
//          "Cania Dam HW", "Teddington Weir HW" — and mapping it to Highway
//          would have quietly answered a search for one with the other.
//          `Hwy` is a separate entry and is genuinely highway.
//   `AL` / `TM` are the ALERT and telemetry suffixes, on 1,362 and 239 names.
//          They say what kind of station it is, not what the place is called,
//          and the role and network tick boxes already ask that question
//          properly. Expanding `al` to `alert` would put 1,362 stations behind
//          a word somebody typed meaning one of the 17 spelt "Alert".
//
// `D/S` and `U/S` are downstream and upstream, and they are *phrases*: this
// table maps one word onto another and has no way to say "these two tokens mean
// that one". A search for "downstream" still finds only the two names that
// spell it out. Worth knowing before assuming the table covers everything.
const NAME_ABBREV = [
  ['creek',     'ck', 'crk', 'cr'],
  ['river',     'riv', 'rvr'],
  ['mount',     'mt'],
  ['mountain',  'mtn'],
  ['road',      'rd'],
  ['street',    'st'],
  ['saint',     'st'],
  ['bridge',    'br', 'bge'],
  ['crossing',  'xing'],
  ['station',   'stn', 'sta'],
  ['reservoir', 'res', 'resr'],
  ['junction',  'jct', 'jctn'],
  ['park',      'pk'],
  ['lane',      'ln'],
  ['drive',     'dr', 'dv'],
  ['avenue',    'ave', 'av'],
  ['parade',    'pde'],
  ['terrace',   'tce'],
  ['highway',   'hwy'],
  ['heights',   'hts'],
  ['island',    'isl'],
  ['lagoon',    'lgn'],
  ['point',     'pt'],
  ['north',     'nth'],
  ['south',     'sth'],
];

// One word to every way of writing it, itself included — null when the word is
// in no group, which is nearly every word an operator types and is the answer
// that keeps this cheap. Built on first use rather than at load: this file
// declares and does not run (test/toplevel.mjs).
let _abbrevIdx = null;
function abbrevExpansions(word) {
  if (!_abbrevIdx) {
    _abbrevIdx = new Map();
    for (const group of NAME_ABBREV) {
      for (const w of group) {
        const set = _abbrevIdx.get(w) || new Set();
        group.forEach(x => set.add(x));
        _abbrevIdx.set(w, set);
      }
    }
  }
  const set = _abbrevIdx.get(word);
  return set ? [...set] : null;
}

const RE_META = /[.*+?^${}()|[\]\\]/g;
function escapeRe(s) { return String(s).replace(RE_META, '\\$&'); }

// A term as a pattern that also finds the other spellings of its words — or
// null when the plain substring pass already covers everything this could add,
// which is the case for every number and every single ordinary word.
//
// It does two things beyond the table, and both are the difference between a
// rule that helps and one that surprises.
//
// **An expanded word is matched whole.** `ck` finds "Alligator Ck" and not
// "Buckley", because `Ck` only means Creek when it *is* the word. The plain
// substring pass runs first and unchanged, so "Buckley" still answers to `ck`
// exactly as it did — nothing that matched before stops matching, and this only
// ever adds rows.
//
// **The gaps between words match any run of punctuation.** So "beerburrum
// woodford rd" finds "Beerburrum-Woodford Rd", and "mt. stuart" — which found
// nothing at all before — finds "Mt Stuart". That is why a multi-word term gets
// a pattern even when none of its words is in the table.
//
// The last word is left open-ended when it is not an abbreviation, because
// somebody is typing: "mt stu" has to find Mount Stuart before they have
// finished the word, the way the substring pass always has.
let _abbrevRe = new Map();
function termExpansionRe(term) {
  if (_abbrevRe.has(term)) return _abbrevRe.get(term);
  // Bounded. A pasted telemetry log is hundreds of distinct terms and every one
  // of them would otherwise be remembered for the life of the page.
  if (_abbrevRe.size > 400) _abbrevRe = new Map();
  const words = String(term).split(/[^a-z0-9]+/).filter(Boolean);
  let expanded = false;
  const parts = words.map(w => {
    const alts = abbrevExpansions(w);
    if (!alts) return escapeRe(w);
    expanded = true;
    return `\\b(?:${alts.map(escapeRe).join('|')})\\b`;
  });
  const src = (expanded || words.length > 1) ? parts.join('[^a-z0-9]+') : null;
  // Two copies of one pattern, because they are asked different questions:
  // `test` on a /g/ regex carries lastIndex from the call before it, and this
  // one is asked about three thousand stations in a row.
  const out = src ? { one: new RegExp(src), all: new RegExp(src, 'g') } : null;
  _abbrevRe.set(term, out);
  return out;
}

// Prepared form of the box's contents: the terms, the numeric ones on their
// own, and the windows parsed to bounds. Splitting and testing them per station
// per term is what made a 120-address paste take most of a second; this is done
// once per pass and memoised on the raw text, since a filter pass asks for the
// same string several times over (table, map, match note).
//
// A window leaves `terms` rather than sitting in both: "4021-4025" is not a run
// of characters anybody wants matched against a station name, and leaving it
// among the terms would have the highlighter looking for it there too.
let _searchPrep = { text: null, prep: null };
function prepareSearch(text) {
  const raw = String(text || '');
  if (_searchPrep.text !== raw) {
    const terms = [], ranges = [];
    // A leading zero is not part of any station number or ALERT address — they
    // are 4004, not 04004 — so "04004" reads as 4004 (a lone "0" stays).
    const seen = new Set();
    for (const t0 of parseSearchTerms(raw)) {
      const t = /^\d+$/.test(t0) ? t0.replace(/^0+(?=\d)/, '') : t0;
      if (seen.has(t)) continue;
      seen.add(t);
      const range = parseIdRange(t);
      if (range) ranges.push(range);
      else       terms.push(t);
    }
    // `res` is dense and index-aligned with `terms` — a term with nothing to
    // expand holds a null rather than being dropped, so unmatchedSearchTerms can
    // still ask "did *this* term find anything, any spelling".
    _searchPrep = { text: raw, prep: {
      terms, nums: terms.filter(t => /^\d+$/.test(t)), ranges,
      res: terms.map(termExpansionRe),
    } };
  }
  return _searchPrep.prep;
}

// ── Which fields an entry is pointed at ──────────────────────────────────────
// The box matched a term against the name, the station number and the ALERT
// addresses all at once, and could not be told not to. That is right for
// "6128" typed by somebody who does not know which of the three it is, and
// wrong for a pasted list: 491 is a station number, the start of an address and
// a run inside several names, so a column of addresses pasted in came back with
// stations that merely share a digit run — the "additional stations" nobody
// asked for.
//
// So an entry says what it is a list *of*. Three tick boxes, all three on by
// default, which is the behaviour above unchanged; untick two and the entry
// only looks where you say. Nothing here is a station property — these do not
// narrow the result the way the tick-box groups below do, they say how to read
// the text beside them.
const SEARCH_FIELDS = [
  { key: 'name',   label: 'Name',    hint: 'the station name' },
  { key: 'number', label: 'Stn #',   hint: 'the station number' },
  { key: 'alert',  label: 'AlertID', hint: 'the ALERT addresses' },
];

// What a two-argument stationMatchesSearch() means, and what the other two
// filter boxes built on this machinery (Pass Ranges, ARRO Launcher) get: one
// box, pointed at everything, exactly as before.
const SEARCH_ALL_FIELDS = { name: true, number: true, alert: true };

// One entry of the stack. The canonical shape — core.js's initial state is the
// same object written out, and is the only other place it appears.
function newSearchRow(text = '') {
  return { text, name: true, number: true, alert: true };
}

// The stack, never empty: an entry the operator can type into has to exist even
// when they have removed every other one, and a filter panel with no box at all
// is not a state anything should have to render.
function searchRows() {
  const f = state.filters;
  if (!Array.isArray(f.searches) || !f.searches.length) f.searches = [newSearchRow()];
  return f.searches;
}

function searchRowFields(row) {
  return { name: !!row.name, number: !!row.number, alert: !!row.alert };
}

// Is anything in the stack actually filtering? Text alone is not enough — an
// entry pointed at no field is inert (see prepareSearchStack).
function anySearchActive() {
  return activeSearchStack().length > 0;
}

// Prepared form of the whole stack: one entry per row, in row order, each with
// its terms, the fields it is pointed at, and whether it filters at all.
//
// Memoised on the stack itself rather than on one string, because every one of
// the callers below asks for the same stack several times per pass — the map
// layers, the table, the marks, the per-entry notes and the match note — and
// re-splitting three pasted lists five times over on every keystroke is the
// cost prepareSearch() was written to avoid in the first place.
//
// An entry with no field ticked is `pointed: false` and is skipped rather than
// matching nothing. That follows the rule the tick-box groups already use — an
// empty selection is no constraint, and it is `setGroupFilter(…, 'none')` that
// deliberately matches nothing — and it is the kinder reading of a mis-click:
// an untickable state that empties the whole table looks like a broken app.
// The entry says so under itself, so it is never silently ignored.
let _stackPrep = { sig: null, rows: null, active: null };
function prepareSearchStack() {
  const rows = searchRows();
  const sig  = JSON.stringify(rows);
  if (_stackPrep.sig !== sig) {
    const prepped = rows.map((row, i) => {
      const fields  = searchRowFields(row);
      const pointed = fields.name || fields.number || fields.alert;
      const prep    = prepareSearch(row.text);
      return {
        i, fields, pointed,
        // prepareSearch memoises one string at a time, so this is a copy rather
        // than the live object — the next row's parse would otherwise replace it.
        prep: { terms: prep.terms, nums: prep.nums, ranges: prep.ranges, res: prep.res },
        active: pointed && !!(prep.terms.length || prep.ranges.length),
      };
    });
    _stackPrep = { sig, rows: prepped, active: prepped.filter(e => e.active) };
  }
  return _stackPrep.rows;
}

// Only the entries that filter, held alongside the full stack rather than
// derived per station: computeFilteredStations asks this question once per
// station across 3,000+ of them, and a fresh array per station is a fresh array
// 3,000 times for an answer that cannot have changed between two of them.
function activeSearchStack() {
  prepareSearchStack();
  return _stackPrep.active;
}

// Any one term is enough — and a window is a term like any other. A station's
// ALERT addresses are derived once here, not once per numeric term or window —
// deriving them is the expensive part. `fields` says where to look; the default
// is everywhere, which is what a single box has always meant.
function stationMatchesSearch(s, prep, fields = SEARCH_ALL_FIELDS) {
  const { terms, nums, ranges, res } = prep;
  if (!terms.length && !ranges.length) return true;
  if (fields.name || fields.number) {
    const name = fields.name   ? s.name.toLowerCase() : '';
    const num  = fields.number ? (s.station_number || '').toLowerCase() : '';
    if (terms.some(t => name.includes(t) || num.includes(t))) return true;
    // Then the other spellings (termExpansionRe), and against the name only: a
    // station number is digits — all 3,156 of them in this file — so there is
    // no word in one for the table to have another spelling of.
    if (fields.name && res && res.some(r => r && r.one.test(name))) return true;
  }
  if (!fields.alert) return false;
  if (!nums.length && !ranges.length) return false;
  const ids = stationAlertIds(s);
  // A window is matched against the address as a number, not as text: it names
  // every address between its ends, and is a prefix of nothing.
  if (ranges.some(([low, high]) => ids.some(id => id >= low && id <= high))) return true;
  if (!nums.length) return false;
  const strs = ids.map(String);
  return nums.some(t => strs.some(id => id.startsWith(t)));
}

// The stack against one station. Entries combine the way the operator asked:
// `any` is the union — two lists looked up in one pass, which is what a second
// entry is usually for — and `all` is the intersection, which is how a name and
// an address window become one question ("the Boyne sites carrying 4021-4025").
// Inert entries are skipped in both modes, so an empty new entry never empties
// the table under an operator who is still typing into it.
function stationMatchesSearchStack(s, active, mode) {
  if (!active.length) return true;
  return mode === 'all'
    ? active.every(e => stationMatchesSearch(s, e.prep, e.fields))
    : active.some(e  => stationMatchesSearch(s, e.prep, e.fields));
}

// ── Marking where a search term landed ───────────────────────────────────────
// Which stations matched is only half the answer: a filter of "491" hits a
// station number, an ALERT address and a name three different ways, and the
// row on its own doesn't say which. The table marks the exact characters that
// matched, following stationMatchesSearch's rules to the letter — substring
// for names and station numbers, leading digits for ALERT addresses — so the
// highlight can never claim a match the filter didn't make.

// What the table is allowed to mark, gathered from the stack in the same shape
// the filter matched in. A term only marks the field its own entry was pointed
// at: an entry that says "these are ALERT addresses" must not put an amber run
// through a station name that happens to contain the same digits, or the
// highlight would be claiming a match the filter refused to make — which is the
// one promise this whole section is built on.
function searchMarks() {
  const out = { name: [], number: [], nums: [], ranges: [], nameRes: [] };
  for (const { prep, fields, active } of prepareSearchStack()) {
    if (!active) continue;
    // The patterns ride with the name terms and only with them, for the reason
    // stationMatchesSearch gives: they are a claim about words, and a station
    // number has none.
    if (fields.name)   { out.name.push(...prep.terms); out.nameRes.push(...prep.res.filter(Boolean)); }
    if (fields.number) out.number.push(...prep.terms);
    if (fields.alert)  { out.nums.push(...prep.nums); out.ranges.push(...prep.ranges); }
  }
  out.name   = [...new Set(out.name)];
  out.number = [...new Set(out.number)];
  out.nums   = [...new Set(out.nums)];
  return out;
}

// Every place a term occurs in an already-lowercased string, as merged
// [start, end) pairs. Overlapping terms ("61" and "6128") become one run
// rather than nested markup.
function searchHitRanges(lower, terms, res) {
  const spans = [];
  for (const t of terms) {
    if (!t) continue;
    for (let i = lower.indexOf(t); i !== -1; i = lower.indexOf(t, i + 1)) {
      spans.push([i, i + t.length]);
    }
  }
  // …and wherever the term's other spellings landed. `all` carries lastIndex
  // between calls, so it is rewound rather than trusted. Every alternative in
  // the pattern is at least one character, so the loop cannot stand still.
  for (const r of res || []) {
    if (!r) continue;
    r.all.lastIndex = 0;
    for (let m; (m = r.all.exec(lower));) spans.push([m.index, m.index + m[0].length]);
  }
  if (spans.length < 2) return spans;
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [spans[0]];
  for (let i = 1; i < spans.length; i++) {
    const last = merged[merged.length - 1];
    if (spans[i][0] <= last[1]) last[1] = Math.max(last[1], spans[i][1]);
    else merged.push(spans[i]);
  }
  return merged;
}

// HTML for a field with its matched runs wrapped in <mark>. Escaping happens
// per slice, so the markup can't be spoofed by a station name containing tags.
function markHits(text, terms, res) {
  const str = String(text ?? '');
  if (!str || !((terms && terms.length) || (res && res.length))) return esc(str);
  const spans = searchHitRanges(str.toLowerCase(), terms || [], res);
  if (!spans.length) return esc(str);
  let out = '', at = 0;
  for (const [a, b] of spans) {
    out += esc(str.slice(at, a)) + `<mark class="hit">${esc(str.slice(a, b))}</mark>`;
    at = b;
  }
  return out + esc(str.slice(at));
}

// ALERT addresses are matched from the start (6128 is found by "61", not by
// "12"), so only that leading run is marked — the longest one that matches.
// A window matched the address as a whole number rather than as a run of
// characters, so when one covers it the whole address is what gets marked;
// there is no leading run to point at, and pointing at part of it would claim
// a match that was never made.
function markAlertId(id, nums, ranges) {
  // An address is digits, but a loaded station file may say anything.
  const str = String(id);
  if (ranges && ranges.some(([low, high]) => Number(id) >= low && Number(id) <= high)) {
    return `<mark class="hit">${esc(str)}</mark>`;
  }
  let len = 0;
  for (const t of nums) if (t.length > len && str.startsWith(t)) len = t.length;
  return len ? `<mark class="hit">${esc(str.slice(0, len))}</mark>${esc(str.slice(len))}` : esc(str);
}

// Names, station numbers and ALERT addresses as flat strings, built once per
// load. Used to answer "did this pasted term match anything at all?" without
// re-deriving every station's sensor list once per term on every keystroke.
function searchCorpus() {
  if (state.searchIdx) return state.searchIdx;
  const names = [], numbers = [], idPrefixes = new Set(), ids = new Set();
  (state.data?.stations || []).forEach(s => {
    names.push(s.name.toLowerCase());
    if (s.station_number) numbers.push(String(s.station_number).toLowerCase());
    // Every prefix of every address, so "is any address starting with 61 on
    // file?" is one lookup instead of a scan — a pasted log is mostly ids that
    // are on file, and those then cost nothing to confirm. The addresses
    // themselves come along sorted, which is what a window is asked against:
    // no prefix answers "is anything between 4021 and 4025 on file?".
    stationAlertIds(s).forEach(id => {
      ids.add(id);
      const str = String(id);
      for (let i = 1; i <= str.length; i++) idPrefixes.add(str.slice(0, i));
    });
  });
  state.searchIdx = { names, numbers, idPrefixes, ids: [...ids].sort((a, b) => a - b) };
  return state.searchIdx;
}

// Every ALERT address on file inside a window, in order. Binary search for the
// low end rather than a scan: this is asked once per window on every keystroke,
// and again once per pass range per repeater on the Pass Ranges tab.
function alertIdsInRange(low, high) {
  const ids = searchCorpus().ids;
  let lo = 0, hi = ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ids[mid] < low) lo = mid + 1; else hi = mid;
  }
  const out = [];
  for (let i = lo; i < ids.length && ids[i] <= high; i++) out.push(ids[i]);
  return out;
}

// Which of one entry's terms are in no station on file? Pasting 40 ids off a
// log and being told 3 of them aren't in the database is the point of the
// exercise — a silently shorter list is not an answer. Asked per entry, and
// only where that entry is pointed: a term in a list of ALERT addresses that
// exists only as somebody's station number is *not* found, because the entry
// said what it was a list of. Mirrors the matching rules exactly — substring
// for a name or a station number, leading digits for an address, bounds for a
// window.
function unmatchedSearchTerms(prep, fields) {
  if (!state.data) return [];
  const { names, numbers, idPrefixes } = searchCorpus();
  // A term found only through the abbreviation table is found, and saying it is
  // "not in this database" would be the note contradicting the row count beside
  // it. So the same two passes the filter makes, in the same order.
  const missing = prep.terms.filter((t, i) => {
    const re = prep.res && prep.res[i];
    return !(fields.alert  && /^\d+$/.test(t) && idPrefixes.has(t)) &&
           !(fields.name   && names.some(n => n.includes(t))) &&
           !(fields.name   && re && names.some(n => re.one.test(n))) &&
           !(fields.number && numbers.some(n => n.includes(t)));
  });
  // A window holds no characters to look for — it is on file when some address
  // falls inside it, and empty when none does. "4021-4025 · not in this
  // database" is the useful thing to be told about a window naming a block
  // nobody has addressed yet, and an entry not pointed at AlertID cannot answer
  // for one at all. Reported in its normalised form, so a window written
  // backwards or with `..` is named the way the rest of the app writes it.
  for (const [low, high] of prep.ranges) {
    if (!fields.alert || !alertIdsInRange(low, high).length) missing.push(`${low}-${high}`);
  }
  return missing;
}

// The values a station offers to a grouped filter. A station with nothing
// recorded for the field answers with the FILTER_NONE bucket rather than an
// empty list, so "not recorded yet" is something the operator can tick, see a
// count for and deliberately exclude — instead of a silent disappearance.
function groupKeys(list) {
  return (Array.isArray(list) && list.length) ? list : [FILTER_NONE];
}

function stationRoleKeys(s)    { return groupKeys(s.roles); }
function stationNetworkKeys(s) { return groupKeys(s.radio_network_ids); }

function stationRegionKeys(s) {
  const regions = new Set();
  (s.catchment_ids || []).forEach(id => {
    const region = catchmentById(id)?.region;
    if (region) regions.add(region);
  });
  return regions.size ? [...regions] : [FILTER_NONE];
}

function stationSensorTypeKeys(s) {
  const types = new Set();
  stationSensors(s).forEach(se => { if (se && se.type) types.add(se.type); });
  return types.size ? [...types] : [FILTER_NONE];
}

// Whose station it is, as the station card's Owner row says it (stationOwner):
// each party of a joint owner, so "Bureau/Seqwater" is found under either, or
// the none-on-record bucket. Empty until the SLS — where nearly every owner
// comes from — has answered, which is not the same as none: the Owner block
// waits for it rather than offering 4,870 stations as having no owner.
function stationOwnerKeys(s) {
  return MapSymbols.ownerParties(s);
}

// The Gauge block's three questions, against the same answers the pins are
// drawn from (MapSymbols.kind), so "River height" is exactly the triangles,
// "Read by a person" exactly the grey pins and "Forecast location" exactly the
// solid pink outlines.
function gaugeMatches(f, s) {
  const k = MapSymbols.kind(s);
  if (f.measures) {
    const ok = f.measures === 'river'    ? k.river
             : f.measures === 'rain'     ? k.rain
             : f.measures === 'rainOnly' ? k.rain && !k.river
             :                             !k.river && !k.rain;
    if (!ok) return false;
  }
  if (f.readBy) {
    const ok = f.readBy === 'manual' ? k.manual
             : f.readBy === 'auto'   ? k.auto
             :                         !k.manual && !k.auto;
    if (!ok) return false;
  }
  if (f.slsRole) {
    const ok = f.slsRole === 'either' ? k.role === 'forecast' || k.role === 'information'
             : f.slsRole === 'listed' ? k.sls
             : f.slsRole === FILTER_NONE ? !k.sls
             :                            k.role === f.slsRole;
    if (!ok) return false;
  }
  return true;
}

// Does a station clear one grouped filter? An empty Set is the default and
// constrains nothing. `matchAll` is the sensor group's "must carry all of
// these" mode — otherwise any one ticked value is enough. FILTER_EMPTY is never
// among a station's keys, so a hand-emptied group matches nothing either way.
function groupMatches(set, keys, matchAll) {
  if (!set.size) return true;
  if (matchAll)  return [...set].every(v => keys.includes(v));
  return keys.some(k => set.has(k));
}

// A single-value filter ('' = any) against a field that may be blank; blank
// fields are only matched by the explicit FILTER_NONE option.
function valueMatches(want, value) {
  return !want || (value || FILTER_NONE) === want;
}

// filteredStations() is called several times per refresh (map layers, the
// table, the match-note chrome) — cheap to re-run once, wasteful across
// 3,000+ stations three times over. Cached against a signature of the
// filter selections themselves (not the stations), so the cache is only as
// large as what the operator has ticked, and stays correct across whichever
// function happens to mutate state.filters next.
let _filteredCache = null, _filteredCacheSig = null, _filteredCacheData = null;

// The owners and the Gauge block answer from the SLS as well as the file, so
// the file landing is a change of answer like any selection: it is in the
// signature, or a list filtered while it was on its way would stay filtered
// against what was known before it.
function filtersSignature(f) {
  return JSON.stringify([
    f.searches, f.searchMode,
    f.enabledOnly, f.sensorsAll, f.basin, f.lga, f.hasCoords, f.hasAlertId,
    [...f.roles].sort(), [...f.networks].sort(), [...f.regions].sort(),
    [...f.catchments].sort(), [...f.sensors].sort(),
    [...f.owners].sort(), f.measures, f.readBy, f.slsRole,
    typeof SLS !== 'undefined' && SLS.loaded(),
  ]);
}

function filteredStations() {
  if (!state.data) return [];
  const sig = filtersSignature(state.filters);
  if (_filteredCache && _filteredCacheData === state.data && _filteredCacheSig === sig) {
    return _filteredCache;
  }
  _filteredCache    = computeFilteredStations();
  _filteredCacheSig = sig;
  _filteredCacheData = state.data;
  return _filteredCache;
}

function computeFilteredStations() {
  const f = state.filters;
  const stack = activeSearchStack();
  return state.data.stations.filter(s => {
    if (f.enabledOnly && !s.enabled) return false;
    if (!stationMatchesSearchStack(s, stack, f.searchMode)) return false;
    // Each group is skipped outright when it isn't filtering — deriving a
    // station's regions or sensor types is not free across 3000+ stations on
    // every keystroke.
    if (f.roles.size      && !groupMatches(f.roles,      stationRoleKeys(s)))         return false;
    if (f.networks.size   && !groupMatches(f.networks,   stationNetworkKeys(s)))      return false;
    if (f.regions.size    && !groupMatches(f.regions,    stationRegionKeys(s)))       return false;
    if (f.catchments.size && !groupMatches(f.catchments, groupKeys(s.catchment_ids))) return false;
    if (f.sensors.size    && !groupMatches(f.sensors, stationSensorTypeKeys(s), f.sensorsAll)) return false;
    if (f.owners.size     && !groupMatches(f.owners,     stationOwnerKeys(s)))        return false;
    if ((f.measures || f.readBy || f.slsRole) && !gaugeMatches(f, s)) return false;
    if (!valueMatches(f.basin, s.basin)) return false;
    if (!valueMatches(f.lga,   s.lga))   return false;
    if (f.hasCoords) {
      const located = s.lat != null && s.lon != null;
      if (located !== (f.hasCoords === 'yes')) return false;
    }
    if (f.hasAlertId) {
      const addressed = stationAlertIds(s).length > 0;
      if (addressed !== (f.hasAlertId === 'yes')) return false;
    }
    return true;
  });
}

// Catchment lookup, indexed once per loaded file — the region filter asks for
// one on every station on every keystroke, so a linear scan would show.
let _catchmentIdx = null, _catchmentIdxFor = null;
function catchmentById(id) {
  if (_catchmentIdxFor !== state.data) {
    _catchmentIdxFor = state.data;
    _catchmentIdx    = new Map((state.data?.catchments || []).map(c => [c.id, c]));
  }
  return _catchmentIdx.get(id);
}

// Every distinct ALERT id for a station, sorted ascending. Derived from the
// normalized sensor list (the enriched `sensors[]` when present, otherwise
// synthesized from the legacy `alert_ids` object — see stationSensors) so all
// of a station's addresses are shown, not just the single legacy value.
function stationAlertIds(s) {
  const ids = new Set();
  stationSensors(s).forEach(se => {
    if (se && se.alert_id != null) ids.add(se.alert_id);
  });
  return [...ids].sort((a, b) => a - b);
}

// ALERT ids grouped with their sensor type(s), sorted by id — for displays
// where the reading kind matters (e.g. map popups: "6128 — Rainfall"). Uses the
// normalized sensor list so battery / rainfall / water-level labels come
// through. The id leads, because the id is what the list is sorted by and what
// anybody scanning a callout is looking for; the reading kind qualifies it.
function stationAlertIdTypes(s) {
  const byId = new Map();
  stationSensors(s).forEach(se => {
    if (!se || se.alert_id == null) return;
    if (!byId.has(se.alert_id)) byId.set(se.alert_id, []);
    const types = byId.get(se.alert_id);
    if (se.type && !types.includes(se.type)) types.push(se.type);
  });
  return [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([id, types]) => ({ id, types }));
}

// Kept as one fused loop on purpose: passRangeOrphans() runs this over every
// station × repeater × address on each keystroke of the Pass Ranges filter, and
// splitting the per-range test into its own function — however tidy — costs the
// tab ~70% more render time at this call volume. See passRangesHtml() for how
// the table names a single range without a second copy of this rule.
function passRangeCoversId(repeater, alertId) {
  if (!repeater || !Array.isArray(repeater.pass_ranges)) return false;
  const excl = repeater.exclusions || [];
  return repeater.pass_ranges.some(r =>
    alertId >= r.low && alertId <= r.high &&
    !excl.some(e => alertId >= e.low && alertId <= e.high)
  );
}

function primaryRole(s) {
  if (s.roles.includes('base'))     return 'base';
  if (s.roles.includes('repeater')) return 'repeater';
  return 'field';
}

// Repeaters are ~2-3% of the station list, but findRepeaterMatches used to be
// called once per field station and rescan every station each time. Caching
// the repeater-only subset (invalidated everywhere state.filterOpts is)
// turns that O(stations) scan into an O(repeaters) one.
function repeaterList(allStations) {
  if (!state.repeaterIdx) {
    // A decommissioned repeater (0125) relays nothing: it is on the map, greyed,
    // and in no route, hop, pass range or blast radius.
    state.repeaterIdx = allStations.filter(s => s.roles.includes('repeater') && s.repeater && !s.decommissioned);
  }
  return state.repeaterIdx;
}

// Both directions of the pass-range relation, resolved in one pass over the
// station list and cached until the file changes (see refreshFilterOptions).
//
// Every caller used to rescan for itself: "which repeaters carry this station"
// was an O(repeaters) scan run once per station, and "which stations does this
// repeater carry" an O(stations) scan run once per repeater. Both walk the same
// AlertID-against-pass-range comparison, so one pass builds both lookups and
// every later question is a Map hit.
function passRelationIndex() {
  if (state.passRelIdx) return state.passRelIdx;
  // Nothing loaded yet: answer empty without caching, so the index (and the
  // repeater subset it builds on) is still built from the real file later.
  if (!state.data) return { byStation: new Map(), byRepeater: new Map(), addresses: [], passingAddr: new Map() };
  const stations  = state.data.stations;
  const repeaters = repeaterList(stations);
  const byStation  = new Map();   // station id  → repeaters carrying it
  const byRepeater = new Map();   // repeater id → field stations it carries
  const addrSet    = new Set();   // every distinct ALERT address in the network
  for (const r of repeaters) byRepeater.set(r.id, []);
  for (const s of stations) {
    const ids = stationAlertIds(s);
    if (!ids.length) continue;
    ids.forEach(id => addrSet.add(id));
    const isField = s.roles.includes('field');
    let carriers = null;
    for (const r of repeaters) {
      if (r.id === s.id) continue;
      if (!ids.some(id => passRangeCoversId(r.repeater, id))) continue;
      (carriers || (carriers = [])).push(r);
      if (isField) byRepeater.get(r.id).push(s);
    }
    if (carriers) byStation.set(s.id, carriers);
  }
  const addresses = [...addrSet].sort((a, b) => a - b);
  // Addresses carried per repeater: how many of the network's addresses fall
  // inside its open pass ranges (post-exclusion), regardless of which station
  // role owns the address. Distinct from byRepeater above, which counts field
  // *stations* — a station can own several addresses, so the two numbers
  // legitimately differ. Built here, once per file, for the same reason the
  // rest of this index exists (see the comment above).
  const passingAddr = new Map();
  for (const r of repeaters) {
    let n = 0;
    for (const id of addresses) if (passRangeCoversId(r.repeater, id)) n++;
    passingAddr.set(r.id, n);
  }
  state.passRelIdx = { byStation, byRepeater, addresses, passingAddr };
  return state.passRelIdx;
}

// Addresses a repeater carries — the primary "passing N" count shown wherever
// a repeater appears (see #83). Null when the repeater has no pass ranges
// recorded at all, so callers can tell "nothing configured" (show nothing)
// from "configured but carrying nothing" (show "passing 0" — a finding).
function repeaterPassingCount(station) {
  if (!station || !station.repeater) return null;
  const ranges = station.repeater.pass_ranges;
  if (!Array.isArray(ranges) || !ranges.length) return null;
  return passRelationIndex().passingAddr.get(station.id) ?? 0;
}

// Total addresses the repeater's ranges could carry (Σ high − low + 1), before
// exclusions and before any overlap with other repeaters — the denominator for
// the "how full is this repeater" utilisation figure on its editor card.
function repeaterPassRangeSpan(station) {
  return (station?.repeater?.pass_ranges || [])
    .reduce((sum, r) => sum + Math.max(0, r.high - r.low + 1), 0);
}

// The lists handed out below are the index's own arrays. Callers only read
// them, and copying ~3,100 of them per map refresh is exactly the cost the
// index exists to remove — so they are shared, not cloned.
function findRepeaterMatches(station) {
  return passRelationIndex().byStation.get(station.id) || [];
}

// Every pass-range path out of a set of field stations, with the length of each
// one. The map needs the same list twice — to draw the paths, and to work out
// which repeaters have to stay visible when the rest are hidden — so it is
// resolved once here. Stations without a position are skipped: a path needs two
// ends, and the same pair is never emitted twice however the sources overlap.
function passRangeLinks(sources) {
  const pairs = [];
  const seen  = new Set();
  for (const s of sources) {
    if (!s.roles.includes('field') || s.lat == null || s.lon == null) continue;
    for (const r of findRepeaterMatches(s)) {
      if (r.lat == null || r.lon == null) continue;
      const key = `${s.id}|${r.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push({ s, r, km: acmaHaversineKm(s.lat, s.lon, r.lat, r.lon) });
    }
  }
  return pairs;
}

function findStationMatches(repeater) {
  if (!repeater.repeater) return [];
  return passRelationIndex().byRepeater.get(repeater.id) || [];
}

// The one station "the selected station" means to a tool that takes one — the
// map's finders' Use the selected station: the station whose card is open on
// the map, else the row selected in the list, else the map selection when it
// is exactly one station. Null when nothing is.
function selectedStationId() {
  if (state.stnCard && state.stnCard.id != null) return state.stnCard.id;
  if (state.selectedId != null) return state.selectedId;
  if (state.mapSelection && state.mapSelection.size === 1) return [...state.mapSelection][0];
  return null;
}

// ── Related-by-pass-range stations ───────────────────────────────────────────
// Filtering for a station answers "where is it"; the question behind it is
// usually "who carries it". So while a filter is running the result set is
// extended with everything on the other end of a pass range: the repeaters
// carrying a matched field station, and the field stations carried by a matched
// repeater. The map draws all of it; the table below it lists only the second
// half (tableRelatedStations).
//
// Cached on the same terms as filteredStations(), plus the identity of the
// relation index — so an edited pass range drops it too.
const NO_RELATED = [];
let _relatedCache = null, _relatedCacheSig = null, _relatedCacheIdx = null;

function relatedStations() {
  if (!state.data || !state.mapRelated || !mapFilterActive()) return NO_RELATED;
  const idx = passRelationIndex();
  const sig = filtersSignature(state.filters);
  if (_relatedCache && _relatedCacheIdx === idx && _relatedCacheSig === sig) {
    return _relatedCache;
  }
  const matches = filteredStations();
  const already = new Set(matches.map(s => s.id));
  const out = [];
  for (const s of matches) {
    const related = s.roles.includes('repeater')
      ? findStationMatches(s).concat(findRepeaterMatches(s))
      : findRepeaterMatches(s);
    for (const r of related) {
      if (already.has(r.id)) continue;
      already.add(r.id);
      out.push(r);
    }
  }
  _relatedCache    = out;
  _relatedCacheSig = sig;
  _relatedCacheIdx = idx;
  return out;
}

// The same list as a Set, for the "is this row/pin related?" question the table
// and the map both ask per station. Rebuilt only when the list itself changes.
const _relatedIdSet = { list: null, ids: new Set() };

function relatedIdSet() {
  const related = relatedStations();
  if (_relatedIdSet.list !== related) {
    _relatedIdSet.list = related;
    _relatedIdSet.ids  = new Set(related.map(s => s.id));
  }
  return _relatedIdSet.ids;
}

// The part of that list the table under the map lists: the field stations a
// matched repeater carries. The repeaters listening to a match stay on the map
// but are left out of the table, because the Repeaters listening card below it
// already lists them, nearest first, for the station that is selected — and a
// search for one gauge came back as a table mostly of repeaters.
// Rebuilt only when the related list itself changes, like relatedIdSet.
const _tableRelated = { list: null, rows: NO_RELATED };

function tableRelatedStations() {
  const related = relatedStations();
  if (_tableRelated.list !== related) {
    const carried = new Set();
    for (const s of filteredStations()) {
      if (s.roles.includes('repeater')) for (const f of findStationMatches(s)) carried.add(f.id);
    }
    _tableRelated.list = related;
    _tableRelated.rows = carried.size ? related.filter(s => carried.has(s.id)) : NO_RELATED;
  }
  return _tableRelated.rows;
}

// The list under the map: the filter's own matches, then the stations a matched
// repeater carries — unless stations have been picked off the map, which
// overrides the lot until it is cleared (see the Map selection section).
function tableStations() {
  if (state.mapSelection.size) return selectedStations();
  const matches = filteredStations();
  const related = tableRelatedStations();
  return related.length ? matches.concat(related) : matches;
}

// ── Side nav ───────────────────────────────────────────────────────────────────
// Everything that touches the nav lives here: the render, the find box, the tab
// switch, the collapse and its keyboard equivalent. Nothing else in the file
// reaches into #tab-nav.
//
// ── Finding a tab among nineteen (#108) ──────────────────────────────────────
//
// The nav was built for eleven tabs and grew to nineteen. Regrouping them (see
// TABS in core.js) takes the largest group from eight down to five, which fixes
// the scan *within* a group; it does nothing for the person who knows what they
// want and does not know which group somebody else filed it under. That is what
// the find box is for, and it is the answer to two of #108's questions at once
// — "would a user looking for the packet decoder find it without scanning all
// eight", and whether a list of groups is still the right shape at this size.
// It is: a list of groups plus a way to skip the list.
//
// Matching is over the label, the group heading and the tab's `find` words, so
// "packet decoder", "com port" and "contrail" all land somewhere the label alone
// never would. The rule is one line: **score each tab by how many of the typed
// terms it matches, and keep the tabs that match the most of them.**
//
// It was two rules first — every term must match, and a term matching no tab at
// all is dropped — and `npm run nav` failed it on the first sentence anybody
// would actually type. "the rf environment view" found nothing: "the" matched no
// tab and was dropped as intended, but "view" matched the Ghosting Graph's find
// words, so it survived, and then no single tab carried all three of rf,
// environment and view. Requiring everything makes each extra word a chance to
// find nothing, which is the opposite of what typing more should do.
//
// Best-score subsumes both of the rules it replaced and costs nothing:
//
//   Narrowing.      "alert packets" scores 2 on the three tabs carrying both
//                   words and 1 on everything else, so it shows three where
//                   "alert" showed four. A second word still narrows — it just
//                   cannot overshoot into nothing.
//   Noise words.    A term on no tab adds 0 everywhere, so it moves no ranking
//                   and drops out by arithmetic rather than by a pass of its own.
//   Nothing at all. Best score of zero is a real empty result — "zzzz" says so,
//                   where the dropping rule quietly showed all nineteen.
//
// A term matches from the start of a word, not from anywhere inside one. So
// "insp" still finds Inspections before you have finished typing the word, and
// the two renames still resolve — "network view" scores 2 on the Ghosting
// Graph's find words — but "the" no longer matches *hypotheses* and "rf" no
// longer matches *interference*. Both of those were real: the first version
// matched bare substrings, and `npm run nav` showed "the rf environment view"
// pulling in the Interference Workbench on the strength of two accidents.
//
// Ties are broken by the label. A query can reach a tab three ways — its label,
// its find words, its group heading — and "alert packets" scores 2 on all three
// of ALERT Packets, ALERT2 and the Bit Flipper, because "packets" is in the
// group heading they share. All three are worth showing; only one is worth
// opening on Enter, and it is the one whose own label carries most of what was
// typed. That tab is marked in the list, so which one Enter takes is visible
// rather than a surprise.

// A query, lower-cased and de-duplicated. [] for an empty query, which every
// caller reads as "no filter".
function navTerms(query) {
  const out = [];
  for (const t of String(query || '').toLowerCase().split(/\s+/)) {
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

// Everything a query is matched against, as one lower-case string. The group
// heading is in here on purpose: "interference" should reach all three tabs
// under it, not just the one with the word in its label.
function navHaystack(tab, group) {
  return `${tab.label} ${group} ${tab.find || ''}`.toLowerCase();
}

// Does `text` start a word with `term`? Built per call rather than cached: the
// whole filter is twenty tabs against a handful of terms, once per keystroke.
function navHasTerm(text, term) {
  const safe = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${safe}`).test(text);
}

function navScore(text, terms) {
  return terms.reduce((n, t) => n + (navHasTerm(text, t) ? 1 : 0), 0);
}

// The groups of the view the bar is showing (nav-views.js) — TABS itself under
// All, which is every device's view until somebody picks another. A tab the
// view leaves out is still a tab: the one open now is listed under "Not in this
// view" rather than vanishing from the bar it was opened from, and a query is
// answered from every tab, the view's own first and the rest under that same
// heading, so a view can hide a tab from the list but never from the find box.
function navViewGroups() {
  return typeof NavViews !== 'undefined'
    ? NavViews.navGroups()
    : TABS.map(g => ({ group: g.group, tabs: g.tabs.filter(t => tabInBar(t) && tabShown(t)) })).filter(g => g.tabs.length);
}

// A bar entry's views (core.js, tabFamily) are found through it: a query is
// scored against the host and against each view, the best of them stands for
// the entry, and the button opens the view that won. So "rf changes" lands on
// 📶 Nearby Transmitters' RF Changes view, and the button says so.
function navMemberScore(tab, group, terms) {
  let best = null;
  for (const m of [tab, ...(tab.parts || [])]) {
    if (!tabShown(m)) continue;
    // A view's own name on its button is matched too, and a view's host's.
    const own = `${navHaystack(m, group)} ${(m.view || '').toLowerCase()}`;
    const text = m === tab ? own : `${own} ${tab.label.toLowerCase()}`;
    const n = navScore(text, terms);
    const label = navScore(m.label.toLowerCase(), terms);
    if (!best || n > best.score || (n === best.score && label > best.label)) best = { member: m, score: n, label };
  }
  return best || { member: tab, score: 0, label: 0 };
}

// The view's groups with the losing tabs removed and any group left empty
// removed with them, plus the id of the one Enter should open. `groups: []`
// means the query matched nothing anywhere — distinct from an empty query,
// which returns every group of the view untouched and no pick.
function navFiltered() {
  const view = navViewGroups();
  const inView = new Set(view.flatMap(g => g.tabs.map(t => t.id)));
  const outside = typeof NavViews !== 'undefined' ? NavViews.outsideLabel() : 'Not in this view';
  const terms = navTerms(state.navQuery);
  if (!terms.length) {
    const groups = view.map(g => ({ group: g.group, tabs: g.tabs }));
    const open = tabHost(state.activeTab);
    if (open && !inView.has(open.id) && tabShown(open)) groups.push({ group: outside, tabs: [open], outside: true });
    return { groups, bestId: null };
  }
  // Matched against the group the tab is listed under here, and — for one the
  // view leaves out — against the group TABS files it under, which is where
  // its find words were written to be read.
  const rest = TABS.flatMap(g => g.tabs.filter(t => !inView.has(t.id) && tabShown(t)).map(t => ({ t, home: g.group })));
  let best = 0;
  const score = (tab, group) => {
    const m = navMemberScore(tab, group, terms);
    if (m.score > best) best = m.score;
    return { tab, score: m.score, label: m.label, member: m.member };
  };
  const scored = view.map(g => ({ group: g.group, tabs: g.tabs.map(t => score(t, g.group)) }));
  if (rest.length) scored.push({ group: outside, outside: true, tabs: rest.map(x => score(x.t, x.home)) });
  if (!best) return { groups: [], bestId: null };
  const won = scored
    .map(g => ({ group: g.group, outside: g.outside, tabs: g.tabs.filter(x => x.score === best) }))
    .filter(g => g.tabs.length);
  // On a tie a tab kept out of the bar (core.js, `bar: false`) wins: the find
  // box is how it is reached from the bar at all, and it is listed last.
  let pick = null;
  for (const g of won) for (const x of g.tabs) {
    if (!pick || x.label > pick.label
      || (x.label === pick.label && x.tab.bar === false && pick.tab.bar !== false)) pick = x;
  }
  const via = {};
  for (const g of won) for (const x of g.tabs) if (x.member !== x.tab) via[x.tab.id] = x.member;
  return {
    groups: won.map(g => ({ group: g.group, outside: g.outside, tabs: g.tabs.map(x => x.tab) })),
    bestId: pick ? pick.tab.id : null,
    via,
  };
}

// The groups, filtered. Rendered separately from renderTabs() because typing in
// the find box must not rebuild the box it is being typed into — the input keeps
// its value, its selection and its focus, and only this markup is replaced.
function navGroupsHtml() {
  const collapsed = state.navCollapsed;
  const { groups, bestId, via = {} } = navFiltered();
  const openHost = (tabHost(state.activeTab) || {}).id;
  // A view of somebody's own may call two groups by one name; the second
  // heading's id is told apart so the page keeps one element per id.
  const used = new Set();
  const html = groups.map(g => {
    let hid = 'nav-h-' + slug(g.group);
    for (let n = 2; used.has(hid); n++) hid = `nav-h-${slug(g.group)}-${n}`;
    used.add(hid);
    // role="group" rather than nothing, because collapsed the heading is
    // clipped: it is still the group's accessible name, and without the
    // association a screen reader on the rail gets twenty ungrouped buttons.
    return `
    <div class="nav-group${g.outside ? ' nav-outside' : ''}" role="group" aria-labelledby="${hid}">
      <h2 class="nav-heading" id="${hid}">${esc(g.group)}</h2>
      <ul class="nav-list">
        ${g.tabs.map(t => {
          const on   = openHost === t.id;
          const pick = t.id === bestId;
          // The view a query matched, when it was not the tab's first: the
          // button opens that one, and says which (navMemberScore).
          const goes = via[t.id] || null;
          // On the rail the label alone is not enough to place a tab — which
          // group a tooltip belongs to is exactly what the clipped heading was
          // saying — so collapsed the tooltip says both.
          const name = goes ? `${goes.label} — in ${t.label}` : t.label;
          const tip = collapsed ? `${name} — ${g.group}` : name;
          // A tab this browser cannot do the job of is marked (#223): 🖥️ for
          // the eye, the reason in the tooltip and, for a screen reader, in
          // the button's own name — the mark alone would be colour's mistake
          // made with an emoji.
          const cannot = tabCannot(t);
          // The ↵ is not decoration: it is where Enter goes, said out loud, and
          // the winner is not always the top of the list — the groups keep their
          // order so the list does not reshuffle under the cursor. data-tab is
          // how the Site Map's leader finds a tab's button (site-map.js).
          return `
        <li>
          <button class="tab-btn${on ? ' active' : ''}${pick ? ' nav-best' : ''}"
                  data-tab="${t.id}" onclick="switchTab('${goes ? goes.id : t.id}')"
                  ${on ? 'aria-current="page"' : ''} title="${esc(cannot ? `${tip} — ${cannot}` : tip)}">
            <span class="nav-icon" aria-hidden="true">${goes ? goes.icon : t.icon}</span>
            <span class="nav-label">${goes ? `${esc(goes.label)}<span class="nav-via"> — in ${esc(t.label)}</span>` : esc(t.label)}</span>
            ${navCountHtml(t.id)}
            ${cannot ? `<span class="nav-needs" aria-hidden="true">🖥️</span><span class="sr-only"> — ${esc(cannot)}</span>` : ''}
            ${pick ? '<span class="nav-enter" aria-hidden="true">↵</span>' : ''}
          </button>
        </li>`;
        }).join('')}
      </ul>
    </div>`;
  }).join('');
  // A filter that matches nothing says so. Silence would read as a nav that had
  // broken rather than as a query with no answer.
  return html || `<p class="nav-none">No tab matches <strong>${esc(state.navQuery)}</strong>.</p>`;
}

// A count on a tab's button that is waiting for somebody: on Admin, to an
// administrator, the accounts waiting for approval (0062, whoami's
// approvals_waiting). Said in the button's name as well as drawn, since a
// number on its own is a mark nobody can read aloud.
function navCountHtml(id) {
  if (id !== 'admin' || typeof Auth === 'undefined' || !Auth.approvalsWaiting) return '';
  const n = Auth.approvalsWaiting();
  if (!n) return '';
  return `<span class="nav-count" aria-hidden="true">${n}</span>`
       + `<span class="sr-only"> — ${n} account${n === 1 ? '' : 's'} waiting for approval</span>`;
}

// What the live region announces, and what sighted users read under the list.
// Empty while nothing is being filtered — the region stays in the DOM either
// way, so it is there to announce into when a query arrives.
function navFoundText() {
  if (!navTerms(state.navQuery).length) return '';
  const n = navFiltered().groups.reduce((sum, g) => sum + g.tabs.length, 0);
  return `${n} of ${TAB_LIST.filter(t => !t.partOf && tabShown(t)).length} tabs`;
}

function renderTabs() {
  const nav = document.getElementById('tab-nav');
  if (!nav) return;
  const collapsed = state.navCollapsed;
  nav.classList.toggle('collapsed', collapsed);
  syncNavChrome(collapsed);

  // The width transition must not run on the opening render. A tab builds its
  // Leaflet map the moment it renders, and a nav still sliding in from its
  // expanded default hands the map a container width that is wrong by however
  // far the slide had got — which Leaflet then caches. So the nav starts with
  // no transition, the collapsed width is forced to settle, and only then is
  // the animation allowed for the toggles that follow. The class is its own
  // flag — it survives every re-render, and needs no state of its own.
  if (!nav.classList.contains('nav-ready')) {
    void nav.offsetWidth;
    nav.classList.add('nav-ready');
  }

  // The banner's own pieces of a look — 🏠 Home, and Instrument's counts
  // across it (home.js) — whichever bar is drawn below.
  if (typeof Home !== 'undefined') Home.chrome();

  // The Calm look (looks.js) — and the three in pictures, which share its
  // shell — draws its own bar: the groups, with the open group's tabs across
  // the top of the page. Everything below is Classic's. Either way the
  // collapse, the drawer and the chrome above are the same, so they are set
  // before this hands over rather than twice.
  if (lookUsesCalmShell()) { CalmShell.render(nav); return; }
  if (typeof CalmShell !== 'undefined') CalmShell.clearBar();

  // On a phone the nav is a drawer over the page, not a column beside it, so
  // the toggle at its top closes a menu rather than narrowing a rail — and has
  // to say so. Collapsed it is never seen there at all: the rail is gone and
  // the header's ☰ is what re-opens the drawer.
  const toggleWord = isPhoneNav()
    ? { icon: '✕', label: 'Close',                title: 'Close the menu' }
    : collapsed
      ? { icon: '»', label: 'Expand',   title: 'Expand the navigation' }
      : { icon: '«', label: 'Collapse', title: 'Collapse the navigation' };

  // Collapsed, the labels are clipped rather than removed: the button keeps its
  // accessible name, and the title attribute gives the sighted user a tooltip.
  // The groups themselves are navGroupsHtml()'s — see the note above it for why
  // they are built by a function of their own.
  //
  // On the rail there is no room for a text box, so the find box becomes the one
  // button that re-opens the nav with the cursor already in it. Same errand,
  // 56 px of it.
  //
  // The toggle and the find box are .nav-head, which sticks to the top of the
  // nav's scroller: the list scrolls under them, so neither is ever scrolled
  // out of reach of somebody halfway down the tabs (styles.css).
  //
  // .nav-legal is the app's link to its privacy policy and terms: Google's
  // sign-in branding wants the home page to carry one, and this is the home
  // page. Plain links to the static pages beside it, so they leave the app.
  nav.innerHTML = `
    <div class="nav-inner" onkeydown="navKey(event)">
      <div class="nav-head">
        <button class="nav-toggle" onclick="toggleNav()" aria-controls="tab-nav"
                aria-expanded="${collapsed ? 'false' : 'true'}"
                title="${toggleWord.title}">
          <span class="nav-icon" aria-hidden="true">${toggleWord.icon}</span>
          <span class="nav-label">${toggleWord.label}</span>
        </button>
        ${typeof NavViews !== 'undefined' ? NavViews.navHeadHtml() : ''}
        <div class="nav-find">
          <input id="nav-search" class="nav-search" type="search" autocomplete="off"
                 spellcheck="false" aria-label="Find a tab" placeholder="Find a tab…"
                 value="${esc(state.navQuery)}"
                 oninput="navFind(this.value)" onkeydown="navFindKey(event)">
          <button class="nav-find-btn" onclick="focusNavFind()" title="Find a tab">
            <span class="nav-icon" aria-hidden="true">🔎</span>
            <span class="nav-label">Find a tab</span>
          </button>
        </div>
      </div>
      <div id="nav-groups">${navGroupsHtml()}</div>
      <p id="nav-found" class="nav-found" role="status" aria-live="polite">${esc(navFoundText())}</p>
      <p class="nav-legal"><a href="/about">About</a> · <a href="/api">API</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p>
    </div>`;
}

// Typing in the find box. Only the list and the count are rewritten — the input
// is left exactly as it is, which is what keeps the caret in it.
function navFind(query) {
  state.navQuery = query;
  const box = document.getElementById('nav-groups');
  if (box) box.innerHTML = navGroupsHtml();
  const found = document.getElementById('nav-found');
  if (found) found.textContent = navFoundText();
}

// Escape, Enter and ArrowDown, in the box. Escape clears before it does anything
// else and stops there — on a phone the same key closes the drawer (init.js), and
// backing out of a query should not also throw away the nav you were using it in.
function navFindKey(e) {
  if (e.key === 'Escape') {
    if (!state.navQuery) return;
    e.stopPropagation();
    e.preventDefault();
    navFind('');
    const el = document.getElementById('nav-search');
    if (el) el.value = '';
    return;
  }
  if (e.key === 'Enter') {
    // The tab marked ↵ — the best match rather than the topmost one, which are
    // not the same thing once a group heading has pulled its whole group in.
    // Falls back to the first still standing, so a future render that stops
    // marking one degrades to the old behaviour rather than to nothing.
    const pick = document.querySelector('#nav-groups .tab-btn.nav-best')
              || document.querySelector('#nav-groups .tab-btn');
    if (pick) { e.preventDefault(); pick.click(); }
    return;
  }
  if (e.key === 'ArrowDown') {
    const first = document.querySelector('#nav-groups .tab-btn');
    if (first) { e.preventDefault(); first.focus(); }
  }
}

// The rail's 🔎 button (Ctrl/Cmd+K opens the palette now — palette.js). Opening
// the nav first is the point on the rail and on a phone: there is no box to type
// in until it is.
function focusNavFind() {
  // Calm's bar has no find box: its banner's search box (the palette) is the
  // one place a tab is found by what it does.
  if (lookUsesCalmShell()) { Palette.open(); return; }
  if (state.navCollapsed) setNavCollapsed(false);
  const el = document.getElementById('nav-search');
  if (el) { el.focus(); el.select(); }
}

// The skip link's other half (#109). `href="#main-content"` alone scrolls the
// page and, in Safari and Firefox, leaves focus at the top of the document —
// so the link appears to work, and the very next Tab goes back to the second
// item in the banner. Moving focus explicitly is what makes it a skip.
// preventDefault() keeps the fragment out of the URL, where it would otherwise
// survive a reload and sit in every shared link.
function focusMain(e) {
  if (e) e.preventDefault();
  const main = document.getElementById('main-content');
  if (!main) return;
  main.focus();
  main.scrollIntoView({ block: 'start' });
}

// ── Back to top ──────────────────────────────────────────────────────────────
// A fixed button (#to-top, index.html) that takes the page back to its top. It
// is only there once the page has been scrolled about a screen down — near the
// top it would be a button for nothing — and it goes again on the way back up,
// with a band between the two thresholds so it does not flicker at the edge.
//
// Where it stands follows the side panel. On a phone's edge tab (every tab but
// Stations) it is a second, smaller tab on the same edge, a gap below ❔, and
// it stands down while the help drawer is out over it. Everywhere else it is a
// round button in the bottom-right corner of the page, kept clear of the
// panel's rail or open pane by measuring them, since the pane's width is the
// operator's. A full-screen map has no page to scroll, so it is not there.
function toTopSync() {
  const btn = document.getElementById('to-top');
  if (!btn) return;
  const y = window.scrollY || document.documentElement.scrollTop || 0;
  const vh = window.innerHeight || 800;
  const was = !btn.hidden;
  let show = was ? y > vh * 0.4 : y > vh * 0.8;
  const panel = document.getElementById('help-panel');
  const edge = isPhoneNav() && !!panel && !panel.classList.contains('has-map-tools');
  if (edge && !panel.classList.contains('collapsed')) show = false;
  if (document.querySelector('.map-panel.is-full')) show = false;
  btn.classList.toggle('is-edge', edge);
  if (show && !edge && panel) {
    let left = panel.getBoundingClientRect().left;
    const strip = panel.querySelector('.dock-strip');
    if (strip && strip.offsetWidth) left = Math.min(left, strip.getBoundingClientRect().left);
    const gap = Math.max(0, Math.round(window.innerWidth - left));
    btn.style.setProperty('--to-top-right', gap + 'px');
  }
  if (show !== was) btn.hidden = !show;
}

// Up to the top, smoothly unless the device asks for less motion, and focus to
// the top of the main content so a keyboard user carries on from there rather
// than from <body> — the button they pressed is about to go.
function toTopGo() {
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const main = document.getElementById('main-content');
  if (main) main.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
}

// Called once from init.js. The scroll and resize listeners are passive and
// coalesced to a frame; the observers catch the side panel changing shape — a
// pane opened, a width dragged, a tab switch that turns a phone's rail into its
// edge tab — which moves the button without any scroll at all.
function toTopStart() {
  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; toTopSync(); });
  };
  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue, { passive: true });
  const panel = document.getElementById('help-panel');
  if (panel) {
    if (typeof ResizeObserver === 'function') new ResizeObserver(queue).observe(panel);
    new MutationObserver(queue).observe(panel, { attributes: true, attributeFilter: ['class'] });
  }
  queue();
}

// Where focus goes when the open tab changes (#109), and why it has to go
// anywhere at all: renderTabs() replaces the nav's innerHTML, so the button
// that was just clicked does not exist by the time the switch has finished. A
// keyboard user was left with focus on <body> after every tab change — a fresh
// Tab from the top of the document, twenty buttons back to where they were.
//
// The rule: focus lands on the new tab's own nav button, the element that just
// became aria-current="page". It is the closest thing to "where you already
// were", and it leaves the arrow keys walking the list they were walking.
//
// The exception: on a phone the drawer has closed behind the switch, so that
// button is off-screen. Focus goes to <main> instead, which is the thing the
// user asked to see and the region the drawer was covering.
//
// The guard: only when focus was inside the shell to begin with. switchTab()
// is also called by Workbench.restoreFromUrl() at startup and by "See also" and
// deep-link buttons inside tabs; a page that grabs focus on load, or a tab that
// yanks it out of the control you are using, is worse than the problem being
// fixed here.
function refocusAfterTabSwitch(cameFromShell) {
  if (!cameFromShell) return;
  if (isPhoneNav()) { focusMain(); return; }
  // Under Calm the new tab's own button is in the row across the top
  // (#section-bar) — its copy in the bar is put away at this width — so that
  // is the one that becomes "where you already were".
  const btn = (lookUsesCalmShell() && document.querySelector('#section-bar .tab-btn.active'))
    || document.querySelector('#tab-nav .tab-btn.active');
  if (btn) btn.focus(); else focusMain();
}

function switchTab(id) {
  // The Digital Twin had a tab of its own; it is the 🧊 pane of the Stations
  // side panel now, beside the map the twin opens in. An old link to it —
  // a bookmark's handler, a help page — lands there.
  if (id === 'twin') { switchTab('stations'); setDockTab('twin'); return; }
  // Read before anything re-renders — afterwards the element is gone and the
  // question "was the user in the nav" can no longer be asked.
  const from = document.activeElement;
  // The shell is the nav, the side panel's strip and its help pane — the places
  // a tab is switched *from* as navigation. Not the rest of the side panel: the
  // Stations cards live there now, and a switchTab() from a button inside the
  // editor card is a deep link out of a tab, the same as one inside <main>.
  const cameFromShell = !!(from && from.closest && (from.closest('#tab-nav') || from.closest('#section-bar')
    || from.closest('#help-panel .dock-strip') || from.closest('#dock-pane-help')));
  // …and whether a phone's drawer is open, asked of the tab being left: a map
  // panel's pane is not there on the tab being opened, and asked afterwards
  // the drawer would read as shut and come back open on the way back.
  const drawer = dockDrawerOpen();
  // Every module that has run and has something to stop — an animation frame
  // loop, a ResizeObserver, a Leaflet map on a div that is about to be thrown
  // away. Leaving the tab is the moment they have to stop: a force layout
  // ticking away behind another tab is invisible, useless and costs a frame's
  // work every frame, and a map holding a detached node keeps its tile requests
  // and window listeners alive behind whatever replaced it. Each module's own
  // init() starts it again when the tab comes back, so this is unconditional.
  //
  // The list used to be three stop() calls named here, all three of them by
  // then reaching into a file this one has nothing else to do with. It is a
  // registry now, and each module registers itself — core.js and #142 say why.
  // 🕘 Recent (recent-tabs.js): the tab being left, as it is now — its
  // address, how far down it was scrolled — before anything is torn down.
  if (typeof RecentTabs !== 'undefined' && id !== state.activeTab) RecentTabs.leaving(state.activeTab);
  runTabTeardowns();
  // Leaving the Decoder for another family forgets what its box last said.
  if (typeof DecoderSniff !== 'undefined' && (tabHost(id) || {}).id !== (tabHost(state.activeTab) || {}).id) DecoderSniff.forget();
  state.activeTab = id;
  // A step in the browser's history, and the address saying where you are
  // (route.js, #211) — before the render, so a render that finds something
  // to say about the address writes over this step rather than the last.
  if (typeof Route !== 'undefined') Route.tabChanged();
  // Counted once per tab per page (admin-dashboard.js) — which tabs people
  // actually open is one of the dashboard's questions.
  if (typeof AdminDash !== 'undefined') AdminDash.beacon(id);
  // The find box was an errand and picking a tab is the end of it — same rule
  // the phone drawer follows two lines down. Left standing, the query would hide
  // the tab you just opened from the nav that opened it, which reads as the nav
  // having lost it. Cleared before renderTabs(), so the rebuild draws all
  // twenty back.
  state.navQuery = '';
  // On a phone the expanded nav is a drawer laid over the content rather than
  // a column beside it (see styles.css). Picking a tab is the end of that
  // errand, so the drawer closes behind you instead of covering what you came
  // for. No map to re-measure: the drawer never took the width in the first
  // place.
  if (!state.navCollapsed && isPhoneNav()) {
    state.navCollapsed = true;
    localStorage.setItem('mn-nav', 'collapsed');
  }
  // Same errand, same ending: the help drawer's "See also" links switch tabs,
  // and a drawer left over the tab you were sent to is in the way. The panel
  // itself stays open above the breakpoint, where it is a column and not a
  // drawer — it is meant to be read alongside the tab it describes.
  if (drawer) {
    state.dockOpen = false;
    state.dockDrawer = false;
    dockPersist();
  }
  renderTabs();
  // Instant, and the maps left alone: the side panel may open or shut here (the
  // Stations cards are a pane on one tab only), and the tab about to be drawn
  // builds its map after this, at whatever width this leaves it.
  renderHelp({ instant: true, remeasure: false });
  renderMain();
  refocusAfterTabSwitch(cameFromShell);
  // …and the tab opened, to the top of 🕘 Recent, its scroll put back if it
  // was opened from there.
  if (typeof RecentTabs !== 'undefined') RecentTabs.arrived(id);
  // What changed, said once, politely (#109's live-region policy — see
  // announce() in core.js), and *only when focus did not already say it*.
  //
  // A switch from the nav lands focus on the new tab's own button one line
  // above, and a screen reader reads that button as it arrives: "Networks,
  // button, current page". Announcing the same thing again into the live
  // region is rule 4's "updated" noise one step removed — the same fact,
  // twice, half a second apart.
  //
  // What is left is every other route in, and none of them says anything on
  // its own: a deep-link button inside a tab, a restore from the URL, and the
  // phone drawer closing to <main>, which has no accessible name to read. The
  // group comes with the label for the reason the rail's tooltip carries it —
  // "Networks" alone does not say where in twenty tabs you have landed.
  if (!cameFromShell || isPhoneNav()) {
    const opened = TAB_LIST.find(t => t.id === id);
    const group  = tabGroupOf(id);
    if (opened) announce(group ? `${opened.label} — ${group.group}` : opened.label);
  }
}

// Below this width the icon rail is gone from the layout entirely and the nav
// is a drawer opened from the header — 56 px of permanent rail is a seventh of
// a 390 px screen, and the tables and maps need it more than the icons do.
// Named off BREAKPOINTS in core.js rather than repeated as a literal — `xs` is
// the step that means "a phone", and styles.css is held to the same list by
// `npm run shell`. That is what keeps this function and the matching media
// query from drifting apart (#109).
function isPhoneNav() {
  return window.matchMedia(`(max-width: ${BREAKPOINTS.xs}px)`).matches;
}

// The two bits of chrome that live outside #tab-nav and have to agree with it:
// the header's hamburger (the only way to open the drawer once the rail is
// gone) and the backdrop that closes it again.
function syncNavChrome(collapsed) {
  const burger = document.getElementById('btn-nav');
  if (burger) {
    burger.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    burger.classList.toggle('on', !collapsed);
  }
  const backdrop = document.getElementById('nav-backdrop');
  if (backdrop) backdrop.hidden = collapsed || !isPhoneNav();
}

function toggleNav() {
  setNavCollapsed(!state.navCollapsed);
}

function setNavCollapsed(collapsed) {
  state.navCollapsed = !!collapsed;
  localStorage.setItem('mn-nav', state.navCollapsed ? 'collapsed' : 'expanded');
  // A query left running on the rail is a filter nobody can see or clear: the
  // box it was typed into is not rendered there, and the rail would simply be
  // short by however many tabs the query had removed. Collapsing ends it.
  if (state.navCollapsed) state.navQuery = '';
  // The other half of the one-drawer-at-a-time rule — see setDockTab().
  if (!state.navCollapsed && dockDrawerOpen()) {
    state.dockOpen = false;
    state.dockDrawer = false;
    dockPersist();
  }
  renderTabs();
  // The side panel's widest is measured against the nav's width, so it may
  // have to narrow as the nav opens. It slides with the nav and is measured
  // with it, by the call below — one re-measure for the one gesture.
  renderDock({ remeasure: false });
  // The nav just took a column from the main area, or gave one back. Leaflet
  // only watches the window, so a map left unmeasured renders grey tiles and
  // hands back click coordinates offset by however much the width moved.
  // (Not on a phone — there the drawer floats and the main area never moves.)
  if (!isPhoneNav()) invalidateMapsAfterNavSlide();
  // Focus follows the button through the re-render, or a keyboard collapse
  // drops the user back at the top of the page. Closing the phone drawer sends
  // focus back to the hamburger that opened it — the drawer's own toggle has
  // just gone off-screen with the rail.
  // Under Calm a phone's drawer is opened from ⋯ More in the bar along the
  // foot rather than from ☰, so that is where focus goes back to.
  const btn = (isPhoneNav() && state.navCollapsed)
    ? (lookUsesCalmShell() ? document.querySelector('.field-bar [data-field="more"]') : document.getElementById('btn-nav'))
    : document.querySelector('#tab-nav .nav-toggle');
  if (btn) btn.focus();
}

// Re-measure every Leaflet map the app currently holds open. The list of them
// used to be written out here — five maps, four of which had moved to other
// files by the end of #129, so a new tab's map was silently absent from it and
// rendered at the wrong width for as long as the omission went unnoticed. The
// maps register themselves now (see core.js, and #142); this waits out the CSS
// transition and asks each one that exists.
function invalidateMapSizes(delay) {
  setTimeout(() => {
    liveMaps().forEach(m => { try { m.invalidateSize(); } catch (_) {} });
  }, delay || 0);
}

// The same, after the nav's rail has slid: measured on the timer as before,
// and again on the slide's own transitionend, the way the side panel's slide
// is (dockAfterSlide). The timer (NAV_TRANSITION_MS + 40) is right on an idle
// machine and early on a busy one, where the rail is still coming in from 0 px
// when it fires and Leaflet is left 55 px wider than its box — every click that
// far out. A last timer catches a slide that never sends transitionend. A
// second measure of a map whose box has not moved does nothing.
let navSlideDone = null;
function invalidateMapsAfterNavSlide() {
  invalidateMapSizes(NAV_TRANSITION_MS + 40);
  if (navSlideDone) navSlideDone();
  const nav = document.getElementById('tab-nav');
  if (!nav) return;
  let timer = null;
  const onEnd = e => { if (e.target === nav && e.propertyName === 'width') finish(true); };
  const finish = (measure) => {
    nav.removeEventListener('transitionend', onEnd);
    clearTimeout(timer);
    navSlideDone = null;
    if (measure) liveMaps().forEach(m => { try { m.invalidateSize(); } catch (_) {} });
  };
  nav.addEventListener('transitionend', onEnd);
  timer = setTimeout(() => finish(true), NAV_TRANSITION_MS + 400);
  navSlideDone = () => finish(false);
}

// ── The side panel (#help-panel) ──────────────────────────────────────────────
// Everything on the right-hand side of the app, in one column: a strip of
// buttons on the outer edge, and — while it is open — one pane beside it. It
// was two columns until this, a help rail on the edge of the page and the
// Stations tab's own right-hand column of cards inside <main>, and two
// right-hand columns side by side was one more than a page whose map is the
// thing everyone came for could spare.
//
// What stands in the strip, top to bottom:
//
//   ❔ Help        whatever HELP says about the open tab. Always there.
//   📍 Stations    the Stations cards — filters, list, the editor — while
//                  that tab is open and the window is wide enough for them to
//                  be beside the map rather than under it, or narrow enough —
//                  a phone's — for them to be a drawer over it
//                  (stationsSplitActive). The red pin, which is a station's
//                  wherever the app draws one.
//   📍 Places      Find a place (places.js): a town, a river, a catchment, a
//                  council area or a coordinate, and the map taken there — its
//                  pin blue, so that the place found is never mistaken for a
//                  station. On that tab at every width, since it is a tool for
//                  the map rather than one of the cards.
//   〽️ Path tools  the elevation profile (a clicked radio path's card while
//                  one is open) and the link budget (its fade margin), under the
//                  same condition. A pane of their own
//                  rather than two more cards at the foot of 📍's column: they
//                  answer "what is between these two points", a question
//                  asked of the map rather than of the list, and they are the
//                  cards the map itself sends people to (a drawn line, a
//                  clicked radio path, the site finder's worst path).
//   🧊 Twin        the digital twin's finder and settings (digital-twin.js),
//                  on that tab at every width, like 📍 Places.
//                  (🔭 the AR station finder stood here too, until it became
//                  a tab of its own in the left bar — 🔭 Look Around, where a
//                  phone in the field can reach it without opening the map.)
//   the Stations map's own controls, all of them but ↺ — everything MapChrome
//                  would otherwise have put in the map's top-right corner, in
//                  the same groups and the same order, a hairline between
//                  groups as there was there. A *panel* (🗺️ Map display, 🔑
//                  Legend, ✏️ Draw & measure, 📡 the polar plot, 🗼 the site
//                  finder, 🎚️ the 3-D settings) is a pane of this panel with a
//                  button here; a plain *button* (ℹ️ What is here, ⛰️ 3-D and
//                  its two camera buttons, ⛶ full screen) is
//                  moved into the strip itself and does what it always did.
//
// Those controls were in the map's corner, and for one release a panel came
// here only when its 📌 was pressed. That left the right-hand edge of the page
// two places to look for the same kind of tool, with a pin deciding which one
// a given tool was in that day — so now it is one place, and the map's corner
// holds only ↺, reset, which is about the map as a whole rather than one of
// its tools and is looked for on it (stationsMapPanels). At every width: a
// phone's too (see below).
//
// It keeps the help rail's interaction contract (#47 / README §20) — it
// collapses to its strip rather than to nothing, it remembers which it was, and
// the maps are re-measured once its width has settled rather than during the
// slide — and differs where a panel holding tools has to:
//
//  * Two things are remembered rather than one: whether it is open, and which
//    pane (state.dockOpen / state.dockTab). A pane that is not there on this
//    tab leaves the panel shut here, and is not forgotten for the tab that has
//    it — which is what keeps help from opening itself: a fresh visit prefers
//    the Stations cards, and only one tab has those.
//  * Its width is the operator's. The handle on its inner edge is a separator
//    that drags and takes the arrow keys, and the figure is kept in px.
//  * Pressing the button of the pane that is showing shuts the panel and gives
//    the map the width. Pressing any other opens the panel on that one.
//  * It stays on screen in the map's full screen, beside the map rather than
//    under it — the map's tools live here, and a full-screen map without them
//    is a map that can only be looked at (toggleMapFullscreen).
//  * Under 560 px there is no room for a pane beside anything, so whatever
//    the panel shows is a drawer over the page, mutually exclusive with the
//    nav's, with a backdrop that puts it away — and only ever one somebody
//    opened on that screen (state.dockDrawer; dockOpen is not read there).
//    The strip is one of two things there. On the Stations tab it is a rail
//    down the right-hand edge, holding the map's controls as it does on a
//    desktop, and the Stations cards and path tools with them as 📍 and 〽️,
//    as beside a desktop's map: in the map's corner the controls were two
//    columns of 44 px buttons over a quarter of a 390 px map, and under the
//    map the cards were a page to scroll the map away to reach. The map fills
//    the screen instead, and the rail is put away behind ⋮ at the right-hand
//    end of the banner until it is asked for (state.dockRail, toggleDockRail)
//    — then it stands beside the map, taking its width, with smaller buttons
//    than a desktop's. A pane opens as a drawer beside it, and the rail comes
//    out with the drawer if it was away, lit over the backdrop so that its
//    buttons go on switching and shutting it, and goes back with it. Full
//    screen keeps it out: ⛶ is in it, and the banner ⋮ is in is under the
//    map. On every other tab the strip holds only ❔, and a rail for one
//    button is not worth a seventh of the screen, so it is the fixed tab on
//    the screen edge the help rail always was, and help is the drawer that
//    tab rides on.
//
// **Built once, and never rewritten wholesale.** renderHelp() used to write the
// whole <aside> from a template on every call — every tab switch, every toggle,
// every phone-breakpoint crossing — and nothing in it minded, because nothing in
// it was alive. The panes now hold things that are: the Stations cards, whose
// editor has a caret in it and whose table has a keyboard's place in it, and map
// panels whose listeners and captured nodes belong to a Leaflet map. So the
// skeleton is made once (dockSkeleton), and after that the only thing ever
// written from a template is the help body. Everything else is attributes on
// elements that stay where they are, or elements *moved* in and out whole.
// Where a help link into docs/ should point. Markdown served off GitHub Pages
// is a download rather than a page, so .md goes to GitHub's renderer while
// anything already HTML is served from the site itself. Derived from the raw
// URL the loader already carries, so the owner/repo is written once.
// Two things #105 needed that the first version did not do, both because the
// links it added are to real files rather than to tidy ones:
//
//  * A fragment has to survive. `db/README.md#station-inspections…` is the
//    useful link — the file is 1,500 lines and the section is the answer — and
//    a plain /\.md$/ test does not match it, so it was being served as a
//    download instead of rendered.
//  * The bundled specification PDFs have spaces in their filenames. A bare
//    space in an href works by browser tolerance rather than by rule; encoding
//    each segment (and not the slashes) makes it a URL.
function docUrl(path) {
  const hash  = path.indexOf('#');
  const file  = hash < 0 ? path : path.slice(0, hash);
  const frag  = hash < 0 ? ''   : path.slice(hash);
  const enc   = file.split('/').map(encodeURIComponent).join('/');
  if (!/\.md$/i.test(file)) return enc + frag;
  return GITHUB_RAW_URL.replace('https://raw.githubusercontent.com/', 'https://github.com/')
                       .replace(/\/main\/.*$/, '/blob/main/') + enc + frag;
}

// One arrow-key press on the width handle, and one PageUp / PageDown.
const DOCK_STEP = 20;
const DOCK_PAGE_STEP = 100;

// The Stations map's controls, by key: 'map-<panel id>' for a panel, which is
// also the name of its pane (state.dockTab), and 'btn-<class>' for a plain
// button. Held here rather than read back off the DOM, because a control's
// place in the strip is where it stood in the map's corner, and only MapChrome
// knew that — it says so once, when it hands the control over (dockAdopt).
//
// An entry outlives the element in it. Every render of the Stations tab builds
// a new map with new controls, and the entry is where they land: a panel's
// pane and its strip button are the same two elements from one map to the
// next, so nothing the operator is looking at is taken away and put back, a
// strip button with focus keeps it, and the pane that was showing is still
// showing when the new map arrives. `state` says what the entry is doing:
//
//   held   the element is here, in the strip or in the pane
//   gap    its map has been taken down and the next has not built it yet — a
//          panel's pane and button stay listed through it, empty for as long
//          as a render takes, which is no frame at all
//   away   MapChrome has it back, because the side panel stopped taking the
//          map's controls, and it is in the map's corner. A phone was the one
//          case until the controls went into a rail there too; nothing says
//          no now (dockAcceptsPanels), and the state is kept because the host
//          contract has a release() and a host that honours it
const dockMapItems = new Map();   // key → { key, kind, state, el, pane, tab, icon, label, group, groupLabel, rank, order, scroll }

// Whether the Stations map has built its controls at least once this page load.
// Until it has, a map pane remembered from the last visit is taken on trust
// (dockHas); after, a pane no map builds any more is known to be gone.
let dockMapBuilt = false;

// Focus that was inside one of the Stations map's controls when the map was
// taken down to be built again, to be put back on the new one (dockSettle).
let dockMapRefocus = null;   // { key, id } — id: the focused element's own id, if it had one

// …and focus that was on ↺, the one control that stays in the map's corner, by
// the class its module finds it by. Noted by renderMain() before it writes the
// Stations tab over itself, because that takes the map's container — and ↺ in
// it — off the page before the map is taken down: by the time the side panel
// lets go of the old map's controls (dockDropMapItems), focus is already on
// <body>. Strip buttons are outside <main> and survive to that point; ↺ does
// not. dockSettle() gives it back.
let mapCornerRefocus = null;

function noteMapCornerFocus() {
  const a = document.activeElement;
  const inCorner = a && a !== document.body && a.closest && a.closest('#leaflet-map .leaflet-control-container');
  mapCornerRefocus = inCorner ? [...a.classList].find(c => c.startsWith('mn-map-')) || null : null;
}

// px the side panel was last laid out at, strip included, and the pane it was
// showing. What renderDock() compares against to decide whether the maps need
// re-measuring and whether the Stations pane has just come into view.
let dockLastW = null;
let dockLastShowing = null;

// The one piece of chrome that lives outside #help-panel and has to agree with
// it: the backdrop that dismisses the phone drawer. (The nav needs
// syncNavChrome to keep the header's ☰ in step as well; this panel keeps its
// only toggle inside itself at every width, so there is nothing else to sync.)
function syncHelpChrome() {
  const backdrop = document.getElementById('help-backdrop');
  if (backdrop) backdrop.hidden = !dockDrawerOpen();
}

// Whether the side panel is showing a drawer: on a phone, anything it shows is
// one — help off the edge tab, or a pane beside the Stations tab's rail — and
// it is one of the two drawers of which only one is ever open (the nav's is
// the other).
function dockDrawerOpen() {
  return isPhoneNav() && !!dockShowing();
}

// The phone's drawer put away, by its backdrop or by Escape, with focus on the
// strip button that opened it — which is still on screen after it has gone,
// as the edge tab or as a button in a rail that is out — or, where the rail
// came out with the drawer and has gone back with it, on ⋮, which brings both
// back.
function dockDrawerClose() {
  const showing = dockShowing();
  shutDock();
  dockFocusBack(dockTabFor(showing));
}

// Focus to `el` if it is on screen, and otherwise to what stands in for it: a
// phone's rail put away takes its buttons with it, and a button with no box
// refuses focus without a word, leaving it on <body> and the next Tab at the
// top of the page. ⋮ is the control that brings the rail back; the map is what
// the rail was beside, for a window where ⋮ is not drawn either.
function dockFocusBack(el) {
  const to = [el, document.getElementById('btn-side'), document.getElementById('leaflet-map')]
    .find(n => n && n.getClientRects().length);
  if (to) to.focus({ preventScroll: true });
}

// The id of the element a pane is, for aria-controls and for finding it again.
function dockPaneId(id) {
  return `dock-pane-${id}`;
}

// The side panel's element, with its skeleton built the first time anything
// asks for it.
function dockEl() {
  const panel = document.getElementById('help-panel');
  if (panel && !panel.querySelector('.dock-inner')) dockSkeleton(panel);
  return panel;
}

// The skeleton, once. The order inside .dock-inner is the order on screen, left
// to right: the width handle on the panel's inner edge, the panes, and the
// strip on the outer edge of the window — the outer edge because that is where
// the help rail's one button has always been, so the ❔ an operator has learnt
// to reach for is still where their hand goes.
//
// The strip is a labelled group of plain disclosure buttons rather than a
// tablist or a <nav>. A <nav> would be the page's second navigation landmark,
// and this is not navigation — nothing here changes what page you are on, only
// what is open beside it (`npm run shell` counts exactly one nav). And each
// button does what a disclosure does: it shows its pane, says so with
// aria-expanded, and pressed again it puts the pane away.
//
// The help pane keeps .help-inner, which is the class the rail's scroller has
// always had and the element `npm run shell` scrolls to prove every link in it
// can be reached at every window height. The Stations pane and the path tools'
// pane each carry their own h2, out of sight, so that the cards' h3s step from
// something when they are here — in <main> they step from the tab's own h2.
//
// The strip is written BEFORE the panes, although it is drawn after them on
// the panel's outer edge (styles.css puts it there with `order`). Focus follows
// the markup, not the picture: with the strip last, Tab from a button that had
// just opened its pane left the panel altogether — to <body>, then the skip
// link at the top of the page — and the pane could only be reached backwards,
// landing on its last link. The old rail's toggle came before its text for the
// same reason, and on a phone this is also what keeps the drawer's ✕ ahead of
// the drawer it closes.
//
// The help button's mark is a plain "?", not the ❔ emoji it briefly was. That
// emoji draws as a pale grey ornament whatever colour the button asks for —
// about 1.8:1 on the strip's tint in the light theme — while text takes the
// strip's own muted ink.
//
// The strip is a column of groups, the way the map's corner is (MapChrome): the
// side panel's own buttons first, then one group per corner group the map's
// controls came from, each labelled as that group is. Only the first is here
// from the start; syncDockStrip() makes the rest as their controls arrive.
function dockSkeleton(panel) {
  panel.innerHTML = `
    <div class="dock-inner">
      <div class="dock-resize" role="separator" tabindex="0" aria-orientation="vertical"
           aria-label="Side panel width" aria-controls="help-panel"
           title="Drag to make the side panel wider or narrower, or use the arrow keys"
           onpointerdown="dockResizeStart(event)" onkeydown="dockResizeKey(event)"></div>
      <div class="dock-strip" role="group" aria-label="Side panel" onkeydown="dockStripKey(event)">
        <div class="dock-group" data-group="foot">
          <button type="button" class="dock-tab help-toggle" data-dock="help"
                  aria-controls="${dockPaneId('help')}" aria-expanded="false"
                  onclick="toggleHelp()"><span class="dock-ico" aria-hidden="true">${Glyphs.rail('help')}</span><span
                  class="dock-x" aria-hidden="true">✕</span><span class="dock-name" aria-hidden="true">Help</span></button>
        </div>
      </div>
      <div class="dock-panes">
        <div class="help-inner dock-pane" id="${dockPaneId('help')}" data-dock="help" hidden>
          <div class="help-body"></div>
        </div>
        <div class="dock-pane dock-pane-stations" id="${dockPaneId('stations')}" data-dock="stations" hidden>
          <h2 class="sr-only">Stations — filters, station list and station details</h2>
        </div>
        <div class="dock-pane dock-pane-stations" id="${dockPaneId('paths')}" data-dock="paths" hidden>
          <h2 class="sr-only">Radio link — elevation profile, fade margin and link budget</h2>
        </div>
        <div class="dock-pane dock-pane-map dock-pane-places" id="${dockPaneId('places')}" data-dock="places" hidden>
          ${Places.paneHtml()}
        </div>
        <div class="dock-pane dock-pane-map dock-pane-twin" id="${dockPaneId('twin')}" data-dock="twin" hidden>
          ${DigitalTwin.paneHtml()}
        </div>
        <div class="dock-pane dock-pane-jobs" id="${dockPaneId('radio')}" data-dock="radio" hidden>
          ${dockJobPaneHtml('radio')}
        </div>
        <div class="dock-pane dock-pane-jobs" id="${dockPaneId('site')}" data-dock="site" hidden>
          ${dockJobPaneHtml('site')}
        </div>
      </div>
    </div>`;
}

// ── Which panes exist, and which one is showing ──────────────────────────────

// Whether the Stations cards are a pane here — and the path tools with them,
// which go wherever the cards go. The same condition the table's narrow column
// set follows (stationsSplitActive) plus the tab being open and a file being
// loaded — the cards are not drawn without one.
function dockStationsHere() {
  return state.activeTab === 'stations' && !!state.data && stationsSplitActive();
}

// Whether the Stations map's controls belong in the side panel right now —
// every one of them, whatever its pin says, but ↺, which is built to stay on
// the map and is never offered (MapChrome.button's `corner`). Always, now. A
// phone used to be the exception, where the side panel was only a drawer over
// the map it would be describing and the controls went back to its corner as
// flyouts; but at 44 px a finger's buttons are a column taller than a phone's
// map, which wrapped into two, and two columns over a 390 px map are a
// quarter of it that cannot be seen. So a phone gives them a rail of their
// own beside the map (renderDock, has-map-tools) and opens their panels as
// drawers from it. Full screen is no exception either: it keeps the side
// panel on screen beside the map (toggleMapFullscreen), so the tools stay
// where the operator's hand has learnt they are. MapChrome asks this of the
// Stations map's host (stationsDockHost) at every build and every redock, and
// would hand the controls back to the corner if it ever said no.
function dockAcceptsPanels() {
  return true;
}

// Whether the strip holds the Stations map's controls, or is about to: the
// Stations tab with a file loaded, the one tab whose map hands its controls
// over (and there is no map without a file). Asked before the map is built as
// well as after, because on a phone it decides whether the strip is a rail
// taking its width from the page or a tab on the screen's edge taking none —
// and Leaflet takes the map's size once, at L.map(), so the rail has to be
// there first (dockHas says the same of a pane's width).
function dockHoldsMapTools() {
  return state.activeTab === 'stations' && !!state.data;
}

// Whether one of the Stations map's controls is in the strip: its element is
// here, or — for a panel — its map is being built again and it is about to be.
// Only on the Stations tab, which is the one tab whose map hands its controls
// over; the entries outlive the tab (see dockMapItems), their buttons do not.
function dockMapListed(e) {
  if (state.activeTab !== 'stations') return false;
  // 'away' counts too once the host would take it back: a panel that went to
  // the map's corner and is coming back with the next build is about to be a
  // pane again, and the side panel has to be open at its final width before
  // L.map() takes its size (dockHas says why) — or the first fit is made
  // against a map ~420 px wider than it ends up, and the view comes up off
  // centre.
  if (e.kind !== 'panel' || !state.data) return e.state === 'held';
  return e.state === 'held' || e.state === 'gap' || (e.state === 'away' && dockAcceptsPanels());
}

// A map panel's pane counts as there while it is listed — including while its
// map is being built again, so that a render of the Stations tab keeps the side
// panel open on it at its final width *before* the map is built, rather than
// shutting it, building the map, then opening it again under the map and
// re-measuring it. Leaflet takes its size once, at L.map(), and a fit made
// against a width the page is about to lose is a view off by what it lost.
//
// Before the Stations map has built its controls once this page load there are
// no entries yet, and a pane remembered from the last visit is taken on trust
// for the same reason: the first build then lands in a panel already open at
// the width it will have.
function dockHas(id) {
  if (id === 'help') return true;
  if (id === 'stations' || id === 'paths') return dockStationsHere();
  if (id === 'places' || id === 'twin' || id === 'radio' || id === 'site') return dockHoldsMapTools();
  if (!id.startsWith('map-') || state.activeTab !== 'stations') return false;
  const e = dockMapItems.get(id);
  if (e) return dockMapListed(e);
  return !dockMapBuilt && !!state.data && dockAcceptsPanels();
}

// The pane the side panel would like to show. What was stored, except for a map
// pane that the Stations map, having been built, turns out not to make — an id
// from an older version of the app, say. A preference for a pane that can no
// longer exist anywhere is not a preference, and read literally it would leave
// the Stations tab opening with the side panel shut for no reason anyone could
// see; it reads as the default instead. A panel handed back to the map's
// corner is not that case: its entry is 'away', not gone, and the preference
// is kept for when it comes back. 'ar' is the same case by name: the AR
// station finder's pane, which is the 🔭 Look Around tab now, so a browser
// that last left the side panel on it opens on the Stations cards instead.
function dockPreferred() {
  const t = state.dockTab || 'stations';
  if (t === 'ar') return 'stations';
  return t.startsWith('map-') && dockMapBuilt && !dockMapItems.has(t) ? 'stations' : t;
}

// The pane on screen, or null for a shut panel. The preference is shown when it
// exists here; when it does not, the panel is shut here and the preference is
// left exactly as it was. On a phone, "open" is the drawer's own flag rather
// than dockOpen (core.js says why).
function dockShowing() {
  dockPhoneCheck();
  const t = dockPreferred();
  const open = isPhoneNav() ? state.dockDrawer : state.dockOpen;
  return open && dockHas(t) ? t : null;
}

// Whether the last look at the side panel was at a phone's width: null before
// the first look, which is the page loading.
let dockOnPhone = null;

// The window crossing into a phone's width, or leaving it, noticed by the first
// question asked of the side panel after it has — which is not always
// renderDock's: the resize handler asks syncHelpChrome first, and the phone
// breakpoint's own listener runs after both (init.js).
//
// A phone's drawer is only ever one somebody opened there (core.js), so every
// crossing puts it away — except over what the operator is working in, which
// comes with them rather than being hidden from under their caret: a pane
// they are in opens as the drawer, a card under the map (the cards leave it
// for the side panel at a phone's width) opens its pane as the drawer, and
// focus on a strip button brings the rail out for as long as the page lasts.
// Asked of the page as it is *before* the crossing has been painted — the
// pane still showing, the cards still under the map — because that is the
// only moment the answer is still on the page to be read.
function dockPhoneCheck() {
  const phone = isPhoneNav();
  if (phone === dockOnPhone) return;
  const came = dockOnPhone;
  dockOnPhone = phone;
  state.dockDrawer = false;
  if (!phone || came !== false) return;
  const a = document.activeElement;
  if (!a || a === document.body || !a.closest) return;
  const pane = a.closest('#help-panel .dock-pane');
  if (pane && !pane.hidden && state.dockOpen) {
    state.dockTab = pane.dataset.dock;
    state.dockDrawer = true;
  } else if (a.closest('#main-content #stations-cards')) {
    state.dockTab = a.closest('#stations-path-cards') ? 'paths' : 'stations';
    state.dockDrawer = true;
  } else if (a.closest('#help-panel .dock-strip') && dockHoldsMapTools()) {
    state.dockRail = true;
  }
}

// A phone's rail, on the Stations tab: whether it is out and taking its width
// from the map — because the operator put it out with ⋮, or because the map is
// full screen, where ⛶ in it is the way back and ⋮ is under the map…
function dockRailPinned() {
  return dockHoldsMapTools() && (state.dockRail || mapFullOnScreen());
}

// …and whether it is on screen at all: that, or out beside a drawer, which it
// is lit over the backdrop with and goes away with. `showing` is dockShowing().
function dockRailShown(showing) {
  return dockRailPinned() || (dockHoldsMapTools() && !!showing);
}

function helpShowing() {
  return dockShowing() === 'help';
}

// Everything in the strip right now, as the groups it stands in. On the
// Stations tab that is the rail by job (Option 4 of the side panel's second
// redesign, 2026-11): the names toggle at the top; four buttons — 📍 Stations
// (the cards), 🔎 Places, 📻 Radio and 🚩 Site, the last two each opening a
// list of their tools (DOCK_JOBS) rather than standing every tool in the rail;
// and a foot that stays at the bottom of the rail whatever is scrolled above
// it: 🧹 Clear the selection, ⛶ (the corner's `screen`), and ❔ last. What the
// map shows is not in the rail at all: it is one 🗺️ Map look button on the
// map itself (openMapLook), whose panes carry a row of tabs between them
// (syncDockSubnav), and 🔍 and ⛰️ stay on the map beside it (stationsMapPanels,
// `corner: true`). Everywhere else the strip is ❔ alone. Each item is either a
// pane's button ('tab', made and kept by syncDockStrip) or a plain button
// ('action', the element itself): 🧹, the names toggle, or ⛶.
function dockStripGroups() {
  const help = { key: 'help', kind: 'tab', icon: Glyphs.rail('help'), label: 'Help', name: 'Help' };
  if (!dockHoldsMapTools()) return [{ name: 'foot', label: '', items: [help] }];
  const groups = [];
  // The names toggle, a desktop's alone: a phone's rail is always icons.
  if (!isPhoneNav()) groups.push({ name: 'rail', label: '', items: [{ key: 'names', kind: 'action', el: dockNamesEl() }] });
  const jobs = [];
  if (dockStationsHere()) {
    jobs.push({ key: 'stations', kind: 'tab', icon: Glyphs.rail('stations'), name: 'Stations',
                label: 'Stations — filters, station list and station details' });
  }
  jobs.push({ key: 'places', kind: 'tab', icon: Glyphs.rail('places'), name: 'Places',
              label: 'Places — find a town, river, catchment, council area, survey mark or coordinate' });
  for (const id of ['radio', 'site']) {
    const j = DOCK_JOBS[id];
    jobs.push({ key: id, kind: 'tab', icon: Glyphs.rail(id), name: j.name, label: j.label });
  }
  groups.push({ name: 'jobs', label: 'Stations, places and tools', items: jobs });
  // 🧹 Clear the selection heads the foot: the side panel's own button rather
  // than MapChrome's, and one an operator reaches for whatever is scrolled.
  const foot = { name: 'foot', label: 'Selection, view and help', items: [{ key: 'clear', kind: 'action', el: dockClearEl() }] };
  // The map's own controls stand in the strip only when they belong to no job
  // and are not a way of showing the map: ⛶, the corner's `screen` group.
  const map = [...dockMapItems.values()]
    .filter(e => dockMapListed(e) && e.kind !== 'panel' && e.el && e.strip !== false && !dockJobOf(e.key)
                 && e.group !== 'show' && e.group !== 'tools' && e.group !== '3d')
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  for (const e of map) foot.items.push({ key: e.key, kind: 'action', el: e.el });
  foot.items.push(help);
  groups.push(foot);
  return groups;
}

// ── Jobs: the tools a rail button opens a list of ───────────────────────────
//
// 📻 Radio and 🚩 Site are panes of their own, each a list of the tools for
// that job: a button per tool with its name, what it does and what it needs
// picked first. Pressing one opens that tool's own pane, as its rail button
// used to, and the tool's pane carries a "← Radio" back to the list. The keys
// are the panes' keys — `map-<panel id>` for a tool the map hands over, the
// side panel's own `paths` and `twin` — and `btn-<class>` for a tool that is a
// plain button (ℹ️ What's here?), which is pressed for real. A tool the map
// hands over that no list names goes on the end of Site, so a new one is never
// lost; one in the corner's `show` group goes with Map look.
const DOCK_JOBS = {
  radio: {
    name: 'Radio',
    label: 'Radio — the best repeater, suspect repeaters, coverage, echoes, radio links, better sites, repeater comparison and licences',
    lead: 'What hears what, and where a radio would be heard best.',
    keys: ['map-bestrep', 'map-suspect', 'map-polar', 'map-multipath', 'paths', 'better', 'map-repcompare', 'map-acma'],
  },
  site: {
    name: 'Site',
    label: 'Site — before you dig, what is here, draw & measure, and the digital twin',
    lead: 'The ground at a station or a spot: what is under it, around it and how far.',
    keys: ['map-dig', 'btn-mn-map-here', 'map-draw', 'twin'],
  },
};

// Tools that answer one question three ways, listed once and opened on the
// way the operator used last, with tabs between them at the top of the pane:
// 🗼 Find a better site — a repeater moved or built (map-sites), a station
// moved (map-relocate), a spot along a river (map-riverscout). Each is still
// its own pane and its own module; only how they are found changed.
const DOCK_FAMILIES = {
  better: {
    job: 'radio', icon: 'sites', name: 'Find a better site',
    what: 'where a radio would be heard better: a repeater moved or built, a new home for a station, or a spot along a river',
    keys: ['map-sites', 'map-relocate', 'map-riverscout'],
    tabs: { 'map-sites': 'Move or build a repeater', 'map-relocate': 'Move a station', 'map-riverscout': 'Along a river' },
  },
};

// Which family a pane is in, or null.
function dockFamilyOf(key) {
  for (const [id, f] of Object.entries(DOCK_FAMILIES)) if (f.keys.includes(key)) return id;
  return null;
}

// A family's panes that are here now.
function dockFamilyKeys(fam) {
  return DOCK_FAMILIES[fam].keys.filter(key => { const e = dockMapItems.get(key); return !!e && dockMapListed(e) && e.kind === 'panel'; });
}

// A family opened from its job's list: the pane used last, or its first.
function openDockFamily(fam) {
  const keys = dockFamilyKeys(fam);
  const last = state.dockFamily && state.dockFamily[fam];
  const want = keys.includes(last) ? last : keys[0];
  if (want) setDockTab(want);
}

// What the map shows: the panes 🗺️ Map look opens, in the order of its tabs.
const DOCK_LOOK = ['map-display', 'map-history', 'map-legend', 'map-latency'];

// What each tool needs picked before it can answer, said on its button so
// nobody opens a tool to find out. Only where it is true every time.
const DOCK_NEEDS = {
  'map-bestrep': 'a station',
  'map-polar': 'a spot or a station',
  'map-multipath': 'a station',
  paths: 'two points',
  'map-relocate': 'a station',
  'map-riverscout': 'a station and a river',
  'map-repcompare': 'two or more repeaters',
  'map-dig': 'a spot or a line',
  'btn-mn-map-here': 'a spot',
  twin: 'a station',
};

// The side panel's own tools in a list, which are not the map's: the path
// tools and the twin. Name, what it does, and its picture.
const DOCK_JOB_OWN = {
  paths: { icon: 'paths', name: 'Radio link', what: 'the elevation profile and fade margin between two points, and the link budget' },
  twin: { icon: 'twin', name: 'Digital twin', what: 'open a station\'s twin, its scene settings, ground truth and the .glb for Blender' },
};

// Which job a pane or button is in — 'radio', 'site', 'look' — or null.
function dockJobOf(key) {
  if (!key) return null;
  for (const [id, j] of Object.entries(DOCK_JOBS)) if (j.keys.includes(key)) return id;
  const fam = dockFamilyOf(key);
  if (fam) return DOCK_FAMILIES[fam].job;
  if (DOCK_LOOK.includes(key)) return 'look';
  const e = dockMapItems.get(key);
  if (!e) return null;
  if (e.group === 'show' && e.kind === 'panel' && e.strip !== false) return 'look';
  if (e.group === 'tools') return 'site';
  return null;
}

// A job's keys as they stand now: its own, then the strays (above), in the
// corner's order — only those that are here to be pressed.
function dockJobKeys(job) {
  const own = job === 'look' ? DOCK_LOOK : DOCK_JOBS[job].keys;
  const extra = [...dockMapItems.values()]
    .filter(e => !own.includes(e.key) && !dockFamilyOf(e.key) && dockJobOf(e.key) === job)
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .map(e => e.key);
  return [...own, ...extra].filter(key => {
    if (DOCK_FAMILIES[key]) return dockFamilyKeys(key).length > 0;
    if (DOCK_JOB_OWN[key]) return dockHas(key);
    const e = dockMapItems.get(key);
    return !!e && dockMapListed(e) && (e.kind === 'panel' ? e.strip !== false : !!e.el);
  });
}

// Whether `key` is showing, or is the job of what is showing — the rail's
// 📻 stays lit while one of its tools is open.
function dockJobOn(key, showing) {
  return !!showing && (showing === key || dockJobOf(showing) === key);
}

function dockJobPaneHtml(job) {
  const j = DOCK_JOBS[job];
  return `<h2 class="dock-jobs-title">${esc(j.name)}</h2>
          <p class="dock-jobs-lead">${esc(j.lead)}</p>
          <div class="dock-jobs-list" role="group" aria-label="${esc(j.name)} tools"></div>
          <div class="dock-jobs-hold" hidden></div>`;
}

// One tool's button in a job's list. A pane's is that pane's button — the
// entry's `tab`, so focus handed to "the pane's button" lands here — and a
// plain button's stands in for it, the real one kept out of sight in the pane
// where its module still finds it and writes its state.
const dockJobBtns = new Map();
function dockJobBtn(key) {
  const e = dockMapItems.get(key);
  const own = DOCK_JOB_OWN[key] || DOCK_FAMILIES[key];
  let b = e && e.kind === 'panel' ? e.tab : dockJobBtns.get(key);
  if (b && !b.classList.contains('dock-job')) b = null;
  if (!b) {
    b = document.createElement('button');
    b.type = 'button';
    b.className = 'dock-job';
    b.dataset.dock = key;
    const label = own ? `${own.name} — ${own.what}` : (e && e.label) || '';
    const cut = label.indexOf(' — ');
    const name = own ? own.name : (e && e.name) || (cut > 0 ? label.slice(0, cut) : label);
    const what = own ? own.what : cut > 0 ? label.slice(cut + 3) : '';
    const icon = own ? Glyphs.rail(own.icon) : (e && e.icon) || '';
    const needs = DOCK_NEEDS[key];
    if (DOCK_FAMILIES[key]) {
      b.setAttribute('onclick', `openDockFamily('${key}')`);
    } else if (e && e.kind !== 'panel') {
      b.setAttribute('onclick', `dockJobPress('${key}')`);
    } else {
      b.setAttribute('aria-controls', dockPaneId(key));
      b.setAttribute('onclick', `toggleDockTab('${key}')`);
    }
    b.setAttribute('aria-label', label + (needs ? ` (needs ${needs})` : ''));
    b.innerHTML = `<span class="dock-job-ico" aria-hidden="true">${icon}</span>`
      + `<span class="dock-job-text" aria-hidden="true"><span class="dock-job-name">${esc(name)}</span>`
      + (what ? `<span class="dock-job-what">${esc(what)}</span>` : '')
      + (needs ? `<span class="dock-job-needs">Needs ${esc(needs)}</span>` : '')
      + '</span>';
    if (e && e.kind === 'panel') e.tab = b;
    else dockJobBtns.set(key, b);
  }
  return b;
}

// A plain button's tool pressed from its list: the real button pressed. On a
// phone the list is a drawer over the map the tool is waiting for a tap on,
// so the drawer goes.
function dockJobPress(key) {
  const e = dockMapItems.get(key);
  if (!e || !e.el) return;
  e.el.click();
  if (isPhoneNav() && dockShowing()) shutDock();
  else renderDock();
}

// Fill each job's list with what is here now. Cheap, and safe to repeat: it
// moves nothing that is already where it belongs.
function syncDockJobs() {
  for (const job of Object.keys(DOCK_JOBS)) {
    const pane = document.getElementById(dockPaneId(job));
    if (!pane) continue;
    const list = pane.querySelector('.dock-jobs-list');
    const hold = pane.querySelector('.dock-jobs-hold');
    const keys = dockHoldsMapTools() ? dockJobKeys(job) : [];
    const els = keys.map(dockJobBtn);
    for (const c of [...list.children]) if (!els.includes(c)) c.remove();
    els.forEach((el, i) => { if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null); });
    // The real plain buttons, kept where their modules find them.
    const real = keys.map(k => dockMapItems.get(k)).filter(e => e && e.kind !== 'panel' && e.el).map(e => e.el);
    for (const c of [...hold.children]) if (!real.includes(c)) c.remove();
    for (const el of real) if (el.parentNode !== hold) hold.appendChild(el);
  }
}

// The row at the top of a pane that belongs to a job: Map look's tabs between
// its panes, or a "← Radio" back to the list a tool was opened from. One
// element, moved to the top of whichever pane is showing, sticky there.
let dockSubnavEl = null;
function syncDockSubnav(showing) {
  const job = dockJobOf(showing);
  const pane = showing && document.getElementById(dockPaneId(showing));
  if (!job || !pane) { if (dockSubnavEl) dockSubnavEl.remove(); return; }
  const strip = document.querySelector('#help-panel .dock-strip');
  if (!dockSubnavEl) {
    dockSubnavEl = document.createElement('div');
    dockSubnavEl.className = 'dock-subnav';
  }
  const nav = dockSubnavEl;
  nav.dataset.job = job;
  let els;
  if (job === 'look') {
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', 'Map look');
    const title = nav.querySelector(':scope > .dock-subnav-title') || Object.assign(document.createElement('span'), {
      className: 'dock-subnav-title', textContent: 'Map look' });
    const tabs = dockJobKeys('look').map(key => {
      const e = dockMapItems.get(key);
      const b = dockTabEl(strip, { key, kind: 'tab', icon: e.icon, label: e.label, name: e.name, entry: e });
      const on = showing === key;
      b.setAttribute('aria-label', e.label);
      b.title = e.label;
      b.setAttribute('aria-expanded', String(on));
      b.classList.toggle('is-on', on);
      return b;
    });
    els = [title, ...tabs];
  } else {
    nav.removeAttribute('role');
    nav.removeAttribute('aria-label');
    let back = nav.querySelector(':scope > .dock-back');
    if (!back) {
      back = document.createElement('button');
      back.type = 'button';
      back.className = 'dock-back';
    }
    back.setAttribute('onclick', `setDockTab('${job}')`);
    back.textContent = `← All ${DOCK_JOBS[job].name.toLowerCase()} tools`;
    back.title = `Back to the list of ${DOCK_JOBS[job].name.toLowerCase()} tools`;
    els = [back];
    // A family's panes: its name, and a tab for each way of asking.
    const fam = dockFamilyOf(showing);
    if (fam) {
      const f = DOCK_FAMILIES[fam];
      if (!state.dockFamily) state.dockFamily = {};
      state.dockFamily[fam] = showing;
      nav.setAttribute('role', 'group');
      nav.setAttribute('aria-label', f.name);
      let title = nav.querySelector(':scope > .dock-subnav-title');
      if (!title) title = Object.assign(document.createElement('span'), { className: 'dock-subnav-title' });
      title.textContent = f.name;
      els.push(title, ...dockFamilyKeys(fam).map(key => {
        const e = dockMapItems.get(key);
        const b = dockTabEl(strip, { key, kind: 'tab', icon: e.icon, label: e.label, name: f.tabs[key] || e.name, entry: e });
        const name = b.querySelector('.dock-name');
        if (name && f.tabs[key]) name.textContent = f.tabs[key];
        const on = showing === key;
        b.setAttribute('aria-label', `${f.tabs[key] || e.name} — ${e.label}`);
        b.title = e.label;
        b.setAttribute('aria-expanded', String(on));
        b.classList.toggle('is-on', on);
        return b;
      }));
    }
  }
  for (const c of [...nav.children]) if (!els.includes(c)) c.remove();
  els.forEach((el, i) => { if (nav.children[i] !== el) nav.insertBefore(el, nav.children[i] || null); });
  if (pane.firstChild !== nav) pane.insertBefore(nav, pane.firstChild);
}

// The button that stands for a pane now: its own if it is on screen, else its
// job's in the rail (a tool's button is in a list that has gone), else Map
// look's on the map.
function dockTabFor(key) {
  if (!key) return null;
  const own = document.querySelector(`#help-panel [data-dock="${CSS.escape(key)}"]:is(.dock-tab, .dock-job)`);
  if (own && own.getClientRects().length) return own;
  const job = dockJobOf(key);
  if (job === 'look') return document.querySelector('.mn-map-look');
  return job ? document.querySelector(`#help-panel .dock-strip .dock-tab[data-dock="${job}"]`) : own;
}

// 🗺️ Map look, the button on the map: the pane it opened last (Layers the
// first time), or, pressed while one of them is showing, the side panel shut.
function openMapLook() {
  const showing = dockShowing();
  if (dockJobOf(showing) === 'look') { shutDock(); return; }
  const keys = dockJobKeys('look');
  const want = keys.includes(state.dockLook) ? state.dockLook : keys[0];
  if (want) setDockTab(want);
}

// Its state, written with the rail's: pressed while a look pane is showing,
// ringed while one of them has something on and is not.
function syncMapLookBtn(showing) {
  const look = dockJobOf(showing) === 'look';
  if (look) state.dockLook = showing;
  const live = !look && dockHoldsMapTools() && dockJobKeys('look').some(dockToolLive);
  for (const b of document.querySelectorAll('.mn-map-look')) {
    b.setAttribute('aria-expanded', String(look));
    if (b.classList.contains('is-on') !== look) b.classList.toggle('is-on', look);
    if (b.classList.contains('is-live') !== live) b.classList.toggle('is-live', live);
    dockLiveTitle(b, live);
  }
}

// The rail's width in px: the names' width when they are showing, the strip's
// own otherwise. What the side panel takes out of the row is worked out from
// this (dockTakes, dockWidthRange), so the map is measured against the rail it
// actually has.
function dockRailPx() {
  return dockNamesShown() ? dockCssPx('--mn-rail-names', 216) : dockCssPx('--mn-help-rail', 56);
}

// Whether the rail is wearing its names now: asked for, on a desktop, on the
// one tab whose strip is a rail of the map's tools. Everywhere else the strip
// is ❔ alone, and a column of names for one button is not worth its width.
function dockNamesShown() {
  return !!state.dockNames && !isPhoneNav() && dockHoldsMapTools();
}

// ── How wide ─────────────────────────────────────────────────────────────────

// A custom property in px, read as a number.
function dockCssPx(name, fallback) {
  const v = parseFloat(cssVar(name, ''));
  return isFinite(v) ? v : fallback;
}

// How wide the pane may be at this window width. The rule is DOCK_MAIN_MIN:
// whatever the side panel takes, the page keeps 400 px of it, so the Stations
// map beside the pane never becomes a strip. The nav's width is read from its
// tokens and its *state* rather than from its box, because the nav may be
// half-way through its own slide when this is asked.
//
// Below the width at which that rule leaves no pane worth having — a tablet in
// portrait, where 400 px of page is most of the window — the pane may take up
// to 55 % of the room instead. There is no map beside it there (the Stations
// cards fold under the map below `lg`, and with them the reason for the rule),
// and what it squeezes is prose, which wraps. Either way the panel never
// reaches the window's edge from the nav's, so the page never scrolls sideways.
function dockWidthRange() {
  const vw = document.documentElement.clientWidth || window.innerWidth || 0;
  const navW = isPhoneNav() ? 0
    : state.navCollapsed ? dockCssPx('--mn-nav-rail', 56) : dockCssPx('--mn-nav', 236);
  const room = Math.max(0, vw - navW - dockRailPx());
  const max = Math.max(0, Math.round(Math.max(room - DOCK_MAIN_MIN, room * 0.55)));
  return { min: Math.min(DOCK_MIN_W, max), max };
}

// The pane's width now: what the operator left it at, inside what the window
// allows.
function dockWidth() {
  const r = dockWidthRange();
  return Math.max(r.min, Math.min(r.max, Math.round(state.dockW) || DOCK_DEFAULT_W));
}

// Put the width on the panel and on the handle's value. The panel's box reads
// it as --mn-dock-w (styles.css), set here as a custom property rather than as
// a width so the phone breakpoint can go on ignoring it, and the separator
// carries it in the same px the operator is moving it in.
//
// And the whole panel's width, strip included, as --mn-side-w on the root —
// for the one thing outside the panel that has to meet its edge exactly: the
// full-screen map, which stops where the side panel starts (styles.css,
// .map-panel.is-full). Written on every call rather than only in full screen,
// so the frame that enters full screen already has the right figure.
function syncDockWidth() {
  const panel = document.getElementById('help-panel');
  if (!panel) return 0;
  const r = dockWidthRange();
  const w = dockWidth();
  panel.style.setProperty('--mn-dock-w', `${w}px`);
  document.documentElement.style.setProperty('--mn-side-w', `${dockTakes(dockShowing(), w)}px`);
  const handle = panel.querySelector('.dock-resize');
  if (handle) {
    handle.setAttribute('aria-valuemin', String(r.min));
    handle.setAttribute('aria-valuemax', String(r.max));
    handle.setAttribute('aria-valuenow', String(w));
    handle.setAttribute('aria-valuetext', `${w} pixels wide`);
  }
  return w;
}

// The width the panel takes out of the row, strip included. On a phone a pane
// is a drawer over the page and takes none, so it is the rail's width while
// the rail is out beside the Stations map, and 0 anywhere else: a rail out
// only beside a drawer is over the page with it, and on every other tab the
// strip is a tab on the screen's edge.
function dockTakes(showing, w) {
  const rail = dockRailPx();
  if (isPhoneNav()) return dockRailPinned() ? rail : 0;
  return showing ? rail + w : rail;
}

// ── Painting it ──────────────────────────────────────────────────────────────

// Everything about the side panel that follows from state, written onto the
// elements that are already there. Safe to call as often as anything likes —
// it creates nothing that exists and moves nothing that is where it belongs —
// which is what lets every path that changes a pane just call it rather than
// working out which parts it touched.
//
//   instant    no slide. For changes that are part of something bigger: a tab
//              switch, a render of the Stations tab, a card being brought into
//              view, a window resize. A slide there is a map measured against
//              a width that is still moving.
//   remeasure  false when the caller re-measures the maps itself, or builds
//              them afterwards: the nav (which slides at the same moment and
//              waits the same slide out), and a tab switch or a Stations render
//              (whose map is built after this, at the width this has just set).
//              Otherwise the maps are re-measured once the width has settled —
//              after the slide, or at once for an instant change — and only
//              when it actually moved. Once per change, which `npm run
//              registry` counts.
//
// Focus is never moved from here, and nothing is announced: a repaint is not
// something the operator did.
function renderDock(opts = {}) {
  const panel = dockEl();
  if (!panel) return;
  const showing = dockShowing();
  const w = dockWidth();
  const takes = dockTakes(showing, w);
  const moved = dockLastW !== null && takes !== dockLastW;
  // Full screen is always instant: the map's edge there is the panel's edge,
  // set from --mn-side-w in one step, and a panel sliding beside a map that has
  // already moved is a gap or an overlap for as long as the slide lasts.
  const instant = (!!opts.instant || mapFullOnScreen()) && moved && panel.classList.contains('help-ready');
  if (instant) panel.classList.add('dock-instant');

  panel.classList.toggle('collapsed', !showing);
  // The rail with its names beside its icons (styles.css): its width is
  // --mn-rail-names then, which dockTakes() has just counted.
  panel.classList.toggle('rail-names', dockNamesShown());
  // What makes a phone's strip a rail beside the map rather than a tab on the
  // screen's edge (styles.css). Set at every width, and read only below `xs`.
  panel.classList.toggle('has-map-tools', dockHoldsMapTools());
  // …and whether that rail is on screen, and whether it takes the map's width
  // or stands over the page beside a drawer. A phone's alone, like ⋮.
  const phone = isPhoneNav();
  panel.classList.toggle('rail-shown', phone && dockRailShown(showing));
  panel.classList.toggle('rail-pinned', phone && dockRailPinned());
  syncSideToggle(showing);
  syncDockWidth();
  syncDockStrip(showing);
  for (const pane of panel.querySelectorAll('.dock-pane')) pane.hidden = pane.dataset.dock !== showing;
  // The twin's pane is written once and kept true by id; coming into view is
  // one of the moments it is brought up to date (a stations file loaded since,
  // a twin opened or put away while it was shut).
  if (showing === 'twin' && dockLastShowing !== 'twin') DigitalTwin.syncPane();
  // ⏱️ Latency's pane, likewise: coming into view is when it asks for what is
  // stale — and, the first time in a session, turns its view on (map-latency.js).
  if (showing === 'map-latency' && dockLastShowing !== 'map-latency') MapLatency.shown();
  syncHelpChrome();

  // Same reason renderTabs() does this — a map built on the opening render must
  // not measure itself against a panel that is still sliding. The class is its
  // own flag and survives every repaint.
  if (!panel.classList.contains('help-ready')) {
    void panel.offsetWidth;
    panel.classList.add('help-ready');
  }
  if (instant) {
    void panel.offsetWidth;
    panel.classList.remove('dock-instant');
  }

  // The panel just took width from the main area or gave some back, and
  // Leaflet only watches the window — the trap the nav documents. On a phone
  // that is only ever the rail coming or going: a drawer floats, and opening
  // or shutting one moves nothing.
  if (moved && opts.remeasure !== false) {
    if (instant || !panel.classList.contains('help-ready')) invalidateMapSizes(0);
    else dockAfterSlide(panel);
  }
  dockLastW = takes;

  // The search box grows to fit what was pasted into it, and a box measured
  // while its pane was hidden measured nothing (autoGrowSearch) — so it is
  // measured again the moment the cards come into view.
  if (showing === 'stations' && dockLastShowing !== 'stations') {
    document.querySelectorAll('#stations-filter-card .filter-search').forEach(autoGrowSearch);
  }
  dockLastShowing = showing;
  // The station goes into the panel when it opens, and back onto the map
  // when it is shut (#299).
  stnDockFollow();
}

// ⋮, at the right-hand end of the banner: a phone's way to the side panel on
// the Stations tab, where the rail is put away until it is asked for. The one
// piece of the side panel outside it — the header had no slot on the right
// when this panel was first given a toggle, and on the Stations tab a phone
// now has one to give it: the station count the banner carries goes to one
// line, and the map gets the rows it wrapped to. Drawn only there; every other
// tab keeps its ❔ on the screen's edge. Pressed with anything of the side
// panel on screen it puts all of it away, and otherwise it brings the rail out.
function syncSideToggle(showing) {
  const b = document.getElementById('btn-side');
  if (!b) return;
  const here = isPhoneNav() && dockHoldsMapTools();
  const on = here && dockRailShown(showing);
  // A focused ⋮ that is about to stop being drawn — the window widening past
  // a phone's, the tab going — hands focus to the side panel's own first
  // button, which is on screen at every width.
  if (!here && !b.hidden && document.activeElement === b) {
    const help = document.querySelector('#help-panel .help-toggle');
    b.hidden = true;
    if (help) help.focus({ preventScroll: true });
  }
  b.hidden = !here;
  b.classList.toggle('on', on);
  b.setAttribute('aria-expanded', String(on));
  b.title = on ? 'Put the side panel away'
    : 'Side panel: the station list, the filters and the map\'s tools';
}

// ⋮ pressed. Out, the rail stands beside the map until ⋮ puts it away again —
// remembered, because an operator who wants the tools always at hand wants
// them there on the next visit too. Away, it takes whatever drawer was open
// with it: a drawer beside a rail that has gone would be a pane with no way to
// switch it. Focus stays on ⋮, which is still where it was.
function toggleDockRail() {
  if (!dockHoldsMapTools()) return;
  const out = dockRailShown(dockShowing());
  state.dockRail = !out;
  try { localStorage.setItem('mn-dock-rail', state.dockRail ? 'shown' : 'hidden'); } catch (_) {}
  if (out && dockShowing()) shutDock();
  else renderDock();
}

// Re-measure the maps once the panel's width has finished sliding — on the
// slide's own transitionend rather than on a timer guessed to outlast it. The
// nav's timer (NAV_TRANSITION_MS + 40) is right on an idle machine and wrong on
// a busy one, where the slide finishes late and the map is measured part-way:
// a map one pixel wider than Leaflet thinks takes every click one pixel off,
// and nothing looks wrong. The timer is still here, longer, for a slide that
// never runs (a width that did not actually change, a transition switched off)
// — whichever comes first does the measuring, once.
let dockSlideDone = null;
function dockAfterSlide(panel) {
  if (dockSlideDone) dockSlideDone(false);
  let timer = null;
  const onEnd = e => { if (e.target === panel && e.propertyName === 'width') finish(true); };
  const finish = (measure) => {
    panel.removeEventListener('transitionend', onEnd);
    clearTimeout(timer);
    dockSlideDone = null;
    if (measure) liveMaps().forEach(m => { try { m.invalidateSize(); } catch (_) {} });
  };
  panel.addEventListener('transitionend', onEnd);
  timer = setTimeout(() => finish(true), HELP_TRANSITION_MS + 400);
  dockSlideDone = finish;
}

// The strip, reconciled with what is in it now: a group made for a new group, a
// button made for a new pane, whatever has gone taken out, and the rest put in
// order. Buttons that are already there are left where they are and only have
// their attributes written — a button that is replaced is a button that loses
// focus, and the one most likely to have it is the one that was just pressed.
// A pane's button is kept on its entry for the same reason, so that a map built
// again finds the button it had rather than a new one in its place.
//
// A section that folds (dockStripGroups) leads with its heading, a button of
// its own that only the rail with its names on draws (styles.css, .dock-fold);
// with icons alone the hairline between groups is the heading.
//
// The map's own buttons are MapChrome's, and are only ever *moved* here: this
// writes nothing on them. Their modules keep them in step (their labels, their
// aria-pressed, the camera pair's `hidden`), wherever they are standing.
function syncDockStrip(showing) {
  const strip = document.querySelector('#help-panel .dock-strip');
  if (!strip) return;
  const phone = isPhoneNav();
  // A phone's strip is a tab on the screen's edge except where it is a rail,
  // on the Stations tab (renderDock).
  const edgeTab = phone && !dockHoldsMapTools();
  const groups = dockStripGroups();
  const had = document.activeElement;
  const names = groups.map(g => g.name);
  for (const box of [...strip.querySelectorAll(':scope > .dock-group')]) {
    if (!names.includes(box.dataset.group)) box.remove();
  }
  groups.forEach((g, gi) => {
    let box = strip.querySelector(`:scope > .dock-group[data-group="${CSS.escape(g.name)}"]`);
    if (!box) {
      box = document.createElement('div');
      box.className = 'dock-group';
      box.dataset.group = g.name;
    }
    // A labelled group, so that a screen reader is told "Tools" where a
    // sighted operator is shown a heading or a hairline. ❔ alone needs no
    // name: the strip is it.
    if (g.label) {
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', g.label);
    } else {
      box.removeAttribute('role');
      box.removeAttribute('aria-label');
    }
    if (strip.children[gi] !== box) strip.insertBefore(box, strip.children[gi] || null);
    const els = g.items.map(it => (it.kind === 'action' ? it.el : dockTabEl(strip, it)));
    for (const c of [...box.children]) if (!els.includes(c)) c.remove();
    els.forEach((el, i) => { if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null); });
    g.items.forEach(it => {
      if (it.kind !== 'tab') return;
      const b = dockTabEl(strip, it);
      // A job's button stays lit while one of its tools is open: that is where
      // the operator is, and pressing it goes back to the list.
      const on = dockJobOn(it.key, showing);
      // On a phone's edge tab the open help pane is a drawer and this button
      // is the tab on its edge, so it is the drawer's close button and says
      // so. Everywhere else — a phone's rail included, where the button stays
      // in the rail beside its drawer and wears its own icon lit — the name
      // stays the pane's name and aria-expanded carries the state; the tooltip
      // says what a second press does, because "shut the whole panel" is not
      // what a sighted user expects a tab to do until told.
      const closing = on && edgeTab && it.key === 'help';
      const label = closing ? 'Close help' : it.label;
      b.setAttribute('aria-label', label);
      b.title = !on || edgeTab ? label
        : `${label} — press again to ${phone ? 'put it away' : 'hide the side panel'}`;
      b.setAttribute('aria-expanded', String(on));
      b.classList.toggle('is-on', on);
      if (it.key === 'help') b.classList.toggle('is-closing', closing);
    });
  });
  syncDockNamesEl();
  syncDockJobs();
  syncDockSubnav(showing);
  syncDockLive();
  dockWatchFoot(strip.querySelector(':scope > .dock-group[data-group="foot"]'));
  if (had && had !== document.activeElement && strip.contains(had)) had.focus({ preventScroll: true });
}

// ── Which tools have something on ────────────────────────────────────────────
// A rail button says two different things, and until November 2026 it could
// only say one. **Its pane is open** — the gold tile (.is-on), as ever. **The
// tool has something on** — a result on the map, ends picked, a mode armed, the
// map in 3-D — while its pane is *not* the one showing: a gold ring round its
// ordinary tile (.is-live), so that a finder's answer left on the map, or the
// 3-D view, is still accounted for in the rail once another pane is opened
// over it. Both at once is the gold tile alone: the pane is in front of you.
//
// What "on" means for each pane is said here, by the pane's key, in the
// modules' own words. A tool built later says it for itself where it makes its
// panel — MapChrome.panel(map, { …, live: () => boolean, clear: () => void })
// — and both this and 🧹 (clearStationsMapMarks) find it there, with no line
// to add here.
const DOCK_LIVE = {
  places:         () => Places.live(),
  paths:          () => !!(state.link && (state.link.a || state.link.b || state.link.picking)),
  twin:           () => MapTwin.active(),
  'map-draw':     () => !!(state.draw && (state.draw.tool || state.draw.shapes.length)),
  'map-latency':  () => MapLatency.on(),
  'map-polar':    () => MapPolar.active(),
  'map-multipath': () => typeof MapMultipath !== 'undefined' && MapMultipath.active(),
  'map-sites':    () => MapSites.live(),
  'map-relocate': () => MapRelocate.live(),
  'map-bestrep':  () => MapBestRepeater.live(),
  'map-suspect':  () => typeof MapSuspect !== 'undefined' && MapSuspect.live(),
  'btn-mn-map-here': () => MapHere.armed(),
  better:         () => dockFamilyKeys('better').some(dockToolLive),
};

// A tool on the Stations tab, opened from anywhere — the search (palette.js):
// the tab first, then, once its map has handed its controls over, the tool's
// pane, its family's, Map look's, or its button pressed.
function openStationsTool(key) {
  if (state.activeTab !== 'stations') switchTab('stations');
  let tries = 0;
  const step = () => {
    if (state.activeTab !== 'stations') return;
    if (DOCK_FAMILIES[key] && dockFamilyKeys(key).length) { openDockFamily(key); return; }
    if (key === 'look' && dockJobKeys('look').length) { openMapLook(); return; }
    if (key.startsWith('corner-')) {
      const b = document.querySelector(`.mn-mapbar .${CSS.escape(key.slice(7))}`);
      if (b) { b.click(); return; }
    } else if (key.startsWith('btn-')) {
      const e = dockMapItems.get(key);
      if (e && e.el) { e.el.click(); return; }
    } else if (dockHas(key) && (!key.startsWith('map-') || dockMapItems.has(key))) {
      setDockTab(key);
      return;
    }
    if (++tries < 50) setTimeout(step, 100);
  };
  setTimeout(step, 0);
}

// The Stations tab's tools as the search finds them (palette.js): the words a
// person might type for each, beyond its name.
const STATIONS_TOOLS = [
  { key: 'map-bestrep', icon: 'bestrep', name: 'Best repeater', where: 'Radio', find: 'which repeater hears heard best base route' },
  { key: 'map-polar', icon: 'coverage', name: 'Radio coverage', where: 'Radio', find: 'coverage range polar hear reach around' },
  { key: 'map-multipath', icon: 'multipath', name: 'Echoes', where: 'Radio', find: 'echoes multipath reflection bounce scatter ray interference fade mountain ripple delay' },
  { key: 'paths', icon: 'paths', name: 'Radio link', where: 'Radio', find: 'link profile elevation fade margin budget fresnel line of sight between two points' },
  { key: 'better', icon: 'sites', name: 'Find a better site', where: 'Radio', find: 'better site move build new repeater relocate station river riverside hilltop' },
  { key: 'map-sites', icon: 'sites', name: 'Move or build a repeater', where: 'Radio › Find a better site', find: 'move new repeater build site finder hilltop' },
  { key: 'map-relocate', icon: 'relocate', name: 'Move a station', where: 'Radio › Find a better site', find: 'relocate move station new home' },
  { key: 'map-riverscout', icon: 'riverscout', name: 'Along a river', where: 'Radio › Find a better site', find: 'river riverside gauge strip along' },
  { key: 'map-repcompare', icon: 'repcompare', name: 'Repeater comparison', where: 'Radio', find: 'compare repeaters both carry' },
  { key: 'map-acma', icon: 'acma', name: 'ACMA licences', where: 'Radio', find: 'acma licence license licences area register' },
  { key: 'map-dig', icon: 'dig', name: 'Before you dig', where: 'Site', find: 'dig power lines cables pipes trench easement property soils underground' },
  { key: 'btn-mn-map-here', icon: 'here', name: 'What’s here?', where: 'Site', find: 'what here spot point click identify' },
  { key: 'map-draw', icon: 'draw', name: 'Draw & measure', where: 'Site', find: 'draw measure distance area line shape kml' },
  { key: 'twin', icon: 'twin', name: 'Digital twin', where: 'Site', find: 'twin 3d glb blender scene' },
  { key: 'map-display', icon: 'layers', name: 'Layers', where: 'Map look', find: 'layers base map satellite overlay labels views rivers contours' },
  { key: 'map-history', icon: 'history', name: 'Imagery over time', where: 'Map look', find: 'history imagery over time old photos 1943 past years aerial' },
  { key: 'map-legend', icon: 'legend', name: 'Legend', where: 'Map look', find: 'legend key colours symbols what pins mean' },
  { key: 'map-latency', icon: 'latency', name: 'Latency & signal', where: 'Map look', find: 'latency fresh freshness signal snr colour pins protocol alert2' },
  { key: 'corner-mn-map-3d', icon: 'view3d', name: '3-D view', where: 'the map', find: '3d three dimensional tilt terrain relief' },
  { key: 'corner-mn-map-magnify', icon: 'magnify', name: 'Magnifier', where: 'the map', find: 'magnifier magnify zoom glass closer' },
];

function dockToolLive(key) {
  try {
    if (DOCK_LIVE[key]) return !!DOCK_LIVE[key]();
    const e = dockMapItems.get(key);
    return !!(e && typeof e.live === 'function' && e.live());
  } catch (_) { return false; }   // a module not on the page has nothing on
}

// The rings, and ⛰️'s dress, brought into step. Cheap enough to be asked
// often — a dozen getters and as many class toggles that mostly change nothing
// — because a tool's state changes in its own module, in a dozen places each,
// and none of them should have to know there is a rail: it is asked whenever
// the strip is painted, after every press and key on the page, and a few times
// a second while the Stations rail is up, for the finder that takes ten
// seconds to answer.
const DOCK_LIVE_SAYS = ' — on now';

function syncDockLive() {
  const strip = document.querySelector('#help-panel .dock-strip');
  if (!strip) return;
  dockLiveWatch();
  const tools = dockHoldsMapTools();
  const showing = dockShowing();
  // Every pane's button in the panel — the rail's, a job's list's, Map look's
  // tabs — ringed while its tool has something on and is not the one showing.
  // A job's button in the rail is ringed while any of its tools is, unless one
  // of them is open (it is lit then).
  for (const b of document.querySelectorAll('#help-panel [data-dock]:is(.dock-tab, .dock-job)')) {
    const key = b.dataset.dock;
    const live = tools && !dockJobOn(key, showing)
      && (DOCK_JOBS[key] ? dockJobKeys(key).some(dockToolLive)
        : DOCK_FAMILIES[key] ? dockFamilyKeys(key).some(dockToolLive) : dockToolLive(key));
    if (b.classList.contains('is-live') !== live) b.classList.toggle('is-live', live);
    dockLiveTitle(b, live);
    // A plain button's stand-in says what the real one says: pressed or not.
    const real = b.classList.contains('dock-job') && dockMapItems.get(key);
    if (real && real.kind !== 'panel' && real.el) {
      const p = real.el.getAttribute('aria-pressed');
      if (p === null) b.removeAttribute('aria-pressed');
      else if (b.getAttribute('aria-pressed') !== p) b.setAttribute('aria-pressed', p);
    }
  }
  syncMapLookBtn(showing);
  // ⛰️: gold while its pane is the one showing, ringed while the map is in 3-D
  // behind another pane or none. In the map's corner it is the corner's split
  // button, lit while 3-D is on.
  const on3d = typeof Map3D !== 'undefined' && Map3D.active();
  for (const b of document.querySelectorAll('.mn-map-3d')) {
    // In the strip, or on the map beside a side panel that holds its settings
    // (`corner: true` since the rail went by job): either way it opens a pane.
    const inStrip = strip.contains(b) || dockHas('map-3d');
    const open = inStrip && showing === 'map-3d';
    const lit = inStrip ? open : on3d;
    const live = inStrip && on3d && !open;
    if (b.classList.contains('is-on') !== lit) b.classList.toggle('is-on', lit);
    if (b.classList.contains('is-live') !== live) b.classList.toggle('is-live', live);
    if (inStrip) b.setAttribute('aria-expanded', String(open));
    else b.removeAttribute('aria-expanded');
    dockLiveTitle(b, live);
  }
}

// "— on now" on the end of a ringed button's tooltip, so the ring is not the
// only thing saying it, and off again with the ring.
function dockLiveTitle(b, live) {
  const t = b.title || '';
  const has = t.endsWith(DOCK_LIVE_SAYS);
  if (live && !has) b.title = t + DOCK_LIVE_SAYS;
  else if (!live && has) b.title = t.slice(0, -DOCK_LIVE_SAYS.length);
}

let dockLiveTimer = 0;
let dockLiveQueued = false;

function dockLiveSoon() {
  if (dockLiveQueued) return;
  dockLiveQueued = true;
  requestAnimationFrame(() => { dockLiveQueued = false; syncDockLive(); });
}

// Wired the first time the strip is painted (syncDockLive), not as this file
// loads: nothing here runs at load (test/toplevel.mjs).
function dockLiveWatch() {
  if (dockLiveTimer) return;
  document.addEventListener('click', dockLiveSoon, true);
  document.addEventListener('keyup', dockLiveSoon, true);
  dockLiveTimer = window.setInterval(() => {
    if (!document.hidden && state.activeTab === 'stations') syncDockLive();
  }, 500);
}

// The foot stays at the bottom of the rail while the sections scroll under it
// (styles.css), and a button brought into view — by focus, or by the arrow
// keys walking the strip — must not land under it: the strip keeps the foot's
// height as its scroll padding, which every scroll into view respects. Kept
// by a ResizeObserver, because the foot grows and shrinks without the side
// panel being painted (the camera pair coming and going with the 3-D view).
let dockFootObs = null;
let dockFootBox = null;

function dockWatchFoot(box) {
  if (box && box !== dockFootBox && typeof ResizeObserver !== 'undefined') {
    if (!dockFootObs) dockFootObs = new ResizeObserver(() => dockFootPad());
    if (dockFootBox) dockFootObs.unobserve(dockFootBox);
    dockFootObs.observe(box);
    dockFootBox = box;
  }
  dockFootPad();
}

function dockFootPad() {
  const strip = document.querySelector('#help-panel .dock-strip');
  if (!strip) return;
  const foot = strip.querySelector(':scope > .dock-group[data-group="foot"]');
  const sticky = !!foot && getComputedStyle(foot).position === 'sticky';
  const pad = sticky ? `${Math.ceil(foot.getBoundingClientRect().height)}px` : '';
  if (strip.style.scrollPaddingBottom !== pad) strip.style.scrollPaddingBottom = pad;
}

// A pane's button: the one already in the strip, the one its map entry kept, or
// a new one. Made here, never by MapChrome — the panel's own icon is a flyout's
// disclosure and is hidden in the side panel, and this is the side panel's.
// Its name is drawn beside its icon only when the rail shows names; the
// accessible name is the label, which contains it.
function dockTabEl(strip, it) {
  let b = it.entry ? it.entry.tab
    : strip.querySelector(`.dock-tab[data-dock="${CSS.escape(it.key)}"]`);
  if (!b) {
    b = document.createElement('button');
    b.type = 'button';
    b.className = 'dock-tab';
    b.dataset.dock = it.key;
    b.setAttribute('aria-controls', dockPaneId(it.key));
    b.setAttribute('onclick', `toggleDockTab('${it.key}')`);
    b.innerHTML = `<span class="dock-ico" aria-hidden="true">${it.icon}</span>`
                + `<span class="dock-name" aria-hidden="true">${esc(it.name || it.label)}</span>`;
    if (it.entry) it.entry.tab = b;
  }
  return b;
}

// 🧹 Clear the selection (clearStationsMapSelection): made once and kept, so
// the button just pressed is the one still in the strip and keeps its focus.
// Dressed as the map's own plain buttons are in the strip (.mn-mapctl-btn) —
// it does one thing and opens nothing, so it carries no aria-expanded.
let dockClearBtn = null;

function dockClearEl() {
  if (dockClearBtn) return dockClearBtn;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mn-mapctl-btn mn-map-clear';
  b.title = 'Clear the selection — deselects the station and any link, takes off everything drawn on the map and '
          + 'every tool\'s answer, disarms whatever was waiting for a click, and leaves 3-D, the digital twin '
          + 'and Latency & signal\'s colouring. Where the map is looking and the filters stay as they are';
  b.setAttribute('aria-label', 'Clear the selection');
  b.setAttribute('onclick', 'clearStationsMapSelection()');
  b.innerHTML = `<span class="mn-mapctl-ico" aria-hidden="true">${Glyphs.rail('clear')}</span>`
              + '<span class="dock-name" aria-hidden="true">Clear the selection</span>';
  return (dockClearBtn = b);
}

// The rail's own collapse, at its top: names beside the icons, or icons alone
// — the left bar's « Collapse, mirrored, its chevrons pointing at the edge the
// rail folds towards. Made once and kept, for its focus.
let dockNamesBtn = null;

function dockNamesEl() {
  if (dockNamesBtn) return dockNamesBtn;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'dock-names';
  b.setAttribute('aria-controls', 'help-panel');
  b.setAttribute('onclick', 'toggleDockNames()');
  b.innerHTML = '<svg class="dock-names-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d=""/></svg>'
              + '<span class="dock-name" aria-hidden="true">Collapse</span>';
  dockNamesBtn = b;
  syncDockNamesEl();
  return b;
}

function syncDockNamesEl() {
  const b = dockNamesBtn;
  if (!b) return;
  const on = !!state.dockNames;
  const label = on ? 'Collapse the side panel’s rail — icons only' : 'Expand the side panel’s rail — icons and names';
  b.setAttribute('aria-expanded', String(on));
  b.setAttribute('aria-label', label);
  b.title = label;
  const path = b.querySelector('path');
  if (path) path.setAttribute('d', on ? 'M13 7l5 5-5 5M6 7l5 5-5 5' : 'M11 7l-5 5 5 5M18 7l-5 5 5 5');
}

// An address that names the rail's state (`?rail=names`, `?rail=icons`) is a
// choice, as `?look=` is (looks.js): stored, and taken out of the address so
// that a link copied from here on does not carry it on. core.js has already
// read it into state.dockNames (dockNamesStored). The way the browser checks
// open the app with icons alone (test/lib/browser.mjs). Called by init.js.
function dockNamesFromAddress() {
  let q = null;
  try { q = new URLSearchParams(location.search); } catch (_) { return; }
  if (!q.has('rail')) return;
  const v = q.get('rail');
  if (v === 'names' || v === 'icons') {
    try { localStorage.setItem('mn-dock-names', v === 'names' ? 'shown' : 'hidden'); } catch (_) {}
  }
  q.delete('rail');
  const rest = q.toString();
  try {
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  } catch (_) {}
}

// The names toggled: remembered, and the rail laid out again — which moves the
// map's edge, so renderDock() re-measures it once the width has settled. Focus
// stays on the toggle, which is still where it was.
function toggleDockNames() {
  state.dockNames = !state.dockNames;
  try { localStorage.setItem('mn-dock-names', state.dockNames ? 'shown' : 'hidden'); } catch (_) {}
  renderDock();
  announce(state.dockNames ? 'The side panel’s rail shows names.' : 'The side panel’s rail shows icons only.');
}

// ── Opening, shutting, switching ─────────────────────────────────────────────

function dockPersist() {
  // Not the 3-D settings: only ⛰️ opens them, as it tilts the map, and the map
  // is flat on every visit — so what is remembered is the side panel as it was
  // under them (toggleStations3d).
  const under = state.dockTab === 'map-3d' && stations3dBefore;
  try {
    localStorage.setItem('mn-help', (under ? under.open : state.dockOpen) ? 'expanded' : 'collapsed');
    localStorage.setItem('mn-dock-tab', under ? under.tab : state.dockTab === 'map-3d' ? 'stations' : state.dockTab);
  } catch (_) { /* private browsing, a full quota — it still works this session */ }
}

// Open the side panel on one pane. Moves no focus: whoever asked is either the
// strip button that keeps it, or code bringing something into view, which
// moves focus itself if it means to.
function setDockTab(id, opts = {}) {
  // A crossing not yet noticed is noticed first, or the first look after it
  // would put away the drawer this is opening.
  dockPhoneCheck();
  state.dockTab = id;
  state.dockOpen = true;
  if (isPhoneNav()) state.dockDrawer = true;
  dockPersist();
  // One drawer at a time on a phone. Written out here rather than by calling
  // setNavCollapsed(), which would call straight back into this.
  if (dockDrawerOpen() && !state.navCollapsed) {
    state.navCollapsed = true;
    localStorage.setItem('mn-nav', 'collapsed');
    renderTabs();
  }
  renderDock(opts);
  // 〰️ Echoes drew its panel once, when the map was built: opened now, it
  // takes up the station selected since, if it has none of its own.
  if (id === 'map-multipath' && typeof MapMultipath !== 'undefined' && MapMultipath.shown) MapMultipath.shown();
  dockTabInView(id);
}

// The button of a pane just opened, scrolled into the strip's sight when the
// strip had been scrolled past it. A phone's rail is taller than a short
// screen, so it scrolls, and a drawer opened from elsewhere — Station details
// on the card opens 📍 — kept whatever scroll the rail had: the drawer's own
// button half off the top, nothing beside the drawer saying which it is or
// shutting it. Only the strip moves, only as far as it takes, and only when a
// pane is opened, never on a repaint: a rail somebody scrolled down to reach
// ⛶ stays where they put it.
function dockTabInView(id) {
  const job = dockJobOf(id);
  if (DOCK_JOBS[job]) id = job;
  const strip = document.querySelector('#help-panel .dock-strip');
  const tab = strip && strip.querySelector(`.dock-tab[data-dock="${CSS.escape(id)}"]`);
  if (!tab || !tab.getClientRects().length || strip.scrollHeight <= strip.clientHeight) return;
  const cs = getComputedStyle(strip);
  const s = strip.getBoundingClientRect(), t = tab.getBoundingClientRect();
  // The foot stands over the strip's bottom (its height is the scroll padding).
  const top = s.top + (parseFloat(cs.scrollPaddingTop) || 0);
  const bottom = s.bottom - (parseFloat(cs.scrollPaddingBottom) || 0);
  if (t.top < top) strip.scrollTop -= top - t.top;
  else if (t.bottom > bottom) strip.scrollTop += t.bottom - bottom;
}

// Shut it, keeping which pane it would open on.
function shutDock(opts = {}) {
  state.dockOpen = false;
  state.dockDrawer = false;
  dockPersist();
  renderDock(opts);
}

// A strip button. The pane that is showing shuts the panel — the map gets the
// width, or on a phone the drawer goes — and any other pane opens it on that
// one. On a phone the drawer can take the rail with it, when the rail only
// came out beside it, and the button pressed with it: focus goes to ⋮.
function toggleDockTab(id) {
  const btn = document.activeElement;
  if (dockShowing() === id) shutDock();
  else setDockTab(id);
  // ⏱️ Latency pressed open: the first time in a session, that turns its view
  // on (map-latency.js) — a pane put back as the page loads does not.
  if (id === 'map-latency' && dockShowing() === id) MapLatency.opened();
  if (btn && btn !== document.body && btn.closest && btn.closest('#help-panel .dock-strip')
      && !btn.getClientRects().length) dockFocusBack(null);
}

function toggleHelp() {
  toggleDockTab('help');
}

// The help rail's own entry point, and the one the tests use: false is "open
// the side panel on Help", true is "shut the side panel". Focus follows the ❔
// at every width — it is inside the panel whether that is a column, a strip,
// a rail or an edge tab. (The phone's backdrop and Escape shut whichever
// drawer is open, which need not be help's: dockDrawerClose.)
function setHelpCollapsed(collapsed) {
  if (collapsed) shutDock();
  else setDockTab('help');
  dockFocusBack(document.querySelector('#help-panel .help-toggle'));
}

// Up and down walk the strip, Home and End go to either end — the strip reads
// as one column of buttons, so it drives as one, the way navKey drives the nav.
// Every button in it, the panes' and the map's alike, across the groups; not
// the ones that are not on screen (the camera pair on a flat map).
function dockStripKey(e) {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const items = [...document.querySelectorAll('#help-panel .dock-strip button')]
    .filter(b => !b.disabled && b.getClientRects().length > 0);
  const i = items.indexOf(document.activeElement);
  if (i < 0 || !items.length) return;
  const next = e.key === 'Home' ? items[0]
    : e.key === 'End' ? items[items.length - 1]
    : items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
  if (next) { next.focus(); e.preventDefault(); }
}

// Bring the pane that holds `el` on screen, opening the side panel on it if it
// was shut or showing something else. The step every "take me to that card"
// path has to take first: scrollIntoView() on an element in a hidden pane does
// nothing at all, and says nothing about it. Instant rather than a slide,
// because the caller is about to scroll to the element and a scroll measured
// against a pane still opening lands wherever the slide had got to.
//
// Returns false for an element that is not in the side panel — the cards under
// the map, where there is nothing to open and the page's own scroll does it.
// Nothing to open, but on a phone there may be something to put away: the
// press that asked for the card was very likely in a drawer (the path tools
// are under the map there, and the site finder and Draw & measure are
// drawers), and a card scrolled into view behind a drawer and its backdrop has
// not been shown to anybody. So the drawer goes first.
function dockReveal(el) {
  // The station form asked for — by Show in the details, a save's message, a
  // check — while the station is in the side panel: it is behind Edit there,
  // so it is opened as Edit opens it (#299).
  if (el && el.closest && el.closest('#stations-editor-card')) stnFormWanted();
  const pane = el && el.closest ? el.closest('#help-panel .dock-pane') : null;
  const was = document.activeElement;
  if (pane) {
    if (dockShowing() !== pane.dataset.dock) setDockTab(pane.dataset.dock, { instant: true });
  } else if (el && dockDrawerOpen()) {
    shutDock({ instant: true });
  } else {
    return false;
  }
  // The press that asked for the card is often in the pane that has just
  // gone — the site finder's "Profile the worst path", Draw & measure's
  // "Finish line" — and a focused element that loses its box leaves focus on
  // <body>, with the next Tab starting from the top of the page. So focus
  // follows the reveal to the card it was for: its summary if it has one, else
  // its first control.
  if (was && was !== document.body && !was.getClientRects().length) {
    const to = el.querySelector('summary, button:not([disabled]), a[href], input:not([disabled]), '
                              + 'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
    if (to && to.getClientRects().length) to.focus({ preventScroll: true });
  }
  return !!pane;
}

// ── The width handle ─────────────────────────────────────────────────────────
// A separator with a value on it rather than a styled border, for the reason
// the split divider it replaces was one: how much of the screen the map gets is
// not a decision to hand only to people who can hold a mouse steady. Dragged
// with a pointer, or moved with the arrow keys; the value is the pane's width in
// px, and ArrowLeft makes it wider, because the handle is on the pane's left and
// that is the way it moves.

// The maps are re-measured while the handle moves, not only when it is let go
// — a map that redraws on release is a map you are sizing blind. Once a frame:
// invalidateSize() re-reads the container, re-lays the tiles and fires
// `resize`, which the arrow canvas redraws off, and doing that per pointermove
// rather than per frame is several times the work for the same picture.
let dockResizeRaf = null;
function dockResized() {
  if (dockResizeRaf) return;
  dockResizeRaf = requestAnimationFrame(() => {
    dockResizeRaf = null;
    liveMaps().forEach(m => { try { m.invalidateSize({ pan: false }); } catch (_) {} });
  });
}

// Set the width, clamped. Stored when `persist` — on release and on every key
// press, never on every frame of a drag: one write per gesture, and the figure
// stored is the one the operator settled on.
function dockSetWidth(px, persist) {
  const r = dockWidthRange();
  state.dockW = Math.max(r.min, Math.min(r.max, Math.round(px)));
  if (persist) { try { localStorage.setItem('mn-dock-w', String(state.dockW)); } catch (_) {} }
  const w = syncDockWidth();
  dockLastW = dockTakes(dockShowing(), w);
  return w;
}

function dockResizeStart(e) {
  const panel = document.getElementById('help-panel');
  if (!panel || !dockShowing() || isPhoneNav()) return;
  if (e.button != null && e.button !== 0) return;
  const handle = e.currentTarget;
  e.preventDefault();                       // no text selection while dragging
  // Pointer capture, so the drag survives the pointer leaving a 10 px handle —
  // which it does at once, since the handle is what is being moved out from
  // under it. Without this the drag ends on the first fast flick.
  try { handle.setPointerCapture(e.pointerId); } catch (_) {}
  // No slide while dragging: the width follows the pointer, and a transition
  // would have it trailing 160 ms behind.
  panel.classList.add('is-resizing');
  document.body.classList.add('mn-dock-dragging');
  // The panel's right edge is the window's and does not move during the drag,
  // so the pane's width is simply how far left of the strip the pointer is.
  const strip = panel.querySelector('.dock-strip');
  const edge = panel.getBoundingClientRect().right - (strip ? strip.getBoundingClientRect().width : 0);
  const move = ev => {
    dockSetWidth(edge - ev.clientX, false);
    dockResized();
  };
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    panel.classList.remove('is-resizing');
    document.body.classList.remove('mn-dock-dragging');
    dockSetWidth(state.dockW, true);
    invalidateMapSizes(0);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

// The same handle from the keyboard — the ARIA window-splitter pattern. Arrows
// move it a step, PageUp and PageDown a big one, Home and End take the pane to
// its narrowest and its widest. Instant, like the drag: a key held down is a
// width that moves every 30 ms, and a slide per press would never catch up.
function dockResizeKey(e) {
  const panel = document.getElementById('help-panel');
  if (!panel) return;
  const r = dockWidthRange();
  const w = dockWidth();
  const step = { ArrowLeft: DOCK_STEP, ArrowUp: DOCK_STEP, ArrowRight: -DOCK_STEP, ArrowDown: -DOCK_STEP,
                 PageUp: DOCK_PAGE_STEP, PageDown: -DOCK_PAGE_STEP };
  let next = null;
  if (e.key in step)         next = w + step[e.key];
  else if (e.key === 'Home') next = r.min;
  else if (e.key === 'End')  next = r.max;
  if (next == null) return;
  e.preventDefault();
  panel.classList.add('is-resizing');
  const now = dockSetWidth(next, true);
  void panel.offsetWidth;
  panel.classList.remove('is-resizing');
  if (now !== w) invalidateMapSizes(0);
}

// ── The Stations map's controls in the side panel ────────────────────────────
// The other half of MapChrome.dockInto (map-controls.js). The Stations map is
// the one map that hands its corner over — every panel and every button in it —
// and the other six keep theirs, the way every map did before this, because
// none of them sits beside this panel.

// What the Stations map hands MapChrome: the question it asks, and the two
// things it does with a control.
function stationsDockHost() {
  return {
    accepts: dockAcceptsPanels,
    adopt: dockAdopt,
    release: dockRelease,
  };
}

// The key a control is held under: its pane's name for a panel, and 'btn-' and
// its class for a plain button.
function dockMapKey(info) {
  return `${info.kind === 'panel' ? 'map' : 'btn'}-${info.id}`;
}

// A control arrives — a panel's whole .mn-mapctl wrapper (icon, heading, pin and
// body), or one of MapChrome's plain buttons — moved rather than copied, so
// everything its module captured, every listener on it and every id in it goes
// on working (map-controls.js says why the wrapper and nothing smaller). A panel
// goes into a pane of its own and gets a button in the strip; a plain button
// goes into the strip itself, where its class is still what its module finds it
// by. At once, not at the next repaint: a module may look for its button by
// class on the very next line (Map3D does, as the map is built).
//
// Nothing is opened by it. `info.reason` is 'build' — its map has just been
// built, which happens on every render of the Stations tab — or 'back', from the
// corner it was handed back to (dockRelease), and neither is the operator
// asking to see it; which pane shows is the side panel's own preference.
//
// The one exception is focus, which has to land on something on screen
// (relocate() in map-controls.js hands over what it was on):
//
//   the panel's icon     hidden here, so it goes to the panel's strip button
//   inside the panel     somebody is typing in it as it comes back from the
//                        corner: the side panel opens on it, or the field they
//                        were in would be in a hidden pane and the refocus
//                        would fail without a word
//   a plain button       it is still that button
function dockAdopt(el, info) {
  const panel = dockEl();
  if (!panel) return null;
  const key = dockMapKey(info);
  let e = dockMapItems.get(key);
  if (!e) {
    e = { key, kind: info.kind, state: 'gap', el: null, pane: null, tab: null, scroll: 0 };
    dockMapItems.set(key, e);
  }
  // A control from a map that was not taken down first. Never expected — but a
  // second copy of every id on the page is the failure that says nothing, so it
  // is taken out rather than left for getElementById to find first.
  if (e.el && e.el !== el) e.el.remove();
  Object.assign(e, { el, state: 'held', icon: info.icon, label: info.label, name: info.name, group: info.group,
                     groupLabel: info.groupLabel, rank: info.rank, order: info.order, strip: info.strip !== false,
                     live: info.live, clear: info.clear });
  if (e.kind === 'panel') {
    if (!e.pane) {
      e.pane = document.createElement('div');
      e.pane.className = 'dock-pane dock-pane-map';
      e.pane.id = dockPaneId(key);
      e.pane.dataset.dock = key;
      e.pane.hidden = true;
    }
    const panes = panel.querySelector('.dock-panes');
    if (e.pane.parentNode !== panes) panes.appendChild(e.pane);
    if (el.parentNode !== e.pane) e.pane.appendChild(el);
  }
  const f = info.focused;
  // While the Stations map is being built its controls arrive a dozen at a
  // time, and dockSettle() paints the panel once when they have all come —
  // painted for each of them as well, the panel was measured and laid out
  // sixteen times in one press of the tab, which on a laptop busy with a
  // Teams call was a second of the tab not answering. A control arriving
  // with focus in it is painted at once: its strip button is where focus goes.
  if (dockBuilding && !f) dockBuildPending = true;
  else renderDock({ instant: true });
  if (!f || e.kind !== 'panel') return null;
  // The side panel hides a panel's corner icon and its 📌 (it has a button of
  // its own for the panel, and a pin there would change nothing anyone could
  // see), and focus left on a hidden element is focus on <body>. Either goes
  // to the panel's strip button instead.
  if (f.matches && f.matches('.mn-mapctl-btn, .mn-mapctl-pin')) return e.tab;
  if (dockShowing() !== key) setDockTab(key, { instant: true });
  return null;
}

// …and goes back to MapChrome, because the side panel has stopped taking the
// map's controls. It never stops now — a phone was the one place it did, until
// a phone's strip became a rail for them (dockAcceptsPanels) — but MapChrome's
// host contract has this half, and a host that honours it keeps its entries
// right. The entry keeps its pane and its button for when it comes back, and
// the preference for its pane is left alone: a control handed back is not the
// operator saying they are done with it.
//
// Returns whether the strip button for it had focus, so that MapChrome can put
// focus on the control's icon in the corner instead of letting it fall to
// <body> as the button leaves the strip.
function dockRelease(el, info) {
  const e = dockMapItems.get(dockMapKey(info));
  if (!e || e.el !== el) return false;
  const tabHad = !!e.tab && document.activeElement === e.tab;
  e.el = null;
  e.state = 'away';
  renderDock({ instant: true });
  return tabHad;
}

// Every one of the map's controls out of the side panel, at once and without
// ceremony: their map is being taken down (stopStationsMap). Leaflet's own
// teardown removes the controls it holds, and these are not in it — so without
// this the old map's controls would outlive it here, and the next build would
// put a second copy of every id on the page, where getElementById finds the
// stale one first, and a second ⛰️ that Map3D would keep in step with nothing.
//
// The entries stay, as 'gap': the panes and their buttons are kept for the map
// being built next (dockMapItems says why), and whatever had focus inside a
// control, and the scroll of the pane on screen, are written down for
// dockSettle() to give back. No repaint: whatever called this is about to build
// the map again or leave the tab, and either repaints the panel itself.
function dockDropMapItems() {
  const a = document.activeElement;
  const held = [...dockMapItems.values()].filter(e => e.state === 'held');
  if (!held.length) return;
  dockMapRefocus = null;
  // Everything read before anything is taken out: a scroll offset read after
  // the strip or a pane has lost its contents is an offset already clamped.
  const strip = document.querySelector('#help-panel .dock-strip');
  dockStripScroll = strip ? strip.scrollTop : 0;
  for (const e of held) {
    if (e.el && a && a !== document.body && e.el.contains(a)) dockMapRefocus = { key: e.key, id: a.id || null };
    if (e.pane && !e.pane.hidden) e.scroll = e.pane.scrollTop;
  }
  for (const e of held) {
    if (e.el) e.el.remove();
    e.el = null;
    e.state = 'gap';
  }
}

function dockForgetRebuild() {
  dockMapRefocus = null;
  mapCornerRefocus = null;
  dockStripScroll = 0;
}

// How far down the strip was scrolled when the map's controls last left it for
// a rebuild — the strip is taller than the window on a laptop, and a render of
// the tab should not send it back to the top under the operator's pointer.
let dockStripScroll = 0;

// The Stations map has finished building, or has found it has nothing to build
// (initMap). Whatever it did not hand back is gone for good — a panel this map
// no longer makes — and is taken out with its pane and its button; the side
// panel is painted once against what actually arrived; and what dockDropMapItems
// wrote down is given back.
//
// Focus goes back on the same control of the new map: the same button, or the
// element with the same id inside the same panel, or — for an element with no
// id of its own — that panel's strip button, which is the nearest thing to it
// that is still there. Only when nothing else has taken focus in the meantime.
// The Stations map's build, from its first control to dockSettle(): the side
// panel is painted once at the end of it rather than once per control
// (dockAdopt). Set by initMap; cleared by dockSettle, or — a build that threw
// part-way — by the next turn of the event loop, which paints what arrived.
let dockBuilding = false;
let dockBuildPending = false;
function dockBuildStart() {
  dockBuilding = true;
  dockBuildPending = false;
  setTimeout(() => {
    if (!dockBuilding) return;
    dockBuilding = false;
    if (dockBuildPending) { dockBuildPending = false; renderDock({ instant: true }); }
  }, 0);
}

function dockSettle(built) {
  dockBuilding = false;
  dockBuildPending = false;
  // Only a build that handed its controls to the side panel says which panes
  // exist. A build that kept them in the corner hands none over, and counting
  // it would make a remembered pane look gone the next time they are handed
  // over — shutting the side panel under the build and fitting the map to a
  // width it then loses.
  if (built && dockAcceptsPanels()) dockMapBuilt = true;
  for (const [key, e] of dockMapItems) {
    if (e.state !== 'gap') continue;
    if (e.pane) e.pane.remove();
    if (e.tab) e.tab.remove();
    dockMapItems.delete(key);
  }
  renderDock({ instant: true });
  const r = dockMapRefocus;
  dockMapRefocus = null;
  const free = !document.activeElement || document.activeElement === document.body;
  const e = r && dockMapItems.get(r.key);
  if (e && e.el && free) {
    const to = e.kind === 'button' ? e.el
      : (r.id && e.el.querySelector(`#${CSS.escape(r.id)}`)) || e.tab;
    if (to && document.contains(to)) to.focus({ preventScroll: true });
  }
  // …or the new map's own ↺, in its corner (noteMapCornerFocus).
  const corner = mapCornerRefocus;
  mapCornerRefocus = null;
  if (corner && free) {
    const to = document.querySelector(`#leaflet-map .leaflet-control-container .${CSS.escape(corner)}`);
    if (to) to.focus({ preventScroll: true });
  }
  const showing = dockShowing();
  const s = showing && dockMapItems.get(showing);
  if (s && s.pane && s.scroll) {
    s.pane.scrollTop = s.scroll;
    s.scroll = 0;
  }
  const strip = document.querySelector('#help-panel .dock-strip');
  if (strip && dockStripScroll) strip.scrollTop = dockStripScroll;
  dockStripScroll = 0;
}

// ── Help: the prose ──────────────────────────────────────────────────────────

// The Help pane's body, and the only part of the side panel still written from
// a template. Called on every tab switch; nothing in it is live.
function renderHelpBody() {
  dockEl();
  const bodyEl = document.querySelector('#dock-pane-help .help-body');
  if (!bodyEl) return;
  const tab = TAB_LIST.find(t => t.id === state.activeTab);
  const h   = HELP[state.activeTab];

  // HELP's prose is authored in this file and may carry markup, so it is not
  // escaped — see the note on HELP. Everything drawn from TABS is escaped the
  // same way renderTabs() escapes it.
  const section = (heading, body) => body ? `<h3 class="help-h">${heading}</h3>${body}` : '';

  const watch = h && h.watch && h.watch.length
    ? `<ul class="help-list help-bullets">${h.watch.map(w => `<li>${w}</li>`).join('')}</ul>`
    : '';

  const related = h && h.related && h.related.length
    ? `<ul class="help-list">${h.related.map(id => {
        const r = TAB_LIST.find(t => t.id === id);
        return r ? `<li>
          <button class="help-link" onclick="switchTab('${r.id}')" title="Go to ${esc(r.label)}">
            <span class="nav-icon" aria-hidden="true">${r.icon}</span>
            <span>${esc(r.label)}</span>
          </button></li>` : '';
      }).join('')}</ul>`
    : '';

  // Two kinds of entry in one list, because to whoever is reading they are the
  // same kind of thing — more explanation, over there. `href` leaves the app;
  // `call` opens something the app already has, which is how #105's
  // migrate-or-link decisions land on the "link" side without the panel having
  // to re-type a modal that already works. See the note above HELP.
  const links = h && h.links && h.links.length
    ? `<ul class="help-list help-bullets">${h.links.map(l => l.call
        ? `<li><button class="help-inline" onclick="${escAttr(l.call)}">${esc(l.label)}</button></li>`
        : `<li><a href="${esc(docUrl(l.href))}" target="_blank" rel="noopener">${esc(l.label)}</a></li>`
      ).join('')}</ul>`
    : '';

  // The walkthrough, on the two tabs that have one. `svg` is authored markup
  // like `summary` and `watch` and is not escaped for the same reason; `steps`
  // is authored too. The <figure> carries the drawing and the numbered steps
  // together because neither half is the walkthrough on its own — the drawing
  // says what the result looks like, the steps say which clicks produce it.
  const figure = h && h.figure
    ? `<figure class="help-fig">
         ${h.figure.svg || ''}
         ${h.figure.steps && h.figure.steps.length
            ? `<ol class="help-steps">${h.figure.steps.map(s => `<li>${s}</li>`).join('')}</ol>`
            : ''}
         ${h.figure.caption ? `<figcaption>${h.figure.caption}</figcaption>` : ''}
       </figure>`
    : '';

  // The way to the Site Map from every other tab's help, because this pane is
  // where somebody lost goes looking — and the nav entry, at the top of a
  // column of twenty-odd, is easy to read past.
  const newHere = state.activeTab !== 'sitemap'
    ? `<p class="help-new">New here? <button type="button" class="help-inline"
         onclick="switchTab('sitemap')">🗂️ The Site Map</button> says what every tab is for.</p>`
    : '';

  // A tab with no HELP entry says so rather than rendering an empty panel — the
  // panel is always present, so an empty one reads as broken rather than as
  // unwritten.
  const body = h
    ? `<p class="help-summary">${h.summary}</p>
       ${section('Watch out for', watch)}
       ${section(h.figure && h.figure.title ? h.figure.title : 'Walkthrough', figure)}
       ${section('See also', related)}
       ${section('Read more', links)}
       ${newHere}`
    : `<p class="help-summary help-empty">Nothing written for this tab yet.</p>`;

  bodyEl.innerHTML = `
        <h2 class="help-tab">
          <span class="nav-icon" aria-hidden="true">${tab ? tab.icon : '❔'}</span>
          <span>${esc(tab ? tab.label : 'Help')}</span>
        </h2>
        ${body}`;
}

// The side panel and the help in it, both. The name the help rail had, kept
// because it is what switchTab(), init.js and the phone-breakpoint listener
// have always called; `opts` goes to renderDock().
function renderHelp(opts) {
  renderDock(opts);
  renderHelpBody();
}

// Up and down walk the tabs, ignoring the group headings — the list reads as
// one column, so it should drive as one column. The find box is the top of that
// column when it is on screen (it is not, on the rail), so ArrowUp from the
// first tab lands in it rather than wrapping past it — and ArrowDown out of it
// is handled in navFindKey(), which runs first and stops here from seeing it.
function navKey(e) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const find  = document.getElementById('nav-search');
  const items = [...document.querySelectorAll('#tab-nav .tab-btn')];
  if (find && find.offsetParent !== null) items.unshift(find);
  const i = items.indexOf(document.activeElement);
  if (i < 0) return;
  const next = items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
  if (next) { next.focus(); e.preventDefault(); }
}

// ── Main content dispatcher ────────────────────────────────────────────────────

function renderMain() {
  const el = document.getElementById('main-content');
  if (!el) return;
  // The ARRO launcher joins these because its raw-id box works with no file
  // loaded at all — only the station search needs stations.json, and it says so.
  // ARRO Data joins them too: a dropped CSV parses and plots on its own, and
  // only the link back to a station needs the station file.
  // Inspection History joins them too: every record it shows comes from the
  // datastore, and only scoping the timeline to one station needs the station
  // file — so it says that rather than rendering the load-a-file page over a
  // history somebody can read.
  // The Message Log joins them too: every row comes from the datastore, and
  // the station file is only what turns addresses into names — the log reads
  // fine before it loads, and says which names it cannot resolve yet.
  // The Map Generator joins them too: contours, rivers and the graticule need
  // no station file at all — only the pins and their names do, and the sheet
  // simply generates without them until one loads.
  // Field Photos joins them too: its library and its uploads are the
  // datastore's, and the station list only names the station a photo is of —
  // a photo read before it loads is still placed, and filed by the database.
  // Admin joins them too: loading the station file is one of the things it is
  // for, so it cannot be the thing it waits on. Base Stations as well — its
  // list is the database's, and names a host station only as text. The Site
  // Map is about the tabs, not the stations, and is most needed by somebody
  // who has not loaded anything yet.
  // Offline & Install as well: it is about the device, and is most wanted on
  // one that has not got a list yet. And the Field Camera: a photo taken with
  // no list is still stamped and kept, and filed by the database by distance —
  // only the station suggestions wait for the list.
  // The Views tab is about the nav, not the stations, so it is here too, and
  // 📇 Capabilities, a list of what the app does rather than of stations.
  // The 🧪 Bit Bench and ⚡ Bit Errors are about bits, and work on made-up
  // frames; with a list they only name the station an address belongs to.
  // 📟 The SWR Meter works on made-up stations and readings typed in, and
  // 💾 A2 Firmware on a made-up unit and versions pasted in. 🎬 Videos are
  // about the app; with no list a video's counts fall back to its own.
  const noDataTabs = ['sitemap', 'capabilities', 'videos', 'offline', 'views', 'bitbench', 'biterrors', 'swr', 'pinouts', 'a2firmware', 'a2config', 'qsim', 'licensing', 'packets', 'alert2', 'hfem', 'maps', 'serial', 'arro', 'arrodata', 'history', 'msglog', 'telemetry', 'mapgen', 'photos', 'camera', 'levels', 'twopeg', 'surveyguide', 'kbstaff', 'kblogbook', 'kblifecycle', 'kblevel', 'kbriver', 'rivers', 'admin', 'basestations', 'tdma'];
  // The Stations cards may be in the side panel rather than in here, and the
  // innerHTML below does not reach them there. Out first, whatever is about to
  // be drawn: a render of the Stations tab emits a fresh copy of every card,
  // and two copies of one id is a page where getElementById finds the stale one.
  dropStationsCards();
  // No list yet: on its way (the loading card) or not coming (what was tried),
  // read off state.load — #212.
  if (!state.data && !noDataTabs.includes(state.activeTab)) {
    el.innerHTML = state.load && !state.load.busy ? renderEmpty() : renderLoading();
    if (typeof Route !== 'undefined') Route.sync();
    return;
  }
  switch (state.activeTab) {
    // The cards go to wherever they belong before anything paints into them or
    // measures them, and before the map is built — so the side panel is at its
    // final width when Leaflet takes the map's size, and has nothing to
    // re-measure afterwards. And ↺, on the map, goes with the markup this
    // writes over, before the map it stands on is taken down — so focus on it
    // is noted first (noteMapCornerFocus).
    case 'stations':   noteMapCornerFocus();
                       el.innerHTML = renderStationsHtml();
                       syncStationsCardsHome({ instant: true, remeasure: false });
                       stationEditorCardDrawn();
                       initStationFilters(); initMap(); break;
    case 'sitemap':    el.innerHTML = SiteMap.render();       SiteMap.init();      break;
    case 'capabilities': el.innerHTML = Capabilities.render(); Capabilities.init(); break;
    case 'videos':     el.innerHTML = Explainers.render();    Explainers.init();   break;
    case 'offline':    el.innerHTML = OfflineTab.render();    OfflineTab.init();   break;
    case 'views':      el.innerHTML = NavViews.render();      NavViews.init();     break;
    case 'lookaround': el.innerHTML = StationAR.render();     StationAR.init();    break;
    case 'nearby':     el.innerHTML = Nearby.render();        Nearby.init();       break;
    case 'home':       el.innerHTML = Home.render();          Home.init();         break;
    case 'maps':       el.innerHTML = Maps.render();          Maps.init();         break;
    case 'passranges': el.innerHTML = renderPassRangesHtml(); if (passRangeProto() === 'alert') AddressSpace.init(); else if (typeof Alert2Ids !== 'undefined') Alert2Ids.init(); break;
    case 'pathtest':   el.innerHTML = AlertTest.pageHtml();   AlertTest.pageInit(); break;
    case 'repeaters':  el.innerHTML = Repeaters.render();     Repeaters.init();    break;
    case 'repdelays':  el.innerHTML = RepeaterDelays.render(); RepeaterDelays.init(); break;
    case 'rf':         el.innerHTML = renderRfHtml();        initRf();    break;
    case 'rfchanges':  el.innerHTML = RfChanges.render();    RfChanges.init();    break;
    case 'workbench':  el.innerHTML = Workbench.render();    Workbench.init();    break;
    case 'reception':  el.innerHTML = Reception.render();    Reception.init();    break;
    case 'bitflipper': el.innerHTML = renderBitFlipperHtml(); initBitFlipperMap(); break;
    case 'flipsources': el.innerHTML = FlipSources.render(); FlipSources.init(); break;
    case 'bitbench':   el.innerHTML = BitBench.render();    BitBench.init();    break;
    case 'network':    el.innerHTML = NetworkView.render();  NetworkView.init();  break;
    case 'packets':    el.innerHTML = Packets.render();       Packets.init();      break;
    case 'alert2':     el.innerHTML = Alert2.render();        Alert2.init();       break;
    case 'hfem':       el.innerHTML = HfemTab.render();       HfemTab.init();      break;
    case 'serial':     el.innerHTML = Serial.render();        Serial.init();       break;
    case 'arro':       el.innerHTML = renderArroHtml();      initArro();  break;
    case 'arrodata':   el.innerHTML = ArroData.render();      ArroData.init();     break;
    // Same module, second instance — see the comment at the top of ArroData.
    case 'field':      el.innerHTML = ArroData.render('field'); ArroData.init();  break;
    case 'msglog':     el.innerHTML = MessageLog.render();      MessageLog.init(); break;
    case 'telemetry':  el.innerHTML = Telemetry.render();       Telemetry.init();  break;
    case 'health':     el.innerHTML = Health.render();          Health.init();     break;
    case 'bulletins':  el.innerHTML = HealthBulletinTab.render(); HealthBulletinTab.init(); break;
    case 'signalroutes': el.innerHTML = SignalRoutes.render(); SignalRoutes.init(); break;
    case 'mapgen':     el.innerHTML = MapGen.render();          MapGen.init();     break;
    case 'inspections': el.innerHTML = Inspections.render();  Inspections.init(); break;
    case 'maintenance': el.innerHTML = Maintenance.render();  Maintenance.init(); break;
    case 'history':    el.innerHTML = History.render();       History.init();      break;
    case 'photos':     el.innerHTML = FieldPhotos.render();   FieldPhotos.init();  break;
    case 'camera':     el.innerHTML = FieldCamera.render();   FieldCamera.init();  break;
    case 'levels':     el.innerHTML = LevelSurvey.render();   LevelSurvey.init();  break;
    case 'twopeg':     el.innerHTML = TwoPeg.render();        TwoPeg.init();       break;
    case 'surveyguide': el.innerHTML = SurveyGuide.render();  SurveyGuide.init();  break;
    case 'kbstaff':     el.innerHTML = KbStaff.render();      KbStaff.init();      break;
    case 'kblogbook':   el.innerHTML = KbLogbook.render();    KbLogbook.init();    break;
    case 'kblifecycle': el.innerHTML = KbLifecycle.render();  KbLifecycle.init();  break;
    case 'kblevel':     el.innerHTML = KbLevel.render();      KbLevel.init();      break;
    case 'kbriver':     el.innerHTML = KbRiver.render();      KbRiver.init();      break;
    case 'rivers':      el.innerHTML = RiversKb.render();     RiversKb.init();     break;
    case 'export':     el.innerHTML = renderExportHtml();                      break;
    case 'admin':      el.innerHTML = Admin.render();         Admin.init();        break;
    case 'basestations': el.innerHTML = BaseStations.render(); BaseStations.init(); break;
    case 'backbone':   el.innerHTML = Backbone.render();       Backbone.init();   break;
    case 'investigations': el.innerHTML = Investigations.render(); Investigations.init(); break;
    case 'methodology': el.innerHTML = Methodology.render(); Methodology.init(); break;
    case 'tasks':      el.innerHTML = Tasks.render();          Tasks.init();      break;
    case 'review':     el.innerHTML = NetworkReview.render(); NetworkReview.init(); break;
    case 'a2plan':     el.innerHTML = Alert2Plan.render();    Alert2Plan.init();    break;
    case 'tdma':       el.innerHTML = TdmaPlanner.render();   TdmaPlanner.init();   break;
    case 'propagation': el.innerHTML = Propagation.render(); Propagation.init(); break;
    case 'biterrors':  el.innerHTML = BitErrors.render();   BitErrors.init();   break;
    case 'swr':        el.innerHTML = SwrMeter.render();    SwrMeter.init();    break;
    case 'pinouts':    el.innerHTML = Pinouts.render();     Pinouts.init();     break;
    case 'a2firmware': el.innerHTML = A2Firmware.render();  A2Firmware.init();  break;
    case 'a2config':   el.innerHTML = KbA2Config.render();   KbA2Config.init();   break;
    case 'qsim':       el.innerHTML = QuanshengSim.render(); QuanshengSim.init(); break;
    case 'licensing':  el.innerHTML = KbLicensing.render(); KbLicensing.init(); break;
    default:           el.innerHTML = '<p class="table-empty">Unknown tab</p>';
  }
  viewStripKeep(el);
  updateChromeHeight();     // three tabs size their own scrollers off it
  // The address says where the app is now, without a new step (route.js).
  if (typeof Route !== 'undefined') Route.sync();
}

// ── The view strip: one tab in the bar, several views of it ─────────────────
// A tab that grew out of several (November 2026: Nearby Transmitters is RF
// Environment and RF Changes; the Decoder is ALERT Packets, ALERT2 and HFEM;
// …) keeps each of them whole, under its own id and address, as a view — and
// this row of buttons across the top of the page is how one is picked. The
// bar lists the host only (tabInBar, core.js) and lights it for any of its
// views. A tab with one view draws no strip.
function viewStripHtml(id) {
  const fam = tabFamily(id).filter(tabShown);
  if (fam.length < 2 || !fam.some(t => t.id === id)) return '';
  const host = fam[0];
  return `
    <div id="view-strip" data-for="${escAttr(id)}">
    <nav class="view-strip" data-tour="view-strip" aria-label="${escAttr(`${host.label}: its views`)}">
      <span class="view-strip-name"><span aria-hidden="true">${host.icon}</span> ${esc(host.label)}</span>
      <span class="view-strip-btns">${fam.map(t => {
        const on = t.id === id;
        return `<button type="button" class="view-btn${on ? ' active' : ''}" data-view="${t.id}"
                  ${on ? 'aria-current="page"' : ''} title="${escAttr(t.label)}"
                  onclick="switchTab('${t.id}')"><span aria-hidden="true">${t.icon}</span> ${esc(t.view || t.label)}</button>`;
      }).join('')}</span>
    </nav>
    ${typeof DecoderSniff !== 'undefined' ? DecoderSniff.stripHtml(id) : ''}
    </div>`;
}

// Puts the strip at the top of the page, and keeps it there: several views
// redraw the whole of <main> themselves (a filter changed, a fetch landed),
// which would take it away again, so a watch on <main>'s children puts it
// back. Only the children — nothing inside a view is watched.
let viewStripWatch = null;
function viewStripKeep(el) {
  const put = () => {
    const html = viewStripHtml(state.activeTab);
    const have = el.querySelector(':scope > #view-strip');
    if (!html) { if (have) have.remove(); return; }
    if (have && have.dataset.for === state.activeTab && el.firstElementChild === have) return;
    if (have) have.remove();
    el.insertAdjacentHTML('afterbegin', html);
  };
  put();
  if (!viewStripWatch && typeof MutationObserver === 'function') {
    viewStripWatch = new MutationObserver(put);
    viewStripWatch.observe(el, { childList: true });
  }
}

// ── Empty state ────────────────────────────────────────────────────────────────

// While the list is on its way: the logo, then the body loadCardInner()
// fills, which paintLoad() repaints as the bytes arrive. aria-busy, so a
// screen reader waits for the outcome rather than reading every count —
// loadFinished() says the outcome once.
function renderLoading() {
  return `
    <div class="page empty-page" style="--page-max:600px">
      <div class="panel empty-card load-card" id="load-card" aria-busy="true">
      ${loadLogoHtml()}
      <div id="load-body">${loadCardInner()}
      </div>
      </div>
    </div>`;
}

// When nothing could be had: what was tried and why each failed, and the
// ways on — the whole chain again, a file from this device, GitHub on its
// own, or the Admin tab's data source panel. The Migration Tool is still
// here for somebody starting from old CSVs, but it no longer leads: nobody
// opening the app needs it, and it used to be the first thing a slow
// connection showed them.
function renderEmpty() {
  const tried = (state.load && state.load.tried) || [];
  const failed = tried.length > 0;
  return `
    <div class="page empty-page" style="--page-max:600px">
      <div class="panel empty-card load-card" id="load-card">
        <h2>${failed ? 'The station list could not be loaded' : 'No data loaded'}</h2>
        ${failed
          ? `<p class="small">Every source was tried, in this order:</p>
        ${loadTriedHtml(tried)}
        <p class="small load-also">Check the connection and try again, or load a copy of
          <strong>stations.json</strong> from this device.</p>`
          : `<p class="small">Load a <strong>stations.json</strong> file to get started.</p>`}
        <div class="empty-actions">
          ${failed ? '<button class="primary" onclick="retryLoad()">↻ Try again</button>' : ''}
          <button${failed ? '' : ' class="primary"'} onclick="document.getElementById('file-input').click()">
            Load stations.json
          </button>
          <button onclick="loadFromGitHub()">Load from GitHub</button>
          <button onclick="switchTab('admin')">🛠️ Admin</button>
        </div>
        <p class="small txt-muted load-also">Starting from CSVs instead? The
          <a href="migrate.html">Migration Tool</a> turns them into a stations.json.</p>
      </div>
    </div>`;
}

// ── STATIONS tab (map + station list + editor) ─────────────────────────────────
// One page: the filter pane on the left drives both the map at the top and the
// station table underneath it, so a filter narrows what is plotted and what is
// listed in the same action.

function renderStationsHtml() {
  const stations = tableStations();
  // Empty while nothing is selected — the panel then carries `hidden` rather
  // than an empty box between the table and the editor.
  const carriers = stationCarriersHtml();
  return `
    <div class="layout map-layout">
      <!-- The tab's own heading (#136). Every panel below is a level under it,
           which is what makes the outline step by one; it is sr-only because
           the nav and the header already say where you are, and this tab has
           less vertical room to spare than any other. -->
      <h2 class="sr-only" id="stations-main-h">${esc(stationsMainHeading())}</h2>
      <!-- One column since #165. This tab spent its whole life as a two-pane
           split: a filter rail on the left, the map and the table on the right,
           a draggable divider between them and a scroller inside each. #164
           took Map display, Draw & measure and the legend out of that rail and
           put them on the map; this takes the last thing left in it — the
           filters — and puts it under the map as a collapsible card, which
           leaves nothing on the left to keep a column for. The map is ~320 px
           wider on every screen as a result, which is the point. -->
      <!-- The map, and the cards — the filters, the list, the path tools, the
           editor — in one wrapper after it (#186, and the side panel since).
           Where the wrapper lives is the one thing that changes. Beside the
           map, it is moved whole into the side panel's Stations pane — less
           the path tools, which go to a pane of their own —
           (syncStationsCardsHome), #stations-main carries is-split, and the map
           fills the height of the window on its own; under the map, it is
           left here and the page is the single column it was designed as.
           Moved, never re-emitted: every card is re-rendered in place by its
           own id, a moved node keeps its listeners, its <details> state and
           its caret, and the Leaflet map beside it never notices. -->
      <div class="stack stn-split${stationsSplitActive() ? ' is-split' : ''}" id="stations-main">
        <div class="panel map-panel${state.mapFullscreen ? ' is-full' : ''}">
         <!-- The map, and everything drawn *over* the map: the note strip, the
              three cards, and the accessible description that stands in for
              markup this canvas does not have. This box is the positioning
              anchor for all of them — it used to be .map-panel itself, and
              stopped being able to be when the credit line moved off the map
              and into the panel under it (#186, mapAttributionBelow). A card
              anchored "bottom: .5rem" against a panel that is map *plus*
              credits is a card anchored below the map, which on a phone put
              the station sheet over the credits and past half the map's
              height. So the stage is the map's own rectangle, and the credit
              line is the panel's second child, outside it. -->
         <div class="mn-map-stage">
          <!-- The map is a canvas: ~3,174 pins and ~3,141 link lines drawn as
               pixels, with no DOM per station to annotate. So it answers the
               chart pattern (design-system §3) rather than pretending to be
               markup — its accessible name carries what it is showing, rebuilt
               on every refresh, and it points at the two places the same
               information exists as text: the note under it, and the station
               table further down, which is the same filtered set row by row. -->
          <div id="leaflet-map" aria-label="Map of the stations in the loaded file"
               aria-describedby="map-alt"></div>
          <p id="map-alt" class="sr-only">
            This map is drawn as a picture and has no per-station markup. The same set it is
            showing is listed as text: the match note on the Stations card says how many stations
            matched and how many were pulled in by a pass range, and the
            <strong>Stations</strong> table — in the side panel beside this map, or under the map
            when the cards are stacked below it — is the same filtered set, one row per station,
            with the name, number, roles and ALERT addresses of each, and a button on every row
            that selects it here. Its own caption names the columns it is carrying, which is not
            the same list in both places.
          </p>
          <div id="map-note" class="map-note" hidden></div>
          <!-- The mode the map is in, while it is in one (map-mode.js): what a
               click does now, and ✕ / Escape to leave. -->
          <div id="map-mode" class="map-mode" role="group" aria-label="Map mode" hidden></div>
          <div id="acma-card" class="acma-card" hidden></div>
          <!-- The Stations map's own card (#175): the station under the last
               pin click or row selection, bottom-left. Stations-only markup
               on purpose — #acma-card is three tabs' shared furniture, this
               is one map's. State-driven, so it is repainted from initMap()
               after every full render rather than dying with the div. -->
          <div id="stn-card" class="acma-card stn-card" data-tour="station-card" hidden></div>
          <!-- The station's label by its pin while the side panel is showing
               the station (#299, syncStnDock): its name and when it was last
               heard, and a press brings the panel up on it. -->
          <button type="button" id="stn-label" class="stn-label" data-tour="station-label" hidden
                  onclick="stnLabelPress()"></button>
          <!-- What is here (#186): the third card in this one rectangle, and
               the only one that is about the ground rather than about something
               on it. Same dress and same exclusion — opening any of the three
               closes the others. (The radio path card was a fourth until it
               moved into the path tools, where it heads the profile and the
               budget it quotes.) -->
          <div id="here-card" class="acma-card stn-card" hidden></div>
         </div>
        </div>
       <div class="stn-cards" id="stations-cards">
        <!-- The station list and its filters, one card. They were two — a
             Filters card (#165, #181) and a Stations card under it — and two
             cards is two borders, two paddings and the gap between them for
             what is one question asked twice: the filters say which stations,
             and the list is that set as rows. So, top to bottom:

               the head   the list's toggle (a real button in the h3, the
                          accordion pattern) with the live row count; the
                          Filters toggle beside it; + Propose and + New at the
                          far end, where the card's actions go — out of any
                          <summary>, since a button in one toggles the card as
                          often as it is pressed
               filters    while the Filters are shut, the first search entry
                          and the two clear buttons (#181: the tab is operated
                          from them, and they must work with the panel shut);
                          open, the whole panel in their place
               the notes  what the filters are doing and which station is
                          selected, on one line — what #165 asked a shut card
                          to go on saying, and what the list is open for
               the list   the scroller, which is what shutting the card puts
                          away; the filters above it stay.

             The two disclosures are buttons and panels rather than <details>
             for #181's reason, and each is remembered. The filters keep the
             id #stations-filter-card: it is the block every search box and
             clear button is found inside. -->
        <div class="panel stn-list-card card-kind card-kind-register" id="stations-list-card">
          <div class="stn-list-head">
            <h3 class="stn-list-title" id="stations-table-h">
              <button type="button" class="stn-list-toggle" id="stations-list-toggle"
                      aria-expanded="${state.stationsListOpen}" aria-controls="stations-list-body"
                      onclick="toggleStationsList()">Stations <span class="badge" id="st-count">${stations.length}</span></button>
            </h3>
            <button type="button" class="filter-toggle" id="filter-toggle"
                    aria-expanded="${state.filtersOpen}" aria-controls="station-filters"
                    onclick="toggleStationFilters()"
                    title="The filters: the search entries and what they look in, the networks, roles, sensors, basin and council, and what is still to be filled in">Filters</button>
            <!-- + Propose (0039): a station where one is meant to go, not yet
                 built — anybody who may edit may propose one; adding one
                 outright is an administrator's. What is here on the map
                 proposes one at the point it was asked about. -->
            <span class="stations-card-actions">
              <button onclick="editorPropose()"
                      title="Propose a station: where one is meant to go, what kind it will be, and the year it is proposed for">+ Propose</button>
              <button onclick="editorNew()" title="Add a station to the register">+ New</button>
            </span>
          </div>
          <div class="filter-card" id="stations-filter-card">
            <div class="filter-quick" id="filter-quick" ${state.filtersOpen ? 'hidden' : ''}
                 >${filterQuickHtml()}</div>
            <div class="filter-panel" id="station-filters" ${state.filtersOpen ? '' : 'hidden'}>
              ${stationFiltersHtml()}
            </div>
          </div>
          <p class="small stn-list-notes"><span id="map-match-note">${mapMatchNoteHtml()}</span>
            <span class="stn-list-sep" aria-hidden="true">·</span>
            <span id="stations-list-note">${stationsListNoteHtml()}</span></p>
          <div class="stations-card-body" id="stations-list-body" ${state.stationsListOpen ? '' : 'hidden'}>
            <!-- Pattern 7a: the wrapper caps its own height, so it is a named
                 scroll region. Named by the heading above it, which carries the
                 row count — so the name says how much is in here, live. -->
            <div class="table-wrap tall" id="stations-table-wrap"
                 role="region" tabindex="0" aria-labelledby="stations-table-h">
              ${stationsTable(stations)}
            </div>
          </div>
        </div>
        <!-- The path tools: the ground under a clicked radio path (or under a
             drawn line), and the link budget over it. A wrapper of their own
             inside the cards, because beside the map they are not in 📍's
             column but in a pane of their own (〽️) — syncStationsCardsHome
             moves this whole, and puts it back here, before the carriers card,
             when the cards go under the map. The profile is always a card, and
             with no line it says how to draw one (PathProfile's empty state) —
             painted by PathProfile.sync() from initMap(). A clicked radio path
             makes it the path's card (MapBackbone.section): the ends, the
             addresses and the channel at its head, over the profile's own
             figures. A region named by its title, which is what focus
             announces when a click on the map sends it here; Escape hands
             focus back. -->
        <div class="stn-cards" id="stations-path-cards">
          <!-- The copies, in a bar of their own over the cards: kept at the
               top of the 〽️ pane as it scrolls (PathProfile.toolbarHtml). -->
          ${PathProfile.toolbarHtml()}
          <div class="panel card-kind card-kind-links" id="path-profile-panel"
               role="region" aria-labelledby="path-card-title" tabindex="-1"
               onkeydown="MapBackbone.onKey(event)"></div>
          <div class="panel card-kind card-kind-links" id="link-budget-panel">${LinkBudget.panelHtml()}</div>
        </div>
        <div class="panel card-kind card-kind-links" id="stations-carriers-card" ${carriers ? '' : 'hidden'}>
          ${carriers}
        </div>
        <div class="panel card-kind card-kind-links" id="blast-card" hidden></div>
        <!-- 🪜 Hops to base (map-hops.js): each route from the station the
             card lit them for to a base station, hop by hop — filled by
             MapHops, and hidden while nothing is lit. -->
        <div class="panel card-kind card-kind-links" id="hops-card" hidden></div>
        <!-- Every edit is looked at as it is made: the card goes gold and the
             field gilded while it differs from what was saved
             (editorUnsavedRefresh, station-editor.js). -->
        <div class="panel card-kind card-kind-station" id="stations-editor-card"
             oninput="editorUnsavedRefresh()" onchange="editorUnsavedRefresh()">
          ${renderStationEditorCard()}
        </div>
       </div>
      </div>
    </div>`;
}

// ── Stations tab: one column ─────────────────────────────────────────────────
// It was two, from #136 until #165: a filter rail on the left, the map and the
// table on the right, a divider that dragged to re-split the width, and a
// scroller inside each column. Every part of that existed to serve a rail that
// was taller than the screen and had to stay beside a map that must not scroll
// away from it.
//
// The rail is gone. #164 moved Map display, Draw & measure and the legend onto
// the map itself; #165 moved the filters under it, as a collapsible card. With
// nothing on the left there is no second column to size, so the divider, the
// stored width and the two inner scrollers went with it, and the page scrolls
// as one piece at every width — which is what it already did below `lg`.
//
// **The one thing that was genuinely lost, said out loud rather than left to be
// discovered:** the split existed because "reaching a filter at the bottom of
// the sidebar dragged the map off the top", and scrolling to a filter now
// scrolls the map away above it. Three things make that a smaller problem than
// it was rather than the same one moved: the filters are a single card
// immediately under the map instead of a rail longer than the viewport, the
// card shuts, and its summary carries the live match note — so what the filters
// are doing is readable without opening them, and reading it does not cost the
// map.

// How much vertical room the header takes. Measured rather than assumed: its
// title and its row of buttons wrap on a narrow window, and the tabs that size
// themselves off what's left read it as --mn-chrome. The Stations panes were
// the first callers and are gone (#165); the Message Log, Network View and the
// Map Generator still size their own scrollers off it.
function updateChromeHeight() {
  const hdr = document.querySelector('header');
  const bar = document.getElementById('mem-bar');
  const h = (hdr ? hdr.offsetHeight : 0) + (bar && !bar.hidden ? bar.offsetHeight : 0);
  // Under Calm the open group's row of tabs sits over the page and the side
  // panel (#section-bar), and on a phone the bar along the foot covers the
  // bottom of the screen — both are screen that a "fill the rest of it" height
  // cannot have, so both are counted as chrome.
  // Each is also kept as its own measure: the bar down the side starts under
  // the banner but beside the row, so it has the row's height back
  // (styles.css), and what stands at a phone's foot — a toast, ↑ — stands on
  // the bar rather than behind it.
  let secH = 0, footH = 0;
  if (lookUsesCalmShell()) {
    const sec = document.getElementById('section-bar');
    if (sec && !sec.hidden) secH = sec.offsetHeight;
    // Fixed, so it has no offsetParent to ask; a box with no height is one
    // the stylesheet has put away.
    const foot = document.querySelector('.field-bar');
    if (foot) footH = Math.round(foot.getBoundingClientRect().height);
  }
  const root = document.documentElement.style;
  root.setProperty('--mn-chrome', `${h + secH + footH}px`);
  root.setProperty('--mn-secbar', `${secH}px`);
  root.setProperty('--mn-footbar', `${footH}px`);
  // The Stations map beside its cards is the other thing whose height is "the
  // viewport, less whatever is above it", and it is measured here for the same
  // reason:
  // this function already runs on every resize and every time the memory strip
  // enters or leaves the layout, which is the whole list of things that move it.
  syncStationsSplitHeight();
}

// How tall the Stations map may be while its cards are beside it in the side
// panel: from where it starts to the bottom of the window. Measured rather than
// computed from tokens, and that is the point — the first version guessed
// `calc(100dvh - var(--mn-chrome) - 2rem)`, which missed #main-content's own
// padding and the layout gap above the panel, and left the *page* scrolling
// behind columns that were each already scrolling. Three scroll regions where
// there should be one is what "the scroll is a bit funny" describes.
//
// The element's own top is the honest figure, whatever the padding above it
// turns out to be, so nothing here has to be kept in step with the stylesheet.
function syncStationsSplitHeight() {
  const main = document.getElementById('stations-main');
  if (!main) return;
  // Not while the cards are under the map, and — the part that was missing —
  // not while they are *folded* there. Below `lg` they go back under the map
  // and is-split comes off, so this variable is not read there at all, and the
  // page is deliberately one long scroller. Measuring against that page and
  // writing the answer down anyway is how the floor below used to get stored:
  // the figure meant nothing at the width it was taken, and it was still there
  // at the width that reads it. stationsSplitActive() is the same width test
  // the table's own column set follows, which is the point of it being a
  // function rather than the media query written out twice.
  if (!stationsSplitActive()) {
    main.style.removeProperty('--mn-split-h');
    // …and forget what was last applied, so the next measurement counts as a
    // change and re-measures the map. Leaving the old figure here would let a
    // fold-and-unfold end with Leaflet still projecting against the folded box.
    lastSplitHeight = null;
    return;
  }
  // Document-relative, so a page that happens to be scrolled measures the same.
  const top = main.getBoundingClientRect().top + window.scrollY;
  const overflow = () => document.documentElement.scrollHeight - window.innerHeight;
  const put = (v) => main.style.setProperty('--mn-split-h', `${v}px`);
  // On a phone the map runs to the foot of the screen: the gap is a desktop
  // page's margin, and a phone's map is edge to edge (styles.css).
  let h = Math.max(STATIONS_SPLIT_FLOOR,
                   Math.round(window.innerHeight - top - (isPhoneNav() ? 0 : STATIONS_SPLIT_FOOT)));
  put(h);
  // …and then check the answer, because what is *below* the columns cannot be
  // measured from above them: #main-content's own bottom padding, a margin on
  // the layout, whatever a future breakpoint adds.
  //
  // **The check used to be wrong, and it is worth saying how, because the
  // reasoning reads as sound.** It took the document's overflow and subtracted
  // the whole of it: "whatever the page overflows by, this element is that much
  // too tall". That sentence is only true while this element is the thing
  // making the page overflow. Let anything else on the page stick out below the
  // fold — a rail that has stopped fitting, a card that escaped its scroller,
  // one frame of a layout that has not settled — and the columns were charged
  // for all of it and collapsed to the floor: a 929 px map became 306 px, the
  // right-hand pane went with it, and the page shortened in the same gesture.
  // Nothing threw, the two columns stayed columns, and every figure involved
  // was a real measurement of something.
  //
  // So the question is not "how far does the document overflow" but "how much
  // of that is *this element*", and the only honest way to ask it is to shrink
  // the element and see whether the page got shorter. Whatever the shrink
  // bought is what it was too tall by; whatever it did not buy was never its to
  // pay. Two measurements rather than one, and still one correction rather than
  // a loop — a loop that kept going would be a loop that could not stop on a
  // rounding error.
  const over = overflow();
  if (over > 0) {
    const probe = Math.max(STATIONS_SPLIT_FLOOR, h - over);
    put(probe);
    const bought = Math.min(h - probe, Math.max(0, over - overflow()));
    h -= bought;
    if (h !== probe) put(h);
  }
  // Changing this changes the map's height, and Leaflet caches the container's
  // size — so a height set without a re-measure leaves the map projecting
  // against a box it no longer has. Nothing looks wrong: the tiles draw, the
  // pins draw, and every screen point Leaflet hands back is out by half the
  // difference, so a click lands somewhere other than what is under the cursor.
  // The memory strip entering the layout is the case that found it: it is what
  // calls this a second time, sixteen pixels after the map was built, and
  // `npm run linkbudget` caught the result as "a click dead on a pin sets an
  // end" failing on a pin the pointer was dead on.
  //
  // The Stations map is measured at once as well as with the others a turn
  // later: on the tab's first build this runs before a single pin is on it,
  // and a map left on its old box until then was fitted and drawn there, then
  // drawn again at the new one — every pin twice, a third of a second of a
  // slow laptop's Stations tab. The later pass then finds nothing to change.
  if (h !== lastSplitHeight) {
    lastSplitHeight = h;
    if (state.map) { try { state.map.invalidateSize(); } catch (_) {} }
    invalidateMapSizes(0);
  }
}
let lastSplitHeight = null;

// The filters' own toggle, in the Stations card's head. A plain button rather
// than a <summary> (#181) — see the markup — so the state is not kept for us by
// the element and this has to move it in both directions.
function toggleStationFilters() {
  setStationFiltersOpen(!state.filtersOpen);
}

// The filters, open or shut. Remembered between visits, which is the
// difference between this card and the path tools further down: Path profile
// and Link budget are things you open to answer one question and close again,
// and the filters are how this tab is *operated*. An operator who wants the map
// to have the whole screen shuts this once and means it.
//
// It moves the disclosure and nothing else — the panel's contents and the head
// row are both already drawn, and a full re-render here would take the caret
// out of whichever box was just typed in. #160's lockup was a handler that
// replaced the card it was called from; setting three attributes is the same
// restraint, expressed against a <div> instead of a <details>.
//
// The one thing that does need doing is the handover between the two search
// boxes. They are one entry — the quick box in the head row and the first box
// in the panel edit `state.filters.searches[0]` — so whichever is about to
// become visible catches up with what was typed into the other. Neither is
// touched while it is the visible one, which is what keeps the caret.
function setStationFiltersOpen(open) {
  state.filtersOpen = !!open;
  localStorage.setItem('mn-filters', state.filtersOpen ? 'open' : 'closed');
  const btn   = document.getElementById('filter-toggle');
  const panel = document.getElementById('station-filters');
  const quick = document.getElementById('filter-quick');
  if (btn)   btn.setAttribute('aria-expanded', state.filtersOpen ? 'true' : 'false');
  if (panel) panel.hidden = !state.filtersOpen;
  if (quick) quick.hidden = state.filtersOpen;
  if (state.filtersOpen) renderSearchStack();
  else                   renderFilterQuick();
}

// The station list, open or shut. Remembered for the same reason the filters
// are: this is not a card you open to answer one question, it is the tab's
// other half, and an operator who shuts a 1,300-row scroller to get the map
// and the editor onto one screen means it. What it shuts is the scroller: the
// head, the filters and the notes above it stay, since the tab is operated
// from them. Two attributes and the state, and nothing re-rendered — see the
// note above about #160.
function setStationsListOpen(open) {
  state.stationsListOpen = !!open;
  localStorage.setItem('mn-stations-list', state.stationsListOpen ? 'open' : 'closed');
  const btn  = document.getElementById('stations-list-toggle');
  const body = document.getElementById('stations-list-body');
  if (btn)  btn.setAttribute('aria-expanded', state.stationsListOpen ? 'true' : 'false');
  if (body) body.hidden = !state.stationsListOpen;
}

function toggleStationsList() {
  setStationsListOpen(!state.stationsListOpen);
}

// A row picked in the list shuts the list: the pick is what it was open for,
// and shut it gives the map and the editor card the room. The triangle turns
// gold while it is shut (styles.css) so the way back is easy to find. Only a
// pick that selects shuts it — clicking the selected row again deselects, and
// a row taken by an armed link-budget end is an answer, not a pick.
// A pick from the keyboard would leave focus on a row the shut list hides, so
// it goes to the toggle, and the station card's Escape comes back there too.
function pickStationFromList(id) {
  const was = state.selectedId;
  const body = document.getElementById('stations-list-body');
  const fromList = !!body && body.contains(document.activeElement);
  selectStation(id);
  if (was === id || state.selectedId !== id) return;
  // Beside the map the list folds away under the station the pick put in the
  // side panel (#299), and comes back as it was on ← All stations: it is not
  // shut, and focus goes to the station — Escape or ← brings it back to the
  // row it came from (closeStnCard).
  const card = document.getElementById('stn-card');
  if (card && !card.hidden && card.classList.contains('is-docked')) {
    if (fromList) card.focus({ preventScroll: true });
    return;
  }
  setStationsListOpen(false);
  const btn  = document.getElementById('stations-list-toggle');
  if (btn && body && body.contains(document.activeElement)) {
    btn.focus({ preventScroll: true });
    if (state.stnCard.id) state.stnCard.opener = btn;
  }
}

// What the notes line says after the match note. A shut list must still
// answer the question it is open for — the count badge says how many the
// filters kept, and this says which one is selected, because the selected row
// is the one thing in a shut list that the editor card below is talking about.
function stationsListNoteHtml() {
  const s = state.selectedId && state.data
    ? state.data.stations.find(x => x.id === state.selectedId) : null;
  return s ? `Selected: ${esc(s.name)}` : 'No station selected';
}

// Keep that note honest. Called from every path that changes the selection —
// which is rerenderStations(), the one thing they all already go through.
function refreshStationsListNote() {
  const el = document.getElementById('stations-list-note');
  if (el) el.innerHTML = stationsListNoteHtml();
}

// ── Full-screen map ──────────────────────────────────────────────────────────
// Not a modal, and deliberately not Modal: Modal.close() wipes its innerHTML
// down all three of its exits, which would destroy a live Leaflet map's DOM
// mid-flight. Instead the existing .map-panel — the positioning anchor every
// map overlay (map-note, the ACMA and station cards, corner controls) already hangs
// off — is fixed to the viewport with a class, so the whole working surface
// comes along and the map object is never moved or rebuilt. The flag lives in
// state so renderStationsHtml() re-emits the class across in-tab re-renders
// (which rebuild the map); the Escape listener is transient and dies with the
// map in stopStationsMap(), then syncMapFullEsc() in initMap() re-arms it.
//
// **Everything except the side panel.** The map's tools live in the side
// panel's strip, and a full-screen map that had covered them would be a map
// that could only be looked at. So the side panel stays on screen beside it, at
// the width it had, strip and open pane both: the map is fixed to the window
// with its right edge at the side panel's (--mn-side-w, which the side panel
// keeps current — syncDockWidth), and the side panel is fixed to the window's
// right edge above the header for as long as full screen lasts (styles.css).
// Its panes and its handle all go on working, and the map is re-measured
// whenever the side panel changes width under it (renderDock, which is instant
// for as long as this lasts). On a phone that is the rail alone: a pane opens
// as a drawer over the full-screen map, the way it opens over the page.
let mapFullEscListener = null;

// Whether a full-screen map is on screen right now — asked of the class the
// stylesheet keys off rather than of the flag, which can say full screen while
// no map is drawn: a file not loaded yet, or a render of the tab half-way done.
function mapFullOnScreen() {
  return !!document.querySelector('.map-panel.is-full');
}

function toggleMapFullscreen(on) {
  state.mapFullscreen = on == null ? !state.mapFullscreen : !!on;
  const had = document.activeElement;
  const el = document.getElementById('leaflet-map');
  const panel = el && el.closest ? el.closest('.map-panel') : null;
  if (panel) panel.classList.toggle('is-full', state.mapFullscreen);
  const b = document.querySelector('.mn-map-full');
  if (b) syncMapFullBtn(b);
  syncMapFullEsc();
  // Written before the map is measured, so the edge the map is measured
  // against is already the side panel's. The whole side panel rather than
  // its width alone: a phone's rail comes out for full screen, whose way back
  // (⛶) is in it, and goes away again after unless the operator had put it
  // out — taking ⛶ with it, and with ⛶ the focus that pressed it, which goes
  // to ⋮ (dockFocusBack).
  renderDock({ instant: true, remeasure: false });
  if (had && had !== document.body && had.closest && had.closest('#help-panel')
      && !had.getClientRects().length) dockFocusBack(null);
  // No CSS transition on the class, so the container is already its new size.
  invalidateMapSizes(0);
  announce(state.mapFullscreen
    ? 'Map is full screen, with the side panel beside it. Press Escape to exit.'
    : 'Map back in the page.');
}

// ── Side by side ─────────────────────────────────────────────────────────────
// The map filling the page on the left, and everything that is normally under
// it — the filters, the station list, the path tools, the editor — in the side
// panel beside it (#186, and the dock since). Which of the two shapes the tab
// takes is decided by the width of the window and by nothing else: above the
// `lg` breakpoint the cards are beside the map, at or below it they are under
// it in one long page. There is no switch. There was one — a ◫ button beside
// ⛶, remembered as a preference — and it went, because it was a mode laid over
// a decision the width already made: below `lg` the cards folded under the map
// whatever it said, so on every phone it was a button that did nothing, and
// above `lg` "off" was the stacked page at a width with room for both halves,
// which nobody asked for once the side panel held the cards.
//
// This tab was two columns once and stopped being them at #165, and this is not
// that split coming back: what went away was a *filter rail* beside the map,
// which had nothing to do with the map and had to be scrolled past to reach it.
// What this puts beside the map is the map's own answer — the list of what
// matched, the card of what is selected, the profile of the path just clicked —
// so the two halves are one question and its answer rather than a tool and its
// settings.
//
// It was a grid of three columns inside <main> until the side panel took the
// right-hand one: the map, a divider that dragged, and a column of cards with a
// scroller of its own — beside a help rail that was a second right-hand column
// with a scroller of its own. Two columns doing one job. The cards are a pane of
// the side panel now, the divider is the panel's own width handle, and the
// width it sets is the panel's rather than a percentage of <main>.
//
// The map fills the height of the window rather than the page scrolling past
// it — which is the whole point of having the cards beside it: the map stays in
// view while the list beside it is read. That is also why the cards are *not*
// put beside the map at or below `lg` — a 400 px map beside a 400 px pane is
// two things too narrow to read rather than two things in view — and the
// column there is the page's own scroller, the shape the tab was designed in.
//
// A phone is the exception, and not because the cards fit beside its map:
// they do not, and they are not beside it. They are a pane of the side panel
// there as here, which on a phone is a drawer over the map, and the map has
// the whole screen under the banner the way it has the window here — so that
// a phone opened to look at a map is looking at one, rather than at a third
// of a screen of it above a page of cards.
//
// What is left under the map: the page's own bottom padding. Small, and a
// figure rather than a measurement because there is nothing below the map to
// measure — it is the gap that stops the map ending flush with the window edge.
const STATIONS_SPLIT_FOOT = 12;
// The shortest the map may be made, whatever the measurement says. The same
// figure as `.stn-split.is-split`'s own min-height — the stylesheet holds the
// floor for the frame before the first measurement, this holds it for every
// measurement after.
const STATIONS_SPLIT_FLOOR = 360;

// Whether the cards are in the side panel rather than under the map: the one
// question every part of the layout asks, and a width test and nothing more.
// Anything that changes with the layout — the station table's columns, the
// map's height, whether the side panel has a Stations pane, which way the
// station card's pointer to the cards faces — asks this rather than reading
// the media query for itself. Named off BREAKPOINTS for the same reason
// isPhoneNav() is: the media queries here and the folds init.js listens for
// are the same breakpoints, and `npm run shell` holds the stylesheet to that
// list.
//
// Two widths say yes. Above `lg` the cards are beside the map. At a phone's
// they are a drawer over it, opened from the rail — and the map has the whole
// screen, which is the reason: under the map they were a page to scroll the
// map away to reach, on a screen whose map was already a third of it. Between
// the two, a tablet's, they stay under the map (the note above the constants
// says why).
function stationsSplitActive() {
  return !window.matchMedia(`(max-width: ${BREAKPOINTS.lg}px)`).matches || isPhoneNav();
}

// Repaint the station table if — and only if — the column set it is holding is
// no longer the one stationsSplitActive() asks for. Called from the one thing
// that can change that answer, the fold at `lg` (init.js). The check is what
// stops a crossing the table already matches — one rendered on the far side
// of it — from throwing away 500 rows and the keyboard's place in them.
function syncStationsTableCols() {
  if (!document.getElementById('stations-table-wrap')) return;
  if (stationsColsNarrow === stationsSplitActive()) return;
  rerenderStations();
}

// Put the cards where stationsSplitActive() says they go — the side panel's
// Stations pane, or under the map — and paint the side panel to match. A move,
// never a re-render: the wrapper is one element and every card in it is
// re-rendered in place by its own id wherever it is, so moving it keeps the
// table's scroll, the editor's caret and every <details> as they were, and the
// Leaflet map beside it is not rebuilt.
//
// `opts` goes to renderDock(). A render of the tab passes instant and no
// re-measure, because its map is built after this; the fold leaves the side
// panel to slide and re-measure the map for itself.
//
// The path tools (#stations-path-cards) go with the cards but not *in* them:
// beside the map they are the side panel's 〽️ pane, and under it they go back
// into the column where the render emitted them — after the list, before the
// carriers card — so the single column reads as it always did.
function syncStationsCardsHome(opts) {
  const cards = document.getElementById('stations-cards');
  const paths = document.getElementById('stations-path-cards');
  const main  = document.getElementById('stations-main');
  if (cards && main) {
    dockEl();
    const split = stationsSplitActive();
    const pane = split ? document.getElementById(dockPaneId('stations')) : null;
    moveCardsKeepingFocus(cards, pane || main);
    if (paths) {
      if (split) moveCardsKeepingFocus(paths, document.getElementById(dockPaneId('paths')));
      else moveCardsKeepingFocus(paths, cards, document.getElementById('stations-carriers-card'));
    }
    main.classList.toggle('is-split', !!pane);
  }
  // <main>'s own heading says what is in <main>: with the cards in the side
  // panel that is the map alone, and a screen reader walking the headings
  // should not be told the filters and the list are here when they are not.
  const h = document.getElementById('stations-main-h');
  if (h) h.textContent = stationsMainHeading();
  renderDock(opts);
}

// Put a wrapper of cards into `parent` — before `before` when there is one —
// unless it is already there. Moving a node that holds focus blurs it, and the
// blur lands on <body>: a row button or the editor's Name field someone was in
// when the window crossed the fold would send the next Tab back to the top of
// the page. So focus is carried across the move. The old fold was CSS alone and
// never had to.
function moveCardsKeepingFocus(node, parent, before = null) {
  if (!parent) return;
  if (node.parentNode === parent && (!before || node.nextElementSibling === before)) return;
  const had = node.contains(document.activeElement) ? document.activeElement : null;
  parent.insertBefore(node, before && before.parentNode === parent ? before : null);
  if (had && document.contains(had)) had.focus({ preventScroll: true });
}

function stationsMainHeading() {
  return stationsSplitActive() ? 'Stations — map' : 'Stations — map, filters and station list';
}

// The cards and the path tools out of the side panel, wherever they are.
// Called before the tab is rendered again — so the fresh copy that render emits
// is the only copy on the page, rather than a second #stations-editor-card that
// getElementById would find *after* the stale one in the side panel — and when
// the tab is left, because a great deal of this file reads "no
// #stations-table-wrap" as "not on the Stations tab" (syncStationsTableCols,
// repaintStnCard, LinkBudget and PathProfile's rerenders, MapBlast's card…),
// and a stale card left in the side panel would have them painting into it
// behind every other tab.
function dropStationsCards() {
  for (const [key, id] of [['stations', 'stations-cards'], ['paths', 'stations-path-cards']]) {
    const pane = document.getElementById(dockPaneId(key));
    const cards = pane && pane.querySelector(`#${id}`);
    if (cards) cards.remove();
  }
}

// The lg crossing (init.js), and anything else that changes whether the cards
// fit beside the map: move them, repaint the table's column set, and re-measure
// the map's height — which is the window's beside the cards and the page's
// under them.
function stationsLayoutChanged() {
  // Full screen and the fold together: the cards leave the side panel for
  // their place under the map — which the full-screen map covers — and focus
  // carried with them (syncStationsCardsHome) would be typing into a search
  // box nobody can see. So it goes to ⛶ in the strip — the control that says
  // the map is covering them, and the one that gives them back — and failing
  // that to the map.
  const cards = document.getElementById('stations-cards');
  const held = [cards, document.getElementById('stations-path-cards')];
  const hidFocus = state.mapFullscreen && held.some(c => c && c.contains(document.activeElement));
  if (state.activeTab === 'stations') syncStationsCardsHome({ instant: true });
  if (hidFocus && cards && cards.closest('#stations-main')) {
    const to = [document.querySelector('#help-panel .mn-map-full'), document.getElementById('leaflet-map')]
      .find(n => n && n.getClientRects().length);
    if (to) to.focus({ preventScroll: true });
  }
  syncStationsTableCols();
  syncStationsSplitHeight();
  // The station card on the map points at the cards — "shown in the side
  // panel →" or "under the map ↓" — and has just started pointing the wrong way.
  repaintStnCard();
}

// The corner button, told what it is currently doing. Called on build (the
// 'screen' group, below) and again on every change of the flag, from
// toggleMapFullscreen().
//
// It writes the label and leaves the icon alone, which it did not before #192:
// it set `textContent`, which replaced the `.mn-mapctl-ico` span MapChrome
// draws every icon in and left this one button's glyph sitting a half-pixel off
// its neighbours'. The icon is the button's; the state is this function's.
function syncMapFullBtn(b) {
  if (!b) return;
  const full = state.mapFullscreen;
  b.setAttribute('aria-pressed', String(full));
  const label = full ? 'Exit full screen (Escape)' : 'Full screen';
  b.title = label;
  b.setAttribute('aria-label', label);
}

// Everything Tab can stop on inside `roots`, in page order: on screen, not
// disabled, not taken out of the order with tabindex="-1", and one stop per
// radio group — the checked one, or the first when none is.
function mapFullTabStops(roots) {
  // Everything the browser itself would stop on. `summary` is the one that is
  // easy to forget and costly to: it is the only way to open a <details>, and
  // without it no disclosure beside a full-screen map — the Stations list
  // card, the link budget, Place by numbers, the ACMA options — could be
  // opened from the keyboard at all. Only a details' own first summary counts,
  // and only when it is drawn (the rect check below drops one inside a shut
  // details, whose contents have no box).
  const sel = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), '
            + 'textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), '
            + 'details > summary:first-of-type, [contenteditable]:not([contenteditable="false"])';
  const radios = new Map();   // the form or root a radio group is in → the group names already stopped at
  const out = [];
  for (const root of roots) {
    if (!root) continue;
    for (const n of root.querySelectorAll(sel)) {
      if (n.tabIndex < 0 || !n.getClientRects().length) continue;
      if (getComputedStyle(n).visibility === 'hidden') continue;
      if (n.type === 'radio' && n.name) {
        const scope = n.form || root;
        if (!radios.has(scope)) radios.set(scope, new Set());
        const done = radios.get(scope);
        if (done.has(n.name)) continue;
        const group = [...scope.querySelectorAll(`input[type="radio"][name="${CSS.escape(n.name)}"]`)]
          .filter(r => !r.disabled && r.getClientRects().length);
        if ((group.find(r => r.checked) || group[0]) !== n) continue;
        done.add(n.name);
      }
      out.push(n);
    }
  }
  return out;
}

function syncMapFullEsc() {
  if (state.mapFullscreen && !mapFullEscListener) {
    mapFullEscListener = e => {
      // Modal's capture-phase handler preventDefaults Escape without stopping
      // propagation — so a dialog opened over the full-screen map takes the
      // key and the map stays full; only an unclaimed Escape exits. The other
      // Escape consumers (bug reporter, draw tools, mem panel, sign-in, the
      // phone drawers) claim the key the same way.
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') { e.preventDefault(); toggleMapFullscreen(false); return; }
      // Tab cycles within what is on screen while the map owns the viewport —
      // Modal's own walls, borrowed. Without this, Tab walks off into the
      // station table, the nav and the mem-bar, all invisibly underneath the
      // fixed panel (and the mem panel opens at z 1500, *below* it — a dialog a
      // keyboard user could enter and never see).
      //
      // What is on screen is the map *and the side panel beside it*, which is
      // where its tools are. Two places rather than one is why every Tab is
      // placed here rather than only the ones at either end: the browser's own
      // next stop after the map's last control is whatever follows it in the
      // page — the cards under the map, when they are there, hidden under the
      // map — and one Tab onto something nobody can see is the failure these
      // walls exist to prevent. Radio buttons keep the browser's rule of one
      // stop per group, at the one that is checked.
      if (e.key !== 'Tab') return;
      const panel = document.querySelector('.map-panel.is-full');
      if (!panel) return;
      // A dialog open over the map has walls of its own (Modal), and they only
      // claim the key at their ends — so a Tab between two of its controls
      // arrives here unclaimed, and placing it would throw focus out of the
      // dialog onto the map behind it.
      const active = document.activeElement;
      if (active && active.closest && active.closest('#app-modal, [aria-modal="true"]')) return;
      // A phone included: its rail stands beside the full-screen map as the
      // strip does on a desktop, with the map's tools in it.
      const side = document.getElementById('help-panel');
      const items = mapFullTabStops([panel, side]);
      if (!items.length) return;
      let at = items.indexOf(active);
      // Focus can be somewhere that is not a stop of its own — a click on a
      // card's body, a control that has just gone to tabindex -1. Inside one of
      // the two places, the next stop is the one after it in the page, not the
      // first stop on the map.
      if (at < 0 && active && (panel.contains(active) || (side && side.contains(active)))) {
        const after = items.findIndex(n => active.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING);
        at = after < 0 ? items.length - 0.5 : after - 0.5;
      }
      e.preventDefault();
      const i = at === -1 ? (e.shiftKey ? items.length - 1 : 0)
              : e.shiftKey ? Math.ceil(at) - 1 : Math.floor(at) + 1;
      const next = items[((i % items.length) + items.length) % items.length];
      next.focus();
    };
    document.addEventListener('keydown', mapFullEscListener);
  } else if (!state.mapFullscreen && mapFullEscListener) {
    document.removeEventListener('keydown', mapFullEscListener);
    mapFullEscListener = null;
  }
}

// ── The Stations map's own controls (#164, regrouped at #192) ────────────────
// Map display, Draw & measure and the legend, as icons in the map's top-right
// corner under the base-map picker. They were three panels in the sidebar until
// #164; what moved is where they are drawn, not what they are — every one of
// them keeps the id it had, so mapDisplayControlsHtml(), MapDraw.rerenderPanel()
// and rerenderMapLegend() go on finding their own markup and re-rendering it in
// place without knowing it has moved.
//
// **What #192 changed is the corner rather than the controls.** Every icon now
// states the group it belongs to and where in that group it sits, and
// MapChrome draws the column out of those two numbers (map-controls.js holds
// the reasoning). Nothing here is built out of `L.control` any more: five
// corner buttons were five copies of the same Leaflet plumbing, and the copies
// had drifted — three set `textContent` where the panels beside them set an
// icon span, one carried `aria-pressed` and two that are also modes did not.
//
// The order the icons are *declared* in below is the order they appear in the
// corner, which is not the order they are added in: MapPolar.attach() runs long
// after this function and drops 📡 into the middle of the tools group, where it
// belongs, rather than at the bottom of the column where it landed before.
//
// **And the corner is not where they are, at any width.** This map hands every
// one of them to the side panel (MapChrome.dockInto, initMap), which stands them
// in its strip in these same groups and this same order — a panel as a pane
// with a button of its own, a button as itself — and on a phone that strip is a
// rail beside the map, its panes drawers. Everything said below about "the
// corner" is the arrangement the strip copies, and what the corner would hold
// if the side panel ever handed them back. Nothing here needs to know where
// they are: each control is found again by its id or its class, and neither
// changes with where it is standing.
//
// Rebuilt with the map, on every render of the tab: initMap() calls this after
// addBaseLayers() and before the modules attach.
function stationsMapPanels(map) {
  // 🗺️ Map look: the one button for everything about how the map is drawn —
  // Layers, Imagery over time, the Legend and Latency & signal — on the map it
  // changes rather than in the side panel's rail. Their panes are still the
  // side panel's, with a row of tabs between them (app.js, syncDockSubnav);
  // this opens the one showed last. Like ↺ it is built to stay in the corner
  // (`corner: true`), and so are 🔍 and ⛰️ below it.
  MapChrome.button(map, {
    className: 'mn-map-look', icon: Glyphs.rail('layers'), name: 'Map look',
    title: 'Map look — base maps and layers, imagery over time, the legend, and colouring the pins by latency or signal',
    ariaLabel: 'Map look — layers, imagery over time, the legend, latency and signal',
    // Only beside a side panel that takes the panes it opens: a map whose host
    // keeps its panels in the corner (never, in the app) has them there.
    group: 'show', order: 5, corner: true, hidden: !dockAcceptsPanels(),
    onClick: () => openMapLook(),
  });
  // ── What the map shows ─────────────────────────────────────────────────────
  // The base maps were an icon of their own (🗺️ Base map, show/10) until they
  // became a blend rather than a choice; they are the first section of Map
  // display now, which took over the 🗺️ from the 👁️ it had. addBaseLayers()
  // was told not to build a panel (initMap) and publishes the section as
  // map.mnBases instead: its markup is emitted by mapDisplayControlsHtml(), and
  // its listeners are bound here, on the panel body, which outlives every
  // re-render of the block inside it.
  MapChrome.panel(map, {
    id: 'display', icon: '🗺️', dockIcon: Glyphs.rail('layers'), title: 'Layers',
    btnLabel: 'Layers — base maps, overlays, link colours and labels',
    group: 'show', order: 20,
    // The ACMA block is the panel's last section, and has a heading of its own
    // like the rest: with only a rule above it, its one switch read as one more
    // row of Labels & export.
    // The find box first, over everything under it (mapDisplayFindHtml).
    // Then Views (map-views.js): the ready-made mixes for each audience, how
    // the radio paths are drawn and how strong they are. A sibling of the
    // block below rather than a part of it, so the headings and the tests
    // that walk that block's rows are the block they always were; Views
    // filters its own rows for the box (MapViews.find).
    // The map's own layers and controls under Views are a card of their own
    // (.mapd-controls, styles.css "Layers in two halves"): two different
    // things, told apart by colour as the Stations cards are.
    html: () => `
      ${mapDisplayFindHtml()}
      <div id="map-views-block" class="mapd-views">${MapViews.html()}</div>
      <div class="mapd-controls" id="map-controls-group" role="group" aria-labelledby="map-controls-h">
        <div class="mapd-controls-h" id="map-controls-h">Map layers &amp; controls</div>
        <div id="map-display-block">${mapDisplayControlsHtml()}</div>
        <div class="filter-block"><div class="map-display-h">ACMA licences</div>${acmaFilterBlockHtml()}</div>
      </div>`,
    // The panel is rebuilt with the map on every render of the tab; the find
    // term is not, so a term that was in the box comes back filtering the rows
    // that were just built.
    onMount: body => {
      if (map.mnBases) map.mnBases.bind(body);
      MapViews.bind(body);
      applyMapDisplayFind();
    },
  });
  MapChrome.panel(map, {
    id: 'legend', icon: '🔑', dockIcon: Glyphs.rail('legend'), title: 'Legend',
    group: 'show', order: 30,
    html: () => `<div class="map-legend" id="map-legend">${mapLegendHtml()}</div>`,
  });
  // ⏱️ Latency is show/40, from MapLatency.attach(), which runs later: the
  // pins coloured by how fresh each station's data is, and a pane that sums
  // that up for the stations in view (map-latency.js).

  // ── The tools you point at the map ─────────────────────────────────────────
  // What these three have in common, and what separates them from the group
  // above: each of them is armed here and then used *over there*, on the map
  // itself. Draw wants a click to start a line, What is here wants a click to
  // ask about a point, and the polar plot wants a station to sweep from.
  MapChrome.panel(map, {
    id: 'draw', icon: '✏️', dockIcon: Glyphs.rail('draw'), title: 'Draw & measure',
    group: 'tools', order: 10,
    html: () => `<div id="map-draw-panel">${MapDraw.panelHtml()}</div>`,
    // The stations a drawn shape's Select inside picked — or a ctrl-click on
    // a pin — as a card of their own under this one (map-draw.js, "The
    // selection's card"). Empty, and so not there, while nothing is picked.
    after: { id: 'map-draw-sel', html: () => MapDraw.selectionHtml() },
  });
  // 📡 Polar radio coverage is tools/20 — MapPolar.attach(), which runs later —
  // 🗼 Repeater site finder tools/25, from MapSites.attach() after it,
  // 🚚 Station relocation finder tools/26, from MapRelocate.attach() after that,
  // 🎯 Best repeater tools/27, from MapBestRepeater.attach() after that,
  // 🕵️ Suspect repeater tools/27.5, from MapSuspect.attach() after that,
  // ⚖️ Repeater comparison tools/28, from MapRepCompare.attach() after that,
  // 📜 ACMA licences tools/29, from MapAcma.attach() after that, and
  // 🌊 Riverside sites tools/29.5, from MapRiverScout.attach() last.
  //
  // What is here (#186) — arm it, click the map, and the card in the opposite
  // corner says what the app knows about that point. A plain corner button
  // rather than a panel: it toggles a *mode*, and a mode has nothing to
  // disclose. MapHere.syncBtn() finds it again by its class and is what puts
  // the armed dress and the "Click the map to say where" label on it.
  MapChrome.button(map, {
    className: 'mn-map-here', icon: Glyphs.rail('here'), name: 'What’s here?', title: 'What’s here?',
    group: 'tools', order: 30, pressed: MapHere.armed(),
    onClick: () => MapHere.arm(),
  });
  // The magnifier (map-magnify.js): a glass that follows the mouse — or is
  // dragged by a finger — showing the ground under it closer up, the pins as
  // small dots and their names faint, every line and overlay left out, for
  // what they sit on top of on the imagery. A switch rather than a pane: on, it has nothing to set but its
  // power, which Shift + scroll (or a tap on the glass) changes where it is.
  // Last in Tools, beside What's here?, the other one about the ground at a
  // point rather than the network.
  MapChrome.button(map, {
    className: 'mn-map-magnify', icon: Glyphs.rail('magnify'), name: 'Magnifier',
    title: 'Magnifier — a glass over the map showing the ground under the pins, names and radio paths, closer up: the pins as small dots, their names faint, and the property lines, roads and rivers the map is drawing kept. Shift + scroll changes how close; Esc puts it away',
    ariaLabel: 'Magnifier — shows the ground under the pins, names and lines, closer up, the pins as small dots',
    group: 'tools', order: 40, pressed: MapMagnify.on(), corner: true,
    onClick: () => MapMagnify.toggle(),
  });

  // ── The 3-D view, as one cluster ───────────────────────────────────────────
  // In a corner — which this map's controls are not in at any width now
  // (dockInto), but which is what the side panel's arrangement is copied from —
  // the mode is a full-height button and its panel the thin caret under it,
  // sharing its edge, in the idiom every split button in every toolbar uses:
  // **press the big half to do the thing, press the small half for what it
  // does it with.** Before #192 they were four buttons apart and read as two
  // unrelated ⛰️s.
  //
  // In the side panel the cluster stands last in the Map section
  // (dockStripGroups): the 3-D view is a way of showing the map. And there it
  // is one button, ⛰️, which opens its settings as it tilts the map
  // (toggleStations3d) — the panel has no button of its own there (`strip:
  // false`). Until October 2026 the cluster was in the foot with 🧹 and ⛶, and
  // the settings had a 🎚️ beside ⛰️: two buttons for one thing. The panel keeps
  // its id and its markup, so map-3d.js re-renders it in place as ever: the
  // exaggeration, the line-of-sight sheets, the rising water and the note on
  // what the relief is.
  //
  //
  // The 3-D canvas covers every Leaflet pane and stops below Leaflet's control
  // container (styles.css, #map3d), so this cluster — and every panel beside
  // it — is still on screen and still working while 3-D is on. That is what
  // lets one set of controls drive both modes.
  MapChrome.button(map, {
    className: 'mn-map-3d', icon: Glyphs.rail('view3d'), name: '3-D view',
    title: '3-D view — tilt the map and see the ground it is drawn on, with its settings beside it. '
         + 'Pressed again it puts the settings away or brings them back; Leave 3-D is in them',
    ariaLabel: '3-D view — tilt the map and see the ground it is drawn on, with its settings beside it',
    group: '3d', order: 10, pair: '3d', pressed: Map3D.active(), corner: true,
    onClick: () => toggleStations3d(),
  });
  MapChrome.panel(map, {
    id: '3d', icon: '▾', title: '3-D view', name: '3-D settings',
    btnLabel: '3-D settings — exaggeration, line-of-sight sheets, rising water, what the relief is',
    caret: true, pair: '3d', strip: false,
    group: '3d', order: 20,
    html: () => Map3D.panelHtml(),
  });
  // ── …and the camera (#192) ─────────────────────────────────────────────────
  // The two gestures a tilted map makes genuinely hard to undo by hand, asked
  // for by name. They are hidden while the map is flat, and that is the honest
  // state rather than a tidier one: in 2-D there is no camera — Leaflet has no
  // pitch and no bearing — so north is always up, the tilt is always nil, and a
  // button that would do nothing is a button that should not be there. Map3D
  // shows them when it opens and hides them when it closes, and keeps the
  // needle and the tilt drawn at whatever the camera is actually doing, so the
  // pair is a readout as well as a control: a rotated needle is how you find
  // out you are not facing north in the first place.
  //
  // MapLibre's own NavigationControl in the bottom-right corner does reset
  // both, and it stays. It is a different claim: that one is the renderer's
  // furniture, in the renderer's corner, in with the zoom — and an operator
  // looking for a map tool on this page looks here, where the other eleven are.
  MapChrome.button(map, {
    className: 'mn-map-north', icon: Map3D.northIcon(0), name: 'Face north',
    title: 'Face north again', hidden: true,
    group: '3d', order: 30, corner: true,
    onClick: () => Map3D.resetNorth(),
  });
  MapChrome.button(map, {
    className: 'mn-map-tilt', icon: Map3D.tiltIcon(0), name: 'Look straight down',
    title: 'Look straight down', hidden: true,
    group: '3d', order: 40, corner: true,
    onClick: () => Map3D.resetTilt(),
  });

  // ── How much screen the map gets ───────────────────────────────────────────
  // Full screen, in a group of its own. It shared the group with ◫ — the cards
  // beside the map or under it — until that became the width's decision alone
  // (stationsSplitActive); the group stays, because what matters is its place
  // in the strip (after the tools, and last — ↺ is on the map), and a second
  // button about the screen would belong here. Rebuilt with the map on every
  // render; renderStationsHtml() emits the is-full class from state, so the
  // button is always built beside a map that already tells the truth — and in
  // full screen the side panel it stands in is still on screen, so ⛶ is where
  // it was when it was pressed.
  //
  // It carries a pressed state and a label that changes with it, so it is
  // built bare and then handed to the function that keeps it in step from
  // everywhere else — the label on the button and the state it reports are
  // written in one place or they drift.
  syncMapFullBtn(MapChrome.button(map, {
    className: 'mn-map-full', icon: Glyphs.rail('full'), name: 'Full screen', toggle: true,
    group: 'screen', order: 10,
    onClick: () => toggleMapFullscreen(),
  }));

  // ── And the one that takes something away ──────────────────────────────────
  // Reset (#191) — the one button that puts the map back the way it was found.
  // A group of its own, for the reason it was last in the column before there
  // were any groups: it is the destructive one, and a button that throws work
  // away should not sit where a hand reaching for full screen can find it
  // first.
  //
  // **And the one control that stays on the map** (`corner`), alone in its
  // top-right corner while everything else is in the side panel's strip, at
  // every width. It is about the map as a whole rather than one of its tools —
  // it is what somebody looking at a map in a state they want out of reaches
  // for, and they are looking at the map when they do — so it is on the map,
  // where the column of controls used to begin. It keeps its distance from
  // full screen there for free: that is a strip away.
  MapChrome.button(map, {
    className: 'mn-map-reset', icon: '↺', group: 'reset', order: 10, corner: true,
    title: 'Reset the map — clears the filters, the selection, every drawing and every card',
    ariaLabel: 'Reset the map',
    onClick: () => resetStationsMap(),
  });
}

// ⛰️ pressed: the 3-D view and its settings in one press. Going in opens the
// side panel on the 3-D pane — the exaggeration, the sheets, the rising water,
// what the relief is — and then tilts the map: the pane first, so that a side
// panel that was shut has taken its width before the 3-D view is built, rather
// than the canvas being resized under a camera that has just been placed.
//
// Pressed while the map is in 3-D, ⛰️ is a pane's button like every other in
// the rail: it puts the 3-D pane away, or brings it back, and the map stays
// tilted. Until November 2026 that second press left 3-D, which nobody
// pressing a rail button to get the map's width back was asking for. Leaving
// is the pane's own Leave 3-D (red-edged while 3-D is on, map-3d.js), which
// keeps the pane, where the operator is, and says Enter 3-D then. While 3-D
// is on and its pane is not the one showing, ⛰️ wears the ring every tool
// with something on wears (syncDockLive). On a phone the pane is a drawer
// over the map, as every pane there is.
//
// Only where the 3-D pane has nowhere to stand — the control back in the
// map's corner, with its ▾ flyout beside it — does a second press still
// leave 3-D, as the corner's split button always has.
let stations3dBefore = null;   // { tab, open } — the side panel as ⛰️ found it

async function toggleStations3d() {
  if (Map3D.active()) {
    if (!dockHas('map-3d')) { await Map3D.toggle(); return; }
    if (dockShowing() === 'map-3d') shutDock();
    else setDockTab('map-3d');
    return;
  }
  const showing = dockShowing();
  if (showing !== 'map-3d') {
    stations3dBefore = { tab: state.dockTab, open: !!showing };
    if (dockHas('map-3d')) setDockTab('map-3d');
  }
  await Map3D.toggle();
}

// ── Reset the map (#191) ─────────────────────────────────────────────────────
// Eleven modules can put something on this map, and every one of them has its
// own way of taking it off again — a Clear button in a flyout, a ✕ on a card,
// a second press of the pill that armed it. That is right for each of them in
// isolation and it adds up to a map nobody can get back to a clean state
// without remembering all eleven. This is the one gesture that does.
//
// What it clears is everything the *operator* put there: the filters and the
// search behind them, the selection and the box-select, the focused repeater
// and its blast ring, every drawing, both link-budget ends, the polar plot,
// the repeater site finder's sites and answer, the spiderfied cluster,
// whatever mode was armed, and all four of the cards
// in the map's corners.
//
// What it deliberately leaves alone is everything in the Map display flyout —
// the base map, the overlay layers, the link colouring, the label mode, the
// opacity sliders. Those are settings rather than clicks: somebody who has
// turned the contours on and the links off has said how they want to read a
// map, not made a selection, and a reset that silently re-argued that would be
// the last time anyone pressed it. The button's own tooltip says which of the
// two it is.
//
// Every call is guarded. This runs on the Stations tab, where all of these
// modules are loaded — but it is one function naming eleven of them, and a
// reset that throws because one module was not on the page would be the worst
// possible failure for a button whose whole job is recovery.
async function resetStationsMap() {
  const drawn = (state.draw && state.draw.shapes.length) || 0;
  // Only the drawings are unrecoverable — a filter takes a moment to retype, a
  // sketch does not — so they are the only thing worth a question, and it is
  // skipped entirely when there is nothing to lose (and with it, the wait: a
  // reset with no drawings is done before this returns).
  if (drawn && !(await confirmDialog({ title: 'Reset the map?',
      message: `This removes ${drawn} drawing${drawn === 1 ? '' : 's'}, the filters and the selection. `
        + 'Layers and the base map are left as they are.',
      confirm: 'Reset the map', danger: true }))) return;

  const try_ = mapTry;

  // 1–4. Everything the operator put on the map but the filters.
  clearStationsMapMarks();
  state.selectedId = null;
  state.stationsShowAll = false;

  // 5. And the filters, which is also the refresh: clearStationFilters ends in
  //    refreshMapLayers and rerenderStations, so everything above is repainted
  //    by it rather than by five separate redraws. `true` re-fits the map to
  //    the whole file — a reset that left the view zoomed into a paddock the
  //    selection used to be in would not be one.
  try_(() => clearStationFilters(true));
  try_(() => rerenderMapLegend());
  try_(() => rerenderStationEditorCard());

  announce('Map reset — filters, selection, drawings and cards cleared. '
         + 'The base map and the overlay layers are unchanged.');
}

// One call to a module that may not be on the page, and nothing if it is not.
function mapTry(fn) {
  try { fn(); } catch (_) { /* a module that is not here has nothing to clear */ }
}

// Steps 1–4 of ↺, which 🧹 Clear the selection shares: the armed modes, the
// cards, everything drawn on top of the stations, and the selection with the
// focus and the blast ring that ride on it. Not the filters, not the view, and
// not the station in the editor — each caller says what it does with those.
// Each module below repaints what it clears; the list under the map is the
// caller's to redraw.
function clearStationsMapMarks() {
  const try_ = mapTry;

  // 1. The modes, first: an armed tool that answers clicks has to stop doing so
  //    before anything below re-renders under it.
  try_(() => { if (state.draw.tool) MapDraw.setTool(''); });
  try_(() => { if (MapMovePin.armed()) MapMovePin.cancel(); });
  try_(() => LinkBudget.setPicking(false));
  try_(() => { if (Places.dropping()) Places.arm(false); });
  //    …and every other mode the map's banner knows (map-mode.js, MODES): Best
  //    repeater's pick, What's here?, the drive's start, site features. Asked
  //    of the banner's own list, so a mode added there is disarmed here.
  try_(() => MapMode.leaveAll());
  //    The magnifier is a mode too, with a switch in the rail instead of a
  //    line in the banner.
  try_(() => { if (MapMagnify.on()) MapMagnify.toggle(false); });

  // 2. The cards on the map, and the radio path on the profile card at the
  //    head of the path tools. `false` on the three that take it: nothing is
  //    being closed on purpose by a keyboard here, so focus stays on the
  //    button that was pressed rather than being thrown at a row underneath,
  //    or at whatever had it when the radio path was clicked.
  try_(() => closeStnCard(false));
  try_(() => { if (state.acma.cardDeviceId) closeAcmaCard(false); });
  try_(() => MapHere.close());
  try_(() => MapBackbone.closeCard(false));
  try_(() => acmaClearHighlight());

  // 3. What is drawn on top of the stations.
  try_(() => {
    if (!state.draw.shapes.length && !state.draw.selectedId) return;
    state.draw.shapes = [];
    state.draw.selectedId = null;
    MapDraw.render();
    MapDraw.rerenderPanel();
  });
  try_(() => LinkBudget.reset());
  try_(() => { if (MapPolar.active()) MapPolar.clear(); });
  try_(() => { if (typeof MapMultipath !== 'undefined' && MapMultipath.active()) MapMultipath.clear(); });
  try_(() => MapSites.clear());
  try_(() => MapRelocate.clear());
  try_(() => MapBestRepeater.clear());
  try_(() => { if (typeof MapSuspect !== 'undefined') MapSuspect.clear(); });
  try_(() => MapHops.clear({ quiet: true }));
  //    A tool that says how to clear itself where it makes its panel
  //    (MapChrome.panel's `clear`, map-controls.js) needs no line above:
  //    Repeater comparison is the first.
  for (const e of dockMapItems.values()) {
    if (typeof e.clear === 'function') try_(() => e.clear());
  }
  try_(() => MapSpider.reset());
  // Find a place's outline and every pin it dropped, as ↺ always took its pin.
  try_(() => Places.resetMap());
  try_(() => MapRiverLines.clearSelection());

  // 4. The selection, the focus and the blast ring that rides on it. The blast
  //    flag goes before the focus it reads, so applyMapFocusStyles' tail has
  //    nothing left to paint.
  state.mapBlast = false;
  try_(() => clearMapFocusRepeater());
  try_(() => clearMapSelection());
}

// ── Clear the selection ──────────────────────────────────────────────────────
// 🧹, under ❔ in the side panel's strip: ↺ less the filters and the view. It
// deselects the station, the stations picked off the map, the radio path
// clicked and the river selected, puts the map's cards away, and takes off
// everything drawn on top of the stations — the drawings (a clicked link is
// one), the link budget's ends, the polar plot, the site finders' answers, the
// found place's outline and its numbered pins. The map stays where it is,
// zoomed where it was, filtered
// as it was.
//
// The station in Station details goes the way a second click on its row puts
// it down — unless the editor is holding something not saved, which is never
// thrown away by a button about the map: it keeps its station and says so.
//
// The drawings are asked about as Draw & measure's own Clear asks: one goes
// without a question, being one click to draw again, and a single line is what
// clicking a link leaves behind.
async function clearStationsMapSelection() {
  const drawn = (state.draw && state.draw.shapes.length) || 0;
  if (drawn > 1 && !(await confirmDialog({ title: `Remove all ${drawn} drawings?`,
      message: 'Clearing the selection takes the drawings off the map too, and they cannot be brought back. '
        + 'The view and the filters are left as they are.',
      confirm: 'Clear the selection', danger: true }))) return;

  clearStationsMapMarks();
  // The three views that are switched on rather than drawn — Latency & signal's
  // colouring, the digital twin and 3-D — go too: 🧹 leaves nothing on, so no
  // ring is left in the strip. (↺ shares clearStationsMapMarks and has its own
  // say on the view, so these are here, not there.)
  mapTry(() => { if (MapLatency.on()) MapLatency.setOn(false); });
  mapTry(() => { if (MapTwin.active()) MapTwin.leave(); });
  mapTry(() => { if (Map3D.active()) Map3D.toggle(); });
  mapTry(() => syncDockLive());
  const held = state.selectedId ? editorHoldReason() : '';
  if (state.selectedId && !held) {
    state.selectedId  = null;
    state.editorId    = null;
    state.editorDraft = {};
    state.editorMsg   = null;
    fetchEditorStamp(null);
  }
  mapTry(() => rerenderStations());
  mapTry(() => rerenderStationEditorCard());
  mapTry(() => rerenderMapLegend());

  announce(held
    ? `Selection cleared — Station details still holds ${held}. The view and the filters are unchanged.`
    : 'Selection cleared. The view and the filters are unchanged.');
}

// ── Map display block ────────────────────────────────────────────────────────

// Past this the slider is measuring nothing real — no pass-range hop on this
// network reaches it. "Limit link length" off is the escape hatch for the
// operator who wants every path drawn however absurd, so the cap can stay this
// tight. (The switch was called "Kill spaghetti" until #186; the state key it
// writes, state.mapKillSpaghetti, still carries that name.)
const MAX_LINK_KM_CAP = 600;

// Three group headings since #175. This flyout holds a dozen controls and the
// whole ACMA block behind one icon, and scrolls: everything past "Show
// signal links" was below the fold, and a column of unlabelled checkboxes
// gives nobody a reason to scroll it. Inert markup — the ids, the checkboxes
// and the panel's pointer contract (test/mapctl.mjs) are untouched.
// Backbone paths on or off, and remembered either way (core.js, CALM_MAP_OFF).
function setMapBackbone(on) {
  state.mapShowBackbone = !!on;
  try { localStorage.setItem('mn-map-backbone', on ? 'on' : 'off'); } catch (_) {}
  rerenderMapLegend();
  refreshMapLayers();
}

// Find a control (#186), at the very top of Layers, over Views as well as the
// switches under it (the owner, 8 Nov 2026: "put the search bar … right up the
// top above the views … it should work over the views thing as well"). The
// panel is a dozen switches, three sliders, four selects, a radio group, the
// whole ACMA block and Views' cards, under several headings and behind one
// icon, and it scrolls — so the honest description of it is that a person who
// knows exactly which switch they want still has to go looking for it. The box
// filters the panel to the rows that match, headings and all, and matches
// against what each row *says* — its label, its note and its tooltip — so
// "wind", "dB", "contour" and "licence" all land somewhere — and against the
// names of the groups it is in, so a word that names a heading or a card brings
// in everything under it ("links": the whole of Stations & links;
// applyMapDisplayFind; Views' own rows, MapViews.find). It filters what is
// drawn and changes nothing about what is on: a hidden switch is still doing
// whatever it was doing, and the "nothing matches" line says so. A type="search"
// field, so the browsers that draw a ✕ in one give the whole panel back in a
// click. Outside both blocks, so redrawing either leaves the box, its caret and
// its focus alone.
function mapDisplayFindHtml() {
  return `
    <div class="mapd-find" id="map-display-find-row">
      <input type="search" id="map-display-find" class="mapd-find-box"
             placeholder="Find a view or a control…" spellcheck="false"
             aria-label="Find a view or a control in Layers"
             aria-controls="map-views-block map-display-block"
             value="${esc(mapDisplayFind)}"
             oninput="setMapDisplayFind(this.value)">
    </div>
    <p class="filter-note" id="map-display-find-none" hidden></p>`;
}

function mapDisplayControlsHtml() {
  const on = state.mapKillSpaghetti;
  const autoOp = MapViews.settings().auto;
  return `
    ${typeof Looks !== 'undefined' ? Looks.layersNoteHtml() : ''}
    ${state.map && state.map.mnBases ? state.map.mnBases.html() : ''}
    <!-- What a pin's shape, fill and outline say (map-symbols.js): a triangle
         for a river height gauge, grey for one read by hand, black for a TM
         station, a solid pink outline for the Bureau's forecast locations and
         a dashed one for its information locations. -->
    ${MapSymbols.sectionHtml()}
    ${MapCluster.sectionHtml()}
    <!-- Signal bars beside the pins is ⏱️ Latency & signal's switch, not one of
         these — it needs the readings that pane fetches — but it is a thing
         drawn beside a pin, and this panel is where people look for one. So a
         pointer rather than a second switch: it takes them to the one there
         and puts focus on it (MapLatency.showBars). -->
    <div class="mapd-goto"
         title="Signal bars beside the pins: each station's SNR — how strongly the base stations hear it, its signal over the receiver's noise — as a small phone-style signal strength icon at the right of its pin, four bars strong down to one marginal. The switch is in ⏱️ Latency &amp; signal, in the side panel.">
      <button type="button" class="link-btn" onclick="MapLatency.showBars()">Signal bars beside the pins →</button>
      <p class="filter-note">Each station's signal strength (SNR) beside its pin. The switch is in ⏱️ Latency &amp; signal: this takes you to it.</p>
    </div>
    <div class="map-display-h">Stations &amp; links</div>
    <!-- Field stations, repeaters, base stations: which kinds of pin the map
         draws, all ticked to begin with (map-symbols.js). First under this
         heading because it is the broadest of the choices about which pins are
         drawn; the owner, the same question asked another way, is below. -->
    ${MapSymbols.rolesHtml()}
    <label class="filter-check"
           title="Takes the non-matching pins off the map, and the link lines that run to them with them. Tick &quot;Include related repeaters&quot; to keep the carriers and their lines.">
      <input type="checkbox" ${state.mapHideOthers ? 'checked' : ''}
             onchange="state.mapHideOthers=this.checked;refreshMapLayers()">
      Hide stations that don't match
    </label>
    <label class="filter-check mapd-join">
      <input type="checkbox" ${state.mapRelated ? 'checked' : ''}
             onchange="state.mapRelated=this.checked;stationsFilterChanged()">
      Include related repeaters
    </label>
    <!-- One owner's stations, or everyone's but theirs (map-symbols.js). Beside
         Hide stations that don't match, because both decide which pins are
         drawn; unlike it, it answers to no filter. -->
    ${MapSymbols.ownerHtml()}
    <!-- Colour pins by health (#218): every pin OK, watch, fault or no data,
         by when the station was last heard and — for one whose card has been
         opened — by what its readings say. Off by default and remembered: it
         costs one request a load, and an operator who turns it on wants the
         map that way. The note under it says how many of each, and when. -->
    <label class="filter-check"
           title="Colour every station pin by its health instead of its role: OK, watch, fault or no data — by when Flood-Net last heard it, and by what its readings say once its card has been opened. Bigger is worse, and the ring says it again. One request for the whole network.">
      <input type="checkbox" ${state.mapHealth ? 'checked' : ''}
             onchange="HealthGlance.setPins(this.checked)">
      Colour pins by health
    </label>
    <p class="filter-note" id="map-health-note">${HealthGlance.noteHtml()}</p>
    <label class="filter-check">
      <input type="checkbox" ${state.mapShowLinks ? 'checked' : ''}
             onchange="state.mapShowLinks=this.checked;rerenderMapDisplayControls();refreshMapLayers()">
      Show radio paths / signal links
    </label>
    <!-- Off while Views' auto-contrast is setting the lines' strength itself
         (map-views.js): the note under it says so, and what it has them at.
         The person's own figure is kept for when it is turned off. -->
    <label class="filter-range${state.mapShowLinks && !autoOp ? '' : ' is-off'}">
      <span>Link opacity <strong id="link-opacity-val" aria-hidden="true">${Math.round(state.mapLinkOpacity * 100)}%</strong></span>
      <input type="range" min="0.1" max="1" step="0.05" value="${state.mapLinkOpacity}"
             aria-label="Link opacity" aria-valuetext="${Math.round(state.mapLinkOpacity * 100)} per cent"
             ${state.mapShowLinks && !autoOp ? '' : 'disabled'}
             oninput="document.getElementById('link-opacity-val').textContent=Math.round(this.value*100)+'%';this.setAttribute('aria-valuetext',Math.round(this.value*100)+' per cent')"
             onchange="setMapLinkOpacity(+this.value)">
    </label>
    ${MapViews.opacityNoteHtml()}
    <label class="filter-check mapd-join">
      <input type="checkbox" ${on ? 'checked' : ''}
             onchange="state.mapKillSpaghetti=this.checked;rerenderMapDisplayControls();refreshMapLayers()">
      Limit link/path length
    </label>
    <label class="filter-range${on ? '' : ' is-off'}">
      <span>Max TX distance <strong id="max-tx-val" aria-hidden="true">${state.mapMaxLinkKm} km</strong></span>
      <input type="range" min="0" max="${MAX_LINK_KM_CAP}" step="10" value="${state.mapMaxLinkKm}"
             aria-label="Maximum transmission distance" aria-valuetext="${state.mapMaxLinkKm} kilometres"
             ${on ? '' : 'disabled'}
             oninput="document.getElementById('max-tx-val').textContent=this.value+' km';this.setAttribute('aria-valuetext',this.value+' kilometres')"
             onchange="state.mapMaxLinkKm=+this.value;refreshMapLayers()">
    </label>
    <label class="filter-check mapd-join">
      <input type="checkbox" ${state.mapShowBackbone ? 'checked' : ''}
             onchange="setMapBackbone(this.checked)">
      Backbone links/paths (repeater &amp; base)
    </label>
    <!-- Arrows joins the links' card: it is one more thing about the lines the
         switches above it draw. -->
    <label class="filter-check mapd-join"
           title="Arrowheads along every drawn link, showing which way the traffic runs — a field station reports in to its repeater, a repeater hands off to a base. Between two repeaters each way needs both: the pass ranges (they share an address, or the sender's own addresses are in the receiver's) and the channel (the receiver listens on what the sender transmits on). Both ways gets a head at each end; one way gets arrows pointing up to the receiver.">
      <input type="checkbox" ${state.mapArrows ? 'checked' : ''}
             onchange="MapArrows.setEnabled(this.checked)">
      Arrows along the links
    </label>
    <!-- What the link colours mean (#186). A radio group, not two switches:
         the frequency colouring and the fade-margin colouring both want the
         colour of the core line, and a green line that might be 15 dB of
         headroom or might be 151.95 MHz is worse than either on its own.
         Line of sight is not in the group and does not need to be — it paints
         crimson over whichever colouring is running, and says one thing.
         A card under Stations & links rather than a heading of its own: it is
         about the same lines the switches above it draw. The card has no
         switch to name it, so it carries its own title. -->
    <div role="radiogroup" aria-label="What the link colours mean">
      <div class="mapd-card-title">Link colour</div>
      ${[['freq',  'By frequency',   'The channel the hop runs on, off the repeater at its end — recorded, so every link has one the moment the file loads'],
         ['fade',  'By fade margin', 'Green, yellow or red by how many decibels of headroom the path has. Computed per link by the link budget card\'s model, and saved to the datastore'],
         ['plain', 'Plain',          'One colour for every link, as the map drew them before either colouring existed']].map(([v, label, hint]) => `
        <label class="filter-check" title="${escAttr(hint)}">
          <input type="radio" name="map-link-colour" value="${v}"
                 ${state.mapLinkColour === v ? 'checked' : ''}
                 onchange="setMapLinkColour('${v}')">
          ${label}
        </label>`).join('')}
    </div>
    ${state.mapLinkColour === 'freq' ? `
    <p class="filter-note" id="map-freq-note">${MapFreq.noteHtml()}</p>` : ''}
    ${state.mapFade ? `
    <!-- The two figures the sweep bands against. The thresholds are boxes
         rather than a menu because they are a judgement an operator makes about
         their own network, and the Save button is beside them because the pair
         of them are one gesture: agree the rule, compute the network, put both
         in the datastore so the next page load — and the next person's — paints
         from it instead of re-fetching the terrain. -->
    <div class="map-fade-bands">
      <label class="draw-field">
        <span>Green at or above</span>
        <input type="number" step="0.5" id="map-fade-good" value="${state.mapFadeGoodDb}"
               onchange="MapFade.setBand('good', this.value)">
        <b class="lb-flag">dB</b>
      </label>
      <label class="draw-field">
        <span>Yellow at or above</span>
        <input type="number" step="0.5" id="map-fade-ok" value="${state.mapFadeOkDb}"
               onchange="MapFade.setBand('ok', this.value)">
        <b class="lb-flag">dB</b>
      </label>
      <button id="map-fade-save" onclick="MapFade.save()" disabled>Save to the datastore</button>
    </div>
    <p class="filter-note" id="map-fade-note">${MapFade.noteHtml()}</p>` : ''}
    <div class="map-display-h">Overlay layers</div>
    <!-- The rivers themselves (map-river-lines.js), first of the overlays and
         on by default: they are what this network is about. -->
    <label class="filter-check"
           title="Every principal named river and creek in Australia, from the Bureau of Meteorology's Geofabric — the big rivers from the national view, their tributaries as you zoom in, the minor named creeks from zoom 12. Hover a river for its name; click it to select it and see which stations are on it.">
      <input type="checkbox" ${state.mapRiverLines ? 'checked' : ''}
             onchange="MapRiverLines.setEnabled(this.checked)">
      Rivers and creeks (Geofabric, BoM)
    </label>
    <label class="filter-check filter-sub"
           title="Selecting a river also outlines the land that drains into it — the Bureau's Geofabric catchments, cut from a ~30 m elevation model — and shades that land by its own height, low green to pale tops. A station's card can show the catchment above its gauge whether or not this is ticked.">
      <input type="checkbox" ${state.mapRiverCatchment ? 'checked' : ''}
             onchange="MapRiverLines.setCatchment(this.checked);rerenderMapLegend()">
      …with its catchment, shaded by height
    </label>
    <p class="filter-note" id="map-river-lines-note">${MapRiverLines.noteHtml()}</p>
    <!-- The rain the network's own gauges measured (map-rain.js), painted
         between them as a heat map, with its window, measure, opacity, spread,
         each gauge's figure and the last 24 hours played back. Under the
         rivers because it is the other half of the same question: what fell,
         and where it is going. -->
    ${MapRain.controlsHtml()}
    <!-- FloodOps (map-floodops.js): the rising rivers, flood levels, rain on
         the basins and the stations that dropped out, all modelled from recent
         readings, with a time slider that moves the rain's time-lapse too. -->
    ${MapFloodOps.controlsHtml()}
    <!-- Lightning strikes, live (map-lightning.js): beside the rain, because a
         storm is the same question asked an hour earlier. -->
    ${MapLightning.controlsHtml()}
    <!-- Ground height as colour (#186). It was a base map until then, one radio
         beside OSM-Topo — and picked as a base it took the localities, the
         roads and the watercourses with it. It is over the base now, with the
         slider that decides which of the two you are mostly looking at. -->
    <label class="filter-check"
           title="The ground itself, banded into colours from the Radio Mobile colour file, drawn over whichever base map is picked. Heights are above the EGM96 geoid at ~30 m sampling.">
      <input type="checkbox" ${state.mapElev ? 'checked' : ''}
             onchange="MapElevation.setEnabled(this.checked)">
      Elevation shading (ground height as colour)
    </label>
    ${state.mapElev ? `
    <label class="filter-range">
      <span>Elevation opacity <strong id="elev-opacity-val" aria-hidden="true">${
        Math.round(state.mapElevOpacity * 100)}%</strong></span>
      <input type="range" min="0.1" max="1" step="0.05" value="${state.mapElevOpacity}"
             aria-label="Elevation shading opacity"
             aria-valuetext="${Math.round(state.mapElevOpacity * 100)} per cent"
             oninput="document.getElementById('elev-opacity-val').textContent=Math.round(this.value*100)+'%';this.setAttribute('aria-valuetext',Math.round(this.value*100)+' per cent');MapElevation.setOpacity(+this.value)">
    </label>
    <label class="filter-check filter-sub"
           title="Hillshade over the band colour — the hue is still the height and nothing else. Off gives the flat banding Radio Mobile draws the same colour file as.">
      <input type="checkbox" ${MapElevation.relief() ? 'checked' : ''}
             onchange="MapElevation.setRelief(this.checked)">
      Shade the slopes
    </label>
    <!-- Which heights are painted. Same ramp either way, so the key below
         stays true; the note says what each tile in view actually came from. -->
    <label class="filter-field"
           title="Elvis: Geoscience Australia's national 5 m LiDAR DEM, in AHD, from zoom 13 in, where a survey exists — the ~30 m tiles fill everywhere it does not. A picture only: profiles and coverage still read the ~30 m terrain.">
      <span>Height source</span>
      <select aria-label="Elevation shading source" onchange="MapElevation.setSource(this.value)">
        ${[['srtm', '~30 m tiles (SRTM), everywhere'],
           ['elvis', 'Elvis 5 m LiDAR where held, 30 m elsewhere']].map(([v, l]) =>
          `<option value="${v}" ${MapElevation.source() === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
    </label>
    ${MapElevation.rampHtml()}` : ''}
    <p class="filter-note" id="map-elev-note">${MapElevation.noteHtml()}</p>
    <label class="filter-check">
      <input type="checkbox" ${state.mapRivers ? 'checked' : ''}
             onchange="MapRivers.setEnabled(this.checked)">
      Highlight matching rivers
    </label>
    <p class="filter-note" id="map-river-note">${MapRivers.noteHtml()}</p>
    <label class="filter-check">
      <input type="checkbox" ${state.mapSurvey ? 'checked' : ''}
             onchange="MapSurvey.setEnabled(this.checked)">
      Survey marks &amp; CORS sites (Qld)
    </label>
    <p class="filter-note" id="map-survey-note">${MapSurvey.noteHtml()}</p>
    <label class="filter-check">
      <input type="checkbox" ${state.mapContours ? 'checked' : ''}
             onchange="MapContours.setEnabled(this.checked)">
      LiDAR contours (Qld)
    </label>
    <label class="filter-field">
      <span>Contour interval</span>
      <select onchange="MapContours.setInterval(this.value)">
        ${[['1', '1 m — heaviest, closest look'],
           ['5', '5 m'],
           ['10', '10 m — lightest']].map(([v, l]) =>
          `<option value="${v}" ${state.mapContourInterval === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
    </label>
    <p class="filter-note" id="map-contour-note">${MapContours.noteHtml()}</p>
    <!-- Which DEM the nation holds here (#197). It sits under the contours
         because it answers the question they raise: those are surveyed LiDAR
         lines, and this says where LiDAR exists at all. -->
    <label class="filter-check">
      <input type="checkbox" ${state.mapElvisCov ? 'checked' : ''}
             onchange="ElvisCoverage.setEnabled(this.checked)">
      Elevation data coverage (Elvis)
    </label>
    ${state.mapElvisCov ? `
    <label class="filter-range">
      <span>Coverage opacity <strong id="elvis-cov-opacity-val" aria-hidden="true">${
        Math.round(ElvisCoverage.opacity() * 100)}%</strong></span>
      <input type="range" min="0.1" max="1" step="0.05" value="${ElvisCoverage.opacity()}"
             aria-label="Elevation data coverage opacity"
             aria-valuetext="${Math.round(ElvisCoverage.opacity() * 100)} per cent"
             oninput="document.getElementById('elvis-cov-opacity-val').textContent=Math.round(this.value*100)+'%';this.setAttribute('aria-valuetext',Math.round(this.value*100)+' per cent');ElvisCoverage.setOpacity(+this.value)">
    </label>
    ${ElvisCoverage.rampHtml()}` : ''}
    <p class="filter-note" id="map-elvis-cov-note">${ElvisCoverage.noteHtml()}</p>
    <!-- The carriers' own 4G coverage maps (map-mobile-coverage.js): where a
         phone works outdoors, and where only with an external antenna, as
         Telstra, Optus and TPG gave them to the ACCC. Beside the elevation
         coverage because it is the same kind of thing — a map of what exists
         where, drawn under the pins; the cards price the signal itself. -->
    ${MapMobileCoverage.controlsHtml()}
    <!-- The Digital Twin at close zoom (map-twin.js): from zoom 17 with a
         station under the view the map offers the site twin — a card saying
         what imagery covers the station, and a button — and hands its
         rectangle over only when the button is pressed. Beside the elevation
         layers because it is the same ground, at the scale where 1 m LiDAR is
         the difference between a bank and a gauge in a channel. -->
    <label class="filter-check"
           title="Off until you tick it. From zoom 17 in, with a station under the view, a card on the map offers that station's digital twin and says what aerial imagery covers it. Press Open the digital twin for the site's ground in 3-D, the imagery, the station as built and the radio paths; ← Map or Escape to come back. Off, 🧊 Digital twin on a station's card still opens it.">
      <input type="checkbox" ${state.mapTwinAuto ? 'checked' : ''}
             onchange="MapTwin.setEnabled(this.checked)">
      Offer the digital twin at close zoom (${MapTwin.zoom}+)
    </label>
    <p class="filter-note" id="map-twin-note">${MapTwin.noteHtml()}</p>
    <!-- The field photos (map-photos.js, 0035): a 📷 where each was taken,
         a cone the way the camera faced. Beside the twin because they are the
         same ground at the same scale — from zoom 17 they are markers in the
         twin, and short of that they are pins here. -->
    <label class="filter-check"
           title="A 📷 pin where each field photo was taken, with a cone the way the camera faced. Click one for the photos taken there. Approved accounts only, from zoom 12 in.">
      <input type="checkbox" ${state.mapPhotos ? 'checked' : ''}
             onchange="MapPhotos.setEnabled(this.checked)">
      Field photos (📷)
    </label>
    <p class="filter-note" id="map-photos-note">${MapPhotos.noteHtml()}</p>
    <!-- The flood and road cameras (map-cameras.js): a pin where each camera
         a council shows on its disaster dashboard stands, and each of TMR's
         QLDTraffic flood cameras, and its latest picture on a click. Beside the field photos because it is the
         same question — what does the site look like — answered by somebody
         else's camera, for everybody, signed in or not. -->
    ${MapCameras.controlsHtml()}
    <!-- A station's site features (site-features.js, 0061): its orifice
         outlet, pits, benchmarks, gauge boards and orifice run. Beside the
         photos because they are the same ground at the same scale, and
         editors-only for the same reason. -->
    <label class="filter-check"
           title="Each station's orifice outlet, inspection pits, benchmarks, gauge boards, orifice run and access tracks, where they have been mapped. Signed-in editors only, from zoom 16 in — and in ⛰️ 3-D, where the tracks and runs show from further out. 📌 Site features on a station's card maps them.">
      <input type="checkbox" ${state.mapSiteFeatures ? 'checked' : ''}
             onchange="SiteFeatures.setEnabled(this.checked)">
      Site features (📌)
    </label>
    <p class="filter-note" id="map-sitefeat-note">${SiteFeatures.noteHtml()}</p>
    <!-- The highest ground in view (#184). It sits with the contours because
         it is the same question asked the other way round — those draw the
         shape of the ground, this names the top of it — and because both are
         read off terrain rather than off the station list. -->
    <label class="filter-check"
           title="Pin the three to five highest points in the current map view. Hilltops, not stations — whatever ground is highest, whether anything is on it or not.">
      <input type="checkbox" ${state.mapPeaks ? 'checked' : ''}
             onchange="MapPeaks.setEnabled(this.checked)">
      Highest ground in view
    </label>
    <label class="filter-field">
      <span>How many peaks</span>
      <select onchange="MapPeaks.setCount(this.value)">
        ${[3, 4, 5].map(n =>
          `<option value="${n}" ${state.mapPeakCount === n ? 'selected' : ''}>${n}</option>`).join('')}
      </select>
    </label>
    <p class="filter-note" id="map-peaks-note">${MapPeaks.noteHtml()}</p>
    <label class="filter-check"
           title="The surveyed road reserve itself — the parcel the road is dedicated over, with its name, locality and local authority. Queensland cadastre; zoom in past about 1:40,000 to draw it.">
      <input type="checkbox" ${state.mapRoads ? 'checked' : ''}
             onchange="MapRoads.setEnabled(this.checked);rerenderMapLegend()">
      Road parcels (Qld cadastre)
    </label>
    <p class="filter-note" id="map-roads-note">${MapRoads.noteHtml()}</p>
    <!-- Who manages each road and bridge (map-road-owners.js). Beside the road
         parcels because it answers the question they leave open: the parcel
         says where the road reserve is and whose council area it is in, this
         says whether the road in it is the council's or the State's. -->
    <label class="filter-check"
           title="Every Queensland road coloured by who manages it — Transport and Main Roads for a State-controlled road, the council, the Parks and Wildlife Service, a private owner — and every bridge a pin that says whose it is. Click a bridge for who to call. State-controlled roads from about 1:3,000,000, every road from about 1:150,000.">
      <input type="checkbox" ${state.mapRoadOwners ? 'checked' : ''}
             onchange="MapRoadOwners.setEnabled(this.checked);rerenderMapLegend()">
      Road &amp; bridge owners (Qld)
    </label>
    <p class="filter-note" id="map-road-owners-note">${MapRoadOwners.noteHtml()}</p>
    <label class="filter-check"
           title="Every lot in the Queensland cadastre (DCDB) — the land parcels Queensland Globe draws — with its lot/plan written in once you are close enough to read it.">
      <input type="checkbox" ${state.mapLots ? 'checked' : ''}
             onchange="MapLots.setEnabled(this.checked);rerenderMapLegend()">
      Property boundaries (Qld)
    </label>
    <p class="filter-note" id="map-lots-note">${MapLots.noteHtml()}</p>
    ${MapLots.subRowsHtml()}
    <!-- More map layers (map-feeds.js, EPIC #291): power, pipes, past floods,
         satellite water, land and biosecurity, from government map services,
         one list, its own fold and its own words. -->
    ${MapFeeds.controlsHtml()}
    <!-- Wind and LOS repaint the legend from here (#175): rivers, survey
         marks and contours each repaint it from inside their own module, and
         these two never did, so the legend's entry for either — and its line
         naming the layers that are off — could go stale. -->
    <label class="filter-check">
      <input type="checkbox" ${state.mapWind ? 'checked' : ''}
             onchange="MapWind.setEnabled(this.checked);rerenderMapLegend()">
      Wind regions (AS/NZS 1170.2)
    </label>
    <p class="filter-note" id="map-wind-note">${MapWind.noteHtml()}</p>
    <!-- The two boundary layers (#179). Both draw under everything else and
         neither takes a pointer, so they are context in the literal sense: the
         catchments answer "which basin is this?" and light up from the filter
         box the way the rivers do, the hubs answer "whose is it to maintain?".
         Both repaint the legend from here, like wind and LOS. -->
    <label class="filter-check"
           title="The 77 Queensland drainage basins. Type a basin name or number in the filter box and the matching ones light up.">
      <input type="checkbox" ${state.mapCatchments ? 'checked' : ''}
             onchange="MapCatchments.setEnabled(this.checked);rerenderMapLegend()">
      River catchments (drainage basins)
    </label>
    <p class="filter-note" id="map-catchment-note">${MapCatchments.noteHtml()}</p>
    <label class="filter-check"
           title="The Bureau's eight field maintenance hubs, as at May 2018. Which hub a station falls in is on its callout.">
      <input type="checkbox" ${state.mapHubs ? 'checked' : ''}
             onchange="MapHubs.setEnabled(this.checked);rerenderMapLegend()">
      Maintenance hubs (BoM)
    </label>
    <p class="filter-note" id="map-hub-note">${MapHubs.noteHtml()}</p>
    <!-- Tasks (map-tasks.js): where the unfinished tasks this person may see
         are, ringed in the colour of the most pressing one at each station.
         The Tasks view in Views turns it on. -->
    <label class="filter-check"
           title="Every station with an unfinished task you may see: a ring in the colour of its most pressing task (red overdue, amber waiting, blue in progress or open) and a badge with how many. Press a badge for the station's card.">
      <input type="checkbox" ${state.mapTasks ? 'checked' : ''}
             onchange="MapTasks.setEnabled(this.checked)">
      Tasks (the ones you may see)
    </label>
    <p class="filter-note" id="map-tasks-note">${MapTasks.noteHtml()}</p>
    <!-- Council areas (map-councils.js): the third boundary layer, and the
         finest — whose local government area a site is in. Lines by default,
         each council named once it fits; shaded on request, every council its
         own soft tint (no two neighbours alike) at the strength the slider
         sets. The same layer is on the 🔁 Repeaters map. -->
    <label class="filter-check"
           title="Council areas: each local government area (LGA) — the area one council governs — outlined, and named once you are close enough for the name to fit. Every state and territory, from the Australian Bureau of Statistics (ASGS Edition 4, 2026), whose boundaries are an approximation of the legal ones.">
      <input type="checkbox" ${state.mapCouncils ? 'checked' : ''}
             onchange="MapCouncils.setEnabled(this.checked)">
      Council areas (LGA boundaries)
    </label>
    ${state.mapCouncils ? `
    <label class="filter-check filter-sub"
           title="Fill each council area with a soft tint of its own, so the areas read at a glance. The tints only tell neighbours apart — no two councils that share a border have the same one — and mean nothing else.">
      <input type="checkbox" ${state.mapCouncilShade ? 'checked' : ''}
             onchange="MapCouncils.setShade(this.checked)">
      Shade each council area
    </label>
    ${state.mapCouncilShade ? `
    <label class="filter-range">
      <span>Shading opacity <strong id="council-opacity-val" aria-hidden="true">${
        Math.round(state.mapCouncilOpacity * 100)}%</strong></span>
      <input type="range" min="0.05" max="0.8" step="0.05" value="${state.mapCouncilOpacity}"
             aria-label="Council area shading opacity"
             aria-valuetext="${Math.round(state.mapCouncilOpacity * 100)} per cent"
             oninput="document.getElementById('council-opacity-val').textContent=Math.round(this.value*100)+'%';this.setAttribute('aria-valuetext',Math.round(this.value*100)+' per cent');MapCouncils.setOpacity(+this.value)">
    </label>` : ''}` : ''}
    <p class="filter-note" id="map-council-note">${MapCouncils.noteHtml()}</p>
    <label class="filter-check">
      <input type="checkbox" ${state.mapLos ? 'checked' : ''}
             onchange="MapLos.setEnabled(this.checked);rerenderMapLegend()">
      Check line of sight on links
    </label>
    <p class="filter-note" id="map-los-note">${MapLos.noteHtml()}</p>
    <div class="map-display-h">Labels &amp; export</div>
    <label class="filter-field filter-field--spaced">
      <span>Station names</span>
      <select onchange="setMapLabelMode(this.value)">
        ${[['auto', 'Auto — when few enough are in view'],
           ['on',   'On'],
           ['off',  'Off']].map(([v, l]) =>
          `<option value="${v}" ${state.mapLabelMode === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
    </label>
    <p class="filter-note" id="map-link-note">${mapLinkNoteHtml()}</p>
    <div class="mg-send-row">
      <button onclick="MapGen.adoptStationsView()"
              title="Open the Map Generator centred on this view, at this scale">
        🖨️ Send view to Map Generator
      </button>
    </div>`;
}

function rerenderMapDisplayControls() {
  // A view being applied (map-views.js) redraws the panel once, at the end.
  if (state.mapRefreshHold) return;
  // Views sits above this block and reads the same switches: which chip is
  // pressed, and whether the radio paths are on to be drawn.
  MapViews.rerender();
  const el = document.getElementById('map-display-block');
  if (!el) return;
  el.innerHTML = mapDisplayControlsHtml();
  // The find box is re-emitted with its term in it, so the filtering has to be
  // re-applied to the rows that were just rebuilt — a panel that came back
  // showing everything while its box still read "wind" would be lying about
  // what it is showing.
  applyMapDisplayFind();
}

// ── Find a control in the Map display panel (#186) ───────────────────────────
// Session-only and deliberately not in `state`: a search term is something
// somebody is doing right now, like the full-screen flag and unlike every switch
// this panel holds. It survives rerenderMapDisplayControls (the panel redraws
// itself whenever one of its own switches moves) and nothing else.
let mapDisplayFind = '';

function setMapDisplayFind(v) {
  mapDisplayFind = String(v || '');
  applyMapDisplayFind();
}

// What one row is matched against: everything it says out loud. The visible
// text, plus every tooltip inside it — the tooltips are where several of these
// controls explain what they actually do ("Takes the non-matching pins off the
// map…"), and a panel search that could not find a control by its own
// explanation would send people back to reading the whole list.
function mapDisplayRowText(els) {
  let out = '';
  for (const el of els) {
    out += ' ' + (el.textContent || '');
    if (el.title) out += ' ' + el.title;
    for (const n of el.querySelectorAll('[title]')) out += ' ' + n.title;
    // A slider's own name is on its aria-label rather than in any text node —
    // "Elevation shading opacity" is the whole of what that row says out loud.
    for (const n of el.querySelectorAll('[aria-label]')) out += ' ' + n.getAttribute('aria-label');
  }
  return out.toLowerCase();
}

// The panel's rows, grouped under their headings. The markup is a flat list on
// purpose — the ids, the checkboxes and the pointer contract test/mapctl.mjs
// reads are all on the controls themselves — so the grouping is worked out here
// rather than wrapped in the HTML: a heading starts a group, and a note or a
// threshold box attaches to the control above it, because that is what it is
// about.
function mapDisplayRows(root) {
  const groups = [];
  let cur = { head: null, rows: [] };
  groups.push(cur);
  for (const el of root.children) {
    if (el.id === 'map-display-find-row' || el.id === 'map-display-find-none') continue;
    if (el.classList.contains('map-display-h')) {
      cur = { head: el, rows: [] };
      groups.push(cur);
      continue;
    }
    // What belongs to the control above it rather than being a control of its
    // own: a note, the fade thresholds, the elevation key.
    const trailing = el.classList.contains('filter-note')
                  || el.classList.contains('map-fade-bands')
                  || el.classList.contains('elev-ramp');
    if (trailing && cur.rows.length) cur.rows[cur.rows.length - 1].push(el);
    else cur.rows.push([el]);
  }
  return groups;
}

// One card per control: a switch and everything that hangs off it — its
// sliders, its selects, its sub-switch, its key, its note — drawn as one boxed
// group (styles.css, .mapd-card), so the eye can tell where one control ends
// and the next begins. Under one heading the panel was a single column of
// thirty-odd rows at one indent, and a slider read as belonging to whichever
// switch happened to be nearest.
//
// The markup stays the flat list mapDisplayRows reads, so the cards are worked
// out here rather than wrapped in the HTML. A top-level switch, the link colour
// radio group, the owner block and the look's note each start a card; a
// heading ends one; anything else joins the card above it. Two exceptions say
// so on the row itself — .mapd-join is a switch that belongs with the one above
// (the four pin styles, Include related repeaters, and Limit link/path length
// and Backbone links/paths under Show radio paths, since all three decide
// which link lines are drawn) — or by what they are: the
// base maps are one stack, so consecutive base rows are one card.
//
// The cards are worked out over the whole list and then drawn over the rows the
// find box left showing, so a hidden row drops out of its card rather than
// handing its siblings to the card above. Re-run after every rebuild and every
// find (applyMapDisplayFind), and after a base map is dragged (map-controls.js),
// which moves rows without rebuilding.
const MAPD_CARD_CLASSES = ['mapd-card', 'mapd-card-top', 'mapd-card-end'];

// Which card each element of the panel is in: element → card number, over the
// whole list whatever the find box has hidden. Headings, the find box and Send
// view to Map Generator are in none.
function mapDisplayCardOf(root) {
  const card = new Map();
  let n = 0, prev = null;
  for (const el of root.children) {
    if (el.id === 'map-display-find-row' || el.id === 'map-display-find-none') continue;
    // A heading closes the card; Send view to Map Generator is an action under
    // the last card, not a setting, and stands bare.
    if (el.classList.contains('map-display-h') || el.classList.contains('mg-send-row')) {
      prev = null;
      continue;
    }
    const base = el.classList.contains('mn-base-row');
    const starts = !prev
      || (base ? !prev.classList.contains('mn-base-row')
               : !el.classList.contains('mapd-join')
                 && el.matches('.filter-check:not(.filter-sub), [role="radiogroup"], .mapd-owner, .mapd-roles, .mapd-goto, .mapd-calm'));
    if (starts) n++;
    card.set(el, n);
    prev = el;
  }
  return card;
}

function markMapDisplayCards(root = document.getElementById('map-display-block')) {
  if (!root) return;
  for (const el of root.children) el.classList.remove(...MAPD_CARD_CLASSES);
  const card = mapDisplayCardOf(root);
  const shown = [...card.keys()].filter(el => !el.hidden);
  shown.forEach((el, i) => {
    el.classList.add('mapd-card');
    if (card.get(shown[i - 1]) !== card.get(el)) el.classList.add('mapd-card-top');
    if (card.get(shown[i + 1]) !== card.get(el)) el.classList.add('mapd-card-end');
  });
}

// What a heading or a card's first control is called: the words on it, and
// not its tooltip, its note or the choices in its menu — "Auto — when few
// enough are in view" is not what anybody calls the Station names menu. A card
// with a title of its own (Link colour, Show these stations) is called that.
function mapDisplayName(el) {
  const title = el.querySelector('.mapd-card-title');
  if (title) return title.textContent || '';
  let out = '';
  (function walk(n) {
    for (const c of n.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) out += c.nodeValue;
      else if (c.nodeType === Node.ELEMENT_NODE && !c.matches('select, .filter-note, details')) walk(c);
    }
  })(el);
  return out;
}

function applyMapDisplayFind() {
  const root = document.getElementById('map-display-block');
  if (!root) return;
  // Every word has to appear somewhere in the row, in any order: "link colour"
  // finds the radio group whether the row reads "Link colour" or "colour the
  // links", and "wind region" finds the switch and its note between them.
  //
  // A row also answers to the names of the groups it is in — its section's
  // heading, and the first control of its card — so a word that names a group
  // brings in the whole group, the rows that never say the word included
  //: "links" is the whole of Stations & links, Max TX
  // distance among it, and "radio paths" is that switch's whole card, its
  // sliders and its sub-switches. The words can come from any of the three,
  // so "overlay wind" is the one switch in Overlay layers. Two cards are rows
  // side by side rather than a control and what hangs off it, and lend no
  // name: the base maps (one row per base; the Base maps heading is their
  // name) and a card whose first control says so (data-find-peers — the four
  // pin styles, four answers to one question).
  const terms = mapDisplayFind.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const card = mapDisplayCardOf(root);
  const cardName = new Map();
  for (const [el, n] of card) {
    if (cardName.has(n)) continue;
    const peers = el.classList.contains('mn-base-row') || el.hasAttribute('data-find-peers');
    cardName.set(n, peers ? '' : mapDisplayName(el).toLowerCase());
  }
  let shown = 0;
  for (const g of mapDisplayRows(root)) {
    const head = g.head ? mapDisplayName(g.head).toLowerCase() : '';
    let any = false;
    for (const row of g.rows) {
      const hit = !terms.length || (() => {
        const text = head + ' \n ' + (cardName.get(card.get(row[0])) || '') + ' \n ' + mapDisplayRowText(row);
        return terms.every(t => text.includes(t));
      })();
      for (const el of row) el.hidden = !hit;
      if (hit) { any = true; shown++; }
    }
    // A heading with nothing under it is a heading about nothing.
    if (g.head) g.head.hidden = !any;
  }
  // Each heading draws the rule that separates it from the section above
  // (#191), and the topmost one has nothing above it to separate from. Which
  // heading that is depends on what has been typed — filtering can hide the
  // first two — so it is marked here rather than guessed at by :first-child in
  // the stylesheet, which only ever sees the unfiltered panel.
  let first = true;
  for (const h of root.querySelectorAll('.map-display-h')) {
    h.classList.toggle('mapd-h--first', first && !h.hidden);
    if (!h.hidden) first = false;
  }
  markMapDisplayCards(root);
  // The ACMA block is the panel's other half and lives outside #map-display-block
  // (it is rendered by acmaFilterBlockHtml and re-rendered by its own code), so
  // it is filtered whole rather than row by row — it is one subject, and a
  // half-filtered licence panel would be harder to read than none of it.
  const acma = root.parentNode && root.parentNode.querySelector('.filter-block');
  if (acma) {
    const hit = !terms.length
      || terms.every(t => (acma.textContent || '').toLowerCase().includes(t));
    acma.hidden = !hit;
    if (hit) shown++;
    // Its heading is the topmost one drawn when the find box has hidden
    // every section above it.
    const head = acma.querySelector('.map-display-h');
    if (head) head.classList.toggle('mapd-h--first', first && hit);
  }
  // The controls card goes whole when nothing in it matches, its name with it.
  const group = document.getElementById('map-controls-group');
  if (group) group.hidden = terms.length > 0 && shown === 0;
  // Views, at the top, filters its own rows the same way (map-views.js,
  // find): a view by its name and what it does, a setting by its words.
  if (typeof MapViews !== 'undefined' && typeof MapViews.find === 'function') shown += MapViews.find(terms);
  const none = document.getElementById('map-display-find-none');
  if (none) {
    none.hidden = !terms.length || shown > 0;
    if (!none.hidden) {
      none.textContent = `Nothing in this panel matches “${mapDisplayFind.trim()}”. `
        + 'Clear the box to see all of it — nothing has been switched off.';
    }
  }
}

// What the link controls are actually doing. Counted on the last refresh so the
// note survives a re-render of the pane.
function mapLinkNoteHtml() {
  const { drawn, culled, hidden, backbone, backboneHidden } = state.mapLinkCount;
  // Backbone pairs are *matched* by the slider, not culled by it — the note
  // says so in its own clause however the field links are being treated.
  const bb = state.mapShowBackbone
    ? ` · ${backbone || 0} backbone path${backbone === 1 ? '' : 's'} within ${state.mapMaxLinkKm} km`
      + (backboneHidden ? ` (${backboneHidden} more end on a hidden station)` : '')
    : '';
  // What "hide stations that don't match" took with it (#176). Said plainly,
  // because a link count that drops when a filter is narrowed is otherwise the
  // kind of change an operator notices without being able to explain.
  const off = hidden
    ? ` · <strong>${hidden}</strong> hidden with the stations they run to`
    : '';
  if (!state.mapShowLinks) return `Signal links are hidden${bb}.`;
  // Views' Which paths (map-paths.js): how many it is leaving out, and how to
  // see them, said before the rest — the count below is of the paths drawn.
  const thin = state.mapLinkCount.thinned ? MapPaths.noteText().replace(/\.$/, '') : '';
  if (thin) {
    const over = state.mapKillSpaghetti && culled ? ` · <strong>${culled}</strong> over ${state.mapMaxLinkKm} km hidden` : '';
    return `${esc(thin)}${over}${off}${bb}.`;
  }
  const links = n => `${n} link${n === 1 ? '' : 's'}`;
  if (!state.mapKillSpaghetti) {
    return `${links(drawn)} drawn — every pass-range path, however long${off}${bb}.`;
  }
  return culled
    ? `${links(drawn)} drawn · <strong>${culled}</strong> over ${state.mapMaxLinkKm} km hidden${off}${bb}.`
    : `${links(drawn)} drawn · none over ${state.mapMaxLinkKm} km${off}${bb}.`;
}

// The legend has always listed only what is ON — which made the layers most
// worth discovering (the default-off, request-costing ones) invisible to
// exactly the people who don't know to look (#175). So its last line names
// whichever optional layers are off and where to turn them on. Text, not
// controls: the legend stays a key, and the 🗺️ icon stays the one place a
// layer is switched.
function mapLegendOffLayersHtml() {
  const off = [
    ...MapSymbols.legendOff(),
    !state.mapHealth          && 'Pins coloured by health',
    !state.mapElev            && 'Elevation shading',
    !state.mapSurvey          && 'Survey marks',
    !state.mapRiverLines      && 'Rivers and creeks',
    !state.mapRain            && 'Rainfall heat map',
    !state.mapLightning       && 'Lightning',
    !state.mapRivers          && 'River highlighting',
    !state.mapContours        && 'LiDAR contours',
    !state.mapPeaks           && 'Highest ground in view',
    !state.mapRoads           && 'Road parcels',
    !state.mapRoadOwners      && 'Road & bridge owners',
    !state.mapLots            && 'Property boundaries',
    !state.mapPhotos          && 'Field photos',
    !state.mapCameras         && 'Flood & road cameras',
    !state.mapSiteFeatures    && 'Site features',
    !state.mapWind            && 'Wind regions',
    !state.mapCatchments      && 'River catchments',
    !state.mapHubs            && 'Maintenance hubs',
    !state.mapTasks && typeof Tasks !== 'undefined' && Tasks.forMe() && 'Tasks',
    !state.mapCouncils        && 'Council areas',
    !state.mapLos             && 'Line-of-sight checks',
    !state.filters.acma.show  && 'ACMA licences',
  ].filter(Boolean);
  if (!off.length) return '';
  return `
    <span class="legend-item legend-off">
      <span class="small txt-muted">Also available — turn on in Layers: ${off.join(' · ')}</span>
    </span>`;
}

// The wind-region key (#176). It used to be one line — "Wind regions A–D" and
// a single green swatch — which is a key that names its own colours and then
// declines to say what any of them mean. Ten regions are drawn on the map, and
// the reason anybody turns the layer on is to find out what the site under a
// mast has to be built for, so each one gets its own row: the colour, the
// region, where it is, the ultimate regional wind speed, and what that costs.
//
// The speed is the number people quote; the ×-figure beside it is the one that
// actually explains the difference, because design pressure goes with V². A
// Region D site is not "a bit worse" than a Region A one, it is about three
// times the load on the same mast — which is the sentence the old legend line
// had no room for.
//
// The rows are built from MapWind.regions(), so the colour in the key is the
// colour on the map by construction and the wording lives beside the data it
// describes rather than here.

// The polar coverage key (#184). The ramp the plot was painted with, the two
// figures it runs between, and — the part a colour strip cannot carry — which
// direction of which link between which two radios it is describing. A wash of
// colour over a map with no sentence naming the radio it belongs to is the one
// way this feature can mislead somebody, so the sentence is not optional.
function mapPolarLegendHtml() {
  const k = MapPolar.legend();
  if (!k) return '';
  return `
    <div class="legend-polar">
      <span class="small legend-polar-h"><strong>Polar radio coverage</strong> —
        ${esc(k.centre)} ↔ ${esc(k.mobile)}, ${esc(k.dir)}</span>
      <span class="legend-polar-ramp" aria-hidden="true">${
        k.colours.map(c => `<i style="--dot:${c}"></i>`).join('')}</span>
      <span class="small txt-muted">${k.from} ${esc(k.unit)} at the outside
        to ${k.to} and better at the middle. Ground under the lower figure is left unpainted.
        Bare terrain, no antenna patterns — the best case.</span>
    </div>`;
}

// The catchment key. One row per drainage division rather than per basin,
// because 77 rows is not a key and the division is the fact the colours carry:
// which way the water goes. Built from MapCatchments.divisions(), so the colour
// in the key is the colour on the map by construction.
function mapCatchmentLegendHtml() {
  const rows = MapCatchments.divisions().map(d => `
      <span class="legend-item">
        <span class="legend-sq" style="--dot:${d.color}"></span>
        <span class="small">${esc(d.division)} <span class="txt-muted">${d.basins}</span></span>
      </span>`).join('');
  return rows + `
      <span class="legend-item legend-off">
        <span class="small txt-muted">Drainage divisions — a basin fills when it matches the filter</span>
      </span>`;
}

// The hub key. Eight rows, and unlike the catchments every one of them is drawn
// on the map at all times the layer is on, so there is nothing to say about
// matching.
function mapHubLegendHtml() {
  return MapHubs.hubs().map(h => `
      <span class="legend-item">
        <span class="legend-sq" style="--dot:${h.color}"></span>
        <span class="small">${esc(h.name)}</span>
      </span>`).join('');
}

// The council key: the one boundary line, and — when the areas are shaded —
// what the tints are for, which is nothing but telling neighbours apart. The
// line's colour is MapCouncils.LINE, so the key is the map by construction.
function mapCouncilLegendHtml() {
  const tints = state.mapCouncilShade ? `
      <span class="legend-item">
        <span class="legend-tints" aria-hidden="true">${MapCouncils.tints().map(c => `<i style="--dot:${c}"></i>`).join('')}</span>
        <span class="small">Shaded: each council its own tint, never a neighbour's — the tint means nothing else</span>
      </span>` : '';
  return `
      <span class="legend-item">
        <span class="legend-line legend-line-council" style="--line:${MapCouncils.LINE}"></span>
        <span class="small">Council area (LGA) boundary — named as you zoom in</span>
      </span>${tints}
      <span class="legend-item legend-off">
        <span class="small txt-muted">${esc(MapCouncils.PROVENANCE)}</span>
      </span>`;
}

function mapWindLegendHtml() {
  const rows = MapWind.regions().map(r => `
      <span class="legend-item legend-wind-row">
        <span class="legend-sq" style="--dot:${r.color}"></span>
        <span class="small">
          <strong>${esc(r.id)}</strong>${r.cyclonic ? ' <span class="legend-wind-cyc">cyclonic</span>' : ''}
          — ${esc(r.where)}.
          <span class="txt-muted">${r.v500} m/s (${r.kmh} km/h) ultimate regional wind speed
          · ${esc(r.ratioText)}.</span>
          ${esc(r.note)}
        </span>
      </span>`).join('');
  return `
    <div class="legend-wind">
      <span class="small legend-wind-h"><strong>Wind regions A–D (AS/NZS 1170.2:2021)</strong> — indicative</span>
      ${rows}
      <span class="small txt-muted legend-wind-foot">${esc(MapWind.provenance())}</span>
    </div>`;
}

// The legend in the same dress as Layers: a band per section — the pins, the
// links, the overlays, the ACMA licences — and a card per key under it, so a
// swatch can only be read against the rows in its own box. Under one flat
// column the rain's twelve steps ran straight on into the camera pins and the
// wind regions, and nothing said where one key stopped. A section with nothing
// on is left out, heading and all: the legend lists what is ON.
function mapLegendCard(html) {
  return String(html || '').trim() ? `<div class="legend-card">${html}</div>` : '';
}

function mapLegendSection(title, cards) {
  const body = cards.join('');
  return body ? `<div class="map-display-h">${title}</div>${body}` : '';
}

// `view`, when given, is MapKey's count of the station pins in view
// (map-key.js): the role rows and the filter's rows then name only what is on
// screen, each with its number, and the "also available" list is left to the
// full legend. Without it this is the side panel's whole legend, as ever.
function mapLegendHtml(view) {
  const n = k => view ? ` <span class="txt-muted">· ${view.roles[k] || 0}</span>` : '';
  // With Colour pins by health on (#218) the fills are health, not role, so
  // the role rows give way to its key — and a proposed station, hollow in a
  // dashed ring of its role's colour, is a no-data pin like any other unheard
  // one, so its row goes too.
  const health = state.mapHealth;
  // ⏱️ Latency's key the same way, while it colours the pins (map-latency.js):
  // its bands in place of the roles. A gauge read by hand or a TM station keeps
  // its grey or black under it, so those rows stay.
  const latency = MapLatency.on();
  const pins = [
    // What a pin's fill says, and its shape, its grey and its outline
    // (map-symbols.js), each while its switch is on. Under health the fill is
    // health's, so the grey row gives way as the role rows do. ⏱️ Latency's
    // green flash as a message lands, while it is animated — under any
    // colouring of the pins (map-latency.js).
    mapLegendCard(`
    ${latency ? MapLatency.legendHtml() : health ? HealthGlance.legendHtml() : Object.entries(ROLE_LABEL).filter(([k]) => !view || view.roles[k]).map(([k, v]) => `
      <span class="legend-item">
        <span class="legend-dot" style="--dot:${roleVar(k)}"></span>
        <span class="small">${v}${n(k)}${state.mapRolesOff.has(k) ? ' — not drawn (Layers › Show these stations)' : ''}</span>
      </span>`).join('')}
    ${MapSymbols.legendHtml({ health, view })}
    ${MapLatency.barsLegendHtml()}
    ${MapLatency.liveLegendHtml()}
    ${MapCluster.legendHtml()}`),
    // What the filter did to a pin, and a proposed station (0039): hollow, in
    // a dashed ring of its role's colour — planned, not built.
    mapLegendCard(`
    ${!view || view.hit ? `<span class="legend-item">
      <span class="legend-dot legend-dot-hit" style="--dot:${roleVar('field')}"></span>
      <span class="small">Matches filter</span>
    </span>
    <span class="legend-item">
      <span class="legend-dot legend-dot-rel" style="--dot:${roleVar('repeater')}"></span>
      <span class="small">Related by pass range</span>
    </span>` : ''}
    ${health || (view && !view.proposed) ? '' : `<span class="legend-item">
      <span class="legend-dot legend-dot-proposed" style="--dot:${roleVar('field')}"></span>
      <span class="small">Proposed — not yet established${view ? ` <span class="txt-muted">· ${view.proposed}</span>` : ''}</span>
    </span>`}
    ${view && !view.decom ? '' : `<span class="legend-item" title="${escAttr(DECOMMISSIONED_MEANS)}">
      <span class="legend-dot legend-dot-decom"></span>
      <span class="small">Decommissioned — kept, greyed${view ? ` <span class="txt-muted">· ${view.decom}</span>` : ''}</span>
    </span>`}`),
  ];
  const links = [
    // The plain link colour. With a colouring running it is not what a link
    // normally looks like any more — it is what is left for the ones the
    // colouring has no answer for — so the entry says which of the two it is
    // describing rather than letting an orange swatch imply the first. The
    // colouring's own key shares its card: they are one answer between them.
    mapLegendCard(`
    <span class="legend-item">
      <span class="legend-line"></span>
      <span class="small">Pass-range link${state.mapLinkColour === 'plain' ? ''
        : ' — the plain colour, kept by a link the colouring has no figure for'}</span>
    </span>
    ${MapFreq.active() ? MapFreq.rows().map(r => `
    <span class="legend-item">
      <span class="legend-line" style="border-top-color:${r.colour}"></span>
      <span class="small">${esc(r.label)} — ${r.count} repeater${r.count === 1 ? '' : 's'}</span>
    </span>`).join('') + (MapFreq.rows().length ? `
    <span class="legend-item">
      <span class="small txt-muted">A link takes the channel of the repeater on its end. One with
        no recorded frequency keeps the plain link colour.</span>
    </span>` : '') : ''}
    ${state.mapFade ? `
    <span class="legend-item">
      <span class="legend-line legend-line-fade-good"></span>
      <span class="small">Fade margin ${state.mapFadeGoodDb} dB or better</span>
    </span>
    <span class="legend-item">
      <span class="legend-line legend-line-fade-ok"></span>
      <span class="small">${state.mapFadeOkDb}–${state.mapFadeGoodDb} dB</span>
    </span>
    <span class="legend-item">
      <span class="legend-line legend-line-fade-bad"></span>
      <span class="small">Under ${state.mapFadeOkDb} dB. A link with no figure yet keeps the plain link colour.</span>
    </span>` : ''}`),
    state.mapShowBackbone ? mapLegendCard(`
    <span class="legend-item">
      <span class="legend-line legend-line-backbone"></span>
      <span class="small">Backbone path — black dashes over whatever the link colour is saying</span>
    </span>`) : '',
    MapArrows.active() ? mapLegendCard(`
    <span class="legend-item">
      <span class="legend-arrow" aria-hidden="true">➤</span>
      <span class="small">${MapArrows.drawing()
        ? `Arrows run the way the traffic does — into the repeater, and on to the base. A
           repeater-to-repeater path runs each way the pass ranges allow and the receiver listens on
           the sender's channel: a head at each end when both ways do, one way when only one does. A
           backbone path's arrows are black, like its dashes`
        : `Arrows along the links are on, and draw from zoom ${MapArrows.minZoom} in — they grow
           as you zoom, and are off out here where direction is not the question being asked`}</span>
    </span>`) : '',
    state.mapLos ? mapLegendCard(`
    <span class="legend-item">
      <span class="legend-line legend-line-los"></span>
      <span class="small">Line of sight: an obstructed link draws red</span>
    </span>`) : '',
    // How Views is drawing them (map-views.js): best path, trunks or areas,
    // flowing dashes or tails, auto-contrast and Balance — each while on.
    mapLegendCard(MapViews.legendHtml()),
  ];
  const overlays = [
    MapRiverLines.active() ? MapRiverLines.legendHtml() : '',
    RiverCatchments.active() ? RiverCatchments.legendHtml() : '',
    MapRain.active() ? MapRain.legendHtml() : '',
    MapFloodOps.active() ? MapFloodOps.legendHtml() : '',
    MapLightning.active() ? MapLightning.legendHtml() : '',
    MapRivers.active() ? `
    <span class="legend-item">
      <span class="legend-line legend-line-river"></span>
      <span class="small">Matching watercourse (OpenStreetMap)</span>
    </span>` : '',
    MapSurvey.active() ? [
      // The survey layer's own pins as their keys, only for the kinds drawn.
      ['bm',   'Qld benchmark — a survey mark with an AHD height'],
      ['psm',  'Qld permanent survey mark, no AHD height'],
      ['cors', 'Qld CORS site'],
    ].filter(([k]) => MapSurvey.drawnKinds().has(k)).map(([k, label]) => `
    <span class="legend-item">
      <span class="mn-survey-pin mn-survey-${k} legend-survey" aria-hidden="true"></span>
      <span class="small">${label}</span>
    </span>`).join('') : '',
    MapElevation.active() ? `
    <span class="legend-item">
      <span class="legend-sq" style="--dot:${MapElevation.colourAt(600)}"></span>
      <span class="small">Elevation shading — ground height in the Radio Mobile colour file's
        twelve bands, keyed in full in Layers</span>
    </span>` : '',
    MapContours.active() ? `
    <span class="legend-item">
      <span class="legend-line legend-line-contour"></span>
      <span class="small">LiDAR contours (Qld Dept of Resources)</span>
    </span>` : '',
    ElvisCoverage.active() ? `
    <span class="legend-item">
      <span class="legend-sq" style="--dot:#004385"></span>
      <span class="small">Elevation data coverage — the best DEM resolution Australia holds
        under each place, keyed in full in Layers. Profiles still read ~30 m terrain
        everywhere (Elvis — Geoscience Australia / ICSM)</span>
    </span>` : '',
    MapMobileCoverage.active() ? MapMobileCoverage.legendHtml() : '',
    MapPolar.active() ? mapPolarLegendHtml() : '',
    MapSites.active() ? MapSites.legendHtml() : '',
    MapRelocate.active() ? MapRelocate.legendHtml() : '',
    MapBestRepeater.active() ? MapBestRepeater.legendHtml() : '',
    typeof MapSuspect !== 'undefined' && MapSuspect.live() ? MapSuspect.legendHtml() : '',
    MapRepCompare.active() ? MapRepCompare.legendHtml() : '',
    typeof MapRiverScout !== 'undefined' && MapRiverScout.active() ? MapRiverScout.legendHtml() : '',
    typeof MapAcma !== 'undefined' && MapAcma.active() ? MapAcma.legendHtml() : '',
    MapHops.active() ? MapHops.legendHtml() : '',
    MapDirect.active() ? MapDirect.legendHtml() : '',
    MapPeaks.active() ? `
    <span class="legend-item">
      <span class="legend-peak" aria-hidden="true">▲</span>
      <span class="small">Highest ground in view — ${MapPeaks.peaks().length} summit${
        MapPeaks.peaks().length === 1 ? '' : 's'}, ranked. Ground height off ~30 m terrain,
        nothing standing on it</span>
    </span>` : '',
    (MapLots.active() ? `
    <span class="legend-item">
      <span class="legend-line legend-line-lot"></span>
      <span class="small">Property boundary — lot/plan when zoomed in (Qld cadastre)</span>
    </span>` : '') + MapLots.legendHtml(),
    MapPhotos.active() ? `
    <span class="legend-item">
      <span class="legend-photo" aria-hidden="true">📷</span>
      <span class="small">Field photos — where each was taken, a cone the way the camera faced.
        Click one for the photos taken there</span>
    </span>` : '',
    MapCameras.active() ? MapCameras.legendHtml() : '',
    SiteFeatures.active() ? SiteFeatures.legendHtml() : '',
    MapRoads.active() ? `
    <span class="legend-item">
      <span class="legend-sq" style="--dot:${MapRoads.legendColour()}"></span>
      <span class="small">Road parcel — the road reserve, not the road (Qld cadastre). Hover for its name</span>
    </span>` : '',
    MapRoadOwners.active() ? MapRoadOwners.legendHtml() : '',
    MapFeeds.active() ? MapFeeds.legendHtml() : '',
    MapCatchments.active() ? mapCatchmentLegendHtml() : '',
    MapHubs.active() ? mapHubLegendHtml() : '',
    MapTasks.active() ? MapTasks.legendHtml() : '',
    MapCouncils.active() ? mapCouncilLegendHtml() : '',
    state.mapWind ? mapWindLegendHtml() : '',
  ].map(mapLegendCard);
  const acma = state.filters.acma.show ? [mapLegendCard(Object.entries(ACMA_MECH).map(([k, m]) => `
      <span class="legend-item">
        <span class="legend-sq" style="--dot:${acmaMechVar(k)}"></span>
        <span class="small">${m.label}</span>
      </span>`).join('') + `
    <span class="legend-item"><span class="small">ACMA RRL data (CC BY 4.0)${state.acma.threats ? ' · ' + esc(state.acma.threats.meta.source_date) : ''}</span></span>`)] : [];
  if (view) return `
    ${view.total ? mapLegendSection('Station pins in view', pins) : ''}
    ${mapLegendSection('Links', links)}
    ${mapLegendSection(termHtml('Layers on', MapKey.WORDS.layersOn), overlays)}
    ${mapLegendSection('ACMA licences', acma)}`;
  return `
    <span class="legend-item legend-off">
      <span class="small txt-muted">Tip: the 🔑 button on the map, under AHD, opens a small key over the map
        showing just what is in view.</span>
    </span>
    ${mapLegendSection('Station pins', pins)}
    ${mapLegendSection('Links', links)}
    ${mapLegendSection('Overlay layers', overlays)}
    ${mapLegendSection('ACMA licences', acma)}
    ${mapLegendOffLayersHtml()}`;
}

function rerenderMapLegend() {
  if (state.mapRefreshHold) return;       // a view being applied repaints it once, at the end
  const el = document.getElementById('map-legend');
  if (el) el.innerHTML = mapLegendHtml();
  // …and the 🔑 key on the map, which is the same legend asked about the view.
  if (typeof MapKey !== 'undefined' && MapKey.isOpen()) MapKey.refresh();
}

// A short-lived note over the map (location errors, label caps). Empty clears it.
function mapNote(msg, ms) {
  const el = document.getElementById('map-note');
  if (!el) return;
  clearTimeout(mapNote._t);
  if (!msg) { el.hidden = true; el.textContent = ''; return; }
  el.textContent = msg;
  el.hidden = false;
  if (ms) mapNote._t = setTimeout(() => { el.hidden = true; el.textContent = ''; }, ms);
}

// Once, ever (#175): the eye button hides half its layers below the flyout's
// fold, and nobody using this is trained. mapNote is the existing transient
// primitive — self-clearing, pointer-events:none — so the MapChrome pointer
// contract is untouched, and the app gains no toast system for one sentence.
// The seen-flag persists under 'mn-hint-display': "this operator has been
// told" is a standing fact, not something they are doing right now (the
// state comment in core.js). A storage that refuses the write shows the tip
// again next load, which is the harmless direction to fail in.
//
// "Told" has to mean *shown for long enough to read*. The tab re-renders
// itself whole for several reasons — a filter that had to move, a file
// loading, the first visit landing on it twice — and each of those re-emits
// #map-note empty. With the flag set on the first showing, a re-render a
// second later would have taken the tip away for good; so the deadline is
// kept here, in memory, and a render inside it shows the tip again for what
// is left. A reload starts from the flag alone, and the flag says told.
const MAP_LAYERS_HINT_MS = 12000;
let mapLayersHintUntil = 0;

function maybeShowMapLayersHint() {
  const now = Date.now();
  if (mapLayersHintUntil <= now) {
    let seen = 'y';
    try { seen = localStorage.getItem('mn-hint-display'); } catch (_) { return; }
    if (seen) return;
    try { localStorage.setItem('mn-hint-display', '1'); } catch (_) { /* see above */ }
    mapLayersHintUntil = now + MAP_LAYERS_HINT_MS;
  }
  // The 🗺️ is in the side panel's strip at every width — the strip on the
  // window's edge, and on a phone the rail that ⋮ at the top right brings out,
  // where a sentence over the map costs more of it than a laptop's.
  // Under Calm the map has started without most of its layers, so the tip
  // says that, and where they are.
  mapNote(isPhoneNav()
    ? 'Tip: ⋮ at the top right opens the station list, the filters and the map’s tools.'
    : lookUsesCalmShell()
      ? 'Tip: the map starts quiet. Map look, the top button on the right of the map, turns on waterways, survey marks, '
        + 'wind regions, property boundaries, contours and ACMA licences, and mixes the base maps.'
      : 'Tip: Map look, the top button on the right of the map, mixes the base maps and has more '
        + 'layers — survey marks, LiDAR contours, wind regions, ACMA licences, line of sight.', mapLayersHintUntil - now);
}

// A filter change on the Stations tab drives both halves of the page: the map
// re-highlights (or re-hides) its pins and the table below it re-lists. The
// filter panel's own summaries follow, so it always says what it is doing.
function stationsFilterChanged() {
  state.stationsShowAll = false;   // a changed filter earns a fresh row cap
  refreshMapLayers();
  MapRivers.sync();                // additive: rivers never touch what matched
  MapCatchments.sync();            // same contract: basins are context, never a match
  rerenderStations();
  updateFilterChrome();
}

// Typing in the search box rebuilds every marker and every table row, so hold
// off until the user pauses. The sidebar is never re-rendered from here — the
// input keeps focus.
function mapSearchInput(i, value) {
  const row = searchRows()[i];
  if (!row) return;
  row.text = value;
  // A new search is a question the list answers, so a list shut by a pick
  // (pickStationFromList) opens again to show what the new text kept.
  if (!state.stationsListOpen) setStationsListOpen(true);
  clearTimeout(state.mapSearchTimer);
  state.mapSearchTimer = setTimeout(stationsFilterChanged, 160);
}

// Is there anything typed at all? Answers the clear button, which is about the
// text rather than about whether the text is doing anything — an entry pointed
// at no field still has something in it to clear.
function anySearchText() {
  return searchRows().some(r => String(r.text || '').trim());
}

// ── Base map layers ─────────────────────────────────────────────────────────
// makeBaseLayers() and addBaseLayers() moved to map-controls.js at #164, with
// the rest of the furniture the seven Leaflet maps share, and nothing about
// them changed here at the time. Since the base maps became a blend, initMap()
// calls it with { panel: false } and Map display carries the section instead.

// Where the map was looking, noted as the tab is left and before the map goes:
// 🔭 Look Around's "From the map's centre" stands there from its own tab
// (station-ar.js), and it outlives a reload under 'mn-map-view'.
function noteStationsView() {
  const m = state.map;
  if (!m) return;
  try {
    const c = m.getCenter();
    state.mapLastView = { lat: c.lat, lng: c.lng, zoom: m.getZoom() };
    localStorage.setItem('mn-map-view', JSON.stringify(state.mapLastView));
  } catch (_) { /* a map half built, or private mode — the GPS still works */ }
}

// Take the Stations map down: on the way out of the tab, and again at the top
// of every render of it.
//
// renderMain() replaces #main-content wholesale, so the div this map was built
// on is discarded on a tab switch — but the Leaflet map object was not, until
// #143. It kept its window listeners, its tile requests, its layer groups and
// its reference to the now-detached container for as long as the app was open.
// That is the reasoning alert2.js has always given for its own stop(); it
// applies here identically, and the difference was never a decision anyone made.
//
// It costs nothing on re-entry. initMap() removed and rebuilt this map on every
// render of the tab already — this relocates that rebuild to leave-time rather
// than adding one.
//
// The modules go first, while the map they were attached to is still alive:
// each detach() is written against a live map (MapRivers and LinkBudget call
// map.off(), MapDraw clears a ghost layer, MapMovePin removes its own control),
// and each is self-contained, so they may run in any order and twice over.
function stopStationsMap() {
  // First, and before the container it drew into goes: a twin up in the map
  // is a WebGL context that must not outlive the map (map-twin.js).
  MapTwin.detach();
  MapMode.detach();
  MapPills.detach();
  // The pill over the map's stage goes with the stage; the trail is kept.
  StationTrail.detach();
  MapSpider.detach();
  MapStack.detach();
  MapCluster.detach();
  MapLeader.detach();
  MapLocate.detach();
  MapMovePin.detach();
  SiteFeatures.detach();
  MapDrive.detach();
  DriveMode.detach();
  MapArrows.detach();
  MapViews.detach();
  MapTails.detach();
  MapFlow.detach();
  MapPaths.detach();
  MapElevation.detach();
  MapHere.detach();
  MapStreetView.detach();
  MapMagnify.detach();
  MapDraw.detach();
  LinkBudget.detach();
  MapRiverLines.detach();
  RiverCatchments.detach();
  MapRivers.detach();
  MapCatchments.detach();
  MapHubs.detach();
  MapTasks.detach();
  MapCouncils.detach();
  MapSurvey.detach();
  MapContours.detach();
  ElvisCoverage.detach();
  MapMobileCoverage.detach();
  MapPeaks.detach();
  MapPolar.detach();
  if (typeof MapMultipath !== 'undefined') MapMultipath.detach();
  MapSites.detach();
  MapRelocate.detach();
  MapBestRepeater.detach();
  if (typeof MapSuspect !== 'undefined') MapSuspect.detach();
  MapRepCompare.detach();
  if (typeof MapRiverScout !== 'undefined') MapRiverScout.detach();
  if (typeof MapAcma !== 'undefined') MapAcma.detach();
  if (typeof MapDig !== 'undefined') MapDig.detach();
  if (typeof MapHistory !== 'undefined') MapHistory.detach();
  MapHops.detach();
  MapDirect.detach();
  MapLatency.detach();
  Places.detach();
  MapRoads.detach();
  MapRoadOwners.detach();
  MapLots.detach();
  MapFeeds.detach();
  MapPhotos.detach();
  MapCameras.detach();
  MapRain.detach();
  MapFloodOps.detach();
  MapLightning.detach();
  MapWind.detach();
  MapMini.detach();
  // Not a detach — MapLos holds no layer — but the same duty: the queue is
  // for lines on the map this function is destroying, so clear it and bump
  // the generation, or four-at-a-time terrain fetches carry on for minutes
  // behind whatever tab replaced this one.
  MapLos.newGeneration();
  // The map's controls in the side panel are this map's, and Leaflet's own
  // teardown only reaches the controls still inside its container — which
  // these are not. Out before the map goes, and whether or not remove() below
  // manages to (removeMap swallows the throw a reused container makes).
  dockDropMapItems();
  state.map = removeMap(state.map);
  state.mapMarkers = [];
  state.mapLines   = [];
  // The old map (if any) owned these layer groups — they die with it.
  state.acma.layer = state.acma.beamLayer = state.acma.linkLayer = state.acma.hiLayer = null;
  // The full-screen Escape listener dies with the map; the *flag* does not —
  // initMap()'s syncMapFullEsc() re-arms it, and renderStationsHtml() has
  // already re-emitted the is-full class, so full screen survives the in-tab
  // re-renders that rebuild this map.
  if (mapFullEscListener) {
    document.removeEventListener('keydown', mapFullEscListener);
    mapFullEscListener = null;
  }
}

// The shared canvas, with the station pins first for the pointer. Leaflet's
// canvas gives a click or a hover to the last-drawn layer under it, and the
// pins are drawn after the links — so they won over the links, but lost to
// whatever went on the map after them: a drawn line or circle (MapDraw), the
// elevation profile's line along a link someone pressed, which ends dead on
// both its pins. Those pins could not be clicked until the line went. Now a
// pin under the pointer is what the click and the hover go to, whatever else
// is drawn over it, and everything that is not a pin keeps Leaflet's own
// order. Built on the first map, not at load (`npm run toplevel`). Leaflet is
// pinned to 1.9.4 in index.html: these are its own `_onClick` and
// `_handleMouseHover`, with the one choice changed.
let PinFirstCanvas = null;
function pinFirstCanvas(options) {
  if (!PinFirstCanvas) {
    PinFirstCanvas = L.Canvas.extend({
      _pinFirstAt(point, e) {
        const clicking = !!e && (e.type === 'click' || e.type === 'preclick');
        let top = null, pin = null;
        for (let o = this._drawFirst; o; o = o.next) {
          const l = o.layer;
          if (!l.options.interactive || !l._containsPoint(point)) continue;
          if (clicking && this._map._draggableMoved(l)) continue;
          top = l;
          if (l.mnStationId != null) pin = l;
        }
        return pin || top;
      },
      _onClick(e) {
        const hit = this._pinFirstAt(this._map.mouseEventToLayerPoint(e), e);
        this._fireEvent(hit ? [hit] : false, e);
      },
      _handleMouseHover(e, point) {
        if (this._mouseHoverThrottled) return;
        const hit = this._pinFirstAt(point, null);
        if (hit !== this._hoveredLayer) {
          this._handleMouseOut(e);
          if (hit) {
            L.DomUtil.addClass(this._container, 'leaflet-interactive');
            this._fireEvent([hit], e, 'mouseover');
            this._hoveredLayer = hit;
          }
        }
        this._fireEvent(this._hoveredLayer ? [this._hoveredLayer] : false, e);
        this._mouseHoverThrottled = true;
        setTimeout(() => { this._mouseHoverThrottled = false; }, 32);
      },
    });
  }
  return new PinFirstCanvas(options);
}

function initMap() {
  // Before the early return below, so a render that finds no container still
  // leaves a teardown registered for the render that built one. Keyed by name
  // and safe to repeat — this runs on every render of the tab (#142).
  // A teardown for leaving the tab is not a rebuild: whatever
  // dockDropMapItems wrote down to give back to the next map (the focus that
  // was inside a pane, the strip's scroll) belongs to a map that is not
  // coming back until somebody returns — and then focus would be thrown onto a
  // strip button nobody pressed. So leaving forgets it.
  registerTabTeardown('Stations', () => { noteStationsView(); stopStationsMap(); dockForgetRebuild(); });
  // The cards, when they are in the side panel: leaving the tab has to take
  // them out of it, for the reasons at dropStationsCards(). The pane's button
  // goes with them in the repaint switchTab() makes straight after, which is
  // the first moment the side panel can know which tab it is on.
  registerTabTeardown('Stations cards', dropStationsCards);
  // Full screen ends with the tab. It could not be left from inside before —
  // the nav is under the map — but the side panel is beside a full-screen map
  // now, and its help's "See also" buttons switch tabs. A flag left on would
  // bring the next visit to the tab back up full screen, which nobody asked
  // for; the class goes with the markup on its own.
  registerTabTeardown('Stations full screen', () => { state.mapFullscreen = false; });
  // Belt and braces: a re-render *inside* the tab never goes through
  // switchTab(), so it never sees the teardown, and this map is rebuilt on
  // every one of them.
  stopStationsMap();
  // The remembered figure is about the container that has just been thrown
  // away, so the next measurement must not be able to match it and skip the
  // re-measure the new map needs.
  lastSplitHeight = null;
  const el = document.getElementById('leaflet-map');
  // No map to build: the side panel lets go of the panes the last one had.
  if (!el) { dockSettle(false); return; }
  dockBuildStart();
  // preferCanvas: with ~3,174 station pins and ~3,141 pass-range link lines,
  // the default SVG renderer means ~6,300 SVG nodes rebuilt on every refresh.
  // A single canvas element instead. The renderer is created explicitly for
  // its tolerance: radio paths are clickable now, and a canvas hit-test
  // confined to a 1.5 px core is a target nobody lands on. The pins come first
  // for the pointer, over anything drawn after them (pinFirstCanvas, above).
  state.map = L.map('leaflet-map', { preferCanvas: true, renderer: pinFirstCanvas({ tolerance: 5 }) });
  // The one map still declared in the file that re-measures them all. It says
  // so the same way the other four do, so that stays true if it ever moves.
  registerLiveMap('Stations', () => state.map);
  // The one map whose corner goes into the side panel — every panel and every
  // button in it — because it is the one map the side panel sits beside. Before
  // any control is built, so each one goes there as it is made, without ever
  // standing in the corner (MapChrome.dockInto).
  MapChrome.dockInto(state.map, stationsDockHost());
  // A view before anything is added to the map. Leaflet defers every layer add
  // until the map has one, and the deferred adds then run in an order nothing
  // controls: a path registers the shared SVG renderer as it is queued, so a
  // layer group queued earlier can be drawn against a renderer that has not
  // been set up yet. It is replaced by the fit below on the same tick.
  state.map.setView(MAP_HOME, 4);
  state.mapFitKey = null;              // a fresh map always fits its contents once
  // No panel of its own here: the base maps are the top section of this map's
  // 🗺️ Map display flyout (stationsMapPanels, mapDisplayControlsHtml).
  addBaseLayers(state.map, { panel: false });
  // The three panels that used to sit in the sidebar. Built before the modules
  // attach, because MapDraw.attach() can rerender its own panel and it has to
  // have somewhere to render it to.
  stationsMapPanels(state.map);
  // Re-arm the full-screen Escape listener if the flag survived a rebuild —
  // the class is already on the panel, renderStationsHtml() emitted it.
  syncMapFullEsc();
  MapSpider.attach(state.map);
  // Before the layers whose pins it stacks, which hand them over as they draw.
  MapStack.attach(state.map);
  // The bubbles nearby pins are grouped into, regrouped on every zoom: before
  // the first refresh, which hands it the pins (map-cluster.js).
  MapCluster.attach(state.map);
  // The line from the station card to its pin. Before the first refresh and
  // the card's repaint below, both of which ask it to redraw.
  MapLeader.attach(state.map);
  MapLocate.attach(state.map);
  // Nothing on screen until it is armed from the editor card or a callout, so
  // it is attached for the same reason MapSpider is: it needs to know which map
  // it would be moving a pin on before anybody asks it to.
  MapMovePin.attach(state.map);
  // A station's site features (0061): drawn for a signed-in editor from zoom
  // 16, and the mode that places them — which, unlike Move pin's, outlives
  // the rebuild, so a line half clicked out is put back on the new map.
  SiteFeatures.attach(state.map);
  // A drive to a station (map-drive.js): nothing on the map until a station
  // card's 🛣️ is pressed, and a route asked for before the rebuild is drawn
  // again on the new map.
  MapDrive.attach(state.map);
  // Before the first refresh: refreshMapLayers ends by scheduling a redraw of
  // the arrow canvas, and a schedule with no canvas to draw on is a no-op that
  // never comes back.
  MapArrows.attach(state.map);
  // Views (map-views.js) and the three it draws with, after the arrows and
  // before the first refresh, which asks them which paths to draw, how strong,
  // and to draw over them: which paths (map-paths.js), flowing dashes
  // (map-flow.js), tails and the spotlight (map-tails.js) — then MapViews,
  // which tells the three what is set.
  MapPaths.attach(state.map);
  MapFlow.attach(state.map);
  MapTails.attach(state.map);
  MapViews.attach(state.map);
  MapElevation.attach(state.map);
  // 3-D does not survive a rebuild of the map — the container it drew into went
  // with the old one — so attach() closes whatever was open and takes the new
  // map. Its own teardown key beside the tab's: registerTabTeardown is a Map
  // keyed by name, so 'Stations' is already taken by stopStationsMap and a
  // second registration under that name would replace it (#142). Leaving the
  // tab has to take the WebGL context down with it; a GL context and its worker
  // pool outliving the div they were built on is exactly the leak that registry
  // check exists to catch.
  Map3D.attach(state.map);
  registerTabTeardown('Stations 3-D', () => Map3D.stop());
  // A drive being followed (map-drive-mode.js) outlives a render of the tab —
  // after Map3D, whose view it opens again and whose camera it takes back —
  // and ends with the tab: there is no map to follow it on anywhere else.
  DriveMode.attach(state.map);
  registerTabTeardown('Stations drive', () => DriveMode.end());
  // The site-scale view, one step up from ⛰️: from zoom 17 the map hands its
  // rectangle to the station's digital twin (map-twin.js). After Map3D, so
  // its overlay is the later child of the container and paints above the
  // 3-D canvas. Its own teardown is digital-twin.js's, registered when a twin
  // is built; stopStationsMap() detaches this the way it does every layer.
  MapTwin.attach(state.map);
  // The stations looked at this session, as a pill in the map's top row
  // (station-trail.js). After MapTwin, whose stage it stands in while the
  // twin is up, and before the card's repaint below, which says it again.
  StationTrail.attach(state.map);
  // The address follows the view once the map stops moving (route.js, #211).
  if (typeof Route !== 'undefined') Route.attach(state.map);
  // Before MapDraw, for MapMovePin's reason: the tools that take a map click
  // have to know which map before anybody arms one.
  MapHere.attach(state.map);
  // Right-click or press and hold anywhere: a link to street view there
  // (map-streetview.js).
  MapStreetView.attach(state.map);
  // Above `lg` the tab renders straight into side by side — and the height the
  // map needs cannot be known until the markup is in the document and the
  // cards have gone to the side panel.
  //
  // It re-measures the map when it changes that height, which matters here more
  // than anywhere: Leaflet caches the container's size at L.map() time, which
  // is before this line has given the container one.
  syncStationsSplitHeight();
  MapDraw.attach(state.map);
  LinkBudget.attach(state.map);
  // Before the first refresh, so the fit that refresh performs is the view the
  // first river lookup is bounded by. The rivers layer's own click waits a
  // tick, so every point layer's click — attached before it or after — has
  // had its say before a river is selected or put down.
  MapRiverLines.attach(state.map);
  RiverCatchments.attach(state.map);
  MapRivers.attach(state.map);
  MapCatchments.attach(state.map);
  MapHubs.attach(state.map);
  MapTasks.attach(state.map);
  MapCouncils.attach(state.map);
  MapSurvey.attach(state.map);
  MapContours.attach(state.map);
  ElvisCoverage.attach(state.map);
  MapMobileCoverage.attach(state.map);
  MapPeaks.attach(state.map);
  // Its own on-map panel rather than a switch in the 🗺️ flyout: this one is a
  // dialog, not a layer — nine fields and a Draw button — and it is the same
  // shape as Radio Mobile's own window, which is what an operator coming from
  // that tool is looking for.
  MapPolar.attach(state.map);
  // 〰️ Echoes, beside it: a station's signal off the land on its way to its
  // next hop (map-multipath.js) — the same kind of pane, a station to pick
  // and a button to press.
  if (typeof MapMultipath !== 'undefined') MapMultipath.attach(state.map);
  // The repeater site finder, a dialog of the same kind: the sites a new
  // repeater has to serve go in, and the places it would serve them from come
  // out. After MapDraw, whose circle it selects with — though like every other
  // attach here it only needs the map it is handed.
  MapSites.attach(state.map);
  // The station relocation finder, the same kind of dialog for one station
  // that has to move: its repeaters go in, and the ground round it comes out
  // coloured by how well they would hear it there.
  MapRelocate.attach(state.map);
  // The best repeater finder: a station, or a site with nothing there yet,
  // goes in, and every mast already standing near it comes out in order of
  // how well it would hear it — and hand it on to a base.
  MapBestRepeater.attach(state.map);
  // 🕵️ Suspect repeater: the stations sending bad data, and the clean ones,
  // go in; the repeaters and second hops that explain them best come out
  // (map-suspect.js), each hop a click from the Radio link card and Echoes.
  if (typeof MapSuspect !== 'undefined') MapSuspect.attach(state.map);
  // ⚖️ Repeater comparison: two or more masts already standing go in, and the
  // sites they both carry come out, each path up to each of them side by side.
  MapRepCompare.attach(state.map);
  // 🌊 Riverside site finder: a place clicked on the map comes out scored for
  // how well a station there would be heard, and the river it is on, place by
  // place, as a strip.
  if (typeof MapRiverScout !== 'undefined') MapRiverScout.attach(state.map);
  // 📜 ACMA licences: the licences these stations' own transmitters run
  // under, drawn with the area each covers, and which stations have one.
  if (typeof MapAcma !== 'undefined') MapAcma.attach(state.map);
  // 🚧 Before you dig: what is in the way of digging or a crane at a spot.
  if (typeof MapDig !== 'undefined') MapDig.attach(state.map);
  // 🕰️ Imagery over time: a slider through dated pictures of the ground —
  // Esri Wayback, Geoscience Australia's satellite years, the States' old
  // aerial photos (map-history.js).
  if (typeof MapHistory !== 'undefined') MapHistory.attach(state.map);
  // 🪜 Hops to base: a pane for its lines, and the hops of a station lit
  // before the map was built again drawn on the new one.
  MapHops.attach(state.map);
  // A field station's card draws a line to each base station that hears it
  // direct, with no repeater between: a pane for them, and the card's station's
  // drawn on the new map (map-direct.js).
  MapDirect.attach(state.map);
  // ⏱️ Latency: a pane rather than a switch in 🗺️ Map display, because what it
  // shows beside the pins — the stations in view summed up, and a picked
  // station's checks slot by slot — is the point of it, and it follows the map
  // as it moves (map-latency.js).
  MapLatency.attach(state.map);
  // 📍 Find a place, the side panel's tool: no layer of its own until a place
  // is pressed in it — attached for MapSpider's reason, to know which map it
  // would be dropping a pin on before anybody asks it to, and to draw the one
  // it was showing again on a map built new.
  Places.attach(state.map);
  MapRoads.attach(state.map);
  MapRoadOwners.attach(state.map);
  MapLots.attach(state.map);
  MapFeeds.attach(state.map);
  // …and what land is under the pointer while they are drawn (map-property-tip.js).
  MapPropTip.attach(state.map);
  // What the More map layers show under the pointer (map-feed-tip.js).
  if (typeof MapFeedTip !== 'undefined') MapFeedTip.attach(state.map);
  // 💬 under ↺: the hover notes — that one and every other name that follows
  // the pointer — on or off, remembered (map-tip-stack.js).
  MapTipStack.attachSwitch(state.map);
  // AHD under 💬: the ground's height under the pointer in m AHD, as the
  // digital twin shows it — 5 m LiDAR where it covers, ~30 m terrain
  // elsewhere — on or off, remembered (map-height.js).
  MapHeight.attachSwitch(state.map);
  // 🔑 under AHD: the key — what the symbols, lines and colours on the map
  // mean, for what is in view and switched on (map-key.js).
  MapKey.attach(state.map);
  // ◯ under 🔑: the white spotlight ring round the pointer, on or off — only
  // there while the paths are drawn as tails (map-tails.js).
  MapTails.attachSwitch(state.map);
  MapPhotos.attach(state.map);
  MapCameras.attach(state.map);
  MapRain.attach(state.map);
  MapFloodOps.attach(state.map);
  MapLightning.attach(state.map);
  MapWind.attach(state.map);
  // The minimap, bottom right: a second map further out, with this one's view
  // outlined on it (map-mini.js). Before the first refresh, which re-fits this
  // map and so moves the outline, and which asks it for its stations.
  MapMini.attach(state.map);
  // The magnifier's glass (map-magnify.js): after the minimap, which it stands
  // over, and on again on the new map if it was on before the rebuild.
  MapMagnify.attach(state.map);
  // The banner naming the mode the map is in, if it is in one (map-mode.js):
  // after every module whose mode it names, so a mode that survives the
  // rebuild (a draw tool, site features) is named on the new map at once.
  MapMode.attach(state.map);
  // The View and Imagery pills, along the top, toward the right (map-pills.js): after the base layers
  // and the views they read.
  MapPills.attach(state.map);
  // Shapes survive a tab switch, so a line drawn earlier still has a profile to
  // show on the map that has just been rebuilt.
  PathProfile.sync();
  state.map.on('click', () => { acmaClearHighlight(); clearMapFocusRepeater(); });
  // Auto/On name labels are picked from what is in view, so they are re-picked
  // whenever the view changes rather than only when the layers are rebuilt.
  state.map.on('moveend zoomend', applyMapLabels);
  // A hover name is for the pin under a still mouse; a pan or zoom drops it.
  state.map.on('movestart zoomstart', clearStationPinHover);
  // The first fit is a jump, not a flight. The view it would fly from (MAP_HOME,
  // above) was never painted, and a view set as the tab opens has to be the one
  // that stays: a station opened from another tab (goToStation), a field photo
  // shown on the map (field-photos.js, showOnMap). Leaflet ignores a setView
  // while a zoom animation runs, and starts one on the frame after it is asked
  // for, over any view set in between. On a phone the fit is a zoom (4 to 3)
  // where a desktop's is a pan, and both of those arrivals ended on the whole
  // network instead.
  refreshMapLayers({ animate: false });
  refreshAcmaLayer();
  // ACMA transmitters are off until somebody turns them on (and remembered once
  // they have), so a map visit with the layer on pulls the core data in. Panels that gain content once it lands are refreshed in place
  // rather than by re-rendering the tab, which would throw away the map view.
  if (state.filters.acma.show && !state.acma.loaded && !state.acma.loading) {
    acmaEnsureCore()
      .then(() => { if (state.activeTab === 'stations' && state.map) acmaAfterLoad(); })
      .catch(() => rerenderAcmaFilterBlock());
  }
  // The station card is state, and renderStationsHtml() re-emitted its div
  // empty and hidden — so it is painted back here, on every render of the tab
  // (#175). The ACMA card accepts dying with a full render; a card that is the
  // map's own memory of what you were looking at must not. Nor must the radio
  // path on the profile card: the profile and the budget both come back from a
  // render on the same path, and a card that kept its chart and lost its rows
  // would be describing a path nobody could say the name of. The profile card
  // paints them back itself; MapBackbone only lets go of a path it has left.
  repaintStnCard();
  MapBackbone.repaint();
  maybeShowMapLayersHint();
  // Every control this map has is built by now, polar plot and site finder
  // included, and the side panel is settled once against what actually arrived
  // (dockSettle). Nothing moves in the ordinary case: the panel was open at this
  // width on this pane before the map was built, and still is.
  dockSettle(true);
}

// Panels that depend on loaded ACMA data, refreshed without rebuilding the tab.
function acmaAfterLoad() {
  refreshAcmaLayer();
  rerenderAcmaFilterBlock();
  rerenderMapLegend();
}

// ── Map filter behaviour ─────────────────────────────────────────────────────
// The filter box no longer removes anything: every station stays on the map and
// the ones that match are ringed, labelled and zoomed to. "Hide stations that
// don't match" puts the old subtractive behaviour back.

const MAP_LABEL_CAP = 60;     // permanent name labels beyond this are unreadable
const MAP_PIN_RING  = '#ffffff';
const MAP_PIN_HIT   = '#ffc400';
const MAP_PIN_REL   = '#00b8d4';   // dashed ring: on the map by relation, not by name
const MAP_PIN_PROPOSED_FILL = '#ffffff';   // a proposed station (0039): hollow…
const MAP_PIN_PROPOSED_DASH = '3,3';       // …inside a dashed ring of its role's colour
const MAP_PIN_DECOM = '#9aa0a6';           // a decommissioned station (0125): greyed, fill and ring
const MAP_PIN_SEL   = '#7c4dff';   // heavy ring: hand-picked into the map selection.
                                   // Violet is none of the role fills, none of the
                                   // ACMA colours, and neither the amber of a filter
                                   // match nor the cyan of a pass-range relation.
const MAP_PIN_R_FIELD = 5;         // circleMarker radii, so 2R px across. Named
const MAP_PIN_R_RPT   = 8;         // because the ACMA squares size off the field
                                   // pin — see ACMA_PIN_PX.
const MAP_HOME      = [-25.6, 134.3];   // middle of Australia — the opening view,
                                        // replaced by a fit to whatever is plotted
// How far in the map goes, at least, when a station is picked — from the
// list, a search, another tab, the trail or a link (focusStationOnMap,
// StationTrail, Route). Zoom 16 is about 2 m a pixel in Queensland, so a
// 1,000 px map is two kilometres across: the site, its track and the paddocks
// round it. It is the closest every base map still draws sharp — Dark and
// Light stop at 16, the topo at 17, Satellite at 18, and past those the tiles
// are stretched — and one short of 17, where the digital twin is offered
// (map-twin.js); "Zoom to station" is the way all the way in. It was 11, a
// 50 km view of the region, until the minimap in the corner took over showing
// where in the region a station is.
const MAP_STATION_ZOOM = 16;

// Is any station filter narrowing things down? Every grouped filter keeps its
// Set canonical (empty when everything is ticked), so "not empty" already means
// "narrowing" — see toggleGroupFilter.
function mapFilterActive() {
  return anyStationFilterActive();
}

// The owner choice and the Show these stations boxes in Map display
// (MapSymbols.drawnNoteShort) are said here too, after whatever the filters
// are doing: they are the other things that take pins off the map, and this
// line is where the station count is read.
function mapMatchNoteHtml() {
  if (!state.data) return '';
  const total = state.data.stations.length;
  const owner = MapSymbols.drawnNoteShort();
  if (!mapFilterActive()) return `Showing all <strong>${total}</strong> stations${owner}.`;
  const matched = filteredStations();
  const suggest = searchSuggestHtml(searchSuggestions());
  if (!matched.length) return `No stations match — all pins shown unhighlighted${owner}.${suggest ? ` ${suggest}` : ''}`;
  const located = matched.filter(s => s.lat != null && s.lon != null).length;
  const related = relatedStations().length;
  return `<strong>${matched.length}</strong> of ${total} stations match` +
         (related ? ` · <strong>${related}</strong> more via pass range` : '') +
         (located < matched.length ? ` · ${matched.length - located} without a position` : '') +
         (located > MAP_LABEL_CAP ? ` · labels on the closest ${MAP_LABEL_CAP}` : '') + owner +
         (suggest ? ` · ${suggest}` : '');
}

function updateMapMatchNote() {
  const el = document.getElementById('map-match-note');
  if (el) el.innerHTML = mapMatchNoteHtml();
}

// ── Did you mean …? ──────────────────────────────────────────────────────────
// A name somebody can say but not spell found nothing, and the note said so
// and stopped there — the way on was trying the letters in every order until
// one stuck. Now, for each term of the stack that is in no station on file
// where its entry looks (unmatchedSearchTerms), or in only one or two
// (StationSuggest.FEW), the note offers the spellings on file that sound like
// it or are a slip of the fingers away (station-suggest.js): "Did you mean
// Gympie (6 stations)?". One or two is what a spelling that sits inside
// another name by chance finds — "mckay" is in McKays Track — so Mackay is
// offered beside it, on the higher bar that case keeps. Picking one puts it
// in the box in place of what was typed, and the filter runs on it.
//
// Only a term with letters in it — a number or a window has nothing to sound
// like — and only the first few, so a pasted list of names costs a handful of
// lookups and not forty. Kept until the stack or the file changes: the note
// is redrawn for reasons that have nothing to do with it.
const SEARCH_SUGGEST_TERMS = 3;   // terms with an offer, at most
const SEARCH_SUGGEST_TRIES = 6;   // terms asked about, at most
let _searchSuggestMemo = { sig: null, corpus: null, list: [] };
let _searchSuggestPicks = [];   // the spellings on screen, so a click names one by number

function searchSuggestions() {
  if (!state.data || typeof StationSuggest === 'undefined') return [];
  const stack = prepareSearchStack();
  const corpus = searchCorpus();
  if (_searchSuggestMemo.sig === _stackPrep.sig && _searchSuggestMemo.corpus === corpus) return _searchSuggestMemo.list;
  const list = [];
  let tries = 0;
  outer: for (const { i, prep, fields, active } of stack) {
    if (!active || !fields.name) continue;
    const missing = new Set(unmatchedSearchTerms(prep, fields));
    for (let k = 0; k < prep.terms.length; k++) {
      const term = prep.terms[k];
      if (list.length >= SEARCH_SUGGEST_TERMS || tries >= SEARCH_SUGGEST_TRIES) break outer;
      if (!/[a-z]/.test(term)) continue;
      const matched = missing.has(term) ? [] : searchTermStations(term, prep.res[k], fields, StationSuggest.FEW + 1);
      if (matched.length > StationSuggest.FEW) continue;
      tries++;
      const near = StationSuggest.phrases(term, state.data.stations, { limit: 3, matched });
      if (near.length) list.push({ i, term, near });
    }
  }
  _searchSuggestMemo = { sig: _stackPrep.sig, corpus, list };
  return list;
}

// The stations one term of an entry finds, by the filter's own rule, up to
// `cap` of them — enough to say whether it found more than a few.
function searchTermStations(term, re, fields, cap) {
  const prep = { terms: [term], nums: /^\d+$/.test(term) ? [term] : [], ranges: [], res: [re || null] };
  const out = [];
  for (const s of state.data.stations) {
    if (stationMatchesSearch(s, prep, fields)) { out.push(s); if (out.length >= cap) break; }
  }
  return out;
}

// The offer, as words and buttons. With one term it is the question; with
// several each says which term it is about.
function searchSuggestHtml(list) {
  _searchSuggestPicks = [];
  if (!list.length) return '';
  // Which term, once there is more than one it could be about.
  const terms = activeSearchStack().reduce((n, e) => n + e.prep.terms.length + e.prep.ranges.length, 0);
  const many = list.length > 1 || terms > 1;
  return list.map(({ i, term, near }) => {
    const picks = near.map(p => {
      const n = _searchSuggestPicks.push({ i, term, phrase: p.phrase }) - 1;
      const count = `${p.count} station${p.count === 1 ? '' : 's'}`;
      return `<button type="button" class="link-btn search-suggest-pick" onclick="pickSearchSuggestion(${n})"
                title="${esc(`Search for “${p.phrase}” in place of “${term}” — ${count} ${p.count === 1 ? 'has' : 'have'} it in the name`)}"
        >${esc(p.phrase)}</button> (${count})`;
    });
    const said = picks.length > 1 ? `${picks.slice(0, -1).join(', ')} or ${picks[picks.length - 1]}` : picks[0];
    return `<span class="search-suggest">${many ? `“${esc(term)}”: did you mean` : 'Did you mean'} ${said}?</span>`;
  }).join(' · ');
}

// The term in its entry swapped for the spelling picked — the chunk it came
// from, cut where parseSearchTerms cuts, so the other terms and whatever
// separated them stay exactly as they were typed.
function replaceSearchTerm(text, term, phrase) {
  let done = false;
  const out = String(text || '').split(/([,;|\t\r\n]+)/).map((chunk, k) => {
    if (done || k % 2 || chunk.trim().toLowerCase() !== term) return chunk;
    done = true;
    return chunk.match(/^\s*/)[0] + phrase + chunk.match(/\s*$/)[0];
  });
  return done ? out.join('') : String(text || '');
}

function pickSearchSuggestion(n) {
  const pick = _searchSuggestPicks[n];
  const row = pick && searchRows()[pick.i];
  if (!row) return;
  row.text = replaceSearchTerm(row.text, pick.term, pick.phrase);
  const box = document.getElementById(`station-search-${pick.i}`);
  if (box) { box.value = row.text; autoGrowSearch(box); }
  if (!state.stationsListOpen) setStationsListOpen(true);
  clearTimeout(state.mapSearchTimer);
  stationsFilterChanged();        // and the quick box with it (syncQuickSearch)
  // The button is gone with the note it was in, so the caret goes back to the
  // box the spelling went into — the quick one while the Filters are shut.
  const quick = document.getElementById('station-search-quick');
  const into = pick.i === 0 && quick && quick.offsetParent ? quick : box;
  if (into) into.focus({ preventScroll: true });
  announce(`Searching for ${pick.phrase} — ${filteredStations().length} stations match`);
}

function updateMapLinkNote() {
  const el = document.getElementById('map-link-note');
  if (el) el.innerHTML = mapLinkNoteHtml();
}

// Signature of the extent last auto-fitted. Refreshes that don't change what
// the map should be looking at (theme switch, link toggle, ACMA options) leave
// the operator's pan and zoom alone.
function mapFitKey(points) {
  if (!points.length) return 'none';
  let n = Infinity, s = -Infinity, w = Infinity, e = -Infinity;
  for (const [lat, lon] of points) {
    if (lat < n) n = lat; if (lat > s) s = lat;
    if (lon < w) w = lon; if (lon > e) e = lon;
  }
  return [points.length, n, s, w, e].map(v => Number(v).toFixed(4)).join(',');
}

// A pass-range line is drawn twice: a wide white casing underneath and the
// coloured line on top. On satellite and topo tiles a single 1.5 px orange line
// disappears into the imagery; the casing is what carries it on every basemap.
const MAP_LINK_CASING_W  = 3.5;
const MAP_LINK_CORE_W    = 1.5;
const MAP_LINK_CASING_MIX = 0.75;   // casing opacity, as a fraction of the core's
// Backbone paths out-weigh the field links on purpose — "more prominent" is
// the requirement — and the wide casing doubles as the click target.
const MAP_BACKBONE_CASING_W = 5;
const MAP_BACKBONE_CORE_W   = 2.5;
// The black dashes laid over a backbone path's coloured core (#186). Even on
// and off, so the pattern reads as black-colour-black-colour rather than as a
// coloured line with specks on it, and long enough at 2.5 px of weight to be
// two distinguishable things at the zoom a backbone hop is looked at.
const MAP_BACKBONE_DASH = '9,9';
// Every path's hover label (MapBackbone.hoverHtml), bound on every line drawn
// for it rather than on the core alone. A backbone path's dash overlay is
// drawn last, so it is the line under the pointer, and the label used to be on
// the core beneath it where no pointer could reach it; the casing is the edge
// of the click target, so it says the same.
const MAP_LINK_TIP = { sticky: true, direction: 'top', offset: [0, -10], className: 'mn-link-tip' };
function mapLinkTipHtml(layer) { return MapBackbone.hoverHtml(layer.mnTip); }

// `skipFit` clears the fit for this refresh while still recording the extent it
// would have fitted, so the map holds the operator's pan and zoom and the next
// genuine change still moves it. See clearStationFilters. `animate: false`
// makes the fit a jump (a fresh map's first, from initMap); left out, Leaflet
// decides, as it always has. Not `true`: to Leaflet that forces the animation.
function refreshMapLayers({ skipFit = false, animate } = {}) {
  const map = state.map;
  if (!map || !state.data) return;
  // A view being applied (map-views.js) sets a dozen switches, several of
  // which rebuild the map: the rebuild is owed and made once, at the end.
  if (state.mapRefreshHold) { state.mapRefreshOwed = true; return; }
  MapSpider.reset();                       // pins go home before any are replaced
  clearStationPinHover();                  // a removed pin fires no mouseout
  state.mapMarkers.forEach(m => m.remove());
  state.mapLines.forEach(l => l.remove());
  state.mapMarkers = [];
  state.mapLines   = [];
  // The lines those in-flight LOS checks were painting are gone with them.
  MapLos.newGeneration();
  MapFade.newGeneration();
  // Not a generation — nothing is in flight — but the same duty: the resolved
  // frequency palette is dropped so a theme switch, which refreshes the map,
  // re-reads the tokens once instead of once per drawn link.
  MapFreq.reset();
  // With Colour pins by health on (#218), the moment the one batch a load
  // costs is asked for — or asked again, once it is stale (health-glance.js).
  HealthGlance.reset();
  // …and ⏱️ Latency's classes, worked out again against the clock, with
  // whatever its pins need asked for (map-latency.js).
  MapLatency.reset();
  // The minimap's dots and paths, redrawn only if the owner choice, the pin
  // colours or the link distance have moved (map-mini.js).
  MapMini.refresh();

  // The owner choice and the Show these stations boxes in Map display
  // (MapSymbols.drawn) come first and take a station off the map entirely —
  // its pin, its links, its place in the fit — as if it had no position: it
  // is the map being told which network to draw, before any filter asks which
  // of it matches.
  const located  = state.data.stations.filter(s => s.lat != null && s.lon != null
                                                 && MapSymbols.drawn(s));
  const active   = mapFilterActive();
  const matchIds = active ? new Set(filteredStations().map(s => s.id)) : null;
  const matched  = active ? located.filter(s => matchIds.has(s.id)) : [];
  // Stations on the map because a pass range links them to a match, not because
  // they matched the filter themselves. Drawn as hits, ringed differently.
  const relIds   = active ? relatedIdSet() : null;
  const related  = active ? located.filter(s => relIds.has(s.id)) : [];

  // Highlight mode keeps every pin on the map; hide mode shows the matches and
  // whatever the pass ranges pulled in behind them, and nothing else.
  //
  // It used to make one exception — the repeaters at the far end of a drawn
  // path were kept, so a line never ran off to nowhere. #176 turned that round,
  // because it was the wrong half of the pair to keep: "hide stations that
  // don't match" is asked for by somebody who wants the map down to the subset
  // they are working on, and an exception that quietly re-adds repeaters *and*
  // their lines gives them back the spaghetti they were hiding. So hide mode is
  // now literal — the set below is the whole of what is drawn, and the links
  // are cut to it rather than the other way round. A line with a hidden end is
  // hidden, and the note under the switch says how many. "Include related
  // repeaters", one checkbox up, is how the carriers and their lines come back.
  const hiding   = active && state.mapHideOthers;
  const stations = hiding ? matched.concat(related) : located;
  const shownIds = hiding ? new Set(stations.map(s => s.id)) : null;
  updateMapMatchNote();

  // Links follow the highlight: with a filter running, only the matched and
  // related stations draw theirs, so the lines don't bury the pins they're meant
  // to explain — and in hide mode a link needs BOTH ends on the map to be drawn
  // at all. A link to a repeater or a base whose box is unticked under Show
  // these stations goes with its pin, field links and backbone alike, and the
  // field links all go with Field stations (MapSymbols.linkDrawn): the boxes
  // are asked for to see one kind of station on its own, and a line running
  // off to a pin that is not there is the clutter they take away.
  const kindsDrawn = MapSymbols.linkDrawn;
  const allLinks = state.mapShowLinks
    ? passRangeLinks(active ? matched.concat(related) : located).filter(kindsDrawn) : [];
  const maxKm = state.mapKillSpaghetti ? state.mapMaxLinkKm : Infinity;
  const inRange = allLinks.filter(l => l.km <= maxKm);
  const cut = shownIds
    ? inRange.filter(l => shownIds.has(l.s.id) && shownIds.has(l.r.id)) : inRange;
  // Which of them are drawn, as Views' "Which paths" says (map-paths.js):
  // every one, each field station's best, or none with areas instead — and,
  // bundled, the curve each is drawn along. Asked with links off too, so the
  // last build's dropped paths do not linger in its overlays.
  const thinned = MapPaths.thin(cut);
  const links = thinned.kept;
  MapPaths.prepare(links);
  // Backbone pairs take the slider as a match condition, kill-spaghetti or not
  // — a backbone path either exists at this distance or it doesn't, so there
  // is no culled remainder to count. Hide mode cuts them the same way as the
  // field links: a repeater-to-repeater path with one repeater hidden is a line
  // to nowhere, which is the whole complaint.
  const allBackbone = state.mapShowBackbone ? backboneLinks(state.mapMaxLinkKm).filter(kindsDrawn) : [];
  const backboneCut = shownIds
    ? allBackbone.filter(p => shownIds.has(p.a.id) && shownIds.has(p.b.id)) : allBackbone;
  // Best path only and Areas cut the backbone too: each repeater's one path
  // on its best way to a base (map-paths.js, thinBackbone).
  const bbThin = MapPaths.thinBackbone(backboneCut);
  const backbone = bbThin.kept;
  // ⏱️ Latency's pulses run along the lines drawn here. With Animate along
  // hidden links ticked, the links a switch above is hiding are worked out the
  // same way — the same stations, length limit and cut — and handed over for
  // the pulses to run along unseen; nothing is drawn for them (map-latency.js).
  const unseen = MapLatency.wantsHiddenLinks();
  // The paths Views is not drawing (best path only, areas) are hidden links
  // too, and the pulses run along them the same way.
  const hiddenField = unseen && !state.mapShowLinks
    ? passRangeLinks(active ? matched.concat(related) : located)
        .filter(l => l.km <= maxKm && kindsDrawn(l) && (!shownIds || (shownIds.has(l.s.id) && shownIds.has(l.r.id))))
    : unseen ? thinned.dropped : [];
  const hiddenBackbone = unseen && !state.mapShowBackbone
    ? backboneLinks(state.mapMaxLinkKm).filter(p => kindsDrawn(p) && (!shownIds || (shownIds.has(p.a.id) && shownIds.has(p.b.id))))
    : unseen ? bbThin.dropped : [];
  MapLatency.hiddenLinks(hiddenField, hiddenBackbone);
  state.mapLinkCount = { drawn: links.length, culled: allLinks.length - inRange.length,
                         hidden: inRange.length - cut.length,
                         thinned: thinned.dropped.length,
                         backbone: backbone.length,
                         backboneHidden: allBackbone.length - backboneCut.length,
                         backboneThinned: bbThin.dropped.length };
  updateMapLinkNote();
  if (!stations.length) {
    MapCluster.rebuild();                 // no pins, so no bubbles; and the fan-out and stack let go
    state.mapMatchLabels = new Set();
    MapLeader.sync();                     // its pin went with the rest
    MapArrows.schedule();                 // …and the arrows drawn off the lines that went
    MapViews.afterBuild();
    return;
  }

  // A filter's matches are always named — that is what the filter was for —
  // while the set is small enough to read; the nearest to the matched extent
  // win. Everything else is named off the viewport, in applyMapLabels.
  state.mapMatchLabels = new Set(
    active && matched.length
      ? (matched.length <= MAP_LABEL_CAP ? matched : mapNearestToCentre(matched, MAP_LABEL_CAP))
          .map(s => s.id)
      : []);

  const lineColor = getComputedStyle(document.documentElement)
    .getPropertyValue('--map-line').trim() || '#ff6f00';
  // How strong each line is drawn is MapViews' one answer (map-views.js): the
  // Link opacity, or auto-contrast's figure, times Balance, a casing at
  // MAP_LINK_CASING_MIX of its core, and the drawing's own factor — faint
  // under flowing dashes, nothing for a path whose tails are all that show.
  // Worked out before the line is added, so it is never painted at another.
  const strength = line => {
    const op = MapViews.lineOpacity(line);
    line.mnFullOpacity = MapViews.fullOpacity(line);
    line.mnBaseOpacity = op;
    line.options.opacity = op;
    line.options.interactive = op > 0.02;
    return line;
  };

  // Every casing first, then every core: pairing them per link would let one
  // link's white casing paint over another link's coloured line where they cross.
  // A bundled path is a curve, drawn station end first like a straight one.
  const fieldTips = links.map(l => ({ kind: 'field', a: l.s, b: l.r, fadeMargin: null }));
  const fieldGeo  = links.map(l => MapPaths.curve(l.s, l.r) || [[l.s.lat, l.s.lon], [l.r.lat, l.r.lon]]);
  for (const pass of ['casing', 'core']) {
    const casing = pass === 'casing';
    for (const [i, l] of links.entries()) {
      const line = L.polyline(fieldGeo[i], {
        color:   casing ? '#ffffff' : lineColor,
        weight:  (casing ? MAP_LINK_CASING_W : MAP_LINK_CORE_W) * mapStrokeScale(),
      });
      line.mnLinkRole       = pass;         // lets the opacity slider restyle in place
      line.mnLinkStationId  = l.s.id;       // and lets repeater focus restyle in place
      line.mnLinkRepeaterId = l.r.id;
      strength(line).addTo(map);
      // What a restyle should put back when it lets go — MapLos may repaint
      // this to the obstructed colour, and MapBlast restores to it.
      line.mnBaseColor      = casing ? '#ffffff' : lineColor;
      // Which way the traffic runs, for MapArrows: a pass-range path is a field
      // station reporting in to its repeater, and the polyline is drawn station
      // end first, so "forward" is the arrow's own direction. Only the core
      // carries it — the casing under it would draw a second set on top.
      if (!casing) line.mnArrowDir = 'fwd';
      line.on('click', MapBackbone.onLineClick);
      line.mnTip = fieldTips[i];
      line.bindTooltip(mapLinkTipHtml, MAP_LINK_TIP);
      state.mapLines.push(line);
      // The frequency first — it is the base colouring, recorded rather than
      // computed, and it paints synchronously — then LOS, then the margin: all
      // three may want this line a colour, and the one with a figure behind it
      // is the one that should get the last word.
      if (!casing) {
        MapFreq.classify(line, l.s, l.r);
        MapLos.classify(line, l.s, l.r);
        MapFade.classify(line, l.s, l.r, 'field');
      }
    }
  }

  // Backbone paths — repeater to repeater and repeater to base — on top of the
  // field links and under the pins: heavier, carrying BOTH station ids so the
  // focus dim can ask "is the focused repeater on either end". Clicks open the
  // radio-path card.
  //
  // Three passes, not two, since #186. A backbone path used to be a black line
  // and nothing else, which was legible but said only "backbone" — and once the
  // links are coloured by frequency or by fade margin, a backbone path being
  // the one line on the map with no colour is the one place the colouring
  // stops answering. So the core takes the colouring like every other line and
  // a black dashed line is laid over it, which gives the black-colour-black
  // pattern this asks for: the dashes say "backbone", the colour between them
  // says whatever the colouring says. With the plain colouring on, the core is
  // black already and the dashes vanish into it, which is the line as it always
  // was.
  const backboneColor = getComputedStyle(document.documentElement)
    .getPropertyValue('--map-backbone').trim() || '#000000';
  const backboneTips = backbone.map(p => ({ kind: p.kind, a: p.a, b: p.b, oneWay: !!p.oneWay, fadeMargin: null }));
  for (const pass of ['casing', 'core', 'dash']) {
    const casing = pass === 'casing';
    const dash   = pass === 'dash';
    for (const [i, p] of backbone.entries()) {
      const line = L.polyline([[p.a.lat, p.a.lon], [p.b.lat, p.b.lon]], {
        color:   casing ? '#ffffff' : backboneColor,
        weight:  (casing ? MAP_BACKBONE_CASING_W : MAP_BACKBONE_CORE_W) * mapStrokeScale(),
        dashArray: dash ? MAP_BACKBONE_DASH : null,
      });
      line.mnLinkRole        = casing ? 'backbone-casing' : dash ? 'backbone-dash' : 'backbone';
      line.mnLinkRepeaterId  = p.a.id;
      line.mnLinkRepeaterId2 = p.b.id;
      strength(line).addTo(map);
      line.mnBaseColor       = casing ? '#ffffff' : backboneColor;
      // Repeater to base runs one way — that is the direction traffic leaves
      // the network. Repeater to repeater runs each way where the pass ranges
      // say so and the receiver listens on the sender's channel
      // (map-backbone.js, "Which way"): both ways, or one way, sender to
      // receiver, a to b. The dash overlay and the casing carry no arrows:
      // one set per path.
      if (pass === 'core') line.mnArrowDir = p.kind === 'base' || p.oneWay ? 'fwd' : 'both';
      line.on('click', MapBackbone.onLineClick);
      line.mnTip = backboneTips[i];
      line.bindTooltip(mapLinkTipHtml, MAP_LINK_TIP);
      state.mapLines.push(line);
      if (pass === 'core') {
        MapFreq.classify(line, p.a, p.b);
        MapLos.classify(line, p.a, p.b);
        MapFade.classify(line, p.a, p.b, 'backbone');
      }
    }
  }

  // Every line is queued; now the four profile slots can work the whole list.
  MapLos.kick();
  MapFade.kick();
  // The card's station's lines to the bases that hear it direct, which a new
  // Max TX distance or a station taken off the map changes (map-direct.js).
  MapDirect.sync();


  for (const s of stations) {
    const role   = primaryRole(s);
    // What the pin says beyond its role (map-symbols.js): a triangle for a
    // river height gauge, grey for one read by hand, black for a TM station,
    // a solid pink outline for the Bureau's forecast locations and a dashed
    // one for its information locations. Grey or black takes the role's place as the colour, so
    // everything below that paints "the station's colour" — the fill, a
    // proposal's dashed ring — paints it.
    const sym    = MapSymbols.pin(s);
    const color  = sym.manual ? MapSymbols.MANUAL : sym.tm ? MapSymbols.TM
      : (ROLE_COLOR[role] || ROLE_COLOR.field);
    const isRpt  = s.roles.includes('repeater');
    const hit    = active && matchIds.has(s.id);
    const rel    = active && !hit && relIds.has(s.id);
    const dim    = active && !hit && !rel;
    // A proposed station's pin a pixel bigger, so the dashes of its ring read
    // as dashes at a pin's size.
    const radius = (isRpt ? MAP_PIN_R_RPT : MAP_PIN_R_FIELD) + (hit || rel || s.proposed ? 1 : 0);
    // Every pin carries a white ring so it separates from the base map and from
    // its neighbours; matches swap it for amber, and stations pulled in by a
    // pass range for a dashed cyan one — full opacity either way, but you can
    // still tell which of them the filter actually named.
    //
    // That style is kept on the marker as well, so the map selection's own ring
    // can be put on and taken off with setStyle rather than by rebuilding
    // ~3,174 markers — and so it survives the canvas renderer, which draws no
    // DOM node for a className to land on.
    //
    // A proposed station (0039) is drawn hollow — white, inside a dashed ring
    // in its role's colour — the way a map marks something planned rather than
    // built, and it keeps that ring's dashes whatever else rings it.
    const proposed = !!s.proposed;
    // A decommissioned station (0125) is greyed — fill and ring, a little faded —
    // and takes no health or latency colour: it is not expected to report.
    const decom = !!s.decommissioned;
    // Colour pins by health (#218): the fill is the station's health, and the
    // size and the ring say it again — bigger is worse, a dashed ring to
    // watch, a heavy one at fault, hollow in a dotted ring for no data. A
    // filter's or a pass range's ring still wins the ring; the size and the
    // hollow carry the health through it. Null with the switch off, and
    // until the one batch a load costs has answered. A lookup, not a
    // judgement: HealthGlance works every class out when an answer lands.
    //
    // ⏱️ Latency (map-latency.js) takes the fill the same way, by how fresh the
    // station's data is, and the two are never on together — so whichever is
    // on is the one asked, and the rest of this reads either.
    const lat = decom ? null : MapLatency.pinStyle(s);
    const hg = decom ? null : lat || (MapLatency.on() ? null : HealthGlance.pinStyle(s));
    // …and its signal bars beside it — its SNR band — under any of those
    // colourings or the roles', so latency and signal read at once.
    const bars = MapLatency.barsFor(s);
    // A triangle is drawn round the circle it replaces, a little larger
    // (MapSymbols.radius), and its radius is that triangle's — so the click
    // target, the leader's ring and a selection's grow all fit the mark drawn.
    const hgRadius = MapSymbols.radius(hg ? Math.max(3, radius + hg.grow) : radius, sym);
    const base = {
      radius:      hgRadius,
      color:       hit ? MAP_PIN_HIT : rel ? MAP_PIN_REL : hg ? hg.ring : proposed ? color : decom ? MAP_PIN_DECOM : MAP_PIN_RING,
      weight:      hit || rel ? 3 : hg && hg.weight ? hg.weight : proposed ? 3 : 2,
      dashArray:   rel ? '4,3' : hg ? hg.dash : proposed ? MAP_PIN_PROPOSED_DASH : null,
      opacity:     dim ? 0.6 : decom ? 0.75 : 1,
      fillOpacity: dim ? 0.45 : decom ? 0.55 : 1,
    };
    // A CircleMarker that can be a triangle and carry an outline
    // (MapSymbols.marker): every restyle below and in the modules that
    // restyle pins — selection, focus, blast, the fan-out — is CircleMarker's
    // own, and the shape and the outline ride along untouched.
    const marker = MapSymbols.marker([s.lat, s.lon], {
      ...base,
      fillColor:   hg ? hg.fill : proposed ? MAP_PIN_PROPOSED_FILL : decom ? MAP_PIN_DECOM : color,
      className:   hit ? 'mn-pin mn-pin-hit' : rel ? 'mn-pin mn-pin-rel' : 'mn-pin',
      bubblingMouseEvents: false,          // a pin click is not an empty-map click
      mnShape:     sym.triangle ? 'triangle' : 'circle',
      mnOutline:   sym.outline,
      mnOutlineDash: sym.outlineDash,
      mnBars:      bars,
      // Coloured by protocol: a both-ways station split down the middle, one
      // sending ALERT2 itself with a dot (map-latency.js BANDS.protocol).
      mnFill2:     hg && hg.fill2 ? hg.fill2 : null,
      mnDot:       hg && hg.dot ? hg.dot : null,
    }).addTo(map);
    marker.mnStationId = s.id;             // lets the table below find its pin
    marker.mnStation   = s;                // and lets labels be re-picked on pan
    marker.mnRadius    = hgRadius;
    marker.mnBaseStyle = base;
    // What the pin is wearing, for the 3-D mirror and test/pins.mjs — the
    // canvas has no DOM to ask.
    marker.mnSymbol    = sym;
    // Its health class while the pins wear it (#218), or null: what the map's
    // name and test/healthcard.mjs read, the canvas having no DOM to ask.
    marker.mnHealth    = hg && !lat ? hg.cls : null;
    // …and its latency band while ⏱️ Latency colours the pins, for the same readers.
    marker.mnLatency   = lat ? lat.cls : null;
    // …and its SNR band while it wears the signal bars.
    marker.mnSignal    = bars ? bars.cls : null;
    // The classification, not just its numbers — the canvas renderer draws no
    // DOM node for a className to land on, but the name label is real DOM in
    // the tooltip pane, and applyMapLabels dims it off this flag.
    marker.mnFilterDim = dim;
    // …and whether the filter named it or pulled it in: those keep their own
    // pins whatever MapCluster groups (map-cluster.js).
    marker.mnHit = hit || rel;

    // bindPopup takes a function so the HTML is built when the popup opens,
    // not for all ~3,174 markers on every refresh.
    //
    // The callout is the phone's alone now. On a desktop a pin click paints
    // the station card and the gold leader from the card to the pin
    // (map-leader.js), and the callout that used to open beside them said
    // nothing the card did not: the name, the roles, the number and height,
    // and the same pills again behind an "Actions (N)" button. On a phone the
    // card is a sheet that opens on request, so the callout is the light first
    // answer to a tap — identity, Details, Copy — and it is bound on every
    // marker at every width, because a window can cross the phone width
    // between one refresh and the next.
    //
    // The numbers are a phone's: a ~333 px map container was carrying a
    // ~380 px balloon, and maxHeight hands Leaflet its own scrolled mode
    // instead of a callout taller than the map.
    marker.bindPopup(() => stationPopupHtml(s), { minWidth: 200, maxWidth: 240, maxHeight: 220 });
    // Leaflet opens a bound popup on every click of its layer. Take that over,
    // so a modifier-click can mean "put this in the selection" without a popup
    // opening and closing again — a closed popup leaves its container fading
    // over the map for another 200 ms, which is long enough to swallow the next
    // click. Removing the handler leaves the binding itself intact, so
    // openPopup() and isPopupOpen() go on working everywhere else.
    marker.off('click', marker._openPopup);
    marker.on('click', onStationPinClick);
    marker.on('mouseover', onStationPinOver);
    marker.on('mouseout', clearStationPinHover);
    state.mapMarkers.push(marker);
  }

  applyMapSelectionStyles();
  applyMapFocusStyles();
  // The grey and the outlines come from the Bureau's SLS: drawn without it
  // first, then again when it lands (MapSymbols.askSls — once a session).
  if (state.mapPinManual || state.mapPinSls) MapSymbols.askSls();
  // Nearby pins into bubbles while the map is zoomed out (map-cluster.js),
  // after the selection and focus styles, which say which pins keep their
  // own; and the pins it leaves drawn handed to the fan-out (map-spider.js)
  // and to what every other layer's pins make room for (map-stack.js) — with
  // the bubbles, which take room too.
  MapCluster.rebuild();
  // The 3-D view mirrors the lines and pins this function has just drawn rather
  // than deriving its own, so a rebuild of them is a rebuild of it — and it goes
  // *here*, after the selection and focus styles, because those change the
  // colours and opacities the mirror reads. A no-op unless 3-D is open, which is
  // almost never: two early returns (map-3d.js).
  Map3D.sync();

  // Zoom to the matches (all of them, not just the first) and to the repeaters
  // pulled in behind them — a path with its far end off-screen explains
  // nothing. Or to everything, when no filter is running.
  updateMapAltName(stations.length, links.length, backbone.length, matched.length, related.length);

  const fitSet = active && matched.length ? matched.concat(related) : stations;
  const fitTo  = fitSet.map(s => [s.lat, s.lon]);
  const key    = mapFitKey(fitTo);
  if (fitTo.length && key !== state.mapFitKey) {
    state.mapFitKey = key;
    // The extent is recorded either way, so a suppressed fit is skipped once
    // rather than deferred to the next refresh that happens along.
    if (!skipFit) map.fitBounds(fitTo, { padding: [24, 24], maxZoom: fitTo.length === 1 ? 14 : 12, animate });
  }
  applyMapLabels();
  // The lines are all on the map and styled; the arrowheads are painted off
  // them on the next frame (map-arrows.js).
  MapArrows.schedule();
  // Every marker was just replaced, the card's among them: the leader lets go
  // of the old one and finds the new (map-leader.js).
  MapLeader.sync();
  // Views' last word on the lines just drawn (map-views.js): auto-contrast
  // worked out for what is on screen, the spotlight's index of the new lines,
  // and the flow, tails and paths overlays redrawn over them.
  MapViews.afterBuild();
}

// Parts 1 and 2 of the graphic pattern: the picture's name says what it is
// showing, and it is rebuilt wherever the picture changes rather than where it
// was first drawn (the lesson #141 wrote into design-system.md §3). Part 3 —
// the same data as text — is the note under the map and the station table
// below it, which #map-alt names and aria-describedby points at.
function updateMapAltName(pins, links, backbone, matched, related) {
  const el = document.getElementById('leaflet-map');
  if (!el) return;
  const bits = [`${pins} station pin${pins === 1 ? '' : 's'}`];
  if (matched) {
    bits.push(`${matched} highlighted as filter matches`);
    if (related) bits.push(`${related} more pulled in by a pass range`);
  }
  if (links)    bits.push(`${links} pass-range link${links === 1 ? '' : 's'}`);
  if (backbone) bits.push(`${backbone} backbone path${backbone === 1 ? '' : 's'}`);
  // With Colour pins by health on, the headline is the health (#218).
  const health = HealthGlance.altText();
  if (health) bits.push(health);
  // …or the latency, while ⏱️ Latency colours them.
  const latency = MapLatency.altText();
  if (latency) bits.push(latency);
  // …and the signal bars beside them, under any colouring.
  const signal = MapLatency.barsAltText();
  if (signal) bits.push(signal);
  // …and a replay on the map, or the map down to the stations that just
  // reported (⏱️ Latency's Activity only).
  const activity = MapLatency.activityAltText();
  if (activity) bits.push(activity);
  // And whose stations they are, and which kinds, when Map display is drawing
  // only some.
  if (MapSymbols.hiding()) bits.push(MapSymbols.drawingPhrase());
  // …and how many are grouped into bubbles at this zoom (map-cluster.js).
  const grouped = MapCluster.altText();
  if (grouped) bits.push(grouped);
  el.setAttribute('aria-label', 'Station map — ' + bits.join(', ')
    + '. The same stations are listed in the table below.');
}

// ── Map selection ────────────────────────────────────────────────────────────
// A set of stations picked off the map, by drawing a shape around them or by
// modifier-clicking their pins. It is a third thing alongside the filters and
// `state.selectedId`: the filters decide what the map highlights, `selectedId`
// is the single station the editor card is on, and this is the operator's own
// pick. While it is non-empty it overrides what the table lists — a display
// override, not a filter mutation, so clearing it hands the list straight back
// to the filter. It is summed up on a card of its own under Draw & measure,
// beside the map that made it (map-draw.js, "The selection's card").
//
// Session state, like the drawings: nothing is saved and nothing goes in the URL.

function selectedStations() {
  if (!state.data || !state.mapSelection.size) return [];
  return state.data.stations.filter(s => state.mapSelection.has(s.id));
}

// Put the selected ring on, or take it off, in place. Only the pins whose
// membership actually changed are restyled.
function applyMapSelectionStyles() {
  for (const m of state.mapMarkers) {
    const base = m.mnBaseStyle;
    if (!base) continue;
    const on = state.mapSelection.has(m.mnStationId);
    if (on === !!m.mnSelected) continue;
    m.mnSelected = on;
    m.mnRadius   = on ? base.radius + 3 : base.radius;
    // A proposed station's ring stays dashed in the selection's violet: the
    // dashes are what say it is proposed (0039).
    m.setStyle(on
      ? { radius: m.mnRadius, color: MAP_PIN_SEL, weight: 4,
          dashArray: m.mnStation && m.mnStation.proposed ? MAP_PIN_PROPOSED_DASH : null,
          opacity: 1, fillOpacity: 1 }
      : { ...base });
  }
  // A pin picked into the selection keeps its own (map-cluster.js).
  MapCluster.soon();
}

// Everything that changes the selection ends here: the pins, the list under the
// map and its header all move together.
function mapSelectionChanged() {
  applyMapSelectionStyles();
  applyMapFocusStyles();
  rerenderStations();
  MapDraw.selectionChanged();          // …and its card under Draw & measure
}

function toggleMapSelection(id) {
  if (state.mapSelection.has(id)) state.mapSelection.delete(id);
  else                            state.mapSelection.add(id);
  mapSelectionChanged();
}

// Additive: two boxes drawn over two regions give one selection holding both.
// Returns how many ids were new, which is what the caller reports.
function addToMapSelection(ids) {
  let added = 0;
  for (const id of ids) if (!state.mapSelection.has(id)) { state.mapSelection.add(id); added++; }
  mapSelectionChanged();
  return added;
}

function clearMapSelection() {
  if (!state.mapSelection.size) return;
  state.mapSelection.clear();
  mapSelectionChanged();
}

// ── The station callout (phones) ─────────────────────────────────────────────
// What a pin says when it is tapped on a phone:
//
//   name · roles · "Stn #N · 320 m AHD" · [ℹ️ Details & actions] [📋 Copy lat, lon]
//
// A desktop has no callout at all any more. It had one until the leader
// (map-leader.js): a signpost beside the station card saying the name, the
// roles and the number the card said a hand's width away, with the card's own
// pills again behind an "Actions (N)" button. What it did that the card could
// not was point at the pin, and the leader does that.
//
// The phone keeps it because there it is not a duplicate: the card is a sheet
// that opens on request, and a map a few hundred pixels high cannot carry a
// sheet on every tap. So the callout keeps two things: the way to the card,
// which is where the information went, and Copy — the one action that is
// *the* field action, pasted into the message to whoever is driving to the
// site. Everything else is one tap away behind Details. It never calls
// MapWind.askRegion: the card owns the wind line, under its own element id.
//
// No width test in here: a window that has widened past the phone width since
// the markers were bound can still be showing one, and it is the same callout
// either way.
//
// The two are the station card's list (.pill-list) without a heading — the
// rule above them says where the actions start — so a pin read on a phone and
// the card it opens look like the same thing.
function stationPopupHtml(s) {
  const stnElev = [
    s.station_number ? `Stn #${esc(s.station_number)}` : '',
    s.elevation_ahd == null ? ''
      : `${esc(s.elevation_ahd)} m AHD${s.elevation_source ? ' (modelled)' : ''}`,
  ].filter(Boolean).join(' · ');
  return `
      <strong>${esc(s.name)}</strong><br>
      ${s.roles.map(r => `<span class="mn-pop-pill" style="--pill:${ROLE_COLOR[r]}">${esc(r)}</span>`).join('')}${proposedTagHtml(s)}
      ${stnElev ? `<br><span class="mn-pop-line">${stnElev}</span>` : ''}
      <div class="mn-popup-actions pill-row pill-list">
        <button type="button" class="pill mn-popup-details" onclick="stnCardFromPopup('${escAttr(s.id)}', event)"
           title="Open the station card — the full details and every action">${pillText('ℹ️', 'Details &amp; actions')}</button>
        ${copyLatLonPillHtml(s)}
      </div>`;
}

// The 7–12 actions a station offers, in four groups. One builder for the two
// surfaces that draw them — the station card (#175) and the editor card — and
// test/movepin.mjs pins the shapes once, not per surface.
// (The desktop callout's row was a third, flattened, until the callout went.)
// Every one of these is a pill (#170), and the in-page ones are <button>s,
// which is what #138 says they always should have been: the action happens
// here, so the element is a button dressed as one, not a link to nowhere.
//
// The groups are what a row of eleven identical lozenges was missing. Read in
// order they answer four different questions, and #170's flat row made a
// person read all eleven labels to find which one they were asking:
//
//   In MegaNet          what this app can do with the station — edit it,
//                       find it in the list, zoom to it, arm the blast styling
//   Position            the coordinate itself: copy it, drive to it, or move it
//   Imagery & terrain   somebody else's picture of the ground, KML included
//   Records             the paperwork — ARRO's admin page, the two libraries
//
// Every pill carries an icon now, for the same reason: at a glance the icon
// is what separates *Zoom to station* from *Show in the list* before either
// label has been read. The trailing marks stay and mean what they always did —
// ↓ goes down this page (→ into the side panel, when the Stations cards are
// there: stationsCardsArrow; ↑ up it, from the editor to the list above it),
// ↗ leaves the site, ⬇ downloads.
//
// A group whose pills a station doesn't get (no position, not a repeater, no
// ARRO id) drops out entirely rather than drawing an empty rule.
//
// "Station details" leads on the station card. It was the card's alone while
// the desktop callout drew the same builder without it — a scroll to the
// editor from a balloon over the map is a scroll to somewhere the balloon
// isn't.
//
// `editor` is the editor card's set: every pill the station card has, under
// the same names and in the same order, so the two never offer different
// things — less Station details, which is the card it would be pressed on.
// Where the editor's own coordinate boxes are what a pill should act on, or a
// pill has to be repainted in place without re-rendering the form, it is that
// pill's editor version: Copy lat, lon and Directions read the boxes at the
// press, Move pin, Site features and the blast pill carry the ids their
// modules repaint them by, and Show in the list scrolls up to the row rather
// than re-selecting the station, which would redraw the form over whatever is
// half-typed in it. A "+ New" draft has no id for the first group to act on,
// so it has no first group.
function stationActionGroups(s, { editor = false } = {}) {
  const arroUrl = arroSiteUrl(arroSiteId(s));
  const sf = typeof SiteFeatures !== 'undefined' ? SiteFeatures : null;
  return [
    { label: 'In Flood-Net', pills: editor && !s.id ? [] : [
      editor ? '' : `<button type="button" class="pill mn-edit-station" onclick="editStationFromCard('${escAttr(s.id)}')"
           title="Select this station and jump to its details card ${stationsCardsWhere()}">${pillText('✏️', 'Station details', stationsCardsArrow())}</button>`,
      // The list is above the editor, wherever the two are.
      editor
        ? `<button type="button" class="pill mn-show-in-list" onclick="showStationInList('${escAttr(s.id)}', { editor: true })"
           title="Scroll up to this station's row in the Stations list">${pillText('🗒️', `Show in ${pillLong('the ')}list`, '↑')}</button>`
        : `<button type="button" class="pill mn-show-in-list" onclick="showStationInList('${escAttr(s.id)}')"
           title="Select this station in the Stations list ${stationsCardsWhere()}">${pillText('🗒️', `Show in ${pillLong('the ')}list`, stationsCardsArrow())}</button>`,
      `<button type="button" class="pill" onclick="zoomToStation('${escAttr(s.id)}')"
           title="Zoom the map all the way in on this station — where the map offers its digital twin">${pillText('🔍', 'Zoom to station')}</button>`,
      // A link that opens this card on this view for somebody else (#211).
      `<button type="button" class="pill mn-copy-link" onclick="Route.copyLink(this, '${escAttr(s.id)}')"
           title="Copy a link to this station — it opens the Stations map here, with this card up">${pillText('🔗', 'Copy link')}</button>`,
      fieldDataPillHtml(s),
      twinPillHtml(s),
      fieldPhotosPillHtml(s),
      MapBlast.popupLinkHtml(s, { editor }),
      // 🪜 Hops to base (map-hops.js) — the editor's with an id, put right in
      // place when the hops come or go, as the blast pill's is.
      typeof MapHops !== 'undefined' ? MapHops.pillHtml(s, { editor }) : '',
    ] },
    // The position handed over, driven to (#225) — or the drive drawn on the
    // map, for an editor (map-drive.js, #251) — and moved.
    { label: 'Position', pills: [
      copyLatLonPillHtml(s, { live: editor }),
      directionsPillHtml(s, { live: editor }),
      typeof MapDrive !== 'undefined' ? MapDrive.pillHtml(s, { editor }) : '',
      // 🎯 Look Around's aim mode: the phone says which way to turn to face
      // this station, and when it is on it. Only where a position is on file.
      typeof StationAR !== 'undefined' && s.lat != null && s.lon != null && isFinite(s.lat) && isFinite(s.lon)
        ? `<button type="button" class="pill" onclick="StationAR.aimAt('${escAttr(s.id)}')"
           title="Open Look Around and aim the phone at this station: it says which way to turn and when you are on it">${pillText('🎯', 'Aim at it')}</button>` : '',
      editor ? MapMovePin.editorButtonHtml(s) : MapMovePin.popupLinkHtml(s),
      // Where the station's outlet, pits, benchmarks and boards are, and its
      // orifice run (site-features.js, 0061) — signed-in editors only.
      sf ? (editor ? sf.editorButtonHtml(s) : sf.pillHtml(s)) : '',
    ] },
    // Two pairs (stationImageryPills). No coordinates, no group.
    { label: 'Imagery and terrain', pills: stationImageryPills(s) },
    // The paperwork. ARRO admin is not here: on the station card it leads the
    // Data section (stnCardDataHtml), beside the plots it is the admin side
    // of, and the editor has its own in its ARRO section. 📐 Siting report
    // (siting-report.js) leads it: a flood siting screen of the station's
    // position as a PDF, for a station with one.
    { label: 'Records', pills: [
      typeof SitingReport !== 'undefined' && !(editor && !s.id) ? SitingReport.pillHtml(s) : '',
      ...docSearchPills(s),
    ] },
  ].map(g => ({ label: g.label, pills: g.pills.filter(Boolean) }))
   .filter(g => g.pills.length);
}

// "ARRO admin ↗": the station's site page in ARRO. Empty for a station with no
// ARRO site id — 390 of them, the ones missing from ARRO's sensor export.
function arroAdminPillHtml(s) {
  const arroUrl = arroSiteUrl(arroSiteId(s));
  return arroUrl ? `<a class="pill" href="${esc(arroUrl)}" target="_blank" rel="noopener"
           title="ARRO site ${esc(arroSiteId(s))} — the telemetry admin page for this station"
           >${pillText('📊', `${pillLong('Open in ')}ARRO admin`, '↗')}</a>` : '';
}

// The station card's Data section: its readings in Charts › Field Data and
// its ARRO admin page, then its neighbours plotted with it (group-plots.js) —
// a river height gauge's river and a rain gauge's surroundings. Field data →
// is in In Flood-Net as well: it is both something the app does with the
// station and the way into its data, and was asked for in both places. Any of
// them can be missing — no arro-data.js, no ARRO site id, no level or rain
// gauge — and the section is not drawn when all are.
function stnCardDataHtml(s) {
  const pills = fieldDataPillHtml(s) + arroAdminPillHtml(s);
  const rows = typeof GroupPlots !== 'undefined' ? GroupPlots.cardRowsHtml(s) : '';
  // The station's own sensors, a small plot each (sensor-sparks.js): drawn
  // empty here and filled once the Data tab is on show (StnCardView.apply).
  const sparks = typeof SensorSparks !== 'undefined' && SensorSparks.cardHtml ? SensorSparks.cardHtml(s) : '';
  if (!pills && !rows && !sparks) return '';
  return `<div class="acma-sect stn-card-data" data-tour="card-data" id="mn-data-card-${escAttr(String(s.id))}">
      <span class="small txt-muted stn-card-rhs-head"
        title="This station's data: its readings in Charts › Field Data, its admin page in ARRO, and its neighbours plotted with it — in ARRO on one graph, or out of the Flood-Net datastore a strip each">Data</span>
      ${pills ? `<div class="pill-row stn-card-data-pills">${pills}</div>` : ''}
      ${sparks}
      ${rows}
    </div>`;
}

// "Digital twin →": the station's own patch of ground in three dimensions, in
// the map it is on — zoomed in on it and handed over (map-twin.js). Only for a station with a position
// — there is no ground to stand a pole on otherwise — and only when the module
// is loaded, for fieldDataPillHtml's reason below.
function twinPillHtml(s) {
  if (typeof DigitalTwin === 'undefined' || !DigitalTwin.openStation) return '';
  if (s.lat == null || s.lon == null || !isFinite(s.lat) || !isFinite(s.lon)) return '';
  return `<button type="button" class="pill mn-twin" onclick="DigitalTwin.openStation('${escAttr(s.id)}')"
           title="Open this station's digital twin on the map: its ground in 3-D, the station as built where it stands"
           >${pillText('🧊', 'Digital twin', '→')}</button>`;
}

// "Field photos →": the photos filed under this station, on the Field Photos
// tab. Only for a signed-in session — the photos are editors-only (0035), and a
// pill onto a tab that can only say "sign in" is a pill that wastes a click —
// and only when the module is loaded, for fieldDataPillHtml's reason below.
function fieldPhotosPillHtml(s) {
  if (typeof FieldPhotos === 'undefined' || !FieldPhotos.pillHtml) return '';
  return FieldPhotos.pillHtml(s);
}

// "Field data →": the station's readings, on the tab that draws them. The
// third door into Field Data after the picker itself and the Message Log's
// per-address one (ArroData.fieldShow) — and the first that starts from a
// station rather than from an address, which is how somebody standing at a
// map pin thinks about it.
//
// It is offered for every station, including the ones with no addressable
// sensor at all. That looks like a dead end and is the opposite: what the tab
// answers there is "nothing in stations.json says how to address this site,
// here is what the datastore has actually heard from it" — see
// ArroData.fieldOpenStation and the probe it fires. 18 Bateson is the station
// this was built against: no station number, no ALERT ids, no sensor rows,
// and four channels reporting into meganet.reading under a station id nobody
// could have guessed from the map.
//
// Nothing is drawn when arro-data.js has not loaded — index.html decides that,
// not this file, and a pill onto a tab that does not exist is worse than none.
function fieldDataPillHtml(s) {
  if (typeof ArroData === 'undefined' || !ArroData.fieldOpenStation) return '';
  const n = (s.sensors || []).length;
  return `<button type="button" class="pill mn-field-data" onclick="fieldDataFromCard('${escAttr(s.id)}')"
           title="Open Charts › Field Data on this station${n
             ? ` with its ${n} sensor${n === 1 ? '' : 's'} ticked, and read the datastore`
             : ' and ask the datastore what it has heard from it'}"
           >${pillText('🌡️', 'Field data', '→')}</button>`;
}

// Out of full screen first, for the reason editStationFromCard gives: the
// panel is fixed over the whole viewport, and the tab underneath it would be
// switched invisibly. The tab change has to land before fieldOpenStation runs
// — switchTab() is what makes `ad` the field instance, and setting the picker
// on the ARRO one would put a station in a tab that has no picker to show it.
function fieldDataFromCard(id) {
  if (state.mapFullscreen) toggleMapFullscreen(false);
  switchTab('field');
  ArroData.fieldOpenStation(id);
}

// Every click on a station pin: shift / ctrl / ⌘ adds or removes it from the
// selection, and a plain click paints the station card and its leader — or,
// on a phone with no sheet open, opens the callout. A plain click on a
// repeater also focuses it — see setMapFocusRepeater. All of it lives here
// because refreshMapLayers takes Leaflet's own click-to-open off the marker —
// see the note there.
function onStationPinClick(e) {
  const oe = e.originalEvent;
  if (oe && (oe.shiftKey || oe.ctrlKey || oe.metaKey)) {
    L.DomEvent.stop(e);
    toggleMapSelection(e.target.mnStationId);
    return;
  }
  L.DomEvent.stopPropagation(e);      // as Leaflet's own handler did
  // A click on a stack of pins fans the stack out instead of opening anything:
  // MapSpider listens on the same marker and runs after this (on a phone it
  // closes the callout this opens). The card must not paint for whichever pin
  // happened to be on top of a stack nobody has picked from yet, so it asks
  // first — and neither must the link budget take an endpoint off it.
  const fans = MapSpider.willFan(e.target);
  // A link-budget pick that is armed gets this pin, and gets it before anything
  // else here runs. The card has always said "click a station on the map" and,
  // on the pin itself, that was not true: markers are built with
  // `bubblingMouseEvents: false`, so a click dead on a pin never reaches
  // `map.on('click')` and never reached the budget. What worked was clicking
  // *near* a pin — inside MapDraw's 15 px snap ring and outside the pin's own
  // hit area — which is not an instruction anybody could follow. So the pin
  // answers it here, where the click actually lands.
  if (!fans && state.link && state.link.picking
      && LinkBudget.mapPickStation(e.target.mnStationId)) return;
  const s = e.target.mnStation;
  if (s && s.roles.includes('repeater')) {
    setMapFocusRepeater(state.mapFocusRepeaterId === s.id ? null : s.id);
  }
  if (isPhoneNav()) {
    // A phone map cannot carry a balloon and a sheet at once. With no sheet
    // open the tap opens the callout, and the card comes from its Details
    // pill; with the sheet open the sheet follows the tap instead — it is the
    // phone's detail surface, and a callout under a sheet that names another
    // station says two things at once.
    if (state.stnCard.id && !fans) {
      showStationCard(e.target.mnStationId);
      MapLeader.reveal();             // a pin tapped just above the sheet's edge
      return;
    }
    // The callout is a look at the station as much as the sheet is, so it
    // goes on the session's trail too — whose pill then brings up its card.
    // Not a stack's top pin, which the tap fans out rather than opens.
    if (!fans) StationTrail.visit(e.target.mnStationId);
    e.target.openPopup(e.latlng);
    return;
  }
  if (fans) return;
  // A desktop gets the station card and the gold leader from its top edge to
  // this pin (map-leader.js), and no callout: the card says everything the
  // callout used to, and the leader is the pointing it did. Painting the card
  // here is what makes "click a pin, read about it" cost no scrolling — a
  // paint, not an open: a canvas click has no focus to protect. The station
  // details follow the card (editorFollowCard), so the editor beside the map
  // is on this station too. A card opened over the pin it is about moves the
  // map off it, so the leader has somewhere to go.
  showStationCard(e.target.mnStationId);
  MapLeader.reveal();
}

// ── Repeater focus ───────────────────────────────────────────────────────────
// Clicking a repeater pin dims every station and link that isn't on one of
// its own pass-range paths, so the repeater's own footprint dominates the
// view. A display overlay like the map selection: it restyles the existing
// markers/lines in place rather than rebuilding them, and clicking the same
// repeater again (or the empty map) clears it.

// The repeater itself plus every field station its pass ranges carry — the
// set of station ids that stay at full opacity while it is focused.
function focusedRepeaterStationIds(repeaterId) {
  if (!repeaterId || !state.data) return null;
  const repeater = state.data.stations.find(s => s.id === repeaterId);
  if (!repeater) return null;
  const ids = new Set(findStationMatches(repeater).map(s => s.id));
  ids.add(repeater.id);
  return ids;
}

function setMapFocusRepeater(id) {
  if (state.mapFocusRepeaterId === id) return;
  state.mapFocusRepeaterId = id;
  // Blast mode is a consequence of the focus, so clearing the focus (empty-map
  // click, Escape-shaped exits) takes the blast styling with it. Moving the
  // focus to another repeater keeps the mode armed — the question follows the
  // selection. See map-blast.js.
  if (id == null) state.mapBlast = false;
  applyMapFocusStyles();
  applyMapLabels();          // the names recede with their pins (mnFocusDimmed)
  // The editor card's blast pill says Show or Hide for the repeater it is on,
  // and both a cleared focus and a moved one change which.
  MapBlast.repaintEditorPill();
  // The "Repeaters listening" card marks whichever of its rows is the focused
  // repeater, so it follows the focus however it was set — a pin click, the
  // empty map, or one of its own rows.
  rerenderStationCarriersCard();
  // And the Clear buttons, which are enabled by a focus as well as by a filter
  // (#186) — they are the control that undoes this, so they have to notice it
  // arriving and leaving.
  updateFilterChrome();
  // And the address, which names the focused repeater (route.js, `focus`).
  if (typeof Route !== 'undefined') Route.sync();
}

function clearMapFocusRepeater() {
  setMapFocusRepeater(null);
}

const MAP_FOCUS_DIM_OPACITY     = 0.15;
const MAP_FOCUS_DIM_FILLOPACITY = 0.12;
const MAP_FOCUS_DIM_LINE_MIX    = 0.2;   // fraction of a link's own opacity, while dimmed

// Put the focus dim on, or take it off, in place — mirrors
// applyMapSelectionStyles. Runs after it so the selection ring still shows
// through on a focused pin, and after every refreshMapLayers rebuild.
function applyMapFocusStyles() {
  // 🪜 Hops to base, while lit, is the focus: its stations keep their pins and
  // every one of the map's own lines recedes under the routes it draws over
  // them (map-hops.js). A repeater focus underneath it comes back with it off.
  const hops = typeof MapHops !== 'undefined' ? MapHops.litIds() : null;
  const served = hops || focusedRepeaterStationIds(state.mapFocusRepeaterId);
  for (const m of state.mapMarkers) {
    const base = m.mnBaseStyle;
    if (!base) continue;
    const dim = !!served && !served.has(m.mnStationId);
    m.mnFocusDimmed = dim;
    // The stations a focused repeater serves keep their own pins (map-cluster.js).
    m.mnFocusServed = !!served && served.has(m.mnStationId);
    const opacity     = dim ? MAP_FOCUS_DIM_OPACITY     : (m.mnSelected ? 1 : base.opacity);
    const fillOpacity = dim ? MAP_FOCUS_DIM_FILLOPACITY : (m.mnSelected ? 1 : base.fillOpacity);
    m.setStyle({ opacity, fillOpacity });
  }
  for (const l of state.mapLines) {
    if (l.mnBaseOpacity == null) continue;
    // A backbone line has a repeater at BOTH ends (mnLinkRepeaterId2); it stays
    // lit when the focused repeater is either of them.
    const dim = hops ? true
      : !!served && l.mnLinkRepeaterId !== state.mapFocusRepeaterId
                 && l.mnLinkRepeaterId2 !== state.mapFocusRepeaterId;
    l.mnFocusDimmed = dim;
    l.setStyle({ opacity: dim ? l.mnBaseOpacity * MAP_FOCUS_DIM_LINE_MIX : l.mnBaseOpacity });
  }
  // The blast restyle rides the same passes: after every rebuild and every
  // focus change, and only ever touching ring colour/weight/dash and line
  // colour — the opacities above are the filter's and the focus's to decide.
  MapBlast.applyStyles();
  // And the arrowheads follow the opacities this pass just set: they are drawn
  // in the colour and at the opacity of the line they sit on, so a dim that did
  // not repaint them would leave a fan of full-strength arrows over faded lines.
  MapArrows.schedule();
  // A focus that came or went changes which pins keep their own (a rebuild of
  // the pins asks itself, after this).
  MapCluster.soon();
  // …and which paths Tails lights, Flow's turn holds on and Best path only
  // draws dashed (map-views.js).
  MapViews.cardChanged();
}

// The selection as a file — the same columns the table shows when it has the
// width for all of them, plus the station id, so the picked set can leave the
// page for a spreadsheet. Deliberately not narrowed with the table: what the
// split drops it drops for room on a screen, and a file has no such problem.
function exportMapSelection() {
  const rows = selectedStations();
  if (!rows.length) return;
  dlText(`floodnet-selection-${new Date().toISOString().slice(0, 10)}.csv`, stationsCsvText(rows));
}

// The columns, for any set of stations — the selection above, and the Stations
// tab's whole filtered list from the banner's Export (#227).
function stationsCsvText(rows) {
  // elevation_source rides beside the height: an export that dropped it would
  // hand somebody 2,330 modelled figures with nothing to say they are modelled.
  const lines = ['id,name,station_number,roles,networks,alert_ids,lat,lon,elevation_ahd,elevation_source,enabled'];
  for (const s of rows) {
    lines.push([
      csvEscape(s.id),
      csvEscape(s.name),
      csvEscape(s.station_number || ''),
      csvEscape(s.roles.join(' ')),
      csvEscape((s.radio_network_ids || []).map(id => netName(id)).join(' | ')),
      csvEscape(stationAlertIds(s).join(' ')),
      s.lat ?? '', s.lon ?? '', s.elevation_ahd ?? '', s.elevation_source ?? '',
      s.enabled ? 1 : 0,
    ].join(','));
  }
  return lines.join('\n');
}

// ── Station name labels ──────────────────────────────────────────────────────
// Which pins carry a permanent name, for the current mode and viewport. Auto
// shows them once the view holds few enough to read — at the national view that
// is ~3,100 stations, so they stay off until you zoom into a region.

// Whether the cap was reported last time, so panning around a dense region
// doesn't re-announce it on every moveend.
let _labelCapNoted = false;

function mapLabelIds() {
  const wanted = new Set();
  // Off means off: the operator asked for a clean map, and a filter's matches
  // are still ringed and still zoomed to without a name hanging off them.
  if (state.mapLabelMode === 'off') return wanted;
  for (const id of state.mapMatchLabels) wanted.add(id);
  // The stations 🪜 Hops to base has lit are named, as a filter's matches are.
  if (typeof MapHops !== 'undefined') for (const id of MapHops.labelIds()) wanted.add(id);

  const map = state.map;
  if (!map || !state.mapMarkers.length) return wanted;
  const bounds = map.getBounds();
  const inView = [];
  for (const m of state.mapMarkers) {
    if (m.mnStation && bounds.contains(m.getLatLng())) inView.push(m.mnStation);
  }

  let capped = false, pick;
  if (state.mapLabelMode === 'on') {
    capped = inView.length > MAP_LABEL_CAP;
    pick   = capped ? mapNearestToCentre(inView, MAP_LABEL_CAP) : inView;
  } else {
    pick = inView.length <= MAP_LABEL_CAP ? inView : [];
  }
  if (capped && !_labelCapNoted) {
    mapNote(`${inView.length} stations in view — naming the ${MAP_LABEL_CAP} closest to the centre.`, 3500);
  }
  _labelCapNoted = capped;

  for (const s of pick) wanted.add(s.id);
  return wanted;
}

// Bind or unbind the name tooltips in place. Called after a rebuild, on every
// pan and zoom, and on a repeater-focus change, so it only touches the pins
// whose label or dim actually changed — rebuilding ~3,100 markers to add a
// name is not a pan.
function applyMapLabels() {
  if (!state.map) return;
  const wanted = mapLabelIds();
  for (const m of state.mapMarkers) {
    const s = m.mnStation;
    if (!s) continue;
    const want = wanted.has(s.id);
    const has  = !!m.getTooltip();
    // The filter is additive — it dims rather than removes — so the name has
    // to take part or the faded pin keeps the highest-contrast thing on the
    // map hanging off it. Same for repeater focus, whose dim is deeper.
    const dim  = !!(m.mnFilterDim || m.mnFocusDimmed);
    if (want && !has) {
      // The pin's own label takes over from the hover name it may be wearing.
      if (_pinHover && _pinHover.marker === m) clearStationPinHover();
      m.bindTooltip(esc(s.name), {
        permanent: true, direction: 'bottom', offset: [0, m.mnRadius || 6],
        className: dim ? 'mn-pin-label mn-pin-label-dim' : 'mn-pin-label',
      });
      m.mnLabelDim = dim;
    } else if (!want && has) {
      m.unbindTooltip();
      m.mnLabelDim = undefined;
    } else if (want && has && dim !== m.mnLabelDim) {
      const el = m.getTooltip().getElement();
      if (el) el.classList.toggle('mn-pin-label-dim', dim);
      m.mnLabelDim = dim;
    }
  }
}

// ── Station name on hover ────────────────────────────────────────────────────
// A pin under the mouse says its name when it carries no label of its own —
// which at the national view is every pin, the labels staying off there. One
// tooltip moved from pin to pin rather than one bound on each: applyMapLabels
// reads a bound tooltip as "this pin is named", and ~3,100 bindings for the
// one name the mouse is on would buy nothing. Mouse only: a tap is a click,
// and the mouseover a tap emulates would leave the name stuck on the map.
let _pinHover = null;          // { marker, tip, el } while a hover name is showing

function onStationPinOver(e) {
  const m = e.target, s = m.mnStation;
  if (!s || !state.map) return;
  if (L.Browser.mobile || !window.matchMedia('(hover: hover)').matches) return;
  clearStationPinHover();
  // The pin under the pointer lights its paths under Tails and brings back
  // the ones Best path only leaves out (map-views.js) — named on the map or not.
  MapViews.hover(s.id);
  // While 📜 ACMA licences rings the stations (the Licence coverage view), the
  // hover says the station's licensing too — even on a pin already named.
  const lic = typeof MapAcma !== 'undefined' && MapAcma.hoverHtml ? MapAcma.hoverHtml(s) : '';
  if (m.getTooltip() && !lic) return;      // already named on the map
  const tip = L.tooltip({
    className: lic ? 'mn-pin-label mn-pin-lic' : 'mn-pin-label', direction: 'top',
    offset: [0, -((m.mnRadius || 6) + 2)], interactive: false,
  }).setContent(`${esc(s.name)}${lic}`).setLatLng(m.getLatLng()).addTo(state.map);
  // A hovered stack fans out under the pointer (map-spider.js), and the name
  // goes with its pin rather than staying on the stack it came out of.
  m.on('move', followStationPinHover);
  // And it wins over a river's, road's or bridge's hover name under the same
  // pointer (styles.css): the click goes to the pin, so the pin's name is true.
  const el = state.map.getContainer();
  el.classList.add('mn-pin-hovering');
  _pinHover = { marker: m, tip, el };
}

function followStationPinHover() {
  if (_pinHover) _pinHover.tip.setLatLng(_pinHover.marker.getLatLng());
}

function clearStationPinHover() {
  MapViews.hover(null);
  if (!_pinHover) return;
  _pinHover.marker.off('move', followStationPinHover);
  _pinHover.el.classList.remove('mn-pin-hovering');
  _pinHover.tip.remove();
  _pinHover = null;
}

function setMapLabelMode(mode) {
  state.mapLabelMode = mode;
  _labelCapNoted = false;      // a mode change is worth re-reporting the cap for
  applyMapLabels();
}

// Restyling the polylines already on the map beats rebuilding every layer to
// change one number.
// The link-colour radio group (#186). One entry point for all three choices,
// because the three are one setting: the colour of a link's core line.
//
// MapFade.setEnabled does the work either way — it moves state.mapFade, refreshes
// the map, and repaints the display block and the legend, which is exactly the
// list this needs done whichever option was picked. So this sets the mode,
// remembers it, and hands over; there is no second path for the two options
// MapFade is not involved in.
function setMapLinkColour(mode) {
  if (mode !== 'freq' && mode !== 'fade' && mode !== 'plain') return;
  state.mapLinkColour = mode;
  try { localStorage.setItem('mn-map-link-colour', mode); } catch (_) {}
  MapFade.setEnabled(mode === 'fade');
}

function setMapLinkOpacity(v) {
  state.mapLinkOpacity = v;
  try { localStorage.setItem('mn-map-link-opacity', String(v)); } catch (_) {}
  const label = document.getElementById('link-opacity-val');
  if (label) label.textContent = `${Math.round(v * 100)}%`;
  // Every line through MapViews' one answer (map-views.js), which keeps
  // mnBaseOpacity — what the next focus dim restores to — and honours a dim
  // already on, schedules the arrows, and has the 3-D view follow when its
  // strength moved. The figure is the slider times Balance and the drawing's
  // factor, and nothing at all while auto-contrast is setting it instead.
  MapViews.restyle();
  // Line strength in the Views section says what the lines are drawn at.
  MapViews.rerender();
}

// The `n` stations closest to the centre of their own bounding box — used to
// pick which matches get a name label when there are too many to show.
function mapNearestToCentre(stations, n) {
  const lat = stations.map(s => s.lat), lon = stations.map(s => s.lon);
  const cLat = (Math.min(...lat) + Math.max(...lat)) / 2;
  const cLon = (Math.min(...lon) + Math.max(...lon)) / 2;
  return stations
    .map(s => ({ s, d: (s.lat - cLat) ** 2 + (s.lon - cLon) ** 2 }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map(x => x.s);
}

// ── Station table (lower half of the Stations tab) ─────────────────────────────

// Unfiltered, the table would emit ~28,500 cells (3,174 rows × 9) as one
// innerHTML string on every keystroke. Cap what's rendered; the footer link
// lets the operator pull the rest in when they actually want it.
const STATIONS_ROW_CAP = 500;

// Which of the two column sets the table on screen is holding — see
// stationsTable(), and syncStationsTableCols() for what reads it. Null until
// the table has been painted once, which is what keeps a resize before the tab
// has ever rendered from calling for a repaint of nothing.
let stationsColsNarrow = null;
// …and whether it holds the Protocol column (syncStationsProtocol).
let stationsProtoCol = false;

// What the table says when it is listing a map selection rather than a filter
// result — including the way back to the filter, which is the only way back.
function selectionBarHtml() {
  const n = state.mapSelection.size;
  if (!n) return '';
  return `
    <div class="sel-bar">
      <span class="sel-bar-count"><strong>${n}</strong> station${n === 1 ? '' : 's'} selected</span>
      <span class="sel-bar-note">Picked off the map — not saved, and not part of the filter.</span>
      <span class="sel-bar-actions">
        <button onclick="exportMapSelection()" title="Download these stations as a CSV">Export CSV</button>
        <button class="filter-reset" onclick="clearMapSelection()"
                title="Go back to listing the filter result">Clear selection</button>
      </span>
    </div>`;
}

function stationsTable(allStations) {
  const selBar = selectionBarHtml();
  if (!allStations.length) {
    return selBar + `<p class="small table-empty">${selBar
      ? 'None of the selected stations are in the loaded file.'
      : 'No stations match current filters.'}</p>`;
  }
  const capped    = !state.stationsShowAll && allStations.length > STATIONS_ROW_CAP;
  const stations  = capped ? allStations.slice(0, STATIONS_ROW_CAP) : allStations;
  // Same prepared terms the filter itself ran on, gathered per field, so the
  // marks land exactly where the match was made and nowhere else.
  const marks = searchMarks();
  // Rows the filter didn't name — they are here because a pass range ties them
  // to one that did, and the badge is what says so.
  const relIds = relatedIdSet();
  // Which of the two column sets this paint gets. Side by side the table is a
  // ~420 px column rather than the width of the page, and ten columns in that is
  // ten columns nothing fits in: measured at 1440 px, every latitude and every
  // longitude in the table was clipped, 496 of the 500 station numbers with
  // them, and a third of the ALERT address lists. The five columns below clip
  // nothing at all in the same 420 px.
  //
  // So the split drops six — network, lat, lon, elevation, enabled, ARRO — and
  // adds the one thing the map beside it cannot say: which SLS catchment the
  // station is in. Nothing goes that is not already on the same screen: the
  // position is what the map is drawing, and the other five are on the
  // station's card, one row click away in this same column. Stacked, the table
  // has the width of the page and keeps all ten.
  //
  // Both shapes carry Last heard, last: how long since Flood-Net heard the
  // station, which neither the map nor the rest of the row says (see
  // askStationsHeard). Beside the map it is the sixth column, and the side
  // panel's default width went from 420 to 470 px to make room for it
  // (DOCK_DEFAULT_W): measured, every split of 420 px six ways cost the name or
  // the catchment, and at 470 the five keep exactly the widths they had —
  // name 103 px, number 61, roles 70, addresses 59, catchment 74 — beside a
  // Last heard of 55, the width of its own heading.
  const narrow = stationsSplitActive();
  stationsColsNarrow = narrow;
  if (narrow) askStationsSls();
  askStationsHeard();
  // While ⏱️ Latency & signal colours the pins by protocol, a Protocol column
  // last: each row's legacy ALERT or ALERT2, the same answer as its pin, from
  // the readings the pins already fetched (MapLatency.protoCellHtml). Beside
  // the map it is the key alone, ~30 px, the word on hover; stacked, the key
  // and the word. The other columns give it the room, the name most.
  const proto = typeof MapLatency !== 'undefined' && MapLatency.protoColumn();
  stationsProtoCol = proto;
  return `
    ${selBar}
    ${capped ? `
      <p class="filter-note">Showing ${STATIONS_ROW_CAP} of ${allStations.length} —
        narrow the filter or <button type="button" class="link-btn"
          onclick="state.stationsShowAll=true;rerenderStations()">show all</button>.</p>
    ` : ''}
    <table${narrow ? ' class="stn-table--narrow"' : ''}>
      <colgroup>${narrow ? (proto ? `
        <col style="width:22%"><col style="width:13.5%"><col style="width:15.5%">
        <col style="width:13%"><col style="width:16%"><col style="width:12.5%"><col style="width:7.5%">` : `
        <col style="width:24.5%"><col style="width:14.5%"><col style="width:16.5%">
        <col style="width:14%"><col style="width:17.5%"><col style="width:13%">`) : (proto ? `
        <col style="width:15%"><col style="width:7.5%"><col style="width:10%"><col style="width:10%">
        <col style="width:9%"><col style="width:7%"><col style="width:7%"><col style="width:7%"><col style="width:4.5%">
        <col style="width:6.5%"><col style="width:7.5%"><col style="width:9%">` : `
        <col style="width:17%"><col style="width:8%"><col style="width:11%"><col style="width:11%">
        <col style="width:10%"><col style="width:7.5%"><col style="width:7.5%"><col style="width:8%"><col style="width:5%">
        <col style="width:6.5%"><col style="width:8.5%">`)}
      </colgroup>
      <caption class="sr-only">${narrow
        ? 'Every station the filter matched — name, number, roles, ALERT addresses, SLS catchment, and '
          + 'how long since Flood-Net last heard it. The map beside this table carries the position of '
          + 'each, and selecting a row opens a card with its radio network, elevation and ARRO link.'
        : 'Every station the filter matched — name, number, roles, radio network, ALERT addresses, '
          + 'position, whether it is enabled, a link to its ARRO admin page, and how long since '
          + 'Flood-Net last heard it'}${proto ? ', and the protocol its readings came in on — legacy ALERT or ALERT2' : ''}</caption>
      <thead>
        <tr>
          <th scope="col">Name</th><th scope="col">Stn #</th><th scope="col">Roles</th>
          ${narrow ? '' : '<th scope="col">Network</th>'}
          <th scope="col">AlertID</th>${narrow ? `
          <th scope="col">SLS catchment</th>` : `
          <th scope="col">Lat</th><th scope="col">Lon</th>
          <th scope="col">Elev (AHD)</th><th scope="col">On</th><th scope="col">ARRO</th>`}
          <th scope="col" class="stn-heard" title="How long since Flood-Net’s receivers last heard the station — coloured against its checks: green inside two, amber from two, red from four or a day">Last heard</th>${proto ? `
          <th scope="col" class="stn-proto">${termHtml(narrow ? 'Via' : 'Protocol', MapLatency.protoWord())}</th>` : ''}
        </tr>
      </thead>
      <tbody>
        ${stations.map(s => {
          const aids = stationAlertIds(s);
          return `
            <tr class="row-link ${state.selectedId === s.id ? 'selected' : ''}${s.decommissioned ? ' stn-row-decom' : ''}" data-sid="${escAttr(s.id)}"
                onclick="pickStationFromList('${escAttr(s.id)}')">
              <td title="${esc(s.id)}"><button type="button" class="row-open stn-name role-${primaryRole(s)}"
                    aria-pressed="${state.selectedId === s.id}"
                    onclick="event.stopPropagation();pickStationFromList('${escAttr(s.id)}')"
                    >${markHits(s.name, marks.name, marks.nameRes)}</button></td>
              <td class="small stn-num">${markHits(s.station_number || '', marks.number)}</td>
              <td>${s.roles.map(r => `<span class="badge">${esc(r)}</span>`).join(' ')}${
                s.proposed ? ` ${proposedTagHtml(s)}` : ''}${
                s.decommissioned ? ` ${decommissionedTagHtml(s)}` : ''}${
                s.roles.includes('repeater') && repeaterPassingCount(s) != null
                  ? ` <span class="badge" title="ALERT addresses carried, in this repeater's open pass ranges">passing ${repeaterPassingCount(s)}</span>`
                  : ''}${
                relIds.has(s.id)
                  ? ' <span class="badge badge--rel" title="Not a filter match — a pass range ties it to one">via pass range</span>'
                  : ''}</td>
              ${narrow ? '' : `<td class="small">${s.radio_network_ids.map(id => esc(netName(id))).join(', ')}</td>`}
              <td class="small">${aids.map(id => markAlertId(id, marks.nums, marks.ranges)).join(', ')}</td>
              ${narrow ? `<td class="small">${slsCatchmentCell(s)}</td>` : stationWideCellsHtml(s)}
              <td class="small stn-heard">${HealthGlance.heardCellHtml(s)}</td>${proto ? `
              <td class="small stn-proto">${MapLatency.protoCellHtml(s, narrow)}</td>` : ''}
            </tr>`;
        }).join('')}
      </tbody>
    </table>`;
}

// The five cells the split drops, kept in one place so the row above reads as a
// row rather than as five conditionals. Only ever called for the wide table, so
// nothing here is computed for a column that is not being drawn.
function stationWideCellsHtml(s) {
  // The ARRO column: telemetry lives in ARRO and the only key it takes is
  // site.db_id, which is *not* the station number this table also carries — so
  // the link is built here from the id the file already carries, rather than
  // sending the operator to the ARRO Launcher tab to look one station up by
  // hand. 390 of 3,174 stations carry no site id and get an em dash: saying
  // "this one has no ARRO record" beats a dead link, and beats an empty cell
  // that reads as a rendering fault.
  const arroId  = arroSiteId(s);
  const arroUrl = arroSiteUrl(arroId);
  return `
              <td class="small">${s.lat != null ? s.lat.toFixed(4) : ''}</td>
              <td class="small">${s.lon != null ? s.lon.toFixed(4) : ''}</td>
              <td class="small">${s.elevation_ahd == null ? ''
                : s.elevation_source
                  ? `<span title="${escAttr(s.elevation_source)}">${esc(s.elevation_ahd)} <span class="txt-muted">m</span></span>`
                  : esc(s.elevation_ahd)}</td>
              <td>${s.enabled ? '✓' : ''}</td>
              <!-- stopPropagation because the whole row is a select: without it
                   a click here opens ARRO *and* pans the map to the station,
                   which is a second thing nobody asked for. Remembering it in
                   the launcher's recents is the one side effect that is wanted
                   — the same page opened from either tab is the same visit. -->
              <td class="small">${arroUrl
                ? `<a class="stn-arro" href="${esc(arroUrl)}" target="_blank" rel="noopener"
                     title="ARRO site ${esc(arroId)} — the telemetry admin page for this station"
                     aria-label="Open the ARRO admin page for ${escAttr(s.name)} in a new tab"
                     onclick="event.stopPropagation();arroRememberStation('${escAttr(s.id)}')"
                     >ARRO ↗</a>`
                : `<span class="txt-muted" title="No ARRO site id recorded for this station">—</span>`}</td>`;
}

// The SLS catchment cell — the drainage basin the Service Level Specification
// files the station under, which is the one fact in the narrow table that is
// not already on the map beside it.
//
// `SLS.forStation` answers null for two different things and they must not read
// the same. The two documents carry 3,253 of the 4,873 stations; the others
// are genuinely in neither and get the em dash the ARRO column already uses for
// "no record". A table painted before the 1.2 MB schedule has landed knows
// nothing about any of them yet, and leaves the cell empty rather than claiming
// the em dash's answer — askStationsSls() has the repaint on order.
function slsCatchmentCell(s) {
  if (typeof SLS === 'undefined') return '';
  if (!SLS.loaded()) {
    return stationsSlsFailed
      ? '<span class="txt-muted" title="The Service Level Specification file could not be loaded, '
        + 'so this column has nothing to say — the station card says the same about its SLS block">?</span>'
      : '';
  }
  const loc = SLS.forStation(s);
  if (!loc || !loc.catchment_name) {
    return '<span class="txt-muted" title="Not a station the Service Level '
         + 'Specification carries">—</span>';
  }
  // The gloss in brackets comes off the cell and stays in the tooltip. Three of
  // the 43 catchment names the stations use carry one, and one of them —
  // "Border Rivers (Weir, Macintyre, Dumaresq & Macintyre Brook)", 42 stations —
  // is 59 characters, six wrapped lines in this column and a row six times the
  // height of its neighbours. What the brackets hold is the list of rivers in
  // the catchment, not its name: "Border Rivers" and "South Coast" are what the
  // document calls them and what a person reads the column for. The whole
  // string is on the row's tooltip, and on the station's SLS card in full.
  const name = loc.catchment_name.split('(')[0].trim() || loc.catchment_name;
  return `<span title="${escAttr(`SLS catchment ${loc.basin_no || ''} ${loc.catchment_name}`.trim())}"
    >${esc(name)}</span>`;
}

// Whether the SLS file has been sent for on account of the column, so a table
// that repaints on every keystroke asks once — and whether that ask came back
// empty-handed, which is the one state the cell above cannot read off SLS.
let stationsSlsAsked  = false;
let stationsSlsFailed = false;

// The column's half of sls.js's lazy fetch. The station card does this one card
// at a time with SLS.ask(); a whole column of it is the same bargain made once
// — ask on the first narrow paint, repaint when the answer arrives. It does put
// the 1.2 MB behind opening the Stations tab, which sls.js deliberately kept
// out of opening the app: it is after the first paint, off the critical path,
// and once per session, which is the price of the column being useful at all.
function askStationsSls() {
  if (typeof SLS === 'undefined' || stationsSlsAsked || SLS.loaded()) return;
  stationsSlsAsked = true;
  // Both arms repaint: the failure is the case that has to replace a column of
  // empty cells with something that says why it is empty.
  SLS.ensureData().then(() => rerenderStations(),
                        () => { stationsSlsFailed = true; rerenderStations(); });
}

// The Last heard column's half of HealthGlance's network batch — the one
// request for every station's last-heard time that the health pins and 🏠 Home
// already share, asked at most once per its fifteen minutes however often the
// table repaints. When it lands, or a station's card learns more about that
// one station, the cells are repainted in place rather than the table
// rebuilt: an answer arriving is no reason to throw away 500 rows, the
// scroll and the keyboard's place in them.
let stationsHeardWatching = false;
function askStationsHeard() {
  if (typeof HealthGlance === 'undefined' || !HealthGlance.askNet) return;
  if (!stationsHeardWatching) { HealthGlance.onHeard(paintStationsHeard); stationsHeardWatching = true; }
  HealthGlance.askNet();
}

function paintStationsHeard(id) {
  const wrap = document.getElementById('stations-table-wrap');
  if (!wrap || !state.data) return;
  const rows = id == null ? wrap.querySelectorAll('tr[data-sid]')
                          : wrap.querySelectorAll(`tr[data-sid="${CSS.escape(id)}"]`);
  if (!rows.length) return;
  // One station's card: one lookup. The batch: an index, not 500 scans.
  const byId = id == null ? new Map(state.data.stations.map(s => [s.id, s]))
    : new Map([[id, state.data.stations.find(s => s.id === id)]]);
  rows.forEach(tr => {
    const td = tr.querySelector('td.stn-heard');
    const s = byId.get(tr.dataset.sid);
    if (td && s) td.innerHTML = HealthGlance.heardCellHtml(s);
  });
}

// The Protocol column's half of ⏱️ Latency & signal (map-latency.js): told
// whenever the colouring or its readings change. The column put in or taken
// out rebuilds the table; an answer landing paints its cells in place, for the
// Last heard column's reason.
function syncStationsProtocol() {
  const wrap = document.getElementById('stations-table-wrap');
  if (!wrap || !state.data) return;
  if (MapLatency.protoColumn() !== stationsProtoCol) { rerenderStations(); return; }
  if (!stationsProtoCol) return;
  const byId = new Map(state.data.stations.map(s => [s.id, s]));
  wrap.querySelectorAll('tr[data-sid]').forEach(tr => {
    const td = tr.querySelector('td.stn-proto');
    const s = byId.get(tr.dataset.sid);
    if (td && s) td.innerHTML = MapLatency.protoCellHtml(s, stationsColsNarrow);
  });
}

function rerenderStations() {
  const stations = tableStations();
  const wrap = document.getElementById('stations-table-wrap');
  // The table is replaced wholesale, and until #175 that took the keyboard's
  // place with it: pressing a row's button selects the station, the table
  // repaints, and the button that was pressed no longer exists — focus fell
  // to <body> and Tab started over from the top of the page. The row is found
  // again by its station, or, if the filter has just dropped it, focus lands
  // on the table's own scroll region so it at least stays where it was.
  const row = wrap && wrap.contains(document.activeElement)
    ? document.activeElement.closest('tr[data-sid]') : null;
  const sid = row ? row.dataset.sid : null;
  if (wrap) wrap.innerHTML = stationsTable(stations);
  if (sid) {
    const again = wrap.querySelector(`tr[data-sid="${CSS.escape(sid)}"] button`);
    (again || wrap).focus({ preventScroll: true });
  }
  const cnt = document.getElementById('st-count');
  if (cnt) cnt.textContent = stations.length;
  // Both halves of what the card's head and notes claim, repainted together:
  // the badge and the selected station. Deliberately not a re-render of the
  // card itself — see setStationsListOpen().
  refreshStationsListNote();
}

function selectStation(id) {
  // An armed link-budget end takes the row instead. The card says out loud that
  // it is waiting for a station and names the list it is waiting on, so a row
  // clicked while that is on screen is an answer to it — and answering it must
  // not also reload the editor form below and fly the map somewhere, which is
  // what selecting does. Nothing is armed unless somebody armed it, so the
  // ordinary row click is untouched.
  if (LinkBudget.takeStation(id)) return;
  if (state.selectedId === id) {
    // Toggle off: clear the highlight and close the editor card below.
    state.selectedId  = null;
    state.editorId    = null;
    state.editorDraft = {};
    state.editorMsg   = null;
    fetchEditorStamp(null);
    rerenderStations();
    rerenderStationEditorCard();
    // Its pin may go back into its bubble now it is not selected (map-cluster.js).
    MapCluster.soon();
    return;
  }
  // Select the row and load it into the editor card. A deep copy becomes the
  // draft so fields not exposed by the form (catchments, satcom, RM metadata)
  // survive a save.
  const s = state.data.stations.find(x => x.id === id);
  // What was pressed, before the table repaint replaces it — the station
  // card records it as the thing Escape hands focus back to (#175).
  const opener = document.activeElement;
  state.selectedId  = id;
  state.editorId    = id;
  state.editorDraft = JSON.parse(JSON.stringify(s || {}));
  state.editorMsg   = null;
  fetchEditorStamp(id);        // the version this edit starts from — see #B3
  rerenderStations();
  rerenderStationEditorCard();
  if (s) focusStationOnMap(s, opener);
}

// Pan the map above the table to a station and point at its pin. Called
// whenever a row is picked, so the list and the map stay talking about the same
// site.
//
// The station card follows the row as well (#175), and its leader is what
// points: the card's top edge to the pin, in gold (map-leader.js). No callout
// at any width — on a desktop the leader replaced it, and on a phone a balloon
// on a ~333 px map covers the map it is pointing at. The station goes in the
// middle of the map the card leaves open — the strip right of the card on a
// desktop, above the sheet on a phone (MapLeader.centreFor) — and the map
// stays where it is after that: widening or narrowing the card by its edge
// does not move it again.
//
// This is also the keyboard's way onto the map — the pins are canvas and have
// nothing to focus, the rows do: a row picked from the keyboard keeps focus
// (rerenderStations finds it again), paints the card in the map panel above,
// and closing the card returns to that row. `opener` is that row, handed down
// by selectStation because the table repaint has already replaced it by the
// time this runs.
function focusStationOnMap(s, opener = document.activeElement, { keepPane = false } = {}) {
  if (!state.map) return;
  showStationCard(s.id, { opener, keepPane });
  if (s.lat == null || s.lon == null) return;
  const zoom = Math.max(state.map.getZoom() || 0, MAP_STATION_ZOOM);
  state.map.setView(MapLeader.centreFor(L.latLng(s.lat, s.lon), zoom), zoom);
}

// "Zoom to station" — the station centred at the closest zoom the map has,
// wherever the map was. It used to fit a 50 km box of context round the
// station; a pick (focusStationOnMap) now lands close already, at
// MAP_STATION_ZOOM, one short of the twin, and the pill is pressed to see the
// station itself, so it goes all the way in. How far in is the base layers' to say — Leaflet's getMaxZoom() is the
// deepest zoom of the layers on the map: 17 on the topo base, 19 on the
// satellite, OpenStreetMap and dark ones — and from 17 in, with the station
// under the view, the map offers the station's digital twin (map-twin.js),
// which is where the imagery goes finer than the map's tiles.
function zoomToStation(id) {
  const s = state.data && state.data.stations.find(x => x.id === id);
  if (!state.map || !s || s.lat == null || s.lon == null) return;
  const max = state.map.getMaxZoom();
  // No base on at all leaves no layer to ask, and Leaflet answers Infinity.
  // Dead centre, card or no card: this is the move that hands the station to
  // its digital twin, and "on the station" is what it promises
  // (test/twinsite.mjs).
  state.map.setView([s.lat, s.lon], Number.isFinite(max) ? max : 19);
}

// Scroll a station's row into the middle of the table viewport, so a station
// arrived at from another tab isn't left somewhere in 1300 rows.
// In the side panel the table is in a pane that may be shut or showing
// something else, so that pane comes on screen first (dockReveal).
function scrollStationRowIntoView(id) {
  const wrap = document.getElementById('stations-table-wrap');
  if (!wrap) return;
  const row = [...wrap.querySelectorAll('tr[data-sid]')].find(tr => tr.dataset.sid === id);
  if (row) { dockReveal(row); row.scrollIntoView({ block: 'center' }); }
}

// Select a station and load it into the editor card, without touching the DOM.
// The filter driving the table is the same one driving the map, so a station
// the current filter excludes would be selected into a list it isn't in; in
// that case the filters are narrowed to the station's own name instead — the
// table then contains it, and the search box visibly says why the list changed.
// A station a matched repeater carries is already a row, so it counts as listed
// even though the filter never named it. A repeater listening to a match is on
// the map but not in the table, so it is narrowed to like any other.
// Returns true when the filters moved, so the caller knows the sidebar has to
// be re-rendered and not just the table.
function selectStationState(s) {
  state.selectedId  = s.id;
  state.editorId    = s.id;
  // The selection is the twin's second choice of station after the card
  // (map-twin.js): at close zoom, selecting the station under the view is a
  // hand-over, and at any zoom it is a reason to fetch its patch ahead.
  if (typeof MapTwin !== 'undefined') MapTwin.sync();
  // Same deep copy as selectStation: fields the form doesn't expose survive a save.
  state.editorDraft = JSON.parse(JSON.stringify(s));
  state.editorMsg   = null;
  fetchEditorStamp(s.id);
  // A map selection is what the table is listing, so a station asked for from
  // outside it has no row to be scrolled to. Adding it is the least destructive
  // answer — the picked set survives, and the count in the header says it grew.
  if (state.mapSelection.size) {
    if (!state.mapSelection.has(s.id)) {
      state.mapSelection.add(s.id);
      applyMapSelectionStyles();
      MapDraw.selectionChanged();
    }
    return false;
  }
  if (tableRelatedStations().some(x => x.id === s.id)) return false;
  // Being in the filter result is not enough: the table only draws the first
  // STATIONS_ROW_CAP of it, so an unfiltered list contains all 3,174 stations
  // and renders 500. A station past that has no row to select or scroll to, and
  // arriving from another tab to a table that visibly does not contain what you
  // asked for is the same failure as the filter excluding it — so it gets the
  // same answer.
  const at = filteredStations().findIndex(x => x.id === s.id);
  if (at >= 0 && (state.stationsShowAll || at < STATIONS_ROW_CAP)) return false;
  resetStationFilters();
  state.filters.searches = [newSearchRow(s.name)];
  return true;
}

// "Show in the list below ↓" from a map popup. The map and the list share this
// page, so there is no tab to switch to — the row is selected, scrolled to and
// loaded into the editor beneath the map the operator is already looking at.
function focusStation(id) {
  const s = state.data && state.data.stations.find(x => x.id === id);
  if (!s) return;
  if (selectStationState(s)) {
    renderMain();               // filters moved — the sidebar has to show it
  } else {
    rerenderStations();
    rerenderStationEditorCard();
  }
  scrollStationRowIntoView(id);
}

// The station details follow the station card. A station brought up on the
// map's card — a pin, a leg of a fanned stack, a phone's Details, the ⛰️ 3-D
// view, What is here, the twin — is loaded into the editor card as well, so
// the editor beside the map is about the station the map is pointing at
// without Station details being pressed first. It used to be the other way
// round: a pin click painted the card *without* selecting, on the grounds that
// reading about a station must not drag the editor along, and the editor went
// on talking about whatever had been selected before until the pill was found.
//
// A selection, less the rest of what a row pick does: the filters are never
// moved — a pin on the map is in them already, and resetting them to give a
// station past the row cap a row (selectStationState) would take every other
// pin off the map the click was made on — the map is not flown anywhere, and
// focus stays where it was. Its row lights up if the list draws one.
//
// The editor is not taken from somebody using it (editorHoldReason): with
// something in it not saved, it stays on what it is showing, the card says
// so, and Station details still loads the card's station on purpose. Nor is
// it taken by a link or by Back (route.js passes select: false) — a link is
// what somebody was looking at, not an edit.
//
// Returns true when it reloaded the editor, whose redraw repaints the card.
function editorFollowCard(s) {
  if (!s || state.selectedId === s.id || editorHoldReason()) return false;
  state.selectedId  = s.id;
  state.editorId    = s.id;
  // Same deep copy as selectStation: fields the form doesn't expose survive a save.
  state.editorDraft = JSON.parse(JSON.stringify(s));
  state.editorMsg   = null;
  fetchEditorStamp(s.id);
  rerenderStations();
  rerenderStationEditorCard();
  editorScrollIntoPane();
  return true;
}

// Why the editor will not follow the card, in words for the card's last line —
// or '' when it will. A save in flight; a pin being moved, whose numbers go
// into this form's boxes; a "+ New" or "+ Propose" form, which has nothing to
// come back to; and edits the card has gilded (editorUnsavedRefresh).
function editorHoldReason() {
  const cur = state.editorId && state.data
    ? state.data.stations.find(x => x.id === state.editorId) : null;
  const name = cur ? cur.name : 'the station you are adding';
  if (state.editorBusy) return `${name} while it saves`;
  if (typeof MapMovePin !== 'undefined' && MapMovePin.armed()) return `the pin you are moving for ${name}`;
  if (editorActive() && !state.editorId) {
    return `a ${state.editorDraft.proposed ? 'proposed' : 'new'} station that is not saved yet`;
  }
  const card = document.getElementById('stations-editor-card');
  return card && card.classList.contains('is-unsaved') ? `unsaved changes to ${name}` : '';
}

// Beside the map, with the side panel on its Stations pane, the pane scrolls
// to the editor that has just been loaded — the pane alone, never the page,
// so the map the click was made on does not move. Under the map (a tablet's
// width) nothing scrolls: there the editor is a page below the map, and
// Station details ↓ is the way down. A shut panel, another pane, or a phone's
// drawer is left as it is — what the side panel shows is not a pin click's to
// change.
function editorScrollIntoPane() {
  const card = document.getElementById('stations-editor-card');
  const pane = card && card.closest('#help-panel .dock-pane');
  if (!pane || pane.hidden || dockShowing() !== pane.dataset.dock) return;
  const pad = parseFloat(getComputedStyle(pane).paddingTop) || 0;
  const top = card.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - pad;
  pane.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

// The two cards' "Show in the list". The list opens first if it is shut, as a
// pick from it leaves it: a row in a shut list cannot be shown. From the
// station card the station is selected as well (focusStation). In the editor
// card it already is, and selecting it again would redraw the form over
// whatever is half-typed in it, so the row is only scrolled to — unless the
// filters have moved since and it has no row, when selecting is the only way
// to give it one.
function showStationInList(id, { editor = false } = {}) {
  if (!state.stationsListOpen) setStationsListOpen(true);
  const row = document.querySelector(`#stations-table-wrap tr[data-sid="${CSS.escape(id)}"]`);
  if (editor && row) scrollStationRowIntoView(id);
  else focusStation(id);
}

// Open the Stations tab focused on one station. Used by the Pass Ranges tables,
// where every row names a station the operator will want to look at in full.
function goToStation(id) {
  const s = state.data && state.data.stations.find(x => x.id === id);
  if (!s) return;
  selectStationState(s);
  switchTab('stations');        // renders the page, table and map included
  scrollStationRowIntoView(id);
  focusStationOnMap(s);
}

// ── The station card (#175) ──────────────────────────────────────────────────
// A card in the map's bottom-left corner carrying everything the callout used
// to: the ALERT ids, position, elevation, wind region, the repeater's lines,
// the ACMA threat count, and every action pill. The callout became a signpost
// when this arrived, and the two split the job — the callout said *which*
// station, the card everything about it. Then the signpost went too, on a
// desktop: a gold leader from the card's top edge to the pin says *which*
// without saying anything twice (map-leader.js). A phone keeps its callout,
// as the light answer to a tap before the sheet.
//
// Why a card and not a bigger callout: a callout is Leaflet's. Leaflet tears
// it down with the marker on every filter keystroke (refreshMapLayers rebuilds
// all ~3,174 pins), pans the map to fit it, and on a phone covers the map it
// is annotating. This is a plain element in .map-panel, like #acma-card: it
// outlives the markers, it moves the map only to uncover the pin it is about
// (MapLeader.reveal), it rides the
// full-screen panel for free, and on a phone it is a sheet across the bottom
// rather than a balloon over the middle. Bottom-right rather than the other
// cards' top-right, so the map's icon column and its flyouts — the tab's whole
// discoverability surface — stay clear, and so the attribution line stays
// readable under it.
//
// It is driven by state.stnCard, not by the popup and not by state.selectedId.
// Every selection path (focusStationOnMap) paints it, and it is followed the
// other way: a station brought up on it is loaded into the editor as well
// (editorFollowCard), unless the editor is holding something not saved, or
// the card came from a link. So it is the map's memory of what you were last
// looking at, which is exactly what the scroll from the map to the list and
// back was for — and the editor beside it is about the same station.
//
// #138's dialog rules, as #acma-card keeps them: role=dialog, labelled by its
// title, tabindex=-1, Escape closes it back to whatever opened it. Focus moves
// in only on an explicit open — the phone callout's Details pill — never on a
// paint: a pin click has no focus to protect, and a repaint after a save must
// not steal the cursor back out of the form.
//
// One card over the map at a time. #acma-card and #path-card occupied the same
// rectangle and until #175 neither closed the other — open both and the later
// sibling simply covered the first. Opening any of the map's cards closes the
// others, without handing focus around (refocus:false): a card nobody asked
// to close has no business moving the cursor. The radio path card has since
// left the map for the path tools (〽️), and with it this rule: it sits in a
// column of its own, and opening it takes nothing off the map.
//
// Closing it is a decision that holds: nothing passive brings it back. The
// repaint hooks (initMap, rerenderStationEditorCard) paint from
// state.stnCard.id, which closing nulls — so they paint nothing — and every
// show is a direct gesture: a pin click, a row, the Details pill. Clicking the
// dismissed station's own pin again reopens it, because a click is an ask.

// `opener` is what Escape and × hand focus back to. It defaults to whatever
// is focused now, and is passed in by the one caller for which "now" is too
// late — selectStation, which has re-rendered the table (and so destroyed the
// row that was pressed) before it gets here.
// The ground height under a station that has no surveyed one (#198), off the
// best model Geoscience Australia holds there. Kept out of elvis.js, which
// reaches no DOM, and written here on SLS.ask's terms: `data-mn-elvis` carries
// the point the placeholder was rendered for and is checked before writing, so
// an answer to the old question cannot land in a card that re-rendered for a
// different station while the request was in flight.
//
// It says "modelled", never plain metres. A surveyed mark and a model of the
// ground are different claims and the card must not let them read alike.
function elvisCardAsk(elId, s) {
  // Nothing to ask for where the file already carries a height — surveyed or
  // modelled. Since #198's backfill that is 3,170 of the 3,176, so this is the
  // ordinary case rather than the exception: opening a station card fires no
  // request at all. The live lookup remains for the handful with neither.
  if (!s || s.elevation_ahd != null || s.lat == null || s.lon == null) return;
  if (typeof Elvis === 'undefined') return;
  const want = `${s.lat},${s.lon}`;
  const put = (html, title) => {
    const el = document.getElementById(elId);
    if (!el || el.dataset.mnElvis !== want) return;
    el.innerHTML = html;
    if (title) el.setAttribute('title', title);
  };
  put('<span class="txt-muted small">asking Elvis…</span>', '');
  Elvis.at(s.lat, s.lon).then(r => {
    if (!r || !r.ok) { put('<span class="txt-muted small">not surveyed</span>', ''); return; }
    const res = r.resolution ? ` <span class="mn-pop-note">${esc(r.resolution)}</span>` : '';
    const title = ['Not surveyed — modelled from the best elevation data Geoscience Australia '
      + 'holds at this point, in AHD.',
      r.source ? `Source: ${r.source}.` : '',
      r.dataset ? `Dataset: ${r.dataset}.` : '',
      'A model of the ground, not a mark on it.'].filter(Boolean).join(' ');
    put(`${esc(r.height_m.toFixed(1))} m AHD <span class="mn-pop-note">modelled</span>${res}`, title);
  }, () => put('<span class="txt-muted small">not surveyed</span>', ''));
}

// `select: false` shows the station without the editor following it — a
// link, and Back and Forward through them (route.js). `keepPane: true` is a
// station pressed in a tool's own pane, which goes on to show it there
// (⏱️ Latency): the side panel stays on that tool.
function showStationCard(id, { takeFocus = false, opener = document.activeElement, select = true, keepPane = false } = {}) {
  const s = state.data && state.data.stations.find(x => x.id === id);
  if (!s) return;
  // Recorded BEFORE the cross-closes: closing a focused sibling first would
  // launder the opener into <body>. An opener inside the card itself — a
  // phone sheet following a tap while it holds focus — is no opener at all;
  // the one recorded when the card first opened still stands.
  const card = document.getElementById('stn-card');
  if (!(card && opener && card.contains(opener))) state.stnCard.opener = opener;
  if (state.acma.cardDeviceId) closeAcmaCard(false);
  MapHere.close();
  // A different station is shown, not edited: Edit is pressed for each.
  if (state.stnCard.id !== id) state.stnCard.editing = false;
  state.stnCard.id = id;
  // Beside the map the side panel becomes the station (#299): a pick brings
  // it up on 📍 Stations — a tool's work stays on the map, and its pane is a
  // press away. Not over the digital twin, whose pane is the twin's own
  // controls beside it (and whose station follows the card anyway). A link or
  // Back (select: false) changes no pane, and a shut panel stays shut: the
  // card is on the map then. Nor when the station was pressed in a tool's own
  // pane that shows it next (keepPane): that would hide what was asked for.
  if (select && !keepPane && stnCardDocked()) {
    const on = dockShowing();
    if (on && on !== 'stations' && !(on === 'twin' && dockToolLive('twin'))) setDockTab('stations', { instant: true });
  }
  // Looked at: to the head of the session's trail, which the pill in the
  // map's top row names and lists (station-trail.js).
  StationTrail.visit(id);
  // The editor follows it, and the editor's redraw paints the card; when the
  // editor stays where it is, the card is painted here.
  if (!(select && editorFollowCard(s))) repaintStnCard();
  // …and a step in the browser's history: back goes to what was up before it
  // (route.js, #211).
  if (typeof Route !== 'undefined') Route.stationShown(id);
  if (takeFocus) {
    const el = document.getElementById('stn-card');
    if (el) el.focus();
  }
  // The card is the map's memory of what you are looking at, and the twin's
  // first choice of station (map-twin.js): a card opened at close zoom is a
  // hand-over without a move.
  if (typeof MapTwin !== 'undefined') MapTwin.sync();
}

// Paint only — never moves focus *into* the card, and never touches the
// opener. A station that no longer exists (deleted) closes the card; one the
// filters have merely hidden from the map does not: this is the *current*
// station, not the filtered one, and "Show in the list below" on it is the
// way back to a list that contains it.
//
// A repaint replaces the card's markup, and some of the card's own pills
// cause one — "Show in the list below" re-renders the editor, the blast and
// move-pin pills repaint from their modes — so the pill that was pressed is
// destroyed under the keyboard. Focus that was inside the card is put back on
// the same control of the new markup (same position among the card's
// controls: the card is drawn from one template, so the order holds), or on
// the card itself if that position is gone. #138's rule: a control that
// vanishes under the keyboard hands focus somewhere sensible.
//
// The leader is redrawn last, for the card's new station and its new height.
function repaintStnCard() {
  const el = document.getElementById('stn-card');
  if (!el) return;                          // not the Stations tab
  const s = state.stnCard.id && state.data
    && state.data.stations.find(x => x.id === state.stnCard.id);
  // Repeaters listening goes back to its own place before the card's markup
  // is replaced, or it would go with it (syncStnDock brings it back in).
  stnParkSlots();
  if (!s) {
    state.stnCard.id = null; state.stnCard.editing = false; el.hidden = true; el.innerHTML = '';
    syncStnDock();
    StnCardView.closed();
    MapCluster.soon();
    MapLeader.sync();
    StationTrail.sync();
    MapLatency.follow(null);
    MapDirect.follow(null);
    MapViews.cardChanged();
    if (typeof Route !== 'undefined') Route.sync();
    return;
  }
  // The search box is a control too: a repaint while somebody types in it
  // (an editor redraw, a fill that repaints) puts them back where they were.
  // Not Repeaters listening's, which is put into the Radio tab after the paint
  // (syncStnDock) and keeps its own focus across the move.
  const controls = () => [...el.querySelectorAll('button, a[href], input, [tabindex]:not([tabindex="-1"])')]
    .filter(c => !c.closest('#stations-carriers-card'));
  const hadFocus = el.contains(document.activeElement);
  const at = hadFocus ? controls().indexOf(document.activeElement) : -1;
  el.hidden = false;
  // Where the card goes — the side panel or the map — before it is drawn, so
  // it is drawn for the place it is in (#299).
  syncStnDock({ paint: false });
  el.innerHTML = stnCardHtml(s);
  syncStnDock();
  // Each row one line, its long explanation folded behind a tap (card-rows.js)
  // — now, so focus goes back by the same count of controls, and then for
  // every section that fills in after its fetch.
  CardRows.watch(el);
  CardRows.enhance(el);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-labelledby', 'stn-card-title');
  el.tabIndex = -1;
  el.onkeydown = stnCardKey;
  // Which group is on show, and the word in the box (station-card-view.js) —
  // before focus goes back, so it does not go back to a control a tab hides.
  StnCardView.apply();
  if (hadFocus) {
    const c = controls()[at];
    (c && c.getClientRects().length ? c : el).focus({ preventScroll: true });
    if (c && c.matches('input.stn-cv-q')) { const n = c.value.length; try { c.setSelectionRange(n, n); } catch (_) {} }
  }
  // The wind region is answered whether or not the wind layer is drawn: the
  // first card that asks pays for the polygons, every one after is free, and
  // the line fills itself in when they land. Its own element id, so it can
  // never collide with a callout's; the fill checks data-mn-wind before it
  // writes (map-wind.js), and a repaint reproduces both.
  if (s.lat != null && s.lon != null) MapWind.askRegion(`mn-wind-card-${s.id}`, s.lat, s.lon);
  // And the SLS section, on the same terms and for the same reason: the first
  // card that asks pays for the 1.2 MB, every one after is free, and a station
  // the document does not carry fills with nothing.
  SLS.ask(`mn-sls-card-${s.id}`, s);
  stnCardOwnerAsk(`mn-owner-card-${s.id}`, s);
  elvisCardAsk(`mn-elvis-card-${s.id}`, s);
  // The site exposure section asks the State's map services, cached per
  // position for the session (site-exposure.js): a repaint asks nothing new.
  SiteExposure.ask(`mn-exposure-card-${s.id}`, s);
  // The land section, on the same terms (site-land.js).
  SiteLand.ask(`mn-land-card-${s.id}`, s);
  // …and the road and bridge beside it, on the same terms (site-roads.js).
  SiteRoads.ask(`mn-roads-card-${s.id}`, s);
  // …and the mobile signal there, on the same terms (site-mobile.js).
  SiteMobile.ask(`mn-mobile-card-${s.id}`, s);
  // …and what the open-data maps say about it (map-feeds.js): the biosecurity
  // zones now, the rest when the section is opened.
  MapFeeds.ask(`mn-feeds-card-${s.id}`, s);
  // …and the ACMA licences near it, out of a register copy read once (map-acma.js).
  if (typeof MapAcma !== 'undefined') MapAcma.cardAsk(`mn-lic-card-${s.id}`, s);
  // …and the councils' cameras near it, out of a list read once (map-cameras.js).
  MapCameras.ask(`mn-cams-card-${s.id}`, s);
  // …and the catchment above its gauge, from a 75 KB index read once.
  RiverCatchments.ask(`mn-catch-card-${s.id}`, s);
  // The logger's details, for an approved account, on the same terms.
  if (typeof StationLpu !== 'undefined') StationLpu.cardAsk(s);
  // The tasks still going here, for the people tasks are for (tasks.js, 0095).
  if (typeof Tasks !== 'undefined') Tasks.cardAsk(s);
  // The equipment register, for a signed-in editor, on the same terms.
  if (typeof PhotoReview !== 'undefined') PhotoReview.cardAsk(s);
  // …and its site features (site-features.js), kept per station for two
  // minutes, so a repaint asks nothing new.
  if (typeof SiteFeatures !== 'undefined') SiteFeatures.cardAsk(s);
  // …and its benchmarks, in Flood (station-benchmarks.js): the Bureau's and any
  // an editor entered for an editor, the Bureau's numbers for anybody else.
  if (typeof StationBenchmarks !== 'undefined') StationBenchmarks.cardAsk(s);
  // …and the ALERT2 slot table, once a page (tdma-slots.js).
  if (typeof TdmaSlots !== 'undefined') TdmaSlots.cardAsk(s);
  // And the station's history (station-history.js).
  if (typeof StationHistory !== 'undefined') StationHistory.cardAsk(s);
  // Its health (#218): one request for its readings, kept per station for a
  // few minutes, so a repaint asks nothing new (health-glance.js).
  HealthGlance.ask(s);
  // …and the river it stands on, for its neighbours' plots, once the rivers
  // around it are here (group-plots.js).
  if (typeof GroupPlots !== 'undefined') GroupPlots.cardAsk(s);
  // …and its carrier fingerprint, kept per station for ten minutes, the
  // server judging hourly (health-drift.js).
  if (typeof HealthDrift !== 'undefined') HealthDrift.cardAsk(s);
  // The card's station has its own pin, out of any bubble, for the leader to
  // end on (map-cluster.js).
  MapCluster.soon();
  MapLeader.sync();
  // The trail's pill says whether its station's card is up, and its name,
  // which a save may just have changed.
  StationTrail.sync();
  // ⏱️ Latency's pane is about the station on the card (map-latency.js).
  MapLatency.follow(s.id);
  // …and 🪜 Hops to base, while lit, goes with the card to its new station
  // (map-hops.js).
  if (typeof MapHops !== 'undefined') MapHops.follow(s.id);
  // …and the lines to the base stations that hear it direct are its own
  // (map-direct.js).
  MapDirect.follow(s.id);
  // …and its paths, lit under Tails and drawn dashed where Best path only
  // leaves them out (map-views.js).
  MapViews.cardChanged();
}

// Escape closes the card from anywhere inside it. On the card rather than on
// the document, for the reason acmaCardKey gives: it is the element that
// knows it is open.
function stnCardKey(e) {
  if (e.key === 'Escape') { e.stopPropagation(); closeStnCard(); }
}

// `refocus` is false when another card is closing this one on its way open —
// see the note above. Every zero-argument call is a person shutting it.
//
// Nothing happens on a tab that has no card: the ACMA card is shared by three
// tabs and closes this one on its way open, and on the two where this one
// does not exist there is nothing to close — the state is the map's memory
// of what was being looked at, and it has to survive a visit to the
// Workbench the way the link budget's endpoints do.
//
// Focus goes back to the opener when it is still on the page. Often it is
// not: a table row is re-rendered by the selection it made, and the phone
// callout's Details pill dies with the callout. Then it goes to the same
// station's row in the table, if the table has one — the place a keyboard
// selection came from — and failing that to the map itself, which Leaflet
// makes focusable and which is where the card was. Never to <body>: a
// dialog that closes there loses a keyboard user their place on the page.
// On a phone the card is a short sheet; ⌃ stretches it to nearly the map's
// whole height (styles.css, .is-tall) and ⌄ puts it back. Kept while the person
// moves from station to station, dropped when the card is closed.
function stnCardIsTall() {
  const el = document.getElementById('stn-card');
  return !!(el && el.classList.contains('is-tall'));
}
function stnCardToggleTall(btn) {
  const el = document.getElementById('stn-card');
  if (!el) return;
  const tall = el.classList.toggle('is-tall');
  if (btn) {
    btn.setAttribute('aria-expanded', String(tall));
    btn.setAttribute('aria-label', tall ? 'Shrink the station card' : 'Expand the station card to nearly full height');
    btn.title = tall ? 'Shrink the card back to its short size' : 'Stretch the card to nearly the whole map height';
    const g = btn.querySelector('span'); if (g) g.textContent = tall ? '⌄' : '⌃';
  }
  el.scrollTop = 0;
  if (typeof MapLeader !== 'undefined') MapLeader.sync();
}

function closeStnCard(refocus = true) {
  const el = document.getElementById('stn-card');
  if (!el) return;
  el.classList.remove('is-tall');
  const id = state.stnCard.id;
  state.stnCard.id = null;
  state.stnCard.editing = false;
  stnParkSlots();                           // Repeaters listening back where it lives
  el.hidden = true;
  el.innerHTML = '';
  syncStnDock();                            // the list back in the side panel, the label off the map
  StnCardView.closed();                     // no search marks left behind
  MapCluster.soon();                        // its pin may go back into its bubble
  MapLeader.sync();                         // and the leader goes with it
  StationTrail.sync();                      // whose pill now brings it back
  MapLatency.follow(null);                  // ⏱️ Latency's pane goes back to the stations in view
  MapDirect.follow(null);                   // and its lines to the bases that hear it direct go
  MapViews.cardChanged();                   // and its paths go back to how Views draws the rest
  // The address drops the station, in place: closing is not a step to go
  // back through (route.js).
  if (typeof Route !== 'undefined') Route.sync();
  const back = state.stnCard.opener;
  state.stnCard.opener = null;
  if (!refocus) return;
  const live = back && back !== document.body && document.contains(back)
    && typeof back.focus === 'function';
  // Tried in order until one takes: an opener can be on the page and still
  // refuse focus, and a refusal is silent. In full screen only what is on
  // screen counts — the map and the side panel beside it; a row under the map
  // or a header button is underneath it, invisible, and full screen's own Tab
  // walls exist to keep focus out of exactly there.
  const full = state.mapFullscreen ? document.querySelector('.map-panel.is-full') : null;
  const side = full ? document.getElementById('help-panel') : null;
  const row = id ? document.querySelector(`#stations-table-wrap tr[data-sid="${CSS.escape(id)}"] button`) : null;
  const candidates = [
    live ? back : null,
    row,
    document.getElementById('leaflet-map'),
  ].filter(t => t && (!full || full.contains(t) || (side && side.contains(t))));
  for (const t of candidates) {
    // The row may be in the side panel's Stations pane with another pane on
    // screen, or with the panel shut. It is then skipped, not revealed:
    // closing a card must never change the layout, and bringing the pane up
    // only to park focus in it reopened a panel the operator had just shut
    // for the map's sake, or swapped Help for the cards under them. A hidden
    // button refuses focus without a word anyway, so the map is the answer.
    if (t === row) {
      const pane = row.closest('#help-panel .dock-pane');
      if (pane && (pane.hidden || dockShowing() !== pane.dataset.dock)) continue;
    }
    t.focus({ preventScroll: true });
    if (document.activeElement === t) return;
  }
}

// ── One station, one place (#299) ────────────────────────────────────────────
// A picked station used to show in three places at once, each with buttons of
// its own: this card on the map, Repeaters listening and the Station details
// form in the side panel. Beside the map on a desktop it is now one: the side
// panel's 📍 Stations pane *becomes* the station. The card element itself is
// moved there — never drawn twice, so every module that fills a section by its
// id fills it wherever the card is — to the head of #stations-cards, and the
// station list folds away under it until ← All stations. Its header carries
// the name, its kind, when it was last heard and Edit; under that, a bar of
// the tools most often run on a station; then the tabs, Overview · Radio ·
// Flood · Site · Visits (station-card-view.js), Repeaters listening moved into
// Radio. The form shows only after Edit — or while it holds something not
// saved, which is never hidden from the person who typed it.
//
// The map keeps a small label by the pin (#stn-label): the name and when it
// was last heard, placed by MapLeader beside the pin it rings. A press on it
// brings the side panel up on the station.
//
// On a phone the side panel is a drawer and there is no room beside the map,
// so the card stays the sheet it is (owner, 27 Nov 2026); between the two — a
// tablet's width, the cards under the map — it stays on the map as well.
//
// And only while the side panel is open: shut, it is the map somebody wanted
// all of, and the card is on the map as it always was. Opened again, the
// station goes back into it (stnDockFollow, from renderDock).
function stnCardDocked() {
  return stationsSplitActive() && !isPhoneNav() && !!state.dockOpen
    && !!document.getElementById('stations-cards');
}

// The panel opened or shut, or the window crossed the fold: a card that is in
// the wrong place for it now is drawn again in the right one.
function stnDockFollow() {
  const el = document.getElementById('stn-card');
  if (!el || el.hidden || !state.stnCard.id) return;
  if (el.classList.contains('is-docked') !== stnCardDocked()) repaintStnCard();
}

// Put the card where stnCardDocked() says, and everything that follows from
// that. `paint: false` is the move alone, before the card's markup is drawn
// for the place it is in.
let stnHeardHooked = false;
function syncStnDock({ paint = true } = {}) {
  const el = document.getElementById('stn-card');
  if (!el) return;
  const cards = document.getElementById('stations-cards');
  const label = document.getElementById('stn-label');
  const s = state.stnCard.id && state.data && state.data.stations.find(x => x.id === state.stnCard.id);
  const docked = !!(s && !el.hidden && cards && stnCardDocked());
  if (docked) {
    if (cards.firstElementChild !== el) moveCardsKeepingFocus(el, cards, cards.firstElementChild);
  } else if (label && el.parentNode !== label.parentNode) {
    moveCardsKeepingFocus(el, label.parentNode, label);
  }
  const editing = docked && !!state.stnCard.editing;
  el.classList.toggle('is-docked', docked);
  el.classList.toggle('is-editing', editing);
  if (cards) {
    cards.classList.toggle('has-station', docked);
    cards.classList.toggle('shows-form', docked && (editing || !!editorHoldReason()));
  }
  if (!paint) return;
  // Repeaters listening, in the Radio tab — when it is about this station.
  const car = document.getElementById('stations-carriers-card');
  const slot = el.querySelector('.stn-cv-slot[data-slot="carriers"]');
  if (car && slot && docked && state.selectedId === s.id && car.parentNode !== slot) moveCardsKeepingFocus(car, slot);
  if (label) {
    const on = docked && s.lat != null && s.lon != null;
    label.hidden = !on;
    if (on) {
      label.innerHTML = stnLabelHtml(s);
      label.setAttribute('aria-label', `${s.name} — shown in the side panel. Press to bring it up.`);
      label.title = `${s.name}: its card is in the side panel — press to bring it up there`;
    } else label.innerHTML = '';
  }
  if (!stnHeardHooked && typeof HealthGlance !== 'undefined' && HealthGlance.onHeard) {
    stnHeardHooked = true;
    HealthGlance.onHeard(stnHeardChanged);
  }
  if (typeof MapLeader !== 'undefined') MapLeader.sync();
}

// When it was last heard lands after the card is drawn: the header's line and
// the label are written again in place.
function stnHeardChanged(id) {
  const sid = state.stnCard.id;
  if (!sid || (id != null && id !== sid)) return;
  const s = state.data && state.data.stations.find(x => x.id === sid);
  if (!s) return;
  const head = document.getElementById('stn-dock-heard');
  if (head) head.innerHTML = HealthGlance.heardHeadHtml(s);
  const label = document.getElementById('stn-label');
  if (label && !label.hidden) label.innerHTML = stnLabelHtml(s);
}

// Repeaters listening back to its own place among the cards — before the
// card's markup is replaced, which would take it too.
function stnParkSlots() {
  const el = document.getElementById('stn-card');
  const car = document.getElementById('stations-carriers-card');
  const cards = document.getElementById('stations-cards');
  if (el && car && cards && el.contains(car)) moveCardsKeepingFocus(car, cards, document.getElementById('blast-card'));
}

// The side panel's header for the station: ← All stations and Edit either
// side, the name, its kind and when it was last heard under them.
// "58204 - Boat Harbour (Rous River)": the station number leads its name in
// the card's title; a station with no number shows the name alone.
function stnCardTitleText(s) {
  return s.station_number ? `${s.station_number} - ${s.name}` : s.name;
}

// A small Copy pill beside a line of the card's header: one click puts the
// line's text (carried on the button) on the clipboard.
function stnDockCopyPill(text, what) {
  return `<button type="button" class="pill stn-dock-copy" data-copy="${esc(text)}"
      onclick="stnDockCopy(this, '${what}')"
      title="Copy the ${what} — ${esc(text)} — to the clipboard">Copy</button>`;
}
function stnDockCopy(btn, what) {
  const value = btn.getAttribute('data-copy') || '';
  copyToClipboard(value).then(ok => ok
    ? flashPill(btn, '', 'Copied', `Copied the ${what}: ${value}`)
    : flashPill(btn, '', 'Failed', `Could not copy the ${what} to the clipboard`));
}

function stnDockHeadHtml(s) {
  const editing = !!state.stnCard.editing;
  const kind = [
    ...s.roles.map(r => `<span class="mn-pop-pill" style="--pill:${ROLE_COLOR[r]}">${esc(r)}</span>`),
    proposedTagHtml(s),
    !s.proposed && s.station_type ? `<span class="stn-dock-type small">${esc(stationTypeLabel(s.station_type))}</span>` : '',
  ].join('');
  const heard = typeof HealthGlance !== 'undefined' ? HealthGlance.heardHeadHtml(s) : '';
  return `
    <div class="acma-card-head stn-dock-head">
      <button type="button" class="link-btn stn-dock-back" onclick="stnCardAllStations()"
              title="Back to the list of stations — this one is put down">← All stations</button>
      <span class="stn-dock-acts">
        <button type="button" class="pill stn-dock-add" onclick="stnCardAdd(true)"
                title="Propose a station: where one is meant to go, what kind it will be, and the year it is proposed for. This station is put down first."
                >+ Propose</button>
        <button type="button" class="pill stn-dock-add" onclick="stnCardAdd(false)"
                title="Add a station to the register. This station is put down first."
                >+ New</button>
        <button type="button" class="pill stn-dock-edit" aria-pressed="${editing}" onclick="stnCardEdit()"
                title="${editing ? 'Back to the station’s tabs — the form is put away' : 'Its station details: the form with everything on record about it, to change it'}"
                >${editing ? '✓ Done' : '✏️ Edit'}</button>
      </span>
      <div class="stn-dock-id">
        <span class="stn-dock-line">
          <strong id="stn-card-title">${esc(stnCardTitleText(s))}</strong>
          ${stnDockCopyPill(stnCardTitleText(s), 'name and number')}
        </span>
        ${stationLatLonText(s) ? `<span class="stn-dock-line stn-dock-pos">
          <span class="stn-dock-latlon">${esc(stationLatLonText(s))}</span>
          ${stnDockCopyPill(stationLatLonText(s), 'position')}
        </span>` : ''}
        <span class="stn-dock-kind">${kind}</span>
        <span class="stn-dock-heard small" id="stn-dock-heard">${heard}</span>
      </div>
    </div>`;
}

// The tools most often run on a station, under the header: each opens with
// this station already picked. More ▸ is the rest of 📻 Radio's list.
function stnToolBarHtml(s) {
  const id = escAttr(s.id);
  const located = s.lat != null && s.lon != null && isFinite(s.lat) && isFinite(s.lon);
  const ico = k => esc(((typeof Glyphs !== 'undefined' && Glyphs.RAIL[k]) || { emoji: '•' }).emoji);
  const b = (tool, icon, name, on, title) => `<button type="button" class="stn-dock-tool" data-tool="${tool}"
      onclick="${on}" title="${escAttr(title)}"><span class="stn-dock-toolic" aria-hidden="true">${icon}</span><span>${esc(name)}</span></button>`;
  const tools = [
    located && typeof MapBestRepeater !== 'undefined' && MapBestRepeater.openFor
      ? b('map-bestrep', ico('bestrep'), 'Best repeater', `MapBestRepeater.openFor('${id}')`,
        `Best repeater: which repeater would hear ${s.name} best, priced by fade margin the whole way to a base`) : '',
    located && typeof MapPolar !== 'undefined' && MapPolar.pickCentre
      ? b('map-polar', ico('coverage'), 'Radio coverage', `stnToolCoverage('${id}')`,
        `Radio coverage: how far round ${s.name} a radio there would be heard — set on this station, then Draw`) : '',
    located && typeof MapMultipath !== 'undefined' && MapMultipath.openFor
      ? b('map-multipath', ico('multipath'), 'Echoes', `stnToolEchoes('${id}')`,
        `Echoes: ${s.name}'s signal bouncing off the land on its way to the repeater or base that hears it, animated, with what it does to its packets`) : '',
    located && typeof MapDig !== 'undefined' && MapDig._station
      ? b('map-dig', ico('dig'), 'Before you dig', `MapDig._station('${id}')`,
        `Before you dig: the power lines, cables, pipes, property boundary and soil at ${s.name}`) : '',
    twinPillHtml(s)
      ? b('twin', ico('twin'), 'Digital twin', `DigitalTwin.openStation('${id}')`,
        `Digital twin: ${s.name}’s ground in 3-D, the station as built where it stands`) : '',
    b('radio', '▸', 'More', `setDockTab('radio')`,
      'More tools: radio links, a better site, repeater comparison and licences — the 📻 Radio list'),
  ].filter(Boolean);
  return `<nav class="stn-dock-tools" aria-label="Tools for this station" data-tour="station-tools">${tools.join('')}</nav>`;
}

// Radio coverage on this station: its centre set, its pane up.
function stnToolCoverage(id) {
  MapPolar.pickCentre(id);
  setDockTab('map-polar');
}

// Echoes from this station: its pane up, traced to its first hop.
function stnToolEchoes(id) {
  setDockTab('map-multipath');
  MapMultipath.openFor(id);
}

// Visits, at its head: the door into the station's inspection history.
function stnVisitsHtml(s) {
  if (!s.id || s.proposed || typeof StationInspections === 'undefined' || !StationInspections.openHistory) return '';
  return `<div class="acma-sect stn-card-visits">
      <button type="button" class="pill" onclick="StationInspections.openHistory('${escAttr(s.id)}')"
              title="Open the Inspection History tab on this station: every visit on the forms, and the older paper sheets"
              >${pillText('📋', 'Its inspection history', '→')}</button>
    </div>`;
}

// The form wanted on screen for the station the side panel is showing.
function stnFormWanted() {
  const el = document.getElementById('stn-card');
  if (!el || el.hidden || !el.classList.contains('is-docked') || state.stnCard.editing) return;
  if (!state.stnCard.id || state.editorId !== state.stnCard.id) return;
  state.stnCard.editing = true;
  repaintStnCard();
}

// The form put away, the tabs back — a tab or a tour asking for one of them
// (station-card-view.js).
function stnCardLeaveForm() {
  if (!state.stnCard.editing) return;
  state.stnCard.editing = false;
  repaintStnCard();
}

// Edit, and ✓ Done: the form is shown in the station's place, and put away.
function stnCardEdit() {
  const id = state.stnCard.id;
  if (!id) return;
  if (state.stnCard.editing) {
    state.stnCard.editing = false;
    repaintStnCard();
    const b = document.querySelector('#stn-card .stn-dock-edit');
    if (b) b.focus({ preventScroll: true });
    return;
  }
  editStationFromCard(id);
}

// + Propose and + New, on the station's own header: the list's two buttons
// fold away with the list, and a station somebody is looking at is the very
// moment they think of the one next to it. This station is put down — the
// list and the blank form come back in its place — unless the form is holding
// something not saved, which is never thrown away on a press here: the form is
// brought up instead, with the reason said.
function stnCardAdd(propose) {
  const held = editorHoldReason();
  if (held) {
    announce(`Not yet — the station details are holding ${held}. Save or undo that first.`);
    editorReveal(null);
    return;
  }
  closeStnCard(false);
  if (propose) editorPropose();
  else { editorNew(); editorReveal(); }
}

// ← All stations: the station put down — the card closed and, when nothing in
// the form is holding it, the selection cleared — and the list back, focus on
// the station's row in it.
function stnCardAllStations() {
  const id = state.stnCard.id;
  closeStnCard(false);
  if (id && state.selectedId === id && !editorHoldReason()) {
    state.selectedId  = null;
    state.editorId    = null;
    state.editorDraft = {};
    state.editorMsg   = null;
    rerenderStations();
    rerenderStationEditorCard();
  }
  const row = id && document.querySelector(`#stations-table-wrap tr[data-sid="${CSS.escape(id)}"] button`);
  const to = [row, document.getElementById('stations-list-toggle'), document.getElementById('leaflet-map')]
    .find(t => t && t.getClientRects().length);
  if (to) to.focus({ preventScroll: !row });
  if (row) scrollStationRowIntoView(id);
}

// The label on the map: its name, and when it was last heard.
function stnLabelHtml(s) {
  const heard = typeof HealthGlance !== 'undefined' ? HealthGlance.heardCellHtml(s) : '';
  return `<span class="stn-label-name">${esc(s.name)}</span>${heard ? `<span class="stn-label-heard">${heard}</span>` : ''}`;
}

// A press on the label: the side panel up on the station, focus in it.
function stnLabelPress() {
  if (dockShowing() !== 'stations') setDockTab('stations');
  const el = document.getElementById('stn-card');
  if (el && !el.hidden) {
    el.scrollIntoView({ block: 'nearest' });
    el.focus({ preventScroll: true });
  }
}

// The phone callout's "Details & actions" pill: the callout gives way to the
// card — a ~333 px map cannot carry a balloon and a sheet at once — and this
// is the one open that moves focus in, because it is the one a person asked
// for by name. The opener dies with the callout; closeStnCard's
// document.contains guard then leaves focus where it is rather than throwing
// it at a button that no longer exists.
//
// The sheet comes up over the bottom half of the map, which is often where the
// pin that was tapped is — so the map moves it up clear of the sheet, where
// the leader can reach it (MapLeader.reveal).
function stnCardFromPopup(id, e) {
  // Stopped, and not optionally. Leaflet decides whether a click happened
  // inside a popup by walking parentNode up from the event's target when the
  // click reaches the map's container — after this handler has run. Once the
  // callout is closed the button is detached and has no parents to walk, so
  // the click reads as a click on the empty map — which clears the repeater
  // focus the pin tap just set.
  if (e) L.DomEvent.stopPropagation(e);
  if (state.map) state.map.closePopup();
  showStationCard(id, { takeFocus: true });
  MapLeader.reveal();
}

// "Station details ↓": the first thing in the app that scrolls the *editor* into
// view. "Show in the list below" lands on the table row, which is right for a
// list; someone who pressed Edit wants the form, two cards further down, and
// was scrolling past the list to find it. Under the map (a tablet's width) out
// of full screen first — there is no "below" inside a fixed panel, and the
// scroll would happen invisibly behind it; beside it the form opens in the
// station's place in the side panel, which full screen keeps. focusStation() selects, and re-renders the whole tab when the
// filters had to move to include the station, so the editor is looked up a
// frame later, whichever way it was drawn.
function editStationFromCard(id) {
  // Beside the map the form is behind Edit (#299): this is that press — and
  // the side panel, opened for it if it was shut, is beside a full-screen map
  // too. Under the map (a tablet) there is no "below" inside a fixed panel.
  const beside = stationsSplitActive() && !isPhoneNav();
  if (beside && state.stnCard.id === id) state.stnCard.editing = true;
  if (!beside && state.mapFullscreen) toggleMapFullscreen(false);
  focusStation(id);
  requestAnimationFrame(() => {
    const card = document.getElementById('stations-editor-card');
    if (!card) return;
    dockReveal(card);
    // In the side panel the station's header stays in sight above the form,
    // with ✓ Done on it (#299).
    const top = state.stnCard.editing && stnCardDocked() && document.getElementById('stn-card');
    (top && !top.hidden ? top : card).scrollIntoView({ behavior: 'smooth', block: 'start' });
    // The first control that has a box: the Undo ahead of the fields is hidden until something changes.
    const first = [...card.querySelectorAll('input:not([disabled]):not([type="hidden"]), select, textarea, button')]
      .find(el => el.getClientRects().length);
    if (first) first.focus({ preventScroll: true });
  });
}

// "shown in the side panel →" (or "under the map ↓") on the card's footer —
// the map advertising the Repeaters listening card, rather than that card
// advertising itself.
function stnCardScrollToCarriers() {
  const el = document.getElementById('stations-carriers-card');
  const card = document.getElementById('stn-card');
  if (el && card && card.contains(el)) {
    // In the side panel it is in the card's own Radio tab.
    StnCardView.go('radio');
    dockReveal(card);
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (state.mapFullscreen) toggleMapFullscreen(false);
  if (el) { dockReveal(el); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
}

// Where the Stations cards are, in words and as an arrow, for the copy on the
// map that points at them — the station card's footer and the callout's pills.
// (The radio path card was a third until it moved in among the cards.) "Under
// the map ↓" was true of every screen until the cards moved beside it, and a
// pointer in the wrong direction is worse than none.
function stationsCardsWhere() {
  return stationsSplitActive() ? 'in the side panel' : 'under the map';
}

function stationsCardsArrow() {
  return stationsSplitActive() ? '→' : '↓';
}

// The band a proposed station's card opens with (0039): that it is proposed
// and not built, what it is proposed as and for when, and that it has no
// number yet. A note rather than rows, because it qualifies everything under
// it — a position, a wind region and a flood velocity are all about where a
// station would be, not where one is.
function stnCardProposalHtml(s) {
  if (!s || !s.proposed) return '';
  const type = stationTypeLabel(s.station_type);
  const what = type ? `${/^[AEIOU]/.test(type) ? 'An' : 'A'} ${type.charAt(0).toLowerCase()}${type.slice(1)}` : 'A station';
  return `
    <div class="acma-sect stn-card-proposed" role="note" aria-label="Proposed station">
      <p class="stn-card-proposed-head"><span class="proposed-tag">Proposed</span>
        <strong>Not yet established</strong></p>
      <p class="small stn-card-proposed-line">${esc(what)}, proposed${s.proposed_year
        ? ` for <strong>${esc(String(s.proposed_year))}</strong>` : ''}.${s.station_number
        ? ' An administrator establishes it in the editor.'
        : ' It has no station number until it is established — an administrator does that in the editor.'}</p>
    </div>`;
}

// The band a decommissioned station's card opens with (0125): that it is out
// of service, since when where that is known, and that what it recorded is
// still here. Greyed, as its pin and its list row are.
function stnCardDecommissionedHtml(s) {
  if (!s || !s.decommissioned) return '';
  return `
    <div class="acma-sect stn-card-decom" role="note" aria-label="Decommissioned station">
      <p class="stn-card-proposed-head">${decommissionedTagHtml(s, { short: true })}
        <strong>Out of service${s.decommissioned_year ? ` since ${esc(String(s.decommissioned_year))}` : ''}</strong></p>
      <p class="small stn-card-proposed-line">Its readings, photos, inspections and history are kept. Flood-Net does not
        expect to hear from it and routes no radio path through it. An editor brings it back by unticking
        <em>Decommissioned</em>.</p>
    </div>`;
}

// Who owns a station, as one answer — the station card's top row, the station
// editor and the Station Health tab all read it. The Bureau's Service Level
// Specification's "Station owner" (sls.js) is the word on it wherever it
// names one — it does for 3,253 of the 4,873 — and the owner recorded on the
// station (0030) answers only where it does not: a station the SLS does not
// list, such as one commissioned since, or a proposal. Four stations carry
// their own, two of them stations the SLS names the same owner for. The
// card's SLS section still quotes the document word for word; this is the one
// line to read at a glance.
//
// Until the SLS file is on hand, a station's own owner is the answer for now
// (stnCardOwnerAsk asks again once it lands); one with none waits for it.
//
// A joint owner is split into its parties — "Bureau/Seqwater" is Seqwater's
// station as much as the Bureau's, and Station Health's owner filter finds it
// under either — and the documents' two spellings of one party are made one:
// the QLD SLS writes "Bureau", the NSW one "Bureau of Meteorology". Nothing
// else is renamed. Returns { name, parties, from: 'station'|'sls', src }, or
// null: nobody on record, or the SLS file not on hand yet (SLS.loaded() tells
// those two apart).
const OWNER_PARTY_ALIAS = { 'Bureau': 'Bureau of Meteorology' };
const stationOwnerMemo = new Map();
function stationOwnerParse(raw, from, src) {
  const k = `${from}|${src}|${raw}`;
  if (!stationOwnerMemo.has(k)) {
    const tidy = p => {
      const t = String(p).replace(/\s+/g, ' ').replace(/(\S)\(/g, '$1 (').replace(/[\s\-–]+$/, '').trim();
      return OWNER_PARTY_ALIAS[t] || t;
    };
    const parties = [...new Set(String(raw).split(/\s*[/,]\s*/).map(tidy).filter(Boolean))];
    stationOwnerMemo.set(k, parties.length ? { name: parties.join(' / '), parties, from, src } : null);
  }
  return stationOwnerMemo.get(k);
}
function stationOwner(s) {
  if (!s) return null;
  const loc = typeof SLS !== 'undefined' && SLS.loaded() ? SLS.forStation(s) : null;
  if (loc && loc.owner) {
    return stationOwnerParse(loc.owner, 'sls', `the Bureau's ${loc.jurisdiction ? loc.jurisdiction + ' ' : ''}Service Level Specification`);
  }
  return s.owner && String(s.owner).trim() ? stationOwnerParse(s.owner, 'station', 'recorded on the station') : null;
}

// The card's Owner row, which is always there: an owner, where it came from,
// or that none is recorded — said as "Not recorded", never "unknown", which
// would read as a claim about the station rather than about the records.
// Until the SLS file is on hand a station with no owner of its own cannot be
// told apart from one with none anywhere; stnCardOwnerAsk fills it in. Each
// party carries its logo beside its name (owner-logos.js); one with none
// there is its name alone.
function stnCardOwnerHtml(s) {
  const o = stationOwner(s);
  const named = o && o.parties.map(p => OwnerLogos.partyHtml(p)).join(' / ');
  if (o && o.from === 'station') return named;
  if (o) {
    return `<span title="${esc(`From ${o.src}. Where the SLS names an owner, that is the owner.`)}">${named}
      <span class="mn-pop-note">per SLS</span></span>`;
  }
  if (typeof SLS !== 'undefined' && !SLS.loaded() && !stnCardOwnerFailed) {
    return '<span class="txt-muted">checking the records…</span>';
  }
  return `<span class="txt-muted" title="${esc('No owner is recorded for this station — not on the station in the database'
    + (stnCardOwnerFailed ? ', and the Bureau’s Service Level Specification could not be loaded to check it.'
                          : ', nor in the Bureau’s Service Level Specification.')
    + ' An editor can add one in the station editor.')}">Not recorded</span>`;
}
let stnCardOwnerFailed = false;
// The row's half of SLS.ask, on its terms: data-mn-owner carries the station
// the placeholder was painted for, checked before writing. A station with an
// owner of its own asks too, since the SLS's word, once it lands, is first.
function stnCardOwnerAsk(elId, s) {
  if (typeof SLS === 'undefined' || SLS.loaded()) return;
  const fill = () => {
    const el = document.getElementById(elId);
    if (el && el.dataset.mnOwner === String(s.id)) el.innerHTML = stnCardOwnerHtml(s);
  };
  SLS.ensureData().then(fill, () => { stnCardOwnerFailed = true; fill(); });
}

// The card's body: every section, grouped by the question it answers, handed
// to StnCardView (station-card-view.js), which lays the groups out as tabs or
// as a list with pages, and searches them. acmaCardRow draws the label/value
// rows, so the two cards that share a dress share a grammar. Networks are
// looked up by id, the way the table shows them (stations carry
// radio_network_ids, not a name).
//
// Every section keeps the id its module fills after its fetch, whichever
// group it is in and whether or not that group is on show — a hidden group is
// filled like a shown one, so a tab opens on what is already there.
function stnCardHtml(s) {
  const idTypes  = stationAlertIdTypes(s);
  const located  = s.lat != null && s.lon != null;
  const wind     = located ? MapWind.regionState(s.lat, s.lon) : null;
  const windId   = `mn-wind-card-${s.id}`;
  const elvisId  = `mn-elvis-card-${s.id}`;
  const sls      = SLS.state(s);
  const slsId    = `mn-sls-card-${s.id}`;
  const expId    = `mn-exposure-card-${s.id}`;
  const landId   = `mn-land-card-${s.id}`;
  const roadsId  = `mn-roads-card-${s.id}`;
  const mobileId = `mn-mobile-card-${s.id}`;
  const feedsId  = `mn-feeds-card-${s.id}`;
  const camsId   = `mn-cams-card-${s.id}`;
  const ownerId  = `mn-owner-card-${s.id}`;
  const nets     = (s.radio_network_ids || []).map(id => netName(id)).filter(Boolean).join(', ');
  const isRpt    = s.roles.includes('repeater');
  const passing  = isRpt ? repeaterPassingCount(s) : null;
  const carriers = stationAlertIds(s).length ? findRepeaterMatches(s) : [];
  const selected = state.selectedId === s.id;
  const acts     = stationActionGroups(s);
  const nCarried = carriers.length ? `${carriers.length} repeater${carriers.length === 1 ? '' : 's'}` : '';
  // In the side panel beside the map, not on it (#299): its own header and
  // the tool bar, Repeaters listening in Radio, its visits in Visits.
  const docked   = stnCardDocked();

  const head = docked ? stnDockHeadHtml(s) : `
    <div class="acma-card-head">
      <span>
        <strong id="stn-card-title">${esc(stnCardTitleText(s))}</strong><br>
        ${s.roles.map(r => `<span class="mn-pop-pill" style="--pill:${ROLE_COLOR[r]}">${esc(r)}</span>`).join('')}${proposedTagHtml(s)}
      </span>
      <span class="stn-card-head-btns">
        <button type="button" class="stn-card-expand" onclick="stnCardToggleTall(this)"
                aria-expanded="${stnCardIsTall()}" aria-label="${stnCardIsTall() ? 'Shrink the station card' : 'Expand the station card to nearly full height'}"
                title="${stnCardIsTall() ? 'Shrink the card back to its short size' : 'Stretch the card to nearly the whole map height'}"><span aria-hidden="true">${stnCardIsTall() ? '⌄' : '⌃'}</span></button>
        <button type="button" onclick="closeStnCard()"
                aria-label="Close the station card"><span aria-hidden="true">×</span></button>
      </span>
    </div>`;

  // Who owns it, first and always — "Not recorded" where nobody is on record
  // (stnCardOwnerHtml); the SLS section in Flood quotes the document's own
  // "Station owner" row word for word. Then its number and kind, which tell
  // two stations of one name apart, and which the search box finds.
  const about = `
    <div class="acma-sect">
      <div class="acma-row" data-tour="card-owner"><span>Owner</span><span id="${escAttr(ownerId)}"
          data-mn-owner="${escAttr(String(s.id))}">${stnCardOwnerHtml(s)}</span></div>
      ${acmaCardRow('Stn #', s.station_number ? esc(s.station_number)
        : s.proposed ? '<span class="txt-muted">none yet — proposed</span>' : null)}
      ${!s.proposed && s.station_type ? acmaCardRow('Type', esc(stationTypeLabel(s.station_type))) : ''}
      ${s.antenna_height_m != null ? acmaCardRow(termHtml('Antenna', ANTENNA_HEIGHT_MEANS),
          `${esc(String(s.antenna_height_m))} m above ground`) : ''}
    </div>`;

  // Its health (#218): when it was last heard, its battery's night lows and
  // what is wrong with it, each a door into the Station Health tab on this
  // station; filled by HealthGlance.ask (health-glance.js). Nothing for a
  // proposed station, which has nothing to have heard. Then the tasks still
  // going here (0095, tasks.js) — what is wrong with it, then what is being
  // done about it: for the people tasks are for, and nothing for anybody else.
  const health = `${HealthGlance.cardHtml(s)}${typeof Tasks !== 'undefined' ? Tasks.cardHtml(s) : ''}`;

  // The river: the flood classes, crossing and gauge survey
  // recorded on the station (0031, river-details.js), the cameras on the same
  // water (map-cameras.js, nothing at all for most stations), the catchment
  // above the gauge (river-catchments.js), the modelled AEP levels (0033), and
  // what the Bureau's Service Level Specification says (#180) — its own
  // section, a different document talking, filled by SLS.ask; two for the 47
  // on the state border, none for the 1,620 it does not carry.
  const flood = `
    ${RiverDetails.cardHtml(s)}
    ${RiverDetails.historyCardHtml(s)}
    ${/* The benchmarks its gauge is levelled from (station-benchmarks.js): the
         Bureau's (0101) and any an editor entered (0110), under the flood
         history; an editor is offered Add at a station with a river gauge. */
      typeof StationBenchmarks !== 'undefined'
        ? StationBenchmarks.cardHtml(s, { offerAdd: RiverDetails.has(s) || RiverDetails.hasHistory(s) }) : ''}
    ${located ? `<div class="acma-sect stn-card-cams-sect" id="${escAttr(camsId)}"
         data-mn-cams="${escAttr(MapCameras.key(s))}">${MapCameras.html(s)}</div>` : ''}
    ${RiverCatchments.cardHtml(s)}
    ${RiverDetails.aepCardHtml(s)}
    <div class="acma-sect" id="${escAttr(slsId)}"
         data-mn-sls="${escAttr(s.station_number || '')}">${sls.html}</div>`;

  // How it talks: its networks, what a repeater passes and how long it holds
  // a burst, the repeaters that carry it, its ALERT addresses, every RX/TX
  // pair it has (0033, frequencies.js — then what it is assumed to transmit
  // on, and the channels the base stations heard it on), its carrier
  // fingerprint (#217, health-drift.js) and a repeater's ACMA licences — and
  // before all of it, the two-line summary of its best link and what was
  // heard (frequencies.js), which stays hidden until it has something to say.
  const radioRows = [
    Frequencies.summaryHtml(s),
    acmaCardRow('Networks', nets ? esc(nets) : null),
    passing != null ? acmaCardRow('Passing', String(passing)) : '',
    isRpt && s.repeater && s.repeater.delay_ms != null ? acmaCardRow('Repeater delay', `${esc(s.repeater.delay_ms)} ms`) : '',
    nCarried ? acmaCardRow('Carried by', nCarried) : '',
    idTypes.length ? `<div class="stn-card-ids"><span class="small txt-muted">AlertID</span><br>${idTypes.map(t =>
      `<span class="mn-pop-line mn-pop-indent">${esc(t.id)}${t.types.length ? ' — ' + esc(t.types.join(' / ')) : ''}</span>`).join('<br>')}</div>` : '',
    Frequencies.cardHtml(s),
    // Its ALERT2 ID and its time slots on file (tdma-slots.js, 0120).
    typeof TdmaSlots !== 'undefined' ? TdmaSlots.cardHtml(s) : '',
    typeof HealthDrift !== 'undefined' ? HealthDrift.cardHtml(s) : '',
    acmaRepeaterPopupExtra(s),
  ].join('');
  const radio = radioRows.trim() ? `<div class="acma-sect stn-card-radio">${radioRows}</div>` : '';

  // Where it is and what is there: the position and the height — a modelled
  // height and a surveyed one are different claims, and the card must not let
  // them read alike (#198); elevation_source carries the provenance for the
  // 2,330 filled from Elvis, and Elvis is asked (elvisCardAsk) only where
  // there is no figure at all — the wind region and the flood's velocity, then the land it stands
  // on (site-land.js), the road and bridge and who manages them
  // (site-roads.js), the mobile signal (site-mobile.js), what the water and
  // the ground are likely to do to what is built there (site-exposure.js),
  // and, for signed-in editors, its ancillary features (0061). (Its benchmarks
  // are in Flood, under the flood history.)
  const where = [
    acmaCardRow('Position', located ? esc(stationLatLonText(s)) : null),
    acmaCardRow('Elevation', s.elevation_ahd == null ? null
      : s.elevation_source
        ? `<span title="${escAttr(`${s.elevation_source}. A model of the ground, not a mark on it.`)}"
            >${esc(s.elevation_ahd)} m AHD <span class="mn-pop-note">modelled</span></span>`
        : `${esc(s.elevation_ahd)} m AHD`),
    s.elevation_ahd == null && located ? `<div class="acma-row"><span>Elevation</span><span
        id="${escAttr(elvisId)}" data-mn-elvis="${escAttr(`${s.lat},${s.lon}`)}"
        >&nbsp;</span></div>` : '',
    wind ? `<div class="acma-row"><span>Wind region</span><span><span id="${escAttr(windId)}"
        data-mn-wind="${escAttr(`${s.lat},${s.lon}`)}"
        title="${escAttr(wind.title)}">${esc(wind.text)}</span> <span class="mn-pop-note">indicative</span><span
        class="cr-pic" id="${escAttr(windId)}-scale">${MapWind.scaleHtml(wind.region)}</span></span></div>` : '',
    // The other load on a site's structures, beside the wind: the peak flood
    // velocity flood-velocity.js estimates from the station's AEP levels,
    // flagged indicative the same way; its workings are in Flood, under the
    // Flood levels section. Empty for a station neither AEP sheet names.
    RiverDetails.velocityRowHtml(s),
  ].join('');
  const site = `
    ${where.trim() ? `<div class="acma-sect stn-card-where"><span class="small txt-muted stn-card-rhs-head">Where it is</span>${where}</div>` : ''}
    ${located ? `<div class="acma-sect" id="${escAttr(landId)}"
         data-mn-land="${escAttr(SiteLand.key(s))}">${SiteLand.html(s)}</div>` : ''}
    ${located ? `<div class="acma-sect" id="${escAttr(roadsId)}"
         data-mn-roads="${escAttr(SiteRoads.key(s))}">${SiteRoads.html(s)}</div>` : ''}
    ${located ? `<div class="acma-sect" id="${escAttr(mobileId)}"
         data-mn-mobile="${escAttr(SiteMobile.key(s))}">${SiteMobile.html(s)}</div>` : ''}
    ${located ? `<div class="acma-sect" id="${escAttr(expId)}"
         data-mn-exposure="${escAttr(SiteExposure.key(s))}">${SiteExposure.html(s)}</div>` : ''}
    ${located ? `<div class="acma-sect" id="${escAttr(feedsId)}"
         data-mn-feeds="${escAttr(MapFeeds.key(s))}">${MapFeeds.html(s)}</div>` : ''}
    ${typeof SiteFeatures !== 'undefined' ? SiteFeatures.cardHtml(s) : ''}`;

  // What is fitted and who changed it, each for the accounts it is for and
  // nothing for anybody else: the logger (0090, station-lpu.js), the
  // equipment register (0036, photo-review.js) and the history with Restore
  // (0056, station-history.js).
  const kit = [
    docked ? stnVisitsHtml(s) : '',
    typeof StationLpu !== 'undefined' ? StationLpu.cardHtml(s) : '',
    typeof PhotoReview !== 'undefined' ? PhotoReview.cardHtml(s) : '',
    typeof StationHistory !== 'undefined' ? StationHistory.cardHtml(s) : '',
  ].join('');

  // Every action the station offers, Station details first, in their groups —
  // each its own headed list with a rule between (stationActionGroups).
  // role=group with a name on each, and the name is also the group's visible
  // heading — styles.css draws it from the aria-label, so the two cannot
  // disagree. Each group lays its pills out as a two-column list (.pill-list),
  // which is why the pills' labels are pillText spans.
  const act = acts.length ? `
    <div class="acma-sect stn-card-actions">
      ${acts.map(g =>
        `<div class="pill-row pill-list stn-card-group" role="group" aria-label="${escAttr(g.label)}" data-tour="card-${escAttr(g.label.toLowerCase().replace(/[^a-z0-9]+/g, '-'))}">
        ${g.pills.join('\n        ')}
      </div>`).join('\n      ')}
    </div>` : '';

  // Each group's line, on Overview's rows and the list's: what is in it, from
  // the station's own record — nothing here waits for a fetch.
  const types = [...new Set(idTypes.flatMap(t => t.types))];
  const classes = RiverDetails.floodClassesText ? RiverDetails.floodClassesText(s) : '';
  const nActs = acts.reduce((n, g) => n + g.pills.length, 0);
  const lines = {
    data:  types.length ? types.join(' · ') : 'Its readings, and the river and rain around it',
    flood: classes ? `Flood classes ${classes}` : 'Flood classes, the warning service and flood levels',
    radio: idTypes.length ? `AlertID${idTypes.length === 1 ? '' : 's'} ${idTypes.map(t => t.id).join(' · ')}${nCarried ? ` · carried by ${nCarried}` : ''}`
      : 'Its frequencies and carrier fingerprint',
    site:  located ? `${stationLatLonText(s)}${s.elevation_ahd != null ? ` · ${s.elevation_ahd} m AHD` : ''} · land, road, mobile`
      : 'No position on record',
    kit:   'Its logger, equipment and changes',
    act:   `${nActs} — edit, find, copy, drive to and see it`,
  };

  // The everyday three along the foot, beside All actions: what this station
  // can have of them.
  const dirUrl = stationDirectionsUrl(s, appleDevice());
  const dock = [
    typeof ArroData !== 'undefined' && ArroData.fieldOpenStation
      ? `<button type="button" class="stn-cv-dockbtn" onclick="fieldDataFromCard('${escAttr(s.id)}')"
           title="Open Charts › Field Data on this station"><span class="stn-cv-dockic" aria-hidden="true">🌡️</span><span>Field data</span></button>` : '',
    located
      ? `<button type="button" class="stn-cv-dockbtn" onclick="zoomToStation('${escAttr(s.id)}')"
           title="Zoom the map all the way in on this station"><span class="stn-cv-dockic" aria-hidden="true">🔍</span><span>Zoom to it</span></button>` : '',
    dirUrl
      ? `<a class="stn-cv-dockbtn" href="${esc(dirUrl)}" target="_blank" rel="noopener"
           title="Driving directions to this location from wherever you are"><span class="stn-cv-dockic" aria-hidden="true">🚗</span><span>Directions</span></a>` : '',
  ].filter(Boolean);

  const note = `
    <p class="small acma-card-note">
      ${carriers.length ? `Carried by ${nCarried}${selected
        ? ` — <button type="button" class="link-btn" onclick="stnCardScrollToCarriers()">shown ${docked ? 'under Radio' : `${stationsCardsWhere()} ${stationsCardsArrow()}`}</button>` : ''}. ` : ''}
      ${typeof MapHops !== 'undefined' ? MapHops.cardNoteHtml(s) : ''}
      ${stnCardEditorNote(selected, docked)}
    </p>`;

  return StnCardView.frame(s, {
    head,
    docked,
    bar: docked ? stnToolBarHtml(s) : '',
    // A proposed station says so before anything else on its card (0039):
    // nothing in it is about a station on the ground yet. On every tab.
    proposal: stnCardProposalHtml(s) + stnCardDecommissionedHtml(s),
    // 📻 Radio: a repeater's stations it repeats, range by range
    // (repeater-passes.js), then ends with the ACMA licences near the
    // station (map-acma.js).
    groups: { about, health, data: stnCardDataHtml(s), flood,
      radio: `${radio}${typeof RepeaterPasses !== 'undefined' ? RepeaterPasses.cardHtml(s) : ''}${docked ? '<div class="stn-cv-slot" data-slot="carriers"></div>' : ''}${typeof MapAcma !== 'undefined' ? MapAcma.cardHtml(s) : ''}`, site, kit, act },
    lines, dock, note,
  });
}

// The card's last line: whether the station details are on this station too.
// They are after a pin click (editorFollowCard); when they are not, it says
// why — the editor is holding something not saved, or the card came from a
// link — and what Station details does about it.
function stnCardEditorNote(selected, docked = false) {
  if (docked) {
    if (selected) return 'Edit, at the top, opens its station details.';
    const held = editorHoldReason();
    return held ? `The station details under this are holding ${esc(held)} — finish that first, or Edit loads this station there and drops it.`
      : 'Edit, at the top, loads it into the station details.';
  }
  const where = stationsCardsWhere();
  const go = `<em>Station details ${stationsCardsArrow()}</em>`;
  if (selected) return `In the station details ${where} as well — ${go} goes to them.`;
  const held = editorHoldReason();
  if (held) {
    return `Not loaded in the station details ${where} — they are holding ${esc(held)}.
      Finish that first, or ${go} loads this station there and drops it.`;
  }
  return `Not loaded in the station details ${where} — ${go} loads it.`;
}

// True when the editor card should show a form (an existing station is selected
// or a new one is being created), rather than the placeholder prompt.
function editorActive() {
  return state.editorDraft && Object.keys(state.editorDraft).length > 0;
}

function renderStationEditorCard() {
  if (!editorActive()) {
    return `
      <div class="panel-header"><h3>Station details</h3></div>
      <p class="small st-note-pad">
        Select a station in the list above, or click its pin on the map, to
        view and edit it; click <em>+ Propose</em> to propose one, or
        <em>+ New</em> to add one.
      </p>`;
  }
  // Existing station → render from the live record; new station → from the draft.
  const s = state.editorId
    ? (state.data.stations.find(x => x.id === state.editorId) || state.editorDraft)
    : state.editorDraft;
  return editorForm(s);
}

// What a freshly drawn editor card is filled with once it is on the page.
// Called by both ways the card is drawn — rerenderStationEditorCard() below, and
// the whole Stations tab's render, which draws it inline (renderStationsHtml) —
// so a station selected by a path that redraws the tab (back to the tab with a
// station selected, focusStation moving the filters to a station they had left
// out, goToStation) is filled like a row click, not left with empty sparklines.
function stationEditorCardDrawn() {
  if (!document.getElementById('stations-editor-card')) return;
  // The logger's boxes get back what a refused save of theirs left in them
  // (station-lpu.js), before the gilt is worked out.
  if (typeof StationLpu !== 'undefined') StationLpu.applyDrafts();
  // A fresh card is the saved station: no gilt, and teal again.
  editorUnsavedRefresh();
  // The slots this station's relayed ALERT2 address has actually been heard on
  // (#172). A background fill, like the editor stamp: it reads the readings
  // rather than the registry, so it cannot come out of state.data.
  editorRefreshA2Seen();
  // …and each sensor row's last seven days (sensor-sparks.js), for the same
  // reason: they are readings, read in the background.
  if (typeof SensorSparks !== 'undefined') SensorSparks.fill();
}

function rerenderStationEditorCard() {
  const el = document.getElementById('stations-editor-card');
  if (el) el.innerHTML = renderStationEditorCard();
  if (el) stationEditorCardDrawn();
  // The card below the table follows the same selection, so every caller that
  // reloads the editor reloads it too — there is no path that changes the
  // selected station without going through here.
  rerenderStationCarriersCard();
  // And the card on the map, if it is showing: a save or a rename lands on it
  // as well as on the form (#175). A paint — it never takes focus, and a card
  // that was closed stays closed (its id is null, so this paints nothing).
  repaintStnCard();
}

// ── Repeaters listening to the selected station ──────────────────────────────
// The mirror image of the repeater editor's "ALERT IDs in range → stations"
// list: with a station selected, this says which repeaters have a pass range
// open to *its* addresses — the hop its data actually takes out of the field,
// and the list to check when a station stops arriving.
//
// It reads findRepeaterMatches/passRangeCoversId, the same pair the map links,
// the "via pass range" badge and the Pass Ranges tab all read, so the four
// never disagree about who carries whom.

// The station the panel is about, or null: the selected row, and only when it
// is a station that actually exists. A half-filled "+ New" draft has no id to
// match a pass range against, so the panel stays away until it is saved.
function carriersStation() {
  if (!state.data || !state.selectedId) return null;
  return state.data.stations.find(x => x.id === state.selectedId) || null;
}

// One row's worth of "why is this repeater in the list": the station's own
// addresses this repeater carries, and the ranges that pick them up. The
// bounds test only says *which* range — passRangeCoversId still decides
// whether the address is carried at all, so an excluded address is absent from
// both. Same composition as passRangesHtml on the Pass Ranges tab.
function carrierRangeDetail(repeater, alertIds) {
  const ids    = alertIds.filter(id => passRangeCoversId(repeater.repeater, id));
  const ranges = (repeater.repeater.pass_ranges || [])
    .filter(p => ids.some(id => id >= p.low && id <= p.high))
    .map(p => `${p.low}–${p.high}`);
  return { ids, ranges };
}

function stationCarriersHtml() {
  const s = carriersStation();
  if (!s) return '';
  const ids  = stationAlertIds(s);
  const rpts = findRepeaterMatches(s);

  const rows = rpts
    .map(r => ({
      r,
      ...carrierRangeDetail(r, ids),
      km: (s.lat != null && s.lon != null && r.lat != null && r.lon != null)
        ? acmaHaversineKm(s.lat, s.lon, r.lat, r.lon) : null,
    }))
    // Nearest first — the closest repeater with the address open is the one the
    // station is most likely actually being heard by. Positionless repeaters
    // can't be ranked, so they go last rather than pretending to be at 0 km.
    .sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || a.r.name.localeCompare(b.r.name));

  const header = `
    <div class="panel-header">
      <h3>Repeaters listening</h3>
      <div class="button-group">
        <span class="badge" title="Repeaters with a pass range open to this station">${rows.length}</span>
        ${rows.length ? `<details class="hdr-help">
          <summary aria-label="How the rows work" title="How the rows work">?</summary>
          <div class="hdr-help-pop small">
            Click a row to put the map on that repeater and dim everything off its own paths — the
            filters, the picked selection and the station in the editor below all stay as they are.
            Clicking it again puts the map back.
          </div>
        </details>` : ''}
      </div>
    </div>`;

  // Two different nothings, and they mean opposite things: a station with no
  // ALERT address (telemetry-only, or not configured yet) is not something a
  // pass range could ever cover, while a station that has one and still has no
  // carrier is orphaned — a finding, flagged in the same red the Pass Ranges
  // tab flags orphans in.
  if (!ids.length) {
    return `${header}
      <p class="small st-note">
        <strong>${esc(s.name)}</strong> has no ALERT address recorded, so there is nothing for a
        pass range to be open to. Telemetry-only stations reach the base another way.
      </p>${bestRepeaterLinkHtml(s)}`;
  }
  if (!rows.length) {
    return `${header}
      <p class="small st-note txt-bad">
        <strong>No repeater's pass ranges cover ${ids.length === 1 ? 'address' : 'addresses'}
        ${ids.join(', ')}</strong> — this station is orphaned, and nothing is listening for it.
      </p>${bestRepeaterLinkHtml(s)}`;
  }

  return `${header}
    <p class="small st-note">
      Pass ranges open to ${ids.length === 1 ? 'address' : 'addresses'} <strong>${ids.join(', ')}</strong>.
    </p>
    <div class="table-wrap medium" role="region" tabindex="0"
         aria-label="Repeaters listening to ${escAttr(s.name)} — ${rows.length} repeater${rows.length === 1 ? '' : 's'}">
      <table>
        <caption class="sr-only">Every repeater whose pass ranges are open to this station's ALERT addresses, with what each one carries and how far away it is</caption>
        <colgroup>
          <col style="width:28%"><col style="width:18%"><col style="width:14%">
          <col style="width:18%"><col style="width:11%"><col style="width:11%">
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Repeater</th><th scope="col">Network</th><th scope="col">Carries</th>
            <th scope="col">In pass range</th><th scope="col">Distance</th><th scope="col">Passing</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(({ r, ids: carried, ranges, km }) => `
            <tr class="row-link ${state.mapFocusRepeaterId === r.id ? 'rpt-focused' : ''}"
                onclick="focusRepeaterOnMap('${escAttr(r.id)}')"
                title="Put the map on ${escAttr(r.name)} — nothing else on this page moves">
              <td><button type="button" class="row-open stn-name role-repeater"
                    aria-pressed="${state.mapFocusRepeaterId === r.id}"
                    onclick="event.stopPropagation();focusRepeaterOnMap('${escAttr(r.id)}')"
                    title="Put the map on ${escAttr(r.name)} — nothing else on this page moves"
                    >${esc(r.name)}</button></td>
              <td class="small">${r.radio_network_ids.map(id => esc(netName(id))).join(', ')}</td>
              <td class="small">${carried.join(', ')}</td>
              <td class="small">${ranges.join(', ')}</td>
              <td class="small" title="${km == null ? 'One end has no coordinates recorded' : 'Straight-line distance'}"
                  >${km == null ? '—' : fmtKm(km)}</td>
              <td><span class="badge" title="ALERT addresses this repeater carries in total, post-exclusion">${repeaterPassingCount(r) ?? 0}</span></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>${bestRepeaterLinkHtml(s)}`;
}

// The way from "who carries it" to "who should": 🎯 Best repeater, on this
// station, priced against every repeater and base near it (map-bestrep.js).
function bestRepeaterLinkHtml(s) {
  if (typeof MapBestRepeater === 'undefined' || s.lat == null || s.lon == null) return '';
  return `
    <p class="small st-note">
      <button type="button" class="link-btn" onclick="MapBestRepeater.openFor('${escAttr(s.id)}')"
              title="Price the path from ${escAttr(s.name)} to every repeater and base near it, and each one's route on to a base">🎯 Find the best repeater for it</button>
      — every one within reach by fade margin, the whole way to a base.
    </p>`;
}

function rerenderStationCarriersCard() {
  const el = document.getElementById('stations-carriers-card');
  if (!el) return;
  const html = stationCarriersHtml();
  el.innerHTML = html;
  el.hidden    = !html;
}

// Clicking a row in that table. Deliberately narrow: it moves the map and sets
// the same repeater focus a plain click on the repeater's own pin sets, and
// touches nothing else — not state.selectedId, not the editor draft, not the
// filters, not the map selection. The station being looked at stays the station
// being looked at; only the view moves. Clicking the focused row again clears
// the focus, as clicking its pin again would.
function focusRepeaterOnMap(id) {
  const r = state.data && state.data.stations.find(x => x.id === id);
  if (!r) return;
  if (state.mapFocusRepeaterId === id) {
    setMapFocusRepeater(null);
    return;
  }
  setMapFocusRepeater(id);       // re-renders this card, so the row marks itself
  if (!state.map) return;
  if (r.lat == null || r.lon == null) {
    mapNote(`${r.name} has no coordinates recorded, so the map can't go to it.`, 4000);
    return;
  }
  // Clear of the station card, which stays open over the map's corner.
  const zoom = Math.max(state.map.getZoom() || 0, 10);
  state.map.setView(MapLeader.centreFor(L.latLng(r.lat, r.lon), zoom), zoom);
  const marker = state.mapMarkers.find(m => m.mnStationId === r.id);
  // No pin means the map display is hiding it (hide-others mode with a filter
  // running). The view is on it either way, so say why there is nothing there
  // rather than leaving the operator looking at empty ground.
  //
  // A pin that is there gets its "this one": the callout on a phone, and on a
  // desktop — which has no station callouts — two gold pulses round it, in the
  // leader's dress (MapLeader.ping). Not the card: the card is on the station
  // being looked at, and this row moves the view, not the subject.
  if (!marker) mapNote(`${r.name} isn't drawn right now — the map display is hiding it.`, 4000);
  else if (isPhoneNav()) marker.openPopup();
  else MapLeader.ping(marker);
}

// ── Filter helpers ─────────────────────────────────────────────────────────────

// The grouped filters, in panel order. `alwaysOpen` groups are short enough to
// leave expanded; the rest collapse to a one-line "All / None / 3 of 15" summary
// so the panel stays readable with a dozen networks and twenty sensor types in it.
const FILTER_GROUPS = {
  roles: {
    title: 'Station type',
    alwaysOpen: true,
    dots: true,
  },
  sensors: {
    title: 'Sensor type',
    hint: 'Not every site measures everything — tick the readings you care about.',
    extra: () => `
      <label class="filter-check">
        <input type="checkbox" ${state.filters.sensorsAll ? 'checked' : ''}
               onchange="setSensorsAll(this.checked)">
        Must have <em>all</em> ticked types (not just one)
      </label>`,
  },
  networks: {
    title: 'Radio network',
    hint: `Networks are still being mapped, so most stations sit in "${FILTER_NONE_LABEL}" — ` +
          'they stay visible unless you untick that bucket.',
  },
  // Whose station it is. A hundred-odd owners — the Bureau, Seqwater, the water
  // department, eighty councils — so the rows come with a box to find one in,
  // and "only" beside each is the one click to see a single owner's network.
  // Most owners are the SLS's, so the block waits for that file, saying so,
  // rather than listing everyone it has not heard about yet as owner-less.
  owners: {
    title: 'Owner',
    hint: 'The owner the Bureau\'s Service Level Specification names, else the one recorded ' +
          'on the station. A joint owner is listed under each of its parties.',
    noneLabel: 'No owner on record',
    find: 'Find an owner',
    // Health's wording for the same failure: without the SLS the owners are
    // the handful recorded on stations, and the bucket below them is
    // everything else — which the block must not pass off as owner-less.
    extra: () => (MapSymbols.slsFailed()
      ? '<p class="filter-hint txt-warn">The Bureau\u2019s Service Level Specification did not load, so only ' +
        'the owners recorded on stations are here.</p>'
      : ''),
    pending: () => !MapSymbols.ownersReady(),
    pendingHtml: () => '<p class="filter-hint">Looking up the owners in the Bureau’s Service ' +
                       'Level Specification…</p>',
  },
  regions: {
    title: 'Region',
    hint: 'From the station\'s catchment. Regions are still being assigned.',
  },
};

// Contents of the Filters panel. Search on top, then one block per question the
// operator is actually asking (what kind of site, what does it measure, whose
// network, where), then the data-completeness block for finding gaps.
// No heading of its own since #165: the card this renders into is a <details>
// and its <summary> carries the title. The match note went up there with it —
// it is the one line that has to be readable while the card is shut.
//
// The search block leads and spans the whole card; the grouped filters below it
// flow into as many columns as the width allows. In a 320 px rail there was one
// arrangement; across the page there is a better one, and six full-width blocks
// down a 1400 px page would waste exactly the room #165 set out to reclaim.
function stationFiltersHtml() {
  return `
    <div class="filter-lead">
      <div class="filter-block filter-block--lead">
        <div class="filter-head">
          <span class="filter-title">Search</span>
          <button class="filter-clear" id="search-clear" onclick="clearSearch()"
                  ${anySearchText() ? '' : 'hidden'}>clear</button>
        </div>
        <p class="filter-hint">Name, station # or ALERT address — or paste a list of them,
          separated by commas, spaces or new lines. An address range like
          <code>4021-4025</code> takes every station inside it, and you can paste
          as many ranges as you like. Tick what an entry is a list <em>of</em>, and
          add a second entry for a list that is something else. Names are read both
          ways round: <code>ck</code> finds Creek and <code>creek</code> finds Ck, and
          the same goes for Mt/Mount, Rd/Road, St/Street and a dozen more.</p>
        <div id="search-stack">${searchStackHtml()}</div>
      </div>
      ${filterResetsHtml()}
    </div>
    <div class="filter-groups">
      ${Object.keys(FILTER_GROUPS).map(filterGroupHtml).join('')}
      ${filterGaugeHtml()}
      ${filterAreaHtml()}
      ${filterDataHtml()}
    </div>`;
}

function renderStationFilters() {
  const el = document.getElementById('station-filters');
  if (el) el.innerHTML = stationFiltersHtml();
  initStationFilters();
}

// The two clear buttons. Drawn from one place because they are drawn in two
// (#181): in the panel beside the search block while the Filters are open, and
// beside the quick box while they are shut. They are the same pair of buttons
// either way — a second copy that drifted from the first would be two answers
// to "what does Clear do". "Clear" rather than "Clear filters" since the two
// cards became one: beside the Filters toggle it says the same, and the shorter
// pair leaves the box beside them one line tall.
// Is there anything for the Clear buttons to put back? A filter, or — since
// #186 — a repeater focus with no filter behind it. That second case is exactly
// the state they were reported as failing to fix: the map three-quarters dimmed,
// the filters empty, and both buttons greyed out, because "active" had only ever
// meant the filters. Written once and read from both the markup and the enable
// pass, so the two can't drift.
function stationsResetIdle() {
  return !anyStationFilterActive() && !state.mapFocusRepeaterId;
}

function filterResetsHtml() {
  const idle = stationsResetIdle();
  return `
    <span class="filter-resets">
      <button class="filter-reset" onclick="clearStationFilters(false)"
              title="Clear the filters: every station and link back at full opacity — filters and repeater focus both — without moving the map"
              ${idle ? 'disabled' : ''}>Clear</button>
      <button class="filter-reset" onclick="clearStationFilters(true)"
              title="The same, and zoom back out to the whole network"
              ${idle ? 'disabled' : ''}>Clear &amp; zoom out</button>
    </span>`;
}

// ── The quick row, for while the Filters are shut ───────────────────────────
// #165 let the filters close on the condition that something still said what
// they were doing; #181 asks for them to still *do* it. So with the Filters
// shut the card carries the thing the tab is operated with — one search box and
// the two clear buttons — and opening them hands the job back to the full
// panel, which takes this row's place.
//
// It is the first entry, not a third search: the box writes
// `state.filters.searches[0]`, exactly as `station-search-0` in the panel does.
// A stack of two or more entries cannot fit in one row beside the clear
// buttons, so it is not attempted — the count beside the box says how many
// entries are not in view, and opening the Filters shows them.
function filterQuickHtml() {
  const rows = searchRows();
  const n    = rows.length;
  return `
    <textarea id="station-search-quick" data-tour="station-search" class="filter-search filter-search--quick"
              rows="1" spellcheck="false"
              aria-label="${n > 1 ? `Filter entry 1 of ${n}` : 'Search stations'}"
              title="Name, station # or ALERT address. Open Filters for the ranges, the fields each entry looks in, and the rest of the filters."
              placeholder="Name, station # or AlertID"
              oninput="mapSearchInput(0, this.value);autoGrowSearch(this)">${esc(rows[0].text)}</textarea>
    <span class="filter-quick-more" id="filter-quick-more" ${n > 1 ? '' : 'hidden'}
          title="More search entries than this row can show — open the filters to see them"
      >+${n - 1}</span>
    ${filterResetsHtml()}`;
}

// Redraw the quick row's controls. Called when the Filters shut, which is the
// one moment the quick box can be behind the panel it is replacing.
function renderFilterQuick() {
  const el = document.getElementById('filter-quick');
  if (!el) return;
  el.innerHTML = filterQuickHtml();
  el.querySelectorAll('.filter-search').forEach(autoGrowSearch);
}

// Keep the quick box honest without redrawing it. updateFilterChrome runs on
// every settled keystroke, and rebuilding the box being typed into would take
// the caret with it — so the text is written only when it actually differs,
// which is the Clear buttons and nothing else.
function syncQuickSearch() {
  const box = document.getElementById('station-search-quick');
  if (!box) return;
  const rows = searchRows();
  const text = String((rows[0] && rows[0].text) || '');
  if (box.value !== text) { box.value = text; autoGrowSearch(box); }
  const more = document.getElementById('filter-quick-more');
  if (more) {
    more.hidden = rows.length < 2;
    more.textContent = `+${rows.length - 1}`;
  }
}

// ── The search stack, drawn ──────────────────────────────────────────────────
// One entry is the whole of it until somebody presses +, and one entry is drawn
// exactly as the single box always was — a textarea, its scope, and its own
// note. Nothing about a stack of one is different from what was here before,
// which is the point: the second entry is for the operator who needs it, and
// costs the operator who does not a row of tick boxes they can leave alone.
//
// Rendered as a block rather than per-entry-in-place because the entries are
// indexed, and removing the second of three renumbers the third. Only + and −
// redraw it; typing and ticking do not, so the box keeps focus and the caret
// through a paste (see mapSearchInput / setSearchField).
function searchStackHtml() {
  const rows = searchRows();
  return `
    ${rows.map((row, i) => searchRowHtml(row, i, rows.length)).join('')}
    <div class="search-foot">
      <button type="button" class="search-add" onclick="addSearchRow()"
              title="A second entry, with its own fields — so a list of station numbers and a list of addresses cannot pick each other up"
        >+ Add filter entry</button>
      ${rows.length > 1 ? searchModeHtml() : ''}
    </div>`;
}

// How two or more entries combine. Hidden while there is only one, because with
// one entry there is nothing to combine and a control that cannot change
// anything is a control that has to be read and dismissed. `any` is the default
// and is what a second entry is usually for: two lists, one lookup.
function searchModeHtml() {
  const opt = (mode, label, title) => `
    <label class="search-mode-opt" title="${escAttr(title)}">
      <input type="radio" name="search-mode" value="${mode}"
             ${state.filters.searchMode === mode ? 'checked' : ''}
             onchange="setSearchMode('${mode}')"> ${label}
    </label>`;
  return `
    <span class="search-mode" role="group" aria-label="How the entries combine">
      <span class="search-mode-lead">Match</span>
      ${opt('any', 'any entry', 'A station answering any one entry is in — two lists looked up at once')}
      ${opt('all', 'all entries', 'Only stations answering every entry — a name and an address range as one question')}
    </span>`;
}

// One entry: the text, what it is a list of, and what it found. The remove
// button is on the first entry too — removing the only entry leaves a blank
// one (searchRows), so it can never be pressed into a state with no box.
function searchRowHtml(row, i, total) {
  const n = i + 1;
  const scopeId = `search-scope-${i}`;
  return `
    <div class="search-row">
      <textarea id="station-search-${i}" class="filter-search" rows="1" spellcheck="false"
                aria-label="${total > 1 ? `Filter entry ${n} of ${total}` : 'Search'}"
                placeholder="e.g. 6128, 6129, 4021-4025 — or paste from a telemetry log"
                oninput="mapSearchInput(${i}, this.value);autoGrowSearch(this)">${esc(row.text)}</textarea>
      <div class="search-scope" role="group" aria-labelledby="${scopeId}">
        <span class="search-scope-lead" id="${scopeId}">Look in</span>
        ${SEARCH_FIELDS.map(f => `
          <label class="search-field" title="Match this entry against ${escAttr(f.hint)}">
            <input type="checkbox" ${row[f.key] ? 'checked' : ''}
                   onchange="setSearchField(${i}, '${f.key}', this.checked)"> ${esc(f.label)}
          </label>`).join('')}
        <button type="button" class="search-remove" onclick="removeSearchRow(${i})"
                aria-label="Remove filter entry ${n}" title="Remove this entry"
                ${total > 1 ? '' : 'hidden'}>−</button>
      </div>
      <p class="filter-note" id="search-terms-note-${i}">${searchTermsNoteHtml(i)}</p>
    </div>`;
}

// The search box is a <textarea>, not an <input>: a single-line input strips
// the line breaks out of a pasted column of addresses, gluing 6128 and 6129
// into 61286129. It opens one line tall and grows to fit what was pasted.
function initStationFilters() {
  // The whole card: the head row's quick box (#181) is the same textarea with
  // the same paste in it, and it measures itself the same way.
  document.querySelectorAll('#stations-filter-card .filter-search').forEach(autoGrowSearch);
}

// Redraw the stack in place — the block, not the panel around it, so the
// grouped filters below keep their open/shut state and their scroll position.
// `focus` is the entry to put the caret in afterwards: the new one on +, and
// the one that took the removed one's place on −, because a control that
// vanishes under the pointer should hand focus somewhere deliberate rather than
// let the document have it.
function renderSearchStack(focus) {
  const el = document.getElementById('search-stack');
  if (!el) return;
  el.innerHTML = searchStackHtml();
  el.querySelectorAll('.filter-search').forEach(autoGrowSearch);
  const box = focus == null ? null : document.getElementById(`station-search-${focus}`);
  if (box) box.focus();
}

function addSearchRow() {
  const rows = searchRows();
  rows.push(newSearchRow());
  renderSearchStack(rows.length - 1);
  // A blank entry filters nothing, so the station list cannot have changed —
  // but the panel's own chrome (the clear button, the reset buttons) reads the
  // stack, and the mode selector has just appeared.
  updateFilterChrome();
}

function removeSearchRow(i) {
  const rows = searchRows();
  if (i < 0 || i >= rows.length) return;
  rows.splice(i, 1);
  if (!rows.length) rows.push(newSearchRow());
  renderSearchStack(Math.min(i, rows.length - 1));
  stationsFilterChanged();
}

function setSearchField(i, key, on) {
  const row = searchRows()[i];
  if (!row) return;
  row[key] = !!on;
  // No redraw: the tick box the operator just clicked is already showing its
  // own new state, and rebuilding the block under the pointer would take the
  // focus out of it. Only the entry's note has to catch up, and
  // updateFilterChrome rewrites every one of them.
  stationsFilterChanged();
}

function setSearchMode(mode) {
  state.filters.searchMode = mode === 'all' ? 'all' : 'any';
  stationsFilterChanged();
}

const SEARCH_MAX_PX = 170;   // ~8 lines; past that the box scrolls instead

// The measured height goes on as a custom property rather than as `height`
// (#136): a measurement is data, and the stylesheet is where the decision to
// honour it lives (`.filter-search { height: var(--grow, auto) }`). It is also
// the only inline style the per-tab check permits, and for the same reason.
function autoGrowSearch(el) {
  el.style.setProperty('--grow', 'auto');
  // Boxes are border-box here but scrollHeight excludes the border, so the
  // frame has to be added back or every growth step clips by a couple of pixels.
  const frame = el.offsetHeight - el.clientHeight;
  el.style.setProperty('--grow', Math.min(el.scrollHeight + frame, SEARCH_MAX_PX) + 'px');
}

// Clear takes the stack back to one empty entry pointed at everything — the
// state a fresh page opens in. Clearing the text of three entries and leaving
// three boxes behind would be the literal reading and the less useful one:
// "clear" is pressed to start again.
function clearSearch() {
  state.filters.searches = [newSearchRow()];
  renderSearchStack(0);
  stationsFilterChanged();
}

// What one entry did: how many terms, how many addresses the windows among them
// actually cover, and which terms are in no station on file *where this entry
// is looking*. Silent about a single plain term — the match note below already
// covers it — but never about a window, because "how much of that block is on
// file" is the whole of what a window is asking, and a station count cannot
// answer it: three stations can hold ten addresses, or one can hold three.
function searchTermsNoteHtml(i) {
  const entry = prepareSearchStack()[i];
  if (!entry) return '';
  const { prep, fields, pointed } = entry;
  // An entry pointed at nothing is skipped by the filter, and says so here
  // rather than being quietly dropped. Only worth saying once there is text in
  // it — an empty entry with no fields ticked is not doing anything wrong.
  if (!pointed) {
    return (prep.terms.length || prep.ranges.length)
      ? 'Not pointed at any field — this entry is being ignored.' : '';
  }
  const count = prep.terms.length + prep.ranges.length;
  if (count < 2 && !prep.ranges.length) return '';
  // Distinct addresses, so two windows that overlap are not counted twice.
  const covered = (fields.alert && prep.ranges.length)
    ? new Set(prep.ranges.flatMap(([low, high]) => alertIdsInRange(low, high))).size
    : 0;
  const bits = [`${count} search term${count === 1 ? '' : 's'}`];
  if (covered) {
    bits.push(`${covered} ALERT address${covered === 1 ? '' : 'es'} inside ` +
              `${prep.ranges.length === 1 ? 'the range' : `the ${prep.ranges.length} ranges`}`);
  }
  const missing = unmatchedSearchTerms(prep, fields);
  if (!missing.length) {
    bits.push('all found.');
  } else {
    const shown = missing.slice(0, 8).map(esc).join(', ');
    const rest  = missing.length - 8;
    bits.push(`<strong>${missing.length}</strong> not in this ` +
              `database: ${shown}${rest > 0 ? ` +${rest} more` : ''}`);
  }
  return bits.join(' · ');
}

// Editing or deleting a station moves the per-option counts (and can retire an
// option outright), so the cached lists are dropped and the panel redrawn.
function refreshFilterOptions() {
  state.filterOpts  = null;
  MapSymbols.reset();         // what a station measures, who owns it, who reads it
  state.searchIdx   = null;
  if (typeof StationSuggest !== 'undefined') StationSuggest.reset();   // a renamed station sounds different
  state.repeaterIdx = null;
  state.passRelIdx  = null;   // an edited pass range re-wires the relation
  state.backboneIdx = null;   // and with it which repeater pairs share a window
  state.delayPlans  = null;   // and the delay plan, which reads the windows and the delays
  state.blastIdx    = null;   // and who would be stranded by a repeater's loss
  if (state.activeTab === 'stations') renderStationFilters();
}

function filterGroupHtml(key) {
  const cfg  = FILTER_GROUPS[key];
  // A block whose answers are still on their way (the owners, from the SLS)
  // is drawn saying so, under its own id, so the answer landing can redraw it
  // in place (MapSymbols' arrived → rerenderFilterGroup).
  const pending = !!(cfg.pending && cfg.pending());
  if (pending) MapSymbols.askSls();
  const opts = pending ? [] : filterOptions()[key];
  if (!opts.length && !pending) return '';
  const head = `
    <span class="filter-title">${esc(cfg.title)}</span>
    <span class="filter-state" id="filter-state-${key}">${pending ? 'All' : filterGroupState(key)}</span>`;
  // A list this long gets a box to find a row in. It hides the rows that do
  // not match and changes nothing about which are ticked: All, None and the
  // ticks still mean the whole list.
  // Rows are hidden by a term only while the box is there to clear it from.
  const finding = !!cfg.find && opts.length > 8;
  const rowCfg = finding ? cfg : { ...cfg, find: null };
  const find = finding ? `
    <input type="search" class="filter-find" id="filter-find-${key}"
           placeholder="${esc(cfg.find)}" aria-label="${esc(cfg.find)}"
           aria-controls="filter-list-${key}" spellcheck="false"
           value="${esc(filterFindText[key] || '')}"
           oninput="setFilterFind('${key}', this.value)">` : '';
  const body = pending ? `
    ${cfg.hint ? `<p class="filter-hint">${cfg.hint}</p>` : ''}
    ${cfg.pendingHtml ? cfg.pendingHtml() : ''}` : `
    ${cfg.hint ? `<p class="filter-hint">${cfg.hint}</p>` : ''}
    <div class="filter-actions">
      <button onclick="setGroupFilter('${key}','all')">All</button>
      <button onclick="setGroupFilter('${key}','none')">None</button>
    </div>
    ${cfg.extra ? cfg.extra() : ''}
    ${find}
    <div class="filter-list" id="filter-list-${key}">${opts.map(o => filterRowHtml(key, o, rowCfg)).join('')}</div>
    ${find ? `<p class="filter-hint" id="filter-find-none-${key}" hidden></p>` : ''}`;
  return cfg.alwaysOpen
    ? `<div class="filter-block filter-group" id="filter-group-${key}">
         <div class="filter-head">${head}</div>${body}
       </div>`
    : `<details class="filter-block filter-group" id="filter-group-${key}"
                ${state.filterOpen[key] ? 'open' : ''} ontoggle="state.filterOpen['${key}']=this.open">
         <summary class="filter-head">${head}</summary>${body}
       </details>`;
}

// One option row: tick box + label + how many stations it covers, plus "only"
// — one click to narrow to that value alone, which beats un-ticking fourteen.
function filterRowHtml(key, o, cfg) {
  const set  = state.filters[key];
  const on   = !set.size || set.has(o.value);
  const dot  = cfg.dots && ROLE_COLOR[o.value]
    ? `<span class="legend-dot" style="--dot:${roleVar(o.value)}"></span>` : '';
  const none = o.value === FILTER_NONE ? ' filter-row-none' : '';
  const hide = cfg.find && !filterFindMatches(key, o.label) ? ' hidden' : '';
  return `
    <div class="filter-row"${cfg.find ? ` data-find="${esc(String(o.label).toLowerCase())}"` : ''}${hide}>
      <label class="filter-row-label${none}">
        <input type="checkbox" ${on ? 'checked' : ''}
               onchange="toggleGroupFilter('${key}','${escAttr(o.value)}',this.checked)">
        ${dot}<span>${esc(o.label)}</span>
      </label>
      <span class="filter-row-side">
        <span class="filter-count">${o.count}</span>
        <button class="filter-only" title="Show only ${esc(o.label)}"
                onclick="setGroupFilter('${key}','only','${escAttr(o.value)}')">only</button>
      </span>
    </div>`;
}

// Basin and council are long lists (65 basins, 100+ LGAs) and a station has at
// most one of each — a dropdown reads better than a hundred tick boxes.
function filterAreaHtml() {
  const opts = filterOptions();
  if (!opts.basins.length && !opts.lgas.length) return '';
  return `
    <details class="filter-block" id="filter-group-area" ${state.filterOpen.area ? 'open' : ''}
             ontoggle="state.filterOpen.area=this.open">
      <summary class="filter-head">
        <span class="filter-title">Basin &amp; council</span>
        <span class="filter-state" id="filter-state-area">${valueGroupState(['basin', 'lga'])}</span>
      </summary>
      ${filterSelectHtml('basin', 'Drainage basin', opts.basins)}
      ${filterSelectHtml('lga',   'Local government area', opts.lgas)}
    </details>`;
}

// The find box over a long tick list (the owners). Session-only and not in
// state.filters, for the reason the Map display's Find box is not in `state`:
// it narrows what is on screen, not what is ticked, so it is a thing somebody
// is doing rather than a filter — and filtersSignature, the Clear buttons and
// "3 of 15" have nothing to say about it.
const filterFindText = {};

function filterFindMatches(key, label) {
  const terms = String(filterFindText[key] || '').toLowerCase().split(/\s+/).filter(Boolean);
  const text = String(label || '').toLowerCase();
  return terms.every(t => text.includes(t));
}

// Hides the rows in place: redrawing the block would take the caret out of
// the box being typed in.
function setFilterFind(key, value) {
  filterFindText[key] = String(value || '');
  const list = document.getElementById(`filter-list-${key}`);
  if (!list) return;
  let shown = 0;
  for (const row of list.querySelectorAll('.filter-row')) {
    const ok = filterFindMatches(key, row.dataset.find || '');
    row.hidden = !ok;
    if (ok) shown++;
  }
  const none = document.getElementById(`filter-find-none-${key}`);
  if (none) {
    none.hidden = shown > 0;
    none.textContent = shown ? '' : `Nothing here matches “${filterFindText[key].trim()}”.`;
  }
}

// What a gauge is, read by a person or a radio, and what the Bureau does with
// it — the three things a pin's shape, its grey and its outline say on the map
// (map-symbols.js), as three single-answer questions. Dropdowns rather than
// tick boxes because each has a handful of answers that do not overlap, and
// they are ANDed: "a river height gauge, read by hand, that the Bureau
// forecasts for" is one question. Two of the three lean on the Bureau's SLS,
// which is sent for when the block is drawn and redraws it when it lands.
const GAUGE_CHOICES = {
  measures: ['Measures', [
    ['',          'Any'],
    ['river',     'River height (water level) — a triangle'],
    ['rain',      'Rainfall — any rain gauge'],
    ['rainOnly',  'Rainfall, no water level — a circle'],
    [FILTER_NONE, 'Neither on record'],
  ]],
  readBy: ['Read by', [
    ['',          'Any'],
    ['auto',      'A radio — automatic'],
    ['manual',    'A person — manual, grey on the map'],
    [FILTER_NONE, 'Not on record'],
  ]],
  slsRole: ['Flood warning role', [
    ['',            'Any'],
    ['forecast',    'Forecast location — solid pink outline'],
    ['information', 'Information location — dashed pink outline'],
    ['either',      'Forecast or information location'],
    ['river_data',  'River data location'],
    ['listed',      'In the Bureau’s SLS, any role'],
    [FILTER_NONE,   'Not in the Bureau’s SLS'],
  ]],
};
const GAUGE_KEYS = Object.keys(GAUGE_CHOICES);

function filterGaugeHtml() {
  const waiting = typeof SLS !== 'undefined' && !SLS.loaded();
  if (waiting) MapSymbols.askSls();
  return `
    <details class="filter-block" id="filter-group-gauge" ${state.filterOpen.gauge ? 'open' : ''}
             ontoggle="state.filterOpen.gauge=this.open">
      <summary class="filter-head">
        <span class="filter-title">Gauge</span>
        <span class="filter-state" id="filter-state-gauge">${valueGroupState(GAUGE_KEYS)}</span>
      </summary>
      <p class="filter-hint">What it measures, who reads it and what the Bureau does with it —
        the shape, the grey and the outline of its pin on the map.</p>
      ${GAUGE_KEYS.map(k => filterChoiceHtml(k, GAUGE_CHOICES[k][0], GAUGE_CHOICES[k][1])).join('')}
      ${waiting ? `<p class="filter-hint" id="filter-gauge-wait">${MapSymbols.slsFailed()
        ? 'The Bureau’s Service Level Specification did not load, so the manual gauges and the flood warning roles come from the station records alone.'
        : 'Looking up the manual gauges and the flood warning roles in the Bureau’s Service Level Specification…'}</p>` : ''}
    </details>`;
}

function rerenderFilterGauge() {
  const el = document.getElementById('filter-group-gauge');
  if (el) el.outerHTML = filterGaugeHtml();
}

// Gap-hunting rather than day-to-day filtering: which sites have no position,
// no ALERT address, or are switched off.
function filterDataHtml() {
  return `
    <details class="filter-block" id="filter-group-data" ${state.filterOpen.data ? 'open' : ''}
             ontoggle="state.filterOpen.data=this.open">
      <summary class="filter-head">
        <span class="filter-title">Data completeness</span>
        <span class="filter-state" id="filter-state-data">${valueGroupState(['hasCoords', 'hasAlertId', 'enabledOnly'])}</span>
      </summary>
      <p class="filter-hint">For finding what still needs filling in.</p>
      ${filterChoiceHtml('hasCoords', 'Position', [
        ['',    'Any'],
        ['yes', 'Has lat/lon'],
        ['no',  'Missing lat/lon'],
      ])}
      ${filterChoiceHtml('hasAlertId', 'ALERT address', [
        ['',    'Any'],
        ['yes', 'Has an address'],
        ['no',  'No address on file'],
      ])}
      <label class="filter-check">
        <input type="checkbox" ${state.filters.enabledOnly ? 'checked' : ''}
               onchange="setValueFilter('enabledOnly',this.checked)">
        Enabled stations only
      </label>
    </details>`;
}

function filterSelectHtml(key, label, opts) {
  if (!opts.length) return '';
  const cur = state.filters[key];
  return `
    <label class="filter-field">
      <span>${esc(label)}</span>
      <select onchange="setValueFilter('${key}',this.value)">
        <option value="">Any</option>
        ${opts.map(o => `
          <option value="${esc(o.value)}" ${cur === o.value ? 'selected' : ''}>
            ${esc(o.label)} (${o.count})
          </option>`).join('')}
      </select>
    </label>`;
}

function filterChoiceHtml(key, label, choices) {
  return `
    <label class="filter-field">
      <span>${esc(label)}</span>
      <select onchange="setValueFilter('${key}',this.value)">
        ${choices.map(([v, l]) => `
          <option value="${esc(v)}" ${state.filters[key] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}
      </select>
    </label>`;
}

// Summary for the blocks made of single-value controls: how many are set.
function valueGroupState(keys) {
  const set = keys.filter(k => state.filters[k]).length;
  return set ? `${set} set` : 'Any';
}

// Keep the panel's live bits — group summaries, the match note and the Reset
// button — in step with the filters without rebuilding the whole panel (which
// would take the focus out of whatever the operator is clicking).
function updateFilterChrome() {
  Object.keys(FILTER_GROUPS).forEach(updateFilterGroupState);
  searchRows().forEach((_, i) => {
    const note = document.getElementById(`search-terms-note-${i}`);
    if (note) note.innerHTML = searchTermsNoteHtml(i);
  });
  const clear = document.getElementById('search-clear');
  if (clear) clear.hidden = !anySearchText();
  const area = document.getElementById('filter-state-area');
  if (area) area.textContent = valueGroupState(['basin', 'lga']);
  const gauge = document.getElementById('filter-state-gauge');
  if (gauge) gauge.textContent = valueGroupState(GAUGE_KEYS);
  const data = document.getElementById('filter-state-data');
  if (data) data.textContent = valueGroupState(['hasCoords', 'hasAlertId', 'enabledOnly']);
  const idle = stationsResetIdle();
  // The whole card, not just the panel: since #181 there is a second copy of
  // the clear buttons in the head row, and a live pair beside a stale one is
  // worse than no pair at all.
  document.querySelectorAll('#stations-filter-card .filter-reset').forEach(b => { b.disabled = idle; });
  syncQuickSearch();
  updateMapMatchNote();
}

// Option lists for the grouped filters, each entry { value, label, count }.
// Built from the loaded file (so a station.json with different networks, sensor
// types or regions filters itself correctly) and cached until the next load —
// counting sensor types across 3000+ stations on every keystroke would not be.
// Every group ends with the FILTER_NONE bucket when the file has stations that
// leave the field blank, and options nobody uses are dropped.
function filterOptions() {
  if (state.filterOpts) return state.filterOpts;
  const stations = state.data?.stations || [];

  // key → number of stations offering that key
  const tally = keyFn => {
    const counts = new Map();
    stations.forEach(s => keyFn(s).forEach(k => counts.set(k, (counts.get(k) || 0) + 1)));
    return counts;
  };
  // Named options first (in the order the file lists them), then whatever the
  // stations mention that the file never declared, then the "not recorded" bucket.
  const build = (counts, named, { sort } = {}) => {
    const out  = [];
    const seen = new Set();
    named.forEach(({ value, label }) => {
      seen.add(value);
      out.push({ value, label, count: counts.get(value) || 0 });
    });
    const extra = [...counts.keys()].filter(k => !seen.has(k) && k !== FILTER_NONE)
      .map(value => ({ value, label: value, count: counts.get(value) }));
    if (sort === 'count') extra.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    else                  extra.sort((a, b) => a.label.localeCompare(b.label));
    out.push(...extra);
    if (counts.get(FILTER_NONE)) {
      out.push({ value: FILTER_NONE, label: FILTER_NONE_LABEL, count: counts.get(FILTER_NONE) });
    }
    return out.filter(o => o.count > 0);
  };

  const regionNames = [...new Set((state.data?.catchments || []).map(c => c.region).filter(Boolean))].sort();

  state.filterOpts = {
    roles:    build(tally(stationRoleKeys),
                    Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label }))),
    sensors:  build(tally(stationSensorTypeKeys), [], { sort: 'count' }),
    networks: build(tally(stationNetworkKeys),
                    (state.data?.radio_networks || []).map(n => ({ value: n.id, label: n.name }))),
    regions:  build(tally(stationRegionKeys), regionNames.map(r => ({ value: r, label: r }))),
    // Most first, so the Bureau and the water authorities lead and a council
    // with two gauges is found with the box rather than scrolled to. Nothing
    // until the owners can all be told (MapSymbols.ownersReady).
    owners:   MapSymbols.ownersReady()
      ? build(tally(stationOwnerKeys), [], { sort: 'count' })
          .map(o => o.value === FILTER_NONE ? { ...o, label: FILTER_GROUPS.owners.noneLabel } : o)
      : [],
    basins:   build(tally(s => groupKeys(s.basin ? [s.basin] : [])), []),
    lgas:     build(tally(s => groupKeys(s.lga   ? [s.lga]   : [])), []),
  };
  return state.filterOpts;
}

function filterGroupValues(key) {
  return filterOptions()[key].map(o => o.value);
}

// One checkbox in a grouped filter. The Set is kept canonical: empty when
// everything is ticked (the default, "no constraint") and holding FILTER_EMPTY
// when nothing is — so what the boxes show and what the filter does can never
// drift apart, which is what made un-ticking a network a no-op before.
function toggleGroupFilter(key, value, checked) {
  const set    = state.filters[key];
  const values = filterGroupValues(key);
  if (!set.size && !checked) values.forEach(v => set.add(v));   // "all" → the real list, minus one
  set.delete(FILTER_EMPTY);
  if (checked) set.add(value);
  else         set.delete(value);
  if (!set.size)                    set.add(FILTER_EMPTY);      // hand-emptied ≠ show everything
  else if (set.size === values.length) set.clear();             // back to the full list → "all"
  stationsFilterChanged();
}

// "All" / "None" / a row's "only" — the whole group re-renders, since these
// move every checkbox at once.
function setGroupFilter(key, mode, value) {
  state.filters[key] = mode === 'all'  ? new Set()
                     : mode === 'none' ? new Set([FILTER_EMPTY])
                     :                   new Set([value]);
  rerenderFilterGroup(key);
  stationsFilterChanged();
}

function setValueFilter(key, value) {
  state.filters[key] = value;
  stationsFilterChanged();
}

function setSensorsAll(checked) {
  state.filters.sensorsAll = checked;
  stationsFilterChanged();
}

// "All" / "None" / "3 of 15" — the at-a-glance state of a collapsed group.
function filterGroupState(key) {
  const set = state.filters[key];
  if (!set.size)              return 'All';
  if (set.has(FILTER_EMPTY))  return 'None';
  return `${set.size} of ${filterGroupValues(key).length}`;
}

function updateFilterGroupState(key) {
  const el = document.getElementById(`filter-state-${key}`);
  if (el) el.textContent = filterGroupState(key);
}

function rerenderFilterGroup(key) {
  const el = document.getElementById(`filter-group-${key}`);
  if (el) el.outerHTML = filterGroupHtml(key, el.dataset.title, el.dataset.hint);
}

// Anything narrowing the station list? Every group is canonical, so a non-empty
// Set is by definition a real constraint.
function anyStationFilterActive() {
  const f = state.filters;
  return !!(anySearchActive() || f.roles.size || f.sensors.size || f.networks.size ||
            f.regions.size || f.catchments.size || f.owners.size || f.basin || f.lga ||
            f.measures || f.readBy || f.slsRole ||
            f.hasCoords || f.hasAlertId || f.enabledOnly);
}

function resetStationFilters() {
  // The ACMA block keeps its own state — clearing station filters should not
  // silently drop an RF layer the operator has configured.
  state.filters = {
    searches: [newSearchRow()], searchMode: 'any',
    roles: new Set(), sensors: new Set(), networks: new Set(),
    regions: new Set(), catchments: new Set(), owners: new Set(), sensorsAll: false,
    basin: '', lga: '', hasCoords: '', hasAlertId: '', enabledOnly: false,
    measures: '', readBy: '', slsRole: '',
    acma: state.filters.acma,
  };
}

// Reset buttons on the Stations tab: clear everything and redraw the panel with
// it (the boxes, the selects and the summaries all move at once).
//
// Clearing a filter is usually the operator saying "put the rest of the network
// back at full opacity" while they carry on looking at the region they had
// zoomed into — springing the map back to the national view throws away the
// thing they were doing. So the default holds the view, and the second button
// is there for when they do want to zoom back out.
//
// The repeater focus goes with the filters (#186), and until it did, "put the
// rest of the network back at full opacity" was only half true. Clicking a
// repeater pin dims every station and link that is not on one of its paths, and
// that dim is not a filter — clearing the filters left it exactly where it was,
// so a map that had been both filtered and focused came back from Clear still
// three-quarters faded, with nothing on screen saying why or which control
// would undo it. (It could be undone: click the empty map. Nobody should have
// to know that.) Both buttons take it, and the blast styling that rides on it,
// because both are the operator saying "back to the whole network".
function clearStationFilters(zoomOut) {
  resetStationFilters();
  // Before the refresh, not after: setMapFocusRepeater restyles the markers and
  // links that are on the map now, and the refresh below is about to replace
  // them. Clearing first means the rebuild draws them undimmed to begin with.
  clearMapFocusRepeater();
  renderStationFilters();
  state.stationsShowAll = false;
  refreshMapLayers({ skipFit: !zoomOut });
  rerenderStations();
  updateFilterChrome();
}

function toggleFilter(key, value, checked) {
  // The ACMA block's mechanism list is a plain Set with no "empty means all"
  // convention — the station groups go through toggleGroupFilter instead.
  const set = key === 'acmaMechanisms' ? state.filters.acma.mechanisms : state.filters[key];
  if (checked) set.add(value);
  else         set.delete(value);
}

// ── ACMA RRL interference layer ─────────────────────────────────────────────────
// Renders licensed transmitters from the ACMA Register of Radiocommunications
// Licences that could plausibly interfere with MegaNet repeater RX channels.
// All data is precomputed offline by tools/acma_fetch.py into data/acma-*.json;
// nothing here fetches until the master toggle is switched on (or the RF
// Environment tab is opened), so page load is unaffected while the layer is off.
// Contains ACMA RRL data, CC BY 4.0.

// ACMA VHF High Band Frequency Band Plan segments (148–174 MHz). MegaNet's
// 151.5 MHz sits in Segment F "Miscellaneous Service".
const VHF_SEGMENTS = [
  { seg: 'A', lo: 148.00000, hi: 149.25000, alloc: 'Paging Service' },
  { seg: 'B', lo: 149.25000, hi: 149.75625, alloc: 'Land Mobile (two frequency, base transmit)' },
  { seg: 'C', lo: 149.75625, hi: 149.90000, alloc: 'Land Mobile (single frequency)' },
  { seg: 'D', lo: 149.90000, hi: 150.05000, alloc: 'Radionavigation Satellite' },
  { seg: 'E', lo: 150.05000, hi: 151.39375, alloc: 'Land Mobile (two frequency, base transmit); Fixed (rural)' },
  { seg: 'F', lo: 151.39375, hi: 152.49375, alloc: 'Miscellaneous Service' },
  { seg: 'G', lo: 152.49375, hi: 153.85000, alloc: 'Land Mobile (single frequency)' },
  { seg: 'H', lo: 153.85000, hi: 154.35625, alloc: 'Land Mobile (two frequency, base receive)' },
  { seg: 'I', lo: 154.35625, hi: 154.65625, alloc: 'Land Mobile (single frequency)' },
  { seg: 'J', lo: 154.65625, hi: 156.00000, alloc: 'Land Mobile (two frequency, base receive); Fixed (rural)' },
  { seg: 'K', lo: 156.00000, hi: 157.45000, alloc: 'Maritime Mobile' },
  { seg: 'L', lo: 157.45000, hi: 158.29375, alloc: 'Land Mobile (two frequency, base receive) or single frequency' },
  { seg: 'M', lo: 158.29375, hi: 160.60000, alloc: 'Land Mobile (two frequency, base receive)' },
  { seg: 'N', lo: 160.60000, hi: 160.97500, alloc: 'Maritime Mobile' },
  { seg: 'O', lo: 160.97500, hi: 161.47500, alloc: 'Land Mobile (single frequency)' },
  { seg: 'P', lo: 161.47500, hi: 162.05000, alloc: 'Maritime Mobile' },
  { seg: 'Q', lo: 162.05000, hi: 162.89375, alloc: 'Land Mobile (two frequency, base transmit) or single frequency' },
  { seg: 'R', lo: 162.89375, hi: 165.19375, alloc: 'Land Mobile (two frequency, base transmit)' },
  { seg: 'S', lo: 165.19375, hi: 168.19375, alloc: 'Land Mobile (trunked, base transmit)' },
  { seg: 'T', lo: 168.19375, hi: 169.79375, alloc: 'Land Mobile (single frequency)' },
  { seg: 'U', lo: 169.79375, hi: 172.79375, alloc: 'Land Mobile (trunked, base receive)' },
  { seg: 'V', lo: 172.79375, hi: 173.29375, alloc: 'Land Mobile (single frequency)' },
  { seg: 'W', lo: 173.29375, hi: 174.00000, alloc: 'Miscellaneous Service' },
];

const ACMA_MARKER_CAP = 500;
const ACMA_LINK_CAP   = 300;

// A licensed transmitter is context for MegaNet's own sites, not the subject of
// the map, so its square is drawn half as big as a field-station pin. Those pins
// are circleMarkers of radius MAP_PIN_R_FIELD — 2R px across — so half of that
// is exactly R px of square.
const ACMA_PIN_PX     = MAP_PIN_R_FIELD;
// The score still sizes the square, but half-size leaves only ±1px for the ramp
// (scores run 0–100), so it is compressed rather than dropped: in the current
// data everything above score 25 draws at the full half-pin.
const ACMA_PIN_RAMP   = 1;
// The square is centred in a fixed, transparent hit box — shrinking the mark
// should not shrink the click target with it, and the box is about the size the
// old score-scaled squares were.
const ACMA_PIN_HIT_PX = 14;

function acmaPinPx(score) {
  const s = Math.min(100, Math.max(0, score || 0)) / 100;   // the min-score slider's scale
  return ACMA_PIN_PX - ACMA_PIN_RAMP + Math.round(s * 2 * ACMA_PIN_RAMP);
}

// Both this map and the Workbench's draw ACMA squares; they share the icon so
// they keep sharing a visual language.
function acmaSquareIcon(size, extraClass, color) {
  return L.divIcon({
    className: 'acma-div',
    html: `<div class="acma-sq${extraClass}" style="--sq:${size}px;--dot:${color}"></div>`,
    iconSize:   [ACMA_PIN_HIT_PX, ACMA_PIN_HIT_PX],
    iconAnchor: [ACMA_PIN_HIT_PX / 2, ACMA_PIN_HIT_PX / 2],
  });
}

function vhfSegment(mhz) {
  return VHF_SEGMENTS.find(s => mhz >= s.lo && mhz < s.hi) || null;
}

// ── lazy loading ──

function acmaFetchJson(name) {
  return fetch(`data/${name}`).then(r => {
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    return r.text();
  }).then(text => {
    state.memBytes.files[name] = text.length;   // for MemMeter — free, the text is already here
    return JSON.parse(text);
  });
}

function acmaEnsureCore() {
  const A = state.acma;
  if (A.loaded) return Promise.resolve();
  if (A.loadPromise) return A.loadPromise;
  A.loading = true;
  A.loadPromise = Promise.all([
    acmaFetchJson('acma-threats.json'),
    acmaFetchJson('acma-sites.json'),
    acmaFetchJson('acma-dictionaries.json').catch(() => null),   // optional
  ]).then(([threats, sites, dicts]) => {
    A.threats = threats;
    A.dicts   = dicts;
    A.siteById = {};
    sites.sites.forEach(s => { A.siteById[s.id] = s; });
    A.anchorById = {};
    A.flat = [];
    A.pairsByDevice = {};
    threats.anchors.forEach(a => {
      A.anchorById[a.station_id] = a;
      a.threats.forEach(t =>
        A.flat.push({ anchor_id: a.station_id, anchor_name: a.name, rx_mhz: a.rx_mhz, ...t }));
      (a.imd_pairs || []).forEach(p => {
        (A.pairsByDevice[p.a] = A.pairsByDevice[p.a] || []).push(p);
        (A.pairsByDevice[p.b] = A.pairsByDevice[p.b] || []).push(p);
      });
    });
    A.mechCounts = {};
    A.flat.forEach(t => { A.mechCounts[t.mechanism] = (A.mechCounts[t.mechanism] || 0) + 1; });
    A.loaded = true;
    A.loading = false;
    A.error = null;
  }).catch(err => {
    A.loading = false;
    A.loadPromise = null;
    A.error = `ACMA data unavailable (${err.message}). Generate data/acma-*.json with ` +
              `tools/acma_fetch.py; note these optional files cannot be fetched over file://.`;
    state.filters.acma.show = false;
    throw err;
  });
  return A.loadPromise;
}

// Full device/licence/client detail — several MB, loaded on first card open,
// beam-wedge draw or RF strip plot, never at page load.
function acmaEnsureDevices() {
  const A = state.acma;
  if (A.devLoaded) return Promise.resolve();
  if (A.devPromise) return A.devPromise;
  A.devPromise = acmaFetchJson('acma-devices.json').then(d => {
    A.deviceById = {}; A.devicesBySite = {};
    d.devices.forEach(x => {
      A.deviceById[x.id] = x;
      (A.devicesBySite[x.site_id] = A.devicesBySite[x.site_id] || []).push(x);
    });
    A.licById    = d.licences || {};
    A.clientById = d.clients  || {};
    A.antById    = d.antennas || {};
    A.texts      = d.texts    || [];
    A.devLoaded  = true;
  }).catch(err => {
    A.devPromise = null;
    throw err;
  });
  return A.devPromise;
}

// ── filtering ──

function acmaVisibleThreats(ignoreAnchorSel) {
  const A = state.acma, f = state.filters.acma;
  if (!A.loaded) return [];
  return A.flat.filter(t =>
    f.mechanisms.has(t.mechanism) &&
    t.score >= f.minScore &&
    t.distance_km <= f.radiusKm &&
    (!f.losOnly || t.los === true) &&
    (!f.activeOnly || !t.inactive) &&
    (!f.hideMeganet || !t.meganet) &&
    (ignoreAnchorSel || !A.selectedAnchorId || t.anchor_id === A.selectedAnchorId));
}

// ── filters panel block ──

// The master toggle sits outside the collapsible block: ACMA transmitters are
// off until it is ticked, so the way to turn them on has to be visible without
// hunting through a closed twisty.
function acmaFilterBlockHtml() {
  return `<div id="acma-filter-block">${acmaFilterHeadHtml()}</div>`;
}

function acmaFilterHeadHtml() {
  const A = state.acma, f = state.filters.acma;
  return `
    <label class="filter-check">
      <input type="checkbox" ${f.show ? 'checked' : ''} onchange="toggleAcmaShow(this.checked)">
      Show ACMA licensed transmitters
    </label>
    ${A.error ? `<div class="small">${esc(A.error)}</div>` : ''}
    ${A.loading ? `<div class="small">Loading ACMA data…</div>` : ''}
    ${f.show && A.loaded ? `
      <details ${A.uiOpen ? 'open' : ''} ontoggle="state.acma.uiOpen=this.open">
        <summary class="small acma-summary">ACMA / RF Environment options</summary>
        <div id="acma-filter-body">${acmaFilterBodyHtml()}</div>
      </details>` : ''}`;
}

function acmaFilterBodyHtml() {
  const A = state.acma, f = state.filters.acma;
  if (!f.show || !A.loaded) return '';

  const meta = A.threats.meta;
  const anchorChip = A.selectedAnchorId ? `
    <div class="small acma-note">
      Filtering to <strong>${esc((A.anchorById[A.selectedAnchorId] || {}).name || A.selectedAnchorId)}</strong>
      <button type="button" class="link-btn" onclick="acmaSelectAnchor('')">×&nbsp;clear</button>
    </div>` : '';

  return `
    <div class="small acma-note">
      ACMA data: ${esc(meta.source_date)} · <span id="acma-shown"></span>
    </div>
    ${anchorChip}
    <div class="acma-group" role="group" aria-label="Interference mechanisms to show">
      ${Object.entries(ACMA_MECH).filter(([k]) => A.mechCounts[k]).map(([k, m]) => `
        <label class="check-label acma-check">
          <input type="checkbox" ${f.mechanisms.has(k) ? 'checked' : ''}
                 onchange="toggleFilter('acmaMechanisms','${k}',this.checked);refreshAcmaLayer()">
          <span class="legend-sq" style="--dot:${acmaMechVar(k)}"></span>
          ${m.label} (${A.mechCounts[k]})
        </label>`).join('')}
    </div>
    <label class="small acma-field">
      Minimum score <strong id="acma-minscore-val" aria-hidden="true">${f.minScore}</strong>
      <input type="range" class="acma-range" min="0" max="100" step="5" value="${f.minScore}"
             aria-label="Minimum interference score"
             oninput="state.filters.acma.minScore=+this.value;document.getElementById('acma-minscore-val').textContent=this.value"
             onchange="refreshAcmaLayer()">
    </label>
    <label class="check-label acma-check">
      <input type="checkbox" ${f.losOnly ? 'checked' : ''}
             onchange="state.filters.acma.losOnly=this.checked;refreshAcmaLayer()">
      Line-of-sight only <span class="small">(not yet assessed — hides all)</span>
    </label>
    <label class="check-label acma-check">
      <input type="checkbox" ${f.activeOnly ? 'checked' : ''}
             onchange="state.filters.acma.activeOnly=this.checked;refreshAcmaLayer()">
      Current licences only
    </label>
    <label class="check-label acma-check">
      <input type="checkbox" ${f.hideMeganet ? 'checked' : ''}
             onchange="state.filters.acma.hideMeganet=this.checked;refreshAcmaLayer()">
      Hide Flood-Net's own licences
    </label>
    <label class="small acma-field">
      Search radius
      <select onchange="state.filters.acma.radiusKm=+this.value;refreshAcmaLayer()">
        ${[10, 25, 50, 100].map(r => `
          <option value="${r}" ${f.radiusKm === r ? 'selected' : ''}>${r} km</option>`).join('')}
      </select>
      <span class="small">(data extends to ${meta.radius_km} km)</span>
    </label>
    <label class="check-label acma-check">
      <input type="checkbox" ${f.showBeams ? 'checked' : ''}
             onchange="state.filters.acma.showBeams=this.checked;refreshAcmaLayer()">
      Show antenna beam wedges
    </label>
    <label class="check-label acma-check">
      <input type="checkbox" ${f.showLinks ? 'checked' : ''}
             onchange="state.filters.acma.showLinks=this.checked;refreshAcmaLayer()">
      Show threat links
    </label>
    <details class="acma-field">
      <summary class="small acma-summary">? What the mechanisms mean</summary>
      <div class="small acma-help">
        <p><strong>Co-channel</strong>: transmits on the repeater's RX frequency — direct
        collisions and capture. <strong>Adjacent</strong>: within 50 kHz — splatter raises the
        noise floor until marginal packets flip bits. <strong>Harmonic</strong>: a transmitter at
        1/2…1/5 of the RX frequency whose harmonics land on it. <strong>IMD3/IMD5</strong>:
        two transmitters at the same ACMA site whose intermod products (2f1−f2, 3f1−2f2)
        land on the RX channel — the "rusty bolt" effect; the prime suspect when corruption
        clusters behind one repeater. <strong>Co-site desense</strong>: any strong transmitter
        physically at the repeater site overloading the receiver front-end, regardless of
        frequency — the only mechanism where cellular towers matter.</p>
        <p><strong>Not threats</strong>: mobile phone towers (700 MHz+, no spectral path to
        151.5 MHz — co-siting only), LoRa/LoRaWAN (915–928 MHz), UHF CB (477 MHz).</p>
        <p><strong>Blind spots</strong>: amateur radio isn't in the RRL by location (the
        50.5 MHz × 3 harmonic path needs a spectrum sweep, not this database); unlicensed
        or faulty emitters (solar controllers, VMS signs, electric fences, powerline arcing)
        have no licence record; the RRL records what's <em>licensed</em>, not what's
        <em>radiating</em>; IMD detection only sees devices ACMA records at the same site;
        line-of-sight is not yet assessed and would be terrain-only — it cannot model the
        tropospheric ducting that worsens during flood events.</p>
      </div>
    </details>`;
}

function rerenderAcmaFilterBlock() {
  const el = document.getElementById('acma-filter-block');
  if (el) el.innerHTML = acmaFilterHeadHtml();
}

function toggleAcmaShow(checked) {
  state.filters.acma.show = checked;
  // Remembered on this device, like the other overlays: off is the default
  // (core.js), so only somebody who ticked it sees the squares next visit.
  try { localStorage.setItem('mn-acma', checked ? 'on' : 'off'); } catch (_) {}
  if (!checked) {
    closeAcmaCard();
    refreshAcmaLayer();
    rerenderAcmaFilterBlock();
    rerenderMapLegend();
    return;
  }
  // Legend and filter body gain the ACMA entries once the data lands; both are
  // patched in place so the operator keeps their pan and zoom.
  acmaEnsureCore().then(() => {
    if (state.activeTab === 'stations' && state.map) acmaAfterLoad();
  }).catch(() => rerenderAcmaFilterBlock());
  rerenderAcmaFilterBlock();
}

function acmaSelectAnchor(id) {
  state.acma.selectedAnchorId = id || null;
  refreshAcmaLayer();
  rerenderAcmaFilterBlock();
}

// Link appended to MegaNet repeater popups on the map: "N RF threats".
function acmaRepeaterPopupExtra(s) {
  const A = state.acma;
  if (!state.filters.acma.show || !A.loaded) return '';
  const a = A.anchorById[s.id];
  if (!a || !a.threats.length) return '';
  return `<br><button type="button" class="link-btn mn-pop-line"
    onclick="acmaSelectAnchor('${escAttr(s.id)}')">⚠ ${a.threats.length} RF threat candidates — filter map</button>`;
}

// ── map layer ──

// Trim to a marker/line budget without letting one mechanism eat the lot.
//
// A flat "top N by score" cut looks fair and isn't: co-site desense outnumbers
// every other mechanism roughly 8:1 in the RRL extract and its scores sit at the
// top of the range (same site ⇒ no distance discount), so the first ~1300 devices
// by score are all co-site. With a 500-pin cap that meant the map only ever drew
// brown squares — co-channel, IMD and harmonic pins were filtered in, ranked, and
// then cut, so ticking their boxes did nothing until co-site desense was ticked
// off. Deal one item per mechanism per round instead, highest score first within
// each: a crowded mechanism loses its tail rather than erasing the rare ones, and
// mechanisms with fewer devices than the budget always draw in full.
//
// `items` must already be sorted best-first; the returned subset keeps that order.
function acmaCapByMechanism(items, cap, mechOf) {
  if (items.length <= cap) return items;
  const queues = new Map();
  items.forEach((it, i) => {
    const k = mechOf(it);
    if (!queues.has(k)) queues.set(k, []);
    queues.get(k).push(i);
  });
  const lists = [...queues.values()];
  const picked = [];
  for (let round = 0; picked.length < cap; round++) {
    let drew = false;
    for (const l of lists) {
      if (round >= l.length) continue;
      picked.push(l[round]);
      drew = true;
      if (picked.length >= cap) break;
    }
    if (!drew) break;             // every queue exhausted
  }
  return picked.sort((a, b) => a - b).map(i => items[i]);
}

function refreshAcmaLayer() {
  const A = state.acma, map = state.map;
  if (!map) return;
  MapSpider.reset();                 // fanned pins go home before any are removed
  ['layer', 'beamLayer', 'linkLayer', 'hiLayer'].forEach(k => {
    if (A[k]) { A[k].remove(); A[k] = null; }
  });
  const f = state.filters.acma;
  if (!f.show || !A.loaded) { MapSpider.setPins('acma', []); acmaUpdateShownNote(0, 0); return; }

  const visible = acmaVisibleThreats();

  // one marker per device, driven by its top-scoring visible threat
  const byDevice = new Map();
  for (const t of visible) {
    const cur = byDevice.get(t.device_id);
    if (!cur || t.score > cur.top.score) {
      byDevice.set(t.device_id, { top: t, all: cur ? cur.all : [] });
    }
    byDevice.get(t.device_id).all.push(t);
  }
  const devices = [...byDevice.values()].sort((a, b) => b.top.score - a.top.score);
  const shown = acmaCapByMechanism(devices, ACMA_MARKER_CAP, d => d.top.mechanism);
  acmaUpdateShownNote(shown.length, devices.length);

  A.layer = L.layerGroup().addTo(map);
  const acmaPins = [];
  for (const d of shown) {
    const t = d.top;
    const site = A.siteById[t.site_id];
    if (!site) continue;
    const mech = ACMA_MECH[t.mechanism] || { label: t.mechanism, color: '#666' };
    const icon = acmaSquareIcon(acmaPinPx(t.score), t.meganet ? ' mn' : '', acmaMechVar(t.mechanism));
    const m = L.marker([site.lat, site.lon], { icon }).addTo(A.layer);
    // The popup's words when it opens, not for all 500 squares on every draw
    // of the Stations map.
    m.bindPopup(() => acmaPopupHtml(d, site), { maxWidth: 300 });
    m.on('click', () => acmaHighlightDevice(t.device_id));
    // A divIcon marker is a keyboard stop Leaflet's `alt` option cannot name —
    // `alt` reaches IMG icons only, and this one is a <div>. Up to 500 of these
    // are on the map at once, so unnamed they are 500 unnamed tab stops between
    // the map and everything under it (#139 found the same on the Workbench's
    // threat squares; #140 again on the Ghosting Graph's repeaters).
    const pinEl = m.getElement();
    if (pinEl) pinEl.setAttribute('aria-label',
      `${t.client || 'Unknown licensee'} — ${mech.label}, score ${t.score}, `
      + `${t.distance_km} km from ${t.anchor_name}`);
    // Its hover name, bound the first time the pointer or the keyboard comes
    // to it and Leaflet's own after that: a tooltip and its listeners for each
    // of 500 squares were a third of a second of a slow laptop's Stations tab,
    // every time it opened, for the few anybody points at.
    const tip = `${esc(t.client || 'Unknown licensee')} · ${mech.label} · ${t.score}`;
    const wantTip = () => {
      m.off('mouseover', wantTip);
      if (pinEl) pinEl.removeEventListener('focus', wantTip);
      if (m.getTooltip() || !m._map) return;
      m.bindTooltip(tip, { direction: 'top', offset: [0, -ACMA_PIN_HIT_PX / 2] });
      m.openTooltip();
    };
    m.on('mouseover', wantTip);
    if (pinEl) pinEl.addEventListener('focus', wantTip);
    acmaPins.push(m);
  }
  // Several licensed devices commonly share one site, so these are the pins that
  // most need fanning out.
  MapSpider.setPins('acma', acmaPins);

  if (f.showLinks) {
    A.linkLayer = L.layerGroup().addTo(map);
    const links = acmaCapByMechanism(
      visible.slice().sort((a, b) => b.score - a.score), ACMA_LINK_CAP, t => t.mechanism);
    for (const t of links) {
      const site = A.siteById[t.site_id], a = A.anchorById[t.anchor_id];
      if (!site || !a) continue;
      L.polyline([[site.lat, site.lon], [a.lat, a.lon]], {
        color: acmaMechColor(t.mechanism),
        weight: 1.2, dashArray: '4 4',
        opacity: 0.15 + 0.55 * Math.min(1, t.score / 70),
      }).addTo(A.linkLayer);
    }
  }

  if (f.showBeams) {
    if (!A.devLoaded) {
      acmaEnsureDevices().then(() => refreshAcmaLayer()).catch(() => {});
    } else {
      A.beamLayer = L.layerGroup().addTo(map);
      for (const d of shown) {
        const dev = A.deviceById[d.top.device_id];
        const site = A.siteById[d.top.site_id];
        const ant = dev && dev.ant ? A.antById[dev.ant] : null;
        if (!dev || !site || dev.az == null || !ant || !ant.h_bw || ant.h_bw <= 0 || ant.h_bw >= 360) continue;
        const poly = acmaBeamPolygon(site.lat, site.lon, dev.az, Math.min(ant.h_bw, 120),
                                     acmaBeamRangeKm(dev.eirp_w));
        L.polygon(poly, {
          color: acmaMechColor(d.top.mechanism),
          weight: 1, fillOpacity: 0.08, opacity: 0.5,
        }).addTo(A.beamLayer);
      }
    }
  }
}

function acmaUpdateShownNote(shown, total) {
  const el = document.getElementById('acma-shown');
  if (el) el.textContent = total > shown
    ? `showing ${shown} of ${total} transmitters (top by score, shared across mechanisms)`
    : `${total} transmitters shown`;
}

function acmaBeamRangeKm(eirpW) {
  if (!eirpW || eirpW <= 1) return 1.5;
  return Math.max(1.5, Math.min(12, 2 + 2.5 * Math.log10(eirpW)));
}

function acmaBeamPolygon(lat, lon, azDeg, widthDeg, rangeKm) {
  const pts = [[lat, lon]];
  const degLat = rangeKm / 110.574;
  const degLon = rangeKm / (111.320 * Math.cos(lat * Math.PI / 180));
  for (let a = azDeg - widthDeg / 2; a <= azDeg + widthDeg / 2 + 0.01; a += Math.max(2, widthDeg / 12)) {
    const rad = a * Math.PI / 180;
    pts.push([lat + Math.cos(rad) * degLat, lon + Math.sin(rad) * degLon]);
  }
  pts.push([lat, lon]);
  return pts;
}

// Emphasised links from one device to every repeater it threatens.
function acmaHighlightDevice(deviceId) {
  const A = state.acma, map = state.map;
  if (!map || !A.loaded) return;
  acmaClearHighlight();
  A.hiLayer = L.layerGroup().addTo(map);
  for (const t of acmaVisibleThreats()) {
    if (t.device_id !== deviceId) continue;
    const site = A.siteById[t.site_id], a = A.anchorById[t.anchor_id];
    if (!site || !a) continue;
    L.polyline([[site.lat, site.lon], [a.lat, a.lon]], {
      color: acmaMechColor(t.mechanism),
      weight: 3, opacity: 0.9,
    }).addTo(A.hiLayer);
  }
}

function acmaClearHighlight() {
  if (state.acma.hiLayer) { state.acma.hiLayer.remove(); state.acma.hiLayer = null; }
}

// ── popup + transmitter card ──

function acmaPopupHtml(d, site) {
  const t = d.top;
  const mech = ACMA_MECH[t.mechanism] || { label: t.mechanism, color: '#666' };
  const others = d.all.length - 1;
  return `
    <strong>${esc((site && site.name) || 'Unknown site')}</strong><br>
    <span class="mn-pop-line">${esc(t.client || 'Unknown licensee')} · score ${t.score}</span><br>
    <span class="mn-pop-pill" style="--pill:${acmaMechVar(t.mechanism)};--pill-ink:${acmaMechInkVar(t.mechanism)}">${mech.label}</span>
    ${t.meganet ? '<span class="badge">Flood-Net licence</span>' : ''}<br>
    <span class="mn-pop-line">${esc(t.detail)}</span><br>
    <span class="mn-pop-line">${t.f_mhz != null ? t.f_mhz.toFixed(4) + ' MHz · ' : ''}${t.distance_km} km @ ${t.bearing_deg}° from ${esc(t.anchor_name)}</span><br>
    <span class="mn-pop-line">Licence ${esc(t.lic || '?')}${t.expiry ? ' · expires ' + esc(t.expiry) : ''}${t.inactive ? ' · <strong>not current</strong>' : ''}</span>
    ${others > 0 ? `<br><span class="small">+${others} more mechanism/repeater match${others > 1 ? 'es' : ''}</span>` : ''}<br>
    <button type="button" class="link-btn" onclick="showAcmaCard('${escAttr(t.device_id)}','${escAttr(t.anchor_id)}')">Full details →</button>`;
}

// ── the transmitter card, and where it belongs (#138) ────────────────────────
// This card renders on three tabs owned by three different U-issues — the
// Stations map (#136), RF Changes (#138) and the Interference Workbench (#139)
// — which is why #138's issue text calls it "the likely collision point" and
// asks for a boundary to be agreed before anyone starts. The boundary that was
// agreed is that there is no boundary to draw through the card itself: a
// surface three tabs render is not any tab's, it is shared furniture, and the
// answer is the one #141 reached about the chart pattern — apply it once rather
// than negotiate it three times. So #138 converted it, and #136 and #139
// inherit it converted. What #136 still owns is everything *around* it on the
// map: the filters panel, the layer, the pins and the legend.
//
// Opening it moves focus into it and Escape closes it back to whatever opened
// it. Before this it was a panel that appeared over the page with the close
// button unreachable from a keyboard on the two long tabs where it is
// `position: fixed` — you could open a card and not be able to shut it.
function showAcmaCard(deviceId, anchorId) {
  state.acma.cardDeviceId = deviceId;
  state.acma.cardAnchorId = anchorId || null;
  state.acma.cardOpener = document.activeElement;
  // One card over the map at a time (#175) — the station card and What is
  // here share this rectangle. Closed without refocusing: nobody asked them
  // to close, so they have no business moving the cursor. On the two tabs
  // without a station card, closeStnCard finds no element and does nothing.
  // (The radio path card is not over the map any more: it is in the path
  // tools, and stays open beside this one.)
  closeStnCard(false);
  MapHere.close();
  const el = document.getElementById('acma-card');
  if (el) {
    el.hidden = false;
    el.innerHTML = '<p class="small acma-card-note">Loading transmitter details…</p>';
  }
  acmaEnsureDevices().then(() => renderAcmaCard()).catch(err => {
    if (el) el.innerHTML = `<p class="small acma-card-note">
      Device detail unavailable (${esc(err.message)}).</p>`;
  });
  acmaHighlightDevice(deviceId);
}

// Escape closes the card from anywhere inside it. Registered on the card rather
// than on the document: three tabs render one, and a global key handler would
// have to know which of them is open.
function acmaCardKey(e) {
  if (e.key === 'Escape') { e.stopPropagation(); closeAcmaCard(); }
}

// `refocus` is false only when another map card is closing this one on its
// way open (#175); every zero-argument call is a person, or the layer going
// away, and gets the focus restore.
function closeAcmaCard(refocus = true) {
  state.acma.cardDeviceId = null;
  const el = document.getElementById('acma-card');
  if (el) { el.hidden = true; el.innerHTML = ''; }
  acmaClearHighlight();
  // Back to whatever opened it — a table row's button, a chart mark, a map pin.
  // A card that closes to <body> loses a keyboard user their place in a
  // thousand-row table.
  const back = state.acma.cardOpener;
  state.acma.cardOpener = null;
  if (refocus && back && document.contains(back) && typeof back.focus === 'function') back.focus();
}

function acmaCardRow(label, value) {
  return value == null || value === '' ? '' :
    `<div class="acma-row"><span>${label}</span><span>${value}</span></div>`;
}

function renderAcmaCard() {
  const A = state.acma;
  const el = document.getElementById('acma-card');
  const dev = A.deviceById[A.cardDeviceId];
  if (!el || !dev) return;
  const site   = A.siteById[dev.site_id] || {};
  const lic    = A.licById[dev.lic] || {};
  const client = A.clientById[lic.client_no] || {};
  const ant    = dev.ant ? (A.antById[dev.ant] || {}) : {};
  const myThreats = A.flat.filter(t => t.device_id === dev.id);
  const top = myThreats.slice().sort((a, b) => b.score - a.score)[0];
  const seg = dev.f_mhz != null ? vhfSegment(dev.f_mhz) : null;
  const noteIdxs = [...new Set([...(dev.notes || []), ...(lic.notes || [])])];
  const notes = noteIdxs.map(i => A.texts[i]).filter(Boolean);
  const cosited = (A.devicesBySite[dev.site_id] || []).filter(d => d.id !== dev.id);
  const partnerIds = new Set();
  (A.pairsByDevice[dev.id] || []).forEach(p => { partnerIds.add(p.a === dev.id ? p.b : p.a); });
  const anchor = A.cardAnchorId ? A.anchorById[A.cardAnchorId] : null;
  const distLine = anchor && top
    ? `${top.distance_km} km @ ${String(top.bearing_deg).padStart(3, '0')}° from ${esc(anchor.name)}` : null;

  el.hidden = false;
  el.innerHTML = `
    <div class="acma-card-head">
      <span>
        <strong id="acma-card-title">${esc(site.name || 'Unknown site')}</strong><br>
        <span class="small txt-muted">${esc(client.trading || client.name || 'Unknown licensee')}</span>
      </span>
      <span>${top ? `score ${top.score}` : ''}
        <button type="button" onclick="closeAcmaCard()"
                aria-label="Close the transmitter details"><span aria-hidden="true">×</span></button></span>
    </div>
    ${myThreats.length ? `
      <div class="acma-sect">
        ${myThreats.sort((a, b) => b.score - a.score).map(t => {
          const m = ACMA_MECH[t.mechanism] || { label: t.mechanism };
          return `<div class="small acma-mech-row">
            <span class="legend-sq" style="--dot:${acmaMechVar(t.mechanism)}"></span>
            <strong>${m.label}</strong> ${t.score} vs ${esc(t.anchor_name)}<br>
            <span class="txt-muted">${esc(t.detail)} —
              w ${t.components.mechanism_weight} × dist ${t.components.distance_factor}
              × pwr ${t.components.power_factor} × LOS ${t.components.los_factor}</span>
          </div>`;
        }).join('')}
      </div>` : ''}
    <div class="acma-sect"><h4>RF</h4>
      ${acmaCardRow('Frequency', dev.f_mhz != null ? dev.f_mhz.toFixed(4) + ' MHz' : null)}
      ${acmaCardRow('Bandwidth', dev.bw_khz != null ? dev.bw_khz + ' kHz' : null)}
      ${acmaCardRow('Emission', esc(dev.emission))}
      ${acmaCardRow('TX power', dev.tx_w != null ? dev.tx_w + ' W' : null)}
      ${acmaCardRow('EIRP', dev.eirp_w != null ? dev.eirp_w + ' W' : null)}
      ${acmaCardRow('Segment', seg ? `${seg.seg} — ${esc(seg.alloc)}` : null)}
      ${acmaCardRow('Mode', esc(dev.mode))}
      ${acmaCardRow('Operation hours', esc(dev.hours === '00:00-23:59' ? 'Continuous' : dev.hours))}
      ${acmaCardRow('Station class', esc(dev.station_class))}
      ${acmaCardRow('Authorised', esc(dev.authorised))}
    </div>
    ${Object.keys(ant).length ? `
    <div class="acma-sect"><h4>Antenna</h4>
      ${acmaCardRow('Type / model', esc([ant.type, ant.manufacturer, ant.model].filter(Boolean).join(' · ')))}
      ${acmaCardRow('Height', dev.height_m != null ? dev.height_m + ' m' : null)}
      ${acmaCardRow('Gain', ant.gain_dbi != null && isFinite(ant.gain_dbi)
        // In dBd, like every gain in the app (lbFmtDbd), and the dBi the
        // register holds it in beside it.
        ? `${lbFmtDbd(Number(ant.gain_dbi))} · ${ant.gain_dbi} dBi as licensed` : null)}
      ${acmaCardRow('Azimuth / tilt', dev.az != null ? `${dev.az}° / ${dev.tilt != null ? dev.tilt + '°' : '—'}` : null)}
      ${acmaCardRow('H-beamwidth', ant.h_bw ? ant.h_bw + '°' : null)}
      ${acmaCardRow('Polarisation', esc(dev.pol))}
      ${acmaCardRow('Feeder loss', dev.feeder_db != null ? dev.feeder_db + ' dB' : null)}
    </div>` : ''}
    <div class="acma-sect"><h4>Site</h4>
      ${acmaCardRow('Elevation', site.elevation_m != null ? site.elevation_m + ' m' : null)}
      ${acmaCardRow('Coordinate precision', esc(site.precision))}
      ${acmaCardRow('Devices at site', site.device_count)}
      ${acmaCardRow('Distance', distLine)}
      ${acmaCardRow('Line of sight', top ? 'not assessed' : null)}
    </div>
    <div class="acma-sect"><h4>Licence</h4>
      ${acmaCardRow('Licence no.', esc(dev.lic))}
      ${acmaCardRow('Status', esc(lic.status))}
      ${acmaCardRow('Type', esc(lic.type))}
      ${acmaCardRow('Category', esc(lic.category))}
      ${acmaCardRow('Service', esc(dev.service || lic.service))}
      ${acmaCardRow('Subservice', esc(dev.subservice || lic.subservice))}
      ${acmaCardRow('Issued', esc(lic.issued))}
      ${acmaCardRow('Expires', esc(lic.expiry))}
      ${acmaCardRow('Callsign', esc(dev.callsign))}
    </div>
    <div class="acma-sect"><h4>Licensee</h4>
      ${acmaCardRow('Client', esc(client.name))}
      ${acmaCardRow('Trading as', esc(client.trading))}
      ${acmaCardRow('ABN / ACN', esc([client.abn, client.acn].filter(Boolean).join(' / ')))}
      ${acmaCardRow('Industry', esc(client.industry))}
      ${acmaCardRow('Client type', esc(client.type))}
      ${acmaCardRow('Postal', esc(client.postal))}
    </div>
    ${notes.length ? `
    <div class="acma-sect"><h4>Conditions &amp; advisory notes (${notes.length})</h4>
      ${notes.map(n => `
        <details class="small acma-note">
          <summary>${esc(n.title || n.cat || 'Note')}</summary>
          <div class="acma-note-body txt-muted">${esc(n.text || '')}</div>
        </details>`).join('')}
    </div>` : ''}
    ${cosited.length ? `
    <div class="acma-sect">
      <details class="acma-cosited">
        <summary><h4>Co-sited devices (${cosited.length})</h4></summary>
        ${cosited.sort((a, b) => (a.f_mhz || 0) - (b.f_mhz || 0)).map(d => `
          <div class="small acma-mech-row">
            <button type="button" class="link-btn"
                    onclick="showAcmaCard('${escAttr(d.id)}','${escAttr(A.cardAnchorId || '')}')"
                    aria-label="Show the details for the ${d.f_mhz != null ? d.f_mhz.toFixed(4) + ' MHz' : 'unknown'} device at this site">
              ${d.f_mhz != null ? d.f_mhz.toFixed(4) + ' MHz' : '?'}</button>
            ${esc(d.emission || '')} ${d.eirp_w != null ? '· ' + d.eirp_w + ' W EIRP' : ''}
            ${partnerIds.has(d.id) ? '<span class="badge">IMD partner</span>' : ''}
          </div>`).join('')}
      </details>
    </div>` : ''}
    <p class="small acma-card-note">
      ACMA RRL data (CC BY 4.0), extract ${esc((A.threats.meta || {}).source_date || '')}.
      Not to be used for unsolicited contact (Spam Act 2003 / DNCR Act 2006).
    </p>`;
  // Parts 2 and 3 of opening a card: it names itself, and focus goes into it —
  // otherwise a card that has just appeared over the page is announced as
  // nothing and Tab carries on from wherever the row was.
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-labelledby', 'acma-card-title');
  el.setAttribute('tabindex', '-1');
  el.onkeydown = acmaCardKey;
  el.focus();
}

// ── RF Environment tab ──
//
// ── U3 (#138): layout, mobile and accessibility ──────────────────────────────
// What this tab was: a `.stack` with an inline gutter, a control row written out
// inline, two tables with no caption, no scope and nine mouse-only sort headers
// between them, a strip plot in a `div{overflow-x:auto}` no keyboard could
// scroll, an hour histogram made of 24 inline-styled divs, and 1,000 legend
// swatches each carrying its own `background:` literal.
//
// What it is now is #109's system applied, plus the three additions #138 made
// *to* that system rather than to this tab (all three are in
// docs/design-system.md, patterns 10 and 11 and the ACMA-boundary note):
//
//   A sortable header is a button, and the <th> carries aria-sort. Every column
//   on both tables here could only be re-sorted with a mouse, and a screen
//   reader was never told the table was sorted at all.
//
//   A graphic wider than its column scrolls in a named region. Pattern 7a for
//   something that is not a table, with #141's split kept: the scroller is the
//   control and takes the tab stop, the <svg> is the picture and takes the
//   numbers.
//
//   The ACMA mechanism palette is the document's. Seven literals in core.js,
//   drawn four different ways and none of them able to follow the theme.
//
// Both graphics get the full three-part chart answer (§3): a name carrying the
// headline number and rebuilt whenever the picture is, a sentence saying what
// they show, and the data as a real table one activation away.

function renderRfHtml() {
  const A = state.acma;
  if (!A.loaded) {
    return `
      <div class="page" style="--page-max:640px">
        <div class="panel rf-loading">
          <h2>RF Environment</h2>
          <p class="small txt-muted">
            ${A.error ? esc(A.error) : 'Loading ACMA interference data…'}</p>
        </div>
      </div>`;
  }
  const anchors = A.threats.anchors.slice().sort((a, b) => b.threats.length - a.threats.length);
  const sel = state.rf.anchorId;
  const selName = sel ? esc((A.anchorById[sel] || {}).name || sel) : '';
  return `
    <div class="page" style="--page-max:1400px">
      <div class="panel">
        <div class="panel-header"><h2>RF Environment — licensed interference candidates</h2>
          <span class="small txt-muted">ACMA data: ${esc(A.threats.meta.source_date)} · CC BY 4.0</span>
        </div>
        <div class="control-row">
          <label>Repeater
            <select onchange="state.rf.anchorId=this.value;renderMain()">
              <option value="">All (${A.flat.length} threat candidates)</option>
              ${anchors.map(a => `
                <option value="${esc(a.station_id)}" ${sel === a.station_id ? 'selected' : ''}>
                  ${esc(a.name)} (${a.threats.length})</option>`).join('')}
            </select>
          </label>
          <label>Min score
            <input type="number" min="0" max="100" step="5" class="field-num"
                   value="${state.filters.acma.minScore}"
                   onchange="state.filters.acma.minScore=+this.value;renderMain()">
          </label>
          <button type="button" onclick="rfExportCsv()">Export CSV</button>
        </div>
      </div>
      <div class="panel">
        <div class="panel-header"><h3 id="rf-focus-h">${sel
          ? `Licensed carriers around ${selName}’s RX channel`
          : 'Threat candidates by repeater'}</h3></div>
        ${sel ? rfStripPlotHtml(sel) : rfSummaryHtml(anchors)}
      </div>
      <div class="panel">
        <div class="panel-header"><h3 id="rf-table-h">Threat candidates${sel ? ` — ${selName}` : ''}</h3></div>
        <div class="table-wrap tall" id="rf-table-wrap"
             role="region" tabindex="0" aria-labelledby="rf-table-h">${rfTableHtml()}</div>
      </div>
      <div class="panel">
        <div class="panel-header"><h3 id="rf-corr-h">Corruption-time correlation helper</h3></div>
        <p class="small txt-muted">Paste corruption timestamps (one per line,
          any parseable format). Checks whether they cluster in business hours — licensed
          operators with non-continuous operation tend to transmit 07:00–18:00 weekdays.</p>
        <label class="sr-only" for="rf-corr">Corruption timestamps, one per line</label>
        <textarea id="rf-corr" rows="4"
                  placeholder="2026-07-12 09:41&#10;2026-07-12 10:05&#10;…">${esc(state.rf.corrText)}</textarea>
        <div class="button-group rf-analyse"><button type="button" onclick="rfCorrelate()">Analyse</button></div>
        <div id="rf-corr-out" class="small"></div>
      </div>
    </div>`;
}

function initRf() {
  const A = state.acma;
  if (!A.loaded && !A.error) {
    acmaEnsureCore().then(() => { if (state.activeTab === 'rf') renderMain(); })
                    .catch(() => { if (state.activeTab === 'rf') renderMain(); });
  }
  // strip plot carrier ticks want full device detail; refresh once it lands
  if (A.loaded && !A.devLoaded) {
    acmaEnsureDevices().then(() => { if (state.activeTab === 'rf') renderMain(); }).catch(() => {});
  }
}

function rfVisibleRows() {
  const sel = state.rf.anchorId;
  let rows = acmaVisibleThreats(true).filter(t => !sel || t.anchor_id === sel);
  const k = state.rf.sortKey, dir = state.rf.sortDir;
  const val = t => {
    switch (k) {
      case 'anchor':    return t.anchor_name || '';
      case 'mechanism': return t.mechanism;
      case 'f_mhz':     return t.f_mhz || 0;
      case 'delta':     return rfDeltaKhz(t) ?? 1e12;
      case 'distance':  return t.distance_km;
      case 'client':    return t.client || '';
      case 'lic':       return t.lic || '';
      case 'expiry':    return t.expiry || '';
      default:          return t.score;
    }
  };
  rows.sort((a, b) => {
    const va = val(a), vb = val(b);
    return (typeof va === 'string' ? va.localeCompare(vb) : va - vb) * dir;
  });
  return rows;
}

function rfDeltaKhz(t) {
  if (t.rx_mhz == null) return null;
  const f = t.product_mhz != null ? t.product_mhz : t.f_mhz;
  if (f == null) return null;
  return (f - t.rx_mhz) * 1000;
}

function rfSort(key) {
  if (state.rf.sortKey === key) state.rf.sortDir *= -1;
  else { state.rf.sortKey = key; state.rf.sortDir = key === 'score' ? -1 : 1; }
  const wrap = document.getElementById('rf-table-wrap');
  if (wrap) wrap.innerHTML = rfTableHtml();
  // The header the user just pressed has been replaced by an identical one, so
  // focus has to be put back or a keyboard sort drops the user on <body> — the
  // same thing renderTabs() does to the nav, fixed the same way (#109 §4).
  const btn = wrap && wrap.querySelector(`.th-sort[data-key="${CSS.escape(key)}"]`);
  if (btn) btn.focus();
}

// Pattern 10 (#138). The <th> carries aria-sort because that is where the spec
// puts it and because exactly one column may claim it; the button carries the
// press. The arrow is aria-hidden — aria-sort has already said which way, and a
// name reading "Score ▼" makes a screen reader pronounce the glyph.
function rfSortTh(k, label, cls = '') {
  const on = state.rf.sortKey === k;
  const dir = state.rf.sortDir > 0 ? 'ascending' : 'descending';
  return `<th scope="col"${cls ? ` class="${cls}"` : ''}${on ? ` aria-sort="${dir}"` : ''}>
    <button type="button" class="th-sort" data-key="${k}" onclick="rfSort('${k}')">${label}${
      on ? `<span class="th-arrow" aria-hidden="true">${state.rf.sortDir > 0 ? '▲' : '▼'}</span>` : ''}</button></th>`;
}

function rfTableHtml() {
  const rows = rfVisibleRows();
  if (!rows.length) {
    return `<p class="small table-empty">No threat candidates match the current
      filters${state.acma.mechCounts.imd3 ? '' : ' — note: no same-site IMD candidates were found in this extract'}.</p>`;
  }
  const shown = rows.slice(0, 1000);
  return `
    <table class="bf-table">
      <caption class="sr-only">Threat candidates, ${shown.length === rows.length
        ? `${rows.length} rows` : `the first 1,000 of ${rows.length} rows`}, sorted by
        ${esc(RF_SORT_LABEL[state.rf.sortKey] || state.rf.sortKey)},
        ${state.rf.sortDir > 0 ? 'lowest' : 'highest'} first.</caption>
      <thead><tr>
        ${rfSortTh('anchor', 'Repeater')}${rfSortTh('mechanism', 'Mechanism')}${rfSortTh('score', 'Score')}
        ${rfSortTh('f_mhz', 'Freq (MHz)')}${rfSortTh('delta', 'Δ (kHz)')}${rfSortTh('distance', 'Dist (km)')}
        <th scope="col">LOS</th>${rfSortTh('client', 'Licensee')}${rfSortTh('lic', 'Licence', 'col-optional')}
        ${rfSortTh('expiry', 'Expiry', 'col-optional')}<th scope="col"><span class="sr-only">On the map</span></th>
      </tr></thead>
      <tbody>
        ${shown.map(t => {
          const m = ACMA_MECH[t.mechanism] || { label: t.mechanism };
          const dk = rfDeltaKhz(t);
          return `<tr>
            <td class="small">${esc(t.anchor_name)}</td>
            <td class="small"><span class="legend-sq" style="--dot:${acmaMechVar(t.mechanism)}"></span> ${m.label}</td>
            <td>${t.score}</td>
            <td class="small">${t.f_mhz != null ? t.f_mhz.toFixed(4) : ''}</td>
            <td class="small" title="${esc(t.detail)}">${dk != null ? dk.toFixed(1) : ''}</td>
            <td class="small">${t.distance_km}</td>
            <td class="small">${rfLosCell(t.los)}</td>
            <td class="small">${esc(t.client || '')}${t.meganet ? ' <span class="badge">Flood-Net</span>' : ''}</td>
            <td class="small col-optional">${esc(t.lic || '')}</td>
            <td class="small col-optional">${esc(t.expiry || '')}${t.inactive
              ? ' <span class="txt-warn" title="Licence is not current">⚠<span class="sr-only"> not current</span></span>' : ''}</td>
            <td><button type="button" class="link-btn"
                    onclick="rfShowOnMap('${escAttr(t.device_id)}','${escAttr(t.anchor_id)}')"
                    aria-label="Show ${escAttr(t.client || 'this transmitter')}${
                      t.f_mhz != null ? ` at ${t.f_mhz.toFixed(4)} MHz` : ''} on the Stations map">map</button></td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
    ${rows.length > shown.length ? `<p class="small table-empty txt-muted">Showing 1,000 of
      ${rows.length} — tighten the filters or export the CSV for the rest.</p>` : ''}`;
}

// A tick and a cross are two glyphs a screen reader reads as "check mark" and
// "multiplication x", which is not what this column means and, at "not
// assessed", not even close. The glyph is decoration and the word is the cell.
function rfLosCell(los) {
  if (los === true)  return '<span aria-hidden="true">✓</span><span class="sr-only">line of sight</span>';
  if (los === false) return '<span aria-hidden="true">✗</span><span class="sr-only">no line of sight</span>';
  return '<span aria-hidden="true">—</span><span class="sr-only">not assessed</span>';
}

const RF_SORT_LABEL = {
  anchor: 'repeater', mechanism: 'mechanism', score: 'score', f_mhz: 'frequency',
  delta: 'frequency offset', distance: 'distance', client: 'licensee',
  lic: 'licence', expiry: 'expiry',
};

function rfSummaryHtml(anchors) {
  const withThreats = anchors.filter(a => a.threats.length);
  const mechs = Object.entries(ACMA_MECH).filter(([k]) => state.acma.mechCounts[k]);
  const total = withThreats.reduce((n, a) => n + a.threats.length, 0);
  return `
    <div class="table-wrap medium" role="region" tabindex="0" aria-labelledby="rf-focus-h">
      <table class="bf-table">
        <caption class="sr-only">${withThreats.length} repeaters with threat candidates,
          ${total} candidates in total, most first. Choose a repeater's name to look at it on
          its own.</caption>
        <thead><tr><th scope="col">Repeater</th><th scope="col">RX (MHz)</th><th scope="col">Total</th>
          ${mechs.map(([, m]) => `<th scope="col" class="small">${m.label}</th>`).join('')}
          <th scope="col">Top score</th></tr></thead>
        <tbody>
          ${withThreats.map(a => {
            const by = {};
            a.threats.forEach(t => { by[t.mechanism] = (by[t.mechanism] || 0) + 1; });
            const top = a.threats.length ? Math.max(...a.threats.map(t => t.score)) : '';
            return `<tr class="row-link" onclick="state.rf.anchorId='${escAttr(a.station_id)}';renderMain()">
              <td><button type="button" class="row-open"
                      onclick="event.stopPropagation();state.rf.anchorId='${escAttr(a.station_id)}';renderMain()"
                      title="Look at ${escAttr(a.name)} on its own">${esc(a.name)}</button></td>
              <td class="small">${a.rx_mhz ?? ''}</td>
              <td><strong>${a.threats.length}</strong></td>
              ${mechs.map(([k]) => `<td class="small">${by[k] || ''}</td>`).join('')}
              <td class="small">${top}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
}

// Frequency-axis strip plot: RX channel centre line, nearby licensed carriers
// as ticks coloured by band-plan segment (threat mechanisms override).
//
// The numbers, once, so the picture, its name and the table under it cannot
// disagree — the shape #141 arrived at for the ARRO chart, and the reason is the
// same: three places were computing "how many carriers" and the accessible name
// was the one that had stopped.
function rfStripFacts(anchorId) {
  const A = state.acma;
  const a = A.anchorById[anchorId];
  if (!a || a.rx_mhz == null) return null;
  const rx = a.rx_mhz, span = 0.6;                     // ±0.6 MHz window
  const lo = rx - span, hi = rx + span;

  const threatsByDev = {};
  a.threats.forEach(t => { threatsByDev[t.device_id] = t; });

  let carriers = [];
  if (A.devLoaded) {
    const seen = new Set();
    for (const d of Object.values(A.deviceById)) {
      if (d.f_mhz == null || d.f_mhz < lo || d.f_mhz > hi) continue;
      const site = A.siteById[d.site_id];
      if (!site) continue;
      const dk = acmaHaversineKm(site.lat, site.lon, a.lat, a.lon);
      if (dk > state.filters.acma.radiusKm) continue;
      const key = d.f_mhz.toFixed(4) + '|' + d.site_id;
      if (seen.has(key)) continue;
      seen.add(key);
      carriers.push({ f: d.f_mhz, id: d.id, dk, site: site.name || d.site_id,
                      client: d.id in threatsByDev ? threatsByDev[d.id].client : null });
    }
  } else {
    carriers = a.threats.filter(t => t.f_mhz != null && t.f_mhz >= lo && t.f_mhz <= hi)
      .map(t => ({ f: t.f_mhz, id: t.device_id, dk: t.distance_km,
                   site: (A.siteById[t.site_id] || {}).name || t.site_id, client: t.client }));
  }
  carriers.sort((p, q) => p.f - q.f);
  const threats = carriers.filter(c => threatsByDev[c.id]);
  const nearest = carriers.length
    ? carriers.reduce((best, c) => Math.abs(c.f - rx) < Math.abs(best.f - rx) ? c : best) : null;
  return { a, rx, span, lo, hi, carriers, threats, threatsByDev, nearest,
           devLoaded: A.devLoaded, radiusKm: state.filters.acma.radiusKm };
}

// Parts 1 and 2 of the chart pattern. Rebuilt from the facts on every render,
// which is what makes it a name rather than a caption — the old one said
// "Licensed carriers near X RX channel" whether it was drawing two ticks or two
// hundred, and whether the nearest was 4 kHz away or 400.
function rfStripName(f) {
  const kHz = f.nearest ? Math.abs(f.nearest.f - f.rx) * 1000 : null;
  return `Frequency strip plot, ${f.carriers.length} licensed carrier${f.carriers.length === 1 ? '' : 's'} `
       + `within ±${f.span} MHz of ${f.a.name}’s ${f.rx} MHz receive channel and `
       + `${f.radiusKm} km of it, ${f.threats.length} of them classified as threat candidates. `
       + (kHz == null ? 'Nothing in the window. '
          : `The closest sits ${kHz.toFixed(1)} kHz away${f.nearest.client ? `, ${f.nearest.client}` : ''}. `)
       + 'Every carrier is listed in the table under the plot.';
}

function rfStripPlotHtml(anchorId) {
  const f = rfStripFacts(anchorId);
  if (!f) return '';
  const { a, rx, lo, hi, carriers, threatsByDev } = f;
  const W = 900, H = 90, pad = 30;
  const x = q => pad + (q - lo) / (hi - lo) * (W - 2 * pad);
  const grey = cssVar('--muted', '#9aa7b3');

  const segBands = VHF_SEGMENTS.filter(s => s.hi > lo && s.lo < hi).map(s => `
    <rect x="${x(Math.max(s.lo, lo))}" y="20" width="${x(Math.min(s.hi, hi)) - x(Math.max(s.lo, lo))}"
          height="${H - 40}" fill="${s.seg === 'F' ? 'rgba(2,136,209,.08)' : 'rgba(128,128,128,.05)'}">
      <title>Segment ${s.seg}: ${esc(s.alloc)}</title></rect>
    <text x="${x(Math.max(s.lo, lo)) + 3}" y="16" font-size="9" class="chart-muted">${s.seg}</text>`).join('');

  const ticks = carriers.map(c => {
    const t = threatsByDev[c.id];
    // A presentation attribute, so the token has to be resolved rather than
    // referenced — `stroke="var(--acma-mech-imd3)"` draws nothing at all.
    const color = t ? acmaMechColor(t.mechanism) : grey;
    const hgt = t ? 34 : 22;
    return `<line x1="${x(c.f)}" y1="${H - 20}" x2="${x(c.f)}" y2="${H - 20 - hgt}"
      stroke="${color}" stroke-width="${t ? 2.5 : 1.2}">
      <title>${c.f.toFixed(4)} MHz · ${c.dk.toFixed(1)} km${c.client ? ' · ' + esc(c.client) : ''}${t ? ' · ' + (ACMA_MECH[t.mechanism] || {}).label + ' ' + t.score : ''}</title></line>`;
  }).join('');

  const marker = cssVar('--chart-marker', '#c62828');
  return `
    <div class="chart-scroll" role="region" tabindex="0"
         aria-label="Strip plot, ${f.span * 2} MHz wide — scroll sideways to read the whole span. The picture inside describes itself.">
      <svg viewBox="0 0 ${W} ${H}" class="rf-strip-svg" role="img"
           aria-label="${escAttr(rfStripName(f))}">
        ${segBands}
        <line x1="${pad}" y1="${H - 20}" x2="${W - pad}" y2="${H - 20}" class="chart-line" stroke-width="1"/>
        ${[lo, rx - 0.3, rx, rx + 0.3, hi].map(q => `
          <text x="${x(q)}" y="${H - 6}" font-size="10" text-anchor="middle" class="chart-muted">${q.toFixed(3)}</text>`).join('')}
        ${ticks}
        <line x1="${x(rx)}" y1="10" x2="${x(rx)}" y2="${H - 20}" stroke="${marker}" stroke-width="1.5" stroke-dasharray="5 3"/>
        <text x="${x(rx)}" y="9" font-size="10" text-anchor="middle" fill="${marker}">RX ${rx}</text>
      </svg>
    </div>
    <p class="small txt-muted">${carriers.length} licensed carriers within
      ±${f.span} MHz and ${f.radiusKm} km${f.devLoaded ? '' : ' (threat candidates only — full carrier set loads with device detail)'}.
      Tall coloured ticks are classified threats; grey ticks are other licensed users.</p>
    ${rfStripTableHtml(f)}`;
}

// Part 3: the data, as a real table, one activation away. A <details> rather
// than a second panel, because it is the same carriers a second way and not a
// second thing to read. No cap and no floor note needed — the window is ±0.6 MHz
// inside one radius, which is tens of rows and not thousands.
function rfStripTableHtml(f) {
  if (!f.carriers.length) return '';
  return `
    <details class="rf-strip-table">
      <summary>The ${f.carriers.length} carriers in the plot, as a table</summary>
      <div class="table-wrap medium" role="region" tabindex="0"
           aria-labelledby="rf-strip-cap">
        <table class="bf-table">
          <caption id="rf-strip-cap">Licensed carriers within ±${f.span} MHz of
            ${esc(f.a.name)}’s ${f.rx} MHz receive channel, closest frequency first.</caption>
          <thead><tr>
            <th scope="col">Freq (MHz)</th><th scope="col">Δ from RX (kHz)</th>
            <th scope="col">Dist (km)</th><th scope="col">Licensee</th>
            <th scope="col">Site</th><th scope="col">Classified as</th>
          </tr></thead>
          <tbody>
            ${f.carriers.map(c => {
              const t = f.threatsByDev[c.id];
              const m = t ? (ACMA_MECH[t.mechanism] || { label: t.mechanism }) : null;
              return `<tr>
                <td class="small">${c.f.toFixed(4)}</td>
                <td class="small">${((c.f - f.rx) * 1000).toFixed(1)}</td>
                <td class="small">${c.dk.toFixed(1)}</td>
                <td class="small">${esc(c.client || '—')}</td>
                <td class="small">${esc(c.site || '')}</td>
                <td class="small">${m
                  ? `<span class="legend-sq" style="--dot:${acmaMechVar(t.mechanism)}"></span> ${m.label} ${t.score}`
                  : '<span class="txt-muted">other licensed user</span>'}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </details>`;
}

function rfShowOnMap(deviceId, anchorId) {
  state.filters.acma.show = true;
  acmaEnsureCore().then(() => {
    switchTab('stations');
    showAcmaCard(deviceId, anchorId);
  }).catch(() => {});
}

function rfExportCsv() {
  const rows = rfVisibleRows();
  const head = ['repeater', 'rx_mhz', 'mechanism', 'score', 'freq_mhz', 'product_mhz', 'delta_khz',
                'distance_km', 'bearing_deg', 'los', 'licensee', 'licence', 'expiry', 'current',
                'floodnet_own_licence', 'device_id', 'site_id', 'detail'];
  const lines = [head.join(',')];
  for (const t of rows) {
    const dk = rfDeltaKhz(t);
    lines.push([
      csvEscape(t.anchor_name), t.rx_mhz ?? '', t.mechanism, t.score,
      t.f_mhz ?? '', t.product_mhz ?? '', dk != null ? dk.toFixed(2) : '',
      t.distance_km, t.bearing_deg, t.los == null ? 'not_assessed' : t.los,
      csvEscape(t.client || ''), csvEscape(t.lic || ''), t.expiry || '',
      t.inactive ? 'no' : 'yes', t.meganet ? 'yes' : '',
      t.device_id, t.site_id, csvEscape(t.detail),
    ].join(','));
  }
  dlText(`acma-threats-${new Date().toISOString().slice(0, 10)}.csv`, lines.join('\n'));
}

function rfCorrelate() {
  const el = document.getElementById('rf-corr-out');
  const txt = (document.getElementById('rf-corr') || {}).value || '';
  state.rf.corrText = txt;
  const stamps = txt.split('\n').map(l => l.trim()).filter(Boolean)
    .map(l => new Date(l)).filter(d => !isNaN(d));
  if (!el) return;
  if (!stamps.length) {
    el.innerHTML = '<span class="txt-muted">No parseable timestamps.</span>';
    return;
  }
  const isBiz = d => d.getDay() >= 1 && d.getDay() <= 5 && d.getHours() >= 7 && d.getHours() < 18;
  const biz = stamps.filter(isBiz).length;
  const pct = Math.round(100 * biz / stamps.length);
  // Expected share of a uniform 24×7 distribution that falls in Mon–Fri 07–18: ~33%
  const verdict = pct >= 55
    ? 'Strongly business-hours weighted — consistent with a licensed commercial operator (check non-continuous-hours candidates below).'
    : pct >= 40
      ? 'Mildly business-hours weighted — inconclusive.'
      : 'Not business-hours weighted — points away from office-hours licensees (consider continuous carriers, faulty equipment, or environmental sources).';
  const hourly = new Array(24).fill(0);
  stamps.forEach(d => hourly[d.getHours()]++);
  const maxH = Math.max(...hourly, 1);
  const peak = hourly.indexOf(maxH);
  const hh = h => `${String(h).padStart(2, '0')}:00`;
  // A bar's height is data, so it arrives on the element as a custom property
  // rather than as a declaration — the same distinction the basin fills and the
  // series dots rest on, and the reason this stays inside the no-inline-style
  // rule rather than needing an exemption from it.
  const bars = hourly.map((n, h) => `
    <div class="rf-hour" title="${hh(h)} — ${n}">
      <div class="rf-hour-bar" style="--h:${Math.round(40 * n / maxH)}px"></div>
    </div>`).join('');
  const nonCont = acmaVisibleThreats(true).filter(t => {
    const d = state.acma.deviceById[t.device_id];
    return d && d.hours && d.hours !== '00:00-23:59';
  });
  // The third graphic on this tab, and the same three-part answer as the other
  // two: the strip of bars is a picture with no DOM, so it is one role="img"
  // with a name carrying the numbers, and the counts are a real table under it.
  // It is not interactive, so there is no control to keep separate from it.
  el.innerHTML = `
    <p>${stamps.length} timestamps · <strong>${pct}%</strong> in business hours (Mon–Fri 07:00–18:00;
    a uniform 24×7 source would sit near 33%).<br>${verdict}</p>
    <div class="rf-hours" role="img" aria-label="Bar chart of ${stamps.length} timestamps by hour
      of day. Busiest hour ${hh(peak)} with ${maxH}; ${pct}% of them fall in business hours.
      The counts are in the table below.">${bars}</div>
    <div class="rf-hours-axis small" aria-hidden="true">
      <span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
    <details class="rf-hours-table">
      <summary>The 24 hourly counts, as a table</summary>
      <div class="table-wrap">
        <table>
          <caption class="sr-only">Timestamps by hour of day, local time.</caption>
          <thead><tr><th scope="col">Hour</th><th scope="col">Timestamps</th>
            <th scope="col">Business hours</th></tr></thead>
          <tbody>
            ${hourly.map((n, h) => `<tr><td>${hh(h)}</td><td>${n}</td>
              <td class="small ${h >= 7 && h < 18 ? '' : 'txt-muted'}">${h >= 7 && h < 18 ? 'Mon–Fri' : '—'}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </details>
    ${state.acma.devLoaded
      ? (nonCont.length
          ? `<p>Visible threats with recorded non-continuous hours: ${nonCont.map(t =>
              `${esc(t.client || t.lic)} (${esc((state.acma.deviceById[t.device_id] || {}).hours)})`).join('; ')}</p>`
          : '<p class="txt-muted">No visible threat has recorded non-continuous operating hours (most ACMA records leave hours blank).</p>')
      : '<p class="txt-muted">Open a transmitter card once to load device detail, then re-run for per-licensee operating hours.</p>'}`;
}

