import { freeProfessionals, nowInStudio, pickProfessional, toMinutes, type AvailabilityRules, type Busy } from "./availability";
import type { Scope } from "./access";
import { catalogOf, type NameOf } from "./catalog";
import { and, sql, type SQL } from "drizzle-orm";
import { col, expiredNotices, orm, readParts, updateParts, type Db, type Role, type StoredReservation } from "./db";
import { reservations as reservationsTable, users as usersTable } from "./db-schema";
import { pushReservationNotice } from "./notifications";
import { findService, type Service } from "./services";

export type Reservation = StoredReservation & { service: Service };

/** Reserva vista pelo estúdio: inclui quem marcou. */
export type AgendaReservation = Reservation & {
  customer: { id: string; name: string; phone: string; email: string };
};

export const isCancelled = (r: Pick<StoredReservation, "cancelledAt">) => Boolean(r.cancelledAt);

/** Código de quem atende a reserva. `null`: reserva antiga de serviço sem profissional fixo. */
export function professionalIdOf(r: Pick<StoredReservation, "professionalId">, service: Pick<Service, "professionalId"> | undefined) {
  return r.professionalId ?? service?.professionalId ?? null;
}

/** Reservas ativas do cliente (sem as canceladas), em ordem cronológica. */
export async function getReservations(userId: string): Promise<Reservation[]> {
  const db = await readParts({
    reservations: reservationsWhere({ userId, includeCancelled: false }),
    services: true,
    professionals: true,
  });
  const { services, nameOf } = catalogOf(db);
  return db.reservations
    .filter((r) => r.userId === userId && !isCancelled(r))
    .flatMap((r) => {
      const service = findService(services, r.serviceId);
      return service ? [{ ...r, service: asBooked(service, r, nameOf) }] : [];
    })
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

/**
 * O serviço como foi marcado nesta reserva: com o preço cobrado (o do catálogo
 * pode ter mudado depois) e com o profissional que atende.
 */
function asBooked(service: Service, r: StoredReservation, nameOf: NameOf): Service {
  const professionalId = professionalIdOf(r, service) ?? undefined;
  return { ...service, priceCents: r.priceCents ?? service.priceCents, professionalId, professionalName: nameOf(professionalId) };
}

export function isPast(r: { date: string; time: string }, now: { date: string; minutes: number }) {
  return r.date < now.date || (r.date === now.date && toMinutes(r.time) <= now.minutes);
}

type StatusFields = Pick<StoredReservation, "date" | "time" | "attendance" | "cancelledAt">;

/** Atendimento que aconteceu: não foi cancelado, o horário passou e o cliente não foi marcado como falta. */
export function isDone(r: StatusFields, now: { date: string; minutes: number }) {
  return !isCancelled(r) && isPast(r, now) && r.attendance !== "faltou";
}

export type ReservationStatus = "agendado" | "realizado" | "faltou" | "cancelada";

export function statusOf(r: StatusFields, now: { date: string; minutes: number }): ReservationStatus {
  if (isCancelled(r)) return "cancelada";
  if (!isPast(r, now)) return "agendado";
  return r.attendance === "faltou" ? "faltou" : "realizado";
}

/** A reserva é do profissional do escopo (admin: sempre). */
export function inScope(db: Pick<Db, "services" | "professionals">, r: StoredReservation, scope: Scope): boolean {
  return scope.all || professionalIdOf(r, findService(catalogOf(db).services, r.serviceId)) === scope.professionalId;
}

/**
 * Marca a reserva como cancelada (não apaga: fica no histórico). Devolve a
 * reserva como estava antes, ou `null` se ela não existe ou já estava cancelada.
 */
export async function markCancelled(
  id: string,
  by: Role,
  options: { userId?: string; reason?: string; actorId?: string } = {},
  scope: Scope = { all: true },
): Promise<StoredReservation | null> {
  // Só a reserva, o cliente dela e quem cancelou. Trava só esta reserva.
  const parts = {
    reservations: sql`${col(reservationsTable, "id")} = ${id}`,
    users: sql`${col(usersTable, "id")} in (select user_id from reservations where id = ${id}) or ${col(usersTable, "id")} = ${options.actorId ?? options.userId ?? ""}`,
    services: true,
    professionals: true,
    notifications: expiredNotices(),
  } as const;
  return updateParts(parts, [], [`reserva|${id}`], (db) => {
    const r = db.reservations.find((r) => r.id === id && (!options.userId || r.userId === options.userId));
    if (!r || isCancelled(r) || !inScope(db, r, scope)) return null;
    const before = { ...r };
    Object.assign(r, { cancelledAt: new Date().toISOString(), cancelledBy: by, cancelReason: options.reason || undefined });
    pushReservationNotice(db, "reserva_cancelada", r, options.actorId ?? options.userId);
    return before;
  });
}

/**
 * Reservas de todos os clientes entre `from` e `to` (inclusive), em ordem
 * cronológica. As canceladas só vêm com `includeCancelled` (histórico).
 */
export async function getAgenda(
  from?: string,
  to?: string,
  options: { includeCancelled?: boolean; scope?: Scope; customerId?: string } = {},
): Promise<AgendaReservation[]> {
  // Só as reservas do período (e do cliente, se pedido) e os clientes delas, não o banco inteiro.
  const where = reservationsWhere({ from, to, userId: options.customerId, includeCancelled: options.includeCancelled ?? false });
  const db = await readParts({
    reservations: where,
    users: sql`${col(usersTable, "id")} in (select ${col(reservationsTable, "userId")} from "reservations" where ${where})`,
    services: true,
    professionals: true,
  });
  return agendaFrom(db, from, to, options);
}

/** Filtro das reservas para `readParts`: período (inclusive), cliente e, sem `includeCancelled`, só as ativas. */
export function reservationsWhere(f: { from?: string; to?: string; userId?: string; includeCancelled: boolean }): SQL | true {
  const conditions = [
    f.from && sql`${col(reservationsTable, "date")} >= ${f.from}`,
    f.to && sql`${col(reservationsTable, "date")} <= ${f.to}`,
    f.userId && sql`${col(reservationsTable, "userId")} = ${f.userId}`,
    !f.includeCancelled && sql`${col(reservationsTable, "cancelledAt")} is null`,
  ].filter((c): c is SQL => Boolean(c));
  return conditions.length ? and(...conditions)! : true;
}

/** Igual a `getAgenda`, sobre um banco já lido (evita ler de novo na mesma tela). */
export function agendaFrom(
  db: Pick<Db, "reservations" | "users" | "services" | "professionals">,
  from = "0000-01-01",
  to = "9999-12-31",
  { includeCancelled = false, scope }: { includeCancelled?: boolean; scope?: Scope } = {},
): AgendaReservation[] {
  const { services, nameOf } = catalogOf(db);
  const users = new Map(db.users.map((u) => [u.id, u]));
  return db.reservations
    .filter((r) => r.date >= from && r.date <= to && (includeCancelled || !isCancelled(r)))
    .flatMap((r) => {
      const service = findService(services, r.serviceId);
      const user = users.get(r.userId);
      if (!service || !user) return [];
      if (scope && !scope.all && professionalIdOf(r, service) !== scope.professionalId) return [];
      const customer = { id: user.id, name: user.name, phone: user.phone, email: user.email };
      return [{ ...r, service: asBooked(service, r, nameOf), customer }];
    })
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

/**
 * Horários ocupados pelas reservas ativas a partir de `from`. As de `ownerId`
 * vêm sem profissional (bloqueiam o próprio cliente em qualquer serviço); as
 * outras ocupam quem atende. `ignoreId`: a reserva que está sendo remarcada,
 * para o horário atual dela não bloquear os vizinhos.
 */
export function busyFrom(
  reservations: StoredReservation[],
  services: Service[],
  { ownerId, ignoreId, from = "0000-01-01" }: { ownerId?: string; ignoreId?: string; from?: string } = {},
): Busy[] {
  return reservations.flatMap((r) => {
    if (r.date < from || r.id === ignoreId || isCancelled(r)) return [];
    const service = findService(services, r.serviceId);
    if (!service) return [];
    const start = toMinutes(r.time);
    const slot = { date: r.date, start, end: start + service.durationMinutes };
    return [r.userId === ownerId ? slot : { ...slot, professionalId: professionalIdOf(r, service) }];
  });
}

/**
 * Horários ocupados para o agendamento do cliente (sem `userId`: visitante).
 * Lê só as 5 colunas que a conta usa, em linhas (sem o JSON com o nome de cada
 * campo do `readParts`), na mesma ordem de `busyFrom`.
 */
export async function getBookingBusy(userId?: string, ignoreId?: string): Promise<Busy[]> {
  const from = nowInStudio().date;
  const [catalog, result] = await Promise.all([
    readParts({ services: true, professionals: true }),
    orm.execute<{ date: string; time: string; service_id: string; professional_id: string | null; mine: boolean }>(sql`
      select date::text as date, time, service_id, professional_id, user_id = ${userId ?? ""} as mine
      from reservations
      where date >= ${from} and cancelled_at is null${ignoreId ? sql` and id <> ${ignoreId}` : sql``}
      order by seq`),
  ]);
  const { services } = catalogOf(catalog);
  return result.rows.flatMap((r) => {
    const service = findService(services, r.service_id);
    if (!service) return [];
    const start = toMinutes(r.time);
    const slot = { date: r.date, start, end: start + service.durationMinutes };
    return [r.mine ? slot : { ...slot, professionalId: professionalIdOf({ professionalId: r.professional_id ?? undefined }, service) }];
  });
}

/**
 * Quem atende depois de remarcar: num serviço sem profissional fixo, continua
 * o mesmo se ele estiver livre no novo horário; senão, o livre com menos
 * atendimentos no dia. `undefined`: ninguém livre (ou estúdio sem profissionais).
 */
export function keepOrPick(
  current: string | undefined,
  service: Pick<Service, "professionalId" | "durationMinutes">,
  date: string,
  time: string,
  busy: Busy[],
  rules: AvailabilityRules,
): string | undefined {
  const start = toMinutes(time);
  const free = freeProfessionals(service, date, start, start + service.durationMinutes, busy, rules);
  if (current && free.includes(current)) return current;
  return pickProfessional(service, date, time, busy, rules) ?? undefined;
}
