// Northstar chatbot: deterministic answers grounded in fetched financials.
// No external facts. Every number cites ticker, period and field.
(function (root) {
  'use strict';
  var FIELDS = {
    assets: ['total assets', 'assets'], cash: ['cash'], receivables: ['receivables', 'receivable'],
    inventory: ['inventory'], equity: ['equity', 'shareholders equity'], debt: ['debt'],
    payables: ['payables', 'payable'], revenue: ['revenue', 'sales'], net_income: ['net income', 'profit'],
    curr_assets: ['current assets'], curr_liab: ['current liabilities'], capex: ['capex', 'capital expenditure'],
    cfo: ['operating cash flow', 'cash flow from operations'], shares: ['shares outstanding', 'share count']
  };
  function fmt(v) {
    if (v == null || !isFinite(v)) return 'not in fetched data';
    var a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e9) return s + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return s + '$' + Math.round(a / 1e6).toLocaleString('en-US') + 'M';
    return s + '$' + Math.round(a).toLocaleString('en-US');
  }
  function pct(a, b) { return a ? ((b - a) / Math.abs(a) * 100).toFixed(0) + '%' : 'n/a'; }
  function periods(data) {
    var out = (data.annual || []).map(function (r) { return Object.assign({ label: 'FY' + r.fy }, r); });
    var q = data.quarterly || [];
    if (q.length) out.push(Object.assign({}, q[q.length - 1]));
    return out.filter(function (r) { return r.assets != null || r.revenue != null; });
  }
  function findPeriod(rows, fy) {
    return rows.find(function (r) { return r.fy === fy; }) ||
      rows.find(function (r) { return (r.label || '').indexOf('FY' + fy) >= 0; });
  }
  function cite(sym, row, field) { return '[' + sym + ' ' + row.label + ' ' + field + ']'; }
  function delta(sym, a, b, field, name) {
    if (a[field] == null || b[field] == null) return null;
    var d = b[field] - a[field];
    return name + ' ' + fmt(a[field]) + ' to ' + fmt(b[field]) + ' (' + (d >= 0 ? '+' : '') + fmt(d) +
      ', ' + pct(a[field], b[field]) + ') ' + cite(sym, a, field) + ' ' + cite(sym, b, field);
  }
  function answerGrowth(data, field, fromFy) {
    var sym = data.symbol, rows = periods(data);
    var b = rows[rows.length - 1];
    var a = fromFy ? findPeriod(rows, fromFy) : rows[Math.max(0, rows.length - 3)];
    if (!a || a === b || a[field] == null || b[field] == null)
      return 'The fetched data for ' + sym + ' does not have ' + field + ' for two comparable periods, so I cannot explain the change from data alone.';
    var lines = [];
    lines.push(sym + ' ' + field + ' rose from ' + fmt(a[field]) + ' in ' + a.label + ' to ' + fmt(b[field]) +
      ' in ' + b.label + ', up ' + fmt(b[field] - a[field]) + ' (' + pct(a[field], b[field]) + '). ' +
      cite(sym, a, field) + ' ' + cite(sym, b, field));
    if (field === 'assets') {
      var parts = [['cash', 'Cash'], ['receivables', 'Receivables'], ['inventory', 'Inventory']];
      var explained = 0, comp = [];
      parts.forEach(function (p) {
        var s = delta(sym, a, b, p[0], p[1]);
        if (s) { comp.push(s); explained += b[p[0]] - a[p[0]]; }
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
      lines.push('Where the increase sits: ' + comp.join('; ') + '.');
      var fund = [];
      [['equity', 'Equity'], ['payables', 'Payables'], ['debt', 'Debt'], ['curr_liab', 'Current liabilities']].forEach(function (p) {
        var s = delta(sym, a, b, p[0], p[1]); if (s) fund.push(s);
      });
      if (fund.length) lines.push('How it was funded on the other side of the balance sheet: ' + fund.join('; ') + '.');
      var ctx = [];
      // Flow fields (revenue, capex, CFO) are not comparable annual vs quarter.
      var flowOk = !/^Q/.test(b.label || '');
      [['revenue', 'Revenue'], ['capex', 'Capex'], ['cfo', 'Operating cash flow'], ['shares', 'Shares']].forEach(function (p) {
        if (!flowOk && p[0] !== 'shares') return;
        var s = delta(sym, a, b, p[0], p[1]); if (s) ctx.push(s);
      });
      if (ctx.length) lines.push('Context from the same fetched set: ' + ctx.join('; ') + '.');
      lines.push('Read: equity rising far faster than debt points to equity-funded expansion, while receivables, inventory and payables rising together points to working capital built for growth. The fetched fields do not name the specific projects, customers or share offerings behind it, so I will not invent those.');
    } else {
      var rel = ['revenue', 'net_income', 'cash', 'equity'].filter(function (f) { return f !== field; })
        .map(function (f) { return delta(sym, a, b, f, f); }).filter(Boolean);
      if (rel.length) lines.push('Related fetched fields over the same span: ' + rel.join('; ') + '.');
    }
    return lines.join('\n\n');
  }
  function answer(data, question) {
    var q = String(question || '').toLowerCase();
    var field = 'assets';
    Object.keys(FIELDS).forEach(function (f) {
      FIELDS[f].forEach(function (w) { if (q.indexOf(w) >= 0) field = f; });
    });
    var m = q.match(/fy\s?(20\d\d|\d\d)/) || q.match(/\b(20\d\d)\b/);
    var fromFy = null;
    if (m) { fromFy = +m[1]; if (fromFy < 100) fromFy += 2000; }
    if (/why|grow|increase|rise|rose|jump|change|driver|explain|compare/.test(q))
      return answerGrowth(data, field, fromFy);
    var rows = periods(data), b = rows[rows.length - 1];
    if (b && b[field] != null)
      return data.symbol + ' ' + field + ' is ' + fmt(b[field]) + ' in ' + b.label + '. ' + cite(data.symbol, b, field) +
        '\n\nAsk "why did ' + field + ' grow since FY' + (b.fy ? b.fy - 2 : '') + '?" for the breakdown.';
    return 'That field is not in the fetched data for ' + data.symbol + '. Try assets, cash, receivables, inventory, equity, debt, payables, revenue or capex.';
  }
  function tickerFrom(question, fallback) {
    var m = String(question || '').match(/\b([A-Z]{1,5}(?:\.[A-Z])?)\b/);
    var stop = { WHY: 1, FY: 1, I: 1, A: 1 };
    if (m && !stop[m[1]]) return m[1];
    return fallback || null;
  }
  var api = { answer: answer, answerGrowth: answerGrowth, tickerFrom: tickerFrom, fmt: fmt, periods: periods };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NorthstarChat = api;

  // Browser UI: a chat view. showView hides every other main view.
  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function () {
      var log = document.querySelector('#chatLog'), input = document.querySelector('#chatInput'),
          form = document.querySelector('#chatForm');
      if (!log || !input || !form) return;
      var panel = document.querySelector('#chatPanel'), toggle = document.querySelector('#chatToggle');
      function setOpen(open) {
        if (!panel || !toggle) return;
        panel.hidden = !open; toggle.setAttribute('aria-expanded', String(open));
        if (open) input.focus();
      }
      if (toggle) toggle.addEventListener('click', function () { setOpen(panel.hidden); });
      var close = document.querySelector('#chatClose');
      if (close) close.addEventListener('click', function () { setOpen(false); });
      var nav = document.querySelector('#navChat');
      if (nav) nav.addEventListener('click', function (e) { e.preventDefault(); setOpen(true); });
      function add(text, who) {
        var d = document.createElement('div'); d.className = 'chat-msg ' + who;
        d.textContent = text; log.appendChild(d); log.scrollTop = log.scrollHeight;
      }
      // Context awareness: current ticker from profile hash, section in view.
      var ctx = { ticker: null, section: 'Home' };
      var chip = document.querySelector('#chatContext');
      function renderCtx() {
        if (chip) chip.textContent = 'Context: ' + (ctx.ticker ? ctx.ticker + ' ' : '') + ctx.section;
        input.placeholder = ctx.ticker ? 'Ask about ' + ctx.ticker + ' ' + ctx.section.toLowerCase() + '...'
          : 'Why did AAOI assets grow since FY2024?';
      }
      function syncCtx() {
        var m = location.hash.match(/profile-([A-Za-z.]+)/);
        ctx.ticker = m ? m[1].toUpperCase() : null;
        if (!ctx.ticker) {
          var view = document.querySelector('main:not([hidden])');
          ctx.section = view ? view.id.replace(/View|Main/g, '').replace(/^./, function (c) { return c.toUpperCase(); }) : 'Home';
        }
        renderCtx();
      }
      window.addEventListener('hashchange', syncCtx);
      if (typeof IntersectionObserver !== 'undefined') {
        var seen = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            if (en.isIntersecting && ctx.ticker) {
              var h = en.target.querySelector('h2');
              ctx.section = h ? h.textContent.trim() : en.target.id;
              renderCtx();
            }
          });
        }, { rootMargin: '-20% 0px -70% 0px' });
        document.querySelectorAll('.profile-section').forEach(function (s) { seen.observe(s); });
      }
      syncCtx(); setInterval(syncCtx, 1500);
      add('Ask about any ticker using the data Northstar already fetched. Example: Why did AAOI total assets grow since FY2024?', 'bot');
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var q = input.value.trim(); if (!q) return;
        input.value = ''; add(q, 'user');
        var sym = tickerFrom(q, ctx.ticker);
        if (!sym) { add('Name a ticker, for example AAOI, so I can search its fetched financials.', 'bot'); return; }
        add('Searching fetched data for ' + sym + '...', 'bot');
        fetch('/api/financials?symbol=' + encodeURIComponent(sym))
          .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
          .then(function (data) { log.lastChild.remove(); add(answer(data, q), 'bot'); })
          .catch(function () {
            fetch('data/financials/' + encodeURIComponent(sym) + '.json')
              .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
              .then(function (data) { log.lastChild.remove(); add(answer(data, q), 'bot'); })
              .catch(function () { log.lastChild.textContent = 'No fetched financials found for ' + sym + '.'; });
          });
      });
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
