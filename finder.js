// "Find your tandoor": a few taps, a recommendation, then an optional contact form.
// The form posts to the "Gogi & Co. pricing requests" Google Form; its message starts with "TANDOOR FINDER".
// If the visitor goes on to pre-order, their answers are added to the end of the cart's message.
(function(){
  var box=document.getElementById('finder'), form=document.getElementById('finderform'), step=document.getElementById('fstep'), result=document.getElementById('fresult');
  var id=function(x){return document.getElementById(x);};
  var WHEN=['when','When would you like it?',['As soon as possible','This spring or summer','Later, just looking']];
  var COOK=['cook','What do you want to cook?',['Naan and roti','Kebabs and tikka','Paneer and vegetables','Steaks and barbecue'],true];
  var WHO=['who','Who is it for?',['My home','Catering or events','A restaurant','I need a new clay pot']];
  var PATHS={
    'My home':[['look','Which one catches your eye?',['Stainless steel','Hammered copper','Something smaller']],COOK,WHEN],
    'Catering or events':[['count','How many tandoors do you need?',['1 or 2','3 to 5','6 or more']],COOK,WHEN],
    'A restaurant':[['fuel','What would you like to cook on?',['Charcoal','Gas','Not sure yet']],WHEN],
    'I need a new clay pot':[['size','What size is your tandoor?',['Small','Standard','Full size','Not sure']],WHEN]
  };
  var RESULTS={
    home:{img:'home.webp',alt:'Round stainless steel home tandoor',title:'The home tandoor',product:'Home round tandoor',
      text:'Round stainless steel with a real clay pot inside, sized for the backyard and on wheels. For outdoor charcoal use.',cta:['#join','Pre-order now'],
      ask:'Got a question first? Leave your details and we’ll email you back.'},
    small:{img:'home.webp',alt:'Round stainless steel home tandoor',title:'A smaller home tandoor',product:'Home round tandoor',
      text:'It’s coming soon and not on sale yet. If you’d rather not wait, today’s home tandoor is open for pre-order.',cta:['#join','See today’s tandoor'],
      ask:'Leave your details and we’ll email you if the smaller one goes on sale.'},
    copper:{img:'copper-detail.webp',alt:'Hammered copper tandoor with steel bands, close up',title:'The copper edition',product:'Copper tandoor',
      text:'Our showpiece: hammered copper outside with steel bands, a clay pot inside, made to order.',ask:'Leave your details and we’ll email you pricing.'},
    square:{img:'square.webp',alt:'Large square stainless steel commercial tandoor on castors',title:'The commercial tandoor',product:'Commercial square tandoor',
      text:'Big, square and stainless steel, on heavy castors, for outdoor catering and events. Not yet NSF certified, so check with your health and fire departments before you buy.',ask:'Leave your details and we’ll email you pricing.'},
    resto:{img:'square.webp',alt:'Large square stainless steel commercial tandoor on castors',title:'Talk to us first',product:'Commercial square tandoor',
      text:'Our tandoors aren’t NSF certified or gas listed yet, so we don’t offer them for restaurant kitchens today. We’re looking into certification, but can’t promise when or whether it will come.',ask:'Leave your details and we’ll tell you if a certified one becomes available.'},
    pot:{img:'liner.webp',alt:'Clay tandoor pot',title:'A replacement clay pot',product:'Clay pot / liner',
      text:'We supply clay pots in small, standard and full sizes. Measure the inside of your tandoor if you can, and we’ll help you match it.',ask:'Leave your details and we’ll email you pricing.'}
  };
  var answers={}, at=0, steps=[WHO];

  function el(tag,cls,text){ var e=document.createElement(tag); if(cls) e.className=cls; if(text) e.textContent=text; return e; }
  function summary(){ return steps.map(function(s){ return s[0]+': '+[].concat(answers[s[0]]||'-').join(', '); }).join(' | '); }
  function choose(){
    if(answers.who==='A restaurant') return 'resto';
    if(answers.who==='Catering or events') return 'square';
    if(answers.who==='I need a new clay pot') return 'pot';
    return {'Hammered copper':'copper','Something smaller':'small'}[answers.look]||'home';
  }
  function next(){ at++; if(at<steps.length) ask(true); else show(); }
  function ask(focus){
    var s=steps[at], many=s[3], total=answers.who?steps.length:4;
    result.hidden=true; step.hidden=false; step.textContent='';
    var bar=el('div','fbar'), fill=el('span'); fill.style.width=(at+1)/total*100+'%'; bar.appendChild(fill);
    var head=el('h3','',s[1]); head.tabIndex=-1;
    var opts=el('div','fopts'); opts.setAttribute('role','group'); opts.setAttribute('aria-label',s[1]);
    s[2].forEach(function(o){
      var b=el('button','fopt',o), picked=[].concat(answers[s[0]]||[]); b.type='button'; b.setAttribute('aria-pressed',picked.indexOf(o)>-1);
      b.addEventListener('click',function(){
        if(many){ b.setAttribute('aria-pressed',b.getAttribute('aria-pressed')!=='true'); return; }
        if(s===WHO && answers.who!==o){ answers={}; steps=[WHO].concat(PATHS[o]); }
        answers[s[0]]=o; next();
      });
      opts.appendChild(b);
    });
    var foot=el('div','ffoot');
    if(at){ var back=el('button','fback','Back'); back.type='button'; back.addEventListener('click',function(){ at--; ask(true); }); foot.appendChild(back); }
    if(many){ var go=el('button','','Next'); go.type='button'; go.addEventListener('click',function(){
      answers[s[0]]=[].slice.call(opts.querySelectorAll('[aria-pressed=true]')).map(function(b){return b.textContent;}); next(); }); foot.appendChild(go); }
    [bar,el('p','fcount',(at+1)+' of '+total+(many?' · pick as many as you like':'')),head,opts,foot].forEach(function(e){ step.appendChild(e); });
    if(focus) head.focus({preventScroll:true});
  }
  function show(){
    var r=RESULTS[choose()], a=id('fcta');
    step.hidden=true; result.hidden=false;
    id('fimg').src=r.img; id('fimg').alt=r.alt; id('ftitle').textContent=r.title; id('ftext').textContent=r.text; id('fask').textContent=r.ask;
    a.hidden=!r.cta; if(r.cta){ a.href=r.cta[0]; a.textContent=r.cta[1]; }
    id('fwhole').hidden=answers.count!=='6 or more';
    id('f_product').value=r.product; id('ftitle').focus({preventScroll:true});
    if(box.getBoundingClientRect().top<0) box.scrollIntoView();
  }
  id('fagain').addEventListener('click',function(){ answers={}; steps=[WHO]; at=0; ask(true); });

  form.addEventListener('submit',function(e){
    if(e.defaultPrevented) return;
    var heard=id('f_heard').value;
    if(/^\s*[a-z]\d[a-z]/i.test(form.elements['entry.498541994'].value)) id('f_country').value='Canada'; // Canadian postal code
    // The lead sweep matches 'TANDOOR FINDER |' and 'news and offers by email: YES' word for word.
    id('f_msg').value='TANDOOR FINDER | '+summary()+(heard?' | heard from: '+heard:'')+' | news and offers by email: '+(id('f_news').checked?'YES':'no');
    setTimeout(function(){ form.style.display='none'; id('fask').hidden=true; id('fthanks').style.display='block'; },400);
  });
  // Runs after the cart's own submit handler, which writes the start of this message.
  id('cart').addEventListener('submit',function(){ if(answers.who) id('c_msg').value+=' | FINDER '+summary(); });

  box.hidden=false; [].forEach.call(document.querySelectorAll('.tofinder'),function(a){ a.hidden=false; });
  ask(false);
  if(location.hash==='#finder') box.scrollIntoView();
})();
