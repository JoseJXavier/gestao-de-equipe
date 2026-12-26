// Servidor do Gestão de equipe: ponto de entrada do backend.
//
// Responsabilidades deste arquivo:
//   1. subir o Express e servir as telas (pasta frontend/);
//   2. aplicar as proteções gerais (cabeçalhos de segurança, CSRF, limite
//      de tamanho do corpo, login obrigatório na API);
//   3. ligar cada grupo de rotas no seu endereço (/api/funcionarios etc.);
//   4. transformar qualquer erro inesperado numa resposta JSON limpa,
//      sem derrubar o servidor e sem vazar detalhe interno.
//
// A regra de negócio mora em backend/routes/ (endereços) e
// backend/services/ (contas e algoritmos). Aqui é só a "portaria".
const path = require('path');
const express = require('express');
const db = require('./db'); // também carrega o .env da raiz do projeto
const { exigirLogin, requisicaoSegura } = require('./auth');
const { protegerContraCsrf } = require('./seguranca');
const regrasTrabalhistas = require('./config/regras');

const app = express();
app.disable('x-powered-by'); // não anunciar "sou Express" para quem sondar
// Atrás de Nginx/Caddy com HTTPS, TRUST_PROXY=1 faz o Express confiar no
// cabeçalho do proxy para saber o IP real e que a conexão é HTTPS.
// Sem proxy, deixe desligado: senão qualquer cliente forja esses dados.
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

// Tamanho máximo do corpo JSON: 100 KB basta para todas as telas. A única
// exceção é restaurar backup (arquivo da empresa inteira), que ganha um
// limite maior só naquele endereço — assim ninguém manda 25 MB para
// qualquer rota tentando travar o servidor.
app.use('/api/admin/restaurar', express.json({ limit: '25mb' }));
app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => { if (req.body === undefined) req.body = {}; next(); }); // chamadas sem corpo não derrubam a rota
// Corpo que não é um objeto (ex.: um número solto) vira objeto vazio, para
// as rotas poderem ler req.body.campo sem quebrar.
app.use((req, res, next) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
  next();
});

// Cabeçalhos de segurança em toda resposta:
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff'); // navegador não "adivinha" o tipo do arquivo
  res.setHeader('X-Frame-Options', 'SAMEORIGIN'); // ninguém embute o sistema num iframe alheio (clickjacking)
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'"); // idem, versão moderna
  res.setHeader('Referrer-Policy', 'same-origin'); // não vaza a URL para outros sites
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (requisicaoSegura(req)) {
    // HSTS: depois da primeira visita HTTPS, o navegador recusa HTTP puro.
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Respostas da API têm dados da empresa: nunca guardar em cache de navegador/proxy.
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
// CSRF: comando que altera dados só é aceito vindo do próprio site
// (segunda camada além do cookie SameSite=Lax — ver backend/seguranca.js).
app.use('/api', protegerContraCsrf);
app.use(express.static(path.join(__dirname, '..', 'frontend'), {
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'), // CSS/JS novo aparece sem Ctrl+F5
}));

// Mostra no terminal cada chamada da API (ajuda a achar erros).
// Só o caminho, sem a parte "?..." da URL: ela pode conter dados sensíveis
// e log não é lugar para eles.
app.use('/api', (req, res, next) => {
  res.on('finish', () => console.log(`${req.method} ${req.baseUrl}${req.path} -> ${res.statusCode}`));
  next();
});

// Login/cadastro são as únicas rotas da API abertas sem sessão (mais o /api/ping, abaixo)
app.use('/api/auth', require('./routes/auth'));

// Daqui para baixo, tudo exige login: req.usuario traz a empresa de quem entrou
// e cada rota filtra os dados por ela (empresas separadas de verdade)
app.use('/api', (req, res, next) => (req.path === '/ping' ? next() : exigirLogin(req, res, next)));

// Cada grupo de rotas no seu endereço (um arquivo por assunto em routes/):
app.use('/api/empresas', require('./routes/empresas'));
app.use('/api/setores', require('./routes/setores'));
app.use('/api/funcionarios', require('./routes/funcionarios'));
app.use('/api/turnos', require('./routes/turnos'));
app.use('/api/cobertura', require('./routes/cobertura'));
app.use('/api/horarios', require('./routes/horarios'));
app.use('/api/escala', require('./routes/escala'));
app.use('/api/afastamentos', require('./routes/afastamentos'));
app.use('/api/trocas', require('./routes/trocas'));
app.use('/api/substituicoes', require('./routes/substituicoes'));
app.use('/api/mudanca-horario', require('./routes/mudancaHorario'));
app.use('/api/feriados', require('./routes/feriados'));
app.use('/api/admin', require('./routes/admin'));

// Regras trabalhistas usadas pelo sistema (a tela usa para avisar quando
// algo passa do limite). Exige login como o resto da API.
app.get('/api/regras', (req, res) => {
  const r = regrasTrabalhistas;
  res.json({
    folgasPorSemana: r.folgasPorSemana, maxDiasSeguidos: r.maxDiasSeguidos, maxHorasPorDia: r.maxHorasPorDia,
    intervaloEntreTurnosHoras: r.intervaloEntreTurnosHoras, tetoSemanal: r.tetoSemanal, regimes: r.regimes,
  });
});

// Teste rápido de conexão com o banco (única rota aberta além do login,
// para monitoramento saber se o sistema está de pé). Não devolve detalhe
// do erro: quem está de fora não precisa saber por que o banco caiu.
app.get('/api/ping', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ ok: true });
  } catch (e) {
    console.error('Ping falhou:', e.message);
    res.status(500).json({ ok: false });
  }
});

// --- Erros em rotas assíncronas -------------------------------------------
// No Express 4, se uma rota "async" lança um erro (ex.: o banco caiu), o
// erro NÃO chega ao tratador de erros abaixo: vira uma promessa rejeitada
// sem dono e derruba o processo inteiro. Para não depender de lembrar de
// try/catch em cada rota, embrulhamos todos os manipuladores já
// registrados: se a promessa rejeitar, o erro vai para o next() e cai no
// tratador final (resposta 500 genérica, servidor de pé).
// (No Express 5 isso já é automático; o embrulho continua inofensivo.)
function embrulharRotasAssincronas(pilha) {
  for (const camada of pilha || []) {
    if (camada.route) {
      for (const sub of camada.route.stack) {
        const original = sub.handle;
        sub.handle = (req, res, next) => Promise.resolve(original(req, res, next)).catch(next);
      }
    } else if (camada.handle?.stack) {
      embrulharRotasAssincronas(camada.handle.stack); // sub-rotas (ex.: horários)
    }
  }
}
embrulharRotasAssincronas(app._router?.stack);

// Endereço de API que não existe.
app.use('/api', (req, res) => {
  res.status(404).json({ erro: 'Rota não encontrada' });
});

// Tratador final de erros: qualquer erro inesperado vira resposta JSON
// (em vez de derrubar o servidor). O detalhe vai só para o log; para quem
// chamou, mensagem genérica — erro de banco revela nomes de tabela e
// outros detalhes que não devem sair daqui.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ erro: 'Dados enviados grandes demais' });
  }
  if (err.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ erro: 'Dados enviados em formato inválido (JSON esperado)' });
  }
  console.error(err);
  return res.status(500).json({ erro: 'Erro interno do servidor. Tente de novo em instantes.' });
});

// Sobe o servidor na porta do .env (PORT) ou 3000.
const port = process.env.PORT || 3000;
const servidor = app.listen(port, () => {
  console.log(`Servidor rodando em http://localhost:${port}`);
  if (process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== '1') {
    console.log('Produção: sirva atrás de HTTPS e defina APP_URL, TRUST_PROXY=1 e COOKIE_SECURE=1 no .env.');
  }
});
// Ao receber ordem de parar (Ctrl+C ou o serviço reiniciando), fecha a
// porta com calma em vez de cortar requisições no meio.
for (const sinal of ['SIGTERM', 'SIGINT']) {
  process.on(sinal, () => servidor.close(() => process.exit(0)));
}
