/* Quiet volume-spike scanner, Extra Add-on tab (#extra-addon, #volume alias).
   Data: data/volume-spikes.json from the daily build (US universe from
   chart files, India seed list live-fetched at build time), plus live
   custom scans through /api/volume_scan for any US or .NS/.BO symbol.
   Nothing is estimated in the browser; filters only narrow fetched rows. */
(function () {
  'use strict';
  var state = { events: [], coverage: null, generatedAt: null, sort: 'score', dir: -1, loaded: false, live: {}, model: null, modelFailed: false, loadPromise: null, scanInFlight: false };
  // P0 audit: every fetch is time-bounded; a hung request used to
  // leave "Loading the latest scan…"/"model loading" up forever.
  function fetchJSON(url) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 20000) : null;
    var done = function () { if (timer) clearTimeout(timer); };
    return fetch(url, controller ? { cache: 'default', signal: controller.signal } : { cache: 'default' })
      .then(function (r) { done(); if (!r.ok) throw new Error(r.status); return r.json(); },
        function (e) { done(); throw e; });
  }
  function lsArray(key, fallback) {
    var value = ls(key, fallback);
    return Array.isArray(value) ? value : fallback;
  }
  // A malformed event (bad build row or live response) must not crash
  // rendering on multiple20.toFixed and wedge the whole tab.
  function cleanEvents(list) {
    return (Array.isArray(list) ? list : []).filter(function (e) {
      return e && typeof e.symbol === 'string' && e.symbol
        && typeof e.date === 'string'
        && isFinite(Number(e.multiple20)) && isFinite(Number(e.multiple60))
        && isFinite(Number(e.score));
    });
  }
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

  var FEATURE_LABELS = { logMultiple20: 'spike size vs 20-day average', dayChangePct: 'spike-day move', candleRed: 'red candle (close below open)', closeLocationPct: 'close location in day range', windowRangePct: 'cluster range (flatness)', priorTrend20Pct: 'prior 20-session trend', priorTrend60Pct: 'prior 60-session trend', priceVs60MeanPct: 'price vs 60-day mean (base)', distFrom60HighPct: 'distance below 60-day high', spikeDays: 'spike cluster length', marketIN: 'India listing', logVolPersist3: 'volume persistence, next 3 sessions' };
  function featureVector(e, names) {
    function num(k, d) { return e[k] == null ? (d || 0) : Number(e[k]); }
    var raw = {
      logMultiple20: Math.log(Math.max(e.multiple20 || 1, 0.1)),
      dayChangePct: num('dayChangePct'),
      candleRed: e.candleColor === 'red' ? 1 : 0,
      closeLocationPct: num('closeLocationPct', 50),
      windowRangePct: num('windowRangePct'),
      priorTrend20Pct: num('priorTrend20Pct'),
      priorTrend60Pct: num('priorTrend60Pct'),
      priceVs60MeanPct: num('priceVs60MeanPct'),
      distFrom60HighPct: num('distFrom60HighPct'),
      spikeDays: num('spikeDays', 1),
      marketIN: e.market === 'IN' ? 1 : 0,
      logVolPersist3: Math.log(Math.max(e.volPersist3 || 1, 0.05))
    };
    return names.map(function (n) { return raw[n]; });
  }
  function predictWith(model, e) {
    if (!model) return null;
    var x = featureVector(e, model.features);
    var xn = x.map(function (v, j) { return (v - model.means[j]) / model.sds[j]; });
    var z = model.bias.map(function (b, c) {
      return b + model.weights[c].reduce(function (acc, w, j) { return acc + w * xn[j]; }, 0);
    });
    var m = Math.max.apply(null, z);
    var exps = z.map(function (v) { return Math.exp(v - m); });
    var total = exps.reduce(function (a, b) { return a + b; }, 0);
    var blend = model.blendBase || 0, base = model.trainBaseRates || {};
    var probs = exps.map(function (v, c) {
      return (1 - blend) * (v / total) + blend * (base[model.classes[c]] || 1 / 3);
    });
    var drivers = model.features.map(function (name, j) {
      return { name: name, label: FEATURE_LABELS[name] || name, push: (model.weights[0][j] - model.weights[2][j]) * xn[j] };
    }).filter(function (d) { return Math.abs(d.push) > 0.01; })
      .sort(function (a, b) { return Math.abs(b.push) - Math.abs(a.push); }).slice(0, 3);
    return { up: probs[0], flat: probs[1], down: probs[2], drivers: drivers };
  }
  function predictEvent(e) {
    if (!state.model || !state.model.models) return null;
    var variant = e.volPersist3 != null ? 'persist' : 'base';
    var h5 = predictWith(state.model.models['h5_' + variant], e);
    var h20 = predictWith(state.model.models['h20_' + variant], e);
    if (!h20) return null;
    return { variant: variant, provisional: variant === 'base', h5: h5, h20: h20 };
  }
  function attachPredictions() {
    state.events.forEach(function (e) {
      e.prediction = predictEvent(e);
      e.probUp20 = e.prediction ? e.prediction.h20.up : null;
      e.probDown20 = e.prediction ? e.prediction.h20.down : null;
    });
  }
  // Probabilities display to one decimal, and the Min P(up) filter
  // compares against that displayed (rounded to 0.1%) value, so a row
  // showing 40.0% always passes a 40%+ filter and 39.6% never shows
  // as a misleading 40%.
  function probPct(v) { return (v * 100).toFixed(1) + '%'; }
  function displayedProb(v) { return Math.round(v * 1000) / 1000; }
  function probCell(e) {
    if (!e.prediction) return '<span class="muted">' + (state.modelFailed ? 'model unavailable' : 'model loading') + '</span>';
    var p = e.prediction.h20;
    var pct = probPct;
    return '<span class="vs-prob"><strong>' + pct(p.up) + ' up</strong><br><span class="muted">' + pct(p.flat) + ' flat · ' + pct(p.down) + ' down' +
      (e.prediction.provisional ? '<br>provisional' : '') + '</span></span>';
  }
  function modelNote() {
    if (!state.model || !state.model.models) return '';
    var m = state.model.models.h20_persist || state.model.models.h20_base;
    if (!m || !m.test) return '';
    var pct = probPct;
    return ' Probability column: backtested model on ' + m.sampleSize.toLocaleString() + ' historical spikes, ' +
      'time-split test n=' + m.test.n + ' from ' + m.splitDate + ', accuracy ' + pct(m.test.accuracy) +
      ' vs base rates up ' + pct(m.test.baseRates.up) + ' / flat ' + pct(m.test.baseRates.flat) + ' / down ' + pct(m.test.baseRates.down) +
      ' at +20 sessions (±5%). Confidence is low to moderate: the edge over base rates is small. Probabilities only, never a guarantee, not financial advice.';
  }
  function filterEvents(events, f) {
    var cutoff = Date.now() - f.days * 86400000;
    return events.filter(function (e) {
      if (f.market !== 'ALL' && e.market !== f.market) return false;
      if (e.multiple20 < f.minMultiple) return false;
      if (Math.abs(e.dayChangePct) > f.maxDay) return false;
      if (f.direction !== 'ALL' && e.direction !== f.direction) return false;
      if (f.dayColor && f.dayColor !== 'ALL' && dayColorOf(e) !== f.dayColor) return false;
      if (f.minProbUp && (e.probUp20 == null || displayedProb(e.probUp20) < f.minProbUp)) return false;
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
  window.__volumeSpike = { filterEvents: filterEvents, sortEvents: sortEvents, fmtVol: fmtVol, dayColorOf: dayColorOf, dayBadge: dayBadge, predictWith: predictWith, featureVector: featureVector, probPct: probPct, displayedProb: displayedProb, probCell: probCell };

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
      '<td class="vs-company"><strong class="vs-ticker">' + esc(e.symbol) + '</strong><span class="vs-name muted">' + esc(e.name || '') + '</span></td>' +
      '<td><span class="vs-badge">' + (e.market === 'IN' ? 'India' : 'US') + '</span></td>' +
      '<td>' + esc(e.date) + (e.spikeDays > 1 ? '<br><span class="muted">' + e.spikeDays + ' spike days</span>' : '') + '</td>' +
      '<td><strong>' + Number(e.multiple20).toFixed(1) + '×</strong><br><span class="muted">' + Number(e.multiple60).toFixed(1) + '× vs 60d</span></td>' +
      '<td>' + fmtVol(e.volume) + '<br><span class="muted">avg ' + fmtVol(e.avgVolume20) + '</span></td>' +
      '<td>' + probCell(e) + '</td>' +
      '<td>' + money(e) + '<br>' + dayBadge(e) + '</td>' +
      '<td>' + fmtPct(e.follow5Pct) + '</td>' +
      '<td>' + fmtPct(e.follow20Pct) + '<br><span class="vs-badge ' + esc(e.direction) + '">' + dirLabel + '</span></td>' +
      '<td>' + fmtPct(e.sincePct) + (e.latestPrice != null ? '<br><span class="muted">to ' + money({ currency: e.currency, price: e.latestPrice }) + ' latest in scan</span>' : '') + '</td>' +
      '<td><span class="vs-score">' + Number(e.score).toFixed(0) + '<span class="vs-score-track"><span class="vs-score-fill" data-w="' + Math.min(100, Number(e.score)) + '"></span></span></span></td>' +
      '<td><span class="vs-actions">' +
      '<button type="button" title="Chart" aria-label="Chart ' + esc(e.symbol) + '" data-vs-chart="' + esc(e.symbol) + '" data-vs-date="' + esc(e.spikeDate || e.date) + '" data-vs-color="' + dayColorOf(e) + '">↗</button>' +
      '<button type="button" title="Watch" aria-label="Watch ' + esc(e.symbol) + '" data-vs-watch="' + esc(e.symbol) + '">☆</button>' +
      '<button type="button" title="Alert +5%" aria-label="Alert +5% for ' + esc(e.symbol) + '" data-vs-alert="' + esc(e.symbol) + '" data-vs-price="' + (e.latestPrice || e.price) + '">+5%</button>' +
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
      minProbUp: root.querySelector('#vsProb') ? Number(root.querySelector('#vsProb').value) : 0,
      query: root.querySelector('#vsQuery').value.trim().toLowerCase()
    };
    var rows = sortEvents(filterEvents(state.events, f), state.sort, state.dir);
    root.querySelector('#vsCoverage').textContent = coverageText();
    root.querySelector('#vsCount').textContent = rows.length + ' quiet spikes match. Score ranks spike size, flatness and persistence; it is not a buy signal.' + modelNote();
    root.querySelector('#vsBody').innerHTML = rows.length ? rows.map(rowHtml).join('')
      : '<tr><td colspan="12" style="text-align:left">No quiet spikes match these filters in the fetched data. Loosen the multiple or flatness, or scan a symbol live below.</td></tr>';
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


  function predictionHtml(symbol, date) {
    var e = state.events.filter(function (x) { return x.symbol === symbol && (x.spikeDate || x.date) === date; })[0];
    if (!e || !e.prediction) return '';
    var pct = probPct;
    function line(label, p, threshold) {
      if (!p) return '';
      return '<strong>' + label + '</strong> (up ≥+' + threshold + '%, down ≤−' + threshold + '%): ' +
        pct(p.up) + ' up · ' + pct(p.flat) + ' flat · ' + pct(p.down) + ' down';
    }
    var drivers = e.prediction.h20.drivers.map(function (d) {
      return d.label + ' pushes ' + (d.push > 0 ? 'up' : 'down');
    }).join('; ');
    return '<p class="vs-prediction">' + line('+5 sessions', e.prediction.h5, '2.5') + '<br>' +
      line('+20 sessions', e.prediction.h20, '5') + '<br>' +
      '<span class="muted">Drivers: ' + esc(drivers) + '. ' +
      (e.prediction.provisional ? 'Provisional: fewer than 3 sessions of follow-through volume yet, base model used. ' : 'Updated with 3 sessions of follow-through volume. ') +
      'Backtested probabilities, low to moderate confidence, never a guarantee. Not financial advice.</span></p>';
  }
  function expandChart(button) {
    var symbol = button.dataset.vsChart, date = button.dataset.vsDate, color = button.dataset.vsColor;
    var tr = button.closest('tr');
    var next = tr.nextElementSibling;
    if (next && next.classList.contains('vs-detail')) { next.remove(); return; }
    var detail = document.createElement('tr');
    detail.className = 'vs-detail';
    detail.innerHTML = '<td colspan="12">Loading ' + esc(symbol) + ' price and volume…</td>';
    tr.after(detail);
    fetchJSON('/api/volume_scan?symbols=' + encodeURIComponent(symbol) + '&series=1')
      .then(function (data) {
        var result = (data.results || [])[0];
        detail.innerHTML = '<td colspan="12">' + predictionHtml(symbol, date) + chartSvg(result && result.series, date, color) + '</td>';
      })
      .catch(function () {
        detail.innerHTML = '<td colspan="12">Live chart unavailable right now. The table row still stands on the daily scan data.</td>';
      });
  }

  function watch(symbol) {
    if (/\.(NS|BO)$/.test(symbol)) {
      var saved = lsArray('northstar.v1.volumeSymbols', [])
        .filter(function (x) { return typeof x === 'string'; }).slice(0, 100);
      if (saved.indexOf(symbol) === -1 && saved.length < 100) saved.push(symbol);
      lsSet('northstar.v1.volumeSymbols', saved);
      status(symbol + ' saved to your India scan list on this device.');
      return;
    }
    var favorites = lsArray('northstar.v1.favorites', []).filter(function (x) { return typeof x === 'string'; });
    if (favorites.indexOf(symbol) === -1) favorites.push(symbol);
    lsSet('northstar.v1.favorites', favorites);
    status(symbol + ' starred. It now sits in Watchlists.');
  }
  function alertHook(symbol, price) {
    var target = Math.round(price * 1.05 * 100) / 100;
    if (/\.(NS|BO)$/.test(symbol)) {
      var list = lsArray('northstar.v1.volumeAlerts', [])
        .filter(function (a) { return a && typeof a.symbol === 'string'; }).slice(-499);
      list.push({ symbol: symbol, side: 'above', price: target, createdAt: Date.now() });
      lsSet('northstar.v1.volumeAlerts', list);
      status('Breakout watch saved for ' + symbol + ' above ₹' + target.toLocaleString('en-IN') + '. India price alerts are stored on this device; live checking covers US alerts today.');
      return;
    }
    var alerts = lsArray('northstar.v1.alerts', [])
      .filter(function (a) { return a && typeof a.ticker === 'string'; }).slice(-499);
    alerts.push({ id: 'a' + Date.now(), ticker: symbol, side: 'above', price: target, triggered: false, createdAt: Date.now() });
    lsSet('northstar.v1.alerts', alerts);
    status('Alert created: ' + symbol + ' above $' + target.toFixed(2) + ', checked on quote refresh while Northstar is open.');
  }
  function status(text) {
    var el = document.querySelector('#vsStatus');
    if (el) el.textContent = text;
  }

  function liveScan(symbols) {
    if (state.scanInFlight) { status('A live scan is already running; wait for it to finish.'); return Promise.resolve(); }
    state.scanInFlight = true;
    status('Scanning ' + symbols.join(', ') + ' live…');
    return fetchJSON('/api/volume_scan?symbols=' + encodeURIComponent(symbols.join(',')))
      .then(function (data) {
        var found = [];
        (data && Array.isArray(data.results) ? data.results : []).forEach(function (r) {
          found = found.concat(cleanEvents(r && r.events));
        });
        var keys = {};
        state.events.forEach(function (e) { keys[e.symbol + e.date] = true; });
        found.forEach(function (e) { if (!keys[e.symbol + e.date]) state.events.push(e); });
        attachPredictions();
        render();
        status(found.length + ' quiet spike(s) found live' +
          (data.failed && data.failed.length ? '; could not fetch ' + data.failed.join(', ') : '') + '.');
      })
      .catch(function () { status('Live scan unavailable right now. The daily scan table above still stands.'); })
      .then(function () { state.scanInFlight = false; });
  }

  function build() {
    var root = document.querySelector('#volumeRoot');
    if (!root || root.dataset.built) return;
    root.dataset.built = '1';
    var savedSymbols = lsArray('northstar.v1.volumeSymbols', ['BSE.NS']).filter(function (x) { return typeof x === 'string'; }).slice(0, 25).join(', ');
    root.innerHTML =
      '<p class="vs-method">A quiet spike is volume at least 3× its prior 20-day average (2× vs 60-day) while price barely moves that day and is still flat five sessions later. ' +
      'That pattern can mean accumulation, a block trade, index rebalancing or news the price ignored, so treat it as a watchlist prompt, not a signal.</p>' +
      '<section class="vs-example" aria-labelledby="vsExampleTitle"><h2 id="vsExampleTitle">Example: BSE Ltd (BSE.NS)</h2>' +
      '<p>On 29 Sep 2026 BSE traded about 3.01 crore shares, 7.0× its 20-day average, closing ₹3,200, a <strong>▲ green day</strong> (+3.3% vs prior close) inside its ₹3,000–3,400 base. ' +
      'Five sessions later it was still in that base; by session +20 it was +9.4% (breakout). Two later prints, two timestamps: the 18 Dec 2026 chart at 10:33 IST showed ₹4,226 intraday (+32.1% from the ₹3,200 spike close, +6.91% that day), while the fetched 18 Dec close was ₹4,317.10 (+34.9% from the spike close). The Since spike column uses the latest close in the scan, so it read +34.9% in the 18 Dec scan and moves with each new scan; the coverage line above the table states when the scan was built. ' +
      'Kotak Mahindra shows the other colour: on 1 Oct 2026 it spiked 5.8× on a red candle (close 1.8% below open, though +0.3% vs prior close) and still rose +9.6% by session +20. ' +
      'Thesis: huge volume with no price travel is absorption, a large flow being taken by the other side inside a base. Candle colour alone is a weak tell; close location in the range, volume persistence after, prior trend and distance from the base carry the signal, and even then the backtested edge is small. ' +
      'The scanner below tracks that same shape across US and India names, with a probability column from that backtest.</p></section>' +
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
      '<label>Min P(up +20)<select id="vsProb"><option value="0">Any probability</option><option value="0.3">30%+ up</option><option value="0.35">35%+ up</option><option value="0.4">40%+ up</option></select></label>' +
      '<label>Search<input id="vsQuery" type="search" placeholder="Ticker or company"></label></div>' +
      '<p class="vs-status" id="vsCount" aria-live="polite"></p><p class="vs-status" id="vsStatus" aria-live="polite"></p>' +
      '<div class="vs-table-wrap"><table class="vs-table"><colgroup><col class="vs-c-company"><col class="vs-c-market"><col class="vs-c-date"><col class="vs-c-spike"><col class="vs-c-volume"><col class="vs-c-prob"><col class="vs-c-price"><col class="vs-c-follow5"><col class="vs-c-follow20"><col class="vs-c-since"><col class="vs-c-score"><col class="vs-c-actions"></colgroup><caption class="muted">Quiet volume spikes. Activate a column heading to sort.</caption><thead><tr>' +
      [['symbol', 'Company'], ['market', 'Market'], ['date', 'Spike date'], ['multiple20', 'Volume spike'], ['volume', 'Volume'], ['probUp20', 'Probability +20'], ['price', 'Price at spike'], ['follow5Pct', '+5 sessions'], ['follow20Pct', '+20 sessions'], ['sincePct', 'Since spike'], ['score', 'Score']]
        .map(function (c) { return '<th scope="col"><button type="button" data-vs-sort="' + c[0] + '">' + c[1] + '</button></th>'; }).join('') +
      '<th scope="col">Actions</th></tr></thead><tbody id="vsBody"></tbody></table></div>';
    ['vsMarket', 'vsMultiple', 'vsFlat', 'vsWindow', 'vsDirection', 'vsDayColor', 'vsProb'].forEach(function (id) {
      root.querySelector('#' + id).addEventListener('change', render);
    });
    root.querySelector('#vsQuery').addEventListener('input', render);
    root.querySelector('#vsScanForm').addEventListener('submit', function (event) {
      event.preventDefault();
      var symbols = root.querySelector('#vsSymbols').value.split(/[,\s]+/)
        .map(function (s) { return s.trim().toUpperCase(); })
        .filter(function (s) { return /^[A-Z0-9&.\-]{1,20}$/.test(s); })
        .filter(function (s, i, all) { return all.indexOf(s) === i; }).slice(0, 25);
      if (!symbols.length) { status('Enter at least one valid symbol, such as BSE.NS or AAOI.'); return; }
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
    if (state.loadPromise) return; // de-duplicate concurrent opens
    var modelPromise = fetchJSON('data/volume-model.json')
      .then(function (model) {
        state.model = model && model.models ? model : null;
        state.modelFailed = !state.model;
        attachPredictions(); render();
      })
      .catch(function () {
        // Honest empty state, and load() retries on the next open
        // instead of the probability column loading forever.
        state.modelFailed = true;
        render();
      });
    var spikesPromise = fetchJSON('data/volume-spikes.json')
      .then(function (data) {
        state.events = cleanEvents(data && data.events);
        state.coverage = (data && data.coverage) || null;
        state.generatedAt = (data && data.generatedAt) || null;
        state.loaded = true;
        attachPredictions();
        render();
        profilePanel();
      })
      .catch(function () {
        state.coverage = { us: { scanned: 0 }, india: { seed: 0 } };
        render();
        status('Daily scan file not available yet. Live symbol scan above still works. Reopen this tab to retry.');
      });
    state.loadPromise = Promise.allSettled([modelPromise, spikesPromise])
      .then(function () { state.loadPromise = null; });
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
      return '<strong>' + esc(e.date) + '</strong>: ' + Number(e.multiple20).toFixed(1) + '× average volume at ' + money(e) +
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
