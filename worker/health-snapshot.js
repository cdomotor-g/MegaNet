// The Station Health snapshot: /api/health-snapshot/*. The tab used to read
// its whole window of readings from the database every time somebody opened
// it, a week being well over a hundred thousand rows a person. The station
// health workflow (.github/workflows/station-health.yml, tools/health/report.mjs)
// already holds the last fortnight every fifteen minutes to work out its
// findings; it now also leaves that fortnight here, and the tab reads this
// copy instead. One read of the database serves everybody.
//
//   GET     /api/health-snapshot            {snapshots: {7: {at, readings}, 14: …}, asked, refresh}
//   GET     /api/health-snapshot/<7|14>     the snapshot: gzipped JSON (application/gzip)
//   PUT     /api/health-snapshot/<7|14>     the project's secret key only (the workflow)
//   POST    /api/health-snapshot/refresh    anybody: renew it now, for everybody
//   OPTIONS (any of them)                   the github.io copy's preflight
//
// The readings are public (0006), so reading the snapshot needs no sign-in,
// just as reading the table does not. Writing it takes the secret key, as the
// data archive does (worker/archive.js).
//
// ── Renewing it now ─────────────────────────────────────────────────────────
// The tab's Refresh button asks here, and this starts the station health
// workflow at once (GitHub's workflow_dispatch), which writes a new snapshot
// a minute or two later; the tab watches the status above until it lands.
// One renewal at a time for the whole network: a snapshot under five minutes
// old is fresh enough, and a renewal asked in the last five minutes is the
// one everybody waits for — so pressing it many times, or many people
// pressing it, still reads the database once.
//
// It needs one Worker secret, set by a person (docs/station-health.md):
//
//   GITHUB_DISPATCH_TOKEN  a fine-grained token on cdomotor-g/MegaNet alone,
//                          Actions: read and write.
//
// Without it, POST answers 503 {unconfigured: true} and the tab reads the
// database itself for whoever pressed, as it always did.
//
// Stored in the PHOTOS bucket beside Flood-Net's other working files
// (_meganet/…), overwritten each time: it is a copy, the database and the
// data archive are the record.

import { whoIs } from './photos.js';

const PREFIX = '/api/health-snapshot';
export const SNAPSHOT_DAYS = [7, 14];
const KEY = days => `_meganet/health-snapshot/${days}d.json.gz`;
const ASKED_KEY = '_meganet/health-snapshot/asked.json';
// A fortnight gzipped is two or three MB at December 2026's traffic.
export const MAX_BYTES = 60 * 1048576;
export const FRESH_MS = 5 * 60000;     // a snapshot this young is not renewed
export const ASK_GAP_MS = 5 * 60000;   // one renewal asked in this long
const REPO = 'cdomotor-g/MegaNet';
const WORKFLOW = 'station-health.yml';
export const DISPATCH_URL = `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`;

const OPEN = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
  'Access-Control-Expose-Headers': 'X-Snapshot-At, X-Snapshot-Readings',
  'Access-Control-Max-Age': '86400',
};

export function isHealthSnapshotPath(pathname) {
  return pathname === PREFIX || pathname.startsWith(`${PREFIX}/`);
}

function json(body, status, extra) {
  return new Response(JSON.stringify(body), {
    status, headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, OPEN, extra || {}),
  });
}

const atOf = obj => {
  const t = obj && obj.customMetadata ? Date.parse(obj.customMetadata.at) : NaN;
  return Number.isFinite(t) ? t : null;
};

async function status(env) {
  const out = {};
  for (const d of SNAPSHOT_DAYS) {
    const o = await env.PHOTOS.head(KEY(d));
    out[d] = o ? { at: new Date(atOf(o) || o.uploaded).toISOString(), readings: Number(o.customMetadata && o.customMetadata.readings) || 0, size: o.size } : null;
  }
  const asked = await readAsked(env);
  return { snapshots: out, asked: asked ? new Date(asked).toISOString() : null, refresh: !!(env.GITHUB_DISPATCH_TOKEN) };
}

async function readAsked(env) {
  const o = await env.PHOTOS.get(ASKED_KEY);
  if (!o) return null;
  try { const t = Date.parse((await o.json()).at); return Number.isFinite(t) ? t : null; } catch (_) { return null; }
}

async function getSnapshot(request, env, days) {
  const obj = request.method === 'HEAD' ? await env.PHOTOS.head(KEY(days)) : await env.PHOTOS.get(KEY(days));
  if (!obj) return json({ error: 'no snapshot yet — the station health workflow writes the first one' }, 404);
  const headers = new Headers(Object.assign({
    'Content-Type': 'application/gzip',
    'Content-Length': String(obj.size),
    // A minute: a person flicking between tabs is served from their browser;
    // a renewal shows within the minute.
    'Cache-Control': 'public, max-age=60',
    'X-Snapshot-At': new Date(atOf(obj) || obj.uploaded).toISOString(),
    'X-Snapshot-Readings': String(Number(obj.customMetadata && obj.customMetadata.readings) || 0),
  }, OPEN));
  if (obj.httpEtag) headers.set('ETag', obj.httpEtag);
  return new Response(request.method === 'HEAD' ? null : obj.body, { status: 200, headers });
}

async function putSnapshot(request, env, days) {
  if ((await whoIs(request)) !== 'service') return json({ error: 'the snapshot is written with the project\'s secret key only' }, 401);
  const len = Number(request.headers.get('Content-Length'));
  if (!Number.isFinite(len) || len <= 0) return json({ error: 'a Content-Length is needed' }, 411);
  if (len > MAX_BYTES) return json({ error: `over the ${MAX_BYTES / 1048576} MB limit` }, 413);
  const at = request.headers.get('X-Snapshot-At') || '';
  const readings = request.headers.get('X-Snapshot-Readings') || '';
  if (!Number.isFinite(Date.parse(at))) return json({ error: 'X-Snapshot-At: when the readings were read, as an ISO time' }, 400);
  if (!/^\d{1,9}$/.test(readings)) return json({ error: 'X-Snapshot-Readings: the readings in it, as a number' }, 400);
  // A run that finished late must not put an older fortnight over a newer one.
  const held = await env.PHOTOS.head(KEY(days));
  const heldAt = atOf(held);
  if (heldAt != null && heldAt > Date.parse(at)) return json({ stale: true, last: new Date(heldAt).toISOString() }, 409);
  const obj = await env.PHOTOS.put(KEY(days), request.body, {
    httpMetadata: { contentType: 'application/gzip' },
    customMetadata: { at: new Date(Date.parse(at)).toISOString(), readings },
  });
  if (!obj || obj.size !== len) return json({ error: 'the upload was cut short — send it again' }, 400);
  return json({ days, at: new Date(Date.parse(at)).toISOString(), readings: Number(readings), size: obj.size }, 201);
}

async function refresh(env, fetchImpl, now) {
  const latest = await env.PHOTOS.head(KEY(SNAPSHOT_DAYS[0]));
  const latestAt = atOf(latest);
  if (latestAt != null && now - latestAt < FRESH_MS) {
    return json({ fresh: true, at: new Date(latestAt).toISOString() }, 200);
  }
  const asked = await readAsked(env);
  if (asked != null && now - asked < ASK_GAP_MS && (latestAt == null || latestAt < asked)) {
    return json({ asked: new Date(asked).toISOString(), already: true }, 202);
  }
  if (!env.GITHUB_DISPATCH_TOKEN) return json({ error: 'renewing the snapshot is not set up on this server', unconfigured: true }, 503);
  // Claimed before GitHub is asked, and kept whatever it answers: one ask in
  // ASK_GAP_MS, not one per press while GitHub is refusing or unreachable.
  await env.PHOTOS.put(ASKED_KEY, JSON.stringify({ at: new Date(now).toISOString() }), { httpMetadata: { contentType: 'application/json' } });
  let res;
  try {
    res = await fetchImpl(DISPATCH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(env.GITHUB_DISPATCH_TOKEN).trim()}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'floodnet-worker',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
  } catch (err) {
    return json({ error: 'GitHub could not be reached to start the renewal' }, 502);
  }
  if (res.status !== 204 && !res.ok) return json({ error: `GitHub refused to start the renewal (HTTP ${res.status})` }, 502);
  return json({ asked: new Date(now).toISOString() }, 202);
}

export async function handleHealthSnapshot(request, env, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: OPEN });
  if (!env || !env.PHOTOS) return json({ error: 'the snapshot store is not bound on this server' }, 503);
  const rest = new URL(request.url).pathname.slice(PREFIX.length).replace(/^\/+|\/+$/g, '');
  if (rest === '') {
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'GET only' }, 405, { Allow: 'GET, HEAD, OPTIONS' });
    return json(await status(env), 200);
  }
  if (rest === 'refresh') {
    if (request.method !== 'POST') return json({ error: 'POST only' }, 405, { Allow: 'POST, OPTIONS' });
    return refresh(env, fetchImpl, now);
  }
  const days = Number(rest);
  if (!SNAPSHOT_DAYS.includes(days) || String(days) !== rest) return json({ error: `no such snapshot — ${SNAPSHOT_DAYS.join(' or ')} days` }, 404);
  if (request.method === 'GET' || request.method === 'HEAD') return getSnapshot(request, env, days);
  if (request.method === 'PUT') return putSnapshot(request, env, days);
  return json({ error: 'GET or PUT' }, 405, { Allow: 'GET, HEAD, PUT, OPTIONS' });
}
