#!/usr/bin/env node
/* ==========================================================================
   i18n-extract.mjs — jasonyxu.us static i18n source extractor
   --------------------------------------------------------------------------
   Pure static site: no build step, no framework. This script is a *developer
   tool*, not part of the deployed pipeline. It is idempotent and safe to run
   repeatedly.

   What it does
   1. Scans every .html page of the site (excluding subtrees with their own
      i18n engine).
   2. Emits, per page, a *source skeleton* under assets/i18n/_source/<key>.json
      listing every translatable string (text nodes + alt / title / aria-label /
      placeholder attributes + <title> and meta description) together with the
      stable key the runtime uses to look the string up.
   3. Emits assets/i18n/_manifest.json: page keys, string counts and, when a
      dictionary already exists, which languages are complete.
   4. With --inject, inserts (or repairs) the stylesheet / script tags that
      load the language system into each HTML page, using a path relative to
      that page so sub-directory pages keep working. Pages that already ship
      their own language engine or switcher (cognitive-biases subtree,
      data-lang-switch / data-i18n / cba.lang / page-local switchLang()) are
      detected and skipped, and any previously injected tags are removed from
      them.

   Key contract (must stay in sync with assets/js/lang.js)
     normalize(s)  = s.replace(/\s+/g, ' ').trim()
     key(s)        = fnv1a32(utf8(normalize(s))) as 8 lowercase hex chars
                     + '-' + utf8ByteLength(normalize(s))
   Only the normalized form is hashed, so indentation and line wrapping in the
   markup never change a key.

   Usage
     node scripts/i18n-extract.mjs                 # report + write skeletons
     node scripts/i18n-extract.mjs --inject        # also inject <link>/<script>
     node scripts/i18n-extract.mjs --check         # report only, write nothing
   ========================================================================== */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const I18N_DIR = path.join(ROOT, 'assets', 'i18n');
const SRC_DIR = path.join(I18N_DIR, '_source');

const LANGS = ['zh-Hans', 'zh-Hant', 'ja']; // en is the authored source
// Subtrees with their own language engine (cba.lang / cn-zh, cn-tw, en-us, jp).
const SKIP_DIRS = new Set(['.git', 'node_modules', 'cognitive-biases', '_source']);
// Elements whose text is never translated.
const SKIP_TAGS = ['script', 'style', 'noscript', 'code', 'pre', 'svg', 'kbd', 'samp', 'textarea'];
const ATTRS = ['alt', 'title', 'aria-label', 'placeholder'];

// Pages that already ship their own language engine / switcher must NOT get the
// global floating switcher: a second control would fight the page's own state
// (?lang= routing, cba.lang storage, its own <select>/<button>). Detection is
// intentionally structural (signatures in the markup), not a hard-coded list, so
// new self-managed pages are excluded automatically.
const OWN_DIRS = ['cognitive-biases']; // cba.lang + en-us/cn-zh/cn-tw/jp paths
const OWN_ENGINE_SIGS = [
  [/data-lang-switch/i, 'data-lang-switch host element'],
  [/data-i18n(?=[\s=>])/i, 'data-i18n bindings'],
  [/\bcba\.lang\b/, 'cba.lang storage key'],
  [/function\s+switchLang\b|\bswitchLang\s*\(/, 'page-local switchLang()'],
  [/\bsetLang\s*=\s*function|\bfunction\s+setLang\s*\(/, 'page-local setLang()'],
  [/id=["'](?:langSwitch|languageSwitch|langToggle|lang-toggle)["']/i, 'page-local language toggle element'],
  [/class=["'][^"']*\blang-switch-btn\b/i, 'page-local language switch button'],
];

/** Returns a human-readable reason when the page manages languages itself. */
function ownLanguageEngine(absFile, html) {
  const rel = path.relative(ROOT, absFile).replace(/\\/g, '/');
  for (const dir of OWN_DIRS) {
    if (rel === dir || rel.startsWith(dir + '/')) return `own engine subtree: ${dir}/`;
  }
  for (const [re, why] of OWN_ENGINE_SIGS) {
    if (re.test(html)) return why;
  }
  return null;
}

// Assets owned by the global switcher. Removed from self-managed pages.
const STRIP_TAGS = [
  /[ \t]*<link[^>]*href=["'][^"']*assets\/css\/lang\.css["'][^>]*>[ \t]*\r?\n?/gi,
  /[ \t]*<script[^>]*src=["'][^"']*assets\/js\/lang-ui\.js["'][^>]*>\s*<\/script>[ \t]*\r?\n?/gi,
  /[ \t]*<script[^>]*src=["'][^"']*assets\/js\/lang\.js["'][^>]*>\s*<\/script>[ \t]*\r?\n?/gi,
];

const args = new Set(process.argv.slice(2));
const INJECT = args.has('--inject');
const CHECK = args.has('--check');

/* ---------------------------------------------------------------- helpers */

function normalize(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}

function utf8Bytes(s) {
  return Buffer.from(s, 'utf8');
}

function key(s) {
  const bytes = utf8Bytes(s);
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(16).padStart(8, '0') + '-' + bytes.length;
}

function walk(dir, out = [], includeCba = false) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.well-known') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) && !(includeCba && entry.name === 'cognitive-biases')) continue;
      walk(full, out, includeCba);
    } else if (/\.html?$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Relative path -> page key. index pages use their directory name. */
function pageKey(absFile) {
  let rel = path.relative(ROOT, absFile).replace(/\\/g, '/').replace(/\.html?$/i, '');
  const segs = rel.split('/');
  if (segs[segs.length - 1] === 'index') {
    segs.pop();
    if (!segs.length) return 'index';
    return segs.join('__');
  }
  return segs.join('__');
}

function isTranslatable(src) {
  const s = normalize(src);
  if (!s) return false;
  if (s.length < 2) return false;
  if (/^[\d\s.,:;%/()\-–—+×*#&@'"!?·…]+$/.test(s)) return false; // numbers / punctuation
  if (/^(https?:|\/\/|www\.)/i.test(s)) return false;
  if (/^[\w.-]+@[\w.-]+$/.test(s)) return false; // e-mail
  return true;
}

/** Strip the parts of the document we never translate. */
function bodyOf(html) {
  const m = html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i);
  let body = m ? m[1] : html;
  body = body.replace(/<!--[\s\S]*?-->/g, ' ');
  for (const tag of SKIP_TAGS) {
    body = body.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), ' ');
    body = body.replace(new RegExp(`<${tag}\\b[^>]*\\/>`, 'gi'), ' '); // self-closing <svg .../>
  }
  return body;
}

function decodeEntities(s) {
  const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ldquo: '\u201c', rdquo: '\u201d', lsquo: '\u2018', rsquo: '\u2019', mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', rarr: '\u2192', larr: '\u2190', middot: '\u00b7', copy: '\u00a9', reg: '\u00ae', trade: '\u2122', times: '\u00d7', divide: '\u00f7', minus: '\u2212', deg: '\u00b0', laquo: '\u00ab', raquo: '\u00bb', bull: '\u2022', sect: '\u00a7', para: '\u00b6', plusmn: '\u00b1', ge: '\u2265', le: '\u2264', ne: '\u2260', '#39': "'", '#8217': '\u2019', '#8216': '\u2018', '#8220': '\u201c', '#8221': '\u201d', '#8212': '\u2014', '#8211': '\u2013', '#8230': '\u2026' };
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (all, ent) => {
    if (map[ent]) return map[ent];
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : all;
    }
    return all;
  });
}

/* ------------------------------------------------------------- extraction */

function extractFrom(html) {
  const found = new Map(); // key -> { s, kinds: Set, n }
  const add = (raw, kind) => {
    const s = normalize(decodeEntities(raw));
    if (!isTranslatable(s)) return;
    const k = key(s);
    const rec = found.get(k) || { s, kinds: new Set(), n: 0 };
    rec.kinds.add(kind);
    rec.n++;
    found.set(k, rec);
  };

  // <title> and meta description / og:* live in <head>; capture before slicing.
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const desc = html.match(/<meta\s+name=["']description["'][^>]*content=["']([^"']*)["']/i)
    || html.match(/<meta\s+content=["']([^"']*)["'][^>]*name=["']description["']/i);

  const body = bodyOf(html);

  // attributes
  const attrRe = new RegExp(`\\s(${ATTRS.join('|')})\\s*=\\s*("([^"]*)"|'([^']*)')`, 'gi');
  let am;
  while ((am = attrRe.exec(body))) {
    const val = am[3] !== undefined ? am[3] : am[4];
    add(val, 'attr:' + am[1].toLowerCase());
  }

  // text nodes: split on tags so each chunk is a leaf text run
  const chunks = body.split(/<[^>]*>/);
  for (const chunk of chunks) add(chunk, 'text');

  return {
    title: title ? normalize(decodeEntities(title[1])) : '',
    description: desc ? normalize(decodeEntities(desc[1])) : '',
    items: [...found.entries()]
      .map(([k, v]) => ({ k, s: v.s, n: v.n, kinds: [...v.kinds].sort() }))
      .sort((a, b) => a.s.localeCompare(b.s)),
  };
}

/* --------------------------------------------------------------- injection */

function relPrefix(absFile) {
  const depth = path.relative(ROOT, path.dirname(absFile)).split(path.sep).filter(Boolean).length;
  return depth ? '../'.repeat(depth) : './';
}

/* <link> + <script src=lang.js> go into <head> so the language is resolved
   before first paint; lang-ui.js goes last in <body>. */
function inject(html, absFile) {
  const p = relPrefix(absFile);
  let out = html;

  if (!out.includes('assets/css/lang.css')) {
    const link = `<link rel="stylesheet" href="${p}assets/css/lang.css">`;
    const lastCss = [...out.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]*>/gi)].pop();
    if (lastCss) {
      const at = lastCss.index + lastCss[0].length;
      out = out.slice(0, at) + '\n  ' + link + out.slice(at);
    } else {
      out = out.replace(/<\/head>/i, link + '\n</head>');
    }
  }

  if (!out.includes('assets/js/lang.js')) {
    const js = `<script src="${p}assets/js/lang.js"></script>`;
    const cssAt = out.indexOf('assets/css/lang.css');
    if (cssAt > -1) {
      const close = out.indexOf('>', cssAt);
      const eol = out.indexOf('\n', close);
      out = out.slice(0, eol + 1) + '  ' + js + '\n' + out.slice(eol + 1);
    } else {
      out = out.replace(/<\/head>/i, js + '\n</head>');
    }
  }

  if (!out.includes('assets/js/lang-ui.js')) {
    const js = `<script src="${p}assets/js/lang-ui.js"></script>`;
    if (/<\/body>/i.test(out)) out = out.replace(/<\/body>/i, js + '\n</body>');
    else out += '\n' + js + '\n';
  }

  return out;
}

/* -------------------------------------------------------------------- main */

if (!fs.existsSync(SRC_DIR)) fs.mkdirSync(SRC_DIR, { recursive: true });

const DEFERRED = /^(articles__|childhood-trauma-study)/;
const files = walk(ROOT).sort();
const manifest = { generated: new Date().toISOString().slice(0, 10), pages: {}, totals: { pages: 0, strings: 0 } };
const perPage = new Map();
const keyPages = new Map(); // key -> Set(page)  (shared chrome detection)

for (const file of files) {
  const html = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const keyName = pageKey(file);
  const data = extractFrom(html);

  perPage.set(keyName, { rel, data });
  if (!DEFERRED.test(keyName)) {
    for (const it of data.items) {
      if (!keyPages.has(it.k)) keyPages.set(it.k, { s: it.s, pages: new Set() });
      keyPages.get(it.k).pages.add(keyName);
    }
  }

  const langsDone = {};
  for (const lang of LANGS) {
    const f = path.join(I18N_DIR, `${keyName}.${lang}.json`);
    langsDone[lang] = fs.existsSync(f);
  }

  manifest.pages[keyName] = {
    file: rel,
    strings: data.items.length,
    title: data.title,
    description: data.description,
    dict: langsDone,
  };
  manifest.totals.pages++;
  manifest.totals.strings += data.items.length;

  if (!CHECK) {
    fs.writeFileSync(
      path.join(SRC_DIR, `${keyName}.json`),
      JSON.stringify({ page: keyName, file: rel, title: data.title, description: data.description, strings: data.items }) + '\n',
    );
  }
}

// Chrome strings (nav / footer / social labels) recur on almost every page: one
// shared dictionary translates them once instead of once per page.
const SHARED_MIN_PAGES = 3;
// Phase-1 batch: root pages + gpts/* + assets/widgets/*. The long-form article
// and childhood-trauma-study trees are separate projects (phase 2) — they are
// still scanned so their skeletons exist, but they never define "shared chrome".
const shared = [...keyPages.entries()]
  .filter(([, v]) => v.pages.size >= SHARED_MIN_PAGES)
  .map(([k, v]) => ({ k, s: v.s, pages: v.pages.size }))
  .sort((a, b) => b.pages - a.pages || a.s.localeCompare(b.s));

if (!CHECK) {
  fs.writeFileSync(path.join(SRC_DIR, '_common.json'), JSON.stringify({ sharedMinPages: SHARED_MIN_PAGES, strings: shared }) + '\n');
}

if (!CHECK) {
  fs.writeFileSync(path.join(I18N_DIR, '_manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}

// ---- report
console.log(`pages scanned : ${manifest.totals.pages}`);
console.log(`strings       : ${manifest.totals.strings}`);
console.log(`shared chrome : ${shared.length} keys used on >=${SHARED_MIN_PAGES} pages`);
console.log('--- per page ---');
for (const [k, v] of [...perPage.entries()].sort((a, b) => b[1].data.items.length - a[1].data.items.length)) {
  const dict = LANGS.map(l => (fs.existsSync(path.join(I18N_DIR, `${k}.${l}.json`)) ? l : '–')).join(' ');
  console.log(String(v.data.items.length).padStart(4), ' ', k.padEnd(30), dict);
}

// ---- injection
if (INJECT) {
  let changed = 0;
  let stripped = 0;
  const excluded = [];
  const allFiles = walk(ROOT, [], true).sort();
  for (const file of allFiles) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const html = fs.readFileSync(file, 'utf8');
    const own = ownLanguageEngine(file, html);
    if (own) {
      let next = html;
      for (const re of STRIP_TAGS) next = next.replace(re, '');
      excluded.push(`${rel}  (${own})`);
      if (next !== html) {
        fs.writeFileSync(file, next);
        stripped++;
        console.log('removed global switcher from:', rel, '—', own);
      }
      continue;
    }
    const next = inject(html, file);
    if (next !== html) {
      fs.writeFileSync(file, next);
      changed++;
      console.log('injected:', rel);
    }
  }
  console.log(`injected pages: ${changed}/${allFiles.length - excluded.length}`);
  console.log(`self-managed pages excluded: ${excluded.length} (tags removed on ${stripped})`);
  for (const e of excluded) console.log('  -', e);
}
