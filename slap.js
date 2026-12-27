// "Slap a naan": a small game on a real photo of a clay wall. One photo of a baked naan was split into raw dough,
// baked bread and a noise map (film/naan-stages.webp); a WebGL shader browns it spot by spot, then burns it.
// No WebGL, or a picture that fails to load: the section stays hidden.
(function(){
  var box=document.getElementById('slap'); if(!box) return;
  var $=function(s){return box.querySelector(s);}, cv=$('canvas'), say=$('.slap-say'), tray=$('.tray'), left=$('.left'), end=$('.slap-end'), spotBtns=[].slice.call(box.querySelectorAll('.spot'));
  var gl; try{ gl=cv.getContext('webgl',{alpha:false,antialias:false}); }catch(e){}
  if(!gl) return;
  box.hidden=false;

  var TOTAL=6, DONE=1, BURNT=1.5;                      // cook level: 1 to 1.5 is perfect
  var SPOTS=[{x:.52,y:.375,r:-.06,s:.40},{x:.285,y:.665,r:.16,s:.40},{x:.70,y:.68,r:-.22,s:.40}];  // on the wall photo, 0 to 1
  var naans=[null,null,null], used=0, results=[], playing=false, seen=false, raf=0, last=0, clock=0, ready=false;

  var VS='attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;v.y=1.-v.y;gl_Position=vec4(p,0,1);}';
  var FS=[
    'precision highp float;varying vec2 v;uniform sampler2D wall,at;uniform vec2 view,off;uniform float T,smoke;uniform vec4 P[3];uniform vec4 Q[3];',
    'const float AR=1.1605,NA=1.4728;',                 // wall photo and naan cell, width / height
    'vec3 cell(vec2 u,float x,float y){u=clamp(u,.004,.996);return texture2D(at,(u+vec2(x,y))*.5).rgb;}',
    'float n2(vec2 u){return cell(abs(fract(u*.5)*2.-1.),0.,1.).b;}',
    // P: x, y, scale, turn. Q: cook level, slap (1 to 0), on, seed
    'vec3 naan(vec3 c,vec2 w,vec4 p,vec4 q){',
    '  if(q.z<.5)return c;vec2 d=(w-p.xy)*vec2(AR,1.);float cs=cos(p.w),sn=sin(p.w);d=vec2(cs*d.x+sn*d.y,-sn*d.x+cs*d.y);',
    '  float t=q.x,puff=smoothstep(.12,.85,t);float s=p.z*(1.+q.y*.75)*(1.+.07*puff+.012*puff*sin(T*2.2+q.w*9.));',
    '  vec2 u=d/vec2(s*AR,s*AR/NA)+.5;if(q.w>.5)u.x=1.-u.x;',
    '  vec2 su=u-vec2(.0,.035+.05*puff+.35*q.y);if(su.x>0.&&su.x<1.&&su.y>0.&&su.y<1.)c*=1.-.62*cell(su,1.,1.).r*(1.-.6*q.y);',
    '  if(u.x<0.||u.x>1.||u.y<0.||u.y>1.)return c;',
    '  vec3 m=cell(u,0.,1.);if(m.r<.01)return c;vec3 raw=cell(u,1.,0.),bake=cell(u,0.,0.);float edge=1.-smoothstep(.0,.42,cell(u,1.,1.).r-.55);',
    '  float dark=clamp((dot(raw,vec3(.333))-dot(bake,vec3(.333)))*1.6,0.,1.);',
    '  float when=.34+.42*m.b-.12*edge+.10*m.g;float k=smoothstep(when,when+.34,t);',
    '  float fold=smoothstep(.1,.8,t);vec3 col=mix(raw,bake,max(k,fold*(1.-smoothstep(.10,.30,dark))));',
    '  col*=mix(vec3(1.),vec3(1.0,.955,.86),smoothstep(.3,1.1,t));',
    '  float b=max(0.,t-1.18);float ch=smoothstep(.0,.42,b*1.15-(m.g*.28+m.b*.72)*.85+edge*.34+dark*.2);',
    '  col=mix(col,vec3(.36,.17,.06)*(.6+col*.6),clamp(ch*1.5,0.,1.)*.8);col=mix(col,vec3(.055,.042,.036)+col*.05,smoothstep(.35,1.,ch));',
    '  col*=vec3(.80,.77,.72);return mix(c,col,m.r);}',
    'void main(){vec2 w=off+v*view;w.x+=sin(w.y*34.+T*2.1)*.0007*(1.-w.y);w.y+=sin(w.x*28.-T*1.7)*.0006;',
    '  vec3 c=texture2D(wall,clamp(w,.001,.999)).rgb;vec2 e=(w-vec2(.49,.55))*vec2(1.,1.3);float in_=1.-smoothstep(.30,.56,length(e));',
    '  float fl=.86+.09*sin(T*7.3)+.05*sin(T*12.7+1.3)+.05*sin(T*3.1);',
    '  c=mix(c*.62,c*vec3(1.16,.80,.56),in_);',
    '  c=naan(c,w,P[0],Q[0]);c=naan(c,w,P[1],Q[1]);c=naan(c,w,P[2],Q[2]);',
    '  c+=vec3(1.,.36,.08)*c*in_*fl*.62*smoothstep(.15,1.05,w.y);c*=vec3(1.06,.98,.9);',
    '  if(smoke>.01){vec2 sm=w*vec2(1.3,1.)+vec2(sin(T*.4)*.05,T*.11);float a=n2(sm*.55)*n2(sm*1.1+.37);c=mix(c,vec3(.55,.50,.46),clamp((a-.12)*1.5,0.,.62)*smoke*(1.-w.y*.55));}',
    '  float vg=length((v-.5)*vec2(1.05,1.));c*=1.-.55*smoothstep(.36,.80,vg);gl_FragColor=vec4(c,1.);}'
  ].join('\n');
  function sh(t,s){ var o=gl.createShader(t); gl.shaderSource(o,s); gl.compileShader(o); if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; }
  var U={}, pr;
  try{
    pr=gl.createProgram(); gl.attachShader(pr,sh(gl.VERTEX_SHADER,VS)); gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,FS)); gl.linkProgram(pr);
    if(!gl.getProgramParameter(pr,gl.LINK_STATUS)) throw new Error('link');
  }catch(e){ box.hidden=true; return; }
  gl.useProgram(pr); gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  var loc=gl.getAttribLocation(pr,'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
  ['wall','at','view','off','T','smoke','P','Q'].forEach(function(n){ U[n]=gl.getUniformLocation(pr,n); });
  cv.addEventListener('webglcontextlost',function(){ box.hidden=true; });

  // The photo fills the frame like object-fit: cover.
  var WA=1.1605, view=[1,1], off=[0,0], smoke=0, loading=false;
  function size(){
    var r=Math.min(devicePixelRatio||1,1.75), w=cv.clientWidth, h=cv.clientHeight; if(!w) return;
    cv.width=Math.round(w*r); cv.height=Math.round(h*r); gl.viewport(0,0,cv.width,cv.height);
    var a=w/h; view=a>WA?[1,WA/a]:[a/WA,1]; off=[(1-view[0])*.5,(1-view[1])*.62];
    spotBtns.forEach(function(b,i){ var s=SPOTS[i]; b.style.left=(s.x-off[0])/view[0]*100+'%'; b.style.top=(s.y-off[1])/view[1]*100+'%'; b.style.width=s.s/view[0]*100+'%'; });
    draw();
  }
  function draw(){
    if(!ready) return;
    var P=[],Q=[]; SPOTS.forEach(function(s,i){ var n=naans[i]; P.push(s.x,s.y,s.s,s.r); Q.push(n?n.t:0,n?n.slap:0,n?1:0,n?n.seed:0); });
    gl.uniform2fv(U.view,view); gl.uniform2fv(U.off,off); gl.uniform1f(U.T,clock%600); gl.uniform1f(U.smoke,smoke); gl.uniform4fv(U.P,P); gl.uniform4fv(U.Q,Q);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  function tex(unit,url,name){ return new Promise(function(ok,no){
    var i=new Image(); i.onload=function(){
      gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D,gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,i);
      [[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR]].forEach(function(p){ gl.texParameteri(gl.TEXTURE_2D,p[0],p[1]); });
      gl.uniform1i(U[name],unit); ok();
    }; i.onerror=no; i.src=(window.GOGI_FILM||'film/')+url; }); }
  function load(){ if(loading) return; loading=true;
    Promise.all([tex(0,'clay-wall.webp','wall'),tex(1,'naan-stages.webp','at')]).then(function(){ ready=true; box.classList.add('ready'); size(); go(); }).catch(function(){ box.hidden=true; }); }

  function still(){ return !document.documentElement.classList.contains('move'); }
  function busy(){ return naans.some(Boolean); }
  function tick(now){
    raf=0; var d=Math.min((now-last)/1000,.05); last=now; clock+=still()?0:d;
    var burning=0;
    naans.forEach(function(n,i){ if(!n) return;
      n.slap=still()?0:Math.max(0,n.slap-d*5.5); var was=n.t; n.t+=d/n.secs;
      if(was<DONE && n.t>=DONE){ spotBtns[i].setAttribute('aria-label','Naan '+(i+1)+' is ready, peel it off'); spotBtns[i].classList.add('ripe'); tell('Blistered. Peel it off!'); }
      if(was<BURNT && n.t>=BURNT){ spotBtns[i].classList.remove('ripe'); spotBtns[i].setAttribute('aria-label','Naan '+(i+1)+' is burning, peel it off'); tell('Something’s burning.'); }
      if(n.t>BURNT) burning=Math.max(burning,Math.min(1,(n.t-BURNT)*1.6)); if(n.t>2.6) peel(i);
    });
    smoke+=(burning-smoke)*Math.min(1,d*1.6); if(still()) smoke=0;
    draw(); if(seen && document.visibilityState!=='hidden' && (busy()||!still())) raf=requestAnimationFrame(tick);
  }
  function go(){ if(!raf && ready && seen && document.visibilityState!=='hidden'){ last=performance.now(); raf=requestAnimationFrame(tick); } }
  function tell(t){ say.textContent=t; }
  function count(){ var n=TOTAL-used; left.textContent=n?n+(n===1?' dough left':' doughs left'):'Last ones on the wall'; }

  function slap(i){
    if(used>=TOTAL) return; if(!playing){ playing=true; box.classList.add('on'); }
    used++; naans[i]={t:0,slap:1,seed:Math.random(),secs:5.2+Math.random()*2.6};
    spotBtns[i].classList.add('busy'); spotBtns[i].setAttribute('aria-label','Peel off naan '+(i+1)); count();
    tell(used===1?'It’s stuck. Watch it puff, then tap again to peel.':used<TOTAL?'Stuck. Keep the others in sight.':'That’s your last dough.'); go();
  }
  // The tray keeps a picture of each naan exactly as it came off the wall.
  function snap(i){
    draw(); var c=document.createElement('canvas'), s=SPOTS[i], w=s.s*1.16/view[0]*cv.width, h=w/1.42, x=(s.x-off[0])/view[0]*cv.width-w/2, y=(s.y-off[1])/view[1]*cv.height-h/2;
    c.width=190; c.height=134; c.getContext('2d').drawImage(cv,x,y,w,h,0,0,190,134); return c;
  }
  function peel(i){
    var n=naans[i]; if(!n) return;
    var g=n.t<DONE*.82?'Pale':n.t<BURNT?'Perfect':'Burnt', li=document.createElement('li'); li.className=g.toLowerCase(); li.appendChild(snap(i)); li.appendChild(document.createTextNode(g)); tray.appendChild(li);
    naans[i]=null; results.push(g); spotBtns[i].className='spot'; spotBtns[i].setAttribute('aria-label','Slap a naan on spot '+(i+1));
    tell({Pale:'Too soon. That one’s still dough.',Perfect:'Perfect. Butter it.',Burnt:'We’ll call that one well done.'}[g]);
    if(results.length>=TOTAL) finish(); draw();
  }
  function finish(){
    var ok=results.filter(function(r){return r==='Perfect';}).length;
    $('.score').textContent=ok+' out of '+TOTAL+'.';
    $('.verdict').textContent=ok===TOTAL?'You’re on naan duty for life.':ok>=4?'Your guests are staying.':ok>=2?'Not bad for a first go.':'Everybody burns a few. Go again.';
    end.hidden=false; box.classList.add('over'); $('.score').focus({preventScroll:true});
  }
  function reset(){ naans=[null,null,null]; used=0; results=[]; tray.textContent=''; end.hidden=true; smoke=0; box.classList.remove('over','on'); playing=false; count(); tell('Tap the wall to slap one on.'); draw(); spotBtns[0].focus({preventScroll:true}); }

  spotBtns.forEach(function(b,i){ b.addEventListener('click',function(){ if(ready && end.hidden) naans[i]?peel(i):slap(i); }); });
  $('.again').addEventListener('click',reset);
  count(); addEventListener('resize',size);
  document.addEventListener('visibilitychange',go);
  if('IntersectionObserver' in window){
    new IntersectionObserver(function(e){ if(e[0].isIntersecting) load(); },{rootMargin:'900px 0px'}).observe(box);
    new IntersectionObserver(function(e){ seen=e[0].isIntersecting; go(); }).observe(cv);
  } else { seen=true; load(); }
  window.GOGI_SLAP={state:function(){ return {naans:naans,results:results,ready:ready}; }};
})();
