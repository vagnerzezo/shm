import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { addDays, nowInStudio } from "../app/_lib/availability";
import { catalogOf } from "../app/_lib/catalog";
import { appUrl } from "../app/_lib/email";
import { readDb, updateDb } from "../app/_lib/db";
import {
  sendBookingCancelledEmail,
  sendBookingConfirmedEmail,
  sendBookingRescheduledEmail,
  sendPasswordResetEmail,
  sendReminderEmail,
  sendWelcomeEmail,
  toBookingInfo,
} from "../app/_lib/email-templates/send";
import {
  bookingConfirmedEmail,
  bookingRescheduledEmail,
  passwordResetEmail,
  reminderEmail,
  welcomeEmail,
} from "../app/_lib/email-templates/templates";
import { reminderWhen } from "../app/_lib/reminder-when";
import { findService } from "../app/_lib/services";
import { studioOf } from "../app/_lib/studio";
import { resetTestDb } from "../scripts/test-reset";
import { USERS } from "./fixtures";

// E-mails do sistema lendo só o que precisam: o conteúdo tem que sair igual ao
// montado sobre o banco inteiro. Não envia nada (o fetch do Resend é trocado).

const day = (n: number) => addDays(nowInStudio().date, n);
const cliente = USERS.cliente.id;

type Sent = { to: string[]; subject: string; html: string; text: string };
let sent: Sent[] = [];
let status = 200;
const realFetch = globalThis.fetch;
const env = { RESEND_API_KEY: process.env.RESEND_API_KEY, MARKETING_EMAIL_FROM: process.env.MARKETING_EMAIL_FROM };

const pick = ({ subject, html, text }: { subject: string; html: string; text: string }) => ({ subject, html, text });

describe("e-mails do sistema: leitura parcial", () => {
  before(() => {
    Object.assign(process.env, { RESEND_API_KEY: "re_teste", MARKETING_EMAIL_FROM: "Estúdio <estudio@shm.test>" });
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(status === 200 ? "{}" : "erro", { status });
    }) as typeof fetch;
  });
  after(() => {
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  beforeEach(async () => {
    await resetTestDb();
    await updateDb((db) => {
      db.studio = { name: "Studio Teste", address: ["Rua A, 1"], phone: "11 9999-0000", email: "oi@shm.test" };
      db.systemEmails = { agendamento: { botao: "Ver o horário marcado" } } as typeof db.systemEmails;
      db.reservations.push(
        { id: "a", userId: cliente, serviceId: "corte-heitor", professionalId: "heitor", date: day(3), time: "10:00", priceCents: 5000 },
        { id: "b", userId: cliente, serviceId: "corte-jimmy", professionalId: "jimmy", date: day(3), time: "09:00" },
        { id: "c", userId: USERS.cliente2.id, serviceId: "corte-heitor", professionalId: "heitor", date: day(4), time: "10:00" },
      );
    });
    sent = [];
    status = 200;
  });

  test("confirmação, remarcação, lembrete, boas-vindas e senha iguais aos do banco inteiro", async () => {
    const now = new Date();
    await sendBookingConfirmedEmail(cliente, ["a", "b", "c"]);
    await sendBookingRescheduledEmail(cliente, "a", { date: day(2), time: "11:00" }, { byStudio: true });
    await sendReminderEmail(cliente, "b", now);
    await sendWelcomeEmail(cliente);
    await sendPasswordResetEmail({ name: "Ana", email: "ana@shm.test" }, "https://x/senha", 30, "senha:1");

    const db = await readDb();
    const user = db.users.find((u) => u.id === cliente)!;
    const { services, nameOf } = catalogOf(db);
    const info = (id: string) => {
      const r = db.reservations.find((x) => x.id === id)!;
      return toBookingInfo(r, findService(services, r.serviceId)!, nameOf);
    };
    const studio = studioOf(db);
    const url = `${appUrl()}/reservas`;
    const expected = [
      bookingConfirmedEmail({ name: user.name, bookings: [info("b"), info("a")], reservationsUrl: url }, studio, undefined, db.systemEmails?.agendamento),
      bookingRescheduledEmail(
        { name: user.name, booking: info("a"), before: { date: day(2), time: "11:00" }, byStudio: true, reservationsUrl: url },
        studio,
        undefined,
        db.systemEmails?.remarcacao,
      ),
      reminderEmail({ name: user.name, booking: info("b"), when: reminderWhen(day(3), now), reservationsUrl: `${url}/b` }, studio, undefined, db.systemEmails?.lembrete),
      welcomeEmail({ name: user.name, email: user.email, accessUrl: url }, studio, undefined, db.systemEmails?.["boas-vindas"]),
      passwordResetEmail({ name: "Ana", resetUrl: "https://x/senha", validMinutes: 30 }, studio, undefined, db.systemEmails?.senha),
    ];
    assert.deepEqual(sent.map(pick), expected.map(pick));
    assert.deepEqual(sent.map((s) => s.to[0]), [user.email, user.email, user.email, user.email, "ana@shm.test"]);
    assert.match(sent[0].html, /Ver o horário marcado/);
  });

  test("reserva de outro cliente ou cancelada não sai", async () => {
    await sendBookingRescheduledEmail(cliente, "c", { date: day(2), time: "11:00" }, { byStudio: true });
    await updateDb((db) => {
      db.reservations.find((r) => r.id === "b")!.cancelledAt = new Date().toISOString();
    });
    await sendReminderEmail(cliente, "b");
    await sendBookingCancelledEmail(cliente, { id: "b", serviceId: "corte-jimmy", date: day(3), time: "09:00" }, { byStudio: false });
    assert.deepEqual(sent.map((s) => s.subject.split(":")[0]), ["Agendamento cancelado"]);
  });

  test("falha no envio avisa o admin e apaga só os avisos vencidos", async () => {
    const old = new Date(Date.now() - 31 * 86_400_000).toISOString();
    const recent = new Date(Date.now() - 86_400_000).toISOString();
    await updateDb((db) => {
      db.notifications.push(
        { id: "velho", kind: "cliente_novo", at: old, text: "velho" },
        { id: "recente", kind: "cliente_novo", at: recent, text: "recente" },
      );
    });
    status = 500;
    await sendWelcomeEmail(cliente);
    const notes = (await readDb()).notifications;
    assert.deepEqual(notes.map((n) => n.id).filter((id) => id === "velho" || id === "recente"), ["recente"]);
    const failure = notes.find((n) => n.kind === "falha_email")!;
    assert.equal(failure.customerId, cliente);
    assert.equal(failure.text, `E-mail não enviado (boas-vindas) para ${USERS.cliente.name}`);
  });
});
