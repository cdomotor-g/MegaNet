// /api/term/* — a terminal on a base station, from the Base Stations tab.
//
// RPi ALERT 0.26 can open a terminal for Flood-Net's administrators, when its
// owner has turned remote.terminal on at the Pi itself (off as it comes, and
// Flood-Net cannot turn it on). What opens is the Pi's own login prompt: an
// account on the Pi and that account's own password are still needed, and the
// Pi writes every session down. docs/base-stations.md ("A terminal").
//
// The Pi never listens for Flood-Net, so the terminal is carried here, between
// two callers that each reach this site:
//
//   POST /api/term/open  {station}      an administrator (the page's own Supabase
//                                       session) asks for one: a session number,
//                                       a key for the Pi and a key for the page
//                                       are made, and the request terminal.open
//                                       {sid, key, by} is queued for the Pi with
//                                       admin_base_station_command() — asked as
//                                       that person, so the database decides
//                                       whether they may (0049, 0132)
//   GET  /api/term/view?sid=&key=        the page's WebSocket: keys and window
//                                       sizes in (JSON), the screen out (binary)
//   GET  /api/term/pi/in?sid=            the Pi, X-Term-Key: keys and sizes, waiting
//                                       up to 25 s for some
//   POST /api/term/pi/out?sid=[&end=1&why=]  the Pi: what its screen shows; end=1
//                                       when the session ended, and why
//
// One Durable Object per session (TerminalRelay, idFromName(sid)) holds the
// two keys and passes bytes between the two. It keeps nothing of what passes
// through it but the last 64 KB of screen, so a page that reconnects sees it;
// nothing is logged here — the Pi keeps the record. A session the Pi has not
// picked up in ten minutes (when the request expires), one whose page has been
// gone a minute, and any session after four hours, is over.

import { PUBLISHABLE_KEY, SUPABASE_REST_URL } from './api.js';

export const TERM_PREFIX = '/api/term';
export const ATTACH_MS = 10 * 60 * 1000;      // the request expires in the database after ten minutes too
export const VIEWER_GRACE_MS = 60 * 1000;     // a page that went away may come back within a minute
export const MAX_MS = 4 * 60 * 60 * 1000;
export const POLL_MS = 25 * 1000;
export const REPLAY_BYTES = 64 * 1024;
export const MAX_OUT_BYTES = 256 * 1024;      // one post from the Pi
export const MAX_EVENTS = 200;
const MAX_KEYS = 16 * 1024;                   // one message of keys from the page
const META = 'meta';

export function isTermPath(pathname) {
  return pathname === TERM_PREFIX || pathname.startsWith(TERM_PREFIX + '/');
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const SID = /^[0-9a-f]{32}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;

const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
function answer(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...NO_STORE } });
}
const refuse = (status, error) => answer(status, { ok: false, error });

function randomHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
}
export function randomKey() {
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(32))) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Compared in time that does not depend on where they differ.
export function sameKey(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length || !a.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ── Who is asking ────────────────────────────────────────────────────────────

async function rpc(fn, token, body) {
  return fetch(`${SUPABASE_REST_URL}/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`,
      'Content-Profile': 'meganet', 'Content-Type': 'application/json', Accept: 'application/json',
    },
    body: JSON.stringify(body || {}),
  });
}

// {email} for an administrator, {refusal} for anybody else. The database asks
// again when the request is queued (admin_require()), so this is for a clear
// answer, not the check that counts.
async function administrator(request, env, accessIdentity) {
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') || '');
  if (!m) return { refusal: refuse(401, 'Sign in to Flood-Net first: a terminal is for its administrators.') };
  let res;
  try { res = await rpc('whoami', m[1]); } catch (_) { return { refusal: refuse(503, 'The database did not answer — try again in a minute.') }; }
  if (res.status === 401 || res.status === 403) return { refusal: refuse(401, 'This page\'s Flood-Net session has ended — reload the page to sign in again.') };
  if (!res.ok) return { refusal: refuse(503, 'The database did not answer — try again in a minute.') };
  let who = null;
  try { who = await res.json(); } catch (_) { /* below */ }
  if (!isObj(who) || who.signed_in !== true) return { refusal: refuse(401, 'Sign in to Flood-Net first: a terminal is for its administrators.') };
  if (who.is_admin !== true) return { refusal: refuse(403, 'A terminal on a base station is for Flood-Net\'s administrators.') };
  // Where Cloudflare Access let this request in, it must be the same person.
  if (accessIdentity) {
    const door = await accessIdentity(request, env);
    if (door && door.claims && String(door.claims.email || '').toLowerCase() !== String(who.email || '').toLowerCase()) {
      return { refusal: refuse(403, `This page is signed in to Flood-Net as ${who.email}, but Cloudflare Access let in ${door.claims.email}. Sign out and reload, so the two agree.`) };
    }
  }
  return { email: String(who.email || ''), token: m[1] };
}

// ── The routes ───────────────────────────────────────────────────────────────

function relayOf(env, sid) {
  const ns = env.TERMINAL_RELAY;
  return ns.get(ns.idFromName(sid));
}

async function open(request, env, accessIdentity) {
  if (request.method !== 'POST') return refuse(405, 'POST {station}');
  if (!env.TERMINAL_RELAY) return refuse(503, 'The terminal relay is not set up on this site.');
  let body = {};
  try { body = await request.json(); } catch (_) { /* below */ }
  const station = Number(isObj(body) ? body.station : NaN);
  if (!Number.isSafeInteger(station) || station <= 0) return refuse(400, 'station: the base station\'s ingest token id');
  const who = await administrator(request, env, accessIdentity);
  if (who.refusal) return who.refusal;

  const sid = randomHex(16), piKey = randomKey(), viewerKey = randomKey();
  const relay = relayOf(env, sid);
  const init = await relay.fetch('https://relay/init', { method: 'POST', body: JSON.stringify({ piKey, viewerKey, station, by: who.email }) });
  if (!init.ok) return refuse(503, 'The terminal relay did not answer — try again in a minute.');

  let res, out = null;
  try {
    res = await rpc('admin_base_station_command', who.token, { p_id: station, p_verb: 'terminal.open', p_args: { sid, key: piKey, by: who.email.slice(0, 200) } });
    try { out = await res.json(); } catch (_) { /* below */ }
  } catch (_) { res = { ok: false, status: 503 }; }
  if (!res.ok) {
    await relay.fetch('https://relay/drop', { method: 'POST' }).catch(() => {});
    const msg = isObj(out) && out.message ? out.message : 'The request could not be queued.';
    return refuse(res.status === 401 ? 401 : res.status >= 500 ? 503 : 400, msg);
  }
  return answer(200, { ok: true, sid, key: viewerKey, request: isObj(out) ? out.id : null, attach_s: ATTACH_MS / 1000 });
}

export async function handleTerminal(request, env, ctx, accessIdentity) {
  const url = new URL(request.url);
  const p = url.pathname;
  if (p === TERM_PREFIX + '/open') return open(request, env, accessIdentity);
  if (!env.TERMINAL_RELAY) return refuse(503, 'The terminal relay is not set up on this site.');
  const sid = url.searchParams.get('sid') || '';
  if (!SID.test(sid)) return refuse(404, 'no such terminal');
  if (p === TERM_PREFIX + '/view') {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return refuse(426, 'a WebSocket');
    return relayOf(env, sid).fetch(`https://relay/view?key=${encodeURIComponent(url.searchParams.get('key') || '')}`, request);
  }
  if (p === TERM_PREFIX + '/pi/in' || p === TERM_PREFIX + '/pi/out') {
    const q = new URL('https://relay/' + p.slice(TERM_PREFIX.length + 4));
    for (const k of ['end', 'why']) if (url.searchParams.has(k)) q.searchParams.set(k, url.searchParams.get(k));
    let body;
    if (request.method === 'POST') {
      if (Number(request.headers.get('Content-Length') || 0) > MAX_OUT_BYTES) return refuse(413, 'too much at once');
      body = await request.arrayBuffer();
      if (body.byteLength > MAX_OUT_BYTES) return refuse(413, 'too much at once');
    }
    return relayOf(env, sid).fetch(q.toString(), {
      method: request.method, headers: { 'X-Term-Key': request.headers.get('X-Term-Key') || '' }, body,
    });
  }
  return refuse(404, 'not found');
}

// ── The relay ────────────────────────────────────────────────────────────────

export class TerminalRelay {
  constructor(state) {
    this.state = state;
    this.meta = null;
    this.viewers = new Set();
    this.queue = [];            // events for the Pi
    this.waiting = [];          // the Pi's poll, waiting for events
    this.screen = [];  this.screenBytes = 0;
    this.ready = state.blockConcurrencyWhile(async () => { this.meta = (await state.storage.get(META)) || null; });
  }

  async save() { await this.state.storage.put(META, this.meta); }

  // Why the session is over, or null while it is not.
  over(now) {
    const m = this.meta;
    if (!m) return 'no such terminal';
    if (m.closed) return m.closed;
    if (now - m.createdAt > MAX_MS) return 'open for four hours';
    if (!m.attachedAt && now - m.createdAt > ATTACH_MS) return 'the base station did not pick it up in ten minutes — is its terminal turned on, and is it checking in?';
    if (!this.viewers.size && m.viewerGoneAt && now - m.viewerGoneAt > VIEWER_GRACE_MS) return 'the page was closed';
    return null;
  }

  async close(why) {
    if (!this.meta || this.meta.closed) return;
    this.meta.closed = why;
    await this.save();
    this.toViewers(JSON.stringify({ t: 'end', why }));
    for (const w of this.viewers) { try { w.close(1000, 'ended'); } catch (_) {} }
    this.viewers.clear();
    this.wake();
    await this.state.storage.setAlarm(Date.now() + 10 * 60 * 1000);
  }

  toViewers(msg) { for (const w of this.viewers) { try { w.send(msg); } catch (_) {} } }
  wake() { const w = this.waiting; this.waiting = []; for (const f of w) f(); }

  async alarm() {
    if (this.meta && !this.meta.closed) {
      const why = this.over(Date.now());
      if (why) await this.close(why);      // which sets the alarm that forgets it
      else await this.state.storage.setAlarm(Date.now() + 60 * 1000);
      return;
    }
    await this.state.storage.deleteAll();
    this.meta = null;
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    const now = Date.now();
    switch (url.pathname) {
      case '/init': {
        if (this.meta) return refuse(409, 'taken');
        const b = await request.json();
        this.meta = { piKey: b.piKey, viewerKey: b.viewerKey, station: b.station, by: b.by, createdAt: now, attachedAt: null, viewerGoneAt: now, closed: null };
        await this.save();
        await this.state.storage.setAlarm(now + 60 * 1000);
        return answer(200, { ok: true });
      }
      case '/drop':
        await this.state.storage.deleteAll();
        this.meta = null;
        return answer(200, { ok: true });
      case '/view': return this.view(request, url, now);
      case '/in': return this.piIn(request, now);
      case '/out': return this.piOut(request, url, now);
    }
    return refuse(404, 'not found');
  }

  view(request, url, now) {
    if (!this.meta || !sameKey(url.searchParams.get('key'), this.meta.viewerKey)) return refuse(404, 'no such terminal');
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    const why = this.over(now);
    if (why) {
      server.send(JSON.stringify({ t: 'end', why }));
      server.close(1000, 'ended');
      return new Response(null, { status: 101, webSocket: client });
    }
    this.viewers.add(server);
    this.meta.viewerGoneAt = null;
    server.send(JSON.stringify({ t: 'state', attached: !!this.meta.attachedAt, by: this.meta.by, attach_s: Math.max(0, Math.round((this.meta.createdAt + ATTACH_MS - now) / 1000)) }));
    if (this.screenBytes) for (const b of this.screen) server.send(b);
    server.addEventListener('message', (ev) => this.fromViewer(ev.data));
    const gone = () => {
      if (!this.viewers.delete(server)) return;
      if (!this.viewers.size && this.meta && !this.meta.closed) { this.meta.viewerGoneAt = Date.now(); this.save(); }
    };
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    return new Response(null, { status: 101, webSocket: client });
  }

  fromViewer(data) {
    if (!this.meta || this.meta.closed || typeof data !== 'string' || data.length > MAX_KEYS * 2) return;
    let ev;
    try { ev = JSON.parse(data); } catch (_) { return; }
    if (!isObj(ev)) return;
    if (ev.t === 'd' && typeof ev.d === 'string' && ev.d.length <= MAX_KEYS * 2) this.queue.push({ t: 'd', d: ev.d });
    else if (ev.t === 'r' && Number.isInteger(ev.rows) && Number.isInteger(ev.cols)) {
      // Only the newest size matters.
      this.queue = this.queue.filter(e => e.t !== 'r');
      this.queue.push({ t: 'r', rows: ev.rows, cols: ev.cols });
    } else if (ev.t === 'close') { this.queue.push({ t: 'close' }); }
    else return;
    if (this.queue.length > MAX_EVENTS * 4) this.queue.splice(0, this.queue.length - MAX_EVENTS * 4);
    this.wake();
  }

  piAllowed(request) {
    return this.meta && sameKey(request.headers.get('X-Term-Key'), this.meta.piKey);
  }

  async piIn(request, now) {
    if (!this.piAllowed(request)) return refuse(404, 'no such terminal');
    if (this.meta.closed) return answer(200, { closed: true, why: this.meta.closed });
    if (!this.meta.attachedAt) {
      this.meta.attachedAt = now;
      await this.save();
      this.toViewers(JSON.stringify({ t: 'state', attached: true, by: this.meta.by }));
    }
    const why = this.over(now);
    if (why) { await this.close(why); return answer(200, { closed: true, why }); }
    if (!this.queue.length) {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, POLL_MS);
        this.waiting.push(() => { clearTimeout(t); resolve(); });
      });
    }
    if (this.meta && this.meta.closed) return answer(200, { closed: true, why: this.meta.closed });
    const events = this.queue.splice(0, MAX_EVENTS);
    if (events.some(e => e.t === 'close')) await this.close('closed on Flood-Net');
    return answer(200, { events });
  }

  async piOut(request, url, now) {
    if (!this.piAllowed(request)) return refuse(404, 'no such terminal');
    if (this.meta.closed && url.searchParams.get('end') !== '1') return refuse(410, 'over');
    const buf = new Uint8Array(await request.arrayBuffer());
    if (buf.length > MAX_OUT_BYTES) return refuse(413, 'too much at once');
    if (!this.meta.attachedAt) { this.meta.attachedAt = now; await this.save(); }
    if (buf.length) {
      this.screen.push(buf); this.screenBytes += buf.length;
      while (this.screenBytes > REPLAY_BYTES && this.screen.length > 1) this.screenBytes -= this.screen.shift().length;
      this.toViewers(buf);
    }
    if (url.searchParams.get('end') === '1') await this.close(String(url.searchParams.get('why') || 'closed on the base station').slice(0, 200));
    else { const why = this.over(now); if (why) { await this.close(why); return refuse(410, why); } }
    return answer(200, { ok: true });
  }
}
