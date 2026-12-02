// 🕘 Recent in the banner (recent-tabs.js): the tabs opened lately, each once,
// newest first, and each brought back the way it was left.
//
// In Chromium, on the real app and the real station list:
//   1. A walk through four tabs, one of them twice: the list holds each tab
//      once, newest first, the one on screen marked and not pressable.
//   2. The menu from the keyboard — opened, walked with the arrows, Escape
//      closing it and putting focus back on the button.
//   3. Going back to Stations from it brings back the station's card and the
//      map's centre and zoom, as a step Back can undo; going back to a long
//      tab puts its scroll back.
//   4. What is kept: never the fragment (a pairing code lives there), never
//      more than eight, nothing older than a week, and one list per account.
//   5. Where it sits: beside search in every look, the banner no taller for
//      it at 1024, 1280 and 1440 px, and no sideways scroll at 375 px.
//
// Run: npm run recent   (-v for detail)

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
const J = v => JSON.stringify(v);

const COUNT_STEPS = () => {
  window.__push = 0;
  const push = history.pushState.bind(history);
  history.pushState = (...a) => { window.__push++; return push(...a); };
};

async function open(browser, server, errors, url, opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
  const page = await context.newPage();
  await page.addInitScript(COUNT_STEPS);
  await applyNetworkPolicy(page, server.origin);
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url, { waitUntil: 'load', timeout: LOAD_TIMEOUT });
  await page.waitForFunction(() => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations),
    null, { timeout: LOAD_TIMEOUT });
  return { context, page };
}
const mapUp = page => page.waitForFunction(() => !!state.map && state.mapMarkers.length > 0,
  null, { timeout: LOAD_TIMEOUT }).then(() => page.waitForTimeout(300));
const go = (page, id) => page.evaluate(id => switchTab(id), id).then(() => page.waitForTimeout(250));
const entries = page => page.evaluate(() => RecentTabs.entries().map(e => e.id));

async function main() {
  const server = await startServer();
  const browser = await launchBrowser();
  const errors = [];
  try {
    // ═══════════════════════════════════════════════════════════════════════
    log('\n1. A walk through the tabs\n');
    const { context, page } = await open(browser, server, errors, server.url('/index.html?tab=stations'));
    await mapUp(page);
    const stn = await page.evaluate(() => {
      const m = state.mapMarkers[Math.floor(state.mapMarkers.length / 3)];
      const id = m.mnStationId;
      state.map.setView(m.getLatLng(), 12, { animate: false });
      showStationCard(id, { opener: null, select: false });
      return id;
    });
    await page.waitForTimeout(900);          // the address follows the map once it settles
    const mapWas = await page.evaluate(() => ({ c: state.map.getCenter(), z: state.map.getZoom() }));
    await go(page, 'sitemap');
    const tall = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    const wantY = Math.min(700, Math.max(0, tall - 10));
    await page.evaluate(y => window.scrollTo(0, y), wantY);
    await page.waitForTimeout(150);
    await go(page, 'passranges');
    await go(page, 'capabilities');
    await go(page, 'passranges');
    const l1 = await entries(page);
    check('each tab once, newest first', J(l1) === J(['passranges', 'capabilities', 'sitemap', 'stations']), J(l1));

    // ═══════════════════════════════════════════════════════════════════════
    log('\n2. The menu, from the keyboard\n');
    await page.focus('#btn-recent');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#recent-pop');
    const m1 = await page.evaluate(() => {
      const pop = document.getElementById('recent-pop');
      const items = [...pop.querySelectorAll('.recent-item')];
      return {
        expanded: document.getElementById('btn-recent').getAttribute('aria-expanded'),
        tabs: items.map(b => b.dataset.tab),
        here: items.filter(b => b.getAttribute('aria-current') === 'page').map(b => [b.dataset.tab, b.disabled]),
        focus: document.activeElement && document.activeElement.dataset.tab,
        stnLine: (items.find(b => b.dataset.tab === 'stations') || {}).textContent || '',
        terms: pop.querySelectorAll('.term[title]').length,
        fold: !!pop.querySelector('details.recent-words dl dt'),
      };
    });
    const stnName = await page.evaluate(id => state.data.stations.find(s => s.id === id).name, stn);
    check('opens, says so, and lists the tabs in order', m1.expanded === 'true' && J(m1.tabs) === J(['passranges', 'capabilities', 'sitemap', 'stations']), J(m1));
    check('the tab on screen is marked and cannot be pressed', J(m1.here) === J([['passranges', true]]), J(m1.here));
    check('focus lands on the first tab to go back to', m1.focus === 'capabilities', m1.focus);
    check('the Stations entry names its station and the map', m1.stnLine.includes(stnName) && /map where you left it/.test(m1.stnLine), m1.stnLine.trim());
    check('its words carry their meaning on hover, and in a fold', m1.terms >= 2 && m1.fold, J(m1));
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    const f2 = await page.evaluate(() => document.activeElement.dataset.tab);
    check('the arrows walk the list', f2 === 'stations', f2);
    await page.keyboard.press('Escape');
    const m2 = await page.evaluate(() => ({ gone: !document.getElementById('recent-pop'), focus: document.activeElement.id,
      expanded: document.getElementById('btn-recent').getAttribute('aria-expanded') }));
    check('Escape closes it and focus goes back to the button', m2.gone && m2.focus === 'btn-recent' && m2.expanded === 'false', J(m2));

    // ═══════════════════════════════════════════════════════════════════════
    log('\n3. Back to a tab as it was left\n');
    const push0 = await page.evaluate(() => window.__push);
    await page.click('#btn-recent');
    await page.click('#recent-pop .recent-item[data-tab="stations"]');
    await mapUp(page);
    await page.waitForTimeout(400);
    const back1 = await page.evaluate(() => ({ tab: state.activeTab, card: state.stnCard.id, c: state.map.getCenter(),
      z: state.map.getZoom(), push: window.__push, q: location.search, pop: !!document.getElementById('recent-pop') }));
    const near = Math.abs(back1.c.lat - mapWas.c.lat) < 0.01 && Math.abs(back1.c.lng - mapWas.c.lng) < 0.01;
    check('Stations, with the station\'s card up again', back1.tab === 'stations' && back1.card === stn && !back1.pop, J(back1));
    check('…and the map where it was', near && Math.round(back1.z) === Math.round(mapWas.z), J({ was: mapWas, now: back1 }));
    check('…as one step in the history', back1.push === push0 + 1, `${push0} → ${back1.push}`);
    await page.goBack();
    await page.waitForTimeout(500);
    check('Back returns to the tab jumped from', await page.evaluate(() => state.activeTab) === 'passranges');
    await page.evaluate(() => RecentTabs.go('sitemap'));
    await page.waitForTimeout(2200);
    const y = await page.evaluate(() => Math.round(window.scrollY));
    check('a long tab comes back scrolled where it was', wantY < 100 || Math.abs(y - wantY) < 40, `${y} vs ${wantY}`);
    const top = await entries(page);
    check('…and goes to the top of the list', top[0] === 'sitemap' && new Set(top).size === top.length, J(top));

    // ═══════════════════════════════════════════════════════════════════════
    log('\n4. What is kept\n');
    await page.evaluate(() => { history.replaceState(null, '', location.pathname + location.search + '#pair=SECRET'); });
    await go(page, 'passranges');
    const raw = await page.evaluate(() => localStorage.getItem('mn-recent') || '');
    check('never the fragment', !raw.includes('SECRET') && !raw.includes('#'), raw.slice(0, 200));
    check('only the address\'s own parameters', JSON.parse(raw).every(e => !e.url || /^\/[^?#]*(\?((tab|station|map|view|focus|3d)=[^&]*&?)*)?$/.test(e.url)), raw.slice(0, 300));
    for (const id of ['home', 'sitemap', 'capabilities', 'videos', 'offline', 'views', 'stations', 'passranges', 'home', 'sitemap']) await go(page, id);
    const l2 = await entries(page);
    check('never more than eight', l2.length === 8 && new Set(l2).size === 8, J(l2));
    await page.evaluate(() => {
      const l = JSON.parse(localStorage.getItem('mn-recent'));
      l.push({ id: 'health', at: Date.now() - 8 * 24 * 3600 * 1000, url: null, y: 0 });
      l.splice(0, l.length - 1, ...l.slice(0, 3));
      localStorage.setItem('mn-recent', JSON.stringify(l));
    });
    const l3 = await entries(page);
    check('nothing older than a week', !l3.includes('health'), J(l3));
    await page.evaluate(() => { Auth.email = () => 'someone@example.com'; });
    const l4 = await entries(page);
    const keys = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('mn-recent')));
    check('a sign-in starts that person\'s own list, carrying the tab on screen', J(l4) === J(['sitemap']) && keys.length === 2
      && !keys.some(k => k.includes('example')), J({ l4, keys }));
    await page.click('#btn-recent');
    const empty = await page.evaluate(() => document.querySelector('#recent-pop .recent-empty') && document.querySelector('#recent-pop .recent-empty').textContent);
    check('an empty list says what it will hold', /Tabs you open/.test(empty || ''), empty);
    await page.keyboard.press('Escape');
    await context.close();

    // ═══════════════════════════════════════════════════════════════════════
    log('\n5. Where it sits\n');
    for (const look of ['calm', 'instrument', 'tiles', 'signs']) {
      for (const width of [1440, 1280, 1024]) {
        const { context: c, page: p } = await open(browser, server, errors, server.url(`/index.html?tab=sitemap&look=${look}`), { viewport: { width, height: 900 } });
        await p.waitForTimeout(300);
        check(`${look} at ${width}: the look is on`, await p.evaluate(l => document.documentElement.dataset.look === l, look));
        const g = await p.evaluate(() => {
          const r = id => { const e = document.getElementById(id); return e && e.offsetParent ? e.getBoundingClientRect() : null; };
          const h = () => document.querySelector('header').getBoundingClientRect().height;
          const with1 = h();
          const btn = document.getElementById('btn-recent');
          btn.style.display = 'none';
          const without = h();
          btn.style.display = '';
          return { shell: document.documentElement.dataset.shell, pal: r('btn-palette'), rec: r('btn-recent'), share: r('btn-share'), with1, without };
        });
        {
          check(`${look} at ${width}: beside search, before the rest`, g.rec && g.pal && g.rec.left >= g.pal.right - 1 && g.rec.left - g.pal.right < 24
            && (!g.share || g.rec.right < g.share.left), J(g));
        }
        check(`${look} at ${width}: the banner is no taller for it`, g.with1 <= g.without + 1, J({ shell: g.shell, with: g.with1, without: g.without }));
        await c.close();
      }
    }
    {
      const { context: c, page: p } = await open(browser, server, errors, server.url('/index.html?tab=sitemap'), { viewport: { width: 375, height: 800 } });
      await p.waitForTimeout(300);
      await p.click('#btn-recent');
      const g = await p.evaluate(() => {
        const pop = document.getElementById('recent-pop').getBoundingClientRect();
        return { sideways: document.documentElement.scrollWidth > innerWidth, popL: pop.left, popR: pop.right, w: innerWidth,
                 btn: document.getElementById('btn-recent').getBoundingClientRect().width };
      });
      check('a phone: no sideways scroll, the menu on the screen, the button a tap target', !g.sideways && g.popL >= 0 && g.popR <= g.w && g.btn >= 32, J(g));
      await c.close();
    }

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
  log('\nPASS — 🕘 Recent lists each tab once, newest first, and brings it back as it was left.');
}

main().catch(err => { console.error(err); process.exit(1); });
