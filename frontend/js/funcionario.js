/* =========================================================
   Tela do funcionário (funcionario.html?id=123). Requer comum.js.
   - Resumo das semanas do período escolhido no topo (meta
     ajustada pelas férias: semana de férias não é erro).
   - Escala e horários em calendário do mês fechado.
   - Horários (disponibilidade/escala fixa) e férias/afastamentos,
     com botão para adicionar afastamento programado (data e,
     se quiser, horário — ex.: cirurgia) numa janela flutuante.
   ========================================================= */

// Nome bonito de cada tipo de afastamento.
const TIPO_AFASTAMENTO = { ferias: 'Férias', falta: 'Falta', outro: 'Afastamento' };
const ORIGEM = { troca: 'Troca de folga', substituicao: 'Substituição' }; // só os ajustes que aparecem no calendário
// Nome de cada mês, para o título do calendário.
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
// Quem é a pessoa desta tela: o id que veio no endereço (?id=123).
const funcionarioId = new URLSearchParams(location.search).get('id');
let nomeFuncionario = '';

// Horas do jeito brasileiro: 8 vira '8h', 7.5 vira '7,5h'.
const fmtH = (h) => (Number.isInteger(h) ? `${h}h` : `${String(h).replace('.', ',')}h`);
// Hora sem os segundos: '14:00:00' vira '14:00'.
const hhmm = (t) => String(t || '').slice(0, 5);

// Tabela simples com cabeçalho (as áreas que rolam ficam fora).
function tabela(cabecalho, linhas) {
  return el('table', { class: 'tabela' }, [
    el('thead', {}, [el('tr', {}, cabecalho.map((t) => el('th', { scope: 'col', text: t })))]),
    el('tbody', {}, linhas),
  ]);
}
// Mensagem de 'nada aqui ainda', centralizada e discreta.
const vazio = (texto) => el('p', { class: 'vazio', text: texto });

// ---------- resumo das semanas (período do topo) ----------
// Etiqueta da semana: ponto de atenção, justificado por
// férias/feriado, afastado a semana toda ou jornada fechada.
function situacaoSemana(s) {
  if (s.ponto_de_atencao) return ['Ponto de atenção', 'situacao-atencao'];
  if (s.justificado_por_ferias) return [s.dias_feriado && !s.dias_ferias ? 'Justificado por feriado' : 'Justificado por férias/feriado', 'situacao-justificado'];
  if (s.dias_afastamento >= 7) return ['Afastado a semana toda', 'situacao-afastado'];
  return ['Jornada fechada', 'situacao-ok'];
}

// Arredonda para uma casa decimal (contas de horas).
const arred1 = (n) => Math.round(n * 10) / 10;
// Dia curtinho: 'seg 26/12'.
const rotuloDiaCurto = (data) => `${DIAS_LONGOS[diaSemana(data)].slice(0, 3)} ${curto(data)}`;
// Lista de dias curtinhos separados por vírgula.
const listaDias = (dias) => dias.map((e) => rotuloDiaCurto(e.data)).join(', ');
// Duração entre dois horários em horas (vira a noite se precisar).
function duracaoEntre(inicio, fim) {
  // Hora virada em minutos desde a meia-noite.
  const minutos = (t) => { const [h, m] = hhmm(t).split(':').map(Number); return h * 60 + m; };
  let d = minutos(fim) - minutos(inicio);
  if (d <= 0) d += 24 * 60;
  return d / 60;
}

// Monta a explicação do ponto de atenção só com evidências da própria semana:
// conta da meta, dias trabalhados/folga/sem escala, afastamentos e disponibilidade.
// Quando a causa exata não está registrada (ex.: turno lotado na geração),
// o texto diz isso em vez de inventar um motivo.
// Monta a explicação do ponto de atenção só com o que a própria
// semana mostra: conta da meta, dias trabalhados/folga/sem
// escala, afastamentos e disponibilidade. Se a causa exata não
// foi registrada, o texto diz isso em vez de inventar motivo.
function explicacaoAtencao(s, dados) {
  const dias = dados.escala.filter((e) => e.data >= s.semana_inicio && e.data <= s.semana_fim);
  const trabalhados = dias.filter((e) => e.turno_id);
  const folgas = dias.filter((e) => e.tem_registro && !e.turno_id && !e.afastamento_tipo && !e.feriado_empresa_fechada);
  const semEscala = dias.filter((e) => !e.tem_registro && !e.turno_id && !e.afastamento_tipo);
  const afastados = dias.filter((e) => e.afastamento_tipo && !e.turno_id);
  const faltam = arred1(Math.max(0, (s.limiar_atencao ?? s.meta_ajustada) - s.horas));
  const descontoFerias = arred1(Math.max(0, s.meta - s.meta_ajustada));
  const afastamentos = (dados.afastamentos || []).filter((a) =>
    a.data_inicio <= s.semana_fim && a.data_fim >= s.semana_inicio);
  const afastamentosNaoFerias = afastamentos.filter((a) => a.tipo !== 'ferias');

  const fixa = dados.funcionario.tipo_escala === 'fixa';
  const horarios = fixa ? dados.horarios.escala_fixa : dados.horarios.disponibilidade;
  const porDiaSemana = new Map();
  for (const h of horarios || []) {
    if (!porDiaSemana.has(h.dia_semana)) porDiaSemana.set(h.dia_semana, []);
    porDiaSemana.get(h.dia_semana).push(h);
  }
  const turnosCadastrados = [...new Set((horarios || []).map((h) => h.turno))];
  const folgasSemHorario = folgas.filter((e) => !(porDiaSemana.get(e.dia_semana) || []).length);
  const folgasComHorario = folgas.filter((e) => !e.motivo_folga_detalhe && (porDiaSemana.get(e.dia_semana) || []).length);
  const horasEscalaFixa = fixa
    ? arred1((horarios || []).reduce((soma, h) => soma + duracaoEntre(h.hora_inicio, h.hora_fim), 0))
    : null;

  const motivos = [];
  const motivosRegistrados = folgas.filter((e) => e.motivo_folga_detalhe);
  if (motivosRegistrados.length) {
    const grupos = new Map();
    for (const e of motivosRegistrados) {
      const chave = `${e.motivo_folga_codigo}|${e.motivo_folga_detalhe}`;
      if (!grupos.has(chave)) grupos.set(chave, []);
      grupos.get(chave).push(e);
    }
    const titulos = {
      lotacao_maxima: 'Motivo registrado: lotação máxima',
      regra_regime: 'Motivo registrado: regra do regime',
      distribuicao_gerador: 'Motivo registrado: distribuição da geração',
      jornada_completa: 'Motivo registrado: jornada já completa',
      sem_disponibilidade: 'Motivo registrado: sem disponibilidade',
      fora_escala_fixa: 'Motivo registrado: fora da escala fixa',
      afastamento: 'Motivo registrado: afastamento',
      feriado: 'Motivo registrado: feriado',
    };
    for (const [chave, diasGrupo] of grupos) {
      const [codigo, detalhe] = chave.split('|');
      motivos.push({
        titulo: titulos[codigo] || 'Motivo registrado da folga',
        detalhe: `${listaDias(diasGrupo)} — ${detalhe}`,
      });
    }
  }
  if (semEscala.length) {
    motivos.push({
      titulo: 'Semana ainda sem escala completa',
      detalhe: `${semEscala.length} dia(s) sem escala gerada (${listaDias(semEscala)}). ` +
        'Nesses dias não há turno nem folga registrados, então eles entram como 0h no resumo. ' +
        'Gere ou confira a escala desse período antes de tratar como problema de jornada.',
    });
  }
  if (afastamentosNaoFerias.length) {
    const lista = afastamentosNaoFerias.map((a) => {
      const rotulo = a.motivo || TIPO_AFASTAMENTO[a.tipo] || 'Afastamento';
      const horario = a.hora_inicio ? `, ${hhmm(a.hora_inicio)} às ${hhmm(a.hora_fim)}` : '';
      return `${rotulo} (${dataBR(a.data_inicio)} a ${dataBR(a.data_fim)}${horario})`;
    }).join('; ');
    motivos.push({
      titulo: 'Afastamento que não reduz a meta',
      detalhe: `${lista}. Férias e feriado com empresa fechada ajustam a meta; ` +
        'falta e outro afastamento derrubam as horas trabalhadas, mas a meta continua a mesma.',
    });
  }
  if (s.dias_ferias || s.dias_feriado) {
    motivos.push({
      titulo: 'Férias/feriado já foram descontados',
      detalhe: `A meta caiu de ${fmtH(s.meta)} para ${fmtH(s.meta_ajustada)} por causa de ` +
        `${s.dias_ferias || 0} dia(s) de férias e ${s.dias_feriado || 0} feriado(s) com empresa fechada. ` +
        `Mesmo assim ainda faltaram ${fmtH(faltam)} para o limiar da semana.`,
    });
  }
  if (fixa && horasEscalaFixa < s.meta_ajustada) {
    motivos.push({
      titulo: 'Escala fixa cadastrada abaixo da meta',
      detalhe: `Os turnos fixos cadastrados somam ${fmtH(horasEscalaFixa)} por semana, ` +
        `abaixo da meta ajustada de ${fmtH(s.meta_ajustada)}. Sem turno extra, troca ou ajuste no cadastro, a jornada não fecha.`,
    });
  }
  if (!fixa && !(horarios || []).length) {
    motivos.push({
      titulo: 'Sem disponibilidade cadastrada',
      detalhe: 'Não há nenhum dia/turno de disponibilidade cadastrado para esta pessoa, ' +
        'então o gerador não tem onde encaixá-la na escala rotativa.',
    });
  }
  if (!fixa && folgasSemHorario.length) {
    motivos.push({
      titulo: 'Folga em dia sem disponibilidade',
      detalhe: `Em ${listaDias(folgasSemHorario)} não há disponibilidade cadastrada, ` +
        'então esses dias não poderiam virar turno sem mudar o cadastro de horários.',
    });
  }
  if (!fixa && turnosCadastrados.length === 1) {
    motivos.push({
      titulo: 'Disponibilidade restrita a um turno',
      detalhe: `A disponibilidade cadastrada é somente para o turno ${turnosCadastrados[0]}. ` +
        'Se esse turno lota ou alguma regra de descanso impede o encaixe, a pessoa fica abaixo da jornada.',
    });
  }
  if (!fixa && folgasComHorario.length) {
    const opcoes = [...new Set(folgasComHorario.flatMap((e) =>
      (porDiaSemana.get(e.dia_semana) || []).map((h) => h.turno)))].join(', ');
    motivos.push({
      titulo: 'Havia disponibilidade, mas não entrou nesses dias',
      detalhe: `Folga em ${listaDias(folgasComHorario)}, mesmo podendo trabalhar em ${opcoes}. ` +
        'Esta escala foi gerada antes do registro de motivo da folga, então a causa provável é lotação máxima, ' +
        'limite de dias seguidos, descanso entre turnos ou distribuição para fechar a cobertura. Gere de novo para gravar o motivo exato.',
    });
  }
  const ajustes = trabalhados.filter((e) => e.origem === 'troca' || e.origem === 'substituicao');
  if (ajustes.length) {
    motivos.push({
      titulo: 'Trocas/substituições mexeram na semana',
      detalhe: `Turno assumido por troca ou substituição em ${listaDias(ajustes)}. ` +
        'Confira se algum ajuste tirou horas desta semana sem repor em outro dia.',
    });
  }
  if (!motivos.length) {
    motivos.push({
      titulo: 'Jornada abaixo da meta',
      detalhe: `Foram ${fmtH(s.horas)} trabalhadas de ${fmtH(s.meta_ajustada)} esperadas, ` +
        `com ${trabalhados.length} dia(s) de turno e ${folgas.length} folga(s) na semana.`,
    });
  }

  let conclusao;
  if (semEscala.length) {
    conclusao = 'Leitura rápida: primeiro gere ou confira a escala dos dias sem registro. ' +
      'Se depois disso as horas continuarem abaixo da meta ajustada, aí sim é um problema de jornada/disponibilidade.';
  } else if (afastamentosNaoFerias.length) {
    conclusao = 'Leitura rápida: o alerta vem principalmente de afastamento que a regra atual não justifica automaticamente. ' +
      'Se for um afastamento programado e aprovado, vale decidir se ele também deve reduzir a meta, como as férias.';
  } else if (!fixa && (!(horarios || []).length || folgasSemHorario.length || turnosCadastrados.length === 1)) {
    conclusao = 'Leitura rápida: o gargalo parece ser a disponibilidade cadastrada. ' +
      'Ampliar dias/turnos possíveis ou revisar a lotação do turno permitido são os caminhos para fechar a jornada.';
  } else if (fixa && horasEscalaFixa < s.meta_ajustada) {
    conclusao = 'Leitura rápida: do jeito que a escala fixa está cadastrada, a meta não fecha sozinha. ' +
      'É preciso ajustar os turnos fixos, a jornada cadastrada ou prever turno extra.';
  } else if (motivosRegistrados.length) {
    conclusao = 'Leitura rápida: use os motivos registrados acima — eles foram gravados na geração da escala. ' +
      'Lotação pede rever máximo/cobertura; regra do regime pede rever disponibilidade, descanso ou jornada; distribuição pede gerar de novo após ajustar cobertura/disponibilidade.';
  } else {
    conclusao = 'Leitura rápida: não há afastamento nem falta de disponibilidade explicando tudo. ' +
      'Gere a escala de novo para registrar o motivo exato de cada folga e confira a lotação dos turnos nesses dias.';
  }

  return {
    dias, trabalhados, folgas, semEscala, afastados, faltam, descontoFerias,
    motivos, conclusao, porDiaSemana, fixa,
  };
}

// Janela do ponto de atenção e o link que a abriu (para devolver o foco).
const modalAtencao = $('#modal-atencao');
let linkAtencaoAtual = null;

// Fecha a janela do ponto de atenção e devolve o foco ao link.
function fecharModalAtencao() {
  modalAtencao.hidden = true;
  document.body.classList.remove('modal-aberto');
  if (linkAtencaoAtual) linkAtencaoAtual.focus();
}

// Abre a janela do ponto de atenção: conta da meta, motivos,
// dia a dia da semana e uma leitura rápida do que fazer.
function abrirModalAtencao(s, dados, link) {
  const x = explicacaoAtencao(s, dados);
  linkAtencaoAtual = link || null;
  $('#titulo-atencao').textContent = `Ponto de atenção — semana de ${curto(s.semana_inicio)} a ${curto(s.semana_fim)}`;
  $('#subtitulo-atencao').textContent = `${dados.funcionario.nome} · ${dados.funcionario.setor_nome}`;

  const contas = [
    ['Meta original', fmtH(s.meta)],
    ...(x.descontoFerias ? [['Desconto férias/feriado', `−${fmtH(x.descontoFerias)}`]] : []),
    ['Meta ajustada', fmtH(s.meta_ajustada)],
    ...((s.limiar_atencao ?? s.meta_ajustada) !== s.meta_ajustada
      ? [['Limiar 12x36', fmtH(s.limiar_atencao)]] : []),
    ['Horas trabalhadas', fmtH(s.horas)],
    ['Banco da semana', `${s.banco_horas_semana > 0 ? '+' : ''}${fmtH(s.banco_horas_semana || 0)}`],
    ['Faltam', fmtH(x.faltam)],
  ];
  // Situação de um dia da semana para a tabela da janela:
  // turno, afastamento, feriado, sem escala ou folga (com motivo).
  const situacaoDia = (e) => {
    if (e.turno) {
      const obs = [
        e.origem === 'troca' || e.origem === 'substituicao' ? ORIGEM[e.origem] : null,
        e.afastamento_tipo
          ? `${e.afastamento_motivo || TIPO_AFASTAMENTO[e.afastamento_tipo]}${e.afastamento_hora_inicio ? ` ${hhmm(e.afastamento_hora_inicio)}–${hhmm(e.afastamento_hora_fim)}` : ''}`
          : null,
      ].filter(Boolean).join(' · ');
      return [e.turno, `${e.hora_inicio} às ${e.hora_fim} (${fmtH(e.duracao)})`, obs || '—'];
    }
    if (e.afastamento_tipo) {
      const horario = e.afastamento_hora_inicio
        ? `${hhmm(e.afastamento_hora_inicio)} às ${hhmm(e.afastamento_hora_fim)}` : 'dia inteiro';
      return [TIPO_AFASTAMENTO[e.afastamento_tipo] || 'Afastado', horario, e.afastamento_motivo || '—'];
    }
    if (e.feriado_empresa_fechada) return ['Feriado', 'empresa fechada', e.feriado_nome || '—'];
    if (!e.tem_registro) return ['Sem escala', '—', 'dia ainda não gerado'];
    if (e.motivo_folga_detalhe) return ['Folga', '—', e.motivo_folga_detalhe];
    const opcoes = (x.porDiaSemana.get(e.dia_semana) || []).map((h) => h.turno);
    return ['Folga', '—', opcoes.length
      ? (x.fixa ? `turno fixo cadastrado: ${opcoes.join(', ')}` : `podia trabalhar: ${opcoes.join(', ')}`)
      : (x.fixa ? 'fora da escala fixa' : 'sem disponibilidade cadastrada')];
  };

  $('#conteudo-atencao').replaceChildren(
    el('div', { class: 'atencao-alerta' }, [
      el('strong', { text: `Faltam ${fmtH(x.faltam)} para fechar o limiar da semana. ` }),
      document.createTextNode(
        `${dados.funcionario.nome} trabalhou ${fmtH(s.horas)} de ${fmtH(s.meta_ajustada)} esperadas ` +
        `na semana de ${dataBR(s.semana_inicio)} a ${dataBR(s.semana_fim)}: ` +
        `${x.trabalhados.length} dia(s) de turno, ${x.folgas.length} folga(s)` +
        `${x.afastados.length ? `, ${x.afastados.length} dia(s) afastado(a)` : ''}` +
        `${x.semEscala.length ? ` e ${x.semEscala.length} dia(s) sem escala gerada` : ''}.`),
    ]),
    el('dl', { class: 'atencao-contas' }, contas.map(([rotulo, valor]) =>
      el('div', {}, [el('dt', { text: rotulo }), el('dd', { text: valor })]))),
    el('section', { class: 'atencao-secao' }, [
      el('h3', { text: 'Qual é o ponto de atenção' }),
      el('ul', { class: 'atencao-motivos' }, x.motivos.map((m) =>
        el('li', {}, [
          el('strong', { text: m.titulo }),
          el('span', { class: 'detalhe', text: m.detalhe }),
        ]))),
    ]),
    el('section', { class: 'atencao-secao' }, [
      el('h3', { text: 'Dia a dia da semana' }),
      el('div', { class: 'rolagem moldura' }, [
        tabela(['Data', 'Situação', 'Horário', 'Observação'], x.dias.map((e) => {
          const [situacao, horario, obs] = situacaoDia(e);
          return el('tr', {}, [
            el('td', { text: `${DIAS_LONGOS[e.dia_semana]} ${curto(e.data)}` }),
            el('td', { text: situacao }),
            el('td', { text: horario }),
            el('td', { text: obs }),
          ]);
        })),
      ]),
    ]),
    el('p', { class: 'atencao-conclusao', text: x.conclusao }),
  );
  modalAtencao.hidden = false;
  document.body.classList.add('modal-aberto');
  $('#btn-fechar-atencao').focus();
}

// Fechar a janela do ponto de atenção: botão, 'Entendi', clique
// fora dela ou tecla Esc.
$('#btn-fechar-atencao').addEventListener('click', fecharModalAtencao);
$('#btn-entendi-atencao').addEventListener('click', fecharModalAtencao);
modalAtencao.addEventListener('click', (ev) => { if (ev.target === modalAtencao) fecharModalAtencao(); });
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !modalAtencao.hidden) fecharModalAtencao();
});

// Tabela do resumo das semanas. Semana com ponto de atenção vira
// link que abre a janela explicando o motivo.
function desenharResumo(resumo, dados) {
  const area = $('#resumo-semanas');
  if (!resumo.length) { area.replaceChildren(vazio('Sem semanas no período.')); return; }
  area.replaceChildren(tabela(
    ['Semana', 'Horas', 'Meta', 'Meta ajustada', 'Banco da semana', 'Dias trabalhados', 'Folgas', 'Situação'],
    resumo.map((s) => {
      const [rotulo, classe] = situacaoSemana(s);
      let situacao;
      if (s.ponto_de_atencao) {
        const link = el('a', {
          class: 'etiqueta ' + classe + ' link-atencao',
          href: '#',
          title: 'Ver qual é o ponto de atenção desta semana',
          'aria-haspopup': 'dialog',
          text: rotulo,
          onclick: (ev) => {
            ev.preventDefault();
            abrirModalAtencao(s, dados, ev.currentTarget || link);
          },
        });
        situacao = link;
      } else {
        situacao = el('span', { class: 'etiqueta ' + classe, text: rotulo });
      }
      return el('tr', {}, [
        el('td', { text: `${curto(s.semana_inicio)} a ${curto(s.semana_fim)}` }),
        el('td', { class: 'num', text: fmtH(s.horas) }),
        el('td', { class: 'num', text: fmtH(s.meta) }),
        el('td', { class: 'num', text: (s.dias_ferias || s.dias_feriado) ? fmtH(s.meta_ajustada) : '—' }),
        el('td', { class: 'num', text: `${s.banco_horas_semana > 0 ? '+' : ''}${fmtH(s.banco_horas_semana || 0)}` }),
        el('td', { class: 'num', text: s.dias_trabalhados }),
        el('td', { class: 'num', text: s.folgas }),
        el('td', {}, [
          situacao,
          s.ponto_de_atencao
            ? el('span', { class: 'detalhe', text: 'clique para ver o motivo' })
            : (s.dias_ferias || s.dias_feriado) ? el('span', { class: 'detalhe', text: `${s.dias_ferias || 0} dia(s) de férias · ${s.dias_feriado || 0} feriado(s)` }) : null,
        ]),
      ]);
    })));
}

// ---------- calendário do mês fechado ----------
// Primeiro e último dia do mês escolhido ('AAAA-MM').
function limitesDoMes(mes) { // mes = 'AAAA-MM'
  const [ano, m] = mes.split('-').map(Number);
  const ultimoDia = new Date(Date.UTC(ano, m, 0)).getUTCDate();
  return { inicio: `${mes}-01`, fim: `${mes}-${String(ultimoDia).padStart(2, '0')}`, ano, m, ultimoDia };
}
// Anda meses para frente/trás: '2026-12' + 1 vira '2027-01'.
function somarMes(mes, n) {
  const [ano, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(ano, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Calendário do mês fechado (dia 1 ao último, semana começando
// na segunda): turno e horário, folga, férias, afastamento,
// feriado ou 'sem escala'; hoje ganha contorno verde.
function desenharCalendario(dados, mes) {
  const area = $('#escala');
  const { ano, m, ultimoDia } = limitesDoMes(mes);
  const porData = new Map(dados.escala.map((e) => [e.data, e]));
  const hoje = hojeISO();
  const celulas = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom']
    .map((d) => el('div', { class: 'dia-semana', text: d }));
  const deslocamento = (diaSemana(`${mes}-01`) + 6) % 7; // segunda = primeira coluna
  for (let i = 0; i < deslocamento; i++) celulas.push(el('div', { class: 'celula-dia vazia' }));

  for (let dia = 1; dia <= ultimoDia; dia++) {
    const data = `${mes}-${String(dia).padStart(2, '0')}`;
    const e = porData.get(data);
    const fds = e && (e.dia_semana === 0 || e.dia_semana === 6);
    let classe = 'celula-dia';
    const filhos = [el('span', { class: 'numero-dia', text: dia })];
    if (e?.feriado_empresa_fechada && !e.turno) {
      classe += ' feriado';
      filhos.push(
        el('span', { class: 'etiqueta', text: 'Feriado' }),
        el('span', { class: 'detalhe', text: e.feriado_nome || 'Empresa fechada' }),
      );
    } else if (!e || (!e.turno && !e.afastamento_tipo && !e.tem_registro)) {
      classe += ' sem-escala';
      filhos.push(el('span', { class: 'etiqueta', text: 'Sem escala' }));
    } else if (e.turno) {
      filhos.push(
        el('span', { class: 'turno-dia', text: e.turno }),
        el('span', { class: 'horario-dia', text: `${e.hora_inicio} às ${e.hora_fim}` }),
      );
      if (e.origem === 'troca' || e.origem === 'substituicao') {
        filhos.push(el('span', { class: 'detalhe', text: ORIGEM[e.origem] }));
      }
      if (e.feriado_nome && !e.feriado_empresa_fechada) {
        filhos.push(el('span', { class: 'detalhe', text: `Feriado trabalhado: ${e.feriado_nome}` }));
      }
      if (e.afastamento_tipo) { // afastamento parcial fora do horário do turno
        const rotulo = e.afastamento_motivo || TIPO_AFASTAMENTO[e.afastamento_tipo];
        const horario = e.afastamento_hora_inicio ? ` ${hhmm(e.afastamento_hora_inicio)}–${hhmm(e.afastamento_hora_fim)}` : '';
        filhos.push(el('span', { class: 'detalhe', text: `${rotulo}${horario}` }));
      }
    } else if (e.afastamento_tipo) {
      classe += e.afastamento_tipo === 'ferias' ? ' ferias' : ' afastado';
      filhos.push(el('span', {
        class: 'etiqueta ' + (e.afastamento_tipo === 'ferias' ? 'situacao-justificado' : 'situacao-afastado'),
        text: TIPO_AFASTAMENTO[e.afastamento_tipo] || 'Afastado',
      }));
      if (e.afastamento_hora_inicio) {
        filhos.push(el('span', { class: 'horario-dia', text: `${hhmm(e.afastamento_hora_inicio)} às ${hhmm(e.afastamento_hora_fim)}` }));
      }
      if (e.afastamento_motivo) filhos.push(el('span', { class: 'detalhe', text: e.afastamento_motivo }));
    } else {
      classe += ' folga';
      filhos.push(el('span', { class: 'etiqueta', text: 'Folga' }));
      if (e.motivo_folga_detalhe) {
        filhos.push(el('span', { class: 'detalhe', text: e.motivo_folga_detalhe }));
      }
    }
    if (fds) classe += ' fim-de-semana';
    if (data === hoje) classe += ' hoje';
    celulas.push(el('div', { class: classe, title: `${DIAS_LONGOS[diaSemana(data)]} ${dataBR(data)}${e?.motivo_folga_detalhe ? ' — ' + e.motivo_folga_detalhe : ''}${e?.feriado_nome ? ' — Feriado: ' + e.feriado_nome : ''}` }, filhos));
  }
  area.replaceChildren(
    el('p', { class: 'dica', text: `${MESES[m - 1]} de ${ano} — mês fechado, do dia 1 ao dia ${ultimoDia}.` }),
    el('div', { class: 'calendario', role: 'group', 'aria-label': `Escala de ${MESES[m - 1]} de ${ano}` }, celulas),
  );
}

// Busca os dados do mês escolhido e desenha o calendário.
async function carregarMes() {
  const mes = $('#mes').value;
  if (!funcionarioId || !mes) return;
  const { inicio, fim } = limitesDoMes(mes);
  try {
    const dados = await api(`/api/funcionarios/${encodeURIComponent(funcionarioId)}/detalhes?inicio=${inicio}&fim=${fim}`);
    desenharCalendario(dados, mes);
  } catch (e) { falha(e); }
}

// ---------- horários e afastamentos ----------
// Horários da pessoa: disponibilidade (rotativa) ou escala fixa,
// um dia da semana por linha, de segunda a domingo.
function desenharHorarios(dados) {
  const area = $('#horarios');
  const fixa = dados.funcionario.tipo_escala === 'fixa';
  $('#titulo-horarios').textContent = fixa ? 'Escala fixa (horários)' : 'Disponibilidade (quando pode trabalhar)';
  const itens = fixa ? dados.horarios.escala_fixa : dados.horarios.disponibilidade;
  if (!itens.length) {
    area.replaceChildren(vazio(fixa
      ? 'Nenhum dia de escala fixa cadastrado. Defina em Cadastros > Horários de cada pessoa.'
      : 'Nenhuma disponibilidade cadastrada. Defina em Cadastros > Horários de cada pessoa.'));
    return;
  }
  const porDia = new Map();
  for (const i of itens) {
    if (!porDia.has(i.dia_semana)) porDia.set(i.dia_semana, []);
    porDia.get(i.dia_semana).push(`${i.turno} (${hhmm(i.hora_inicio)} às ${hhmm(i.hora_fim)})`);
  }
  const ordem = [1, 2, 3, 4, 5, 6, 0];
  area.replaceChildren(tabela(['Dia', fixa ? 'Turno fixo' : 'Turnos em que pode trabalhar'],
    ordem.map((d) => el('tr', {}, [
      el('td', { text: DIAS_LONGOS[d] }),
      el('td', { text: porDia.has(d) ? porDia.get(d).join(' · ') : '—' }),
    ]))));
}

// Lista de férias/afastamentos com período, motivo, duração e
// situação (programado, em andamento ou encerrado).
function desenharAfastamentos(afastamentos) {
  const area = $('#afastamentos');
  if (!afastamentos.length) {
    area.replaceChildren(vazio('Nenhuma férias ou afastamento registrado. Use o botão Adicionar para marcar com antecedência.'));
    return;
  }
  const hoje = hojeISO();
  // Quantos dias tem o período, contando o primeiro e o último.
  const diasEntre = (ini, fim) => Math.round((new Date(fim + 'T00:00:00Z') - new Date(ini + 'T00:00:00Z')) / 86400000) + 1;
  area.replaceChildren(tabela(['Tipo', 'Período', 'Situação'],
    afastamentos.map((a) => {
      const situacao = hoje < a.data_inicio ? 'Programado' : hoje > a.data_fim ? 'Encerrado' : 'Em andamento';
      const periodo = a.hora_inicio
        ? `${dataBR(a.data_inicio)} ${hhmm(a.hora_inicio)} a ${dataBR(a.data_fim)} ${hhmm(a.hora_fim)}`
        : `${dataBR(a.data_inicio)} a ${dataBR(a.data_fim)}`;
      return el('tr', {}, [
        el('td', {}, [el('span', {
          class: 'etiqueta ' + (a.tipo === 'ferias' ? 'situacao-justificado' : 'situacao-afastado'),
          text: TIPO_AFASTAMENTO[a.tipo] || a.tipo,
        })]),
        el('td', {}, [
          document.createTextNode(periodo),
          el('span', {
            class: 'detalhe',
            text: [a.motivo, `${diasEntre(a.data_inicio, a.data_fim)} dia(s)`].filter(Boolean).join(' · '),
          }),
        ]),
        el('td', { text: situacao }),
      ]);
    })));
}


// Banco de horas: cartões de saldo, formulário de lançamento
// manual (data, horas, tipo, motivo) e a lista de lançamentos.
function desenharBancoHoras(dados) {
  const area = $('#banco-horas');
  const b = dados.banco_horas || {
    saldo_inicial: 0, total_lancamentos: 0, saldo_lancamentos: 0,
    variacao_escala_periodo: 0, saldo_estimado_periodo: 0, lancamentos: [],
  };
  // Saldo com sinal: '+2h', '-4h', '0h'.
  const fmtSaldo = (h) => `${h > 0 ? '+' : ''}${fmtH(Math.round(Number(h || 0) * 100) / 100)}`;
  // Cor do saldo: verde se positivo, vermelho se negativo.
  const classeSaldo = (h) => Number(h) > 0 ? 'positivo' : Number(h) < 0 ? 'negativo' : '';
  const cards = el('dl', { class: 'banco-cards' }, [
    ['Saldo inicial', b.saldo_inicial],
    ['Lançamentos manuais', b.total_lancamentos],
    ['Saldo registrado', b.saldo_lancamentos],
    ['Variação da escala no período', b.variacao_escala_periodo],
    ['Saldo estimado com o período', b.saldo_estimado_periodo],
  ].map(([rotulo, valor]) => el('div', {}, [
    el('dt', { text: rotulo }),
    el('dd', { class: classeSaldo(valor), text: fmtSaldo(valor) }),
  ])));

  const inData = el('input', { type: 'date', required: true, value: hojeISO() });
  const inHoras = el('input', { type: 'number', step: '0.25', required: true, placeholder: 'Ex.: 2 ou -4' });
  const inTipo = el('select', {}, [
    el('option', { value: 'credito', text: 'Crédito' }),
    el('option', { value: 'debito', text: 'Débito' }),
    el('option', { value: 'ajuste', text: 'Ajuste' }),
    el('option', { value: 'feriado', text: 'Feriado trabalhado' }),
    el('option', { value: 'hora_extra', text: 'Hora extra' }),
    el('option', { value: 'folga_compensatoria', text: 'Folga compensatória' }),
  ]);
  const inMotivo = el('input', { type: 'text', maxlength: 255, placeholder: 'Ex.: compensação do feriado' });
  const form = el('form', { class: 'form-banco' }, [
    el('label', {}, ['Data', inData]),
    el('label', {}, ['Horas (+ crédito / − débito)', inHoras]),
    el('label', {}, ['Tipo', inTipo]),
    el('label', {}, ['Motivo', inMotivo]),
    el('button', { type: 'submit', text: 'Lançar no banco' }),
  ]);
  // Lançar no banco de horas e recarregar a tela com o saldo novo.
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await enviar('POST', `/api/funcionarios/${encodeURIComponent(funcionarioId)}/banco-horas`, {
        data: inData.value, horas: Number(inHoras.value), tipo: inTipo.value,
        motivo: inMotivo.value.trim() || null,
      });
      aviso('Lançamento de banco de horas registrado.');
      await carregar();
    } catch (e) { falha(e); }
  });

  const lista = b.lancamentos?.length
    ? tabela(['Data', 'Horas', 'Tipo', 'Motivo / quem lançou'], b.lancamentos.map((l) => el('tr', {}, [
      el('td', { text: dataBR(l.data) }),
      el('td', { class: 'num', text: fmtSaldo(l.horas) }),
      el('td', { text: l.tipo }),
      el('td', {}, [
        document.createTextNode(l.motivo || '—'),
        l.criado_por_nome ? el('span', { class: 'detalhe', text: `por ${l.criado_por_nome}` }) : null,
      ]),
    ])))
    : vazio('Nenhum lançamento manual de banco de horas ainda.');
  area.replaceChildren(cards, form, lista);
}

// ---------- janela flutuante: adicionar férias/afastamento ----------
// Janela de adicionar afastamento e os campos dela.
const modal = $('#modal-afastamento');
const btnAbrir = $('#btn-abrir-afastamento');
const campoComHorario = $('#af-com-horario');

// Mostra (ou limpa) o erro dentro da janela de afastamento.
function erroModal(texto) {
  const area = $('#erro-afastamento');
  area.replaceChildren();
  if (texto) area.append(el('div', { class: 'msg erro', text: texto }));
}
// Abre a janela de adicionar férias/afastamento já limpa, com
// as datas de hoje e o foco na data de início.
function abrirModal() {
  erroModal('');
  $('#af-tipo').value = 'ferias';
  $('#af-inicio').value = hojeISO();
  $('#af-fim').value = hojeISO();
  campoComHorario.checked = false;
  $('#campos-horario').hidden = true;
  $('#af-motivo').value = '';
  modal.hidden = false;
  document.body.classList.add('modal-aberto');
  $('#af-inicio').focus();
}
// Fecha a janela de afastamento e devolve o foco ao botão Adicionar.
function fecharModal() {
  modal.hidden = true;
  document.body.classList.remove('modal-aberto');
  btnAbrir.focus();
}
// Abrir/fechar a janela de afastamento: botão Adicionar, X,
// Cancelar, clique fora ou tecla Esc.
btnAbrir.addEventListener('click', abrirModal);
$('#btn-fechar-afastamento').addEventListener('click', fecharModal);
$('#btn-cancelar-afastamento').addEventListener('click', fecharModal);
modal.addEventListener('click', (ev) => { if (ev.target === modal) fecharModal(); });
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !modal.hidden) fecharModal();
});
// Marcar 'informar horário' mostra os campos de hora (afastamento
// parcial, ex.: cirurgia à tarde sem perder o turno da manhã).
campoComHorario.addEventListener('change', () => {
  $('#campos-horario').hidden = !campoComHorario.checked;
  if (campoComHorario.checked) $('#af-hora-inicio').focus();
});
// Se o início passar do fim, o fim acompanha (mesmo dia).
$('#af-inicio').addEventListener('change', () => {
  if ($('#af-fim').value < $('#af-inicio').value) $('#af-fim').value = $('#af-inicio').value;
});

// Adicionar o afastamento: valida datas/horários aqui, manda para
// o servidor e avisa se algum turno ficou precisando de cobertura.
$('#form-afastamento').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  erroModal('');
  const tipo = $('#af-tipo').value;
  const dataInicio = $('#af-inicio').value;
  const dataFim = $('#af-fim').value;
  const comHorario = campoComHorario.checked;
  const horaInicio = comHorario ? $('#af-hora-inicio').value : null;
  const horaFim = comHorario ? $('#af-hora-fim').value : null;
  if (!dataInicio || !dataFim) { erroModal('Informe a data de início e a data de fim.'); return; }
  if (dataFim < dataInicio) { erroModal('A data de fim não pode ser antes da data de início.'); return; }
  if (comHorario && (!horaInicio || !horaFim)) { erroModal('Informe o horário de início e o de fim, ou desmarque o horário.'); return; }
  if (comHorario && dataInicio === dataFim && horaFim <= horaInicio) {
    erroModal('No mesmo dia, o horário de fim precisa ser depois do horário de início.');
    return;
  }
  const btn = $('#btn-salvar-afastamento');
  btn.disabled = true; btn.textContent = 'Adicionando…';
  try {
    const r = await enviar('POST', '/api/afastamentos', {
      funcionario_id: Number(funcionarioId),
      tipo,
      data_inicio: dataInicio,
      data_fim: dataFim,
      hora_inicio: horaInicio,
      hora_fim: horaFim,
      motivo: $('#af-motivo').value.trim() || null,
    });
    fecharModal();
    const rotulo = TIPO_AFASTAMENTO[tipo] || 'Afastamento';
    aviso(r.dias_a_cobrir.length
      ? `${rotulo} de ${nomeFuncionario} registrado. ${r.dias_a_cobrir.length} dia(s) com turno precisam de cobertura — veja quem pode cobrir em Ajustes > Férias e substituições.`
      : `${rotulo} de ${nomeFuncionario} registrado. Nenhum turno da escala atual foi afetado; as próximas gerações já respeitam o afastamento.`);
    await carregar();
    await carregarMes();
  } catch (e) {
    erroModal(e.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Adicionar';
  }
});

// ---------- carregar a tela ----------
// Busca os dados do período do topo e desenha resumo, horários,
// afastamentos e banco de horas; o título vira o nome da pessoa.
async function carregar() {
  if (!funcionarioId) { aviso('Funcionário não informado. Volte para a escala e clique no nome de alguém.', 'erro'); return; }
  const inicio = $('#inicio').value || segundaAtual(hojeISO()); // campo vazio: semana atual
  const semanas = Math.min(12, Math.max(1, Number($('#semanas').value) || 4));
  const fim = addDias(inicio, semanas * 7 - 1);
  const btn = $('#atualizar');
  btn.disabled = true; btn.textContent = 'Carregando…';
  try {
    const dados = await api(`/api/funcionarios/${encodeURIComponent(funcionarioId)}/detalhes?inicio=${inicio}&fim=${fim}`);
    const f = dados.funcionario;
    nomeFuncionario = f.nome;
    document.title = `${f.nome} | Gestão de equipe`;
    $('#nome').textContent = f.nome;
    $('#resumo-cadastro').textContent =
      `${f.cargo ? f.cargo + ' · ' : ''}${f.setor_nome} · regime ${f.regime || '5x2'} · jornada de ${f.jornada_semanal}h/semana · ` +
      `escala ${f.tipo_escala === 'fixa' ? 'fixa' : 'rotativa'}${f.habilidades ? ' · habilidades: ' + f.habilidades : ''}${f.ativo ? '' : ' · desativado'}`;
    desenharResumo(dados.resumo, dados);
    desenharHorarios(dados);
    desenharAfastamentos(dados.afastamentos);
    desenharBancoHoras(dados);
  } catch (e) {
    falha(e);
  } finally {
    btn.disabled = false; btn.textContent = 'Atualizar';
  }
}

// Arranque: período começa na segunda desta semana e o calendário
// no mês dela; os controles recarregam resumo e/ou calendário.
$('#inicio').value = segundaAtual(hojeISO());
$('#mes').value = $('#inicio').value.slice(0, 7);
// Atualizar recarrega o resumo e o calendário.
$('#atualizar').addEventListener('click', async () => { await carregar(); await carregarMes(); });
// Mudar o início cai na segunda da semana, leva o calendário
// junto e recarrega tudo.
$('#inicio').addEventListener('change', async () => {
  if ($('#inicio').value) {
    $('#inicio').value = segundaAtual($('#inicio').value);
    $('#mes').value = $('#inicio').value.slice(0, 7);
  }
  await carregar();
  await carregarMes();
});
// Semanas mudam só o resumo; mês muda só o calendário.
$('#semanas').addEventListener('change', carregar);
$('#mes').addEventListener('change', carregarMes);
// Setas do mês: andam um mês para trás/frente e recarregam o calendário.
const trocarMes = (n) => { if ($('#mes').value) { $('#mes').value = somarMes($('#mes').value, n); carregarMes(); } };
$('#mes-anterior').addEventListener('click', () => trocarMes(-1));
$('#mes-proximo').addEventListener('click', () => trocarMes(1));
// Abre a tela: resumo do período e calendário do mês.
carregar();
carregarMes();
