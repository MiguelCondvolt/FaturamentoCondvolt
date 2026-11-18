const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 40 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.xlsx', '.xls'].includes(ext)) return cb(new Error('Envie um arquivo Excel .xlsx ou .xls'));
    cb(null, true);
  }
});

app.use(require('compression')());
const history = require('./history').attachHistory(app);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.post('/api/assistente', require('./assistant'));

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
  // Regra de negócio: quando existir, Receita Operacional é a base de faturamento.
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
    data: detectColumn(headers, ['data faturamento', 'data emissao', 'emissao', 'data nf', 'data', 'competencia']),
    pedido: detectColumn(headers, ['numero nf', 'número nf', 'nr nf', 'nro nf', 'nota fiscal', 'nf', 'pedido', 'numero pedido', 'nr pedido']),
    cliente: detectColumn(headers, ['razao social', 'razão social', 'cliente', 'nome cliente', 'customer']),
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
    produto: detectColumn(headers, ['produto', 'descricao produto', 'descrição produto', 'item', 'material']),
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

// Proteção no servidor: nunca expor a senha no JavaScript enviado ao navegador.
// Configure UPLOAD_PASSWORD no ambiente local e no Render.
function requireUploadPassword(req, res, next) {
  const expected = process.env.UPLOAD_PASSWORD;
  if (!expected) return res.status(503).json({ error: 'Importação bloqueada: configure UPLOAD_PASSWORD no servidor.' });
  const provided = req.get('X-Upload-Password') || '';
  const a = Buffer.from(provided), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(403).json({ error: 'Senha de importação incorreta.' });
  next();
}
// Verificação no servidor para navegação nas abas restritas.
// ATENÇÃO: isto não isola dados já devolvidos ao navegador pela API de importação.
// Para confidencialidade real, implantar autenticação por usuário e autorização
// em todas as APIs, além de respostas que omitam campos sem permissão.
app.post('/api/autorizar-aba', (req,res)=>{
  const aba=req.body?.aba;
  const envName=aba==='margem'?'MARGIN_PASSWORD':aba==='vendedores'?'SELLERS_PASSWORD':null;
  if(!envName)return res.status(400).json({error:'Área inválida.'});
  const expected=process.env[envName];
  if(!expected)return res.status(503).json({error:`Acesso indisponível: configure ${envName} no Render.`});
  const provided=typeof req.body?.senha==='string'?req.body.senha:'';
  const a=Buffer.from(provided),b=Buffer.from(expected);
  if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return res.status(403).json({error:'Senha incorreta.'});
  res.json({ok:true});
});

app.post('/api/importar', requireUploadPassword, upload.single('arquivo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Selecione um arquivo Excel.' });

    const workbook = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(worksheet, { defval: '', raw: true });
    if (!rows.length) return res.status(400).json({ error: 'A primeira aba do Excel não possui dados.' });

    const headers = Object.keys(rows[0]);
    const columns = detectColumns(headers);
    if (!columns.faturamento) {
      return res.status(422).json({
        error: 'Não encontrei a coluna de faturamento. Renomeie-a para Faturamento, Valor Faturado, Receita ou Valor Total.',
        headers
      });
    }

    const enrichedRows = rows.map((row, index) => {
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
        __linha: index + 2,
        __faturamento: faturamento,
        __data: columns.data ? excelDateToISO(row[columns.data]) : null,
        __pedido: columns.pedido ? (String(row[columns.pedido] ?? '').trim() || `LINHA-${index + 2}`) : `LINHA-${index + 2}`,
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
    });

    const data = {
      arquivo: req.file.originalname,
      aba: sheetName,
      headers,
      colunas: columns,
      totalLinhas: enrichedRows.length,
      linhas: enrichedRows,
      totalAnalise: enrichedRows.length
    };
    if (!history) return res.json(data);
    const hash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const result = await history.save(data, hash, req.body?.overwriteToken);
    if (result.conflicts) return res.status(409).json(result);
    res.json(result);
  } catch (error) {
    if (error.status === 422) return res.status(422).json({ error: error.message });
    console.error('Falha na importação:', error.code || error.name);
    res.status(500).json({ error: history ? 'Falha ao processar ou salvar o Excel no histórico.' : 'Falha ao processar o arquivo Excel.' });
  }
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'O arquivo excede o limite de 40 MB.' });
  }
  res.status(400).json({ error: err.message || 'Erro no upload.' });
});

app.listen(PORT, () => console.log(`Dashboard disponível em http://localhost:${PORT}`));
