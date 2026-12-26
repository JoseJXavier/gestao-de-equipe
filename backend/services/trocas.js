// Regras da troca de folga entre dois funcionários (parte pura, sem banco:
// recebe o contexto da escala efetiva e devolve problemas em português).
const { addDias, diaSemana, nomeDia, validarAtribuicao } = require('./validacao');
const { problemasCompatibilidade } = require('./compatibilidade');

/**
 * Valida a troca entre A (solicitante) e B (substituto):
 *   em D1, A folga e B assume o turno de A;
 *   em D2, B folga e A assume o turno de B.
 * Depois de D2 tudo volta ao normal. Confere motivo, escala fixa,
 * cargo/habilidades dos dois lados, quem trabalha em cada data,
 * afastamentos, disponibilidade e as regras do regime de cada um.
 * Devolve { ok, problemas } — problemas vazio significa que pode.
 */
function validarTroca(ctx, { A, B, D1, D2, motivo }, { exigirMotivo = true } = {}) {
  const problemas = [];
  const fa = ctx.funcs.get(A), fb = ctx.funcs.get(B);
  if (!fa || !fb) return { ok: false, problemas: ['Funcionário não encontrado neste setor'] };
  if (A === B) problemas.push('Escolha outro funcionário para a troca');
  if (exigirMotivo && !(motivo || '').trim()) problemas.push('Informe o motivo da troca');
  if (fa.fixo || fb.fixo) problemas.push('Funcionários de escala fixa não participam de trocas de folga');
  problemas.push(...problemasCompatibilidade(fa, fb), ...problemasCompatibilidade(fb, fa));
  if (D1 === D2) problemas.push('As duas datas da troca precisam ser diferentes');
  if (problemas.length) return { ok: false, problemas };

  const tA = ctx.turnoDe(A, D1), tB = ctx.turnoDe(B, D2);
  if (!tA) problemas.push(`${fa.nome} não trabalha em ${nomeDia(D1)}`);
  if (ctx.turnoDe(B, D1)) problemas.push(`${fb.nome} já trabalha em ${nomeDia(D1)}`);
  if (!tB) problemas.push(`${fb.nome} não trabalha em ${nomeDia(D2)}`);
  if (ctx.turnoDe(A, D2)) problemas.push(`${fa.nome} já trabalha em ${nomeDia(D2)}`);
  if (tA && ctx.afastado(B, D1, ctx.turnos.get(tA))) problemas.push(`${fb.nome} está afastado no horário do turno em ${nomeDia(D1)}`);
  if (tB && ctx.afastado(A, D2, ctx.turnos.get(tB))) problemas.push(`${fa.nome} está afastado no horário do turno em ${nomeDia(D2)}`);
  if (problemas.length) return { ok: false, problemas };

  const turnoA = ctx.turnos.get(tA), turnoB = ctx.turnos.get(tB);
  if (!fb.disp.has(`${diaSemana(D1)}:${tA}`)) problemas.push(`${fb.nome} não está disponível para o turno ${turnoA.nome} em ${nomeDia(D1)}`);
  if (!fa.disp.has(`${diaSemana(D2)}:${tB}`)) problemas.push(`${fa.nome} não está disponível para o turno ${turnoB.nome} em ${nomeDia(D2)}`);

  const agA = ctx.agenda(A); agA.delete(D1);
  validarAtribuicao(agA, D2, turnoB, { regime: fa.regime, jornada: fa.jornada_semanal }).forEach((m) => problemas.push(`${fa.nome}: ${m}`));
  const agB = ctx.agenda(B); agB.delete(D2);
  validarAtribuicao(agB, D1, turnoA, { regime: fb.regime, jornada: fb.jornada_semanal }).forEach((m) => problemas.push(`${fb.nome}: ${m}`));

  // a cobertura do setor não muda: B assume exatamente o turno de A em D1, e A o de B em D2
  return { ok: problemas.length === 0, problemas, turno_solicitante: turnoA.nome, turno_substituto: turnoB.nome };
}

/**
 * Quem pode trocar com A para ele folgar em D1, e em quais datas de volta
 * (janela de dias para cada lado). Testa cada colega/data com a mesma
 * validarTroca, só sem exigir motivo (ainda é só uma consulta).
 */
function opcoesDeTroca(ctx, A, D1, janela = 14) {
  const porPessoa = [];
  for (const [B, fb] of ctx.funcs) {
    if (B === A) continue;
    const datas = [];
    for (let i = -janela; i <= janela; i++) {
      if (i === 0) continue;
      const D2 = addDias(D1, i);
      const r = validarTroca(ctx, { A, B, D1, D2 }, { exigirMotivo: false });
      if (r.ok) datas.push({ data: D2, turno: r.turno_substituto });
    }
    if (datas.length) {
      porPessoa.push({
        substituto_id: B, nome: fb.nome,
        turno_que_assume: ctx.turnos.get(ctx.turnoDe(A, D1))?.nome,
        datas_de_volta: datas,
      });
    }
  }
  return porPessoa;
}

module.exports = { validarTroca, opcoesDeTroca };
