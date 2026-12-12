// Every Serial Monitor session saved on this computer as it runs, and played
// back (serial-log.js, serial-replay.js). A pretend Quansheng radio on a
// pretend COM port — the real card, the real read loop, the firmware's own
// lines — and:
//
//   * opening the port starts a saved session with nothing pressed; what the
//     radio sends and what the card sends it are both in it, with their times,
//     within a couple of seconds of arriving
//   * the power goes with the port open (the whole browser killed with
//     SIGKILL — no pagehide, nothing tidied — and started again on the same
//     profile): the next visit finds the session, says it did not close
//     normally, marks it Cut short, and still has every line
//   * View reads it as text and the filter narrows it; .jsonl and .txt
//     download it; a .jsonl read back gives the same bytes and times
//   * a folder chosen once (stood in for by the origin's private folder, which
//     the browser hands out without asking): the crashed session written there
//     whole, a new session written as it runs and finished when it closes —
//     the .jsonl in it the same session the database holds
//   * Replay: a card of its own, phase replay, its readings timed when the
//     radio heard them (not now), the radio's chips and table filled, its
//     console off — and nothing posted to Flood-Net, nothing in the reception
//     log, nothing sent to a port
//   * going back (From the start) and forward (the scrubber) land the card in
//     the same state as playing straight through
//   * Open a log file… replays a .jsonl, and reads a plain PuTTY log as one
//     untimed block recognised as a radio's
//   * Delete asks first and then removes it
//
// Run:  npm run seriallog
//       npm run seriallog -- -v    also print what passed

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { startServer } from './lib/server.mjs';
import { findChromium } from './lib/browser.mjs';
import { applyNetworkPolicy } from './lib/network.mjs';

const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const LOAD_TIMEOUT = Number(process.env.SMOKE_LOAD_TIMEOUT || 60_000);
const WAIT = 10_000;

let failures = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { if (VERBOSE) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`); return; }
  failures++;
  console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`);
};

const RADIO = [
  'HDR,fw,4d06107f,schema,2',
  'HDR,DEC,seq,epoch,uptime_ms,boot,id,name,kind,value,eng,unit,fmt,pol,inv,frame,rssi,nf,sens,fade,burst_ms,payload_hex,payload_bin',
  'HDR,STA,epoch,uptime_ms,nf,rssi,sq,batt_mv,batt_pct,bursts,decodes,min_ok,log_state,log_count,log_cap,stn_src',
  'DEC,1041,1790843886,187340,12,2088,MARBURG,BATT,143,14.3,V,ABF,STD,1,0,-20,-121,-109,89,412,16067B23,00010110000001100111101100100011',
  'DEC,1042,1790843919,220510,12,2443,KINGSHOLME MO,BATT,142,14.2,V,ABF,STD,1,0,-47,-121,-109,62,530,D2663B23,11010010011001100011101100100011',
  'STA,1790843970,270000,-121,-124,0,7890,78,16,18,-104,OK,1045,5969,BUILTIN MegaNet:95f6f8d',
];
const MORE = 'DEC,1044,1790843962,263880,12,4109,ROTHWELL,RAIN,1290,1290,tips,ABF,STD,1,0,-88,-121,-109,21,455,B202AB17,10110010000000101010101100010111';

// A pretend COM port: what the page writes is kept on window.__sent; what the
// test pushes arrives through the port's readable stream.
const FAKE_PORT = `(() => {
  window.__sent = [];
  window.__makePort = () => {
    let ctrl;
    const port = {
      readable: null, writable: null,
      open: async () => {
        port.readable = new ReadableStream({ start(c) { ctrl = c; } });
        port.writable = new WritableStream({ write(ch) { window.__sent.push(new TextDecoder().decode(ch)); } });
      },
      setSignals: async () => {},
      close: async () => { try { ctrl.close(); } catch (_) {} port.readable = null; port.writable = null; },
      getInfo: () => ({ usbVendorId: 0x36b7, usbProductId: 0xffff }),
    };
    return { port, push: t => ctrl.enqueue(new TextEncoder().encode(t)) };
  };
  // The folder: the origin's private one, which needs nobody's OK.
  window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('serial-logs', { create: true });
})();`;

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mn-seriallog-'));
// A profile on disk, so the browser can be killed and started again on it —
// what a laptop losing power does to the browser's storage.
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'mn-seriallog-profile-'));
const server  = await startServer();
const errors  = [];
const posted  = [];
let context = null;

async function launch() {
  const o = { headless: true, viewport: { width: 1440, height: 900 }, acceptDownloads: true };
  let ctx;
  try { ctx = await chromium.launchPersistentContext(PROFILE, o); }
  catch (e) { const exe = findChromium(); if (!exe) throw e; ctx = await chromium.launchPersistentContext(PROFILE, { ...o, executablePath: exe }); }
  await ctx.addInitScript(FAKE_PORT);
  await ctx.route('**/rpc/ingest_http', r => { posted.push(r.request().url()); r.fulfill({ status: 200, contentType: 'application/json', body: '{"accepted":0}' }); });
  await ctx.route('**/rpc/report_ingest_point', r => { posted.push(r.request().url()); r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  return ctx;
}

try {
  context = await launch();

  async function openPage() {
    const page = await context.newPage();
    await applyNetworkPolicy(page, server.origin);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(server.origin + '/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations), null, { timeout: LOAD_TIMEOUT });
    return page;
  }
  // waitForFunction takes a returned promise as true at once, so the checks
  // that ask the database poll by hand.
  async function waitAsync(page, fn, arg, what) {
    const until = Date.now() + WAIT;
    while (Date.now() < until) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await page.waitForTimeout(200); }
    ok(what, false, 'timed out after ' + WAIT / 1000 + ' s');
    return false;
  }
  const waitFor = (page, fn, arg, what) => page.waitForFunction(fn, arg, { timeout: WAIT }).then(() => true, () => {
    ok(what, false, 'timed out after ' + WAIT / 1000 + ' s');
    return false;
  });

  // ── recording, with nothing pressed ────────────────────────────────────────
  let page = await openPage();
  const cid = await page.evaluate(async () => {
    switchTab('serial');
    Serial.addConnection('quansheng');
    const c = Serial.list().at(-1);
    window.__radio = window.__makePort();
    c.port = window.__radio.port; c.portLabel = 'Pretend radio';
    await Serial.openConn(c.id);
    return c.id;
  });
  ok('the port opens on the pretend radio', await page.evaluate(id => Serial.findConn(id).phase === 'open', cid));
  await page.evaluate(lines => { lines.forEach(l => window.__radio.push(l + '\r\n')); }, RADIO);
  await page.waitForTimeout(300);
  await page.evaluate(l => window.__radio.push(l + '\r\n'), MORE);
  await page.waitForTimeout(2500);
  ok('a session is saved within a couple of seconds of the bytes arriving', await page.evaluate(() => SerialLog.sessions().then(all => all.length === 1 && all[0].bytes > 600)));
  let sess = await page.evaluate(() => SerialLog.sessions().then(a => a[0]));
  ok('it is the radio\'s, still open, and says what it was', sess && sess.kind === 'quansheng' && sess.ended == null && /Pretend radio/.test(sess.port), JSON.stringify(sess));
  const sentByCard = await page.evaluate(() => window.__sent.slice());
  const logA = await page.evaluate(id => SerialLog.load(id).then(l => ({ rx: l.events.filter(e => e.k === 'rx').map(e => SerialLog.toText({ s: l.s, events: [e] })).join(''), tx: l.events.filter(e => e.k === 'tx').map(e => e.d), notes: l.events.filter(e => e.k === 'note').map(e => e.d) })), sess.id);
  ok('what the radio sent is in it', /DEC,1041/.test(logA.rx) && /ROTHWELL/.test(logA.rx));
  ok('what the card sent the radio is in it', sentByCard.length > 0 && logA.tx.some(t => /^TIME\b/.test(t)), JSON.stringify(logA.tx));
  ok('the card\'s own note that the port opened is in it', logA.notes.some(n => /^Opened Pretend radio/.test(n)), JSON.stringify(logA.notes));
  ok('the panel lists it as Recording', await page.evaluate(() => /Recording/.test(document.getElementById('slog-panel').textContent)));

  // ── the power goes with the port open ──────────────────────────────────────
  // Every Chromium process on this profile killed outright: no pagehide, no
  // close, nothing written after. Started again on the same profile, with the
  // heartbeat wound back past the minute that says "stopped".
  spawnSync('pkill', ['-9', '-f', PROFILE]);
  await Promise.race([context.close().catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
  context = await launch();
  page = await openPage();
  await page.evaluate(id => new Promise((res, rej) => {
    const rq = indexedDB.open('mn-serial-log');
    rq.onsuccess = () => {
      const t = rq.result.transaction('sessions', 'readwrite'), st = t.objectStore('sessions'), g = st.get(id);
      g.onsuccess = () => { const s = g.result; s.beat -= 120000; st.put(s); };
      t.oncomplete = () => { rq.result.close(); res(); };
      t.onerror = () => rej(t.error);
    };
  }), sess.id);
  await page.evaluate(() => switchTab('serial'));
  await waitFor(page, () => /did not close normally/.test((document.getElementById('slog-panel') || {}).textContent || ''), null, 'the next visit says a session did not close normally');
  sess = await page.evaluate(() => SerialLog.sessions().then(a => a[0]));
  ok('it is marked cut short, ended at the last thing in it', sess.cut === true && sess.ended === sess.lastAt, JSON.stringify(sess));
  ok('the table shows Cut short', await page.evaluate(() => /Cut short/.test(document.querySelector('.slog-table').textContent)));
  const after = await page.evaluate(id => SerialLog.load(id).then(l => SerialLog.toText(l)), sess.id);
  ok('every line the radio sent before the crash is still there', RADIO.concat(MORE).filter(l => /^(DEC|STA)/.test(l)).every(l => after.includes(l)), after.slice(0, 400));
  ok('the text says where it was cut short', /Cut short here/.test(after));

  // ── reading it ─────────────────────────────────────────────────────────────
  await page.click('.slog-table button:has-text("View")');
  await waitFor(page, () => /DEC,1041/.test((document.querySelector('.slog-text') || {}).textContent || ''), null, 'View shows it as text');
  await page.fill('#slog-filter', 'ROTHWELL');
  await waitFor(page, () => { const t = document.querySelector('.slog-text').textContent; return /ROTHWELL/.test(t) && !/MARBURG/.test(t); }, null, 'the filter narrows it to matching lines');
  ok('the filter keeps the focus while typing', await page.evaluate(() => document.activeElement && document.activeElement.id === 'slog-filter'));
  for (const [as, re] of [['jsonl', /^\{"floodnet":"serial-log"/], ['txt', /^# Flood-Net serial log/]]) {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click(`.slog-table button:has-text(".${as}")`)]);
    const p = path.join(DIR, dl.suggestedFilename());
    await dl.saveAs(p);
    const body = fs.readFileSync(p, 'utf8');
    ok(`.${as} downloads as floodnet-serial-radio-….${as}`, new RegExp(`^floodnet-serial-radio-\\d{8}-\\d{6}\\.${as}$`).test(dl.suggestedFilename()) && re.test(body), dl.suggestedFilename());
    if (as === 'jsonl') {
      const same = await page.evaluate(async ({ id, text }) => {
        const a = await SerialLog.load(id), b = SerialLog.parse(new TextEncoder().encode(text), 'x.jsonl', 0);
        const key = l => JSON.stringify(l.events.map(e => [e.t, e.k, e.k === 'rx' ? Array.from(e.d) : e.d]));
        return key(a) === key(b) && b.s.kind === 'quansheng' && b.s.cut === true;
      }, { id: sess.id, text: body });
      ok('a downloaded .jsonl read back is the same bytes at the same times', same);
      fs.writeFileSync(path.join(DIR, 'session.jsonl'), body);
    }
  }

  // ── the folder ─────────────────────────────────────────────────────────────
  await page.click('.slog button:has-text("Choose a folder…")');
  const folderFiles = () => page.evaluate(async () => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('serial-logs');
    const out = {};
    for await (const [name, h] of d.entries()) out[name] = await (await h.getFile()).text();
    return out;
  });
  await waitFor(page, () => /Also writing each session into the folder/.test(document.getElementById('slog-panel').textContent), null, 'the panel says the folder is in use');
  await page.waitForTimeout(800);
  let files = await folderFiles();
  const crashed = SerialLogBase(sess);
  ok('the crashed session is written into the folder, both files', files[crashed + '.jsonl'] && files[crashed + '.txt'] && files[crashed + '.txt'].includes('ROTHWELL'), Object.keys(files).join(', '));

  const cid2 = await page.evaluate(async () => {
    Serial.addConnection('quansheng');
    const c = Serial.list().at(-1);
    window.__radio = window.__makePort();
    c.port = window.__radio.port; c.portLabel = 'Pretend radio 2';
    await Serial.openConn(c.id);
    return c.id;
  });
  await page.evaluate(lines => lines.forEach(l => window.__radio.push(l + '\r\n')), RADIO);
  await page.waitForTimeout(1500);
  await page.evaluate(id => Serial.closeConn(id), cid2);
  await waitAsync(page, () => SerialLog.sessions().then(a => a.length === 2 && a[0].ended != null && a[0].fileN === a[0].n), null, 'a session that closes is finished in the folder');
  const s2 = await page.evaluate(() => SerialLog.sessions().then(a => a[0]));
  ok('it ended as closed, not cut short', s2.why === 'closed' && !s2.cut, JSON.stringify(s2));
  files = await folderFiles();
  const base2 = SerialLogBase(s2);
  const sameAsDb = await page.evaluate(async ({ id, text }) => {
    const a = await SerialLog.load(id), b = SerialLog.parse(new TextEncoder().encode(text), 'x.jsonl', 0);
    const key = l => JSON.stringify(l.events.map(e => [e.t, e.k, e.k === 'rx' ? Array.from(e.d) : e.d]));
    return key(a) === key(b);
  }, { id: s2.id, text: files[base2 + '.jsonl'] || '' });
  ok('the folder\'s .jsonl is the same session the browser holds', sameAsDb, Object.keys(files).join(', '));
  ok('the folder\'s .txt reads as text, and says it ended', /MARBURG/.test(files[base2 + '.txt'] || '') && /session ended: closed/.test(files[base2 + '.txt'] || ''));

  // ── replay ─────────────────────────────────────────────────────────────────
  const sentBefore = await page.evaluate(() => window.__sent.length);
  posted.length = 0;
  await page.evaluate(id => SerialLog.replay(id), sess.id);
  await waitFor(page, () => Serial.list().some(c => c.replay), null, 'Replay adds a card of its own');
  const rid = await page.evaluate(() => Serial.list().find(c => c.replay).id);
  await page.evaluate(id => SerialReplay.toEnd(id), rid);
  await waitFor(page, id => { const c = Serial.findConn(id); return c.radio && c.radio.decs.length === 3; }, rid, 'replayed to the end, the radio card holds all three readings');
  // The card paints its tables on the next animation frame (serial-radio.js
  // mark()), so a slow runner can hold the readings before the table shows
  // them. Wait for that paint; the rows are still checked below.
  await waitFor(page, id => document.querySelectorAll('#qs-dec-' + id + ' tr').length >= 3, rid, 'the readings table is painted');
  const rp = await page.evaluate(id => {
    const c = Serial.findConn(id), card = document.getElementById('ser-card-' + id);
    return { phase: c.phase, decT: c.radio.decs.map(d => d.t), t0: c.replay.t0, t1: c.replay.t1, rows: document.querySelectorAll('#qs-dec-' + id + ' tr').length,
      text: card.textContent, cmdOff: document.getElementById('qs-cmd-' + id) ? document.getElementById('qs-cmd-' + id).disabled : null,
      rx: typeof RxLog !== 'undefined' && RxLog.all ? RxLog.all().filter(e => e.point_name === c.name).length : 0 };
  }, rid);
  ok('the card is a replay, and says so', rp.phase === 'replay' && /replay/i.test(rp.text) && /Nothing is sent to the device/.test(rp.text));
  ok('its readings are timed when the radio heard them, not now', rp.decT.every(t => t >= rp.t0 && t <= rp.t1), JSON.stringify(rp));
  ok('the readings table is filled', rp.rows >= 3, 'rows ' + rp.rows);
  ok('nothing goes to the radio from a replay', await page.evaluate(n => window.__sent.length === n, sentBefore));
  await page.waitForTimeout(6000);
  ok('nothing is posted to Flood-Net from a replay', posted.length === 0, posted.join(', '));
  ok('nothing from a replay is in the reception log', rp.rx === 0);
  ok('a replay is not itself recorded', await page.evaluate(() => SerialLog.sessions().then(a => a.length === 2)));

  const state1 = await page.evaluate(id => { const c = Serial.findConn(id); return JSON.stringify({ d: c.radio.decs.map(d => [d.t, d.id, d.value]), n: c.entries.filter(e => !e.sys).length }); }, rid);
  await page.evaluate(id => SerialReplay.restart(id), rid);
  ok('From the start empties the card', await page.evaluate(id => { const c = Serial.findConn(id); return !c.radio || c.radio.decs.length < 3; }, rid));
  await page.evaluate(id => { SerialReplay.pause(id); SerialReplay.seekOffset(id, 1e9); }, rid);
  await waitFor(page, id => { const c = Serial.findConn(id); return c.radio && c.radio.decs.length === 3; }, rid, 'the scrubber to the end fills it again');
  const state2 = await page.evaluate(id => { const c = Serial.findConn(id); return JSON.stringify({ d: c.radio.decs.map(d => [d.t, d.id, d.value]), n: c.entries.filter(e => !e.sys).length }); }, rid);
  ok('going back and forward lands where playing straight through did', state1 === state2, state1 + '\n         ' + state2);

  // ── Open a log file… ───────────────────────────────────────────────────────
  await page.setInputFiles('#slog-file', path.join(DIR, 'session.jsonl'));
  await waitFor(page, () => Serial.list().filter(c => c.replay).length === 2, null, 'a .jsonl opened from disk replays in a card of its own');
  fs.writeFileSync(path.join(DIR, 'putty.log'), '=~=~=~=~=~=~= PuTTY log 2026.10.01 09:00:00 =~=~=~=~=~=~=\r\n' + RADIO.join('\r\n') + '\r\n');
  await page.setInputFiles('#slog-file', path.join(DIR, 'putty.log'));
  await waitFor(page, () => Serial.list().filter(c => c.replay).length === 3, null, 'a PuTTY log opens as well');
  const putty = await page.evaluate(() => { const c = Serial.list().filter(c => c.replay).at(-1); return { kind: c.kind, untimed: c.replay.untimed, decs: c.radio ? c.radio.decs.length : 0 }; });
  ok('a PuTTY log is recognised as a radio\'s and shown whole, untimed', putty.kind === 'quansheng' && putty.untimed && putty.decs === 2, JSON.stringify(putty));

  // ── delete ─────────────────────────────────────────────────────────────────
  await page.click('.slog-table tbody tr:last-child button:has-text("Delete…")');
  await page.click('[data-ask="yes"]');
  await waitAsync(page, () => SerialLog.sessions().then(a => a.length === 1), null, 'Delete removes the session once it is confirmed');

  // Nothing at 375 px scrolls sideways: a phone-sized page opened afresh on
  // the tab, with the saved sessions listed and one read as text.
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 375, height: 800 });
  await applyNetworkPolicy(phone, server.origin);
  phone.on('pageerror', e => errors.push(e.message));
  await phone.goto(server.origin + '/index.html?look=calm&rail=icons&draw=lines', { waitUntil: 'domcontentloaded' });
  await phone.waitForFunction(() => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations), null, { timeout: LOAD_TIMEOUT });
  await phone.evaluate(() => switchTab('serial'));
  await waitFor(phone, () => !!document.querySelector('.slog-table'), null, 'the saved sessions are listed at 375 px');
  await phone.click('.slog-table button:has-text("View")');
  await phone.waitForTimeout(400);
  ok('no sideways scroll at 375 px', await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    await phone.evaluate(() => document.documentElement.scrollWidth + ' > ' + window.innerWidth + ' — ' + Array.from(document.querySelectorAll('body *'))
      .filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && e.offsetParent && !e.closest('[hidden]'))
      .filter(e => !Array.from(e.children).some(k => k.getBoundingClientRect().right > window.innerWidth + 1))
      .slice(0, 4).map(e => e.tagName.toLowerCase() + '.' + String(e.className).split(' ').join('.') + ' ' + Math.round(e.getBoundingClientRect().right)).join(', ')
      + '\n         widest: ' + Array.from(document.querySelectorAll('body *')).map(e => [e, e.getBoundingClientRect().right]).sort((x, y) => y[1] - x[1]).slice(0, 8)
        .map(([e, r]) => e.tagName.toLowerCase() + '.' + String(e.className).split(' ').join('.') + (e.id ? '#' + e.id : '') + ' ' + Math.round(r)).join(', ')));

  const real = errors;
  ok('no page errors', real.length === 0, real.join('\n         '));
} finally {
  if (context) await Promise.race([context.close().catch(() => {}), new Promise(r => setTimeout(r, 5000))]);
  await server.close();
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.rmSync(PROFILE, { recursive: true, force: true });
}

// The folder's file names, as serial-log.js makes them, from the session.
function SerialLogBase(s) {
  const d = new Date(s.started), p = n => String(n).padStart(2, '0');
  return 'floodnet-serial-radio-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

console.log(failures ? `\nFAIL — ${failures} check(s) failed.` : '\nPASS — serial sessions saved as they run, recovered after a crash, read, filed, and replayed.');
process.exit(failures ? 1 : 0);
