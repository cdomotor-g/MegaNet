// The lightning route (worker/lightning.js, /api/lightning) — offline: the
// Xweather feed, the edge cache, R2 and the rate limit are stand-ins.
//
// What matters, because the feed is the owner's free plan and each fails in
// silence if wrong: a cached answer costs nothing; past the day's cap the feed
// is not asked at all, and the answer says so (with what is held, if anything);
// the count starts again at midnight in Brisbane; one address asking too often
// is turned away before anything is spent; and the strikes come back in one
// small shape.
//
// Run:  npm run lightning

import {
  handleLightning, brisbaneDay, nextMidnightMs, DAILY_CAP, BUDGET_PREFIX, FRESH_S, _test,
} from '../worker/lightning.js';

const results = [];
const check = (what, ok, detail = '') => results.push({ ok: !!ok, what, detail });

function bucket() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? { text: async () => m.get(k), json: async () => JSON.parse(m.get(k)) } : null; },
    async put(k, v) { m.set(k, String(v)); },
  };
}
function cache() {
  const m = new Map();
  return {
    async match(req) { const r = m.get(req.url); return r ? r.clone() : undefined; },
    async put(req, res) { m.set(req.url, res.clone()); },
  };
}
let asks = 0;
const feed = async () => { asks++; return new Response(JSON.stringify({ success: true, response: [
  { id: 'a1', loc: { lat: -27.5, long: 153.0 }, ob: { timestamp: 1797500000, pulse: { type: 'cg', peakamp: -12000 } } },
] }), { headers: { 'Content-Type': 'application/json' } }); };
const env = (extra = {}) => ({ XWEATHER_CLIENT_ID: 'id', XWEATHER_CLIENT_SECRET: 'secret', ...extra });
const ctx = { waitUntil: p => p };
const req = (at, ip = '1.2.3.4') => new Request(`https://floodwarning.net/api/lightning?at=${at}`, { headers: { 'CF-Connecting-IP': ip } });
const reset = () => { _test.spentMemo.day = null; _test.spentMemo.full = false; asks = 0; };

// ── A cached answer costs nothing ────────────────────────────────────────────
{
  reset();
  const b = bucket(), c = cache(); let now = Date.UTC(2026, 11, 18, 2, 0, 0);
  const deps = { fetch: feed, cache: c, now: () => now };
  const r1 = await (await handleLightning(req('-27.47,153.02'), env({ PHOTOS: b }), ctx, deps)).json();
  now += 60000;
  const r2 = await (await handleLightning(req('-27.40,153.10'), env({ PHOTOS: b }), ctx, deps)).json();
  const day = brisbaneDay(now);
  const spent = JSON.parse(b.m.get(BUDGET_PREFIX + day + '.json') || '{}').calls;
  check('the first ask goes to the feed and returns strikes in the small shape', asks >= 1 && Array.isArray(r1.strikes) && r1.strikes.length === 1 && r1.strikes[0].ka === -12
    && r1.strikes.every(s => 'id' in s && 'lat' in s && 'lon' in s && 't' in s && (s.type === 'cg' || s.type === 'ic')), JSON.stringify(r1).slice(0, 200));
  check('an ask in the same 0.5° square within the fresh window is answered from the cache', asks === 1 && r2.strikes && !r2.capped, `asks ${asks}`);
  check('only the feed ask is counted against the day', spent === 1, `spent ${spent}`);
  now += (FRESH_S + 10) * 1000;
  await handleLightning(req('-27.47,153.02'), env({ PHOTOS: b }), ctx, deps);
  check(`after ${FRESH_S / 60} minutes the feed is asked again`, asks === 2, `asks ${asks}`);
}

// ── The day's cap ────────────────────────────────────────────────────────────
{
  reset();
  const b = bucket(), c = cache(); let now = Date.UTC(2026, 11, 18, 3, 0, 0);
  const deps = { fetch: feed, cache: c, now: () => now };
  const day = brisbaneDay(now);
  await b.put(BUDGET_PREFIX + day + '.json', JSON.stringify({ day, calls: DAILY_CAP, cap: DAILY_CAP }));
  const r = await (await handleLightning(req('-20.1,146.3'), env({ PHOTOS: b }), ctx, deps)).json();
  check(`at ${DAILY_CAP} asks the feed is not asked, and the answer says capped with when it starts again`,
    asks === 0 && r.capped === true && Array.isArray(r.strikes) && r.strikes.length === 0 && Date.parse(r.resets) === nextMidnightMs(now),
    JSON.stringify(r).slice(0, 200));
  // Held answer served when capped:
  reset();
  const b2 = bucket(), c2 = cache(); let t = Date.UTC(2026, 11, 18, 4, 0, 0);
  const d2 = { fetch: feed, cache: c2, now: () => t };
  await handleLightning(req('-27.47,153.02'), env({ PHOTOS: b2 }), ctx, d2);
  const dy = brisbaneDay(t);
  await b2.put(BUDGET_PREFIX + dy + '.json', JSON.stringify({ day: dy, calls: DAILY_CAP, cap: DAILY_CAP }));
  t += (FRESH_S + 30) * 1000; asks = 0;
  const res = await handleLightning(req('-27.47,153.02'), env({ PHOTOS: b2 }), ctx, d2);
  const h = await res.json();
  check('when capped, what the cache holds is shown, marked capped, and not cached further',
    asks === 0 && h.capped && h.strikes.length === 1 && /no-store/.test(res.headers.get('Cache-Control') || ''), JSON.stringify({ asks, capped: h.capped, n: h.strikes && h.strikes.length, cc: res.headers.get('Cache-Control'), stale: h.stale }));
}

// ── Midnight in Brisbane ─────────────────────────────────────────────────────
{
  const late = Date.UTC(2026, 11, 18, 13, 59, 0);    // 11:59 pm Brisbane
  const early = Date.UTC(2026, 11, 18, 14, 1, 0);    // 12:01 am Brisbane, the 19th
  check('the count is kept per Brisbane day', brisbaneDay(late) === '2026-12-18' && brisbaneDay(early) === '2026-12-19',
    `${brisbaneDay(late)} ${brisbaneDay(early)}`);
  check('it starts again at midnight in Brisbane', nextMidnightMs(late) === Date.UTC(2026, 11, 18, 14, 0, 0), new Date(nextMidnightMs(late)).toISOString());
}

// ── One address asking too often ─────────────────────────────────────────────
{
  reset();
  const b = bucket();
  const rl = { n: 0, async limit() { this.n++; return { success: this.n <= 20 }; } };
  const deps = { fetch: feed, cache: cache(), now: () => Date.UTC(2026, 11, 18, 5, 0, 0) };
  let last = null;
  for (let i = 0; i < 21; i++) last = await handleLightning(req(`-${20 + i},146`), env({ PHOTOS: b, LIGHTNING_IP_LIMIT: rl }), ctx, deps);
  check('the 21st ask in a minute from one address is turned away with 429, before the feed is asked',
    last.status === 429 && asks === 20 && last.headers.get('Retry-After') === '60', `status ${last.status}, asks ${asks}`);
}

// ── Not set up ───────────────────────────────────────────────────────────────
{
  const r = await (await handleLightning(new Request('https://floodwarning.net/api/lightning?at=-27,153'), {}, ctx, { fetch: feed, cache: null })).json();
  check('with no secrets the route says not configured and asks nothing', r.configured === false, JSON.stringify(r).slice(0, 120));
}

const failed = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? '  ✓' : '  ✗'} ${r.what}${r.ok || !r.detail ? '' : ` — ${String(r.detail).slice(0, 300)}`}`);
console.log(failed.length ? `\nFAIL — ${failed.length} of ${results.length}.`
  : `\nPASS — ${results.length} checks: cached answers are free, ${DAILY_CAP} feed asks a day at most, midnight in Brisbane, 20 a minute an address.`);
process.exitCode = failed.length ? 1 : 0;
