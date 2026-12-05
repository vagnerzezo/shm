import { canOpen, scopeOf } from "../access";
import { chatHref } from "../../admin/chat/href";
import { customersFrom } from "../customers";
import { readDb, type ChatMessage, type Db } from "../db";
import { toCustomer } from "../roles";
import { firstName, preview, sendToUsers, type PushMessage } from "./dispatch";

// Aviso no celular quando chega mensagem no chat. Cliente escreveu: a equipe que
// vê esse cliente no chat. Estúdio escreveu: o cliente. Quem escreveu não recebe.

const STUDIO = "Studio Heitor Macks";

export function chatPushMessages(db: Db, message: ChatMessage): PushMessage[] {
  const customer = db.users.find((u) => u.id === message.customerId);
  if (!customer) return [];
  const tag = `chat-${customer.id}`;
  const body = preview(message.text);

  if (message.from !== "cliente") {
    if (customer.disabledAt || customer.id === message.authorId) return [];
    const author = message.authorId ? db.users.find((u) => u.id === message.authorId) : undefined;
    const title = author ? `${firstName(author.name)} respondeu` : STUDIO;
    return [{ userId: customer.id, payload: { title, body, url: "/mensagens", tag } }];
  }

  const payload = {
    title: `Mensagem de ${firstName(customer.name)}`,
    body,
    url: chatHref({ tab: "conversas", cliente: customer.id }),
    tag,
  };
  return db.users
    .filter((u) => !u.disabledAt && u.id !== customer.id)
    .map(toCustomer)
    .filter((u) => canOpen(u, "chat"))
    .filter((u) => u.role === "admin" || customersFrom(db, scopeOf(u), "ficha").some((c) => c.id === customer.id))
    .map((u) => ({ userId: u.id, payload }));
}

export async function sendChatPush(message: ChatMessage): Promise<void> {
  await sendToUsers(chatPushMessages(await readDb(), message));
}
