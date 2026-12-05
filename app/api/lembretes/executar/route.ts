import { cronAuthError } from "@/app/_lib/cron-auth";
import { runReminders } from "@/app/_lib/reminders";

// Rodada do lembrete ao cliente: a cada 15 minutos pelo Vercel Schedules
// (vercel.json, "lembretes"). Exige "Authorization: Bearer <CRON_SECRET>".
async function execute(request: Request) {
  return cronAuthError(request) ?? Response.json(await runReminders());
}

export const GET = execute;
export const POST = execute;
