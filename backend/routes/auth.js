// Cadastro de empresa + primeiro usuário, login, logout e "quem sou eu".
// Cada conta pertence a UMA empresa; todos os dados do sistema são filtrados
// pela empresa de quem está logado (ver backend/auth.js).
const router = require('express').Router();
const db = require('../db');
const crypto = require('crypto');
const {
  hashSenha, conferirSenha, HASH_FALSO, SENHA_MAXIMA,
  criarSessao, encerrarSessao, usuarioDaSessao, hashToken,
} = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { cnpjValido, formatarCnpj } = require('../cnpj');
const { texto, idValido, criarFreio } = require('../seguranca');

/** E-mail tem cara de e-mail? (conferência simples de formato) */
const emailValido = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
/** Dados do usuário que podem ir para a tela (nunca o hash da senha). */
const publico = (u) => ({ id: u.id, nome: u.nome, email: u.email, papel: u.papel, empresa_id: u.empresa_id, empresa: u.empresa, empresa_cnpj: u.empresa_cnpj || null });
/** Senha aceitável para criar/trocar: texto de 8 a 256 caracteres. */
const senhaAceitavel = (senha) => typeof senha === 'string'
  && senha.length >= 8 && senha.length <= SENHA_MAXIMA;

// Freios contra abuso (ver criarFreio em backend/seguranca.js):
const freioLogin = criarFreio({ maximo: 10, janelaMs: 15 * 60 * 1000 }); // 10 erros/15min por IP+e-mail
const freioCadastro = criarFreio({ maximo: 20, janelaMs: 60 * 60 * 1000 }); // 20 contas/hora por IP
const freioRedefinicao = criarFreio({ maximo: 5, janelaMs: 60 * 60 * 1000 }); // 5 pedidos/hora por IP+e-mail
const freioTrocaSenha = criarFreio({ maximo: 10, janelaMs: 15 * 60 * 1000 }); // chutar a senha atual logado

// POST /api/auth/registrar — cria a empresa e o primeiro usuário (admin da
// empresa), já entra logado. Empresa e usuário nascem juntos numa transação:
// ou os dois são criados, ou nenhum (nada de empresa órfã sem dono).
router.post('/registrar', async (req, res) => {
  if (freioCadastro.bloqueado(req.ip)) {
    return res.status(429).json({ erro: 'Muitas contas criadas a partir daqui. Aguarde um pouco e tente de novo.' });
  }
  const empresaNome = texto(req.body.empresa, 120);
  const cnpj = formatarCnpj(texto(req.body.cnpj, 20));
  const nome = texto(req.body.nome, 120);
  const email = texto(req.body.email, 254).toLowerCase();
  const senha = req.body.senha;
  if (!empresaNome || !texto(req.body.cnpj, 20) || !nome || !email || !senha) {
    return res.status(400).json({ erro: 'Informe empresa, CNPJ, seu nome, e-mail e senha' });
  }
  if (!cnpj || !cnpjValido(cnpj)) return res.status(400).json({ erro: 'CNPJ inválido. Confira os números digitados.' });
  if (!emailValido(email)) return res.status(400).json({ erro: 'E-mail inválido' });
  if (!senhaAceitavel(senha)) return res.status(400).json({ erro: 'A senha precisa ter pelo menos 8 caracteres' });
  freioCadastro.registrar(req.ip);

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [emp] = await conn.query('INSERT INTO empresa (nome, cnpj) VALUES (?, ?)', [empresaNome, cnpj]);
    const [usr] = await conn.query(
      'INSERT INTO usuario (empresa_id, nome, email, senha_hash, papel) VALUES (?, ?, ?, ?, ?)',
      [emp.insertId, nome, email, hashSenha(senha), 'admin']);
    await conn.commit();
    await criarSessao(res, usr.insertId, req);
    await registrarAuditoria(
      { ...req, usuario: { id: usr.insertId, empresa_id: emp.insertId, nome, email } },
      { acao: 'empresa_registrada', entidade: 'empresa', entidade_id: emp.insertId, detalhes: { empresa: empresaNome, cnpj } });
    res.status(201).json({ usuario: { id: usr.insertId, nome, email, papel: 'admin', empresa_id: emp.insertId, empresa: empresaNome, empresa_cnpj: cnpj } });
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') {
      const detalhe = String(e.sqlMessage || e.message || '');
      if (/cnpj/i.test(detalhe)) return res.status(409).json({ erro: 'Já existe uma empresa cadastrada com esse CNPJ. Faça login ou confira o número.' });
      return res.status(409).json({ erro: 'Já existe uma conta com esse e-mail. Faça login.' });
    }
    throw e;
  } finally {
    conn.release();
  }
});

// POST /api/auth/entrar — login com e-mail e senha; cria a sessão (cookie).
router.post('/entrar', async (req, res) => {
  const email = texto(req.body.email, 254).toLowerCase();
  const senha = typeof req.body.senha === 'string' ? req.body.senha : '';
  if (!email || !senha) return res.status(400).json({ erro: 'Informe e-mail e senha' });
  const chave = `${req.ip}:${email}`;
  if (freioLogin.bloqueado(chave)) {
    return res.status(429).json({ erro: 'Muitas tentativas erradas. Aguarde alguns minutos e tente de novo.' });
  }
  const [[u]] = await db.query(
    `SELECT u.*, e.nome AS empresa, e.cnpj AS empresa_cnpj FROM usuario u JOIN empresa e ON e.id = u.empresa_id
     WHERE u.email = ? AND u.ativo = TRUE`, [email]);
  // Mesma resposta E mesmo tempo para e-mail inexistente e senha errada:
  // sem conta, conferimos contra um hash falso só para demorar igual.
  // Assim ninguém descobre quais e-mails têm conta.
  const senhaConfere = conferirSenha(senha, u ? u.senha_hash : HASH_FALSO);
  if (!u || !senhaConfere) {
    freioLogin.registrar(chave);
    if (u) {
      await registrarAuditoria(
        { ...req, usuario: { id: u.id, empresa_id: u.empresa_id, nome: u.nome, email: u.email } },
        { acao: 'login_falhou', entidade: 'usuario', entidade_id: u.id });
    }
    return res.status(401).json({ erro: 'E-mail ou senha incorretos' });
  }
  freioLogin.limpar(chave); // entrou: zera os erros anteriores
  await criarSessao(res, u.id, req);
  req.usuario = publico(u);
  await registrarAuditoria(req, { acao: 'login', entidade: 'usuario', entidade_id: u.id });
  res.json({ usuario: publico(u) });
});

// POST /api/auth/sair — logout: apaga a sessão no banco e limpa o cookie.
router.post('/sair', async (req, res) => {
  const u = await usuarioDaSessao(req).catch(() => null);
  await encerrarSessao(req, res);
  if (u) {
    req.usuario = publico(u);
    await registrarAuditoria(req, { acao: 'logout', entidade: 'usuario', entidade_id: u.id });
  }
  res.json({ ok: true });
});

// GET /api/auth/eu — "quem sou eu": a tela chama ao abrir para saber se há
// alguém logado e de qual empresa.
router.get('/eu', async (req, res) => {
  const u = await usuarioDaSessao(req);
  if (!u) return res.status(401).json({ erro: 'Faça login para continuar' });
  res.json({ usuario: publico(u) });
});


// ---------- recuperação e troca de senha ----------
// Token aleatório de 1 hora; no banco fica só o hash. O link pode ir por
// e-mail via EMAIL_WEBHOOK_URL (POST JSON para seu provedor/automação) ou
// ser gerado pelo administrador na tela de usuários e passado manualmente.
/**
 * Cria o token de redefinição de senha (vale 1 hora, uso único). No banco
 * fica só o hash; o token de verdade só existe no link entregue à pessoa.
 * Pedir um link novo invalida o anterior ainda não usado.
 */
async function criarTokenRedefinicao(usuarioId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expira = new Date(Date.now() + 60 * 60 * 1000);
  await db.query('DELETE FROM redefinicao_senha WHERE usuario_id = ? AND usado_em IS NULL', [usuarioId]);
  await db.query(
    'INSERT INTO redefinicao_senha (token_hash, usuario_id, expira_em) VALUES (?, ?, ?)',
    [hashToken(token), usuarioId, expira]);
  return { token, expira_em: expira.toISOString() };
}
/**
 * Monta o link de redefinição. APP_URL (no .env) é o endereço público do
 * sistema; sem ele o link sai relativo (funciona colado no navegador já
 * aberto no sistema, mas não num e-mail).
 */
function linkRedefinicao(token) {
  const base = String(process.env.APP_URL || '').replace(/\/$/, '');
  return `${base}/login.html?redefinir=${token}`;
}
/**
 * Envia o link por e-mail através de um webhook (EMAIL_WEBHOOK_URL no
 * .env): faz um POST JSON para o provedor/automação que a empresa usar
 * (n8n, Make, serviço de e-mail...). Sem webhook configurado, devolve
 * false e o caminho é o admin gerar o link na tela de usuários.
 * O endereço vem da configuração do servidor, nunca de quem chamou a rota.
 */
async function enviarEmailRedefinicao(usuario, token) {
  const url = process.env.EMAIL_WEBHOOK_URL;
  if (!url) return false;
  const link = linkRedefinicao(token);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.EMAIL_WEBHOOK_TOKEN
          ? { Authorization: `Bearer ${process.env.EMAIL_WEBHOOK_TOKEN}` } : {}),
      },
      body: JSON.stringify({
        para: usuario.email,
        nome: usuario.nome,
        assunto: 'Redefinição de senha — Gestão de equipe',
        texto: `Olá, ${usuario.nome}. Para criar uma nova senha, abra este link em até 1 hora: ${link}\n\nSe não foi você que pediu, ignore esta mensagem.`,
        link,
      }),
      signal: ctrl.signal,
    });
    return resp.ok;
  } catch (e) {
    console.error('Falha ao enviar e-mail de redefinição:', e.message);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// POST /api/auth/esqueci-senha — pede o link de redefinição por e-mail.
router.post('/esqueci-senha', async (req, res) => {
  const email = texto(req.body.email, 254).toLowerCase();
  // Resposta sempre igual, exista ou não a conta (não entrega e-mails cadastrados).
  const resposta = {
    ok: true,
    mensagem: 'Se esse e-mail tiver conta, enviaremos um link de redefinição válido por 1 hora. Se o e-mail não chegar, peça ao administrador da empresa para gerar o link em Cadastros > Usuários e segurança.',
  };
  if (!emailValido(email)) return res.json(resposta);
  const chave = `${req.ip}:${email}`;
  if (freioRedefinicao.bloqueado(chave)) return res.json(resposta);
  freioRedefinicao.registrar(chave);

  // Responde ANTES de procurar a conta e enviar o e-mail: se esperássemos,
  // a resposta demoraria mais quando a conta existe (envio de e-mail) e o
  // tempo entregaria quais e-mails estão cadastrados. O trabalho continua
  // em segundo plano; falha nele vai para o log, não para quem pediu.
  res.json(resposta);
  (async () => {
    const [[u]] = await db.query(
      'SELECT id, empresa_id, nome, email FROM usuario WHERE email = ? AND ativo = TRUE', [email]);
    if (!u) return;
    const { token } = await criarTokenRedefinicao(u.id);
    const enviado = await enviarEmailRedefinicao(u, token);
    await registrarAuditoria(
      { ...req, usuario: { id: u.id, empresa_id: u.empresa_id, nome: u.nome, email: u.email } },
      { acao: 'redefinicao_senha_solicitada', entidade: 'usuario', entidade_id: u.id, detalhes: { email_enviado: enviado } });
  })().catch((e) => console.error('Falha ao processar pedido de redefinição:', e.message));
});

// POST /api/auth/redefinir-senha — troca a senha usando o token do link.
router.post('/redefinir-senha', async (req, res) => {
  const token = texto(req.body.token, 200);
  const novaSenha = req.body.nova_senha || req.body.senha;
  if (!token) return res.status(400).json({ erro: 'Link de redefinição inválido' });
  if (!senhaAceitavel(novaSenha)) return res.status(400).json({ erro: 'A nova senha precisa ter pelo menos 8 caracteres' });
  const [[r]] = await db.query(
    `SELECT r.token_hash, u.id, u.empresa_id, u.nome, u.email
     FROM redefinicao_senha r JOIN usuario u ON u.id = r.usuario_id
     WHERE r.token_hash = ? AND r.usado_em IS NULL AND r.expira_em > NOW() AND u.ativo = TRUE`,
    [hashToken(token)]);
  if (!r) return res.status(400).json({ erro: 'Link expirado ou já usado. Peça um novo link de redefinição.' });
  // Transação: marcar o token como usado, trocar a senha e derrubar as
  // sessões antigas acontecem juntos. A condição "usado_em IS NULL" no
  // UPDATE garante que o mesmo link não seja usado duas vezes ao mesmo
  // tempo (só uma das tentativas consegue marcar).
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [uso] = await conn.query(
      'UPDATE redefinicao_senha SET usado_em = NOW() WHERE token_hash = ? AND usado_em IS NULL',
      [r.token_hash]);
    if (!uso.affectedRows) {
      await conn.rollback();
      return res.status(400).json({ erro: 'Link expirado ou já usado. Peça um novo link de redefinição.' });
    }
    await conn.query('UPDATE usuario SET senha_hash = ? WHERE id = ?', [hashSenha(novaSenha), r.id]);
    await conn.query('DELETE FROM sessao WHERE usuario_id = ?', [r.id]); // derruba sessões antigas
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  await registrarAuditoria(
    { ...req, usuario: { id: r.id, empresa_id: r.empresa_id, nome: r.nome, email: r.email } },
    { acao: 'senha_redefinida', entidade: 'usuario', entidade_id: r.id });
  res.json({ ok: true, mensagem: 'Senha redefinida. Faça login com a nova senha.' });
});

// POST /api/auth/trocar-senha — quem está logado troca a própria senha
// (precisa provar que sabe a atual; as outras sessões são encerradas).
router.post('/trocar-senha', async (req, res) => {
  const u = await usuarioDaSessao(req);
  if (!u) return res.status(401).json({ erro: 'Faça login para continuar' });
  if (freioTrocaSenha.bloqueado(String(u.id))) {
    return res.status(429).json({ erro: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' });
  }
  const atual = typeof req.body.senha_atual === 'string' ? req.body.senha_atual : '';
  const nova = req.body.nova_senha;
  if (!senhaAceitavel(nova)) return res.status(400).json({ erro: 'A nova senha precisa ter pelo menos 8 caracteres' });
  if (nova === atual) return res.status(400).json({ erro: 'A nova senha precisa ser diferente da atual' });
  const [[linha]] = await db.query('SELECT senha_hash FROM usuario WHERE id = ?', [u.id]);
  if (!linha || !conferirSenha(atual, linha.senha_hash)) {
    freioTrocaSenha.registrar(String(u.id));
    return res.status(401).json({ erro: 'Senha atual incorreta' });
  }
  freioTrocaSenha.limpar(String(u.id));
  await db.query('UPDATE usuario SET senha_hash = ? WHERE id = ?', [hashSenha(nova), u.id]);
  await db.query('DELETE FROM sessao WHERE usuario_id = ?', [u.id]);
  await criarSessao(res, u.id, req); // mantém esta sessão, derruba as outras
  req.usuario = publico(u);
  await registrarAuditoria(req, { acao: 'senha_trocada', entidade: 'usuario', entidade_id: u.id });
  res.json({ ok: true, mensagem: 'Senha trocada. Outras sessões foram encerradas.' });
});

// ---------- usuários da mesma empresa (só admin gerencia) ----------
// Estas rotas ficam sob /api/auth, então conferem a sessão aqui dentro.
/**
 * Confere se quem chamou está logado E é admin da empresa. Devolve o
 * usuário ou null (já tendo respondido 401/403). Papéis do sistema:
 * admin gerencia usuários, backup e auditoria; gestor usa o resto.
 */
async function exigirAdmin(req, res) {
  const u = await usuarioDaSessao(req);
  if (!u) { res.status(401).json({ erro: 'Faça login para continuar' }); return null; }
  if (u.papel !== 'admin') {
    res.status(403).json({ erro: 'Só o administrador da empresa pode gerenciar usuários' });
    return null;
  }
  return u;
}

// GET /api/auth/usuarios — lista os usuários da empresa do admin logado.
router.get('/usuarios', async (req, res) => {
  const admin = await exigirAdmin(req, res);
  if (!admin) return;
  const [rows] = await db.query(
    'SELECT id, nome, email, papel, ativo, criado_em FROM usuario WHERE empresa_id = ? ORDER BY nome',
    [admin.empresa_id]);
  res.json(rows);
});

// POST /api/auth/usuarios — cria outro usuário NA MESMA empresa do admin
// logado (o empresa_id do corpo é ignorado: vale o da sessão).
router.post('/usuarios', async (req, res) => {
  const admin = await exigirAdmin(req, res);
  if (!admin) return;
  const nome = texto(req.body.nome, 120);
  const email = texto(req.body.email, 254).toLowerCase();
  const senha = req.body.senha;
  const papel = req.body.papel === 'admin' ? 'admin' : 'gestor';
  if (!nome || !email || !senha) return res.status(400).json({ erro: 'Informe nome, e-mail e senha do novo usuário' });
  if (!emailValido(email)) return res.status(400).json({ erro: 'E-mail inválido' });
  if (!senhaAceitavel(senha)) return res.status(400).json({ erro: 'A senha precisa ter pelo menos 8 caracteres' });
  try {
    const [r] = await db.query(
      'INSERT INTO usuario (empresa_id, nome, email, senha_hash, papel) VALUES (?, ?, ?, ?, ?)',
      [admin.empresa_id, nome, email, hashSenha(senha), papel]);
    req.usuario = admin;
    await registrarAuditoria(req, {
      acao: 'usuario_criado', entidade: 'usuario', entidade_id: r.insertId,
      detalhes: { nome, email, papel },
    });
    res.status(201).json({ id: r.insertId, nome, email, papel, empresa_id: admin.empresa_id });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Já existe uma conta com esse e-mail' });
    throw e;
  }
});

// DELETE /api/auth/usuarios/:id — desativar = a pessoa não entra mais e as
// sessões dela caem na hora. Só dentro da empresa do admin.
router.delete('/usuarios/:id', async (req, res) => {
  const admin = await exigirAdmin(req, res);
  if (!admin) return;
  const alvoId = idValido(req.params.id);
  if (!alvoId) return res.status(404).json({ erro: 'Usuário não encontrado' });
  if (alvoId === admin.id) {
    return res.status(400).json({ erro: 'Você não pode desativar a própria conta' });
  }
  const [r] = await db.query(
    'UPDATE usuario SET ativo = FALSE WHERE id = ? AND empresa_id = ?',
    [alvoId, admin.empresa_id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Usuário não encontrado' });
  await db.query('DELETE FROM sessao WHERE usuario_id = ?', [alvoId]);
  req.usuario = admin;
  await registrarAuditoria(req, {
    acao: 'usuario_desativado', entidade: 'usuario', entidade_id: alvoId,
  });
  res.json({ ok: true });
});

// POST /api/auth/usuarios/:id/link-redefinicao — o admin gera um link de
// redefinição para passar manualmente ao usuário (útil enquanto o envio de
// e-mail não está configurado). O link vale 1 hora e fica na auditoria que
// ele foi gerado (sem o token, claro).
router.post('/usuarios/:id/link-redefinicao', async (req, res) => {
  const admin = await exigirAdmin(req, res);
  if (!admin) return;
  const alvoId = idValido(req.params.id);
  if (!alvoId) return res.status(404).json({ erro: 'Usuário não encontrado ou desativado' });
  const [[u]] = await db.query(
    'SELECT id, nome, email FROM usuario WHERE id = ? AND empresa_id = ? AND ativo = TRUE',
    [alvoId, admin.empresa_id]);
  if (!u) return res.status(404).json({ erro: 'Usuário não encontrado ou desativado' });
  const { token, expira_em } = await criarTokenRedefinicao(u.id);
  req.usuario = admin;
  await registrarAuditoria(req, {
    acao: 'link_redefinicao_gerado', entidade: 'usuario', entidade_id: u.id,
    detalhes: { email: u.email },
  });
  res.json({ link: linkRedefinicao(token), expira_em, usuario: { id: u.id, nome: u.nome, email: u.email } });
});

module.exports = router;
