import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { addDays, nowInStudio } from "../app/_lib/availability";
import { dbQueryCount, readDb, updateDb, type StoredReservation } from "../app/_lib/db";
import { rescheduleByAdmin, rescheduleForCustomer } from "../app/_lib/domain/bookings";
import { setPushSender, waitForPush } from "../app/_lib/push/dispatch";
import { savePushSubscription } from "../app/_lib/push/subscriptions";
import { dueReminders, parseReminderForm, reminderSettingsOf, reminderText, resetReminder, runReminders } from "../app/_lib/reminders";
import { createSessionToken } from "../app/_lib/sessions";
import { resetTestDb } from "../scripts/test-reset";
import { USERS } from "./fixtures";

// Lembrete do horário ao cliente. Usa o banco de teste.

const keys = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:teste@shm.test" };
const day = addDays(nowInStudio().date, 3);
const at = (date: string, time: string) => new Date(`${date}T${time}:00-03:00`);
const cliente = USERS.cliente.id;

let sent: { endpoint: string; payload: Record<string, string> }[] = [];

async function setup(reminder: { enabled: boolean; minutesBefore: number } = { enabled: true, minutesBefore: 60 }) {
  await updateDb((db) => {
    db.reminder = reminder as typeof db.reminder;
    db.reservations.push({ id: "r1", userId: cliente, serviceId: "corte-heitor", professionalId: "heitor", date: day, time: "13:00" });
  });
  const { token } = await createSessionToken(cliente);
  await savePushSubscription(token, cliente, { endpoint: "https://push.example.test/sub/c", keys: { p256dh: "p", auth: "a" } });
  await waitForPush();
  sent = [];
}

describe("lembrete: quem está na hora", () => {
  beforeEach(async () => {
    await resetTestDb();
    Object.assign(process.env, keys);
    setPushSender(async (s, p) => {
      sent.push({ endpoint: s.endpoint, payload: JSON.parse(p) });
      return { statusCode: 201 };
    });
    await setup();
  });
  afterEach(() => setPushSender(null));

  const due = async (time: string) => dueReminders(await readDb(), at(day, time)).map((r) => r.id);

  test("janela: de 30 min antes do alvo até 5 min antes do início", async () => {
    assert.deepEqual(await due("11:29"), []);
    assert.deepEqual(await due("11:30"), ["r1"]);
    assert.deepEqual(await due("12:54"), ["r1"]);
    assert.deepEqual(await due("12:56"), []);
  });

  test("cancelada não entra", async () => {
    await updateDb((db) => {
      db.reservations[0].cancelledAt = new Date().toISOString();
    });
    assert.deepEqual(await due("12:00"), []);
  });

  test("cliente desativado não recebe", async () => {
    await updateDb((db) => {
      db.users.find((u) => u.id === cliente)!.disabledAt = new Date().toISOString();
    });
    assert.deepEqual(await runReminders(at(day, "12:00")), { sent: 0 });
    await waitForPush();
    assert.equal(sent.length, 0);
  });

  test("duas rodadas seguidas enviam uma vez", async () => {
    assert.deepEqual(await runReminders(at(day, "12:00")), { sent: 1 });
    assert.deepEqual(await runReminders(at(day, "12:00")), { sent: 0 });
    await waitForPush();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].payload.title, "Lembrete do seu horário");
    assert.equal(sent[0].payload.tag, "lembrete-r1");
    assert.equal(sent[0].payload.url, "/reservas/r1");
    assert.ok((await readDb()).reservations[0].reminderSentAt);
  });

  test("remarcar pelo cliente zera o lembrete", async () => {
    await runReminders(at(day, "12:00"));
    await rescheduleForCustomer(cliente, "r1", day, "15:00");
    assert.equal((await readDb()).reservations[0].reminderSentAt, undefined);
    assert.deepEqual(await due("14:00"), ["r1"]);
  });

  test("remarcar pelo painel zera o lembrete", async () => {
    await runReminders(at(day, "12:00"));
    await rescheduleByAdmin("r1", day, "15:00");
    assert.equal((await readDb()).reservations[0].reminderSentAt, undefined);
  });

  test("lembrete desligado não envia nem grava", async () => {
    await updateDb((db) => {
      db.reminder = { enabled: false, minutesBefore: 60 };
    });
    assert.deepEqual(await runReminders(at(day, "12:00")), { sent: 0 });
    assert.equal((await readDb()).reservations[0].reminderSentAt, undefined);
  });

  test("lembrete desligado: a rodada faz uma consulta só", async () => {
    await updateDb((db) => {
      db.reminder = { enabled: false, minutesBefore: 60 };
    });
    const start = dbQueryCount();
    await runReminders(at(day, "12:00"));
    assert.equal(dbQueryCount() - start, 1);
  });

  test("duas rodadas ao mesmo tempo enviam uma vez", async () => {
    const runs = await Promise.all([runReminders(at(day, "12:00")), runReminders(at(day, "12:00"))]);
    assert.equal(runs[0].sent + runs[1].sent, 1);
    await waitForPush();
    assert.equal(sent.length, 1);
  });

  test("antecedência de 1 dia: lembra na véspera, sem pegar outros dias", async () => {
    await updateDb((db) => {
      db.reminder = { enabled: true, minutesBefore: 1440 };
      db.reservations.push({ id: "longe", userId: cliente, serviceId: "corte-heitor", professionalId: "heitor", date: addDays(day, 5), time: "13:00" });
    });
    assert.deepEqual(await runReminders(at(addDays(day, -1), "12:30")), { sent: 1 });
    await waitForPush();
    assert.deepEqual(sent.map((s) => s.payload.tag), ["lembrete-r1"]);
  });

  test("sem aparelho inscrito: vai por e-mail; com aparelho, só no celular", async () => {
    await updateDb((db) => {
      db.reservations.push({ id: "r2", userId: USERS.cliente2.id, serviceId: "corte-heitor", professionalId: "heitor", date: day, time: "13:00" });
    });
    const emailed: string[] = [];
    const email = async (userId: string, id: string) => void emailed.push(`${userId}:${id}`);
    assert.deepEqual(await runReminders(at(day, "12:00"), { email, emailReady: true }), { sent: 2 });
    await waitForPush();
    assert.deepEqual(sent.map((s) => s.payload.tag), ["lembrete-r1"]);
    assert.deepEqual(emailed, [`${USERS.cliente2.id}:r2`]);
  });

  test("sem e-mail configurado: quem não tem aparelho só é marcado", async () => {
    await updateDb((db) => {
      db.reservations[0].userId = USERS.cliente2.id;
    });
    const emailed: string[] = [];
    const email = async (userId: string) => void emailed.push(userId);
    assert.deepEqual(await runReminders(at(day, "12:00"), { email, emailReady: false }), { sent: 1 });
    await waitForPush();
    assert.deepEqual([sent.length, emailed.length], [0, 0]);
    assert.ok((await readDb()).reservations[0].reminderSentAt);
  });

  test("marcar ou remarcar já dentro da janela não lembra minutos depois", async () => {
    const r: StoredReservation = { id: "x", userId: cliente, serviceId: "corte-heitor", date: day, time: "13:00" };
    const on = { reminder: { enabled: true, minutesBefore: 1440 as const } };
    resetReminder(on, r, at(day, "09:00"));
    assert.ok(r.reminderSentAt);
    resetReminder(on, r, at(addDays(day, -2), "09:00"));
    assert.equal(r.reminderSentAt, undefined);
    resetReminder({ reminder: { enabled: false, minutesBefore: 1440 } }, r, at(day, "09:00"));
    assert.equal(r.reminderSentAt, undefined);
  });
});

describe("lembrete: texto e configuração", () => {
  test("hoje, amanhã e outro dia", () => {
    const r = { date: "2026-12-10", time: "13:00" };
    assert.equal(reminderText("Corte", "Heitor", r, at("2026-12-10", "12:00")), "Corte com Heitor hoje às 13:00.");
    assert.equal(reminderText("Corte", "Heitor", r, at("2026-12-09", "13:00")), "Corte com Heitor amanhã às 13:00.");
    assert.equal(reminderText("Corte", "Heitor", r, at("2026-12-07", "13:00")), "Corte com Heitor em 10/12 às 13:00.");
  });

  test("serviço que já leva o nome do profissional não repete", () => {
    const r = { date: "2026-12-10", time: "13:00" };
    assert.equal(reminderText("Corte com Heitor", "Heitor", r, at("2026-12-10", "12:00")), "Corte com Heitor hoje às 13:00.");
    assert.equal(reminderText("Barba", undefined, r, at("2026-12-10", "12:00")), "Barba hoje às 13:00.");
  });

  test("padrão: desligado, 1 hora", () => {
    assert.deepEqual(reminderSettingsOf({} as never), { enabled: false, minutesBefore: 60 });
  });

  test("formulário", () => {
    const form = (entries: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(entries)) f.set(k, v);
      return f;
    };
    assert.deepEqual(parseReminderForm(form({ ativo: "on", antecedencia: "120" })), { enabled: true, minutesBefore: 120 });
    assert.deepEqual(parseReminderForm(form({ antecedencia: "1440" })), { enabled: false, minutesBefore: 1440 });
    assert.deepEqual(parseReminderForm(form({ ativo: "on", antecedencia: "45" })), { error: "Escolha uma antecedência da lista." });
  });
});
