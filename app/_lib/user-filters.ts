import { sql } from "drizzle-orm";
import { col } from "./db";
import { users } from "./db-schema";

// Filtros de contas para `readParts`/`updateParts`. Podem trazer um pouco a
// mais (quem chama ainda confere com `roleOf`), nunca a menos.

/** Contas da equipe. */
export const staffUsers = () => sql`(${col(users, "role")} in ('admin', 'barbeiro'))`;

/** Todas as contas menos as que são da equipe pelo `role`. */
export const notStaffUsers = () => sql`(${col(users, "role")} is null or ${col(users, "role")} not in ('admin', 'barbeiro'))`;

/** Clientes (o mesmo que `roleOf(u) === "cliente"`). */
export const customerUsers = () => notStaffUsers();
