// worker/api.js — the read-only station API, and the MCP server, for agents.
//
// The owner's ask: "some kind of API or MCP so people can point their agents at
// our database in readonly mode to extract station level information" — useful
// for drafting assessment reports but not only for that — "with some throttling
// if possible to avoid ddos type lock ups". Two doors onto one set of handlers:
//
//   /api/v1/…   plain JSON over GET: curl, scripts, a spreadsheet, and any
//               function-calling agent (ChatGPT Actions, Gemini…) through the
//               OpenAPI document at /api/v1/openapi.json
//   /api/mcp    a Model Context Protocol server over Streamable HTTP: Claude
//               Code, Claude Desktop / claude.ai, Cursor, VS Code, Gemini CLI,
//               Codex and anything else that speaks MCP
//
// Every MCP tool is a thin adapter over a /api/v1 route, so both doors give the
// same answer, share one cache and one set of limits, and are documented once:
// docs/agent-api.md. AGENTS.md, GEMINI.md, .github/copilot-instructions.md,
// llms.txt and .cursor/rules/floodnet-api.mdc tell agents it exists, and
// test/agent-docs.mjs holds all of them to the numbers written here.
//
// ── Read-only by construction ────────────────────────────────────────────────
// Nothing here can write, and not because a check says so. The only request
// this file ever sends upstream is a GET, to PostgREST, for a relation named in
// READABLE_RELATIONS, carrying the publishable key — the same key, and so the
// same row-level security, as a signed-out visitor to the app. Upstream headers
// are built from constants and never copied from the caller's request, so a
// caller's Authorization header, cookies and Access identity stop here. The API
// can therefore read exactly what `anon` can (docs/access.md, option (a)), and
// what the database withholds from `anon` — reading_raw, the inspection
// records, field photos, app_user, editor_allow, ingest tokens — is not
// reachable through it at any privilege. No RPC is called at all: the one
// read-only RPC anon has, stations_doc(), returns 7.5 MB and is exactly what an
// API per station exists to avoid.
//
// Besides the database it reads public files this site already serves to any
// visitor, through the Worker's static-assets binding (env.ASSETS) and never
// over the network: data/acma-licensing.json, the ACMA register extract the map
// draws (worker/acma.js), and docs/api-changelog.json, this API's own list of
// changes (worker/changelog.js). A GET of a fixed path, nothing from the caller
// in it — so this is still a door onto public data and nothing else. The
// notify list that emails each change (worker/notify.js) is not part of this
// module: it keeps addresses, and this writes nothing.
//
// A station's radio path to the base stations (/stations/{id}/radio-path) is
// worked out here from public rows — the repeaters, base stations and pass
// ranges, and the fade margins the Stations map saved — by the map's own rules,
// in worker/radio-path.js. Nothing is modelled: a hop nobody has saved a
// figure for says so.
//
// ── Throttling ───────────────────────────────────────────────────────────────
// Three rules, per RATE_LIMITS: a per-client minute, a per-client ten-second
// burst, and a per-address ceiling. A client is the caller's address plus the
// optional name it gives in X-FloodNet-Client (or ?client=), so colleagues
// behind one office NAT — or everyone using a hosted connector, which reaches
// us from the provider's addresses — are not one client; the address ceiling
// is what stops one caller minting names to dodge its own limit. Keys are
// hashed before they reach any limiter.
//
// Enforced by Cloudflare's rate limiting binding when wrangler.toml declares it
// ([[ratelimits]], wrangler ≥ 4.36): per Cloudflare location and eventually
// consistent — a brake, not a quota. Without the binding (tests, a local run, a
// deploy by an older wrangler, which drops the section with a warning) a small
// in-isolate sliding window stands in. X-RateLimit-Limiter says which answered.
// The binding runs inside the Worker, so it protects the database and its
// egress, not the Worker's own request allowance: the WAF rule in
// docs/agent-api.md ("For the owner") is what stops a flood before the Worker.
//
// Behind the limiter: every upstream call times out at 10 s, one request may
// make at most LIMITS.upstreamPerRequest of them and at most six at once, list
// sizes and reading windows are capped, and a 200 is cached for 60 s at the
// edge (caches.default, keyed by URL) so a burst of identical questions costs
// the database one answer.
//
// ── Ahead of its database ────────────────────────────────────────────────────
// The Worker deploys on every push; a migration lands when somebody applies
// it. So a route can be live before the relation it reads is, and for that
// while it answers 503 "not available yet", naming the relation and the
// migration (ARRIVES_WITH), rather than a 502 that calls it a bug.

import {
  LICENSING_PATH, MATCH_KHZ, VHF_HIGH_MHZ, REGISTER_URL, acmaRegister, resetAcma, licenceNumbersIn, sitesWithin,
  nearestSite, registerRows, registerCounts, relevantRow, recordedEntry, licenceBase, extractInfo, subsetWords,
  registerSource, siteOut, summaryLines as acmaSummaryLines,
} from './acma.js';
import { CHANGELOG_PATH, readChangelog, resetChangelog } from './changelog.js';
import { sitingAt, inQueensland as sitingInQld } from './siting.js';
import {
  BACKBONE_KM, MAX_REPEATERS, FADE_MODEL, FADE_SAMPLES, FADE_SETTINGS, buildTopology, stationNode, carriersOf, walkRoutes,
  hopDetail, hopBrief, routeStats, compareRoutes, routeOut, summaryLines as radioSummaryLines, modelWords,
  pairKey as radioPairKey, attenuatorRange, NOT_MODELLED,
} from './radio-path.js';

// ── Where things are ─────────────────────────────────────────────────────────

export const API_VERSION = '1.0.0';
export const PUBLIC_ORIGIN = 'https://floodwarning.net';
export const API_PREFIX = '/api/v1';
export const MCP_PATH = '/api/mcp';
export const API_BASE_URL = `${PUBLIC_ORIGIN}${API_PREFIX}`;
export const MCP_URL = `${PUBLIC_ORIGIN}${MCP_PATH}`;
export const OPENAPI_URL = `${API_BASE_URL}/openapi.json`;
export const DOCS_URL = 'https://github.com/cdomotor-g/MegaNet/blob/main/docs/agent-api.md';
export const CLIENT_HEADER = 'X-FloodNet-Client';
// The same header under the name the app had before it was Flood-Net. Still
// read, so an agent set up with it keeps its own allowance; never documented.
export const LEGACY_CLIENT_HEADER = 'X-MegaNet-Client';

// The project and its publishable key — both already public in core.js
// (DB_ORIGIN, DB_ANON_KEY) and worker/index.js; rotate them together. The key
// names the project and authorises nothing: RLS decides what it may read.
export const SUPABASE_REST_URL = 'https://jjprlritvhdqpvphfrnu.supabase.co/rest/v1';
export const PUBLISHABLE_KEY = 'sb_publishable_PV9VjCM8NQeGAJMuwa5TKA_yX9GWacY';
const DB_SCHEMA = 'meganet';

export const DISCLAIMER =
  'Flood-Net is not a flood warning service, and it does not issue warnings, forecasts or public alerts. '
  + 'It is engineering tooling for the radio networks that telemetry travels over — an asset register, a '
  + 'path planner and a fault-finding aid. Nothing here should be read as an official statement about '
  + 'flooding, river conditions or public safety. It is also not an official product of, and is not '
  + 'endorsed by, the Australian Bureau of Meteorology or any other agency. For official Australian flood '
  + 'warnings and river height data, go to the Bureau of Meteorology: http://www.bom.gov.au/australia/flood/';

// ── Limits ───────────────────────────────────────────────────────────────────
// Changing a number here changes what docs/agent-api.md and the agent files
// must say — test/agent-docs.mjs reads these and fails until they agree.

export const RATE_LIMITS = Object.freeze([
  Object.freeze({ name: 'client',  binding: 'API_RATE_LIMIT',  limit: 60,  period: 60, per: 'client'  }),
  Object.freeze({ name: 'burst',   binding: 'API_BURST_LIMIT', limit: 20,  period: 10, per: 'client'  }),
  Object.freeze({ name: 'address', binding: 'API_IP_LIMIT',    limit: 240, period: 60, per: 'address' }),
]);

export const LIMITS = Object.freeze({
  listDefault: 25,
  listMax: 100,
  offsetMax: 10000,
  radiusDefaultKm: 25,
  radiusMaxKm: 250,
  candidateMax: 5000,          // rows a filtered search may consider before paging
  qMinLength: 2,
  qMaxLength: 100,
  readingsDefault: 1000,
  readingsMax: 5000,
  latestDefault: 100,          // stations per page of /readings/latest — an agent's context, not the database, is the limit
  latestMax: 1000,             // …and "every gauge in one call" while no more than this many report
  heardDefault: 500,           // readings per page of /readings/heard
  heardMax: 2000,
  heardWindowHours: 6,         // arrival time one call reads: about 6,000 readings in November 2026, off the arrival-order index
  heardSinceMaxDays: 7,        // how far back "since" may start — the raw window /stations/{id}/readings allows
  heardSinceDefaultMin: 15,
  heardCopyLookbackMin: 15,    // a later copy is looked for on readings that first arrived up to this long before "since"
  heardSettleSeconds: 10,      // a call stops this short of now, so a reading still being stored is not stepped over
  heardUpstreamPages: 8,
  // A station's receptions (/stations/{id}/receptions, 0116): every base
  // station's copies, read by heard_at off reception_heard_idx and filtered by
  // address in the database — reception has no address index — so a call's
  // window is what it costs: ~3,000 rows an hour in November 2026.
  receptionsDefault: 500,
  receptionsMax: 2000,
  receptionsDefaultHours: 1,     // since, when not given: an hour back from until (or now)
  receptionsWindowHours: 6,      // the most one call reads
  receptionsSinceMaxDays: 3,     // meganet.reception_public's own horizon
  receptionsAtSeconds: 10,       // at=: a reading's copies, this either side of it (alert_copy_window_s is 8)
  receptionsCarrierHz: 30,       // 0077's carrier tolerance
  receptionsWindowsMax: 40,      // a repeater's pass-range windows looked for in one call
  latestAddressMax: 15000,     // addresses one whole-network read of reading_latest takes (6,738 in October 2026)
  idsPerRead: 100,             // ids in one `in.(…)` list: a longer URL is one a proxy on the way may refuse
  windowMaxDays: Object.freeze({ raw: 7, hourly: 31, daily: 731 }),
  windowDefaultDays: Object.freeze({ raw: 1, hourly: 7, daily: 90 }),
  upstreamTimeoutMs: 10000,
  upstreamPerRequest: 32,
  upstreamParallel: 6,
  upstreamPageRows: 1000,      // Supabase's default max-rows; paging never trusts it
  responseMaxBytes: 2000000,
  cacheSeconds: 60,
  vocabularySeconds: 3600,
  mcpBodyMaxBytes: 65536,
  mcpBatchMax: 10,
  // The ACMA register around a station or a point (worker/acma.js). 500 m by
  // default: tools/acma_fetch.py's own radius for matching a repeater to its
  // licence, which holds every licence already recorded against one (the
  // farthest 457 m, at a site whose precision is Unknown) and is five times
  // the coarsest precision a site states (Within 100 metres). Up to 5 km for a
  // look round a hill — 149 licences at most, anywhere in the network.
  acmaRadiusDefaultM: 500,
  acmaRadiusMaxM: 5000,
  acmaFreqsMax: 8,
  acmaRowsMax: 300,
  // The repeaters that relay a station, listed with their licences: the
  // nearest few within this — beyond it a pass range covering the address is
  // usually another region using the same one.
  relayKmMax: 150,
  relayListMax: 5,
  // A station's radio path to the base stations (worker/radio-path.js). Its
  // first hops are relayed_by's — the nearest relayListMax within relayKmMax —
  // and on from each the Stations map's backbone: a hop within its Max TX
  // distance, at most radioRepeatersMax repeaters a route (delay-plan.js's
  // maxHops), and radioBeyondShortest past the fewest that reach a base from
  // that first repeater. On the network of November 2026, 975 stations reach
  // a base through one repeater, 44 need two, 11 three and 3 four — while a
  // cluster round the Tweed makes over 2,000 routes within four repeaters, the
  // same dozen stations in every order, and a Worker's CPU is counted in
  // milliseconds. Shortest first, radioRoutesMax at most, over at most
  // radioNodesMax stations (the margins for those are one read);
  // radioRoutesListed listed per first repeater (one in the dossier).
  radioBackboneKm: BACKBONE_KM,
  radioRepeatersMax: MAX_REPEATERS,
  radioBeyondShortest: 1,
  radioRoutesMax: 1000,
  radioNodesMax: 100,
  radioRoutesListed: 3,
  // The repeaters, bases and pass ranges change when an editor changes them:
  // held this long in an isolate, so a busy minute reads them once.
  radioTopologySeconds: 300,
  // Attenuator tests listed from the station's site visits.
  radioMeasuredVisits: 5,
});

// What may be read. Every relation here is granted to `anon` by a migration and
// listed in db/README.md as public; the list is the only way a relation name
// reaches the upstream URL, including as an embedded resource in `select`.
export const READABLE_RELATIONS = Object.freeze(new Set([
  'station', 'station_json', 'sensor', 'repeater', 'pass_range',
  'sls_location', 'sls_doc',
  'station_flood_class', 'station_crossing', 'station_gauge_survey', 'station_benchmark_public',
  'station_bureau_listing', 'station_flood_effect', 'station_aep_level', 'station_frequency',
  'catchment', 'hub', 'radio_network', 'rm_system',
  'crossing_type', 'gauge_datum', 'bureau_index',
  'station_health',
  'reading', 'reading_hourly', 'reading_daily', 'reading_latest',
  'inspection_chart_visit', 'inspection_chart_power', 'inspection_chart_radio',
  'inspection_chart_gas', 'inspection_chart_water_level', 'inspection_chart_data',
  'inspection_chart_fade_margin',
  'link_fade_margin', 'app_meta',
  'health_finding', 'health_refresh',
  'health_card', 'health_card_run',
  'base_station_name',
  'reception_public', 'repeater_carrier_public',
]));

// Relations on that list that a migration still to be applied to the live
// database creates, with what to use until it is. Asked for one the database
// does not have, PostgREST answers 404; Upstream.select turns that into a 503
// naming the relation and the migration — a fact about the database, which
// retrying in a minute will not change — where any other relation's 404 stays
// the 502 it is: a query this file built wrong. An entry can go once its
// migration is live; leaving it costs nothing.
const ARRIVES_WITH = Object.freeze({
  reading_latest: Object.freeze({ migration: 'db/migrations/0057_reading_latest.sql',
    meanwhile: 'one station\'s own readings are at GET /api/v1/stations/{id}/readings' }),
  health_card: Object.freeze({ migration: 'db/migrations/0085_health_cards.sql',
    meanwhile: 'the stations silent now are at GET /api/v1/health/silent' }),
  health_card_run: Object.freeze({ migration: 'db/migrations/0085_health_cards.sql',
    meanwhile: 'the stations silent now are at GET /api/v1/health/silent' }),
  reception_public: Object.freeze({ migration: 'db/migrations/0116_receptions_public.sql',
    meanwhile: 'a station\'s raw readings, each with its dup_count and copy_paths, are at GET /api/v1/stations/{id}/readings?resolution=raw' }),
  repeater_carrier_public: Object.freeze({ migration: 'db/migrations/0116_receptions_public.sql',
    meanwhile: 'a station\'s raw readings, each with its dup_count and copy_paths, are at GET /api/v1/stations/{id}/readings?resolution=raw' }),
  station_benchmark_public: Object.freeze({ migration: 'db/migrations/0102_benchmarks_public.sql',
    meanwhile: 'the station\'s gauge zero and its datum are at GET /api/v1/stations/{id}/flood-levels' }),
});

const UNREACHABLE_HINT =
  'Flood-Net\'s database is a Supabase Pro project, which does not pause, so this is an outage, '
  + 'maintenance, or a fault between the database and this server. Try again in a few minutes, and if it '
  + 'persists, raise an issue at https://github.com/cdomotor-g/MegaNet/issues.';

// ── Small helpers ────────────────────────────────────────────────────────────

export class ApiError extends Error {
  constructor(status, error, detail, extra) {
    super(detail || error);
    this.status = status;
    this.error = error;
    this.detail = detail;
    this.extra = extra || null;
  }
}

const bad = (detail, extra) => new ApiError(400, 'bad request', detail, extra);

// A relation the database does not have yet (ARRIVES_WITH). retry: false, so
// neither the Retry-After header nor a tool error suggests trying again soon.
function notYetThere(relation) {
  const a = ARRIVES_WITH[relation];
  const err = new ApiError(503, 'not available yet',
    `This answer is read from meganet.${relation}, which Flood-Net's database does not have yet: it arrives with `
    + `${a.migration}, and that migration has not been applied. Nothing here needs to change for it to start `
    + `working once it is. Until then, ${a.meanwhile}.`,
    { missing_relation: `meganet.${relation}`, migration: a.migration });
  err.retry = false;
  return err;
}

const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const round = (x, d = 2) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
const nonEmpty = a => Array.isArray(a) && a.length > 0;
const uniq = a => [...new Set(a)];

function stripNulls(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
  const out = {};
  for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined) out[k] = v;
  return out;
}

// Newest first by a date-ish field; undated last; stable otherwise. The card's
// rule (flood-stages.js), restated so the API and the app agree on "current".
function newestFirst(rows, field) {
  return (rows || []).map((r, i) => ({ r, i })).sort((a, b) => {
    const x = a.r[field] || '', y = b.r[field] || '';
    if (x !== y) return x ? (y ? (x < y ? 1 : -1) : -1) : 1;
    return a.i - b.i;
  }).map(o => o.r);
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2
          + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function bearingDeg(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const y = Math.sin((lon2 - lon1) * rad) * Math.cos(lat2 * rad);
  const x = Math.cos(lat1 * rad) * Math.sin(lat2 * rad)
          - Math.sin(lat1 * rad) * Math.cos(lat2 * rad) * Math.cos((lon2 - lon1) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const compass = deg => COMPASS[Math.round(deg / 22.5) % 16];

function flattenAlertIds(alertIds) {
  const out = [];
  for (const v of Object.values(alertIds || {})) {
    for (const x of [].concat(v)) if (Number.isInteger(num(x))) out.push(num(x));
  }
  return uniq(out);
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ── PostgREST query building ─────────────────────────────────────────────────
// Values that reach a logic tree (`or=(…)`) are double-quoted, so a comma, a
// full stop or a bracket in a station name stays part of the value. Free text
// has its quotes, backslashes and wildcards removed before it gets here.

const pgQuote = v => `"${String(v).replace(/["\\]/g, '')}"`;
const pgArray = items => `{${items.map(pgQuote).join(',')}}`;
const pgList = items => `(${items.map(pgQuote).join(',')})`;

function buildQuery(pairs) {
  return pairs
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');
}

// One logic parameter for any number of OR-groups, ANDed together — one `or=`
// for one group, `and=(or(…),or(…))` for several — so nothing depends on how
// PostgREST treats a repeated `or` key.
function logicPair(groups) {
  const gs = groups.filter(g => g && g.length);
  if (!gs.length) return null;
  if (gs.length === 1) return ['or', `(${gs[0].join(',')})`];
  return ['and', `(${gs.map(g => `or(${g.join(',')})`).join(',')})`];
}

function assertReadable(relation, pairs) {
  if (!READABLE_RELATIONS.has(relation)) {
    throw new ApiError(500, 'internal error', `refusing to read ${relation}: it is not on the public read list`);
  }
  for (const [k, v] of pairs) {
    if (k !== 'select') continue;
    for (const m of String(v).matchAll(/([A-Za-z_][A-Za-z0-9_]*)(?:![A-Za-z_]+)?\(/g)) {
      if (!READABLE_RELATIONS.has(m[1])) {
        throw new ApiError(500, 'internal error', `refusing to embed ${m[1]}: it is not on the public read list`);
      }
    }
  }
}

function contentRangeTotal(header) {
  const m = /\/(\d+)\s*$/.exec(header || '');
  return m ? Number(m[1]) : null;
}

// ── The one way upstream ─────────────────────────────────────────────────────

class Upstream {
  constructor(rc) {
    this.rc = rc;
    this.calls = 0;
    this.active = 0;
    this.waiting = [];
  }

  async slot() {
    if (this.active >= LIMITS.upstreamParallel) await new Promise(resolve => this.waiting.push(resolve));
    this.active++;
  }

  release() {
    this.active--;
    const next = this.waiting.shift();
    if (next) next();
  }

  // GET one relation. `count` asks PostgREST for the exact total (Content-Range);
  // `ttl` caches the upstream answer at the edge for that many seconds — used
  // for the vocabularies, which change with a migration, not with a station.
  async select(relation, pairs, { count = false, ttl = 0 } = {}) {
    assertReadable(relation, pairs);
    if (this.calls >= LIMITS.upstreamPerRequest) {
      throw new ApiError(503, 'request too broad',
        `Answering this needed more than ${LIMITS.upstreamPerRequest} database reads. Narrow the request.`);
    }
    this.calls++;
    const url = `${SUPABASE_REST_URL}/${relation}?${buildQuery(pairs)}`;
    const cache = ttl > 0 ? this.rc.cache : null;
    if (cache) {
      try {
        const hit = await cache.match(url);
        if (hit) return { rows: JSON.parse(await hit.text()), total: contentRangeTotal(hit.headers.get('Content-Range')) };
      } catch (_) { /* a cache that cannot answer is a miss */ }
    }

    const headers = {
      apikey: PUBLISHABLE_KEY,
      'Accept-Profile': DB_SCHEMA,
      Accept: 'application/json',
    };
    if (count) headers.Prefer = 'count=exact';

    await this.slot();
    let res, text;
    try {
      res = await globalThis.fetch(url, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(LIMITS.upstreamTimeoutMs),
      });
      text = await res.text();
    } catch (err) {
      const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new ApiError(timedOut ? 504 : 502, timedOut ? 'database timeout' : 'database unreachable',
        `${timedOut ? `The database did not answer within ${LIMITS.upstreamTimeoutMs / 1000} s.`
                    : `The database could not be reached (${(err && err.message) || err}).`} ${UNREACHABLE_HINT}`);
    } finally {
      this.release();
    }

    const range = res.headers.get('Content-Range');
    // PostgREST answers an offset past the end of a counted result with 416.
    // That is an empty page, not a failure.
    if (res.status === 416) return { rows: [], total: contentRangeTotal(range) };
    if (!res.ok) {
      let body = null;
      try { body = JSON.parse(text); } catch (_) { /* not JSON */ }
      const said = body && (body.message || body.hint)
        ? `${body.message || ''}${body.hint ? ` — ${body.hint}` : ''}${body.code ? ` (${body.code})` : ''}`
        : `HTTP ${res.status}`;
      if (res.status >= 500) {
        throw new ApiError(503, 'database unavailable', `The database answered ${said}. ${UNREACHABLE_HINT}`);
      }
      if (res.status === 404 && ARRIVES_WITH[relation]) throw notYetThere(relation);
      throw new ApiError(502, 'database refused the query',
        `The database refused a query this API built: ${said}. That is a bug in the API or a schema change it `
        + 'has not caught up with — please raise an issue at https://github.com/cdomotor-g/MegaNet/issues.');
    }
    let rows;
    try { rows = JSON.parse(text); } catch (_) { rows = null; }
    if (!Array.isArray(rows)) {
      throw new ApiError(502, 'database answered unexpectedly', `Expected a JSON array from ${relation}. ${UNREACHABLE_HINT}`);
    }
    if (cache) {
      const put = cache.put(url, new Response(text, {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${ttl}`,
          ...(range ? { 'Content-Range': range } : {}),
        },
      }));
      this.rc.waitUntil(put);
    }
    return { rows, total: contentRangeTotal(range) };
  }

  // Every row of a filtered read, a page at a time, trusting the counted total
  // rather than a short page — the server's max-rows is not ours to assume.
  //
  // `parallel`: the first page, then every other page at once — two round
  // trips however many pages, each a page as long as the server's first answer
  // was (its max-rows, if lower than ours). Each trip to the database's region
  // costs more than the read itself does.
  async selectAll(relation, pairs, cap, { ttl = 0, parallel = false } = {}) {
    const rows = [];
    let total = null;
    if (parallel) {
      const first = await this.select(relation, [...pairs, ['limit', LIMITS.upstreamPageRows], ['offset', 0]], { count: true, ttl });
      total = first.total;
      rows.push(...first.rows);
      const stride = first.rows.length;
      if (stride && total != null && total > stride) {
        const offsets = [];
        for (let o = stride; o < Math.min(total, cap); o += stride) offsets.push(o);
        const pages = await Promise.all(offsets.map(o =>
          this.select(relation, [...pairs, ['limit', stride], ['offset', o]], { ttl })));
        pages.forEach(p => rows.push(...p.rows));
      }
      const truncated = rows.length > cap || (total != null && total > Math.min(rows.length, cap));
      return { rows: rows.slice(0, cap), total, truncated };
    }
    for (let page = 0; ; page++) {
      const got = await this.select(relation,
        [...pairs, ['limit', LIMITS.upstreamPageRows], ['offset', rows.length]], { count: page === 0, ttl });
      if (page === 0) total = got.total;
      rows.push(...got.rows);
      if (!got.rows.length) break;
      if (total != null ? rows.length >= total : got.rows.length < LIMITS.upstreamPageRows) break;
      if (rows.length >= cap) break;
    }
    const truncated = rows.length > cap || (total != null && total > Math.min(rows.length, cap));
    return { rows: rows.slice(0, cap), total, truncated };
  }
}

// In-isolate memory for the vocabularies and the SLS gauge list: settled values
// only, never an in-flight promise, because a Worker may not finish I/O on
// behalf of another request.
const MEMO = new Map();
async function memo(key, ttlMs, load) {
  const hit = MEMO.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await load();
  MEMO.set(key, { at: Date.now(), value });
  return value;
}

// For the tests: a fresh isolate, as far as this module's memory goes.
export function resetApiState() {
  MEMO.clear();
  WINDOWS.clear();
  resetAcma();
  resetChangelog();
}

const VOCAB_MS = LIMITS.vocabularySeconds * 1000;
const vocabRead = (rc, relation, select, order = 'ord.asc') => memo(`vocab:${relation}`, VOCAB_MS, async () =>
  (await rc.up.select(relation, [['select', select], ['order', order]], { ttl: LIMITS.vocabularySeconds })).rows);

const catchmentsOf = rc => vocabRead(rc, 'catchment', 'id,name,basin_no,area_sqkm,region,division,division_no,border');
const hubsOf = rc => vocabRead(rc, 'hub', 'id,name,area_sqkm');
const networksOf = rc => vocabRead(rc, 'radio_network', 'id,name,description');
const rmSystemsOf = rc => vocabRead(rc, 'rm_system',
  'id,name,tx_power_w,line_loss_db,supp_loss_db_m,antenna_type,antenna_gain_dbi,antenna_height_m,rx_threshold_dbm');
const crossingTypesOf = rc => vocabRead(rc, 'crossing_type', 'code,label,meaning');
const datumsOf = rc => vocabRead(rc, 'gauge_datum', 'code,label');
const bureauIndexOf = rc => vocabRead(rc, 'bureau_index', 'code,label,title');
// Every Service Level Specification the database holds, one row per state.
// `*`, and a row with no jurisdiction read as Queensland's, so this answers the
// same before 0038 has reached the database (one document, no such column) as
// after it — the Worker deploys on push, the migration when someone applies it.
const slsDocsOf = rc => memo('vocab:sls_doc', VOCAB_MS, async () =>
  bySlsDoc((await rc.up.select('sls_doc', [['select', '*']], { ttl: LIMITS.vocabularySeconds })).rows
    .map(r => ({ ...r, jurisdiction: r.jurisdiction || 'QLD' }))));

const byKey = (rows, key = 'id') => new Map((rows || []).map(r => [r[key], r]));

// A failed read becomes a value rather than a thrown error, so one unavailable
// section cannot sink a dossier that has everything else.
async function settle(p) {
  try { return { ok: true, value: await p }; } catch (err) { return { ok: false, error: err }; }
}

const unavailable = (err, source) => ({
  status: 'unavailable',
  detail: (err && (err.detail || err.message)) || 'The database did not answer.',
  ...(source ? { source } : {}),
});

// ── Station ids, kinds and the compact row ───────────────────────────────────

const STATION_ID_RE = /^[a-z0-9_.-]{1,64}$/;
const RIVER_LOCATION_TYPES = ['Water Level', 'Tide', 'Tide Gauge', 'Reservoir'];

// What sort of station this is, from the station's own record: ALERT addresses
// by kind, the location types the Bureau's sheets gave it, the stream the river
// height list reads it on, and its roles. The same rule filters `type=`, so a
// row always shows the kinds that found it. (ARRO sensor types are listed
// beside it, as telemetry.sensor_types, and are not part of the rule: only 25
// river and 249 rain stations are known by a sensor type alone.)
export function stationKinds(r) {
  const roles = r.roles || [], lt = r.location_types || [], a = r.alert_ids || {};
  const kinds = [];
  if (lt.includes('Rain Gauge') || a.rainfall != null) kinds.push('rain');
  if (lt.some(t => RIVER_LOCATION_TYPES.includes(t)) || a.water_level != null
      || (r.stream != null && r.stream !== '')) kinds.push('river');
  if (roles.includes('repeater')) kinds.push('repeater');
  if (roles.includes('base')) kinds.push('base');
  return kinds;
}

const TYPE_TERMS = {
  rain: [`location_types.cs.${pgArray(['Rain Gauge'])}`, 'alert_ids->rainfall.not.is.null'],
  river: [`location_types.ov.${pgArray(RIVER_LOCATION_TYPES)}`, 'alert_ids->water_level.not.is.null',
          'stream.not.is.null'],
};

const COMPACT_SELECT = [
  'id', 'name', 'station_number', 'lat', 'lon', 'elevation_ahd', 'elevation_source', 'roles',
  'radio_network_ids', 'catchment_ids', 'hub_id', 'basin', 'lga', 'stream', 'awrc_number',
  'location_types', 'alert_ids', 'satcom', 'enabled', 'proposed', 'station_type', 'proposed_year',
  'decommissioned', 'decommissioned_year', 'antenna_height_m',
  'sensor(type,alert_id)', 'station_flood_class(ord)', 'station_aep_level(ord)',
  'station_crossing(ord)', 'station_gauge_survey(ord)', 'station_flood_effect(ord)',
].join(',');

const elevationBasis = (ahd, source) => (ahd == null ? null : (source ? `modelled — ${source}` : 'surveyed'));

// ── The Service Level Specifications ─────────────────────────────────────────
// One per state the network reaches — Queensland's, and the one for New South
// Wales and the ACT (0038) — and each is its own document: a station on the
// border has an entry in each, they can disagree (GOONDIWINDI's major level is
// 9.2 m in one and 8.5 m in the other), and they are given side by side, never
// merged. What each numbers its schedules is here for a database that has not
// said (sls_doc.schedules arrives with 0038).
const SLS_DOCS = {
  QLD: { place: 'Queensland', url: 'https://www.bom.gov.au/qld/flood/brochures/QLD_SLS_current.pdf',
         schedules: { forecast_location: '2', information_location: '3', river_data_location: '4',
                      bureau_owned: '7', bureau_assists: '8', bureau_colocated: '9' } },
  NSW: { place: 'New South Wales and the Australian Capital Territory', url: 'https://www.bom.gov.au/nsw/NSW_SLS_Current.pdf',
         schedules: { forecast_location: '2', information_location: '3a', river_data_location: '4',
                      bureau_owned: '6', bureau_assists: '7', bureau_colocated: '8' } },
};
const SLS_DOC_ORDER = ['QLD', 'NSW'];
const slsDocRank = j => { const i = SLS_DOC_ORDER.indexOf(j || 'QLD'); return i < 0 ? SLS_DOC_ORDER.length : i; };
const bySlsDoc = rows => [...rows].sort((a, b) => slsDocRank(a.jurisdiction) - slsDocRank(b.jurisdiction));

const SLS_ROLES = [
  ['forecast_location', 'forecast location'],
  ['information_location', 'information location'],
  ['river_data_location', 'river data location'],
  ['bureau_owned', 'Bureau-owned'],
  ['bureau_assists', 'Bureau assists'],
  ['bureau_colocated', 'Bureau co-located'],
];

// The entry to quote first where a station has two — the more specific
// statement of service, then Queensland's — the rule sls.js puts first on the
// card, so a compact row and the card agree about which one they mean.
function slsRank(r) {
  const i = SLS_ROLES.findIndex(([k]) => r[k]);
  return (i < 0 ? SLS_ROLES.length : i) * 10 + slsDocRank(r.jurisdiction);
}
const bySlsRank = rows => [...(rows || [])].sort((a, b) => slsRank(a) - slsRank(b));

function compactRow(r, { sls, health, catchments, from } = {}) {
  const sensors = Array.isArray(r.sensor) ? r.sensor : [];
  const out = {
    id: r.id,
    name: r.name,
    station_number: r.station_number || null,
    lat: num(r.lat),
    lon: num(r.lon),
    elevation_ahd_m: num(r.elevation_ahd),
    elevation_source: elevationBasis(num(r.elevation_ahd), r.elevation_source),
    roles: r.roles || [],
    kinds: stationKinds(r),
    catchments: (r.catchment_ids || []).map(id => ({ id, name: (catchments && catchments.get(id)?.name) || null })),
    basin: r.basin || null,
    stream: r.stream || null,
    lga: r.lga || null,
    hub_id: r.hub_id || null,
    radio_network_ids: r.radio_network_ids || [],
    awrc_number: r.awrc_number || null,
    enabled: r.enabled !== false,
    // Only proposed — where a station is meant to go, not yet built or
    // numbered — and what kind it is or is to be, and the year it is proposed
    // for (0039). False, null and null on a station that never was a proposal.
    proposed: r.proposed === true,
    station_type: r.station_type || null,
    proposed_year: num(r.proposed_year),
    // Taken out of service, its readings and record kept, and the year where
    // known (0125). False and null on a station in service.
    decommissioned: r.decommissioned === true,
    decommissioned_year: num(r.decommissioned_year),
    // The antenna's own height above the ground, in metres, where recorded
    // (0125); null where the radio system's height stands in for it.
    antenna_height_m: num(r.antenna_height_m),
    telemetry: {
      alert_ids: r.alert_ids || {},
      sensor_types: uniq(sensors.map(s => s.type).filter(Boolean)),
      satcom: !!(r.satcom && r.satcom.enabled),
      last_seen_at: (health && health.last_seen_at) || null,
      last_reading_at: (health && health.last_reading_at) || null,
    },
    sls: sls ? stripNulls({
      gauge_type: sls.gauge_type, data_type: sls.data_type, priority: sls.priority, owner: sls.owner,
      jurisdiction: sls.jurisdiction || 'QLD',
    }) : null,
    has: {
      flood_classes: nonEmpty(r.station_flood_class),
      aep_levels: nonEmpty(r.station_aep_level),
      crossings: nonEmpty(r.station_crossing),
      gauge_survey: nonEmpty(r.station_gauge_survey),
      flood_effects: nonEmpty(r.station_flood_effect),
      sls: !!sls,
    },
  };
  if (from && out.lat != null && out.lon != null) {
    const b = bearingDeg(from.lat, from.lon, out.lat, out.lon);
    out.distance_km = round(haversineKm(from.lat, from.lon, out.lat, out.lon), 2);
    out.bearing_deg = Math.round(b);
    out.direction = compass(b);
  }
  return out;
}

function normaliseStationId(raw) {
  const id = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!STATION_ID_RE.test(id)) {
    throw bad(`"${String(raw).slice(0, 80)}" is not a station id. Station ids are lowercase slugs such as `
      + '"abergowrie_br_al"; a Bureau station number also works. Find one with GET /api/v1/stations?q=<name or number>.');
  }
  return id;
}

// The station's document (meganet.station_json — live stations only). An id
// that is all digits and names no station is tried as a Bureau number, because
// that is what a report usually has in hand.
async function loadStationDoc(rc, rawId) {
  const id = normaliseStationId(rawId);
  const read = async sid => (await rc.up.select('station_json',
    [['select', 'id,updated_at,doc'], ['id', `eq.${sid}`]])).rows[0] || null;
  const row = await read(id);
  if (row) return { id: row.id, updated_at: row.updated_at, doc: row.doc || {}, resolved_from: null };

  if (/^\d{1,7}$/.test(id)) {
    const stripped = id.replace(/^0+/, '') || '0';
    const { rows: hits } = await rc.up.select('station', [
      ['select', 'id,name'], ['deleted_at', 'is.null'], ['station_number', `eq.${stripped}`], ['limit', 10]]);
    if (hits.length === 1) {
      const again = await read(hits[0].id);
      if (again) return { id: again.id, updated_at: again.updated_at, doc: again.doc || {}, resolved_from: `station number ${id}` };
    }
    if (hits.length > 1) {
      throw new ApiError(404, 'ambiguous station number',
        `${hits.length} live stations carry station number ${stripped}; ask for one of them by id.`,
        { candidates: hits.map(h => ({ id: h.id, name: h.name })) });
    }
  }
  throw stationNotFound(id);
}

const stationNotFound = id => new ApiError(404, 'station not found',
  `No live station has the id "${id}". Station ids are lowercase slugs such as "abergowrie_br_al"; `
  + 'find one with GET /api/v1/stations?q=<name or number>.');

// The same resolution against the station table, for a route that needs only a
// few columns of it rather than the whole document.
async function resolveStationRow(rc, rawId, select) {
  const id = normaliseStationId(rawId);
  const read = async (col, val) => (await rc.up.select('station',
    [['select', select], [col, `eq.${val}`], ['deleted_at', 'is.null'], ['limit', 10]])).rows;
  const rows = await read('id', id);
  if (rows.length) return { row: rows[0], resolved_from: null };
  if (/^\d{1,7}$/.test(id)) {
    const stripped = id.replace(/^0+/, '') || '0';
    const hits = await read('station_number', stripped);
    if (hits.length === 1) return { row: hits[0], resolved_from: `station number ${id}` };
    if (hits.length > 1) {
      throw new ApiError(404, 'ambiguous station number',
        `${hits.length} live stations carry station number ${stripped}; ask for one of them by id.`,
        { candidates: hits.map(h => ({ id: h.id, name: h.name })) });
    }
  }
  throw stationNotFound(id);
}

// ── Parameters ───────────────────────────────────────────────────────────────

function allowParams(params, allowed) {
  for (const k of Object.keys(params)) {
    if (!allowed.includes(k)) {
      throw bad(`Unknown parameter "${k}" for this endpoint.${allowed.length ? ` Accepted: ${allowed.join(', ')}.` : ' It takes none.'}`);
    }
  }
  return params;
}

function cleanText(v, name, max = LIMITS.qMaxLength) {
  if (v === undefined) return undefined;
  const s = String(v).replace(/[\u0000-\u001f"\\*%]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) throw bad(`"${name}" is empty.`);
  if (s.length > max) throw bad(`"${name}" is longer than ${max} characters.`);
  return s;
}

function parseIntParam(v, name, { min, max, dflt, clampMax = false }, notes) {
  if (v === undefined || v === '') return dflt;
  if (!/^-?\d+$/.test(String(v).trim())) throw bad(`"${name}" must be a whole number.`);
  let n = Number(v);
  if (n < min) throw bad(`"${name}" must be at least ${min}.`);
  if (n > max) {
    if (!clampMax) throw bad(`"${name}" must be at most ${max}.`);
    if (notes) notes.push(`${name}=${n} is above the maximum of ${max}; ${max} was used.`);
    n = max;
  }
  return n;
}

function parseFloatParam(v, name, min, max) {
  const n = Number(String(v).trim());
  if (String(v).trim() === '' || !Number.isFinite(n)) throw bad(`"${name}" must be a number.`);
  if (n < min || n > max) throw bad(`"${name}" must be between ${min} and ${max}.`);
  return n;
}

function parseBool(v, name) {
  if (v === undefined) return undefined;
  const s = String(v).trim().toLowerCase();
  if (['true', '1', 'yes'].includes(s)) return true;
  if (['false', '0', 'no'].includes(s)) return false;
  throw bad(`"${name}" must be true or false.`);
}

function parseEnum(v, name, values) {
  if (v === undefined) return undefined;
  const s = String(v).trim().toLowerCase();
  if (!values.includes(s)) throw bad(`"${name}" must be one of: ${values.join(', ')}.`);
  return s;
}

function parseSlug(v, name) {
  if (v === undefined) return undefined;
  const s = String(v).trim().toLowerCase();
  if (!/^[a-z0-9_.-]{1,64}$/.test(s)) throw bad(`"${name}" must be an id such as "brisbane" — see GET /api/v1/networks.`);
  return s;
}

// ── GeoJSON ──────────────────────────────────────────────────────────────────
// "Give me this on a map": format=geojson on a list of stations answers RFC
// 7946 — a FeatureCollection of Point features — which Leaflet, MapLibre,
// QGIS, geojson.io and an agent's own plotting take as it comes. Three rules:
//
//   * [lon, lat]. GeoJSON's order, not near='s and not the rows' reading
//     order; swapped, every station lands in the wrong hemisphere and still
//     draws, so test/agent-api.mjs checks each one against its row.
//   * A feature's properties are the row exactly as the JSON answer gives it,
//     lat and lon included, so the two formats never say different things.
//   * A station with no recorded position cannot be a feature. It is left out
//     and named in omitted_without_position, so a map with fewer pins than
//     `count` says why.
//
// Paging and notes stay as foreign members (RFC 7946 §6.1): next, total and
// the rest mean what they mean in JSON. bbox, when there is a feature, is the
// features' own [west, south, east, north].

export const FORMATS = ['json', 'geojson'];

function featureCollection(answer, key) {
  const { [key]: rows = [], ...rest } = answer;
  const placed = rows.filter(r => r.lat != null && r.lon != null);
  const unplaced = rows.filter(r => r.lat == null || r.lon == null);
  const features = placed.map(r => ({
    type: 'Feature',
    id: r.id,
    geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
    properties: r,
  }));
  const out = { type: 'FeatureCollection' };
  if (placed.length) {
    out.bbox = [Math.min(...placed.map(r => r.lon)), Math.min(...placed.map(r => r.lat)),
      Math.max(...placed.map(r => r.lon)), Math.max(...placed.map(r => r.lat))];
  }
  const { notes, generated_at, ...paging } = rest;
  return {
    ...out,
    ...paging,
    omitted_without_position: { count: unplaced.length, ids: unplaced.map(r => r.id) },
    features,
    notes: [...(notes || []), ...(unplaced.length
      ? [`${unplaced.length} of the ${rows.length} station(s) on this page have no recorded position, so are not features: ${unplaced.map(r => r.id).join(', ')}.`]
      : [])],
    generated_at,
  };
}

const inFormat = (format, answer, key) => (format === 'geojson' ? featureCollection(answer, key) : answer);

// ── GET /api/v1/stations ─────────────────────────────────────────────────────

export const STATION_LIST_PARAMS = ['q', 'near', 'radius_km', 'basin', 'catchment', 'lga', 'hub', 'network',
  'role', 'type', 'manual', 'format', 'limit', 'offset'];

function parseStationFilters(params, notes) {
  const f = {};
  f.q = cleanText(params.q, 'q');
  if (f.q !== undefined && f.q.length < LIMITS.qMinLength && !/^\d+$/.test(f.q)) {
    throw bad(`"q" needs at least ${LIMITS.qMinLength} characters (a number may be shorter).`);
  }
  if (params.near !== undefined) {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(params.near));
    if (!m) throw bad('"near" must be "lat,lon" in decimal degrees, e.g. near=-27.47,153.03.');
    f.near = { lat: parseFloatParam(m[1], 'near latitude', -90, 90), lon: parseFloatParam(m[2], 'near longitude', -180, 180) };
    f.radiusKm = params.radius_km === undefined ? LIMITS.radiusDefaultKm
      : parseFloatParam(params.radius_km, 'radius_km', 0.01, LIMITS.radiusMaxKm);
  } else if (params.radius_km !== undefined) {
    throw bad('"radius_km" only means something with "near=lat,lon".');
  }
  f.basin = cleanText(params.basin, 'basin');
  f.catchment = cleanText(params.catchment, 'catchment');
  f.lga = cleanText(params.lga, 'lga');
  f.hub = parseSlug(params.hub, 'hub');
  f.network = parseSlug(params.network, 'network');
  f.role = parseEnum(params.role, 'role', ['field', 'repeater', 'base']);
  f.type = parseEnum(params.type, 'type', ['rain', 'river', 'repeater', 'base']);
  f.manual = parseBool(params.manual, 'manual');
  f.format = parseEnum(params.format, 'format', FORMATS);
  f.limit = parseIntParam(params.limit, 'limit', { min: 1, max: LIMITS.listMax, dflt: LIMITS.listDefault, clampMax: true }, notes);
  f.offset = parseIntParam(params.offset, 'offset', { min: 0, max: LIMITS.offsetMax, dflt: 0 });
  return f;
}

function resolveCatchments(cats, want) {
  const w = want.toLowerCase().replace(/\s+/g, ' ');
  const exact = cats.filter(c => c.id === w.replace(/ /g, '_') || (c.name || '').toLowerCase() === w);
  if (exact.length) return exact.map(c => c.id);
  return cats.filter(c => (c.name || '').toLowerCase().includes(w)).map(c => c.id);
}

async function qTerms(rc, q) {
  const words = q.split(' ').filter(Boolean).slice(0, 6);
  const ilike = (col, w) => `${col}.ilike.${pgQuote(`*${w}*`)}`;
  const terms = [
    words.length === 1 ? ilike('name', words[0]) : `and(${words.map(w => ilike('name', w)).join(',')})`,
    ilike('id', words.join('_').toLowerCase()),
  ];
  if (words.length === 1) terms.push(ilike('station_number', words[0]), ilike('awrc_number', words[0]));
  const alertIds = new Set();
  if (/^\d{1,7}$/.test(q)) {
    terms.push(`station_number.eq.${pgQuote(q.replace(/^0+/, '') || '0')}`);
    const n = Number(q);
    if (n >= 1 && n <= 65535) {
      const { rows } = await rc.up.select('sensor', [['select', 'station_id'], ['alert_id', `eq.${n}`], ['limit', 100]]);
      for (const r of rows) alertIds.add(r.station_id);
      if (alertIds.size) terms.push(`id.in.${pgList([...alertIds])}`);
    }
  }
  return { terms, alertIds };
}

// How well a row answers q, for ordering a search by relevance: the exact
// identities first, then a name that starts with it, then one that contains it.
// Built once per request: a broad q ranks a couple of thousand candidates.
function qScorer(q, alertIds) {
  const Q = q.toLowerCase();
  const slug = Q.replace(/ /g, '_');
  const words = Q.split(' ');
  const stripped = /^\d+$/.test(q) ? (q.replace(/^0+/, '') || '0') : null;
  const wordStart = new RegExp(`(^|[^a-z0-9])${Q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  return r => {
    if (r.id === Q || r.id === slug) return 100;
    if (stripped && r.station_number === stripped) return 95;
    if (alertIds.has(r.id)) return 90;
    const name = (r.name || '').toLowerCase();
    if (name === Q) return 85;
    if (name.startsWith(Q)) return 70;
    if (wordStart.test(name)) return 60;
    if (name.includes(Q)) return 50;
    if (words.length > 1 && words.every(w => name.includes(w))) return 45;
    if ((r.awrc_number || '').toLowerCase() === Q) return 40;
    return 10;
  };
}

function stationFilterPairs(f) {
  const pairs = [['deleted_at', 'is.null']];
  if (f.catchmentIds) pairs.push(['catchment_ids', `ov.${pgArray(f.catchmentIds)}`]);
  if (f.basin) pairs.push(['basin', `ilike.*${f.basin}*`]);
  if (f.lga) pairs.push(['lga', `ilike.*${f.lga}*`]);
  if (f.hub) pairs.push(['hub_id', `eq.${f.hub}`]);
  if (f.network) pairs.push(['radio_network_ids', `cs.${pgArray([f.network])}`]);
  if (f.role) pairs.push(['roles', `cs.${pgArray([f.role])}`]);
  if (f.type === 'repeater' || f.type === 'base') pairs.push(['roles', `cs.${pgArray([f.type])}`]);
  if (f.near) {
    const dLat = f.radiusKm / 111.32;
    const dLon = f.radiusKm / (111.32 * Math.max(0.01, Math.cos(f.near.lat * Math.PI / 180)));
    pairs.push(['lat', `gte.${round(f.near.lat - dLat, 6)}`], ['lat', `lte.${round(f.near.lat + dLat, 6)}`],
               ['lon', `gte.${round(f.near.lon - dLon, 6)}`], ['lon', `lte.${round(f.near.lon + dLon, 6)}`]);
  }
  return pairs;
}

// The stations the SLS calls Manual (or Automatic), by name, for `manual=`: one
// read of the merged view, just the ids, remembered for ten minutes in the
// isolate and at the edge — the document changes by edition, not by the hour.
// With no other filter this list *is* the answer, and the station table is not
// scanned at all; with one, it is what the candidates are checked against.
const slsStations = (rc, manual) => memo(`sls:${manual ? 'Manual' : 'Automatic'}`, 600000, async () => {
  const { rows } = await rc.up.selectAll('sls_location',
    [['select', 'station_id,station_name'], ['gauge_type', `eq.${manual ? 'Manual' : 'Automatic'}`],
      ['station_id', 'not.is.null'], ['order', 'station_name.asc,station_id.asc']],
    LIMITS.candidateMax, { ttl: 600 });
  const seen = new Set();
  return rows.filter(r => !seen.has(r.station_id) && seen.add(r.station_id)).map(r => r.station_id);
});

// The SLS row, health row and catchment names for one page of stations.
async function decorate(rc, rows, from, notes) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const [sls, health, cats] = await Promise.all([
    // `*` rather than a list, for slsDocsOf's reason: the columns that say
    // whose entry it is arrive with 0038.
    settle(rc.up.select('sls_location', [['select', '*'], ['station_id', `in.${pgList(ids)}`]])),
    settle(rc.up.select('station_health', [['select', 'station_id,online,last_seen_at,last_reading_at'],
      ['station_id', `in.${pgList(ids)}`], ['order', 'last_seen_at.desc.nullslast']])),
    settle(catchmentsOf(rc)),
  ]);
  if (!sls.ok) notes.push('The SLS could not be read just now; "sls" is null on every row.');
  if (!health.ok) notes.push('Station health could not be read just now; last_seen_at is null on every row.');
  const slsBy = new Map(), healthBy = new Map();
  if (sls.ok) for (const r of bySlsRank(sls.value.rows)) if (!slsBy.has(r.station_id)) slsBy.set(r.station_id, r);
  if (health.ok) for (const r of health.value.rows) if (!healthBy.has(r.station_id)) healthBy.set(r.station_id, r);
  const catMap = cats.ok ? byKey(cats.value) : null;
  return rows.map(r => compactRow(r, { sls: slsBy.get(r.id), health: healthBy.get(r.id), catchments: catMap, from }));
}

function pageLink(rc, path, params, offset) {
  const u = new URL(`${rc.origin}${API_PREFIX}${path}`);
  for (const [k, v] of Object.entries(params)) if (k !== 'offset' && v !== undefined) u.searchParams.set(k, v);
  u.searchParams.set('offset', String(offset));
  return u.toString();
}

async function listStations(rc, params, { catchmentIds, path = '/stations' } = {}) {
  const notes = [];
  const f = parseStationFilters(params, notes);
  const echo = stripNulls({
    q: f.q, near: f.near ? `${f.near.lat},${f.near.lon}` : undefined, radius_km: f.near ? f.radiusKm : undefined,
    basin: f.basin, catchment: f.catchment, lga: f.lga, hub: f.hub, network: f.network, role: f.role, type: f.type,
    manual: f.manual, format: f.format, limit: f.limit, offset: f.offset,
  });
  const empty = note => inFormat(f.format, {
    count: 0, total: 0, total_exact: true, limit: f.limit, offset: f.offset, next: null,
    query: echo, stations: [], notes: [...notes, note], generated_at: new Date().toISOString(),
  }, 'stations');

  if (catchmentIds) {
    f.catchmentIds = catchmentIds;
  } else if (f.catchment) {
    f.catchmentIds = resolveCatchments(await catchmentsOf(rc), f.catchment);
    if (!f.catchmentIds.length) return empty(`No catchment matches "${f.catchment}"; GET /api/v1/catchments lists them.`);
  }

  const pairs = stationFilterPairs(f);
  const groups = [];
  let alertIds = new Set();
  if (f.q) {
    const qt = await qTerms(rc, f.q);
    groups.push(qt.terms);
    alertIds = qt.alertIds;
  }
  if (f.type === 'rain' || f.type === 'river') groups.push(TYPE_TERMS[f.type]);
  const logic = logicPair(groups);
  if (logic) pairs.push(logic);

  let pageRows, total, totalExact = true;
  const refine = !!(f.near || f.q || f.manual !== undefined);
  const manualWord = f.manual ? 'Manual' : 'Automatic';
  const manualNote = `manual=${f.manual} keeps stations the Service Level Specification lists as ${manualWord}; stations the SLS does not list match neither.`;

  if (f.manual !== undefined && pairs.length === 1 && !logic && !f.near) {
    // manual= and nothing else: the SLS's own list, already by name, is the answer.
    const ids = await slsStations(rc, f.manual);
    total = ids.length;
    const page = ids.slice(f.offset, f.offset + f.limit);
    if (page.length) {
      const got = await rc.up.select('station', [['select', COMPACT_SELECT], ['id', `in.${pgList(page)}`]]);
      const byId = byKey(got.rows);
      pageRows = page.map(id => byId.get(id)).filter(Boolean);
    } else {
      pageRows = [];
    }
    notes.push(manualNote);
  } else if (!refine) {
    // Everything pushed down: PostgREST filters, orders, counts and pages.
    const got = await rc.up.select('station',
      [['select', COMPACT_SELECT], ...pairs, ['order', 'name.asc,id.asc'], ['limit', f.limit], ['offset', f.offset]],
      { count: true });
    pageRows = got.rows;
    total = got.total;
  } else {
    // Filter upstream, then rank, measure and page here: relevance for q,
    // great-circle distance for near, and the SLS's own word for manual. Only
    // the columns the ranking reads: this is the one read that can be wide.
    const candCols = f.near ? 'id,lat,lon' : (f.q ? 'id,name,station_number,awrc_number' : 'id,name');
    const cand = await rc.up.selectAll('station',
      [['select', candCols], ...pairs, ['order', 'id.asc']], LIMITS.candidateMax);
    let rows = cand.rows;
    if (cand.truncated) {
      totalExact = false;
      notes.push(`More than ${LIMITS.candidateMax} stations matched before ranking; narrow the search (add q, type, catchment or a smaller radius).`);
    }
    if (f.manual !== undefined) {
      const keep = new Set(await slsStations(rc, f.manual));
      rows = rows.filter(r => keep.has(r.id));
      notes.push(manualNote);
    }
    if (f.near) {
      rows = rows
        .filter(r => num(r.lat) != null && num(r.lon) != null)
        .map(r => ({ r, d: haversineKm(f.near.lat, f.near.lon, num(r.lat), num(r.lon)) }))
        .filter(o => o.d <= f.radiusKm)
        .sort((a, b) => a.d - b.d || (a.r.id < b.r.id ? -1 : 1))
        .map(o => o.r);
    } else {
      // A precomputed key and plain comparisons rather than localeCompare: a
      // broad q ranks a couple of thousand names, and the order should not
      // depend on the runtime's locale.
      const score = f.q ? qScorer(f.q, alertIds) : () => 0;
      rows = rows.map(r => ({ r, s: score(r), k: String(r.name || '').toLowerCase() }))
        .sort((a, b) => b.s - a.s || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0) || (a.r.id < b.r.id ? -1 : 1))
        .map(o => o.r);
    }
    total = rows.length;
    const page = rows.slice(f.offset, f.offset + f.limit);
    if (page.length) {
      const got = await rc.up.select('station', [['select', COMPACT_SELECT], ['id', `in.${pgList(page.map(r => r.id))}`]]);
      const byId = byKey(got.rows);
      pageRows = page.map(r => byId.get(r.id)).filter(Boolean);
    } else {
      pageRows = [];
    }
  }

  const stations = await decorate(rc, pageRows, f.near, notes);
  const nextOffset = f.offset + stations.length;
  const more = total != null ? nextOffset < total : stations.length === f.limit;
  if (f.near) notes.push(`Sorted by great-circle distance from ${f.near.lat},${f.near.lon}; radius ${f.radiusKm} km.`);
  else if (f.q) notes.push('Sorted by relevance to q: exact id, Bureau number and ALERT address first, then name.');
  return inFormat(f.format, {
    count: stations.length,
    total: total ?? null,
    total_exact: totalExact && total != null,
    limit: f.limit,
    offset: f.offset,
    next: stations.length && more ? pageLink(rc, path, echoToParams(echo, params), nextOffset) : null,
    query: echo,
    stations,
    notes,
    generated_at: new Date().toISOString(),
  }, 'stations');
}

function echoToParams(echo, raw) {
  const out = {};
  for (const k of STATION_LIST_PARAMS) if (raw[k] !== undefined) out[k] = raw[k];
  if (echo.limit !== undefined) out.limit = String(echo.limit);
  return out;
}

// ── GET /api/v1/stations/{id} ────────────────────────────────────────────────

// A station's entries, the one to quote first first.
async function slsRowsFor(rc, id) {
  return bySlsRank((await rc.up.select('sls_location', [['select', '*'], ['station_id', `eq.${id}`],
    ['order', 'bureau_number.asc']])).rows);
}

async function healthRowsFor(rc, id) {
  return (await rc.up.select('station_health', [['select',
    'station_key,station_id,online,since,last_seen_at,last_reading_at,minutes_since_seen,minutes_since_reading,last_status,reported_by'],
    ['station_id', `eq.${id}`], ['order', 'last_seen_at.desc.nullslast']])).rows;
}

async function stationDetail(rc, rawId) {
  const st = await loadStationDoc(rc, rawId);
  const [sls, health] = await Promise.all([settle(slsRowsFor(rc, st.id)), settle(healthRowsFor(rc, st.id))]);
  return {
    id: st.id,
    ...(st.resolved_from ? { resolved_from: st.resolved_from } : {}),
    updated_at: st.updated_at,
    station: st.doc,
    sls: sls.ok ? sls.value : unavailable(sls.error),
    health: health.ok ? (health.value[0] || null) : unavailable(health.error),
    links: stationLinks(rc, st.id),
    sources: [
      { relation: 'meganet.station_json', what: 'the station register record (the stations.json fragment)', updated_at: st.updated_at },
      { relation: 'meganet.sls_location', what: 'the Bureau\'s Service Level Specifications — Queensland\'s, and the one for New South Wales and the ACT — each merged per Bureau number' },
      { relation: 'meganet.station_health', what: 'when Flood-Net last heard from the station itself' },
    ],
    generated_at: new Date().toISOString(),
  };
}

function stationLinks(rc, id) {
  const base = `${rc.origin}${API_PREFIX}/stations/${encodeURIComponent(id)}`;
  return {
    station: base,
    dossier: `${base}/dossier`,
    health: `${base}/health`,
    readings: `${base}/readings`,
    flood_levels: `${base}/flood-levels`,
    benchmarks: `${base}/benchmarks`,
    service_level: `${base}/service-level`,
    acma: `${base}/acma`,
    radio_path: `${base}/radio-path`,
    app: `${rc.origin}/?station=${encodeURIComponent(id)}`,
  };
}

// ── Flood levels: the Bureau's classes, the SLS's, AEP levels, one ladder ────
// Two datums, and the caveats are the point. Flood classes, crossing heights
// and flood effects are metres ON THE GAUGE; AEP levels are modelled metres
// AHD. A class is put in AHD only by the gauge zero in force, and only where
// that zero was surveyed in AHD — flood-stages.js's rule, and its reasoning.

const FLOOD_CAVEATS = [
  'Flood classes, crossing heights and flood effects are metres on the station\'s gauge (above its zero), not AHD.',
  'An AHD equivalent is given only where the gauge zero in force was surveyed in AHD (zero + height). A zero on an assumed, State or unknown datum cannot be put on the ground.',
  'AEP levels are modelled water levels in metres AHD from the QLD/NSW AEP level workbooks, at the sheet\'s own point — indicative, not observed. confidence runs 1–9 (data_quality × level_difference); higher is better.',
  'The SLS\'s flood classes are the Service Level Specifications\' own figures — Queensland\'s, and the one for New South Wales and the ACT, each row naming its document. They can differ from the Bureau\'s station lists and from each other; all are given, each with its edition.',
  'Where the NSW document says a gauge reads AHD (gauge_datum), its SLS classes are metres AHD as well as metres on the gauge; where it says Local, they are metres on the gauge only. not_yet_defined lists classes the NSW SES has not set.',
  'Levels from different sources can disagree; say which one a report quotes.',
];

const AEP_LEVELS = [
  { key: 'aep_1_m', label: '1% AEP', one_in: 100 },
  { key: 'aep_0_5_m', label: '0.5% AEP', one_in: 200 },
  { key: 'aep_0_2_m', label: '0.2% AEP', one_in: 500 },
  { key: 'aep_0_066_m', label: '0.066% AEP', one_in: 1500 },
];

function gaugeZeroInForce(surveys) {
  const rows = (surveys || []).filter(r => num(r.gauge_zero_m) != null);
  if (!rows.length) return null;
  const open = newestFirst(rows.filter(r => !r.valid_to), 'valid_from');
  return open[0] || newestFirst(rows, 'valid_to')[0];
}

// The AEP row the card uses: newest sheet, then the most confident.
function pickAepRow(rows) {
  if (!nonEmpty(rows)) return null;
  return rows.map((r, i) => ({ r, i })).sort((a, b) => {
    const x = a.r.as_at || '', y = b.r.as_at || '';
    if (x !== y) return x < y ? 1 : -1;
    const cx = num(a.r.confidence) ?? -1, cy = num(b.r.confidence) ?? -1;
    if (cx !== cy) return cy - cx;
    return a.i - b.i;
  })[0].r;
}

function buildFloodLevels(doc, slsRows, v) {
  const crossingTypes = byKey(v.crossingTypes, 'code');
  const datums = byKey(v.datums, 'code');
  const zero = gaugeZeroInForce(doc.gauge_survey);
  const ahdZero = zero && zero.datum === 'AHD' ? num(zero.gauge_zero_m) : null;
  const toAhd = h => (ahdZero == null || num(h) == null ? null : round(ahdZero + num(h), 3));
  const ctype = code => (code ? { crossing_type_label: crossingTypes.get(code)?.label || null } : {});

  const surveyRows = newestFirst(doc.gauge_survey || [], 'valid_from').map(r => stripNulls({
    ...r, datum_label: r.datum ? (datums.get(r.datum)?.label || null) : null,
  }));
  const gauge_zero = surveyRows.length ? {
    status: 'ok',
    in_force: zero ? stripNulls({ ...zero, datum_label: zero.datum ? (datums.get(zero.datum)?.label || null) : null }) : null,
    history: surveyRows,
    note: ahdZero == null
      ? 'The gauge zero in force is not in AHD, so gauge heights here cannot be converted to AHD.'
      : 'Add the gauge zero (m AHD) to a gauge height to get m AHD.',
  } : { status: 'not recorded', detail: 'No gauge survey (Section 6 of the Bureau\'s river height station lists) is recorded for this station.' };

  const editions = newestFirst(doc.flood_classes || [], 'as_at');
  const cur = editions[0] || null;
  const flood_classes = cur ? {
    status: 'ok',
    unit: 'm on the gauge',
    current: stripNulls({ ...cur, ...ctype(cur.crossing_type) }),
    current_m_ahd: ahdZero == null ? null : stripNulls({
      first_report: toAhd(cur.first_report_m), minor: toAhd(cur.minor_m), crops_grazing: toAhd(cur.crops_grazing_m),
      moderate: toAhd(cur.moderate_m), towns: toAhd(cur.towns_m), major: toAhd(cur.major_m),
      crossing: toAhd(cur.crossing_height_m),
    }),
    earlier_editions: editions.slice(1).map(e => stripNulls({ ...e, ...ctype(e.crossing_type) })),
    source: 'The Bureau\'s Queensland river height station lists, Section 4 (meganet.station_flood_class)',
  } : { status: 'not recorded', detail: 'The Bureau\'s river height station lists give no flood classes for this station.' };

  const slsWith = bySlsRank(slsRows).filter(r => r.class_minor != null || r.class_moderate != null
    || r.class_major != null || nonEmpty(r.classes_undefined));
  const sls_flood_classes = slsWith.length ? {
    status: 'ok',
    unit: 'm on the gauge',
    rows: slsWith.map(r => stripNulls({ jurisdiction: r.jurisdiction || 'QLD', bureau_number: r.bureau_number,
      minor_m: num(r.class_minor), moderate_m: num(r.class_moderate), major_m: num(r.class_major),
      not_yet_defined: nonEmpty(r.classes_undefined) ? r.classes_undefined : null,
      gauge_datum: r.gauge_datum })),
    source: 'The Service Level Specifications (meganet.sls_location); each row\'s document is its jurisdiction, and its edition is in service_level.editions',
  } : { status: 'not recorded', detail: 'No Service Level Specification gives flood classes for this station.' };

  const crossingRows = newestFirst(doc.crossings || [], 'as_at');
  const crossings = crossingRows.length ? {
    status: 'ok',
    unit: 'm on the gauge',
    items: crossingRows.map(c => stripNulls({
      ...c, ...ctype(c.crossing_type),
      meaning: c.crossing_type ? (crossingTypes.get(c.crossing_type)?.meaning || null) : null,
      height_m_ahd: toAhd(c.height_m),
    })),
    source: 'Section 5 of the Bureau\'s river height station lists (meganet.station_crossing)',
  } : { status: 'not recorded', detail: 'No crossings are recorded against this station\'s gauge.' };

  const effectRows = doc.flood_effects || [];
  const latestEffectAt = newestFirst(effectRows, 'as_at')[0]?.as_at || null;
  const currentEffects = effectRows.filter(e => (e.as_at || null) === latestEffectAt);
  const flood_effects = effectRows.length ? {
    status: 'ok',
    unit: 'm on the gauge',
    as_at: latestEffectAt,
    items: currentEffects.map(e => stripNulls({ ...e, height_m_ahd: toAhd(e.height_m) })),
    earlier_rows: effectRows.length - currentEffects.length,
    source: 'Section 9 of the Bureau\'s Queensland flood warning station lists (meganet.station_flood_effect)',
  } : { status: 'not recorded', detail: 'No flood effects (Section 9) are recorded for this station.' };

  const aepRows = doc.aep_levels || [];
  const sel = pickAepRow(aepRows);
  let aep_levels;
  if (sel) {
    const offset = (num(sel.point_lat) != null && num(doc.lat) != null)
      ? round(haversineKm(num(doc.lat), num(doc.lon), num(sel.point_lat), num(sel.point_lon)), 2) : null;
    aep_levels = {
      status: 'ok',
      unit: 'm AHD',
      indicative: true,
      selected: stripNulls({ ...sel }),
      rows: aepRows.map(r => stripNulls({ ...r })),
      point_offset_km: offset,
      note: offset != null && offset > 1
        ? `The sheet puts this station ${offset} km from where Flood-Net does; its levels are for the sheet's point.`
        : 'Modelled at the sheet\'s point for the station.',
      source: `AEP level workbooks (meganet.station_aep_level): ${uniq(aepRows.map(r => r.source).filter(Boolean)).join('; ') || 'source not recorded'}`,
    };
  } else {
    aep_levels = { status: 'not recorded', detail: 'Neither AEP level sheet (QLD, NSW) names this station.' };
  }

  // One ladder in m AHD, lowest first.
  const ladder = [];
  if (cur && ahdZero != null) {
    for (const [key, label] of [['minor_m', 'Minor flood class'], ['moderate_m', 'Moderate flood class'], ['major_m', 'Major flood class']]) {
      if (num(cur[key]) != null) ladder.push({ level: label, m_ahd: toAhd(cur[key]), m_on_gauge: num(cur[key]), source: 'Bureau station lists' });
    }
  }
  if (sel) {
    for (const d of AEP_LEVELS) {
      if (num(sel[d.key]) == null) continue;
      ladder.push({ level: `${d.label} (1 in ${d.one_in})`, m_ahd: num(sel[d.key]),
        m_on_gauge: ahdZero == null ? null : round(num(sel[d.key]) - ahdZero, 3), source: 'AEP sheet (modelled)' });
    }
  }
  ladder.sort((a, b) => a.m_ahd - b.m_ahd);
  let ladderNote = cur && ahdZero == null
    ? 'The flood classes are not on the ladder: the gauge zero in force is not in AHD.'
    : (ladder.length ? 'Flood classes converted with the AHD gauge zero in force; AEP levels as modelled.' : 'Nothing to put on a ladder.');
  // The AEP sheet's ground is at its own point, which may be a bank, a road or
  // a bridge rather than the channel the gauge reads. Say so when the two
  // datums' ground truths are far apart, rather than let the ladder imply
  // they describe the same water surface.
  const ground = sel ? num(sel.ground_m) : null;
  if (ground != null && ahdZero != null && Math.abs(ground - ahdZero) > 10) {
    ladderNote += ` The AEP sheet puts the ground at its point at ${ground} m AHD, ${round(Math.abs(ground - ahdZero), 2)} m `
      + `${ground > ahdZero ? 'above' : 'below'} the gauge zero (${ahdZero} m AHD): its levels may not describe the water at the gauge. Compare the two sets with care.`;
  }

  const anything = [gauge_zero, flood_classes, sls_flood_classes, crossings, flood_effects, aep_levels]
    .some(s => s.status === 'ok');
  return {
    status: anything ? 'ok' : 'not recorded',
    caveats: FLOOD_CAVEATS,
    gauge_zero,
    flood_classes,
    sls_flood_classes,
    crossings,
    flood_effects,
    aep_levels,
    ladder_m_ahd: { status: ladder.length ? 'ok' : 'not recorded', levels: ladder, note: ladderNote },
  };
}

async function floodVocab(rc) {
  const [crossingTypes, datums] = await Promise.all([settle(crossingTypesOf(rc)), settle(datumsOf(rc))]);
  return { crossingTypes: crossingTypes.ok ? crossingTypes.value : [], datums: datums.ok ? datums.value : [] };
}

async function floodLevelsEndpoint(rc, rawId) {
  const st = await loadStationDoc(rc, rawId);
  const [sls, v] = await Promise.all([settle(slsRowsFor(rc, st.id)), floodVocab(rc)]);
  const out = buildFloodLevels(st.doc, sls.ok ? sls.value : [], v);
  return {
    id: st.id,
    name: st.doc.name,
    station_number: st.doc.station_number || null,
    ...(st.resolved_from ? { resolved_from: st.resolved_from } : {}),
    ...out,
    ...(sls.ok ? {} : { sls_flood_classes: unavailable(sls.error, 'meganet.sls_location') }),
    disclaimer: DISCLAIMER,
    generated_at: new Date().toISOString(),
  };
}

// ── Service level (the Service Level Specifications) ─────────────────────────

// One document's edition, as the answer quotes it.
function slsEdition(d) {
  const j = d.jurisdiction || 'QLD';
  const known = SLS_DOCS[j] || {};
  return stripNulls({ jurisdiction: j, place: d.place || known.place || null, title: d.title,
    version: d.version, published: d.published, source: d.source, loaded_at: d.loaded_at,
    current_edition_url: d.url || known.url || null });
}

// "forecast location (Schedule 2)", in the entry's own document's numbering:
// the NSW document's information locations are its Schedule 3a, its Bureau-
// owned sites Schedule 6.
function slsRoleLabels(r, d) {
  const said = (d && d.schedules && typeof d.schedules === 'object') ? Object.values(d.schedules) : [];
  const known = (SLS_DOCS[r.jurisdiction || 'QLD'] || {}).schedules || {};
  return SLS_ROLES.filter(([k]) => r[k]).map(([k, label]) => {
    const n = (said.find(s => s && s.role === k) || {}).label || known[k];
    return n ? `${label} (Schedule ${n})` : label;
  });
}

function buildServiceLevel(doc, slsRows, slsDocs) {
  const docs = bySlsDoc(slsDocs || []);
  const docBy = new Map(docs.map(d => [d.jurisdiction || 'QLD', d]));
  const editions = docs.map(slsEdition);
  const rows = bySlsRank(slsRows);
  // `edition` is the first entry's document's (or, with none, the first
  // document's): the one field this answer had when there was one document.
  const first = rows.length ? docBy.get(rows[0].jurisdiction || 'QLD') : docs[0];
  const edition = first ? slsEdition(first) : null;
  if (!rows.length) {
    const named = editions.map(e => `${e.place || e.jurisdiction}${e.version ? `, version ${e.version}` : ''}`).join('; ');
    return {
      status: 'not recorded',
      detail: doc.station_number
        ? `Bureau number ${doc.station_number} is in no Service Level Specification Flood-Net holds${named ? ` (${named})` : ''}.`
        : 'The station has no Bureau number, so it cannot be matched to a Service Level Specification.',
      edition,
      editions,
    };
  }
  return {
    status: 'ok',
    edition,
    editions,
    entries: rows.map(r => {
      const j = r.jurisdiction || 'QLD';
      const d = docBy.get(j);
      return stripNulls({
        jurisdiction: j,
        edition: d && d.version ? d.version : null,
        bureau_number: r.bureau_number,
        name: r.name,
        owner: r.owner,
        gauge_type: r.gauge_type,
        data_type: r.data_type,
        priority: r.priority,
        schedules: r.schedules,
        roles: slsRoleLabels({ ...r, jurisdiction: j }, d),
        catchment_name: r.catchment_name,
        basin_no: r.basin_no,
        awrc_number: r.awrc_number,
        gauge_datum: r.gauge_datum,
        flood_classes_m_on_gauge: stripNulls({ minor: num(r.class_minor), moderate: num(r.class_moderate), major: num(r.class_major) }),
        flood_classes_not_yet_defined: nonEmpty(r.classes_undefined) ? r.classes_undefined : null,
        prediction: stripNulls({ type: r.prediction_type, lead_time: r.lead_time, lead_time_hours: num(r.lead_time_hours),
          trigger_height: r.trigger_height, peak_accuracy: r.peak_accuracy,
          interim_service: r.interim_service ? true : null }),
        fast_response: r.fast_response ? true : null,
        source_note: r.source_note,
      });
    }),
    notes: [
      'Each entry is one document\'s: QLD is Queensland\'s, NSW the one for New South Wales and the ACT. A station on the border has an entry in each and they can disagree — quote the one for the state whose service the report is about, and say which.',
      'gauge_type is the SLS\'s own word: Manual (read by an observer) or Automatic (telemetered).',
      'priority is the impact of losing the site; where a document\'s schedules disagree the highest is kept.',
      'gauge_datum (NSW) is what the gauge reads in: where it is AHD, the flood classes and trigger heights are metres AHD as well as on the gauge.',
      'flood_classes_not_yet_defined (NSW) are classes the document prints n/a for: not yet defined by the NSW SES. fast_response is its ^ (a small catchment with a faster response); prediction.interim_service its * (an interim service with no determined lead time).',
    ],
  };
}

async function serviceLevelEndpoint(rc, rawId) {
  const st = await loadStationDoc(rc, rawId);
  const [sls, slsDocs] = await Promise.all([slsRowsFor(rc, st.id), settle(slsDocsOf(rc))]);
  return {
    id: st.id,
    name: st.doc.name,
    station_number: st.doc.station_number || null,
    ...(st.resolved_from ? { resolved_from: st.resolved_from } : {}),
    service_level: buildServiceLevel(st.doc, sls, slsDocs.ok ? slsDocs.value : []),
    source: 'meganet.sls_location (each Service Level Specification\'s six station schedules merged per Bureau number) and meganet.sls_doc (their editions)',
    generated_at: new Date().toISOString(),
  };
}

// ── Benchmarks: the Bureau's survey marks at a station, in numbers ───────────
// HDB's Benchmark Details report (0101), as 0102's view publishes it: each
// mark's number where its description gives one, its level and datum, and what
// it reads on the gauge where the datums agree. What a mark is and exactly
// where — "TBM bolt in gum 18m and 294deg from corner of pump shed" — and the
// office's comments are editors' (meganet.station_benchmark) and never reach
// this module: the view does not have them.

export const BENCHMARK_COLUMNS = 'bureau_number,ord,mark,level_m,datum,gauge_zero_m,gauge_datum,gauge_zero_from,on_gauge_m,printed_on';
const BENCHMARK_REPORT = 'Queensland Flood Warning River Height Stations — Benchmark Details (the Bureau\'s HDB)';
const BENCHMARK_NOTES = [
  'Each benchmark is a survey mark near the gauge whose level is known, that the gauge is levelled from — from the Bureau\'s HDB report Queensland Flood Warning River Height Stations — Benchmark Details.',
  'level_m is metres in the benchmark\'s own datum, to the centimetre as the report prints it: AHD (Australian Height Datum), ASSUM (an assumed datum, local to the site), STATE (Queensland\'s State datum, used before AHD) or UNKNOWN.',
  'on_gauge_m is what the mark reads on the river gauge: level_m less the gauge zero in force (gauge_zero), given only where the benchmark and the zero are both AHD or both State. An assumed or unknown datum is never put on the gauge.',
  'mark is the survey mark\'s number where the description gives one — a PSM, SSM, PM, SD, CGC or numbered BM. A State mark\'s position is in the Queensland survey control register under that number.',
  'What each mark is and exactly where, and the office\'s comments, are kept for Flood-Net\'s editors and are not served here.',
];

async function benchmarksEndpoint(rc, rawId) {
  const st = await loadStationDoc(rc, rawId);
  const [res, datums] = await Promise.all([
    rc.up.select('station_benchmark_public', [['select', BENCHMARK_COLUMNS], ['station_id', `eq.${st.id}`], ['order', 'ord.asc']]),
    settle(datumsOf(rc)),
  ]);
  const label = new Map((datums.ok ? datums.value : []).map(d => [d.code, d.label]));
  const rows = res.rows || [];
  const first = rows[0] || {};
  const zero = rows.find(r => num(r.gauge_zero_m) != null);
  return {
    id: st.id,
    name: st.doc.name,
    station_number: st.doc.station_number || null,
    ...(st.resolved_from ? { resolved_from: st.resolved_from } : {}),
    count: rows.length,
    benchmarks: rows.map(r => stripNulls({
      ord: r.ord,
      mark: r.mark || null,
      level_m: num(r.level_m),
      datum: r.datum,
      datum_label: label.get(r.datum) || null,
      on_gauge_m: num(r.on_gauge_m),
    })),
    gauge_zero: zero ? stripNulls({ m: num(zero.gauge_zero_m), datum: zero.gauge_datum || null,
      datum_label: label.get(zero.gauge_datum) || null, since: zero.gauge_zero_from || null }) : null,
    report: stripNulls({ title: BENCHMARK_REPORT, printed: first.printed_on || null,
      bureau_number: first.bureau_number || null }),
    notes: rows.length ? BENCHMARK_NOTES
      : ['The Bureau\'s benchmark details list no benchmark for this station.', BENCHMARK_NOTES[4]],
    source: 'meganet.station_benchmark_public (db/migrations/0102_benchmarks_public.sql): the numbers of meganet.bureau_benchmark, HDB\'s Benchmark Details as printed, on the live stations',
    links: { flood_levels: stationLinks(rc, st.id).flood_levels, station: stationLinks(rc, st.id).station },
    disclaimer: DISCLAIMER,
    generated_at: new Date().toISOString(),
  };
}

// ── ACMA licences: what Flood-Net records, and what the register has here ────
// For the SoRT scope builder's "ACMA licence" row, and anybody else asking
// whether a site is licensed: the licences the station record carries, each
// looked up in the ACMA register extract, and every licence the extract has at
// a site within radius_m — worker/acma.js has the data and the rules.

export const ACMA_PARAMS = ['radius_m', 'freq_mhz', 'all'];
export const ACMA_NEAR_PARAMS = ['near', 'radius_m', 'freq_mhz', 'all'];
const ACMA_FILE_WORDS = `the ACMA register extract (${LICENSING_PATH})`;

function parsePoint(v, name) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(v));
  if (!m) throw bad(`"${name}" must be "lat,lon" in decimal degrees, e.g. ${name}=-27.3151,152.7477.`);
  return { lat: parseFloatParam(m[1], `${name} latitude`, -90, 90), lon: parseFloatParam(m[2], `${name} longitude`, -180, 180) };
}

function parseAcmaParams(params) {
  const radiusM = params.radius_m === undefined ? LIMITS.acmaRadiusDefaultM
    : Math.round(parseFloatParam(params.radius_m, 'radius_m', 1, LIMITS.acmaRadiusMaxM));
  let freqs = [];
  if (params.freq_mhz !== undefined) {
    const parts = String(params.freq_mhz).split(',').map(s => s.trim()).filter(Boolean);
    if (!parts.length) throw bad('"freq_mhz" is empty: give one or more frequencies in MHz, comma-separated, e.g. freq_mhz=151.525.');
    if (parts.length > LIMITS.acmaFreqsMax) throw bad(`"freq_mhz" takes at most ${LIMITS.acmaFreqsMax} frequencies.`);
    freqs = uniq(parts.map(p => parseFloatParam(p, 'freq_mhz', 0.001, 300000)));
  }
  return { radiusM, freqs, all: parseBool(params.all, 'all') === true };
}

// The register, or a 503 that says why not. retry false when the binding is
// missing: waiting will not bind it.
async function acmaRegisterFor(rc) {
  try {
    return await acmaRegister(rc.env, rc.origin);
  } catch (err) {
    const e = new ApiError(503, 'not available', `The ACMA register extract could not be read: ${err.message}.`
      + `${err.unbound ? '' : ' Try again in a minute.'}`, { file: LICENSING_PATH });
    e.retry = !err.unbound;
    throw e;
  }
}

// The licences the station record carries, and the frequencies it records.
function recordedLicences(doc) {
  const out = [];
  const rep = doc.repeater;
  if (rep) {
    for (const n of licenceNumbersIn(rep.acma_licence)) {
      out.push({ licence: n, recorded_on: 'repeater', label: null, rx_mhz: num(rep.rx_mhz), tx_mhz: num(rep.tx_mhz) });
    }
  }
  for (const f of Array.isArray(doc.frequencies) ? doc.frequencies : []) {
    for (const n of licenceNumbersIn(f && f.acma_licence)) {
      out.push({ licence: n, recorded_on: 'frequency', label: f.label || null, rx_mhz: num(f.rx_mhz), tx_mhz: num(f.tx_mhz) });
    }
  }
  return out;
}

function recordedFrequencies(doc) {
  const items = [];
  const rep = doc.repeater;
  if (rep && (num(rep.rx_mhz) != null || num(rep.tx_mhz) != null)) {
    items.push({ rx_mhz: num(rep.rx_mhz), tx_mhz: num(rep.tx_mhz), label: 'repeater pair', recorded_on: 'repeater' });
  }
  for (const f of Array.isArray(doc.frequencies) ? doc.frequencies : []) {
    if (f && (num(f.rx_mhz) != null || num(f.tx_mhz) != null)) {
      items.push({ rx_mhz: num(f.rx_mhz), tx_mhz: num(f.tx_mhz), label: f.label || null, recorded_on: 'frequency' });
    }
  }
  return items;
}

function frequenciesSection(items, asked) {
  const mhz = uniq([...items.flatMap(i => [i.rx_mhz, i.tx_mhz]), ...asked].filter(f => f != null)).sort((a, b) => a - b);
  return stripNulls({
    status: mhz.length ? 'ok' : 'not recorded',
    mhz,
    recorded: items,
    asked,
    detail: mhz.length ? null : 'No frequency to match: Flood-Net records none for this station and none was asked about, so '
      + 'matches_station_frequency is null on every licence. Pass freq_mhz to match against one — a field station transmits on '
      + 'the receive frequency of the repeater that relays it (relayed_by).',
    note: `A transmitter matches a frequency when it is on the same channel: within ${MATCH_KHZ} kHz of it, tools/acma_fetch.py's co-channel rule.`,
    source: 'meganet.station_json (repeater.rx_mhz / tx_mhz and frequencies[]); freq_mhz as asked',
  });
}

// The register within radiusM of a point. Unless `all`, only the licences a
// telemetry site's licensing is about are listed (relevantRow); the counts and
// the sites are always of everything.
function registerSection(reg, lat, lon, { radiusM, freqs, recordedBases = new Set(), now, all = false }) {
  const source = `${ACMA_FILE_WORDS}, as of its source_date`;
  if (lat == null || lon == null) {
    return { status: 'not recorded', radius_m: radiusM, detail: 'The station has no recorded position, so nothing can be measured from it.', source };
  }
  const hits = sitesWithin(reg, lat, lon, radiusM);
  const rows = registerRows(hits, { freqs, recordedBases, now });
  const counts = registerCounts(rows, freqs.length > 0);
  if (!rows.length) {
    return { status: 'not recorded', radius_m: radiusM, centre: { lat, lon }, site_count: 0, licences_total: 0, counts,
      sites: [], licences: [], nearest_site: nearestSite(reg, lat, lon),
      detail: `No transmitter in the register extract is within ${radiusM} m. That is not proof the ACMA's own register has none here: see notes.`,
      source };
  }
  const shown = (all ? rows : rows.filter(relevantRow)).slice(0, LIMITS.acmaRowsMax);
  const listedAt = new Map(), allAt = new Map();
  for (const r of rows) allAt.set(r.site.id, (allAt.get(r.site.id) || 0) + 1);
  for (const r of shown) listedAt.set(r.site.id, (listedAt.get(r.site.id) || 0) + 1);
  return {
    status: 'ok',
    radius_m: radiusM,
    centre: { lat, lon },
    site_count: hits.length,
    licences_total: rows.length,
    licences_listed: shown.length,
    listing: all ? 'all' : 'relevant',
    counts,
    sites: hits.map(h => ({ ...siteOut(h.site, h.m, h.bearing), licences: allAt.get(h.site.id) || 0, listed: listedAt.get(h.site.id) || 0 })),
    licences: shown,
    note: (all ? 'Every licence at those sites' : 'The licences a telemetry site\'s licensing is about — the ones Flood-Net records for the '
      + `station, those on a frequency it records (or freq_mhz names), the Bureau of Meteorology's, and the rest of the VHF high band (${VHF_HIGH_MHZ[0]}–${VHF_HIGH_MHZ[1]} MHz, `
      + 'where ALERT telemetry is); all=true lists every one, counts and sites always count them all')
      + '. One row per licence and site, in that order, nearest first within each. site.distance_m runs from the recorded position to '
      + 'the site\'s registered one, whose precision the register states (Within 10 metres, Within 100 metres or Unknown). status, '
      + 'expiry and licensee are as at the extract\'s source_date; expiry_passed is true where that expiry date has gone by since. '
      + 'tx_power_w and eirp_w are the highest of the licence\'s transmitters at the site; authorised the earliest.',
    source,
  };
}

// The repeaters that relay the station — the nearest few within
// LIMITS.relayKmMax — with the licences Flood-Net records for each, looked up.
async function relayedBySection(rc, reg, doc, relayP) {
  const src = 'meganet.pass_range; meganet.station, meganet.repeater and meganet.station_frequency for the repeaters';
  const ctx = await relayP;
  if (!ctx.addrs.length) return { status: 'not recorded', detail: 'The station has no ALERT addresses for a repeater to relay.', source: src };
  if (!ctx.passRead.ok) return unavailable(ctx.passRead.error, 'meganet.pass_range');
  const ids = [...ctx.listening.keys()].slice(0, LIMITS.idsPerRead);
  if (!ids.length) {
    return { status: 'not recorded', detail: 'No recorded repeater pass range covers this station\'s ALERT addresses.', addresses: ctx.addrs, source: src };
  }
  const [st, rp] = await Promise.all([
    rc.up.select('station', [['select', 'id,name,station_number,lat,lon,station_frequency(rx_mhz,tx_mhz,label,acma_licence)'],
      ['id', `in.${pgList(ids)}`], ['deleted_at', 'is.null']]),
    rc.up.select('repeater', [['select', 'station_id,acma_licence,rx_mhz,tx_mhz'], ['station_id', `in.${pgList(ids)}`]]),
  ]);
  const repBy = byKey(rp.rows, 'station_id');
  const lat = num(doc.lat), lon = num(doc.lon);
  const all = st.rows.map(s => {
    const d = lat != null && num(s.lat) != null ? round(haversineKm(lat, lon, num(s.lat), num(s.lon)), 2) : null;
    return { s, d };
  });
  const near = all.filter(x => x.d == null || x.d <= LIMITS.relayKmMax)
    .sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9) || (a.s.id < b.s.id ? -1 : 1));
  const far = all.length - near.length;
  if (!near.length) {
    return { status: 'not recorded', addresses: ctx.addrs, source: src,
      detail: `The ${plainCount(all.length, 'repeater')} whose pass ranges cover its addresses ${all.length === 1 ? 'is' : 'are'} all more than `
        + `${LIMITS.relayKmMax} km away — another region using the same address, most likely, not a relay.` };
  }
  const repeaters = near.slice(0, LIMITS.relayListMax).map(({ s, d }) => {
    const rep = repBy.get(s.id) || {};
    const entries = [];
    for (const n of licenceNumbersIn(rep.acma_licence)) {
      entries.push({ licence: n, recorded_on: 'repeater', label: null, rx_mhz: num(rep.rx_mhz), tx_mhz: num(rep.tx_mhz) });
    }
    for (const f of Array.isArray(s.station_frequency) ? s.station_frequency : []) {
      for (const n of licenceNumbersIn(f.acma_licence)) {
        entries.push({ licence: n, recorded_on: 'frequency', label: f.label || null, rx_mhz: num(f.rx_mhz), tx_mhz: num(f.tx_mhz) });
      }
    }
    return {
      id: s.id, name: s.name, station_number: s.station_number || null, distance_km: d,
      passes_addresses: ctx.listening.get(s.id) || [],
      rx_mhz: num(rep.rx_mhz), tx_mhz: num(rep.tx_mhz),
      licences: entries.map(e => recordedEntry(reg, e, num(s.lat), num(s.lon), rc.now, true)),
    };
  });
  return {
    status: 'ok',
    addresses: ctx.addrs,
    repeaters,
    ...(near.length > repeaters.length ? { repeaters_not_listed: near.length - repeaters.length } : {}),
    note: 'The repeaters whose recorded pass ranges cover this station\'s ALERT addresses (exclusions honoured), nearest first, '
      + `within ${LIMITS.relayKmMax} km${far ? ` (${far} farther away left out — at that distance a range covering the address is usually another region using it)` : ''}, `
      + 'with the licences Flood-Net records for each, looked up in the register (nearest_site is measured from the repeater). A field '
      + 'station transmits on its repeater\'s receive frequency (rx_mhz) and may hold no licence registered at its own site.',
    source: src,
  };
}

const plainCount = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

// Everything but the station's identity: summary, recorded, frequencies,
// register, relayed_by, register_extract.
async function acmaForStation(rc, reg, st, { radiusM, freqs, all = false }, relayP) {
  const doc = st.doc;
  const lat = num(doc.lat), lon = num(doc.lon);
  const list = recordedLicences(doc).map(e => recordedEntry(reg, e, lat, lon, rc.now));
  const recorded = list.length
    ? { status: 'ok', licences: list,
      note: 'The licence numbers Flood-Net\'s register records against this station, each looked up in the register extract — '
        + 'by its number, else by the number before the "/" (Flood-Net often records 1441013 where the register says 1441013/1). '
        + 'sites lists where the register puts the licence\'s transmitters, nearest first.',
      source: 'meganet.station_json (repeater.acma_licence and frequencies[].acma_licence)' }
    : { status: 'not recorded', licences: [],
      detail: 'Flood-Net records no ACMA licence number for this station (repeater.acma_licence or a frequency\'s acma_licence).',
      source: 'meganet.station_json (repeater.acma_licence and frequencies[].acma_licence)' };
  const items = recordedFrequencies(doc);
  const frequencies = frequenciesSection(items, freqs);
  const register = registerSection(reg, lat, lon, { radiusM, freqs: frequencies.mhz,
    recordedBases: new Set(list.map(e => licenceBase(e.register_licence || e.licence))), now: rc.now, all });
  let relayed;
  try { relayed = await relayedBySection(rc, reg, doc, relayP); } catch (err) { relayed = unavailable(err, 'meganet.pass_range / station / repeater'); }
  const extract = extractInfo(reg, rc.now);
  return {
    summary: acmaSummaryLines({ who: doc.name || st.id, proposed: doc.proposed === true, recorded, register, relayed, extract, radiusM }),
    recorded,
    frequencies,
    register,
    relayed_by: relayed,
    register_extract: extract,
  };
}

function acmaNotes(reg, extract) {
  return [
    subsetWords(reg),
    `A licence is matched to a station's frequency when one of its transmitters is on the same channel — within ${MATCH_KHZ} kHz, `
      + 'tools/acma_fetch.py\'s co-channel rule — as a frequency the station records (its repeater pair and listed frequencies) or freq_mhz names.',
    'A licensee registered as a private individual is not named.',
    ...(extract.note ? [extract.note] : []),
  ];
}

async function acmaEndpoint(rc, rawId, params) {
  const q = parseAcmaParams(params);
  const st = await loadStationDoc(rc, rawId);
  const relayP = relayContext(rc, st.doc, st.id);
  const reg = await acmaRegisterFor(rc);
  const body = await acmaForStation(rc, reg, st, q, relayP);
  return {
    id: st.id,
    ...(st.resolved_from ? { resolved_from: st.resolved_from } : {}),
    name: st.doc.name,
    lat: num(st.doc.lat),
    lon: num(st.doc.lon),
    roles: st.doc.roles || [],
    proposed: st.doc.proposed === true,
    query: { radius_m: q.radiusM, ...(q.freqs.length ? { freq_mhz: q.freqs } : {}), ...(q.all ? { all: true } : {}) },
    ...body,
    notes: acmaNotes(reg, body.register_extract),
    sources: [
      registerSource(reg),
      { relation: 'meganet.station_json', what: 'the station\'s position, and the licences and frequencies Flood-Net records for it', updated_at: st.updated_at },
      { relation: 'meganet.pass_range / meganet.repeater / meganet.station_frequency', what: 'the repeaters that relay it, and the licences recorded for them' },
    ],
    links: { ...stationLinks(rc, st.id), register: REGISTER_URL },
    generated_at: new Date().toISOString(),
  };
}

async function acmaNearEndpoint(rc, params) {
  if (params.near === undefined) {
    throw bad(`"near" is needed: GET ${API_PREFIX}/acma?near=lat,lon in decimal degrees, with radius_m up to ${LIMITS.acmaRadiusMaxM}. `
      + `For a station, GET ${API_PREFIX}/stations/{id}/acma.`);
  }
  const near = parsePoint(params.near, 'near');
  const q = parseAcmaParams(params);
  const reg = await acmaRegisterFor(rc);
  const extract = extractInfo(reg, rc.now);
  const frequencies = q.freqs.length
    ? { status: 'ok', mhz: q.freqs, asked: q.freqs, note: `A transmitter matches a frequency when it is on the same channel: within ${MATCH_KHZ} kHz of it.`, source: 'freq_mhz as asked' }
    : { status: 'not recorded', mhz: [], asked: [], detail: 'No frequency asked about (freq_mhz), so matches_station_frequency is null on every licence.', source: 'freq_mhz as asked' };
  const register = registerSection(reg, near.lat, near.lon, { radiusM: q.radiusM, freqs: q.freqs, now: rc.now, all: q.all });
  return {
    near,
    query: { near: `${near.lat},${near.lon}`, radius_m: q.radiusM, ...(q.freqs.length ? { freq_mhz: q.freqs } : {}), ...(q.all ? { all: true } : {}) },
    summary: acmaSummaryLines({ who: null, recorded: null, register, relayed: null, extract, radiusM: q.radiusM }),
    frequencies,
    register,
    register_extract: extract,
    notes: acmaNotes(reg, extract),
    sources: [registerSource(reg)],
    links: {
      stations_near: `${rc.origin}${API_PREFIX}/stations?near=${near.lat},${near.lon}&radius_km=10`,
      register: REGISTER_URL,
    },
    generated_at: new Date().toISOString(),
  };
}

// The dossier's section: what GET /stations/{id}/acma answers by default.
async function acmaSection(rc, st, relayP) {
  const reg = await acmaRegisterFor(rc);
  const body = await acmaForStation(rc, reg, st, { radiusM: LIMITS.acmaRadiusDefaultM, freqs: [] }, relayP);
  return {
    status: 'ok',
    ...body,
    link: `${rc.origin}${API_PREFIX}/stations/${encodeURIComponent(st.id)}/acma`,
    source: `${ACMA_FILE_WORDS}; meganet.station_json; meganet.pass_range / repeater / station_frequency`,
  };
}

// ── A flood station siting screen ────────────────────────────────────────────
// worker/siting.js asks the State's FloodCheck services (the regional 1% AEP
// depth band and the flood study catalogue), its stream gauge list and Elvis
// what they say at one point, by GETs of fixed addresses with only the point
// in them, held to Queensland. This is the one part of the API that reads
// outside the database and the site's own files: public, keyless,
// read-only services, and nothing of the caller's but the point goes to them.
// The station's own flood levels come from the register as flood-levels does.

const SITING_CAUTION = 'Screening only. The depth band is a regional, basin-scale model read on its own grid; it is not a depth at the pin, a design level or a survey. '
  + 'Gauge heights are heights on that gauge, never depths or levels at the pin. Keep this for a field inspection, not for installation approval.';

function floodPeaksOf(doc) {
  const rows = Array.isArray(doc.flood_peaks) ? doc.flood_peaks : [];
  if (!rows.length) return { status: 'not recorded', detail: 'No flood peaks are recorded against this station\'s gauge.' };
  return {
    status: 'ok',
    unit: 'm on the gauge (the series it was read on)',
    caution: 'Heights on the gauge as it then stood. They are not flood depths, and not water levels in AHD at the pin; level_m_ahd is given only where the gauge zero on the day was in AHD.',
    peaks: rows.map(p => stripNulls({ date: p.date ? String(p.date).slice(0, 10) : null, height_m: num(p.height_m), level_m_ahd: num(p.level_m_ahd) })),
    ...(doc.flood_peaks_gauge ? { from_gauge: String(doc.flood_peaks_gauge) } : {}),
    source: 'The Bureau\'s HDB, the five largest floods on record (station doc flood_peaks)',
  };
}

async function stationSitingEndpoint(rc, rawId) {
  const st = await loadStationDoc(rc, rawId);
  const lat = num(st.doc.lat), lon = num(st.doc.lon);
  if (lat == null || lon == null) {
    throw new ApiError(422, 'no position', `Flood-Net holds no position for "${st.id}", so there is no point to screen. Use ${API_PREFIX}/siting?near=lat,lon.`);
  }
  const [sls, v, site] = await Promise.all([settle(slsRowsFor(rc, st.id)), floodVocab(rc), sitingAt(lat, lon)]);
  const fl = buildFloodLevels(st.doc, sls.ok ? sls.value : [], v);
  return {
    id: st.id,
    ...(st.resolved_from ? { resolved_from: st.resolved_from } : {}),
    name: st.doc.name || null,
    station_number: st.doc.station_number || null,
    proposed: st.doc.proposed === true,
    position: stripNulls({ lat, lon, elevation_ahd_m: num(st.doc.elevation_ahd), elevation_source: st.doc.elevation_source || null,
      stream: st.doc.stream || null, basin: st.doc.basin || null, lga: st.doc.lga || null,
      note: 'Flood-Net\'s register position for the station. Check it on site: a pin a few metres out can be in a different depth class.' }),
    caution: SITING_CAUTION,
    ...site,
    station_flood_levels: {
      gauge_zero: fl.gauge_zero,
      flood_classes: fl.flood_classes,
      aep_levels: fl.aep_levels,
      ladder_m_ahd: fl.ladder_m_ahd,
      flood_peaks: floodPeaksOf(st.doc),
      caution: 'Flood classes and peaks are heights on the gauge, not design levels and not depths at the pin.',
    },
    links: { ...stationLinks(rc, st.id), siting: `${rc.origin}${API_PREFIX}/stations/${encodeURIComponent(st.id)}/siting` },
    disclaimer: DISCLAIMER,
    generated_at: new Date().toISOString(),
  };
}

async function sitingNearEndpoint(rc, params) {
  if (params.near === undefined) {
    throw bad(`"near" is needed: GET ${API_PREFIX}/siting?near=lat,lon in decimal degrees, in Queensland. For a station, GET ${API_PREFIX}/stations/{id}/siting.`);
  }
  const near = parsePoint(params.near, 'near');
  if (!sitingInQld(near.lat, near.lon)) {
    throw bad('"near" is outside Queensland: the State\'s flood services this screen reads cover Queensland only.');
  }
  const site = await sitingAt(near.lat, near.lon);
  return {
    near,
    caution: SITING_CAUTION,
    ...site,
    links: { stations_near: `${rc.origin}${API_PREFIX}/stations?near=${near.lat},${near.lon}&radius_km=10` },
    disclaimer: DISCLAIMER,
    generated_at: new Date().toISOString(),
  };
}

// ── A station's radio path to the base stations ──────────────────────────────
// For the SoRT scope builder's "Fade Margin >20 dB" row, and anybody asking
// how a station's readings get home: the repeaters that pass its addresses,
// the ways on from each along the backbone to a base station, and the fade
// margin the Stations map saved for every hop, with whether it still holds.
// worker/radio-path.js has the rules; this does the reads — the network's
// repeaters and bases (one read, held a few minutes), the saved margins among
// the stations the routes touch (one read), the radio systems (a vocabulary)
// and the station's attenuator tests (two reads).

// station_frequency: every channel each one is on record on, beside its
// repeater pair — what a hop on is checked against (radio-path.js channelTo).
const RADIO_TOPOLOGY_SELECT = 'id,name,station_number,lat,lon,elevation_ahd,roles,rm_system_id,antenna_height_m,decommissioned,'
  + 'repeater(rx_mhz,tx_mhz,pass_range(kind,lo,hi)),station_frequency(rx_mhz,tx_mhz)';
const LINK_FADE_SELECT = 'station_a_id,station_b_id,kind,margin_db,margin_ab_db,margin_ba_db,distance_km,freq_mhz,verdict,'
  + 'signature,model,good_db,ok_db,band,computed_at';

// Every live repeater and base station with its receive frequency and pass
// ranges — the repeater embedded one-to-one, its pass ranges inside it.
const radioTopologyOf = rc => memo('radio:topology', LIMITS.radioTopologySeconds * 1000, async () => {
  const { rows } = await rc.up.selectAll('station', [['select', RADIO_TOPOLOGY_SELECT],
    ['roles', `ov.${pgArray(['repeater', 'base'])}`], ['deleted_at', 'is.null'], ['order', 'id.asc']], LIMITS.candidateMax,
  { ttl: LIMITS.radioTopologySeconds });
  return buildTopology(rows);
});

// The saved margins between any two of `ids`: pair key → row.
async function savedMarginsAmong(rc, ids) {
  if (ids.length < 2) return new Map();
  const list = pgList(ids);
  const { rows } = await rc.up.selectAll('link_fade_margin', [['select', LINK_FADE_SELECT],
    ['station_a_id', `in.${list}`], ['station_b_id', `in.${list}`], ['order', 'station_a_id.asc,station_b_id.asc']], LIMITS.candidateMax);
  return new Map(rows.map(r => [radioPairKey(r.station_a_id, r.station_b_id), r]));
}

const MEASURED_SOURCE = 'meganet.inspection_chart_visit and meganet.inspection_chart_fade_margin (numbers only)';
const MEASURED_NOTE = 'The PATH MARGIN test on a site inspection sheet: loss added at the station, a step at a time, until its '
  + 'reports stop reaching base. A test\'s figure is the largest load still received there — this_visit after the visit\'s '
  + 'work, original before it. A reading is a step: on a 3 dB attenuator 24 means 24–27 dB, off that grid a 1 dB one (19 means '
  + '19–20 dB), and 30 means at least 30, where most attenuators stop (this_visit_range_db). It measures the whole path, '
  + 'station to base, on the day; the modelled figures are each hop\'s.';

// One visit's test, or null when it recorded none: the largest load in each
// phase, a nought (not tested) and anything past 60 dB (a typing slip) set
// aside — the Network Review's reading (network-review.js loadMeasured).
function attenuatorTest(date, precision, thisVisit, original) {
  const ok = v => (v != null && v > 0 && v <= 60 ? v : null);
  const t = ok(num(thisVisit)), o = ok(num(original));
  if (t == null && o == null) return null;
  return stripNulls({ date, date_precision: precision || null, this_visit_db: t,
    this_visit_range_db: t != null ? attenuatorRange(t) : null, original_db: o });
}

// The station's last few attenuator tests, newest first.
async function measuredFadeSection(rc, id) {
  const { rows: visits } = await rc.up.select('inspection_chart_visit', [['select', 'id,inspected_on,date_precision'],
    ['station_id', `eq.${id}`], ['inspected_on', 'not.is.null'], ['order', 'inspected_on.desc'], ['limit', 40]]);
  if (!visits.length) return { status: 'not recorded', detail: 'No dated site inspection is recorded for this station.', source: MEASURED_SOURCE };
  const { rows } = await rc.up.select('inspection_chart_fade_margin', [['select', 'inspection_id,phase,load_db'],
    ['inspection_id', `in.${pgList(visits.map(v => v.id))}`], ['limit', 1000]]);
  const most = new Map();
  for (const r of rows) {
    const v = num(r.load_db);
    if (v == null || !['this_visit', 'original'].includes(r.phase)) continue;
    const e = most.get(r.inspection_id) || {};
    e[r.phase] = Math.max(e[r.phase] ?? -Infinity, v);
    most.set(r.inspection_id, e);
  }
  const tests = visits.map(v => attenuatorTest(v.inspected_on, v.date_precision, most.get(v.id)?.this_visit, most.get(v.id)?.original))
    .filter(Boolean).slice(0, LIMITS.radioMeasuredVisits);
  if (!tests.length) {
    return { status: 'not recorded', visits_read: visits.length, source: MEASURED_SOURCE,
      detail: `None of the ${plainCount(visits.length, 'dated site visit')} read recorded an attenuator test of its path margin.` };
  }
  return { status: 'ok', tests, note: MEASURED_NOTE, source: MEASURED_SOURCE };
}

// The same from the dossier's own inspections section — its last three visits
// — so the dossier spends no read on it.
function measuredFromInspections(insp) {
  const source = 'the dossier\'s inspections section (its last three visits)';
  const tests = insp && insp.status === 'ok' ? (insp.recent_visits || []).map(v => attenuatorTest(v.date, v.date_precision,
    v.fade_margin_db_by_phase && v.fade_margin_db_by_phase.this_visit, v.fade_margin_db_by_phase && v.fade_margin_db_by_phase.original))
    .filter(Boolean) : [];
  return tests.length ? { status: 'ok', tests, note: MEASURED_NOTE, source }
    : { status: 'not recorded', detail: 'None of the site visits the dossier reads recorded an attenuator test of its path margin.', source };
}

const RADIO_RULES_NOTE = 'Routes follow the Stations map\'s own rules. A field station\'s first hop is a repeater whose pass ranges carry '
  + `one of its ALERT addresses (exclusions honoured) — the nearest ${LIMITS.relayListMax} within ${LIMITS.relayKmMax} km, as relayed_by lists them. `
  + `On from there: a repeater within ${BACKBONE_KM} km (the map's Max TX distance) that passes one of the same addresses — a backbone `
  + `path — or any base station within ${BACKBONE_KM} km, where the route ends. A repeater's own routes start at itself and go on to `
  + 'repeaters whose pass-range windows take some of what it relays; every repeater after the first must take some of what the one '
  + `before passed on. From each first repeater, routes through the fewest repeaters that reach a base and through ${LIMITS.radioBeyondShortest} `
  + `more, at most ${MAX_REPEATERS} repeaters a route and never the same station twice; a hop on is taken only where the next station `
  + 'listens on a channel the one before it transmits on (or either has none on record), as the map\'s backbone is.';
const RADIO_FIGURE_NOTE = 'A hop\'s figure is the fade margin the Stations map worked out for that pair of stations (Longley–Rice over '
  + 'sampled terrain) and an editor saved: margin_db the way the traffic runs (from → to), margin_back_db the other way, band '
  + 'margin_db against the thresholds saved with it (good at thresholds_db.good or more, ok at thresholds_db.ok or more, else bad), '
  + 'verdict the line of sight on the same profile (clear, marginal or obstructed). stale: the map would not show it today — '
  + 'stale_reasons says why in words: the model or its settings changed, or an end moved or its ground height, antenna or radio '
  + 'changed, or the frequency did (ends_changed). A stale figure is given all the same, as evidence; the map shows none.';

// The answer's body, for the route and the dossier. `measuredP` is the
// measured section, settle()d where it was started so a failed read waits for
// this rather than surfacing as nobody's error (the route reads it; the
// dossier takes its own inspections section's).
async function radioPathFor(rc, st, { routesListed = LIMITS.radioRoutesListed, measuredP }) {
  const doc = st.doc;
  const self = stationNode({ ...doc, id: st.id }, doc.repeater);
  const [topoRead, rms] = await Promise.all([radioTopologyOf(rc), settle(rmSystemsOf(rc))]);
  const sysById = rms.ok ? byKey(rms.value) : new Map();
  // A repeater the network's held copy does not have yet (added in the last
  // few minutes) is walked from its own record.
  const topo = topoRead.nodes.has(self.id) || !self.isRepeater ? topoRead
    : { ...topoRead, nodes: new Map(topoRead.nodes).set(self.id, self), near: new Map() };
  const start = self.isBase ? 'base' : self.isRepeater ? 'repeater' : 'field';
  const addrs = uniq([...flattenAlertIds(doc.alert_ids),
    ...(doc.sensors || []).map(s => num(s.alert_id)).filter(x => Number.isInteger(x))]).slice(0, 12);

  let starts = [], listed = [], notListed = 0, far = 0, noPathWhy = null;
  const name = doc.name || st.id;
  if (start === 'repeater') {
    starts = [{ node: topo.nodes.get(self.id), carried: null }];
  } else if (start === 'field') {
    if (self.lat == null || self.lon == null) {
      noPathWhy = `${name} has no recorded position, so the repeaters that carry it cannot be put in order of distance.`;
    } else if (!addrs.length) {
      noPathWhy = `${name} has no ALERT addresses for a repeater to relay, so Flood-Net cannot say which way its readings travel.`;
    } else {
      const carriers = carriersOf(topo, self, addrs);
      const near = carriers.filter(c => c.km != null && c.km <= LIMITS.relayKmMax);
      far = carriers.length - near.length;
      listed = near.slice(0, LIMITS.relayListMax);
      notListed = near.length - listed.length;
      starts = listed.map(c => ({ node: c.node, carried: c.passes.map(a => [a, a]) }));
      if (!carriers.length) noPathWhy = `No recorded repeater pass range covers ${name}'s ALERT addresses (${addrs.join(', ')}).`;
      else if (!near.length) {
        noPathWhy = `The ${plainCount(carriers.length, 'repeater')} whose pass ranges cover ${name}'s addresses ${carriers.length === 1 ? 'is' : 'are'} `
          + `more than ${LIMITS.relayKmMax} km away — another region using the same address, most likely, not a relay.`;
      }
    }
  }

  const walk = walkRoutes(topo, starts, { linkKm: BACKBONE_KM, maxRepeaters: LIMITS.radioRepeatersMax,
    beyond: LIMITS.radioBeyondShortest, cap: LIMITS.radioRoutesMax, nodeCap: LIMITS.radioNodesMax });
  const margins = await savedMarginsAmong(rc, uniq([self.id, ...walk.nodes]));
  const ends = id => (id === self.id ? self : topo.nodes.get(id) || null);
  const nameOf = id => (ends(id) ? ends(id).name : id);
  const hopCache = new Map();
  const hopOf = (fromId, toId, kind) => {
    const key = `${fromId}>${toId}`;
    if (!hopCache.has(key)) {
      hopCache.set(key, hopDetail(ends(fromId), ends(toId), margins.get(radioPairKey(fromId, toId)) || null, { kind, sysById, ends }));
    }
    return hopCache.get(key);
  };

  // Every route, weighed, grouped by the repeater it leaves through.
  const byStart = new Map();
  for (const w of walk.routes) {
    const stations = start === 'field' ? [self.id, ...w.path] : w.path;
    const hops = [];
    for (let i = 0; i < stations.length - 1; i++) hops.push(hopOf(stations[i], stations[i + 1], start === 'field' && i === 0 ? 'field' : 'backbone'));
    if (!byStart.has(w.start)) byStart.set(w.start, []);
    byStart.get(w.start).push(routeStats(stations, hops));
  }
  for (const list of byStart.values()) list.sort(compareRoutes);
  const best = [...byStart.values()].map(l => l[0]).sort(compareRoutes)[0] || null;

  // The hops on what is listed, each once, in order of first appearance.
  const shown = [];
  const seen = new Set();
  const keep = h => { const k = `${h.from.id}>${h.to.id}`; if (!seen.has(k)) { seen.add(k); shown.push(h); } };
  if (best) best.hops.forEach(keep);

  const toBase = (startId, firstRepeater) => {
    const list = byStart.get(startId) || [];
    const bases = new Map();
    for (const r of list) {
      const b = r.stations[r.stations.length - 1];
      if (!bases.has(b) || bases.get(b) > r.hops.length) bases.set(b, r.hops.length);
    }
    const reach = [...bases.entries()].map(([id, hops]) => {
      const km = firstRepeater && ends(id) && firstRepeater.lat != null && ends(id).lat != null
        ? round(haversineKm(firstRepeater.lat, firstRepeater.lon, ends(id).lat, ends(id).lon), 2) : null;
      return { id, name: nameOf(id), fewest_hops: hops, distance_km: km };
    }).sort((a, b) => a.fewest_hops - b.fewest_hops || (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9) || (a.id < b.id ? -1 : 1));
    const top = list.slice(0, routesListed);
    top.forEach(r => r.hops.forEach(keep));
    return list.length ? {
      status: 'ok', routes_found: list.length, bases_reachable: reach, routes: top.map(r => routeOut(r, nameOf)),
    } : {
      status: 'not recorded',
      detail: `No base station is within reach along the backbone: ${BACKBONE_KM} km a hop, at most ${LIMITS.radioRepeatersMax} repeaters a route.`,
    };
  };

  let repeaters;
  if (start === 'base') {
    repeaters = { status: 'not recorded', detail: `${name} is a base station: there is no path on from it.` };
  } else if (start === 'repeater') {
    const tb = toBase(self.id, self);
    repeaters = { status: 'ok', items: [{ id: self.id, name, station_number: self.station_number, distance_km: 0,
      rx_mhz: self.rx_mhz, tx_mhz: self.tx_mhz, first_hop: null, to_base: tb }],
    note: `${name} is a repeater itself, so its routes start here: first_hop is null.` };
  } else if (listed.length) {
    repeaters = {
      status: 'ok',
      addresses: addrs,
      items: listed.map(c => {
        const first = hopOf(self.id, c.node.id, 'field');
        keep(first);
        return { id: c.node.id, name: c.node.name, station_number: c.node.station_number, distance_km: round(c.km, 2),
          passes_addresses: c.passes, rx_mhz: c.node.rx_mhz, tx_mhz: c.node.tx_mhz,
          ...(c.node.isBase ? { is_base: true } : {}), first_hop: hopBrief(first), to_base: toBase(c.node.id, c.node) };
      }),
      ...(notListed ? { repeaters_not_listed: notListed } : {}),
      ...(far ? { farther_away: far } : {}),
      note: 'The repeaters whose recorded pass ranges carry this station\'s ALERT addresses (exclusions honoured), nearest first, '
        + `within ${LIMITS.relayKmMax} km${far ? ` (${far} farther away left out — at that distance a range covering the address is usually another region using it)` : ''}; `
        + 'each with the hop to it and its best routes on to a base station.',
    };
  } else {
    repeaters = { status: 'not recorded', ...(addrs.length ? { addresses: addrs } : {}), detail: noPathWhy || 'No repeater carries this station.' };
  }

  const measured = await measuredP;
  const measuredOut = measured.ok ? measured.value : unavailable(measured.error, MEASURED_SOURCE);
  // What the figures are on every route weighed, listed or not — so the
  // dossier, which lists fewer, says the same as the route — for the summary
  // and `model`.
  const weighed = [...hopCache.values()];
  const modelled = weighed.filter(h => h.status === 'ok');
  const times = modelled.map(h => h.computed_at).filter(Boolean).sort();
  const staleOnes = modelled.filter(h => h.stale);
  const byModel = staleOnes.filter(h => h.stale_reasons.some(r => r.reason === 'model'));
  const savedModels = {};
  for (const h of modelled) savedModels[h.model || 'unknown'] = (savedModels[h.model || 'unknown'] || 0) + 1;
  const summary = radioSummaryLines({
    name, proposed: doc.proposed === true, start, addresses: addrs,
    repeaters: listed.map(c => ({ name: c.node.name, distance_km: round(c.km, 2) })), notListed,
    firstHopKm: LIMITS.relayKmMax, linkKm: BACKBONE_KM, maxRepeaters: LIMITS.radioRepeatersMax,
    routesFound: start === 'repeater' ? (byStart.get(self.id) || []).length : walk.routes.length,
    bases: start === 'repeater' && repeaters.items[0].to_base.status === 'ok'
      ? [...repeaters.items[0].to_base.bases_reachable].sort((a, b) => (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9)) : [],
    noPathWhy, best,
    stale: { modelled: modelled.length, stale: staleOnes.length, byModel: byModel.length,
      oldModels: uniq(byModel.map(h => h.model)), endsChanged: modelled.filter(h => h.ends_changed).length,
      from: times[0] || null, to: times[times.length - 1] || null },
    unmodelled: weighed.length - modelled.length, hopCount: weighed.length,
    measured: measuredOut,
  });

  return {
    starts_as: start === 'field' ? 'field station' : start === 'repeater' ? 'repeater' : 'base station',
    summary,
    best_path: best ? { status: 'ok', ...routeOut(best, nameOf) }
      : { status: 'not recorded', detail: start === 'base' ? `${name} is a base station: there is no path on from it.`
        : noPathWhy || 'No route from this station reaches a base station along the backbone.' },
    repeaters,
    ...(walk.truncated ? { routes_truncated: `Only the first ${LIMITS.radioRoutesMax} routes, shortest first, over at most `
      + `${LIMITS.radioNodesMax} stations, were weighed; longer ones were not.` } : {}),
    hops: shown,
    measured: measuredOut,
    model: {
      current: FADE_MODEL,
      current_words: `${modelWords(FADE_MODEL)}: Longley–Rice over the bare terrain at ${FADE_SAMPLES} points, less a `
        + `${FADE_SETTINGS.allowance} dB allowance measured on site, with repeaters and bases on at least a ${FADE_SETTINGS.mastAgl} m mast`,
      saved_models: savedModels,
      ...(Object.keys(savedModels).includes('itm-p2p/2') ? { note: 'itm-p2p/2 is the land-cover model, the default until the '
        + 'field calibration of October 2026: held against path margins measured on site it read about 41 dB low on average '
        + '(docs/network-review.md), so its figures are much too low. Turning the Stations map\'s fade-margin layer on and '
        + 'saving it again replaces them.' } : {}),
    },
    rules: { first_hops: LIMITS.relayListMax, first_hop_km: LIMITS.relayKmMax, backbone_km: BACKBONE_KM,
      repeaters_per_route: LIMITS.radioRepeatersMax, beyond_fewest: LIMITS.radioBeyondShortest, routes_listed: routesListed },
  };
}

async function radioPathEndpoint(rc, rawId) {
  const st = await loadStationDoc(rc, rawId);
  const body = await radioPathFor(rc, st, { measuredP: settle(measuredFadeSection(rc, st.id)) });
  return {
    id: st.id,
    ...(st.resolved_from ? { resolved_from: st.resolved_from } : {}),
    name: st.doc.name,
    station_number: st.doc.station_number || null,
    roles: st.doc.roles || [],
    lat: num(st.doc.lat),
    lon: num(st.doc.lon),
    proposed: st.doc.proposed === true,
    ...body,
    notes: [RADIO_RULES_NOTE, RADIO_FIGURE_NOTE, NOT_MODELLED,
      `The repeaters, base stations and pass ranges are read once and held for ${LIMITS.radioTopologySeconds / 60} minutes; `
        + 'the saved figures and the station\'s own record are read fresh.'],
    sources: [
      { relation: 'meganet.link_fade_margin', what: 'the fade margins the Stations map worked out and an editor saved, one row per pair of stations' },
      { relation: 'meganet.station / meganet.repeater / meganet.pass_range', what: 'the repeaters and base stations, their receive frequencies and pass ranges' },
      { relation: 'meganet.rm_system', what: 'the radio systems a saved figure is checked against (power, gain, line loss, threshold, antenna height)' },
      { relation: 'meganet.station_json', what: 'the station\'s own record', updated_at: st.updated_at },
      { relation: 'meganet.inspection_chart_visit / meganet.inspection_chart_fade_margin', what: 'attenuator tests at site visits (numbers only)' },
    ],
    links: stationLinks(rc, st.id),
    generated_at: new Date().toISOString(),
  };
}

// The dossier's section: the same, shorter — one route per repeater, every
// hop's full detail only for the best path and the first hops, the measured
// margins from the dossier's own inspections section, and the notes left to
// the route, which a dossier links to.
async function radioPathSection(rc, st, measuredP) {
  const body = await radioPathFor(rc, st, { routesListed: 1, measuredP });
  const ok = body.best_path.status === 'ok' || body.repeaters.status === 'ok';
  const full = new Set([...(body.best_path.hops || []), ...(body.repeaters.items || []).map(i => i.first_hop).filter(Boolean)]
    .map(h => `${h.from}>${h.to}`));
  const { note: _mNote, ...measured } = body.measured;
  const { note: _modelNote, ...model } = body.model;
  return {
    status: ok ? 'ok' : 'not recorded',
    ...(ok ? {} : { detail: body.summary[0] || body.repeaters.detail }),
    ...body,
    repeaters: body.repeaters.items ? { ...body.repeaters, items: body.repeaters.items.map(i => {
      const { bases_reachable: _b, ...toBase } = i.to_base;
      return { ...i, to_base: toBase };
    }) } : body.repeaters,
    hops: body.hops.filter(h => full.has(`${h.from.id}>${h.to.id}`)),
    measured,
    model,
    note: `One route per repeater, and each hop in full only on the best path and the first hops: ${API_PREFIX}/stations/{id}/radio-path `
      + `lists ${LIMITS.radioRoutesListed} routes per repeater, every hop in full, the base stations each reaches, and what every field means.`,
    link: `${rc.origin}${API_PREFIX}/stations/${encodeURIComponent(st.id)}/radio-path`,
    source: 'meganet.link_fade_margin; meganet.station / repeater / pass_range; meganet.rm_system; the inspections section',
  };
}

// ── The dossier ──────────────────────────────────────────────────────────────
// One call, everything a report drafter needs about one station, each section
// labelled with where it came from and saying so when there is nothing —
// status "ok", "not recorded" or "unavailable" (the read failed; try again).

function identitySection(st, doc) {
  return {
    status: 'ok',
    id: st.id,
    name: doc.name,
    station_number: doc.station_number || null,
    awrc_number: doc.awrc_number || null,
    urbs_label: doc.urbs_label || null,
    alert2_station_id: doc.alert2_station_id ?? null,
    legacy_unit_id: doc.legacy_unit_id ?? null,
    arro_site: doc.site || null,
    owner: doc.owner || null,
    owner_note: doc.owner ? null : 'No owner recorded on the station; the SLS entry (service_level) names one where it lists the station.',
    enabled: doc.enabled !== false,
    // Whether it is only proposed — where a station is meant to go, not yet
    // built or numbered — what kind it is or is to be (a meganet.station_type
    // code), and the year it is proposed for (0039).
    proposed: doc.proposed === true,
    station_type: doc.station_type || null,
    proposed_year: doc.proposed_year ?? null,
    // Taken out of service, its readings and record kept (0125).
    decommissioned: doc.decommissioned === true,
    decommissioned_year: doc.decommissioned_year ?? null,
    antenna_height_m: doc.antenna_height_m ?? null,
    roles: doc.roles || [],
    kinds: stationKinds(doc),
    location_types: doc.location_types || [],
    inspection_config_key: doc.inspection_config_key || null,
    register_notes: doc.notes || null,
    updated_at: st.updated_at,
    source: 'meganet.station_json',
  };
}

function locationSection(doc, cats, hubs) {
  const ahd = num(doc.elevation_ahd);
  const catRows = (doc.catchment_ids || []).map(id => {
    const c = cats && cats.get(id);
    return c ? stripNulls({ id, name: c.name, basin_no: c.basin_no, region: c.region, division: c.division,
      division_no: c.division_no, area_sqkm: num(c.area_sqkm) }) : { id };
  });
  const hub = doc.hub_id ? stripNulls({ id: doc.hub_id, name: hubs && hubs.get(doc.hub_id)?.name }) : null;
  return {
    status: num(doc.lat) != null ? 'ok' : 'not recorded',
    lat: num(doc.lat),
    lon: num(doc.lon),
    coordinates: 'decimal degrees, as recorded in the station register',
    elevation_ahd_m: ahd,
    elevation_source: elevationBasis(ahd, doc.elevation_source),
    elevation_note: ahd == null
      ? 'No height is recorded for this station.'
      : (doc.elevation_source
        ? 'Modelled from a digital elevation model via Geoscience Australia\'s Elvis — not a survey.'
        : 'A surveyed height (the register records a source only for modelled ones).'),
    lga: doc.lga || null,
    basin: doc.basin || null,
    stream: doc.stream || null,
    catchments: catRows,
    catchment_note: catRows.length ? 'Point-in-polygon against the 77 Queensland drainage basins.'
      : 'In no Queensland drainage basin (most such stations are in another state).',
    hub,
    source: 'meganet.station_json; meganet.catchment and meganet.hub for the names',
  };
}

function healthSection(rows) {
  if (!rows.length) {
    return {
      status: 'not recorded',
      detail: 'Flood-Net has not heard from this station directly (no MQTT status and no ingest batch). Most stations report through the Bureau\'s own systems rather than Flood-Net\'s ingest, so this says nothing about whether the station works.',
      source: 'meganet.station_health',
    };
  }
  const r = rows[0];
  return stripNulls({
    status: 'ok',
    online: r.online,
    since: r.since,
    last_seen_at: r.last_seen_at,
    last_reading_at: r.last_reading_at,
    minutes_since_seen: round(num(r.minutes_since_seen), 0),
    minutes_since_reading: round(num(r.minutes_since_reading), 0),
    reported_by: r.reported_by,
    last_status: r.last_status && Object.keys(r.last_status).length ? r.last_status : null,
    note: '"online" is what the broker last said, not a verdict; apply your own threshold to minutes_since_seen.',
    source: 'meganet.station_health',
  });
}

function sensorTypesByAlert(doc) {
  const m = new Map();
  for (const s of doc.sensors || []) {
    if (s.alert_id == null) continue;
    if (!m.has(s.alert_id)) m.set(s.alert_id, []);
    if (!m.get(s.alert_id).includes(s.type)) m.get(s.alert_id).push(s.type);
  }
  return m;
}

function dailySummarySection(rows, doc, fromDate, toDate, days) {
  if (!rows.length) {
    return {
      status: 'not recorded',
      window: { from: fromDate, to: toDate, days },
      detail: `No telemetry for this station was ingested into Flood-Net in the last ${days} days. Flood-Net holds only what reaches its own ingest; most stations' records live in the Bureau's systems.`,
      source: 'meganet.reading_daily',
    };
  }
  const types = sensorTypesByAlert(doc);
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.addr)) groups.set(r.addr, []);
    groups.get(r.addr).push(r);
  }
  const channels = [...groups.entries()].map(([addr, rs]) => {
    const minOf = k => { const v = rs.map(x => num(x[k])).filter(x => x != null); return v.length ? Math.min(...v) : null; };
    const maxOf = k => { const v = rs.map(x => num(x[k])).filter(x => x != null); return v.length ? Math.max(...v) : null; };
    const last = rs[rs.length - 1];
    const alertId = num(rs[0].alert_id);
    return stripNulls({
      addr,
      alert_id: alertId,
      channel: rs[0].channel || null,
      sensor_types: alertId != null ? (types.get(alertId) || null) : null,
      unit: rs.find(x => x.unit)?.unit || null,
      days_with_data: rs.length,
      readings: rs.reduce((s, x) => s + (num(x.n) || 0), 0),
      duplicate_copies: rs.reduce((s, x) => s + (num(x.n_dup) || 0), 0),
      first_day: rs[0].bucket,
      last_day: last.bucket,
      last_reading_at: last.last_ts,
      raw: stripNulls({ min: minOf('raw_min'), max: maxOf('raw_max'), last: num(last.raw_last) }),
      value: rs.some(x => x.val_last != null) ? stripNulls({ min: minOf('val_min'), max: maxOf('val_max'), last: num(last.val_last) }) : null,
    });
  });
  return {
    status: 'ok',
    window: { from: fromDate, to: toDate, days, basis: 'UTC days' },
    channels,
    note: 'raw is as transmitted (an ALERT count, or an engineering value for a source without counts); value is the converted figure where Flood-Net had a conversion. A rainfall accumulator counts tips: its raw.last is a counter, not a day\'s rain.',
    source: 'meganet.reading_daily',
  };
}

const INSPECTION_VIEWS = [
  ['power', 'inspection_chart_power', 'battery_existing_v,battery_existing_v_under_load,lithium_battery_v,dp_existing_v,consumption_standby_ma,consumption_transmit_ma,consumption_sleep_ma,consumption_operating_ma,consumption_interrogation_ma,telephone_socket_v,solar_output_v,solar_short_circuit_ma,solar_regulator_v,solar_charge_current_ma,solar_step_up_v,mains_charge_current_ma,mains_regulated_v'],
  ['radio', 'inspection_chart_radio', 'tx_size_w,tx_deviation_khz,existing_frequency_mhz,existing_forward_w,existing_reflected_w,existing_swr,replacement_forward_w,replacement_reflected_w,replacement_swr'],
  ['data', 'inspection_chart_data', 'phase,rssi_dbm,gas_pressure_kpa,dp_counter'],
  ['fade_margin', 'inspection_chart_fade_margin', 'phase,load_db'],
  ['gas', 'inspection_chart_gas', 'existing_cylinder_pressure_kpa,replacement_cylinder_pressure_kpa,existing_feed_pressure_kpa,existing_bubble_rate_bpm,compressor_pump_cycle_from_kpa,consumption_kpa_per_month'],
  ['water_level', 'inspection_chart_water_level', 'shaft_encoder_increments_per_rev'],
];

async function inspectionsSection(rc, id) {
  const src = 'meganet.inspection_chart_visit and the six inspection_chart_* views (numbers only)';
  const { rows: visits } = await rc.up.select('inspection_chart_visit', [
    ['select', 'id,inspected_on,date_precision,origin'], ['station_id', `eq.${id}`],
    ['order', 'inspected_on.desc.nullslast'], ['limit', 500]]);
  if (!visits.length) {
    return { status: 'not recorded', detail: 'No site inspection visits are recorded for this station.', source: src };
  }
  const dated = visits.filter(v => v.inspected_on);
  const recent = dated.slice(0, 3);
  const ids = recent.map(v => v.id);
  const numbers = {};
  if (ids.length) {
    const got = await Promise.all(INSPECTION_VIEWS.map(([key, view, cols]) => settle(
      rc.up.select(view, [['select', `inspection_id,${cols}`], ['inspection_id', `in.${pgList(ids)}`]]))));
    INSPECTION_VIEWS.forEach(([key], i) => { numbers[key] = got[i]; });
  }
  const failed = Object.entries(numbers).filter(([, r]) => !r.ok).map(([k]) => k);
  const rowsFor = (key, vid) => (numbers[key] && numbers[key].ok ? numbers[key].value.rows.filter(r => r.inspection_id === vid) : []);
  const clean = r => { const o = stripNulls({ ...r }); delete o.inspection_id; return Object.keys(o).length ? o : null; };
  const recent_visits = recent.map(v => {
    const byPhase = (key, field) => {
      const out = {};
      for (const r of rowsFor(key, v.id)) {
        const p = r.phase || 'unspecified';
        if (field) { const x = num(r[field]); if (x != null) out[p] = out[p] == null ? x : Math.max(out[p], x); } else { const c = clean(r); if (c) { delete c.phase; out[p] = c; } }
      }
      return Object.keys(out).length ? out : null;
    };
    return stripNulls({
      date: v.inspected_on,
      date_precision: v.date_precision,
      origin: v.origin,
      power: clean(rowsFor('power', v.id)[0] || {}),
      radio: clean(rowsFor('radio', v.id)[0] || {}),
      data_by_phase: byPhase('data'),
      fade_margin_db_by_phase: byPhase('fade_margin', 'load_db'),
      gas: clean(rowsFor('gas', v.id)[0] || {}),
      water_level: clean(rowsFor('water_level', v.id)[0] || {}),
    });
  });
  return stripNulls({
    status: 'ok',
    visits_recorded: visits.length,
    first_visit: dated.length ? dated[dated.length - 1].inspected_on : null,
    last_visit: dated.length ? stripNulls({ date: dated[0].inspected_on, date_precision: dated[0].date_precision, origin: dated[0].origin }) : null,
    recent_visits,
    note: 'Numbers only: remarks, the inspector and any free text are not public. date_precision says how much of the date the record claims; origin tells a sheet typed into Flood-Net from one imported from the historical workbook.',
    unavailable: failed.length ? failed : null,
    source: src,
  });
}

async function nearbySection(rc, doc, id) {
  const lat = num(doc.lat), lon = num(doc.lon);
  if (lat == null || lon == null) {
    return { status: 'not recorded', detail: 'The station has no recorded position.', source: 'meganet.station' };
  }
  let found = [];
  for (const span of [0.25, 1, 3]) {
    const dLon = span / Math.max(0.01, Math.cos(lat * Math.PI / 180));
    const { rows } = await rc.up.select('station', [
      ['select', 'id,name,station_number,lat,lon,roles,location_types,alert_ids,stream,proposed'], ['deleted_at', 'is.null'],
      ['lat', `gte.${round(lat - span, 6)}`], ['lat', `lte.${round(lat + span, 6)}`],
      ['lon', `gte.${round(lon - dLon, 6)}`], ['lon', `lte.${round(lon + dLon, 6)}`], ['limit', 1000]]);
    found = rows.filter(r => r.id !== id && num(r.lat) != null && num(r.lon) != null);
    if (found.length >= 5) break;
  }
  const nearest = found
    .map(r => ({ r, d: haversineKm(lat, lon, num(r.lat), num(r.lon)) }))
    .sort((a, b) => a.d - b.d || (a.r.id < b.r.id ? -1 : 1))
    .slice(0, 5)
    .map(({ r, d }) => {
      const b = bearingDeg(lat, lon, num(r.lat), num(r.lon));
      // A proposed neighbour (0039) is where one is meant to go, and says so.
      return { id: r.id, name: r.name, station_number: r.station_number || null, distance_km: round(d, 2),
        bearing_deg: Math.round(b), direction: compass(b), kinds: stationKinds(r), roles: r.roles || [],
        proposed: r.proposed === true };
    });
  return nearest.length
    ? { status: 'ok', stations: nearest, note: 'Great-circle distance and initial bearing from this station.', source: 'meganet.station' }
    : { status: 'not recorded', detail: 'No other live station within about 330 km.', source: 'meganet.station' };
}

// The station's ALERT addresses and the repeaters whose recorded pass ranges
// cover them (exclusions honoured): { addrs, passRead, listening: Map(repeater
// → addresses) }. One read, shared by the dossier's radio and ACMA sections;
// it never throws — a failed read is passRead.ok false.
async function relayContext(rc, doc, id) {
  const addrs = uniq([...flattenAlertIds(doc.alert_ids),
    ...(doc.sensors || []).map(s => num(s.alert_id)).filter(x => Number.isInteger(x))]).slice(0, 12);
  const passRead = addrs.length ? await settle(rc.up.select('pass_range', [['select', 'repeater_id,kind,lo,hi'],
    ['or', `(${addrs.map(a => `and(lo.lte.${a},hi.gte.${a})`).join(',')})`], ['limit', 1000]])) : null;
  const listening = new Map();
  if (passRead && passRead.ok) {
    const byRep = new Map();
    for (const r of passRead.value.rows) {
      if (!byRep.has(r.repeater_id)) byRep.set(r.repeater_id, []);
      byRep.get(r.repeater_id).push(r);
    }
    for (const [rep, ranges] of byRep) {
      if (rep === id) continue;
      const covered = a => ranges.some(r => r.kind === 'pass' && r.lo <= a && a <= r.hi)
                        && !ranges.some(r => r.kind === 'exclusion' && r.lo <= a && a <= r.hi);
      const passes = addrs.filter(covered);
      if (passes.length) listening.set(rep, passes);
    }
  }
  return { addrs, passRead, listening };
}

async function radioSection(rc, doc, id, networks, rmSystems, relayP = relayContext(rc, doc, id)) {
  const [{ addrs, passRead, listening }, linkRead] = await Promise.all([
    relayP,
    settle(rc.up.select('link_fade_margin', [['select',
      'station_a_id,station_b_id,kind,margin_db,margin_ab_db,margin_ba_db,distance_km,freq_mhz,verdict,band,model,computed_at'],
      ['or', `(station_a_id.eq.${pgQuote(id)},station_b_id.eq.${pgQuote(id)})`], ['order', 'margin_db.asc'], ['limit', 50]])),
  ]);
  const links = linkRead.ok ? linkRead.value.rows : [];
  const otherIds = uniq([...listening.keys(), ...links.map(l => (l.station_a_id === id ? l.station_b_id : l.station_a_id))]).slice(0, 60);
  let names = new Map();
  if (otherIds.length) {
    const got = await settle(rc.up.select('station', [['select', 'id,name,station_number,lat,lon'], ['id', `in.${pgList(otherIds)}`]]));
    if (got.ok) names = byKey(got.value.rows);
  }
  const lat = num(doc.lat), lon = num(doc.lon);
  const describe = sid => {
    const s = names.get(sid);
    const d = s && lat != null && num(s.lat) != null ? round(haversineKm(lat, lon, num(s.lat), num(s.lon)), 2) : null;
    return stripNulls({ id: sid, name: s ? s.name : null, station_number: s ? s.station_number || null : null, distance_km: d });
  };

  let repeaters_listening;
  if (!addrs.length) repeaters_listening = { status: 'not recorded', detail: 'The station has no ALERT addresses to relay.' };
  else if (!passRead.ok) repeaters_listening = unavailable(passRead.error, 'meganet.pass_range');
  else if (!listening.size) repeaters_listening = { status: 'not recorded', detail: 'No recorded repeater pass range covers this station\'s ALERT addresses.', addresses: addrs };
  else {
    repeaters_listening = {
      status: 'ok',
      addresses: addrs,
      repeaters: [...listening.entries()].map(([rep, passes]) => ({ ...describe(rep), passes_addresses: passes }))
        .sort((a, b) => (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9)).slice(0, 20),
      note: 'From recorded pass ranges (meganet.pass_range, exclusions honoured): a repeater listed passes the address; whether it hears this station depends on the radio path.',
      source: 'meganet.pass_range',
    };
  }

  const link_margins = !linkRead.ok ? unavailable(linkRead.error, 'meganet.link_fade_margin')
    : (links.length ? {
      status: 'ok',
      links: links.map(l => stripNulls({
        other_station: describe(l.station_a_id === id ? l.station_b_id : l.station_a_id),
        kind: l.kind, margin_db: num(l.margin_db), margin_ab_db: num(l.margin_ab_db), margin_ba_db: num(l.margin_ba_db),
        distance_km: num(l.distance_km), freq_mhz: num(l.freq_mhz), verdict: l.verdict, band: l.band, model: l.model,
        computed_at: l.computed_at,
      })),
      note: 'Modelled in the app (Longley–Rice over sampled terrain) and saved; margin_db is one way, the way the traffic runs (field station to repeater, repeater to base), and margin_ab_db / margin_ba_db are station_a to station_b and back. Stale if either end has moved since computed_at.',
      source: 'meganet.link_fade_margin',
    } : { status: 'not recorded', detail: 'No modelled link margin has been saved for a link to or from this station.', source: 'meganet.link_fade_margin' });

  const rm = rmSystems ? rmSystems.get(doc.rm_system_id) : null;
  return {
    status: 'ok',
    radio_networks: (doc.radio_network_ids || []).map(nid => ({ id: nid, name: networks ? (networks.get(nid)?.name || null) : null })),
    rm_system: rm ? stripNulls({ ...rm }) : (doc.rm_system_id != null ? { id: doc.rm_system_id } : null),
    alert_ids: doc.alert_ids || {},
    alert2_station_id: doc.alert2_station_id ?? null,
    satcom: doc.satcom || null,
    repeater: doc.repeater ? { status: 'ok', ...doc.repeater } : { status: 'not recorded', detail: 'Not a repeater: no repeater record.' },
    frequencies: nonEmpty(doc.frequencies) ? { status: 'ok', items: doc.frequencies }
      : { status: 'not recorded', detail: doc.repeater ? 'No frequencies beyond the repeater\'s own pair.' : 'No frequencies recorded.' },
    repeaters_listening,
    link_margins,
    source: 'meganet.station_json; meganet.radio_network and meganet.rm_system for the names',
  };
}

// meganet.station_type's four (0039), in the words a sentence needs — the
// app's STATION_TYPE_LABEL (core.js), with its article.
const STATION_TYPE_WORDS = {
  auto_water_level: 'an automatic water level station',
  auto_rain_gauge: 'an automatic rain gauge',
  manual_water_level: 'a manual water level station',
  manual_rain_gauge: 'a manual rain gauge',
};

function summaryLines(doc, d) {
  const lines = [];
  const kinds = stationKinds(doc);
  const where = [
    d.location.catchments?.[0]?.name ? `${d.location.catchments[0].name} catchment` : null,
    doc.lga || null,
  ].filter(Boolean).join(', ');
  lines.push(`${doc.name}${doc.station_number ? ` (Bureau number ${doc.station_number})` : ''} is a `
    + `${kinds.length ? kinds.join(' and ') : 'field'} station${where ? ` in the ${where}` : ''}`
    + `${d.location.hub?.name ? `, maintained from the ${d.location.hub.name}` : ''}.`);
  // A proposal says so next (0039): everything after it is about where a
  // station would be, not where one is.
  if (doc.proposed === true) {
    const type = STATION_TYPE_WORDS[doc.station_type];
    lines.push(`It is proposed, not yet established${type ? `: ${type}` : ''}`
      + `${doc.proposed_year ? `, proposed for ${doc.proposed_year}` : ''}`
      + `${doc.station_number ? '' : ', with no Bureau number until it is'}.`);
  }
  // A decommissioned station says so as early (0125): it is not reporting
  // because it was taken out, not because something is wrong with it.
  if (doc.decommissioned === true) {
    lines.push(`It is decommissioned${doc.decommissioned_year ? ` (since ${doc.decommissioned_year})` : ''}: taken out of service,`
      + ' with its readings and record kept. It is not expected to report, and no radio path runs through it.');
  }
  if (d.location.elevation_ahd_m != null) lines.push(`Ground height ${d.location.elevation_ahd_m} m AHD (${d.location.elevation_source}).`);
  const sl = d.service_level;
  if (sl.status === 'ok') {
    for (const e of sl.entries) {
      lines.push(`Service Level Specification (${e.jurisdiction}${e.edition ? ` v${e.edition}` : ''}): `
        + `gauge type ${e.gauge_type || 'not stated'}, data type ${e.data_type || 'not stated'}, `
        + `priority ${e.priority || 'not stated'}, owner ${e.owner || 'not stated'}.`);
    }
  }
  const fc = d.flood_levels.flood_classes;
  if (fc.status === 'ok') {
    const c = fc.current;
    const parts = [['minor', c.minor_m], ['moderate', c.moderate_m], ['major', c.major_m]].filter(([, v]) => v != null).map(([k, v]) => `${k} ${v} m`);
    if (parts.length) lines.push(`Flood classes (${c.as_at || 'undated'}): ${parts.join(', ')} on the gauge.`);
  }
  const aep = d.flood_levels.aep_levels;
  if (aep.status === 'ok' && aep.selected.aep_1_m != null) lines.push(`Modelled 1% AEP level ${aep.selected.aep_1_m} m AHD (indicative, confidence ${aep.selected.confidence ?? 'n/a'} of 9).`);
  // The ACMA licences recorded for it, and what the register says of them —
  // the section's own first lines, when there is a licence to speak of.
  if (d.acma && d.acma.status === 'ok' && d.acma.recorded.status === 'ok') {
    lines.push(...d.acma.summary.filter(l => /^Flood-Net records|^(It is|All \d+ are|\d+ of them (is|are)) in the register/.test(l)).slice(0, 2));
  }
  const insp = d.inspections;
  if (insp.status === 'ok' && insp.last_visit) lines.push(`${insp.visits_recorded} site visit(s) recorded; the last on ${insp.last_visit.date}.`);
  if (d.telemetry.health.status === 'ok') lines.push(`Flood-Net last heard from it at ${d.telemetry.health.last_seen_at}.`);
  return lines;
}

async function dossierEndpoint(rc, rawId) {
  const st = await loadStationDoc(rc, rawId);
  const doc = st.doc;
  const id = st.id;
  const days = 30;                       // UTC dates, today included
  const toDate = new Date(rc.now).toISOString().slice(0, 10);
  const fromDate = new Date(rc.now - (days - 1) * 86400000).toISOString().slice(0, 10);
  // The pass ranges over its addresses: read once, for the radio section's
  // repeaters listening and the ACMA section's relayed_by.
  const relayP = relayContext(rc, doc, id);

  const [sls, health, daily, cats, hubs, nets, rms, slsDocs, fv, indexes] = await Promise.all([
    settle(slsRowsFor(rc, id)),
    settle(healthRowsFor(rc, id)),
    settle(rc.up.select('reading_daily', [['select',
      'addr,alert_id,station_number,channel,bucket,n,n_dup,unit,raw_min,raw_max,raw_last,val_min,val_max,val_last,first_ts,last_ts'],
      ['station_id', `eq.${id}`], ['bucket', `gte.${fromDate}`], ['order', 'addr.asc,bucket.asc'], ['limit', 1000]])),
    settle(catchmentsOf(rc)),
    settle(hubsOf(rc)),
    settle(networksOf(rc)),
    settle(rmSystemsOf(rc)),
    settle(slsDocsOf(rc)),
    floodVocab(rc),
    settle(bureauIndexOf(rc)),
  ]);
  const indexBy = indexes.ok ? byKey(indexes.value, 'code') : new Map();
  // The radio path takes its measured margins from the inspections section,
  // so it costs the dossier no read of its own for them.
  const inspP = inspectionsSection(rc, id);
  const [inspections, nearby, radio, acma, radioPath] = await Promise.all([
    settle(inspP),
    settle(nearbySection(rc, doc, id)),
    settle(radioSection(rc, doc, id, nets.ok ? byKey(nets.value) : null, rms.ok ? byKey(rms.value) : null, relayP)),
    settle(acmaSection(rc, st, relayP)),
    settle(radioPathSection(rc, st, settle(inspP.then(measuredFromInspections)))),
  ]);

  const slsRows = sls.ok ? sls.value : [];
  const d = {
    identity: identitySection(st, doc),
    location: locationSection(doc, cats.ok ? byKey(cats.value) : null, hubs.ok ? byKey(hubs.value) : null),
    networks_and_radio: radio.ok ? radio.value : unavailable(radio.error),
    telemetry: {
      status: 'ok',
      sensors: nonEmpty(doc.sensors) ? { status: 'ok', items: doc.sensors }
        : { status: 'not recorded', detail: 'No ARRO sensor records for this station.' },
      alert_ids: doc.alert_ids || {},
      satcom: !!(doc.satcom && doc.satcom.enabled),
      tbrg_bucket_size_mm: doc.TBRGbucketSize ?? null,
      health: health.ok ? healthSection(health.value) : unavailable(health.error, 'meganet.station_health'),
      recent_daily: daily.ok ? dailySummarySection(daily.value.rows, doc, fromDate, toDate, days)
        : unavailable(daily.error, 'meganet.reading_daily'),
      source: 'meganet.station_json (sensors, addresses); station_health; reading_daily',
    },
    service_level: sls.ok ? buildServiceLevel(doc, slsRows, slsDocs.ok ? slsDocs.value : []) : unavailable(sls.error, 'meganet.sls_location'),
    bureau_listings: nonEmpty(doc.bureau_listings) ? {
      status: 'ok',
      items: doc.bureau_listings.map(l => stripNulls({ ...l, index: indexBy.get(String(l.section))?.title || null })),
      note: 'Which of the Bureau\'s Queensland flood warning station indexes list the station: 1 FloodWarn rainfall, 2 daily rainfall, 3 river height.',
      source: 'meganet.station_bureau_listing',
    } : { status: 'not recorded', detail: 'None of the Bureau\'s Queensland station indexes (Sections 1–3) lists this station.' },
    flood_levels: buildFloodLevels(doc, slsRows, fv),
    inspections: inspections.ok ? inspections.value : unavailable(inspections.error, 'meganet.inspection_chart_*'),
    nearby_stations: nearby.ok ? nearby.value : unavailable(nearby.error, 'meganet.station'),
    acma: acma.ok ? acma.value : unavailable(acma.error, ACMA_FILE_WORDS),
    radio_path: radioPath.ok ? radioPath.value
      : unavailable(radioPath.error, 'meganet.link_fade_margin; meganet.station / repeater / pass_range'),
  };
  if (!sls.ok) d.flood_levels.sls_flood_classes = unavailable(sls.error, 'meganet.sls_location');

  const slsEditions = slsDocs.ok ? slsDocs.value.map(slsEdition) : [];
  return {
    dossier_version: '1',
    id,
    ...(st.resolved_from ? { resolved_from: st.resolved_from } : {}),
    name: doc.name,
    generated_at: new Date().toISOString(),
    summary: summaryLines(doc, d),
    ...d,
    sources: [
      { relation: 'meganet.station_json', what: 'the station register record', updated_at: st.updated_at },
      { relation: 'meganet.sls_location / meganet.sls_doc', what: 'the Service Level Specifications for Queensland, and for New South Wales and the ACT',
        edition: slsEditions.length ? slsEditions.map(e => e.title || `${e.jurisdiction} version ${e.version}`).join('; ') : null },
      { relation: 'meganet.station_flood_class / station_crossing / station_gauge_survey / station_flood_effect / station_bureau_listing',
        what: 'the Bureau\'s Queensland flood warning station lists (Sections 1–6, 9), dated by as_at' },
      { relation: 'meganet.station_aep_level', what: 'QLD and NSW AEP level workbooks (modelled, indicative)' },
      { relation: 'meganet.station_health', what: 'what Flood-Net\'s own ingest last heard' },
      { relation: 'meganet.reading_daily', what: `daily rollups of telemetry ingested into Flood-Net, last ${days} UTC days` },
      { relation: 'meganet.inspection_chart_*', what: 'numbers recorded at site visits (no remarks)' },
      { relation: 'meganet.pass_range / meganet.link_fade_margin', what: 'repeater pass ranges, saved modelled link margins and the radio path to a base station' },
      { relation: 'meganet.station / catchment / hub / radio_network / rm_system', what: 'nearby stations and reference names' },
      { file: LICENSING_PATH, what: 'the ACMA Register of Radiocommunications Licences, as the weekly extract Flood-Net keeps (CC BY 4.0)',
        source_date: acma.ok ? acma.value.register_extract.source_date : null },
    ],
    links: stationLinks(rc, id),
    disclaimer: DISCLAIMER,
  };
}

// ── GET /api/v1/stations/{id}/readings ───────────────────────────────────────

const READING_SELECT = {
  raw: 'addr,alert_id,station_number,channel,reading_ts,received_at,value_raw,value,unit,quality,path,dup_count,dup_paths,'
    + 'freq_mhz,rssi_dbm,level_dbfs,snr_db',
  hourly: 'addr,alert_id,channel,bucket,n,n_dup,unit,raw_min,raw_max,raw_mean,raw_last,val_min,val_max,val_mean,val_last,first_ts,last_ts',
  daily: 'addr,alert_id,channel,bucket,n,n_dup,unit,raw_min,raw_max,raw_mean,raw_last,val_min,val_max,val_mean,val_last,first_ts,last_ts',
};
const READING_TABLE = { raw: 'reading', hourly: 'reading_hourly', daily: 'reading_daily' };

function parseInstant(v, name) {
  const s = String(v).trim();
  if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(s)) {
    throw bad(`"${name}" must be an ISO 8601 date or date-time, e.g. 2026-09-01 or 2026-09-01T06:00:00Z.`);
  }
  // No zone given means UTC — the Worker's clock, and the daily rollups' days.
  let iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s.replace(' ', 'T');
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(iso)) iso += 'Z';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) throw bad(`"${name}" is not a real date.`);
  return t;
}

async function readingsEndpoint(rc, rawId, params) {
  const notes = [];
  const resolution = parseEnum(params.resolution, 'resolution', ['raw', 'hourly', 'daily']) || 'hourly';
  const maxDays = LIMITS.windowMaxDays[resolution];
  const to = params.to !== undefined ? parseInstant(params.to, 'to') : rc.now;
  const from = params.from !== undefined ? parseInstant(params.from, 'from')
    : to - LIMITS.windowDefaultDays[resolution] * 86400000;
  if (from >= to) throw bad('"from" must be before "to".');
  if (to > rc.now + 86400000) throw bad('"to" is more than a day in the future.');
  const spanDays = (to - from) / 86400000;
  if (spanDays > maxDays + 1e-9) {
    throw bad(`A ${resolution} window may span at most ${maxDays} days; this one spans ${round(spanDays, 1)}. `
      + (resolution === 'raw' ? 'Use resolution=hourly or daily, or a shorter window.'
        : resolution === 'hourly' ? 'Use resolution=daily, or a shorter window.' : 'Ask for a shorter window.'));
  }
  const limit = parseIntParam(params.limit, 'limit', { min: 1, max: LIMITS.readingsMax, dflt: LIMITS.readingsDefault, clampMax: true }, notes);
  const offset = parseIntParam(params.offset, 'offset', { min: 0, max: 1000000, dflt: 0 });

  const resolved = await resolveStationRow(rc, rawId, 'id,name,station_number,sensor(type,alert_id)');
  const station = resolved.row;
  const id = station.id;
  const sensors = station.sensor || [];

  let addrs = null;
  if (params.channel !== undefined) {
    const c = String(params.channel).trim();
    if (/^a:\d{1,5}$/.test(c) || /^s:[^\s"\\]{1,80}$/.test(c)) addrs = [c];
    else if (/^\d{1,5}$/.test(c)) addrs = [`a:${Number(c)}`];
    else {
      const want = c.toLowerCase();
      addrs = uniq(sensors.filter(s => (s.type || '').toLowerCase() === want && s.alert_id != null).map(s => `a:${s.alert_id}`));
      if (!addrs.length) {
        throw bad(`"channel" must be an ALERT address (6128 or a:6128), a satellite/cellular address (s:<number>/<channel>) or one of this station's sensor types with an ALERT address: ${uniq(sensors.filter(s => s.alert_id != null).map(s => s.type)).join(', ') || 'none'}.`);
      }
    }
  }

  const tcol = resolution === 'raw' ? 'reading_ts' : 'bucket';
  const asBound = t => (resolution === 'daily' ? new Date(t).toISOString().slice(0, 10) : new Date(t).toISOString());
  const pairs = [
    ['select', READING_SELECT[resolution]],
    ['station_id', `eq.${id}`],
    [tcol, `gte.${asBound(from)}`],
    [tcol, resolution === 'daily' ? `lte.${asBound(to)}` : `lt.${asBound(to)}`],
    ...(addrs ? [['addr', `in.${pgList(addrs)}`]] : []),
    ['order', `${tcol}.asc,addr.asc`],
  ];
  const rows = [];
  let total = null;
  while (rows.length < limit) {
    const want = Math.min(LIMITS.upstreamPageRows, limit - rows.length);
    const got = await rc.up.select(READING_TABLE[resolution],
      [...pairs, ['limit', want], ['offset', offset + rows.length]], { count: total === null });
    if (total === null) total = got.total;
    rows.push(...got.rows);
    if (!got.rows.length || (total != null && offset + rows.length >= total)) break;
    if (total == null && got.rows.length < want) break;
  }

  const types = new Map();
  for (const s of sensors) {
    if (s.alert_id == null) continue;
    const k = `a:${s.alert_id}`;
    if (!types.has(k)) types.set(k, []);
    if (!types.get(k).includes(s.type)) types.get(k).push(s.type);
  }
  const channels = {};
  for (const r of rows) {
    if (!channels[r.addr]) channels[r.addr] = stripNulls({ sensor_types: types.get(r.addr) || null, unit: r.unit || null, alert_id: r.alert_id ?? null, channel: r.channel || null });
  }
  const names = resolution === 'raw' && rows.some(r => r.path) ? await baseNamesOf(rc) : NO_BASE_NAMES;
  const shaped = rows.map(r => (resolution === 'raw'
    ? stripNulls({ t: r.reading_ts, addr: r.addr, value_raw: num(r.value_raw), value: num(r.value), unit: r.unit,
        quality: r.quality, received_at: r.received_at, base_station: baseOfPath(names, r.path), path: r.path,
        dup_count: r.dup_count || null, copy_paths: copyPaths(r),
        freq_mhz: num(r.freq_mhz), rssi_dbm: num(r.rssi_dbm), level_dbfs: num(r.level_dbfs), snr_db: num(r.snr_db) })
    : stripNulls({ t: r.bucket, addr: r.addr, n: r.n, raw_min: num(r.raw_min), raw_max: num(r.raw_max),
        raw_mean: num(r.raw_mean), raw_last: num(r.raw_last), val_min: num(r.val_min), val_max: num(r.val_max),
        val_mean: num(r.val_mean), val_last: num(r.val_last), unit: r.unit, first_ts: r.first_ts, last_ts: r.last_ts })));
  if (!shaped.length) {
    notes.push('No readings in this window. Flood-Net holds only telemetry ingested into it (docs/ingest-http.md, docs/ingest-mqtt.md); most stations report through the Bureau\'s own systems. Raw readings are kept about two years; hourly and daily rollups are kept indefinitely.');
  }
  if (resolution === 'daily') notes.push('Daily buckets are UTC dates.');
  const nextOffset = offset + shaped.length;
  const more = total != null ? nextOffset < total : shaped.length === limit;
  const nextParams = {};
  for (const k of ['from', 'to', 'resolution', 'channel', 'limit']) if (params[k] !== undefined) nextParams[k] = params[k];
  if (params.from === undefined) nextParams.from = new Date(from).toISOString();
  if (params.to === undefined) nextParams.to = new Date(to).toISOString();
  return {
    id,
    ...(resolved.resolved_from ? { resolved_from: resolved.resolved_from } : {}),
    name: station.name,
    resolution,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    count: shaped.length,
    total: total ?? null,
    limit,
    offset,
    next: shaped.length && more ? pageLink(rc, `/stations/${encodeURIComponent(id)}/readings`, nextParams, nextOffset) : null,
    channels,
    rows: shaped,
    notes,
    source: `meganet.${READING_TABLE[resolution]}`,
    generated_at: new Date().toISOString(),
  };
}

// ── GET /api/v1/readings/latest ──────────────────────────────────────────────
// "What is every gauge saying now?" in one call, where the route above would
// have an agent page through it station by station. One row per station Flood-
// Net holds a reading for: each of its channels' newest reading and how old it
// is, optionally only one radio network, basin, kind or bounding box.
//
// The newest reading per address is DISTINCT ON, which PostgREST cannot say,
// so it is a view, meganet.reading_latest (0057). Since 0086 the view reads a
// table a trigger on meganet.reading keeps — one row per address — rather
// than walking every address on each read, which had grown to 3.2 s at 6,700
// addresses, past anon's 3 s statement timeout, so the route timed out
// whatever the filters. Until 0057 is applied to the live database this route
// answers 503 naming it (ARRIVES_WITH).
//
// A filter that leaves at most three hundred stations (a box around a site, a
// network) is four quick reads: those stations' ids; their addresses' newest
// readings, by station id; how many addresses no station can be named for;
// the page's stations. Otherwise, a bounded handful:
//   1. every address's newest reading (a read per thousand addresses);
//   2. the stations those belong to, live and matching the filters, asked for
//      by id a hundred to a read — while that is at most three reads;
//   3. past that, the filtered station table's ids instead (≤ 5 reads, at
//      today's 4,900 stations), then only the page's stations by id.
// Stations come in id order — stable from one page to the next, which an order
// by recency would not be while readings arrive.

export const LATEST_PARAMS = ['network', 'basin', 'type', 'bbox', 'format', 'limit', 'offset'];

const LATEST_SELECT = 'addr,alert_id,a2_station,a2_sensor,channel,station_id,reading_ts,received_at,'
  + 'value_raw,value,unit,quality,path,dup_count,freq_mhz,rssi_dbm,level_dbfs,snr_db';
const LATEST_STATION_SELECT = 'id,name,station_number,lat,lon,roles,location_types,alert_ids,stream,basin,'
  + 'radio_network_ids,sensor(type,alert_id,alert2_sensor_id)';
const LATEST_INLINE_READS = 3;           // step 2 by id while it takes no more reads than this; step 3 past it

function parseBbox(v) {
  if (v === undefined) return undefined;
  const parts = String(v).split(',').map(s => s.trim());
  if (parts.length !== 4 || parts.some(p => !/^-?\d+(\.\d+)?$/.test(p))) {
    throw bad('"bbox" must be four numbers, west,south,east,north in decimal degrees — longitude first, as GeoJSON '
      + 'has it — e.g. bbox=152.5,-28.2,153.6,-27.0.');
  }
  const [west, south, east, north] = parts.map(Number);
  if ([west, east].some(x => x < -180 || x > 180)) throw bad('"bbox": west and east are longitudes, -180 to 180.');
  if ([south, north].some(x => x < -90 || x > 90)) throw bad('"bbox": south and north are latitudes, -90 to 90.');
  if (west >= east) throw bad('"bbox": west must be less than east (a box across the antimeridian is not taken).');
  if (south >= north) throw bad('"bbox": south must be less than north.');
  return { west, south, east, north };
}

// Station rows by id, LIMITS.idsPerRead to a read, side by side.
async function stationRowsByIds(rc, ids, select, pairs) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += LIMITS.idsPerRead) chunks.push(ids.slice(i, i + LIMITS.idsPerRead));
  const got = await Promise.all(chunks.map(c =>
    rc.up.select('station', [['select', select], ...pairs, ['id', `in.${pgList(c)}`]])));
  return got.flatMap(g => g.rows);
}

const minutesSince = (t, now) => Math.round((now - Date.parse(t)) / 60000);

// A station and its channels' newest readings. A channel is labelled with the
// station's sensor types on that address, as /readings labels its channels.
function latestRow(st, readings, now, names = NO_BASE_NAMES) {
  const types = new Map();
  for (const s of st.sensor || []) {
    for (const addr of [s.alert_id != null ? `a:${s.alert_id}` : null,
      s.alert2_sensor_id != null ? `a2/${s.alert2_sensor_id}` : null]) {
      if (!addr) continue;
      if (!types.has(addr)) types.set(addr, []);
      if (!types.get(addr).includes(s.type)) types.get(addr).push(s.type);
    }
  }
  const typesOf = r => (r.alert_id != null ? types.get(`a:${r.alert_id}`)
    : r.a2_sensor != null ? types.get(`a2/${r.a2_sensor}`) : null) || null;
  const channels = readings.map(r => stripNulls({
    addr: r.addr,
    alert_id: r.alert_id ?? null,
    a2_station: r.a2_station ?? null,
    a2_sensor: r.a2_sensor ?? null,
    channel: r.channel || null,
    sensor_types: typesOf(r),
    t: r.reading_ts,
    minutes_since: minutesSince(r.reading_ts, now),
    value_raw: num(r.value_raw),
    value: num(r.value),
    unit: r.unit,
    quality: r.quality,
    received_at: r.received_at,
    base_station: baseOfPath(names, r.path),
    path: r.path,
    dup_count: r.dup_count || null,
    freq_mhz: num(r.freq_mhz),
    rssi_dbm: num(r.rssi_dbm),
    level_dbfs: num(r.level_dbfs),
    snr_db: num(r.snr_db),
  }));
  const newest = readings.reduce((m, r) => (m == null || Date.parse(r.reading_ts) > Date.parse(m) ? r.reading_ts : m), null);
  return {
    id: st.id,
    name: st.name,
    station_number: st.station_number || null,
    lat: num(st.lat),
    lon: num(st.lon),
    kinds: stationKinds(st),
    basin: st.basin || null,
    stream: st.stream || null,
    radio_network_ids: st.radio_network_ids || [],
    latest_at: newest,
    minutes_since_latest: newest ? minutesSince(newest, now) : null,
    channels,
  };
}

async function latestReadingsEndpoint(rc, params) {
  const notes = [];
  const f = {
    network: parseSlug(params.network, 'network'),
    basin: cleanText(params.basin, 'basin'),
    type: parseEnum(params.type, 'type', ['rain', 'river', 'repeater', 'base']),
    bbox: parseBbox(params.bbox),
    format: parseEnum(params.format, 'format', FORMATS),
    limit: parseIntParam(params.limit, 'limit', { min: 1, max: LIMITS.latestMax, dflt: LIMITS.latestDefault, clampMax: true }, notes),
    offset: parseIntParam(params.offset, 'offset', { min: 0, max: LIMITS.offsetMax, dflt: 0 }),
  };
  const echo = stripNulls({ network: f.network, basin: f.basin, type: f.type,
    bbox: f.bbox ? [f.bbox.west, f.bbox.south, f.bbox.east, f.bbox.north].join(',') : undefined,
    format: f.format, limit: f.limit, offset: f.offset });

  // The filters are /stations' own (type= the same rule as there), plus the box.
  const filters = stationFilterPairs({ basin: f.basin, network: f.network, type: f.type });
  if (f.type === 'rain' || f.type === 'river') filters.push(logicPair([TYPE_TERMS[f.type]]));
  if (f.bbox) {
    filters.push(['lat', `gte.${f.bbox.south}`], ['lat', `lte.${f.bbox.north}`],
      ['lon', `gte.${f.bbox.west}`], ['lon', `lte.${f.bbox.east}`]);
  }

  // Each step is as few round trips as it can be: the reads themselves take
  // milliseconds, the trip to the database's region a good deal longer.
  //   A filter that leaves at most three hundred stations (a box around a
  //   site, a network): 1. their ids; 2. side by side — their addresses'
  //   newest readings by station id, their rows, and how many addresses no
  //   station can be named for.
  //   Anything else: 1. side by side — which station each address was read
  //   for (the station id alone, every page at once), the live stations the
  //   filters keep, and the unattributed count; 2. side by side — the page's
  //   stations' newest readings and rows.
  const filtered = filters.length > 1;                // stationFilterPairs always holds deleted_at
  const liveIds = () => rc.up.selectAll('station', [['select', 'id'], ...filters, ['order', 'id.asc']],
    LIMITS.candidateMax, { parallel: true });
  const looseCount = () => rc.up.select('reading_latest', [['select', 'addr'], ['station_id', 'is.null'], ['limit', '1']],
    { count: true }).then(r => (r.total != null ? r.total : r.rows.length));
  const readingsOf = async ids => {
    const chunks = [];
    for (let i = 0; i < ids.length; i += LIMITS.idsPerRead) chunks.push(ids.slice(i, i + LIMITS.idsPerRead));
    const got = await Promise.all(chunks.map(c => rc.up.select('reading_latest',
      [['select', LATEST_SELECT], ['station_id', `in.${pgList(c)}`], ['order', 'addr.asc']])));
    return got.flatMap(g => g.rows);
  };
  const pageOf = list => list.slice(f.offset, f.offset + f.limit);
  const live = filtered ? await liveIds() : null;
  const few = live && !live.truncated && live.rows.length <= LIMITS.idsPerRead * LATEST_INLINE_READS
    ? live.rows.map(r => r.id) : null;

  let candidates, rows, rowsById, unattributed, exact = true;
  if (few) {
    const [got, stRows, loose] = await Promise.all([readingsOf(few),
      stationRowsByIds(rc, few, LATEST_STATION_SELECT, [['deleted_at', 'is.null']]), looseCount()]);
    const heardHere = new Set(got.map(r => r.station_id));
    rows = got;
    rowsById = byKey(stRows);
    candidates = few.filter(id => heardHere.has(id) && rowsById.has(id));
    unattributed = loose;
  } else {
    const [owned, keep, loose] = await Promise.all([
      rc.up.selectAll('reading_latest', [['select', 'station_id'], ['station_id', 'not.is.null'], ['order', 'addr.asc']],
        LIMITS.latestAddressMax, { parallel: true }),
      live || liveIds(),
      looseCount(),
    ]);
    exact = !owned.truncated && !keep.truncated;
    const liveSet = new Set(keep.rows.map(r => r.id));
    candidates = [...new Set(owned.rows.map(r => r.station_id))].filter(id => liveSet.has(id)).sort();
    unattributed = loose;
    const ids = pageOf(candidates);
    const [got, stRows] = await Promise.all([readingsOf(ids),
      ids.length ? stationRowsByIds(rc, ids, LATEST_STATION_SELECT, [['deleted_at', 'is.null']]) : []]);
    rows = got;
    rowsById = byKey(stRows);
  }
  const byStation = new Map();
  for (const r of rows) {
    if (!byStation.has(r.station_id)) byStation.set(r.station_id, []);
    byStation.get(r.station_id).push(r);
  }
  const pageIds = pageOf(candidates);
  const names = rows.some(r => r.path) ? await baseNamesOf(rc) : NO_BASE_NAMES;
  const stations = pageIds.map(id => rowsById.get(id)).filter(st => st && byStation.has(st.id))
    .map(st => latestRow(st, byStation.get(st.id), rc.now, names));

  notes.push('Telemetry ingested into Flood-Net only. Most stations report through the Bureau\'s own systems and so are not here — which says nothing about whether they work.');
  notes.push('Each channel is its address\'s newest reading that meganet.reading still holds (about two years), by the station\'s own clock; minutes_since runs from that time to now, and a negative one is a clock running ahead. Stations are in id order.');
  if (unattributed) {
    notes.push(`${unattributed} address(es) heard belong to no single live station — an ALERT address more than one station carries, or a station not in the register — so are in no row here. That count is the whole network's, whatever the filters.`);
  }
  if (!exact) {
    notes.push(`More than ${LIMITS.latestAddressMax} addresses, or ${LIMITS.candidateMax} stations, to weigh; this answer covers the first of them, and its total is a floor.`);
  }
  const total = candidates.length;
  const nextOffset = f.offset + stations.length;
  const nextParams = {};
  for (const k of LATEST_PARAMS) if (params[k] !== undefined) nextParams[k] = params[k];
  nextParams.limit = String(f.limit);
  return inFormat(f.format, {
    count: stations.length,
    total,
    total_exact: exact,
    limit: f.limit,
    offset: f.offset,
    next: stations.length && nextOffset < total ? pageLink(rc, '/readings/latest', nextParams, nextOffset) : null,
    query: echo,
    stations,
    unattributed_addresses: unattributed,
    notes,
    source: 'meganet.reading_latest (each address\'s newest reading in meganet.reading); meganet.station',
    generated_at: new Date().toISOString(),
  }, 'stations');
}

// ── GET /api/v1/readings/heard ───────────────────────────────────────────────
// "What did my base station hear?" — every reading one receiver took in, in
// the order it arrived, for a client that polls: a field app showing one base
// station live. /readings/latest cannot answer it. It keeps one reading an
// address, so a second burst between two polls is gone; and it names only the
// path of the copy that was stored, so a burst another receiver posted first
// looks as if this one never heard it — its copy is counted on the reading
// (dup_count) and its path kept beside it (dup_paths), which this route reads.
//
// A receiver is the thing in one place: the Pi, not one of its sticks. A path
// such as "serial-monitor/rpi-6dfef7f4-sdr1-152.400" is that Pi's stick 1 on
// 152.400 MHz, and its receiver is "serial-monitor/rpi-6dfef7f4" —
// sensor-values.js hostOf(), the app's own rule. `receiver` may be given
// whole or by its last part ("rpi-6dfef7f4").
//
// The readings come off meganet.reading's arrival-order index (0106), a
// bounded stretch a call (LIMITS.heardWindowHours): the database is asked only
// for rows this receiver's path is on, or that have copies — PostgREST cannot
// look inside dup_paths for part of a name — and the copies' paths are matched
// here. `since` is exclusive and next_since is where the next call starts.
// A copy can land after its reading was first stored, so a call also takes
// the readings first stored up to heardCopyLookbackMin before `since` whose
// newest copy came after it: a reading can therefore come twice, the second
// time with this receiver on it — the same addr, t and value_raw.

export const HEARD_PARAMS = ['receiver', 'since', 'limit'];

// ── Base stations by name ────────────────────────────────────────────────────
// A receiver's code — "rpi-83071968" — is what a reading's path carries and
// nobody says aloud. meganet.base_station_name (0115) gives each receiver the
// base station's name, "18 Bateson", and that is what this API says and takes
// wherever a path is. One base station can have several receivers: a Pi that
// was replaced keeps the readings it took in. Until 0115 is applied, or when
// the read fails, there are simply no names — the codes still work.
const BASE_NAMES_MS = 300000;
const NO_BASE_NAMES = Object.freeze({ rows: [], byReceiver: new Map(), byName: new Map() });
async function baseNamesOf(rc) {
  try {
    return await memo('base-names', BASE_NAMES_MS, async () => {
      const rows = (await rc.up.select('base_station_name',
        [['select', 'name,receiver,station_id,last_seen_at'], ['order', 'name.asc,receiver.asc'], ['limit', 1000]])).rows
        .filter(r => r && r.name && r.receiver);
      const byReceiver = new Map(rows.map(r => [r.receiver, r]));
      const byName = new Map();
      for (const r of rows) {
        const k = r.name.trim().toLowerCase();
        if (!byName.has(k)) byName.set(k, []);
        byName.get(k).push(r);
      }
      return { rows, byReceiver, byName };
    });
  } catch (_) {
    return NO_BASE_NAMES;
  }
}
// The base station a path came in at, by name; null when nobody has named it.
function baseOfPath(names, path) {
  if (!path) return null;
  const hit = names.byReceiver.get(receiverOfPath(path));
  return hit ? hit.name : null;
}

async function baseStationsEndpoint(rc) {
  const names = await baseNamesOf(rc);
  const by = new Map();
  for (const r of names.rows) {
    if (!by.has(r.name)) by.set(r.name, { name: r.name, station_id: null, last_seen_at: null, receivers: [] });
    const b = by.get(r.name);
    b.receivers.push(stripNulls({ receiver: r.receiver, last_seen_at: r.last_seen_at || null }));
    if (r.station_id && !b.station_id) b.station_id = r.station_id;
    if (r.last_seen_at && (!b.last_seen_at || Date.parse(r.last_seen_at) > Date.parse(b.last_seen_at))) b.last_seen_at = r.last_seen_at;
  }
  const base_stations = [...by.values()].map(b => stripNulls(b));
  return {
    count: base_stations.length,
    base_stations,
    notes: [
      'A base station is a place with one or more receivers that post what they hear to Flood-Net. name is what to call it, and what receiver= takes at /api/v1/readings/heard; a reading\'s base_station is this name.',
      'receivers are the codes a reading\'s path carries, without the stick and frequency; one that was replaced stays listed, because the readings it took in are still this base station\'s. station_id is the register station it stands at, where on file. last_seen_at is when a receiver last checked in.',
      'A path with no base station here — an MQTT topic, a repeater\'s name — is not a named base station\'s.',
    ],
    source: 'meganet.base_station_name',
    generated_at: new Date().toISOString(),
  };
}

const HEARD_SELECT = 'addr,alert_id,a2_station,a2_sensor,station_number,channel,station_id,reading_ts,received_at,'
  + 'value_raw,value,unit,quality,path,dup_count,dup_paths,last_dup_at,freq_mhz,rssi_dbm,level_dbfs,snr_db';

// The receiver a path names: the path without its stick and frequency.
export function receiverOfPath(path) {
  const p = String(path || '');
  const m = /^(.*?)-sdr\d+(?:-[\d.]+)?$/.exec(p);
  return m ? m[1] : p;
}
const receiverMatches = (path, rx) => {
  const host = receiverOfPath(path);
  return host === rx || host.endsWith(`/${rx}`);
};
// The paths of a reading's later copies, as stored; null when it has none.
function copyPaths(r) {
  const list = Array.isArray(r.dup_paths) ? r.dup_paths.filter(Boolean) : [];
  return list.length ? list : null;
}

// Postgres keeps a time to the microsecond and a JS date to the millisecond;
// a cursor a millisecond coarse would hand back, or step over, its neighbours.
function microsOf(ts) {
  const s = String(ts).trim().replace(' ', 'T');
  const m = /\.(\d+)/.exec(s);
  const whole = Date.parse(s.replace(/\.\d+/, ''));
  return whole * 1000 + (m ? Number(`${m[1]}000000`.slice(0, 6)) : 0);
}
const isoMicros = us => new Date(Math.floor(us / 1000)).toISOString()
  .replace('Z', `${String(us % 1000).padStart(3, '0')}Z`);

function parseReceiver(v) {
  if (v === undefined) {
    throw bad(`"receiver" is required: the base station whose readings to list, by its name — e.g. receiver=18 Bateson; ${API_PREFIX}/base-stations lists them — `
      + 'or one receiver by the code a reading\'s path carries, without the stick and frequency — e.g. receiver=rpi-6dfef7f4 '
      + 'for the path "serial-monitor/rpi-6dfef7f4-sdr1-152.400".');
  }
  const s = String(v).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]{1,119}$/.test(s) || /[/ .-]$/.test(s)) {
    throw bad('"receiver" must be 2–120 letters, digits, spaces and . _ / - — a base station\'s name ("18 Bateson"), or a '
      + 'receiver as a reading\'s path names it, e.g. rpi-6dfef7f4 or serial-monitor/rpi-6dfef7f4.');
  }
  // A stick's own path is taken for its receiver.
  return receiverOfPath(s);
}

async function heardReadingsEndpoint(rc, params) {
  const notes = [];
  const asked = parseReceiver(params.receiver);
  const names = await baseNamesOf(rc);
  // A base station's name stands for every receiver it has had; a code for itself.
  const named = names.byName.get(String(params.receiver).trim().toLowerCase());
  const rxs = named ? named.map(r => r.receiver) : [asked];
  const rx = named ? named[0].name : asked;
  const mineOf = p => rxs.some(x => receiverMatches(p, x));
  const limit = parseIntParam(params.limit, 'limit', { min: 1, max: LIMITS.heardMax, dflt: LIMITS.heardDefault, clampMax: true }, notes);
  const nowUs = (rc.now - LIMITS.heardSettleSeconds * 1000) * 1000;
  let sinceUs;
  if (params.since !== undefined) {
    parseInstant(params.since, 'since');
    sinceUs = microsOf(/^\d{4}-\d{2}-\d{2}$/.test(String(params.since).trim()) ? `${String(params.since).trim()}T00:00:00Z`
      : /(Z|[+-]\d{2}:?\d{2})$/.test(String(params.since).trim()) ? params.since : `${String(params.since).trim()}Z`);
    if (sinceUs > rc.now * 1000) throw bad('"since" is in the future.');
    if (sinceUs < (rc.now - LIMITS.heardSinceMaxDays * 86400000) * 1000) {
      throw bad(`"since" may be at most ${LIMITS.heardSinceMaxDays} days ago. Older readings are at `
        + `${API_PREFIX}/stations/{id}/readings, a station at a time.`);
    }
  } else {
    sinceUs = (rc.now - LIMITS.heardSinceDefaultMin * 60000) * 1000;
  }
  // Nothing has settled yet between a `since` this recent and now.
  const untilUs = Math.max(sinceUs, Math.min(nowUs, sinceUs + LIMITS.heardWindowHours * 3600e6));
  const reachedNow = untilUs >= nowUs || untilUs === sinceUs;
  const lookUs = sinceUs - LIMITS.heardCopyLookbackMin * 60e6;

  const pairs = [
    ['select', HEARD_SELECT],
    ['received_at', `gt.${isoMicros(lookUs)}`],
    ['received_at', `lte.${isoMicros(untilUs)}`],
    ['and', `(or(received_at.gt.${pgQuote(isoMicros(sinceUs))},last_dup_at.gt.${pgQuote(isoMicros(sinceUs))}),`
      + `or(${rxs.map(x => `path.like.${pgQuote(`*${x}*`)}`).join(',')},dup_count.gt.0))`],
    ['order', 'received_at.asc,addr.asc,reading_ts.asc,value_raw.asc'],
  ];
  const heard = [];              // this receiver's, in arrival order
  const early0 = () => heard.filter(h => h.us <= sinceUs).length;
  let exhausted = untilUs === sinceUs, lastUs = null, prevUs = null, read = 0, pages = 0;
  while (!exhausted && pages < LIMITS.heardUpstreamPages) {
    const got = await rc.up.select('reading', [...pairs, ['limit', LIMITS.upstreamPageRows], ['offset', read]]);
    pages++;
    read += got.rows.length;
    for (const r of got.rows) {
      const us = microsOf(r.received_at);
      if (us !== lastUs) { prevUs = lastUs; lastUs = us; }
      const mine = [r.path, ...(Array.isArray(r.dup_paths) ? r.dup_paths : [])].filter(p => p && mineOf(p));
      if (mine.length) heard.push({ r, us, mine: uniq(mine) });
    }
    if (got.rows.length < LIMITS.upstreamPageRows) { exhausted = true; break; }
    // Enough once the page is full and the database has moved on past its last instant.
    const need = early0() + limit;
    if (heard.length >= need && heard[need - 1].us < lastUs) break;
  }

  // A page ends on a whole instant of arrival — one batch from a base station
  // is one instant — so the next call's `since` cuts between two, never
  // through one; it may hold a few more than `limit` for that.
  let list = exhausted ? heard : heard.filter(h => h.us < lastUs);
  let nextUs = exhausted ? untilUs : prevUs;
  if (!exhausted && !list.length) { list = heard; nextUs = lastUs; }   // one instant filled every page read
  const early = list.filter(h => h.us <= sinceUs).length;              // later copies of earlier readings: never cut
  let k = early + limit;
  if (k < list.length) {
    while (k < list.length && list[k].us === list[k - 1].us) k++;
    if (k < list.length) { list = list.slice(0, k); nextUs = list[k - 1].us; }
  }
  const more = !(exhausted && list.length === heard.length && reachedNow);
  nextUs = Math.max(sinceUs, nextUs == null ? sinceUs : nextUs);

  const ids = uniq(list.map(h => h.r.station_id).filter(Boolean));
  const stations = byKey(ids.length ? await stationRowsByIds(rc, ids, 'id,name,station_number', []) : []);
  const rows = list.map(({ r, mine }) => {
    const first = !!r.path && mineOf(r.path);
    const st = stations.get(r.station_id);
    const copies = copyPaths(r);
    const copiesBy = copies ? uniq(copies.map(p => baseOfPath(names, p)).filter(Boolean)) : [];
    return stripNulls({
      t: r.reading_ts,
      received_at: r.received_at,
      addr: r.addr,
      alert_id: r.alert_id ?? null,
      a2_station: r.a2_station ?? null,
      a2_sensor: r.a2_sensor ?? null,
      channel: r.channel || null,
      station_id: r.station_id || null,
      station_name: st ? st.name : null,
      value_raw: num(r.value_raw),
      value: num(r.value),
      unit: r.unit,
      quality: r.quality,
      heard: first ? 'first' : 'copy',
      via: mine,
      base_station: baseOfPath(names, r.path),
      path: r.path,
      dup_count: r.dup_count || null,
      copy_paths: copies,
      copy_base_stations: copiesBy.length ? copiesBy : null,
      last_copy_at: r.last_dup_at || null,
      // The signal is the stored copy's: this receiver's only when it was first.
      ...(first ? { freq_mhz: num(r.freq_mhz), rssi_dbm: num(r.rssi_dbm), level_dbfs: num(r.level_dbfs), snr_db: num(r.snr_db) } : {}),
    });
  });

  notes.push('Telemetry ingested into Flood-Net only, in the order it arrived (received_at). heard says whether this receiver\'s copy was the one stored ("first") or another receiver posted the reading first and this one\'s copy was counted on it ("copy"); via is this receiver\'s own paths on it, path the stored copy\'s and base_station the base station that posted it, copy_paths the later copies\' and copy_base_stations theirs, by name. The signal (freq_mhz, rssi_dbm, level_dbfs, snr_db) is the stored copy\'s, so it is given only where heard is "first".');
  notes.push(`To follow a receiver, call again with since=next_since. A reading comes again, with the same addr, t and value_raw, when this receiver's copy landed after it was first listed for another's — and a copy that lands more than ${LIMITS.heardCopyLookbackMin} minutes after its reading was first stored is not picked up by a later call. A call stops ${LIMITS.heardSettleSeconds} seconds short of now, and reads at most ${LIMITS.heardWindowHours} hours of arrivals: more says whether there is further to read now.`);
  if (!rows.length) {
    notes.push(`No reading that arrived in this stretch came by "${rx}". Ask by a base station's name — ${API_PREFIX}/base-stations lists them — or by a receiver's code as a reading's path carries it, without the stick and frequency: "serial-monitor/rpi-6dfef7f4-sdr1-152.400" is receiver rpi-6dfef7f4.`);
  }
  const nextParams = { receiver: rx, since: isoMicros(nextUs) };
  if (params.limit !== undefined) nextParams.limit = String(limit);
  const whose = named ? rx : baseOfPath(names, rxs[0]) || (names.rows.find(r => r.receiver.endsWith(`/${rxs[0]}`)) || {}).name || null;
  return {
    receiver: rx,
    ...(whose ? { base_station: whose } : {}),
    receivers: named ? rxs : undefined,
    since: isoMicros(sinceUs),
    until: isoMicros(untilUs),
    count: rows.length,
    limit,
    more,
    next_since: isoMicros(nextUs),
    next: `${rc.origin}${API_PREFIX}/readings/heard?${buildQuery(Object.entries(nextParams))}`,
    readings: rows,
    notes,
    source: 'meganet.reading (path, dup_paths); meganet.station; meganet.base_station_name',
    generated_at: new Date().toISOString(),
  };
}

// ── GET /api/v1/stations/{id}/receptions ─────────────────────────────────────
// "Did the base stations hear this station — and through which repeater?" A
// reading is kept once, its copies only counted (dup_count, copy_paths); this
// lists every copy a named base station heard of one station's addresses, each
// with its time, base station, frequency, level, SNR and carrier offset, and
// the transmitter Flood-Net puts it down to. For a repeater it lists also the
// copies of every address it passes, so a maintainer can confirm after a site
// visit that it is passing its IDs (asked for 11 November 2026).
//
// Two public views (0116): meganet.reception_public — the fixed base
// stations' receptions, three days, no position — and
// meganet.repeater_carrier_public — the repeater carriers the hourly roll-up
// found in each stick's UTC day of legacy bursts. A copy is put down as 0077
// puts each burst down:
//   * ALERT2: the last repeater on its path, or its source when the path is
//     empty — the message says;
//   * legacy ALERT, carrier measured: the repeater whose carrier that stick
//     found that day within 30 Hz of this burst's, when the address is one it
//     passes (or one of its own sensors'); two such → ambiguous; none → the
//     station holding the address, or unexplained when the decoder had heard
//     it already (a relay the register does not account for);
//   * no carrier measured (undecoded, a burst of two carriers) → not measured.
//
// reception is the database's biggest table on a small disk budget, and has
// no index on the address: a call reads its window by heard_at
// (reception_heard_idx) — at most receptionsWindowHours of every base
// station, ~3,000 rows an hour in November 2026 — and filters in the database.

export const RECEPTION_PARAMS = ['since', 'until', 'at', 'base_station', 'limit', 'offset'];
const RECEPTION_SELECT = 'id,heard_at,base_station,path,protocol,alert_id,value_raw,ok,fault,copy,a2_source,a2_path,'
  + 'freq_mhz,level_dbfs,rssi_dbm,snr_db,cfo_hz,cfo_split,fmt';
const RECEPTION_HOW = Object.freeze({
  station: 'sent by the station itself, straight to the base station',
  repeater: 'relayed: sent on by the repeater named',
  ambiguous: 'on the carrier of two repeaters that both pass the address: either could have sent it',
  unexplained: 'a copy (the decoder had heard it already) that no repeater on record accounts for — a relay the register does not explain',
  not_measured: 'no carrier offset to tell by: undecoded, or a burst of two carriers',
});

// A station's addresses, its ALERT2 address and, for a repeater, its open
// pass-range windows — what its receptions are found by.
function receptionTargets(id, doc) {
  const own = uniq([...flattenAlertIds(doc.alert_ids),
    ...(doc.sensors || []).map(s => num(s.alert_id)).filter(x => Number.isInteger(x))]).sort((a, b) => a - b);
  const a2 = Number.isInteger(num(doc.alert2_station_id)) ? num(doc.alert2_station_id) : null;
  const node = doc.repeater ? stationNode({ ...doc, id }, doc.repeater) : null;
  const windows = node && node.isRepeater ? node.windows : [];
  return { own, a2, windows, repeater: !!(node && node.isRepeater) };
}

const inWindows = (windows, a) => windows.some(([lo, hi]) => a >= lo && a <= hi);

async function receptionsEndpoint(rc, rawId, params) {
  const notes = [];
  const loaded = await loadStationDoc(rc, rawId);
  const { id, doc } = loaded;
  const limit = parseIntParam(params.limit, 'limit', { min: 1, max: LIMITS.receptionsMax, dflt: LIMITS.receptionsDefault, clampMax: true }, notes);
  const offset = parseIntParam(params.offset, 'offset', { min: 0, max: LIMITS.offsetMax, dflt: 0 });

  // The window: around one reading (at), or since … until.
  let from, to;
  if (params.at !== undefined) {
    if (params.since !== undefined || params.until !== undefined) throw bad('Give "at" (one reading\'s time) or "since"/"until", not both.');
    const at = parseInstant(params.at, 'at');
    from = at - LIMITS.receptionsAtSeconds * 1000;
    to = at + LIMITS.receptionsAtSeconds * 1000;
  } else {
    to = params.until !== undefined ? parseInstant(params.until, 'until') : null;
    from = params.since !== undefined ? parseInstant(params.since, 'since')
      : (to ?? rc.now) - LIMITS.receptionsDefaultHours * 3600000;
    if (to === null) to = Math.min(rc.now, from + LIMITS.receptionsWindowHours * 3600000);
    if (from >= to) throw bad('"since" must be before "until".');
    if ((to - from) > LIMITS.receptionsWindowHours * 3600000 + 1) {
      throw bad(`One call reads at most ${LIMITS.receptionsWindowHours} hours of receptions; this asks for ${round((to - from) / 3600000, 1)}. `
        + 'Follow next to read on, or ask for a shorter stretch.');
    }
  }
  if (from < rc.now - LIMITS.receptionsSinceMaxDays * 86400000) {
    throw bad(`Receptions are public for ${LIMITS.receptionsSinceMaxDays} days; that starts further back. `
      + `What reached Flood-Net earlier is at ${API_PREFIX}/stations/{id}/readings — each reading with its dup_count and copy_paths.`);
  }
  if (from > rc.now) throw bad('That window starts in the future.');

  let baseName = null;
  const names = await baseNamesOf(rc);
  if (params.base_station !== undefined) {
    const want = String(params.base_station).trim().toLowerCase();
    const hit = names.byName.get(want);
    if (!hit) {
      throw bad(`"base_station" must be a base station's name, as ${API_PREFIX}/base-stations lists them: `
        + `${uniq(names.rows.map(r => r.name)).slice(0, 20).join(', ') || 'none named yet'}.`);
    }
    baseName = hit[0].name;
  }

  const tg = receptionTargets(id, doc);
  const windows = tg.windows.slice(0, LIMITS.receptionsWindowsMax);
  if (tg.windows.length > windows.length) {
    notes.push(`This repeater has ${tg.windows.length} pass-range windows; the first ${windows.length} are looked for.`);
  }
  const terms = [
    ...(tg.own.length ? [`alert_id.in.(${tg.own.join(',')})`] : []),
    ...windows.map(([lo, hi]) => (lo === hi ? `alert_id.eq.${lo}` : `and(alert_id.gte.${lo},alert_id.lte.${hi})`)),
    ...(tg.a2 != null ? [`a2_source.eq.${tg.a2}`, `a2_path.cs.{${tg.a2}}`] : []),
  ];
  const span = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  const base = {
    id,
    ...(loaded.resolved_from ? { resolved_from: loaded.resolved_from } : {}),
    name: doc.name || id,
    ...span,
    ...(baseName ? { base_station: baseName } : {}),
    looked_for: stripNulls({ alert_ids: tg.own.length ? tg.own : null, alert2_id: tg.a2,
      passes: windows.length ? windows.map(([lo, hi]) => (lo === hi ? String(lo) : `${lo}-${hi}`)) : null }),
  };
  if (!terms.length) {
    notes.push('This station has no ALERT or ALERT2 address on record, so none of its receptions can be found.');
    return { ...base, count: 0, limit, offset, more: false, next: null, summary: null, receptions: [], notes,
      source: 'meganet.station_json', generated_at: new Date().toISOString() };
  }

  const pairs = [
    ['select', RECEPTION_SELECT],
    ['heard_at', `gte.${span.from}`],
    ['heard_at', `lt.${span.to}`],
    ...(baseName ? [['base_station', `eq.${baseName}`]] : []),
    ['or', `(${terms.join(',')})`],
    ['order', 'heard_at.asc,id.asc'],
  ];
  // One more than the page, so "more" needs no count — a count would read the window twice.
  const rows = [];
  while (rows.length <= limit) {
    const want = Math.min(LIMITS.upstreamPageRows, limit + 1 - rows.length);
    const got = await rc.up.select('reception_public', [...pairs, ['limit', want], ['offset', offset + rows.length]]);
    rows.push(...got.rows);
    if (got.rows.length < want) break;
  }
  const more = rows.length > limit;
  if (more) rows.length = limit;

  // The carriers each stick found on the days these legacy bursts were heard.
  const measured = rows.filter(r => r.protocol !== 'alert2' && r.cfo_hz != null && !r.cfo_split && Number.isInteger(r.alert_id));
  const days = uniq(measured.map(r => String(r.heard_at).slice(0, 10)));
  const sticks = uniq(measured.map(r => r.path));
  const carriers = new Map();      // `${day}|${path}` → [{ station_id, centre_hz }]
  if (measured.length) {
    const got = await rc.up.select('repeater_carrier_public', [['select', 'day,path,station_id,centre_hz'],
      ['day', `in.${pgList(days)}`], ['path', `in.${pgList(sticks.slice(0, LIMITS.idsPerRead))}`], ['limit', LIMITS.upstreamPageRows]]);
    for (const c of got.rows) {
      const k = `${String(c.day).slice(0, 10)}|${c.path}`;
      if (!carriers.has(k)) carriers.set(k, []);
      carriers.get(k).push({ station_id: c.station_id, centre_hz: num(c.centre_hz) });
    }
  }
  // Those repeaters' pass ranges (the radio topology, held a few minutes) and own sensors.
  const repIds = uniq([...carriers.values()].flat().map(c => c.station_id));
  let topo = null;
  const ownOf = new Map();
  if (repIds.length) {
    const [t, sens] = await Promise.all([radioTopologyOf(rc),
      rc.up.select('sensor', [['select', 'station_id,alert_id'], ['station_id', `in.${pgList(repIds.slice(0, LIMITS.idsPerRead))}`],
        ['alert_id', 'not.is.null'], ['limit', LIMITS.upstreamPageRows]])]);
    topo = t;
    for (const s of sens.rows) {
      if (!ownOf.has(s.station_id)) ownOf.set(s.station_id, new Set());
      ownOf.get(s.station_id).add(num(s.alert_id));
    }
  }
  const mayHaveSent = (rid, a) => {
    const n = topo && topo.nodes.get(rid);
    return (n && inWindows(n.windows, a)) || (ownOf.get(rid) || new Set()).has(a);
  };

  // Whose each address and ALERT2 address is, by the register.
  const addrs = uniq(rows.map(r => r.alert_id).filter(Number.isInteger)).slice(0, 3 * LIMITS.idsPerRead);
  const a2s = uniq(rows.flatMap(r => (r.protocol === 'alert2'
    ? [Array.isArray(r.a2_path) && r.a2_path.length ? r.a2_path[r.a2_path.length - 1] : r.a2_source] : []))
    .filter(Number.isInteger)).slice(0, LIMITS.idsPerRead);
  const [addrRows, a2Rows] = await Promise.all([
    Promise.all(Array.from({ length: Math.ceil(addrs.length / LIMITS.idsPerRead) }, (_, i) => addrs.slice(i * LIMITS.idsPerRead, (i + 1) * LIMITS.idsPerRead))
      .map(c => rc.up.select('sensor', [['select', 'station_id,alert_id'], ['alert_id', `in.(${c.join(',')})`], ['limit', LIMITS.upstreamPageRows]])))
      .then(got => ({ rows: got.flatMap(g => g.rows) })),
    a2s.length ? rc.up.select('station', [['select', 'id,alert2_station_id'], ['deleted_at', 'is.null'],
      ['alert2_station_id', `in.(${a2s.join(',')})`], ['limit', LIMITS.upstreamPageRows]]) : { rows: [] },
  ]);
  const holders = new Map();
  for (const s of addrRows.rows) {
    const a = num(s.alert_id);
    if (!holders.has(a)) holders.set(a, new Set());
    holders.get(a).add(s.station_id);
  }
  for (const a of tg.own) { if (!holders.has(a)) holders.set(a, new Set()); holders.get(a).add(id); }
  const a2Holder = new Map(a2Rows.rows.map(s => [num(s.alert2_station_id), s.id]));
  if (tg.a2 != null) a2Holder.set(tg.a2, id);
  const holderOf = a => { const h = holders.get(a); return h && h.size === 1 ? [...h][0] : null; };

  const sentBy = r => {
    if (r.protocol === 'alert2') {
      const path = Array.isArray(r.a2_path) ? r.a2_path.filter(Number.isInteger) : [];
      const tx = path.length ? path[path.length - 1] : num(r.a2_source);
      if (tx == null) return { how: 'not_measured' };
      return { how: path.length ? 'repeater' : 'station', station_id: a2Holder.get(tx) || null, alert2_id: tx };
    }
    if (!Number.isInteger(r.alert_id)) return { how: 'not_measured' };
    if (r.cfo_hz == null || r.cfo_split) return { how: 'not_measured', station_id: r.copy ? null : holderOf(r.alert_id) };
    const cfo = num(r.cfo_hz);
    const found = carriers.get(`${String(r.heard_at).slice(0, 10)}|${r.path}`) || [];
    const claims = found.filter(c => c.centre_hz != null && Math.abs(cfo - c.centre_hz) <= LIMITS.receptionsCarrierHz
      && mayHaveSent(c.station_id, r.alert_id));
    if (claims.length === 1) return { how: 'repeater', station_id: claims[0].station_id, carrier_hz: claims[0].centre_hz };
    if (claims.length > 1) return { how: 'ambiguous', candidates: uniq(claims.map(c => c.station_id)) };
    if (r.copy) return { how: 'unexplained' };
    return { how: 'station', station_id: holderOf(r.alert_id) };
  };

  const attributed = rows.map(r => ({ r, by: sentBy(r) }));
  const nameIds = uniq(attributed.flatMap(({ r, by }) => [by.station_id, ...(by.candidates || []), holderOf(r.alert_id),
    r.protocol === 'alert2' ? a2Holder.get(num(r.a2_source)) : null]).filter(Boolean));
  const named = byKey(nameIds.length ? await stationRowsByIds(rc, nameIds, 'id,name', []) : []);
  const nameOf = sid => (named.get(sid) || {}).name || null;

  const receptions = attributed.map(({ r, by }) => {
    const ofStation = r.protocol === 'alert2' ? a2Holder.get(num(r.a2_source)) || null : holderOf(r.alert_id);
    return stripNulls({
      heard_at: r.heard_at,
      base_station: r.base_station,
      path: r.path,
      protocol: r.protocol,
      alert_id: r.alert_id ?? null,
      a2_source: r.a2_source ?? null,
      a2_path: Array.isArray(r.a2_path) && r.a2_path.length ? r.a2_path : null,
      station_id: ofStation,
      station_name: ofStation ? nameOf(ofStation) : null,
      value_raw: num(r.value_raw),
      ok: r.ok,
      fault: r.fault || null,
      copy: !!r.copy,
      freq_mhz: num(r.freq_mhz),
      level_dbfs: num(r.level_dbfs),
      rssi_dbm: num(r.rssi_dbm),
      snr_db: num(r.snr_db),
      cfo_hz: num(r.cfo_hz),
      cfo_split: r.cfo_split ? true : null,
      format: r.fmt || null,
      sent_by: stripNulls({
        how: by.how,
        station_id: by.station_id || null,
        station_name: by.station_id ? nameOf(by.station_id) : null,
        alert2_id: by.alert2_id ?? null,
        carrier_hz: by.carrier_hz ?? null,
        candidates: by.candidates ? by.candidates.map(c => ({ station_id: c, station_name: nameOf(c) })) : null,
      }),
      ...(by.how === 'repeater' && by.station_id === id ? { relayed_by_this_station: true } : {}),
    });
  });

  // The page in a few lines: who sent what, and what each base station heard.
  const senders = new Map(), bases = new Map(), relayed = new Map();
  for (const x of receptions) {
    const k = `${x.sent_by.how}|${x.sent_by.station_id || ''}`;
    if (!senders.has(k)) senders.set(k, { how: x.sent_by.how, station_id: x.sent_by.station_id || null, station_name: x.sent_by.station_name || null, receptions: 0, alert_ids: new Set(), base_stations: new Set() });
    const s = senders.get(k);
    s.receptions++;
    if (x.alert_id != null) s.alert_ids.add(x.alert_id);
    s.base_stations.add(x.base_station);
    if (!bases.has(x.base_station)) bases.set(x.base_station, { base_station: x.base_station, receptions: 0, decoded: 0, copies: 0, snr: [] });
    const b = bases.get(x.base_station);
    b.receptions++; if (x.ok) b.decoded++; if (x.copy) b.copies++; if (x.snr_db != null) b.snr.push(x.snr_db);
    if (x.relayed_by_this_station && x.alert_id != null) {
      if (!relayed.has(x.alert_id)) relayed.set(x.alert_id, { alert_id: x.alert_id, station_id: x.station_id || null, station_name: x.station_name || null, receptions: 0, last_heard_at: null, base_stations: new Set() });
      const v = relayed.get(x.alert_id);
      v.receptions++; v.last_heard_at = x.heard_at; v.base_stations.add(x.base_station);
    }
  }
  const median = a => { const s = a.slice().sort((p, q) => p - q); return s.length ? round((s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2, 1) : null; };
  const summary = {
    by_sender: [...senders.values()].sort((a, b) => b.receptions - a.receptions)
      .map(s => stripNulls({ ...s, alert_ids: [...s.alert_ids].sort((a, b) => a - b), base_stations: [...s.base_stations].sort() })),
    by_base_station: [...bases.values()].sort((a, b) => b.receptions - a.receptions)
      .map(({ snr, ...b }) => stripNulls({ ...b, snr_db_median: median(snr) })),
    ...(tg.repeater ? { relayed_by_this_station: [...relayed.values()].sort((a, b) => a.alert_id - b.alert_id)
      .map(v => stripNulls({ ...v, base_stations: [...v.base_stations].sort() })) } : {}),
  };

  notes.push('Every copy a named base station heard of this station\'s addresses' + (tg.repeater ? ', and of every address this repeater passes' : '')
    + `, oldest first. Only fixed base stations — never a drive or a site survey — and the last ${LIMITS.receptionsSinceMaxDays} days. ok is whether it decoded; copy whether the decoder had heard it already (a repeater's copy, or another path's). A reading kept once in ${API_PREFIX}/stations/{id}/readings is every copy here of the same address and value within a few seconds.`);
  notes.push('sent_by.how: ' + Object.entries(RECEPTION_HOW).map(([k, v]) => `${k} — ${v}`).join('; ')
    + `. An ALERT2 message says its path; a legacy burst is put down by its carrier offset (cfo_hz), within ${LIMITS.receptionsCarrierHz} Hz of a repeater carrier that base station's stick found that UTC day, as the Repeaters and Signal Routes tabs do. Today's carriers are the day so far, found again every hour, so a burst heard in the last hour may read station until they are.`);
  if (summary.relayed_by_this_station) {
    notes.push('summary.relayed_by_this_station is every address heard on this repeater\'s carrier (or on its ALERT2 path) in this page — what it was heard passing. An address it should pass and does not appear may simply not have sent in the window.');
  }
  if (!receptions.length) {
    notes.push('No base station heard any of these addresses in this window. Flood-Net\'s base stations hear only part of the network; GET ' + API_PREFIX + '/base-stations lists them.');
  }
  const nextParams = more
    ? { ...(params.at !== undefined ? { at: params.at } : { since: span.from, until: span.to }), offset: String(offset + limit) }
    : (params.at === undefined && to < rc.now - 1000 && params.until === undefined
      ? { since: span.to } : null);
  if (nextParams && params.base_station !== undefined) nextParams.base_station = baseName;
  if (nextParams && params.limit !== undefined) nextParams.limit = String(limit);
  return {
    ...base,
    count: receptions.length,
    limit,
    offset,
    more,
    next: nextParams ? `${rc.origin}${API_PREFIX}/stations/${encodeURIComponent(id)}/receptions?${buildQuery(Object.entries(nextParams))}` : null,
    summary,
    receptions,
    notes,
    source: 'meganet.reception_public; meganet.repeater_carrier_public; meganet.station_json / sensor / station / pass_range / repeater',
    generated_at: new Date().toISOString(),
  };
}

// ── GET /api/v1/health/silent ────────────────────────────────────────────────
// "What has Flood-Net stopped hearing?" — the stations Station Health finds
// silent (not heard) now, and the groups that went unheard together (an area,
// or a repeater), as the server's
// own run left them (0059, #215: tools/health/report.mjs every fifteen
// minutes, Station Health's health-analysis.js run with nobody's browser open).
//
// Two reads, then the stations by id:
//   1. the open findings of source `stations` and a silence kind — public, as
//      db/README.md lists them; base-station findings are administrators' and
//      are not asked for (RLS would refuse them to this key anyway);
//   2. when the server last looked (health_refresh), so an answer from a run
//      that has stopped says so rather than passing for now;
//   3. the stations those name, live and matching the filters.
// Worst first: critical before warn, then the longest silent, then id.

export const SILENT_PARAMS = ['network', 'basin', 'type', 'bbox', 'severity', 'format', 'limit', 'offset'];
export const SILENT_KINDS = Object.freeze(['silent', 'area-silence', 'repeater-down']);
const SILENT_SELECT = 'kind,subject,station_id,severity,title,detail,evidence,first_seen,last_seen';
const SILENT_STALE_MINUTES = 45;               // three runs missed: the schedule may have stopped
const SEVERITY_RANK = { critical: 0, warn: 1, info: 2 };

async function silentStationsEndpoint(rc, params) {
  const notes = [];
  const f = {
    network: parseSlug(params.network, 'network'),
    basin: cleanText(params.basin, 'basin'),
    type: parseEnum(params.type, 'type', ['rain', 'river', 'repeater', 'base']),
    bbox: parseBbox(params.bbox),
    severity: parseEnum(params.severity, 'severity', ['critical', 'warn']),
    format: parseEnum(params.format, 'format', FORMATS),
    limit: parseIntParam(params.limit, 'limit', { min: 1, max: LIMITS.latestMax, dflt: LIMITS.latestDefault, clampMax: true }, notes),
    offset: parseIntParam(params.offset, 'offset', { min: 0, max: LIMITS.offsetMax, dflt: 0 }),
  };
  const echo = stripNulls({ network: f.network, basin: f.basin, type: f.type,
    bbox: f.bbox ? [f.bbox.west, f.bbox.south, f.bbox.east, f.bbox.north].join(',') : undefined,
    severity: f.severity, format: f.format, limit: f.limit, offset: f.offset });
  const filtered = !!(f.network || f.basin || f.type || f.bbox);

  const filters = stationFilterPairs({ basin: f.basin, network: f.network, type: f.type });
  if (f.type === 'rain' || f.type === 'river') filters.push(logicPair([TYPE_TERMS[f.type]]));
  if (f.bbox) {
    filters.push(['lat', `gte.${f.bbox.south}`], ['lat', `lte.${f.bbox.north}`],
      ['lon', `gte.${f.bbox.west}`], ['lon', `lte.${f.bbox.east}`]);
  }

  // 1 and 2, side by side.
  const [found, refresh] = await Promise.all([
    rc.up.selectAll('health_finding', [['select', SILENT_SELECT], ['source', 'eq.stations'],
      ['kind', `in.${pgList(SILENT_KINDS)}`], ['cleared_at', 'is.null'], ['order', 'first_seen.asc,subject.asc']],
      LIMITS.candidateMax),
    rc.up.select('health_refresh', [['select', 'at'], ['source', 'eq.stations'], ['order', 'at.desc'], ['limit', '1']]),
  ]);
  const silent = found.rows.filter(r => r.kind === 'silent' && r.station_id
    && (!f.severity || r.severity === f.severity));
  const groupRows = found.rows.filter(r => r.kind !== 'silent' && (!f.severity || r.severity === f.severity));
  const groupIds = r => (r.evidence && Array.isArray(r.evidence.stations) ? r.evidence.stations.map(String) : []);

  // 3. The stations they name, live and matching.
  const ids = [...new Set([...silent.map(r => r.station_id), ...groupRows.flatMap(groupIds)])].sort();
  const rowsById = ids.length ? byKey(await stationRowsByIds(rc, ids, LATEST_STATION_SELECT, filters)) : new Map();

  const sinceOf = r => (r.evidence && typeof r.evidence.since === 'string' ? r.evidence.since : null);
  const all = silent.filter(r => rowsById.has(r.station_id)).map(r => {
    const st = rowsById.get(r.station_id);
    const since = sinceOf(r);
    const ev = r.evidence || {};
    return stripNulls({
      id: st.id,
      name: st.name,
      station_number: st.station_number || null,
      lat: num(st.lat),
      lon: num(st.lon),
      kinds: stationKinds(st),
      basin: st.basin || null,
      stream: st.stream || null,
      radio_network_ids: st.radio_network_ids || [],
      severity: r.severity,
      title: r.title,
      detail: r.detail || null,
      action: typeof ev.action === 'string' ? ev.action : null,
      last_heard_at: since,
      minutes_since_heard: since ? minutesSince(since, rc.now) : null,
      checks_every_minutes: Number.isFinite(ev.periodMin) ? ev.periodMin : null,
      checks_missed: Number.isFinite(ev.trailingMisses) ? ev.trailingMisses : null,
      noticed_at: r.first_seen,
    });
  }).sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9)
    || (a.last_heard_at && b.last_heard_at ? Date.parse(a.last_heard_at) - Date.parse(b.last_heard_at) : 0)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // A group is shown when any station it names passes the filters (all of
  // them, unfiltered), with only those stations.
  const groups = groupRows.map(r => {
    const named = groupIds(r);
    const inView = named.filter(id => rowsById.has(id));
    if (filtered ? !inView.length : false) return null;
    const since = sinceOf(r);
    return stripNulls({
      kind: r.kind,
      severity: r.severity,
      title: r.title,
      detail: r.detail || null,
      action: r.evidence && typeof r.evidence.action === 'string' ? r.evidence.action : null,
      since,
      station_ids: filtered ? inView : named,
      noticed_at: r.first_seen,
    });
  }).filter(Boolean);

  const page = all.slice(f.offset, f.offset + f.limit);
  const checkedAt = refresh.rows[0] ? refresh.rows[0].at : null;
  const checkedAgo = checkedAt ? minutesSince(checkedAt, rc.now) : null;

  notes.push('A station is silent (not heard) when Flood-Net\'s receivers have missed its expected checks while they kept delivering other traffic — Station Health\'s own rule, run by the server every fifteen minutes. Only stations whose telemetry is ingested into Flood-Net can be judged; one absent here may simply not send to Flood-Net.');
  notes.push('Silent here is what Flood-Net heard, not what the station sent: it may still be reporting to the Bureau through the Bureau\'s own base stations. ARRO, the Bureau\'s record, says whether it is — the station\'s arro_site (get_station) names its ARRO site.');
  notes.push('groups are stations that went unheard together — around one place (area-silence) or behind one repeater (repeater-down): usually one cause, which may be the route they reach Flood-Net by rather than anything at the sites.');
  if (!checkedAt) {
    notes.push('The server has not recorded a health run yet, so nothing here is current.');
  } else if (checkedAgo > SILENT_STALE_MINUTES) {
    notes.push(`The server last looked ${checkedAgo} minutes ago — its every-fifteen-minutes run may have stopped, so this is older than it looks.`);
  }
  if (found.truncated) notes.push(`More than ${LIMITS.candidateMax} open findings; this answer covers the first ${LIMITS.candidateMax}.`);
  const dropped = silent.length - all.length;
  if (dropped && !filtered) notes.push(`${dropped} silent finding(s) name a station no longer live in the register, so are not listed.`);

  const nextOffset = f.offset + page.length;
  const nextParams = {};
  for (const k of SILENT_PARAMS) if (params[k] !== undefined) nextParams[k] = params[k];
  nextParams.limit = String(f.limit);
  return inFormat(f.format, {
    count: page.length,
    total: all.length,
    limit: f.limit,
    offset: f.offset,
    next: page.length && nextOffset < all.length ? pageLink(rc, '/health/silent', nextParams, nextOffset) : null,
    query: echo,
    checked_at: checkedAt,
    minutes_since_checked: checkedAgo,
    stations: page,
    groups,
    notes,
    source: 'meganet.health_finding (source stations; kinds silent, area-silence, repeater-down; open); meganet.health_refresh; meganet.station',
    generated_at: new Date().toISOString(),
  }, 'stations');
}

// ── Station Health: a station's card, and a page of them ─────────────────────
// "What does Station Health say about this station?" — the tab's station
// view: its findings with their evidence and what to do, its learned check
// schedule with what arrived and what was missed each day, and its battery's
// night lows and trend. A field team asked for it to plan a run from and to
// read on arrival. The server's run of Station Health every fifteen minutes
// works it out for each of the tab's windows and keeps one card per station
// heard (0085: tools/health/report.mjs, tools/health/cards.mjs for the shape);
// this reads the cards and nothing else works anything out.
//
// GET /stations/{id}/health — one station, one window:
//   1. the station, live, as every station route resolves it;
//   2. side by side: its card; when each window was last worked out; when the
//      ingest last heard it (said when the window holds nothing from it); and
//      its SLS rows, for its owner.
// GET /health/findings — the same for a page of stations, worst first:
//   1. the window's card summaries (worst severity and counts, not the cards):
//      those with a finding at min_severity or worse, or the ones named;
//   2. those stations, live and matching the filters;
//   3. whose each is (owners, kept ten minutes);
//   4. the page's cards, and for a station named and not heard, when the
//      ingest last heard it.

export const HEALTH_WINDOWS = Object.freeze([3, 7, 14]);
export const HEALTH_DEFAULT_DAYS = 7;
export const STATION_HEALTH_PARAMS = ['days'];
export const FINDINGS_PARAMS = ['owner', 'ids', 'network', 'basin', 'type', 'bbox', 'min_severity', 'days', 'limit', 'offset'];
const CARD_SUMMARY_SELECT = 'station_id,status,worst,findings,attention';
const HEALTH_STATION_SELECT = 'id,name,station_number,lat,lon,roles,location_types,alert_ids,stream,basin,radio_network_ids';
// The battery's two lines, as health-analysis.js draws them (BATT_WARN_V,
// BATT_CRIT_V): a night low at or under these is low, or critical.
// test/agent-api.mjs holds them to that file.
export const BATTERY_THRESHOLDS_V = Object.freeze({ low: 12.2, critical: 11.8 });

function parseDays(v) {
  if (v === undefined || v === '') return HEALTH_DEFAULT_DAYS;
  const n = Number(String(v).trim());
  if (!HEALTH_WINDOWS.includes(n)) {
    throw bad(`"days" is one of Station Health's windows: ${HEALTH_WINDOWS.join(', ')} (default ${HEALTH_DEFAULT_DAYS}).`);
  }
  return n;
}

// Whose station it is, as the app's station card and Station Health's owner
// filter say it (app.js stationOwner): the Service Level Specification's owner
// wherever it lists the station — its first entry, the more specific
// statement of service and then Queensland's — else the owner recorded on the
// station. A joint owner is each of its parties, so "Bureau/Seqwater" is found
// under either, and the documents' two spellings of the Bureau are one.
const OWNER_PARTY_ALIAS = { Bureau: 'Bureau of Meteorology' };
const tidyParty = p => {
  const t = String(p).replace(/\s+/g, ' ').replace(/(\S)\(/g, '$1 (').replace(/[\s\-–]+$/, '').trim();
  return OWNER_PARTY_ALIAS[t] || t;
};
const ownerParties = raw => [...new Set(String(raw || '').split(/\s*[/,]\s*/).map(tidyParty).filter(Boolean))];
// A party as asked for: the same tidying, any case, "Bureau" for the Bureau.
const partyKey = p => { const t = tidyParty(p); return (t.toLowerCase() === 'bureau' ? OWNER_PARTY_ALIAS.Bureau : t).toLowerCase(); };

function ownerFrom(sls, own) {
  const make = (raw, from, source) => {
    const parties = ownerParties(raw);
    return parties.length ? { name: parties.join(' / '), parties, from, source } : null;
  };
  if (sls && sls.owner && String(sls.owner).trim()) {
    return make(sls.owner, 'sls', `the Bureau's ${sls.jurisdiction || 'QLD'} Service Level Specification`);
  }
  return own && String(own).trim() ? make(own, 'station', 'recorded on the station') : null;
}

const SLS_OWNER_SELECT = 'station_id,bureau_number,owner,jurisdiction,' + SLS_ROLES.map(([k]) => k).join(',');

// Every live station's owner, by id: the SLS rows that name a station and the
// few stations with an owner of their own — five reads, kept ten minutes in
// the isolate and at the edge. The SLS changes by edition, not by the hour.
const ownersOf = rc => memo('owners', 600000, async () => {
  const [sls, own] = await Promise.all([
    rc.up.selectAll('sls_location', [['select', SLS_OWNER_SELECT], ['station_id', 'not.is.null'],
      ['order', 'station_id.asc,bureau_number.asc,jurisdiction.asc']], 4 * LIMITS.candidateMax, { ttl: 600 }),
    rc.up.selectAll('station', [['select', 'id,owner'], ['deleted_at', 'is.null'], ['owner', 'not.is.null'],
      ['order', 'id.asc']], LIMITS.candidateMax, { ttl: 600 }),
  ]);
  const first = new Map();
  for (const r of bySlsRank(sls.rows)) if (!first.has(r.station_id)) first.set(r.station_id, r);
  const ownBy = new Map(own.rows.map(r => [r.id, r.owner]));
  const out = new Map();
  for (const id of new Set([...first.keys(), ...ownBy.keys()])) {
    const o = ownerFrom(first.get(id), ownBy.get(id));
    if (o) out.set(id, o);
  }
  return out;
});

// When each window was last worked out: { days → { at, detail } }.
async function cardRuns(rc) {
  const { rows } = await rc.up.select('health_card_run', [['select', 'days,at,detail'], ['order', 'days.asc']]);
  return new Map(rows.map(r => [Number(r.days), r]));
}

function windowOf(run, days) {
  const d = (run && run.detail) || {};
  return {
    days,
    from: typeof d.t0 === 'string' ? d.t0 : null,
    to: typeof d.t1 === 'string' ? d.t1 : (run ? run.at : null),
    time_zone: typeof d.tz === 'string' && d.tz ? d.tz : 'Australia/Brisbane',
  };
}

// One station's health, as both routes answer it: the station, its owner, and
// its card for the window — or that the window holds nothing from it.
function healthRow(rc, st, { card, owner, days, heardAt }) {
  const c = card ? card.card || {} : null;
  const lastHeard = c ? c.last_heard_at || null : heardAt || null;
  return {
    id: st.id,
    name: st.name || (c && c.name) || st.id,
    station_number: st.station_number || null,
    lat: num(st.lat),
    lon: num(st.lon),
    kinds: stationKinds(st),
    basin: st.basin || null,
    stream: st.stream || null,
    radio_network_ids: st.radio_network_ids || [],
    owner: owner || null,
    status: c ? (card.status || c.status || null) : 'not heard',
    worst: c ? card.worst || null : null,
    attention: c ? card.attention || 0 : 0,
    last_heard_at: lastHeard,
    minutes_since_heard: lastHeard ? minutesSince(lastHeard, rc.now) : null,
    heard_by: c ? c.heard_by || [] : [],
    findings: c ? c.findings || [] : [],
    schedule: c ? c.schedule || null : null,
    battery: c && c.battery ? { ...c.battery, thresholds_v: BATTERY_THRESHOLDS_V } : null,
    link: `${rc.origin}${API_PREFIX}/stations/${encodeURIComponent(st.id)}/health${days === HEALTH_DEFAULT_DAYS ? '' : `?days=${days}`}`,
  };
}

const HEALTH_NOTES = {
  rules: 'Station Health\'s own rules (health-analysis.js — the Station Health tab\'s), run by the server every fifteen minutes over the window\'s telemetry ingested into Flood-Net. A check counts as missed only when a receiver that hears the station was listening; checks missed network-wide, or when nobody was listening, are counted apart. A missed check with the station\'s other reports (a rain tip, a level change) heard within half an hour is a check lost while the station was on the air: it ends a spell, and the missed-checks findings say how many there were.',
  scope: 'Only stations whose telemetry reaches Flood-Net can be judged: most report through the Bureau\'s own systems, and a station with nothing here may simply not send to Flood-Net.',
  status: 'status is the station\'s worst own finding (critical, warn, info), ok when nothing was found, irregular when no check schedule could be learned (it may report on events only), or not heard when the window holds nothing from it.',
};

function freshnessNotes(notes, run, days, rc) {
  if (!run) {
    notes.push(`The server has not worked out the ${days}-day cards yet. Its run reports them every fifteen minutes once db/migrations/0085_health_cards.sql is applied; until then the stations silent now are at /api/v1/health/silent.`);
    return null;
  }
  const ago = minutesSince(run.at, rc.now);
  if (ago > SILENT_STALE_MINUTES) {
    notes.push(`The server last worked this window out ${ago} minutes ago — its every-fifteen-minutes run may have stopped, so this is older than it looks.`);
  }
  if (run.detail && run.detail.complete === false) {
    notes.push('The server\'s last run could not read the whole window (it hit its row cap), so a station it did not reach keeps its card from the run before.');
  }
  return ago;
}

async function stationHealthEndpoint(rc, rawId, params) {
  const days = parseDays(params.days);
  const { row: st, resolved_from } = await resolveStationRow(rc, rawId, HEALTH_STATION_SELECT + ',owner');
  const [card, runs, health, sls] = await Promise.all([
    rc.up.select('health_card', [['select', `${CARD_SUMMARY_SELECT},card,changed_at`], ['days', `eq.${days}`], ['station_id', `eq.${st.id}`]]),
    cardRuns(rc),
    settle(healthRowsFor(rc, st.id)),
    settle(rc.up.select('sls_location', [['select', SLS_OWNER_SELECT], ['station_id', `eq.${st.id}`], ['order', 'bureau_number.asc']])),
  ]);
  const notes = [];
  const run = runs.get(days) || null;
  const got = card.rows[0] || null;
  const heard = health.ok ? (health.value[0] || null) : null;
  const owner = ownerFrom(sls.ok ? bySlsRank(sls.value.rows)[0] : null, st.owner);
  const row = healthRow(rc, st, { card: got, owner, days, heardAt: heard && (heard.last_reading_at || heard.last_seen_at) });
  const ago = freshnessNotes(notes, run, days, rc);
  if (!run) row.status = 'not recorded';
  else if (!got) {
    const longer = HEALTH_WINDOWS.filter(w => w > days);
    notes.push(`Nothing from ${row.name} reached Flood-Net in the last ${days} days, so there is nothing to work out.`
      + (row.last_heard_at ? ` Flood-Net last heard it at ${row.last_heard_at}.` : health.ok ? ' Flood-Net has never heard it.' : '')
      + (longer.length ? ` A longer window (days=${longer[longer.length - 1]}) may reach back to it.` : ''));
  }
  if (!health.ok && !got) notes.push('When the ingest last heard it could not be read just now.');
  notes.push(HEALTH_NOTES.rules, HEALTH_NOTES.status, HEALTH_NOTES.scope);
  const others = {};
  for (const w of HEALTH_WINDOWS) {
    if (w !== days) others[w] = `${rc.origin}${API_PREFIX}/stations/${encodeURIComponent(st.id)}/health?days=${w}`;
  }
  const { link, ...rest } = row;
  return {
    ...(resolved_from ? { resolved_from } : {}),
    ...rest,
    days,
    window: windowOf(run, days),
    checked_at: run ? run.at : null,
    minutes_since_checked: ago,
    card_changed_at: got ? got.changed_at || null : null,
    other_windows: others,
    notes,
    links: stationLinks(rc, st.id),
    source: 'meganet.health_card (the server\'s Station Health run, one card per station heard per window); meganet.health_card_run; meganet.station; meganet.sls_location (owner); meganet.station_health (when the ingest last heard it)',
    generated_at: new Date().toISOString(),
  };
}

const MIN_SEVERITY = ['critical', 'warn', 'info'];

function parseIds(v) {
  if (v === undefined) return undefined;
  const ids = uniq(String(v).split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
  if (!ids.length) throw bad('"ids" is empty: give station ids, comma-separated.');
  const badId = ids.find(id => !STATION_ID_RE.test(id));
  if (badId) throw bad(`"${badId.slice(0, 80)}" in "ids" is not a station id. Station ids are lowercase slugs such as "abergowrie_br_al".`);
  if (ids.length > LIMITS.listMax) throw bad(`"ids" names ${ids.length} stations; at most ${LIMITS.listMax} at a time.`);
  return ids;
}

function parseOwners(v) {
  if (v === undefined) return undefined;
  const raw = cleanText(v, 'owner', 300);
  const want = uniq(raw.split(',').map(s => s.trim()).filter(Boolean));
  if (!want.length) throw bad('"owner" is empty.');
  return want;
}

async function healthFindingsEndpoint(rc, params) {
  const notes = [];
  const f = {
    owner: parseOwners(params.owner),
    ids: parseIds(params.ids),
    network: parseSlug(params.network, 'network'),
    basin: cleanText(params.basin, 'basin'),
    type: parseEnum(params.type, 'type', ['rain', 'river', 'repeater', 'base']),
    bbox: parseBbox(params.bbox),
    min_severity: parseEnum(params.min_severity, 'min_severity', MIN_SEVERITY),
    days: parseDays(params.days),
    limit: parseIntParam(params.limit, 'limit', { min: 1, max: LIMITS.listMax, dflt: LIMITS.listDefault, clampMax: true }, notes),
    offset: parseIntParam(params.offset, 'offset', { min: 0, max: LIMITS.offsetMax, dflt: 0 }),
  };
  const echo = stripNulls({ owner: f.owner ? f.owner.join(',') : undefined, ids: f.ids ? f.ids.join(',') : undefined,
    network: f.network, basin: f.basin, type: f.type,
    bbox: f.bbox ? [f.bbox.west, f.bbox.south, f.bbox.east, f.bbox.north].join(',') : undefined,
    min_severity: f.min_severity, days: f.days, limit: f.limit, offset: f.offset });
  // Named stations are all answered, found or not, unless a severity is asked
  // for too; otherwise a station is listed for a finding at the least severe
  // asked (any, by default).
  const everyNamed = !!f.ids && !f.min_severity;
  const least = f.min_severity || 'info';
  const sevs = MIN_SEVERITY.slice(0, MIN_SEVERITY.indexOf(least) + 1);

  const filters = stationFilterPairs({ basin: f.basin, network: f.network, type: f.type });
  if (f.type === 'rain' || f.type === 'river') filters.push(logicPair([TYPE_TERMS[f.type]]));
  if (f.bbox) {
    filters.push(['lat', `gte.${f.bbox.south}`], ['lat', `lte.${f.bbox.north}`],
      ['lon', `gte.${f.bbox.west}`], ['lon', `lte.${f.bbox.east}`]);
  }

  // 1. The window's summaries, and when it was last worked out.
  const pairs = [['select', CARD_SUMMARY_SELECT], ['days', `eq.${f.days}`], ['order', 'station_id.asc']];
  if (f.ids) pairs.push(['station_id', `in.${pgList(f.ids)}`]);
  if (!everyNamed) pairs.push(['worst', `in.${pgList(sevs)}`]);
  const [found, runs] = await Promise.all([
    rc.up.selectAll('health_card', pairs, LIMITS.candidateMax),
    cardRuns(rc),
  ]);
  const run = runs.get(f.days) || null;
  const summaries = new Map(found.rows.map(r => [r.station_id, r]));

  // 2. Those stations — or every one named — live and matching the filters.
  const wanted = f.ids || [...summaries.keys()];
  const rowsById = wanted.length ? byKey(await stationRowsByIds(rc, wanted, HEALTH_STATION_SELECT, filters)) : new Map();
  // A named station missing from them is unknown — unless a filter left it
  // out (stationFilterPairs always holds the deleted_at pair), which one more
  // read tells apart.
  let unknownIds = [];
  if (f.ids) {
    const missing = f.ids.filter(id => !rowsById.has(id));
    const live = missing.length && filters.length > 1
      ? byKey(await stationRowsByIds(rc, missing, 'id', [['deleted_at', 'is.null']])) : new Map();
    unknownIds = missing.filter(id => !live.has(id));
  }

  // 3. Whose each is.
  const owners = await settle(ownersOf(rc));
  const ownerMap = owners.ok ? owners.value : new Map();
  if (!owners.ok) {
    if (f.owner) throw owners.error;
    notes.push('Station owners could not be read just now; owner is null on every row.');
  }
  let candidates = [...rowsById.keys()].filter(id => everyNamed || summaries.has(id));
  const facet = new Map();
  for (const id of candidates) {
    const o = ownerMap.get(id);
    for (const p of o ? o.parties : ['none']) facet.set(p, (facet.get(p) || 0) + 1);
  }
  if (f.owner) {
    const want = new Set(f.owner.map(partyKey));
    candidates = candidates.filter(id => {
      const o = ownerMap.get(id);
      return o ? o.parties.some(p => want.has(partyKey(p))) : want.has('none');
    });
    if (!candidates.length && !f.ids) {
      notes.push(`No station in this window has the owner ${f.owner.map(o => `"${o}"`).join(' or ')}; "owners" lists those that do, with how many stations each.`);
    }
  }

  // Worst first; then the most needing attention, the most found, the id. A
  // station named and not heard goes last.
  const rank = id => { const s = summaries.get(id); return s ? (SEVERITY_RANK[s.worst] ?? 3) : 4; };
  candidates.sort((a, b) => rank(a) - rank(b)
    || ((summaries.get(b)?.attention || 0) - (summaries.get(a)?.attention || 0))
    || ((summaries.get(b)?.findings || 0) - (summaries.get(a)?.findings || 0))
    || (a < b ? -1 : a > b ? 1 : 0));
  const pageIds = candidates.slice(f.offset, f.offset + f.limit);

  // 4. The page's cards, and when the ingest last heard a named station the
  //    window holds nothing from.
  const heardIds = pageIds.filter(id => summaries.has(id));
  const silentIds = pageIds.filter(id => !summaries.has(id));
  const [cards, heard] = await Promise.all([
    heardIds.length ? rc.up.select('health_card', [['select', `${CARD_SUMMARY_SELECT},card`], ['days', `eq.${f.days}`],
      ['station_id', `in.${pgList(heardIds)}`]]) : { rows: [] },
    silentIds.length ? settle(rc.up.select('station_health', [['select', 'station_id,last_seen_at,last_reading_at'],
      ['station_id', `in.${pgList(silentIds)}`], ['order', 'last_seen_at.desc.nullslast']])) : { ok: true, value: { rows: [] } },
  ]);
  const cardBy = byKey(cards.rows, 'station_id');
  const heardBy = new Map();
  if (heard.ok) for (const r of heard.value.rows) if (!heardBy.has(r.station_id)) heardBy.set(r.station_id, r.last_reading_at || r.last_seen_at);
  const page = pageIds.map(id => healthRow(rc, rowsById.get(id), {
    card: cardBy.get(id) || null, owner: ownerMap.get(id) || null, days: f.days, heardAt: heardBy.get(id) || null }));

  const ago = freshnessNotes(notes, run, f.days, rc);
  if (!run) page.forEach(r => { if (r.status === 'not heard') r.status = 'not recorded'; });
  if (unknownIds.length) notes.push(`${unknownIds.length} id(s) named no live station: ${unknownIds.join(', ')}.`);
  if (found.truncated) notes.push(`More than ${LIMITS.candidateMax} stations in this window; this answer covers the first ${LIMITS.candidateMax}.`);
  notes.push(HEALTH_NOTES.rules, HEALTH_NOTES.status, HEALTH_NOTES.scope);

  const nextOffset = f.offset + page.length;
  const nextParams = {};
  for (const k of FINDINGS_PARAMS) if (params[k] !== undefined) nextParams[k] = params[k];
  nextParams.limit = String(f.limit);
  return {
    count: page.length,
    total: candidates.length,
    limit: f.limit,
    offset: f.offset,
    next: page.length && nextOffset < candidates.length ? pageLink(rc, '/health/findings', nextParams, nextOffset) : null,
    query: echo,
    days: f.days,
    window: windowOf(run, f.days),
    checked_at: run ? run.at : null,
    minutes_since_checked: ago,
    owners: [...facet.entries()].map(([owner, stations]) => ({ owner, stations }))
      .sort((a, b) => b.stations - a.stations || (a.owner < b.owner ? -1 : 1)),
    stations: page,
    ...(unknownIds.length ? { unknown_ids: unknownIds } : {}),
    notes,
    source: 'meganet.health_card (the server\'s Station Health run, one card per station heard per window); meganet.health_card_run; meganet.station; meganet.sls_location and meganet.station (owners); meganet.station_health (when the ingest last heard a station named and not heard)',
    generated_at: new Date().toISOString(),
  };
}

// ── Catchments and networks ──────────────────────────────────────────────────

async function catchmentsEndpoint(rc) {
  const cats = await catchmentsOf(rc);
  return {
    count: cats.length,
    catchments: cats.map(c => stripNulls({ ...c, area_sqkm: num(c.area_sqkm) })),
    note: 'The 77 Queensland drainage basins. GET /api/v1/catchments/{id} lists a basin\'s stations; ?catchment= on /api/v1/stations filters by id or name.',
    source: 'meganet.catchment',
    generated_at: new Date().toISOString(),
  };
}

async function catchmentEndpoint(rc, rawId, params) {
  const want = String(rawId || '').trim().toLowerCase();
  if (!want || want.length > 80) throw bad('A catchment id is needed, e.g. /api/v1/catchments/herbert.');
  const cats = await catchmentsOf(rc);
  const c = cats.find(x => x.id === want) || cats.find(x => (x.name || '').toLowerCase() === want.replace(/_/g, ' '));
  if (!c) {
    const near = cats.filter(x => x.id.includes(want) || (x.name || '').toLowerCase().includes(want)).slice(0, 10);
    throw new ApiError(404, 'catchment not found', `No catchment has the id "${want}". GET /api/v1/catchments lists the 77.`,
      near.length ? { candidates: near.map(x => ({ id: x.id, name: x.name })) } : null);
  }
  const list = await listStations(rc, params, { catchmentIds: [c.id], path: `/catchments/${encodeURIComponent(c.id)}` });
  return {
    catchment: stripNulls({ ...c, area_sqkm: num(c.area_sqkm) }),
    ...list,
    source: 'meganet.catchment; meganet.station (catchment_ids, point-in-polygon)',
  };
}

async function networksEndpoint(rc) {
  const [nets, hubs, rms] = await Promise.all([networksOf(rc), hubsOf(rc), rmSystemsOf(rc)]);
  return {
    radio_networks: nets,
    hubs: hubs.map(h => stripNulls({ ...h, area_sqkm: num(h.area_sqkm) })),
    rm_systems: rms,
    notes: [
      'radio_networks: the Bureau radio networks a station can belong to (filter with ?network=<id>).',
      'hubs: the Bureau\'s field maintenance regions (filter with ?hub=<id>).',
      'rm_systems: Radio Mobile transmitter/receiver presets a station\'s rm_system_id points at.',
    ],
    source: 'meganet.radio_network, meganet.hub, meganet.rm_system',
    generated_at: new Date().toISOString(),
  };
}

// ── The API's own changes ────────────────────────────────────────────────────
// docs/api-changelog.json, read through ASSETS (worker/changelog.js): the list
// worker/notify.js emails an entry of to everybody who asked, the first run
// after the push that adds it.

async function changelogEndpoint(rc) {
  let log;
  try {
    log = await readChangelog(rc.env, rc.origin, rc.now);
  } catch (err) {
    const e = new ApiError(503, 'not available', `The API changelog could not be read: ${err.message}.`, { file: CHANGELOG_PATH });
    e.retry = !err.unbound;
    throw e;
  }
  const latest = log.entries[0] || null;
  return {
    count: log.entries.length,
    latest: latest ? { id: latest.id, date: latest.date, title: latest.title, breaking: latest.breaking } : null,
    entries: log.entries,
    notify: {
      sign_up: `${PUBLIC_ORIGIN}/api#notify`,
      what: 'Leave your address on that page to be emailed each new entry: a link to confirm it comes first, and every email after that has a link to stop them.',
    },
    note: 'Every change to this API that someone using it would notice — a route, a field, a limit, a tool — newest first. '
      + 'breaking: true marks one that can stop a client working as it did before. A change with nothing to notice (a fix inside, a faster answer) is not listed.',
    source: CHANGELOG_PATH.replace(/^\//, ''),
    generated_at: new Date().toISOString(),
  };
}

// ── The index and the OpenAPI document ───────────────────────────────────────

export const ENDPOINTS = Object.freeze([
  { path: '/api/v1/', op: 'getApiIndex', summary: 'What this API is, its endpoints, limits and links.' },
  { path: '/api/v1/openapi.json', op: 'getOpenApi', summary: 'This API as an OpenAPI 3.1 document.' },
  { path: '/api/v1/stations', op: 'searchStations', summary: 'Search and filter stations; compact rows, or GeoJSON with format=geojson.' },
  { path: '/api/v1/stations/{id}', op: 'getStation', summary: 'One station\'s full register record, its SLS rows and health.' },
  { path: '/api/v1/stations/{id}/dossier', op: 'getStationDossier', summary: 'Everything a report needs about one station, labelled with its sources.' },
  { path: '/api/v1/stations/{id}/health', op: 'getStationHealth', summary: 'What Station Health says about one station over 3, 7 or 14 days: its findings, its check schedule day by day, its battery\'s night lows.' },
  { path: '/api/v1/stations/{id}/readings', op: 'getStationReadings', summary: 'Telemetry ingested into Flood-Net: raw, hourly or daily, bounded windows.' },
  { path: '/api/v1/stations/{id}/flood-levels', op: 'getStationFloodLevels', summary: 'Flood classes, SLS classes, crossings, gauge zero, flood effects, AEP levels and one AHD ladder.' },
  { path: '/api/v1/stations/{id}/benchmarks', op: 'getStationBenchmarks', summary: 'The Bureau\'s benchmarks at a station in numbers: each mark\'s number, level and datum, and what it reads on the gauge.' },
  { path: '/api/v1/stations/{id}/service-level', op: 'getStationServiceLevel', summary: 'The station\'s entries in the Service Level Specifications (Queensland; New South Wales and the ACT).' },
  { path: '/api/v1/stations/{id}/acma', op: 'getStationAcmaLicences', summary: 'The ACMA licences Flood-Net records for a station, and the ACMA register\'s licences at sites within radius_m of it.' },
  { path: '/api/v1/stations/{id}/receptions', op: 'getStationReceptions', summary: 'Every copy the base stations heard of a station\'s addresses — or a repeater\'s, and what it passes — each with its time, base station, frequency, level, SNR and carrier offset, and the station or repeater Flood-Net puts it down to.' },
  { path: '/api/v1/acma', op: 'getAcmaLicencesNear', summary: 'The ACMA register\'s licences at sites within radius_m of a point — for a site not built yet, or a move.' },
  { path: '/api/v1/stations/{id}/siting', op: 'getStationSiting', summary: 'A flood station siting screen at a station: FloodCheck\'s regional 1% AEP depth band at the pin and 40 m round it, the State\'s flood studies whose footprint holds or nears it, the nearest State stream gauges, the ground height, and the station\'s own flood levels. Screening only.' },
  { path: '/api/v1/siting', op: 'getSitingNear', summary: 'The same siting screen at any point in Queensland — for a site not built yet, or a move. Screening only.' },
  { path: '/api/v1/stations/{id}/radio-path', op: 'getStationRadioPath', summary: 'How a station\'s readings reach a base station: its repeaters, the backbone on, and the fade margin Flood-Net saved for each hop, stale or not.' },
  { path: '/api/v1/readings/latest', op: 'getLatestReadings', summary: 'Every station\'s newest reading on each channel, in one call: by network, basin, kind or bounding box.' },
  { path: '/api/v1/readings/heard', op: 'getReceiverReadings', summary: 'Every reading one receiver (a base station\'s Pi) took in since a time, in arrival order — the ones another receiver posted first included. For polling.' },
  { path: '/api/v1/health/silent', op: 'getSilentStations', summary: 'The stations Flood-Net is not hearing now, and the groups it stopped hearing together, from the server\'s own health run.' },
  { path: '/api/v1/health/findings', op: 'getHealthFindings', summary: 'Station Health for a page of stations, worst first — by owner, by station ids, or by network, basin, kind or bounding box.' },
  { path: '/api/v1/catchments', op: 'listCatchments', summary: 'The 77 Queensland drainage basins.' },
  { path: '/api/v1/catchments/{id}', op: 'getCatchment', summary: 'One basin and its stations.' },
  { path: '/api/v1/networks', op: 'listNetworks', summary: 'Radio networks, maintenance hubs and Radio Mobile systems.' },
  { path: '/api/v1/base-stations', op: 'listBaseStations', summary: 'The base stations that post what they hear to Flood-Net, by name, each with its receivers\' codes.' },
  { path: '/api/v1/changelog', op: 'getApiChangelog', summary: 'Every change to this API someone using it would notice, newest first — and how to be emailed the next one.' },
]);

function rateLimitWords() {
  return RATE_LIMITS.map(r => `${r.limit} requests / ${r.period} s per ${r.per}${r.name === 'burst' ? ' (burst)' : ''}`);
}

function apiIndex(rc) {
  return {
    name: 'Flood-Net station API',
    version: API_VERSION,
    read_only: true,
    description: 'Read-only, public station-level data from Flood-Net — the register of the Bureau of Meteorology\'s Queensland (and neighbouring) flood-warning telemetry network: field stations, repeaters, base stations, the radio paths between them with their saved fade margins, their Bureau flood-warning details, SLS entries, AEP levels, health, ingested readings and inspection numbers. Useful for drafting assessment reports, and for anything else.',
    endpoints: ENDPOINTS.map(e => ({ method: 'GET', path: e.path, summary: e.summary })),
    mcp: { url: `${rc.origin}${MCP_PATH}`, transport: 'Streamable HTTP (POST, JSON responses)', protocol_versions: MCP_VERSIONS },
    openapi: `${rc.origin}${API_PREFIX}/openapi.json`,
    docs: DOCS_URL,
    changelog: `${rc.origin}${API_PREFIX}/changelog`,
    notify: { sign_up: `${PUBLIC_ORIGIN}/api#notify`,
      what: 'An email to you each time this API changes in a way you would notice: leave your address on that page, confirm it from the email, stop with any email\'s link.' },
    limits: {
      rate: rateLimitWords(),
      client_name: `Name your client with the ${CLIENT_HEADER} header or ?client=<name> so your share of an address is your own.`,
      list_max: LIMITS.listMax,
      radius_max_km: LIMITS.radiusMaxKm,
      readings_max_rows: LIMITS.readingsMax,
      readings_window_max_days: LIMITS.windowMaxDays,
      latest_readings_max_stations: LIMITS.latestMax,
      cache_seconds: LIMITS.cacheSeconds,
    },
    station_ids: 'Lowercase slugs such as "abergowrie_br_al"; an all-digit id is also tried as a Bureau station number.',
    data_policy: 'Only what the public (anon) key can read, and public files the site already serves (the ACMA register extract): no inspection remarks, raw ingest payloads, photos or user data. See docs/access.md.',
    disclaimer: DISCLAIMER,
    generated_at: new Date().toISOString(),
  };
}

let OPENAPI_MEMO = null;
export function openApiDocument(origin = PUBLIC_ORIGIN) {
  if (OPENAPI_MEMO && OPENAPI_MEMO.origin === origin) return OPENAPI_MEMO.doc;
  const idParam = { $ref: '#/components/parameters/StationId' };
  const limitParam = (max, dflt) => ({ name: 'limit', in: 'query', required: false,
    description: `Rows per page, 1–${max} (default ${dflt}). Larger values are clamped with a note.`,
    schema: { type: 'integer', minimum: 1, maximum: max, default: dflt } });
  const offsetParam = { name: 'offset', in: 'query', required: false, description: 'Rows to skip, for paging; follow "next".',
    schema: { type: 'integer', minimum: 0, default: 0 } };
  const daysParam = { name: 'days', in: 'query', required: false,
    description: `The window Station Health works over, in days: ${HEALTH_WINDOWS.join(', ')} (default ${HEALTH_DEFAULT_DAYS}), as on the tab.`,
    schema: { type: 'integer', enum: [...HEALTH_WINDOWS], default: HEALTH_DEFAULT_DAYS } };
  const errors = {
    400: { $ref: '#/components/responses/BadRequest' },
    404: { $ref: '#/components/responses/NotFound' },
    429: { $ref: '#/components/responses/RateLimited' },
    502: { $ref: '#/components/responses/Upstream' },
    503: { $ref: '#/components/responses/Upstream' },
    504: { $ref: '#/components/responses/Upstream' },
  };
  const ok = (description, schema = { $ref: '#/components/schemas/Object' }) => ({
    200: { description, content: { 'application/json': { schema } } }, ...errors,
  });
  // JSON by default; GeoJSON, under its own media type, with format=geojson.
  const okOrGeo = (description, schema = { $ref: '#/components/schemas/Object' }) => ({
    200: { description, content: { 'application/json': { schema },
      'application/geo+json': { schema: { $ref: '#/components/schemas/FeatureCollection' } } } }, ...errors,
  });
  const formatParam = { name: 'format', in: 'query', required: false,
    description: 'json (default), or geojson: a GeoJSON FeatureCollection (RFC 7946) of Point features at [lon, lat], each feature\'s properties the row the JSON answer gives. A station with no recorded position is left out and named in omitted_without_position.',
    schema: { type: 'string', enum: FORMATS, default: 'json' } };
  const acmaAllParam = { name: 'all', in: 'query', required: false,
    description: 'true lists every licence within radius_m. By default only those a telemetry site\'s licensing is about: the station\'s recorded ones, those on its frequencies (or freq_mhz), the Bureau\'s and the rest of 148–174 MHz.',
    schema: { type: 'boolean', default: false } };
  const op = (operationId, summary, description, parameters, responses) =>
    ({ get: { operationId, summary, description, parameters, responses } });
  const q = (name, description, schema) => ({ name, in: 'query', required: false, description, schema });

  const doc = {
    openapi: '3.1.0',
    info: {
      title: 'Flood-Net station API',
      version: API_VERSION,
      summary: 'Read-only public station data from the Flood-Net telemetry network register.',
      description: `Read-only, public station-level data from Flood-Net (${PUBLIC_ORIGIN}): the register of the Bureau of Meteorology's Queensland flood-warning telemetry network. `
        + `Rate limited (${rateLimitWords().join('; ')}); a 429 carries Retry-After. The same data is served to MCP clients at ${MCP_URL}. `
        + `Documentation: ${DOCS_URL}. ${DISCLAIMER}`,
      license: { name: 'MIT', identifier: 'MIT' },
    },
    servers: [{ url: origin }],
    paths: {
      '/api/v1/': op('getApiIndex', 'API index', 'What this API is: endpoints, rate limits, links to the docs, the MCP server and this document.', [], ok('The index.')),
      '/api/v1/openapi.json': op('getOpenApi', 'OpenAPI document', 'This document.', [], ok('An OpenAPI 3.1 document.')),
      '/api/v1/stations': op('searchStations', 'Search stations',
        'Find stations by name, Bureau or AWRC number, or ALERT address; filter by catchment, basin, LGA, hub, network, role, kind or SLS gauge type; or list those near a point. Compact rows, or GeoJSON for a map; page with "next".',
        [
          q('q', 'Name words, a Bureau station number, an AWRC number or an ALERT address (2–100 characters; a number may be shorter). Ranked by relevance.', { type: 'string', minLength: 1, maxLength: LIMITS.qMaxLength }),
          q('near', 'A point as "lat,lon" in decimal degrees; results are sorted by distance and carry distance_km, bearing_deg and direction.', { type: 'string', pattern: '^-?\\d+(\\.\\d+)?,-?\\d+(\\.\\d+)?$' }),
          q('radius_km', `Radius around "near", 0.01–${LIMITS.radiusMaxKm} km (default ${LIMITS.radiusDefaultKm}).`, { type: 'number', minimum: 0.01, maximum: LIMITS.radiusMaxKm }),
          q('catchment', 'A Queensland drainage basin, by id ("herbert") or name ("Herbert"). See /api/v1/catchments.', { type: 'string' }),
          q('basin', 'Words in the Bureau\'s basin name for the station, e.g. "Burdekin".', { type: 'string' }),
          q('lga', 'Words in the local government area, e.g. "Townsville".', { type: 'string' }),
          q('hub', 'A maintenance hub id, e.g. "cairns". See /api/v1/networks.', { type: 'string' }),
          q('network', 'A radio network id. See /api/v1/networks.', { type: 'string' }),
          q('role', 'The station\'s role in the network.', { type: 'string', enum: ['field', 'repeater', 'base'] }),
          q('type', 'A kind: rain or river (from ALERT addresses, location types and the Bureau\'s river height list), repeater or base.', { type: 'string', enum: ['rain', 'river', 'repeater', 'base'] }),
          q('manual', 'true: stations the Service Level Specification lists as Manual; false: as Automatic. Stations not in the SLS match neither.', { type: 'boolean' }),
          formatParam,
          limitParam(LIMITS.listMax, LIMITS.listDefault), offsetParam,
        ], okOrGeo('A page of compact station rows, or a GeoJSON FeatureCollection of them.', { $ref: '#/components/schemas/StationList' })),
      '/api/v1/stations/{id}': op('getStation', 'Get a station',
        'One station\'s full register record (the stations.json fragment), its Service Level Specification rows and its latest health row.',
        [idParam], ok('The station.')),
      '/api/v1/stations/{id}/dossier': op('getStationDossier', 'Get a station dossier',
        'Everything an assessment report needs about one station in one call: identity, location, radio, telemetry and health, SLS, Bureau flood details, AEP levels, inspections, nearby stations — each section labelled with its source and status.',
        [idParam], ok('The dossier.')),
      '/api/v1/stations/{id}/health': op('getStationHealth', 'Get a station\'s health',
        'Station Health on one station over 3, 7 or 14 days: its findings worst first (severity, title, detail, action, since, evidence), its learned check schedule with checks received and missed each day, and its battery\'s night lows and trend. From the server\'s run every 15 minutes.',
        [idParam, daysParam], ok('The station\'s health over the window.')),
      '/api/v1/stations/{id}/readings': op('getStationReadings', 'Get readings',
        `Telemetry ingested into Flood-Net for one station. raw: up to ${LIMITS.windowMaxDays.raw} days; hourly: ${LIMITS.windowMaxDays.hourly}; daily: ${LIMITS.windowMaxDays.daily}. At most ${LIMITS.readingsMax} rows per call.`,
        [
          idParam,
          q('from', 'Start, ISO 8601 date or date-time (default: the window before "to").', { type: 'string' }),
          q('to', 'End (exclusive for raw and hourly), ISO 8601 (default: now).', { type: 'string' }),
          q('resolution', 'raw readings, or hourly or daily rollups (default hourly).', { type: 'string', enum: ['raw', 'hourly', 'daily'], default: 'hourly' }),
          q('channel', 'One channel: an ALERT address (6128 or a:6128), s:<number>/<channel>, or a sensor type such as "Water Level".', { type: 'string' }),
          limitParam(LIMITS.readingsMax, LIMITS.readingsDefault), offsetParam,
        ], ok('Readings or rollups.')),
      '/api/v1/stations/{id}/flood-levels': op('getStationFloodLevels', 'Get flood levels',
        'Flood classes (by edition), the SLS classes, crossings, the gauge zero and datum, flood effects, AEP levels and one ladder in m AHD — with the datum caveats.',
        [idParam], ok('Flood levels.')),
      '/api/v1/stations/{id}/benchmarks': op('getStationBenchmarks', 'Get a station\'s benchmarks',
        'The survey marks the Bureau\'s HDB lists for the station\'s gauge, in numbers: each mark\'s number, level and datum, and what it reads on the gauge where it and the gauge zero are both AHD or both State. Not what a mark is or where.',
        [idParam], ok('The station\'s benchmarks, in the order the report lists them.')),
      '/api/v1/stations/{id}/service-level': op('getStationServiceLevel', 'Get the SLS entries',
        'The station\'s entries in the Service Level Specifications (QLD; NSW and the ACT), one per document that lists it: gauge type, data type, priority, owner, schedules, flood classes and prediction — and the NSW gauge datum and AWRC number — with each edition.',
        [idParam], ok('The SLS entries.')),
      '/api/v1/stations/{id}/acma': op('getStationAcmaLicences', 'Get a station\'s ACMA licences',
        'The ACMA licences Flood-Net records for the station, each looked up in the register; the register\'s licences at sites within radius_m, with licensee, frequencies, power, distance and whether it matches a station frequency; and the repeaters that relay it.',
        [
          idParam,
          q('radius_m', `Metres around the station to list the register's licences, 1–${LIMITS.acmaRadiusMaxM} (default ${LIMITS.acmaRadiusDefaultM}).`, { type: 'number', minimum: 1, maximum: LIMITS.acmaRadiusMaxM, default: LIMITS.acmaRadiusDefaultM }),
          q('freq_mhz', `Frequencies in MHz, comma-separated (up to ${LIMITS.acmaFreqsMax}), to match the register against besides those Flood-Net records — e.g. 151.525. A match is within ${MATCH_KHZ} kHz.`, { type: 'string', maxLength: 100 }),
          acmaAllParam,
        ], ok('The recorded licences, the register around the station, and the repeaters that relay it.')),
      '/api/v1/acma': op('getAcmaLicencesNear', 'Get the ACMA licences near a point',
        'The ACMA register\'s licences at sites within radius_m of a point — for a site not built yet, or a station being moved: licensee, frequencies, power, emission, distance, the site\'s stated precision.',
        [
          { ...q('near', 'The point, "lat,lon" in decimal degrees.', { type: 'string', pattern: '^-?\\d+(\\.\\d+)?,-?\\d+(\\.\\d+)?$' }), required: true },
          q('radius_m', `Metres around the point, 1–${LIMITS.acmaRadiusMaxM} (default ${LIMITS.acmaRadiusDefaultM}).`, { type: 'number', minimum: 1, maximum: LIMITS.acmaRadiusMaxM, default: LIMITS.acmaRadiusDefaultM }),
          q('freq_mhz', `Frequencies in MHz, comma-separated (up to ${LIMITS.acmaFreqsMax}), to flag the licences on — e.g. 151.525. A match is within ${MATCH_KHZ} kHz.`, { type: 'string', maxLength: 100 }),
          acmaAllParam,
        ], ok('The register\'s licences around the point.')),
      '/api/v1/stations/{id}/siting': op('getStationSiting', 'Get a flood station siting screen',
        'At the station: FloodCheck\'s regional 1% AEP depth class at and round the pin, the State\'s flood studies near it, the nearest State gauges, ground height (m AHD), and the station\'s flood levels and peaks. Screening only: not a depth at the pin.',
        [idParam], ok('The siting screen.')),
      '/api/v1/siting': op('getSitingNear', 'Get a flood station siting screen at a point',
        'The same screen as /stations/{id}/siting at any point in Queensland, without a station\'s own flood levels — for a site not built yet, or a move. Screening only.',
        [{ ...q('near', 'The point, "lat,lon" in decimal degrees, in Queensland.', { type: 'string', pattern: '^-?\\d+(\\.\\d+)?,-?\\d+(\\.\\d+)?$' }), required: true }],
        ok('The siting screen at the point.')),
      '/api/v1/stations/{id}/radio-path': op('getStationRadioPath', 'Get a station\'s radio path to base',
        'How a station\'s readings reach a base station: the repeaters that pass its ALERT addresses, the routes on along the backbone, each hop\'s saved fade margin and whether it is stale, the best path and its weakest hop, and its measured path margins.',
        [idParam], ok('The routes to a base station, hop by hop, with the saved figures.')),
      '/api/v1/stations/{id}/receptions': op('getStationReceptions', 'Get a station\'s receptions',
        `Every copy the base stations heard of a station's addresses — for a repeater, also of each address it passes: time, base station, frequency, level, SNR, carrier offset, and sent_by, the station or repeater it is put down to. The last ${LIMITS.receptionsSinceMaxDays} days, ${LIMITS.receptionsWindowHours} hours a call.`,
        [
          idParam,
          q('since', `Start, ISO 8601 (default ${LIMITS.receptionsDefaultHours} hour before until; at most ${LIMITS.receptionsSinceMaxDays} days ago).`, { type: 'string' }),
          q('until', `End, ISO 8601 (default now, or ${LIMITS.receptionsWindowHours} hours after since). At most ${LIMITS.receptionsWindowHours} hours after since.`, { type: 'string' }),
          q('at', `One reading's time, ISO 8601, instead of since/until: its copies, ${LIMITS.receptionsAtSeconds} s either side.`, { type: 'string' }),
          q('base_station', 'Only one base station\'s copies, by name — /api/v1/base-stations lists them.', { type: 'string', maxLength: 120 }),
          limitParam(LIMITS.receptionsMax, LIMITS.receptionsDefault), offsetParam,
        ], ok('The copies heard, oldest first, each with what sent it, and a summary by sender and base station.')),
      '/api/v1/readings/latest': op('getLatestReadings', 'Get the latest readings',
        'Every station Flood-Net holds telemetry for, each channel\'s newest reading and its age, in one call — filtered by radio network, basin, kind or bounding box. Most stations report through the Bureau\'s own systems and are absent.',
        [
          q('network', 'A radio network id. See /api/v1/networks.', { type: 'string' }),
          q('basin', 'Words in the Bureau\'s basin name for the station, e.g. "Burdekin".', { type: 'string' }),
          q('type', 'A kind: rain, river, repeater or base — the same rule as /api/v1/stations.', { type: 'string', enum: ['rain', 'river', 'repeater', 'base'] }),
          q('bbox', 'A bounding box, "west,south,east,north" in decimal degrees — longitude first, as GeoJSON has it — e.g. 152.5,-28.2,153.6,-27.0.', { type: 'string', pattern: '^-?\\d+(\\.\\d+)?(,-?\\d+(\\.\\d+)?){3}$' }),
          formatParam,
          limitParam(LIMITS.latestMax, LIMITS.latestDefault), offsetParam,
        ], okOrGeo('A page of stations, each with its channels\' newest readings; or a GeoJSON FeatureCollection of them.')),
      '/api/v1/readings/heard': op('getReceiverReadings', 'Get what a receiver heard',
        'Every reading one receiver took in since a time, in the order it arrived — whether its copy was the one stored or another receiver posted the reading first and this one\'s copy was counted on it. Made for polling: call again with since=next_since.',
        [
          { ...q('receiver', 'A base station by name — "18 Bateson", every receiver it has had; /api/v1/base-stations lists them — or one receiver by the code a reading\'s path carries without the stick and frequency: "rpi-6dfef7f4" for the path "serial-monitor/rpi-6dfef7f4-sdr1-152.400".', { type: 'string', minLength: 2, maxLength: 120 }), required: true },
          q('since', `Readings that arrived after this instant, ISO 8601 (default ${LIMITS.heardSinceDefaultMin} minutes ago; at most ${LIMITS.heardSinceMaxDays} days ago). Pass the last answer's next_since.`, { type: 'string' }),
          limitParam(LIMITS.heardMax, LIMITS.heardDefault),
        ], ok('The readings the receiver heard, in arrival order, and next_since for the next call.')),
      '/api/v1/health/silent': op('getSilentStations', 'Get the silent stations',
        'Stations not heard now — checks Flood-Net\'s receivers missed while hearing others — worst first, with when each was last heard, and groups gone unheard together. Not what the stations sent: ARRO says if one kept reporting. From the server\'s run every 15 minutes; checked_at says when.',
        [
          q('network', 'A radio network id. See /api/v1/networks.', { type: 'string' }),
          q('basin', 'Words in the Bureau\'s basin name for the station, e.g. "Burdekin".', { type: 'string' }),
          q('type', 'A kind: rain, river, repeater or base — the same rule as /api/v1/stations.', { type: 'string', enum: ['rain', 'river', 'repeater', 'base'] }),
          q('bbox', 'A bounding box, "west,south,east,north" in decimal degrees — longitude first — e.g. 152.5,-28.2,153.6,-27.0.', { type: 'string', pattern: '^-?\\d+(\\.\\d+)?(,-?\\d+(\\.\\d+)?){3}$' }),
          q('severity', 'Only critical, or only warn.', { type: 'string', enum: ['critical', 'warn'] }),
          formatParam,
          limitParam(LIMITS.latestMax, LIMITS.latestDefault), offsetParam,
        ], okOrGeo('A page of silent stations, worst first, and the groups; or a GeoJSON FeatureCollection of the stations.')),
      '/api/v1/health/findings': op('getHealthFindings', 'Get Station Health findings',
        'Station Health for a page of stations, worst first, each as getStationHealth answers it — to plan a maintenance run: by owner, station ids, network, basin, kind or bounding box. Lists stations with a finding at min_severity or worse; with ids, every station named.',
        [
          q('owner', 'Station owners, comma-separated, as the Service Level Specification (or the station) names them — e.g. "Seqwater" or "Bureau of Meteorology"; "none" for no owner on record. The answer\'s owners lists them.', { type: 'string', maxLength: 300 }),
          q('ids', `Station ids, comma-separated, up to ${LIMITS.listMax} — every one is answered, with or without findings, unless min_severity is given too.`, { type: 'string' }),
          q('network', 'A radio network id. See /api/v1/networks.', { type: 'string' }),
          q('basin', 'Words in the Bureau\'s basin name for the station, e.g. "Burdekin".', { type: 'string' }),
          q('type', 'A kind: rain, river, repeater or base — the same rule as /api/v1/stations.', { type: 'string', enum: ['rain', 'river', 'repeater', 'base'] }),
          q('bbox', 'A bounding box, "west,south,east,north" in decimal degrees — longitude first — e.g. 152.5,-28.2,153.6,-27.0.', { type: 'string', pattern: '^-?\\d+(\\.\\d+)?(,-?\\d+(\\.\\d+)?){3}$' }),
          q('min_severity', 'The least severe finding a station must have to be listed: critical, warn (needs attention) or info (any; the default).', { type: 'string', enum: MIN_SEVERITY }),
          daysParam,
          limitParam(LIMITS.listMax, LIMITS.listDefault), offsetParam,
        ], ok('A page of stations\' health, worst first, and the owners in the window.')),
      '/api/v1/catchments': op('listCatchments', 'List catchments', 'The 77 Queensland drainage basins with basin number, area and drainage division.', [], ok('Catchments.')),
      '/api/v1/catchments/{id}': op('getCatchment', 'Get a catchment and its stations', 'One basin (by id or name) and a page of its stations.',
        [{ name: 'id', in: 'path', required: true, description: 'Catchment id, e.g. "herbert".', schema: { type: 'string' } },
          limitParam(LIMITS.listMax, LIMITS.listDefault), offsetParam], ok('The catchment and a page of its stations.')),
      '/api/v1/networks': op('listNetworks', 'List networks and hubs', 'Radio networks, maintenance hubs and Radio Mobile system presets — the ids ?network= and ?hub= take.', [], ok('Networks, hubs and systems.')),
      '/api/v1/base-stations': op('listBaseStations', 'List the base stations', 'The base stations that post what they hear to Flood-Net, by the name people call them — the name ?receiver= takes at /api/v1/readings/heard and a reading\'s base_station gives — each with its receivers\' codes, the register station it stands at and when it last checked in.', [], ok('The base stations, by name.')),
      '/api/v1/changelog': op('getApiChangelog', 'Get the API\'s changes',
        'Every change to this API that someone using it would notice — a route, a field, a limit, a tool — newest first, each with its date, a plain-words summary, whether it is breaking, and links. Sign up at /api#notify to be emailed each one.',
        [], ok('The changes, newest first.')),
    },
    components: {
      parameters: {
        StationId: { name: 'id', in: 'path', required: true,
          description: 'A station id — a lowercase slug such as "abergowrie_br_al". An all-digit id is also tried as a Bureau station number.',
          schema: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,64}$' } },
      },
      responses: {
        BadRequest: { description: 'A parameter is missing, malformed or out of range; detail says which.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        NotFound: { description: 'No such station, catchment or endpoint.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        RateLimited: { description: 'Rate limited. Wait retry_after seconds (also the Retry-After header).',
          headers: { 'Retry-After': { schema: { type: 'integer' }, description: 'Seconds to wait.' } },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        Upstream: { description: 'The database was unreachable, slow or refused; detail says which (an outage or maintenance on the database is the usual cause).', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
      schemas: {
        Object: { type: 'object', additionalProperties: true },
        Error: { type: 'object', required: ['error'], properties: {
          error: { type: 'string' }, detail: { type: 'string' }, retry_after: { type: 'integer' } }, additionalProperties: true },
        StationSummary: { type: 'object', additionalProperties: true, properties: {
          id: { type: 'string' }, name: { type: 'string' }, station_number: { type: ['string', 'null'] },
          lat: { type: ['number', 'null'] }, lon: { type: ['number', 'null'] },
          elevation_ahd_m: { type: ['number', 'null'] }, elevation_source: { type: ['string', 'null'] },
          roles: { type: 'array', items: { type: 'string' } }, kinds: { type: 'array', items: { type: 'string' } },
          catchments: { type: 'array', items: { type: 'object', additionalProperties: true } },
          basin: { type: ['string', 'null'] }, stream: { type: ['string', 'null'] }, lga: { type: ['string', 'null'] },
          telemetry: { type: 'object', additionalProperties: true }, sls: { type: ['object', 'null'], additionalProperties: true },
          has: { type: 'object', additionalProperties: true }, distance_km: { type: 'number' } } },
        StationList: { type: 'object', additionalProperties: true, properties: {
          count: { type: 'integer' }, total: { type: ['integer', 'null'] }, limit: { type: 'integer' }, offset: { type: 'integer' },
          next: { type: ['string', 'null'] }, stations: { type: 'array', items: { $ref: '#/components/schemas/StationSummary' } },
          notes: { type: 'array', items: { type: 'string' } } } },
        FeatureCollection: { type: 'object', required: ['type', 'features'], additionalProperties: true, properties: {
          type: { type: 'string', enum: ['FeatureCollection'] },
          bbox: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 },
          features: { type: 'array', items: { type: 'object', additionalProperties: true, properties: {
            type: { type: 'string', enum: ['Feature'] }, id: { type: 'string' },
            geometry: { type: 'object', properties: { type: { type: 'string', enum: ['Point'] },
              coordinates: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[lon, lat]' } } },
            properties: { type: 'object', additionalProperties: true } } } },
          omitted_without_position: { type: 'object', additionalProperties: true, properties: {
            count: { type: 'integer' }, ids: { type: 'array', items: { type: 'string' } } } },
          next: { type: ['string', 'null'] }, notes: { type: 'array', items: { type: 'string' } } } },
      },
    },
  };
  OPENAPI_MEMO = { origin, doc };
  return doc;
}

// ── Routing ──────────────────────────────────────────────────────────────────

async function routeRest(rc, sub, params) {
  const parts = sub.split('/').filter(Boolean).map(seg => {
    try { return decodeURIComponent(seg); } catch (_) { throw bad('The path is not validly percent-encoded.'); }
  });
  const none = () => allowParams(params, []);
  if (parts.length === 0) { none(); return apiIndex(rc); }
  if (parts.length === 1 && parts[0] === 'openapi.json') { none(); return openApiDocument(rc.origin); }
  if (parts[0] === 'stations') {
    if (parts.length === 1) return listStations(rc, allowParams(params, STATION_LIST_PARAMS));
    if (parts.length === 2) { none(); return stationDetail(rc, parts[1]); }
    if (parts.length === 3) {
      switch (parts[2]) {
        case 'dossier': none(); return dossierEndpoint(rc, parts[1]);
        case 'health': return stationHealthEndpoint(rc, parts[1], allowParams(params, STATION_HEALTH_PARAMS));
        case 'readings': return readingsEndpoint(rc, parts[1],
          allowParams(params, ['from', 'to', 'resolution', 'channel', 'limit', 'offset']));
        case 'flood-levels': none(); return floodLevelsEndpoint(rc, parts[1]);
        case 'benchmarks': none(); return benchmarksEndpoint(rc, parts[1]);
        case 'service-level': none(); return serviceLevelEndpoint(rc, parts[1]);
        case 'acma': return acmaEndpoint(rc, parts[1], allowParams(params, ACMA_PARAMS));
        case 'radio-path': none(); return radioPathEndpoint(rc, parts[1]);
        case 'siting': none(); return stationSitingEndpoint(rc, parts[1]);
        case 'receptions': return receptionsEndpoint(rc, parts[1], allowParams(params, RECEPTION_PARAMS));
        default: break;
      }
    }
  }
  if (parts[0] === 'acma' && parts.length === 1) return acmaNearEndpoint(rc, allowParams(params, ACMA_NEAR_PARAMS));
  if (parts[0] === 'siting' && parts.length === 1) return sitingNearEndpoint(rc, allowParams(params, ['near']));
  if (parts[0] === 'readings' && parts.length === 2 && parts[1] === 'latest') {
    return latestReadingsEndpoint(rc, allowParams(params, LATEST_PARAMS));
  }
  if (parts[0] === 'readings' && parts.length === 2 && parts[1] === 'heard') {
    return heardReadingsEndpoint(rc, allowParams(params, HEARD_PARAMS));
  }
  if (parts[0] === 'health' && parts.length === 2 && parts[1] === 'silent') {
    return silentStationsEndpoint(rc, allowParams(params, SILENT_PARAMS));
  }
  if (parts[0] === 'health' && parts.length === 2 && parts[1] === 'findings') {
    return healthFindingsEndpoint(rc, allowParams(params, FINDINGS_PARAMS));
  }
  if (parts[0] === 'catchments') {
    if (parts.length === 1) { none(); return catchmentsEndpoint(rc); }
    if (parts.length === 2) return catchmentEndpoint(rc, parts[1], allowParams(params, ['limit', 'offset']));
  }
  if (parts[0] === 'networks' && parts.length === 1) { none(); return networksEndpoint(rc); }
  if (parts[0] === 'base-stations' && parts.length === 1) { none(); return baseStationsEndpoint(rc); }
  if (parts[0] === 'changelog' && parts.length === 1) { none(); return changelogEndpoint(rc); }
  throw new ApiError(404, 'not found', `No endpoint at ${API_PREFIX}${sub}. GET ${API_PREFIX}/ lists them.`);
}

function errorBody(err) {
  if (err instanceof ApiError) {
    return { status: err.status, retry: err.retry,
      body: { error: err.error, ...(err.detail ? { detail: err.detail } : {}), ...(err.extra || {}) } };
  }
  return { status: 500, body: { error: 'internal error', detail: String((err && err.message) || err) } };
}

function cacheKeyFor(origin, sub, params) {
  const keys = Object.keys(params).sort();
  const qs = keys.map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`).join('&');
  return `${origin}${API_PREFIX}${sub}${qs ? `?${qs}` : ''}`;
}

// One route, through the edge cache: what both the REST door and every MCP
// tool call go through, so the two share one answer per URL per minute. The
// answer's media type rides with it — GeoJSON is application/geo+json, and a
// cached copy says so too — as does whether an error is worth retrying.
async function cachedRoute(rc, sub, params) {
  const key = cacheKeyFor(rc.origin, sub, params);
  if (rc.cache) {
    try {
      const hit = await rc.cache.match(key);
      if (hit) return { status: 200, text: await hit.text(), cache: 'hit', type: hit.headers.get('Content-Type') || JSON_TYPE };
    } catch (_) { /* a miss */ }
  }
  let status, body, retry;
  try {
    body = await routeRest(rc, sub, params);
    status = 200;
  } catch (err) {
    ({ status, body, retry } = errorBody(err));
  }
  let text = JSON.stringify(body);
  let type = status === 200 && body && body.type === 'FeatureCollection' ? GEOJSON_TYPE : JSON_TYPE;
  if (text.length > LIMITS.responseMaxBytes) {
    status = 413;
    type = JSON_TYPE;
    text = JSON.stringify({ error: 'response too large', detail: `The answer would be over ${LIMITS.responseMaxBytes} bytes; ask for fewer rows or a shorter window.` });
  }
  if (status === 200 && rc.cache) {
    rc.waitUntil(rc.cache.put(key, new Response(text, { headers: {
      'Content-Type': type,
      'Cache-Control': `public, max-age=${LIMITS.cacheSeconds}`,
    } })));
  }
  return { status, text, type, retry, cache: rc.cache ? 'miss' : 'none' };
}

function makeRc(env, ctx, url) {
  let cache = null;
  try { cache = (globalThis.caches && globalThis.caches.default) || null; } catch (_) { cache = null; }
  const rc = {
    env,
    origin: url.origin,
    now: Date.now(),
    cache,
    waitUntil: p => {
      const safe = Promise.resolve(p).catch(() => {});
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(safe);
    },
  };
  rc.up = new Upstream(rc);
  return rc;
}

// ── Rate limiting ────────────────────────────────────────────────────────────

const WINDOWS = new Map();          // key → timestamps (ms), the in-isolate fallback
const WINDOW_KEYS_MAX = 10000;

function clientName(request, url) {
  const raw = request.headers.get(CLIENT_HEADER) || request.headers.get(LEGACY_CLIENT_HEADER) || url.searchParams.get('client') || '';
  const s = raw.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/.test(s) ? s : null;
}

export const RATE_LIMIT_POLICY = RATE_LIMITS.map(r => `${r.limit};w=${r.period};name="${r.name}"`).join(', ');

async function rateLimit(request, env, url, weight = 1) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const name = clientName(request, url);
  const [clientKey, addressKey] = await Promise.all([
    sha256Hex(`meganet-api|client|${ip}|${name || '-'}`),
    sha256Hex(`meganet-api|address|${ip}`),
  ]);
  const keyFor = rule => (rule.per === 'address' ? `a:${addressKey.slice(0, 32)}` : `c:${clientKey.slice(0, 32)}`);

  const viaBinding = [], viaIsolate = [];
  for (const rule of RATE_LIMITS) {
    const b = env && env[rule.binding];
    (b && typeof b.limit === 'function' ? viaBinding : viaIsolate).push(rule);
  }

  let failed = null;
  let retryAfter = 0;
  const fellBack = [];
  for (const rule of viaBinding) {
    try {
      for (let i = 0; i < weight && !failed; i++) {
        const out = await env[rule.binding].limit({ key: keyFor(rule) });
        if (!out || out.success === false) failed = rule;
      }
    } catch (_) {
      fellBack.push(rule);        // the binding erred: this rule falls to the isolate
    }
    if (failed) { retryAfter = rule.period; break; }
  }

  const isolateRules = [...viaIsolate, ...fellBack];
  if (!failed && isolateRules.length) {
    const now = Date.now();
    for (const rule of isolateRules) {
      const k = `${rule.name}|${keyFor(rule)}`;
      const w = (WINDOWS.get(k) || []).filter(t => t > now - rule.period * 1000);
      WINDOWS.set(k, w);
      if (w.length + weight > rule.limit) {
        failed = rule;
        retryAfter = w.length ? Math.max(1, Math.ceil((w[0] + rule.period * 1000 - now) / 1000)) : rule.period;
        break;
      }
    }
    if (!failed) for (const rule of isolateRules) {
      const w = WINDOWS.get(`${rule.name}|${keyFor(rule)}`);
      for (let i = 0; i < weight; i++) w.push(now);
    }
    if (WINDOWS.size > WINDOW_KEYS_MAX) {
      let drop = WINDOWS.size - WINDOW_KEYS_MAX + 1000;
      for (const k of WINDOWS.keys()) { if (drop-- <= 0) break; WINDOWS.delete(k); }
    }
  }

  const limiter = isolateRules.length === 0 ? 'cloudflare' : (isolateRules.length === RATE_LIMITS.length ? 'isolate' : 'mixed');
  return { ok: !failed, rule: failed ? failed.name : null, retryAfter, limiter, client: name };
}

function rateHeaders(rate) {
  return {
    'X-RateLimit-Policy': RATE_LIMIT_POLICY,
    'X-RateLimit-Limiter': rate ? rate.limiter : 'none',
    [CLIENT_HEADER]: rate && rate.client ? rate.client : 'anonymous',
  };
}

function rateDetail(rate) {
  const rule = RATE_LIMITS.find(r => r.name === rate.rule);
  return `Too many requests: the ${rule.name} limit is ${rule.limit} requests / ${rule.period} s per ${rule.per}. `
    + `Wait ${rate.retryAfter} s and retry. Limits: ${rateLimitWords().join('; ')}. Name your client with the `
    + `${CLIENT_HEADER} header or ?client= so an address shared with others does not share your limit. See ${DOCS_URL}`;
}

// ── HTTP plumbing ────────────────────────────────────────────────────────────

const EXPOSE = ['ETag', 'Retry-After', 'X-RateLimit-Policy', 'X-RateLimit-Limiter', CLIENT_HEADER,
  'X-FloodNet-Cache', 'X-FloodNet-Api-Version'].join(', ');

const JSON_TYPE = 'application/json; charset=utf-8';
const GEOJSON_TYPE = 'application/geo+json; charset=utf-8';     // RFC 7946's own media type

function baseHeaders(extra = {}) {
  return {
    'Content-Type': JSON_TYPE,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': EXPOSE,
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
    'X-FloodNet-Api-Version': API_VERSION,
    ...extra,
  };
}

function jsonResponse(status, body, headers = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: baseHeaders(headers) });
}

// Over the answer without its generated_at, so the same data asked twice is
// the same entity and a client holding it gets a 304.
async function etagFor(text) {
  const stable = text.replace(/"generated_at":"[^"]*"/g, '');
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(stable));
  return `W/"${[...new Uint8Array(buf)].slice(0, 10).map(b => b.toString(16).padStart(2, '0')).join('')}"`;
}

const SAFE_REQUEST_HEADERS = /^[A-Za-z0-9 ,_-]{0,512}$/;
const DEFAULT_ALLOWED_HEADERS = ['Content-Type', 'Accept', 'MCP-Protocol-Version', 'Mcp-Session-Id', 'Mcp-Method',
  'Mcp-Name', CLIENT_HEADER, LEGACY_CLIENT_HEADER, 'If-None-Match', 'Last-Event-ID', 'Authorization'].join(', ');

function preflight(request, isMcp) {
  const asked = request.headers.get('Access-Control-Request-Headers') || '';
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': isMcp ? 'POST, OPTIONS' : 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': asked && SAFE_REQUEST_HEADERS.test(asked) ? asked : DEFAULT_ALLOWED_HEADERS,
      'Access-Control-Max-Age': '86400',
      'X-FloodNet-Api-Version': API_VERSION,
    },
  });
}

function paramsOf(url) {
  const out = {};
  for (const [k, v] of url.searchParams) {
    if (k === 'client') continue;          // the rate-limit name, not a filter
    if (k in out) throw bad(`Parameter "${k}" is given more than once.`);
    out[k] = v;
  }
  return out;
}

async function handleRest(request, env, ctx, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse(405, { error: 'method not allowed', detail: 'This API is read-only: GET or HEAD only.' },
      { Allow: 'GET, HEAD, OPTIONS', 'Cache-Control': 'no-store' });
  }
  const rate = await rateLimit(request, env, url, 1);
  if (!rate.ok) {
    return jsonResponse(429, { error: 'rate limited', detail: rateDetail(rate), retry_after: rate.retryAfter },
      { 'Retry-After': String(rate.retryAfter), 'Cache-Control': 'no-store', ...rateHeaders(rate) });
  }
  let params;
  try { params = paramsOf(url); } catch (err) {
    const { status, body } = errorBody(err);
    return jsonResponse(status, body, { 'Cache-Control': 'no-store', ...rateHeaders(rate) });
  }
  const rc = makeRc(env, ctx, url);
  const sub = url.pathname.slice(API_PREFIX.length) || '/';
  const out = await cachedRoute(rc, sub.startsWith('/') ? sub : `/${sub}`, params);
  const headers = { ...rateHeaders(rate), 'X-FloodNet-Cache': out.cache, 'Content-Type': out.type };
  if (out.status === 200) {
    const etag = await etagFor(out.text);
    headers.ETag = etag;
    headers['Cache-Control'] = `public, max-age=${LIMITS.cacheSeconds}`;
    const inm = request.headers.get('If-None-Match');
    if (inm && inm.split(',').map(s => s.trim()).includes(etag)) {
      const h = baseHeaders(headers);
      delete h['Content-Type'];
      return new Response(null, { status: 304, headers: h });
    }
  } else {
    headers['Cache-Control'] = 'no-store';
    if ((out.status === 503 || out.status === 504) && out.retry !== false) headers['Retry-After'] = '30';
  }
  if (request.method === 'HEAD') return new Response(null, { status: out.status, headers: baseHeaders(headers) });
  return jsonResponse(out.status, out.text, headers);
}

// ── MCP ──────────────────────────────────────────────────────────────────────
// Streamable HTTP, stateless, JSON responses only: POST a JSON-RPC message and
// get one JSON answer; GET is 405 (no server-initiated stream); no session id
// is ever minted. Dual-era, per the 2026-07-28 revision's compatibility rules:
//
//   legacy  (2025-11-25, 2025-06-18, 2025-03-26, and 2024-11-05's protocol)
//           — an `initialize` handshake, then tools/list and tools/call; the
//           MCP-Protocol-Version header optional, 2025-03-26 assumed without it.
//           Batches accepted, for 2025-03-26 clients.
//   modern  (2026-07-28) — no handshake: every request carries its version and
//           capabilities in `_meta`, mirrored in the MCP-Protocol-Version,
//           Mcp-Method and Mcp-Name headers, which must agree with the body
//           (400 + -32020 when they do not); server/discover answers up front.
//
// Every result carries resultType "complete" and names this server in _meta,
// which the modern era requires and the legacy era ignores.
//
// Origin: the transport says to validate it, against DNS rebinding — an attack
// on servers on a private network, which this public, credential-free,
// read-only one is not. So: no Origin (every non-browser client) is fine; any
// https origin is fine (a browser-based client or inspector); http is fine only
// from localhost; anything else — `null`, file:, plain http from elsewhere — is
// refused with 403.

export const MCP_MODERN_VERSIONS = Object.freeze(['2026-07-28']);
export const MCP_LEGACY_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
export const MCP_VERSIONS = Object.freeze([...MCP_MODERN_VERSIONS, ...MCP_LEGACY_VERSIONS]);
const MCP_LATEST_LEGACY = '2025-11-25';

const SERVER_INFO = Object.freeze({
  name: 'floodnet',
  title: 'Flood-Net station data (read-only)',
  version: API_VERSION,
  description: 'Read-only public data about the stations of the Bureau of Meteorology\'s Queensland flood-warning telemetry network, from the Flood-Net register.',
  websiteUrl: PUBLIC_ORIGIN,
});

export const MCP_INSTRUCTIONS = [
  'Flood-Net (floodwarning.net) is the engineering register of the Bureau of Meteorology\'s Queensland (and neighbouring) flood-warning telemetry network: rainfall and river-height field stations, the repeaters that relay them, base stations, and the radio paths between. This server is READ-ONLY and serves only public data.',
  'Station ids are lowercase slugs such as "abergowrie_br_al" (a Bureau number also works). Find stations with search_stations or stations_near, then call get_station_dossier for everything about one station in a single call — identity, location, radio, telemetry and health, the Service Level Specification entry, the Bureau\'s flood classes, crossings and gauge zero, AEP levels, inspection numbers and nearby stations, each labelled with its source. Use get_flood_levels or get_service_level when only that is needed.',
  'For what Station Health says about a station — its findings with what to do, its check schedule day by day, its battery\'s night lows — call get_station_health; for a maintenance run\'s worth of stations, get_health_findings by owner or by station ids.',
  'For what every gauge is saying now, call get_latest_readings once — by radio network, basin, kind or bounding box if you like — rather than get_readings station by station; it covers only telemetry ingested into Flood-Net, which most stations do not send. For everything one base station heard since a time, the readings another posted first included, call get_receiver_readings with its name (list_base_stations lists them) and follow its next_since. Call a base station by its name, as base_station gives it on a reading, not by the code of its receiver. For what has gone quiet, call get_silent_stations. For a map, search_stations, stations_near, get_latest_readings and get_silent_stations answer GeoJSON with format "geojson".',
  'For how a station\'s readings reach a base station, call get_radio_path: the repeaters that pass its ALERT addresses, the routes on along the backbone, and the fade margin Flood-Net saved for every hop — with whether each is stale (worked out with an older model, or an end has changed since), the best path and its weakest hop, and the path margins measured at site visits. Say which figures are stale when you quote them.',
  'For radio licensing, get_acma_licences gives the ACMA licences Flood-Net records for a station and every licence the ACMA register has near it (licensee, frequencies, power, distance, whether it is on the station\'s frequency); acma_licences_near does the same for a point where a site might go. The register is a weekly extract kept for the network\'s area — say its source_date, and check a licence on the ACMA\'s register before relying on it.',
  'Heights: flood classes, crossings and flood effects are metres on the gauge, not AHD; AEP levels are modelled metres AHD and indicative only. Say which source a figure came from. Sections report status "ok", "not recorded" or "unavailable" — never read "not recorded" as zero.',
  `Be gentle: ${rateLimitWords().join('; ')}. Cache what you fetch and do not walk the whole network station by station.`,
  'Flood-Net is not a flood warning service. For current warnings and observations, send people to the Bureau of Meteorology (bom.gov.au).',
].join('\n\n');

const idArg = { type: 'string', description: 'Station id, a lowercase slug such as "abergowrie_br_al" (a Bureau station number also works).', maxLength: 64 };
const limitArg = (max, dflt) => ({ type: 'integer', minimum: 1, maximum: max, description: `Rows per page (default ${dflt}, max ${max}).` });
const offsetArg = { type: 'integer', minimum: 0, maximum: LIMITS.offsetMax, description: 'Rows to skip, for paging.' };
const ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const listFilters = {
  catchment: { type: 'string', maxLength: 100, description: 'Queensland drainage basin by id ("herbert") or name. list_catchments has them.' },
  basin: { type: 'string', maxLength: 100, description: 'Words in the Bureau\'s basin name, e.g. "Burdekin".' },
  lga: { type: 'string', maxLength: 100, description: 'Words in the local government area, e.g. "Townsville".' },
  hub: { type: 'string', maxLength: 64, description: 'Maintenance hub id, e.g. "cairns". list_networks has them.' },
  network: { type: 'string', maxLength: 64, description: 'Radio network id. list_networks has them.' },
  role: { type: 'string', enum: ['field', 'repeater', 'base'], description: 'Role in the network.' },
  type: { type: 'string', enum: ['rain', 'river', 'repeater', 'base'], description: 'Kind of station.' },
  manual: { type: 'boolean', description: 'true: SLS lists it as Manual; false: as Automatic.' },
};
const formatArg = { type: 'string', enum: FORMATS,
  description: 'json (default), or geojson for a map: a GeoJSON FeatureCollection of Point features at [lon, lat], properties the same rows; a station with no position is left out and named.' };

const acmaAllArg = { type: 'boolean', description: 'true: every licence within radius_m. By default only those a telemetry site\'s licensing is about — the station\'s recorded ones, those on its frequencies, the Bureau\'s and the rest of 148–174 MHz; the counts and sites always count them all.' };

const pick = (a, keys) => Object.fromEntries(keys.filter(k => a[k] !== undefined).map(k => [k, String(a[k])]));
const enc = encodeURIComponent;

export const MCP_TOOLS = Object.freeze([
  {
    name: 'search_stations',
    title: 'Search stations',
    description: 'Find stations by name words, Bureau or AWRC number, or ALERT address, optionally filtered by catchment, basin, LGA, hub, radio network, role, kind (rain/river/repeater/base) or SLS gauge type. Returns compact rows (id, name, number, position, kinds, whether it is only proposed, SLS gauge type, flood-level flags) ranked by relevance — or, with format "geojson", the same rows as GeoJSON for a map. Pass a row\'s id to get_station_dossier.',
    inputSchema: { type: 'object', properties: {
      q: { type: 'string', maxLength: LIMITS.qMaxLength, description: 'Name words, a Bureau station number, an AWRC number or an ALERT address.' },
      ...listFilters, format: formatArg, limit: limitArg(LIMITS.listMax, LIMITS.listDefault), offset: offsetArg,
    }, additionalProperties: false },
    route: a => ['/stations', pick(a, ['q', 'catchment', 'basin', 'lga', 'hub', 'network', 'role', 'type', 'manual', 'format', 'limit', 'offset'])],
  },
  {
    name: 'stations_near',
    title: 'Stations near a point',
    description: 'Stations within a radius of a latitude/longitude, nearest first, each with distance_km, bearing_deg and compass direction. Optional filters as search_stations, and format "geojson" for a map.',
    inputSchema: { type: 'object', properties: {
      lat: { type: 'number', minimum: -90, maximum: 90, description: 'Latitude, decimal degrees (negative south).' },
      lon: { type: 'number', minimum: -180, maximum: 180, description: 'Longitude, decimal degrees.' },
      radius_km: { type: 'number', minimum: 0.01, maximum: LIMITS.radiusMaxKm, description: `Radius in km (default ${LIMITS.radiusDefaultKm}, max ${LIMITS.radiusMaxKm}).` },
      ...listFilters, format: formatArg, limit: limitArg(LIMITS.listMax, LIMITS.listDefault), offset: offsetArg,
    }, required: ['lat', 'lon'], additionalProperties: false },
    route: a => ['/stations', { near: `${a.lat},${a.lon}`, ...pick(a, ['radius_km', 'catchment', 'basin', 'lga', 'hub', 'network', 'role', 'type', 'manual', 'format', 'limit', 'offset']) }],
  },
  {
    name: 'get_station',
    title: 'Get a station',
    description: 'One station\'s full register record (sensors, ALERT addresses, radio, Bureau lists, AEP levels…), its Service Level Specification rows and its latest health row.',
    inputSchema: { type: 'object', properties: { id: idArg }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}`, {}],
  },
  {
    name: 'get_station_dossier',
    title: 'Get a station dossier',
    description: 'Everything an assessment report needs about one station in one call: identity, location and elevation, networks and radio, sensors and health, recent daily telemetry, the SLS entry, the Bureau\'s flood classes, crossings and gauge zero, AEP levels, inspection numbers and the five nearest stations — each section with its source and a status of ok, not recorded or unavailable.',
    inputSchema: { type: 'object', properties: { id: idArg }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}/dossier`, {}],
  },
  {
    name: 'get_siting_report',
    title: 'Get a flood station siting screen',
    description: 'A flood station siting screen, at a station (id) or at any point in Queensland (lat and lon): FloodCheck\'s regional 1% AEP depth class at the pin and 40 m round it, the State\'s flood studies whose footprint holds or nears it (ranked, with published documents), the nearest State stream gauges, the ground height in m AHD, and for a station its flood classes, gauge zero, AEP levels and flood peaks. SCREENING ONLY: the depth band is a regional model on its own grid, never a depth at the pin; a gauge height is never a depth. The station card\'s Siting report PDF is built from this.',
    inputSchema: { type: 'object', properties: {
      id: idArg,
      lat: { type: 'number', minimum: -90, maximum: 90, description: 'Latitude, decimal degrees (negative south), with lon instead of id.' },
      lon: { type: 'number', minimum: -180, maximum: 180, description: 'Longitude, decimal degrees, with lat instead of id.' },
    }, additionalProperties: false },
    route: a => (a.id !== undefined ? [`/stations/${enc(a.id)}/siting`, {}] : ['/siting', { near: `${a.lat},${a.lon}` }]),
  },
  {
    name: 'get_readings',
    title: 'Get readings',
    description: `Telemetry ingested into Flood-Net for one station: raw readings (window up to ${LIMITS.windowMaxDays.raw} days) — each with the path it came by, the paths of its later copies (copy_paths) and, where the receiver measured them, its freq_mhz, rssi_dbm, level_dbfs and snr_db — or hourly (${LIMITS.windowMaxDays.hourly} days) or daily rollups (${LIMITS.windowMaxDays.daily} days). Most stations report through the Bureau's own systems, so an empty answer is normal.`,
    inputSchema: { type: 'object', properties: {
      id: idArg,
      from: { type: 'string', maxLength: 40, description: 'Start, ISO 8601 date or date-time.' },
      to: { type: 'string', maxLength: 40, description: 'End, ISO 8601 (default now).' },
      resolution: { type: 'string', enum: ['raw', 'hourly', 'daily'], description: 'Default hourly.' },
      channel: { type: 'string', maxLength: 90, description: 'An ALERT address (6128), s:<number>/<channel>, or a sensor type such as "Water Level".' },
      limit: limitArg(LIMITS.readingsMax, LIMITS.readingsDefault), offset: { type: 'integer', minimum: 0, maximum: 1000000, description: 'Rows to skip.' },
    }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}/readings`, pick(a, ['from', 'to', 'resolution', 'channel', 'limit', 'offset'])],
  },
  {
    name: 'get_latest_readings',
    title: 'Get the latest readings',
    description: `What every gauge is saying now, in one call: each station Flood-Net holds telemetry for, with each channel's newest reading and how many minutes old it is — optionally only one radio network, basin, kind (rain/river/repeater/base) or bounding box. ${LIMITS.latestDefault} stations a page by default; limit up to ${LIMITS.latestMax} takes them all at once. Most stations report through the Bureau's own systems and are absent, which says nothing about them. format "geojson" answers for a map. Use this rather than get_readings station by station.`,
    inputSchema: { type: 'object', properties: {
      network: listFilters.network, basin: listFilters.basin, type: listFilters.type,
      bbox: { type: 'string', maxLength: 100, description: 'A bounding box, "west,south,east,north" in decimal degrees — longitude first, as GeoJSON has it — e.g. "152.5,-28.2,153.6,-27.0".' },
      format: formatArg, limit: limitArg(LIMITS.latestMax, LIMITS.latestDefault), offset: offsetArg,
    }, additionalProperties: false },
    route: a => ['/readings/latest', pick(a, ['network', 'basin', 'type', 'bbox', 'format', 'limit', 'offset'])],
  },
  {
    name: 'get_receiver_readings',
    title: 'Get what a receiver heard',
    description: `Every reading one base station took in since a time — asked for by its name ("18 Bateson"; list_base_stations lists them) or by one receiver's code ("rpi-6dfef7f4"), in the order it arrived: each says whether this receiver's copy was the one stored (heard "first") or another receiver posted the reading first and this one's copy was counted on it ("copy"). To follow a receiver live, call again with since set to the answer's next_since. ${LIMITS.heardDefault} readings a call by default, up to ${LIMITS.heardMax}; since defaults to ${LIMITS.heardSinceDefaultMin} minutes ago and may be at most ${LIMITS.heardSinceMaxDays} days ago.`,
    inputSchema: { type: 'object', properties: {
      receiver: { type: 'string', minLength: 2, maxLength: 120, description: 'A base station by name, e.g. "18 Bateson" (list_base_stations lists them), or one receiver\'s code as a reading\'s path carries it, e.g. "rpi-6dfef7f4".' },
      since: { type: 'string', maxLength: 40, description: 'Readings that arrived after this instant, ISO 8601. Pass the last answer\'s next_since.' },
      limit: limitArg(LIMITS.heardMax, LIMITS.heardDefault),
    }, required: ['receiver'], additionalProperties: false },
    route: a => ['/readings/heard', pick(a, ['receiver', 'since', 'limit'])],
  },
  {
    name: 'get_silent_stations',
    title: 'Get the silent stations',
    description: `What Flood-Net has stopped hearing: the stations Station Health finds silent (not heard) now — expected checks Flood-Net's receivers missed while they kept delivering other traffic — worst first, each with when it was last heard, how many checks it missed and what to check; and the groups that went unheard together (around one place, or behind one repeater), which usually share one cause. It is what Flood-Net heard, not what the stations sent: a station may still be reporting to the Bureau, and ARRO (the station's arro_site, from get_station) says whether it is. Filter by radio network, basin, kind, bounding box or severity; format "geojson" for a map. From the server's own run every fifteen minutes — checked_at says when it last looked. Only stations whose telemetry reaches Flood-Net can be judged.`,
    inputSchema: { type: 'object', properties: {
      network: listFilters.network, basin: listFilters.basin, type: listFilters.type,
      bbox: { type: 'string', maxLength: 100, description: 'A bounding box, "west,south,east,north" in decimal degrees — longitude first — e.g. "152.5,-28.2,153.6,-27.0".' },
      severity: { type: 'string', enum: ['critical', 'warn'], description: 'Only critical, or only warn.' },
      format: formatArg, limit: limitArg(LIMITS.latestMax, LIMITS.latestDefault), offset: offsetArg,
    }, additionalProperties: false },
    route: a => ['/health/silent', pick(a, ['network', 'basin', 'type', 'bbox', 'severity', 'format', 'limit', 'offset'])],
  },
  {
    name: 'get_station_health',
    title: 'Get a station\'s health',
    description: 'What Station Health says about one station over the last 3, 7 or 14 days (7 by default), as the tab shows it when the station is opened: its findings worst first — severity, title, detail, the action to take, since when, and the evidence — its learned check schedule (every how many minutes, the slot times, when the next check is due) with the checks received, received incomplete and missed each day, and its battery\'s night lows with their trend in volts a day and days to critical. From the server\'s own run every fifteen minutes; checked_at says when it last looked. Only telemetry that reaches Flood-Net can be judged.',
    inputSchema: { type: 'object', properties: {
      id: idArg,
      days: { type: 'integer', enum: [...HEALTH_WINDOWS], description: `The window, in days: ${HEALTH_WINDOWS.join(', ')} (default ${HEALTH_DEFAULT_DAYS}).` },
    }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}/health`, pick(a, ['days'])],
  },
  {
    name: 'get_health_findings',
    title: 'Get Station Health findings',
    description: `Station Health for a page of stations at a time, worst first — each with its findings, check schedule and battery as get_station_health gives them — for planning a maintenance run: by owner (as the Service Level Specification names it; "owners" in the answer lists them), by a list of up to ${LIMITS.listMax} station ids, or by radio network, basin, kind or bounding box. Lists the stations with a finding at min_severity or worse (any finding by default; every station named when ids are given).`,
    inputSchema: { type: 'object', properties: {
      owner: { type: 'string', maxLength: 300, description: 'Owners, comma-separated, e.g. "Seqwater" or "Bureau of Meteorology"; "none" for no owner on record.' },
      ids: { type: 'string', maxLength: 6600, description: `Station ids, comma-separated, up to ${LIMITS.listMax}.` },
      network: listFilters.network, basin: listFilters.basin, type: listFilters.type,
      bbox: { type: 'string', maxLength: 100, description: 'A bounding box, "west,south,east,north" in decimal degrees — longitude first — e.g. "152.5,-28.2,153.6,-27.0".' },
      min_severity: { type: 'string', enum: MIN_SEVERITY, description: 'The least severe finding a station must have: critical, warn (needs attention) or info (any; the default).' },
      days: { type: 'integer', enum: [...HEALTH_WINDOWS], description: `The window, in days: ${HEALTH_WINDOWS.join(', ')} (default ${HEALTH_DEFAULT_DAYS}).` },
      limit: limitArg(LIMITS.listMax, LIMITS.listDefault), offset: offsetArg,
    }, additionalProperties: false },
    route: a => ['/health/findings', pick(a, ['owner', 'ids', 'network', 'basin', 'type', 'bbox', 'min_severity', 'days', 'limit', 'offset'])],
  },
  {
    name: 'list_catchments',
    title: 'List catchments',
    description: 'The 77 Queensland drainage basins: id, name, basin number, area, drainage division.',
    inputSchema: { type: 'object', additionalProperties: false },
    route: () => ['/catchments', {}],
  },
  {
    name: 'get_catchment',
    title: 'Get a catchment',
    description: 'One Queensland drainage basin (by id or name) and a page of its stations as compact rows.',
    inputSchema: { type: 'object', properties: {
      id: { type: 'string', maxLength: 80, description: 'Catchment id such as "herbert", or its name.' },
      limit: limitArg(LIMITS.listMax, LIMITS.listDefault), offset: offsetArg,
    }, required: ['id'], additionalProperties: false },
    route: a => [`/catchments/${enc(String(a.id).trim().toLowerCase().replace(/\s+/g, '_'))}`, pick(a, ['limit', 'offset'])],
  },
  {
    name: 'get_flood_levels',
    title: 'Get flood levels',
    description: 'A station\'s flood heights with their datum caveats: the Bureau\'s flood classes by edition, the SLS\'s classes, crossings, the gauge zero and its datum, flood effects, modelled AEP levels, and one ladder in m AHD where the gauge zero allows it.',
    inputSchema: { type: 'object', properties: { id: idArg }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}/flood-levels`, {}],
  },
  {
    name: 'get_benchmarks',
    title: 'Get a station\'s benchmarks',
    description: 'The survey marks the Bureau\'s HDB lists for a station\'s gauge, in numbers: each benchmark\'s mark number where its description gives one (PSM 46757, CGC200041…), its level in metres and its datum (AHD, assumed, State or unknown), and what it reads on the gauge — its level less the gauge zero in force, only where both are AHD or both State — with that gauge zero. Not what a mark is or where: those are for Flood-Net\'s editors.',
    inputSchema: { type: 'object', properties: { id: idArg }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}/benchmarks`, {}],
  },
  {
    name: 'get_service_level',
    title: 'Get the SLS entries',
    description: 'A station\'s entries in the Service Level Specifications — Queensland\'s, and the one for New South Wales and the ACT; a station on the border has one from each: gauge type (Manual/Automatic), data type, priority, owner, schedules, flood classes and prediction (and, from the NSW document, the gauge datum and AWRC number), each with its edition.',
    inputSchema: { type: 'object', properties: { id: idArg }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}/service-level`, {}],
  },
  {
    name: 'get_acma_licences',
    title: 'Get a station\'s ACMA licences',
    description: `The radio licences at a station's site: the ACMA licence numbers Flood-Net records for it (its repeater pair and listed frequencies), each looked up in the ACMA register — status, licensee, expiry, where its transmitters are; the register's licences at sites within radius_m (default ${LIMITS.acmaRadiusDefaultM} m, max ${LIMITS.acmaRadiusMaxM}) — its own, those on its frequencies (or freq_mhz), the Bureau's and the rest of the VHF high band, or every one with all — each with licensee, frequencies, power, emission, distance, the site's stated precision and whether it matches a station frequency; and the repeaters that relay it, with their licences. From a weekly extract of the register for the network's area — its source_date says how old.`,
    inputSchema: { type: 'object', properties: {
      id: idArg,
      radius_m: { type: 'number', minimum: 1, maximum: LIMITS.acmaRadiusMaxM, description: `Metres around the station (default ${LIMITS.acmaRadiusDefaultM}, max ${LIMITS.acmaRadiusMaxM}).` },
      freq_mhz: { type: 'string', maxLength: 100, description: `Frequencies in MHz to match against as well, comma-separated (up to ${LIMITS.acmaFreqsMax}), e.g. "151.525".` },
      all: acmaAllArg,
    }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}/acma`, pick(a, ['radius_m', 'freq_mhz', 'all'])],
  },
  {
    name: 'acma_licences_near',
    title: 'ACMA licences near a point',
    description: `The ACMA register's licences at sites within radius_m (default ${LIMITS.acmaRadiusDefaultM} m, max ${LIMITS.acmaRadiusMaxM}) of a latitude/longitude — for a site not built yet, or a station being moved: licence number, licensee, frequencies, power, emission, distance and the site's stated precision. Those on freq_mhz first, then the Bureau's and the VHF high band (where ALERT telemetry is); all for every licence. When nothing is that close, the nearest registered site.`,
    inputSchema: { type: 'object', properties: {
      lat: { type: 'number', minimum: -90, maximum: 90, description: 'Latitude, decimal degrees (negative south).' },
      lon: { type: 'number', minimum: -180, maximum: 180, description: 'Longitude, decimal degrees.' },
      radius_m: { type: 'number', minimum: 1, maximum: LIMITS.acmaRadiusMaxM, description: `Metres around the point (default ${LIMITS.acmaRadiusDefaultM}, max ${LIMITS.acmaRadiusMaxM}).` },
      freq_mhz: { type: 'string', maxLength: 100, description: `Frequencies in MHz to flag, comma-separated (up to ${LIMITS.acmaFreqsMax}), e.g. "151.525".` },
      all: acmaAllArg,
    }, required: ['lat', 'lon'], additionalProperties: false },
    route: a => ['/acma', { near: `${a.lat},${a.lon}`, ...pick(a, ['radius_m', 'freq_mhz', 'all']) }],
  },
  {
    name: 'get_receptions',
    title: 'Get a station\'s receptions',
    description: `Every copy Flood-Net's base stations heard of one station's addresses — for a repeater, also of every address it passes — so you can confirm a repeater is passing its IDs: each copy's time, base station, frequency, level, RSSI, SNR and carrier offset (cfo_hz), whether it decoded, whether it was a copy, and sent_by — the station itself, or the repeater that relayed it (an ALERT2 message's path; a legacy burst by its carrier), ambiguous, unexplained, or not measured. summary groups them by sender and base station, and for a repeater lists the addresses heard through it. Fixed base stations only, the last ${LIMITS.receptionsSinceMaxDays} days; give since/until (at most ${LIMITS.receptionsWindowHours} hours, default the last ${LIMITS.receptionsDefaultHours}) or at, one reading's time.`,
    inputSchema: { type: 'object', properties: {
      id: idArg,
      since: { type: 'string', maxLength: 40, description: 'Start, ISO 8601.' },
      until: { type: 'string', maxLength: 40, description: `End, ISO 8601 (default now; at most ${LIMITS.receptionsWindowHours} hours after since).` },
      at: { type: 'string', maxLength: 40, description: `One reading's time, instead of since/until: its copies, ${LIMITS.receptionsAtSeconds} s either side.` },
      base_station: { type: 'string', maxLength: 120, description: 'Only one base station\'s copies, by name (list_base_stations).' },
      limit: limitArg(LIMITS.receptionsMax, LIMITS.receptionsDefault), offset: offsetArg,
    }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}/receptions`, pick(a, RECEPTION_PARAMS)],
  },
  {
    name: 'get_radio_path',
    title: 'Get a station\'s radio path to base',
    description: `How a station's readings reach a base station: the repeaters whose pass ranges carry its ALERT addresses (the nearest ${LIMITS.relayListMax} within ${LIMITS.relayKmMax} km), each one's routes on along the backbone to a base station (${BACKBONE_KM} km a hop, at most ${MAX_REPEATERS} repeaters a route — the Stations map's rules), and every hop's fade margin as Flood-Net saved it: both ways, its band, frequency, distance, line of sight, model and date, and whether it is stale, with why in words. Also the best path and its weakest hop, and the path margins measured at site visits. For a repeater the routes start at itself. A hop nobody has modelled says so.`,
    inputSchema: { type: 'object', properties: { id: idArg }, required: ['id'], additionalProperties: false },
    route: a => [`/stations/${enc(a.id)}/radio-path`, {}],
  },
  {
    name: 'list_networks',
    title: 'List networks and hubs',
    description: 'Radio networks, the Bureau\'s maintenance hubs and the Radio Mobile system presets — the ids search_stations takes for network and hub.',
    inputSchema: { type: 'object', additionalProperties: false },
    route: () => ['/networks', {}],
  },
  {
    name: 'list_base_stations',
    title: 'List the base stations',
    description: 'The base stations that post what they hear to Flood-Net, by the name people call them ("18 Bateson") — the name get_receiver_readings takes as receiver, and a reading\'s base_station gives — each with its receivers\' codes, the register station it stands at and when it last checked in.',
    inputSchema: { type: 'object', additionalProperties: false },
    route: () => ['/base-stations', {}],
  },
].map(t => Object.freeze({ ...t, annotations: { title: t.title, ...ANNOTATIONS } })));

const TOOLS_BY_NAME = new Map(MCP_TOOLS.map(t => [t.name, t]));
const TOOL_LIST = MCP_TOOLS.map(({ name, title, description, inputSchema, annotations }) =>
  ({ name, title, description, inputSchema, annotations }));

function validateArgs(schema, args) {
  const props = schema.properties || {};
  const out = {};
  for (const k of Object.keys(args)) {
    if (!(k in props)) {
      const known = Object.keys(props);
      return { error: `Unknown argument "${k}".${known.length ? ` Accepted: ${known.join(', ')}.` : ' This tool takes no arguments.'}` };
    }
  }
  for (const k of schema.required || []) {
    if (args[k] === undefined || args[k] === null || args[k] === '') return { error: `Missing required argument "${k}".` };
  }
  for (const [k, spec] of Object.entries(props)) {
    let v = args[k];
    if (v === undefined || v === null) continue;
    if (spec.type === 'string') {
      if (typeof v === 'number') v = String(v);
      if (typeof v !== 'string') return { error: `"${k}" must be a string.` };
      if (spec.maxLength && v.length > spec.maxLength) return { error: `"${k}" is longer than ${spec.maxLength} characters.` };
      if (spec.enum && !spec.enum.includes(v)) return { error: `"${k}" must be one of: ${spec.enum.join(', ')}.` };
    } else if (spec.type === 'integer' || spec.type === 'number') {
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) v = Number(v);
      if (typeof v !== 'number' || !Number.isFinite(v)) return { error: `"${k}" must be a number.` };
      if (spec.type === 'integer' && !Number.isInteger(v)) return { error: `"${k}" must be a whole number.` };
      if (spec.minimum !== undefined && v < spec.minimum) return { error: `"${k}" must be at least ${spec.minimum}.` };
      if (spec.maximum !== undefined && v > spec.maximum) return { error: `"${k}" must be at most ${spec.maximum}.` };
    } else if (spec.type === 'boolean') {
      if (v === 'true') v = true; else if (v === 'false') v = false;
      if (typeof v !== 'boolean') return { error: `"${k}" must be true or false.` };
    }
    out[k] = v;
  }
  return { value: out };
}

const rpcResult = (id, result) => ({
  jsonrpc: '2.0', id,
  result: { ...result, resultType: 'complete', _meta: { ...(result._meta || {}), 'io.modelcontextprotocol/serverInfo': SERVER_INFO } },
});
const rpcError = (id, code, message, data) =>
  ({ jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message, ...(data !== undefined ? { data } : {}) } });

function originAllowed(origin) {
  if (origin === null) return true;
  let u;
  try { u = new URL(origin); } catch (_) { return false; }
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
}

function decodeHeaderValue(v) {
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(v || '');
  if (!m) return v;
  try {
    const bin = atob(m[1]);
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  } catch (_) { return null; }
}

// Which era a request is from, and whether its headers agree with its body.
function mcpEra(m, headers) {
  if (m.method === 'initialize') return { modern: false };
  const hv = (headers.get('MCP-Protocol-Version') || '').trim() || null;
  const meta = m.params && typeof m.params === 'object' ? m.params._meta : undefined;
  const mv = meta && typeof meta === 'object' ? meta['io.modelcontextprotocol/protocolVersion'] : undefined;
  const fail = (status, code, message, data) => ({ error: { status, body: rpcError(m.id, code, message, data) } });
  const unsupported = requested => fail(400, -32022, 'Unsupported protocol version', { supported: MCP_VERSIONS, requested });

  if (mv === undefined || MCP_LEGACY_VERSIONS.includes(mv)) {
    if (hv && !MCP_LEGACY_VERSIONS.includes(hv)) {
      if (MCP_MODERN_VERSIONS.includes(hv)) {
        return fail(400, -32602, 'Invalid params: a request at protocol version 2026-07-28 must carry _meta["io.modelcontextprotocol/protocolVersion"] and _meta["io.modelcontextprotocol/clientCapabilities"]');
      }
      return unsupported(hv);
    }
    return { modern: false };
  }
  if (typeof mv !== 'string') return fail(400, -32602, 'Invalid params: _meta["io.modelcontextprotocol/protocolVersion"] must be a string');
  if (!hv) return fail(400, -32020, 'Header mismatch: the MCP-Protocol-Version header is missing');
  if (hv !== mv) return fail(400, -32020, `Header mismatch: MCP-Protocol-Version header value '${hv}' does not match body value '${mv}'`);
  if (!MCP_MODERN_VERSIONS.includes(mv)) return unsupported(mv);
  const caps = meta['io.modelcontextprotocol/clientCapabilities'];
  if (!caps || typeof caps !== 'object' || Array.isArray(caps)) {
    return fail(400, -32602, 'Invalid params: _meta["io.modelcontextprotocol/clientCapabilities"] is required');
  }
  const hm = headers.get('Mcp-Method');
  if (hm === null) return fail(400, -32020, 'Header mismatch: the Mcp-Method header is missing');
  if (hm !== m.method) return fail(400, -32020, `Header mismatch: Mcp-Method header value '${hm}' does not match body value '${m.method}'`);
  if (m.method === 'tools/call') {
    const hn = headers.get('Mcp-Name');
    const name = m.params && m.params.name;
    if (hn === null) return fail(400, -32020, 'Header mismatch: the Mcp-Name header is missing');
    if (decodeHeaderValue(hn) !== name) return fail(400, -32020, `Header mismatch: Mcp-Name header value '${hn}' does not match body value '${name}'`);
  }
  return { modern: true };
}

async function callTool(rc, params) {
  if (!params || typeof params !== 'object' || Array.isArray(params) || typeof params.name !== 'string') {
    return { error: [-32602, 'Invalid params: tools/call needs params.name (a string)'] };
  }
  const tool = TOOLS_BY_NAME.get(params.name);
  if (!tool) return { error: [-32602, `Unknown tool: ${params.name}`, { tools: MCP_TOOLS.map(t => t.name) }] };
  const args = params.arguments === undefined || params.arguments === null ? {} : params.arguments;
  if (typeof args !== 'object' || Array.isArray(args)) return { error: [-32602, 'Invalid params: arguments must be an object'] };

  const checked = validateArgs(tool.inputSchema, args);
  if (checked.error) {
    return { result: { content: [{ type: 'text', text: `${tool.name}: ${checked.error}` }], isError: true } };
  }
  const [sub, query] = tool.route(checked.value);
  const out = await cachedRoute(rc, sub, query);
  let data;
  try { data = JSON.parse(out.text); } catch (_) { data = { error: 'unreadable answer' }; }
  if (out.status === 200) {
    return { result: { content: [{ type: 'text', text: out.text }], structuredContent: data, isError: false } };
  }
  const retry = (out.status === 503 || out.status === 504) && out.retry !== false ? ' It may be worth retrying in a minute.' : '';
  return { result: {
    content: [{ type: 'text', text: `${tool.name} failed (HTTP ${out.status}): ${data.error || 'error'}${data.detail ? ` — ${data.detail}` : ''}${retry}` }],
    structuredContent: { status: out.status, ...data },
    isError: true,
  } };
}

async function handleRpc(m, request, env, ctx, url) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0') {
    return { status: 400, body: rpcError(m && typeof m === 'object' && !Array.isArray(m) ? m.id ?? null : null, -32600, 'Invalid Request: not a JSON-RPC 2.0 message') };
  }
  const hasId = Object.prototype.hasOwnProperty.call(m, 'id');
  if (typeof m.method !== 'string') {
    // A response from the client (to a request this server never sends): accepted and ignored.
    if (hasId && (Object.prototype.hasOwnProperty.call(m, 'result') || Object.prototype.hasOwnProperty.call(m, 'error'))) return { status: 202, body: null };
    return { status: 400, body: rpcError(hasId ? m.id : null, -32600, 'Invalid Request: no method') };
  }
  if (!hasId) return { status: 202, body: null };               // a notification: nothing to answer
  if (!(typeof m.id === 'string' || (typeof m.id === 'number' && Number.isFinite(m.id)))) {
    return { status: 400, body: rpcError(null, -32600, 'Invalid Request: id must be a string or a number') };
  }
  if (m.params !== undefined && (m.params === null || typeof m.params !== 'object' || Array.isArray(m.params))) {
    return { status: 200, body: rpcError(m.id, -32602, 'Invalid params: params must be an object') };
  }
  const era = mcpEra(m, request.headers);
  if (era.error) return era.error;
  const notFoundStatus = era.modern ? 404 : 200;

  switch (m.method) {
    case 'initialize': {
      const asked = m.params && m.params.protocolVersion;
      const version = MCP_LEGACY_VERSIONS.includes(asked) ? asked : MCP_LATEST_LEGACY;
      return { status: 200, body: rpcResult(m.id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: MCP_INSTRUCTIONS,
      }) };
    }
    case 'server/discover':
      return { status: 200, body: rpcResult(m.id, {
        supportedVersions: MCP_VERSIONS,
        capabilities: { tools: { listChanged: false } },
        instructions: MCP_INSTRUCTIONS,
        ttlMs: 3600000,
        cacheScope: 'public',
      }) };
    case 'ping':
      return { status: 200, body: rpcResult(m.id, {}) };
    case 'tools/list':
      return { status: 200, body: rpcResult(m.id, { tools: TOOL_LIST, ttlMs: 3600000, cacheScope: 'public' }) };
    case 'tools/call': {
      const rc = makeRc(env, ctx, url);
      const out = await callTool(rc, m.params);
      if (out.error) return { status: 200, body: rpcError(m.id, ...out.error) };
      return { status: 200, body: rpcResult(m.id, out.result) };
    }
    default:
      return { status: notFoundStatus, body: rpcError(m.id, -32601, `Method not found: ${m.method}`) };
  }
}

// The body, or null past `max` bytes — read as a stream and abandoned at the
// cap, so a chunked upload with no Content-Length cannot make the Worker
// buffer more than the 64 KB any MCP message needs.
async function readCapped(request, max) {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      try { await reader.cancel(); } catch (_) { /* already gone */ }
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

function mcpResponse(status, body, headers = {}, rate = null) {
  return jsonResponse(status, body, { 'Cache-Control': 'no-store', ...(rate ? rateHeaders(rate) : {}), ...headers });
}

async function handleMcp(request, env, ctx, url) {
  const origin = request.headers.get('Origin');
  if (!originAllowed(origin)) {
    return mcpResponse(403, rpcError(null, -32600, `Origin ${origin} is not allowed: use an https origin, localhost, or no browser at all.`));
  }
  if (request.method !== 'POST') {
    return mcpResponse(405, rpcError(null, -32600, 'The MCP endpoint takes JSON-RPC over POST. It offers no event stream on GET and has no sessions to DELETE.'),
      { Allow: 'POST, OPTIONS' });
  }
  const ctype = request.headers.get('Content-Type') || '';
  if (!/^application\/json\b/i.test(ctype.trim())) {
    return mcpResponse(415, rpcError(null, -32600, 'Content-Type must be application/json.'));
  }
  const tooBig = () => mcpResponse(413, rpcError(null, -32600, `The request body is over ${LIMITS.mcpBodyMaxBytes} bytes.`));
  if (Number(request.headers.get('Content-Length') || 0) > LIMITS.mcpBodyMaxBytes) return tooBig();
  const text = await readCapped(request, LIMITS.mcpBodyMaxBytes);
  if (text === null) return tooBig();
  let msg;
  try { msg = JSON.parse(text); } catch (_) {
    return mcpResponse(400, rpcError(null, -32700, 'Parse error: the body is not JSON.'));
  }
  const batch = Array.isArray(msg);
  const messages = batch ? msg : [msg];
  if (batch && !messages.length) return mcpResponse(400, rpcError(null, -32600, 'Invalid Request: an empty batch.'));
  if (messages.length > LIMITS.mcpBatchMax) {
    return mcpResponse(400, rpcError(null, -32600, `Invalid Request: a batch of ${messages.length} is over the ${LIMITS.mcpBatchMax}-message limit.`));
  }

  // Every message counts against the limits: a batch of ten tool calls is ten.
  const rate = await rateLimit(request, env, url, messages.length);
  if (!rate.ok) {
    const data = { retry_after: rate.retryAfter, limit: rate.rule };
    const errs = messages
      .filter(x => x && typeof x === 'object' && Object.prototype.hasOwnProperty.call(x, 'id') && typeof x.method === 'string')
      .map(x => rpcError(x.id, -32000, `Rate limited: ${rateDetail(rate)}`, data));
    return mcpResponse(429, batch ? (errs.length ? errs : rpcError(null, -32000, `Rate limited: ${rateDetail(rate)}`, data))
      : (errs[0] || rpcError(null, -32000, `Rate limited: ${rateDetail(rate)}`, data)),
    { 'Retry-After': String(rate.retryAfter) }, rate);
  }

  const results = [];
  for (const m of messages) {
    try {
      results.push(await handleRpc(m, request, env, ctx, url));
    } catch (err) {
      results.push({ status: 200, body: rpcError(m && m.id !== undefined ? m.id : null, -32603, `Internal error: ${(err && err.message) || err}`) });
    }
  }
  if (!batch) {
    const r = results[0];
    if (!r.body) return new Response(null, { status: 202, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': EXPOSE, ...rateHeaders(rate) } });
    return mcpResponse(r.status || 200, r.body, {}, rate);
  }
  const bodies = results.map(r => r.body).filter(Boolean);
  if (!bodies.length) return new Response(null, { status: 202, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': EXPOSE, ...rateHeaders(rate) } });
  return mcpResponse(200, bodies, {}, rate);
}

// ── Entry points, for worker/index.js ────────────────────────────────────────

export function isApiPath(pathname) {
  return pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`)
      || pathname === MCP_PATH || pathname === `${MCP_PATH}/`;
}

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const isMcp = url.pathname === MCP_PATH || url.pathname === `${MCP_PATH}/`;
  try {
    if (request.method === 'OPTIONS') {
      if (isMcp && !originAllowed(request.headers.get('Origin'))) {
        return mcpResponse(403, rpcError(null, -32600, 'Origin not allowed.'));
      }
      return preflight(request, isMcp);
    }
    if (isMcp) return await handleMcp(request, env || {}, ctx, url);
    return await handleRest(request, env || {}, ctx, url);
  } catch (err) {
    return jsonResponse(500, { error: 'internal error', detail: String((err && err.message) || err) }, { 'Cache-Control': 'no-store' });
  }
}
