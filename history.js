const { createHash, randomUUID, timingSafeEqual } = require('node:crypto');
const { Pool } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { once } = require('node:events');

const periodPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const schema = `
  CREATE TABLE IF NOT EXISTS condvolt_fechamentos (
    periodo text PRIMARY KEY,
    versao uuid NOT NULL,
    meta jsonb NOT NULL,
    indicadores jsonb NOT NULL,
    linhas jsonb NOT NULL,
    atualizado_em timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS condvolt_fechamento_lotes (
    periodo text NOT NULL REFERENCES condvolt_fechamentos(periodo) ON DELETE CASCADE,
    sequencia integer NOT NULL,
    linhas jsonb NOT NULL,
    PRIMARY KEY (periodo, sequencia)
  )
`;

function preparePeriods(data) {
  const periods = new Map();
  const invalidLines = [];
  for (const row of data.linhas) {
    const date = row.__data;
    const period = date?.slice(0, 7);
    const parsed = new Date(date || '');
    if (!periodPattern.test(period) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      invalidLines.push(row.__linha);
      continue;
    }
    if (!periods.has(period)) periods.set(period, []);
    periods.get(period).push(row);
  }
  if (invalidLines.length) {
    const examples = invalidLines.slice(0, 8).join(', ');
    const error = new Error(`Há ${invalidLines.length} linha(s) sem data válida. Confira a coluna de data. Exemplos: ${examples}.`);
    error.status = 422;
    throw error;
  }
  const { arquivo, aba, headers, colunas } = data;
  return [...periods.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([periodo, linhas]) => {
    const indicadores = { faturamento: 0, margem: 0, custo: 0, frete: 0, comissao: 0, pedidos: 0, registros: 0 };
    const orders = new Set();
    for (const row of linhas) {
      if (row.__sucata) continue;
      indicadores.faturamento += row.__faturamento;
      indicadores.margem += row.__margemValor;
      indicadores.custo += row.__custo;
      indicadores.frete += row.__frete;
      indicadores.comissao += row.__comissaoValor;
      if (row.__pedido) orders.add(row.__pedido);
      indicadores.registros++;
    }
    indicadores.pedidos = orders.size;
    return { periodo, meta: { arquivo, aba, headers, colunas, totalLinhas: linhas.length, totalAnalise: linhas.length }, indicadores, linhas };
  });
}

function createHistory(db) {
  let ready;
  function initialize() {
    ready ||= db.query(schema).catch(error => {
      ready = undefined;
      throw error;
    });
    return ready;
  }

  return {
    async list() {
      await initialize();
      const result = await db.query('SELECT periodo, indicadores FROM condvolt_fechamentos ORDER BY periodo');
      return result.rows;
    },
    async read(periodo) {
      await initialize();
      const result = await db.query('SELECT meta, linhas FROM condvolt_fechamentos WHERE periodo = $1', [periodo]);
      const item = result.rows[0];
      return item ? { ...item.meta, periodo, linhas: item.linhas } : null;
    },
    async streamPeriod(periodo, res) {
      await initialize();
      const client = await db.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const { rows } = await client.query(
          "SELECT meta, CASE WHEN meta->>'armazenamento' = 'lotes' THEN NULL ELSE linhas END AS linhas FROM condvolt_fechamentos WHERE periodo = $1",
          [periodo]
        );
        const item = rows[0];
        if (!item) {
          await client.query('COMMIT');
          return res.status(404).json({ error: 'Fechamento não encontrado.' });
        }
        res.type('json');
        const write = async value => {
          if (res.destroyed) throw new Error('Conexão encerrada.');
          if (!res.write(value)) await once(res, 'drain');
        };
        await write(JSON.stringify({ ...item.meta, periodo }).slice(0, -1) + ',"linhas":[');
        let first = true;
        if (item.meta.armazenamento === 'lotes') {
          let last = -1;
          while (true) {
            const batch = await client.query(
              'SELECT sequencia, linhas FROM condvolt_fechamento_lotes WHERE periodo = $1 AND sequencia > $2 ORDER BY sequencia LIMIT 1',
              [periodo, last]
            );
            if (!batch.rows.length) break;
            last = batch.rows[0].sequencia;
            const content = JSON.stringify(batch.rows[0].linhas).slice(1, -1);
            if (!content) continue;
            await write((first ? '' : ',') + content);
            first = false;
          }
        } else {
          await write(JSON.stringify(item.linhas).slice(1, -1));
        }
        await client.query('COMMIT');
        res.end(']}');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (res.headersSent) res.destroy();
        else throw error;
      } finally {
        client.release();
      }
    },
    async saveImport(directory, meta, overwriteToken) {
      await initialize();
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await client.query('CREATE TEMP TABLE importacao_lotes (periodo text, sequencia integer, linhas jsonb) ON COMMIT DROP');
        const lines = readline.createInterface({
          input: fs.createReadStream(path.join(directory, 'rows.ndjson')), crlfDelay: Infinity
        });
        let batch = new Map();
        let count = 0;
        let sequence = 0;
        const flush = async () => {
          for (const [periodo, records] of batch) {
            await client.query('INSERT INTO importacao_lotes VALUES ($1, $2, $3)',
              [periodo, sequence++, JSON.stringify(records)]);
          }
          batch = new Map();
          count = 0;
        };
        try {
          for await (const line of lines) {
            const row = JSON.parse(line);
            const period = row.__data.slice(0, 7);
            if (!batch.has(period)) batch.set(period, []);
            batch.get(period).push(row);
            if (++count >= 250) await flush();
          }
          if (count) await flush();
        } finally {
          lines.close();
        }
        await client.query('SELECT pg_advisory_xact_lock(133071, 1)');
        const keys = meta.months.map(item => item.periodo);
        const { rows: conflicts } = await client.query(
          'SELECT periodo, versao FROM condvolt_fechamentos WHERE periodo = ANY($1::text[]) ORDER BY periodo',
          [keys]
        );
        const token = createHash('sha256').update(JSON.stringify([meta.hash, conflicts])).digest('hex');
        if (conflicts.length && token !== overwriteToken) {
          await client.query('ROLLBACK');
          return { conflicts: conflicts.map(item => item.periodo), overwriteToken: token };
        }
        for (const month of meta.months) {
          const { rows: totals } = await client.query(`
            SELECT COALESCE(sum((row->>'__faturamento')::double precision), 0) AS faturamento,
              COALESCE(sum((row->>'__margemValor')::double precision), 0) AS margem,
              COALESCE(sum((row->>'__custo')::double precision), 0) AS custo,
              COALESCE(sum((row->>'__frete')::double precision), 0) AS frete,
              COALESCE(sum((row->>'__comissaoValor')::double precision), 0) AS comissao,
              count(DISTINCT row->>'__pedido')::integer AS pedidos,
              count(*)::integer AS registros
            FROM importacao_lotes, jsonb_array_elements(linhas) AS row
            WHERE periodo = $1 AND (row->>'__sucata')::boolean = false
          `, [month.periodo]);
          const recordMeta = {
            arquivo: meta.arquivo, aba: meta.aba, headers: meta.headers, colunas: meta.colunas,
            totalLinhas: month.count, totalAnalise: month.count, armazenamento: 'lotes'
          };
          await client.query(`
            INSERT INTO condvolt_fechamentos (periodo, versao, meta, indicadores, linhas)
            VALUES ($1, $2, $3, $4, '[]'::jsonb)
            ON CONFLICT (periodo) DO UPDATE SET versao = EXCLUDED.versao, meta = EXCLUDED.meta,
              indicadores = EXCLUDED.indicadores, linhas = '[]'::jsonb, atualizado_em = now()
          `, [month.periodo, randomUUID(), JSON.stringify(recordMeta), JSON.stringify(totals[0])]);
          await client.query('DELETE FROM condvolt_fechamento_lotes WHERE periodo = $1', [month.periodo]);
          await client.query(
            'INSERT INTO condvolt_fechamento_lotes SELECT periodo, sequencia, linhas FROM importacao_lotes WHERE periodo = $1',
            [month.periodo]);
        }
        await client.query('COMMIT');
        return { saved: keys };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async save(data, fileHash, overwriteToken) {
      const items = preparePeriods(data);
      await initialize();
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(133071, 1)');
        const keys = items.map(item => item.periodo);
        const { rows: conflicts } = await client.query(
          'SELECT periodo, versao FROM condvolt_fechamentos WHERE periodo = ANY($1::text[]) ORDER BY periodo',
          [keys]
        );
        const token = createHash('sha256').update(JSON.stringify([fileHash, conflicts])).digest('hex');
        if (conflicts.length && token !== overwriteToken) {
          await client.query('ROLLBACK');
          return { conflicts: conflicts.map(item => item.periodo), overwriteToken: token };
        }
        for (const item of items) {
          await client.query(`
            INSERT INTO condvolt_fechamentos (periodo, versao, meta, indicadores, linhas)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (periodo) DO UPDATE SET versao = EXCLUDED.versao, meta = EXCLUDED.meta,
              indicadores = EXCLUDED.indicadores, linhas = EXCLUDED.linhas, atualizado_em = now()
          `, [item.periodo, randomUUID(), JSON.stringify(item.meta), JSON.stringify(item.indicadores), JSON.stringify(item.linhas)]);
        }
        await client.query('COMMIT');
        return { saved: keys };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    }
  };
}

function attachHistory(app) {
  if (!process.env.DATABASE_URL) {
    app.get('/api/historico', (req, res) => res.json({ enabled: false }));
    return null;
  }

  const password = process.env.DASHBOARD_PASSWORD;
  const expected = createHash('sha256').update(`condvolt:${password || ''}`).digest();
  const history = createHistory(new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 }));
  app.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (!password) return res.status(503).json({ error: 'Configure DASHBOARD_PASSWORD para ativar o histórico.' });
    if (req.path.startsWith('/api/assistente/computador/') && require('./assistant').workerAuthorized(req)) return next();
    const match = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(req.get('Authorization') || '');
    if (match) {
      const supplied = createHash('sha256').update(Buffer.from(match[1], 'base64')).digest();
      if (timingSafeEqual(supplied, expected)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="Dashboard Condvolt", charset="UTF-8"');
    return res.status(401).json({ error: 'Entre com seu acesso ao dashboard.' });
  });
  app.get('/api/historico', async (req, res) => {
    try {
      res.json({ enabled: true, periods: await history.list() });
    } catch (error) {
      console.error('Falha ao listar fechamentos:', error.code || error.name);
      res.status(503).json({ error: 'Não foi possível acessar o histórico. Verifique a conexão PostgreSQL.' });
    }
  });
  app.get('/api/historico/:periodo', async (req, res) => {
    const { periodo } = req.params;
    if (!periodPattern.test(periodo)) return res.status(400).json({ error: 'Informe o período no formato AAAA-MM.' });
    try {
      await history.streamPeriod(periodo, res);
    } catch (error) {
      console.error('Falha ao carregar fechamento:', error.code || error.name);
      if (!res.headersSent) res.status(503).json({ error: 'Não foi possível carregar o fechamento.' });
    }
  });
  return history;
}

module.exports = { attachHistory, createHistory };
