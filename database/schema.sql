-- =====================================================================
-- Gestão de equipe - banco de dados COMPLETO, do zero (MySQL)
--
-- QUANDO RODAR: só na instalação nova, ou quando quiser apagar tudo e
-- recomeçar do zero. É o primeiro arquivo de um banco novo.
-- NÃO rode para "atualizar" um banco que já tem dados: para isso existe
-- a migracao-pacote-completo.sql, que não apaga nada.
--
-- O QUE FAZ: APAGA o banco "gestao_equipe" inteiro (se existir, com
-- todas as empresas, usuários e escalas dentro dele) e cria de novo,
-- vazio, com as 22 tabelas do sistema. Não cria nenhuma empresa nem
-- login: depois dele, ou você cria sua conta pela tela de login, ou
-- roda a empresa_demo_150.sql para testar com a empresa fictícia.
--
-- PRÉ-REQUISITOS: MySQL instalado e rodando. O nome do banco é fixo
-- (gestao_equipe) e precisa ser o mesmo configurado no backend.
-- Se já houver dados que importam, faça backup ANTES: depois do DROP
-- abaixo não tem desfazer.
--
-- COMO RODAR: abra este arquivo no MySQL Workbench e clique no raio
-- (Execute). No fim, um SHOW TABLES lista as tabelas criadas.
--
-- COMO LER ESTE ARQUIVO (para quem está começando):
-- - Cada CREATE TABLE cria uma "planilha" do banco, com colunas.
-- - PRIMARY KEY é o número de identidade da linha (id), único.
-- - FOREIGN KEY é uma ligação: "este campo aponta para uma linha de
--   outra tabela" (ex.: setor.empresa_id aponta para empresa.id).
--   O banco bloqueia apagar o pai enquanto existir filho ligado.
-- - NOT NULL = campo obrigatório. NULL = pode ficar vazio.
-- - ENUM = lista fechada de valores aceitos (ex.: 'admin' ou 'gestor').
-- - UNIQUE = não pode repetir (ex.: dois usuários com o mesmo e-mail).
-- - ENGINE=InnoDB no fim de cada tabela é o motor que respeita essas
--   ligações; utf8mb4 é a codificação que aceita acentos e emoji.
--
-- Dias da semana em todo o sistema: 0 = domingo, 1 = segunda,
-- 2 = terça, 3 = quarta, 4 = quinta, 5 = sexta, 6 = sábado.
-- =====================================================================

-- PERIGO: apaga o banco inteiro, se ele já existir.
DROP DATABASE IF EXISTS gestao_equipe;
-- Cria o banco vazio, já com suporte completo a acentos (utf8mb4).
CREATE DATABASE gestao_equipe CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
-- Daqui para baixo, tudo é criado dentro deste banco.
USE gestao_equipe;

-- Cada empresa que usa o sistema. Tudo o mais (setores, usuários,
-- feriados) pertence a uma empresa, e uma empresa não enxerga a outra.
CREATE TABLE empresa (
  id INT AUTO_INCREMENT PRIMARY KEY,  -- número automático: 1, 2, 3...
  nome VARCHAR(120) NOT NULL,
  -- CNPJ formatado (00.000.000/0001-00). Pode ficar vazio no banco para
  -- empresas antigas, mas o cadastro pela tela exige e valida. O índice
  -- único impede duas empresas com o mesmo CNPJ (vários vazios podem).
  cnpj VARCHAR(18) NULL,
  UNIQUE KEY uq_empresa_cnpj (cnpj)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Quem entra no sistema. Cada usuário pertence a UMA empresa e só enxerga
-- os dados dela. A senha fica como hash scrypt com salt (nunca em texto puro).
CREATE TABLE usuario (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,             -- a empresa deste usuário
  nome VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,  -- é o login; único no sistema todo
  senha_hash VARCHAR(255) NOT NULL,    -- só o hash scrypt, nunca a senha
  papel ENUM('admin','gestor') NOT NULL DEFAULT 'gestor',
  ativo BOOLEAN NOT NULL DEFAULT TRUE, -- FALSE = login bloqueado
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (empresa_id) REFERENCES empresa(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sessões de login. No banco fica só o HASH do token do cookie:
-- vazar esta tabela não entrega acesso a ninguém.
CREATE TABLE sessao (
  token_hash CHAR(64) PRIMARY KEY,  -- hash do token guardado no cookie
  usuario_id INT NOT NULL,
  criada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expira_em DATETIME NOT NULL,      -- depois desta data/hora, não vale mais
  FOREIGN KEY (usuario_id) REFERENCES usuario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Setor da empresa (Operacional, Administrativo...). A escala é
-- montada setor por setor: cada funcionário pertence a um setor.
CREATE TABLE setor (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  nome VARCHAR(80) NOT NULL,
  FOREIGN KEY (empresa_id) REFERENCES empresa(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Turnos do setor (ex.: Manhã 06:00-14:00). Turno da noite pode
-- atravessar a meia-noite: 22:00-06:00 significa que termina no dia
-- seguinte, e o sistema trata isso.
CREATE TABLE turno (
  id INT AUTO_INCREMENT PRIMARY KEY,
  setor_id INT NOT NULL,
  nome VARCHAR(50) NOT NULL,
  hora_inicio TIME NOT NULL,
  hora_fim TIME NOT NULL,
  FOREIGN KEY (setor_id) REFERENCES setor(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Funcionamento do setor: em quais dias cada turno existe e quantas pessoas
-- ele precisa. qtd_maxima é opcional (lotação máxima); sem ela, o turno é
-- considerado "preenchido" quando atinge o mínimo.
CREATE TABLE cobertura (
  id INT AUTO_INCREMENT PRIMARY KEY,
  setor_id INT NOT NULL,
  turno_id INT NOT NULL,
  dia_semana TINYINT NOT NULL,        -- 0 = domingo ... 6 = sábado
  qtd_minima INT NOT NULL DEFAULT 1,  -- mínimo de pessoas nesse turno/dia
  qtd_maxima INT NULL,                -- máximo (vazio = sem limite definido)
  UNIQUE (turno_id, dia_semana),      -- uma regra por turno e dia da semana
  FOREIGN KEY (setor_id) REFERENCES setor(id),
  FOREIGN KEY (turno_id) REFERENCES turno(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Funcionário que entra na escala (não é usuário de login: quem só
-- trabalha na escala não precisa de conta no sistema).
CREATE TABLE funcionario (
  id INT AUTO_INCREMENT PRIMARY KEY,
  setor_id INT NOT NULL,
  nome VARCHAR(120) NOT NULL,
  cargo VARCHAR(80),                   -- ex.: Operador, Eletricista
  habilidades VARCHAR(500) NULL,       -- separadas por vírgula: Empilhadeira, NR-35, Solda
  regime ENUM('5x2','6x1','12x36','personalizado') NOT NULL DEFAULT '5x2',
  jornada_semanal INT NOT NULL,        -- horas por semana: 40, 42, 44, 48...
  tipo_escala ENUM('fixa','rotativa') NOT NULL,  -- fixa = ex.: administrativo seg-sex; rotativa = o sistema monta
  banco_horas_saldo_inicial DECIMAL(8,2) NOT NULL DEFAULT 0,  -- saldo que já existia antes do sistema
  ativo BOOLEAN NOT NULL DEFAULT TRUE, -- FALSE = fora das próximas escalas
  FOREIGN KEY (setor_id) REFERENCES setor(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Escala FIXA: dias e turno que o funcionário sempre trabalha
-- (uma linha por dia da semana; dia sem linha = folga fixa).
CREATE TABLE escala_fixa (
  funcionario_id INT NOT NULL,
  dia_semana TINYINT NOT NULL,
  turno_id INT NOT NULL,
  PRIMARY KEY (funcionario_id, dia_semana),
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id),
  FOREIGN KEY (turno_id) REFERENCES turno(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Disponibilidade dos rotativos: em quais dias/turnos PODEM trabalhar.
-- O gerador de escala só coloca a pessoa onde existe linha aqui.
CREATE TABLE disponibilidade (
  funcionario_id INT NOT NULL,
  dia_semana TINYINT NOT NULL,
  turno_id INT NOT NULL,
  PRIMARY KEY (funcionario_id, dia_semana, turno_id),
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id),
  FOREIGN KEY (turno_id) REFERENCES turno(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Escala BASE gerada pelo sistema, um registro por funcionário e dia
-- (turno_id vazio = folga). Trocas e substituições ficam por cima dela,
-- sem apagar a base: é assim que dá para voltar atrás.
CREATE TABLE escala (
  id INT AUTO_INCREMENT PRIMARY KEY,
  funcionario_id INT NOT NULL,
  data DATE NOT NULL,
  turno_id INT NULL,                   -- vazio = folga neste dia
  UNIQUE (funcionario_id, data),       -- um registro por pessoa e dia
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id),
  FOREIGN KEY (turno_id) REFERENCES turno(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Trocas de folga: ficam POR CIMA da escala base. Passadas as datas, vale a base de novo.
--   em data_solicitante: o solicitante folga e o substituto assume o turno dele
--   em data_substituto:  o substituto folga e o solicitante assume o turno dele
CREATE TABLE troca (
  id INT AUTO_INCREMENT PRIMARY KEY,
  solicitante_id INT NOT NULL,
  substituto_id INT NOT NULL,
  data_solicitante DATE NOT NULL,
  data_substituto DATE NOT NULL,
  motivo VARCHAR(255) NOT NULL,        -- por que a troca foi pedida
  status ENUM('pendente','aprovada','recusada','cancelada') NOT NULL DEFAULT 'pendente',
  criada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decidida_em DATETIME NULL,           -- quando foi aprovada/recusada
  FOREIGN KEY (solicitante_id) REFERENCES funcionario(id),
  FOREIGN KEY (substituto_id) REFERENCES funcionario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Férias, falta ou afastamento programado. Sem horário = dias
-- inteiros; com hora_inicio/hora_fim (ex.: cirurgia 14h-18h), só o
-- turno que encosta naquele horário é afetado.
CREATE TABLE afastamento (
  id INT AUTO_INCREMENT PRIMARY KEY,
  funcionario_id INT NOT NULL,
  tipo ENUM('ferias','falta','outro') NOT NULL,
  data_inicio DATE NOT NULL,
  data_fim DATE NOT NULL,
  hora_inicio TIME NULL,
  hora_fim TIME NULL,
  motivo VARCHAR(255) NULL,
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Quem cobre quem em um dia de férias/falta. Um dia por registro:
-- férias de 10 dias cobertas pela mesma pessoa geram 10 linhas.
CREATE TABLE substituicao (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ausente_id INT NOT NULL,
  substituto_id INT NOT NULL,
  data DATE NOT NULL,
  motivo VARCHAR(255),
  criada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (ausente_id, data),
  FOREIGN KEY (ausente_id) REFERENCES funcionario(id),
  FOREIGN KEY (substituto_id) REFERENCES funcionario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Histórico de mudanças permanentes de horário (a pessoa trocou de
-- turno de vez, não é uma troca de um dia só).
CREATE TABLE mudanca_horario (
  id INT AUTO_INCREMENT PRIMARY KEY,
  funcionario_id INT NOT NULL,
  turno_novo_id INT NOT NULL,
  realocado_id INT NULL,          -- colega que foi para o horário antigo
  aplicada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id),
  FOREIGN KEY (turno_novo_id) REFERENCES turno(id),
  FOREIGN KEY (realocado_id) REFERENCES funcionario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Requisito de cargo/habilidade dentro de uma cobertura.
-- Ex.: turno Manhã seg-sex precisa de 5 pessoas no total e pelo menos
-- 1 do cargo Eletricista / com habilidade Empilhadeira.
CREATE TABLE cobertura_requisito (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cobertura_id INT NOT NULL,
  cargo VARCHAR(80) NOT NULL DEFAULT '',       -- vazio = requisito não é por cargo
  habilidade VARCHAR(80) NOT NULL DEFAULT '',  -- vazio = requisito não é por habilidade
  qtd_minima INT NOT NULL DEFAULT 1,
  UNIQUE (cobertura_id, cargo, habilidade),
  -- ON DELETE CASCADE: apagou a cobertura, os requisitos dela vão junto.
  FOREIGN KEY (cobertura_id) REFERENCES cobertura(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Feriados da empresa. empresa_fechada = ninguém é escalado e a meta da
-- semana é reduzida; empresa aberta = trabalha normal e as horas do
-- feriado aparecem separadas no resumo/banco de horas.
CREATE TABLE feriado (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  data DATE NOT NULL,
  nome VARCHAR(120) NOT NULL,
  tipo ENUM('nacional','estadual','municipal','empresa') NOT NULL DEFAULT 'empresa',
  empresa_fechada BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (empresa_id, data),  -- um feriado por empresa e dia
  FOREIGN KEY (empresa_id) REFERENCES empresa(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Motivo registrado de cada folga gerada, gravado na hora de gerar.
-- É isso que permite à tela explicar "por que fulano folgou?" sem
-- adivinhar depois.
CREATE TABLE escala_motivo_folga (
  funcionario_id INT NOT NULL,
  data DATE NOT NULL,
  codigo VARCHAR(50) NOT NULL,    -- código curto do motivo (uso do sistema)
  detalhe VARCHAR(500) NOT NULL,  -- texto do motivo, para mostrar na tela
  gerado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (funcionario_id, data),
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Publicação versionada da escala: gerar cria um rascunho; publicar
-- guarda uma foto (snapshot) da escala daquele período, que não muda
-- mais. Cada nova publicação do mesmo período vira uma versão nova.
CREATE TABLE escala_publicacao (
  id INT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  setor_id INT NOT NULL,
  inicio DATE NOT NULL,
  fim DATE NOT NULL,
  status ENUM('rascunho','publicada','arquivada') NOT NULL DEFAULT 'rascunho',
  versao INT NOT NULL,            -- 1, 2, 3... para o mesmo setor/período
  observacao VARCHAR(255) NULL,
  criada_por INT NULL,            -- usuário que criou (vazio se ele for apagado)
  publicada_por INT NULL,         -- usuário que publicou
  criada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  publicada_em DATETIME NULL,
  UNIQUE (setor_id, inicio, fim, versao),
  FOREIGN KEY (empresa_id) REFERENCES empresa(id),
  FOREIGN KEY (setor_id) REFERENCES setor(id),
  FOREIGN KEY (criada_por) REFERENCES usuario(id) ON DELETE SET NULL,
  FOREIGN KEY (publicada_por) REFERENCES usuario(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
-- As linhas da foto publicada: quem trabalhou/folgou em cada dia.
CREATE TABLE escala_publicada_item (
  publicacao_id INT NOT NULL,
  funcionario_id INT NOT NULL,
  data DATE NOT NULL,
  turno_id INT NULL,              -- vazio = folga naquele dia
  origem VARCHAR(30) NOT NULL DEFAULT 'base',  -- de onde veio: base, troca, substituição...
  PRIMARY KEY (publicacao_id, funcionario_id, data),
  FOREIGN KEY (publicacao_id) REFERENCES escala_publicacao(id) ON DELETE CASCADE,
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id),
  FOREIGN KEY (turno_id) REFERENCES turno(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Banco de horas: lançamentos manuais (crédito/débito/ajuste). A variação
-- calculada da escala aparece separada na tela do funcionário.
CREATE TABLE banco_horas_lancamento (
  id INT AUTO_INCREMENT PRIMARY KEY,
  funcionario_id INT NOT NULL,
  data DATE NOT NULL,
  horas DECIMAL(8,2) NOT NULL,  -- positivo credita, negativo debita
  tipo ENUM('credito','debito','ajuste','feriado','hora_extra','folga_compensatoria') NOT NULL DEFAULT 'ajuste',
  motivo VARCHAR(255) NULL,
  criado_por INT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (funcionario_id) REFERENCES funcionario(id),
  FOREIGN KEY (criado_por) REFERENCES usuario(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tokens de redefinição de senha ("esqueci minha senha"). Só o hash
-- fica no banco, vale por 1 hora e só pode ser usado uma vez.
CREATE TABLE redefinicao_senha (
  token_hash CHAR(64) PRIMARY KEY,
  usuario_id INT NOT NULL,
  expira_em DATETIME NOT NULL,
  usado_em DATETIME NULL,  -- preenchido quando o token é usado
  criada_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Auditoria das ações importantes: quem fez, o quê, quando e em qual
-- empresa. Nome/e-mail ficam copiados aqui para o registro continuar
-- legível mesmo se o usuário for apagado depois.
CREATE TABLE auditoria (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  empresa_id INT NOT NULL,
  usuario_id INT NULL,
  usuario_nome VARCHAR(120) NULL,
  usuario_email VARCHAR(190) NULL,
  acao VARCHAR(80) NOT NULL,       -- ex.: escala.publicar, funcionario.criar
  entidade VARCHAR(80) NULL,       -- o que foi mexido (funcionario, troca...)
  entidade_id VARCHAR(80) NULL,    -- id do que foi mexido
  detalhes TEXT NULL,
  ip VARCHAR(80) NULL,             -- endereço de onde veio a ação
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Índices = atalhos de busca, para a tela de auditoria não ficar lenta.
  INDEX idx_auditoria_empresa_data (empresa_id, criado_em),
  INDEX idx_auditoria_acao (empresa_id, acao),
  FOREIGN KEY (empresa_id) REFERENCES empresa(id),
  FOREIGN KEY (usuario_id) REFERENCES usuario(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conferência: lista as tabelas criadas (devem ser 22). Se alguma
-- faltar, algum comando acima deu erro: leia a mensagem do Workbench
-- antes de tentar de novo, porque rodar este arquivo outra vez apaga
-- o banco de novo.
SHOW TABLES;
