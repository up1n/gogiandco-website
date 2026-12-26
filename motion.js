// Interactive parts of the home page: lid, heat haze, part explorer, sticky header, scroll reveals.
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

  // A little heat haze rises from the clay pot while the lid is off. No sparks or flames leave the oven.
  function fire(stage){
    var c=$('canvas',stage);
    return particles(c,16,4,function(){
      var u=$('.unit',stage).getBoundingClientRect(), b=c.getBoundingClientRect();
      return {x:u.left-b.left+u.width*(.36+Math.random()*.27), y:u.top-b.top+u.height*(.13+Math.random()*.05), t:0, w:Math.random()*6.3, vx:(Math.random()-.5)*10, vy:-(22+Math.random()*16), sway:10, life:2.6+Math.random()*1.4, r:20};
    },function(x,p,k){ put(x,SMOKE,p,p.r+p.t*24,Math.min(1,p.t*1.2)*k*.42); });
  }

  // Hero: take the lid off, put it back.
  var hero=$('.hero .shot'), lid=$('.lidbtn'), heroFire=fire(hero);
  function setLid(open){
    hero.classList.toggle('open',open); heroFire(open); if(heroFilm) heroFilm();
    lid.textContent=open?'Put the lid back':'Take the lid off';
  }
  lid.hidden=false;
  lid.addEventListener('click',function(){ setLid(!hero.classList.contains('open')); });
  $('.unit',hero).addEventListener('click',function(){ setLid(!hero.classList.contains('open')); });
  // The show starts by itself: the lid lifts off once the page has settled, unless the visitor got there first.
  var touched=false; ['click','keydown'].forEach(function(e){ hero.addEventListener(e,function(){ touched=true; }); });
  function show1(){ setTimeout(function(){ if(!touched && moving()) setLid(true); },1300); }
  if(document.readyState==='complete') show1(); else addEventListener('load',show1);

  // Real footage: a clip is fetched only when its scene is near, and phones get a smaller, upright cut.
  // Where a clip can't play (data saver, low power mode) the still picture or the glow stay.
  var saver=navigator.connection&&navigator.connection.saveData, phone=innerWidth<=760;
  function play(v){
    if(saver || !moving()) return;
    if(!v.getAttribute('src')) v.src=(window.GOGI_FILM||'film/')+v.dataset.film+(phone&&v.dataset.phone?'-phone':'')+'.mp4';
    var p=v.play(); if(p) p.then(function(){ var f=v.closest('.flames'); if(f) f.classList.add('on'); }).catch(function(){});
  }
  var heroClip=$('.flames video',hero), heroSeen=true;
  function heroFilm(){ if(heroSeen && moving() && hero.classList.contains('open')) play(heroClip); else heroClip.pause(); }
  onMove.push(heroFilm);
  if('IntersectionObserver' in window) new IntersectionObserver(function(e){ heroSeen=e[0].isIntersecting; heroFilm(); }).observe(hero);

  // Fire sound, made here from noise: a low roar, a hiss and random crackles. It plays only after a tap, and only near the film.
  var sound=(function(){
    var b=$('.film .sound'), AC=window.AudioContext||window.webkitAudioContext, ac, out, hiss, on=false, near=false, level=.15;
    function loop(secs,fill){ var r=ac.sampleRate, n=Math.floor(secs*r), buf=ac.createBuffer(1,n,r), s=ac.createBufferSource(); fill(buf.getChannelData(0),r,n); s.buffer=buf; s.loop=true; return s; }
    function build(){
      ac=new AC(); out=ac.createGain(); out.gain.value=0; out.connect(ac.destination);
      var roar=loop(7,function(d,r,n){ var y=0, i, f=Math.floor(r*.5); for(i=0;i<n;i++){ y+=(Math.random()*2-1-y)*.02; d[i]=y*3.2*(.75+.25*Math.sin(i/n*44)); } for(i=0;i<f;i++) d[i]=d[i]*(i/f)+d[n-f+i]*(1-i/f); }); roar.loopEnd=6.5; // the last half second is folded into the start, so the loop has no click
      var pops=loop(11,function(d,r,n){
        for(var k=0;k<150;k++){
          var big=Math.random()<.14, at=Math.floor(Math.random()*(n-r*.06)), len=Math.floor(r*(big?.012+Math.random()*.03:.001+Math.random()*.005)), a=big?.35+Math.random()*.4:.06+Math.random()*.2, q=big?.35:.8, y=0;
          for(var i=0;i<len;i++){ y+=(Math.random()*2-1-y)*q; d[at+i]+=y*a*Math.pow(1-i/len,3); }
        }
      });
      var air=loop(5,function(d,r,n){ for(var i=0;i<n;i++) d[i]=(Math.random()*2-1)*.16; }), band=ac.createBiquadFilter();
      band.type='bandpass'; band.frequency.value=5200; band.Q.value=.6; hiss=ac.createGain(); hiss.gain.value=level;
      roar.connect(out); pops.connect(out); air.connect(band); band.connect(hiss); hiss.connect(out); [roar,pops,air].forEach(function(s){ s.start(); });
    }
    function set(){
      if(!ac) return; var go=on && near && moving() && document.visibilityState!=='hidden';
      if(go) ac.resume(); out.gain.cancelScheduledValues(ac.currentTime); out.gain.setTargetAtTime(go?.7:0,ac.currentTime,go?.35:.12);
      if(!go) setTimeout(function(){ if(out.gain.value<.02) ac.suspend(); },900);
    }
    if(AC){
      b.hidden=false;
      b.addEventListener('click',function(){ if(!ac) build(); on=!on; near=true; b.setAttribute('aria-pressed',on); b.textContent=on?'Sound on':'Hear the fire'; set(); });
      if('IntersectionObserver' in window) new IntersectionObserver(function(e){ near=e[0].isIntersecting; set(); }).observe($('.film')); else near=true;
      document.addEventListener('visibilitychange',set); onMove.push(set);
    }
    return {scene:function(v){ if(v!==level){ level=v; if(ac) hiss.gain.setTargetAtTime(v,ac.currentTime,.4); } }};
  })();

  // Scroll film. The scroll sets the target and the picture glides to it, so a mouse wheel feels smooth too.
  (function(){
    var film=$('.film'), reel=$('.reel',film), figs=$$('figure',film), caps=$$('figcaption',film), clips=figs.map(function(f){ return $('video',f); }), unit=$('.unit',film), lidEl=$('.lid',film), glow=$('.glow',film), fl=$('.flames',film), night=$('.night',film), lit=$('.garden .unit',film), full=$('.full',film), bar=$('.bar',film), skip=$('.skip',film);
    // [starts to show, fully there, starts to go, gone]; the whole film runs from 0 to END
    var T=[[-1,-1,.19,.36],[.27,.35,.53,.59],[.54,.60,.77,.83],[.78,.84,.98,1.04],[1,1.06,1.2,1.26],[1.22,1.29,9,9]], END=1.43, LAST=T.length-1;
    var at=0, want=0, raf=0, last=0, near=false, playing=[];
    var clamp=function(n){ return n<0?0:n>1?1:n; }, span=function(p,a,b){ return clamp((p-a)/(b-a)); }, ease=function(n){ return n*n*(3-2*n); };
    var sparks=particles($('canvas',reel),phone?26:60,16,function(W,H){
      return {x:W*Math.random(), y:H*(.55+Math.random()*.5), vx:-14+Math.random()*28, vy:-(50+Math.random()*120), sway:26, t:0, w:Math.random()*6.3, life:2+Math.random()*3, r:1.6+Math.random()*4.4};
    },function(x,p,k){ put(x,HOT,p,p.r*(.4+k*.6),Math.min(1,p.t*2)*Math.min(1,k*2)*.9); });
    function measure(){ var b=film.getBoundingClientRect(); want=clamp(-b.top/(b.height-innerHeight))*END; near=b.top<innerHeight*1.6 && b.bottom>-innerHeight*.5; }
    function paint(p){
      T.forEach(function(t,i){
        var o=i?ease(span(p,t[0],t[1])):1, live;
        // each new scene fades in over the one before, so the screen never dips to black
        live=p>=t[0] && p<=(i<LAST?T[i+1][1]+.005:9);
        figs[i].style.opacity=o; figs[i].style.visibility=live?'visible':'hidden'; figs[i].style.zIndex=i;
        var c=ease(span(p,t[0]<0?-.01:t[1]-.03,t[0]<0?0:t[1]+.03))*(i<LAST?1-ease(span(p,t[2]-.05,t[2]+.01)):1);
        caps[i].style.opacity=c; caps[i].style.transform='translate3d(0,'+((1-c)*(p>t[2]-.06?-36:46)).toFixed(1)+'px,0)'; caps[i].style.visibility=c>.02?'visible':'hidden';
        var v=clips[i], on=live && near && document.visibilityState!=='hidden';
        if(v && on!==playing[i]){ playing[i]=on; if(on){ if(v.dataset.once) try{ v.currentTime=0; }catch(e){} play(v); } else v.pause(); }
      });
      var side=innerWidth>900?innerWidth*.14:0, z=ease(span(p,.12,.36)), s=Math.exp(z*Math.log(6)), up=ease(span(p,0,.07));
      unit.style.transform='translate3d(calc(-50% + '+(side*(1-z)).toFixed(1)+'px),-50%,0) scale('+s.toFixed(4)+')';
      lidEl.style.transform='translate3d('+(up*44)+'%,'+(-up*96)+'%,0) rotate('+(up*20)+'deg)'; lidEl.style.opacity=1-span(up,.55,1);
      glow.style.opacity=span(p,.03,.09); fl.style.opacity=.22*span(p,.05,.11)*(1-span(p,.27,.33));
      clips[1].style.transform='scale('+(1.35-.35*ease(span(p,.27,.58))).toFixed(4)+')';
      clips[2].style.transform='scale('+(1.16-.16*span(p,.54,.82)).toFixed(4)+')';
      full.style.transform='scale('+(1.22-.22*ease(span(p,.78,1.06))).toFixed(4)+')';
      clips[4].style.transform='scale('+(1.18-.18*span(p,1,1.26)).toFixed(4)+')';
      // sunset first, then the string lights come up with a small flicker
      var n=span(p,1.29,1.38); night.style.opacity=(ease(n)*(n>.3&&n<.42?.72:1)).toFixed(3); lit.style.translate='0 '+((1-ease(span(p,1.22,1.31)))*5).toFixed(2)+'%';
      skip.style.visibility=p>.002&&p<END-.03?'visible':'hidden';
      bar.style.transform='scaleX('+(p/END).toFixed(4)+')';
      sparks(near && p>.36 && p<.54);
      sound.scene(p>1.02&&p<1.24?1:p>.33&&p<.6?.5:.15);
    }
    function frame(now){
      raf=0; if(!moving()) return;
      var d=Math.min((now-last)/1000,.05); last=now;
      at+=(want-at)*(1-Math.exp(-d*8)); if(Math.abs(want-at)<.0002) at=want;
      paint(at); if(at!==want) raf=requestAnimationFrame(frame);
    }
    function wake(){ if(!moving()) return; measure(); if((near||playing.some(Boolean)) && !raf){ last=performance.now(); raf=requestAnimationFrame(frame); } }
    function reset(){
      if(moving()){ measure(); at=want; playing=[]; paint(at); wake(); return; }
      clips.forEach(function(v){ if(v) v.pause(); }); sparks(false); playing=[];
      figs.concat(caps,[unit,lidEl,glow,fl,full,bar,skip,night,lit],clips.filter(Boolean)).forEach(function(e){ e.removeAttribute('style'); });
    }
    addEventListener('scroll',wake,{passive:true}); addEventListener('resize',function(){ if(moving()) wake(); }); document.addEventListener('visibilitychange',wake); onMove.push(reset); reset();
  })();

  // Links inside the page: a short hop glides; a long one (or one past the fire film) fades out, jumps and fades in.
  (function(){
    var veil=document.createElement('span'), busy=false; veil.className='veil'; veil.setAttribute('aria-hidden','true'); document.body.appendChild(veil);
    function jump(hash,to){ if(location.hash===hash) to.scrollIntoView(); else location.hash=hash; }
    document.addEventListener('click',function(e){
      var a=e.target.closest&&e.target.closest('a[href^="#"]'), hash=a&&a.getAttribute('href'), to=hash&&hash.length>1&&document.getElementById(hash.slice(1));
      if(!to || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !moving()) return;
      e.preventDefault(); if(busy) return;
      var film=$('.film').getBoundingClientRect(), y=to.getBoundingClientRect().top, past=film.bottom>0 && film.top<innerHeight || (film.top>0)!==(film.top>y);
      if(!past && Math.abs(y)<innerHeight*1.5){ history.pushState(null,'',hash); to.scrollIntoView({behavior:'smooth'}); return; }
      busy=true; veil.classList.add('on');
      setTimeout(function(){ jump(hash,to); setTimeout(function(){ veil.classList.remove('on'); busy=false; },150); },620);
    });
  })();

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
  // The tandoor leans a little with the mouse, gliding instead of jumping.
  if(mouse) (function(){
    var tx=0, ty=0, x=0, y=0, raf=0;
    function step(){
      raf=0; x+=(tx-x)*.07; y+=(ty-y)*.07; hero.style.setProperty('--px',x.toFixed(4)); hero.style.setProperty('--py',y.toFixed(4));
      if(Math.abs(tx-x)+Math.abs(ty-y)>.002) raf=requestAnimationFrame(step);
    }
    top.addEventListener('pointermove',function(e){ if(!moving()) return; var b=top.getBoundingClientRect(); tx=(e.clientX-b.left)/b.width-.5; ty=(e.clientY-b.top)/b.height-.5; if(!raf) raf=requestAnimationFrame(step); });
  })();

  // Pictures drift a little slower than the page as it scrolls, which gives the page depth.
  (function(){
    var els=$$('.pillars .pic>*:not(.lit),.card .pic>*:not(.lit):not(.floor),.see .model'), now=els.map(function(){return 0;}), raf=0;
    function step(){
      raf=0; if(!moving()) return; var more=false, boxes=els.map(function(e){ return e.parentNode.getBoundingClientRect(); });
      els.forEach(function(e,i){
        var b=boxes[i]; if(b.bottom<-200 || b.top>innerHeight+200) return;
        var t=((b.top+b.height/2)/innerHeight-.5)*22; t=Math.max(-14,Math.min(14,t));
        now[i]+=(t-now[i])*.1; if(Math.abs(t-now[i])>.1) more=true; e.style.translate='0 '+now[i].toFixed(2)+'px';
      });
      if(more) raf=requestAnimationFrame(step);
    }
    function go(){ if(!raf && moving()) raf=requestAnimationFrame(step); }
    addEventListener('scroll',go,{passive:true}); onMove.push(function(){ if(moving()) go(); else els.forEach(function(e,i){ now[i]=0; e.style.translate=''; }); });
  })();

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
  $$('.pillars .wrap>div,.only .wrap>div,.see .wrap>div,.finder .wrap>div,.faq .wrap>div,.range h2,.card,.quote .wrap>*').forEach(function(e){
    if(e.getBoundingClientRect().top<innerHeight) return;
    e.style.setProperty('--d',[].indexOf.call(e.parentNode.children,e)%6*70+'ms'); e.classList.add('rv'); show.observe(e);
  });
})();
