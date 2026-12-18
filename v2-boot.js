// Northstar look switch boot: Classic is default and untouched.
// ?look=v2 or ?look=classic wins once and persists; otherwise saved choice.
// Perf (Dec 17 2026): noncritical CSS (fonts, search, profile, V2 sheets)
// is rel=preload in index.html so it does not block first paint in
// Classic. This boot script runs in <head> before body parse: in V2 it
// promotes the V2 sheets to blocking stylesheets (no Classic flash for
// V2 users); everything else swaps to stylesheet on load, with a
// DOMContentLoaded fallback so a missed load event cannot strand CSS.
(function(){try{var q=new URLSearchParams(location.search).get('look');var saved=localStorage.getItem('northstar.look');var look=(q==='v2'||q==='classic')?q:(saved==='v2'?'v2':'classic');if(q)localStorage.setItem('northstar.look',look);document.documentElement.dataset.look=look;
document.querySelectorAll('link[data-async-css]').forEach(function(link){
  if(look==='v2'&&link.hasAttribute('data-v2-css')){link.rel='stylesheet';link.removeAttribute('as');return;}
  var swap=function(){if(link.rel!=='stylesheet'){link.rel='stylesheet';link.removeAttribute('as');}};
  link.addEventListener('load',swap);link.addEventListener('error',swap);
  if(link.sheet)swap();
  document.addEventListener('DOMContentLoaded',swap);
});}catch(e){document.documentElement.dataset.look='classic';
document.querySelectorAll('link[data-async-css]').forEach(function(link){link.rel='stylesheet';link.removeAttribute('as');});}})();
