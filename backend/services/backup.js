// Backup/restauração dos dados de UMA empresa em JSON.
//
// O arquivo contém hashes de senha dos usuários (nunca senhas em texto
// puro): guarde como documento sigiloso, fora do Git e de pastas públicas.
// Sessões e tokens de redefinição NÃO entram (restaurar não ressuscita
// login de ninguém). A auditoria também não entra e não é apagada na
// restauração: o histórico de quem fez o quê sobrevive ao restore.
//
// Exportar e restaurar só mexem na empresa indicada — todas as consultas
// filtram por ela, então backup de uma empresa nunca vaza nem apaga outra.
const db = require('../db');
const { validarBackup, LISTAS } = require('./validarBackup');
const { erroUsuario } = require('../seguranca');

/** Atalho: roda a consulta e devolve só as linhas. */
const linhas = async (sql, params = []) => (await db.query(sql, params))[0];

/**
 * Monta o objeto de backup da empresa (versão 1): empresa + todas as
 * listas de dados dela, já filtradas pelo empresa_id.
 */
async function exportarEmpresa(empresaId) {
  const [[empresa]] = await db.query('SELECT id, nome, cnpj FROM empresa WHERE id = ?', [empresaId]);
  if (!empresa) throw erroUsuario('Empresa não encontrada', 404);
  // Trecho reutilizado para filtrar tabelas que só chegam à empresa
  // através do funcionário (disponibilidade, escala, afastamentos...).
  // %COL% é trocado pelo nome da coluna — sempre fixo no código, nunca
  // vem de quem chamou, então não abre brecha de SQL injection.
  const escopoFuncionario = `JOIN funcionario f ON f.id = %COL% JOIN setor s ON s.id = f.setor_id WHERE s.empresa_id = ?`;
  const dados = {
    usuarios: await linhas(
      'SELECT id, nome, email, senha_hash, papel, ativo FROM usuario WHERE empresa_id = ? ORDER BY id', [empresaId]),
    setores: await linhas('SELECT id, nome FROM setor WHERE empresa_id = ? ORDER BY id', [empresaId]),
    turnos: await linhas(
      `SELECT t.id, t.setor_id, t.nome, TIME_FORMAT(t.hora_inicio,'%H:%i:%s') AS hora_inicio,
              TIME_FORMAT(t.hora_fim,'%H:%i:%s') AS hora_fim
       FROM turno t JOIN setor s ON s.id = t.setor_id WHERE s.empresa_id = ? ORDER BY t.id`, [empresaId]),
    cobertura: await linhas(
      `SELECT c.id, c.setor_id, c.turno_id, c.dia_semana, c.qtd_minima, c.qtd_maxima
       FROM cobertura c JOIN setor s ON s.id = c.setor_id WHERE s.empresa_id = ? ORDER BY c.id`, [empresaId]),
    cobertura_requisitos: await linhas(
      `SELECT r.id, r.cobertura_id, r.cargo, r.habilidade, r.qtd_minima
       FROM cobertura_requisito r
       JOIN cobertura c ON c.id = r.cobertura_id JOIN setor s ON s.id = c.setor_id
       WHERE s.empresa_id = ? ORDER BY r.id`, [empresaId]),
    funcionarios: await linhas(
      `SELECT f.id, f.setor_id, f.nome, f.cargo, f.habilidades, f.regime, f.jornada_semanal,
              f.tipo_escala, f.ativo, f.banco_horas_saldo_inicial
       FROM funcionario f JOIN setor s ON s.id = f.setor_id WHERE s.empresa_id = ? ORDER BY f.id`, [empresaId]),
    disponibilidade: await linhas(
      `SELECT x.funcionario_id, x.dia_semana, x.turno_id FROM disponibilidade x
       ${escopoFuncionario.replace('%COL%', 'x.funcionario_id')} ORDER BY x.funcionario_id, x.dia_semana`, [empresaId]),
    escala_fixa: await linhas(
      `SELECT x.funcionario_id, x.dia_semana, x.turno_id FROM escala_fixa x
       ${escopoFuncionario.replace('%COL%', 'x.funcionario_id')} ORDER BY x.funcionario_id, x.dia_semana`, [empresaId]),
    escala: await linhas(
      `SELECT e.funcionario_id, DATE_FORMAT(e.data,'%Y-%m-%d') AS data, e.turno_id FROM escala e
       ${escopoFuncionario.replace('%COL%', 'e.funcionario_id')} ORDER BY e.data, e.funcionario_id`, [empresaId]),
    escala_motivos_folga: await linhas(
      `SELECT m.funcionario_id, DATE_FORMAT(m.data,'%Y-%m-%d') AS data, m.codigo, m.detalhe
       FROM escala_motivo_folga m
       ${escopoFuncionario.replace('%COL%', 'm.funcionario_id')} ORDER BY m.data, m.funcionario_id`, [empresaId]),
    publicacoes: await linhas(
      `SELECT id, setor_id, DATE_FORMAT(inicio,'%Y-%m-%d') AS inicio, DATE_FORMAT(fim,'%Y-%m-%d') AS fim,
              status, versao, observacao, criada_por, publicada_por,
              DATE_FORMAT(publicada_em,'%Y-%m-%d %H:%i:%s') AS publicada_em
       FROM escala_publicacao WHERE empresa_id = ? ORDER BY id`, [empresaId]),
    publicacao_itens: await linhas(
      `SELECT i.publicacao_id, i.funcionario_id, DATE_FORMAT(i.data,'%Y-%m-%d') AS data, i.turno_id, i.origem
       FROM escala_publicada_item i JOIN escala_publicacao p ON p.id = i.publicacao_id
       WHERE p.empresa_id = ? ORDER BY i.publicacao_id, i.data, i.funcionario_id`, [empresaId]),
    trocas: await linhas(
      `SELECT t.id, t.solicitante_id, t.substituto_id,
              DATE_FORMAT(t.data_solicitante,'%Y-%m-%d') AS data_solicitante,
              DATE_FORMAT(t.data_substituto,'%Y-%m-%d') AS data_substituto,
              t.motivo, t.status
       FROM troca t JOIN funcionario f ON f.id = t.solicitante_id JOIN setor s ON s.id = f.setor_id
       WHERE s.empresa_id = ? ORDER BY t.id`, [empresaId]),
    afastamentos: await linhas(
      `SELECT a.id, a.funcionario_id, a.tipo, DATE_FORMAT(a.data_inicio,'%Y-%m-%d') AS data_inicio,
              DATE_FORMAT(a.data_fim,'%Y-%m-%d') AS data_fim,
              TIME_FORMAT(a.hora_inicio,'%H:%i:%s') AS hora_inicio,
              TIME_FORMAT(a.hora_fim,'%H:%i:%s') AS hora_fim, a.motivo
       FROM afastamento a ${escopoFuncionario.replace('%COL%', 'a.funcionario_id')} ORDER BY a.id`, [empresaId]),
    substituicoes: await linhas(
      `SELECT x.id, x.ausente_id, x.substituto_id, DATE_FORMAT(x.data,'%Y-%m-%d') AS data, x.motivo
       FROM substituicao x JOIN funcionario f ON f.id = x.ausente_id JOIN setor s ON s.id = f.setor_id
       WHERE s.empresa_id = ? ORDER BY x.id`, [empresaId]),
    mudancas_horario: await linhas(
      `SELECT m.id, m.funcionario_id, m.turno_novo_id, m.realocado_id FROM mudanca_horario m
       ${escopoFuncionario.replace('%COL%', 'm.funcionario_id')} ORDER BY m.id`, [empresaId]),
    feriados: await linhas(
      `SELECT id, DATE_FORMAT(data,'%Y-%m-%d') AS data, nome, tipo, empresa_fechada
       FROM feriado WHERE empresa_id = ? ORDER BY data`, [empresaId]),
    banco_horas_lancamentos: await linhas(
      `SELECT b.id, b.funcionario_id, DATE_FORMAT(b.data,'%Y-%m-%d') AS data, b.horas, b.tipo, b.motivo, b.criado_por
       FROM banco_horas_lancamento b
       ${escopoFuncionario.replace('%COL%', 'b.funcionario_id')} ORDER BY b.id`, [empresaId]),
  };
  return {
    versao: 1,
    gerado_em: new Date().toISOString(),
    empresa,
    dados,
  };
}

/**
 * Restaura o backup POR CIMA da empresa indicada, substituindo os dados
 * dela. Passos, todos numa transação (ou tudo, ou nada):
 *   1. confere o arquivo inteiro (validarBackup) antes de apagar qualquer
 *      coisa — arquivo quebrado é recusado com os dados atuais intactos;
 *   2. apaga os dados atuais da empresa (menos a auditoria);
 *   3. grava os dados do arquivo, traduzindo os ids antigos para os novos;
 *   4. mantém a conta de quem está restaurando (mesmo e-mail = mesma
 *      pessoa), para o admin não se trancar para fora com senha antiga.
 * Devolve a contagem de registros restaurados por lista.
 */
async function restaurarEmpresa(empresaId, backup, usuarioAtualId) {
  const d = validarBackup(backup);
  const listas = LISTAS;

  const conn = await db.getConnection();
  const q = (sql, params = []) => conn.query(sql, params);
  try {
    await conn.beginTransaction();
    const [[atual]] = await q(
      'SELECT id, email FROM usuario WHERE id = ? AND empresa_id = ? AND ativo = TRUE FOR UPDATE',
      [usuarioAtualId, empresaId]);
    if (!atual) throw erroUsuario('Usuário administrador atual não encontrado', 404);

    // Apaga os dados atuais da empresa (a auditoria é preservada de propósito).
    const apagarPorFuncionario = async (tabela, coluna) => q(
      `DELETE x FROM ${tabela} x JOIN funcionario f ON f.id = x.${coluna}
       JOIN setor s ON s.id = f.setor_id WHERE s.empresa_id = ?`, [empresaId]);
    await q(`DELETE i FROM escala_publicada_item i JOIN escala_publicacao p ON p.id = i.publicacao_id
             WHERE p.empresa_id = ?`, [empresaId]);
    await q('DELETE FROM escala_publicacao WHERE empresa_id = ?', [empresaId]);
    await apagarPorFuncionario('escala_motivo_folga', 'funcionario_id');
    await apagarPorFuncionario('escala', 'funcionario_id');
    await apagarPorFuncionario('substituicao', 'ausente_id');
    await apagarPorFuncionario('troca', 'solicitante_id');
    await apagarPorFuncionario('afastamento', 'funcionario_id');
    await apagarPorFuncionario('banco_horas_lancamento', 'funcionario_id');
    await apagarPorFuncionario('mudanca_horario', 'funcionario_id');
    await apagarPorFuncionario('disponibilidade', 'funcionario_id');
    await apagarPorFuncionario('escala_fixa', 'funcionario_id');
    await q(`DELETE r FROM cobertura_requisito r JOIN cobertura c ON c.id = r.cobertura_id
             JOIN setor s ON s.id = c.setor_id WHERE s.empresa_id = ?`, [empresaId]);
    await q('DELETE c FROM cobertura c JOIN setor s ON s.id = c.setor_id WHERE s.empresa_id = ?', [empresaId]);
    await q('DELETE t FROM turno t JOIN setor s ON s.id = t.setor_id WHERE s.empresa_id = ?', [empresaId]);
    await q('DELETE f FROM funcionario f JOIN setor s ON s.id = f.setor_id WHERE s.empresa_id = ?', [empresaId]);
    await q('DELETE FROM feriado WHERE empresa_id = ?', [empresaId]);
    await q('DELETE FROM setor WHERE empresa_id = ?', [empresaId]);
    await q(`DELETE r FROM redefinicao_senha r JOIN usuario u ON u.id = r.usuario_id
             WHERE u.empresa_id = ? AND u.id <> ?`, [empresaId, atual.id]);
    await q(`DELETE se FROM sessao se JOIN usuario u ON u.id = se.usuario_id
             WHERE u.empresa_id = ? AND u.id <> ?`, [empresaId, atual.id]);
    await q('DELETE FROM usuario WHERE empresa_id = ? AND id <> ?', [empresaId, atual.id]);
    await q('UPDATE empresa SET nome = ?, cnpj = ? WHERE id = ?',
      [String(backup.empresa.nome).trim().slice(0, 120), backup.empresa.cnpj || null, empresaId]);

    // Mapas id-antigo -> id-novo: o arquivo traz os ids de quando foi
    // gerado, mas no banco os registros ganham ids novos; as referências
    // entre eles são traduzidas por estes mapas.
    const mapa = () => new Map();
    const usuarios = mapa(), setores = mapa(), turnos = mapa(), funcionarios = mapa(),
      coberturas = mapa(), publicacoes = mapa();
    /** Insere uma linha e devolve o id novo que o banco gerou. */
    const inserir = async (sql, params) => (await q(sql, params))[0].insertId;

    // Daqui em diante: grava lista por lista, na ordem das dependências
    // (setor antes de turno/funcionário, funcionário antes de escala...).

    for (const u of d.usuarios) {
      if (String(u.email).toLowerCase() === String(atual.email).toLowerCase()) {
        // Mantém a conta/senha de quem está restaurando para não trancar o admin fora.
        await q('UPDATE usuario SET nome = ?, papel = ?, ativo = TRUE WHERE id = ?',
          [u.nome, 'admin', atual.id]);
        usuarios.set(u.id, atual.id);
      } else {
        usuarios.set(u.id, await inserir(
          'INSERT INTO usuario (empresa_id, nome, email, senha_hash, papel, ativo) VALUES (?, ?, ?, ?, ?, ?)',
          [empresaId, u.nome, u.email, u.senha_hash, u.papel === 'admin' ? 'admin' : 'gestor', u.ativo ? 1 : 0]));
      }
    }
    if (![...usuarios.values()].includes(atual.id)) {
      await q("UPDATE usuario SET papel = 'admin', ativo = TRUE WHERE id = ?", [atual.id]);
    }
    for (const s of d.setores) {
      setores.set(s.id, await inserir('INSERT INTO setor (empresa_id, nome) VALUES (?, ?)', [empresaId, s.nome]));
    }
    for (const t of d.turnos) {
      turnos.set(t.id, await inserir(
        'INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (?, ?, ?, ?)',
        [setores.get(t.setor_id), t.nome, t.hora_inicio, t.hora_fim]));
    }
    for (const f of d.funcionarios) {
      funcionarios.set(f.id, await inserir(
        `INSERT INTO funcionario
           (setor_id, nome, cargo, habilidades, regime, jornada_semanal, tipo_escala, ativo, banco_horas_saldo_inicial)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [setores.get(f.setor_id), f.nome, f.cargo || null, f.habilidades || null,
          f.regime || '5x2', f.jornada_semanal, f.tipo_escala, f.ativo ? 1 : 0,
          Number(f.banco_horas_saldo_inicial || 0)]));
    }
    for (const c of d.cobertura) {
      coberturas.set(c.id, await inserir(
        'INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES (?, ?, ?, ?, ?)',
        [setores.get(c.setor_id), turnos.get(c.turno_id), c.dia_semana, c.qtd_minima, c.qtd_maxima ?? null]));
    }
    for (const r of d.cobertura_requisitos) {
      await q('INSERT INTO cobertura_requisito (cobertura_id, cargo, habilidade, qtd_minima) VALUES (?, ?, ?, ?)',
        [coberturas.get(r.cobertura_id), r.cargo || '', r.habilidade || '', r.qtd_minima]);
    }
    for (const x of d.disponibilidade) {
      await q('INSERT INTO disponibilidade (funcionario_id, dia_semana, turno_id) VALUES (?, ?, ?)',
        [funcionarios.get(x.funcionario_id), x.dia_semana, turnos.get(x.turno_id)]);
    }
    for (const x of d.escala_fixa) {
      await q('INSERT INTO escala_fixa (funcionario_id, dia_semana, turno_id) VALUES (?, ?, ?)',
        [funcionarios.get(x.funcionario_id), x.dia_semana, turnos.get(x.turno_id)]);
    }
    for (const x of d.escala) {
      await q('INSERT INTO escala (funcionario_id, data, turno_id) VALUES (?, ?, ?)',
        [funcionarios.get(x.funcionario_id), x.data, x.turno_id ? turnos.get(x.turno_id) : null]);
    }
    for (const x of d.escala_motivos_folga) {
      await q('INSERT INTO escala_motivo_folga (funcionario_id, data, codigo, detalhe) VALUES (?, ?, ?, ?)',
        [funcionarios.get(x.funcionario_id), x.data, x.codigo, x.detalhe]);
    }
    for (const p of d.publicacoes) {
      publicacoes.set(p.id, await inserir(
        `INSERT INTO escala_publicacao
           (empresa_id, setor_id, inicio, fim, status, versao, observacao, criada_por, publicada_por, publicada_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [empresaId, setores.get(p.setor_id), p.inicio, p.fim, p.status, p.versao,
          p.observacao || null, usuarios.get(p.criada_por) || null,
          usuarios.get(p.publicada_por) || null, p.publicada_em || null]));
    }
    for (const x of d.publicacao_itens) {
      await q('INSERT INTO escala_publicada_item (publicacao_id, funcionario_id, data, turno_id, origem) VALUES (?, ?, ?, ?, ?)',
        [publicacoes.get(x.publicacao_id), funcionarios.get(x.funcionario_id), x.data,
          x.turno_id ? turnos.get(x.turno_id) : null, x.origem || 'base']);
    }
    for (const t of d.trocas) {
      await q(`INSERT INTO troca (solicitante_id, substituto_id, data_solicitante, data_substituto, motivo, status)
               VALUES (?, ?, ?, ?, ?, ?)`,
        [funcionarios.get(t.solicitante_id), funcionarios.get(t.substituto_id),
          t.data_solicitante, t.data_substituto, t.motivo, t.status]);
    }
    for (const a of d.afastamentos) {
      await q(`INSERT INTO afastamento
                 (funcionario_id, tipo, data_inicio, data_fim, hora_inicio, hora_fim, motivo)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [funcionarios.get(a.funcionario_id), a.tipo, a.data_inicio, a.data_fim,
          a.hora_inicio || null, a.hora_fim || null, a.motivo || null]);
    }
    for (const x of d.substituicoes) {
      await q('INSERT INTO substituicao (ausente_id, substituto_id, data, motivo) VALUES (?, ?, ?, ?)',
        [funcionarios.get(x.ausente_id), funcionarios.get(x.substituto_id), x.data, x.motivo || null]);
    }
    for (const m of d.mudancas_horario) {
      await q('INSERT INTO mudanca_horario (funcionario_id, turno_novo_id, realocado_id) VALUES (?, ?, ?)',
        [funcionarios.get(m.funcionario_id), turnos.get(m.turno_novo_id),
          m.realocado_id ? funcionarios.get(m.realocado_id) : null]);
    }
    for (const f of d.feriados) {
      await q('INSERT INTO feriado (empresa_id, data, nome, tipo, empresa_fechada) VALUES (?, ?, ?, ?, ?)',
        [empresaId, f.data, f.nome, f.tipo || 'empresa', f.empresa_fechada ? 1 : 0]);
    }
    for (const b of d.banco_horas_lancamentos) {
      await q(`INSERT INTO banco_horas_lancamento (funcionario_id, data, horas, tipo, motivo, criado_por)
               VALUES (?, ?, ?, ?, ?, ?)`,
        [funcionarios.get(b.funcionario_id), b.data, b.horas, b.tipo, b.motivo || null,
          usuarios.get(b.criado_por) || null]);
    }

    await conn.commit();
    return Object.fromEntries(listas.map((nome) => [nome, d[nome].length]));
  } catch (e) {
    await conn.rollback();
    if (e.code === 'ER_DUP_ENTRY') {
      throw erroUsuario('Restauração cancelada: o backup contém e-mail ou CNPJ que já existe em outra empresa. Nada foi alterado.', 409);
    }
    throw e;
  } finally {
    conn.release();
  }
}

module.exports = { exportarEmpresa, restaurarEmpresa };
