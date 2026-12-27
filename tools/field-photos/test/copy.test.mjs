// The second copy (copy-photos.mjs): copies what is missing, refuses a photo
// that does not match its record, never replaces or deletes, and notices a copy
// that reads back wrong. No network: a stand-in fetch for both companies.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyPhotos, good, COPY_BUCKET } from '../copy-photos.mjs';

const SUPA = 'https://project.test', STORE = 'https://store.test/api/photos';
const J = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sha = b => createHash('sha256').update(b).digest('hex');

function world(n = 3) {
  const w = { rows: [], r2: new Map(), copy: new Map(), bucket: null, calls: [], flaky: 0 };
  for (let i = 0; i < n; i++) {
    const b = Buffer.from(`photo ${i}`), t = Buffer.from(`thumb ${i}`);
    w.r2.set(`photo/${i}.jpg`, b); w.r2.set(`photo/${i}.thumb.jpg`, t);
    w.rows.push({ storage_path: `photo/${i}.jpg`, thumb_path: `photo/${i}.thumb.jpg`, content_type: 'image/jpeg', byte_size: b.length, sha256: sha(b) });
  }
  w.fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method || 'GET';
    w.calls.push(`${method} ${u.host}${u.pathname}`);
    if (u.host === 'store.test') {
      if (u.pathname === '/api/photos/sign') {
        const urls = {}, missing = [];
        for (const p of JSON.parse(init.body).paths) w.r2.has(p) ? urls[p] = `${STORE}/field-photos/${p}?s=1` : missing.push(p);
        return J(200, { urls, missing });
      }
      if (w.flaky-- > 0) throw new TypeError('fetch failed');
      return new Response(w.r2.get(u.pathname.replace('/api/photos/field-photos/', '')));
    }
    assert.equal(init.headers.apikey, 'sb_secret_x');
    if (u.pathname === '/rest/v1/field_photo') return J(200, w.rows.slice(+u.searchParams.get('offset')));
    if (u.pathname === `/storage/v1/bucket/${COPY_BUCKET}`) return w.bucket ? J(200, w.bucket) : J(400, { error: 'not found' });
    if (u.pathname === '/storage/v1/bucket') { w.bucket = JSON.parse(init.body); return J(200, {}); }
    if (u.pathname === `/storage/v1/object/list/${COPY_BUCKET}`) {
      const b = JSON.parse(init.body);
      return J(200, [...w.copy].sort().slice(b.offset, b.offset + b.limit).map(([k, v]) => ({ id: k, name: k.slice(6), metadata: { size: v.length } })));
    }
    const p = u.pathname.replace(`/storage/v1/object/${COPY_BUCKET}/`, '');
    if (method === 'POST') { if (w.copy.has(p)) return J(400, { error: 'Duplicate' }); w.copy.set(p, Buffer.from(init.body)); return J(200, {}); }
    if (method === 'GET') return new Response(w.copy.get(p));
    throw new Error(`unexpected ${method} ${url}`);
  };
  w.run = (env = {}) => copyPhotos({ env: { SUPABASE_URL: SUPA, SUPABASE_SECRET_KEY: 'sb_secret_x', PHOTO_STORE_URL: STORE, ...env }, fetch: w.fetch, wait: async () => {} });
  return w;
}

test('the first run makes a private bucket, copies everything and reads it back; the next copies nothing', async () => {
  const w = world();
  const a = await w.run({ VERIFY: 'all' });
  assert.equal(w.bucket.public, false);
  assert.deepEqual([a.copied, a.checked, a.wrong.length, good(a)], [6, 6, 0, true]);
  assert.deepEqual([...w.copy.keys()].sort(), [...w.r2.keys()].sort());
  const b = await w.run();
  assert.deepEqual([b.copied, b.held, good(b)], [0, 6, true]);
});

test('never the bucket the daily move empties, and never a delete', async () => {
  const w = world();
  await w.run({ VERIFY: 'all' });
  assert.notEqual(COPY_BUCKET, 'field-photos');
  assert.ok(!w.calls.some(c => c.startsWith('DELETE')));
  assert.ok(!w.calls.some(c => /object\/field-photos\//.test(c)));
});

test('a public bucket stops the run before anything is copied', async () => {
  const w = world();
  w.bucket = { id: COPY_BUCKET, public: true };
  await assert.rejects(w.run(), /public/);
  assert.equal(w.copy.size, 0);
});

test('a photo damaged in R2 is reported and not copied; one missing there is reported', async () => {
  const w = world();
  w.r2.set('photo/0.jpg', Buffer.from('damaged'));
  w.r2.delete('photo/1.jpg');
  const out = await w.run({ VERIFY: 'all' });
  assert.ok(!w.copy.has('photo/0.jpg') && !w.copy.has('photo/1.jpg'));
  assert.equal(out.bad.length, 2);
  assert.equal(good(out), false);
});

test('a photo converted from HEIC is checked by size, since its hash is of the HEIC', async () => {
  const w = world();
  Object.assign(w.rows[0], { sha256: sha('the heic'), converted: { from: 'image/heic' } });
  assert.equal(good(await w.run({ VERIFY: 'all' })), true);
  w.copy.clear();
  w.r2.set('photo/0.jpg', Buffer.from('short'));
  assert.equal((await w.run()).bad.length, 1);
});

test('a copy that reads back wrong is caught, and is not replaced', async () => {
  const w = world();
  await w.run();
  w.copy.set('photo/2.jpg', Buffer.from('PHOTO 2'));
  const out = await w.run({ VERIFY: 'all' });
  assert.deepEqual(out.wrong, ['photo/2.jpg']);
  assert.equal(good(out), false);
});

test('a photo removed from Flood-Net stays in the copy', async () => {
  const w = world();
  await w.run();
  w.rows.pop();
  const out = await w.run({ VERIFY: 'all' });
  assert.equal(out.kept, 2);
  assert.equal(good(out), true);
});

test('a dropped connection is tried again; a dry run writes nothing', async () => {
  const w = world();
  w.flaky = 2;
  assert.equal(good(await w.run({ VERIFY: 'all' })), true);
  const d = world();
  const out = await d.run({ DRY_RUN: '1' });
  assert.deepEqual([out.left, d.copy.size, d.bucket], [6, 0, null]);
});
