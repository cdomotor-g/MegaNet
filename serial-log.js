// MegaNet — serial-log.js
//
//   SerialLog   every Serial Monitor session that opens a COM port, saved on
//               this computer as it happens — what the device sent, what was
//               sent to it and what the card noted, each with its time — so
//               nobody has to remember to save the log, and a power cut, a
//               crash or a closed lid loses at most the last second of it.
//               The Serial Monitor's "Saved sessions" panel lists them: read
//               one as text, download it, or replay it into a card of its own
//               (serial-replay.js) to see what went on in the field.
//
// After core.js (esc, termHtml, dlText, announce) and modal.js (confirmDialog),
// before serial-replay.js and serial.js, which call it. Nothing here runs at
// load: serial.js calls start/rx/tx/note/end from a port's life, and init()
// when the tab is shown.
//
// Where it is kept, and why there. A web page cannot write into a folder of
// its own choosing without being given one, so the store that needs nothing
// from anybody is the browser's own database for this site (IndexedDB), which
// lives on this computer's disk. Every second, what arrived is written there
// in one transaction asked for with strict durability — committed to the disk
// before it counts as done — so what a dead battery takes is the last second.
// The session's record carries a heartbeat (every 15 s, data or not): one with
// no end whose heartbeat stopped more than a minute ago was cut short, and the
// panel says so the next time the tab is opened, with everything up to then.
// The browser is asked to keep the store (navigator.storage.persist) rather
// than clear it when the disk gets full.
//
// A folder as well, where the browser offers one (showDirectoryPicker — Chrome
// and Edge): chosen once, each session is also written there as two ordinary
// files, `floodnet-serial-<device>-<date-time>.jsonl` (the one to replay) and
// `.txt` (the one to read). The browser asks once per visit before it lets the
// page write there again — the panel's Allow, or the Open / Connect click,
// whichever comes first. The folder copy follows the database by up to 30 s;
// whatever it missed — a crash, a visit with no Allow — is written again in
// full the next time it is allowed. The database stays the copy of record.
//
// The file format (.jsonl): a first line
//   {"floodnet":"serial-log","v":1,"kind":"quansheng","name":…,"port":…,
//    "baud":…,"mode":…,"started":"<ISO time>","t0":<ms>}
// then one line a thing that happened, times in milliseconds since 1970 on
// this computer's clock:
//   {"t":…,"rx":"<the bytes, one character each (Latin-1)>"}   received
//   {"t":…,"tx":"<text>"}                                       sent
//   {"t":…,"note":"<text>"}                                     the card's note
//   {"t":…,"end":"closed"}                                      the end, if it had one
// A chunk that arrives within 50 ms of the one before is joined to it.
//
// Not recorded: a followed log (PuTTY is writing that file already), a demo,
// a replay, and an RTL-SDR (its samples are megabytes a second, and what it
// decodes is in its reception log).

const SerialLog = (function () {
  const DB_NAME = 'mn-serial-log', DB_VER = 1;
  const FLUSH_MS = 1000, BEAT_MS = 15000, STALE_MS = 60000, MIRROR_MS = 30000;
  const JOIN_MS = 50, JOIN_MAX = 4096;
  const VIEW_MAX = 5000;
  const KIND_LABEL = { quansheng: 'Quansheng radio', ert: 'ERT-A2', gps: 'GPS', serial: 'Serial device' };

  // The words on the panel that mean something particular here — one list, for
  // the hover and for the fold under the table (CLAUDE.md, "Plain words").
  const WORDS = {
    recording: 'This session\'s port is open now and it is being saved as it happens, about once a second.',
    saved: 'The session ended normally — the port was closed, the device was unplugged or the page was closed — and all of it is kept.',
    cut: 'The session never ended normally: the computer lost power, the browser crashed or was killed while the port was open. Everything up to the last second before that is kept.',
    other: 'Another Flood-Net tab or window on this computer has this port open and is saving it now.',
    length: 'From when the port was opened to the last thing that happened on it.',
    size: 'How much the device sent in the session.',
    folder: 'A folder on this computer that each session is also written into, as a .jsonl file (to replay) and a .txt file (to read). The browser asks once a visit before letting Flood-Net write there.',
    replay: 'Plays the session back into a card of its own, as it arrived, at the speed you pick — nothing is sent to the device or to Flood-Net.',
    jsonl: 'The whole session with the time of everything in it — the file to keep, and the one Open a log file… replays.',
    txt: 'The session as plain text, one line each with its time — for reading, searching or sending to somebody.',
    hold: 'Stops this session being saved. From the moment you tick it, nothing typed into the device and nothing it sends back is kept on this computer — so a password or a code you type stays off it. Untick it to start saving again.',
  };

  const supported = typeof indexedDB !== 'undefined';
  const live = new Map();            // session id → { sid, conn, s, buf, … } for each port being recorded
  let dbp = null, timer = null, lastBeat = 0, lastMirror = 0, hooked = false, persisted = false;
  let list = null, recovered = [], err = '', view = null, inited = false, asked = false, paintQueued = false;
  const folder = { handle: null, name: '', state: 'none', msg: '' };

  // ── the database ──────────────────────────────────────────────────────────
  function db() {
    if (!supported) return Promise.reject(new Error('this browser keeps no database for pages'));
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const rq = indexedDB.open(DB_NAME, DB_VER);
        rq.onupgradeneeded = () => {
          const d = rq.result;
          if (!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks', { autoIncrement: true }).createIndex('sid', 'sid');
          if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'k' });
        };
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = () => reject(rq.error);
        rq.onblocked = () => reject(new Error('the database is held open by an older copy of Flood-Net in another tab'));
      });
      dbp.catch(() => { dbp = null; });
    }
    return dbp;
  }

  // One transaction; `fn(t, out)` queues its requests and may set out.v.
  // Writes ask for strict durability: done means on the disk.
  function txn(stores, mode, fn) {
    return db().then(d => new Promise((resolve, reject) => {
      let t;
      try { t = mode === 'readwrite' ? d.transaction(stores, mode, { durability: 'strict' }) : d.transaction(stores, mode); }
      catch (_) { t = d.transaction(stores, mode); }
      const out = {};
      t.oncomplete = () => resolve(out.v);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('the write was abandoned'));
      fn(t, out);
    }));
  }

  // ── recording ─────────────────────────────────────────────────────────────
  // serial.js calls these from a port's life: start once it is open, rx with
  // every chunk read, tx with every write, note with its own lines, end when
  // the port closes or goes.
  function start(conn) {
    if (!supported || !conn || conn.rec) return;
    const now = Date.now();
    const s = {
      id: 's' + now.toString(36) + Math.random().toString(36).slice(2, 6),
      kind: conn.kind, name: conn.name || KIND_LABEL[conn.kind] || 'Serial device', port: conn.portLabel || '',
      baud: conn.settings ? conn.settings.baudRate : null, mode: conn.mode,
      started: now, lastAt: now, beat: now, ended: null, why: '', cut: false,
      bytes: 0, sent: 0, n: 0, fileN: 0,
    };
    const rec = { sid: s.id, conn, s, buf: [], saving: null, joinAt: 0, files: null, mkey: null, tstate: null, mirroring: false };
    conn.rec = rec;
    live.set(s.id, rec);
    if (conn.noSave) { rec.held = true; rec.buf.push({ t: now, k: 'note', d: 'Saving was switched off here — what follows is not kept' }); }
    hook();
    keep();
    flush(rec);
    run();
    paintSoon();
  }

  // The card's "don't save" switch: while it is on, nothing of the session is
  // kept — typed text, the device's answers, the card's notes — and the saved
  // session says only that saving was off for a stretch, and when.
  function hold(conn, on) {
    const rec = conn && conn.rec;
    on = !!on;
    if (conn) conn.noSave = on;
    if (!rec || !!rec.held === on) return;
    const t = Date.now();
    if (on) { rec.buf.push({ t, k: 'note', d: 'Saving was switched off here — what follows is not kept' }); rec.held = true; }
    else { rec.held = false; rec.buf.push({ t, k: 'note', d: 'Saving was switched back on' }); }
  }

  function rx(conn, u8) {
    const rec = conn && conn.rec;
    if (!rec || rec.held || !u8 || !u8.length) return;
    const t = Date.now(), b = rec.buf, last = b[b.length - 1];
    if (last && last.k === 'rx' && t - rec.joinAt < JOIN_MS && last.d.length + u8.length <= JOIN_MAX) {
      const d = new Uint8Array(last.d.length + u8.length);
      d.set(last.d); d.set(u8, last.d.length);
      last.d = d;
    } else b.push({ t, k: 'rx', d: u8.slice() });
    rec.joinAt = t;
  }
  function tx(conn, text) { const rec = conn && conn.rec; if (rec && !rec.held) rec.buf.push({ t: Date.now(), k: 'tx', d: String(text) }); }
  function note(conn, text) { const rec = conn && conn.rec; if (rec && !rec.held) rec.buf.push({ t: Date.now(), k: 'note', d: String(text) }); }

  function end(conn, why) {
    const rec = conn && conn.rec;
    if (!rec) return Promise.resolve();
    conn.rec = null;
    const t = Date.now();
    rec.buf.push({ t, k: 'end', d: why || 'closed' });
    rec.s.ended = t;
    rec.s.why = why || 'closed';
    return flush(rec).then(() => mirror(rec), () => {}).then(() => { live.delete(rec.sid); paintSoon(); });
  }

  // Write what has arrived since the last time, and the session's record with
  // its counts and heartbeat, in one transaction. A failed write keeps its
  // events for the next try and says why on the panel.
  function flush(rec) {
    if (rec.saving) return rec.saving.then(() => flush(rec));
    const ev = rec.buf;
    rec.buf = [];
    const s = Object.assign({}, rec.s, { beat: Date.now() });
    ev.forEach(e => {
      s.n++;
      if (e.k === 'rx') s.bytes += e.d.length;
      if (e.k === 'tx') s.sent++;
      if (e.k !== 'end') s.lastAt = e.t;
    });
    rec.saving = txn(['sessions', 'chunks'], 'readwrite', t => {
      if (ev.length) t.objectStore('chunks').add({ sid: s.id, ev });
      t.objectStore('sessions').put(s);
    }).then(() => {
      ['n', 'bytes', 'sent', 'lastAt', 'beat'].forEach(k => { rec.s[k] = s[k]; });
      if (err) { err = ''; paintSoon(); }
    }, e => {
      rec.buf = ev.concat(rec.buf);
      const why = (e && (e.name === 'QuotaExceededError' ? 'this computer\'s disk, or the browser\'s share of it, is full' : e.message)) || String(e);
      if (err !== why) { err = why; paintSoon(); }
    }).then(() => { rec.saving = null; });
    return rec.saving;
  }

  // One timer for every port being recorded: write each second what arrived,
  // the heartbeat every 15 s, the folder copy every 30 s. Stops with the last.
  function run() {
    if (timer) return;
    timer = setInterval(() => {
      if (!live.size) { clearInterval(timer); timer = null; return; }
      const now = Date.now(), beat = now - lastBeat >= BEAT_MS;
      if (beat) lastBeat = now;
      live.forEach(rec => { if (rec.buf.length || beat) flush(rec); });
      if (now - lastMirror >= MIRROR_MS) { lastMirror = now; live.forEach(rec => mirror(rec)); }
      if (beat) paintSoon();
    }, FLUSH_MS);
  }

  // Closing the page closes the port with it: write what is waiting and mark
  // each session ended. If the browser gives the page no time to finish, the
  // heartbeat says what happened the next time.
  function hook() {
    if (hooked || typeof window === 'undefined') return;
    hooked = true;
    window.addEventListener('pagehide', () => { live.forEach(rec => { if (rec.conn) end(rec.conn, 'the page was closed'); }); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') live.forEach(rec => flush(rec)); });
  }

  // Ask the browser to keep this site's storage when the disk fills, rather
  // than clearing it as a cache. Chrome grants it to a site used often or
  // installed, without asking anybody.
  function keep() {
    if (persisted || typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.persist) return;
    persisted = true;
    navigator.storage.persist().catch(() => {});
  }

  // ── reading back ──────────────────────────────────────────────────────────
  function sessions() {
    return txn(['sessions'], 'readonly', (t, out) => {
      const rq = t.objectStore('sessions').getAll();
      rq.onsuccess = () => { out.v = rq.result || []; };
    }).then(all => all.sort((a, b) => b.started - a.started));
  }

  // A session and everything in it, in order. A live one includes what has
  // arrived and is not written yet.
  function load(sid, storedOnly) {
    return txn(['sessions', 'chunks'], 'readonly', (t, out) => {
      const v = out.v = { s: null, events: [], lastKey: null };
      const a = t.objectStore('sessions').get(sid);
      a.onsuccess = () => { v.s = a.result || null; };
      const c = t.objectStore('chunks').index('sid').openCursor(IDBKeyRange.only(sid));
      c.onsuccess = () => {
        const cur = c.result;
        if (!cur) return;
        cur.value.ev.forEach(e => v.events.push(e));
        v.lastKey = cur.primaryKey;
        cur.continue();
      };
    }).then(v => {
      if (!v.s) throw new Error('that session is no longer kept');
      const rec = !storedOnly && live.get(sid);
      if (rec) { v.s = Object.assign({}, rec.s); v.events = v.events.concat(rec.buf); }
      return v;
    });
  }

  function removeSession(sid) {
    return txn(['sessions', 'chunks'], 'readwrite', t => {
      t.objectStore('sessions').delete(sid);
      const store = t.objectStore('chunks');
      const c = store.index('sid').openKeyCursor(IDBKeyRange.only(sid));
      c.onsuccess = () => { const cur = c.result; if (cur) { store.delete(cur.primaryKey); cur.continue(); } };
    });
  }

  // A session with no end whose heartbeat stopped more than a minute ago was
  // cut short: it is marked so, ended at the last thing it holds. One whose
  // heartbeat is fresh belongs to another tab, recording now.
  function recover(all) {
    const now = Date.now(), cut = [];
    all.forEach(s => {
      if (s.ended != null || live.has(s.id)) return;
      if (now - (s.beat || s.lastAt || s.started) < STALE_MS) { s.other = true; return; }
      s.cut = true; s.ended = s.lastAt || s.started; s.why = 'cut short';
      cut.push(s);
    });
    if (!cut.length) return Promise.resolve([]);
    return txn(['sessions'], 'readwrite', t => { cut.forEach(s => t.objectStore('sessions').put(s)); }).then(() => cut, () => cut);
  }

  // ── the file formats ──────────────────────────────────────────────────────
  function latin1(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    return s;
  }
  function bytesOf(str) {
    const u = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) u[i] = str.charCodeAt(i) & 255;
    return u;
  }
  function head(s) {
    return { floodnet: 'serial-log', v: 1, kind: s.kind, name: s.name, port: s.port || '', baud: s.baud == null ? null : s.baud,
      mode: s.mode || null, started: new Date(s.started).toISOString(), t0: s.started };
  }
  function jsonlLines(events) {
    return events.map(e => JSON.stringify(e.k === 'rx' ? { t: e.t, rx: latin1(e.d) } : e.k === 'tx' ? { t: e.t, tx: e.d }
      : e.k === 'end' ? { t: e.t, end: e.d } : { t: e.t, note: e.d })).join('\n') + (events.length ? '\n' : '');
  }
  function toJsonl(log) { return JSON.stringify(head(log.s)) + '\n' + jsonlLines(log.events); }

  const p2 = n => String(n).padStart(2, '0');
  function hms(t) { const d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()) + '.' + String(d.getMilliseconds()).padStart(3, '0'); }
  function ymd(t) { const d = new Date(t); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function stamp(t) { return ymd(t) + ' ' + hms(t).slice(0, 8); }
  // Bytes a person cannot read shown as ⟨hh⟩; line ends kept for splitting.
  function printable(s) { return s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\xff]/g, ch => '⟨' + ch.charCodeAt(0).toString(16).padStart(2, '0') + '⟩'); }

  function textHead(s) {
    return '# Flood-Net serial log — ' + s.name + (s.port ? ' (' + s.port + ')' : '') + '\n'
      + '# Started ' + stamp(s.started) + ' on this computer\'s clock' + (s.baud ? ', ' + s.baud + ' baud' : '') + '\n'
      + '# Each line: the time it arrived, then what the device sent. » is what was sent to it; -- is a note from Flood-Net.\n';
  }
  // `st` carries a line left open between calls, and the day, so a folder's
  // .txt can be written a piece at a time and read the same as in one go.
  function textLines(events, st) {
    let out = '';
    const day = t => { const d = ymd(t); if (d !== st.day) { if (st.open) { out += '\n'; st.open = false; } out += '# ' + d + '\n'; st.day = d; } };
    events.forEach(e => {
      day(e.t);
      if (e.k === 'rx') {
        printable(latin1(e.d)).split(/\r\n|\r|\n/).forEach((p, i) => {
          if (i > 0 && st.open) { out += '\n'; st.open = false; }
          if (!p) return;
          if (!st.open) { out += hms(e.t) + '  '; st.open = true; }
          out += p;
        });
        return;
      }
      if (st.open) { out += '\n'; st.open = false; }
      const text = String(e.d).replace(/[\r\n]+$/, '').replace(/\r\n|\r|\n/g, ' ⏎ ');
      out += hms(e.t) + (e.k === 'tx' ? '  » ' : e.k === 'end' ? '  -- session ended: ' : '  -- ') + text + '\n';
    });
    return out;
  }
  function toText(log) {
    const st = { open: false, day: null };
    let out = textHead(log.s) + textLines(log.events, st);
    if (st.open) out += '\n';
    if (log.s.cut) out += '# Cut short here — the session never closed (power cut or crash); nothing after this was received.\n';
    return out;
  }

  // A file to replay: one of ours (.jsonl), or anything else — a PuTTY log, a
  // card's Save log — as one block with no times in it, its device worked out
  // from what is in it the way a followed log's is.
  function parse(u8, name, modified) {
    const nl = u8.indexOf(10);
    const first = new TextDecoder().decode(u8.subarray(0, nl >= 0 ? nl : Math.min(u8.length, 4096)));
    let h = null;
    try { h = JSON.parse(first); } catch (_) { /* not ours */ }
    if (h && h.floodnet === 'serial-log') {
      const events = [];
      let bad = 0, ended = null;
      new TextDecoder().decode(u8).split('\n').slice(1).forEach(line => {
        if (!line.trim()) return;
        let o;
        try { o = JSON.parse(line); } catch (_) { bad++; return; }
        if (!o || typeof o.t !== 'number') { bad++; return; }
        if (typeof o.rx === 'string') events.push({ t: o.t, k: 'rx', d: bytesOf(o.rx) });
        else if (typeof o.tx === 'string') events.push({ t: o.t, k: 'tx', d: o.tx });
        else if (o.end != null) { events.push({ t: o.t, k: 'end', d: String(o.end) }); ended = o.t; }
        else if (o.note != null) events.push({ t: o.t, k: 'note', d: String(o.note) });
        else bad++;
      });
      const started = h.t0 || Date.parse(h.started) || (events[0] && events[0].t) || modified || Date.now();
      const s = { id: null, kind: KIND_LABEL[h.kind] ? h.kind : 'serial', name: h.name || 'Serial device', port: h.port || '', baud: h.baud,
        mode: h.mode, started, ended: ended, cut: ended == null, bytes: 0, sent: 0, n: events.length, lastAt: started, file: name, bad };
      events.forEach(e => { if (e.k === 'rx') s.bytes += e.d.length; if (e.k === 'tx') s.sent++; if (e.k !== 'end') s.lastAt = Math.max(s.lastAt, e.t); });
      return { s, events };
    }
    const t = modified || Date.now();
    const kind = typeof Serial !== 'undefined' && Serial.sniffKind ? Serial.sniffKind(u8.subarray(0, 65536)) : null;
    const k = kind && KIND_LABEL[kind] ? kind : 'serial';
    return { s: { id: null, kind: k, name: name || 'Log file', port: '', baud: null, mode: 'text', started: t, ended: t, cut: false,
      bytes: u8.length, sent: 0, n: 1, lastAt: t, file: name, untimed: true }, events: [{ t, k: 'rx', d: u8 }] };
  }

  function fileBase(s) {
    const d = new Date(s.started);
    return 'floodnet-serial-' + (s.kind === 'quansheng' ? 'radio' : s.kind || 'serial') + '-'
      + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
  }

  // ── the folder copy ───────────────────────────────────────────────────────
  function canFolder() { return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'; }

  function loadFolder() {
    if (!canFolder()) { folder.state = 'unsupported'; return Promise.resolve(); }
    return txn(['kv'], 'readonly', (t, out) => {
      const rq = t.objectStore('kv').get('folder');
      rq.onsuccess = () => { out.v = rq.result; };
    }).then(row => {
      if (!row || !row.handle) { folder.state = 'none'; return; }
      folder.handle = row.handle; folder.name = row.handle.name;
      return row.handle.queryPermission({ mode: 'readwrite' }).then(st => { folder.state = st; }, () => { folder.state = 'prompt'; });
    }).catch(() => {});
  }

  async function chooseFolder() {
    if (!canFolder()) return;
    let h;
    try {
      h = await window.showDirectoryPicker({ id: 'floodnet-serial-logs', mode: 'readwrite', startIn: 'documents' });
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      folder.msg = 'This browser would not let Flood-Net use a folder' + (e && e.name === 'NotAllowedError' || e && e.name === 'SecurityError'
        ? ' — on a managed computer the IT department may have switched that off.' : ' (' + ((e && e.message) || e) + ').')
        + ' Sessions are still saved in the browser; Download takes a copy of any of them.';
      paint();
      return;
    }
    folder.handle = h; folder.name = h.name; folder.state = 'granted'; folder.msg = '';
    try { await txn(['kv'], 'readwrite', t => { t.objectStore('kv').put({ k: 'folder', handle: h }); }); } catch (_) { /* kept for this visit */ }
    announce('Serial sessions will also be written to the folder ' + h.name);
    paint();
    catchUp();
  }

  // The browser lets a page write to a folder it was given only once it has
  // asked again in this visit, and only from a click. Called at the top of
  // Open / Connect's click as well as from the panel's Allow.
  function askFolder() {
    if (asked || !folder.handle || folder.state !== 'prompt') return;
    asked = true;
    folder.handle.requestPermission({ mode: 'readwrite' }).then(st => {
      folder.state = st;
      if (st === 'granted') catchUp();
      paint();
    }, () => {});
  }
  function allowFolder() { asked = false; askFolder(); }

  async function forgetFolder() {
    folder.handle = null; folder.name = ''; folder.state = 'none'; folder.msg = '';
    live.forEach(rec => { rec.files = null; });
    try { await txn(['kv'], 'readwrite', t => { t.objectStore('kv').delete('folder'); }); } catch (_) {}
    paint();
  }

  async function writeFile(name, text, append) {
    const fh = await folder.handle.getFileHandle(name, { create: true });
    if (!append) {
      const w = await fh.createWritable();
      await w.write(text); await w.close();
      return;
    }
    const size = (await fh.getFile()).size;
    const w = await fh.createWritable({ keepExistingData: true });
    await w.seek(size); await w.write(text); await w.close();
  }

  // Bring a session's two files up to date. The first time in a visit (or for a
  // session the folder missed) both are written whole from the database; after
  // that, a live session's new chunks are added to the ends.
  async function mirror(rec) {
    if (folder.state !== 'granted' || !folder.handle || rec.mirroring) return;
    rec.mirroring = true;
    try {
      if (rec.saving) await rec.saving;
      if (!rec.files) {
        const log = await load(rec.sid, true);
        const stored = log.events;
        const base = fileBase(log.s);
        rec.tstate = { open: false, day: null };
        await writeFile(base + '.jsonl', JSON.stringify(head(log.s)) + '\n' + jsonlLines(stored));
        await writeFile(base + '.txt', textHead(log.s) + textLines(stored, rec.tstate));
        rec.files = base; rec.mkey = log.lastKey;
      } else {
        const more = await chunksAfter(rec.sid, rec.mkey);
        if (more.events.length) {
          await writeFile(rec.files + '.jsonl', jsonlLines(more.events), true);
          await writeFile(rec.files + '.txt', textLines(more.events, rec.tstate), true);
          rec.mkey = more.lastKey;
        }
      }
      if (rec.s.ended != null) await markFiled(rec.sid);
      if (folder.msg) { folder.msg = ''; paintSoon(); }
    } catch (e) {
      folder.msg = 'Could not write to ' + folder.name + ': ' + ((e && e.message) || e) + ' — the session is still saved in the browser.';
      if (e && e.name === 'NotAllowedError') folder.state = 'prompt';
      rec.files = null;
      paintSoon();
    } finally { rec.mirroring = false; }
  }

  function chunksAfter(sid, key) {
    return txn(['chunks'], 'readonly', (t, out) => {
      const v = out.v = { events: [], lastKey: key };
      const c = t.objectStore('chunks').openCursor(key == null ? null : IDBKeyRange.lowerBound(key, true));
      c.onsuccess = () => {
        const cur = c.result;
        if (!cur) return;
        if (cur.value.sid === sid) { cur.value.ev.forEach(e => v.events.push(e)); v.lastKey = cur.primaryKey; }
        cur.continue();
      };
    });
  }

  function markFiled(sid) {
    return txn(['sessions'], 'readwrite', t => {
      const st = t.objectStore('sessions'), rq = st.get(sid);
      rq.onsuccess = () => { const s = rq.result; if (s) { s.fileN = s.n; st.put(s); } };
    });
  }

  // Everything the folder has not got: each ended session written whole, and
  // each live one started over.
  async function catchUp() {
    if (folder.state !== 'granted') return;
    live.forEach(rec => { rec.files = null; mirror(rec); });
    let all;
    try { all = await sessions(); } catch (_) { return; }
    for (const s of all) {
      if (s.ended == null || live.has(s.id) || (s.fileN || 0) >= s.n) continue;
      try {
        const log = await load(s.id);
        const base = fileBase(log.s);
        await writeFile(base + '.jsonl', toJsonl(log));
        await writeFile(base + '.txt', toText(log));
        await markFiled(s.id);
      } catch (e) {
        folder.msg = 'Could not write to ' + folder.name + ': ' + ((e && e.message) || e) + '.';
        break;
      }
    }
    refresh();
  }

  // ── the panel ─────────────────────────────────────────────────────────────
  function fmtBytes(n) { return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' kB' : (n / 1048576).toFixed(1) + ' MB'; }
  function fmtDur(ms) {
    let s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    return h ? h + ' h ' + m + ' min' : m ? m + ' min ' + s + ' s' : s + ' s';
  }
  function when(t) {
    try { return new Date(t).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch (_) { return stamp(t); }
  }
  function chip(text, meaning, cls) { return '<span class="ser-badge term-chip' + (cls ? ' ' + cls : '') + '" title="' + esc(meaning) + '">' + esc(text) + '</span>'; }
  function stateChip(s) {
    if (live.has(s.id)) return chip('● Recording', WORDS.recording, 'ok');
    if (s.other) return chip('● Recording elsewhere', WORDS.other, 'ok');
    if (s.cut) return chip('Cut short', WORDS.cut, 'warn');
    return chip('Saved', WORDS.saved, '');
  }
  function btn(label, call, extra) { return '<button type="button" class="ghost" onclick="SerialLog.' + call + '"' + (extra || '') + '>' + label + '</button>'; }

  function folderHtml() {
    if (folder.state === 'unsupported') return '';
    let line;
    if (folder.state === 'none') line = 'Also keep them as files in a folder on this computer, where File Explorer can find them: ' + btn('Choose a folder…', 'chooseFolder()');
    else if (folder.state === 'granted') line = '✓ Also writing each session into the folder <strong>' + esc(folder.name) + '</strong> as a .jsonl and a .txt file. '
      + btn('Change folder…', 'chooseFolder()') + btn('Stop using it', 'forgetFolder()');
    else line = '<span class="txt-warn">The browser needs your OK, once this visit, before Flood-Net writes into the folder <strong>' + esc(folder.name) + '</strong> again.</span> '
      + '<button type="button" class="primary" onclick="SerialLog.allowFolder()">Allow</button> ' + btn('Stop using it', 'forgetFolder()')
      + ' <span class="small">(Opening a COM port asks too.) Sessions are being saved in the browser meanwhile.</span>';
    return '<p class="slog-folder">' + termHtml('Folder', WORDS.folder) + ': ' + line + '</p>'
      + (folder.msg ? '<p class="slog-msg txt-warn">' + esc(folder.msg) + '</p>' : '');
  }

  function rowHtml(s) {
    const id = esc(s.id), lv = live.has(s.id) ? live.get(s.id).s : s;
    return '<tr><td>' + esc(when(s.started)) + '</td><td>' + esc(s.name) + (s.port ? '<div class="small qs-dim">' + esc(s.port) + '</div>' : '') + '</td>'
      + '<td>' + fmtDur((lv.lastAt || s.started) - s.started) + '</td><td>' + fmtBytes(lv.bytes || 0) + '</td><td>' + stateChip(s) + '</td>'
      + '<td class="slog-acts">' + btn('View', 'show(\'' + id + '\')', ' aria-label="View the session of ' + esc(when(s.started)) + ' as text"')
      + btn('Replay', 'replay(\'' + id + '\')', ' aria-label="Replay the session of ' + esc(when(s.started)) + '"')
      + btn('.jsonl', 'download(\'' + id + '\',\'jsonl\')', ' title="' + esc(WORDS.jsonl) + '" aria-label="Download the session of ' + esc(when(s.started)) + ' to replay later"')
      + btn('.txt', 'download(\'' + id + '\',\'txt\')', ' title="' + esc(WORDS.txt) + '" aria-label="Download the session of ' + esc(when(s.started)) + ' as text"')
      + (live.has(s.id) || s.other ? '' : btn('Delete…', 'remove(\'' + id + '\')', ' aria-label="Delete the session of ' + esc(when(s.started)) + '"'))
      + '</td></tr>';
  }

  function viewHtml() {
    if (!view) return '';
    const s = view.log.s;
    const lines = view.text.split('\n');
    const f = view.filter.trim().toLowerCase();
    const shown = f ? lines.filter(l => l.toLowerCase().indexOf(f) >= 0) : lines;
    const cut = shown.length > VIEW_MAX;
    return '<div class="slog-view" id="slog-view">'
      + '<div class="panel-header"><h3 id="slog-view-h">' + esc(s.name) + ' — ' + esc(when(s.started)) + ' · ' + fmtDur((s.lastAt || s.started) - s.started) + '</h3>'
      + '<div class="button-group">' + (view.sid ? btn('Replay', 'replay(\'' + esc(view.sid) + '\')') + btn('Download .txt', 'download(\'' + esc(view.sid) + '\',\'txt\')') : btn('Replay', 'replayFile()'))
      + btn('Close', 'closeView()') + '</div></div>'
      + '<label class="slog-filter">Show only lines with <input type="search" id="slog-filter" value="' + esc(view.filter) + '" oninput="SerialLog.filter(this.value)" placeholder="e.g. DEC or 2088"></label>'
      + '<pre class="slog-text" role="region" tabindex="0" aria-labelledby="slog-view-h">' + esc((cut ? shown.slice(0, VIEW_MAX) : shown).join('\n')) + '</pre>'
      + '<p class="small qs-dim" id="slog-view-count">' + (cut ? 'Showing the first ' + VIEW_MAX.toLocaleString() + ' of ' : 'Showing ') + shown.length.toLocaleString() + ' line'
      + (shown.length === 1 ? '' : 's') + (f ? ' with “' + esc(view.filter) + '” (of ' + lines.length.toLocaleString() + ')' : '') + (cut ? ' — download the .txt for all of it.' : '.') + '</p>'
      + '</div>';
  }

  function wordsHtml() {
    const pairs = [['Recording', WORDS.recording], ['Saved', WORDS.saved], ['Cut short', WORDS.cut], ['Recording elsewhere', WORDS.other],
      ['Length', WORDS.length], ['Size', WORDS.size], ['Folder', WORDS.folder], ['Replay', WORDS.replay], ['.jsonl', WORDS.jsonl], ['.txt', WORDS.txt],
      ["Don't save", WORDS.hold]];
    return '<details class="slog-words"><summary>What the words on this panel mean</summary><dl>'
      + pairs.map(([w, m]) => '<dt>' + esc(w) + '</dt><dd>' + esc(m) + '</dd>').join('') + '</dl></details>';
  }

  function panelHtml() {
    if (!supported) return '<section class="panel slog"><h2>Saved sessions</h2><p class="txt-warn">This browser keeps no database for pages, so sessions cannot be saved as they happen. Use each card\'s Save log.</p></section>';
    const rows = list || [];
    const cut = recovered.length;
    return '<section class="panel slog" aria-labelledby="slog-h">'
      + '<div class="panel-header"><h2 id="slog-h">Saved sessions</h2><div class="button-group">'
      + btn('Open a log file…', 'openFile()', ' title="Replay a .jsonl this panel saved, here or on another computer — or read any other serial log, such as one PuTTY wrote"')
      + '</div></div>'
      + '<p class="sub">Every COM-port session on this tab is saved on this computer as it happens — what the device sent, what was sent to it, and when — '
      + 'about once a second, so a power cut or a crash loses at most the last second. There is nothing to press: it starts when a port opens and stops when it closes. '
      + '<strong>What you type into a device is saved too — a password or a code included.</strong> Tick ' + termHtml("Don't save", WORDS.hold) + ' on a card before typing one. '
      + 'Sessions stay in this browser on this computer until you delete them, and are not sent anywhere. '
      + termHtml('Replay', WORDS.replay) + ' plays one back into a card of its own, to see what went on in the field.</p>'
      + (cut ? '<p class="slog-recovered txt-warn" role="status">' + cut + ' session' + (cut === 1 ? '' : 's') + ' did not close normally (a power cut, a crash or the browser being killed). '
        + 'Everything up to the last second before that is kept — marked ' + termHtml('Cut short', WORDS.cut) + ' below. '
        + btn('OK', 'ackRecovered()') + '</p>' : '')
      + (err ? '<p class="slog-msg txt-bad" role="alert">Could not save the latest serial data: ' + esc(err) + '. It is held in memory and tried again every second.</p>' : '')
      + folderHtml()
      + (rows.length
        ? '<div class="table-wrap medium" role="region" tabindex="0" aria-labelledby="slog-h"><table class="qs-table slog-table">'
          + '<caption class="sr-only">Saved serial sessions, newest first</caption><thead><tr>'
          + '<th scope="col">Started</th><th scope="col">Device</th><th scope="col">' + termHtml('Length', WORDS.length) + '</th>'
          + '<th scope="col">' + termHtml('Size', WORDS.size) + '</th><th scope="col">State</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>'
          + '<tbody>' + rows.map(rowHtml).join('') + '</tbody></table></div>'
        : '<p class="qs-dim">' + (list ? 'No sessions saved yet — open a COM port on a card above and it is saved here as it runs.' : 'Reading the saved sessions…') + '</p>')
      + viewHtml()
      + wordsHtml()
      + '<input type="file" id="slog-file" hidden accept=".jsonl,.log,.txt,.csv,.dat,text/plain,application/json" aria-label="Serial log file to open" onchange="SerialLog.onFile(this)">'
      + '</section>';
  }

  function paint() {
    const host = typeof document !== 'undefined' && document.getElementById('slog-panel');
    if (!host) return;
    const filt = document.getElementById('slog-filter'), hadFocus = filt && document.activeElement === filt;
    host.innerHTML = panelHtml();
    if (hadFocus) { const f = document.getElementById('slog-filter'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }
  }
  function paintSoon() {
    if (paintQueued) return;
    paintQueued = true;
    setTimeout(() => { paintQueued = false; refresh(); }, 50);
  }
  function refresh() {
    if (!supported) { paint(); return Promise.resolve(); }
    return sessions().then(all => {
      all.forEach(s => { if (s.ended == null && !live.has(s.id) && Date.now() - (s.beat || s.started) < STALE_MS) s.other = true; });
      list = all;
      paint();
    }, e => { err = (e && e.message) || String(e); paint(); });
  }

  // ── actions ───────────────────────────────────────────────────────────────
  function init() {
    paint();
    if (!supported) return;
    if (inited) { refresh(); return; }
    inited = true;
    sessions().then(recover).then(cut => { recovered = cut; return loadFolder(); }).then(() => {
      if (recovered.length) announce(recovered.length + ' serial session' + (recovered.length === 1 ? '' : 's') + ' recovered after ending without being closed');
      if (folder.state === 'granted') catchUp(); else refresh();
    }, e => { err = (e && e.message) || String(e); paint(); });
  }
  function ackRecovered() { recovered = []; paint(); }

  async function show(sid) {
    try {
      const log = await load(sid);
      view = { sid, log, text: toText(log), filter: '' };
    } catch (e) { err = (e && e.message) || String(e); }
    paint();
    const v = document.getElementById('slog-view');
    if (v) { v.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); const pre = v.querySelector('.slog-text'); if (pre) pre.focus({ preventScroll: true }); }
  }
  function filter(text) {
    if (!view) return;
    view.filter = text;
    paint();
  }
  function closeView() { view = null; paint(); }

  async function download(sid, as) {
    try {
      const log = await load(sid);
      const base = fileBase(log.s);
      if (as === 'txt') dlText(base + '.txt', toText(log), 'text/plain');
      else dlText(base + '.jsonl', toJsonl(log), 'application/x-ndjson');
    } catch (e) { err = (e && e.message) || String(e); paint(); }
  }

  async function remove(sid) {
    const s = (list || []).find(x => x.id === sid);
    const ok = await confirmDialog({ title: 'Delete this saved serial session?',
      message: (s ? s.name + ', ' + when(s.started) + ', ' + fmtDur((s.lastAt || s.started) - s.started) + '. ' : '')
        + 'It goes from this browser for good. ' + (folder.state === 'granted' ? 'Its files in ' + folder.name + ' are left where they are.' : 'Download it first if you may want it.'),
      confirm: 'Delete', danger: true });
    if (!ok) return;
    try { await removeSession(sid); } catch (e) { err = (e && e.message) || String(e); }
    if (view && view.sid === sid) view = null;
    refresh();
  }

  async function replay(sid) {
    try {
      const log = await load(sid);
      SerialReplay.open(log);
    } catch (e) { err = (e && e.message) || String(e); paint(); }
  }

  function openFile() { const el = document.getElementById('slog-file'); if (el) { el.value = ''; el.click(); } }
  async function onFile(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;
    try {
      const log = parse(new Uint8Array(await file.arrayBuffer()), file.name, file.lastModified);
      view = { sid: null, log, text: toText(log), filter: '' };
      paint();
      SerialReplay.open(log);
    } catch (e) { err = 'Could not read ' + file.name + ': ' + ((e && e.message) || e); paint(); }
  }
  function replayFile() { if (view && view.log) SerialReplay.open(view.log); }

  return {
    init, start, rx, tx, note, hold, end, flushAll: () => Promise.all(Array.from(live.values()).map(flush)),
    askFolder, allowFolder, chooseFolder, forgetFolder, show, filter, closeView, download, remove, replay, openFile, onFile, replayFile, ackRecovered,
    // for serial-replay.js and the tests
    load, sessions, parse, toJsonl, toText, fileBase, recording: () => live.size, WORDS,
  };
})();

if (typeof window !== 'undefined') window.SerialLog = SerialLog;
