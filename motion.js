// Interactive parts of the home page: lid, sparks, part explorer, sticky header, scroll reveals.
// The page works without this file: the lid stays on.
(function(){
  // html.move means movement is on. It starts off for visitors whose device asks for less motion; the Pause/Play button changes it.
  var root=document.documentElement, onMove=[], moving=function(){ return root.classList.contains('move'); };
  var $=function(s,e){return (e||document).querySelector(s);}, $$=function(s,e){return [].slice.call((e||document).querySelectorAll(s));};

  // One small particle engine: draws only while its box is on screen and movement is on.
  function particles(c,max,rate,born,paint){
    var x=c.getContext('2d'), list=[], on=false, seen=false, raf=0, last=0, wait=0, W=0, H=0;
    function size(){ var r=Math.min(devicePixelRatio||1,2); W=c.clientWidth; H=c.clientHeight; c.width=W*r; c.height=H*r; x.setTransform(r,0,0,r,0,0); }
    function draw(now){
      raf=0; var d=Math.min((now-last)/1000,.05); last=now; x.clearRect(0,0,W,H);
      if(!moving()){ list=[]; return; }
      wait+=d*rate; while(wait>1){ wait--; if(on && list.length<max) list.push(born(W,H)); }
      list=list.filter(function(p){ p.t+=d; if(p.t>p.life) return false; p.x+=(p.vx+Math.sin(p.t*2.4+p.w)*p.sway)*d; p.y+=p.vy*d; paint(x,p,1-p.t/p.life); return true; });
      x.globalAlpha=1; if(seen && (on||list.length)) raf=requestAnimationFrame(draw);
    }
    function go(){ if(!raf && moving() && seen && on){ if(!W) size(); last=performance.now(); raf=requestAnimationFrame(draw); } }
    addEventListener('resize',size); onMove.push(go);
    if('IntersectionObserver' in window) new IntersectionObserver(function(e){ seen=e[0].isIntersecting; go(); }).observe(c); else seen=true;
    return function(v){ on=v; go(); };
  }
  // Soft round pictures, drawn once and reused, so nothing is blurred while it moves.
  function dot(size,stops){
    var c=document.createElement('canvas'), x=c.getContext('2d'), g=x.createRadialGradient(size/2,size/2,0,size/2,size/2,size/2);
    c.width=c.height=size; stops.forEach(function(s){ g.addColorStop(s[0],s[1]); }); x.fillStyle=g; x.fillRect(0,0,size,size); return c;
  }
  var HOT=dot(32,[[0,'#fff6cf'],[.2,'#ffd879'],[.45,'rgba(255,128,32,.55)'],[1,'rgba(255,90,10,0)']]), SMOKE=dot(128,[[0,'rgba(255,226,186,.5)'],[.5,'rgba(230,190,150,.2)'],[1,'rgba(200,160,120,0)']]);
  function put(x,img,p,r,a){ x.globalAlpha=Math.max(0,a); x.drawImage(img,p.x-r,p.y-r,r*2,r*2); }

  // Sparks and smoke rise out of the clay pot while the lid is off.
  function fire(stage){
    var c=$('canvas',stage);
    return particles(c,90,38,function(){
      var u=$('.unit',stage).getBoundingClientRect(), b=c.getBoundingClientRect(), smoke=Math.random()<.14;
      return {smoke:smoke, x:u.left-b.left+u.width*(.34+Math.random()*.31), y:u.top-b.top+u.height*(.14+Math.random()*.06), t:0, w:Math.random()*6.3,
        vx:(Math.random()-.5)*(smoke?10:34), vy:-(smoke?24+Math.random()*18:46+Math.random()*95), sway:smoke?10:20, life:smoke?2.6+Math.random()*1.4:.9+Math.random()*1.7, r:smoke?20:2.4+Math.random()*4.4};
    },function(x,p,k){
      if(p.smoke) put(x,SMOKE,p,p.r+p.t*24,Math.min(1,p.t*1.5)*k*.6); else put(x,HOT,p,p.r*(.5+k*.5),Math.min(1,k*1.8)*(.75+.25*Math.sin(p.t*22+p.w)));
    });
  }

  // Slow embers drift up behind the whole first screen.
  particles($('.embers'),innerWidth<700?22:46,7,function(W,H){
    return {x:Math.random()*W, y:H*(.45+Math.random()*.6), vx:8-Math.random()*16, vy:-(16+Math.random()*30), sway:14, t:0, w:Math.random()*6.3, life:5+Math.random()*5, r:1.6+Math.random()*3.6};
  },function(x,p,k){ put(x,HOT,p,p.r,Math.min(1,p.t)*Math.min(1,k*2)*.75); })(true);

  // Hero: take the lid off, put it back.
  var hero=$('.hero .shot'), lid=$('.lidbtn'), heroFire=fire(hero);
  function setLid(open){
    hero.classList.toggle('open',open); heroFire(open);
    lid.textContent=open?'Put the lid back':'Take the lid off';
  }
  lid.hidden=false;
  lid.addEventListener('click',function(){ setLid(!hero.classList.contains('open')); });
  $('.unit',hero).addEventListener('click',function(){ setLid(!hero.classList.contains('open')); });
  // The show starts by itself: the lid lifts off once the page has settled, unless the visitor got there first.
  var touched=false; ['click','keydown'].forEach(function(e){ hero.addEventListener(e,function(){ touched=true; }); });
  function show1(){ setTimeout(function(){ if(!touched && moving()) setLid(true); },1300); }
  if(document.readyState==='complete') show1(); else addEventListener('load',show1);

  // Pause or play all movement.
  var mb=$('.movebtn');
  function label(){ mb.textContent=moving()?'Pause':'Play the fire'; }
  mb.hidden=false; label();
  mb.addEventListener('click',function(){ root.classList.toggle('move'); label(); onMove.forEach(function(f){ f(); }); if(moving()) setLid(true); });

  // A warm light follows the mouse, and the cards lean towards it.
  var mouse=matchMedia('(hover:hover)').matches, top=$('.top');
  if(mouse){
    top.addEventListener('pointermove',function(e){ var b=top.getBoundingClientRect(); top.style.setProperty('--mx',e.clientX-b.left+'px'); top.style.setProperty('--my',e.clientY-b.top+'px'); });
    $$('.card').forEach(function(c){
      c.addEventListener('pointermove',function(e){ var b=c.getBoundingClientRect(); c.style.setProperty('--ry',((e.clientX-b.left)/b.width-.5)*7+'deg'); c.style.setProperty('--rx',(.5-(e.clientY-b.top)/b.height)*7+'deg'); });
      c.addEventListener('pointerleave',function(){ c.style.removeProperty('--rx'); c.style.removeProperty('--ry'); });
    });
  }
  if(mouse) hero.addEventListener('pointermove',function(e){
    if(!moving()) return;
    var b=hero.getBoundingClientRect(), px=(e.clientX-b.left)/b.width-.5, py=(e.clientY-b.top)/b.height-.5;
    hero.style.setProperty('--px',px.toFixed(3)); hero.style.setProperty('--py',py.toFixed(3));
  });

  // Part explorer.
  var ex=$('.explore'), stage=$('.stage',ex), exFire=fire(ex), items=$$('.part',ex.parentNode), dots=$$('.dot',ex);
  function pick(name){
    var dot=dots.filter(function(d){return d.dataset.part===name;})[0];
    items.forEach(function(i){ var on=i.dataset.part===name; i.classList.toggle('on',on); $('button',i).setAttribute('aria-expanded',on); });
    dots.forEach(function(d){ d.classList.toggle('on',d===dot); });
    ex.classList.toggle('lift',name==='lid'); ex.classList.toggle('open',name==='pot'); exFire(name==='pot');
    stage.style.transformOrigin=dot.style.left+' '+dot.style.top;
    stage.style.setProperty('--z',dot.dataset.zoom);
  }
  // It plays through the parts by itself while on screen, until someone picks one.
  var auto=true, inView=false, at=2;
  function mine(name){ auto=false; pick(name); }
  items.forEach(function(i){ $('button',i).addEventListener('click',function(){ mine(i.dataset.part); }); });
  dots.forEach(function(d){ d.hidden=false; d.addEventListener('click',function(){ mine(d.dataset.part); }); });
  setInterval(function(){ if(auto && inView && moving() && !ex.parentNode.contains(document.activeElement)){ at=(at+1)%items.length; pick(items[at].dataset.part); } },3400);
  pick('body');

  // Cart quantity: minus and plus buttons beside the number box (#c_qty).
  var qty=$('#c_qty');
  if(qty){
    var row=document.createElement('span'); row.className='stepper'; qty.parentNode.insertBefore(row,qty);
    [['\u2212','One fewer',-1],['+','One more',1]].forEach(function(b,i){
      var e=document.createElement('button'); e.type='button'; e.textContent=b[0]; e.setAttribute('aria-label',b[1]);
      e.addEventListener('click',function(){ if(b[2]>0) qty.stepUp(); else qty.stepDown(); qty.dispatchEvent(new Event('input',{bubbles:true})); });
      row.appendChild(e); if(!i) row.appendChild(qty);
    });
  }

  // Header stays in view; the menu marks the section on screen.
  var head=$('header'), links=$$('nav a:not(.cta)');
  function scrolled(){ head.classList.toggle('solid',scrollY>12); }
  addEventListener('scroll',scrolled,{passive:true}); scrolled();
  if(!('IntersectionObserver' in window)) return;
  new IntersectionObserver(function(e){ inView=e[0].isIntersecting; },{threshold:.4}).observe(ex);
  var spy=new IntersectionObserver(function(es){ es.forEach(function(e){
    links.forEach(function(a){ if(a.getAttribute('href')==='#'+e.target.id) a.classList.toggle('here',e.isIntersecting); });
  }); },{rootMargin:'-45% 0px -54% 0px'});
  links.forEach(function(a){ var s=$(a.getAttribute('href')); if(s) spy.observe(s); });

  // Sections below the first screen ease in once.
  var show=new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting){ e.target.classList.add('in'); show.unobserve(e.target); } }); },{rootMargin:'0px 0px -8% 0px'});
  $$('.pillars .wrap>div,.only .wrap>div,.see .wrap>div,.finder .wrap>div,.faq .wrap>div,.range h2,.card,.line-up img,.deal>div,.quote .wrap>*').forEach(function(e){
    if(e.getBoundingClientRect().top<innerHeight) return;
    e.style.setProperty('--d',[].indexOf.call(e.parentNode.children,e)%6*70+'ms'); e.classList.add('rv'); show.observe(e);
  });
})();
