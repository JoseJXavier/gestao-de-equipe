// Gerador de escala: o coração do sistema.
//
// montarEscala() é o algoritmo puro (sem banco): recebe turnos, cobertura,
// funcionários, feriados e o período, e devolve as linhas da escala, os
// alertas de cobertura, o resumo por semana e o motivo de cada folga.
// gerar() busca os dados do setor no banco, chama montarEscala() e grava
// o resultado como rascunho versionado, em transação.
//
// A ordem de montagem, semana a semana:
//   1. escalas fixas (administrativo seg-sex etc.);
//   2. cobertura mínima de cada turno (requisitos de cargo/habilidade
//      primeiro, depois o total);
//   3. completar a jornada de quem ficou abaixo da meta da semana.
// Tudo respeitando o regime de cada pessoa (5x2, 6x1, 12x36...), a
// disponibilidade, afastamentos, feriados e o descanso entre turnos.
// Quando não dá para cobrir, gera ALERTA em vez de quebrar regra calado.
const regras = require('../config/regras');

const { addDias, diaSemana, prepararTurno, sequencia, intervaloOk } = require('./validacao');
const { sobrepoeTurno, sobrepoeDia, fracaoDoDia } = require('./afastamento');
const { atendeRequisito } = require('./compatibilidade');
const { erroUsuario } = require('../seguranca');

/** Arredonda para 1 casa decimal (horas não precisam de mais precisão). */
const arred1 = (n) => Math.round(n * 10) / 10;
/** Nome bonito de cada tipo de afastamento, para o motivo da folga. */
const TIPO_AFASTAMENTO = { ferias: 'Férias', falta: 'Falta', outro: 'Afastamento' };

/**
 * Avalia as horas de uma semana contra a meta, descontando férias e
 * feriado com empresa fechada conforme o regime:
 * - 5x2: cada dia útil (seg-sex) de férias reduz meta/5;
 * - 6x1: seg-sáb reduz meta/6;
 * - 12x36: cada dia reduz em média meta/7 (42h -> 6h/dia), e a semana
 *   curta normal de 36h não vira ponto de atenção.
 * Assim, quem ficou abaixo da jornada por férias/feriado NÃO vira erro;
 * só vira quem ficou abaixo até do limiar ajustado. O aviso de jornada
 * abaixo da meta é proposital: é o que o gestor precisa enxergar.
 */
function avaliarSemana({ horas, meta, datas, afastamentos = [], feriados = [], regime = '5x2' }) {
  const regra = regras.regraDoRegime(regime);
  const ferias = afastamentos.filter((a) => a.tipo === 'ferias');
  const feriadosFechados = new Map(
    feriados.filter((f) => f.empresa_fechada).map((f) => [f.data, f]));
  const diasFerias = datas.filter((iso) => ferias.some((a) => sobrepoeDia(a, iso))).length;
  const diasFeriado = datas.filter((iso) => feriadosFechados.has(iso)).length;

  // Fração de dias que justificam desconto, sem contar férias e feriado
  // duas vezes no mesmo dia. Férias parciais pesam proporcionalmente.
  const fracaoJustificada = datas
    .filter((iso) => regra.diasMeta.includes(diaSemana(iso)))
    .reduce((soma, iso) => {
      const fracaoFerias = Math.max(0, ...ferias.map((a) => fracaoDoDia(a, iso)));
      const fracaoFeriado = feriadosFechados.has(iso) ? 1 : 0;
      return soma + Math.max(fracaoFerias, fracaoFeriado);
    }, 0);
  const desconto = arred1(fracaoJustificada * (meta / regra.diasMeta.length));
  const metaAjustada = Math.max(0, arred1(meta - desconto));
  const limiarAtencao = regime === '12x36'
    ? Math.max(0, Math.min(metaAjustada, arred1((regra.minimoSemanalSemAtencao || 36) - desconto)))
    : metaAjustada;
  const abaixo = horas + 1e-9 < meta;
  const ponto = horas + 1e-9 < limiarAtencao;
  return {
    meta_ajustada: metaAjustada,
    limiar_atencao: limiarAtencao,
    desconto_ferias_feriado: desconto,
    dias_ferias: diasFerias,
    dias_feriado: diasFeriado,
    abaixo_da_meta: abaixo,
    justificado_por_ferias: abaixo && !ponto && (diasFerias > 0 || diasFeriado > 0),
    ponto_de_atencao: ponto,
    // Banco de horas da semana: positivo = trabalhou acima da meta ajustada;
    // negativo = ficou devendo horas. No 12x36, +6h numa semana e -6h na
    // seguinte se anulam no ciclo.
    banco_horas_semana: arred1(horas - metaAjustada),
  };
}

// ---------- núcleo do algoritmo (puro: não acessa o banco) ----------
/**
 * Monta a escala do período. Entrada: turnos, cobertura (com requisitos),
 * funcionários (com disponibilidade/escala fixa/afastamentos e os dias
 * trabalhados logo antes do período), inicio (segunda-feira), semanas e
 * feriados. Saída: linhas para gravar, alertas, resumo e motivos de folga.
 */
function montarEscala({ turnos, cobertura, funcionarios, inicio, semanas, feriados = [] }) {
  if (diaSemana(inicio) !== 1) throw erroUsuario('A data de início deve ser uma segunda-feira');

  const T = new Map(turnos.map((t) => [t.id, prepararTurno(t)]));
  const feriadoPorData = new Map(feriados.map((f) => [f.data, f]));
  const empresaFechada = (iso) => Boolean(feriadoPorData.get(iso)?.empresa_fechada);
  const emps = funcionarios.map((f) => ({
    id: f.id,
    nome: f.nome,
    cargo: f.cargo || null,
    habilidades: f.habilidades || null,
    regime: f.regime || '5x2',
    regra: regras.regraDoRegime(f.regime),
    jornada: Number(f.jornada_semanal),
    fixo: f.tipo_escala === 'fixa',
    fixa: new Map((f.fixa || []).map((x) => [x.dia_semana, x.turno_id])),
    disp: new Set((f.disp || []).map((x) => `${x.dia_semana}:${x.turno_id}`)),
    afast: f.afastamentos || [],
    agenda: new Map(), // data -> turno (só dias trabalhados)
    totalDias: 0,
    fimsTrab: 0,
  }));
  // dias trabalhados logo antes do período (para continuar contando sequências)
  for (const f of funcionarios) {
    const e = emps.find((x) => x.id === f.id);
    for (const a of f.anteriores || []) if (T.has(a.turno_id)) e.agenda.set(a.data, T.get(a.turno_id));
  }

  const fixos = emps.filter((e) => e.fixo);
  const rotativos = emps.filter((e) => !e.fixo);
  const alertas = [];
  const resumo = [];

  const afastado = (e, iso, turno) => e.afast.some((a) => sobrepoeTurno(a, iso, turno));
  const atribuir = (e, iso, t) => {
    e.agenda.set(iso, t);
    e.totalDias++;
    const d = diaSemana(iso);
    if (d === 0 || d === 6) e.fimsTrab++;
  };
  const horasNaSemana = (e, sem) => sem.reduce((s, d) => s + (e.agenda.get(d)?.duracao || 0), 0);
  const diasNaSemana = (e, sem) => sem.filter((d) => e.agenda.has(d)).length;
  const meta = (e) => e.jornada;
  const tetoOperacional = (e) => e.regra.tetoSemanalOperacional
    ? Math.max(e.jornada, e.regra.tetoSemanalOperacional)
    : e.jornada;
  const avaliacaoBase = (e, sem) => avaliarSemana({
    horas: 0, meta: meta(e), datas: sem, afastamentos: e.afast, feriados, regime: e.regime,
  });
  // Quanto o gerador tenta completar na semana. No 12x36 ele não força 42h
  // toda semana: 36h é a semana curta normal do rodízio.
  const alvoSemana = (e, sem) => {
    const av = avaliacaoBase(e, sem);
    return e.regime === '12x36' ? av.limiar_atencao : av.meta_ajustada;
  };

  // Motivos pelos quais e não pode pegar o turno t em iso (códigos estáveis;
  // servem tanto para decidir quanto para gravar o motivo da folga).
  function problemasPara(e, iso, t, sem) {
    const p = [];
    if (e.agenda.has(iso)) p.push('ja_trabalha');
    if (empresaFechada(iso)) p.push('feriado_fechado');
    if (afastado(e, iso, t)) p.push('afastamento');
    if (!e.fixo && !e.disp.has(`${diaSemana(iso)}:${t.id}`)) p.push('sem_disponibilidade');
    if (t.duracao > e.regra.maxHorasPorDia) p.push('turno_longo_para_regime');
    if (diasNaSemana(e, sem) + 1 > e.regra.maxDiasPorSemana) p.push('max_dias_semana');
    if (horasNaSemana(e, sem) + t.duracao > tetoOperacional(e) + 1e-9) p.push('teto_semana');
    if (sequencia(e.agenda, iso) > e.regra.maxDiasSeguidos) p.push('dias_seguidos');
    if (!intervaloOk(e.agenda, iso, t, e.regra.intervaloEntreTurnosHoras)) p.push('descanso_insuficiente');
    return p;
  }
  const pode = (e, iso, t, sem) => problemasPara(e, iso, t, sem).length === 0;
  const comparar = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
  const ordenarCandidatos = (lista, sem, fds) => lista.sort((a, b) =>
    comparar(
      [fds ? a.fimsTrab : 0, -(alvoSemana(a, sem) - horasNaSemana(a, sem)), a.totalDias],
      [fds ? b.fimsTrab : 0, -(alvoSemana(b, sem) - horasNaSemana(b, sem)), b.totalDias]
    ));

  for (let w = 0; w < semanas; w++) {
    const sem = Array.from({ length: 7 }, (_, i) => addDias(inicio, w * 7 + i));

    // 1) escalas fixas (ex.: administrativo seg-sex; 6x1 seg-sáb).
    // Respeita feriado fechado, afastamento e limites físicos do regime,
    // mas não corta a jornada fixa cadastrada pelo teto semanal.
    for (const e of fixos) {
      for (const iso of sem) {
        const tid = e.fixa.get(diaSemana(iso));
        if (!tid || !T.has(tid) || empresaFechada(iso)) continue;
        const t = T.get(tid);
        const problemas = problemasPara(e, iso, t, sem)
          .filter((codigo) => !['sem_disponibilidade', 'teto_semana'].includes(codigo));
        if (!problemas.length) atribuir(e, iso, t);
      }
    }

    // 2) cobertura mínima de cada turno, dia a dia.
    // Primeiro os requisitos de cargo/habilidade (ex.: pelo menos 1
    // eletricista no turno), depois o total mínimo do turno.
    for (const iso of sem) {
      if (empresaFechada(iso)) continue;
      const dow = diaSemana(iso);
      const fds = dow === 0 || dow === 6;
      for (const c of cobertura.filter((x) => x.dia_semana === dow)) {
        const t = T.get(c.turno_id);
        if (!t) continue;
        const noTurno = () => emps.filter((e) => e.agenda.get(iso)?.id === t.id);
        for (const req of c.requisitos || []) {
          const jaReq = noTurno().filter((e) => atendeRequisito(e, req)).length;
          const faltamReq = Number(req.qtd_minima || 0) - jaReq;
          if (faltamReq <= 0) continue;
          const cands = ordenarCandidatos(
            rotativos.filter((e) => atendeRequisito(e, req) && pode(e, iso, t, sem)), sem, fds);
          const vagasReq = c.qtd_maxima == null ? faltamReq : Math.max(0, c.qtd_maxima - noTurno().length);
          const atribuidosReq = Math.min(faltamReq, vagasReq, cands.length);
          cands.slice(0, atribuidosReq).forEach((e) => atribuir(e, iso, t));
          if (atribuidosReq < faltamReq) {
            const rotulo = [req.cargo, req.habilidade].filter(Boolean).join(' / ') || 'requisito';
            alertas.push({
              data: iso, turno: t.nome, faltam: faltamReq - atribuidosReq,
              requisito: rotulo,
            });
          }
        }
        const faltam = c.qtd_minima - noTurno().length;
        if (faltam <= 0) continue;
        const cands = ordenarCandidatos(rotativos.filter((e) => pode(e, iso, t, sem)), sem, fds);
        const vagas = c.qtd_maxima == null ? faltam : Math.max(0, c.qtd_maxima - noTurno().length);
        const atribuidos = Math.min(faltam, vagas, cands.length);
        cands.slice(0, atribuidos).forEach((e) => atribuir(e, iso, t));
        if (atribuidos < faltam) {
          alertas.push({ data: iso, turno: t.nome, faltam: faltam - atribuidos });
        }
      }
    }

    // 3) completar a jornada de quem ficou abaixo do alvo da semana
    // (respeitando a lotação máxima do turno quando ela foi definida)
    for (const iso of sem) {
      if (empresaFechada(iso)) continue;
      const dow = diaSemana(iso);
      const doDia = cobertura.filter((x) => x.dia_semana === dow)
        .map((x) => ({ t: T.get(x.turno_id), max: x.qtd_maxima }))
        .filter((x) => x.t)
        .sort((a, b) => b.t.duracao - a.t.duracao);
      const ordem = [...rotativos].sort((a, b) =>
        (alvoSemana(b, sem) - horasNaSemana(b, sem)) - (alvoSemana(a, sem) - horasNaSemana(a, sem)));
      for (const e of ordem) {
        if (alvoSemana(e, sem) - horasNaSemana(e, sem) <= 1e-9) continue;
        const alvo = doDia.find((x) =>
          pode(e, iso, x.t, sem) &&
          (x.max == null || emps.filter((o) => o.agenda.get(iso)?.id === x.t.id).length < x.max));
        if (alvo) atribuir(e, iso, alvo.t);
      }
    }

    // 4) resumo da semana
    for (const e of emps) {
      const horas = arred1(horasNaSemana(e, sem));
      const horasFeriado = arred1(sem
        .filter((d) => feriadoPorData.has(d) && !empresaFechada(d) && e.agenda.has(d))
        .reduce((s, d) => s + e.agenda.get(d).duracao, 0));
      resumo.push({
        funcionario_id: e.id, nome: e.nome, cargo: e.cargo, regime: e.regime,
        semana_inicio: sem[0],
        horas, meta: meta(e), dias_trabalhados: diasNaSemana(e, sem),
        horas_feriado_trabalhado: horasFeriado,
        ...avaliarSemana({
          horas, meta: meta(e), datas: sem, afastamentos: e.afast, feriados, regime: e.regime,
        }),
      });
    }
  }

  // 5) motivo registrado de cada folga do período.
  // É a explicação que a tela do funcionário mostra sem precisar adivinhar:
  // feriado, afastamento, fora da escala fixa, sem disponibilidade, jornada
  // já completa, lotação máxima, regra do regime ou distribuição do gerador.
  const rotuloProblema = {
    turno_longo_para_regime: 'turno mais longo que o regime permite',
    max_dias_semana: 'limite de dias trabalhados na semana do regime',
    teto_semana: 'teto de horas da semana/jornada atingido',
    dias_seguidos: 'limite de dias seguidos do regime',
    descanso_insuficiente: 'descanso mínimo entre turnos',
  };
  const motivosFolga = [];
  for (let i = 0; i < semanas * 7; i++) {
    const iso = addDias(inicio, i);
    const sem = Array.from({ length: 7 }, (_, d) => addDias(inicio, Math.floor(i / 7) * 7 + d));
    const dow = diaSemana(iso);
    for (const e of emps) {
      if (e.agenda.has(iso)) continue;
      let codigo;
      let detalhe;
      const feriado = feriadoPorData.get(iso);
      const afastamentosDia = e.afast.filter((a) => sobrepoeDia(a, iso));
      const turnosPossiveis = e.fixo
        ? [T.get(e.fixa.get(dow))].filter(Boolean)
        : [...T.values()].filter((t) => e.disp.has(`${dow}:${t.id}`));
      const horasSemana = arred1(horasNaSemana(e, sem));
      const alvo = alvoSemana(e, sem);

      if (feriado?.empresa_fechada) {
        codigo = 'feriado';
        detalhe = `Feriado (${feriado.nome}) com a empresa fechada.`;
      } else if (afastamentosDia.length && (!turnosPossiveis.length
          || turnosPossiveis.every((t) => afastado(e, iso, t)))) {
        const a = afastamentosDia[0];
        codigo = 'afastamento';
        detalhe = `${TIPO_AFASTAMENTO[a.tipo] || 'Afastamento'}${a.motivo ? `: ${a.motivo}` : ''}` +
          `${a.hora_inicio ? ` (${String(a.hora_inicio).slice(0, 5)} às ${String(a.hora_fim).slice(0, 5)})` : ''}.`;
      } else if (e.fixo && !e.fixa.has(dow)) {
        codigo = 'fora_escala_fixa';
        detalhe = 'Dia fora da escala fixa cadastrada.';
      } else if (!e.fixo && !turnosPossiveis.length) {
        codigo = 'sem_disponibilidade';
        detalhe = 'Sem disponibilidade cadastrada para este dia da semana.';
      } else if (horasSemana + 1e-9 >= alvo) {
        codigo = 'jornada_completa';
        detalhe = `Jornada da semana já completa (${horasSemana}h de ${alvo}h esperadas no regime ${e.regra.rotulo}).`;
      } else {
        const coberturas = cobertura.filter((c) => c.dia_semana === dow
          && turnosPossiveis.some((t) => t.id === c.turno_id));
        const todosLotados = coberturas.length > 0 && coberturas.every((c) =>
          c.qtd_maxima != null
          && emps.filter((o) => o.agenda.get(iso)?.id === c.turno_id).length >= c.qtd_maxima);
        const problemasPorTurno = turnosPossiveis.map((t) => ({
          turno: t,
          problemas: problemasPara(e, iso, t, sem)
            .filter((codigoProblema) => rotuloProblema[codigoProblema]),
        }));
        if (todosLotados) {
          codigo = 'lotacao_maxima';
          detalhe = `Turno(s) possível(is) já na lotação máxima: ${turnosPossiveis.map((t) => t.nome).join(', ')}.`;
        } else if (problemasPorTurno.length
            && problemasPorTurno.every((x) => x.problemas.length)) {
          const motivos = [...new Set(problemasPorTurno.flatMap((x) => x.problemas))]
            .map((codigoProblema) => rotuloProblema[codigoProblema]);
          codigo = 'regra_regime';
          detalhe = `Não podia assumir os turnos possíveis por: ${motivos.join('; ')}.`;
        } else {
          codigo = 'distribuicao_gerador';
          detalhe = 'Havia disponibilidade, mas a cobertura já estava atendida e a jornada foi distribuída em outros dias pela geração.';
        }
      }
      motivosFolga.push({ funcionario_id: e.id, data: iso, codigo, detalhe });
    }
  }

  // linhas para gravar: todos os dias do período (turno_id null = folga)
  const linhas = [];
  for (const e of emps) {
    for (let i = 0; i < semanas * 7; i++) {
      const iso = addDias(inicio, i);
      linhas.push([e.id, iso, e.agenda.get(iso)?.id ?? null]);
    }
  }
  return { linhas, alertas, resumo, motivos_folga: motivosFolga };
}

// ---------- acesso ao banco ----------
/**
 * Gera e grava a escala de um setor: busca os dados, monta com
 * montarEscala() e grava escala + motivos de folga + rascunho versionado
 * numa transação só (ou grava tudo, ou nada). A versão publicada anterior
 * continua guardada até o gestor publicar a nova.
 */
async function gerar({ setor_id, inicio, semanas, usuario_id = null }) {
  // O banco só é carregado aqui dentro: assim montarEscala/avaliarSemana
  // (puros) podem ser testados sem MySQL e sem as dependências instaladas.
  const db = require('../db');
  const fim = addDias(inicio, semanas * 7 - 1);
  const [turnos] = await db.query('SELECT id, nome, hora_inicio, hora_fim FROM turno WHERE setor_id = ?', [setor_id]);
  const [cobertura] = await db.query('SELECT id, turno_id, dia_semana, qtd_minima, qtd_maxima FROM cobertura WHERE setor_id = ?', [setor_id]);
  const [requisitos] = cobertura.length
    ? await db.query(
      'SELECT id, cobertura_id, cargo, habilidade, qtd_minima FROM cobertura_requisito WHERE cobertura_id IN (?)',
      [cobertura.map((c) => c.id)])
    : [[]];
  for (const c of cobertura) c.requisitos = requisitos.filter((r) => r.cobertura_id === c.id);
  const [funcs] = await db.query(
    `SELECT id, nome, cargo, habilidades, regime, jornada_semanal, tipo_escala
     FROM funcionario WHERE setor_id = ? AND ativo = TRUE`, [setor_id]);
  if (!funcs.length) throw erroUsuario('O setor não tem funcionários ativos');
  const ids = funcs.map((f) => f.id);
  const [[setor]] = await db.query('SELECT empresa_id FROM setor WHERE id = ?', [setor_id]);
  const [feriados] = await db.query(
    `SELECT DATE_FORMAT(data,'%Y-%m-%d') AS data, nome, tipo, empresa_fechada
     FROM feriado WHERE empresa_id = ? AND data BETWEEN ? AND ?`,
    [setor.empresa_id, inicio, fim]);

  const [fixa] = await db.query('SELECT funcionario_id, dia_semana, turno_id FROM escala_fixa WHERE funcionario_id IN (?)', [ids]);
  const [disp] = await db.query('SELECT funcionario_id, dia_semana, turno_id FROM disponibilidade WHERE funcionario_id IN (?)', [ids]);
  const [afast] = await db.query(
    `SELECT funcionario_id, tipo, motivo, DATE_FORMAT(data_inicio,'%Y-%m-%d') AS ini, DATE_FORMAT(data_fim,'%Y-%m-%d') AS fim, TIME_FORMAT(hora_inicio,'%H:%i') AS hora_inicio, TIME_FORMAT(hora_fim,'%H:%i') AS hora_fim
     FROM afastamento WHERE funcionario_id IN (?) AND data_fim >= ? AND data_inicio <= ?`, [ids, inicio, fim]);
  const [ant] = await db.query(
    `SELECT funcionario_id, DATE_FORMAT(data,'%Y-%m-%d') AS data, turno_id FROM escala
     WHERE funcionario_id IN (?) AND data BETWEEN ? AND ? AND turno_id IS NOT NULL`,
    [ids, addDias(inicio, -7), addDias(inicio, -1)]);

  const funcionarios = funcs.map((f) => ({
    ...f,
    fixa: fixa.filter((x) => x.funcionario_id === f.id),
    disp: disp.filter((x) => x.funcionario_id === f.id),
    afastamentos: afast.filter((x) => x.funcionario_id === f.id),
    anteriores: ant.filter((x) => x.funcionario_id === f.id),
  }));

  const resultado = montarEscala({ turnos, cobertura, funcionarios, inicio, semanas, feriados });
  const { linhas, alertas, resumo, motivos_folga: motivosFolga } = resultado;

  const conn = await db.getConnection();
  let publicacao;
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM escala WHERE funcionario_id IN (?) AND data BETWEEN ? AND ?', [ids, inicio, fim]);
    await conn.query('INSERT INTO escala (funcionario_id, data, turno_id) VALUES ?', [linhas]);
    await conn.query(
      'DELETE FROM escala_motivo_folga WHERE funcionario_id IN (?) AND data BETWEEN ? AND ?',
      [ids, inicio, fim]);
    if (motivosFolga.length) {
      await conn.query(
        'INSERT INTO escala_motivo_folga (funcionario_id, data, codigo, detalhe) VALUES ?',
        [motivosFolga.map((m) => [m.funcionario_id, m.data, m.codigo, m.detalhe])]);
    }
    // Toda geração nasce como RASCUNHO versionado. Se já houver uma versão
    // publicada do mesmo período, ela continua guardada como snapshot até
    // o gestor publicar a nova.
    const [[ultima]] = await conn.query(
      `SELECT MAX(versao) AS versao FROM escala_publicacao
       WHERE setor_id = ? AND inicio = ? AND fim = ?`, [setor_id, inicio, fim]);
    const versao = Number(ultima?.versao || 0) + 1;
    const [pub] = await conn.query(
      `INSERT INTO escala_publicacao
         (empresa_id, setor_id, inicio, fim, status, versao, criada_por)
       VALUES (?, ?, ?, ?, 'rascunho', ?, ?)`,
      [setor.empresa_id, setor_id, inicio, fim, versao, usuario_id]);
    const [[publicada]] = await conn.query(
      `SELECT id, versao, publicada_em FROM escala_publicacao
       WHERE setor_id = ? AND inicio = ? AND fim = ? AND status = 'publicada'
       ORDER BY versao DESC LIMIT 1`, [setor_id, inicio, fim]);
    publicacao = {
      id: pub.insertId, status: 'rascunho', versao,
      publicada_anterior: publicada || null,
    };
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return { periodo: { inicio, fim }, alertas, resumo, publicacao };
}

module.exports = { gerar, montarEscala, avaliarSemana };
