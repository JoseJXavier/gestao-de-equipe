-- =====================================================================
-- Dados de exemplo PEQUENOS (1 empresa, 2 setores, 11 funcionários)
--
-- *** OPCIONAL E ANTIGO: para testar o sistema hoje, prefira a
-- empresa_demo_150.sql, que já vem com login pronto e 150
-- funcionários. Este arquivo ficou como exemplo simples e legível de
-- como os dados se ligam (bom para ler e aprender), mas NÃO cria
-- usuário de login nem CNPJ. ***
--
-- QUANDO RODAR: só num banco recém-criado pelo schema.sql, ainda
-- vazio, e UMA vez só. Os ids aqui são fixos (empresa 1, setores 1 e
-- 2, funcionários 1 a 11): num banco que já tem dados, ele dá erro de
-- id repetido e pode deixar inserções pela metade. Se der erro, não
-- rode de novo por cima: recrie o banco com o schema.sql (que apaga
-- tudo) e escolha um dos dois exemplos, este OU a demo de 150.
-- Não apaga nada por conta própria, mas também não sabe se proteger
-- de um banco já ocupado.
--
-- O QUE CRIA:
--   Operação: turnos Manhã e Tarde, 2 pessoas por turno, todos os dias;
--             6 funcionários de 40h + 2 de 24h (1 só de manhã, 1 só de tarde)
--   Administrativo: turno Comercial, seg-sex, 3 pessoas com escala fixa
-- Todo mundo entra no regime padrão 5x2 e sem habilidades: este
-- exemplo é anterior a regime/habilidades/feriados e não exercita
-- essas partes.
--
-- COMO ENTRAR NO SISTEMA DEPOIS: como não há login aqui, crie sua
-- conta pela tela de login (isso cria outra empresa, vazia) e depois
-- ligue seu usuário à Empresa Exemplo, conferindo o id dela antes:
--   SELECT * FROM empresa;
--   UPDATE usuario SET empresa_id = 1 WHERE email = 'seu@email.com';
-- Dias da semana: 0 = domingo, 1 = segunda ... 6 = sábado.
-- =====================================================================
USE gestao_equipe;

-- A empresa de exemplo (sem CNPJ: é anterior a essa exigência) e os
-- dois setores dela. Ids fixos, por isso só funciona em banco vazio.
INSERT INTO empresa (id, nome) VALUES (1, 'Empresa Exemplo');
INSERT INTO setor (id, empresa_id, nome) VALUES (1, 1, 'Operação'), (2, 1, 'Administrativo');

-- Os turnos: Operação tem Manhã e Tarde; Administrativo, Comercial.
INSERT INTO turno (id, setor_id, nome, hora_inicio, hora_fim) VALUES
  (1, 1, 'Manhã', '06:00', '14:00'),
  (2, 1, 'Tarde', '14:00', '22:00'),
  (3, 2, 'Comercial', '08:00', '16:00');

-- Cobertura = quantas pessoas cada turno precisa em cada dia.
-- Operação: 2 por turno, todos os dias. O CROSS JOIN abaixo combina
-- cada turno (1 e 2) com cada dia da semana (0 a 6), gerando as 14
-- linhas de uma vez, em vez de escrever uma por uma.
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima)
SELECT 1, t.id, d.dia, 2
FROM (SELECT 1 AS id UNION SELECT 2) t
CROSS JOIN (SELECT 0 AS dia UNION SELECT 1 UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6) d;
-- Administrativo: mínimo de 2 pessoas de segunda (1) a sexta (5).
-- São 3 funcionários fixos para um mínimo de 2, de propósito: sobra
-- gente, e o turno aparece como preenchido com folga.
INSERT INTO cobertura (setor_id, turno_id, dia_semana, qtd_minima) VALUES
  (2, 3, 1, 2), (2, 3, 2, 2), (2, 3, 3, 2), (2, 3, 4, 2), (2, 3, 5, 2);

-- Os 11 funcionários (nomes fictícios). 'rotativa' = o sistema monta
-- a escala respeitando a disponibilidade; 'fixa' = sempre os mesmos
-- dias/turno, definidos na escala_fixa mais abaixo.
INSERT INTO funcionario (id, setor_id, nome, cargo, jornada_semanal, tipo_escala) VALUES
  (1, 1, 'Ana Souza',      'Operadora', 40, 'rotativa'),
  (2, 1, 'Bruno Lima',     'Operador',  40, 'rotativa'),
  (3, 1, 'Carla Mendes',   'Operadora', 40, 'rotativa'),
  (4, 1, 'Diego Alves',    'Operador',  40, 'rotativa'),
  (5, 1, 'Elisa Rocha',    'Operadora', 40, 'rotativa'),
  (6, 1, 'Fábio Costa',    'Operador',  40, 'rotativa'),
  (7, 1, 'Gabriela Nunes', 'Operadora', 24, 'rotativa'),
  (8, 1, 'Hugo Ribeiro',   'Operador',  24, 'rotativa'),
  (9, 2, 'Irene Duarte',   'Analista',  40, 'fixa'),
  (10, 2, 'João Teixeira', 'Analista',  40, 'fixa'),
  (11, 2, 'Karina Dias',   'Assistente', 40, 'fixa');

-- Disponibilidade dos rotativos: em quais dias/turnos cada um PODE
-- trabalhar. Funcionários 1 a 6: qualquer turno, todos os dias
-- (o CROSS JOIN combina pessoa x dia x turno: 6 x 7 x 2 = 84 linhas).
INSERT INTO disponibilidade (funcionario_id, dia_semana, turno_id)
SELECT f.id, d.dia, t.id
FROM (SELECT 1 AS id UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6) f
CROSS JOIN (SELECT 0 AS dia UNION SELECT 1 UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6) d
CROSS JOIN (SELECT 1 AS id UNION SELECT 2) t;
-- Gabriela (7) só pode de manhã e Hugo (8) só à tarde: é assim que
-- se registra uma restrição de horário de uma pessoa.
INSERT INTO disponibilidade (funcionario_id, dia_semana, turno_id)
SELECT 7, d.dia, 1 FROM (SELECT 0 AS dia UNION SELECT 1 UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6) d;
INSERT INTO disponibilidade (funcionario_id, dia_semana, turno_id)
SELECT 8, d.dia, 2 FROM (SELECT 0 AS dia UNION SELECT 1 UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5 UNION SELECT 6) d;

-- Escala fixa do Administrativo: os 3 trabalham de segunda a sexta
-- no turno Comercial, sem o sistema precisar montar nada.
INSERT INTO escala_fixa (funcionario_id, dia_semana, turno_id)
SELECT f.id, d.dia, 3
FROM (SELECT 9 AS id UNION SELECT 10 UNION SELECT 11) f
CROSS JOIN (SELECT 1 AS dia UNION SELECT 2 UNION SELECT 3 UNION SELECT 4 UNION SELECT 5) d;

-- Conferência: quantos funcionários ficaram em cada setor
-- (esperado: Operação 8, Administrativo 3).
SELECT s.nome AS setor, COUNT(f.id) AS funcionarios
FROM setor s LEFT JOIN funcionario f ON f.setor_id = s.id
WHERE s.empresa_id = 1
GROUP BY s.id, s.nome
ORDER BY s.id;
