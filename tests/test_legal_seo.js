const fs=require('fs');const assert=require('assert');
const read=f=>fs.readFileSync(f,'utf8');
const idx=read('index.html'),legal=read('legal.js'),css=read('legal.css');
for(const f of ['privacy.html','terms.html','404.html','og-image.svg','robots.txt','sitemap.xml'])assert(fs.existsSync(f),f);
assert(idx.includes('og:image')&&idx.includes('summary_large_image')&&idx.includes('twitter:image'),'og/twitter image');
assert(idx.includes('/privacy.html')&&idx.includes('/terms.html')&&idx.includes('data-cookie-settings'),'footer legal links');
assert(legal.includes('Essential only')&&legal.includes('northstar.consent.v1')&&legal.includes('__northstarRouteMeta'),'banner+meta');
assert(!/<img(?![^>]*alt=)/.test(idx),'every img has alt (none present)');
assert(css.includes('max-width:640px')&&css.includes('max-width:360px')&&css.includes('min-height:44px'),'mobile+targets');
const sm=read('sitemap.xml');assert(sm.includes('privacy.html')&&sm.includes('terms.html'),'sitemap legal');
assert(read('robots.txt').includes('Sitemap:'),'robots sitemap');
const v=JSON.parse(read('vercel.json'));assert(JSON.stringify(v).includes('x-forwarded-proto')&&JSON.stringify(v).includes('Strict-Transport-Security'),'https force+HSTS');
for(const f of ['privacy.html','terms.html']){const t=read(f);assert(t.includes('Last updated December 17, 2026'));assert(!/analytics.*we use|we sell/i.test(t))}
assert(read('privacy.html').includes('no analytics'),'privacy accurate');
assert(read('terms.html').includes('not financial advice'),'terms disclaimer');
// contrast pairs banner/legal
function lum(hex){const c=hex.replace('#','');const rgb=[0,2,4].map(i=>parseInt(c.substr(i,2),16)/255).map(x=>x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4));return 0.2126*rgb[0]+0.7152*rgb[1]+0.0722*rgb[2]}
function ratio(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)}
for(const [fg,bg] of [['#0f1b2d','#ffffff'],['#ffffff','#121c2e'],['#ffffff','#0369a1'],['#1d4ed8','#ffffff'],['#7dd3fc','#121c2e'],['#42576e','#f4f7fb']])assert(ratio(fg,bg)>=4.5,fg+' on '+bg+' '+ratio(fg,bg).toFixed(2));
// secrets scan frontend
const pat=/(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_|AKIA[0-9A-Z]{16}|BEGIN [A-Z ]*PRIVATE KEY)/;
for(const f of ['index.html','app.js','chatbot.js','legal.js','v2.js','v2-screener.js'])assert(!pat.test(read(f)),'no secret '+f);
console.log('test_legal_seo PASS');
// favicon, validation, spam, analytics hook
assert(fs.existsSync('favicon.svg')&&idx.includes('rel="icon"'),'favicon');
assert(legal.includes('nsGuarded')&&legal.includes('website')&&legal.includes('__northstarAnalytics'),'guard+analytics hook');
assert(legal.includes('enabled:false'),'analytics disabled');
// titles fix: profile TICKER Company, legal titles preserved, favicon.ico fallback
assert(legal.includes("t+' '+name+' | Northstar'"),'profile title format');
assert(legal.includes('MutationObserver')&&legal.includes('profileName'),'title after load');
assert(legal.includes('(privacy|terms|404)'),'legal titles not overwritten');
assert(read('privacy.html').includes('<title>Privacy Policy | Northstar</title>'),'privacy title');
assert(read('terms.html').includes('<title>Terms and Conditions | Northstar</title>'),'terms title');
assert(read('404.html').includes('<title>Page not found | Northstar</title>'),'404 title');
for(const f of ['index.html','privacy.html','terms.html','404.html']){assert(read(f).includes('/favicon.ico'),'ico link '+f);assert(read(f).includes('legal.js?v=2'),'cache bust '+f)}
assert(JSON.stringify(v).includes('/favicon.ico')&&JSON.stringify(v).includes('/favicon.svg'),'ico rewrite');
console.log('titles fix PASS');
