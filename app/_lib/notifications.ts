import { scopeOf } from "./access";
import { agendaHref, weekStart } from "./agenda";
import { nowInStudio } from "./availability";
import { catalogOf } from "./catalog";
import { customersFrom } from "./customers";
import { or, sql } from "drizzle-orm";
import { col, readParts, updateParts, type Db, type Notification, type StoredReservation } from "./db";
import { messages as messagesTable, notifications as notificationsTable, reservations as reservationsTable, users as usersTable } from "./db-schema";
import { shortDate } from "./format";
import { agendaFrom, professionalIdOf, statusOf } from "./reservations";
import { findService } from "./services";
import type { Customer } from "./roles";

/** Começo da mensagem automática que o cliente manda ao remarcar (ver `rescheduledText`). */
export const RESCHEDULED_PREFIX = "Remarquei ";

// Sino de notificações: cada acontecimento vira um aviso (gravado na mesma
// transação da ação). Quem recebe é decidido na leitura: o admin vê tudo, o
// barbeiro o que é do profissional dele, e ninguém vê o que ele mesmo fez.

export type { Notification, NotificationKind } from "./db";

/** Avisos que só o admin recebe. */
const ADMIN_ONLY = new Set<Notification["kind"]>(["cliente_novo", "falha_marketing", "falha_email"]);

/** Grava um aviso e apaga os com mais de 30 dias (o sino não mostra e a tabela não cresce). Use dentro de `updateDb` ou `updateParts` (com os avisos de `expiredNotices`). */
export function pushNotification(db: Pick<Db, "notifications">, n: Omit<Notification, "id" | "at">): void {
  const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
  db.notifications = db.notifications.filter((x) => x.at > cutoff);
  db.notifications.push({ ...n, id: crypto.randomUUID(), at: new Date().toISOString() });
}

/** O aviso é para esta pessoa? */
export function isForUser(n: Notification, user: Customer): boolean {
  if (n.actorId && n.actorId === user.id) return false;
  if (user.role === "admin") return true;
  if (user.role !== "barbeiro" || !user.professionalId || ADMIN_ONLY.has(n.kind)) return false;
  if (n.kind === "dia_fechado") return !n.professionalId || n.professionalId === user.professionalId;
  return n.professionalId === user.professionalId;
}

/**
 * Aviso de reserva marcada, remarcada ou cancelada. O texto diz quem fez:
 * "Ana marcou Corte com Heitor · 25/11 10:00" (cliente) ou
 * "Heitor marcou Corte com Heitor para Ana · 25/11 10:00" (equipe).
 */
export function pushReservationNotice(
  db: Pick<Db, "users" | "services" | "professionals" | "notifications">,
  kind: "reserva_marcada" | "reserva_remarcada" | "reserva_cancelada",
  r: StoredReservation,
  actorId: string | undefined,
  options: { customerName?: string; keepCustomer?: boolean; previousProfessionalId?: string | null } = {},
): void {
  const service = findService(catalogOf(db).services, r.serviceId);
  const customerName = options.customerName ?? db.users.find((u) => u.id === r.userId)?.name ?? "Cliente";
  const actor = actorId ? db.users.find((u) => u.id === actorId) : undefined;
  const verb = { reserva_marcada: "marcou", reserva_remarcada: "remarcou", reserva_cancelada: "cancelou" }[kind];
  const when = `${shortDate(r.date, { year: false })} ${r.time}`;
  const what = service?.name ?? "um horário";
  const byCustomer = !actor || actor.id === r.userId;
  const text = byCustomer
    ? `${customerName} ${verb} ${what} · ${when}`
    : `${actor.name.split(" ")[0]} ${verb} ${what} para ${customerName} · ${when}`;
  const professionalId = professionalIdOf(r, service) ?? undefined;
  const notice = {
    kind,
    actorId,
    ...(options.keepCustomer !== false && { customerId: r.userId }),
    reservationId: r.id,
    date: r.date,
    text,
  };
  pushNotification(db, { ...notice, professionalId });
  // Remarcação que trocou de profissional: quem atendia também fica sabendo (o horário saiu da agenda dele).
  const previous = options.previousProfessionalId ?? undefined;
  if (previous && previous !== professionalId) pushNotification(db, { ...notice, professionalId: previous });
}

const DAY_MS = 86_400_000;

/** Data e hora do estúdio (São Paulo, UTC−3, sem horário de verão desde 2019) como instante ISO. */
const studioInstant = (date: string, time: string) => new Date(`${date}T${time}:00-03:00`).toISOString();
const WINDOW_DAYS = 30;
const MAX_ITEMS = 30;

export type BellItem = { id: string; key: string; text: string; at: string; href: string; unseen: boolean };

/** Chave de leitura de um aviso: o mesmo aviso com outro horário (ex.: "Confirme quem veio") volta a ser novo. */
const readKey = (i: { id: string; at: string }) => `${i.id}|${i.at}`;
const atOfKey = (key: string) => key.slice(key.lastIndexOf("|") + 1);

/**
 * Para onde cada aviso leva. `current` é a reserva como está agora: um "marcou" de
 * uma reserva remarcada depois leva ao dia novo, e o de uma cancelada só ao dia (sem abrir a reserva).
 */
export function hrefOf(n: Notification, current?: { date: string; cancelledAt?: string | null }): string {
  switch (n.kind) {
    case "reserva_marcada":
    case "reserva_remarcada":
    case "reserva_cancelada": {
      const date = current?.date ?? n.date;
      const open = n.kind !== "reserva_cancelada" && !current?.cancelledAt;
      return date ? agendaHref("dia", date, open ? n.reservationId : undefined) : "/admin/agenda";
    }
    case "dia_fechado":
      return n.date ? agendaHref("dia", n.date) : "/admin/agenda";
    case "falha_marketing":
      return "/admin/marketing/historico?status=falha";
    case "cliente_novo":
    case "falha_email":
      return n.customerId ? `/admin/clientes/${n.customerId}` : "/admin/clientes";
  }
}

/**
 * O sino da pessoa: avisos dela (últimos 30 dias), mensagens de clientes do
 * escopo dela e um item "Confirme quem veio" quando houver horários desta
 * semana sem veio/faltou. Mais recentes primeiro, até 30.
 */
/** O que o sino e o contador do chat leem (ver `readPanelDb`). */
export type PanelDb = Pick<Db, "users" | "notifications" | "messages" | "reservations" | "services" | "professionals" | "studio">;

/**
 * Leitura da moldura do painel, sem o banco inteiro: os avisos e as mensagens
 * de clientes mais novos dos últimos 30 dias, as mensagens não lidas, as
 * reservas desta semana até hoje e as citadas nos avisos, e só as contas
 * envolvidas. Barbeiro: também as reservas dele com os clientes das
 * mensagens, que dizem quais clientes ele vê no chat.
 */
export async function readPanelDb(user: Customer | null): Promise<PanelDb> {
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS).toISOString();
  const today = nowInStudio().date;
  const week = weekStart(today);
  const r = (prop: Parameters<typeof col<typeof reservationsTable>>[1]) => col(reservationsTable, prop);
  const n = (prop: Parameters<typeof col<typeof notificationsTable>>[1]) => col(notificationsTable, prop);
  const m = (prop: Parameters<typeof col<typeof messagesTable>>[1]) => col(messagesTable, prop);
  const barber = user?.role === "barbeiro" && user.professionalId ? user : null;
  // Clientes que o barbeiro pode ver (um pouco a mais: o sino confere com `customersFrom`).
  const reach = barber
    ? sql`and (customer_id in (select user_id from reservations where professional_id = ${barber.professionalId} or professional_id is null)
        or customer_id in (select id from users where created_by = ${barber.id}))`
    : sql``;
  // O sino mostra até 30 itens: bastam as mensagens de clientes mais novas da janela (com folga
  // para as que ele pula) e as não lidas, que o contador do chat usa.
  const messages = sql`${m("id")} in (select id from messages where "from" = 'cliente' and created_at > ${since} ${reach}
      order by created_at desc limit ${BELL_MESSAGES})
    or (${m("from")} = 'cliente' and ${m("readAt")} is null)`;
  // Avisos: os mais novos da janela (barbeiro: os dele ou do estúdio todo), com folga.
  const notices = sql`${n("id")} in (select id from notifications where at > ${since}
      ${barber ? sql`and (professional_id = ${barber.professionalId} or professional_id is null)` : sql``}
      order by at desc limit ${BELL_NOTICES})`;
  const reservations = or(
    // "Confirme quem veio": desta semana até hoje.
    sql`${r("date")} between ${week} and ${today}`,
    // As citadas nos avisos, para o link levar ao dia atual da reserva.
    sql`${r("id")} in (select reservation_id from notifications where ${notices})`,
    // Barbeiro: as reservas dos clientes dessas mensagens dizem se o cliente é dele. Reservas
    // antigas sem quem atende ficam junto: o profissional vem do serviço.
    barber
      ? sql`(${r("professionalId")} = ${barber.professionalId} or ${r("professionalId")} is null)
          and ${r("userId")} in (select customer_id from messages where ${messages})`
      : undefined,
  )!;
  return readParts(
    {
      // Quem abriu, os clientes das mensagens e os das reservas.
      users: sql`${col(usersTable, "id")} = ${user?.id ?? ""}
        or ${col(usersTable, "id")} in (select customer_id from messages where ${messages})
        or ${col(usersTable, "id")} in (select user_id from reservations where ${reservations})`,
      services: true,
      professionals: true,
      notifications: notices,
      messages,
      reservations,
    },
    ["studio"],
  );
}

/** Mensagens de clientes e avisos que a moldura lê para o sino (ele mostra 30; o resto é folga). */
const BELL_MESSAGES = 100;
const BELL_NOTICES = 100;

export async function getBell(user: Customer, preloaded?: PanelDb): Promise<{ unseen: number; items: BellItem[] }> {
  const staff = user.role === "admin" || (user.role === "barbeiro" && Boolean(user.professionalId));
  if (!staff) return { unseen: 0, items: [] };
  const scope = scopeOf(user);
  // A moldura do painel passa o banco que já leu: uma leitura só por tela.
  const db = preloaded ?? (await readPanelDb(user));
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS).toISOString();
  const me = db.users.find((u) => u.id === user.id);
  const seenAt = me?.notificationsSeenAt;
  const seen = seenAt && seenAt > since ? seenAt : since;
  const read = new Set(me?.notificationsRead ?? []);
  const items: Omit<BellItem, "unseen" | "key">[] = [];

  const reservations = new Map(db.reservations.map((r) => [r.id, r]));
  for (const n of db.notifications) {
    if (n.at > since && isForUser(n, user)) {
      const current = n.reservationId ? reservations.get(n.reservationId) : undefined;
      items.push({ id: n.id, text: n.text, at: n.at, href: hrefOf(n, current) });
    }
  }

  const allowed = scope.all ? null : new Set(customersFrom(db, scope, "ficha").map((c) => c.id));
  const names = new Map(db.users.map((u) => [u.id, u.name]));
  // Ao remarcar, o cliente gera um aviso e uma mensagem automática no chat, gravados juntos:
  // o sino mostra só o aviso (que leva à agenda). A mensagem continua no chat.
  const rescheduledBy = db.notifications
    .filter((n) => n.kind === "reserva_remarcada" && n.actorId && n.at > since)
    .map((n) => ({ customerId: n.actorId!, at: Date.parse(n.at) }));
  const isRescheduleEcho = (m: { customerId: string; createdAt: string; text: string }) =>
    m.text.startsWith(RESCHEDULED_PREFIX) &&
    rescheduledBy.some((r) => r.customerId === m.customerId && Math.abs(r.at - Date.parse(m.createdAt)) <= 2000);
  for (const m of db.messages) {
    if (m.from !== "cliente" || m.createdAt <= since || (allowed && !allowed.has(m.customerId))) continue;
    if (isRescheduleEcho(m)) continue;
    items.push({
      id: `msg-${m.id}`,
      text: `Mensagem de ${names.get(m.customerId) ?? "cliente"}: ${m.text.length > 60 ? `${m.text.slice(0, 60)}…` : m.text}`,
      at: m.createdAt,
      href: `/admin/chat?cliente=${m.customerId}`,
    });
  }

  // Horários desta semana que já passaram e estão sem veio/faltou: um item só, com a contagem.
  const now = nowInStudio();
  const pending = agendaFrom(db, weekStart(now.date), now.date, { scope }).filter(
    (r) => statusOf(r, now) !== "agendado" && !r.attendance,
  );
  if (pending.length > 0) {
    const latest = pending.at(-1)!;
    items.push({
      id: "confirme-quem-veio",
      text: `Confirme quem veio: ${pending.length} ${pending.length === 1 ? "horário" : "horários"} sem marcação`,
      at: studioInstant(latest.date, latest.time),
      href: agendaHref("dia", latest.date, latest.id),
    });
  }

  const sorted = items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_ITEMS);
  const shown = sorted.map((i) => {
    const key = readKey(i);
    return { ...i, key, unseen: i.at > seen && !read.has(key) };
  });
  return { unseen: shown.filter((i) => i.unseen).length, items: shown };
}

/**
 * Clicou num aviso: só ele passa a ser lido. Chaves que já ficaram para trás
 * (antes do "visto" ou fora dos 30 dias) saem da lista, para ela não crescer.
 */
export async function markBellItemRead(userId: string, key: string): Promise<void> {
  if (typeof key !== "string" || key.length > 200 || Number.isNaN(Date.parse(atOfKey(key)))) return;
  const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS).toISOString();
  await updateParts({ users: oneUser(userId) }, [], [`sino|${userId}`], (db) => {
    const user = db.users.find((u) => u.id === userId);
    if (!user) return;
    const floor = user.notificationsSeenAt && user.notificationsSeenAt > since ? user.notificationsSeenAt : since;
    if (atOfKey(key) <= floor) return;
    const kept = (user.notificationsRead ?? []).filter((k) => atOfKey(k) > floor && k !== key);
    user.notificationsRead = [...kept, key];
  });
}

/**
 * "Marcar todas como lidas": o que a tela mostrou passa a ser visto. `upTo` é o horário do
 * aviso mais novo da lista aberta, para não marcar um que chegou depois e não
 * apareceu. Sem ele (ou no futuro, ou inválido), vale agora. Nunca volta atrás.
 */
export async function markBellSeen(userId: string, upTo?: string): Promise<void> {
  const now = new Date().toISOString();
  const valid = typeof upTo === "string" && !Number.isNaN(Date.parse(upTo));
  const at = valid ? new Date(Math.min(Date.parse(upTo), Date.parse(now))).toISOString() : now;
  await updateParts({ users: oneUser(userId) }, [], [`sino|${userId}`], (db) => {
    const user = db.users.find((u) => u.id === userId);
    if (!user) return;
    if (!(user.notificationsSeenAt && user.notificationsSeenAt >= at)) user.notificationsSeenAt = at;
    const kept = (user.notificationsRead ?? []).filter((k) => atOfKey(k) > user.notificationsSeenAt!);
    user.notificationsRead = kept.length ? kept : undefined;
  });
}

/** Só a linha do usuário (o sino grava só nela). */
const oneUser = (userId: string) => sql`${col(usersTable, "id")} = ${userId}`;
