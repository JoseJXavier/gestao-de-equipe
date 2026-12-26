// Teste de integração contra MySQL REAL, num banco descartável de teste.
//
// Uso (PowerShell):
//   $env:TEST_DB_NAME='gestao_equipe_test'; $env:DB_USER='root'; $env:DB_PASSWORD='...'
//   npm run test:mysql
//
// Uso (bash):
//   TEST_DB_NAME=gestao_equipe_test DB_USER=root DB_PASSWORD='...' npm run test:mysql
//
// Por segurança, ele se recusa a rodar se o nome do banco não contiver "test".
// O schema.sql é aplicado nesse banco de teste (apagando só ele).
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');

const bancoTeste = process.env.TEST_DB_NAME || process.env.DB_NAME || '';
// O nome entra no schema por substituição de texto, então só aceita letras,
// números e sublinhado — nada de nome estranho virando comando SQL.
if (!/^[A-Za-z0-9_]+$/.test(bancoTeste) || !/test/i.test(bancoTeste)) {
  console.error('Recusando rodar: defina TEST_DB_NAME com um banco descartável contendo "test" (ex.: gestao_equipe_test).');
  process.exit(2);
}
process.env.DB_NAME = bancoTeste;

(async () => {
  // 1) Aplica o schema no banco de teste e semeia uma empresa mínima:
  //    1 setor, 1 turno de 12h, cobertura diária com requisito de cargo,
  //    1 funcionário 12x36 e 1 feriado com empresa fechada.
  const mysql = require('mysql2/promise');
  const conexao = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    multipleStatements: true,
  });
  try {
    const schema = fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8')
      .replaceAll('gestao_equipe', bancoTeste);
    await conexao.query(schema);
    await conexao.changeUser({ database: bancoTeste });

    const [empresa] = await conexao.query(
      "INSERT INTO empresa (nome, cnpj) VALUES ('Empresa Teste', '11.222.333/0001-81')");
    const empresaId = empresa.insertId;
    const [admin] = await conexao.query(
      `INSERT INTO usuario (empresa_id, nome, email, senha_hash, papel)
       VALUES (?, 'Admin Teste', 'admin@teste.local', 'scrypt:x:y', 'admin')`, [empresaId]);
    const [setor] = await conexao.query(
      "INSERT INTO setor (empresa_id, nome) VALUES (?, 'Operacional')", [empresaId]);
    const [turno] = await conexao.query(
      "INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (?, 'Dia 12h', '07:00', '19:00')",
      [setor.insertId]);
    for (let dia = 0; dia <= 6; dia++) {
      const [cob] = await conexao.query(
        'INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES (?, ?, ?, 1, 1)',
        [setor.insertId, turno.insertId, dia]);
      await conexao.query(
        "INSERT INTO cobertura_requisito (cobertura_id, cargo, habilidade, qtd_minima) VALUES (?, 'Operador', '', 1)",
        [cob.insertId]);
    }
    const [func] = await conexao.query(
      `INSERT INTO funcionario
         (setor_id, nome, cargo, habilidades, regime, jornada_semanal, tipo_escala)
       VALUES (?, 'Plantão Teste', 'Operador', 'Operador', '12x36', 42, 'rotativa')`,
      [setor.insertId]);
    for (let dia = 0; dia <= 6; dia++) {
      await conexao.query(
        'INSERT INTO disponibilidade (funcionario_id, dia_semana, turno_id) VALUES (?, ?, ?)',
        [func.insertId, dia, turno.insertId]);
    }
    await conexao.query(
      "INSERT INTO feriado (empresa_id, data, nome, tipo, empresa_fechada) VALUES (?, '2027-01-13', 'Feriado teste', 'empresa', 1)",
      [empresaId]);
  } finally {
    await conexao.end();
  }

  // 2) Com os dados semeados, exercita o caminho real: gerar a escala
  //    (rascunho + motivos de folga), exportar o backup e restaurar por cima.
  const db = require('../backend/db');
  const { gerar } = require('../backend/services/gerador');
  const { exportarEmpresa, restaurarEmpresa } = require('../backend/services/backup');
  try {
    const [[setor]] = await db.query('SELECT id FROM setor LIMIT 1');
    const [[admin]] = await db.query("SELECT id, empresa_id FROM usuario WHERE email = 'admin@teste.local'");
    const resultado = await gerar({
      setor_id: setor.id, inicio: '2027-01-04', semanas: 2, usuario_id: admin.id,
    });
    assert.equal(resultado.publicacao.status, 'rascunho');
    assert.ok(resultado.resumo.every((r) => !r.ponto_de_atencao));
    const [[motivos]] = await db.query('SELECT COUNT(*) AS total FROM escala_motivo_folga');
    assert.ok(motivos.total > 0, 'motivos de folga gravados');

    const backup = await exportarEmpresa(admin.empresa_id);
    assert.equal(backup.dados.funcionarios.length, 1);
    assert.equal(backup.dados.funcionarios[0].regime, '12x36');
    const contagens = await restaurarEmpresa(admin.empresa_id, backup, admin.id);
    assert.equal(contagens.funcionarios, 1);
    const [[depois]] = await db.query('SELECT COUNT(*) AS total FROM funcionario');
    assert.equal(depois.total, 1);
    console.log('Integração MySQL OK: schema, geração 12x36, motivos, rascunho, backup e restauração.');
  } finally {
    await db.end();
  }
})().catch((e) => {
  console.error('Integração MySQL FALHOU:', e);
  process.exit(1);
});
