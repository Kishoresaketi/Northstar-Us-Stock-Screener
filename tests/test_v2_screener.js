// V2 Premium Screener layer: scoped, delegating, accessible, no data logic.
const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync('index.html','utf8'),css=fs.readFileSync('v2-screener.css','utf8'),
js=fs.readFileSync('v2-screener.js','utf8'),app=fs.readFileSync('app.js','utf8');
assert(html.includes('v2-screener.css?v=3')&&html.includes('v2-screener.js?v=4'),'screener assets wired');
assert(html.includes('chatbot.js?v=11')&&html.includes('styles.css?v=16'),'chatbot structured/bar fix preserved');

assert(html.includes('v2-screener.css?v=3')&&html.includes('v2-screener.js?v=4'),'screener assets wired');
assert(html.includes('chatbot.js?v=11')&&html.includes('styles.css?v=16'),'chatbot structured/bar fix preserved');
// every css rule except .v2-only hiding is v2-scoped
const unscoped=css.split('}').filter(b=>b.includes('{')&&!b.includes('data-look="v2"')&&!b.includes('.v2-only')&&!b.includes(':not([data-look="v2"])')&&!b.trim().startsWith('/*')&&!b.includes('@media'));
assert.strictEqual(unscoped.length,0,'unscoped screener css: '+unscoped.join('|'));
assert(!/fetch\(|XMLHttpRequest/.test(js),'no new fetching');
for(const s of ['Fundamentals','Valuation','Profitability','Financial health','Growth','Technical indicators','Dividends','Ownership','Northstar Score','Advanced filters','Custom formulas'])
  assert(js.includes(s)||html.includes(s),'category '+s);
for(const s of ['v2ActiveBar','Clear all','Apply filters','Reset All','All columns','Restore V2 defaults','Search columns','aria-live','aria-sort','prefers-reduced-motion','focus-visible'])
  assert((js+css).includes(s),'feature '+s);
for(const c of ['price','cap','pe','growth','roe','roce','debt','fcfYield','score','sector'])
  assert(js.includes("'"+c+"'"),'default col '+c);
// existing functionality anchors untouched
for(const id of ['saveScreenBtn','createAlertBtn','resetFilters','advancedFilters','formulaList','exportCsvBtn','exportXlsxBtn','configureColumnsBtn','sortSelect','companySearch','presetScreen'])
  assert(html.includes('id="'+id+'"'),'preserved #'+id);
assert(app.includes('rowsToCsv')&&app.includes('rowsToXlsx'),'exports preserved');
// contrast: muted text on panel, cyan on navy (relative luminance ratio > 4.5)
function lum(hex){const c=hex.match(/\w\w/g).map(x=>parseInt(x,16)/255).map(v=>v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4));return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];}
function ratio(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);}
assert(ratio('b9c9e6','0a1428')>=4.5,'muted contrast '+ratio('b9c9e6','0a1428'));
assert(ratio('eef4ff','0a1428')>=4.5,'text contrast');
assert(ratio('38bdf8','0a1428')>=3,'cyan ui contrast');
console.log('test_v2_screener PASS');

// live fixes 2026-12-17
const fixes=fs.readFileSync('fixes.css','utf8'),v2css=fs.readFileSync('v2.css','utf8');
assert(js.includes("cap.className='sr-only'"),'caption sr-only');
assert(js.includes('__northstarColumns')&&app.includes('__northstarColumns'),'all-columns hook');
assert(js.includes('saved formula')&&!js.includes('n+=items.length'),'saved formulas not active');
assert(js.includes("closest('#advancedFilters')"),'advanced builder inputs not double-counted');
assert(js.includes('Loading companies'),'first-paint loading state');
assert(js.includes("count==='1'?'company':'companies'"),'coverage grammar');
assert(app.includes('resultCountLabel')&&html.includes('resultCountLabel'),'results grammar');
assert(css.includes('table-layout:fixed')&&css.includes('th[data-col="score"]'),'default cols fit');
assert(css.includes('#refreshTime'),'timestamp contrast');
assert(fixes.includes('.popover{z-index:1300}'),'dialog above nerd');
assert(fixes.includes('thead th{position:sticky'),'sticky header shared');
assert(v2css.includes('.profile-head{')&&v2css.includes('profile-identity h1'),'profile header contrast');
console.log('live-fix assertions PASS');

// audit B: default columns, sticky company, N/A, tooltips, preserved builders
assert(js.includes("DEFAULT_COLS=['price','cap','pe','growth','roe','roce','debt','fcfYield','score','sector']"),'audit B default cols');
assert(css.includes('[data-col="sector"]')&&css.includes('[data-col="fcfYield"]')&&css.includes('[data-col="roce"]'),'css whitelist has audit B cols');
assert(!css.includes(':not([data-col="grossMargin"])'),'gross margin no longer default');
const fixesCss=fs.readFileSync('fixes.css','utf8'),readCss=fs.readFileSync('readability.css','utf8');
assert(fixesCss.includes('#screenerMain th:nth-child(2),#screenerMain td:nth-child(2){position:sticky'),'sticky company both looks');
assert(readCss.includes('tbody tr:nth-child(even) td:nth-child(2)'),'sticky company row backgrounds');
assert(app.includes('NA_CELL')&&app.includes('score-cell')&&app.includes('conf.'),'N/A and score confidence display');
assert(html.includes('data-col="sector"')&&html.includes('Sector N/A'),'sector column + N/A honesty');
for(const c of ['price','cap','pe','growth','roe','roce','debt','fcfYield','score','sector'])
  assert(new RegExp('data-col="'+c+'"[^>]*title="').test(html),'header tooltip '+c);
assert(html.includes('id="advancedFilters"')&&html.includes('id="formulaList"')&&app.includes('evalFilterGroup')&&app.includes('parseCustomFormula'),'advanced filters + formulas preserved');
assert(js.includes('Quality 25')&&js.includes('Risk 15')&&!js.includes('Financial Health'),'score factor chips match real factors');
console.log('audit B screener assertions PASS');
