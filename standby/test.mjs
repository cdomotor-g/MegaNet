#!/usr/bin/env node
// standby/test.mjs — an outage, rehearsed against a filled standby.
//
//   GATEWAY=http://127.0.0.1:8080 STANDBY_KEY=… INGEST_TOKEN=… node standby/test.mjs outage
//   …                                                         node standby/test.mjs after-refill
//
// The website's own Worker runs here, with the live host made unreachable and
// this standby behind it: the map must load, a device's reading must be taken,
// journalled, shown, and put into the database afterwards; nothing private may
// come out and nothing may be changed. Never touches the live database. Prints
// counts only: the repository's logs are public.

import worker from '../worker/index.js';
import { replayJournal, JOURNAL } from '../worker/standby.js';

const { GATEWAY = 'http://127.0.0.1:8080', STANDBY_KEY, INGEST_TOKEN } = process.env;
const HOST = 'https://jjprlritvhdqpvphfrnu.supabase.co';
const real = globalThis.fetch, hostHeard = [];
let host = () => { throw new TypeError('the host is down (rehearsal)'); };
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith(HOST)) return real(url, init);
  hostHeard.push(init); return host(url, init);
};

const kept = new Map();
const env = { STANDBY_URL: GATEWAY, STANDBY_KEY, STANDBY_MODE: 'auto', PHOTOS: {
  async put(k, v) { kept.set(k, new Uint8Array(v)); return { key: k }; }, async delete(k) { kept.delete(k); },
  async get(k) { return kept.has(k) ? { arrayBuffer: async () => kept.get(k).slice().buffer } : null; },
  async list({ prefix }) { return { objects: [...kept.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) }; } } };
const M = { 'Accept-Profile': 'meganet', 'Content-Profile': 'meganet', 'Content-Type': 'application/json' };
async function site(path, { method = 'GET', headers = {}, body } = {}) {
  const t = Date.now();
  const res = await worker.fetch(new Request(`https://floodwarning.net/api/db/${path}`, { method, headers: { ...M, ...headers }, body }), env, { waitUntil() {} });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch (_) { /* not JSON */ }
  return { status: res.status, json, size: text.length, ms: Date.now() - t, standby: res.headers.get('X-FloodNet-Standby') === '1' };
}
const box = (path, headers = {}, init = {}) => real(`${GATEWAY}/rest/v1/${path}`, { ...init, headers: { ...M, 'X-Standby-Key': STANDBY_KEY, ...headers } });

let bad = 0;
const check = (what, ok, detail = '') => { if (!ok) bad += 1; console.log(`${ok ? '  ok ' : ' BAD '} ${what}${detail !== '' ? ` — ${detail}` : ''}`); };

// One reading at an address no station has, at a time that is this run's own.
const PROBE_ID = 65001;
const mine = async at => (await site(`rest/v1/reading?select=reading_ts&alert_id=eq.${PROBE_ID}${at ? `&reading_ts=eq.${encodeURIComponent(at)}` : ''}`)).json;

// Its database is made by the first fill, so until then PostgREST stops and is
// started again, at most a minute apart; a refill swaps it for seconds.
const t0 = Date.now(); let up = false;
while (!up && Date.now() - t0 < 100_000) {
  up = await box('station?select=id&limit=1').then(r => r.status === 200, () => false);
  if (!up) await new Promise(r => setTimeout(r, 2000));
}
check('the standby answers', up, `after ${Math.round((Date.now() - t0) / 1000)} s`);

if (process.argv[2] === 'after-refill') {
  const rows = await mine();
  check('a reading the standby took itself is still there after a refill', Array.isArray(rows) && rows.length >= 1, rows && rows.length);
} else {
  check('the door is shut without the key', (await real(`${GATEWAY}/rest/v1/station?limit=1`)).status === 401
    && (await box('station?limit=1', { 'X-Standby-Key': 'x'.repeat(64) })).status === 401);
  check('and has nothing else behind it', (await real(`${GATEWAY}/`, { headers: { 'X-Standby-Key': STANDBY_KEY } })).status === 404);

  const doc = await site('rest/v1/rpc/stations_doc');
  const n = doc.json && (Array.isArray(doc.json) ? doc.json.length : Math.max(0, ...Object.values(doc.json).filter(v => v && typeof v === 'object').map(v => Object.keys(v).length)));
  check('the map\'s station list loads', doc.status === 200 && doc.standby && n > 1000, `${doc.status}, ${n} in the longest list, ${(doc.size / 1048576).toFixed(1)} MB, ${doc.ms} ms`);
  const st = await site('rest/v1/station?select=id&limit=5');
  check('stations can be asked for', st.status === 200 && st.json.length === 5, `${st.status}, ${st.ms} ms`);
  const rd = await site('rest/v1/reading?select=reading_ts&order=reading_ts.desc&limit=100');
  check('readings can be asked for', rd.status === 200 && rd.json.length === 100, `${rd.status}, ${rd.ms} ms`);
  const signed = await site('rest/v1/station?select=id&limit=1', { headers: { Authorization: 'Bearer not.a.token', apikey: 'x' } });
  check('a signed-in person still sees the map', signed.status === 200, signed.status);

  const at = new Date().toISOString();
  const post = { method: 'POST', headers: { 'X-Ingest-Token': INGEST_TOKEN }, body: JSON.stringify({ payload: { readings: [{ alert_id: PROBE_ID, reading_ts: at, value_raw: 7 }] } }) };
  const took = await site('rest/v1/rpc/ingest_http', post);
  check('a device\'s reading is taken', took.status === 200 && took.standby && took.json.accepted === 1, `${took.status} ${JSON.stringify(took.json).slice(0, 120)}`);
  check('and kept for the database in the journal', [...kept.keys()].filter(k => k.startsWith(JOURNAL)).length === 1);
  check('and shown', ((await mine(at)) || []).length === 1);
  const twice = await site('rest/v1/rpc/ingest_http', post);
  check('sent twice, it is one reading', twice.status === 200 && twice.json.accepted === 0 && (await mine(at)).length === 1);
  const forged = await site('rest/v1/rpc/ingest_http', { ...post, headers: { 'X-Ingest-Token': 'mgn_wrong' } });
  check('an unknown device is refused with the host\'s error, so it keeps its readings', forged.status === 502, forged.status);

  for (const t of ['inspection', 'ingest_token', 'field_photo', 'archive_day', 'reception', 'base_station']) {
    const r = await box(`${t}?limit=1`); const j = await r.json().catch(() => null);
    check(`nothing private comes out: ${t}`, (r.status >= 400 && r.status < 500) || (Array.isArray(j) && !j.length), r.status);
  }
  const edits = [['station?id=eq.none', 'PATCH', '{"name":"x"}'], ['reading?alert_id=eq.0', 'DELETE'], ['station', 'POST', '{}'], ['rpc/save_station', 'POST', '{}'], ['rpc/roll_up', 'POST', '{}'], ['rpc/retain', 'POST', '{}']];
  for (const [path, method, body] of edits) {
    const r = await box(path, {}, { method, body });
    check(`nothing can be changed: ${method} ${path.split('?')[0]}`, r.status >= 400 && r.status < 500, r.status);
  }

  host = (_u, init) => new Response('{"accepted":1}', { status: 200 }); hostHeard.length = 0;
  const out = await replayJournal(env, { upstream: HOST });
  check('the host back, the journal goes into the database', out.replayed === 2 && !kept.size && hostHeard.every(i => i.headers['X-Ingest-Token'] === INGEST_TOKEN), JSON.stringify(out));
}
console.log(bad ? `\n${bad} BAD` : '\nall ok');
process.exit(bad ? 1 : 0);
