// "See it in your backyard": a 3D tandoor to turn around, and AR on phones that support it.
// Google's model-viewer (Apache 2.0, model-viewer.LICENSE.txt) is hosted here and loads only when this section comes near the screen.
// tandoor.glb is drawn in real-world metres. Its size and details are approximate until a finished unit is measured.
(function(){
  var stage=document.getElementById('model'), btn=document.getElementById('arbtn'), note=document.getElementById('arnote'), qr=document.getElementById('qr'), started=false;
  function start(){
    if(started) return; started=true;
    import('/model-viewer.min.js').then(function(){
      var m=document.createElement('model-viewer'), a={src:'/tandoor.glb',alt:'3D model of the round steel home tandoor oven','camera-controls':'','touch-action':'pan-y','disable-zoom':'',
        'camera-orbit':'25deg 72deg 1.45m',ar:'','ar-modes':'webxr scene-viewer quick-look','ar-scale':'fixed','environment-image':'neutral','shadow-intensity':'1',exposure:'1.15','interaction-prompt':'none'};
      if(!matchMedia('(prefers-reduced-motion:reduce)').matches){ a['auto-rotate']=''; a['auto-rotate-delay']='0'; a['rotation-per-second']='14deg'; }
      Object.keys(a).forEach(function(k){ m.setAttribute(k,a[k]); });
      var own=document.createElement('span'); own.slot='ar-button'; m.appendChild(own); // hides the built-in AR icon; ours is #arbtn
      m.addEventListener('load',function(){
        stage.classList.add('ready');
        if(m.canActivateAR){ btn.hidden=false; btn.onclick=function(){ m.activateAR(); }; }
        else if(matchMedia('(pointer:fine)').matches) qr.hidden=false;
        else { note.textContent='This phone’s browser can’t place it in your yard, but you can still turn it around here.'; note.hidden=false; }
      });
      m.addEventListener('ar-status',function(e){ if(e.detail.status==='failed'){ note.textContent='Your phone couldn’t open the camera view. You can still turn it around here.'; note.hidden=false; } });
      stage.appendChild(m);
    }).catch(function(){ started=false; });
  }
  if(!('IntersectionObserver' in window)) return;
  var o=new IntersectionObserver(function(e){ if(e[0].isIntersecting){ o.disconnect(); start(); } },{rootMargin:'200px'}); o.observe(stage);
})();
