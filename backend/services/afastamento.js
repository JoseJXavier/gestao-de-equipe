// Afastamentos (férias, falta, cirurgia, licença...) com data e, opcionalmente, horário.
// Sem horário = dias inteiros, como sempre foi. Com horário, vale o intervalo
// [data_inicio hora_inicio, data_fim hora_fim]: ex. cirurgia dia 10/02 das 14h às 18h
// impede o turno da tarde, mas não o da manhã (06h-14h) do mesmo dia.

/** "14:30" vira 870 (minutos do dia); sem horário válido, null. */
const minutos = (hora) => {
  const [h, m] = String(hora || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};
/** Minutos desde a época (1970) até a meia-noite UTC daquela data. */
const diaUTC = (iso) => Date.parse(iso + 'T00:00:00Z') / 60000; // minutos desde a época

/**
 * Intervalo do afastamento em minutos absolutos, para comparar com turnos
 * sem se preocupar com virada de dia. a = { ini, fim, hora_inicio?,
 * hora_fim? }; sem horário, vale do começo do primeiro dia ao fim do último.
 */
function intervalo(a) {
  const ini = diaUTC(a.ini) + (minutos(a.hora_inicio) ?? 0);
  const fim = diaUTC(a.fim) + (minutos(a.hora_fim) ?? 24 * 60);
  return { ini, fim };
}

/**
 * O afastamento encosta no turno daquele dia? Turno encostando na borda
 * (termina 14:00, afastamento começa 14:00) NÃO conta como sobreposição.
 * Sem turno informado, pergunta pelo dia inteiro.
 */
function sobrepoeTurno(a, data, turno) {
  if (!turno) return sobrepoeDia(a, data);
  const { ini, fim } = intervalo(a);
  const turnoIni = diaUTC(data) + turno.ini * 60;
  const turnoFim = diaUTC(data) + turno.fim * 60;
  return turnoIni < fim && ini < turnoFim;
}

/** O afastamento ocupa algum pedaço daquele dia? */
function sobrepoeDia(a, data) {
  const { ini, fim } = intervalo(a);
  const diaIni = diaUTC(data);
  return diaIni < fim && ini < diaIni + 24 * 60;
}

/**
 * Quanto do dia o afastamento ocupa, para ajustar a meta da semana:
 * dia inteiro = 1; 4h de afastamento = 0,5 (metade de um turno de 8h).
 */
function fracaoDoDia(a, data) {
  const { ini, fim } = intervalo(a);
  const diaIni = diaUTC(data);
  const minutosNoDia = Math.max(0, Math.min(fim, diaIni + 24 * 60) - Math.max(ini, diaIni));
  return Math.min(1, minutosNoDia / (8 * 60));
}

module.exports = { minutos, intervalo, sobrepoeTurno, sobrepoeDia, fracaoDoDia };
