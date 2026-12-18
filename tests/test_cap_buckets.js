// Market-cap buckets: boundaries, filter wiring, chatbot, universe refresh.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const chat = require(path.join(root, 'chatbot.js'));
let fail = 0; const ok = (c, m) => { if (!c) { console.error('FAIL', m); fail++; } };
// Extract and eval the pure bucket definition from app.js
const m = app.match(/const CAP_BUCKETS = \[[\s\S]*?\n\];\nfunction capBucketOf[\s\S]*?\n\}/);
ok(!!m, 'bucket definition present');
const capBucketOf = new Function(m[0] + '; return capBucketOf;')();
const cases = [[3e12,'mega'],[200e9,'mega'],[199.9e9,'large'],[10e9,'large'],[9.9e9,'mid'],[2e9,'mid'],
  [1.9e9,'small'],[300e6,'small'],[299e6,'micro'],[1e6,'micro'],[null,'na'],[NaN,'na'],[undefined,'na']];
for (const [cap, want] of cases) ok(capBucketOf(cap).key === want, `bucket ${cap} -> ${want}, got ${capBucketOf(cap).key}`);
ok(app.includes("capBucketOf(stock.capNum).key !== filters.cap"), 'filter uses buckets');
ok(app.includes("['capBucket', 'Size']"), 'Size column');
ok(index.includes('value="mega"') && index.includes('value="micro"') && index.includes('value="na"'), 'select options');
ok(index.includes('id="capBucketChips"') && index.includes('id="homeCapBuckets"') && index.includes('id="profileCapBadge"'), 'chips/home/badge containers');
ok(index.includes('data-col="capBucket"'), 'Size th');
ok(index.includes('cap-buckets.js?v=1'), 'cap-buckets script');
const data = { symbol: 'AAOI', annual: [], quarterly: [], _fund: { marketCap: 3.4e9 } };
ok(/Mid cap/.test(chat.answer(data, 'is AAOI mid cap?', {})), 'chatbot mid cap');
ok(/Mega cap/.test(chat.answer({ symbol: 'NVDA', annual: [], _fund: { marketCap: 4e12 } }, 'what size bucket is NVDA?', {})), 'chatbot mega');
ok(/Size N\/A/.test(chat.answer({ symbol: 'XYZ', annual: [], _fund: {} }, 'market cap?', {})), 'chatbot N/A');
ok(/Mid cap/.test(chat.answerHTML(data, 'how big is AAOI?', {})), 'chatbot HTML bucket');
const universe = JSON.parse(fs.readFileSync(path.join(root, 'scripts/universe/all_listed.json'), 'utf8'));
ok(Object.keys(universe).length === 5515, 'universe refreshed to 5515, got ' + Object.keys(universe).length);
ok(!!universe.NLST && !!universe.AASE, 'new listings present');
ok(!universe.AES && !universe.IRDM, 'delisted removed');
console.log(fail ? `${fail} failures` : 'test_cap_buckets PASS');
process.exit(fail ? 1 : 0);
