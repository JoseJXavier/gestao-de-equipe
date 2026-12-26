-- =====================================================================
-- Empresa FICTÍCIA de demonstração: Indústria Horizonte Demo Ltda
-- CNPJ de exemplo: 11.222.333/0001-81 (os dígitos verificadores são
-- válidos para passar na validação da tela, mas a empresa, os nomes
-- dos 150 funcionários e os logins abaixo são inventados para teste;
-- nenhum dado real de pessoa ou empresa está neste arquivo).
--
-- PARA QUE SERVE: testar o sistema por dentro sem cadastrar nada na
-- mão. São 150 funcionários em 8 setores (Operacional 54, Manutenção
-- 24, Logística 21, Qualidade 15, Administrativo 14, Recursos
-- Humanos 8, Financeiro 7, Comercial 7), com turnos, cobertura
-- mínima/máxima, disponibilidade dos rotativos, escala fixa de
-- Administrativo/RH/Financeiro (e parte do Comercial) e alguns
-- afastamentos próximos da data em que o arquivo é rodado.
--
-- LOGINS DE TESTE (senha conhecida e pública neste repositório):
--   Administrador: admin@horizonte.demo  /  Demo@12345
--   Gestor:        gestor@horizonte.demo /  Demo@12345
-- *** SÓ para ambiente local/demonstração. Nunca rode este arquivo
-- num servidor acessível pela internet nem em produção: qualquer
-- pessoa que ler o repositório sabe essa senha e entraria como
-- administrador. Para usar de verdade, apague a empresa demo (ou
-- troque as senhas) antes. A senha não fica em texto puro no banco:
-- o que é gravado é o hash scrypt dela, igual para os dois logins
-- porque a senha e o salt de exemplo são os mesmos. ***
--
-- QUANDO RODAR / PRÉ-REQUISITOS: com o banco gestao_equipe já criado
-- (pelo schema.sql, ou um banco antigo em uso). Este arquivo não cria
-- o banco; se ele não existir, o USE abaixo dá erro. Antes de semear,
-- ele garante as tabelas/colunas atuais (login, CNPJ, regime,
-- feriados, publicação, auditoria etc.), então também funciona num
-- banco antigo, sem precisar rodar a migração antes só para a demo.
-- Para atualizar um banco de verdade sem demo, o arquivo certo é a
-- migracao-pacote-completo.sql.
--
-- RODAR DE NOVO = RESETAR A DEMO: apaga e recria SOMENTE a empresa
-- deste CNPJ e os dois logins acima (inclusive se um desses e-mails
-- estiver ligado a outra empresa: não use esses e-mails para conta
-- de verdade). Outras empresas e seus dados não são tocados. As
-- datas dos afastamentos são relativas a hoje, então cada reset
-- renova os exemplos. O reset não é uma transação única: se der erro
-- no meio, a demo pode ficar pela metade; corrija o erro e rode de
-- novo, que o reset limpa o que ficou.
--
-- COMO RODAR: abra no MySQL Workbench e clique no raio (Execute).
-- Dias da semana: 0 = domingo, 1 = segunda ... 6 = sábado.
-- =====================================================================
USE gestao_equipe;

-- O reset da demo apaga por empresa (DELETE com JOIN, sem usar a chave
-- primária no WHERE), o que o "safe update mode" do MySQL Workbench
-- bloqueia com o erro 1175. Essa proteção é desligada só nesta sessão
-- (esta janela/conexão) e religada no fim do arquivo. Se o arquivo der
-- erro no meio e parar antes do fim, a proteção continua desligada
-- nesta sessão: rode SET SQL_SAFE_UPDATES = 1; na mão ou feche e abra
-- a conexão. Os DELETEs continuam limitados à empresa demo pelo CNPJ
-- e aos dois logins demo, como se vê no bloco de reset mais abaixo.
SET SQL_SAFE_UPDATES = 0;

-- ---------------------------------------------------------------------
-- PARTE 1: garante a estrutura atual do banco (para a demo funcionar
-- mesmo num banco antigo). Nada aqui apaga dados: tabela que já existe
-- é mantida, coluna que já existe é pulada com aviso. É a mesma
-- estrutura do schema.sql / da migracao-pacote-completo.sql.
--
-- Como ler os blocos "SET @sql / PREPARE / EXECUTE": o MySQL não tem
-- "adicione a coluna só se ela não existir" direto, então cada bloco
-- pergunta ao catálogo do MySQL (information_schema) se já existe,
-- monta o texto do comando certo e roda esse texto. Aspa simples
-- dentro do texto é escrita dobrada (''): por isso o ENUM aparece
-- como ENUM(''5x2'',...) aqui dentro e vira ENUM('5x2',...) ao rodar.
-- ---------------------------------------------------------------------

-- Login: quem entra no sistema, ligado a uma empresa. A senha fica
-- como hash scrypt com salt, nunca em texto puro.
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
-- Sessões de login: no banco fica só o HASH do token do cookie.
CREATE TABLE IF NOT EXISTS sessao (
  token_hash CHAR(64) PRIMARY KEY,
  usuario_id INT NOT NULL,
  criada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expira_em DATETIME NOT NULL,
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- Coluna do CNPJ da empresa, se ainda não existir.
SET @tem_coluna = (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa' AND COLUMN_NAME = 'cnpj'
);
SET @sql = IF(@tem_coluna = 0,
  'ALTER TABLE empresa ADD COLUMN cnpj VARCHAR(18) NULL',
  'SELECT ''Coluna empresa.cnpj já existe'' AS aviso');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
-- Índice único do CNPJ (duas empresas não dividem o mesmo CNPJ), se
-- ainda não houver um. A procura é por qualquer índice único na coluna
-- cnpj, não só pelo nome: banco criado por schema antigo pode ter esse
-- índice com outro nome, e criar outro igual seria desperdício. Se
-- este passo falhar, há duas empresas com o mesmo CNPJ preenchido.
SET @tem_indice = (
  SELECT COUNT(*) FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'empresa'
    AND COLUMN_NAME = 'cnpj' AND NON_UNIQUE = 0
);
SET @sql = IF(@tem_indice = 0,
  'ALTER TABLE empresa ADD UNIQUE INDEX uq_empresa_cnpj (cnpj)',
  'SELECT ''Índice único do CNPJ já existe'' AS aviso');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Afastamento com horário/motivo (cirurgia 14h-18h etc.): três colunas,
-- se o banco for antigo. Vazias = afastamento de dias inteiros.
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

-- Colunas do pacote completo no funcionário: habilidades, regime
-- (5x2/6x1/12x36/personalizado) e saldo inicial do banco de horas.
-- Funcionário que já existe entra como regime 5x2 e saldo 0.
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


-- ---------------------------------------------------------------------
-- PARTE 2: reset só da demo (outras empresas ficam intactas).
-- Primeiro descobre o id da empresa demo pelo CNPJ. Na primeira vez
-- ela não existe, @empresa_demo_id fica vazio (NULL) e os DELETEs por
-- empresa não apagam nada, porque "empresa_id = NULL" nunca é verdade
-- (só a limpeza dos dois e-mails demo ainda pode apagar login órfão). A ordem importa: apaga primeiro os "filhos" (escala,
-- trocas, funcionários...) e só no fim os "pais" (setor, usuário,
-- empresa), senão as chaves estrangeiras bloqueiam a exclusão.
-- Cada DELETE é limitado à empresa demo; os únicos recortes mais
-- largos são os e-mails demo (para limpar login demo órfão) e os
-- registros em que um dos lados é da demo (troca, substituição,
-- mudança de horário e linha de escala publicada).
-- ---------------------------------------------------------------------
SET @empresa_demo_id = (SELECT id FROM empresa WHERE cnpj = '11.222.333/0001-81' LIMIT 1);

-- Sessões e tokens de redefinição dos logins demo (senão eles
-- bloqueariam a exclusão dos usuários, ou sobrariam órfãos).
DELETE s FROM sessao s
  JOIN usuario u ON u.id = s.usuario_id
  WHERE u.empresa_id = @empresa_demo_id
     OR u.email IN ('admin@horizonte.demo', 'gestor@horizonte.demo');
DELETE r FROM redefinicao_senha r
  JOIN usuario u ON u.id = r.usuario_id
  WHERE u.empresa_id = @empresa_demo_id
     OR u.email IN ('admin@horizonte.demo', 'gestor@horizonte.demo');
-- Publicações da demo e as linhas delas (também qualquer linha que
-- aponte para funcionário da demo, para não travar a exclusão dele).
DELETE i FROM escala_publicada_item i
  JOIN escala_publicacao p ON p.id = i.publicacao_id
  WHERE p.empresa_id = @empresa_demo_id;
DELETE i FROM escala_publicada_item i
  JOIN funcionario f ON f.id = i.funcionario_id
  JOIN setor s ON s.id = f.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
DELETE FROM escala_publicacao WHERE empresa_id = @empresa_demo_id;
DELETE m FROM escala_motivo_folga m
  JOIN funcionario f ON f.id = m.funcionario_id JOIN setor s ON s.id = f.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
DELETE b FROM banco_horas_lancamento b
  JOIN funcionario f ON f.id = b.funcionario_id JOIN setor s ON s.id = f.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
-- Feriados e auditoria da empresa demo.
DELETE FROM feriado WHERE empresa_id = @empresa_demo_id;
DELETE FROM auditoria WHERE empresa_id = @empresa_demo_id;
-- Trocas e substituições em que pelo menos um dos lados é da demo
-- (o outro lado, se for de outra empresa, perde esse registro junto:
-- troca entre empresas diferentes não deveria existir).
DELETE t FROM troca t
  JOIN funcionario fs ON fs.id = t.solicitante_id JOIN setor ss ON ss.id = fs.setor_id
  JOIN funcionario fb ON fb.id = t.substituto_id JOIN setor sb ON sb.id = fb.setor_id
  WHERE ss.empresa_id = @empresa_demo_id OR sb.empresa_id = @empresa_demo_id;
DELETE x FROM substituicao x
  JOIN funcionario fa ON fa.id = x.ausente_id JOIN setor sa ON sa.id = fa.setor_id
  JOIN funcionario fb ON fb.id = x.substituto_id JOIN setor sb ON sb.id = fb.setor_id
  WHERE sa.empresa_id = @empresa_demo_id OR sb.empresa_id = @empresa_demo_id;
-- Histórico de mudança de horário envolvendo funcionário da demo
-- (como quem mudou ou como colega realocado).
DELETE m FROM mudanca_horario m
  JOIN funcionario f ON f.id = m.funcionario_id JOIN setor s ON s.id = f.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
DELETE m FROM mudanca_horario m
  JOIN funcionario f ON f.id = m.realocado_id JOIN setor s ON s.id = f.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
DELETE a FROM afastamento a
  JOIN funcionario f ON f.id = a.funcionario_id JOIN setor s ON s.id = f.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
DELETE e FROM escala e
  JOIN funcionario f ON f.id = e.funcionario_id JOIN setor s ON s.id = f.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
DELETE d FROM disponibilidade d
  JOIN funcionario f ON f.id = d.funcionario_id JOIN setor s ON s.id = f.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
DELETE ef FROM escala_fixa ef
  JOIN funcionario f ON f.id = ef.funcionario_id JOIN setor s ON s.id = f.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
-- Requisitos de cobertura, cobertura, funcionários, turnos e setores
-- da demo, nesta ordem (filhos antes dos pais).
DELETE cr FROM cobertura_requisito cr
  JOIN cobertura c ON c.id = cr.cobertura_id
  JOIN setor s ON s.id = c.setor_id
  WHERE s.empresa_id = @empresa_demo_id;
DELETE c FROM cobertura c JOIN setor s ON s.id = c.setor_id WHERE s.empresa_id = @empresa_demo_id;
DELETE f FROM funcionario f JOIN setor s ON s.id = f.setor_id WHERE s.empresa_id = @empresa_demo_id;
DELETE t FROM turno t JOIN setor s ON s.id = t.setor_id WHERE s.empresa_id = @empresa_demo_id;
DELETE FROM setor WHERE empresa_id = @empresa_demo_id;
-- Por fim os logins demo e a própria empresa demo. O recorte por
-- e-mail também apaga esses dois logins se estiverem ligados a outra
-- empresa (não use esses e-mails para conta de verdade).
DELETE FROM usuario
  WHERE empresa_id = @empresa_demo_id
     OR email IN ('admin@horizonte.demo', 'gestor@horizonte.demo');
DELETE FROM empresa WHERE id = @empresa_demo_id;

-- ---------------------------------------------------------------------
-- PARTE 3: cria a empresa demo, os logins de teste, setores, turnos e
-- coberturas. LAST_INSERT_ID() guarda o id que o banco acabou de gerar,
-- para ligar as próximas linhas à empresa/setor/turno certos sem
-- depender de id fixo (funciona em qualquer banco, ocupado ou não).
-- ---------------------------------------------------------------------
INSERT INTO empresa (nome, cnpj) VALUES ('Indústria Horizonte Demo Ltda', '11.222.333/0001-81');
SET @empresa_demo_id = LAST_INSERT_ID();

-- Logins de teste. O valor gravado é o hash scrypt da senha pública
-- Demo@12345 (ver aviso no topo): não é segredo real, é justamente
-- para qualquer pessoa testar localmente. Os dois hashes são iguais
-- porque senha e salt de exemplo são os mesmos nos dois logins.
INSERT INTO usuario (empresa_id, nome, email, senha_hash, papel) VALUES
  (@empresa_demo_id, 'Administrador Demo', 'admin@horizonte.demo',  'scrypt:horizonte-demo-2026:cb889fa5cdc4abad88d295ce7e967a8577240bcb4573d3c05984fb9a6bcbc8346b33adb8e2af4c04931829b3e9a707f9c8f96ccbb319ebd196735bb1b080cfa6', 'admin'),
  (@empresa_demo_id, 'Gestora Demo',       'gestor@horizonte.demo', 'scrypt:horizonte-demo-2026:cb889fa5cdc4abad88d295ce7e967a8577240bcb4573d3c05984fb9a6bcbc8346b33adb8e2af4c04931829b3e9a707f9c8f96ccbb319ebd196735bb1b080cfa6', 'gestor');


-- ---------- Operacional (54 funcionários) ----------
INSERT INTO setor (empresa_id, nome) VALUES (@empresa_demo_id, 'Operacional');
SET @setor_operacional = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_operacional, 'Manhã', '06:00', '14:00');
SET @turno_operacional_manha = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_operacional, 'Tarde', '14:00', '22:00');
SET @turno_operacional_tarde = LAST_INSERT_ID();
-- Turno da noite atravessa a meia-noite: 22:00-06:00 termina no dia
-- seguinte, e o sistema trata isso.
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_operacional, 'Noite', '22:00', '06:00');
SET @turno_operacional_noite = LAST_INSERT_ID();
-- Cobertura: uma linha por turno e dia da semana (0=domingo...6=sábado)
-- dizendo o mínimo e o máximo de pessoas naquele turno/dia. Aqui:
-- Manhã/Tarde pedem 10 (máx. 16) de seg a sex e 8 (máx. 14) no fim de
-- semana; Noite pede 6 (máx. 12) e 5 (máx. 10). Os outros setores
-- abaixo seguem o mesmo formato, com números menores.
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES
  (@setor_operacional, @turno_operacional_manha, 1, 10, 16),
  (@setor_operacional, @turno_operacional_manha, 2, 10, 16),
  (@setor_operacional, @turno_operacional_manha, 3, 10, 16),
  (@setor_operacional, @turno_operacional_manha, 4, 10, 16),
  (@setor_operacional, @turno_operacional_manha, 5, 10, 16),
  (@setor_operacional, @turno_operacional_manha, 0, 8, 14),
  (@setor_operacional, @turno_operacional_manha, 6, 8, 14),
  (@setor_operacional, @turno_operacional_tarde, 1, 10, 16),
  (@setor_operacional, @turno_operacional_tarde, 2, 10, 16),
  (@setor_operacional, @turno_operacional_tarde, 3, 10, 16),
  (@setor_operacional, @turno_operacional_tarde, 4, 10, 16),
  (@setor_operacional, @turno_operacional_tarde, 5, 10, 16),
  (@setor_operacional, @turno_operacional_tarde, 0, 8, 14),
  (@setor_operacional, @turno_operacional_tarde, 6, 8, 14),
  (@setor_operacional, @turno_operacional_noite, 1, 6, 12),
  (@setor_operacional, @turno_operacional_noite, 2, 6, 12),
  (@setor_operacional, @turno_operacional_noite, 3, 6, 12),
  (@setor_operacional, @turno_operacional_noite, 4, 6, 12),
  (@setor_operacional, @turno_operacional_noite, 5, 6, 12),
  (@setor_operacional, @turno_operacional_noite, 0, 5, 10),
  (@setor_operacional, @turno_operacional_noite, 6, 5, 10);

-- ---------- Manutenção (24 funcionários) ----------
INSERT INTO setor (empresa_id, nome) VALUES (@empresa_demo_id, 'Manutenção');
SET @setor_manutencao = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_manutencao, 'Manhã', '06:00', '14:00');
SET @turno_manutencao_manha = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_manutencao, 'Tarde', '14:00', '22:00');
SET @turno_manutencao_tarde = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_manutencao, 'Noite', '22:00', '06:00');
SET @turno_manutencao_noite = LAST_INSERT_ID();
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES
  (@setor_manutencao, @turno_manutencao_manha, 1, 3, 7),
  (@setor_manutencao, @turno_manutencao_manha, 2, 3, 7),
  (@setor_manutencao, @turno_manutencao_manha, 3, 3, 7),
  (@setor_manutencao, @turno_manutencao_manha, 4, 3, 7),
  (@setor_manutencao, @turno_manutencao_manha, 5, 3, 7),
  (@setor_manutencao, @turno_manutencao_manha, 0, 2, 5),
  (@setor_manutencao, @turno_manutencao_manha, 6, 2, 5),
  (@setor_manutencao, @turno_manutencao_tarde, 1, 3, 7),
  (@setor_manutencao, @turno_manutencao_tarde, 2, 3, 7),
  (@setor_manutencao, @turno_manutencao_tarde, 3, 3, 7),
  (@setor_manutencao, @turno_manutencao_tarde, 4, 3, 7),
  (@setor_manutencao, @turno_manutencao_tarde, 5, 3, 7),
  (@setor_manutencao, @turno_manutencao_tarde, 0, 2, 5),
  (@setor_manutencao, @turno_manutencao_tarde, 6, 2, 5),
  (@setor_manutencao, @turno_manutencao_noite, 1, 2, 5),
  (@setor_manutencao, @turno_manutencao_noite, 2, 2, 5),
  (@setor_manutencao, @turno_manutencao_noite, 3, 2, 5),
  (@setor_manutencao, @turno_manutencao_noite, 4, 2, 5),
  (@setor_manutencao, @turno_manutencao_noite, 5, 2, 5),
  (@setor_manutencao, @turno_manutencao_noite, 0, 1, 3),
  (@setor_manutencao, @turno_manutencao_noite, 6, 1, 3);

-- ---------- Logística (21 funcionários) ----------
INSERT INTO setor (empresa_id, nome) VALUES (@empresa_demo_id, 'Logística');
SET @setor_logistica = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_logistica, 'Manhã', '06:00', '14:00');
SET @turno_logistica_manha = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_logistica, 'Tarde', '14:00', '22:00');
SET @turno_logistica_tarde = LAST_INSERT_ID();
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES
  (@setor_logistica, @turno_logistica_manha, 1, 5, 9),
  (@setor_logistica, @turno_logistica_manha, 2, 5, 9),
  (@setor_logistica, @turno_logistica_manha, 3, 5, 9),
  (@setor_logistica, @turno_logistica_manha, 4, 5, 9),
  (@setor_logistica, @turno_logistica_manha, 5, 5, 9),
  (@setor_logistica, @turno_logistica_manha, 6, 4, 7),
  (@setor_logistica, @turno_logistica_tarde, 1, 5, 9),
  (@setor_logistica, @turno_logistica_tarde, 2, 5, 9),
  (@setor_logistica, @turno_logistica_tarde, 3, 5, 9),
  (@setor_logistica, @turno_logistica_tarde, 4, 5, 9),
  (@setor_logistica, @turno_logistica_tarde, 5, 5, 9),
  (@setor_logistica, @turno_logistica_tarde, 6, 4, 7);

-- ---------- Qualidade (15 funcionários) ----------
INSERT INTO setor (empresa_id, nome) VALUES (@empresa_demo_id, 'Qualidade');
SET @setor_qualidade = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_qualidade, 'Manhã', '06:00', '14:00');
SET @turno_qualidade_manha = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_qualidade, 'Tarde', '14:00', '22:00');
SET @turno_qualidade_tarde = LAST_INSERT_ID();
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES
  (@setor_qualidade, @turno_qualidade_manha, 1, 4, 7),
  (@setor_qualidade, @turno_qualidade_manha, 2, 4, 7),
  (@setor_qualidade, @turno_qualidade_manha, 3, 4, 7),
  (@setor_qualidade, @turno_qualidade_manha, 4, 4, 7),
  (@setor_qualidade, @turno_qualidade_manha, 5, 4, 7),
  (@setor_qualidade, @turno_qualidade_tarde, 1, 4, 7),
  (@setor_qualidade, @turno_qualidade_tarde, 2, 4, 7),
  (@setor_qualidade, @turno_qualidade_tarde, 3, 4, 7),
  (@setor_qualidade, @turno_qualidade_tarde, 4, 4, 7),
  (@setor_qualidade, @turno_qualidade_tarde, 5, 4, 7);

-- ---------- Administrativo (14 funcionários) ----------
INSERT INTO setor (empresa_id, nome) VALUES (@empresa_demo_id, 'Administrativo');
SET @setor_administrativo = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_administrativo, 'Comercial', '08:00', '16:00');
SET @turno_administrativo_comercial = LAST_INSERT_ID();
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES
  (@setor_administrativo, @turno_administrativo_comercial, 1, 8, 14),
  (@setor_administrativo, @turno_administrativo_comercial, 2, 8, 14),
  (@setor_administrativo, @turno_administrativo_comercial, 3, 8, 14),
  (@setor_administrativo, @turno_administrativo_comercial, 4, 8, 14),
  (@setor_administrativo, @turno_administrativo_comercial, 5, 8, 14);

-- ---------- Recursos Humanos (8 funcionários) ----------
INSERT INTO setor (empresa_id, nome) VALUES (@empresa_demo_id, 'Recursos Humanos');
SET @setor_rh = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_rh, 'Comercial', '08:00', '16:00');
SET @turno_rh_comercial = LAST_INSERT_ID();
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES
  (@setor_rh, @turno_rh_comercial, 1, 5, 8),
  (@setor_rh, @turno_rh_comercial, 2, 5, 8),
  (@setor_rh, @turno_rh_comercial, 3, 5, 8),
  (@setor_rh, @turno_rh_comercial, 4, 5, 8),
  (@setor_rh, @turno_rh_comercial, 5, 5, 8);

-- ---------- Financeiro (7 funcionários) ----------
INSERT INTO setor (empresa_id, nome) VALUES (@empresa_demo_id, 'Financeiro');
SET @setor_financeiro = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_financeiro, 'Comercial', '08:00', '16:00');
SET @turno_financeiro_comercial = LAST_INSERT_ID();
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES
  (@setor_financeiro, @turno_financeiro_comercial, 1, 4, 7),
  (@setor_financeiro, @turno_financeiro_comercial, 2, 4, 7),
  (@setor_financeiro, @turno_financeiro_comercial, 3, 4, 7),
  (@setor_financeiro, @turno_financeiro_comercial, 4, 4, 7),
  (@setor_financeiro, @turno_financeiro_comercial, 5, 4, 7);

-- ---------- Comercial (7 funcionários) ----------
INSERT INTO setor (empresa_id, nome) VALUES (@empresa_demo_id, 'Comercial');
SET @setor_comercial = LAST_INSERT_ID();
INSERT INTO turno (setor_id, nome, hora_inicio, hora_fim) VALUES (@setor_comercial, 'Comercial', '09:00', '17:00');
SET @turno_comercial_comercial = LAST_INSERT_ID();
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima, qtd_maxima) VALUES
  (@setor_comercial, @turno_comercial_comercial, 1, 4, 7),
  (@setor_comercial, @turno_comercial_comercial, 2, 4, 7),
  (@setor_comercial, @turno_comercial_comercial, 3, 4, 7),
  (@setor_comercial, @turno_comercial_comercial, 4, 4, 7),
  (@setor_comercial, @turno_comercial_comercial, 5, 4, 7);

-- ---------------------------------------------------------------------
-- PARTE 4: os 150 funcionários.
-- Primeiro eles são listados numa tabela temporária (existe só nesta
-- sessão e é apagada no fim): nome, setor, cargo, jornada, tipo de
-- escala e um "padrão" de disponibilidade. Depois, três comandos
-- transformam essa lista em funcionários de verdade, disponibilidade
-- dos rotativos e escala fixa. Quem for editar a lista: mantenha o
-- nome único dentro do setor, porque os comandos abaixo ligam a lista
-- ao funcionário pelo nome + setor; nome repetido no mesmo setor
-- duplicaria disponibilidade/escala fixa.
--
-- O que cada padrão significa:
--   todos          qualquer turno do setor, todos os dias
--   manha_tarde    só turnos Manhã e Tarde, todos os dias
--   tarde_noite    só turnos Tarde e Noite, todos os dias
--   manha          só turno Manhã, todos os dias
--   seg_sab        qualquer turno do setor, de segunda a sábado
--   seg_sab_manha  turno Manhã, de segunda a sábado
--   seg_sab_tarde  turno Tarde, de segunda a sábado
--   seg_sex        qualquer turno do setor, de segunda a sexta
--   seg_sex_manha  turno Manhã, de segunda a sexta
--   seg_sex_tarde  turno Tarde, de segunda a sexta
--   fixo_seg_sex   escala fixa: turno Comercial, de segunda a sexta
-- ---------------------------------------------------------------------
DROP TEMPORARY TABLE IF EXISTS tmp_demo_funcionarios;
CREATE TEMPORARY TABLE tmp_demo_funcionarios (
  nome VARCHAR(120) NOT NULL,
  setor_nome VARCHAR(80) NOT NULL,
  cargo VARCHAR(80) NOT NULL,
  jornada_semanal INT NOT NULL,
  tipo_escala ENUM('fixa','rotativa') NOT NULL,
  padrao VARCHAR(30) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT INTO tmp_demo_funcionarios (nome, setor_nome, cargo, jornada_semanal, tipo_escala, padrao) VALUES
  ('Ana Souza', 'Operacional', 'Operador de produção', 40, 'rotativa', 'todos'),
  ('Bruno Freitas', 'Operacional', 'Operadora de produção', 40, 'rotativa', 'todos'),
  ('Carla Martins', 'Operacional', 'Auxiliar de produção', 40, 'rotativa', 'todos'),
  ('Diego Almeida', 'Operacional', 'Líder de linha', 40, 'rotativa', 'todos'),
  ('Elisa Barbosa', 'Operacional', 'Operador de máquina', 40, 'rotativa', 'todos'),
  ('Fábio Carvalho', 'Operacional', 'Inspetor de processo', 40, 'rotativa', 'todos'),
  ('Gabriela Nunes', 'Operacional', 'Operador de produção', 40, 'rotativa', 'todos'),
  ('Hugo Araújo', 'Operacional', 'Operadora de produção', 40, 'rotativa', 'todos'),
  ('Irene Nascimento', 'Operacional', 'Auxiliar de produção', 32, 'rotativa', 'todos'),
  ('João Teixeira', 'Operacional', 'Líder de linha', 40, 'rotativa', 'todos'),
  ('Karina Oliveira', 'Operacional', 'Operador de máquina', 40, 'rotativa', 'todos'),
  ('Lucas Lima', 'Operacional', 'Inspetor de processo', 40, 'rotativa', 'todos'),
  ('Mariana Barbosa', 'Operacional', 'Operador de produção', 40, 'rotativa', 'todos'),
  ('Nelson Santos', 'Operacional', 'Operadora de produção', 40, 'rotativa', 'todos'),
  ('Olívia Costa', 'Operacional', 'Auxiliar de produção', 40, 'rotativa', 'todos'),
  ('Paulo Pinto', 'Operacional', 'Líder de linha', 40, 'rotativa', 'todos'),
  ('Renata Souza', 'Operacional', 'Operador de máquina', 24, 'rotativa', 'todos'),
  ('Samuel Ribeiro', 'Operacional', 'Inspetor de processo', 32, 'rotativa', 'todos'),
  ('Tatiane Cavalcanti', 'Operacional', 'Operador de produção', 40, 'rotativa', 'todos'),
  ('Vinícius Ferreira', 'Operacional', 'Operadora de produção', 40, 'rotativa', 'todos'),
  ('Aline Moreira', 'Operacional', 'Auxiliar de produção', 40, 'rotativa', 'todos'),
  ('Caio Pereira', 'Operacional', 'Líder de linha', 40, 'rotativa', 'todos'),
  ('Daniela Mendes', 'Operacional', 'Operador de máquina', 40, 'rotativa', 'todos'),
  ('Eduardo Pinto', 'Operacional', 'Inspetor de processo', 40, 'rotativa', 'todos'),
  ('Fernanda Oliveira', 'Operacional', 'Operador de produção', 40, 'rotativa', 'todos'),
  ('Gustavo Gomes', 'Operacional', 'Operadora de produção', 40, 'rotativa', 'todos'),
  ('Helena Cavalcanti', 'Operacional', 'Auxiliar de produção', 32, 'rotativa', 'todos'),
  ('Igor Lima', 'Operacional', 'Líder de linha', 40, 'rotativa', 'todos'),
  ('Juliana Duarte', 'Operacional', 'Operador de máquina', 40, 'rotativa', 'todos'),
  ('Kleber Monteiro', 'Operacional', 'Inspetor de processo', 40, 'rotativa', 'todos'),
  ('Larissa Carvalho', 'Operacional', 'Operador de produção', 40, 'rotativa', 'manha_tarde'),
  ('Marcelo Correia', 'Operacional', 'Operadora de produção', 40, 'rotativa', 'manha_tarde'),
  ('Natália Rodrigues', 'Operacional', 'Auxiliar de produção', 40, 'rotativa', 'manha_tarde'),
  ('Otávio Alves', 'Operacional', 'Líder de linha', 24, 'rotativa', 'manha_tarde'),
  ('Patrícia Cardoso', 'Operacional', 'Operador de máquina', 40, 'rotativa', 'manha_tarde'),
  ('Rafael Pereira', 'Operacional', 'Inspetor de processo', 32, 'rotativa', 'manha_tarde'),
  ('Simone Martins', 'Operacional', 'Operador de produção', 40, 'rotativa', 'manha_tarde'),
  ('Thiago Monteiro', 'Operacional', 'Operadora de produção', 40, 'rotativa', 'manha_tarde'),
  ('Vanessa Mendes', 'Operacional', 'Auxiliar de produção', 40, 'rotativa', 'manha_tarde'),
  ('Wesley Teixeira', 'Operacional', 'Líder de linha', 40, 'rotativa', 'manha_tarde'),
  ('Adriana Fernandes', 'Operacional', 'Operador de máquina', 40, 'rotativa', 'tarde_noite'),
  ('Bruno Araujo', 'Operacional', 'Inspetor de processo', 40, 'rotativa', 'tarde_noite'),
  ('Camila Cardoso', 'Operacional', 'Operador de produção', 40, 'rotativa', 'tarde_noite'),
  ('Danilo Nascimento', 'Operacional', 'Operadora de produção', 40, 'rotativa', 'tarde_noite'),
  ('Elaine Rocha', 'Operacional', 'Auxiliar de produção', 32, 'rotativa', 'tarde_noite'),
  ('Felipe Moreira', 'Operacional', 'Líder de linha', 40, 'rotativa', 'tarde_noite'),
  ('Gisele Rodrigues', 'Operacional', 'Operador de máquina', 40, 'rotativa', 'tarde_noite'),
  ('Henrique Rocha', 'Operacional', 'Inspetor de processo', 40, 'rotativa', 'tarde_noite'),
  ('Isabela Fernandes', 'Operacional', 'Operador de produção', 40, 'rotativa', 'manha'),
  ('Jorge Alves', 'Operacional', 'Operadora de produção', 40, 'rotativa', 'manha'),
  ('Kelly Dias', 'Operacional', 'Auxiliar de produção', 24, 'rotativa', 'manha'),
  ('Leonardo Gomes', 'Operacional', 'Líder de linha', 40, 'rotativa', 'manha'),
  ('Michele Ribeiro', 'Operacional', 'Operador de máquina', 40, 'rotativa', 'manha'),
  ('Nicolas Freitas', 'Operacional', 'Inspetor de processo', 32, 'rotativa', 'manha'),
  ('Priscila Ferreira', 'Manutenção', 'Mecânico de manutenção', 40, 'rotativa', 'todos'),
  ('Rodrigo Costa', 'Manutenção', 'Eletricista industrial', 40, 'rotativa', 'todos'),
  ('Sabrina Correia', 'Manutenção', 'Técnico de manutenção', 40, 'rotativa', 'todos'),
  ('Tiago Almeida', 'Manutenção', 'Lubrificador', 40, 'rotativa', 'todos'),
  ('Valéria Dias', 'Manutenção', 'Soldador', 40, 'rotativa', 'todos'),
  ('Anderson Santos', 'Manutenção', 'Instrumentista', 32, 'rotativa', 'todos'),
  ('Ana Araújo', 'Manutenção', 'Mecânico de manutenção', 40, 'rotativa', 'todos'),
  ('Bruno Nascimento', 'Manutenção', 'Eletricista industrial', 40, 'rotativa', 'todos'),
  ('Carla Teixeira', 'Manutenção', 'Técnico de manutenção', 40, 'rotativa', 'todos'),
  ('Diego Oliveira', 'Manutenção', 'Lubrificador', 40, 'rotativa', 'todos'),
  ('Elisa Lima', 'Manutenção', 'Soldador', 40, 'rotativa', 'todos'),
  ('Fábio Barbosa', 'Manutenção', 'Instrumentista', 32, 'rotativa', 'todos'),
  ('Gabriela Santos', 'Manutenção', 'Mecânico de manutenção', 40, 'rotativa', 'manha_tarde'),
  ('Hugo Costa', 'Manutenção', 'Eletricista industrial', 40, 'rotativa', 'manha_tarde'),
  ('Irene Pinto', 'Manutenção', 'Técnico de manutenção', 40, 'rotativa', 'manha_tarde'),
  ('João Souza', 'Manutenção', 'Lubrificador', 40, 'rotativa', 'manha_tarde'),
  ('Karina Ribeiro', 'Manutenção', 'Soldador', 40, 'rotativa', 'manha_tarde'),
  ('Lucas Cavalcanti', 'Manutenção', 'Instrumentista', 32, 'rotativa', 'manha_tarde'),
  ('Mariana Ferreira', 'Manutenção', 'Mecânico de manutenção', 40, 'rotativa', 'tarde_noite'),
  ('Nelson Moreira', 'Manutenção', 'Eletricista industrial', 40, 'rotativa', 'tarde_noite'),
  ('Olívia Pereira', 'Manutenção', 'Técnico de manutenção', 40, 'rotativa', 'tarde_noite'),
  ('Paulo Mendes', 'Manutenção', 'Lubrificador', 40, 'rotativa', 'tarde_noite'),
  ('Renata Pinto', 'Manutenção', 'Soldador', 40, 'rotativa', 'manha'),
  ('Samuel Oliveira', 'Manutenção', 'Instrumentista', 32, 'rotativa', 'manha'),
  ('Tatiane Gomes', 'Logística', 'Auxiliar de logística', 40, 'rotativa', 'seg_sab'),
  ('Vinícius Cavalcanti', 'Logística', 'Conferente', 40, 'rotativa', 'seg_sab'),
  ('Aline Lima', 'Logística', 'Operador de empilhadeira', 40, 'rotativa', 'seg_sab'),
  ('Caio Duarte', 'Logística', 'Estoquista', 40, 'rotativa', 'seg_sab'),
  ('Daniela Monteiro', 'Logística', 'Expedidor', 40, 'rotativa', 'seg_sab'),
  ('Eduardo Carvalho', 'Logística', 'Analista de logística', 40, 'rotativa', 'seg_sab'),
  ('Fernanda Correia', 'Logística', 'Auxiliar de logística', 32, 'rotativa', 'seg_sab'),
  ('Gustavo Rodrigues', 'Logística', 'Conferente', 40, 'rotativa', 'seg_sab'),
  ('Helena Alves', 'Logística', 'Operador de empilhadeira', 40, 'rotativa', 'seg_sab'),
  ('Igor Cardoso', 'Logística', 'Estoquista', 40, 'rotativa', 'seg_sab'),
  ('Juliana Pereira', 'Logística', 'Expedidor', 40, 'rotativa', 'seg_sab'),
  ('Kleber Martins', 'Logística', 'Analista de logística', 40, 'rotativa', 'seg_sab'),
  ('Larissa Monteiro', 'Logística', 'Auxiliar de logística', 40, 'rotativa', 'seg_sab'),
  ('Marcelo Mendes', 'Logística', 'Conferente', 32, 'rotativa', 'seg_sab'),
  ('Natália Teixeira', 'Logística', 'Operador de empilhadeira', 40, 'rotativa', 'seg_sab_manha'),
  ('Otávio Fernandes', 'Logística', 'Estoquista', 40, 'rotativa', 'seg_sab_manha'),
  ('Patrícia Araujo', 'Logística', 'Expedidor', 40, 'rotativa', 'seg_sab_manha'),
  ('Rafael Cardoso', 'Logística', 'Analista de logística', 40, 'rotativa', 'seg_sab_manha'),
  ('Simone Nascimento', 'Logística', 'Auxiliar de logística', 40, 'rotativa', 'seg_sab_tarde'),
  ('Thiago Rocha', 'Logística', 'Conferente', 40, 'rotativa', 'seg_sab_tarde'),
  ('Vanessa Moreira', 'Logística', 'Operador de empilhadeira', 32, 'rotativa', 'seg_sab_tarde'),
  ('Wesley Rodrigues', 'Qualidade', 'Inspetor de qualidade', 40, 'rotativa', 'seg_sex'),
  ('Adriana Rocha', 'Qualidade', 'Analista de qualidade', 40, 'rotativa', 'seg_sex'),
  ('Bruno Fernandes', 'Qualidade', 'Técnico de laboratório', 40, 'rotativa', 'seg_sex'),
  ('Camila Alves', 'Qualidade', 'Auxiliar de qualidade', 40, 'rotativa', 'seg_sex'),
  ('Danilo Dias', 'Qualidade', 'Inspetor de qualidade', 32, 'rotativa', 'seg_sex'),
  ('Elaine Gomes', 'Qualidade', 'Analista de qualidade', 40, 'rotativa', 'seg_sex'),
  ('Felipe Ribeiro', 'Qualidade', 'Técnico de laboratório', 40, 'rotativa', 'seg_sex'),
  ('Gisele Freitas', 'Qualidade', 'Auxiliar de qualidade', 40, 'rotativa', 'seg_sex'),
  ('Henrique Ferreira', 'Qualidade', 'Inspetor de qualidade', 40, 'rotativa', 'seg_sex'),
  ('Isabela Costa', 'Qualidade', 'Analista de qualidade', 32, 'rotativa', 'seg_sex_manha'),
  ('Jorge Correia', 'Qualidade', 'Técnico de laboratório', 40, 'rotativa', 'seg_sex_manha'),
  ('Kelly Almeida', 'Qualidade', 'Auxiliar de qualidade', 40, 'rotativa', 'seg_sex_manha'),
  ('Leonardo Dias', 'Qualidade', 'Inspetor de qualidade', 40, 'rotativa', 'seg_sex_tarde'),
  ('Michele Santos', 'Qualidade', 'Analista de qualidade', 40, 'rotativa', 'seg_sex_tarde'),
  ('Nicolas Souza', 'Qualidade', 'Técnico de laboratório', 32, 'rotativa', 'seg_sex_tarde'),
  ('Priscila Freitas', 'Administrativo', 'Assistente administrativo', 40, 'fixa', 'fixo_seg_sex'),
  ('Rodrigo Martins', 'Administrativo', 'Analista administrativo', 40, 'fixa', 'fixo_seg_sex'),
  ('Sabrina Almeida', 'Administrativo', 'Auxiliar administrativo', 40, 'fixa', 'fixo_seg_sex'),
  ('Tiago Barbosa', 'Administrativo', 'Recepcionista', 40, 'fixa', 'fixo_seg_sex'),
  ('Valéria Carvalho', 'Administrativo', 'Secretária executiva', 40, 'fixa', 'fixo_seg_sex'),
  ('Anderson Nunes', 'Administrativo', 'Assistente administrativo', 40, 'fixa', 'fixo_seg_sex'),
  ('Ana Costa', 'Administrativo', 'Analista administrativo', 40, 'fixa', 'fixo_seg_sex'),
  ('Bruno Pinto', 'Administrativo', 'Auxiliar administrativo', 40, 'fixa', 'fixo_seg_sex'),
  ('Carla Souza', 'Administrativo', 'Recepcionista', 40, 'fixa', 'fixo_seg_sex'),
  ('Diego Ribeiro', 'Administrativo', 'Secretária executiva', 40, 'fixa', 'fixo_seg_sex'),
  ('Elisa Cavalcanti', 'Administrativo', 'Assistente administrativo', 40, 'fixa', 'fixo_seg_sex'),
  ('Fábio Ferreira', 'Administrativo', 'Analista administrativo', 40, 'fixa', 'fixo_seg_sex'),
  ('Gabriela Moreira', 'Administrativo', 'Auxiliar administrativo', 40, 'fixa', 'fixo_seg_sex'),
  ('Hugo Pereira', 'Administrativo', 'Recepcionista', 40, 'fixa', 'fixo_seg_sex'),
  ('Irene Mendes', 'Recursos Humanos', 'Analista de RH', 40, 'fixa', 'fixo_seg_sex'),
  ('João Pinto', 'Recursos Humanos', 'Assistente de RH', 40, 'fixa', 'fixo_seg_sex'),
  ('Karina Lima Alves', 'Recursos Humanos', 'Recrutadora', 40, 'fixa', 'fixo_seg_sex'),
  ('Lucas Gomes', 'Recursos Humanos', 'Analista de departamento pessoal', 40, 'fixa', 'fixo_seg_sex'),
  ('Mariana Cavalcanti', 'Recursos Humanos', 'Analista de RH', 40, 'fixa', 'fixo_seg_sex'),
  ('Nelson Lima', 'Recursos Humanos', 'Assistente de RH', 40, 'fixa', 'fixo_seg_sex'),
  ('Olívia Duarte', 'Recursos Humanos', 'Recrutadora', 40, 'fixa', 'fixo_seg_sex'),
  ('Paulo Monteiro', 'Recursos Humanos', 'Analista de departamento pessoal', 40, 'fixa', 'fixo_seg_sex'),
  ('Renata Carvalho', 'Financeiro', 'Analista financeiro', 40, 'fixa', 'fixo_seg_sex'),
  ('Samuel Correia', 'Financeiro', 'Assistente financeiro', 40, 'fixa', 'fixo_seg_sex'),
  ('Tatiane Rodrigues', 'Financeiro', 'Contador', 40, 'fixa', 'fixo_seg_sex'),
  ('Vinícius Alves', 'Financeiro', 'Analista de contas a pagar', 40, 'fixa', 'fixo_seg_sex'),
  ('Aline Cardoso', 'Financeiro', 'Analista financeiro', 40, 'fixa', 'fixo_seg_sex'),
  ('Caio Mendes Mendes', 'Financeiro', 'Assistente financeiro', 40, 'fixa', 'fixo_seg_sex'),
  ('Daniela Martins', 'Financeiro', 'Contador', 40, 'fixa', 'fixo_seg_sex'),
  ('Eduardo Monteiro', 'Comercial', 'Vendedor', 40, 'fixa', 'fixo_seg_sex'),
  ('Fernanda Mendes', 'Comercial', 'Consultora comercial', 40, 'fixa', 'fixo_seg_sex'),
  ('Gustavo Teixeira', 'Comercial', 'Assistente comercial', 40, 'fixa', 'fixo_seg_sex'),
  ('Helena Fernandes', 'Comercial', 'Gerente de contas', 40, 'fixa', 'fixo_seg_sex'),
  ('Igor Araujo', 'Comercial', 'Vendedor', 40, 'rotativa', 'seg_sex'),
  ('Juliana Cardoso', 'Comercial', 'Consultora comercial', 40, 'rotativa', 'seg_sex'),
  ('Kleber Nascimento', 'Comercial', 'Assistente comercial', 40, 'rotativa', 'seg_sex');

-- Cria os funcionários de verdade, ligando cada um ao setor pelo nome.
-- A habilidade inicial é o próprio cargo (ex.: cargo "Eletricista
-- industrial" vira habilidade "Eletricista industrial"), só para a
-- busca por cargo/habilidade já encontrar gente na demo.
-- Regime: quem trabalha de seg a sáb com jornada de 44h ou mais entra
-- como 6x1; o resto, 5x2. Na lista atual ninguém tem 44h (máximo 40h),
-- então na prática todos entram como 5x2 e a demo não exercita
-- 6x1/12x36: para demonstrar esses regimes, ajuste a lista ou o CASE.
INSERT INTO funcionario (setor_id, nome, cargo, habilidades, regime, jornada_semanal, tipo_escala)
SELECT s.id, tmp.nome, tmp.cargo, tmp.cargo,
       CASE WHEN tmp.padrao LIKE 'seg_sab%' AND tmp.jornada_semanal >= 44 THEN '6x1' ELSE '5x2' END,
       tmp.jornada_semanal, tmp.tipo_escala
FROM tmp_demo_funcionarios tmp
JOIN setor s ON s.empresa_id = @empresa_demo_id AND s.nome = tmp.setor_nome;

-- Disponibilidade dos rotativos: uma linha para cada combinação de
-- dia da semana e turno que o padrão da pessoa permite. É só nesses
-- dias/turnos que o gerador de escala pode colocar cada um.
INSERT INTO disponibilidade (funcionario_id, dia_semana, turno_id)
SELECT f.id, d.dia, t.id
FROM tmp_demo_funcionarios tmp
JOIN setor s ON s.empresa_id = @empresa_demo_id AND s.nome = tmp.setor_nome
JOIN funcionario f ON f.setor_id = s.id AND f.nome = tmp.nome
JOIN turno t ON t.setor_id = s.id
CROSS JOIN (SELECT 0 AS dia UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3
            UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6) d
WHERE tmp.tipo_escala = 'rotativa' AND (
     tmp.padrao = 'todos'
  OR (tmp.padrao = 'manha_tarde'    AND t.nome IN ('Manhã', 'Tarde'))
  OR (tmp.padrao = 'tarde_noite'    AND t.nome IN ('Tarde', 'Noite'))
  OR (tmp.padrao = 'manha'          AND t.nome = 'Manhã')
  OR (tmp.padrao = 'seg_sab'        AND d.dia BETWEEN 1 AND 6)
  OR (tmp.padrao = 'seg_sab_manha'  AND d.dia BETWEEN 1 AND 6 AND t.nome = 'Manhã')
  OR (tmp.padrao = 'seg_sab_tarde'  AND d.dia BETWEEN 1 AND 6 AND t.nome = 'Tarde')
  OR (tmp.padrao = 'seg_sex'        AND d.dia BETWEEN 1 AND 5)
  OR (tmp.padrao = 'seg_sex_manha'  AND d.dia BETWEEN 1 AND 5 AND t.nome = 'Manhã')
  OR (tmp.padrao = 'seg_sex_tarde'  AND d.dia BETWEEN 1 AND 5 AND t.nome = 'Tarde')
);

-- Escala fixa de quem é 'fixa' (Administrativo, RH, Financeiro e parte
-- do Comercial): turno Comercial de segunda (1) a sexta (5), sempre.
INSERT INTO escala_fixa (funcionario_id, dia_semana, turno_id)
SELECT f.id, d.dia, t.id
FROM tmp_demo_funcionarios tmp
JOIN setor s ON s.empresa_id = @empresa_demo_id AND s.nome = tmp.setor_nome
JOIN funcionario f ON f.setor_id = s.id AND f.nome = tmp.nome
JOIN turno t ON t.setor_id = s.id AND t.nome = 'Comercial'
CROSS JOIN (SELECT 1 AS dia UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5) d
WHERE tmp.tipo_escala = 'fixa';

-- A lista temporária já cumpriu o papel; apaga para não sobrar nada.
DROP TEMPORARY TABLE tmp_demo_funcionarios;


-- ---------------------------------------------------------------------
-- PARTE 5: afastamentos próximos (para testar substituições).
-- As datas são relativas a hoje (CURDATE()), então a demo nunca nasce
-- com afastamento vencido: férias começando em 7 e 14 dias, uma falta
-- em 3 dias e um afastamento de 2 dias em 5 dias. Horário e motivo
-- ficam vazios, ou seja, são afastamentos de dias inteiros.
-- ---------------------------------------------------------------------
INSERT INTO afastamento (funcionario_id, tipo, data_inicio, data_fim)
SELECT f.id, 'ferias', DATE_ADD(CURDATE(), INTERVAL 7 DAY), DATE_ADD(CURDATE(), INTERVAL 16 DAY)
FROM funcionario f JOIN setor s ON s.id = f.setor_id
WHERE s.empresa_id = @empresa_demo_id AND s.nome = 'Operacional' AND f.nome = 'Ana Souza';
INSERT INTO afastamento (funcionario_id, tipo, data_inicio, data_fim)
SELECT f.id, 'falta', DATE_ADD(CURDATE(), INTERVAL 3 DAY), DATE_ADD(CURDATE(), INTERVAL 3 DAY)
FROM funcionario f JOIN setor s ON s.id = f.setor_id
WHERE s.empresa_id = @empresa_demo_id AND s.nome = 'Manutenção' AND f.nome = 'Priscila Ferreira';
INSERT INTO afastamento (funcionario_id, tipo, data_inicio, data_fim)
SELECT f.id, 'ferias', DATE_ADD(CURDATE(), INTERVAL 14 DAY), DATE_ADD(CURDATE(), INTERVAL 23 DAY)
FROM funcionario f JOIN setor s ON s.id = f.setor_id
WHERE s.empresa_id = @empresa_demo_id AND s.nome = 'Logística' AND f.nome = 'Tatiane Gomes';
INSERT INTO afastamento (funcionario_id, tipo, data_inicio, data_fim)
SELECT f.id, 'outro', DATE_ADD(CURDATE(), INTERVAL 5 DAY), DATE_ADD(CURDATE(), INTERVAL 6 DAY)
FROM funcionario f JOIN setor s ON s.id = f.setor_id
WHERE s.empresa_id = @empresa_demo_id AND s.nome = 'Administrativo' AND f.nome = 'Priscila Freitas';

-- ---------------------------------------------------------------------
-- PARTE 6: conferência (aparece no resultado do Workbench).
-- Mostra a empresa criada, os logins de teste (senha pública de demo,
-- ver aviso no topo), funcionários por setor e o total, que deve ser
-- 150. Se o total vier diferente, algum passo acima falhou.
-- ---------------------------------------------------------------------
SELECT 'Empresa demo pronta' AS status, e.nome AS empresa, e.cnpj,
       'admin@horizonte.demo' AS login_admin, 'Demo@12345' AS senha_admin,
       'gestor@horizonte.demo' AS login_gestor, 'Demo@12345' AS senha_gestor
FROM empresa e WHERE e.id = @empresa_demo_id;

SELECT s.nome AS setor, COUNT(f.id) AS funcionarios
FROM setor s LEFT JOIN funcionario f ON f.setor_id = s.id AND f.ativo = TRUE
WHERE s.empresa_id = @empresa_demo_id
GROUP BY s.id, s.nome
ORDER BY funcionarios DESC, s.nome;

SELECT COUNT(*) AS total_funcionarios_demo
FROM funcionario f JOIN setor s ON s.id = f.setor_id
WHERE s.empresa_id = @empresa_demo_id AND f.ativo = TRUE;

-- Religa a proteção do Workbench nesta sessão (ver o SET do começo).
SET SQL_SAFE_UPDATES = 1;
