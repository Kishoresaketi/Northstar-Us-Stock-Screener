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
assert(html.includes('styles.css?v=12') && html.includes('chatbot.js?v=3'), html);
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
console.log('test_chatbot.js PASS');
