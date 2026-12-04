# Avisos de chat e lembrete ao cliente — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Avisar no celular quem recebe uma mensagem do chat (nos dois sentidos) e mandar ao cliente um lembrete antes do horário, com a antecedência configurada pelo admin.

**Architecture:** O envio de Web Push que já existe (`app/_lib/push/dispatch.ts`) ganha um envio genérico `sendToUsers`. `addMessage` agenda o aviso do chat com `after()`. O lembrete é uma função de domínio `runReminders(now)` que marca `reminderSentAt` dentro de `updateDb` e envia depois. Uma rota protegida a chama a cada 15 minutos (Vercel Schedules).

**Tech Stack:** Next.js 16.3.6 (App Router, server actions), Drizzle + Neon Postgres, `web-push`, `node:test` com `tsx`, Vercel Schedules.

**Spec:** `app/doc/specs/2026-12-04-avisos-chat-lembrete-design.md`

## Global Constraints

- Branch `feat/avisos-chat-lembrete`. No fim, merge em `homolog`, nunca direto em `main` (memória "fluxo-homolog").
- Antes de escrever código Next, ler o guia em `node_modules/next/dist/docs/` (`app/doc/AGENTS.md`).
- Testes: `pnpm test` (banco de teste do Neon, `.env.test`); migração de teste com `pnpm test:migrate`. Migração nova **antes** do push.
- O envio real é trocado nos testes com `setPushSender(fake)`; esperar os envios com `waitForPush()`.
- Ninguém recebe aviso do que ele mesmo fez.
- Textos fixos (copiar exatamente):
  - Chat → equipe: título `Mensagem de {primeiro nome do cliente}`; corpo = texto cortado em 120 caracteres (com `…` se cortou).
  - Chat → cliente: título `{primeiro nome do autor} respondeu`, ou `Studio Heitor Macks` sem autor.
  - Lembrete: título `Lembrete do seu horário`; corpo `{Serviço} com {Profissional} hoje às HH:MM.` ou `… amanhã às HH:MM.`; outro dia: `… em DD/MM às HH:MM.`
  - Cartão do cliente: `Receba as respostas do estúdio e o lembrete do seu horário.`
  - Configurações: título `Lembrete ao cliente`; interruptor `Enviar lembrete no celular`; ajuda `Vai para os clientes que ativaram os avisos no celular. Pode chegar até 30 minutos antes do escolhido.`
  - Linha em Mensagens: `Quer saber quando o estúdio responder? Ative os avisos`
- Tags: `chat-{customerId}`, `lembrete-{reservationId}`.
- Antecedências permitidas (minutos): `30, 60, 120, 180, 1440`. Padrão `{ enabled: false, minutesBefore: 60 }`.
- Janela de envio do lembrete: `agora ≥ início − minutesBefore − 30 min` **e** `agora < início − 5 min`.

## Review Focus

1. **Reserva remarcada depois do lembrete enviado:** o lembrete volta a valer para o horário novo. Teste na Task 4: "remarcar zera o lembrete" (cliente e painel).
2. **Rodadas sobrepostas** (a Vercel pode entregar a mesma rodada duas vezes): só um envio por reserva. Teste na Task 4: "duas rodadas seguidas enviam uma vez".
3. **Mensagem automática "Remarquei…"** não pode gerar aviso de chat. Teste na Task 2.
4. **Barbeiro sem relação com o cliente** não recebe a mensagem dele. Teste na Task 2.
5. **Cliente desativado ou excluído entre a marcação e a rodada:** sem envio e sem erro. Teste na Task 4: "cliente desativado não recebe".

---

### Task 1: Envio genérico `sendToUsers`

**Files:**
- Modify: `app/_lib/push/dispatch.ts`
- Test: `tests/push.test.ts`

**Interfaces:**
- Produces: `sendToUsers(messages: PushMessage[]): Promise<void>`. Busca `activePushSubscriptions` dos `userId`, envia cada payload pelo `sender` atual e apaga em 404/410. Não faz nada se `!pushEnabled()`. `sendPush(notices)` passa a calcular `pushMessagesFor(...)` e chamar `sendToUsers`.
- Produces: `firstName(name: string): string` e `preview(text: string, max = 120): string` (exportados).

- [ ] **Step 1: Teste que falha.** Em `tests/push.test.ts`, `describe("sendToUsers")`: com dois aparelhos de `heitor` e um de `cliente`, `sendToUsers([{ userId: heitor, payload }])` chama o sender 2 vezes, ambas com `JSON.stringify(payload)`; sender devolvendo erro `{ statusCode: 410 }` apaga a inscrição (`activePushSubscriptions([heitor])` fica com 1). `preview("a".repeat(130))` tem 121 caracteres e termina com `…`; `preview("oi")` é `"oi"`.
- [ ] **Step 2:** `pnpm test` → falha (`sendToUsers` não existe).
- [ ] **Step 3:** Extrair o laço de envio de `sendPush` para `sendToUsers`. Os testes atuais de `sendPush` continuam iguais.
- [ ] **Step 4:** `pnpm test` → tudo passa.
- [ ] **Step 5:** Commit `refactor: envio genérico de avisos ao celular`.

### Task 2: Aviso do chat

**Files:**
- Create: `app/_lib/push/chat.ts`
- Modify: `app/_lib/chat.ts` (`addMessage`)
- Test: `tests/chat.test.ts`

**Interfaces:**
- Consumes: `sendToUsers`, `firstName`, `preview` (Task 1); `canOpen`, `scopeOf` (`app/_lib/access.ts`); `customersFrom(db, scope, "ficha")`; `chatHref({ tab: "conversas", cliente })` (`app/admin/chat/href.ts`).
- Produces: `chatPushMessages(db: Db, message: ChatMessage): PushMessage[]` (pura, testável) e `sendChatPush(message: ChatMessage): Promise<void>` (lê o banco e chama `sendToUsers`).

Regras de `chatPushMessages`:
- `from === "cliente"`: para cada usuário não desativado com `canOpen(u, "chat")`. Admin sempre; barbeiro só se o cliente está em `customersFrom(db, scopeOf(u), "ficha")`. Payload `{ title: "Mensagem de X", body: preview(text), url: chatHref({ tab: "conversas", cliente: customerId }), tag: "chat-{customerId}" }`.
- `from !== "cliente"`: só o cliente (se não desativado). Título `"{firstName(autor)} respondeu"` ou `"Studio Heitor Macks"`; `url: "/mensagens"`; mesma tag. Nunca o autor.

- [ ] **Step 1: Testes que falham** (`describe("aviso do chat")`, com `setPushSender(fake)` e `waitForPush()`), criando antes com `bookForCustomer` uma reserva do `cliente` num serviço do profissional de `heitor` (nenhuma com o de `jimmy`):
  - cliente escreve → destinatários `[admin, heitor]`, título `"Mensagem de Cliente"`; `jimmy` fora.
  - heitor responde → destinatário só `cliente`, título `"Heitor respondeu"`, url `"/mensagens"`.
  - mensagem sem autor (marketing) → título `"Studio Heitor Macks"`.
  - `rescheduleForCustomer(cliente, …)` → nenhuma mensagem de chat enviada (só a de reserva, título `"Remarcação"`).
- [ ] **Step 2:** `pnpm test` → falha.
- [ ] **Step 3:** Implementar `app/_lib/push/chat.ts`. Em `addMessage`, depois do `updateDb`, agendar `sendChatPush(message)` com o mesmo padrão do `updateDb` (`after`, com fallback para fila nos testes). Reaproveitar o mecanismo `pushQueue` de `db.ts`: exportar dele um `schedulePush(run: () => Promise<void>)` e usar nos dois lugares. Import dinâmico para evitar o ciclo de imports.
- [ ] **Step 4:** `pnpm test` → passa.
- [ ] **Step 5:** Commit `feat: aviso no celular para mensagens do chat`.

### Task 3: Cliente pode ativar os avisos

**Files:**
- Modify: `app/_lib/push/actions.ts`, `app/_components/push-card.tsx`, `app/(painel)/conta/page.tsx`, `app/(painel)/mensagens/page.tsx`
- Test: `tests/push.test.ts`

**Interfaces:**
- Produces: `PushCard({ publicKey, audience }: { publicKey: string | null; audience: "equipe" | "cliente" })`. O texto de apresentação muda por `audience`.
- Produces: em `actions.ts`, `staff()` vira `signedIn()` (qualquer usuário logado). A mensagem de erro "Só a equipe…" sai.

- [ ] **Step 1: Teste que falha:** `subscribePush` chamado com sessão do cliente salva a inscrição. Seguir o padrão dos testes de ação que já existem; se a ação exigir cookies, testar `savePushSubscription` + `pushMessagesFor` e cobrir a ação no navegador. Também: `pushMessagesFor` continua sem incluir clientes nos avisos de **reserva**.
- [ ] **Step 2:** `pnpm test` → falha (ou registrar que é coberto no navegador).
- [ ] **Step 3:** Liberar o cliente nas ações; `PushCard` com `audience`; em `/conta`, mostrar para `cliente` com `audience="cliente"`. Em `/mensagens`, um componente cliente `PushHint` que mostra a linha fixa com link para `/conta`, só quando `readState` dá `"desligado"` (sem aparecer em `"sem-suporte"`, `"bloqueado"` ou sem chaves).
- [ ] **Step 4:** `pnpm test` e `pnpm build` → passam.
- [ ] **Step 5:** Commit `feat: cliente pode ativar os avisos no celular`.

### Task 4: Lembrete — banco e domínio

**Files:**
- Modify: `app/_lib/db-schema.ts` (`reservations.reminderSentAt: ts()`), `app/_lib/db.ts` (`StoredReservation.reminderSentAt?: string`; `Db.reminder?: ReminderSettings`; `"reminder"` em `SETTINGS`), `app/_lib/domain/bookings.ts` (`rescheduleForCustomer` e `rescheduleByAdmin` apagam `reminderSentAt`)
- Create: `drizzle/0009_reservation_reminder.sql` (via `drizzle-kit generate`), `app/_lib/reminders.ts`
- Test: `tests/reminders.test.ts`

**Interfaces:**
- Produces: `type ReminderSettings = { enabled: boolean; minutesBefore: 30 | 60 | 120 | 180 | 1440 }`; `REMINDER_OPTIONS`; `reminderSettingsOf(db: Db): ReminderSettings` (padrão `{ enabled: false, minutesBefore: 60 }`).
- Produces: `dueReminders(db: Db, now: Date): StoredReservation[]` (pura: não cancelada, sem `reminderSentAt`, cliente ativo, dentro da janela).
- Produces: `reminderText(r, serviceName, professionalName, now): string` (hoje/amanhã/DD/MM).
- Produces: `runReminders(now = new Date()): Promise<{ sent: number }>`. Com o lembrete desligado ou sem `pushEnabled()`, devolve `{ sent: 0 }` sem gravar. Senão, em **uma** `updateDb`, pega `dueReminders`, grava `reminderSentAt = now` em todas e monta os `PushMessage` (url `/reservas/{id}`, tag `lembrete-{id}`). Depois da gravação, `sendToUsers`.
- Início da reserva: `new Date(\`${date}T${time}:00-03:00\`)` (mesma regra de `studioInstant` em `notifications.ts`; exportar de lá e reutilizar).

- [ ] **Step 1: Testes que falham** em `tests/reminders.test.ts` (com `resetTestDb`, sender falso, lembrete ligado com 60 min, reserva do `cliente` às 13:00 de um dia futuro, `now` fixo):
  - `now` = 11:29 → `dueReminders` vazio; 11:30 → 1; 12:54 → 1; 12:56 → vazio.
  - cancelada → vazio.
  - `runReminders` duas vezes no mesmo `now` → sender chamado 1 vez; `reminderSentAt` gravado.
  - remarcar (`rescheduleForCustomer` e `rescheduleByAdmin`) depois do envio → `reminderSentAt` apagado e `dueReminders` volta a pegar no horário novo.
  - cliente desativado → nenhum envio.
  - lembrete desligado → `{ sent: 0 }` e nada gravado.
  - `reminderText`: mesmo dia → `"Corte com Heitor hoje às 13:00."`; dia seguinte → `"amanhã às"`; outro → `"em DD/MM às"`.
- [ ] **Step 2:** `pnpm test` → falha.
- [ ] **Step 3:** Coluna + `node node_modules/drizzle-kit/bin.cjs generate --name reservation_reminder`; `pnpm test:migrate`; implementar `reminders.ts` e os dois `delete r.reminderSentAt`.
- [ ] **Step 4:** `pnpm test` → passa.
- [ ] **Step 5:** Commit `feat: lembrete do horário ao cliente (domínio)`.

### Task 5: Configurações → "Lembrete ao cliente"

**Files:**
- Create: `app/admin/configuracoes/reminder-form.tsx`
- Modify: `app/_lib/settings-actions.ts` (`saveReminder`), `app/admin/configuracoes/page.tsx`, `app/admin/configuracoes/section-nav.tsx` (se as seções forem listadas ali)
- Test: `tests/reminders.test.ts`

**Interfaces:**
- Consumes: `ReminderSettings`, `REMINDER_OPTIONS`, `reminderSettingsOf` (Task 4).
- Produces: `saveReminder(_prev: SettingsState, formData: FormData): Promise<SettingsState>`. Campos `ativo` (`"on"`) e `antecedencia` (minutos); valor fora de `REMINDER_OPTIONS` → `{ error: "Escolha uma antecedência da lista.", saved: false }`. Só admin (`assertAdmin`).
- Função pura testável: `parseReminderForm(formData): ReminderSettings | { error: string }`, em `reminders.ts`.

- [ ] **Step 1: Teste que falha:** `parseReminderForm` com `ativo=on, antecedencia=120` → `{ enabled: true, minutesBefore: 120 }`; sem `ativo` → `enabled: false`; `antecedencia=45` → erro.
- [ ] **Step 2:** `pnpm test` → falha.
- [ ] **Step 3:** Ação + cartão no visual dos cartões de Configurações (`card`, interruptor igual ao de Marketing). Rótulos das opções: `30 minutos`, `1 hora`, `2 horas`, `3 horas`, `1 dia`.
- [ ] **Step 4:** `pnpm test` e `pnpm build` → passam.
- [ ] **Step 5:** Commit `feat: configuração do lembrete ao cliente`.

### Task 6: Rodada a cada 15 minutos

**Files:**
- Create: `app/api/lembretes/executar/route.ts`
- Modify: `vercel.json`, `package.json` (só se `@vercel/schedules` for usado), `README.md`, `app/doc/PENDENCIAS.md`

**Interfaces:**
- Consumes: `runReminders()` (Task 4).

- [ ] **Step 1:** Ler `node_modules/next/dist/docs/` (route handlers) e a skill `vercel-schedules`. Rodar `vercel build` localmente e ver se dá para apontar o alvo `function` do Schedules para a rota do Next (caminho dentro de `.vercel/output/functions`).
- [ ] **Step 2a (se der):** rota com `handleSchedule(() => runReminders())` de `@vercel/schedules`, trigger `schedule/v1beta` em `functions`, e `schedules: { "lembretes": { "schedule": "*/15 * * * *", "timezone": "America/Sao_Paulo", "function": "<caminho>" } }` em `vercel.json`.
- [ ] **Step 2b (se não der):** copiar a proteção de `app/api/marketing/executar/route.ts` (`CRON_SECRET`, `timingSafeEqual`, GET e POST) chamando `runReminders()`; em `vercel.json`, `schedules: { "lembretes": { "schedule": "*/15 * * * *", "path": "/api/lembretes/executar", "requestMethod": "GET" } }`. Registrar no plano por que caiu aqui.
- [ ] **Step 3:** O `crons` do marketing não muda. Conferir com `pnpm build` e, localmente, chamar a rota com o segredo do `.env` contra o servidor de teste (porta 3100) e uma reserva dentro da janela: resposta `{ "sent": 1 }`; segunda chamada `{ "sent": 0 }`.
- [ ] **Step 4:** README: seção dos avisos com o Schedule `lembretes` e a variável `CRON_SECRET`. PENDENCIAS: "Onde paramos" atualizado; testes no aparelho real ficam para o dono.
- [ ] **Step 5:** Commit `feat: rodada do lembrete a cada 15 minutos`.

### Task 7: Conferência no navegador e merge em homolog

- [ ] **Step 1:** Servidor de teste (memória "como-testar-shm"): ativar os avisos no Chrome como cliente e como `heitor`. Mandar mensagem nos dois sentidos e ver o aviso de sistema. Cliente marca um horário → `heitor` recebe "Nova marcação". Configurações → Lembrete salva e volta preenchido.
- [ ] **Step 2:** `pnpm test`, `pnpm lint`, `pnpm build` → limpos.
- [ ] **Step 3:** Merge `feat/avisos-chat-lembrete` → `homolog` (sem push para `main`). Migração `0009` em produção fica para quando o dono aprovar a ida para a `main`.
