// Contrast audit: actual foreground/background pairs used by readability.css,
// including hover/selected/disabled states. Run: node tests/test_readability.js
const fs = require('fs');
const css = fs.readFileSync(__dirname + '/../readability.css', 'utf8');
const index = fs.readFileSync(__dirname + '/../index.html', 'utf8');
function lum(hex){const c=hex.replace('#','');const v=[0,2,4].map(i=>parseInt(c.substr(i,2),16)/255).map(x=>x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4));return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2];}
function ratio(a,b){const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+0.05)/(y+0.05);}
// [label, fg, bg, min]  min 4.5 normal text, 3.0 large/UI
const pairs=[
 ['classic primary on paper','#111827','#f3f6fb',4.5],['classic primary on white','#111827','#ffffff',4.5],
 ['classic secondary on white','#2f3f55','#ffffff',4.5],['classic supporting on paper','#3d5069','#f3f6fb',4.5],
 ['classic muted on white','#43566e','#ffffff',4.5],['classic placeholder on white','#4b6179','#ffffff',4.5],
 ['classic green on white','#065f46','#ffffff',4.5],['classic red on white','#991b1b','#ffffff',4.5],
 ['classic info on white','#1d4ed8','#ffffff',4.5],['classic accent on white','#4338ca','#ffffff',4.5],
 ['classic disabled','#3f4f63','#e2e8f0',4.5],['classic focus ring on white','#1d4ed8','#ffffff',3],
 ['v2 primary on bg','#ffffff','#050b1d',4.5],['v2 primary on panel','#ffffff','#0a1428',4.5],
 ['v2 secondary on panel','#d1d8e2','#0a1428',4.5],['v2 supporting on panel','#b8c2d0','#0a1428',4.5],
 ['v2 muted on panel2','#aebdd0','#0d1a33',4.5],['v2 placeholder on input','#aebdd0','#081228',4.5],
 ['v2 green on panel','#5eead4','#0a1428',4.5],['v2 red on panel','#fca5a5','#0a1428',4.5],
 ['v2 cyan on panel','#7dd3fc','#0a1428',4.5],['v2 link on bg','#93c5fd','#050b1d',4.5],
 ['v2 th on header bg','#bae6fd','#081a38',4.5],['v2 disabled','#cbd5e1','#1e293b',4.5],
 ['v2 focus ring on bg','#7dd3fc','#050b1d',3],['v2 secondary on hover tint','#d1d8e2','#12294d',4.5],
 ['daylight primary on canvas','#0f1b2d','#f4f7fb',4.5],['daylight secondary on header','#2f4259','#e3ebf5',4.5],
 ['daylight status on row','#42576e','#ffffff',4.5],['daylight status on alt','#42576e','#f1f5fa',4.5],
 ['daylight primary on selected','#0f1b2d','#d3e3f5',4.5],['daylight positive on row','#046c4e','#ffffff',4.5],
 ['daylight negative on alt','#9b1c1c','#f1f5fa',4.5],['daylight warning on row','#92400e','#ffffff',4.5],
 ['daylight border on canvas','#64748b','#f4f7fb',3],['daylight focus on canvas','#1d4ed8','#f4f7fb',3],
 ['slate primary on canvas','#ffffff','#0b1220',4.5],['slate secondary on elevated','#d7e0ec','#121c2e',4.5],
 ['slate secondary on header','#d7e0ec','#1b2a44',4.5],['slate status on row','#b9c6d8','#121c2e',4.5],
 ['slate status on alt','#b9c6d8','#17253d',4.5],['slate status on hover','#b9c6d8','#213354',4.5],
 ['slate primary on selected','#ffffff','#27436e',4.5],['slate positive on elevated','#5ed6a5','#121c2e',4.5],
 ['slate negative on alt','#fca5a5','#17253d',4.5],['slate warning on elevated','#fcd34d','#121c2e',4.5],
 ['slate info on card','#7dd3fc','#16233a',4.5],['slate border on canvas','#5b7296','#0b1220',3],
 ['slate focus on canvas','#7dd3fc','#0b1220',3],
];
let fail=0;
for(const [label,fg,bg,min] of pairs){const r=ratio(fg,bg);const ok=r>=min;if(!ok)fail++;
  console.log(`${ok?'PASS':'FAIL'} ${label}: ${r.toFixed(2)}:1 (min ${min})`);}
const checks=[
 ['tokens primary',css.includes('--v2-text:#ffffff')],['tokens secondary',css.includes('--v2-secondary:#d1d8e2')],
 ['tokens supporting',css.includes('--v2-supporting:#b8c2d0')],['no opacity muted',! /opacity:\s*0\.[0-9]/.test(css)],
 ['arrow up sign',css.includes('▲')],['arrow down sign',css.includes('▼')],
 ['focus visible',css.includes(':focus-visible')],['reduced motion',css.includes('prefers-reduced-motion')],
 ['tabular nums',css.includes('tabular-nums')],['placeholder opacity 1',css.includes('opacity:1')],
 ['dark slate tokens',css.includes('--hc-canvas:#0b1220')&&css.includes('--hc-row-selected:#27436e')],['daylight tokens',css.includes('--hc-canvas:#f4f7fb')&&css.includes('--hc-table-header:#e3ebf5')],['empty status rule',css.includes('td[colspan]')],['no pure black canvas',!css.includes('--hc-canvas:#000000')],['loaded last in index',index.indexOf('readability.css')>index.indexOf('v2-screener.css')],
];
for(const [label,ok] of checks){if(!ok)fail++;console.log(`${ok?'PASS':'FAIL'} ${label}`);}
if(fail){console.error(fail+' readability checks failed');process.exit(1);}
console.log('readability contrast audit PASS ('+pairs.length+' pairs)');
