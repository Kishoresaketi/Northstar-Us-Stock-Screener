// AAOI fixture: real values from production /api/financials?symbol=AAOI
// fetched Dec 17, 2026. FY2024, FY2025 annual; Q3 FY2026 latest quarter.
const assert = require('assert');
const chat = require('../chatbot.js');
const data = { symbol: 'AAOI',
  annual: [
    { fy: 2024, revenue: 249365000, net_income: -186733000, assets: 547032000, equity: 229112000, debt: 49051000, cash: 67428000, payables: 104969000, curr_assets: 301268000, curr_liab: 170069000, receivables: 116801000, inventory: 88135000, capex: 43406000, cfo: -69526000, shares: 49393000 },
    { fy: 2025, revenue: 455715000, net_income: -38228000, assets: 1168423000, equity: 733918000, debt: 67950000, cash: 206140000, payables: 143932000, curr_assets: 675727000, curr_liab: 257283000, receivables: 244404000, inventory: 183105000, capex: 179148000, cfo: -174428000, shares: 74998000 }],
  quarterly: [{ label: 'Q3 FY2026', revenue: 269875000, net_income: 6300000, assets: 3135626000, equity: 2241348000, debt: null, cash: 605413000, payables: 494279000, curr_assets: 1544765000, curr_liab: 660754000, receivables: 413760000, inventory: 377991000, capex: null, cfo: -2872000, shares: null }] };
const a = chat.answer(data, 'Why did AAOI total assets grow since FY2024?');
console.log(a);
assert(a.includes('$547M') && a.includes('$3.14B'));
assert(a.includes('[AAOI FY2024 assets]') && a.includes('[AAOI Q3 FY2026 assets]'));
assert(a.includes('Cash') && a.includes('Receivables') && a.includes('Inventory'));
assert(a.includes('Equity') && a.includes('Payables'));
assert(chat.tickerFrom('why did assets grow?', 'AAOI') === 'AAOI');
assert(chat.tickerFrom('Why did NVDA revenue grow?', 'AAOI') === 'NVDA');
const html = require('fs').readFileSync(__dirname + '/../index.html', 'utf8');
const css = require('fs').readFileSync(__dirname + '/../styles.css', 'utf8');
assert(html.includes('chatPanel') && html.includes('chatContext'));
assert(css.includes('position:fixed') && css.includes('@media(max-width:800px)'));
assert(css.includes('top:50%') && css.includes('nerd-pulse') && css.includes('nerd-blink'));
assert(html.includes('chatBubble') && html.includes('chatChips') && html.includes('nerd-svg'));
assert(!html.includes('bottom:18px'));
// Follow-up uses state: what about debt after assets question
const st={}; chat.answer(data,'Why did AAOI total assets grow since FY2024?',st);
const fu=chat.answer(data,'what about debt?',st);
assert(fu.includes('$49M') && fu.includes('$68M') && fu.includes('FY2024') && fu.includes('FY2025'), fu);
assert(fu.includes('missing for Q3 FY2026'), fu);
assert(fu.includes('Debt / equity went from 0.21x'), fu);
assert(!fu.includes('two comparable periods'), fu);
assert(css.includes('bottom:auto') && !css.includes('bottom:150px'), css);
assert(html.includes('styles.css?v=16') && html.includes('chatbot.js?v=11'), html);
// Ratios and margins
const r=chat.answer(data,'what are the margins and ratios?',{});
assert(r.includes('Net margin') && r.includes('Current ratio'), r);
// Multi-ticker compare
assert(JSON.stringify(chat.tickersFrom('Compare AAOI revenue with NVDA','AAOI'))===JSON.stringify(['AAOI','NVDA']));
const nvda={symbol:'NVDA',annual:[{fy:2024,revenue:79774000000,assets:65728000000},{fy:2025,revenue:130497000000,assets:111601000000}],quarterly:[]};
const cmp=chat.answerCompare([data,nvda],'Compare AAOI revenue with NVDA since FY2024',{});
assert(cmp.includes('AAOI:') && cmp.includes('NVDA:') && cmp.includes('[NVDA FY2024 revenue]'), cmp);
// Period compare explicit
const pc=chat.answer(data,'Compare AAOI assets FY2024 vs FY2025',{});
assert(pc.includes('FY2025') && pc.includes('$1.17B'), pc);
// Suggestions context
assert(chat.suggestions('AAOI','Balance sheet')[0].includes('AAOI'));

// Structured renderer: cards, bars, funding mix, collapsed sources
const st2={};
const h1=chat.answerHTML(data,'Why did AAOI total assets grow since FY2024?',st2);
assert(h1.includes('ns-verdict') && h1.includes('AAOI Total assets jumped'), h1);
assert(h1.includes('ns-card') && h1.includes('$547M') && h1.includes('$3.14B') && h1.includes('473%'), h1);
assert(h1.includes('Where it sits') && h1.includes('How it was funded') && h1.includes('ns-bar'), h1);
assert(h1.includes('Funding mix') && h1.includes('ns-mix'), h1);
assert(h1.includes('The read') && h1.includes('equity-funded'), h1);
assert(h1.includes('<details class="ns-sources">') && h1.includes('[AAOI FY2024 assets]'), h1);
// Citations collapsed, not cluttering the verdict/card area
assert(h1.indexOf('[AAOI FY2024 assets]') > h1.indexOf('ns-sources'), h1);
// Drivers biggest first: non-current (+$1.35B) before cash (+$538M)
assert(h1.indexOf('Non-current assets') < h1.indexOf('>Cash<'), h1);
const h2=chat.answerHTML(data,'what about debt?',st2);
assert(h2.includes('$49M') && h2.includes('$68M') && h2.includes('missing for Q3 FY2026'), h2);
assert(h2.includes('Debt / equity went from 0.21x'), h2);
const h3=chat.answerHTML(data,'what are the margins and ratios?',{});
assert(h3.includes('The scorecard') && h3.includes('Net margin') && h3.includes('Current ratio'), h3);
const h4=chat.answerCompareHTML([data,nvda],'Compare AAOI revenue with NVDA since FY2024',{});
assert(h4.includes('Head to head') && h4.includes('AAOI') && h4.includes('NVDA') && h4.includes('ns-bar'), h4);
assert(css.includes('.ns-bar') && css.includes('.ns-mix') && css.includes('.ns-read'), css);

// Bar widths scale to biggest driver in section and stay put (no 100% animation)
// CSP style-src 'self' blocks inline style attributes, so widths/colours ride
// in data-w/data-c and paintBars() applies them via CSSOM after insertion.
const barWidths=[...h1.matchAll(/ns-fill[^>]*data-w="(\d+)" data-c="(#[0-9a-f]{6})"/gi)];
assert(barWidths.length>=8, h1);
const widths=barWidths.map(m=>Number(m[1]));
assert(widths[0]===100, widths); // Non-current assets, biggest in Where it sits
assert(widths[1]>=35&&widths[1]<=45, widths); // Cash +$538M vs +$1.35B
assert(widths.some(w=>w<30), widths); // smaller drivers are not full width
assert(!widths.every(w=>w===100), widths);
assert(!/ns-fill[^>]*style=/.test(h1)&&!/ns-mix-seg[^>]*style=/.test(h1), h1);
// Funding mix segments: shares sum to exactly 100, colours in data-c
const segs=[...h1.matchAll(/ns-mix-seg" data-w="(\d+)" data-c="(#[0-9a-f]{6})"/gi)];
assert(segs.length>=2, h1);
assert(segs.reduce((s,m)=>s+Number(m[1]),0)===100, segs.map(m=>m[1]));
assert(segs[0][1]==='84'&&segs[1][1]==='16', segs.map(m=>m[1]));
assert(css.includes('.ns-bar>.ns-fill')&&css.includes('.ns-mix>.ns-mix-seg')&&css.includes('animation:none'), css);
assert(css.includes('height:16px')&&css.includes('min-height:16px'), css);
// paintBars applies width/flex/background via CSSOM (not blocked by CSP)
const src=require('fs').readFileSync(__dirname+'/../chatbot.js','utf8');
assert(src.includes('function paintBars')&&src.includes('paintBars(d)'), 'paintBars wired');
assert(src.includes("el.style.width = w + '%'")&&src.includes('el.style.backgroundColor = c'), 'CSSOM paint');
// Period consistency for suggested question: FY2024 -> Q3 FY2026 everywhere, no FY2025
const gm=chat.growthModel(data,'assets',2024,null);
assert(gm.fromLabel==='FY2024'&&gm.toLabel==='Q3 FY2026', gm);
assert(gm.card.label.includes('FY2024')&&gm.card.label.includes('Q3 FY2026'), gm.card);
assert(!JSON.stringify(gm).includes('FY2025'), JSON.stringify(gm).slice(0,600));
const st3={fromFy:2024,toFy:2025,field:'assets'};
const h5=chat.answerHTML(data,'Why did AAOI total assets grow since FY2024?',st3);
assert(h5.includes('Q3 FY2026')&&!h5.includes('FY2025'), h5.slice(0,800));
assert(st3.toFy===null, st3);
console.log(h1.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').slice(0,900));
console.log('test_chatbot.js PASS');

// Size bucket fallback chain (Dec 18 2026): AAOI profile $3.4B Mid cap
const aaoiCap={...data,_cap:3400000000,_fund:{},_quote:{price:37.24}};
assert(chat.answer(aaoiCap,'is AAOI mid cap?',{}).includes('Mid cap ($2B-$10B)'));
assert(chat.answer(aaoiCap,'is AAOI mid cap?',{}).includes('[AAOI summary cap]'));
assert(chat.answerHTML(aaoiCap,'what size bucket is AAOI?',{}).includes('Mid cap'));
// price x shares fallback when summary/fundamentals missing
const aaoiPx={...data,_fund:{},_quote:{price:37.24}};
assert(chat.marketCapOf(aaoiPx).source==='quote price x latest shares');
assert(chat.answer(aaoiPx,'how big is AAOI?',{}).includes('Mid cap'));
// NVDA mega via fundamentals, micro, true N/A
assert(chat.answer({symbol:'NVDA',annual:[],quarterly:[],_fund:{marketCap:4.5e12}},'how big is NVDA?',{}).includes('Mega cap'));
assert(chat.answer({symbol:'TINY',annual:[],quarterly:[],_cap:120e6},'size bucket?',{}).includes('Micro cap'));
assert(chat.answer({symbol:'NONE',annual:[],quarterly:[],_fund:{}},'size bucket?',{}).includes('Size N/A'));
console.log('cap fallback tests PASS');
