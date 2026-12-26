// Setores da empresa (ex.: Operacional, Administrativo, Manutenção).
//
// Toda consulta filtra pela empresa de quem está logado
// (req.usuario.empresa_id): setor de outra empresa é como se não existisse
// (responde 404, sem revelar que ele existe).
const router = require('express').Router();
const db = require('../db');
const { registrarAuditoria } = require('../auditoria');
const { texto, idValido } = require('../seguranca');

// GET /api/setores — lista os setores da empresa, em ordem alfabética.
router.get('/', async (req, res) => {
  const [rows] = await db.query(
    'SELECT * FROM setor WHERE empresa_id = ? ORDER BY nome', [req.usuario.empresa_id]);
  res.json(rows);
});

// POST /api/setores — cria um setor na empresa de quem está logado.
router.post('/', async (req, res) => {
  const nome = texto(req.body.nome, 120);
  if (!nome) return res.status(400).json({ erro: 'Informe o nome do setor' });
  // empresa_id do corpo é ignorado de propósito: vale a empresa da sessão
  const [r] = await db.query('INSERT INTO setor (empresa_id, nome) VALUES (?, ?)',
    [req.usuario.empresa_id, nome]);
  await registrarAuditoria(req, { acao: 'setor_criado', entidade: 'setor', entidade_id: r.insertId, detalhes: { nome } });
  res.status(201).json({ id: r.insertId, empresa_id: req.usuario.empresa_id, nome });
});

// PUT /api/setores/:id — renomeia um setor da empresa.
router.put('/:id', async (req, res) => {
  const nome = texto(req.body.nome, 120);
  if (!nome) return res.status(400).json({ erro: 'Informe o nome do setor' });
  const id = idValido(req.params.id);
  if (!id) return res.status(404).json({ erro: 'Setor não encontrado' });
  // Confere a existência antes: renomear para o MESMO nome não altera
  // linha nenhuma no MySQL (affectedRows = 0) e não pode virar 404.
  const [[existe]] = await db.query('SELECT id FROM setor WHERE id = ? AND empresa_id = ?',
    [id, req.usuario.empresa_id]);
  if (!existe) return res.status(404).json({ erro: 'Setor não encontrado' });
  await db.query('UPDATE setor SET nome = ? WHERE id = ? AND empresa_id = ?',
    [nome, id, req.usuario.empresa_id]);
  await registrarAuditoria(req, { acao: 'setor_renomeado', entidade: 'setor', entidade_id: id, detalhes: { nome } });
  res.json({ ok: true });
});

// DELETE /api/setores/:id — só exclui setor sem nenhum dado ligado a ele
// (o banco barra com erro de chave estrangeira se houver funcionários,
// turnos ou cobertura; aí respondemos 409 explicando).
router.delete('/:id', async (req, res) => {
  const id = idValido(req.params.id);
  if (!id) return res.status(404).json({ erro: 'Setor não encontrado' });
  try {
    const [r] = await db.query('DELETE FROM setor WHERE id = ? AND empresa_id = ?',
      [id, req.usuario.empresa_id]);
    if (!r.affectedRows) return res.status(404).json({ erro: 'Setor não encontrado' });
    await registrarAuditoria(req, { acao: 'setor_excluido', entidade: 'setor', entidade_id: id });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ erro: 'Este setor tem funcionários, turnos ou cobertura cadastrados e não pode ser excluído' });
    }
    throw e;
  }
});

module.exports = router;
