import { addDays, nowInStudio } from "./availability";
import { catalogOf } from "./catalog";
import { REMINDER_OPTIONS, readDb, updateDb, type Db, type ReminderSettings, type StoredReservation } from "./db";
import { pushEnabled, sendToUsers, type PushMessage } from "./push/dispatch";
import { professionalOf } from "./reservations";
import { findService } from "./services";

// Lembrete do horário ao cliente. Uma rodada a cada 15 minutos (Vercel
// Schedules) envia os que estão na hora e marca `reminderSentAt` na mesma
// gravação, para nunca mandar dois. Remarcar apaga a marca.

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
export function dueReminders(db: Db, now: Date): StoredReservation[] {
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

/** "Corte com Heitor hoje às 13:00." O profissional só entra se o nome do serviço ainda não o tem. */
export function reminderText(
  serviceName: string,
  professional: string | undefined,
  r: Pick<StoredReservation, "date" | "time">,
  now: Date,
): string {
  const what = professional && !serviceName.includes(professional) ? `${serviceName} com ${professional}` : serviceName;
  const today = nowInStudio(now).date;
  const when =
    r.date === today ? "hoje" : r.date === addDays(today, 1) ? "amanhã" : `em ${r.date.slice(8, 10)}/${r.date.slice(5, 7)}`;
  return `${what} ${when} às ${r.time}.`;
}

/** Uma rodada: marca e envia os lembretes que estão na hora. `sent`: quantos foram marcados. */
export async function runReminders(now = new Date()): Promise<{ sent: number }> {
  if (!pushEnabled() || !reminderSettingsOf(await readDb()).enabled) return { sent: 0 };
  const messages = await updateDb((db) => {
    const due = dueReminders(db, now);
    const { services } = catalogOf(db);
    return due.map((r): PushMessage => {
      r.reminderSentAt = now.toISOString();
      const service = findService(services, r.serviceId);
      const professional = professionalOf(r, service) ?? undefined;
      return {
        userId: r.userId,
        payload: {
          title: "Lembrete do seu horário",
          body: reminderText(service?.name ?? "Seu horário", professional, r, now),
          url: `/reservas/${r.id}`,
          tag: `lembrete-${r.id}`,
        },
      };
    });
  });
  await sendToUsers(messages);
  return { sent: messages.length };
}

/** Formulário de Configurações → Lembrete ao cliente. */
export function parseReminderForm(formData: FormData): ReminderSettings | { error: string } {
  const minutes = Number(formData.get("antecedencia"));
  const option = REMINDER_OPTIONS.find((o) => o === minutes);
  if (!option) return { error: "Escolha uma antecedência da lista." };
  return { enabled: formData.get("ativo") === "on", minutesBefore: option };
}
