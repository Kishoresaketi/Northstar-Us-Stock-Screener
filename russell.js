// Russell index chips (screener), home index cards and profile badges.
// Membership comes from data/russell.json via window.__northstarRussell;
// counts are members present in the loaded universe, shown only once
// both files have actually loaded.
(function () {
  'use strict';
  var INDICES = [
    ['russell1000', 'Russell 1000', 'large and mid cap'],
    ['russell2000', 'Russell 2000', 'small cap'],
    ['russell3000', 'Russell 3000', '1000 + 2000'],
  ];
  function api() { return window.__northstarRussell; }
  function applyIndex(key, goScreener) {
    var select = document.querySelector('#russellIndex');
    if (select) { select.value = key; select.dispatchEvent(new Event('change', { bubbles: true })); }
    if (goScreener && location.hash !== '#screener') location.hash = '#screener';
    syncPressed();
  }
  function syncPressed() {
    var select = document.querySelector('#russellIndex');
    var current = select ? select.value : 'all';
    document.querySelectorAll('[data-russell-index]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.russellIndex === current));
    });
  }
  function sourceNote() {
    var a = api(), d = a && a.data();
    document.querySelectorAll('[data-russell-source]').forEach(function (el) {
      el.textContent = d
        ? 'Membership from iShares IWB/IWM ETF holdings as of ' + d.asOf +
          ', a proxy for FTSE Russell membership. Russell 3000 is the union of the 1000 and 2000. Counts are members in the Northstar universe.'
        : 'Russell membership loads with the data.';
    });
  }
  function render() {
    var a = api(); if (!a) return;
    var chips = document.querySelector('#russellChips');
    if (chips && !chips.children.length) {
      chips.innerHTML = INDICES.map(function (b) {
        return '<button type="button" class="cap-chip" data-russell-index="' + b[0] + '" aria-pressed="false">' +
          b[1] + ' <span>' + b[2] + '</span> <b data-russell-count="' + b[0] + '">…</b></button>';
      }).join('');
    }
    var home = document.querySelector('#homeRussell');
    if (home && !home.children.length) {
      home.innerHTML = INDICES.map(function (b) {
        return '<button type="button" class="cap-card" data-russell-index="' + b[0] + '" aria-pressed="false"><b>' +
          b[1] + '</b><span>' + b[2] + '</span><strong data-russell-count="' + b[0] + '">…</strong><small>companies</small></button>';
      }).join('');
    }
    var info = a.countsInUniverse();
    if (info.loaded) {
      document.querySelectorAll('[data-russell-count]').forEach(function (el) {
        el.textContent = (info.counts[el.dataset.russellCount] || 0).toLocaleString('en-US');
      });
    }
    sourceNote();
    syncPressed();
    renderProfileBadges();
  }
  function renderProfileBadges() {
    var badge = document.querySelector('#profileRussellBadge');
    var a = api(); if (!badge || !a) return;
    var m = /#profile-([A-Za-z.\-]+)/.exec(location.hash || '');
    if (!m) { badge.hidden = true; return; }
    var ticker = decodeURIComponent(m[1]).toUpperCase();
    var keys = a.of(ticker);
    if (!keys) { badge.hidden = true; return; }
    var d = a.data();
    badge.hidden = false;
    badge.innerHTML = keys.length
      ? keys.map(function (k) {
          var label = INDICES.find(function (b) { return b[0] === k; })[1];
          return '<span class="cap-badge russell-badge">' + label + '</span>';
        }).join(' ') + ' <span class="russell-asof">as of ' + d.asOf + '</span>'
      : '<span class="russell-asof">Not in Russell 1000/2000/3000 as of ' + d.asOf + '</span>';
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-russell-index]');
    if (!btn) return;
    applyIndex(btn.dataset.russellIndex, btn.classList.contains('cap-card'));
  });
  document.addEventListener('change', function (e) { if (e.target.id === 'russellIndex') syncPressed(); });
  document.addEventListener('northstar:russell-loaded', render);
  document.addEventListener('northstar:summary-loaded', render);
  window.addEventListener('hashchange', function () { render(); });
  document.addEventListener('DOMContentLoaded', function () {
    render();
    var a = api(); if (!a) return;
    a.load();
    // Home counts need the universe; only fetch it when the cards show.
    var home = document.querySelector('#homeRussell');
    if (home && 'IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        if (entries.some(function (en) { return en.isIntersecting; })) { io.disconnect(); a.ensureUniverse(); }
      }, { rootMargin: '200px' });
      io.observe(home);
    }
    var tickerEl = document.querySelector('#profileTicker');
    if (tickerEl && 'MutationObserver' in window) {
      new MutationObserver(renderProfileBadges).observe(tickerEl, { childList: true, characterData: true, subtree: true });
    }
  });
})();
