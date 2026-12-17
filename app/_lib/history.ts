import { sql, type SQL } from "drizzle-orm";
import type { Scope } from "./access";
import { catalogOf } from "./catalog";
import { col, orm, readParts } from "./db";
import { reservations as reservationsTable, users as usersTable } from "./db-schema";
import { fold, professionalSql, servicesCte, statusSql } from "./list-sql";
import { agendaFrom, isDone, statusOf, type AgendaReservation } from "./reservations";

// Filtros do histórico do admin. Chegam pela URL, então tudo é validado aqui.

export const PAGE_SIZE = 25;

/** Valor do filtro para serviços sem profissional fixo. */
export const NO_PROFESSIONAL = "estudio";

export const statuses = [
  { id: "realizados", label: "Realizados" },
  { id: "proximos", label: "Próximos" },
  { id: "faltas", label: "Faltas" },
  { id: "canceladas", label: "Canceladas" },
] as const;

const statusFilter = { realizados: "realizado", proximos: "agendado", faltas: "faltou", canceladas: "cancelada" } as const;

export type HistoryFilters = {
  q: string;
  cliente: string;
  profissional: string;
  situacao: string;
  de: string;
  ate: string;
  pagina: number;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim() : "");

export function parseFilters(params: Record<string, string | string[] | undefined>): HistoryFilters {
  const profissional = one(params.profissional);
  const situacao = one(params.situacao);
  const de = one(params.de);
  const ate = one(params.ate);
  return {
    q: one(params.q).slice(0, 100),
    cliente: one(params.cliente),
    // Validado contra a lista de profissionais na tela; aqui só limita o tamanho.
    profissional: profissional.slice(0, 60),
    situacao: statuses.some((s) => s.id === situacao) ? situacao : "",
    de: DATE_RE.test(de) ? de : "",
    ate: DATE_RE.test(ate) ? ate : "",
    pagina: Math.max(1, Math.floor(Number(one(params.pagina))) || 1),
  };
}

/** URL do histórico com os filtros atuais, trocando só o que vier em `change`. */
export function historyHref(filters: HistoryFilters, change: Partial<HistoryFilters> = {}) {
  const next = { ...filters, pagina: 1, ...change };
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(next)) {
    if (value && !(key === "pagina" && value === 1)) params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `/admin/historico?${query}` : "/admin/historico";
}

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Aplica os filtros e devolve do mais recente para o mais antigo. */
export function filterHistory(
  reservations: AgendaReservation[],
  filters: HistoryFilters,
  now: { date: string; minutes: number },
) {
  const q = normalize(filters.q);
  const digits = filters.q.replace(/\D/g, "");
  return reservations
    .filter((r) => {
      if (filters.cliente && r.customer.id !== filters.cliente) return false;
      if (filters.de && r.date < filters.de) return false;
      if (filters.ate && r.date > filters.ate) return false;
      if (filters.profissional && (r.service.professionalId ?? NO_PROFESSIONAL) !== filters.profissional) return false;
      if (filters.situacao && statusOf(r, now) !== statusFilter[filters.situacao as keyof typeof statusFilter]) {
        return false;
      }
      if (q) {
        const text = normalize(`${r.customer.name} ${r.customer.email} ${r.service.name}`);
        if (!text.includes(q) && !(digits.length >= 3 && r.customer.phone.includes(digits))) return false;
      }
      return true;
    })
    .reverse();
}

export function summarize(reservations: AgendaReservation[], now: { date: string; minutes: number }) {
  const done = reservations.filter((r) => isDone(r, now));
  const cancelled = reservations.filter((r) => statusOf(r, now) === "cancelada").length;
  return {
    // Canceladas aparecem na lista, mas não contam como horário marcado.
    total: reservations.length - cancelled,
    cancelled,
    customers: new Set(reservations.filter((r) => statusOf(r, now) !== "cancelada").map((r) => r.customer.id)).size,
    done: done.length,
    missed: reservations.filter((r) => statusOf(r, now) === "faltou").length,
    // Só o que já foi realizado conta como faturado (faltas ficam de fora).
    revenueCents: done.reduce((sum, r) => sum + r.service.priceCents, 0),
  };
}

type Now = { date: string; minutes: number };

/** Reservas `r` (com `svc` e a conta `u`) que passam nos filtros: o mesmo que `filterHistory`, no banco. */
function historyWhere(filters: HistoryFilters, now: Now, scope: Scope): SQL {
  const conditions: SQL[] = [];
  if (filters.cliente) conditions.push(sql`r.user_id = ${filters.cliente}`);
  if (filters.de) conditions.push(sql`r.date >= ${filters.de}::date`);
  if (filters.ate) conditions.push(sql`r.date <= ${filters.ate}::date`);
  if (!scope.all) conditions.push(sql`${professionalSql} = ${scope.professionalId}`);
  if (filters.profissional) conditions.push(sql`coalesce(${professionalSql}, ${NO_PROFESSIONAL}) = ${filters.profissional}`);
  if (filters.situacao) conditions.push(sql`${statusSql(now)} = ${statusFilter[filters.situacao as keyof typeof statusFilter]}`);
  const needle = normalize(filters.q);
  if (needle) {
    const digits = filters.q.replace(/\D/g, "");
    const byPhone = digits.length >= 3 ? sql`position(${digits} in u.phone) > 0` : sql`false`;
    conditions.push(sql`(position(${needle} in ${fold(sql`u.name || ' ' || u.email || ' ' || svc.name`)}) > 0 or ${byPhone})`);
  }
  return conditions.length ? sql.join(conditions, sql` and `) : sql`true`;
}

/**
 * Histórico do admin já filtrado: os números do resumo e as reservas da
 * página (`page: "todas"` traz todas, para o CSV), da mais recente para a mais
 * antiga. O banco filtra, conta e ordena; só as reservas devolvidas são lidas
 * inteiras.
 */
export async function queryHistory(filters: HistoryFilters, now: Now, scope: Scope, page: number | "todas") {
  const catalog = await readParts({ services: true, professionals: true });
  const { services, professionals } = catalogOf(catalog);
  const svc = servicesCte(services);
  const where = historyWhere(filters, now, scope);
  const from = sql`from reservations r join svc on svc.id = r.service_id join users u on u.id = r.user_id where ${where}`;

  const [counts] = (
    await orm.execute<{ matched: number; total: number; cancelled: number; customers: number; done: number; missed: number; revenue: number }>(sql`
      with ${svc}, f as (select r.user_id, r.cancelled_at, coalesce(r.price_cents, svc.price_cents) as price, ${statusSql(now)} as status ${from})
      select count(*)::int as matched,
        (count(*) filter (where cancelled_at is null))::int as total,
        (count(*) filter (where cancelled_at is not null))::int as cancelled,
        (count(distinct user_id) filter (where cancelled_at is null))::int as customers,
        (count(*) filter (where status = 'realizado'))::int as done,
        (count(*) filter (where status = 'faltou'))::int as missed,
        coalesce(sum(price) filter (where status = 'realizado'), 0)::int as revenue
      from f`)
  ).rows;

  const pages = Math.max(1, Math.ceil(counts.matched / PAGE_SIZE));
  const current = page === "todas" ? 1 : Math.min(Math.max(1, page), pages);
  const limit = page === "todas" ? sql`` : sql`limit ${PAGE_SIZE} offset ${(current - 1) * PAGE_SIZE}`;
  const ids = counts.matched
    ? (await orm.execute<{ id: string; user_id: string }>(sql`with ${svc} select r.id, r.user_id ${from} order by r.date desc, r.time desc, r.seq desc ${limit}`)).rows
    : [];

  let rows: AgendaReservation[] = [];
  if (ids.length) {
    const list = (values: string[]) => sql.join([...new Set(values)].map((v) => sql`${v}`), sql`, `);
    const parts = await readParts({
      reservations: sql`${col(reservationsTable, "id")} in (${list(ids.map((r) => r.id))})`,
      users: sql`${col(usersTable, "id")} in (${list(ids.map((r) => r.user_id))})`,
    });
    const byId = new Map(agendaFrom({ ...catalog, ...parts }, undefined, undefined, { includeCancelled: true, scope }).map((r) => [r.id, r]));
    rows = ids.flatMap((r) => (byId.has(r.id) ? [byId.get(r.id)!] : []));
  }

  // Cliente escolhido: o nome aparece se ele tem alguma reserva no escopo, mesmo fora dos outros filtros.
  const customer = filters.cliente
    ? ((
        await orm.execute<{ id: string; name: string; phone: string; email: string }>(sql`
          with ${svc} select u.id, u.name, u.phone, u.email from users u
          where u.id = ${filters.cliente} and exists (
            select 1 from reservations r join svc on svc.id = r.service_id
            where r.user_id = u.id ${scope.all ? sql`` : sql`and ${professionalSql} = ${scope.professionalId}`})`)
      ).rows[0] ?? undefined)
    : undefined;

  const { matched, total, cancelled, customers, done, missed, revenue } = counts;
  return {
    rows,
    matched,
    page: current,
    pages,
    stats: { total, cancelled, customers, done, missed, revenueCents: revenue },
    customer,
    professionals,
  };
}
