// Conferência do arquivo de backup ANTES de restaurar.
//
// Restaurar apaga os dados atuais da empresa e grava os do arquivo. Se o
// arquivo estiver quebrado, adulterado ou for de outra versão, é muito
// melhor recusar aqui — com uma mensagem clara e sem tocar em nada — do
// que descobrir no meio da transação com um erro de banco incompreensível.
//
// Esta conferência é pura (não acessa o banco) e tem teste próprio em
// tests/seguranca.test.js. Ela verifica:
//   - estrutura e versão do arquivo;
//   - tipos e tamanhos de cada campo (texto, número, data, horário);
//   - valores permitidos (papel, regime, tipo de afastamento etc.);
//   - e-mails repetidos e formato do hash de senha;
//   - referências internas: tudo que aponta para um setor/funcionário/
//     turno precisa apontar para algo que existe dentro do próprio arquivo.
const { cnpjValido, formatarCnpj } = require('../cnpj');
const { dataValida } = require('./validacao');
const regras = require('../config/regras');
const { texto, idValido, inteiroEntre, erroUsuario } = require('../seguranca');

// Listas que um backup versão 1 pode trazer (na ordem em que são gravadas).
const LISTAS = ['usuarios', 'setores', 'turnos', 'cobertura', 'cobertura_requisitos',
  'funcionarios', 'disponibilidade', 'escala_fixa', 'escala', 'escala_motivos_folga',
  'publicacoes', 'publicacao_itens', 'trocas', 'afastamentos', 'substituicoes',
  'mudancas_horario', 'feriados', 'banco_horas_lancamentos'];

// Teto de registros: protege contra arquivo absurdo travando a restauração.
const MAX_REGISTROS = 1000000;

/** Erro de backup inválido, com mensagem pronta para mostrar à pessoa. */
function invalido(motivo) {
  return erroUsuario(`Arquivo de backup inválido: ${motivo}. Nada foi alterado.`);
}

/** Horário "HH:MM" ou "HH:MM:SS" válido? */
const horaValida = (h) => typeof h === 'string'
  && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(h);

/** Número finito dentro da faixa (aceita texto numérico do JSON)? */
function numeroEntre(valor, minimo, maximo) {
  const n = Number(valor);
  return Number.isFinite(n) && n >= minimo && n <= maximo ? n : null;
}

/**
 * Confere o backup inteiro. Se estiver bom, devolve os dados normalizados
 * (listas que faltam viram listas vazias). Se não, lança erroUsuario com o
 * motivo — quem chama só responde o erro, sem ter apagado nada.
 */
function validarBackup(backup) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
    throw invalido('o conteúdo não é um backup');
  }
  if (backup.versao !== 1) throw invalido('versão não suportada');
  if (!backup.empresa || typeof backup.empresa !== 'object') throw invalido('faltam os dados da empresa');
  if (!texto(backup.empresa.nome, 120)) throw invalido('nome da empresa vazio ou inválido');
  if (backup.empresa.cnpj != null && backup.empresa.cnpj !== ''
      && !cnpjValido(formatarCnpj(String(backup.empresa.cnpj)) || '')) {
    throw invalido('CNPJ da empresa inválido');
  }
  if (!backup.dados || typeof backup.dados !== 'object' || Array.isArray(backup.dados)) {
    throw invalido('faltam os dados');
  }

  const d = {};
  let total = 0;
  for (const nome of LISTAS) {
    const lista = backup.dados[nome] ?? [];
    if (!Array.isArray(lista)) throw invalido(`"${nome}" não é uma lista`);
    for (const item of lista) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw invalido(`item inválido em "${nome}"`);
      }
    }
    total += lista.length;
    d[nome] = lista;
  }
  if (total > MAX_REGISTROS) throw invalido('arquivo grande demais');

  // Ids presentes e sem repetição dentro de cada lista principal.
  const idsDe = (nome) => {
    const ids = new Set();
    for (const item of d[nome]) {
      const id = idValido(item.id);
      if (!id) throw invalido(`registro sem id válido em "${nome}"`);
      if (ids.has(id)) throw invalido(`id repetido em "${nome}"`);
      ids.add(id);
    }
    return ids;
  };
  const usuarios = idsDe('usuarios');
  const setores = idsDe('setores');
  const turnos = idsDe('turnos');
  const coberturas = idsDe('cobertura');
  const funcionarios = idsDe('funcionarios');
  const publicacoes = idsDe('publicacoes');

  // Referência precisa existir dentro do arquivo (ou ser nula, se opcional).
  const referencia = (valor, conjunto, onde, opcional = false) => {
    if (valor == null) {
      if (opcional) return;
      throw invalido(`referência vazia em ${onde}`);
    }
    if (!conjunto.has(idValido(valor))) throw invalido(`referência quebrada em ${onde}`);
  };
  const nomeOk = (valor, onde, maximo = 120) => {
    if (!texto(valor, maximo)) throw invalido(`nome vazio ou inválido em ${onde}`);
  };

  // Usuários: e-mail válido e único, papel conhecido, hash de senha no
  // formato que o sistema grava (nunca senha em texto puro).
  const emails = new Set();
  for (const u of d.usuarios) {
    nomeOk(u.nome, 'usuários');
    const email = texto(u.email, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalido('e-mail de usuário inválido');
    if (emails.has(email)) throw invalido('e-mail de usuário repetido');
    emails.add(email);
    if (!['admin', 'gestor'].includes(u.papel)) throw invalido('papel de usuário inválido');
    if (typeof u.senha_hash !== 'string' || !/^scrypt:[0-9a-f]+:[0-9a-f]+$/i.test(u.senha_hash)) {
      throw invalido('hash de senha de usuário em formato desconhecido');
    }
  }
  for (const s of d.setores) nomeOk(s.nome, 'setores');
  for (const t of d.turnos) {
    nomeOk(t.nome, 'turnos', 80);
    referencia(t.setor_id, setores, 'turnos');
    if (!horaValida(t.hora_inicio) || !horaValida(t.hora_fim) || t.hora_inicio === t.hora_fim) {
      throw invalido('horário de turno inválido');
    }
  }
  for (const f of d.funcionarios) {
    nomeOk(f.nome, 'funcionários');
    referencia(f.setor_id, setores, 'funcionários');
    if (f.cargo != null && typeof f.cargo !== 'string') throw invalido('cargo inválido');
    if (f.habilidades != null && typeof f.habilidades !== 'string') throw invalido('habilidades inválidas');
    if (f.regime != null && !Object.keys(regras.regimes).includes(f.regime)) throw invalido('regime inválido');
    if (!['fixa', 'rotativa'].includes(f.tipo_escala)) throw invalido('tipo de escala inválido');
    if (numeroEntre(f.jornada_semanal, 1, 60) === null) throw invalido('jornada semanal inválida');
    if (f.banco_horas_saldo_inicial != null
        && numeroEntre(f.banco_horas_saldo_inicial, -1000, 1000) === null) {
      throw invalido('saldo inicial do banco de horas inválido');
    }
  }
  for (const c of d.cobertura) {
    referencia(c.setor_id, setores, 'cobertura');
    referencia(c.turno_id, turnos, 'cobertura');
    if (inteiroEntre(c.dia_semana, 0, 6) === null) throw invalido('dia da semana inválido na cobertura');
    if (inteiroEntre(c.qtd_minima, 1, 999) === null) throw invalido('quantidade mínima inválida na cobertura');
    if (c.qtd_maxima != null && inteiroEntre(c.qtd_maxima, 1, 999) === null) {
      throw invalido('quantidade máxima inválida na cobertura');
    }
  }
  for (const r of d.cobertura_requisitos) {
    referencia(r.cobertura_id, coberturas, 'requisitos de cobertura');
    if ((r.cargo != null && typeof r.cargo !== 'string')
        || (r.habilidade != null && typeof r.habilidade !== 'string')) {
      throw invalido('cargo/habilidade de requisito inválido');
    }
    if (inteiroEntre(r.qtd_minima, 1, 999) === null) throw invalido('quantidade de requisito inválida');
  }
  for (const nome of ['disponibilidade', 'escala_fixa']) {
    for (const x of d[nome]) {
      referencia(x.funcionario_id, funcionarios, nome);
      referencia(x.turno_id, turnos, nome);
      if (inteiroEntre(x.dia_semana, 0, 6) === null) throw invalido(`dia da semana inválido em ${nome}`);
    }
  }
  for (const x of d.escala) {
    referencia(x.funcionario_id, funcionarios, 'escala');
    referencia(x.turno_id, turnos, 'escala', true);
    if (!dataValida(x.data)) throw invalido('data inválida na escala');
  }
  for (const x of d.escala_motivos_folga) {
    referencia(x.funcionario_id, funcionarios, 'motivos de folga');
    if (!dataValida(x.data) || !texto(x.codigo, 60)) throw invalido('motivo de folga inválido');
    if (x.detalhe != null && typeof x.detalhe !== 'string') throw invalido('detalhe de motivo de folga inválido');
  }
  for (const p of d.publicacoes) {
    referencia(p.setor_id, setores, 'publicações');
    referencia(p.criada_por, usuarios, 'publicações', true);
    referencia(p.publicada_por, usuarios, 'publicações', true);
    if (!dataValida(p.inicio) || !dataValida(p.fim)) throw invalido('período de publicação inválido');
    if (!['rascunho', 'publicada'].includes(p.status)) throw invalido('status de publicação inválido');
    if (inteiroEntre(p.versao, 1, 100000) === null) throw invalido('versão de publicação inválida');
    if (p.observacao != null && typeof p.observacao !== 'string') throw invalido('observação de publicação inválida');
  }
  for (const x of d.publicacao_itens) {
    referencia(x.publicacao_id, publicacoes, 'itens de publicação');
    referencia(x.funcionario_id, funcionarios, 'itens de publicação');
    referencia(x.turno_id, turnos, 'itens de publicação', true);
    if (!dataValida(x.data)) throw invalido('data inválida em item de publicação');
  }
  for (const t of d.trocas) {
    referencia(t.solicitante_id, funcionarios, 'trocas');
    referencia(t.substituto_id, funcionarios, 'trocas');
    if (!dataValida(t.data_solicitante) || !dataValida(t.data_substituto)) throw invalido('data inválida em troca');
    if (!['pendente', 'aprovada', 'recusada', 'cancelada'].includes(t.status)) throw invalido('status de troca inválido');
    if (!texto(t.motivo, 255)) throw invalido('troca sem motivo');
  }
  for (const a of d.afastamentos) {
    referencia(a.funcionario_id, funcionarios, 'afastamentos');
    if (!['ferias', 'falta', 'outro'].includes(a.tipo)) throw invalido('tipo de afastamento inválido');
    if (!dataValida(a.data_inicio) || !dataValida(a.data_fim) || a.data_fim < a.data_inicio) {
      throw invalido('período de afastamento inválido');
    }
    if (a.motivo != null && typeof a.motivo !== 'string') throw invalido('motivo de afastamento inválido');
    if ((a.hora_inicio && !horaValida(a.hora_inicio)) || (a.hora_fim && !horaValida(a.hora_fim))) {
      throw invalido('horário de afastamento inválido');
    }
  }
  for (const x of d.substituicoes) {
    referencia(x.ausente_id, funcionarios, 'substituições');
    referencia(x.substituto_id, funcionarios, 'substituições');
    if (!dataValida(x.data)) throw invalido('data inválida em substituição');
    if (x.motivo != null && typeof x.motivo !== 'string') throw invalido('motivo de substituição inválido');
  }
  for (const m of d.mudancas_horario) {
    referencia(m.funcionario_id, funcionarios, 'mudanças de horário');
    referencia(m.turno_novo_id, turnos, 'mudanças de horário');
    referencia(m.realocado_id, funcionarios, 'mudanças de horário', true);
  }
  for (const f of d.feriados) {
    if (!dataValida(f.data)) throw invalido('data de feriado inválida');
    nomeOk(f.nome, 'feriados');
    if (f.tipo != null && !['nacional', 'estadual', 'municipal', 'empresa'].includes(f.tipo)) {
      throw invalido('tipo de feriado inválido');
    }
  }
  for (const b of d.banco_horas_lancamentos) {
    referencia(b.funcionario_id, funcionarios, 'lançamentos do banco de horas');
    referencia(b.criado_por, usuarios, 'lançamentos do banco de horas', true);
    if (!dataValida(b.data)) throw invalido('data inválida em lançamento do banco de horas');
    if (numeroEntre(b.horas, -1000, 1000) === null || Number(b.horas) === 0) {
      throw invalido('horas inválidas em lançamento do banco de horas');
    }
    if (!['credito', 'debito', 'ajuste', 'feriado', 'hora_extra', 'folga_compensatoria'].includes(b.tipo)) {
      throw invalido('tipo de lançamento do banco de horas inválido');
    }
  }

  return d;
}

module.exports = { validarBackup, LISTAS };
