/* Quiet volume-spike scanner, Extra Add-on tab (#extra-addon, #volume alias).
   Data: data/volume-spikes.json from the daily build (US universe from
   chart files, India seed list live-fetched at build time), plus live
   custom scans through /api/volume_scan for any US or .NS/.BO symbol.
   Nothing is estimated in the browser; filters only narrow fetched rows. */
(function () {
  'use strict';
  var state = { events: [], coverage: null, generatedAt: null, sort: 'score', dir: -1, loaded: false, live: {} };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmtVol(v) { if (v == null) return 'N/A'; if (v >= 1e7) return (v / 1e7).toFixed(2) + ' Cr'; if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M'; if (v >= 1e3) return (v / 1e3).toFixed(0) + 'K'; return String(v); }
  function fmtPct(v) { return v == null ? 'pending' : (v >= 0 ? '+' : '') + Number(v).toFixed(1) + '%'; }
  function money(e) { return (e.currency === 'INR' ? '₹' : '$') + Number(e.price).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function ls(key, fallback) { try { var raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); } catch (err) { return fallback; } }
  function lsSet(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* keep working in memory */ } }

  function dayColorOf(e) { return e.dayColor || (e.dayChangePct > 0 ? 'green' : e.dayChangePct < 0 ? 'red' : 'flat'); }
  function dayBadge(e) {
    var color = dayColorOf(e);
    var arrow = color === 'green' ? '▲' : color === 'red' ? '▼' : '→';
    var label = color === 'green' ? 'Green day' : color === 'red' ? 'Red day' : 'Flat day';
    var vsOpen = e.closeVsOpenPct == null ? 'close vs open N/A' : 'close vs open ' + fmtPct(e.closeVsOpenPct);
    return '<span class="vs-badge vs-day ' + color + '" title="Spike day close vs prior close; ' + vsOpen + '">' + arrow + ' ' + label + ' ' + fmtPct(e.dayChangePct) + '</span><br><span class="muted">' + vsOpen + '</span>';
  }
  function filterEvents(events, f) {
    var cutoff = Date.now() - f.days * 86400000;
    return events.filter(function (e) {
      if (f.market !== 'ALL' && e.market !== f.market) return false;
      if (e.multiple20 < f.minMultiple) return false;
      if (Math.abs(e.dayChangePct) > f.maxDay) return false;
      if (f.direction !== 'ALL' && e.direction !== f.direction) return false;
      if (f.dayColor && f.dayColor !== 'ALL' && dayColorOf(e) !== f.dayColor) return false;
      if (new Date(e.date + 'T00:00:00Z').getTime() < cutoff) return false;
      if (f.query && (e.symbol + ' ' + (e.name || '')).toLowerCase().indexOf(f.query) === -1) return false;
      return true;
    });
  }
  function sortEvents(events, key, dir) {
    return events.slice().sort(function (a, b) {
      var av = a[key], bv = b[key];
      if (av == null) return 1; if (bv == null) return -1;
      return (av < bv ? -1 : av > bv ? 1 : 0) * dir;
    });
  }
  // Exposed for tests.
  window.__volumeSpike = { filterEvents: filterEvents, sortEvents: sortEvents, fmtVol: fmtVol, dayColorOf: dayColorOf, dayBadge: dayBadge };

  function coverageText() {
    if (!state.coverage) return 'Loading the latest scan…';
    var us = state.coverage.us || {}, india = state.coverage.india || {};
    var when = state.generatedAt ? new Date(state.generatedAt * 1000).toLocaleString() : 'unknown time';
    var usText = us.scanned ? ('US: ' + us.scanned.toLocaleString() + ' listed common stocks scanned')
      : 'US: full-universe scan lands with the next daily data build (chart files now carry volume)';
    var inText = 'India: ' + (india.seed || 0) + ' large liquid NSE seed symbols' +
      (india.failed && india.failed.length ? ' (' + india.failed.join(', ') + ' failed to fetch)' : '');
    return usText + '. ' + inText + '. Any other US, .NS or .BO symbol can be scanned live below. Scan built ' + when + '. Yahoo Finance delayed daily bars.';
  }

  function rowHtml(e) {
    var dirLabel = { breakout: '▲ Breakout', breakdown: '▼ Breakdown', flat: '→ Still flat', pending: '… Pending' }[e.direction] || e.direction;
    return '<tr data-symbol="' + esc(e.symbol) + '">' +
      '<td style="text-align:left"><strong>' + esc(e.symbol) + '</strong><br><span class="muted">' + esc(e.name || '') + '</span></td>' +
      '<td><span class="vs-badge">' + (e.market === 'IN' ? 'India' : 'US') + '</span></td>' +
      '<td>' + esc(e.date) + (e.spikeDays > 1 ? '<br><span class="muted">' + e.spikeDays + ' spike days</span>' : '') + '</td>' +
      '<td><strong>' + e.multiple20.toFixed(1) + '×</strong><br><span class="muted">' + e.multiple60.toFixed(1) + '× vs 60d</span></td>' +
      '<td>' + fmtVol(e.volume) + '<br><span class="muted">avg ' + fmtVol(e.avgVolume20) + '</span></td>' +
      '<td>' + money(e) + '<br>' + dayBadge(e) + '</td>' +
      '<td>' + fmtPct(e.follow5Pct) + '</td>' +
      '<td>' + fmtPct(e.follow20Pct) + '<br><span class="vs-badge ' + esc(e.direction) + '">' + dirLabel + '</span></td>' +
      '<td>' + fmtPct(e.sincePct) + '</td>' +
      '<td><span class="vs-score">' + e.score.toFixed(0) + '<span class="vs-score-track"><span class="vs-score-fill" data-w="' + Math.min(100, e.score) + '"></span></span></span></td>' +
      '<td><span class="vs-actions">' +
      '<button type="button" data-vs-chart="' + esc(e.symbol) + '" data-vs-date="' + esc(e.spikeDate || e.date) + '" data-vs-color="' + dayColorOf(e) + '">Chart</button>' +
      '<button type="button" data-vs-watch="' + esc(e.symbol) + '">Watch</button>' +
      '<button type="button" data-vs-alert="' + esc(e.symbol) + '" data-vs-price="' + (e.latestPrice || e.price) + '">Alert +5%</button>' +
      '</span></td></tr>';
  }

  function render() {
    var root = document.querySelector('#volumeRoot');
    if (!root) return;
    var f = {
      market: root.querySelector('#vsMarket').value,
      minMultiple: Number(root.querySelector('#vsMultiple').value),
      maxDay: Number(root.querySelector('#vsFlat').value),
      days: Number(root.querySelector('#vsWindow').value),
      direction: root.querySelector('#vsDirection').value,
      dayColor: root.querySelector('#vsDayColor') ? root.querySelector('#vsDayColor').value : 'ALL',
      query: root.querySelector('#vsQuery').value.trim().toLowerCase()
    };
    var rows = sortEvents(filterEvents(state.events, f), state.sort, state.dir);
    root.querySelector('#vsCoverage').textContent = coverageText();
    root.querySelector('#vsCount').textContent = rows.length + ' quiet spikes match. Score ranks spike size, flatness and persistence; it is not a buy signal.';
    root.querySelector('#vsBody').innerHTML = rows.length ? rows.map(rowHtml).join('')
      : '<tr><td colspan="11" style="text-align:left">No quiet spikes match these filters in the fetched data. Loosen the multiple or flatness, or scan a symbol live below.</td></tr>';
    root.querySelectorAll('.vs-score-fill').forEach(function (el) { el.style.width = el.dataset.w + '%'; el.style.display = 'block'; });
  }

  function chartSvg(series, eventDate, eventColor) {
    if (!series || series.length < 30) return '<p>No series returned for this symbol.</p>';
    var w = 960, h = 260, priceH = 160, volTop = 180, volH = 64;
    var closes = series.map(function (p) { return p[1]; });
    var vols = series.map(function (p) { return p[2]; });
    var min = Math.min.apply(null, closes), max = Math.max.apply(null, closes);
    var vmax = Math.max.apply(null, vols) || 1;
    var x = function (i) { return (i / (series.length - 1) * (w - 16) + 8).toFixed(1); };
    var y = function (c) { return (priceH - (c - min) / ((max - min) || 1) * (priceH - 16) + 8).toFixed(1); };
    var line = series.map(function (p, i) { return x(i) + ',' + y(p[1]); }).join(' ');
    var bw = Math.max(1, (w - 16) / series.length - 0.5);
    var bars = series.map(function (p, i) {
      var d = new Date(p[0] * 1000).toISOString().slice(0, 10);
      var bh = Math.max(1, p[2] / vmax * volH);
      var fill = d === eventDate ? (eventColor === 'green' ? '#059669' : eventColor === 'red' ? '#dc2626' : '#d97706') : '#64748b';
      return '<rect x="' + x(i) + '" y="' + (volTop + volH - bh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + bh.toFixed(1) + '" fill="' + fill + '"><title>' + d + ' volume ' + p[2].toLocaleString() + '</title></rect>';
    }).join('');
    return '<svg class="vs-chart" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Price line and daily volume bars, spike day highlighted">' +
      '<polyline points="' + line + '" fill="none" stroke="#2563eb" stroke-width="2"/>' + bars +
      '<text x="8" y="' + (volTop - 6) + '" font-size="12" fill="currentColor">Daily volume, spike day in ' + (eventColor === 'green' ? 'green' : eventColor === 'red' ? 'red' : 'amber') + ' (' + esc(eventDate) + ')</text></svg>';
  }

  function expandChart(button) {
    var symbol = button.dataset.vsChart, date = button.dataset.vsDate, color = button.dataset.vsColor;
    var tr = button.closest('tr');
    var next = tr.nextElementSibling;
    if (next && next.classList.contains('vs-detail')) { next.remove(); return; }
    var detail = document.createElement('tr');
    detail.className = 'vs-detail';
    detail.innerHTML = '<td colspan="11">Loading ' + esc(symbol) + ' price and volume…</td>';
    tr.after(detail);
    fetch('/api/volume_scan?symbols=' + encodeURIComponent(symbol) + '&series=1')
      .then(function (r) { if (!r.ok) throw new Error('scan unavailable'); return r.json(); })
      .then(function (data) {
        var result = (data.results || [])[0];
        detail.innerHTML = '<td colspan="11">' + chartSvg(result && result.series, date, color) + '</td>';
      })
      .catch(function () {
        detail.innerHTML = '<td colspan="11">Live chart unavailable right now. The table row still stands on the daily scan data.</td>';
      });
  }

  function watch(symbol) {
    if (/\.(NS|BO)$/.test(symbol)) {
      var saved = ls('northstar.v1.volumeSymbols', []);
      if (saved.indexOf(symbol) === -1) saved.push(symbol);
      lsSet('northstar.v1.volumeSymbols', saved);
      status(symbol + ' saved to your India scan list on this device.');
      return;
    }
    var favorites = ls('northstar.v1.favorites', []);
    if (favorites.indexOf(symbol) === -1) favorites.push(symbol);
    lsSet('northstar.v1.favorites', favorites);
    status(symbol + ' starred. It now sits in Watchlists.');
  }
  function alertHook(symbol, price) {
    var target = Math.round(price * 1.05 * 100) / 100;
    if (/\.(NS|BO)$/.test(symbol)) {
      var list = ls('northstar.v1.volumeAlerts', []);
      list.push({ symbol: symbol, side: 'above', price: target, createdAt: Date.now() });
      lsSet('northstar.v1.volumeAlerts', list);
      status('Breakout watch saved for ' + symbol + ' above ₹' + target.toLocaleString('en-IN') + '. India price alerts are stored on this device; live checking covers US alerts today.');
      return;
    }
    var alerts = ls('northstar.v1.alerts', []);
    alerts.push({ id: 'a' + Date.now(), ticker: symbol, side: 'above', price: target, triggered: false, createdAt: Date.now() });
    lsSet('northstar.v1.alerts', alerts);
    status('Alert created: ' + symbol + ' above $' + target.toFixed(2) + ', checked on quote refresh while Northstar is open.');
  }
  function status(text) {
    var el = document.querySelector('#vsStatus');
    if (el) el.textContent = text;
  }

  function liveScan(symbols) {
    status('Scanning ' + symbols.join(', ') + ' live…');
    return fetch('/api/volume_scan?symbols=' + encodeURIComponent(symbols.join(',')))
      .then(function (r) { if (!r.ok) throw new Error('scan failed'); return r.json(); })
      .then(function (data) {
        var found = [];
        (data.results || []).forEach(function (r) { found = found.concat(r.events || []); });
        var keys = {};
        state.events.forEach(function (e) { keys[e.symbol + e.date] = true; });
        found.forEach(function (e) { if (!keys[e.symbol + e.date]) state.events.push(e); });
        render();
        status(found.length + ' quiet spike(s) found live' +
          (data.failed && data.failed.length ? '; could not fetch ' + data.failed.join(', ') : '') + '.');
      })
      .catch(function () { status('Live scan unavailable right now. The daily scan table above still stands.'); });
  }

  function build() {
    var root = document.querySelector('#volumeRoot');
    if (!root || root.dataset.built) return;
    root.dataset.built = '1';
    var savedSymbols = ls('northstar.v1.volumeSymbols', ['BSE.NS']).join(', ');
    root.innerHTML =
      '<p class="vs-method">A quiet spike is volume at least 3× its prior 20-day average (2× vs 60-day) while price barely moves that day and is still flat five sessions later. ' +
      'That pattern can mean accumulation, a block trade, index rebalancing or news the price ignored, so treat it as a watchlist prompt, not a signal.</p>' +
      '<section class="vs-example" aria-labelledby="vsExampleTitle"><h2 id="vsExampleTitle">Example: BSE Ltd (BSE.NS)</h2>' +
      '<p>On 29 Sep 2026 BSE traded about 3.01 crore shares, 7.0× its 20-day average, closing ₹3,200, a <strong>▲ green day</strong> (+3.3% vs prior close) inside its ₹3,000–3,400 base. ' +
      'Five sessions later it was still in that base; by session +20 it was +9.4% (breakout), and the December chart shows it near ₹4,226, +6.91% on 18 Dec. ' +
      'The scanner below tracks that same shape across US and India names.</p></section>' +
      '<p class="vs-coverage" id="vsCoverage">Loading the latest scan…</p>' +
      '<form class="vs-scan" id="vsScanForm"><label>Scan symbols live (US or India, comma separated, max 25)' +
      '<input id="vsSymbols" value="' + esc(savedSymbols) + '" placeholder="BSE.NS, RELIANCE.NS, AAOI" autocomplete="off"></label>' +
      '<button class="button button-dark" type="submit">Scan now</button></form>' +
      '<div class="vs-filters" role="group" aria-label="Volume spike filters">' +
      '<label>Market<select id="vsMarket"><option value="ALL">US + India</option><option value="US">US only</option><option value="IN">India only</option></select></label>' +
      '<label>Min spike<select id="vsMultiple"><option value="3">3× average</option><option value="5">5× average</option><option value="8">8× average</option></select></label>' +
      '<label>Flatness<select id="vsFlat"><option value="3.5">Day move ≤3.5%</option><option value="2">Day move ≤2%</option><option value="1">Day move ≤1%</option></select></label>' +
      '<label>Date window<select id="vsWindow"><option value="180">Last 180 days</option><option value="90">Last 90 days</option><option value="30">Last 30 days</option></select></label>' +
      '<label>Direction<select id="vsDirection"><option value="ALL">All</option><option value="breakout">Breakout</option><option value="breakdown">Breakdown</option><option value="flat">Still flat</option><option value="pending">Pending</option></select></label>' +
      '<label>Spike day<select id="vsDayColor"><option value="ALL">Green + red</option><option value="green">▲ Green day</option><option value="red">▼ Red day</option><option value="flat">→ Flat day</option></select></label>' +
      '<label>Search<input id="vsQuery" type="search" placeholder="Ticker or company"></label></div>' +
      '<p class="vs-status" id="vsCount" aria-live="polite"></p><p class="vs-status" id="vsStatus" aria-live="polite"></p>' +
      '<div class="vs-table-wrap"><table class="vs-table"><caption class="muted">Quiet volume spikes. Activate a column heading to sort.</caption><thead><tr>' +
      [['symbol', 'Company'], ['market', 'Market'], ['date', 'Spike date'], ['multiple20', 'Volume spike'], ['volume', 'Volume'], ['price', 'Price at spike'], ['follow5Pct', '+5 sessions'], ['follow20Pct', '+20 sessions'], ['sincePct', 'Since spike'], ['score', 'Score']]
        .map(function (c) { return '<th scope="col"><button type="button" data-vs-sort="' + c[0] + '">' + c[1] + '</button></th>'; }).join('') +
      '<th scope="col">Actions</th></tr></thead><tbody id="vsBody"></tbody></table></div>';
    ['vsMarket', 'vsMultiple', 'vsFlat', 'vsWindow', 'vsDirection', 'vsDayColor'].forEach(function (id) {
      root.querySelector('#' + id).addEventListener('change', render);
    });
    root.querySelector('#vsQuery').addEventListener('input', render);
    root.querySelector('#vsScanForm').addEventListener('submit', function (event) {
      event.preventDefault();
      var symbols = root.querySelector('#vsSymbols').value.split(/[,\s]+/)
        .map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean).slice(0, 25);
      if (!symbols.length) { status('Enter at least one symbol, such as BSE.NS or AAOI.'); return; }
      lsSet('northstar.v1.volumeSymbols', symbols);
      liveScan(symbols);
    });
    root.addEventListener('click', function (event) {
      var sort = event.target.closest('[data-vs-sort]');
      if (sort) {
        var key = sort.dataset.vsSort;
        if (state.sort === key) state.dir *= -1; else { state.sort = key; state.dir = key === 'symbol' ? 1 : -1; }
        render(); return;
      }
      var chart = event.target.closest('[data-vs-chart]');
      if (chart) { expandChart(chart); return; }
      var watchBtn = event.target.closest('[data-vs-watch]');
      if (watchBtn) { watch(watchBtn.dataset.vsWatch); return; }
      var alertBtn = event.target.closest('[data-vs-alert]');
      if (alertBtn) alertHook(alertBtn.dataset.vsAlert, Number(alertBtn.dataset.vsPrice));
    });
    load();
  }

  function load() {
    if (state.loaded) { render(); return; }
    state.loaded = true;
    fetch('data/volume-spikes.json', { cache: 'default' })
      .then(function (r) { if (!r.ok) throw new Error('no scan file'); return r.json(); })
      .then(function (data) {
        state.events = data.events || [];
        state.coverage = data.coverage || null;
        state.generatedAt = data.generatedAt || null;
        render();
        profilePanel();
      })
      .catch(function () {
        state.coverage = { us: { scanned: 0 }, india: { seed: 0 } };
        render();
        status('Daily scan file not available yet. Live symbol scan above still works.');
      });
  }

  /* Profile markers: when a US profile with quiet spikes opens, show
     them under the price chart. Aggregate first, live scan as fallback. */
  function profilePanel() {
    var m = (location.hash || '').match(/^#profile-([A-Za-z0-9.\-]+)$/);
    if (!m) return;
    var symbol = m[1].toUpperCase();
    var chartPanel = document.querySelector('#profileView .chart-panel');
    if (!chartPanel || document.querySelector('#vsProfilePanel')) return;
    var events = state.events.filter(function (e) { return e.symbol === symbol; });
    if (!events.length) return;
    var panel = document.createElement('section');
    panel.id = 'vsProfilePanel';
    panel.className = 'vs-example vs-profile-panel';
    panel.innerHTML = '<h2>Quiet volume spikes</h2><p>' + events.map(function (e) {
      return '<strong>' + esc(e.date) + '</strong>: ' + e.multiple20.toFixed(1) + '× average volume at ' + money(e) +
        ', ' + dayBadge(e) + ', +20 sessions ' + fmtPct(e.follow20Pct) + ' (' + esc(e.direction) + ').';
    }).join('<br>') + '</p><p><a href="#extra-addon">Open the volume scanner in Extra Add-on</a></p>';
    chartPanel.after(panel);
  }

  document.addEventListener('DOMContentLoaded', build);
  if (document.readyState !== 'loading') build();
  window.addEventListener('hashchange', function () {
    if ((location.hash === '#extra-addon' || location.hash === '#volume')) { build(); load(); }
    setTimeout(profilePanel, 400);
  });
})();
