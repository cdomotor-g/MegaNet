// /api/maint/* — the maintainer API: a key per contractor, for the stations
// that contractor maintains. Their inspection history, maintenance records and
// field photos to read; inspections and maintenance records to send in, when
// the key may write. REST at /api/maint/v1/*, and the same as MCP tools at
// /api/maint/mcp, for a contractor's AI agent.
//
// A door of its own, like /api/upload/*, and deliberately not part of
// worker/api.js, which is public, read-only by construction and stays so:
// nothing here is imported by it, and it imports nothing of this. Its own keys
// (fnm_…, minted on the Admin tab), its own limits, its own tests
// (test/maint-api.mjs, tools/check_maint_api.sql). docs/agent-api.md
// ("The maintainer API") and api.html (#maint) are the user's documentation;
// db/migrations/0129 the database's half.
//
// ── Who decides what ─────────────────────────────────────────────────────────
//
// This file checks the key's shape, hashes it, and asks the database who it
// is (maint_check). Every question after that goes to a maint_* function with
// the key's id, and the database decides there whether this key may see or
// change it: its stations, its write flag, its day, the records it sent in
// itself. Nothing here widens what a key may do — a route only chooses which
// maint_* function to ask. The calls go with the project's secret key, because
// the functions are granted to service_role and nobody else.
//
//   GET  /api/maint/v1/whoami                         the key: label, stations, may it write, today
//   GET  /api/maint/v1/stations                       its stations, with counts
//   GET  /api/maint/v1/stations/{id}/inspections      a station's visits, newest first (?since=&limit=)
//   GET  /api/maint/v1/stations/{id}/maintenance      a station's maintenance records (?since=&limit=)
//   GET  /api/maint/v1/stations/{id}/photos           a station's field photos, signed links (?limit=)
//   GET  /api/maint/v1/inspections/{uuid}             one visit, whole
//   GET  /api/maint/v1/maintenance/{uuid}             one maintenance record, whole
//   POST /api/maint/v1/inspections                    a new visit           (a key that may write)
//   PUT  /api/maint/v1/inspections/{uuid}             a change to one it sent (with the updated_at it read)
//   POST /api/maint/v1/maintenance                    a new maintenance record
//   PUT  /api/maint/v1/maintenance/{uuid}             a change to one it sent
//   POST /api/maint/mcp                               the same, as MCP tools
//
// ── Keys ─────────────────────────────────────────────────────────────────────
//
// `fnm_` + 64 hex digits, shown once when minted. Only its SHA-256 is sent to
// the database or kept; the key is never logged, stored or passed on. A verdict
// is remembered for a minute per isolate, so a revoked key, or a key whose
// stations changed, is refused or rescoped within the minute — the database
// still checks the key's stations on every call, so the minute only decides
// whether a key is let in at all.

import { signedPhotoUrl } from './photos.js';

const SUPABASE_URL = 'https://jjprlritvhdqpvphfrnu.supabase.co';
const PREFIX = '/api/maint';
export const MAINT_VERSION = '1.0.0';
export const MAINT_DOCS_URL = 'https://github.com/cdomotor-g/MegaNet/blob/main/docs/agent-api.md#the-maintainer-api';

// Cloudflare rate limiting rules — wrangler.toml's MAINT_RATE_LIMIT and
// MAINT_AUTH_FAIL hold the same numbers; test/agent-docs.mjs checks. The first
// counts every request per key; the second only requests carrying a key that
// is not live, per address.
export const MAINT_RATE = Object.freeze({ binding: 'MAINT_RATE_LIMIT', limit: 60, period: 60 });
export const MAINT_AUTH_FAIL = Object.freeze({ binding: 'MAINT_AUTH_FAIL', limit: 10, period: 60 });
// Looser than the wrong keys: how often one address may make the Worker ask the
// database about a key it has not met this minute, live or not.
export const MAINT_LOOKUP = Object.freeze({ binding: 'MAINT_LOOKUP', limit: 60, period: 60 });
// The database's own (0129): records written a day, unless an administrator
// set another; and how many rows a list gives at most.
export const MAINT_DAY_DEFAULT = 50;
export const MAINT_LIST_MAX = 500;
export const MAINT_PHOTO_MAX = 200;
export const MAINT_BODY_MAX = 256 * 1024;
export const MAINT_PHOTO_LINK_S = 3600;

const KEY_RE = /^fnm_[0-9a-f]{64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATION_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const AUTH_TTL_MS = 60 * 1000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version, x-floodnet-client',
  'Access-Control-Max-Age': '86400',
};

function json(body, status, extra = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS, ...extra },
  });
}

export function isMaintPath(pathname) {
  return typeof pathname === 'string' && (pathname === PREFIX || pathname.startsWith(PREFIX + '/'));
}

export async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function bearer(request) {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') || '');
  return m ? m[1] : null;
}

// ── The project, with the secret key ─────────────────────────────────────────

class Refusal extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

// What a database refusal is, as HTTP.
export function statusOfCode(code) {
  const c = String(code || '');
  if (c === 'PT401') return 401;
  if (c === '42501') return 403;
  if (c === 'P0002') return 404;
  if (c === 'PT409') return 409;
  if (c === 'PT429') return 429;
  if (/^(22|23)/.test(c)) return 400;
  return 502;
}

async function rpc(env, deps, fn, args) {
  const res = await deps.fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
               'Content-Profile': 'meganet', 'Accept-Profile': 'meganet', 'Content-Type': 'application/json' },
    body: JSON.stringify(args || {}),
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (_) { body = null; }
  if (!res.ok) {
    const code = body && body.code;
    const status = statusOfCode(code);
    throw new Refusal(status === 502 && res.status === 404 ? 503 : status,
      status === 502 ? `the database answered HTTP ${res.status}` : ((body && body.message) || `refused (${code})`));
  }
  return body;
}

// A save's answer: the record, or {refused, message} — the database's way of
// refusing a write and keeping its log row.
function saved(r) {
  if (r && r.refused) throw new Refusal(statusOfCode(r.refused), r.message || 'refused');
  if (!r || !r.id) throw new Refusal(502, 'the database gave no record back');
  return r;
}

// ── Keys, remembered a minute ────────────────────────────────────────────────

const keyCache = new Map();   // sha256(key) → { tok, until }

async function keyFor(request, env, deps, ipKey) {
  const token = bearer(request);
  if (!token) return { tok: null, why: 'send your maintainer key as Authorization: Bearer fnm_…' };
  if (!KEY_RE.test(token)) return { tok: null, why: 'that is not a maintainer key (they start fnm_)' };
  const h = await sha256Hex(token);
  const hit = keyCache.get(h);
  if (hit && hit.until > deps.now()) return { tok: hit.tok, why: hit.tok ? null : 'that key is not live — revoked, expired or never issued' };
  // Each look-up counts against MAINT_LOOKUP; only one that finds no live key
  // counts against MAINT_AUTH_FAIL, so a good key is never refused as a wrong one.
  if (!(await under(MAINT_LOOKUP, ipKey, env, deps))) return { tok: null, limited: 'busy' };
  const tok = await rpc(env, deps, 'maint_check', { p_hash: h });
  if (keyCache.size > 500) keyCache.clear();
  keyCache.set(h, { tok: tok || null, until: deps.now() + AUTH_TTL_MS });
  if (tok) return { tok, counted: true };
  if (!(await under(MAINT_AUTH_FAIL, ipKey, env, deps))) return { tok: null, limited: 'wrong' };
  return { tok: null, counted: true, why: 'that key is not live — revoked, expired or never issued' };
}

// ── Rate limits ──────────────────────────────────────────────────────────────

const WINDOWS = new Map();   // rule|key → timestamps, when the binding is not there

async function under(rule, key, env, deps) {
  const b = env[rule.binding];
  if (b && typeof b.limit === 'function') {
    try {
      const out = await b.limit({ key });
      return !(out && out.success === false);
    } catch (_) { /* the binding erred: the window below decides */ }
  }
  const now = deps.now();
  const k = `${rule.binding}|${key}`;
  const w = (WINDOWS.get(k) || []).filter(t => t > now - rule.period * 1000);
  const ok = w.length < rule.limit;
  if (ok) w.push(now);
  if (WINDOWS.size > 5000) WINDOWS.clear();
  WINDOWS.set(k, w);
  return ok;
}

// ── What a key may ask: one function per question ────────────────────────────

function stationArg(v) {
  const s = String(v || '').trim();
  if (!STATION_RE.test(s)) throw new Refusal(400, 'station_id is a station id such as "abergowrie_br_al" — list_my_stations has them');
  return s;
}
function uuidArg(v, what = 'id') {
  const s = String(v || '').trim().toLowerCase();
  if (!UUID_RE.test(s)) throw new Refusal(400, `${what} is a record id (a UUID)`);
  return s;
}
function sinceArg(v) {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim();
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s))) throw new Refusal(400, 'since is a date, YYYY-MM-DD');
  return s;
}
function limitArg(v, dflt, max) {
  if (v === undefined || v === null || v === '') return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Refusal(400, `limit is a whole number from 1 to ${max}`);
  return n;
}
function docArg(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Refusal(400, 'the record is a JSON object');
  return v;
}
const none = what => { throw new Refusal(404, `no such ${what} for this key — it is not one of your stations, or it does not exist`); };

export const OPS = Object.freeze({
  async whoami(c) {
    const stations = await rpc(c.env, c.deps, 'maint_stations', { p_token: c.tok.id });
    const used = Number(c.tok.writes_today) || 0;
    return {
      label: c.tok.label, can_write: !!c.tok.can_write,
      day_limit: c.tok.day_limit, writes_today: used, writes_left: c.tok.can_write ? Math.max(0, c.tok.day_limit - used) : 0,
      expires_at: c.tok.expires_at || null,
      stations: (stations || []).map(s => ({ id: s.id, name: s.name })),
      limits: { per_minute: MAINT_RATE.limit, list_max: MAINT_LIST_MAX, photo_max: MAINT_PHOTO_MAX, body_max_bytes: MAINT_BODY_MAX },
      docs: MAINT_DOCS_URL,
    };
  },
  async stations(c) {
    const rows = await rpc(c.env, c.deps, 'maint_stations', { p_token: c.tok.id });
    return { count: (rows || []).length, stations: rows || [] };
  },
  async inspections(c, a) {
    const rows = await rpc(c.env, c.deps, 'maint_inspections', {
      p_token: c.tok.id, p_station: stationArg(a.station_id), p_since: sinceArg(a.since), p_limit: limitArg(a.limit, 100, MAINT_LIST_MAX) });
    if (rows === null) none('station');
    return { station_id: a.station_id, count: rows.length, inspections: rows };
  },
  async inspection(c, a) {
    const doc = await rpc(c.env, c.deps, 'maint_inspection', { p_token: c.tok.id, p_id: uuidArg(a.id) });
    return doc || none('inspection');
  },
  async maintenance(c, a) {
    const rows = await rpc(c.env, c.deps, 'maint_maintenance', {
      p_token: c.tok.id, p_station: stationArg(a.station_id), p_since: sinceArg(a.since), p_limit: limitArg(a.limit, 100, MAINT_LIST_MAX) });
    if (rows === null) none('station');
    return { station_id: a.station_id, count: rows.length, maintenance: rows };
  },
  async maintenance_record(c, a) {
    const doc = await rpc(c.env, c.deps, 'maint_maintenance_doc', { p_token: c.tok.id, p_id: uuidArg(a.id) });
    return doc || none('maintenance record');
  },
  async photos(c, a) {
    const rows = await rpc(c.env, c.deps, 'maint_photos', {
      p_token: c.tok.id, p_station: stationArg(a.station_id), p_limit: limitArg(a.limit, 50, MAINT_PHOTO_MAX) });
    if (rows === null) none('station');
    const out = await Promise.all(rows.map(async r => {
      const { storage_bucket: b, storage_path: p, thumb_path: t, ...rest } = r;
      return { ...rest,
        url: await signedPhotoUrl(c.env, c.origin, b, p, MAINT_PHOTO_LINK_S),
        thumb_url: t ? await signedPhotoUrl(c.env, c.origin, b, t, MAINT_PHOTO_LINK_S) : null };
    }));
    return { station_id: a.station_id, count: out.length, links_expire_in_s: MAINT_PHOTO_LINK_S, photos: out };
  },
  async save_inspection(c, a) {
    if (!c.tok.can_write) throw new Refusal(403, 'this key reads only — ask the Flood-Net administrator to let it write');
    const doc = docArg(a.record);
    const id = a.id ? uuidArg(a.id) : null;
    return saved(await rpc(c.env, c.deps, 'maint_save_inspection', {
      p_token: c.tok.id, p_doc: doc, p_id: id, p_expected_updated_at: id ? (doc.updated_at || null) : null }));
  },
  async save_maintenance(c, a) {
    if (!c.tok.can_write) throw new Refusal(403, 'this key reads only — ask the Flood-Net administrator to let it write');
    const doc = docArg(a.record);
    const id = a.id ? uuidArg(a.id) : null;
    return saved(await rpc(c.env, c.deps, 'maint_save_maintenance', {
      p_token: c.tok.id, p_doc: doc, p_id: id, p_expected_updated_at: id ? (doc.updated_at || null) : null }));
  },
});

// ── REST ─────────────────────────────────────────────────────────────────────

async function readBody(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAINT_BODY_MAX) throw new Refusal(413, `a record of at most ${MAINT_BODY_MAX / 1024} KB, please`);
  const text = await request.text();
  if (text.length > MAINT_BODY_MAX) throw new Refusal(413, `a record of at most ${MAINT_BODY_MAX / 1024} KB, please`);
  try { return JSON.parse(text); } catch (_) { throw new Refusal(400, 'the body is not JSON'); }
}

// Which question a path and method ask, with its arguments.
export function routeOf(method, rest, params) {
  const q = Object.fromEntries(['since', 'limit'].filter(k => params.has(k)).map(k => [k, params.get(k)]));
  let m;
  if (rest === '/v1' || rest === '/v1/whoami') return method === 'GET' ? ['whoami', {}] : ['405', 'GET'];
  if (rest === '/v1/stations') return method === 'GET' ? ['stations', {}] : ['405', 'GET'];
  if ((m = /^\/v1\/stations\/([^/]+)\/(inspections|maintenance|photos)$/.exec(rest))) {
    if (method !== 'GET') return ['405', 'GET'];
    let id = m[1];
    try { id = decodeURIComponent(id); } catch (_) { /* as given */ }
    return [m[2], { station_id: id, ...q }];
  }
  if ((m = /^\/v1\/(inspections|maintenance)$/.exec(rest))) {
    return method === 'POST' ? [m[1] === 'inspections' ? 'save_inspection' : 'save_maintenance', { body: true }] : ['405', 'POST'];
  }
  if ((m = /^\/v1\/(inspections|maintenance)\/([^/]+)$/.exec(rest))) {
    const read = m[1] === 'inspections' ? 'inspection' : 'maintenance_record';
    const write = m[1] === 'inspections' ? 'save_inspection' : 'save_maintenance';
    if (method === 'GET') return [read, { id: m[2] }];
    if (method === 'PUT') return [write, { id: m[2], body: true }];
    return ['405', 'GET, PUT'];
  }
  return null;
}

async function rest(request, c, rest) {
  const r = routeOf(request.method, rest, c.url.searchParams);
  if (!r) return json({ error: `not a maintainer API route — see ${MAINT_DOCS_URL}` }, 404);
  if (r[0] === '405') return json({ error: `${r[1]} only` }, 405, { Allow: `${r[1]}, OPTIONS` });
  const [op, args] = r;
  if (args.body) {
    args.record = await readBody(request);
    delete args.body;
  }
  const out = await OPS[op](c, args);
  const created = (op === 'save_inspection' || op === 'save_maintenance') && !args.id;
  return json(out, created ? 201 : 200, created ? { Location: `${PREFIX}/v1/${op === 'save_inspection' ? 'inspections' : 'maintenance'}/${out.id}` } : {});
}

// ── MCP ──────────────────────────────────────────────────────────────────────
// Streamable HTTP, stateless, JSON answers only: POST one JSON-RPC message (or
// a batch), get one answer; GET is 405; no session id. initialize, ping,
// tools/list and tools/call — a tools/list or tools/call needs no handshake
// first, so a client that skips it is served too. The key rides in the
// Authorization header of every request, as for REST.

export const MAINT_MCP_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);

const sid = { type: 'string', maxLength: 64, description: 'Station id, as list_my_stations gives it, e.g. "abergowrie_br_al".' };
const since = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Only records on or after this date, YYYY-MM-DD.' };
const lim = (max, d) => ({ type: 'integer', minimum: 1, maximum: max, description: `Rows (default ${d}, max ${max}).` });
const rid = { type: 'string', description: 'Record id (a UUID), from a list.' };
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

export const MAINT_TOOLS = Object.freeze([
  { name: 'list_my_stations', op: 'stations', annotations: READ,
    description: 'The stations this key is for — the ones your organisation maintains — with how many inspections, maintenance records and photos each has, and when it was last inspected. Start here.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_inspection_history', op: 'inspections', annotations: READ,
    description: 'A station\'s inspection visits, newest first: those typed into Flood-Net and those imported from the historical inspection archive (origin "import"; date_precision says how much of the date the archive claims). Pass a row\'s id to get_inspection for everything recorded on that visit.',
    inputSchema: { type: 'object', properties: { station_id: sid, since, limit: lim(MAINT_LIST_MAX, 100) }, required: ['station_id'], additionalProperties: false } },
  { name: 'get_inspection', op: 'inspection', annotations: READ,
    description: 'One inspection visit, whole: details, remarks, serial numbers, power, rain gauge, water level, radio, fade margins, calibrations, data quality, attachments and — for an archived visit — the workbook cells it was read from (measurements). updated_at is what save_inspection needs to change a visit you sent in.',
    inputSchema: { type: 'object', properties: { id: rid }, required: ['id'], additionalProperties: false } },
  { name: 'get_maintenance_records', op: 'maintenance', annotations: READ,
    description: 'A station\'s maintenance records (the Council Site Maintenance Tasks form), newest first. The council\'s contact details are not included.',
    inputSchema: { type: 'object', properties: { station_id: sid, since, limit: lim(MAINT_LIST_MAX, 100) }, required: ['station_id'], additionalProperties: false } },
  { name: 'get_maintenance_record', op: 'maintenance_record', annotations: READ,
    description: 'One maintenance record, whole, with its assets and data quality. The council\'s contact details are not included.',
    inputSchema: { type: 'object', properties: { id: rid }, required: ['id'], additionalProperties: false } },
  { name: 'get_station_photos', op: 'photos', annotations: READ,
    description: `A station's field photos, newest first: when and where each was taken, its caption, and links to the photo and its thumbnail that work for ${MAINT_PHOTO_LINK_S / 60} minutes.`,
    inputSchema: { type: 'object', properties: { station_id: sid, limit: lim(MAINT_PHOTO_MAX, 50) }, required: ['station_id'], additionalProperties: false } },
  { name: 'save_inspection', op: 'save_inspection', annotations: WRITE, writes: true,
    description: 'Send in an inspection visit for one of your stations (station_id, inspected_on as YYYY-MM-DD, and what the form records: inspector, remarks, serials, power, radio…, in the shape get_inspection returns). Without id, a new visit. With id, a change to a visit this key sent in — pass the record as get_inspection gave it, edited, keeping its updated_at. Only keys allowed to write; a daily allowance applies.',
    inputSchema: { type: 'object', properties: { record: { type: 'object', description: 'The visit, in the shape get_inspection returns.' }, id: rid }, required: ['record'], additionalProperties: false } },
  { name: 'save_maintenance_record', op: 'save_maintenance', annotations: WRITE, writes: true,
    description: 'Send in a maintenance record for one of your stations (station_id, visited_on as YYYY-MM-DD, recorded_by, remarks, gauge boards and benchmark, access and WHS comments, trigger_reason, optionally the inspection_id of a visit to the same station). Without id, a new record; with id, a change to one this key sent in, keeping its updated_at. Only keys allowed to write.',
    inputSchema: { type: 'object', properties: { record: { type: 'object', description: 'The record, in the shape get_maintenance_record returns.' }, id: rid }, required: ['record'], additionalProperties: false } },
]);

const MCP_INSTRUCTIONS = [
  'Flood-Net\'s maintainer API: the inspection history, maintenance records and field photos of the flood-warning stations your organisation maintains, and — if your key may write — a way to send new inspections and maintenance records in. It sees only your key\'s stations; anything else answers as if it did not exist.',
  'Start with list_my_stations. Then get_inspection_history or get_maintenance_records for a station, and get_inspection or get_maintenance_record for one record. Archived visits (origin "import") came from a historical workbook: date_precision says whether the date is a day, a month or only a year, and their measurements keep the cell as written (raw) beside any number read from it (value, null where none could be).',
  'The records hold site access notes and may hold access codes. Keep what you read for maintaining these sites; do not publish it.',
  `Be gentle: ${MAINT_RATE.limit} requests a minute per key. Writing: only records for your stations, at most the key's daily allowance, and a change only to a record this key sent in.`,
].join('\n\n');

function rpcOk(id, result) { return { jsonrpc: '2.0', id, result }; }
function rpcErr(id, code, message) { return { jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message } }; }

async function mcpOne(msg, c) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcErr(msg && msg.id, -32600, 'not a JSON-RPC 2.0 request');
  const isNote = msg.id === undefined;
  if (isNote) return null;   // notifications/initialized and the like: nothing to answer
  const p = msg.params || {};
  switch (msg.method) {
    case 'initialize': {
      const asked = p.protocolVersion;
      return rpcOk(msg.id, {
        protocolVersion: MAINT_MCP_VERSIONS.includes(asked) ? asked : MAINT_MCP_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'floodnet-maint', title: 'Flood-Net maintainer API', version: MAINT_VERSION },
        instructions: MCP_INSTRUCTIONS,
      });
    }
    case 'ping': return rpcOk(msg.id, {});
    case 'tools/list':
      return rpcOk(msg.id, { tools: MAINT_TOOLS.filter(t => !t.writes || c.tok.can_write).map(t => ({
        name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations })) });
    case 'tools/call': {
      const tool = MAINT_TOOLS.find(t => t.name === p.name);
      if (!tool) return rpcErr(msg.id, -32602, `no tool called ${p.name}`);
      try {
        const out = await OPS[tool.op](c, p.arguments || {});
        return rpcOk(msg.id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false });
      } catch (err) {
        if (!(err instanceof Refusal)) throw err;
        const out = { error: err.message, status: err.status };
        return rpcOk(msg.id, { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out, isError: true });
      }
    }
    default: return rpcErr(msg.id, -32601, `${msg.method} is not something this server does`);
  }
}

async function mcp(request, c) {
  if (request.method !== 'POST') return json({ error: 'POST a JSON-RPC message' }, 405, { Allow: 'POST, OPTIONS' });
  let body;
  try { body = await readBody(request); } catch (err) { return json(rpcErr(null, -32700, err.message), 400); }
  if (Array.isArray(body)) {
    if (!body.length) return json(rpcErr(null, -32600, 'an empty batch'), 400);
    // Every tool call in a batch after the first counts against the key's
    // MAINT_RATE as a request of its own (the first was counted at the door):
    // a batch is not a way round the per-key rate.
    const msgs = body.slice(0, 20), over = new Set();
    for (let i = 1; i < msgs.length; i++) {
      const m = msgs[i];
      if (m && typeof m === 'object' && m.method === 'tools/call' && !(await under(MAINT_RATE, `key:${c.tok.id}`, c.env, c.deps))) over.add(i);
    }
    const out = (await Promise.all(msgs.map((m, i) => (over.has(i)
      ? rpcErr(m.id, -32000, `${MAINT_RATE.limit} requests a minute per key at most — each tool call in a batch counts`)
      : mcpOne(m, c))))).filter(Boolean);
    return out.length ? json(out, 200) : new Response(null, { status: 202, headers: CORS });
  }
  const out = await mcpOne(body, c);
  return out ? json(out, 200) : new Response(null, { status: 202, headers: CORS });
}

// ── The door ─────────────────────────────────────────────────────────────────

export async function handleMaint(request, env, ctx, deps = {}) {
  deps = { fetch: (...a) => fetch(...a), now: () => Date.now(), ...deps };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  const path = url.pathname.slice(PREFIX.length).replace(/\/+$/, '');
  if (!env || !env.SUPABASE_SECRET_KEY) {
    return json({ error: 'the maintainer API is not switched on here yet', unbound: true }, 503);
  }
  const isMcp = path === '/mcp';
  if (!isMcp && !path.startsWith('/v1')) return json({ error: `not a maintainer API route — see ${MAINT_DOCS_URL}` }, 404);
  try {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const ipKey = `ip:${await sha256Hex(`floodnet-maint|${ip}`)}`;
    const { tok, why, limited, counted } = await keyFor(request, env, deps, ipKey);
    if (!tok) {
      if (limited === 'busy') {
        return json({ error: 'too many requests from this address just now — wait a minute and try again', retry_after: MAINT_LOOKUP.period },
          429, { 'Retry-After': String(MAINT_LOOKUP.period) });
      }
      if (limited || (bearer(request) && !counted && !(await under(MAINT_AUTH_FAIL, ipKey, env, deps)))) {
        return json({ error: `${MAINT_AUTH_FAIL.limit} wrong keys a minute from one address at most`, retry_after: MAINT_AUTH_FAIL.period },
          429, { 'Retry-After': String(MAINT_AUTH_FAIL.period) });
      }
      return json({ error: why, docs: MAINT_DOCS_URL }, 401, { 'WWW-Authenticate': 'Bearer realm="floodnet-maint"' });
    }
    if (!(await under(MAINT_RATE, `key:${tok.id}`, env, deps))) {
      return json({ error: `${MAINT_RATE.limit} requests a minute per key at most`, retry_after: MAINT_RATE.period },
        429, { 'Retry-After': String(MAINT_RATE.period) });
    }
    const c = { env, deps, url, origin: url.origin, tok };
    return isMcp ? await mcp(request, c) : await rest(request, c, path);
  } catch (err) {
    if (err instanceof Refusal) {
      if (err.status === 401) keyCache.clear();
      return json({ error: err.message, ...err.extra }, err.status,
        err.status === 429 ? { 'Retry-After': '3600' } : {});
    }
    // Never the request's headers: they carry the key.
    return json({ error: `maintainer API: ${String((err && err.message) || err).slice(0, 300)}` }, 502);
  }
}

export const _test = { clearKeys: () => keyCache.clear(), clearWindows: () => WINDOWS.clear() };
