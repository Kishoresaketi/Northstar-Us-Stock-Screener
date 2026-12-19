// V2 live-failure regressions Dec 17 2026: no white-on-light token pairs,
// overflow guards, sticky header, CSP-safe bars, toggle sync, stars.
const fs=require('fs'),assert=require('assert');
const read=f=>fs.readFileSync(__dirname+'/../'+f,'utf8');
const css=read('readability.css'),chat=read('chatbot.js'),v2=read('v2.js'),
      scr=read('v2-screener.js'),idx=read('index.html');
// V2 surface tokens remapped dark (root cause of white-on-white)
const v2block=css.slice(css.indexOf('V2 live-failure fix'));
for(const t of ['--paper:#050b1d','--surface:#0d1a33','--soft:#12233f','--th-bg:#1b2a44',
  '--warn-bg:#2e2410','--warn-ink:#fcd34d','--good-bg:#0c2e24','--bad-bg:#3a1620'])
  assert(v2block.includes(t),t);
// No light surface token remains in the V2 remap block
assert(!/--(surface|paper|soft|th-bg|warn-bg):#(fff|f[0-9a-f]{2})/i.test(v2block),'light surface token in V2');
// Contrast pairs actually used in V2 (white/light text on dark surfaces)
function lum(h){const c=h.slice(1).match(/../g).map(x=>parseInt(x,16)/255)
  .map(v=>v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4));
  return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];}
function ratio(a,b){const[x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+0.05)/(y+0.05);}
for(const[fg,bg]of [['#ffffff','#0d1a33'],['#d7e0ec','#0d1a33'],['#fcd34d','#2e2410'],
  ['#fde68a','#2e2410'],['#ffffff','#12233f'],['#0b1220','#93c5fd'],['#e8eefc','#0a1428'],
  ['#ffffff','#0369a1'],['#b9c6d8','#0d1a33'],['#5ed6a5','#0c2e24']])
  assert(ratio(fg,bg)>=4.5,fg+' on '+bg+' = '+ratio(fg,bg).toFixed(2));
// Selectors for the named failures
for(const sel of ['.data-notes li','#profileFollow','.chat-chip','#chatClose',
  '.research-card','.holder-group','.company-description','.screen-shell',
  '.breadth-strip','.company-nav','.key-metrics strong'])
  assert(v2block.includes(sel),sel);
// Overflow / clipping guards
for(const r of ['overflow-x:clip','grid-template-columns:minmax(0,1fr) auto',
  '.v2-spark{display:block;width:100%;max-width:100%','overflow-wrap:anywhere',
  '.breadth-strip,.v2-coverage{flex-wrap:wrap'])
  assert(css.includes(r),r);
// Company names wrap, stars visible, sticky opaque header in scroll wrap
assert(css.includes('#screenerMain .company-name{max-width:190px;white-space:normal'));
assert(css.includes('.star{background:transparent;border:0;color:#b45309'));
assert(css.includes('#screenerMain thead th{position:sticky;top:0;z-index:5;background-color:var(--hc-table-header)}'));
assert(css.includes('#screenerMain .table-wrap{overflow:auto;max-height:72vh'));
// CSP-safe bars: no inline style in chatbot render or v2 panel, CSSOM paint
assert(!chat.includes('class="ns-fill')||!/ns-fill[^"]*"[^>]*style=/.test(chat));
assert(chat.includes('data-c=')&&chat.includes('paintBars(d)'));
assert(!v2.includes('style="'),'v2.js inline style');
assert(v2.includes('v2-factor-fill')&&v2.includes("el.style.width="));
assert(v2.includes("setProperty('--p'"));
// All/Default toggle sync from every path
assert(scr.includes('function syncAllColsBtn()'));
assert((scr.match(/syncAllColsBtn\(\)/g)||[]).length>=4,scr.match(/syncAllColsBtn/g));
// Cache-busts bumped
for(const v of ['readability.css?v=11','chatbot.js?v=11','v2.js?v=3','v2-screener.js?v=4'])

for(const v of ['readability.css?v=11','chatbot.js?v=11','v2.js?v=3','v2-screener.js?v=4'])
  assert(idx.includes(v),v);
console.log('test_v2_live_fixes.js PASS');
