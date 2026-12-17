import { sql, type SQL } from "drizzle-orm";
import type { Service } from "./services";

// Pedaços de SQL das listas paginadas do admin (Clientes e Histórico): o banco
// filtra, conta e ordena, e só a página vem para o servidor.

/**
 * O catálogo como tabela `svc(id, name, price_cents, professional_id)`, para
 * usar num `with`. Vem da aplicação porque o catálogo padrão não fica no banco.
 */
export function servicesCte(services: Service[]): SQL {
  const rows = services.map(
    (s) => sql`(${s.id}::text, ${s.name}::text, ${s.priceCents}::int, ${s.professionalId ?? null}::text)`,
  );
  const body = rows.length
    ? sql`values ${sql.join(rows, sql`, `)}`
    : sql`select null::text, null::text, null::int, null::text where false`;
  return sql`svc(id, name, price_cents, professional_id) as (${body})`;
}

const ACCENTED = "ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ";
const PLAIN = "AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn";

/** Texto sem acento e em minúsculas, como `normalize` em `format.ts` (para busca e ordem por nome). */
export const fold = (expr: SQL) => sql`lower(translate(${expr}, ${ACCENTED}, ${PLAIN}))`;

/** Reserva `r` com o horário já passado (como `isPast`). */
export const pastSql = (now: { date: string; minutes: number }) =>
  sql`(r.date < ${now.date}::date or (r.date = ${now.date}::date and split_part(r.time, ':', 1)::int * 60 + split_part(r.time, ':', 2)::int <= ${now.minutes}))`;

/** Situação da reserva `r` (como `statusOf`). */
export const statusSql = (now: { date: string; minutes: number }) =>
  sql`(case when r.cancelled_at is not null then 'cancelada' when not ${pastSql(now)} then 'agendado' when r.attendance = 'faltou' then 'faltou' else 'realizado' end)`;

/** Profissional da reserva `r` (como `professionalIdOf`), com o serviço em `svc`. */
export const professionalSql = sql`coalesce(r.professional_id, svc.professional_id)`;
