// Testes das regras trabalhistas e do gerador de escala (parte pura, sem
// banco): meta ajustada por férias/feriado, regimes 5x2/6x1/12x36,
// requisitos de cargo na cobertura, motivo da folga, compatibilidade para
// substituição e feriados nacionais.
//
// Rode com: npm test
const test = require('node:test');
const assert = require('node:assert/strict');

const { montarEscala, avaliarSemana } = require('../backend/services/gerador');
const { validarAtribuicao, prepararTurno, diasDaSemana } = require('../backend/services/validacao');
const { construir } = require('../backend/services/escalaEfetiva');
const { problemasDeSubstituicao } = require('../backend/services/substituicoes');
const { feriadosNacionais } = require('../backend/services/feriados');

const seg = '2027-01-04'; // uma segunda-feira (o gerador começa na segunda)
const semana = diasDaSemana(seg); // as 7 datas daquela semana
// Disponibilidade em todos os dias da semana para um turno:
const dispTodos = (turnoId) => [0, 1, 2, 3, 4, 5, 6].map((dia_semana) => ({ dia_semana, turno_id: turnoId }));
// Cobertura igual em todos os dias da semana para um turno:
const coberturaTodos = (turnoId, min = 1, max = 1, requisitos = []) =>
  [0, 1, 2, 3, 4, 5, 6].map((dia_semana) => ({
    turno_id: turnoId, dia_semana, qtd_minima: min, qtd_maxima: max, requisitos,
  }));

test('avaliarSemana: férias no 5x2 reduzem a meta e não viram ponto de atenção', () => {
  const r = avaliarSemana({
    horas: 24, meta: 40, datas: semana, regime: '5x2',
    afastamentos: [{ tipo: 'ferias', ini: '2027-01-07', fim: '2027-01-08' }],
  });
  assert.equal(r.meta_ajustada, 24);
  assert.equal(r.ponto_de_atencao, false);
  assert.equal(r.justificado_por_ferias, true);
  assert.equal(r.banco_horas_semana, 0);
});

test('avaliarSemana: feriado com empresa fechada reduz a meta; falta não', () => {
  const feriado = avaliarSemana({
    horas: 32, meta: 40, datas: semana, regime: '5x2',
    feriados: [{ data: '2027-01-06', nome: 'Feriado municipal', empresa_fechada: 1 }],
  });
  assert.equal(feriado.meta_ajustada, 32);
  assert.equal(feriado.ponto_de_atencao, false);

  const falta = avaliarSemana({
    horas: 32, meta: 40, datas: semana, regime: '5x2',
    afastamentos: [{ tipo: 'falta', ini: '2027-01-06', fim: '2027-01-06' }],
  });
  assert.equal(falta.meta_ajustada, 40);
  assert.equal(falta.ponto_de_atencao, true);
  assert.equal(falta.banco_horas_semana, -8);
});

test('avaliarSemana: 12x36 alterna 36h/48h sem falso ponto de atenção', () => {
  const curta = avaliarSemana({ horas: 36, meta: 42, datas: semana, regime: '12x36' });
  const longa = avaliarSemana({ horas: 48, meta: 42, datas: semana, regime: '12x36' });
  assert.equal(curta.ponto_de_atencao, false);
  assert.equal(curta.banco_horas_semana, -6);
  assert.equal(longa.ponto_de_atencao, false);
  assert.equal(longa.banco_horas_semana, 6);
  assert.equal(avaliarSemana({ horas: 24, meta: 42, datas: semana, regime: '12x36' }).ponto_de_atencao, true);
});

test('validarAtribuicao: 12x36 aceita turno de 12h e barra dia seguinte', () => {
  const turno12 = prepararTurno({ id: 1, nome: 'Dia 12h', hora_inicio: '07:00', hora_fim: '19:00' });
  const agenda = new Map([[seg, turno12]]);
  const problemas = validarAtribuicao(agenda, '2027-01-05', turno12, { regime: '12x36', jornada: 42 });
  assert.ok(problemas.some((p) => p.includes('dois dias seguidos')));
  assert.deepEqual(
    validarAtribuicao(agenda, '2027-01-06', turno12, { regime: '12x36', jornada: 42 }), []);
  assert.ok(validarAtribuicao(new Map(), seg, turno12, { regime: '5x2', jornada: 40 })
    .some((p) => p.includes('limite de 8h')));
});

test('gerador 12x36: alterna dias, fecha 48h + 36h e grava motivo da folga', () => {
  const r = montarEscala({
    inicio: seg, semanas: 2,
    turnos: [{ id: 1, nome: 'Dia 12h', hora_inicio: '07:00', hora_fim: '19:00' }],
    cobertura: coberturaTodos(1),
    funcionarios: [{
      id: 1, nome: 'Plantão', cargo: 'Operador', regime: '12x36',
      jornada_semanal: 42, tipo_escala: 'rotativa', disp: dispTodos(1),
    }],
  });
  assert.deepEqual(r.resumo.map((x) => x.horas), [48, 36]);
  assert.ok(r.resumo.every((x) => !x.ponto_de_atencao));
  const trabalhados = r.linhas.filter(([, , turno]) => turno).map(([, data]) => data);
  for (let i = 1; i < trabalhados.length; i++) {
    const diff = (new Date(trabalhados[i]) - new Date(trabalhados[i - 1])) / 86400000;
    assert.ok(diff >= 2, `dias seguidos no 12x36: ${trabalhados[i - 1]} e ${trabalhados[i]}`);
  }
  assert.ok(r.motivos_folga.length > 0);
  assert.ok(r.motivos_folga.every((m) => m.codigo && m.detalhe));
});

test('gerador 6x1: jornada de 48h em 6 dias de 8h', () => {
  const dispSegSab = [1, 2, 3, 4, 5, 6].map((dia_semana) => ({ dia_semana, turno_id: 1 }));
  const coberturaSegSab = [1, 2, 3, 4, 5, 6].map((dia_semana) => ({
    turno_id: 1, dia_semana, qtd_minima: 1, qtd_maxima: 1, requisitos: [],
  }));
  const r = montarEscala({
    inicio: seg, semanas: 1,
    turnos: [{ id: 1, nome: 'Manhã', hora_inicio: '06:00', hora_fim: '14:00' }],
    cobertura: coberturaSegSab,
    funcionarios: [{
      id: 1, nome: 'Seis por um', cargo: 'Operador', regime: '6x1',
      jornada_semanal: 48, tipo_escala: 'rotativa', disp: dispSegSab,
    }],
  });
  assert.equal(r.resumo[0].horas, 48);
  assert.equal(r.resumo[0].dias_trabalhados, 6);
  assert.equal(r.resumo[0].ponto_de_atencao, false);
});

test('gerador respeita requisito de cargo dentro da cobertura', () => {
  const funcionarios = [
    { id: 1, nome: 'Elena Eletricista', cargo: 'Eletricista', habilidades: 'NR-10' },
    { id: 2, nome: 'Mario Mecânico', cargo: 'Mecânico', habilidades: 'Solda' },
    { id: 3, nome: 'Aline Ajudante', cargo: 'Ajudante', habilidades: '' },
  ].map((f) => ({
    ...f, regime: '5x2', jornada_semanal: 40, tipo_escala: 'rotativa',
    disp: [1, 2, 3, 4, 5].map((dia_semana) => ({ dia_semana, turno_id: 1 })),
  }));
  const cobertura = [1, 2, 3, 4, 5].map((dia_semana) => ({
    turno_id: 1, dia_semana, qtd_minima: 2, qtd_maxima: 2,
    requisitos: [{ cargo: 'Eletricista', habilidade: '', qtd_minima: 1 }],
  }));
  const r = montarEscala({
    inicio: seg, semanas: 1,
    turnos: [{ id: 1, nome: 'Manhã', hora_inicio: '06:00', hora_fim: '14:00' }],
    cobertura, funcionarios,
  });
  for (const data of semana.slice(0, 5)) {
    const presentes = r.linhas.filter(([, d, turno]) => d === data && turno).map(([id]) => id);
    assert.equal(presentes.length, 2);
    assert.ok(presentes.includes(1), `eletricista ausente em ${data}`);
  }
  assert.equal(r.alertas.length, 0);
});

test('gerador: feriado fechado tira o dia, reduz meta e registra motivo', () => {
  const r = montarEscala({
    inicio: seg, semanas: 1,
    turnos: [{ id: 1, nome: 'Manhã', hora_inicio: '06:00', hora_fim: '14:00' }],
    cobertura: [1, 2, 3, 4, 5].map((dia_semana) => ({
      turno_id: 1, dia_semana, qtd_minima: 1, qtd_maxima: 1, requisitos: [],
    })),
    funcionarios: [{
      id: 1, nome: 'Ana', cargo: 'Operadora', regime: '5x2', jornada_semanal: 40,
      tipo_escala: 'rotativa',
      disp: [1, 2, 3, 4, 5].map((dia_semana) => ({ dia_semana, turno_id: 1 })),
    }],
    feriados: [{ data: '2027-01-06', nome: 'Feriado municipal', empresa_fechada: 1 }],
  });
  assert.equal(r.linhas.find(([, d]) => d === '2027-01-06')[2], null);
  assert.equal(r.resumo[0].horas, 32);
  assert.equal(r.resumo[0].meta_ajustada, 32);
  assert.equal(r.resumo[0].ponto_de_atencao, false);
  assert.equal(r.motivos_folga.find((m) => m.data === '2027-01-06').codigo, 'feriado');
  assert.equal(r.alertas.length, 0);
});

test('substituição exige mesmo cargo/habilidades do ausente', () => {
  const ctx = construir({
    turnos: [{ id: 1, nome: 'Manhã', hora_inicio: '06:00', hora_fim: '14:00' }],
    cobertura: [],
    funcionarios: [
      { id: 1, nome: 'Elena', cargo: 'Eletricista', habilidades: 'NR-10', regime: '5x2', jornada_semanal: 40, tipo_escala: 'rotativa' },
      { id: 2, nome: 'Mario', cargo: 'Mecânico', habilidades: 'Solda', regime: '5x2', jornada_semanal: 40, tipo_escala: 'rotativa' },
      { id: 3, nome: 'Eduardo', cargo: 'Eletricista', habilidades: 'NR-10, Painéis', regime: '5x2', jornada_semanal: 40, tipo_escala: 'rotativa' },
    ],
    disp: [1, 2, 3].map((funcionario_id) => ({ funcionario_id, dia_semana: 1, turno_id: 1 })),
    afast: [{ funcionario_id: 1, tipo: 'ferias', ini: seg, fim: seg }],
    escala: [
      { funcionario_id: 1, data: seg, turno_id: 1 },
      { funcionario_id: 2, data: seg, turno_id: null },
      { funcionario_id: 3, data: seg, turno_id: null },
    ],
    trocas: [], substituicoes: [], motivos_folga: [], feriados: [],
  }, seg, seg);
  assert.ok(problemasDeSubstituicao(ctx, 1, 2, seg).some((p) => p.includes('não cobre o cargo')));
  assert.deepEqual(problemasDeSubstituicao(ctx, 1, 3, seg), []);
});

test('feriados nacionais: datas fixas e móveis de 2026', () => {
  const lista = feriadosNacionais(2026);
  const porNome = new Map(lista.map((f) => [f.nome, f]));
  assert.equal(porNome.get('Natal').data, '2026-12-25');
  assert.equal(porNome.get('Sexta-feira Santa').data, '2026-04-03');
  assert.equal(porNome.get('Corpus Christi (ponto facultativo)').data, '2026-06-04');
  assert.equal(porNome.get('Corpus Christi (ponto facultativo)').empresa_fechada, 0);
});
