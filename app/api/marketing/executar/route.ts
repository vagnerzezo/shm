import { cronAuthError } from "@/app/_lib/cron-auth";
import { runMarketing } from "@/app/_lib/marketing";

// Roda o motor de marketing. Exige "Authorization: Bearer <CRON_SECRET>".
// GET: cron da Vercel (vercel.json). POST: outro cron externo.
async function execute(request: Request) {
  return cronAuthError(request) ?? Response.json(await runMarketing());
}

export const GET = execute;
export const POST = execute;
