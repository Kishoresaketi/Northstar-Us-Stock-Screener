// Market-cap bucket chips (screener), home size cards and profile badge.
// Counts come from the loaded summary via window.__northstarCapBuckets;
// nothing is shown as a count until the data actually loads.
(function () {
  'use strict';
  var BUCKETS = [
    ['mega', 'Mega cap', '$200B+'], ['large', 'Large cap', '$10B-$200B'],
    ['mid', 'Mid cap', '$2B-$10B'], ['small', 'Small cap', '$300M-$2B'],
    ['micro', 'Micro cap', 'under $300M'], ['na', 'Size N/A', 'no market cap in data'],
  ];
  function api() { return window.__northstarCapBuckets; }
  function applyBucket(key, goScreener) {
    var select = document.querySelector('#marketCap');
    if (select) { select.value = key; select.dispatchEvent(new Event('change', { bubbles: true })); }
    if (goScreener && location.hash !== '#screener') location.hash = '#screener';
    syncPressed();
  }
  function syncPressed() {
    var select = document.querySelector('#marketCap');
    var current = select ? select.value : 'all';
    document.querySelectorAll('[data-cap-bucket]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.capBucket === current));
    });
  }
  function render() {
    var a = api(); if (!a) return;
    var info = a.counts();
    var chips = document.querySelector('#capBucketChips');
    if (chips && !chips.children.length) {
      chips.innerHTML = BUCKETS.map(function (b) {
        return '<button type="button" class="cap-chip" data-cap-bucket="' + b[0] + '" aria-pressed="false">' +
          b[1] + ' <span>' + b[2] + '</span> <b data-cap-count="' + b[0] + '">…</b></button>';
      }).join('');
    }
    var home = document.querySelector('#homeCapBuckets');
    if (home && !home.children.length) {
      home.innerHTML = BUCKETS.map(function (b) {
        return '<button type="button" class="cap-card" data-cap-bucket="' + b[0] + '" aria-pressed="false"><b>' +
          b[1] + '</b><span>' + b[2] + '</span><strong data-cap-count="' + b[0] + '">…</strong><small>companies</small></button>';
      }).join('');
    }
    if (info.loaded) {
      document.querySelectorAll('[data-cap-count]').forEach(function (el) {
        el.textContent = (info.counts[el.dataset.capCount] || 0).toLocaleString('en-US');
      });
    }
    syncPressed();
    renderProfileBadge();
  }
  function renderProfileBadge() {
    var badge = document.querySelector('#profileCapBadge');
    var tickerEl = document.querySelector('#profileTicker');
    var a = api(); if (!badge || !tickerEl || !a) return;
    var m = /#profile-([A-Za-z.\-]+)/.exec(location.hash || '');
    if (!m) { badge.hidden = true; return; }
    var ticker = decodeURIComponent(m[1]).toUpperCase();
    var cap = a.capOf(ticker);
    if (cap == null && !a.counts().loaded) { badge.hidden = true; return; }
    var b = a.of(cap);
    badge.hidden = false;
    badge.innerHTML = '<span class="cap-badge cap-' + b.key + '">' + b.label + '</span> ' + b.range;
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-cap-bucket]');
    if (!btn) return;
    applyBucket(btn.dataset.capBucket, btn.classList.contains('cap-card'));
  });
  document.addEventListener('change', function (e) { if (e.target.id === 'marketCap') syncPressed(); });
  document.addEventListener('northstar:summary-loaded', render);
  window.addEventListener('hashchange', function () { render(); });
  document.addEventListener('DOMContentLoaded', function () {
    render();
    // Home counts need the universe; loading it on home is the trade-off
    // for honest counts (summary is deferred elsewhere for speed), so
    // only fetch when the home bucket cards are actually on screen.
    var home = document.querySelector('#homeCapBuckets');
    if (home && 'IntersectionObserver' in window && api()) {
      var io = new IntersectionObserver(function (entries) {
        if (entries.some(function (en) { return en.isIntersecting; })) { io.disconnect(); api().ensureUniverse(); }
      }, { rootMargin: '200px' });
      io.observe(home);
    }
    var tickerEl = document.querySelector('#profileTicker');
    if (tickerEl && 'MutationObserver' in window) {
      new MutationObserver(renderProfileBadge).observe(tickerEl, { childList: true, characterData: true, subtree: true });
    }
  });
})();
