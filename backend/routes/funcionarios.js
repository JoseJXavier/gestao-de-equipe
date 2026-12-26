// Funcionários da empresa: cadastro, banco de horas e a "tela do
// funcionário" (detalhes com escala, férias e resumo por semana).
//
// "Excluir" funcionário é desativar (ativo = FALSE): o histórico de escalas
// continua existindo. Tudo é filtrado pela empresa de quem está logado —
// funcionário de outra empresa responde 404.
const router = require('express').Router();
const db = require('../db');
const { setorDaEmpresa, funcionarioDaEmpresa } = require('../auth');
const { carregar } = require('../services/escalaEfetiva');
const { avaliarSemana } = require('../services/gerador');
const { intervaloDatas, diaSemana, addDias, dataValida, prepararTurno } = require('../services/validacao');
const { sobrepoeDia, sobrepoeTurno } = require('../services/afastamento');
const regras = require('../config/regras');
const { registrarAuditoria } = require('../auditoria');
const { texto, textoOpcional, idValido, escaparLike } = require('../seguranca');

/**
 * Confere os dados de um funcionário (criar e editar usam a mesma regra).
 * Devolve a mensagem de erro ou null se estiver tudo certo. Também limpa
 * os textos no próprio objeto (tira espaços das pontas e corta o tamanho).
 */
function validar(b) {
  b.nome = texto(b.nome, 120);
  b.cargo = textoOpcional(b.cargo, 80);
  b.habilidades = textoOpcional(b.habilidades, 500);
  b.setor_id = idValido(b.setor_id);
  if (!b.nome || !b.setor_id || !b.jornada_semanal) {
    return 'nome, setor_id e jornada_semanal são obrigatórios';
  }
  const j = Number(b.jornada_semanal);
  if (!Number.isFinite(j) || j < 1 || j > 60) return 'jornada_semanal deve ser um número de horas entre 1 e 60';
  if (!['fixa', 'rotativa'].includes(b.tipo_escala)) {
    return "tipo_escala deve ser 'fixa' ou 'rotativa'";
  }
  if (b.regime && (typeof b.regime !== 'string' || !Object.keys(regras.regimes).includes(b.regime))) {
    return `regime deve ser um de: ${Object.keys(regras.regimes).join(', ')}`;
  }
  if (b.banco_horas_saldo_inicial !== undefined && b.banco_horas_saldo_inicial !== null && b.banco_horas_saldo_inicial !== '') {
    const saldo = Number(b.banco_horas_saldo_inicial);
    if (!Number.isFinite(saldo) || saldo < -1000 || saldo > 1000) return 'banco_horas_saldo_inicial deve ser um número entre -1000 e 1000';
  }
  return null;
}

// GET /api/funcionarios — lista os ativos da empresa, com busca/filtros
// opcionais: ?setor_id=&busca=&cargo=&regime=&tipo_escala=
router.get('/', async (req, res) => {
  const { setor_id, busca, cargo, regime, tipo_escala } = req.query;
  let sql = `SELECT f.*, s.nome AS setor
             FROM funcionario f JOIN setor s ON s.id = f.setor_id
             WHERE f.ativo = TRUE AND s.empresa_id = ?`;
  const params = [req.usuario.empresa_id];
  if (idValido(setor_id)) { sql += ' AND f.setor_id = ?'; params.push(idValido(setor_id)); }
  const termoBusca = texto(busca, 120);
  if (termoBusca) {
    // ESCAPE faz % e _ digitados na busca valerem como letras comuns,
    // não como curingas do LIKE.
    sql += " AND (f.nome LIKE ? ESCAPE '\\\\' OR f.cargo LIKE ? ESCAPE '\\\\' OR f.habilidades LIKE ? ESCAPE '\\\\')";
    const termo = `%${escaparLike(termoBusca)}%`;
    params.push(termo, termo, termo);
  }
  if (texto(cargo, 80)) { sql += ' AND f.cargo = ?'; params.push(texto(cargo, 80)); }
  if (texto(regime, 20)) { sql += ' AND f.regime = ?'; params.push(texto(regime, 20)); }
  if (texto(tipo_escala, 20)) { sql += ' AND f.tipo_escala = ?'; params.push(texto(tipo_escala, 20)); }
  const [rows] = await db.query(sql + ' ORDER BY f.nome', params);
  res.json(rows);
});

// GET /api/funcionarios/:id — um funcionário (inclusive desativado).
router.get('/:id', async (req, res) => {
  const f = await funcionarioDaEmpresa(req.params.id, req.usuario.empresa_id);
  if (!f) return res.status(404).json({ erro: 'Não encontrado' });
  res.json(f);
});

// POST /api/funcionarios — cadastra num setor da empresa.
router.post('/', async (req, res) => {
  const erro = validar(req.body);
  if (erro) return res.status(400).json({ erro });
  const { setor_id, nome, cargo, habilidades, regime, jornada_semanal, tipo_escala } = req.body;
  if (!await setorDaEmpresa(setor_id, req.usuario.empresa_id)) {
    return res.status(404).json({ erro: 'Setor não encontrado' });
  }
  const [r] = await db.query(
    `INSERT INTO funcionario
       (setor_id, nome, cargo, habilidades, regime, jornada_semanal, tipo_escala, banco_horas_saldo_inicial)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [setor_id, nome, cargo, habilidades, regime || '5x2', Number(jornada_semanal), tipo_escala,
      Number(req.body.banco_horas_saldo_inicial || 0)]
  );
  await registrarAuditoria(req, {
    acao: 'funcionario_criado', entidade: 'funcionario', entidade_id: r.insertId,
    detalhes: { nome, cargo, regime: regime || '5x2', jornada_semanal, tipo_escala },
  });
  res.status(201).json({ id: r.insertId });
});

// PUT /api/funcionarios/:id — edita o cadastro (pode trocar de setor,
// desde que o setor novo também seja da empresa).
router.put('/:id', async (req, res) => {
  const erro = validar(req.body);
  if (erro) return res.status(400).json({ erro });
  const { setor_id, nome, cargo, habilidades, regime, jornada_semanal, tipo_escala } = req.body;
  const atual = await funcionarioDaEmpresa(req.params.id, req.usuario.empresa_id);
  if (!atual) return res.status(404).json({ erro: 'Não encontrado' });
  if (!await setorDaEmpresa(setor_id, req.usuario.empresa_id)) {
    return res.status(404).json({ erro: 'Setor não encontrado' });
  }
  // O UPDATE repete o filtro da empresa (defesa em profundidade).
  await db.query(
    `UPDATE funcionario f JOIN setor s ON s.id = f.setor_id
     SET f.setor_id=?, f.nome=?, f.cargo=?, f.habilidades=?, f.regime=?,
         f.jornada_semanal=?, f.tipo_escala=?, f.banco_horas_saldo_inicial=?
     WHERE f.id=? AND s.empresa_id=?`,
    [setor_id, nome, cargo, habilidades, regime || '5x2', Number(jornada_semanal), tipo_escala,
      Number(req.body.banco_horas_saldo_inicial || 0), atual.id, req.usuario.empresa_id]
  );
  await registrarAuditoria(req, {
    acao: 'funcionario_atualizado', entidade: 'funcionario', entidade_id: atual.id,
    detalhes: { nome, cargo, regime: regime || '5x2', jornada_semanal, tipo_escala },
  });
  res.json({ ok: true });
});

// DELETE /api/funcionarios/:id — "excluir" = desativar (mantém o histórico).
router.delete('/:id', async (req, res) => {
  const f = await funcionarioDaEmpresa(req.params.id, req.usuario.empresa_id);
  if (!f) return res.status(404).json({ erro: 'Não encontrado' });
  await db.query(
    `UPDATE funcionario f JOIN setor s ON s.id = f.setor_id
     SET f.ativo = FALSE WHERE f.id = ? AND s.empresa_id = ?`,
    [f.id, req.usuario.empresa_id]);
  await registrarAuditoria(req, {
    acao: 'funcionario_desativado', entidade: 'funcionario', entidade_id: f.id,
    detalhes: { nome: f.nome },
  });
  res.json({ ok: true });
});

// ---------- banco de horas (lançamentos manuais) ----------
// GET /api/funcionarios/:id/banco-horas — saldo e últimos 200 lançamentos.
// O total vem de uma soma no banco (SUM), não da lista exibida: com mais de
// 200 lançamentos, somar só os exibidos daria saldo errado.
router.get('/:id/banco-horas', async (req, res) => {
  const f = await funcionarioDaEmpresa(req.params.id, req.usuario.empresa_id);
  if (!f) return res.status(404).json({ erro: 'Funcionário não encontrado' });
  const [lancamentos] = await db.query(
    `SELECT b.id, DATE_FORMAT(b.data,'%Y-%m-%d') AS data, b.horas, b.tipo, b.motivo,
            u.nome AS criado_por_nome, DATE_FORMAT(b.criado_em,'%Y-%m-%d %H:%i:%s') AS criado_em
     FROM banco_horas_lancamento b LEFT JOIN usuario u ON u.id = b.criado_por
     WHERE b.funcionario_id = ? ORDER BY b.data DESC, b.id DESC LIMIT 200`, [f.id]);
  const [[soma]] = await db.query(
    'SELECT COALESCE(SUM(horas), 0) AS total FROM banco_horas_lancamento WHERE funcionario_id = ?',
    [f.id]);
  const total = Number(soma.total);
  res.json({
    saldo_inicial: Number(f.banco_horas_saldo_inicial || 0),
    total_lancamentos: Math.round(total * 100) / 100,
    saldo_lancamentos: Math.round((Number(f.banco_horas_saldo_inicial || 0) + total) * 100) / 100,
    lancamentos,
  });
});

// POST /api/funcionarios/:id/banco-horas — lança crédito/débito manual.
// Positivo = a empresa deve horas à pessoa; negativo = a pessoa deve.
router.post('/:id/banco-horas', async (req, res) => {
  const f = await funcionarioDaEmpresa(req.params.id, req.usuario.empresa_id);
  if (!f) return res.status(404).json({ erro: 'Funcionário não encontrado' });
  const { data, tipo } = req.body;
  const motivo = textoOpcional(req.body.motivo, 255);
  const horas = Number(req.body.horas);
  if (!dataValida(data) || !Number.isFinite(horas) || horas === 0 || Math.abs(horas) > 200) {
    return res.status(400).json({ erro: 'Informe data e horas diferentes de zero (positivo = crédito, negativo = débito)' });
  }
  if (!['credito', 'debito', 'ajuste', 'feriado', 'hora_extra', 'folga_compensatoria'].includes(tipo)) {
    return res.status(400).json({ erro: 'Tipo de lançamento inválido' });
  }
  const [r] = await db.query(
    `INSERT INTO banco_horas_lancamento (funcionario_id, data, horas, tipo, motivo, criado_por)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [f.id, data, horas, tipo, motivo, req.usuario.id]);
  await registrarAuditoria(req, {
    acao: 'banco_horas_lancado', entidade: 'funcionario', entidade_id: f.id,
    detalhes: { nome: f.nome, data, horas, tipo, motivo },
  });
  res.status(201).json({ id: r.insertId });
});


// Tela do funcionário: cadastro, horários (disponibilidade/escala fixa),
// férias e afastamentos, escala efetiva do período e resumo semana a semana
// (com a meta ajustada pelas férias — ver avaliarSemana no gerador).
// GET /api/funcionarios/:id/detalhes?inicio=2026-12-28&fim=2027-01-24
router.get('/:id/detalhes', async (req, res) => {
  const { inicio, fim } = req.query;
  if (!dataValida(inicio) || !dataValida(fim) || fim < inicio || intervaloDatas(inicio, fim).length > 84) {
    return res.status(400).json({ erro: 'Informe inicio e fim (AAAA-MM-DD), período de até 12 semanas' });
  }
  const [[f]] = await db.query(
    `SELECT f.*, s.nome AS setor_nome
     FROM funcionario f JOIN setor s ON s.id = f.setor_id
     WHERE f.id = ? AND s.empresa_id = ?`,
    [req.params.id, req.usuario.empresa_id]);
  if (!f) return res.status(404).json({ erro: 'Funcionário não encontrado' });

  // O nome da tabela é fixo no código (nunca vem de quem chamou).
  const horariosSql = (tabela) => db.query(
    `SELECT x.dia_semana, x.turno_id, t.nome AS turno, t.hora_inicio, t.hora_fim
     FROM ${tabela} x JOIN turno t ON t.id = x.turno_id
     WHERE x.funcionario_id = ? ORDER BY x.dia_semana, t.hora_inicio`, [f.id]);
  const [[disponibilidade], [escalaFixa], [afastamentos]] = await Promise.all([
    horariosSql('disponibilidade'),
    horariosSql('escala_fixa'),
    db.query(
      `SELECT id, tipo, DATE_FORMAT(data_inicio,'%Y-%m-%d') AS data_inicio,
              DATE_FORMAT(data_fim,'%Y-%m-%d') AS data_fim,
              TIME_FORMAT(hora_inicio,'%H:%i') AS hora_inicio,
              TIME_FORMAT(hora_fim,'%H:%i') AS hora_fim, motivo
       FROM afastamento WHERE funcionario_id = ? ORDER BY data_inicio DESC`, [f.id]),
  ]);
  const afastamentosResumo = afastamentos.map((a) => ({
    tipo: a.tipo, ini: a.data_inicio, fim: a.data_fim,
    hora_inicio: a.hora_inicio, hora_fim: a.hora_fim, motivo: a.motivo,
  }));
  const afastamentoEm = (data) => afastamentosResumo.find((a) => sobrepoeDia(a, data)) || null;
  const [feriados] = await db.query(
    `SELECT DATE_FORMAT(data,'%Y-%m-%d') AS data, nome, tipo, empresa_fechada
     FROM feriado WHERE empresa_id = ? AND data BETWEEN ? AND ?`,
    [req.usuario.empresa_id, inicio, fim]);
  const feriadoPorData = new Map(feriados.map((x) => [x.data, x]));
  const [motivos] = await db.query(
    `SELECT DATE_FORMAT(data,'%Y-%m-%d') AS data, codigo, detalhe
     FROM escala_motivo_folga WHERE funcionario_id = ? AND data BETWEEN ? AND ?`,
    [f.id, inicio, fim]);
  const motivoPorData = new Map(motivos.map((m) => [m.data, m]));
  const [lancamentosBanco] = await db.query(
    `SELECT b.id, DATE_FORMAT(b.data,'%Y-%m-%d') AS data, b.horas, b.tipo, b.motivo,
            u.nome AS criado_por_nome
     FROM banco_horas_lancamento b LEFT JOIN usuario u ON u.id = b.criado_por
     WHERE b.funcionario_id = ? ORDER BY b.data DESC, b.id DESC LIMIT 200`, [f.id]);

  // dias em que existe escala base gerada para ESTE funcionário
  // (separa "folga" de "ainda sem escala" no calendário do mês)
  const [registrosBase] = await db.query(
    `SELECT DATE_FORMAT(data,'%Y-%m-%d') AS data FROM escala
     WHERE funcionario_id = ? AND data BETWEEN ? AND ?`, [f.id, inicio, fim]);
  const datasComRegistro = new Set(registrosBase.map((r) => r.data));

  // escala efetiva do período (base + trocas + substituições + afastamentos);
  // funcionário desativado não entra no contexto, então cai para a base
  let temEscala = false;
  const turnoPorData = new Map();
  const origemPorData = new Map();
  const infoTurno = new Map();
  if (f.ativo) {
    const ctx = await carregar(f.setor_id, inicio, fim);
    temEscala = datasComRegistro.size > 0;
    for (const t of ctx.turnos.values()) infoTurno.set(t.id, t);
    for (const data of intervaloDatas(inicio, fim)) {
      const tid = ctx.turnoDe(f.id, data);
      if (tid) turnoPorData.set(data, tid);
      origemPorData.set(data, ctx.origem.get(`${f.id}|${data}`) || 'base');
    }
  } else {
    const [turnos] = await db.query('SELECT id, nome, hora_inicio, hora_fim FROM turno WHERE setor_id = ?', [f.setor_id]);
    for (const t of turnos) infoTurno.set(t.id, prepararTurno(t));
    const [linhas] = await db.query(
      `SELECT DATE_FORMAT(data,'%Y-%m-%d') AS data, turno_id FROM escala
       WHERE funcionario_id = ? AND data BETWEEN ? AND ?`, [f.id, inicio, fim]);
    temEscala = datasComRegistro.size > 0;
    for (const l of linhas) {
      const t = l.turno_id ? infoTurno.get(l.turno_id) : null;
      if (l.turno_id && !afastamentosResumo.some((a) => sobrepoeTurno(a, l.data, t))) turnoPorData.set(l.data, l.turno_id);
    }
  }
  // Transforma horas com fração (7.5) de volta em "07:30" para a tela.
  const horaTxt = (h) => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  const escala = intervaloDatas(inicio, fim).map((data) => {
    const tid = turnoPorData.get(data) || null;
    const t = tid ? infoTurno.get(tid) : null;
    const afast = afastamentoEm(data);
    const feriado = feriadoPorData.get(data) || null;
    const motivoFolga = motivoPorData.get(data) || null;
    return {
      data,
      dia_semana: diaSemana(data),
      turno_id: tid,
      turno: t ? t.nome : null,
      hora_inicio: t ? horaTxt(t.ini) : null,
      hora_fim: t ? horaTxt(t.fim) : null,
      duracao: t ? Math.round(t.duracao * 10) / 10 : 0,
      origem: feriado?.empresa_fechada && !tid ? 'feriado'
        : !datasComRegistro.has(data) && !tid ? 'sem_escala'
        : origemPorData.get(data) || (afast && !tid ? 'afastamento' : 'base'),
      tem_registro: datasComRegistro.has(data),
      afastamento_tipo: afast ? afast.tipo : null,
      afastamento_hora_inicio: afast ? afast.hora_inicio : null,
      afastamento_hora_fim: afast ? afast.hora_fim : null,
      afastamento_motivo: afast ? afast.motivo : null,
      feriado_nome: feriado ? feriado.nome : null,
      feriado_empresa_fechada: feriado ? Boolean(feriado.empresa_fechada) : false,
      motivo_folga_codigo: motivoFolga ? motivoFolga.codigo : null,
      motivo_folga_detalhe: motivoFolga ? motivoFolga.detalhe : null,
    };
  });

  // resumo por semana (blocos de 7 dias a partir do início do período)
  const resumo = [];
  for (let ini = inicio; ini <= fim; ini = addDias(ini, 7)) {
    const datas = intervaloDatas(ini, addDias(ini, 6) <= fim ? addDias(ini, 6) : fim);
    const dias = escala.filter((e) => datas.includes(e.data));
    const horas = Math.round(dias.reduce((soma, e) => soma + e.duracao, 0) * 10) / 10;
    const meta = Number(f.jornada_semanal);
    resumo.push({
      semana_inicio: ini,
      semana_fim: datas[datas.length - 1],
      horas,
      meta,
      dias_trabalhados: dias.filter((e) => e.turno_id).length,
      folgas: dias.filter((e) => e.tem_registro && !e.turno_id && !e.afastamento_tipo && !e.feriado_empresa_fechada).length,
      dias_afastamento: dias.filter((e) => e.afastamento_tipo).length,
      ...avaliarSemana({ horas, meta, datas, afastamentos: afastamentosResumo, feriados, regime: f.regime || '5x2' }),
    });
  }

  // Total de verdade (a lista acima mostra só os últimos 200 lançamentos).
  const [[somaBanco]] = await db.query(
    'SELECT COALESCE(SUM(horas), 0) AS total FROM banco_horas_lancamento WHERE funcionario_id = ?',
    [f.id]);
  const totalLancamentos = Number(somaBanco.total);
  const variacaoPeriodo = resumo.reduce((soma, r) => soma + Number(r.banco_horas_semana || 0), 0);
  const saldoInicial = Number(f.banco_horas_saldo_inicial || 0);
  res.json({
    funcionario: {
      id: f.id, nome: f.nome, cargo: f.cargo, habilidades: f.habilidades || null,
      regime: f.regime || '5x2', setor_id: f.setor_id, setor_nome: f.setor_nome,
      jornada_semanal: f.jornada_semanal, tipo_escala: f.tipo_escala, ativo: Boolean(f.ativo),
      banco_horas_saldo_inicial: saldoInicial,
    },
    banco_horas: {
      saldo_inicial: saldoInicial,
      total_lancamentos: Math.round(totalLancamentos * 100) / 100,
      saldo_lancamentos: Math.round((saldoInicial + totalLancamentos) * 100) / 100,
      variacao_escala_periodo: Math.round(variacaoPeriodo * 100) / 100,
      saldo_estimado_periodo: Math.round((saldoInicial + totalLancamentos + variacaoPeriodo) * 100) / 100,
      lancamentos: lancamentosBanco,
    },
    feriados,
    horarios: { disponibilidade, escala_fixa: escalaFixa },
    afastamentos,
    periodo: { inicio, fim },
    tem_escala: temEscala,
    escala,
    resumo,
  });
});

module.exports = router;
