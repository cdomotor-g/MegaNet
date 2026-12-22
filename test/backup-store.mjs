// The database's cold backup (worker/backup.js): offline, R2 a Map.
//
// What matters: only the secret key writes or reads (a dump is the whole
// database, site codes included); a file is written once and never
// overwritten; only the backup's own names are accepted, so nothing else under
// _meganet/ in the photos bucket can be reached through this door; and the
// dates list shows only backups that finished (have a manifest).
//
// Run:  npm run backupstore

import { createHash } from 'node:crypto';
import { handleBackup, backupKey, isBackupPath } from '../worker/backup.js';

const results = [];
const check = (what, ok, detail = '') => results.push({ ok: !!ok, what, detail });

function bucket() {
  const m = new Map();
  const meta = (k, v) => ({ key: k, size: v.bytes.length, customMetadata: v.customMetadata });
  return {
    m,
    async head(k) { const v = m.get(k); return v ? meta(k, v) : null; },
    async get(k) { const v = m.get(k); return v ? { ...meta(k, v), body: v.bytes } : null; },
    async put(k, body, opts = {}) {
      const bytes = body instanceof Uint8Array ? body : new Uint8Array(await new Response(body).arrayBuffer());
      if (opts.sha256 && createHash('sha256').update(bytes).digest('hex') !== opts.sha256) throw new Error('sha256 mismatch');
      m.set(k, { bytes, customMetadata: opts.customMetadata || {} });
      return meta(k, m.get(k));
    },
    async delete(k) { m.delete(k); },
    async list({ prefix }) { return { objects: [...m.keys()].filter(k => k.startsWith(prefix)).sort().map(key => ({ key })), truncated: false }; },
  };
}

const SECRET = 'sb_secret_ok';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url), auth = new Headers(init.headers || {}).get('Authorization') || '';
  if (u.includes('/auth/v1/admin/users')) return new Response('{}', { status: auth === `Bearer ${SECRET}` ? 200 : 401 });
  if (u.endsWith('/rpc/is_editor')) return new Response(auth === 'Bearer editor-token' ? 'true' : 'false');
  if (u.endsWith('/rpc/is_member')) return new Response('false');
  return realFetch(url, init);
};

const ORIGIN = 'https://floodwarning.net/api/backup/';
const env = { PHOTOS: bucket() };
const call = (path, { method = 'GET', token = SECRET, body, sha } = {}) => {
  const h = new Headers();
  if (token) h.set('Authorization', `Bearer ${token}`);
  if (body) { h.set('Content-Length', String(body.length)); h.set('X-Backup-Sha256', sha || createHash('sha256').update(body).digest('hex')); }
  return handleBackup(new Request(ORIGIN + path, { method, headers: h, body }), env);
};

check('isBackupPath', isBackupPath('/api/backup/db/2026-12-22/manifest.json') && !isBackupPath('/api/archive/x'));
check('key for a part', backupKey('/api/backup/db/2026-12-22/meganet.dump.part01') === '_meganet/backup/db/2026-12-22/meganet.dump.part01');
for (const bad of ['db/2026-02-30/manifest.json', 'db/2026-12-22/../sort/passphrase.json', 'db/2026-12-22/meganet.dump.part00',
                   'db/2026-12-22/other.json', 'url-signing-key', 'db/2026-12-22/%2e%2e%2fx', 'db/2026-12-22/meganet.dump'])
  check(`refuses the name ${bad}`, backupKey('/api/backup/' + bad) === null);

const part = new TextEncoder().encode('PGDMP fake dump bytes');
check('an editor cannot write', (await call('db/2026-12-22/meganet.dump.part01', { method: 'PUT', token: 'editor-token', body: part })).status === 401);
check('nobody cannot write', (await call('db/2026-12-22/meganet.dump.part01', { method: 'PUT', token: null, body: part })).status === 401);
check('a wrong hash is refused', (await call('db/2026-12-22/meganet.dump.part01', { method: 'PUT', body: part, sha: 'a'.repeat(64) }).catch(() => ({ status: 500 }))).status >= 400);
check('the secret key writes', (await call('db/2026-12-22/meganet.dump.part01', { method: 'PUT', body: part })).status === 201);
check('never overwritten', (await call('db/2026-12-22/meganet.dump.part01', { method: 'PUT', body: new TextEncoder().encode('other') })).status === 409);
const got = await call('db/2026-12-22/meganet.dump.part01');
check('read back is what was written', got.status === 200 && Buffer.from(await got.arrayBuffer()).equals(Buffer.from(part)));
check('an editor cannot read', (await call('db/2026-12-22/meganet.dump.part01', { token: 'editor-token' })).status === 401);
check('no DELETE', (await call('db/2026-12-22/meganet.dump.part01', { method: 'DELETE' })).status === 405);
let list = await (await call('db/')).json();
check('a backup with no manifest is not listed', Array.isArray(list.dates) && list.dates.length === 0, JSON.stringify(list));
await call('db/2026-12-22/manifest.json', { method: 'PUT', body: new TextEncoder().encode('{}') });
await call('db/2026-12-15/manifest.json', { method: 'PUT', body: new TextEncoder().encode('{}') });
list = await (await call('db/')).json();
check('finished backups listed newest first', JSON.stringify(list.dates) === '["2026-12-22","2026-12-15"]', JSON.stringify(list));
check('kept under _meganet/backup/', [...env.PHOTOS.m.keys()].every(k => k.startsWith('_meganet/backup/db/')));
check('unbound answers 503', (await handleBackup(new Request(ORIGIN + 'db/'), {})).status === 503);

globalThis.fetch = realFetch;
const bad = results.filter(r => !r.ok);
for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.what}${r.ok ? '' : ' ' + r.detail}`);
console.log(`\n${results.length - bad.length}/${results.length} backup checks passed`);
process.exit(bad.length ? 1 : 0);
