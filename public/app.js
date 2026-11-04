const uploadForm = document.getElementById('uploadForm');
const fileInput = document.getElementById('arquivo');
const fileName = document.getElementById('fileName');
const submitBtn = document.getElementById('submitBtn');
const message = document.getElementById('message');
const dashboard = document.getElementById('dashboard');
const tabs = document.getElementById('tabs');
const searchInput = document.getElementById('search');
const filterYear = document.getElementById('filterYear');
const filterMonth = document.getElementById('filterMonth');
const clearFilters = document.getElementById('clearFilters');

let dataset = null;
let currentRows = [];
let currentHeaders = [];

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const integer = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const regionsByUf = {
  AC:'Norte', AP:'Norte', AM:'Norte', PA:'Norte', RO:'Norte', RR:'Norte', TO:'Norte',
  AL:'Nordeste', BA:'Nordeste', CE:'Nordeste', MA:'Nordeste', PB:'Nordeste', PE:'Nordeste', PI:'Nordeste', RN:'Nordeste', SE:'Nordeste',
  DF:'Centro-Oeste', GO:'Centro-Oeste', MT:'Centro-Oeste', MS:'Centro-Oeste',
  ES:'Sudeste', MG:'Sudeste', RJ:'Sudeste', SP:'Sudeste',
  PR:'Sul', RS:'Sul', SC:'Sul'
};

fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  fileName.textContent = file ? file.name : '.xlsx ou .xls · até 20 MB';
});

uploadForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = fileInput.files[0];
  if (!file) return showMessage('Selecione um arquivo Excel.', 'error');

  submitBtn.disabled = true;
  submitBtn.textContent = 'Processando...';
  hideMessage();

  try {
    const formData = new FormData();
    formData.append('arquivo', file);
    const response = await fetch('/api/importar', { method: 'POST', body: formData });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Não foi possível importar o arquivo.');

    dataset = data;
    currentRows = data.linhas;
    currentHeaders = data.headers;
    populateFilters();
    tabs.classList.remove('hidden');
    dashboard.classList.remove('hidden');
    document.getElementById('fileStatus').textContent = `${data.arquivo} carregado`;
    document.getElementById('meta').textContent = `${data.arquivo} · aba ${data.aba} · ${integer.format(data.totalLinhas)} linhas · Faturamento: ${data.colunas.faturamento || 'não identificado'}`;
    renderAll();
    showMessage('Dashboard atualizado com sucesso.', 'success');
  } catch (error) {
    showMessage(error.message, 'error');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Atualizar dashboard';
  }
});

tabs.addEventListener('click', (event) => {
  const button = event.target.closest('.tab');
  if (!button) return;
  document.querySelectorAll('.tab').forEach(tab => tab.classList.toggle('active', tab === button));
  document.querySelectorAll('.tab-panel').forEach(panel => panel.classList.remove('active'));
  document.getElementById(`panel-${button.dataset.tab}`).classList.add('active');
});

filterYear.addEventListener('change', () => { populateMonthFilter(); renderAll(); });
filterMonth.addEventListener('change', renderAll);
clearFilters.addEventListener('click', () => {
  filterYear.value = '';
  filterMonth.value = '';
  populateMonthFilter();
  renderAll();
});

searchInput.addEventListener('input', renderDataTable);

function populateFilters() {
  const dates = currentRows.map(r => r.__data).filter(Boolean);
  const years = [...new Set(dates.map(d => d.slice(0,4)))].sort();
  filterYear.innerHTML = '<option value="">Todos os anos</option>' + years.map(y => `<option value="${y}">${y}</option>`).join('');
  populateMonthFilter();
}

function populateMonthFilter() {
  const selectedYear = filterYear.value;
  const previousMonth = filterMonth.value;
  const dates = currentRows
    .map(r => r.__data)
    .filter(Boolean)
    .filter(d => !selectedYear || d.slice(0,4) === selectedYear);
  const months = [...new Set(dates.map(d => d.slice(5,7)))].sort();
  filterMonth.innerHTML = '<option value="">Todos os meses</option>' + months.map(m => `<option value="${m}">${monthName(m)}</option>`).join('');
  filterMonth.value = months.includes(previousMonth) ? previousMonth : '';
}

function filteredRows(includeScrap = false, onlyScrap = false) {
  const year = filterYear.value;
  const month = filterMonth.value;
  return currentRows.filter(row => {
    if (onlyScrap && !row.__sucata) return false;
    if (!includeScrap && !onlyScrap && row.__sucata) return false;
    if (year && (!row.__data || row.__data.slice(0,4) !== year)) return false;
    if (month && (!row.__data || row.__data.slice(5,7) !== month)) return false;
    return true;
  });
}

function renderAll() {
  if (!dataset) return;
  const mainRows = filteredRows(false, false);
  const scrapRows = filteredRows(true, true);
  renderGerencial(mainRows);
  renderFrete(mainRows);
  renderMargem(mainRows);
  renderCanal(mainRows);
  renderComissao(mainRows);
  renderSucata(scrapRows);
  renderDataTable();
}

function uniqueOrders(rows) {
  const ids = rows.map(r => r.__pedido).filter(Boolean);
  return new Set(ids).size;
}

function sum(rows, key) { return rows.reduce((acc, row) => acc + (Number(row[key]) || 0), 0); }
function safeDiv(a, b) { return b ? a / b : 0; }
function regionOf(row) { return row.__regiao || regionsByUf[row.__estado] || 'Não informado'; }
function textValue(value, fallback='Não informado') { const t = String(value ?? '').trim(); return t || fallback; }

function groupSum(rows, keyGetter, valueKey) {
  const map = new Map();
  rows.forEach(row => {
    const key = textValue(keyGetter(row));
    map.set(key, (map.get(key) || 0) + (Number(row[valueKey]) || 0));
  });
  return [...map.entries()].map(([label, value]) => ({ label, value }));
}

function groupOrders(rows, keyGetter) {
  const map = new Map();
  rows.forEach(row => {
    const key = textValue(keyGetter(row));
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(row.__pedido);
  });
  return [...map.entries()].map(([label, set]) => ({ label, value: set.size }));
}

function groupRatio(rows, keyGetter, numeratorKey, denominatorKey) {
  const map = new Map();
  rows.forEach(row => {
    const key = textValue(keyGetter(row));
    if (!map.has(key)) map.set(key, { n:0, d:0 });
    const item = map.get(key);
    item.n += Number(row[numeratorKey]) || 0;
    item.d += Number(row[denominatorKey]) || 0;
  });
  return [...map.entries()].map(([label, v]) => ({ label, value: safeDiv(v.n, v.d) * 100 }));
}

function groupTicket(rows, keyGetter) {
  const rev = groupSum(rows, keyGetter, '__faturamento');
  const orders = new Map(groupOrders(rows, keyGetter).map(x => [x.label, x.value]));
  return rev.map(x => ({ label: x.label, value: safeDiv(x.value, orders.get(x.label) || 0) }));
}

function monthlySum(rows, valueKey) {
  const map = new Map();
  rows.forEach(row => {
    if (!row.__data) return;
    const key = row.__data.slice(0,7);
    map.set(key, (map.get(key) || 0) + (Number(row[valueKey]) || 0));
  });
  return [...map.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([label,value]) => ({label,value}));
}

function monthlyRatio(rows, numeratorKey, denominatorKey) {
  const map = new Map();
  rows.forEach(row => {
    if (!row.__data) return;
    const key = row.__data.slice(0,7);
    if (!map.has(key)) map.set(key, {n:0,d:0});
    const item = map.get(key);
    item.n += Number(row[numeratorKey]) || 0;
    item.d += Number(row[denominatorKey]) || 0;
  });
  return [...map.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([label,v]) => ({label, value:safeDiv(v.n,v.d)*100}));
}

function renderGerencial(rows) {
  const total = sum(rows, '__faturamento');
  const pedidos = uniqueOrders(rows);
  setText('gTotal', money.format(total));
  setText('gTicket', money.format(safeDiv(total, pedidos)));
  setText('gPedidos', integer.format(pedidos));
  renderChart('chartGerencial', monthlySum(rows, '__faturamento'), compactMoney, 'teal');
  renderRanking('topClientes', groupSum(rows, r => r.__cliente, '__faturamento'), money.format.bind(money), 8);
  renderRanking('gerencialRegiao', groupSum(rows, regionOf, '__faturamento'), money.format.bind(money), 7);
  renderRanking('gerencialCanal', groupSum(rows, r => r.__canal, '__faturamento'), money.format.bind(money), 7);
}

function renderFrete(rows) {
  const total = sum(rows, '__frete');
  const faturamento = sum(rows, '__faturamento');
  const pedidos = uniqueOrders(rows);
  const pedidoMap = new Map();
  rows.forEach(r => pedidoMap.set(r.__pedido, (pedidoMap.get(r.__pedido)||0) + (Number(r.__frete)||0)));
  const maior = Math.max(0, ...pedidoMap.values());
  setText('fTotal', money.format(total));
  setText('fPct', `${percent.format(safeDiv(total, faturamento)*100)}%`);
  setText('fMedio', money.format(safeDiv(total, pedidos)));
  setText('fMaior', money.format(maior));
  renderRanking('freteEstado', groupSum(rows, r => r.__estado || 'Não informado', '__frete'), money.format.bind(money), 10);
  renderRanking('freteRegiao', groupSum(rows, regionOf, '__frete'), money.format.bind(money), 7);
  renderRanking('freteCliente', groupSum(rows, r => r.__cliente, '__frete'), money.format.bind(money), 10);
  renderRanking('fretePctEstado', groupRatio(rows, r => r.__estado || 'Não informado', '__frete', '__faturamento'), v => `${percent.format(v)}%`, 10);
}

function renderMargem(rows) {
  const margem = sum(rows, '__margemValor');
  const faturamento = sum(rows, '__faturamento');
  const custo = sum(rows, '__custo');
  const pedidos = uniqueOrders(rows);
  setText('mValor', money.format(margem));
  setText('mPct', `${percent.format(safeDiv(margem, faturamento)*100)}%`);
  setText('mCusto', money.format(custo));
  setText('mPedido', money.format(safeDiv(margem, pedidos)));
  renderChart('margemMes', monthlyRatio(rows, '__margemValor', '__faturamento'), v => `${percent.format(v)}%`, 'blue');
  renderRanking('margemCliente', groupSum(rows, r => r.__cliente, '__margemValor'), money.format.bind(money), 10);
  renderRanking('margemCanal', groupRatio(rows, r => r.__canal, '__margemValor', '__faturamento'), v => `${percent.format(v)}%`, 8);
  const low = groupRatio(rows, r => r.__cliente, '__margemValor', '__faturamento').sort((a,b) => a.value-b.value).slice(0,10);
  renderRanking('margemBaixa', low, v => `${percent.format(v)}%`, 10, false);
}

function renderCanal(rows) {
  const receita = groupSum(rows, r => r.__canal, '__faturamento').sort((a,b)=>b.value-a.value);
  const total = sum(rows, '__faturamento');
  const leader = receita[0];
  setText('cQtd', integer.format(receita.filter(x => x.label !== 'Não informado').length));
  setText('cLider', leader?.label || '—');
  setText('cShare', `${percent.format(leader ? safeDiv(leader.value,total)*100 : 0)}%`);
  renderRanking('canalReceita', receita, money.format.bind(money), 10, false);
  renderRanking('canalPedidos', groupOrders(rows, r => r.__canal), v => integer.format(v), 10);
  renderRanking('canalTicket', groupTicket(rows, r => r.__canal), money.format.bind(money), 10);
  renderRanking('canalMargem', groupRatio(rows, r => r.__canal, '__margemValor', '__faturamento'), v => `${percent.format(v)}%`, 10);
}

function renderComissao(rows) {
  const total = sum(rows, '__comissaoValor');
  const faturamento = sum(rows, '__faturamento');
  const pedidos = uniqueOrders(rows);
  const reps = new Set(rows.map(r => textValue(r.__vendedor)).filter(v => v !== 'Não informado')).size;
  setText('coTotal', money.format(total));
  setText('coPct', `${percent.format(safeDiv(total, faturamento)*100)}%`);
  setText('coMedio', money.format(safeDiv(total, pedidos)));
  setText('coVend', integer.format(reps));
  renderRanking('comissaoVendedor', groupSum(rows, r => r.__vendedor, '__comissaoValor'), money.format.bind(money), 10);
  renderChart('comissaoMes', monthlySum(rows, '__comissaoValor'), compactMoney, 'gold');
  renderRanking('comissaoCliente', groupSum(rows, r => r.__cliente, '__comissaoValor'), money.format.bind(money), 10);
  renderRanking('comissaoCanal', groupSum(rows, r => r.__canal, '__comissaoValor'), money.format.bind(money), 10);
}

function renderSucata(rows) {
  const total = sum(rows, '__faturamento');
  const pedidos = uniqueOrders(rows);
  setText('sTotal', money.format(total));
  setText('sPedidos', integer.format(pedidos));
  setText('sTicket', money.format(safeDiv(total, pedidos)));
  renderChart('sucataMes', monthlySum(rows, '__faturamento'), compactMoney, 'gold');
  renderRanking('sucataCliente', groupSum(rows, r => r.__cliente, '__faturamento'), money.format.bind(money), 10, true);
}

function renderChart(id, items, formatter, tone='teal') {
  const el = document.getElementById(id);
  el.innerHTML = '';
  if (!items.length || items.every(x => !Number.isFinite(x.value))) {
    el.className = 'chart chart-empty';
    el.textContent = 'Dados insuficientes para gerar este gráfico com as colunas atuais do Excel.';
    return;
  }
  el.className = 'chart';
  const max = Math.max(...items.map(x => Math.abs(x.value)), 1);
  items.forEach(item => {
    const wrap = document.createElement('div');
    wrap.className = 'bar-item';
    const value = document.createElement('span');
    value.className = 'bar-value';
    value.textContent = formatter(item.value);
    const bar = document.createElement('div');
    bar.className = `bar ${tone === 'gold' ? 'gold' : tone === 'blue' ? 'blue' : ''}`;
    bar.style.height = `${Math.max(4, Math.abs(item.value)/max*160)}px`;
    bar.title = `${formatMonth(item.label)} · ${formatter(item.value)}`;
    const label = document.createElement('span');
    label.className = 'bar-label';
    label.textContent = formatMonth(item.label);
    wrap.classList.add('drill-clickable');
    wrap.tabIndex = 0; wrap.setAttribute('role','button');
    wrap.setAttribute('aria-label', `Detalhar ${formatMonth(item.label)}`);
    wrap.addEventListener('click', () => openDrill(id, item.label));
    wrap.addEventListener('keydown', e => { if(e.key==='Enter'||e.key===' '){e.preventDefault();openDrill(id,item.label);} });
    wrap.append(value, bar, label);
    el.appendChild(wrap);
  });
}

function renderRanking(id, items, formatter, limit=10, sort=true) {
  const el = document.getElementById(id);
  el.innerHTML = '';
  let list = items.filter(x => Number.isFinite(x.value));
  if (sort) list = list.sort((a,b) => b.value-a.value);
  list = list.slice(0, limit);
  if (!list.length || list.every(x => x.value === 0)) {
    el.innerHTML = '<div class="ranking-empty">Dados insuficientes para esta análise. O painel será preenchido automaticamente quando a coluna correspondente existir no Excel.</div>';
    return;
  }
  const max = Math.max(...list.map(x => Math.abs(x.value)), 1);
  list.forEach(item => {
    const row = document.createElement('div');
    row.className = 'rank-row';
    const name = document.createElement('div');
    name.className = 'rank-name';
    name.textContent = item.label;
    name.title = item.label;
    const track = document.createElement('div');
    track.className = 'rank-track';
    const fill = document.createElement('div');
    fill.className = 'rank-fill';
    fill.style.width = `${Math.max(2, Math.abs(item.value)/max*100)}%`;
    track.appendChild(fill);
    const value = document.createElement('div');
    value.className = 'rank-value';
    value.textContent = formatter(item.value);
    row.classList.add('drill-clickable'); row.tabIndex=0; row.setAttribute('role','button');
    row.setAttribute('aria-label', `Detalhar ${item.label}`);
    row.addEventListener('click', () => openDrill(id,item.label));
    row.addEventListener('keydown', e => {if(e.key==='Enter'||e.key===' '){e.preventDefault();openDrill(id,item.label);} });
    row.append(name, track, value);
    el.appendChild(row);
  });
}

function renderDataTable() {
  if (!dataset) return;
  const term = searchInput.value.trim().toLowerCase();
  const rows = filteredRows(true, false).filter(row => !term || currentHeaders.some(h => String(row[h] ?? '').toLowerCase().includes(term)));
  const head = document.getElementById('tableHead');
  const body = document.getElementById('tableBody');
  head.innerHTML = '';
  body.innerHTML = '';
  const trh = document.createElement('tr');
  currentHeaders.forEach(h => { const th=document.createElement('th'); th.textContent=h; trh.appendChild(th); });
  head.appendChild(trh);
  rows.slice(0,10000).forEach(row => {
    const tr = document.createElement('tr');
    currentHeaders.forEach(h => {
      const td = document.createElement('td');
      td.textContent = String(row[h] ?? '');
      tr.appendChild(td);
    });
    body.appendChild(tr);
  });
}

function setText(id, value) { document.getElementById(id).textContent = value; }
function compactMoney(value) { return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',notation:'compact',maximumFractionDigits:1}).format(value); }
function formatMonth(value) {
  if (!/^\d{4}-\d{2}$/.test(value)) return value;
  const [year, month] = value.split('-');
  return new Intl.DateTimeFormat('pt-BR',{month:'short',year:'2-digit'}).format(new Date(Number(year),Number(month)-1,1)).replace('.','');
}
function monthName(m) { return new Intl.DateTimeFormat('pt-BR',{month:'long'}).format(new Date(2024,Number(m)-1,1)); }
function showMessage(text, type) { message.textContent=text; message.className=`message ${type}`; }
function hideMessage() { message.className='message hidden'; message.textContent=''; }

// Drill-down: todas as análises usam as mesmas linhas filtradas do painel de origem.
const drillConfig = {
 chartGerencial:['Faturamento mensal','month',false], topClientes:['Faturamento por cliente','cliente',false],
 gerencialRegiao:['Faturamento por região','regiao',false],gerencialCanal:['Faturamento por canal','canal',false],
 freteEstado:['Frete por estado','estado',false],freteRegiao:['Frete por região','regiao',false],
 freteCliente:['Frete por cliente','cliente',false],fretePctEstado:['Frete % por estado','estado',false],
 margemMes:['Margem mensal','month',false],margemCliente:['Margem por cliente','cliente',false],
 margemCanal:['Margem por canal','canal',false],margemBaixa:['Menores margens por cliente','cliente',false],
 canalReceita:['Receita por canal','canal',false],canalPedidos:['Pedidos por canal','canal',false],
 canalTicket:['Ticket por canal','canal',false],canalMargem:['Margem por canal','canal',false],
 comissaoVendedor:['Comissão por vendedor','vendedor',false],comissaoMes:['Comissão mensal','month',false],
 comissaoCliente:['Comissão por cliente','cliente',false],comissaoCanal:['Comissão por canal','canal',false],
 sucataMes:['Sucata por mês','month',true],sucataCliente:['Sucata por cliente','cliente',true]
};
let drillRows=[], drillPage=0;
const drill = document.getElementById('drillPage');
const drillSearch = document.getElementById('drillSearch');
const drillSelect = document.getElementById('drillMetric');
const drillLimit = 100;
function drillField(row, field) {
  if(field==='month') return String(row.__data||'').slice(0,7);
  if(field==='regiao') return regionOf(row);
  const keys={cliente:'__cliente',estado:'__estado',canal:'__canal',vendedor:'__vendedor'};
  return String(row[keys[field]]||'Não informado').trim()||'Não informado';
}
function openDrill(id,label){
  const cfg=drillConfig[id]; if(!cfg||!dataset)return;
  const [title,field,scrap]=cfg;
  drillRows=filteredRows(scrap,scrap).filter(r=>drillField(r,field)===String(label));
  drillPage=0;drillSearch.value='';drillSelect.value='__faturamento';
  document.getElementById('drillTitle').textContent=title;
  document.getElementById('drillSubtitle').textContent=`Seleção: ${field==='month'?formatMonth(label):label} · ${integer.format(drillRows.length)} linhas da planilha`;
  dashboard.classList.add('hidden');tabs.classList.add('hidden');drill.classList.remove('hidden');
  document.getElementById('drillFilterNote').textContent=`Filtros originais: ${filterYear.value||'todos os anos'} / ${filterMonth.value?monthName(filterMonth.value):'todos os meses'}`;
  renderDrill();window.scrollTo(0,0);
}
function drillFiltered(){
 const q=drillSearch.value.trim().toLocaleLowerCase('pt-BR');
 return q?drillRows.filter(r=>currentHeaders.some(h=>String(r[h]??'').toLocaleLowerCase('pt-BR').includes(q))):drillRows;
}
function drillRank(container,rows,key,metric){
 const map=new Map();
 rows.forEach(r=>{const k=String(r[key]||'Não informado').trim()||'Não informado';map.set(k,(map.get(k)||0)+(Number(r[metric])||0));});
 const items=[...map].sort((a,b)=>b[1]-a[1]).slice(0,10);
 container.replaceChildren();
 if(!items.length){container.textContent='Sem dados para a seleção.';return;}
 items.forEach(([name,val],i)=>{const el=document.createElement('div');el.className='drill-rank';
 const a=document.createElement('span');a.textContent=`${i+1}. ${name}`;
 const b=document.createElement('strong');b.textContent=money.format(val);
 el.append(a,b);container.append(el);});
}
function renderDrill(){
 const rows=drillFiltered(),metric=drillSelect.value;
 const revenue=sum(rows,'__faturamento'),margin=sum(rows,'__margemValor');
 const vals=[money.format(revenue),integer.format(new Set(rows.map(r=>r.__cliente).filter(Boolean)).size),integer.format(uniqueOrders(rows)),money.format(sum(rows,'__frete')),money.format(margin),money.format(sum(rows,'__comissaoValor'))];
 document.querySelectorAll('[data-drill-kpi]').forEach((el,i)=>el.textContent=vals[i]);
 drillRank(document.getElementById('drillClients'),rows,'__cliente',metric);
 drillRank(document.getElementById('drillProducts'),rows,'__produto',metric);
 drillRank(document.getElementById('drillSellers'),rows,'__vendedor',metric);
 drillRank(document.getElementById('drillChannels'),rows,'__canal',metric);
 const head=document.getElementById('drillHead'),body=document.getElementById('drillBody');head.replaceChildren();body.replaceChildren();
 const cols=[['__data','Data'],['__pedido','NF/Pedido'],['__cliente','Cliente'],['__produto','Produto'],['__vendedor','Vendedor'],['__faturamento','Faturamento'],['__margemValor','Margem'],['__frete','Frete'],['__comissaoValor','Comissão']];
 const tr=document.createElement('tr');cols.forEach(([,label])=>{const th=document.createElement('th');th.textContent=label;tr.append(th)});head.append(tr);
 const pages=Math.max(1,Math.ceil(rows.length/drillLimit));drillPage=Math.min(drillPage,pages-1);
 rows.slice(drillPage*drillLimit,(drillPage+1)*drillLimit).forEach(r=>{
  const tr=document.createElement('tr');cols.forEach(([key])=>{const td=document.createElement('td');
   const v=r[key];td.textContent=key==='__data'&&v?String(v).slice(0,10).split('-').reverse().join('/'):['__faturamento','__margemValor','__frete','__comissaoValor'].includes(key)?money.format(Number(v)||0):String(v??'');tr.append(td)});body.append(tr);
 });
 document.getElementById('drillPageInfo').textContent=`Página ${drillPage+1} de ${pages} · ${integer.format(rows.length)} registros`;
 document.getElementById('drillPrev').disabled=drillPage===0;
 document.getElementById('drillNext').disabled=drillPage>=pages-1;
}
document.getElementById('drillBack').addEventListener('click',()=>{drill.classList.add('hidden');dashboard.classList.remove('hidden');tabs.classList.remove('hidden');});
drillSearch.addEventListener('input',()=>{drillPage=0;renderDrill();});
drillSelect.addEventListener('change',renderDrill);
document.getElementById('drillPrev').addEventListener('click',()=>{drillPage--;renderDrill();});
document.getElementById('drillNext').addEventListener('click',()=>{drillPage++;renderDrill();});
document.getElementById('drillExport').addEventListener('click',()=>{
 const rows=drillFiltered();if(!rows.length)return;
 const fields=currentHeaders;
 const csv=[fields,...rows.map(r=>fields.map(h=>String(r[h]??'')))].map(arr=>arr.map(v=>'"'+v.replace(/"/g,'""')+'"').join(';')).join('\r\n');
 const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
 const link=document.createElement('a');link.href=url;link.download='condvolt-detalhamento.csv';link.click();URL.revokeObjectURL(url);
});
