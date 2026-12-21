// MegaNet — quansheng-firmware.js
//
//   QsFirmware   which firmware a connected Quansheng radio is running, and
//                whether it is the newest build the setup site offers; plus the
//                one link to the setup site's installer, so every place in
//                Flood-Net that talks about flashing a radio sends people to the
//                same page.
//
// The setup site (cdomotor-g/quansheng_alert_ALL) is the one front door for
// putting firmware on a radio. Its weekly refresh writes
// docs/firmware/manifest.json, which names each build and the commit it was
// built from. The ALERT firmware reports its own commit (HDR,fw,<hash> and
// INFO,fw,<hash>; the binary hello answers "*ALERTRX <hash>"), so the two can be
// compared. The radio prints 8 hex digits and the manifest 7, so a match is one
// being the start of the other. A different hash is "not the newest build", not
// "older": a radio flashed from a development build is newer, not behind.
//
// Pure apart from manifest(), which fetches once per page and never throws.
// After core.js (esc, termHtml); before serial-radio.js, which calls it, and
// serial.js. Node requires it too (test/quansheng.mjs).

const QsFirmware = (function () {
  const SITE = 'https://cdomotor-g.github.io/quansheng_alert_ALL/';
  const MANIFEST_URL = SITE + 'docs/firmware/manifest.json';
  const BUILD_ID = 'v3-alert';

  // The installer page, for a V3 / UV-K1 (the only radio Flood-Net drives).
  function installerUrl(family) { return SITE + 'docs/flash/?radio=' + (family === 'v1' ? 'v1' : 'v3'); }

  // What each state means, for hover and for the readable key under the card.
  const WORDS = {
    current: 'This radio runs the newest ALERT receiver build the setup site offers. Nothing to do.',
    other: 'This radio runs ALERT receiver firmware, but not the build the setup site offers now. It may be an older build, or a test build. Flash the setup site\'s build to be sure it has every fix.',
    alert: 'This radio runs ALERT receiver firmware. Flood-Net could not reach the setup site to check whether a newer build is out.',
    stock: 'This radio answers, but not as the ALERT receiver: it runs other firmware (the maker\'s own, or another custom build). Flash the ALERT receiver from the setup site to use it here.',
    silent: 'The radio has not answered Flood-Net\'s console or its version check. It may be off, on other firmware, or held by another program.',
    dfu: 'Flash mode: the radio is in its bootloader (DFU), waiting for new firmware, and not receiving. Finish flashing on the setup site, or power it off and on to go back to its firmware.',
    waiting: 'Waiting for the radio to say which firmware it runs.',
  };
  const LABEL = {
    current: 'Up to date', other: 'Not the newest build', alert: 'ALERT receiver', stock: 'Not ALERT firmware',
    silent: 'No answer', dfu: 'In flash mode', waiting: 'Checking…',
  };
  const CLS = { current: 'ok', other: 'warn', alert: '', stock: 'bad', silent: 'warn', dfu: 'warn', waiting: '' };

  // The firmware's commit from whatever the radio has said so far.
  function hashOf(r) {
    if (!r) return null;
    const fromSchema = r.schema && r.schema.fw;
    const fromInfo = r.info && r.info.fw;
    const m = r.hello && /^\*?ALERT\w*\s+([0-9a-f]{6,40})/i.exec(r.hello);
    const h = fromSchema || fromInfo || (m && m[1]) || null;
    return h && /^[0-9a-f]{6,40}$/i.test(h) ? h.toLowerCase() : null;
  }

  function sameBuild(a, b) {
    if (!a || !b) return false;
    a = a.toLowerCase(); b = b.toLowerCase();
    const n = Math.min(a.length, b.length);
    return n >= 6 && a.slice(0, n) === b.slice(0, n);
  }

  // The setup site's build for this radio, from its manifest (or null).
  function latest(man) {
    if (!man || !Array.isArray(man.builds)) return null;
    const b = man.builds.find(x => x && x.id === BUILD_ID) || man.builds.find(x => x && x.family === 'v3');
    if (!b || !b.source || !b.source.commit) return null;
    return { commit: String(b.source.commit).toLowerCase(), built: b.built || null, title: b.title || '', size: b.size || 0, file: b.file || '', sha256: b.sha256 || '' };
  }

  // { key, label, meaning, cls, hash, latest } — what the Firmware chip shows.
  function state(r, man) {
    const top = latest(man);
    const hash = hashOf(r);
    let key;
    if (r && r.bootloader) key = 'dfu';
    else if (hash) key = !top ? 'alert' : sameBuild(hash, top.commit) ? 'current' : 'other';
    else if (r && r.hello) key = 'stock';
    else if (r && r.silent) key = 'silent';
    else key = 'waiting';
    let meaning = WORDS[key];
    if (key === 'other' && top) meaning += ' This radio: ' + hash + '. Setup site: ' + top.commit + (top.built ? ', built ' + top.built : '') + '.';
    if (key === 'stock') meaning += ' It says it runs "' + r.hello + '".';
    return { key, label: LABEL[key], meaning, cls: CLS[key], hash, latest: top };
  }

  // Whether the card should offer the update link prominently.
  function wantsUpdate(st) { return st.key === 'other' || st.key === 'stock' || st.key === 'dfu'; }

  // One fetch per page. Resolves to the manifest, or null when the setup site
  // cannot be reached — the chip then says only what the radio said.
  let pending = null;
  function manifest() {
    if (pending) return pending;
    if (typeof fetch !== 'function') return (pending = Promise.resolve(null));
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 8000) : 0;
    pending = fetch(MANIFEST_URL, { cache: 'no-cache', signal: ctl ? ctl.signal : undefined })
      .then(res => res.ok ? res.json() : null)
      .catch(() => null)
      .then(m => { clearTimeout(timer); return m; });
    return pending;
  }
  let cached = null;
  function cachedManifest() { return cached; }
  function load(then) { manifest().then(m => { cached = m; if (then) then(m); }); }

  // The link itself. `text` is what it says; `extra` an aria-label's end.
  function linkHtml(text, cls) {
    return '<a class="' + (cls || 'btn-link') + '" href="' + installerUrl('v3') + '" target="_blank" rel="noopener"'
      + ' aria-label="' + (text || 'Flash or update firmware') + ': the Quansheng setup site\'s installer, in a new tab">'
      + (text || 'Flash or update firmware') + ' ↗</a>';
  }

  return {
    SITE, MANIFEST_URL, WORDS, LABEL, installerUrl, hashOf, sameBuild, latest, state, wantsUpdate,
    manifest, load, cachedManifest, linkHtml,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = QsFirmware;
