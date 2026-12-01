const XLSX = require('xlsx');

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function toNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value == null || value === '') return 0;
  let text = String(value).trim().replace(/R\$/gi, '').replace(/%/g, '').replace(/\s/g, '');
  if (text.includes('.') && text.includes(',')) text = text.replace(/\./g, '').replace(',', '.');
  else if (text.includes(',')) text = text.replace(',', '.');
  const number = Number(text.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(number) ? number : 0;
}

function detectColumn(headers, candidates, partial = true) {
  const normalized = headers.map(h => ({ original: h, normalized: normalizeText(h) }));
  for (const candidate of candidates) {
    const key = normalizeText(candidate);
    const exact = normalized.find(h => h.normalized === key);
    if (exact) return exact.original;
  }
  if (partial) {
    for (const candidate of candidates) {
      const key = normalizeText(candidate);
      const match = normalized.find(h => h.normalized.includes(key));
      if (match) return match.original;
    }
  }
  return null;
}

function detectFaturamentoColumn(headers) {
  const operational = detectColumn(headers, ['receita operacional', 'receita r$ ou receita operacional']);
  if (operational) return operational;
  // Receita é o faturamento comercial bruto; não substituir por Receita Líquida.
  const receita = detectColumn(headers, ['receita'], false);
  if (receita) return receita;
  // Quando presente, Receita Operacional mantém prioridade explícita.
  // A ordem abaixo evita que uma coluna genérica de Receita seja escolhida antes dela.
  return detectColumn(headers, [
    'receita operacional',
    'receita r$ ou receita operacional',
    'faturamento',
    'valor faturado',
    'valor venda',
    'vl faturado',
    'vl total',
    'valor total',
    'total nf',
    'receita bruta',
    'receita liquida',
    'receita'
  ]);
}

function detectColumns(headers) {
  return {
    faturamento: detectFaturamentoColumn(headers),
    data: detectColumn(headers, ['data do lanc.', 'data do lancamento', 'data faturamento', 'data emissao', 'emissao', 'data nf', 'data', 'competencia']),
    pedido: detectColumn(headers, ['nota fiscal', 'serial', 'numero nf', 'número nf', 'nr nf', 'nro nf', 'nota fiscal', 'nf', 'pedido', 'numero pedido', 'nr pedido']),
    cliente: detectColumn(headers, ['nome pn', 'razao social', 'razão social', 'cliente', 'nome cliente', 'customer']),
    estado: detectColumn(headers, ['uf', 'estado', 'estado cliente', 'uf cliente']),
    regiao: detectColumn(headers, ['regiao', 'região']),
    frete: detectColumn(headers, ['valor frete', 'vl frete', 'frete', 'custo frete']),
    custo: detectColumn(headers, ['cmv', 'custo total', 'custo produto', 'custo mercadoria', 'custo']),
    margemValor: detectColumn(headers, ['margem valor', 'valor margem', 'lucro bruto', 'margem r$', 'resultado bruto']),
    margemPct: detectColumn(headers, ['margem %', 'margem pct', 'percentual margem', 'margem percentual']),
    canal: detectColumn(headers, ['canal venda', 'canal de venda', 'canal', 'segmento venda', 'origem venda']),
    comissaoValor: detectColumn(headers, ['valor comissao', 'valor comissão', 'vl comissao', 'vl comissão', 'comissao r$', 'comissão r$', 'comissao']),
    comissaoPct: detectColumn(headers, ['comissao %', 'comissão %', 'percentual comissao', 'percentual comissão', 'comissao pct', 'comissão pct']),
    vendedor: detectColumn(headers, ['representante', 'vendedor', 'consultor', 'gerente conta', 'executivo']),
    produto: detectColumn(headers, ['descricao do item', 'produto', 'descricao produto', 'descrição produto', 'item', 'material']),
    tipo: detectColumn(headers, ['tipo venda', 'tipo', 'categoria', 'classificacao', 'classificação'])
  };
}

function excelDateToISO(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
  }
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const date = new Date(text);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text ? text : null;
  }
  const br = text.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (br) {
    let [, d, m, y] = br;
    if (y.length === 2) y = `20${y}`;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function isScrapRow(row, headers) {
  return headers.some(header => normalizeText(row[header]).includes('sucata'));
}


function enrichRow(row, columns, headers, lineNumber) {
      const faturamento = toNumber(row[columns.faturamento]);
      const frete = columns.frete ? toNumber(row[columns.frete]) : 0;
      const custo = columns.custo ? toNumber(row[columns.custo]) : 0;
      let margemValor = columns.margemValor ? toNumber(row[columns.margemValor]) : (columns.custo ? faturamento - custo : 0);
      let margemPct = columns.margemPct ? toNumber(row[columns.margemPct]) : (faturamento ? (margemValor / faturamento) * 100 : 0);
      if (columns.margemPct && Math.abs(margemPct) <= 1 && margemPct !== 0) margemPct *= 100;

      let comissaoPct = columns.comissaoPct ? toNumber(row[columns.comissaoPct]) : 0;
      if (columns.comissaoPct && Math.abs(comissaoPct) <= 1 && comissaoPct !== 0) comissaoPct *= 100;
      const comissaoValor = columns.comissaoValor
        ? toNumber(row[columns.comissaoValor])
        : (columns.comissaoPct ? faturamento * (comissaoPct / 100) : 0);

      return {
        ...row,
        __linha: lineNumber,
        __faturamento: faturamento,
        __data: columns.data ? excelDateToISO(row[columns.data]) : null,
        __pedido: columns.pedido ? (String(row[columns.pedido] ?? '').trim() || `LINHA-${lineNumber}`) : `LINHA-${lineNumber}`,
        __cliente: columns.cliente ? String(row[columns.cliente] ?? '').trim() : 'Não informado',
        __estado: columns.estado ? String(row[columns.estado] ?? '').trim().toUpperCase() : '',
        __regiao: columns.regiao ? String(row[columns.regiao] ?? '').trim() : '',
        __frete: frete,
        __custo: custo,
        __margemValor: margemValor,
        __margemPct: margemPct,
        __canal: columns.canal ? String(row[columns.canal] ?? '').trim() : 'Não informado',
        __comissaoValor: comissaoValor,
        __comissaoPct: comissaoPct,
        __vendedor: columns.vendedor ? String(row[columns.vendedor] ?? '').trim() : 'Não informado',
        __produto: columns.produto ? String(row[columns.produto] ?? '').trim() : '',
        __sucata: isScrapRow(row, headers)
      };
}

module.exports = { detectColumns, enrichRow };
