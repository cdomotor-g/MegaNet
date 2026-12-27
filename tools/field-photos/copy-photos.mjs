#!/usr/bin/env node
// tools/field-photos/copy-photos.mjs — the field photos' second copy.
//
//   SUPABASE_SECRET_KEY=… node copy-photos.mjs                copy what is new, test-read a sample
//   SUPABASE_SECRET_KEY=… VERIFY=all node copy-photos.mjs     …and read every one back
//   SUPABASE_SECRET_KEY=… DRY_RUN=1 node copy-photos.mjs      only count
//
// The photos live in Cloudflare R2 (worker/photos.js). This keeps a second copy
// with a different company: a private Supabase Storage bucket, COPY_BUCKET, in
// the project's own region (Sydney), on the Pro plan already paid for. Losing
// either one loses no photo. Run weekly by .github/workflows/field-photos-copy.yml;
// docs/field-photos.md ("The second copy") is the why and how to get one back.
//
// The bucket is NOT `field-photos`: move-to-r2.mjs empties that one into R2
// every day. No browser role has a policy on this one, so only the project's
// secret key opens it.
//
// Every original is checked against meganet.field_photo before it is copied —
// its SHA-256, or its size where the photo arrived as a HEIC and was stored as a
// JPEG (the hash is of the file as it arrived) — so a photo damaged in R2 is
// reported and never copied. Nothing is ever replaced or deleted here: a photo removed from Flood-Net
// stays in the copy, which is what makes it a way back from a wrong delete.
//
// Then the restore test: photos are read back out of the copy and compared,
// with the database's hash where there is one and otherwise with what R2 holds.
//
//   PHOTO_STORE_URL   default https://floodwarning.net/api/photos
//   SUPABASE_URL      default Flood-Net's own project
//   VERIFY            how many to read back: a number (default 60) or all
//   MAX_OBJECTS, TIME_BUDGET_S   how much one run may copy (20000, 2400 s)

import { createHash } from 'node:crypto';
import { client, DEFAULT_PHOTO_STORE } from './lib/supabase.mjs';

const DEFAULT_SUPABASE_URL = 'https://jjprlritvhdqpvphfrnu.supabase.co';
export const COPY_BUCKET = 'field-photos-copy';
const SIGN = 200;          // links asked for at once (the store allows 500)
const WORKERS = 6;
const LIMIT = 26214400;    // the photo store's own limit for one photo

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const mb = n => `${(n / 1048576).toFixed(1)} MB`;

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

// One request, tried again on a dropped connection or a passing 5xx/429.
async function steady(fetch, url, init, { tries = 4, wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  for (let n = 1; ; n++) {
    let res = null, err = null;
    try { res = await fetch(url, init); } catch (e) { err = e; }
    const passing = err || res.status === 429 || res.status >= 500;
    if (!passing || n >= tries) { if (err) throw err; return res; }
    await wait(n * 2000);
  }
}

// The copy's bucket, with the secret key.
function copyStore(fetch, base, key, wait) {
  const url = `${base.replace(/\/+$/, '')}/storage/v1`;
  const auth = { apikey: key, Authorization: `Bearer ${key}` };
  const ask = (path, init = {}) => steady(fetch, `${url}/${path}`, { ...init, headers: { ...auth, ...(init.headers || {}) } }, { wait });
  const json = { 'Content-Type': 'application/json' };
  async function fail(res, what) {
    const text = await res.text().catch(() => '');
    throw new Error(`${what}: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  return {
    // Made on the first run; asserted private on every one.
    async ready(create = true) {
      let res = await ask(`bucket/${COPY_BUCKET}`);
      if (!res.ok && create) {
        const made = await ask('bucket', { method: 'POST', headers: json,
          body: JSON.stringify({ id: COPY_BUCKET, name: COPY_BUCKET, public: false, file_size_limit: LIMIT }) });
        if (!made.ok) await fail(made, 'make the copy\'s bucket');
        res = await ask(`bucket/${COPY_BUCKET}`);
      }
      if (!res.ok) return false;
      const b = await res.json();
      if (b.public !== false) throw new Error(`the bucket ${COPY_BUCKET} is public — it must be private before anything is copied into it`);
      return true;
    },
    // path → size, for everything the copy holds.
    async list() {
      const have = new Map(), page = 1000;
      for (let offset = 0; ; offset += page) {
        const res = await ask(`object/list/${COPY_BUCKET}`, { method: 'POST', headers: json,
          body: JSON.stringify({ prefix: 'photo', limit: page, offset, sortBy: { column: 'name', order: 'asc' } }) });
        if (!res.ok) await fail(res, 'list the copy');
        const rows = await res.json();
        for (const o of rows) if (o && o.id) have.set(`photo/${o.name}`, Number(o.metadata && o.metadata.size) || 0);
        if (rows.length < page) return have;
      }
    },
    async put(path, bytes, type) {
      const res = await ask(`object/${COPY_BUCKET}/${path}`, { method: 'POST',
        headers: { 'Content-Type': type, 'x-upsert': 'false' }, body: bytes });
      if (res.ok) return true;
      const text = await res.text().catch(() => '');
      // Already there: a try whose answer was lost. The read-back decides.
      if (res.status === 409 || /exists|Duplicate/i.test(text)) return false;
      throw new Error(`copy ${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
    },
    async get(path) {
      const res = await ask(`object/${COPY_BUCKET}/${path}`);
      if (!res.ok) await fail(res, `read ${path} back`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

export async function copyPhotos({ env = {}, fetch = globalThis.fetch, log = () => {}, now = () => Date.now(), wait, random = Math.random } = {}) {
  const store = (env.PHOTO_STORE_URL || '').trim() || DEFAULT_PHOTO_STORE;
  const base = env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const db = client(fetch, { url: base, key: env.SUPABASE_SECRET_KEY, store });
  const copy = copyStore(fetch, base, env.SUPABASE_SECRET_KEY, wait);
  const dry = !!env.DRY_RUN;
  const max = Number(env.MAX_OBJECTS) || 20000;
  const until = now() + (Number(env.TIME_BUDGET_S) || 2400) * 1000;
  const out = { photos: 0, objects: 0, held: 0, copied: 0, bytes: 0, left: 0, missing: 0, bad: [], failed: [],
                checked: 0, checkedBytes: 0, wrong: [] };

  // What there should be: every live photo, its original and its thumbnail.
  const want = [];
  for (let offset = 0; ; offset += 1000) {
    const rows = await db.select(`field_photo?select=storage_path,thumb_path,content_type,byte_size,sha256,converted:meta->converted&deleted_at=is.null&order=storage_path&limit=1000&offset=${offset}`);
    for (const r of rows) {
      out.photos += 1;
      want.push({ path: r.storage_path, type: r.content_type, sha: r.converted ? null : r.sha256, size: Number(r.byte_size) });
      if (r.thumb_path) want.push({ path: r.thumb_path, type: 'image/jpeg' });
    }
    if (rows.length < 1000) break;
  }
  out.objects = want.length;

  const have = (await copy.ready(!dry)) ? await copy.list() : new Map();
  const todo = want.filter(o => !have.has(o.path) || (o.size && have.get(o.path) !== o.size));
  out.held = want.length - todo.length;
  log(`${out.photos} photos, ${want.length} files with their thumbnails; the copy already holds ${out.held}.`);
  if (dry) { out.left = todo.length; return out; }

  const sources = async paths => {
    const { urls, missing } = await db.signStore(paths, 6 * 3600);
    return { urls, missing: new Set(missing) };
  };
  const readSource = async url => {
    const res = await steady(fetch, url, {}, { wait });
    if (!res.ok) throw new Error(`the photo store answered HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };

  for (let i = 0; i < todo.length; i += SIGN) {
    const group = todo.slice(i, i + SIGN);
    if (now() > until || out.copied + out.failed.length + out.bad.length >= max) { out.left += group.length; continue; }
    const { urls, missing } = await sources(group.map(o => o.path));
    await pool(group, WORKERS, async o => {
      if (missing.has(o.path) || !urls[o.path]) { out.missing += 1; out.bad.push(`${o.path}: not in the photo store`); return; }
      if (have.has(o.path)) { out.bad.push(`${o.path}: the copy's file is a different size from the record; left as it is`); return; }
      try {
        const bytes = await readSource(urls[o.path]);
        if ((o.sha && sha256(bytes) !== o.sha) || (o.size && bytes.length !== o.size)) { out.bad.push(`${o.path}: the photo store's file does not match its record; not copied`); return; }
        if (!bytes.length) { out.bad.push(`${o.path}: empty in the photo store; not copied`); return; }
        await copy.put(o.path, bytes, o.type || 'application/octet-stream');
        out.copied += 1; out.bytes += bytes.length;
      } catch (err) { out.failed.push(`${o.path}: ${err.message}`); }
    });
    log(`  copied ${out.copied} (${mb(out.bytes)})`);
  }

  // The restore test: out of the copy, and is it the photo?
  const held = await copy.list();
  let sample = want.filter(o => held.has(o.path));
  if (String(env.VERIFY || '').toLowerCase() !== 'all') {
    const n = Math.max(0, Number(env.VERIFY || 60));
    sample = sample.map(o => [random(), o]).sort((a, b) => a[0] - b[0]).slice(0, n).map(x => x[1]);
  }
  for (let i = 0; i < sample.length; i += SIGN) {
    const group = sample.slice(i, i + SIGN);
    const unhashed = group.filter(o => !o.sha).map(o => o.path);
    const { urls } = unhashed.length ? await sources(unhashed) : { urls: {} };
    await pool(group, WORKERS, async o => {
      try {
        const bytes = await copy.get(o.path);
        const should = o.sha || sha256(await readSource(urls[o.path]));
        out.checked += 1; out.checkedBytes += bytes.length;
        if (sha256(bytes) !== should) out.wrong.push(o.path);
      } catch (err) { out.wrong.push(`${o.path}: ${err.message}`); }
    });
  }
  out.heldNow = want.filter(o => held.has(o.path)).length;
  out.kept = held.size - out.heldNow;
  return out;
}

export function summary(out, dry) {
  if (dry) return `Dry run: ${out.left} of ${out.objects} files to copy.`;
  return [
    `${out.photos} photos: the second copy holds ${out.heldNow} of ${out.objects} files (originals and thumbnails).`,
    `Copied this run: ${out.copied} (${mb(out.bytes)}). Already there: ${out.held}. Not reached: ${out.left}.`,
    `Restore test: ${out.checked} files read back out of the copy (${mb(out.checkedBytes)}), ${out.wrong.length} wrong.`,
    `Kept in the copy after leaving Flood-Net: ${out.kept}.`,
  ].join('\n');
}

export const good = out => !out.bad.length && !out.failed.length && !out.wrong.length && !out.left;

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = await copyPhotos({ env: process.env, log: m => console.log(m) });
  const dry = !!process.env.DRY_RUN;
  console.log(summary(out, dry));
  for (const [what, list] of [['bad', out.bad], ['failed', out.failed], ['wrong', out.wrong]]) {
    for (const line of list.slice(0, 20)) console.log(`::error::${what}: ${line}`);
    if (list.length > 20) console.log(`…and ${list.length - 20} more ${what}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(out, dry).split('\n').map(l => `- ${l}`).join('\n') + '\n');
  }
  if (!dry && !good(out)) process.exitCode = 1;
}
