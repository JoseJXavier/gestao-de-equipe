// Regras da substituição (cobrir o turno de quem está ausente), parte pura
// sem banco: recebe o contexto da escala efetiva e devolve problemas em
// português para a tela mostrar.
const { diaSemana, nomeDia, intervaloDatas, diasDaSemana, validarAtribuicao } = require('./validacao');
const { erroUsuario } = require('../seguranca');
const { problemasCompatibilidade } = require('./compatibilidade');

/**
 * Problemas para o substituto cobrir o turno que o ausente teria na data:
 * mesmo cargo/habilidades, estar de folga no dia, não estar afastado no
 * horário, ter disponibilidade e respeitar as regras do regime dele.
 * Lista vazia = pode cobrir.
 */
function problemasDeSubstituicao(ctx, ausente, substituto, data) {
  const fa = ctx.funcs.get(ausente), fs = ctx.funcs.get(substituto);
  if (!fa || !fs) return ['Funcionário não encontrado neste setor'];
  if (ausente === substituto) return ['O substituto precisa ser outra pessoa'];
  const tid = ctx.turnoPrevisto(ausente, data);
  if (!tid) return [`${fa.nome} não tem turno para cobrir em ${nomeDia(data)}`];
  const turno = ctx.turnos.get(tid);
  const p = [];
  if (fs.fixo) p.push(`${fs.nome} tem escala fixa e não entra em substituições`);
  p.push(...problemasCompatibilidade(fa, fs));
  if (ctx.turnoDe(substituto, data)) p.push(`${fs.nome} já trabalha em ${nomeDia(data)}`);
  if (ctx.afastado(substituto, data, turno)) p.push(`${fs.nome} está afastado no horário do turno ${turno.nome} em ${nomeDia(data)}`);
  if (!fs.disp.has(`${diaSemana(data)}:${tid}`)) p.push(`${fs.nome} não está disponível para o turno ${turno.nome} em ${nomeDia(data)}`);
  if (!p.length) validarAtribuicao(ctx.agenda(substituto), data, turno, { regime: fs.regime, jornada: fs.jornada_semanal }).forEach((m) => p.push(`${fs.nome}: ${m}`));
  return p;
}

/**
 * Quem pode cobrir o ausente em cada dia do período, sem tirar ninguém de
 * outro turno (o substituto está de folga no dia) e sem quebrar as regras
 * de descanso. Ordena por quem tem menos horas na semana (mais justo) e
 * aponta quem cobre todos os dias e quais dias ficaram sem candidato.
 */
function candidatos(ctx, ausente, inicio, fim) {
  const fa = ctx.funcs.get(ausente);
  if (!fa) throw erroUsuario('Funcionário não encontrado neste setor', 404);
  const dias = [];
  for (const d of intervaloDatas(inicio, fim)) {
    const tid = ctx.turnoPrevisto(ausente, d);
    if (!tid) continue;
    const lista = [];
    for (const [id, f] of ctx.funcs) {
      if (id === ausente) continue;
      if (problemasDeSubstituicao(ctx, ausente, id, d).length === 0) {
        const horas = diasDaSemana(d).reduce((s, x) => s + (ctx.turnos.get(ctx.turnoDe(id, x))?.duracao || 0), 0);
        lista.push({ funcionario_id: id, nome: f.nome, cargo: f.cargo, habilidades: f.habilidades, regime: f.regime, horas_na_semana: horas });
      }
    }
    lista.sort((a, b) => a.horas_na_semana - b.horas_na_semana);
    dias.push({ data: d, dia: nomeDia(d), turno: ctx.turnos.get(tid).nome, candidatos: lista });
  }
  const todos = dias.length
    ? dias.map((x) => new Set(x.candidatos.map((c) => c.funcionario_id)))
        .reduce((a, b) => new Set([...a].filter((x) => b.has(x))))
    : new Set();
  return {
    ausente: { funcionario_id: ausente, nome: fa.nome, cargo: fa.cargo, habilidades: fa.habilidades, regime: fa.regime },
    dias,
    dias_sem_candidato: dias.filter((x) => !x.candidatos.length).map((x) => x.data),
    cobrem_todos_os_dias: [...todos].map((id) => ({ funcionario_id: id, nome: ctx.funcs.get(id).nome, cargo: ctx.funcs.get(id).cargo })),
    observacao: 'Cada dia é avaliado separadamente; ao registrar a substituição o sistema confere de novo.',
  };
}

module.exports = { problemasDeSubstituicao, candidatos };
