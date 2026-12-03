const uploadForm = document.getElementById('uploadForm');
const fileInput = document.getElementById('arquivo');
const fileName = document.getElementById('fileName');
const submitBtn = document.getElementById('submitBtn');
const replaceExcel = document.getElementById('replaceExcel');
const message = document.getElementById('message');
const dashboard = document.getElementById('dashboard');
const tabs = document.getElementById('tabs');
const searchInput = document.getElementById('search');
const filterYear = document.getElementById('filterYear');
const filterMonth = document.getElementById('filterMonth');
const clearFilters = document.getElementById('clearFilters');
const appShell = document.querySelector('.app-shell');
let uploadPassword = '';
let maxUploadMb = 1024, maxUploadBytes = 1024 * 1024 * 1024;
const uploadHint = () => `.xlsx ou .xls · até ${maxUploadMb} MB`;
const uploadConfigReady = fetch('/api/importacao/config', { cache: 'no-store' }).then(async response => {
  if (!response.ok) return;
  const config = await response.json();
  if (Number.isInteger(config.maxUploadMb) && config.maxUploadMb >= 1 && config.maxUploadMb <= 1024 && config.maxUploadBytes === config.maxUploadMb * 1024 * 1024) {
    maxUploadMb = config.maxUploadMb; maxUploadBytes = config.maxUploadBytes;
    if (!fileInput.files[0]) fileName.textContent = uploadHint();
  }
}).catch(() => {});

let selectedDrillContext = null;
const authorizedDashboardTabs = new Set();
const accessStorageKey = 'condvolt-access-session-v1';
function askAccessPassword(label) {
  const dialog=document.getElementById('accessDialog');
  if(typeof dialog.showModal !== 'function')return Promise.resolve(window.prompt(`Senha para acessar ${label}:`));
  return new Promise(resolve=>{
    const input=document.getElementById('accessPassword'),form=document.getElementById('accessForm');
    document.getElementById('accessArea').textContent=label;
    input.value='';
    const finish=value=>{form.removeEventListener('submit',submit);dialog.removeEventListener('close',cancel);dialog.removeEventListener('cancel',cancel);document.getElementById('accessCancel').removeEventListener('click',cancel);if(dialog.open)dialog.close();input.value='';resolve(value);};
    const cancel=event=>{event?.preventDefault();finish('');};
    const submit=event=>{event.preventDefault();if(input.value)finish(input.value);};
    form.addEventListener('submit',submit);dialog.addEventListener('close',cancel);dialog.addEventListener('cancel',cancel);document.getElementById('accessCancel').addEventListener('click',cancel);
    dialog.showModal();input.focus();
  });
}

const protectedArea = tab => tab === 'produtos' ? 'margem' : tab;
function accessRemember() {
  try { sessionStorage.setItem(accessStorageKey, JSON.stringify([...authorizedDashboardTabs])); } catch {}
  const any = authorizedDashboardTabs.size > 0;
  document.getElementById('lockAccess').classList.toggle('hidden', !any);
  document.querySelectorAll('.tab').forEach(button => {
    const area = protectedArea(button.dataset.tab);
    const restricted = ['margem', 'vendedores', 'comissao'].includes(area);
    button.classList.toggle('access-open', restricted && authorizedDashboardTabs.has(area));
    button.classList.toggle('access-locked', restricted && !authorizedDashboardTabs.has(area));
  });
}
try {
  const areas = JSON.parse(sessionStorage.getItem(accessStorageKey) || '[]');
  if (Array.isArray(areas)) areas.filter(area => ['margem','vendedores','comissao'].includes(area)).forEach(area => authorizedDashboardTabs.add(area));
} catch {}
accessRemember();
document.getElementById('lockAccess').addEventListener('click', () => {
  authorizedDashboardTabs.clear(); uploadPassword = ''; accessRemember();
  if (['margem','produtos','comissao','vendedores'].some(tab => document.getElementById(`panel-${tab}`).classList.contains('active'))) {
    document.querySelector('[data-tab="gerencial"]').click();
  }
  showMessage('Acessos bloqueados. A senha será solicitada novamente.', 'success');
});

let dataset = null;
let currentRows = [];
let clientTickets = [];
let clientTicketPage = 0;
const clientTicketPageSize = 50;
let currentHeaders = [];
let historyEnabled = false;
let historyMonths = [];
let historyRequest = 0;
let compareRequest = 0;
let dataPage = 0;
const dataPageSize = 100;

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const integer = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
function formatSourceValue(value, header) {
 if (value === null || value === undefined || value === '') return '';
 if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
 const h=String(header||'').toLowerCase();
 if (/^(c[oó]digo|n[úu]mero|nf|pedido|ano|m[eê]s|cep|cfop)/i.test(h)) return String(value);
 if (/(%|percent|margem.*%|comiss[aã]o.*%)/i.test(h)) return `${percent.format(Math.abs(value)<=1&&value!==0?value*100:value)}%`;
 if (/(fatur|receita|custo|frete|comiss|margem|valor|pre[cç]o|embalagem|ônus|onus)/i.test(h)) return money.format(value);
 return decimal.format(value);
}

const regionsByUf = {
  AC:'Norte', AP:'Norte', AM:'Norte', PA:'Norte', RO:'Norte', RR:'Norte', TO:'Norte',
  AL:'Nordeste', BA:'Nordeste', CE:'Nordeste', MA:'Nordeste', PB:'Nordeste', PE:'Nordeste', PI:'Nordeste', RN:'Nordeste', SE:'Nordeste',
  DF:'Centro-Oeste', GO:'Centro-Oeste', MT:'Centro-Oeste', MS:'Centro-Oeste',
  ES:'Sudeste', MG:'Sudeste', RJ:'Sudeste', SP:'Sudeste',
  PR:'Sul', RS:'Sul', SC:'Sul'
};

fileInput.addEventListener('click', (event) => {
  // Solicita antes de abrir o seletor, mas a autorização efetiva ocorre no servidor.
  const entered = window.prompt('Senha para importar/atualizar a planilha Excel:');
  if (entered === null || !entered.trim()) { event.preventDefault(); uploadPassword = ''; return; }
  uploadPassword = entered;
});
fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  fileName.textContent = file ? file.name : uploadHint();
});

function setUploadFormOpen(open) {
  uploadForm.classList.toggle('hidden', !open);
  replaceExcel.setAttribute('aria-expanded', String(open));
  replaceExcel.textContent = open ? 'Cancelar troca' : 'Trocar planilha';
}

replaceExcel.addEventListener('click', () => {
  const open = uploadForm.classList.contains('hidden');
  if (!open) {
    uploadForm.reset();
    fileName.textContent = uploadHint();
    uploadPassword = '';
    hideMessage();
  }
  setUploadFormOpen(open);
});

uploadForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = fileInput.files[0];
  if (!file) return showMessage('Selecione um arquivo Excel.', 'error');
  await uploadConfigReady;
  if (file.size > maxUploadBytes) return showMessage(`O arquivo excede o limite de ${maxUploadMb} MB.`, 'error');
  if (!uploadPassword) { uploadPassword = window.prompt('Senha para atualizar o dashboard:') || ''; }
  if (!uploadPassword) return showMessage('Informe a senha de importação.', 'error');

  submitBtn.disabled = true;
  replaceExcel.disabled = true;
  submitBtn.textContent = 'Processando...';
  hideMessage();
  document.dispatchEvent(new Event('condvolt:import-start'));

  try {
    const formData = new FormData();
    formData.append('arquivo', file);
    const headers = { 'X-Upload-Password': uploadPassword };
    const upload = await fetch('/api/importar', { method: 'POST', headers, body: formData });
    const started = await readDashboardResponse(upload);
    if (!upload.ok) throw new Error(started.error || 'Não foi possível enviar a planilha.');
    let data = started;
    if (upload.status === 202 && started.jobId) {
      const jobPath = `/api/importacoes/${started.jobId}`;
      let processing = true;
      while (processing) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        const statusResponse = await fetch(jobPath, { headers, cache: 'no-store' });
        const status = await readDashboardResponse(statusResponse);
        if (!statusResponse.ok) throw new Error(status.error || 'Falha ao consultar a importação.');
        if (status.state === 'failed') throw new Error(status.error || 'Falha ao ler a planilha.');
        submitBtn.textContent = status.progress ? `Lendo ${integer.format(status.progress)} linhas…` : 'Preparando leitura…';
        processing = status.state === 'processing';
      }
      const finish = async token => {
        const response = await fetch(`${jobPath}/concluir`, {
          method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ overwriteToken: token })
        });
        let result = await readDashboardResponse(response);
        if (!response.ok) throw new Error(result.error || 'Falha ao iniciar a gravação.');
        while (response.status === 202) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          const statusResponse = await fetch(jobPath, { headers, cache: 'no-store' });
          const status = await readDashboardResponse(statusResponse);
          if (!statusResponse.ok || status.state === 'failed') throw new Error(status.error || 'Falha ao salvar a importação.');
          if (status.state === 'done') { result = status.result; break; }
        }
        return result;
      };
      submitBtn.textContent = 'Salvando fechamentos…';
      data = await finish();
      if (data.conflicts && data.overwriteToken) {
        const periods = data.conflicts.map(labelPeriod).join(', ');
        if (!window.confirm(`Substituir os fechamentos já salvos de ${periods}? Importe a base completa de cada mês.`)) return;
        data = await finish(data.overwriteToken);
      }
      if (data.conflicts) throw new Error(data.error || 'O histórico mudou durante a confirmação. Importe novamente.');
      if (data.session) {
        submitBtn.textContent = 'Carregando dashboard…';
        const response = await fetch(`${jobPath}/dados`, { headers });
        data = await readDashboardResponse(response);
        if (!response.ok) throw new Error(data.error || 'Não foi possível abrir os registros.');
      }
    }
    uploadPassword = '';
    if (Array.isArray(data.saved)) {
      try {
        await refreshHistory(data.saved.at(-1));
      } catch (error) {
        throw new Error(`O Excel foi salvo. Falha ao recarregar o histórico: ${error.message} Recarregue a página.`);
      }
    } else {
      displayDataset(data);
    }
    closeImportForm();
  } catch (error) {
    uploadPassword = '';
    showMessage(error.message, 'error');
  } finally {
    document.dispatchEvent(new Event('condvolt:import-end'));
    submitBtn.disabled = false;
    replaceExcel.disabled = false;
    if (uploadForm.classList.contains('hidden')) replaceExcel.focus();
    submitBtn.textContent = 'Atualizar dashboard';
  }
});

tabs.addEventListener('click', async (event) => {
  const button = event.target.closest('.tab');
  if (!button) return;
  const area = protectedArea(button.dataset.tab);
  if (['margem','vendedores','comissao'].includes(area) && !authorizedDashboardTabs.has(area)) {
    const label=['margem','produtos'].includes(button.dataset.tab)?'Margem':button.dataset.tab==='comissao'?'Comissão':'Vendedores';
    const password=await askAccessPassword(label);
    if (!password) return;
    try {
      const response=await fetch('/api/autorizar-aba',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({aba:button.dataset.tab==='produtos'?'margem':button.dataset.tab,senha:password})});
      const result=await readDashboardResponse(response);
      if (!response.ok) {showMessage(result.error||'Acesso negado.','error');return;}
      authorizedDashboardTabs.add(area);
      accessRemember();
    } catch {showMessage('Não foi possível verificar a autorização.','error');return;}
  }
  document.querySelectorAll('.tab').forEach(tab => tab.classList.toggle('active', tab === button));
  document.querySelectorAll('.tab-panel').forEach(panel => panel.classList.remove('active'));
  document.getElementById(`panel-${button.dataset.tab}`).classList.add('active');
  compareRequest++;
  if (button.dataset.tab === 'dados') renderDataTable();
  dashboard.scrollIntoView({ block: 'start', behavior: 'smooth' });
});

async function readDashboardResponse(response) {
  try {
    return await response.json();
  } catch {
    throw new Error(`Resposta incompleta do servidor (HTTP ${response.status}). Aguarde alguns segundos e tente novamente.`);
  }
}

async function getHistory(path = '') {
  const response = await fetch(`/api/historico${path}`, { cache: 'no-store' });
  const data = await readDashboardResponse(response);
  if (!response.ok) throw new Error(data.error || 'O histórico está indisponível.');
  return data;
}

function labelPeriod(period) {
  return `${monthName(period.slice(5, 7))} de ${period.slice(0, 4)}`;
}

function closeImportForm() {
  uploadForm.reset();
  fileName.textContent = uploadHint();
  setUploadFormOpen(false);
  replaceExcel.classList.remove('hidden');
}

function displayDataset(data) {
  dataset = data;
  currentRows = data.linhas;
  currentHeaders = data.headers;
  if (data.periodo) {
    filterYear.value = data.periodo.slice(0, 4);
    populateMonthFilter();
    filterMonth.value = data.periodo.slice(5, 7);
  } else {
    populateFilters();
  }
  populateSellers();
  tabs.classList.remove('hidden');
  dashboard.classList.remove('hidden');
  document.getElementById('fileStatus').textContent = `${data.arquivo} carregado`;
  const period = data.periodo ? `${labelPeriod(data.periodo)} · ` : '';
  document.getElementById('metaCompact').textContent = `${data.arquivo} · ${integer.format(data.totalLinhas)} registros`;
  document.getElementById('meta').textContent = `${period}${data.arquivo} · aba ${data.aba} · ${integer.format(data.totalLinhas)} linhas · Faturamento: ${data.colunas.faturamento || 'não identificado'} · Canal: ${data.colunas.canal || 'coluna ausente'}`;
  dataPage = 0;
  renderAll();
}

async function openHistoryPeriod(period) {
  const request = ++historyRequest;
  compareRequest++;
  hideMessage();
  filterYear.disabled = true;
  filterMonth.disabled = true;
  clearFilters.disabled = true;
  try {
    const data = await getHistory(`/${period}`);
    if (request === historyRequest) displayDataset(data);
  } catch (error) {
    if (request !== historyRequest) return;
    if (dataset?.periodo) {
      filterYear.value = dataset.periodo.slice(0, 4);
      populateMonthFilter();
      filterMonth.value = dataset.periodo.slice(5, 7);
    }
    throw error;
  } finally {
    if (request === historyRequest) {
      filterYear.disabled = false;
      filterMonth.disabled = false;
      clearFilters.disabled = false;
    }
  }
}

async function refreshHistory(preferredPeriod) {
  const result = await getHistory();
  historyEnabled = result.enabled;
  if (!historyEnabled) return;
  historyMonths = result.periods;
  if (!historyMonths.length) return;
  const newest = historyMonths.at(-1).periodo;
  const selected = preferredPeriod || newest;
  populateFilters();
  await openHistoryPeriod(selected);
  clearFilters.textContent = 'Último fechamento';
  closeImportForm();
}

function selectHistoryMonth() {
  const period = `${filterYear.value}-${filterMonth.value}`;
  if (historyMonths.some(item => item.periodo === period)) {
    openHistoryPeriod(period).catch(error => showMessage(error.message, 'error'));
  }
}

filterYear.addEventListener('change', () => {
  populateMonthFilter();
  if (historyEnabled) selectHistoryMonth();
  else renderAll();
});
filterMonth.addEventListener('change', () => {
  if (historyEnabled) selectHistoryMonth();
  else renderAll();
});
clearFilters.addEventListener('click', () => {
  if (historyEnabled) {
    openHistoryPeriod(historyMonths.at(-1).periodo).catch(error => showMessage(error.message, 'error'));
    return;
  }
  filterYear.value = '';
  filterMonth.value = '';
  populateMonthFilter();
  renderAll();
});

searchInput.addEventListener('input', () => {
  dataPage = 0;
  renderDataTable();
});

function populateFilters() {
  const dates = historyEnabled ? historyMonths.map(item => item.periodo) : currentRows.map(r => r.__data).filter(Boolean);
  const years = [...new Set(dates.map(d => d.slice(0,4)))].sort();
  const all = historyEnabled ? '' : '<option value="">Todos os anos</option>';
  filterYear.innerHTML = all + years.map(y => `<option value="${y}">${y}</option>`).join('');
  populateMonthFilter();
  populateCompareYears(years);
}

function populateMonthFilter() {
  const selectedYear = filterYear.value;
  const previousMonth = filterMonth.value;
  const dates = (historyEnabled ? historyMonths.map(item => item.periodo) : currentRows.map(r => r.__data))
    .filter(Boolean).filter(d => !selectedYear || d.slice(0,4) === selectedYear);
  const months = [...new Set(dates.map(d => d.slice(5,7)))].sort();
  const all = historyEnabled ? '' : '<option value="">Todos os meses</option>';
  filterMonth.innerHTML = all + months.map(m => `<option value="${m}">${monthName(m)}</option>`).join('');
  filterMonth.value = months.includes(previousMonth) ? previousMonth : historyEnabled ? (months.at(-1) || '') : '';
}

function showChannelAvailability(rows) {
  const identified = rows.filter(row => textValue(row.__canal) !== 'Não informado');
  const available = Boolean(dataset.colunas.canal) && identified.length > 0;
  if (available) return;
  const description = dataset.colunas.canal
    ? 'A coluna Canal está vazia no período selecionado.'
    : `A aba ${dataset.aba} não possui uma coluna Canal reconhecida. Use Trocar planilha para selecionar o arquivo atualizado.`;
  for (const id of ['gerencialCanal', 'margemCanal', 'canalReceita', 'canalPedidos', 'canalTicket', 'canalMargem', 'comissaoCanal']) {
    const element = document.getElementById(id);
    const notice = document.createElement('p');
    notice.className = 'ranking-empty';
    notice.textContent = description;
    element.replaceChildren(notice);
  }
  setText('cQtd', '0');
  setText('cLider', '—');
  setText('cShare', '—');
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
  renderSellers(mainRows);
  renderComparison();
  if (document.querySelector('#panel-dados.active')) renderDataTable();
  addMetricComparisons(mainRows, scrapRows);
  showChannelAvailability(mainRows);
  document.dispatchEvent(new Event('dashboard:render'));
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
  updateClientTickets(rows);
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
  setText('costColumnLabel',dataset.colunas.custo === 'Custo MP' ? 'Custo de matéria-prima' : `Custo: ${dataset.colunas.custo || 'coluna ausente'}`);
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
  const positive = Math.max(0, ...items.map(item => item.value));
  const negative = Math.abs(Math.min(0, ...items.map(item => item.value)));
  const scale = positive + negative || 1;
  const positiveHeight = positive / scale * 160;
  items.forEach(item => {
    const wrap = document.createElement('div');
    wrap.className = 'bar-item';
    const value = document.createElement('span');
    value.className = 'bar-value';
    value.textContent = formatter(item.value);
    const bar = document.createElement('div');
    bar.className = `bar ${tone === 'gold' ? 'gold' : tone === 'blue' ? 'blue' : ''}`;
    const plot = document.createElement('div');
    plot.className = 'bar-plot';
    plot.style.setProperty('--baseline', positiveHeight + 'px');
    bar.style.height = `${Math.abs(item.value) / scale * 160}px`;
    if (item.value < 0) {
      bar.classList.add('negative');
      bar.style.top = positiveHeight + 'px';
    } else {
      bar.style.bottom = (160 - positiveHeight) + 'px';
    }
    plot.append(bar);
    bar.title = `${formatMonth(item.label)} · ${formatter(item.value)}`;
    const label = document.createElement('span');
    label.className = 'bar-label';
    label.textContent = formatMonth(item.label);
    wrap.classList.add('drill-clickable');
    wrap.tabIndex = 0; wrap.setAttribute('role','button');
    wrap.setAttribute('aria-label', `Detalhar ${formatMonth(item.label)}`);
    wrap.addEventListener('click', () => openDrill(id, item.label));
    wrap.addEventListener('keydown', e => { if(e.key==='Enter'||e.key===' '){e.preventDefault();openDrill(id,item.label);} });
    wrap.append(value, plot, label);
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
  const minimum = Math.min(0, ...list.map(item => item.value));
  const maximum = Math.max(0, ...list.map(item => item.value));
  const range = maximum - minimum || 1;
  const zero = -minimum / range * 100;
  const totalValues = items.reduce((acc,x)=>acc+(Number.isFinite(x.value)?x.value:0),0);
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
    fill.style.width = `${Math.abs(item.value) / range * 100}%`;
    fill.style.marginLeft = `${item.value < 0 ? zero - Math.abs(item.value) / range * 100 : zero}%`;
    if (item.value < 0) {
      fill.classList.add('negative');
      row.classList.add('negative');
    }
    if (minimum < 0) {
      track.classList.add('signed-track');
      track.style.setProperty('--zero', zero + '%');
    }
    track.appendChild(fill);
    const value = document.createElement('div');
    value.className = 'rank-value';
    const shareLabels = {
      topClientes: 'do faturamento', gerencialRegiao: 'do faturamento', gerencialCanal: 'do faturamento',
      canalReceita: 'do faturamento', sellerRevenue: 'do faturamento', sellerClients: 'do faturamento selecionado',
      sucataCliente: 'do faturamento de sucata', freteEstado: 'do frete', freteRegiao: 'do frete',
      freteCliente: 'do frete', comissaoVendedor: 'da comissão', comissaoCliente: 'da comissão',
      comissaoCanal: 'da comissão', sellerCommission: 'da comissão'
    };
    const share = shareLabels[id];
    value.textContent = formatter(item.value) + (totalValues > 0 && share ? ` · ${pct(item.value,totalValues)} ${share}` : '');
    value.title = share ? 'Participação no total do recorte, incluindo os grupos fora do ranking.' : formatter(item.value);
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
  const pages = Math.max(1, Math.ceil(rows.length / dataPageSize));
  dataPage = Math.min(dataPage, pages - 1);
  setText('dataPageInfo', `Página ${dataPage + 1} de ${pages} · ${integer.format(rows.length)} registros`);
  document.getElementById('dataPrev').disabled = dataPage === 0;
  document.getElementById('dataNext').disabled = dataPage >= pages - 1;
  rows.slice(dataPage * dataPageSize, (dataPage + 1) * dataPageSize).forEach(row => {
    const tr = document.createElement('tr');
    currentHeaders.forEach(h => {
      const td = document.createElement('td');
      td.textContent = formatSourceValue(row[h],h);
      tr.appendChild(td);
    });
    tr.classList.add('drill-clickable'); tr.tabIndex=0;
    tr.addEventListener('click',()=>openRecordDrill(row));
    tr.addEventListener('keydown',e=>{if(e.key==='Enter'){openRecordDrill(row);}});
    body.appendChild(tr);
  });
}

document.getElementById('dataPrev').addEventListener('click', () => { dataPage--; renderDataTable(); });
document.getElementById('dataNext').addEventListener('click', () => { dataPage++; renderDataTable(); });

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
let drillRows=[], drillPage=0, drillHeaders=[];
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
  drillHeaders = currentHeaders;
  drillRows=filteredRows(scrap,scrap).filter(r=>drillField(r,field)===String(label));
  drillPage=0;drillSearch.value='';drillSelect.value='__faturamento';
  document.getElementById('drillTitle').textContent=title;
  document.getElementById('drillSubtitle').textContent=`Seleção: ${field==='month'?formatMonth(label):label} · ${integer.format(drillRows.length)} linhas da planilha`;
  appShell.classList.add('hidden');drill.classList.remove('hidden');
  document.getElementById('drillFilterNote').textContent=`Filtros originais: ${filterYear.value||'todos os anos'} / ${filterMonth.value?monthName(filterMonth.value):'todos os meses'}`;
  renderDrill();window.scrollTo({top:0,behavior:'instant'});drill.scrollIntoView({block:'start',behavior:'instant'});
}
function drillFiltered(){
 const q=drillSearch.value.trim().toLocaleLowerCase('pt-BR');
 return q?drillRows.filter(r=>drillHeaders.some(h=>String(r[h]??'').toLocaleLowerCase('pt-BR').includes(q))):drillRows;
}
function drillRank(container,rows,key,metric){
 const map=new Map();
 rows.forEach(r=>{const k=String(r[key]||'Não informado').trim()||'Não informado';map.set(k,(map.get(k)||0)+(Number(r[metric])||0));});
 const items=[...map].sort((a,b)=>b[1]-a[1]).slice(0,10);
 container.replaceChildren();
 if(!items.length){container.textContent='Sem dados para a seleção.';return;}
 items.forEach(([name,val],i)=>{const el=document.createElement('div');el.className='drill-rank';
 const a=document.createElement('span');a.textContent=`${i+1}. ${name}`;
 const b=document.createElement('strong');b.textContent=money.format(val) + (sum(rows,metric)>0?` · ${pct(val,sum(rows,metric))}`:'');
 el.append(a,b);container.append(el);});
}
function renderDrill(){
 const rows=drillFiltered(),metric=drillSelect.value;
 const revenue=sum(rows,'__faturamento'),margin=sum(rows,'__margemValor');
 const vals=[money.format(revenue),integer.format(new Set(rows.map(r=>r.__cliente).filter(Boolean)).size),integer.format(uniqueOrders(rows)),`${money.format(sum(rows,'__frete'))} · ${pct(sum(rows,'__frete'),revenue)}`,`${money.format(margin)} · ${pct(margin,revenue)}`,`${money.format(sum(rows,'__comissaoValor'))} · ${pct(sum(rows,'__comissaoValor'),revenue)}`];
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
document.getElementById('drillBack').addEventListener('click',()=>{drill.classList.add('hidden');appShell.classList.remove('hidden');window.scrollTo({top:0,behavior:'instant'});});
drillSearch.addEventListener('input',()=>{drillPage=0;renderDrill();});
drillSelect.addEventListener('change',renderDrill);
document.getElementById('drillPrev').addEventListener('click',()=>{drillPage--;renderDrill();});
document.getElementById('drillNext').addEventListener('click',()=>{drillPage++;renderDrill();});
document.getElementById('drillExport').addEventListener('click',()=>{
 const rows=drillFiltered();if(!rows.length)return;
 const fields=drillHeaders;
 const csv=[fields,...rows.map(r=>fields.map(h=>String(r[h]??'')))].map(arr=>arr.map(v=>'"'+v.replace(/"/g,'""')+'"').join(';')).join('\r\n');
 const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
 const link=document.createElement('a');link.href=url;link.download='condvolt-detalhamento.csv';link.click();URL.revokeObjectURL(url);
});


// Análises percentuais: participação para valores e variação para indicadores agregados.
function pct(a,b){return b ? `${percent.format(100*a/b)}%` : '—';}
function pctChange(a,b){return b ? `${a-b>=0?'+':''}${percent.format(100*(a-b)/Math.abs(b))}%` : '—';}
function addMetricComparisons(rows,scrapRows){
 const base=filterYear.value ? String(Number(filterYear.value)-1) : '';
 const month=filterMonth.value;
 const prior=base ? currentRows.filter(r=>!r.__sucata&&r.__data&&r.__data.slice(0,4)===base&&(!month||r.__data.slice(5,7)===month)) : [];
 const savedPrior = historyEnabled ? historyMonths.find(item => item.periodo === `${base}-${month}`)?.indicadores : null;
 const priorTotal = (metric, column) => savedPrior ? savedPrior[metric] : sum(prior, column);
 const priorOrders = savedPrior ? savedPrior.pedidos : uniqueOrders(prior);
 const metrics={
  gTotal:['Faturamento do período',sum(rows,'__faturamento'),priorTotal('faturamento','__faturamento')],
  gTicket:['Faturamento ÷ pedidos únicos',safeDiv(sum(rows,'__faturamento'),uniqueOrders(rows)),safeDiv(priorTotal('faturamento','__faturamento'),priorOrders)],
  gPedidos:['Quantidade de pedidos únicos',uniqueOrders(rows),priorOrders],
  fTotal:['Frete total do período',sum(rows,'__frete'),priorTotal('frete','__frete')],
  fMedio:['Frete ÷ pedidos únicos',safeDiv(sum(rows,'__frete'),uniqueOrders(rows)),safeDiv(priorTotal('frete','__frete'),priorOrders)],
  mValor:['Margem em R$ do período',sum(rows,'__margemValor'),priorTotal('margem','__margemValor')],
  mCusto:['Custo total do período',sum(rows,'__custo'),priorTotal('custo','__custo')],
  coTotal:['Comissões totais do período',sum(rows,'__comissaoValor'),priorTotal('comissao','__comissaoValor')],
  coMedio:['Comissão ÷ pedidos únicos',safeDiv(sum(rows,'__comissaoValor'),uniqueOrders(rows)),safeDiv(priorTotal('comissao','__comissaoValor'),priorOrders)],
  sTotal:['Faturamento de sucata',sum(scrapRows,'__faturamento'),0]
 };
 Object.entries(metrics).forEach(([id,[definition,value,previous]])=>{
  const el=document.getElementById(id);if(!el)return;
  let hint=el.parentElement.querySelector('.metric-variation');if(!hint){hint=document.createElement('small');hint.className='metric-variation';el.after(hint);}
  const comparable=base&&(savedPrior?.registros || prior.length)&&id!=='sTotal';
  hint.textContent=comparable?`${pctChange(value,previous)} vs. ${base}`:'';
  hint.hidden=!comparable;
  el.title=definition;
  hint.title=comparable?'Variação = (valor atual − valor do ano anterior) ÷ |valor anterior|.':'Definição do indicador; não é uma participação percentual.';
 });
}
function populateSellers(){
 const select=document.getElementById('sellerFilter');const previous=select.value;
 const names=[...new Set(currentRows.map(r=>textValue(r.__vendedor)).filter(n=>n!=='Não informado'))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
 select.replaceChildren(new Option('Todos os vendedores',''),...names.map(n=>new Option(n,n)));
 if(names.includes(previous))select.value=previous;
}
document.getElementById('sellerFilter').addEventListener('change',()=>renderSellers(filteredRows()));
function renderSellers(rows){
 const selected=document.getElementById('sellerFilter').value;
 const all=rows.filter(r=>textValue(r.__vendedor)!=='Não informado');
 const selectedRows=selected?all.filter(r=>r.__vendedor===selected):all;
 const rev=sum(selectedRows,'__faturamento'),total=sum(all,'__faturamento'),margin=sum(selectedRows,'__margemValor'),commission=sum(selectedRows,'__comissaoValor');
 setText('vRevenue',money.format(rev));setText('vShare',`${pct(rev,total)} do faturamento atribuído a vendedores`);
 setText('vMargin',money.format(margin));setText('vMarginPct',`${pct(margin,rev)} de margem`);
 setText('vCommission',money.format(commission));setText('vCommissionPct',`${pct(commission,rev)} do faturamento`);
 setText('vOrders',integer.format(uniqueOrders(selectedRows)));setText('vOrdersPct',`${pct(uniqueOrders(selectedRows),uniqueOrders(all))} dos pedidos distintos da base`);
 const groups=groupSum(all,r=>r.__vendedor,'__faturamento').sort((a,b)=>b.value-a.value);
 renderRanking('sellerRevenue',groups,money.format.bind(money),30);
 renderRanking('sellerMargin',groupRatio(all,r=>r.__vendedor,'__margemValor','__faturamento'),v=>`${percent.format(v)}%`,30);
 renderRanking('sellerCommission',groupSum(all,r=>r.__vendedor,'__comissaoValor'),money.format.bind(money),30);
 renderRanking('sellerClients',groupSum(selectedRows,r=>r.__cliente,'__faturamento'),money.format.bind(money),15);
 const tbody=document.getElementById('sellerTable');tbody.replaceChildren();
 groups.filter(g=>!selected||g.label===selected).forEach(g=>{
  const sub=all.filter(r=>r.__vendedor===g.label),m=sum(sub,'__margemValor'),c=sum(sub,'__comissaoValor');
  const values=[g.label,money.format(g.value),pct(g.value,total),money.format(m),pct(m,g.value),money.format(c),pct(c,g.value),integer.format(uniqueOrders(sub))];
  const tr=document.createElement('tr');tr.className='drill-clickable';tr.tabIndex=0;
  values.forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.append(td);});
  tr.addEventListener('click',()=>openDrill('sellerRevenue',g.label));tr.addEventListener('keydown',e=>{if(e.key==='Enter')openDrill('sellerRevenue',g.label)});tbody.append(tr);
 });
}
function populateCompareYears(years){
 const base=document.getElementById('compareBase'),target=document.getElementById('compareTarget');
 const oldBase=base.value,oldTarget=target.value;
 for(const select of [base,target])select.replaceChildren(...years.map(y=>new Option(y,y)));
 if(years.length){base.value=years.includes(oldBase)?oldBase:years[Math.max(0,years.length-2)];target.value=years.includes(oldTarget)?oldTarget:years[years.length-1];}
}
['compareBase','compareTarget','compareSameMonths'].forEach(id=>document.getElementById(id).addEventListener('change',renderComparison));
function renderComparison(){
 const yearA=document.getElementById('compareBase').value,yearB=document.getElementById('compareTarget').value;
 for (const [id,label] of [['compareHeadBase',`Faturamento ${yearA} (R$)`],['compareHeadTarget',`Faturamento ${yearB} (R$)`],['compareHeadMarginBase',`Margem ${yearA} (%)`],['compareHeadMarginTarget',`Margem ${yearB} (%)`]]) setText(id,label);
 setText('compareSource',`Base de faturamento: ${dataset?.colunas.faturamento || 'não identificada'}; sucata excluída. Margem R$ mantém o valor informado na planilha; margem % = soma da margem R$ ÷ soma do faturamento × 100.`);
 const note=document.getElementById('compareNotice'),chart=document.getElementById('compareChart'),table=document.getElementById('compareTable');
 chart.replaceChildren();table.replaceChildren();const legend=document.getElementById('compareLegend');legend.replaceChildren();if(!yearA||!yearB){note.textContent='Importe dados com datas válidas para comparar anos.';return;}
 const compareMonth = historyEnabled ? '' : filterMonth.value;
 const comparisonRows = historyEnabled
   ? historyMonths.filter(item => item.indicadores.registros > 0).map(item => ({
       __data: item.periodo, __faturamento: item.indicadores.faturamento, __margemValor: item.indicadores.margem
     }))
   : currentRows;
 const main=comparisonRows.filter(r=>!r.__sucata&&r.__data&&(!compareMonth||r.__data.slice(5,7)===compareMonth));
 const a=main.filter(r=>r.__data.startsWith(yearA)),b=main.filter(r=>r.__data.startsWith(yearB));
 const monthsA=new Set(a.map(r=>r.__data.slice(5,7))),monthsB=new Set(b.map(r=>r.__data.slice(5,7)));
 const common=document.getElementById('compareSameMonths').checked;
 const months=Array.from({length:12},(_,i)=>String(i+1).padStart(2,'0')).filter(m=>(!compareMonth||m===compareMonth)&&(!common||(monthsA.has(m)&&monthsB.has(m))));
 const useA=a.filter(r=>months.includes(r.__data.slice(5,7))),useB=b.filter(r=>months.includes(r.__data.slice(5,7)));
 const revenueA=sum(useA,'__faturamento'),revenueB=sum(useB,'__faturamento');
 const marginA=safeDiv(sum(useA,'__margemValor'),revenueA)*100,marginB=safeDiv(sum(useB,'__margemValor'),revenueB)*100;
 setText('cmpBase',money.format(revenueA));setText('cmpTarget',money.format(revenueB));setText('cmpGrowth',pctChange(revenueB,revenueA));setText('cmpMargin',`${marginB-marginA>=0?'+':''}${percent.format(marginB-marginA)} p.p.`);
 note.textContent=yearA===yearB?'Você selecionou o mesmo ano nos dois campos.':common?`Comparação de ${months.length} mês(es) presente(s) em ambos os anos. Meses ausentes foram excluídos.`:'Comparação dos meses selecionados; meses sem dados são exibidos como ausência de informação, não como faturamento zero.';
 for(const [year,color] of [[yearA,'#00523A'],[yearB,'#D5A640']]){
  const item=document.createElement('span'),swatch=document.createElement('i');swatch.style.background=color;item.append(swatch,document.createTextNode(`Ano ${year}`));legend.append(item);
 }
 const pairs=months.map(m=>({m,ra:sum(a.filter(r=>r.__data.slice(5,7)===m),'__faturamento'),rb:sum(b.filter(r=>r.__data.slice(5,7)===m),'__faturamento'),ma:monthsA.has(m),mb:monthsB.has(m),marginA:safeDiv(sum(a.filter(r=>r.__data.slice(5,7)===m),'__margemValor'),sum(a.filter(r=>r.__data.slice(5,7)===m),'__faturamento'))*100,marginB:safeDiv(sum(b.filter(r=>r.__data.slice(5,7)===m),'__margemValor'),sum(b.filter(r=>r.__data.slice(5,7)===m),'__faturamento'))*100}));
 const max=Math.max(1,...pairs.flatMap(p=>[p.ra,p.rb]));
 const min=Math.min(0,...pairs.flatMap(p=>[p.ra,p.rb]));
 const span=max-min, plotHeight=188;
 const positiveHeight=max/span*plotHeight,negativeHeight=-min/span*plotHeight;
 chart.style.setProperty('--compare-zero',`${positiveHeight}px`);
 const axis=document.createElement('div');axis.className='compare-axis';
 for(const [value,top] of [[max,0],[max/2,positiveHeight/2],[0,positiveHeight]]){
  const mark=document.createElement('span');mark.textContent=compactMoney(value);mark.style.top=`${top}px`;axis.append(mark);
 }
 if(min<0){const mark=document.createElement('span');mark.textContent=compactMoney(min);mark.style.top=`${plotHeight}px`;axis.append(mark);}
 chart.append(axis);
 pairs.forEach(p=>{
  const block=document.createElement('div');block.className='compare-month';
  const bars=document.createElement('div');bars.className='compare-bars';
  for(const [v,exists,cls,year] of [[p.ra,p.ma,'base',yearA],[p.rb,p.mb,'target',yearB]]){
   const column=document.createElement('div');column.className='compare-column';
   const bar=document.createElement('div');bar.className=`compare-bar ${cls}${v<0?' negative':''}`;
   const height=exists?Math.abs(v)/span*plotHeight:0;
   bar.style.height=`${height}px`;bar.style.top=`${v>=0?positiveHeight-height:positiveHeight}px`;
   bar.title=`${monthName(p.m)} de ${year}: ${exists?money.format(v):'Sem dados'}. Clique para detalhar.`;
   const value=document.createElement('span');value.className='compare-value';value.textContent=exists?compactMoney(v):'—';value.title=bar.title;
   value.style.top=`${v>=0?Math.max(-22,positiveHeight-height-21):positiveHeight+height+3}px`;
   if(exists){bar.tabIndex=0;bar.setAttribute('role','button');bar.setAttribute('aria-label',bar.title);bar.addEventListener('click',()=>openCompareDrill(p.m,year));bar.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openCompareDrill(p.m,year);}});}
   column.append(bar,value);bars.append(column);
  }
  const label=document.createElement('span');label.className='compare-month-name';label.textContent=monthName(p.m).slice(0,3);
  const growth=document.createElement('span');growth.className='compare-month-change';growth.textContent=p.ma&&p.mb?pctChange(p.rb,p.ra):'Sem comparação';growth.title=`Variação de ${yearB} sobre ${yearA}`;growth.classList.toggle('decline',p.ra>p.rb&&p.ma&&p.mb);
  block.append(bars,label,growth);chart.append(block);
  const values=[monthName(p.m),p.ma?money.format(p.ra):'Sem dados',p.mb?money.format(p.rb):'Sem dados',p.ma&&p.mb?money.format(p.rb-p.ra):'—',p.ma&&p.mb?pctChange(p.rb,p.ra):'—',p.ma?`${percent.format(p.marginA)}%`:'—',p.mb?`${percent.format(p.marginB)}%`:'—',p.ma&&p.mb?`${p.marginB-p.marginA>=0?'+':''}${percent.format(p.marginB-p.marginA)} p.p.`:'—'];
  const tr=document.createElement('tr');values.forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.append(td);});
  const detailYear = p.mb ? yearB : p.ma ? yearA : null;
  if (detailYear) {
    tr.title=`Clique para detalhar ${monthName(p.m)} de ${detailYear}`;
    tr.tabIndex=0;
    tr.addEventListener('click',()=>openCompareDrill(p.m,detailYear));
    tr.addEventListener('keydown',e=>{if(e.key==='Enter')openCompareDrill(p.m,detailYear)});
  }
  table.append(tr);
 });
}
async function openCompareDrill(month,year){
 if(!dataset)return;
 const request = ++compareRequest;
 let source = dataset;
 if (historyEnabled && source.periodo !== `${year}-${month}`) {
   try {
     source = await getHistory(`/${year}-${month}`);
   } catch (error) {
     if (request === compareRequest) showMessage(error.message, 'error');
     return;
   }
 }
 if (request !== compareRequest) return;
 drillHeaders = source.headers;
 drillRows=source.linhas.filter(r=>!r.__sucata&&r.__data&&r.__data.slice(0,4)===year&&r.__data.slice(5,7)===month);
 drillPage=0;drillSearch.value='';drillSelect.value='__faturamento';
 setText('drillTitle',`Faturamento · ${monthName(month)} de ${year}`);
 setText('drillSubtitle',`${integer.format(drillRows.length)} linhas · ${money.format(sum(drillRows,'__faturamento'))} em faturamento`);
 setText('drillFilterNote',`Comparativo anual · ${monthName(month)} de ${year}`);
 appShell.classList.add('hidden');drill.classList.remove('hidden');renderDrill();window.scrollTo({top:0,behavior:'instant'});
}
// Permite clicar diretamente em uma linha da base importada.
function openRecordDrill(row){
 drillHeaders=currentHeaders;
 drillRows=[row];drillPage=0;drillSearch.value='';drillSelect.value='__faturamento';
 setText('drillTitle','Detalhes do registro');setText('drillSubtitle',`Linha ${row.__linha} · ${row.__cliente} · ${row.__pedido}`);
 setText('drillFilterNote','Registro selecionado na tabela de dados');
 appShell.classList.add('hidden');drill.classList.remove('hidden');renderDrill();window.scrollTo({top:0,behavior:'instant'});
}
drillConfig.sellerRevenue=['Faturamento por vendedor','vendedor',false];
drillConfig.sellerMargin=['Margem por vendedor','vendedor',false];
drillConfig.sellerCommission=['Comissão por vendedor','vendedor',false];
drillConfig.sellerClients=['Clientes por vendedor','cliente',false];

refreshHistory().catch(error => showMessage(error.message, 'error'));

// Client-level ticket: one document counts once even when it contains several items.
function updateClientTickets(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const name = textValue(row.__cliente);
    if (!grouped.has(name)) grouped.set(name, { name, revenue: 0, orders: new Set() });
    const client = grouped.get(name);
    client.revenue += Number(row.__faturamento) || 0;
    if (row.__pedido) client.orders.add(row.__pedido);
  }
  clientTickets = Array.from(grouped.values(), item => ({
    name: item.name, revenue: item.revenue, orders: item.orders.size,
    ticket: item.orders.size ? item.revenue / item.orders.size : null
  })).sort((a, b) => (b.ticket ?? -Infinity) - (a.ticket ?? -Infinity) || a.name.localeCompare(b.name, 'pt-BR'));
  clientTicketPage = 0;
  renderClientTickets();
}
function renderClientTickets() {
  const query = document.getElementById('clientTicketSearch').value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
  const selected = clientTickets.filter(item => item.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').includes(query));
  const pages = Math.max(1, Math.ceil(selected.length / clientTicketPageSize));
  clientTicketPage = Math.min(clientTicketPage, pages - 1);
  const body = document.getElementById('clientTicketTable');
  body.replaceChildren();
  for (const item of selected.slice(clientTicketPage * clientTicketPageSize, (clientTicketPage + 1) * clientTicketPageSize)) {
    const tr = document.createElement('tr');
    for (const value of [item.name, money.format(item.revenue), integer.format(item.orders), item.ticket === null ? '—' : money.format(item.ticket)]) {
      const td = document.createElement('td'); td.textContent = value; tr.append(td);
    }
    tr.tabIndex = 0;
    tr.title = `Detalhar registros de ${item.name}`;
    tr.addEventListener('click', () => openDrill('topClientes', item.name));
    tr.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openDrill('topClientes', item.name); } });
    body.append(tr);
  }
  if (!selected.length) {
    const tr = document.createElement('tr'), td = document.createElement('td');
    td.colSpan = 4; td.textContent = 'Nenhum cliente encontrado para este período e busca.'; tr.append(td); body.append(tr);
  }
  document.getElementById('clientTicketPage').textContent = `${integer.format(selected.length)} clientes · Página ${clientTicketPage + 1} de ${pages}`;
  document.getElementById('clientTicketPrev').disabled = clientTicketPage === 0;
  document.getElementById('clientTicketNext').disabled = clientTicketPage >= pages - 1;
}
document.getElementById('clientTicketSearch').addEventListener('input', () => { clientTicketPage = 0; renderClientTickets(); });
document.getElementById('clientTicketPrev').addEventListener('click', () => { if (clientTicketPage > 0) { clientTicketPage--; renderClientTickets(); } });
document.getElementById('clientTicketNext').addEventListener('click', () => { clientTicketPage++; renderClientTickets(); });
