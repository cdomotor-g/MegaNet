// The gate signs you into the database too.
//
// MegaNet asked for two identities: Cloudflare Access at the front door, then a
// Supabase email-and-code panel before anything could be edited. They admit the
// same people — `meganet.editor_allow` is `@bom.gov.au` plus the owner, which is
// the Access policy written a second time — so the second ask was friction, not
// security. This route removes the *asking* without touching the *checking*.
//
// Why the checking has to stay: Access protects `floodwarning.net`, not
// `<project>.supabase.co`, and the anon key is committed to a public repo.
// Nothing here loosens a policy. `meganet.is_editor()` still decides every
// write from the token's own claims, and `meganet.actor()` still records which
// person made it — so a save is attributed to the operator, never to this
// Worker. What changes is only where the token comes from: Access already
// proved who this is, so the app stops making them prove it again.
//
// The safety property is structural rather than configured: a session is minted
// only for a request carrying an Access token this file has verified against the
// team's own public keys. An origin Access does not cover — `workers.dev`,
// github.io, a local file — carries no such token, gets 401, and falls back to
// the email-and-code flow that is still there. Turning the gate off does not
// quietly turn this into an open door; it turns it off.
//
// This Worker answers two routes, and they are independent of each other:
//
//   /api/session   the exchange described above — an Access identity in, a
//                  Supabase session out. Needs three secrets; answers 503
//                  without them, and 401 on an origin Access does not cover.
//   /api/db/*      the database and its sign-in, forwarded through this origin
//                  so the browser never names the Supabase host. Needs no
//                  secret and no Access identity, and is what keeps the app
//                  reachable from a network that filters uncategorised
//                  hostnames. See the section above `export default`.
//
// The second exists because of the first's failure mode: the Bureau's web filter
// denied the Access team domain for having no category, and a Supabase project
// ref would fail the same test for the same reason.
//
// See docs/access.md ("Between the layers"), docs/floodwarning-net.md ("The
// Access login host is blocked on the Bureau network") and issue #173.
//
// A third, separate door: /api/v1/* and /api/mcp, the read-only station API and
// MCP server for agents, which live in worker/api.js (docs/agent-api.md).
//
// A fourth: /api/photos/*, the field photos' bytes in Cloudflare R2 rather than
// Supabase Storage — worker/photos.js, docs/field-photos.md ("Where the bytes
// live").
//
// A fifth: /api/briefing, Station Health's Ask Claude on Flood-Net's own
// Anthropic key, for editors and administrators — worker/briefing.js. It asks
// Access who this is the way /api/session does (accessIdentity, below), and
// keeps its day's spend in a Durable Object, BriefingLedger, exported from here
// because a Durable Object class has to be exported by the Worker's main module.
//
// A sixth: /api/archive/*, the data archive in R2 (#243) — every UTC day of
// readings, submissions and receptions, written with the project's secret key
// before the database lets it go; worker/archive.js, db/migrations/0073.
// Beside it, /api/health-snapshot/*: the fortnight of readings the station
// health workflow already reads, kept for the Station Health tab so it need
// not read the database each time it opens; worker/health-snapshot.js.
// And /api/backup/*: the weekly pg_dump of everything the archive does not
// keep, in the PHOTOS bucket (Oceania) under _meganet/backup/; worker/backup.js.
//
// A seventh: /api/report, the 🐞 dialog's Send — a report filed as a GitHub
// issue, emailed, or both, for somebody with no account anywhere; brakes on
// volume rather than a sign-in. worker/report.js, docs/bug-reports.md.
//
// An eighth: /api/cameras/*, the latest picture from each of the councils'
// flood and road cameras in data/council-cameras.json, fetched when somebody
// opens one and kept only in the edge cache — public, read-only, and only the
// addresses in that catalog. worker/cameras.js, docs/council-cameras.md.
//
// A ninth: /api/drive, a drive by road between two points for the Stations
// map's Route on map (#251) — OpenStreetMap's roads through Valhalla on
// FOSSGIS's server, for editors, a request a second at most, and the answer
// kept in the edge cache. worker/drive.js, docs/drive.md.
//
// A tenth: /api/notify/*, the agent API's notify list — an email address in,
// double opt-in, and an email to each confirmed address when
// docs/api-changelog.json gains an entry. Anybody may sign up, from
// Flood-Net's own pages, a few a minute; the list is kept in the PHOTOS bucket
// under _meganet/. worker/notify.js, docs/agent-api.md ("Changes").
//
// An eleventh: /api/rain-ahead, one weather model's rain a day for the coming week
// at the squares Station Health's stations stand in, for its 🌧 Rain ahead card
// — ECMWF's open data through Open-Meteo, public, read-only, kept in the edge
// cache for hours, and never the Bureau's own forecasts (whose terms do not
// allow publishing them here). worker/rain-ahead.js, docs/station-health.md.
//
// A twelfth: /api/sort/v1/*, SoRT's forum sessions — a small file store for
// the SoRT scope builder at cdomotor-g.github.io, behind one shared forum
// passphrase, the files in the PHOTOS bucket under _meganet/sort/. Not part of
// the agent API. worker/sort.js, docs/sort-store.md.
//
// A thirteenth: /api/canopy/<quadkey>.tif, how tall the trees are for the 3-D
// view and the twin (#278) — Meta and WRI's canopy height files passed through
// from their S3 bucket, which refuses cross-site reads: public, read-only, one
// fixed folder, a 10-digit quadkey and a single byte range the only caller
// input. worker/canopy.js, docs/ground-cover-sources.md.
//
// A fourteenth: /api/ground/*, map tiles of what stands on the ground (the
// State's LiDAR building outlines first), kept in the PHOTOS bucket under
// _ground/ — read by anybody, written by the build tool with the project's
// secret key only. worker/ground.js, docs/ground-cover-sources.md.
//
// A fifteenth: /api/qld-gauges?sites=…, the latest river height at the
// State's stream gauges for the State river gauges map layer and the station
// card (#295) — passed on from the State's Water Monitoring Information Portal,
// which sends no CORS header: public, read-only, one fixed call, only a list of
// gauge numbers from the caller. worker/qld-gauges.js.
//
// A sixteenth: /api/upload/v1/*, field photos sent in by other apps and
// contractors, each with a key of its own minted on the Admin tab — a write
// route, outside the read-only agent API and sharing nothing with it. It
// stores the bytes in an inbox in the PHOTOS bucket and the field photo sync
// files them (PHOTO_SOURCE=api). worker/upload.js, db/migrations/0127,
// docs/agent-api.md ("Sending field photos").
//
// A seventeenth: /api/maint/v1/* and /api/maint/mcp, the maintainer API — a
// key per contractor, minted on the Admin tab for the stations it maintains:
// their inspection history, maintenance records and field photos to read, and
// (when the key may write) inspections and maintenance records to send in.
// Outside the read-only agent API and sharing nothing with it; the database
// decides what each key may see and change. worker/maint.js,
// db/migrations/0129, docs/agent-api.md ("The maintainer API").
//
// An eighteenth: /api/term/*, a terminal on a base station from the Base
// Stations tab — an administrator's Supabase session asks for one, the
// database queues terminal.open for the Pi (admin_base_station_command, 0132),
// and one Durable Object per session carries keys to the Pi and its screen back
// to the page. Works only where the Pi's owner turned remote.terminal on at the
// Pi; what opens is the Pi's own login. worker/terminal.js,
// docs/base-stations.md ("A terminal").
//
// And one that is not a door at all: scheduled() below, every minute
// (wrangler.toml's [triggers]), sends the administrators' notifications —
// worker/push.js, db/migrations/0066_push_notifications.sql — and every
// fifteenth minute the notify list's confirmations and notices
// (worker/notify.js), and every fifth minute starts the station health
// workflow when GitHub's schedule has let its snapshot go stale
// (worker/health-snapshot.js keepFresh). Nothing a request carries reaches it.

import { isApiPath, handleApi, PUBLISHABLE_KEY } from './api.js';
import { isPhotoPath, handlePhotos } from './photos.js';
import { isArchivePath, handleArchive } from './archive.js';
import { isBackupPath, handleBackup } from './backup.js';
import { isHealthSnapshotPath, handleHealthSnapshot, keepFreshDue, keepFresh } from './health-snapshot.js';
import { isBriefingPath, handleBriefing } from './briefing.js';
import { isReportPath, handleReport } from './report.js';
import { isCameraPath, handleCameras } from './cameras.js';
import { isDrivePath, handleDrive } from './drive.js';
import { isNotifyPath, handleNotify, notifyDue, runNotify } from './notify.js';
import { isRainAheadPath, handleRainAhead } from './rain-ahead.js';
import { isLightningPath, handleLightning } from './lightning.js';
import { isSortPath, handleSort } from './sort.js';
import { isCanopyPath, handleCanopy } from './canopy.js';
import { isGroundPath, handleGround } from './ground.js';
import { isQldGaugesPath, handleQldGauges } from './qld-gauges.js';
import { isUploadPath, handleUpload } from './upload.js';
import { isMaintPath, handleMaint } from './maint.js';
import { isTermPath, handleTerminal } from './terminal.js';
import { runPush } from './push.js';
import { withStandby, replayJournal } from './standby.js';

export { BriefingLedger } from './briefing.js';
export { TerminalRelay } from './terminal.js';

// Already public in core.js — the project ref is in the committed client config,
// so keeping it here costs nothing and saves a binding the operator would have
// to set. The *secret* key is a binding, and never leaves this file's scope.
const SUPABASE_URL = 'https://jjprlritvhdqpvphfrnu.supabase.co';

// Access rotates its signing keys, so the key set is fetched rather than pinned
// — but not per request. A minted session lasts an hour; refetching the set
// every few minutes is already far more often than the keys move.
const JWKS_TTL_MS = 5 * 60 * 1000;

// Clocks disagree. A minute either way is the same allowance auth.js makes for
// its own token expiry, and is small enough that an expired token stays expired.
const CLOCK_SKEW_S = 60;

let jwksCache = null;    // { url, at, keys }

function b64urlToBytes(s) {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlToJson(s) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

async function fetchJwks(teamDomain) {
  const url = `https://${teamDomain}/cdn-cgi/access/certs`;
  if (jwksCache && jwksCache.url === url && Date.now() - jwksCache.at < JWKS_TTL_MS) {
    return jwksCache.keys;
  }
  const res = await fetch(url, { cf: { cacheTtl: 300 } });
  if (!res.ok) throw new Error(`Access key set: HTTP ${res.status}`);
  const body = await res.json();
  const keys = Array.isArray(body && body.keys) ? body.keys : [];
  if (!keys.length) throw new Error('Access key set held no keys');
  jwksCache = { url, at: Date.now(), keys };
  return keys;
}

// Verify an Access token and return its claims, or throw with a reason.
//
// Exported so `test/gate-session.mjs` can hand it a key set it generated and
// assert the refusals — a signature that does not check out, a token minted for
// a different Access application, an expired one, and `alg: none`. Every one of
// those is a way in if this function is wrong, and none of them is visible from
// the outside once it is deployed.
export async function verifyAccessJwt(token, { keys, aud, issuer, now = Date.now() }) {
  if (typeof token !== 'string' || token.split('.').length !== 3) {
    throw new Error('not a JWT');
  }
  const [rawHeader, rawPayload, rawSig] = token.split('.');
  const header = b64urlToJson(rawHeader);

  // `none` is the classic way in, and an attacker picks the algorithm — so this
  // is an allow-list of one rather than a check for the bad case.
  if (header.alg !== 'RS256') throw new Error(`unexpected alg ${header.alg}`);

  const jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) throw new Error('no Access key matches this token');

  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const signed = new TextEncoder().encode(`${rawHeader}.${rawPayload}`);
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64urlToBytes(rawSig), signed);
  if (!ok) throw new Error('signature does not check out');

  const claims = b64urlToJson(rawPayload);
  const nowS = Math.floor(now / 1000);

  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S < nowS) {
    throw new Error('token has expired');
  }
  if (typeof claims.nbf === 'number' && claims.nbf - CLOCK_SKEW_S > nowS) {
    throw new Error('token is not valid yet');
  }
  // Without this an Access token for *any* application on the same team would
  // open this one. The AUD tag is what makes it this application's token.
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud || !auds.includes(aud)) throw new Error('token is for another application');

  if (issuer && claims.iss !== issuer) throw new Error('token is from another team');
  if (!claims.email) throw new Error('token carries no email');

  return claims;
}

function accessTokenFrom(request) {
  const header = request.headers.get('Cf-Access-Jwt-Assertion');
  if (header) return header;
  // The header is what Access sends to an origin; the cookie is what it leaves
  // in the browser. Reading both means this still works if the request reaches
  // the Worker by a route that only carries one of them.
  const cookie = request.headers.get('Cookie') || '';
  const m = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(cookie);
  return m ? m[1] : null;
}

// Who Cloudflare Access says is at the door: `{claims}`, verified, or `{status,
// error}` saying why not. The session exchange below and the briefing route
// (worker/briefing.js) both ask this, so the two doors check the same thing the
// same way; the caller has already made sure ACCESS_TEAM_DOMAIN and ACCESS_AUD
// are set.
async function accessIdentity(request, env) {
  const token = accessTokenFrom(request);
  if (!token) {
    // The ordinary answer for an origin Access does not cover. The app reads
    // this as "no gate here" and falls back to the email-and-code panel.
    return { status: 401, error: 'no Cloudflare Access identity on this request' };
  }
  try {
    const keys = await fetchJwks(env.ACCESS_TEAM_DOMAIN);
    const claims = await verifyAccessJwt(token, {
      keys,
      aud: env.ACCESS_AUD,
      issuer: `https://${env.ACCESS_TEAM_DOMAIN}`,
    });
    return { claims };
  } catch (err) {
    return { status: 401, error: `Access identity refused: ${err.message}` };
  }
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      // A minted session is per person. A cache anywhere between here and the
      // browser holding one would hand it to the next caller.
      'Cache-Control': 'no-store',
    },
  });
}

async function supabase(path, secret, body) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: {
      apikey: secret,
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch (_) { /* not JSON */ }
  return { ok: res.ok, status: res.status, body: parsed, text };
}

// The exchange: a verified address in, a real GoTrue session out.
//
// Two calls rather than one because GoTrue has no "mint a session for this
// address" admin endpoint. `generate_link` produces the same one-time token the
// email would have carried, and `verify` redeems it here instead of in a
// mailbox. The result is an ordinary session — ordinary refresh token included,
// which is why auth.js needs no new expiry handling.
//
// Deliberately *not* a service-role token handed to the browser: that would
// bypass every RLS policy in the database. This mints a token for the person,
// so `is_editor()` and `actor()` still see the person.
async function mintSession(email, secret) {
  const link = await supabase('admin/generate_link', secret,
                              { type: 'magiclink', email });

  if (!link.ok) {
    const msg = (link.body && (link.body.msg || link.body.message || link.body.error_description))
      || link.text || `HTTP ${link.status}`;
    // meganet.auth_user_gate() refuses to create a user for an address that is
    // not on editor_allow — see 0005_auth.sql. That is the gate admitting
    // somebody the editors list does not, which is a real answer rather than a
    // fault: the app should load read-only, not show an error.
    if (/editor_allow|not authoris|not authoriz|Database error/i.test(msg)) {
      const err = new Error('not on the editors list');
      err.readOnly = true;
      throw err;
    }
    throw new Error(`generate_link: ${msg}`);
  }

  const hashed = link.body && link.body.properties && link.body.properties.hashed_token;
  if (!hashed) throw new Error('generate_link returned no token');

  const session = await supabase('verify', secret,
                                 { type: 'magiclink', token: hashed });
  if (!session.ok || !session.body || !session.body.access_token) {
    const msg = (session.body && (session.body.msg || session.body.message))
      || session.text || `HTTP ${session.status}`;
    throw new Error(`verify: ${msg}`);
  }
  return session.body;
}

// ── The database, reached through this origin (#the-bureau-block) ────────────
//
// The Bureau's web filter denies any hostname its categorisation feed does not
// know, and a Supabase project ref is exactly that kind of hostname: per-tenant,
// linked from nowhere, and never going to be categorised by anybody. That is the
// same property that took floodwarning.net off the Bureau network — there it was
// the Access team domain rather than the database — so it is worth fixing once,
// structurally, rather than per hostname at a service desk.
//
// The fix is to stop the browser naming it. `/api/db/rest/v1/…` is served from
// this origin and forwarded from here, which leaves `floodwarning.net` as the
// only host the app needs for its page, its sign-in and its data.
//
// **Nothing about the checking moves.** The publishable key is still public, RLS
// still decides every read, and `meganet.is_editor()` still decides every write
// from the caller's own token — which still arrives from the browser and is
// still the person's. This is a change of route, not of authority, and the
// difference matters: a proxy that started *adding* authority would be a way
// around every policy in the database.
//
// Two properties keep it from being a proxy somebody else can aim. The upstream
// is this file's own constant and is never read from the request, and the path
// has to name one of three known services — so no request to `/api/db/…` can
// reach a fourth Supabase API, a different host, or a path above a service root.

const DB_PROXY_PREFIX = '/api/db/';

// `db/` at the repo root is a real directory of migrations and is served as
// static assets, which is why this sits under `/api/` rather than `/db/`.
// `realtime/v1` is the fourth: the digital twin's room (twin-presence.js), a
// WebSocket, carried the same way for the same reason.
const DB_PROXY_SERVICES = ['rest/v1', 'auth/v1', 'storage/v1', 'realtime/v1'];

// An allow-list rather than "forward what the browser sent", because what the
// browser sent includes the Access cookie and the Cloudflare identity headers,
// and none of that is Supabase's business. Everything the app actually sends is
// here; `prefer` and `range` are standard PostgREST controls it does not use
// today, included because a silently dropped header is a bad afternoon.
const DB_PROXY_REQUEST_HEADERS = [
  'accept', 'accept-profile', 'apikey', 'authorization',
  'content-profile', 'content-type', 'prefer', 'range', 'x-upsert',
  // A base station's ingest token (docs/ingest-http.md), for the Serial
  // Monitor's cards posting what they hear from a browser on this origin.
  // Forwarding it adds nothing a caller could not do by dialling Supabase
  // directly: it is checked by meganet.ingest_token_id() inside the database,
  // and opens only the ingest RPCs.
  'x-ingest-token',
];

// The handshake headers a WebSocket upgrade needs, forwarded only on one —
// a plain request that carries them is not upgrading anything.
const DB_PROXY_UPGRADE_HEADERS = [
  'upgrade', 'connection', 'sec-websocket-key', 'sec-websocket-version',
  'sec-websocket-protocol', 'sec-websocket-extensions',
];

const DB_PROXY_RESPONSE_HEADERS = [
  'content-type', 'content-range', 'content-location', 'range-unit',
  'preference-applied', 'etag', 'location', 'retry-after', 'www-authenticate',
];

// Map a request path onto its upstream URL, or null if it is not ours to serve.
//
// Exported so test/db-proxy.mjs can assert the refusals. They are worth asserting
// for the same reason the Access ones are: a forwarding rule that is too generous
// breaks nothing visible, it just quietly carries a request it should not have.
export function dbProxyTarget(pathname, search = '') {
  if (typeof pathname !== 'string' || !pathname.startsWith(DB_PROXY_PREFIX)) return null;
  const rest = pathname.slice(DB_PROXY_PREFIX.length);

  // Checked before the service match, not after: `/api/db/rest/v1/../../x`
  // matches `rest/v1` and then leaves it again, and whoever resolves the `..`
  // later — fetch, or the origin — is resolving it outside this check. Escapes
  // are decoded first so `%2e%2e` cannot walk past a comparison against '..'.
  for (const seg of rest.split('/')) {
    let decoded;
    try { decoded = decodeURIComponent(seg); } catch (_) { return null; }
    if (decoded === '..' || decoded === '.' || decoded.includes('/') || decoded.includes('\\')) return null;
  }

  const known = DB_PROXY_SERVICES.some(s => rest === s || rest.startsWith(`${s}/`));
  if (!known) return null;

  return `${SUPABASE_URL}/${rest}${search || ''}`;
}

// Exported for the same reason: what is *not* forwarded is the security property,
// and it is invisible from the outside.
export function dbProxyRequestHeaders(headers, upgrade = false) {
  const out = new Headers();
  for (const name of DB_PROXY_REQUEST_HEADERS) {
    const value = headers.get(name);
    if (value !== null) out.set(name, value);
  }
  if (upgrade) {
    for (const name of DB_PROXY_UPGRADE_HEADERS) {
      const value = headers.get(name);
      if (value !== null) out.set(name, value);
    }
  }
  // Supabase rate-limits some auth endpoints per caller. Every request now
  // arrives from this Worker, so without this one person's retries would spend
  // everybody's allowance — and the address is the one Supabase would have seen
  // anyway if the browser had dialled it directly.
  const ip = headers.get('CF-Connecting-IP');
  if (ip) out.set('X-Forwarded-For', ip);
  return out;
}

// Whether a request is a WebSocket upgrade — the Realtime socket is the one
// caller. Exported for the check.
export function dbProxyIsUpgrade(headers) {
  return (headers.get('upgrade') || '').toLowerCase() === 'websocket';
}

// ── The station list, when it has not changed (304) ──────────────────────────
//
// Every visit asks for the whole station list — about 900 KB over the wire, and
// two seconds of the datastore writing it out — and it changes a few times a
// day. The datastore keeps the list ready-built and notes when it built it
// (stations_doc_cache.built_at, 0069), which anybody may read and which is a
// few bytes. So that note is the list's ETag: read first, before the list, and
// a browser that already holds the list it names (If-None-Match — sent by
// sw.js from the copy it kept) is told 304 Not Modified at once, with no list.
// On a phone on one bar, or a laptop sharing its line with a Teams call, that
// is the difference between half a minute and a moment.
//
// Read before the list and never after it, so an ETag is never newer than the
// list it goes out with: a list built in between goes out under the older tag,
// and the next visit fetches it again — once too often, never once too few.
// Compared here rather than hashed here because the Worker's CPU allowance on
// the Free plan (10 ms) is less than hashing 5 MB takes. When the note cannot be
// read the list goes as it always did, with no ETag.
const STATIONS_DOC_TARGET = `${SUPABASE_URL}/rest/v1/rpc/stations_doc`;
export const STATIONS_DOC_TAG_URL = `${SUPABASE_URL}/rest/v1/stations_doc_cache?select=built_at`;

// The ETag for a built_at row, or null for none.
export function stationsDocTag(rows) {
  const at = Array.isArray(rows) && rows[0] && rows[0].built_at;
  return typeof at === 'string' && /^[0-9T:.+\- ]{10,40}$/.test(at) ? `"sd-${at.replace(/ /g, 'T')}"` : null;
}

// Whether an If-None-Match names this ETag. Weakly: Cloudflare marks an ETag
// weak (W/) when it compresses the body, and a browser sends it back so.
export function etagMatches(ifNoneMatch, etag) {
  if (!ifNoneMatch || !etag) return false;
  const bare = t => t.trim().replace(/^W\//, '');
  return ifNoneMatch.split(',').some(t => bare(t) === bare(etag));
}

async function stationsDocTagFor(request) {
  try {
    const res = await fetch(STATIONS_DOC_TAG_URL, { headers: dbProxyRequestHeaders(request.headers), redirect: 'manual' });
    if (!res.ok) return null;
    return stationsDocTag(await res.json());
  } catch (_) {
    return null;
  }
}

// What every answer from the proxy carries (dbProxy says why).
function dbProxyGuardHeaders(headers) {
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  return headers;
}

async function dbProxy(request, target, signal) {
  // A socket: fetch() completes the upgrade upstream, and the response it
  // hands back — status 101, the socket on it — is returned as it stands,
  // which is how a Worker pairs the browser's socket with the project's.
  // Nothing else of this function applies: there is no body to stream and
  // no headers to pick over on a 101.
  if (dbProxyIsUpgrade(request.headers)) {
    try {
      return await fetch(target, { headers: dbProxyRequestHeaders(request.headers, true) });
    } catch (err) {
      return json({ error: `datastore unreachable: ${err.message}` }, 502);
    }
  }
  const init = {
    method: request.method,
    headers: dbProxyRequestHeaders(request.headers),
    // A 3xx from Supabase is the app's to see and act on, not this Worker's to
    // chase — following it here would put this file's identity on the next hop.
    redirect: 'manual',
  };
  if (signal) init.signal = signal;
  // Streamed rather than buffered, which is what makes an attachment upload not
  // land in the Worker's memory on its way past.
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = request.body;

  // The station list: its ETag first, and nothing more when the browser has it.
  let tag = null;
  if (request.method === 'GET' && target === STATIONS_DOC_TARGET) {
    tag = await stationsDocTagFor(request);
    if (tag && etagMatches(request.headers.get('if-none-match'), tag)) {
      return new Response(null, { status: 304, headers: dbProxyGuardHeaders(new Headers({ ETag: tag })) });
    }
  }

  let res;
  try {
    res = await fetch(target, init);
  } catch (err) {
    // The app already knows how to say the datastore is unreachable. This keeps
    // that answer true when the hop that failed was this one rather than the
    // browser's, instead of surfacing as an unexplained 5xx from its own origin.
    return json({ error: `datastore unreachable: ${err.message}` }, 502);
  }

  const headers = new Headers();
  for (const name of DB_PROXY_RESPONSE_HEADERS) {
    const value = res.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  // Unconditional, and not a copy of what Supabase said. These responses vary by
  // Authorization — a session, a one-time code, one person's RLS-filtered rows —
  // and a cache between here and the browser keyed on the URL alone would hand
  // one caller's answer to the next.
  //
  // Nothing proxied here is ever meant to render as a document on this origin.
  // Storage objects in particular are user-uploaded bytes served from the app's
  // own origin, so an uploaded SVG/HTML must not execute as a page: nosniff stops
  // content-type guessing, and the sandbox CSP strips script/navigation if one is
  // opened directly. These are ignored by fetch(), so the JSON API is unaffected
  // and inline <img> subresource loads still render. Same headers as /api/photos.
  dbProxyGuardHeaders(headers);
  if (tag && res.ok) headers.set('ETag', tag);

  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // The database, routed through this origin so the browser never has to name
    // a hostname the Bureau's filter has not categorised. Checked before the
    // gate's own route because it is the one that carries traffic; it needs no
    // secret and no Access identity, and it must keep working when the gate is
    // switched off, which is the state that made it necessary.
    const target = dbProxyTarget(url.pathname, url.search);
    // With no standby configured this is dbProxy and nothing more; with one, what
    // happens while the database's host is down (worker/standby.js).
    if (target) {
      return withStandby(request, target, env, ctx, {
        direct: (req, signal) => dbProxy(req, target, signal),
        probe: { url: `${SUPABASE_URL}/rest/v1/app_meta?select=key&limit=1`, headers: { apikey: PUBLISHABLE_KEY, 'Accept-Profile': 'meganet' } },
      });
    }

    // The read-only station API and MCP server (worker/api.js): public data,
    // the publishable key only, GET upstream only, rate limited.
    if (isApiPath(url.pathname)) return handleApi(request, env, ctx);

    // The field photos' bytes, in R2 (worker/photos.js). Its own checks: an
    // editor's Supabase token, the project's secret key, or a signed URL.
    if (isPhotoPath(url.pathname)) return handlePhotos(request, env);

    // The data archive, in R2 (worker/archive.js): written with the secret key
    // only, create-only; read by it or an editor.
    if (isArchivePath(url.pathname)) return handleArchive(request, env);

    // The database's weekly cold backup (worker/backup.js): the secret key
    // only, to write and to read; create-only.
    if (isBackupPath(url.pathname)) return handleBackup(request, env);

    // Station Health's shared snapshot (worker/health-snapshot.js): read by
    // anybody, written with the secret key, renewed on request.
    if (isHealthSnapshotPath(url.pathname)) return handleHealthSnapshot(request, env);

    // Ask Claude's model calls on Flood-Net's key (worker/briefing.js): an
    // Access identity and an editor's or administrator's session in, the
    // briefing's one request shape, a ceiling on the day. Not part of the agent
    // API above, which it shares nothing with but two public constants.
    if (isBriefingPath(url.pathname)) return handleBriefing(request, env, ctx, accessIdentity);

    // A terminal on a base station (worker/terminal.js): an administrator's
    // session opens one; the Pi and the page then hold a key each.
    if (isTermPath(url.pathname)) return handleTerminal(request, env, ctx, accessIdentity);

    // The bug reporter's Send (worker/report.js): anybody, from this origin or
    // the github.io copy, a few a minute and DAY_MAX a day.
    if (isReportPath(url.pathname)) return handleReport(request, env);

    // The councils' camera pictures (worker/cameras.js): anybody, only the
    // cameras in the committed catalog, the council asked at most once a
    // minute per location whoever is looking.
    if (isCameraPath(url.pathname)) return handleCameras(request, env, ctx);

    // A drive by road to a station (worker/drive.js): an editor's session, two
    // coordinates, OpenStreetMap's roads through FOSSGIS's router — one
    // request a second at most, whoever is asking.
    if (isDrivePath(url.pathname)) return handleDrive(request, env, ctx);

    // The agent API's notify list (worker/notify.js): sign-ups from
    // Flood-Net's pages, a few a minute; the links in its emails.
    if (isNotifyPath(url.pathname)) return handleNotify(request, env, ctx);

    // The rain one weather model has ahead at Station Health's stations
    // (worker/rain-ahead.js): anybody, squares inside Australia only, the model
    // asked at most once every three hours per answer whoever is looking.
    if (isRainAheadPath(url.pathname)) return handleRainAhead(request, env, ctx);

    // Lightning strikes near a point for the ⚡ Lightning map layer
    // (worker/lightning.js): anybody, inside Australia only, Xweather asked at
    // most once a minute per half-degree square, and not at all until its two
    // secrets are set.
    if (isLightningPath(url.pathname)) return handleLightning(request, env, ctx);

    // SoRT's forum sessions (worker/sort.js): whoever has the forum passphrase,
    // a few files of JSON, each save conditional on the version last read.
    if (isSortPath(url.pathname)) return handleSort(request, env, ctx);

    // The canopy heights (worker/canopy.js): anybody, GET and HEAD only, Meta's
    // one folder, nothing of the caller's passed on but a single byte range.
    if (isCanopyPath(url.pathname)) return handleCanopy(request, env, ctx);

    // Ground-cover map tiles in R2 (worker/ground.js): read by anybody, an
    // empty tile a 204; written with the project's secret key only.
    if (isGroundPath(url.pathname)) return handleGround(request, env);

    // The State's live river heights (worker/qld-gauges.js): anybody, gauge
    // numbers only, one fixed call to the State's portal, kept in the edge cache.
    if (isQldGaugesPath(url.pathname)) return handleQldGauges(request, env, ctx);

    // Field photos from other apps and contractors (worker/upload.js): a
    // photo upload key each, a write route of its own — never worker/api.js.
    if (isUploadPath(url.pathname)) return handleUpload(request, env, ctx);

    // The maintainer API (worker/maint.js): a maintainer key each, scoped to
    // its stations by the database — never worker/api.js.
    if (isMaintPath(url.pathname)) return handleMaint(request, env, ctx);

    // Everything else is a static asset, and assets are served before this runs.
    // A request that gets here for any other path is a path that does not exist.
    if (url.pathname !== '/api/session') {
      return new Response('Not found', { status: 404 });
    }
    if (request.method !== 'POST') {
      return json({ error: 'POST only' }, 405);
    }

    // Named individually so a half-configured Worker says which one is missing
    // rather than failing as if the gate itself were broken.
    for (const name of ['SUPABASE_SECRET_KEY', 'ACCESS_TEAM_DOMAIN', 'ACCESS_AUD']) {
      if (!env[name]) {
        return json({ error: `Worker secret ${name} is not set — see docs/access.md` }, 503);
      }
    }

    const door = await accessIdentity(request, env);
    if (!door.claims) return json({ error: door.error }, door.status);
    const claims = door.claims;

    try {
      const session = await mintSession(claims.email, env.SUPABASE_SECRET_KEY);
      return json({
        access_token:  session.access_token,
        refresh_token: session.refresh_token,
        expires_in:    session.expires_in,
        email:         (session.user && session.user.email) || claims.email,
      }, 200);
    } catch (err) {
      if (err.readOnly) {
        return json({ error: `${claims.email} is not on the editors list`, read_only: true }, 403);
      }
      return json({ error: `could not mint a session: ${err.message}` }, 502);
    }
  },

  // The notifications' sender (worker/push.js): ask the database what is due,
  // send it, report what the push services said. Said in the Worker's log only
  // when something was due or went wrong — a quiet minute says nothing.
  //
  // And on every fifteenth minute (notifyDue), the notify list's run
  // (worker/notify.js): with no RESEND_API_KEY it returns before reading
  // anything; with one, it reads the changelog and the list and sends what is
  // due. Logged as counts only — never an address.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(replayJournal(env, { upstream: SUPABASE_URL, headers: { apikey: PUBLISHABLE_KEY } }).then(out => {
      if (out.waiting) console.log(`[standby] ${JSON.stringify(out)}`);
    }, err => console.log(`[standby] ${(err && err.message) || err}`)));
    ctx.waitUntil(runPush(env).then(out => {
      if (out.error || out.due) console.log(`[push] ${JSON.stringify(out)}`);
    }, err => console.log(`[push] ${(err && err.message) || err}`)));
    if (keepFreshDue(controller && controller.scheduledTime)) {
      ctx.waitUntil(keepFresh(env).then(out => {
        if (out.asked || out.refused || out.unreachable) console.log(`[health] ${JSON.stringify(out)}`);
      }, err => console.log(`[health] ${(err && err.message) || err}`)));
    }
    if (notifyDue(controller && controller.scheduledTime)) {
      ctx.waitUntil(runNotify(env).then(out => {
        if (out.error || out.confirmations || out.notices || out.failed || out.purged) console.log(`[notify] ${JSON.stringify(out)}`);
      }, err => console.log(`[notify] ${(err && err.message) || err}`)));
    }
  },
};
