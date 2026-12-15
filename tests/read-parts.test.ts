import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { addDays, nowInStudio } from "../app/_lib/availability";
import { catalogOf, getCatalog } from "../app/_lib/catalog";
import { addMessage, getCustomerUnreadCount, getUnreadCount } from "../app/_lib/chat";
import { readDb } from "../app/_lib/db";
import { bookByAdmin, bookForCustomer, cancelForCustomer } from "../app/_lib/domain/bookings";
import { getBell, readPanelDb } from "../app/_lib/notifications";
import { agendaFrom, busyFrom, getAgenda, getBookingBusy, getReservations, isCancelled } from "../app/_lib/reservations";
import { toCustomer } from "../app/_lib/roles";
import { getAvailabilityRules, rulesOf } from "../app/_lib/schedule";
import { getStudio, studioOf } from "../app/_lib/studio";
import { scopeOf } from "../app/_lib/access";
import { resetTestDb } from "../scripts/test-reset";
import { USERS } from "./fixtures";

// As leituras parciais (só o que a tela precisa) têm que dar o mesmo
// resultado que as mesmas contas feitas sobre o banco inteiro.

const day = (n: number) => addDays(nowInStudio().date, n);
const me = async (id: string) => toCustomer((await readDb()).users.find((u) => u.id === id)!);

describe("leituras parciais do banco", () => {
  before(async () => {
    await resetTestDb();
    // Reservas no passado, nesta semana, no futuro próximo e longe; uma cancelada.
    await bookByAdmin({ customerId: USERS.cliente.id, serviceId: "corte-heitor", date: day(-40), time: "10:00" });
    await bookByAdmin({ customerId: USERS.cliente2.id, serviceId: "barba-pigmentacao", date: day(-1), time: "11:00" });
    await bookForCustomer(USERS.cliente.id, [{ serviceId: "corte-jimmy", date: day(3), time: "10:00" }]);
    const [cancelled] = await bookForCustomer(USERS.cliente2.id, [{ serviceId: "corte-heitor", date: day(5), time: "15:00" }]);
    await cancelForCustomer(USERS.cliente2.id, cancelled);
    await addMessage(USERS.cliente.id, "cliente", "Oi, tudo bem?");
    await addMessage(USERS.cliente.id, "admin", "Tudo!", USERS.admin.id);
  });

  test("agenda de um período, com e sem canceladas, com e sem escopo", async () => {
    const db = await readDb();
    const heitor = scopeOf(await me(USERS.heitor.id));
    const cases = [
      [day(-1), day(7), {}],
      [day(-60), day(60), { includeCancelled: true }],
      [undefined, undefined, { includeCancelled: true }],
      [day(0), day(10), { scope: heitor }],
      [undefined, undefined, { includeCancelled: true, scope: heitor }],
    ] as const;
    for (const [from, to, options] of cases) {
      assert.deepEqual(await getAgenda(from, to, options), agendaFrom(db, from, to, options), `${from}..${to}`);
    }
    assert.ok((await getAgenda(undefined, undefined, { includeCancelled: true })).some(isCancelled));
  });

  test("horários ocupados, reservas do cliente, catálogo, regras e estúdio", async () => {
    const db = await readDb();
    const { services } = catalogOf(db);
    const from = nowInStudio().date;
    assert.deepEqual(await getBookingBusy(USERS.cliente.id), busyFrom(db.reservations, services, { ownerId: USERS.cliente.id, from }));
    assert.deepEqual(await getBookingBusy(), busyFrom(db.reservations, services, { from }));
    const mine = await getReservations(USERS.cliente.id);
    assert.deepEqual(
      mine.map((r) => r.id).sort(),
      db.reservations.filter((r) => r.userId === USERS.cliente.id && !isCancelled(r)).map((r) => r.id).sort(),
    );
    const { nameOf: partialName, ...partial } = await getCatalog();
    const { nameOf: fullName, ...full } = catalogOf(db);
    assert.deepEqual(partial, full);
    assert.equal(partialName("heitor"), fullName("heitor"));
    assert.deepEqual(await getAvailabilityRules(), rulesOf(db));
    assert.deepEqual(await getStudio(), studioOf(db));
  });

  test("sino e contadores do chat da moldura", async () => {
    const db = await readDb();
    for (const id of [USERS.admin.id, USERS.heitor.id, USERS.jimmy.id]) {
      const user = await me(id);
      const panel = await readPanelDb(user);
      assert.deepEqual(await getBell(user, panel), await getBell(user, db), id);
      assert.equal(await getUnreadCount(scopeOf(user), panel), await getUnreadCount(scopeOf(user), db), id);
    }
    assert.equal(await getCustomerUnreadCount(USERS.cliente.id), 1);
    assert.equal(await getCustomerUnreadCount(USERS.cliente2.id), 0);
  });
});
