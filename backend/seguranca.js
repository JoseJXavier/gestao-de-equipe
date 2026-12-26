// Proteções reutilizáveis do servidor, sem depender do banco de dados.
//
// Este arquivo concentra quatro cuidados que aparecem em várias rotas:
//   1. conferir o TIPO do que chegou (texto é texto, número é número) —
//      sem isso, um campo enviado como objeto derrubaria a rota com erro 500;
//   2. freio contra abuso (tentar senha mil vezes, criar contas em massa);
//   3. proteção contra CSRF (um site malicioso tentando usar o login da
//      pessoa, que já está aberta no navegador, para mandar comandos aqui);
//   4. responder erros sem vazar detalhes internos (SQL, nomes de tabela).
//
// Tudo aqui é função pura ou middleware simples, para poder ser testado
// sem MySQL (ver tests/seguranca.test.js).

/**
 * Lê um campo de texto do corpo da requisição com segurança.
 * Se vier qualquer outra coisa (número, objeto, lista, vazio), devolve ''
 * em vez de quebrar com ".trim is not a function". Também corta no tamanho
 * máximo, para ninguém gravar um texto gigante no banco.
 */
function texto(valor, maximo = 255) {
  if (typeof valor !== 'string') return '';
  return valor.trim().slice(0, maximo);
}

/** Igual a texto(), mas devolve null quando está vazio (campo opcional). */
function textoOpcional(valor, maximo = 255) {
  return texto(valor, maximo) || null;
}

/**
 * Converte um id vindo da URL ou do corpo para número inteiro positivo.
 * Devolve null se não for um id válido (ex.: "abc", 0, -1, 1.5, objeto).
 * Aceita "12" e 12, porque a URL sempre traz texto e o JSON traz número.
 */
function idValido(valor) {
  const n = typeof valor === 'string' && /^\d+$/.test(valor.trim()) ? Number(valor) : valor;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Converte um valor para número inteiro dentro de uma faixa.
 * Devolve null quando não é inteiro ou está fora da faixa.
 * Serve para dia da semana (0 a 6), quantidades, semanas etc.
 */
function inteiroEntre(valor, minimo, maximo) {
  const n = typeof valor === 'string' && /^-?\d+$/.test(valor.trim()) ? Number(valor) : valor;
  return Number.isInteger(n) && n >= minimo && n <= maximo ? n : null;
}

/**
 * Escapa os curingas do LIKE do SQL (% e _) num termo de busca.
 * Sem isso, buscar "%" traria todo mundo e "_" casaria com qualquer letra.
 * A consulta precisa usar ESCAPE '\\' para o MySQL entender a barra.
 */
function escaparLike(termo) {
  return String(termo).replace(/[\\%_]/g, (c) => `\\${c}`);
}

// ---------------------------------------------------------------------------
// Freio contra abuso (rate limit simples, guardado na memória do processo)
//
// Conta quantas vezes uma chave (ex.: "IP:e-mail") fez algo dentro de uma
// janela de tempo. Passou do limite, bloqueia até a janela virar.
// Limitação conhecida: como fica na memória, reiniciar o servidor zera a
// contagem e vários servidores atrás de um balanceador não compartilham o
// freio. Para este sistema (um servidor só) é proporcional; se um dia
// escalar, troque por uma tabela no banco ou Redis.
// ---------------------------------------------------------------------------
function criarFreio({ maximo, janelaMs }) {
  const registros = new Map(); // chave -> { vezes, ate }

  // Faxina: sem ela, cada IP/e-mail tentado ficaria na memória para sempre
  // (um atacante poderia encher a memória inventando e-mails).
  function limparVencidos(agora) {
    for (const [chave, r] of registros) if (r.ate <= agora) registros.delete(chave);
  }

  return {
    /** Já passou do limite dentro da janela atual? */
    bloqueado(chave) {
      const r = registros.get(chave);
      return Boolean(r && r.ate > Date.now() && r.vezes >= maximo);
    },
    /** Conta mais uma vez (erro de senha, pedido de link, conta criada...). */
    registrar(chave) {
      const agora = Date.now();
      if (registros.size > 10000) limparVencidos(agora);
      const r = registros.get(chave);
      if (!r || r.ate <= agora) registros.set(chave, { vezes: 1, ate: agora + janelaMs });
      else r.vezes++;
    },
    /** Esquece a chave (ex.: login deu certo, zera os erros anteriores). */
    limpar(chave) {
      registros.delete(chave);
    },
  };
}

// ---------------------------------------------------------------------------
// Proteção contra CSRF
//
// O cookie de sessão usa SameSite=Lax, o que já impede a maioria dos
// ataques. Como segunda camada, conferimos de onde a requisição veio:
// navegadores modernos mandam o cabeçalho Origin em toda requisição que
// altera dados (POST/PUT/DELETE). Se a origem for outro site, barramos.
// Requisições sem Origin (ex.: curl, testes) passam — elas não carregam o
// cookie da vítima automaticamente, então não são o vetor do CSRF.
// ---------------------------------------------------------------------------
function origemPermitida(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  // Sec-Fetch-Site é mandado pelo navegador e não pode ser forjado por site.
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origem = req.headers.origin;
  if (!origem) return true;
  try {
    return new URL(origem).host === req.headers.host;
  } catch {
    return false; // Origin ilegível não é origem confiável
  }
}

/** Middleware do Express que barra requisições de outro site (CSRF). */
function protegerContraCsrf(req, res, next) {
  if (!origemPermitida(req)) {
    return res.status(403).json({ erro: 'Requisição bloqueada: origem não reconhecida' });
  }
  return next();
}

// ---------------------------------------------------------------------------
// Erros: mensagem para a pessoa x detalhe interno
//
// Erro de regra de negócio ("o setor não tem funcionários") pode e deve ser
// mostrado. Erro do banco ou do código, não: ele revela nomes de tabela e
// detalhes que ajudam um atacante, além de não significar nada para o
// usuário. Marque os erros mostráveis com erroUsuario(); o resto vira uma
// mensagem genérica e o detalhe vai só para o log do servidor.
// ---------------------------------------------------------------------------
function erroUsuario(mensagem, status = 400) {
  const e = new Error(mensagem);
  e.status = status;
  e.expor = true; // pode mostrar a mensagem para quem chamou
  return e;
}

/** Responde um erro capturado numa rota, sem vazar detalhe interno. */
function responderErro(res, e) {
  if (e?.expor) return res.status(e.status || 400).json({ erro: e.message });
  console.error(e);
  return res.status(500).json({ erro: 'Erro interno do servidor. Tente de novo em instantes.' });
}

module.exports = {
  texto, textoOpcional, idValido, inteiroEntre, escaparLike,
  criarFreio, origemPermitida, protegerContraCsrf, erroUsuario, responderErro,
};
