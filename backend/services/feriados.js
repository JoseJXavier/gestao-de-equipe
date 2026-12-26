// Calendário de feriados nacionais do Brasil (parte pura, sem banco).
//
// Os feriados fixos são uma lista; os móveis (Carnaval, Sexta-feira Santa
// e Corpus Christi) são calculados a partir do Domingo de Páscoa.
// Fica separado da rota para poder ser testado sem MySQL.

// Domingo de Páscoa (algoritmo de Computus) para Sexta-feira Santa,
// Carnaval e Corpus Christi.
function pascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(ano, mes - 1, dia));
}
/** Data (objeto Date) para texto AAAA-MM-DD. */
const iso = (d) => d.toISOString().slice(0, 10);
/** Soma dias a um objeto Date (para Carnaval, Corpus Christi etc.). */
const somarDias = (d, n) => new Date(d.getTime() + n * 86400000);

/**
 * Feriados nacionais do ano: os fixos mais os móveis calculados a partir
 * da Páscoa. Carnaval e Corpus Christi entram como ponto facultativo
 * (empresa aberta) — cada empresa ajusta se fecha ou não.
 */
function feriadosNacionais(ano) {
  const p = pascoa(ano);
  const fixos = [
    ['01-01', 'Confraternização Universal'],
    ['04-21', 'Tiradentes'],
    ['05-01', 'Dia do Trabalhador'],
    ['09-07', 'Independência do Brasil'],
    ['10-12', 'Nossa Senhora Aparecida'],
    ['11-02', 'Finados'],
    ['11-15', 'Proclamação da República'],
    ['11-20', 'Consciência Negra'],
    ['12-25', 'Natal'],
  ].map(([md, nome]) => ({ data: `${ano}-${md}`, nome, tipo: 'nacional', empresa_fechada: 1 }));
  return [
    ...fixos,
    { data: iso(somarDias(p, -47)), nome: 'Carnaval (terça-feira, ponto facultativo)', tipo: 'nacional', empresa_fechada: 0 },
    { data: iso(somarDias(p, -2)), nome: 'Sexta-feira Santa', tipo: 'nacional', empresa_fechada: 1 },
    { data: iso(somarDias(p, 60)), nome: 'Corpus Christi (ponto facultativo)', tipo: 'nacional', empresa_fechada: 0 },
  ].sort((a, b) => a.data.localeCompare(b.data));
}


module.exports = { feriadosNacionais };
