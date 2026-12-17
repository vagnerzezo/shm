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
import { customersFrom, getCustomer, getCustomerPicklist, getCustomers, getScopedCustomerIds } from "../app/_lib/customers";
import { roleOf } from "../app/_lib/roles";
import { getTeam } from "../app/_lib/domain/team";
import { updateDb } from "../app/_lib/db";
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
    // Remarcação: a reserva que está sendo trocada não bloqueia os vizinhos.
    const moving = db.reservations.find((r) => r.date >= from && !isCancelled(r))!.id;
    assert.deepEqual(
      await getBookingBusy(USERS.cliente.id, moving),
      busyFrom(db.reservations, services, { ownerId: USERS.cliente.id, ignoreId: moving, from }),
    );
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

  test("clientes: lista, ficha, um cliente, ids do barbeiro e a lista de escolha", async () => {
    // Um cliente cadastrado pelo Heitor, sem reserva, e uma reserva antiga sem profissional gravado.
    await updateDb((db) => {
      db.users.find((u) => u.id === USERS.cliente3.id)!.createdBy = USERS.heitor.id;
      db.reservations.push({ id: "antiga", userId: USERS.cliente2.id, serviceId: "corte-jimmy", date: day(-90), time: "10:00" });
    });
    const db = await readDb();
    const scopes = [undefined, { all: true } as const, scopeOf(await me(USERS.heitor.id)), scopeOf(await me(USERS.jimmy.id))];
    for (const scope of scopes) {
      for (const mode of ["lista", "ficha"] as const) {
        assert.deepEqual(await getCustomers(scope, mode), customersFrom(db, scope, mode), `${JSON.stringify(scope)} ${mode}`);
      }
      const ficha = customersFrom(db, scope, "ficha");
      for (const id of [USERS.cliente.id, USERS.cliente2.id, USERS.cliente3.id, USERS.heitor.id, "ninguem"]) {
        assert.deepEqual(await getCustomer(id, scope), ficha.find((c) => c.id === id) ?? null, `${id} ${JSON.stringify(scope)}`);
      }
      const ids = await getScopedCustomerIds(scope);
      assert.deepEqual(ids && [...ids].sort(), scope && !scope.all ? ficha.map((c) => c.id).sort() : null);
    }
    const active = db.users.filter((u) => roleOf(u) === "cliente" && !u.disabledAt);
    assert.deepEqual(await getCustomerPicklist(), active.map((u) => ({ id: u.id, name: u.name, phone: u.phone })));
    assert.deepEqual(
      await getCustomerPicklist(true),
      active.map((u) => ({ id: u.id, name: u.name, phone: u.phone, email: u.email })),
    );
    assert.ok((await getTeam()).length >= 3);
  });
});
