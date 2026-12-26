/* =========================================================
   Página de cadastros (cadastros.html). Requer comum.js.
   ========================================================= */
// Dias da semana curtinhos, domingo primeiro (ordem do sistema).
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

// Estado da página: regras da API, setores, setor escolhido,
// turnos e funcionários dele, aba aberta, o que está sendo
// editado, filtros da lista e ano dos feriados.
let regras = null, setores = [], setorId = null, turnos = [], funcs = [];
let aba = 'funcionarios', editando = null, dispFuncId = null, modoSetor = null;
let filtroFunc = { busca: '', cargo: '', regime: '', tipo: '', pagina: 1 };
let feriadosAno = new Date().getFullYear();
// Regimes de trabalho aceitos: valor guardado e texto da caixa.
const REGIMES = [
  ['5x2', '5x2 (5 dias, 2 folgas)'],
  ['6x1', '6x1 (6 dias, 1 folga)'],
  ['12x36', '12x36 (12h, folga no dia seguinte)'],
  ['personalizado', 'Personalizado (até 12h/dia)'],
];
// Texto completo do regime: '6x1' vira '6x1 (6 dias, 1 folga)'.
const rotuloRegime = (r) => (REGIMES.find(([v]) => v === r) || [r, r || '5x2'])[1];

// ---------- utilidades da página ----------
// Hora sem os segundos: '08:00:00' vira '08:00'.
const hhmm = (t) => String(t).slice(0, 5);
// Hora virada em minutos desde a meia-noite, para fazer contas.
const aMin = (t) => { const [h, m] = hhmm(t).split(':').map(Number); return h * 60 + m; };
// Duração do turno em horas; fim menor que o início = vira a noite.
function duracaoH(ini, fim) { let d = aMin(fim) - aMin(ini); if (d <= 0) d += 1440; return d / 60; }
// Horas com vírgula: 7.5 vira '7,5h'.
const fmtH = (h) => (Math.round(h * 10) / 10).toString().replace('.', ',') + 'h';
// Limite legal de horas semanais valendo naquela data (vem da API).
function tetoEm(iso) { let h = regras.tetoSemanal[0].horas; for (const t of regras.tetoSemanal) if (t.desde <= iso) h = t.horas; return h; }
// Dados do setor escolhido na caixa do topo.
const setorAtual = () => setores.find((s) => s.id === setorId);

// ---------- setores ----------
// Preenche a caixa de setores e trava Renomear/Excluir sem setor.
function desenharSetores() {
  const sel = $('#setor');
  sel.replaceChildren(...setores.map((s) => el('option', { value: s.id, text: s.nome })));
  if (setorId) sel.value = setorId;
  const tem = setores.length > 0;
  $('#renomear-setor').disabled = !tem; $('#excluir-setor').disabled = !tem;
}
// Abre o formulário de setor (novo ou renomear, já preenchido).
function abrirFormSetor(modo) {
  modoSetor = modo;
  $('#form-setor').classList.remove('oculto');
  $('#setor-nome').value = modo === 'renomear' ? (setorAtual()?.nome || '') : '';
  $('#setor-nome').focus();
}
// Fecha o formulário de setor e limpa o modo.
function fecharFormSetor() { $('#form-setor').classList.add('oculto'); modoSetor = null; }

// Botões do setor: Novo/Renomear abrem o formulário; Cancelar fecha.
$('#novo-setor').addEventListener('click', () => abrirFormSetor('novo'));
$('#renomear-setor').addEventListener('click', () => abrirFormSetor('renomear'));
$('#cancelar-setor').addEventListener('click', fecharFormSetor);
// Salvar setor: cria ou renomeia, recarrega a lista e a aba.
$('#form-setor').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const nome = $('#setor-nome').value.trim();
  try {
    if (modoSetor === 'renomear') {
      await enviar('PUT', '/api/setores/' + setorId, { nome });
    } else {
      const novo = await enviar('POST', '/api/setores', { nome }); // nasce na empresa da conta logada
      setorId = novo.id;
    }
    fecharFormSetor();
    setores = await api('/api/setores');
    desenharSetores(); await carregarSetor(); aviso('Setor salvo.');
  } catch (e) { falha(e); }
});
// Excluir setor: pede confirmação (só apaga se estiver vazio).
$('#excluir-setor').addEventListener('click', async () => {
  if (!setorAtual()) return;
  if (!confirm(`Excluir o setor "${setorAtual().nome}"? Só é possível se ele estiver vazio.`)) return;
  try {
    await api('/api/setores/' + setorId, { method: 'DELETE' });
    setores = await api('/api/setores'); setorId = setores[0]?.id || null;
    desenharSetores(); await carregarSetor(); aviso('Setor excluído.');
  } catch (e) { falha(e); }
});
// Trocar o setor limpa edição/filtros e carrega os dados dele.
$('#setor').addEventListener('change', async () => { setorId = Number($('#setor').value); editando = null; dispFuncId = null; filtroFunc.pagina = 1; aviso(''); await carregarSetor(); });

// Carrega turnos e funcionários do setor e redesenha a aba.
async function carregarSetor() {
  if (!setorId) { turnos = []; funcs = []; desenhar(); return; }
  try {
    [turnos, funcs] = await Promise.all([api('/api/turnos?setor_id=' + setorId), api('/api/funcionarios?setor_id=' + setorId)]);
  } catch (e) { falha(e); }
  desenhar();
}

// ---------- abas ----------
// Clique troca de aba; setas ←/→ (e Home/End) também, como manda
// o padrão de abas para quem navega pelo teclado.
$('#abas').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-aba]'); if (!b) return;
  aba = b.dataset.aba; editando = null; aviso(''); desenhar();
});
$('#abas').addEventListener('keydown', (ev) => {
  const botoes = [...document.querySelectorAll('#abas button')];
  const i = botoes.indexOf(document.activeElement);
  if (i < 0) return;
  const destino = ev.key === 'ArrowRight' ? (i + 1) % botoes.length
    : ev.key === 'ArrowLeft' ? (i - 1 + botoes.length) % botoes.length
    : ev.key === 'Home' ? 0
    : ev.key === 'End' ? botoes.length - 1 : null;
  if (destino === null) return;
  ev.preventDefault();
  botoes[destino].focus();
  botoes[destino].click();
});
// Troca de aba pelo código (ex.: botão Horários leva à aba certa).
function irPara(nome) { aba = nome; editando = null; desenhar(); }
// Desenha a aba aberta. Usuários, feriados e auditoria são da
// empresa toda; as outras abas precisam de um setor escolhido.
function desenhar() {
  for (const b of document.querySelectorAll('#abas button')) {
    b.setAttribute('aria-selected', String(b.dataset.aba === aba));
    b.tabIndex = b.dataset.aba === aba ? 0 : -1; // Tab entra na aba ativa; setas trocam
  }
  const p = $('#painel'); p.replaceChildren();
  if (aba === 'usuarios') { abaUsuarios(p); return; } // usuários são da empresa, não do setor
  if (aba === 'feriados') { abaFeriados(p); return; }
  if (aba === 'auditoria') { abaAuditoria(p); return; }
  if (!setorId) { p.append(el('p', { class: 'vazio', text: 'Nenhum setor ainda. Clique em "Novo setor" para começar.' })); return; }
  ({ funcionarios: abaFuncionarios, turnos: abaTurnos, cobertura: abaCobertura, disponibilidade: abaDisponibilidade })[aba](p);
}

// ---------- aba: funcionários ----------
// Aba de funcionários: formulário de adicionar/editar (regime,
// jornada, tipo de escala, saldo do banco de horas), busca com
// filtros e lista paginada. Botões de cada linha: Horários,
// Editar e Desativar (pede confirmação, mantém o histórico).
function abaFuncionarios(p) {
  const f = editando?.tipo === 'func' ? editando.dados : null;
  const dica = el('p', { class: 'dica' });
  const inJ = el('input', { type: 'number', id: 'f-jornada', min: 1, max: 60, step: 1, required: true, value: f ? f.jornada_semanal : 40, list: 'jornadas' });
  const sug = el('datalist', { id: 'jornadas' }, [36, 40, 42, 44, 48].map((h) => el('option', { value: h })));
  const inRegime = el('select', { id: 'f-regime', value: f?.regime || '5x2' },
    REGIMES.map(([v, rotulo]) => el('option', { value: v, text: rotulo })));
  // Texto de ajuda embaixo do formulário: regime, jornada e limite
  // legal, com alerta quando a jornada passa do limite.
  const atualizarDica = () => {
    const h = Number(inJ.value), hoje = hojeISO(), teto = tetoEm(hoje);
    const regime = inRegime.value;
    let t = `Regime ${rotuloRegime(regime)} · jornada cadastrada de ${h || 0}h/semana. Limite legal de referência hoje: ${teto}h.`;
    if (regime === '12x36') {
      t += ' No 12x36 a semana alterna 36h e 48h; cadastre a média (normalmente 42h) e turnos de até 12h.';
    } else if (regime === '6x1') {
      t += ' No 6x1 são até 6 dias por semana; para 44h/48h, ajuste a duração dos turnos e a disponibilidade seg-sáb.';
    } else if (h > teto) {
      t += ` Atenção: ${h}h passa do limite legal de referência (${teto}h). O sistema usa a jornada cadastrada como meta; confirme com a contabilidade/jurídico.`;
    }
    dica.textContent = t;
    dica.classList.toggle('alerta', h > teto && regime !== '12x36');
  };
  // Mexer na jornada ou no regime atualiza a dica na hora; regime
  // 12x36/6x1 sugere a jornada típica se ainda estiver em 40h.
  inJ.addEventListener('input', atualizarDica);
  inRegime.addEventListener('change', () => {
    if (inRegime.value === '12x36' && Number(inJ.value) === 40) inJ.value = 42;
    if (inRegime.value === '6x1' && Number(inJ.value) === 40) inJ.value = 44;
    atualizarDica();
  });
  const inNome = el('input', { type: 'text', id: 'f-nome', maxlength: 120, required: true, value: f?.nome || '' });
  const inCargo = el('input', { type: 'text', id: 'f-cargo', maxlength: 80, value: f?.cargo || '', placeholder: 'Ex.: Eletricista' });
  const inHabilidades = el('input', {
    type: 'text', id: 'f-habilidades', maxlength: 500, value: f?.habilidades || '',
    placeholder: 'Ex.: Empilhadeira, NR-35, Solda',
  });
  const inSaldo = el('input', {
    type: 'number', id: 'f-saldo-banco', step: '0.25', min: -1000, max: 1000,
    value: f?.banco_horas_saldo_inicial ?? 0,
  });
  const inTipo = el('select', { id: 'f-tipo', value: f?.tipo_escala || 'rotativa' }, [
    el('option', { value: 'rotativa', text: 'Rotativa (o sistema distribui)' }),
    el('option', { value: 'fixa', text: 'Fixa (dias e turno sempre iguais)' }),
  ]);
  const form = el('form', { class: 'form' }, [
    el('label', {}, ['Nome', inNome]),
    el('label', {}, ['Cargo', inCargo]),
    el('label', {}, ['Habilidades (separadas por vírgula)', inHabilidades]),
    el('label', {}, ['Regime', inRegime]),
    el('label', {}, ['Jornada semanal (h)', inJ, sug]),
    el('label', {}, ['Tipo de escala', inTipo]),
    el('label', {}, ['Saldo inicial banco de horas', inSaldo]),
    el('button', { type: 'submit', text: f ? 'Salvar alterações' : 'Adicionar funcionário' }),
    f ? el('button', { type: 'button', class: 'sec', text: 'Cancelar', onclick: () => { editando = null; desenhar(); } }) : null,
  ]);
  // Enviar o formulário de funcionário: adiciona ou salva a edição
  // e recarrega a lista do setor.
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const corpo = {
      setor_id: setorId, nome: inNome.value.trim(), cargo: inCargo.value.trim(),
      habilidades: inHabilidades.value.trim(), regime: inRegime.value,
      jornada_semanal: Number(inJ.value), tipo_escala: inTipo.value,
      banco_horas_saldo_inicial: Number(inSaldo.value || 0),
    };
    try {
      if (f) await enviar('PUT', '/api/funcionarios/' + f.id, corpo);
      else await enviar('POST', '/api/funcionarios', corpo);
      editando = null;
      funcs = await api('/api/funcionarios?setor_id=' + setorId);
      desenhar();
      aviso(f ? 'Funcionário atualizado.' : 'Funcionário adicionado. Agora defina os horários dele na aba "Horários de cada pessoa".');
    } catch (e) { falha(e); }
  });
  p.append(el('h2', { text: f ? 'Editar funcionário' : 'Funcionários' }), form, dica);
  atualizarDica();
  if (!funcs.length) { p.append(el('p', { class: 'vazio', text: 'Nenhum funcionário neste setor.' })); return; }

  // busca + filtros + paginação (setor grande não vira uma lista infinita)
  const cargos = [...new Set(funcs.map((x) => x.cargo).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const inBusca = el('input', {
    type: 'search', value: filtroFunc.busca, placeholder: 'Buscar por nome, cargo ou habilidade…',
    'aria-label': 'Buscar funcionário',
  });
  const selCargo = el('select', { value: filtroFunc.cargo, 'aria-label': 'Filtrar por cargo' }, [
    el('option', { value: '', text: 'Todos os cargos' }),
    ...cargos.map((c) => el('option', { value: c, text: c })),
  ]);
  const selRegime = el('select', { value: filtroFunc.regime, 'aria-label': 'Filtrar por regime' }, [
    el('option', { value: '', text: 'Todos os regimes' }),
    ...REGIMES.map(([v, rotulo]) => el('option', { value: v, text: rotulo })),
  ]);
  const selTipo = el('select', { value: filtroFunc.tipo, 'aria-label': 'Filtrar por tipo de escala' }, [
    el('option', { value: '', text: 'Fixa e rotativa' }),
    el('option', { value: 'rotativa', text: 'Só rotativa' }),
    el('option', { value: 'fixa', text: 'Só fixa' }),
  ]);
  // Só devolve o foco para a busca quando foi ela que mudou;
  // mexer num filtro não pode roubar o foco de quem usa teclado.
  // Guarda busca/filtros escolhidos, volta à primeira página e
  // redesenha a lista (devolvendo o foco à busca, se foi ela).
  const aplicarFiltro = (veioDaBusca) => {
    filtroFunc = {
      busca: inBusca.value, cargo: selCargo.value, regime: selRegime.value,
      tipo: selTipo.value, pagina: 1,
    };
    desenhar();
    if (veioDaBusca) {
      const busca = $('#busca-funcionarios');
      if (busca) { busca.focus(); busca.setSelectionRange(busca.value.length, busca.value.length); }
    }
  };
  inBusca.id = 'busca-funcionarios';
  // Busca e filtros redesenham a lista a cada mudança.
  inBusca.addEventListener('input', () => aplicarFiltro(true));
  selCargo.addEventListener('change', () => aplicarFiltro(false));
  selRegime.addEventListener('change', () => aplicarFiltro(false));
  selTipo.addEventListener('change', () => aplicarFiltro(false));

  const termo = normalizarBusca(filtroFunc.busca);
  const filtrados = funcs.filter((x) =>
    (!termo || normalizarBusca(`${x.nome} ${x.cargo || ''} ${x.habilidades || ''}`).includes(termo))
    && (!filtroFunc.cargo || x.cargo === filtroFunc.cargo)
    && (!filtroFunc.regime || (x.regime || '5x2') === filtroFunc.regime)
    && (!filtroFunc.tipo || x.tipo_escala === filtroFunc.tipo));
  const porPagina = 25;
  const paginas = Math.max(1, Math.ceil(filtrados.length / porPagina));
  filtroFunc.pagina = Math.min(Math.max(1, filtroFunc.pagina), paginas);
  const inicioPagina = (filtroFunc.pagina - 1) * porPagina;
  const pagina = filtrados.slice(inicioPagina, inicioPagina + porPagina);

  p.append(el('div', { class: 'filtros' }, [
    el('label', { class: 'busca' }, ['Buscar', inBusca]),
    el('label', {}, ['Cargo', selCargo]),
    el('label', {}, ['Regime', selRegime]),
    el('label', {}, ['Escala', selTipo]),
    el('button', {
      type: 'button', class: 'sec', text: 'Limpar filtros',
      onclick: () => { filtroFunc = { busca: '', cargo: '', regime: '', tipo: '', pagina: 1 }; desenhar(); },
    }),
  ]));
  p.append(el('p', { class: 'dica', text: `${filtrados.length} de ${funcs.length} funcionário(s) neste setor.` }));
  if (!pagina.length) {
    p.append(el('p', { class: 'vazio', text: 'Nenhum funcionário bate com essa busca/filtro.' }));
    return;
  }
  const linhas = pagina.map((x) => el('tr', {}, [
    el('td', {}, [
      linkFuncionario(x.id, x.nome),
      x.habilidades ? el('span', { class: 'detalhe', text: x.habilidades }) : null,
    ]),
    el('td', { text: x.cargo || '-' }),
    el('td', {}, [el('span', { class: 'etiqueta regime', text: x.regime || '5x2' })]),
    el('td', { text: x.jornada_semanal + 'h' }),
    el('td', {}, [el('span', { class: 'etiqueta ' + x.tipo_escala, text: x.tipo_escala === 'fixa' ? 'Fixa' : 'Rotativa' })]),
    el('td', { class: 'acoes' }, [
      el('button', { type: 'button', class: 'sec mini', text: 'Horários', onclick: () => { dispFuncId = x.id; irPara('disponibilidade'); } }),
      el('button', { type: 'button', class: 'sec mini', text: 'Editar', onclick: () => { editando = { tipo: 'func', dados: x }; desenhar(); window.scrollTo(0, 0); } }),
      el('button', { type: 'button', class: 'perigo mini', text: 'Desativar', onclick: async () => {
        if (!confirm(`Desativar ${x.nome}? Ele deixa de entrar nas novas escalas (o histórico é mantido).`)) return;
        try {
          await api('/api/funcionarios/' + x.id, { method: 'DELETE' });
          funcs = await api('/api/funcionarios?setor_id=' + setorId);
          desenhar(); aviso('Funcionário desativado.');
        } catch (e) { falha(e); }
      } }),
    ]),
  ]));
  p.append(el('div', { class: 'rolagem' }, [el('table', { class: 'tabela' }, [
    el('thead', {}, [el('tr', {}, ['Nome / habilidades', 'Cargo', 'Regime', 'Jornada', 'Escala', 'Ações'].map((t) => el('th', { scope: 'col', text: t })))]),
    el('tbody', {}, linhas)])]));
  p.append(el('div', { class: 'paginacao' }, [
    el('span', { class: 'dica', text: `Página ${filtroFunc.pagina} de ${paginas} · mostrando ${inicioPagina + 1}–${inicioPagina + pagina.length}` }),
    el('span', { class: 'acoes-pagina' }, [
      el('button', {
        type: 'button', class: 'sec mini', text: '← Anterior', disabled: filtroFunc.pagina <= 1 || undefined,
        onclick: () => { filtroFunc.pagina--; desenhar(); },
      }),
      el('button', {
        type: 'button', class: 'sec mini', text: 'Próxima →', disabled: filtroFunc.pagina >= paginas || undefined,
        onclick: () => { filtroFunc.pagina++; desenhar(); },
      }),
    ]),
  ]));
}

// ---------- aba: turnos ----------
// Aba de turnos: formulário de adicionar/editar com a duração
// calculada na hora, e a lista com Editar/Excluir por turno.
function abaTurnos(p) {
  const t = editando?.tipo === 'turno' ? editando.dados : null;
  const inNome = el('input', { type: 'text', maxlength: 50, required: true, value: t?.nome || '' });
  const inIni = el('input', { type: 'time', required: true, value: t ? hhmm(t.hora_inicio) : '08:00' });
  const inFim = el('input', { type: 'time', required: true, value: t ? hhmm(t.hora_fim) : '16:00' });
  const dica = el('p', { class: 'dica' });
  // Recalcula a duração do turno enquanto digita os horários.
  const atualizar = () => {
    if (!inIni.value || !inFim.value) return;
    const d = duracaoH(inIni.value, inFim.value);
    dica.textContent = `Duração: ${fmtH(d)}.` + (d > 12
      ? ' Passa de 12h: nenhum regime usa este turno.'
      : d > 8
        ? ' Turno acima de 8h só entra para funcionários 12x36 ou personalizado.'
        : ' Serve para 5x2, 6x1 e os demais regimes.');
    dica.classList.toggle('alerta', d > 12);
  };
  // Mexer nos horários do turno atualiza a duração na hora.
  inIni.addEventListener('input', atualizar); inFim.addEventListener('input', atualizar);
  const form = el('form', { class: 'form' }, [
    el('label', {}, ['Nome do turno', inNome]), el('label', {}, ['Início', inIni]), el('label', {}, ['Fim', inFim]),
    el('button', { type: 'submit', text: t ? 'Salvar alterações' : 'Adicionar turno' }),
    t ? el('button', { type: 'button', class: 'sec', text: 'Cancelar', onclick: () => { editando = null; desenhar(); } }) : null,
  ]);
  // Enviar o formulário de turno: adiciona ou salva a edição.
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const corpo = { setor_id: setorId, nome: inNome.value.trim(), hora_inicio: inIni.value, hora_fim: inFim.value };
    try {
      if (t) await enviar('PUT', '/api/turnos/' + t.id, corpo); else await enviar('POST', '/api/turnos', corpo);
      editando = null; turnos = await api('/api/turnos?setor_id=' + setorId); desenhar();
      aviso(t ? 'Turno atualizado.' : 'Turno adicionado. Defina quantas pessoas ele precisa na aba "Cobertura".');
    } catch (e) { falha(e); }
  });
  p.append(el('h2', { text: t ? 'Editar turno' : 'Turnos do setor' }), form, dica);
  atualizar();
  if (!turnos.length) { p.append(el('p', { class: 'vazio', text: 'Nenhum turno ainda. Exemplo: Manhã, 06:00 às 14:00.' })); return; }
  p.append(el('div', { class: 'rolagem' }, [el('table', { class: 'tabela' }, [
    el('thead', {}, [el('tr', {}, ['Turno', 'Horário', 'Duração', 'Ações'].map((x) => el('th', { scope: 'col', text: x })))]),
    el('tbody', {}, turnos.map((x) => el('tr', {}, [
      el('td', { text: x.nome }), el('td', { text: `${hhmm(x.hora_inicio)} às ${hhmm(x.hora_fim)}` }),
      el('td', { text: fmtH(duracaoH(x.hora_inicio, x.hora_fim)) }),
      el('td', { class: 'acoes' }, [
        el('button', { type: 'button', class: 'sec mini', text: 'Editar', onclick: () => { editando = { tipo: 'turno', dados: x }; desenhar(); window.scrollTo(0, 0); } }),
        el('button', { type: 'button', class: 'perigo mini', text: 'Excluir', onclick: async () => {
          if (!confirm(`Excluir o turno ${x.nome}?`)) return;
          try { await api('/api/turnos/' + x.id, { method: 'DELETE' }); turnos = await api('/api/turnos?setor_id=' + setorId); desenhar(); aviso('Turno excluído.'); } catch (e) { falha(e); }
        } }),
      ]),
    ])))])]));
}

// ---------- aba: cobertura ----------
// Aba de cobertura: grade turno x dia da semana com mínimo e
// máximo de pessoas. Atalhos Seg–Sex/Todos copiam o primeiro dia
// preenchido; 'Salvar cobertura' grava célula por célula.
async function abaCobertura(p) {
  p.append(el('h2', { text: 'Cobertura: quantas pessoas cada turno precisa' }));
  if (!turnos.length) { p.append(el('p', { class: 'vazio', text: 'Cadastre os turnos primeiro (aba Turnos).' })); return; }
  let atual = [];
  try { atual = await api('/api/cobertura?setor_id=' + setorId); } catch (e) { falha(e); }
  // Acha a cobertura já salva daquele turno naquele dia.
  const achar = (t, d) => atual.find((c) => c.turno_id === t && c.dia_semana === d);
  const campos = new Map(); // `${turno}:${dia}` -> {min, max}
  const cab = el('tr', {}, [el('th', { scope: 'col', text: 'Turno' }), ...DIAS.map((d, i) => el('th', { scope: 'col', text: d, title: DIAS_LONGOS[i] })), el('th', { scope: 'col', text: 'Atalhos' })]);
  const corpo = turnos.map((t) => {
    const cels = DIAS.map((nome, d) => {
      const c = achar(t.id, d);
      const mn = el('input', { type: 'number', min: 0, step: 1, 'aria-label': `Mínimo de pessoas, ${t.nome}, ${DIAS_LONGOS[d]}`, placeholder: 'mín', value: c ? c.qtd_minima : '' });
      const mx = el('input', { type: 'number', min: 0, step: 1, class: 'max', 'aria-label': `Máximo de pessoas (opcional), ${t.nome}, ${DIAS_LONGOS[d]}`, placeholder: 'máx', value: c?.qtd_maxima ?? '' });
      campos.set(`${t.id}:${d}`, { mn, mx });
      return el('td', {}, [el('div', { class: 'cel' }, [mn, mx])]);
    });
    // Atalho da grade: copia mínimo/máximo do primeiro dia preenchido
    // da linha para os dias do atalho (seg–sex ou todos).
    const copiar = (dias) => {
      const origem = [...Array(7).keys()].map((d) => campos.get(`${t.id}:${d}`)).find((x) => x.mn.value !== '');
      if (!origem) { aviso('Preencha o mínimo de pelo menos um dia nesta linha primeiro.', 'erro'); return; }
      for (const d of dias) { const c = campos.get(`${t.id}:${d}`); c.mn.value = origem.mn.value; c.mx.value = origem.mx.value; }
    };
    return el('tr', {}, [el('td', {}, [el('strong', { text: t.nome }), el('div', { class: 'dica', text: `${hhmm(t.hora_inicio)} às ${hhmm(t.hora_fim)}` })]), ...cels,
      el('td', {}, [el('div', { class: 'atalhos' }, [
        el('button', { type: 'button', class: 'sec mini', text: 'Seg–Sex', onclick: () => copiar([1, 2, 3, 4, 5]) }),
        el('button', { type: 'button', class: 'sec mini', text: 'Todos', onclick: () => copiar([0, 1, 2, 3, 4, 5, 6]) }),
      ])])]);
  });
  const salvar = el('button', { type: 'button', text: 'Salvar cobertura' });
  // Salvar cobertura: confere máximo >= mínimo e grava cada célula
  // (mínimo vazio/0 apaga a cobertura daquele dia).
  salvar.addEventListener('click', async () => {
    salvar.disabled = true;
    try {
      for (const t of turnos) for (let d = 0; d < 7; d++) {
        const { mn, mx } = campos.get(`${t.id}:${d}`), min = Number(mn.value || 0), max = mx.value === '' ? null : Number(mx.value), existe = achar(t.id, d);
        if (min > 0 && max !== null && max < min) throw new Error(`${t.nome}, ${DIAS_LONGOS[d]}: o máximo não pode ser menor que o mínimo.`);
        if (min > 0) await enviar('PUT', '/api/cobertura', { setor_id: setorId, turno_id: t.id, dia_semana: d, qtd_minima: min, qtd_maxima: max });
        else if (existe) await api('/api/cobertura/' + existe.id, { method: 'DELETE' });
      }
      aviso('Cobertura salva. Gere a escala de novo para ela valer no período.'); desenhar();
    } catch (e) { falha(e); } finally { salvar.disabled = false; }
  });
  p.append(el('p', { class: 'dica', text: 'Mínimo: quantas pessoas o turno precisa em cada dia. Deixe vazio (ou 0) quando o turno não funciona naquele dia. Máximo (opcional): lotação máxima; sem ele, o turno é considerado preenchido quando atinge o mínimo.' }),
    el('div', { class: 'rolagem' }, [el('table', { class: 'tabela grade-horarios' }, [el('thead', {}, [cab]), el('tbody', {}, corpo)])]),
    el('div', { class: 'rodape-acoes' }, [salvar]));
  await desenharRequisitosCobertura(p);
}


// Requisitos por cargo/habilidade: formulário (turno, cargo e/ou
// habilidade, quantidade e dias) e lista com Excluir por linha.
async function desenharRequisitosCobertura(p) {
  const secao = el('section', { class: 'secao-cadastro' }, [
    el('h3', { text: 'Requisitos por cargo/habilidade' }),
    el('p', { class: 'dica', text: 'Além do total mínimo, exija função específica no turno. Ex.: Manhã seg–sex, pelo menos 1 Eletricista ou 1 pessoa com habilidade Empilhadeira. O gerador tenta fechar o requisito antes do total e avisa se faltar gente qualificada.' }),
  ]);
  p.append(secao);
  let requisitos = [];
  try { requisitos = await api('/api/cobertura/requisitos?setor_id=' + setorId); } catch (e) { falha(e); }

  const selTurno = el('select', {}, turnos.map((t) => el('option', { value: t.id, text: `${t.nome} (${hhmm(t.hora_inicio)} às ${hhmm(t.hora_fim)})` })));
  const inCargo = el('input', { type: 'text', maxlength: 80, placeholder: 'Ex.: Eletricista', list: 'cargos-setor' });
  const cargos = [...new Set(funcs.map((f) => f.cargo).filter(Boolean))];
  const listaCargos = el('datalist', { id: 'cargos-setor' }, cargos.map((c) => el('option', { value: c })));
  const habilidades = [...new Set(funcs.flatMap((f) => String(f.habilidades || '').split(',').map((h) => h.trim()).filter(Boolean)))];
  const inHabilidade = el('input', { type: 'text', maxlength: 80, placeholder: 'Ex.: Empilhadeira', list: 'habilidades-setor' });
  const listaHabilidades = el('datalist', { id: 'habilidades-setor' }, habilidades.map((h) => el('option', { value: h })));
  const inQtd = el('input', { type: 'number', min: 1, max: 999, step: 1, value: 1, required: true });
  const checks = DIAS.map((nome, d) => {
    const c = el('input', { type: 'checkbox', checked: d >= 1 && d <= 5 || undefined });
    return { d, c, rotulo: el('label', {}, [c, nome]) };
  });
  const form = el('form', { class: 'form' }, [
    el('label', {}, ['Turno', selTurno]),
    el('label', {}, ['Cargo exigido (opcional)', inCargo, listaCargos]),
    el('label', {}, ['Habilidade exigida (opcional)', inHabilidade, listaHabilidades]),
    el('label', {}, ['Quantidade mínima', inQtd]),
    el('div', {}, [
      el('span', { class: 'detalhe', text: 'Dias' }),
      el('div', { class: 'dias-semana-check' }, checks.map((x) => x.rotulo)),
    ]),
    el('button', { type: 'submit', text: 'Adicionar requisito' }),
  ]);
  // Adicionar requisito: exige pelo menos um dia e cargo ou
  // habilidade; depois salva e redesenha a aba.
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const dias = checks.filter((x) => x.c.checked).map((x) => x.d);
    if (!dias.length) { aviso('Marque pelo menos um dia para o requisito.', 'erro'); return; }
    if (!inCargo.value.trim() && !inHabilidade.value.trim()) {
      aviso('Informe o cargo ou a habilidade exigida.', 'erro'); return;
    }
    try {
      await enviar('POST', '/api/cobertura/requisitos', {
        setor_id: setorId, turno_id: Number(selTurno.value), dias,
        cargo: inCargo.value.trim(), habilidade: inHabilidade.value.trim(),
        qtd_minima: Number(inQtd.value),
      });
      aviso('Requisito de cobertura salvo. Gere a escala de novo para ele valer.');
      desenhar();
    } catch (e) { falha(e); }
  });
  secao.append(form);
  if (!requisitos.length) {
    secao.append(el('p', { class: 'vazio', text: 'Nenhum requisito de cargo/habilidade neste setor.' }));
    return;
  }
  secao.append(el('div', { class: 'rolagem' }, [el('table', { class: 'tabela' }, [
    el('thead', {}, [el('tr', {}, ['Turno', 'Dia', 'Cargo', 'Habilidade', 'Mínimo', 'Ações'].map((t) => el('th', { scope: 'col', text: t })))]),
    el('tbody', {}, requisitos.map((r) => el('tr', {}, [
      el('td', { text: r.turno }),
      el('td', { text: DIAS_LONGOS[r.dia_semana] }),
      el('td', { text: r.cargo || '-' }),
      el('td', { text: r.habilidade || '-' }),
      el('td', { text: r.qtd_minima }),
      el('td', { class: 'acoes' }, [el('button', {
        type: 'button', class: 'perigo mini', text: 'Excluir',
        onclick: async () => {
          if (!confirm('Excluir este requisito de cobertura?')) return;
          try {
            await api('/api/cobertura/requisitos/' + r.id, { method: 'DELETE' });
            aviso('Requisito excluído.'); desenhar();
          } catch (e) { falha(e); }
        },
      })]),
    ]))),
  ])]));
}

// ---------- aba: horários de cada pessoa ----------
// Aba de horários: busca e escolha da pessoa, depois o painel de
// disponibilidade (rotativa) ou de escala fixa, conforme o tipo.
async function abaDisponibilidade(p) {
  p.append(el('h2', { text: 'Horários de cada pessoa' }));
  if (!funcs.length || !turnos.length) { p.append(el('p', { class: 'vazio', text: 'Cadastre turnos e funcionários primeiro.' })); return; }
  if (!funcs.some((f) => f.id === dispFuncId)) dispFuncId = funcs[0].id;
  const f = funcs.find((x) => x.id === dispFuncId);
  const sel = el('select', { value: dispFuncId }, funcs.map((x) => el('option', {
    value: x.id,
    text: `${x.nome}${x.cargo ? ' · ' + x.cargo : ''} (${x.regime || '5x2'}, ${x.tipo_escala === 'fixa' ? 'fixa' : 'rotativa'})`,
  })));
  // Trocar a pessoa redesenha o painel de horários dela.
  sel.addEventListener('change', () => { dispFuncId = Number(sel.value); desenhar(); });
  const buscaPessoa = el('input', { type: 'search', placeholder: 'Digite nome ou cargo…', 'aria-label': 'Buscar funcionário para editar horários' });
  // Buscar pessoa filtra a caixa de escolha enquanto digita; ao
  // confirmar a escolha (change), abre os horários dela.
  buscaPessoa.addEventListener('input', () => {
    const termo = normalizarBusca(buscaPessoa.value);
    const filtrados = funcs.filter((x) => !termo || normalizarBusca(`${x.nome} ${x.cargo || ''} ${x.habilidades || ''}`).includes(termo));
    sel.replaceChildren(...filtrados.map((x) => el('option', {
      value: x.id,
      text: `${x.nome}${x.cargo ? ' · ' + x.cargo : ''} (${x.regime || '5x2'}, ${x.tipo_escala === 'fixa' ? 'fixa' : 'rotativa'})`,
    })));
    if (filtrados.some((x) => x.id === dispFuncId)) sel.value = dispFuncId;
    else if (filtrados.length) { sel.value = filtrados[0].id; }
  });
  buscaPessoa.addEventListener('change', () => {
    if (sel.value) { dispFuncId = Number(sel.value); desenhar(); }
  });
  p.append(el('div', { class: 'form' }, [
    el('label', {}, ['Buscar pessoa', buscaPessoa]),
    el('label', {}, ['Funcionário', sel]),
  ]));
  const fixo = f.tipo_escala === 'fixa';
  let atual = [];
  try { atual = await api(`/api/horarios/${fixo ? 'escala-fixa' : 'disponibilidade'}/${f.id}`); } catch (e) { falha(e); }
  p.append(fixo ? painelFixa(f, atual) : painelDisp(f, atual));
}

// Grade de caixinhas: turno x dia em que a pessoa PODE trabalhar.
// Atalhos Marcar tudo / Seg–Sex / Limpar e botão de salvar.
function painelDisp(f, atual) {
  const marcados = new Set(atual.map((x) => `${x.dia_semana}:${x.turno_id}`));
  const caixas = new Map();
  const cab = el('tr', {}, [el('th', { scope: 'col', text: 'Turno' }), ...DIAS.map((d, i) => el('th', { scope: 'col', text: d, title: DIAS_LONGOS[i] }))]);
  const corpo = turnos.map((t) => el('tr', {}, [el('td', {}, [el('strong', { text: t.nome }), el('div', { class: 'dica', text: `${hhmm(t.hora_inicio)} às ${hhmm(t.hora_fim)}` })]),
    ...DIAS.map((nome, d) => {
      const c = el('input', { type: 'checkbox', 'aria-label': `${f.nome} pode trabalhar no turno ${t.nome} na ${DIAS_LONGOS[d]}`, checked: marcados.has(`${d}:${t.id}`) });
      caixas.set(`${d}:${t.id}`, c); return el('td', {}, [c]);
    })]));
  // Atalho das caixinhas: marca/desmarca conforme o dia da semana.
  const marcar = (fn) => { for (const [k, c] of caixas) c.checked = fn(Number(k.split(':')[0])); };
  const salvar = el('button', { type: 'button', text: 'Salvar disponibilidade' });
  // Salvar disponibilidade: manda só os dias/turnos marcados.
  salvar.addEventListener('click', async () => {
    const itens = [...caixas].filter(([, c]) => c.checked).map(([k]) => { const [d, t] = k.split(':').map(Number); return { dia_semana: d, turno_id: t }; });
    try { await enviar('PUT', '/api/horarios/disponibilidade/' + f.id, { itens }); aviso(`Disponibilidade de ${f.nome} salva. Gere a escala de novo para ela valer.`); }
    catch (e) { falha(e); }
  });
  return el('div', {}, [
    el('p', { class: 'dica', text: 'Marque quando a pessoa PODE trabalhar. Quanto mais opções, mais fácil para o sistema montar a escala e permitir trocas.' }),
    el('div', { class: 'rolagem' }, [el('table', { class: 'tabela grade-horarios' }, [el('thead', {}, [cab]), el('tbody', {}, corpo)])]),
    el('div', { class: 'rodape-acoes' }, [
      salvar,
      el('button', { type: 'button', class: 'sec', text: 'Marcar tudo', onclick: () => marcar(() => true) }),
      el('button', { type: 'button', class: 'sec', text: 'Seg–Sex', onclick: () => marcar((d) => d >= 1 && d <= 5) }),
      el('button', { type: 'button', class: 'sec', text: 'Limpar', onclick: () => marcar(() => false) }),
    ]),
  ]);
}

// Escala fixa: um turno (ou Folga) para cada dia da semana, com
// resumo de horas e atalho para aplicar Seg–Sex de uma vez.
function painelFixa(f, atual) {
  const porDia = new Map(atual.map((x) => [x.dia_semana, x.turno_id]));
  const selects = DIAS.map((nome, d) => el('select', { 'aria-label': `Turno fixo de ${f.nome} na ${DIAS_LONGOS[d]}`, value: porDia.get(d) ?? '' }, [
    el('option', { value: '', text: 'Folga' }), ...turnos.map((t) => el('option', { value: t.id, text: t.nome }))]));
  const resumo = el('p', { class: 'dica' });
  // Resumo da escala fixa: dias, horas na semana e alertas de
  // jornada/folgas, atualizado a cada troca de turno.
  const atualizar = () => {
    let h = 0, dias = 0;
    selects.forEach((s) => { if (s.value) { const t = turnos.find((x) => x.id === Number(s.value)); h += duracaoH(t.hora_inicio, t.hora_fim); dias++; } });
    const ok = Math.abs(h - f.jornada_semanal) < 0.01;
    resumo.textContent = `${dias} dias, ${fmtH(h)} por semana (jornada cadastrada: ${f.jornada_semanal}h).` + (ok ? '' : ' Os dias fixos não fecham a jornada.') + (7 - dias < regras.folgasPorSemana ? ` Atenção: a lei pede ${regras.folgasPorSemana} folgas por semana.` : '');
    resumo.classList.toggle('alerta', !ok || 7 - dias < regras.folgasPorSemana);
  };
  // Trocar qualquer dia da escala fixa atualiza o resumo de horas.
  selects.forEach((s) => s.addEventListener('change', atualizar));
  const salvar = el('button', { type: 'button', text: 'Salvar escala fixa' });
  // Salvar escala fixa: manda os dias com turno (folga fica de fora).
  salvar.addEventListener('click', async () => {
    const itens = selects.map((s, d) => (s.value ? { dia_semana: d, turno_id: Number(s.value) } : null)).filter(Boolean);
    try { await enviar('PUT', '/api/horarios/escala-fixa/' + f.id, { itens }); aviso(`Escala fixa de ${f.nome} salva. Gere a escala de novo para ela valer.`); }
    catch (e) { falha(e); }
  });
  const presetTurno = el('select', { 'aria-label': 'Turno para o atalho Seg–Sex' }, turnos.map((t) => el('option', { value: t.id, text: t.nome })));
  const tabela = el('table', { class: 'tabela grade-horarios' }, [
    el('thead', {}, [el('tr', {}, DIAS.map((d, i) => el('th', { scope: 'col', text: d, title: DIAS_LONGOS[i] })))]),
    el('tbody', {}, [el('tr', {}, selects.map((s) => el('td', {}, [s])))])]);
  setTimeout(atualizar, 0);
  return el('div', {}, [
    el('p', { class: 'dica', text: 'Escala fixa: escolha o turno de cada dia da semana. Quem tem escala fixa não entra nas trocas nem nas substituições.' }),
    el('div', { class: 'rolagem' }, [tabela]), resumo,
    el('div', { class: 'rodape-acoes' }, [
      salvar, el('span', { class: 'dica', text: 'Atalho:' }), presetTurno,
      el('button', { type: 'button', class: 'sec', text: 'Aplicar Seg–Sex', onclick: () => { selects.forEach((s, d) => { s.value = d >= 1 && d <= 5 ? presetTurno.value : ''; }); atualizar(); } }),
    ]),
  ]);
}


// ---------- aba: feriados ----------
// Aba de feriados: ver o ano, importar os nacionais, adicionar/
// editar manualmente (empresa fechada ou aberta) e a lista do
// ano com Editar/Excluir.
async function abaFeriados(p) {
  const editandoFeriado = editando?.tipo === 'feriado' ? editando.dados : null;
  p.append(
    el('h2', { text: 'Feriados' }),
    el('p', { class: 'dica', text: 'Empresa fechada: ninguém é escalado no dia e a meta da semana é reduzida, igual às férias. Empresa aberta: a escala funciona normal e as horas trabalhadas no feriado aparecem separadas no resumo e no banco de horas.' }),
  );
  const inAno = el('input', { type: 'number', min: 2000, max: 2100, step: 1, value: feriadosAno });
  const btnAno = el('button', {
    type: 'button', class: 'sec', text: 'Ver ano',
    onclick: () => { feriadosAno = Number(inAno.value) || feriadosAno; editando = null; desenhar(); },
  });
  const btnImportar = el('button', {
    type: 'button', text: 'Importar feriados nacionais do ano',
    onclick: async () => {
      btnImportar.disabled = true;
      try {
        const r = await enviar('POST', '/api/feriados/importar-nacionais', { ano: Number(inAno.value) || feriadosAno });
        feriadosAno = r.ano;
        aviso(r.inseridos
          ? `${r.inseridos} feriado(s) nacional(is) importado(s) para ${r.ano}. Confira Carnaval/Corpus Christi: entram como empresa aberta, porque são ponto facultativo.`
          : `Os feriados nacionais de ${r.ano} já estavam cadastrados.`);
        desenhar();
      } catch (e) { falha(e); btnImportar.disabled = false; }
    },
  });
  p.append(el('div', { class: 'filtros' }, [
    el('label', {}, ['Ano', inAno]), btnAno, btnImportar,
  ]));

  const inData = el('input', { type: 'date', required: true, value: editandoFeriado?.data || '' });
  const inNome = el('input', { type: 'text', maxlength: 120, required: true, value: editandoFeriado?.nome || '', placeholder: 'Ex.: Aniversário da cidade' });
  const inTipo = el('select', { value: editandoFeriado?.tipo || 'municipal' }, [
    el('option', { value: 'nacional', text: 'Nacional' }),
    el('option', { value: 'estadual', text: 'Estadual' }),
    el('option', { value: 'municipal', text: 'Municipal' }),
    el('option', { value: 'empresa', text: 'Da empresa / folga coletiva' }),
  ]);
  const inFechada = el('input', { type: 'checkbox', checked: !editandoFeriado || editandoFeriado.empresa_fechada ? true : undefined });
  const form = el('form', { class: 'form' }, [
    el('label', {}, ['Data', inData]),
    el('label', {}, ['Nome', inNome]),
    el('label', {}, ['Tipo', inTipo]),
    el('label', { class: 'checkbox-linha' }, [inFechada, 'Empresa fechada neste dia']),
    el('button', { type: 'submit', text: editandoFeriado ? 'Salvar feriado' : 'Adicionar feriado' }),
    editandoFeriado ? el('button', {
      type: 'button', class: 'sec', text: 'Cancelar',
      onclick: () => { editando = null; desenhar(); },
    }) : null,
  ]);
  // Enviar o formulário de feriado: adiciona ou salva a edição e
  // mostra o ano da data salva.
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const corpo = {
      data: inData.value, nome: inNome.value.trim(), tipo: inTipo.value,
      empresa_fechada: inFechada.checked,
    };
    try {
      if (editandoFeriado) await enviar('PUT', '/api/feriados/' + editandoFeriado.id, corpo);
      else await enviar('POST', '/api/feriados', corpo);
      feriadosAno = Number(inData.value.slice(0, 4)) || feriadosAno;
      editando = null;
      aviso('Feriado salvo. Gere a escala de novo para ele valer no período.');
      desenhar();
    } catch (e) { falha(e); }
  });
  p.append(form);

  let feriados = [];
  try { feriados = await api('/api/feriados?ano=' + feriadosAno); } catch (e) { falha(e); }
  if (!feriados.length) {
    p.append(el('p', { class: 'vazio', text: `Nenhum feriado cadastrado em ${feriadosAno}. Importe os nacionais ou adicione manualmente.` }));
    return;
  }
  p.append(el('div', { class: 'rolagem' }, [el('table', { class: 'tabela' }, [
    el('thead', {}, [el('tr', {}, ['Data', 'Feriado', 'Tipo', 'Empresa', 'Ações'].map((t) => el('th', { scope: 'col', text: t })))]),
    el('tbody', {}, feriados.map((f) => el('tr', {}, [
      el('td', { text: `${dataBR(f.data)} (${DIAS[diaSemana(f.data)]})` }),
      el('td', { text: f.nome }),
      el('td', { text: f.tipo }),
      el('td', {}, [el('span', {
        class: 'etiqueta' + (f.empresa_fechada ? ' fixa' : ''),
        text: f.empresa_fechada ? 'Fechada' : 'Aberta',
      })]),
      el('td', { class: 'acoes' }, [
        el('button', {
          type: 'button', class: 'sec mini', text: 'Editar',
          onclick: () => { editando = { tipo: 'feriado', dados: f }; desenhar(); window.scrollTo(0, 0); },
        }),
        el('button', {
          type: 'button', class: 'perigo mini', text: 'Excluir',
          onclick: async () => {
            if (!confirm(`Excluir o feriado ${f.nome} (${dataBR(f.data)})?`)) return;
            try {
              await api('/api/feriados/' + f.id, { method: 'DELETE' });
              aviso('Feriado excluído. Gere a escala de novo para refletir.'); desenhar();
            } catch (e) { falha(e); }
          },
        }),
      ]),
    ]))),
  ])]));
}

// ---------- aba: usuários, senha, backup e restauração ----------
// Aba de usuários e segurança: trocar a própria senha, criar
// usuário (gestor/admin), gerar link de nova senha (com botão de
// copiar), desativar acesso e baixar/restaurar o backup da
// empresa (restaurar exige digitar RESTAURAR + senha + confirmar).
async function abaUsuarios(p) {
  p.append(el('h2', { text: 'Usuários e segurança' }));

  // trocar a própria senha (vale para admin e gestor)
  const inAtual = el('input', { type: 'password', required: true, autocomplete: 'current-password' });
  const inNova = el('input', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
  const formSenha = el('form', { class: 'form' }, [
    el('label', {}, ['Senha atual', inAtual]),
    el('label', {}, ['Nova senha (mín. 8)', inNova]),
    el('button', { type: 'submit', text: 'Trocar minha senha' }),
  ]);
  // Trocar a própria senha: confere a atual no servidor e limpa os campos.
  formSenha.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      const r = await enviar('POST', '/api/auth/trocar-senha', {
        senha_atual: inAtual.value, nova_senha: inNova.value,
      });
      inAtual.value = ''; inNova.value = '';
      aviso(r.mensagem || 'Senha trocada.');
    } catch (e) { falha(e); }
  });
  p.append(el('h3', { text: 'Minha senha' }), formSenha);

  p.append(el('p', { class: 'dica', text: 'Pessoas que entram no sistema pela sua empresa. Gestor usa tudo (escala, cadastros e ajustes); administrador também gerencia usuários, backup, restauração e auditoria. Ninguém de outra empresa enxerga seus dados.' }));
  let usuarios;
  try {
    usuarios = await api('/api/auth/usuarios');
  } catch (e) {
    p.append(el('p', { class: 'vazio', text: e.message }));
    return;
  }
  const inNome = el('input', { type: 'text', maxlength: 120, required: true, autocomplete: 'off' });
  const inEmail = el('input', { type: 'email', required: true, autocomplete: 'off' });
  const inSenha = el('input', { type: 'password', minlength: 8, required: true, autocomplete: 'new-password' });
  const inPapel = el('select', {}, [
    el('option', { value: 'gestor', text: 'Gestor (usa o sistema)' }),
    el('option', { value: 'admin', text: 'Administrador (também gerencia usuários)' }),
  ]);
  const form = el('form', { class: 'form' }, [
    el('label', {}, ['Nome', inNome]),
    el('label', {}, ['E-mail', inEmail]),
    el('label', {}, ['Senha inicial (mín. 8)', inSenha]),
    el('label', {}, ['Papel', inPapel]),
    el('button', { type: 'submit', text: 'Criar usuário' }),
  ]);
  // Criar usuário da empresa com a senha inicial informada.
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await enviar('POST', '/api/auth/usuarios', {
        nome: inNome.value.trim(), email: inEmail.value.trim(), senha: inSenha.value, papel: inPapel.value,
      });
      aviso(`Usuário ${inNome.value.trim()} criado. Passe o e-mail e a senha inicial para a pessoa entrar.`);
      desenhar();
    } catch (e) { falha(e); }
  });
  const areaLink = el('div', { class: 'secao-cadastro oculto' });
  p.append(form, areaLink);
  const linhas = usuarios.map((u) => el('tr', {}, [
    el('td', { text: u.nome }),
    el('td', { text: u.email }),
    el('td', {}, [el('span', { class: 'etiqueta' + (u.papel === 'admin' ? ' fixa' : ''), text: u.papel === 'admin' ? 'Administrador' : 'Gestor' })]),
    el('td', { text: u.ativo ? 'Ativo' : 'Desativado' }),
    el('td', { class: 'acoes' }, u.ativo ? [
      el('button', {
        type: 'button', class: 'sec mini', text: 'Link de nova senha',
        onclick: async () => {
          try {
            const r = await enviar('POST', `/api/auth/usuarios/${u.id}/link-redefinicao`);
            const linkAbsoluto = /^https?:\/\//.test(r.link) ? r.link : location.origin + '/' + r.link.replace(/^\//, '');
            const campo = el('input', { type: 'text', readonly: true, value: linkAbsoluto, class: 'link-gerado' });
            areaLink.classList.remove('oculto');
            areaLink.replaceChildren(
              el('h3', { text: `Link de nova senha para ${u.nome}` }),
              el('p', { class: 'dica', text: 'Válido por 1 hora e de uso único. Passe só para essa pessoa, por um canal privado. Gerar outro link invalida este.' }),
              el('div', { class: 'backup-acoes' }, [
                campo,
                el('button', {
                  type: 'button', class: 'sec', text: 'Copiar link',
                  onclick: async () => {
                    campo.select();
                    try { await navigator.clipboard.writeText(linkAbsoluto); aviso('Link copiado.'); }
                    catch { document.execCommand('copy'); aviso('Link selecionado para copiar.'); }
                  },
                }),
              ]),
            );
            campo.focus(); campo.select();
          } catch (e) { falha(e); }
        },
      }),
      el('button', {
        type: 'button', class: 'perigo mini', text: 'Desativar',
        onclick: async () => {
          if (!confirm(`Desativar o acesso de ${u.nome}? A pessoa não entra mais e as sessões dela caem na hora.`)) return;
          try {
            await api('/api/auth/usuarios/' + u.id, { method: 'DELETE' });
            aviso(`Acesso de ${u.nome} desativado.`);
            desenhar();
          } catch (e) { falha(e); }
        },
      }),
    ] : [document.createTextNode('—')]),
  ]));
  p.append(el('div', { class: 'rolagem moldura' }, [el('table', { class: 'tabela' }, [
    el('thead', {}, [el('tr', {}, ['Nome', 'E-mail', 'Papel', 'Situação', 'Ações'].map((t) => el('th', { scope: 'col', text: t })))]),
    el('tbody', {}, linhas),
  ])]));

  // backup e restauração (só admin chega aqui)
  const inArquivo = el('input', { type: 'file', accept: '.json,application/json' });
  const inConfirmar = el('input', { type: 'text', placeholder: 'Digite RESTAURAR', autocomplete: 'off' });
  const inSenhaRestaurar = el('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Sua senha atual' });
  const btnRestaurar = el('button', { type: 'button', class: 'perigo', text: 'Restaurar backup' });
  // Restaurar backup: confere arquivo, a palavra RESTAURAR e a
  // confirmação; lê o JSON e manda para o servidor substituir os dados.
  btnRestaurar.addEventListener('click', async () => {
    const arquivo = inArquivo.files?.[0];
    if (!arquivo) { aviso('Escolha o arquivo JSON de backup primeiro.', 'erro'); return; }
    if (inConfirmar.value.trim() !== 'RESTAURAR') {
      aviso('Digite RESTAURAR para confirmar. A restauração substitui os dados atuais da empresa.', 'erro');
      return;
    }
    if (!confirm('Restaurar vai SUBSTITUIR setores, funcionários, escalas, ajustes, feriados e usuários atuais pelos do backup. Sua conta de administrador e sua senha atual são mantidas. Continuar?')) return;
    btnRestaurar.disabled = true; btnRestaurar.textContent = 'Restaurando…';
    try {
      const backup = JSON.parse(await arquivo.text());
      const r = await enviar('POST', '/api/admin/restaurar', {
        backup, confirmar: 'RESTAURAR', senha_atual: inSenhaRestaurar.value,
      });
      aviso(`Backup restaurado: ${r.contagens.funcionarios} funcionário(s), ${r.contagens.setores} setor(es), ${r.contagens.escala} dia(s) de escala. Recarregando os cadastros…`);
      setores = await api('/api/setores');
      setorId = setores[0]?.id || null;
      desenharSetores();
      await carregarSetor();
    } catch (e) {
      falha(e);
      btnRestaurar.disabled = false; btnRestaurar.textContent = 'Restaurar backup';
    }
  });
  p.append(el('section', { class: 'secao-cadastro' }, [
    el('h3', { text: 'Backup e restauração da empresa' }),
    el('p', { class: 'dica', text: 'O backup baixa um JSON com setores, turnos, cobertura/requisitos, funcionários, escalas, publicações, ajustes, feriados, banco de horas e usuários (senhas só como hash). Guarde como documento sigiloso. A restauração substitui os dados atuais da empresa, mantém sua conta/senha de administrador e preserva a auditoria.' }),
    el('div', { class: 'backup-acoes' }, [
      // Link com cara de botão (botão dentro de link confunde leitor de tela).
      el('a', { class: 'botao', href: '/api/admin/backup', download: true, text: 'Baixar backup JSON' }),
    ]),
    el('div', { class: 'form' }, [
      el('label', {}, ['Arquivo de backup', inArquivo]),
      el('label', {}, ['Confirmação', inConfirmar]),
      el('label', {}, ['Sua senha atual', inSenhaRestaurar]),
      btnRestaurar,
    ]),
  ]));
}

// ---------- aba: auditoria ----------
// Aba de auditoria: filtros por ação/item/quantidade e a lista de
// quem fez o quê na empresa (só administrador).
async function abaAuditoria(p) {
  p.append(
    el('h2', { text: 'Auditoria' }),
    el('p', { class: 'dica', text: 'Registro de quem fez o quê na empresa: login, escala gerada/publicada/exportada, cadastros, afastamentos, trocas, substituições, senha, backup e restauração.' }),
  );
  const inAcao = el('input', { type: 'search', placeholder: 'Ex.: escala_publicada, troca_aprovada, login' });
  const inEntidade = el('input', { type: 'search', placeholder: 'Ex.: funcionario, setor, troca' });
  const inLimite = el('select', { value: '100' }, [50, 100, 200, 500].map((n) => el('option', { value: n, text: `Últimos ${n}` })));
  const area = el('div', {});
  // Busca os registros de auditoria com os filtros e desenha a tabela.
  const carregar = async () => {
    area.replaceChildren(el('p', { class: 'vazio', text: 'Carregando auditoria…' }));
    const q = new URLSearchParams({ limite: inLimite.value });
    if (inAcao.value.trim()) q.set('acao', inAcao.value.trim());
    if (inEntidade.value.trim()) q.set('entidade', inEntidade.value.trim());
    try {
      const rows = await api('/api/admin/auditoria?' + q.toString());
      if (!rows.length) {
        area.replaceChildren(el('p', { class: 'vazio', text: 'Nenhum registro de auditoria com esse filtro.' }));
        return;
      }
      area.replaceChildren(el('div', { class: 'rolagem' }, [el('table', { class: 'tabela' }, [
        el('thead', {}, [el('tr', {}, ['Quando', 'Quem', 'Ação', 'Item', 'Detalhes'].map((t) => el('th', { scope: 'col', text: t })))]),
        el('tbody', {}, rows.map((r) => el('tr', {}, [
          el('td', { text: r.criado_em }),
          el('td', {}, [
            document.createTextNode(r.usuario_nome || '—'),
            r.usuario_email ? el('span', { class: 'detalhe', text: r.usuario_email }) : null,
          ]),
          el('td', {}, [el('span', { class: 'etiqueta', text: r.acao })]),
          el('td', { text: [r.entidade, r.entidade_id].filter(Boolean).join(' #') || '—' }),
          el('td', { class: 'detalhes-auditoria', text: r.detalhes ? JSON.stringify(r.detalhes) : '—' }),
        ]))),
      ])]));
    } catch (e) {
      area.replaceChildren(el('p', { class: 'vazio', text: e.message }));
    }
  };
  const btn = el('button', { type: 'button', text: 'Filtrar', onclick: carregar });
  p.append(el('div', { class: 'filtros' }, [
    el('label', { class: 'busca' }, ['Ação', inAcao]),
    el('label', {}, ['Item', inEntidade]),
    el('label', {}, ['Quantidade', inLimite]),
    btn,
  ]), area);
  await carregar();
}

// ---------- início ----------
// Arranque da página: carrega regras e setores; sem setor ainda,
// já abre o formulário para criar o primeiro.
(async function iniciar() {
  try {
    [regras, setores] = await Promise.all([api('/api/regras'), api('/api/setores')]);
    setorId = setores[0]?.id || null;
    desenharSetores(); await carregarSetor();
    if (!setores.length) abrirFormSetor('novo');
  } catch (e) { falha(e); }
})();
