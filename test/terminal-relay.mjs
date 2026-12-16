// A terminal on a base station: the route and the relay (worker/terminal.js),
// offline. What matters is what fails in silence:
//
//   * who may open one: a signed-in administrator, by the database's word
//     (whoami), and the same person Cloudflare Access let in where it did;
//     the request is queued with that person's own session, never a key;
//   * that the Pi and the page each need their own key, and a wrong one, an
//     unknown session or an ended one is refused in the codes the Pi's relay
//     reads as "over" (404, 403, 410);
//   * that what the page types reaches the Pi in the shape RPi ALERT 0.26
//     reads ({events: [{t: 'd', d: base64} | {t: 'r', rows, cols} | {t: 'close'}]}),
//     and the Pi's screen and its end reach the page;
//   * that a session the Pi never picks up, or whose page went away, ends.
//
// The database is a stand-in on fetch; the Durable Object is the real class
// over a Map.

import assert from 'node:assert/strict';
import { handleTerminal, isTermPath, TerminalRelay, sameKey, randomKey, ATTACH_MS, VIEWER_GRACE_MS } from '../worker/terminal.js';

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; console.log('  ✓ ' + msg); };

// ── a Durable Object namespace over the real class ─────────────────────────
function storage() {
  const m = new Map(); let alarm = null;
  return {
    get: async k => m.get(k), put: async (k, v) => { m.set(k, structuredClone(v)); },
    deleteAll: async () => m.clear(), setAlarm: async t => { alarm = t; }, _alarm: () => alarm, _m: m,
  };
}
function namespace() {
  const objs = new Map();
  return {
    objs,
    idFromName: name => name,
    get(id) {
      if (!objs.has(id)) {
        const st = storage();
        objs.set(id, new TerminalRelay({ storage: st, blockConcurrencyWhile: f => f() }));
      }
      const o = objs.get(id);
      return { fetch: (u, init) => o.fetch(u instanceof Request ? u : new Request(u, init)) };
    },
  };
}

// ── the database, on fetch ─────────────────────────────────────────────────
const people = {
  'tok-admin': { signed_in: true, email: 'admin@example.com', is_admin: true },
  'tok-editor': { signed_in: true, email: 'editor@example.com', is_admin: false },
};
const queued = [];
let rpcFails = false;
globalThis.fetch = async (url, init) => {
  const u = String(url), tok = ((init.headers || {}).Authorization || '').replace('Bearer ', '');
  assert.ok(!/service_role|sb_secret/.test(JSON.stringify(init.headers)), 'only the publishable key goes upstream');
  if (u.endsWith('/rpc/whoami')) return new Response(JSON.stringify(people[tok] || { signed_in: false }), { status: 200 });
  if (u.endsWith('/rpc/admin_base_station_command')) {
    if (!people[tok] || !people[tok].is_admin) return new Response(JSON.stringify({ message: 'administrators only' }), { status: 403 });
    if (rpcFails) return new Response(JSON.stringify({ message: 'that station is not managed' }), { status: 400 });
    queued.push({ tok, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ id: queued.length }), { status: 200 });
  }
  throw new Error('unexpected fetch ' + u);
};

const env = { TERMINAL_RELAY: namespace() };
const site = 'https://floodwarning.net';
const open = (tok, station, access) => handleTerminal(new Request(site + '/api/term/open', {
  method: 'POST', headers: tok ? { Authorization: 'Bearer ' + tok } : {}, body: JSON.stringify({ station }) }), env, {}, access);
const piIn = (sid, key) => handleTerminal(new Request(`${site}/api/term/pi/in?sid=${sid}`, { headers: { 'X-Term-Key': key } }), env, {});
const piOut = (sid, key, bytes, q = '') => handleTerminal(new Request(`${site}/api/term/pi/out?sid=${sid}${q}`, {
  method: 'POST', headers: { 'X-Term-Key': key, 'Content-Type': 'application/octet-stream' }, body: bytes }), env, {});

console.log('paths');
ok(isTermPath('/api/term/open') && isTermPath('/api/term/pi/in') && !isTermPath('/api/terminal') && !isTermPath('/api/termx'), 'only /api/term and below');
ok(sameKey('abc', 'abc') && !sameKey('abc', 'abd') && !sameKey('', '') && !sameKey('ab', 'abc'), 'keys compare whole and never empty');
ok(/^[A-Za-z0-9_-]{43}$/.test(randomKey()), 'a key is 43 characters of base64url, as the Pi checks');

console.log('who may open one');
for (const [tok, code, what] of [[null, 401, 'signed out'], ['tok-nobody', 401, 'a session the database does not know'], ['tok-editor', 403, 'an editor']]) {
  const r = await open(tok, 7);
  ok(r.status === code, what + ' — ' + code);
}
ok(queued.length === 0, 'nothing was queued for any of them');
ok((await open('tok-admin', 'x')).status === 400, 'a station that is not a number — 400');
const other = async () => ({ claims: { email: 'someone-else@example.com' } });
ok((await open('tok-admin', 7, other)).status === 403 && queued.length === 0, 'an administrator whose Access identity is somebody else — 403');
rpcFails = true;
const refused = await open('tok-admin', 7);
ok(refused.status === 400 && (await refused.json()).error === 'that station is not managed', 'the database\'s refusal is passed on');
ok([...env.TERMINAL_RELAY.objs.values()].every(o => o.meta === null), 'and the session it made is dropped');
rpcFails = false;
const same = async () => ({ claims: { email: 'Admin@example.com' } });
const r = await open('tok-admin', 7, same);
const b = await r.json();
ok(r.status === 200 && /^[0-9a-f]{32}$/.test(b.sid) && /^[A-Za-z0-9_-]{43}$/.test(b.key), 'an administrator gets a session and a key for the page');
const q = queued.at(-1);
ok(q.tok === 'tok-admin' && q.body.p_id === 7 && q.body.p_verb === 'terminal.open', 'terminal.open is queued for the station as that administrator');
ok(q.body.p_args.sid === b.sid && /^[A-Za-z0-9_-]{43}$/.test(q.body.p_args.key) && q.body.p_args.key !== b.key && q.body.p_args.by === 'admin@example.com', 'the Pi gets the session, its own key (not the page\'s) and who asked');
ok(Object.keys(q.body.p_args).sort().join() === 'by,key,sid', 'and nothing else, as 0132 checks');
const sid = b.sid, piKey = q.body.p_args.key, viewerKey = b.key;

console.log('the Pi\'s side');
ok((await piIn(sid, viewerKey)).status === 404, 'the page\'s key does not work for the Pi');
ok((await piIn('0'.repeat(32), piKey)).status === 404, 'an unknown session — 404');
ok((await piIn('nothex', piKey)).status === 404, 'a malformed session — 404');
const relay = env.TERMINAL_RELAY.objs.get(sid);
// The page's keys, as the WebSocket would hand them over.
relay.fromViewer(JSON.stringify({ t: 'd', d: Buffer.from('ls\r').toString('base64') }));
relay.fromViewer(JSON.stringify({ t: 'r', rows: 24, cols: 80 }));
relay.fromViewer(JSON.stringify({ t: 'r', rows: 30, cols: 100 }));
relay.fromViewer('not json'); relay.fromViewer(JSON.stringify({ t: 'x' }));
let res = await piIn(sid, piKey);
let got = await res.json();
ok(res.status === 200 && relay.meta.attachedAt, 'the Pi picks it up with its key');
ok(got.events.length === 2 && Buffer.from(got.events[0].d, 'base64').toString() === 'ls\r', 'the keys arrive as base64, in order');
ok(got.events[1].t === 'r' && got.events[1].rows === 30 && got.events[1].cols === 100, 'only the newest window size, and nothing that was not an event');
// A poll waits for keys.
const waiting = piIn(sid, piKey);
await new Promise(r => setTimeout(r, 20));
relay.fromViewer(JSON.stringify({ t: 'd', d: Buffer.from('x').toString('base64') }));
got = await (await waiting).json();
ok(got.events.length === 1, 'a waiting poll is answered as soon as a key is typed');
const sent = [];
relay.viewers.add({ send: m => sent.push(m), close() {} });
ok((await piOut(sid, piKey, new TextEncoder().encode('login: '))).status === 200, 'the Pi sends its screen');
ok(sent.some(m => m instanceof Uint8Array && new TextDecoder().decode(m) === 'login: '), 'and the page receives it, as bytes');
ok(relay.screenBytes === 7, 'the last screenful is kept for a page that reconnects');
ok((await piOut(sid, viewerKey, new Uint8Array(1))).status === 404, 'the page\'s key cannot write the screen');
ok((await piOut(sid, piKey, new Uint8Array(300 * 1024))).status === 413, 'nor can one post be enormous');

console.log('the end');
relay.fromViewer(JSON.stringify({ t: 'close' }));
got = await (await piIn(sid, piKey)).json();
ok(got.events.some(e => e.t === 'close') && relay.meta.closed === 'closed on Flood-Net', 'Close on the page reaches the Pi and ends the session');
ok(sent.some(m => typeof m === 'string' && JSON.parse(m).t === 'end'), 'the page is told it ended');
ok((await (await piIn(sid, piKey)).json()).closed === true, 'a later poll says it is closed');
ok((await piOut(sid, piKey, new Uint8Array(1))).status === 410, 'more screen after the end — 410, which the Pi reads as over');
ok((await piOut(sid, piKey, new Uint8Array(0), '&end=1&why=logout')).status === 200, 'but the Pi\'s own end is still taken');

console.log('sessions that run out');
const r2 = await (await open('tok-admin', 8)).json();
const late = env.TERMINAL_RELAY.objs.get(r2.sid);
late.meta.createdAt -= ATTACH_MS + 1000;
await late.alarm();
ok(/did not pick it up/.test(late.meta.closed), 'one the Pi never picks up ends after ten minutes');
const r3 = await (await open('tok-admin', 9)).json();
const gone = env.TERMINAL_RELAY.objs.get(r3.sid);
gone.meta.viewerGoneAt = Date.now() - VIEWER_GRACE_MS - 1000;
await gone.alarm();
ok(gone.meta.closed === 'the page was closed', 'one whose page has been gone a minute ends');
await gone.alarm();
ok(gone.meta === null, 'and an ended session is forgotten at the next alarm');

console.log(`\nPASS — ${n} checks: only an administrator opens a terminal, each side needs its own key, and the bytes and the end reach the other side.`);
