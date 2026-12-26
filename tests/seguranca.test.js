// Testes das proteções do backend (backend/seguranca.js), da conferência
// de CNPJ, das datas e da validação de backup.
//
// São testes puros: não precisam de MySQL nem de servidor no ar.
// Rode com: npm test
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  texto, textoOpcional, idValido, inteiroEntre, escaparLike,
  criarFreio, origemPermitida, erroUsuario, responderErro,
} = require('../backend/seguranca');
const { cnpjValido, formatarCnpj } = require('../backend/cnpj');
const { dataValida } = require('../backend/services/validacao');
const { validarBackup } = require('../backend/services/validarBackup');

test('texto: só aceita texto, corta no tamanho e tira espaços das pontas', () => {
  assert.equal(texto('  Ana  ', 120), 'Ana');
  assert.equal(texto('abcdef', 3), 'abc');
  // Tipo errado (objeto, número, lista) vira vazio em vez de quebrar a rota:
  assert.equal(texto({ nome: 'Ana' }), '');
  assert.equal(texto(123), '');
  assert.equal(texto(null), '');
  assert.equal(textoOpcional('   '), null);
  assert.equal(textoOpcional(' Operador '), 'Operador');
});

test('idValido e inteiroEntre: aceitam número e texto numérico, barram o resto', () => {
  assert.equal(idValido(12), 12);
  assert.equal(idValido('12'), 12);
  assert.equal(idValido(0), null);
  assert.equal(idValido(-1), null);
  assert.equal(idValido(1.5), null);
  assert.equal(idValido('1 OR 1=1'), null);
  assert.equal(idValido({}), null);
  assert.equal(inteiroEntre(0, 0, 6), 0);
  assert.equal(inteiroEntre('6', 0, 6), 6);
  assert.equal(inteiroEntre(7, 0, 6), null);
  assert.equal(inteiroEntre(2.5, 0, 6), null);
  assert.equal(inteiroEntre('segunda', 0, 6), null);
});

test('escaparLike: % e _ da busca viram letras comuns', () => {
  assert.equal(escaparLike('50%_ana\\'), '50\\%\\_ana\\\\');
  assert.equal(escaparLike('ana'), 'ana');
});

test('criarFreio: bloqueia depois do limite e libera com limpar()', () => {
  const freio = criarFreio({ maximo: 3, janelaMs: 60000 });
  assert.equal(freio.bloqueado('ip:ana@empresa.com'), false);
  freio.registrar('ip:ana@empresa.com');
  freio.registrar('ip:ana@empresa.com');
  assert.equal(freio.bloqueado('ip:ana@empresa.com'), false);
  freio.registrar('ip:ana@empresa.com');
  assert.equal(freio.bloqueado('ip:ana@empresa.com'), true);
  // Outra chave não é afetada:
  assert.equal(freio.bloqueado('ip:outra@empresa.com'), false);
  freio.limpar('ip:ana@empresa.com');
  assert.equal(freio.bloqueado('ip:ana@empresa.com'), false);
});

test('origemPermitida (CSRF): barra comando vindo de outro site', () => {
  const base = { method: 'POST', headers: { host: 'gestao.empresa.com' } };
  // Mesmo site: passa. Outro site: barra.
  assert.equal(origemPermitida({ ...base, headers: { ...base.headers, origin: 'https://gestao.empresa.com' } }), true);
  assert.equal(origemPermitida({ ...base, headers: { ...base.headers, origin: 'https://site-malicioso.com' } }), false);
  assert.equal(origemPermitida({ ...base, headers: { ...base.headers, 'sec-fetch-site': 'cross-site' } }), false);
  // Sem Origin (curl, testes): passa — não carrega cookie de vítima.
  assert.equal(origemPermitida(base), true);
  // Leitura (GET) nunca é barrada por aqui:
  assert.equal(origemPermitida({ method: 'GET', headers: { host: 'a.com', origin: 'https://b.com' } }), true);
});

test('responderErro: mostra erro de regra, esconde erro interno', () => {
  const respostas = [];
  const res = {
    status(codigo) { this.codigo = codigo; return this; },
    json(corpo) { respostas.push({ codigo: this.codigo, corpo }); return this; },
  };
  responderErro(res, erroUsuario('O setor não tem funcionários ativos'));
  assert.deepEqual(respostas[0], { codigo: 400, corpo: { erro: 'O setor não tem funcionários ativos' } });

  const erroBanco = new Error("Table 'gestao.usuario' doesn't exist");
  erroBanco.code = 'ER_NO_SUCH_TABLE';
  const logOriginal = console.error;
  console.error = () => {}; // o detalhe vai para o log; aqui só conferimos a resposta
  try { responderErro(res, erroBanco); } finally { console.error = logOriginal; }
  assert.equal(respostas[1].codigo, 500);
  assert.ok(!respostas[1].corpo.erro.includes('gestao.usuario'));
});

test('CNPJ: confere dígitos verificadores e formata', () => {
  assert.equal(formatarCnpj('11222333000181'), '11.222.333/0001-81');
  assert.equal(cnpjValido('11.222.333/0001-81'), true);
  assert.equal(cnpjValido('11.222.333/0001-82'), false); // dígito errado
  assert.equal(cnpjValido('00.000.000/0000-00'), false); // repetido
  assert.equal(cnpjValido('123'), false);
  assert.equal(formatarCnpj('123'), null);
});

test('dataValida: formato certo não basta, a data precisa existir', () => {
  assert.equal(dataValida('2026-12-21'), true);
  assert.equal(dataValida('2024-02-29'), true); // ano bissexto
  assert.equal(dataValida('2026-02-29'), false);
  assert.equal(dataValida('2026-02-30'), false);
  assert.equal(dataValida('2026-13-01'), false);
  assert.equal(dataValida('21/12/2026'), false);
  assert.equal(dataValida(20261221), false);
});

// Backup mínimo válido, montado à mão para testar a conferência.
function backupValido() {
  return {
    versao: 1,
    empresa: { id: 1, nome: 'Empresa Teste', cnpj: '11.222.333/0001-81' },
    dados: {
      usuarios: [{
        id: 1, nome: 'Admin', email: 'admin@teste.local',
        senha_hash: 'scrypt:abcd1234:ef567890', papel: 'admin', ativo: 1,
      }],
      setores: [{ id: 1, nome: 'Operacional' }],
      turnos: [{ id: 1, setor_id: 1, nome: 'Manhã', hora_inicio: '06:00:00', hora_fim: '14:00:00' }],
      funcionarios: [{
        id: 1, setor_id: 1, nome: 'Ana', cargo: 'Operadora', habilidades: null,
        regime: '5x2', jornada_semanal: 40, tipo_escala: 'rotativa', ativo: 1,
        banco_horas_saldo_inicial: 0,
      }],
      escala: [{ funcionario_id: 1, data: '2027-01-04', turno_id: 1 }],
    },
  };
}

test('validarBackup: aceita backup íntegro e completa listas que faltam', () => {
  const d = validarBackup(backupValido());
  assert.equal(d.funcionarios.length, 1);
  assert.deepEqual(d.trocas, []); // lista ausente vira lista vazia
});

test('validarBackup: recusa versão errada, referência quebrada e senha em texto puro', () => {
  const versaoErrada = backupValido();
  versaoErrada.versao = 2;
  assert.throws(() => validarBackup(versaoErrada), /versão não suportada/);

  const referenciaQuebrada = backupValido();
  referenciaQuebrada.dados.funcionarios[0].setor_id = 999;
  assert.throws(() => validarBackup(referenciaQuebrada), /referência quebrada/);

  const senhaPura = backupValido();
  senhaPura.dados.usuarios[0].senha_hash = 'minhasenha123';
  assert.throws(() => validarBackup(senhaPura), /hash de senha/);

  const emailRepetido = backupValido();
  emailRepetido.dados.usuarios.push({ ...emailRepetido.dados.usuarios[0], id: 2 });
  assert.throws(() => validarBackup(emailRepetido), /e-mail de usuário repetido/);

  const dataImpossivel = backupValido();
  dataImpossivel.dados.escala[0].data = '2027-02-30';
  assert.throws(() => validarBackup(dataImpossivel), /data inválida/);

  assert.throws(() => validarBackup(null), /não é um backup/);
  assert.throws(() => validarBackup({ versao: 1, empresa: { nome: 'X' }, dados: { setores: 'ops' } }),
    /não é uma lista/);
});
