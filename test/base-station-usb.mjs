// The experiment that flashes a Pi's card over its USB-C cable
// (base-station-usb.js, tools/pi4-usb.sh), against a pretend Pi 5 and Pi 4.
//
// The pretend Pi is all three devices the real one is in turn — its boot ROM,
// the loader that asks for files, and the small Linux that speaks fastboot —
// written from Raspberry Pi Imager's own source, and stricter than the real
// one where that costs nothing. So this proves the page's side of the
// conversation: that what it sends, unpacked by the rules, is the image. It
// does not prove a Pi agrees. No real Pi has been flashed with this.
//
// Checks: the vendored unpacker is the file SOURCE names; the start-up files
// are refused if a byte differs; a flash from ROM to settings leaves the card
// byte for byte the image, over a card full of old data; a session that needs
// the browser asked again carries on; other Pis, phones, wrong files, a card
// too small, a cut-short file and Stop write nothing they should not; the
// panel says it is an experiment, says which models, and shows no password.
//
// For a Pi 4, the script it runs on itself is run here for real, on a pretend
// boot partition with the commands that need a Pi stood in for: what it adds is
// whole, everything that was there is untouched, undo leaves no trace, and it
// refuses the wrong Pi, a wrong download, a full card and someone else's
// tryboot.txt. Then a Pi that turns up already in fastboot is flashed.
//
// Node only, and xz. Run:  npm run bsusb   (-v to list what passed)

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { REPO_ROOT } from './lib/paths.mjs';

const require = createRequire(import.meta.url);
const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass });
  if (!pass || VERBOSE) console.log(`  ${pass ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}
const fails = async (name, p, re) => { let e = null; try { await p; } catch (x) { e = x; } check(name, e && re.test(e.message), e ? e.message : 'nothing was refused'); return e; };
const same = (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.length), Buffer.from(b.buffer, b.byteOffset, b.length)) === 0;

globalThis.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The waits are for a real Pi's sake. Here every short one is over at once;
// the long ones are the give-up timers, and are left to mean what they say.
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => realTimeout(f, ms <= 1000 ? 0 : ms, ...a);

const BsUsb = require(path.join(REPO_ROOT, 'base-station-usb.js'));

// ── the vendored unpacker, loaded as the page loads it ──────────────────────

const VENDOR = path.join(REPO_ROOT, 'vendor/xz-decompress');
const lib = fs.readFileSync(path.join(VENDOR, 'xz-decompress.min.js'));
const source = fs.readFileSync(path.join(VENDOR, 'SOURCE'), 'utf8');
check('xz-decompress is the file SOURCE names, with its licence', source.includes(crypto.createHash('sha256').update(lib).digest('hex')) && fs.existsSync(path.join(VENDOR, 'LICENSE')));
vm.runInThisContext('var window = globalThis, self = globalThis;');
const wasModule = globalThis.module;
vm.runInThisContext(lib.toString('utf8'), { filename: 'xz-decompress.min.js' });
globalThis.module = wasModule;
const Xz = (globalThis['xz-decompress'] || {}).XzReadableStream;
check('it loads as a classic script', typeof Xz === 'function');

// ── a pretend Pi 5 ──────────────────────────────────────────────────────────

const MB = 1024 * 1024;
const OLD = 0x5a;                                          // what the card held before
const loader = crypto.randomBytes(70000), config = Buffer.from('[all]\nboot_ramdisk=1\n'), bootimg = crypto.randomBytes(200000);

function tar(files) {
  const out = [];
  for (const [name, data] of files) {
    const h = Buffer.alloc(512);
    h.write(name); h.write('0000644\0', 100); h.write(data.length.toString(8).padStart(11, '0') + '\0', 124); h.write('0', 156); h.write('ustar\0', 257);
    out.push(h, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return Buffer.concat([...out, Buffer.alloc(1024)]);
}
const bootfiles = new Uint8Array(tar([['./2711/bootcode4.bin', Buffer.from('no')], ['./2712/bootcode5.bin', loader], ['./2712/pieeprom.bin', crypto.randomBytes(1000)]]));
const files = BsUsb._pack(new Map([['bootfiles.bin', bootfiles], ['config.txt', new Uint8Array(config)], ['boot.img', new Uint8Array(bootimg)]]));

const ends = (...e) => e.map(([endpointNumber, direction]) => ({ endpointNumber, direction, type: 'bulk', packetSize: 512 }));
const view = b => { const u = Uint8Array.from(b); return { status: 'ok', data: new DataView(u.buffer) }; };
const gone = () => Object.assign(new Error('The device was disconnected.'), { name: 'NetworkError' });

function pi(o = {}) {
  const P = { list: [], asked: [], writes: 0, commands: [], conf: null, mounted: false, rebooted: false, errors: [], card: new Uint8Array(o.card || 16 * MB).fill(OLD) };
  const bad = m => { P.errors.push(m); };
  function device(x) {
    const d = Object.assign({
      opened: false, configuration: null, claimed: null, dead: false,
      async open() { if (o.noDriver) throw Object.assign(new Error('Access denied.'), { name: 'SecurityError' }); if (this.dead) throw gone(); this.opened = true; },
      async close() { this.opened = false; },
      async selectConfiguration(n) { if (n !== 1) bad('configuration ' + n); this.configuration = { interfaces: x.interfaces }; },
      async claimInterface(n) { if (!x.interfaces.some(i => i.interfaceNumber === n)) bad('interface ' + n); this.claimed = n; },
      leave() { this.dead = true; this.opened = false; P.list = P.list.filter(y => y !== this); },
    }, x);
    for (const k of ['controlTransferIn', 'controlTransferOut', 'transferIn', 'transferOut']) {
      const f = d[k];
      d[k] = async function (...a) {
        if (this.dead) throw gone();
        if (!this.opened) throw new Error('not open');
        if (k.startsWith('transfer')) {
          const i = x.interfaces.find(y => y.interfaceNumber === this.claimed);
          if (!i || !i.alternate.endpoints.some(e => e.endpointNumber === a[0] && e.direction === (k === 'transferIn' ? 'in' : 'out'))) { bad(k + ' on endpoint ' + a[0]); throw new Error('wrong endpoint'); }
          if (k === 'transferIn' && a[1] % 512) bad('a read that is not whole packets');
        }
        return f.apply(this, a);
      };
    }
    return d;
  }
  const appear = d => { if (!o.askAgain) P.list.push(d); P.next = d; };
  const isVendor = s => s.requestType === 'vendor' && s.recipient === 'device' && s.request === 0;

  // 1 and 2: the ROM (serial index 0) and the loader it was sent (index 1).
  function boot(serial) {
    let want = null, got = [], stage = serial ? 'ask' : 'head', asks = ['*serial', 'config.txt', 'nothere.bin', 'boot.img'], step = 0, body = null;
    const at = serial ? { interfaces: [{ interfaceNumber: 0, alternate: { endpoints: ends([1, 'out'], [2, 'in']) } }, { interfaceNumber: 1, alternate: { endpoints: ends([3, 'out'], [4, 'in']) } }] }
      : { interfaces: [{ interfaceNumber: 0, alternate: { endpoints: ends([1, 'out'], [2, 'in']) } }] };
    const d = device({ vendorId: 0x0a5c, productId: o.product || 0x2712, ...at,
      async controlTransferOut(s) {
        if (!isVendor(s)) bad('control out');
        want = s.value | s.index << 16; got = [];
        if (serial && body && body.kind === 'size' && want !== body.size) bad(body.name + ' size ' + want);
        if (serial && body && body.kind === 'read' && !want && body.size) bad(body.name + ' came empty');
        return { status: 'ok', bytesWritten: 0 };
      },
      async transferOut(ep, u8) {
        if (want === null) bad('data with no size first');
        if (u8.length > 16384) bad('a piece over 16 KB');
        got.push(Buffer.from(u8));
        const all = Buffer.concat(got);
        if (all.length === want) {
          want = null;
          if (stage === 'head') { if (all.length !== 24 || all.readInt32LE(0) !== loader.length || all.subarray(4).some(b => b)) bad('boot message'); stage = 'code'; }
          else if (stage === 'code') { if (!all.equals(loader)) bad('the loader was wrong'); stage = 'sent'; }
          else if (!all.equals(body.data)) bad(body.name + ' was wrong');
        }
        return { status: 'ok', bytesWritten: u8.length };
      },
      async controlTransferIn(s, n) {
        if (s.requestType === 'standard') { const b = Buffer.alloc(18); b[16] = serial; return view(b); }
        if (!isVendor(s) || s.value !== n) bad('control in');
        if (stage === 'sent') { d.leave(); appear(boot(1)); throw gone(); }
        if (!serial) { bad('asked the ROM too soon'); throw gone(); }
        const msg = (cmd, name) => { const b = Buffer.alloc(260); b.writeInt32LE(cmd, 0); b.write(name, 4); return view(b); };
        if (step === asks.length * 2) {
          d.leave(); appear(gadget());
          if (o.leaves) throw gone();
          return msg(2, '');
        }
        if (step === 1 && !o.noised) { o.noised = true; const b = Buffer.alloc(260, 0xff); return view(b); }
        const name = asks[step >> 1], read = step & 1;
        const data = { 'config.txt': config, 'boot.img': bootimg }[name] || Buffer.alloc(0);
        body = { name, kind: read ? 'read' : 'size', size: data.length, data };
        if (read && data.length) P.asked.push(name);
        step++;
        return msg(read, name);
      } });
    return d;
  }

  // 3: fastboot, and a card.
  function gadget() {
    let out = [], hold = null, staged = null, up = null;
    const say = t => out.push(Buffer.from(t));
    function unsparse(u8) {
      const b = Buffer.from(u8.buffer, u8.byteOffset, u8.length);
      if (b.readUInt32LE(0) !== 0xed26ff3a || b.readUInt16LE(4) !== 1 || b.readUInt16LE(8) !== 28 || b.readUInt16LE(10) !== 12 || b.readUInt32LE(12) !== 4096) return 'bad header';
      let at = 28, blk = 0;
      for (let i = 0; i < b.readUInt32LE(20); i++) {
        const type = b.readUInt16LE(at), n = b.readUInt32LE(at + 4), total = b.readUInt32LE(at + 8);
        if ((blk + n) * 4096 > P.card.length) { if (type !== 0xcac3) return 'past the end of the card'; }
        if (type === 0xcac1) { if (total !== 12 + n * 4096) return 'raw length'; P.card.set(b.subarray(at + 12, at + total), blk * 4096); }
        else if (type === 0xcac2) { if (total !== 16) return 'fill length'; for (let p = blk * 4096; p < (blk + n) * 4096; p += 4) b.copy(P.card, p, at + 12, at + 16); }
        else if (type === 0xcac3) { if (total !== 12) return 'skip length'; if (i) return 'a skip that is not first'; }
        else return 'chunk type';
        at += total; blk += n;
      }
      if (at !== b.length) return 'length';
      if (blk !== b.readUInt32LE(16)) return 'block count';
      return '';
    }
    const vars = { 'block-devices': 'mmcblk0,nvme0n1', 'block-device-type:mmcblk0': o.type || 'sd', 'block-device-size:mmcblk0': '0x' + P.card.length.toString(16),
      'block-device-type:nvme0n1': 'nvme', 'block-device-size:nvme0n1': '512000000000', 'max-download-size': '0x' + (o.max || 256 * 1024).toString(16) };
    return device({ vendorId: 0x18d1, productId: 0x4e40, interfaces: [{ interfaceNumber: 0, alternate: { endpoints: ends([1, 'out'], [1, 'in']) } }],
      async controlTransferIn() { bad('control on the gadget'); throw new Error('stall'); },
      async controlTransferOut() { bad('control on the gadget'); throw new Error('stall'); },
      async transferOut(ep, u8) {
        if (hold) {
          hold.got.push(Buffer.from(u8)); hold.n += u8.length;
          if (hold.n > hold.want) bad('too much data');
          if (hold.n === hold.want) { staged = new Uint8Array(Buffer.concat(hold.got)); hold = null; say(o.failData ? 'FAILno room' : 'OKAY'); }
          return { status: 'ok', bytesWritten: u8.length };
        }
        const c = Buffer.from(u8).toString();
        P.commands.push(c);
        if (c.startsWith('getvar:')) { if (o.phone) say('FAILunknown variable'); else { const v = vars[c.slice(7)]; say('INFOlooking'); say(v === undefined ? 'FAILno such variable' : 'OKAY' + v); } }
        else if (c.startsWith('download:')) { const n = parseInt(c.slice(9), 16); if (c.length !== 17) bad('download length'); if (n > (o.max || 256 * 1024)) say('FAILtoo big'); else { hold = { want: n, n: 0, got: [] }; say('DATA' + c.slice(9)); } }
        else if (c === 'flash:mmcblk0') { P.writes++; const why = unsparse(staged); staged = null; if (why) bad(why); say('INFOwriting'); say(why ? 'FAIL' + why : 'OKAY'); }
        else if (c === 'oem mount mmcblk0p1 /mnt/bootfs vfat') { P.mounted = true; say('OKAY'); }
        else if (c === 'oem umount /mnt/bootfs') { P.mounted = false; say('OKAY'); }
        else if (c === 'oem download-file /mnt/bootfs/rpi-alert.conf') { if (!P.mounted) bad('not mounted'); P.conf = Buffer.from(staged); say('OKAY'); }
        else if (c === 'oem upload-file /mnt/bootfs/rpi-alert.conf') { up = o.badCard ? Buffer.from(P.conf.toString().replace('a', 'b')) : P.conf; say('OKAY'); }
        else if (c === 'upload') { say('DATA' + up.length.toString(16).padStart(8, '0')); out.push(up); say('OKAY'); }
        else { bad('command ' + c); say('FAILunknown'); }
        return { status: 'ok', bytesWritten: u8.length };
      },
      // A bulk read ends at a short packet or when it is full, as USB has it.
      async transferIn(ep, n) {
        let b = out[0];
        if (!b) { bad('read with nothing to say'); throw new Error('nothing'); }
        if (b.length > n) { out[0] = b.subarray(n); return view(b.subarray(0, n)); }
        out.shift();
        while (b.length < n && b.length % 512 === 0 && out[0]) b = Buffer.concat([b, out.shift()]);
        return view(b);
      } });
  }
  P.first = o.phone || o.running ? gadget() : boot(0);
  P.list = [P.first];
  P.getDevices = async () => P.list.slice();
  return P;
}

// ── an image ────────────────────────────────────────────────────────────────

function image(size) {
  const b = Buffer.alloc(size);
  b[450] = 0x0c; b[510] = 0x55; b[511] = 0xaa;
  crypto.randomBytes(900000).copy(b, 8192);                // more than one piece's worth
  b.fill(0xff, 2 * MB, 2 * MB + 40000);
  crypto.randomBytes(5000).copy(b, 3 * MB + 100);
  for (let i = 5 * MB; i < 5 * MB + 400 * 4096; i += 4096) b.writeUInt32LE(i, i + 8);
  crypto.randomBytes(700).copy(b, size - 700);
  return b;
}
const img = image(9 * MB + 512 * 3);                       // does not end on a 4 KB block
const packed = execFileSync('xz', ['-T0', '-6', '-c'], { input: img, maxBuffer: 64 * MB });
const file = (data, name = 'rpi-alert-0.26.1-arm64.img.xz') => new File([data], name);
const go = (x = {}) => Object.assign({ Xz, seen: () => {}, stopped: () => false }, x);
const start = async (P, dev) => BsUsb._advance(P, dev || P.first, t => P.told.push(t), async () => files, P.wait);
const made = o => Object.assign(pi(o), { told: [], wait: o && o.askAgain ? 5 : 2000 });

// ── from a waiting Pi to a finished card ────────────────────────────────────

{
  const P = made();
  const got = await start(P);
  check('ROM, loader and Linux are walked through to a session', got && got.fb && P.told.includes('The Pi is ready.'), P.told.join(' | '));
  check('config.txt and boot.img are served whole, and a missing file is answered', P.asked.join() === 'config.txt,boot.img' && !P.errors.length, P.errors.join('; '));
  const list = await BsUsb._cards(got.fb);
  check('only the SD card is offered, not the other drive', list.length === 1 && list[0].dev === 'mmcblk0' && list[0].size === 16 * MB, JSON.stringify(list));
  check('nothing is written by connecting', !P.writes && P.card.every(b => b === OLD));

  let most = 0;
  const bytes = await BsUsb._flash(got.fb, list[0], file(packed), go({ seen: n => { most = n; } }));
  const want = Buffer.concat([img, Buffer.alloc((4096 - img.length % 4096) % 4096)]);
  check('the card is the image, byte for byte, empty parts included', same(P.card.subarray(0, want.length), want));
  check('nothing past the image is touched', P.card.subarray(want.length).every(b => b === OLD));
  check('it went over in several pieces, every one well made', P.writes > 3 && !P.errors.length, P.writes + ' pieces; ' + P.errors.join('; '));
  check('progress runs to the end of the file', most === packed.length && bytes === want.length);

  const text = '# RPi ALERT\nstation_name = Example\nwifi_password = not-shown\n' + 'x'.repeat(2000);
  await BsUsb._putSettings(got.fb, list[0], 'rpi-alert.conf', text);
  check('the settings land on bootfs, are read back, and it is unmounted', P.conf.toString() === text && !P.mounted && !P.errors.length, P.errors.join('; '));
  const exact = 'y'.repeat(1024);
  await BsUsb._putSettings(got.fb, list[0], 'rpi-alert.conf', exact);
  check('so does a file that fills its last packet', P.conf.toString() === exact && !P.errors.length, P.errors.join('; '));
}
{
  const P = made({ leaves: true });
  check('a loader that leaves without a word is not an error', !!(await start(P)) && !P.errors.length, P.errors.join('; '));
}
{
  const P = made({ askAgain: true });
  const one = await start(P), two = one === null ? await start(P, P.next) : 1, three = two === null ? await start(P, P.next) : null;
  check('where the browser must be asked each time, three presses do it', one === null && two === null && three && !P.errors.length, P.errors.join('; '));
}
{
  const P = made();
  const got = await start(P), list = await BsUsb._cards(got.fb);
  await BsUsb._flash(got.fb, list[0], file(img, 'plain.img'), go());
  check('an unpacked .img works too', same(P.card.subarray(0, img.length), img));
}

// ── a Pi 4, which readies itself and arrives already in fastboot ────────────

{
  const P = made({ running: true }), got = await start(P), list = await BsUsb._cards(got.fb);
  check('a Pi already in fastboot needs no start-up files sent', got.fb && !P.asked.length && P.told.join() === 'The Pi is ready.', P.told.join(' | '));
  await BsUsb._flash(got.fb, list[0], file(packed), go());
  await BsUsb._putSettings(got.fb, list[0], 'rpi-alert.conf', 'station_name = a');
  check('and its card is flashed and set up the same way', same(P.card.subarray(0, img.length), img) && P.conf.toString() === 'station_name = a' && !P.errors.length, P.errors.join('; '));
}

const SCRIPT = fs.readFileSync(path.join(REPO_ROOT, 'tools/pi4-usb.sh'), 'utf8');
check('the Pi 4 script pins Raspberry Pi\'s system to a commit and a SHA-256', /^URL=https:\/\/raw\.githubusercontent\.com\/raspberrypi\/[\w-]+\/[0-9a-f]{40}\/\S+$/m.test(SCRIPT) && /^SHA=[0-9a-f]{64}$/m.test(SCRIPT));
check('and changes nothing for good', !/program_|rpi-eeprom|vcmailbox|otp|flashrom|boot_order/i.test(SCRIPT.replace(/^\s*#.*$/gm, '')));

const PARTS = { 'zImage': 300000, 'rootfs.cpio.zst': 500000, 'cmdline.txt': 90, 'config.txt': 500, 'start4cd.elf': 900, 'bcm2711-rpi-4-b.dtb': 5000, 'bcm2711-rpi-400.dtb': 5000,
  'overlays/README': 3000, 'overlays/overlay_map.dtb': 600, 'overlays/dwc2.dtbo': 800, 'overlays/disable-bt.dtbo': 1000, 'overlays/disable-wifi.dtbo': 400 };
const tree = d => { const out = {}; const walk = r => { for (const e of fs.readdirSync(path.join(d, r), { withFileTypes: true })) { const p = path.join(r, e.name); if (e.isDirectory()) { out[p + '/'] = ''; walk(p); } else out[p] = crypto.createHash('sha256').update(fs.readFileSync(path.join(d, p))).digest('hex'); } }; walk(''); return out; };
function pretendCard(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi4-usb-')), at = n => path.join(dir, n);
  for (const d of ['bin', 'boot/overlays', 'src/overlays', 'tmp']) fs.mkdirSync(at(d), { recursive: true });
  for (const n of Object.keys(PARTS)) fs.writeFileSync(at('src/' + n), crypto.randomBytes(PARTS[n]));
  for (const n of ['config.txt', 'cmdline.txt', 'kernel8.img', 'start4.elf', 'rpi-alert.conf', 'overlays/README', 'overlays/dwc2.dtbo']) fs.writeFileSync(at('boot/' + n), 'the usual ' + n);
  for (const n of Object.keys(o.boot || {})) fs.writeFileSync(at('boot/' + n), o.boot[n]);
  fs.writeFileSync(at('model'), (o.model || 'Raspberry Pi 4 Model B Rev 1.5') + '\0');
  fs.writeFileSync(at('usb.img'), 'the flashing system');
  const sha = crypto.createHash('sha256').update(o.wrong ? 'another' : 'the flashing system').digest('hex');
  const line = (t, k, v) => { if (!new RegExp('^' + k + '=', 'm').test(t)) throw new Error('no ' + k); return t.replace(new RegExp('^' + k + '=.*$', 'm'), k + '="' + v + '"'); };
  let text = SCRIPT; for (const [k, v] of [['SHA', sha], ['MODEL', at('model')], ['BOOT', at('boot')]]) text = line(text, k, v);
  fs.writeFileSync(at('pi4-usb.sh'), text);
  const stand = (n, body) => fs.writeFileSync(at('bin/' + n), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
  stand('id', 'echo ' + (o.user || 0)); stand('mountpoint', 'exit 0'); stand('sync', 'exit 0');
  stand('df', 'echo head; echo "/dev/x 500000 1 ' + (o.free || 400000) + ' 1% /boot/firmware"');
  stand('curl', o.offline ? 'exit 6' : 'while [ $# -gt 1 ]; do [ "$1" = -o ] && out=$2; shift; done; cp "' + at('usb.img') + '" "$out"');
  stand('mount', 'for a; do last=$a; done; cp -r "' + at('src') + '/." "$last/"');
  stand('umount', 'exit 0');
  stand('reboot', 'printf "%s|" "$@" >> "' + at('reboots') + '"');
  const run = (...a) => { const r = spawnSync('bash', [at('pi4-usb.sh'), ...a], { env: { ...process.env, PATH: at('bin') + ':' + process.env.PATH, TMPDIR: at('tmp') }, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
  return { at, run, tree: () => tree(at('boot')), was: tree(at('boot')), reboots: () => (fs.existsSync(at('reboots')) ? fs.readFileSync(at('reboots'), 'utf8') : ''), end: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
{
  const t = pretendCard(), early = t.run('go');
  check('go before it is ready restarts nothing', early.code && /not ready/.test(early.out) && !t.reboots());
  const r = t.run(), now = t.tree(), added = Object.keys(now).filter(k => !(k in t.was));
  check('it readies a Pi 4 and says so', r.code === 0 && /Ready\./.test(r.out), r.out);
  check('every file that was on the card is untouched', Object.keys(t.was).every(k => now[k] === t.was[k]));
  check('it adds one folder and tryboot.txt, nothing else', added.every(k => k === 'tryboot.txt' || k.startsWith('floodnet-usb/')) && added.includes('tryboot.txt'), added.join(' '));
  const conf = fs.readFileSync(t.at('boot/tryboot.txt'), 'utf8'), src = tree(t.at('src'));
  const named = [(/^kernel=(.+)$/m.exec(conf) || [])[1], (/^initramfs (\S+) followkernel$/m.exec(conf) || [])[1], 'cmdline.txt', 'bcm2711-rpi-4-b.dtb', 'overlays/README', ...[...conf.matchAll(/^dtoverlay=([\w-]+)/gm)].map(m => 'overlays/' + m[1] + '.dtbo')];
  check('everything tryboot.txt names is in the folder, whole', /^os_prefix=floodnet-usb\/$/m.test(conf) && named.length === 8 && named.every(n => src[n] && now['floodnet-usb/' + n] === src[n]), named.join(' '));
  check('its USB socket is set to be a device', /^dtoverlay=dwc2,dr_mode=peripheral$/m.test(conf) && /^arm_64bit=1$/m.test(conf));
  check('readying it restarts nothing, and leaves nothing in /tmp', !t.reboots() && !fs.readdirSync(t.at('tmp')).length);
  check('running it twice comes to the same', t.run().code === 0 && JSON.stringify(t.tree()) === JSON.stringify(now));
  check('go restarts it once, in the one-time way', t.run('go').code === 0 && t.reboots() === '0 tryboot|', t.reboots());
  check('undo leaves the card as it was', t.run('undo').code === 0 && JSON.stringify(t.tree()) === JSON.stringify(t.was));
  t.end();
}
for (const [what, o, re, arg] of [
  ['a Pi 3', { model: 'Raspberry Pi 3 Model B Rev 1.2' }, /only on a Raspberry Pi 4/], ['a Pi 400', { model: 'Raspberry Pi 400 Rev 1.0' }, /only on a Raspberry Pi 4/],
  ['anyone but root', { user: 1000 }, /sudo/], ['a download that is not the one expected', { wrong: true }, /not the file expected/], ['no internet', { offline: true }, /could not be fetched/],
  ['a full card', { free: 20000 }, /60 MB/], ['a tryboot.txt something else made', { boot: { 'tryboot.txt': 'theirs' } }, /something else made/], ['a card with an autoboot.txt', { boot: { 'autoboot.txt': '[all]' } }, /autoboot/],
  ['a word it does not know', {}, /use it with/, 'please'],
]) {
  const t = pretendCard(o), r = t.run(...(arg ? [arg] : []));
  check('the script refuses ' + what + ', and changes nothing', r.code !== 0 && re.test(r.out) && JSON.stringify(t.tree()) === JSON.stringify(t.was) && !t.reboots(), r.out);
  t.end();
}
{ const t = pretendCard({ boot: { 'tryboot.txt': 'theirs' } }); t.run('undo'); check('undo leaves someone else\'s tryboot.txt alone', fs.readFileSync(t.at('boot/tryboot.txt'), 'utf8') === 'theirs'); t.end(); }

// ── what it must refuse ─────────────────────────────────────────────────────

for (const [product, re] of [[0x2711, /Pi 4/], [0x2764, /Pi 2, 3/], [0x2763, /Zero/]]) {
  const P = made({ product });
  await fails('refuses product ' + product.toString(16) + ' by name', start(P), re);
}
{ const P = made({ phone: true }); await fails('refuses a phone with the same USB numbers', start(P), /not a Raspberry Pi/); check('and sends it one question only', P.commands.length === 1 && !P.writes); }
{ const P = made({ noDriver: true }); const e = await fails('a device that will not open is said to be that', start(P), /would not open it/); check('and is marked as the driver\'s doing', e && e.driver); }

async function flashed(o, f, x) {
  const P = made(o), got = await start(P), list = await BsUsb._cards(got.fb);
  return { P, run: () => BsUsb._flash(got.fb, list[0], f, go(x)), got, list };
}
{ const t = await flashed({}, file(crypto.randomBytes(2 * MB), 'holiday.img')); await fails('refuses a file that is not a card image', t.run(), /not a card image/); check('with the card untouched', !t.P.writes); }
{ const t = await flashed({}, file(Buffer.from('tiny'), 'x.img')); await fails('refuses a file too short to be one', t.run(), /not a card image/); check('with the card untouched, again', !t.P.writes); }
{ const t = await flashed({ card: 4 * MB }, file(packed)); await fails('stops at an image bigger than the card', t.run(), /bigger than the card/); check('without writing past its end', !t.P.errors.length, t.P.errors.join('; ')); }
{ const t = await flashed({}, file(packed.subarray(0, packed.length >> 1))); await fails('a download cut short is an error, not a finished card', t.run(), /./); }
{ const b = Buffer.from(packed); b[b.length >> 1] ^= 0xff; const t = await flashed({}, file(b)); await fails('so is a damaged one', t.run(), /./); }
{ let n = 0; const t = await flashed({}, file(packed), { stopped: () => ++n > 3 }); const e = await fails('Stop stops it', t.run(), /stopped/); check('and says it was stopped', e && e.stopped && t.P.writes < 4); }
{ const t = await flashed({ failData: true }, file(packed)); await fails('a Pi that will not take the data is heard', t.run(), /no room/); }
{ const t = await flashed({ badCard: true }, file(packed)); await t.run(); await fails('settings that read back wrong are not called done', BsUsb._putSettings(t.got.fb, t.list[0], 'rpi-alert.conf', 'station_name = a'), /read back/); check('and bootfs is unmounted all the same', !t.P.mounted); }
{ const t = await flashed({ type: 'emmc' }, file(packed)); check('built-in storage is not offered as an SD card', !t.list.length); }

// ── Raspberry Pi's start-up files ───────────────────────────────────────────

check('each start-up file is pinned to a commit and a SHA-256', BsUsb.FILES.length === 3 && BsUsb.FILES.every(f => /^https:\/\/raw\.githubusercontent\.com\/raspberrypi\/[\w-]+\/[0-9a-f]{40}\//.test(f.url) && /^[0-9a-f]{64}$/.test(f.sha)));
await fails('one that differs is refused', BsUsb._bootFiles(async () => new Response(new Uint8Array(10)), () => {}), /not the one expected/);
await fails('one that is not there is said to be missing', BsUsb._bootFiles(async () => new Response('', { status: 404 }), () => {}), /HTTP 404/);

// ── the panel ───────────────────────────────────────────────────────────────

let ready = { ok: true, name: 'Creek <b>', file: 'rpi-alert.conf', text: () => 'wifi_password = SECRET-1' };
globalThis.BsSetup = { _settings: () => ready };
check('it draws nothing until it is opened', BsUsb._html(true) === '');
BsUsb._with({ open: true });
const plain = BsUsb._html(true);
check('it says it is an experiment nobody has run on a real Pi', /Experiment/.test(plain) && /never been tried on a real Pi/.test(plain));
check('it says which models', /Pi 5 and Pi 4 B only/.test(plain) && /A Pi 3 B/.test(plain));
check('it opens on a Pi 5, with its button to hold', /Hold the Pi's power button/.test(plain) && !/pi4-usb/.test(plain));
BsUsb._with({ open: true, model: 'pi4' });
const four = BsUsb._html(true);
check('a Pi 4 gets its own steps, and no button to hold', /tools\/pi4-usb\.sh/.test(four) && /pi4-usb\.sh go/.test(four) && !/power button/.test(four));
check('and is told it must work already, how to go back, and what cannot be undone', /work already/.test(four) && /starts as before/.test(four) && /cannot be undone/.test(four));
BsUsb._with({ open: true });
check('a browser with no USB gets no buttons to press', !/connect\(\)/.test(BsUsb._html(false)) && /Chrome or Edge/.test(BsUsb._html(false)));
check('there is nothing to erase before a Pi answers', !/Erase/.test(plain));
BsUsb._with({ open: true, cards: [{ dev: 'mmcblk0', size: 31.9e9 }] });
check('with no image chosen the erase button is off', /disabled onclick="BsUsb\.write\(0\)"/.test(BsUsb._html(true)));
BsUsb._with({ open: true, file: { name: 'a.img.xz', size: 5e8 }, cards: [{ dev: 'mmcblk0', size: 31.9e9 }] });
const h = BsUsb._html(true);
check('with one it names the size of the card it would erase', /Erase the 32 GB card/.test(h) && !/disabled onclick="BsUsb\.write/.test(h));
check('the station is named, escaped, and no password is drawn', /Creek &lt;b&gt;/.test(h) && !/SECRET/.test(h));
ready = { ok: false };
check('with the guide unfinished it says only the image goes on', /only the image goes on/.test(BsUsb._html(true)));
BsUsb._with({ open: true, cards: [] });
check('a Pi with no card in it is said to have none', /sees no SD card/.test(BsUsb._html(true)));
check('nothing says MegaNet', !/meganet/i.test(plain + h));

const bad = results.filter(r => !r.pass).length;
console.log(`\n${bad ? 'FAIL' : 'PASS'} — base station over USB: ${results.length - bad}/${results.length} checks`);
process.exit(bad ? 1 : 0);
