/* ==========================================================================
   jasonyxu.us — lang.js  (site-wide i18n runtime, ES5, no dependencies)
   --------------------------------------------------------------------------
   Loaded synchronously in <head> so the language is resolved before the first
   paint. Dictionaries are small JSON files fetched from
   assets/i18n/<page-key>.<lang>.json (synchronous XHR on first paint, so the
   visitor never sees a flash of English; async afterwards).

   Contract shared with scripts/i18n-extract.mjs:
     normalize(s) = s.replace(/\s+/g, ' ').trim()
     key(s)       = fnv1a32(utf8(normalize(s))) as 8 hex chars + '-' + bytes
   Missing keys fall back to the English source text — never to an empty string.

   Public API (window.JX):
     JX.getLang()          -> 'en' | 'zh-Hans' | 'zh-Hant' | 'ja'
     JX.setLang(code)      -> switch language, live, no reload
     JX.langs              -> supported language codes
     JX.label(code)        -> native label for the switcher
     JX.on(fn)             -> subscribe to language changes
   ========================================================================== */
(function (window, document) {
  'use strict';

  var LANGS = ['en', 'zh-Hans', 'zh-Hant', 'ja'];
  var LABELS = { en: 'English', 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', ja: '日本語' };
  var STORAGE_KEY = 'jx.lang';
  var CBA_STORAGE = 'cba.lang';
  var CBA_OUT = { en: 'en-us', 'zh-Hans': 'cn-zh', 'zh-Hant': 'cn-tw', 'ja': 'jp' };
  var CBA_IN = { 'en-us': 'en', 'cn-zh': 'zh-Hans', 'cn-tw': 'zh-Hant', jp: 'ja' };

  /* --------------------------------------------------------------- utils */

  function normalize(s) {
    return String(s).replace(/\s+/g, ' ').trim();
  }

  function key(s) {
    var bytes = [], i, c, c2, cp, h, hex;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c < 0x80) {
        bytes.push(c);
      } else if (c < 0x800) {
        bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      } else if (c < 0xd800 || c >= 0xe000) {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      } else {
        c2 = s.charCodeAt(++i);
        cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      }
    }
    h = 0x811c9dc5;
    for (i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    hex = h.toString(16);
    while (hex.length < 8) hex = '0' + hex;
    return hex + '-' + bytes.length;
  }

  function normalizeCode(code) {
    if (!code) return null;
    var c = String(code).toLowerCase().replace(/_/g, '-');
    if (LANGS.indexOf(c) > -1) return c;
    if (c === 'zh' || c === 'zh-cn' || c === 'zh-sg' || c === 'zh-my' || c === 'zh-hans') return 'zh-Hans';
    if (c === 'zh-tw' || c === 'zh-hk' || c === 'zh-mo' || c === 'zh-hant') return 'zh-Hant';
    if (c === 'ja' || c === 'ja-jp') return 'ja';
    if (c.indexOf('en') === 0) return 'en';
    if (c.indexOf('zh') === 0) return /tw|hk|mo|hant/.test(c) ? 'zh-Hant' : 'zh-Hans';
    if (c.indexOf('ja') === 0) return 'ja';
    return null;
  }

  /* ------------------------------------------------------- page identity */

  function scriptBase() {
    var s = document.currentScript;
    if (!s) {
      var all = document.getElementsByTagName('script');
      for (var i = 0; i < all.length; i++) {
        if (/assets\/js\/lang\.js/.test(all[i].src || '')) s = all[i];
      }
    }
    var src = (s && s.src) || '';
    var cut = src.indexOf('assets/js/lang.js');
    return cut > -1 ? src.slice(0, cut) : '/';
  }

  function pageKey() {
    var p = window.location.pathname || '/';
    p = p.replace(/^\/+/, '').replace(/\.html?$/i, '');
    if (p === '' || /(^|\/)index$/i.test(p)) p = p.replace(/index$/i, '');
    var segs = p.split('/').filter(function (x) { return x; });
    if (!segs.length) return 'index';
    return segs.join('__');
  }

  var CBA_MODE = /^\/cognitive-biases(\/|$)/.test(window.location.pathname || '');

  /* -------------------------------------------------------- resolution */

  function fromQuery() {
    var m = (window.location.search || '').match(/[?&]lang=([^&#]+)/);
    if (!m) return null;
    return normalizeCode(decodeURIComponent(m[1]));
  }

  function fromStorage() {
    try {
      return normalizeCode(window.localStorage.getItem(STORAGE_KEY));
    } catch (e) { return null; }
  }

  function fromBrowser() {
    var nav = navigator.languages || [navigator.language || 'en'];
    for (var i = 0; i < nav.length; i++) {
      var n = normalizeCode(nav[i]);
      if (n) return n;
    }
    return 'en';
  }

  function resolveLang() {
    if (CBA_MODE) {
      try {
        var cba = window.localStorage.getItem(CBA_STORAGE);
        if (cba && CBA_IN[cba]) return CBA_IN[cba];
      } catch (e) { /* ignore */ }
      return fromQuery() || fromBrowser();
    }
    return fromQuery() || fromStorage() || fromBrowser();
  }

  /* ---------------------------------------------------------- dict load */

  var BASE = scriptBase();
  /* Page source language. Most pages are authored in English; a few
     (childhood-trauma-study/*.html) are authored in Chinese. Those pages may
     ship an English dictionary too, so switching back to English shows real
     English instead of the Chinese source text. */
  var SRC_LANG = String(document.documentElement.getAttribute('lang') || 'en').toLowerCase();
  var NEEDS_EN = !/^en\b/.test(SRC_LANG);
  var cache = {};
  var state = {
    lang: 'en',
    dict: null,
    texts: [],
    attrs: [],
    /* <title> is still empty while this script runs in <head>; boot() fills it */
    title: document.title,
    desc: null,
    collected: false
  };

  function dictUrl(lang) {
    return BASE + 'assets/i18n/' + pageKey() + '.' + lang + '.json';
  }

  function commonUrl(lang) {
    return BASE + 'assets/i18n/_common.' + lang + '.json';
  }

  var rawCache = {};

  function getJSON(url, sync) {
    if (rawCache[url] !== undefined && sync) return rawCache[url];
    if (rawCache[url] === undefined) rawCache[url] = null;
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url, sync ? false : true);
      if (sync) {
        xhr.send(null);
        if (xhr.status === 200 || (xhr.status === 0 && xhr.responseText)) {
          rawCache[url] = JSON.parse(xhr.responseText);
        }
        return rawCache[url];
      }
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status === 200 || (xhr.status === 0 && xhr.responseText)) {
          try { rawCache[url] = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
        }
      };
      xhr.send(null);
    } catch (e) { /* ignore */ }
    return null;
  }

  /** Shared chrome dictionary + page dictionary, page entries winning. */
  function assemble(lang) {
    var common = getJSON(commonUrl(lang), true);
    var page = getJSON(dictUrl(lang), true);
    if (!common && !page) return null;
    var strings = {}, k;
    if (common && common.strings) {
      for (k in common.strings) if (common.strings.hasOwnProperty(k)) strings[k] = common.strings[k];
    }
    if (page && page.strings) {
      for (k in page.strings) if (page.strings.hasOwnProperty(k)) strings[k] = page.strings[k];
    }
    return { meta: (page && page.meta) || {}, strings: strings };
  }

  function fetchDict(lang, sync) {
    if (!lang) return null;
    if (lang === 'en' && !NEEDS_EN) return null;
    if (sync) {
      if (cache[lang] === undefined) cache[lang] = assemble(lang);
      return cache[lang];
    }
    if (cache[lang]) return cache[lang];
    var url = dictUrl(lang);
    var pending = 2, done = function () {
      if (--pending > 0) return;
      cache[lang] = assemble(lang);
      if (state.lang === lang) { state.dict = cache[lang]; apply(); }
    };
    try {
      var a = new XMLHttpRequest();
      a.open('GET', url, true);
      a.onreadystatechange = function () {
        if (a.readyState !== 4) return;
        if (a.status === 200 || (a.status === 0 && a.responseText)) {
          try { rawCache[url] = JSON.parse(a.responseText); } catch (e) { /* ignore */ }
        }
        done();
      };
      a.send(null);
      var b = new XMLHttpRequest();
      b.open('GET', commonUrl(lang), true);
      b.onreadystatechange = function () {
        if (b.readyState !== 4) return;
        if (b.status === 200 || (b.status === 0 && b.responseText)) {
          try { rawCache[commonUrl(lang)] = JSON.parse(b.responseText); } catch (e) { /* ignore */ }
        }
        done();
      };
      b.send(null);
    } catch (e) { /* ignore */ }
    return null;
  }

  /* --------------------------------------------------------- collection */

  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, CODE: 1, PRE: 1, SVG: 1, KBD: 1, SAMP: 1, TEXTAREA: 1 };

  function skippable(el) {
    while (el && el !== document.body) {
      if (el.nodeType === 1) {
        if (SKIP_TAGS[el.tagName]) return true;
        if (el.getAttribute && (el.getAttribute('data-i18n-skip') !== null || el.getAttribute('translate') === 'no')) return true;
        if (el.className && typeof el.className === 'string' && /(^|\s)jx-lang-(dock|menu|btn)(\s|$)/.test(el.className)) return true;
      }
      el = el.parentNode;
    }
    return false;
  }

  function collect() {
    if (state.collected || !document.body) return;
    state.collected = true;

    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
    var node;
    while ((node = walker.nextNode())) {
      var raw = node.nodeValue;
      if (!raw || !normalize(raw)) continue;
      if (skippable(node.parentNode)) continue;
      state.texts.push({ n: node, p: node.parentNode, o: raw, k: key(normalize(raw)) });
    }

    var ATTRS = ['alt', 'title', 'aria-label', 'placeholder'];
    var els = document.body.getElementsByTagName('*');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (SKIP_TAGS[el.tagName] || skippable(el.parentNode)) continue;
      for (var j = 0; j < ATTRS.length; j++) {
        var v = el.getAttribute(ATTRS[j]);
        if (v && normalize(v)) {
          state.attrs.push({ el: el, a: ATTRS[j], o: v, k: key(normalize(v)) });
        }
      }
    }

    var md = document.querySelector('meta[name="description"]');
    state.desc = md ? { el: md, o: md.getAttribute('content') } : null;
  }

  /* -------------------------------------------------------------- apply */

  function apply() {
    if (CBA_MODE) return;
    var dict = state.dict;
    var map = dict && dict.strings ? dict.strings : null;

    var i, rec, lead, trail, t;
    writer = true;
    for (i = 0; i < state.texts.length; i++) {
      rec = state.texts[i];
      t = map ? map[rec.k] : undefined;
      var val = t === undefined ? rec.o : t;
      /* A third-party script (e.g. GSAP SplitText on .js-split headings) may
         replace our text nodes with its own markup. Rewrite the owning element
         instead so a language switch still takes effect. */
      if (!rec.n.parentNode) {
        var host = rec.p;
        if (host && host.parentNode && host.querySelector && host.querySelector('[class*="split-word"]')) {
          host.textContent = val;
          if (host.firstChild) { rec.n = host.firstChild; rec.p = host; }
        }
        continue;
      }
      lead = rec.o.match(/^\s*/)[0];
      trail = rec.o.match(/\s*$/)[0];
      rec.n.nodeValue = (t === undefined ? rec.o : lead + t + trail);
    }
    for (i = 0; i < state.attrs.length; i++) {
      rec = state.attrs[i];
      t = map ? map[rec.k] : undefined;
      rec.el.setAttribute(rec.a, t === undefined ? rec.o : t);
    }

    var meta = (dict && dict.meta) || {};
    document.title = meta.title || state.title || document.title;
    if (state.desc) {
      var d = meta.description;
      state.desc.el.setAttribute('content', d === undefined ? state.desc.o : d);
    }
    document.documentElement.lang = state.lang === 'en' ? 'en' : state.lang;
    document.documentElement.setAttribute('data-lang', state.lang);
    writer = false;
  }

  /* ------------------------------------------- live DOM (JS-injected UI) */

  /* Content written by page scripts after the first collect() (search boxes,
     notices, floating controls) has no dictionary key yet. Absorb it so those
     strings follow the language switch too. */
  var writer = false;
  var observer = null;

  function seenText(node) {
    for (var i = 0; i < state.texts.length; i++) if (state.texts[i].n === node) return true;
    return false;
  }
  function seenAttr(el, a) {
    for (var i = 0; i < state.attrs.length; i++) if (state.attrs[i].el === el && state.attrs[i].a === a) return true;
    return false;
  }

  var LIVE_ATTRS = ['alt', 'title', 'aria-label', 'placeholder'];

  function absorb(root) {
    if (!state.collected || !root) return 0;
    var added = 0, i, j, els = [];
    if (root.nodeType === 1) els.push(root);
    if (root.querySelectorAll) {
      var all = root.querySelectorAll('*');
      for (i = 0; i < all.length; i++) els.push(all[i]);
    }
    for (i = 0; i < els.length; i++) {
      var el = els[i];
      if (SKIP_TAGS[el.tagName] || skippable(el)) continue;
      for (j = 0; j < LIVE_ATTRS.length; j++) {
        var v = el.getAttribute(LIVE_ATTRS[j]);
        if (!v || !normalize(v) || seenAttr(el, LIVE_ATTRS[j])) continue;
        state.attrs.push({ el: el, a: LIVE_ATTRS[j], o: v, k: key(normalize(v)) });
        added++;
      }
    }
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    var node;
    while ((node = walker.nextNode())) {
      var raw = node.nodeValue;
      if (!raw || !normalize(raw)) continue;
      if (skippable(node.parentNode)) continue;
      if (seenText(node)) continue;
      state.texts.push({ n: node, p: node.parentNode, o: raw, k: key(normalize(raw)) });
      added++;
    }
    return added;
  }

  function observe() {
    if (observer || !window.MutationObserver || !document.body) return;
    observer = new MutationObserver(function (records) {
      if (writer) return;
      var added = 0, i, j;
      for (i = 0; i < records.length; i++) {
        var r = records[i];
        if (r.type === 'childList') {
          for (j = 0; j < r.addedNodes.length; j++) added += absorb(r.addedNodes[j]);
        } else if (r.type === 'characterData') {
          added += absorb(r.target);
        }
      }
      if (added) apply();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  /* ------------------------------------------------------------- events */

  var listeners = [];
  function fire() {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](state.lang); } catch (e) { /* ignore */ }
    }
  }

  /* --------------------------------------------------------------- init */

  state.lang = resolveLang();

  if (CBA_MODE) {
    // The Cognitive Bias Atlas keeps its own engine (cba.lang / data-i18n keys).
    // Only sync <html lang> and expose a mapped API, never rewrite its markup.
    document.documentElement.lang = state.lang === 'en' ? 'en' : state.lang;
    document.documentElement.setAttribute('data-lang', state.lang);
  } else if (state.lang !== 'en' || NEEDS_EN) {
    // synchronous fetch in <head>: no flash of the source language before paint
    state.dict = fetchDict(state.lang, true);
    document.documentElement.setAttribute('data-lang', state.lang);
  } else {
    document.documentElement.setAttribute('data-lang', 'en');
  }

  function boot() {
    if (CBA_MODE) { fire(); return; }
    if (!state.title) state.title = document.title;
    collect();
    observe();
    if (state.lang !== 'en' && !state.dict) {
      state.dict = fetchDict(state.lang, false);
      fire(); // UI label updates immediately; text follows when the file lands
      return;
    }
    apply();
    fire();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, false);
  } else {
    boot();
  }

  /* ---------------------------------------------------------------- API */

  var JX = window.JX = window.JX || {};

  JX.langs = LANGS.slice();
  JX.label = function (code) { return LABELS[code] || LABELS.en; };
  JX.getLang = function () { return state.lang; };
  JX.storageKey = STORAGE_KEY;
  JX._key = key; // exposed for QA parity tests with scripts/i18n-extract.mjs
  JX.isCba = CBA_MODE;

  JX.setLang = function (code) {
    var next = normalizeCode(code) || 'en';
    if (CBA_MODE) {
      try { window.localStorage.setItem(CBA_STORAGE, CBA_OUT[next] || 'en-us'); } catch (e) { /* ignore */ }
      var url = window.location.pathname + '?lang=' + encodeURIComponent(CBA_OUT[next] || 'en-us') + (window.location.hash || '');
      window.location.href = url;
      return next;
    }
    try { window.localStorage.setItem(STORAGE_KEY, next); } catch (e) { /* ignore */ }
    if (next === state.lang && state.collected) { fire(); return next; }
    state.lang = next;
    var nd = (next === 'en' && !NEEDS_EN) ? null : fetchDict(next, false);
    if (!nd && (next !== 'en' || NEEDS_EN)) {
      // dictionary still in flight: keep the current text, apply when it lands
      collect();
      fire();
      return next;
    }
    state.dict = nd;
    collect();
    apply();
    fire();
    return next;
  };

  JX.on = function (fn) {
    if (typeof fn === 'function') listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i > -1) listeners.splice(i, 1);
    };
  };

  // stamp for debugging / QA
  JX.version = '1.0.0';
  JX.pageKey = CBA_MODE ? 'cba' : pageKey();
})(window, document);
