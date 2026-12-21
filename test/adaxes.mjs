// The Arrow chart's vertical axes: as many as the traces need, each with its
// own strip of sliders (maximum, minimum, and a datum that moves the whole
// range), a ◆ a trace that slides just that trace, and a fold button that
// hides it all again.
//
// Two traces plot at heights nowhere near each other — a level near 5–12 m and
// a rain total near 200–260 mm — which is the case that asked for this: line
// them up by hand, without the chart pretending its figures still read true.
// So this checks the things that would quietly stop being so:
//
//   · the default chart opens with its sliders showing and each trace on a left
//     axis of its own (Left, Left 2), a ▾ under each to fold it;
//   · the axis picker offers "new" axes and putting traces on them draws one
//     column of figures each, in the trace's colour, moving the plot in to hold
//     them — and unfolding the strips widens each column, folding them undoes it;
//   · dragging a ◆ slides one trace (and says it has, on the chart and on the
//     trace's card) without touching the readings, and double-click puts it back;
//   · dragging a strip's grips and box set an axis's range — the left one
//     through the toolbar's own Fixed boxes, the others on their own;
//   · every slide is one step of Undo, and "Reset axes" puts all of it back;
//   · the comparison panes follow the same scales and slides.
//
//   node --run adaxes      (or: npm run adaxes)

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

function csv(unit, f) {
  const rows = [['Reading', 'Receive', 'Value', 'Unit', 'Data Quality', 'Raw Value']];
  const t0 = Date.UTC(2026, 1, 1);
  for (let i = 0; i < 120; i++) {
    const v = f(i);
    const t = new Date(t0 + i * 900000).toISOString().slice(0, 19).replace('T', ' ');
    rows.push([t, t, v.toFixed(3), unit, 'A', Math.round(v * 1000)]);
  }
  return rows.map(r => r.join(',')).join('\n');
}
const LEVEL = csv('m', i => 5 + 7 * Math.sin(Math.PI * i / 119) ** 2);
const RAIN  = csv('mm', i => 200 + 60 * i / 119);

const server = await startServer();
const browser = await launchBrowser();
const errors = [];

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await applyNetworkPolicy(page, server.origin);
  page.on('pageerror', e => errors.push(e.stack || e.message));

  await page.goto(server.origin + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => typeof state !== 'undefined' && !!state.data && Array.isArray(state.data.stations),
    null, { timeout: LOAD_TIMEOUT });
  await page.evaluate(async ({ a, b }) => {
    switchTab('arrodata');
    await new Promise(r => setTimeout(r, 60));
    ArroData.importFiles([new File([a], 'level.csv', { type: 'text/csv' }),
                          new File([b], 'rain.csv',  { type: 'text/csv' })]);
  }, { a: LEVEL, b: RAIN });
  await page.waitForFunction(() => window.ArroData.ad.series.length === 2, null, { timeout: LOAD_TIMEOUT });
  await page.waitForTimeout(250);

  const keys = await page.evaluate(() => ArroData.ad.series.map(s => s.key));
  const [kL, kR] = keys;   // level, rain

  // What the chart has drawn, read back off its own SVG.
  const read = () => page.evaluate(() => {
    const svg = document.getElementById('ad-svg');
    const texts = [...svg.querySelectorAll('text')].map(t => ({
      x: +t.getAttribute('x'), anchor: t.getAttribute('text-anchor') || 'start',
      fill: t.getAttribute('fill'), s: t.textContent.trim() }));
    const spines = [...svg.querySelectorAll('line.ad-spine')].map(l => +l.getAttribute('x1'));
    const strips = document.querySelectorAll('#ad-axctl .ad-axt').length;
    const folds = [...document.querySelectorAll('#ad-axctl .ad-axt-fold')].map(b => b.getAttribute('aria-expanded'));
    const dias = document.querySelectorAll('#ad-axctl .ad-axt-dia').length;
    const ad = ArroData.ad;
    return { texts, spines, strips, folds, dias, yMode: ad.yMode, yMin: ad.yMin, yMax: ad.yMax,
             axes: JSON.parse(JSON.stringify(ad.axes)), off: ad.series.map(s => s.off),
             undo: ad.undo.length, axis: ad.series.map(s => s.axis) };
  });
  const box = sel => page.evaluate(s => { const r = document.querySelector(s)?.getBoundingClientRect();
    return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height } : null; }, sel);

  // ── the default chart ──
  let r = await read();
  const leftTicks = r.texts.filter(t => t.anchor === 'end' && /^[\d.,]+$/.test(t.s));
  ok('each trace starts on a left axis of its own: two columns of figures, 140 and 58 px in',
    JSON.stringify([...new Set(leftTicks.map(t => t.x))].sort((a, b) => a - b)) === '[58,140]', JSON.stringify(leftTicks.slice(0, 3)));
  ok('the sliders are on by default: a fold button, open, a strip and a ◆ for each axis',
    r.folds.length === 2 && r.folds.every(f => f === 'true') && r.strips === 2 && r.dias === 2, JSON.stringify(r));
  ok('the traces are on Left and Left 2', JSON.stringify(r.axis) === '["left","left2"]', JSON.stringify(r.axis));

  // ── the picker, and a second axis on each side ──
  const choices = await page.evaluate(k => [...document.querySelectorAll(`select[aria-label^="Vertical axis for"]`)]
    .map(s => [...s.options].map(o => o.textContent.trim())), kL);
  ok('the axis picker offers each axis in use, and a new one on each side',
    ['Left', 'Left 2', 'Left 3 (new)', 'Right (new)'].every(c => choices[0].includes(c)), JSON.stringify(choices));

  await page.evaluate(k => ArroData.setAxis(k, 'right'), kR);
  await page.waitForTimeout(100);
  r = await read();
  ok('sending the rain right draws a second column of figures in its colour, and a second fold button',
    r.spines.length === 2 && r.folds.length === 2 && r.folds.every(f => f === 'true')
    && r.texts.some(t => t.anchor === 'start' && /^[\d.,]+$/.test(t.s) && /^#|^rgb|^var/.test(t.fill || '')),
    JSON.stringify({ sp: r.spines, f: r.folds }));

  await page.evaluate(k => ArroData.setAxis(k, 'left2'), kR);
  await page.waitForTimeout(100);
  r = await read();
  const lt2 = r.texts.filter(t => t.anchor === 'end' && /^[\d.,]+$/.test(t.s));
  ok('rain on Left 2 stacks a second column outward (82 px each with the strips open)',
    r.spines.length === 2 && new Set(lt2.map(t => t.x)).size === 2 && Math.max(...lt2.map(t => t.x)) === 140 && Math.min(...lt2.map(t => t.x)) === 58,
    JSON.stringify([...new Set(lt2.map(t => t.x))]));
  await page.evaluate(k => ArroData.setAxis(k, 'right'), kR);
  await page.waitForTimeout(100);

  // ── fold the strips, and unfold them ──
  await page.evaluate(() => ArroData.toggleAxCtl());
  await page.waitForTimeout(120);
  r = await read();
  const narrow = r.spines.slice();
  ok('Sliders in the toolbar folds every strip away: columns back to 58 px, spines at 64',
    r.strips === 0 && r.dias === 0 && r.folds.every(f => f === 'false') && narrow.includes(64), JSON.stringify(r.folds) + r.strips + narrow);
  await page.evaluate(() => ArroData.toggleAxCtl());
  await page.waitForTimeout(120);
  r = await read();
  ok('and again unfolds them: a track and box per axis and a ◆ per trace',
    r.strips === 2 && r.dias === 2 && r.folds.every(f => f === 'true'), JSON.stringify(r.folds) + r.strips + r.dias);
  ok('unfolded, each column is 24 px wider — the left spine moved in', r.spines.some(x => x > 64), JSON.stringify(r.spines));

  // ── slide the rain with its ◆ ──
  const dRain = await box(`#ad-axctl .ad-axt-dia[data-key="${kR}"]`);
  const undo0 = r.undo;
  await page.mouse.move(dRain.x, dRain.y);
  await page.mouse.down();
  await page.mouse.move(dRain.x, dRain.y - 60, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  r = await read();
  ok('dragging the rain\'s ◆ up slides the rain up — a positive shift — and leaves the level alone',
    r.off[1] > 0 && !r.off[0], JSON.stringify(r.off));
  ok('the axis it is on held its range while it moved (it was taken off Auto)',
    r.axes.right && r.axes.right.fix === true && parseFloat(r.axes.right.max) > parseFloat(r.axes.right.min), JSON.stringify(r.axes));
  ok('the chart says it is shifted, in the trace\'s colour, so it cannot pass for a true reading',
    r.texts.some(t => /rain.*shifted \+/.test(t.s)), JSON.stringify(r.texts.filter(t => /shifted/.test(t.s))));
  ok('the trace\'s card says so too, with a way back',
    await page.evaluate(() => /shifted/.test(document.getElementById('ad-side')?.textContent || '')));
  ok('the readings themselves are untouched', await page.evaluate(() => {
    const s = ArroData.ad.series[1]; return Math.abs(s.v[0] - 200) < 1e-6; }));
  ok('and the slide was one step of Undo', r.undo === undo0 + 1, `${undo0} → ${r.undo}`);

  // ── the datum box pans the axis, the grips resize it ──
  const track = await box('#ad-axctl .ad-axt-box[data-ax="left"]');
  const gMax = await box('#ad-axctl .ad-axt-g--max[data-ax="left"]');
  await page.mouse.move(gMax.x, gMax.y);
  await page.mouse.down();
  await page.mouse.move(gMax.x, gMax.y + 25, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  r = await read();
  ok('dragging the left axis\'s top grip sets its maximum — through the toolbar\'s own Fixed boxes',
    r.yMode === 'manual' && parseFloat(r.yMax) > parseFloat(r.yMin), `${r.yMode} ${r.yMin}..${r.yMax}`);
  const before = [parseFloat(r.yMin), parseFloat(r.yMax)];
  const mid = await box('#ad-axctl .ad-axt-box[data-ax="left"]');
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x, mid.y - 18, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  r = await read();
  const after = [parseFloat(r.yMin), parseFloat(r.yMax)];
  ok('dragging the box up moves the whole range up without changing its size (the datum)',
    after[0] > before[0] && Math.abs((after[1] - after[0]) - (before[1] - before[0])) < 1e-3 * (before[1] - before[0]),
    `${before} → ${after}`);
  const gMin = await box('#ad-axctl .ad-axt-g--min[data-ax="right"]');
  await page.mouse.move(gMin.x, gMin.y);
  await page.mouse.down();
  await page.mouse.move(gMin.x, gMin.y - 20, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  r = await read();
  ok('the right axis keeps its own range, apart from the toolbar\'s',
    r.axes.right.fix && parseFloat(r.axes.right.max) > parseFloat(r.axes.right.min) && r.yMode === 'manual', JSON.stringify(r.axes));

  // ── the comparison panes follow ──
  await page.evaluate(() => { const d = document.getElementById('ad-compare'); d.open = true; ArroData.compareToggle(d); });
  await page.waitForTimeout(150);
  ok('the comparison panes draw both traces against their own scales, slid',
    await page.evaluate(() => ['ad-cmp-raw', 'ad-cmp-filt'].every(id => document.getElementById(id).querySelectorAll('path[stroke-linejoin]').length >= 2)));

  // ── put it back ──
  await page.mouse.dblclick((await box(`#ad-axctl .ad-axt-dia[data-key="${kR}"]`)).x, (await box(`#ad-axctl .ad-axt-dia[data-key="${kR}"]`)).y);
  await page.waitForTimeout(100);
  r = await read();
  ok('double-clicking a ◆ puts that trace back', !r.off[1], JSON.stringify(r.off));

  await page.evaluate(k => ArroData.setShift(k, '1.5'), kL);
  r = await read();
  ok('a shift can be typed on the trace\'s card as well', r.off[0] === 1.5, JSON.stringify(r.off));
  await page.evaluate(() => ArroData.resetAxes());
  await page.waitForTimeout(100);
  r = await read();
  ok('Reset axes puts every range, and every slid trace, back',
    r.yMode === 'auto' && !r.off.some(Boolean) && !Object.values(r.axes).some(a => a.fix), JSON.stringify(r));

  // ── fold one axis by its own button: the others stay ──
  await page.click('#ad-axctl .ad-axt-fold[data-ax="right"]');
  await page.waitForTimeout(100);
  r = await read();
  ok('a fold button closes just its own axis', r.strips === 1 && r.folds.join() === 'true,false', JSON.stringify(r.folds) + r.strips);
  await page.click('#ad-axctl .ad-axt-fold[data-ax="right"]');
  await page.waitForTimeout(100);

  // ── the eye on each trace's card ──
  await page.evaluate(k => ArroData.setShift(k, '2'), kR);
  const eye = await box(`.ad-series:nth-of-type(2) .ad-eye`);
  ok('each trace card has an eye button, pressed while the trace is shown', !!eye
    && await page.evaluate(() => [...document.querySelectorAll('.ad-eye')].every(b => b.getAttribute('aria-pressed') === 'true')));
  await page.mouse.click(eye.x, eye.y);
  await page.waitForTimeout(120);
  r = await read();
  ok('hiding a trace takes its axis away (one fold button left) but keeps its axis and shift',
    r.folds.length === 1 && r.axis[1] === 'right' && r.off[1] === 2, JSON.stringify(r));
  await page.mouse.click(eye.x, eye.y);
  await page.waitForTimeout(120);
  r = await read();
  ok('showing it again brings the axis back as it was', r.folds.length === 2 && r.off[1] === 2, JSON.stringify(r));
  await page.evaluate(k => ArroData.setShift(k, 0), kR);

  // ── the keyboard ──
  await page.focus(`#ad-axctl .ad-axt-dia[data-key="${kL}"]`);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(100);
  r = await read();
  ok('arrow keys slide a focused ◆ too', r.off[0] > 0, JSON.stringify(r.off));

  ok('nothing threw', errors.length === 0, errors.join('\n'));
} catch (e) {
  failures++;
  console.log('  FAIL', e.stack || e);
} finally {
  await browser.close();
  await server.close?.();
}

console.log(failures
  ? `\nFAIL — ${failures} check(s) failed\n`
  : '\nPASS — vertical axes stack outward, their sliders and ◆ markers set ranges and slide traces, and fold away\n');
process.exit(failures ? 1 : 0);
