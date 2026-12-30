// The Base Stations tab's Add a base station guide (base-station-setup.js),
// with a pretend SD card and a pretend database.
//
// What it writes is the RPi ALERT set-up page's code, copied verbatim into
// vendor/rpi-alert/ (SOURCE says from where), and that file has its own tests
// there, against the Pi's own reader. So what is checked here is the guide
// round it, loaded the way the page loads it.
//
// Checks: the vendored file is there and pinned; every step draws, for a
// phone, for Chrome or Edge on a computer and for a browser that cannot write
// to a drive; nothing says MegaNet; no password reaches the markup or the
// file as it is shown; the settings land on a card, and not on a drive that is
// not one; an unnamed station is not written; the request with the card's name
// is found, approved and followed to online; an older approval under the same
// name is not mistaken for it; a name an older token holds goes to Admin.
//
// Node only. Run:  npm run bssetup   (-v to list what passed)

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { REPO_ROOT } from './lib/paths.mjs';

const require = createRequire(import.meta.url);
const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');
const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass });
  if (!pass || VERBOSE) console.log(`  ${pass ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

// ── the vendored card code, loaded as the page loads it ─────────────────────

const VENDOR = path.join(REPO_ROOT, 'vendor/rpi-alert');
const source = fs.readFileSync(path.join(VENDOR, 'SOURCE'), 'utf8');
check('vendor/rpi-alert has card.js and LICENSE, and SOURCE names card.js', ['card.js', 'LICENSE'].every(f => fs.existsSync(path.join(VENDOR, f))) && source.includes('card.js'));
check('SOURCE records the commit it was copied from', /^commit:\s+(?!0{40})[0-9a-f]{40}/m.test(source));
const ctx = vm.createContext({ console });
vm.runInContext(fs.readFileSync(path.join(VENDOR, 'card.js'), 'utf8'), ctx, { filename: 'card.js' });
const RpiCard = vm.runInContext('RpiCard', ctx);
check('RpiCard loads as a classic script', !!(RpiCard && RpiCard.text && RpiCard.PI.pi4));

// ── the page round it ───────────────────────────────────────────────────────

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let admin = true, signedIn = true, answer = true, asked = [], pair = null, taken = null;
const db = { reqs: [], stations: [], approveErr: null };
Object.assign(globalThis, {
  esc,
  state: { activeTab: 'basestations', data: { stations: [
    { id: 'st-1', name: 'Mt Example', station_number: '012345', lat: -27.5, lon: 152.9 },
    { id: 'st-2', name: 'Twin Creek', station_number: '1', lat: -26, lon: 152 },
    { id: 'st-3', name: 'Twin Creek', station_number: '2', lat: -25, lon: 152 },
    { id: 'st-4', name: 'Nowhere', station_number: '3', lat: null, lon: null },
  ] } },
  Auth: { isSignedIn: () => signedIn, isAdmin: () => admin, role: () => (admin ? 'admin' : 'viewer') },
  BaseStations: { _liveness: s => ({ k: s.k }), take: r => { taken = r; }, show: () => {} },
  AdminTokens: { restoreFromUrl: () => { pair = globalThis.lastUrl; } },
  confirmDialog: async o => { asked.push(o); return answer; },
  announce: () => {},
  history: { replaceState: (a, b, u) => { globalThis.lastUrl = u; } },
  location: { pathname: '/', search: '', hash: '' },
  dbRpc: async (fn, args) => {
    if (fn === 'admin_ingest_token_requests') return db.reqs;
    if (fn === 'admin_base_stations') return { now: new Date().toISOString(), stations: db.stations };
    if (fn === 'admin_approve_ingest_token_request') {
      if (db.approveErr) throw new Error(db.approveErr);
      const r = db.reqs.find(x => x.id === args.p_id);
      Object.assign(r, { status: 'approved', ingest_token_id: 77, token_label: r.label, decided_at: new Date().toISOString() });
      return { id: 77, label: r.label };
    }
    throw new Error('unexpected ' + fn);
  },
});
const BsSetup = require(path.join(REPO_ROOT, 'base-station-setup.js'));

const LIST = [{ name: 'RPi ALERT (arm64)', url: 'https://example.org/rpi-alert-0.26.1-arm64.img.xz', image_download_size: 777343716 }];
const SECRET = { wifi_password: 'hunter2-hunter2', web_password: 'gate"key<1>', gps_bluetooth_pin: '987654' };
const start = (step, v, more) => {
  const s = BsSetup._with({ step, list: LIST, ...more }, RpiCard);
  Object.assign(s.v, v || {});
  return s;
};

// ── every step, on every kind of device ─────────────────────────────────────

const words = h => h.replace(/<pre class="bss-file"[\s\S]*?<\/pre>/g, '').replace(/ (?:id|for|onchange|oninput|onclick|name)="[^"]*"/g, '');
for (const dev of ['card', 'other', 'phone']) {
  for (let i = 0; i < 5; i++) {
    start(i, { name: 'Mt Example base', ...SECRET });
    const h = BsSetup._html(dev);
    check(`step ${i + 1} draws (${dev})`, h.includes('bss-title') && !/undefined|\[object|NaN/.test(h), (h.match(/.{30}(?:undefined|\[object|NaN).{30}/) || [''])[0]);
    check(`step ${i + 1} says Flood-Net, never MegaNet (${dev})`, !/meganet/i.test(words(h)), (words(h).match(/.{30}meganet.{30}/i) || [''])[0]);
    check(`step ${i + 1} holds no password (${dev})`, !Object.values(SECRET).some(p => h.includes(p) || h.includes(esc(p))));
    const tags = t => (h.match(new RegExp('<' + t + '[ >]', 'g')) || []).length === (h.match(new RegExp('</' + t + '>', 'g')) || []).length;
    check(`step ${i + 1} closes what it opens (${dev})`, ['div', 'p', 'ol', 'ul', 'li', 'label', 'span', 'details', 'button', 'form', 'b'].every(tags),
      ['div', 'p', 'ol', 'ul', 'li', 'label', 'span', 'details', 'button', 'form', 'b'].filter(t => !tags(t)).join(' '));
  }
}
start(1);
let h = BsSetup._html('card');
check('step 2 opens Raspberry Pi Imager on RPi ALERT\'s list', h.includes('href="rpi-imager://open?repo=https%3A%2F%2Fcdomotor-g.github.io%2FRPi_ALERT%2Fos_list.json"'));
check('step 2 names the image, its version and its download', h.includes('RPi ALERT (arm64)') && h.includes('0.26.1') && h.includes(LIST[0].url) && h.includes('777 MB'));
start(1, {}, { pi: 'old' });
check('an old Pi is sent to the 32-bit image', BsSetup._html('card').includes('RPi ALERT (armhf)'));
check('a phone is told so before it starts, with the link', (start(0), BsSetup._html('phone')).includes('floodwarning.net/#add-base-station'));
start(2); 
check('Chrome is offered the card; another browser only the download', BsSetup._html('card').includes('BsSetup.write()') && !BsSetup._html('other').includes('BsSetup.write()') && BsSetup._html('other').includes('BsSetup.download()'));

const d = (ua, touch, picker) => BsSetup._deviceOf({ userAgent: ua, maxTouchPoints: touch }, picker ? { showDirectoryPicker() {} } : {});
check('an iPhone, an Android phone and an iPad are phones', d('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0)', 5) === 'phone' && d('Mozilla/5.0 (Linux; Android 16) Mobile', 5, true) === 'phone' && d('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5) === 'phone');
check('Chrome on a computer can write the card; Firefox cannot', d('Mozilla/5.0 (Windows NT 10.0) Chrome/143', 0, true) === 'card' && d('Mozilla/5.0 (Windows NT 10.0) Firefox/146', 0) === 'other');

// ── the settings ────────────────────────────────────────────────────────────

const st = BsSetup._findStation, all = state.data.stations.filter(x => x.lat !== null);
check('a station by name, number or as listed', ['mt example', '012345', 'Mt Example (012345)'].every(t => (st(t, all) || {}).id === 'st-1'));
check('two stations of one name are not guessed between', st('Twin Creek', all) === null && st('Twin Creek (2)', all).id === 'st-3');

start(2, { name: 'Mt Example base', wifi_ssid: 'Shed', ...SECRET, station: { id: 'st-1', name: 'Mt Example', lat: -27.5, lon: 152.9, shown: 'Mt Example (012345)' } });
const file = BsSetup._fileText();
check('the file asks for a token and carries the name, station and Wi-Fi', /^request_token = yes\r$/m.test(file) && /^name = Mt Example base\r$/m.test(file) && /^location_station = st-1\r$/m.test(file) && /^wifi_password = hunter2-hunter2\r$/m.test(file));
check('the file says Flood-Net wrote it', /written by Flood-Net on \d{4}-\d\d-\d\d/.test(file));

function drive(name, files) {
  const d = { name, files: { ...files },
    async getFileHandle(n, o) {
      if (!(n in d.files) && !(o && o.create)) throw Object.assign(new Error('no such file'), { name: 'NotFoundError' });
      return { async createWritable() { let t = ''; return { async write(x) { t += x; }, async close() { d.files[n] = t; } }; } };
    } };
  return d;
}
const card = drive('bootfs', { 'config.txt': '' });
let s = start(2, { name: 'Mt Example base', wifi_ssid: 'Shed', ...SECRET });
await BsSetup.write(async () => card);
check('the settings land on the card, whole', card.files['rpi-alert.conf'] === BsSetup._fileText() && s.wrote === 'card' && s.say.cls === 'ok');
const docs = drive('Documents', { 'letter.txt': '' });
s = start(2, { name: 'Mt Example base' });
await BsSetup.write(async () => docs);
check('a drive that is not a card is refused, and nothing written', Object.keys(docs.files).length === 1 && !s.wrote && s.say.cls === 'bad' && s.say.text.includes('Documents'));
let picked = false;
s = start(2, { name: ' ' });
await BsSetup.write(async () => { picked = true; return card; });
check('a base station with no name is not written', !picked && !s.wrote && /name/.test(s.say.text));
s = start(2, { name: 'x' });
await BsSetup.write(async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); });
check('backing out of the picker says what to do', !s.wrote && /No drive was chosen/.test(s.say.text));

// ── approving and watching ──────────────────────────────────────────────────

const soon = () => new Date(Date.now() + 1500000).toISOString();
const req = (id, code, label, more) => ({ id, code, label, status: 'pending', requested_at: new Date().toISOString(), expires_at: soon(), detail: { board: 'Raspberry Pi 4 Model B', app: 'RPi ALERT', version: '0.26.1' }, ...more });

s = start(4, { name: 'Mt Example base' }, { wroteAt: Date.now() });
db.reqs = [req(1, 'AAAA-BBBB', 'Somebody else'), req(4, 'OLDE-CARD', 'Mt Example base', { status: 'approved', ingest_token_id: 5, decided_at: new Date(Date.now() - 7200000).toISOString() })];
db.stations = [{ id: 5, label: 'Mt Example base', k: 'online' }];
await BsSetup._poll();
h = BsSetup._html('card');
check('an older card\'s approval under the same name is not this one', !h.includes('is online.') && !h.includes('Approved.'));
check('somebody else\'s request is shown as not having the name given', h.includes('None has the name you gave') && !h.includes('is-mine'));
db.reqs.unshift(req(2, 'WDJB-MJHT', 'mt example BASE'));
await BsSetup._poll();
h = BsSetup._html('card');
check('its own request is found by name, and first', h.includes('is-mine') && h.indexOf('WDJB-MJHT') < h.indexOf('AAAA-BBBB') && h.includes('Raspberry Pi 4 Model B'));
answer = false; await BsSetup.approve(2);
check('approving asks about the code first, and no means no', asked.at(-1).title.includes('WDJB-MJHT') && db.reqs[0].status === 'pending');
answer = true; await BsSetup.approve(2); await new Promise(r => setTimeout(r, 5));
check('approved, and waiting for its first check-in', db.reqs[0].status === 'approved' && BsSetup._html('card').includes('Waiting for its first check-in'));
db.stations.push({ id: 77, label: 'mt example BASE', k: 'online' });
await BsSetup._poll();
check('online is said, with the station to open', BsSetup._html('card').includes('is online.') && BsSetup._html('card').includes('openStation(77)') && taken && taken.stations.length === 2);

s = start(4, { name: 'Again' });
db.reqs = [req(9, 'QQQQ-RRRR', 'Again')]; db.approveErr = 'a live token is already called Again, and two would be impossible to tell apart';
await BsSetup._poll(); await BsSetup.approve(9);
check('a name an older token holds goes to Admin\'s own form', pair === '/#pair=QQQQ-RRRR' && db.reqs[0].status === 'pending');

s = start(4, { name: '<img src=x onerror=alert(1)>' });
db.reqs = [req(9, '"><b>', '<img src=x onerror=alert(1)>', { detail: { board: '<script>' } })];
await BsSetup._poll();
h = BsSetup._html('card');
check('what a device says about itself is text, not markup', !h.includes('<img src=x') && !h.includes('<script>'));

admin = false;
start(4);
check('somebody who is not an administrator is told who can', /administrator/.test(BsSetup._html('phone')) && !BsSetup._html('phone').includes('Auth.open'));
signedIn = false;
check('signed out: a sign-in button', BsSetup._html('phone').includes('Auth.open()'));
globalThis.BsUsb = {};
const fold = (pi, dev) => { BsSetup._with({ step: 1, pi }); return BsSetup._html(dev).includes('BsSetup.usb()'); };
check('the USB cable experiment is offered for a Pi 5 or a Pi 4 on a computer, and nowhere else', fold('pi5', 'card') && fold('pi4', 'card') && !fold('pi5', 'phone') && !fold('pi4', 'phone') && !fold('pi3', 'card'));
delete globalThis.BsUsb;

const failed = results.filter(r => !r.pass);
console.log(failed.length ? `\nFAIL — ${failed.length} of ${results.length} checks.` : `PASS — ${results.length} checks of the Add a base station guide.`);
process.exit(failed.length ? 1 : 0);
