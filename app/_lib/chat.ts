import type { Scope } from "./access";
import { roleOf } from "./auth";
import { customersFrom, getCustomers } from "./customers";
import { and, sql } from "drizzle-orm";
import { col, readDb, readParts, schedulePush, updateDb, type ChatMessage, type Db, type User } from "./db";
import { messages as messagesTable } from "./db-schema";
import { chatPushMessages } from "./push/chat-recipients";

export type Conversation = {
  customer: { id: string; name: string; phone: string; email: string };
  lastMessage: ChatMessage | null;
  /** Mensagens do cliente que o admin ainda não abriu. */
  unread: number;
};

const isUnread = (m: ChatMessage) => m.from === "cliente" && !m.readAt;

/** Clientes que o escopo vê no chat: barbeiro, os da ficha dele (horário com ele ou cadastrados por ele). */
async function chatCustomerIds(scope?: Scope): Promise<Set<string> | null> {
  if (!scope || scope.all) return null;
  return new Set((await getCustomers(scope, "ficha")).map((c) => c.id));
}

/** Todos os clientes (barbeiro: só os dele), com quem falou por último no topo. */
export async function getConversations(scope?: Scope): Promise<Conversation[]> {
  const allowed = await chatCustomerIds(scope);
  const db = await readDb();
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
  const db = await readDb();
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
  const saved = await updateDb((db) => {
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
    return { message: { ...message }, pushes: chatPushMessages(db, message) };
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
  const db = preloaded ?? (await readDb());
  const allowed = scope && !scope.all ? new Set(customersFrom(db, scope, "ficha").map((c) => c.id)) : null;
  return db.messages.filter((m) => isUnread(m) && (!allowed || allowed.has(m.customerId))).length;
}

/** Marca como lidas as mensagens do cliente. Devolve quantas mudaram. */
export function markConversationRead(customerId: string) {
  return updateDb((db) => {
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
  return updateDb((db) => {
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
