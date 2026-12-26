// Administração da empresa: backup, restauração e auditoria.
//
// Tudo aqui exige papel admin (o login já foi conferido pelo servidor e o
// porteiro abaixo confere o papel). Gestor não baixa backup nem vê a
// auditoria. O backup contém hashes de senha: trate como sigiloso.
const router = require('express').Router();
const db = require('../db');
const { conferirSenha } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { exportarEmpresa, restaurarEmpresa } = require('../services/backup');
const { texto, inteiroEntre, criarFreio, responderErro } = require('../seguranca');

// Freio para chutar a senha atual na restauração com uma sessão roubada.
const freioRestaurar = criarFreio({ maximo: 5, janelaMs: 15 * 60 * 1000 });

/** Porteiro: só admin passa (403 para gestor). */
function exigirAdmin(req, res, next) {
  if (req.usuario?.papel !== 'admin') {
    return res.status(403).json({ erro: 'Só o administrador da empresa pode acessar backup, restauração e auditoria' });
  }
  next();
}
// Todas as rotas abaixo passam pelo porteiro de admin:
router.use(exigirAdmin);

// GET /api/admin/backup — baixa o backup JSON da empresa do admin logado.
router.get('/backup', async (req, res) => {
  const backup = await exportarEmpresa(req.usuario.empresa_id);
  await registrarAuditoria(req, {
    acao: 'backup_exportado', entidade: 'empresa', entidade_id: req.usuario.empresa_id,
    detalhes: { funcionarios: backup.dados.funcionarios.length, setores: backup.dados.setores.length },
  });
  const hoje = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="gestao-de-equipe-backup-${hoje}.json"`);
  res.send(JSON.stringify(backup, null, 2));
});

// POST /api/admin/restaurar — substitui os dados da empresa pelo backup.
// Exige digitar RESTAURAR e provar a senha atual: é a operação mais
// destrutiva do sistema, então tem confirmação dupla.
router.post('/restaurar', async (req, res) => {
  const { backup, confirmar, senha_atual } = req.body || {};
  if (confirmar !== 'RESTAURAR') {
    return res.status(400).json({ erro: 'Digite RESTAURAR para confirmar a substituição dos dados da empresa' });
  }
  if (freioRestaurar.bloqueado(String(req.usuario.id))) {
    return res.status(429).json({ erro: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' });
  }
  const [[u]] = await db.query('SELECT senha_hash FROM usuario WHERE id = ? AND empresa_id = ?',
    [req.usuario.id, req.usuario.empresa_id]);
  if (!u || !conferirSenha(typeof senha_atual === 'string' ? senha_atual : '', u.senha_hash)) {
    freioRestaurar.registrar(String(req.usuario.id));
    return res.status(401).json({ erro: 'Senha atual incorreta. A restauração não foi feita.' });
  }
  freioRestaurar.limpar(String(req.usuario.id));
  try {
    const contagens = await restaurarEmpresa(req.usuario.empresa_id, backup, req.usuario.id);
    await registrarAuditoria(req, {
      acao: 'backup_restaurado', entidade: 'empresa', entidade_id: req.usuario.empresa_id,
      detalhes: contagens,
    });
    res.json({ ok: true, contagens });
  } catch (e) {
    // Backup inválido tem mensagem própria para a pessoa; erro de banco
    // vira mensagem genérica (sem vazar detalhe interno).
    responderErro(res, e);
  }
});

// GET /api/admin/auditoria — quem fez o quê na empresa (mais recente
// primeiro). Filtros opcionais: ?acao=login&entidade=usuario&limite=100
router.get('/auditoria', async (req, res) => {
  const limite = inteiroEntre(req.query.limite, 1, 500) ?? 100;
  const params = [req.usuario.empresa_id];
  let sql = `SELECT id, usuario_id, usuario_nome, usuario_email, acao, entidade, entidade_id,
                    detalhes, ip, DATE_FORMAT(criado_em,'%Y-%m-%d %H:%i:%s') AS criado_em
             FROM auditoria WHERE empresa_id = ?`;
  const acao = texto(req.query.acao, 60);
  const entidade = texto(req.query.entidade, 60);
  if (acao) { sql += ' AND acao = ?'; params.push(acao); }
  if (entidade) { sql += ' AND entidade = ?'; params.push(entidade); }
  sql += ' ORDER BY id DESC LIMIT ?';
  params.push(limite);
  const [rows] = await db.query(sql, params);
  res.json(rows.map((r) => ({
    ...r,
    detalhes: (() => { try { return r.detalhes ? JSON.parse(r.detalhes) : null; } catch { return r.detalhes; } })(),
  })));
});

module.exports = router;
