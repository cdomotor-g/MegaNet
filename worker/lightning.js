// /api/lightning — lightning strikes near a point on the Stations map, for its
// ⚡ Lightning layer (map-lightning.js). TEST BRANCH: not on the live site.
//
//   GET /api/lightning                   what this route is: the feed, whether
//                                        it is set up, the limits
//   GET /api/lightning?at=lat,lon        {configured, source, fetched, stale,
//                                        at, radius_km, strikes: [...]}
//
// ── Where the strikes come from ─────────────────────────────────────────────
//
// Xweather's Lightning API (Vaisala's GLD360 network, worldwide, Australia
// included). It needs an account: the XWEATHER_CLIENT_ID and
// XWEATHER_CLIENT_SECRET secrets. With neither set this route says
// `configured: false` and asks nobody, and the layer offers its demo strikes.
//
// On Xweather's standard access (its free Developer plan and its paid
// subscription) the endpoint answers the strikes of the LAST FIVE MINUTES,
// within 100 km of one point, at most 1,000 of them. The layer keeps what it
// has seen for an hour, so a trail builds up while it is on. Xweather's
// Lightning Enterprise add-on lifts all three limits (a box, 24 hours, 50,000).
//
// Why Xweather, and not the others (the roadmap issue has the whole list):
// Blitzortung forbids commercial use and showing its data on other people's
// sites; Weatherzone's Total Lightning Network and the Bureau's own feed are
// quote-only licences; Xweather lets anybody start free and pay as they grow.
//
// ── Why through here, and not from the browser ──────────────────────────────
//
//   * The secret stays in the Worker. A browser would have to be handed it.
//   * One cached answer is shared by everybody looking at the same part of the
//     map: the point is snapped to GRID degrees and the answer kept FRESH_S,
//     so the free plan's 15,000 calls a month go as far as they can.
//   * One host for the browser to reach: floodwarning.net.
//
// Nothing from the request reaches Xweather but the snapped point, printed
// again from the parsed numbers. Points outside Australia's box are refused.

const PREFIX = '/api/lightning';
export const UPSTREAM = 'https://data.api.xweather.com/lightning/closest';
export const RADIUS_KM = 100;
export const LIMIT = 1000;
// Half a degree, about 55 km: views whose middles are this close share one
// answer. The 100 km circle still covers the middle of the screen either way.
export const GRID = 0.5;
// Xweather's standard plan answers with the last five minutes, so asking every
// four loses no strike (the minute of overlap covers a slow clock) and costs a
// quarter of asking every minute. Strikes show up to four minutes late.
export const FRESH_S = 240;
export const KEEP_S = 15 * 60;
export const TIMEOUT_MS = 10000;
// ── The allowance guard ─────────────────────────────────────────────────────
// The free plan is 15,000 calls a month, about 480 a day. DAILY_CAP calls to
// Xweather a day (a Brisbane day, midnight to midnight; LIGHTNING_DAILY_CAP
// overrides it), counted in R2 so every Cloudflare location shares one count.
// Past it, the route serves what it last held and says the allowance is used,
// and asks Xweather again from midnight. Cached answers cost nothing and are
// never counted. A visitor may ask VISITOR_LIMIT times a minute
// (LIGHTNING_IP_LIMIT in wrangler.toml), so one script cannot run the day out.
export const DAILY_CAP = 450;
export const VISITOR_LIMIT = 20;
export const BUDGET_PREFIX = '_meganet/lightning/asks-';
const BNE_MS = 10 * 3600 * 1000;   // Brisbane is UTC+10 all year
export function brisbaneDay(ms) { return new Date(ms + BNE_MS).toISOString().slice(0, 10); }
export function nextMidnightMs(ms) { return (Math.floor((ms + BNE_MS) / 86400000) + 1) * 86400000 - BNE_MS; }
export function dailyCap(env) {
  const n = env && Number(env.LIGHTNING_DAILY_CAP);
  return Number.isInteger(n) && n >= 0 ? n : DAILY_CAP;
}
const spentMemo = { day: null, full: false };
async function readSpent(bucket, day) {
  try { const o = await bucket.get(BUDGET_PREFIX + day + '.json'); if (!o) return 0; const j = await o.json(); return Number(j.calls) || 0; }
  catch (_) { return 0; }
}
// True when a call to Xweather may go ahead now; counts it if so.
export async function spend(env, ctx, now) {
  const bucket = env && env.PHOTOS;
  if (!bucket || typeof bucket.get !== 'function') return true;   // no bucket (tests, local): no guard
  const day = brisbaneDay(now), cap = dailyCap(env);
  if (spentMemo.day === day && spentMemo.full) return false;
  const n = await readSpent(bucket, day);
  if (n >= cap) { spentMemo.day = day; spentMemo.full = true; return false; }
  spentMemo.day = day; spentMemo.full = false;
  const put = bucket.put(BUDGET_PREFIX + day + '.json', JSON.stringify({ day, calls: n + 1, cap }),
    { httpMetadata: { contentType: 'application/json' } }).catch(() => {});
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put); else await put;
  return true;
}
async function visitorOk(request, env) {
  const rl = env && env.LIGHTNING_IP_LIMIT;
  if (!rl || typeof rl.limit !== 'function') return true;
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  try { const r = await rl.limit({ key: `ltg:${ip}` }); return !!(r && r.success); } catch (_) { return true; }
}

export const AU = Object.freeze({ s: -44.5, n: -9, w: 112, e: 154.5 });

export const SOURCE = Object.freeze({
  name: 'Xweather Lightning API (Vaisala GLD360)',
  credit: 'Lightning data © Xweather / Vaisala',
  url: 'https://www.xweather.com/weather-api/lightning-api',
  not: 'Strikes as the network located them, minutes old. Not a warning: for '
     + 'thunderstorm warnings, go to the Bureau of Meteorology.',
});

export function isLightningPath(pathname) {
  return pathname === PREFIX || pathname === `${PREFIX}/`;
}

const OPEN = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Max-Age': '86400',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
};

function json(body, status, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...OPEN, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

export function snap(v) {
  const s = Math.round(v / GRID) * GRID;
  return Object.is(s, -0) ? 0 : s;
}

// `at` as asked → { lat, lon } snapped, or { error }.
export function parseAt(q) {
  if (typeof q !== 'string') return { error: 'no point asked about: ?at=lat,lon' };
  const m = q.trim().match(/^(-?\d{1,3}(?:\.\d{1,8})?),(-?\d{1,3}(?:\.\d{1,8})?)$/);
  if (!m) return { error: 'not a point: ?at=lat,lon in degrees' };
  const lat = snap(Number(m[1])), lon = snap(Number(m[2]));
  if (!(lat >= AU.s && lat <= AU.n && lon >= AU.w && lon <= AU.e)) return { error: 'outside Australia' };
  return { lat, lon };
}

export function credentials(env) {
  const id = env && typeof env.XWEATHER_CLIENT_ID === 'string' ? env.XWEATHER_CLIENT_ID.trim() : '';
  const secret = env && typeof env.XWEATHER_CLIENT_SECRET === 'string' ? env.XWEATHER_CLIENT_SECRET.trim() : '';
  return id && secret ? { id, secret } : null;
}

export function upstreamUrl(at, cred) {
  const u = new URL(UPSTREAM);
  u.searchParams.set('p', `${at.lat.toFixed(2)},${at.lon.toFixed(2)}`);
  u.searchParams.set('radius', `${RADIUS_KM}km`);
  u.searchParams.set('limit', String(LIMIT));
  u.searchParams.set('client_id', cred.id);
  u.searchParams.set('client_secret', cred.secret);
  return u.toString();
}

// Xweather's answer → [{ id, lat, lon, t, type, ka }]. "No data" is no strikes,
// not an error: a fine afternoon is the usual answer.
export function reshape(body) {
  if (!body || typeof body !== 'object') throw new Error('Xweather answered with nothing readable');
  if (!body.success) {
    const code = body.error && body.error.code;
    if (code === 'warn_no_data') return [];
    throw new Error(`Xweather said: ${String((body.error && body.error.description) || code || 'an error').slice(0, 160)}`);
  }
  const list = Array.isArray(body.response) ? body.response : body.response ? [body.response] : [];
  const out = [];
  for (const r of list) {
    const lat = r && r.loc && +r.loc.lat, lon = r && r.loc && +r.loc.long;
    const ob = (r && r.ob) || {};
    const t = +ob.timestampMS || (+ob.timestamp * 1000);
    if (!isFinite(lat) || !isFinite(lon) || !isFinite(t)) continue;
    const p = ob.pulse || {};
    out.push({
      id: String(r.id || `${t}:${lat.toFixed(4)},${lon.toFixed(4)}`).slice(0, 64),
      lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4, t,
      type: p.type === 'ic' || p.type === 'IC' ? 'ic' : 'cg',
      ka: isFinite(+p.peakamp) ? Math.round(+p.peakamp / 100) / 10 : null,   // amps → kA, one decimal
    });
  }
  return out;
}

async function ask(at, cred, deps) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
  let res;
  try {
    res = await deps.fetch(upstreamUrl(at, cred), { headers: { Accept: 'application/json', Referer: 'https://floodwarning.net/' }, signal: ctl ? ctl.signal : undefined });
  } catch (err) {
    throw new Error(err && err.name === 'AbortError' ? `Xweather did not answer inside ${TIMEOUT_MS / 1000} s` : 'Xweather could not be reached');
  } finally {
    if (timer) clearTimeout(timer);
  }
  let body = null;
  try { body = await res.json(); } catch (_) { body = null; }
  if (!res.ok && !(body && body.error)) throw new Error(`Xweather answered HTTP ${res.status}`);
  return { strikes: reshape(body), fetchedMs: deps.now() };
}

const inflight = new Map();
function once(key, job) {
  let p = inflight.get(key);
  if (!p) { p = job().finally(() => inflight.delete(key)); inflight.set(key, p); }
  return p;
}

function send(request, at, got, stale, d, resets) {
  const age = Math.max(0, Math.floor((d.now() - got.fetchedMs) / 1000));
  const res = json({
    configured: true, source: SOURCE, at: [at.lat, at.lon], radius_km: RADIUS_KM,
    fetched: new Date(got.fetchedMs).toISOString(), stale: stale ? String(stale).slice(0, 200) : null,
    strikes: got.strikes,
    ...(resets ? { capped: true, resets } : {}),
  }, 200, { 'Cache-Control': stale ? 'no-store' : `public, max-age=${Math.max(0, FRESH_S - age)}` });
  return request.method === 'HEAD' ? new Response(null, { status: 200, headers: res.headers }) : res;
}

export async function handleLightning(request, env, ctx, deps = {}) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: OPEN });
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'GET only' }, 405, { Allow: 'GET, HEAD, OPTIONS' });
  const d = {
    fetch: deps.fetch || ((...a) => fetch(...a)),
    cache: deps.cache !== undefined ? deps.cache : (typeof caches !== 'undefined' && caches.default ? caches.default : null),
    now: deps.now || Date.now,
  };
  const cred = credentials(env);
  const url = new URL(request.url);
  const q = url.searchParams.get('at');
  if (q == null || !cred) {
    return json({
      configured: !!cred, source: SOURCE, radius_km: RADIUS_KM, grid: GRID, fresh_s: FRESH_S, area: AU,
      daily_cap: dailyCap(env), visitor_limit_per_min: VISITOR_LIMIT,
      ask: `${PREFIX}?at=lat,lon (snapped to ${GRID}°)`,
    }, 200, { 'Cache-Control': 'public, max-age=300' });
  }
  const at = parseAt(q);
  if (at.error) return json({ error: at.error }, 400);
  if (!(await visitorOk(request, env))) {
    return json({ error: `too many asks: at most ${VISITOR_LIMIT} a minute`, configured: true, source: SOURCE }, 429, { 'Retry-After': '60' });
  }
  const key = `${url.origin}${PREFIX}?at=${at.lat.toFixed(2)},${at.lon.toFixed(2)}`;

  let hit = null;
  if (d.cache) { try { hit = await d.cache.match(new Request(key)); } catch (_) { hit = null; } }
  const heldMs = hit ? Number(hit.headers.get('X-Lightning-Fetched-Ms')) : NaN;
  const held = async () => { try { return { strikes: await hit.json(), fetchedMs: heldMs }; } catch (_) { return null; } };
  if (hit && isFinite(heldMs) && (d.now() - heldMs) / 1000 < FRESH_S) {
    const h = await held();
    if (h) return send(request, at, h, null, d);
  }
  if (!(await spend(env, ctx, d.now()))) {
    const resets = new Date(nextMidnightMs(d.now())).toISOString();
    const h = hit && isFinite(heldMs) ? await held() : null;
    if (h) return send(request, at, h, 'allowance', d, resets);
    return json({ configured: true, capped: true, resets, source: SOURCE, at: [at.lat, at.lon], radius_km: RADIUS_KM, strikes: [] }, 200);
  }
  try {
    const got = await once(key, async () => {
      const g = await ask(at, cred, d);
      if (d.cache) {
        const put = d.cache.put(new Request(key), new Response(JSON.stringify(g.strikes), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${KEEP_S}`, 'X-Lightning-Fetched-Ms': String(g.fetchedMs) },
        })).catch(() => {});
        if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
      }
      return g;
    });
    return send(request, at, got, null, d);
  } catch (err) {
    const h = hit && (d.now() - heldMs) / 1000 < KEEP_S ? await held() : null;
    if (h) return send(request, at, h, err.message, d);
    return json({ error: err.message, configured: true, source: SOURCE }, 502);
  }
}

export const _test = { inflight, spentMemo };
