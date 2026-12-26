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
-- Migração antiga: afastamento com horário e motivo
--
-- QUANDO FOI USADA: quando afastamento deixou de ser só por dias
-- inteiros. Férias continuam por dias inteiros (horário vazio), mas
-- cirurgia às 14h, consulta e licença parcial são marcados com hora,
-- e aí só o turno que encosta no horário é afetado.
-- O QUE FAZ: adiciona hora_inicio, hora_fim e motivo à tabela
-- afastamento, só se ainda não existirem. Não apaga dados; pode rodar
-- de novo sem erro (se já existirem, só avisa). Hoje quem faz isso é
-- a migracao-pacote-completo.sql.
-- PRÉ-REQUISITO: banco gestao_equipe já criado, com a tabela
-- afastamento. Não rode o schema.sql para isso: ele apaga o banco.
--
-- COMO LER OS BLOCOS "SET @sql / PREPARE / EXECUTE": o MySQL não tem
-- "adicione a coluna só se ela não existir" direto, então cada bloco
-- pergunta ao catálogo do MySQL (information_schema) se a coluna já
-- existe, monta o texto do comando certo e roda esse texto. Aspa
-- simples dentro do texto é escrita dobrada ('').
-- =====================================================================
USE gestao_equipe;

-- Coluna da hora em que o afastamento começa (vazia = dia inteiro).
SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE afastamento ADD COLUMN hora_inicio TIME NULL',
    'SELECT ''Coluna afastamento.hora_inicio já existe'' AS aviso')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'afastamento' AND COLUMN_NAME = 'hora_inicio'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Coluna da hora em que o afastamento termina.
SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE afastamento ADD COLUMN hora_fim TIME NULL',
    'SELECT ''Coluna afastamento.hora_fim já existe'' AS aviso')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'afastamento' AND COLUMN_NAME = 'hora_fim'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Coluna do motivo do afastamento (texto livre, opcional).
SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE afastamento ADD COLUMN motivo VARCHAR(255) NULL',
    'SELECT ''Coluna afastamento.motivo já existe'' AS aviso')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'afastamento' AND COLUMN_NAME = 'motivo'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Conferência: os 10 afastamentos mais recentes, já com as colunas
-- novas (horário/motivo vazios nos registros antigos é o esperado).
SELECT id, funcionario_id, tipo, data_inicio, hora_inicio, data_fim, hora_fim, motivo
FROM afastamento ORDER BY data_inicio DESC LIMIT 10;
