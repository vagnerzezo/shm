import { nowInStudio } from "../availability";
import { catalogOf, ensureCatalog } from "../catalog";
import { sql } from "drizzle-orm";
import * as t from "../db-schema";
import { col, purgeUser, updateDb, updateParts, type Attendance, type ProfessionalColor, type Role, type User } from "../db";
import { DomainError } from "../errors";
import { normalize } from "../format";
import { hashPassword } from "../passwords";
import { roleOf } from "../roles";
import { getAgenda, isCancelled, isPast, professionalIdOf, type AgendaReservation } from "../reservations";
import { findService, isActiveProfessional, PROFESSIONAL_COLORS } from "../services";
import { assertPassword, normalizeEmail } from "./account";

// Profissionais do cadastro e as contas ligadas a eles: o acesso do barbeiro
// (criado pelo admin) e o admin que também atende.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const invalid = (message: string, field?: string) =>
  new DomainError("validation", message, field ? { [field]: message } : undefined);
const notAllowed = () => new DomainError("forbidden", "Essa conta não é um acesso de profissional que você possa mudar.");

/** Cria a conta do barbeiro ligada a um profissional (pelo código). Telefone fica vazio. Devolve o id. */
export async function createBarberAccess(input: {
  professionalId: string;
  name: string;
  email: string;
  password: string;
}): Promise<string> {
  const name = String(input.name ?? "").trim();
  const email = normalizeEmail(input.email);
  if (name.length < 2 || name.length > 80) throw invalid("Informe o nome (2 a 80 caracteres).", "name");
  if (email.length > 120 || !EMAIL_RE.test(email)) throw invalid("Informe um e-mail válido.", "email");
  assertPassword(input.password);
  const passwordHash = await hashPassword(input.password);
  return updateDb((db) => {
    if (!catalogOf(db).professionals.some((p) => p.id === input.professionalId)) {
      throw invalid("Profissional não encontrado.", "professionalId");
    }
    if (db.users.some((u) => u.email === email)) {
      const message = "Já existe uma conta com esse e-mail.";
      throw new DomainError("email_taken", message, { email: message });
    }
    const user: User = {
      id: crypto.randomUUID(),
      name,
      phone: "",
      email,
      passwordHash,
      createdAt: new Date().toISOString(),
      role: "barbeiro",
      professionalId: input.professionalId,
    };
    db.users.push(user);
    return user.id;
  });
}

/** Liga (ou desliga, com `null`) a conta de um admin a um profissional. */
export async function linkAdminToProfessional(adminId: string, professionalId: string | null): Promise<void> {
  await updateDb((db) => {
    const admin = db.users.find((u) => u.id === adminId);
    if (!admin || roleOf(admin) !== "admin") throw new DomainError("forbidden", "Só a conta de admin pode ser ligada assim.");
    if (professionalId === null) {
      delete admin.professionalId;
      return;
    }
    if (!catalogOf(db).professionals.some((p) => p.id === professionalId)) {
      throw invalid("Profissional não encontrado.", "professionalId");
    }
    admin.professionalId = professionalId;
  });
}

/** Apaga a conta do barbeiro e as sessões dela. Só vale para contas `barbeiro`. */
export async function removeBarberAccess(userId: string): Promise<void> {
  await updateDb((db) => {
    const user = db.users.find((u) => u.id === userId);
    if (!user || roleOf(user) !== "barbeiro") throw notAllowed();
    purgeUser(db, userId);
  });
}

/**
 * Conta que o admin gerencia pelo cartão do profissional: barbeiro, ou outro
 * admin ligado a um profissional. Nunca a de quem age (essa muda em Meus dados).
 */
function managedAccess(db: { users: User[] }, userId: string, actorId?: string): User {
  const user = db.users.find((u) => u.id === userId);
  const role = user ? roleOf(user) : "cliente";
  const ok = role === "barbeiro" || (role === "admin" && Boolean(user!.professionalId));
  if (!user || !ok || userId === actorId) throw notAllowed();
  return user;
}

/** Admin define uma nova senha para o acesso (barbeiro ou admin ligado a profissional) e encerra as sessões abertas dele. */
export async function setBarberPassword(userId: string, password: unknown, actorId?: string): Promise<void> {
  assertPassword(password);
  const passwordHash = await hashPassword(password);
  await updateDb((db) => {
    const user = managedAccess(db, userId, actorId);
    user.passwordHash = passwordHash;
    db.sessions = db.sessions.filter((s) => s.userId !== userId);
  });
}

/** Admin troca o e-mail de login de um acesso ligado a profissional. */
export async function setStaffEmail(actorId: string, userId: string, rawEmail: unknown): Promise<void> {
  const email = normalizeEmail(rawEmail);
  if (email.length > 120 || !EMAIL_RE.test(email)) throw invalid("Informe um e-mail válido.", "email");
  await updateDb((db) => {
    const actor = db.users.find((u) => u.id === actorId);
    if (!actor || roleOf(actor) !== "admin") throw new DomainError("forbidden", "Só admin muda o acesso.");
    const user = managedAccess(db, userId, actorId);
    if (db.users.some((u) => u.id !== userId && u.email === email)) {
      const message = "Já existe uma conta com esse e-mail.";
      throw new DomainError("email_taken", message, { email: message });
    }
    user.email = email;
  });
}

/** Código novo a partir do nome ("João Paulo" -> "joao-paulo"), sem repetir nenhum já usado (nem de removidos). */
function newProfessionalId(name: string, taken: { id: string }[]): string {
  const base = normalize(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "profissional";
  let id = base;
  for (let n = 2; taken.some((p) => p.id === id); n++) id = `${base}-${n}`;
  return id;
}

/**
 * Adiciona (sem `id`) ou altera um profissional. Renomear troca só o nome: o
 * código fica, e é ele que os serviços, reservas, contas e avisos guardam.
 * Devolve o código.
 */
export async function saveProfessional(input: { id?: string; name: string; color: ProfessionalColor }): Promise<string> {
  const name = String(input.name ?? "").trim();
  const id = input.id || undefined;
  if (name.length < 2 || name.length > 40) throw invalid("Dê um nome de 2 a 40 caracteres.", "name");
  if (!PROFESSIONAL_COLORS.some((c) => c.id === input.color)) throw invalid("Escolha uma cor.", "color");
  return updateDb((db) => {
    const { professionals } = ensureCatalog(db);
    const active = professionals.filter(isActiveProfessional);
    if (active.some((p) => p.id !== id && normalize(p.name) === normalize(name))) {
      throw invalid("Já existe um profissional com esse nome.", "name");
    }
    if (!id) {
      const created = { id: newProfessionalId(name, professionals), name, color: input.color };
      professionals.push(created);
      return created.id;
    }
    const current = active.find((p) => p.id === id);
    if (!current) throw new DomainError("not_found", "Profissional não encontrado.");
    current.name = name;
    current.color = input.color;
    return current.id;
  });
}

/**
 * Remove o profissional do cadastro. Recusa se tiver serviços, horários
 * futuros ou conta ligada. Fica no banco marcado como removido, para o
 * histórico continuar mostrando o nome.
 */
export async function removeProfessional(id: string): Promise<void> {
  await updateDb((db) => {
    const { services, professionals } = ensureCatalog(db);
    const current = professionals.find((p) => p.id === id && isActiveProfessional(p));
    if (!current) throw new DomainError("not_found", "Profissional não encontrado.");
    if (services.some((s) => s.professionalId === id)) throw invalid("Mova ou exclua os serviços dele antes.");
    const today = nowInStudio().date;
    if (db.reservations.some((r) => r.professionalId === id && !r.cancelledAt && r.date >= today)) {
      throw invalid("Remarque ou cancele os horários dele antes.");
    }
    if (db.users.some((u) => u.professionalId === id)) throw invalid("Remova o acesso ligado a ele antes.");
    current.removedAt = new Date().toISOString();
  });
}

/** Horários do profissional entre `from` e `to` (inclusive), sem os cancelados, em ordem. */
export async function getBarberAgenda(professionalId: string, from: string, to: string): Promise<AgendaReservation[]> {
  return (await getAgenda(from, to)).filter((r) => r.service.professionalId === professionalId);
}

const ATTENDANCE: (Attendance | null)[] = ["compareceu", "faltou", null];

/**
 * Compareceu / faltou (ou `null` para desfazer). O admin marca qualquer
 * reserva; o barbeiro só as do próprio profissional (as outras dão
 * `not_found`, sem confirmar que existem). Só depois do horário.
 */
export async function setAttendanceFor(
  actor: { role: Role; professionalId?: string },
  id: string,
  attendance: Attendance | null,
): Promise<void> {
  if (!ATTENDANCE.includes(attendance)) {
    throw invalid("Use compareceu, faltou ou null.", "attendance");
  }
  // Só a reserva e o catálogo; trava só esta reserva (como cancelar e remarcar).
  const parts = { reservations: sql`${col(t.reservations, "id")} = ${id}`, services: true, professionals: true } as const;
  await updateParts(parts, [], [`reserva|${id}`], (db) => {
    const r = db.reservations.find((x) => x.id === id);
    const mine = (res: typeof r) => {
      if (!res) return false;
      if (actor.role === "admin") return true;
      const service = findService(catalogOf(db).services, res.serviceId);
      return Boolean(actor.professionalId) && professionalIdOf(res, service) === actor.professionalId;
    };
    if (!r || !mine(r)) throw new DomainError("not_found", "Reserva não encontrada.");
    if (isCancelled(r)) throw invalid("Essa reserva foi cancelada.");
    // Só depois do horário dá para saber se o cliente veio.
    if (!isPast(r, nowInStudio())) throw invalid("Só dá para marcar depois do horário.");
    if (attendance) r.attendance = attendance;
    else delete r.attendance;
  });
}
