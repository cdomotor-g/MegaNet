// MegaNet — base-station-usb.js
//
//   BsUsb   EXPERIMENT: flash a Raspberry Pi 5's or Pi 4 B's SD card through the
//           Pi's own USB-C port, from the browser, with no card reader and no
//           Raspberry Pi Imager. A panel of its own under the Add a base station
//           guide, which does not depend on it.
//
// It has never been run against a real Pi. Everything here is checked only
// against the pretend Pi in test/base-station-usb.mjs, and the panel says so.
//
// How it goes on a Pi 5. One powered up with its button held waits on USB
// instead of starting (vendor 0a5c, product 2712). It is not a disk, so WebUSB
// may talk to it. Three devices appear in turn, all of them the same Pi:
//   1. its boot ROM, which takes a small loader (bootcode5.bin);
//   2. that loader, which asks for files by name: we serve Raspberry Pi's
//      bootfiles.bin, config.txt and boot.img, a small Linux;
//   3. that Linux, which speaks fastboot (18d1:4e40) and writes the card.
// The image then goes over in Android sparse pieces, and the guide's settings
// file is put on bootfs the same way.
//
// The protocol was written from Raspberry Pi Imager 2.1's own source
// (src/rpiboot and src/fastboot, Apache-2.0, © Raspberry Pi Ltd) and usbboot
// (Apache-2.0). No code of theirs is copied here, and their files are not kept
// in this repository: they are fetched from Raspberry Pi's own, at fixed
// commits, and refused unless their SHA-256 is the one below.
//
// A Pi 4 B has no button to hold. Raspberry Pi's own way to have one wait on USB
// blows a fuse in it, for good, so that is not offered. Instead a Pi 4 that is
// already running puts Raspberry Pi's Linux on its card beside its own and is
// told to start it once (tools/pi4-usb.sh, their "tryboot"). It then turns up
// here as device 3, and the rest is the same. So it needs a card that works.
// A Pi 3 B cannot do any of it.
// Only an SD card: a Pi with other drives attached keeps them out of the list.
//
// The settings file holds passwords. It goes from the guide's memory down the
// cable, never to a server, storage or a log.
//
// After base-station-setup.js (the settings it puts on), before base-stations.js,
// whose tab draws the empty #bsu-panel this fills.

const BsUsb = (function () {
  const RAW = 'https://raw.githubusercontent.com/raspberrypi/';
  const FILES = [
    { name: 'bootfiles.bin', url: RAW + 'usbboot/7def881b7caade5044528a886d5d7c84b64d9ec3/firmware/bootfiles.bin',
      sha: '77bb80cbd6b11909c32cf8ca7d890a02052c6681e01e3380dbc48997429c3b06' },
    { name: 'config.txt', url: RAW + 'usbboot/7def881b7caade5044528a886d5d7c84b64d9ec3/mass-storage-gadget64/config.txt',
      sha: 'f74a9db07cd32f418e25754134840b138486e39cda2a4e536042b86c5c67b687' },
    { name: 'boot.img', url: RAW + 'rpi-sb-provisioner/1ea2a1b014be3a8ef0aecb46e7f0abe94b7aa576/host-support/fastboot-gadget-pi5-family.img',
      sha: '905c806284ddf83a4e09befe7a0f32b0f478e468c2507b18e294e9d26493276b' },
  ];
  const XZ_LIB = 'vendor/xz-decompress/xz-decompress.min.js';
  const BROADCOM = 0x0a5c, PI5 = 0x2712, PI4 = 0x2711;
  const OTHERS = { 0x2711: 'a Pi 4, 400 or Compute Module 4', 0x2764: 'a Pi 2, 3 or Compute Module 3', 0x2763: 'a Pi Zero, 1 A+ or Compute Module 1' };
  const GADGET = { vendorId: 0x18d1, productId: 0x4e40 };
  const FILTERS = [{ vendorId: BROADCOM, productId: PI5 }].concat(Object.keys(OTHERS).map(k => ({ vendorId: BROADCOM, productId: Number(k) })), [GADGET]);
  const CHUNK = 16384;
  const PI4_GET = 'curl -fsSLO https://floodwarning.net/tools/pi4-usb.sh\nsudo bash pi4-usb.sh';
  const MOUNT = '/mnt/bootfs';
  const SEGMENT_MAX = 32 * 1024 * 1024;
  const BLOCK = 4096;
  const hex = u8 => Array.from(u8, b => b.toString(16).padStart(2, '0')).join('');
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // WebUSB never gives up on its own. Whoever sees this must drop the device:
  // the transfer it was waiting on is still outstanding.
  function within(p, ms, what) {
    let t;
    return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('the Pi stopped answering (' + what + ')')), ms); })]).finally(() => clearTimeout(t));
  }

  // ── Raspberry Pi's boot files ────────────────────────────────────────────

  // The few parts of a tar file this one uses: plain files with short names.
  function untar(u8) {
    const out = new Map(), txt = (a, n) => new TextDecoder().decode(u8.subarray(a, a + n)).split('\0')[0];
    for (let at = 0; at + 512 <= u8.length && u8[at];) {
      const size = parseInt(txt(at + 124, 12).trim() || '0', 8);
      if (!isFinite(size) || at + 512 + size > u8.length) throw new Error('the boot files are damaged');
      const kind = u8[at + 156];
      if (kind === 0 || kind === 48) out.set(txt(at, 100).replace(/^\.\//, ''), u8.subarray(at + 512, at + 512 + size));
      at += 512 + Math.ceil(size / 512) * 512;
    }
    return out;
  }

  async function bootFiles(get, tell) {
    const got = new Map();
    for (const f of FILES) {
      tell('Fetching Raspberry Pi\'s start-up files…');
      const r = await get(f.url);
      if (!r.ok) throw new Error('Raspberry Pi\'s start-up file ' + f.name + ' could not be fetched (HTTP ' + r.status + ')');
      const u8 = new Uint8Array(await r.arrayBuffer());
      if (hex(new Uint8Array(await crypto.subtle.digest('SHA-256', u8))) !== f.sha) throw new Error('Raspberry Pi\'s start-up file ' + f.name + ' is not the one expected, so it was not used');
      got.set(f.name, u8);
    }
    return pack(got);
  }
  // Asked for by bare name; the archive keeps a folder for each chip.
  function pack(got) {
    const tar = untar(got.get('bootfiles.bin'));
    const find = n => tar.get(n) || (n.includes('/') ? null : tar.get('2712/' + n)) || got.get(n) || null;
    if (!find('bootcode5.bin')) throw new Error('the boot files hold no loader for a Pi 5');
    return { find };
  }

  // ── stages 1 and 2: the boot ROM and its loader ──────────────────────────

  const vendorReq = len => ({ requestType: 'vendor', recipient: 'device', request: 0, value: len & 0xffff, index: len >>> 16 });

  async function openDev(dev) {
    try {
      if (!dev.opened) await dev.open();
      if (!dev.configuration) await dev.selectConfiguration(1);
    } catch (err) { throw Object.assign(new Error('this computer would not open it (' + (err && err.message) + ')'), { driver: true }); }
  }
  // One interface means the first; more means the second (Imager's own rule).
  async function claim(dev, first) {
    const list = dev.configuration.interfaces;
    const i = first || list.length === 1 ? list[0] : list[1];
    const alt = i.alternate || i.alternates[0];
    const end = d => alt.endpoints.find(e => e.type === 'bulk' && e.direction === d);
    if (!end('out')) throw new Error('it does not look like a waiting Pi');
    try { await dev.claimInterface(i.interfaceNumber); }
    catch (err) { throw Object.assign(new Error('another program is using it (' + (err && err.message) + ')'), { driver: true }); }
    return { out: end('out').endpointNumber, in: end('in') ? end('in').endpointNumber : 0, packet: end('in') ? end('in').packetSize || 512 : 512 };
  }

  async function announceSize(dev, n) {
    const r = await within(dev.controlTransferOut(vendorReq(n)), 10000, 'size');
    if (r.status !== 'ok') throw new Error('the Pi refused a transfer');
  }
  async function bulkOut(dev, ep, u8, seen) {
    for (let at = 0; at < u8.length; at += CHUNK) {
      const part = u8.subarray(at, at + CHUNK);
      const r = await within(dev.transferOut(ep, part), 30000, 'data');
      if (r.status !== 'ok' || r.bytesWritten !== part.length) throw new Error('a transfer to the Pi was cut short');
      if (seen) seen(part.length);
    }
  }
  async function epWrite(dev, ep, u8) { await announceSize(dev, u8.length); if (u8.length) await bulkOut(dev, ep, u8); }

  // 0 or 3 as the serial number's index is the ROM; anything else its loader.
  async function serialIndex(dev) {
    const r = await within(dev.controlTransferIn({ requestType: 'standard', recipient: 'device', request: 6, value: 0x0100, index: 0 }, 18), 5000, 'descriptor');
    if (r.status !== 'ok' || !r.data || r.data.byteLength < 17) throw new Error('the Pi did not say what it is');
    return r.data.getUint8(16);
  }

  async function sendLoader(dev, code) {
    const ep = await claim(dev);
    const head = new Uint8Array(24);                       // length, then an empty signature
    new DataView(head.buffer).setInt32(0, code.length, true);
    await epWrite(dev, ep.out, head);
    await epWrite(dev, ep.out, code);
    await wait(1000);
    // The Pi restarts now and often never answers this, which is as it should be.
    try { await within(dev.controlTransferIn(vendorReq(4), 4), 5000, 'loader'); } catch (_) { /* it has gone */ }
  }

  // Answers the loader until it says it is done, or leaves to start what it was given.
  async function serve(dev, find, tell) {
    const ep = await claim(dev);
    let served = 0, bad = 0;
    for (;;) {
      let msg = null;
      try {
        const r = await within(dev.controlTransferIn(vendorReq(260), 260), 20000, 'file request');
        if (r.status === 'ok' && r.data && r.data.byteLength >= 4) msg = r.data;
      } catch (err) {
        if (served) return served;                         // it left with what it needed
        throw err;
      }
      const cmd = msg ? msg.getInt32(0, true) : -1;
      const raw = msg ? new Uint8Array(msg.buffer, msg.byteOffset + 4, msg.byteLength - 4) : new Uint8Array(0);
      const end = raw.indexOf(0), name = raw.subarray(0, end < 0 ? raw.length : end);
      if (cmd < 0 || cmd > 2 || name.some(b => b < 0x20 || b > 0x7e)) {
        if (++bad > 5) { if (served) return served; throw new Error('the Pi asked for something unreadable'); }
        await wait(1000);
        continue;
      }
      bad = 0;
      const n = new TextDecoder().decode(name);
      if (cmd === 2) return served;
      if (!n) { await announceSize(dev, 0); return served; }
      const file = n[0] === '*' ? null : find(n);          // *NAME is the Pi reporting about itself
      if (cmd === 0) { await announceSize(dev, file ? file.length : 0); continue; }
      if (file) { tell('Starting the Pi: ' + n); served++; }
      await epWrite(dev, ep.out, file || new Uint8Array(0));
    }
  }

  // ── stage 3: fastboot ────────────────────────────────────────────────────

  async function fastboot(dev) {
    const ep = await claim(dev, true);
    if (!ep.in) throw new Error('it does not look like a waiting Pi');
    const enc = new TextEncoder(), dec = new TextDecoder();
    async function reply(ms, what) {
      for (;;) {
        const r = await within(dev.transferIn(ep.in, ep.packet), ms, what);
        const t = r.status === 'ok' && r.data ? dec.decode(r.data) : '';
        const kind = t.slice(0, 4), text = t.slice(4).replace(/\0+$/, '');
        if (kind === 'INFO' || kind === 'TEXT') continue;
        if (kind === 'OKAY') return { ok: true, text };
        if (kind === 'DATA') return { data: parseInt(text.slice(0, 8), 16), text };
        return { ok: false, text: text || 'no reason given' };
      }
    }
    async function ask(cmd, ms) {
      const r = await within(dev.transferOut(ep.out, enc.encode(cmd)), 10000, cmd);
      if (r.status !== 'ok') throw new Error('the Pi refused a command');
      return reply(ms || 10000, cmd.split(':')[0]);
    }
    async function must(cmd, ms) {
      const r = await ask(cmd, ms);
      if (!r.ok) throw new Error('the Pi said no to “' + cmd.split(/[ :]/).slice(0, 2).join(' ') + '”: ' + r.text);
      return r.text;
    }
    async function download(u8, seen) {
      const r = await ask('download:' + u8.length.toString(16).padStart(8, '0'));
      if (r.data !== u8.length) throw new Error('the Pi would not take the data: ' + r.text);
      await bulkOut(dev, ep.out, u8, seen);
      const done = await reply(60000, 'data');
      if (!done.ok) throw new Error('the Pi did not take the data: ' + done.text);
    }
    async function readFile(at) {
      await must('oem upload-file ' + at, 30000);
      const r = await ask('upload');
      if (!(r.data >= 0 && r.data < 1 << 20)) throw new Error('the Pi would not read the file back');
      const out = new Uint8Array(r.data);
      for (let n = 0; n < out.length;) {
        const x = await within(dev.transferIn(ep.in, Math.min(CHUNK, Math.ceil((out.length - n) / ep.packet) * ep.packet)), 10000, 'file');
        if (x.status !== 'ok' || !x.data || !x.data.byteLength) throw new Error('the file came back cut short');
        out.set(new Uint8Array(x.data.buffer, x.data.byteOffset, Math.min(x.data.byteLength, out.length - n)), n);
        n += x.data.byteLength;
      }
      await reply(10000, 'file');
      return out;
    }
    // The USB numbers are borrowed from Google's phones. Only a Pi knows this
    // question, so nothing is ever written to a device that cannot answer it.
    const drives = await ask('getvar:block-devices');
    if (!drives.ok) throw new Error('that is not a Raspberry Pi, so nothing was sent to it');
    return { ask, must, download, readFile, drives: drives.text.split(',').map(x => x.trim()).filter(Boolean) };
  }

  async function cards(fb) {
    const out = [];
    for (const d of fb.drives) {
      const type = await fb.ask('getvar:block-device-type:' + d), size = await fb.ask('getvar:block-device-size:' + d);
      if (/^mmcblk\d+$/.test(d) && !(type.ok && type.text === 'emmc')) out.push({ dev: d, size: size.ok ? Number(size.text) || 0 : 0 });
    }
    return out;
  }

  // ── the image, as Android sparse pieces ──────────────────────────────────
  //
  // Each piece says where it starts by skipping what went before, so it stands
  // alone. A block of one repeated value is sent as that value; empty blocks
  // are written as zeros, not skipped, because the card may hold an old system.

  function sparse(max) {
    const RAW_T = 0xcac1, FILL = 0xcac2, SKIP = 0xcac3;
    const out = new Uint8Array(max), dv = new DataView(out.buffer);
    const part = new Uint8Array(BLOCK), words = new Uint32Array(part.buffer);
    let fill = 0, done = 0, at, chunks, blocks, run;
    function head(type, n, bytes, pos) {
      dv.setUint16(pos, type, true); dv.setUint16(pos + 2, 0, true); dv.setUint32(pos + 4, n, true); dv.setUint32(pos + 8, 12 + bytes, true);
    }
    function begin() {
      at = 28; chunks = 0; blocks = done; run = null;
      if (done) { head(SKIP, done, 0, at); at += 12; chunks++; }
    }
    function endRun() {
      if (!run) return;
      head(run.type, run.n, run.type === RAW_T ? run.n * BLOCK : 4, run.pos);
      chunks++; run = null;
    }
    function piece() {
      endRun();
      if (blocks === done) return null;
      dv.setUint32(0, 0xed26ff3a, true); dv.setUint16(4, 1, true); dv.setUint16(6, 0, true); dv.setUint16(8, 28, true); dv.setUint16(10, 12, true);
      dv.setUint32(12, BLOCK, true); dv.setUint32(16, blocks, true); dv.setUint32(20, chunks, true); dv.setUint32(24, 0, true);
      done = blocks;
      const u8 = out.slice(0, at);
      begin();
      return u8;
    }
    function block() {
      const v = words[0];
      let same = true;
      for (let i = 1; i < 1024; i++) if (words[i] !== v) { same = false; break; }
      const type = same ? FILL : RAW_T;
      const joins = run && run.type === type && (type === RAW_T || run.v === v);
      let ready = null;
      if (at + (joins ? 0 : 12) + (same ? (joins ? 0 : 4) : BLOCK) > max) ready = piece();
      if (!run || run.type !== type || (same && run.v !== v)) { endRun(); run = { type, v, n: 0, pos: at }; at += 12; if (same) { dv.setUint32(at, v, true); at += 4; } }
      if (!same) { out.set(part, at); at += BLOCK; }
      run.n++; blocks++;
      return ready;
    }
    begin();
    return {
      // A generator, so a piece is sent before the next is built.
      * feed(u8) {
        for (let i = 0; i < u8.length;) {
          const n = Math.min(BLOCK - fill, u8.length - i);
          part.set(u8.subarray(i, i + n), fill);
          fill += n; i += n;
          if (fill === BLOCK) { fill = 0; const r = block(); if (r) yield r; }
        }
      },
      * finish() {
        if (fill) { part.fill(0, fill); fill = 0; const r = block(); if (r) yield r; }
        const r = piece(); if (r) yield r;
      },
      bytes: () => blocks * BLOCK + fill,
    };
  }

  const isXz = u8 => hex(u8.subarray(0, 6)) === 'fd377a585a00';

  // The file's bytes as they go on the card, and how far through the file we are.
  async function imageStream(file, seen, Xz) {
    const xz = isXz(new Uint8Array(await file.slice(0, 6).arrayBuffer()));
    let read = 0;
    const counted = file.stream().pipeThrough(new TransformStream({ transform(c, ctl) { read += c.byteLength; seen(read); ctl.enqueue(c); } }));
    return xz ? new Xz(counted) : counted;
  }
  // Sector one of any card image: the boot mark, and a first partition a Pi can start from.
  function looksLikeImage(u8) {
    return u8.length >= 512 && u8[510] === 0x55 && u8[511] === 0xaa && (u8[450] === 0x0c || u8[450] === 0x0b || u8[450] === 0xee);
  }

  async function flash(fb, card, file, o) {
    const cap = await fb.ask('getvar:max-download-size');
    const max = Math.max(65536, Math.min(Number(cap.ok ? cap.text : 0) || SEGMENT_MAX, SEGMENT_MAX));
    const enc = sparse(max);
    const reader = (await imageStream(file, o.seen, o.Xz)).getReader();
    let head = new Uint8Array(0), looked = false;
    const send = async pieces => {
      for (const p of pieces) {
        if (o.stopped()) throw Object.assign(new Error('stopped'), { stopped: true });
        if (card.size && enc.bytes() > card.size) throw new Error('the image is bigger than the card');
        await fb.download(p);
        await fb.must('flash:' + card.dev, 180000);
      }
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        let u8 = value;
        if (!looked) {                                     // nothing is written before this is known
          const j = new Uint8Array(head.length + u8.length); j.set(head); j.set(u8, head.length); head = j;
          if (head.length < 512) continue;
          if (!looksLikeImage(head)) throw new Error('that file is not a card image');
          looked = true; u8 = head;
        }
        if (o.stopped()) throw Object.assign(new Error('stopped'), { stopped: true });
        await send(enc.feed(u8));
      }
      if (!looked) throw new Error('that file is not a card image');
      await send(enc.finish());
    } catch (err) { try { await reader.cancel(); } catch (_) { /* already over */ } throw err; }
    return enc.bytes();
  }

  // The settings onto bootfs, and read back. Mounting it proves the image arrived.
  async function settings(fb, card, name, text) {
    const u8 = new TextEncoder().encode(text), at = MOUNT + '/' + name;
    await fb.must('oem mount ' + card.dev + 'p1 ' + MOUNT + ' vfat', 30000);
    try {
      if (text) {
        await fb.download(u8);
        await fb.must('oem download-file ' + at, 30000);
        const back = await fb.readFile(at);
        if (back.length !== u8.length || u8.some((b, i) => back[i] !== b)) throw new Error('the settings did not read back the same');
      }
    } catch (err) { try { await fb.must('oem umount ' + MOUNT, 5000); } catch (_) { /* the first fault is the one to tell */ } throw err; }
    await fb.must('oem umount ' + MOUNT, 60000);
  }

  // ── the panel ────────────────────────────────────────────────────────────

  let s = fresh();
  let filesOnce = null;
  function fresh() { return { open: false, model: 'pi5', file: null, say: null, busy: false, writing: false, dev: null, fb: null, cards: null, part: 0, stop: false, steps: [] }; }
  const usb = () => (typeof navigator !== 'undefined' && navigator.usb) || null;
  const btn = (label, onclick, cls, off) => '<button type="button"' + (cls ? ' class="' + cls + '"' : '') + (off ? ' disabled' : '') + ' onclick="BsUsb.' + onclick + '">' + label + '</button>';
  const gb = n => (n / 1e9).toFixed(n < 1e10 ? 1 : 0) + ' GB';

  function html(canUsb) {
    if (!s.open) return '';
    const windows = typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent);
    const ready = typeof BsSetup !== 'undefined' ? BsSetup._settings() : null;
    const li = (icon, t) => '<li><span aria-hidden="true">' + icon + '</span><span>' + t + '</span></li>';
    let h = '<div class="panel bss" aria-labelledby="bsu-h"><div class="panel-header"><h2 id="bsu-h" tabindex="-1">🧪 Flash a Pi over its USB cable</h2>'
      + btn('Close', 'close()', 'exp-btn-sm', s.busy) + '</div>'
      + '<p class="qsf-say warn"><b>Experiment.</b> This has never been tried on a real Pi. Use a spare Pi and a card you can lose. The guide above is the way to set up a real base station.</p>'
      + '<p class="small"><b>Pi 5 and Pi 4 B only.</b> A Pi 3 B, 3 B+, 2 or 1 B cannot do this.</p>';
    if (!canUsb) return h + '<p class="qsf-say">This needs Chrome or Edge on a computer.</p></div>';
    h += '<h3>1. The image</h3><p>Download the <b>arm64</b> image from <a href="https://github.com/cdomotor-g/RPi_ALERT/releases/latest" target="_blank" rel="noopener">the RPi ALERT releases</a>, then choose it. It can stay as .img.xz.</p>'
      + '<p><input type="file" id="bsu-file" aria-label="Card image" accept=".xz,.img" onchange="BsUsb.pick(this.files[0])"' + (s.busy ? ' disabled' : '') + '>' + (s.file ? ' ✓ ' + esc(s.file.name) + ' (' + Math.round(s.file.size / 1e6) + ' MB)' : '') + '</p>'
      + '<h3>2. The Pi</h3><div class="button-group bss-which" role="group" aria-label="Which Pi">' + ['pi5', 'pi4'].map(m => '<button type="button" aria-pressed="' + (s.model === m) + '"' + (s.busy ? ' disabled' : '') + ' onclick="BsUsb.model(\'' + m + '\')">' + (m === 'pi5' ? 'Pi 5' : 'Pi 4 B') + '</button>').join('') + '</div>'
      + '<ol class="bss-do">'
      + (s.model === 'pi5' ? li('💾', 'The microSD card in the <b>Pi</b>, and no power or cable yet.')
        + li('🔘', '<b>Hold the Pi\'s power button down.</b>')
        + li('🔌', 'Still holding it, run a USB-C <b>data</b> cable from the Pi\'s power socket to this computer. Then let go.')
        : li('💾', 'This Pi has to <b>work already</b>, with a card that starts it and a network. A blank card needs the guide above.')
        + li('🔌', 'Shut it down. Unplug its power and everything in its USB ports. Then run a USB-C <b>data</b> cable from its power socket to this computer, and let it start.')
        + li('⌨️', 'In a terminal on the Pi, run these. They put Raspberry Pi\'s flashing system beside what is there and restart nothing:<pre class="bss-cmd">' + esc(PI4_GET) + '</pre>')
        + li('🔁', 'When it says Ready, run this. The Pi stops receiving and starts the flashing system, once:<pre class="bss-cmd">sudo bash pi4-usb.sh go</pre>')
        + li('↩️', 'Changed your mind, or it never shows up? Unplug it and plug it in again, and it starts as before. Only <b>Erase</b>, below, cannot be undone.'))
      + '</ol>'
      + (windows ? '<p class="small">Windows needs Raspberry Pi\'s USB driver first. The installer of Raspberry Pi Imager 2.1 or newer puts it on: run that once, and say yes when Windows asks about the driver.</p>' : '')
      + '<div class="button-group">' + btn(s.dev || s.steps.length ? '🔗 Choose the Pi again' : '🔗 Connect to the Pi', 'connect()', s.cards ? '' : 'primary', s.busy) + '</div>'
      + (s.model === 'pi5' ? '<p class="small">It restarts twice on the way, so the browser may ask you to choose it up to three times.</p>' : '');
    if (s.cards) {
      h += '<h3>3. Write it</h3>' + (s.cards.length ? '<p>' + (ready && ready.ok ? '✓ The guide\'s settings for <b>' + esc(ready.name) + '</b> go on too.' : 'The guide\'s step 3 is not filled in, so only the image goes on. Fill it in first to put the settings on as well.') + '</p>'
        + '<div class="button-group">' + s.cards.map((c, i) => btn('Erase the ' + (c.size ? gb(c.size) + ' ' : '') + 'card in the Pi and flash it…', 'write(' + i + ')', 'primary', s.busy || !s.file)).join('') + '</div>'
        + (s.file ? '' : '<p class="small">Choose the image first.</p>')
        : '<p class="qsf-say bad">The Pi is ready but sees no SD card. Unplug it, put the card in, and start again.</p>');
    }
    h += '<div id="bsu-live" aria-live="polite">' + live() + '</div>';
    return h + '</div>';
  }
  function live() {
    return (s.writing ? '<progress max="100" value="' + s.part + '" aria-label="Written"></progress> ' + s.part + '% ' + btn('Stop', 'stop()') : '')
      + (s.say ? '<p class="qsf-say ' + s.say.cls + '" role="status">' + esc(s.say.text) + '</p>' : '')
      + (s.steps.length ? '<details class="qsf-key" data-fold="log"><summary>What has happened so far</summary><ul class="bss-list">' + s.steps.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></details>' : '');
  }
  function paint() {
    const el = typeof document !== 'undefined' && document.getElementById('bsu-panel');
    if (el) el.innerHTML = html(!!usb());
  }
  function paintLive() {
    const el = typeof document !== 'undefined' && document.getElementById('bsu-live');
    if (!el) return;
    const was = el.querySelector('details[open]');
    el.innerHTML = live();
    if (was) el.querySelectorAll('details').forEach(d => { d.open = true; });
  }
  const note = t => { if (s.steps[s.steps.length - 1] !== t) s.steps.push(t); s.say = { text: t, cls: 'busy' }; paintLive(); };
  const say = (text, cls) => { s.say = { text, cls: cls || '' }; if (text) s.steps.push(text); };

  // The same Pi comes back as another device. Where the browser still allows
  // it, carry on; where it does not, the person has to press the button again.
  async function back(u, was, ms) {
    for (const end = Date.now() + ms; Date.now() < end;) {
      const hit = (await u.getDevices()).find(d => d !== was && FILTERS.some(f => f.vendorId === d.vendorId && f.productId === d.productId));
      if (hit) return hit;
      await wait(500);
    }
    return null;
  }

  // Takes a chosen device as far as it will go. Answers the fastboot session,
  // or null when the browser has to be asked for the next device.
  async function advance(u, dev, tell, files, ms) {
    for (let hop = 0; dev && hop < 6; hop++) {
      if (dev.vendorId === BROADCOM && dev.productId !== PI5) throw new Error('that is ' + (OTHERS[dev.productId] || 'not a Pi 5') + (dev.productId === PI4 ? ', waiting in a way this does not use. Unplug it and follow the steps for a Pi 4' : ', and this works only on a Pi 5 or a Pi 4 B'));
      await openDev(dev);
      if (dev.vendorId === GADGET.vendorId) { tell('The Pi is ready.'); return { dev, fb: await fastboot(dev) }; }
      const f = await files();
      const i = await serialIndex(dev);
      if (i === 0 || i === 3) { tell('Found a waiting Pi 5. Sending its loader…'); await sendLoader(dev, f.find('bootcode5.bin')); }
      else { tell('Starting the Pi…'); await serve(dev, f.find, tell); }
      try { await dev.close(); } catch (_) { /* it has gone */ }
      tell('The Pi is restarting…');
      dev = await back(u, dev, ms || 15000);
    }
    return null;
  }

  function why(err) {
    if (err && err.driver) return 'It would not open: ' + err.message + '. Close Raspberry Pi Imager if it is open.' + (typeof navigator !== 'undefined' && /Windows/.test(navigator.userAgent) ? ' If it is not, Windows is missing the USB driver that Imager 2.1 brings.' : '');
    return (err && err.message ? err.message.charAt(0).toUpperCase() + err.message.slice(1) : 'Something went wrong') + '.';
  }

  async function connect() {
    const u = usb(), mine = s;
    if (!u || s.busy) return;
    let dev;
    try { dev = await u.requestDevice({ filters: FILTERS }); }
    catch (_) { say(s.model === 'pi4' ? 'No Pi was chosen. If none was listed, give it two minutes. If it is still not there, unplug it and plug it in again: it starts as before.'
      : 'No Pi was chosen. If none was listed, it is not waiting yet: unplug it, hold its button, and plug it in again.', ''); paint(); return; }
    if (s !== mine) return;
    s.busy = true; s.cards = null; s.fb = null; s.dev = dev; paint();
    try {
      const got = await advance(u, dev, t => { if (s === mine) note(t); }, () => {
        filesOnce = filesOnce || bootFiles(x => fetch(x), t => { if (s === mine) note(t); });
        return filesOnce.catch(err => { filesOnce = null; throw err; });
      });
      if (s !== mine) return;
      if (!got) say('The Pi has restarted. Press the button and choose it again. The last start can take half a minute to show up.', 'warn');
      else { s.dev = got.dev; s.fb = got.fb; s.cards = await cards(got.fb); say('Connected. Nothing on the card has been changed.', 'ok'); }
    } catch (err) {
      try { await dev.close(); } catch (_) { /* it has gone */ }
      if (s === mine) say(why(err), 'bad');
    } finally { mine.busy = false; if (s === mine) paint(); }
  }

  function pick(f) {
    s.file = f || null;
    if (f && /armhf/i.test(f.name)) { s.file = null; say('That is the 32-bit image. This takes the one with arm64 in its name.', 'bad'); }
    else s.say = null;
    paint();
  }
  function stop() { s.stop = true; note('Stopping after this piece…'); }

  function loadXz() {
    const got = () => (window['xz-decompress'] || {}).XzReadableStream;
    if (got()) return Promise.resolve(got());
    return new Promise((yes, no) => {
      const el = document.createElement('script');
      el.src = XZ_LIB;
      el.onload = () => (got() ? yes(got()) : no(new Error('the unpacker did not load')));
      el.onerror = () => no(new Error('the unpacker did not load'));
      document.head.appendChild(el);
    });
  }

  async function write(i) {
    const card = s.cards && s.cards[i], mine = s;
    if (!card || !s.fb || !s.file || s.busy) return;
    // Taken now: closing the guide forgets them, and this may take a while.
    const set = BsSetup._settings(), text = set.ok ? set.text() : '';
    if (!(await confirmDialog({ title: 'Erase the card in the Pi?', message: 'Everything on the ' + (card.size ? gb(card.size) + ' ' : '') + 'SD card in that Pi is replaced' + (set.ok ? ', and the settings for ' + set.name + ' go on it' : ', with no settings') + '. It cannot be undone.', confirm: 'Erase and flash it', cancel: 'Not yet' }))) return;
    if (s !== mine || s.busy) return;
    s.busy = s.writing = true; s.stop = false; s.part = 0; note('Writing the image. Leave the cable in…'); paint();
    const total = s.file.size;
    try {
      const Xz = await loadXz();
      const bytes = await flash(s.fb, card, s.file, { Xz, stopped: () => mine.stop || s !== mine,
        seen: n => { const p = Math.floor(n / total * 100); if (p !== mine.part) { mine.part = p; if (s === mine) paintLive(); } } });
      note('Image written (' + gb(bytes) + '). Checking the card' + (set.ok ? ' and adding the settings' : '') + '…');
      await settings(s.fb, card, set.file, text);
      if (set.ok) BsSetup._wrote();
      say(set.ok ? 'Done. Unplug the Pi, then start it with its own power supply and carry on from the guide\'s step 4.'
        : 'Done. The image is on, with no settings. Unplug the Pi, put the card in this computer, and carry on from the guide\'s step 3.', 'ok');
      s.cards = null;
    } catch (err) {
      try { await mine.dev.close(); } catch (_) { /* it has gone */ }
      mine.cards = null; mine.fb = null;
      if (s === mine) say(err && err.stopped ? 'Stopped. The card is half written, so flash it again before using it. Unplug the Pi and start from step 2.'
        : why(err) + ' The card may be half written. Unplug the Pi and start from step 2.', 'bad');
    } finally { mine.busy = mine.writing = false; if (s === mine) paint(); }
  }

  // The guide's boxes changed, and this panel says whether they are complete.
  function settingsChanged() { if (s.open && s.cards && !s.busy) paint(); }

  function model(m) { if (s.busy) return; s.model = m; s.say = null; paint(); }
  function open(m) {
    if (m === 'pi4' || m === 'pi5') s.model = m;
    s.open = true; paint();
    const h = document.getElementById('bsu-h');
    if (h) { h.focus({ preventScroll: true }); h.scrollIntoView({ block: 'start' }); }
  }
  function close() { if (s.busy) return; const d = s.dev; s = fresh(); if (d && d.opened) d.close().catch(() => {}); paint(); }

  return { open, close, model, settingsChanged, connect, pick, write, stop, init: paint,
    _untar: untar, _pack: pack, _bootFiles: bootFiles, _advance: advance, _fastboot: fastboot, _cards: cards, _sparse: sparse, _flash: flash, _putSettings: settings,
    _html: html, _with: x => { s = Object.assign(fresh(), x); return s; }, FILES };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BsUsb;
