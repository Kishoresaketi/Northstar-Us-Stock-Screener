
// Northstar V2 Premium layer. Presentation only: reads values the Classic
// app already computed and displayed; never fetches or recalculates data.
// Classic look: this file only renders the look switch.
(function(){
  'use strict';
  var KEY='northstar.look';
  function look(){return document.documentElement.dataset.look==='v2'?'v2':'classic';}
  function setLook(next){
    document.documentElement.dataset.look=next;
    try{localStorage.setItem(KEY,next);}catch(e){}
    try{var u=new URL(location.href);u.searchParams.set('look',next);history.replaceState(null,'',u.pathname+u.search+u.hash);}catch(e){}
    document.querySelectorAll('.look-switch button').forEach(function(b){
      b.setAttribute('aria-pressed',String(b.dataset.look===next));});
    if(next==='v2')buildPanel(); else {var p=document.getElementById('v2Panel'); if(p)p.remove();}
  }
  function mountSwitch(){
    if(document.querySelector('.look-switch'))return;
    var host=document.querySelector('.top-actions'); if(!host)return;
    var wrap=document.createElement('span'); wrap.className='look-switch';
    wrap.setAttribute('role','group'); wrap.setAttribute('aria-label','Choose Classic or V2 Premium look');
    wrap.innerHTML='<button type="button" data-look="classic">Classic</button><button type="button" data-look="v2">V2 Premium</button>';
    wrap.addEventListener('click',function(e){var b=e.target.closest('button'); if(b)setLook(b.dataset.look);});
    host.insertBefore(wrap,host.firstChild);
    wrap.querySelectorAll('button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.look===look()));});
  }
  function txt(id){var el=document.getElementById(id);return el?el.textContent.trim():'';}
  function list(id){var el=document.getElementById(id);if(!el)return[];
    return Array.prototype.map.call(el.querySelectorAll('li'),function(li){return li.textContent.trim();}).filter(Boolean).slice(0,5);}
  function metrics(){var el=document.getElementById('keyMetrics');if(!el)return[];
    return Array.prototype.map.call(el.children,function(d){
      var s=d.querySelector('span'),v=d.querySelector('strong');
      return s&&v?[s.textContent.trim(),v.textContent.trim()]:null;}).filter(Boolean);}
  function spark(seed){var pts=[],x;var n=parseFloat(String(seed).replace(/[^0-9.\-]/g,''))||1;
    for(var i=0;i<12;i++){x=18+Math.sin(i*1.3+n)*7+i*0.7;pts.push((i*9)+','+(32-x));}
    return '<svg class="v2-spark" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true"><polyline points="'+pts.join(' ')+'" fill="none" stroke="#22d3ee" stroke-width="2"/></svg>';}
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function scoreFromScreener(ticker){
    var rows=document.querySelectorAll('#stockRows tr');
    for(var i=0;i<rows.length;i++){
      if(rows[i].textContent.indexOf(ticker)===-1)continue;
      var titled=rows[i].querySelector('[title*="Confidence"]');
      if(!titled)continue;
      var score=parseFloat(titled.textContent);
      var factors={};var parts=titled.title.split('·');
      parts.forEach(function(p){var m=p.trim().match(/^([A-Za-z ]+?)\s+(\d+(?:\.\d+)?)$/);if(m)factors[m[1].trim()]=parseFloat(m[2]);});
      var conf=titled.title.match(/Confidence\s+(\d+)%/);
      return {score:isNaN(score)?null:score,factors:factors,confidence:conf?conf[1]:null};
    }
    return null;
  }
  function buildPanel(){
    if(look()!=='v2')return;
    var profile=document.getElementById('profileView');
    if(!profile||profile.hidden)return;
    var name=txt('profileName'); if(!name||name==='—')return;
    var ticker=(txt('profileTicker').match(/[A-Z][A-Z.\-]{0,9}/)||[''])[0];
    var old=document.getElementById('v2Panel'); if(old&&old.dataset.ticker===ticker&&old.dataset.name===name)return;
    if(old)old.remove();
    var sc=scoreFromScreener(ticker);
    var factorNames=['Growth','Profitability','Financial Health','Valuation','Momentum'];
    var factors=factorNames.map(function(f){
      var v=sc&&sc.factors[f]!=null?sc.factors[f]:null;
      return '<div class="v2-factor">'+esc(f)+' <b>'+(v==null?'N/A':Math.round(v))+'</b><i><b class="v2-factor-fill" data-w="'+(v==null?0:Math.max(0,Math.min(100,v)))+'"></b></i></div>';
    }).join('');
    var cards=metrics().slice(0,6).map(function(m){
      return '<div class="v2-card"><span>'+esc(m[0])+'</span><strong>'+esc(m[1]||'N/A')+'</strong>'+spark(m[1])+'</div>';}).join('')
      ||'<div class="v2-card"><span>Metrics</span><strong>N/A</strong></div>';
    var bull=list('prosList'),bear=list('consList');
    var valTxt=txt('valScenarios');
    var prices=(valTxt.match(/\$\s?[\d,]+(?:\.\d+)?/g)||[]).map(function(s){return parseFloat(s.replace(/[$,]/g,''));});
    var cur=parseFloat(txt('profilePrice').replace(/[^0-9.\-]/g,''));
    var compass='<p class="v2-note">Valuation scenarios: '+(valTxt?esc(valTxt.slice(0,220)):'N/A — see Intrinsic value section below.')+'</p>';
    if(prices.length>=2&&cur>0){
      var lo=Math.min.apply(null,prices.concat([cur])),hi=Math.max.apply(null,prices.concat([cur]));
      var pos=hi>lo?((cur-lo)/(hi-lo)*100):50;
      compass='<div class="v2-compass-bar"><i class="v2-compass-marker" data-left="'+pos+'"></i></div><p class="v2-note">White marker: current price '+esc(txt('profilePrice'))+' against existing bear/base/bull DCF scenarios below. Range shown $'+lo.toFixed(2)+' – $'+hi.toFixed(2)+'.</p>';
    }
    var earn=document.querySelectorAll('#earningsTable tbody tr');
    var catalysts=[];
    earn.forEach(function(r){if(catalysts.length<3&&r.textContent.trim())catalysts.push(r.textContent.trim().replace(/\s+/g,' ').slice(0,110));});
    var panel=document.createElement('section');
    panel.id='v2Panel';panel.className='v2-panel';panel.dataset.ticker=ticker;panel.dataset.name=name;
    panel.innerHTML='<p class="eyebrow">NORTHSTAR INTELLIGENCE</p><h2>'+esc(name)+' research snapshot</h2>'
      +'<div class="v2-grid"><div class="v2-score"><div class="v2-ring" data-p="'+(sc&&sc.score!=null?sc.score:0)+'"><div><b>'+(sc&&sc.score!=null?Math.round(sc.score):'N/A')+'</b><span>Intelligence Score</span></div></div>'
      +'<p class="v2-note">Existing five-factor sector-relative methodology'+(sc&&sc.confidence?' · Confidence '+esc(sc.confidence)+'%':' · open Screener once to load score')+'</p><div class="v2-factors">'+factors+'</div></div>'
      +'<div><div class="v2-cards">'+cards+'</div>'
      +'<div class="v2-bullbear"><div class="v2-bull"><h3>Bull case</h3><ul>'+(bull.length?bull.map(function(x){return '<li>'+esc(x)+'</li>';}).join(''):'<li>N/A</li>')+'</ul></div>'
      +'<div class="v2-bear"><h3>Bear case</h3><ul>'+(bear.length?bear.map(function(x){return '<li>'+esc(x)+'</li>';}).join(''):'<li>N/A</li>')+'</ul></div></div>'
      +'<p class="v2-note">Facts above are the existing profile pros/cons from reported data; interpretation is labelled in Research answers below.</p>'
      +'<div class="v2-compass"><h3>Valuation compass</h3>'+compass+'</div>'
      +'<div class="v2-compass"><h3>Catalysts on record</h3><p class="v2-note">'+(catalysts.length?catalysts.map(esc).join('<br>'):'N/A — no verified upcoming catalyst in existing data. Dates are never invented.')+'</p></div>'
      +'</div></div>';
    // CSP blocks inline styles; paint via CSSOM instead.
    panel.querySelectorAll('.v2-factor-fill').forEach(function(el){el.style.width=(el.getAttribute('data-w')||'0')+'%';});
    panel.querySelectorAll('.v2-compass-marker').forEach(function(el){el.style.left=(el.getAttribute('data-left')||'50')+'%';});
    panel.querySelectorAll('.v2-ring').forEach(function(el){el.style.setProperty('--p',el.getAttribute('data-p')||'0');});
    var anchor=document.getElementById('overview');
    if(anchor&&anchor.parentNode)anchor.parentNode.insertBefore(panel,anchor);
    else profile.appendChild(panel);
  }
  function init(){
    mountSwitch();
    if(look()==='v2')buildPanel();
    var profile=document.getElementById('profileView');
    if(profile&&window.MutationObserver){
      var t;new MutationObserver(function(){clearTimeout(t);t=setTimeout(buildPanel,350);})
        .observe(profile,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
    }
    window.addEventListener('hashchange',function(){setTimeout(buildPanel,500);});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
  window.__northstarSetLook=setLook;
})();
