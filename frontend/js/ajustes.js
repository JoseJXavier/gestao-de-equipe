/* =========================================================
   Página de ajustes (ajustes.html). Requer comum.js.
   Abas: trocas de folga | férias, faltas e substituições |
   mudança de horário permanente | pendências.
   Só conversa com a API que já existe no backend.
   ========================================================= */

// Estado da página: setor escolhido, funcionários e turnos dele
// e qual aba está aberta. As abas leem daqui.
let setorId = null;
let funcs = [];   // funcionários ativos do setor
let turnos = [];  // turnos do setor
let aba = 'trocas';

// ---------- utilidades ----------
// Atalho para o painel onde a aba aberta é desenhada.
const painel = () => $('#painel');
// Data com o dia da semana por extenso: 'segunda 26/12/2026'.
const rotuloData = (iso) => `${DIAS_LONGOS[diaSemana(iso)]} ${dataBR(iso)}`;
// Nome do funcionário pelo id (ou '#id' se não estiver na lista).
const nomeFunc = (id) => funcs.find((f) => f.id === Number(id))?.nome || `#${id}`;

// Período escolhido no topo da página: início, semanas e fim calculado.
function periodo() {
  const inicio = $('#inicio').value || proximaSegunda(hojeISO()); // campo vazio: usa a próxima segunda
  const semanas = Math.min(12, Math.max(1, Number($('#semanas').value) || 4));
  return { inicio, semanas, fim: addDias(inicio, semanas * 7 - 1) };
}
// Monta um campo com rótulo: texto em cima, controle embaixo.
function campo(rotulo, controle, classe) {
  return el('label', classe ? { class: classe } : {}, [document.createTextNode(rotulo), controle]);
}
// Caixa de escolha com os funcionários (nome e cargo, se tiver).
function selectFuncionarios(lista, selecionado) {
  return el('select', {}, lista.map((f) => el('option', {
    value: f.id,
    text: f.cargo ? `${f.nome} (${f.cargo})` : f.nome,
    selected: Number(selecionado) === f.id || undefined,
  })));
}
// Tabela simples com cabeçalho, dentro de uma área que rola de lado.
function tabela(cabecalhos, linhas) {
  return el('div', { class: 'rolagem moldura' }, [el('table', { class: 'tabela' }, [
    el('thead', {}, [el('tr', {}, cabecalhos.map((t) => el('th', { scope: 'col', text: t })))]),
    el('tbody', {}, linhas),
  ])]);
}
// Mensagem de 'nada aqui ainda', centralizada e discreta.
const vazio = (texto) => el('p', { class: 'vazio', text: texto });
// Roda uma ação com o botão travado e texto de espera ('Enviando…');
// se der erro, mostra a mensagem; no fim, destrava o botão.
async function comBotao(btn, texto, acao) {
  const original = btn.textContent;
  btn.disabled = true; btn.textContent = texto;
  try { await acao(); } catch (e) { falha(e); }
  finally { btn.disabled = false; btn.textContent = original; }
}

// =========================================================
// Aba: trocas de folga
// =========================================================
// Situação do pedido de troca: texto da etiqueta e cor dela.
const STATUS_TROCA = {
  pendente: ['Pendente', 'alerta'],
  aprovada: ['Aprovada', 'ok'],
  recusada: ['Recusada', 'erro'],
  cancelada: ['Cancelada', ''],
};

// Aba de trocas: formulário para pedir troca (botão 'Ver com quem
// pode trocar' busca as opções; 'Pedir troca' envia o pedido) e a
// lista de pedidos do setor logo abaixo.
async function abaTrocas() {
  const rotativos = funcs.filter((f) => f.tipo_escala !== 'fixa');
  const selFunc = selectFuncionarios(rotativos);
  const inpData = el('input', { type: 'date', value: hojeISO() });
  const areaOpcoes = el('div');
  const areaLista = el('div');
  let pedido = null;   // { solicitante_id, data } em análise
  let escolha = null;  // { substituto_id, nome, data_substituto }

  const btnVer = el('button', {
    type: 'button', text: 'Ver com quem pode trocar',
    onclick: () => comBotao(btnVer, 'Procurando…', async () => {
      if (!selFunc.value || !inpData.value) throw new Error('Escolha o funcionário e o dia em que ele quer folgar.');
      pedido = { solicitante_id: Number(selFunc.value), data: inpData.value };
      escolha = null;
      const r = await api(`/api/trocas/opcoes?funcionario_id=${pedido.solicitante_id}&data=${pedido.data}`);
      desenharOpcoes(r.opcoes);
    }),
  });

  // Mostra quem pode trocar e as datas de volta; clicar numa data
  // marca a escolha (botão destacado) para fechar o pedido.
  function desenharOpcoes(opcoes) {
    if (!opcoes.length) {
      areaOpcoes.replaceChildren(el('div', { class: 'resumo' }, [
        el('p', { text: `Ninguém consegue trocar com ${nomeFunc(pedido.solicitante_id)} para folgar em ${rotuloData(pedido.data)} sem quebrar as regras de descanso, jornada e disponibilidade.` }),
        el('p', { class: 'dica', text: 'Tente outro dia, ou confira em Cadastros se a disponibilidade da equipe está completa — quanto mais horários marcados, mais trocas são possíveis.' }),
      ]));
      return;
    }
    const inpMotivo = el('input', { type: 'text', maxlength: 255, placeholder: 'Ex.: consulta médica, emergência em casa…' });
    const btnPedir = el('button', {
      type: 'button', text: 'Pedir troca',
      onclick: () => comBotao(btnPedir, 'Enviando…', async () => {
        if (!escolha) throw new Error('Escolha uma das datas de volta para fechar a troca.');
        if (!inpMotivo.value.trim()) throw new Error('Informe o motivo da troca.');
        await enviar('POST', '/api/trocas', {
          solicitante_id: pedido.solicitante_id,
          substituto_id: escolha.substituto_id,
          data_solicitante: pedido.data,
          data_substituto: escolha.data_substituto,
          motivo: inpMotivo.value.trim(),
        });
        aviso(`Pedido de troca enviado: ${nomeFunc(pedido.solicitante_id)} folga em ${dataBR(pedido.data)} e devolve a folga de ${escolha.nome} em ${dataBR(escolha.data_substituto)}. Falta o gestor aprovar na lista abaixo.`);
        areaOpcoes.replaceChildren();
        escolha = null;
        await listarTrocas(areaLista);
      }),
    });

    const botoes = [];
    const cartoes = opcoes.map((o) => el('div', { class: 'opcao' }, [
      el('p', { class: 'titulo' }, [
        document.createTextNode(`${o.nome} assume o turno ${o.turno_que_assume} em ${dataBR(pedido.data)} `),
        el('span', { class: 'detalhe', text: `— escolha quando ${nomeFunc(pedido.solicitante_id)} devolve a folga:` }),
      ]),
      el('div', { class: 'escolhas' }, o.datas_de_volta.map((d) => {
        const b = el('button', {
          type: 'button', class: 'sec mini',
          text: `${rotuloData(d.data)} · turno ${d.turno}`,
          onclick: () => {
            escolha = { substituto_id: o.substituto_id, nome: o.nome, data_substituto: d.data };
            botoes.forEach((x) => x.classList.remove('selecionado'));
            b.classList.add('selecionado');
          },
        });
        botoes.push(b);
        return b;
      })),
    ]));

    areaOpcoes.replaceChildren(
      el('h3', { text: `Quem pode trocar com ${nomeFunc(pedido.solicitante_id)}` }),
      el('div', { class: 'opcoes' }, cartoes),
      el('div', { class: 'linha-acoes' }, [campo('Motivo da troca', inpMotivo, 'cresce'), btnPedir]),
    );
  }

  painel().replaceChildren(
    el('h3', { text: 'Pedir uma troca de folga' }),
    el('p', { class: 'dica', text: 'O sistema só mostra colegas e datas que não quebram descanso, jornada nem disponibilidade. A troca vale só naqueles dois dias: depois, a escala volta ao normal sozinha. Quem tem escala fixa não entra em trocas.' }),
    rotativos.length
      ? el('div', { class: 'form' }, [
          campo('Funcionário que quer folgar', selFunc),
          campo('Dia da folga', inpData),
          btnVer,
        ])
      : vazio('Este setor não tem funcionários de escala rotativa para trocar folgas.'),
    areaOpcoes,
    el('h3', { text: 'Pedidos de troca do setor' }),
    areaLista,
  );
  await listarTrocas(areaLista);
}

// Lista os pedidos de troca. Botões: Aprovar e Recusar (só nos
// pendentes) e Cancelar (pendente ou aprovada, pede confirmação).
async function listarTrocas(area) {
  const trocas = await api(`/api/trocas?setor_id=${setorId}`);
  if (!trocas.length) { area.replaceChildren(vazio('Nenhum pedido de troca neste setor ainda.')); return; }
  // Cria o clique de aprovar/recusar/cancelar uma troca: confirma
  // quando precisa, avisa o servidor e recarrega a lista.
  const decidir = (t, acao, pergunta) => async (ev) => {
    if (pergunta && !confirm(pergunta)) return;
    await comBotao(ev.currentTarget, '…', async () => {
      await enviar('PUT', `/api/trocas/${t.id}/${acao}`);
      aviso(`Troca ${acao === 'aprovar' ? 'aprovada' : acao === 'recusar' ? 'recusada' : 'cancelada'}: ${t.solicitante} folga em ${dataBR(t.data_solicitante)}, ${t.substituto} folga em ${dataBR(t.data_substituto)}.`);
      await listarTrocas(area);
    });
  };
  area.replaceChildren(tabela(['Situação', 'Troca', 'Motivo', 'Ações'], trocas.map((t) => {
    const [rotulo, classe] = STATUS_TROCA[t.status] || [t.status, ''];
    const acoes = [];
    if (t.status === 'pendente') {
      acoes.push(el('button', { type: 'button', class: 'mini', text: 'Aprovar', onclick: decidir(t, 'aprovar') }));
      acoes.push(el('button', { type: 'button', class: 'sec mini', text: 'Recusar', onclick: decidir(t, 'recusar') }));
    }
    if (t.status === 'pendente' || t.status === 'aprovada') {
      acoes.push(el('button', {
        type: 'button', class: 'perigo mini', text: 'Cancelar',
        onclick: decidir(t, 'cancelar', `Cancelar a troca entre ${t.solicitante} e ${t.substituto}? A escala volta ao normal nesses dias.`),
      }));
    }
    return el('tr', {}, [
      el('td', {}, [el('span', { class: 'etiqueta ' + classe, text: rotulo })]),
      el('td', {}, [
        document.createTextNode(`${t.solicitante} folga ${rotuloData(t.data_solicitante)} (${t.substituto} assume)`),
        el('span', { class: 'detalhe', text: `${t.substituto} folga ${rotuloData(t.data_substituto)} (${t.solicitante} assume)` }),
      ]),
      el('td', { text: t.motivo }),
      el('td', { class: 'acoes' }, acoes.length ? acoes : [document.createTextNode('—')]),
    ]);
  })));
}

// =========================================================
// Aba: férias, faltas e substituições
// =========================================================
// Nome bonito de cada tipo de afastamento.
const TIPO_AFASTAMENTO = { ferias: 'Férias', falta: 'Falta', outro: 'Outro afastamento' };

// Aba de férias/faltas: formulário para registrar o afastamento
// (botão 'Registrar afastamento') e, embaixo, as listas de
// afastamentos e de substituições já registradas.
async function abaAfastamentos() {
  const selFunc = selectFuncionarios(funcs);
  const selTipo = el('select', {}, Object.entries(TIPO_AFASTAMENTO)
    .map(([valor, rotulo]) => el('option', { value: valor, text: rotulo })));
  const inpInicio = el('input', { type: 'date', value: hojeISO() });
  const inpFim = el('input', { type: 'date', value: addDias(hojeISO(), 6) });
  const areaCandidatos = el('div');
  const areaAfastamentos = el('div');
  const areaSubstituicoes = el('div');

  const btnRegistrar = el('button', {
    type: 'button', text: 'Registrar afastamento',
    onclick: () => comBotao(btnRegistrar, 'Registrando…', async () => {
      if (!selFunc.value || !inpInicio.value || !inpFim.value) throw new Error('Escolha o funcionário e o período do afastamento.');
      if (inpFim.value < inpInicio.value) throw new Error('O fim do afastamento não pode ser antes do início.');
      const funcionario_id = Number(selFunc.value);
      const r = await enviar('POST', '/api/afastamentos', {
        funcionario_id, tipo: selTipo.value, data_inicio: inpInicio.value, data_fim: inpFim.value,
      });
      aviso(r.dias_a_cobrir.length
        ? `${TIPO_AFASTAMENTO[selTipo.value]} de ${nomeFunc(funcionario_id)} registrado. ${r.dias_a_cobrir.length} dia(s) com turno precisam de cobertura — veja quem pode cobrir abaixo.`
        : `${TIPO_AFASTAMENTO[selTipo.value]} de ${nomeFunc(funcionario_id)} registrado. Nenhum dia do período tem turno na escala gerada, então não precisa de substituto.`);
      await listarAfastamentos(areaAfastamentos, areaCandidatos, areaSubstituicoes);
      if (r.dias_a_cobrir.length) {
        await desenharCandidatos(areaCandidatos, areaSubstituicoes, funcionario_id, inpInicio.value, inpFim.value);
      } else {
        areaCandidatos.replaceChildren();
      }
    }),
  });

  painel().replaceChildren(
    el('h3', { text: 'Registrar férias ou falta' }),
    el('p', { class: 'dica', text: 'Depois de registrar, o sistema mostra, dia a dia, quem está de folga e pode cobrir o turno sem quebrar descanso, jornada nem disponibilidade — ordenado por quem tem menos horas na semana. Registrar a cobertura não tira ninguém de outro turno.' }),
    funcs.length
      ? el('div', { class: 'form' }, [
          campo('Funcionário', selFunc),
          campo('Tipo', selTipo),
          campo('Início', inpInicio),
          campo('Fim', inpFim),
          btnRegistrar,
        ])
      : vazio('Este setor não tem funcionários cadastrados.'),
    areaCandidatos,
    el('h3', { text: 'Afastamentos registrados' }),
    areaAfastamentos,
    el('h3', { text: 'Substituições registradas' }),
    areaSubstituicoes,
  );
  await listarAfastamentos(areaAfastamentos, areaCandidatos, areaSubstituicoes);
  await listarSubstituicoes(areaSubstituicoes);
}

// Mostra, dia a dia, quem pode cobrir o turno de quem se afastou.
// Clicar num candidato registra a cobertura daquele dia.
async function desenharCandidatos(area, areaSubstituicoes, funcionario_id, inicio, fim) {
  const r = await api(`/api/substituicoes/candidatos?funcionario_id=${funcionario_id}&inicio=${inicio}&fim=${fim}`);
  if (!r.dias.length) {
    area.replaceChildren(el('div', { class: 'resumo ok' }, [
      el('p', { text: `${r.ausente.nome} não tem turno para cobrir entre ${dataBR(inicio)} e ${dataBR(fim)} (folgas, dias já cobertos ou escala ainda não gerada).` }),
    ]));
    return;
  }
  const todos = r.cobrem_todos_os_dias.map((c) => c.nome);
  const cartoes = r.dias.map((d) => el('div', { class: 'opcao' + (d.candidatos.length ? '' : ' sem-candidato') }, [
    el('p', { class: 'titulo' }, [
      document.createTextNode(`${rotuloData(d.data)} · turno ${d.turno} `),
      el('span', { class: 'detalhe', text: d.candidatos.length ? '— quem pode cobrir:' : '— ninguém pode cobrir este dia sem quebrar as regras.' }),
    ]),
    d.candidatos.length
      ? el('div', { class: 'escolhas' }, d.candidatos.map((c) => {
          const b = el('button', {
            type: 'button', class: 'sec mini',
            text: `${c.nome}${c.cargo ? ' · ' + c.cargo : ''} (${c.regime || '5x2'}, ${c.horas_na_semana}h na semana) — registrar cobertura`,
            onclick: () => comBotao(b, 'Registrando…', async () => {
              await enviar('POST', '/api/substituicoes', {
                ausente_id: funcionario_id, substituto_id: c.funcionario_id, data: d.data,
                motivo: 'Cobertura de afastamento',
              });
              aviso(`${c.nome} cobre ${r.ausente.nome} em ${rotuloData(d.data)} (turno ${d.turno}).`);
              await desenharCandidatos(area, areaSubstituicoes, funcionario_id, inicio, fim);
              await listarSubstituicoes(areaSubstituicoes);
            }),
          });
          return b;
        }))
      : el('p', { class: 'dica alerta', text: 'Este turno vai ficar descoberto. Confira a disponibilidade da equipe em Cadastros ou considere uma troca de folga.' }),
  ]));
  area.replaceChildren(
    el('h3', { text: `Quem pode cobrir ${r.ausente.nome}${r.ausente.cargo ? ' (' + r.ausente.cargo + ')' : ''} (${dataBR(inicio)} a ${dataBR(fim)}) — mesmo cargo/habilidades e regras do regime` }),
    el('div', { class: 'resumo' + (r.dias_sem_candidato.length ? '' : ' ok') }, [
      el('p', {
        text: todos.length
          ? `Cobrem todos os dias: ${todos.join(', ')}.`
          : 'Nenhuma pessoa sozinha cobre todos os dias — dá para dividir a cobertura entre colegas, dia a dia.',
      }),
      r.dias_sem_candidato.length
        ? el('p', { text: `Dias sem candidato: ${r.dias_sem_candidato.map(dataBR).join(', ')}.` })
        : null,
      el('p', { class: 'dica', text: r.observacao }),
    ]),
    el('div', { class: 'opcoes' }, cartoes),
  );
}

// Lista os afastamentos do setor. Botões: 'Quem pode cobrir'
// (abre os candidatos) e Excluir (pede confirmação).
async function listarAfastamentos(area, areaCandidatos, areaSubstituicoes) {
  const lista = await api(`/api/afastamentos?setor_id=${setorId}`);
  if (!lista.length) { area.replaceChildren(vazio('Nenhum afastamento registrado neste setor.')); return; }
  area.replaceChildren(tabela(['Funcionário', 'Tipo', 'Período', 'Ações'], lista.map((a) => {
    const btnCobrir = el('button', {
      type: 'button', class: 'sec mini', text: 'Quem pode cobrir',
      onclick: () => comBotao(btnCobrir, 'Procurando…', async () => {
        await desenharCandidatos(areaCandidatos, areaSubstituicoes, a.funcionario_id, a.data_inicio, a.data_fim);
        areaCandidatos.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }),
    });
    const btnExcluir = el('button', {
      type: 'button', class: 'perigo mini', text: 'Excluir',
      onclick: () => {
        if (!confirm(`Excluir o afastamento de ${a.nome} (${dataBR(a.data_inicio)} a ${dataBR(a.data_fim)})? As substituições já registradas continuam valendo.`)) return;
        comBotao(btnExcluir, '…', async () => {
          await api(`/api/afastamentos/${a.id}`, { method: 'DELETE' });
          aviso('Afastamento excluído.');
          areaCandidatos.replaceChildren();
          await listarAfastamentos(area, areaCandidatos, areaSubstituicoes);
        });
      },
    });
    return el('tr', {}, [
      el('td', {}, [linkFuncionario(a.funcionario_id, a.nome)]),
      el('td', {}, [el('span', { class: 'etiqueta', text: TIPO_AFASTAMENTO[a.tipo] || a.tipo })]),
      el('td', {}, [
        document.createTextNode(a.hora_inicio
          ? `${rotuloData(a.data_inicio)} ${String(a.hora_inicio).slice(0, 5)} a ${rotuloData(a.data_fim)} ${String(a.hora_fim).slice(0, 5)}`
          : `${rotuloData(a.data_inicio)} a ${rotuloData(a.data_fim)}`),
        a.motivo ? el('span', { class: 'detalhe', text: a.motivo }) : null,
      ]),
      el('td', { class: 'acoes' }, [btnCobrir, btnExcluir]),
    ]);
  })));
}

// Lista as coberturas registradas, com botão Excluir em cada uma.
async function listarSubstituicoes(area) {
  const lista = await api(`/api/substituicoes?setor_id=${setorId}`);
  if (!lista.length) { area.replaceChildren(vazio('Nenhuma substituição registrada neste setor.')); return; }
  area.replaceChildren(tabela(['Data', 'Cobertura', 'Motivo', 'Ações'], lista.map((s) => {
    const btnExcluir = el('button', {
      type: 'button', class: 'perigo mini', text: 'Excluir',
      onclick: () => {
        if (!confirm(`Excluir a cobertura de ${s.substituto} por ${s.ausente} em ${dataBR(s.data)}?`)) return;
        comBotao(btnExcluir, '…', async () => {
          await api(`/api/substituicoes/${s.id}`, { method: 'DELETE' });
          aviso('Substituição excluída. Se o afastamento continuar, o turno volta a precisar de cobertura.');
          await listarSubstituicoes(area);
        });
      },
    });
    return el('tr', {}, [
      el('td', { text: rotuloData(s.data) }),
      el('td', { text: `${s.substituto} cobre ${s.ausente}` }),
      el('td', { text: s.motivo || '—' }),
      el('td', { class: 'acoes' }, [btnExcluir]),
    ]);
  })));
}

// =========================================================
// Aba: mudança de horário permanente
// =========================================================
// Resultado da análise de mudança: texto da etiqueta e cor dela.
const STATUS_MUDANCA = {
  livre: ['Pode mudar sem afetar ninguém', 'ok'],
  precisa_realocar: ['Só com realocação de colegas', 'alerta'],
  inviavel: ['Não pode mudar', 'erro'],
  ja_neste_horario: ['Já está neste horário', ''],
  sem_escala: ['Sem escala no período', ''],
};

// Aba de mudança de horário: escolhe o turno de destino e o botão
// 'Analisar quem pode mudar' avalia todo o quadro do setor.
async function abaMudanca() {
  const selTurno = el('select', {}, turnos.map((t) => el('option', {
    value: t.id,
    text: `${t.nome} (${String(t.hora_inicio).slice(0, 5)} às ${String(t.hora_fim).slice(0, 5)})`,
  })));
  const areaResultado = el('div');
  const p = periodo();

  // Pede a análise ao servidor e desenha o resultado na tela.
  async function analisar() {
    if (!selTurno.value) throw new Error('Este setor não tem turnos cadastrados.');
    const { inicio, fim } = periodo();
    const r = await api(`/api/mudanca-horario?setor_id=${setorId}&turno_id=${selTurno.value}&inicio=${inicio}&fim=${fim}`);
    desenharMudanca(areaResultado, r, inicio, fim, analisar);
  }
  const btnAnalisar = el('button', {
    type: 'button', text: 'Analisar quem pode mudar',
    onclick: () => comBotao(btnAnalisar, 'Analisando…', analisar),
  });

  painel().replaceChildren(
    el('h3', { text: 'Quem pode mudar de horário de forma permanente?' }),
    el('p', { class: 'dica', text: `Escolha o horário de destino. O sistema avalia todo o quadro do setor na escala de ${dataBR(p.inicio)} a ${dataBR(p.fim)} (período do topo da página): quem muda sem alterar a escala de ninguém, quem só muda se colegas forem realocados para o horário atual dele — com a lista de quem são — e quem não pode, com o motivo. Aplicar a mudança ajusta a disponibilidade da pessoa; depois é preciso gerar a escala de novo para o período refletir o novo horário.` }),
    turnos.length
      ? el('div', { class: 'form' }, [campo('Horário de destino', selTurno), btnAnalisar])
      : vazio('Este setor não tem turnos cadastrados. Cadastre em Cadastros > Turnos.'),
    areaResultado,
  );
}

// Tabela de quem pode mudar de horário, com o motivo de quem não
// pode. O botão de mudar pede confirmação (avisando quem seria
// realocado) e aplica a mudança.
function desenharMudanca(area, r, inicio, fim, reanalisar) {
  const livres = r.livres.map((f) => f.nome);
  const linhas = r.funcionarios.map((f) => {
    const [rotulo, classe] = STATUS_MUDANCA[f.status] || [f.status, ''];
    const acoes = [];
    if (f.status === 'livre' || f.status === 'precisa_realocar') {
      const nomes = f.realocar.map((x) => x.nome).join(', ');
      const b = el('button', {
        type: 'button', class: f.status === 'livre' ? 'mini' : 'sec mini',
        text: f.status === 'livre' ? `Mudar para ${r.turno_destino.nome}` : 'Mudar com realocação',
        onclick: () => {
          const pergunta = f.status === 'livre'
            ? `Mudar ${f.nome} para o turno ${r.turno_destino.nome} de forma permanente? Ninguém mais é afetado. Depois, gere a escala de novo.`
            : `Mudar ${f.nome} para o turno ${r.turno_destino.nome}? Para isso, estes funcionários serão realocados para o horário atual dele: ${nomes}. Depois, gere a escala de novo.`;
          if (!confirm(pergunta)) return;
          comBotao(b, 'Aplicando…', async () => {
            const resp = await enviar('POST', '/api/mudanca-horario/aplicar', {
              funcionario_id: f.funcionario_id,
              turno_id: r.turno_destino.id,
              inicio, fim,
              confirmar_realocacao: f.status === 'precisa_realocar',
            });
            aviso(`${f.nome} agora é do turno ${r.turno_destino.nome}${resp.realocados.length ? `, com realocação de: ${resp.realocados.join(', ')}` : ''}. ${resp.aviso}`);
            await reanalisar();
          });
        },
      });
      acoes.push(b);
    }
    return el('tr', {}, [
      el('td', {}, [
        linkFuncionario(f.funcionario_id, f.nome),
        el('span', { class: 'detalhe', text: f.tipo_escala === 'fixa' ? 'escala fixa' : 'escala rotativa' }),
      ]),
      el('td', { text: f.turno_atual || '—' }),
      el('td', {}, [
        el('span', { class: 'etiqueta ' + classe, text: rotulo }),
        f.alertas.length ? el('ul', { class: 'alertas' }, f.alertas.map((a) => el('li', { text: a }))) : null,
      ]),
      el('td', {}, f.realocar.length
        ? f.realocar.map((x) => el('span', {
            class: 'detalhe',
            text: `${x.nome} assume o horário atual em ${x.dias.length} dia(s): ${x.dias.map((d) => dataBR(d.data)).join(', ')}`,
          }))
        : [document.createTextNode('—')]),
      el('td', { class: 'acoes' }, acoes.length ? acoes : [document.createTextNode('—')]),
    ]);
  });

  area.replaceChildren(
    el('div', { class: 'resumo' + (livres.length ? ' ok' : '') }, [
      el('p', {
        text: livres.length
          ? `Podem mudar para ${r.turno_destino.nome} sem alterar a escala de ninguém: ${livres.join(', ')}.`
          : `Ninguém pode mudar para ${r.turno_destino.nome} sem afetar o restante do setor no período analisado. Veja o motivo de cada um na tabela.`,
      }),
    ]),
    tabela(['Funcionário', 'Horário atual', 'Situação', 'Quem seria realocado', 'Ação'], linhas),
  );
}

// =========================================================
// Aba: pendências
// =========================================================
// Aba de pendências: botão Atualizar reconfere turnos descobertos
// e ajustes desatualizados no período do topo.
async function abaPendencias() {
  const area = el('div');
  const btnAtualizar = el('button', {
    type: 'button', class: 'sec', text: 'Atualizar',
    onclick: () => comBotao(btnAtualizar, 'Conferindo…', () => desenharPendencias(area)),
  });
  const p = periodo();
  painel().replaceChildren(
    el('h3', { text: 'O que precisa de atenção' }),
    el('p', { class: 'dica', text: `Turnos abaixo da cobertura mínima e ajustes (trocas/substituições) que a escala base deixou para trás, entre ${dataBR(p.inicio)} e ${dataBR(p.fim)}. Se o período mudar no topo da página, clique em Atualizar.` }),
    el('div', { class: 'form' }, [btnAtualizar]),
    area,
  );
  await desenharPendencias(area);
}

// Busca as pendências e desenha: ou 'tudo certo', ou as tabelas
// de turnos abaixo da cobertura e de ajustes desatualizados.
async function desenharPendencias(area) {
  const { inicio, fim } = periodo();
  const r = await api(`/api/escala/pendencias?setor_id=${setorId}&inicio=${inicio}&fim=${fim}`);
  const partes = [];
  if (!r.turnos_descobertos.length && !r.ajustes_desatualizados.length) {
    partes.push(el('div', { class: 'resumo ok' }, [
      el('p', { text: 'Tudo certo neste período: nenhum turno abaixo da cobertura mínima e nenhum ajuste desatualizado.' }),
    ]));
  }
  if (r.turnos_descobertos.length) {
    partes.push(el('h3', { text: 'Turnos abaixo da cobertura mínima' }));
    partes.push(tabela(['Data', 'Turno', 'Requisito', 'Faltam'], r.turnos_descobertos.map((d) => el('tr', {}, [
      el('td', { text: rotuloData(d.data) }),
      el('td', { text: d.turno || '—' }),
      el('td', { text: d.requisito || 'Total do turno' }),
      el('td', { text: d.faltam === 1 ? '1 pessoa' : `${d.faltam} pessoas` }),
    ]))));
    partes.push(el('p', { class: 'dica', text: 'Para resolver: registre uma substituição na aba "Férias, faltas e substituições", peça uma troca de folga, ou gere a escala de novo depois de ajustar cadastros e disponibilidade.' }));
  }
  if (r.ajustes_desatualizados.length) {
    partes.push(el('h3', { text: 'Ajustes que a escala base deixou para trás' }));
    partes.push(el('p', { class: 'dica', text: 'Estas trocas/substituições foram aprovadas sobre uma escala que depois foi gerada de novo, então não estão mais valendo na escala efetiva. Cancele/exclua o ajuste e, se ainda fizer sentido, peça de novo sobre a escala atual.' }));
    partes.push(tabela(['Tipo', 'Registro'], r.ajustes_desatualizados.map((a) => el('tr', {}, [
      el('td', { text: a.tipo === 'troca' ? 'Troca de folga' : 'Substituição' }),
      el('td', { text: `#${a.id}` }),
    ]))));
  }
  area.replaceChildren(...partes);
}

// =========================================================
// Navegação e início
// =========================================================
// Qual função desenha cada aba (o nome vem do botão clicado).
const ABAS = { trocas: abaTrocas, afastamentos: abaAfastamentos, mudanca: abaMudanca, pendencias: abaPendencias };

// Desenha a aba aberta (e marca a aba ativa para o teclado e o
// leitor de tela). Sem setor cadastrado, mostra o caminho.
async function desenhar() {
  document.querySelectorAll('#abas button').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.aba === aba));
    b.tabIndex = b.dataset.aba === aba ? 0 : -1; // Tab entra na aba ativa; setas trocam
  });
  if (!setorId) {
    painel().replaceChildren(vazio('Nenhum setor cadastrado. Abra a aba Cadastros para criar o setor, os turnos e os funcionários.'));
    return;
  }
  try { await ABAS[aba](); } catch (e) { falha(e); }
}

// Carrega funcionários e turnos do setor escolhido.
async function carregarSetor() {
  setorId = Number($('#setor').value) || null;
  if (!setorId) { funcs = []; turnos = []; return; }
  [funcs, turnos] = await Promise.all([
    api(`/api/funcionarios?setor_id=${setorId}`),
    api(`/api/turnos?setor_id=${setorId}`),
  ]);
}

// Arranque da página: período começa na próxima segunda, carrega
// os setores e desenha a primeira aba.
async function iniciar() {
  $('#inicio').value = proximaSegunda(hojeISO());
  try {
    const setores = await api('/api/setores');
    $('#setor').replaceChildren(...setores.map((s) => el('option', { value: s.id, text: s.nome })));
    if (!setores.length) aviso('Nenhum setor cadastrado. Abra a aba Cadastros para montar o setor primeiro.', 'erro');
    await carregarSetor();
    await desenhar();
  } catch (e) { falha(e); }
}

// Clique troca de aba; setas ←/→ (e Home/End) também, como manda
// o padrão de abas para quem navega pelo teclado.
const botoesAbas = [...document.querySelectorAll('#abas button')];
botoesAbas.forEach((b, i) => {
  b.addEventListener('click', () => { aba = b.dataset.aba; aviso(''); desenhar(); });
  b.addEventListener('keydown', (ev) => {
    const destino = ev.key === 'ArrowRight' ? (i + 1) % botoesAbas.length
      : ev.key === 'ArrowLeft' ? (i - 1 + botoesAbas.length) % botoesAbas.length
      : ev.key === 'Home' ? 0
      : ev.key === 'End' ? botoesAbas.length - 1 : null;
    if (destino === null) return;
    ev.preventDefault();
    botoesAbas[destino].focus();
    botoesAbas[destino].click();
  });
});
// Trocar o setor recarrega funcionários/turnos e redesenha a aba.
// Mudar o período redesenha as pendências (as outras abas usam o
// período só quando o botão delas é clicado).
$('#setor').addEventListener('change', async () => {
  try { aviso(''); await carregarSetor(); await desenhar(); } catch (e) { falha(e); }
});
$('#inicio').addEventListener('change', () => {
  if ($('#inicio').value) $('#inicio').value = proximaSegunda($('#inicio').value); // sempre segunda-feira
  if (aba === 'pendencias') desenhar();
});
$('#semanas').addEventListener('change', () => { if (aba === 'pendencias') desenhar(); });
// Abre a página.
iniciar();
