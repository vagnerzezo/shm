import { catalogOf, type NameOf } from "../catalog";
import { appUrl, emailProviderReady, sendEmail } from "../email";
import { sql } from "drizzle-orm";
import { col, expiredNotices, readParts, updateParts, type StoredReservation } from "../db";
import * as t from "../db-schema";
import { pushNotification } from "../notifications";
import { findService, type Service } from "../services";
import { reminderWhen } from "../reminder-when";
import { studioOf } from "../studio";
import {
  bookingCancelledEmail,
  bookingConfirmedEmail,
  bookingRescheduledEmail,
  passwordResetEmail,
  reminderEmail,
  welcomeEmail,
  type BookingInfo,
  type BuiltEmail,
} from "./templates";

// Envio dos e-mails do sistema. São avisos transacionais: não dependem da
// autorização de marketing. Uma falha aqui só vai para o log; nunca derruba a
// ação do cliente (cadastro, reserva, cancelamento).

async function deliver(to: string, email: BuiltEmail, idempotencyKey: string, kind: string) {
  if (!emailProviderReady()) {
    console.info(`[e-mail:${kind}] Resend não configurado; nada enviado para ${to}.`);
    return;
  }
  try {
    await sendEmail({
      to,
      subject: email.subject,
      html: email.html,
      text: email.text,
      attachments: email.attachments,
      idempotencyKey,
    });
  } catch (error) {
    console.error(`[e-mail:${kind}] Falha ao enviar para ${to}:`, error);
    // O cliente pode ter ficado sem a confirmação: avisa o admin pelo sino.
    const parts = { users: sql`${col(t.users, "email")} = ${to}`, notifications: expiredNotices() };
    await updateParts(parts, [], [], (db) => {
      const user = db.users.find((u) => u.email === to);
      pushNotification(db, {
        kind: "falha_email",
        customerId: user?.id,
        text: `E-mail não enviado (${kind}) para ${user?.name ?? to}`,
      });
    }).catch((e) => console.error("[e-mail] Não deu para registrar o aviso da falha:", e));
  }
}

/** Só o que os e-mails usam: o cliente, as reservas citadas, o catálogo e os textos do estúdio. */
function emailContext(userId?: string, reservationIds: string[] = []) {
  const ids = sql.join(reservationIds.map((id) => sql`${id}`), sql`, `);
  return readParts(
    {
      users: userId ? sql`${col(t.users, "id")} = ${userId}` : sql`false`,
      reservations: reservationIds.length ? sql`${col(t.reservations, "id")} in (${ids})` : sql`false`,
      services: true,
      professionals: true,
    },
    ["studio", "systemEmails"],
  );
}

export function toBookingInfo(
  r: Pick<StoredReservation, "date" | "time" | "priceCents" | "professionalId">,
  service: Service,
  nameOf: NameOf,
): BookingInfo {
  return {
    serviceName: service.name,
    date: r.date,
    time: r.time,
    durationMinutes: service.durationMinutes,
    // Quem atende nesta reserva (serviços sem profissional fixo recebem um na marcação).
    professional: nameOf(r.professionalId ?? service.professionalId),
    // Preço combinado na reserva; reservas antigas usam o do catálogo.
    priceCents: r.priceCents ?? service.priceCents,
  };
}

export async function sendWelcomeEmail(userId: string) {
  const db = await emailContext(userId);
  const user = db.users.find((u) => u.id === userId);
  if (!user) return;
  const email = welcomeEmail(
    { name: user.name, email: user.email, accessUrl: `${appUrl()}/reservas` },
    studioOf(db),
    undefined,
    db.systemEmails?.["boas-vindas"],
  );
  await deliver(user.email, email, `boas-vindas:${user.id}`, "boas-vindas");
}

/** Um e-mail para todas as reservas criadas juntas (o carrinho pode ter vários serviços). */
export async function sendBookingConfirmedEmail(userId: string, reservationIds: string[]) {
  const db = await emailContext(userId, reservationIds);
  const user = db.users.find((u) => u.id === userId);
  if (!user || reservationIds.length === 0) return;
  const { services, nameOf } = catalogOf(db);
  const bookings = db.reservations
    .filter((r) => reservationIds.includes(r.id) && r.userId === userId)
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))
    .flatMap((r) => {
      const service = findService(services, r.serviceId);
      return service ? [toBookingInfo(r, service, nameOf)] : [];
    });
  if (bookings.length === 0) return;
  const email = bookingConfirmedEmail(
    { name: user.name, bookings, reservationsUrl: `${appUrl()}/reservas` },
    studioOf(db),
    undefined,
    db.systemEmails?.agendamento,
  );
  await deliver(user.email, email, `agendamento:${[...reservationIds].sort().join(",")}`, "agendamento");
}

/** Quem chama passa os dados da reserva como estavam antes de cancelar. */
export async function sendBookingCancelledEmail(
  userId: string,
  reservation: Pick<StoredReservation, "id" | "serviceId" | "date" | "time" | "priceCents" | "professionalId">,
  options: { byStudio: boolean; reason?: string },
) {
  const db = await emailContext(userId);
  const user = db.users.find((u) => u.id === userId);
  const { services, nameOf } = catalogOf(db);
  const service = findService(services, reservation.serviceId);
  if (!user || !service) return;
  const email = bookingCancelledEmail(
    {
      name: user.name,
      booking: toBookingInfo(reservation, service, nameOf),
      byStudio: options.byStudio,
      reason: options.reason,
      bookUrl: `${appUrl()}/agendamento`,
    },
    studioOf(db),
    undefined,
    db.systemEmails?.cancelamento,
  );
  await deliver(user.email, email, `cancelamento:${reservation.id}`, "cancelamento");
}

/** Remarcação: o card mostra o horário novo (como está agora na reserva) e o antigo (`before`). */
export async function sendBookingRescheduledEmail(
  userId: string,
  reservationId: string,
  before: { date: string; time: string },
  options: { byStudio: boolean },
) {
  const db = await emailContext(userId, [reservationId]);
  const user = db.users.find((u) => u.id === userId);
  const r = db.reservations.find((x) => x.id === reservationId && x.userId === userId);
  const { services, nameOf } = catalogOf(db);
  const service = r && findService(services, r.serviceId);
  if (!user || !r || !service || r.cancelledAt) return;
  const email = bookingRescheduledEmail(
    { name: user.name, booking: toBookingInfo(r, service, nameOf), before, byStudio: options.byStudio, reservationsUrl: `${appUrl()}/reservas` },
    studioOf(db),
    undefined,
    db.systemEmails?.remarcacao,
  );
  await deliver(user.email, email, `remarcacao:${r.id}:${r.date}T${r.time}`, "remarcacao");
}

/** Lembrete do horário por e-mail, para quem não tem aparelho inscrito nos avisos. */
export async function sendReminderEmail(userId: string, reservationId: string, now = new Date()) {
  const db = await emailContext(userId, [reservationId]);
  const user = db.users.find((u) => u.id === userId);
  const r = db.reservations.find((x) => x.id === reservationId && x.userId === userId);
  const { services, nameOf } = catalogOf(db);
  const service = r && findService(services, r.serviceId);
  if (!user || !r || !service || r.cancelledAt) return;
  const email = reminderEmail(
    { name: user.name, booking: toBookingInfo(r, service, nameOf), when: reminderWhen(r.date, now), reservationsUrl: `${appUrl()}/reservas/${r.id}` },
    studioOf(db),
    undefined,
    db.systemEmails?.lembrete,
  );
  await deliver(user.email, email, `lembrete:${r.id}:${r.date}T${r.time}`, "lembrete");
}

export async function sendPasswordResetEmail(
  user: { name: string; email: string },
  resetUrl: string,
  validMinutes: number,
  idempotencyKey: string,
) {
  const db = await emailContext();
  const email = passwordResetEmail({ name: user.name, resetUrl, validMinutes }, studioOf(db), undefined, db.systemEmails?.senha);
  await deliver(user.email, email, idempotencyKey, "senha");
}
