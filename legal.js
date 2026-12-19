/* Cookie/storage banner + per-route meta. No analytics or ad cookies exist;
   the choice is remembered in localStorage. Equal-weight buttons, no dark pattern. */
(function(){
  var KEY='northstar.consent.v1';
  function choice(){try{return localStorage.getItem(KEY)}catch(e){return null}}
  function save(v){try{localStorage.setItem(KEY,v)}catch(e){}}
  function banner(){
    if(document.querySelector('.cookie-banner'))return;
    var b=document.createElement('section');b.className='cookie-banner';b.setAttribute('role','region');b.setAttribute('aria-label','Cookie and storage choices');
    b.innerHTML='<h2>Cookies and browser storage</h2><p>Northstar has no account, no analytics and no advertising cookies. It uses your browser storage only for things you choose, like your look, watchlists and saved screens. Read the <a href="/privacy.html">Privacy Policy</a>.</p><div class="cookie-actions"><button type="button" class="cookie-essential">Essential only</button><button type="button" class="cookie-accept">Accept</button></div>';
    document.body.appendChild(b);
    b.querySelector('.cookie-essential').addEventListener('click',function(){save('essential');b.remove()});
    b.querySelector('.cookie-accept').addEventListener('click',function(){save('accepted');b.remove()});
    b.querySelector('.cookie-essential').focus();
  }
  document.addEventListener('click',function(e){if(e.target.closest&&e.target.closest('[data-cookie-settings]'))banner()});
  if(!choice()){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',banner);else banner();}
  /* Per-route title/meta for the SPA hash routes. */
  var ROUTES={
    '':['Northstar | US Stock Screener','Northstar is a US stock screener for 5,515 listed companies: filter by valuation, growth, quality and financial health, then open a company profile with SEC fundamentals, statements, ownership and charts.'],
    home:['Northstar | US Stock Screener','Find quality companies at the right price, and see why the numbers moved. Screen 5,515 US stocks with SEC fundamentals and delayed prices.'],
    screener:['Stock Screener | Northstar','Filter 5,515 US stocks by valuation, growth, quality, profitability, financial health, dividends and ownership. Presets, custom formulas and export.'],
    watchlists:['Watchlists | Northstar','Your Northstar watchlists, stored only in your browser.'],
    portfolio:['Portfolio | Northstar','Your Northstar portfolio entries, stored only in your browser.'],
    discover:['Discover | Northstar','Discover US stocks by quality, value, growth and momentum on Northstar.'],
    'extra-addon':['Extra Add-on: Quiet Volume Spikes | Northstar','Track US and India stocks with big volume spikes and flat prices, then see breakout or breakdown direction.']
  };
  function setMeta(title,desc){
    document.title=title;
    [['meta[name="description"]','content',desc],['meta[property="og:title"]','content',title],['meta[property="og:description"]','content',desc],['meta[name="twitter:title"]','content',title],['meta[name="twitter:description"]','content',desc]].forEach(function(x){var el=document.querySelector(x[0]);if(el)el.setAttribute(x[1],x[2])});
  }
  function profileTicker(){
    var m=(location.hash||'').replace(/^#/,'').match(/^profile-([A-Za-z0-9.\-]+)$/);
    return m?m[1].toUpperCase():null;
  }
  function routeMeta(){
    /* Static pages (privacy/terms/404) carry their own specific titles;
       the SPA route meta must never overwrite them. */
    if(/\/(privacy|terms|404)(\.html)?$/.test(location.pathname))return;
    var raw=(location.hash||'').replace(/^#/,'');
    var t=profileTicker();
    if(t){
      /* Company name loads async into #profileName (also on direct reload
         of #profile-TICKER); use it once present, guarded by #profileTicker
         so a previous company's name never titles the new profile. */
      var nameEl=document.getElementById('profileName');
      var tickEl=document.getElementById('profileTicker');
      var name=nameEl?nameEl.textContent.trim():'';
      var tick=tickEl?tickEl.textContent.trim():'';
      var loaded=name&&name!=='—'&&name!=='-'&&(tick===t||tick.indexOf(t+' ')===0||tick.indexOf(t+'·')===0);
      if(loaded)setMeta(t+' '+name+' | Northstar',name+' ('+t+') company profile on Northstar: SEC fundamentals, statements, ratios, valuation, ownership and delayed price chart.');
      else setMeta(t+' | Northstar',t+' company profile on Northstar: SEC fundamentals, statements, ratios, valuation, ownership and delayed price chart.');
      return;
    }
    var r=ROUTES[raw]||ROUTES[''];setMeta(r[0],r[1]);
  }
  window.addEventListener('hashchange',routeMeta);routeMeta();
  /* Re-run when the profile header fills in after data load. */
  function watchProfileName(){
    var nameEl=document.getElementById('profileName');
    if(!nameEl||nameEl.dataset.nsTitleWatched)return;
    nameEl.dataset.nsTitleWatched='1';
    new MutationObserver(function(){if(profileTicker())routeMeta()}).observe(nameEl,{childList:true,characterData:true,subtree:true});
    routeMeta();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',watchProfileName);else watchProfileName();
  window.__northstarRouteMeta=routeMeta;
  /* Form validation + spam guard: length caps, control-char strip, submit rate limit, honeypot. */
  function guardForms(){
    document.querySelectorAll('form').forEach(function(form){
      if(form.dataset.nsGuarded)return;form.dataset.nsGuarded='1';
      var hp=document.createElement('input');hp.type='text';hp.name='website';hp.tabIndex=-1;hp.autocomplete='off';hp.setAttribute('aria-hidden','true');hp.style.cssText='position:absolute;left:-9999px;width:1px;height:1px;opacity:0';form.appendChild(hp);
      form.querySelectorAll('input[type="text"],input:not([type]),textarea').forEach(function(inp){if(!inp.maxLength||inp.maxLength<0)inp.maxLength=500;});
      var last=0;
      form.addEventListener('submit',function(e){
        if(hp.value){e.preventDefault();return}
        var now=Date.now();if(now-last<800){e.preventDefault();return}last=now;
        form.querySelectorAll('input,textarea').forEach(function(inp){if(inp!==hp&&typeof inp.value==='string')inp.value=inp.value.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,2000)});
      },true);
    });
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',guardForms);else guardForms();
  new MutationObserver(guardForms).observe(document.documentElement,{childList:true,subtree:true});
  /* Analytics hook: disabled, sends nothing. Owner must provide a privacy-respecting
     provider (e.g. Plausible domain or Umami website id) and update privacy/banner before enabling. */
  window.__northstarAnalytics={enabled:false,provider:null,track:function(){return false}};
})();
