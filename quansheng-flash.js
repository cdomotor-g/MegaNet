// MegaNet — quansheng-flash.js
//
//   QsFlash   put the ALERT receiver firmware on a UV-K5 V3 / UV-K1 radio, or
//             update it, from the Serial Monitor tab: the newest build the
//             setup site offers, installed exactly the way the setup site's own
//             installer installs it.
//
// The radio work is not written here. vendor/quansheng/k5protocol.js and
// k5radio.js are byte-for-byte copies of the setup site's installer
// (cdomotor-g/quansheng_alert_ALL docs/js, see vendor/quansheng/SOURCE), which
// has flashed real radios; this file is the steps round them. They are loaded
// the first time the updater opens, not with the page: nobody else needs them,
// and they would put K5, K5Radio and withTimeout into the page's shared scope
// for everybody.
//
// What it refuses, and why:
//   - anything but a V3 / UV-K1. The bootloader's own beacon says which chip
//     the radio is (7.x is a V3, 2.x the older UV-K5) and code for one chip
//     leaves the other unable to start. The setup site can install the older
//     radios, and can be overridden for a bootloader nobody has catalogued;
//     Flood-Net does neither and sends people there instead.
//   - a download that does not match the checksum the setup site published.
//   - a file that is not firmware for a V3 (K5.checkImage).
//
// The steps: get the firmware, back up the radio (optional), switch it on in
// flash mode and install, check what it is running. On USB-C the radio's port
// goes away whenever it switches off and comes back under another name in
// flash mode, so each step that needs the radio asks for the port again; the
// browser only shows its port picker during a click, so the port is the first
// thing each button asks for.
//
// makeFlow(env) is the steps with nothing of the page in them, so Node can run
// them against a pretend radio (test/quansheng-flash.mjs). After core.js (esc,
// termHtml) and quansheng-firmware.js (QsFirmware); before serial.js, which
// opens it.

const QsFlash = (function () {
  const FAMILY = 'v3';
  const LIBS = ['vendor/quansheng/k5protocol.js', 'vendor/quansheng/k5radio.js'];
  // The page's own stamp, so the libraries are cached with this version.
  const STAMP = (function () {
    try {
      const src = typeof document !== 'undefined' && document.currentScript && document.currentScript.src;
      const m = src && /[?&]v=([^&#]+)/.exec(src);
      return m ? m[1] : '';
    } catch (_) { return ''; }
  })();

  // Words that mean something particular here, on hover and in the fold.
  const TERMS = {
    flashMode: ['flash mode', 'The radio waiting to be given new firmware, with its screen blank. You get there by switching it on while holding the PTT button, or the ALERT firmware from 22 December 2026 on switches itself there when Flood-Net asks. Its own name for this is the bootloader.'],
    backup: ['backup', 'A copy of the radio\'s memory: channels, settings and its calibration, which is set for each radio at the factory. Installing firmware does not touch it, but the copy is there if anything ever does.'],
    build: ['build', 'One compiled copy of the firmware, named by the commit of the source it was built from. The setup site builds a new one each Monday when the source has changed.'],
    usbc: ['USB-C', 'The UV-K5 V3 and UV-K1 have a USB-C socket that talks to a computer, so they need no programming cable. The older UV-K5 needs a cable and the setup site.'],
  };
  const term = k => (typeof termHtml === 'function' ? termHtml(TERMS[k][0], TERMS[k][1]) : TERMS[k][0]);

  function fileStamp(now) {
    const d = now || new Date();
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  function looksEmpty(bytes, range) {
    const part = bytes.subarray(range[0], range[1]);
    return part.length === 0 || part.every(b => b === 0xff) || part.every(b => b === 0x00);
  }

  // ---- the steps, with nothing of the page in them ----------------------------
  //
  // env: { K5, Radio, manifest(), fetchBytes(url), sha256hex(bytes), download(bytes, name), now() }
  // Each step says how it went in s.say[step] = { text, cls } (cls '', 'busy', 'ok', 'warn', 'bad'),
  // and calls onChange() whenever anything it shows has moved.
  function makeFlow(env, onChange) {
    const changed = () => { if (onChange) onChange(); };
    const s = {
      build: null, image: null, man: null, radio: null, usbC: null,
      busy: '', refused: null, restarting: false, backedUp: false, skippedBackup: false, flashed: false, checked: null,
      progress: { backup: 0, install: 0 },
      say: { fw: { text: '', cls: '' }, backup: { text: '', cls: '' }, install: { text: '', cls: '' }, check: { text: '', cls: '' } },
      log: [],
    };
    const log = line => { s.log.push(line); if (s.log.length > 200) s.log.shift(); };
    const say = (step, text, cls) => { s.say[step] = { text, cls: cls || '' }; changed(); };

    async function getFirmware() {
      if (s.busy) return;
      s.busy = 'fw';
      say('fw', 'Asking the setup site for its newest build…', 'busy');
      try {
        const man = await env.manifest();
        s.man = man;
        const build = man && QsFirmware.latest(man);
        if (!build || !build.file) throw new Error('the setup site could not be reached, or lists no V3 build');
        const url = QsFirmware.SITE + 'docs/' + build.file;
        log('Fetching ' + url);
        const bytes = await env.fetchBytes(url);
        if (build.sha256) {
          const hex = await env.sha256hex(bytes);
          if (hex !== build.sha256) throw new Error('the download did not match the checksum the setup site published');
        }
        const image = env.K5.readImage(bytes);
        const problem = env.K5.checkImage(image, FAMILY);
        if (problem) throw new Error(problem);
        s.build = build; s.image = image;
        const commit = build.commit;
        const when = build.built ? ' built ' + String(build.built).slice(0, 10) : '';
        say('fw', 'Ready: the ALERT receiver, build ' + (commit || '(no commit)') + when + ', '
          + (image.raw.length / 1024).toFixed(1) + ' KB, checksum OK.', 'ok');
        log('Firmware ready: ' + image.raw.length + ' bytes, ' + image.family + ', commit ' + commit + '.');
      } catch (err) {
        s.build = null; s.image = null;
        say('fw', 'The firmware could not be fetched: ' + err.message + '. Nothing has been sent to the radio. '
          + 'Try again, or use the setup site\'s installer.', 'bad');
        log('Firmware fetch failed: ' + err.message);
      } finally { s.busy = ''; changed(); }
    }

    // The port, asked for again whenever the last one has gone. The first
    // thing each button awaits, so the browser's picker is still allowed.
    // `port`: one the browser already lets this page open (no list needed).
    async function openPort(step, port) {
      if (s.radio && s.radio.connected) return s.radio;
      const radio = new env.Radio(log);
      try {
        if (!port) say(step, 'Choose the radio in the browser\'s list…', 'busy');
        await radio.connect(port || null);
      } catch (err) {
        const name = err && err.name;
        if (name === 'NotFoundError') say(step, 'No port was chosen. Press the button again and pick the radio from the list.', 'bad');
        else if (name === 'InvalidStateError') say(step, 'That port is already open somewhere else, probably a card in the Serial Monitor. Close the card, then press the button again.', 'bad');
        else say(step, 'The port could not be opened: ' + (err && err.message) + '.', 'bad');
        log('Connect failed: ' + (err && err.message));
        return null;
      }
      s.radio = radio;
      s.usbC = radio.usbC;
      radio.onLost = () => {
        if (s.radio !== radio) return;
        s.radio = null;
        log('The radio\'s port went away.');
        if (s.restarting) {
          log('That was the radio restarting into flash mode, as asked.');
        } else if (!s.flashed && s.busy === 'install') {
          say('install', 'The radio\'s port went away as it switched off. That is normal on USB-C. '
            + 'Now hold PTT and switch it on, then press Install firmware and pick the radio again '
            + '(in flash mode it can show under a new name).', 'warn');
        } else if (s.flashed && !s.checked) {
          say('check', 'The radio is restarting. Once its normal screen is back, press Check what it is running and pick it again.', '');
        }
        changed();
      };
      log(radio.usbC ? 'Connected through the radio\'s own USB-C port.' : 'Connected through a USB-serial cable.');
      changed();
      return radio;
    }

    async function backup() {
      if (s.busy) return;
      s.busy = 'backup';
      try {
        const radio = await openPort('backup');
        if (!radio) return;
        say('backup', 'Reading the radio… this takes about ten seconds.', 'busy');
        if (await radio.inBootloader(600)) throw new Error('the radio is in flash mode, and a backup needs it switched on normally');
        const bytes = await radio.readEeprom(f => { s.progress.backup = f; changed(); }, FAMILY);
        const name = 'uvk1-v3-backup-' + fileStamp(env.now && env.now()) + '.bin';
        env.download(bytes, name);
        s.backedUp = true;
        if (looksEmpty(bytes, env.K5.FAMILIES[FAMILY].calibration)) {
          say('backup', 'Saved as ' + name + ', but its calibration part came back empty, so it is probably not a useful '
            + 'backup. Stock V3 firmware lays its memory out differently. That is safe to carry on from: installing never '
            + 'touches calibration. Take another backup once the ALERT firmware is on.', 'warn');
        } else {
          say('backup', 'Saved as ' + name + ' in your Downloads folder. Keep it somewhere safe.', 'ok');
        }
        log('Backup: ' + bytes.length + ' bytes -> ' + name);
      } catch (err) {
        say('backup', 'The backup did not finish: ' + err.message + '. The radio must be switched on normally for this. '
          + 'Stock firmware may not answer at all; installing does not touch calibration, so skipping this is safe.', 'bad');
        log('Backup failed: ' + err.message);
      } finally { s.busy = ''; changed(); }
    }

    function skipBackup() {
      s.skippedBackup = true;
      say('backup', 'Skipped. You can take a backup once the new firmware is on.', '');
    }

    async function install() {
      if (s.busy) return;
      if (!s.image) { say('install', 'Get the firmware in step 1 first.', 'bad'); return; }
      s.busy = 'install';
      s.refused = null;
      s.progress.install = 0;
      try {
        let radio = await openPort('install');
        if (!radio) return;
        // ALERT firmware from 22 December 2026 on restarts itself into flash
        // mode when asked, so nobody has to hold PTT (older firmware does not
        // answer, and the PTT way below follows).
        if (radio.usbC && !s.restarting && !await radio.inBootloader(1200)) {
          const go = await restartIntoFlashMode(radio);
          if (go === 'click') return;
          if (go === 'ready') radio = s.radio;
        }
        s.restarting = false;
        if (!await radio.inBootloader(1200)) {
          const hint = 'Switch the radio off, hold PTT and switch it on, still holding PTT. The screen stays blank.';
          say('install', 'Waiting for the radio in flash mode. ' + hint, 'busy');
          const found = await radio.waitForBootloader(120000, secs => {
            say('install', 'Waiting for the radio in flash mode (' + secs + ' s left). ' + hint, 'busy');
          });
          if (!found) {
            if (!s.radio || !s.radio.connected) return;   // USB-C went away: onLost said what to do
            say('install', 'The radio never showed up in flash mode. Switch it off, hold PTT down, and switch it on while '
              + 'still holding PTT. The screen should stay blank. Then press Install firmware again.', 'bad');
            return;
          }
        }
        // In flash mode the radio says what it is: the last chance to know before writing.
        const info = radio.bootloaderInfo(FAMILY);
        if (info && !info.ok) {
          const v1 = info.family === 'v1';
          say('install', info.summary + ' Nothing has been written to the radio. '
            + (v1 ? 'This is the older UV-K5, which Flood-Net does not install. The setup site\'s installer does: choose that radio there.'
                  : 'Check the label under the battery: a V3 says V3 beside the barcode. If it is one, the setup site\'s installer can still install it.'),
          'bad');
          s.refused = v1 ? 'v1' : 'unknown';
          log('Install refused: bootloader ' + (info.version || '(unreadable)') + ' is ' + info.level + '.');
          return;
        }
        say('install', 'Installing. Do not unplug anything or switch the radio off.', 'busy');
        log('Flashing ' + s.image.raw.length + ' bytes' + (info ? ' (bootloader ' + info.version + ')' : '') + '…');
        await radio.flash(s.image, f => { s.progress.install = f; changed(); }, { force: false });
        s.flashed = true;
        s.progress.install = 1;
        say('install', 'Installed.', 'ok');
        log('Flash complete.');
        say('check', s.usbC
          ? 'The radio restarts by itself (if it does not, switch it off and on). Once its normal screen is back, press Check what it is running.'
          : 'Switch the radio off and on again normally, without PTT. This checks what it is running as soon as it answers…', s.usbC ? '' : 'busy');
      } catch (err) {
        say('install', err.message, 'bad');
        log('Flash failed: ' + err.message);
      } finally { s.busy = ''; changed(); }
      if (s.flashed) await watchForReboot();
    }

    // Returns 'ready' (in flash mode on an open port), 'click' (the radio
    // restarted; the browser needs a press to open its new port) or 'manual'.
    async function restartIntoFlashMode(radio) {
      if (typeof radio.enterUpdateMode !== 'function') return 'manual';
      say('install', 'Asking the radio to switch itself into flash mode. This can take ten seconds…', 'busy');
      s.restarting = true;
      let r;
      try { r = await radio.enterUpdateMode(); } catch (err) { r = { ok: false, reason: err && err.message }; }
      if (!r.ok) {
        s.restarting = false;
        log(r.reason === 'noreply' ? 'Its firmware cannot switch itself into flash mode; holding PTT is the way.'
          : r.reason === 'tx' ? 'It is transmitting, so it would not switch into flash mode.'
          : 'It would not switch itself into flash mode (' + r.reason + ').');
        return 'manual';
      }
      log('The radio is restarting into flash mode (its firmware ' + ((r.check && r.check.fw) || '?')
        + ', bootloader ' + ((r.check && r.check.ver) || '?') + ').');
      // In flash mode it is a different USB device. If the browser already lets
      // this page open it (it was picked before), open it straight away.
      const port = env.Radio.grantedPort ? await env.Radio.grantedPort(env.Radio.RADIO_VID || 0x36b7, 8000) : null;
      if (port && await openPort('install', port)) return 'ready';
      say('install', 'The radio has switched itself into flash mode: its screen stays blank. Press Install firmware '
        + 'again and pick the radio from the list. It can show under a new name.', 'ok');
      return 'click';
    }

    // After an install on a cable the port stays, so keep asking until the radio
    // answers on its new firmware. On USB-C the port goes with the restart.
    async function watchForReboot() {
      const until = Date.now() + 90000;
      while (Date.now() < until && s.radio && s.radio.connected && !s.checked) {
        try { report(await s.radio.hello(1200)); return; } catch (_) { /* not back yet */ }
      }
    }

    function report(version) {
      const r = { hello: version };
      const st = QsFirmware.state(r, s.man || QsFirmware.cachedManifest());
      s.checked = { version, state: st.key };
      const cls = st.key === 'current' ? 'ok' : (st.key === 'alert' ? '' : 'warn');
      say('check', 'The radio is now running ' + version + '. ' + (st.key === 'current'
        ? 'That is the newest build. All done.'
        : st.key === 'stock' ? 'That is not the ALERT firmware, so the install did not take. Try step 3 again.'
        : st.key === 'other' ? 'That is not the build just installed, so the install may not have taken. Try step 3 again.'
        : 'It is on the ALERT firmware.'), cls);
      log('Checked: ' + version + ' (' + st.key + ').');
    }

    async function check() {
      if (s.busy) return;
      s.busy = 'check';
      try {
        const radio = await openPort('check');
        if (!radio) return;
        say('check', 'Asking the radio…', 'busy');
        if (await radio.inBootloader(600)) throw new Error('it is still in flash mode. Switch it off, then on normally, without PTT');
        report(await radio.hello(1500));
      } catch (err) {
        say('check', 'The radio did not answer: ' + err.message + '. Is it switched on normally?', 'bad');
      } finally { s.busy = ''; changed(); }
    }

    async function release() {
      const radio = s.radio;
      s.radio = null;
      if (radio) { try { await radio.disconnect(); } catch (_) {} log('Port released.'); }
      changed();
    }

    return { state: s, getFirmware, backup, skipBackup, install, check, release, report, log };
  }

  // ---- the page ---------------------------------------------------------------

  let flow = null;
  let cardId = null;
  let open_ = false;
  let libs = null;

  function loadLibs() {
    if (typeof window !== 'undefined' && window.K5 && window.K5Radio) return Promise.resolve();
    if (libs) return libs;
    libs = LIBS.reduce((p, src) => p.then(() => new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src + (STAMP ? '?v=' + STAMP : '');
      el.onload = () => resolve();
      el.onerror = () => reject(new Error('could not load ' + src));
      document.head.appendChild(el);
    })), Promise.resolve()).catch(err => { libs = null; throw err; });
    return libs;
  }

  function pageEnv() {
    return {
      K5: window.K5,
      Radio: window.K5Radio,
      manifest: () => QsFirmware.manifest(),
      fetchBytes: async url => {
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return new Uint8Array(await res.arrayBuffer());
      },
      sha256hex: async bytes => {
        if (!(window.crypto && crypto.subtle)) return null;
        const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        return Array.from(d, b => b.toString(16).padStart(2, '0')).join('');
      },
      download: (bytes, name) => {
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
        const a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      },
      now: () => new Date(),
    };
  }

  // Opened from a radio's card (id) or from the empty Serial Monitor. A card
  // holding the radio's port is closed first: a port can be open in one place.
  async function open(id) {
    cardId = id || null;
    open_ = true;
    if (cardId && typeof Serial !== 'undefined') {
      const c = Serial.findConn(cardId);
      if (c && c.phase === 'open') await Serial.closeConn(cardId);
    }
    paint();
    const host = document.getElementById('qsflash-panel');
    if (host && host.scrollIntoView) host.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (flow) return;
    if (!(typeof navigator !== 'undefined' && 'serial' in navigator)) { paint(); return; }
    try {
      await loadLibs();
    } catch (err) {
      paint('The updater could not load (' + err.message + '). Reload the page, or use the setup site\'s installer.');
      return;
    }
    flow = makeFlow(pageEnv(), paint);
    flow.getFirmware();
  }

  async function close() {
    if (flow && flow.state.busy === 'install') return;   // never mid-install
    if (flow) await flow.release();
    flow = null;
    open_ = false;
    paint();
  }

  async function backToCard() {
    if (flow) await flow.release();
    const id = cardId;
    flow = null; open_ = false;
    paint();
    if (id && typeof Serial !== 'undefined' && Serial.findConn(id)) Serial.reopenConn(id);
    else if (typeof Serial !== 'undefined') Serial.addConnection('quansheng');
  }

  const call = name => () => flow && flow[name]();

  function btn(label, onclick, opts) {
    const o = opts || {};
    return '<button class="' + (o.cls || 'ghost') + '" onclick="' + onclick + '"' + (o.off ? ' disabled' : '') + '>' + label + '</button>';
  }

  function sayHtml(x) {
    if (!x || !x.text) return '';
    return '<p class="qsf-say' + (x.cls ? ' ' + x.cls : '') + '" role="status">' + esc(x.text) + '</p>';
  }

  function bar(f, on) {
    if (!on) return '';
    const pct = Math.round(Math.max(0, Math.min(1, f || 0)) * 100);
    return '<div class="qsf-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><span style="width:' + pct + '%"></span></div>';
  }

  // The panel, from the flow's state. Pure: test/quansheng-flash.mjs renders it.
  function html(s, note) {
    const site = QsFirmware.installerUrl('v3');
    const head = '<div class="panel-header"><h2>⬆ Update a Quansheng radio\'s firmware</h2>'
      + btn('Close', 'QsFlash.close()', { off: s && s.busy === 'install' }) + '</div>'
      + '<p class="sub">For the UV-K5 V3 and UV-K1, plugged in by its own ' + term('usbc') + ' socket. This installs the '
      + 'ALERT receiver ' + term('build') + ' the setup site offers now, the same way the setup site\'s installer does. '
      + 'An older UV-K5 with a programming cable? Use the <a href="' + site + '" target="_blank" rel="noopener">setup site\'s installer ↗</a>.</p>';
    if (!s) {
      const why = note || (typeof navigator !== 'undefined' && !('serial' in navigator)
        ? 'This browser cannot talk to a radio over USB. Use Chrome or Edge on a computer, or the setup site\'s installer.'
        : 'Loading the updater…');
      return '<div class="panel qsf">' + head + '<p class="qsf-say ' + (note ? 'bad' : 'busy') + '">' + esc(why) + '</p></div>';
    }
    const busy = !!s.busy;
    const ready = !!s.image;
    const step = (n, title, state, body) =>
      '<li class="qsf-step ' + state + '"><div class="qsf-n">' + n + '</div><div class="qsf-b"><h3>' + title + '</h3>' + body + '</div></li>';
    const st = k => (k === 'fw' ? (ready ? 'done' : 'now')
      : k === 'backup' ? (!ready ? 'later' : (s.backedUp || s.skippedBackup) ? 'done' : 'now')
      : k === 'install' ? (s.flashed ? 'done' : (ready && (s.backedUp || s.skippedBackup)) ? 'now' : 'later')
      : (s.checked && s.checked.state === 'current') ? 'done' : s.flashed ? 'now' : 'later');

    const one = step(1, 'Get the firmware', st('fw'),
      sayHtml(s.say.fw) + (!ready ? btn('Try again', 'QsFlash.getFirmware()', { off: busy }) : ''));
    const two = step(2, 'Back up the radio (you can skip this)', st('backup'),
      '<p>Switch the radio on normally and plug it in. The ' + term('backup') + ' is saved to your Downloads folder.</p>'
      + sayHtml(s.say.backup) + bar(s.progress.backup, s.busy === 'backup')
      + '<div class="button-group">' + btn('Back up', 'QsFlash.backup()', { cls: 'primary', off: busy || !ready })
      + (s.backedUp || s.skippedBackup ? '' : btn('Skip', 'QsFlash.skipBackup()', { off: busy || !ready })) + '</div>');
    const three = step(3, 'Switch it on in flash mode, then install', st('install'),
      '<p><b>Already on the ALERT firmware from 22 December 2026 or later?</b> Leave it on and press <b>Install firmware</b>: '
      + 'it switches itself into ' + term('flashMode') + ', and you press the button once more and pick it again. Otherwise:</p>'
      + '<ol class="qsf-how"><li>Switch the radio <b>off</b>.</li><li>Hold the <b>PTT</b> button.</li>'
      + '<li>Switch it <b>on</b>, still holding PTT. The screen stays blank: that is ' + term('flashMode') + '.</li>'
      + '<li>Press <b>Install firmware</b> and pick the radio from the list. It can show under a new name.</li></ol>'
      + sayHtml(s.say.install) + bar(s.progress.install, s.busy === 'install' || (s.flashed && s.progress.install < 1))
      + (s.refused ? '<p><a class="btn-link" href="' + QsFirmware.installerUrl(s.refused === 'v1' ? 'v1' : 'v3')
          + '" target="_blank" rel="noopener">Open the setup site\'s installer ↗</a></p>' : '')
      + '<div class="button-group">' + btn('Install firmware', 'QsFlash.install()', { cls: 'primary', off: busy || !ready }) + '</div>');
    const four = step(4, 'Check what it is running', st('check'),
      sayHtml(s.say.check)
      + '<div class="button-group">' + btn('Check what it is running', 'QsFlash.check()', { off: busy })
      + (s.checked ? btn(cardId ? 'Back to its card' : 'Watch it in a card', 'QsFlash.backToCard()', { cls: 'primary', off: busy }) : '')
      + '</div>');

    const words = Object.keys(TERMS).map(k => '<dt>' + esc(TERMS[k][0]) + '</dt><dd>' + esc(TERMS[k][1]) + '</dd>').join('');
    return '<div class="panel qsf">' + head
      + '<ol class="qsf-steps">' + one + two + three + four + '</ol>'
      + '<details class="qsf-key"><summary>What the words here mean</summary><dl>' + words + '</dl></details>'
      + '<details class="qsf-log"><summary>What happened, step by step</summary><pre>' + esc(s.log.join('\n')) + '</pre></details>'
      + '</div>';
  }

  // Repaint, keeping the folds as they were.
  function paint(note) {
    const host = typeof document !== 'undefined' && document.getElementById('qsflash-panel');
    if (!host) return;
    if (!open_) { host.innerHTML = ''; return; }
    const keep = Array.from(host.querySelectorAll('details')).map(d => d.open);
    host.innerHTML = html(flow && flow.state, typeof note === 'string' ? note : '');
    host.querySelectorAll('details').forEach((d, i) => { if (keep[i]) d.open = true; });
  }

  // serial.js calls this after drawing the tab, so a flasher left open comes back.
  function init() { paint(); }

  return {
    open, close, init, backToCard, html, makeFlow, fileStamp,
    getFirmware: call('getFirmware'), backup: call('backup'), skipBackup: call('skipBackup'),
    install: call('install'), check: call('check'),
    isOpen: () => open_,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = QsFlash;
