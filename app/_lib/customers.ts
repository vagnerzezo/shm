import type { Scope } from "./access";
import { roleOf } from "./roles";
import { nowInStudio } from "./availability";
import { sql } from "drizzle-orm";
import { col, orm, readParts, type Consent, type Db, type Role } from "./db";
import { reservations as reservationsTable, users as usersTable } from "./db-schema";
import { notStaffUsers } from "./user-filters";
import { catalogOf } from "./catalog";
import { isCancelled, isDone, isPast, professionalIdOf } from "./reservations";
import { findService } from "./services";

/** Cliente visto pelo admin, com os números das reservas dele. */
export type CustomerSummary = {
  id: string;
  name: string;
  phone: string;
  email: string;
  consent: Consent;
  adminNote: string;
  createdAt: string;
  disabledAt: string | null;
  visits: number;
  /** Faltas marcadas pelo admin. */
  missed: number;
  /** Reservas canceladas (pelo cliente ou pelo estúdio). */
  cancelled: number;
  spentCents: number;
  lastVisit: { date: string; time: string; serviceName: string } | null;
  nextBooking: { date: string; time: string; serviceName: string } | null;
};

/**
 * Clientes com os números das reservas. Com escopo de barbeiro, os números
 * contam só as reservas com ele, e a lista traz só quem ele já atendeu
 * (modo `"lista"`); `getCustomer` usa `"ficha"`: qualquer reserva com ele ou
 * cadastrado por ele.
 */
export async function getCustomers(scope?: Scope, mode: "lista" | "ficha" = "lista"): Promise<CustomerSummary[]> {
  // Os números precisam das reservas; mensagens, avisos e o resto ficam de fora.
  const reservations = scope && !scope.all
    ? sql`${col(reservationsTable, "professionalId")} = ${scope.professionalId} or ${col(reservationsTable, "professionalId")} is null`
    : true;
  const db = await readParts({ users: notStaffUsers(), reservations, services: true, professionals: true });
  return customersFrom(db, scope, mode);
}

/** Igual a `getCustomers`, sobre um banco já lido. */
export function customersFrom(db: Pick<Db, "users" | "reservations" | "services" | "professionals">, scope?: Scope, mode: "lista" | "ficha" = "lista"): CustomerSummary[] {
  const now = nowInStudio();
  const { services } = catalogOf(db);
  const getService = (id: string) => findService(services, id);
  const mine = (r: (typeof db.reservations)[number]) => {
    if (!scope || scope.all) return true;
    const service = getService(r.serviceId);
    return Boolean(service) && professionalIdOf(r, service!) === scope.professionalId;
  };
  const byUser = new Map<string, typeof db.reservations>();
  for (const r of db.reservations.filter(mine)) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
  const inScope = (u: (typeof db.users)[number]) => {
    if (!scope || scope.all) return true;
    if (mode === "lista") return (byUser.get(u.id) ?? []).some((r) => isDone(r, now));
    return byUser.has(u.id) || u.createdBy === scope.userId;
  };

  return db.users
    .filter((u) => roleOf(u) === "cliente" && inScope(u))
    .map((u) => {
      const all = byUser.get(u.id) ?? [];
      const reservations = all
        .filter((r) => !isCancelled(r))
        .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
      const past = reservations.filter((r) => isDone(r, now));
      const missed = reservations.filter((r) => isPast(r, now) && r.attendance === "faltou").length;
      const upcoming = reservations.filter((r) => !isPast(r, now));
      const brief = (r?: (typeof reservations)[number]) =>
        r ? { date: r.date, time: r.time, serviceName: getService(r.serviceId)?.name ?? "Serviço removido" } : null;
      return {
        id: u.id,
        name: u.name,
        phone: u.phone,
        email: u.email,
        consent: u.consent ?? { email: false, mensagem: false },
        adminNote: u.adminNote ?? "",
        createdAt: u.createdAt,
        disabledAt: u.disabledAt ?? null,
        visits: past.length,
        missed,
        cancelled: all.length - reservations.length,
        spentCents: past.reduce((sum, r) => sum + (r.priceCents ?? getService(r.serviceId)?.priceCents ?? 0), 0),
        lastVisit: brief(past.at(-1)),
        nextBooking: brief(upcoming[0]),
      };
    });
}

/** Um cliente, ou `null` se não existe ou está fora do escopo. */
export async function getCustomer(id: string, scope?: Scope) {
  // Os números de um cliente dependem só das reservas dele.
  const db = await readParts({
    users: sql`${col(usersTable, "id")} = ${id}`,
    reservations: sql`${col(reservationsTable, "userId")} = ${id}`,
    services: true,
    professionals: true,
  });
  return customersFrom(db, scope, "ficha").find((c) => c.id === id) ?? null;
}

/**
 * Ids dos clientes que o escopo vê na ficha (`null` = todos): barbeiro, quem
 * tem reserva com ele (qualquer situação) ou foi cadastrado por ele.
 */
export async function getScopedCustomerIds(scope?: Scope): Promise<Set<string> | null> {
  if (!scope || scope.all) return null;
  // "Reserva com ele": gravada com ele ou, sem profissional gravado, de um serviço dele.
  // Serviço que não existe mais não conta (como em `customersFrom`).
  const { services } = catalogOf(await readParts({ services: true, professionals: true }));
  const list = (ids: string[]) => (ids.length ? sql.join(ids.map((id) => sql`${id}`), sql`, `) : sql`null`);
  const all = list(services.map((s) => s.id));
  const his = list(services.filter((s) => s.professionalId === scope.professionalId).map((s) => s.id));
  const rows = await orm.execute<{ id: string; email: string; role: string | null }>(sql`
    select id, email, role from users
    where ${notStaffUsers()} and (users.created_by = ${scope.userId} or exists (
      select 1 from reservations r where r.user_id = users.id and r.service_id in (${all})
        and (r.professional_id = ${scope.professionalId} or (r.professional_id is null and r.service_id in (${his})))))`);
  return new Set(rows.rows.filter((u) => roleOf({ email: u.email, role: (u.role ?? undefined) as Role | undefined }) === "cliente").map((u) => u.id));
}

/** Todos os clientes ativos, só com o que a busca de "Novo horário" precisa (sem histórico). */
export async function getCustomerPicklist(): Promise<{ id: string; name: string; phone: string }[]>;
export async function getCustomerPicklist(withEmail: true): Promise<{ id: string; name: string; phone: string; email: string }[]>;
export async function getCustomerPicklist(withEmail = false) {
  return (await readParts({ users: sql`${notStaffUsers()} and ${col(usersTable, "disabledAt")} is null` })).users
    .filter((u) => roleOf(u) === "cliente" && !u.disabledAt)
    .map((u) => ({ id: u.id, name: u.name, phone: u.phone, ...(withEmail && { email: u.email }) }));
}
