import { after } from "next/server";
import { eq, getTableColumns, getTableName, inArray, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PgTable } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import { DEFAULT_SCHEDULE } from "./availability";
import type { SystemEmailTexts } from "./email-templates/texts";
import * as t from "./db-schema";

// Tipos do banco e acesso ao Postgres. Tabelas em `db-schema.ts`.

/** Antecedências do lembrete, em minutos. */
export const REMINDER_OPTIONS = [30, 60, 120, 180, 1440] as const;
export type ReminderSettings = { enabled: boolean; minutesBefore: (typeof REMINDER_OPTIONS)[number] };

export type Role = "admin" | "barbeiro" | "cliente";

export type User = {
  id: string;
  name: string;
  phone: string;
  email: string;
  passwordHash: string;
  createdAt: string;
  /** Ausente = cliente. */
  role?: Role;
  /** Autorização para comunicações de marketing. Ausente = não autorizou. */
  consent?: Consent;
  /** Observações internas do estúdio; o cliente não vê. */
  adminNote?: string;
  /** Preenchido quando o admin desativa a conta: não entra, não marca, não recebe marketing. */
  disabledAt?: string;
  /** Código do link "deixar de receber" dos e-mails de marketing. */
  unsubscribeToken?: string;
  /**
   * Código do profissional ligado à conta. Obrigatório para `barbeiro`; num
   * admin, dá acesso também à agenda desse profissional.
   */
  professionalId?: string;
  /** Até quando viu o sino de notificações. */
  notificationsSeenAt?: string;
  /** Avisos do sino lidos um a um (clicados) depois de `notificationsSeenAt`: chaves "id|horário". */
  notificationsRead?: string[];
  /** Menus extras do barbeiro (ver `BARBER_MENUS`). Admin e cliente ignoram. */
  menus?: string[];
  /** Conta da equipe que cadastrou este cliente pelo painel. */
  createdBy?: string;
};

/** Pedido de "esqueci minha senha". Guarda só o hash do código enviado por e-mail. */
export type PasswordReset = {
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  usedAt?: number;
};

/** Funcionamento do estúdio, editável em /admin/configuracoes. */
export type ScheduleSettings = {
  /** 0 = domingo. */
  openWeekdays: number[];
  /** "HH:MM" */
  openTime: string;
  /** Último horário em que um atendimento pode começar. */
  lastStartTime: string;
  stepMinutes: number;
  /** Até quantos dias à frente o cliente pode marcar. */
  maxDaysAhead: number;
  /** Antecedência mínima, em minutos, para marcar no mesmo dia. */
  minNoticeMinutes: number;
};

/** Período sem atendimento (férias, feriado...). `professionalId` ausente = estúdio todo. */
export type Closure = {
  id: string;
  /** AAAA-MM-DD, inclusive. */
  start: string;
  end: string;
  professionalId?: string;
  reason: string;
  createdAt: string;
};

export type Channel = "email" | "mensagem";

export type Consent = Record<Channel, boolean>;

export type Template = {
  id: string;
  name: string;
  channel: Channel;
  /** Só para e-mail. */
  subject?: string;
  body: string;
  active: boolean;
  /** Um por canal, no máximo. */
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
};

/** "Após N dias sem novo agendamento, enviar o template X." Cada regra pertence a um canal só. */
export type SendRule = {
  id: string;
  channel: Channel;
  name: string;
  daysAfter: number;
  /** `null` usa o template padrão do canal no momento do envio. */
  templateId: string | null;
  active: boolean;
  /** Quando foi ligada ou teve o prazo alterado: a regra não age sobre ausências anteriores. */
  activeSince: string;
  createdAt: string;
};

export type DispatchStatus = "pendente" | "enviando" | "enviado" | "falha" | "cancelado";

/** Um envio de uma regra para um cliente, num ciclo de ausência. */
export type Dispatch = {
  id: string;
  /** cliente + regra + reserva da última visita: o mesmo envio nunca se repete. */
  key: string;
  customerId: string;
  channel: Channel;
  ruleId: string;
  ruleName: string;
  lastVisitId: string;
  lastVisitDate: string;
  /** Data (AAAA-MM-DD) em que o envio vence. */
  dueDate: string;
  status: DispatchStatus;
  templateId?: string;
  templateName?: string;
  subject?: string;
  body?: string;
  /** Motivo da falha ou do cancelamento. */
  reason?: string;
  sentAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type ChannelSettings = { enabled: boolean; enabledSince?: string };

export type MarketingSettings = Record<Channel, ChannelSettings> & { lastRunAt?: string };

export type Session = { token: string; userId: string; expiresAt: number };

/** Ausente = ainda não marcado: conta como compareceu depois que o horário passa. */
export type Attendance = "compareceu" | "faltou";

export type StoredReservation = {
  id: string;
  userId: string;
  serviceId: string;
  date: string;
  time: string;
  note?: string;
  /** Marcado pelo admin depois do horário. */
  attendance?: Attendance;
  /** Preço na hora da reserva. Ausente em reservas antigas: vale o preço atual do serviço. */
  priceCents?: number;
  /** Reserva criada pelo estúdio (cliente ligou ou chegou sem marcar). */
  createdBy?: "admin";
  /**
   * Código de quem atende. Gravado na marcação; nos serviços sem profissional
   * fixo, é o escolhido entre os livres. Ausente em reservas antigas: vale o do serviço.
   */
  professionalId?: string;
  /** Cancelada: sai da agenda e libera o horário, mas fica no histórico. */
  cancelledAt?: string;
  cancelledBy?: Role;
  /** Motivo informado pelo estúdio. */
  cancelReason?: string;
  /** Quando o lembrete do horário foi enviado ao cliente. Remarcar apaga. */
  reminderSentAt?: string;
};

export type StoredService = {
  id: string;
  name: string;
  category: string;
  /** Código do profissional; ausente = qualquer profissional do estúdio. */
  professionalId?: string;
  durationMinutes: number;
  priceCents: number;
  /** Inativo some do agendamento, mas continua nas reservas antigas. */
  active?: boolean;
};

export type ProfessionalColor = "blue" | "violet" | "emerald" | "amber" | "rose" | "cyan";

/**
 * Profissional do estúdio. O `id` nunca muda (renomear troca só o `name`) e é
 * o que as outras tabelas guardam. Removido fica no banco com `removedAt`, para
 * o histórico continuar mostrando o nome; some das listas e do agendamento.
 */
export type StoredProfessional = { id: string; name: string; color: ProfessionalColor; removedAt?: string };

/** Dados do estúdio exibidos no painel e nos e-mails. */
export type StudioInfo = {
  name: string;
  /** Até três linhas. */
  address: string[];
  phone: string;
  /** Contato exibido no rodapé dos e-mails. */
  email?: string;
  /** Links completos das redes (https://...). Ausente = não aparece nos e-mails. */
  social?: Partial<Record<SocialNetwork, string>>;
};

export type SocialNetwork = "instagram" | "facebook" | "linkedin";

/** Mensagem da conversa entre o estúdio e um cliente. */
export type ChatMessage = {
  id: string;
  customerId: string;
  from: Role;
  text: string;
  createdAt: string;
  /** Quando o destinatário abriu a conversa (o admin, se veio do cliente; o cliente, se veio do admin). */
  readAt?: string;
  /** Quem da equipe escreveu (mensagens do estúdio). Ausente: "Estúdio". */
  authorId?: string;
};

export type NotificationKind =
  | "reserva_marcada"
  | "reserva_remarcada"
  | "reserva_cancelada"
  | "dia_fechado"
  | "cliente_novo"
  | "falha_marketing"
  | "falha_email";

/** Aviso do sino. `actorId`: quem fez (nunca é avisado). `professionalId`: de quem é a reserva ou o fechamento. */
export type Notification = {
  id: string;
  kind: NotificationKind;
  at: string;
  actorId?: string;
  professionalId?: string;
  customerId?: string;
  reservationId?: string;
  date?: string;
  text: string;
};

export type Db = {
  users: User[];
  sessions: Session[];
  reservations: StoredReservation[];
  messages: ChatMessage[];
  templates: Template[];
  rules: SendRule[];
  dispatches: Dispatch[];
  marketing: MarketingSettings;
  schedule: ScheduleSettings;
  closures: Closure[];
  notifications: Notification[];
  /** Ausentes em arquivos antigos: usam os padrões de `catalog.ts`. */
  services?: StoredService[];
  professionals?: StoredProfessional[];
  studio?: StudioInfo;
  /** Textos dos e-mails do sistema que o admin mudou (o resto usa o original). */
  systemEmails?: SystemEmailTexts;
  /** Lembrete do horário ao cliente (Configurações). Ausente: desligado. */
  reminder?: ReminderSettings;
  passwordResets?: PasswordReset[];
};

const DEFAULT_MARKETING: MarketingSettings = { email: { enabled: false }, mensagem: { enabled: false } };

// ---------------------------------------------------------------------------
// Armazenamento no Postgres (Neon). `readDb` monta o banco inteiro numa
// consulta só; `updateDb` roda a mudança numa transação com trava e grava só
// as linhas que mudaram. As telas e ações continuam usando o formato `Db`.

const g = globalThis as unknown as { shmPool?: Pool };
// Um pool por processo (o `next dev` recarrega módulos, então fica no globalThis).
const pool = (g.shmPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 }));
let queries = 0;
export const orm = drizzle(pool, { casing: "snake_case", logger: { logQuery: () => void queries++ } });
/** Quantas consultas este processo já mandou ao banco (testes: medir que uma rotina não consulta à toa). */
export const dbQueryCount = () => queries;
type Tx = Parameters<Parameters<typeof orm.transaction>[0]>[0];

type ListField =
  | "users"
  | "sessions"
  | "passwordResets"
  | "services"
  | "professionals"
  | "reservations"
  | "messages"
  | "templates"
  | "rules"
  | "dispatches"
  | "closures"
  | "notifications";

/** Ordem de gravação: tabelas de quem os outros dependem primeiro (exclusões vão na ordem inversa). */
const LISTS: { field: ListField; table: PgTable; key: string; nulls?: string[] }[] = [
  { field: "users", table: t.users, key: "id" },
  { field: "sessions", table: t.sessions, key: "token" },
  { field: "passwordResets", table: t.passwordResets, key: "tokenHash" },
  { field: "services", table: t.services, key: "id" },
  { field: "professionals", table: t.professionals, key: "id" },
  { field: "reservations", table: t.reservations, key: "id" },
  { field: "messages", table: t.messages, key: "id" },
  { field: "templates", table: t.templates, key: "id" },
  // `templateId` é `null` (não ausente) quando a regra usa o template padrão.
  { field: "rules", table: t.rules, key: "id", nulls: ["templateId"] },
  { field: "dispatches", table: t.dispatches, key: "id" },
  { field: "closures", table: t.closures, key: "id" },
  { field: "notifications", table: t.notifications, key: "id" },
];

const SETTINGS = ["schedule", "marketing", "studio", "systemEmails", "reminder"] as const;

const snake = (name: string) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const fieldsOf = (table: PgTable) => Object.entries(getTableColumns(table)).filter(([prop]) => prop !== "seq");

/** Uma consulta que devolve todas as tabelas como JSON, já com os nomes das propriedades. */
const READ_SQL = (() => {
  const lists = LISTS.map(({ field, table }) => {
    const pairs = fieldsOf(table).map(([prop]) => `'${prop}', x.${quote(snake(prop))}`).join(", ");
    return `'${field}', (select coalesce(json_agg(json_build_object(${pairs}) order by x.seq), '[]'::json) from ${quote(getTableName(table))} x)`;
  });
  return `select json_build_object(${lists.join(", ")}, 'settings', (select coalesce(json_object_agg(key, value), '{}'::json) from settings)) as db`;
})();

type Row = Record<string, unknown>;

/** Linha do banco -> objeto do sistema: sem campos nulos e datas em ISO, como no JSON antigo. */
function fromRow(table: PgTable, row: Row, nulls: string[] = []) {
  const out: Row = {};
  for (const [prop, column] of fieldsOf(table)) {
    const value = row[prop];
    if (value === null || value === undefined) {
      if (nulls.includes(prop)) out[prop] = null;
      continue;
    }
    out[prop] = column.columnType === "PgTimestamp" ? new Date(value as string).toISOString() : value;
  }
  return out;
}

/** Objeto do sistema -> valores das colunas. */
function toRow(table: PgTable, obj: Row) {
  const out: Row = {};
  for (const [prop, column] of fieldsOf(table)) {
    const value = obj[prop];
    out[prop] = value === undefined || value === null ? null : column.columnType === "PgTimestamp" ? new Date(value as string) : value;
  }
  return out;
}

/** JSON com chaves em ordem e sem `undefined`, para comparar antes e depois. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

async function load(runner: Pick<Tx, "execute"> = orm): Promise<Db> {
  const result = await runner.execute(sql.raw(READ_SQL));
  const raw = (result.rows[0] as { db: Record<string, unknown> }).db;
  const lists = Object.fromEntries(
    LISTS.map(({ field, table, nulls }) => [field, (raw[field] as Row[]).map((row) => fromRow(table, row, nulls))]),
  ) as Record<ListField, unknown[]>;
  const settings = raw.settings as Partial<Pick<Db, (typeof SETTINGS)[number]>>;
  return {
    ...(lists as unknown as Pick<Db, Exclude<ListField, "services" | "professionals" | "passwordResets">>),
    passwordResets: lists.passwordResets as PasswordReset[],
    // Catálogo vazio = ainda não salvo: valem os padrões de `catalog.ts`.
    services: lists.services.length ? (lists.services as StoredService[]) : undefined,
    professionals: lists.professionals.length ? (lists.professionals as StoredProfessional[]) : undefined,
    schedule: settings.schedule ?? DEFAULT_SCHEDULE,
    marketing: settings.marketing ?? DEFAULT_MARKETING,
    studio: settings.studio,
    systemEmails: settings.systemEmails,
    reminder: settings.reminder,
  };
}

/** Grava a diferença entre `before` e `after`. */
async function save(tx: Tx, before: Db, after: Db) {
  const removals: (() => Promise<unknown>)[] = [];
  for (const { field, table, key } of LISTS) {
    const keyColumn = getTableColumns(table)[key];
    const old = new Map(((before[field] ?? []) as Row[]).map((r) => [String(r[key]), r]));
    const now = (after[field] ?? []) as Row[];
    const kept = new Set<string>();
    for (const obj of now) {
      const id = String(obj[key]);
      kept.add(id);
      const previous = old.get(id);
      if (previous === undefined) await tx.insert(table).values(toRow(table, obj));
      else if (stable(previous) !== stable(obj)) {
        // Só as colunas que mudaram: duas gravações parciais em colunas
        // diferentes da mesma linha (ex.: sino e perfil) não se desfazem.
        const row = toRow(table, obj);
        const changed = Object.fromEntries(Object.entries(row).filter(([prop]) => stable(previous[prop]) !== stable(obj[prop])));
        await tx.update(table).set(changed).where(eq(keyColumn, id));
      }
    }
    const gone = [...old.keys()].filter((id) => !kept.has(id));
    if (gone.length) removals.unshift(() => tx.delete(table).where(inArray(keyColumn, gone)));
  }
  for (const remove of removals) await remove();

  for (const name of SETTINGS) {
    const value = after[name];
    if (stable(value) === stable(before[name])) continue;
    if (value === undefined) await tx.delete(t.settings).where(eq(t.settings.key, name));
    else {
      await tx
        .insert(t.settings)
        .values({ key: name, value })
        .onConflictDoUpdate({ target: t.settings.key, set: { value } });
    }
  }
}

export async function readDb(): Promise<Db> {
  return load();
}

// ---------------------------------------------------------------------------
// Leituras parciais: só as tabelas (e as linhas) que a tela precisa, numa
// consulta só. Mesmo formato de `readDb`, mas só com as partes pedidas.

export type DbPart = ListField;
export type SettingKey = (typeof SETTINGS)[number];

/** Coluna de uma tabela para usar nos filtros de `readParts` (`col(t.reservations, "date")`). */
export function col<T extends PgTable>(table: T, prop: keyof T["_"]["columns"] & string): SQL {
  return sql.raw(`${quote(getTableName(table))}.${quote(snake(prop))}`);
}

/** Uma tabela como lista JSON, na ordem de inserção. `true`: todas as linhas. */
function listSql(table: PgTable, filter: SQL | true): SQL {
  const name = quote(getTableName(table));
  const pairs = fieldsOf(table).map(([prop]) => `'${prop}', ${name}.${quote(snake(prop))}`).join(", ");
  const head = sql.raw(`(select coalesce(json_agg(json_build_object(${pairs}) order by ${name}."seq"), '[]'::json) from ${name}`);
  return filter === true ? sql`${head})` : sql`${head} where ${filter})`;
}

/**
 * Lê só as partes pedidas do banco. Cada lista leva um filtro (`true` = a
 * tabela toda); `settings` diz quais configurações ler. As listas e as
 * configurações pedidas vêm como em `readDb` (catálogo vazio = `undefined`,
 * funcionamento e marketing com o padrão); o resto fica de fora.
 */
export async function readParts<K extends DbPart = never, S extends SettingKey = never>(
  lists: { [P in K]: SQL | true },
  settings: readonly S[] = [],
  runner: Pick<Tx, "execute"> = orm,
): Promise<Pick<Db, Extract<K, keyof Db> | S>> {
  const pieces = LISTS.filter(({ field }) => field in lists).map(
    ({ field, table }) => sql`${sql.raw(`'${field}'`)}, ${listSql(table, (lists as Record<string, SQL | true>)[field])}`,
  );
  if (settings.length) {
    const keys = sql.join(settings.map((k) => sql`${k}`), sql`, `);
    pieces.push(sql`'settings', (select coalesce(json_object_agg(key, value), '{}'::json) from settings where key in (${keys}))`);
  }
  if (!pieces.length) return {} as Pick<Db, Extract<K, keyof Db> | S>;
  const result = await runner.execute(sql`select json_build_object(${sql.join(pieces, sql`, `)}) as db`);
  const raw = (result.rows[0] as { db: Record<string, unknown> }).db;
  const out: Record<string, unknown> = {};
  for (const { field, table, nulls } of LISTS) {
    if (!(field in lists)) continue;
    const rows = (raw[field] as Row[]).map((row) => fromRow(table, row, nulls));
    out[field] = (field === "services" || field === "professionals") && rows.length === 0 ? undefined : rows;
  }
  const stored = (raw.settings ?? {}) as Record<string, unknown>;
  for (const key of settings) {
    out[key] = stored[key] ?? (key === "schedule" ? DEFAULT_SCHEDULE : key === "marketing" ? DEFAULT_MARKETING : undefined);
  }
  return out as Pick<Db, Extract<K, keyof Db> | S>;
}

/** Trava das gravações do banco inteiro (`updateDb`). As parciais a pegam compartilhada. */
const GLOBAL_LOCK = 7243001;

/** Avisos novos vão também para o celular. Import dinâmico: push/dispatch usa notifications.ts, que usa este arquivo. */
function pushCreated(before: Pick<Db, "notifications">, after: Pick<Db, "notifications">) {
  const old = new Set((before.notifications ?? []).map((n) => n.id));
  const created = (after.notifications ?? []).filter((n) => !old.has(n.id));
  if (created.length) schedulePush(() => import("./push/dispatch").then((m) => m.sendPush(created)));
}

/**
 * Aplica `change` ao banco inteiro numa transação. A trava faz estas gravações
 * acontecerem uma de cada vez, mesmo com vários servidores (serverless), e
 * esperar as gravações parciais (`updateParts`) em andamento. Para ações raras.
 */
export async function updateDb<T>(change: (db: Db) => T): Promise<T> {
  let before!: Db;
  let db!: Db;
  const result = await orm.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${GLOBAL_LOCK})`);
    before = await load(tx);
    db = structuredClone(before);
    const result = change(db);
    await save(tx, before, db);
    return result;
  });
  pushCreated(before, db);
  return result;
}

/** Filtro dos avisos para `updateParts`: só os vencidos, que `pushNotification` apaga ao criar um novo. */
export function expiredNotices(now = Date.now()): SQL {
  return sql`${col(t.notifications, "at")} < ${new Date(now - 30 * 86_400_000).toISOString()}`;
}

/**
 * Como `updateDb`, mas carrega e grava só as partes pedidas (mesmos filtros de
 * `readParts`). Uma linha que não foi carregada nunca é alterada nem apagada.
 *
 * `locks`: chaves que esta gravação trava (ex.: "agenda|2026-12-20", "reserva|<id>").
 * Gravações com chaves diferentes rodam ao mesmo tempo; com a mesma, uma de
 * cada vez. Todas esperam um `updateDb` em andamento (e ele espera por elas).
 */
export async function updateParts<K extends DbPart = never, S extends SettingKey = never, T = void>(
  lists: { [P in K]: SQL | true },
  settings: readonly S[],
  locks: readonly string[],
  change: (db: Pick<Db, Extract<K, keyof Db> | S>) => T,
): Promise<T> {
  let before!: Pick<Db, Extract<K, keyof Db> | S>;
  let db!: Pick<Db, Extract<K, keyof Db> | S>;
  const result = await orm.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock_shared(${GLOBAL_LOCK})`);
    // Ordem fixa: duas gravações com as mesmas chaves nunca se travam em cruz.
    for (const key of [...new Set(locks)].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
    }
    before = await readParts(lists, settings, tx);
    db = structuredClone(before);
    const result = change(db);
    await save(tx, before as Db, db as Db);
    return result;
  });
  pushCreated(before as Db, db as Db);
  return result;
}

let pushQueue: Promise<unknown> = Promise.resolve();

/** Agenda um envio ao celular para depois da resposta (after). Fora de uma requisição (scripts, testes), roda na hora. Erros só vão para o log. */
export function schedulePush(send: () => Promise<unknown>): void {
  const run = () => send().catch((e) => console.error("Falha ao enviar avisos ao celular:", e));
  try {
    after(run);
  } catch {
    pushQueue = Promise.all([pushQueue, run()]);
  }
}
/** Testes: espera os avisos ao celular que rodaram fora de uma requisição. */
export async function pendingPush(): Promise<void> {
  await pushQueue;
}

/** Remove o cliente e tudo ligado a ele (LGPD). Chamar dentro de `updateDb`. */
export function purgeUser(db: Db, userId: string) {
  db.users = db.users.filter((u) => u.id !== userId);
  db.sessions = db.sessions.filter((s) => s.userId !== userId);
  db.reservations = db.reservations.filter((r) => r.userId !== userId);
  db.messages = db.messages.filter((m) => m.customerId !== userId);
  db.dispatches = db.dispatches.filter((d) => d.customerId !== userId);
  if (db.passwordResets) db.passwordResets = db.passwordResets.filter((r) => r.userId !== userId);
  // LGPD: avisos ligados ao cliente saem junto (os de cancelamento por exclusão não guardam o id e vencem em 30 dias).
  db.notifications = db.notifications.filter((n) => n.customerId !== userId);
}
