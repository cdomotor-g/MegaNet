// MegaNet — pass-ranges.js
//
//   renderPassRangesHtml   the Pass Ranges tab: which repeater carries which
//   and the matching       ALERT ids, and what is carried by nothing at all.
//   helpers behind it
//
// After core.js, before init.js — index.html holds the order and the reasons.
// Reaches back to core.js for state, esc, escAttr, netName and announce, and
// across to app.js for the whole of the shared search machinery —
// prepareSearch, stationMatchesSearch, findStationMatches, markHits,
// markAlertId, alertIdsInRange, stationAlertIds, passRangeCoversId and
// repeaterPassingCount. That is the longest reach back into app.js of the
// fourteen, and it is deliberate: this tab's filter box is meant to behave
// exactly like the Stations one, so the two share the rules rather than
// reimplementing them.
//
// Moved out of app.js byte-for-byte by M3 (#134) of #129.
//
// ── U2 (#137): layout, mobile and accessibility ──────────────────────────────
// This tab was one inline `max-width:1100px;margin:auto;padding:1rem` wrapper,
// six more inline styles inside it, two literal #c7401a's, and two tables with
// no caption, no scope and no way in from a keyboard. What it is now is #109's
// system applied, plus the two additions #137 made *to* that system rather than
// to this tab (both are written up in docs/design-system.md, patterns 7 and 8):
//
//   A scrolling .table-wrap is a labelled region. `overflow:auto` on a div is
//   keyboard-scrollable in Firefox and in nothing else, so a table taller than
//   its wrapper — which both of these are — was unreachable without a mouse.
//   role="region" + tabindex="0" + aria-labelledby the panel's own heading, so
//   it is one stop with a name rather than one stop called "region".
//
//   A clickable row carries a real button. Both tables were `<tr onclick>`,
//   which is invisible to Tab and to a screen reader alike. The first cell now
//   holds a <button class="row-open"> with the row's own name in it; the row
//   keeps its onclick for the mouse, and the button stops the event so the two
//   never both fire.
//
// The rest is the system as it already stood: .page, tokens, .col-optional on
// the one column in each table that carries context rather than an answer
// (Network, both times — a repeater's network is not what anyone opens this tab
// to find out), captions, scope="col", and --bad in place of the two #c7401a
// literals. The filter box also got an sr-only role="status": the two badges
// say "12 of 34" to anyone who can see them, and said nothing at all otherwise.

// ── By Repeater moved out ────────────────────────────────────────────────────
// The By Repeater card — each repeater's networks, addresses, pass ranges and
// its first ten stations — became the 🔁 Repeaters tab in October 2026
// (repeaters.js), with a map of the links, the pass ranges as heard, the
// carrier offset and a row that opens to every station. What stays here is
// the address view: the filter box, the Allocate card and the address cards,
// and the orphans. passRangeMatch, passRangeRepeaterMatch and passRangesHtml
// stay too: the new tab's filter and its range column run on them.

// ── Address space and the Allocate card ──────────────────────────────────────
// Between the filter and the tables, cards from address-space.js
// (AddressSpace): the Allocate card — set ALERT addresses aside for a new
// station, kept in the datastore (0084) — then All addresses (every address
// round a wheel), the Address grid, the Address map of what each region has
// left, and Address space, the pass ranges drawn repeater by repeater and
// network by network as Signal Routes draws them. This file draws their shells in place and hands the filter
// box to them; app.js calls AddressSpace.init() once the tab is on screen.

// ── PASS RANGES tab ────────────────────────────────────────────────────────────

// Does a station answer to the page's filter box? The box takes a station
// number, an ALERT id or part of a station name and does not ask which — an
// operator holding one of the three shouldn't have to say which one it is.
// Shares the Stations search box's matching rules, pasted lists included, so
// the same text typed into either box picks the same stations.
function passRangeMatch(s, q) {
  return stationMatchesSearch(s, prepareSearch(q));
}

// A repeater row survives the filter if the repeater itself matches, if one of
// the stations it serves matches, or if the query is an ALERT id — or a window
// of them — its pass ranges cover. That last one answers "which repeater
// carries this address?", and now "which repeaters carry this block?".
function passRangeRepeaterMatch(r, matched, q) {
  if (!q) return true;
  if (passRangeMatch(r, q)) return true;
  if (matched.some(s => passRangeMatch(s, q))) return true;
  const { nums, ranges } = prepareSearch(q);
  // Every address in the box is tried, not just the first — a pasted list is
  // the case where "which repeater carries these?" is actually being asked.
  if (nums.some(t => passRangeCoversId(r.repeater, Number(t)))) return true;
  // A window asks the same of a block: the repeater answers if it carries any
  // address on file inside it. Addresses on file rather than every number
  // between the ends, because an address nobody has issued is carried by
  // nothing, and a window is allowed to be wide.
  return ranges.some(([low, high]) =>
    alertIdsInRange(low, high).some(id => passRangeCoversId(r.repeater, id)));
}

// Static shell — the filter box lives out here and is never re-rendered on a
// keystroke, so it keeps focus while only #pr-tables refreshes below it. The
// status line lives out here for the same reason: a live region replaced
// wholesale is a live region the screen reader has stopped watching.
// Legacy ALERT or ALERT2: two address spaces, one switch (alert2-ids.js has
// the second). Remembered on this device.
function passRangeProto() {
  if (state.prProto) return state.prProto;
  let v = 'alert';
  try { v = localStorage.getItem('mn-pr-proto') === 'alert2' ? 'alert2' : 'alert'; } catch (_) {}
  state.prProto = v;
  return v;
}
function passRangeProtoHtml(p) {
  const b = (k, label, hint) => `<button type="button" class="pr-proto-btn${p === k ? ' active' : ''}" aria-pressed="${p === k}"
      onclick="setPassRangeProto('${k}')" title="${escAttr(hint)}">${label}</button>`;
  return `<div class="pr-proto" role="group" aria-label="Which addresses">
    ${b('alert', 'ALERT', 'Legacy ALERT addresses, 1–8,191: the wheel, the grid and the repeaters\' pass ranges.')}
    ${b('alert2', 'ALERT2', 'ALERT2 IDs, 1–65,534: the stations holding them, the slot table and what the base stations hear.')}</div>`;
}
function setPassRangeProto(p) {
  state.prProto = p === 'alert2' ? 'alert2' : 'alert';
  try { localStorage.setItem('mn-pr-proto', state.prProto); } catch (_) {}
  // The 🧪 Path Test tab carries the same switch (AlertTest.pageHtml).
  const pt = document.querySelector('.pt-page');
  if (pt && pt.parentElement && typeof AlertTest !== 'undefined') {
    const host = pt.parentElement;
    host.innerHTML = AlertTest.pageHtml();
    AlertTest.pageInit();
    const b = host.querySelector('.pr-proto .pr-proto-btn.active');
    if (b) b.focus();
    return;
  }
  const page = document.querySelector('.as-page');
  const host = page && page.parentElement;
  if (!host) return;
  host.innerHTML = renderPassRangesHtml();
  if (state.prProto === 'alert') AddressSpace.init();
  else if (typeof Alert2Ids !== 'undefined') Alert2Ids.init();
  const btn = host.querySelector('.pr-proto-btn.active');
  if (btn) btn.focus();
}
if (typeof window !== 'undefined') window.setPassRangeProto = setPassRangeProto;

function renderPassRangesHtml() {
  if (passRangeProto() === 'alert2' && typeof Alert2Ids !== 'undefined') {
    return `<div class="page as-page">${passRangeProtoHtml('alert2')}${typeof AlertTest !== 'undefined' ? AlertTest.pointerHtml() : ''}${Alert2Ids.pageHtml()}</div>`;
  }
  const all       = state.data.stations;
  const repeaters = all.filter(s => s.roles.includes('repeater') && s.repeater);
  const fields    = all.filter(s => s.roles.includes('field'));
  const noAid     = fields.filter(s => !stationAlertIds(s).length).length;
  const orphans   = passRangeOrphans();

  return `
    <div class="page as-page">
      ${passRangeProtoHtml('alert')}
      ${typeof AlertTest !== 'undefined' ? AlertTest.pointerHtml() : ''}
      <div class="panel">
        <div class="panel-header"><h2>ALERT IDs</h2></div>
        <div class="stats stats-row">
          <div>Repeaters with pass ranges: <strong>${repeaters.length}</strong></div>
          <div>Field stations with AlertID: <strong>${fields.length - noAid}</strong></div>
          <div>No AlertID (telemetry): <strong>${noAid}</strong></div>
          <div class="${orphans.length ? 'stat-bad' : ''}">
            Orphaned (no matching repeater): <strong>${orphans.length}</strong>
          </div>
        </div>
        <label class="pr-filter">
          Filter by station number, AlertID, AlertID range or station name
          <input type="search" id="pr-filter" value="${esc(state.prFilter)}"
                 placeholder="e.g. 540123, 6128, 4021-4025 or Amiens…"
                 oninput="onPassRangeFilter(this.value)">
        </label>
        <p class="small">
          Each repeater's pass ranges, what it is heard relaying and the stations it
          passes on are on the
          <button type="button" class="link-btn" onclick="switchTab('repeaters')">🔁 Repeaters</button> tab.
          Click an orphaned station's row — or press Enter on its name — to open it on
          the Stations tab.
        </p>
        <p id="pr-found" class="sr-only" role="status" aria-live="polite">${esc(passRangeFoundText())}</p>
      </div>

      ${AddressSpace.allocHtml()}
      ${AddressSpace.panelHtml()}

      <div id="pr-tables" class="stack">${passRangeTablesHtml()}</div>
    </div>`;
}

// Field stations carrying an AlertID that no repeater's pass ranges cover.
// Read off the pass-range relation the app already keeps (passRelationIndex,
// app.js) rather than worked out again — every station against every repeater
// against every address, on every render and every keystroke of the filter,
// was most of a second of this tab on a slow laptop. The relation leaves a
// station out of its own carriers; here a repeater that is also a field
// station and passes its own address still covers it, as it always did.
function passRangeOrphans() {
  const all = state.data.stations;
  const { byStation } = passRelationIndex();
  return all.filter(s => {
    if (!s.roles.includes('field')) return false;
    if (byStation.has(s.id)) return false;
    const ids = stationAlertIds(s);
    if (!ids.length) return false;
    const self = s.roles.includes('repeater') && s.repeater;
    return !(self && ids.some(id => passRangeCoversId(s.repeater, id)));
  });
}

// What the two badges say, for whoever cannot see them. Empty with no filter
// running, because "34 of 34 repeaters" is not the result of anything the user
// did — rule 1 of announce()'s policy, applied to a status region.
function passRangeFoundText() {
  const q = state.prFilter;
  if (!q) return '';
  const all        = state.data.stations;
  const repeaters  = all.filter(s => s.roles.includes('repeater') && s.repeater);
  const shownRpts  = repeaters
    .map(r => ({ r, matched: findStationMatches(r) }))
    .filter(({ r, matched }) => passRangeRepeaterMatch(r, matched, q)).length;
  const allOrphans = passRangeOrphans();
  const shownOrph  = allOrphans.filter(s => passRangeMatch(s, q)).length;
  const parts = [`${shownRpts} of ${repeaters.length} repeaters`];
  if (allOrphans.length) parts.push(`${shownOrph} of ${allOrphans.length} orphaned stations`);
  return parts.join(', ');
}

// The repeater's ranges, with any range carrying a searched address marked.
// That mark answers "which range picked this station up?" — the question the
// tab is usually open for.
//
// The rule is passRangeRepeaterMatch's own, not a second one: passRangeCoversId
// still decides whether the repeater carries the address, and the bounds test
// only says which of its ranges is the one to point at. The two compose exactly
// because exclusions belong to the repeater rather than to a range — so an
// address inside this range that survives passRangeCoversId cannot have been
// excluded, and one that was excluded fails it everywhere. Range bounds are
// numbers in the database, but a loaded file may hold anything, so escaped.
function passRangesHtml(repeater, searchIds, ranges = []) {
  return (repeater.pass_ranges || []).map(p => {
    const label = esc(`${p.low}–${p.high}`);
    const hit = searchIds.some(id => id >= p.low && id <= p.high && passRangeCoversId(repeater, id))
      // A searched window marks the ranges it overlaps — but on the same terms
      // as a single address, asked of every address on file inside the overlap.
      // An overlap holding nothing this repeater carries is not the range that
      // picked anything up, and marking it would say it was.
      || ranges.some(([low, high]) =>
           alertIdsInRange(Math.max(low, p.low), Math.min(high, p.high))
             .some(id => passRangeCoversId(repeater, id)));
    return hit ? `<mark class="hit">${label}</mark>` : label;
  }).join(', ');
}

// The first cell of a clickable row (pattern 7). The row keeps its own onclick
// so the whole thing is still a target for a mouse; this is the half a keyboard
// can reach, and it stops the event so a mouse click on the name does not run
// goToStation twice. The visible text is the accessible name — the title is the
// description, which is where "and here is what will happen" belongs.
function passRangeRowOpen(station, labelHtml) {
  return `<button type="button" class="row-open" onclick="event.stopPropagation();goToStation('${escAttr(station.id)}')"
                  title="Open ${escAttr(station.name)} on the Stations tab">${labelHtml}</button>`;
}

// Dynamic half — recomputed into #pr-tables on every keystroke in the filter box:
// the orphans, now that By Repeater is the 🔁 Repeaters tab.
function passRangeTablesHtml() {
  const q         = state.prFilter;
  // The same prepared terms the filter itself ran on, so every mark below sits
  // where the match was actually made — as on the Stations tab.
  const { terms, nums, ranges, res } = prepareSearch(q);

  const allOrphans = passRangeOrphans();
  const orphans    = allOrphans.filter(s => passRangeMatch(s, q));

  const of = (shown, total) => shown === total ? `${total}` : `${shown} of ${total}`;
  const noMatch = msg => `<p class="small table-empty">${msg}</p>`;

  return `
      ${allOrphans.length ? `
        <div class="panel">
          <div class="panel-header">
            <h2 id="pr-orph-h" class="h-bad">Orphaned Stations</h2>
            <span class="badge">${of(orphans.length, allOrphans.length)}</span>
          </div>
          <p class="small">
            These stations have an AlertID but no repeater's pass ranges cover it.
          </p>
          <div class="table-wrap medium" role="region" tabindex="0" aria-labelledby="pr-orph-h">
            ${!orphans.length ? noMatch('No orphaned station matches this filter.') : `
            <table>
              <caption class="sr-only">
                Orphaned stations — ${of(orphans.length, allOrphans.length)} of them, with the
                AlertIDs no repeater's pass ranges cover.
              </caption>
              <thead><tr>
                <th scope="col">Name</th>
                <th scope="col">Stn #</th>
                <th scope="col">AlertID(s)</th>
                <th scope="col" class="col-optional">Network</th>
              </tr></thead>
              <tbody>
                ${orphans.map(s => `
                  <tr class="row-link" onclick="goToStation('${escAttr(s.id)}')">
                    <td>${passRangeRowOpen(s, markHits(s.name, terms, res))}</td>
                    <td class="small">${markHits(s.station_number || '', terms)}</td>
                    <td class="small">${stationAlertIds(s).map(id => markAlertId(id, nums, ranges)).join(', ')}</td>
                    <td class="small col-optional">${s.radio_network_ids.map(id => esc(netName(id))).join(', ')}</td>
                  </tr>`).join('')}
              </tbody>
            </table>`}
          </div>
        </div>` : ''}`;
}

function onPassRangeFilter(value) {
  state.prFilter = value;
  const el = document.getElementById('pr-tables');
  if (el) el.innerHTML = passRangeTablesHtml();
  // Not announce(): this is a count attached to a list, read where the list is,
  // which is the same call the nav's find box makes. The shared region is for
  // things that happen away from where the user is looking.
  const found = document.getElementById('pr-found');
  if (found) found.textContent = passRangeFoundText();
  // The repeaters drawn under Address space follow the box too.
  AddressSpace.onFilter();
}
