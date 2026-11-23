const base = (process.env.DASHBOARD_URL || '').replace(/\/$/, '');
const token = process.env.AI_WORKER_TOKEN;
const model = process.env.OLLAMA_MODEL || 'qwen2.5:3b';
const ollama = 'http://127.0.0.1:11434';
let ready = false;
let stopped = false;

if (!token || !/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base)) {
  console.error('Configure DASHBOARD_URL com o endereço HTTPS do site e AI_WORKER_TOKEN com a mesma senha de conexão definida no Render.');
  process.exit(1);
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function presence() {
  const response = await fetch(base + '/api/assistente/computador/presenca', {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json', 'X-Worker-Token': token },
    body: JSON.stringify({ ready })
  });
  if (!response.ok) throw new Error(response.status === 403 ? 'A senha AI_WORKER_TOKEN não confere com o Render.' : 'O site não aceitou a conexão. HTTP ' + response.status);
}

async function checkModel() {
  const response = await fetch(ollama + '/api/tags', { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('Abra o aplicativo Ollama.');
  const data = await response.json();
  if (!data.models?.some(item => item.name === model || item.model === model)) {
    throw new Error(`Baixe o modelo pelo comando: ollama pull ${model}`);
  }
}

async function answerJob(job) {
  let result;
  try {
    const response = await fetch(ollama + '/api/chat', {
      method: 'POST', signal: AbortSignal.timeout(140_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, messages: job.messages, stream: false, format: job.schema,
        options: { temperature: 0, num_ctx: 8192, num_predict: 2500 }
      })
    });
    if (!response.ok) throw new Error('O Ollama não processou a pergunta.');
    const payload = await response.json();
    if (!payload.done || payload.done_reason === 'length') throw new Error('Resposta incompleta.');
    result = JSON.parse(payload.message.content);
  } catch {
    console.error('A interpretação não foi concluída. Confira o Ollama e o modelo.');
    ready = false;
  }
  const response = await fetch(base + '/api/assistente/computador/resultado/' + job.id, {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    headers: { 'Content-Type': 'application/json', 'X-Worker-Token': token },
    body: JSON.stringify({ claim: job.claim, result })
  });
  if (!response.ok && response.status !== 409) throw new Error('Não foi possível devolver a resposta ao site.');
}

const heartbeat = setInterval(() => presence().catch(() => {}), 10_000);
process.on('SIGINT', () => {
  stopped = true;
  ready = false;
  clearInterval(heartbeat);
  presence().catch(() => {}).finally(() => process.exit(0));
});
(async () => {
  while (!stopped) {
    try {
      if (!ready) {
        await checkModel();
        ready = true;
        await presence();
        console.log('IA conectada. Mantenha este terminal e o Ollama abertos.');
      }
      const response = await fetch(base + '/api/assistente/computador/proxima', {
        signal: AbortSignal.timeout(25_000), headers: { 'X-Worker-Token': token }
      });
      if (response.status === 204) continue;
      if (!response.ok) throw new Error('Confira a conexão com o site. HTTP ' + response.status);
      await answerJob(await response.json());
    } catch (error) {
      ready = false;
      console.error(error.message || 'Conexão interrompida. Tentando novamente em 5 segundos.');
      await pause(5000);
    }
  }
})();
