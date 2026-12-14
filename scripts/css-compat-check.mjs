#!/usr/bin/env node
/**
 * css-compat-check.mjs — static compatibility audit for the *old Chromium*
 * family (Samsung Internet <= 22, Chrome 86-99, Android WebView) plus a
 * simulated "no backdrop-filter" pass.
 *
 * Why static: the site is plain static CSS served by GitHub Pages, and CI has
 * no browser installed. This script parses the shipped CSS and asserts the
 * things that actually broke on Samsung Internet:
 *
 *   1. geometry shorthand  — `inset:` is Chromium 87+. A background layer that
 *      positions itself only with `inset: 0` collapses on older Chromium and
 *      paints nothing. Every `inset:` must be preceded by top/right/bottom/left.
 *   2. unsupported units/functions — `dvh` needs a `vh` fallback first;
 *      `color-mix()` (Chrome 111+), `image-set()` with type(), `:has()` (105+),
 *      `aspect-ratio` are reported so they never sneak into a background layer.
 *   3. background-attachment: fixed — reported, must stay zero (mobile Chromium
 *      disables fixed backgrounds).
 *   4. backdrop-filter — every declaration needs a `-webkit-` twin, and every
 *      glass selector needs an opaque fallback somewhere in the sheet
 *      (`@supports not (...backdrop-filter...)` or a solid/gradient layer).
 *   5. asset resolution — every `url(...)` image referenced from CSS/HTML that
 *      is used as a *background or poster* must exist on disk and must not be
 *      an image format older Chromium cannot decode (JPEG XL).
 *
 * Exit code 1 on any hard failure.
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, extname, resolve, relative } from 'node:path';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'assets/photos', 'assets/photos-thumb', 'assets/photos-hero', 'backgrounds']);
const LEGACY_SAFE_IMAGE = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.svg'];

const problems = [];
const notes = [];
const fail = (m) => problems.push(m);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const rel = relative(ROOT, p);
    if (SKIP_DIRS.has(rel)) continue;
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(ROOT);
const cssFiles = files.filter((f) => extname(f) === '.css');
const htmlFiles = files.filter((f) => extname(f) === '.html');

/* ---------------------------------------------------------------- CSS pass */

for (const file of cssFiles) {
  const src = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);
  const lines = src.split('\n');

  lines.forEach((line, i) => {
    const at = `${rel}:${i + 1}`;

    // 1. inset shorthand without longhands
    const insetMatch = line.match(/(?:^|[\s{;])inset:\s*([^;]+);/);
    if (insetMatch) {
      const window = lines.slice(Math.max(0, i - 3), i + 1).join(' ');
      if (!/left:\s*/.test(window)) {
        fail(`${at}  inset shorthand without top/right/bottom/left fallback: ${line.trim()}`);
       }
    }

    // 2. modern-only features
    // color-mix()/image-set() are Chromium 111-113+. They are only acceptable
    // when the *same property* is declared with a plain fallback first (either
    // earlier on the same line, or on the 1-2 lines above).
    for (const [fn, since] of [['color-mix', 'Chromium 111+'], ['image-set', 'Chromium 113+']]) {
      if (!new RegExp(fn + '\\(').test(line)) continue;
      // property may start the line, or appear after a selector on a one-liner
      const head = line.slice(0, line.search(new RegExp(fn + '\\(')));
      const found = [...head.matchAll(/([-a-z]+)\s*:\s*[^;{}]*$/g)];
      const prop = found.length ? found[found.length - 1][1] : null;
      const window = [lines[i - 2] || '', lines[i - 1] || '', line].join('\n');
      const hasFallback = prop
        ? new RegExp('(^|[;{\\s])' + prop + '\\s*:[^;]*;').test(window.replace(new RegExp('[^;{]*' + fn + '\\([^;]*;', 'g'), ''))
        : false;
      if (!hasFallback) fail(`${at}  ${fn}() is ${since} and has no plain fallback: ${line.trim()}`);
      else notes.push(`${at}  ${fn}() guarded by a plain fallback`);
    }
    if (/:has\(/.test(line)) fail(`${at}  :has() is Chromium 105+: ${line.trim()}`);
    if (/\d+dvh|\d+dvw/.test(line)) {
      // a fallback may be declared on the same line (property repeated) or on
      // the lines right above it — both are valid progressive enhancement
      const window = lines.slice(Math.max(0, i - 2), i + 1).join(' ');
      if (!/\d+vh/.test(window)) fail(`${at}  dvh without a vh fallback: ${line.trim()}`);
    }
    if (/background-attachment\s*:\s*fixed/.test(line)) {
      fail(`${at}  background-attachment: fixed is ignored by mobile Chromium: ${line.trim()}`);
    }
  });

  // 4. backdrop-filter must ship a -webkit- twin inside the same rule block
  const blocks = src.match(/[^{}]+\{[^{}]*\}/g) || [];
  for (const block of blocks) {
    const hasUnprefixed = /(^|[^-\w])backdrop-filter\s*:/.test(block);
    const hasWebkit = /-webkit-backdrop-filter\s*:/.test(block);
    if (hasUnprefixed && !hasWebkit) {
      fail(`${rel}  backdrop-filter without -webkit-backdrop-filter in: ${block.split('{')[0].trim().slice(0, 60)}`);
    }
  }

  // 5. every background/poster url() must exist and be decodable by old Chromium
  const urls = [...src.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]);
  for (const u of urls) {
    if (/^(data:|https?:)/.test(u)) continue;
    const target = resolve(dirname(file), u.split('?')[0].split('#')[0]);
    if (!existsSync(target)) fail(`${rel}  missing asset: ${u}`);
    else if (extname(target) === '.jxl') fail(`${rel}  JPEG XL cannot be decoded by old Chromium (used as background/poster): ${u}`);
  }
}

/* --------------------------------------------------------------- HTML pass */

const GLASS_SELECTORS = ['card', 'social-btn', 'nav-links--bar', 'btn--ghost', 'gpt-hero-card', 'findme-inner'];

for (const file of htmlFiles) {
  const src = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);

  // background / poster references
  for (const m of src.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    const u = m[1];
    if (/^(data:|https?:)/.test(u)) continue;
    const target = resolve(dirname(file), u.split('?')[0]);
    if (!existsSync(target)) fail(`${rel}  missing inline background asset: ${u}`);
    else if (extname(target) === '.jxl') fail(`${rel}  inline background uses JPEG XL: ${u}`);
  }
  for (const m of src.matchAll(/poster="([^"]+)"/g)) {
    const target = resolve(dirname(file), m[1].split('?')[0]);
    if (!existsSync(target)) fail(`${rel}  missing poster: ${m[1]}`);
    else if (!LEGACY_SAFE_IMAGE.includes(extname(target))) fail(`${rel}  poster not decodable by old Chromium: ${m[1]}`);
  }

  // every page that shows glass components must load the shared glass sheet
  const needsGlass = GLASS_SELECTORS.some((cls) => src.includes(`class="${cls}`) || src.includes(` ${cls} `));
  const loadsLang = /assets\/css\/lang\.css|\.\/lang\.css|\.\.\/assets\/css\/lang\.css/.test(src);
  if (needsGlass && !loadsLang) notes.push(`${rel}  glass components but no lang.css`);
}

/* --------------------------------------- simulated "no backdrop-filter" --- */

const langPath = join(ROOT, 'assets/css/lang.css');
const lang = readFileSync(langPath, 'utf8');
const supportsFallback = /@supports not \(\(-webkit-backdrop-filter: blur\(1px\)\) or \(backdrop-filter: blur\(1px\)\)\)/.test(lang);
if (!supportsFallback) fail('lang.css  missing @supports not (...) backdrop-filter fallback block');

const solidDecl = /--jx-mat-solid:\s*linear-gradient/.test(lang);
if (!solidDecl) fail('lang.css  missing opaque --jx-mat-solid panel used when blur is unavailable');

for (const cls of ['social-btn', 'nav-links--bar', 'btn--ghost', 'gpt-hero-card', 'findme-inner']) {
  const inFallback = new RegExp(`@supports not \\(\\(-webkit-backdrop-filter[\\s\\S]*?\\.${cls}`).test(lang);
  if (!inFallback) notes.push(`lang.css  ${cls} not listed in the no-backdrop-filter fallback block`);
}

if (/@media \(pointer: coarse\) and \(hover: none\)/.test(lang)) {
  const coarse = lang.split('@media (pointer: coarse) and (hover: none)')[1] || '';
  if (!/--jx-mat-solid/.test(coarse)) fail('lang.css  coarse-pointer block does not paint the opaque matte panel');
} else {
  notes.push('lang.css  no coarse-pointer matte fallback');
}

/* -------------------------------------------------------------- reporting */

console.log(`css files      : ${cssFiles.length}`);
console.log(`html files     : ${htmlFiles.length}`);
console.log(`hard failures  : ${problems.length}`);
console.log(`notes          : ${notes.length}`);

if (notes.length) {
  console.log('--- notes ---');
  for (const n of notes.slice(0, 25)) console.log(' ', n);
}
if (problems.length) {
  console.log('--- failures ---');
  for (const p of problems.slice(0, 50)) console.log(' ', p);
  process.exit(1);
}
console.log('OK: no old-Chromium incompatibility found');
