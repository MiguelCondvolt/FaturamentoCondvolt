(() => {
  let frame;
  function fitCardValues() {
    frame=undefined;
    document.querySelectorAll('.metric-card strong').forEach(value=>{
      if(!value.getClientRects().length)return;
      value.style.fontSize='';
      const width=value.clientWidth;
      if(!width)return;
      let size=parseFloat(getComputedStyle(value).fontSize);
      // Keep the complete amount (including cents); resize typography, never crop.
      while(value.scrollWidth>width && size>10){size-=.5;value.style.fontSize=`${size}px`;}
      value.title=value.textContent;
    });
  }
  const schedule=()=>{if(frame===undefined)frame=requestAnimationFrame(fitCardValues);};
  const textObserver=new MutationObserver(schedule);
  document.querySelectorAll('.metric-card strong').forEach(value=>textObserver.observe(value,{childList:true,characterData:true,subtree:true}));
  const panelObserver=new MutationObserver(schedule);
  document.querySelectorAll('.tab-panel').forEach(panel=>panelObserver.observe(panel,{attributes:true,attributeFilter:['class']}));
  if(typeof ResizeObserver==='function'){
    const resize=new ResizeObserver(schedule);
    document.querySelectorAll('.metrics').forEach(grid=>resize.observe(grid));
  }
  window.addEventListener('resize',schedule);
  document.addEventListener('dashboard:render',schedule);
  if(document.fonts?.ready)document.fonts.ready.then(schedule);
  schedule();
})();
