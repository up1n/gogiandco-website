// Interactive parts of the home page: lid, sparks, part explorer, sticky header, scroll reveals.
// The page works without this file: the lid stays on and every description shows.
(function(){
  var root=document.documentElement, calm=matchMedia('(prefers-reduced-motion:reduce)').matches;
  root.classList.add('js');
  var $=function(s,e){return (e||document).querySelector(s);}, $$=function(s,e){return [].slice.call((e||document).querySelectorAll(s));};

  // Sparks rise out of the clay pot while the lid is off.
  function sparks(stage){
    var c=$('canvas',stage), x=c.getContext('2d'), list=[], on=false, seen=true, raf=0, last=0, W,H;
    function size(){ var r=Math.min(devicePixelRatio||1,2); W=c.clientWidth; H=c.clientHeight; c.width=W*r; c.height=H*r; x.setTransform(r,0,0,r,0,0); }
    function born(s){
      var u=$('.unit',stage).getBoundingClientRect(), b=c.getBoundingClientRect();
      s.x=u.left-b.left+u.width*(.32+Math.random()*.35); s.y=u.top-b.top+u.height*(.13+Math.random()*.07);
      s.vx=(Math.random()-.5)*16; s.vy=-(28+Math.random()*52); s.r=.7+Math.random()*1.5; s.t=0; s.life=1+Math.random()*1.9; s.w=Math.random()*6.3;
      return s;
    }
    function draw(now){
      raf=0; var d=Math.min((now-last)/1000,.05); last=now; x.clearRect(0,0,W,H);
      if(on && list.length<34 && Math.random()<.5) list.push(born({}));
      list=list.filter(function(s){
        s.t+=d; if(s.t>s.life){ if(!on) return false; born(s); }
        s.x+=(s.vx+Math.sin(s.t*3+s.w)*12)*d; s.y+=s.vy*d;
        var k=1-s.t/s.life;
        x.globalAlpha=Math.min(1,k*1.6)*Math.min(1,s.t*6);
        x.fillStyle=k>.55?'#ffe9a8':'#ff9a3d'; x.shadowColor='#ff7a1a'; x.shadowBlur=8;
        x.beginPath(); x.arc(s.x,s.y,s.r,0,6.3); x.fill(); return true;
      });
      x.globalAlpha=1; if(seen && (on||list.length)) raf=requestAnimationFrame(draw);
    }
    function go(){ if(!raf && !calm && seen && on){ size(); last=performance.now(); raf=requestAnimationFrame(draw); } }
    addEventListener('resize',size);
    if('IntersectionObserver' in window) new IntersectionObserver(function(e){ seen=e[0].isIntersecting; go(); }).observe(stage);
    return function(v){ on=v; go(); };
  }

  // Hero: take the lid off, put it back.
  var hero=$('.hero .shot'), lid=$('.lidbtn'), heroSparks=sparks(hero);
  function setLid(open){
    hero.classList.toggle('open',open); heroSparks(open);
    lid.textContent=open?'Put the lid back':'Take the lid off';
  }
  lid.hidden=false;
  lid.addEventListener('click',function(){ setLid(!hero.classList.contains('open')); });
  $('.unit',hero).addEventListener('click',function(){ setLid(!hero.classList.contains('open')); });
  if(!calm && matchMedia('(hover:hover)').matches) hero.addEventListener('pointermove',function(e){
    var b=hero.getBoundingClientRect(), px=(e.clientX-b.left)/b.width-.5, py=(e.clientY-b.top)/b.height-.5;
    hero.style.setProperty('--px',px.toFixed(3)); hero.style.setProperty('--py',py.toFixed(3));
  });

  // Part explorer.
  var ex=$('.explore'), stage=$('.stage',ex), exSparks=sparks(ex), items=$$('.part',ex.parentNode), dots=$$('.dot',ex);
  function pick(name){
    var dot=dots.filter(function(d){return d.dataset.part===name;})[0];
    items.forEach(function(i){ var on=i.dataset.part===name; i.classList.toggle('on',on); $('button',i).setAttribute('aria-expanded',on); });
    dots.forEach(function(d){ d.classList.toggle('on',d===dot); });
    ex.classList.toggle('lift',name==='lid'); ex.classList.toggle('open',name==='pot'); exSparks(name==='pot');
    stage.style.transformOrigin=dot.style.left+' '+dot.style.top;
    stage.style.setProperty('--z',dot.dataset.zoom);
  }
  items.forEach(function(i){ $('button',i).addEventListener('click',function(){ pick(i.dataset.part); }); });
  dots.forEach(function(d){ d.hidden=false; d.addEventListener('click',function(){ pick(d.dataset.part); }); });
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
  var spy=new IntersectionObserver(function(es){ es.forEach(function(e){
    links.forEach(function(a){ if(a.getAttribute('href')==='#'+e.target.id) a.classList.toggle('here',e.isIntersecting); });
  }); },{rootMargin:'-45% 0px -54% 0px'});
  links.forEach(function(a){ var s=$(a.getAttribute('href')); if(s) spy.observe(s); });

  // Sections below the first screen ease in once.
  if(calm) return;
  var show=new IntersectionObserver(function(es){ es.forEach(function(e){ if(e.isIntersecting){ e.target.classList.add('in'); show.unobserve(e.target); } }); },{rootMargin:'0px 0px -8% 0px'});
  $$('.pillars .wrap>div,.only .wrap>div,.see .wrap>div,.finder .wrap>div,.faq .wrap>div,.range h2,.card,.line-up img,.deal>div,.quote .wrap>*').forEach(function(e){
    if(e.getBoundingClientRect().top<innerHeight) return;
    e.style.setProperty('--d',[].indexOf.call(e.parentNode.children,e)%6*70+'ms'); e.classList.add('rv'); show.observe(e);
  });
})();
