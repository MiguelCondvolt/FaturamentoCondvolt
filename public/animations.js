(() => {
  const nav=document.getElementById('tabs');
  if(!nav)return;
  const preference=typeof matchMedia==='function'?matchMedia('(prefers-reduced-motion: reduce)'):null;
  const running=new Map();
  function stop(icon){const list=running.get(icon)||[];running.delete(icon);list.forEach(a=>a.cancel());}
  const stopAll=()=>[...running.keys()].forEach(stop);
  function play(button){
    const icon=button.querySelector('.nav-icon');if(!icon)return;stop(icon);
    if(preference?.matches||document.hidden||typeof icon.animate!=='function')return;
    const list=[];
    const animate=(element,frames,duration=600,delay=0)=>{if(element)list.push(element.animate(frames,{duration:duration*2.5,delay:delay*2.5,easing:'cubic-bezier(.45,0,.25,1)',iterations:1,fill:'none'}));};
    const move=(element,transforms,duration=600,delay=0)=>animate(element,transforms.map(transform=>({transform})),duration,delay);
    const find=selector=>icon.querySelector(selector);
    // Bound the longer journey to the clicked button, including narrow mobile tabs.
    const bounds=button.getBoundingClientRect(),iconBounds=icon.getBoundingClientRect();
    const available=(bounds.width||180)-Math.max(0,iconBounds.left-bounds.left)-(iconBounds.width||20)-12;
    const journey=Math.max(0,Math.min(110,available));
    const at=fraction=>Math.round(journey*fraction);

    switch(button.dataset.tab){
      case 'comissao':
        move(icon,['translateX(0) rotate(0deg)','translateX(-3px) rotate(-7deg)',`translateX(${at(.55)}px) rotate(6deg)`,`translateX(${at(1)}px) rotate(-6deg)`,`translateX(${at(1)}px) rotate(4deg)`,`translateX(${at(.08)}px) rotate(2deg)`,'translateX(0) rotate(0deg)'],1680);
        move(find('.percent-dot-one'),['translate(0,0)','translate(-3px,-3px)','translate(2px,-2px)','translate(0,0)'],1680);
        move(find('.percent-dot-two'),['translate(0,0)','translate(3px,2px)','translate(-2px,1px)','translate(0,0)'],1680);
        move(find('.percent-slash'),['rotate(0deg)','rotate(20deg)','rotate(-14deg)','rotate(0deg)'],1680);
        animate(find('.percent-feet'),[{opacity:0,transform:'rotate(0deg)'},{opacity:1,transform:'rotate(-12deg)'},{opacity:1,transform:'rotate(12deg)'},{opacity:1,transform:'rotate(-12deg)'},{opacity:0,transform:'rotate(0deg)'}],1680);
        break;
      case 'frete':
        move(icon,['translateX(0)','translateX(-3px)',`translateX(${at(.9)}px)`,`translateX(${at(.9)}px)`,'translateX(0)'],1600);
        move(find('.truck-body'),['translateY(0)','translateY(-2px)','translateY(2px)','translateY(-1px)','translateY(0)'],1600);
        icon.querySelectorAll('.truck-wheel').forEach(w=>move(w,['rotate(0deg)','rotate(720deg)'],1600));break;
      case 'metas':
        animate(find('.target-arrow'),[{transform:'translate(24px,-24px)',opacity:0},{transform:'translate(0,0)',opacity:1,offset:.7},{transform:'translate(-1px,1px)',opacity:1,offset:.85},{transform:'translate(0,0)',opacity:1}],650);break;
      case 'comparativo':
        icon.querySelectorAll('.comparison-stick').forEach((p,i)=>move(p,['scaleY(1)','scaleY(.25)','scaleY(1.12)','scaleY(1)'],550,i*65));break;
      case 'auditoria':
        animate(find('.audit-check'),[{strokeDasharray:'1',strokeDashoffset:'1'},{strokeDasharray:'1',strokeDashoffset:'0'}],650);break;
      case 'gerencial':
        icon.querySelectorAll('.tile').forEach((p,i)=>move(p,['scale(1)','scale(.65)','scale(1.08)','scale(1)'],450,i*55));break;
      case 'sucata':move(icon,['rotate(0deg)','rotate(180deg)','rotate(360deg)'],650);break;
      case 'margem':move(icon,['translateY(0)','translateY(-7px)','translateY(0)'],450);break;
      case 'vendedores':move(icon,['rotate(0deg)','rotate(-9deg)','rotate(9deg)','rotate(0deg)'],500);break;
      case 'abc':move(icon,['rotateY(0deg)','rotateY(90deg)','rotateY(0deg)'],500);break;
      case 'produtos':move(icon,['translateY(0) rotate(0deg)','translateY(-7px) rotate(-12deg)','translateY(0) rotate(0deg)'],500);break;
      default:move(icon,['scale(1)','scale(1.16)','scale(1)'],450);
    }
    running.set(icon,list);
    Promise.allSettled(list.map(a=>a.finished)).then(()=>{if(running.get(icon)===list)running.delete(icon);});
  }
  // Capture only for the effect: never cancel events, change tabs, or bypass passwords.
  nav.addEventListener('click',event=>{const button=event.target.closest('.tab');if(button&&nav.contains(button)&&!button.disabled)play(button);},true);
  const onPreference=()=>{if(preference.matches)stopAll();};
  if(preference?.addEventListener)preference.addEventListener('change',onPreference);
  else if(preference?.addListener)preference.addListener(onPreference);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stopAll();});
  window.addEventListener('pagehide',stopAll);
})();
