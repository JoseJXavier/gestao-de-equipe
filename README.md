# Gestão de Equipe — sistema de escalas de trabalho

> Escala automática, justa e explicável: o sistema monta a escala, mostra onde
> falta gente e explica cada alerta — sem tratar férias como erro.

Sistema completo de gestão de funcionários e escalas de trabalho, feito com
Node.js, Express, MySQL e HTML/CSS/JavaScript puro. Ele gera a escala de cada
setor respeitando disponibilidade, jornada, regime de trabalho, cobertura por
cargo/habilidade, férias, feriados e regras de descanso — e ainda cuida de
trocas de folga, substituições, mudança de horário, banco de horas, publicação
oficial da escala, auditoria e backup.

## O problema

Montar escala na mão, em planilha, é lento e injusto sem perceber: alguém
sempre pega mais fins de semana, a cobertura de um setor fica descoberta quando
alguém sai de férias, e ninguém sabe dizer por que uma semana fechou abaixo da
jornada. Troca de folga, substituição e mudança de horário viram remendo em
cima de remendo, e depois de alguns meses ninguém consegue auditar por que cada
dia ficou como ficou.

## O que o sistema faz

### Acesso e empresas

- Login por e-mail e senha, com cadastro de empresa por CNPJ (máscara e
  validação dos dígitos verificadores).
- **Empresas isoladas:** cada usuário pertence a uma empresa e só enxerga os
  dados dela; registro de outra empresa responde como "não encontrado".
- Papéis de **administrador** e **gestor**. O admin cria/desativa usuários,
  gera link de nova senha, baixa/restaura backup e vê a auditoria.
- "Esqueci minha senha" com link válido por 1 hora e de uso único, troca de
  senha encerrando as outras sessões e freio contra tentativas repetidas.

### Cadastros

- Setores, turnos (inclusive o que cruza a meia-noite, como 22h às 6h) e
  cobertura mínima/máxima de cada turno por dia da semana.
- Funcionários com cargo, habilidades, jornada semanal, regime de trabalho,
  tipo de escala e saldo inicial do banco de horas, com busca, filtros e
  paginação.
- Disponibilidade de cada pessoa por dia/turno ou escala fixa (ex.:
  administrativo seg–sex).
- **Requisito de cobertura por cargo/habilidade**: além do total do turno, dá
  para exigir, por exemplo, pelo menos 1 Eletricista ou 1 pessoa com
  Empilhadeira.
- Feriados nacionais (com importação automática do ano), estaduais, municipais
  e da empresa, com empresa fechada ou aberta.

### Geração automática da escala

- Monta a escala por setor e período respeitando disponibilidade, escala fixa,
  jornada, regime, cobertura, lotação máxima, requisitos de cargo/habilidade,
  férias, afastamentos, feriados e descanso entre turnos.
- Regimes **5x2, 6x1, 12x36 e personalizado**, com turno de 12h só para quem o
  regime permite e 12x36 alternando semanas de 36h/48h sem falso alerta.
- Distribui trabalho e folgas buscando equilíbrio, inclusive fins de semana, e
  mostra o **balanço de justiça** de cada pessoa no período.
- Separa **escala base** de **escala efetiva**: trocas e substituições ficam
  por cima da base, então depois das datas tudo volta ao normal sozinho.
- Avisa turno descoberto, requisito de cargo faltando e jornada abaixo da meta
  como **ponto de atenção**.
- Férias e feriado com empresa fechada reduzem a meta da semana, então não
  viram erro. Falta e outro afastamento não reduzem a meta automaticamente.
- **Grava o motivo de cada folga** (lotação máxima, regra do regime,
  distribuição, jornada completa, sem disponibilidade, feriado, afastamento),
  para auditar por que cada dia ficou como ficou.

### Operação do dia a dia

- Grade da escala colorida por turno, com busca/filtros e nome do funcionário
  clicável.
- Gerar cria um **rascunho versionado**; **publicar** guarda o snapshot oficial
  da versão, que continua disponível mesmo se um novo rascunho for gerado.
- Exportação em CSV para Excel (escala atual ou publicada) e impressão/PDF em
  layout paisagem.
- **Trocas de folga** com motivo, opções de troca e datas de volta, com
  aprovação/recusa/cancelamento.
- **Férias, faltas e afastamentos** com data, horário opcional e motivo —
  uma cirurgia das 14h às 18h afeta o turno da tarde, mas não apaga o da manhã.
- **Substituições** indicando quem pode cobrir cada dia, respeitando
  cargo/habilidades, regime, descanso, jornada e disponibilidade.
- **Mudança permanente de horário** simulada antes de aplicar: quem pode mudar
  sem afetar ninguém, quem exige realocação de colegas e quem não pode, com o
  motivo.
- Tela de **pendências**: turnos descobertos, requisitos faltando e ajustes que
  ficaram desatualizados depois de gerar a escala de novo.

### Tela do funcionário

- Resumo das semanas com horas, meta, meta ajustada, banco da semana e
  situação de cada semana.
- **Ponto de atenção clicável**, abrindo a conta completa: quanto falta, meta
  original e ajustada, motivos registrados e o dia a dia da semana.
- Calendário do **mês fechado** com turno, horário, folga e motivo, férias,
  afastamento, feriado, troca, substituição e dia sem escala.
- **Banco de horas** com saldo inicial, lançamentos manuais (crédito, débito,
  ajuste, feriado trabalhado, hora extra, folga compensatória), variação
  calculada da escala e saldo estimado.

## Diferenciais

- **Férias não são erro.** A meta semanal é ajustada descontando férias e
  feriado com empresa fechada. O que continua abaixo do limiar ajustado aparece
  como ponto de atenção, de propósito, para a gestão enxergar.
- **Alerta que se explica.** Nenhum selo vermelho sem explicação: o sistema
  mostra a conta e os motivos registrados na geração.
- **Cobertura por cargo e habilidade**, não só por setor: o substituto precisa
  poder fazer o trabalho, não só estar livre.
- **Regimes reais de trabalho** tratados como regra do sistema, não como
  exceção manual.
- **Código comentado em português simples**, arquivo por arquivo e função por
  função, para quem está aprendendo conseguir ler e entender o projeto.

## Stack e arquitetura

- **Back-end:** Node.js (>= 20) + Express, API REST organizada por área
  (`backend/routes`), regras e lógica em serviços testáveis
  (`backend/services`) e regras de regime em `backend/config/regras.js`.
- **Banco:** MySQL com InnoDB e `utf8mb4`; schema, migração idempotente e
  empresa demo em `database/`.
- **Front-end:** HTML, CSS e JavaScript puro, sem framework e sem etapa de
  build. As páginas são servidas pelo próprio Express.
- **Testes:** `node:test`, sem dependência extra, cobrindo regras de escala e
  segurança. O núcleo de regras é desacoplado do banco, então os testes rodam
  sem MySQL.
- **Dependências de produção:** apenas `express`, `mysql2` e `dotenv`.

```text
backend/
  server.js            servidor, cabeçalhos de segurança e rotas
  auth.js              senha (scrypt), sessão por cookie e escopo por empresa
  seguranca.js         CSRF por origem, freios de tentativa e validação de entrada
  auditoria.js         registro de quem fez o quê
  cnpj.js              validação dos dígitos do CNPJ
  db.js                conexão com o MySQL (consultas parametrizadas)
  config/regras.js     regras por regime (5x2, 6x1, 12x36, personalizado)
  services/            gerador, escala efetiva, trocas, substituições,
                       mudança de horário, compatibilidade, backup e validação
  routes/              endpoints da API por área
frontend/
  login.html           entrar, criar conta da empresa e recuperar senha
  index.html           página inicial com resumo da operação
  escala.html          grade, balanço, publicação, exportação e impressão
  cadastros.html       setores, turnos, funcionários, horários, cobertura,
                       feriados, usuários/segurança e auditoria
  ajustes.html         trocas, afastamentos/substituições, mudança de
                       horário e pendências
  funcionario.html     resumo das semanas, calendário do mês e banco de horas
  css/                 estilo compartilhado e estilo de cada página
  js/                  lógica de cada página (comum.js é compartilhado)
database/
  schema.sql                       cria o banco do zero (apaga o existente)
  migracao-pacote-completo.sql     atualiza banco antigo sem apagar dados
  empresa_demo_150.sql             empresa demo com 150 funcionários
  dados_exemplo.sql                exemplo pequeno e antigo (opcional)
  migracao-*.sql                   migrações antigas, só como histórico
scripts/               backup e restauração de empresa pela linha de comando
tests/                 testes automatizados e integração MySQL descartável
.github/               CI, CodeQL, varredura de segredos e Dependabot
```

## Como rodar

Pré-requisitos: Node.js 20 ou mais novo e MySQL rodando na máquina.

1. **Crie o banco.** No MySQL Workbench, abra `database/schema.sql` e execute.
   Ele **apaga e recria** o banco `gestao_equipe`, então só rode em banco novo
   ou descartável.
2. **(Opcional, recomendado para testar)** Execute
   `database/empresa_demo_150.sql`: cria a **Indústria Horizonte Demo Ltda**
   (CNPJ fictício `11.222.333/0001-81`) com **150 funcionários em 8 setores**,
   turnos, cobertura, disponibilidade, escala fixa e afastamentos próximos.
   Rodar o arquivo de novo reseta **só a empresa demo**.
3. **Configure o ambiente.** Copie o modelo e ajuste a senha do seu MySQL:

   ```powershell
   Copy-Item .env.example .env
   ```

   No Linux/macOS: `cp .env.example .env`. O `.env` real nunca vai para o Git.
4. **Instale as dependências:**

   ```powershell
   npm install
   ```

5. **Suba o servidor:**

   ```powershell
   npm run dev
   ```

   Deve aparecer `Servidor rodando em http://localhost:3000`.
6. **Abra** `http://localhost:3000` no navegador. Sem login, cai na tela de
   entrar. Use um login demo abaixo ou clique em **Criar conta da empresa**
   para cadastrar a sua (você nasce administrador dela).

### Logins da empresa demo (só para teste local)

| Papel | E-mail | Senha |
|---|---|---|
| Administrador | `admin@horizonte.demo` | `Demo@12345` |
| Gestor | `gestor@horizonte.demo` | `Demo@12345` |

> ⚠️ **Aviso importante:** esses logins são públicos, porque estão neste
> README. Eles servem só para testar localmente. Antes de qualquer uso real ou
> de expor o sistema na rede, **apague a empresa demo ou troque as senhas**.

### Já tinha o banco de uma versão anterior?

Não rode o `schema.sql` para atualizar, porque ele apaga tudo. Rode uma vez
`database/migracao-pacote-completo.sql` no Workbench: ela não apaga dados, pode
rodar de novo sem erro e garante tudo que esta versão precisa. As migrações
antigas (`migracao-login.sql`, `migracao-cnpj.sql`,
`migracao-afastamento-horario.sql`) ficaram no repositório só como histórico do
projeto e estão rotuladas como tal; a do pacote completo substitui todas.

## Variáveis de ambiente

O arquivo `.env.example` traz o modelo completo, só com valores de exemplo:

| Variável | Para que serve |
|---|---|
| `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Conexão com o MySQL |
| `PORT` | Porta do servidor (padrão 3000) |
| `NODE_ENV=production` | Liga o modo de produção |
| `APP_URL` | Endereço público, usado nos links de redefinição de senha |
| `TRUST_PROXY=1` | Confia no proxy reverso (Nginx/Caddy) para detectar HTTPS |
| `COOKIE_SECURE=1` | Cookie de sessão só trafega em HTTPS |
| `EMAIL_WEBHOOK_URL` / `EMAIL_WEBHOOK_TOKEN` | Envio opcional do link de nova senha por e-mail, via POST JSON para um provedor/automação seu |

Sem `EMAIL_WEBHOOK_URL`, o administrador gera o link de nova senha manualmente
em **Cadastros > Usuários e segurança**.

## Comandos

| Comando | O que faz |
|---|---|
| `npm run dev` | Sobe o servidor com reinício automático ao salvar |
| `npm start` | Sobe o servidor em modo normal (produção) |
| `npm test` | Roda os testes automatizados das regras e da segurança |
| `npm run test:mysql` | Teste de integração em banco MySQL descartável |
| `npm run audit:deps` | Auditoria de vulnerabilidades das dependências |
| `npm run backup` | Backup JSON de uma empresa pela linha de comando |
| `npm run restaurar` | Restauração de backup pela linha de comando |

## Testes

```powershell
npm test
```

Os testes cobrem meta ajustada por férias/feriado, regimes 12x36 e 6x1/48h,
requisito de cargo na cobertura, motivo da folga, substituição compatível,
feriados nacionais e proteções de segurança (validação de entrada, CSRF,
freio de tentativas, data real de calendário e validação de arquivo de
backup). Eles rodam sem MySQL e sem instalar nada além das dependências do
projeto.

Para testar contra MySQL real sem tocar no banco de uso, use um banco
descartável com `test` no nome:

```powershell
$env:TEST_DB_NAME='gestao_equipe_test'; $env:DB_USER='root'; $env:DB_PASSWORD='sua-senha'
npm run test:mysql
```

Ele aplica o schema só nesse banco de teste, gera uma escala 12x36, confere
motivos/rascunho e testa backup + restauração. Por segurança, recusa banco sem
`test` no nome.

## Segurança

Segurança faz parte do desenho do sistema. Resumo do que está implementado
(detalhes em [SECURITY.md](SECURITY.md)):

- Empresas isoladas, com filtro por empresa em todas as rotas.
- Senhas com hash scrypt + salt; sessão por cookie `HttpOnly`/`SameSite=Lax`
  guardando só o hash do token; cookie `Secure` e HSTS em produção HTTPS.
- Proteção contra CSRF conferindo a origem das alterações feitas pela API.
- Consultas ao MySQL parametrizadas, validação de entrada no servidor e limite
  de tamanho do corpo das requisições.
- Freio de tentativas em login, cadastro, troca de senha, restauração e
  recuperação de senha.
- Erros internos sem vazamento de detalhe técnico para a tela.
- Auditoria das ações principais e backup validado antes de restaurar.
- Segredos fora do Git: só `.env.example` público, `.env` real ignorado.
- **Verificações automáticas no GitHub:** CI com testes e `npm audit`, análise
  estática com **CodeQL**, varredura de segredos com **Gitleaks** e
  atualizações de dependências pelo **Dependabot**.

## Produção

Sirva o Node atrás de HTTPS (Nginx, Caddy ou o proxy da hospedagem), configure
`NODE_ENV=production`, `APP_URL`, `TRUST_PROXY=1` e `COOKIE_SECURE=1` no `.env`,
rode com `npm start` sob um gerenciador de processo e não exponha o MySQL
publicamente. Faça backup periódico pela tela (**Cadastros > Usuários e
segurança**) ou agendando `scripts/backup-empresa.js`. O arquivo de backup
contém hashes de senha: guarde como documento sigiloso.

## Status e limitações

Sistema completo de gestão de funcionários, em validação final no ambiente de
desenvolvimento. Os testes automatizados passam e o código passou por uma
varredura completa de erros, código morto e segurança, mas a validação do
pacote mais recente no MySQL real ainda está em andamento — por isso o teste de
integração em banco descartável existe e deve ser rodado antes de uso real.

Limitações conhecidas e próximos passos possíveis:

- Ainda não há portal para o próprio funcionário pedir troca/férias,
  notificações automáticas nem importação de funcionários por planilha.
- Permissões são só administrador/gestor, sem papéis granulares por setor.
- Jornada de 44h no regime 5x2 com turnos de 8h fecha 40h e aparece como ponto
  de atenção: para fechar 44h, use turno de 8h48, regime 6x1 ou ajuste a
  jornada cadastrada. Confirme regimes e jornadas com a contabilidade/jurídico
  da empresa; as regras ficam em `backend/config/regras.js`.
- O freio de tentativas fica em memória: reiniciar o servidor zera os
  contadores. Para escalar para vários servidores, ele precisaria ir para
  banco/Redis.
- A empresa demo demonstra bem o 5x2; demonstrar 6x1/12x36 nela é um ajuste
  futuro dos dados de exemplo.
