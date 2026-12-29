'use strict';
// RpiCard — what goes on a base station's SD card, with nothing of a page in
// it: which image suits which Pi, how to open Raspberry Pi Imager on this
// repository's list, and the text of rpi-alert.conf.
//
// Two pages use it, so that a card set up on either is the same card: the
// set-up page here (app.js), and Flood-Net's "Add a base station" guide, which
// carries a byte-for-byte copy (vendor/rpi-alert/card.js there, refreshed with
// its tools/vendor/sync-rpi-alert.sh). Change it here, never there.
//
// Pure, so agent/test/card.test.js can put what it writes through the reader
// the Pi uses at boot (agent/lib/bootconf.js). Nothing here stores or sends
// anything: a password goes in as an argument and comes out in the text.

const RpiCard = (function () {
  const SITE = 'https://cdomotor-g.github.io/RPi_ALERT/';
  const REPO_URL = SITE + 'os_list.json';
  const FILE = 'rpi-alert.conf';
  // The first Raspberry Pi Imager that opens a list from a link in a web page.
  const IMAGER_MIN = '2.0.3';

  const PI = {
    pi5: { label: 'Pi 5 · 500 · CM5', sub: '64-bit · best', imager: 'Raspberry Pi 5', arch: 'arm64', note: 'Fastest choice: the RTL-SDR decoder has CPU to spare and the screen dashboard is smooth. <b>No 3.5 mm audio jack</b> — chirps play over HDMI or a USB sound card. Use the official 27 W (5 V 5 A) supply.' },
    pi4: { label: 'Pi 4 · 400 · CM4', sub: '64-bit · recommended', imager: 'Raspberry Pi 4', arch: 'arm64', note: 'The recommended base station: plenty for the RTL-SDR decoder, the screen dashboard, and the audio jack for the chirps. Use the official 15 W (5 V 3 A) supply — a weak supply makes USB receivers drop out.' },
    pi3: { label: 'Pi 3 · 3+ · CM3', sub: '64-bit', imager: 'Raspberry Pi 3', arch: 'arm64', note: 'Works well for radios, ERT-A2s and an RTL-SDR (if the decoder ever falls behind, Settings → RTL-SDR says which channel widens a stick). Audio jack for the chirps. 1 GB is just enough for the screen dashboard.' },
    z2w: { label: 'Pi Zero 2 W', sub: '64-bit · no screen dashboard', imager: 'Raspberry Pi Zero 2 W', arch: 'arm64', note: '512 MB of RAM: the full-screen dashboard is left off (the web page and console still work). Fine for a Quansheng radio or ERT-A2; an RTL-SDR hears a few channels, close together. No audio jack (use a USB sound card); Wi-Fi only unless you add a USB Ethernet adapter.' },
    old: { label: 'Pi 1 · 2 · Zero · Zero W', sub: '32-bit · radios only', imager: 'Raspberry Pi 1, 2 or Zero', arch: 'armhf', note: 'The 32-bit image. These Pis are too slow for the RTL-SDR decoder; use a Quansheng radio or an ERT-A2. No screen dashboard (text console only).' },
  };

  // What a blank form holds.
  const DEFAULTS = {
    token: '', request_token: true, name: '',
    station: null, latitude: '', longitude: '', use_gps: true,
    gps_bluetooth: '', gps_bluetooth_pin: '',
    sdr_frequency_mhz: '151.5, 151.525, 151.95, 152.4', sdr_format: 'binary', sdr_gain_db: '29.7',
    audio: 'auto', kiosk: 'auto', web_password: '',
    wifi_country: 'AU', wifi_ssid: '', wifi_password: '',
    ssh_keys: '', ssh_github: '', ssh_meganet_keys: false, ssh_password_off: false,
    remote_management: 'manage', hostname: '', timezone: 'Australia/Brisbane', ssh: true,
  };

  const SECRET = ['token', 'web_password', 'wifi_password', 'gps_bluetooth_pin', 'alert_password'];
  const KEY = /^(ssh-ed25519|sk-ssh-ed25519@openssh\.com|ecdsa-sha2-nistp(256|384|521)|sk-ecdsa-sha2-nistp256@openssh\.com|ssh-rsa) [A-Za-z0-9+/]+={0,2}( .*)?$/;

  // One line's worth: a value never carries a line of its own into the file.
  const val = (v, k) => String(v[k] == null ? '' : v[k]).replace(/[\r\n]+/g, ' ').trim();
  const sshKeys = v => String(v.ssh_keys || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const gitHubs = v => String(v.ssh_github || '').split(/[\s,;]+/).map(x => x.replace(/^@/, '')).filter(Boolean);

  // The text of rpi-alert.conf. `about`: { by, date } for its first line.
  function text(v, about) {
    const a = about || {};
    const lines = ['# RPi ALERT settings — written by ' + (a.by || SITE) + ' on ' + (a.date || new Date().toISOString().slice(0, 10)),
      '# Applied at the next boot, then renamed rpi-alert.conf.applied with the secrets removed.', ''];
    const put = (k, x) => {
      if (x === '' || x == null) return;
      // The reader takes one pair of quotes off, so a value in quotes gets a second pair.
      const s = String(x), q = s.length > 1 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0];
      lines.push(k + ' = ' + (q ? '"' + s + '"' : s));
    };
    put('token', val(v, 'token'));
    // With no token, the Pi asks Flood-Net for one at boot; an administrator
    // approves the request there.
    if (!val(v, 'token') && v.request_token) put('request_token', 'yes');
    put('name', val(v, 'name'));
    if (v.station) {
      put('location_station', v.station.id); put('location_station_name', v.station.name);
      put('latitude', v.station.lat); put('longitude', v.station.lon);
    } else { put('latitude', val(v, 'latitude')); put('longitude', val(v, 'longitude')); }
    put('use_gps', v.use_gps ? 'yes' : 'no');
    if (val(v, 'gps_bluetooth')) { put('gps_bluetooth', val(v, 'gps_bluetooth').toUpperCase().replace(/-/g, ':')); put('gps_bluetooth_pin', val(v, 'gps_bluetooth_pin')); }
    put('sdr_frequency_mhz', val(v, 'sdr_frequency_mhz'));
    put('sdr_format', val(v, 'sdr_format'));
    put('sdr_gain_db', val(v, 'sdr_gain_db') || 'auto');
    put('audio', val(v, 'audio'));
    put('kiosk', val(v, 'kiosk'));
    put('web_password', val(v, 'web_password'));
    if (val(v, 'wifi_ssid')) { put('wifi_country', val(v, 'wifi_country').toUpperCase()); put('wifi_ssid', val(v, 'wifi_ssid')); put('wifi_password', val(v, 'wifi_password')); }
    // SSH keys for the alert account (docs/access.md): a line each.
    for (const k of sshKeys(v)) put('ssh_key', k);
    put('ssh_github', gitHubs(v).join(', '));
    if (v.ssh_meganet_keys) put('ssh_meganet_keys', 'yes');
    if (v.ssh_password_off) put('ssh_password_login', 'off');
    if (val(v, 'remote_management') !== 'manage') put('remote_management', val(v, 'remote_management'));
    put('hostname', val(v, 'hostname').toLowerCase());
    put('timezone', val(v, 'timezone'));
    put('ssh', v.ssh ? 'on' : 'off');
    return lines.join('\r\n') + '\r\n';
  }

  // What would stop the Pi reading it as meant, in words. Empty: good to write.
  function problems(v) {
    const out = [];
    const lat = val(v, 'latitude'), lon = val(v, 'longitude');
    if ((lat || lon) && !(Math.abs(Number(lat)) <= 90 && Math.abs(Number(lon)) <= 180 && lat && lon)) out.push('latitude and longitude must both be numbers');
    const t = val(v, 'token');
    if (t && !/^mgn_/.test(t)) out.push('an ingest token starts with mgn_');
    const h = val(v, 'hostname');
    if (h && !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(h)) out.push('a hostname is lower-case letters, digits and dashes');
    const pw = val(v, 'wifi_password');
    if (pw && (pw.length < 8 || pw.length > 63)) out.push('a Wi-Fi password is 8–63 characters');
    // The reader takes a # after a space as a comment, except in a password.
    if (/\s#/.test(val(v, 'name'))) out.push('the name cannot have a # after a space');
    if (/\s#/.test(val(v, 'wifi_ssid'))) out.push('a Wi-Fi name with a # after a space cannot go on the card — set the Wi-Fi in Raspberry Pi Imager instead');
    const bt = val(v, 'gps_bluetooth');
    if (bt && !/^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/.test(bt)) out.push('a Bluetooth address looks like 58:A8:39:01:93:61');
    const keys = sshKeys(v), bad = keys.find(k => !KEY.test(k));
    if (bad) out.push('"' + bad.slice(0, 24) + '…" is not an SSH public key — paste the whole .pub line (it starts ssh-ed25519)');
    const gh = gitHubs(v);
    if (gh.some(u => !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(u))) out.push('GitHub user names are letters, digits and dashes');
    if (v.ssh_password_off && !keys.length && !gh.length && !v.ssh_meganet_keys) out.push('with password login off and no key, nobody could log in over SSH — add a key or a GitHub account');
    return out;
  }

  // The file as it can be shown on a screen: no token and no password.
  function redact(s) {
    return String(s).replace(new RegExp('^(' + SECRET.join('|') + ') = .+$', 'gm'), (m, k) => k + ' = ••••••••');
  }

  // A link in a page that opens Raspberry Pi Imager on our list, and the
  // command that does the same for an Imager too old for the link.
  const imagerLink = url => 'rpi-imager://open?repo=' + encodeURIComponent(url || REPO_URL);
  function imagerCommand(ua, url) {
    const u = url || REPO_URL;
    if (/Windows/.test(ua)) return '"C:\\Program Files (x86)\\Raspberry Pi Imager\\rpi-imager.exe" --repo ' + u;
    if (/Mac OS/.test(ua)) return '"/Applications/Raspberry Pi Imager.app/Contents/MacOS/rpi-imager" --repo ' + u;
    return 'rpi-imager --repo ' + u;
  }

  // The image for a Pi out of os_list.json's list, and the version in its name.
  const imageFor = (list, pi) => (list || []).find(e => (e.url || '').includes('-' + (PI[pi] || PI.pi4).arch + '.')) || null;
  const versionOf = e => ((e && e.url || '').match(/rpi-alert-([\d.]+)-/) || [, ''])[1];

  // Onto a drive the browser was given (File System Access, Chrome and Edge).
  // looksLikeCard: is it a Raspberry Pi's boot drive, not somebody's Documents?
  async function looksLikeCard(dir) {
    for (const n of ['config.txt', 'cmdline.txt']) { try { await dir.getFileHandle(n); return true; } catch (_) {} }
    return false;
  }
  async function writeTo(dir, s) {
    const fh = await dir.getFileHandle(FILE, { create: true });
    const w = await fh.createWritable();
    await w.write(s);
    await w.close();
  }

  return { SITE, REPO_URL, FILE, IMAGER_MIN, PI, DEFAULTS, text, problems, redact, imagerLink, imagerCommand, imageFor, versionOf, looksLikeCard, writeTo };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = RpiCard;
