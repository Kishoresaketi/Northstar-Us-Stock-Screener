// Round-3 live failures Dec 17 2026: snapshot cards, nerd bubble, nav
// wrap, screener container, table fit, star glyph, toggle pressed state.
const fs=require('fs'),assert=require('assert');
const read=f=>fs.readFileSync(__dirname+'/../'+f,'utf8');
const css=read('readability.css'),app=read('app.js'),idx=read('index.html');
const block=css.slice(css.indexOf('round 3'));
assert(block.length>500,'round 3 block present');
// 1 snapshot cards contain sparklines at fixed height in a grid
for(const r of ['grid-template-columns:repeat(3,minmax(0,1fr))','height:118px',
  '.v2-spark{display:block;width:100%','height:36px','grid-template-columns:240px minmax(0,1fr)'])
  assert(block.includes(r),r);
// 2 nerd bubble light bg dark text in V2 (not var(--surface))
assert(block.includes('html[data-look="v2"] .chat-bubble{background:#ffffff;color:#0b1220'),'bubble');
// 3 nav wraps, no horizontal scroll
assert(/\.company-nav\{[^}]*flex-wrap:wrap/.test(block),'nav wraps');
assert(/\.company-nav\{[^}]*overflow-x:visible/.test(block),'nav no h-scroll');
// 4 screener strips share container width both looks
assert(block.includes('width:min(1364px,calc(100% - 36px))'),'classic container');
assert(block.includes('width:min(1512px,calc(100% - 36px))'),'v2 container');
assert(block.includes('.v2-active-bar{display:flex;flex-wrap:wrap'),'active bar wraps');
// 5 table fits, actions sticky right visible
assert(block.includes('#screenerMain table{width:100%;min-width:0'),'table fits');
assert(/th:last-child,#screenerMain td:last-child\{position:sticky;right:0/.test(block),'actions sticky');
assert(block.includes('padding:0 7px'),'compact cells');
// 6 star glyph text, no icon dependency, contrast colours both looks
assert(app.includes('star-glyph')&&app.includes('★')&&app.includes('☆'),'star glyph in app.js');
assert(!app.includes('data-lucide="star"'),'no lucide star');
assert(block.includes('.star .star-glyph{font-size:19px'),'star size');
assert(block.includes('html[data-look="v2"] #screenerMain .star .star-glyph{color:#fbbf24'),'v2 star');
// 7 toggle pressed distinct both looks
assert(block.includes('.look-switch button[aria-pressed="true"]{background:#0b3b5e;color:#ffffff'),'pressed classic');
assert(block.includes('html[data-look="v2"] .look-switch button{color:#aebdd0'),'unpressed v2 muted');
assert(block.includes('html[data-look="v2"] .look-switch button[aria-pressed="true"]{background:#0369a1'),'pressed v2');
// cache-busts
assert(idx.includes('readability.css?v=11'),'readability v3');
assert(idx.includes('app.js?v=33'),'app v26');

assert(idx.includes('readability.css?v=11'),'readability v3');
console.log('test_v2_live_fixes_3 PASS');
