// The maintainer API (worker/maint.js), offline.
//
// /api/maint/* lets a contractor's key read — and, if it may, write — the
// records of the stations it is for. The database decides that scope
// (db/migrations/0129, held to it by tools/check_maint_api.sql); what this
// file holds the Worker to is the rest: a key that is not live is let in
// nowhere, a wrong key is counted per address, a key's rate is a key's, a
// read-only key's write is refused before the database is asked, the
// database's refusals become the right HTTP status, photo links are signed
// and the storage paths dropped, the MCP door lists and calls the same
// questions — and the whole of it stays apart from the read-only agent API.
//
// Run:  npm run maintapi

import crypto from 'node:crypto';
import fs from 'node:fs';
import { repo } from './lib/paths.mjs';
import { handleMaint, isMaintPath, routeOf, statusOfCode, MAINT_RATE, MAINT_AUTH_FAIL, MAINT_LOOKUP, MAINT_TOOLS, _test } from '../worker/maint.js';
import worker from '../worker/index.js';
import * as api from '../worker/api.js';

const results = [];
const check = (what, ok, detail = '') => results.push({ ok: !!ok, what, detail });

const hex = s => crypto.createHash('sha256').update(s).digest('hex');
const KEY_RW = 'fnm_' + 'a1'.repeat(32);
const KEY_RO = 'fnm_' + 'b2'.repeat(32);
const KEY_DEAD = 'fnm_' + 'c3'.repeat(32);
const SECRET = 'sb_secret_test';
const ORIGIN = 'https://floodwarning.net';
const INSP = '00000000-0000-4000-8000-00000000a001';
const PHOTO = '00000000-0000-4000-8000-00000000c001';

// ── Stand-ins ─────────────────────────────────────────────────────────────────
function bucket() {
  const m = new Map();
  return { m, async get(k) { const v = m.get(k); return v ? { arrayBuffer: async () => v } : null; },
           async put(k, v) { m.set(k, v instanceof Uint8Array ? v.buffer : v); } };
}

function project() {
  const tokens = new Map([
    [hex(KEY_RW), { id: 1, label: 'Acme Maintenance', can_write: true, day_limit: 50, writes_today: 2, stations: 2 }],
    [hex(KEY_RO), { id: 2, label: 'Bight Hydro', can_write: false, day_limit: 50, writes_today: 0, stations: 1 }],
  ]);
  const scope = { 1: ['stn_a', 'stn_b'], 2: ['stn_a'] };
  const asked = [];
  const reply = (body, status = 200) => new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetch = async (url, init = {}) => {
    const fn = String(url).split('/rpc/')[1];
    const auth = init.headers && init.headers.Authorization;
    const a = JSON.parse(init.body || '{}');
    asked.push({ fn, auth, a });
    if (auth !== `Bearer ${SECRET}`) return reply({ message: 'no' }, 401);
    const mine = s => (scope[a.p_token] || []).includes(s);
    switch (fn) {
      case 'maint_check': return reply(tokens.get(a.p_hash) || null);
      case 'maint_stations': return reply((scope[a.p_token] || []).map(id => ({ id, name: id.toUpperCase() })));
      case 'maint_inspections': return reply(mine(a.p_station) ? [{ id: INSP, station_id: a.p_station, inspected_on: '2026-01-10', origin: 'import' }] : null);
      case 'maint_inspection': return reply(a.p_id === INSP && mine('stn_a') ? { id: INSP, station_id: 'stn_a', updated_at: '2026-01-10T00:00:00Z' } : null);
      case 'maint_maintenance': return reply(mine(a.p_station) ? [] : null);
      case 'maint_maintenance_doc': return reply(null);
      case 'maint_photos': return reply(mine(a.p_station) ? [{
        id: PHOTO, station_id: a.p_station, caption: 'gauge boards', storage_bucket: 'field-photos',
        storage_path: `photo/${PHOTO}.jpg`, thumb_path: `photo/${PHOTO}.thumb.jpg` }] : null);
      case 'maint_save_inspection': {
        if (!mine(a.p_doc.station_id)) return reply({ refused: '42501', message: `${a.p_doc.station_id} is not one of this key's stations` });
        if (a.p_doc.remarks === 'stale') return reply({ refused: 'PT409', message: 'changed after you read it' });
        if (a.p_doc.remarks === 'too many') return reply({ refused: 'PT429', message: 'this key has written its 50 records for the last 24 hours' });
        if (!a.p_doc.inspected_on) return reply({ refused: '22023', message: 'an inspection needs the date it was carried out' });
        return reply({ id: a.p_id || crypto.randomUUID(), ...a.p_doc, sent_by_this_key: true });
      }
      case 'maint_save_maintenance': return reply({ id: crypto.randomUUID(), ...a.p_doc });
      default: return reply({ message: `no function ${fn}` }, 404);
    }
  };
  return { fetch, asked, tokens };
}

function req(method, path, { key, body, ip = '203.0.113.9' } = {}) {
  const headers = new Headers({ 'CF-Connecting-IP': ip });
  if (key) headers.set('Authorization', `Bearer ${key}`);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  return new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

let clock = 1_000_000;
function fresh() {
  _test.clearKeys(); _test.clearWindows();
  const p = project();
  const env = { SUPABASE_SECRET_KEY: SECRET, PHOTOS: bucket() };
  const deps = { fetch: p.fetch, now: () => clock };
  const call = async (method, path, o = {}) => {
    const res = await handleMaint(req(method, path, o), env, {}, deps);
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (_) { body = text; }
    return { res, status: res.status, body, text };
  };
  return { p, env, deps, call };
}

// ── Shape ─────────────────────────────────────────────────────────────────────
check('the door is /api/maint and nothing beside it',
  isMaintPath('/api/maint/v1/stations') && isMaintPath('/api/maint/mcp') && !isMaintPath('/api/maintenance') && !isMaintPath('/api/v1/stations'));
check('routes: a station\'s inspections, a record, a new one, a change',
  JSON.stringify(routeOf('GET', '/v1/stations/stn_a/inspections', new URLSearchParams('since=2020-01-01'))) === JSON.stringify(['inspections', { station_id: 'stn_a', since: '2020-01-01' }])
  && routeOf('GET', `/v1/inspections/${INSP}`, new URLSearchParams())[0] === 'inspection'
  && routeOf('POST', '/v1/maintenance', new URLSearchParams())[0] === 'save_maintenance'
  && routeOf('PUT', `/v1/inspections/${INSP}`, new URLSearchParams())[0] === 'save_inspection'
  && routeOf('DELETE', `/v1/inspections/${INSP}`, new URLSearchParams())[0] === '405'
  && routeOf('GET', '/v1/nothing', new URLSearchParams()) === null);
check('the database\'s refusals become HTTP statuses',
  statusOfCode('42501') === 403 && statusOfCode('PT409') === 409 && statusOfCode('PT429') === 429
  && statusOfCode('22023') === 400 && statusOfCode('PT401') === 401 && statusOfCode('P0002') === 404 && statusOfCode('XX000') === 502);

// ── Keys ──────────────────────────────────────────────────────────────────────
{
  const { call, p } = fresh();
  let r = await call('GET', '/api/maint/v1/stations');
  check('no key → 401, and how to send one', r.status === 401 && /Bearer fnm_/.test(r.body.error) && r.res.headers.get('WWW-Authenticate'));
  r = await call('GET', '/api/maint/v1/stations', { key: 'fnp_' + 'a1'.repeat(32) });
  check('a photo upload key is not a maintainer key', r.status === 401 && /fnm_/.test(r.body.error));
  r = await call('GET', '/api/maint/v1/stations', { key: KEY_DEAD });
  check('a key that is not live → 401', r.status === 401 && /not live/.test(r.body.error));
  check('only the key\'s hash reaches the database, with the secret key',
    p.asked.every(x => !JSON.stringify(x.a).includes(KEY_DEAD)) && p.asked.some(x => x.fn === 'maint_check' && x.a.p_hash === hex(KEY_DEAD))
    && p.asked.every(x => x.auth === `Bearer ${SECRET}`));
  let last;
  for (let i = 0; i < MAINT_AUTH_FAIL.limit + 2; i++) last = await call('GET', '/api/maint/v1/stations', { key: 'fnm_' + i.toString(16).padStart(64, '0') });
  check(`more than ${MAINT_AUTH_FAIL.limit} wrong keys a minute from one address → 429`, last.status === 429 && last.res.headers.get('Retry-After'));
  r = await call('GET', '/api/maint/v1/stations', { key: KEY_RW, ip: '198.51.100.7' });
  check('…while a good key from another address still works', r.status === 200, r.status);
  for (let i = 0; i < MAINT_AUTH_FAIL.limit + 5; i++) {
    _test.clearKeys();
    r = await call('GET', '/api/maint/v1/stations', { key: KEY_RW, ip: '198.51.100.12' });
  }
  check('a live key looked up again and again from one address is never refused as a wrong key', r.status === 200, r.status);
  for (let i = 0; i < MAINT_AUTH_FAIL.limit + 3; i++) await call('GET', '/api/maint/v1/stations', { key: 'fnm_' + (i + 500).toString(16).padStart(64, '0'), ip: '198.51.100.13' });
  _test.clearKeys();
  r = await call('GET', '/api/maint/v1/stations', { key: KEY_RW, ip: '198.51.100.13' });
  check('…and a live key still gets in from an address that has sent wrong ones', r.status === 200, r.status);
  check('the look-up allowance is looser than the wrong-key one', MAINT_LOOKUP.limit > MAINT_AUTH_FAIL.limit);
}
{
  const { call, p } = fresh();
  await call('GET', '/api/maint/v1/whoami', { key: KEY_RW });
  await call('GET', '/api/maint/v1/whoami', { key: KEY_RW });
  check('a live key is looked up once a minute, not every request', p.asked.filter(x => x.fn === 'maint_check').length === 1);
  let last;
  for (let i = 0; i < MAINT_RATE.limit + 1; i++) last = await call('GET', '/api/maint/v1/stations', { key: KEY_RO });
  check(`more than ${MAINT_RATE.limit} requests a minute per key → 429`, last.status === 429);
  const other = await call('GET', '/api/maint/v1/stations', { key: KEY_RW });
  check('…and one key\'s rate is not another\'s', other.status === 200);
}

// ── Reading ───────────────────────────────────────────────────────────────────
{
  const { call } = fresh();
  let r = await call('GET', '/api/maint/v1/whoami', { key: KEY_RW });
  check('whoami: label, stations, may it write, what is left today',
    r.status === 200 && r.body.label === 'Acme Maintenance' && r.body.can_write === true && r.body.writes_left === 48
    && r.body.stations.length === 2 && r.body.limits.per_minute === MAINT_RATE.limit, r.text);
  r = await call('GET', '/api/maint/v1/whoami', { key: KEY_RO });
  check('a read-only key has nothing left to write', r.body.can_write === false && r.body.writes_left === 0);
  r = await call('GET', '/api/maint/v1/stations/stn_a/inspections?since=2020-01-01&limit=10', { key: KEY_RO });
  check('a station\'s visits', r.status === 200 && r.body.count === 1 && r.body.inspections[0].id === INSP, r.text);
  r = await call('GET', '/api/maint/v1/stations/stn_b/inspections', { key: KEY_RO });
  check('another station\'s visits → 404, as if it were not there', r.status === 404 && /not one of your stations/.test(r.body.error));
  r = await call('GET', '/api/maint/v1/stations/stn_a/inspections?since=last-week', { key: KEY_RO });
  check('a since that is not a date → 400', r.status === 400);
  r = await call('GET', '/api/maint/v1/stations/stn_a/inspections?limit=9999', { key: KEY_RO });
  check('a limit past the most → 400', r.status === 400);
  r = await call('GET', '/api/maint/v1/stations/..%2F..%2Fetc/inspections', { key: KEY_RO });
  check('a station id that is not one → 400', r.status === 400);
  r = await call('GET', `/api/maint/v1/inspections/${INSP}`, { key: KEY_RO });
  check('one visit', r.status === 200 && r.body.id === INSP);
  r = await call('GET', '/api/maint/v1/inspections/not-a-uuid', { key: KEY_RO });
  check('a record id that is not one → 400', r.status === 400);
  r = await call('GET', '/api/maint/v1/stations/stn_a/photos', { key: KEY_RO });
  const ph = r.body && r.body.photos && r.body.photos[0];
  check('photos come with signed links and without their storage paths',
    r.status === 200 && ph && /^https:\/\/floodwarning\.net\/api\/photos\/field-photos\/photo\/.+\.jpg\?e=\d+&s=/.test(ph.url)
    && /\.thumb\.jpg\?e=/.test(ph.thumb_url) && !('storage_path' in ph) && !('thumb_path' in ph) && !('storage_bucket' in ph), r.text);
  r = await call('GET', '/api/maint/v1/nothing', { key: KEY_RO });
  check('a route that is not one → 404', r.status === 404);
}

// ── Writing ───────────────────────────────────────────────────────────────────
{
  const { call, p } = fresh();
  let r = await call('POST', '/api/maint/v1/inspections', { key: KEY_RO, body: { station_id: 'stn_a', inspected_on: '2026-02-01' } });
  check('a read-only key\'s write → 403, before the database is asked',
    r.status === 403 && !p.asked.some(x => x.fn === 'maint_save_inspection'));
  r = await call('POST', '/api/maint/v1/inspections', { key: KEY_RW, body: { station_id: 'stn_a', inspected_on: '2026-02-01', remarks: 'sent in' } });
  check('a new visit → 201 with where it is', r.status === 201 && r.body.id && r.res.headers.get('Location') === `/api/maint/v1/inspections/${r.body.id}`, r.text);
  r = await call('PUT', `/api/maint/v1/inspections/${INSP}`, { key: KEY_RW, body: { station_id: 'stn_a', inspected_on: '2026-02-01', updated_at: '2026-01-10T00:00:00Z' } });
  const put = p.asked.filter(x => x.fn === 'maint_save_inspection').pop();
  check('a change → 200, with the id from the path and the updated_at it read',
    r.status === 200 && put.a.p_id === INSP && put.a.p_expected_updated_at === '2026-01-10T00:00:00Z', JSON.stringify(put.a));
  r = await call('POST', '/api/maint/v1/inspections', { key: KEY_RW, body: { station_id: 'stn_x', inspected_on: '2026-02-01' } });
  check('another station → 403', r.status === 403);
  r = await call('PUT', `/api/maint/v1/inspections/${INSP}`, { key: KEY_RW, body: { station_id: 'stn_a', inspected_on: '2026-02-01', remarks: 'stale' } });
  check('a stale change → 409', r.status === 409);
  r = await call('POST', '/api/maint/v1/inspections', { key: KEY_RW, body: { station_id: 'stn_a', inspected_on: '2026-02-01', remarks: 'too many' } });
  check('a spent day → 429', r.status === 429);
  r = await call('POST', '/api/maint/v1/inspections', { key: KEY_RW, body: { station_id: 'stn_a' } });
  check('the app\'s own checks → 400 with their words', r.status === 400 && /date/.test(r.body.error));
  r = await call('POST', '/api/maint/v1/inspections', { key: KEY_RW, body: [1, 2] });
  check('a body that is not a record → 400', r.status === 400);
  const big = await handleMaint(new Request(`${ORIGIN}/api/maint/v1/inspections`, { method: 'POST',
    headers: { Authorization: `Bearer ${KEY_RW}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ station_id: 'stn_a', remarks: 'x'.repeat(300 * 1024) }) }), { SUPABASE_SECRET_KEY: SECRET }, {}, { fetch: p.fetch, now: () => clock });
  check('a body past the most → 413', big.status === 413);
  r = await call('DELETE', `/api/maint/v1/inspections/${INSP}`, { key: KEY_RW });
  check('nothing is deleted through this door → 405', r.status === 405);
}

// ── MCP ───────────────────────────────────────────────────────────────────────
{
  const { call } = fresh();
  const rpc = (key, method, params, id = 1) => call('POST', '/api/maint/mcp', { key, body: { jsonrpc: '2.0', id, method, params } });
  let r = await rpc(KEY_RW, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  check('initialize answers the version asked, with instructions',
    r.status === 200 && r.body.result.protocolVersion === '2025-06-18' && r.body.result.serverInfo.name === 'floodnet-maint'
    && /only your key's stations/.test(r.body.result.instructions), r.text);
  r = await call('POST', '/api/maint/mcp', { key: KEY_RW, body: { jsonrpc: '2.0', method: 'notifications/initialized' } });
  check('a notification → 202, no body', r.status === 202 && r.text === '');
  r = await rpc(KEY_RW, 'tools/list', {});
  const all = r.body.result.tools.map(t => t.name);
  check('a writer sees every tool', all.length === MAINT_TOOLS.length && all.includes('save_inspection'), all.join());
  r = await rpc(KEY_RO, 'tools/list', {});
  const ro = r.body.result.tools.map(t => t.name);
  check('a read-only key is not offered the writing tools', !ro.includes('save_inspection') && !ro.includes('save_maintenance_record') && ro.includes('get_inspection_history'));
  check('every reading tool says it only reads',
    r.body.result.tools.every(t => t.annotations.readOnlyHint === true));
  r = await rpc(KEY_RO, 'tools/call', { name: 'get_inspection_history', arguments: { station_id: 'stn_a' } });
  check('a tool answers what its route answers', r.body.result.isError === false && r.body.result.structuredContent.count === 1);
  r = await rpc(KEY_RO, 'tools/call', { name: 'get_inspection_history', arguments: { station_id: 'stn_b' } });
  check('a tool\'s refusal is an error result, not a protocol error', r.body.result.isError === true && r.body.result.structuredContent.status === 404);
  r = await rpc(KEY_RO, 'tools/call', { name: 'save_inspection', arguments: { record: { station_id: 'stn_a' } } });
  check('a read-only key cannot call a writing tool by name', r.body.result.isError === true && r.body.result.structuredContent.status === 403);
  r = await rpc(KEY_RW, 'tools/call', { name: 'save_maintenance_record', arguments: { record: { station_id: 'stn_a', visited_on: '2026-02-02' } } });
  check('a writer files a record through MCP', r.body.result.isError === false && r.body.result.structuredContent.id, r.text);
  r = await rpc(KEY_RW, 'resources/list', {});
  check('an unknown method → -32601', r.body.error && r.body.error.code === -32601);
  r = await call('GET', '/api/maint/mcp', { key: KEY_RW });
  check('GET on the MCP door → 405', r.status === 405);
  r = await call('POST', '/api/maint/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
  check('MCP without a key → 401', r.status === 401);
}
{
  const { call } = fresh();
  const batch = Array.from({ length: 20 }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'tools/call',
    params: { name: 'get_inspection_history', arguments: { station_id: 'stn_a' } } }));
  let answered = 0, refused = 0;
  for (let n = 0; n < 4; n++) {
    const r = await call('POST', '/api/maint/mcp', { key: KEY_RO, body: batch });
    if (Array.isArray(r.body)) r.body.forEach(m => (m.error && m.error.code === -32000 ? refused++ : answered++));
  }
  check('each tool call in a batch counts against the key\'s rate: 80 calls in a minute, no more than 60 answered',
    answered <= MAINT_RATE.limit, `${answered} answered, ${refused} refused`);
}

// ── Switched off, routed, preflighted ─────────────────────────────────────────
{
  const res = await handleMaint(req('GET', '/api/maint/v1/whoami', { key: KEY_RW }), {}, {}, {});
  check('without the secret key → 503 unbound', res.status === 503 && (await res.json()).unbound === true);
  const res2 = await worker.fetch(req('GET', '/api/maint/v1/whoami', { key: KEY_RW }), {}, {});
  check('the Worker routes /api/maint/* here', res2.status === 503);
  const pre = await handleMaint(new Request(`${ORIGIN}/api/maint/v1/stations`, { method: 'OPTIONS' }), {}, {}, {});
  check('a preflight is answered', pre.status === 204 && /authorization/.test(pre.headers.get('Access-Control-Allow-Headers')));
}

// ── Kept apart from the read-only agent API ───────────────────────────────────
{
  const src = fs.readFileSync(repo('worker/api.js'), 'utf8');
  check('worker/api.js does not import the maintainer API', !/maint\.js/.test(src));
  check('the agent API reads no maintainer table', ![...api.READABLE_RELATIONS].some(r => /^maint_/.test(r)));
  const m = fs.readFileSync(repo('worker/maint.js'), 'utf8');
  check('the maintainer API does not import the agent API', !/from '\.\/api\.js'/.test(m));
  check('the maintainer API never writes to the console', !/console\./.test(m));
  check('it asks only maint_* functions of the database',
    [...m.matchAll(/rpc\(c?\.?env, c?\.?deps, '([a-z_]+)'/g)].every(x => x[1].startsWith('maint_')));
  const sql = fs.readFileSync(repo('db/migrations/0129_maintainer_api.sql'), 'utf8');
  const called = new Set([...m.matchAll(/'(maint_[a-z_]+)'/g)].map(x => x[1]));
  check('every function it calls is one 0129 grants to service_role only',
    [...called].every(f => new RegExp(`'meganet\\.${f}\\(`).test(sql)), [...called].join());
}

// ── Verdict ───────────────────────────────────────────────────────────────────
const failed = results.filter(r => !r.ok);
for (const r of results) if (!r.ok || process.argv.includes('-v')) console.log(`  ${r.ok ? '✓' : '✗'} ${r.what}${r.detail !== '' && !r.ok ? ` — ${r.detail}` : ''}`);
console.log(`${results.length - failed.length}/${results.length} maintainer API checks passed`);
process.exit(failed.length ? 1 : 0);
