// MegaNet — fade-report.js
//
// FadeReport — 📄 the fade-margin test as a PDF report, to hand to a
// colleague. The ⚡ fade-margin test (alert-send.js) steps a Quansheng UV-K5
// V3 / UV-K1's own power down and reads the margin off the weakest level that
// still got through; this turns one finished run into an A4 PDF: a Pass /
// Marginal / Fail summary, what was tested and with what, a chart of what got
// through at each power level against the map's Good and floor, the margin a
// 1, 5 and 25 W station would have, every send, the notes, and what the words
// mean.
//
// ── The PDF ──────────────────────────────────────────────────────────────────
// Written with PdfDoc (pdf-doc.js), the app's own PDF writer — no library,
// nothing fetched, so it works offline as the rest of the Serial Monitor does.
// It is laid out here in mm; emoji are dropped. The logo (assets/logo.webp) is
// drawn onto a canvas and put in as a JPEG; without a canvas (the tests) the
// report has none.
//
// ── What is kept ─────────────────────────────────────────────────────────────
// Every finished fade-margin run is kept as a record (AlertSend.fadeSnapshot:
// plain values, no PDF), the newest MAX_KEPT, on this device under the panel's
// reportKey (mn-fade-reports for the live panels; in memory only for the
// simulator). Any of them can be made into a PDF again later. A record holds
// the repeater's name, the test address, the radio's name, frequency and
// firmware, and the readings — nothing private (no site codes, no names of
// people).
//
// The pure parts (result, pdfBytes, fileName, store) take plain values, for
// test/alert-test.mjs.
//
// Exposes: FadeReport.
// Requires at call time: pdf-doc.js (PdfDoc), core.js (esc, escAttr,
// termHtml, floodnetName), alert-send.js (AlertSend.WORDS, for the meanings).

const FadeReport = (function () {
  const MAX_KEPT = 30;

  const WORDS = {
    result: 'Pass: a 1 W station would have a Good fade margin here (the map\'s Good, 15 dB by default, or more). Marginal: it would get through, but with less room than Good, or the radio\'s steps are too coarse to tell. Fail: under the floor (6 dB by default), or nothing got through.',
    report: 'Flood-Net runs the whole fade margin test by itself and, when the last answer is in, saves a PDF of it: the result, what was tested, a chart and every send — a snapshot to pass on to someone else.',
    kept: 'Every fade margin test that finishes is kept on this device (the newest 30), so a PDF of any of them can be made later. Nothing is sent anywhere; clearing the browser\'s data for this site clears them too.',
    below: 'How much weaker each of the radio\'s power levels is than a 1 W station (30 dBm), after any gain the station\'s own antenna has over this radio. A level that still got through this far down shows at least that much fade margin.',
  };

  // ── 1. the result, in one word ─────────────────────────────────────────────
  // rec: a fadeSnapshot record → { key, label, tone, says }.
  function result(rec) {
    if (!rec || !rec.sends || !rec.sends.some(s => s.at != null)) return { key: 'none', label: 'Nothing sent', tone: 'muted', says: 'The radio sent nothing, so there is nothing to read.' };
    if (rec.demo) return { key: 'demo', label: 'Demo', tone: 'muted', says: 'The demo radio: nothing went on air, so this shows the layout only.' };
    const tried = rec.levels.filter(l => l.sent).length;
    if (rec.stopped && tried < rec.levels.length) return { key: 'incomplete', label: 'Incomplete', tone: 'warn', says: `Stopped after ${tried} of ${rec.levels.length} power levels, so the margin may be more than shown.` };
    const one = (rec.margins || []).find(m => m.w === 1) || {};
    if (one.band === 'good') return { key: 'pass', label: 'Pass', tone: 'ok', says: 'A 1 W station would have a Good fade margin here.' };
    if (one.band === 'fair') return { key: 'marginal', label: 'Marginal', tone: 'warn', says: 'A 1 W station would get through, with less room than Good.' };
    if (one.band === 'unclear') return { key: 'marginal', label: 'Marginal', tone: 'warn', says: 'Either side of Good at 1 W: the radio\'s steps are too coarse to tell which.' };
    return { key: 'fail', label: 'Fail', tone: 'bad', says: one.none ? 'Nothing got through at any power.' : 'A 1 W station would be under the floor here.' };
  }

  // ── 2. the page, in mm, on PdfDoc (pdf-doc.js) ────────────────────────────
  // PdfDoc counts in points from the top left; this report is laid out in mm.
  // Emoji are dropped first (PdfDoc would print them as "?").
  const PT = 72 / 25.4, PAGE_W = 210, PAGE_H = 297;
  const clean = s => String(s == null ? '' : s).replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/ {2,}/g, ' ').trim();

  function sheet(title) {
    const pdf = PdfDoc.create({ title: clean(title) });
    const d = {
      count: () => pdf.pageCount,
      add() { pdf.page(); return d; },
      use(i) { pdf.onPage(i); },
      rect(x, y, w, h, o) { o = o || {}; pdf.rect(x * PT, y * PT, w * PT, h * PT, { fill: o.fill, stroke: o.stroke, w: o.lw || 0.3 }); },
      line(x1, y1, x2, y2, o) { o = o || {}; pdf.line(x1 * PT, y1 * PT, x2 * PT, y2 * PT, { color: o.stroke || '#000000', w: o.lw || 0.3, dash: o.dash ? o.dash.split(' ').map(Number) : null }); },
      // y: the text's baseline. o.max: cut to that width (mm), with an ellipsis.
      text(s, x, y, o) {
        o = o || {};
        const size = o.size || 9;
        let t = clean(s);
        if (o.max) t = PdfDoc.fit(t, o.max * PT, size, o.bold);
        pdf.text(x * PT, y * PT, t, { size, bold: !!o.bold, color: o.color || '#1a1a1a', align: o.align });
      },
      // A paragraph from y (its first baseline); returns the y below it.
      para(s, x, y, wMm, o) {
        o = o || {};
        const size = o.size || 9, lead = o.lead || size * 0.42;
        for (const ln of PdfDoc.wrap(clean(s), wMm * PT, size, !!o.bold)) { d.text(ln, x, y, o); y += lead; }
        return y;
      },
      lines: (s, wMm, size, bold) => PdfDoc.wrap(clean(s), wMm * PT, size || 9, !!bold).length,
      image(x, y, w, h, jpeg) { pdf.image(x * PT, y * PT, w * PT, h * PT, jpeg.bytes, jpeg.w, jpeg.h); },
      bytes: () => pdf.bytes(),
    };
    return d;
  }

  // ── 4. the report ──────────────────────────────────────────────────────────
  const C = { ink: '#1a1a1a', muted: '#5f6368', rule: '#c9ced6', head: '#eef2f7', accent: '#0b5cab',
              ok: '#107c10', warn: '#9e5e00', bad: '#c7401a',
              okBg: '#e3f2e3', warnBg: '#fbefd9', badBg: '#f9e1da', mutedBg: '#eceff1' };
  const BAND = { good: 'Good', fair: 'Fair', poor: 'Poor', unclear: 'Not clear', none: 'No reading' };
  const BAND_TONE = { good: 'ok', fair: 'warn', unclear: 'warn', poor: 'bad', none: 'bad' };
  const fmtW = w => (w >= 1 ? `${Math.round(w * 10) / 10} W` : `${Math.round(w * 1000)} mW`);
  const pad2 = n => String(n).padStart(2, '0');
  function fmtWhen(t, withDate) {
    const d = new Date(t);
    if (!Number.isFinite(d.getTime())) return '';
    const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    if (!withDate) return time;
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
    return `${d.getDate()} ${mon} ${d.getFullYear()}, ${time}`;
  }
  function tz(t) {
    const off = -new Date(t).getTimezoneOffset();
    return `UTC${off >= 0 ? '+' : '-'}${pad2(Math.floor(Math.abs(off) / 60))}:${pad2(Math.abs(off) % 60)}`;
  }
  const marginText = m => (!m || m.none ? 'nothing got through' : m.all ? `at least ${m.lo} dB` : m.lo === m.hi ? `${m.lo} dB` : `${m.lo} to ${m.hi} dB`);

  // The words the report uses, with their meanings: the panel's own (AlertSend.WORDS) where it has them.
  function glossary(words) {
    const S = words || {};
    return [
      ['Fade margin', S.fade], ['Pass / Marginal / Fail', WORDS.result], ['Good / Fair / Poor', S.band],
      ['Power level', S.power], ['dB below 1 W', WORDS.below], ['Station vs this radio', S.adj],
      ['Heard back', S.heard], ['Reached a base', S.base], ['Value', S.value], ['Stray', S.stray],
    ].filter(([, m]) => m);
  }

  // rec (a fadeSnapshot record), now (ms), jpeg ({ bytes, w, h } or null),
  // words (AlertSend.WORDS, for the meanings at the end) → the file's bytes.
  function pdfBytes(rec, now, jpeg, words) {
    const doc = sheet(`Flood-Net fade margin test report: ${rec.station.name}, address ${rec.address}`).add();
    const L = 15, R = PAGE_W - 15, W = R - L, BOTTOM = PAGE_H - 18;
    const res = result(rec);
    const made = Number.isFinite(now) ? now : Date.now();
    let y = 15;

    const newPage = () => {
      doc.add();
      doc.text('Fade margin test report', L, 13, { size: 9, bold: true, color: C.accent });
      doc.text(`${rec.station.name} · address ${rec.address}`, R, 13, { size: 8, color: C.muted, align: 'right' });
      doc.line(L, 15.5, R, 15.5, { stroke: C.rule });
      y = 22;
    };
    const room = h => { if (y + h > BOTTOM) newPage(); };
    const heading = (s, need) => { room(14 + (need || 20)); y += 3; doc.text(s, L, y + 4, { size: 11.5, bold: true, color: C.accent }); y += 6.5; doc.line(L, y, R, y, { stroke: C.rule }); y += 4.5; };

    // A table: cols [{ h, w (mm), align, tone(row) }], rows of cells (strings).
    function table(cols, rows, o) {
      o = o || {};
      const rh = 5.6, size = 8;
      const head = () => {
        doc.rect(L, y, W, rh + 0.6, { fill: C.head });
        let x = L;
        cols.forEach(c => { doc.text(c.h, c.align === 'right' ? x + c.w - 1.5 : x + 1.5, y + 4, { size, bold: true, align: c.align === 'right' ? 'right' : 'left', max: c.w - 3 }); x += c.w; });
        y += rh + 0.6;
      };
      room(rh * 2 + 2);
      head();
      rows.forEach((row, ri) => {
        if (y + rh > BOTTOM) { newPage(); head(); }
        if (ri % 2) doc.rect(L, y, W, rh, { fill: '#f7f9fb' });
        if (o.mark && o.mark(ri)) doc.rect(L, y, 1.2, rh, { fill: C.accent });
        let x = L;
        row.forEach((cell, ci) => {
          const c = cols[ci];
          const tone = c.tone ? c.tone(ri) : null;
          doc.text(cell, c.align === 'right' ? x + c.w - 1.5 : x + 1.5, y + 3.9, { size, bold: !!(c.bold || (o.bold && o.bold(ri))), color: tone ? C[tone] : C.ink, align: c.align === 'right' ? 'right' : 'left', max: c.w - 3 });
          x += c.w;
        });
        y += rh;
      });
      doc.line(L, y, R, y, { stroke: C.rule });
      y += 3;
    }

    // ── the head of the first page
    if (jpeg) doc.image(L, y - 1, 17 * jpeg.w / jpeg.h, 17, jpeg);
    const tx = jpeg ? L + 17 * jpeg.w / jpeg.h + 4 : L;
    doc.text('Fade margin test report', tx, y + 7, { size: 19, bold: true, color: C.ink });
    doc.text(`Flood-Net · ${rec.where || 'Quansheng radio path test'}`, tx, y + 13.5, { size: 9.5, color: C.muted });
    doc.text(`Made ${fmtWhen(made, true)}`, R, y + 7, { size: 8.5, color: C.muted, align: 'right' });
    doc.text(tz(made), R, y + 11.5, { size: 8, color: C.muted, align: 'right' });
    y += 19;
    doc.line(L, y, R, y, { stroke: C.accent, lw: 0.8 });
    y += 6;

    // ── the result
    const one = (rec.margins || []).find(m => m.w === 1) || { none: true };
    const tone = res.tone;
    const sub = [`Repeater ${rec.station.name}, test address ${rec.address}.`, rec.headline || res.says].filter(Boolean).join(' ');
    const subLines = doc.lines(sub, W - 58, 9);
    const boxH = Math.max(27, 15 + subLines * 4.1);
    doc.rect(L, y, W, boxH, { fill: C[`${tone}Bg`] || C.mutedBg });
    doc.rect(L, y, 2.2, boxH, { fill: C[tone] || C.muted });
    doc.text('RESULT', L + 6, y + 6.5, { size: 7.5, bold: true, color: C.muted });
    doc.text(res.label.toUpperCase(), L + 6, y + 16, { size: res.label.length > 8 ? 15 : 22, bold: true, color: C[tone] || C.muted });
    doc.text('Fade margin at 1 W', L + 54, y + 6.5, { size: 7.5, bold: true, color: C.muted });
    doc.text(`${marginText(one)}${one.band && !one.none ? ` (${BAND[one.band]})` : ''}`, L + 54, y + 12.5, { size: 12, bold: true, color: C.ink });
    doc.para(sub, L + 54, y + 18, W - 58, { size: 9 });
    y += boxH + 3;
    y = doc.para(`${res.says} The result is read for a 1 W station: Pass is Good (${rec.good} dB of fade margin or more), Marginal is between the floor (${rec.ok} dB) and Good, Fail is under the floor.`, L, y + 3, W, { size: 8.5, color: C.muted }) + 1;

    // ── what was tested
    heading('What was tested');
    const radio = rec.radio || {};
    const facts = [
      ['Repeater', rec.station.name], ['Test address', String(rec.address)],
      ['Radio', `${radio.name || 'Quansheng radio'}${rec.demo ? ' (demo radio)' : ''}`], ['Firmware', radio.fw || 'not reported'],
      ['Listening on', radio.freqMhz ? `${radio.freqMhz} MHz` : 'not reported'], ['Battery', radio.battV ? `${radio.battV} V` : 'not reported'],
      ['Started', fmtWhen(rec.started, true)], ['Finished', rec.finished ? fmtWhen(rec.finished, true) : 'not finished'],
      ['Sends at each power', String(rec.tries)], ['Station vs this radio', `${rec.adjDb > 0 ? '+' : ''}${rec.adjDb || 0} dB`],
      ['Power figures', rec.levels.some(l => l.measured) ? 'some measured, the rest rough' : 'rough (the firmware\'s notes)'], ['Run from', rec.where || ''],
    ];
    const colW = W / 2;
    for (let i = 0; i < facts.length; i += 2) {
      room(6);
      [facts[i], facts[i + 1]].forEach((f, j) => {
        if (!f) return;
        const x = L + j * colW;
        doc.text(f[0], x, y + 3.5, { size: 8, color: C.muted, max: 34 });
        doc.text(f[1], x + 36, y + 3.5, { size: 8.5, bold: true, max: colW - 38 });
      });
      y += 5.4;
    }
    y += 2;

    // ── the chart: each power level placed by how far below 1 W it is
    heading('What got through at each power level', 70);
    const levels = rec.levels;
    const att = levels.map(l => l.att);
    const lo = Math.floor(Math.min(-5, ...att) / 5) * 5, hi = Math.ceil(Math.max(rec.good + 5, ...att) / 5) * 5;
    const rowH = 6.2, labelW = 30, cx0 = L + labelW, cw = W - labelW - 4;
    const chartH = levels.length * rowH;
    room(chartH + 26);
    const X = v => cx0 + (v - lo) / (hi - lo) * cw;
    const top = y + 6;
    // the bands behind: Poor under the floor, Fair to Good, Good beyond
    doc.rect(X(lo), top, X(rec.ok) - X(lo), chartH, { fill: C.badBg });
    doc.rect(X(rec.ok), top, X(rec.good) - X(rec.ok), chartH, { fill: C.warnBg });
    doc.rect(X(rec.good), top, X(hi) - X(rec.good), chartH, { fill: C.okBg });
    doc.text('Poor', (X(lo) + X(rec.ok)) / 2, y + 4, { size: 7.5, bold: true, color: C.bad, align: 'center' });
    doc.text('Fair', (X(rec.ok) + X(rec.good)) / 2, y + 4, { size: 7.5, bold: true, color: C.warn, align: 'center' });
    doc.text('Good', (X(rec.good) + X(hi)) / 2, y + 4, { size: 7.5, bold: true, color: C.ok, align: 'center' });
    for (let v = lo; v <= hi; v += 5) {
      doc.line(X(v), top, X(v), top + chartH, { stroke: v === 0 ? '#7a828c' : '#ffffff', lw: v === 0 ? 0.5 : 0.25 });
      doc.text(String(v), X(v), top + chartH + 4, { size: 7, color: C.muted, align: 'center' });
    }
    doc.line(X(rec.ok), top - 1, X(rec.ok), top + chartH, { stroke: C.bad, lw: 0.6, dash: '2 1.5' });
    doc.line(X(rec.good), top - 1, X(rec.good), top + chartH, { stroke: C.ok, lw: 0.6, dash: '2 1.5' });
    // the 1 W margin found: the edge of the green
    if (!one.none && one.lo != null) {
      doc.line(X(one.lo), top - 1, X(one.lo), top + chartH, { stroke: C.accent, lw: 1 });
    }
    levels.forEach((l, i) => {
      const ry = top + i * rowH;
      doc.text(`${l.level}  ${fmtW(l.w)}`, L, ry + rowH / 2 + 1.3, { size: 8, bold: true });
      const mx = X(l.att), s = 3.4;
      const t = !l.sent ? 'muted' : l.through ? 'ok' : 'bad';
      doc.line(X(Math.max(lo, Math.min(0, l.att))), ry + rowH / 2, mx, ry + rowH / 2, { stroke: C[t], lw: 0.4 });
      doc.rect(mx - s / 2, ry + (rowH - s) / 2, s, s, { fill: C[t] });
      const word = !l.sent ? 'not sent' : l.through ? 'through' : 'lost';
      const right = mx + s / 2 + 1.2;
      doc.text(word, right + 14 > R ? mx - s / 2 - 1.2 : right, ry + rowH / 2 + 1.2, { size: 7, color: C[t], align: right + 14 > R ? 'right' : 'left' });
    });
    y = top + chartH + 6;
    doc.text('dB below a 1 W station (further right is weaker: green there means more room)', cx0 + cw / 2, y + 1, { size: 7.5, color: C.muted, align: 'center' });
    y += 4;
    y = doc.para(`Each square is one of the radio's power levels, placed by how much weaker it is than a 1 W station${rec.adjDb ? `, after the station's ${rec.adjDb > 0 ? '+' : ''}${rec.adjDb} dB over this radio` : ''}. Green got through (heard back from the repeater or reached a base), red was lost. The blue line is the 1 W fade margin read off it: how far down every level still got through. Dashed lines: the floor (${rec.ok} dB) and Good (${rec.good} dB).`, L, y + 2, W, { size: 8, color: C.muted }) + 1;

    // ── the margin by station power
    heading('Fade margin a station would have here');
    table([{ h: 'A station of', w: 45, bold: true }, { h: 'Fade margin', w: 70 }, { h: 'Rated', w: W - 115, tone: i => BAND_TONE[rec.margins[i].band] }],
      rec.margins.map(m => [`${m.w} W${m.w === 1 ? ' (the aim)' : ''}`, marginText(m), BAND[m.band] || '']), { bold: i => rec.margins[i].w === 1, mark: i => rec.margins[i].w === 1 });

    // ── each level
    heading('Each power level');
    const res3 = l => (!l.sent ? 'not sent' : l.through ? 'through' : 'lost');
    table([{ h: 'Power', w: 20, bold: true }, { h: 'Watts', w: 20, align: 'right' }, { h: 'dBm', w: 16, align: 'right' }, { h: 'dB below 1 W', w: 26, align: 'right' },
      { h: 'Sent', w: 14, align: 'right' }, { h: 'Heard back', w: 26, align: 'right' }, { h: 'Reached a base', w: 30, align: 'right' },
      { h: 'Result', w: W - 152, tone: i => (!levels[i].sent ? 'muted' : levels[i].through ? 'ok' : 'bad') }],
      levels.map(l => [l.level, `${fmtW(l.w)}${l.measured ? '*' : ''}`, String(l.dbm), String(l.att), String(l.sent), String(l.heard), String(l.base), res3(l)]));
    if (levels.some(l => l.measured)) { room(5); doc.text('* measured on this radio; the others are the firmware\'s rough figures.', L, y + 1, { size: 7.5, color: C.muted }); y += 4; }

    // ── every send
    heading('Every send');
    table([{ h: '#', w: 8, align: 'right' }, { h: 'Power', w: 16 }, { h: 'Value', w: 14, align: 'right' }, { h: 'Sent at', w: 20 },
      { h: 'Heard back', w: 20 }, { h: 'Reached a base', w: 32, tone: i => (rec.sends[i].base.length ? 'ok' : null) }, { h: 'Via (base station)', w: W - 140 }, { h: 'RSSI', w: 30, align: 'right' }],
      rec.sends.map((s, i) => [String(i + 1), s.power || '', String(s.value), s.at != null ? fmtWhen(s.at) : `not sent${s.err ? `: ${s.err}` : ''}`,
        s.at == null ? '' : s.heard ? 'yes' : '-',
        s.at == null ? '' : s.base.length ? `yes, +${s.lagS} s` : s.local.length ? 'only via a Serial Monitor' : rec.demo ? 'not asked (demo)' : 'no',
        s.base.slice(0, 2).join(', '), s.rssi != null ? `${s.rssi} dBm` : '']));

    // ── notes
    const notes = [];
    if (rec.demo) notes.push('Demo radio: nothing went on air, so Flood-Net was not asked what arrived.');
    if (rec.mixed) notes.push('A weaker level got through after a stronger one was lost: a fade, or someone else on the channel. Run it again before trusting the edge.');
    if (rec.strays && rec.strays.length) notes.push(`Strays at address ${rec.address} (values Flood-Net did not send, not counted): ${rec.strays.slice(0, 6).map(x => `${x.value} at ${fmtWhen(x.rx)}`).join(', ')}${rec.strays.length > 6 ? ` and ${rec.strays.length - 6} more` : ''}. Someone else may be using this address.`);
    if (rec.note) notes.push(rec.note);
    if (rec.err) notes.push(`Flood-Net's database could not be read at the end (${rec.err}), so some arrivals may be missing.`);
    notes.push('This is the radio\'s own antenna at the spot it was tested from. The watts are the firmware\'s rough figures unless measured ones were entered, and a radio can be a dB or two off them. Times are this computer\'s clock.');
    heading('Notes');
    notes.forEach(n => { room(9); doc.text('•', L, y + 3, { size: 9 }); y = doc.para(n, L + 4, y + 3, W - 4, { size: 8.5 }) + 1.2; });

    // ── words
    heading('What the words in this report mean');
    glossary(words).forEach(([t, m]) => {
      room(4 + doc.lines(m, W - 42, 8) * 3.6);
      doc.text(t, L, y + 3, { size: 8.5, bold: true, max: 40 });
      y = doc.para(m, L + 42, y + 3, W - 42, { size: 8, lead: 3.6 }) + 1.5;
    });

    // ── the foot of every page
    const n = doc.count();
    for (let i = 0; i < n; i++) {
      doc.use(i);
      doc.line(L, PAGE_H - 12, R, PAGE_H - 12, { stroke: C.rule });
      doc.text(`Flood-Net · floodwarning.net · fade margin test, ${rec.station.name}, address ${rec.address}, ${fmtWhen(rec.started, true)}`, L, PAGE_H - 8, { size: 7, color: C.muted, max: W - 25 });
      doc.text(`Page ${i + 1} of ${n}`, R, PAGE_H - 8, { size: 7, color: C.muted, align: 'right' });
    }

    return doc.bytes();
  }

  // floodnet-fade-margin-report-<repeater>-<address>-<date>.pdf
  function fileName(rec) {
    const slug = String((rec.station && rec.station.name) || 'repeater').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'repeater';
    const d = new Date(rec.started);
    const day = Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}` : 'undated';
    return `floodnet-fade-margin-report-${slug}-${rec.address}-${day}.pdf`;
  }

  // ── 5. in the browser: the logo, and the download ──────────────────────────
  let logoP = null;
  function logo() {
    if (logoP) return logoP;
    logoP = new Promise(res => {
      if (typeof Image === 'undefined' || typeof document === 'undefined') { res(null); return; }
      const im = new Image();
      im.onload = () => {
        try {
          const h = 240, w = Math.round(h * im.naturalWidth / im.naturalHeight);
          const cv = Object.assign(document.createElement('canvas'), { width: w, height: h });
          const g = cv.getContext('2d');
          g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
          g.drawImage(im, 0, 0, w, h);
          cv.toBlob(b => (b ? b.arrayBuffer().then(buf => res({ bytes: new Uint8Array(buf), w, h }), () => res(null)) : res(null)), 'image/jpeg', 0.9);
        } catch (_) { res(null); }
      };
      im.onerror = () => res(null);
      im.src = 'assets/logo.webp';
    });
    return logoP;
  }

  async function download(rec, words) {
    const bytes = pdfBytes(rec, Date.now(), await logo(), words || (typeof AlertSend !== 'undefined' ? AlertSend.WORDS : {}));
    const name = typeof floodnetName === 'function' ? floodnetName(fileName(rec)) : fileName(rec);
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })), download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return name;
  }

  // ── 6. the records kept ────────────────────────────────────────────────────
  // key: the localStorage key, or none (kept in memory, for this visit).
  // Read afresh each time, so two panels on one page see the same list.
  function store(key) {
    let mem = [];
    const read = () => {
      if (!key) return mem;
      try { const v = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return mem; }
    };
    const write = list => {
      mem = list;
      if (!key) return;
      try { localStorage.setItem(key, JSON.stringify(list)); } catch (_) { /* fine: kept for this visit */ }
    };
    return {
      list: () => read().slice().sort((a, b) => b.started - a.started),
      get: id => read().find(r => r.id === id) || null,
      add(rec) { write([rec].concat(read().filter(r => r.id !== rec.id)).sort((a, b) => b.started - a.started).slice(0, MAX_KEPT)); },
      remove(id) { write(read().filter(r => r.id !== id)); },
      clear() { write([]); },
    };
  }

  // The fold of kept tests, for the panel. ns: the panel's global name.
  function historyHtml(list, ns) {
    const tone = { ok: 'txt-ok', warn: 'txt-warn', bad: 'txt-bad', muted: 'txt-muted' };
    const t = (s, m) => (typeof termHtml === 'function' ? termHtml(s, m) : esc(s));
    const rows = list.map(r => {
      const res = result(r);
      const one = (r.margins || []).find(m => m.w === 1);
      return `<tr><td>${esc(fmtWhen(r.started, true))}</td><td>${esc(r.station.name)}</td><td class="tdp-num">${Number(r.address)}</td>
        <td>${esc(marginText(one))}</td><td><span class="${tone[res.tone] || ''}">${esc(res.label)}</span></td>
        <td class="ats-rep-act"><button type="button" class="link-btn" onclick="${ns}.reportPdf('${escAttr(r.id)}')">⬇ PDF</button>
          <button type="button" class="link-btn" onclick="${ns}.reportForget('${escAttr(r.id)}')" aria-label="Forget the test at ${escAttr(fmtWhen(r.started, true))}">Forget</button></td></tr>`;
    }).join('');
    return `<details class="tdp-more ats-reports" data-tour="fade-reports"><summary>📄 ${t('Past fade margin tests', WORDS.kept)} (${list.length})</summary>
      ${list.length ? `<div class="table-wrap" role="region" tabindex="0" aria-label="Past fade margin tests"><table class="tdp-table atp-table">
        <caption class="sr-only">Fade margin tests kept on this device, newest first</caption>
        <thead><tr><th scope="col">Started</th><th scope="col">Repeater</th><th scope="col" class="tdp-num">Address</th><th scope="col">At 1 W</th>
          <th scope="col">${t('Result', WORDS.result)}</th><th scope="col"><span class="sr-only">Report</span></th></tr></thead>
        <tbody>${rows}</tbody></table></div>
        <p class="small txt-muted">Kept on this device, the newest ${MAX_KEPT}. <button type="button" class="link-btn" onclick="${ns}.reportForget('')">Forget them all</button></p>`
        : '<p class="small txt-muted">None yet: each fade margin test that finishes is kept here, so a PDF of it can be made later.</p>'}
    </details>`;
  }

  return { WORDS, MAX_KEPT, result, pdfBytes, fileName, download, store, historyHtml };
})();
if (typeof window !== 'undefined') window.FadeReport = FadeReport;
