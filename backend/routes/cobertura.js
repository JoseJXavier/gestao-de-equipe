// Cobertura do setor: quantas pessoas cada turno precisa em cada dia da
// semana (mínimo e, opcionalmente, máximo), com requisitos de cargo ou
// habilidade dentro dessa cobertura (ex.: pelo menos 1 eletricista).
//
// É a "demanda" que o gerador de escala tenta atender. Setor e turno
// precisam ser da empresa de quem está logado.
const router = require('express').Router();
const db = require('../db');
const { setorDaEmpresa, turnoDaEmpresa } = require('../auth');
const { registrarAuditoria } = require('../auditoria');
const { texto, idValido, inteiroEntre } = require('../seguranca');

// GET /api/cobertura?setor_id=1 — cobertura cadastrada do setor.
router.get('/', async (req, res) => {
  const setor_id = idValido(req.query.setor_id);
  if (!setor_id) return res.status(400).json({ erro: 'setor_id é obrigatório' });
  if (!await setorDaEmpresa(setor_id, req.usuario.empresa_id)) {
    return res.status(404).json({ erro: 'Setor não encontrado' });
  }
  const [rows] = await db.query(
    `SELECT c.*, t.nome AS turno
     FROM cobertura c JOIN turno t ON t.id = c.turno_id
     WHERE c.setor_id = ? ORDER BY c.dia_semana, t.hora_inicio`,
    [setor_id]
  );
  res.json(rows);
});

// PUT /api/cobertura — cria ou atualiza a cobertura de um turno num dia da
// semana (dia_semana: 0 = domingo ... 6 = sábado).
router.put('/', async (req, res) => {
  const setor_id = idValido(req.body.setor_id);
  const turno_id = idValido(req.body.turno_id);
  const dia_semana = inteiroEntre(req.body.dia_semana, 0, 6);
  const qtd_minima = inteiroEntre(req.body.qtd_minima, 1, 999);
  const qtd_maxima = req.body.qtd_maxima == null || req.body.qtd_maxima === ''
    ? null : inteiroEntre(req.body.qtd_maxima, 1, 999);
  if (!setor_id || !turno_id || dia_semana === null || qtd_minima === null) {
    return res.status(400).json({ erro: 'setor_id, turno_id, dia_semana (0 a 6) e qtd_minima (a partir de 1) são obrigatórios' });
  }
  if (req.body.qtd_maxima != null && req.body.qtd_maxima !== '' && qtd_maxima === null) {
    return res.status(400).json({ erro: 'qtd_maxima deve ser um número inteiro a partir de 1' });
  }
  if (qtd_maxima != null && qtd_maxima < qtd_minima) {
    return res.status(400).json({ erro: 'qtd_maxima não pode ser menor que qtd_minima' });
  }
  const turno = await turnoDaEmpresa(turno_id, req.usuario.empresa_id);
  if (!await setorDaEmpresa(setor_id, req.usuario.empresa_id) || !turno || turno.setor_id !== setor_id) {
    return res.status(404).json({ erro: 'Setor ou turno não encontrado' });
  }
  // qtd_maxima é opcional: sem ela, o turno é considerado "preenchido" ao atingir o mínimo
  await db.query(
    `INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE qtd_minima = VALUES(qtd_minima), qtd_maxima = VALUES(qtd_maxima)`,
    [setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima ?? null]
  );
  await registrarAuditoria(req, {
    acao: 'cobertura_atualizada', entidade: 'cobertura', entidade_id: `${turno_id}:${dia_semana}`,
    detalhes: { setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima: qtd_maxima ?? null },
  });
  res.json({ ok: true });
});

// ---------- requisitos de cargo/habilidade dentro da cobertura ----------
// Ex.: no turno Manhã de seg a sex, pelo menos 1 pessoa do cargo Eletricista
// ou com a habilidade Empilhadeira, além do total mínimo do turno.
// GET /api/cobertura/requisitos?setor_id=1 — requisitos de cargo/habilidade.
router.get('/requisitos', async (req, res) => {
  const setor_id = idValido(req.query.setor_id);
  if (!setor_id) return res.status(400).json({ erro: 'setor_id é obrigatório' });
  if (!await setorDaEmpresa(setor_id, req.usuario.empresa_id)) {
    return res.status(404).json({ erro: 'Setor não encontrado' });
  }
  const [rows] = await db.query(
    `SELECT r.id, r.cobertura_id, c.turno_id, t.nome AS turno, c.dia_semana,
            r.cargo, r.habilidade, r.qtd_minima
     FROM cobertura_requisito r
     JOIN cobertura c ON c.id = r.cobertura_id
     JOIN turno t ON t.id = c.turno_id
     WHERE c.setor_id = ? ORDER BY t.hora_inicio, c.dia_semana, r.cargo, r.habilidade`,
    [setor_id]);
  res.json(rows);
});

// POST /api/cobertura/requisitos — salva um requisito para vários dias de
// uma vez. Se ainda não houver cobertura naquele dia/turno, ela é criada
// com o mínimo igual ao do requisito (para o requisito ter onde morar).
router.post('/requisitos', async (req, res) => {
  const setor_id = idValido(req.body.setor_id);
  const turno_id = idValido(req.body.turno_id);
  const dias = Array.isArray(req.body.dias)
    ? [...new Set(req.body.dias.map((d) => inteiroEntre(d, 0, 6)))] : [];
  const cargo = texto(req.body.cargo, 80);
  const habilidade = texto(req.body.habilidade, 80);
  const qtd = inteiroEntre(req.body.qtd_minima, 1, 999);
  if (!setor_id || !turno_id || !dias.length || dias.includes(null)) {
    return res.status(400).json({ erro: 'Informe setor, turno e pelo menos um dia da semana' });
  }
  if (!cargo && !habilidade) {
    return res.status(400).json({ erro: 'Informe o cargo ou a habilidade exigida' });
  }
  if (qtd === null) {
    return res.status(400).json({ erro: 'Quantidade mínima do requisito deve ser um número inteiro a partir de 1' });
  }
  const turno = await turnoDaEmpresa(turno_id, req.usuario.empresa_id);
  if (!await setorDaEmpresa(setor_id, req.usuario.empresa_id) || !turno || turno.setor_id !== setor_id) {
    return res.status(404).json({ erro: 'Setor ou turno não encontrado' });
  }
  // Transação: ou salva o requisito em todos os dias, ou em nenhum
  // (nada de salvar segunda e terça e quebrar na quarta).
  const criados = [];
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    for (const dia of dias) {
      let [[cob]] = await conn.query(
        'SELECT id FROM cobertura WHERE setor_id = ? AND turno_id = ? AND dia_semana = ?',
        [setor_id, turno_id, dia]);
      if (!cob) {
        const [r] = await conn.query(
          'INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES (?, ?, ?, ?, NULL)',
          [setor_id, turno_id, dia, qtd]);
        cob = { id: r.insertId };
      }
      const [r] = await conn.query(
        `INSERT INTO cobertura_requisito (cobertura_id, cargo, habilidade, qtd_minima)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE qtd_minima = VALUES(qtd_minima)`,
        [cob.id, cargo, habilidade, qtd]);
      criados.push({ id: r.insertId, dia_semana: dia, cobertura_id: cob.id });
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  await registrarAuditoria(req, {
    acao: 'cobertura_requisito_salvo', entidade: 'cobertura', entidade_id: turno_id,
    detalhes: { setor_id, turno_id, dias, cargo, habilidade, qtd_minima: qtd },
  });
  res.status(201).json({ ok: true, requisitos: criados });
});

// DELETE /api/cobertura/requisitos/:id — apaga um requisito da empresa.
router.delete('/requisitos/:id', async (req, res) => {
  const [r] = await db.query(
    `DELETE r FROM cobertura_requisito r
     JOIN cobertura c ON c.id = r.cobertura_id
     JOIN setor s ON s.id = c.setor_id
     WHERE r.id = ? AND s.empresa_id = ?`,
    [req.params.id, req.usuario.empresa_id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Requisito não encontrado' });
  await registrarAuditoria(req, {
    acao: 'cobertura_requisito_excluido', entidade: 'cobertura_requisito', entidade_id: req.params.id,
  });
  res.json({ ok: true });
});

// DELETE /api/cobertura/:id — apaga a cobertura de um turno/dia da empresa.
router.delete('/:id', async (req, res) => {
  const [r] = await db.query(
    `DELETE c FROM cobertura c JOIN setor s ON s.id = c.setor_id
     WHERE c.id = ? AND s.empresa_id = ?`,
    [req.params.id, req.usuario.empresa_id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Cobertura não encontrada' });
  await registrarAuditoria(req, {
    acao: 'cobertura_excluida', entidade: 'cobertura', entidade_id: req.params.id,
  });
  res.json({ ok: true });
});

module.exports = router;
