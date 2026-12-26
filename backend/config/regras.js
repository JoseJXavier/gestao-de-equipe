// Regras trabalhistas usadas pelo gerador de escala.
// Se a lei ou o acordo da empresa mudar, altere AQUI (e não no código do gerador).
//
// Cada funcionário tem um regime. A jornada semanal cadastrada é a meta
// contratual da pessoa (40h, 44h, 48h...); o tetoSemanal abaixo continua
// existindo como referência/alerta legal, mas não corta uma jornada maior
// que a empresa cadastrou de propósito para um regime como 6x1 ou 12x36.
// Confirme os regimes com a contabilidade/jurídico da empresa.
// Cada regime define os limites que o gerador e as validações respeitam:
//   folgasPorSemana        folgas mínimas na semana
//   maxDiasSeguidos        dias trabalhados sem folga, no máximo
//   maxDiasPorSemana       dias trabalhados na semana, no máximo
//   maxHorasPorDia         tamanho máximo de um turno
//   intervaloEntreTurnosHoras  descanso mínimo entre um turno e o próximo
//   diasMeta               dias que reduzem a meta quando são férias/feriado
const regimes = {
  '5x2': {
    rotulo: '5x2',
    folgasPorSemana: 2,
    maxDiasSeguidos: 5,
    maxDiasPorSemana: 5,
    maxHorasPorDia: 8,
    intervaloEntreTurnosHoras: 11,
    diasMeta: [1, 2, 3, 4, 5], // dias que reduzem a meta quando são férias/feriado fechado
  },
  '6x1': {
    rotulo: '6x1',
    folgasPorSemana: 1,
    maxDiasSeguidos: 6,
    maxDiasPorSemana: 6,
    maxHorasPorDia: 8,
    intervaloEntreTurnosHoras: 11,
    diasMeta: [1, 2, 3, 4, 5, 6],
  },
  '12x36': {
    rotulo: '12x36',
    folgasPorSemana: 3, // na prática alterna: 3 ou 4 turnos por semana
    maxDiasSeguidos: 1, // nunca dois dias seguidos: trabalhou hoje, folga amanhã
    maxDiasPorSemana: 4,
    maxHorasPorDia: 12,
    intervaloEntreTurnosHoras: 36,
    diasMeta: [0, 1, 2, 3, 4, 5, 6],
    // Semana de 12x36 alterna 36h e 48h. A meta cadastrada é a média
    // (normalmente 42h); o ponto de atenção só aparece abaixo de 36h
    // ajustadas, para a semana “curta” do rodízio não virar falso alerta.
    minimoSemanalSemAtencao: 36,
    tetoSemanalOperacional: 48,
  },
  personalizado: {
    rotulo: 'Personalizado (até 12h)',
    folgasPorSemana: 1,
    maxDiasSeguidos: 6,
    maxDiasPorSemana: 6,
    maxHorasPorDia: 12,
    intervaloEntreTurnosHoras: 11,
    diasMeta: [1, 2, 3, 4, 5, 6],
  },
};

module.exports = {
  // padrões históricos (regime 5x2), mantidos para telas antigas
  folgasPorSemana: regimes['5x2'].folgasPorSemana,
  maxDiasSeguidos: regimes['5x2'].maxDiasSeguidos,
  maxHorasPorDia: regimes['5x2'].maxHorasPorDia,
  intervaloEntreTurnosHoras: regimes['5x2'].intervaloEntreTurnosHoras,
  regimes,

  // Teto de horas semanais por data (referência legal/alerta).
  // Base registrada no projeto: EC 141/2026 (fim da 6x1) + CLT.
  tetoSemanal: [
    { desde: '2000-01-01', horas: 44 },
    { desde: '2026-12-16', horas: 42 },
    { desde: '2027-12-16', horas: 40 },
  ],
};

/** Teto semanal (referência legal) que valia naquela data. */
module.exports.tetoNaData = function (iso) {
  let horas = module.exports.tetoSemanal[0].horas;
  for (const t of module.exports.tetoSemanal) if (t.desde <= iso) horas = t.horas;
  return horas;
};

/** Regras do regime da pessoa; regime desconhecido cai no padrão 5x2. */
module.exports.regraDoRegime = function (regime) {
  return regimes[regime] || regimes['5x2'];
};
