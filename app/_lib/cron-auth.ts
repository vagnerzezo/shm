import { timingSafeEqual } from "node:crypto";

// Rotas chamadas pelo agendador da Vercel exigem "Authorization: Bearer <CRON_SECRET>"
// (a Vercel manda esse cabeçalho sozinha quando CRON_SECRET está configurado).

/** `null` se o pedido traz a senha certa; senão, a resposta de erro. */
export function cronAuthError(request: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "CRON_SECRET não configurado." }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return Response.json({ error: "Não autorizado." }, { status: 401 });
  }
  return null;
}
