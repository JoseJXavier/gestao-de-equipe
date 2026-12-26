// Afastamentos: férias, faltas e afastamentos programados (ex.: cirurgia
// com horário). Quem está afastado sai da escala efetiva nos dias/horários
// do afastamento, e o sistema aponta os dias que precisam de substituto.
const router = require('express').Router();
const db = require('../db');
const { registrarAuditoria } = require('../auditoria');
const { carregar } = require('../services/escalaEfetiva');
const { intervaloDatas, nomeDia, dataValida } = require('../services/validacao');
const { funcionarioDaEmpresa } = require('../auth');
const { textoOpcional, idValido } = require('../seguranca');

// GET /api/afastamentos — lista da empresa (filtros: ?setor_id=&funcionario_id=).
router.get('/', async (req, res) => {
  const setor_id = idValido(req.query.setor_id);
  const funcionario_id = idValido(req.query.funcionario_id);
  let sql = `SELECT a.id, a.funcionario_id, f.nome, a.tipo,
                    DATE_FORMAT(a.data_inicio,'%Y-%m-%d') AS data_inicio,
                    DATE_FORMAT(a.data_fim,'%Y-%m-%d') AS data_fim,
                    TIME_FORMAT(a.hora_inicio,'%H:%i') AS hora_inicio,
                    TIME_FORMAT(a.hora_fim,'%H:%i') AS hora_fim, a.motivo
             FROM afastamento a
             JOIN funcionario f ON f.id = a.funcionario_id
             JOIN setor s ON s.id = f.setor_id
             WHERE s.empresa_id = ?`;
  const params = [req.usuario.empresa_id];
  if (setor_id) { sql += ' AND f.setor_id = ?'; params.push(setor_id); }
  if (funcionario_id) { sql += ' AND a.funcionario_id = ?'; params.push(funcionario_id); }
  const [rows] = await db.query(sql + ' ORDER BY a.data_inicio', params);
  res.json(rows);
});

// POST /api/afastamentos — registra férias/falta/afastamento programado
// (com horário opcional, ex.: cirurgia 14h-18h) e devolve os dias em que
// alguém precisa cobrir.
router.post('/', async (req, res) => {
  const funcionario_id = idValido(req.body.funcionario_id);
  const { tipo, data_inicio, data_fim } = req.body;
  const hora_inicio = req.body.hora_inicio || null;
  const hora_fim = req.body.hora_fim || null;
  const motivo = textoOpcional(req.body.motivo, 255);
  if (!funcionario_id || !data_inicio || !data_fim) return res.status(400).json({ erro: 'funcionario_id, data_inicio e data_fim são obrigatórios' });
  if (!dataValida(data_inicio) || !dataValida(data_fim)) return res.status(400).json({ erro: 'Datas inválidas. Use o formato AAAA-MM-DD.' });
  if (!['ferias', 'falta', 'outro'].includes(tipo)) return res.status(400).json({ erro: "tipo deve ser 'ferias', 'falta' ou 'outro'" });
  if (data_fim < data_inicio) return res.status(400).json({ erro: 'A data de fim não pode ser antes da data de início' });
  if (intervaloDatas(data_inicio, data_fim).length > 366) {
    return res.status(400).json({ erro: 'Afastamento de no máximo 366 dias por registro' });
  }
  const horaOk = (h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h);
  if ((hora_inicio && !hora_fim) || (!hora_inicio && hora_fim)) {
    return res.status(400).json({ erro: 'Informe o horário de início e o de fim, ou deixe os dois vazios para afastamento de dias inteiros' });
  }
  if (hora_inicio && (!horaOk(hora_inicio) || !horaOk(hora_fim))) {
    return res.status(400).json({ erro: 'Horário inválido. Use o formato HH:MM.' });
  }
  if (hora_inicio && data_inicio === data_fim && hora_fim <= hora_inicio) {
    return res.status(400).json({ erro: 'No mesmo dia, o horário de fim precisa ser depois do horário de início' });
  }

  const f = await funcionarioDaEmpresa(funcionario_id, req.usuario.empresa_id);
  if (!f) return res.status(404).json({ erro: 'Funcionário não encontrado' });
  const [r] = await db.query(
    'INSERT INTO afastamento (funcionario_id, tipo, data_inicio, data_fim, hora_inicio, hora_fim, motivo) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [funcionario_id, tipo, data_inicio, data_fim, hora_inicio, hora_fim, motivo]);

  // dias em que o afastamento realmente tirou um turno dele (precisam de substituto);
  // afastamento parcial fora do horário do turno não gera cobertura
  const ctx = await carregar(f.setor_id, data_inicio, data_fim);
  const dias_a_cobrir = intervaloDatas(data_inicio, data_fim)
    .map((d) => ({ d, t: ctx.turnoRemovido(funcionario_id, d) }))
    .filter((x) => x.t)
    .map((x) => ({ data: x.d, dia: nomeDia(x.d), turno: ctx.turnos.get(x.t).nome }));
  await registrarAuditoria(req, {
    acao: 'afastamento_criado', entidade: 'afastamento', entidade_id: r.insertId,
    detalhes: { funcionario_id, nome: f.nome, tipo, data_inicio, data_fim, hora_inicio, hora_fim, motivo, dias_a_cobrir: dias_a_cobrir.length },
  });
  res.status(201).json({
    id: r.insertId, dias_a_cobrir,
    proximo_passo: dias_a_cobrir.length
      ? `Veja quem pode cobrir em GET /api/substituicoes/candidatos?funcionario_id=${funcionario_id}&inicio=${data_inicio}&fim=${data_fim}`
      : 'Nenhum dia do afastamento tem turno na escala gerada.',
  });
});

// DELETE /api/afastamentos/:id — apaga um afastamento da empresa (a escala
// efetiva volta a contar a pessoa naqueles dias).
router.delete('/:id', async (req, res) => {
  const [r] = await db.query(
    `DELETE a FROM afastamento a
     JOIN funcionario f ON f.id = a.funcionario_id
     JOIN setor s ON s.id = f.setor_id
     WHERE a.id = ? AND s.empresa_id = ?`,
    [req.params.id, req.usuario.empresa_id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Afastamento não encontrado' });
  await registrarAuditoria(req, { acao: 'afastamento_excluido', entidade: 'afastamento', entidade_id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;
