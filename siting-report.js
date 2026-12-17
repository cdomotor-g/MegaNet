// MegaNet — siting-report.js
//
// SitingReport — 📐 a flood station siting screen as a PDF, from the station
// card's "Siting report" pill. It asks Flood-Net's own public API for the
// station's siting screen (GET /api/v1/stations/{id}/siting, worker/siting.js:
// the State's FloodCheck 1% AEP depth band at the pin and around it, the flood
// studies whose footprints hold the pin, the nearest State stream gauges and
// the ground height off Elvis), adds three small maps of the ground around the
// pin, and lays it all out as a technical note in the shape of a hand-made
// siting assessment: a title, three figures, the basis, the design checks, the
// flood studies, what was not searched, and an appendix of maps and the
// station's own flood levels.
//
// ── What it says, and what it will not ───────────────────────────────────────
// Everything regional is marked screening only, on every page. A depth band is
// a basin-scale model read on its own grid, never a depth at the pin, and a
// gauge height is a height on that gauge, never a depth at the pin: the report
// says both where it prints either. It is for a field inspection, not for
// installation approval. Nothing private is in it: the API leaves out the
// study catalogue's contact names, phones and emails.
//
// ── The maps ─────────────────────────────────────────────────────────────────
// Drawn in the browser from the State's open, keyless image services, the
// same ones the digital twin uses: A1 the State's latest aerial imagery, A2
// the State's elevation model (QldDem) shaded by height, A3 FloodCheck's 1% AEP
// depth over the imagery with the service's own legend. Each is optional: one
// the service does not give (or will not let a canvas read) is drawn as a
// ruled box saying so, and the rest of the report is made anyway.
//
// The pure parts (pdfBytes, fileName, title) take plain values, for
// test/siting.mjs.
//
// Exposes: SitingReport.
// Requires at call time: pdf-doc.js (PdfDoc), core.js (floodnetName,
// dbProxyAvailable), digital-twin.js (DigitalTwin._readTiffF32, for A2; without
// it A2 is left out), app.js (state, for the station's record).

const SitingReport = (function () {
  const API_ORIGIN = 'https://floodwarning.net';
  const QLD_HOST = 'https://spatial-img.information.qld.gov.au/arcgis/rest/services';
  const IMG = `${QLD_HOST}/Basemaps/LatestStateProgram_AllUsers/ImageServer/exportImage`;
  const DEM = `${QLD_HOST}/Elevation/QldDem/ImageServer/exportImage`;
  const DEPTH = `${QLD_HOST}/FloodCheck/BasinOnePercentAEP/MapServer`;
  const HALF_M = 500;          // each map is 1 km a side, the pin in the middle
  const PX = 640;              // and drawn this many pixels a side

  const WORDS = {
    report: 'A flood station siting screen for this station as a PDF: the State\'s FloodCheck 1% AEP depth band at the pin, the flood studies that cover it, the nearest State stream gauges, the ground height and three small maps. Screening only: it is for a field inspection, not for installation approval.',
    screening: 'Screening only means the figures come from regional, basin-scale models and catalogues read at a point. They show where to look on site; they are not a survey, a design level or a depth at the pin.',
    band: 'The depth band is one of FloodCheck\'s five classes of water depth in a 1% AEP flood (a flood with a 1 in 100 chance of being reached or passed in any year), read off the State\'s regional model on its own grid, often 30 to 100 m.',
  };

  // ── 1. the page, in mm, on PdfDoc (pdf-doc.js) ─────────────────────────────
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
      text(s, x, y, o) {
        o = o || {};
        const size = o.size || 9;
        let t = clean(s);
        if (o.max) t = PdfDoc.fit(t, o.max * PT, size, o.bold);
        pdf.text(x * PT, y * PT, t, { size, bold: !!o.bold, color: o.color || '#1a1a1a', align: o.align });
      },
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

  const C = { ink: '#1a1a1a', muted: '#5f6368', rule: '#c9ced6', head: '#eef2f7', accent: '#0b5cab',
              ok: '#107c10', warn: '#9e5e00', bad: '#c7401a',
              okBg: '#e3f2e3', warnBg: '#fbefd9', badBg: '#f9e1da', mutedBg: '#eceff1' };
  const pad2 = n => String(n).padStart(2, '0');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDay(t) {
    const d = new Date(t);
    return Number.isFinite(d.getTime()) ? `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}` : '';
  }
  function fmtWhen(t) {
    const d = new Date(t);
    if (!Number.isFinite(d.getTime())) return '';
    const off = -d.getTimezoneOffset();
    return `${fmtDay(t)}, ${pad2(d.getHours())}:${pad2(d.getMinutes())} UTC${off >= 0 ? '+' : '-'}${pad2(Math.floor(Math.abs(off) / 60))}:${pad2(Math.abs(off) % 60)}`;
  }
  const ok = part => !!part && part.status === 'ok';
  const why = part => (part ? (part.detail || part.summary || part.status || 'not read') : 'not read');
  const km = m => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
  const fix = (v, n) => (v == null || !Number.isFinite(Number(v)) ? '' : Number(v).toFixed(n));

  // "531036 - Bilwon Alert Flood Siting Assessment", or a point's.
  function title(rep) {
    const name = rep.name || (rep.query ? `${fix(rep.query.lat, 5)}, ${fix(rep.query.lon, 5)}` : 'the point');
    return `${rep.station_number ? `${rep.station_number} - ` : ''}${name} Flood Siting Assessment`;
  }

  // The three figures on the first page.
  function tiles(rep) {
    const depth = rep.flood_depth_band, ground = rep.ground, studies = rep.flood_studies;
    const t = [];
    if (ok(depth)) {
      const p = depth.at_pin || {}, m = depth.model || {};
      t.push({ head: '1% AEP depth band at the pin', tone: p.class ? (p.class >= 4 ? 'bad' : 'warn') : 'muted',
        value: p.class ? p.band : p.mapped ? 'Outside the modelled extent' : 'No model here',
        sub: p.class ? `class ${p.class} of ${p.classes_in_scale}${m.grid_m ? ` on a ${m.grid_m} m grid` : ''}, screening only` : 'FloodCheck, regional model, screening only' });
    } else t.push({ head: '1% AEP depth band at the pin', tone: 'muted', value: 'Not available', sub: why(depth) });
    if (ok(ground)) {
      t.push({ head: 'Ground at the pin', tone: 'accent', value: `${fix(ground.height_m_ahd, 2)} m AHD`,
        sub: `${ground.resolution ? `${ground.resolution} elevation model` : 'elevation model'}, Elvis; not a survey` });
    } else t.push({ head: 'Ground at the pin', tone: 'muted', value: 'Not available', sub: why(ground) });
    const list = ok(studies) ? studies.studies || [] : [];
    const best = list.find(s => s.pin_inside_footprint) || list[0];
    if (best) {
      t.push({ head: 'Best flood study found', tone: best.pin_inside_footprint ? 'ok' : 'warn', value: best.name || 'Unnamed study',
        sub: `${best.pin_inside_footprint ? 'pin inside its footprint' : 'nearby; pin outside it'}, ${best.level}${best.finished ? `, ${best.finished.slice(0, 4)}` : ''}` });
    } else t.push({ head: 'Best flood study found', tone: 'muted', value: ok(studies) ? 'None near the pin' : 'Not available', sub: ok(studies) ? 'in the State\'s catalogue' : why(studies) });
    return t;
  }

  const DESIGN_CHECKS = [
    'Retain for field inspection, not installation approval.',
    'Survey the gauge zero, the footing, the instrument mount and the access on one common datum (AHD) before anything is set.',
    'Set the mount and the electronics above the highest flood the station must report through, from a design level or a survey, not from this depth band.',
    'Check for debris load, scour of the bank and the footing, and loss of access in flood.',
    'Flood classes and recorded peaks are heights on that gauge, not depths at the pin, and not water levels at the pin.',
  ];

  // rep: the API's siting answer. now: ms. imgs: { logo, imagery, ground, depth }
  // — each { bytes, w, h } (a JPEG) or null; ground may carry min_m and max_m,
  // depth a legend [{ label, rgb }] drawn on the page beside it.
  function pdfBytes(rep, now, imgs) {
    imgs = imgs || {};
    const made = Number.isFinite(now) ? now : Date.now();
    const head = title(rep);
    const doc = sheet(`Flood-Net: ${head} (screening only)`).add();
    const L = 15, R = PAGE_W - 15, W = R - L, BOTTOM = PAGE_H - 18;
    let y = 12;

    const newPage = () => {
      doc.add();
      doc.text('TECHNICAL NOTE · SCREENING ONLY', L, 12, { size: 8, bold: true, color: C.accent });
      doc.text(head, R, 12, { size: 8, color: C.muted, align: 'right', max: W - 60 });
      doc.line(L, 14.5, R, 14.5, { stroke: C.rule });
      y = 21;
    };
    const room = h => { if (y + h > BOTTOM) newPage(); };
    const heading = (s, need) => { room(12 + (need || 18)); y += 3; doc.text(s, L, y + 4, { size: 11.5, bold: true, color: C.accent }); y += 6.5; doc.line(L, y, R, y, { stroke: C.rule }); y += 4.5; };
    const bullet = (s, o) => { o = o || {}; room(5 + doc.lines(s, W - 5, 8.5) * 3.8); doc.text(o.mark || '•', L + 0.5, y + 3, { size: 9, color: o.color || C.ink }); y = doc.para(s, L + 5, y + 3, W - 5, { size: 8.5, lead: 3.8, color: o.color }) + 1.2; };
    const small = (s, o) => { o = o || {}; room(4 + doc.lines(s, W, 7.5) * 3.3); y = doc.para(s, L, y + 2.5, W, { size: 7.5, lead: 3.3, color: o.color || C.muted }) + 0.8; };

    function table(cols, rows, o) {
      o = o || {};
      const rh = 5.6, size = 8;
      const headRow = () => {
        doc.rect(L, y, W, rh + 0.6, { fill: C.head });
        let x = L;
        cols.forEach(c => { doc.text(c.h, c.align === 'right' ? x + c.w - 1.5 : x + 1.5, y + 4, { size, bold: true, align: c.align === 'right' ? 'right' : 'left', max: c.w - 3 }); x += c.w; });
        y += rh + 0.6;
      };
      room(rh * 2 + 2);
      headRow();
      rows.forEach((row, ri) => {
        if (y + rh > BOTTOM) { newPage(); headRow(); }
        if (ri % 2) doc.rect(L, y, W, rh, { fill: '#f7f9fb' });
        let x = L;
        row.forEach((cell, ci) => {
          const c = cols[ci];
          const tone = c.tone ? c.tone(ri) : null;
          doc.text(cell, c.align === 'right' ? x + c.w - 1.5 : x + 1.5, y + 3.9, { size, bold: !!c.bold, color: tone ? C[tone] : C.ink, align: c.align === 'right' ? 'right' : 'left', max: c.w - 3 });
          x += c.w;
        });
        y += rh;
      });
      doc.line(L, y, R, y, { stroke: C.rule });
      y += 3;
    }

    // ── the head of the first page
    doc.text('TECHNICAL NOTE', L, y, { size: 8.5, bold: true, color: C.accent });
    doc.text(fmtDay(made), R, y, { size: 8.5, color: C.muted, align: 'right' });
    y += 4;
    if (imgs.logo) doc.image(L, y, 14 * imgs.logo.w / imgs.logo.h, 14, imgs.logo);
    const tx = imgs.logo ? L + 14 * imgs.logo.w / imgs.logo.h + 4 : L;
    const tl = PdfDoc.wrap(clean(head), (R - tx) * PT, 16, true).slice(0, 2);
    tl.forEach((ln, i) => doc.text(ln, tx, y + 6 + i * 6.5, { size: 16, bold: true }));
    y += 6 + (tl.length - 1) * 6.5;
    const q = rep.position || rep.query || rep.near || {};
    doc.text(`Flood-Net · floodwarning.net · ${fix(q.lat, 5)}, ${fix(q.lon, 5)} (GDA2020)${rep.proposed ? ' · proposed station' : ''}`, tx, y + 5.5, { size: 8.5, color: C.muted, max: R - tx });
    y = Math.max(y + 9, imgs.logo ? 32 : 0);
    doc.line(L, y, R, y, { stroke: C.accent, lw: 0.8 });
    y += 4;

    // ── screening only, said first
    const caution = rep.caution || 'Screening only. Keep this for a field inspection, not for installation approval.';
    const cl = doc.lines(caution, W - 10, 8.5);
    doc.rect(L, y, W, 5 + cl * 3.8, { fill: C.warnBg });
    doc.rect(L, y, 1.8, 5 + cl * 3.8, { fill: C.warn });
    doc.para(caution, L + 5, y + 4.2, W - 10, { size: 8.5, lead: 3.8, color: C.ink });
    y += 5 + cl * 3.8 + 4;

    y = doc.para(`This note screens ${rep.name ? `the site of ${rep.name}${rep.station_number ? ` (station ${rep.station_number})` : ''}` : 'a point'} for a flood warning station against the regional flood information the State of Queensland publishes openly: FloodCheck's 1% AEP flood depth and its flood study catalogue, the State's stream gauges, and the national elevation service. It was made by Flood-Net on ${fmtWhen(made)} from what those services answered then. Survey and inspect before relying on any figure in it.`, L, y + 1, W, { size: 8.8, lead: 4 }) + 2;

    // ── the three figures
    const T = tiles(rep), gap = 3, tw = (W - gap * 2) / 3, th = 27;
    room(th + 4);
    T.forEach((t, i) => {
      const x = L + i * (tw + gap);
      doc.rect(x, y, tw, th, { fill: C.mutedBg });
      doc.rect(x, y, tw, 1.4, { fill: C[t.tone] || C.muted });
      doc.text(t.head.toUpperCase(), x + 3, y + 6.5, { size: 6.8, bold: true, color: C.muted, max: tw - 6 });
      const vl = PdfDoc.wrap(clean(t.value), (tw - 6) * PT, 12, true).slice(0, 2);
      vl.forEach((ln, j) => doc.text(ln, x + 3, y + 13 + j * 5, { size: 12, bold: true, color: C[t.tone] || C.ink, max: tw - 6 }));
      doc.para(t.sub, x + 3, y + 13 + vl.length * 5 + 0.5, tw - 6, { size: 7.2, lead: 3.1, color: C.muted });
    });
    y += th + 3;

    // ── the basis
    heading('Basis');
    const depth = rep.flood_depth_band;
    if (ok(depth)) {
      bullet(`${depth.summary} Screening only.`);
      const n = depth.neighbourhood || {};
      if (n.points_read) {
        bullet(`Around the pin, ${n.points_in_modelled_flood} of ${n.points_read} points ${n.ring_m} m away fall in the modelled 1% AEP flood${n.lowest_band ? `, from ${n.lowest_band}${n.highest_band && n.highest_band !== n.lowest_band ? ` to ${n.highest_band}` : ''}` : ''}. A site a few tens of metres off may sit in a different band.`);
      }
      const m = depth.model || {};
      if (m.study || m.basin) bullet(`Model: ${[m.study, m.basin ? `${m.basin} basin${m.basin_status ? ` (${m.basin_status})` : ''}` : null, m.grid_m ? `${m.grid_m} m grid` : null, m.basin_gauge ? `reference gauge ${m.basin_gauge}` : null].filter(Boolean).join(', ')}.`);
    } else bullet(`FloodCheck's 1% AEP depth: ${why(depth)}`, { color: C.muted });
    if (ok(rep.ground)) bullet(`${rep.ground.summary} ${rep.ground.caution}`);
    else bullet(`Ground height: ${why(rep.ground)}`, { color: C.muted });
    if (rep.position && rep.position.elevation_ahd_m != null) bullet(`Flood-Net's register gives the station ${fix(rep.position.elevation_ahd_m, 2)} m AHD${rep.position.elevation_source ? ` (${rep.position.elevation_source})` : ''}.`);
    if (rep.position && rep.position.note) bullet(rep.position.note);

    // ── the design checks
    heading('Design checks');
    DESIGN_CHECKS.forEach(s => bullet(s, { mark: '[ ]' }));

    // ── the flood studies
    heading('Flood studies', 30);
    const st = rep.flood_studies;
    if (ok(st)) {
      y = doc.para(st.summary, L, y + 1, W, { size: 8.8, lead: 4 }) + 1.5;
      const list = st.studies || [];
      if (list.length) {
        table([{ h: 'Study', w: 74, bold: true }, { h: 'Level', w: 18 }, { h: 'Finished', w: 18 }, { h: 'Pin inside', w: 20, tone: i => (list[i].pin_inside_footprint ? 'ok' : null) },
          { h: 'Design (AEP) outputs', w: 34 }, { h: 'Documents', w: W - 164, align: 'right' }],
        list.map(s => [s.name || 'Unnamed', s.level || '', s.finished ? s.finished.slice(0, 7) : '', s.pin_inside_footprint ? 'yes' : 'no, nearby',
          s.design_events ? 'named' : 'not named', String((s.documents || []).length)]));
        list.filter(s => (s.documents || []).length || s.study_url).slice(0, 4).forEach(s => {
          room(10);
          doc.text(s.name || 'Unnamed study', L, y + 3, { size: 8.5, bold: true, max: W });
          y += 4;
          if (s.study_url) small(`Study page: ${s.study_url}`, { color: C.accent });
          (s.documents || []).slice(0, 8).forEach(dc => small(`${dc.title || dc.type || 'Document'}: ${dc.url || 'no address given'}`, { color: dc.url ? C.accent : C.muted }));
          if ((s.documents || []).length > 8) small(`and ${s.documents.length - 8} more in FloodCheck.`);
        });
      }
      (st.notes || []).forEach(n => small(n));
    } else bullet(`The flood study catalogue: ${why(st)}`, { color: C.muted });

    // ── the gauges
    heading('Nearest State stream gauges');
    const g = rep.state_gauges;
    if (ok(g) && (g.gauges || []).length) {
      table([{ h: 'Gauge', w: 26, bold: true }, { h: 'Name', w: 86 }, { h: 'Basin', w: 30 }, { h: 'Distance', w: 20, align: 'right' }, { h: 'Toward', w: W - 162 }],
        g.gauges.map(x => [x.id, x.name || '', x.basin || '', km(x.distance_m), x.direction || '']));
      small(g.caution || 'A gauge\'s heights are metres on its own gauge, not depths at the pin.');
    } else bullet(ok(g) ? g.summary : `The State's gauges: ${why(g)}`, { color: C.muted });

    // ── what was not searched
    heading('Not searched');
    (rep.not_searched || []).forEach(s => bullet(s, { color: C.muted }));
    ['flood_depth_band', 'flood_studies', 'state_gauges', 'ground'].forEach(k => {
      const p = rep[k];
      if (p && p.status === 'unavailable') bullet(`${({ flood_depth_band: 'FloodCheck\'s depth', flood_studies: 'The flood study catalogue', state_gauges: 'The State\'s gauges', ground: 'Elvis' })[k]} did not answer: ${p.detail}`, { color: C.bad });
    });

    // ── appendix A: the maps
    newPage();
    doc.text('Appendix A: Maps and records', L, y + 3, { size: 13, bold: true, color: C.accent });
    y += 7;
    y = doc.para(`Each map is about ${(HALF_M * 2 / 1000).toFixed(0)} km a side, north up, with the pin in the middle. Screening only: the imagery's date, the elevation model's grid and FloodCheck's grid all differ, and none is a survey.`, L, y + 1, W, { size: 8.5, lead: 3.8, color: C.muted }) + 2;
    const pw = (W - 6) / 2;
    const panel = (x, py, code, cap, img, sub) => {
      doc.text(`${code}  ${cap}`, x, py + 3, { size: 9, bold: true, max: pw });
      const by = py + 5;
      if (img && img.bytes) doc.image(x, by, pw, pw, img);
      else {
        doc.rect(x, by, pw, pw, { fill: C.mutedBg, stroke: C.rule });
        doc.text('Map not available', x + pw / 2, by + pw / 2, { size: 9, color: C.muted, align: 'center' });
        doc.para(sub && sub.why ? sub.why : 'The service did not give a picture just now.', x + 6, by + pw / 2 + 5, pw - 12, { size: 7.2, lead: 3.1, color: C.muted });
      }
      doc.rect(x, by, pw, pw, { stroke: C.rule, lw: 0.3 });
      let yy = by + pw + 3.5;
      if (sub && sub.text) yy = doc.para(sub.text, x, yy, pw, { size: 7.2, lead: 3.1, color: C.muted });
      return yy;
    };
    const imagery = imgs.imagery, ground = imgs.ground, dimg = imgs.depth;
    let y1 = panel(L, y, 'A1', 'Aerial imagery', imagery, { text: 'Queensland Government latest State imagery program (aerial photography, satellite where none was flown). Pin: the register position.', why: imagery && imagery.why });
    const y2 = panel(L + pw + 6, y, 'A2', 'Ground height', ground && ground.bytes ? ground : null,
      { text: ground && ground.bytes ? `Queensland elevation model (LiDAR where flown, else SRTM), shaded from ${fix(ground.min_m, 1)} m (dark blue) to ${fix(ground.max_m, 1)} m AHD (tan). Not a survey.` : 'Queensland elevation model (LiDAR where flown, else SRTM), m AHD.', why: ground && ground.why });
    y = Math.max(y1, y2) + 4;
    room(pw + 30);
    const y3 = panel(L, y, 'A3', 'FloodCheck 1% AEP depth (screening only)', dimg && dimg.bytes ? dimg : null,
      { text: 'State of Queensland FloodCheck, regional 1% AEP flood depth (basins study), over the imagery. Screening only: a regional model on its own grid, not a depth at the pin.', why: dimg && dimg.why });
    // A3's legend, beside it
    const lx = L + pw + 6;
    let ly = y + 8;
    doc.text('A3 depth classes (1% AEP)', lx, ly, { size: 8.5, bold: true });
    ly += 4;
    const legend = (dimg && dimg.legend && dimg.legend.length ? dimg.legend : (ok(depth) ? depth.legend || [] : []).map(b => ({ label: `Class ${b.class}: ${b.band}` })));
    legend.forEach(e => {
      if (e.rgb) doc.rect(lx, ly - 2.8, 5, 3.6, { fill: e.rgb, stroke: C.rule });
      doc.text(e.label, lx + (e.rgb ? 7 : 0), ly, { size: 8, max: pw - 8 });
      ly += 5;
    });
    if (ok(depth) && depth.at_pin && depth.at_pin.class) ly = doc.para(`At the pin: class ${depth.at_pin.class}, ${depth.at_pin.band}.`, lx, ly + 2, pw, { size: 8, bold: true }) + 1;
    ly = doc.para(WORDS.band, lx, ly + 2, pw, { size: 7.5, lead: 3.3, color: C.muted });
    y = Math.max(y3, ly) + 4;

    // ── A4: the station's own flood levels
    const fl = rep.station_flood_levels;
    if (fl) {
      heading('A4  The station\'s flood levels and recorded peaks', 30);
      const fc = fl.flood_classes;
      if (ok(fc) && fc.current) {
        const c = fc.current;
        table([{ h: 'Flood class (m on the gauge)', w: 70, bold: true }, { h: 'Height on the gauge', w: 40, align: 'right' }, { h: 'In AHD', w: W - 110, align: 'right' }],
          [['First report', 'first_report_m', 'first_report'], ['Minor', 'minor_m', 'minor'], ['Moderate', 'moderate_m', 'moderate'], ['Major', 'major_m', 'major']]
            .filter(([, k]) => c[k] != null)
            .map(([lbl, k, a]) => [lbl, `${fix(c[k], 2)} m`, fc.current_m_ahd && fc.current_m_ahd[a] != null ? `${fix(fc.current_m_ahd[a], 2)} m AHD` : 'gauge zero not in AHD']));
        if (c.as_at) small(`Bureau station lists, as at ${String(c.as_at).slice(0, 10)}.`);
      } else small(`Flood classes: ${why(fc)}`);
      const lad = fl.ladder_m_ahd;
      if (ok(lad) && (lad.levels || []).length) {
        table([{ h: 'Level (m AHD)', w: 80, bold: true }, { h: 'm AHD', w: 30, align: 'right' }, { h: 'From', w: W - 110 }],
          lad.levels.map(r => [r.level, fix(r.m_ahd, 2), r.source || '']));
        if (lad.note) small(lad.note);
      }
      const pk = fl.flood_peaks;
      if (ok(pk) && (pk.peaks || []).length) {
        table([{ h: 'Recorded flood peak', w: 50, bold: true }, { h: 'Height on the gauge', w: 50, align: 'right' }, { h: 'Level, where in AHD', w: W - 100, align: 'right' }],
          pk.peaks.map(p => [p.date || '', p.height_m != null ? `${fix(p.height_m, 2)} m` : '', p.level_m_ahd != null ? `${fix(p.level_m_ahd, 2)} m AHD` : '']));
        small(`Gauge heights refer to the named series${pk.from_gauge ? ` (${pk.from_gauge})` : ''}. They are not flood depths or water levels in AHD at the assessment point.`, { color: C.warn });
      } else small(`Flood peaks: ${why(pk)}`);
      small(fl.caution);
    }

    // ── sources
    heading('Sources');
    [['flood_depth_band', 'FloodCheck depth'], ['flood_studies', 'Flood studies'], ['state_gauges', 'Stream gauges'], ['ground', 'Ground height']].forEach(([k, lbl]) => {
      const s = rep[k] && rep[k].source;
      if (s) small(`${lbl}: ${s.by}. ${s.page || s.service}${s.terms ? ` Terms: ${s.terms}` : ''}`, { color: C.ink });
    });
    small('Maps A1 to A3: Queensland Government spatial image services (imagery, QldDem elevation, FloodCheck), read when this note was made.');
    if (rep.disclaimer) small(rep.disclaimer);

    // ── the foot of every page
    const n = doc.count();
    for (let i = 0; i < n; i++) {
      doc.use(i);
      doc.line(L, PAGE_H - 12, R, PAGE_H - 12, { stroke: C.rule });
      doc.text(`Flood-Net · floodwarning.net · ${head} · screening only, for field inspection, not installation approval`, L, PAGE_H - 8, { size: 6.8, color: C.muted, max: W - 22 });
      doc.text(`Page ${i + 1} of ${n}`, R, PAGE_H - 8, { size: 7, color: C.muted, align: 'right' });
    }
    return doc.bytes();
  }

  // floodnet-siting-report-<station>-<date>.pdf
  function fileName(rep, now) {
    const base = rep.station_number ? `${rep.station_number} ${rep.name || ''}` : (rep.name || (rep.query ? `${fix(rep.query.lat, 4)} ${fix(rep.query.lon, 4)}` : 'point'));
    const slug = String(base).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'point';
    const d = new Date(Number.isFinite(now) ? now : Date.now());
    return `floodnet-siting-report-${slug}-${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}.pdf`;
  }

  // ── 2. in the browser: the maps ────────────────────────────────────────────
  // The box around the pin, in degrees.
  function boxAround(lat, lon) {
    const dLat = HALF_M / 111320, dLon = HALF_M / (111320 * Math.cos(lat * Math.PI / 180));
    return { west: lon - dLon, south: lat - dLat, east: lon + dLon, north: lat + dLat };
  }
  const bb = b => [b.west, b.south, b.east, b.north].map(v => v.toFixed(7)).join(',');
  const imgUrl = (b, px) => `${IMG}?bbox=${bb(b)}&bboxSR=4326&imageSR=4326&size=${px},${px}&adjustAspectRatio=false&format=jpg&f=image`;
  const demUrl = (b, px) => `${DEM}?bbox=${bb(b)}&bboxSR=4326&imageSR=4326&size=${px},${px}&adjustAspectRatio=false&format=tiff&pixelType=F32&noData=-9999&interpolation=RSP_BilinearInterpolation&f=image`;
  const depthUrl = (b, px) => `${DEPTH}/export?bbox=${bb(b)}&bboxSR=4326&imageSR=4326&size=${px},${px}&format=png32&transparent=true&layers=show:0&f=image`;

  function withTimeout(p, ms) {
    return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('it took too long')), ms))]);
  }
  function loadImage(url) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('the service did not give a picture'));
      im.src = url;
    });
  }
  function canvas(px) {
    const cv = document.createElement('canvas');
    cv.width = px; cv.height = px;
    return cv;
  }
  function toJpeg(cv) {
    return new Promise((res, rej) => {
      try {
        cv.toBlob(b => (b ? b.arrayBuffer().then(buf => res({ bytes: new Uint8Array(buf), w: cv.width, h: cv.height }), rej) : rej(new Error('no picture'))), 'image/jpeg', 0.86);
      } catch (e) { rej(new Error('the browser would not let the picture be read')); }
    });
  }
  // The pin, and a 100 m scale bar.
  function marks(g, px) {
    const c = px / 2, r = px * 0.018;
    g.lineWidth = Math.max(2, px / 220);
    g.strokeStyle = '#ffffff'; g.fillStyle = '#d81b60';
    g.beginPath(); g.arc(c, c, r, 0, Math.PI * 2); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(c - r * 2.4, c); g.lineTo(c - r * 1.3, c); g.moveTo(c + r * 1.3, c); g.lineTo(c + r * 2.4, c);
    g.moveTo(c, c - r * 2.4); g.lineTo(c, c - r * 1.3); g.moveTo(c, c + r * 1.3); g.lineTo(c, c + r * 2.4); g.stroke();
    const bar = px * 100 / (HALF_M * 2), x0 = px * 0.06, y0 = px * 0.93;
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(x0 - 6, y0 - px * 0.045, bar + 12, px * 0.06);
    g.fillStyle = '#1a1a1a'; g.fillRect(x0, y0, bar, Math.max(3, px / 160));
    g.font = `${Math.round(px * 0.03)}px sans-serif`; g.fillText('100 m', x0, y0 - px * 0.012);
    g.fillText('N ↑', px * 0.9, px * 0.07);
  }

  async function imageryPanel(b) {
    const im = await withTimeout(loadImage(imgUrl(b, PX)), 20000);
    const cv = canvas(PX), g = cv.getContext('2d');
    g.drawImage(im, 0, 0, PX, PX);
    marks(g, PX);
    return { cv, jpeg: await toJpeg(cv), im };
  }

  // Height to colour: low blue-green, high tan, lit from the north-west.
  function ramp(t) {
    const stops = [[0, [24, 64, 120]], [0.25, [52, 140, 150]], [0.5, [120, 180, 100]], [0.75, [215, 200, 120]], [1, [190, 150, 105]]];
    for (let i = 1; i < stops.length; i++) {
      if (t <= stops[i][0]) {
        const [a, ca] = stops[i - 1], [z, cz] = stops[i], f = (t - a) / (z - a || 1);
        return ca.map((v, k) => v + (cz[k] - v) * f);
      }
    }
    return stops[stops.length - 1][1];
  }
  async function groundPanel(b) {
    const read = typeof DigitalTwin !== 'undefined' && DigitalTwin._readTiffF32;
    if (!read) throw new Error('the elevation reader is not loaded');
    const n = 200;
    const r = await withTimeout(fetch(demUrl(b, n)), 20000);
    if (!r.ok) throw new Error(`the elevation service answered ${r.status}`);
    const t = read(await r.arrayBuffer());
    const vals = Array.from(t.data).filter(v => Number.isFinite(v) && v > -1000);
    if (!vals.length) throw new Error('the elevation model has no heights here');
    let min = Infinity, max = -Infinity;
    for (const v of vals) { if (v < min) min = v; if (v > max) max = v; }
    const span = Math.max(1, max - min), cellM = (HALF_M * 2) / t.W;
    const small = canvas(t.W);
    small.height = t.H;
    const g0 = small.getContext('2d'), id = g0.createImageData(t.W, t.H);
    const at = (x, y) => { const v = t.data[Math.min(t.H - 1, Math.max(0, y)) * t.W + Math.min(t.W - 1, Math.max(0, x))]; return v > -1000 ? v : min; };
    for (let y = 0; y < t.H; y++) {
      for (let x = 0; x < t.W; x++) {
        const v = at(x, y);
        const c = ramp((v - min) / span);
        const dzdx = (at(x + 1, y) - at(x - 1, y)) / (2 * cellM), dzdy = (at(x, y + 1) - at(x, y - 1)) / (2 * cellM);
        const shade = Math.max(0.55, Math.min(1.25, 1 + (-dzdx - dzdy) * 0.9));
        const k = (y * t.W + x) * 4;
        id.data[k] = Math.min(255, c[0] * shade); id.data[k + 1] = Math.min(255, c[1] * shade); id.data[k + 2] = Math.min(255, c[2] * shade); id.data[k + 3] = 255;
      }
    }
    g0.putImageData(id, 0, 0);
    const cv = canvas(PX), g = cv.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.drawImage(small, 0, 0, PX, PX);
    marks(g, PX);
    const j = await toJpeg(cv);
    return { ...j, min_m: min, max_m: max };
  }

  // The service's own legend, as [{ label, rgb }] (rgb the swatch's middle).
  async function depthLegend() {
    const r = await withTimeout(fetch(`${DEPTH}/legend?f=json`), 15000);
    if (!r.ok) return [];
    const j = await r.json();
    const layer = (j.layers || []).find(l => l.layerId === 0) || (j.layers || [])[0];
    if (!layer) return [];
    const out = [];
    for (const e of (layer.legend || []).slice(0, 8)) {
      let rgb = null;
      try {
        const im = await loadImage(`data:${e.contentType || 'image/png'};base64,${e.imageData}`);
        const cv = canvas(im.width || 20), g = cv.getContext('2d');
        cv.height = im.height || 20;
        g.drawImage(im, 0, 0);
        const p = g.getImageData(Math.floor(cv.width / 2), Math.floor(cv.height / 2), 1, 1).data;
        if (p[3] > 0) rgb = `#${[p[0], p[1], p[2]].map(v => v.toString(16).padStart(2, '0')).join('')}`;
      } catch (_) { /* a swatch it cannot read: label only */ }
      out.push({ label: String(e.label || '').trim() || 'Depth class', rgb });
    }
    return out;
  }

  async function depthPanel(b, base) {
    const ov = await withTimeout(loadImage(depthUrl(b, PX)), 20000);
    const cv = canvas(PX), g = cv.getContext('2d');
    if (base) { g.drawImage(base, 0, 0, PX, PX); g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(0, 0, PX, PX); }
    else { g.fillStyle = '#f3f4f6'; g.fillRect(0, 0, PX, PX); }
    g.globalAlpha = 0.85; g.drawImage(ov, 0, 0, PX, PX); g.globalAlpha = 1;
    marks(g, PX);
    const j = await toJpeg(cv);
    let legend = [];
    try { legend = await depthLegend(); } catch (_) { legend = []; }
    return { ...j, legend };
  }

  async function maps(lat, lon) {
    const b = boxAround(lat, lon);
    const reason = e => ({ why: `Not drawn: ${(e && e.message) || 'the service did not answer'}.` });
    const img = await imageryPanel(b).catch(e => ({ fail: reason(e) }));
    const [ground, depth] = await Promise.all([
      groundPanel(b).catch(reason),
      depthPanel(b, img.im).catch(reason),
    ]);
    return { imagery: img.jpeg || img.fail, ground, depth };
  }

  // ── 3. the logo and the download ───────────────────────────────────────────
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

  function origin() {
    return typeof dbProxyAvailable === 'function' && dbProxyAvailable() ? '' : API_ORIGIN;
  }
  const say = s => { const el = typeof document !== 'undefined' && document.getElementById('app-status'); if (el) el.textContent = s; };

  // The pill's press: id is the station's. btn: the pill, relabelled while it works.
  async function download(id, btn) {
    const label = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Making the siting report…'; }
    say('Making the siting report: reading the State\'s flood services.');
    try {
      const r = await fetch(`${origin()}/api/v1/stations/${encodeURIComponent(id)}/siting`, { headers: { accept: 'application/json' } });
      const rep = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(rep.detail || rep.title || `Flood-Net answered ${r.status}`);
      const q = rep.query || rep.position || {};
      const [lg, m] = await Promise.all([logo(), Number.isFinite(q.lat) ? maps(q.lat, q.lon) : Promise.resolve({})]);
      const now = Date.now();
      const bytes = pdfBytes(rep, now, { logo: lg, imagery: m.imagery || null, ground: m.ground, depth: m.depth });
      const name = typeof floodnetName === 'function' ? floodnetName(fileName(rep, now)) : fileName(rep, now);
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })), download: name });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      say(`Siting report saved: ${name}.`);
      return name;
    } catch (e) {
      const msg = `The siting report could not be made: ${(e && e.message) || e}.`;
      say(msg);
      if (typeof Toast !== 'undefined') Toast.failed(msg);
      return null;
    } finally {
      if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.innerHTML = label; }
    }
  }

  // The station card's pill: only for a station with a position.
  function pillHtml(s) {
    if (!s || s.lat == null || s.lon == null || !isFinite(s.lat) || !isFinite(s.lon) || !s.id) return '';
    const id = typeof escAttr === 'function' ? escAttr(String(s.id)) : String(s.id).replace(/[^\w.-]/g, '');
    return `<button type="button" class="pill mn-siting" onclick="SitingReport.download('${id}', this)"
           title="${WORDS.report.replace(/"/g, '&quot;')}">${typeof pillText === 'function' ? pillText('📐', 'Siting report', '⬇') : '📐 Siting report ⬇'}</button>`;
  }

  return { WORDS, DESIGN_CHECKS, HALF_M, title, tiles, pdfBytes, fileName, boxAround, imgUrl, demUrl, depthUrl, download, pillHtml };
})();
if (typeof window !== 'undefined') window.SitingReport = SitingReport;
