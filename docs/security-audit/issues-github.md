--- ISSUE 1 ---
# [Segurança] Páginas de /admin/marketing renderizam dados sem login (checagem só no layout)

**Labels sugeridas:** `security, severity:alta`

## Descrição
As páginas `/admin/marketing`, `/admin/marketing/emails`, `/admin/marketing/mensagens` e `/admin/marketing/historico` não chamam `requireAdmin`: a única checagem fica em `app/admin/marketing/layout.tsx`. No Next.js o layout não impede que o segmento da página rode e entre no payload RSC (guia oficial `authentication.md`, seção "Layouts and auth checks"), e `getMarketingData()` não confere quem chama.

Reproduzido no servidor de teste: um GET anônimo em `/admin/marketing/historico` devolve 200 com o `NEXT_REDIRECT` do layout **e** o conteúdo da página.

## Evidência
- `app/admin/marketing/layout.tsx:12` - `await requireAdmin("/admin/marketing");` (única checagem)
- `app/admin/marketing/page.tsx:21` - `await getMarketingData()`
- `app/admin/marketing/historico/page.tsx:28,44,134` - lê os clientes, filtra `?q=` por nome/e-mail/telefone e mostra `customer.name`
- `app/admin/marketing/channel-settings.tsx:24` - `await getMarketingData()`
- `app/_lib/marketing.ts:347-355` - `getMarketingData()` devolve templates, regras, envios e todos os clientes, sem conferir quem chama

## Impacto
Vazamento sem login de dados pessoais (nomes, e o filtro `?q=` serve para testar e-mail/telefone) e de toda a configuração de marketing. Só leitura: as Server Actions continuam protegidas.

## Sugestão de correção
- Chamar `await requireAdmin("/admin/marketing/...")` no começo de cada `page.tsx` de marketing.
- Mover a checagem de admin para dentro de `getMarketingData()` (padrão DAL).
- Teste de regressão: GET anônimo nas quatro rotas não traz o conteúdo da página.

## Critérios de aceite
- [ ] As quatro `page.tsx` de `/admin/marketing` chamam `requireAdmin`.
- [ ] `getMarketingData()` falha (forbidden) sem usuário admin.
- [ ] `curl` anônimo em `/admin/marketing/historico?q=a` não traz "Nenhum envio registrado" nem linhas de envio.
- [ ] Logado como barbeiro e como cliente, o HTML dessas rotas também não traz o conteúdo.
- [ ] `pnpm test` verde.
--- FIM ISSUE 1 ---

--- ISSUE 2 ---
# [Segurança] Barbeiro amplia o próprio escopo marcando e cancelando reserva para qualquer cliente

**Labels sugeridas:** `security, severity:media`

## Descrição
O barbeiro só deveria ver na ficha os clientes que atendeu ou cadastrou. Mas "Nova reserva" lista todos os clientes, `bookByAdmin` aceita qualquer cliente e datas passadas, e a regra da ficha conta qualquer reserva com ele, inclusive cancelada. Marcar e cancelar basta para abrir a ficha de qualquer cliente.

## Evidência
- `app/admin/agenda/nova/page.tsx:26-27` - barbeiro recebe `getCustomerPicklist()` (todos os clientes)
- `app/_lib/customers.ts:287-291` - picklist sem escopo
- `app/_lib/domain/bookings.ts:284,296,302` - data passada permitida e qualquer `customerId` com papel cliente
- `app/_lib/customers.ts:211` - `return byUser.has(u.id) || u.createdBy === scope.userId;` (qualquer reserva)
- `app/_lib/customers.ts:279-281` - `scopedCustomersSql` sem filtro de `cancelled_at`

## Impacto
O barbeiro passa a ver e-mail, observações internas e histórico, a editar nome/telefone/observação e a usar o chat com qualquer cliente do estúdio.

## Sugestão de correção
- No modo "ficha" e em `scopedCustomersSql`, contar só reservas realizadas (ou não canceladas).
- Recusar data passada em `bookByAdmin` quando `scope.all` for falso.
- Avaliar limitar a busca do barbeiro aos clientes do escopo dele (mais o cadastro de cliente novo).

## Critérios de aceite
- [ ] Teste: barbeiro marca e cancela uma reserva para um cliente de outro profissional e depois `getCustomer(id, scope)` devolve `null`.
- [ ] Teste: `bookByAdmin` com escopo de barbeiro e data passada falha com `validation`.
- [ ] `getChatCustomer` e `sendMessage` seguem a mesma regra (teste).
- [ ] `pnpm test` verde.
--- FIM ISSUE 2 ---

--- ISSUE 3 ---
# [Segurança] ADMIN_EMAILS concede admin a e-mail não verificado

**Labels sugeridas:** `security, severity:media`

## Descrição
`roleOf` promove a admin qualquer conta cujo e-mail esteja em `ADMIN_EMAILS`. O cadastro e a troca de e-mail não exigem confirmação, então quem cadastra (ou troca para) um e-mail da lista que ainda não tem conta vira admin.

**Condição:** `ADMIN_EMAILS` definido no ambiente e um dos e-mails listados sem conta (ou o dono mudou de e-mail). O README diz que a variável não é usada em produção; ela está no `.env.local` (banco dev, cópia da produção) e no `.env.test`.

## Evidência
- `app/_lib/roles.ts:22-29` - `if (user.role === "admin" || admins.includes(user.email)) return "admin";`
- `app/_lib/user-filters.ts:10` - mesma lista usada para filtrar equipe
- `app/_lib/domain/account.ts:72-102` - `registerCustomer` sem verificação de e-mail
- `app/_lib/domain/account.ts:105-126` - `updateOwnProfile` troca o e-mail sem verificação

## Impacto
Elevação de cliente anônimo a admin (todos os dados e configurações) enquanto a condição vale.

## Sugestão de correção
- Remover o atalho `ADMIN_EMAILS` (o papel já fica no banco, `role = admin`), ou
- Aceitá-lo só para contas com e-mail verificado e
- Avisar ou falhar na inicialização se `ADMIN_EMAILS` estiver definido com `NODE_ENV=production`.

## Critérios de aceite
- [ ] Cadastrar uma conta com um e-mail listado em `ADMIN_EMAILS` não dá acesso a `/admin` (teste).
- [ ] Trocar o próprio e-mail para um listado não dá acesso a `/admin` (teste).
- [ ] Confirmado na Vercel que `ADMIN_EMAILS` não existe em Production nem Preview.
- [ ] README atualizado.
--- FIM ISSUE 3 ---

--- ISSUE 4 ---
# [Segurança] Templates de e-mail aceitam href="{{variável}}" com valor controlado pelo cliente

**Labels sugeridas:** `security, severity:baixa`

## Descrição
`sanitizeHtml` aceita `href="{{nome}}"`. No envio, `renderHtmlTemplate` troca a variável pelo nome do cliente só com HTML escapado, sem validar o esquema. Um cliente chamado `javascript:alert(1)` faz o e-mail sair com `href="javascript:alert(1)"` (reproduzido com as funções do projeto).

**Condição:** um admin precisa criar um template com href de variável; a maioria dos clientes de e-mail bloqueia `javascript:`.

## Evidência
- `app/_lib/email-html.ts:34` - `SAFE_HREF` aceita `{{var}}`
- `app/_lib/email-html.ts:113-115` - `renderHtmlTemplate` sem validação de URL
- `app/_lib/marketing.ts:90-91,300-306` - valores vêm de `valuesFor(user, ...)`
- `app/_lib/marketing-template.ts:9-10` - `nome`/`primeiro_nome` são escolhidos pelo cliente

## Impacto
Link malicioso (phishing ou `javascript:`) dentro de um e-mail legítimo do estúdio.

## Sugestão de correção
- Em `href`, aceitar só `{{link_agendamento}}`; ou
- Depois da troca, validar o valor do `href` (https?:, mailto:, tel:) e descartar o atributo se não passar.

## Critérios de aceite
- [ ] Teste: template `<a href="{{nome}}">` com nome `javascript:alert(1)` não gera `href="javascript:`.
- [ ] Teste: `{{link_agendamento}}` continua funcionando em `href`.
- [ ] `pnpm test` verde.
--- FIM ISSUE 4 ---

--- ISSUE 5 ---
# [Segurança] Link de redefinição de senha registrado no log de produção sem Resend

**Labels sugeridas:** `security, severity:baixa`

## Descrição
Sem `RESEND_API_KEY`/`MARKETING_EMAIL_FROM`, `startPasswordReset` grava no log (inclusive em produção, via `console.error`) o link com o token válido.

## Evidência
- `app/_lib/password-reset.ts:45-49`
  ```ts
  const log = process.env.NODE_ENV === "production" ? console.error : console.info;
  log(`[redefinir-senha] E-mail não configurado. Link para ${user.email}: ${link}`);
  ```

## Impacto
Quem lê os logs da Vercel pode tomar qualquer conta, inclusive a de admin, enquanto o e-mail estiver mal configurado.

## Sugestão de correção
- Em produção, logar só "envio de redefinição falhou: provedor não configurado", sem link nem token.
- Opcional: falhar na inicialização se o provedor de e-mail faltar em produção.

## Critérios de aceite
- [ ] Com `NODE_ENV=production` e sem Resend, o log não contém `token=`.
- [ ] Em desenvolvimento o link continua aparecendo (comportamento atual preservado).
--- FIM ISSUE 5 ---

--- ISSUE 6 ---
# [Segurança] Higiene de segredos locais: .env com produção, cópias em .data/ e .playwright-cli fora do .gitignore

**Labels sugeridas:** `security, severity:informativa`

## Descrição
Agrupa dois achados informativos de higiene (nenhum segredo está no git nem no histórico):
1. A pasta local guarda em texto puro credenciais de produção e cópias de dados: `.env` (DATABASE_URL de produção, RESEND_API_KEY, VAPID_PRIVATE_KEY), `.env.local` (VERCEL_OIDC_TOKEN), `.data/env.local.antes-branch-dev` (644), `.data/backup-producao-2026-11-27-contas-teste.json` (644) e `.data/contas-teste-producao.txt` (contas já apagadas em 2026-12-17).
2. `.playwright-cli/` (472 logs de sessões do app) não está no `.gitignore`.

## Evidência
- `.gitignore:34` cobre `.env*`; `.vercelignore:2-4` cobre `.env*` e `.data`
- `.gitignore`: sem entrada `.playwright-cli/`

## Impacto
Vazamento da máquina ou de um backup dela expõe a produção; um `git add .` levaria os logs ao repositório.

## Sugestão de correção
- Apagar os arquivos obsoletos de `.data/` e `chmod 600` no que ficar.
- Tirar do `.env` local as credenciais de produção (puxar com `vercel env pull` só para migrar).
- Adicionar `.playwright-cli/` ao `.gitignore`.
- Trocar as senhas se houver dúvida sobre cópias da máquina.

## Critérios de aceite
- [ ] `.data/` sem `contas-teste-producao.txt`, `env.local.antes-branch-dev` e backup de produção (ou guardados com 600 fora do projeto).
- [ ] `git check-ignore .playwright-cli/x.log` confirma que está ignorado.
- [ ] `.env` local sem `DATABASE_URL` de produção.
--- FIM ISSUE 6 ---
