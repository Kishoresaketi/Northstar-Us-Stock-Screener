// Russell membership: data file sanity, app wiring, chatbot answers.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let fails = 0;
function check(name, cond) {
  if (!cond) { console.log('FAIL', name); fails++; }
}

const data = JSON.parse(fs.readFileSync(path.join(root, 'data/russell.json'), 'utf8'));
check('asOf is a date', /^\d{4}-\d{2}-\d{2}$/.test(data.asOf));
check('source named', /iShares IWB\/IWM/.test(data.source));
const r1000 = new Set(data.indices.russell1000);
const r2000 = new Set(data.indices.russell2000);
const r3000 = new Set(data.indices.russell3000);
check('1000 count sane', r1000.size > 900 && r1000.size < 1200);
check('2000 count sane', r2000.size > 1700 && r2000.size < 2200);
check('3000 is union', r3000.size === new Set([...r1000, ...r2000]).size);
check('counts match', data.counts.russell3000 === r3000.size);
check('no cash/futures junk', !r3000.has('USD') && !r3000.has('XTSLA'));
check('AAOI in Russell 1000 not 2000 (Dec 2026)', r1000.has('AAOI') && !r2000.has('AAOI'));
check('AAPL in 1000 and 3000', r1000.has('AAPL') && r3000.has('AAPL') && !r2000.has('AAPL'));
check('tickers clean', [...r3000].every(t => /^[A-Z][A-Z0-9-]{0,9}$/.test(t)));

const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
check('app loads russell.json', app.includes("fetchWithTimeout('data/russell.json'"));
check('filter applied', app.includes('russellData.sets[filters.russell].has(stock.ticker)'));
check('pill', app.includes("pills.push(['russell'"));
check('reset table', app.includes("russell: ['#russellIndex', 'all']"));
check('saved screens', app.includes('russell: f.russell') && app.includes("set('#russellIndex', state.russell, 'all')"));

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
check('select', html.includes('id="russellIndex"'));
check('chips container', html.includes('id="russellChips"'));
check('home cards', html.includes('id="homeRussell"'));
check('profile badge', html.includes('id="profileRussellBadge"'));
check('source note', html.includes('data-russell-source'));
check('script tag', html.includes('russell.js?v=1'));
check('cache busts', html.includes('app.js?v=33') && html.includes('chatbot.js?v=11') && html.includes('readability.css?v=11'));

check('cache busts', html.includes('app.js?v=33') && html.includes('chatbot.js?v=11') && html.includes('readability.css?v=11'));

const wf = fs.readFileSync(path.join(root, '.github/workflows/refresh-data.yml'), 'utf8');
check('workflow refresh', wf.includes('fetch_russell.py --if-stale') && wf.includes('continue-on-error: true'));

const chat = require(path.join(root, 'chatbot.js'));
const fake = { symbol: 'AAOI', annual: [], quarterly: [] };
check('chatbot unavailable honest', /unavailable/.test(chat.answer(fake, 'Is AAOI in Russell 2000?', {})));
chat.setRussellData(data);
check('chatbot AAOI not 2000', /AAOI is not in the Russell 2000/.test(chat.answer(fake, 'Is AAOI in Russell 2000?', {})));
check('chatbot AAOI in 1000', /AAOI is in the Russell 1000/.test(chat.answer(fake, 'Is AAOI in Russell 1000?', {})));
const htmlAns = chat.answerHTML(fake, 'Is AAOI in the Russell 3000?', {});
check('chatbot HTML verdict + date', htmlAns.includes('AAOI is in the Russell 3000') && htmlAns.includes(data.asOf));

if (fails) { console.log(fails + ' FAILURES'); process.exit(1); }
console.log('test_russell PASS', data.asOf, data.counts);
