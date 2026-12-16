# Otimização do acesso ao banco — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O site aguentar 17 agendamentos, ~20 conversas e ~500 acessos por dia, com pessoas usando ao mesmo tempo, sem lentidão e dentro dos limites do Neon. Cada ação passa a ler e gravar só as linhas que precisa, e não o banco inteiro.

**Por quê:** `app/doc/RELATORIO_CAPACIDADE.md` (15/12/2026):
- com o código atual, o tráfego grátis do Neon (5 GB por mês) acaba em ~2 semanas desse movimento;
- uma gravação leva ~10 s com 3 meses de dados;
- num pico de 20 pessoas, até uma consulta simples espera minutos, porque as gravações seguram as conexões na fila da trava única.

O Postgres não é o gargalo: monta 1 ano de dados em 0,3 s.

**Architecture:** O formato `Db` e as regras de negócio continuam. Muda só o caminho até o banco:
- leituras usam `readParts` (já existe em `app/_lib/db.ts`) ou consultas Drizzle diretas com `where`;
- gravações das ações frequentes usam `insert`/`update` da linha, numa transação curta;
- a trava única `pg_advisory_xact_lock(7243001)` só continua nas ações raras do admin;
- o agendamento passa a travar por profissional e dia.

**Tech Stack:** Next.js 16 (App Router, server actions), Drizzle + Neon Postgres (pooler), `node:test` com `tsx`, Vercel.

## Global Constraints

- Uma branch por tarefa (ou grupo pequeno) a partir de `homolog`. Merge em `homolog`; `main` só com o OK do dono, porque publica o site (memória "fluxo-homolog").
- Antes de escrever código Next, ler o guia em `node_modules/next/dist/docs/` (`app/doc/AGENTS.md`).
- Testes: `pnpm test` (banco de teste, `.env.test`, ~20 min). Migração nova: `pnpm test:migrate` no teste, depois no `dev`, e **na produção antes do push** na `main`.
- **Comportamento igual:** cada função reescrita tem que devolver o mesmo resultado que a versão com `readDb`/`updateDb`. Usar o mesmo padrão de `tests/read-parts.test.ts`: montar um cenário, comparar a função nova com o cálculo antigo sobre `readDb()`.
- Avisos do sino e Web Push: hoje `updateDb` detecta avisos novos e chama `schedulePush`. Ao trocar uma gravação por `insert` direto, a função tem que chamar o envio ao celular do aviso criado. Não pode sumir nenhum aviso.
- Medir antes e depois com o teste de carga (Task 9). As metas estão em cada tarefa.

## Ordem e impacto

| # | Tarefa | Ganho | Esforço |
|---|---|---|---|
| 1 | Rotina de lembretes | −25% do tráfego; banco dorme à noite | pequeno |
| 2 | E-mails do sistema | −8% do tráfego | pequeno |
| 3 | Região das funções na Vercel | −~0,25 s por tela | configuração |
| 4 | Índices | base para as tarefas 5 a 8 | pequeno |
| 5 | Chat e sino com gravação direta | −~45% do tráfego; fim da fila no chat | médio |
| 6 | Agendamento com gravação direta e trava por profissional e dia | fim da fila no agendamento | grande |
| 7 | Login, cadastro e senha | login sem ler tudo | pequeno |
| 8 | Telas do admin com filtro e páginas | telas em < 1 s com qualquer volume | médio |
| 9 | Teste de carga de verificação | prova que as metas foram atingidas | pequeno |
| 10 | Planos dos serviços | dentro dos limites | decisão do dono |

---

### Task 1: Rotina de lembretes

**Hoje:** `runReminders` (`app/_lib/reminders.ts:79-80`) roda a cada 15 min (`vercel.json`, schedule `lembretes`). Faz `readDb()` inteiro só para ver se o lembrete está ligado e, se estiver, `updateDb` inteiro para achar e marcar as reservas. São 96 leituras completas por dia, mesmo com o lembrete desligado, e o banco acorda de madrugada.

**Files:** `app/_lib/reminders.ts`, `app/api/lembretes/executar/route.ts`, `vercel.json`, `tests/reminders.test.ts`

- [ ] Ler só a configuração: `readParts({}, ["reminder"])`. Desligado: retorna `{ sent: 0 }` sem mais nenhuma consulta.
- [ ] Ligado: buscar só as candidatas, com `cancelled_at is null`, `reminder_sent_at is null` e `date` entre hoje e amanhã. Juntar serviço e profissional pelo catálogo (`getCatalog`).
- [ ] Marcar com `update reservations set reminder_sent_at = $agora where id = any($ids) and reminder_sent_at is null returning id`. O `returning` garante que duas rodadas simultâneas não mandam o lembrete duas vezes, sem trava global.
- [ ] Rodar só entre 07:00 e 21:00 de São Paulo: no `vercel.json` (`schedule` com faixa de horas) ou na rota (sair cedo fora da faixa). Conferir antes se algum horário de atendimento + antecedência cai fora da faixa. Se cair, ampliar a faixa.
- [ ] Testes: os de `tests/reminders.test.ts` passam sem mudança de comportamento. Novo teste: com o lembrete desligado, nenhuma consulta além da configuração.

**Meta:** rodada com lembrete desligado < 50 ms e < 1 KB de tráfego.

### Task 2: E-mails do sistema

**Hoje:** cada envio em `app/_lib/email-templates/send.ts` faz `readDb()` inteiro: boas-vindas (69), confirmação (83), cancelamento (110), remarcação (137), lembrete (154) e senha (175). A falha de envio grava o aviso com `updateDb` (40).

**Files:** `app/_lib/email-templates/send.ts`, `app/_lib/email-templates/preview.ts`, `tests/` dos e-mails

- [ ] Função `readEmailContext({ userId, reservationIds? })`: com `readParts`, ler só o usuário, as reservas pedidas, o catálogo e as configurações `studio` e `systemEmails`.
- [ ] Trocar os seis `readDb()` por ela.
- [ ] Aviso de falha: `insert` direto do aviso (ver as regras de aviso na Task 5).
- [ ] Testes: os HTML e textos gerados ficam idênticos aos de antes. Comparar a saída nova com a versão do `readDb` num cenário com 2 reservas.

**Meta:** cada envio lê < 10 KB do banco.

### Task 3: Região das funções na Vercel

**Hoje:** as funções rodam em `iad1` (Washington; `vercel inspect` em 15/12) e o banco fica em `sa-east-1` (São Paulo). Cada consulta faz ida e volta entre continentes (~120 ms).

**Files:** `vercel.json`

- [ ] Adicionar `"regions": ["gru1"]` no `vercel.json`, ou mudar em Project Settings → Functions. O Hobby permite escolher uma região.
- [ ] Depois do deploy: `vercel inspect <url>` mostra `[gru1]`, e o cabeçalho `x-vercel-id` mostra `gru1::gru1`.
- [ ] Medir `/agendamento` com `curl -w %{time_starttransfer}` antes e depois. Em 15/12 eram ~0,6 s.

**Meta:** telas que consultam o banco ~0,25 s mais rápidas.

### Task 4: Índices

**Files:** `app/_lib/db-schema.ts`, nova migração `drizzle/0013_*.sql` (a `0012` é a que apaga as colunas `professional`), `drizzle/meta/*`

- [ ] `messages(customer_id, created_at)`: abrir conversa pelas últimas mensagens e paginar.
- [ ] Índice parcial `messages(customer_id) where read_at is null`: contadores de não lidas.
- [ ] Índice parcial `reservations(professional_id, date) where cancelled_at is null`: agenda do barbeiro e conferência de conflito.
- [ ] `sessions(user_id)`: hoje o login apaga as sessões vencidas do usuário (`app/_lib/sessions.ts:24`) percorrendo a tabela toda.
- [ ] Migração: teste → `dev` → produção antes do push.
- [ ] Conferir com `explain` que as consultas das Tasks 5 a 8 usam os índices.

### Task 5: Chat e sino com gravação direta

**Hoje:** é a maior fonte de gravações (~120 mensagens por dia mais as marcações de lida). Cada uma é `updateDb` inteiro:
- `addMessage` (`app/_lib/chat.ts:74`), `markConversationRead` (108) e `markReadByCustomer` (139);
- `markBellItemRead` e `markBellSeen` (`app/_lib/notifications.ts:226` e `245`).

Leituras inteiras: `getConversations` (27), `getMessages` (54) e `getUnreadCount` sem `preloaded` (101).

**Files:** `app/_lib/chat.ts`, `app/_lib/notifications.ts`, `app/_lib/db.ts`, `tests/chat.test.ts`, `tests/notifications.test.ts`, `tests/push.test.ts`

- [ ] Em `db.ts`, criar `addNotification(tx, notice)`: faz `insert` do aviso, apaga os avisos com mais de 30 dias (a mesma regra de `pushNotification`) e agenda o Web Push com `schedulePush`. A regra de quem recebe continua em `push/dispatch.ts`.
- [ ] `addMessage`: conferir que o cliente existe (`select` por id), fazer `insert` da mensagem e o aviso, se houver, numa transação curta, **sem** a trava global.
- [ ] `markConversationRead` e `markReadByCustomer`: `update messages set read_at = now() where customer_id = $id and "from" <> $eu and read_at is null`. O `rowCount` substitui a contagem que hoje decide o `refresh()`.
- [ ] `markBellItemRead` e `markBellSeen`: `update users set notifications_seen_at / notifications_read` só da linha do usuário. A lógica de filtrar as chaves antigas continua igual, em memória, sobre a linha lida.
- [ ] `getMessages(customerId)`: `select` por `customer_id`, ordenado por `created_at`. Opcional: só as últimas 200, com "carregar anteriores".
- [ ] `getConversations(scope)`: uma linha por cliente (última mensagem e não lidas) com `group by` / `distinct on`, já filtrada pelo escopo do barbeiro.
- [ ] Testes: todos os de chat, notificações e push passam. Novo teste de equivalência: `getConversations` e `getMessages` contra o cálculo sobre `readDb()`.

**Meta:** mandar mensagem < 300 ms com 1 ano de dados. Num pico de 20 pessoas, nenhuma operação de chat espera outra.

### Task 6: Agendamento com gravação direta e trava por profissional e dia

**Hoje:** `bookForCustomer` (70), `rescheduleForCustomer` (142), `cancelForCustomer` (180), `bookByAdmin` (264) e `rescheduleByAdmin` (300), em `app/_lib/domain/bookings.ts`, usam `updateDb`. A trava global é o que impede duas pessoas de marcarem o mesmo horário.

**Files:** `app/_lib/domain/bookings.ts`, `app/_lib/reservation-actions.ts`, `app/_lib/actions.ts`, `app/_lib/availability.ts` (só leitura), `tests/bookings.test.ts`

- [ ] Ler o mínimo para validar: o cliente, o catálogo, as regras (`getAvailabilityRules`) e as reservas ativas **do dia e do profissional** envolvidos. Usar as mesmas funções de `availability.ts`, sem duplicar regra.
- [ ] Trava por profissional e dia: `select pg_advisory_xact_lock(hashtext($profissional || '|' || $data))` para cada par (profissional, data) da operação, em ordem fixa para não haver impasse. Sem profissional ("qualquer profissional"): travar o dia (`hashtext('*|' || $data)`) **e** os profissionais do dia, porque a escolha do profissional livre depende dos outros.
- [ ] Remarcar: travar o dia antigo e o novo, em ordem fixa.
- [ ] Gravar com `insert` / `update` da reserva e `addNotification` (Task 5) na mesma transação.
- [ ] Cancelar: `update reservations set cancelled_at, cancelled_by, cancel_reason where id = $id and cancelled_at is null`. Não precisa de trava.
- [ ] Testes: todos os de `tests/bookings.test.ts` passam. Teste de corrida: 10 `bookForCustomer` simultâneos no mesmo horário e profissional; exatamente 1 grava e os outros recebem o erro de horário ocupado. Outro teste: 10 simultâneos em dias diferentes; todos gravam sem esperar uns pelos outros.

**Meta:** agendar < 500 ms com 1 ano de dados. Agendamentos de dias ou profissionais diferentes não se esperam.

### Task 7: Login, cadastro e senha

**Hoje:**
- `authenticate` (`app/_lib/domain/account.ts:44`) faz `readDb()` inteiro **a cada login**;
- `registerCustomer` (88), `updateOwnProfile` (104), `changeOwnPassword` (146), `startPasswordReset` e `completePasswordReset` (`password-reset.ts`), e `unsubscribeTokenFor` e `unsubscribeByToken` (`unsubscribe.ts`) fazem `updateDb`.

**Files:** os três acima e os testes deles

- [ ] `authenticate`: `select` do usuário por e-mail (índice único já existe).
- [ ] Cadastro: `insert` do usuário. O e-mail duplicado é barrado pelo índice único (tratar o erro `23505` com a mesma mensagem de hoje) e o aviso "cliente novo" sai por `addNotification`.
- [ ] Perfil, senha, redefinição e descadastro: `update` da linha.
- [ ] Testes existentes passam sem mudança.

**Meta:** login < 200 ms com qualquer volume.

### Task 8: Telas do admin com filtro e páginas

**Hoje:**
- `getCustomers` e `getCustomerPicklist` (`app/_lib/customers.ts`) leem tudo;
- o Histórico (`app/admin/historico/page.tsx:43`) chama `getAgenda` sem período, ou seja, todas as reservas;
- Configurações, Serviços e Marketing também leem tudo.

**Files:** `app/_lib/customers.ts`, `app/admin/clientes/*`, `app/admin/historico/*`, `app/_lib/history.ts`, testes

- [ ] Clientes: busca e ordenação no banco (`ilike` em nome, e-mail e telefone), 50 por página; totais com `count`.
- [ ] Histórico: filtros (período, profissional, situação, cliente) viram `where`; 50 por página; a exportação continua lendo tudo do filtro, já que é ação rara.
- [ ] Configurações, Serviços e Marketing: `readParts` só com as tabelas de cada seção. São telas raras, prioridade menor.
- [ ] As ações raras do admin (equipe, catálogo, configurações, marketing, excluir cliente) **podem continuar com `updateDb`**: acontecem poucas vezes e a trava global garante a consistência delas.

**Meta:** Clientes e Histórico < 1 s com 2 anos de dados.

### Task 9: Teste de carga de verificação

Usar o mesmo cenário do relatório, num script em `scripts/carga.ts` que **só roda no banco de teste**, como o `test-reset`:
- 17 reservas, 120 mensagens, 2 clientes novos e 20 avisos por dia;
- volumes de 3 meses, 1 ano e 2 anos;
- pico de 20 pessoas: 10 consultando, 5 agendando e 5 mandando mensagem.

O script usado no relatório pode ser a base (ficou fora do repositório).

- [ ] Rodar antes da Task 1 (linha de base) e depois de cada tarefa grande (5, 6, 8).
- [ ] Registrar os números em `RELATORIO_CAPACIDADE.md`, numa seção "Depois das otimizações".

**Metas finais (1 ano de dados):**
- tráfego estimado < 1 GB por mês;
- gravações < 500 ms;
- no pico de 20 pessoas, nenhuma operação > 2 s e nenhuma falha.

### Task 10: Planos dos serviços (decisão do dono)

Não é código. Fica registrado para decidir antes de abrir para esse volume:
- [ ] **Neon:** plano pago (cobrança por uso). Mesmo otimizado, com 500 acessos ao longo do dia o banco fica acordado o expediente todo, ~100 a 125 horas de processamento por mês, e o grátis tem 100. O plano pago também amplia o backup (hoje 6 horas).
- [ ] **Vercel:** plano Pro. O Hobby não permite uso comercial.
- [ ] **Resend:** o grátis atende (~1.150 e-mails por mês); o Pro só se houver campanhas grandes.

Preços: conferir no painel de cada serviço (`RELATORIO_FERRAMENTAS.md`).

## Fora do escopo

- Trocar de banco ou de ORM: não é necessário.
- Tempo real no chat (WebSocket): hoje a conversa atualiza ao enviar e ao abrir. Não pesa no banco e não faz parte deste plano.
- Ações raras do admin com `updateDb`: continuam como estão (Task 8).
