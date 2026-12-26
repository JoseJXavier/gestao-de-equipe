// Feriados da empresa (nacionais, estaduais, municipais ou da própria
// empresa). Feriado com "empresa fechada" tira todo mundo da escala
// naquele dia e reduz a meta da semana; feriado trabalhado só aparece
// como informação (e conta horas de feriado no balanço).
const router = require('express').Router();
const db = require('../db');
const { registrarAuditoria } = require('../auditoria');
const { dataValida } = require('../services/validacao');
const { texto, idValido, inteiroEntre } = require('../seguranca');
const { feriadosNacionais } = require('../services/feriados');

const TIPOS_FERIADO = ['nacional', 'estadual', 'municipal', 'empresa'];

/**
 * Limpa e valida os dados de um feriado (criar e editar usam a mesma
 * regra). Devolve os campos prontos ou { erro }.
 */
function validarFeriado(body) {
  const nome = texto(body.nome, 120);
  const tipo = body.tipo || 'empresa';
  if (!dataValida(body.data) || !nome) {
    return { erro: 'Informe data (AAAA-MM-DD) e nome do feriado' };
  }
  if (!TIPOS_FERIADO.includes(tipo)) return { erro: 'Tipo de feriado inválido' };
  return {
    data: body.data,
    nome,
    tipo,
    empresa_fechada: body.empresa_fechada === false || body.empresa_fechada === 0 ? 0 : 1,
  };
}

// GET /api/feriados?ano=2026 — feriados da empresa naquele ano.
router.get('/', async (req, res) => {
  const ano = inteiroEntre(req.query.ano, 2000, 2100) ?? new Date().getFullYear();
  const [rows] = await db.query(
    `SELECT id, DATE_FORMAT(data,'%Y-%m-%d') AS data, nome, tipo, empresa_fechada
     FROM feriado WHERE empresa_id = ? AND YEAR(data) = ? ORDER BY data`,
    [req.usuario.empresa_id, ano]);
  res.json(rows);
});

// POST /api/feriados — cadastra um feriado da empresa.
router.post('/', async (req, res) => {
  const v = validarFeriado(req.body);
  if (v.erro) return res.status(400).json({ erro: v.erro });
  const { data, nome, tipo, empresa_fechada } = v;
  try {
    const [r] = await db.query(
      'INSERT INTO feriado (empresa_id, data, nome, tipo, empresa_fechada) VALUES (?, ?, ?, ?, ?)',
      [req.usuario.empresa_id, data, nome, tipo, empresa_fechada]);
    await registrarAuditoria(req, {
      acao: 'feriado_criado', entidade: 'feriado', entidade_id: r.insertId,
      detalhes: { data, nome, tipo, empresa_fechada: Boolean(empresa_fechada) },
    });
    res.status(201).json({ id: r.insertId, data, nome, tipo, empresa_fechada });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Já existe feriado cadastrado nessa data' });
    throw e;
  }
});

// PUT /api/feriados/:id — edita um feriado da empresa.
router.put('/:id', async (req, res) => {
  const v = validarFeriado(req.body);
  if (v.erro) return res.status(400).json({ erro: v.erro });
  const { data, nome, tipo, empresa_fechada } = v;
  const id = idValido(req.params.id);
  if (!id) return res.status(404).json({ erro: 'Feriado não encontrado' });
  try {
    // Confere a existência antes: salvar sem mudar nada não altera linha
    // no MySQL (affectedRows = 0) e não pode virar 404.
    const [[existe]] = await db.query('SELECT id FROM feriado WHERE id = ? AND empresa_id = ?',
      [id, req.usuario.empresa_id]);
    if (!existe) return res.status(404).json({ erro: 'Feriado não encontrado' });
    await db.query(
      'UPDATE feriado SET data = ?, nome = ?, tipo = ?, empresa_fechada = ? WHERE id = ? AND empresa_id = ?',
      [data, nome, tipo, empresa_fechada, id, req.usuario.empresa_id]);
    await registrarAuditoria(req, {
      acao: 'feriado_atualizado', entidade: 'feriado', entidade_id: id,
      detalhes: { data, nome, empresa_fechada: Boolean(empresa_fechada) },
    });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Já existe feriado cadastrado nessa data' });
    throw e;
  }
});

// DELETE /api/feriados/:id — apaga um feriado da empresa.
router.delete('/:id', async (req, res) => {
  const [r] = await db.query(
    'DELETE FROM feriado WHERE id = ? AND empresa_id = ?',
    [req.params.id, req.usuario.empresa_id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Feriado não encontrado' });
  await registrarAuditoria(req, { acao: 'feriado_excluido', entidade: 'feriado', entidade_id: req.params.id });
  res.json({ ok: true });
});

// POST /api/feriados/importar-nacionais — importa os feriados nacionais
// do ano sem sobrescrever o que já foi ajustado (INSERT IGNORE).
router.post('/importar-nacionais', async (req, res) => {
  const ano = req.body.ano == null ? new Date().getFullYear() : inteiroEntre(req.body.ano, 2000, 2100);
  if (ano === null) return res.status(400).json({ erro: 'Ano inválido' });
  let inseridos = 0;
  for (const f of feriadosNacionais(ano)) {
    const [r] = await db.query(
      'INSERT IGNORE INTO feriado (empresa_id, data, nome, tipo, empresa_fechada) VALUES (?, ?, ?, ?, ?)',
      [req.usuario.empresa_id, f.data, f.nome, f.tipo, f.empresa_fechada]);
    inseridos += r.affectedRows;
  }
  await registrarAuditoria(req, {
    acao: 'feriados_nacionais_importados', entidade: 'feriado', detalhes: { ano, inseridos },
  });
  res.json({ ok: true, ano, inseridos });
});

module.exports = router;
module.exports.feriadosNacionais = feriadosNacionais;
