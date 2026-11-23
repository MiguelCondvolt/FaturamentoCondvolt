const express = require('express');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(require('compression')());
const history = require('./history').attachHistory(app);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
require('./assistant').attach(app);
app.get('/api/assistente/config', require('./assistant').config);
app.post('/api/assistente', require('./assistant'));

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

require('./import-jobs').attachImports(app, requireUploadPassword, history);

app.listen(PORT, () => console.log(`Dashboard disponível em http://localhost:${PORT}`));
