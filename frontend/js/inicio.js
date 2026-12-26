/* =========================================================
   Página inicial (index.html). Requer comum.js.
   Apresentação do sistema + resumo da operação, montado
   só com as rotas que já existem na API.
   ========================================================= */


// Cartãozinho de número do resumo (valor grande + rótulo);
// com atenção, ganha fundo de alerta.
function numeroTile(valor, rotulo, atencao) {
  return el('div', { class: 'numero' + (atencao ? ' atencao' : '') }, [
    el('strong', { text: String(valor) }),
    el('span', { text: rotulo }),
  ]);
}

// Situação de um setor nas próximas 4 semanas: sem escala, tudo
// certo ou precisa de atenção, com o link para resolver.
async function statusDoSetor(setor, funcs, inicio, fim) {
  const q = `setor_id=${setor.id}&inicio=${inicio}&fim=${fim}`;
  const [linhas, pendencias] = await Promise.all([
    api(`/api/escala?${q}`),
    api(`/api/escala/pendencias?${q}`),
  ]);
  const qtdFunc = funcs.filter((f) => f.setor_id === setor.id).length;
  const detalhe = qtdFunc === 1 ? '1 funcionário' : `${qtdFunc} funcionários`;
  let etiqueta, texto, href, ir;
  if (!linhas.length) {
    etiqueta = ['Sem escala no período', 'alerta'];
    texto = 'Gere a escala para o sistema conferir cobertura e justiça.';
    href = 'escala.html'; ir = 'Gerar escala →';
  } else if (!pendencias.turnos_descobertos.length && !pendencias.ajustes_desatualizados.length) {
    etiqueta = ['Tudo certo', 'ok'];
    texto = 'Cobertura completa e nenhum ajuste desatualizado.';
    href = 'escala.html'; ir = 'Ver escala →';
  } else {
    const partes = [];
    if (pendencias.turnos_descobertos.length) {
      partes.push(`${pendencias.turnos_descobertos.length} turno(s) abaixo da cobertura mínima`);
    }
    if (pendencias.ajustes_desatualizados.length) {
      partes.push(`${pendencias.ajustes_desatualizados.length} ajuste(s) desatualizado(s)`);
    }
    etiqueta = ['Precisa de atenção', 'erro'];
    texto = partes.join(' · ') + '.';
    href = 'ajustes.html'; ir = 'Resolver →';
  }
  return el('div', { class: 'linha-resumo' }, [
    el('div', {}, [
      el('span', { class: 'nome', text: setor.nome }),
      el('span', { class: 'detalhe', text: `${detalhe} — ${texto}` }),
    ]),
    el('span', { class: 'etiqueta ' + etiqueta[1], text: etiqueta[0] }),
    el('a', { href, text: ir }),
  ]);
}

// Arranque da página: busca setores, funcionários, trocas
// pendentes e afastamentos e monta o resumo da operação.
async function iniciar() {
  const hoje = hojeISO();
  const inicio = segundaAtual(hoje);
  const fim = addDias(inicio, 27); // 4 semanas
  $('#resumo-periodo').textContent =
    `Período conferido: semana de ${dataBR(inicio)} a ${dataBR(fim)}. Os números abaixo vêm direto dos cadastros e da escala gerada.`;
  try {
    const [setores, funcs, trocasPendentes, afastamentos] = await Promise.all([
      api('/api/setores'),
      api('/api/funcionarios'),
      api('/api/trocas?status=pendente'),
      api('/api/afastamentos'),
    ]);
    const limite = addDias(hoje, 30);
    const afastProximos = afastamentos.filter((a) => a.data_fim >= hoje && a.data_inicio <= limite);

    $('#numeros').replaceChildren(
      numeroTile(setores.length, setores.length === 1 ? 'setor cadastrado' : 'setores cadastrados'),
      numeroTile(funcs.length, funcs.length === 1 ? 'funcionário ativo' : 'funcionários ativos'),
      numeroTile(trocasPendentes.length, 'trocas aguardando aprovação', trocasPendentes.length > 0),
      numeroTile(afastProximos.length, 'férias/faltas nos próximos 30 dias'),
    );

    if (!setores.length) {
      $('#setores-status').replaceChildren(el('p', { class: 'vazio' }, [
        document.createTextNode('Nenhum setor cadastrado ainda. Comece por '),
        el('a', { href: 'cadastros.html', text: 'Cadastros' }),
        document.createTextNode(': crie o setor, os turnos, a cobertura e os funcionários. Depois gere a primeira escala.'),
      ]));
    } else {
      const linhas = await Promise.all(setores.map((s) => statusDoSetor(s, funcs, inicio, fim)));
      $('#setores-status').replaceChildren(...linhas);
    }

    if (!trocasPendentes.length) {
      $('#trocas-pendentes').replaceChildren(
        el('p', { class: 'vazio', text: 'Nenhuma troca esperando decisão. Quando alguém pedir, ela aparece aqui.' }));
    } else {
      const itens = trocasPendentes.slice(0, 5).map((t) => el('div', { class: 'linha-resumo' }, [
        el('div', {}, [
          el('span', { class: 'nome' }, [linkFuncionario(t.solicitante_id, t.solicitante), document.createTextNode(` quer folgar ${dataBR(t.data_solicitante)}`)]),
          el('span', { class: 'detalhe', text: `${t.substituto} assume e folga ${dataBR(t.data_substituto)} · motivo: ${t.motivo}` }),
        ]),
        el('a', { href: 'ajustes.html', text: 'Decidir →' }),
      ]));
      if (trocasPendentes.length > 5) {
        itens.push(el('p', { class: 'dica', text: `E mais ${trocasPendentes.length - 5} pedido(s) na aba Ajustes.` }));
      }
      $('#trocas-pendentes').replaceChildren(...itens);
    }
  } catch (e) {
    falha(e);
    $('#setores-status').replaceChildren(el('p', { class: 'vazio', text: 'Não foi possível carregar o resumo.' }));
    $('#trocas-pendentes').replaceChildren(el('p', { class: 'vazio', text: 'Não foi possível carregar o resumo.' }));
  }
}
// Abre a página e monta o resumo.
iniciar();
