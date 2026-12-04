// Launching Chromium in three different places without three different scripts.
//
// `chromium.launch()` on its own is correct wherever playwright-core installed
// its own browser (CI does this with `playwright-core install chromium`) and
// wherever PLAYWRIGHT_BROWSERS_PATH holds a build matching this playwright
// version. It is *not* correct when a sandbox ships a pre-installed browser at
// a revision playwright-core does not recognise — there the launch fails with
// "Executable doesn't exist" while a perfectly good chrome sits next door. So:
// try the supported path first, and only then go looking.

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const CANDIDATE_ROOTS = [
  process.env.PLAYWRIGHT_BROWSERS_PATH,
  '/opt/pw-browsers',
].filter(Boolean);

export function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  for (const root of CANDIDATE_ROOTS) {
    let entries;
    try { entries = fs.readdirSync(root); } catch { continue; }
    // Newest revision first, and a full chromium ahead of a headless shell:
    // the shell cannot do everything a page needs.
    const dirs = entries
      .filter(d => d.startsWith('chromium'))
      .sort((a, b) => (a.includes('headless') - b.includes('headless'))
                   || b.localeCompare(a, 'en', { numeric: true }));
    for (const dir of dirs) {
      // chrome-linux64/ is the layout newer Playwright builds unpack to (the
      // Claude Code cloud image's chromium-1243 is one); chrome-linux/ the older.
      for (const exe of ['chrome-linux64/chrome', 'chrome-linux/chrome',
                         'chrome-headless-shell-linux64/chrome-headless-shell',
                         'chrome-linux/headless_shell',
                         'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
                         'chrome-win/chrome.exe']) {
        const p = path.join(root, dir, exe);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}

export async function launchBrowser(opts = {}) {
  const args = { headless: true, ...opts };
  try {
    return pinLook(await chromium.launch(args));
  } catch (err) {
    const exe = findChromium();
    if (!exe) {
      throw new Error(
        `Could not launch Chromium, and no pre-installed build was found.\n`
        + `Run: npx playwright-core install chromium\n`
        + `Or point CHROMIUM_PATH at a Chromium executable.\n\n`
        + `Original error: ${err.message}`);
    }
    return pinLook(await chromium.launch({ ...args, executablePath: exe }));
  }
}

// ── Which look a page opens in ───────────────────────────────────────────────
// The app's default look is Calm (looks.js), and Calm is what a person who
// lands on Flood-Net sees, so Calm is what the checks are written against:
// every context opens the app in it unless it asks for another,
// `browser.newContext({ look: 'tiles' })`, or for none at all, `{ look: null }`
// — the app's own default, which is what `npm run calm` checks. (Classic, the
// look every check was once written against, was retired in November 2026 and
// is archived, archive/classic/README.md; `?look=classic` is now handed Calm.)
//
// A context that does not ask for a look also opens the Stations map's paths drawn as plain
// lines, `?draw=lines` (map-views.js, fromAddress): those checks were written
// against the lines, and Views draws Flow for anybody who has not chosen (the
// owner's call, for Classic too since 8 Nov 2026). `{ draw: null }` asks for
// the app's own default; `npm run mapviews` §11 checks it.
//
// Pinned through the address, `?look=calm`, rather than through storage:
// the address is a door the app keeps for exactly this (somebody sent a link
// back to Classic), it takes the parameter out again before anything reads the
// address, and — the reason storage would not do — a key written before the
// app runs would make every first visit a second one (Route.newDevice), which
// is what `npm run firstvisit` is about.
//
// The Stations tab's side panel rail is pinned the same way and for the same
// reason, `?rail=icons`: the icon strip every check about the map's width and
// its pins was written against, the names beside them being a column 160 px
// wider (app.js, dockNamesFromAddress). A context asks for the names with
// `{ rail: 'names' }`, or for the app's own default with `{ rail: null }` —
// which is what `npm run dock` §9 checks.
function pinLook(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (opts = {}) => {
    const o = opts || {};
    const { look = 'calm', rail = 'icons', draw = 'look' in o ? null : 'lines', oldMap = false, ...rest } = o;
    const context = await newContext(rest);
    // `oldMap: true` — the Stations map the way every check was written
    // against it, before Calm started it quiet (core.js, CALM_MAP_OFF): the
    // context layers on, the links coloured by frequency. Written to storage,
    // as somebody who had ticked each would have, so a check about a layer
    // does not begin by turning it on.
    if (oldMap) {
      await context.addInitScript(() => {
        try {
          for (const k of ['mn-pin-sls', 'mn-rivers', 'mn-wind', 'mn-survey', 'mn-roads', 'mn-property-boundaries', 'mn-map-arrows', 'mn-map-backbone']) {
            if (localStorage.getItem(k) == null) localStorage.setItem(k, 'on');
          }
          if (localStorage.getItem('mn-map-link-colour') == null) localStorage.setItem('mn-map-link-colour', 'freq');
        } catch (_) {}
      });
    }
    if (look || rail || draw) {
      await context.addInitScript(([wantLook, wantRail, wantDraw]) => {
        try {
          if (window.top !== window || !/^https?:$/.test(location.protocol)) return;
          const q = new URLSearchParams(location.search);
          let changed = false;
          if (wantLook && !q.has('look')) { q.set('look', wantLook); changed = true; }
          if (wantRail && !q.has('rail')) { q.set('rail', wantRail); changed = true; }
          if (wantDraw && !q.has('draw')) { q.set('draw', wantDraw); changed = true; }
          if (!changed) return;
          history.replaceState(history.state, '', location.pathname + '?' + q.toString() + location.hash);
        } catch (_) {}
      }, [look, rail, draw]);
    }
    return context;
  };
  // browser.newPage() makes a context of its own, which the pin above would
  // never see — so it is made through newContext() like any other.
  browser.newPage = async (opts = {}) => (await browser.newContext(opts)).newPage();
  return browser;
}
