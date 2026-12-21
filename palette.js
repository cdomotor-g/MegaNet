// MegaNet — palette.js
//
// Palette — Ctrl/Cmd+K, and 🔎 Search in the banner: one box that finds a
// station, a survey mark, a place, a tab or an action, from any tab (#221).
//
// Until this, Ctrl+K focused the nav's find box, which filters the tab list by
// label and find words and nothing else. Somebody who knows a station's name
// or number still had to go to Stations, then to its search box, then to the
// row; somebody with a coordinate or a town had to know that 📍 Find a place
// is a pane of the side panel. Here the answers sit in one list:
//
//   Stations  name, station number, ALERT address or address window, through
//             the Stations filter's own machinery (prepareSearch,
//             stationMatchesSearch) — so "mt stuart" finds Mount Stuart and
//             "4021-4025" finds the window, exactly as the box does. Enter
//             opens the station through goToStation(): one step in the
//             browser's history (route.js), its card up and the map on it.
//             A name that finds nothing as it is spelt, or only one or two
//             stations, is heard as well (station-suggest.js): "jimpy"
//             offers Gympie under "Did you mean?", after anything that did
//             match.
//   Places    handed to 📍 Find a place rather than answered here: its
//             parse() reads coordinates offline, and its list knows the
//             catchments, rivers, councils and — with a request — towns. A
//             second copy of that would be a second thing to keep right.
//   Marks     a survey mark's number with the letters in front — "PSM
//             43906", "BM 43906" — or another name the register keeps for it
//             ("BM 127K"), asked of the State's survey control service through
//             MapSurvey.find(): the lookup, and the cached answer, that 📍 Find
//             a place makes, which is where a mark picked here is shown. It is
//             a request, so the list says it is looking, and the marks join it
//             when the answer lands. A bare number is not asked about here —
//             it is a station's as often as not — and gets a note pointing to
//             Find a place, which takes the number alone.
//   Tabs      the nav's own scoring (navTerms, navHaystack, navScore), so a
//             query reaches the same tab from either box.
//   Actions   a few things worth doing from anywhere: the Site Map, help for
//             this tab, a link to where you are, a file, an export, the theme,
//             a bug report.
//
// With nothing typed it offers the stations looked at this session (the trail,
// station-trail.js) and the actions — the two things somebody opening it
// without a word in mind is most likely to want.
//
// The list is the ARIA 1.2 combobox: the box keeps focus, the arrow keys move
// aria-activedescendant through the options, Enter opens the one marked, and
// the count is said in a status line of its own — the nav's find box does the
// same (nav-found), and a count is the result of the keystroke that made it.
// The shell is Modal's: Escape closes, Tab stays inside, focus goes back.
//
// Nothing runs at load. init.js's Ctrl+K calls open().
//
// Exposes: open, input, key, pick, results.
// Requires: core.js (state, TABS, esc, escAttr, announce, copyToClipboard),
//           app.js (prepareSearch, stationMatchesSearch, stationAlertIds,
//           goToStation, switchTab, setDockTab, navTerms, navHaystack,
//           navScore, resetStationFilters, newSearchRow, renderMain,
//           toggleTheme), modal.js, places.js, map-survey.js,
//           station-trail.js, station-suggest.js, route.js, bug-report.js,
//           looks.js.

const Palette = (() => {
  // Four stations, then a line to show the rest here: with hundreds of
  // station names, a short word matches a screenful of them and pushes the
  // tabs it also matches out of sight ("bit" and the Bit Bench).
  const MAX_STATIONS = 4;
  const MAX_STATIONS_OPEN = 30;   // after "Show more" is picked
  const MAX_TABS = 8;
  const MARK_DEBOUNCE_MS = 400;   // a pause before the survey register is asked

  let query = '';
  let items = [];        // the options on screen, in order
  let active = 0;        // index into items of the one Enter opens
  let marks = { key: '', loading: false, error: '' };   // the survey-mark lookup for the text
  let markTimer = 0;
  let stationsOpen = false;   // "Show more" picked for this text

  const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

  // ── Stations ──────────────────────────────────────────────────────────────

  // Best first: an exact station number or ALERT address, then a name that
  // starts with what was typed, then one with a word that does, then the rest
  // — and alphabetical inside each, so the list does not reorder between two
  // keystrokes that leave the ranks alone.
  function rankStation(s, q) {
    const name = norm(s.name);
    if (/^\d+$/.test(q)) q = q.replace(/^0+(?=\d)/, '');   // 04004 is 4004
    if (norm(s.station_number) === q || (/^\d+$/.test(q) && stationAlertIds(s).some(id => String(id) === q))) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(/[^a-z0-9]+/).some(w => w && w.startsWith(q))) return 2;
    return 3;
  }

  function stationSub(s) {
    const bits = [];
    if (s.station_number) bits.push(`Stn ${s.station_number}`);
    const ids = stationAlertIds(s);
    if (ids.length) bits.push(`ALERT ${ids.slice(0, 3).join(', ')}${ids.length > 3 ? '…' : ''}`);
    if (s.basin) bits.push(s.basin);
    return bits.join(' · ');
  }

  function stationItems(q) {
    const data = state.data;
    if (!data || !Array.isArray(data.stations)) return { list: [], more: 0 };
    if (!q) {
      // The trail: what was looked at this session, latest first.
      const ids = typeof StationTrail !== 'undefined' && StationTrail.ids ? StationTrail.ids() : [];
      const list = ids.map(id => data.stations.find(s => s.id === id)).filter(Boolean).slice(0, 5)
        .map(s => ({ kind: 'station', icon: '📍', label: s.name, sub: `Looked at this session · ${stationSub(s)}`,
                     run: () => goToStation(s.id) }));
      return { list, more: 0 };
    }
    if (q.length < 2 && !/^\d$/.test(q)) return { list: [], more: 0 };
    const prep = prepareSearch(q);
    const hits = data.stations.filter(s => stationMatchesSearch(s, prep));
    const near = nearStations(q, hits);
    if (!hits.length) return { list: [], more: 0, near };
    hits.sort((a, b) => rankStation(a, q) - rankStation(b, q) || a.name.localeCompare(b.name));
    const list = hits.slice(0, stationsOpen ? MAX_STATIONS_OPEN : MAX_STATIONS).map(s => ({
      kind: 'station', icon: '📍', label: s.name, sub: stationSub(s), run: () => goToStation(s.id),
    }));
    const more = hits.length - list.length;
    // The rest here, in the dialog, without leaving the tab: picking it keeps
    // the dialog up (`stay`) and lists more under the same text.
    if (more > 0 && !stationsOpen) {
      list.push({ kind: 'station', offer: true, stay: true, icon: '⌄',
        label: `Show ${Math.min(more, MAX_STATIONS_OPEN - MAX_STATIONS)} more stations`,
        sub: 'In this list', run: showMoreStations });
    }
    // The rest, as the Stations list would show them: the filter set to what
    // was typed. Always offered for an address window, whatever its size — a
    // window is a question about a block of stations, and the list is where
    // a block is read.
    if (more > 0 || (prep.ranges.length && hits.length)) {
      list.push({ kind: 'station', offer: true, icon: '🗒️', label: `All ${hits.length} matching stations`,
        sub: 'In the Stations list, the filter set to this', run: () => showAllStations(q) });
    }
    return { list, more, near };
  }

  // Nothing is spelt the way it was typed, or only one or two stations are:
  // the names that sound like it, or are a slip of the fingers away
  // (station-suggest.js) — "jimpy" offers Gympie, and "mckay", which finds
  // McKays Track, offers Mackay as well. Offers, not matches: the count still
  // says what matched, and a station, a tab or an action that did match comes
  // first and is what Enter opens.
  function nearStations(q, hits) {
    if (typeof StationSuggest === 'undefined' || !/[a-z]/.test(q) || hits.length > StationSuggest.FEW) return [];
    return StationSuggest.suggest(q, state.data.stations, { limit: MAX_STATIONS, matched: hits }).map(h => ({
      kind: 'suggest', offer: true, icon: '📍', label: h.station.name, sub: stationSub(h.station),
      run: () => goToStation(h.station.id),
    }));
  }

  // The marked option onto the first station that was not shown before, so
  // the arrow keys carry on down the list from where they were.
  function showMoreStations() {
    stationsOpen = true;
    items = results(query);
    active = Math.min(MAX_STATIONS, items.length - 1);
    paint();
  }

  function showAllStations(q) {
    resetStationFilters();
    state.filters.searches = [newSearchRow(q)];
    if (state.activeTab === 'stations') renderMain();
    else switchTab('stations');
  }

  // ── Survey marks ──────────────────────────────────────────────────────────
  // Asked of the register only when the letters say a mark is meant — "PSM
  // 43906", "BM 43906", "BM 127K". A bare number in this box is a station's
  // number or an ALERT address as often as not, and sending every one of
  // those to the State's service as well would be a request nobody meant.
  // 📍 Find a place takes the number alone, so a bare number of the right
  // shape gets a note that says both, and goes there when picked.

  function markQueryOf(raw) {
    return typeof MapSurvey !== 'undefined' && MapSurvey.markQuery ? MapSurvey.markQuery(raw) : null;
  }

  function markQuery(raw) {
    const mq = markQueryOf(raw);
    return mq && (mq.word || mq.names.length) ? mq : null;
  }

  // The marks an earlier lookup found for this text — MapSurvey keeps them —
  // or, for a bare number, the note. The note is an offer, not a match: it
  // is not counted, and comes after anything that did match.
  function markItems(raw) {
    const q = raw.trim();
    const bare = markQueryOf(raw);
    if (bare && !bare.word && !bare.names.length) {
      return [{ kind: 'mark', offer: true, icon: '📐', label: `Look up survey mark ${q} in 📍 Find a place`,
                sub: `To search marks here, put the letters in front: PSM ${q}, BM ${q}`,
                run: () => findPlace(q) }];
    }
    const have = markQuery(raw) && MapSurvey.found(raw);
    if (!have) return [];
    return have.marks.map(m => {
      const d = MapSurvey.describe(m);
      return { kind: 'mark', icon: '📐', label: d.title,
               sub: [d.kind, d.height, d.aka && `also ${d.aka}`, d.where].filter(Boolean).join(' · '),
               run: () => goToMark(q, m) };
    });
  }

  // Asked after a pause, and only when what is asked changes. When the answer
  // lands on a dialog still showing the same text, the list is drawn again
  // with the marks in it — and the option Enter opens stays the one it was.
  function noteMarks(raw) {
    const mq = markQuery(raw);
    if (mq && mq.key === marks.key) return;
    clearTimeout(markTimer);
    marks = { key: mq ? mq.key : '', loading: false, error: '' };
    if (!mq || MapSurvey.found(raw)) return;
    marks.loading = true;
    markTimer = setTimeout(() => {
      MapSurvey.find(raw).then(res => {
        if (marks.key !== mq.key) return;
        marks = { key: mq.key, loading: false, error: res.ok ? '' : res.error };
        if (document.getElementById('pal-q')) refresh();
      });
    }, MARK_DEBOUNCE_MS);
  }

  // The Stations tab and 📍 Find a place with the text in its box — its list
  // has the same marks, from the same lookup — and the mark picked gone to:
  // the blue pin, the map on it, and the mark's own callout.
  function goToMark(q, m) {
    findPlace(q);
    Places.goMark(m);
  }

  // ── ACMA licences ────────────────────────────────────────────────────────────
  // The radio licences 📜 ACMA licences holds (map-acma.js): by licence
  // number, holder, site or frequency. Its register copy is fetched the first
  // time something is typed that could name one, and the list is drawn again
  // when it lands. Picking one opens the tool on the Stations map at that
  // licence.
  let licAsked = false;
  function licenceItems(raw) {
    const q = raw.trim();
    if (q.length < 3 || typeof MapAcma === 'undefined' || !MapAcma.find) return [];
    const found = MapAcma.find(q, 5);
    if (found === null) {
      if (!licAsked) {
        licAsked = true;
        MapAcma.ready().then(() => { if (document.getElementById('pal-q')) refresh(); }, () => { /* no copy: no licences offered */ });
      }
      return [];
    }
    return found.map(l => ({ kind: 'licence', icon: '📜', label: `ACMA licence ${l.no}`, sub: l.sub,
      run: () => {
        if (state.activeTab !== 'stations') switchTab('stations');
        MapAcma.showLicence(l.no);
      } }));
  }

  // ── An ARRO address, pasted ───────────────────────────────────────────────
  // Somebody knocked out of ARRO's administrator mode copies the address of
  // the page they were on and pastes it here: the ids are read out of it the
  // way the ARRO Launcher reads them (arro-launcher.js, arroParseIds), and the
  // same site's — or sensor's — admin page opens in a new tab. Only for an
  // address: a bare number is a station's, and the station search has it.
  function arroItems(raw) {
    const q = raw.trim();
    if (typeof arroParseIds !== 'function' || !/site_id=\d+|devices(?:\[\]|%5B%5D)=\d+/i.test(q)) return [];
    const { site, device } = arroParseIds(q);
    if (!site) return [];
    const url = device ? arroSensorUrl(site, device) : arroSiteUrl(site);
    const what = device ? `site ${site}, device ${device}` : `site ${site}`;
    return [
      { kind: 'arro', icon: '🚀', label: device ? 'Open this sensor in ARRO admin' : 'Open this site in ARRO admin',
        sub: `${what} — in a new tab`,
        run: () => {
          try { arroSaveRecent(site, device || '', arroLabelForSite(site)); } catch (_) { /* recents are a convenience */ }
          window.open(url, '_blank', 'noopener');
        } },
      { kind: 'arro', icon: '🚀', label: 'Open it in the ARRO Launcher', sub: `Charts › Open in ARRO, with ${what} filled in`,
        run: () => {
          state.arro.siteId = site;
          state.arro.deviceId = device || '';
          state.arro.note = 'read from the pasted URL';
          switchTab('arro');
        } },
    ];
  }

  // ── Places ────────────────────────────────────────────────────────────────

  function placeItems(raw) {
    const q = raw.trim();
    if (q.length < 3 || typeof Places === 'undefined') return [];
    const coord = Places.parse(q);
    if (coord && coord.lat != null) {
      return [{ kind: 'place', icon: '📌', label: `Go to ${stationLatLonText({ lat: coord.lat, lon: coord.lon })}`,
                sub: 'A coordinate — on the Stations map, with a blue pin', run: () => findPlace(q) }];
    }
    // Digits are a station number or an address, never a place name — the
    // same rule Places keeps before asking its gazetteer. Anything else is
    // offered rather than answered: whether it is a place is Find a place's to
    // say, so it is not counted as a match, and it comes last.
    if (/^[\d\s.,-]+$/.test(q)) return [];
    // Nor is a survey mark's number, which has a group of its own.
    const mq = markQuery(q);
    if (mq && mq.number) return [];
    return [{ kind: 'place', offer: true, icon: '🧭', label: `Find “${q}” as a place`,
              sub: 'Addresses, towns, rivers and creeks, catchments and council areas — in 📍 Find a place',
              run: () => findPlace(q) }];
  }

  // The Stations tab, the side panel on Find a place, and the text typed into
  // its box as if it had been typed there — its list, its coordinate jump and
  // its gazetteer are all its own.
  function findPlace(q) {
    if (state.activeTab !== 'stations') switchTab('stations');
    setDockTab('places');
    const box = document.getElementById('places-q');
    if (!box) return;
    box.value = q;
    Places.input(q);
    box.focus({ preventScroll: true });
  }

  // ── Tabs ──────────────────────────────────────────────────────────────────

  // Within a score, tabs whose label starts with what was typed come first
  // ("bit" → Bit Bench before Reception Map, which matched on its group).
  function tabItems(q) {
    const terms = navTerms(q);
    if (!terms.length) return [];
    let best = 0;
    const scored = [];
    // Every tab and every view of one (core.js, tabFamily): a view is
    // matched on its own words and its host's name, and says which tab it is
    // a view of.
    for (const g of TABS) {
      for (const host of g.tabs) {
        for (const tab of [host, ...(host.parts || [])]) {
          if (!tabShown(tab)) continue;
          const own = `${navHaystack(tab, g.group)} ${(tab.view || '').toLowerCase()}`;
          const hay = tab === host ? own : `${own} ${host.label.toLowerCase()}`;
          const score = navScore(hay, terms);
          if (!score) continue;
          best = Math.max(best, score);
          const label = tab.label.toLowerCase();
          scored.push({ tab, host, group: g.group, score,
                        label: navScore(label, terms) + (label.startsWith(terms[0]) ? 0.5 : 0) });
        }
      }
    }
    return scored.filter(x => x.score === best)
      .sort((a, b) => b.label - a.label)
      .slice(0, MAX_TABS)
      .map(x => ({ kind: 'tab', score: x.score, icon: x.tab.icon, label: x.tab.label,
                   sub: x.tab === x.host ? `Tab · ${x.group}` : `${x.tab.view || x.tab.label} in ${x.host.label} · ${x.group}`,
                   run: () => switchTab(x.tab.id) }));
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  function actions() {
    const dark = state.theme === 'dark';
    return [
      { icon: '🗂️', label: 'Site Map — what every tab is for', find: 'site map guide tour overview help new start',
        run: () => switchTab('sitemap') },
      { icon: '❔', label: 'Help for this tab', find: 'help explain how this tab what',
        run: () => setDockTab('help') },
      { icon: '🔗', label: 'Copy a link to where you are', find: 'link copy share url address bookmark send',
        run: copyHere },
      { icon: '📂', label: 'Load a stations.json from this device', find: 'load open file stations json import device',
        run: () => { const f = document.getElementById('file-input'); if (f) f.click(); } },
      { icon: '⤓', label: 'Export what this tab shows, as a file', find: 'export save download file csv geojson kml png svg this tab view',
        run: () => ExportMenu.open() },
      { icon: '📤', label: 'Export Radio Mobile CSVs', find: 'export csv radio mobile download networks backup',
        run: () => switchTab('export') },
      { icon: '🌗', label: dark ? 'Switch to the light theme' : 'Switch to the dark theme',
        find: 'theme dark light colour color night mode', run: () => toggleTheme() },
      ...(typeof Tooltips !== 'undefined' ? [{ icon: '💬',
        label: Tooltips.enabled() ? 'Turn tooltips off' : 'Turn tooltips on',
        find: 'tooltips tooltip tips hover popup pop-up hint off on hide show', run: () => Tooltips.toggle() }] : []),
      { icon: '☀️', label: 'Choose a theme — System, Light, Dark or Sunlight', find: 'theme sunlight contrast outdoors system device',
        run: () => openThemeMenu() },
      // The other looks (looks.js) — the way to each from the one that is on.
      ...LOOK_CHOICES.filter(id => id !== state.look).map(id => ({
        icon: Looks.LOOKS[id].icon, label: `Switch to the ${Looks.label(id)} look — ${Looks.LOOKS[id].brief}`,
        find: `look layout interface design switch ${Looks.LOOKS[id].find}`, run: () => Looks.set(id) })),
      { icon: '🐞', label: 'Report a bug or suggest an improvement', find: 'bug report problem issue feedback suggest broken',
        run: () => BugReport.open() },
    ];
  }

  function copyHere() {
    let url = location.href;
    try { url = new URL(location.pathname + location.search + location.hash, location.href).href; } catch (_) {}
    copyToClipboard(url).then(ok => announce(ok ? 'Copied a link to where you are' : 'Could not copy the link'));
  }

  // The Stations tab's tools (app.js, STATIONS_TOOLS) — Best repeater, Before
  // you dig, Imagery over time — found by name or by the words a person would
  // use for them, and opened where they live, from whatever tab this is.
  // Only for a query: an empty box lists actions, not twenty tools.
  function toolItems(q) {
    const terms = navTerms(q);
    if (!terms.length || typeof STATIONS_TOOLS === 'undefined') return [];
    const scored = STATIONS_TOOLS.map(t => ({ t, score: navScore(`${t.name} ${t.where} ${t.find}`.toLowerCase(), terms) }))
      .filter(x => x.score > 0);
    const best = Math.max(0, ...scored.map(x => x.score));
    return scored.filter(x => x.score === best).map(({ t, score }) => ({
      kind: 'tool', score, icon: esc((Glyphs.RAIL[t.icon] || Glyphs.RAIL.help).emoji), label: t.name,
      sub: `Tool · Stations › ${t.where}`, run: () => openStationsTool(t.key) }));
  }

  function actionItems(q) {
    const all = actions().map(a => ({ ...a, kind: 'action', sub: 'Action' }));
    const terms = navTerms(q);
    if (!terms.length) return all;
    const scored = all.map(a => ({ a, score: navScore(`${a.label} ${a.find}`.toLowerCase(), terms) }))
      .filter(x => x.score > 0);
    const best = Math.max(0, ...scored.map(x => x.score));
    return scored.filter(x => x.score === best).map(x => ({ ...x.a, score: x.score }));
  }

  // ── The list ──────────────────────────────────────────────────────────────

  // Places last: a coordinate is the only thing a coordinate matches, so it
  // still comes first when it is typed, and a name offered to Find a place
  // must never be what Enter opens over a station, a tab or an action that
  // really did match. Survey marks just before them: they arrive after the
  // rest, and arriving below what is already listed moves nothing a finger
  // might be on its way to.
  const GROUPS = [
    { key: 'arro',    title: 'ARRO' },
    { key: 'station', title: 'Stations' },
    { key: 'tab',     title: 'Tabs' },
    { key: 'action',  title: 'Actions' },
    { key: 'tool',    title: 'Tools' },
    { key: 'licence', title: 'Licences' },
    { key: 'suggest', title: 'Did you mean?' },
    { key: 'mark',    title: 'Survey marks' },
    { key: 'place',   title: 'Places' },
  ];

  // Everything for a query, in the order the list draws it.
  function results(raw) {
    const q = norm(raw);
    const st = stationItems(q);
    // A tab or an action that fits fewer of the typed words than another does
    // gives way: "copy link" is the action, not the tab that only says "links".
    const found = [...tabItems(q), ...actionItems(q), ...toolItems(q)];
    const top = Math.max(0, ...found.map(i => i.score || 0));
    const answers = found.filter(i => !top || (i.score || 0) >= top || !i.score);
    return [
      ...arroItems(raw),
      ...st.list,
      ...answers.filter(i => i.kind === 'tab'),
      ...answers.filter(i => i.kind === 'action'),
      ...answers.filter(i => i.kind === 'tool'),
      ...licenceItems(raw),
      ...(st.near || []),
      ...markItems(raw),
      ...placeItems(raw),
    ];
  }

  // What was found, as against what is offered: an offer is a way to look
  // further, not an answer, and a count that included it would never say
  // "nothing".
  const matches = () => items.filter(i => !i.offer);

  function countText() {
    const found = matches();
    if (!found.length && marks.loading) return 'Looking up survey marks…';
    const near = items.find(i => i.kind === 'suggest');
    if (!found.length && near) return `Nothing matches “${query.trim()}” — did you mean ${near.label}?`;
    if (!found.length) return query.trim() ? `Nothing matches “${query.trim()}”` : '';
    const by = GROUPS.map(g => [g.title, found.filter(i => i.kind === g.key).length])
      .filter(([, k]) => k).map(([t, k]) => `${k} ${k === 1 ? t.toLowerCase().replace(/s$/, '') : t.toLowerCase()}`);
    return by.join(', ') + (near ? ` — or did you mean ${near.label}?` : '');
  }

  function listHtml() {
    const near = items.some(i => i.kind === 'suggest');
    const none = !matches().length && !marks.loading
      ? `<p class="pal-none small">${!query.trim() ? 'Nothing to offer yet.'
        : near ? `Nothing matches <strong>${esc(query.trim())}</strong> as it is spelt — these stations sound like it.`
        : `Nothing matches <strong>${esc(query.trim())}</strong>. A station's name, number or ALERT address; an ACMA licence number, holder or frequency; a survey mark's number with PSM or BM in front; a coordinate; or a tab or an action.`}</p>`
      : '';
    // Where the survey-mark lookup has got to, under the list: not an option,
    // so not counted and never what Enter opens. A failure is only worth a
    // line when nothing else answered — offline, a station number typed here
    // is found without it.
    const looking = marks.loading ? '<p class="pal-none small txt-muted">Looking up survey marks…</p>'
      : marks.error && !matches().length ? `<p class="pal-none small txt-muted">Survey marks unavailable — ${esc(marks.error)}.</p>` : '';
    let i = 0;
    return none + GROUPS.map(g => {
      const mine = items.filter(it => it.kind === g.key);
      if (!mine.length) return '';
      const gid = `pal-g-${g.key}`;
      return `<div role="group" aria-labelledby="${gid}" class="pal-group">
        <div class="pal-group-title" id="${gid}" role="presentation">${g.key === 'station' && !query.trim() ? 'Looked at this session' : g.title}</div>
        ${mine.map(it => {
          const n = i++;
          return `<div role="option" id="pal-opt-${n}" class="pal-opt" aria-selected="false" data-i="${n}"
               onmousedown="event.preventDefault()" onclick="Palette.pick(${n})"
               onmousemove="Palette.hover(${n})">
            <span class="pal-ico" aria-hidden="true">${it.icon}</span>
            <span class="pal-text"><span class="pal-label">${esc(it.label)}</span>
              ${it.sub ? `<span class="pal-sub">${esc(it.sub)}</span>` : ''}</span>
          </div>`;
        }).join('')}
      </div>`;
    }).join('') + looking;
  }

  // The list in place of the last one, the box untouched — typing must not
  // rebuild the box it is being typed into (the nav's rule, navFind).
  function paint() {
    const list = document.getElementById('pal-list');
    if (list) list.innerHTML = listHtml();
    const box = document.getElementById('pal-q');
    if (box) box.setAttribute('aria-expanded', items.length ? 'true' : 'false');
    const count = document.getElementById('pal-count');
    if (count) count.textContent = countText();
    mark();
  }

  // Which option Enter opens, moved without redrawing the list: a redraw under
  // a moving pointer replaces the option between its mousedown and its click.
  function mark() {
    const list = document.getElementById('pal-list');
    if (list) {
      for (const el of list.querySelectorAll('.pal-opt')) {
        const on = Number(el.dataset.i) === active;
        el.classList.toggle('is-active', on);
        el.setAttribute('aria-selected', on ? 'true' : 'false');
        const enter = el.querySelector('.pal-enter');
        if (on && !enter) el.insertAdjacentHTML('beforeend', '<span class="pal-enter" aria-hidden="true">↵</span>');
        else if (!on && enter) enter.remove();
      }
    }
    const box = document.getElementById('pal-q');
    if (box) {
      if (items.length) box.setAttribute('aria-activedescendant', `pal-opt-${active}`);
      else box.removeAttribute('aria-activedescendant');
    }
    const on = document.getElementById(`pal-opt-${active}`);
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  }

  function input(text) {
    query = String(text || '');
    stationsOpen = false;
    noteMarks(query);
    items = results(query);
    active = 0;
    paint();
  }

  // The list again for the same text, after an answer landed: the option
  // marked stays marked, wherever it is now.
  function refresh() {
    const was = items[active];
    items = results(query);
    const at = was ? items.findIndex(i => i.kind === was.kind && i.label === was.label) : -1;
    active = at >= 0 ? at : 0;
    paint();
  }

  function move(by) {
    if (!items.length) return;
    active = (active + by + items.length) % items.length;
    mark();
  }

  function hover(n) {
    if (n === active || n < 0 || n >= items.length) return;
    active = n;
    mark();
  }

  function key(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); return; }
    if (e.key === 'ArrowUp')   { e.preventDefault(); move(-1); return; }
    if (e.key === 'PageDown')  { e.preventDefault(); move(Math.min(5, items.length - 1 - active) || 0); return; }
    if (e.key === 'PageUp')    { e.preventDefault(); move(-Math.min(5, active) || 0); return; }
    if (e.key === 'Enter')     { e.preventDefault(); pick(active); }
  }

  // Closed first, then done: the dialog hands focus back to whatever opened
  // it, and only then does the thing picked move it on — to a tab's button,
  // a station's card, the place box — the way it would have from there.
  function pick(n) {
    const it = items[n];
    if (!it) return;
    if (it.stay) { it.run(); const box = document.getElementById('pal-q'); if (box) box.focus({ preventScroll: true }); return; }
    Modal.close();
    it.run();
  }

  function open() {
    // Pressed again while it is up: back to the box, not a second dialog.
    const box = document.getElementById('pal-q');
    if (box) { box.focus(); box.select(); return; }
    query = '';
    stationsOpen = false;
    Modal.open({
      title: 'Search',
      html: `
        <div class="pal">
          <input id="pal-q" class="pal-q" type="search" autocomplete="off" spellcheck="false"
                 role="combobox" aria-autocomplete="list" aria-controls="pal-list" aria-expanded="false"
                 aria-label="A station, a survey mark, a place, a tab or an action"
                 placeholder="A station, a survey mark, a place, a tab or an action…"
                 oninput="Palette.input(this.value)" onkeydown="Palette.key(event)">
          <div id="pal-list" class="pal-list" role="listbox" aria-label="Results"></div>
          <p id="pal-count" class="pal-count small txt-muted" role="status" aria-live="polite"></p>
          <p class="pal-hint small txt-muted">↑ ↓ to move · Enter to open · Esc to close</p>
        </div>`,
    });
    input('');
    const q = document.getElementById('pal-q');
    if (q) q.focus();
  }

  return { open, input, key, pick, hover, results };
})();
