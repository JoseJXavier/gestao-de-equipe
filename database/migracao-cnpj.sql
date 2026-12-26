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
-- Migração antiga: CNPJ da empresa
--
-- QUANDO FOI USADA: quando o cadastro de empresa passou a pedir CNPJ.
-- Para quem já tinha o banco criado (sem rodar o schema.sql, que
-- apaga tudo). Hoje quem faz isso é a migracao-pacote-completo.sql.
-- O QUE FAZ: adiciona a coluna cnpj e o índice único dela, só se
-- ainda não existirem. Não apaga dados; pode rodar de novo sem erro
-- (se já existir, só avisa e não muda nada).
-- PRÉ-REQUISITO: banco gestao_equipe já criado, com a tabela empresa.
--
-- Depois dela, o cadastro de empresa nova pela tela pede o CNPJ
-- (validado no servidor e único: duas empresas não dividem o mesmo).
-- Empresas que já existiam ficam com CNPJ vazio (NULL) até serem
-- atualizadas, ex. (troque pelo CNPJ real, formatado):
--   UPDATE empresa SET cnpj = '00.000.000/0001-00' WHERE id = 1;
-- O número acima é só o formato de exemplo, não um CNPJ válido.
--
-- COMO LER OS BLOCOS "SET @sql / PREPARE / EXECUTE": o MySQL não tem
-- "adicione só se não existir" direto, então o bloco pergunta ao
-- catálogo do MySQL (information_schema) se já existe, monta o texto
-- do comando certo e roda esse texto. Aspa simples dentro do texto é
-- escrita dobrada ('') para não fechar o texto antes da hora.
-- =====================================================================
USE gestao_equipe;

-- Passo 1: a coluna cnpj, se ainda não existir.
SET @tem_coluna = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa' AND COLUMN_NAME = 'cnpj'
);
SET @sql = IF(@tem_coluna = 0,
  'ALTER TABLE empresa ADD COLUMN cnpj VARCHAR(18) NULL',
  'SELECT ''Coluna empresa.cnpj já existe, nada a fazer'' AS aviso');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Passo 2: o índice único do CNPJ, se ainda não houver um. A procura
-- é por qualquer índice único na coluna cnpj, não só pelo nome
-- uq_empresa_cnpj: banco criado por schema antigo pode ter esse índice
-- com outro nome, e criar outro igual seria desperdício.
-- (Se falhar aqui, há duas empresas com o mesmo CNPJ preenchido:
-- corrija os dados e rode de novo.)
SET @tem_indice = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa'
    AND COLUMN_NAME = 'cnpj' AND NON_UNIQUE = 0
);
SET @sql = IF(@tem_indice = 0,
  'ALTER TABLE empresa ADD UNIQUE INDEX uq_empresa_cnpj (cnpj)',
  'SELECT ''Índice único do CNPJ já existe, nada a fazer'' AS aviso');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Conferência: lista as empresas e o CNPJ de cada uma (vazio = a
-- empresa é antiga e ainda não teve o CNPJ preenchido).
SELECT id, nome, cnpj FROM empresa ORDER BY id;
