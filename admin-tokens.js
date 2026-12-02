// MegaNet — admin-tokens.js
//
//   AdminTokens   the Admin tab's "Ingest tokens" panel: every base station's
//                 credential — the gateways, the MQTT bridge, and each computer
//                 a Serial Monitor receiver posts from — listed, minted and
//                 revoked here instead of in the Supabase SQL editor; and the
//                 base stations *asking* for one, approved or turned down here.
//
// And a second panel under it, "Photo upload keys" (0127): a key per
// contractor or app that sends field photos in over the upload API
// (worker/upload.js, /api/upload/v1/photos). Minted here with a label, a daily
// allowance and an optional end date, shown once — the database keeps only
// its hash — and revoked here. Each row says how much of its day it has used
// and what became of what it sent. admin_photo_upload_tokens(),
// admin_create_photo_upload_token(), admin_revoke_photo_upload_token().
//
// And a third, "Maintainer keys" (0129): a key per contractor for the
// maintainer API (worker/maint.js, /api/maint/v1 and /api/maint/mcp) — the
// inspection history, maintenance records and field photos of the stations
// it names, and, when the box is ticked, inspections and maintenance records
// sent in. Minted here with its stations, shown once, changed (stations,
// writing, allowance) and revoked here, and each key's recent calls readable
// here. admin_maint_tokens(), admin_create_maint_token(),
// admin_set_maint_token(), admin_revoke_maint_token(), admin_maint_log().
//
// After core.js and datastore.js (dbRpc), before admin.js, which draws it into
// #adm-tokens and loads it from Admin.init(). Nothing here runs at load;
// init.js calls restoreFromUrl() once, after the first render.
//
// Minting (0046): admin_ingest_tokens(), admin_create_ingest_token(),
// admin_revoke_ingest_token(), all refused to anybody meganet.is_admin() says
// no to. A minted token is shown once — the database keeps only its hash —
// with a copy button, and with "Use in this browser", which hands it straight
// to the Serial Monitor's cards (serial-ingest.js keeps it in localStorage
// `mn-ingest`), so an administrator setting up their own computer never
// handles the token at all. It stays on screen until this panel is closed or
// another is minted, and is never written anywhere else.
//
// Asking (0048): a Raspberry Pi running RPi ALERT, or a Serial Monitor card in
// a browser nobody has signed in on, makes its own token and asks for it to be
// approved, showing a code. Its request appears under "Waiting for approval"
// here within a few seconds — admin_ingest_token_requests() is asked every 5 s
// while this tab is open and the page is visible — and Approve turns the
// device's own token into an ingest token: nothing to copy, nothing to carry,
// and the device starts sending on its next poll. The code is the point of the
// exercise: it is how the administrator knows the request they approve is the
// device in front of them, so it is shown large, and the approve form says to
// check it. The Pi's QR code links here as `#pair=XXXX-XXXX` (restoreFromUrl),
// which opens this tab with that request's form open — never approved by
// itself.

const AdminTokens = (function () {
  let list = null, loading = false, error = null, minted = null, note = '';

  // The requests (0048). `reqs` is admin_ingest_token_requests()'s answer, or
  // null before it has been asked; `reqSig` what was last drawn, so a poll that
  // brings nothing new redraws nothing — the approve form is typed into, and a
  // redraw every five seconds would take the typing away.
  let reqs = null, reqErr = null, reqSig = '', reqDrawnAt = 0, reqTimer = null, reqMissing = false;
  // The approve form, mirrored so a redraw does not lose what was typed:
  // { id, label, host, replace }.
  let approving = null;
  // A request named by a deep link (#pair=CODE), opened once it is listed.
  let focusCode = null;

  const POLL_MS = 5000;
  const CODE_RE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/;

  function isAdmin() {
    return typeof Auth !== 'undefined' && Auth.isSignedIn() && ((Auth.isAdmin && Auth.isAdmin()) || Auth.role() === 'admin');
  }

  function when(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    return isNaN(d) ? esc(ts) : esc(d.toLocaleString());
  }

  // "3 min ago", "in 27 min" — the waiting list is read in minutes.
  function rel(ts, future) {
    const d = new Date(ts).getTime();
    if (!isFinite(d)) return '';
    const m = Math.round(Math.abs(Date.now() - d) / 60000);
    const span = m < 1 ? 'under a minute' : m < 90 ? m + ' min' : Math.round(m / 60) + ' h';
    return future ? 'in ' + span : (m < 1 ? 'just now' : span + ' ago');
  }

  // ── the receivers behind a token ──────────────────────────────────────────
  //
  // A base station reports one receiver per channel it listens on, so a Pi with
  // two RTL-SDR sticks on a dozen channels each is two dozen receivers, and
  // listed in the row they made it a screen tall. The row says how many, of
  // which kinds and when last heard; the count opens a row under it with the
  // receivers by device, each device's channels enumerated.

  // The tokens whose receivers are open, by id, so a repaint keeps them open.
  const openRcv = new Set();

  // What the words in the panel mean (CLAUDE.md "Plain words"): the headings'
  // hovers, and the fold under the table.
  const WORDS = {
    receivers: 'Each channel a base station listens on reports itself as a receiver, so one radio stick tuned to nine channels is nine. Click the count to see them by device.',
    device:    'The radio the receivers belong to: each receiver\'s name before its channel, as the base station names it.',
    channels:  'The frequencies the device\'s receivers listen on, in MHz, one receiver each — lowest first.',
    kind:      'What decodes the readings: rtl-sdr (a software radio stick), quansheng or ert-a2 (a radio on a serial cable), or serial (another serial receiver).',
    location:  'Where the receivers say they are, and how they know: from GPS (the only exact one), the browser, typed in, the station they sit at, or worked out from the stations they hear.',
  };
  // The photo upload keys' words, on hover and in the fold under the table.
  const PK_WORDS = {
    allowance: 'How many photos the key may send in any 24 hours. A photo sent again with the same key is not counted twice. 500 unless set otherwise; at most 5000.',
    today:     'Photos this key has sent in the last 24 hours, out of its allowance. Past the allowance, the upload API answers 429 until older ones fall out of the 24 hours.',
    waiting:   'Photos received but not yet read and filed. The upload sync runs every fifteen minutes, so a photo should not wait longer than that.',
    filed:     'Photos from this key now in Field Photos — placed where they were taken, or in Unplaced when nothing said where.',
    refused:   'Photos from this key that were not taken in: not a photo Flood-Net keeps, damaged, or tried five times without success. The Review panel says why for each.',
    ends:      'After this date the key stops working on its own. No date: it works until it is revoked.',
  };
  let pkList = null, pkErr = null, pkMinted = null, pkNote = '', pkMissing = false;

  // The maintainer keys' words, for the hovers and the fold under the table.
  const MK_WORDS = {
    stations:  'The stations this key is for: the ones this contractor maintains. The key sees the inspection history, maintenance records and field photos of these stations and nothing else — another station answers as if it did not exist.',
    write:     'Whether the key may send in inspections and maintenance records for its stations. It may change only records it sent in itself, never one typed into Flood-Net, imported from the archive or sent by another key. Off: it only reads.',
    allowance: 'How many records the key may write in any 24 hours. 50 unless set otherwise; at most 1000. Reading does not count.',
    calls:     'Requests this key made in the last 24 hours that reached the database — reads and writes, allowed or not.',
    writes:    'Records this key wrote in the last 24 hours, out of its allowance.',
    refused:   'Requests this key made in the last 24 hours that were turned down: a station that is not its own, a record it did not send, a write when it may only read, a record the form would not take. Log shows why.',
    records:   'Inspections and maintenance records this key has sent in, ever.',
    ends:      'After this date the key stops working on its own. No date: it works until it is revoked.',
  };
  let mkList = null, mkErr = null, mkMinted = null, mkNote = '', mkMissing = false, mkEditing = null, mkLog = null;

  const LOCATION = { gps: 'GPS', browser: 'the browser', manual: 'typed in', station: 'its station', heard: 'the stations it hears' };

  // "18 Bateson — RTL-SDR · 151.5375" is the device and the channel; a name
  // with no " · " is a device of its own.
  function splitName(p) {
    const n = String(p.name || p.point_id || '');
    const i = n.lastIndexOf(' · ');
    return i > 0 ? { device: n.slice(0, i), channel: n.slice(i + 3) } : { device: n, channel: '' };
  }

  function lastHeard(rs) { return rs.reduce((m, p) => Math.max(m, new Date(p.last_seen_at).getTime() || 0), 0); }

  function locationText(p) {
    const s = p.location_source || 'none';
    if (s === 'none') return 'no location';
    return 'from ' + (LOCATION[s] || s) + (p.location_approx ? ', approximate' : '');
  }

  // The cell: two short lines however many receivers there are.
  function receiversHtml(t) {
    const r = t.receivers || [];
    if (!r.length) return '<span class="small qs-dim">none reported</span>';
    const id = Number(t.id), open = openRcv.has(id);
    const kinds = new Map();
    r.forEach(p => kinds.set(p.receiver || 'unknown', (kinds.get(p.receiver || 'unknown') || 0) + 1));
    const devices = new Set(r.map(p => splitName(p).device)).size;
    const last = lastHeard(r);
    return '<button type="button" class="exp-btn-sm adm-rcv-btn" aria-expanded="' + open + '" aria-controls="adm-rcv-' + id + '"'
      + ' onclick="AdminTokens.toggleReceivers(' + id + ')"><span class="adm-rcv-caret" aria-hidden="true">▸</span> '
      + r.length + ' receiver' + (r.length === 1 ? '' : 's')
      + (devices > 1 ? ' on ' + devices + ' devices' : '') + '</button>'
      + '<div class="small qs-dim">' + esc([...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => n + ' ' + k).join(' · '))
      + (last ? ' · heard ' + esc(rel(last)) : '') + '</div>';
  }

  // The row under it: one line a device — how many receivers, on which
  // channels, of what kind, where, last heard — and the total.
  function receiversRowHtml(t) {
    const r = t.receivers || [];
    if (!r.length) return '';
    const id = Number(t.id);
    const groups = new Map();
    r.forEach(p => {
      const s = splitName(p);
      if (!groups.has(s.device)) groups.set(s.device, []);
      groups.get(s.device).push({ p, channel: s.channel });
    });
    const th = (k, label) => '<th scope="col">' + termHtml(label, WORDS[k]) + '</th>';
    const rows = [...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([device, xs]) => {
      const chans = xs.filter(x => x.channel)
        .sort((a, b) => (parseFloat(a.channel) - parseFloat(b.channel)) || a.channel.localeCompare(b.channel));
      const last = lastHeard(xs.map(x => x.p));
      return '<tr><th scope="row">' + esc(device) + '</th><td>' + xs.length + '</td>'
        + '<td class="small adm-rcv-chans">' + (chans.length ? chans.map(x => '<span class="adm-rcv-ch" title="'
            + escAttr((x.p.point_id || '') + (x.p.last_seen_at ? ' · heard ' + rel(x.p.last_seen_at) : '')) + '">'
            + esc(x.channel) + '</span>').join(' ') : '—') + '</td>'
        + '<td class="small">' + esc([...new Set(xs.map(x => x.p.receiver || 'unknown'))].join(', ')) + '</td>'
        + '<td class="small">' + esc([...new Set(xs.map(x => locationText(x.p)))].join('; ')) + '</td>'
        + '<td class="small">' + (last ? esc(rel(last)) : '—') + '</td></tr>';
    });
    return '<tr class="adm-rcv-row" id="adm-rcv-' + id + '"' + (openRcv.has(id) ? '' : ' hidden') + '><td colspan="5">'
      + '<table class="adm-table adm-rcv-table"><caption class="sr-only">The receivers behind ' + esc(t.label) + ', by device</caption>'
      + '<colgroup><col style="width:22%"><col style="width:6rem"><col style="width:36%"><col style="width:6.5rem">'
      + '<col style="width:16%"><col style="width:7rem"></colgroup>'
      + '<thead><tr>' + th('device', 'Device') + th('receivers', 'Receivers') + th('channels', 'Channels (MHz)')
      + th('kind', 'Kind') + th('location', 'Location') + '<th scope="col">Last heard</th></tr></thead>'
      + '<tbody>' + rows.join('') + '</tbody>'
      + (groups.size > 1 ? '<tfoot><tr><th scope="row">All ' + groups.size + ' devices</th><td>' + r.length + '</td><td colspan="4"></td></tr></tfoot>' : '')
      + '</table></td></tr>';
  }

  // Opened and closed in place: a repaint would take the label being typed
  // in the form above.
  function toggleReceivers(id) {
    id = Number(id);
    const open = !openRcv.has(id);
    if (open) openRcv.add(id); else openRcv.delete(id);
    const row = document.getElementById('adm-rcv-' + id);
    if (row) row.hidden = !open;
    const btn = document.querySelector('#adm-tokens .adm-rcv-btn[aria-controls="adm-rcv-' + id + '"]');
    if (btn) btn.setAttribute('aria-expanded', String(open));
  }

  // ── the requests ──────────────────────────────────────────────────────────

  function pending() { return (reqs || []).filter(r => r.status === 'pending'); }

  // A live token already wearing this label — the one approval would collide
  // with (0046's labels are unique among live tokens, case aside).
  function clashFor(label) {
    const l = String(label || '').trim().toLowerCase();
    return l ? (list || []).find(t => !t.revoked_at && String(t.label || '').toLowerCase() === l) || null : null;
  }

  // What the device said about itself (0048's detail), as one line. Every value
  // is the device's own words, so every value is escaped and none is a link.
  function deviceLine(r) {
    const d = r.detail && typeof r.detail === 'object' ? r.detail : {};
    const bits = [];
    if (d.app) bits.push(String(d.app) + (d.version ? ' ' + d.version : ''));
    if (d.board) bits.push(String(d.board));
    if (d.host) bits.push('host ' + d.host);
    if (Array.isArray(d.receivers) && d.receivers.length) bits.push(d.receivers.slice(0, 6).map(x => (x && (x.name || x.kind)) || x).join(', '));
    else if (d.receivers === 0 || (Array.isArray(d.receivers) && !d.receivers.length)) bits.push('no receivers plugged in yet');
    if (d.browser) bits.push(String(d.browser).slice(0, 60));
    if (r.host_station) bits.push('at ' + r.host_station);
    return bits.map(b => esc(String(b).slice(0, 120))).join(' · ');
  }

  function codeHtml(code) {
    // Read out letter by letter, which is how it is matched against the device.
    return '<span class="adm-req-code" aria-label="Code ' + esc(String(code).split('').join(' ')) + '">' + esc(code) + '</span>';
  }

  function approveFormHtml(r) {
    const a = approving;
    const clash = clashFor(a.label);
    return '<div class="adm-req-form" role="group" aria-label="Approve ' + esc(r.label) + '">'
      + '<p class="small"><strong>Check the device shows ' + esc(r.code) + '</strong> before approving — on the Pi\'s screen, '
      + 'its web page, or <code>rpi-alert status</code>. A request with the same name and another code is somebody else\'s.</p>'
      + '<div class="adm-tok-form">'
      + '<label>Label <input type="text" id="adm-req-label" maxlength="120" value="' + esc(a.label) + '" oninput="AdminTokens.approveField(\'label\', this.value)"></label>'
      + '<label>Lives at station (optional) <input type="text" id="adm-req-host" placeholder="station id" value="' + esc(a.host) + '" oninput="AdminTokens.approveField(\'host\', this.value)"></label>'
      + '</div>'
      + '<div id="adm-req-clash">' + clashHtml(clash) + '</div>'
      + '<div class="button-group">'
      + '<button class="primary" id="adm-req-go" onclick="AdminTokens.approve()">Approve ' + esc(r.code) + '</button>'
      + '<button class="ghost" onclick="AdminTokens.cancelApprove()">Cancel</button></div>'
      + '</div>';
  }

  function clashHtml(clash) {
    if (!clash) return '';
    return '<p class="small txt-warn">A live token is already called “' + esc(clash.label) + '”'
      + (clash.last_used_at ? ' (last used ' + esc(rel(clash.last_used_at)) + ')' : ' (never used)') + '.</p>'
      + '<label class="ser-check small"><input type="checkbox"' + (approving && approving.replace ? ' checked' : '')
      + ' onchange="AdminTokens.approveField(\'replace\', this.checked)"> Replace it — revoke that token as this one is approved '
      + '(a reflashed Pi asking again under its old name). Otherwise, change the label.</label>';
  }

  function reqHtml(r) {
    const open = approving && approving.id === r.id;
    const focus = focusCode && r.code === focusCode;
    return '<div class="adm-req' + (focus ? ' is-focus' : '') + '" data-req="' + Number(r.id) + '">'
      + codeHtml(r.code)
      + '<div class="adm-req-body">'
      + '<div><strong>' + esc(r.label) + '</strong> <span class="small qs-dim">asked ' + esc(rel(r.requested_at))
      + ' · expires ' + esc(rel(r.expires_at, true)) + '</span></div>'
      + '<div class="small qs-dim">' + (deviceLine(r) || 'It said nothing more about itself.') + '</div>'
      + (open ? approveFormHtml(r)
        : '<div class="button-group"><button class="primary" onclick="AdminTokens.openApprove(' + Number(r.id) + ')" aria-label="Approve '
          + esc(r.label) + ', code ' + esc(r.code) + '…">Approve…</button>'
          + '<button class="ghost" onclick="AdminTokens.deny(' + Number(r.id) + ')" aria-label="Deny ' + esc(r.label) + '">Deny</button></div>')
      + '</div></div>';
  }

  function recentHtml(r) {
    const what = r.status === 'approved' ? 'approved' + (r.token_label && r.token_label !== r.label ? ' as “' + esc(r.token_label) + '”' : '')
        + (r.token_revoked_at ? ' — since revoked' : '')
      : r.status === 'denied' ? 'denied' : r.status === 'withdrawn' ? 'withdrawn by the device' : 'expired unanswered';
    const who = r.decided_by && r.status !== 'withdrawn'
      ? ' by ' + esc(r.decided_by === (typeof Auth !== 'undefined' && Auth.email && Auth.email()) ? 'you' : r.decided_by) : '';
    return '<li class="small">' + esc(r.label) + ' <span class="qs-dim">(' + esc(r.code) + ')</span> — ' + what + who
      + ' <span class="qs-dim">' + esc(rel(r.decided_at || r.expires_at)) + '</span></li>';
  }

  function requestsHtml() {
    if (reqMissing) {
      return '<p class="small qs-dim">Base stations asking for their own token needs the database to have '
        + '<code>db/migrations/0048_ingest_token_requests.sql</code>.</p>';
    }
    const waiting = pending();
    const recent = (reqs || []).filter(r => r.status !== 'pending');
    let h = '<h3 class="adm-req-h" id="adm-req-h">Waiting for approval' + (waiting.length ? ' <span class="badge">' + waiting.length + '</span>' : '') + '</h3>';
    if (reqErr) h += '<p class="small txt-bad">' + esc(reqErr) + '</p>';
    if (reqs === null && !reqErr) h += '<p class="small">Looking…</p>';
    else if (!waiting.length) {
      h += '<p class="small qs-dim">Nothing is waiting. A base station can ask for its own token — <strong>Request a token</strong> '
        + 'on a Raspberry Pi running RPi ALERT, or <strong>Ask an administrator</strong> in a Serial Monitor card — and '
        + 'its request appears here within a few seconds, with the code it shows.</p>';
    }
    if (focusCode && reqs !== null && !waiting.some(r => r.code === focusCode)) {
      const gone = (reqs || []).find(r => r.code === focusCode);
      h += '<p class="small txt-warn" role="status">' + (gone ? 'The request showing ' + esc(focusCode) + ' was ' + esc(gone.status) + '.'
        : 'No request is waiting with the code ' + esc(focusCode) + ' — it may have expired, or not reached Flood-Net yet.') + '</p>';
    }
    if (waiting.length) h += '<div class="adm-reqs" role="list" aria-labelledby="adm-req-h">' + waiting.map(r => '<div role="listitem">' + reqHtml(r) + '</div>').join('') + '</div>';
    if (recent.length) {
      h += '<details class="adm-req-recent"' + (waiting.length ? '' : ' open') + '><summary class="small">In the last day (' + recent.length + ')</summary>'
        + '<ul>' + recent.slice(0, 12).map(recentHtml).join('') + '</ul></details>';
    }
    return h;
  }

  // ── the panel ─────────────────────────────────────────────────────────────

  function render() {
    const head = '<div class="panel-header"><h2 id="adm-tok-h">Ingest tokens</h2>'
      + (isAdmin() ? '<button class="exp-btn-sm" onclick="AdminTokens.load()">Refresh</button>' : '') + '</div>';
    if (!isAdmin()) {
      const ask = focusCode
        ? '<p class="small" role="status">A base station showing <strong>' + esc(focusCode) + '</strong> is asking for an ingest token. '
          + 'Sign in as an administrator to approve it.</p><div class="button-group"><button class="primary" onclick="Auth.open()">🔑 Sign in</button></div>'
        : '';
      return '<div class="panel">' + head + '<p class="small">Base station credentials — for administrators.</p>' + ask + '</div>';
    }
    let body = '<div id="adm-tok-reqs" class="adm-tok-reqs">' + requestsHtml() + '</div>'
      + '<h3 class="adm-req-h">Make one here</h3>'
      + '<p class="small">One token per <strong>ingest point</strong>: a base station, a gateway, the MQTT bridge, or a computer '
      + 'whose Serial Monitor cards post what they hear (<a href="' + escAttr(docUrl('docs/ingest-serial-monitor.md')) + '" target="_blank" rel="noopener">how</a>). '
      + 'A token is shown once, when it is made; only its hash is kept.</p>'
      + '<div class="adm-tok-form">'
      + '<label>Label — name the computer or site <input type="text" id="adm-tok-label" maxlength="120" placeholder="e.g. Cameron work laptop"></label>'
      + '<label>Lives at station (optional) <input type="text" id="adm-tok-host" placeholder="station id"></label>'
      + '<button class="primary" onclick="AdminTokens.create()">Create token</button>'
      + '</div>';
    if (minted) {
      body += '<div class="note adm-tok-minted" role="status">'
        + '<p><strong>' + esc(minted.label) + '</strong> — copy this now; it will not be shown again.</p>'
        + '<p><code class="adm-tok-value" id="adm-tok-value">' + esc(minted.token) + '</code></p>'
        + '<div class="button-group">'
        + '<button class="ghost" onclick="AdminTokens.copy()">Copy</button>'
        + '<button class="ghost" onclick="AdminTokens.useHere()">Use in this browser</button>'
        + '<button class="ghost" onclick="AdminTokens.dismiss()">Done</button></div>'
        + '<p class="small qs-dim">“Use in this browser” gives it to the Serial Monitor\'s cards on this computer — no copying needed.</p>'
        + '</div>';
    }
    if (note) body += '<p class="small" role="status">' + esc(note) + '</p>';
    if (error) body += '<p class="small txt-bad">' + esc(error) + '</p>';
    if (loading && !list) body += '<p class="small">Loading…</p>';
    if (list) {
      body += '<div class="table-wrap medium" role="region" tabindex="0" aria-labelledby="adm-tok-h"><table class="adm-table">'
        + '<caption class="sr-only">Ingest tokens, live first, most recently used first</caption>'
        + '<thead><tr><th scope="col">Label</th><th scope="col">' + termHtml('Receivers', WORDS.receivers) + '</th><th scope="col">Last used</th>'
        + '<th scope="col">Made</th><th scope="col">Status</th></tr></thead><tbody>'
        + (list.length ? list.map(t => '<tr class="adm-tok-row"><th scope="row">' + esc(t.label)
            + (t.host_station ? '<div class="small qs-dim">at ' + esc(t.host_station) + '</div>' : '') + '</th>'
            + '<td>' + receiversHtml(t) + '</td>'
            + '<td class="small">' + when(t.last_used_at) + '</td>'
            + '<td class="small">' + when(t.created_at) + (t.created_by ? '<div class="qs-dim">' + esc(t.created_by) + '</div>' : '') + '</td>'
            + '<td>' + (t.revoked_at ? '<span class="badge">revoked ' + when(t.revoked_at) + '</span>'
              : '<button class="ghost" onclick="AdminTokens.revoke(' + Number(t.id) + ')" aria-label="Revoke ' + esc(t.label) + '">Revoke…</button>') + '</td></tr>'
            + receiversRowHtml(t)).join('')
          : '<tr><td colspan="5" class="small">No tokens yet.</td></tr>')
        + '</tbody></table></div>';
      // The same meanings as the hovers, for a finger or a keyboard.
      if (list.some(t => (t.receivers || []).length)) {
        body += '<details class="adm-why"><summary>What the words about receivers mean</summary><dl class="adm-words">'
          + [['receivers', 'Receivers'], ['device', 'Device'], ['channels', 'Channels'], ['kind', 'Kind'], ['location', 'Location']]
            .map(([k, label]) => '<dt>' + esc(label) + '</dt><dd>' + esc(WORDS[k]) + '</dd>').join('')
          + '</dl></details>';
      }
    }
    return '<div class="panel">' + head + body + '</div>' + photoKeysHtml() + maintKeysHtml();
  }

  // ── photo upload keys (0127) ──────────────────────────────────────────────

  function photoKeysHtml() {
    if (!isAdmin()) return '';
    const api = typeof docUrl === 'function' ? docUrl('docs/agent-api.md#sending-field-photos') : 'docs/agent-api.md#sending-field-photos';
    let h = '<div class="panel" id="adm-pk"><div class="panel-header"><h2 id="adm-pk-h">Photo upload keys</h2></div>'
      + '<p class="small">One key per <strong>contractor or app</strong> that sends field photos in over the upload API. '
      + 'Photos it sends are read and filed in Field Photos within about fifteen minutes, under the nearest station, and each one is in the Review panel\'s log. '
      + 'A key is shown once, when it is made; only its hash is kept. Give the contractor the key and '
      + '<a href="/api#upload" target="_blank" rel="noopener">the instructions</a> '
      + '(<a href="' + escAttr(api) + '" target="_blank" rel="noopener">in full</a>).</p>';
    if (pkMissing) {
      return h + '<p class="small txt-muted">The database does not have this yet — apply db/migrations/0127_photo_upload_api.sql.</p></div>';
    }
    h += '<div class="adm-tok-form">'
      + '<label>Label — the contractor or app <input type="text" id="adm-pk-label" maxlength="120" placeholder="e.g. Acme Surveys field app"></label>'
      + '<label>' + termHtml('Photos a day', PK_WORDS.allowance) + ' <input type="number" id="adm-pk-day" min="1" max="5000" step="1" value="500"></label>'
      + '<label>' + termHtml('Ends', PK_WORDS.ends) + ' (optional) <input type="date" id="adm-pk-ends"></label>'
      + '<button class="primary" onclick="AdminTokens.pkCreate()">Create key</button>'
      + '</div>';
    if (pkMinted) {
      h += '<div class="note adm-tok-minted" role="status">'
        + '<p><strong>' + esc(pkMinted.label) + '</strong> — copy this now; it will not be shown again.</p>'
        + '<p><code class="adm-tok-value" id="adm-pk-value">' + esc(pkMinted.token) + '</code></p>'
        + '<div class="button-group">'
        + '<button class="ghost" onclick="AdminTokens.pkCopy()">Copy</button>'
        + '<button class="ghost" onclick="AdminTokens.pkDismiss()">Done</button></div>'
        + '<p class="small qs-dim">Send it to the contractor by a private channel, not in an email thread or a ticket many people read. '
        + 'If it is ever seen where it should not be, revoke it and make another.</p>'
        + '</div>';
    }
    if (pkNote) h += '<p class="small" role="status">' + esc(pkNote) + '</p>';
    if (pkErr) h += '<p class="small txt-bad">' + esc(pkErr) + '</p>';
    if (!pkList) return h + (pkErr ? '' : '<p class="small">Loading…</p>') + '</div>';
    const th = (label, k) => '<th scope="col">' + (k ? termHtml(label, PK_WORDS[k]) : esc(label)) + '</th>';
    h += '<div class="table-wrap medium" role="region" tabindex="0" aria-labelledby="adm-pk-h"><table class="adm-table">'
      + '<caption class="sr-only">Photo upload keys, live first, most recently used first</caption>'
      + '<thead><tr><th scope="col">Label</th>' + th('Today', 'today') + th('Waiting', 'waiting') + th('Filed', 'filed') + th('Refused', 'refused')
      + th('Last used') + th('Made') + th('Status') + '</tr></thead><tbody>'
      + (pkList.length ? pkList.map(t => {
          const live = !t.revoked_at && !(t.expires_at && Date.parse(t.expires_at) < Date.now());
          return '<tr class="adm-tok-row"><th scope="row">' + esc(t.label)
            + (t.expires_at ? '<div class="small qs-dim">ends ' + when(t.expires_at) + '</div>' : '') + '</th>'
            + '<td class="small">' + Number(t.day_used || 0) + ' of ' + Number(t.day_limit) + '</td>'
            + '<td class="small">' + Number(t.waiting || 0) + '</td>'
            + '<td class="small">' + Number(t.imported || 0) + '</td>'
            + '<td class="small">' + Number(t.refused || 0) + '</td>'
            + '<td class="small">' + when(t.last_used_at) + '</td>'
            + '<td class="small">' + when(t.created_at) + (t.created_by ? '<div class="qs-dim">' + esc(t.created_by) + '</div>' : '') + '</td>'
            + '<td>' + (t.revoked_at ? '<span class="badge">revoked ' + when(t.revoked_at) + '</span>'
              : !live ? '<span class="badge">ended</span>'
              : '<button class="ghost" onclick="AdminTokens.pkRevoke(' + Number(t.id) + ')" aria-label="Revoke ' + esc(t.label) + '">Revoke…</button>') + '</td></tr>';
        }).join('')
        : '<tr><td colspan="8" class="small">No photo upload keys yet.</td></tr>')
      + '</tbody></table></div>';
    // The same meanings as the hovers, for a finger or a keyboard.
    h += '<details class="adm-why"><summary>What the words about photo upload keys mean</summary><dl class="adm-words">'
      + [['allowance', 'Photos a day'], ['today', 'Today'], ['waiting', 'Waiting'], ['filed', 'Filed'], ['refused', 'Refused'], ['ends', 'Ends']]
        .map(([k, label]) => '<dt>' + esc(label) + '</dt><dd>' + esc(PK_WORDS[k]) + '</dd>').join('')
      + '</dl></details>';
    return h + '</div>';
  }

  async function pkLoad() {
    try {
      const r = await dbRpc('admin_photo_upload_tokens', {});
      pkList = Array.isArray(r) ? r : [];
      pkErr = null; pkMissing = false;
    } catch (err) {
      if (err.status === 404) pkMissing = true;
      else pkErr = 'Could not load the photo upload keys: ' + err.message;
    }
    repaint();
  }

  async function pkCreate() {
    const label = ((document.getElementById('adm-pk-label') || {}).value || '').trim();
    const day = Number((document.getElementById('adm-pk-day') || {}).value || 500);
    const ends = (document.getElementById('adm-pk-ends') || {}).value || '';
    if (!label) { pkErr = 'Give the key a label first — the contractor or app it is for.'; repaint(); return; }
    pkNote = ''; pkErr = null;
    try {
      // The end of the chosen day, where this browser is.
      const until = ends ? new Date(ends + 'T23:59:59').toISOString() : null;
      const r = await dbRpc('admin_create_photo_upload_token', { p_label: label, p_day_limit: day, p_expires_at: until });
      pkMinted = { label: r.label, token: r.token };
      announce('Photo upload key made for ' + r.label + '. Copy it now; it is shown once.');
      await pkLoad();
    } catch (err) {
      pkErr = 'Could not make the key: ' + err.message;
      repaint();
    }
  }

  async function pkRevoke(id) {
    const t = (pkList || []).find(x => x.id === id);
    if (!t) return;
    if (!(await confirmDialog({ title: 'Revoke “' + t.label + '”?',
      message: 'Uploads with this key are refused within a minute. Photos it has already sent are still filed. '
        + 'A replacement is a new key; a revoked one never comes back.',
      confirm: 'Revoke the key', danger: true }))) return;
    try {
      await dbRpc('admin_revoke_photo_upload_token', { p_id: id });
      pkNote = t.label + ' revoked.';
      announce(pkNote);
      await pkLoad();
    } catch (err) {
      pkErr = 'Could not revoke: ' + err.message;
      repaint();
    }
  }

  async function pkCopy() {
    if (!pkMinted) return;
    let ok = false;
    try { await navigator.clipboard.writeText(pkMinted.token); ok = true; } catch (_) {
      const el = document.getElementById('adm-pk-value');
      if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    }
    pkNote = ok ? 'Copied.' : 'Selected — press Ctrl+C to copy.';
    repaint();
  }

  function pkDismiss() { pkMinted = null; pkNote = ''; repaint(); }

  // ── maintainer keys (0129) ────────────────────────────────────────────────

  // Station ids or Bureau numbers, however they were pasted: commas, spaces,
  // new lines.
  function mkStations(raw) {
    return [...new Set(String(raw || '').split(/[\s,;]+/).map(x => x.trim()).filter(Boolean))];
  }

  function maintKeysHtml() {
    if (!isAdmin()) return '';
    const api = typeof docUrl === 'function' ? docUrl('docs/agent-api.md#the-maintainer-api') : 'docs/agent-api.md#the-maintainer-api';
    let h = '<div class="panel" id="adm-mk"><div class="panel-header"><h2 id="adm-mk-h">Maintainer keys</h2></div>'
      + '<p class="small">One key per <strong>contractor</strong> who maintains stations, for their own scripts or AI agent. '
      + 'The key reads the inspection history, maintenance records and field photos of the stations you give it, and nothing else. '
      + 'Tick <em>May write</em> and it can also send in inspections and maintenance records for those stations; it can change only what it sent in itself. '
      + 'Council contact details are never given out. Every call is logged. A key is shown once, when it is made; only its hash is kept. '
      + 'Give the contractor the key and <a href="/api#maint" target="_blank" rel="noopener">the instructions</a> '
      + '(<a href="' + escAttr(api) + '" target="_blank" rel="noopener">in full</a>).</p>';
    if (mkMissing) {
      return h + '<p class="small txt-muted">The database does not have this yet — apply db/migrations/0129_maintainer_api.sql.</p></div>';
    }
    h += '<div class="adm-tok-form">'
      + '<label>Label — the contractor <input type="text" id="adm-mk-label" maxlength="120" placeholder="e.g. Acme Maintenance"></label>'
      + '<label>' + termHtml('Stations', MK_WORDS.stations) + ' — ids or Bureau numbers, separated by commas or new lines'
      + ' <textarea id="adm-mk-stations" rows="3" placeholder="abergowrie_br_al, 532012"></textarea></label>'
      + '<label><input type="checkbox" id="adm-mk-write"> ' + termHtml('May write', MK_WORDS.write) + '</label>'
      + '<label>' + termHtml('Records a day', MK_WORDS.allowance) + ' <input type="number" id="adm-mk-day" min="1" max="1000" step="1" value="50"></label>'
      + '<label>' + termHtml('Ends', MK_WORDS.ends) + ' (optional) <input type="date" id="adm-mk-ends"></label>'
      + '<button class="primary" onclick="AdminTokens.mkCreate()">Create key</button>'
      + '</div>';
    if (mkMinted) {
      h += '<div class="note adm-tok-minted" role="status">'
        + '<p><strong>' + esc(mkMinted.label) + '</strong> — ' + Number(mkMinted.stations) + ' station' + (mkMinted.stations === 1 ? '' : 's')
        + (mkMinted.can_write ? ', may write' : ', reads only') + '. Copy this now; it will not be shown again.</p>'
        + '<p><code class="adm-tok-value" id="adm-mk-value">' + esc(mkMinted.token) + '</code></p>'
        + '<div class="button-group">'
        + '<button class="ghost" onclick="AdminTokens.mkCopy()">Copy</button>'
        + '<button class="ghost" onclick="AdminTokens.mkDismiss()">Done</button></div>'
        + '<p class="small qs-dim">Send it to the contractor by a private channel, not in an email thread or a ticket many people read. '
        + 'If it is ever seen where it should not be, revoke it and make another.</p>'
        + '</div>';
    }
    if (mkNote) h += '<p class="small" role="status">' + esc(mkNote) + '</p>';
    if (mkErr) h += '<p class="small txt-bad">' + esc(mkErr) + '</p>';
    if (!mkList) return h + (mkErr ? '' : '<p class="small">Loading…</p>') + '</div>';
    const th = (label, k) => '<th scope="col">' + (k ? termHtml(label, MK_WORDS[k]) : esc(label)) + '</th>';
    h += '<div class="table-wrap medium" role="region" tabindex="0" aria-labelledby="adm-mk-h"><table class="adm-table">'
      + '<caption class="sr-only">Maintainer keys, live first, most recently used first</caption>'
      + '<thead><tr><th scope="col">Label</th>' + th('Stations', 'stations') + th('May write', 'write')
      + th('Calls today', 'calls') + th('Written today', 'writes') + th('Refused today', 'refused') + th('Records sent', 'records')
      + th('Last used') + th('Made') + th('Status') + '</tr></thead><tbody>'
      + (mkList.length ? mkList.map(t => {
          const live = !t.revoked_at && !(t.expires_at && Date.parse(t.expires_at) < Date.now());
          const st = Array.isArray(t.stations) ? t.stations : [];
          return '<tr class="adm-tok-row"><th scope="row">' + esc(t.label)
            + (t.expires_at ? '<div class="small qs-dim">ends ' + when(t.expires_at) + '</div>' : '') + '</th>'
            + '<td class="small"><details><summary>' + st.length + '</summary>'
            + st.map(x => esc(x.name) + ' <span class="qs-dim">' + esc(x.id) + '</span>').join('<br>') + '</details></td>'
            + '<td class="small">' + (t.can_write ? 'yes, ' + Number(t.day_limit) + ' a day' : 'no') + '</td>'
            + '<td class="small">' + Number(t.calls_today || 0) + '</td>'
            + '<td class="small">' + Number(t.writes_today || 0) + (t.can_write ? ' of ' + Number(t.day_limit) : '') + '</td>'
            + '<td class="small">' + Number(t.refused_today || 0) + '</td>'
            + '<td class="small">' + Number(t.records || 0) + '</td>'
            + '<td class="small">' + when(t.last_used_at) + '</td>'
            + '<td class="small">' + when(t.created_at) + (t.created_by ? '<div class="qs-dim">' + esc(t.created_by) + '</div>' : '') + '</td>'
            + '<td>' + (t.revoked_at ? '<span class="badge">revoked ' + when(t.revoked_at) + '</span>'
              : !live ? '<span class="badge">ended</span>'
              : '<div class="button-group">'
                + '<button class="ghost" onclick="AdminTokens.mkEdit(' + Number(t.id) + ')" aria-label="Change ' + esc(t.label) + '">Change…</button>'
                + '<button class="ghost" onclick="AdminTokens.mkRevoke(' + Number(t.id) + ')" aria-label="Revoke ' + esc(t.label) + '">Revoke…</button></div>')
            + '<button class="ghost" onclick="AdminTokens.mkShowLog(' + Number(t.id) + ')" aria-label="Log of ' + esc(t.label) + '">Log</button></td></tr>'
            + (mkEditing === t.id ? mkEditRow(t, st) : '')
            + (mkLog && mkLog.id === t.id ? mkLogRow(mkLog) : '');
        }).join('')
        : '<tr><td colspan="10" class="small">No maintainer keys yet.</td></tr>')
      + '</tbody></table></div>';
    h += '<details class="adm-why"><summary>What the words about maintainer keys mean</summary><dl class="adm-words">'
      + [['stations', 'Stations'], ['write', 'May write'], ['allowance', 'Records a day'], ['calls', 'Calls today'],
         ['writes', 'Written today'], ['refused', 'Refused today'], ['records', 'Records sent'], ['ends', 'Ends']]
        .map(([k, label]) => '<dt>' + esc(label) + '</dt><dd>' + esc(MK_WORDS[k]) + '</dd>').join('')
      + '</dl></details>';
    return h + '</div>';
  }

  function mkEditRow(t, st) {
    return '<tr><td colspan="10"><div class="adm-tok-form">'
      + '<label>' + termHtml('Stations', MK_WORDS.stations) + ' <textarea id="adm-mk-edit-stations" rows="3">'
      + esc(st.map(x => x.id).join(', ')) + '</textarea></label>'
      + '<label><input type="checkbox" id="adm-mk-edit-write"' + (t.can_write ? ' checked' : '') + '> ' + termHtml('May write', MK_WORDS.write) + '</label>'
      + '<label>' + termHtml('Records a day', MK_WORDS.allowance) + ' <input type="number" id="adm-mk-edit-day" min="1" max="1000" step="1" value="' + Number(t.day_limit) + '"></label>'
      + '<div class="button-group"><button class="primary" onclick="AdminTokens.mkSave(' + Number(t.id) + ')">Save</button>'
      + '<button class="ghost" onclick="AdminTokens.mkEdit(null)">Cancel</button></div>'
      + '<p class="small qs-dim">Takes effect within a minute.</p>'
      + '</div></td></tr>';
  }

  function mkLogRow(lg) {
    if (!lg.rows) return '<tr><td colspan="10" class="small">Loading the log…</td></tr>';
    return '<tr><td colspan="10"><div class="table-wrap short"><table class="adm-table"><caption class="small">The last ' + lg.rows.length + ' calls, newest first</caption>'
      + '<thead><tr><th scope="col">When</th><th scope="col">Asked</th><th scope="col">Station</th><th scope="col">Allowed</th><th scope="col">Note</th></tr></thead><tbody>'
      + (lg.rows.length ? lg.rows.map(r => '<tr><td class="small">' + when(r.at) + '</td><td class="small">' + esc(r.action) + '</td>'
          + '<td class="small">' + esc(r.station_id || '') + '</td><td class="small">' + (r.ok ? 'yes' : '<strong>no</strong>') + '</td>'
          + '<td class="small">' + esc(r.detail || '') + '</td></tr>').join('')
        : '<tr><td colspan="5" class="small">No calls yet.</td></tr>')
      + '</tbody></table></div><button class="ghost" onclick="AdminTokens.mkShowLog(null)">Close the log</button></td></tr>';
  }

  async function mkLoad() {
    try {
      const r = await dbRpc('admin_maint_tokens', {});
      mkList = Array.isArray(r) ? r : [];
      mkErr = null; mkMissing = false;
    } catch (err) {
      if (err.status === 404) mkMissing = true;
      else mkErr = 'Could not load the maintainer keys: ' + err.message;
    }
    repaint();
  }

  async function mkCreate() {
    const label = ((document.getElementById('adm-mk-label') || {}).value || '').trim();
    const stations = mkStations((document.getElementById('adm-mk-stations') || {}).value);
    const canWrite = !!(document.getElementById('adm-mk-write') || {}).checked;
    const day = Number((document.getElementById('adm-mk-day') || {}).value || 50);
    const ends = (document.getElementById('adm-mk-ends') || {}).value || '';
    if (!label) { mkErr = 'Give the key a label first — the contractor it is for.'; repaint(); return; }
    if (!stations.length) { mkErr = 'Name at least one station — the ones this contractor maintains.'; repaint(); return; }
    mkNote = ''; mkErr = null;
    try {
      const until = ends ? new Date(ends + 'T23:59:59').toISOString() : null;
      const r = await dbRpc('admin_create_maint_token', { p_label: label, p_stations: stations, p_can_write: canWrite,
                                                         p_day_limit: day, p_expires_at: until });
      mkMinted = { label: r.label, token: r.token, stations: r.stations, can_write: r.can_write };
      announce('Maintainer key made for ' + r.label + '. Copy it now; it is shown once.');
      await mkLoad();
    } catch (err) {
      mkErr = 'Could not make the key: ' + err.message;
      repaint();
    }
  }

  function mkEdit(id) { mkEditing = id; mkErr = null; repaint(); }

  async function mkSave(id) {
    const stations = mkStations((document.getElementById('adm-mk-edit-stations') || {}).value);
    const canWrite = !!(document.getElementById('adm-mk-edit-write') || {}).checked;
    const day = Number((document.getElementById('adm-mk-edit-day') || {}).value || 50);
    if (!stations.length) { mkErr = 'A key needs at least one station — revoke it instead.'; repaint(); return; }
    try {
      const r = await dbRpc('admin_set_maint_token', { p_id: id, p_stations: stations, p_can_write: canWrite, p_day_limit: day });
      mkEditing = null;
      mkNote = r.label + ' changed: ' + r.stations + ' station' + (r.stations === 1 ? '' : 's') + (r.can_write ? ', may write.' : ', reads only.');
      announce(mkNote);
      await mkLoad();
    } catch (err) {
      mkErr = 'Could not change the key: ' + err.message;
      repaint();
    }
  }

  async function mkRevoke(id) {
    const t = (mkList || []).find(x => x.id === id);
    if (!t) return;
    if (!(await confirmDialog({ title: 'Revoke “' + t.label + '”?',
      message: 'Requests with this key are refused within a minute. Records it has already sent in stay. '
        + 'A replacement is a new key; a revoked one never comes back.',
      confirm: 'Revoke the key', danger: true }))) return;
    try {
      await dbRpc('admin_revoke_maint_token', { p_id: id });
      mkNote = t.label + ' revoked.';
      announce(mkNote);
      await mkLoad();
    } catch (err) {
      mkErr = 'Could not revoke: ' + err.message;
      repaint();
    }
  }

  async function mkShowLog(id) {
    if (id === null || (mkLog && mkLog.id === id)) { mkLog = null; repaint(); return; }
    mkLog = { id, rows: null };
    repaint();
    try {
      const r = await dbRpc('admin_maint_log', { p_id: id, p_limit: 100 });
      if (mkLog && mkLog.id === id) mkLog.rows = Array.isArray(r) ? r : [];
    } catch (err) {
      mkLog = null;
      mkErr = 'Could not load the log: ' + err.message;
    }
    repaint();
  }

  async function mkCopy() {
    if (!mkMinted) return;
    let ok = false;
    try { await navigator.clipboard.writeText(mkMinted.token); ok = true; } catch (_) {
      const el = document.getElementById('adm-mk-value');
      if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    }
    mkNote = ok ? 'Copied.' : 'Selected — press Ctrl+C to copy.';
    repaint();
  }

  function mkDismiss() { mkMinted = null; mkNote = ''; repaint(); }

  function repaint() {
    const el = document.getElementById('adm-tokens');
    if (el && state.activeTab === 'admin') el.innerHTML = render();
    reqDrawnAt = Date.now();
  }

  // Only the waiting list. Focus inside it is put back where it was, by id.
  function repaintReqs() {
    const el = document.getElementById('adm-tok-reqs');
    if (!el || state.activeTab !== 'admin') return;
    const had = document.activeElement && el.contains(document.activeElement) ? document.activeElement.id : null;
    el.innerHTML = requestsHtml();
    reqDrawnAt = Date.now();
    if (had) document.getElementById(had)?.focus();
  }

  async function load() {
    if (!isAdmin()) { repaint(); return; }
    loading = true; repaint();
    try {
      const r = await dbRpc('admin_ingest_tokens', {});
      list = Array.isArray(r) ? r : [];
      error = null;
    } catch (err) {
      error = err.status === 404 ? 'The database does not have this yet — apply db/migrations/0046_ingest_token_admin.sql.'
        : 'Could not load the tokens: ' + err.message;
    }
    loading = false;
    repaint();
    pkLoad();
    mkLoad();
    await loadReqs(true);
    startPolling();
  }

  async function loadReqs(force) {
    if (!isAdmin() || reqMissing) return;
    try {
      const r = await dbRpc('admin_ingest_token_requests', {});
      reqs = Array.isArray(r) ? r : [];
      reqErr = null;
    } catch (err) {
      if (err.status === 404) { reqMissing = true; reqs = []; stopPolling(); }
      else reqErr = 'Could not load the requests: ' + err.message;
    }
    // A request approved or turned down elsewhere, or one that ran out, leaves
    // the form: it has nothing left to approve.
    if (approving && !pending().some(r => r.id === approving.id)) approving = null;
    const sig = JSON.stringify((reqs || []).map(r => [r.id, r.status, r.decided_at, r.token_label, r.token_revoked_at])) + '|' + (reqErr || '');
    const fresh = reqSig && sig !== reqSig && pending().length;
    const changed = force || sig !== reqSig;
    reqSig = sig;
    // The deep link's request, opened once, the moment it is listed.
    const hit = focusCode && !approving ? pending().find(r => r.code === focusCode) : null;
    if (hit) openApprove(hit.id, true);
    // Relative times ("asked 3 min ago") are refreshed once a minute, but never
    // under somebody typing in the approve form.
    else if (changed || (!approving && Date.now() - reqDrawnAt > 60000)) repaintReqs();
    if (fresh && typeof announce === 'function') {
      announce(pending().length + ' base station' + (pending().length === 1 ? ' is' : 's are') + ' waiting for approval.');
    }
  }

  function startPolling() {
    if (reqTimer || reqMissing || !isAdmin()) return;
    reqTimer = setInterval(() => { if (!document.hidden && state.activeTab === 'admin') loadReqs(false); }, POLL_MS);
    if (typeof registerTabTeardown === 'function') registerTabTeardown('admin-token-requests', stopPolling);
  }
  function stopPolling() { if (reqTimer) { clearInterval(reqTimer); reqTimer = null; } }

  function openApprove(id, fromLink) {
    const r = pending().find(x => x.id === id);
    if (!r) return;
    approving = { id, label: r.label, host: r.host_station_id || '', replace: false };
    repaintReqs();
    const box = document.querySelector('.adm-req[data-req="' + Number(id) + '"]');
    if (box && fromLink && box.scrollIntoView) box.scrollIntoView({ block: 'center' });
    // The Approve button rather than the label box: on a phone — where the QR
    // code lands — focusing a text box brings the keyboard up over the code.
    document.getElementById('adm-req-go')?.focus();
  }

  function approveField(k, v) {
    if (!approving) return;
    approving[k] = v;
    // The collision note follows the label as it is typed; nothing else moves.
    if (k === 'label') {
      const el = document.getElementById('adm-req-clash');
      if (el) { if (!clashFor(v)) approving.replace = false; el.innerHTML = clashHtml(clashFor(v)); }
    }
  }

  function cancelApprove() { approving = null; focusCode = null; repaintReqs(); }

  async function approve() {
    if (!approving) return;
    const r = pending().find(x => x.id === approving.id);
    if (!r) { approving = null; repaintReqs(); return; }
    const label = String(approving.label || '').trim() || r.label;
    const clash = clashFor(label);
    const args = { p_id: r.id, p_label: label, p_host_station_id: String(approving.host || '').trim(),
                   p_replace_token_id: clash && approving.replace ? clash.id : null };
    if (clash && !approving.replace) {
      reqErr = 'A live token is already called “' + clash.label + '” — change the label, or tick Replace it.';
      repaintReqs();
      return;
    }
    try {
      const out = await dbRpc('admin_approve_ingest_token_request', args);
      note = 'Approved “' + out.label + '” (' + r.code + ')' + (out.replaced_token_id ? ', replacing the old token' : '')
        + '. It starts sending within a few seconds — nothing to copy.';
      announce(note);
      approving = null; focusCode = null; reqErr = null;
      await load();
      // One fewer waiting: the count on the app's icon (push.js, 0066).
      if (typeof Push !== 'undefined') Push.refresh();
    } catch (err) {
      reqErr = 'Could not approve it: ' + err.message;
      repaintReqs();
    }
  }

  async function deny(id) {
    const r = pending().find(x => x.id === id);
    if (!r) return;
    if (!(await confirmDialog({ title: 'Deny “' + r.label + '” (code ' + r.code + ')?',
      message: 'Its token never works. The device can ask again, and will show a new code.',
      confirm: 'Deny the request', cancel: 'Keep it waiting', danger: true }))) return;
    try {
      await dbRpc('admin_deny_ingest_token_request', { p_id: id });
      note = '“' + r.label + '” (' + r.code + ') denied.';
      announce(note);
      if (approving && approving.id === id) approving = null;
      if (focusCode === r.code) focusCode = null;
      await loadReqs(true);
      repaint();
      if (typeof Push !== 'undefined') Push.refresh();
    } catch (err) {
      reqErr = 'Could not deny it: ' + err.message;
      repaintReqs();
    }
  }

  // ── minting ───────────────────────────────────────────────────────────────

  async function create() {
    const label = (document.getElementById('adm-tok-label') || {}).value || '';
    const host = (document.getElementById('adm-tok-host') || {}).value || '';
    if (!label.trim()) { error = 'Give the token a label first — the computer or site it is for.'; repaint(); return; }
    note = ''; error = null;
    try {
      const r = await dbRpc('admin_create_ingest_token', { p_label: label.trim(), p_host_station_id: host.trim() || null });
      minted = { label: r.label, token: r.token };
      announce('Token made for ' + r.label + '. Copy it now; it is shown once.');
      await load();
    } catch (err) {
      error = 'Could not make the token: ' + err.message;
      repaint();
    }
  }

  async function revoke(id) {
    const t = (list || []).find(x => x.id === id);
    if (!t) return;
    if (!(await confirmDialog({ title: 'Revoke “' + t.label + '”?',
      message: 'Everything posting with it stops at once — every station behind that base station, '
        + 'every receiver on that computer. A replacement is a new token; a revoked one never comes back.',
      confirm: 'Revoke the token', danger: true }))) return;
    try {
      await dbRpc('admin_revoke_ingest_token', { p_id: id });
      note = t.label + ' revoked.';
      announce(note);
      await load();
    } catch (err) {
      error = 'Could not revoke: ' + err.message;
      repaint();
    }
  }

  async function copy() {
    if (!minted) return;
    let ok = false;
    try { await navigator.clipboard.writeText(minted.token); ok = true; } catch (_) {
      const el = document.getElementById('adm-tok-value');
      if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    }
    note = ok ? 'Copied.' : 'Selected — press Ctrl+C to copy.';
    repaint();
  }

  function useHere() {
    if (!minted) return;
    let s = {};
    try { s = JSON.parse(localStorage.getItem('mn-ingest') || '{}') || {}; } catch (_) {}
    s.token = minted.token;
    try { localStorage.setItem('mn-ingest', JSON.stringify(s)); note = 'This browser\'s Serial Monitor cards will post as “' + minted.label + '”.'; }
    catch (_) { note = 'This browser would not store it — copy it into a card instead.'; }
    announce(note);
    repaint();
  }

  function dismiss() { minted = null; note = ''; repaint(); }

  function authChanged() {
    list = null; minted = null; error = null; note = '';
    pkList = null; pkMinted = null; pkErr = null; pkNote = ''; pkMissing = false;
    mkList = null; mkMinted = null; mkErr = null; mkNote = ''; mkMissing = false; mkEditing = null; mkLog = null;
    reqs = null; reqErr = null; reqSig = ''; approving = null; reqMissing = false;
    stopPolling();
    if (state.activeTab === 'admin') { repaint(); load(); }
  }

  // The Pi's QR code: https://floodwarning.net/#pair=XXXX-XXXX opens the Admin
  // tab with that request's approve form open. Called once by init.js after
  // the first render; the code leaves the address bar so a reload or a copied
  // link does not reopen a request decided since.
  function restoreFromUrl() {
    const m = /^#pair=([A-Za-z]{4}-?[A-Za-z]{4})$/.exec(location.hash || '');
    if (!m) return;
    const raw = m[1].toUpperCase().replace('-', '');
    const code = raw.slice(0, 4) + '-' + raw.slice(4);
    history.replaceState(null, '', location.pathname + location.search);
    if (!CODE_RE.test(code)) return;
    focusCode = code;
    state.activeTab = 'admin';
    renderTabs();
    renderMain();
  }

  return { render, load, create, revoke, copy, useHere, dismiss, authChanged, restoreFromUrl,
           openApprove, approveField, cancelApprove, approve, deny, toggleReceivers,
           pkCreate, pkRevoke, pkCopy, pkDismiss,
           mkCreate, mkEdit, mkSave, mkRevoke, mkShowLog, mkCopy, mkDismiss };
})();

if (typeof window !== 'undefined') window.AdminTokens = AdminTokens;
