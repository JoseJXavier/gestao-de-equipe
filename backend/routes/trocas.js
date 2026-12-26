// Trocas de folga entre dois funcionários do mesmo setor.
//
// A pede para folgar em D1 (B assume o turno dele) e devolve folga para B
// em D2. O pedido nasce "pendente" e o gestor aprova/recusa/cancela. As
// regras (disponibilidade, descanso, cargo/habilidade...) ficam em
// services/trocas.js; aqui é só o endereço HTTP e o isolamento da empresa.
const router = require('express').Router();
const db = require('../db');
const { registrarAuditoria } = require('../auditoria');
const { carregar } = require('../services/escalaEfetiva');
const { validarTroca, opcoesDeTroca } = require('../services/trocas');
const { addDias, dataValida } = require('../services/validacao');
const { funcionarioDaEmpresa } = require('../auth');
const { texto, idValido } = require('../seguranca');

/** Setor do funcionário, se ele for da empresa; senão undefined. */
async function setorDe(funcionario_id, empresa_id) {
  const f = await funcionarioDaEmpresa(funcionario_id, empresa_id);
  return f?.setor_id;
}

/**
 * Prepara o contexto (escala efetiva) para validar uma troca entre A e B.
 * Devolve null se A não é da empresa, { outroSetor: true } se B não é do
 * mesmo setor, ou { setor, ctx } pronto para validar.
 */
async function contextoDaTroca(A, B, D1, D2, empresa_id) {
  const setor = await setorDe(A, empresa_id);
  if (!setor) return null;
  const fb = await funcionarioDaEmpresa(B, empresa_id);
  if (!fb || fb.setor_id !== setor) return { setor, outroSetor: true };
  const menor = D1 < D2 ? D1 : D2, maior = D1 < D2 ? D2 : D1;
  return { setor, ctx: await carregar(setor, menor, maior) };
}

// GET /api/trocas?setor_id=1&status=pendente — lista as trocas da empresa.
router.get('/', async (req, res) => {
  const setor_id = idValido(req.query.setor_id);
  const status = texto(req.query.status, 20);
  let sql = `SELECT t.id, t.status, t.motivo,
                    DATE_FORMAT(t.data_solicitante,'%Y-%m-%d') AS data_solicitante,
                    DATE_FORMAT(t.data_substituto,'%Y-%m-%d') AS data_substituto,
                    a.id AS solicitante_id, a.nome AS solicitante, b.id AS substituto_id, b.nome AS substituto,
                    t.criada_em, t.decidida_em
             FROM troca t
             JOIN funcionario a ON a.id = t.solicitante_id
             JOIN funcionario b ON b.id = t.substituto_id
             JOIN setor s ON s.id = a.setor_id
             WHERE s.empresa_id = ?`;
  const params = [req.usuario.empresa_id];
  if (setor_id) { sql += ' AND a.setor_id = ?'; params.push(setor_id); }
  if (status) { sql += ' AND t.status = ?'; params.push(status); }
  const [rows] = await db.query(sql + ' ORDER BY t.criada_em DESC', params);
  res.json(rows);
});

// GET /api/trocas/opcoes?funcionario_id=1&data=2026-12-24 — com quem a
// pessoa pode trocar para folgar naquela data, e em quais datas devolve.
router.get('/opcoes', async (req, res) => {
  const funcionario_id = idValido(req.query.funcionario_id);
  const { data } = req.query;
  if (!funcionario_id || !dataValida(data)) return res.status(400).json({ erro: 'funcionario_id e data (AAAA-MM-DD) são obrigatórios' });
  const setor = await setorDe(funcionario_id, req.usuario.empresa_id);
  if (!setor) return res.status(404).json({ erro: 'Funcionário não encontrado' });
  const ctx = await carregar(setor, addDias(data, -14), addDias(data, 14));
  if (!ctx.turnoDe(funcionario_id, data)) {
    return res.status(400).json({ erro: 'O funcionário não trabalha nesse dia, então não há folga para trocar' });
  }
  res.json({ data, opcoes: opcoesDeTroca(ctx, funcionario_id, data) });
});

// POST /api/trocas — pede a troca (fica pendente até o gestor aprovar).
// O motivo é obrigatório: troca sem explicação não entra.
router.post('/', async (req, res) => {
  const solicitante_id = idValido(req.body.solicitante_id);
  const substituto_id = idValido(req.body.substituto_id);
  const { data_solicitante, data_substituto } = req.body;
  const motivo = texto(req.body.motivo, 255);
  if (!solicitante_id || !substituto_id || !dataValida(data_solicitante) || !dataValida(data_substituto)) {
    return res.status(400).json({ erro: 'solicitante_id, substituto_id, data_solicitante, data_substituto e motivo são obrigatórios' });
  }
  const c = await contextoDaTroca(solicitante_id, substituto_id, data_solicitante, data_substituto, req.usuario.empresa_id);
  if (!c) return res.status(404).json({ erro: 'Funcionário não encontrado' });
  if (c.outroSetor) return res.status(400).json({ erro: 'A troca precisa ser entre funcionários do mesmo setor' });
  const v = validarTroca(c.ctx, { A: solicitante_id, B: substituto_id, D1: data_solicitante, D2: data_substituto, motivo });
  if (!v.ok) return res.status(422).json({ erro: 'Troca não permitida', problemas: v.problemas });
  const [r] = await db.query(
    `INSERT INTO troca (solicitante_id, substituto_id, data_solicitante, data_substituto, motivo)
     VALUES (?, ?, ?, ?, ?)`, [solicitante_id, substituto_id, data_solicitante, data_substituto, motivo]);
  await registrarAuditoria(req, {
    acao: 'troca_solicitada', entidade: 'troca', entidade_id: r.insertId,
    detalhes: { solicitante_id, substituto_id, data_solicitante, data_substituto, motivo },
  });
  res.status(201).json({ id: r.insertId, status: 'pendente' });
});

/**
 * Aprova, recusa ou cancela uma troca (mesma lógica, status diferente).
 * Ao aprovar, valida tudo de novo: a escala pode ter mudado desde o pedido.
 */
async function decidir(req, res, novoStatus) {
  const [[t]] = await db.query(
    `SELECT t.id, t.status, t.solicitante_id, t.substituto_id,
            DATE_FORMAT(t.data_solicitante,'%Y-%m-%d') AS d1, DATE_FORMAT(t.data_substituto,'%Y-%m-%d') AS d2, t.motivo
     FROM troca t
     JOIN funcionario a ON a.id = t.solicitante_id
     JOIN setor s ON s.id = a.setor_id
     WHERE t.id = ? AND s.empresa_id = ?`, [req.params.id, req.usuario.empresa_id]);
  if (!t) return res.status(404).json({ erro: 'Troca não encontrada' });
  const permitido = novoStatus === 'cancelada' ? ['pendente', 'aprovada'] : ['pendente'];
  if (!permitido.includes(t.status)) return res.status(409).json({ erro: `Troca já está ${t.status}` });

  if (novoStatus === 'aprovada') {
    // confere de novo: a escala pode ter mudado desde o pedido (inclusive
    // alguém ter trocado de setor, o que invalida a troca)
    const c = await contextoDaTroca(t.solicitante_id, t.substituto_id, t.d1, t.d2, req.usuario.empresa_id);
    if (!c || c.outroSetor) {
      return res.status(422).json({ erro: 'A troca não é mais possível', problemas: ['Funcionário não encontrado neste setor'] });
    }
    const v = validarTroca(c.ctx, { A: t.solicitante_id, B: t.substituto_id, D1: t.d1, D2: t.d2, motivo: t.motivo });
    if (!v.ok) return res.status(422).json({ erro: 'A troca não é mais possível', problemas: v.problemas });
  }
  // A condição de status no UPDATE evita decisão dupla em cliques
  // simultâneos: só quem mudar a linha primeiro decide.
  const [r] = await db.query(
    `UPDATE troca SET status = ?, decidida_em = NOW()
     WHERE id = ? AND status IN (${permitido.map(() => '?').join(', ')})`,
    [novoStatus, t.id, ...permitido]);
  if (!r.affectedRows) return res.status(409).json({ erro: 'Troca já foi decidida' });
  await registrarAuditoria(req, {
    acao: `troca_${novoStatus}`, entidade: 'troca', entidade_id: t.id,
    detalhes: { solicitante_id: t.solicitante_id, substituto_id: t.substituto_id, data_solicitante: t.d1, data_substituto: t.d2 },
  });
  res.json({ id: t.id, status: novoStatus });
}
// Os três botões da tela de trocas:
router.put('/:id/aprovar', (req, res) => decidir(req, res, 'aprovada'));
router.put('/:id/recusar', (req, res) => decidir(req, res, 'recusada'));
router.put('/:id/cancelar', (req, res) => decidir(req, res, 'cancelada'));

module.exports = router;
