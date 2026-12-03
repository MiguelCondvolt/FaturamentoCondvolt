const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { fork } = require('node:child_process');
const readline = require('node:readline');
const { once } = require('node:events');
const multer = require('multer');
const { maxUploadMb, maxUploadBytes } = require('./upload-config');

const jobs = new Map();
let active = false;

async function cleanup(job) {
  jobs.delete(job.id);
  await fs.promises.rm(job.directory, { recursive: true, force: true });
}

async function write(res, data) {
  if (res.destroyed) throw new Error('Conexão encerrada.');
  if (!res.write(data)) await once(res, 'drain');
}

async function streamDataset(res, job) {
  const { meta } = job;
  const { hash, invalidDates, invalidExamples, months, ...data } = meta;
  res.type('json');
  await write(res, JSON.stringify(data).slice(0, -1) + ',"linhas":[');
  const lines = readline.createInterface({ input: fs.createReadStream(path.join(job.directory, 'rows.ndjson')), crlfDelay: Infinity });
  let first = true;
  try {
    for await (const line of lines) {
      await write(res, (first ? '' : ',') + line);
      first = false;
    }
    res.end(']}');
  } finally {
    lines.close();
  }
}

function attachImports(app, requireUploadPassword, history) {
  app.get('/api/importacao/config', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ maxUploadMb, maxUploadBytes });
  });
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, req.importJob.directory),
      filename: (req, file, cb) => cb(null, 'source' + path.extname(file.originalname).toLowerCase())
    }),
    limits: { fileSize: maxUploadBytes, files: 1, fields: 1 },
    fileFilter: (req, file, cb) => cb(null, ['.xlsx', '.xls'].includes(path.extname(file.originalname).toLowerCase()))
  }).single('arquivo');

  app.post('/api/importar', requireUploadPassword, async (req, res) => {
    if (active) return res.status(429).json({ error: 'Já existe uma importação em andamento. Aguarde a conclusão.' });
    active = true;
    let job;
    try {
      const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'condvolt-import-'));
      job = { id: randomUUID(), directory, state: 'processing', progress: 0, created: Date.now() };
      req.importJob = job;
      upload(req, res, async error => {
        if (error || !req.file) {
          active = false;
          await cleanup(job);
          return res.status(error?.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
            .json({ error: error?.code === 'LIMIT_FILE_SIZE' ? `O arquivo excede o limite de ${maxUploadMb} MB.` : 'Selecione um arquivo Excel .xlsx ou .xls válido.' });
        }
        jobs.set(job.id, job);
        const worker = fork(path.join(__dirname, 'import-worker.js'), [
          req.file.path, directory, path.extname(req.file.originalname).toLowerCase(), req.file.originalname
        ], { execArgv: ['--max-old-space-size=180'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
        const timeout = setTimeout(() => worker.kill(), 30 * 60_000);
        worker.on('message', message => {
          if (message.memoryMiB) {
            job.combinedPeakMiB = Math.max(job.combinedPeakMiB || 0,
              message.memoryMiB + Math.round(process.memoryUsage().rss / 1048576));
          }
          if (message.progress) job.progress = message.progress;
          if (message.error) job.error = message.error;
          if (message.done) {
            job.progress = message.total;
            job.peakMemoryMiB = message.peakMemoryMiB;
          }
        });
        worker.on('error', () => { job.error = 'Não foi possível iniciar a leitura do Excel.'; });
        worker.on('exit', async code => {
          clearTimeout(timeout);
          try {
            if (code !== 0 || job.error) throw new Error(job.error || 'A leitura excedeu os recursos disponíveis. Salve a planilha como .xlsx e tente importar um período menor.');
            job.meta = JSON.parse(await fs.promises.readFile(path.join(directory, 'meta.json'), 'utf8'));
            if (history && job.meta.invalidDates) {
              throw new Error(`Há ${job.meta.invalidDates} linha(s) sem data válida. Confira as linhas ${job.meta.invalidExamples.join(', ')}.`);
            }
            job.state = 'ready';
            console.log(`Importação lida: ${job.progress} registros; pico amostrado do servidor + leitor ${job.combinedPeakMiB || job.peakMemoryMiB} MiB.`);
          } catch (failure) {
            job.error = failure.message;
            job.state = 'failed';
          } finally {
            active = false;
            await fs.promises.unlink(req.file.path).catch(() => {});
            if (job.state === 'failed') await fs.promises.rm(directory, { recursive: true, force: true }).catch(() => {});
          }
        });
        res.status(202).json({ jobId: job.id });
      });
    } catch {
      active = false;
      if (job) await cleanup(job).catch(() => {});
      res.status(500).json({ error: 'Não foi possível preparar a importação.' });
    }
  });

  app.get('/api/importacoes/:id', requireUploadPassword, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'A importação expirou ou o servidor reiniciou. Importe novamente.' });
    res.json({ state: job.state, progress: job.progress, error: job.error, result: job.result });
  });

  app.post('/api/importacoes/:id/concluir', requireUploadPassword, async (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'Importação expirada. Se o servidor reiniciou, confira o histórico antes de reenviar.' });
    if (job.state === 'done' && !job.result?.conflicts) return res.json(job.result);
    if (job.state === 'failed') return res.status(422).json({ error: job.error });
    if (!['ready', 'done'].includes(job.state) || (job.state === 'done' && !job.result?.conflicts) || active) return res.status(409).json({ error: 'Aguarde a conclusão da importação em andamento.' });
    active = true;
    job.state = 'saving';
    job.result = undefined;
    res.status(202).json({ jobId: job.id });
    (async () => {
      try {
        job.result = history
          ? await history.saveImport(job.directory, job.meta, req.body?.overwriteToken)
          : { session: true };
        if (!job.result.conflicts && !job.result.session) {
          await fs.promises.rm(job.directory, { recursive: true, force: true }).catch(() => {});
        }
        active = false;
        job.state = 'done';
      } catch (error) {
        console.error('Falha ao salvar importação:', error.code || error.name);
        job.error = 'A gravação falhou e foi desfeita. Importe novamente.';
        job.state = 'failed';
      } finally {
        active = false;
      }
    })();
  });

  app.get('/api/importacoes/:id/dados', requireUploadPassword, async (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job?.result?.session || job.state !== 'done') return res.status(404).json({ error: 'Dados da importação indisponíveis.' });
    try {
      await streamDataset(res, job);
      await cleanup(job);
    } catch {
      if (!res.headersSent) res.status(500).json({ error: 'Falha ao transmitir a planilha.' });
      else res.destroy();
    }
  });

  setInterval(() => {
    for (const job of jobs.values()) {
      if (Date.now() - job.created > 30 * 60_000 && !['processing', 'saving'].includes(job.state)) {
        cleanup(job).catch(() => {});
      }
    }
  }, 60_000).unref();
}

module.exports = { attachImports };
