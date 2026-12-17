import type { Scope } from "./access";
import { roleOf } from "./auth";
import { customersFrom, getScopedCustomerIds, scopedCustomersSql } from "./customers";
import { getCatalog } from "./catalog";
import { normalize } from "./format";
import { fold } from "./list-sql";
import { and, sql, type SQL } from "drizzle-orm";
import { col, orm, readParts, schedulePush, updateParts, type ChatMessage, type Db, type User } from "./db";
import { messages as messagesTable, users as usersTable } from "./db-schema";
import { chatPushMessages } from "./push/chat-recipients";
import { customerUsers, notStaffUsers as notStaff, staffUsers as staff } from "./user-filters";

export type Conversation = {
  customer: { id: string; name: string; phone: string; email: string };
  lastMessage: ChatMessage | null;
  /** Mensagens do cliente que o admin ainda não abriu. */
  unread: number;
};

const isUnread = (m: ChatMessage) => m.from === "cliente" && !m.readAt;


/** Clientes que o escopo vê no chat: barbeiro, os da ficha dele (horário com ele ou cadastrados por ele). */
function chatCustomerIds(scope?: Scope): Promise<Set<string> | null> {
  return getScopedCustomerIds(scope);
}

/** Todos os clientes (barbeiro: só os dele), com quem falou por último no topo. */
export async function getConversations(scope?: Scope): Promise<Conversation[]> {
  const allowed = await chatCustomerIds(scope);
  const m = (prop: keyof typeof messagesTable._.columns & string) => col(messagesTable, prop);
  // Só a última mensagem de cada cliente (empate: a gravada antes) e as não lidas.
  const { messages } = await readParts({
    messages: sql`${m("id")} in (select distinct on (customer_id) id from messages order by customer_id, created_at desc, seq)
      or (${m("from")} = 'cliente' and ${m("readAt")} is null)`,
  });
  // A lista mostra todos os clientes: só as colunas que ela usa (e as do `roleOf`), na ordem de cadastro.
  const users = await orm
    .select({ id: usersTable.id, name: usersTable.name, phone: usersTable.phone, email: usersTable.email, role: usersTable.role })
    .from(usersTable)
    .where(notStaff())
    .orderBy(usersTable.seq);
  const lean = users.map((u) => ({ ...u, role: (u.role ?? undefined) as User["role"] }) as User);
  return conversationsFrom({ users: lean, messages }, allowed);
}

export { CONVERSATIONS_PAGE } from "./chat-page";

/**
 * Lista do chat, paginada no banco: os primeiros `limit` clientes na ordem de
 * `getConversations`. "conversas" traz só quem já trocou mensagem; "todos" ou
 * uma busca (nome, e-mail ou telefone, como a busca da tela) trazem todos.
 */
export async function listConversations(
  scope: Scope,
  { tab, q, limit }: { tab: "conversas" | "todos"; q: string; limit: number },
) {
  const inScope = scope.all ? sql`true` : scopedCustomersSql(scope, (await getCatalog()).services);
  const needle = normalize(q.trim());
  const digits = q.replace(/\D/g, "");
  const conditions: SQL[] = [];
  if (needle) {
    const byPhone = digits ? sql`position(${digits} in phone) > 0` : sql`false`;
    conditions.push(sql`(position(${needle} in ${fold(sql`name`)}) > 0 or position(${needle} in email) > 0 or ${byPhone})`);
  } else if (tab === "conversas") {
    conditions.push(sql`last_id is not null`);
  }
  const match = conditions.length ? sql.join(conditions, sql` and `) : sql`true`;
  // Última mensagem de cada cliente (empate: a gravada antes) e as não lidas, como em `conversationsFrom`.
  const base = sql`
    last as (select distinct on (customer_id) customer_id, id, created_at from messages order by customer_id, created_at desc, seq),
    unread as (select customer_id, count(*)::int as n from messages where "from" = 'cliente' and read_at is null group by customer_id),
    base as (
      select users.id, users.seq, users.name, users.phone, users.email, last.id as last_id, last.created_at as last_at,
        coalesce(unread.n, 0) as unread
      from users left join last on last.customer_id = users.id left join unread on unread.customer_id = users.id
      where ${customerUsers()} and ${inScope})`;

  const [counts] = (
    await orm.execute<{ total: number; with_messages: number; matched: number }>(sql`
      with ${base} select count(*)::int as total, (count(*) filter (where last_id is not null))::int as with_messages,
        (count(*) filter (where ${match}))::int as matched
      from base`)
  ).rows;
  const page = counts.matched
    ? (
        await orm.execute<{ id: string; name: string; phone: string; email: string; last_id: string | null; unread: number }>(sql`
          with ${base} select id, name, phone, email, last_id, unread from base where ${match}
          order by last_at desc nulls last, ${fold(sql`name`)} collate "C", name collate "C", seq
          limit ${Math.max(1, limit)}`)
      ).rows
    : [];
  const lastIds = page.flatMap((r) => (r.last_id ? [r.last_id] : []));
  const { messages } = lastIds.length
    ? await readParts({ messages: sql`${col(messagesTable, "id")} in (${sql.join(lastIds.map((id) => sql`${id}`), sql`, `)})` })
    : { messages: [] };
  const byId = new Map(messages.map((m) => [m.id, m]));
  const conversations: Conversation[] = page.map((r) => ({
    customer: { id: r.id, name: r.name, phone: r.phone, email: r.email },
    lastMessage: (r.last_id && byId.get(r.last_id)) || null,
    unread: r.unread,
  }));
  return { conversations, total: counts.total, withMessages: counts.with_messages, matched: counts.matched };
}

/** Um cliente do chat, se existe e o escopo o vê (para abrir a conversa mesmo fora da página da lista). */
export async function getChatCustomer(scope: Scope, id: string): Promise<Conversation["customer"] | null> {
  const inScope = scope.all ? sql`true` : scopedCustomersSql(scope, (await getCatalog()).services);
  const rows = await orm.execute<Conversation["customer"]>(sql`
    select id, name, phone, email from users where id = ${id} and ${customerUsers()} and ${inScope}`);
  return rows.rows[0] ?? null;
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
