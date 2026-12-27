// The standby: what this Worker does when the database's host is down
// (docs/standby.md). Off unless three secrets are set, and then only as far as
// STANDBY_MODE says — with none set, /api/db/* behaves exactly as it did.
//
//   STANDBY_URL    https://… — the standby's gateway (standby/), up to but not including /rest/v1
//   STANDBY_KEY    what the gateway asks for; also what the standby reads the
//                  weekly backup and the archive with (worker/backup.js, archive.js)
//   STANDBY_MODE   off (or unset) | drill | auto
//
// drill  Everything a device posts is copied to the standby after the database
//        has taken it. Nobody is ever answered by the standby except a request
//        carrying the key itself (X-Standby-Drill), which is how it is tested.
// auto   The same, and when the database's host is down:
//        - reads are answered by the standby, marked X-FloodNet-Standby. It holds
//          what the public may read and no accounts, so a request is asked there
//          as nobody: no token of anyone's is ever sent to it;
//        - what devices post is stored on the standby AND written to a journal in
//          R2 (Oceania), and only then is the device told 200. A device deletes
//          what it is told was taken, so without both it is given the host's own
//          error and keeps everything, as before. When the host is back,
//          replayJournal() (every minute) puts the journal into the database, whose
//          own duplicate rule makes a second copy harmless;
//        - edits, sign-in, files and the live room are not carried: they get the
//          host's own error, as before. Nothing is ever edited on the standby.
//
// "Down" is not one failed request. The first failure is checked with a small
// question of its own; only if that fails too is the host down, for this isolate,
// for HOLD_MS, and then it is asked again.

const REST = '/rest/v1/';
export const JOURNAL = '_meganet/standby/journal/';
export const REFUSED = '_meganet/standby/refused/';
const HOLD_MS = 20_000;
const READ_WAIT_MS = 12_000;     // the database's own limit on a read is 8 s
const PROBE_WAIT_MS = 5_000;
const MAX_BODY = 8 * 1048576;
const REPLAY_BATCH = 30;

// What a device posts. The first two carry readings and are journalled; the
// last only says "still here", and the next one replaces it.
const JOURNALLED = new Set(['ingest_http', 'report_receptions']);
const DEVICE = new Set([...JOURNALLED, 'report_ingest_point']);
// Functions anybody may call that write. Never sent to the standby: what they
// wrote there would be lost at its next weekly refill.
const NEVER = new Set(['mqtt_status', 'mqtt_seen', 'bridge_heartbeat', 'base_station_checkin', 'base_station_keys',
                       'log_visit', 'request_ingest_token', 'withdraw_ingest_token_request']);

const state = { downUntil: 0 };
export function _reset() { state.downUntil = 0; }

export function standbyConfig(env) {
  const url = String((env && env.STANDBY_URL) || '').trim().replace(/\/+$/, '');
  const key = String((env && env.STANDBY_KEY) || '').trim();
  const mode = String((env && env.STANDBY_MODE) || '').trim().toLowerCase();
  if (!key || key.length < 32 || !/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:|$))/.test(url)) return null;
  return { url, key, mode: mode === 'drill' || mode === 'auto' ? mode : 'off' };
}

// Whether a request carries the standby's key as its bearer token: the standby
// itself, reading the backup and the archive to fill itself. Compared as hashes,
// so how much of a guess was right does not show in the time it takes.
export async function isStandby(request, env) {
  const cfg = standbyConfig(env);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') || '');
  return !!(cfg && m && await same(m[1], cfg.key));
}

async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}
async function same(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// The host's own errors, as opposed to the database's answers: the hop failed
// (502), PostgREST or the host could not reach the database (503, 504),
// Cloudflare could not reach the host (52x), the project is paused (540).
export const isDown = status => status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 530) || status === 540;

async function limited(ms, ask) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try { return await ask(stop.signal); } finally { clearTimeout(timer); }
}

async function hostDown(probe) {
  try {
    const res = await limited(PROBE_WAIT_MS, signal => fetch(probe.url, { headers: probe.headers, signal, redirect: 'manual' }));
    return isDown(res.status);
  } catch (_) { return true; }
}

// The same question, put to the standby as nobody.
const PASS = ['accept', 'accept-profile', 'content-profile', 'content-type', 'prefer', 'range', 'x-ingest-token'];
function askStandby(cfg, { method, rest, headers, body }) {
  const h = new Headers();
  for (const name of PASS) { const v = headers.get(name); if (v !== null) h.set(name, v); }
  h.set('X-Standby-Key', cfg.key);
  return limited(READ_WAIT_MS, signal => fetch(`${cfg.url}${REST}${rest}`,
    { method, headers: h, body: method === 'GET' || method === 'HEAD' ? undefined : body, redirect: 'manual', signal }));
}

const ANSWER = ['content-type', 'content-range', 'content-location', 'range-unit', 'preference-applied'];
function fromStandby(res) {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
                                'Content-Security-Policy': "default-src 'none'; sandbox", 'X-FloodNet-Standby': '1' });
  for (const name of ANSWER) { const v = res.headers.get(name); if (v !== null) headers.set(name, v); }
  return new Response(res.body, { status: res.status, headers });
}

// ── The journal ──────────────────────────────────────────────────────────────

async function journalKey(cfg) {
  return crypto.subtle.importKey('raw', await digest(`floodnet-standby-journal|${cfg.key}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function writeJournal(env, cfg, entry, now) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const text = new TextEncoder().encode(JSON.stringify(entry));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await journalKey(cfg), text));
  const bytes = new Uint8Array(12 + sealed.length);
  bytes.set(iv); bytes.set(sealed, 12);
  const name = `${new Date(now).toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID()}`;
  const obj = await env.PHOTOS.put(JOURNAL + name, bytes);
  if (!obj) throw new Error('the journal was not written');
}
async function readJournal(cfg, bytes) {
  const all = new Uint8Array(bytes);
  const open = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, await journalKey(cfg), all.slice(12));
  return JSON.parse(new TextDecoder().decode(open));
}

// Every minute (index.js scheduled()): once the host answers again, what was
// journalled goes into the database, oldest first. An entry leaves the journal
// only when the database has taken it; one it refuses outright is set aside
// under REFUSED rather than retried for ever or thrown away.
export async function replayJournal(env, { upstream, headers = {} } = {}) {
  const cfg = standbyConfig(env), out = { waiting: 0, replayed: 0, refused: 0, unreadable: 0 };
  if (!cfg || !env.PHOTOS) return out;
  const page = await env.PHOTOS.list({ prefix: JOURNAL, limit: 1000 });
  out.waiting = page.objects.length;
  if (!out.waiting) return out;
  for (const { key } of page.objects) {
    if (out.replayed + out.refused >= REPLAY_BATCH) break;
    const obj = await env.PHOTOS.get(key);
    if (!obj) continue;
    const bytes = await obj.arrayBuffer();
    let entry;
    try { entry = await readJournal(cfg, bytes); } catch (_) { out.unreadable += 1; continue; }
    let res;
    try {
      res = await limited(READ_WAIT_MS, signal => fetch(`${upstream}${REST}rpc/${entry.fn}`, {
        method: 'POST', body: entry.body, signal, redirect: 'manual',
        headers: { ...headers, 'Content-Type': 'application/json', 'Content-Profile': 'meganet', 'X-Ingest-Token': entry.token } }));
    } catch (_) { break; }
    if (res.ok) {
      await env.PHOTOS.delete(key);
      out.replayed += 1;
    } else if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
      await env.PHOTOS.put(REFUSED + key.slice(JOURNAL.length), bytes);
      await env.PHOTOS.delete(key);
      out.refused += 1;
    } else break;
  }
  return out;
}

// ── A request to /api/db/ ────────────────────────────────────────────────────

// `direct` is the proxy as it always was: direct(request) → Response.
// `probe` is the small question that settles whether the host is down.
export async function withStandby(request, target, env, ctx, { direct, probe, now = Date.now }) {
  const cfg = standbyConfig(env);
  if (!cfg || cfg.mode === 'off') return direct(request);
  const at = target.indexOf(REST);
  if (at < 0 || (request.headers.get('upgrade') || '').toLowerCase() === 'websocket') return direct(request);
  const rest = target.slice(at + REST.length);
  const fn = (/^rpc\/([a-z0-9_]+)(?:\?|$)/.exec(rest) || [])[1] || null;
  const { method, headers } = request;
  const device = method === 'POST' && DEVICE.has(fn) && !!headers.get('x-ingest-token');
  const read = method === 'GET' || method === 'HEAD' ? !NEVER.has(fn) && !DEVICE.has(fn)
                                                      : method === 'POST' && !!fn && !NEVER.has(fn) && !DEVICE.has(fn);
  if (!device && !read) return direct(request);

  let body;
  if (method === 'POST') {
    if (Number(headers.get('content-length')) > MAX_BODY) return direct(request);
    body = await request.arrayBuffer();
    if (body.byteLength > MAX_BODY) return direct(new Request(request.url, { method, headers, body }));
  }
  const again = signal => new Request(request.url, { method, headers, body, signal });
  const ask = { method, rest, headers, body };

  const drill = headers.get('x-standby-drill');
  if (read && drill && await same(drill, cfg.key)) {
    try { return fromStandby(await askStandby(cfg, ask)); }
    catch (err) { return new Response(JSON.stringify({ error: `standby unreachable: ${err.message}` }), { status: 502, headers: { 'Content-Type': 'application/json' } }); }
  }

  // The host first, unless it was down a moment ago.
  let res = null;
  if (cfg.mode !== 'auto') {
    res = await direct(again());
  } else if (now() >= state.downUntil) {
    try { res = await limited(READ_WAIT_MS, signal => direct(again(signal), signal)); } catch (_) { res = null; }
    if (res && !isDown(res.status)) state.downUntil = 0;
    else if (await hostDown(probe)) state.downUntil = now() + HOLD_MS;
    else return res || hostError();
  }

  if (res && !isDown(res.status)) {
    if (device && res.ok) {
      const copy = askStandby(cfg, ask).then(r => r.body && r.body.cancel(), () => {});
      if (ctx && ctx.waitUntil) ctx.waitUntil(copy);
    }
    return res;
  }
  if (cfg.mode !== 'auto') return res;

  // The host is down.
  try {
    const answer = await askStandby(cfg, ask);
    // Only a real answer. A refusal (a pane that needs a sign-in, an ingest token
    // newer than the standby's copy) is not the standby's to give: a device told
    // 400 or 401 would throw its readings away or stop sending.
    if (!answer.ok) return res || hostError();
    if (device && JOURNALLED.has(fn)) {
      const text = await answer.text();
      await writeJournal(env, cfg, { fn, token: headers.get('x-ingest-token'), body: new TextDecoder().decode(body) }, now());
      return fromStandby(new Response(text, { status: answer.status, headers: answer.headers }));
    }
    return fromStandby(answer);
  } catch (_) {
    return res || hostError();
  }
}

function hostError() {
  return new Response(JSON.stringify({ error: 'datastore unreachable: its host is not answering' }),
    { status: 502, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
