/* ==========================================================================
   jasonyxu.us — lang-ui.js  (floating liquid-glass language switcher)
   --------------------------------------------------------------------------
   Bottom-right "文A" glass button. Scrolls away (down) and glides back (up),
   opens a four-language menu, remembers the choice through JX.setLang().
   ES5, no dependencies, no framework. Keyboard + screen-reader friendly.
   ========================================================================== */
(function (window, document) {
  'use strict';

  if (!window.JX) return;
  if (document.querySelector('.jx-lang-dock')) return; // already mounted

  var BADGE = { en: 'EN', 'zh-Hans': '简', 'zh-Hant': '繁', ja: '日' };
  var ORDER = ['zh-Hans', 'zh-Hant', 'ja', 'en']; // menu order: 中文, 日本語, English
  var ARIA = 'Language / 語言 / 言語';
  var dock, btn, badge, menu, items, open = false, hidden = false;

  function el(tag, cls, attrs) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (attrs) for (var k in attrs) if (attrs.hasOwnProperty(k)) n.setAttribute(k, attrs[k]);
    return n;
  }

  function build() {
    dock = el('div', 'jx-lang-dock', { 'data-i18n-skip': '', translate: 'no' });

    menu = el('div', 'jx-lang-menu', { role: 'menu', hidden: 'hidden', 'aria-label': ARIA });
    items = [];

    for (var i = 0; i < ORDER.length; i++) {
      (function (code) {
        var b = el('button', 'jx-lang-item', { type: 'button', role: 'menuitemradio', 'data-lang': code });
        var label = el('span', 'jx-lang-item-label');
        label.textContent = window.JX.label(code);
        var tick = el('span', 'jx-lang-item-tick', { 'aria-hidden': 'true' });
        tick.textContent = '✓';
        b.appendChild(label);
        b.appendChild(tick);
        b.addEventListener('click', function (ev) {
          ev.preventDefault();
          choose(code);
        }, false);
        menu.appendChild(b);
        items.push(b);
      })(ORDER[i]);
    }

    btn = el('button', 'jx-lang-btn', {
      type: 'button',
      'aria-haspopup': 'true',
      'aria-expanded': 'false',
      'aria-label': ARIA,
      title: ARIA
    });

    var glyph = el('span', 'jx-lang-glyph', { 'aria-hidden': 'true' });
    var wen = el('span', 'jx-lang-wen');
    wen.textContent = '文';
    var a = el('span', 'jx-lang-a');
    a.textContent = 'A';
    glyph.appendChild(wen);
    glyph.appendChild(a);

    badge = el('span', 'jx-lang-badge', { 'aria-hidden': 'true' });
    badge.textContent = BADGE[window.JX.getLang()] || 'EN';

    btn.appendChild(glyph);
    btn.appendChild(badge);

    dock.appendChild(menu);
    dock.appendChild(btn);
    document.body.appendChild(dock);

    btn.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      toggle(!open);
    }, false);

    document.addEventListener('click', function (ev) {
      if (open && dock && !dock.contains(ev.target)) toggle(false);
    }, false);

    document.addEventListener('keydown', function (ev) {
      if (!open) return;
      if (ev.key === 'Escape' || ev.keyCode === 27) {
        toggle(false);
        try { btn.focus(); } catch (e) { /* ignore */ }
      }
    }, false);

    menu.addEventListener('keydown', function (ev) {
      var idx = items.indexOf(document.activeElement);
      if (idx < 0) return;
      var next = -1;
      if (ev.key === 'ArrowDown' || ev.keyCode === 40) next = (idx + 1) % items.length;
      if (ev.key === 'ArrowUp' || ev.keyCode === 38) next = (idx - 1 + items.length) % items.length;
      if (next > -1) {
        ev.preventDefault();
        items[next].focus();
      }
    }, false);
  }

  function sync() {
    var cur = window.JX.getLang();
    if (badge) badge.textContent = BADGE[cur] || 'EN';
    for (var i = 0; i < items.length; i++) {
      var on = items[i].getAttribute('data-lang') === cur;
      items[i].setAttribute('aria-checked', on ? 'true' : 'false');
      if (on) items[i].setAttribute('data-current', 'true');
      else items[i].removeAttribute('data-current');
    }
  }

  function toggle(next) {
    open = next;
    if (!menu || !btn) return;
    if (open) {
      menu.removeAttribute('hidden');
      btn.setAttribute('aria-expanded', 'true');
      dock.className = 'jx-lang-dock is-open' + (hidden ? ' is-hidden' : '');
      var cur = null;
      for (var i = 0; i < items.length; i++) if (items[i].getAttribute('data-current') === 'true') cur = items[i];
      try { (cur || items[0]).focus(); } catch (e) { /* ignore */ }
    } else {
      menu.setAttribute('hidden', 'hidden');
      btn.setAttribute('aria-expanded', 'false');
      dock.className = 'jx-lang-dock' + (hidden ? ' is-hidden' : '');
    }
  }

  function choose(code) {
    toggle(false);
    window.JX.setLang(code);
    sync();
  }

  /* ------------------------------------------------------- scroll dock */

  var lastY = window.pageYOffset || 0, ticking = false, THRESHOLD = 8, BASE_HIDE = 120;

  function setHidden(next) {
    if (next === hidden || !dock) return;
    hidden = next;
    dock.className = 'jx-lang-dock' + (open ? ' is-open' : '') + (hidden ? ' is-hidden' : '');
  }

  function onScroll() {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(function () {
      var y = window.pageYOffset || document.documentElement.scrollTop || 0;
      var dy = y - lastY;
      if (Math.abs(dy) > THRESHOLD) {
        if (dy > 0 && y > BASE_HIDE) setHidden(true);   // scrolling down → get out of the way
        else if (dy < 0) setHidden(false);              // scrolling up   → glide back
        lastY = y;
      }
      if (y <= 4) setHidden(false);
      ticking = false;
    });
  }

  function mount() {
    // Never render the dock inside the widget iframes that the site embeds.
    try { if (window.top && window.self !== window.top) return; } catch (e) { return; }
    build();
    sync();
    window.JX.on(sync);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, false);
  } else {
    mount();
  }
})(window, document);
