(() => {
  const el = id => document.getElementById(id);
  const clean = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const cash = v => v === null ? '—' : money.format(v);
  const percentage = v => v === null ? '—' : percent.format(v) + '%';
  const change = (a,b) => b ? 100 * (a-b) / Math.abs(b) : null;
  let clients = [], products = [], clientPage = 0, productPage = 0, generation = 0;
  let baselineNotice = '', baselineReady = false;
  const pageSize = 50;
  function aggregate(rows, getter) {
    const result = new Map();
    for (const row of rows) {
      const name = textValue(getter(row));
      if (!result.has(name)) result.set(name,{name,revenue:0,margin:0,orders:new Set()});
      const item=result.get(name); item.revenue+=Number(row.__faturamento)||0; item.margin+=Number(row.__margemValor)||0;
      if (row.__pedido) item.orders.add(row.__pedido);
    }
    for(const item of result.values()) { item.ticket=item.orders.size ? item.revenue/item.orders.size : null; item.rate=item.revenue ? 100*item.margin/item.revenue : null; }
    return result;
  }
  function classify(items) {
    const positive=items.filter(i=>i.revenue>0).sort((a,b)=>b.revenue-a.revenue||a.name.localeCompare(b.name));
    const total=positive.reduce((s,i)=>s+i.revenue,0); let cumulative=0;
    for (const item of positive) {
      item.share=100*item.revenue/total; cumulative+=item.revenue; item.cumulative=100*cumulative/total;
      const tolerance=Number.EPSILON*Math.max(1,total)*16;
      item.class=cumulative <= total*.8+tolerance ? 'A' : cumulative <= total*.95+tolerance ? 'B' : 'C';
    }
    for (const item of items.filter(i=>i.revenue<=0)) {item.class='Sem classe';item.share=null;item.cumulative=null;}
    return [...positive,...items.filter(i=>i.revenue<=0).sort((a,b)=>b.revenue-a.revenue)];
  }
  function row(body,values,onOpen) {
    const tr=document.createElement('tr');
    for(const v of values){const td=document.createElement('td');td.textContent=v;tr.append(td);}
    if(onOpen){tr.tabIndex=0;tr.className='analysis-interactive';tr.title='Detalhar vendas do recorte atual';tr.addEventListener('click',onOpen);tr.addEventListener('keydown',e=>{if(e.key==='Enter'){onOpen();}});}
    body.append(tr);
  }
  function fill(body,items,values,open) {
    body.replaceChildren(); for(const item of items)row(body,values(item),open?()=>open(item):null);
    if(!items.length) row(body,['Nenhum registro para esta seleção.']);
  }
  function pager(prefix,count,page) {
    const pages=Math.max(1,Math.ceil(count/pageSize));
    el(prefix+'Page').textContent=`${integer.format(count)} registros · Página ${page+1} de ${pages}`;
    el(prefix+'Prev').disabled=page===0;el(prefix+'Next').disabled=page>=pages-1;
  }
  function selectedClients(){return clients.filter(i=>(!el('abcClass').value||i.class===el('abcClass').value)&&(!el('abcStatus').value||i.status===el('abcStatus').value)&&clean(i.name).includes(clean(el('abcSearch').value)));}
  const clientValues=i=>[i.name,i.class,cash(i.revenue),percentage(i.share),percentage(i.cumulative),integer.format(i.orders.size),cash(i.ticket),cash(i.before?.revenue??null),cash(i.before?i.revenue-i.before.revenue:null),percentage(i.before?change(i.revenue,i.before.revenue):null),cash(i.before?.ticket??null),percentage(i.before&&i.ticket!==null&&i.before.ticket!==null?change(i.ticket,i.before.ticket):null),i.status];
  function renderClients(){
    const selected=selectedClients();clientPage=Math.min(clientPage,Math.max(0,Math.ceil(selected.length/pageSize)-1));
    fill(el('abcTable'),selected.slice(clientPage*pageSize,(clientPage+1)*pageSize),clientValues,i=>{if(i.orders.size)openDrill('topClientes',i.name);});pager('abc',selected.length,clientPage);
  }
  async function priorRows(rows) {
    const year=filterYear.value;
    if(!/^\d{4}$/.test(year))return {error:'Selecione um ano para comparar as compras e o ticket com o ano anterior. A curva ABC usa o recorte atual.'};
    const months=[...new Set(rows.map(r=>r.__data?.slice(5,7)).filter(Boolean))];
    if(!months.length)return {error:'Não há datas no recorte para comparar.'};
    const periods=months.map(m=>`${Number(year)-1}-${m}`);
    let source=[];
    if(historyEnabled){
      const available=new Set(historyMonths.map(i=>i.periodo));
      if(periods.some(p=>!available.has(p)))return {error:'Comparação indisponível: faltam meses correspondentes no histórico do ano anterior. Nenhum cliente foi marcado como sem compra.'};
      for(const period of periods){const data=await getHistory('/'+period);if(clean(data.colunas.faturamento)!==clean(dataset.colunas.faturamento))return {error:'Os anos usam colunas de receita diferentes. Reimporte os períodos com a mesma base antes de comparar.'};for(const row of data.linhas)if(!row.__sucata)source.push(row);}
    }else{
      const available=new Set(currentRows.map(r=>r.__data?.slice(0,7)));
      if(periods.some(p=>!available.has(p)))return {error:'Comparação indisponível: a planilha não contém todos os meses correspondentes do ano anterior. Nenhum cliente foi marcado como sem compra.'};
      const wanted=new Set(periods);source=currentRows.filter(r=>!r.__sucata&&wanted.has(r.__data?.slice(0,7)));
    }
    return {rows:source,label:`Comparação com ${periods.join(', ')}. Valores consideram os registros disponíveis; confira se os meses estão fechados.`};
  }
  function currentClients(rows){
    clients=classify([...aggregate(rows,r=>r.__cliente).values()]);
    clients.forEach(i=>{i.before=null;i.status='Comparação indisponível';});baselineReady=false;
    const revenue=rows.reduce((s,r)=>s+(Number(r.__faturamento)||0),0);const sorted=clients.filter(i=>i.revenue>0);const positive=sorted.reduce((s,i)=>s+i.revenue,0);
    el('abcTop5').textContent=percentage(positive?100*sorted.slice(0,5).reduce((s,i)=>s+i.revenue,0)/positive:null);
    el('abcTop10').textContent=percentage(positive?100*sorted.slice(0,10).reduce((s,i)=>s+i.revenue,0)/positive:null);
    el('abcA').textContent=integer.format(clients.filter(i=>i.class==='A').length);el('abcLost').textContent='—';
    el('abcClasses').textContent=['A','B','C','Sem classe'].map(c=>`${c}: ${clients.filter(i=>i.class===c).length} clientes`).join(' · ')+` · Receita comercial incluindo ajustes negativos: ${cash(revenue)}. Concentração e ABC usam apenas clientes com receita positiva.`;
    clientPage=0;renderClients();
  }
  function renderProducts(){
    if(!dataset)return;
    const familyHeader=dataset.headers.find(h=>['familia','familia produto','familia de produto'].includes(clean(h)));
    const family=el('productGroup').value==='familia';const rows=filteredRows();
    const known=family?Boolean(familyHeader):Boolean(dataset.colunas.produto);
    products=known?[...aggregate(rows,r=>family?r[familyHeader]:r.__produto).values()]:[];
    const key=el('productOrder').value;products.sort((a,b)=>key==='low'?(a.rate??Infinity)-(b.rate??Infinity):key==='rate'?(b.rate??-Infinity)-(a.rate??-Infinity):key==='margin'?b.margin-a.margin:b.revenue-a.revenue);
    const selected=products.filter(i=>clean(i.name).includes(clean(el('productSearch').value)));const total=sum(rows,'__faturamento');
    productPage=Math.min(productPage,Math.max(0,Math.ceil(selected.length/pageSize)-1));
    el('productNotice').textContent=known?`Base: ${dataset.colunas.faturamento}. Margem: ${dataset.colunas.margemValor||'calculada pelo importador'}. Famílias ausentes ficam como Não informado.`:'Coluna de produto ou família não encontrada na planilha.';
    fill(el('productTable'),selected.slice(productPage*pageSize,(productPage+1)*pageSize),i=>[i.name,cash(i.revenue),percentage(total?100*i.revenue/total:null),cash(i.margin),percentage(i.rate),integer.format(i.orders.size)]);pager('product',selected.length,productPage);
  }
  function audit(){
    const all=filteredRows(true,false),scrap=all.filter(r=>r.__sucata),main=all.filter(r=>!r.__sucata);
    const total=sum(all,'__faturamento'),s=sum(scrap,'__faturamento'),commercial=sum(main,'__faturamento');
    for(const [id,value]of [['auditAll',total],['auditScrap',s],['auditCommercial',commercial],['auditDiff',total-s-commercial]])el(id).textContent=cash(Math.abs(value)<.005?0:value);
    el('auditSource').textContent=`${dataset.arquivo} · aba ${dataset.aba} · Receita: ${dataset.colunas.faturamento} · Datas: ${dataset.colunas.data||'ausente'} · Documentos: ${dataset.colunas.pedido||'ausente'} · Custo: ${dataset.colunas.custo||'ausente'} · ${all.length} linhas no recorte de ${dataset.totalLinhas}.`;
    const missing=(r,k)=>!r[k]||textValue(r[k])==='Não informado';
    const body=el('auditTable');body.replaceChildren();
    for(const [label,count,note]of [
      ['Linhas comerciais',main.length,'Sem sucata; fonte dos indicadores comerciais.'],['Linhas de sucata',scrap.length,'A palavra sucata é procurada nos campos da linha.'],
      ['Sem cliente',all.filter(r=>missing(r,'__cliente')).length,'Pode impedir a identificação correta na curva ABC.'],['Sem canal',all.filter(r=>missing(r,'__canal')).length,'Verifique a coluna Canal no Excel.'],['Sem vendedor',all.filter(r=>missing(r,'__vendedor')).length,'Verifique o cadastro comercial.'],
      ['Sem data válida na base carregada',currentRows.filter(r=>!r.__data||Number.isNaN(Date.parse(r.__data))).length,'Esta contagem usa toda a base carregada; filtros de data podem ocultar essas linhas.'],
      ['Documento ausente ou substituído por linha',all.filter(r=>!r.__pedido||String(r.__pedido).startsWith('LINHA-')).length,'Ticket pode ficar distorcido se não houver identificador real de nota/pedido.'],
      ['Receita negativa',all.filter(r=>r.__faturamento<0).length,'Mantida na soma; confira devoluções e ajustes no Excel.'],['Receita zero',all.filter(r=>r.__faturamento===0).length,'Mantida no conjunto.'],
      ['Receita original vazia ou não numérica',all.filter(r=>{const v=r[dataset.colunas.faturamento];if(v===null||v===undefined||String(v).trim()==='')return true;if(typeof v==='number')return !Number.isFinite(v);let t=String(v).trim().replace(/R\$/gi,'').replace(/\s/g,'');if(t.includes(',')&&t.includes('.'))t=t.replace(/\./g,'').replace(',','.');else if(t.includes(','))t=t.replace(',','.');return !Number.isFinite(Number(t));}).length,'Campos vazios podem virar zero na importação; confira a origem.']
    ])row(body,[label,integer.format(count),note]);
  }
  const goalKey='condvolt-metas-v1';let goals={};let storageError='';
  try{goals=JSON.parse(localStorage.getItem(goalKey)||'{}');if(!goals||typeof goals!=='object'||Array.isArray(goals))goals={};}catch{storageError='Não foi possível ler as metas deste navegador.';}
  function validGoals(data){return data&&typeof data==='object'&&!Array.isArray(data)&&Object.keys(data).length<=1200&&Object.entries(data).every(([k,v])=>/^\d{4}-(0[1-9]|1[0-2])$/.test(k)&&typeof v==='number'&&Number.isFinite(v)&&v>0);}
  if(!validGoals(goals))goals={};
  const goalMoneyInput = value => new Intl.NumberFormat('pt-BR', {minimumFractionDigits:2,maximumFractionDigits:2}).format(value);
  function parseGoal(value) {
    let text=String(value).trim().replace(/R\$/gi,'').replace(/\s/g,'');
    if(!text || !/^[0-9.,]+$/.test(text)) return NaN;
    if(text.includes(',')) {
      if(!/^\d+(?:\.\d{3})*(?:,\d{1,2})?$/.test(text) && !/^\d+(?:,\d{1,2})?$/.test(text)) return NaN;
      text=text.replace(/\./g,'').replace(',','.');
    } else if(/^\d{1,3}(?:\.\d{3})+$/.test(text)) text=text.replace(/\./g,'');
    else if(!/^\d+(?:\.\d{1,2})?$/.test(text)) return NaN;
    return Number(text);
  }
  function goalActual(period) {
    if(!dataset || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period))return null;
    if(historyEnabled){
      const stored=historyMonths.find(item=>item.periodo===period);
      return stored && stored.indicadores.registros>0 ? Number(stored.indicadores.faturamento) : null;
    }
    const monthRows=currentRows.filter(row=>row.__data?.slice(0,7)===period);
    return monthRows.length ? sum(monthRows.filter(row=>!row.__sucata),'__faturamento') : null;
  }
  function saveGoals(){
    storageError='';
    try{localStorage.setItem(goalKey,JSON.stringify(goals));el('goalMessage').textContent='Meta salva neste navegador.';el('goalMessage').className='inline-status success';}
    catch{el('goalMessage').textContent='Não foi possível gravar neste navegador. Exporte uma cópia para não perder as metas.';el('goalMessage').className='inline-status error';}
    renderGoal();
  }
  function selectGoal(period){
    el('goalMonth').value=period;
    el('goalAmount').value=goals[period]?goalMoneyInput(goals[period]):'';
    renderGoal();
  }
  function renderGoal(){
    const period=el('goalMonth').value;
    const valid=/^\d{4}-(0[1-9]|1[0-2])$/.test(period);
    const target=valid?goals[period]:null, actual=valid?goalActual(period):null;
    const reached=target&&actual!==null?100*actual/target:null;
    el('goalPeriodLabel').textContent=valid ? new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(period+'-01T12:00:00Z')) : 'Selecione um mês';
    el('goalValue').textContent=cash(target??null);el('goalActual').textContent=cash(actual);
    el('goalReached').textContent=percentage(reached);el('goalGap').textContent=cash(target&&actual!==null?Math.max(0,target-actual):null);
    el('goalNotice').textContent=!valid?'Escolha o mês de referência no formulário.':actual===null?`Não há dados carregados para ${period}. A meta pode ser cadastrada, mas o realizado não foi tratado como zero.`:!target?'Cadastre uma meta para acompanhar o atingimento.':actual>=target?'Meta atingida. O percentual completo aparece no cartão.':'Resultado do mês de referência, sem sucata. Acompanhamento dos dados disponíveis, sem projeção.';
    const progress=el('goalProgressFill');progress.style.width=`${Math.max(0,Math.min(100,reached??0))}%`;
    progress.parentElement.setAttribute('aria-valuenow',String(Math.max(0,Math.min(100,reached??0))));
    progress.parentElement.setAttribute('aria-valuetext',reached===null?'Sem meta ou dados':percentage(reached));
    el('goalDelete').disabled=!target;
    const body=el('goalTable');body.replaceChildren();
    const entries=Object.entries(goals).sort(([a],[b])=>b.localeCompare(a));
    for(const [month,value] of entries){const done=goalActual(month);row(body,[month,cash(value),cash(done),percentage(done===null?null:100*done/value)],()=>selectGoal(month));}
    if(!entries.length)row(body,['Nenhuma meta cadastrada. Comece pelo formulário acima.']);
    if(storageError){el('goalMessage').textContent=storageError;el('goalMessage').className='inline-status error';}
  }
  function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const csv=v=>{let s=String(v);if(/^[=+@\-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
  el('abcExport').addEventListener('click',()=>{const headers=['Cliente','Classe ABC','Receita atual','Participacao %','Acumulado %','Documentos','Ticket atual','Receita base','Variacao R$','Variacao %','Ticket base','Variacao ticket %','Situacao'];download('clientes-abc.csv','\ufeff'+[headers,...selectedClients().map(clientValues)].map(r=>r.map(csv).join(';')).join('\r\n'),'text/csv;charset=utf-8');});
  for(const id of ['abcSearch','abcClass','abcStatus'])el(id).addEventListener('input',()=>{clientPage=0;renderClients();});
  for(const [prefix,render,get,set]of [['abc',renderClients,()=>clientPage,v=>clientPage=v],['product',renderProducts,()=>productPage,v=>productPage=v]]){
    el(prefix+'Prev').addEventListener('click',()=>{set(Math.max(0,get()-1));render();});el(prefix+'Next').addEventListener('click',()=>{set(get()+1);render();});
  }
  for(const id of ['productGroup','productOrder','productSearch'])el(id).addEventListener('input',()=>{productPage=0;renderProducts();});
  el('goalForm').addEventListener('submit',e=>{
    e.preventDefault();const period=el('goalMonth').value,value=parseGoal(el('goalAmount').value);
    if(!validGoals({[period]:value})||value>1e15){el('goalMessage').textContent='Informe um mês válido e uma meta positiva. Exemplo: 15.000.000,00.';el('goalMessage').className='inline-status error';return;}
    goals[period]=Math.round(value*100)/100;saveGoals();el('goalAmount').value=goalMoneyInput(goals[period]);
  });
  el('goalMonth').addEventListener('change',()=>{el('goalMessage').textContent='';selectGoal(el('goalMonth').value);});
  el('goalDelete').addEventListener('click',()=>{const period=el('goalMonth').value;if(!goals[period])return;if(!window.confirm(`Remover a meta de ${period}?`))return;delete goals[period];saveGoals();el('goalAmount').value='';el('goalMessage').textContent='Meta removida deste navegador.';});
  el('goalExport').addEventListener('click',()=>{download('metas-condvolt.json',JSON.stringify(goals,null,2),'application/json');el('goalMessage').textContent='Cópia das metas exportada.';});
  el('goalImportTrigger').addEventListener('click',()=>el('goalImport').click());
  el('goalImport').addEventListener('change',async()=>{
    try{const file=el('goalImport').files[0];if(!file)return;el('goalImportName').textContent=file.name;if(file.size>100000)throw new Error('O arquivo deve ter até 100 KB.');
      const data=JSON.parse(await file.text());if(!validGoals(data)||Object.values(data).some(v=>v>1e15))throw new Error('Arquivo de metas inválido. Importe um JSON exportado por este painel.');
      if(!window.confirm('Importar as metas? Meses repetidos serão substituídos neste navegador.'))return;
      const merged={...goals,...data};if(!validGoals(merged))throw new Error('Limite de 1.200 meses de metas excedido.');goals=merged;saveGoals();selectGoal(el('goalMonth').value);
    }catch(e){el('goalMessage').textContent=e instanceof SyntaxError?'Não foi possível ler o JSON. Use um arquivo exportado pelo painel.':e.message;el('goalMessage').className='inline-status error';}
    finally{el('goalImport').value='';}
  });
  async function refresh(){
    if(!dataset)return;const version=++generation,rows=filteredRows();
    currentClients(rows);audit();renderProducts();
    if(!el('goalMonth').value){const latest=(historyEnabled?historyMonths.map(i=>i.periodo):currentRows.map(r=>r.__data?.slice(0,7))).filter(Boolean).sort().at(-1);if(latest)selectGoal(filterYear.value&&filterMonth.value?`${filterYear.value}-${filterMonth.value}`:latest);}
    renderGoal();el('abcNotice').textContent='Consultando o recorte de comparação…';
    try{
      const result=await priorRows(rows);if(version!==generation)return;
      baselineNotice=result.error||result.label;el('abcNotice').textContent=baselineNotice;if(result.error)return;
      const previous=aggregate(result.rows,r=>r.__cliente);const names=new Set(clients.map(i=>i.name));
      for(const [name,item]of previous)if(!names.has(name))clients.push({name,revenue:0,margin:0,orders:new Set(),ticket:null,rate:null,class:'Sem classe',share:null,cumulative:null});
      for(const item of clients){const before=previous.get(item.name)||{revenue:0,ticket:null};item.before=before;item.status=before.revenue>0&&item.orders.size===0?'Sem compra no recorte':before.revenue<=0&&item.revenue>0?'Sem compra na base':item.revenue<before.revenue?'Reduziu compras':item.revenue>before.revenue?'Cresceu':'Estável';}
      baselineReady=true;el('abcLost').textContent=integer.format(clients.filter(i=>i.status==='Sem compra no recorte').length);renderClients();
    }catch(e){if(version===generation)el('abcNotice').textContent='Não foi possível consultar o período anterior. Nenhum cliente foi marcado como sem compra. '+e.message;}
  }
  document.addEventListener('dashboard:render',refresh);
  if(dataset)refresh();
})();
