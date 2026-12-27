// The database's cold backup (/api/backup/*): a weekly pg_dump of everything in
// the meganet schema that the data archive (worker/archive.js) does not already
// keep — station records, inspections, accounts' settings, rollups, health —
// written by .github/workflows/backup-r2.yml (tools/backup/backup-db.sh).
//
// The bytes live in the PHOTOS R2 bucket under _meganet/backup/, not in
// meganet-archive, on purpose: meganet-photos was created with an Oceania
// location (OC), meganet-archive in Eastern North America (ENAM), and a dump
// holds the inspection records' site codes. R2 cannot move a bucket, and a new
// one made by the connector would land wherever the connector runs.
//
//   PUT  /api/backup/db/<yyyy-mm-dd>/<file>   the secret key only, create-only
//   GET  (same path)                          the secret key, or the standby's (worker/standby.js)
//   HEAD (same path)                          the same
//   GET  /api/backup/db/                      the same: the dates held, newest first
//
//   <file> is meganet.dump.partNN (NN 01..99) or manifest.json.
//
// Nothing is ever overwritten or deleted here, so a stolen secret key can add a
// backup but cannot take one away. No editor may read one: a dump is the whole
// database, and nobody needs it in a browser. The standby may, and only read:
// it fills itself from these, including while the project cannot be asked who
// anybody is.

import { whoIs } from './photos.js';
import { isStandby } from './standby.js';

const PREFIX = '/api/backup/';
const KEY_PREFIX = '_meganet/backup/';
// Workers take a request body up to 100 MB; the writer cuts the dump into
// 64 MiB parts, so this is the ceiling with room.
export const MAX_BYTES = 90 * 1048576;
const PATH_RE = /^db\/(\d{4})-(\d{2})-(\d{2})\/(meganet\.dump\.part(?:0[1-9]|[1-9]\d)|manifest\.json)$/;

export function isBackupPath(pathname) {
  return pathname.startsWith(PREFIX);
}

// The R2 key for a path, or null if this route has no such object.
export function backupKey(pathname) {
  if (!pathname.startsWith(PREFIX)) return null;
  let rest;
  try { rest = decodeURIComponent(pathname.slice(PREFIX.length)); } catch (_) { return null; }
  const m = PATH_RE.exec(rest);
  if (!m) return null;
  const [, y, mo, d] = m;
  const day = new Date(Date.UTC(+y, +mo - 1, +d));
  if (day.getUTCFullYear() !== +y || day.getUTCMonth() !== +mo - 1 || day.getUTCDate() !== +d) return null;
  return KEY_PREFIX + rest;
}

function json(body, status) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

async function put(request, env, key) {
  const len = Number(request.headers.get('Content-Length'));
  if (!Number.isFinite(len) || len <= 0) return json({ error: 'a Content-Length is needed' }, 411);
  if (len > MAX_BYTES) return json({ error: `over the ${MAX_BYTES / 1048576} MB limit for one part` }, 413);
  const sha = (request.headers.get('X-Backup-Sha256') || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) return json({ error: 'X-Backup-Sha256: the object\'s SHA-256, in hex' }, 400);
  if (await env.PHOTOS.head(key)) return json({ error: 'that file of that backup is already kept', statusCode: '409' }, 409);
  const obj = await env.PHOTOS.put(key, request.body, {
    httpMetadata: { contentType: key.endsWith('.json') ? 'application/json' : 'application/octet-stream' },
    customMetadata: { sha256: sha },
    sha256: sha,
  });
  if (!obj || obj.size !== len) {
    if (obj) await env.PHOTOS.delete(key);
    return json({ error: 'the upload was cut short — send it again' }, 400);
  }
  return json({ key: key.slice(KEY_PREFIX.length), size: obj.size, sha256: sha }, 201);
}

async function get(request, env, key) {
  const obj = request.method === 'HEAD' ? await env.PHOTOS.head(key) : await env.PHOTOS.get(key);
  if (!obj) return json({ error: 'not kept' }, 404);
  const headers = new Headers({
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(obj.size),
    'Content-Disposition': `attachment; filename="floodnet-backup-${key.slice(KEY_PREFIX.length).replace(/\//g, '-')}"`,
    'Cache-Control': 'private, no-store',
    'X-Backup-Sha256': (obj.customMetadata && obj.customMetadata.sha256) || '',
  });
  return new Response(request.method === 'HEAD' ? null : obj.body, { status: 200, headers });
}

async function dates(env) {
  const seen = new Set();
  let cursor;
  do {
    const page = await env.PHOTOS.list({ prefix: KEY_PREFIX + 'db/', cursor, limit: 1000 });
    for (const o of page.objects) {
      const m = /^_meganet\/backup\/db\/(\d{4}-\d{2}-\d{2})\/manifest\.json$/.exec(o.key);
      if (m) seen.add(m[1]);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return json({ dates: [...seen].sort().reverse() }, 200);
}

export async function handleBackup(request, env) {
  const url = new URL(request.url);
  if (!env.PHOTOS) return json({ error: 'the backup bucket is not bound', unbound: true }, 503);
  const reading = request.method === 'GET' || request.method === 'HEAD';
  if (!(reading && await isStandby(request, env)) && (await whoIs(request)) !== 'service') return json({ error: 'the backup is for the project\'s secret key only' }, 401);
  try {
    if (url.pathname === PREFIX + 'db/' && request.method === 'GET') return await dates(env);
    const key = backupKey(url.pathname);
    if (!key) return json({ error: 'no such backup file' }, 404);
    switch (request.method) {
      case 'PUT': return await put(request, env, key);
      case 'GET': case 'HEAD': return await get(request, env, key);
      default: return json({ error: 'GET, HEAD or PUT' }, 405);
    }
  } catch (e) {
    return json({ error: String((e && e.message) || e) }, 500);
  }
}
