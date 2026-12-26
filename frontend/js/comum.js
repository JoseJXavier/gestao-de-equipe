/* =========================================================
   Funções compartilhadas por todas as páginas.
   Carregue este arquivo ANTES do script da página: ele cria
   as ferramentas que as páginas usam para montar a tela,
   falar com o servidor (API), mostrar mensagens e lidar
   com datas. Nenhuma regra de negócio mora aqui.
   ========================================================= */

// Atalho para achar um elemento na página: $('#setor') é o
// campo com id="setor". O segundo parâmetro (r) limita a
// busca a um pedaço da página; sem ele, busca na página toda.
const $ = (s, r = document) => r.querySelector(s);

// Nome de cada dia da semana, na ordem que o JavaScript usa:
// posição 0 = domingo, 1 = segunda, ..., 6 = sábado.
const DIAS_LONGOS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

// ---------- montar elementos ----------
// Cria um pedaço da tela sem escrever HTML na mão.
// Exemplo: el('button', { class: 'sec', text: 'Salvar', onclick: salvar })
// attrs aceita: class (classe do CSS), text (texto visível),
// value (valor de campo/select), vars (variáveis CSS com dados,
// ex.: { '--w': '40%' }), onclick e outros eventos (funções),
// checked/disabled/selected/required e qualquer atributo comum.
// Toda a aparência fica nos arquivos .css; aqui só entram
// classes e dados.
//
// Segurança: o texto entra com textContent, ou seja, o navegador
// trata tudo como texto puro — um nome de funcionário com
// "<script>" aparece escrito na tela, nunca vira código (XSS).
// Como trava extra, eventos escritos como texto (onclick: "...")
// e endereços perigosos (javascript:, vbscript:, data:text/html)
// são descartados: só função de verdade vira clique.
function el(tag, attrs = {}, filhos = []) {
  const e = document.createElement(tag);
  let valor;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'value') valor = v;
    else if (k === 'vars') for (const [nome, dado] of Object.entries(v)) e.style.setProperty(nome, dado);
    else if (k.startsWith('on')) { if (typeof v === 'function') e.addEventListener(k.slice(2), v); }
    else if (['checked', 'disabled', 'selected', 'required'].includes(k)) e[k] = true;
    else if (['href', 'src', 'action'].includes(k)
      && /^\s*(javascript|vbscript|data\s*:\s*text\/html)/i.test(String(v))) continue;
    else e.setAttribute(k, v === true ? '' : v);
  }
  // Filhos: textos e elementos entram na ordem; null/false são
  // ignorados (útil para "só mostra se tiver" sem if espalhado).
  for (const f of [].concat(filhos)) if (f !== null && f !== undefined && f !== false) e.append(f);
  if (valor !== undefined) e.value = valor; // depois dos filhos (necessário para <select>)
  return e;
}

// ---------- chamadas à API ----------
// Conversa com o servidor e já devolve os dados prontos.
// Se o servidor responder erro, lança uma exceção com a
// mensagem dele, para a página mostrar com falha().
// credentials: 'same-origin' manda o cookie da sessão junto
// (é assim que o servidor sabe de qual empresa você é).
async function api(url, opcoes) {
  let resp;
  try { resp = await fetch(url, { credentials: 'same-origin', ...opcoes }); }
  catch { throw new Error('Não foi possível falar com o servidor. Confira se o npm run dev está rodando.'); }
  const dados = await resp.json().catch(() => ({}));
  // 401 = sem sessão (nunca entrou ou a sessão caiu): volta
  // para o login, menos quando a própria chamada é do login.
  if (resp.status === 401 && !url.startsWith('/api/auth/') && !location.pathname.endsWith('/login.html')) {
    location.href = 'login.html';
  }
  if (!resp.ok) {
    const problemas = Array.isArray(dados.problemas) ? dados.problemas : [];
    throw new Error([dados.erro || 'Erro ' + resp.status].concat(problemas).map(String).join(' | '));
  }
  return dados;
}
// Atalho para enviar dados em JSON: enviar('POST', '/api/setores', { nome }).
const enviar = (metodo, url, corpo) =>
  api(url, { method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });

// ---------- mensagens (área #mensagens) ----------
// Mostra um aviso no topo da página. tipo: 'ok' (verde),
// 'alerta' ou 'erro' (vermelho). itens vira uma listinha
// embaixo do texto (ex.: os pontos de atenção da escala).
// Aviso verde sem lista some sozinho depois de 6 segundos;
// erro fica até a próxima ação, para dar tempo de ler.
let timerMsg;
function aviso(texto, tipo = 'ok', itens = []) {
  const box = $('#mensagens');
  if (!box) return;
  clearTimeout(timerMsg);
  box.replaceChildren();
  if (!texto) return;
  box.append(el('div', { class: 'msg ' + tipo }, itens.length
    ? [el('strong', { text: texto }), el('ul', {}, itens.map((t) => el('li', { text: t })))]
    : [document.createTextNode(texto)]));
  if (tipo === 'ok' && !itens.length) timerMsg = setTimeout(() => box.replaceChildren(), 6000);
}
// Atalho: mostra o erro que veio da API ou de uma validação.
const falha = (e) => aviso(e.message, 'erro');

// ---------- datas (formato AAAA-MM-DD) ----------
// As datas andam como texto '2026-12-26' e as contas são
// feitas em UTC para o fuso horário não empurrar o dia.
// addDias soma (ou subtrai, com número negativo) dias.
const addDias = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Dia da semana da data: 0 = domingo ... 6 = sábado.
const diaSemana = (iso) => new Date(iso + 'T00:00:00Z').getUTCDay();
// '2026-12-26' vira '26/12' (curto) ou '26/12/2026' (dataBR).
const curto = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);
const dataBR = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
// Hoje no formato AAAA-MM-DD, no fuso de quem está usando.
function hojeISO() { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
// Segunda-feira da semana da data (a semana da escala começa nela).
function segundaAtual(iso) {
  const d = diaSemana(iso);
  return addDias(iso, d === 0 ? -6 : 1 - d);
}
// A data se já for segunda; senão, a próxima segunda-feira.
function proximaSegunda(iso) {
  const d = diaSemana(iso);
  return addDias(iso, d === 1 ? 0 : (8 - d) % 7);
}

// ---------- busca sem acento ----------
// Deixa o texto minúsculo e sem acentos, para a busca achar
// "José" quando a pessoa digita "jose".
const normalizarBusca = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ---------- quem está logado (canto do menu) ----------
// Nas páginas com menu, mostra "nome · empresa" e o botão Sair.
// Sem sessão, a chamada cai no 401 acima e a página volta
// para o login. Roda sozinho assim que a página abre.
(async function mostrarUsuario() {
  const menu = document.querySelector('.menu');
  if (!menu || location.pathname.endsWith('/login.html')) return;
  try {
    const { usuario } = await api('/api/auth/eu');
    menu.append(
      el('span', { class: 'menu-usuario', title: usuario.empresa_cnpj ? `CNPJ ${usuario.empresa_cnpj}` : undefined, text: `${usuario.nome} · ${usuario.empresa}` }),
      el('button', {
        type: 'button', class: 'sec mini', text: 'Sair',
        // Clique em Sair: encerra a sessão no servidor (mesmo
        // se falhar, volta para o login do mesmo jeito).
        onclick: async () => {
          await enviar('POST', '/api/auth/sair').catch(() => {});
          location.href = 'login.html';
        },
      }),
    );
  } catch { /* o 401 já redirecionou para o login */ }
})();

// Nome do funcionário como link para a tela dele (escalas,
// horários, férias). O id vai codificado no endereço para
// nenhum valor estranho quebrar a URL.
const linkFuncionario = (id, nome) =>
  el('a', { class: 'link-funcionario', href: `funcionario.html?id=${encodeURIComponent(id)}`, text: nome });

// ---------- janelas flutuantes (modais): foco preso ----------
// Com uma janela aberta, a tecla Tab circula só dentro dela
// (quem navega pelo teclado não cai nos campos de trás).
// Vale para todas as janelas do sistema, sem cada página
// precisar repetir o código. Fechar com Esc fica em cada página.
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Tab') return;
  const fundo = document.querySelector('.modal-fundo:not([hidden])');
  if (!fundo) return;
  const focaveis = [...fundo.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')]
    .filter((e) => e.offsetParent !== null);
  if (!focaveis.length) return;
  const primeiro = focaveis[0];
  const ultimo = focaveis[focaveis.length - 1];
  if (ev.shiftKey && document.activeElement === primeiro) { ev.preventDefault(); ultimo.focus(); }
  else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primeiro.focus(); }
});
