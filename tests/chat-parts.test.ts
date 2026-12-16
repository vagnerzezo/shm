import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { addDays, nowInStudio } from "../app/_lib/availability";
import { scopeOf } from "../app/_lib/access";
import {
  addMessage,
  conversationsFrom,
  getConversations,
  getMessages,
  markConversationRead,
  markReadByCustomer,
  messagesFrom,
} from "../app/_lib/chat";
import { customersFrom } from "../app/_lib/customers";
import { readDb, updateDb } from "../app/_lib/db";
import { bookForCustomer } from "../app/_lib/domain/bookings";
import { toCustomer } from "../app/_lib/roles";
import { resetTestDb } from "../scripts/test-reset";
import { USERS } from "./fixtures";

// Chat lendo só o que precisa: tem que dar o mesmo resultado da conta sobre o banco inteiro.

const day = (n: number) => addDays(nowInStudio().date, n);
const same = "2026-12-01T10:00:00.000Z";

describe("chat: leituras e gravações parciais", () => {
  before(async () => {
    await resetTestDb();
    await bookForCustomer(USERS.cliente.id, [{ serviceId: "corte-heitor", date: day(3), time: "10:00" }]);
    await addMessage(USERS.cliente.id, "cliente", "Oi");
    await addMessage(USERS.cliente.id, "admin", "Olá!", USERS.admin.id);
    await addMessage(USERS.cliente.id, "admin", "Do Heitor", USERS.heitor.id);
    await addMessage(USERS.cliente2.id, "cliente", "Primeira");
    await addMessage(USERS.cliente2.id, "cliente", "Segunda");
    // Duas mensagens no mesmo instante: vale a gravada antes.
    await updateDb((db) => {
      db.messages.push(
        { id: "empate-1", customerId: USERS.cliente3.id, from: "cliente", text: "A", createdAt: same },
        { id: "empate-2", customerId: USERS.cliente3.id, from: "admin", text: "B", createdAt: same, readAt: same },
      );
    });
  });

  test("conversas: todas e do barbeiro", async () => {
    const db = await readDb();
    assert.deepEqual(await getConversations(), conversationsFrom(db, null));
    const heitor = scopeOf(toCustomer(db.users.find((u) => u.id === USERS.heitor.id)!));
    const allowed = new Set(customersFrom(db, heitor, "ficha").map((c) => c.id));
    assert.deepEqual(await getConversations(heitor), conversationsFrom(db, allowed));
    const c3 = (await getConversations()).find((c) => c.customer.id === USERS.cliente3.id)!;
    assert.equal(c3.lastMessage?.id, "empate-1");
  });

  test("mensagens de um cliente, com o nome de quem escreveu", async () => {
    const db = await readDb();
    for (const id of [USERS.cliente.id, USERS.cliente2.id, USERS.cliente3.id, "ninguem"]) {
      assert.deepEqual(await getMessages(id), messagesFrom(db, id), id);
    }
    assert.deepEqual(
      (await getMessages(USERS.cliente.id)).map((m) => m.authorName ?? null),
      [null, USERS.admin.name.split(" ")[0], USERS.heitor.name.split(" ")[0]],
    );
  });

  test("marcar como lida só mexe na conversa e no lado certo", async () => {
    assert.equal(await markConversationRead(USERS.cliente2.id), 2);
    assert.equal(await markConversationRead(USERS.cliente2.id), 0);
    assert.equal(await markReadByCustomer(USERS.cliente.id), 2);
    const db = await readDb();
    const unread = db.messages.filter((m) => !m.readAt).map((m) => m.text);
    assert.deepEqual(unread.sort(), ["A", "Oi"]);
  });

  test("cliente que não existe: nada gravado", async () => {
    assert.equal(await addMessage("ninguem", "cliente", "x"), null);
  });

  test("mensagens ao mesmo tempo gravam todas", async () => {
    const before = (await readDb()).messages.length;
    await Promise.all(Array.from({ length: 10 }, (_, i) => addMessage(USERS.cliente.id, "cliente", `m${i}`)));
    assert.equal((await readDb()).messages.length, before + 10);
  });
});
