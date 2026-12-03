(() => {
  const panel=document.getElementById('importInspiration');
  const content=document.getElementById('importQuoteContent');
  const quote=document.getElementById('importQuoteText');
  const author=document.getElementById('importQuoteAuthor');
  const progress=document.getElementById('importLoadingStatus');
  const submit=document.getElementById('submitBtn');
  if(!panel||!content||!quote||!author||!progress||!submit)return;
  const quotes=[
    {text:'O AMOR CONSTROI',author:'Adelaide P. de Melo'},
    {text:'A vida é para celebrar faça chuva ou faça sol',author:'Aires Inácio de Melo'}
  ];
  let interval,transition,index=0,active=false;
  function clearTimers(){clearInterval(interval);clearTimeout(transition);interval=undefined;transition=undefined;}
  function paint(){quote.textContent=quotes[index].text;author.textContent=quotes[index].author;}
  function reduced(){return typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;}
  function rotate(){
    if(!active||document.hidden)return;
    if(reduced()){index=(index+1)%quotes.length;paint();return;}
    content.classList.add('quote-changing');
    transition=setTimeout(()=>{
      transition=undefined;
      if(!active)return;
      index=(index+1)%quotes.length;paint();content.classList.remove('quote-changing');
    },240);
  }
  function start(){
    clearTimers();active=true;index=0;paint();
    content.classList.remove('quote-changing');panel.classList.remove('hidden');panel.setAttribute('aria-busy','true');
    progress.textContent=submit.textContent||'Processando sua planilha…';
    interval=setInterval(rotate,6500);
  }
  function stop(){
    active=false;clearTimers();panel.classList.add('hidden');panel.setAttribute('aria-busy','false');content.classList.remove('quote-changing');
  }
  new MutationObserver(()=>{if(active)progress.textContent=submit.textContent||'Processando sua planilha…';}).observe(submit,{childList:true,characterData:true,subtree:true});
  document.addEventListener('condvolt:import-start',start);
  document.addEventListener('condvolt:import-end',stop);
  window.addEventListener('pagehide',stop);
})();
