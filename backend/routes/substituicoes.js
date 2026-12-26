// Substituições: quem cobre o turno de quem está ausente (férias, falta).
//
// Diferente da troca, aqui não há "devolução": o substituto assume o dia e
// pronto. As regras (mesmo cargo/habilidades, disponibilidade, descanso)
// ficam em services/substituicoes.js.
const router = require('express').Router();
const db = require('../db');
const { registrarAuditoria } = require('../auditoria');
const { carregar } = require('../services/escalaEfetiva');
const { candidatos, problemasDeSubstituicao } = require('../services/substituicoes');
const { funcionarioDaEmpresa, setorDaEmpresa } = require('../auth');
const { intervaloDatas, dataValida } = require('../services/validacao');
const { textoOpcional, idValido } = require('../seguranca');

/** Setor do funcionário, se ele for da empresa; senão undefined. */
async function setorDe(id, empresa_id) {
  const f = await funcionarioDaEmpresa(id, empresa_id);
  return f?.setor_id;
}

// GET /api/substituicoes/candidatos — quem pode cobrir um funcionário no
// período. Aceita ?funcionario_id=1&inicio=2026-12-21&fim=2026-12-27 ou
// simplesmente ?afastamento_id=3 (usa as datas do afastamento).
router.get('/candidatos', async (req, res) => {
  let funcionario_id = idValido(req.query.funcionario_id);
  let { inicio, fim } = req.query;
  const afastamento_id = idValido(req.query.afastamento_id);
  if (afastamento_id) {
    const [[a]] = await db.query(
      `SELECT a.funcionario_id, DATE_FORMAT(a.data_inicio,'%Y-%m-%d') AS ini, DATE_FORMAT(a.data_fim,'%Y-%m-%d') AS fim
       FROM afastamento a
       JOIN funcionario f ON f.id = a.funcionario_id
       JOIN setor s ON s.id = f.setor_id
       WHERE a.id = ? AND s.empresa_id = ?`, [afastamento_id, req.usuario.empresa_id]);
    if (!a) return res.status(404).json({ erro: 'Afastamento não encontrado' });
    funcionario_id = a.funcionario_id; inicio = a.ini; fim = a.fim;
  }
  if (!funcionario_id || !dataValida(inicio) || !dataValida(fim) || fim < inicio
      || intervaloDatas(inicio, fim).length > 366) {
    return res.status(400).json({ erro: 'Informe funcionario_id, inicio e fim válidos (ou afastamento_id)' });
  }
  const setor = await setorDe(funcionario_id, req.usuario.empresa_id);
  if (!setor) return res.status(404).json({ erro: 'Funcionário não encontrado' });
  const ctx = await carregar(setor, inicio, fim);
  res.json(candidatos(ctx, funcionario_id, inicio, fim));
});

// GET /api/substituicoes?setor_id=1&inicio=&fim= — substituições registradas.
router.get('/', async (req, res) => {
  const setor_id = idValido(req.query.setor_id);
  const inicio = dataValida(req.query.inicio) ? req.query.inicio : '2000-01-01';
  const fim = dataValida(req.query.fim) ? req.query.fim : '2999-12-31';
  if (!setor_id) return res.status(400).json({ erro: 'setor_id é obrigatório' });
  if (!await setorDaEmpresa(setor_id, req.usuario.empresa_id)) {
    return res.status(404).json({ erro: 'Setor não encontrado' });
  }
  const [rows] = await db.query(
    `SELECT s.id, DATE_FORMAT(s.data,'%Y-%m-%d') AS data, s.motivo,
            a.id AS ausente_id, a.nome AS ausente, b.id AS substituto_id, b.nome AS substituto
     FROM substituicao s JOIN funcionario a ON a.id = s.ausente_id JOIN funcionario b ON b.id = s.substituto_id
     WHERE a.setor_id = ? AND s.data BETWEEN ? AND ? ORDER BY s.data`,
    [setor_id, inicio, fim]);
  res.json(rows);
});

// POST /api/substituicoes — registra que o substituto cobre o ausente
// naquela data (validando tudo de novo na hora de gravar).
router.post('/', async (req, res) => {
  const ausente_id = idValido(req.body.ausente_id);
  const substituto_id = idValido(req.body.substituto_id);
  const { data } = req.body;
  const motivo = textoOpcional(req.body.motivo, 255);
  if (!ausente_id || !substituto_id || !dataValida(data)) return res.status(400).json({ erro: 'ausente_id, substituto_id e data (AAAA-MM-DD) são obrigatórios' });
  const setor = await setorDe(ausente_id, req.usuario.empresa_id);
  if (!setor) return res.status(404).json({ erro: 'Funcionário não encontrado' });
  const b = await funcionarioDaEmpresa(substituto_id, req.usuario.empresa_id);
  if (!b || b.setor_id !== setor) return res.status(400).json({ erro: 'O substituto precisa ser do mesmo setor' });
  const ctx = await carregar(setor, data, data);
  const problemas = problemasDeSubstituicao(ctx, ausente_id, substituto_id, data);
  if (problemas.length) return res.status(422).json({ erro: 'Substituição não permitida', problemas });
  try {
    const [r] = await db.query('INSERT INTO substituicao (ausente_id, substituto_id, data, motivo) VALUES (?, ?, ?, ?)',
      [ausente_id, substituto_id, data, motivo]);
    await registrarAuditoria(req, {
      acao: 'substituicao_registrada', entidade: 'substituicao', entidade_id: r.insertId,
      detalhes: { ausente_id, substituto_id, data, motivo },
    });
    res.status(201).json({ id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Esse dia já tem substituto registrado' });
    throw e;
  }
});

// DELETE /api/substituicoes/:id — desfaz uma substituição da empresa.
router.delete('/:id', async (req, res) => {
  const [r] = await db.query(
    `DELETE sub FROM substituicao sub
     JOIN funcionario f ON f.id = sub.ausente_id
     JOIN setor s ON s.id = f.setor_id
     WHERE sub.id = ? AND s.empresa_id = ?`,
    [req.params.id, req.usuario.empresa_id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Substituição não encontrada' });
  await registrarAuditoria(req, { acao: 'substituicao_excluida', entidade: 'substituicao', entidade_id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;
