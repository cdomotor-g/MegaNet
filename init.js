// MegaNet — init.js
//
// The top of the app.js lineage (#129 M1 / #132), and the only file in it that
// *does* anything at load. Everything else declares; this starts the app.
//
// It must stay last in index.html, and it must stay the only place with
// top-level side effects. That is not a style preference — it is what retires a
// whole class of crash. While init() ran from partway down app.js, every
// binding declared after it was in its temporal dead zone on the way past, and
// two of those were already live faults (#131): renderHelp → docUrl reached
// GITHUB_RAW_URL sixty lines before it existed, and renderMain → initMap
// reached the six map module consts thousands of lines before they existed.
// Both were latent rather than fatal only because of which tab happened to be
// default and because station data arrives asynchronously. Running last means
// every top-level binding in every earlier file is initialised before anything
// here is evaluated, so the class is gone by construction rather than by luck.
//
// Nothing should be added to this file that is not part of starting up. A
// helper defined here is a helper the modules cannot see.
//
// Exposes: nothing. Requires: core.js and every module file before it.

// ── Init ───────────────────────────────────────────────────────────────────────

(function init() {
  // ⟳ The busy wheel (busy.js), before anything asks for anything: it wraps
  // fetch(), so every request from here on is one it counts.
  Busy.start();
  // The tab the address names, or the last one used on this device, before
  // anything is drawn — and back and forward from here on (route.js, #211).
  Route.start();
  // 🕘 Recent in the banner: the tab Route opened on is the list's first step
  // (recent-tabs.js).
  RecentTabs.start();
  // The look — Calm, or one of the three in pictures (looks.js) — on the page before anything is
  // drawn in it, and an address that names one taken as the choice. After
  // Route, which has to see the address as it arrived and which is the one
  // that knows whether this device is new.
  Looks.start();
  // …and the side panel's rail, names or icons, likewise taken from an address
  // that names it (app.js, dockNamesFromAddress).
  dockNamesFromAddress();
  // …and how the Stations map draws its paths until somebody chooses, from an
  // address that says (`?draw=lines`; map-views.js, fromAddress).
  MapViews.fromAddress();
  // ✨ What's new: shown if this device has something it has not seen, and a
  // device that has never been here has seen it all (whats-new.js, #222).
  WhatsNew.start();
  // The copy kept for opening with no signal (#213), after everything above
  // has drawn: registering a worker is the last thing a first paint needs.
  Pwa.start();
  // An administrator's notifications (push.js, 0066): where a notification
  // pressed with the app open goes, and the icon's count when it comes back
  // to the foreground.
  Push.start();
  // A title's words above the pointer, where the pointer does not cover them,
  // in place of the browser's box under it (tooltips.js).
  Tooltips.start();
  // And the map's hover names — a road's, a river's, a bridge's — stacked
  // where they would land on each other (map-tip-stack.js).
  MapTipStack.start();
  // A handle under every capped table and list, to make its card taller
  // (card-grip.js). Before the first render, so the tables that render draws
  // get theirs — and their remembered heights — before they are painted.
  CardGrip.start();
  // …and one on the edge of each card over a map, to make it wider
  // (card-width.js). Before the first render too, for the same reason: the
  // cards it draws come up at their remembered widths.
  CardWidth.start();
  applyTheme({ repaint: false });
  // The views an account keeps (nav-views.js), from this device's copy of
  // them, before the bar is drawn — so a view picked here does not open on
  // All and change once the database answers.
  NavViews.start();
  // System follows the device as it changes — a phone that goes dark at
  // sunset takes the app with it (#224).
  try {
    window.matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => { if (state.themeChoice === 'system') applyTheme(); });
  } catch (_) {}
  renderTabs();
  renderHelp();
  renderMain();
  // The header's height and the shape of both rails depend on the width, so all
  // three are re-checked when it changes — crossing the phone breakpoint with a
  // drawer open would otherwise leave its backdrop behind. The side panel's
  // width is re-clamped with them: its widest is whatever leaves the page its
  // share of this window, which a narrower window has less of. Instant, so the
  // clamp does not slide behind a window that is being dragged.
  window.addEventListener('resize', () => {
    updateChromeHeight();
    syncNavChrome(state.navCollapsed);
    syncHelpChrome();
    renderDock({ instant: true });
  });
  // Crossing the phone breakpoint changes what the two rails *are* — columns or
  // drawers — and so what their toggles should say. Re-rendered on the crossing
  // itself rather than on every resize event. MapChrome is asked again where
  // the Stations map's controls belong, and asked *before* the side panel is
  // painted: a control moving takes focus with it (MapChrome's relocate), and
  // it can only do that while the strip button it is leaving is still there.
  // (The answer is the side panel's strip at every width now, a phone's rail
  // included, so nothing moves; the question is still the host's to answer.)
  //
  // And the maps are measured again once the crossing has settled. The nav's
  // rail comes out of the row or goes back into it here, sliding as it does
  // (styles.css, #tab-nav), and Leaflet only watches the window: it measured
  // itself on the resize, against a page still carrying the rail's width, and
  // nothing after that told it otherwise — a phone turned on its side (390 px
  // to 844, and back) left the Stations map 56 px out, clicks landing that far
  // from where they were aimed.
  //
  // The Stations cards move on this crossing too: a phone's are in the side
  // panel, as a drawer over the map, and a tablet's are under it
  // (stationsSplitActive, app.js) — the fold below, at the other end.
  window.matchMedia(`(max-width: ${BREAKPOINTS.xs}px)`).addEventListener('change', () => {
    renderTabs();
    if (state.map) MapChrome.redock(state.map);
    renderHelp();
    stationsLayoutChanged();
    invalidateMapsAfterNavSlide();
  });
  // Crossing `lg` folds the Stations cards back under the map and unfolds them
  // into the side panel again — the width is the one thing that decides which
  // (stationsSplitActive, app.js) — and the station table's columns follow it:
  // five of them in the side panel, ten of them across the page. Same reasoning
  // as the rail above, and the same shape: the crossing moves the cards and
  // repaints the table, the 300 resize events between two crossings do not.
  window.matchMedia(`(max-width: ${BREAKPOINTS.lg}px)`).addEventListener('change', stationsLayoutChanged);
  // On a phone both rails are drawers laid over the page, and a drawer that
  // only closes by picking a tab is a trap — Escape backs out of either: the
  // nav's, or whichever pane the side panel has open (help, or one of the
  // Stations map's panels beside its rail).
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !isPhoneNav()) return;
    // …and stand down for a key already claimed: a dialog opened over a drawer
    // (help's "Read more" can open one) takes its Escape in the capture phase,
    // and one press should close the dialog, not the drawer under it as well.
    if (e.defaultPrevented) return;
    // Claim the key only when a drawer actually closes (the Modal contract):
    // the fullscreen map's Escape stands down for a claimed key, and an
    // Escape that closed nothing here should still be free to mean something
    // to whoever else is listening.
    const drawer = dockDrawerOpen();
    if (!state.navCollapsed || drawer) e.preventDefault();
    if (!state.navCollapsed) setNavCollapsed(true);
    if (drawer)              dockDrawerClose();
  });
  // Ctrl/Cmd+K — one box for a station, a place, a tab or an action, from
  // wherever you are (palette.js, #221; it was the nav's find box, #108, which
  // the rail's 🔎 still opens). Registered here rather than on any one surface
  // because the whole value of it is that it works from everywhere, including
  // with the rail collapsed and on a phone where the nav is not on screen at
  // all. preventDefault() because Firefox gives the same chord to its search bar.
  document.addEventListener('keydown', e => {
    if ((e.key !== 'k' && e.key !== 'K') || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    e.preventDefault();
    Palette.open();
  });
  // A coordinate pair pasted into any latitude or longitude box splits across
  // both (places.js).
  Places.bindCoordPaste();
  MemMeter.start();
  // ↑ Back to top, once the page has been scrolled a screen down (app.js).
  toTopStart();
  // Before autoLoad(), so that a tab returning from a magic link has taken the
  // session out of the URL fragment before anything else reads location.
  Auth.start();
  // The photos the Field Camera kept on this device, and any still waiting to
  // go up — sent once somebody is signed in, whichever tab is open.
  FieldCamera.boot();
  // …and the level surveys and two-peg tests kept on it (level-store.js):
  // whatever is waiting goes once somebody is signed in, whichever tab is open.
  LevelStore.boot();
  autoLoad();
  // The visit count (admin-dashboard.js): once for opening the app, a few
  // seconds on so a saved session has been adopted and it counts as its person.
  AdminDash.beacon(state.activeTab, { delay: 4000 });
})();

// Restore a shared investigation from the URL hash. Defined in workbench.js,
// called from here because it has to run after init's first render — it
// switches to the Workbench and renders it, and doing that before init has set
// the theme renders the tab into a page that isn't ready for it. While init() ran from partway down app.js this call sat at its own
// position further down and got that ordering for free; now it has to say so.
// Station data arrives later via autoLoad → loadJson, which re-renders the
// restored tab.
if (typeof window !== 'undefined') Workbench.restoreFromUrl();

// A base station's QR code (0048): #pair=XXXX-XXXX opens the Admin tab with
// that request's approve form open (admin-tokens.js). After the first render
// for Workbench's reason, and after it: the two never share a URL.
if (typeof window !== 'undefined') AdminTokens.restoreFromUrl();

// The guide to a new base station (base-station-setup.js): #add-base-station
// opens it on the Base Stations tab — the link a phone hands to the computer
// with the SD card. After the first render for Workbench's reason.
if (typeof window !== 'undefined') BsSetup.restoreFromUrl();

// SoRT's scope builder (0095): #tasks=… opens the Tasks tab on a review of the
// jobs a forum agreed, nothing made until somebody who may hand out tasks
// presses Create (tasks.js). After the first render for Workbench's reason;
// it also puts back one kept from earlier in this browser tab.
if (typeof window !== 'undefined') Tasks.restoreFromUrl();

// …and its request for a station's benchmarks (0101): #benchmarks-for-sort=…
// puts a card over whatever tab is open, for a signed-in editor to send the
// marks back to the SoRT tab that asked (sort-benchmarks.js). After the first
// render for Workbench's reason; it also puts back one kept from earlier in
// this browser tab.
if (typeof window !== 'undefined') SortBenchmarks.restoreFromUrl();

// A video's link (explainers.js): ?watch=<id> opens 🎬 Videos on that video,
// ready to play full screen on its first ▶ — for a meeting room's laptop.
// After the first render for Workbench's reason.
if (typeof window !== 'undefined') Explainers.restoreFromUrl();

