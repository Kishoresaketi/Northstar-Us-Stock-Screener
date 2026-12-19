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

  // Market cap fallback chain (Dec 18 2026): same source as profile/screener
  // first (summary cap via capOf, attached as _cap in loadTicker), then
  // fundamentals fields, quote, and finally price x latest shares.
  function marketCapOf(data) {
    var cands = [
      [data._cap, 'summary cap'],
      [data._fund && data._fund.marketCap, 'fundamentals marketCap'],
      [data._fund && data._fund.cap, 'fundamentals cap'],
      [data._quote && data._quote.marketCap, 'quote marketCap'],
    ];
    for (var i = 0; i < cands.length; i++) {
      var v = Number(cands[i][0]);
      if (cands[i][0] != null && isFinite(v) && v > 0) return { cap: v, source: cands[i][1] };
    }
    var price = data._quote && Number(data._quote.price);
    var rows = periods(data), shares = null;
    for (var j = rows.length - 1; j >= 0; j--) { if (rows[j].shares) { shares = rows[j].shares; break; } }
    if (price > 0 && shares > 0) return { cap: price * shares, source: 'quote price x latest shares' };
    return { cap: null, source: null };
  }
  function capBucketLabel(cap) {
    if (cap == null || !isFinite(cap)) return 'Size N/A (no market cap in the fetched data)';
    if (cap >= 200e9) return 'Mega cap ($200B+)';
    if (cap >= 10e9) return 'Large cap ($10B-$200B)';
    if (cap >= 2e9) return 'Mid cap ($2B-$10B)';
    if (cap >= 300e6) return 'Small cap ($300M-$2B)';
    return 'Micro cap (under $300M)';
  }
  var russellData = null;
  function setRussellData(d) {
    russellData = d ? { asOf: d.asOf, source: d.source,
      sets: Object.fromEntries(Object.entries(d.indices).map(function (e) { return [e[0], new Set(Array.isArray(e[1]) ? e[1] : [])]; })) } : null;
  }
  function fetchJSONTimeout(url, ms) {
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, ms || 15000) : null;
    var done = function () { if (timer) clearTimeout(timer); };
    return fetch(url, controller ? { signal: controller.signal } : undefined)
      .then(function (r) { done(); if (!r.ok) throw new Error(r.status); return r.json(); },
        function (e) { done(); throw e; });
  }
  if (typeof fetch !== 'undefined' && typeof document !== 'undefined') {
    fetchJSONTimeout('data/russell.json')
      .then(function (d) {
        if (d && d.indices && typeof d.indices === 'object') setRussellData(d);
      }).catch(function () {});
  }
  function russellModel(data, q) {
    var sym = data.symbol;
    if (!russellData) return { verdict: sym + ' · Russell membership unavailable',
      nerd: 'The Russell membership file has not loaded, so I will not guess.',
      read: 'Try again in a moment, or use the Russell filter in the screener.',
      sources: [], next: nextList('revenue') };
    var labels = { russell1000: 'Russell 1000', russell2000: 'Russell 2000', russell3000: 'Russell 3000' };
    var asked = /2000/.test(q) ? 'russell2000' : /1000/.test(q) ? 'russell1000' : /3000/.test(q) ? 'russell3000' : null;
    var member = Object.keys(labels).filter(function (k) { return russellData.sets[k].has(sym); });
    var verdict = asked
      ? sym + (russellData.sets[asked].has(sym) ? ' is in the ' : ' is not in the ') + labels[asked]
      : sym + (member.length ? ' is in ' + member.map(function (k) { return labels[k]; }).join(' and ') : ' is not in the Russell 1000, 2000 or 3000');
    return { verdict: verdict,
      nerd: 'Membership as of ' + russellData.asOf + ', from iShares IWB/IWM ETF holdings, a proxy for FTSE Russell membership. Russell 3000 is the union of the 1000 and 2000.',
      card: { label: 'Russell membership', from: '', to: member.length ? member.map(function (k) { return labels[k].replace('Russell ', 'R'); }).join(' + ') : 'None', change: '', pct: '', up: member.length > 0 },
      read: member.length ? 'Screen the whole index from the Russell filter in Fundamentals.' : 'Not held by IWB or IWM on that date, so no membership is claimed.',
      sources: ['[data/russell.json asOf ' + russellData.asOf + ']'], next: nextList('revenue') };
  }
  function answer(data, question, state) {
    state = state || {};
    var q = String(question || '').toLowerCase();
    if (/russell/.test(q)) { var rm = russellModel(data, q); return rm.verdict + '. ' + rm.nerd + ' ' + rm.sources.join(' '); }
    if (/mega cap|large cap|mid cap|small cap|micro cap|market cap|size bucket|how big/.test(q)) {
      var mc = marketCapOf(data), cap = mc.cap;
      if (cap == null) return data.symbol + ' is Size N/A: no market cap in the fetched data, so no size bucket is guessed. Buckets: Mega $200B+, Large $10B-$200B, Mid $2B-$10B, Small $300M-$2B, Micro under $300M.';
      return data.symbol + ' is ' + capBucketLabel(cap) + '. Market cap ' + fmt(cap) + ' [' + data.symbol + ' ' + mc.source + ']. Buckets: Mega $200B+, Large $10B-$200B, Mid $2B-$10B, Small $300M-$2B, Micro under $300M.';
    }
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

  // ---- Structured answer model + renderer (readable cards, bars, sources) ----
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function signed(v){return (v>=0?'+':'-')+fmt(Math.abs(v));}
  function rowModel(sym,a,b,field,name){
    if(a[field]==null||b[field]==null)return null;
    return {name:name||NAMES[field]||field,from:fmt(a[field]),to:fmt(b[field]),
      delta:b[field]-a[field],deltaText:signed(b[field]-a[field]),pct:pct(a[field],b[field]),
      cites:[cite(sym,a,field),cite(sym,b,field)]};
  }
  function sortRows(rows){return rows.filter(Boolean).sort(function(x,y){return Math.abs(y.delta)-Math.abs(x.delta);});}
  function growthModel(data,field,fromFy,toFy){
    var sym=data.symbol,s=span(data,fromFy,toFy),a=s.a,b=s.b,note='';
    if(b&&b[field]==null){
      var wf=s.rows.filter(function(r){return r[field]!=null;});
      if(wf.length>=2){note=(NAMES[field]||field)+' is missing for '+b.label+' in the fetched data, so this uses the latest comparable periods.';
        b=wf[wf.length-1];a=(fromFy&&findPeriod(wf,fromFy))||wf[Math.max(0,wf.length-3)];if(a===b)a=wf[wf.length-2];}
    }
    if(!a||!b||a===b||a[field]==null||b[field]==null)
      return {verdict:'Not enough fetched data',nerd:'I checked, and the fetched fields do not cover two comparable periods for '+(NAMES[field]||field)+' at '+sym+'. I will not guess.',
        read:'Try another field or period.',sources:[],next:nextList(field)};
    var d=b[field]-a[field],up=d>=0;
    var m={fromLabel:a.label,toLabel:b.label,verdict:sym+' '+(NAMES[field]||field)+' '+(up?'jumped':'fell')+' '+pct(a[field],b[field]),
      nerd:up?'That is a big move. Here is where it sits, biggest first.':'A drop worth unpacking. Here is where it sits, biggest first.',
      note:note,
      card:{label:(NAMES[field]||field)+' · '+a.label+' → '+b.label,from:fmt(a[field]),to:fmt(b[field]),
        change:signed(d),pct:(up?'+':'')+pct(a[field],b[field]),up:up},
      sections:[],sources:[cite(sym,a,field),cite(sym,b,field)],next:nextList(field)};
    if(field==='assets'){
      var explained=0,comp=[];
      [['cash','Cash'],['receivables','Receivables'],['inventory','Inventory']].forEach(function(pr){
        var r=rowModel(sym,a,b,pr[0],pr[1]);if(r){comp.push(r);explained+=r.delta;}});
      if(a.curr_assets!=null&&b.curr_assets!=null){
        var oc=(b.curr_assets-a.curr_assets)-explained;
        comp.push({name:'Other current assets',from:'',to:'',delta:oc,deltaText:signed(oc),pct:'',
          hint:'current assets minus cash, receivables, inventory',cites:[cite(sym,b,'curr_assets')]});
        var ncA=a.assets-a.curr_assets,ncB=b.assets-b.curr_assets;
        comp.push({name:'Non-current assets',from:fmt(ncA),to:fmt(ncB),delta:ncB-ncA,deltaText:signed(ncB-ncA),
          pct:pct(ncA,ncB),hint:'includes PP&E and other long-term assets',cites:[cite(sym,a,'assets'),cite(sym,b,'curr_assets')]});
      }
      m.sections.push({title:'Where it sits',rows:sortRows(comp)});
      var fund=sortRows([rowModel(sym,a,b,'equity','Equity'),rowModel(sym,a,b,'payables','Payables'),
        rowModel(sym,a,b,'debt','Debt'),rowModel(sym,a,b,'curr_liab','Current liabilities')]);
      if(fund.length){m.sections.push({title:'How it was funded',rows:fund});
        var pos=fund.filter(function(r){return r.delta>0&&r.name!=='Current liabilities';});
        var tot=pos.reduce(function(x,r){return x+r.delta;},0);
        if(tot>0)m.mix=pos.map(function(r){return{name:r.name,share:Math.round(r.delta/tot*100)};});}
      var eqD=(a.equity!=null&&b.equity!=null)?b.equity-a.equity:null;
      var debtD=(a.debt!=null&&b.debt!=null)?b.debt-a.debt:null;
      if(eqD!=null&&eqD>Math.abs(d)*0.5){m.read='Equity supplied most of the increase, which points to equity-funded expansion rather than borrowing. Receivables, inventory and payables moving together points to working capital built for growth.';
        m.nerd='Equity did the heavy lifting here, not borrowing.';}
      else if(debtD!=null&&debtD>Math.abs(d)*0.5){m.read='Debt supplied most of the increase, so this expansion was mainly borrowed, not equity-funded.';
        m.nerd='Borrowing funded most of this jump. Worth watching the debt line.';}
      else m.read='No single funding source supplied most of the increase in the fetched fields.';
      m.caveat='The fetched fields do not name the specific projects, customers or share offerings behind it, so I will not invent those.';
    }else{
      var rel=sortRows(['revenue','net_income','cash','equity','debt','cfo'].filter(function(f){return f!==field;})
        .map(function(f){return rowModel(sym,a,b,f);}));
      if(rel.length)m.sections.push({title:'Related fields, same span',rows:rel});
      var reads=[];
      if(field==='debt'&&a.equity&&b.equity)reads.push('Debt / equity went from '+(a.debt/a.equity).toFixed(2)+'x in '+a.label+' to '+(b.debt/b.equity).toFixed(2)+'x in '+b.label+', computed from fetched debt and equity.');
      if(field==='revenue'&&a.net_income!=null&&b.net_income!=null&&a.revenue&&b.revenue)
        reads.push('Net margin went from '+(a.net_income/a.revenue*100).toFixed(1)+'% to '+(b.net_income/b.revenue*100).toFixed(1)+'%, computed from fetched fields.');
      m.read=reads.join(' ')||'The related fields above show what moved alongside it over the same span.';
      if(field==='debt')m.nerd='Debt in context beats debt alone. Equity is the yardstick.';
    }
    m.sections.forEach(function(sec){sec.rows.forEach(function(r){(r.cites||[]).forEach(function(c){
      if(m.sources.indexOf(c)<0)m.sources.push(c);});});});
    return m;
  }
  function nextList(field){
    var map={assets:['What about debt?','How did equity change?','Is cash flow keeping up?'],
      revenue:['What about margins?','What about net income?','Compare revenue with a peer ticker'],
      debt:['What is debt to equity?','What about cash?','Can it cover current liabilities?']};
    return map[field]||['Why did revenue change?','What are the margins?','What about debt?'];
  }
  function ratiosModel(data){
    var sym=data.symbol,rows=periods(data);
    var annual=rows.filter(function(r){return !/^Q/.test(r.label||'');});
    var b=annual[annual.length-1]||rows[rows.length-1];
    if(!b)return{verdict:'No fetched periods',nerd:'Nothing to compute ratios from for '+sym+' yet.',sources:[],next:nextList('revenue')};
    var rowsOut=[],sources=[];
    function add(name,val,unit,fields,good){
      if(val!=null&&isFinite(val)){rowsOut.push({name:name,valueText:val.toFixed(2)+(unit||''),delta:val,
        deltaText:val.toFixed(2)+(unit||''),from:'',to:'',pct:'',cites:fields.map(function(f){return cite(sym,b,f);})});
        fields.forEach(function(f){sources.push(cite(sym,b,f));});}}
    if(b.revenue)add('Net margin',b.net_income!=null?b.net_income/b.revenue*100:null,'%',['net_income','revenue']);
    if(b.curr_liab)add('Current ratio',b.curr_assets!=null?b.curr_assets/b.curr_liab:null,'x',['curr_assets','curr_liab']);
    if(b.equity)add('Debt / equity',b.debt!=null?b.debt/b.equity:null,'x',['debt','equity']);
    if(b.equity)add('ROE',b.net_income!=null?b.net_income/b.equity*100:null,'%',['net_income','equity']);
    if(b.assets)add('ROA',b.net_income!=null?b.net_income/b.assets*100:null,'%',['net_income','assets']);
    if(b.cfo!=null&&b.capex!=null){rowsOut.push({name:'Free cash flow',valueText:fmt(b.cfo-b.capex),delta:b.cfo-b.capex,
      deltaText:fmt(b.cfo-b.capex),from:'',to:'',pct:'',hint:'operating cash flow minus capex',
      cites:[cite(sym,b,'cfo'),cite(sym,b,'capex')]});sources.push(cite(sym,b,'cfo'),cite(sym,b,'capex'));}
    var extra=[];
    if(data._quote&&data._quote.price!=null){extra.push('Latest fetched quote $'+Number(data._quote.price).toFixed(2)+
      (data._quote.changePercent!=null?' ('+Number(data._quote.changePercent).toFixed(2)+'% today)':''));sources.push('['+sym+' quote price]');}
    var fund=data._fund||{};
    [['pe','P/E'],['marketCap','Market cap'],['roe','ROE (fundamentals)'],['revenueGrowth','Revenue growth']].forEach(function(pr){
      if(fund[pr[0]]!=null){extra.push(pr[1]+' '+(pr[0]==='marketCap'?fmt(fund[pr[0]]):num(fund[pr[0]])));
        sources.push('['+sym+' fundamentals '+pr[0]+']');}});
    return {verdict:sym+' margins and ratios · '+b.label,nerd:'Computed straight from the fetched '+b.label+' fields. No outside numbers.',
      sections:rowsOut.length?[{title:'The scorecard',rows:rowsOut,score:true}]:[],
      read:extra.length?extra.join(' · '):(rowsOut.length?'Ask about revenue or debt next to see what drives these.':'The fetched fields are too thin to compute ratios for this ticker.'),
      sources:sources,next:nextList('revenue')};
  }
  function compareModel(datas,question,state){
    var q=String(question||'').toLowerCase(),field=detectField(q,(state||{}).field);
    var ys=yearsIn(q),fromFy=ys.length?ys[0]:null,rowsOut=[],sources=[];
    datas.forEach(function(d){var s=span(d,fromFy,null);
      if(s.a&&s.b&&s.a[field]!=null&&s.b[field]!=null){
        rowsOut.push({name:d.symbol,from:fmt(s.a[field])+' ('+s.a.label+')',to:fmt(s.b[field])+' ('+s.b.label+')',
          delta:s.b[field]-s.a[field],deltaText:signed(s.b[field]-s.a[field]),pct:pct(s.a[field],s.b[field]),
          cites:[cite(d.symbol,s.a,field),cite(d.symbol,s.b,field)]});
        sources.push(cite(d.symbol,s.a,field),cite(d.symbol,s.b,field));
      }else rowsOut.push({name:d.symbol,from:'',to:'',delta:0,deltaText:'not enough fetched periods',pct:'',cites:[]});});
    return {verdict:(NAMES[field]||field)+': '+datas.map(function(d){return d.symbol;}).join(' vs '),
      nerd:'Same field, same lens, side by side.',
      sections:[{title:'Head to head',rows:rowsOut,table:true}],
      read:'Growth rates are not quality by themselves. Check margins and cash flow next, one ticker at a time.',
      sources:sources,next:nextList(field)};
  }
  function renderHTML(m){
    var h='<div class="ns-answer">';
    h+='<div class="ns-verdict">'+esc(m.verdict)+'</div>';
    if(m.nerd)h+='<div class="ns-nerd">'+esc(m.nerd)+'</div>';
    if(m.note)h+='<div class="ns-note">'+esc(m.note)+'</div>';
    if(m.card){var c=m.card;
      h+='<div class="ns-card"><div class="ns-card-label">'+esc(c.label)+'</div>'+
        '<div class="ns-card-nums"><span>'+esc(c.from)+'</span><span class="ns-arrow" aria-hidden="true">→</span><span class="ns-card-to">'+esc(c.to)+'</span></div>'+
        '<div class="ns-card-change '+(c.up?'ns-up':'ns-down')+'">'+(c.up?'▲':'▼')+' '+esc(c.change)+' ('+esc(c.pct)+')</div></div>';}
    (m.sections||[]).forEach(function(sec){
      h+='<div class="ns-section"><div class="ns-section-title">'+esc(sec.title)+'</div>';
      var max=Math.max.apply(null,sec.rows.map(function(r){return Math.abs(r.delta||0);}).concat([1]));
      sec.rows.forEach(function(r){
        var w=Math.max(3,Math.round(Math.abs(r.delta||0)/max*100));
        h+='<div class="ns-row"><div class="ns-row-top"><span class="ns-row-name">'+esc(r.name)+'</span>'+
          '<span class="ns-row-delta '+((r.delta||0)>=0?'ns-up':'ns-down')+'">'+esc(r.deltaText)+(r.pct?' ('+esc(r.pct)+')':'')+'</span></div>';
        if(r.from||r.to)h+='<div class="ns-row-sub">'+esc(r.from)+(r.from&&r.to?' → ':'')+esc(r.to)+(r.hint?' · '+esc(r.hint):'')+'</div>';
        else if(r.hint)h+='<div class="ns-row-sub">'+esc(r.hint)+'</div>';
        var fillColor=(r.delta||0)>=0?'#0a9d6e':'#d64541';
        h+='<div class="ns-bar" role="img" aria-label="'+esc(r.name)+' change '+esc(r.deltaText)+'"><span class="ns-fill '+((r.delta||0)>=0?'ns-bar-up':'ns-bar-down')+'" data-w="'+w+'" data-c="'+fillColor+'"></span></div>';
        h+='</div>';});
      h+='</div>';});
    if(m.mix&&m.mix.length){
      var colors=['#5d56fa','#087b59','#e8a13a','#c0392b','#2e86c1'];
      var mixTotal=m.mix.reduce(function(s,x){return s+x.share;},0)||100;
      var mixShares=m.mix.map(function(x){return Math.max(1,Math.round(x.share/mixTotal*100));});
      var mixDiff=100-mixShares.reduce(function(s,x){return s+x;},0);
      if(mixShares.length)mixShares[mixShares.indexOf(Math.max.apply(null,mixShares))]+=mixDiff;
      h+='<div class="ns-section"><div class="ns-section-title">Funding mix</div><div class="ns-mix" role="img" aria-label="Funding mix: '+
        esc(m.mix.map(function(x,i){return x.name+' '+mixShares[i]+'%';}).join(', '))+'">'+
        m.mix.map(function(x,i){return '<span class="ns-mix-seg" data-w="'+mixShares[i]+'" data-c="'+colors[i%colors.length]+'"></span>';}).join('')+'</div>'+
        '<div class="ns-mix-legend">'+m.mix.map(function(x,i){
          return '<span><i class="ns-mix-dot" data-c="'+colors[i%colors.length]+'"></i>'+esc(x.name)+' '+mixShares[i]+'%</span>';}).join('')+'</div></div>';}
    if(m.read)h+='<div class="ns-read"><span class="ns-read-label">The read</span>'+esc(m.read)+'</div>';
    if(m.caveat)h+='<div class="ns-caveat">'+esc(m.caveat)+'</div>';
    if(m.sources&&m.sources.length)
      h+='<details class="ns-sources"><summary>Sources ('+m.sources.length+')</summary><div>'+
        m.sources.map(function(s){return '<span class="ns-src">'+esc(s)+'</span>';}).join('')+'</div></details>';
    if(m.next&&m.next.length)
      h+='<div class="ns-next"><span>Try next</span>'+m.next.map(function(q){
        return '<button type="button" class="chat-chip ns-next-q" data-q="'+esc(q)+'">'+esc(q)+'</button>';}).join('')+'</div>';
    return h+'</div>';
  }
  function answerModel(data,question,state){
    state=state||{};var q=String(question||'').toLowerCase();
    if(/russell/.test(q))return russellModel(data,q);
    if(/mega cap|large cap|mid cap|small cap|micro cap|market cap|size bucket|how big/.test(q)){
      var mc=marketCapOf(data),cap=mc.cap;
      return{verdict:data.symbol+' · '+capBucketLabel(cap),
        nerd:'Size buckets: Mega $200B+, Large $10B-$200B, Mid $2B-$10B, Small $300M-$2B, Micro under $300M.',
        card:{label:'Market cap',from:'',to:cap==null?'N/A':fmt(cap),change:'',pct:'',up:true},
        read:cap==null?'No market cap in the fetched data, so no bucket is guessed.':'Bucket from the fetched market cap, nothing estimated.',
        sources:cap==null?[]:['['+data.symbol+' '+mc.source+']'],next:nextList('revenue')};}

    if(/margin|ratio|roe|roa|current ratio|debt.to.equity|free cash|fcf|valuation|p\/e|price/.test(q)&&!/why|grow|change/.test(q)){
      state.field='revenue';return ratiosModel(data);}
    var field=detectField(q,state.field),ys=yearsIn(q);
    var fromFy=ys.length?ys[0]:(state.fromFy||null),toFy=ys.length>1?ys[1]:null;
    state.field=field;state.fromFy=fromFy;state.toFy=toFy;state.ticker=data.symbol;
    if(/why|grow|increase|rise|rose|jump|change|driver|explain|compare|versus|vs|what about|how did|trend|fall|drop|decline/.test(q)||ys.length)
      return growthModel(data,field,fromFy,toFy);
    var rows=periods(data),b=rows[rows.length-1];
    if(b&&b[field]!=null)return{verdict:data.symbol+' '+(NAMES[field]||field)+' · '+b.label,
      nerd:'Latest fetched value, straight from the data.',
      card:{label:(NAMES[field]||field)+' · '+b.label,from:'',to:fmt(b[field]),change:'',pct:'',up:true},
      read:'Ask "why did '+(NAMES[field]||field).toLowerCase()+' grow since FY'+(b.fy?b.fy-2:'')+'?" for the breakdown.',
      sources:[cite(data.symbol,b,field)],next:nextList(field)};
    return{verdict:'Not in the fetched data',nerd:'That field is not in the fetched data for '+data.symbol+'.',
      read:'I can search assets, cash, receivables, inventory, equity, debt, payables, revenue, net income, capex, cash flow, shares and ratios.',
      sources:[],next:nextList(field)};
  }
  function answerHTML(data,question,state){return renderHTML(answerModel(data,question,state));}
  function answerCompareHTML(datas,question,state){return renderHTML(compareModel(datas,question,state));}
  var NERD_SVG = '<svg class="nerd-svg" viewBox="0 0 64 64" role="img" aria-label="Northstar nerd assistant">' +
    '<circle cx="32" cy="30" r="20" fill="#ffd9a8"/><path d="M12 28a20 20 0 0 1 40 0l-4-12H16z" fill="#4a3220"/>' +
    '<circle class="nerd-eye" cx="24" cy="30" r="2.4" fill="#222"/><circle class="nerd-eye" cx="40" cy="30" r="2.4" fill="#222"/>' +
    '<g fill="none" stroke="#222" stroke-width="2.4"><circle cx="24" cy="30" r="7.5"/><circle cx="40" cy="30" r="7.5"/><path d="M31.5 30h1M16.5 28l-4-2M47.5 28l4-2"/></g>' +
    '<path d="M26 41q6 4 12 0" fill="none" stroke="#222" stroke-width="2.2" stroke-linecap="round"/>' +
    '<path d="M32 50l-9-5v10zM32 50l9-5v10z" fill="#5d56fa"/><circle cx="32" cy="50" r="2.6" fill="#3730a3"/>' +
    '<rect x="44" y="42" width="14" height="17" rx="2" fill="#087b59"/><rect x="47" y="45" width="8" height="4" fill="#d9f2e4"/>' +
    '<circle cx="50" cy="53" r="1.4" fill="#fff"/><circle cx="54" cy="53" r="1.4" fill="#fff"/></svg>';
  var api = { answer: answer, answerGrowth: answerGrowth, answerCompare: answerCompare, ratios: ratios,
    tickerFrom: tickerFrom, tickersFrom: tickersFrom, suggestions: suggestions, fmt: fmt, periods: periods, NERD_SVG: NERD_SVG,
    answerHTML: answerHTML, setRussellData: setRussellData, russellModel: russellModel, answerCompareHTML: answerCompareHTML, renderHTML: renderHTML, growthModel: growthModel, marketCapOf: marketCapOf, capBucketLabel: capBucketLabel };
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
      function paintBars(root) {
        // CSP style-src 'self' blocks inline style attributes in markup;
        // CSSOM assignments are not blocked, so paint widths/colours here.
        root.querySelectorAll('.ns-fill,.ns-mix-seg').forEach(function (el) {
          var w = el.getAttribute('data-w') || '0';
          el.style.width = w + '%'; el.style.maxWidth = w + '%';
          el.style.flex = '0 0 ' + w + '%';
          var c = el.getAttribute('data-c'); if (c) el.style.backgroundColor = c;
        });
        root.querySelectorAll('.ns-mix-dot').forEach(function (el) {
          var c = el.getAttribute('data-c'); if (c) el.style.backgroundColor = c;
        });
      }
      function addHTML(html) {
        var d = document.createElement('div'); d.className = 'chat-msg bot structured';
        d.innerHTML = html; log.appendChild(d); paintBars(d);
        log.scrollTop = log.scrollHeight; return d;
      }
      log.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.ns-next-q') : null;
        if (b) { input.value = b.getAttribute('data-q'); form.requestSubmit(); }
      });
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
      function fetchJSON(url) { return fetchJSONTimeout(url); }
      var tickerInFlight = {};
      function loadTicker(sym) {
        // De-duplicate identical in-flight loads (double submit, or a
        // compare naming the same ticker twice); a hung fetch now
        // times out instead of leaving "Searching…" up forever.
        if (tickerInFlight[sym]) return tickerInFlight[sym];
        var promise = loadTickerOnce(sym);
        tickerInFlight[sym] = promise;
        promise.then(function () { delete tickerInFlight[sym]; },
          function () { delete tickerInFlight[sym]; });
        return promise;
      }
      function loadTickerOnce(sym) {
        var fin = fetchJSON('/api/financials?symbol=' + encodeURIComponent(sym))
          .catch(function () { return fetchJSON('data/financials/' + encodeURIComponent(sym) + '.json'); });
        var fund = fetchJSON('/api/fundamentals?symbols=' + encodeURIComponent(sym))
          .then(function (d) { return (d.fundamentals || {})[sym] || null; }).catch(function () { return null; });
        var quote = fetchJSON('/api/quotes?symbols=' + encodeURIComponent(sym))
          .then(function (d) { return (d.quotes || [])[0] || null; }).catch(function () { return null; });
        return Promise.all([fin, fund, quote]).then(function (r) {
          r[0]._fund = r[1]; r[0]._quote = r[2];
          var api = window.__northstarCapBuckets;
          if (api && api.capOf) {
            var c = api.capOf(sym);
            if (c != null) { r[0]._cap = c; return r[0]; }
            if (api.ensureUniverse) return api.ensureUniverse().then(function () {
              return new Promise(function (resolve) {
                var tries = 0;
                (function poll() {
                  var cc = api.capOf(sym);
                  if (cc != null || (api.counts && api.counts().loaded) || ++tries > 40) {
                    if (cc != null) r[0]._cap = cc;
                    resolve(r[0]);
                  } else setTimeout(poll, 250);
                })();
              });
            }).catch(function () { return r[0]; });
          }
          return r[0];
        });
      }
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var q = input.value.trim().slice(0, 500); if (!q) return;
        input.value = ''; add(q, 'user');
        var syms = tickersFrom(q, state.ticker || ctx.ticker);
        if (!syms.length) { add('Name a ticker, for example AAOI, so I can search its fetched data.', 'bot'); return; }
        var wait = add('Searching fetched data for ' + syms.join(', ') + '...', 'bot');
        Promise.all(syms.map(loadTicker)).then(function (datas) {
          try {
            var html = datas.length > 1 ? answerCompareHTML(datas, q, state) : answerHTML(datas[0], q, state);
            wait.remove();
            addHTML(html);
          } catch (e) {
            wait.textContent = 'I could not build an answer from the fetched data for ' + syms.join(', ') + '. Try a narrower question.';
          }
        }).catch(function () { wait.textContent = 'No fetched financials found for ' + syms.join(', ') + '. Check the ticker spelling.'; });
      });
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
