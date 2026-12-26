-- =====================================================================
-- *** ARQUIVO HISTÓRICO - NÃO É PARA RODAR HOJE ***
-- Ele ficou no projeto para mostrar a evolução do banco, mas tudo o
-- que ele faz já está incluído na migracao-pacote-completo.sql.
-- Banco antigo para atualizar hoje: rode SÓ a migracao-pacote-completo.sql.
-- Banco novo: rode o schema.sql (que já cria tudo atualizado).
-- Rodar este arquivo sozinho num banco antigo deixa o banco pela
-- metade (sem as tabelas novas), e o sistema atual pode dar erro.
-- =====================================================================
--
-- Migração antiga: login e empresas separadas
--
-- QUANDO FOI USADA: quando o sistema ganhou tela de login. Para quem
-- já tinha o banco criado (sem rodar o schema.sql, que apaga tudo).
-- O QUE FAZ: só CRIA as tabelas de usuário e sessão, se não existirem.
-- Nenhum dado existente é apagado. Pode rodar de novo sem erro, mas
-- hoje quem faz isso (e o resto) é a migracao-pacote-completo.sql.
-- PRÉ-REQUISITO: banco gestao_equipe já criado, com a tabela empresa.
--
-- DEPOIS DELA (na época):
--   1. Abrir o sistema e criar a conta na tela de login
--      (isso cria uma empresa nova, vazia, ligada ao usuário).
--   2. Se os setores/funcionários já estavam numa empresa antiga
--      (ex.: a "Empresa Exemplo" dos dados de exemplo, id 1), ligar o
--      usuário a ela trocando o e-mail abaixo e rodando a linha:
--
--      UPDATE usuario SET empresa_id = 1 WHERE email = 'seu@email.com';
--
--      Confira o id da empresa antes (SELECT * FROM empresa;): ligar
--      na empresa errada faz o usuário enxergar os dados de outra.
--   3. Opcional: apagar a empresa vazia criada no passo 1, só depois
--      de conferir que nada (usuário, setor, feriado) aponta para ela;
--      se algo apontar, o banco bloqueia a exclusão, e é para bloquear.
-- =====================================================================
USE gestao_equipe;

-- Quem entra no sistema. Cada usuário pertence a UMA empresa e só
-- enxerga os dados dela. A senha fica como hash scrypt com salt
-- (nunca em texto puro). E-mail é o login, único no sistema todo.
CREATE TABLE IF NOT EXISTS usuario (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  nome VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  senha_hash VARCHAR(255) NOT NULL,
  papel ENUM('admin','gestor') NOT NULL DEFAULT 'gestor',
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (empresa_id) REFERENCES empresa(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sessões de login. No banco fica só o HASH do token do cookie:
-- vazar esta tabela não entrega acesso a ninguém.
CREATE TABLE IF NOT EXISTS sessao (
  token_hash CHAR(64) PRIMARY KEY,
  usuario_id INT NOT NULL,
  criada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expira_em DATETIME NOT NULL,
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
