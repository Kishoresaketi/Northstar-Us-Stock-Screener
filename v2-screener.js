// Northstar V2 Premium Screener layer. Presentation + accessibility only:
// it mirrors controls/results Classic already owns and delegates every
// action back to the existing buttons, so filters, calculations, exports,
// sorting, pagination and routing are unchanged. Classic: no-ops except
// hidden .v2-only mounts.
(function(){
  'use strict';
  var DEFAULT_COLS=['price','cap','pe','growth','roe','roce','debt','fcfYield','score','sector'];
  var CATS={
    'Predefined screens':['◈','Tested filter combinations',0],
    'Fundamentals':['▦','Size, earnings and returns',1],
    'Valuation':['◎','Price against fundamentals',2],
    'Profitability':['%','Margins and asset returns',3],
    'Financial health':['♥','Liquidity and coverage',4],
    'Growth':['↗','Revenue, EPS and cash flow',5],
    'Technical indicators':['∿','Price movement today',6],
    'Dividends':['◐','Income from dividends',7],
    'Ownership':['⬢','Institutional and insider stakes',8],
    'Score':['★','Northstar five-factor score',9],
    'Advanced filters':['⛓','AND / OR rule builder',10],
    'Custom formulas':['ƒx','Your own computed columns',11],
    'Data coverage':['▤','What the data covers',12]
  };
  var COL_GROUPS=[['Core',['price','cap','sector','change','capBucket']],['Valuation',['pe','ev','ps','pfcf','fcfYield','peg','evEbitda']],['Profitability & growth',['roe','growth','roce','roa','grossMargin','opMargin','netMargin','revCagr3y','revCagr5y','epsCagr3y','epsCagr5y','fcfGrowth','roic']],['Health & cash flow',['debt','quickRatio','currentRatio','interestCoverage','fcfTtm','netDebt','fcfMargin','cashConversion','netDebtEbitda','sharesCagr3y','sbcPct']],['Northstar Score',['score']]];
  function isV2(){return document.documentElement.dataset.look==='v2';}
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function groupName(g){var t=g.querySelector('.filter-toggle');if(!t)return'';
    var n=t.querySelector('.v2-cat-name');return n?n.textContent.trim():t.textContent.trim().replace(/\s+/g,' ');}
  function activeInGroup(g){
    var n=0,summary=[];
    g.querySelectorAll('select').forEach(function(s){
      if(s.value&&['any','all','custom'].indexOf(s.value)===-1){n++;
        var lab=s.closest('label');summary.push((lab?lab.childNodes[0].textContent.trim():'Filter')+': '+s.options[s.selectedIndex].text);}
    });
    g.querySelectorAll('input').forEach(function(i){
      if(i.id==='formulaNameInput'||i.id==='formulaExprInput')return;
      if(i.closest('#advancedFilters')||i.closest('#formulaList'))return;
      if(i.value&&i.value.trim()){n++;summary.push((i.getAttribute('aria-label')||'Value')+': '+i.value.trim());}
    });
    if(g.querySelector('#advancedFilters')){
      var pill=document.querySelector('[data-clear-filter="advanced"]');
      if(pill){var m=pill.textContent.match(/(\d+)/);n=m?parseInt(m[1],10):1;summary.push(pill.textContent.trim());}
    }
    if(g.querySelector('#formulaList')){
      // Saved formulas are not active filters; never badge them as active.
      var items=g.querySelectorAll('#formulaList > *');
      if(items.length)summary.push(items.length+' saved formula'+(items.length>1?'s':''));
    }
    return {count:n,summary:summary};
  }
  function refreshGroups(){
    document.querySelectorAll('#screenerMain .filter-group').forEach(function(g){
      var badge=g.querySelector('.v2-active-count'),sum=g.querySelector('.v2-cat-summary');
      if(!badge)return;
      var a=activeInGroup(g);
      badge.hidden=a.count===0;
      badge.textContent=a.count+' active';
      if(sum)sum.textContent=a.summary.slice(0,3).join(' · ');
    });
  }
  function refreshBar(){
    var bar=document.getElementById('v2ActiveBar');if(!bar)return;
    var pills=Array.prototype.slice.call(document.querySelectorAll('#activeFilterList .active-filter'));
    var chips=pills.map(function(p){
      return '<span class="v2-chip">'+esc(p.textContent.trim())+
        '<button type="button" data-v2-clear="'+esc(p.dataset.clearFilter)+'" aria-label="Clear filter '+esc(p.textContent.trim())+'">×</button></span>';
    }).join('');
    bar.innerHTML='<span class="v2-bar-label">Active filters ('+pills.length+')</span>'+
      (chips||'<span class="v2-bar-none">None yet. Set a filter and it shows here.</span>')+
      '<span class="v2-bar-actions"><button type="button" class="button button-quiet" id="v2ClearAll" '+(pills.length?'':'disabled')+'>Clear all</button>'+
      '<button type="button" class="button" id="v2Apply">Apply filters</button></span>';
    bar.querySelectorAll('[data-v2-clear]').forEach(function(b){
      b.addEventListener('click',function(){
        var orig=document.querySelector('#activeFilterList [data-clear-filter="'+b.dataset.v2Clear+'"]');
        if(orig)orig.click();setTimeout(refreshAll,80);});
    });
    var clear=bar.querySelector('#v2ClearAll');
    if(clear)clear.addEventListener('click',function(){
      var r=document.getElementById('resetFilters');if(r)r.click();setTimeout(refreshAll,80);});
    bar.querySelector('#v2Apply').addEventListener('click',function(){
      var a=document.getElementById('applyFiltersBtn');if(a)a.click();setTimeout(refreshAll,80);});
  }
  function refreshCoverage(){
    var el=document.getElementById('v2Coverage');if(!el)return;
    var count=(document.getElementById('resultCount')||{}).textContent||'—';
    var cov=(document.getElementById('coverageNote')||{}).textContent||'';
    var state=(document.getElementById('dataState')||{}).textContent||'';
    if(count==='—'||count==='0'&&/load/i.test(cov+state)){
      el.innerHTML='<span>Loading companies…</span><span>'+esc(cov||'Coverage loads with the data.')+'</span>';return;}
    el.innerHTML='<span><b>'+esc(count)+'</b> matching '+(count==='1'?'company':'companies')+'</span>'+
      '<span>'+esc(cov||'Coverage loads with the data.')+'</span>'+
      '<span>'+esc(state)+'</span>';
  }
  function tagCells(){
    var ths=Array.prototype.slice.call(document.querySelectorAll('#screenerMain th[data-col]'))
      .filter(function(th){return th.style.display!=='none';});
    document.querySelectorAll('#stockRows tr').forEach(function(tr){
      ths.forEach(function(th,i){var td=tr.children[i+2];if(td)td.dataset.col=th.dataset.col;});
    });
    document.querySelectorAll('#screenerMain th[data-sort]').forEach(function(th){
      th.setAttribute('scope','col');
      var ind=th.querySelector('.sort-ind');
      var dir=ind&&ind.textContent.indexOf('↓')>-1?'descending':ind&&ind.textContent.indexOf('↑')>-1?'ascending':'none';
      th.setAttribute('aria-sort',dir);
      if(!th.querySelector('button'))th.setAttribute('tabindex','0');
    });
  }
  function refreshAll(){refreshGroups();refreshBar();refreshCoverage();tagCells();}
  function enhanceGroups(){
    document.querySelectorAll('#screenerMain .filter-group').forEach(function(g,idx){
      if(g.dataset.v2Done)return;g.dataset.v2Done='1';
      var toggle=g.querySelector('.filter-toggle'),content=g.querySelector('.filter-content');
      if(!toggle||!content)return;
      var name=groupName(g),meta=CATS[name]||['•','',20+idx];
      g.style.order=meta[2];
      content.id=content.id||'v2-filter-'+idx;
      toggle.setAttribute('aria-controls',content.id);
      if(name==='Score')toggle.setAttribute('aria-label','Northstar Score filters');
      var chev=toggle.querySelector('svg,i');
      toggle.innerHTML='<span class="v2-cat-icon" aria-hidden="true">'+meta[0]+'</span>'+
        '<span class="v2-cat-name">'+esc(name==='Score'?'Northstar Score':name)+
        '<span class="v2-cat-desc">'+esc(meta[1])+'</span><span class="v2-cat-summary"></span></span>'+
        '<span class="v2-active-count" hidden></span>';
      if(chev)toggle.appendChild(chev);
      if(name==='Score'){
        var factors=document.createElement('div');factors.className='v2-score-factors';
        factors.innerHTML=[['Quality 25','ROE and ROCE (TTM)'],['Growth 20','revenue growth, TTM vs prior TTM'],['Valuation 25','P/E (TTM) and price/book, lower ranks higher'],['Momentum 15','price change today in the summary snapshot'],['Risk 15','debt/equity, lower ranks higher']].map(function(f){
          return '<span tabindex="0" title="'+f[0]+': '+f[1]+'. Percentile rank within sector when a sector tag exists (517 index members) with 5+ peers per input, otherwise against the whole listed universe. Missing data is left out and the score rescaled, never counted as zero. Ranking aid, not a buy recommendation.">'+f[0]+'</span>';}).join('')+
          '<span tabindex="0" title="Unavailable scores show N/A, which is missing data and different from a real score of zero. Confidence and input count show under each score.">N/A ≠ 0</span>';
        content.appendChild(factors);
      }
      if(isV2()&&(name==='Fundamentals'||name==='Valuation')&&toggle.getAttribute('aria-expanded')!=='true')toggle.click();
    });
    var panel=document.getElementById('filtersPanel');
    if(panel){['panel-title','filter-search','active-filter-list','filter-bottom'].forEach(function(c,i){
      var el=panel.querySelector('.'+c);if(el)el.style.order=c==='filter-bottom'?99:i-3;});}
  }
  function mount(){
    var main=document.getElementById('screenerMain');if(!main||main.dataset.v2Screener)return;
    main.dataset.v2Screener='1';
    var actions=main.querySelector('.heading-actions');
    if(actions&&!document.getElementById('v2ResetAll')){
      var reset=document.createElement('button');
      reset.type='button';reset.id='v2ResetAll';reset.className='button button-quiet v2-only';
      reset.textContent='Reset All';
      reset.addEventListener('click',function(){var r=document.getElementById('resetFilters');if(r)r.click();setTimeout(refreshAll,80);});
      actions.appendChild(reset);
    }
    var breadth=document.getElementById('breadthStrip');
    if(breadth&&!document.getElementById('v2Coverage')){
      var cov=document.createElement('div');
      cov.id='v2Coverage';cov.className='v2-coverage v2-only';cov.setAttribute('aria-label','Data coverage');
      breadth.parentNode.insertBefore(cov,breadth.nextSibling);
    }
    var results=main.querySelector('.results-panel');
    if(results&&!document.getElementById('v2ActiveBar')){
      var bar=document.createElement('div');
      bar.id='v2ActiveBar';bar.className='v2-active-bar v2-only';bar.setAttribute('aria-label','Active filters');
      results.insertBefore(bar,results.firstChild);
    }
    var tools=main.querySelector('.results-tools');
    if(tools&&!document.getElementById('v2AllCols')){
      var all=document.createElement('button');
      all.type='button';all.id='v2AllCols';all.className='button button-quiet v2-only';
      all.textContent='All columns';all.setAttribute('aria-pressed','false');
      all.addEventListener('click',function(){
        var on=main.classList.toggle('v2-show-all');
        syncAllColsBtn();
        var hook=window.__northstarColumns;
        if(hook)hook.set(on?hook.all():DEFAULT_COLS.concat(hook.all().filter(function(k){return k.indexOf('formula:')===0;})),false);
        tagCells();});
      tools.insertBefore(all,tools.firstChild);
      var conf=document.getElementById('configureColumnsBtn');
      if(conf)conf.innerHTML='Configure Columns';
    }
    var table=main.querySelector('.table-wrap table');
    if(table&&!table.querySelector('caption')){
      var cap=document.createElement('caption');
      cap.className='sr-only';cap.textContent='Screen results. Activate a column heading to sort.';
      table.insertBefore(cap,table.firstChild);
    }
    var count=document.getElementById('resultCount');
    if(count&&count.parentNode){count.parentNode.setAttribute('aria-live','polite');}
    enhanceGroups();refreshAll();
    main.addEventListener('change',function(){setTimeout(refreshAll,60);});
    main.addEventListener('input',function(){setTimeout(refreshAll,120);});
    main.addEventListener('keydown',function(e){
      var th=e.target.closest&&e.target.closest('th[data-sort]');
      if(th&&(e.key==='Enter'||e.key===' ')){e.preventDefault();th.click();setTimeout(tagCells,60);}
    });
    var tbody=document.getElementById('stockRows');
    if(tbody&&window.MutationObserver){
      var t;new MutationObserver(function(){clearTimeout(t);t=setTimeout(refreshAll,80);})
        .observe(tbody,{childList:true});
    }
    var pills=document.getElementById('activeFilterList');
    if(pills&&window.MutationObserver){
      new MutationObserver(function(){setTimeout(refreshAll,40);}).observe(pills,{childList:true});
    }
  }
  function enhanceColumnPopover(){
    var pop=document.getElementById('popover');
    if(!pop||!isV2()||pop.hidden||pop.dataset.v2Cols==='1')return;
    if(!pop.querySelector('[data-col-toggle]'))return;
    pop.dataset.v2Cols='1';
    pop.setAttribute('role','dialog');pop.setAttribute('aria-label','Configure columns');
    var tools=document.createElement('div');tools.className='v2-col-tools';
    tools.innerHTML='<label>Search columns <input type="search" id="v2ColSearch" autocomplete="off" placeholder="e.g. margin"></label>'+
      '<button type="button" class="button button-quiet" id="v2ColDefaults">Restore V2 defaults</button>';
    var first=pop.querySelector('.popover-check');
    pop.insertBefore(tools,first);
    tools.querySelector('#v2ColSearch').addEventListener('input',function(e){
      var q=e.target.value.toLowerCase();
      pop.querySelectorAll('.popover-check').forEach(function(r){
        r.style.display=r.textContent.toLowerCase().indexOf(q)>-1?'':'none';});
      pop.querySelectorAll('.v2-col-group').forEach(function(h){
        var any=false,el=h.nextElementSibling;
        while(el&&!el.classList.contains('v2-col-group')){
          if(el.classList.contains('popover-check')&&el.style.display!=='none')any=true;
          el=el.nextElementSibling;}
        h.style.display=any?'':'none';});
    });
    tools.querySelector('#v2ColDefaults').addEventListener('click',function(){
      pop.querySelectorAll('[data-col-toggle]').forEach(function(box){
        var want=DEFAULT_COLS.indexOf(box.dataset.colToggle)>-1;
        if(box.checked!==want){box.checked=want;box.dispatchEvent(new Event('change',{bubbles:true}));}
      });
      var main=document.getElementById('screenerMain');
      if(main)main.classList.remove('v2-show-all');
      syncAllColsBtn();
      setTimeout(tagCells,80);
    });
    // group headings + keyboard reorder (simulates the existing drag logic)
    var seen={};
    pop.querySelectorAll('.popover-check').forEach(function(row){
      var key=row.dataset.colOrder,group='Custom formulas';
      COL_GROUPS.forEach(function(g){if(g[1].indexOf(key)>-1)group=g[0];});
      if(!seen[group]){seen[group]=1;
        var h=document.createElement('div');h.className='v2-col-group';h.textContent=group;
        row.parentNode.insertBefore(h,row);}
      var move=document.createElement('span');move.className='v2-move';
      move.innerHTML='<button type="button" data-v2-move="-1" aria-label="Move '+esc(row.textContent.trim())+' earlier">↑</button>'+
        '<button type="button" data-v2-move="1" aria-label="Move '+esc(row.textContent.trim())+' later">↓</button>';
      row.appendChild(move);
      move.addEventListener('click',function(e){
        var btn=e.target.closest('[data-v2-move]');if(!btn)return;
        e.preventDefault();
        var rows=Array.prototype.slice.call(pop.querySelectorAll('.popover-check'));
        var i=rows.indexOf(row),target=rows[i+parseInt(btn.dataset.v2Move,10)];
        if(!target)return;
        row.dispatchEvent(new Event('dragstart',{bubbles:true}));
        target.dispatchEvent(new Event('drop',{bubbles:true,cancelable:true}));
      });
    });
    var search=tools.querySelector('#v2ColSearch');if(search)search.focus();
  }
  var classicCols=null,confIcon='<i data-lucide="columns-3"></i>';
  function syncAllColsBtn(){
    var main=document.getElementById('screenerMain'),all=document.getElementById('v2AllCols');
    if(!all)return;
    var on=!!(main&&main.classList.contains('v2-show-all'));
    all.textContent=on?'Default columns':'All columns';
    all.setAttribute('aria-pressed',String(on));
  }
  function applyLook(){
    var hook=window.__northstarColumns,main=document.getElementById('screenerMain');
    var conf=document.getElementById('configureColumnsBtn');
    
    if(isV2()){
      if(conf){conf.innerHTML='Configure Columns';conf.classList.add('button','button-quiet');conf.classList.remove('icon-button');}
      if(hook&&main&&!main.classList.contains('v2-show-all')){
        if(!classicCols)classicCols=hook.get();
        hook.set(DEFAULT_COLS.concat(hook.all().filter(function(k){return k.indexOf('formula:')===0;})),false);
      }
    }else{
      if(conf&&confIcon!==null){conf.innerHTML=confIcon;conf.classList.remove('button','button-quiet');conf.classList.add('icon-button');}
      if(hook&&classicCols){hook.set(classicCols,false);classicCols=null;}
      if(main)main.classList.remove('v2-show-all');
      syncAllColsBtn();
    }
  }
  function init(){
    mount();
    var pop=document.getElementById('popover');
    if(pop&&window.MutationObserver){
      new MutationObserver(function(){
        if(pop.hidden){pop.dataset.v2Cols='';}
        else setTimeout(enhanceColumnPopover,30);
      }).observe(pop,{childList:true,attributes:true,attributeFilter:['hidden']});
    }
    applyLook();
    new MutationObserver(function(){applyLook();enhanceGroups();refreshAll();})
      .observe(document.documentElement,{attributes:true,attributeFilter:['data-look']});
    window.addEventListener('hashchange',function(){setTimeout(refreshAll,300);});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
  window.__northstarV2Screener={refresh:refreshAll,defaultCols:DEFAULT_COLS.slice()};
})();
