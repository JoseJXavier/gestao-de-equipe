// Turnos de um setor (ex.: Manhã 06:00-14:00, Noite 22:00-06:00).
//
// Turno que termina "antes" de começar passa da meia-noite — o gerador
// entende isso (ver prepararTurno). Só enxerga turnos de setores da
// empresa de quem está logado.
const router = require('express').Router();
const db = require('../db');
const { registrarAuditoria } = require('../auditoria');
const { setorDaEmpresa, turnoDaEmpresa } = require('../auth');
const { texto, idValido } = require('../seguranca');

/** Horário válido no formato HH:MM (00:00 a 23:59)? */
const horaValida = (h) => typeof h === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(h);

/**
 * Confere nome e horários de um turno. Devolve { nome, hora_inicio,
 * hora_fim } limpos ou { erro } com a mensagem para a pessoa.
 */
function validarTurno(body) {
  const nome = texto(body.nome, 80);
  const { hora_inicio, hora_fim } = body;
  if (!nome || !hora_inicio || !hora_fim) {
    return { erro: 'nome, hora_inicio e hora_fim são obrigatórios' };
  }
  if (!horaValida(hora_inicio) || !horaValida(hora_fim)) {
    return { erro: 'Horário inválido. Use o formato HH:MM (ex.: 06:00).' };
  }
  if (hora_inicio === hora_fim) {
    return { erro: 'O turno não pode começar e terminar no mesmo horário' };
  }
  return { nome, hora_inicio, hora_fim };
}

// GET /api/turnos?setor_id=1 — turnos da empresa (ou só de um setor).
router.get('/', async (req, res) => {
  const { setor_id } = req.query;
  let sql = `SELECT t.* FROM turno t JOIN setor s ON s.id = t.setor_id
             WHERE s.empresa_id = ?`;
  const params = [req.usuario.empresa_id];
  if (setor_id) { sql += ' AND t.setor_id = ?'; params.push(setor_id); }
  const [rows] = await db.query(sql + ' ORDER BY t.hora_inicio', params);
  res.json(rows);
});

// POST /api/turnos — cria um turno num setor da empresa.
router.post('/', async (req, res) => {
  const setor_id = idValido(req.body.setor_id);
  const v = validarTurno(req.body);
  if (!setor_id) return res.status(400).json({ erro: 'setor_id, nome, hora_inicio e hora_fim são obrigatórios' });
  if (v.erro) return res.status(400).json({ erro: v.erro });
  const { nome, hora_inicio, hora_fim } = v;
  if (!await setorDaEmpresa(setor_id, req.usuario.empresa_id)) {
    return res.status(404).json({ erro: 'Setor não encontrado' });
  }
  const [r] = await db.query(
    'INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (?, ?, ?, ?)',
    [setor_id, nome, hora_inicio, hora_fim]
  );
  await registrarAuditoria(req, { acao: 'turno_criado', entidade: 'turno', entidade_id: r.insertId, detalhes: { setor_id, nome, hora_inicio, hora_fim } });
  res.status(201).json({ id: r.insertId });
});

// PUT /api/turnos/:id — altera nome/horários de um turno da empresa.
router.put('/:id', async (req, res) => {
  const v = validarTurno(req.body);
  if (v.erro) return res.status(400).json({ erro: v.erro });
  const { nome, hora_inicio, hora_fim } = v;
  const turno = await turnoDaEmpresa(req.params.id, req.usuario.empresa_id);
  if (!turno) return res.status(404).json({ erro: 'Turno não encontrado' });
  // O UPDATE repete o filtro da empresa (defesa em profundidade): mesmo se
  // a conferência acima um dia falhar, não altera turno de outra empresa.
  await db.query(
    `UPDATE turno t JOIN setor s ON s.id = t.setor_id
     SET t.nome = ?, t.hora_inicio = ?, t.hora_fim = ?
     WHERE t.id = ? AND s.empresa_id = ?`,
    [nome, hora_inicio, hora_fim, turno.id, req.usuario.empresa_id]);
  await registrarAuditoria(req, { acao: 'turno_atualizado', entidade: 'turno', entidade_id: turno.id, detalhes: { nome, hora_inicio, hora_fim } });
  res.json({ ok: true });
});

// DELETE /api/turnos/:id — exclui se não estiver em uso (cobertura, escala
// ou disponibilidade seguram o turno e respondemos 409).
router.delete('/:id', async (req, res) => {
  const turno = await turnoDaEmpresa(req.params.id, req.usuario.empresa_id);
  if (!turno) return res.status(404).json({ erro: 'Turno não encontrado' });
  try {
    await db.query(
      `DELETE t FROM turno t JOIN setor s ON s.id = t.setor_id
       WHERE t.id = ? AND s.empresa_id = ?`, [turno.id, req.usuario.empresa_id]);
    await registrarAuditoria(req, { acao: 'turno_excluido', entidade: 'turno', entidade_id: turno.id });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({ erro: 'Turno em uso (cobertura, escala ou disponibilidade)' });
    }
    throw e;
  }
});

module.exports = router;
