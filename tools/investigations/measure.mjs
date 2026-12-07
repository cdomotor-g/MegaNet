#!/usr/bin/env node
// Flood-Net — how full each printed sheet of an investigation is.
//
//   node tools/investigations/measure.mjs 04
//
// Prints the height of each .sheet under print styles, at the width an A4 page
// leaves inside its margins. A sheet of about 1,035 px or less has printed on
// one page so far; pdf.mjs is the final word (it fails a report over three
// pages). Quicker than printing when trimming a page to fit.
//
// Needs Playwright's Chromium, as pdf.mjs does (CHROMIUM_PATH for your own).

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = path.join(ROOT, 'investigations');

function playwright() {
  const req = createRequire(import.meta.url);
  try { return req('playwright'); } catch (_) { /* the test suite's copy */ }
  const test = createRequire(path.join(ROOT, 'test', 'package.json'));
  try { return test('playwright'); } catch (_) { /* it lists only playwright-core */ }
  return test('playwright-core');
}

const nn = process.argv[2];
const files = fs.readdirSync(DIR).filter(f => /^\d{4}-\d{2}-[a-z0-9-]+\.html$/.test(f))
  .filter(f => !nn || new RegExp(`investigation\\s+${nn}\\b`, 'i').test(fs.readFileSync(path.join(DIR, f), 'utf8')));
if (!files.length) { console.error(`no investigation ${nn || ''} in investigations/`); process.exit(2); }

const { chromium } = playwright();
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  for (const f of files) {
    const page = await browser.newPage({ viewport: { width: 718, height: 1054 } });   // A4 less 10 mm margins, at 96 dpi
    await page.goto(pathToFileURL(path.join(DIR, f)).href);
    await page.emulateMedia({ media: 'print' });
    const h = await page.$$eval('.sheet', els => els.map(e => Math.round(e.getBoundingClientRect().height)));
    console.log(`${f}: sheets ${h.join(', ')} px (about 1,035 fits a page)`);
    await page.close();
  }
} finally {
  await browser.close();
}
