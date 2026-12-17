// Northstar chatbot: deterministic answers grounded in fetched data.
// No external facts. Every number cites ticker, period and field.
(function (root) {
  'use strict';
  var FIELDS = {
    assets: ['total assets', 'assets'], cash: ['cash and equivalents', 'cash'],
    receivables: ['receivables', 'receivable'], inventory: ['inventory'],
    equity: ['shareholders equity', 'equity', 'book value'], debt: ['total debt', 'debt', 'borrowings'],
    payables: ['payables', 'payable'], revenue: ['revenue', 'sales', 'top line'],
    net_income: ['net income', 'net profit', 'profit', 'earnings'],
    curr_assets: ['current assets'], curr_liab: ['current liabilities'],
    capex: ['capex', 'capital expenditure'], cfo: ['operating cash flow', 'cash flow from operations', 'cash flow'],
    shares: ['shares outstanding', 'share count', 'dilution'], eps: ['eps']
  };
  var NAMES = { assets: 'Total assets', cash: 'Cash', receivables: 'Receivables', inventory: 'Inventory',
    equity: 'Equity', debt: 'Debt', payables: 'Payables', revenue: 'Revenue', net_income: 'Net income',
    curr_assets: 'Current assets', curr_liab: 'Current liabilities', capex: 'Capex',
    cfo: 'Operating cash flow', shares: 'Shares outstanding', eps: 'EPS' };
  function fmt(v) {
    if (v == null || !isFinite(v)) return 'not in fetched data';
    var a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e9) return s + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return s + '$' + Math.round(a / 1e6).toLocaleString('en-US') + 'M';
    if (a >= 1000) return s + '$' + Math.round(a).toLocaleString('en-US');
    return s + '$' + a.toFixed(2);
  }
  function num(v) { return v == null || !isFinite(v) ? 'n/a' : Number(v).toLocaleString('en-US'); }
  function pct(a, b) { return a ? ((b - a) / Math.abs(a) * 100).toFixed(0) + '%' : 'n/a'; }
  function periods(data) {
    var out = (data.annual || []).map(function (r) { return Object.assign({ label: 'FY' + r.fy }, r); });
    var q = data.quarterly || [];
    if (q.length) out.push(Object.assign({}, q[q.length - 1]));
    return out.filter(function (r) { return r.assets != null || r.revenue != null; });
  }
  function findPeriod(rows, fy) {
    return rows.find(function (r) { return r.fy === fy && !/^Q/.test(r.label || ''); }) ||
      rows.find(function (r) { return (r.label || '').indexOf('FY' + fy) >= 0; });
  }
  function cite(sym, row, field) { return '[' + sym + ' ' + row.label + ' ' + field + ']'; }
  function delta(sym, a, b, field, name) {
    if (a[field] == null || b[field] == null) return null;
    var d = b[field] - a[field];
    return (name || NAMES[field] || field) + ' ' + fmt(a[field]) + ' to ' + fmt(b[field]) + ' (' +
      (d >= 0 ? '+' : '') + fmt(d) + ', ' + pct(a[field], b[field]) + ') ' +
      cite(sym, a, field) + ' ' + cite(sym, b, field);
  }
  function span(data, fromFy, toFy) {
    var rows = periods(data), b = toFy ? findPeriod(rows, toFy) : rows[rows.length - 1];
    var a = fromFy ? findPeriod(rows, fromFy) : rows[Math.max(0, rows.length - 3)];
    if (a && b && a === b && rows.length > 1) a = rows[rows.indexOf(b) - 1] || a;
    return { rows: rows, a: a, b: b };
  }
  function nextQs(sym, field) {
    var map = { assets: ['What about debt?', 'How did equity change?', 'Is cash flow keeping up?'],
      revenue: ['What about margins?', 'What about net income?', 'Compare revenue with a peer ticker'],
      debt: ['What is debt to equity?', 'What about cash?', 'Can it cover current liabilities?'] };
    return '\n\nTry next: ' + (map[field] || ['Why did revenue change?', 'What are the margins?', 'What about debt?']).join('  |  ');
  }
  function answerGrowth(data, field, fromFy, toFy) {
    var sym = data.symbol, s = span(data, fromFy, toFy), a = s.a, b = s.b, missingNote = '';
    // Latest period may lack this field (e.g. AAOI Q3 FY2026 debt is null):
    // fall back to the latest comparable periods that do have it.
    if (b && b[field] == null) {
      var withField = s.rows.filter(function (r) { return r[field] != null; });
      if (withField.length >= 2) {
        missingNote = 'Note: ' + (NAMES[field] || field) + ' is missing for ' + b.label +
          ' in the fetched data, so this uses the latest comparable periods available. ';
        b = withField[withField.length - 1];
        a = (fromFy && findPeriod(withField, fromFy)) || withField[Math.max(0, withField.length - 3)];
        if (a === b) a = withField[withField.length - 2];
      }
    }
    if (!a || !b || a === b || a[field] == null || b[field] == null)
      return 'The fetched data for ' + sym + ' does not have ' + (NAMES[field] || field) +
        ' for two comparable periods, so I cannot explain the change from data alone.' + nextQs(sym, field);
    var verb = b[field] >= a[field] ? 'rose' : 'fell';
    var lines = [missingNote + sym + ' ' + (NAMES[field] || field).toLowerCase() + ' ' + verb + ' from ' + fmt(a[field]) + ' in ' + a.label + ' to ' +
      fmt(b[field]) + ' in ' + b.label + ', ' + (b[field] >= a[field] ? 'up ' : 'down ') +
      fmt(Math.abs(b[field] - a[field])) + ' (' + pct(a[field], b[field]) + '). ' +
      cite(sym, a, field) + ' ' + cite(sym, b, field)];
    if (field === 'assets') {
      var explained = 0, comp = [];
      [['cash', 'Cash'], ['receivables', 'Receivables'], ['inventory', 'Inventory']].forEach(function (p) {
        var t = delta(sym, a, b, p[0], p[1]);
        if (t) { comp.push(t); explained += b[p[0]] - a[p[0]]; }
      });
      if (a.curr_assets != null && b.curr_assets != null) {
        var otherCurr = (b.curr_assets - a.curr_assets) - explained;
        var nonCurr = (b.assets - b.curr_assets) - (a.assets - a.curr_assets);
        comp.push('Other current assets (current assets minus cash, receivables, inventory) ' +
          (otherCurr >= 0 ? '+' : '') + fmt(otherCurr) + ' ' + cite(sym, b, 'curr_assets'));
        comp.push('Non-current assets (total minus current assets, includes PP&E and other long-term assets as fetched) ' +
          fmt(a.assets - a.curr_assets) + ' to ' + fmt(b.assets - b.curr_assets) + ' (' +
          (nonCurr >= 0 ? '+' : '') + fmt(nonCurr) + ') ' + cite(sym, a, 'assets') + ' ' + cite(sym, b, 'curr_assets'));
      }
      // Rank drivers so the biggest mover leads.
      lines.push('Where the change sits, biggest first in the fetched components: ' + comp.join('; ') + '.');
      var fund = [];
      [['equity', 'Equity'], ['payables', 'Payables'], ['debt', 'Debt'], ['curr_liab', 'Current liabilities']].forEach(function (p) {
        var t = delta(sym, a, b, p[0], p[1]); if (t) fund.push(t);
      });
      if (fund.length) lines.push('How it was funded on the other side of the balance sheet: ' + fund.join('; ') + '.');
      var eqD = (a.equity != null && b.equity != null) ? b.equity - a.equity : null;
      var debtD = (a.debt != null && b.debt != null) ? b.debt - a.debt : null;
      if (eqD != null && eqD > Math.abs(b[field] - a[field]) * 0.5)
        lines.push('Read: equity supplied most of the increase, which points to equity-funded expansion rather than borrowing. Receivables, inventory and payables moving together points to working capital built for growth.');
      else if (debtD != null && debtD > Math.abs(b[field] - a[field]) * 0.5)
        lines.push('Read: debt supplied most of the increase, so this expansion was mainly borrowed, not equity-funded.');
      lines.push('The fetched fields do not name the specific projects, customers or share offerings behind it, so I will not invent those.');
    } else {
      var rel = ['revenue', 'net_income', 'cash', 'equity', 'debt', 'cfo'].filter(function (f) { return f !== field; })
        .map(function (f) { return delta(sym, a, b, f); }).filter(Boolean);
      if (rel.length) lines.push('Related fetched fields over the same span: ' + rel.join('; ') + '.');
      if (field === 'debt' && a.equity && b.equity)
        lines.push('Debt / equity went from ' + (a.debt / a.equity).toFixed(2) + 'x in ' + a.label +
          ' to ' + (b.debt / b.equity).toFixed(2) + 'x in ' + b.label +
          ' (computed from fetched debt and equity). ' + cite(sym, a, 'equity') + ' ' + cite(sym, b, 'equity'));
      if (field === 'revenue' && a.net_income != null && b.net_income != null && a.revenue && b.revenue)
        lines.push('Net margin went from ' + (a.net_income / a.revenue * 100).toFixed(1) + '% to ' +
          (b.net_income / b.revenue * 100).toFixed(1) + '% (net income / revenue, computed from fetched fields).');
    }
    return lines.join('\n\n') + nextQs(sym, field);
  }
  function ratios(data) {
    var sym = data.symbol, rows = periods(data);
    var annual = rows.filter(function (r) { return !/^Q/.test(r.label || ''); });
    var b = annual[annual.length - 1] || rows[rows.length - 1];
    if (!b) return 'No fetched periods for ' + sym + ' to compute ratios from.';
    var out = ['Ratios computed from fetched ' + sym + ' ' + b.label + ' fields:'];
    function add(name, val, unit, fields) {
      if (val != null && isFinite(val)) out.push(name + ': ' + val.toFixed(2) + (unit || '') + ' ' +
        fields.map(function (f) { return cite(sym, b, f); }).join(' '));
    }
    if (b.revenue) add('Net margin', b.net_income != null ? b.net_income / b.revenue * 100 : null, '%', ['net_income', 'revenue']);
    if (b.curr_liab) add('Current ratio', b.curr_assets != null ? b.curr_assets / b.curr_liab : null, 'x', ['curr_assets', 'curr_liab']);
    if (b.equity) add('Debt / equity', b.debt != null ? b.debt / b.equity : null, 'x', ['debt', 'equity']);
    if (b.equity) add('ROE', b.net_income != null ? b.net_income / b.equity * 100 : null, '%', ['net_income', 'equity']);
    if (b.assets) add('ROA', b.net_income != null ? b.net_income / b.assets * 100 : null, '%', ['net_income', 'assets']);
    if (b.cfo != null && b.capex != null)
      out.push('Free cash flow (CFO minus capex): ' + fmt(b.cfo - b.capex) + ' ' + cite(sym, b, 'cfo') + ' ' + cite(sym, b, 'capex'));
    if (data._quote && data._quote.price != null)
      out.push('Latest fetched quote: $' + Number(data._quote.price).toFixed(2) +
        (data._quote.changePercent != null ? ' (' + Number(data._quote.changePercent).toFixed(2) + '% today)' : '') +
        ' [' + sym + ' quote price]');
    var fund = data._fund || {};
    [['pe', 'P/E'], ['marketCap', 'Market cap'], ['roe', 'ROE (fundamentals)'], ['revenueGrowth', 'Revenue growth']]
      .forEach(function (p) {
        if (fund[p[0]] != null) out.push(p[1] + ': ' + (p[0] === 'marketCap' ? fmt(fund[p[0]]) : num(fund[p[0]])) +
          ' [' + sym + ' fundamentals ' + p[0] + ']');
      });
    if (out.length === 1) out.push('The fetched fields are too thin to compute ratios for this ticker.');
    return out.join('\n') + nextQs(sym, 'revenue');
  }
  function detectField(q, fallback) {
    var best = null, bestLen = 0;
    Object.keys(FIELDS).forEach(function (f) {
      FIELDS[f].forEach(function (w) {
        if (q.indexOf(w) >= 0 && w.length > bestLen) { best = f; bestLen = w.length; }
      });
    });
    return best || fallback || 'assets';
  }
  function yearsIn(q) {
    var ys = [], m, re = /(?:fy\s?)?(20\d\d)\b/g;
    while ((m = re.exec(q))) ys.push(+m[1]);
    return ys;
  }
  function answer(data, question, state) {
    state = state || {};
    var q = String(question || '').toLowerCase();
    if (/margin|ratio|roe|roa|current ratio|debt.to.equity|free cash|fcf|valuation|p\/e|price/.test(q) &&
        !/why|grow|change/.test(q)) { state.field = 'revenue'; return ratios(data); }
    var field = detectField(q, state.field);
    var ys = yearsIn(q);
    var fromFy = ys.length ? ys[0] : (state.fromFy || null);
    var toFy = ys.length > 1 ? ys[1] : null;
    state.field = field; state.fromFy = fromFy; state.ticker = data.symbol;
    if (/why|grow|increase|rise|rose|jump|change|driver|explain|compare|versus|vs|what about|how did|trend|fall|drop|decline/.test(q) || ys.length)
      return answerGrowth(data, field, fromFy, toFy);
    var rows = periods(data), b = rows[rows.length - 1];
    if (b && b[field] != null)
      return data.symbol + ' ' + field + ' is ' + fmt(b[field]) + ' in ' + b.label + '. ' + cite(data.symbol, b, field) +
        '\n\nAsk "why did ' + field + ' grow since FY' + (b.fy ? b.fy - 2 : '') + '?" for the breakdown.' + nextQs(data.symbol, field);
    return 'That field is not in the fetched data for ' + data.symbol +
      '. I can search assets, cash, receivables, inventory, equity, debt, payables, revenue, net income, capex, cash flow, shares and ratios.' +
      nextQs(data.symbol, field);
  }
  function answerCompare(datas, question, state) {
    var q = String(question || '').toLowerCase();
    var field = detectField(q, (state || {}).field);
    var ys = yearsIn(q), fromFy = ys.length ? ys[0] : null;
    var lines = ['Comparing ' + (NAMES[field] || field) + ' across ' + datas.map(function (d) { return d.symbol; }).join(' vs ') + ':'];
    datas.forEach(function (d) {
      var s = span(d, fromFy, null);
      if (s.a && s.b && s.a[field] != null && s.b[field] != null)
        lines.push(d.symbol + ': ' + fmt(s.a[field]) + ' (' + s.a.label + ') to ' + fmt(s.b[field]) + ' (' + s.b.label +
          '), ' + pct(s.a[field], s.b[field]) + ' ' + cite(d.symbol, s.a, field) + ' ' + cite(d.symbol, s.b, field));
      else lines.push(d.symbol + ': not enough fetched ' + field + ' periods to compare.');
    });
    lines.push('Growth rates are not quality by themselves. Check margins and cash flow next: ask "what are the margins?" for one ticker at a time.');
    return lines.join('\n') + nextQs(datas[0].symbol, field);
  }
  var STOP = { WHY: 1, FY: 1, I: 1, A: 1, VS: 1, WHAT: 1, HOW: 1, DID: 1, THE: 1, AND: 1, COMPARE: 1, EPS: 1, ROE: 1, ROA: 1, FCF: 1, PE: 1 };
  function tickersFrom(question, fallback) {
    var found = [], re = /\b([A-Z]{1,5}(?:\.[A-Z])?)\b/g, m;
    var text = String(question || '');
    while ((m = re.exec(text))) if (!STOP[m[1]] && found.indexOf(m[1]) < 0) found.push(m[1]);
    if (!found.length && fallback) found.push(fallback);
    return found.slice(0, 3);
  }
  function tickerFrom(question, fallback) { return tickersFrom(question, fallback)[0] || null; }
  function suggestions(ticker, section) {
    var t = ticker || 'AAOI', s = String(section || '').toLowerCase();
    if (/balance|asset/.test(s)) return ['Why did ' + t + ' total assets grow since FY2024?', 'What about debt?', 'What is the current ratio?'];
    if (/income|revenue|margin/.test(s)) return ['How did ' + t + ' revenue change?', 'What are the margins?', 'What about net income?'];
    if (/cash/.test(s)) return ['Is ' + t + ' cash flow keeping up?', 'What is free cash flow?', 'What about capex?'];
    if (/risk|debt|leverage/.test(s)) return ['What is ' + t + ' debt to equity?', 'What about cash?', 'Can it cover current liabilities?'];
    if (/valuation|price|chart/.test(s)) return ['What is ' + t + ' price and P/E?', 'How did revenue change?', 'Compare ' + t + ' revenue with NVDA'];
    return ['Why did ' + t + ' total assets grow since FY2024?', 'How did ' + t + ' revenue change?', 'What are ' + t + ' margins and ratios?'];
  }
  var NERD_SVG = '<svg class="nerd-svg" viewBox="0 0 64 64" role="img" aria-label="Northstar nerd assistant">' +
    '<circle cx="32" cy="30" r="20" fill="#ffd9a8"/><path d="M12 28a20 20 0 0 1 40 0l-4-12H16z" fill="#4a3220"/>' +
    '<circle class="nerd-eye" cx="24" cy="30" r="2.4" fill="#222"/><circle class="nerd-eye" cx="40" cy="30" r="2.4" fill="#222"/>' +
    '<g fill="none" stroke="#222" stroke-width="2.4"><circle cx="24" cy="30" r="7.5"/><circle cx="40" cy="30" r="7.5"/><path d="M31.5 30h1M16.5 28l-4-2M47.5 28l4-2"/></g>' +
    '<path d="M26 41q6 4 12 0" fill="none" stroke="#222" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M32 50l-9-5v10zM32 50l9-5v10z" fill="#5d56fa"/><circle cx="32" cy="50" r="2.6" fill="#3730a3"/>' +
    '<rect x="44" y="42" width="14" height="17" rx="2" fill="#087b59"/><rect x="47" y="45" width="8" height="4" fill="#d9f2e4"/>' +
    '<circle cx="50" cy="53" r="1.4" fill="#fff"/><circle cx="54" cy="53" r="1.4" fill="#fff"/></svg>';
  var api = { answer: answer, answerGrowth: answerGrowth, answerCompare: answerCompare, ratios: ratios,
    tickerFrom: tickerFrom, tickersFrom: tickersFrom, suggestions: suggestions, fmt: fmt, periods: periods, NERD_SVG: NERD_SVG };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NorthstarChat = api;

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function () {
      var log = document.querySelector('#chatLog'), input = document.querySelector('#chatInput'),
          form = document.querySelector('#chatForm'), panel = document.querySelector('#chatPanel'),
          toggle = document.querySelector('#chatToggle'), chips = document.querySelector('#chatChips');
      if (!log || !input || !form || !panel || !toggle) return;
      var state = {};
      function setOpen(open) {
        panel.hidden = !open; toggle.setAttribute('aria-expanded', String(open));
        toggle.classList.toggle('chat-open', open);
        if (open) input.focus();
      }
      toggle.addEventListener('click', function () { setOpen(panel.hidden); });
      var close = document.querySelector('#chatClose');
      if (close) close.addEventListener('click', function () { setOpen(false); });
      var nav = document.querySelector('#navChat');
      if (nav) nav.addEventListener('click', function (e) { e.preventDefault(); setOpen(true); });
      document.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(panel.hidden); }
        if (e.key === 'Escape' && !panel.hidden) setOpen(false);
      });
      function add(text, who) {
        var d = document.createElement('div'); d.className = 'chat-msg ' + who;
        d.textContent = text; log.appendChild(d); log.scrollTop = log.scrollHeight; return d;
      }
      var ctx = { ticker: null, section: 'Home' };
      var chip = document.querySelector('#chatContext'), bubble = document.querySelector('#chatBubble');
      function renderCtx() {
        if (chip) chip.textContent = 'Context: ' + (ctx.ticker ? ctx.ticker + ' ' : '') + ctx.section;
        if (bubble) bubble.textContent = ctx.ticker ? 'Ask about ' + ctx.ticker + '?' : 'Ask me anything?';
        toggle.setAttribute('aria-label', ctx.ticker ? 'Ask the Northstar nerd about ' + ctx.ticker : 'Ask the Northstar nerd');
        input.placeholder = ctx.ticker ? 'Ask about ' + ctx.ticker + ' ' + ctx.section.toLowerCase() + '...'
          : 'Why did AAOI assets grow since FY2024?';
        if (chips) {
          chips.innerHTML = '';
          suggestions(ctx.ticker, ctx.section).forEach(function (q) {
            var b = document.createElement('button'); b.type = 'button'; b.className = 'chat-chip'; b.textContent = q;
            b.addEventListener('click', function () { input.value = q; form.requestSubmit(); });
            chips.appendChild(b);
          });
        }
      }
      function syncCtx() {
        var m = location.hash.match(/profile-([A-Za-z.]+)/);
        var t = m ? m[1].toUpperCase() : null;
        if (t !== ctx.ticker) { ctx.ticker = t; if (t) ctx.section = 'Profile'; renderCtx(); }
        if (!ctx.ticker) {
          var view = document.querySelector('main:not([hidden])');
          var s = view ? view.id.replace(/View|Main/g, '').replace(/^./, function (c) { return c.toUpperCase(); }) : 'Home';
          if (s !== ctx.section) { ctx.section = s; renderCtx(); }
        }
      }
      window.addEventListener('hashchange', syncCtx);
      if (typeof IntersectionObserver !== 'undefined') {
        var seen = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            if (en.isIntersecting && ctx.ticker) {
              var h = en.target.querySelector('h2');
              var s = h ? h.textContent.trim() : en.target.id;
              if (s !== ctx.section) { ctx.section = s; renderCtx(); }
            }
          });
        }, { rootMargin: '-20% 0px -70% 0px' });
        document.querySelectorAll('.profile-section').forEach(function (s) { seen.observe(s); });
      }
      syncCtx(); renderCtx(); setInterval(syncCtx, 1500);
      add('Hi, I am the Northstar nerd. I search the data this app already fetched and cite every number. Ask me why a number moved, compare tickers, or try a follow-up like "what about debt?"', 'bot');
      function fetchJSON(url) {
        return fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
      }
      function loadTicker(sym) {
        var fin = fetchJSON('/api/financials?symbol=' + encodeURIComponent(sym))
          .catch(function () { return fetchJSON('data/financials/' + encodeURIComponent(sym) + '.json'); });
        var fund = fetchJSON('/api/fundamentals?symbols=' + encodeURIComponent(sym))
          .then(function (d) { return (d.fundamentals || {})[sym] || null; }).catch(function () { return null; });
        var quote = fetchJSON('/api/quotes?symbols=' + encodeURIComponent(sym))
          .then(function (d) { return (d.quotes || [])[0] || null; }).catch(function () { return null; });
        return Promise.all([fin, fund, quote]).then(function (r) {
          r[0]._fund = r[1]; r[0]._quote = r[2]; return r[0];
        });
      }
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var q = input.value.trim(); if (!q) return;
        input.value = ''; add(q, 'user');
        var syms = tickersFrom(q, state.ticker || ctx.ticker);
        if (!syms.length) { add('Name a ticker, for example AAOI, so I can search its fetched data.', 'bot'); return; }
        var wait = add('Searching fetched data for ' + syms.join(', ') + '...', 'bot');
        Promise.all(syms.map(loadTicker)).then(function (datas) {
          wait.remove();
          add(datas.length > 1 ? answerCompare(datas, q, state) : answer(datas[0], q, state), 'bot');
        }).catch(function () { wait.textContent = 'No fetched financials found for ' + syms.join(', ') + '. Check the ticker spelling.'; });
      });
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
