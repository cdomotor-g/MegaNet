// MegaNet — recent-tabs.js
//
// RecentTabs — 🕘 Recent in the banner: the tabs you have been on lately, a
// press away, each brought back the way you left it.
//
// (The owner, 2 Dec 2026: "a site-wide breadcrumb … a way to quickly jump
// between tabs that they've been to recently … they're probably going to go to
// the same tab a few times, so that would just shuffle the order rather than
// put multiple entries of the same tab in the list.")
//
// ── What a step is ──────────────────────────────────────────────────────────
// A tab, once. Opening a tab that is already in the list moves it to the top
// rather than adding it again, so the list is "where have I been", not a
// history of every click — the browser's back button is that. Stations you
// have looked at are the map's own trail (station-trail.js); this list is
// tabs, never stations.
//
// ── How long, how many ──────────────────────────────────────────────────────
// The last MAX_ENTRIES tabs, none older than KEEP_MS (a week). Older ones drop
// off when the list is next read, so it never grows.
//
// ── Whose list ──────────────────────────────────────────────────────────────
// This browser's, and within it the signed-in person's: a shared field laptop
// keeps one list per account, and a separate one for nobody signed in. The key
// is a short hash of the account's address, never the address itself. A
// sign-in that lands after the first tab was drawn carries the page's tabs
// over into that person's list.
//
// ── The way you left it ─────────────────────────────────────────────────────
// Most tabs keep their own choices on the device already — Station Health its
// days and owner, the station cards their hub, the map its switches — and
// those come back on their own. What a tab does not keep, this does, per entry:
//   • the address as Route had it (route.js): the station whose card was up,
//     the Stations map's centre and zoom, the station Station Health had open;
//   • how far down the page you had scrolled;
//   • anything a tab hands over itself through keep(id, { save, restore }) —
//     the seam for a tab whose view lives only in memory. Nothing in it is
//     replayed as a click: restore() is the tab's own code, so it cannot set off
//     an edit or a download the way pressing saved buttons again could.
// Only the address's own parameters are kept (tab, station, map, view, focus,
// 3d) — never the fragment, which can carry a base station's pairing code.
//
// ── Going back ──────────────────────────────────────────────────────────────
// Through Route.goTo(): a step in the browser's history, applied the way Back
// applies one, so the station and the map spot come back with the tab. The
// scroll is put back once the tab has drawn, and again as late content pushes
// the page longer, until you scroll yourself.
//
// Nothing runs at load. init.js calls start(), after Route.start(). app.js's
// switchTab() calls leaving() and arrived().
//
// Exposes: start, open, close, go, leaving, arrived, keep, entries, clear,
//          MEANINGS.
// Requires: core.js (state, TAB_LIST, tabGroupOf, esc, termHtml, announce),
//           route.js (Route.goTo), auth.js (Auth.email) and app.js
//           (switchTab) — all at call time.

const RecentTabs = (() => {
  const KEY = 'mn-recent';
  const MAX_ENTRIES = 8;
  const KEEP_MS = 7 * 24 * 3600 * 1000;
  // Address parameters a step may carry back (route.js owns them).
  const PARAMS = ['tab', 'station', 'map', 'view', 'focus', '3d'];
  // Scroll put back at these moments after the tab draws, since a tab that
  // fills in from the network grows after its first paint.
  const SCROLL_TRIES_MS = [0, 250, 800, 1800];

  // The words the menu uses, with what they mean here — the hover and the
  // fold at the foot of the menu are both built from this one list.
  const MEANINGS = {
    'Recent': 'The tabs you have opened in the last 7 days on this browser, newest first — up to 8. Opening a tab again moves it to the top rather than listing it twice.',
    'As you left it': 'Going back brings the tab back with the station that was open, where the map was, and how far down the page you were. Filters each tab keeps for itself come back too.',
    'You are here': 'The tab open now. It moves down the list once you open another.',
  };

  const hooks = new Map();      // tab id → { save, restore }
  let started = false;
  let keyInUse = null;
  let pendingScroll = null;     // { id, y } for the tab about to draw
  let scrollTimers = [];
  let popOpen = false;

  const validTab = id => typeof id === 'string' && TAB_LIST.some(t => t.id === id);

  // A short, stable hash of the signed-in account, so the key names the
  // person without holding their address.
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function keyNow() {
    let who = null;
    try { who = typeof Auth !== 'undefined' && Auth.email ? Auth.email() : null; } catch (_) { who = null; }
    return who ? `${KEY}-${hash(String(who).toLowerCase())}` : KEY;
  }

  function fresh(list) {
    const cut = Date.now() - KEEP_MS;
    const seen = new Set();
    return (Array.isArray(list) ? list : [])
      .filter(e => e && validTab(e.id) && Number.isFinite(e.at) && e.at >= cut && !seen.has(e.id) && seen.add(e.id))
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_ENTRIES);
  }
  function load(key) {
    try { return fresh(JSON.parse(localStorage.getItem(key) || '[]')); } catch (_) { return []; }
  }
  function save(list) {
    try { localStorage.setItem(keyInUse, JSON.stringify(list)); } catch (_) { /* a convenience: the app works on */ }
  }

  // The list as it stands, under whoever is signed in now. A sign-in (or out)
  // since the last read moves the tab on screen into that person's list.
  function list() {
    const k = keyNow();
    if (k !== keyInUse) {
      const carry = keyInUse ? load(keyInUse).filter(e => e.id === state.activeTab) : [];
      keyInUse = k;
      if (carry.length) {
        const merged = fresh(carry.concat(load(k)));
        save(merged);
        return merged;
      }
    }
    return load(keyInUse);
  }

  // Only our parameters, never the fragment.
  function addressNow() {
    try {
      const q = new URLSearchParams(location.search);
      const out = new URLSearchParams();
      PARAMS.forEach(p => { if (q.has(p)) out.set(p, q.get(p)); });
      const s = out.toString().replace(/%2C/gi, ',');
      return location.pathname + (s ? '?' + s : '');
    } catch (_) { return null; }
  }

  // What the tab on screen looks like now, written onto its entry.
  function snapshot(id) {
    if (!validTab(id)) return;
    const l = list();
    const e = l.find(x => x.id === id);
    if (!e) return;
    const url = addressNow();
    // An address only if it is this tab's: a step still on its way can name
    // the tab before.
    if (url) {
      let named = null;
      try { named = new URLSearchParams(url.split('?')[1] || '').get('tab'); } catch (_) { named = null; }
      e.url = named === id ? url : null;
    }
    e.y = Math.max(0, Math.round(window.scrollY || document.documentElement.scrollTop || 0));
    const h = hooks.get(id);
    if (h && typeof h.save === 'function') {
      try { const v = h.save(); e.view = v === undefined ? null : JSON.parse(JSON.stringify(v)); } catch (_) { e.view = null; }
    }
    save(l);
  }

  // switchTab(), before the tab changes: the tab being left, as it is.
  function leaving(id) {
    if (!started) return;
    snapshot(id);
  }

  // switchTab(), once the new tab has drawn: to the top of the list, and its
  // view put back if this was a jump from the menu.
  function arrived(id) {
    if (!started || !validTab(id)) return;
    const l = list();
    const was = l.find(x => x.id === id);
    const e = Object.assign({ id, url: null, y: 0, view: null }, was || {}, { at: Date.now() });
    save(fresh([e].concat(l.filter(x => x.id !== id))));
    const want = pendingScroll && pendingScroll.id === id ? pendingScroll : null;
    pendingScroll = null;
    if (want) restore(want);
    syncButton();
  }

  function stopScroll() {
    scrollTimers.forEach(clearTimeout);
    scrollTimers = [];
    ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach(ev => window.removeEventListener(ev, stopScroll, true));
  }

  function restore(want) {
    stopScroll();
    const h = hooks.get(want.id);
    if (h && typeof h.restore === 'function' && want.view != null) {
      try { h.restore(want.view); } catch (_) { /* a view that will not apply leaves the tab as drawn */ }
    }
    if (!want.y) return;
    // Your own scroll, a key or a tap ends it: the page is yours again.
    ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach(ev => window.addEventListener(ev, stopScroll, true));
    SCROLL_TRIES_MS.forEach((ms, i) => {
      scrollTimers.push(setTimeout(() => {
        if (state.activeTab !== want.id) { stopScroll(); return; }
        try { window.scrollTo({ top: want.y, behavior: 'instant' }); } catch (_) { window.scrollTo(0, want.y); }
        if (i === SCROLL_TRIES_MS.length - 1) stopScroll();
      }, ms));
    });
  }

  // A tab with a view that lives only in memory hands it over here.
  function keep(id, h) {
    if (validTab(id) && h) hooks.set(id, h);
  }

  // ── Going to one ─────────────────────────────────────────────────────────
  function go(id) {
    close();
    if (!validTab(id) || id === state.activeTab) return;
    const e = list().find(x => x.id === id);
    pendingScroll = e ? { id, y: e.y || 0, view: e.view } : null;
    const url = e && typeof e.url === 'string' && e.url.startsWith('/') ? e.url : null;
    const went = !!url && typeof Route !== 'undefined' && typeof Route.goTo === 'function' && Route.goTo(url);
    if (!went) switchTab(id);
    // A switch that did not happen (refused, redirected) leaves nothing held.
    if (state.activeTab !== id) pendingScroll = null;
  }

  // ── The menu ─────────────────────────────────────────────────────────────
  function ago(ms) {
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} h ago`;
    const d = Math.round(h / 24);
    return d === 1 ? 'yesterday' : `${d} days ago`;
  }

  // What the step will bring back, in words: the station, the map spot.
  function detail(e) {
    const bits = [];
    let q = null;
    try { q = e.url ? new URLSearchParams(e.url.split('?')[1] || '') : null; } catch (_) { q = null; }
    const sid = q && q.get('station');
    if (sid) {
      const s = state.data && state.data.stations ? state.data.stations.find(x => x.id === sid) : null;
      bits.push('📍 ' + ((s && s.name) || sid));
    }
    if (q && q.get('map')) bits.push('map where you left it');
    if (e.y > 200) bits.push('scrolled down');
    return bits.join(' · ');
  }

  function itemHtml(e, here) {
    const t = TAB_LIST.find(x => x.id === e.id);
    if (!t) return '';
    const g = tabGroupOf(e.id);
    const d = here ? '' : detail(e);
    const sub = here
      ? termHtml('You are here', MEANINGS['You are here'])
      : esc(ago(e.at)) + (d ? ' · ' + esc(d) : '');
    return `<li><button type="button" class="recent-item${here ? ' is-here' : ''}" data-tab="${esc(e.id)}"
        ${here ? 'aria-current="page" disabled' : `onclick="RecentTabs.go('${esc(e.id)}')"`}>
        <span class="recent-ico" aria-hidden="true">${esc(t.icon || '•')}</span>
        <span class="recent-text"><strong>${esc(t.label)}</strong>${g ? `<span class="recent-grp">${esc(g.group)}</span>` : ''}
          <span class="recent-sub">${sub}</span></span>
      </button></li>`;
  }

  function popHtml() {
    if (validTab(state.activeTab)) snapshot(state.activeTab);
    const l = list();
    const cur = l.find(e => e.id === state.activeTab);
    const rest = l.filter(e => e.id !== state.activeTab);
    const items = (cur ? itemHtml(cur, true) : '') + rest.map(e => itemHtml(e, false)).join('');
    const key = Object.entries(MEANINGS).map(([w, m]) => `<dt>${esc(w)}</dt><dd>${esc(m)}</dd>`).join('');
    return `<div class="recent-pop-head">
        <strong id="recent-pop-h">${termHtml('Recent', MEANINGS['Recent'])} tabs</strong>
        <button type="button" class="busy-pop-x" onclick="RecentTabs.close()" aria-label="Close" title="Close">×</button>
      </div>
      <p class="recent-note">Back to a tab ${termHtml('as you left it', MEANINGS['As you left it'])}.</p>
      ${rest.length ? '' : '<p class="recent-empty">Tabs you open will be listed here, so you can jump back to them.</p>'}
      <ul class="recent-list">${items}</ul>
      <details class="recent-words"><summary>What the words here mean</summary><dl>${key}</dl></details>
      ${rest.length ? '<button type="button" class="recent-clear" onclick="RecentTabs.clear()">Clear the list</button>' : ''}`;
  }

  function place(pop) {
    const btn = document.getElementById('btn-recent');
    const header = document.querySelector('header');
    const top = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
    pop.style.top = `${Math.round(top + 6)}px`;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth || 320;
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - w - 8));
    pop.style.left = `${Math.round(left)}px`;
  }

  function open() {
    if (popOpen) { close(); return; }
    const pop = document.createElement('div');
    pop.id = 'recent-pop';
    pop.className = 'recent-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-labelledby', 'recent-pop-h');
    pop.innerHTML = popHtml();
    document.body.appendChild(pop);
    place(pop);
    popOpen = true;
    const btn = document.getElementById('btn-recent');
    if (btn) btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onAway, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    const first = pop.querySelector('.recent-item:not([disabled])') || pop.querySelector('.busy-pop-x');
    if (first) first.focus();
  }

  function close() {
    const pop = document.getElementById('recent-pop');
    const hadFocus = pop && pop.contains(document.activeElement);
    if (pop) pop.remove();
    popOpen = false;
    document.removeEventListener('pointerdown', onAway, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    const btn = document.getElementById('btn-recent');
    if (btn) {
      btn.setAttribute('aria-expanded', 'false');
      if (hadFocus) btn.focus();
    }
  }

  function onAway(e) {
    if (e.target && e.target.closest && e.target.closest('#recent-pop, #btn-recent')) return;
    close();
  }
  // Escape closes; the arrow keys walk the list.
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const pop = document.getElementById('recent-pop');
    if (!pop || !pop.contains(document.activeElement)) return;
    const items = [...pop.querySelectorAll('.recent-item:not([disabled])')];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    const n = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
    items[n].focus();
  }
  function onResize() {
    const pop = document.getElementById('recent-pop');
    if (pop) place(pop);
  }

  function clear() {
    const cur = list().filter(e => e.id === state.activeTab);
    save(cur);
    close();
    syncButton();
    announce('Cleared the list of recent tabs');
  }

  // The button names the tab it would take you back to.
  function syncButton() {
    const btn = document.getElementById('btn-recent');
    if (!btn) return;
    const prev = list().find(e => e.id !== state.activeTab);
    const t = prev ? TAB_LIST.find(x => x.id === prev.id) : null;
    btn.title = t
      ? `Recent tabs — the last one was ${t.label}. ${MEANINGS['Recent']}`
      : `Recent tabs. ${MEANINGS['Recent']}`;
  }

  function start() {
    if (started) return;
    started = true;
    keyInUse = keyNow();
    // The tab the app opened on is the first step.
    if (validTab(state.activeTab)) arrived(state.activeTab);
    // A tab left by closing the window is left as it was.
    window.addEventListener('pagehide', () => { if (validTab(state.activeTab)) snapshot(state.activeTab); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && validTab(state.activeTab)) snapshot(state.activeTab);
    });
  }

  return { start, open, close, go, leaving, arrived, keep, clear, MEANINGS,
           entries: () => list() };
})();
