// Mudança de horário permanente: análise de quem pode mudar de turno e
// aplicação da mudança (ajusta disponibilidade/escala fixa e registra o
// histórico). A análise é pura (contexto da escala efetiva); só a
// aplicação grava no banco, em transação.
const { diaSemana, nomeDia, DIAS_LONGOS, intervaloDatas, validarAtribuicao } = require('./validacao');
const { problemasCompatibilidade } = require('./compatibilidade');
const { erroUsuario } = require('../seguranca');

/**
 * Quem pode mudar de horário (turno) de forma permanente para o turno Y,
 * avaliando a escala efetiva do período [inicio, fim]. Cada funcionário
 * sai com um status:
 *   livre            pode mudar sem alterar a escala de ninguém;
 *   precisa_realocar só se colegas (lista "realocar") forem para o
 *                    horário atual dele nos dias necessários;
 *   inviavel         não dá (os alertas explicam o porquê);
 *   ja_neste_horario já trabalha no turno Y;
 *   sem_escala       sem turnos no período analisado.
 */
function analisarMudanca(ctx, Y, inicio, fim) {
  const turnoY = ctx.turnos.get(Y);
  if (!turnoY) throw erroUsuario('Turno não encontrado neste setor', 404);
  const datas = intervaloDatas(inicio, fim);
  const contar = (d, tid) => [...ctx.funcs.keys()].filter((f) => ctx.turnoDe(f, d) === tid).length;
  const cob = (d, tid) => ctx.cobertura.find((c) => c.turno_id === tid && c.dia_semana === diaSemana(d));
  const lotacao = (d) => { const c = cob(d, Y); return c ? (c.qtd_maxima ?? c.qtd_minima) : 0; };

  const funcionarios = [];
  for (const [fid, F] of ctx.funcs) {
    const meus = datas.filter((d) => ctx.turnoDe(fid, d));
    const base = { funcionario_id: fid, nome: F.nome, tipo_escala: F.tipo_escala, realocar: [], alertas: [], dias_afetados: 0 };
    if (!meus.length) { funcionarios.push({ ...base, turno_atual: null, status: 'sem_escala', alertas: ['Sem turnos no período analisado'] }); continue; }

    // turno principal = o mais frequente no período
    const freq = new Map();
    for (const d of meus) freq.set(ctx.turnoDe(fid, d), (freq.get(ctx.turnoDe(fid, d)) || 0) + 1);
    const principal = [...freq.entries()].sort((a, b) => b[1] - a[1])[0][0];
    base.turno_atual = ctx.turnos.get(principal).nome;

    const afetados = meus.filter((d) => ctx.turnoDe(fid, d) !== Y);
    if (!afetados.length) { funcionarios.push({ ...base, status: 'ja_neste_horario' }); continue; }
    base.dias_afetados = afetados.length;

    // 1) a própria pessoa consegue? (disponibilidade, descanso, horas)
    const pessoal = new Set();
    const agNovo = ctx.agenda(fid);
    for (const d of afetados) agNovo.set(d, turnoY);
    for (const d of afetados) {
      if (!cob(d, Y)) { pessoal.add(`o turno ${turnoY.nome} não funciona em ${nomeDia(d)}`); continue; }
      if (!F.fixo && !F.disp.has(`${diaSemana(d)}:${Y}`)) {
        pessoal.add(`${F.nome} não está disponível para o turno ${turnoY.nome} na ${DIAS_LONGOS[diaSemana(d)]}`);
      }
      const ag = new Map(agNovo); ag.delete(d);
      validarAtribuicao(ag, d, turnoY, { regime: F.regime, jornada: F.jornada_semanal }).forEach((m) => pessoal.add(m));
    }
    if (pessoal.size) { funcionarios.push({ ...base, status: 'inviavel', alertas: [...pessoal] }); continue; }

    // 2) o setor aguenta? (vaga no turno novo e cobertura mínima no turno antigo)
    let cheio = false, descoberto = false;
    const precisam = []; // { data, parceiros: Set } dias em que alguém do turno novo precisa ir para o turno antigo
    for (const d of afetados) {
      const T = ctx.turnoDe(fid, d);
      const vagaY = contar(d, Y) < lotacao(d);
      const sobraT = contar(d, T) - 1 >= (cob(d, T)?.qtd_minima ?? 0);
      if (vagaY && sobraT) continue;
      if (!vagaY) cheio = true;
      if (!sobraT) descoberto = true;
      // quem trabalha no turno novo neste dia e poderia ir para o turno antigo (troca 1 por 1)
      const turnoT = ctx.turnos.get(T);
      const parc = new Set();
      for (const [zid, Z] of ctx.funcs) {
        if (zid === fid || Z.fixo || ctx.turnoDe(zid, d) !== Y) continue;
        if (!Z.disp.has(`${diaSemana(d)}:${T}`)) continue;
        if (problemasCompatibilidade(F, Z).length) continue;
        const ag = ctx.agenda(zid); ag.delete(d);
        if (validarAtribuicao(ag, d, turnoT, { regime: Z.regime, jornada: Z.jornada_semanal }).length === 0) parc.add(zid);
      }
      precisam.push({ data: d, turno: T, parceiros: parc });
    }

    if (!precisam.length) { funcionarios.push({ ...base, status: 'livre' }); continue; }

    const alertas = [];
    if (cheio) alertas.push(`Horário escolhido (${turnoY.nome}) já totalmente preenchido`);
    if (descoberto) alertas.push(`O horário atual de ${F.nome} ficaria sem a cobertura mínima`);

    const semParceiro = precisam.filter((x) => !x.parceiros.size);
    if (semParceiro.length) {
      alertas.push(`Nenhum colega consegue assumir o horário atual de ${F.nome} em: ${semParceiro.map((x) => nomeDia(x.data)).join(', ')}`);
      funcionarios.push({ ...base, status: 'inviavel', alertas });
      continue;
    }
    // menor grupo de colegas que cobre todos os dias (escolha gulosa)
    const faltam = new Set(precisam.map((x) => x.data));
    const escolhidos = new Map(); // zid -> [{data, turno}]
    while (faltam.size) {
      const placar = new Map();
      for (const x of precisam) if (faltam.has(x.data)) for (const z of x.parceiros) placar.set(z, (placar.get(z) || 0) + 1);
      const melhor = [...placar.entries()].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0][0];
      escolhidos.set(melhor, []);
      for (const x of precisam) if (faltam.has(x.data) && x.parceiros.has(melhor)) { escolhidos.get(melhor).push({ data: x.data, turno: x.turno }); faltam.delete(x.data); }
    }
    const realocar = [...escolhidos.entries()].map(([id, dias]) => ({ funcionario_id: id, nome: ctx.funcs.get(id).nome, dias }));
    alertas.push(`Para mudar de horário, estes funcionários precisam ser realocados: ${realocar.map((r) => r.nome).join(', ')}`);
    funcionarios.push({ ...base, status: 'precisa_realocar', alertas, realocar });
  }
  return {
    turno_destino: { id: Y, nome: turnoY.nome }, janela: { inicio, fim }, funcionarios,
    livres: funcionarios.filter((f) => f.status === 'livre').map((f) => ({ funcionario_id: f.funcionario_id, nome: f.nome })),
  };
}

/**
 * Aplica a mudança: ajusta disponibilidade (rotativos) ou escala fixa de
 * quem muda e de quem é realocado, e registra o histórico — tudo em
 * transação. Quando há colegas a realocar, exige confirmar_realocacao.
 * Depois é preciso gerar a escala de novo para o período refletir a mudança.
 */
async function aplicarMudanca(ctx, { funcionario_id, turno_id, confirmar_realocacao, inicio, fim }) {
  const analise = analisarMudanca(ctx, turno_id, inicio, fim);
  const item = analise.funcionarios.find((f) => f.funcionario_id === funcionario_id);
  if (!item) throw erroUsuario('Funcionário não encontrado neste setor', 404);
  if (item.status === 'ja_neste_horario') throw erroUsuario('O funcionário já está nesse horário', 409);
  if (item.status === 'sem_escala' || item.status === 'inviavel') {
    throw erroUsuario(item.alertas.join(' | '), 409);
  }
  if (item.status === 'precisa_realocar' && !confirmar_realocacao) {
    throw erroUsuario(item.alertas.join(' | ') + ' | Para aplicar mesmo assim, envie confirmar_realocacao: true', 409);
  }

  const F = ctx.funcs.get(funcionario_id);
  const db = require('../db'); // só a aplicação grava; a análise é pura
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // quem muda: fica disponível só no turno novo (nos dias da semana em que já podia fazê-lo)
    if (F.fixo) {
      await conn.query('UPDATE escala_fixa SET turno_id = ? WHERE funcionario_id = ?', [turno_id, funcionario_id]);
    } else {
      const dows = [...F.disp].map((k) => k.split(':').map(Number)).filter(([, t]) => t === turno_id).map(([d]) => d);
      await conn.query('DELETE FROM disponibilidade WHERE funcionario_id = ?', [funcionario_id]);
      for (const dow of dows) await conn.query('INSERT INTO disponibilidade (funcionario_id, dia_semana, turno_id) VALUES (?, ?, ?)', [funcionario_id, dow, turno_id]);
    }
    // quem vai para o horário antigo: nos dias da semana em que assume, fica só no turno antigo
    for (const z of item.realocar) {
      const porDow = new Map();
      for (const { data, turno } of z.dias) {
        const dow = diaSemana(data);
        if (!porDow.has(dow)) porDow.set(dow, new Set());
        porDow.get(dow).add(turno);
      }
      for (const [dow, ts] of porDow) {
        await conn.query('DELETE FROM disponibilidade WHERE funcionario_id = ? AND dia_semana = ?', [z.funcionario_id, dow]);
        for (const t of ts) await conn.query('INSERT INTO disponibilidade (funcionario_id, dia_semana, turno_id) VALUES (?, ?, ?)', [z.funcionario_id, dow, t]);
      }
      await conn.query('INSERT INTO mudanca_horario (funcionario_id, turno_novo_id, realocado_id) VALUES (?, ?, ?)', [funcionario_id, turno_id, z.funcionario_id]);
    }
    if (!item.realocar.length) {
      await conn.query('INSERT INTO mudanca_horario (funcionario_id, turno_novo_id, realocado_id) VALUES (?, ?, NULL)', [funcionario_id, turno_id]);
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return { ok: true, realocados: item.realocar.map((r) => r.nome), aviso: 'Mudança registrada. Gere a escala novamente para o período refletir o novo horário.' };
}

module.exports = { analisarMudanca, aplicarMudanca };
