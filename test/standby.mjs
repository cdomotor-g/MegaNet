// The standby (worker/standby.js), offline: the host and the standby are
// stand-in fetches, R2 a Map, and every request goes through the real Worker.
//
// What matters: with nothing set the proxy is untouched; in drill nobody is
// answered by the standby without its key; one failed request is not an outage;
// a device is told 200 in an outage only when its readings are on the standby
// AND in the journal; no one's sign-in ever reaches the standby; an edit is
// never sent there; and the journal is emptied only into the database.
//
// Run:  npm run standby

import worker from '../worker/index.js';
import { _reset, replayJournal, JOURNAL, REFUSED, isDown } from '../worker/standby.js';
import { handleBackup } from '../worker/backup.js';
import { handleArchive } from '../worker/archive.js';

const results = [];
const check = (what, ok, detail = '') => results.push({ ok: !!ok, what, detail });
const KEY = 'k'.repeat(40), STANDBY = 'https://standby.test', HOST = 'https://jjprlritvhdqpvphfrnu.supabase.co';

function bucket() {
  const m = new Map();
  return { m,
    async put(k, v) { const b = v instanceof ArrayBuffer ? new Uint8Array(v) : v; m.set(k, new Uint8Array(b)); return { key: k, size: b.length }; },
    async get(k) { const v = m.get(k); return v ? { size: v.length, body: v, arrayBuffer: async () => v.slice().buffer } : null; },
    async head(k) { return m.has(k) ? { size: m.get(k).length } : null; },
    async delete(k) { m.delete(k); },
    async list({ prefix }) { return { objects: [...m.keys()].filter(k => k.startsWith(prefix)).sort().map(key => ({ key })), truncated: false }; } };
}

let up, standby, calls;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url), h = new Headers(init.headers || {});
  let body = init.body;
  if (body && typeof body !== 'string') body = await new Response(body).text();
  const at = u.startsWith(STANDBY) ? 'standby' : u.startsWith(HOST) ? 'host' : 'other';
  const call = { at, u, method: init.method || 'GET', h, body };
  calls.push(call);
  const out = at === 'standby' ? standby(call) : up(call);
  if (out instanceof Error) throw out;
  return out;
};
const ok = (text = '[]') => new Response(text, { status: 200, headers: { 'content-type': 'application/json' } });
const status = s => new Response('{"message":"no"}', { status: s });

function world(mode, { host = () => ok('"host"'), sb = () => ok('"standby"') } = {}) {
  _reset(); up = host; standby = sb; calls = [];
  const env = { PHOTOS: bucket(), ...(mode ? { STANDBY_URL: STANDBY, STANDBY_KEY: KEY, STANDBY_MODE: mode } : {}) };
  const waits = [];
  return { env, async go(path, { method = 'GET', headers = {}, body } = {}) {
    const res = await worker.fetch(new Request(`https://floodwarning.net/api/db/${path}`, { method, headers, body }), env, { waitUntil: p => waits.push(p) });
    const text = await res.text();
    await Promise.all(waits);
    return { status: res.status, text, standby: res.headers.get('X-FloodNet-Standby') };
  }, to: at => calls.filter(c => c.at === at) };
}
const INGEST = { method: 'POST', headers: { 'x-ingest-token': 'device-token', 'content-type': 'application/json', 'content-profile': 'meganet' }, body: '{"readings":[1]}' };
const down = () => new TypeError('connection refused');

// Nothing set, or off: the proxy as it was.
for (const [name, mode] of [['nothing set', ''], ['off', 'off'], ['a mode nobody defined', 'on']]) {
  const w = world(mode, { host: down });
  const a = await w.go('rest/v1/station?select=id'), b = await w.go('rest/v1/rpc/ingest_http', INGEST);
  check(`${name}: an outage is the host's own error, and the standby hears nothing`, a.status === 502 && b.status === 502 && !w.to('standby').length, `${a.status} ${b.status}`);
}
{
  const w = world('auto'); w.env.STANDBY_KEY = 'short'; up = down;
  check('a short key counts as no standby', (await w.go('rest/v1/station')).status === 502 && !w.to('standby').length);
}

// Drill.
{
  const w = world('drill');
  const r = await w.go('rest/v1/rpc/ingest_http', INGEST);
  const s = w.to('standby');
  check('drill: a device is answered by the host, and its post copied to the standby', r.text === '"host"' && !r.standby && s.length === 1 && s[0].body === INGEST.body && s[0].h.get('x-ingest-token') === 'device-token' && s[0].h.get('x-standby-key') === KEY);
  await w.go('rest/v1/station');
  check('drill: a read is not copied', w.to('standby').length === 1);
  const d = await w.go('rest/v1/station', { headers: { 'x-standby-drill': KEY } });
  check('drill: a request with the key is answered by the standby', d.text === '"standby"' && d.standby === '1');
  const n = await w.go('rest/v1/station', { headers: { 'x-standby-drill': 'x'.repeat(40) } });
  check('drill: a wrong key is not', n.text === '"host"' && !n.standby);
  up = down;
  const o = await w.go('rest/v1/station'), i = await w.go('rest/v1/rpc/ingest_http', INGEST);
  check('drill: an outage is still the host\'s own error', o.status === 502 && i.status === 502 && !w.env.PHOTOS.m.size);
}
{
  const w = world('drill', { host: () => status(400) });
  await w.go('rest/v1/rpc/ingest_http', INGEST);
  check('a post the database refused is not copied', !w.to('standby').length);
  const v = world('drill', { sb: down });
  check('a standby that is away costs a device nothing', (await v.go('rest/v1/rpc/ingest_http', INGEST)).status === 200);
}

// Auto, the host up.
{
  const w = world('auto');
  const r = await w.go('rest/v1/station');
  check('auto, host up: answered by the host', r.text === '"host"' && !w.to('standby').length);
  up = c => c.u.includes('app_meta') ? ok() : status(503);
  const one = await w.go('rest/v1/station');
  check('one failure while the host answers is not an outage', one.status === 503 && !w.to('standby').length);
  up = () => status(500);
  check('the database\'s own error (500) is not an outage', (await w.go('rest/v1/station')).status === 500 && !w.to('standby').length);
}
check('what counts as down', [502, 503, 504, 520, 522, 525, 530, 540].every(isDown) && ![200, 400, 401, 404, 409, 429, 500].some(isDown));

// Auto, the host down.
{
  const w = world('auto', { host: down });
  const r = await w.go('rest/v1/station?select=id', { headers: { authorization: 'Bearer someones-session', apikey: 'pk', 'accept-profile': 'meganet' } });
  const s = w.to('standby')[0];
  check('outage: a read is answered by the standby and says so', r.status === 200 && r.text === '"standby"' && r.standby === '1' && s.u === `${STANDBY}/rest/v1/station?select=id` && s.h.get('accept-profile') === 'meganet');
  check('outage: nobody\'s sign-in reaches the standby', !s.h.get('authorization') && !s.h.get('apikey') && !s.h.get('cookie'));
  const before = w.to('host').length;
  await w.go('rest/v1/rpc/stations_doc', { method: 'POST', body: '{}' });
  check('outage: for a while the host is not waited for again', w.to('host').length === before && w.to('standby').length === 2);
  const n = w.to('standby').length;
  const edits = [await w.go('rest/v1/station?id=eq.1', { method: 'PATCH', body: '{}' }), await w.go('auth/v1/otp', { method: 'POST', body: '{}' }),
                 await w.go('storage/v1/object/x'), await w.go('rest/v1/rpc/log_visit', { method: 'POST', body: '{}' })];
  check('outage: edits, sign-in, files and other writes are never sent to the standby', edits.every(e => e.status === 502) && w.to('standby').length === n, edits.map(e => e.status).join());
  standby = () => status(401);
  check('outage: a refusal by the standby is given as the host\'s error', (await w.go('rest/v1/rpc/save_station', { method: 'POST', body: '{}' })).status === 502);
}
{
  const w = world('auto', { host: down, sb: () => ok('{"accepted":1}') });
  const r = await w.go('rest/v1/rpc/ingest_http', INGEST);
  const keys = [...w.env.PHOTOS.m.keys()];
  const raw = Buffer.from(w.env.PHOTOS.m.get(keys[0]) || []).toString('latin1');
  check('outage: a device is told 200 with its readings on the standby and in the journal', r.status === 200 && r.text === '{"accepted":1}' && keys.length === 1 && keys[0].startsWith(JOURNAL));
  check('the journal does not show the token or the readings', raw.length > 40 && !raw.includes('device-token') && !raw.includes('readings'));
  await w.go('rest/v1/rpc/report_ingest_point', INGEST);
  check('a "still here" is not journalled', w.env.PHOTOS.m.size === 1);

  const opt = { upstream: HOST, headers: { apikey: 'pk' } };
  let out = await replayJournal(w.env, opt);
  check('replay: nothing leaves the journal while the host is down', out.waiting === 1 && !out.replayed && w.env.PHOTOS.m.size === 1);
  up = () => ok('{"accepted":1}'); calls = [];
  out = await replayJournal(w.env, opt);
  const c = calls[0];
  check('replay: the host up, it goes into the database as it was posted, and leaves', out.replayed === 1 && !w.env.PHOTOS.m.size && c.u === `${HOST}/rest/v1/rpc/ingest_http` && c.body === INGEST.body && c.h.get('x-ingest-token') === 'device-token' && c.h.get('content-profile') === 'meganet');
}
{
  const w = world('auto', { host: down });
  w.env.PHOTOS.put = async () => { throw new Error('R2 away'); };
  check('outage: no journal, no 200', (await w.go('rest/v1/rpc/ingest_http', INGEST)).status === 502);
  for (const [name, sb] of [['is away', down], ['refuses the token', () => status(401)], ['refuses the batch', () => status(400)]]) {
    const v = world('auto', { host: down, sb });
    const r = await v.go('rest/v1/rpc/ingest_http', INGEST);
    check(`outage: when the standby ${name} the device keeps everything`, r.status === 502 && !v.env.PHOTOS.m.size, r.status);
  }
}
{
  const w = world('auto', { host: down });
  for (let i = 0; i < 3; i++) await w.go('rest/v1/rpc/ingest_http', { ...INGEST, body: `{"n":${i}}` });
  w.env.PHOTOS.m.set(`${JOURNAL}0-broken`, new Uint8Array(40));
  up = c => c.body === '{"n":1}' ? status(400) : ok();
  const out = await replayJournal(w.env, { upstream: HOST });
  const left = [...w.env.PHOTOS.m.keys()];
  check('replay: one the database refuses is set aside, one that cannot be read stays', out.replayed === 2 && out.refused === 1 && out.unreadable === 1 && left.filter(k => k.startsWith(REFUSED)).length === 1 && left.includes(`${JOURNAL}0-broken`), JSON.stringify(out));
}

// The standby's own reading: the backup and the archive, never a write.
{
  const w = world('drill', { host: () => status(401) });
  w.env.ARCHIVE = bucket();
  w.env.PHOTOS.m.set('_meganet/backup/db/2026-12-22/manifest.json', new Uint8Array([123, 125]));
  w.env.ARCHIVE.m.set('reading/2026/12/20.v1.ndjson.gz', new Uint8Array([1]));
  const ask = (f, path, env, key = KEY, method = 'GET') => f(new Request(`https://floodwarning.net${path}`, { method, headers: { Authorization: `Bearer ${key}` }, body: method === 'PUT' ? 'x' : undefined }), env);
  const b = '/api/backup/db/2026-12-22/manifest.json', a = '/api/archive/reading/2026/12/20.v1.ndjson.gz';
  check('the standby reads the backup and the archive with its key', (await ask(handleBackup, b, w.env)).status === 200 && (await ask(handleArchive, a, w.env)).status === 200);
  check('it cannot write either', (await ask(handleBackup, b, w.env, KEY, 'PUT')).status === 401 && (await ask(handleArchive, a, w.env, KEY, 'PUT')).status === 401);
  const bare = { PHOTOS: w.env.PHOTOS, ARCHIVE: w.env.ARCHIVE };
  check('with no standby set, or a wrong key, neither opens', (await ask(handleBackup, b, bare)).status === 401 && (await ask(handleArchive, a, bare)).status === 401
    && (await ask(handleBackup, b, w.env, 'z'.repeat(40))).status === 401);
}

const bad = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? '  ok ' : ' BAD '} ${r.what}${r.detail && !r.ok ? ` — ${r.detail}` : ''}`);
console.log(`\n${results.length - bad.length} of ${results.length} ok`);
process.exit(bad.length ? 1 : 0);
