import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { canOpen, type Scope } from "../app/_lib/access";
import { addDays, nowInStudio } from "../app/_lib/availability";
import { addMessage, authorNameOf, getChatCustomer, getConversations, listConversations } from "../app/_lib/chat";
import { getCustomer } from "../app/_lib/customers";
import { toCustomer } from "../app/_lib/roles";
import { readDb, updateDb } from "../app/_lib/db";
import { bookByAdmin, bookForCustomer, cancelForCustomer, rescheduleForCustomer } from "../app/_lib/domain/bookings";
import { markCancelled } from "../app/_lib/reservations";
import { setPushSender, waitForPush } from "../app/_lib/push/dispatch";
import { savePushSubscription } from "../app/_lib/push/subscriptions";
import { createSessionToken } from "../app/_lib/sessions";
import { resetTestDb } from "../scripts/test-reset";
import { USERS } from "./fixtures";

describe("autor da mensagem", () => {
  beforeEach(resetTestDb);

  test("mensagem da equipe guarda quem escreveu", async () => {
    const m = await addMessage(USERS.cliente.id, "admin", "oi", USERS.heitor.id);
    assert.equal(m!.authorId, USERS.heitor.id);
    assert.equal((await readDb()).messages.find((x) => x.id === m!.id)!.authorId, USERS.heitor.id);
  });

  test("mensagem do cliente não guarda autor", async () => {
    const m = await addMessage(USERS.cliente.id, "cliente", "oi", USERS.heitor.id);
    assert.equal(m!.authorId, undefined);
  });

  test("nome do autor: primeiro nome, ou nada sem autor", async () => {
    const users = (await readDb()).users;
    assert.equal(authorNameOf({ id: "1", customerId: "c", from: "admin", text: "x", createdAt: "", authorId: USERS.heitor.id }, users), "Heitor");
    assert.equal(authorNameOf({ id: "2", customerId: "c", from: "admin", text: "x", createdAt: "" }, users), null);
  });
});

describe("chat do barbeiro", () => {
  beforeEach(resetTestDb);
  const heitor: Scope = { all: false, professionalId: "heitor", userId: USERS.heitor.id };

  test("barbeiro abre o chat", () => {
    const barber = toCustomer({ id: "b", name: "B", phone: "", email: "b@shm.test", role: "barbeiro", professionalId: "heitor" });
    assert.equal(canOpen(barber, "chat"), true);
  });

  test("conversas do barbeiro: só clientes com horário com ele", async () => {
    const day = addDays(nowInStudio().date, 3);
    await updateDb((db) => {
      db.reservations.push(
        { id: "r-h", userId: USERS.cliente.id, serviceId: "corte-heitor", professionalId: "heitor", date: day, time: "10:00" },
        { id: "r-j", userId: USERS.cliente2.id, serviceId: "corte-jimmy", professionalId: "jimmy", date: day, time: "10:00" },
      );
    });
    await addMessage(USERS.cliente.id, "cliente", "oi do 1");
    await addMessage(USERS.cliente2.id, "cliente", "oi do 2");
    assert.deepEqual((await getConversations(heitor)).map((c) => c.customer.id), [USERS.cliente.id]);
    // Sem escopo (admin): todos os clientes, com ou sem mensagem.
    assert.equal((await getConversations()).length, 3);
  });
});

describe("aviso do chat no celular", () => {
  const keys = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:teste@shm.test" };
  const endpointOf = (userId: string) => `https://push.example.test/sub/${userId}`;
  let sent: { userId: string; title: string; body: string; url: string; tag: string }[] = [];
  const day = addDays(nowInStudio().date, 3);

  beforeEach(async () => {
    await resetTestDb();
    Object.assign(process.env, keys);
    sent = [];
    setPushSender(async (s, p) => {
      sent.push({ userId: s.endpoint.split("/").pop()!, ...JSON.parse(p) });
      return { statusCode: 201 };
    });
    for (const u of [USERS.admin, USERS.heitor, USERS.jimmy, USERS.cliente]) {
      const { token } = await createSessionToken(u.id);
      await savePushSubscription(token, u.id, { endpoint: endpointOf(u.id), keys: { p256dh: "p", auth: "a" } });
    }
    await updateDb((db) => {
      db.reservations.push({ id: "r-h", userId: USERS.cliente.id, serviceId: "corte-heitor", professionalId: "heitor", date: day, time: "10:00" });
    });
    await waitForPush();
    sent = [];
  });
  afterEach(() => setPushSender(null));

  const who = () => sent.map((s) => s.userId).sort();

  test("cliente escreve: admin e o barbeiro dele recebem, outro barbeiro não", async () => {
    await addMessage(USERS.cliente.id, "cliente", "Posso chegar 10 min atrasado?");
    await waitForPush();
    assert.deepEqual(who(), [USERS.admin.id, USERS.heitor.id].sort());
    assert.equal(sent[0].title, "Mensagem de Cliente");
    assert.equal(sent[0].body, "Posso chegar 10 min atrasado?");
    assert.equal(sent[0].tag, `chat-${USERS.cliente.id}`);
    assert.equal(sent[0].url, `/admin/chat?cliente=${USERS.cliente.id}`);
  });

  test("barbeiro responde: só o cliente recebe", async () => {
    await addMessage(USERS.cliente.id, "admin", "Sem problema!", USERS.heitor.id);
    await waitForPush();
    assert.deepEqual(who(), [USERS.cliente.id]);
    assert.equal(sent[0].title, "Mensagem de Heitor");
    assert.equal(sent[0].url, "/mensagens");
  });

  test("mensagem do estúdio sem autor (marketing)", async () => {
    await addMessage(USERS.cliente.id, "admin", "Promoção de dezembro");
    await waitForPush();
    assert.deepEqual(who(), [USERS.cliente.id]);
    assert.equal(sent[0].title, "Studio Heitor Macks");
  });

  test("sem autor: usa o nome do estúdio das Configurações", async () => {
    await updateDb((db) => {
      db.studio = { name: "Barbearia Nova", address: [], phone: "" };
    });
    await addMessage(USERS.cliente.id, "admin", "Promoção de dezembro");
    await waitForPush();
    assert.equal(sent[0].title, "Barbearia Nova");
  });

  test("cliente desativado não recebe", async () => {
    await updateDb((db) => {
      db.users.find((u) => u.id === USERS.cliente.id)!.disabledAt = new Date().toISOString();
    });
    await addMessage(USERS.cliente.id, "admin", "oi", USERS.heitor.id);
    await waitForPush();
    assert.deepEqual(who(), []);
  });

  test("remarcar pelo cliente: só o aviso de remarcação, sem aviso de chat", async () => {
    await rescheduleForCustomer(USERS.cliente.id, "r-h", day, "11:00");
    await waitForPush();
    assert.ok(sent.length > 0);
    assert.ok(sent.every((s) => s.title === "Remarcação"));
  });
});

describe("chat do barbeiro não cresce por reserva do painel", () => {
  beforeEach(resetTestDb);
  const heitor: Scope = { all: false, professionalId: "heitor", userId: USERS.heitor.id };
  const DAY = addDays(nowInStudio().date, 5);
  // O que o chat do barbeiro usa: a lista (`listConversations`), a conversa aberta
  // (`getChatCustomer`) e a trava do envio e do "marcar lida" (`getCustomer` em `sendMessage`).
  const reach = async (id: string) => ({
    lista: (await listConversations(heitor, { tab: "todos", q: "", limit: 600 })).conversations.some((c) => c.customer.id === id),
    conversa: (await getChatCustomer(heitor, id)) !== null,
    envio: (await getCustomer(id, heitor)) !== null,
  });
  const none = { lista: false, conversa: false, envio: false };
  const all = { lista: true, conversa: true, envio: true };

  test("marcar e cancelar pelo painel não abre a conversa com o cliente", async () => {
    await addMessage(USERS.cliente2.id, "cliente", "oi");
    assert.deepEqual(await reach(USERS.cliente2.id), none);
    const id = await bookByAdmin({ customerId: USERS.cliente2.id, serviceId: "corte-heitor", date: DAY, time: "10:00" }, heitor, USERS.heitor.id);
    assert.deepEqual(await reach(USERS.cliente2.id), all);
    assert.ok(await markCancelled(id, "admin", {}, heitor));
    assert.deepEqual(await reach(USERS.cliente2.id), none);
  });

  test("cliente que marcou com ele e cancelou continua no chat", async () => {
    const [id] = await bookForCustomer(USERS.cliente2.id, [{ serviceId: "corte-heitor", date: DAY, time: "10:00" }]);
    await cancelForCustomer(USERS.cliente2.id, id);
    assert.deepEqual(await reach(USERS.cliente2.id), all);
  });
});
