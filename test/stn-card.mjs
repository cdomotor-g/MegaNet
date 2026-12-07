// The station card on the Stations map (#175), and the gold leader that joins
// it to its pin in place of the desktop callout (map-leader.js), driven in a
// real browser at two widths.
//
//   1. **The card** — bottom-left of the map, painted by a plain pin click,
//      by every row selection, and never by anything passive once it has been
//      closed. A pin click loads the station into the station details too, and
//      scrolls the side panel to them — but not over edits nobody has saved.
//      It is state, not popup DOM: a filter keystroke rebuilds every marker,
//      and the card has to still be there afterwards. Station details ↓ on it
//      selects and scrolls the editor into view at any width.
//   2. **The leader** — no callout on a desktop; a line out of the card's top
//      outline onto a ring round the pin, which follows the pin through a pan,
//      an animated zoom, a marker rebuild and a fanned-out stack, gives way
//      when the card covers its pin (and reveal() moves the pin out), goes
//      with the card, and pulses round a repeater a Repeaters listening row
//      moved the map to.
//   3. **One card at a time** — this card and the ACMA transmitter card share
//      one rectangle, and each closes the other. The radio-path card shared
//      it too until it moved into the path tools; it is held to staying out
//      of the exclusion now, since it is no longer over the map.
//   4. **The phone** — at 375 px the callout stays: the identity and two fat
//      pills, the close button finger-sized, and Details opens the card as a
//      sheet across the bottom of the map, with focus in it and its leader up
//      to a pin the sheet is not covering.
//   5. **Discoverability** — the one-time tip about the 🗺️ button, the legend
//      naming the layers that are off, and the flyout's group headings.
//
// Why a check of its own: every failure here renders a page that looks
// entirely correct. A card that dies with a filter keystroke, a pin click that
// leaves the details on another station — or loads over somebody's unsaved
// edits — a close that hands focus to <body>, two cards drawn
// on top of each other, a leader left pointing at where a pin was before the
// map moved — none of them is an error in the console, and smoke sees a clean
// tab. A phone callout wider than the map is the one the operator finds in a
// paddock, which is the worst place to find it.
//
// Run:  npm run stncard
//       npm run stncard -- -v

import { startServer } from './lib/server.mjs';
import { launchBrowser } from './lib/browser.mjs';
import { applyNetworkPolicy } from './lib/network.mjs';

const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const LOAD_TIMEOUT = Number(process.env.SMOKE_LOAD_TIMEOUT || 60_000);

const log  = (...a) => console.log(...a);
const vlog = (...a) => { if (VERBOSE) console.log(...a); };

const results = [];
function check(label, ok, detail = '') {
  results.push({ label, ok: !!ok, detail });
  log(`  ${ok ? '✓' : '✗'} ${label}${ok || !detail ? '' : `\n      ${detail}`}`);
  if (ok && detail) vlog(`      ${detail}`);
}

// A marker to click: the n-th station with ALERT ids and no other station
// within ~500 m, with the map zoomed onto it. Clicking a pin that shares its
// pixels with another fans the stack out (MapSpider) instead of opening
// anything — which is right, and is tested on its own below. Evaluated in the
// page; returns the marker.
const lonePin = n => `(() => {
  const near = (a, b) => Math.abs(a.lat - b.lat) < 0.005 && Math.abs(a.lon - b.lon) < 0.005;
  const all = state.data.stations.filter(x => x.lat != null && x.lon != null);
  const s = all.filter(x => stationAlertIds(x).length
    && !all.some(y => y !== x && near(x, y)))[${n}];
  const m = state.mapMarkers.find(x => x.mnStationId === s.id);
  state.map.setView(m.getLatLng(), 15, { animate: false });
  return m;
})()`;

// Open the app in a fresh context, land on the Stations tab with the map
// built. Storage is fresh per context, which is what the one-time tip needs.
async function openStations(browser, server, errors, contextOpts) {
  const context = await browser.newContext(contextOpts);
  const page = await context.newPage();
  await applyNetworkPolicy(page, server.origin);
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(server.url(), { waitUntil: 'load', timeout: LOAD_TIMEOUT });
  await page.waitForFunction(
    () => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations),
    null, { timeout: LOAD_TIMEOUT });
  await page.evaluate(() => switchTab('stations'));
  await page.waitForFunction(() => !!state.map && state.mapMarkers.length > 0,
    null, { timeout: LOAD_TIMEOUT });
  // The first refresh fits the map to every station, animated. A setView
  // issued while that zoom animation is running is ignored by Leaflet — the
  // pin would then be tapped at the whole-network zoom, in a stack — so the
  // map is left to settle before anything drives it.
  await page.waitForFunction(() => !state.map._animatingZoom
    && !(state.map._panAnim && state.map._panAnim._inProgress), null, { timeout: 10_000 });
  await page.waitForTimeout(150);
  return { context, page };
}

// Where the leader is, measured against what it is supposed to join: the
// card's top outline at one end, a ring centred on the pin at the other.
// Evaluated in the page; null when no leader is drawn. `onTop` allows the
// card's rounded corner (8 px) — the anchor goes round it towards a pin
// beside the card — and a pixel of rounding.
const leaderFit = `(() => {
  const g = MapLeader.geometry();
  if (!g) return null;
  const id = state.stnCard.id;
  const m = state.mapMarkers.find(x => x.mnStationId === id);
  const p = state.map.latLngToContainerPoint(m ? m.getLatLng() : L.latLng(0, 0));
  // In the side panel the leader is the label's, by the pin (#299).
  const docked = document.getElementById('stn-card').classList.contains('is-docked');
  const c = document.getElementById(docked ? 'stn-label' : 'stn-card').getBoundingClientRect();
  const k = state.map.getContainer().getBoundingClientRect();
  const box = { left: c.left - k.left, top: c.top - k.top, right: c.right - k.left, bottom: c.bottom - k.top };
  const onTop = !!g.from && g.from.y >= box.top - 1 && g.from.y <= box.top + 9
    && g.from.x >= box.left - 1 && g.from.x <= box.right + 1;
  const toRing = g.to ? Math.hypot(g.to.x - g.ring.x, g.to.y - g.ring.y) : null;
  return {
    id: g.id, want: id, onTop, from: g.from, ring: g.ring, pin: { x: p.x, y: p.y }, box,
    atPin: Math.hypot(g.ring.x - p.x, g.ring.y - p.y) < 1.5,
    endsOnRing: toRing != null && Math.abs(toRing - g.ring.r) < 1.5,
    crown: document.getElementById('stn-card').classList.contains('mn-leader-card'),
    docked,
  };
})()`;

async function main() {
  const server  = await startServer();
  const browser = await launchBrowser();
  const errors  = [];

  try {
    // ── A. Desktop ──────────────────────────────────────────────────────
    const { page } = await openStations(browser, server, errors,
      { viewport: { width: 1440, height: 900 } });
    // The card on the map, at a desktop's width: with the side panel open the
    // station is in the panel instead (#299, section D below), so the map
    // card's own checks run with the panel shut — where it is the card.
    await page.evaluate(() => shutDock({ instant: true }));
    await page.waitForTimeout(250);

    log('\nA pin click paints the card, and loads the station into the details\n');

    // A real click on the marker — the same event Leaflet fires — rather than
    // showStationCard() called by hand, so the whole path from the pin is
    // what is under test.
    const clicked = await page.evaluate(`(() => {
      const m = ${lonePin(0)};
      const before = state.selectedId;
      const scrollY = window.scrollY;
      const pinBefore = state.map.latLngToContainerPoint(m.getLatLng());
      m.fire('click', { originalEvent: new MouseEvent('click'), latlng: m.getLatLng() });
      const card = document.getElementById('stn-card');
      const title = document.getElementById('stn-card-title');
      return {
        id: m.mnStationId, name: m.mnStation.name, titleWant: stnCardTitleText(m.mnStation),
        shown:    !!card && !card.hidden,
        title:    title && title.textContent.trim(),
        role:     card && card.getAttribute('role'),
        labelled: card && card.getAttribute('aria-labelledby'),
        tabIndex: card && card.tabIndex,
        focusIn:  card && card.contains(document.activeElement),
        wasOther: before !== m.mnStationId,
        selected: state.selectedId === m.mnStationId && state.editorId === m.mnStationId,
        editorName: (document.getElementById('ef-name') || {}).value,
        rowLit: (() => {
          const row = document.querySelector('#stations-table-wrap tr[data-sid="' + CSS.escape(m.mnStationId) + '"]');
          return !row || row.classList.contains('selected');
        })(),
        pageStill: window.scrollY === scrollY,
        popupToo: !!document.querySelector('.leaflet-popup'),
        stateId:  state.stnCard.id,
        pinBefore: { x: pinBefore.x, y: pinBefore.y },
      };
    })()`);
    check('clicking a pin paints the station card', clicked.shown && clicked.stateId === clicked.id);
    check('titled with the station', clicked.title === clicked.titleWant, `${clicked.title} vs ${clicked.titleWant}`);
    check('as a dialog labelled by that title, focusable by script',
      clicked.role === 'dialog' && clicked.labelled === 'stn-card-title' && clicked.tabIndex === -1,
      `role=${clicked.role} labelledby=${clicked.labelled} tabindex=${clicked.tabIndex}`);
    check('a paint, not an open — focus is left where it was', clicked.focusIn === false);
    check('and the station is loaded into the station details — no Station details press needed',
      clicked.wasOther && clicked.selected && clicked.editorName === clicked.name,
      `selected=${clicked.selected} editor name="${clicked.editorName}"`);
    check('…its row lit in the list, where the list draws it', clicked.rowLit);
    check('…and the page itself not scrolled, so the map stays under the pointer', clicked.pageStill);
    // Beside the map, the side panel's Stations pane scrolls to the editor —
    // smoothly, so it is measured once it has had time to arrive.
    await page.waitForTimeout(700);
    const pane = await page.evaluate(() => {
      const card = document.getElementById('stations-editor-card');
      const p = card && card.closest('#help-panel .dock-pane');
      const cardOnMap = !document.getElementById('stn-card').closest('#help-panel');
      if (!p) return { inPane: false, showing: dockShowing(), cardOnMap };
      const r = card.getBoundingClientRect(), q = p.getBoundingClientRect();
      return { inPane: true, showing: dockShowing(), dock: p.dataset.dock,
               top: Math.round(r.top - q.top), height: Math.round(q.height), scrolled: p.scrollTop, cardOnMap };
    });
    // The side panel was shut, and a pin click is not a reason to open it: the
    // card on the map is where the station is then (#299).
    check('with the side panel shut, a pin click leaves it shut — the card is on the map',
      pane.inPane && pane.showing === null && pane.cardOnMap,
      JSON.stringify(pane));
    check('no callout opens on a desktop — the card says it all', !clicked.popupToo);

    log('\nThe leader joins the card to its pin\n');

    // lonePin centres the pin, and the card can open over the middle of a
    // narrow map — beside the side panel at this width it does. When it does,
    // reveal() pans the pin out from under it; the pan is animated, so the
    // leader is measured once it is over.
    await page.waitForFunction(() => !(state.map._panAnim && state.map._panAnim._inProgress),
      null, { timeout: 5000 });
    await page.waitForTimeout(50);
    const lead = await page.evaluate(leaderFit);
    if (lead) {
      const under = clicked.pinBefore.x < lead.box.right && clicked.pinBefore.x > lead.box.left
        && clicked.pinBefore.y > lead.box.top;
      check(under ? 'the card opened over its pin, and the map moved the pin out from under it'
                  : 'the card opened clear of its pin, and the map stayed where it was',
        under ? lead.pin.x > lead.box.right
              : Math.hypot(lead.pin.x - clicked.pinBefore.x, lead.pin.y - clicked.pinBefore.y) < 1,
        JSON.stringify({ before: clicked.pinBefore, after: lead.pin, box: lead.box }));
    }
    check('a leader is drawn for the station the card is on',
      !!lead && lead.id === lead.want, lead ? `${lead.id} vs ${lead.want}` : 'no leader');
    check('out of the card\'s top outline', !!lead && lead.onTop,
      lead ? `from ${JSON.stringify(lead.from)}, card ${JSON.stringify(lead.box)}` : '');
    check('onto a ring centred on the pin, the line ending at the ring',
      !!lead && lead.atPin && lead.endsOnRing,
      lead ? `ring ${JSON.stringify(lead.ring)} pin ${JSON.stringify(lead.pin)}` : '');
    check('and the card\'s top edge goes gold with it', !!lead && lead.crown);

    // A pin above the card's straight top edge is reached straight up out of
    // it; one beside the card, round the corner and never out of its side.
    const shape = await page.evaluate(`(() => {
      const card = document.getElementById('stn-card').getBoundingClientRect();
      const k = state.map.getContainer().getBoundingClientRect();
      const m = state.mapMarkers.find(x => x.mnStationId === state.stnCard.id);
      const put = (x, y) => {
        const p = state.map.latLngToContainerPoint(m.getLatLng());
        state.map.panBy([p.x - x, p.y - y], { animate: false });
        return MapLeader.geometry();
      };
      const midX = (card.left + card.right) / 2 - k.left, top = card.top - k.top;
      const above = put(midX, Math.max(30, top - 60));
      const beside = put(card.right - k.left + 160, top + 200);
      return { above, beside, top, right: card.right - k.left };
    })()`);
    check('a pin above the card is reached straight up out of its top edge',
      !!shape.above && Math.abs(shape.above.from.y - shape.top) < 1
        && Math.abs(shape.above.from.x - shape.above.to.x) < 1,
      JSON.stringify(shape.above));
    check('a pin beside and below its top is reached from the top corner, not the side',
      !!shape.beside && shape.beside.from.y <= shape.top + 9 && shape.beside.from.x >= shape.right - 9,
      JSON.stringify(shape.beside));

    // Dragging the map moves the pin under a card that stays where it is: the
    // ring goes with the pin, and the line still starts on the card.
    const panned = await page.evaluate(`(() => {
      const before = MapLeader.geometry();
      state.map.panBy([90, -40], { animate: false });
      const fit = ${leaderFit};
      return { before, fit };
    })()`);
    check('a pan takes the ring with the pin, the line still out of the card',
      !!panned.fit && panned.fit.atPin && panned.fit.onTop
        && Math.abs(panned.fit.ring.x - (panned.before.ring.x - 90)) < 1.5
        && Math.abs(panned.fit.ring.y - (panned.before.ring.y + 40)) < 1.5,
      JSON.stringify(panned));

    // Under the card there is nowhere for a line to go: it is not drawn, and
    // reveal() moves the map until the pin is out from under it.
    const covered = await page.evaluate(`(() => {
      const card = document.getElementById('stn-card').getBoundingClientRect();
      const k = state.map.getContainer().getBoundingClientRect();
      const m = state.mapMarkers.find(x => x.mnStationId === state.stnCard.id);
      const p = state.map.latLngToContainerPoint(m.getLatLng());
      const x = (card.left + card.right) / 2 - k.left, y = (card.top + card.bottom) / 2 - k.top;
      state.map.panBy([p.x - x, p.y - y], { animate: false });
      return { under: MapLeader.geometry() === null };
    })()`);
    check('a pin under the card gets no leader', covered.under);
    await page.evaluate(() => MapLeader.reveal());
    await page.waitForTimeout(450);          // the pan is animated
    const revealed = await page.evaluate(leaderFit);
    check('and reveal() moves the map until it is clear, and the leader is back',
      !!revealed && revealed.atPin && revealed.onTop
        && revealed.pin.x > revealed.box.right,
      revealed ? JSON.stringify({ pin: revealed.pin, box: revealed.box }) : 'still covered');

    // Leaflet's animated zoom fires nothing until it is over, and the pins are
    // scaled by a CSS transition meanwhile. The leader walks its end along
    // with them rather than vanishing, and lands on the pin.
    const zoomed = await page.evaluate(async () => {
      // Right of the map's middle, clear of the card, so a zoom about the
      // middle carries the pin further right rather than under the card.
      const m = state.mapMarkers.find(x => x.mnStationId === state.stnCard.id);
      const size = state.map.getSize(), p = state.map.latLngToContainerPoint(m.getLatLng());
      state.map.panBy([p.x - (size.x / 2 + 60), p.y - size.y / 2], { animate: false });
      const seen = [];
      let raf = true;
      const tick = () => { seen.push(MapLeader.geometry()); if (raf) requestAnimationFrame(tick); };
      const done = new Promise(r => state.map.once('zoomend', r));
      requestAnimationFrame(tick);
      state.map.setZoom(state.map.getZoom() + 1);
      await done;
      await new Promise(r => setTimeout(r, 60));
      raf = false;
      return { frames: seen.length, gaps: seen.filter(g => !g).length,
        rings: seen.filter(Boolean).map(g => g.ring.x) };
    });
    const zoomFit = await page.evaluate(leaderFit);
    const moved = new Set(zoomed.rings.map(x => Math.round(x))).size;
    check('through an animated zoom the leader stays drawn, moving with the pin',
      zoomed.frames >= 5 && zoomed.gaps === 0 && moved >= 3,
      `${zoomed.frames} frames, ${zoomed.gaps} without a leader, ${moved} ring positions`);
    check('and lands on the pin when the zoom ends', !!zoomFit && zoomFit.atPin,
      zoomFit ? JSON.stringify({ ring: zoomFit.ring, pin: zoomFit.pin }) : 'no leader');

    // The actions are measured where they are drawn: under All actions
    // (station-card-view.js), shown for the measuring and put away after.
    await page.evaluate(() => StnCardView.reveal('#stn-card .stn-card-actions'));
    const rows = await page.evaluate(() => {
      const s = state.data.stations.find(x => x.id === state.stnCard.id);
      const card = document.getElementById('stn-card');
      const text = card.textContent;
      const rowVal = label => {
        const row = [...card.querySelectorAll('.acma-row')].find(r =>
          r.firstElementChild.textContent.trim() === label);
        return row ? row.lastElementChild.textContent.trim() : null;
      };
      const wind = card.querySelector(`#mn-wind-card-${CSS.escape(s.id)}`);
      const acts = card.querySelector('.stn-card-actions');
      // The actions are groups of pills since the row grew rules between them
      // — the section's children are the rows, the pills are one level down.
      const groups = acts ? [...acts.children] : [];
      const kids = acts ? [...acts.querySelectorAll('.pill')] : [];
      return {
        position:   rowVal('Position'), want: stationLatLonText(s),
        stn:        s.station_number ? rowVal('Stn #') === String(s.station_number) : null,
        // The height, plus "modelled" exactly when the figure is modelled
        // (#198). 2,330 of the 3,176 carry an elevation_source now, and the
        // whole point of that column is that the card does not let a modelled
        // height read as a surveyed one — so this checks the marker is there
        // when it should be and absent when it should not.
        elev:       s.elevation_ahd == null ? null : (() => {
                      const v = rowVal('Elevation');
                      const base = v.startsWith(`${s.elevation_ahd} m AHD`);
                      return base && /modelled/.test(v) === !!s.elevation_source;
                    })(),
        elevRaw:    rowVal('Elevation'),
        elevSrc:    s.elevation_source || null,
        ids:        /AlertID/.test(text) && stationAlertIds(s).every(id => text.includes(String(id))),
        wind:       !!wind && wind.dataset.mnWind === `${s.lat},${s.lon}`,
        allPills:   kids.length > 0 && groups.every(g => g.classList.contains('pill-row')
                    && [...g.children].every(e => e.classList.contains('pill'))),
        grouped:    groups.length > 1 && groups.every(g =>
                    g.getAttribute('role') === 'group' && !!g.getAttribute('aria-label')),
        iconed:     kids.every(e => /^\p{Extended_Pictographic}/u.test(e.textContent.trim())),
        // Laid out as a two-column list under a heading, not a wrapping row:
        // every icon starts on one of two lines down the card, every ↗ → ⬇
        // ends on one of two, and the words the columns have no room for
        // ("Search", "Google") are not drawn.
        list:       (() => {
          const cols = groups.map(g => getComputedStyle(g).gridTemplateColumns.split(' ').length);
          const heads = groups.map(g => getComputedStyle(g, '::before').content);
          const lines = sel => new Set([...acts.querySelectorAll(sel)]
            .map(e => Math.round(sel === '.pill-end' ? e.getBoundingClientRect().right
                                                     : e.getBoundingClientRect().left))).size;
          const long = [...acts.querySelectorAll('.pill-long')];
          return { twoCols: cols.every(n => n === 2),
                   headed: heads.every((c, i) => c.includes(groups[i].getAttribute('aria-label'))),
                   icons: lines('.pill-ic'), marks: lines('.pill-end'),
                   shortened: long.length > 0 && long.every(e => getComputedStyle(e).display === 'none'),
                   heads };
        })(),
        // Two pairs, in this order: the two ways to stand on the ground, then
        // the two Google Earth errands.
        imagery:    (() => {
          const g = groups.find(x => x.getAttribute('aria-label') === 'Imagery and terrain');
          return g ? [...g.children].map(e => e.textContent.trim().replace(/^\S+\s/, '')) : [];
        })(),
        // Directions (#225): in the Position group, a link off the site to a
        // drive that ends at the station's own coordinate — Google's here,
        // because this Chromium is not an Apple device, and Apple's on one.
        directions: (() => {
          const g = groups.find(x => x.getAttribute('aria-label') === 'Position');
          const a = g && g.querySelector('a.mn-directions');
          return a ? { href: a.getAttribute('href'), target: a.target,
                       label: a.textContent.trim(), title: a.title } : null;
        })(),
        dirCoord:   encodeURIComponent(`${s.lat},${s.lon}`),
        dirGoogle:  stationDirectionsUrl(s, false),
        dirApple:   stationDirectionsUrl(s, true),
        dirNone:    stationDirectionsUrl({ lat: null, lon: null }) === null
                    && directionsPillHtml({ name: 'Nowhere' }) === '',
        dirUas:     [
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1',
          // iPadOS asks for the desktop site as a Mac.
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15',
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36',
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
        ].map(ua => appleDevice(ua)),
        field:      !!acts.querySelector('.mn-field-data'),
        editFirst:  kids[0] && kids[0].classList.contains('mn-edit-station')
                    && kids[0].tagName === 'BUTTON' && kids[0].type === 'button',
        hasCopy:    !!acts.querySelector('.mn-copy-latlon'),
        // "Show in the list ↓" under the map, "…→" with the cards in the side
        // panel — the arrow says which, so the name is matched without it.
        hasList:    kids.some(e => /Show in the list/.test(e.textContent.trim())),
        count:      kids.length, expect: stationActionGroups(s).flatMap(g => g.pills).length,
        footer:     /In the station details in the side panel as well/.test(text),
        carried:    findRepeaterMatches(s).length,
        saysCarried: /Carried by \d+ repeater/.test(text),
        // The jump to Repeaters listening, by what it does: the card has other
        // link buttons now — its health lines (#218) — so "any .link-btn" no
        // longer means this one.
        noJump:     !card.querySelector('button[onclick^="stnCardScrollToCarriers"]'),
      };
    });
    await page.evaluate(() => StnCardView.go(''));
    check('the card carries the position, as the same figure Copy hands over',
      rows.position === rows.want, `${rows.position} vs ${rows.want}`);
    check('the station number and elevation, where the station has them',
      rows.stn !== false && rows.elev !== false,
      `elevation row: "${rows.elevRaw}"  source: ${rows.elevSrc}`);
    check('every ALERT id, and the wind region under its own element id',
      rows.ids && rows.wind);
    check('every action is a pill, Station details first', rows.allPills && rows.editFirst);
    check('in named groups, each its own row — the rules a sighted reader sees',
      rows.grouped);
    check('and every one of them opens with an icon', rows.iconed);
    check('each group a two-column list under its own name, drawn as a heading',
      rows.list.twoCols && rows.list.headed, JSON.stringify(rows.list.heads));
    check('the icons line up down two columns, and so do the ↗ → ⬇ marks',
      rows.list.icons === 2 && rows.list.marks === 2,
      `icon columns ${rows.list.icons}, mark columns ${rows.list.marks}`);
    check('and the words the columns have no room for are not drawn', rows.list.shortened);
    check('the imagery group is the two street views, then the two Google Earths',
      rows.imagery.join(' | ') === 'Google Street View ↗ | Apple Maps ↗ | Google Earth KML ⬇ | Google Earth ↗',
      rows.imagery.join(' | '));
    check('the Position group offers Directions, leaving the site for a map app',
      !!rows.directions && rows.directions.label === '🚗 Directions ↗'
        && rows.directions.target === '_blank' && /Google Maps/.test(rows.directions.title),
      JSON.stringify(rows.directions));
    check('a drive that ends at the station’s own coordinate, not a search for its name',
      !!rows.directions && rows.directions.href === rows.dirGoogle
        && rows.dirGoogle === `https://www.google.com/maps/dir/?api=1&destination=${rows.dirCoord}&travelmode=driving`
        && rows.dirApple === `https://maps.apple.com/?daddr=${rows.dirCoord}&dirflg=d`,
      JSON.stringify({ href: rows.directions && rows.directions.href, apple: rows.dirApple }));
    check('in Apple Maps on an iPhone, iPad or Mac, Google Maps on anything else',
      rows.dirUas.join() === 'true,true,false,false', rows.dirUas.join());
    check('and none for a station with no position', rows.dirNone);
    check('and a station with a position offers Field data', rows.field);
    check('and the rows together are every action the station offers, no more and no less',
      rows.hasCopy && rows.hasList && rows.count === rows.expect,
      `${rows.count} vs ${rows.expect}`);
    check('the footer says the station details are on this station too', rows.footer);
    check('a carried station says how many repeaters carry it',
      rows.carried === 0 || rows.saysCarried, `${rows.carried} carrier(s)`);
    check('and, selected by the click, offers the jump to Repeaters listening',
      rows.carried === 0 || !rows.noJump, `${rows.carried} carrier(s)`);

    log('\nIt outlives the markers\n');

    // A filter change rebuilds every marker. The card is not Leaflet's, and is
    // still there — and its leader lets go of the pin that was destroyed and
    // finds the one that replaced it.
    const survived = await page.evaluate(async () => {
      const s = state.data.stations.find(x => x.id === state.stnCard.id);
      const old = state.mapMarkers.find(x => x.mnStationId === s.id);
      state.filters.searches = [newSearchRow(s.name.slice(0, 3))];
      stationsFilterChanged();
      await new Promise(r => setTimeout(r, 450));
      await new Promise(r => state.map._animatingZoom ? state.map.once('zoomend', r) : r());
      const now = state.mapMarkers.find(x => x.mnStationId === s.id);
      // The fit to the new matches may have put the pin under the card; the
      // view a row selection would take (centreFor) puts it clear again.
      const z = state.map.getZoom();
      state.map.setView(MapLeader.centreFor(now.getLatLng(), z), z, { animate: false });
      // The new marker is the one followed: moved the way a fan moves a pin,
      // the ring goes with it. A leader still holding the destroyed marker
      // would hear nothing.
      const home = now.getLatLng();
      const p = state.map.latLngToContainerPoint(home);
      now.setLatLng(state.map.containerPointToLatLng([p.x + 40, p.y - 30]));
      const g = MapLeader.geometry();
      const q = state.map.latLngToContainerPoint(now.getLatLng());
      now.setLatLng(home);
      return {
        rebuilt:   !!now && now !== old,
        cardThere: !document.getElementById('stn-card').hidden,
        title:     document.getElementById('stn-card-title').textContent.trim(),
        name:      stnCardTitleText(s),
        follows:   !!g && Math.hypot(g.ring.x - q.x, g.ring.y - q.y) < 1.5,
        ring:      g && g.ring, want: { x: q.x, y: q.y },
      };
    });
    check('a filter change rebuilds the markers and leaves the card, still on the same station',
      survived.rebuilt && survived.cardThere && survived.title === survived.name);
    check('and its leader follows the new pin, not the destroyed one',
      survived.follows, `ring ${JSON.stringify(survived.ring)} vs pin ${JSON.stringify(survived.want)}`);
    await page.evaluate(() => { resetStationFilters(); stationsFilterChanged(); });
    await page.waitForTimeout(450);

    log('\nStation details ↓ selects, and is the first thing that scrolls to the editor\n');

    await page.evaluate(() => StnCardView.reveal('#stn-card .mn-edit-station'));
    await page.click('#stn-card .mn-edit-station');
    // Smooth scroll — give it a moment to arrive.
    await page.waitForTimeout(700);
    const edited = await page.evaluate(() => {
      const card = document.getElementById('stations-editor-card');
      const r = card.getBoundingClientRect();
      return {
        selected:  state.selectedId === state.stnCard.id,
        inView:    r.top >= -4 && r.top < window.innerHeight,
        focusIn:   card.contains(document.activeElement),
        cardThere: !document.getElementById('stn-card').hidden,
        top: Math.round(r.top),
      };
    });
    check('Edit selects the station', edited.selected);
    check('and brings the editor card into the viewport', edited.inView, `top=${edited.top}`);
    check('with focus on its first control', edited.focusIn);
    check('while the card stays, repainted for the selection', edited.cardThere);
    // Edit opened the side panel for the form (it was shut), and with the
    // panel open the station is in it: from here on, the card is there (#299).
    check('Edit opens the side panel, and the station goes into it, the form under its header',
      await page.evaluate(() => dockShowing() === 'stations'
        && document.getElementById('stn-card').classList.contains('is-docked')
        && !!document.getElementById('stn-card').closest('#help-panel')
        && state.stnCard.editing === true));

    const jump = await page.evaluate(() => ({
      offered: !!document.querySelector('#stn-card button[onclick^="stnCardScrollToCarriers"]'),
      carried: findRepeaterMatches(state.data.stations.find(x => x.id === state.stnCard.id)).length,
    }));
    check('now selected, a carried station offers the jump to Repeaters listening',
      jump.carried === 0 || jump.offered, `${jump.carried} carrier(s)`);

    // Out of full screen on the way to the editor: there is no "below" inside
    // a fixed panel.
    // In full screen the side panel is beside the map, and the form opens in
    // it: nothing to leave.
    const fromFull = await page.evaluate(() => {
      toggleMapFullscreen(true);
      const was = state.mapFullscreen;
      editStationFromCard(state.stnCard.id);
      return { was, now: state.mapFullscreen };
    });
    check('from full screen, Edit keeps the map full — the form is in the side panel beside it',
      fromFull.was === true && fromFull.now === true);
    await page.evaluate(() => toggleMapFullscreen(false));
    await page.waitForTimeout(400);

    log('\nThe details follow the card — but not over edits nobody has saved\n');

    // An edit typed into the details, then another pin: the card goes to the
    // new station, and the details stay where the edit is.
    const firstId = await page.evaluate(() => state.editorId);
    const firstName = await page.inputValue('#ef-name');
    await page.fill('#ef-name', `${firstName} (renamed)`);
    const held = await page.evaluate(`(() => {
      const unsaved = document.getElementById('stations-editor-card').classList.contains('is-unsaved');
      const m = ${lonePin(1)};
      m.fire('click', { originalEvent: new MouseEvent('click'), latlng: m.getLatLng() });
      return { unsaved, other: m.mnStationId, card: state.stnCard.id,
        editor: state.editorId, selected: state.selectedId,
        typed: document.getElementById('ef-name').value,
        note: document.querySelector('#stn-card .acma-card-note').textContent.replace(/\\s+/g, ' ') };
    })()`);
    check('with an edit not saved, another pin puts the card on that station',
      held.unsaved && held.card === held.other && held.other !== firstId, JSON.stringify(held));
    check('…and leaves the details on the edit, typing and all',
      held.editor === firstId && held.selected === firstId && held.typed === `${firstName} (renamed)`,
      JSON.stringify(held));
    check('…and the card says why, and what Edit would do about it',
      /station details .* holding unsaved changes to .* Edit loads this station there and drops it/.test(held.note),
      held.note);
    check('…the form holding the edit is still shown, under the station',
      await page.evaluate(() => document.getElementById('stations-editor-card').getClientRects().length > 0));
    // Typed back to what it was, nothing is unsaved: the next click on the
    // card's station loads it.
    await page.fill('#ef-name', firstName);
    const freed = await page.evaluate(id => {
      const m = state.mapMarkers.find(x => x.mnStationId === id);
      m.fire('click', { originalEvent: new MouseEvent('click'), latlng: m.getLatLng() });
      return { editor: state.editorId, want: id,
        name: document.getElementById('ef-name').value, stnName: m.mnStation.name };
    }, held.other);
    check('with nothing unsaved, a click on it loads it after all',
      freed.editor === freed.want && freed.name === freed.stnName, JSON.stringify(freed));

    // A link, or Back to one, shows a station without loading it (route.js).
    const linked = await page.evaluate(() => {
      const was = state.editorId;
      const other = state.mapMarkers.find(x => x.mnStationId !== was && x.mnStation.lat != null).mnStationId;
      showStationCard(other, { select: false });
      const out = { editor: state.editorId, was, card: state.stnCard.id, other,
        note: document.querySelector('#stn-card .acma-card-note').textContent.replace(/\s+/g, ' ') };
      showStationCard(was);
      return out;
    });
    check('a station shown by a link leaves the details where they were, and says so',
      linked.card === linked.other && linked.editor === linked.was
        && /Edit, at the top, loads it into the station details\./.test(linked.note),
      JSON.stringify(linked));

    log('\nClosing is a decision; opening is a gesture\n');

    await page.click('#stn-card .acma-card-head .stn-dock-back');
    const closed = await page.evaluate(() => {
      const leaderGone = MapLeader.geometry() === null
        && getComputedStyle(document.querySelector('.mn-leader')).display === 'none';
      rerenderStationEditorCard();          // a repaint hook, with a selection still set
      return {
        hidden:  document.getElementById('stn-card').hidden,
        idNull:  state.stnCard.id === null,
        leaderGone,
        stillHidden: document.getElementById('stn-card').hidden,
        stillNoLeader: MapLeader.geometry() === null,
      };
    });
    check('← All stations closes the card and forgets the station', closed.hidden && closed.idNull);
    check('and takes the leader with it', closed.leaderGone);
    check('and nothing passive brings either back', closed.stillHidden && closed.stillNoLeader);

    const reopened = await page.evaluate(`(() => {
      const m = ${lonePin(0)};
      m.fire('click', { originalEvent: new MouseEvent('click'), latlng: m.getLatLng() });
      return !document.getElementById('stn-card').hidden;
    })()`);
    check('but the next pin click is an ask, and reopens it', reopened);

    // An explicit open moves focus in; Escape closes back to the opener — and
    // in full screen, where Escape is also how the map is left, the card's
    // Escape is the card's alone.
    const escaped = await page.evaluate(() => {
      const card = document.getElementById('stn-card');
      const esc = () => card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      // The sign-in button: on the page at every width (the first header button
      // is the phone-only ☰, which refuses focus on a desktop).
      const opener = document.getElementById('btn-auth');
      opener.focus();
      showStationCard(state.stnCard.id, { takeFocus: true });
      const focusedIn = document.activeElement === card;
      esc();
      const out = { focusedIn, hidden: card.hidden, back: document.activeElement === opener };
      // In full screen the header is behind the panel and refuses focus; the
      // card's Escape is still the card's alone, and focus lands on the map.
      toggleMapFullscreen(true);
      opener.focus();
      showStationCard(state.stnCard.id, { takeFocus: true });
      esc();
      out.fullHidden = card.hidden;
      out.fullStill  = state.mapFullscreen;
      out.onMap      = document.activeElement === document.getElementById('leaflet-map');
      toggleMapFullscreen(false);
      return out;
    });
    check('an explicit open puts focus in the card', escaped.focusedIn);
    check('Escape closes it, back to what opened it', escaped.hidden && escaped.back);
    check('in full screen, Escape is the card\'s alone — the map stays full',
      escaped.fullHidden && escaped.fullStill === true);
    check('and focus lands on the map, the opener being behind the panel', escaped.onMap);

    // The opener is often gone by the time the card closes: a table row is
    // replaced by the selection it made, and the phone callout's Details pill
    // dies with the callout. Focus then goes to the same station's row, and
    // failing that to the map — never to <body>.
    const gone = await page.evaluate(() => {
      const s = state.data.stations.find(x => x.id === state.selectedId);
      const ghost = document.createElement('button');
      document.body.appendChild(ghost); ghost.focus();
      showStationCard(s.id, { opener: ghost });
      ghost.remove();
      closeStnCard();
      const a = document.activeElement;
      const row = a && a.closest('#stations-table-wrap tr[data-sid]');
      return { rowSid: row && row.dataset.sid, want: s.id, tag: a && a.tagName, isBody: a === document.body };
    });
    check('with the opener gone, closing lands on that station\'s row',
      gone.rowSid === gone.want && !gone.isBody, `${gone.tag} row=${gone.rowSid}`);

    log('\nOne card over the map at a time\n');

    const excl = await page.evaluate(() => {
      const el = id => document.getElementById(id);
      const s = state.data.stations.find(x => x.id === state.selectedId);
      const out = {};
      showStationCard(s.id);
      showAcmaCard('no-such-device');          // opens the card in its loading state
      out.acmaHidesStn = el('stn-card').hidden && !el('acma-card').hidden;
      showStationCard(s.id);
      out.stnHidesAcma = el('acma-card').hidden && !el('stn-card').hidden
        && state.acma.cardDeviceId === null;
      // A field station and one of its repeaters, both on the map.
      const pair = (() => {
        for (const f of state.data.stations) {
          if (f.lat == null) continue;
          const r = findRepeaterMatches(f).find(x => x.lat != null);
          if (r) return [f, r];
        }
        return null;
      })();
      if (pair) {
        showStationCard(s.id);
        // The radio path is shown on the profile card, at the head of the
        // path tools: open while MapBackbone has it and the card carries its
        // rows.
        const pathOpen = () => !!MapBackbone.current() && !!el('path-profile-panel').querySelector('.path-card-rows');
        MapBackbone.open('field', pair[0].id, pair[1].id);
        out.pathOffMap = !document.querySelector('.mn-map-stage .path-card-rows')
          && !!el('path-profile-panel').closest('#stations-path-cards') && pathOpen();
        out.pathKeepsStn = !el('stn-card').hidden && pathOpen();
        showAcmaCard('no-such-device');
        out.acmaKeepsPath = pathOpen() && !el('acma-card').hidden;
        MapBackbone.open('field', pair[0].id, pair[1].id);
        out.pathKeepsAcma = !el('acma-card').hidden && pathOpen();
        MapBackbone.closeCard();
      } else {
        out.pathOffMap = out.pathKeepsStn = out.acmaKeepsPath = out.pathKeepsAcma = 'no pair';
      }
      closeAcmaCard();
      return out;
    });
    check('the ACMA card closes the station card on its way open', excl.acmaHidesStn);
    check('and the station card closes the ACMA card', excl.stnHidesAcma);
    check('a radio path is shown on the profile card in the path tools, not over the map', excl.pathOffMap === true,
      String(excl.pathOffMap));
    check('…so opening it leaves the station card open', excl.pathKeepsStn === true, String(excl.pathKeepsStn));
    check('…and it and the ACMA card no longer close each other',
      excl.acmaKeepsPath === true && excl.pathKeepsAcma === true,
      `${excl.acmaKeepsPath} / ${excl.pathKeepsAcma}`);

    log('\nA row selection paints it too — the keyboard\'s way onto the map\n');

    const fromRow = await page.evaluate(async () => {
      const other = state.data.stations.filter(x => x.lat != null && x.id !== state.selectedId)[3];
      selectStation(other.id);
      // The view change may be an animated zoom; the leader is measured once
      // the map has arrived.
      await new Promise(r => state.map._animatingZoom ? state.map.once('zoomend', r) : r());
      await new Promise(r => setTimeout(r, 300));
      return {
        title: document.getElementById('stn-card-title').textContent.trim(),
        name:  stnCardTitleText(other),
        popup: !!document.querySelector('.leaflet-popup'),
      };
    });
    const rowLead = await page.evaluate(leaderFit);
    check('selecting a row paints the card for that station', fromRow.title === fromRow.name);
    check('and points at its pin with the leader — no callout, at any width',
      !fromRow.popup && !!rowLead && rowLead.atPin && rowLead.onTop,
      rowLead ? `popup=${fromRow.popup} ${JSON.stringify({ ring: rowLead.ring, pin: rowLead.pin })}` : `popup=${fromRow.popup}, no leader`);
    // With the side panel open the station is in it, and the map has its label
    // beside the pin, not the card over the map (#299).
    check('with the side panel open, the card is in it and the map has the label, beside the pin',
      !!rowLead && rowLead.docked && rowLead.pin.x < rowLead.box.left && rowLead.pin.y > rowLead.box.top
        && rowLead.pin.y < rowLead.box.bottom, rowLead ? JSON.stringify({ pin: rowLead.pin, box: rowLead.box }) : '');

    // Not hard against the card's edge: in the middle of the map the card
    // leaves open — the strip right of it, halfway down (MapLeader.centreFor).
    // The station's own position, not its marker's, which a fan can move.
    const mapNow = () => page.evaluate(() => {
      const s = state.data.stations.find(x => x.id === state.stnCard.id);
      const p = state.map.latLngToContainerPoint([s.lat, s.lon]);
      const card = document.getElementById('stn-card');
      const c = card.getBoundingClientRect();
      const k = state.map.getContainer().getBoundingClientRect();
      const size = state.map.getSize();
      const m = state.map.getCenter();
      // The card in the side panel leaves the whole map open: its middle.
      const left = card.classList.contains('is-docked') ? 0 : c.right - k.left;
      return {
        pin: { x: Math.round(p.x), y: Math.round(p.y) },
        want: { x: Math.round((left + size.x) / 2), y: Math.round(size.y / 2) },
        centre: { lat: m.lat, lng: m.lng, z: state.map.getZoom() }, w: Math.round(c.width),
      };
    });
    const mid = await mapNow();
    check('in the middle of the map the card leaves open — all of it, with the card in the side panel',
      Math.abs(mid.pin.x - mid.want.x) <= 2 && Math.abs(mid.pin.y - mid.want.y) <= 2,
      JSON.stringify({ pin: mid.pin, want: mid.want }));

    // In the side panel the card has no width of its own — the panel's edge
    // is its width — so no handle (card-width.js tests the map card's).
    const grip = await page.evaluate(() => {
      const g = document.querySelector('#stn-card + .mn-cardw');
      return { none: !g || g.hidden || !g.getClientRects().length };
    });
    check('in the side panel the card has no width handle of its own', grip.none, JSON.stringify(grip));

    // From the keyboard: Enter on a row's button. The table repaints under
    // the keyboard and used to drop focus to <body>; it finds the row again,
    // and the card's Escape returns to it.
    await page.evaluate(() => { state.map.closePopup(); closeStnCard(false); });
    // A row that is not the selected one — Enter on that would deselect.
    const rowSid = await page.evaluate(() => [...document.querySelectorAll('#stations-table-wrap tr[data-sid]')]
      .find(tr => tr.dataset.sid !== state.selectedId).dataset.sid);
    const rowBtn = page.locator(`#stations-table-wrap tr[data-sid="${rowSid}"] button`).first();
    // The radio path clicked above brought the link budget up, and beside the
    // map that is the side panel's 〽️ pane, with the list under 📍 hidden — a
    // row there cannot take focus. So the list's pane comes up first, as 📍
    // would bring it.
    await page.evaluate(sid => dockReveal(document.querySelector(`#stations-table-wrap tr[data-sid="${sid}"]`)), rowSid);
    await rowBtn.focus();
    await page.keyboard.press('Enter');
    const keyed = await page.evaluate(sid => {
      // Beside the map the pick puts the station in the side panel and the
      // list folds away under it (#299) — not shut, only out of sight — so
      // focus goes to the station rather than a row it hides.
      const card = document.getElementById('stn-card');
      const list = document.getElementById('stations-list-card');
      const out = { kept: document.activeElement === card, selected: state.selectedId === sid,
        folded: !list.getClientRects().length, open: !document.getElementById('stations-list-body').hidden,
        card: !card.hidden && card.classList.contains('is-docked') };
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const a = document.activeElement, row = a && a.closest('#stations-table-wrap tr[data-sid]');
      out.backOnRow = !!row && row.dataset.sid === sid && list.getClientRects().length > 0;
      return out;
    }, rowSid);
    check('Enter on a row selects it, the list folds away under the station, focus on the station',
      keyed.kept && keyed.selected && keyed.folded && keyed.open && keyed.card, JSON.stringify(keyed));
    check('and Escape on it brings the list back, focus on that station\'s row', keyed.backOnRow, JSON.stringify(keyed));

    log('\nThe modes that share the card\'s pills\n');

    // Move pin takes the map: the card gives way, and arming twice arms once.
    const modes = await page.evaluate(() => {
      const s = state.data.stations.find(x => x.id === state.selectedId)
        || state.data.stations.find(x => x.lat != null);
      showStationCard(s.id);
      MapMovePin.start(s.id);
      const armedOnce = MapMovePin.armed() === s.id;
      const cardClosed = document.getElementById('stn-card').hidden;
      MapMovePin.start(s.id);
      const icons = document.querySelectorAll('.mn-movepin-icon').length;
      const panels = document.querySelectorAll('.mn-movepin-panel').length;
      MapMovePin.cancel();
      return { armedOnce, cardClosed, icons, panels,
        left: document.querySelectorAll('.mn-movepin-icon, .mn-movepin-panel').length };
    });
    check('arming Move pin from the card closes the card — the mode takes the map',
      modes.armedOnce && modes.cardClosed);
    check('and arming it twice arms it once', modes.icons === 1 && modes.panels === 1,
      `${modes.icons} pin(s), ${modes.panels} panel(s)`);
    check('so cancel leaves nothing on the map', modes.left === 0, `${modes.left} left`);

    // Blast radius is a display mode, so the card stays; its pill has to flip
    // in place, with the keyboard still on it.
    const blast = await page.evaluate(() => {
      const r = state.data.stations.find(x => x.roles.includes('repeater') && x.repeater && x.lat != null);
      if (!r) return { none: true };
      showStationCard(r.id);
      const find = () => [...document.querySelectorAll('#stn-card .stn-card-actions .pill')]
        .find(b => /blast radius/.test(b.textContent));
      const pill = find();
      if (!pill) return { none: true };
      pill.focus();
      pill.click();
      const again = find();
      const out = { label: again && again.textContent.trim(), focused: document.activeElement === again,
        armed: state.mapBlast === true };
      MapBlast.disarm();
      out.backLabel = find() && find().textContent.trim();
      closeStnCard(false);
      return out;
    });
    check('a blast pill pressed on the card flips its label in place',
      blast.none || (blast.armed && blast.label === '💥 Hide blast radius'), blast.label);
    check('with the keyboard still on it through the repaint', blast.none || blast.focused);
    check('and disarming puts the label back',
      blast.none || blast.backLabel === '💥 Show blast radius', blast.backLabel);

    // "Field data →" is the third door into the Field Data tab, after the
    // picker itself and the Message Log's per-address one — and the first that
    // starts from a station. The datastore is blocked by the network policy, so
    // what is asserted here is the handoff: the tab changes, the picker lands on
    // this station, and its addressable sensors are ticked. What happens to the
    // query after that is `npm run fieldprobe`'s subject.
    const toField = await page.evaluate(async () => {
      const s = state.data.stations.find(x =>
        x.lat != null && ArroData.fieldAddrs(x).length > 0) || state.data.stations[0];
      showStationCard(s.id);
      const pill = document.querySelector('#stn-card .mn-field-data');
      const label = pill && pill.textContent.trim();
      pill.click();
      await new Promise(r => setTimeout(r, 120));
      const q = ArroData.ad.fq;
      return {
        label, tab: state.activeTab, source: ArroData.ad.source,
        id: q && q.stationId, want: s.id,
        ticked: q ? q.sensors.length : 0, addrs: ArroData.fieldAddrs(s).length,
        probeBlock: !!document.querySelector('#ad-side .ad-field-probe'),
      };
    });
    check('Field data → is on the card, with its own icon',
      toField.label === '🌡️ Field data →', toField.label);
    check('and it opens the Field Data tab, on that station',
      toField.tab === 'field' && toField.source === 'field' && toField.id === toField.want,
      `${toField.tab}/${toField.source} ${toField.id} vs ${toField.want}`);
    check('with every address it can be reached on already ticked',
      toField.ticked === toField.addrs && toField.ticked > 0,
      `${toField.ticked} of ${toField.addrs}`);
    check('and the datastore block drawn under them', toField.probeBlock);

    await page.evaluate(() => { switchTab('stations'); });
    await page.waitForFunction(() => !!state.map && state.mapMarkers.length > 0, null, { timeout: 20_000 });
    await page.waitForFunction(() => !state.map._animatingZoom, null, { timeout: 10_000 });

    // The ACMA card is three tabs' furniture; opening it on another tab must
    // not forget which station this map was looking at.
    const kept = await page.evaluate(() => {
      const s = state.data.stations.find(x => x.lat != null);
      showStationCard(s.id);
      switchTab('workbench');
      showAcmaCard('no-such-device');
      closeAcmaCard();
      const idKept = state.stnCard.id === s.id;
      switchTab('stations');
      const title = document.getElementById('stn-card-title');
      return { idKept, shown: !document.getElementById('stn-card').hidden,
        title: title && title.textContent.trim(), name: stnCardTitleText(s) };
    });
    check('a transmitter card opened on the Workbench leaves the station card\'s memory alone',
      kept.idKept);
    check('so it is back on the map when the tab is', kept.shown && kept.title === kept.name);
    await page.waitForFunction(() => !state.map._animatingZoom, null, { timeout: 10_000 });

    log('\nA pin picked out of a fanned stack keeps its leader\n');

    // Two stations a few metres apart share a pin's pixels: the first click
    // fans them out, the second picks one, and the leader runs to where the
    // pick is *fanned out to*. The pointer then goes to the far side of the
    // map — on its way to the card — and the fan holds, because folding it
    // would take the pin the card is on back into the stack.
    const fan = await page.evaluate(async () => {
      const all = state.data.stations.filter(x => x.lat != null && x.lon != null)
        .sort((a, b) => a.lat - b.lat);
      let a = null;
      for (let i = 0; i < all.length - 1 && !a; i++) {
        for (let j = i + 1; j < all.length && all[j].lat - all[i].lat < 0.0003; j++) {
          if (Math.abs(all[j].lon - all[i].lon) < 0.0003 && (all[j].lat !== all[i].lat || all[j].lon !== all[i].lon)) {
            a = all[i]; break;
          }
        }
      }
      if (!a) return { none: true };
      closeStnCard(false);
      const m = state.mapMarkers.find(x => x.mnStationId === a.id);
      state.map.setView([a.lat, a.lon], 15, { animate: false });
      const card = document.getElementById('stn-card').getBoundingClientRect();
      const k = state.map.getContainer().getBoundingClientRect();
      const p = state.map.latLngToContainerPoint([a.lat, a.lon]);
      // Right of the card on the map; with the card in the side panel, right
      // of the map's left edge.
      const left = stnCardDocked() ? 0 : card.right - k.left;
      state.map.panBy([p.x - (left + 220), 0], { animate: false });
      const fire = () => m.fire('click', { originalEvent: new MouseEvent('click'), latlng: m.getLatLng() });
      const fans = MapSpider.willFan(m);
      fire();
      const cardAfterFan = !document.getElementById('stn-card').hidden;
      fire();
      await new Promise(r => setTimeout(r, 350));
      const g = MapLeader.geometry();
      const q = state.map.latLngToContainerPoint(m.getLatLng());
      return {
        id: a.id, fans, cardAfterFan,
        fanned: Math.abs(m.getLatLng().lat - a.lat) > 1e-7 || Math.abs(m.getLatLng().lng - a.lon) > 1e-7,
        onPick: !!g && g.id === a.id && Math.hypot(g.ring.x - q.x, g.ring.y - q.y) < 1.5,
        far: { x: k.left + k.width - 30, y: k.top + k.height - 30 },
      };
    });
    if (fan.none) {
      check('(no two stations close enough to stack — the fan checks are skipped)', true);
    } else {
      check('the first click on a stack fans it and paints no card', fan.fans && !fan.cardAfterFan);
      check('the second picks a pin, and the leader runs to where it is fanned out to',
        fan.fanned && fan.onPick, JSON.stringify(fan));
      await page.mouse.move(fan.far.x, fan.far.y);
      await page.waitForTimeout(150);
      const held = await page.evaluate(id => {
        const s = state.data.stations.find(x => x.id === id);
        const m = state.mapMarkers.find(x => x.mnStationId === id);
        const stillOut = Math.abs(m.getLatLng().lat - s.lat) > 1e-7 || Math.abs(m.getLatLng().lng - s.lon) > 1e-7;
        // A click on the empty map folds the fan; the pin goes home and the
        // leader goes with it.
        state.map.fire('click', { latlng: state.map.getCenter(), originalEvent: new MouseEvent('click') });
        const g = MapLeader.geometry();
        const q = state.map.latLngToContainerPoint([s.lat, s.lon]);
        return { stillOut, home: !!g && Math.hypot(g.ring.x - q.x, g.ring.y - q.y) < 1.5 };
      }, fan.id);
      check('the pointer leaving the fan does not fold it while the card is on the pick', held.stillOut);
      check('and when the fan folds, the leader follows the pin home', held.home);
    }

    log('\nA Repeaters listening row pulses the pin it moved the map to\n');

    // The row moves the view and not the card, so the pin is pointed at with a
    // ping in the leader's gold — two pulses and gone — and no callout.
    const pinged = await page.evaluate(async () => {
      setMapFocusRepeater(null);
      const r = state.data.stations.find(x => x.roles.includes('repeater') && x.lat != null
        && state.mapMarkers.some(m => m.mnStationId === x.id));
      const before = state.stnCard.id;
      focusRepeaterOnMap(r.id);
      await new Promise(res => state.map._animatingZoom ? state.map.once('zoomend', res) : res());
      await new Promise(res => setTimeout(res, 300));
      const m = state.mapMarkers.find(x => x.mnStationId === r.id);
      const q = state.map.latLngToContainerPoint(m.getLatLng());
      const c = document.querySelector('.mn-leader-ping circle');
      return {
        ping:  !!c,
        atPin: !!c && Math.hypot(+c.getAttribute('cx') - q.x, +c.getAttribute('cy') - q.y) < 1.5,
        popup: !!document.querySelector('.leaflet-popup'),
        cardSame: state.stnCard.id === before,
      };
    });
    check('a ring pulses round the repeater\'s pin, and no callout opens',
      pinged.ping && pinged.atPin && !pinged.popup, JSON.stringify(pinged));
    check('and the card stays on the station it was on', pinged.cardSame);
    await page.waitForTimeout(2400);
    check('two pulses, and it is gone',
      await page.evaluate(() => !document.querySelector('.mn-leader-ping')));

    // ── B. Phone ────────────────────────────────────────────────────────
    log('\nOn a phone: a callout that fits, and a card that is a sheet\n');

    const phone = await openStations(browser, server, errors,
      { viewport: { width: 375, height: 667 }, hasTouch: true });
    const pp = phone.page;

    const compact = await pp.evaluate(`(() => {
      const m = ${lonePin(0)};
      m.fire('click', { originalEvent: new MouseEvent('click'), latlng: m.getLatLng() });
      const pop = document.querySelector('.leaflet-popup');
      const row = document.querySelector('.leaflet-popup .mn-popup-actions');
      const kids = row ? [...row.children] : [];
      const close = document.querySelector('.leaflet-container a.leaflet-popup-close-button');
      const cs = close && getComputedStyle(close);
      return {
        id: m.mnStationId,
        cardHidden: document.getElementById('stn-card').hidden,
        noWind:  !document.querySelector('.leaflet-popup [id^="mn-wind-"]'),
        noIds:   !/AlertID/.test(document.querySelector('.leaflet-popup-content').textContent),
        noExpander: !document.querySelector('.leaflet-popup .mn-popup-expand'),
        two:     kids.length === 2,
        details: kids[0] && kids[0].classList.contains('mn-popup-details'),
        copy:    kids[1] && kids[1].classList.contains('mn-copy-latlon'),
        popW:    pop ? pop.getBoundingClientRect().width : 0,
        mapW:    document.getElementById('leaflet-map').clientWidth,
        maxH:    m.getPopup().options.maxHeight,
        closeW:  cs ? parseFloat(cs.width) : 0,
        closeH:  cs ? parseFloat(cs.height) : 0,
      };
    })()`);
    check('a pin tap opens the callout alone — no card yet', compact.cardHidden);
    check('the phone callout is identity and two pills: Details, then Copy',
      compact.two && compact.details && compact.copy);
    check('with nothing else — no wind line, no ALERT ids, no expander',
      compact.noWind && compact.noIds && compact.noExpander);
    check('and it fits inside the map', compact.popW > 0 && compact.popW <= compact.mapW,
      `${Math.round(compact.popW)} px in a ${compact.mapW} px map`);
    check('scrolling inside itself past 220 px rather than growing', compact.maxH === 220);
    check('the close button is finger-sized', compact.closeW >= 42 && compact.closeH >= 42,
      `${compact.closeW}×${compact.closeH}`);

    // Leaflet pans the map to fit the callout; let that settle before the tap.
    await pp.waitForTimeout(400);
    await pp.click('.leaflet-popup .mn-popup-details');
    // A closed callout fades for 200 ms before Leaflet removes its container.
    await pp.waitForFunction(() => !document.querySelector('.leaflet-popup'),
      null, { timeout: 3000 }).catch(() => {});
    const sheet = await pp.evaluate(() => {
      const card = document.getElementById('stn-card');
      const r = card.getBoundingClientRect();
      const map = document.getElementById('leaflet-map').getBoundingClientRect();
      return {
        // Leaflet keeps map._popup pointing at the last one after it closes.
        popupGone: !document.querySelector('.leaflet-popup')
                   && !(state.map._popup && state.map._popup.isOpen()),
        shown:     !card.hidden,
        focused:   document.activeElement === card,
        spans:     r.width >= map.width - 24,
        capped:    r.height <= map.height * 0.5 + 8,
        w: Math.round(r.width), h: Math.round(r.height), mapW: Math.round(map.width), mapH: Math.round(map.height),
      };
    });
    check('Details gives the callout up for the card', sheet.popupGone && sheet.shown,
      `popupGone=${sheet.popupGone} shown=${sheet.shown}`);
    check('which takes focus — this open was asked for by name', sheet.focused);
    check('and is a sheet across the bottom of the map, capped so the map shows above it',
      sheet.spans && sheet.capped, `${sheet.w}×${sheet.h} on a ${sheet.mapW}×${sheet.mapH} map`);

    // The sheet comes up over the bottom half of the map, which is often
    // where the tapped pin is: the map moves it up clear, and the leader
    // stands up out of the sheet's top edge to it.
    await pp.waitForTimeout(450);
    const sheetLead = await pp.evaluate(leaderFit);
    check('the sheet\'s leader runs up out of its top edge to the pin, clear above it',
      !!sheetLead && sheetLead.atPin && sheetLead.onTop && sheetLead.pin.y < sheetLead.box.top,
      sheetLead ? JSON.stringify({ from: sheetLead.from, ring: sheetLead.ring, box: sheetLead.box }) : 'no leader');

    // With the sheet open, a tap on another pin moves the sheet to it and
    // opens no callout: one surface, one station.
    const follow = await pp.evaluate(`(() => {
      const m = ${lonePin(1)};
      m.fire('click', { originalEvent: new MouseEvent('click'), latlng: m.getLatLng() });
      const t = document.getElementById('stn-card-title');
      return { title: t && t.textContent.trim(), name: stnCardTitleText(m.mnStation),
        popup: !!(state.map._popup && state.map._popup.isOpen()),
        shown: !document.getElementById('stn-card').hidden,
        focused: document.getElementById('stn-card').contains(document.activeElement) };
    })()`);
    check('with the sheet open, a tap on another pin moves the sheet to it',
      follow.shown && follow.title === follow.name, `"${follow.title}" vs "${follow.name}"`);
    check('and opens no callout under it', !follow.popup);
    check('without moving focus — a paint, not an open', follow.focused);
    await pp.waitForTimeout(450);
    const followLead = await pp.evaluate(leaderFit);
    check('and the leader moves to the new pin with it',
      !!followLead && followLead.id === followLead.want && followLead.atPin,
      followLead ? JSON.stringify({ id: followLead.id, want: followLead.want }) : 'no leader');

    // ⌃ on the name's row stretches the sheet to nearly the map's height and
    // ⌄ puts it back; closing the card forgets it.
    const tall = await pp.evaluate(() => {
      const card = document.getElementById('stn-card');
      const map = document.getElementById('leaflet-map').getBoundingClientRect();
      const btn = card.querySelector('.stn-card-expand');
      const before = card.getBoundingClientRect().height;
      const vis = !!btn && getComputedStyle(btn).display !== 'none' && btn.getBoundingClientRect().width >= 40;
      btn.click();
      const up = card.getBoundingClientRect().height;
      const pressed = btn.getAttribute('aria-expanded');
      btn.click();
      const down = card.getBoundingClientRect().height;
      btn.click();
      closeStnCard(false);
      return { vis, before, up, down, pressed, mapH: map.height, forgot: !card.classList.contains('is-tall') };
    });
    check('a phone card has a finger-sized expand button', tall.vis);
    check('which stretches the sheet to nearly the map\'s height, and shrinks it back',
      tall.up >= tall.mapH - 24 && tall.up > tall.before + 40 && Math.abs(tall.down - tall.before) < 4 && tall.pressed === 'true',
      JSON.stringify(tall));
    check('and closing the card forgets it', tall.forgot);
    await pp.evaluate(() => { const m = state.data.stations.filter(x => x.lat != null)[0]; selectStation(m.id); document.getElementById('stn-card').focus(); });

    await pp.keyboard.press('Escape');
    const rowOnPhone = await pp.evaluate(() => {
      const closedByEsc = document.getElementById('stn-card').hidden;
      const other = state.data.stations.filter(x => x.lat != null && x.id !== state.stnCard.id)[7];
      selectStation(other.id);
      const title = document.getElementById('stn-card-title');
      return {
        closedByEsc,
        shown: !document.getElementById('stn-card').hidden,
        title: title && title.textContent.trim(),
        name:  stnCardTitleText(other),
        popup: !!(state.map._popup && state.map._popup.isOpen()),
      };
    });
    check('Escape closes the sheet', rowOnPhone.closedByEsc);
    check('a row selection on a phone opens the card, not the callout',
      rowOnPhone.shown && rowOnPhone.title === rowOnPhone.name && !rowOnPhone.popup,
      `shown=${rowOnPhone.shown} "${rowOnPhone.title}" vs "${rowOnPhone.name}" popup=${rowOnPhone.popup}`);
    await phone.context.close();

    // ── C. Discoverability ──────────────────────────────────────────────
    log('\nThe layers that are off say where they are\n');

    const fresh = await openStations(browser, server, errors,
      { viewport: { width: 1440, height: 900 } });
    const fp = fresh.page;

    const tip = await fp.evaluate(() => ({
      shown: !document.getElementById('map-note').hidden,
      text:  document.getElementById('map-note').textContent,
      seen:  localStorage.getItem('mn-hint-display'),
    }));
    // …and told where it is: 🗺️ Map look, the top button on the right of the
    // map, which opens Layers (app.js, openMapLook).
    check('a first visit is told about Layers, where it is, once',
      tip.shown && /Map look/.test(tip.text) && /quiet/.test(tip.text) && /right of the map/.test(tip.text)
        && tip.seen === '1',
      `shown=${tip.shown} seen=${tip.seen} "${tip.text}"`);
    await fp.reload({ waitUntil: 'load', timeout: LOAD_TIMEOUT });
    await fp.waitForFunction(() => typeof state !== 'undefined' && !!state.data, null, { timeout: LOAD_TIMEOUT });
    await fp.evaluate(() => switchTab('stations'));
    await fp.waitForFunction(() => !!state.map, null, { timeout: LOAD_TIMEOUT });
    const again = await fp.evaluate(() => document.getElementById('map-note').hidden);
    check('and not told again', again === true);

    const legend = await fp.evaluate(() => {
      // Wind regions are ON by default since #176, so the "layers that are off"
      // line is measured with it explicitly off — that line is about the state,
      // not about which layer happens to be the default.
      const wasWind = state.mapWind;
      state.mapWind = false;
      const before = mapLegendHtml();
      state.mapWind = true; rerenderMapLegend();
      const windOn = document.getElementById('map-legend').innerHTML;
      state.mapWind = wasWind;
      state.mapLos = true; rerenderMapLegend();
      const losOn = document.getElementById('map-legend').innerHTML;
      state.mapLos = false; rerenderMapLegend();
      const heads = [...document.querySelectorAll('#map-display-block .map-display-h')].map(h => h.textContent.trim());
      return {
        offLine: /Also available/.test(before) && /Wind regions/.test(before) && /Line-of-sight/.test(before),
        windEntry: /Wind regions A–D/.test(windOn) && !/Also available[^<]*Wind regions/.test(windOn),
        // Every region is its own row now, with the speed and the pressure
        // ratio that make the letter mean something (#176) — the whole point of
        // the change, so it is asserted rather than left to the eye.
        windRows: ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'C', 'D']
                    .every(r => new RegExp(`<strong>${r}</strong>`).test(windOn))
                  && /45 m\/s \(162 km\/h\)/.test(windOn)
                  && /80 m\/s \(288 km\/h\)/.test(windOn)
                  && /3\.2× Region A/.test(windOn)
                  && (windOn.match(/legend-wind-cyc/g) || []).length === 3,
        losEntry:  /Line of sight/.test(losOn) && /legend-line-los/.test(losOn)
                   && !/Also available[^<]*Line-of-sight/.test(losOn),
        heads,
      };
    });
    check('the legend names the optional layers that are off, and where to turn them on', legend.offLine);
    check('turning wind on gives it a legend entry and takes it off that line', legend.windEntry);
    check('the wind key lists all ten regions, with speeds and what they cost', legend.windRows);
    check('the same for line of sight', legend.losEntry);
    // Four since #186 — "Link colour" joined them when the fade-margin switch
    // became one of three radio buttons and the frequency colouring the default
    // — five since the base maps stopped being a panel of their own and became
    // the first section of this one, and six since the station pins' shapes,
    // grey and outlines took a section under them (map-symbols.js) — and five
    // again since Link colour became a card under Stations & links.
    check('the 🗺️ flyout is grouped under five headings, base maps first',
      legend.heads.join('|') === 'Base maps|Station pins|Stations & links|Overlay layers|Labels & export',
      legend.heads.join(' | '));
    await fresh.context.close();

    // ── D. The station in the side panel (#299) ──────────────────────────
    log('\nBeside the map, the side panel becomes the station\n');
    const dk = await openStations(browser, server, errors, { viewport: { width: 1440, height: 900 } });
    const dp = dk.page;
    const dId = await dp.evaluate(`(() => {
      const m = ${lonePin(0)};
      m.fire('click', { originalEvent: new MouseEvent('click'), latlng: m.getLatLng() });
      return m.mnStationId;
    })()`);
    await dp.waitForTimeout(500);
    const d0 = await dp.evaluate(id => {
      const card = document.getElementById('stn-card');
      const cards = document.getElementById('stations-cards');
      const vis = el => !!el && el.getClientRects().length > 0;
      const s = state.data.stations.find(x => x.id === id);
      const label = document.getElementById('stn-label');
      return {
        docked: card.classList.contains('is-docked'), first: cards.firstElementChild === card,
        inPane: !!card.closest('#help-panel .dock-pane'), showing: dockShowing(),
        listFolded: !vis(document.getElementById('stations-list-card')),
        formHidden: !vis(document.getElementById('stations-editor-card')),
        back: (card.querySelector('.stn-dock-back') || {}).textContent,
        name: (document.getElementById('stn-card-title') || {}).textContent, title: stnCardTitleText(s), want: s.name,
        kind: !!card.querySelector('.stn-dock-kind .mn-pop-pill'),
        heard: !!document.getElementById('stn-dock-heard'),
        edit: (card.querySelector('.stn-dock-edit') || {}).textContent,
        tools: [...card.querySelectorAll('.stn-dock-tool')].map(b => b.dataset.tool),
        tabs: [...card.querySelectorAll('.stn-cv-tab')].map(t => t.textContent.trim()),
        views: !!card.querySelector('.stn-cv-views'),
        carried: findRepeaterMatches(s).length,
        carriersIn: !!card.querySelector('#stn-grp-radio #stations-carriers-card'),
        label: { shown: vis(label), text: label.textContent, box: label.getBoundingClientRect().toJSON() },
        leader: MapLeader.geometry(), crown: card.classList.contains('mn-leader-card'),
      };
    }, dId);
    check('a pin click puts the station in the side panel, at the head of its Stations pane',
      d0.docked && d0.first && d0.inPane && d0.showing === 'stations', JSON.stringify(d0));
    check('…the station list folded away under it, and the form not shown', d0.listFolded && d0.formHidden);
    check('its header: ← All stations, the name, its kind, last heard and Edit',
      /All stations/.test(d0.back) && d0.name === d0.title && d0.kind && d0.heard && /Edit/.test(d0.edit),
      JSON.stringify({ back: d0.back, name: d0.name, edit: d0.edit }));
    check('the tool bar: Best repeater, Radio coverage, Before you dig and More',
      ['map-bestrep', 'map-polar', 'map-dig'].every(t => d0.tools.includes(t)) && d0.tools[d0.tools.length - 1] === 'radio',
      d0.tools.join(','));
    check('tabs Overview · Data · Radio · Flood · Site · Visits, and no Tabs | List switch',
      d0.tabs.join(',') === 'Overview,Data,Radio,Flood,Site,Visits' && !d0.views, d0.tabs.join(','));
    check('Repeaters listening is in its Radio tab', d0.carried === 0 || d0.carriersIn, `${d0.carried} carrier(s)`);
    check('the map shows a small label by the pin — its name — and not the card',
      d0.label.shown && d0.label.text.includes(d0.want) && d0.label.box.width < 260, JSON.stringify(d0.label));
    check('…and the leader rings the pin from the label', !!d0.leader && d0.leader.id === dId && !d0.crown,
      JSON.stringify(d0.leader));

    // Edit: the form in the station's place, the header still there; ✓ Done
    // puts it away.
    await dp.click('#stn-card .stn-dock-edit');
    await dp.waitForTimeout(700);
    const d1 = await dp.evaluate(() => {
      const vis = el => !!el && el.getClientRects().length > 0;
      const card = document.getElementById('stn-card');
      return { form: vis(document.getElementById('stations-editor-card')), head: vis(card.querySelector('.stn-dock-head')),
        tabs: vis(card.querySelector('.stn-cv-tabs')), pressed: card.querySelector('.stn-dock-edit').getAttribute('aria-pressed'),
        focusIn: document.getElementById('stations-editor-card').contains(document.activeElement) };
    });
    check('Edit shows the form under the station\'s header, its tabs put away, focus in the form',
      d1.form && d1.head && !d1.tabs && d1.pressed === 'true' && d1.focusIn, JSON.stringify(d1));
    await dp.click('#stn-card .stn-dock-edit');
    await dp.waitForTimeout(200);
    const d2 = await dp.evaluate(() => ({
      form: document.getElementById('stations-editor-card').getClientRects().length > 0,
      tabs: document.querySelector('#stn-card .stn-cv-tabs').getClientRects().length > 0,
      focus: document.activeElement === document.querySelector('#stn-card .stn-dock-edit'),
    }));
    check('✓ Done puts the form away and the tabs back, focus kept on it', !d2.form && d2.tabs && d2.focus, JSON.stringify(d2));

    // A tool from the bar: its pane, with the station picked; the station
    // waits in its own pane, the label on the map says where.
    await dp.click('#stn-card .stn-dock-tool[data-tool="map-polar"]');
    await dp.waitForTimeout(300);
    const d3 = await dp.evaluate(id => ({ showing: dockShowing(),
      label: document.getElementById('stn-label').getClientRects().length > 0, card: state.stnCard.id === id }), dId);
    check('Radio coverage opens its pane, the station kept and its label still on the map',
      d3.showing === 'map-polar' && d3.label && d3.card, JSON.stringify(d3));
    await dp.click('#stn-label');
    await dp.waitForTimeout(300);
    const d4 = await dp.evaluate(() => ({ showing: dockShowing(),
      focus: document.getElementById('stn-card').contains(document.activeElement) }));
    check('a press on the label brings the side panel back to the station, focus in it',
      d4.showing === 'stations' && d4.focus, JSON.stringify(d4));
    await dp.click('#stn-card .stn-dock-tool[data-tool="radio"]');
    await dp.waitForTimeout(200);
    check('More ▸ opens the 📻 Radio list of tools', await dp.evaluate(() => dockShowing() === 'radio'));
    await dp.evaluate(() => setDockTab('stations'));

    // The side panel shut: the card is on the map, as it was; opened again,
    // it goes back in.
    const d5 = await dp.evaluate(async () => {
      shutDock({ instant: true });
      await new Promise(r => setTimeout(r, 200));
      const card = document.getElementById('stn-card');
      const shut = { onMap: !card.closest('#help-panel') && !card.classList.contains('is-docked') && !card.hidden,
        label: document.getElementById('stn-label').hidden, close: !!card.querySelector('button[aria-label="Close the station card"]') };
      setDockTab('stations', { instant: true });
      await new Promise(r => setTimeout(r, 200));
      return { shut, back: card.classList.contains('is-docked') && !!card.closest('#help-panel') };
    });
    check('with the side panel shut the card is on the map, as it was — × and all, no label',
      d5.shut.onMap && d5.shut.label && d5.shut.close, JSON.stringify(d5));
    check('…and opened again, the station goes back into it', d5.back);

    // ← All stations: the station put down, the list back, focus on its row.
    await dp.click('#stn-card .stn-dock-back');
    await dp.waitForTimeout(300);
    const d6 = await dp.evaluate(id => {
      const a = document.activeElement, row = a && a.closest('#stations-table-wrap tr[data-sid]');
      return { closed: document.getElementById('stn-card').hidden && state.stnCard.id === null,
        deselected: state.selectedId === null,
        list: document.getElementById('stations-list-card').getClientRects().length > 0,
        label: document.getElementById('stn-label').hidden,
        row: row && row.dataset.sid, want: id, tag: a && a.tagName };
    }, dId);
    check('← All stations puts the station down: the card gone, the selection cleared, the list back',
      d6.closed && d6.deselected && d6.list && d6.label, JSON.stringify(d6));
    check('…focus on that station\'s row in the list', d6.row === d6.want, JSON.stringify(d6));

    // + Propose and + New on the station's own header: the list's pair fold
    // away with the list. A press puts the station down and opens the blank
    // form; with something in the form not saved, it is never thrown away.
    const pick = async () => {
      await dp.evaluate(`(() => {
        const m = ${lonePin(0)};
        m.fire('click', { originalEvent: new MouseEvent('click'), latlng: m.getLatLng() });
      })()`);
      await dp.waitForTimeout(500);
    };
    await pick();
    const d7 = await dp.evaluate(() => ({
      docked: document.getElementById('stn-card').classList.contains('is-docked'),
      btns: [...document.querySelectorAll('#stn-card .stn-dock-head .stn-dock-add')].map(b => b.textContent.trim()),
      titled: [...document.querySelectorAll('#stn-card .stn-dock-add')].every(b => (b.title || '').length > 20),
      listShown: document.getElementById('stations-list-card').getClientRects().length > 0,
    }));
    check('the docked header carries + Propose and + New (the list, folded away, does not)',
      d7.docked && d7.btns.join('|') === '+ Propose|+ New' && d7.titled && !d7.listShown, JSON.stringify(d7));
    await dp.click('#stn-card .stn-dock-add:first-child');
    await dp.waitForTimeout(700);
    const d8 = await dp.evaluate(() => ({
      closed: document.getElementById('stn-card').hidden && state.stnCard.id === null,
      draft: !state.editorId && !!state.editorDraft.proposed && state.editorDraft.lat == null,
      form: document.getElementById('stations-editor-card').getClientRects().length > 0,
      focus: document.activeElement && document.activeElement.id,
    }));
    check('+ Propose puts the station down and opens a blank proposal, focus in its name',
      d8.closed && d8.draft && d8.form && d8.focus === 'ef-name', JSON.stringify(d8));
    // Something unsaved is in the form (the proposal is not saved): a station
    // picked now, and + New pressed on it, must not drop that.
    await dp.evaluate(() => { state.editorDraft.name = 'Kept draft'; });
    await pick();
    await dp.click('#stn-card .stn-dock-add:nth-child(2)');
    await dp.waitForTimeout(400);
    const d9 = await dp.evaluate(() => ({
      kept: state.editorDraft.name === 'Kept draft' && !!state.editorDraft.proposed,
      stillCard: !document.getElementById('stn-card').hidden,
      form: document.getElementById('stations-editor-card').getClientRects().length > 0,
      said: document.getElementById('app-status').textContent,
    }));
    check('+ New with a draft not saved keeps the draft and the form, and says why',
      d9.kept && d9.stillCard && d9.form && /holding/.test(d9.said), JSON.stringify(d9));
    await dk.context.close();

    // ── The card's two layouts and its search (station-card-view.js) ──────
    log('\nThe card in groups: Tabs first, List remembered, and a search across it\n');
    const cv = await openStations(browser, server, errors, { viewport: { width: 1440, height: 900 } });
    const vp = cv.page;
    // The map card's two layouts: the side panel shut, as in A.
    await vp.evaluate(() => shutDock({ instant: true }));
    const cvId = await vp.evaluate(`(() => { const m = ${lonePin(0)}; showStationCard(m.mnStationId); return m.mnStationId; })()`);
    await vp.waitForSelector('#stn-card:not([hidden]) .stn-cv-top', { timeout: 10_000 });
    const shown = () => vp.evaluate(() => [...document.querySelectorAll('#stn-card .stn-cv-body > .stn-grp')]
      .filter(g => !g.hidden).map(g => g.dataset.grp));
    const tabs0 = await vp.evaluate(() => ({
      view: document.getElementById('stn-card').dataset.cv,
      tabs: [...document.querySelectorAll('#stn-card .stn-cv-tab')].map(t => t.dataset.grp),
      chosen: (document.querySelector('#stn-card .stn-cv-tab[aria-selected="true"]') || {}).id || '',
      tabbable: [...document.querySelectorAll('#stn-card .stn-cv-tab')].filter(t => t.tabIndex === 0).length,
      dock: [...document.querySelectorAll('#stn-card .stn-cv-dock > *')].map(b => b.textContent.trim()),
      sticky: getComputedStyle(document.querySelector('#stn-card .stn-cv-top')).position,
    }));
    const home = await shown();
    check('the card opens as Tabs, on Overview', tabs0.view === 'tabs' && tabs0.chosen === 'stn-cv-tab-overview' && tabs0.tabbable === 1, JSON.stringify(tabs0));
    check('…with a tab for Data, Flood, Radio and Site', ['overview', 'data', 'flood', 'radio', 'site'].every(x => tabs0.tabs.includes(x)), tabs0.tabs.join(','));
    check('Overview shows the owner and the health, and nothing from another tab (the data has its own)',
      home.includes('about') && home.includes('health') && !home.some(g => ['data', 'flood', 'radio', 'site', 'kit', 'act'].includes(g)), home.join(','));
    check('the box, the switch and the tabs stay at the top as it scrolls', tabs0.sticky === 'sticky');
    check('Field data, Zoom, Directions and All actions along the foot',
      tabs0.dock.length === 4 && /All actions/.test(tabs0.dock[3]), tabs0.dock.join(' | '));

    await vp.click('#stn-cv-tab-radio');
    const onRadio = await shown();
    await vp.keyboard.press('ArrowRight');
    const afterKey = await vp.evaluate(() => ({ at: StnCardView.current().at, focus: document.activeElement && document.activeElement.id }));
    check('a tab shows its group alone', onRadio.join(',') === 'radio', onRadio.join(','));
    check('→ goes to the next tab and shows it', afterKey.at === 'site' && afterKey.focus === 'stn-cv-tab-site', JSON.stringify(afterKey));
    await vp.click('#stn-card .stn-cv-allacts');
    const acts = await vp.evaluate(() => ({ shown: [...document.querySelectorAll('#stn-card .stn-cv-body > .stn-grp')].filter(g => !g.hidden).map(g => g.dataset.grp),
      pressed: document.querySelector('#stn-card .stn-cv-allacts').getAttribute('aria-pressed'),
      edit: document.querySelector('#stn-card .mn-edit-station').getClientRects().length > 0 }));
    check('All actions shows every action, Station details first among them', acts.shown.join(',') === 'act' && acts.pressed === 'true' && acts.edit, JSON.stringify(acts));
    await vp.evaluate(() => repaintStnCard());
    check('a repaint leaves the card on the group it was on', (await shown()).join(',') === 'act');

    // The search: one of the station's own addresses is in its Radio group.
    const addr = await vp.evaluate(id => String(stationAlertIds(state.data.stations.find(s => s.id === id))[0]), cvId);
    await vp.fill('#stn-cv-q', addr);
    await vp.waitForTimeout(150);
    const found = await vp.evaluate(() => ({
      hits: document.getElementById('stn-cv-hits').textContent,
      hitsShown: !document.getElementById('stn-cv-hits').hidden,
      shown: [...document.querySelectorAll('#stn-card .stn-cv-body > .stn-grp')].filter(g => !g.hidden).map(g => g.dataset.grp),
      heads: [...document.querySelectorAll('#stn-card .stn-cv-body > .stn-grp:not([hidden]) .stn-grp-head')].every(h => getComputedStyle(h).display !== 'none'),
      missed: document.querySelectorAll('#stn-card .stn-cv-miss').length,
      marked: typeof CSS !== 'undefined' && CSS.highlights && CSS.highlights.get('stn-cv-hit') ? CSS.highlights.get('stn-cv-hit').size : -1,
      noTab: !document.querySelector('#stn-card .stn-cv-tab[aria-selected="true"]'),
    }));
    check('a word in the box shows the groups it is in, headed, and says where', found.hitsShown && /match/.test(found.hits) && /Radio/.test(found.hits)
      && found.shown.includes('radio') && found.heads, JSON.stringify(found));
    check('…only the rows that hold it, the word marked in each', found.missed > 0 && found.marked >= 1, JSON.stringify(found));
    check('…and no tab is chosen while it shows them', found.noTab);
    await vp.press('#stn-cv-q', 'Escape');
    const cleared = await vp.evaluate(() => ({ q: document.getElementById('stn-cv-q').value, open: !document.getElementById('stn-card').hidden,
      at: StnCardView.current().at, miss: document.querySelectorAll('#stn-card .stn-cv-miss').length }));
    check('Escape in a full box clears it, and the card goes back to where it was', cleared.q === '' && cleared.open && cleared.at === 'act' && cleared.miss === 0, JSON.stringify(cleared));
    await vp.fill('#stn-cv-q', 'zzqqxx');
    await vp.waitForTimeout(150);
    const none = await vp.evaluate(() => ({ none: !document.querySelector('#stn-card .stn-cv-none').hidden,
      text: document.querySelector('#stn-card .stn-cv-none').textContent.replace(/\s+/g, ' ').trim(),
      shown: [...document.querySelectorAll('#stn-card .stn-cv-body > .stn-grp')].filter(g => !g.hidden).length }));
    check('a word nowhere on the card says so', none.none && /Nothing on this card matches “zzqqxx”/.test(none.text) && none.shown === 0, JSON.stringify(none));
    await vp.fill('#stn-cv-q', '');

    // reveal(): a tour ringing a part a tab hides.
    await vp.click('#stn-cv-tab-overview');
    const rev = await vp.evaluate(() => ({ moved: StnCardView.reveal('[data-tour="card-position"]'),
      at: StnCardView.current().at, lit: document.querySelector('[data-tour="card-position"]').getBoundingClientRect().width > 0 }));
    check('a part a tab hides is shown on asking (the tours)', rev.moved && rev.at === 'act' && rev.lit, JSON.stringify(rev));

    // ── Rows one line each, a long note folded behind a tap (card-rows.js) ──
    // Rows written the way every section writes them, put into the card after
    // it is drawn — as a section filling in after its fetch does.
    log('\nRows one line each, a long explanation folded behind a tap\n');
    await vp.click('#stn-cv-tab-overview');
    const probe = () => vp.evaluate(() => {
      const sect = document.querySelector('#stn-card .stn-grp:not([hidden]) .acma-sect');
      sect.insertAdjacentHTML('beforeend',
        '<div class="acma-row" id="cr-probe-long"><span>Probe long</span><span>The answer <span class="mn-pop-note">a short tag</span>'
        + ' <span class="mn-pop-note">and a long explanation that runs well past the line</span></span></div>'
        + '<div class="acma-row" id="cr-probe-short"><span>Probe short</span><span>The answer <span class="mn-pop-note">indicative</span></span></div>'
        + '<div class="acma-row" id="cr-probe-only"><span>Probe only</span><span><span class="mn-pop-note">a note that is the whole of the answer here</span></span></div>'
        + '<div class="acma-row" id="cr-probe-mid"><span>Probe mid</span><span>One <span class="mn-pop-note">a long note in the middle of the value</span> two</span></div>');
    });
    const crState = () => vp.evaluate(() => {
      const $ = id => document.getElementById(id);
      const L = $('cr-probe-long');
      const d = L && L.querySelector('details.cr-more');
      const notes = L ? L.querySelectorAll('.mn-pop-note') : [];
      return {
        fold: !!L && L.classList.contains('cr-fold') && !!d, open: !!d && d.open,
        tagOut: !!d && !d.contains(notes[0]), longIn: !!d && d.contains(notes[1]),
        // checkVisibility: a shut <details> keeps its content laid out out of
        // sight (content-visibility), so it still has client rects.
        seen: !!notes[1] && (notes[1].checkVisibility ? notes[1].checkVisibility() : notes[1].getClientRects().length > 0),
        named: !!d && /Probe long/.test(d.querySelector('summary').getAttribute('aria-label') || ''),
        text: L ? L.lastElementChild.textContent.replace(/\s+/g, ' ').trim() : '',
        grid: !!L && getComputedStyle(L).display === 'grid',
        left: L ? getComputedStyle(L.lastElementChild).textAlign : '',
        alone: ['cr-probe-short', 'cr-probe-only', 'cr-probe-mid'].every(id => $(id) && !$(id).querySelector('details')),
      };
    });
    await probe();
    await vp.waitForTimeout(50);
    const cr0 = await crState();
    check('a row is its label in a column and its answer beside it, from the left', cr0.grid && /^(left|start)$/.test(cr0.left), JSON.stringify(cr0));
    check('…a long note at the end of a row folded shut behind its ›, the summary named for its row',
      cr0.fold && !cr0.open && cr0.longIn && !cr0.seen && cr0.named, JSON.stringify(cr0));
    check('…a short tag before it left on the line, and the row\'s words reading as they did',
      cr0.tagOut && cr0.text === 'The answer a short tag and a long explanation that runs well past the line', JSON.stringify(cr0));
    check('…a short note, a note that is the whole answer and a note mid-value left alone', cr0.alone, JSON.stringify(cr0));
    await vp.fill('#stn-cv-q', 'runs well past');
    await vp.waitForTimeout(150);
    const crFound = await crState();
    await vp.fill('#stn-cv-q', '');
    await vp.waitForTimeout(150);
    const crCleared = await crState();
    check('a word in a folded note: the search opens its fold, and shuts it when the box is cleared',
      crFound.open && crFound.seen && !crCleared.open, JSON.stringify({ found: crFound.open, cleared: crCleared.open }));
    await vp.click('#cr-probe-long > span:first-child');
    const crTap = await crState();
    await vp.click('#cr-probe-long > span:first-child');
    const crTap2 = await crState();
    check('a tap on the row opens it, the explanation shown under the answer, and a second shuts it',
      crTap.open && crTap.seen && !crTap2.open, JSON.stringify({ tap: crTap, again: crTap2.open }));
    await vp.focus('#cr-probe-long summary');
    await vp.keyboard.press('Enter');
    const crKey = await crState();
    await vp.evaluate(() => repaintStnCard());
    await vp.waitForTimeout(50);
    await probe();
    await vp.waitForTimeout(50);
    const crKept = await crState();
    check('Enter on its › opens it from the keyboard, and it is still open when the card is drawn again',
      crKey.open && crKept.fold && crKept.open, JSON.stringify({ key: crKey.open, kept: crKept.open }));
    await vp.evaluate(() => repaintStnCard());

    // List: a summary, a page a group, remembered.
    await vp.click('#stn-cv-tab-overview');
    await vp.click('#stn-card .stn-cv-view:nth-child(2)');
    const list = await vp.evaluate(() => ({ view: document.getElementById('stn-card').dataset.cv,
      kept: localStorage.getItem('mn-stn-card-view'),
      rows: [...document.querySelectorAll('#stn-card .stn-cv-index .stn-cv-row')].map(r => r.dataset.grp),
      tabs: document.querySelectorAll('#stn-card .stn-cv-tab').length,
      focus: document.activeElement && document.activeElement.textContent.trim() }));
    check('List shows a summary, with a row for every group', list.view === 'list' && list.tabs === 0
      && ['data', 'flood', 'radio', 'site', 'act'].every(x => list.rows.includes(x)), JSON.stringify(list));
    check('…kept on this device, and focus stays on the switch', list.kept === 'list' && list.focus === 'List', JSON.stringify(list));
    await vp.click('#stn-card .stn-cv-row[data-grp="flood"]');
    const page1 = await vp.evaluate(() => ({ shown: [...document.querySelectorAll('#stn-card .stn-cv-body > .stn-grp')].filter(g => !g.hidden).map(g => g.dataset.grp),
      back: !document.querySelector('#stn-card .stn-cv-back').hidden,
      where: document.querySelector('#stn-card .stn-cv-where').textContent,
      next: document.querySelector('#stn-card .stn-cv-next').textContent.trim(),
      head: getComputedStyle(document.querySelector('#stn-grp-flood .stn-grp-head')).display }));
    check('a row opens its group as a page, headed, with ‹ Summary and where it is', page1.shown.join(',') === 'flood' && page1.back
      && /^Flood · \d+ of \d+$/.test(page1.where) && page1.head === 'flex', JSON.stringify(page1));
    await vp.click('#stn-card .stn-cv-next');
    const page2 = await vp.evaluate(() => StnCardView.current().at);
    check('…and next goes to the next group', page2 === 'radio', page2);
    await vp.click('#stn-card .stn-cv-backbtn');
    check('‹ Summary goes back to the summary', (await vp.evaluate(() => StnCardView.current().at)) === '');
    await vp.reload({ waitUntil: 'load' });
    await vp.waitForFunction(() => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations), null, { timeout: LOAD_TIMEOUT });
    await vp.evaluate(() => switchTab('stations'));
    await vp.waitForFunction(() => !!state.map && state.mapMarkers.length > 0, null, { timeout: LOAD_TIMEOUT });
    await vp.evaluate(id => showStationCard(id), cvId);
    check('the next visit opens it as a List again', (await vp.evaluate(() => document.getElementById('stn-card').dataset.cv)) === 'list');
    await vp.evaluate(() => { localStorage.removeItem('mn-stn-card-view'); });
    await cv.context.close();

    check('nothing threw for the whole run', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
    await server.close();
  }

  const failed = results.filter(r => !r.ok);
  log(`\n  ${results.length} assertion(s).`);
  if (failed.length) {
    log(`\nFAIL — ${failed.length} of them:\n`);
    for (const f of failed) log(`  ✗ ${f.label}${f.detail ? `\n      ${f.detail}` : ''}`);
    process.exit(1);
  }
  log('\nPASS — the station card is the map\'s memory of what you were looking at, a gold\n'
    + '       leader joins it to its pin wherever the pin goes, and a phone gets a\n'
    + '       callout that fits.');
}

main().catch(err => { console.error(err); process.exit(1); });
