// MegaNet — base-station-setup.js
//
//   BsSetup   Add a base station: the guide at the top of the Base Stations tab
//             that takes a blank SD card to a base station online, in five
//             steps — which Pi, flash the card, its settings, start it,
//             approve it and watch it come online.
//
// What goes on the card is not worked out here. vendor/rpi-alert/card.js is a
// byte-for-byte copy of the RPi ALERT set-up page's own (see SOURCE beside it),
// so a card set up here and one set up there are the same card. It is loaded
// the first time the guide opens, not with the page.
//
// What a browser can and cannot do, which is why the steps are what they are:
//   - No web page may write a whole SD card: WebUSB refuses mass storage and
//     the file pickers stop at files. So Raspberry Pi Imager writes the image,
//     opened from here on RPi ALERT's list (rpi-imager://open?repo=…, Imager
//     2.0.3 or newer).
//   - Chrome and Edge on a computer may write a file into a folder the person
//     picks (showDirectoryPicker), so the settings go straight to the card's
//     bootfs drive. Any other browser gets the file as a download.
//   - A phone can do neither, so it is told so first; approving and watching
//     work there as well as anywhere.
//
// The Wi-Fi password, the web page password and the GPS PIN stay in this
// module's memory: never in the markup, storage, a log or a request. They go
// into the file on the card, or the download, and are gone when the guide
// closes, somebody signs out or the page is left.
//
// Steps 1 to 4 need no sign-in (the set-up page they mirror is public). Step 5
// is an administrator's: admin_ingest_token_requests() and the approval are
// 0048's, admin_base_stations() is 0049's, through BaseStations.
//
// After core.js (esc, termHtml) and before base-stations.js, whose tab draws
// the empty #bss-panel this fills.

const BsSetup = (function () {
  const LIB = 'vendor/rpi-alert/card.js';
  const LINK = '#add-base-station';
  const PAGE = 'https://floodwarning.net/' + LINK;
  const IMAGER_PAGE = 'https://www.raspberrypi.com/software/';
  const POLL_MS = 5000;
  // The page's own stamp, so the library is cached with this version.
  const STAMP = (function () {
    try {
      const src = typeof document !== 'undefined' && document.currentScript && document.currentScript.src;
      const m = src && /[?&]v=([^&#]+)/.exec(src);
      return m ? m[1] : '';
    } catch (_) { return ''; }
  })();

  const STEPS = [
    { icon: '🍓', name: 'Pi', title: 'Which Raspberry Pi?' },
    { icon: '💾', name: 'Flash', title: 'Flash the SD card' },
    { icon: '📝', name: 'Settings', title: 'Put its settings on the card' },
    { icon: '🔌', name: 'Start', title: 'Start the Pi' },
    { icon: '📡', name: 'Online', title: 'Approve it and watch it come online' },
  ];

  // Words that mean something particular here, on hover and in the fold.
  const TERMS = {
    flash: ['flash', 'Write a whole system onto an SD card, replacing everything that was on it.'],
    imager: ['Raspberry Pi Imager', 'Raspberry Pi\'s own free program for writing SD cards. No web page can write a whole card itself, so Flood-Net opens this one with the right list loaded.'],
    image: ['image', 'The one big file that holds everything on a base station\'s SD card: Raspberry Pi\'s system with the RPi ALERT software already on it.'],
    bootfs: ['bootfs', 'The small drive on a flashed card that a computer can open. The Pi reads its settings from there the first time it starts.'],
    token: ['token', 'The base station\'s own pass for sending readings to Flood-Net. The Pi asks for one by itself; an administrator approves it.'],
    channels: ['channels', 'The radio frequencies the stick listens to, in MHz. The four already filled in are the ones Flood-Net\'s stations use, and one stick hears them all at once.'],
  };
  const term = k => (typeof termHtml === 'function' ? termHtml(TERMS[k][0], TERMS[k][1]) : TERMS[k][0]);

  // Passwords are put into their boxes by paint(), never into the markup.
  const SECRETS = ['wifi_password', 'web_password', 'gps_bluetooth_pin'];
  const FORMATS = [['binary', 'ALERT Binary (most stations)'], ['enhanced_iflows', 'Enhanced iFLOWS'], ['ascii', 'ALERT ASCII']];
  const AUDIO = [['auto', 'Automatic'], ['live', 'Only the radio\'s real sound'], ['synth', 'A burst for every reading'], ['beep', 'A beep for every reading'], ['off', 'Off']];
  const KIOSK = [['auto', 'Dashboard when a screen is plugged in'], ['off', 'Text only']];
  const REMOTE = [['manage', 'See its health and change its settings'], ['report', 'See its health only'], ['off', 'Nothing (it will not show as online)']];

  let s = fresh();
  let lib = typeof RpiCard !== 'undefined' ? RpiCard : null;
  let timer = null;

  function fresh() {
    return { open: false, step: 0, pi: 'pi4', v: null, list: null, listErr: false, opened: false, flashed: false,
      wrote: '', wroteAt: 0, say: null, busy: false, reqs: null, reqErr: '', live: null, polled: 0, copied: false, stationNote: '' };
  }

  function isAdmin() {
    return typeof Auth !== 'undefined' && Auth.isSignedIn() && ((Auth.isAdmin && Auth.isAdmin()) || Auth.role() === 'admin');
  }

  // 'phone' (cannot touch an SD card), 'other' (a computer whose browser
  // cannot write to a drive) or 'card' (Chrome or Edge on a computer).
  function deviceOf(nav, win) {
    const ua = String(nav && nav.userAgent || '');
    // An iPad asks for the desktop site and says it is a Mac; a Mac has no touch.
    const phone = /iPhone|iPod|iPad|Android|Mobile/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1);
    if (phone) return 'phone';
    return win && 'showDirectoryPicker' in win ? 'card' : 'other';
  }
  const device = () => (typeof navigator === 'undefined' ? 'card' : deviceOf(navigator, window));

  // ── the pieces ───────────────────────────────────────────────────────────

  const btn = (label, onclick, o) => '<button type="button"' + (o && o.cls ? ' class="' + o.cls + '"' : '')
    + (o && o.off ? ' disabled' : '') + ' onclick="BsSetup.' + onclick + '">' + label + '</button>';
  const sayHtml = x => (x && x.text ? '<p class="qsf-say ' + (x.cls || '') + '" role="status">' + esc(x.text) + '</p>' : '');
  const opts = (list, cur) => list.map(o => '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('');

  // One text box. A secret's box is drawn empty and filled by fillSecrets().
  function box(v, k, label, o) {
    const x = o || {};
    const secret = SECRETS.includes(k);
    return '<label' + (x.full ? ' class="full"' : '') + '><span>' + label + '</span><input id="bss-' + k + '" name="' + k + '"'
      + (secret ? ' type="password" autocomplete="new-password" data-secret="' + k + '"' : ' type="text" value="' + esc(v[k]) + '" autocomplete="off"')
      + (x.ph ? ' placeholder="' + esc(x.ph) + '"' : '') + (x.max ? ' maxlength="' + x.max + '"' : '')
      + (x.mode ? ' inputmode="' + x.mode + '"' : '') + ' spellcheck="false" oninput="BsSetup.field(\'' + k + '\', this.value)">'
      + (x.note ? '<span class="small">' + x.note + '</span>' : '') + '</label>';
  }
  const pick = (v, k, label, list) => '<label><span>' + label + '</span><select id="bss-' + k + '" onchange="BsSetup.field(\'' + k + '\', this.value)">' + opts(list, v[k]) + '</select></label>';
  const tick = (v, k, label) => '<label class="check-label full"><input type="checkbox" id="bss-' + k + '"' + (v[k] ? ' checked' : '')
    + ' onchange="BsSetup.field(\'' + k + '\', this.checked)"><span>' + label + '</span></label>';

  // ── the five steps ───────────────────────────────────────────────────────

  function stepPi() {
    const cards = Object.keys(lib.PI).map(k => {
      const p = lib.PI[k];
      return '<label class="bss-pi' + (s.pi === k ? ' is-on' : '') + '"><input type="radio" name="bss-pi" value="' + k + '"'
        + (s.pi === k ? ' checked' : '') + ' onchange="BsSetup.setPi(this.value)"><span><b>' + esc(p.label) + '</b><span class="small">' + esc(p.sub) + '</span></span></label>';
    }).join('');
    return '<div class="bss-pis" role="radiogroup" aria-label="Raspberry Pi model">' + cards + '</div>'
      + '<p class="qsf-say" role="status">' + lib.PI[s.pi].note + '</p>'
      + '<p class="small">You also need a microSD card of 8 GB or more, a way to plug it into this computer, and the receiver: an RTL-SDR stick with its antenna, a Quansheng radio or an ERT-A2.</p>'
      + next('This is the one');
  }

  function stepFlash(dev) {
    const p = lib.PI[s.pi];
    const img = lib.imageFor(s.list, s.pi);
    const version = lib.versionOf(img);
    const choose = 'RPi ALERT (' + p.arch + ')';
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
    const row = (n, screen, what) => '<li><b class="bss-key">' + n + '</b><span><span class="small">' + screen + '</span>' + what + '</span></li>';
    return (dev === 'phone' ? phoneSay('Flashing') : '')
      + '<p>Put the microSD card in this computer. ' + term('imager') + ' will ' + term('flash') + ' it: everything on the card is replaced.</p>'
      + '<p><a class="btn-link bss-go" href="' + esc(lib.imagerLink()) + '" onclick="BsSetup.openedImager()">🍓 Open Raspberry Pi Imager</a></p>'
      + (s.opened ? sayHtml({ text: 'If your browser asks, let it open Raspberry Pi Imager. Then follow along here.', cls: 'ok' }) : '')
      + '<ol class="bss-press">'
      + row(1, 'It asks about a custom repository', 'Press <b>Switch repository</b>')
      + row(2, 'Device', 'Choose <b>' + esc(p.imager) + '</b>')
      + row(3, 'Operating system', 'Choose <b>' + esc(choose) + '</b>' + (version ? ' <span class="small">version ' + esc(version) + '</span>' : ''))
      + row(4, 'Storage', 'Choose your <b>SD card</b>. Check its size: nothing else should be that small')
      + row(5, 'Customisation', 'Set a <b>user name and password</b>. Skip the rest, it comes next here')
      + row(6, 'Writing', 'Press <b>Write</b> and wait for it to finish')
      + '</ol>'
      + '<details class="qsf-key" data-fold="noimager"><summary>Nothing opened, or it does not list RPi ALERT?</summary>'
      + '<ul class="bss-list"><li>Get Raspberry Pi Imager ' + esc(lib.IMAGER_MIN) + ' or newer from <a href="' + IMAGER_PAGE + '" target="_blank" rel="noopener">raspberrypi.com/software</a>, then press the button again. Older ones do not open from a web page.</li>'
      + '<li>An older one you cannot update: start it with this line. ' + (/Windows/.test(ua) ? 'Press Win+R, paste it, press Enter.' : /Mac OS/.test(ua) ? 'Paste it into Terminal.' : 'Paste it into a terminal.')
      + '<pre class="bss-cmd">' + esc(lib.imagerCommand(ua)) + '</pre></li>'
      + (img ? '<li>Or <a href="' + esc(img.url) + '" rel="noopener">download the ' + term('image') + '</a>' + (img.image_download_size ? ' (' + Math.round(img.image_download_size / 1e6) + ' MB)' : '') + ' and choose <b>Use custom</b> in Imager\'s list of systems.</li>'
        : s.listErr ? '<li>The image itself is on <a href="' + esc(lib.SITE) + '" target="_blank" rel="noopener">the RPi ALERT set-up page</a>.</li>' : '')
      + '</ul></details>'
      + (dev !== 'phone' && (s.pi === 'pi5' || s.pi === 'pi4') && typeof BsUsb !== 'undefined' ? '<details class="qsf-key" data-fold="usb"><summary>No card reader? An experiment for a ' + (s.pi === 'pi5' ? 'Pi 5' : 'Pi 4 that already runs') + '</summary>'
        + '<p>The card can stay in the Pi and be flashed over its USB-C cable. It has never been tried on a real Pi, so only with a spare one. ' + btn('🧪 Try it', 'usb()') + '</p></details>' : '')
      + next('The card is written');
  }

  function stepSettings(dev) {
    const v = s.v;
    const more = '<div class="form-grid">'
      + pick(v, 'sdr_format', 'What the stations send', FORMATS)
      + box(v, 'sdr_gain_db', 'Stick gain, dB', { ph: 'auto', max: 6 })
      + tick(v, 'use_gps', 'Use a GPS for the location when one is plugged in')
      + box(v, 'gps_bluetooth', 'Bluetooth GPS address', { ph: '58:A8:39:01:93:61', max: 17 })
      + box(v, 'gps_bluetooth_pin', 'Bluetooth GPS PIN', { max: 16 })
      + pick(v, 'audio', 'Sound on the speaker', AUDIO)
      + pick(v, 'kiosk', 'Screen', KIOSK)
      + pick(v, 'remote_management', 'What Flood-Net may do', REMOTE)
      + box(v, 'hostname', 'Name on the network', { ph: 'rpi-alert', max: 63 })
      + box(v, 'timezone', 'Time zone', { max: 60 })
      + box(v, 'ssh_github', 'GitHub accounts that may log in (SSH)', { ph: 'one, another', max: 300 })
      + tick(v, 'ssh', 'Remote login (SSH) on')
      + tick(v, 'ssh_meganet_keys', 'Flood-Net\'s team SSH keys may log in too')
      + '</div>';
    return (dev === 'phone' ? phoneSay('Writing the settings') : '')
      + '<p><b>Take the card out of the computer and put it back in.</b> A drive called ' + term('bootfs') + ' appears. If Windows offers to format another drive, press Cancel.</p>'
      + '<form class="bss-form" autocomplete="off" onsubmit="return false">'
      + '<div class="form-grid">'
      + box(v, 'name', 'Name of this base station', { ph: 'e.g. Mt Stuart base', max: 80, full: true })
      + '<label class="full"><span>The station it is at</span><input type="text" id="bss-station" list="bss-stations" placeholder="Station name or number" autocomplete="off" spellcheck="false" value="'
      + esc(v.station ? v.station.shown : '') + '" onfocus="BsSetup.fillStations()" oninput="BsSetup.station(this.value)"><datalist id="bss-stations"></datalist><span class="small" id="bss-station-note">' + esc(stationNote()) + '</span></label>'
      + '<div class="full bss-latlon" id="bss-latlon"' + (v.station ? ' hidden' : '') + '>'
      + box(v, 'latitude', '…or its latitude', { ph: '-27.4698', mode: 'text', max: 14 }) + box(v, 'longitude', 'and longitude', { ph: '153.0251', mode: 'text', max: 14 }) + '</div>'
      + box(v, 'sdr_frequency_mhz', 'Radio ' + term('channels') + ', MHz', { full: true, max: 200 })
      + box(v, 'wifi_ssid', 'Wi-Fi name', { ph: 'Leave empty for a network cable', max: 32 })
      + box(v, 'wifi_password', 'Wi-Fi password', { max: 63 })
      + box(v, 'web_password', 'Password for its own web page', { full: true, max: 100, note: 'Recommended. Left empty, the Pi makes one up and shows it on its screen.' })
      + '</div>'
      + '<details class="qsf-key" data-fold="more"><summary>More settings (these are fine as they are)</summary>' + more + '</details>'
      + '</form>'
      + '<p class="small">🔒 The passwords go only into the file on the card, never to Flood-Net. The Pi wipes them from the card once it has read them.</p>'
      + '<div id="bss-problems">' + problemsHtml() + '</div>'
      + '<div class="button-group">'
      + (dev === 'card' ? btn('💾 Write to the SD card…', 'write()', { cls: 'primary', off: s.busy }) + btn('Download the file instead', 'download()')
        : btn('⬇️ Download ' + esc(lib.FILE), 'download()', { cls: dev === 'other' ? 'primary' : '' }))
      + '</div>'
      + '<p class="small">' + (dev === 'card' ? 'When the browser asks for a folder, choose the drive called <b>bootfs</b> and allow it to save changes.'
        : dev === 'other' ? 'This browser cannot write to a drive, so copy the downloaded file onto the <b>bootfs</b> drive. Chrome or Edge can put it there for you.' : '') + '</p>'
      + sayHtml(s.say)
      + '<details class="qsf-key" data-fold="file"><summary>What the file says</summary><pre class="bss-file" id="bss-file">' + esc(fileShown()) + '</pre></details>'
      + next(s.wrote ? 'It is on the card' : 'Next', !s.wrote);
  }

  function stepStart() {
    const li = (icon, t) => '<li><span aria-hidden="true">' + icon + '</span><span>' + t + '</span></li>';
    return '<ol class="bss-do">'
      + li('💾', '<b>Card</b> into the Pi. Eject it from the computer first.')
      + li('📻', '<b>Receiver</b> into a USB port, with its antenna on.')
      + li('🌐', '<b>Network cable</b>, if you gave it no Wi-Fi.')
      + li('🖥️', '<b>Screen</b>, if you have one. It shows the code you will check next.')
      + li('🔌', '<b>Power</b> last, from the Pi\'s own supply.')
      + '</ol>'
      + '<p class="small">The first start is the slow one: it stretches itself over the card and restarts. Leave it powered.</p>'
      + next('It is powered up');
  }

  // Which of the waiting requests is this one: the name on the card, whatever its case.
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  function reading() {
    const name = s.v && s.v.name;
    const reqs = s.reqs || [];
    const waiting = reqs.filter(r => r.status === 'pending');
    const mine = name ? waiting.filter(r => same(r.label, name)) : [];
    // An approval from before this card was written is an older card's. Ten
    // minutes' grace, since the two times come from two clocks.
    const recent = r => !s.wroteAt || !(Date.parse(r.decided_at) < s.wroteAt - 600000);
    const done = name && !mine.length ? reqs.find(r => r.status === 'approved' && !r.token_revoked_at && same(r.label, name) && recent(r)) : null;
    const stations = (s.live && s.live.stations) || [];
    const id = s.approvedId != null ? s.approvedId : done ? done.ingest_token_id : null;
    const st = id != null ? stations.find(x => x.id === id) || null : null;
    const l = st && typeof BaseStations !== 'undefined' ? BaseStations._liveness(st) : null;
    return { waiting: mine.concat(waiting.filter(r => !mine.includes(r))), mine, approved: id != null, id, station: st, online: !!(l && l.k === 'online'), liveness: l };
  }

  function reqHtml(r, mine) {
    const d = r.detail && typeof r.detail === 'object' ? r.detail : {};
    const about = [d.board, d.app ? d.app + (d.version ? ' ' + d.version : '') : ''].filter(Boolean).map(x => String(x).slice(0, 80)).join(' · ');
    return '<div class="bss-req' + (mine ? ' is-mine' : '') + '"><span class="adm-req-code" aria-label="Code ' + esc(String(r.code).split('').join(' ')) + '">' + esc(r.code) + '</span>'
      + '<div><b>' + esc(r.label) + '</b>' + (mine ? ' <span class="small">the name you gave this one</span>' : '')
      + (about ? '<div class="small">' + esc(about) + '</div>' : '')
      + '<div class="button-group">' + btn('Check the code and approve…', 'approve(' + Number(r.id) + ')', { cls: mine ? 'primary' : '', off: s.busy })
      + '</div></div></div>';
  }

  function stepOnline() {
    if (!isAdmin()) {
      const signed = typeof Auth !== 'undefined' && Auth.isSignedIn();
      return '<p>The Pi is asking Flood-Net for its ' + term('token') + '. An administrator approves it, then its readings start to arrive.</p>'
        + (signed ? sayHtml({ text: 'Your sign-in is not an administrator\'s. Ask one to open this step, or Admin, Ingest tokens, and approve it.', cls: 'warn' })
          : '<div class="button-group"><button type="button" class="primary" onclick="Auth.open()">🔑 Sign in to approve it</button></div>')
        + '<p class="small">This step works on a phone too: open Flood-Net\'s Base Stations tab there and choose Add a base station.</p>';
    }
    return '<div id="bss-live">' + liveHtml() + '</div>';
  }

  function liveHtml() {
    const r = reading();
    const line = (state, t) => '<li class="' + state + '"><span aria-hidden="true">' + (state === 'done' ? '✓' : state === 'now' ? '•' : '') + '</span>' + t + '</li>';
    const asked = r.approved || r.mine.length > 0;
    const track = '<ol class="bss-track">'
      + line(asked ? 'done' : 'now', 'It asks')
      + line(r.approved ? 'done' : asked ? 'now' : '', 'You approve')
      + line(r.online ? 'done' : r.approved ? 'now' : '', 'It is online') + '</ol>';
    let h = track;
    if (s.reqErr) h += sayHtml({ text: s.reqErr, cls: 'bad' });
    if (r.online) {
      h += sayHtml({ text: '🎉 ' + r.station.label + ' is online.', cls: 'ok' })
        + '<div class="button-group">' + btn('Open it below', 'openStation(' + Number(r.id) + ')', { cls: 'primary' }) + btn('Add another', 'another()') + '</div>'
        + '<p class="small">New versions: open it and look under its software. It starts on the version that was flashed.</p>';
    } else if (r.approved) {
      h += sayHtml({ text: 'Approved. Waiting for its first check-in, usually within a minute or two.', cls: 'busy' });
    } else if (!r.waiting.length) {
      h += sayHtml({ text: s.reqs === null ? 'Looking for it…' : 'Listening. Nothing has asked yet.', cls: 'busy' });
    } else {
      h += '<p>' + (r.mine.length ? 'Here it is. Its screen, or its own web page, shows the same code.' : s.v.name ? 'These are waiting. None has the name you gave, so check the code before you approve one.' : 'Waiting for approval. Check the code against the one the Pi shows.') + '</p>'
        + r.waiting.slice(0, 6).map(x => reqHtml(x, r.mine.includes(x))).join('');
    }
    h += sayHtml(s.say);
    if (!r.online) {
      h += '<details class="qsf-key" data-fold="stuck"><summary>Nothing after ten minutes?</summary><ul class="bss-list">'
        + '<li><b>Wi-Fi:</b> check the name and password, or plug in a network cable.</li>'
        + '<li><b>Its own hotspot:</b> with no network it makes a Wi-Fi network of its own, called RPi-ALERT and its name. The password is on its screen, and its settings are at http://rpi-alert.local.</li>'
        + '<li><b>Power:</b> a weak supply is the usual cause. Use the Pi\'s own.</li>'
        + '<li><b>The card:</b> put it back in the computer. If <code>rpi-alert.conf</code> is still there and not <code>rpi-alert.conf.applied</code>, the Pi never read it.</li></ul></details>';
    }
    return h;
  }

  function phoneSay(what) {
    return '<div class="qsf-say warn bss-phone"><b>' + what + ' needs a computer</b> with Chrome or Edge, because a phone cannot write an SD card. Open this there:'
      + '<div class="button-group"><code>floodwarning.net/' + LINK + '</code>' + btn(s.copied ? '✓ Copied' : 'Copy the link', 'copyLink()') + '</div></div>';
  }

  function next(label, quiet) {
    return '<div class="button-group bss-nav">' + (s.step ? btn('← Back', 'go(' + (s.step - 1) + ')') : '')
      + btn(esc(label) + ' →', 'go(' + (s.step + 1) + ')', { cls: quiet ? '' : 'primary' }) + '</div>';
  }

  // ── the settings ─────────────────────────────────────────────────────────

  const today = () => new Date().toISOString().slice(0, 10);
  const values = () => Object.assign({}, s.v, { token: '', request_token: true });
  const fileText = () => lib.text(values(), { by: 'Flood-Net', date: today() });
  // For the screen: no password, however it was typed.
  const fileShown = () => lib.redact(fileText());

  function problems() {
    const out = lib.problems(values());
    if (!String(s.v.name || '').trim()) out.unshift('give it a name, so you can tell it apart when it asks to join');
    return out;
  }
  function problemsHtml() {
    const p = problems();
    return p.length ? '<p class="qsf-say warn">Before it goes on the card: ' + p.map(esc).join('; ') + '.</p>' : '';
  }

  const stations = () => ((typeof state !== 'undefined' && state.data && state.data.stations) || [])
    .filter(x => x && !x.deleted_at && isFinite(x.lat) && isFinite(x.lon) && x.lat !== null && x.lon !== null && x.lat !== '' && x.lon !== '');
  const shownAs = x => x.name + (x.station_number ? ' (' + x.station_number + ')' : '');
  function findStation(typed, list) {
    const t = String(typed || '').trim().toLowerCase();
    if (!t) return null;
    const exact = list.find(x => shownAs(x).toLowerCase() === t || String(x.station_number || '').toLowerCase() === t);
    if (exact) return exact;
    const named = list.filter(x => String(x.name).toLowerCase() === t);
    return named.length === 1 ? named[0] : null;
  }
  function stationNote() {
    if (s.v.station) return '✓ ' + s.v.station.shown + ', ' + Number(s.v.station.lat).toFixed(4) + ', ' + Number(s.v.station.lon).toFixed(4);
    return s.stationNote || (stations().length ? 'Pick it from the list, or give the coordinates below.' : 'The station list is not loaded, so give the coordinates below.');
  }

  function field(k, x) {
    s.v[k] = x;
    freshen();
  }
  function station(typed) {
    const hit = findStation(typed, stations());
    s.v.station = hit ? { id: hit.id, name: hit.name, lat: hit.lat, lon: hit.lon, shown: shownAs(hit) } : null;
    s.stationNote = typed && !hit ? 'Not a station yet. Keep typing, or pick one from the list.' : '';
    const note = document.getElementById('bss-station-note'), ll = document.getElementById('bss-latlon');
    if (note) note.textContent = stationNote();
    if (ll) ll.hidden = !!hit;
    freshen();
  }
  function fillStations() {
    const dl = document.getElementById('bss-stations');
    if (!dl || dl.children.length) return;
    const frag = document.createDocumentFragment();
    stations().forEach(x => { const o = document.createElement('option'); o.value = shownAs(x); frag.appendChild(o); });
    dl.appendChild(frag);
  }
  // Typing changes what the file says and what is wrong with it, nothing else:
  // the boxes are never redrawn under somebody's hands.
  function freshen() {
    s.wrote = ''; s.say = null;
    const p = document.getElementById('bss-problems'), f = document.getElementById('bss-file');
    if (p) p.innerHTML = problemsHtml();
    if (f) f.textContent = fileShown();
    if (typeof BsUsb !== 'undefined') BsUsb.settingsChanged();
  }

  // ── onto the card ────────────────────────────────────────────────────────

  const say = (text, cls) => { s.say = { text, cls: cls || '' }; paint(); };

  // The folder picker first: a browser shows it only straight after the click.
  async function write(pickDir) {
    if (s.busy) return;
    const p = problems();
    if (p.length) { say('Not written yet: ' + p.join('; ') + '.', 'bad'); return; }
    const mine = s;
    let dir;
    try {
      dir = await (pickDir || (() => window.showDirectoryPicker({ mode: 'readwrite', id: 'rpi-bootfs' })))();
    } catch (err) {
      if (s !== mine) return;
      say(err && err.name === 'AbortError' ? 'No drive was chosen, so nothing was written. Press the button again and choose bootfs.'
        : 'The browser would not open that drive: ' + (err && err.message) + '. Download the file instead and copy it onto bootfs.', 'bad');
      return;
    }
    s.busy = true; say('Writing…', 'busy');
    try {
      if (!(await lib.looksLikeCard(dir))) {
        if (s === mine) say('“' + dir.name + '” is not the card\'s bootfs drive, so nothing was written. Choose the drive called bootfs: it appears when you put the flashed card back in.', 'bad');
        return;
      }
      await lib.writeTo(dir, fileText());
      if (s !== mine) return;
      s.wrote = 'card'; s.wroteAt = Date.now();
      say('Written to the card. Eject it from the computer before you take it out.', 'ok');
    } catch (err) {
      if (s === mine) say('It could not be written: ' + (err && err.message) + '. Check the card is not locked, or download the file and copy it onto bootfs.', 'bad');
    } finally { mine.busy = false; if (s === mine) paint(); }
  }

  // The Pi looks for this exact name, so this is the one download not called floodnet-….
  function download() {
    const p = problems();
    if (p.length) { say('Not ready yet: ' + p.join('; ') + '.', 'bad'); return; }
    const url = URL.createObjectURL(new Blob([fileText()], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url; a.download = lib.FILE;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    s.wrote = 'download'; s.wroteAt = Date.now();
    say('Downloaded. Copy ' + lib.FILE + ' onto the bootfs drive with exactly that name, then delete the download: it holds the passwords.', 'ok');
  }

  // ── approving and watching ───────────────────────────────────────────────

  const watching = () => s.open && s.step === 4 && isAdmin()
    && typeof state !== 'undefined' && state.activeTab === 'basestations';

  async function poll() {
    if (!watching()) { stopWatch(); return; }
    if (typeof document !== 'undefined' && document.hidden) return;
    const mine = s;
    try {
      const rows = await dbRpc('admin_ingest_token_requests', {});
      if (s !== mine) return;
      s.reqs = Array.isArray(rows) ? rows : [];
      s.reqErr = '';
      if (reading().approved) {
        const live = await dbRpc('admin_base_stations', {});
        if (s !== mine) return;
        s.live = live;
        if (typeof BaseStations !== 'undefined') BaseStations.take(live);
      }
    } catch (err) { if (s !== mine) return; s.reqErr = 'Could not ask Flood-Net: ' + err.message; }
    paintLive();
    if (reading().online) stopWatch();
  }
  function watch() { stopWatch(); if (!watching()) return; poll(); timer = setInterval(poll, POLL_MS); }
  function stopWatch() { clearInterval(timer); timer = null; }

  async function approve(id) {
    const r = (s.reqs || []).find(x => x.id === id);
    if (!r || s.busy) return;
    if (!(await confirmDialog({ title: 'Does the Pi show ' + r.code + '?',
      message: 'Look on its screen, or on its own web page. Approving lets “' + r.label + '” send readings to Flood-Net. If the codes differ, it is somebody else\'s.',
      confirm: 'Yes, approve it', cancel: 'Not yet' }))) return;
    const mine = s;
    s.busy = true; s.say = null; paintLive();
    try {
      const got = await dbRpc('admin_approve_ingest_token_request', { p_id: r.id });
      if (s !== mine) return;
      s.approvedId = got.id;
      if (typeof announce === 'function') announce(r.label + ' is approved.');
    } catch (err) {
      if (s !== mine) return;
      // A card flashed again asks under the name its old token still holds.
      // Replacing one is a choice Admin's own form explains, so it goes there.
      if (/already called/.test(err.message)) { s.busy = false; toAdmin(r.code); return; }
      s.say = { text: 'It was not approved: ' + err.message, cls: 'bad' };
    } finally { mine.busy = false; }
    paintLive(); poll();
  }

  // Admin → Ingest tokens with this request's form open, the way a phone notice opens it.
  function toAdmin(code) {
    history.replaceState(null, '', location.pathname + location.search + '#pair=' + code);
    if (typeof AdminTokens !== 'undefined') AdminTokens.restoreFromUrl();
    if (typeof Toast !== 'undefined') Toast.done('An older base station has this name. Choose here to replace it, then come back to Base Stations.');
  }

  // The USB cable experiment (base-station-usb.js) has a panel of its own and
  // puts these settings on the card itself, when they are complete.
  function usb() { if (typeof BsUsb !== 'undefined') BsUsb.open(s.pi); }
  function usbSettings() {
    const ok = !!(s.open && s.v && lib && !problems().length);
    return { ok, name: ok ? s.v.station_name : '', file: lib ? lib.FILE : '', text: () => fileText() };
  }
  function usbWrote() { if (!s.open) return; s.wrote = 'card'; s.wroteAt = Date.now(); s.say = null; paint(); }

  function openStation(id) { if (typeof BaseStations !== 'undefined') BaseStations.show(id); }

  // ── the panel ────────────────────────────────────────────────────────────

  function html(dev) {
    if (!lib || !s.v) return '<div class="panel"><p class="small">' + (s.listErr ? 'The guide could not be loaded. Reload the page and try again.' : 'Loading…') + '</p></div>';
    const d = dev || device();
    const done = [s.step > 0, s.flashed, !!s.wrote, s.step > 3, reading().online];
    const strip = '<ol class="bss-strip">' + STEPS.map((x, i) => '<li class="' + (i === s.step ? 'now' : done[i] ? 'done' : '') + '"><button type="button" onclick="BsSetup.go(' + i + ')"'
      + (i === s.step ? ' aria-current="step"' : '') + ' aria-label="Step ' + (i + 1) + ', ' + esc(x.title) + (done[i] ? ', done' : '') + '"><span class="bss-ic" aria-hidden="true">' + (done[i] && i !== s.step ? '✓' : x.icon) + '</span><span>' + x.name + '</span></button></li>').join('') + '</ol>';
    const body = [stepPi, stepFlash, stepSettings, stepStart, stepOnline][s.step](d);
    const words = Object.keys(TERMS).map(k => '<dt>' + esc(TERMS[k][0]) + '</dt><dd>' + esc(TERMS[k][1]) + '</dd>').join('');
    return '<div class="panel bss" aria-labelledby="bss-h"><div class="panel-header"><h2 id="bss-h">Add a base station</h2>'
      + '<button type="button" class="exp-btn-sm" onclick="BsSetup.close()" aria-label="Close the guide">Close</button></div>'
      + (d === 'phone' && s.step === 0 ? phoneSay('Setting up the card') : '')
      + strip
      + '<h3 class="bss-title" id="bss-title" tabindex="-1">' + (s.step + 1) + '. ' + esc(STEPS[s.step].title) + '</h3>'
      + body
      + (s.step === 4 ? '<div class="button-group bss-nav">' + btn('← Back', 'go(3)') + '</div>' : '')
      + '<details class="qsf-key" data-fold="words"><summary>What the words here mean</summary><dl>' + words + '</dl></details></div>';
  }

  const hostEl = () => (typeof document === 'undefined' ? null : document.getElementById('bss-panel'));

  function paint() {
    const host = hostEl();
    if (!host) return;
    if (!s.open) { host.innerHTML = ''; return; }
    const a = document.activeElement;
    const at = a && host.contains(a) ? (a.id ? '#' + a.id : a.getAttribute('onclick')) : null;
    const folds = new Set(Array.from(host.querySelectorAll('details[data-fold]')).filter(d => d.open).map(d => d.dataset.fold));
    host.innerHTML = html();
    host.querySelectorAll('details[data-fold]').forEach(d => { if (folds.has(d.dataset.fold)) d.open = true; });
    host.querySelectorAll('input[data-secret]').forEach(i => { i.value = s.v[i.dataset.secret] || ''; });
    // The keyboard stays on the control it was on: found by its id, or by what it does.
    const back = !at ? null : at[0] === '#' ? document.getElementById(at.slice(1)) : Array.from(host.querySelectorAll('[onclick]')).find(e => e.getAttribute('onclick') === at);
    if (back) back.focus({ preventScroll: true });
  }
  // A poll repaints only what it moved, and only when it moved.
  function paintLive() {
    const el = typeof document !== 'undefined' && document.getElementById('bss-live');
    if (!el) return;
    const h = liveHtml();
    if (el.dataset.was === h) return;
    const open = Array.from(el.querySelectorAll('details[data-fold]')).some(d => d.open);
    el.innerHTML = h; el.dataset.was = h;
    if (open) el.querySelectorAll('details[data-fold]').forEach(d => { d.open = true; });
  }

  function loadLib() {
    if (lib) return Promise.resolve(lib);
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = LIB + (STAMP ? '?v=' + encodeURIComponent(STAMP) : '');
      el.onload = () => { lib = typeof RpiCard !== 'undefined' ? RpiCard : null; lib ? resolve(lib) : reject(new Error('it did not load')); };
      el.onerror = () => reject(new Error('it did not load'));
      document.head.appendChild(el);
    });
  }

  function begin() { if (!s.v && lib) s.v = Object.assign({}, lib.DEFAULTS); }

  async function open() {
    if (s.open) { focusTitle(); return; }
    s.open = true;
    paint();
    const mine = s;
    try { await loadLib(); } catch (_) { if (s === mine) { s.listErr = true; paint(); } return; }
    if (s !== mine) return;
    begin(); paint(); focusTitle();
    // For the version and the direct download only; the steps work without it.
    try {
      const r = await fetch(lib.REPO_URL, { cache: 'no-cache' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const list = (await r.json()).os_list || [];
      if (s !== mine) return;
      s.list = list;
    } catch (_) { if (s === mine) s.listErr = true; }
    if (s === mine && s.step === 1) paint();
  }

  // Closing forgets everything typed, the passwords first of all.
  function forget() { stopWatch(); s = fresh(); }
  async function close() {
    const typed = s.v && lib && !s.wrote && ['name', 'wifi_ssid', 'wifi_password', 'web_password'].some(k => s.v[k]);
    if (typed && !(await confirmDialog({ title: 'Close the guide?', message: 'What you typed is not on the card yet, and closing forgets it.', confirm: 'Close it', cancel: 'Keep going' }))) return;
    forget(); paint();
    const b = typeof document !== 'undefined' && document.getElementById('bss-open');
    if (b) b.focus();
  }

  function focusTitle() {
    const h = typeof document !== 'undefined' && document.getElementById('bss-title');
    if (!h) return;
    h.focus({ preventScroll: true });
    const p = hostEl(), top = p && p.getBoundingClientRect().top;
    if (p && (top < 0 || top > window.innerHeight * 0.5)) p.scrollIntoView({ block: 'start' });
  }

  function go(i) {
    if (i < 0 || i >= STEPS.length || !lib) return;
    if (s.step === 1 && i === 2) s.flashed = true;
    s.step = i;
    if (s.say && s.say.cls !== 'ok') s.say = null;
    if (i !== 2) s.say = null;
    paint(); focusTitle(); watch();
  }

  function setPi(k) { s.pi = k; paint(); const r = document.querySelector('input[name="bss-pi"][value="' + k + '"]'); if (r) r.focus(); }
  // The link is followed as it is: a moment later, so the click is not taken from under it.
  function openedImager() { setTimeout(() => { s.opened = true; paint(); }, 300); }

  async function copyLink() {
    try { await navigator.clipboard.writeText(PAGE); s.copied = true; } catch (_) { s.copied = false; }
    paint();
    if (s.copied && typeof announce === 'function') announce('Link copied.');
  }

  // The next one starts from the same Pi, channels and Wi-Fi; its name, place
  // and web page password are its own.
  function another() {
    const old = s;
    forget();
    s.open = true; s.pi = old.pi; s.list = old.list;
    s.v = Object.assign({}, old.v, { name: '', station: null, latitude: '', longitude: '', web_password: '', hostname: '' });
    paint(); focusTitle();
  }

  // base-stations.js calls this once its tab is drawn, so a guide left open comes back.
  function init() { paint(); watch(); if (typeof registerTabTeardown === 'function') registerTabTeardown('base-station-setup', stopWatch); }

  // Signing in must not lose the form; signing out takes the passwords with it.
  // A token renewed every hour is neither, and must not redraw a form being typed in.
  let was = '';
  function authChanged() {
    const now = isAdmin() ? 'admin' : typeof Auth !== 'undefined' && Auth.isSignedIn() ? 'user' : '';
    if (now === was) return;
    if (was && !now) forget();
    was = now;
    paint(); watch();
  }

  // floodwarning.net/#add-base-station opens the guide: the link a phone hands to a computer.
  function restoreFromUrl() {
    if (location.hash !== LINK) return;
    history.replaceState(null, '', location.pathname + location.search);
    state.activeTab = 'basestations';
    renderTabs(); renderMain();
    open();
  }

  return { open, close, go, init, authChanged, restoreFromUrl, usb, setPi, openedImager, field, station, fillStations, write, download,
           approve, openStation, another, copyLink, isOpen: () => s.open,
           // Pure, or handed their state, for test/base-station-setup.mjs.
           _settings: usbSettings, _wrote: usbWrote, _deviceOf: deviceOf, _findStation: findStation, _html: html, _poll: poll, _fileText: fileText,
           _with: (x, c) => { if (c) lib = c; s = Object.assign(fresh(), { open: true }, x); begin(); return s; } };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BsSetup;
