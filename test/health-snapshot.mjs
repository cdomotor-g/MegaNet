// Station Health's shared snapshot (worker/health-snapshot.js,
// tools/health/report.mjs's snapshotBody, health.js's loadSnapshot/refresh).
//
// What matters:
//   * only the project's secret key writes it; anybody reads it
//   * an older fortnight never lands over a newer one
//   * Refresh starts one renewal for everybody: a snapshot under five minutes
//     old is fresh enough, a renewal asked in the last five minutes is waited
//     on, and without the GitHub token the server says it is not set up
//   * what the workflow writes is what the tab reads back, row for row
//   * the tab opened with a snapshot there reads no readings from the
//     database, says where they came from, and Refresh waits for the renewal
//     and then reads the new one; with no snapshot it reads the database
//
// Run:  npm run healthsnapshot

import { gunzipSync } from 'node:zlib';
import { handleHealthSnapshot, DISPATCH_URL, FRESH_MS, STALE_MS, keepFresh, keepFreshDue } from '../worker/health-snapshot.js';
import { snapshotBody, SNAPSHOT_COLS } from '../tools/health/report.mjs';
import { startServer } from './lib/server.mjs';
import { launchBrowser } from './lib/browser.mjs';
import { applyNetworkPolicy } from './lib/network.mjs';

let failures = 0;
const ok = (name, cond, detail = '') => {
  if (cond) return;
  failures++;
  console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`);
};

function bucket() {
  const m = new Map();
  const meta = (k, v) => ({ key: k, size: v.bytes.length, uploaded: new Date(), httpEtag: '"e"', httpMetadata: v.httpMetadata, customMetadata: v.customMetadata });
  return {
    m,
    async head(k) { const v = m.get(k); return v ? meta(k, v) : null; },
    async get(k) {
      const v = m.get(k);
      return v ? { ...meta(k, v), body: v.bytes, async json() { return JSON.parse(new TextDecoder().decode(v.bytes)); } } : null;
    },
    async put(k, body, opts = {}) {
      const bytes = typeof body === 'string' ? new TextEncoder().encode(body)
        : body instanceof Uint8Array ? body : new Uint8Array(await new Response(body).arrayBuffer());
      m.set(k, { bytes, httpMetadata: opts.httpMetadata || {}, customMetadata: opts.customMetadata || {} });
      return meta(k, m.get(k));
    },
  };
}

// whoIs (worker/photos.js) asks the project: only the secret key is answered.
const SECRET = 'sb_secret_test';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes('/auth/v1/admin/users')) {
    const auth = new Headers(init.headers || {}).get('Authorization');
    return new Response('{}', { status: auth === `Bearer ${SECRET}` ? 200 : 401 });
  }
  if (u.includes('/rest/v1/rpc/is_')) return new Response('false', { status: 200 });
  return realFetch(url, init);
};

const ORIGIN = 'https://floodwarning.net/api/health-snapshot';
const call = (env, path, init = {}, deps = {}) => handleHealthSnapshot(new Request(ORIGIN + path, init), env, deps);

const T = Date.parse('2026-12-02T00:00:00Z');
const rows = [
  { addr: '1234', alert_id: 1234, reading_ts: new Date(T - 3 * 86400000).toISOString(), received_at: new Date(T - 3 * 86400000).toISOString(), value_raw: 133, value: 13.3, source: 'pi', snr_db: 21.5 },
  { addr: '1235', alert_id: 1235, reading_ts: new Date(T - 600000).toISOString(), received_at: new Date(T - 590000).toISOString(), value_raw: 7, value: null, source: 'pi' },
];

// ── the format, round trip ───────────────────────────────────────────────────
{
  const gz = snapshotBody(rows, { at: T, t1: T, days: 7, capped: false });
  const body = JSON.parse(gunzipSync(gz).toString());
  ok('the snapshot names the tab\'s columns once', Array.isArray(body.cols) && body.cols.join() === SNAPSHOT_COLS.join() && body.cols.includes('reading_ts'));
  const back = body.rows.map(v => Object.fromEntries(body.cols.map((c, i) => [c, v[i]])));
  ok('…and every reading comes back as it went in', back.length === 2 && back[0].value === 13.3 && back[1].addr === '1235' && back[0].snr_db === 21.5 && back[1].unit === null,
    JSON.stringify(back[0]));
  ok('…with when and how far back', body.v === 1 && body.days === 7 && Date.parse(body.t1) === T && body.capped === false);
}

// ── the door ─────────────────────────────────────────────────────────────────
{
  const env = { PHOTOS: bucket() };
  const gz = snapshotBody(rows, { at: T, t1: T, days: 7 });
  const put = (key, at, bytes = gz) => call(env, '/7', {
    method: 'PUT', body: bytes,
    headers: { Authorization: `Bearer ${key}`, 'Content-Length': String(bytes.length), 'X-Snapshot-At': new Date(at).toISOString(), 'X-Snapshot-Readings': '2' },
  });

  ok('nothing there yet: 404', (await call(env, '/7')).status === 404);
  ok('a publishable key cannot write it', (await put('sb_publishable_x', T)).status === 401);
  ok('nor no key at all', (await call(env, '/7', { method: 'PUT', body: gz, headers: { 'Content-Length': String(gz.length) } })).status === 401);
  const w = await put(SECRET, T);
  ok('the secret key writes it', w.status === 201, String(w.status));
  const g = await call(env, '/7');
  const bytes = new Uint8Array(await g.arrayBuffer());
  ok('anybody reads it back, byte for byte', g.status === 200 && bytes.length === gz.length && Buffer.compare(Buffer.from(bytes), gz) === 0);
  ok('…saying when it was taken, open to the github.io copy', g.headers.get('X-Snapshot-At') === new Date(T).toISOString()
    && g.headers.get('Access-Control-Allow-Origin') === '*' && /max-age=60/.test(g.headers.get('Cache-Control')));
  ok('an older fortnight does not land over a newer one', (await put(SECRET, T - 60000)).status === 409);
  ok('a window there is no snapshot for is 404', (await call(env, '/3')).status === 404 && (await call(env, '/07')).status === 404);
  const st = await (await call(env, '')).json();
  ok('the status says what is there', st.snapshots['7'].readings === 2 && st.snapshots['14'] === null && st.refresh === false, JSON.stringify(st));

  // ── Refresh ────────────────────────────────────────────────────────────────
  const dispatched = [];
  const gh = async (url, init) => { dispatched.push({ url, init }); return new Response(null, { status: 204 }); };
  const r1 = await call(env, '/refresh', { method: 'POST' }, { fetchImpl: gh, now: T + FRESH_MS - 1000 });
  ok('a snapshot under five minutes old is fresh already: nothing started', r1.status === 200 && (await r1.json()).fresh === true && dispatched.length === 0);
  const r2 = await call(env, '/refresh', { method: 'POST' }, { fetchImpl: gh, now: T + 3600000 });
  ok('without the GitHub token it says it is not set up', r2.status === 503 && (await r2.json()).unconfigured === true && dispatched.length === 0);
  env.GITHUB_DISPATCH_TOKEN = 'github_pat_test';
  const r3 = await call(env, '/refresh', { method: 'POST' }, { fetchImpl: gh, now: T + 3600000 });
  ok('with it, the station health workflow is started on main', r3.status === 202 && dispatched.length === 1 && dispatched[0].url === DISPATCH_URL
    && JSON.parse(dispatched[0].init.body).ref === 'main' && /Bearer github_pat_test/.test(dispatched[0].init.headers.Authorization));
  const r4 = await call(env, '/refresh', { method: 'POST' }, { fetchImpl: gh, now: T + 3600000 + 60000 });
  const b4 = await r4.json();
  ok('a second press a minute later waits on the first: nothing more started', r4.status === 202 && b4.already === true && dispatched.length === 1, JSON.stringify(b4));
  const r5 = await call(env, '/refresh', { method: 'POST' }, { fetchImpl: gh, now: T + 3600000 + 6 * 60000 });
  ok('…and one past five minutes asks again', r5.status === 202 && dispatched.length === 2);
  const no = async () => new Response('{"message":"Bad credentials"}', { status: 401 });
  const r6 = await call(env, '/refresh', { method: 'POST' }, { fetchImpl: no, now: T + 7200000 });
  ok('GitHub refusing is said, not hidden', r6.status === 502);
  let asks = 0;
  const no2 = async () => { asks++; return new Response('{"message":"Bad credentials"}', { status: 401 }); };
  const r7 = await call(env, '/refresh', { method: 'POST' }, { fetchImpl: no2, now: T + 7200000 + 30000 });
  ok('…and a press after a refusal waits out the gap too: GitHub not asked again', r7.status === 202 && asks === 0, `${r7.status} ${asks}`);
  ok('GET on refresh is refused', (await call(env, '/refresh')).status === 405);
}

// ── The Worker's cron keeps it running when GitHub's schedule slips ───────────
{
  const env = { PHOTOS: bucket() };
  const gz = snapshotBody(rows, { at: T, t1: T, days: 7 });
  await call(env, '/7', { method: 'PUT', body: gz,
    headers: { Authorization: `Bearer ${SECRET}`, 'Content-Length': String(gz.length), 'X-Snapshot-At': new Date(T).toISOString(), 'X-Snapshot-Readings': '2' } });
  const sent = [];
  const gh = async (url, init) => { sent.push({ url, init }); return new Response(null, { status: 204 }); };
  const looks = [...Array(60).keys()].filter(m => keepFreshDue(T + m * 60000));
  ok('the cron looks every fifth minute, not every minute', looks.length === 12 && looks.every((m, i) => i === 0 || m - looks[i - 1] === 5), JSON.stringify(looks));
  const k0 = await keepFresh(env, { fetchImpl: gh, now: T + 3600000 });
  ok('without the GitHub token it does nothing', k0.skipped === 'unconfigured' && sent.length === 0, JSON.stringify(k0));
  env.GITHUB_DISPATCH_TOKEN = 'github_pat_test';
  const k1 = await keepFresh(env, { fetchImpl: gh, now: T + STALE_MS - 60000 });
  ok('a snapshot younger than the stale mark: GitHub\'s schedule is keeping time, nothing started', k1.fresh === true && sent.length === 0, JSON.stringify(k1));
  const k2 = await keepFresh(env, { fetchImpl: gh, now: T + STALE_MS + 60000 });
  ok('older than that: the station health workflow is started on main, as Refresh starts it',
    k2.asked === true && sent.length === 1 && sent[0].url === DISPATCH_URL && JSON.parse(sent[0].init.body).ref === 'main', JSON.stringify(k2));
  const k3 = await keepFresh(env, { fetchImpl: gh, now: T + STALE_MS + 6 * 60000 });
  ok('…and the run it started is waited on, not asked for again five minutes later', k3.waiting === true && sent.length === 1, JSON.stringify(k3));
  const k4 = await keepFresh(env, { fetchImpl: gh, now: T + 2 * STALE_MS + 2 * 60000 });
  ok('…but a run that never landed is asked for again once the gap has gone', k4.asked === true && sent.length === 2, JSON.stringify(k4));
  const gz2 = snapshotBody(rows, { at: T + 2 * STALE_MS + 4 * 60000, t1: T, days: 7 });
  await call(env, '/7', { method: 'PUT', body: gz2,
    headers: { Authorization: `Bearer ${SECRET}`, 'Content-Length': String(gz2.length), 'X-Snapshot-At': new Date(T + 2 * STALE_MS + 4 * 60000).toISOString(), 'X-Snapshot-Readings': '2' } });
  const k5 = await keepFresh(env, { fetchImpl: gh, now: T + 2 * STALE_MS + 7 * 60000 });
  ok('once it lands, nothing more is started', k5.fresh === true && sent.length === 2, JSON.stringify(k5));
  const no = async () => new Response('{"message":"Bad credentials"}', { status: 401 });
  const k6 = await keepFresh(env, { fetchImpl: no, now: T + 5 * STALE_MS });
  ok('GitHub refusing is said, for the Worker\'s log', k6.refused === 401, JSON.stringify(k6));
}

// ── the tab ──────────────────────────────────────────────────────────────────
const server = await startServer();
const browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Australia/Brisbane' });
  const page = await context.newPage();
  await applyNetworkPolicy(page, server.origin);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let readingAsks = 0, snapGets = 0, refreshes = 0, renewed = false;
  let SNAP = null, SNAP2 = null;
  await page.route('**/rest/v1/reading?*', route => { readingAsks++; route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }); });
  await page.route('**/rest/v1/health_refresh?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.route('**/rest/v1/health_finding?*', route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.route(u => /\/api\/health-snapshot\/(7|14)$/.test(new URL(u).pathname), route => {
    snapGets++;
    const b = renewed ? SNAP2 : SNAP;
    if (!b) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    return route.fulfill({ status: 200, contentType: 'application/gzip', body: b, headers: { 'Cache-Control': 'no-store' } });
  });
  await page.route(u => new URL(u).pathname === '/api/health-snapshot/refresh', route => {
    refreshes++;
    route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ asked: new Date().toISOString() }) });
  });
  await page.route(u => new URL(u).pathname === '/api/health-snapshot', route => {
    renewed = true;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ snapshots: { 7: { at: new Date(Date.now() + 1000).toISOString() } } }) });
  });

  await page.goto(server.origin + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations), null, { timeout: 60000 });

  // The demo week's readings stand in for a real fortnight.
  const W = await page.evaluate(() => { const w = HealthAnalysis.demoWorld(undefined, { now: Date.now() }); return { rows: w.rows, now: w.now }; });
  const now = Date.now();
  SNAP = snapshotBody(W.rows, { at: now - 3600000, t1: now - 3600000, days: 7 });
  SNAP2 = snapshotBody(W.rows.slice(0, Math.floor(W.rows.length / 2)), { at: now, t1: now, days: 7 });

  await page.evaluate(() => switchTab('health'));
  await page.waitForFunction(() => Health.state().A != null, null, { timeout: 60000 });
  const first = await page.evaluate(() => ({ n: Health.state().rows.length, status: document.getElementById('hl-status').textContent }));
  ok('opened with a snapshot there, the tab reads no readings from the database', readingAsks === 0 && snapGets >= 1, `reading asks ${readingAsks}`);
  ok('…works it out from the snapshot\'s readings', first.n > 1000, String(first.n));
  ok('…and says they came from the shared snapshot, and how old it is', /shared snapshot taken/.test(first.status), first.status);

  await page.evaluate(() => Health.refresh());
  await page.waitForFunction(() => /Renewing the shared snapshot/.test(document.getElementById("hl-status").textContent), null, { timeout: 5000 });
  ok('Refresh asks the server once, and says it is renewing for everybody', refreshes === 1);
  // The tab asks every fifteen seconds; wait for the renewed one to be read.
  await page.waitForFunction(n => Health.state().rows && Health.state().rows.length < n && !/Renewing/.test(document.getElementById('hl-status').textContent),
    first.n, { timeout: 40000 });
  ok('…then reads the renewed snapshot, still not the database', readingAsks === 0);

  // No snapshot: the database, as before.
  SNAP = null; SNAP2 = null; renewed = false;
  await page.evaluate(() => Health.run());
  await page.waitForFunction(() => !/Reading the shared snapshot/.test(document.getElementById('hl-status').textContent) && Health.state().rows != null, null, { timeout: 30000 });
  await page.waitForFunction(() => /read live/.test(document.getElementById('hl-status').textContent), null, { timeout: 30000 }).catch(() => {});
  ok('with no snapshot the tab reads the database itself', readingAsks > 0, `reading asks ${readingAsks}`);
  ok('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  await server.close();
}

if (failures) { console.log(`FAIL — ${failures} check(s) failed.`); process.exit(1); }
console.log('PASS — Station Health\'s shared snapshot: written with the secret key only, never over a newer one, renewed once for everybody, and read by the tab instead of the database.');
