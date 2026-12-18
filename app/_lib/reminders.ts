import { catalogOf } from "./catalog";
import { sql } from "drizzle-orm";
import { addDays } from "./availability";
import { REMINDER_OPTIONS, col, readParts, updateParts, type Db, type ReminderSettings, type StoredReservation } from "./db";
import * as t from "./db-schema";
import { emailProviderReady } from "./email";
import { sendReminderEmail } from "./email-templates/send";
import { reminderWhen } from "./reminder-when";
import { pushEnabled, sendToUsers, type PushMessage } from "./push/dispatch";
import { activePushSubscriptions } from "./push/subscriptions";
import { professionalIdOf } from "./reservations";
import { findService } from "./services";

// Lembrete do horário ao cliente. Uma rodada a cada 15 minutos (Vercel
// Schedules) envia os que estão na hora e marca `reminderSentAt` na mesma
// gravação, para nunca mandar dois. Vai no celular para quem ativou os avisos
// e por e-mail para os outros. Marcar ou remarcar já dentro da janela marca
// a reserva na hora (quem acabou de marcar não precisa de lembrete).

export { REMINDER_OPTIONS, type ReminderSettings };

const MINUTE = 60_000;
/** Folga para o lembrete nunca chegar depois do alvo: no Hobby cada rodada pode atrasar até 15 min. */
const EARLY = 30 * MINUTE;
/** Em cima da hora não adianta mais lembrar. */
const TOO_LATE = 5 * MINUTE;
const DEFAULT: ReminderSettings = { enabled: false, minutesBefore: 60 };

export function reminderSettingsOf(db: Pick<Db, "reminder">): ReminderSettings {
  return db.reminder ?? DEFAULT;
}

/** Início da reserva no fuso do estúdio (São Paulo, UTC−3). */
const startOf = (r: Pick<StoredReservation, "date" | "time">) => new Date(`${r.date}T${r.time}:00-03:00`).getTime();

/** Reservas cujo lembrete está na hora: de 30 min antes do alvo até 5 min antes do início. */
export function dueReminders(db: Pick<Db, "reminder" | "users" | "reservations">, now: Date): StoredReservation[] {
  const { enabled, minutesBefore } = reminderSettingsOf(db);
  if (!enabled) return [];
  const t = now.getTime();
  const active = new Set(db.users.filter((u) => !u.disabledAt).map((u) => u.id));
  return db.reservations.filter((r) => {
    if (r.cancelledAt || r.reminderSentAt || !active.has(r.userId)) return false;
    const start = startOf(r);
    return t >= start - minutesBefore * MINUTE - EARLY && t < start - TOO_LATE;
  });
}

/**
 * Reserva nova ou remarcada: se o horário já está dentro da janela do lembrete,
 * marca como "não precisa" (senão a próxima rodada lembraria minutos depois de
 * marcar); fora dela, apaga a marca para o horário novo ser lembrado.
 */
export function resetReminder(db: Pick<Db, "reminder">, r: StoredReservation, now = new Date()): void {
  const { enabled, minutesBefore } = reminderSettingsOf(db);
  if (enabled && now.getTime() >= startOf(r) - minutesBefore * MINUTE - EARLY) r.reminderSentAt = now.toISOString();
  else delete r.reminderSentAt;
}

/** "Corte com Heitor hoje às 13:00." O profissional só entra se o nome do serviço ainda não o tem. */
export function reminderText(
  serviceName: string,
  professional: string | undefined,
  r: Pick<StoredReservation, "date" | "time">,
  now: Date,
): string {
  const what = professional && !serviceName.includes(professional) ? `${serviceName} com ${professional}` : serviceName;
  return `${what} ${reminderWhen(r.date, now)} às ${r.time}.`;
}

type ReminderEmailer = (userId: string, reservationId: string, now: Date) => Promise<void>;

/**
 * Uma rodada: marca e envia os lembretes que estão na hora. Quem tem aparelho
 * inscrito recebe no celular; os outros, por e-mail. `sent`: quantos foram marcados.
 */
export async function runReminders(
  now = new Date(),
  { email = sendReminderEmail as ReminderEmailer, emailReady = emailProviderReady() } = {},
): Promise<{ sent: number }> {
  const push = pushEnabled();
  if (!push && !emailReady) return { sent: 0 };
  // Desligado: só esta consulta pequena.
  if (!reminderSettingsOf(await readParts({}, ["reminder"])).enabled) return { sent: 0 };
  // Candidatas: ativas, sem lembrete, de hoje até depois de amanhã (antecedência
  // máxima de 1 dia + folga), no fuso do estúdio. `dueReminders` decide a janela exata.
  const today = new Date(now.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
  const candidates = sql`${col(t.reservations, "cancelledAt")} is null and ${col(t.reservations, "reminderSentAt")} is null
    and ${col(t.reservations, "date")} between ${today} and ${addDays(today, 2)}`;
  const parts = {
    reservations: candidates,
    users: sql`${col(t.users, "id")} in (select user_id from reservations where ${candidates})`,
    services: true,
    professionals: true,
  } as const;
  // A trava "lembretes" faz duas rodadas ao mesmo tempo nunca mandarem o mesmo lembrete.
  const due = await updateParts(parts, ["reminder"], ["lembretes"], (db) => {
    const { services, nameOf } = catalogOf(db);
    return dueReminders(db, now).map((r) => {
      r.reminderSentAt = now.toISOString();
      const service = findService(services, r.serviceId);
      const professional = nameOf(professionalIdOf(r, service));
      const message: PushMessage = {
        userId: r.userId,
        payload: {
          title: "Lembrete do seu horário",
          body: reminderText(service?.name ?? "Seu horário", professional, r, now),
          url: `/reservas/${r.id}`,
          tag: `lembrete-${r.id}`,
        },
      };
      return { id: r.id, message };
    });
  });
  if (due.length === 0) return { sent: 0 };
  const withDevice = push
    ? new Set((await activePushSubscriptions([...new Set(due.map((d) => d.message.userId))])).map((s) => s.userId))
    : new Set<string>();
  await sendToUsers(due.filter((d) => withDevice.has(d.message.userId)).map((d) => d.message));
  if (emailReady) {
    await Promise.allSettled(
      due.filter((d) => !withDevice.has(d.message.userId)).map((d) => email(d.message.userId, d.id, now)),
    );
  }
  return { sent: due.length };
}

/** Formulário de Configurações → Lembrete ao cliente. */
export function parseReminderForm(formData: FormData): ReminderSettings | { error: string } {
  const minutes = Number(formData.get("antecedencia"));
  const option = REMINDER_OPTIONS.find((o) => o === minutes);
  if (!option) return { error: "Escolha uma antecedência da lista." };
  return { enabled: formData.get("ativo") === "on", minutesBefore: option };
}
