// MegaNet — pdf-doc.js
//
//   PdfDoc   writes a PDF file — text, lines, boxes and dots on A4 pages —
//            with no library behind it (December 2026).
//
// After core.js, before the modules that write reports with it (alert2.js's
// Export PDF); nothing runs at load. index.html holds the order and the reasons.
//
// Why not print the page, the way the planners do (alert2-plan.js, print())?
// Because "Save as PDF" in a print dialog is a different set of clicks in every
// browser, gives a file named after the page title, and on a phone often is not
// offered at all; what is wanted here is a file that comes down like any other
// export, named floodnet-…, ready to attach to an email or leave on a server.
// Why not a library? A PDF of text and shapes is a few hundred lines of plain
// text, and a library from a CDN is one more thing the offline copy of the app
// (sw.js) would have to carry and one more host the page would have to trust.
//
// The PDF uses the two fonts every reader has built in, Helvetica and
// Helvetica-Bold, in the Windows ANSI encoding — so the text is real text, it
// can be searched and copied, and the file stays small. Characters outside that
// encoding are spelt out (→ becomes ->) or replaced with "?".
//
// Coordinates are points (1/72 inch) from the top-left corner of the page, the
// way a screen counts them; the writer turns them round for the PDF.
//
// Pictures go in as JPEG bytes (image()), which a PDF carries as they are —
// a canvas's toBlob('image/jpeg') is all it takes to make one.
//
// Exposes: create, width, wrap, fit, encode.
// Requires: nothing.

const PdfDoc = (function () {

  // Helvetica's character widths, in thousandths of the type size, for the
  // printable ASCII range (from the Adobe font metrics).
  const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
  const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
  // Windows ANSI's code points above 127 that are not Latin-1's own.
  const ANSI = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };
  const WIDE = { 0x85: 1000, 0x95: 350, 0x96: 556, 0x97: 1000, 0xB7: 278, 0xB0: 400, 0xD7: 584, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333 };
  const SPELL = { '→': '->', '←': '<-', '↔': '<->', '≥': '>=', '≤': '<=', '≈': '~', '−': '-', '✓': 'ok', '✗': 'x', '▸': '>', '▾': 'v', '⚠': '!', ' ': ' ', ' ': ' ', ' ': ' ' };

  // Text as the bytes the PDF will hold: one char code 0–255 per character.
  function encode(s) {
    let out = '';
    for (const ch of String(s == null ? '' : s)) {
      if (SPELL[ch] != null) { out += SPELL[ch]; continue; }
      const c = ch.codePointAt(0);
      if (c >= 32 && c < 127) out += ch;
      else if (ANSI[ch] != null) out += String.fromCharCode(ANSI[ch]);
      else if (c >= 160 && c <= 255) out += ch;
      else if (c === 9) out += ' ';
      else if (c >= 32) out += '?';
    }
    return out;
  }

  // How wide a line of text sets, in points.
  function width(s, size, bold) {
    const t = encode(s), w = bold ? W_BOLD : W_REG;
    let n = 0;
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      n += c >= 32 && c <= 126 ? w[c - 32] : (WIDE[c] || 556);
    }
    return n * (size || 10) / 1000;
  }

  // Cut to fit a width, with an ellipsis where something was cut.
  function fit(s, max, size, bold) {
    const t = String(s == null ? '' : s);
    if (width(t, size, bold) <= max) return t;
    let lo = 0, hi = t.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (width(t.slice(0, mid) + '…', size, bold) <= max) lo = mid; else hi = mid - 1;
    }
    return t.slice(0, lo).replace(/\s+$/, '') + '…';
  }

  // Broken into lines no wider than max, at spaces where it can be.
  function wrap(s, max, size, bold) {
    const lines = [];
    String(s == null ? '' : s).split('\n').forEach(para => {
      let line = '';
      para.split(/ +/).forEach(word => {
        const next = line ? line + ' ' + word : word;
        if (width(next, size, bold) <= max || !line) line = next;
        else { lines.push(line); line = word; }
        while (width(line, size, bold) > max && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && width(line.slice(0, cut), size, bold) > max) cut--;
          lines.push(line.slice(0, cut)); line = line.slice(cut);
        }
      });
      lines.push(line);
    });
    return lines;
  }

  // "#137a3b" or [r, g, b] (0–255) as the PDF's 0–1 triple.
  function rgb(c) {
    let v = c;
    if (typeof c === 'string') {
      const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c.trim());
      v = m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 0, 0];
    }
    return (v || [0, 0, 0]).map(x => (Math.max(0, Math.min(255, x)) / 255).toFixed(3)).join(' ');
  }
  const n2 = x => (Math.round(x * 100) / 100).toString();
  function pdfString(s) {
    const t = encode(s);
    let out = '(';
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      if (c === 40 || c === 41 || c === 92) out += '\\' + t[i];
      else if (c > 126) out += '\\' + c.toString(8).padStart(3, '0');
      else out += t[i];
    }
    return out + ')';
  }

  // A new document. landscape: A4 on its side, which is what a wide table wants.
  function create(opts) {
    const o = opts || {};
    const PW = o.landscape ? 842 : 595, PH = o.landscape ? 595 : 842;
    const pages = [], images = [];
    let cur = null;
    const Y = y => PH - y;

    const doc = {
      width: PW, height: PH,
      get pageCount() { return pages.length; },
      page() { cur = { ops: [] }; pages.push(cur); return doc; },
      // Go back to a page already made — for the footers, once the count is known.
      onPage(i) { cur = pages[i]; return doc; },
      text(x, y, s, st) {
        const t = st || {}, size = t.size || 9;
        let xx = x;
        if (t.align === 'right') xx = x - width(s, size, t.bold);
        else if (t.align === 'center') xx = x - width(s, size, t.bold) / 2;
        cur.ops.push('BT /' + (t.bold ? 'F2' : 'F1') + ' ' + n2(size) + ' Tf ' + rgb(t.color || [20, 24, 28]) + ' rg '
                   + n2(xx) + ' ' + n2(Y(y)) + ' Td ' + pdfString(s) + ' Tj ET');
        return doc;
      },
      line(x1, y1, x2, y2, st) {
        const t = st || {};
        cur.ops.push(rgb(t.color || [160, 160, 160]) + ' RG ' + n2(t.w || 0.5) + ' w '
                   + (t.dash ? '[' + t.dash.join(' ') + '] 0 d ' : '[] 0 d ')
                   + n2(x1) + ' ' + n2(Y(y1)) + ' m ' + n2(x2) + ' ' + n2(Y(y2)) + ' l S');
        return doc;
      },
      rect(x, y, w, h, st) {
        const t = st || {};
        const path = n2(x) + ' ' + n2(Y(y + h)) + ' ' + n2(w) + ' ' + n2(h) + ' re ';
        if (t.fill && t.stroke) cur.ops.push(rgb(t.fill) + ' rg ' + rgb(t.stroke) + ' RG ' + n2(t.w || 0.5) + ' w [] 0 d ' + path + 'B');
        else if (t.fill) cur.ops.push(rgb(t.fill) + ' rg ' + path + 'f');
        else cur.ops.push(rgb(t.stroke || [160, 160, 160]) + ' RG ' + n2(t.w || 0.5) + ' w [] 0 d ' + path + 'S');
        return doc;
      },
      circle(cx, cy, r, st) {
        const t = st || {}, k = 0.5523 * r, x = cx, y = Y(cy);
        const p = n2(x + r) + ' ' + n2(y) + ' m '
          + [[x + r, y + k, x + k, y + r, x, y + r], [x - k, y + r, x - r, y + k, x - r, y],
             [x - r, y - k, x - k, y - r, x, y - r], [x + k, y - r, x + r, y - k, x + r, y]]
            .map(c => c.map(n2).join(' ') + ' c').join(' ') + ' ';
        if (t.fill && t.stroke) cur.ops.push(rgb(t.fill) + ' rg ' + rgb(t.stroke) + ' RG ' + n2(t.w || 0.5) + ' w [] 0 d ' + p + 'B');
        else if (t.fill) cur.ops.push(rgb(t.fill) + ' rg ' + p + 'f');
        else cur.ops.push(rgb(t.stroke || [0, 0, 0]) + ' RG ' + n2(t.w || 0.5) + ' w [] 0 d ' + p + 'S');
        return doc;
      },
      // A JPEG, drawn into the box x, y, w, h (points). px and py are its size
      // in pixels, which the PDF needs to read it.
      image(x, y, w, h, jpeg, px, py) {
        let bin = '';
        for (let i = 0; i < jpeg.length; i += 8192) bin += String.fromCharCode.apply(null, jpeg.subarray(i, i + 8192));
        images.push({ bin, px, py });
        cur.ops.push('q ' + n2(w) + ' 0 0 ' + n2(h) + ' ' + n2(x) + ' ' + n2(Y(y + h)) + ' cm /Im' + images.length + ' Do Q');
        return doc;
      },
      // Everything drawn after this is cut to the box — a map's pins at its edge.
      clip(x, y, w, h) { cur.ops.push('q ' + n2(x) + ' ' + n2(Y(y + h)) + ' ' + n2(w) + ' ' + n2(h) + ' re W n'); return doc; },
      unclip() { cur.ops.push('Q'); return doc; },
      // The finished file, as bytes.
      bytes() {
        const objs = [];
        const add = s => { objs.push(s); return objs.length; };
        const catalog = add(null), pagesObj = add(null);
        const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
        const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
        const info = add('<< /Producer (Flood-Net) /Title ' + pdfString(o.title || 'Flood-Net report') + ' /CreationDate (D:'
          + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z) >>');
        const ims = images.map(im => add('<< /Type /XObject /Subtype /Image /Width ' + im.px + ' /Height ' + im.py
          + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.bin.length + ' >>\nstream\n' + im.bin + '\nendstream'));
        const xobj = ims.length ? ' /XObject << ' + ims.map((o, i) => '/Im' + (i + 1) + ' ' + o + ' 0 R').join(' ') + ' >>' : '';
        const kids = [];
        pages.forEach(pg => {
          const body = pg.ops.join('\n');
          const content = add('<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream');
          kids.push(add('<< /Type /Page /Parent ' + pagesObj + ' 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] '
            + '/Resources << /Font << /F1 ' + f1 + ' 0 R /F2 ' + f2 + ' 0 R >>' + xobj + ' >> /Contents ' + content + ' 0 R >>'));
        });
        objs[catalog - 1] = '<< /Type /Catalog /Pages ' + pagesObj + ' 0 R >>';
        objs[pagesObj - 1] = '<< /Type /Pages /Kids [' + kids.map(k => k + ' 0 R').join(' ') + '] /Count ' + kids.length + ' >>';
        let out = '%PDF-1.4\n%âãÏÓ\n';
        const offs = [];
        objs.forEach((s, i) => { offs.push(out.length); out += (i + 1) + ' 0 obj\n' + s + '\nendobj\n'; });
        const xref = out.length;
        out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n'
             + offs.map(x => String(x).padStart(10, '0') + ' 00000 n \n').join('')
             + 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + catalog + ' 0 R /Info ' + info + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
        const u8 = new Uint8Array(out.length);
        for (let i = 0; i < out.length; i++) u8[i] = out.charCodeAt(i) & 0xff;
        return u8;
      },
    };
    return doc;
  }

  return { create, width, wrap, fit, encode };
})();
