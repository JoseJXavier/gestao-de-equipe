// Conexão com o banco de dados MySQL (um "pool": várias conexões reaproveitadas).
//
// As credenciais vêm do arquivo .env na raiz do projeto (nunca do código):
//   DB_HOST, DB_USER, DB_PASSWORD, DB_NAME
// O .env fica fora do Git (ver .gitignore) e o modelo dele é o .env.example.
//
// Segurança: todas as consultas do sistema usam parâmetros "?" — o valor
// nunca é colado direto no texto do SQL. É isso que impede SQL injection
// (alguém digitar um comando de banco dentro de um campo do formulário).
const path = require('path');
// Carrega o .env da raiz do projeto mesmo se o servidor for iniciado de
// outra pasta (o dotenv, por padrão, procuraria na pasta atual).
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const mysql = require('mysql2/promise');

if (!process.env.DB_HOST || !process.env.DB_USER || !process.env.DB_NAME) {
  // Não derruba aqui: os testes das regras puras importam módulos que, por
  // tabela, importam este arquivo sem ter banco configurado. Quem for usar
  // o banco de verdade recebe o erro de conexão logo na primeira consulta.
  console.warn('Aviso: DB_HOST, DB_USER e DB_NAME não estão definidos no .env — o banco não vai conectar.');
}

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  charset: 'utf8mb4', // acentos e emoji sem virar "?"
  waitForConnections: true, // se todas as conexões estiverem ocupadas, espera na fila
  connectionLimit: 10, // no máximo 10 consultas ao mesmo tempo
  queueLimit: 100, // fila com teto: sem isso, um pico encheria a memória esperando
  connectTimeout: 10000, // desiste de conectar em 10s em vez de travar para sempre
  // multipleStatements fica desligado (padrão): uma consulta por vez, para um
  // valor malicioso nunca conseguir emendar um segundo comando no SQL.
});

// Quem importa este arquivo recebe o pool e usa db.query(...) / db.getConnection().
module.exports = pool;
