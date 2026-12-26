// Escala EFETIVA = escala base gerada + trocas aprovadas + substituições
// + afastamentos.
//
// A escala base nunca é alterada por esses ajustes: eles são aplicados por
// cima, na leitura. Por isso, depois das datas de uma troca, tudo volta ao
// normal sozinho — e cancelar a troca desfaz o efeito sem tocar na base.
// Ajuste que não encaixa mais na base (ex.: gerou a escala de novo) é
// reportado em "desatualizadas" em vez de aplicado errado.
const { addDias, diaSemana, prepararTurno } = require('./validacao');
const { sobrepoeTurno } = require('./afastamento');
const { atendeRequisito } = require('./compatibilidade');

/**
 * Parte pura (sem banco): monta o "contexto" da escala efetiva a partir
 * das linhas cruas. O contexto responde perguntas como turnoDe(pessoa,
 * data), agenda(pessoa) e afastado(pessoa, data, turno) — é ele que as
 * rotas e as validações de troca/substituição/mudança consultam.
 * Separado do banco para poder ser testado sem MySQL.
 */
function construir(raw, inicio, fim) {
  const turnos = new Map(raw.turnos.map((t) => [t.id, prepararTurno(t)]));
  const funcs = new Map();
  for (const f of raw.funcionarios) {
    funcs.set(f.id, {
      id: f.id, nome: f.nome, cargo: f.cargo || null, habilidades: f.habilidades || null,
      regime: f.regime || '5x2', tipo_escala: f.tipo_escala, jornada_semanal: f.jornada_semanal,
      fixo: f.tipo_escala === 'fixa',
      disp: new Set(raw.disp.filter((x) => x.funcionario_id === f.id).map((x) => `${x.dia_semana}:${x.turno_id}`)),
      afast: raw.afast.filter((x) => x.funcionario_id === f.id),
    });
  }

  const base = new Map([...funcs.keys()].map((id) => [id, new Map()]));
  for (const r of raw.escala) {
    if (r.turno_id && base.has(r.funcionario_id)) base.get(r.funcionario_id).set(r.data, r.turno_id);
  }
  const ef = new Map([...base].map(([id, m]) => [id, new Map(m)]));
  const origem = new Map();
  const removidos = new Map(); // turno que a pessoa teria, mas foi removido por afastamento
  const desatualizadas = [];
  const get = (f, d) => ef.get(f)?.get(d) ?? null;
  const set = (f, d, t) => { if (t) ef.get(f).set(d, t); else ef.get(f).delete(d); };

  // 1) trocas aprovadas
  for (const t of [...raw.trocas].sort((a, b) => a.id - b.id)) {
    const A = t.solicitante_id, B = t.substituto_id, d1 = t.data_solicitante, d2 = t.data_substituto;
    if (!funcs.has(A) || !funcs.has(B)) continue;
    const tA = get(A, d1), tB = get(B, d2);
    if (tA && tB && !get(B, d1) && !get(A, d2)) {
      set(A, d1, null); set(B, d1, tA); set(B, d2, null); set(A, d2, tB);
      for (const k of [`${A}|${d1}`, `${B}|${d1}`, `${B}|${d2}`, `${A}|${d2}`]) origem.set(k, 'troca');
    } else {
      desatualizadas.push({ tipo: 'troca', id: t.id }); // a escala base mudou depois da aprovação
    }
  }
  // 2) substituições
  for (const s of [...raw.substituicoes].sort((a, b) => a.id - b.id)) {
    if (!funcs.has(s.ausente_id) || !funcs.has(s.substituto_id)) continue;
    const t = get(s.ausente_id, s.data);
    if (t && !get(s.substituto_id, s.data)) {
      set(s.ausente_id, s.data, null); set(s.substituto_id, s.data, t);
      origem.set(`${s.substituto_id}|${s.data}`, 'substituicao');
    } else {
      desatualizadas.push({ tipo: 'substituicao', id: s.id });
    }
  }
  // 3) afastamentos (férias, faltas, cirurgia com horário): sai o turno
  // que encosta no afastamento; turno fora do horário continua valendo
  for (const f of funcs.values()) {
    for (const [d, tid] of [...ef.get(f.id)]) {
      if (f.afast.some((a) => sobrepoeTurno(a, d, turnos.get(tid)))) {
        removidos.set(`${f.id}|${d}`, tid);
        set(f.id, d, null); origem.set(`${f.id}|${d}`, 'afastamento');
      }
    }
  }

  // Motivos de folga e feriados indexados para consulta rápida por data.
  const motivosFolga = new Map((raw.motivos_folga || []).map((m) => [`${m.funcionario_id}|${m.data}`, m]));
  const feriados = new Map((raw.feriados || []).map((f) => [f.data, f]));
  const ctx = {
    inicio, fim, turnos, funcs, cobertura: raw.cobertura, base, ef, origem, desatualizadas,
    motivosFolga, feriados,
    temEscala: raw.escala.some((r) => r.data >= inicio && r.data <= fim),
    turnoDe: (f, d) => get(f, d),
    // turno que a pessoa teria no dia, mesmo estando afastada (serve para achar substituto)
    turnoPrevisto: (f, d) => get(f, d) ?? removidos.get(`${f}|${d}`) ?? null,
    agenda: (f) => new Map([...ef.get(f)].map(([d, t]) => [d, turnos.get(t)])), // cópia: pode alterar à vontade
    afastado: (f, d, turno) => funcs.get(f).afast.some((a) => sobrepoeTurno(a, d, turno)),
    // turno que o afastamento tirou da pessoa naquele dia (precisa de cobertura)
    turnoRemovido: (f, d) => removidos.get(`${f}|${d}`) ?? null,
    motivoFolga: (f, d) => motivosFolga.get(`${f}|${d}`) || null,
    feriado: (d) => feriados.get(d) || null,
  };
  return ctx;
}

/**
 * Turnos e requisitos que ficaram abaixo da cobertura mínima no período
 * (a lista de "pendências" da tela). Dia de empresa fechada não cobra
 * cobertura de ninguém.
 */
function descobertos(ctx, inicio, fim) {
  const r = [];
  for (let d = inicio; d <= fim; d = addDias(d, 1)) {
    if (ctx.feriado(d)?.empresa_fechada) continue;
    for (const c of ctx.cobertura.filter((x) => x.dia_semana === diaSemana(d))) {
      const presentes = [...ctx.funcs.values()].filter((f) => ctx.turnoDe(f.id, d) === c.turno_id);
      for (const req of c.requisitos || []) {
        const qtdReq = presentes.filter((f) => atendeRequisito(f, req)).length;
        if (qtdReq < req.qtd_minima) {
          r.push({
            data: d, turno_id: c.turno_id, turno: ctx.turnos.get(c.turno_id)?.nome,
            faltam: req.qtd_minima - qtdReq,
            requisito: [req.cargo, req.habilidade].filter(Boolean).join(' / '),
          });
        }
      }
      if (presentes.length < c.qtd_minima) {
        r.push({
          data: d, turno_id: c.turno_id, turno: ctx.turnos.get(c.turno_id)?.nome,
          faltam: c.qtd_minima - presentes.length,
        });
      }
    }
  }
  return r;
}

/**
 * Carrega do banco tudo que o contexto precisa, com uma folga de 7 dias
 * nas pontas do período: validar descanso e dias seguidos exige enxergar
 * a semana anterior/seguinte, não só o período pedido.
 */
async function carregar(setor_id, inicio, fim) {
  // Banco carregado só aqui: construir/descobertos são puros e testáveis
  // sem MySQL e sem as dependências instaladas.
  const db = require('../db');
  const ini = addDias(inicio, -7), fi = addDias(fim, 7);
  const [turnos] = await db.query('SELECT id, nome, hora_inicio, hora_fim FROM turno WHERE setor_id = ?', [setor_id]);
  const [cobertura] = await db.query('SELECT id, turno_id, dia_semana, qtd_minima, qtd_maxima FROM cobertura WHERE setor_id = ?', [setor_id]);
  const [requisitos] = cobertura.length
    ? await db.query('SELECT id, cobertura_id, cargo, habilidade, qtd_minima FROM cobertura_requisito WHERE cobertura_id IN (?)', [cobertura.map((c) => c.id)])
    : [[]];
  for (const c of cobertura) c.requisitos = requisitos.filter((r) => r.cobertura_id === c.id);
  const [funcionarios] = await db.query(
    'SELECT id, nome, cargo, habilidades, regime, jornada_semanal, tipo_escala FROM funcionario WHERE setor_id = ? AND ativo = TRUE', [setor_id]);
  const vazio = { turnos, cobertura, funcionarios, disp: [], afast: [], escala: [], trocas: [], substituicoes: [], motivos_folga: [], feriados: [] };
  if (!funcionarios.length) return construir(vazio, inicio, fim);
  const ids = funcionarios.map((f) => f.id);

  const [disp] = await db.query('SELECT funcionario_id, dia_semana, turno_id FROM disponibilidade WHERE funcionario_id IN (?)', [ids]);
  const [afast] = await db.query(
    `SELECT funcionario_id, tipo, DATE_FORMAT(data_inicio,'%Y-%m-%d') AS ini, DATE_FORMAT(data_fim,'%Y-%m-%d') AS fim, TIME_FORMAT(hora_inicio,'%H:%i') AS hora_inicio, TIME_FORMAT(hora_fim,'%H:%i') AS hora_fim
     FROM afastamento WHERE funcionario_id IN (?) AND data_fim >= ? AND data_inicio <= ?`, [ids, ini, fi]);
  const [trocas] = await db.query(
    `SELECT id, solicitante_id, substituto_id,
            DATE_FORMAT(data_solicitante,'%Y-%m-%d') AS data_solicitante,
            DATE_FORMAT(data_substituto,'%Y-%m-%d') AS data_substituto
     FROM troca WHERE status = 'aprovada' AND solicitante_id IN (?)
       AND ((data_solicitante BETWEEN ? AND ?) OR (data_substituto BETWEEN ? AND ?))`, [ids, ini, fi, ini, fi]);
  const [substituicoes] = await db.query(
    `SELECT id, ausente_id, substituto_id, DATE_FORMAT(data,'%Y-%m-%d') AS data
     FROM substituicao WHERE ausente_id IN (?) AND data BETWEEN ? AND ?`, [ids, ini, fi]);

  // a escala base precisa cobrir também as datas das trocas que tocam a janela
  let de = ini, ate = fi;
  for (const t of trocas) for (const d of [t.data_solicitante, t.data_substituto]) { if (d < de) de = d; if (d > ate) ate = d; }
  const [escala] = await db.query(
    `SELECT funcionario_id, DATE_FORMAT(data,'%Y-%m-%d') AS data, turno_id
     FROM escala WHERE funcionario_id IN (?) AND data BETWEEN ? AND ?`, [ids, de, ate]);

  const [motivos_folga] = await db.query(
    `SELECT funcionario_id, DATE_FORMAT(data,'%Y-%m-%d') AS data, codigo, detalhe
     FROM escala_motivo_folga WHERE funcionario_id IN (?) AND data BETWEEN ? AND ?`, [ids, de, ate]);
  const [[setor]] = await db.query('SELECT empresa_id FROM setor WHERE id = ?', [setor_id]);
  const [feriados] = await db.query(
    `SELECT DATE_FORMAT(data,'%Y-%m-%d') AS data, nome, tipo, empresa_fechada
     FROM feriado WHERE empresa_id = ? AND data BETWEEN ? AND ?`, [setor.empresa_id, de, ate]);

  return construir({
    turnos, cobertura, funcionarios, disp, afast, escala, trocas, substituicoes,
    motivos_folga, feriados,
  }, inicio, fim);
}

module.exports = { construir, carregar, descobertos };
