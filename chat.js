// "Chat with us" button. The first click shows the cookie note, the second ("Start chat") loads HubSpot
// (account 248437447),
// so the page sets no HubSpot cookies for anyone who doesn't open the chat.
// The chat's questions live in HubSpot: Service > Chatflows. Privacy wording: privacy.html > Cookies.
(function(){
  var SRC='https://js-na2.hs-scripts.com/248437447.js';
  var box=document.createElement('div');
  box.className='chatbox';
  box.innerHTML='<button type="button" class="chatbtn" aria-describedby="chatnote">Chat with us</button>'+
    '<p id="chatnote" class="chatnote" hidden>You\'ll chat with an automated assistant, not a person. Starting it sets HubSpot cookies. <a href="/privacy.html#cookies">Privacy</a></p>';
  document.body.appendChild(box);
  var btn=box.querySelector('button'), note=box.querySelector('p'), timer;

  function failed(){
    btn.disabled=false; btn.textContent='Start chat';
    note.innerHTML='Chat isn\'t available right now. Email <a href="mailto:order@gogiandco.com">order@gogiandco.com</a> and we\'ll reply.';
  }
  function openChat(){
    var tries=0;
    window.HubSpotConversations.widget.load({widgetOpen:true});
    // HubSpot's own chat bubble takes over once its window has loaded.
    timer=setInterval(function(){
      if(window.HubSpotConversations.widget.status().loaded){ clearInterval(timer); box.remove(); }
      else if(++tries>20){ clearInterval(timer); failed(); }
    },500);
  }
  btn.addEventListener('click',function(){
    if(note.hidden){ note.hidden=false; btn.textContent='Start chat'; return; }
    btn.disabled=true; btn.textContent='Opening…';
    if(window.HubSpotConversations){ openChat(); return; }
    var wait=setTimeout(failed,10000);
    window.hsConversationsSettings={loadImmediately:false};
    window.hsConversationsOnReady=[function(){ clearTimeout(wait); openChat(); }];
    var s=document.createElement('script');
    s.id='hs-script-loader'; s.async=true; s.src=SRC;
    s.onerror=function(){ clearTimeout(wait); s.remove(); failed(); };
    document.body.appendChild(s);
  });
})();
