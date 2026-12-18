import type { Scope } from "./access";
import { roleOf } from "./roles";
import { addDays, nowInStudio } from "./availability";
import { normalize } from "./format";
import { sql, type SQL } from "drizzle-orm";
import { col, orm, readParts, type Consent, type Db, type Role, type User } from "./db";
import { reservations as reservationsTable, users as usersTable } from "./db-schema";
import { customerUsers, notStaffUsers } from "./user-filters";
import { catalogOf, getCatalog } from "./catalog";
import { fold, pastSql, professionalSql, servicesCte } from "./list-sql";
import type { Service } from "./services";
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
  // O banco soma as reservas de cada cliente; só os números vêm para cá.
  const { services } = await getCatalog();
  const now = nowInStudio();
  const rows = await orm.execute<CustomerNumbers>(sql`with ${customersCte(scope, mode, services, now)} select * from base`);
  const numbers = new Map(rows.rows.map((r) => [r.id, r]));
  const { users } = await readParts({ users: customerUsers() });
  return users.filter((u) => roleOf(u) === "cliente" && numbers.has(u.id)).map((u) => summaryOf(u, numbers.get(u.id)!));
}

/** Números de um cliente, calculados no banco (`customersCte`). */
type CustomerNumbers = {
  id: string;
  visits: number | null;
  missed: number | null;
  cancelled: number | null;
  spent: number | null;
  last_visit: CustomerSummary["lastVisit"];
  next_booking: CustomerSummary["nextBooking"];
};

function summaryOf(u: User, n: CustomerNumbers): CustomerSummary {
  return {
    id: u.id,
    name: u.name,
    phone: u.phone,
    email: u.email,
    consent: u.consent ?? { email: false, mensagem: false },
    adminNote: u.adminNote ?? "",
    createdAt: u.createdAt,
    disabledAt: u.disabledAt ?? null,
    visits: n.visits ?? 0,
    missed: n.missed ?? 0,
    cancelled: n.cancelled ?? 0,
    spentCents: n.spent ?? 0,
    lastVisit: n.last_visit ?? null,
    nextBooking: n.next_booking ?? null,
  };
}

/**
 * `svc`, `rr` (reservas que contam para o escopo), `agg` (números por cliente)
 * e `base` (clientes do escopo, com os números), para um `with`. Mesmas regras
 * de `customersFrom`.
 */
function customersCte(scope: Scope | undefined, mode: "lista" | "ficha", services: Service[], now: { date: string; minutes: number }): SQL {
  const mine = scope && !scope.all ? sql`svc.id is not null and ${professionalSql} = ${scope.professionalId}` : sql`true`;
  const done = sql`not cancelled and past and not faltou`;
  const brief = sql`json_build_object('date', date, 'time', time, 'serviceName', service_name)`;
  const inScope = !scope || scope.all
    ? sql`true`
    : mode === "lista"
      ? sql`coalesce(agg.visits, 0) > 0`
      : sql`(agg.user_id is not null or users.created_by = ${scope.userId})`;
  return sql`${servicesCte(services)},
    rr as (
      select r.user_id, r.date, r.time, r.seq, coalesce(svc.name, 'Serviço removido') as service_name,
        r.cancelled_at is not null as cancelled, ${pastSql(now)} as past,
        coalesce(r.attendance = 'faltou', false) as faltou, coalesce(r.price_cents, svc.price_cents, 0) as price
      from reservations r left join svc on svc.id = r.service_id
      where ${mine}),
    agg as (
      select user_id,
        (count(*) filter (where ${done}))::int as visits,
        (count(*) filter (where not cancelled and past and faltou))::int as missed,
        (count(*) filter (where cancelled))::int as cancelled,
        coalesce(sum(price) filter (where ${done}), 0)::int as spent,
        (array_agg(${brief} order by date desc, time desc, seq desc) filter (where ${done}))[1] as last_visit,
        (array_agg(${brief} order by date, time, seq) filter (where not cancelled and not past))[1] as next_booking
      from rr group by user_id),
    base as (
      select users.id, users.seq, users.name, users.email, users.phone, users.created_at, users.disabled_at, users.consent,
        agg.visits, agg.missed, agg.cancelled, agg.spent, agg.last_visit, agg.next_booking
      from users left join agg on agg.user_id = users.id
      where ${customerUsers()} and ${inScope})`;
}

export const CUSTOMER_SORTS = ["nome", "recentes", "visita", "visitas"] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];
export const CUSTOMER_FILTERS = ["", "marcado", "sumidos", "nunca", "faltas", "desativados"] as const;
export type CustomerFilter = (typeof CUSTOMER_FILTERS)[number];

/**
 * Uma página da lista de Clientes, com os números do resumo. O banco filtra,
 * ordena e conta; só os clientes da página vêm inteiros. `page` fora do
 * intervalo vai para a última página.
 */
export async function listCustomers(
  scope: Scope,
  { q, filter, sort, page, pageSize }: { q: string; filter: CustomerFilter; sort: CustomerSort; page: number; pageSize: number },
) {
  const { services } = await getCatalog();
  const now = nowInStudio();
  const monthAgo = addDays(now.date, -30);
  const cte = customersCte(scope, "lista", services, now);

  const needle = normalize(q);
  const digits = q.replace(/\D/g, "");
  const conditions: SQL[] = [];
  if (needle || digits.length >= 3) {
    const byText = needle ? sql`position(${needle} in ${fold(sql`name || ' ' || email`)}) > 0` : sql`false`;
    const byPhone = digits.length >= 3 ? sql`position(${digits} in phone) > 0` : sql`false`;
    conditions.push(sql`(${byText} or ${byPhone})`);
  }
  if (filter === "marcado") conditions.push(sql`next_booking is not null`);
  if (filter === "sumidos") conditions.push(sql`next_booking is null and last_visit is not null and last_visit->>'date' < ${monthAgo}`);
  if (filter === "nunca") conditions.push(sql`coalesce(visits, 0) = 0`);
  if (filter === "faltas") conditions.push(sql`coalesce(missed, 0) > 0`);
  if (filter === "desativados") conditions.push(sql`disabled_at is not null`);
  const match = conditions.length ? sql.join(conditions, sql` and `) : sql`true`;

  const [stats] = (
    await orm.execute<{ total: number; recent: number; with_next: number; email: number; mensagem: number; matched: number }>(sql`
      with ${cte} select
        count(*)::int as total,
        (count(*) filter (where to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') >= ${monthAgo}))::int as recent,
        (count(*) filter (where next_booking is not null))::int as with_next,
        (count(*) filter (where consent->'email' = 'true'::jsonb))::int as email,
        (count(*) filter (where consent->'mensagem' = 'true'::jsonb))::int as mensagem,
        (count(*) filter (where ${match}))::int as matched
      from base`)
  ).rows;

  const pages = Math.max(1, Math.ceil(stats.matched / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  // `collate "C"`: a mesma ordem em qualquer banco (o padrão do Postgres pode ignorar espaços).
  const byName = sql`${fold(sql`name`)} collate "C", name collate "C", seq`;
  const order = {
    nome: byName,
    recentes: sql`created_at desc, seq`,
    visitas: sql`coalesce(visits, 0) desc, ${byName}`,
    visita: sql`(last_visit->>'date') || ' ' || (last_visit->>'time') desc nulls last, ${byName}`,
  }[sort];
  const numbers = stats.matched
    ? (
        await orm.execute<CustomerNumbers>(sql`
          with ${cte} select * from base where ${match} order by ${order}
          limit ${pageSize} offset ${(current - 1) * pageSize}`)
      ).rows
    : [];
  const { users } = numbers.length
    ? await readParts({ users: sql`${col(usersTable, "id")} in (${sql.join(numbers.map((n) => sql`${n.id}`), sql`, `)})` })
    : { users: [] };
  const byId = new Map(users.map((u) => [u.id, u]));
  const rows = numbers.flatMap((n) => (byId.has(n.id) ? [summaryOf(byId.get(n.id)!, n)] : []));

  return {
    rows,
    matched: stats.matched,
    page: current,
    pages,
    stats: { total: stats.total, recent: stats.recent, withNext: stats.with_next, email: stats.email, mensagem: stats.mensagem },
  };
}

/**
 * Reserva que põe o cliente na ficha do barbeiro: ativa ou, se cancelada,
 * marcada pelo próprio cliente. Marcada pelo painel e cancelada não conta,
 * senão o barbeiro traria qualquer cliente para a ficha (e o chat) só
 * marcando e cancelando. Igual em `scopedCustomersSql`.
 */
function countsForScope(r: Pick<Db["reservations"][number], "cancelledAt" | "createdBy">) {
  return !isCancelled(r) || r.createdBy !== "admin";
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
    return (byUser.get(u.id) ?? []).some(countsForScope) || u.createdBy === scope.userId;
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
 * tem reserva com ele (ativa, ou cancelada se o cliente marcou) ou foi cadastrado por ele.
 */
export async function getScopedCustomerIds(scope?: Scope): Promise<Set<string> | null> {
  if (!scope || scope.all) return null;
  const { services } = await getCatalog();
  const rows = await orm.execute<{ id: string; email: string; role: string | null }>(sql`
    select id, email, role from users where ${notStaffUsers()} and ${scopedCustomersSql(scope, services)}`);
  return new Set(rows.rows.filter((u) => roleOf({ email: u.email, role: (u.role ?? undefined) as Role | undefined }) === "cliente").map((u) => u.id));
}

/**
 * Condição sobre a tabela `users` (sem apelido): clientes da ficha do barbeiro,
 * com reserva com ele (ativa, ou cancelada se o cliente marcou) ou cadastrados por ele.
 */
export function scopedCustomersSql(scope: { professionalId: string; userId: string }, services: Service[]): SQL {
  // "Reserva com ele": gravada com ele ou, sem profissional gravado, de um serviço dele.
  // Serviço que não existe mais não conta (como em `customersFrom`).
  const list = (ids: string[]) => (ids.length ? sql.join(ids.map((id) => sql`${id}`), sql`, `) : sql`null`);
  const all = list(services.map((s) => s.id));
  const his = list(services.filter((s) => s.professionalId === scope.professionalId).map((s) => s.id));
  return sql`(users.created_by = ${scope.userId} or exists (
    select 1 from reservations r where r.user_id = users.id and r.service_id in (${all})
      and (r.cancelled_at is null or r.created_by is distinct from 'admin')
      and (r.professional_id = ${scope.professionalId} or (r.professional_id is null and r.service_id in (${his})))))`;
}

/** Todos os clientes ativos, só com o que a busca de "Novo horário" precisa (sem histórico). */
export async function getCustomerPicklist(): Promise<{ id: string; name: string; phone: string }[]>;
export async function getCustomerPicklist(withEmail: true): Promise<{ id: string; name: string; phone: string; email: string }[]>;
export async function getCustomerPicklist(withEmail = false) {
  return (await readParts({ users: sql`${notStaffUsers()} and ${col(usersTable, "disabledAt")} is null` })).users
    .filter((u) => roleOf(u) === "cliente" && !u.disabledAt)
    .map((u) => ({ id: u.id, name: u.name, phone: u.phone, ...(withEmail && { email: u.email }) }));
}
