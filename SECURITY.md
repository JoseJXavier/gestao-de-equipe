# Segurança

O Gestão de Equipe lida com dados de funcionários e escalas de empresas, então
segurança faz parte do desenho do sistema, não é um acessório.

## Proteções implementadas

- **Empresas isoladas:** cada usuário pertence a uma empresa e as rotas filtram
  os dados por essa empresa; registro de outra empresa responde como não encontrado.
- **Senhas com hash:** senhas nunca são guardadas em texto puro; o sistema usa
  scrypt com salt individual.
- **Sessão protegida:** cookie `HttpOnly` e `SameSite=Lax`; no banco fica só o
  hash do token de sessão. Em produção com HTTPS, o cookie também sai `Secure`.
- **Recuperação de senha segura:** link válido por 1 hora, de uso único, com só
  o hash do token guardado no banco.
- **Freio de tentativas:** login, cadastro de empresa, troca de senha,
  restauração de backup e pedidos de redefinição têm limite de tentativas.
- **Proteção contra CSRF:** além do cookie `SameSite=Lax`, toda alteração feita
  pela API confere se o pedido veio do próprio site (`Origin`/`Sec-Fetch-Site`).
- **Entrada validada e corpo limitado:** tipos, tamanhos, datas reais e períodos
  são conferidos no servidor; o corpo JSON é limitado (limite maior só na
  restauração de backup, que recebe o arquivo inteiro).
- **Erro sem vazamento:** falhas internas devolvem mensagem genérica para a tela;
  o detalhe técnico fica só no log do servidor.
- **Consultas parametrizadas:** o acesso ao MySQL usa parâmetros separados do
  comando SQL, reduzindo o risco de SQL injection.
- **Auditoria:** ações importantes registram quem fez, quando e em qual empresa.
- **Backup com cuidado:** a restauração exige administrador, confirmação textual
  e senha atual, e o arquivo inteiro é validado antes de qualquer dado ser
  apagado. Arquivos de backup contêm hashes de senha e devem ser tratados
  como sigilosos.
- **Segredos fora do Git:** o repositório traz só `.env.example`, com valores de
  exemplo. O `.env` real é ignorado pelo `.gitignore`.
- **Verificações automáticas no GitHub:** testes em CI, auditoria de dependências
  com `npm audit`, análise CodeQL, varredura de segredos com Gitleaks e
  atualizações de dependências pelo Dependabot.

## Empresa demo

A empresa demo e seus logins existem só para teste local e demonstração.
Antes de qualquer uso real ou publicação do sistema rodando, apague a empresa
demo ou troque as senhas dela.

## Como relatar uma vulnerabilidade

Se encontrar uma falha de segurança, não abra uma issue pública com detalhes
exploráveis. Use o recurso de relato privado de vulnerabilidades do GitHub
(Security > Report a vulnerability), quando estiver habilitado no repositório,
descrevendo o impacto e os passos para reproduzir sem expor dados reais.
