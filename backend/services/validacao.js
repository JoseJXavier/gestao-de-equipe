// Utilidades de data e verificação das regras trabalhistas.
//
// Todas as datas do sistema viajam como texto "AAAA-MM-DD" (ex.: 2026-12-21)
// e são tratadas em UTC, para o fuso horário nunca empurrar um dia para
// frente ou para trás. Usado pelo gerador, pelas trocas, substituições e
// mudanças de horário. Nada aqui acessa o banco: são funções puras.
const regras = require('../config/regras');

// Nome de cada dia da semana; o índice é o número que o JavaScript usa
// para o dia da semana (0 = domingo ... 6 = sábado).
const DIAS_LONGOS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/**
 * A data existe de verdade no calendário?
 * Só conferir o formato não basta: "2026-02-30" tem formato certo, mas não
 * existe — e seguir com ela quebra contas ou grava lixo no banco.
 */
const dataValida = (iso) => {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [ano, mes, dia] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
};

/** Soma (ou subtrai, com n negativo) dias de uma data AAAA-MM-DD. */
const addDias = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Dia da semana da data: 0 = domingo ... 6 = sábado. */
const diaSemana = (iso) => new Date(iso + 'T00:00:00Z').getUTCDay(); // 0=dom ... 6=sáb
/** Transforma "07:30" em 7.5 (horas com fração), para fazer contas. */
const horasDe = (t) => { const [h, m] = String(t).split(':'); return Number(h) + Number(m) / 60; };
/** Data curta para mensagens: "2026-12-21" vira "21/12". */
const curto = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);
/** "segunda 21/12" — como o dia aparece nas mensagens para a pessoa. */
const nomeDia = (iso) => `${DIAS_LONGOS[diaSemana(iso)]} ${curto(iso)}`;
/** Lista todas as datas de ini até fim, incluindo as duas pontas. */
const intervaloDatas = (ini, fim) => { const r = []; for (let d = ini; d <= fim; d = addDias(d, 1)) r.push(d); return r; };

/**
 * Prepara um turno do banco para as contas: início e fim em horas (7.5 =
 * 07:30) e a duração. Turno que passa da meia-noite (22:00 às 06:00) tem o
 * fim contado como 30, para a duração e o descanso saírem certos.
 */
function prepararTurno(t) {
  const ini = horasDe(t.hora_inicio);
  let fim = horasDe(t.hora_fim);
  if (fim <= ini) fim += 24; // turno que passa da meia-noite
  return { id: t.id, nome: t.nome, ini, fim, duracao: fim - ini };
}

/** Segunda-feira da semana daquela data (a semana do sistema começa nela). */
const segundaDaSemana = (iso) => { const d = diaSemana(iso); return addDias(iso, d === 0 ? -6 : 1 - d); };
/** As 7 datas (segunda a domingo) da semana daquela data. */
const diasDaSemana = (iso) => { const s = segundaDaSemana(iso); return Array.from({ length: 7 }, (_, i) => addDias(s, i)); };

/**
 * Quantos dias seguidos a pessoa trabalharia se assumisse o dia iso,
 * contando os dias colados antes e depois. agenda é um Map(data -> turno)
 * só com os dias trabalhados de UMA pessoa.
 */
function sequencia(agenda, iso) {
  let n = 1;
  for (let d = addDias(iso, -1); agenda.has(d); d = addDias(d, -1)) n++;
  for (let d = addDias(iso, 1); agenda.has(d); d = addDias(d, 1)) n++;
  return n;
}

/**
 * O descanso entre o turno novo e os turnos do dia anterior/seguinte é
 * suficiente? (A lei pede pelo menos 11h entre jornadas; no 12x36, 36h.)
 */
function intervaloOk(agenda, iso, t, horasMinimas = regras.intervaloEntreTurnosHoras) {
  const ant = agenda.get(addDias(iso, -1));
  if (ant && t.ini + 24 - ant.fim < horasMinimas) return false;
  const prox = agenda.get(addDias(iso, 1));
  if (prox && prox.ini + 24 - t.fim < horasMinimas) return false;
  return true;
}

// Verifica se a pessoa PODE assumir o turno t no dia iso. Devolve a lista de
// problemas (vazia = pode). As regras vêm do regime do funcionário
// (5x2, 6x1, 12x36, personalizado) e o teto semanal é a jornada cadastrada,
// com a exceção operacional do 12x36 (semana longa de 48h, curta de 36h).
function validarAtribuicao(agenda, iso, t, opcoes = {}) {
  const regra = regras.regraDoRegime(opcoes.regime);
  const p = [];
  if (agenda.has(iso)) p.push(`já trabalha em ${nomeDia(iso)}`);
  if (t.duracao > regra.maxHorasPorDia) {
    p.push(`o turno ${t.nome} tem ${t.duracao}h e passa do limite de ${regra.maxHorasPorDia}h por dia do regime ${regra.rotulo}`);
  }
  const sem = diasDaSemana(iso);
  const dias = sem.filter((d) => agenda.has(d)).length;
  if (dias + 1 > regra.maxDiasPorSemana) {
    p.push(`ficaria com ${dias + 1} dias trabalhados na semana de ${curto(sem[0])}, acima do regime ${regra.rotulo} (${regra.maxDiasPorSemana} dias)`);
  }
  const horas = sem.reduce((s, d) => s + (agenda.get(d)?.duracao || 0), 0);
  const jornada = Number(opcoes.jornada) || regras.tetoNaData(sem[0]);
  const teto = regra.tetoSemanalOperacional
    ? Math.max(jornada, regra.tetoSemanalOperacional)
    : jornada;
  if (horas + t.duracao > teto + 1e-9) {
    p.push(`passaria de ${teto}h na semana de ${curto(sem[0])} (jornada/regime ${regra.rotulo})`);
  }
  if (sequencia(agenda, iso) > regra.maxDiasSeguidos) {
    p.push(opcoes.regime === '12x36'
      ? 'no 12x36 não pode trabalhar dois dias seguidos (precisa das 36h de descanso)'
      : `passaria de ${regra.maxDiasSeguidos} dias seguidos de trabalho`);
  }
  if (!intervaloOk(agenda, iso, t, regra.intervaloEntreTurnosHoras)) {
    p.push(`teria menos de ${regra.intervaloEntreTurnosHoras}h de descanso entre turnos`);
  }
  return p;
}

module.exports = {
  DIAS_LONGOS, dataValida, addDias, diaSemana, horasDe, curto, nomeDia, intervaloDatas, prepararTurno,
  segundaDaSemana, diasDaSemana, sequencia, intervaloOk, validarAtribuicao,
};
