-- =====================================================================
-- Migração: PACOTE COMPLETO (operação + regras reais + segurança)
--
-- QUANDO RODAR: uma vez, num banco gestao_equipe ANTIGO, que já está
-- em uso mas foi criado antes destas funcionalidades. É a ÚNICA
-- migração que precisa rodar hoje: ela inclui tudo o que as migrações
-- antigas (login, CNPJ, afastamento com horário) faziam.
-- Banco novo não precisa dela: o schema.sql já cria tudo atualizado.
--
-- O QUE FAZ: adiciona colunas e tabelas que faltam, sem apagar dados.
-- Pode rodar de novo sem erro: o que já existe é pulado com um aviso.
-- NÃO rode o schema.sql para atualizar: ele apaga o banco inteiro.
--
-- PRÉ-REQUISITOS: o banco gestao_equipe já existe com as tabelas
-- básicas (empresa, setor, turno, funcionario, afastamento...).
-- Num banco vazio/sem essas tabelas, este arquivo dá erro: nesse caso
-- o certo é o schema.sql. Mesmo sem apagar nada, faça backup antes:
-- migração é o tipo de coisa que a gente só percebe que precisava de
-- backup depois que dá errado.
--
-- EFEITOS NOS DADOS QUE JÁ EXISTEM:
-- - todo funcionário antigo entra como regime '5x2' e saldo inicial de
--   banco de horas 0 (revise depois quem é 6x1/12x36);
-- - habilidades e CNPJ antigos ficam vazios até serem preenchidos;
-- - as tabelas novas nascem vazias.
--
-- O que entra:
-- - funcionário: regime (5x2/6x1/12x36/personalizado), habilidades e
--   saldo inicial do banco de horas;
-- - cobertura por cargo/habilidade, feriados, motivo registrado da folga;
-- - publicação versionada da escala (rascunho/publicada com snapshot);
-- - banco de horas (lançamentos), redefinição de senha e auditoria;
-- - também garante login (usuario/sessao), CNPJ e afastamento com
--   horário/motivo, caso as migrações anteriores não tenham rodado.
--
-- COMO LER OS BLOCOS "SET @sql / PREPARE / EXECUTE" DESTE ARQUIVO:
-- O MySQL não tem um "adicione a coluna só se ela não existir" direto,
-- então cada bloco faz em três passos: (1) pergunta ao catálogo do
-- MySQL (information_schema) se a coluna já existe; (2) monta o texto
-- do comando certo (adicionar a coluna, ou só mostrar um aviso);
-- (3) PREPARE/EXECUTE roda esse texto e DEALLOCATE limpa. Dentro do
-- texto do comando, uma aspa simples é escrita dobrada ('') para não
-- fechar o texto antes da hora: é por isso que o ENUM aparece como
-- ENUM(''5x2'',...) aqui dentro, e vira ENUM('5x2',...) ao rodar.
-- =====================================================================
USE gestao_equipe;

-- Login e empresas separadas, se o banco antigo ainda não tiver.
-- IF NOT EXISTS: se a tabela já existe, ela é mantida como está
-- (este comando não corrige uma tabela antiga com colunas faltando).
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



-- Coluna do CNPJ da empresa, se ainda não existir.
SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE empresa ADD COLUMN cnpj VARCHAR(18) NULL',
    'SELECT ''Coluna empresa.cnpj já existe'' AS aviso')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa' AND COLUMN_NAME = 'cnpj'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Habilidades do funcionário (separadas por vírgula), se não existir.
SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE funcionario ADD COLUMN habilidades VARCHAR(500) NULL',
    'SELECT ''Coluna funcionario.habilidades já existe'' AS aviso')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'funcionario' AND COLUMN_NAME = 'habilidades'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Regime de trabalho do funcionário. Quem já existe entra como 5x2.
-- Repare nas aspas dobradas dentro do texto (ver explicação no topo).
SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE funcionario ADD COLUMN regime ENUM(''5x2'',''6x1'',''12x36'',''personalizado'') NOT NULL DEFAULT ''5x2''',
    'SELECT ''Coluna funcionario.regime já existe'' AS aviso')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'funcionario' AND COLUMN_NAME = 'regime'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Saldo inicial do banco de horas (o que já existia antes do sistema).
SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE funcionario ADD COLUMN banco_horas_saldo_inicial DECIMAL(8,2) NOT NULL DEFAULT 0',
    'SELECT ''Coluna funcionario.banco_horas_saldo_inicial já existe'' AS aviso')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'funcionario' AND COLUMN_NAME = 'banco_horas_saldo_inicial'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Afastamento com horário (cirurgia 14h-18h) e motivo: três colunas.
-- Vazias = afastamento de dias inteiros, como férias.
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

-- Índice único do CNPJ (duas empresas não dividem o mesmo CNPJ), se
-- ainda não houver um. A procura é por qualquer índice único na coluna
-- cnpj, não só pelo nome: banco criado por schema antigo pode ter esse
-- índice com outro nome, e criar outro igual seria desperdício.
-- Se este passo falhar, há duas empresas com o mesmo CNPJ preenchido:
-- corrija os dados e rode o arquivo de novo.
SET @sql = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE empresa ADD UNIQUE INDEX uq_empresa_cnpj (cnpj)',
    'SELECT ''Índice único do CNPJ já existe'' AS aviso')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa'
    AND COLUMN_NAME = 'cnpj' AND NON_UNIQUE = 0
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Requisito de cargo/habilidade dentro de uma cobertura.
-- Ex.: turno Manhã seg-sex precisa de 5 pessoas no total e pelo menos
-- 1 do cargo Eletricista / com habilidade Empilhadeira.
CREATE TABLE IF NOT EXISTS cobertura_requisito (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cobertura_id INT NOT NULL,
  cargo VARCHAR(80) NOT NULL DEFAULT '',
  habilidade VARCHAR(80) NOT NULL DEFAULT '',
  qtd_minima INT NOT NULL DEFAULT 1,
  UNIQUE (cobertura_id, cargo, habilidade),
  FOREIGN KEY (cobertura_id) REFERENCES cobertura(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Feriados da empresa. empresa_fechada = ninguém é escalado e a meta da
-- semana é reduzida; empresa aberta = trabalha normal e as horas do
-- feriado aparecem separadas no resumo/banco de horas.
CREATE TABLE IF NOT EXISTS feriado (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  data DATE NOT NULL,
  nome VARCHAR(120) NOT NULL,
  tipo ENUM('nacional','estadual','municipal','empresa') NOT NULL DEFAULT 'empresa',
  empresa_fechada BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (empresa_id, data),
  FOREIGN KEY (empresa_id) REFERENCES empresa(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Motivo registrado de cada folga gerada (a tela explica sem adivinhar).
CREATE TABLE IF NOT EXISTS escala_motivo_folga (
  funcionario_id INT NOT NULL,
  data DATE NOT NULL,
  codigo VARCHAR(50) NOT NULL,
  detalhe VARCHAR(500) NOT NULL,
  gerado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (funcionario_id, data),
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Publicação versionada da escala: gerar cria rascunho; publicar guarda
-- um snapshot imutável da escala efetiva daquele período.
CREATE TABLE IF NOT EXISTS escala_publicacao (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  setor_id INT NOT NULL,
  inicio DATE NOT NULL,
  fim DATE NOT NULL,
  status ENUM('rascunho','publicada','arquivada') NOT NULL DEFAULT 'rascunho',
  versao INT NOT NULL,
  observacao VARCHAR(255) NULL,
  criada_por INT NULL,
  publicada_por INT NULL,
  criada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  publicada_em DATETIME NULL,
  UNIQUE (setor_id, inicio, fim, versao),
  FOREIGN KEY (empresa_id) REFERENCES empresa(id),
  FOREIGN KEY (setor_id) REFERENCES setor(id),
  FOREIGN KEY (criada_por) REFERENCES usuario(id) ON DELETE SET NULL,
  FOREIGN KEY (publicada_por) REFERENCES usuario(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- As linhas da foto publicada: quem trabalhou/folgou em cada dia.
CREATE TABLE IF NOT EXISTS escala_publicada_item (
  publicacao_id INT NOT NULL,
  funcionario_id INT NOT NULL,
  data DATE NOT NULL,
  turno_id INT NULL,
  origem VARCHAR(30) NOT NULL DEFAULT 'base',
  PRIMARY KEY (publicacao_id, funcionario_id, data),
  FOREIGN KEY (publicacao_id) REFERENCES escala_publicacao(id) ON DELETE CASCADE,
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id),
  FOREIGN KEY (turno_id) REFERENCES turno(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Banco de horas: lançamentos manuais (crédito/débito/ajuste). A variação
-- calculada da escala aparece separada na tela do funcionário.
CREATE TABLE IF NOT EXISTS banco_horas_lancamento (
  id INT AUTO_INCREMENT PRIMARY KEY,
  funcionario_id INT NOT NULL,
  data DATE NOT NULL,
  horas DECIMAL(8,2) NOT NULL,
  tipo ENUM('credito','debito','ajuste','feriado','hora_extra','folga_compensatoria') NOT NULL DEFAULT 'ajuste',
  motivo VARCHAR(255) NULL,
  criado_por INT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id),
  FOREIGN KEY (criado_por) REFERENCES usuario(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tokens de redefinição de senha (só o hash fica no banco; validade 1h).
CREATE TABLE IF NOT EXISTS redefinicao_senha (
  token_hash CHAR(64) PRIMARY KEY,
  usuario_id INT NOT NULL,
  expira_em DATETIME NOT NULL,
  usado_em DATETIME NULL,
  criada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Auditoria das ações importantes (quem fez, quando, em qual empresa).
CREATE TABLE IF NOT EXISTS auditoria (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  usuario_id INT NULL,
  usuario_nome VARCHAR(120) NULL,
  usuario_email VARCHAR(190) NULL,
  acao VARCHAR(80) NOT NULL,
  entidade VARCHAR(80) NULL,
  entidade_id VARCHAR(80) NULL,
  detalhes TEXT NULL,
  ip VARCHAR(80) NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_auditoria_empresa_data (empresa_id, criado_em),
  INDEX idx_auditoria_acao (empresa_id, acao),
  FOREIGN KEY (empresa_id) REFERENCES empresa(id),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conferência no fim: mensagem de conclusão e quantos funcionários
-- ficaram em cada regime (COALESCE troca "nada" por 0 quando ainda
-- não há funcionário nenhum).
SELECT 'Migração do pacote completo concluída' AS resultado;
SELECT COUNT(*) AS funcionarios,
       COALESCE(SUM(regime = '5x2'), 0) AS regime_5x2,
       COALESCE(SUM(regime = '6x1'), 0) AS regime_6x1,
       COALESCE(SUM(regime = '12x36'), 0) AS regime_12x36
FROM funcionario;
