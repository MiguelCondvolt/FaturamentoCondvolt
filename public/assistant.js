(() => {
  const dialog = document.getElementById('assistantDialog');
  const log = document.getElementById('assistantLog');
  const form = document.getElementById('assistantForm');
  const questionInput = document.getElementById('assistantQuestion');
  const send = form.querySelector('button');
  const connection = document.getElementById('assistantConnection');
  let assistantPassword = '';
  let conversation = [];
  let assistantReady = false;
  let busy = false;

  async function checkConnection() {
    try {
      const response = await fetch('/api/assistente/config', { cache: 'no-store' });
      const config = await readDashboardResponse(response);
      assistantReady = response.ok && config.ready === true;
      connection.textContent = config.label || 'IA aguardando conexão';
    } catch {
      assistantReady = false;
      connection.textContent = 'Não foi possível verificar a conexão com a IA.';
    }
    send.disabled = busy || !assistantReady;
  }
  checkConnection();

  const fields = {
    cliente: ['__cliente', 'cliente', 'Cliente'],
    produto: ['__produto', 'produto', 'Produto'],
    vendedor: ['__vendedor', 'vendedor', 'Vendedor'],
    canal: ['__canal', 'canal', 'Canal'],
    estado: ['__estado', 'estado', 'Estado'],
    regiao: ['__regiao', 'regiao', 'Região'],
    pedido: ['__pedido', 'pedido', 'Pedido'],
    mes: ['__data', 'data', 'Mês']
  };
  const revenue = rows => sum(rows, '__faturamento');
  const commission = rows => sum(rows, '__comissaoValor');
  const margin = rows => sum(rows, '__margemValor');
  const freight = rows => sum(rows, '__frete');
  const byOrder = fn => rows => uniqueOrders(rows) ? fn(rows) / uniqueOrders(rows) : null;
  const rate = fn => rows => revenue(rows) ? 100 * fn(rows) / revenue(rows) : null;
  const distinct = key => rows => new Set(rows.map(row => row[key]).filter(value => value && value !== 'Não informado')).size;
  const metrics = {
    faturamento: ['Faturamento', 'money', revenue, ['faturamento']],
    pedidos: ['Pedidos únicos', 'count', uniqueOrders, ['pedido']],
    ticket: ['Ticket médio', 'money', byOrder(revenue), ['pedido']],
    frete: ['Frete total', 'money', freight, ['frete']],
    frete_pct: ['Frete sobre faturamento', 'percent', rate(freight), ['frete']],
    frete_medio: ['Frete médio por pedido', 'money', byOrder(freight), ['frete', 'pedido']],
    maior_frete: ['Maior frete por pedido', 'money', rows => groupSum(rows, row => row.__pedido, '__frete')
      .reduce((max, item) => Math.max(max, item.value), 0), ['frete', 'pedido']],
    margem: ['Margem em reais', 'money', margin, ['margemValor|custo']],
    margem_pct: ['Margem sobre faturamento', 'percent', rate(margin), ['margemValor|custo']],
    margem_media: ['Margem média por pedido', 'money', byOrder(margin), ['margemValor|custo', 'pedido']],
    custo: ['Custo total', 'money', rows => sum(rows, '__custo'), ['custo']],
    comissao: ['Comissão total', 'money', commission, ['comissaoValor|comissaoPct']],
    comissao_pct: ['Comissão sobre faturamento', 'percent', rate(commission), ['comissaoValor|comissaoPct']],
    comissao_media: ['Comissão média por pedido', 'money', byOrder(commission), ['comissaoValor|comissaoPct', 'pedido']],
    clientes: ['Clientes distintos', 'count', distinct('__cliente'), ['cliente']],
    vendedores: ['Vendedores distintos', 'count', distinct('__vendedor'), ['vendedor']],
    canais: ['Canais distintos', 'count', distinct('__canal'), ['canal']]
  };

  const normalize = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const hasColumn = (alternatives, mappings = [dataset.colunas]) => mappings.every(columns =>
    alternatives.split('|').some(key => Boolean(columns[key]))
  );
  const dimensionValue = (row, key) => {
    if (key === 'regiao') return regionOf(row);
    if (key === 'mes') return row.__data?.slice(0, 7);
    return row[fields[key][0]];
  };

  function format(value, type) {
    if (value === null) return 'Indisponível para este recorte';
    if (type === 'percent') return `${percent.format(value)}%`;
    return type === 'count' ? integer.format(value) : money.format(value);
  }

  function runQuery(plan, filters, queryData = { rows: currentRows, mappings: [dataset?.colunas], sources: [] }) {
    if (!dataset) return 'Selecione o arquivo em Importar Excel e clique em Atualizar dashboard para consultar valores.';
    if (!plan || typeof plan !== 'object') return 'A IA não interpretou a consulta. Reformule a pergunta.';
    const { metric, group, compareYear } = plan;
    const entityFilters = plan.filters || [];
    const filterDimension = 'nenhum';
    const filterValue = '';
    if (!Object.hasOwn(metrics, metric) ||
        (group !== 'nenhum' && !Object.hasOwn(fields, group)) ||
        (filterDimension !== 'nenhum' && (!Object.hasOwn(fields, filterDimension) ||
         filterDimension === 'mes' || typeof filterValue !== 'string' || !filterValue.trim())) ||
        !/^(?:\*|\d{4})?$/.test(plan.year) || !/^(?:\*|0[1-9]|1[0-2])?$/.test(plan.month) ||
        !/^(?:\d{4})?$/.test(compareYear)) {
      return 'Não consegui interpretar o recorte. Reformule a pergunta com o indicador e o período.';
    }
    if (!Array.isArray(entityFilters) || entityFilters.length > 8 ||
        entityFilters.some(item => !item || !Object.hasOwn(fields, item.dimension) || item.dimension === 'mes' ||
          !['include', 'exclude'].includes(item.operation) || !['exact', 'contains'].includes(item.match) ||
          typeof item.value !== 'string' || !item.value.trim() || item.value.length > 300) ||
        !['qualquer', 'negativo', 'positivo', 'zero', undefined].includes(plan.valueCondition)) {
      return 'A IA retornou um filtro que não consegui verificar. Reformule a pergunta.';
    }
    for (const date of [plan.dateFrom, plan.dateTo].filter(Boolean)) {
      const parsed = new Date(date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
        return 'A IA retornou um intervalo de datas inválido. Informe as datas desejadas.';
      }
    }
    if (plan.dateFrom && plan.dateTo && plan.dateFrom > plan.dateTo) return 'O início do período precisa ser anterior ao fim.';
    const sellerQuery = metric === 'vendedores' || group === 'vendedor' || entityFilters.some(item => item.dimension === 'vendedor');
    if (sellerQuery && !authorizedDashboardTabs.has('vendedores')) {
      return 'Abra a aba Vendedores e autorize o acesso antes de consultar esse indicador no assistente.';
    }
    if ((metric.startsWith('margem') || metric === 'custo') && !authorizedDashboardTabs.has('margem')) {
      return 'Abra a aba Margem e autorize o acesso antes de consultar esse indicador no assistente.';
    }

    const year = plan.year === '*' ? '' : plan.year || filters.year;
    const month = plan.month === '*' ? '' : plan.month || filters.month;
    const [label, type, calculate, required] = metrics[metric];
    const dimensionsUsed = [group, ...entityFilters.map(item => item.dimension)].filter(key => key !== 'nenhum');
    const missing = [
      ...required,
      ...dimensionsUsed.map(key => key === 'regiao' ? 'regiao|estado' : fields[key][1]),
      ...(year || month || compareYear ? ['data'] : [])
    ].find(key => !hasColumn(key, queryData.mappings));
    if (missing) return `A planilha importada não tem uma coluna reconhecida para ${missing.replace('|', ' ou ')}.`;

    const resolved = [];
    for (const filter of entityFilters) {
      const term = normalize(filter.value);
      const matches = new Set(queryData.rows.map(row => String(dimensionValue(row, filter.dimension) || '').trim())
        .filter(value => value && (filter.match === 'contains' ? normalize(value).includes(term) : normalize(value) === term)));
      if (!matches.size) return `Não encontrei ${fields[filter.dimension][2].toLowerCase()} correspondente a “${filter.value}”. Nenhuma exclusão ou inclusão foi aplicada.`;
      if (matches.size > 1) return `O nome “${filter.value}” corresponde a mais de um registro. Informe o nome completo de um deles: ${[...matches].slice(0, 8).join(' · ')}.`;
      resolved.push({ ...filter, name: [...matches][0], matches });
    }
    const base = queryData.rows.filter(row =>
      row.__sucata === Boolean(plan.scrap) &&
      (!month || row.__data?.slice(5, 7) === month) &&
      (!plan.dateFrom || row.__data >= plan.dateFrom) &&
      (!plan.dateTo || row.__data <= plan.dateTo) &&
      (!sellerQuery || textValue(row.__vendedor) !== 'Não informado') &&
      resolved.every(filter => filter.operation === 'exclude'
        ? !filter.matches.has(String(dimensionValue(row, filter.dimension) || '').trim())
        : filter.matches.has(String(dimensionValue(row, filter.dimension) || '').trim()))
    );
    const source = `Fonte: ${queryData.sources.length ? queryData.sources.join(' · ') : dataset.arquivo + ' · aba ' + dataset.aba} · coluna ${queryData.mappings[0]?.faturamento || dataset.colunas.faturamento} · ${plan.scrap ? 'sucata' : 'sem sucata'}`;
    const filtersText = resolved.map(filter =>
      `${fields[filter.dimension][2]} ${filter.operation === 'exclude' ? 'excluído' : 'selecionado'}: ${filter.name}`).join(' · ');
    const scope = [
      year || 'todos os anos',
      month ? monthName(month) : 'todos os meses disponíveis',
      plan.dateFrom ? 'desde ' + plan.dateFrom : '',
      plan.dateTo ? 'até ' + plan.dateTo : '',
      filtersText
    ].filter(Boolean).join(' · ');
    let rows = base.filter(row => !year || row.__data?.slice(0, 4) === year);

    if (compareYear) {
      if (!year || year === compareYear || group !== 'nenhum') {
        return 'Para comparar, informe dois anos diferentes e um indicador total.';
      }
      let target = base.filter(row => row.__data?.slice(0, 4) === compareYear);
      let comparisonScope = month ? monthName(month) : 'meses disponíveis';
      if (plan.commonMonths) {
        const targetMonths = new Set(target.map(row => row.__data.slice(5, 7)));
        const commonMonths = new Set(rows.map(row => row.__data.slice(5, 7)).filter(value => targetMonths.has(value)));
        rows = rows.filter(row => commonMonths.has(row.__data.slice(5, 7)));
        target = target.filter(row => commonMonths.has(row.__data.slice(5, 7)));
        comparisonScope = `${commonMonths.size} mês(es) em comum`;
      }
      if (!rows.length || !target.length) return `Sem dados suficientes nos dois anos para comparar esse recorte.\n${source}`;
      const a = calculate(rows);
      const b = calculate(target);
      const change = a === null || b === null ? '—' : type === 'percent'
        ? `${percent.format(b - a)} p.p.` : pctChange(b, a);
      const entity = filtersText ? ' · ' + filtersText : '';
      return `${label} · ${comparisonScope}${entity}\n${year}: ${format(a, type)}\n${compareYear}: ${format(b, type)}\nVariação: ${change}\n${source}`;
    }

    if (!rows.length) return `Sem registros para ${scope}.\n${source}`;
    const dates = rows.map(row => row.__data).filter(Boolean).sort();
    const period = dates.length ? `Datas com registros: ${dates[0]} a ${dates.at(-1)}` : 'Sem datas identificadas';
    if (group === 'nenhum') return `${label}: ${format(calculate(rows), type)}\nRecorte: ${scope}\n${period}\n${source}`;

    const groups = new Map();
    for (const row of rows) {
      const value = dimensionValue(row, group);
      if (!value && group === 'mes') continue;
      const key = textValue(value);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    const values = Array.from(groups, ([name, records]) => ({ name, value: calculate(records) }));
    const limit = Math.min(30, Math.max(1, Number.isInteger(plan.limit) ? plan.limit : 5));
    const ranked = values.filter(item => item.value !== null &&
      (plan.valueCondition === 'negativo' ? item.value < 0 :
       plan.valueCondition === 'positivo' ? item.value > 0 :
       plan.valueCondition === 'zero' ? item.value === 0 : true));
    const selected = group === 'mes'
      ? ranked.sort((a, b) => a.name.localeCompare(b.name))
      : ranked.sort((a, b) => plan.order === 'menor' ? a.value - b.value : b.value - a.value).slice(0, limit);
    if (!selected.length) return `Sem dados para calcular ${label.toLowerCase()} por ${fields[group][2].toLowerCase()}.\n${source}`;
    const lines = selected.map(({ name, value }) => `${group === 'mes' ? formatMonth(name) : name}: ${format(value, type)}`);
    return [`${label} por ${fields[group][2].toLowerCase()}`, ...lines, `Recorte: ${scope}`, period, source].join('\n');
  }

  async function querySource(plan, filters, cache) {
    if (!plan || typeof plan !== 'object') throw new Error('A IA não interpretou a consulta. Reformule a pergunta.');
    if (!historyEnabled || !dataset?.periodo) return { rows: currentRows, mappings: [dataset?.colunas], sources: [] };
    const year = plan.year === '*' ? '' : plan.year || filters.year;
    const month = plan.month === '*' ? '' : plan.month || filters.month;
    const periods = historyMonths.map(item => item.periodo).filter(period =>
      (!year || period.slice(0, 4) === year || period.slice(0, 4) === plan.compareYear) &&
      (!month || period.slice(5, 7) === month)
    );
    const result = { rows: [], mappings: [], sources: [] };
    const revenueColumns = new Set();
    for (const period of periods) {
      let data = period === dataset.periodo ? dataset : cache.get(period);
      if (!data) {
        data = await getHistory('/' + period);
        cache.set(period, data);
      }
      for (const row of data.linhas) result.rows.push(row);
      result.mappings.push(data.colunas);
      revenueColumns.add(String(data.colunas.faturamento || '').trim().toLowerCase());
    }
    if (revenueColumns.size > 1) throw new Error('Os meses consultados usam colunas de faturamento diferentes. Selecione períodos com a mesma base de receita.');
    result.sources = ['Histórico consultado: ' + (periods.join(', ') || 'nenhum período disponível')];
    return result;
  }

  function append(text, user = false) {
    const message = document.createElement('p');
    if (user) message.className = 'assistant-user';
    message.textContent = text;
    log.append(message);
    log.scrollTop = log.scrollHeight;
    return message;
  }

  const activeFilters = () => ({ year: filterYear.value, month: filterMonth.value });
  document.getElementById('assistantOpen').addEventListener('click', () => {
    dialog.showModal();
    checkConnection();
    questionInput.focus();
  });

  const quickQueries = {
    revenue: ['Faturamento do recorte', 'nenhum', 1],
    clients: ['Top clientes por faturamento', 'cliente', 5]
  };
  dialog.querySelector('.assistant-quick').addEventListener('click', event => {
    const key = event.target.closest('[data-assistant-quick]')?.dataset.assistantQuick;
    if (key === 'help') {
      append('Como importar o Excel?', true);
      append('Clique em Importar Excel, informe a senha de importação e selecione o Excel. Em seguida, clique em Atualizar dashboard. O painel lê a primeira aba do arquivo.');
    } else if (Object.hasOwn(quickQueries, key)) {
      const [label, group, limit] = quickQueries[key];
      append(label, true);
      append(runQuery({
        metric: 'faturamento', group, limit, order: 'maior', filterDimension: 'nenhum',
        year: '', month: '', compareYear: '', scrap: false, filters: []
      }, activeFilters()));
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const question = questionInput.value.trim();
    if (!question || send.disabled) return;
    await checkConnection();
    if (!assistantReady) { append(connection.textContent); return; }
    if (!assistantPassword) assistantPassword = window.prompt('Senha do Assistente Condvolt (a senha de importação, salvo configuração própria):') || '';
    if (!assistantPassword) return;
    const originalDataset = dataset;
    const filters = activeFilters();
    append(question, true);
    questionInput.value = '';
    const pending = append('Consultando…');
    busy = true;
    send.disabled = true;

    try {
      const response = await fetch('/api/assistente', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Assistant-Password': assistantPassword },
        body: JSON.stringify({
          question, context: { ...filters, columns: currentHeaders }, history: conversation
        })
      });
      let result = await readDashboardResponse(response);
      if (response.status === 403) assistantPassword = '';
      if (!response.ok) throw new Error(result.error || 'O assistente está indisponível.');
      if (response.status === 202) {
        const job = result;
        let completed = false;
        for (let attempt = 0; attempt < 125; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          const statusResponse = await fetch('/api/assistente/respostas/' + job.id, {
            headers: { 'X-Query-Token': job.token }, cache: 'no-store'
          });
          const status = await readDashboardResponse(statusResponse);
          if (!statusResponse.ok || status.state === 'failed') throw new Error(status.error || 'A interpretação não foi concluída.');
          if (status.state === 'done') { result = status.result; completed = true; break; }
        }
        if (!completed) throw new Error('A IA demorou além do esperado. Confira o computador central.');
      }
      if (originalDataset !== dataset) throw new Error('A base mudou. Envie a pergunta novamente.');
      const replies = [];
      if (result.action === 'query') {
        if (!dataset) throw new Error('Importe uma planilha para consultar os indicadores.');
        const cache = new Map();
        for (const query of result.queries) {
          const data = await querySource(query, filters, cache);
          if (originalDataset !== dataset) throw new Error('A base mudou. Envie a pergunta novamente.');
          replies.push(runQuery(query, filters, data));
        }
      } else {
        replies.push(result.text);
      }
      append(replies.join('\n\n') || 'Informe o indicador e o período que deseja consultar.');
      conversation.push({ role: 'user', content: question }, { role: 'assistant', content: JSON.stringify(result) });
      conversation = conversation.slice(-4);
    } catch (error) {
      append(error.message || 'Falha na consulta.');
    } finally {
      pending.remove();
      busy = false;
      send.disabled = busy || !assistantReady;
      if (dialog.open) questionInput.focus();
    }
  });
})();
