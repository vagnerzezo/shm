import {
  formatLongDate,
  freeProfessionals,
  getSlots,
  isClosed,
  isRealDate,
  isTime,
  nowInStudio,
  pickProfessional,
  toMinutes,
  type Busy,
} from "../availability";
import { catalogOf } from "../catalog";
import { getScopedCustomerIds } from "../customers";
import { sql } from "drizzle-orm";
import { col, expiredNotices, updateParts, type Db, type StoredReservation } from "../db";
import * as t from "../db-schema";
import type { Scope } from "../access";
import { DomainError } from "../errors";
import { pushReservationNotice, RESCHEDULED_PREFIX } from "../notifications";
import { normalizeNewlines } from "./messages";
import { busyFrom, inScope, isCancelled, isPast, keepOrPick, professionalIdOf } from "../reservations";
import { resetReminder } from "../reminders";
import { roleOf } from "../roles";
import { rulesOf } from "../schedule";
import { findService, isActiveService, type Service } from "../services";

// Marcar, remarcar e cancelar. A conferência do horário e a gravação
// acontecem na mesma transação, com trava por dia (`agenda|<data>`), então duas
// pessoas não pegam o mesmo horário, e marcações de dias diferentes não se
// esperam. E-mails, mensagens e redirecionamentos ficam com quem chama
// (Server Action ou rota da API).

/** Partes do banco que uma marcação usa: os dias envolvidos, a reserva mexida e as contas citadas. */
function bookingParts({ dates = [], reservationId, userIds = [] }: { dates?: string[]; reservationId?: string; userIds?: (string | undefined)[] }) {
  const list = (values: string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);
  const date = col(t.reservations, "date");
  const id = col(t.reservations, "id");
  const reservations = sql.join(
    [
      dates.length ? sql`${date} in (${list(dates)})` : sql`false`,
      reservationId ? sql`${id} = ${reservationId}` : sql`false`,
    ],
    sql` or `,
  );
  const ids = userIds.filter((u): u is string => Boolean(u));
  return {
    reservations,
    // Clientes dos dias (o erro de conflito cita o nome), o dono da reserva e quem fez.
    users: sql`${col(t.users, "id")} in (select user_id from reservations where ${reservations})
      or ${ids.length ? sql`${col(t.users, "id")} in (${list(ids)})` : sql`false`}`,
    services: true,
    professionals: true,
    closures: true,
    messages: sql`false`,
    notifications: expiredNotices(),
  } as const;
}

const BOOKING_SETTINGS = ["schedule", "reminder"] as const;
const dayLocks = (dates: string[]) => dates.map((d) => `agenda|${d}`);
const reservationLock = (id: string) => `reserva|${id}`;

export type BookingInput = { serviceId: string; date: string; time: string };

export const MAX_ITEMS = 10;
const NOTE_MAX = 300;

const invalid = (message: string, field?: string) =>
  new DomainError("validation", message, field ? { [field]: message } : undefined);
/** Observação sem espaços nas pontas, ou `undefined`. Acima do limite é erro no campo `note` (nunca corta). */
function cleanNote(note: unknown): string | undefined {
  const clean = typeof note === "string" ? normalizeNewlines(note).trim() : "";
  if (clean.length > NOTE_MAX) {
    const message = `A observação pode ter no máximo ${NOTE_MAX} caracteres.`;
    throw new DomainError("validation", message, { note: message });
  }
  return clean || undefined;
}

function assertDate(date: unknown): asserts date is string {
  if (!isRealDate(date)) throw invalid("Informe uma data válida (AAAA-MM-DD).", "date");
}

function assertTime(time: unknown): asserts time is string {
  if (!isTime(time)) throw invalid("Informe um horário válido (HH:MM).", "time");
}

/** Cliente marca um ou mais horários. Tudo ou nada. Devolve os ids, na ordem dos itens. */
export async function bookForCustomer(userId: string, items: BookingInput[], note?: unknown): Promise<string[]> {
  if (!Array.isArray(items) || items.length === 0) throw invalid("Escolha pelo menos um horário.", "items");
  if (items.length > MAX_ITEMS) throw invalid(`Marque no máximo ${MAX_ITEMS} horários por vez.`, "items");
  const keys = new Set<string>();
  for (const item of items) {
    if (!item || typeof item !== "object" || typeof item.serviceId !== "string") throw invalid("Informe o serviço.", "items");
    assertDate(item.date);
    assertTime(item.time);
    const key = `${item.serviceId}|${item.date}|${item.time}`;
    if (keys.has(key)) throw invalid("O mesmo horário aparece duas vezes.", "items");
    keys.add(key);
  }
  const cleanedNote = cleanNote(note);
  const dates = [...new Set(items.map((i) => i.date))];

  return updateParts(bookingParts({ dates, userIds: [userId] }), BOOKING_SETTINGS, dayLocks(dates), (db) => {
    const user = db.users.find((u) => u.id === userId);
    if (!user || user.disabledAt) throw new DomainError("forbidden", "Sua conta não pode marcar horários.");
    assertNoOverlap(items, catalogOf(db).services);
    // Barbeiro não agenda como cliente (para isso usa outra conta).
    if (roleOf(user) === "barbeiro") throw new DomainError("forbidden", "Conta de barbeiro não marca horários. Use uma conta de cliente.");
    const { services } = catalogOf(db);
    const rules = rulesOf(db);
    const now = nowInStudio();
    const busy: Busy[] = busyFrom(db.reservations, services, { ownerId: userId, from: now.date });
    const ids: string[] = [];
    for (const { serviceId, date, time } of items) {
      const service = findService(services, serviceId);
      if (!service || !isActiveService(service)) throw invalid("Esse serviço não está disponível.", "items");
      if (!getSlots(service, date, now, busy, rules).includes(time)) {
        throw new DomainError("slot_unavailable", "Um dos horários não está mais disponível. Remova-o e escolha outro.");
      }
      // Sem profissional fixo, vai o livre com menos atendimentos no dia.
      const professionalId = pickProfessional(service, date, time, busy, rules) ?? undefined;
      const id = crypto.randomUUID();
      db.reservations.push({
        id,
        userId,
        serviceId,
        priceCents: service.priceCents,
        professionalId,
        date,
        time,
        note: cleanedNote,
      });
      resetReminder(db, db.reservations.at(-1)!);
      pushReservationNotice(db, "reserva_marcada", db.reservations.at(-1)!, userId);
      ids.push(id);
      // Os próximos itens do mesmo pedido enxergam este: o cliente e o profissional ficam ocupados.
      const start = toMinutes(time);
      const slot = { date, start, end: start + service.durationMinutes };
      busy.push(slot, { ...slot, professionalId: professionalId ?? null });
    }
    return ids;
  });
}

/** Itens do mesmo pedido que se sobrepõem são erro da lista (400), não horário ocupado (409). */
function assertNoOverlap(items: BookingInput[], services: Service[]) {
  const spans = items.flatMap(({ serviceId, date, time }) => {
    const service = findService(services, serviceId);
    if (!service) return []; // serviço inexistente é conferido depois
    const start = toMinutes(time);
    return [{ date, start, end: start + service.durationMinutes }];
  });
  for (const [i, a] of spans.entries()) {
    for (const b of spans.slice(i + 1)) {
      if (a.date === b.date && a.start < b.end && b.start < a.end) {
        throw invalid("Dois horários do pedido se sobrepõem. Remova um deles.", "items");
      }
    }
  }
}

function ownReservation(db: Pick<Db, "reservations">, userId: string, id: string) {
  const r = db.reservations.find((r) => r.id === id && r.userId === userId);
  if (!r || isCancelled(r)) throw new DomainError("not_found", "Reserva não encontrada.");
  return r;
}

/**
 * Cliente troca o dia/horário de uma reserva futura e, na mesma transação,
 * avisa o estúdio pelo chat. Devolve a reserva como era e o nome do serviço.
 */
export async function rescheduleForCustomer(userId: string, id: string, date: unknown, time: unknown) {
  assertDate(date);
  assertTime(time);
  const parts = bookingParts({ dates: [date], reservationId: id, userIds: [userId] });
  return updateParts(parts, BOOKING_SETTINGS, [...dayLocks([date]), reservationLock(id)], (db) => {
    const r = ownReservation(db, userId, id);
    const now = nowInStudio();
    if (isPast(r, now)) throw invalid("Esse horário já passou e não pode ser remarcado.");
    if (r.date === date && r.time === time) throw invalid("Escolha um dia ou horário diferente.");
    const { services } = catalogOf(db);
    const service = findService(services, r.serviceId);
    if (!service || !isActiveService(service)) {
      throw invalid("Esse serviço não está mais disponível para remarcar. Fale com o estúdio.");
    }
    const rules = rulesOf(db);
    const busy = busyFrom(db.reservations, services, { ownerId: userId, ignoreId: id, from: now.date });
    if (!getSlots(service, date, now, busy, rules).includes(time)) {
      throw new DomainError("slot_unavailable", "Esse horário não está mais disponível. Escolha outro.");
    }
    const before: StoredReservation = { ...r };
    Object.assign(r, { date, time, professionalId: keepOrPick(r.professionalId, service, date, time, busy, rules) });
    // Horário novo: o lembrete vale de novo (se ainda der tempo).
    resetReminder(db, r);
    db.messages.push({
      id: crypto.randomUUID(),
      customerId: userId,
      from: "cliente",
      text: rescheduledText(service.name, before, date, time),
      createdAt: new Date().toISOString(),
    });
    pushReservationNotice(db, "reserva_remarcada", r, userId, { previousProfessionalId: professionalIdOf(before, service) });
    return { before, serviceName: service.name };
  });
}

/** Aviso no chat quando o cliente remarca (o estúdio fica sabendo). */
export function rescheduledText(serviceName: string, before: { date: string; time: string }, date: string, time: string) {
  return `${RESCHEDULED_PREFIX}${serviceName}: de ${formatLongDate(before.date)} às ${before.time} para ${formatLongDate(date)} às ${time}.`;
}

/** Cliente cancela uma reserva futura. Devolve a reserva como era. */
export async function cancelForCustomer(userId: string, id: string): Promise<StoredReservation> {
  const parts = bookingParts({ reservationId: id, userIds: [userId] });
  return updateParts(parts, BOOKING_SETTINGS, [reservationLock(id)], (db) => {
    const r = ownReservation(db, userId, id);
    if (isPast(r, nowInStudio())) throw invalid("Esse horário já passou e não pode ser cancelado.");
    const before: StoredReservation = { ...r };
    Object.assign(r, { cancelledAt: new Date().toISOString(), cancelledBy: "cliente" });
    pushReservationNotice(db, "reserva_cancelada", r, userId);
    return before;
  });
}

/**
 * Regras do estúdio para um horário: o dia não pode estar fechado e precisa
 * haver um profissional livre. Não valem a janela, a antecedência nem o
 * horário de funcionamento. Devolve quem atende.
 */
function adminSlot(
  db: Pick<Db, "users" | "reservations" | "services" | "professionals" | "closures" | "schedule">,
  serviceId: string,
  date: string,
  time: string,
  { ignoreId, current, only }: { ignoreId?: string; current?: string; only?: string } = {},
) {
  const { services, nameOf } = catalogOf(db);
  const service = findService(services, serviceId);
  if (!service) throw invalid("Serviço não encontrado.", "serviceId");
  // Barbeiro marcando pelo painel: só serviços dele, e quem atende é ele.
  if (only && service.professionalId && service.professionalId !== only) {
    throw invalid("Esse serviço é de outro profissional.", "serviceId");
  }
  const rules = rulesOf(db);
  if (isClosed(date, rules, service.professionalId)) {
    throw invalid(
      `A agenda está fechada nesse dia${service.professionalName ? ` para ${service.professionalName}` : ""}. Reabra o período em Configurações se precisar.`,
      "date",
    );
  }
  const busy = busyFrom(db.reservations, services, { ignoreId });
  const start = toMinutes(time);
  const end = start + service.durationMinutes;
  if (only && !service.professionalId) {
    if (!freeProfessionals(service, date, start, end, busy, rules).includes(only)) {
      throw new DomainError("slot_unavailable", `${nameOf(only) ?? "Você"} não está livre nesse horário. Escolha outro.`);
    }
    return { service, professionalId: only };
  }
  if (freeProfessionals(service, date, start, end, busy, rules).length === 0) {
    if (!service.professionalId) {
      throw new DomainError(
        "slot_unavailable",
        "Nenhum profissional está livre nesse horário (agenda cheia ou período fechado). Escolha outro.",
      );
    }
    const conflict = db.reservations.find((r) => {
      const other = findService(services, r.serviceId);
      if (r.id === ignoreId || isCancelled(r) || r.date !== date || !other) return false;
      if (professionalIdOf(r, other) !== service.professionalId) return false;
      const otherStart = toMinutes(r.time);
      return start < otherStart + other.durationMinutes && otherStart < end;
    });
    const who = db.users.find((u) => u.id === conflict?.userId)?.name ?? "outro cliente";
    throw new DomainError(
      "slot_unavailable",
      `Esse horário bate com a reserva de ${who} às ${conflict?.time ?? time} com ${service.professionalName ?? "o profissional"}.`,
    );
  }
  return { service, professionalId: keepOrPick(current, service, date, time, busy, rules) };
}

/**
 * Estúdio marca para um cliente (pode ser em data passada, para registrar um atendimento). Devolve o id.
 * Barbeiro só marca em data passada para cliente que já está na ficha dele: senão
 * uma reserva antiga inventada traria qualquer cliente para a ficha e o chat.
 */
export async function bookByAdmin(
  input: {
    customerId: string;
    serviceId: string;
    date: unknown;
    time: unknown;
    note?: unknown;
  },
  scope: Scope = { all: true },
  actorId?: string,
): Promise<string> {
  if (!isRealDate(input.date)) throw invalid("Escolha a data.", "date");
  if (!isTime(input.time)) throw invalid("Escolha o horário.", "time");
  const { customerId, serviceId, date, time } = input;
  const note = cleanNote(input.note);
  if (!scope.all && isPast({ date, time }, nowInStudio())) {
    const mine = await getScopedCustomerIds(scope);
    if (mine && !mine.has(customerId)) {
      throw invalid("Data passada só para cliente que já é seu. Para outro cliente, escolha um horário a partir de agora.", "date");
    }
  }
  const parts = bookingParts({ dates: [date], userIds: [customerId, actorId] });
  return updateParts(parts, BOOKING_SETTINGS, dayLocks([date]), (db) => {
    const customer = db.users.find((u) => u.id === customerId && roleOf(u) === "cliente");
    if (!customer) throw invalid("Escolha o cliente.", "customerId");
    if (customer.disabledAt) throw invalid("Esse cliente está desativado. Reative a conta antes de marcar.", "customerId");
    const listed = findService(catalogOf(db).services, serviceId);
    if (!listed || !isActiveService(listed)) throw invalid("Escolha um serviço ativo.", "serviceId");
    const only = scope.all ? undefined : scope.professionalId;
    const { service, professionalId } = adminSlot(db, serviceId, date, time, { only });
    const id = crypto.randomUUID();
    db.reservations.push({
      id,
      userId: customerId,
      serviceId,
      priceCents: service.priceCents,
      professionalId,
      date,
      time,
      note,
      createdBy: "admin",
    });
    resetReminder(db, db.reservations.at(-1)!);
    pushReservationNotice(db, "reserva_marcada", db.reservations.at(-1)!, actorId);
    return id;
  });
}

/** Estúdio remarca uma reserva futura. Devolve a reserva como era. */
export async function rescheduleByAdmin(
  id: string,
  date: unknown,
  time: unknown,
  scope: Scope = { all: true },
  actorId?: string,
): Promise<StoredReservation> {
  if (!isRealDate(date)) throw invalid("Escolha a data.", "date");
  if (!isTime(time)) throw invalid("Escolha o horário.", "time");
  const parts = bookingParts({ dates: [date], reservationId: id, userIds: [actorId] });
  return updateParts(parts, BOOKING_SETTINGS, [...dayLocks([date]), reservationLock(id)], (db) => {
    const r = db.reservations.find((r) => r.id === id);
    if (!r || isCancelled(r) || !inScope(db, r, scope)) throw new DomainError("not_found", "Reserva não encontrada.");
    if (isPast(r, nowInStudio())) throw invalid("Esse horário já passou e não pode ser remarcado.");
    if (r.date === date && r.time === time) throw invalid("Escolha um dia ou horário diferente.");
    const only = scope.all ? undefined : scope.professionalId;
    const { professionalId } = adminSlot(db, r.serviceId, date, time, { ignoreId: id, current: r.professionalId, only });
    const before: StoredReservation = { ...r };
    Object.assign(r, { date, time, professionalId });
    resetReminder(db, r);
    pushReservationNotice(db, "reserva_remarcada", r, actorId, {
      previousProfessionalId: professionalIdOf(before, findService(catalogOf(db).services, r.serviceId)),
    });
    return before;
  });
}
