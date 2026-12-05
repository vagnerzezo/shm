import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { cronAuthError } from "../app/_lib/cron-auth";

// Rotas chamadas pelo agendador da Vercel (marketing e lembrete).

describe("senha das rotas agendadas", () => {
  const original = process.env.CRON_SECRET;
  afterEach(() => {
    process.env.CRON_SECRET = original;
  });
  const req = (auth?: string) => new Request("http://x/api", { headers: auth ? { authorization: auth } : {} });

  test("senha certa passa", () => {
    process.env.CRON_SECRET = "segredo-de-teste-123";
    assert.equal(cronAuthError(req("Bearer segredo-de-teste-123")), null);
  });

  test("senha errada ou ausente: 401", async () => {
    process.env.CRON_SECRET = "segredo-de-teste-123";
    assert.equal(cronAuthError(req("Bearer outra"))?.status, 401);
    assert.equal(cronAuthError(req())?.status, 401);
  });

  test("sem CRON_SECRET configurado: 503", () => {
    delete process.env.CRON_SECRET;
    assert.equal(cronAuthError(req("Bearer "))?.status, 503);
  });
});
