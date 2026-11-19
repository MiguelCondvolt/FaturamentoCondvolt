(() => {
  const dialog = document.getElementById('assistantDialog');
  const log = document.getElementById('assistantLog');
  const form = document.getElementById('assistantForm');
  const questionInput = document.getElementById('assistantQuestion');
  const send = form.querySelector('button');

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
  const hasColumn = alternatives => alternatives.split('|').some(key => Boolean(dataset.colunas[key]));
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

  function runQuery(plan, filters) {
    if (!dataset) return 'Selecione o arquivo em Importar Excel e clique em Atualizar dashboard para consultar valores.';
    const { metric, group, filterDimension, filterValue, compareYear } = plan;
    if (!Object.hasOwn(metrics, metric) ||
        (group !== 'nenhum' && !Object.hasOwn(fields, group)) ||
        (filterDimension !== 'nenhum' && (!Object.hasOwn(fields, filterDimension) ||
         filterDimension === 'mes' || typeof filterValue !== 'string' || !filterValue.trim())) ||
        !/^(?:\*|\d{4})?$/.test(plan.year) || !/^(?:\*|0[1-9]|1[0-2])?$/.test(plan.month) ||
        !/^(?:\d{4})?$/.test(compareYear)) {
      return 'Não consegui interpretar o recorte. Reformule a pergunta com o indicador e o período.';
    }
    const sellerQuery = metric === 'vendedores' || group === 'vendedor' || filterDimension === 'vendedor';
    if (sellerQuery && !authorizedDashboardTabs.has('vendedores')) {
      return 'Abra a aba Vendedores e autorize o acesso antes de consultar esse indicador no assistente.';
    }
    if ((metric.startsWith('margem') || metric === 'custo') && !authorizedDashboardTabs.has('margem')) {
      return 'Abra a aba Margem e autorize o acesso antes de consultar esse indicador no assistente.';
    }

    const year = plan.year === '*' ? '' : plan.year || filters.year;
    const month = plan.month === '*' ? '' : plan.month || filters.month;
    if (dataset.periodo && compareYear) return 'Para comparar dois anos do histórico, abra a aba Comparativo Anual.';
    if (dataset.periodo && dataset.periodo !== `${year}-${month}`) {
      return 'Selecione o mês e o ano desejados no dashboard e faça a pergunta novamente.';
    }
    const [label, type, calculate, required] = metrics[metric];
    const dimensionsUsed = [group, filterDimension].filter(key => key !== 'nenhum');
    const missing = [
      ...required,
      ...dimensionsUsed.map(key => key === 'regiao' ? 'regiao|estado' : fields[key][1]),
      ...(year || month || compareYear ? ['data'] : [])
    ].find(key => !hasColumn(key));
    if (missing) return `A planilha importada não tem uma coluna reconhecida para ${missing.replace('|', ' ou ')}.`;

    const term = filterDimension === 'nenhum' ? '' : normalize(filterValue);
    const base = currentRows.filter(row =>
      row.__sucata === Boolean(plan.scrap) &&
      (!month || row.__data?.slice(5, 7) === month) &&
      (!sellerQuery || textValue(row.__vendedor) !== 'Não informado') &&
      (!term || normalize(dimensionValue(row, filterDimension)) === term)
    );
    const source = `Fonte: ${dataset.arquivo} · aba ${dataset.aba} · ${plan.scrap ? 'sucata' : 'sem sucata'}`;
    const scope = [
      year || 'todos os anos',
      month ? monthName(month) : 'todos os meses',
      term ? `${fields[filterDimension][2]}: ${filterValue}` : ''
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
      const entity = term ? ` · ${fields[filterDimension][2]}: ${filterValue}` : '';
      return `${label} · ${comparisonScope}${entity}\n${year}: ${format(a, type)}\n${compareYear}: ${format(b, type)}\nVariação: ${change}\n${source}`;
    }

    if (!rows.length) return `Sem registros para ${scope}.\n${source}`;
    if (group === 'nenhum') return `${label}: ${format(calculate(rows), type)}\nRecorte: ${scope}\n${source}`;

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
    const ranked = values.filter(item => item.value !== null);
    const selected = group === 'mes'
      ? ranked.sort((a, b) => a.name.localeCompare(b.name))
      : ranked.sort((a, b) => plan.order === 'menor' ? a.value - b.value : b.value - a.value).slice(0, limit);
    if (!selected.length) return `Sem dados para calcular ${label.toLowerCase()} por ${fields[group][2].toLowerCase()}.\n${source}`;
    const lines = selected.map(({ name, value }) => `${group === 'mes' ? formatMonth(name) : name}: ${format(value, type)}`);
    return [`${label} por ${fields[group][2].toLowerCase()}`, ...lines, `Recorte: ${scope}`, source].join('\n');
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
        year: '', month: '', compareYear: '', scrap: false
      }, activeFilters()));
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const question = questionInput.value.trim();
    if (!question || send.disabled) return;
    const originalDataset = dataset;
    const filters = activeFilters();
    append(question, true);
    questionInput.value = '';
    const pending = append('Consultando…');
    send.disabled = true;

    try {
      const response = await fetch('/api/assistente', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'O assistente está indisponível.');
      const reply = result.action === 'query'
        ? originalDataset === dataset ? runQuery(result, filters) : 'A planilha mudou. Envie a pergunta novamente.'
        : result.text;
      append(reply || 'Reformule a pergunta sobre o dashboard.');
    } catch (error) {
      append(error.message || 'Falha na consulta.');
    } finally {
      pending.remove();
      send.disabled = false;
      if (dialog.open) questionInput.focus();
    }
  });
})();
