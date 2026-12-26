/* =========================================================
   Página da escala (escala.html). Requer comum.js.
   ========================================================= */
// Dias da semana curtinhos, domingo primeiro (ordem do sistema).
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const NUM_CORES = 5; // turno-0 ... turno-4 (definidas em css/escala.css)

let turnoClasse = new Map(); // turno_id -> 'turno-N'
// Semanas do período, sempre entre 1 e 12 (mesmo limite do campo).
const semanasEscolhidas = () => Math.min(12, Math.max(1, Number($('#semanas').value) || 4));
// Estado da página: última grade, balanço e situação de
// publicação carregados (os filtros redesenham sem buscar de novo).
let linhasAtuais = [], balancoAtual = [], publicacaoAtual = null;
// A pessoa aparece na grade/balanço? Confere busca (nome, cargo,
// habilidade), cargo e regime escolhidos nos filtros.
function passaFiltro(x) {
  const termo = normalizarBusca($('#busca-funcionario').value);
  const cargo = $('#filtro-cargo').value;
  const regime = $('#filtro-regime').value;
  return (!termo || normalizarBusca(`${x.nome} ${x.cargo || ''} ${x.habilidades || ''}`).includes(termo))
    && (!cargo || x.cargo === cargo)
    && (!regime || (x.regime || '5x2') === regime);
}
// Recarrega a lista de cargos do filtro a partir do balanço,
// mantendo o cargo escolhido se ele continuar existindo.
function atualizarFiltroCargos() {
  const atual = $('#filtro-cargo').value;
  const cargos = [...new Set(balancoAtual.map((x) => x.cargo).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  $('#filtro-cargo').replaceChildren(
    el('option', { value: '', text: 'Todos os cargos' }),
    ...cargos.map((c) => el('option', { value: c, text: c })),
  );
  if (cargos.includes(atual)) $('#filtro-cargo').value = atual;
}
// Redesenha grade e balanço com os filtros atuais e atualiza a
// contagem de funcionários visíveis.
function desenharTudo() {
  const inicio = $('#inicio').value;
  const semanas = semanasEscolhidas();
  desenharGrade(linhasAtuais, inicio, semanas);
  desenharBalanco(balancoAtual);
  const total = balancoAtual.length;
  const visiveis = balancoAtual.filter(passaFiltro).length;
  $('#contagem-filtro').textContent = total ? `${visiveis} de ${total} funcionário(s)` : '';
}
// Situação do período: sem escala, rascunho aguardando ou versão
// publicada (com quem publicou e quando).
function desenharStatusPublicacao() {
  const area = $('#status-publicacao');
  if (!publicacaoAtual || (!publicacaoAtual.rascunho && !publicacaoAtual.publicada)) {
    area.replaceChildren(el('p', { class: 'dica', text: 'Ainda não há rascunho nem versão publicada neste período. Gere a escala para criar o rascunho.' }));
    return;
  }
  const partes = [];
  const { rascunho, publicada } = publicacaoAtual;
  if (publicada) {
    partes.push(
      el('span', { class: 'selo-status publicada', text: `Publicada v${publicada.versao}` }),
      el('span', { text: `por ${publicada.publicada_por_nome || 'gestor'} em ${publicada.publicada_em || ''}${publicada.observacao ? ' · ' + publicada.observacao : ''}` }),
    );
  }
  if (rascunho && (!publicada || rascunho.versao > publicada.versao)) {
    partes.push(
      el('span', { class: 'selo-status rascunho', text: `Rascunho v${rascunho.versao} aguardando publicação` }),
      el('span', { text: publicada ? 'A versão publicada anterior continua guardada para exportação.' : 'Confira a grade e clique em Publicar escala.' }),
    );
  } else if (publicada && !rascunho) {
    partes.push(el('span', { text: 'Esta é a versão oficial do período.' }));
  }
  area.replaceChildren(el('div', { class: 'status-linha' }, partes));
}


// ---------- carregar dados ----------
// Preenche a caixa de setores; sem nenhum, avisa o caminho.
async function carregarSetores() {
  const setores = await api('/api/setores');
  const sel = $('#setor');
  sel.replaceChildren(...setores.map((s) => el('option', { value: s.id, text: s.nome })));
  if (!setores.length) aviso('Nenhum setor cadastrado. Abra a aba Cadastros para criar o setor, os turnos e os funcionários.', 'erro');
}

// Carrega os turnos, dá uma cor para cada um (rodando entre as 5
// cores do CSS) e monta a legenda da grade.
async function carregarTurnos(setorId) {
  const turnos = await api('/api/turnos?setor_id=' + setorId);
  turnoClasse = new Map(turnos.map((t, i) => [t.id, 'turno-' + (i % NUM_CORES)]));
  $('#legenda').replaceChildren(
    ...turnos.map((t) => el('li', {}, [
      el('span', { class: 'amostra ' + turnoClasse.get(t.id) }),
      el('span', { text: `${t.nome} (${t.hora_inicio.slice(0, 5)} às ${t.hora_fim.slice(0, 5)})` }),
    ])),
    el('li', {}, [el('span', { class: 'amostra folga' }), el('span', { text: 'Folga' })]),
    el('li', {}, [el('span', { class: 'amostra ajuste' }), el('span', { text: 'Troca ou substituição' })]),
    el('li', {}, [el('span', { class: 'feriado-txt', text: 'Feriado' }), el('span', { text: 'Empresa fechada' })])
  );
}

// Busca grade, balanço e situação de publicação do período e
// redesenha tudo. Sem setor/data/semanas, não faz nada.
async function carregarEscala() {
  const setor = $('#setor').value;
  const inicio = $('#inicio').value;
  const semanas = semanasEscolhidas();
  if (!setor || !inicio || !semanas) return;
  const fim = addDias(inicio, semanas * 7 - 1);
  const q = `setor_id=${setor}&inicio=${inicio}&fim=${fim}`;
  const [linhas, balanco, publicacao] = await Promise.all([
    api('/api/escala?' + q),
    api('/api/escala/balanco?' + q),
    api('/api/escala/publicacao?' + q).catch(() => null),
  ]);
  linhasAtuais = linhas;
  balancoAtual = balanco;
  publicacaoAtual = publicacao;
  atualizarFiltroCargos();
  desenharStatusPublicacao();
  desenharTudo();
}

// ---------- desenho ----------
// Grade da escala: uma linha por funcionário, uma coluna por dia.
// Turno vira selinho colorido; folga, afastamento e feriado têm
// desenho próprio; troca/substituição ganha contorno tracejado.
function desenharGrade(linhas, inicio, semanas) {
  const area = $('#grade');
  if (!linhas.length) {
    area.replaceChildren(el('p', { class: 'vazio', text: 'Ainda não há escala neste período. Clique em Gerar escala.' }));
    return;
  }
  const datas = Array.from({ length: semanas * 7 }, (_, i) => addDias(inicio, i));
  const funcs = new Map();
  for (const l of linhas) {
    if (!funcs.has(l.funcionario_id)) {
      funcs.set(l.funcionario_id, {
        id: l.funcionario_id, nome: l.nome, cargo: l.cargo, habilidades: l.habilidades,
        regime: l.regime, dias: new Map(),
      });
    }
    funcs.get(l.funcionario_id).dias.set(l.data, l);
  }
  for (const [id, f] of [...funcs]) if (!passaFiltro(f)) funcs.delete(id);
  if (!funcs.size) {
    area.replaceChildren(el('p', { class: 'vazio', text: 'Nenhum funcionário bate com a busca/filtro.' }));
    return;
  }

  const topo = el('tr', {}, [el('th', { class: 'nome', rowspan: 2, scope: 'col', text: 'Funcionário' })]);
  for (let w = 0; w < semanas; w++) {
    topo.append(el('th', { class: 'semana', colspan: 7, scope: 'colgroup', text: 'Semana de ' + curto(datas[w * 7]) }));
  }
  const dias = el('tr', {}, datas.map((d) => el('th', { class: 'dia', scope: 'col' }, [
    document.createTextNode(DIAS[diaSemana(d)]), el('small', { text: curto(d) }),
  ])));

  const corpo = [...funcs.values()].map((f) => {
    const tr = el('tr', {}, [el('th', { class: 'nome', scope: 'row' }, [
      linkFuncionario(f.id, f.nome),
      el('span', { class: 'detalhe', text: [f.cargo, f.regime].filter(Boolean).join(' · ') }),
    ])]);
    for (const d of datas) {
      const reg = f.dias.get(d);
      const fds = [0, 6].includes(diaSemana(d)) ? 'fds' : '';
      if (reg && reg.turno_id) {
        const ajuste = reg.origem === 'troca' || reg.origem === 'substituicao';
        const dica = reg.origem === 'troca' ? 'Troca de folga aprovada' : reg.origem === 'substituicao' ? 'Substituição' : '';
        tr.append(el('td', { class: fds }, [el('span', {
          class: ['chip', turnoClasse.get(reg.turno_id) || 'turno-0', ajuste ? 'ajuste' : ''].join(' ').trim(),
          title: dica, text: reg.turno,
        })]));
      } else {
        const afastado = reg && reg.origem === 'afastamento';
        const feriado = reg && reg.origem === 'feriado';
        const titulo = reg?.motivo_folga_detalhe
          || (feriado ? `Feriado: ${reg.feriado_nome}` : (afastado ? 'Afastado em ' : 'Folga em ') + DIAS_LONGOS[diaSemana(d)] + ' ' + curto(d));
        tr.append(el('td', { class: 'folga', title: titulo },
          [el('span', {
            class: feriado ? 'feriado-txt' : afastado ? 'afastado-txt' : 'sr',
            text: feriado ? 'Feriado' : afastado ? 'Afastado' : 'Folga',
          })]));
      }
    }
    return tr;
  });
  area.replaceChildren(el('table', { class: 'grade' }, [el('thead', {}, [topo, dias]), el('tbody', {}, corpo)]));
}

// Balanço por funcionário (dias, folgas, fins de semana, horas) e
// o texto de justiça: compara os fins de semana de quem é rotativo.
function desenharBalanco(dados) {
  const area = $('#balanco');
  if (!dados.length) {
    $('#justica').textContent = '';
    area.replaceChildren(el('p', { class: 'vazio', text: 'O balanço aparece depois que a escala é gerada.' }));
    return;
  }
  const lista = dados.filter(passaFiltro).map((d) => ({
    ...d, dias_trabalhados: Number(d.dias_trabalhados), folgas: Number(d.folgas),
    fins: Number(d.fins_de_semana_trabalhados), horas: Number(d.horas_totais),
  }));
  // a justiça dos fins de semana só compara quem tem escala rotativa (quem é fixo tem dias definidos)
  const fins = lista.filter((x) => x.tipo_escala !== 'fixa').map((x) => x.fins);
  if (fins.length < 2) {
    $('#justica').textContent = 'Todos neste setor têm escala fixa, então não há distribuição de fins de semana para comparar.';
  } else {
    const diferenca = Math.max(...fins) - Math.min(...fins);
    $('#justica').textContent = diferenca <= 1
      ? 'Os fins de semana estão bem distribuídos entre quem tem escala rotativa: a diferença entre quem mais e quem menos trabalhou é de ' + diferenca + '.'
      : 'Atenção: há ' + diferenca + ' fins de semana de diferença entre quem mais e quem menos trabalhou (escala rotativa).';
  }

  const cab = el('tr', {}, ['Funcionário', 'Trabalho e folga', 'Dias trabalhados', 'Folgas', 'Fins de semana trabalhados', 'Horas no período', 'Horas em feriado']
    .map((t) => el('th', { scope: 'col', text: t })));
  const linhas = lista.map((x) => {
    const total = x.dias_trabalhados + x.folgas || 1;
    return el('tr', {}, [
      el('th', { scope: 'row' }, [
        linkFuncionario(x.funcionario_id, x.nome),
        el('span', { class: 'detalhe', text: [x.cargo, x.regime].filter(Boolean).join(' · ') }),
      ]),
      el('td', {}, [el('div', { class: 'barra', role: 'img', 'aria-label': `${x.dias_trabalhados} dias de trabalho e ${x.folgas} de folga` }, [
        el('span', { class: 'trab', vars: { '--w': (x.dias_trabalhados / total) * 100 + '%' } }),
        el('span', { class: 'fol', vars: { '--w': (x.folgas / total) * 100 + '%' } }),
      ])]),
      el('td', { class: 'num', text: x.dias_trabalhados }),
      el('td', { class: 'num', text: x.folgas }),
      el('td', { class: 'num', text: x.fins }),
      el('td', { class: 'num', text: x.horas + ' h' }),
      el('td', { class: 'num', text: (Number(x.horas_feriado_trabalhado || 0)) + ' h' }),
    ]);
  });
  area.replaceChildren(el('table', { class: 'balanco' }, [el('thead', {}, [cab]), el('tbody', {}, linhas)]));
}

// ---------- ações ----------
// Botão Gerar escala: pede a geração ao servidor e resume o
// resultado — turnos descobertos e semanas abaixo da meta viram
// pontos de atenção; semana de férias é justificada, não erro.
async function gerar() {
  const btn = $('#gerar');
  btn.disabled = true; btn.textContent = 'Gerando…';
  try {
    const r = await enviar('POST', '/api/escala/gerar', {
      setor_id: Number($('#setor').value), inicio: $('#inicio').value, semanas: semanasEscolhidas(),
    });
    const avisos = [];
    for (const a of r.alertas || []) {
      avisos.push(`${DIAS_LONGOS[diaSemana(a.data)]} ${curto(a.data)}, turno ${a.turno}${a.requisito ? ' (' + a.requisito + ')' : ''}: ${a.faltam === 1 ? 'falta 1 pessoa' : 'faltam ' + a.faltam + ' pessoas'}`);
    }
    // só entra como ponto de atenção quem ficou abaixo até da meta ajustada
    // pelas férias; semana abaixo da jornada por estar de férias é justificada
    for (const s of (r.resumo || []).filter((x) => x.ponto_de_atencao)) {
      const metaTxt = s.dias_ferias ? `${s.meta_ajustada}h já descontando as férias` : `${s.meta}h`;
      avisos.push(`${s.nome} ficou com ${s.horas}h de ${metaTxt} na semana de ${curto(s.semana_inicio)}`);
    }
    const justificadas = (r.resumo || []).filter((x) => x.justificado_por_ferias).length;
    const versaoTxt = r.publicacao ? ` Rascunho v${r.publicacao.versao} criado; clique em Publicar escala quando conferir.` : '';
    if (avisos.length) aviso('Escala gerada, mas com pontos de atenção:' + versaoTxt, 'alerta', avisos);
    else if (justificadas) {
      aviso(`Escala gerada. Todos os turnos estão cobertos; ${justificadas} semana(s) abaixo da jornada foram justificadas por férias/feriado e não contam como ponto de atenção.${versaoTxt}`, 'ok');
    } else aviso('Escala gerada. Todos os turnos estão cobertos e as jornadas fecharam.' + versaoTxt, 'ok');
    await carregarEscala();
  } catch (e) {
    falha(e);
  } finally {
    btn.disabled = false; btn.textContent = 'Gerar escala';
  }
}

// Arranque da página: começa na próxima segunda, carrega setores,
// turnos e a escala do período.
async function iniciar() {
  $('#inicio').value = proximaSegunda(hojeISO());
  try {
    await carregarSetores();
    if ($('#setor').value) { await carregarTurnos($('#setor').value); await carregarEscala(); }
  } catch (e) { falha(e); }
}

// Botões da página: gerar, publicar, exportar e imprimir.
$('#gerar').addEventListener('click', gerar);
// Publicar: confirma, pede uma observação opcional e guarda a
// versão oficial do período.
$('#publicar').addEventListener('click', async () => {
  const setor = $('#setor').value;
  const inicio = $('#inicio').value;
  const semanas = semanasEscolhidas();
  if (!setor || !inicio || !semanas) return;
  const fim = addDias(inicio, semanas * 7 - 1);
  if (!confirm(`Publicar a escala de ${curto(inicio)} a ${curto(fim)} como versão oficial? A versão publicada fica guardada do jeito que está, mesmo se gerar outro rascunho depois.`)) return;
  const observacao = prompt('Observação da publicação (opcional):', '') || '';
  const btn = $('#publicar');
  btn.disabled = true; btn.textContent = 'Publicando…';
  try {
    const r = await enviar('POST', '/api/escala/publicar', {
      setor_id: Number(setor), inicio, fim, observacao,
    });
    aviso(`Escala publicada como versão v${r.publicacao.versao}. Ela já pode ser exportada em Excel ou impressa em PDF.`);
    await carregarEscala();
  } catch (e) { falha(e); } finally {
    btn.disabled = false; btn.textContent = 'Publicar escala';
  }
});
// Exportar: baixa o CSV (escala atual ou publicada) e dispara o
// download no navegador com o nome que o servidor mandou.
$('#exportar').addEventListener('click', async () => {
  const setor = $('#setor').value;
  const inicio = $('#inicio').value;
  const semanas = semanasEscolhidas();
  if (!setor || !inicio || !semanas) return;
  const fim = addDias(inicio, semanas * 7 - 1);
  const fonte = $('#fonte-exportacao').value;
  const btn = $('#exportar');
  btn.disabled = true; btn.textContent = 'Exportando…';
  try {
    const resp = await fetch(`/api/escala/exportar.csv?setor_id=${setor}&inicio=${inicio}&fim=${fim}&fonte=${fonte}`);
    if (!resp.ok) {
      const dados = await resp.json().catch(() => ({}));
      throw new Error(dados.erro || 'Não foi possível exportar a escala');
    }
    const blob = await resp.blob();
    // Nome do arquivo vindo do servidor, sem barras de pasta.
    const nome = ((resp.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1]
      || `escala-${inicio}-a-${fim}.csv`).replace(/[\\/]/g, '_');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = nome;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    aviso(`Escala ${fonte === 'publicada' ? 'publicada ' : ''}exportada em CSV para abrir no Excel.`);
  } catch (e) { falha(e); } finally {
    btn.disabled = false; btn.textContent = 'Excel (CSV)';
  }
});
// Imprimir/PDF: abre a impressão do navegador (o CSS de impressão
// esconde os controles e deixa só a escala).
$('#imprimir').addEventListener('click', () => window.print());
// Busca e filtros redesenham grade e balanço na hora, sem nova
// chamada ao servidor.
for (const id of ['#busca-funcionario', '#filtro-cargo', '#filtro-regime']) {
  $(id).addEventListener('input', desenharTudo);
  $(id).addEventListener('change', desenharTudo);
}
// Trocar setor, data ou semanas recarrega a escala do período;
// a data sempre cai na segunda-feira da semana.
$('#setor').addEventListener('change', async () => {
  try { aviso(''); await carregarTurnos($('#setor').value); await carregarEscala(); } catch (e) { falha(e); }
});
$('#inicio').addEventListener('change', async () => {
  if ($('#inicio').value) $('#inicio').value = proximaSegunda($('#inicio').value); // sempre segunda-feira
  try { aviso(''); await carregarEscala(); } catch (e) { falha(e); }
});
$('#semanas').addEventListener('change', async () => {
  try { aviso(''); await carregarEscala(); } catch (e) { falha(e); }
});
// Abre a página.
iniciar();
