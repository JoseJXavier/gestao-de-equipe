// Autenticação e isolamento entre empresas.
// - Senha guardada com scrypt + salt (crypto nativo, sem dependência nova).
// - Sessão: token aleatório no cookie HttpOnly; no banco fica só o hash do token,
//   então vazar a tabela de sessões não entrega acesso a ninguém.
// - Toda rota da API (menos /api/auth e /api/ping) passa por exigirLogin e
//   recebe req.usuario = { id, empresa_id, nome, email, papel }.
//   As rotas usam req.usuario.empresa_id para nunca enxergar dados de outra empresa.
const crypto = require('crypto');
const db = require('./db');
const { idValido } = require('./seguranca');

const COOKIE = 'sessao'; // nome do cookie que guarda o token da sessão
const DIAS_SESSAO = 7; // depois disso, a pessoa precisa entrar de novo
const SENHA_MAXIMA = 256; // teto para ninguém travar o servidor com senha gigante

// ---------- senha ----------
/**
 * Transforma a senha num "hash" irreversível para guardar no banco.
 * Cada senha ganha um salt (tempero) aleatório próprio: duas pessoas com a
 * mesma senha têm hashes diferentes, e o banco vazado não revela as senhas.
 * O scrypt é propositalmente lento, para dificultar adivinhação em massa.
 */
function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}
/**
 * Confere se a senha digitada bate com o hash guardado.
 * A comparação final usa timingSafeEqual, que demora o mesmo tempo acertando
 * ou errando — sem isso, um atacante mediria o tempo de resposta para
 * descobrir o hash pedacinho por pedacinho.
 */
function conferirSenha(senha, guardado) {
  if (typeof senha !== 'string' || senha.length > SENHA_MAXIMA) return false;
  const [tipo, salt, hash] = String(guardado || '').split(':');
  if (tipo !== 'scrypt' || !salt || !hash) return false;
  const calculado = crypto.scryptSync(senha, salt, 64);
  const esperado = Buffer.from(hash, 'hex');
  return calculado.length === esperado.length && crypto.timingSafeEqual(calculado, esperado);
}

// Hash de mentira usado quando o e-mail não existe: conferir a senha contra
// ele demora o mesmo que conferir contra um usuário real, então o tempo de
// resposta não entrega quais e-mails têm conta.
const HASH_FALSO = hashSenha(crypto.randomBytes(16).toString('hex'));

// ---------- sessão ----------
// No banco guardamos só o hash do token: quem lê a tabela de sessões não
// consegue montar o cookie de ninguém a partir dela.
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

/** Lê o token de sessão do cookie que o navegador mandou (ou null). */
function lerCookie(req) {
  const bruto = req.headers.cookie || '';
  for (const parte of bruto.split(';')) {
    const [nome, ...resto] = parte.trim().split('=');
    if (nome === COOKIE) {
      try {
        return decodeURIComponent(resto.join('='));
      } catch {
        return null; // cookie malformado = sem sessão, não erro 500
      }
    }
  }
  return null;
}
/**
 * A requisição chegou por HTTPS (ou o ambiente manda tratar como segura)?
 * req.secure já considera o cabeçalho x-forwarded-proto SOMENTE quando
 * TRUST_PROXY=1 está ligado — ler esse cabeçalho direto seria confiar num
 * valor que qualquer cliente pode forjar.
 */
function requisicaoSegura(req) {
  return process.env.COOKIE_SECURE === '1'
    || process.env.NODE_ENV === 'production'
    || Boolean(req?.secure);
}
/**
 * Monta o cabeçalho Set-Cookie da sessão.
 * HttpOnly: o JavaScript da página não lê o token (protege contra roubo por
 * script malicioso). SameSite=Lax: outro site não consegue usar o cookie
 * para mandar comandos aqui (CSRF). Secure: só viaja por HTTPS.
 */
function cookieSessao(token, maxAgeSegundos, req) {
  const partes = [
    `${COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSegundos}`,
  ];
  // Secure automático em produção/HTTPS (atrás de proxy, use TRUST_PROXY=1).
  if (requisicaoSegura(req)) partes.push('Secure');
  return partes.join('; ');
}

/**
 * Cria uma sessão nova: gera um token aleatório, guarda o hash dele no
 * banco e entrega o token no cookie. Cada login gera um token novo
 * (nunca reaproveita o anterior, o que evita "fixação de sessão").
 */
async function criarSessao(res, usuarioId, req) {
  // Faxina oportunista: apaga as sessões vencidas desta pessoa para a
  // tabela não crescer para sempre.
  await db.query('DELETE FROM sessao WHERE usuario_id = ? AND expira_em <= NOW()', [usuarioId]);
  const token = crypto.randomBytes(32).toString('hex');
  const expira = new Date(Date.now() + DIAS_SESSAO * 24 * 60 * 60 * 1000);
  await db.query('INSERT INTO sessao (token_hash, usuario_id, expira_em) VALUES (?, ?, ?)',
    [hashToken(token), usuarioId, expira]);
  res.setHeader('Set-Cookie', cookieSessao(token, DIAS_SESSAO * 24 * 60 * 60, req));
}
/** Logout de verdade: apaga a sessão do banco e limpa o cookie. */
async function encerrarSessao(req, res) {
  const token = lerCookie(req);
  if (token) await db.query('DELETE FROM sessao WHERE token_hash = ?', [hashToken(token)]);
  res.setHeader('Set-Cookie', cookieSessao('', 0, req));
}
/**
 * Quem é o dono da sessão do cookie? Devolve os dados do usuário (com a
 * empresa dele) ou null se não há sessão válida, se ela venceu ou se a
 * conta foi desativada.
 */
async function usuarioDaSessao(req) {
  const token = lerCookie(req);
  if (!token) return null;
  const [[u]] = await db.query(
    `SELECT u.id, u.empresa_id, u.nome, u.email, u.papel, e.nome AS empresa, e.cnpj AS empresa_cnpj
     FROM sessao s
     JOIN usuario u ON u.id = s.usuario_id
     JOIN empresa e ON e.id = u.empresa_id
     WHERE s.token_hash = ? AND s.expira_em > NOW() AND u.ativo = TRUE`,
    [hashToken(token)]);
  return u || null;
}

/**
 * Middleware (porteiro) das rotas da API: barra quem não está logado com
 * erro 401 e, para quem está, anexa req.usuario. É a partir de
 * req.usuario.empresa_id que cada rota filtra os dados da empresa certa.
 */
async function exigirLogin(req, res, next) {
  try {
    const usuario = await usuarioDaSessao(req);
    if (!usuario) return res.status(401).json({ erro: 'Faça login para continuar' });
    req.usuario = usuario;
    next();
  } catch (e) {
    next(e);
  }
}

// ---------- escopo: o registro é da empresa de quem está logado? ----------
// Retornam a linha (ou null). Quem chama responde 404 quando vier null,
// sem revelar se o registro existe em outra empresa.
/** O setor é da empresa? Devolve a linha ou null. */
async function setorDaEmpresa(setor_id, empresa_id) {
  setor_id = idValido(setor_id);
  if (!setor_id) return null;
  const [[s]] = await db.query('SELECT * FROM setor WHERE id = ? AND empresa_id = ?', [setor_id, empresa_id]);
  return s || null;
}
/** O funcionário é de um setor da empresa? Devolve a linha ou null. */
async function funcionarioDaEmpresa(funcionario_id, empresa_id) {
  funcionario_id = idValido(funcionario_id);
  if (!funcionario_id) return null;
  const [[f]] = await db.query(
    `SELECT f.* FROM funcionario f JOIN setor s ON s.id = f.setor_id
     WHERE f.id = ? AND s.empresa_id = ?`,
    [funcionario_id, empresa_id]);
  return f || null;
}
/** O turno é de um setor da empresa? Devolve a linha ou null. */
async function turnoDaEmpresa(turno_id, empresa_id) {
  turno_id = idValido(turno_id);
  if (!turno_id) return null;
  const [[t]] = await db.query(
    `SELECT t.* FROM turno t JOIN setor s ON s.id = t.setor_id
     WHERE t.id = ? AND s.empresa_id = ?`,
    [turno_id, empresa_id]);
  return t || null;
}

module.exports = {
  hashSenha, conferirSenha, HASH_FALSO, SENHA_MAXIMA,
  criarSessao, encerrarSessao, usuarioDaSessao, exigirLogin, hashToken, requisicaoSegura,
  setorDaEmpresa, funcionarioDaEmpresa, turnoDaEmpresa,
};
