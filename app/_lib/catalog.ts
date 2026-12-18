import { orm, readParts, type Db } from "./db";
import { professionals as professionalsTable } from "./db-schema";
import {
  categoriesOf,
  isActiveProfessional,
  isActiveService,
  type Professional,
  type Service,
} from "./services";
import type { StoredService } from "./db";

type DbLike = { services?: StoredService[]; professionals?: Professional[] };

/** Nome do profissional pelo código, inclusive de quem já foi removido. */
export type NameOf = (id: string | null | undefined) => string | undefined;

/** `nameOf` a partir de uma lista de profissionais (com os removidos). */
export function namesFrom(professionals: Pick<Professional, "id" | "name">[]): NameOf {
  const names = new Map(professionals.map((p) => [p.id, p.name]));
  return (id) => (id ? names.get(id) : undefined);
}

/**
 * Catálogo salvo no banco (vazio até o estúdio cadastrar). `professionals`
 * traz só quem atende; `nameOf` acha também os removidos (histórico). Os
 * serviços vêm com `professionalName` preenchido: são cópias, então mudanças
 * dentro de `updateDb` vão por `ensureCatalog`.
 */
export function catalogOf(db: DbLike) {
  const all = db.professionals ?? [];
  const nameOf = namesFrom(all);
  const services: Service[] = (db.services ?? []).map((s) => withName(s, nameOf));
  const professionals = all.filter(isActiveProfessional);
  return { services, professionals, nameOf, categories: categoriesOf(services.filter(isActiveService)) };
}

function withName(service: StoredService, nameOf: NameOf): Service {
  const professionalName = nameOf(service.professionalId);
  return professionalName ? { ...service, professionalName } : { ...service };
}

/** Nome de um profissional pelo código, com uma consulta só (sem ler o banco inteiro). */
export async function professionalNameOf(id: string | undefined): Promise<string | undefined> {
  if (!id) return undefined;
  const rows = await orm.select({ id: professionalsTable.id, name: professionalsTable.name }).from(professionalsTable);
  return namesFrom(rows)(id);
}

/** Catálogo atual, lendo só os serviços e os profissionais. */
export async function getCatalog() {
  return catalogOf(await readParts({ services: true, professionals: true }));
}

/** Serviços que o cliente pode marcar. */
export async function getBookableServices() {
  return (await getCatalog()).services.filter(isActiveService);
}

/**
 * Dentro de `updateDb`: as listas gravadas, criadas vazias se ainda não
 * houver nenhuma (os profissionais incluem os removidos).
 */
export function ensureCatalog(db: Db) {
  db.services ??= [];
  db.professionals ??= [];
  return { services: db.services, professionals: db.professionals };
}
