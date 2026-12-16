import type { Scope } from "./access";
import { roleOf } from "./auth";
import { customersFrom, getCustomers } from "./customers";
import { and, sql, type SQL } from "drizzle-orm";
import { col, readParts, schedulePush, updateParts, type ChatMessage, type Db, type User } from "./db";
import { messages as messagesTable, users as usersTable } from "./db-schema";
import { chatPushMessages } from "./push/chat-recipients";

export type Conversation = {
  customer: { id: string; name: string; phone: string; email: string };
  lastMessage: ChatMessage | null;
  /** Mensagens do cliente que o admin ainda não abriu. */
  unread: number;
};

const isUnread = (m: ChatMessage) => m.from === "cliente" && !m.readAt;

/** E-mails de `ADMIN_EMAILS` (são admin mesmo sem `role`; ver `roleOf`). */
function adminEmails(): SQL {
  const emails = (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return emails.length ? sql`${col(usersTable, "email")} in (${sql.join(emails.map((e) => sql`${e}`), sql`, `)})` : sql`false`;
}

/** Contas da equipe, no banco. Quem chama ainda confere com `roleOf`. */
const staff = () => sql`(${col(usersTable, "role")} in ('admin', 'barbeiro') or ${adminEmails()})`;
/** Todas as contas menos as da equipe (um pouco a mais não faz mal: quem chama filtra com `roleOf`). */
const notStaff = () => sql`(${col(usersTable, "role")} is null or ${col(usersTable, "role")} not in ('admin', 'barbeiro'))`;

/** Clientes que o escopo vê no chat: barbeiro, os da ficha dele (horário com ele ou cadastrados por ele). */
async function chatCustomerIds(scope?: Scope): Promise<Set<string> | null> {
  if (!scope || scope.all) return null;
  return new Set((await getCustomers(scope, "ficha")).map((c) => c.id));
}

/** Todos os clientes (barbeiro: só os dele), com quem falou por último no topo. */
export async function getConversations(scope?: Scope): Promise<Conversation[]> {
  const allowed = await chatCustomerIds(scope);
  const m = (prop: keyof typeof messagesTable._.columns & string) => col(messagesTable, prop);
  // Só a última mensagem de cada cliente (empate: a gravada antes) e as não lidas.
  const db = await readParts({
    users: notStaff(),
    messages: sql`${m("id")} in (select distinct on (customer_id) id from messages order by customer_id, created_at desc, seq)
      or (${m("from")} = 'cliente' and ${m("readAt")} is null)`,
  });
  return conversationsFrom(db, allowed);
}

/** Igual a `getConversations`, sobre um banco já lido. `allowed`: clientes que o escopo vê (`null` = todos). */
export function conversationsFrom(db: Pick<Db, "users" | "messages">, allowed: Set<string> | null): Conversation[] {
  const last = new Map<string, ChatMessage>();
  const unread = new Map<string, number>();
  for (const m of db.messages) {
    if (isUnread(m)) unread.set(m.customerId, (unread.get(m.customerId) ?? 0) + 1);
    const current = last.get(m.customerId);
    if (!current || m.createdAt > current.createdAt) last.set(m.customerId, m);
  }
  return db.users
    .filter((u) => roleOf(u) === "cliente" && (!allowed || allowed.has(u.id)))
    .map((u) => ({
      customer: { id: u.id, name: u.name, phone: u.phone, email: u.email },
      lastMessage: last.get(u.id) ?? null,
      unread: unread.get(u.id) ?? 0,
    }))
    .sort((a, b) => {
      const ta = a.lastMessage?.createdAt ?? "";
      const tb = b.lastMessage?.createdAt ?? "";
      return tb.localeCompare(ta) || a.customer.name.localeCompare(b.customer.name, "pt-BR");
    });
}

/** Conversa de um cliente, em ordem cronológica. */
/** Mensagem como aparece na tela e na API: com o primeiro nome de quem da equipe escreveu. */
export type ShownMessage = ChatMessage & { authorName?: string };

export async function getMessages(customerId: string): Promise<ShownMessage[]> {
  const byCustomer = sql`${col(messagesTable, "customerId")} = ${customerId}`;
  const db = await readParts({
    messages: byCustomer,
    users: sql`${col(usersTable, "id")} in (select author_id from messages where ${byCustomer})`,
  });
  return messagesFrom(db, customerId);
}

/** Igual a `getMessages`, sobre um banco já lido. */
export function messagesFrom(db: Pick<Db, "users" | "messages">, customerId: string): ShownMessage[] {
  return db.messages
    .filter((m) => m.customerId === customerId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((m) => {
      const authorName = authorNameOf(m, db.users);
      return authorName ? { ...m, authorName } : m;
    });
}

/**
 * Devolve a mensagem gravada, ou `null` se o cliente não existe. `authorId`:
 * quem da equipe escreveu (ignorado em mensagem do cliente).
 */
export async function addMessage(
  customerId: string,
  from: ChatMessage["from"],
  text: string,
  authorId?: string,
): Promise<ChatMessage | null> {
  // Só o cliente, a equipe (quem pode receber o aviso), as reservas do cliente
  // (barbeiro recebe se o cliente é da ficha dele) e o catálogo. A mensagem é só inserida.
  const parts = {
    users: sql`${col(usersTable, "id")} = ${customerId} or ${staff()}`,
    reservations: sql`user_id = ${customerId}`,
    services: true,
    professionals: true,
    messages: sql`false`,
  } as const;
  const saved = await updateParts(parts, ["studio"], [], (db) => {
    if (!db.users.some((u) => u.id === customerId)) return null;
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      customerId,
      from,
      text,
      createdAt: new Date().toISOString(),
      ...(from !== "cliente" && authorId && { authorId }),
    };
    db.messages.push(message);
    // Quem avisar no celular, decidido com o banco já carregado aqui (sem ler tudo de novo por mensagem).
    return { message: { ...message }, pushes: chatPushMessages(db as Db, message) };
  });
  if (!saved) return null;
  // Envio depois da resposta. A mensagem automática da remarcação não passa por
  // aqui (é gravada em rescheduleForCustomer), e já tem o aviso de reserva.
  const { pushes } = saved;
  if (pushes.length) schedulePush(() => import("./push/dispatch").then((m) => m.sendToUsers(pushes)));
  return saved.message;
}

/** Total de mensagens de clientes ainda não lidas pela equipe (barbeiro: só dos clientes dele). */
export async function getUnreadCount(
  scope?: Scope,
  preloaded?: Pick<Db, "messages" | "users" | "reservations" | "services" | "professionals">,
) {
  const db =
    preloaded ??
    (await readParts({
      messages: sql`${col(messagesTable, "from")} = 'cliente' and ${col(messagesTable, "readAt")} is null`,
      users: true,
      reservations: true,
      services: true,
      professionals: true,
    }));
  const allowed = scope && !scope.all ? new Set(customersFrom(db, scope, "ficha").map((c) => c.id)) : null;
  return db.messages.filter((m) => isUnread(m) && (!allowed || allowed.has(m.customerId))).length;
}

/** Marca como lidas as mensagens do cliente. Devolve quantas mudaram. */
export function markConversationRead(customerId: string) {
  const unread = sql`${col(messagesTable, "customerId")} = ${customerId} and ${col(messagesTable, "from")} = 'cliente' and ${col(messagesTable, "readAt")} is null`;
  return updateParts({ messages: unread }, [], [], (db) => {
    const now = new Date().toISOString();
    let changed = 0;
    for (const m of db.messages) {
      if (m.customerId === customerId && isUnread(m)) {
        m.readAt = now;
        changed++;
      }
    }
    return changed;
  });
}

const isUnreadByCustomer = (m: ChatMessage, customerId: string) =>
  m.customerId === customerId && m.from === "admin" && !m.readAt;

/** Mensagens do estúdio que o cliente ainda não abriu. */
export async function getCustomerUnreadCount(customerId: string) {
  // Só as mensagens do estúdio ainda não lidas por este cliente.
  const { messages } = await readParts({
    messages: and(
      sql`${col(messagesTable, "customerId")} = ${customerId}`,
      sql`${col(messagesTable, "from")} = 'admin'`,
      sql`${col(messagesTable, "readAt")} is null`,
    )!,
  });
  return messages.filter((m) => isUnreadByCustomer(m, customerId)).length;
}

/** Cliente abriu a conversa: marca como lidas as mensagens do estúdio. Devolve quantas mudaram. */
export function markReadByCustomer(customerId: string) {
  const unread = sql`${col(messagesTable, "customerId")} = ${customerId} and ${col(messagesTable, "from")} = 'admin' and ${col(messagesTable, "readAt")} is null`;
  return updateParts({ messages: unread }, [], [], (db) => {
    const now = new Date().toISOString();
    let changed = 0;
    for (const m of db.messages) {
      if (isUnreadByCustomer(m, customerId)) {
        m.readAt = now;
        changed++;
      }
    }
    return changed;
  });
}

/** Primeiro nome de quem da equipe escreveu, ou `null` (a tela mostra "Estúdio"). */
export function authorNameOf(m: ChatMessage, users: Pick<User, "id" | "name">[]): string | null {
  if (m.from === "cliente" || !m.authorId) return null;
  return users.find((u) => u.id === m.authorId)?.name.split(" ")[0] ?? null;
}
