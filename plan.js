// "Plan your tandoor night": guests, dishes and a dinner time in, a timeline and a shopping list out.
// Every time, amount and temperature below comes from our own cookbook (cookbook/en/). Change a recipe there, change it here.
(function(){
  var box=document.getElementById('plan'); if(!box) return;
  var id=function(x){return document.getElementById(x);};
  // Tikka marinade, one batch. Unit '' means pieces, 'fin' means a little to finish (the cookbook gives no amount).
  var MAR=[['Thick Greek yogurt',1,'cup','d'],['Ginger-garlic paste',2,'tbsp','s'],['Kashmiri chili powder',2,'tsp','s'],['Garam masala',1,'tsp','s'],['Ground cumin',1,'tsp','s'],['Kasuri methi (dried fenugreek)',1,'tsp','s'],['Lemons',1,'','p'],['Neutral oil',2,'tbsp','g'],['Salt',1.5,'tsp','g']];
  var ROTI=[['Wholewheat atta flour',2,'cup','g'],['Salt',.5,'tsp','g']];
  var NAAN=[['All-purpose flour',3,'cup','g'],['Baking powder',1,'tsp','g'],['Baking soda',.25,'tsp','g'],['Sugar',1,'tsp','g'],['Salt',1,'tsp','g'],['Plain yogurt',.5,'cup','d'],['Milk',.5,'cup','d'],['Neutral oil',2,'tbsp','g']];
  // k: bread, fire (skewers) or side. makes / serves per batch. lead: minutes of marinating, resting or chilling. prep, cook: minutes.
  var D={
    naan:{n:'Butter naan',k:'bread',makes:8,lead:120,prep:20,cook:3,wait:'rest the naan dough',i:NAAN.concat([['Butter',0,'fin','d']])},
    garlic:{n:'Garlic naan',k:'bread',makes:8,lead:120,prep:20,cook:3,wait:'rest the naan dough',i:NAAN.concat([['Butter',0,'fin','d'],['Garlic cloves',6,'','p'],['Cilantro',2,'tbsp','p']])},
    roti:{n:'Tandoori roti',k:'bread',makes:8,lead:20,prep:10,cook:2,wait:'rest the roti dough',i:ROTI.concat([['Ghee',0,'fin','d']])},
    aloo:{n:'Aloo paratha',k:'bread',makes:6,lead:20,prep:30,cook:4,wait:'rest the dough',i:ROTI.concat([['Potatoes',3,'','p'],['Green chilies',1,'','p'],['Cilantro',2,'tbsp','p'],['Ajwain (carom seeds)',.5,'tsp','s'],['Garam masala',.5,'tsp','s'],['Amchur (dry mango powder)',.5,'tsp','s'],['Butter',0,'fin','d']])},
    lachha:{n:'Lachha paratha',k:'bread',makes:6,lead:20,prep:30,cook:4,wait:'rest the dough',i:ROTI.concat([['Ghee',4,'tbsp','d']])},
    tikka:{n:'Chicken tikka',k:'fire',serves:4,lead:120,prep:20,cook:14,safe:'165°F',meat:'chicken',i:MAR.concat([['Boneless chicken thighs',1.5,'lb','m'],['Bell peppers',1,'','p'],['Onions',1,'','p'],['Butter',0,'fin','d']])},
    tandoori:{n:'Tandoori chicken',k:'fire',serves:4,lead:240,prep:35,cook:25,safe:'165°F',meat:'chicken',i:MAR.concat([['Bone-in chicken legs and thighs',2,'lb','m'],['Lemons',1,'','p'],['Butter',0,'fin','d']])},
    seekh:{n:'Seekh kebab',k:'fire',serves:4,lead:30,prep:20,cook:12,safe:'160°F for lamb, 165°F for chicken',wait:'chill the mince',i:[['Ground lamb or chicken',1,'lb','m'],['Onions',1,'','p'],['Ginger-garlic paste',1,'tbsp','s'],['Green chilies',2,'','p'],['Cilantro',2,'tbsp','p'],['Mint',1,'tbsp','p'],['Garam masala',1,'tsp','s'],['Ground cumin',1,'tsp','s'],['Kashmiri chili powder',1,'tsp','s'],['Besan (gram flour)',1,'tbsp','g'],['Salt',1,'tsp','g']]},
    wings:{n:'Tandoori wings',k:'fire',serves:4,lead:120,prep:15,cook:20,safe:'165°F',meat:'chicken',i:MAR.concat([['Chicken wings, split',2,'lb','m']])},
    fish:{n:'Amritsari fish tikka',k:'fire',serves:4,lead:30,prep:20,cook:10,safe:'145°F',max:1,i:half(MAR).concat([['Firm fish (halibut, mahi-mahi or salmon)',1.5,'lb','m'],['Lemons',1,'','p'],['Ajwain (carom seeds)',1,'tsp','s'],['Besan (gram flour)',1,'tbsp','g']])},
    paneer:{n:'Paneer tikka',k:'fire',serves:4,lead:60,prep:20,cook:8,i:MAR.concat([['Paneer',14,'oz','d'],['Besan (gram flour)',1,'tbsp','g'],['Bell peppers',1,'','p'],['Red onions',1,'','p'],['Chaat masala',0,'fin','s']])},
    gobhi:{n:'Tandoori gobhi',k:'fire',serves:4,lead:30,prep:20,cook:12,i:MAR.concat([['Cauliflowers',1,'','p'],['Butter',0,'fin','d']])},
    bhutta:{n:'Bhutta (corn)',k:'fire',serves:4,lead:0,prep:5,cook:8,i:[['Ears of corn',4,'','p'],['Lemons',1,'','p'],['Red chili powder',0,'fin','s']]},
    chutney:{n:'Mint chutney',k:'side',serves:8,prep:5,i:[['Cilantro',1,'cup','p'],['Mint',.5,'cup','p'],['Green chilies',2,'','p'],['Fresh ginger, small piece',1,'','p'],['Lemons',1,'','p'],['Salt',.5,'tsp','g']]},
    raita:{n:'Raita',k:'side',serves:4,prep:5,i:[['Plain yogurt',2,'cup','d'],['Cucumbers',1,'','p'],['Ground cumin',.5,'tsp','s'],['Mint',0,'fin','p']]},
    pyaz:{n:'Lachha pyaz (onion salad)',k:'side',serves:4,prep:15,i:[['Red onions',2,'','p'],['Lemons',1,'','p'],['Chaat masala',.5,'tsp','s'],['Red chili powder',.25,'tsp','s'],['Cilantro',0,'fin','p']]}
  };
  function half(a){ return a.map(function(x){ return [x[0],x[1]/2,x[2],x[3]]; }); }
  var GROUPS=[['bread','On the wall'],['fire','On the skewers'],['side','On the side']];
  var AISLES=[['m','Meat and fish'],['p','Fruit and veg'],['d','Dairy'],['g','Flour, oil and basics'],['s','Spices']];
  var LIGHT=20, HEAT=60;       // chimney starter, then the clay soaks up heat (cookbook: 15 to 20, then 45 to 60)
  var MIN=60000;

  var pad=function(n){return (n<10?'0':'')+n;}, ymd=function(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());};
  function nextSaturday(){ var d=new Date(); d.setDate(d.getDate()+((6-d.getDay()+7)%7||7)); return ymd(d); }
  var S={g:6,day:nextSaturday(),t:'18:30',d:['naan','tikka','paneer','chutney']}, shared=read(location.hash);
  // A shared plan travels in the link itself; nothing is stored or sent to us.
  function read(h){
    var m=/^#plan=(\d{1,2})_(\d{4}-\d\d-\d\d)_(\d{4})_([a-z-]+)$/.exec(h); if(!m) return false;
    var d=m[4].split('-').filter(function(x,i,a){ return D.hasOwnProperty(x) && a.indexOf(x)===i; }), t=m[3].slice(0,2)+':'+m[3].slice(2), when=new Date(m[2]+'T'+t);
    if(!d.length || isNaN(when)) return false;
    S={g:Math.max(2,Math.min(30,+m[1])),day:m[2],t:t,d:d}; return true;
  }
  function link(){ return location.origin+location.pathname+'#plan='+S.g+'_'+S.day+'_'+S.t.replace(':','')+'_'+S.d.join('-'); }

  function el(tag,cls,text){ var e=document.createElement(tag); if(cls) e.className=cls; if(text!=null) e.textContent=text; return e; }
  function clock(d){ return d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}); }
  function dayName(d){ return d.toLocaleDateString('en-US',{weekday:'long'}); }
  function list(a){ return a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a[a.length-1]; }
  function up(n){ return Math.max(.5,Math.ceil(n*2-.001)/2); }
  function low(n){ return n.replace(/ \(.*\)/,'').replace(/^[A-Z](?=[a-z])/,function(c){return c==='A'&&/^Amritsari/.test(n)?c:c.toLowerCase();}); }

  // How many batches of each dish. Two breads a head; skewers shared out, with a quarter extra when there is a choice.
  function work(){
    var by={bread:[],fire:[],side:[]}, out=[]; S.d.forEach(function(x){ by[D[x].k].push(x); });
    var fire=by.fire.length?S.g*(by.fire.length>1?1.25:1)/by.fire.length:0, bread=by.bread.length?S.g*2/by.bread.length:0;
    S.d.forEach(function(x){ var r=D[x]; out.push({x:x,r:r,b:up(r.k==='bread'?bread/r.makes:r.k==='fire'?fire/r.serves:S.g/r.serves)}); });
    return out;
  }
  function timeline(w){
    var eat=new Date(S.day+'T'+S.t).getTime(), ev=[], add=function(t,h,p,main){ ev.push({t:t===eat?t:Math.floor(t/(5*MIN))*5*MIN,h:h,p:p||'',main:main}); };
    var fire=w.filter(function(o){return o.r.k==='fire';}).sort(function(a,b){return b.r.cook-a.r.cook;}), bread=w.filter(function(o){return o.r.k==='bread';}), side=w.filter(function(o){return o.r.k==='side';});
    // Skewers one dish after another, one round per batch; first breads ten minutes before you eat.
    var t=eat-(bread.length?10:5)*MIN, total=fire.reduce(function(n,o){ o.rounds=Math.ceil(o.b); o.slot=Math.ceil((o.r.cook+2)/5)*5; return n+o.slot*o.rounds; },0), start=t-total*MIN, hot=start, at=start;
    fire.forEach(function(o){ o.at=at; at+=o.slot*o.rounds*MIN; });
    add(hot-(LIGHT+HEAT)*MIN,'Light the charcoal','Lump charcoal in a chimney starter, never lighter fluid. Outside, at least 10 feet from anything that can burn.',1);
    add(hot-HEAT*MIN,'Tip in the coals, let the clay heat','Bottom door open. The clay needs 45 to 60 minutes to soak up the heat, so don’t rush it.');
    fire.forEach(function(o){
      var r=o.r, name=low(r.n);
      add(o.at-(r.lead+r.prep)*MIN,r.lead?(r.wait==='chill the mince'?'Mix the '+name+' and chill it':'Marinate the '+name):'Get the '+name+' ready',
        r.lead?'About '+r.prep+' minutes of work, then '+(r.lead>=60?r.lead/60+(r.lead===60?' hour':' hours'):r.lead+' minutes')+' in the fridge.'+(r.max?' Not longer: the lemon starts to cook the fish.':r.lead>=120?' Overnight is even better.':''):'');
      add(o.at,'Lower in the '+name,'About '+r.cook+' minutes'+(o.rounds>1?' a round, '+o.rounds+' rounds':'')+', turning once or twice.'+(r.safe?' Done at '+r.safe+' in the thickest part.':''));
    });
    var dough={}; bread.forEach(function(o){ var key=o.r.wait+(o.x==='naan'||o.x==='garlic'?'n':'r'); (dough[key]=dough[key]||[]).push(o); });
    Object.keys(dough).forEach(function(k){ var a=dough[k], lead=Math.max.apply(0,a.map(function(o){return o.r.lead;})), prep=Math.max.apply(0,a.map(function(o){return o.r.prep;}));
      add(eat-(10+lead+prep)*MIN,'Make the dough','For the '+list(a.map(function(o){return low(o.r.n);}))+'. About '+prep+' minutes, then '+(lead>=60?lead/60+' hours':lead+' minutes')+' to rest.'); });
    if(side.length) add(Math.min(eat-50*MIN,hot-15*MIN),'Make the '+list(side.map(function(o){return low(o.r.n);})),'Cover and keep in the fridge until you eat.');
    if(bread.length) add(eat-10*MIN,'Slap on the first '+(bread.length>1?'breads':low(bread[0].r.n)),'Wet the back, press it on the wall, peel it when it blisters. '+(bread[0].r.cook>3?'3 to 4':'2 to 3')+' minutes each. Add a handful of charcoal every 20 to 30 minutes.');
    add(eat,'Eat',bread.length?'Keep the bread coming while everyone sits down.':'Butter, lemon, done.',1);
    ev.sort(function(a,b){return a.t-b.t;}); return ev;
  }
  var FR={25:'¼',33:'⅓',5:'½',50:'½',67:'⅔',75:'¾'};
  function num(n){ var w=Math.floor(n+.001), f=Math.round((n-w)*4)/4; if(f===1){w++;f=0;} return (w||'')+(f?FR[f*100]:'')||'¼'; }
  function amount(q,u){
    if(u==='fin') return 'to finish';
    if(u==='') return String(Math.ceil(q-.001));
    if(u==='lb') return num(Math.ceil(q*4-.001)/4)+' lb'; if(u==='oz') return q>=32?num(Math.ceil(q/4)/4)+' lb':Math.ceil(q)+' oz';
    if(u==='tsp'){ if(q>=3){ q/=3; u='tbsp'; } else return num(q)+' tsp'; }
    if(u==='tbsp'){ if(q>=8){ q/=16; u='cup'; } else return num(q)+' tbsp'; }
    return num(q)+(q>1.1?' cups':' cup');
  }
  function shopping(w){
    var all={}, TO={tsp:1,tbsp:3,cup:48};
    w.forEach(function(o){ o.r.i.forEach(function(x){ var k=x[0], v=TO[x[2]], e=all[k]=all[k]||{n:k,q:0,u:'fin',a:x[3]}; if(x[2]==='fin') return; e.u=v?'tsp':x[2]; e.q+=x[1]*(v||1)*o.b; }); });
    return AISLES.map(function(a){ return [a[1],Object.keys(all).map(function(k){return all[k];}).filter(function(e){return e.a===a[0];}).map(function(e){ var c=e.u==='tsp'&&e.q>=24; return [e.n,amount(c?e.q/48:e.q,c?'cup':e.u)]; })]; }).filter(function(a){return a[1].length;});
  }

  // The form
  var chips=id('p_dishes');
  GROUPS.forEach(function(g){
    var f=el('fieldset'), l=el('legend','',g[1]), row=el('div','chips'); f.appendChild(l);
    Object.keys(D).forEach(function(x){ if(D[x].k!==g[0]) return;
      var b=el('button','chip',D[x].n); b.type='button'; b.dataset.d=x;
      b.addEventListener('click',function(){ var i=S.d.indexOf(x); if(i>-1) S.d.splice(i,1); else S.d.push(x); show(); }); row.appendChild(b); });
    f.appendChild(row); chips.appendChild(f);
  });
  id('p_less').addEventListener('click',function(){ S.g=Math.max(2,S.g-1); show(); });
  id('p_more').addEventListener('click',function(){ S.g=Math.min(30,S.g+1); show(); });
  id('p_day').addEventListener('change',function(){ if(this.value){ S.day=this.value; show(); } });
  id('p_time').addEventListener('change',function(){ if(this.value){ S.t=this.value; show(); } });

  var lines=[], ticked={};
  function show(){
    id('p_guests').textContent=S.g; id('p_day').value=S.day; id('p_time').value=S.t;
    [].forEach.call(chips.querySelectorAll('.chip'),function(b){ b.setAttribute('aria-pressed',S.d.indexOf(b.dataset.d)>-1); });
    var ok=S.d.some(function(x){return D[x].k!=='side';}); id('p_out').hidden=!ok; id('p_none').hidden=ok; if(!ok) return;
    var w=work(), ev=lines=timeline(w), eat=new Date(S.day+'T'+S.t), ol=id('p_steps'), now=Date.now(), tip=id('p_tip');
    id('p_head').textContent=dayName(eat)+', '+S.g+' people, dinner at '+clock(eat);
    id('p_shopn').textContent=shopping(w).reduce(function(n,a){return n+a[1].length;},3)+' things, by aisle';
    id('p_count').textContent=list(w.filter(function(o){return o.r.k==='bread';}).map(function(o){ return Math.round(o.b*o.r.makes)+' '+low(o.r.n); }).concat(w.filter(function(o){return o.r.k==='fire';}).map(function(o){ return low(o.r.n)+' for '+Math.round(o.b*o.r.serves); })))+'.';
    ol.textContent='';
    ev.forEach(function(e){
      var d=new Date(e.t), li=el('li',e.main?'main':''), tm=el('time','',clock(d)), b=el('div'); tm.dateTime=ymd(d)+'T'+pad(d.getHours())+':'+pad(d.getMinutes());
      if(ymd(d)!==S.day) tm.appendChild(el('small','',dayName(d)));
      b.appendChild(el('strong','',e.h)); if(e.p) b.appendChild(el('p','',e.p)); li.appendChild(tm); li.appendChild(b); ol.appendChild(li);
    });
    // Too late to start? Say which dish is slow, and offer the earliest dinner time that works.
    tip.hidden=true; tip.textContent='';
    if(ev[0].t<now){
      if(eat.getTime()<now-6*3600000) tip.appendChild(el('span','','That dinner has been and gone. Pick a new day.'));
      else{
        var need=new Date(Math.ceil((now+(eat.getTime()-ev[0].t))/(15*MIN))*15*MIN);
        // Nobody wants dinner at 6 AM: keep the hour they chose and move to the next day that works.
        if(need.getHours()<11||need.getHours()>21){ var keep=new Date(eat.getTime()); while(keep<need) keep.setDate(keep.getDate()+1); need=keep; }
        var slow=w.slice().sort(function(a,b){return (b.r.lead||0)-(a.r.lead||0);})[0], b=el('button','','Move dinner to '+clock(need)+(ymd(need)!==S.day?' '+dayName(need):''));
        tip.appendChild(el('span','','That’s tight. You’d have needed to start at '+clock(new Date(ev[0].t))+'. '+(slow.r.lead>60?'The slow part is the '+low(slow.r.n)+'.':''))); b.type='button';
        b.addEventListener('click',function(){ S.day=ymd(need); S.t=pad(need.getHours())+':'+pad(need.getMinutes()); show(); }); tip.appendChild(b);
      }
      tip.hidden=false;
    }
    var sh=id('p_shop'); sh.textContent='';
    shopping(w).concat([['For the fire',[['Lump charcoal',''],['Natural fire-starter cubes or newspaper',''],['Instant-read thermometer','']]]]).forEach(function(a){
      var d=el('div'), ul=el('ul'); d.appendChild(el('h4','',a[0]));
      a[1].forEach(function(x){ var li=el('li'), lab=el('label'), c=el('input'); c.type='checkbox'; c.checked=!!ticked[x[0]]; c.addEventListener('change',function(){ ticked[x[0]]=c.checked; }); lab.appendChild(c); lab.appendChild(el('span','',x[0])); if(x[1]) lab.appendChild(el('b','',x[1])); li.appendChild(lab); ul.appendChild(li); });
      d.appendChild(ul); sh.appendChild(d);
    });
    var rec=id('p_recipes'); rec.textContent='';
    S.d.forEach(function(x){ var a=el('a','',D[x].n); a.href='/cookbook/en/#'+x; rec.appendChild(a); });
  }

  // Share, calendar, print
  var note=id('p_note'), timer; function tell(t){ note.textContent=t; clearTimeout(timer); timer=setTimeout(function(){ note.textContent=''; },5000); }
  id('p_share').addEventListener('click',function(){
    var u=link(), eat=new Date(S.day+'T'+S.t), txt='Tandoor night, '+dayName(eat)+' at '+clock(eat)+': '+list(S.d.map(function(x){return low(D[x].n);}))+'.';
    if(navigator.share && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) navigator.share({title:'Tandoor night',text:txt,url:u}).catch(function(){});
    else if(navigator.clipboard) navigator.clipboard.writeText(txt+' '+u).then(function(){ tell('Copied. Paste it to your guests.'); },function(){ prompt2(u); }); else prompt2(u);
  });
  function prompt2(u){ note.textContent=u; }
  id('p_cal').addEventListener('click',function(){
    var z=function(t){ return new Date(t).toISOString().replace(/[-:]|\.\d{3}/g,''); }, esc=function(t){ return t.replace(/([,;\\])/g,'\\$1').replace(/\n/g,'\\n'); }, eat=new Date(S.day+'T'+S.t).getTime();
    var out=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Gogi & Co.//Tandoor night//EN'];
    lines.forEach(function(e,i){ if(e.t===eat) return; out.push('BEGIN:VEVENT','UID:'+e.t+'-'+i+'@gogiandco.com','DTSTAMP:'+z(Date.now()),'DTSTART:'+z(e.t),'DTEND:'+z(e.t+15*MIN),'SUMMARY:'+esc(e.h),'DESCRIPTION:'+esc(e.p),'BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+esc(e.h),'TRIGGER:PT0M','END:VALARM','END:VEVENT'); });
    out.push('BEGIN:VEVENT','UID:'+eat+'-eat@gogiandco.com','DTSTAMP:'+z(Date.now()),'DTSTART:'+z(eat),'DTEND:'+z(eat+120*MIN),'SUMMARY:Tandoor night','DESCRIPTION:'+esc(link()),'END:VEVENT','END:VCALENDAR');
    var a=el('a'); a.href=URL.createObjectURL(new Blob([out.join('\r\n')],{type:'text/calendar'})); a.download='tandoor-night.ics'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(a.href); },4000);
    tell('Every step is in the file, each with a reminder.');
  });
  id('p_print').addEventListener('click',function(){ document.documentElement.classList.add('print-plan'); var l=box.querySelector('.list'), was=l.open; l.open=true; window.print(); l.open=was; setTimeout(function(){ document.documentElement.classList.remove('print-plan'); },500); });

  box.hidden=false; show();
  if(shared) addEventListener('load',function(){ box.scrollIntoView(); });
  addEventListener('hashchange',function(){ if(read(location.hash)){ show(); box.scrollIntoView(); } });
  window.GOGI_PLAN={work:work,timeline:timeline,shopping:shopping,state:function(){return S;},dishes:D};
})();
