const fs=require('fs'),assert=require('assert');
const idx=fs.readFileSync('index.html','utf8'),app=fs.readFileSync('app.js','utf8'),css=fs.readFileSync('readability.css','utf8');
for(const s of ['Find quality companies at the right price','Screen','Research a ticker','Ask the nerd','Market today','Why did AAOI total assets grow since FY2024?','5,515','SEC filings','scoring-methodology.md','Quality compounders','Cheap and profitable','Dividend growers'])
  assert(idx.includes(s),'index missing '+s);
for(const id of ['quality-compounders','cheap-profitable','dividend-growers']){
  assert(idx.includes(`data-preset="${id}"`),id+' card'); assert(idx.includes(`value="${id}"`),id+' option'); assert(app.includes(`id: '${id}'`),id+' preset');}
assert(app.includes("peMax: 20")&&app.includes("divYield: '2'"),'preset filters use existing controls');
assert(app.includes('syncPresetUI')&&app.includes("aria-pressed"),'pressed sync');
assert(app.includes('Dividend yield is not in this data build yet'),'dividend honest guard');
assert(app.includes("growthModel(data, 'assets', 2024, null)"),'AAOI from fetched data model');
assert(app.includes('data-home-market'),'home market mirror');
assert(idx.includes('readability.css?v=11')&&idx.includes('app.js?v=33'),'cache bust');

assert(idx.includes('readability.css?v=11')&&idx.includes('app.js?v=33'),'cache bust');
for(const s of ['.home-story','.home-path','.preset-card[aria-pressed="true"]','min-height:300px','@media(max-width:980px)','var(--hc-text-primary)'])
  assert(css.includes(s),'css missing '+s);
for(const s of ['.home-market .market-item{display:flex;flex-direction:column','min-width:118px','repeat(4,minmax(118px,1fr))','repeat(2,minmax(132px,1fr))'])
  assert(css.includes(s),'market pill fix missing '+s);
assert(!css.includes('.home-market .market-item{min-height:72px'),'old grid pill gone');
console.log('test_home_presets PASS');
