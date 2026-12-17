
const fs=require('fs'),assert=require('assert');
const html=fs.readFileSync('index.html','utf8'),css=fs.readFileSync('v2.css','utf8'),
js=fs.readFileSync('v2.js','utf8'),boot=fs.readFileSync('v2-boot.js','utf8'),
readme=fs.readFileSync('README.md','utf8');
assert(html.includes('v2-boot.js?v=1')&&html.includes('v2.css?v=1')&&html.includes('v2.js?v=1'),'v2 assets wired');
assert(html.includes('chatbot.js'),'chatbot preserved');
assert(boot.includes("northstar.look")&&boot.includes("'classic'"),'classic default + persistence');
assert(js.includes('Classic')&&js.includes('V2 Premium'),'switch labels');
assert(js.includes('Intelligence Score')&&js.includes('Bull case')&&js.includes('Valuation compass'),'profile panel');
assert(!/fetch\(|XMLHttpRequest/.test(js),'v2 reads displayed data only, no new fetching');
// every css rule except switch/panel helpers is v2-scoped
const unscoped=css.split('}').filter(b=>b.includes('{')&&!b.includes('data-look="v2"')&&!b.includes('.look-switch')&&!b.includes('.v2-')&&!b.trim().startsWith('/*')&&!b.includes('@media'));
assert.strictEqual(unscoped.length,0,'unscoped rules: '+unscoped.join('|'));
assert(readme.includes('### 1. Classic look')&&readme.includes('### 2. V2 Premium look'),'README both looks');
console.log('test_v2_look PASS');
