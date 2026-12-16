import { and, count, eq, gt, lt, sql } from "drizzle-orm";
import { col, expiredNotices, orm, purgeUser, readParts, updateDb, updateParts, type User } from "../db";
import { loginAttempts, signupAttempts, users as usersTable } from "../db-schema";
import { nowInStudio } from "../availability";
import { DomainError } from "../errors";
import { pushNotification, pushReservationNotice } from "../notifications";
import { isCancelled, isPast } from "../reservations";
import { completePasswordReset, startPasswordReset } from "../password-reset";
import { hashPassword, verifyAgainstDummy, verifyPassword } from "../passwords";
import { parseProfile, type ProfileInput } from "../profile";
import { roleOf } from "../roles";
import { revokeUserSessions } from "../sessions";

// Conta: login, cadastro, perfil, senha e exclusão. Usado pelas Server
// Actions do site e pelas rotas da API.

export const MAX_LOGIN_FAILURES = 10;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export const normalizeEmail = (email: unknown) => String(email ?? "").trim().toLowerCase();

/**
 * Confere e-mail e senha. Erra igual para e-mail inexistente e senha errada
 * (não revela quais e-mails têm conta) e bloqueia o e-mail por um tempo
 * depois de muitos erros seguidos.
 */
export async function authenticate(emailInput: string, password: string): Promise<User> {
  const email = normalizeEmail(emailInput);
  const since = Date.now() - LOGIN_WINDOW_MS;
  // A tentativa é gravada antes de conferir a senha e a contagem já a inclui:
  // tentativas ao mesmo tempo veem umas às outras, e no máximo 10 testam a senha.
  await orm.delete(loginAttempts).where(lt(loginAttempts.at, since));
  const [attempt] = await orm.insert(loginAttempts).values({ email, at: Date.now() }).returning({ seq: loginAttempts.seq });
  const [{ failures }] = await orm
    .select({ failures: count() })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.email, email), gt(loginAttempts.at, since)));
  if (failures > MAX_LOGIN_FAILURES) {
    // Recusada sem testar: não conta, para o bloqueio acabar no mesmo horário de antes.
    await orm.delete(loginAttempts).where(eq(loginAttempts.seq, attempt.seq));
    throw new DomainError("rate_limited", "Muitas tentativas. Tente de novo em alguns minutos.");
  }

  const [user] = (await readParts({ users: byEmail(email) })).users;
  // Sem conta, confere contra um hash de mentira: a resposta leva o mesmo tempo.
  const ok = user ? await verifyPassword(password, user.passwordHash) : await verifyAgainstDummy(password);
  if (!user || !ok) {
    throw new DomainError("invalid_credentials", "E-mail ou senha incorretos.");
  }
  // Só depois da senha certa, para não revelar a situação de contas alheias.
  if (user.disabledAt) throw new DomainError("account_disabled", "Sua conta está desativada. Fale com o estúdio.");
  await orm.delete(loginAttempts).where(eq(loginAttempts.email, email));
  return user;
}

export const PASSWORD_RULE = "A senha precisa ter de 8 a 100 caracteres.";

export function assertPassword(password: unknown, field = "password"): asserts password is string {
  if (typeof password !== "string" || password.length < 8 || password.length > 100) {
    throw new DomainError("validation", PASSWORD_RULE, { [field]: PASSWORD_RULE });
  }
}

export const MAX_SIGNUPS_PER_IP = 10;
export const SIGNUP_WINDOW_MS = 60 * 60 * 1000;

/**
 * Cria a conta de cliente. Limita os cadastros por IP (`ip` vem de
 * `clientIp`): conta os criados e os recusados por e-mail já em uso, que
 * serviriam para descobrir quais e-mails têm conta. Dados inválidos não contam.
 */
export async function registerCustomer(input: ProfileInput, password: unknown, ip: string): Promise<User> {
  const profile = parseProfile(input);
  assertPassword(password);

  const since = Date.now() - SIGNUP_WINDOW_MS;
  const [{ recent }] = await orm
    .select({ recent: count() })
    .from(signupAttempts)
    .where(and(eq(signupAttempts.ip, ip), gt(signupAttempts.at, since)));
  if (recent >= MAX_SIGNUPS_PER_IP) {
    throw new DomainError("rate_limited", "Muitos cadastros feitos daqui. Tente de novo mais tarde.");
  }
  await orm.delete(signupAttempts).where(lt(signupAttempts.at, since));
  await orm.insert(signupAttempts).values({ ip, at: Date.now() });

  const passwordHash = await hashPassword(password);
  // A trava do e-mail faz dois cadastros com o mesmo e-mail ao mesmo tempo criarem uma conta só.
  const parts = { users: byEmail(profile.email), notifications: expiredNotices() } as const;
  const user = await updateParts(parts, [], [emailLock(profile.email)], (db) => {
    if (db.users.some((u) => u.email === profile.email)) return null;
    const user: User = { id: crypto.randomUUID(), ...profile, passwordHash, createdAt: new Date().toISOString() };
    db.users.push(user);
    pushNotification(db, { kind: "cliente_novo", actorId: user.id, customerId: user.id, text: `Novo cliente: ${user.name}` });
    return user;
  });
  if (!user) {
    const message = "Já existe uma conta com esse e-mail.";
    throw new DomainError("email_taken", message, { email: message });
  }
  return user;
}

/** Atualiza os dados do próprio usuário. Campos não enviados ficam como estão. */
export async function updateOwnProfile(userId: string, input: ProfileInput): Promise<void> {
  // O e-mail novo é conferido e travado como no cadastro; sem e-mail novo, vale o atual.
  const email = typeof input.email === "string" ? normalizeEmail(input.email) : undefined;
  const parts = { users: email ? sql`${byId(userId)} or ${byEmail(email)}` : byId(userId) };
  const locks = [accountLock(userId), ...(email ? [emailLock(email)] : [])];
  const result = await updateParts(parts, [], locks, (db) => {
    const current = db.users.find((u) => u.id === userId);
    if (!current) return "missing";
    const profile = parseProfile(
      {
        name: input.name ?? current.name,
        phone: input.phone ?? current.phone,
        email: input.email ?? current.email,
        consent: input.consent,
      },
      current.consent,
      { phoneOptional: current.role === "barbeiro" },
    );
    if (db.users.some((u) => u.email === profile.email && u.id !== userId)) return "taken";
    Object.assign(current, profile);
    return "ok";
  });
  if (result === "missing") throw new DomainError("not_found", "Conta não encontrada.");
  if (result === "taken") {
    const message = "Esse e-mail já está em uso em outra conta.";
    throw new DomainError("email_taken", message, { email: message });
  }
}

/** Lança `validation` no campo `current` se a senha atual não confere. */
export async function assertCurrentPassword(userId: string, current: unknown) {
  const [user] = (await readParts({ users: byId(userId) })).users;
  if (!user || typeof current !== "string" || !(await verifyPassword(current, user.passwordHash))) {
    const message = "A senha atual está incorreta.";
    throw new DomainError("validation", message, { current: message });
  }
}

/** Troca a própria senha e encerra as outras sessões (`keepToken` continua valendo). */
export async function changeOwnPassword(userId: string, current: unknown, next: unknown, keepToken: string | null) {
  await assertCurrentPassword(userId, current);
  assertPassword(next);
  if (next === current) {
    const message = "A nova senha precisa ser diferente da atual.";
    throw new DomainError("validation", message, { password: message });
  }
  const passwordHash = await hashPassword(next);
  await updateParts({ users: byId(userId) }, [], [accountLock(userId)], (db) => {
    const u = db.users.find((u) => u.id === userId);
    if (u) u.passwordHash = passwordHash;
  });
  await revokeUserSessions(userId, keepToken);
}

/** Cliente apaga a própria conta e todos os dados (LGPD). */
export async function deleteOwnAccount(userId: string, password: unknown): Promise<void> {
  const [user] = (await readParts({ users: byId(userId) })).users;
  if (!user) throw new DomainError("not_found", "Conta não encontrada.");
  if (roleOf(user) !== "cliente") {
    throw new DomainError("forbidden", "Essa conta não pode ser excluída por aqui.");
  }
  if (typeof password !== "string" || !(await verifyPassword(password, user.passwordHash))) {
    throw new DomainError("validation", "Senha incorreta.", { password: "Senha incorreta." });
  }
  await updateDb((db) => {
    // Os horários futuros somem com a conta: quem atende fica sabendo do cancelamento.
    const now = nowInStudio();
    for (const r of db.reservations) {
      if (r.userId === userId && !isCancelled(r) && !isPast(r, now)) {
        pushReservationNotice(db, "reserva_cancelada", r, userId, { customerName: user.name, keepCustomer: false });
      }
    }
    purgeUser(db, userId);
  });
}

/**
 * Admin exclui o cliente e tudo ligado a ele (LGPD). Como na exclusão pelo
 * próprio cliente, os horários futuros viram aviso de cancelamento para quem
 * atende (e para os outros admins), com o admin como autor.
 */
export async function deleteCustomerByAdmin(customerId: string, adminId: string): Promise<boolean> {
  return updateDb((db) => {
    const user = db.users.find((u) => u.id === customerId);
    if (!user || roleOf(user) !== "cliente") return false;
    const now = nowInStudio();
    for (const r of db.reservations) {
      if (r.userId === customerId && !isCancelled(r) && !isPast(r, now)) {
        pushReservationNotice(db, "reserva_cancelada", r, adminId, { customerName: user.name, keepCustomer: false });
      }
    }
    purgeUser(db, customerId);
    return true;
  });
}

/** Nova senha a partir do código enviado por e-mail. Encerra as sessões abertas. */
export async function resetPasswordWithToken(token: unknown, password: unknown) {
  assertPassword(password);
  const user = await completePasswordReset(typeof token === "string" ? token : "", await hashPassword(password));
  if (!user) {
    const message = "Este link expirou ou já foi usado. Peça um novo.";
    throw new DomainError("validation", message, { token: message });
  }
  return user;
}

/** "Esqueci minha senha". Sempre termina igual, para não revelar quais e-mails têm conta. */
export async function requestPasswordResetFor(emailInput: unknown): Promise<void> {
  const email = normalizeEmail(emailInput);
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    throw new DomainError("validation", "Informe um e-mail válido.", { email: "Informe um e-mail válido." });
  }
  await startPasswordReset(email);
}

const byId = (id: string) => sql`${col(usersTable, "id")} = ${id}`;
const byEmail = (email: string) => sql`${col(usersTable, "email")} = ${email}`;
/** Gravações na linha da conta (perfil, senha). */
const accountLock = (id: string) => `conta|${id}`;
/** Quem grava um e-mail numa conta (cadastro, troca de e-mail). */
const emailLock = (email: string) => `email|${email}`;
