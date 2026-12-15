"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { agendaHref } from "./agenda";
import { canOpen, scopeOf } from "./access";
import { getCurrentUser } from "./auth";
import { formatLongDate, nowInStudio } from "./availability";
import { getCatalog } from "./catalog";
import { addMessage } from "./chat";
import { sendBookingCancelledEmail, sendBookingConfirmedEmail, sendBookingRescheduledEmail } from "./email-templates/send";
import { col, readParts, type Attendance } from "./db";
import { users as usersTable } from "./db-schema";
import { sql } from "drizzle-orm";
import { withNotice } from "./notices";
import { setAttendanceFor } from "./domain/barber";
import { bookByAdmin, rescheduleByAdmin } from "./domain/bookings";
import { messageOf } from "./errors";
import { isPast, markCancelled } from "./reservations";
import { findService } from "./services";

// Reservas gerenciadas pelo estúdio. O cliente tem as próprias ações em `actions.ts`.

export type ReservationFormState = { error: string | null };

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

/** Admin, ou barbeiro com o menu Agenda (só as reservas dele). Sem permissão, volta para o login. */
async function agendaScope() {
  const user = await getCurrentUser();
  if (!user || !canOpen(user, "agenda")) redirect("/login?next=%2Fadmin%2Fagenda");
  return { user, scope: scopeOf(user) };
}

export async function createReservationByAdmin(
  _prev: ReservationFormState,
  formData: FormData,
): Promise<ReservationFormState> {
  const { user, scope } = await agendaScope();
  const customerId = text(formData, "cliente");
  const serviceId = text(formData, "servico");
  const date = text(formData, "data");
  const time = text(formData, "hora");

  let id: string;
  try {
    id = await bookByAdmin({ customerId, serviceId, date, time, note: text(formData, "observacao") }, scope, user.id);
  } catch (error) {
    return { error: messageOf(error) };
  }
  if (formData.get("avisar") === "on") {
    const [{ users }, { services }] = await Promise.all([
      readParts({ users: sql`${col(usersTable, "id")} = ${customerId}` }),
      getCatalog(),
    ]);
    const customer = users.find((u) => u.id === customerId);
    const service = findService(services, serviceId);
    await addMessage(
      customerId,
      "admin",
      `Olá, ${customer?.name.split(" ")[0] ?? ""}! Marcamos ${service?.name ?? "seu horário"} para ${formatLongDate(date)} às ${time}. Até lá!`,
      user.id,
    );
    after(() => sendBookingConfirmedEmail(customerId, [id]));
  }
  redirect(withNotice(agendaHref("dia", date, id), "reserva-criada"));
}

export async function rescheduleReservation(
  _prev: ReservationFormState,
  formData: FormData,
): Promise<ReservationFormState> {
  const { user, scope } = await agendaScope();
  const id = text(formData, "id");
  const date = text(formData, "data");
  const time = text(formData, "hora");

  let before;
  try {
    before = await rescheduleByAdmin(id, date, time, scope, user.id);
  } catch (error) {
    return { error: messageOf(error) };
  }
  if (formData.get("avisar") === "on") {
    const service = findService((await getCatalog()).services, before.serviceId);
    await addMessage(
      before.userId,
      "admin",
      `Seu horário de ${service?.name ?? "atendimento"} mudou: de ${formatLongDate(before.date)} às ${before.time} para ${formatLongDate(date)} às ${time}.`,
      user.id,
    );
    const was = before;
    after(() => sendBookingRescheduledEmail(was.userId, id, was, { byStudio: true }));
  }
  redirect(withNotice(agendaHref("dia", date, id), "reserva-remarcada"));
}

export async function cancelReservationByAdmin(formData: FormData) {
  const { user, scope } = await agendaScope();
  const id = text(formData, "id");
  const reason = text(formData, "motivo").slice(0, 200);

  const catalog = await getCatalog();
  // Registra quem cancelou: o barbeiro na agenda dele, ou o admin.
  const by = user.role === "barbeiro" ? "barbeiro" : "admin";
  const target = await markCancelled(id, by, { reason, actorId: user.id }, scope);
  if (!target) return;

  const upcoming = !isPast(target, nowInStudio());
  if (upcoming && formData.get("avisar") === "on") {
    const service = findService(catalog.services, target.serviceId);
    await addMessage(
      target.userId,
      "admin",
      `Seu horário de ${service?.name ?? "atendimento"} em ${formatLongDate(target.date)} às ${target.time} foi cancelado pelo estúdio.${reason ? ` Motivo: ${reason}.` : ""} Se quiser, marque um novo horário pelo site ou responda por aqui.`,
      user.id,
    );
    after(() => sendBookingCancelledEmail(target.userId, target, { byStudio: true, reason: reason || undefined }));
  }
  redirect(withNotice(agendaHref("dia", target.date), "reserva-cancelada"));
}

/** Compareceu / faltou. Vazio volta para "não marcado" (conta como compareceu). */
export async function setAttendance(formData: FormData) {
  const { user } = await agendaScope();
  const id = text(formData, "id");
  const raw = text(formData, "situacao");
  const attendance: Attendance | null = raw === "faltou" || raw === "compareceu" ? raw : null;
  // Reserva cancelada, futura ou inexistente: nada muda (a tela nem oferece o botão).
  // Barbeiro: `setAttendanceFor` só aceita as reservas do profissional dele.
  await setAttendanceFor(user, id, attendance).catch(messageOf);
  refresh();
}

/** "Minha agenda": o barbeiro (ou admin que atende) marca compareceu / faltou nas reservas dele. */
export async function setMyAttendance(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=%2Fbarbeiro");
  const raw = text(formData, "situacao");
  const attendance: Attendance | null = raw === "faltou" || raw === "compareceu" ? raw : null;
  // Reserva de outro profissional, futura ou cancelada: nada muda (a tela nem oferece o botão).
  await setAttendanceFor(user, text(formData, "id"), attendance).catch(messageOf);
  refresh();
}
