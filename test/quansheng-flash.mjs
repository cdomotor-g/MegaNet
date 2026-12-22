// The Serial Monitor's firmware updater (quansheng-flash.js) against a
// pretend radio.
//
// The radio code it drives is the setup site's installer, copied verbatim into
// vendor/quansheng/ (SOURCE says from where). This loads those copies exactly
// as the page does, as classic scripts, and puts a pretend radio in place of
// the port: a K5Radio whose port calls are answered by the scenario, and whose
// bootloader verdict is K5Radio's own classifyBootloader. So what is checked
// is the steps round the installer's code, and the installer's own decisions
// about which radio may take which firmware, not a copy of them.
//
// Checks: the vendored files match SOURCE's list; a good install goes
// firmware -> backup -> flash mode -> install -> check; the older UV-K5's
// bootloader, and one nobody knows, are refused before anything is written;
// a download with the wrong checksum, and firmware for the other chip, are
// refused before the radio is touched; a cancelled port pick and USB-C's
// port going away say what to do; the panel draws every step, says Flood-Net
// and never MegaNet.
//
// Node only. Run:  npm run qsflash   (-v to list what passed)

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { REPO_ROOT } from './lib/paths.mjs';

const require = createRequire(import.meta.url);
const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass });
  if (!pass || VERBOSE) console.log(`  ${pass ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

// ── the vendored installer, loaded as the page loads it ─────────────────────

const VENDOR = path.join(REPO_ROOT, 'vendor/quansheng');
const source = fs.readFileSync(path.join(VENDOR, 'SOURCE'), 'utf8');
for (const f of ['k5protocol.js', 'k5radio.js', 'LICENSE'])
  check(`vendor/quansheng/${f} is there and SOURCE names it`, fs.existsSync(path.join(VENDOR, f)) && (f === 'LICENSE' || source.includes(f)));
check('SOURCE records the commit it was copied from', /^commit:\s+[0-9a-f]{40}/m.test(source));

const ctx = vm.createContext({ console, setTimeout, clearTimeout, TextDecoder, TextEncoder, Uint8Array, DataView });
for (const f of ['k5protocol.js', 'k5radio.js'])
  vm.runInContext(fs.readFileSync(path.join(VENDOR, f), 'utf8'), ctx, { filename: f });
const K5 = vm.runInContext('K5', ctx);
const K5Radio = vm.runInContext('K5Radio', ctx);
check('the installer\'s K5 and K5Radio load as classic scripts', !!(K5 && K5.readImage && K5Radio && K5Radio.classifyBootloader));

// ── Flood-Net's side ─────────────────────────────────────────────────────────

globalThis.QsFirmware = require(path.join(REPO_ROOT, 'quansheng-firmware.js'));
globalThis.esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const QsFlash = require(path.join(REPO_ROOT, 'quansheng-flash.js'));

// A firmware image a V3 would take: a vector table pointing into its flash.
function v3Image(len = 0x4000, base = 0x08002800) {
  const raw = new Uint8Array(len);
  const dv = new DataView(raw.buffer);
  dv.setUint32(0, 0x20003ff0, true);           // stack pointer in SRAM
  dv.setUint32(4, (base + 0x101) >>> 0, true); // Thumb reset vector inside the chip's program area
  for (let i = 8; i < len; i++) raw[i] = (i * 31) & 0xff;
  return raw;
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const GOOD = v3Image();
const manifest = commit => ({ builds: [{ id: 'v3-alert', file: 'firmware/v3/quansheng-alert-v3.bin', sha256: sha(GOOD), built: '2026-12-05', source: { commit } }] });

// The pretend radio. `sc` is the scenario: what each call does.
function radioFor(sc, record) {
  return class FakeRadio extends K5Radio {
    static async grantedPort() { record.granted = (record.granted || 0) + 1; return sc.granted ? { readable: true } : null; }
    async enterUpdateMode() {
      record.dfuAsked = (record.dfuAsked || 0) + 1;
      if (sc.dfu !== 'ok') return { ok: false, reason: sc.dfu || 'noreply', check: null };
      sc.inBootloader = true;
      this.lost = true; if (this.onLost) this.onLost(new Error('restarting'));
      return { ok: true, check: { fw: '2e5c9c3', ver: '7.00.11', ok: true } };
    }
    async connect(port) {
      record.connects = (record.connects || 0) + 1;
      if (port) record.grantedConnects = (record.grantedConnects || 0) + 1;
      if (sc.pick === 'cancel') { const e = new Error('No port selected by the user.'); e.name = 'NotFoundError'; throw e; }
      if (sc.pick === 'busy') { const e = new Error('The port is already open.'); e.name = 'InvalidStateError'; throw e; }
      this.port = { readable: true };
      this.lost = false;
    }
    get connected() { return !this.lost && !!this.port; }
    get usbC() { return sc.usbC !== false; }
    async disconnect() { this.port = null; }
    async inBootloader() { return !!sc.inBootloader; }
    async waitForBootloader(ms, tick) {
      tick(119);
      if (sc.loseWhileWaiting) { this.lost = true; if (this.onLost) this.onLost(new Error('gone')); return false; }
      if (sc.neverBootloader) return false;
      sc.inBootloader = true;
      return true;
    }
    bootloaderInfo(family) {
      const version = sc.bootloader || '7.00.11';
      return { version, ...K5Radio.classifyBootloader(version, family) };
    }
    async readEeprom(onProgress, family) {
      record.backupFamily = family;
      onProgress(0.5); onProgress(1);
      const b = new Uint8Array(K5.FAMILIES[family].backupSize).fill(0x11);
      return b;
    }
    async flash(image, onProgress, opts) {
      record.flashed = (record.flashed || 0) + 1;
      record.force = opts && opts.force;
      onProgress(0.25); onProgress(1);
      sc.inBootloader = false;
      if (this.usbC) { this.lost = true; if (this.onLost) this.onLost(new Error('restarting')); }
    }
    async hello() { return sc.hello || '*ALERTRX 404de30a'; }
  };
}

function envFor(sc, record, bytes = GOOD, man = manifest('404de30')) {
  return {
    K5, Radio: radioFor(sc, record),
    manifest: async () => man,
    fetchBytes: async url => { record.url = url; return bytes; },
    sha256hex: async b => sha(b),
    download: (b, name) => { record.download = { size: b.length, name }; },
    now: () => new Date(2026, 11, 21, 9, 5),
  };
}

// ── a good install, start to finish ──────────────────────────────────────────

{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({}, rec));
  await f.getFirmware();
  check('step 1 fetches the setup site\'s V3 build', rec.url === 'https://cdomotor-g.github.io/quansheng_alert_ALL/docs/firmware/v3/quansheng-alert-v3.bin', rec.url);
  check('step 1 is ready, names the commit and says the checksum held', !!f.state.image && f.state.say.fw.cls === 'ok'
    && /404de30/.test(f.state.say.fw.text) && /checksum OK/.test(f.state.say.fw.text), f.state.say.fw.text);
  await f.backup();
  check('step 2 backs up a V3\'s memory and names the file by date', rec.backupFamily === 'v3'
    && rec.download && rec.download.name === 'uvk1-v3-backup-20261221-0905.bin' && rec.download.size === K5.FAMILIES.v3.backupSize,
    JSON.stringify(rec.download));
  check('step 2 says where the backup went', f.state.backedUp && /Downloads/.test(f.state.say.backup.text), f.state.say.backup.text);
  await f.install();
  check('step 3 waits for flash mode, then installs once, never forced', rec.flashed === 1 && rec.force === false && f.state.flashed);
  check('step 3 says Installed and fills the bar', f.state.say.install.text === 'Installed.' && f.state.progress.install === 1);
  check('on USB-C, step 4 says to press Check once the radio is back', /Check what it is running/.test(f.state.say.check.text), f.state.say.check.text);
  await f.check();
  check('step 4 asks the radio and says it is on the newest build', f.state.checked && f.state.checked.state === 'current'
    && /newest build/.test(f.state.say.check.text), f.state.say.check.text);
  check('the port was asked for again after the restart (USB-C)', rec.connects === 2, String(rec.connects));
  const html = QsFlash.html(f.state);
  check('the panel draws four steps, every one done', (html.match(/qsf-step done/g) || []).length === 4);
  check('the panel offers to go back to the radio\'s card', /QsFlash\.backToCard\(\)/.test(html));
  check('the panel says what its words mean, where a finger can read them', /What the words here mean/.test(html) && /flash mode/.test(html));
  check('the panel never says MegaNet', !/meganet/i.test(html));
}

// ── a cable, not USB-C: the port stays, and the check runs by itself ─────────

{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ usbC: false }, rec));
  await f.getFirmware(); f.skipBackup(); await f.install();
  check('on a cable, the new firmware is read back without another click', f.state.checked && f.state.checked.state === 'current'
    && rec.connects === 1, JSON.stringify(f.state.checked));
}

// ── what is refused before anything is written ───────────────────────────────

{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ bootloader: '2.01.26' }, rec));
  await f.getFirmware(); f.skipBackup(); await f.install();
  check('the older UV-K5\'s bootloader (2.x) is refused, nothing written', !rec.flashed && f.state.say.install.cls === 'bad'
    && /Nothing has been written/.test(f.state.say.install.text), f.state.say.install.text);
  check('… and sent to the setup site for that radio', f.state.refused === 'v1' && /radio=v1/.test(QsFlash.html(f.state)));
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ bootloader: '9.01.00' }, rec));
  await f.getFirmware(); f.skipBackup(); await f.install();
  check('a bootloader nobody knows is refused too: no override here', !rec.flashed && f.state.refused === 'unknown');
}
{
  const rec = {};
  const bad = GOOD.slice(); bad[100] ^= 0xff;
  const f = QsFlash.makeFlow(envFor({}, rec, bad));
  await f.getFirmware();
  check('a download that does not match the published checksum is refused', !f.state.image && /checksum/.test(f.state.say.fw.text), f.state.say.fw.text);
  await f.install();
  check('… and Install will not start without firmware', !rec.flashed && !rec.connects && /step 1/.test(f.state.say.install.text));
}
{
  const rec = {};
  const v1 = v3Image(0x4000, 0x00000000);
  const man = manifest('404de30'); man.builds[0].sha256 = sha(v1);
  const f = QsFlash.makeFlow(envFor({}, rec, v1, man));
  await f.getFirmware();
  check('firmware built for the other chip is refused before the radio is touched', !f.state.image && /different chips/.test(f.state.say.fw.text), f.state.say.fw.text);
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({}, rec, GOOD, null));
  await f.getFirmware();
  check('with the setup site out of reach, step 1 says so and offers to try again', !f.state.image && /could not be reached/.test(f.state.say.fw.text)
    && /QsFlash\.getFirmware\(\)/.test(QsFlash.html(f.state)));
}

// ── ports ────────────────────────────────────────────────────────────────────

{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ pick: 'cancel' }, rec));
  await f.getFirmware(); await f.backup();
  check('a cancelled port pick says to press again and pick the radio', /No port was chosen/.test(f.state.say.backup.text) && !f.state.busy);
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ pick: 'busy' }, rec));
  await f.getFirmware(); await f.install();
  check('a port open in a card says to close the card', /Close the card/.test(f.state.say.install.text));
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ loseWhileWaiting: true }, rec));
  await f.getFirmware(); f.skipBackup(); await f.install();
  check('USB-C going away while waiting says hold PTT and press Install again', !rec.flashed && f.state.say.install.cls === 'warn'
    && /hold PTT/.test(f.state.say.install.text) && /Install firmware/.test(f.state.say.install.text), f.state.say.install.text);
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ neverBootloader: true, usbC: false }, rec));
  await f.getFirmware(); f.skipBackup(); await f.install();
  check('a radio that never reaches flash mode is told how to get there', !rec.flashed && /holding PTT/.test(f.state.say.install.text));
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ inBootloader: true }, rec));
  await f.getFirmware(); await f.backup();
  check('a backup is refused in flash mode: it needs the radio on normally', !rec.download && /flash mode/.test(f.state.say.backup.text));
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ hello: '7.00.11' }, rec));
  await f.check();
  check('checking a radio on stock firmware says the install did not take', f.state.checked.state === 'stock' && f.state.say.check.cls === 'warn');
}

// ── no PTT: the ALERT firmware switches itself into flash mode ──────────────

{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ dfu: 'ok' }, rec));
  await f.getFirmware(); f.skipBackup();
  await f.install();
  check('Install asks the radio to switch itself into flash mode', rec.dfuAsked === 1 && !rec.flashed);
  check('… its port leaving then is not taken for a hold-PTT moment', f.state.say.install.cls === 'ok'
    && /switched itself into flash mode/.test(f.state.say.install.text) && !/hold PTT/.test(f.state.say.install.text), f.state.say.install.text);
  await f.install();
  check('… and the next press picks it again and installs, asking once', rec.flashed === 1 && rec.dfuAsked === 1 && rec.connects === 2);
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ dfu: 'ok', granted: true }, rec));
  await f.getFirmware(); f.skipBackup();
  await f.install();
  check('a port the browser already allows is opened with no second press', rec.flashed === 1 && rec.grantedConnects === 1
    && rec.connects === 2, JSON.stringify(rec));
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ dfu: 'noreply' }, rec));
  await f.getFirmware(); f.skipBackup();
  await f.install();
  check('older firmware that cannot do it falls back to holding PTT', rec.dfuAsked === 1 && rec.flashed === 1
    && f.state.log.some(l => /holding PTT is the way/.test(l)));
}
{
  const rec = {};
  const f = QsFlash.makeFlow(envFor({ dfu: 'ok', usbC: false }, rec));
  await f.getFirmware(); f.skipBackup();
  await f.install();
  check('on a cable the radio is not asked (it is a UV-K5 path)', !rec.dfuAsked && rec.flashed === 1);
}
check('step 3 says the newest firmware switches itself into flash mode', /switches itself into/.test(QsFlash.html(QsFlash.makeFlow(envFor({}, {})).state)));

// ── the page ─────────────────────────────────────────────────────────────────

const index = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
const at = s => index.indexOf(s);
check('index.html loads quansheng-flash.js after quansheng-firmware.js', at('quansheng-firmware.js?v=') > 0 && at('quansheng-flash.js?v=') > at('quansheng-firmware.js?v='));
check('index.html does not load the vendored installer (it loads when the updater opens)', !/vendor\/quansheng\//.test(index));
const serial = fs.readFileSync(path.join(REPO_ROOT, 'serial.js'), 'utf8');
check('the Serial Monitor has a place for the updater and opens it from the empty list', serial.includes('id="qsflash-panel"') && serial.includes('QsFlash.open()'));
const radio = fs.readFileSync(path.join(REPO_ROOT, 'serial-radio.js'), 'utf8');
check('a radio\'s card opens the updater for itself', /QsFlash\.open\(\\'' \+ id/.test(radio));

const failed = results.filter(r => !r.pass);
console.log(`\nquansheng-flash: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) { console.log('FAIL'); process.exit(1); }
console.log('PASS');
