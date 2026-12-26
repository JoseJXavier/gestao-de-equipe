// Backup JSON de uma empresa pela linha de comando (para agendar no
// cron/Agendador de Tarefas, por exemplo toda madrugada).
//
// Uso: node scripts/backup-empresa.js <empresa_id> [arquivo.json]
//
// ATENÇÃO: o arquivo contém hashes de senha dos usuários. Guarde em pasta
// privada, fora do Git. No Linux/macOS ele é criado só com leitura para o
// dono (permissão 600).
// As credenciais do banco vêm do .env da raiz (carregado por backend/db.js).
const fs = require('fs');
const db = require('../backend/db');
const { exportarEmpresa } = require('../backend/services/backup');

(async () => {
  const empresaId = Number(process.argv[2]);
  if (!Number.isInteger(empresaId) || empresaId <= 0) {
    console.error('Uso: node scripts/backup-empresa.js <empresa_id> [arquivo.json]');
    process.exit(2);
  }
  const arquivo = process.argv[3]
    || `backup-empresa-${empresaId}-${new Date().toISOString().slice(0, 10)}.json`;
  const backup = await exportarEmpresa(empresaId);
  // mode 0o600: só o dono lê/escreve (o arquivo tem hashes de senha).
  fs.writeFileSync(arquivo, JSON.stringify(backup, null, 2), { mode: 0o600 });
  console.log(`Backup salvo em ${arquivo} (${backup.dados.funcionarios.length} funcionários, ${backup.dados.setores.length} setores).`);
  await db.end();
})().catch(async (e) => {
  console.error('Falha no backup:', e.message);
  await db.end().catch(() => {});
  process.exit(1);
});
