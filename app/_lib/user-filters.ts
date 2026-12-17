import { sql, type SQL } from "drizzle-orm";
import { col } from "./db";
import { users } from "./db-schema";

// Filtros de contas para `readParts`/`updateParts`. Podem trazer um pouco a
// mais (quem chama ainda confere com `roleOf`), nunca a menos.

/** E-mails de `ADMIN_EMAILS` (são admin mesmo sem `role`; ver `roleOf`). */
function adminEmails(): SQL {
  const emails = (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return emails.length ? sql`${col(users, "email")} in (${sql.join(emails.map((e) => sql`${e}`), sql`, `)})` : sql`false`;
}

/** Contas da equipe. */
export const staffUsers = () => sql`(${col(users, "role")} in ('admin', 'barbeiro') or ${adminEmails()})`;

/** Todas as contas menos as que são da equipe pelo `role`. */
export const notStaffUsers = () => sql`(${col(users, "role")} is null or ${col(users, "role")} not in ('admin', 'barbeiro'))`;

/** Clientes: nem `role` da equipe nem e-mail de `ADMIN_EMAILS` (o mesmo que `roleOf(u) === "cliente"`). */
export const customerUsers = () => sql`(${notStaffUsers()} and not ${adminEmails()})`;
