// The two navigators under and beside the Arrow chart, and the wheel over it.
//
// This exists because of a defect that was invisible to every check the repo
// had, and plainly visible to anybody using the tab: the edge handles of the
// overview strip and the vertical navigator **could not be grabbed**. The
// cursor flickered between the double arrow and a plain pointer, and a press
// that looked dead-on threw the window sideways instead of resizing it.
//
// Nothing was wrong with the hit-test, and nothing was wrong with the drawing.
// They simply disagreed about where the pointer was:
//
//   Both SVGs left `preserveAspectRatio` at its `xMidYMid meet` default, which
//   fits the viewBox *uniformly* inside the box and centres the leftovers. The
//   overview's viewBox is as wide as the chart and 56 tall, drawn into a box as
//   wide as the chart and 54 tall (a 1 px border, box-sizing: border-box), so
//   the whole strip was drawn ~3.5% narrow and centred — every handle up to
//   17 px from where it was painted. The vertical navigator, 46 viewBox px of
//   width in 44 of content box, was a dozen px out down its length.
//
//   Meanwhile the hit-tests mapped client coordinates with
//   `(clientX - rect.left) * (ad.w / rect.width)`, which assumes the viewBox
//   fills the *border* box corner to corner. It does not, and never did.
//
// So this checks the one thing that proves the two agree — a press at the
// centre of the handle *as drawn* is read as a resize of that edge — plus the
// thickness and the cursor that made it findable in the first place, and the
// wheel gestures that share the same coordinate mapping.
//
// It also covers the two differences the hover balloon and the pinned callout
// quote either side of a reading: both go through one neighbourDelta(), against
// the values the chart is actually drawing, so a rainfall rollover or a removed
// neighbour cannot make the figure beside a point disagree with the points.
//
// And the step buttons at the ends of the two navigators — ◀ ▶ on the strip,
// ▲ ▼ on the vertical one — and the ↑ ↓ keys that press ▲ ▼: pressed where
// they are drawn, a fifth of the window a press, stopping at the end of the
// record, and one step for Undo.
//
//   node --run adnav      (or: npm run adnav)

import { startServer } from './lib/server.mjs';
import { launchBrowser } from './lib/browser.mjs';
import { applyNetworkPolicy } from './lib/network.mjs';

const LOAD_TIMEOUT = 60000;

let failures = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { console.log(`  ok   ${name}`); return; }
  failures++;
  console.log(`  FAIL ${name}${detail ? `\n         ${detail}` : ''}`);
};

const server = await startServer();
const browser = await launchBrowser();
const errors = [];

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await applyNetworkPolicy(page, server.origin);
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(server.origin + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations),
    null, { timeout: LOAD_TIMEOUT });

  // The demo CSV, through the same door the "Load demo data" button uses.
  await page.evaluate(async () => {
    switchTab('arrodata');
    await new Promise(r => setTimeout(r, 60));
    await window.ArroData.loadDemo();
  });
  await page.waitForFunction(() => window.ArroData.ad.series.length > 0,
                             null, { timeout: LOAD_TIMEOUT });
  await page.waitForTimeout(200);

  // A window well inside the track, so both edge handles are reachable and
  // neither is sitting on a clamp.
  const span = await page.evaluate(() => {
    const A = window.ArroData;
    const s = A.ad.series[0];
    const t0 = s.t[0], t1 = s.t[s.n - 1];
    A.ad.view = { t0: t0 + (t1 - t0) * 0.35, t1: t0 + (t1 - t0) * 0.65 };
    A.repaint();
    return { t0: A.ad.view.t0, t1: A.ad.view.t1, rec0: t0, rec1: t1 };
  });
  // Calm's row across the top and its folded introduction leave the strips
  // lower on the page than Classic did; bring them on screen, where a hand is.
  await page.evaluate(() => { const e = document.getElementById('ad-ov') || document.getElementById('ad-vov'); if (e) e.scrollIntoView({ block: 'center' }); });
  await page.waitForTimeout(120);

  // ── 1. The handles are things a hand can land on ──────────────────────────
  const grips = await page.evaluate(() => {
    const box = el => { const r = el.getBoundingClientRect();
                        return { x: r.left + r.width / 2, y: r.top + r.height / 2,
                                 w: r.width, h: r.height }; };
    const ovEdges  = [...document.querySelectorAll('#ad-ov .ad-ov-edge')].map(box);
    const vovEdges = [...document.querySelectorAll('#ad-vov .ad-vov-edge')].map(box);
    return { ovEdges, vovEdges };
  });

  ok('the overview strip draws a hit zone for each edge', grips.ovEdges.length === 2,
     `found ${grips.ovEdges.length}`);
  ok('the vertical navigator draws a hit zone for each edge', grips.vovEdges.length === 2,
     `found ${grips.vovEdges.length}`);
  // 12 viewBox px is what it used to be, and what the complaint was about.
  for (const [i, g] of grips.ovEdges.entries()) {
    ok(`overview edge ${i} is at least 16 px wide on screen`, g.w >= 16,
       `${g.w.toFixed(1)} px`);
  }
  for (const [i, g] of grips.vovEdges.entries()) {
    ok(`vertical edge ${i} is at least 16 px tall on screen`, g.h >= 16,
       `${g.h.toFixed(1)} px`);
  }

  // ── 2. …and the pointer says so, over the handle as drawn ─────────────────
  const cursors = await page.evaluate(({ ovEdges, vovEdges }) => {
    const at = p => {
      const el = document.elementFromPoint(p.x, p.y);
      return { cls: el ? (el.getAttribute('class') || el.tagName) : null,
               cursor: el ? getComputedStyle(el).cursor : null };
    };
    const mid = sel => {
      const el = document.querySelector(sel);
      const r = el.getBoundingClientRect();
      return at({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    };
    return {
      ovEdge:  ovEdges.map(at),
      vovEdge: vovEdges.map(at),
      ovMid:   mid('#ad-ov .ad-ov-mid'),
      vovMid:  mid('#ad-vov .ad-vov-mid'),
    };
  }, grips);

  for (const [i, c] of cursors.ovEdge.entries()) {
    ok(`the pointer over overview edge ${i} is the double arrow`, c.cursor === 'ew-resize',
       `cursor=${c.cursor} on ${c.cls}`);
  }
  for (const [i, c] of cursors.vovEdge.entries()) {
    ok(`the pointer over vertical edge ${i} is the double arrow`, c.cursor === 'ns-resize',
       `cursor=${c.cursor} on ${c.cls}`);
  }
  ok('the pointer over the overview window says grab', cursors.ovMid.cursor === 'grab',
     `cursor=${cursors.ovMid.cursor} on ${cursors.ovMid.cls}`);
  ok('the pointer over the vertical window says grab', cursors.vovMid.cursor === 'grab',
     `cursor=${cursors.vovMid.cursor} on ${cursors.vovMid.cls}`);

  // ── 2b. The strip is drawn over the chart's own scale ─────────────────────
  // The overview's window box only means anything if the same instant is at the
  // same screen x on both, which is why the strip quotes the chart's PADL and
  // padRNow() rather than its own margins. Left to preserveAspectRatio's
  // default the browser undoes that for it: `meet` fits the viewBox uniformly
  // and centres what is left, so a strip whose viewBox is as wide as the chart
  // and 56 tall, drawn into a box 54 tall, comes out ~3.5% narrow and pushed
  // ~17 px inward at each end. Nothing throws and the strip looks fine on its
  // own — it is only wrong against the chart above it.
  const align = await page.evaluate(() => {
    // One viewBox point, through each SVG's own matrix, onto the screen.
    const screenX = (id, vx) => {
      const el = document.getElementById(id);
      const m = el.getScreenCTM();
      return new DOMPoint(vx, 0).matrixTransform(m).x;
    };
    const A = window.ArroData;
    const w = A.ad.w;
    return {
      // PADL and the plot's right edge, as the chart and the strip each place them.
      leftChart: screenX('ad-svg', 64), leftOv: screenX('ad-ov', 64),
      rightChart: screenX('ad-svg', w - 18), rightOv: screenX('ad-ov', w - 18),
    };
  });
  ok('the overview strip puts the chart\'s left margin where the chart does',
     Math.abs(align.leftChart - align.leftOv) < 2,
     `chart ${align.leftChart.toFixed(1)} px, strip ${align.leftOv.toFixed(1)} px`);
  ok('…and its right margin too',
     Math.abs(align.rightChart - align.rightOv) < 2,
     `chart ${align.rightChart.toFixed(1)} px, strip ${align.rightOv.toFixed(1)} px`);

  // ── 3. The regression itself: a press on the handle is read as that edge ──
  // The handle's screen position comes from the *drawing*; the verdict comes
  // from the hit-test. Before preserveAspectRatio="none" and svgPt() the two
  // were up to 17 px apart, this press read as "outside the window", and the
  // window jumped instead of resizing.
  // Both ends of the zone as drawn, not just its middle: a middle-only check
  // passes with the mapping out by half a grip, and half a grip is more than
  // the error that made these handles ungrabbable in the first place.
  const right = grips.ovEdges[1];
  for (const [where, x] of [['near end', right.x - right.w / 2 + 1.5],
                            ['far end',  right.x + right.w / 2 - 1.5],
                            ['middle',   right.x]]) {
    await page.mouse.move(x, right.y);
    await page.mouse.down();
    const k = await page.evaluate(() => {
      const d = window.ArroData.ad.ovDrag;
      return d && d.kind;
    });
    await page.mouse.up();
    ok(`the ${where} of the right handle, as drawn, is read as that edge`, k === 'hi',
       `navHit said "${k}" ${(x - right.x).toFixed(1)} px from centre`);
  }

  await page.mouse.move(right.x, right.y);
  await page.mouse.down();
  const pressed = await page.evaluate(() => {
    const d = window.ArroData.ad.ovDrag;
    return { kind: d && d.kind, t0: window.ArroData.ad.view.t0 };
  });
  ok('a press on the right handle resizes that edge, not the window',
     pressed.kind === 'hi', `navHit said "${pressed.kind}"`);
  ok('…and does not move the far edge on the way',
     Math.abs(pressed.t0 - span.t0) < 1,
     `t0 moved by ${Math.round(pressed.t0 - span.t0)} ms`);

  // Drag it left: the window narrows from the right, and only from the right.
  await page.mouse.move(right.x - 80, right.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  const resized = await page.evaluate(() => ({ ...window.ArroData.ad.view }));
  ok('dragging the right handle narrows the window',
     resized.t1 < span.t1 - 1 && Math.abs(resized.t0 - span.t0) < 1,
     `t0 ${Math.round(resized.t0 - span.t0)} ms, t1 ${Math.round(resized.t1 - span.t1)} ms`);

  // The same on the other axis, where the error was a clean dozen pixels.
  // Re-measured rather than reused: the resize above changed the horizontal
  // window, and with the vertical axis on its default fit-to-view that moves
  // the box this is aiming at.
  // Settle the toolbar first. The *first* press on this navigator is what moves
  // the vertical axis to Fixed, and Fixed adds two number inputs to the toolbar
  // — which makes the toolbar taller and pushes the whole plot down the page by
  // about a hundred pixels. That is the pane doing what it says it does, and the
  // gesture survives it (the capture is re-taken and every mapping re-read), but
  // a screen coordinate measured before it is stale after it.
  const settle = await page.evaluate(() => {
    const r = document.querySelector('#ad-vov .ad-vov-edge').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(settle.x, settle.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(200);

  const vtop = await page.evaluate(() => {
    const r = document.querySelector('#ad-vov .ad-vov-edge').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height };
  });
  for (const [where, y] of [['near end', vtop.y - vtop.h / 2 + 1.5],
                            ['far end',  vtop.y + vtop.h / 2 - 1.5],
                            ['middle',   vtop.y]]) {
    await page.mouse.move(vtop.x, y);
    await page.mouse.down();
    const k = await page.evaluate(() => {
      const d = window.ArroData.ad.vovDrag;
      return d && d.kind;
    });
    await page.mouse.up();
    ok(`the ${where} of the vertical top handle, as drawn, is read as that edge`,
       k === 'lo', `navHit said "${k}" ${(y - vtop.y).toFixed(1)} px from centre`);
  }

  // ── 4. The wheel ──────────────────────────────────────────────────────────
  const stage = await page.evaluate(() => {
    const r = document.getElementById('ad-svg').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const view = () => page.evaluate(() => ({ ...window.ArroData.ad.view }));

  await page.mouse.move(stage.x, stage.y);
  const zoom0 = await view();
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(120);
  const zoom1 = await view();
  ok('a plain wheel still zooms', (zoom1.t1 - zoom1.t0) > (zoom0.t1 - zoom0.t0) + 1,
     `span ${Math.round(zoom0.t1 - zoom0.t0)} → ${Math.round(zoom1.t1 - zoom1.t0)} ms`);
  // One notch, one modest step — not the 18% lurch an uncapped delta gave.
  const grew = (zoom1.t1 - zoom1.t0) / (zoom0.t1 - zoom0.t0);
  ok('…by one modest step rather than a lurch', grew > 1.01 && grew < 1.12,
     `one notch changed the span by ${((grew - 1) * 100).toFixed(1)}%`);

  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 200);
  await page.keyboard.up('Shift');
  await page.waitForTimeout(120);
  const pan1 = await view();
  ok('Shift+wheel pans instead of zooming',
     Math.abs((pan1.t1 - pan1.t0) - (zoom1.t1 - zoom1.t0)) < 2 && pan1.t0 > zoom1.t0 + 1,
     `span ${Math.round(zoom1.t1 - zoom1.t0)} → ${Math.round(pan1.t1 - pan1.t0)} ms, `
     + `t0 moved ${Math.round(pan1.t0 - zoom1.t0)} ms`);

  await page.mouse.wheel(-200, 0);
  await page.waitForTimeout(120);
  const pan2 = await view();
  ok('a sideways wheel pans the other way',
     Math.abs((pan2.t1 - pan2.t0) - (pan1.t1 - pan1.t0)) < 2 && pan2.t0 < pan1.t0 - 1,
     `t0 moved ${Math.round(pan2.t0 - pan1.t0)} ms`);

  // The wheel is one gesture whatever "Drag does" is set to — it never consulted
  // that setting, and this is what keeps it that way.
  const perMode = {};
  for (const mode of ['pan', 'box', 'x', 'y', 'select']) {
    perMode[mode] = await page.evaluate(async (m) => {
      const A = window.ArroData;
      A.setDrag(m);
      await new Promise(r => setTimeout(r, 60));
      const before = { ...A.ad.view };
      return { before, mode: A.ad.dragMode };
    }, mode);
    await page.mouse.move(stage.x, stage.y);
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(120);
    const after = await view();
    perMode[mode].ratio = (after.t1 - after.t0)
                        / (perMode[mode].before.t1 - perMode[mode].before.t0);
  }
  const ratios = Object.values(perMode).map(m => m.ratio);
  ok('one wheel notch is the same step in every "Drag does" mode',
     Math.max(...ratios) - Math.min(...ratios) < 0.001,
     Object.entries(perMode).map(([k, m]) => `${k}=${m.ratio.toFixed(4)}`).join(' '));

  // Drag does: Horizontal zooms time to the span dragged across and leaves the
  // vertical axis as it was — however far the hand wanders up or down on the
  // way, which is the difference from a Box zoom.
  const hz = await page.evaluate(async () => {
    const A = window.ArroData;
    A.setDrag('x');
    await new Promise(r => setTimeout(r, 60));
    const r = document.getElementById('ad-svg').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2,
             view: { ...A.ad.view }, yMode: A.ad.yMode, yMin: A.ad.yMin, yMax: A.ad.yMax };
  });
  await page.mouse.move(hz.x - 100, hz.y - 40);
  await page.mouse.down();
  await page.mouse.move(hz.x + 100, hz.y + 60, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  const hzAfter = await page.evaluate(() => {
    const A = window.ArroData;
    return { view: { ...A.ad.view }, yMode: A.ad.yMode, yMin: A.ad.yMin, yMax: A.ad.yMax };
  });
  const hzSpan = (hzAfter.view.t1 - hzAfter.view.t0) / (hz.view.t1 - hz.view.t0);
  ok('a Horizontal drag zooms time to the span dragged across',
     hzSpan > 0.05 && hzSpan < 0.6 && hzAfter.view.t0 > hz.view.t0 && hzAfter.view.t1 < hz.view.t1,
     `span ratio ${hzSpan.toFixed(3)}`);
  ok('…and leaves the vertical axis alone',
     hzAfter.yMode === hz.yMode && hzAfter.yMin === hz.yMin && hzAfter.yMax === hz.yMax,
     `${hz.yMode} → ${hzAfter.yMode}`);
  await page.evaluate(() => window.ArroData.setDrag('pan'));

  // ── 5. The balloon says it too, at a glance ───────────────────────────────
  // The hover balloon is where the question is actually asked — the pointer is
  // already on the point. It quotes the same two differences as the callout,
  // from the same neighbourDelta(), but as figures alone.
  const balloon = await page.evaluate(async () => {
    const A = window.ArroData, s = A.ad.series[0];
    const f = A.runFilter(s, A.ad.cfg);
    // A reading whose neighbours both differ from it, so the figures are not
    // all zeros, and one whose previous neighbour the filters removed.
    const CUT = new Set([3, 4, 5, 6, 7]);
    let step = -1, cut = -1;
    for (let i = 1; i < s.n - 1; i++) {
      if (step < 0 && Math.abs(f.adj[i] - f.adj[i - 1]) > 0.1
                   && Math.abs(f.adj[i + 1] - f.adj[i]) > 0.1) step = i;
      if (cut < 0 && CUT.has(f.status[i - 1])
                  && Math.abs(f.adj[i] - f.adj[i - 1]) > 0.1) cut = i;
      if (step >= 0 && cut >= 0) break;
    }
    const hover = (i) => {
      // Straight through hoverAt()'s own path: set the window around the
      // reading, then ask the module where the pointer would land on it.
      const t = s.t[i];
      A.ad.view = { t0: t - 900000, t1: t + 900000 };
      A.repaint();
      const px = 64 + (t - A.ad.view.t0) / (A.ad.view.t1 - A.ad.view.t0) * (A.ad.w - 64 - 18);
      const r = document.getElementById('ad-svg').getBoundingClientRect();
      return { x: r.left + (px / A.ad.w) * r.width, y: r.top + r.height / 2 };
    };
    return { step, cut, at: { step: hover(step), cut: hover(cut) },
             want: { prev: f.adj[step] - f.adj[step - 1], next: f.adj[step + 1] - f.adj[step] } };
  });

  const tipAt = async (pt) => {
    await page.mouse.move(pt.x, pt.y);
    await page.waitForTimeout(200);
    return page.evaluate((pt) => {
      const el = document.getElementById('ad-tip');
      if (!el || el.hidden) return null;
      const d = el.querySelector('.ad-tip-d');
      return { text: el.innerText.replace(/\s+/g, ' ').trim(),
               delta: d ? d.textContent.replace(/\s+/g, ' ').trim() : null,
               warned: !!(d && d.querySelector('b.txt-warn')),
               above: el.getBoundingClientRect().bottom <= pt.y - 8 };
    }, pt);
  };

  // Re-measure: repaint() above moved the window, and the coordinates were
  // computed against the window each hover() call had just set.
  await page.evaluate((i) => {
    const A = window.ArroData, s = A.ad.series[0], t = s.t[i];
    A.ad.view = { t0: t - 900000, t1: t + 900000 };
    A.repaint();
  }, balloon.step);
  await page.waitForTimeout(200);
  const tipStep = await tipAt(balloon.at.step);
  ok('the hover balloon appears', !!tipStep, 'no balloon');
  ok('…above the pointer, where the pointer does not cover it', !!(tipStep && tipStep.above), JSON.stringify(tipStep));
  ok('it carries a Δ prev and a Δ next', !!(tipStep && /Δ prev/.test(tipStep.delta || '')
                                            && /Δ next/.test(tipStep.delta || '')),
     tipStep && tipStep.text);
  // Against the arithmetic, not just against a number being present: which
  // reading the pointer actually landed on is hoverAt()'s call, so the expected
  // figures are read back from the reading it chose.
  const want = await page.evaluate(() => {
    const A = window.ArroData, s = A.ad.series[0];
    const h = A.ad.hover && A.ad.hover.rows[0];
    if (!h) return null;
    const f = A.runFilter(s, A.ad.cfg);
    const fmt = dv => `${dv > 0 ? '+' : ''}${
      Math.abs(dv) >= 1000 ? dv.toFixed(0) : Math.abs(dv) >= 10 ? dv.toFixed(1)
      : Math.abs(dv) >= 1 ? dv.toFixed(2)
      : dv.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}`;
    return { prev: fmt(f.adj[h.i] - f.adj[h.i - 1]), next: fmt(f.adj[h.i + 1] - f.adj[h.i]) };
  });
  ok('the figures are the differences either side of the reading it landed on',
     !!(want && tipStep.delta === `Δ prev ${want.prev} · Δ next ${want.next}`),
     `${tipStep && tipStep.delta}  ≠  Δ prev ${want && want.prev} · Δ next ${want && want.next}`);
  ok('…and they are not all zeros, so the check means something',
     !!(want && (want.prev !== '0' || want.next !== '0')),
     JSON.stringify(want));

  await page.evaluate((i) => {
    const A = window.ArroData, s = A.ad.series[0], t = s.t[i];
    A.ad.view = { t0: t - 900000, t1: t + 900000 };
    A.repaint();
  }, balloon.cut);
  await page.waitForTimeout(200);
  const tipCut = await tipAt(balloon.at.cut);
  ok('a difference against a reading the filters removed is flagged',
     !!(tipCut && tipCut.warned), tipCut && tipCut.delta);

  // Increment already plots the difference from the reading before, so a second
  // one beside it would be the same fact twice — and against the untransformed
  // value, a different number.
  await page.evaluate(() => window.ArroData.setTransform('increment'));
  await page.waitForTimeout(250);
  const tipInc = await tipAt(balloon.at.cut);
  ok('the balloon drops the deltas when the chart is already drawing them',
     !!tipInc && tipInc.delta === null, tipInc && tipInc.text);
  await page.evaluate(() => window.ArroData.setTransform('value'));
  await page.waitForTimeout(250);

  // ── 6. The callout says what the reading did, either side ─────────────────
  const pin = await page.evaluate(async () => {
    const A = window.ArroData;
    const s = A.ad.series[0];
    A.ad.pin = { key: s.key, i: 40 };
    switchTab('arro');
    await new Promise(r => setTimeout(r, 40));
    switchTab('arrodata');
    await new Promise(r => setTimeout(r, 160));
    const el = document.querySelector('.ad-pin');
    const cells = [...document.querySelectorAll('.ad-pin-grid .ad-delta')]
      .map(d => d.textContent.replace(/\s+/g, ' ').trim());
    return { has: !!el, cells, first: s.v[40] - s.v[39], next: s.v[41] - s.v[40] };
  });
  ok('the pinned callout renders', pin.has);
  ok('it carries a Δ previous and a Δ next', pin.cells.length === 2,
     JSON.stringify(pin.cells));
  ok('Δ previous names the reading before', /Δ previous/.test(pin.cells[0] || ''),
     pin.cells[0]);
  ok('Δ next names the reading after', /Δ next/.test(pin.cells[1] || ''),
     pin.cells[1]);
  // Each cell says how far apart the two readings are — and "same timestamp"
  // is one of the answers, not a missing one: the demo record carries repeat
  // timestamps, which is the case a rate across the gap must not divide by.
  ok('both say how far apart the two readings are',
     pin.cells.every(c => /(over \d[\d.,]* (s|min|h|d)\b|same timestamp)/.test(c)),
     JSON.stringify(pin.cells));
  ok('a real gap is quoted as a rate per hour, and a zero gap is not',
     pin.cells.every(c => /same timestamp/.test(c) ? !/\/h/.test(c) : /\/h/.test(c)),
     JSON.stringify(pin.cells));

  // The first and last readings have no neighbour on one side, and must say so
  // rather than quoting a number made of whatever was past the end.
  const ends = await page.evaluate(async () => {
    const A = window.ArroData;
    const s = A.ad.series[0];
    const read = async (i) => {
      A.ad.pin = { key: s.key, i };
      switchTab('arro');
      await new Promise(r => setTimeout(r, 30));
      switchTab('arrodata');
      await new Promise(r => setTimeout(r, 140));
      return [...document.querySelectorAll('.ad-pin-grid .ad-delta')]
        .map(d => d.textContent.replace(/\s+/g, ' ').trim());
    };
    return { first: await read(0), last: await read(s.n - 1) };
  });
  ok('the first reading has no previous', /first reading/.test(ends.first[0] || ''),
     JSON.stringify(ends.first));
  ok('the last reading has no next', /last reading/.test(ends.last[1] || ''),
     JSON.stringify(ends.last));

  // ── 7. One Mark tick per kind of mark ─────────────────────────────────────
  // There were three ticks and "removed" governed five shapes at once, so a
  // chart flooded with one kind could not be thinned to the others. Now each
  // AD_MARKS kind has a tick of its own, carrying its own glyph, and each
  // switches exactly its own <path> on the chart and nothing else.
  const KINDS = ['removed', 'range', 'rate', 'fall', 'qual', 'repeat', 'rollover'];
  await page.evaluate(() => {
    const A = window.ArroData;
    A.ad.view = null;
    A.setCfg('rangeOn', true);
    // A ceiling at the record's median, so half of what the 357 walk keeps is
    // over it — Durikai's own values are otherwise all inside any sane range.
    const s = A.ad.series[0];
    const sorted = Array.from(s.v).sort((a, b) => a - b);
    A.setCfg('rangeMax', sorted[s.n >> 1]);
  });
  await page.waitForTimeout(250);
  const ticks = () => page.evaluate(() => [...document.querySelectorAll('.ad-marks label[data-mark]')]
    .map(l => ({ k: l.dataset.mark, glyph: !!l.querySelector('svg.ad-mark'),
                 on: l.querySelector('input').checked, off: l.classList.contains('ad-chk--off') })));
  const drawn = () => page.evaluate(() => Object.fromEntries(
    [...document.querySelectorAll('#ad-svg path.ad-mk')]
      .map(p => [p.getAttribute('class').replace(/^ad-mk ad-mk--/, ''), +(p.dataset.n || 1)])));
  const t0 = await ticks();
  ok('the Mark group has one tick per kind of mark, in order',
     JSON.stringify(t0.map(t => t.k)) === JSON.stringify(KINDS), JSON.stringify(t0.map(t => t.k)));
  ok('every tick carries its legend glyph', t0.every(t => t.glyph));
  ok('repeats start off and every other kind starts on',
     t0.every(t => t.on === (t.k !== 'repeat')), JSON.stringify(t0));
  ok('a kind whose filter is off is dimmed, one whose filter runs is not',
     t0.find(t => t.k === 'rate').off && !t0.find(t => t.k === 'range').off
     && !t0.find(t => t.k === 'removed').off, JSON.stringify(t0));
  const d0 = await drawn();
  ok('357 failures and range rejections are both drawn, each as its own path',
     d0.removed > 0 && d0.range > 0, JSON.stringify(d0));
  ok('repeats are not drawn while their tick is off', !('repeat' in d0), JSON.stringify(d0));

  const clickTick = k => page.click(`.ad-marks label[data-mark="${k}"] input`);
  await clickTick('repeat');
  await page.waitForTimeout(200);
  await clickTick('removed');
  await page.waitForTimeout(200);
  const d1 = await drawn();
  ok('ticking repeats draws them', d1.repeat > 0, JSON.stringify(d1));
  ok('unticking the 357 kind takes its ✕s off and leaves the range squares',
     !('removed' in d1) && d1.range === d0.range, JSON.stringify(d1));
  await clickTick('range');
  await page.waitForTimeout(200);
  const d2 = await drawn();
  ok('unticking range takes only the range squares off', !('range' in d2) && d2.repeat === d1.repeat,
     JSON.stringify(d2));
  // Kept in the instance like every other chart setting — across a tab change.
  await page.evaluate(async () => {
    switchTab('arro'); await new Promise(r => setTimeout(r, 40));
    switchTab('arrodata'); await new Promise(r => setTimeout(r, 200));
  });
  const t1 = await ticks();
  ok('the ticks are remembered across leaving the tab and coming back',
     !t1.find(t => t.k === 'removed').on && !t1.find(t => t.k === 'range').on
     && t1.find(t => t.k === 'repeat').on, JSON.stringify(t1));
  ok('the hover still reaches removed readings while any cut kind is ticked',
     await page.evaluate(() => window.ArroData.ad.marks.rate === true));

  // ── 8. The cap is per kind, and names the kind that hit it ────────────────
  // 80,000 readings, half of them coded X with values scattered over the whole
  // scale (so almost every one lands on a pixel of its own), half a smooth
  // ramp coded A with five spikes the 357 walk has to reject. The X flood must
  // hit the cap without taking a single ✕ with it — under one shared budget,
  // filled in time order, it took the lot.
  const cap = await page.evaluate(async () => {
    const A = window.ArroData;
    for (const s of A.ad.series) s.visible = false;
    A.ad.marks = { removed: true, range: true, rate: true, fall: true, qual: true,
                   repeat: false, rollover: true };
    const pad = n => String(n).padStart(2, '0');
    const stamp = ms => { const d = new Date(ms);
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} `
           + `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; };
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const rows = ['Reading,Receive,Value,Unit,Data Quality,Raw Value'];
    const T0 = Date.UTC(2025, 0, 1), N = 80000, spikes = new Set([9001, 23001, 41001, 57001, 71001]);
    for (let i = 0; i < N; i++) {
      const t = stamp(T0 + i * 60000);
      const flood = i % 2 === 0;
      const v = flood ? Math.round(rnd() * 1000 * 10) / 10
              : spikes.has(i) ? 900 : Math.round(i / 400 * 10) / 10;
      rows.push(`${t},${t},${v},m,${flood ? 'X' : 'A'},${v}`);
    }
    const parsed = A.parseCsv(rows.join('\n'));
    A.adoptSeries(parsed, { label: 'Cap fixture', fileName: 'cap-fixture.csv', kind: 'WL' });
    A.ad.cfg = { ...A.ad.cfg, rangeOn: false, qualOn: true, qualCut: ['X'] };
    for (const s of A.ad.series) { s.filt = null; s.tracks = null; }
    // Its own span, not the extent: the hidden Durikai series is a year later
    // and would squeeze the fixture into a sliver of the chart.
    const cs = A.ad.series.find(x => x.fileName === 'cap-fixture.csv');
    A.ad.view = { t0: cs.t[0], t1: cs.t[cs.n - 1] };
    A.ad.mode = 'filtered';
    A.ad.yMode = 'manual'; A.ad.yMin = '0'; A.ad.yMax = '1000';
    renderMain();
    await new Promise(r => setTimeout(r, 300));
    const paths = Object.fromEntries([...document.querySelectorAll('#ad-svg path.ad-mk')]
      .map(p => [p.getAttribute('class').replace(/^ad-mk ad-mk--/, ''), +(p.dataset.n || 0)]));
    const note = document.querySelector('#ad-svg .ad-mk-capped');
    // How many elements the marks cost: one path per kind, not one per mark.
    const nodes = document.querySelectorAll('#ad-svg [class^="ad-mk"]').length;
    return { paths, note: note ? note.textContent.replace(/\s+/g, ' ').trim() : '', nodes };
  });
  ok('the quality flood is drawn up to a cap far above the old 2,500',
     cap.paths.qual === 25000, JSON.stringify(cap.paths));
  ok('…without starving the 357 ✕s that come after it in time',
     cap.paths.removed >= 5, JSON.stringify(cap.paths));
  ok('the capped note names the kind that was capped, and only that one',
     /quality/.test(cap.note) && !/357/.test(cap.note) && /25,000/.test(cap.note), cap.note);
  ok('25,000 marks cost a handful of elements, not 25,000', cap.nodes < 12, `${cap.nodes} elements`);

  // ── 9. The demo set picker, and the Tyalgum preset ────────────────────────
  // The Tyalgum export is registered before its file is committed, so the
  // first load has to say that plainly and leave the filters alone; once the
  // file is there it loads, links to its station, and sets the filters it was
  // reviewed with. Served by a route here: the file is not in the repo.
  await page.evaluate(() => {
    const A = window.ArroData;
    A.ad.series = A.ad.series.filter(s => s.fileName !== 'cap-fixture.csv');
    for (const s of A.ad.series) s.visible = true;
    A.ad.yMode = 'auto';
    A.resetCfg();
  });
  await page.waitForTimeout(200);
  const opts = await page.evaluate(() =>
    [...document.querySelectorAll('select.ad-demo-pick option')].map(o => [o.value, o.textContent.trim()]));
  ok('the picker offers Durikai and Tyalgum', opts.some(o => o[0] === 'durikai')
     && opts.some(o => o[0] === 'tyalgum' && /Tyalgum Bridge/.test(o[1])), JSON.stringify(opts));

  await page.route('**/data/demo/aem_Tyalgum_Bridge_558088_Rainfall_558088_1_R_3467.csv', r => r.fulfill({ status: 404, body: 'not found' }));
  await page.selectOption('select.ad-demo-pick', 'tyalgum');
  await page.click('.ad-drop-acts button[onclick*="loadDemo"]');
  await page.waitForFunction(() => !window.ArroData.ad.busy, null, { timeout: LOAD_TIMEOUT });
  await page.waitForTimeout(150);
  const miss = await page.evaluate(() => ({
    note: (document.getElementById('ad-note') || {}).textContent || '',
    n: window.ArroData.ad.series.length, rateOn: window.ArroData.ad.cfg.rateOn,
  }));
  ok('a missing Tyalgum file says the file has not been added yet',
     /Tyalgum Bridge rainfall \(558088\) demo file hasn't been added to data\/demo yet/.test(miss.note), miss.note);
  ok('…and neither adds a series nor applies the preset', miss.n === 1 && miss.rateOn === false,
     JSON.stringify(miss));

  await page.unroute('**/data/demo/aem_Tyalgum_Bridge_558088_Rainfall_558088_1_R_3467.csv');
  // In the same shape as the Durikai export: newest first, the codes the preset
  // excludes mixed among ones it keeps.
  const codes = ['A', 'DD', 'A', 'PD', 'A', 'ND', 'A', 'AN', 'MM', 'AS'];
  const tya = ['Reading,Receive,Value,Unit,Data Quality,Raw Value'];
  for (let i = 199; i >= 0; i--) {
    const d = new Date(Date.UTC(2026, 1, 1) + i * 300000).toISOString().slice(0, 19).replace('T', ' ');
    const v = (100 + i * 0.2).toFixed(1);
    tya.push(`${d},${d},${v},mm,${codes[i % codes.length]},${v}`);
  }
  await page.route('**/data/demo/aem_Tyalgum_Bridge_558088_Rainfall_558088_1_R_3467.csv', r => r.fulfill({
    status: 200, contentType: 'text/csv', body: tya.join('\n') }));
  await page.click('.ad-drop-acts button[onclick*="loadDemo"]');
  await page.waitForFunction(() => window.ArroData.ad.series.length > 1, null, { timeout: LOAD_TIMEOUT });
  await page.waitForTimeout(200);
  const got = await page.evaluate(() => {
    const A = window.ArroData, c = A.ad.cfg;
    const s = A.ad.series.find(x => /Tyalgum/.test(x.fileName));
    const f = s && A.runFilter(s, c);
    let cutDD = 0, keptA = 0;
    if (f) for (let i = 0; i < s.n; i++) {
      const code = s.qcodes[s.q[i]];
      if (['DD', 'PD', 'ND', 'AN'].includes(code) && f.status[i] === AD_QUAL) cutDD++;
      if (['A', 'MM', 'AS'].includes(code) && f.status[i] === AD_QUAL) keptA++;
    }
    return {
      has: !!s, station: s && s.station && s.station.name, n: s && s.n,
      cfg: { use357: c.use357, small: c.small, medium: c.medium, large: c.large,
             breakCount: c.breakCount, startTests: c.startTests,
             rateOn: c.rateOn, rateMax: c.rateMax, fallOn: c.fallOn, fallMax: c.fallMax,
             qualOn: c.qualOn, qualCut: [...c.qualCut].sort(),
             rangeOn: c.rangeOn, rangeMin: c.rangeMin, rangeMax: c.rangeMax,
             cycle: c.cycle, oosOn: c.oosOn, minGapSec: c.minGapSec },
      cutDD, keptA,
      note: (document.getElementById('ad-note') || {}).textContent || '',
      pick: document.querySelector('select.ad-demo-pick').value,
    };
  });
  ok('the Tyalgum set loads from data/demo', got.has && got.n === 200, JSON.stringify(got));
  ok('…linked to Tyalgum Bridge in the station file', got.station === 'Tyalgum Bridge', got.station);
  const wantCfg = { use357: true, small: 3, medium: 5, large: 8, breakCount: 18, startTests: 4,
                 rateOn: true, rateMax: 4, fallOn: true, fallMax: 4,
                 qualOn: true, qualCut: ['AN', 'DD', 'ND', 'PD'],
                 rangeOn: true, rangeMin: 0, rangeMax: 1024,
                 cycle: 2048, oosOn: true, minGapSec: 0 };
  ok('its preset is applied over the defaults, and nothing else moves',
     JSON.stringify(got.cfg) === JSON.stringify(wantCfg), JSON.stringify(got.cfg));
  ok('the excluded codes are cut and A, MM, AS are kept', got.cutDD === 80 && got.keptA === 0,
     `cut ${got.cutDD}, kept-codes cut ${got.keptA}`);
  ok('the note says the preset was applied', /preset was applied/.test(got.note), got.note);
  ok('the picker still shows Tyalgum after the re-render', got.pick === 'tyalgum', got.pick);
  const qualUi = await page.evaluate(() =>
    [...document.querySelectorAll('.ad-qual-row input[type="checkbox"]')]
      .filter(b => b.checked).map(b => b.value).sort());
  ok('the Filters panel shows the excluded codes ticked',
     JSON.stringify(qualUi) === JSON.stringify(['AN', 'DD', 'ND', 'PD']), JSON.stringify(qualUi));

  // And the real file, unstubbed: the export as shipped in data/demo loads,
  // links to its station and comes up under the same preset.
  await page.unroute('**/data/demo/aem_Tyalgum_Bridge_558088_Rainfall_558088_1_R_3467.csv');
  await page.evaluate(() => {
    const A = window.ArroData;
    A.ad.series = A.ad.series.filter(x => !/Tyalgum/.test(x.fileName));
    A.resetCfg();
  });
  await page.click('.ad-drop-acts button[onclick*="loadDemo"]');
  await page.waitForFunction(() => window.ArroData.ad.series.some(x => /Tyalgum/.test(x.fileName)),
    null, { timeout: LOAD_TIMEOUT });
  await page.waitForFunction(() => !window.ArroData.ad.busy, null, { timeout: LOAD_TIMEOUT });
  const real = await page.evaluate(() => {
    const A = window.ArroData, c = A.ad.cfg;
    const s = A.ad.series.find(x => /Tyalgum/.test(x.fileName));
    return { n: s.n, station: s.station && s.station.name,
             preset: c.rateOn && c.fallOn && c.qualOn && c.rangeOn && c.large === 8 && c.breakCount === 18 };
  });
  ok('the shipped Tyalgum export loads — tens of thousands of readings', real.n > 40000, JSON.stringify(real));
  ok('…linked to Tyalgum Bridge, with the preset on', real.station === 'Tyalgum Bridge' && real.preset,
     JSON.stringify(real));

  // ── 10. Filters are per series ────────────────────────────────────────────
  // Durikai (loaded at the top) and the Tyalgum export each keep their own
  // settings: a change to one leaves the other alone until Apply to all copies
  // it across, and a fresh import arrives on the defaults rather than on
  // whatever the panel was last showing.
  const per = await page.evaluate(async () => {
    const A = window.ArroData, ad = A.ad;
    const ty = ad.series.filter(x => /Tyalgum/.test(x.fileName)).pop();
    const du = ad.series.find(x => !/Tyalgum/.test(x.fileName));
    const out = { panelOnTy: ad.cfg === ty.cfg };
    const tyGood = A.runFilter(ty, ty.cfg).stats.good;
    A.setCfgFor(du.key);
    A.resetCfg();
    A.setCfg('large', 2);
    out.duChanged = du.cfg.large === 2;
    out.tyUntouched = ty.cfg.large === 8 && ty.cfg.rateOn && A.runFilter(ty, ty.cfg).stats.good === tyGood;
    out.picker = document.querySelector('.ad-cfg-for select')?.value === du.key;
    A.setCfgFor(ty.key);
    out.panelMoved = ad.cfg === ty.cfg
      && document.querySelector('.ad-cfg-for select').value === ty.key;
    A.applyCfgAll();
    out.applied = du.cfg.large === 8 && du.cfg.rateOn && du.cfg !== ty.cfg
      && du.cfg.qualCut !== ty.cfg.qualCut;
    out.sameNote = /filtered the same way/.test(document.querySelector('.ad-cfg-for').textContent);
    return out;
  });
  ok('a change in the panel reaches only the series it is on',
     per.panelOnTy && per.duChanged && per.tyUntouched, JSON.stringify(per));
  ok('…the panel can be pointed at either series', per.picker && per.panelMoved, JSON.stringify(per));
  ok('…and Apply to all copies one series\' filters onto every series',
     per.applied && per.sameNote, JSON.stringify(per));

  const nBefore = await page.evaluate(() => window.ArroData.ad.series.length);
  const fresh = ['Reading,Receive,Value,Unit'];
  for (let i = 0; i < 50; i++) {
    const d = new Date(Date.UTC(2026, 2, 1) + i * 300000).toISOString().slice(0, 19).replace('T', ' ');
    fresh.push(`${d},${d},${i},mm`);
  }
  await page.setInputFiles('#ad-file', { name: 'per_series_check.csv', mimeType: 'text/csv',
                                         buffer: Buffer.from(fresh.join('\n')) });
  await page.waitForFunction(n => window.ArroData.ad.series.length > n, nBefore, { timeout: LOAD_TIMEOUT });
  const added = await page.evaluate(() => {
    const ad = window.ArroData.ad, s = ad.series[ad.series.length - 1];
    return { onIt: ad.cfg === s.cfg, large: s.cfg.large, rateOn: s.cfg.rateOn };
  });
  ok('a new import arrives on the defaults, and the panel moves to it',
     added.onIt && added.large === 7 && !added.rateOn, JSON.stringify(added));

  // ── 11. Undo and redo ─────────────────────────────────────────────────────
  const un = await page.evaluate(async () => {
    const A = window.ArroData, ad = A.ad, out = {};
    const tick = () => new Promise(r => setTimeout(r, 30));
    const s = ad.series[0];
    A.setCfgFor(s.key);
    // A filter change, undone and redone.
    const large0 = s.cfg.large, n0 = ad.undo.length;
    A.setCfg('large', large0 + 5);
    out.stepAdded = ad.undo.length === n0 + 1;
    A.undo();
    out.filterBack = s.cfg.large === large0 && ad.redo.length === 1;
    A.redo();
    out.filterRedone = s.cfg.large === large0 + 5;
    A.undo();
    // A choice that changes nothing is not a step.
    const n1 = ad.undo.length;
    A.setMode(ad.mode);
    out.noopNoStep = ad.undo.length === n1;
    // Two value edits, then two undos: the readings come back exactly, so a
    // snapshot is never written through by a later in-place edit.
    const i = 10, v0 = s.v[i];
    A.pickClear(); A.pickToggle(s.key, i);
    A.editValue('by', 5);
    A.editValue('by', 7);
    out.edited = s.v[i] === v0 + 12;
    A.undo();
    out.oneBack = s.v[i] === v0 + 5;
    A.undo();
    out.twoBack = s.v[i] === v0 && !(s.edited && s.edited[i]);
    // A removed series comes back.
    const keys = ad.series.map(x => x.key).join();
    await A.remove(ad.series[ad.series.length - 1].key);
    out.removed = ad.series.length === keys.split(',').length - 1;
    A.undo();
    out.seriesBack = ad.series.map(x => x.key).join() === keys;
    // A function line goes away again.
    const l0 = ad.lines.length;
    A.setFnDraft('t'); A.lineAddFn();
    out.lineAdded = ad.lines.length === l0 + 1;
    A.undo();
    out.lineGone = ad.lines.length === l0;
    await tick();
    out.button = !document.getElementById('ad-undo').disabled && !document.getElementById('ad-redo').disabled;
    return out;
  });
  for (const [k, w] of [['stepAdded', 'a filter change is one Undo step'],
                        ['filterBack', '…Undo puts the filter back'], ['filterRedone', '…and Redo reapplies it'],
                        ['noopNoStep', 'a choice that changes nothing is not a step'],
                        ['edited', 'two value edits land'], ['oneBack', '…Undo takes back the second'],
                        ['twoBack', '…and the first, to the exact reading as loaded'],
                        ['removed', 'a removed series is removed'], ['seriesBack', '…and Undo brings it back'],
                        ['lineAdded', 'a function line is added'], ['lineGone', '…and Undo takes it away'],
                        ['button', 'the Undo and Redo buttons are live once there is something to step to']]) {
    ok(w, un[k], JSON.stringify(un));
  }

  // A wheel zoom on the chart, then Ctrl+Z from the keyboard.
  const wz = await page.evaluate(() => {
    const r = document.getElementById('ad-svg').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, view: JSON.stringify(window.ArroData.ad.view) };
  });
  await page.mouse.move(wz.x, wz.y);
  await page.mouse.wheel(0, -240);
  await page.waitForTimeout(150);
  const zoomed = await page.evaluate(() => JSON.stringify(window.ArroData.ad.view));
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(150);
  const back = await page.evaluate(() => JSON.stringify(window.ArroData.ad.view));
  ok('a wheel zoom is undone by Ctrl+Z', zoomed !== wz.view && back === wz.view,
     `${wz.view} → ${zoomed} → ${back}`);

  // ── 12. Style: Points rides with Line or Step ─────────────────────────────
  const sty = await page.evaluate(async () => {
    const A = window.ArroData, ad = A.ad;
    const tick = () => new Promise(r => setTimeout(r, 30));
    const on = () => [...document.querySelectorAll('[aria-label^="Chart style:"]')]
      .filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent.trim()).join('+');
    const paths = () => document.querySelectorAll('#ad-svg g[clip-path] path[stroke-linejoin="round"]').length;
    const out = {};
    // The chart opens as Line + Points; this walks from plain Line.
    if (on() === 'Line+Points') { A.setChart('dots'); await tick(); }
    out.line = on();
    A.setChart('dots'); await tick();
    out.linePts = on(); out.linePtsPaths = paths() > 0;
    A.setChart('step'); await tick();
    out.stepPts = on();
    A.setChart('step'); await tick();
    out.ptsOnly = on(); out.ptsOnlyPaths = paths();
    A.setChart('dots'); await tick();
    out.lastStays = on();
    A.setChart('line'); await tick();
    out.back = on();
    A.setChart('dots'); await tick();
    out.end = on();
    return out;
  });
  ok('Points switches on beside Line, and the line is still drawn',
     sty.line === 'Line' && sty.linePts === 'Line+Points' && sty.linePtsPaths, JSON.stringify(sty));
  ok('…moves with the join to Step', sty.stepPts === 'Step+Points', JSON.stringify(sty));
  ok('…stands alone when the join is switched off, with no line drawn',
     sty.ptsOnly === 'Points' && sty.ptsOnlyPaths === 0, JSON.stringify(sty));
  ok('…and the last style on cannot be switched off', sty.lastStays === 'Points', JSON.stringify(sty));
  ok('…Line comes back with Points still on, and Points goes off on its own',
     sty.back === 'Line+Points' && sty.end === 'Line', JSON.stringify(sty));

  // ── 13. The step buttons on the navigators ────────────────────────────────
  // ◀ ▶ on the strip and ▲ ▼ under the vertical navigator, pressed with the
  // mouse where they are drawn: each steps a fifth of the window, stops at the
  // end of the record, says it cannot go further, and is one step for Undo.
  const center = id => page.evaluate(i => {
    const b = document.getElementById(i);
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, w: r.width, h: r.height, own: !!hit && (hit === b || b.contains(hit)),
             off: b.getAttribute('aria-disabled') === 'true' };
  }, id);
  const press = async id => { const c = await center(id); await page.mouse.click(c.x, c.y); await page.waitForTimeout(40); };
  const vw = () => page.evaluate(() => {
    const ad = window.ArroData.ad;
    const ends = ad.series.filter(s => s.n).map(s => s.t[s.n - 1]);
    return { view: ad.view && { ...ad.view }, rec1: Math.max(...ends),
             yMode: ad.yMode, yMin: ad.yMin, yMax: ad.yMax };
  });

  await page.evaluate(() => { window.ArroData.setChart('line'); window.ArroData.resetView(); });
  await page.waitForTimeout(80);
  const whole = { l: await center('ad-nav-left'), r: await center('ad-nav-right') };
  ok('the four step buttons are on the page, each pressable where it is drawn',
     whole.l?.own && whole.r?.own && (await center('ad-nav-up'))?.own && (await center('ad-nav-down'))?.own,
     JSON.stringify(whole));
  ok('…◀ and ▶ are off while the whole record is in view', whole.l.off && whole.r.off, JSON.stringify(whole));
  // Each at its own end of its own track, the way a scrollbar's arrows are,
  // and none on a track. The track ends are read off the navigators as drawn:
  // the strip's through its own viewBox (the plot's left margin is 64), the
  // vertical one off its track rect.
  const sx = await page.evaluate(() => {
    const r = id => document.getElementById(id).getBoundingClientRect();
    const ov = document.getElementById('ad-ov'), ovr = ov.getBoundingClientRect();
    const m = ov.getScreenCTM();
    const pt = ov.createSVGPoint(); pt.x = 64; pt.y = 0;
    const trackStart = pt.matrixTransform(m).x;
    const track = document.querySelector('#ad-vov rect[rx="3"]').getBoundingClientRect();
    const vov = r('ad-vov');
    const L = r('ad-nav-left'), R = r('ad-nav-right'), U = r('ad-nav-up'), D = r('ad-nav-down');
    const inY = (b, c) => b.top >= c.top - 0.5 && b.bottom <= c.bottom + 0.5;
    const inX = (b, c) => b.left >= c.left - 0.5 && b.right <= c.right + 0.5;
    return {
      left:  L.left >= ovr.left && L.right <= trackStart && inY(L, ovr),
      right: R.left >= ovr.right && inY(R, ovr) && Math.abs((R.top + R.bottom) / 2 - (L.top + L.bottom) / 2) < 1,
      up:    U.top >= vov.top && U.bottom <= track.top && inX(U, vov),
      down:  D.top >= track.bottom && D.bottom <= vov.bottom && inX(D, vov),
      // …with the track still running exactly as far as the plot does.
      plot: (() => {
        const svg = document.getElementById('ad-svg'), c = document.querySelector('#ad-clip rect');
        const y0 = +c.getAttribute('y'), y1 = y0 + +c.getAttribute('height');
        const m = svg.getScreenCTM();
        return { top: new DOMPoint(0, y0).matrixTransform(m).y, bottom: new DOMPoint(0, y1).matrixTransform(m).y };
      })(),
      track: { top: track.top, bottom: track.bottom },
    };
  });
  ok('…◀ is at the left end of the strip, before its track starts', sx.left, JSON.stringify(sx));
  ok('…▶ is past its right end, level with ◀', sx.right, JSON.stringify(sx));
  ok('…▲ is at the top of the vertical navigator, above its track', sx.up, JSON.stringify(sx));
  ok('…▼ is at the bottom, below its track', sx.down, JSON.stringify(sx));
  ok('…and the vertical track still starts and ends where the plot does',
     Math.abs(sx.plot.top - sx.track.top) < 1.5 && Math.abs(sx.plot.bottom - sx.track.bottom) < 1.5,
     JSON.stringify({ plot: sx.plot, track: sx.track }));

  await page.evaluate(() => {
    const A = window.ArroData, s = A.ad.series[0];
    const t0 = s.t[0], t1 = s.t[s.n - 1];
    A.ad.view = { t0: t0 + (t1 - t0) * 0.4, t1: t0 + (t1 - t0) * 0.6 };
    A.repaint();
  });
  await page.waitForTimeout(60);
  const mid = await vw();
  ok('…and on once the window is inside the record',
     !(await center('ad-nav-left')).off && !(await center('ad-nav-right')).off);
  await press('ad-nav-right');
  const once = await vw();
  const step = (mid.view.t1 - mid.view.t0) * 0.2;
  ok('▶ moves the window a fifth of its width later',
     Math.abs(once.view.t0 - mid.view.t0 - step) < 2 && Math.abs(once.view.t1 - mid.view.t1 - step) < 2,
     JSON.stringify({ mid: mid.view, once: once.view }));
  await page.evaluate(() => window.ArroData.undo());
  const undone = await vw();
  ok('…and Undo puts it back', JSON.stringify(undone.view) === JSON.stringify(mid.view),
     JSON.stringify({ mid: mid.view, undone: undone.view }));
  await press('ad-nav-left');
  const left = await vw();
  ok('◀ moves it a fifth earlier', Math.abs(mid.view.t0 - left.view.t0 - step) < 2,
     JSON.stringify({ mid: mid.view, left: left.view }));
  for (let i = 0; i < 100 && !(await center('ad-nav-right')).off; i++) await press('ad-nav-right');
  const end = await vw();
  const endBtn = await center('ad-nav-right');
  ok('▶ pressed until it stops leaves the last reading at the right edge, not past it',
     endBtn.off && end.view.t1 === end.rec1, JSON.stringify({ end: end.view, rec1: end.rec1 }));
  await press('ad-nav-right');
  ok('…and one more press does nothing', JSON.stringify((await vw()).view) === JSON.stringify(end.view));

  // Up and down: the window back in the middle, the axis on Auto, so the box
  // on the vertical navigator is inside the track with room either way.
  await page.evaluate(() => {
    const A = window.ArroData, s = A.ad.series[0];
    const t0 = s.t[0], t1 = s.t[s.n - 1];
    A.setY('auto');
    A.ad.view = { t0: t0 + (t1 - t0) * 0.4, t1: t0 + (t1 - t0) * 0.6 };
    A.repaint();
  });
  await page.waitForTimeout(60);
  const yb = await page.evaluate(() => {
    const ad = window.ArroData.ad;
    return { yMode: ad.yMode, up: document.getElementById('ad-nav-up').getAttribute('aria-disabled'),
             down: document.getElementById('ad-nav-down').getAttribute('aria-disabled') };
  });
  const upOn = yb.up === 'false', downOn = yb.down === 'false';
  ok('▲ or ▼ is on with the window inside the record\'s range', upOn || downOn, JSON.stringify(yb));
  const dir = upOn ? 'up' : 'down';
  await page.focus(`#ad-nav-${dir}`);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(60);
  const y1 = await page.evaluate(() => {
    const ad = window.ArroData.ad;
    return { yMode: ad.yMode, yMin: +ad.yMin, yMax: +ad.yMax, focus: document.activeElement?.id };
  });
  ok(`${dir === 'up' ? '▲' : '▼'} takes the axis to Fixed and keeps the focus on the button`,
     y1.yMode === 'manual' && y1.focus === `ad-nav-${dir}`, JSON.stringify(y1));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(60);
  const y2 = await page.evaluate(() => ({ yMin: +window.ArroData.ad.yMin, yMax: +window.ArroData.ad.yMax }));
  const ystep = (y1.yMax - y1.yMin) * 0.2 * (dir === 'up' ? 1 : -1);
  ok('…and the next press moves the range a fifth of its height that way, same height',
     Math.abs(y2.yMin - y1.yMin - ystep) <= Math.abs(ystep) * 0.01 + 1e-3
       && Math.abs((y2.yMax - y2.yMin) - (y1.yMax - y1.yMin)) <= (y1.yMax - y1.yMin) * 0.01,
     JSON.stringify({ y1, y2, ystep }));
  // ↑ and ↓ on the chart are ▲ and ▼, focus kept on the chart. Back the way
  // the two presses came first, where there is a whole step of room, then
  // forward again to where they left it.
  await page.focus('#ad-stage');
  const k0 = await page.evaluate(() => ({ yMin: +window.ArroData.ad.yMin }));
  await page.keyboard.press(dir === 'up' ? 'ArrowDown' : 'ArrowUp');
  await page.waitForTimeout(60);
  const k1 = await page.evaluate(() => ({ yMin: +window.ArroData.ad.yMin, focus: document.activeElement?.id }));
  ok(`${dir === 'up' ? '↓' : '↑'} on the chart moves the range a step the other way`,
     Math.abs(k0.yMin - k1.yMin - ystep) <= Math.abs(ystep) * 0.02 + 1e-3 && k1.focus === 'ad-stage',
     JSON.stringify({ k0, k1, ystep }));
  await page.keyboard.press(dir === 'up' ? 'ArrowUp' : 'ArrowDown');
  await page.waitForTimeout(60);
  const k2 = await page.evaluate(() => ({ yMin: +window.ArroData.ad.yMin }));
  ok(`…and ${dir === 'up' ? '↑' : '↓'} brings it back`, Math.abs(k2.yMin - k0.yMin) <= Math.abs(ystep) * 0.02 + 1e-3,
     JSON.stringify({ k0, k2 }));
  for (let i = 0; i < 100 && !(await center(`ad-nav-${dir}`)).off; i++) await press(`ad-nav-${dir}`);
  ok(`…and ${dir === 'up' ? '▲' : '▼'} turns off at the end of the record's range`,
     (await center(`ad-nav-${dir}`)).off);
  await page.evaluate(() => window.ArroData.resetView());
  await page.waitForTimeout(60);
  ok('Reset puts the axis back to Auto', (await vw()).yMode === 'auto');
  await page.evaluate(() => {
    const A = window.ArroData, s = A.ad.series[0];
    const t0 = s.t[0], t1 = s.t[s.n - 1];
    A.ad.view = { t0: t0 + (t1 - t0) * 0.4, t1: t0 + (t1 - t0) * 0.6 };
    A.repaint();
  });
  await page.focus('#ad-stage');
  await page.keyboard.press(dir === 'up' ? 'ArrowUp' : 'ArrowDown');
  await page.waitForTimeout(60);
  const kf = await page.evaluate(() => ({ yMode: window.ArroData.ad.yMode, focus: document.activeElement?.id }));
  ok('…and the first arrow key from Auto takes it to Fixed with the chart still focused',
     kf.yMode === 'manual' && kf.focus === 'ad-stage', JSON.stringify(kf));
  await page.evaluate(() => window.ArroData.resetView());

  ok('nothing threw', errors.length === 0, errors.join(' | '));

  await context.close();
} finally {
  await browser.close();
  await server.close();
}

console.log(failures
  ? `\nFAIL — ${failures} check(s) failed.`
  : '\nPASS — the navigator handles answer the pointer where they are drawn, the\n'
    + '       wheel pans sideways and steps evenly, and both the balloon and the\n'
    + '       callout say what the reading did either side of itself; every mark\n'
    + '       kind has its own tick and its own cap; and the demo picker loads\n'
    + '       Tyalgum with its preset; filters are per series; Undo steps back;\n'
    + '       and the step buttons move each window a fifth, stopping at the ends.');
process.exit(failures ? 1 : 0);
