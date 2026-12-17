// Northstar look switch boot: Classic is default and untouched.
// ?look=v2 or ?look=classic wins once and persists; otherwise saved choice.
(function(){try{var q=new URLSearchParams(location.search).get('look');var saved=localStorage.getItem('northstar.look');var look=(q==='v2'||q==='classic')?q:(saved==='v2'?'v2':'classic');if(q)localStorage.setItem('northstar.look',look);document.documentElement.dataset.look=look;}catch(e){document.documentElement.dataset.look='classic';}})();
