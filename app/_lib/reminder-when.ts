import { addDays, nowInStudio } from "./availability";

/** "hoje", "amanhã" ou "em 10/12", no fuso do estúdio. Usado no aviso e no e-mail do lembrete. */
export function reminderWhen(date: string, now: Date): string {
  const today = nowInStudio(now).date;
  return date === today ? "hoje" : date === addDays(today, 1) ? "amanhã" : `em ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}
