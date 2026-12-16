import { sql } from "drizzle-orm";
import { bigint, boolean, date, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Tabelas do Postgres (Neon). Os nomes das propriedades são os mesmos dos
// tipos em `db.ts`, e as colunas ficam em snake_case (`casing` no drizzle.config).
// `seq` guarda a ordem de inserção: as listas do sistema dependem dela
// (ex.: ordem dos serviços no catálogo) e não fazem parte dos tipos.

const seq = () => integer().generatedAlwaysAsIdentity();
const ts = () => timestamp({ withTimezone: true, mode: "date" });
const day = () => date({ mode: "string" });

export const users = pgTable("users", {
  seq: seq(),
  id: text().primaryKey(),
  name: text().notNull(),
  phone: text().notNull(),
  email: text().notNull().unique(),
  passwordHash: text().notNull(),
  createdAt: ts().notNull(),
  role: text(),
  consent: jsonb(),
  adminNote: text(),
  disabledAt: ts(),
  unsubscribeToken: text().unique(),
  /** Código do profissional ligado (`professionals.id`). */
  professionalId: text(),
  menus: jsonb(),
  createdBy: text(),
  /** Até quando a pessoa já viu o sino de notificações. */
  notificationsSeenAt: ts(),
  /** Avisos do sino lidos um a um depois de `notificationsSeenAt` (chaves "id|horário"). */
  notificationsRead: jsonb(),
});

const userRef = () => text().notNull().references(() => users.id, { onDelete: "cascade" });

export const sessions = pgTable(
  "sessions",
  {
    seq: seq(),
    token: text().primaryKey(),
    userId: userRef(),
    expiresAt: bigint({ mode: "number" }).notNull(),
  },
  // O login apaga as sessões vencidas do usuário.
  (t) => [index().on(t.userId)],
);

export const passwordResets = pgTable("password_resets", {
  seq: seq(),
  tokenHash: text().primaryKey(),
  userId: userRef(),
  createdAt: bigint({ mode: "number" }).notNull(),
  expiresAt: bigint({ mode: "number" }).notNull(),
  usedAt: bigint({ mode: "number" }),
});

export const services = pgTable("services", {
  seq: seq(),
  id: text().primaryKey(),
  name: text().notNull(),
  category: text().notNull(),
  professionalId: text(),
  durationMinutes: integer().notNull(),
  priceCents: integer().notNull(),
  active: boolean(),
});

/**
 * O `id` não muda ao renomear; as outras tabelas guardam o `id` em
 * `professional_id`. As colunas antigas `professional` (com o nome) ficaram no
 * banco sem uso desde a migração 0011 e saem numa migração seguinte.
 */
export const professionals = pgTable("professionals", {
  seq: seq(),
  id: text().primaryKey(),
  name: text().notNull(),
  color: text().notNull(),
  removedAt: ts(),
});

export const reservations = pgTable(
  "reservations",
  {
    seq: seq(),
    id: text().primaryKey(),
    // Sem chave estrangeira para `services`: o catálogo pode ser o padrão, que não fica no banco.
    userId: userRef(),
    serviceId: text().notNull(),
    date: day().notNull(),
    time: text().notNull(),
    note: text(),
    attendance: text(),
    priceCents: integer(),
    createdBy: text(),
    professionalId: text(),
    cancelledAt: ts(),
    cancelledBy: text(),
    cancelReason: text(),
    reminderSentAt: ts(),
  },
  (t) => [
    index().on(t.date),
    index().on(t.userId),
    // Agenda do profissional e conferência de horário ocupado.
    index("reservations_active_professional_date_index").on(t.professionalId, t.date).where(sql`cancelled_at is null`),
  ],
);

export const messages = pgTable(
  "messages",
  {
    seq: seq(),
    id: text().primaryKey(),
    customerId: userRef(),
    from: text().notNull(),
    text: text().notNull(),
    createdAt: ts().notNull(),
    readAt: ts(),
    /** Conta da equipe que escreveu (mensagens do estúdio). */
    authorId: text(),
  },
  (t) => [
    // Abrir a conversa pelas últimas mensagens.
    index().on(t.customerId, t.createdAt),
    // Contadores de não lidas.
    index("messages_unread_customer_index").on(t.customerId).where(sql`read_at is null`),
  ],
);

export const templates = pgTable("templates", {
  seq: seq(),
  id: text().primaryKey(),
  name: text().notNull(),
  channel: text().notNull(),
  subject: text(),
  body: text().notNull(),
  active: boolean().notNull(),
  isDefault: boolean().notNull(),
  createdAt: ts().notNull(),
  updatedAt: ts().notNull(),
});

export const rules = pgTable("rules", {
  seq: seq(),
  id: text().primaryKey(),
  channel: text().notNull(),
  name: text().notNull(),
  daysAfter: integer().notNull(),
  templateId: text(),
  active: boolean().notNull(),
  activeSince: ts().notNull(),
  createdAt: ts().notNull(),
});

export const dispatches = pgTable(
  "dispatches",
  {
    seq: seq(),
    id: text().primaryKey(),
    key: text().notNull(),
    customerId: userRef(),
    channel: text().notNull(),
    ruleId: text().notNull(),
    ruleName: text().notNull(),
    lastVisitId: text().notNull(),
    lastVisitDate: day().notNull(),
    dueDate: day().notNull(),
    status: text().notNull(),
    templateId: text(),
    templateName: text(),
    subject: text(),
    body: text(),
    reason: text(),
    sentAt: ts(),
    createdAt: ts().notNull(),
    updatedAt: ts().notNull(),
  },
  (t) => [index().on(t.customerId), index().on(t.status)],
);

export const closures = pgTable("closures", {
  seq: seq(),
  id: text().primaryKey(),
  start: day().notNull(),
  end: day().notNull(),
  professionalId: text(),
  reason: text().notNull(),
  createdAt: ts().notNull(),
});

/** Configurações únicas: `schedule`, `marketing` e `studio`. */
export const settings = pgTable("settings", {
  key: text().primaryKey(),
  value: jsonb().notNull(),
});

/** Erros de senha recentes, por e-mail, para limitar tentativas de login. */
export const loginAttempts = pgTable(
  "login_attempts",
  {
    seq: integer().generatedAlwaysAsIdentity().primaryKey(),
    email: text().notNull(),
    at: bigint({ mode: "number" }).notNull(),
  },
  (t) => [index().on(t.email)],
);

/** Cadastros recentes (criados ou com e-mail já em uso), por IP, para limitar contas em massa. */
export const signupAttempts = pgTable(
  "signup_attempts",
  {
    seq: integer().generatedAlwaysAsIdentity().primaryKey(),
    ip: text().notNull(),
    at: bigint({ mode: "number" }).notNull(),
  },
  (t) => [index().on(t.ip)],
);

/**
 * Avisos do sino (um por acontecimento). Quem recebe é calculado na leitura.
 * Sem chave estrangeira: o aviso sobrevive à exclusão do cliente.
 */
export const notifications = pgTable(
  "notifications",
  {
    seq: seq(),
    id: text().primaryKey(),
    kind: text().notNull(),
    at: ts().notNull(),
    actorId: text(),
    professionalId: text(),
    customerId: text(),
    reservationId: text(),
    date: day(),
    text: text().notNull(),
  },
  (t) => [index().on(t.at)],
);

/**
 * Aparelhos que ligaram os avisos no celular (Web Push). Cada inscrição
 * pertence à sessão em que foi feita: sair, trocar a senha ou ser desativado
 * apaga a sessão e, em cascata, a inscrição. Lida e gravada com consultas
 * diretas (fora do `readDb`/`updateDb`), em `app/_lib/push/subscriptions.ts`.
 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    seq: seq(),
    endpoint: text().primaryKey(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    userId: userRef(),
    sessionToken: text()
      .notNull()
      .references(() => sessions.token, { onDelete: "cascade" }),
    createdAt: ts().notNull(),
  },
  (t) => [index().on(t.userId)],
);
