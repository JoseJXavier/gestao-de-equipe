/* =========================================================
   Página de login (login.html). Requer comum.js.
   Entrar fica no cartão da página; criar conta abre uma
   janela flutuante separada com os dados da empresa nova.
   A sessão fica num cookie HttpOnly cuidado pelo servidor.
   ========================================================= */

// Janela de criar conta e o botão que a abre.
const modal = $('#modal-criar');
const btnAbrir = $('#btn-abrir-criar');

// Mostra (ou limpa) o erro dentro da janela de criar conta.
function erroCriar(texto) {
  const area = $('#erro-criar');
  area.replaceChildren();
  if (texto) area.append(el('div', { class: 'msg erro', text: texto }));
}
// Abre a janela de criar conta e põe o foco no nome da empresa.
function abrirCriar() {
  erroCriar('');
  modal.hidden = false;
  document.body.classList.add('modal-aberto');
  $('#criar-empresa').focus();
}
// Fecha a janela de criar conta e devolve o foco ao botão que abriu.
function fecharCriar() {
  modal.hidden = true;
  document.body.classList.remove('modal-aberto');
  btnAbrir.focus();
}
// Abrir/fechar a janela de criar conta: botão, X, Cancelar,
// clique fora ou tecla Esc.
btnAbrir.addEventListener('click', abrirCriar);
$('#btn-fechar-criar').addEventListener('click', fecharCriar);
$('#btn-cancelar-criar').addEventListener('click', fecharCriar);
modal.addEventListener('click', (ev) => { if (ev.target === modal) fecharCriar(); }); // clique fora fecha
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !modal.hidden) fecharCriar();
});

// Envia entrar/criar conta com o botão travado e texto de espera;
// deu certo, vai para a página inicial; deu erro, mostra e destrava.
async function enviarFormulario(btn, texto, acao, aoFalhar) {
  const original = btn.textContent;
  btn.disabled = true; btn.textContent = texto;
  try {
    await acao();
    location.href = 'index.html';
  } catch (e) {
    aoFalhar(e);
    btn.disabled = false; btn.textContent = original;
  }
}

// Entrar: manda e-mail e senha; o servidor cria a sessão (cookie).
$('#form-entrar').addEventListener('submit', (ev) => {
  ev.preventDefault();
  enviarFormulario($('#btn-entrar'), 'Entrando…', () =>
    enviar('POST', '/api/auth/entrar', {
      email: $('#entrar-email').value.trim(),
      senha: $('#entrar-senha').value,
    }), falha);
});

// máscara do CNPJ enquanto digita: 00.000.000/0001-00
const campoCnpj = $('#criar-cnpj');
campoCnpj.addEventListener('input', () => {
  const d = campoCnpj.value.replace(/\D/g, '').slice(0, 14);
  campoCnpj.value = d
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1/$2')
    .replace(/(\d{4})(\d)/, '$1-$2');
});

// Criar conta: confere o CNPJ completo e cadastra empresa +
// administrador de uma vez, já entrando no sistema.
$('#form-criar').addEventListener('submit', (ev) => {
  ev.preventDefault();
  erroCriar('');
  if (campoCnpj.value.replace(/\D/g, '').length !== 14) {
    erroCriar('Informe o CNPJ completo da empresa (14 números).');
    campoCnpj.focus();
    return;
  }
  enviarFormulario($('#btn-criar'), 'Criando sua empresa…', () =>
    enviar('POST', '/api/auth/registrar', {
      empresa: $('#criar-empresa').value.trim(),
      cnpj: campoCnpj.value.trim(),
      nome: $('#criar-nome').value.trim(),
      email: $('#criar-email').value.trim(),
      senha: $('#criar-senha').value,
    }), (e) => erroCriar(e.message)); // erro aparece dentro da janela, sem fechar
});

// ---------- esqueci / redefinir senha ----------
const modalSenha = $('#modal-senha');
const tokenRedefinicao = new URLSearchParams(location.search).get('redefinir');
// Tira o token do endereço na hora: ele é uma chave de uso único
// e não precisa ficar visível na barra nem no histórico.
if (tokenRedefinicao) history.replaceState(null, '', location.pathname);
// Mostra mensagem (erro ou sucesso) dentro da janela de senha.
function mensagemSenha(texto, tipo = 'erro') {
  const area = $('#erro-senha');
  area.replaceChildren();
  if (texto) area.append(el('div', { class: 'msg ' + tipo, text: texto }));
}
// Abre a janela de senha no modo certo: 'esqueci' (pedir o link)
// ou 'redefinir' (chegou pelo link e vai criar a nova senha).
function abrirSenha(modo) {
  mensagemSenha('');
  const redefinir = modo === 'redefinir';
  $('#titulo-senha').textContent = redefinir ? 'Criar nova senha' : 'Recuperar senha';
  $('#dica-senha').textContent = redefinir
    ? 'Você abriu um link de redefinição válido por 1 hora e de uso único. Escolha a nova senha para entrar.'
    : 'Informe seu e-mail. Se ele tiver conta, enviaremos um link válido por 1 hora. Se o e-mail não chegar, o administrador da empresa pode gerar o link em Cadastros > Usuários e segurança.';
  $('#form-esqueci').hidden = redefinir;
  $('#form-redefinir').hidden = !redefinir;
  modalSenha.hidden = false;
  document.body.classList.add('modal-aberto');
  (redefinir ? $('#redefinir-senha') : $('#esqueci-email')).focus();
}
// Fecha a janela de senha e devolve o foco ao 'Esqueci minha senha'.
function fecharSenha() {
  modalSenha.hidden = true;
  document.body.classList.remove('modal-aberto');
  $('#btn-esqueci').focus();
}
// Abrir/fechar a janela de senha: 'Esqueci minha senha', X,
// Cancelar, clique fora ou tecla Esc.
$('#btn-esqueci').addEventListener('click', () => abrirSenha('esqueci'));
$('#btn-fechar-senha').addEventListener('click', fecharSenha);
$('#btn-cancelar-senha').addEventListener('click', fecharSenha);
$('#btn-cancelar-redefinir').addEventListener('click', fecharSenha);
modalSenha.addEventListener('click', (ev) => { if (ev.target === modalSenha) fecharSenha(); });
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !modalSenha.hidden) fecharSenha();
});
// Pedir o link de recuperação: a resposta é sempre a mesma,
// exista ou não a conta (para não revelar e-mails cadastrados).
$('#form-esqueci').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const btn = $('#btn-enviar-link');
  btn.disabled = true; btn.textContent = 'Enviando…';
  try {
    const r = await enviar('POST', '/api/auth/esqueci-senha', {
      email: $('#esqueci-email').value.trim(),
    });
    mensagemSenha(r.mensagem, 'ok');
  } catch (e) {
    mensagemSenha(e.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Enviar link';
  }
});
// Salvar a nova senha: confere se as duas são iguais e usa o
// token do link (uso único, válido por 1 hora).
$('#form-redefinir').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if ($('#redefinir-senha').value !== $('#redefinir-senha-2').value) {
    mensagemSenha('As duas senhas não são iguais. Confira e tente de novo.');
    return;
  }
  const btn = $('#btn-redefinir');
  btn.disabled = true; btn.textContent = 'Salvando…';
  try {
    const r = await enviar('POST', '/api/auth/redefinir-senha', {
      token: tokenRedefinicao,
      nova_senha: $('#redefinir-senha').value,
    });
    fecharSenha();
    aviso(r.mensagem || 'Senha redefinida. Faça login com a nova senha.');
    $('#entrar-senha').focus();
  } catch (e) {
    mensagemSenha(e.message);
    btn.disabled = false; btn.textContent = 'Salvar nova senha';
  }
});
// Chegou pelo link de recuperação? Já abre a janela de nova senha.
if (tokenRedefinicao) abrirSenha('redefinir');

// já está logado? nem mostra o formulário (exceto quando veio redefinir a senha)
if (!tokenRedefinicao) {
  api('/api/auth/eu').then(() => { location.href = 'index.html'; }).catch(() => {});
}
