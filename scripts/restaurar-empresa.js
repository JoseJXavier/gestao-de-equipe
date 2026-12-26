// Restauração de backup JSON pela linha de comando.
//
// ATENÇÃO: substitui os dados atuais da empresa pelos do arquivo.
// Faça um backup do estado atual antes (scripts/backup-empresa.js).
// O arquivo é conferido inteiro antes de apagar qualquer coisa, e a
// gravação é uma transação só: se algo falhar, nada muda.
//
// Uso: node scripts/restaurar-empresa.js <arquivo.json> <empresa_id> <usuario_admin_id> --confirmar RESTAURAR
//   usuario_admin_id = admin que continua com a conta/senha atuais.
// As credenciais do banco vêm do .env da raiz (carregado por backend/db.js).
const fs = require('fs');
const db = require('../backend/db');
const { restaurarEmpresa } = require('../backend/services/backup');

(async () => {
  const [arquivo, empresaId, usuarioAdminId] = process.argv.slice(2);
  const confirmado = process.argv.includes('--confirmar')
    && process.argv[process.argv.indexOf('--confirmar') + 1] === 'RESTAURAR';
  const idOk = (v) => Number.isInteger(Number(v)) && Number(v) > 0;
  if (!arquivo || !idOk(empresaId) || !idOk(usuarioAdminId) || !confirmado) {
    console.error('Uso: node scripts/restaurar-empresa.js <arquivo.json> <empresa_id> <usuario_admin_id> --confirmar RESTAURAR');
    process.exit(2);
  }
  const tamanho = fs.statSync(arquivo).size;
  if (tamanho > 50 * 1024 * 1024) throw new Error('Arquivo de backup grande demais (máximo 50 MB)');
  const backup = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const contagens = await restaurarEmpresa(Number(empresaId), backup, Number(usuarioAdminId));
  console.log('Restauração concluída:', contagens);
  await db.end();
})().catch(async (e) => {
  console.error('Falha na restauração (nada foi alterado se a transação falhou):', e.message);
  await db.end().catch(() => {});
  process.exit(1);
});
