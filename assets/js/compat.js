/* ============================================================
   compat.js — legacy browser shims
   build 20261214a · load in <head>, before main.js / lang.js

   Targets older Samsung Internet, iOS Safari, Android Chrome
   and iOS Chrome builds. Every shim is feature-detected, so
   modern engines take the zero-cost path.
   ============================================================ */
(function () {
  'use strict';

  var win = window;
  var doc = document;

  /* ---------- 1. NodeList / HTMLCollection forEach ---------- */
  if (win.NodeList && !NodeList.prototype.forEach) {
    NodeList.prototype.forEach = Array.prototype.forEach;
  }
  if (win.HTMLCollection && !HTMLCollection.prototype.forEach) {
    HTMLCollection.prototype.forEach = Array.prototype.forEach;
  }

  /* ---------- 2. Element.matches / closest ---------- */
  if (win.Element) {
    if (!Element.prototype.matches) {
      Element.prototype.matches =
        Element.prototype.msMatchesSelector ||
        Element.prototype.webkitMatchesSelector ||
        Element.prototype.mozMatchesSelector;
    }
    if (!Element.prototype.closest) {
      Element.prototype.closest = function (selector) {
        var node = this;
        while (node && node.nodeType === 1) {
          if (node.matches && node.matches(selector)) { return node; }
          node = node.parentElement || node.parentNode;
        }
        return null;
      };
    }
    if (!Element.prototype.remove) {
      Element.prototype.remove = function () {
        if (this.parentNode) { this.parentNode.removeChild(this); }
      };
    }
  }

  /* ---------- 3. Object.assign (Safari < 9, Chromium < 45) ---------- */
  if (typeof Object.assign !== 'function') {
    Object.assign = function (target) {
      if (target == null) { throw new TypeError('Cannot convert undefined or null to object'); }
      var to = Object(target);
      for (var i = 1; i < arguments.length; i++) {
        var src = arguments[i];
        if (src == null) { continue; }
        for (var key in src) {
          if (Object.prototype.hasOwnProperty.call(src, key)) { to[key] = src[key]; }
        }
      }
      return to;
    };
  }

  /* ---------- 4. Array.from ---------- */
  if (typeof Array.from !== 'function') {
    Array.from = function (arrayLike) {
      var out = [];
      if (arrayLike == null) { return out; }
      var len = arrayLike.length >>> 0;
      for (var i = 0; i < len; i++) { out.push(arrayLike[i]); }
      return out;
    };
  }

  /* ---------- 5. String / Array includes ---------- */
  if (!String.prototype.includes) {
    String.prototype.includes = function (search, start) {
      return this.indexOf(search, start || 0) !== -1;
    };
  }
  if (!Array.prototype.includes) {
    Array.prototype.includes = function (search, start) {
      return this.indexOf(search, start || 0) !== -1;
    };
  }

  /* ---------- 6. requestAnimationFrame ---------- */
  var raf = win.requestAnimationFrame || win.webkitRequestAnimationFrame || win.mozRequestAnimationFrame;
  var caf = win.cancelAnimationFrame || win.webkitCancelAnimationFrame || win.mozCancelAnimationFrame;
  if (!raf) {
    raf = function (cb) { return win.setTimeout(function () { cb(Date.now()); }, 16); };
    caf = function (id) { win.clearTimeout(id); };
  }
  win.requestAnimationFrame = raf;
  win.cancelAnimationFrame = caf;

  /* ---------- 7. matchMedia (Safari < 9.1) ---------- */
  if (!win.matchMedia) {
    win.matchMedia = function () {
      return {
        matches: false,
        media: '',
        addListener: function () {},
        removeListener: function () {},
        addEventListener: function () {},
        removeEventListener: function () {}
      };
    };
  }

  /* ---------- 8. IntersectionObserver (Safari < 12.1, Chromium < 51) ---------- */
  if (!('IntersectionObserver' in win)) {
    var IOFallback = function (callback) {
      this._callback = callback;
      this._targets = [];
    };
    IOFallback.prototype.observe = function (el) {
      var self = this;
      this._targets.push(el);
      win.setTimeout(function () {
        var entry = {
          target: el,
          isIntersecting: true,
          intersectionRatio: 1,
          boundingClientRect: el.getBoundingClientRect ? el.getBoundingClientRect() : {},
          time: Date.now()
        };
        try { self._callback([entry], self); } catch (e) {}
      }, 0);
    };
    IOFallback.prototype.unobserve = function () {};
    IOFallback.prototype.disconnect = function () {};
    IOFallback.prototype.takeRecords = function () { return []; };
    win.IntersectionObserver = IOFallback;
  }

  /* ---------- 9. :focus-visible fallback ---------- */
  var supportsFocusVisible = false;
  try {
    supportsFocusVisible = !!(win.CSS && window.CSS.supports && window.CSS.supports('selector(:focus-visible)'));
  } catch (e) {
    supportsFocusVisible = false;
  }
  if (!supportsFocusVisible) {
    var css = 'a:focus,button:focus,[role="button"]:focus,summary:focus,' +
      '.journey-stop-btn:focus,.jx-lang-btn:focus,.jx-lang-item:focus{' +
      'outline:2px solid #c9a227;outline-offset:3px}';
    var style = doc.createElement('style');
    style.type = 'text/css';
    if (style.styleSheet) { style.styleSheet.cssText = css; } else { style.appendChild(doc.createTextNode(css)); }
    (doc.head || doc.getElementsByTagName('head')[0] || doc.documentElement).appendChild(style);
  }

  /* ---------- 10. no CSS custom properties: hard floor colour ---------- */
  var supportsVars = false;
  try {
    supportsVars = !!(win.CSS && window.CSS.supports && window.CSS.supports('--x: 1'));
  } catch (e) {
    supportsVars = false;
  }
  if (!supportsVars) {
    doc.documentElement.className += ' no-cssvars';
  }
})();
