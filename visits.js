// Visitor statistics. No cookies; nothing people type is sent. Code and database: counter/. Privacy wording: privacy.html > Visitor statistics.
(function(){
  var ENDPOINT='https://gogi-visits.order-8a4.workers.dev/v';
  var nav=navigator, q=new URLSearchParams(location.search);
  // Ad links carry utm_… tags: keep them for this browser tab only, so an order placed after clicking an ad can say which ad it came from.
  try{ if(q.get('utm_campaign')||q.get('utm_source')) sessionStorage.setItem('gogi-utm',JSON.stringify({src:q.get('utm_source'),med:q.get('utm_medium'),camp:q.get('utm_campaign')})); }catch(e){}
  // The owner opens gogiandco.com/?count=off once on each of his devices, so his own visits stay out (?count=on undoes it).
  try{
    if(q.get('count')==='off'){ localStorage.setItem('gogi-count','off'); alertOwner('Visits from this device are no longer counted.'); }
    if(q.get('count')==='on'){ localStorage.removeItem('gogi-count'); alertOwner('Visits from this device are counted again.'); }
    if(localStorage.getItem('gogi-count')==='off') return;
  }catch(e){}
  function alertOwner(t){ var d=document.createElement('p'); d.setAttribute('role','status'); d.textContent=t;
    d.style.cssText='position:fixed;left:12px;right:12px;top:12px;z-index:99;margin:0;padding:14px;background:#f9e3a4;color:#1d1503;border-radius:6px;text-align:center';
    document.body.appendChild(d); setTimeout(function(){ d.remove(); },6000); }
  if(!ENDPOINT||location.hostname!=='gogiandco.com'||nav.globalPrivacyControl||nav.doNotTrack==='1'||nav.webdriver||!window.crypto||!crypto.randomUUID) return;

  var id=crypto.randomUUID(), active=0, since=Date.now(), beats=0, sent={};
  function send(m){ m.id=id; try{ fetch(ENDPOINT,{method:'POST',mode:'no-cors',credentials:'omit',keepalive:true,body:JSON.stringify(m)}).catch(function(){}); }catch(e){} }
  function seconds(){ return Math.round((active+(since?Date.now()-since:0))/1000); }
  function event(name){ if(!sent[name]){ sent[name]=1; send({t:'event',name:name}); } }

  var ref=''; try{ ref=document.referrer?new URL(document.referrer).hostname.replace(/^www\./,''):''; }catch(e){}
  if(ref==='gogiandco.com') ref='';
  function start(){ send({t:'view',path:location.pathname,ref:ref,src:q.get('utm_source'),med:q.get('utm_medium'),camp:q.get('utm_campaign')}); }
  if(document.prerendering) document.addEventListener('prerenderingchange',start,{once:true}); else start();

  setInterval(function(){ if(!document.hidden&&++beats<=120) send({t:'beat',s:seconds()}); },30000);
  document.addEventListener('visibilitychange',function(){
    if(document.hidden){ active+=since?Date.now()-since:0; since=0; send({t:'beat',s:seconds(),end:1}); }
    else { since=Date.now(); send({t:'beat',s:seconds()}); }
  });

  document.addEventListener('click',function(e){
    var t=e.target.closest?e.target:null; if(!t) return;
    if(t.closest('a[href$="#join"],a[href$="#cart"]')) event('cart_open');
    if(t.closest('.chatbtn')) event('chat');
    if(t.closest('#finder button')) event('quiz');
  },true);
  document.addEventListener('input',function(e){ if(e.target.closest&&e.target.closest('#cart')) event('cart_start'); },true);
  document.addEventListener('submit',function(e){
    var n=e.target.dataset.count||{cart:'order',quoteform:'quote',finderform:'quote'}[e.target.id], six=document.getElementById('q_six'), prod=document.getElementById('q_product');
    if(e.target.id==='quoteform'){ if(six && !six.hidden) n='wholesale'; else if(prod && prod.value==='Just a question') n='ask'; }
    if(n) event(n);
  },true);
})();
