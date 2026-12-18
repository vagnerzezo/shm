import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { addDays, nowInStudio } from "../app/_lib/availability";
import { sql } from "drizzle-orm";
import { orm, readDb, updateDb } from "../app/_lib/db";
import {
  bookByAdmin,
  bookForCustomer,
  cancelForCustomer,
  rescheduleByAdmin,
  rescheduleForCustomer,
} from "../app/_lib/domain/bookings";
import type { Scope } from "../app/_lib/access";
import { DomainError } from "../app/_lib/errors";
import { getCustomer, getScopedCustomerIds } from "../app/_lib/customers";
import { markCancelled } from "../app/_lib/reservations";
import { resetTestDb } from "../scripts/test-reset";
import { USERS } from "./fixtures";

const rejectsWith = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const DAY = addDays(nowInStudio().date, 10);
const OTHER_DAY = addDays(nowInStudio().date, 11);
const { cliente, cliente2, cliente3 } = USERS;
const active = async () => (await readDb()).reservations.filter((r) => !r.cancelledAt);
const item = (serviceId: string, time: string, date = DAY) => ({ serviceId, date, time });

describe("marcação", () => {
  beforeEach(resetTestDb);

  test("marca e grava o profissional e o preço", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")], "  chegar cedo ");
    const r = (await readDb()).reservations.find((r) => r.id === id)!;
    assert.deepEqual(
      { userId: r.userId, professionalId: r.professionalId, priceCents: r.priceCents, note: r.note, date: r.date, time: r.time },
      { userId: cliente.id, professionalId: "heitor", priceCents: 7000, note: "chegar cedo", date: DAY, time: "10:00" },
    );
  });

  test("corrida: dois clientes no mesmo horário do mesmo profissional, só um consegue", async () => {
    const results = await Promise.allSettled([
      bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]),
      bookForCustomer(cliente2.id, [item("corte-heitor", "10:00")]),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    assert.ok(rejectsWith("slot_unavailable")(lost.reason));
    assert.equal((await active()).length, 1);
  });

  test("corrida: 10 pedidos ao mesmo tempo no mesmo horário, só um grava", async () => {
    const who = [cliente, cliente2, cliente3];
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => bookForCustomer(who[i % 3].id, [item("corte-heitor", "10:00")])),
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    for (const r of results) if (r.status === "rejected") assert.ok(rejectsWith("slot_unavailable")(r.reason));
    assert.equal((await active()).length, 1);
  });

  test("corrida: remarcar e marcar no mesmo horário, só um fica com ele", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    const results = await Promise.allSettled([
      rescheduleForCustomer(cliente.id, id, DAY, "11:00"),
      bookForCustomer(cliente2.id, [item("corte-heitor", "11:00")]),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.deepEqual((await active()).filter((r) => r.time === "11:00").length, 1);
  });

  test("10 pedidos ao mesmo tempo em dias diferentes gravam todos", async () => {
    const who = [cliente, cliente2, cliente3];
    await Promise.all(
      Array.from({ length: 10 }, (_, i) => bookForCustomer(who[i % 3].id, [item("corte-heitor", "10:00", addDays(DAY, i))])),
    );
    assert.equal((await active()).length, 10);
  });

  test("marcação de outro dia não espera a trava deste dia", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = orm.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`agenda|${DAY}`}))`);
      locked();
      await held;
    });
    await isLocked;
    let sameDayDone = false;
    const sameDay = bookForCustomer(cliente2.id, [item("corte-heitor", "11:00")]).then(() => (sameDayDone = true));
    const other = bookForCustomer(cliente.id, [item("corte-heitor", "10:00", OTHER_DAY)]);
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("esperou a trava de outro dia")), 15_000));
    try {
      await Promise.race([other, timeout]);
      // A do mesmo dia continua esperando a trava.
      assert.equal(sameDayDone, false);
    } finally {
      release();
      await holder;
    }
    await sameDay;
    assert.equal((await active()).length, 2);
  });

  test("serviço sem profissional fixo: dois ao mesmo tempo vão para profissionais diferentes, o terceiro não cabe", async () => {
    await Promise.all([
      bookForCustomer(cliente.id, [item("barba-pigmentacao", "10:00")]),
      bookForCustomer(cliente2.id, [item("barba-pigmentacao", "10:00")]),
    ]);
    const pros = (await active()).map((r) => r.professionalId).sort();
    assert.deepEqual(pros, ["heitor", "jimmy"]);
    await assert.rejects(bookForCustomer(cliente3.id, [item("barba-pigmentacao", "10:00")]), rejectsWith("slot_unavailable"));
  });

  test("vários itens: tudo ou nada", async () => {
    await bookForCustomer(cliente2.id, [item("corte-heitor", "14:00")]);
    await assert.rejects(
      bookForCustomer(cliente.id, [item("corte-jimmy", "10:00"), item("corte-heitor", "14:00")]),
      rejectsWith("slot_unavailable"),
    );
    assert.equal((await active()).filter((r) => r.userId === cliente.id).length, 0);
  });

  for (const [name, items] of [
    ["lista vazia", []],
    ["11 itens", Array.from({ length: 11 }, (_, i) => item("corte-jimmy", "09:00", addDays(DAY, i)))],
    ["item repetido", [item("corte-heitor", "10:00"), item("corte-heitor", "10:00")]],
    ["dois itens do mesmo cliente que se sobrepõem", [item("corte-heitor", "10:00"), item("corte-jimmy", "10:30")]],
    ["dia que não existe", [item("corte-heitor", "10:00", "2026-02-31")]],
    ["hora inválida", [item("corte-heitor", "25:00")]],
    ["hora fora da grade", [item("corte-heitor", "10:10")]],
    ["serviço inexistente", [item("nao-existe", "10:00")]],
    ["item sem campos", [{} as never]],
  ] as const) {
    test(`recusa ${name} sem gravar nada`, async () => {
      await assert.rejects(bookForCustomer(cliente.id, [...items]), (e) => e instanceof DomainError);
      assert.equal((await active()).length, 0);
    });
  }

  for (const [name, items] of [
    ["dois itens que se sobrepõem", [item("corte-heitor", "10:00"), item("corte-jimmy", "10:30")]],
    ["mesmo horário em serviços diferentes", [item("corte-heitor", "10:00"), item("corte-jimmy", "10:00")]],
    ["sobreposição fora de ordem", [item("corte-jimmy", "11:00"), item("corte-barba-heitor", "10:00")]],
  ] as const) {
    // Problema da própria lista, não de horário ocupado: 400 apontando `items`, não 409.
    test(`${name} é erro de validação em items`, async () => {
      await assert.rejects(bookForCustomer(cliente.id, [...items]), (e) =>
        e instanceof DomainError && e.code === "validation" && Boolean(e.fields?.items),
      );
      assert.equal((await active()).length, 0);
    });
  }

  test("itens em sequência, sem sobrepor, passam", async () => {
    const ids = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00"), item("corte-jimmy", "11:00")]);
    assert.equal(ids.length, 2);
  });

  test("dia inválido e hora inválida são erro de validação", async () => {
    await assert.rejects(bookForCustomer(cliente.id, [item("corte-heitor", "10:00", "2026-02-31")]), rejectsWith("validation"));
    await assert.rejects(bookForCustomer(cliente.id, [item("corte-heitor", "25:00")]), rejectsWith("validation"));
    await assert.rejects(bookForCustomer(cliente.id, []), rejectsWith("validation"));
  });

  test("remarcar troca dia e hora e devolve como era", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    const { before, serviceName } = await rescheduleForCustomer(cliente.id, id, OTHER_DAY, "15:00");
    assert.equal(before.time, "10:00");
    assert.equal(serviceName, "Corte com Heitor");
    const r = (await readDb()).reservations.find((r) => r.id === id)!;
    assert.deepEqual([r.date, r.time, r.professionalId], [OTHER_DAY, "15:00", "heitor"]);
  });

  test("remarcar grava o aviso no chat junto", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    await rescheduleForCustomer(cliente.id, id, OTHER_DAY, "15:00");
    const msgs = (await readDb()).messages.filter((m) => m.customerId === cliente.id);
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].from, "cliente");
    assert.match(msgs[0].text, /^Remarquei Corte com Heitor: .* às 10:00 para .* às 15:00\.$/);
  });

  test("remarcar recusado não grava aviso no chat", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    await assert.rejects(rescheduleForCustomer(cliente.id, id, DAY, "10:00"), rejectsWith("validation"));
    assert.equal((await readDb()).messages.filter((m) => m.customerId === cliente.id).length, 0);
  });

  test("observação acima de 300 caracteres é recusada, sem cortar", async () => {
    const long = "a".repeat(301);
    await assert.rejects(bookForCustomer(cliente.id, [item("corte-heitor", "10:00")], long), (e) => rejectsWith("validation")(e) && Boolean((e as DomainError).fields?.note));
    await assert.rejects(bookByAdmin({ customerId: cliente.id, serviceId: "corte-heitor", date: DAY, time: "10:00", note: long }), rejectsWith("validation"));
    assert.equal((await active()).length, 0);
  });

  test("quebra de linha do formulário (\\r\\n) conta como 1 caractere na observação", async () => {
    const note = `${"a".repeat(149)}\r\n${"b".repeat(150)}`;
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")], note);
    assert.equal((await readDb()).reservations.find((r) => r.id === id)!.note, `${"a".repeat(149)}\n${"b".repeat(150)}`);
  });

  test("remarcar para horário ocupado é recusado", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    await bookForCustomer(cliente2.id, [item("corte-heitor", "15:00")]);
    await assert.rejects(rescheduleForCustomer(cliente.id, id, DAY, "15:00"), rejectsWith("slot_unavailable"));
  });

  test("remarcar para o mesmo horário é erro de validação", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    await assert.rejects(rescheduleForCustomer(cliente.id, id, DAY, "10:00"), rejectsWith("validation"));
  });

  test("remarcar ou cancelar a reserva de outro cliente dá not_found", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    await assert.rejects(rescheduleForCustomer(cliente2.id, id, OTHER_DAY, "15:00"), rejectsWith("not_found"));
    await assert.rejects(cancelForCustomer(cliente2.id, id), rejectsWith("not_found"));
    await assert.rejects(cancelForCustomer(cliente.id, "nao-existe"), rejectsWith("not_found"));
  });

  test("cancelar marca como cancelada, libera o horário e não repete", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    const before = await cancelForCustomer(cliente.id, id);
    assert.equal(before.cancelledAt, undefined);
    const r = (await readDb()).reservations.find((r) => r.id === id)!;
    assert.equal(r.cancelledBy, "cliente");
    assert.ok(r.cancelledAt);
    await assert.rejects(cancelForCustomer(cliente.id, id), rejectsWith("not_found"));
    await bookForCustomer(cliente2.id, [item("corte-heitor", "10:00")]);
  });

  test("cancelar ou remarcar reserva que já passou é erro de validação", async () => {
    await updateDb((db) => {
      db.reservations.push({ id: "passada", userId: cliente.id, serviceId: "corte-heitor", date: "2026-01-05", time: "10:00" });
    });
    await assert.rejects(cancelForCustomer(cliente.id, "passada"), rejectsWith("validation"));
    await assert.rejects(rescheduleForCustomer(cliente.id, "passada", DAY, "10:00"), rejectsWith("validation"));
  });

  test("admin marca para o cliente, inclusive em data passada", async () => {
    const id = await bookByAdmin({ customerId: cliente.id, serviceId: "corte-heitor", date: "2026-01-06", time: "10:00", note: "ligou" });
    const r = (await readDb()).reservations.find((r) => r.id === id)!;
    assert.deepEqual([r.createdBy, r.professionalId, r.note, r.priceCents], ["admin", "heitor", "ligou", 7000]);
  });

  test("admin não marca em cima de outro horário do mesmo profissional", async () => {
    await bookForCustomer(cliente2.id, [item("corte-heitor", "10:00")]);
    await assert.rejects(
      bookByAdmin({ customerId: cliente.id, serviceId: "barba-heitor", date: DAY, time: "10:30" }),
      rejectsWith("slot_unavailable"),
    );
  });

  test("admin não marca para cliente inexistente nem em serviço inativo", async () => {
    await assert.rejects(bookByAdmin({ customerId: "x", serviceId: "corte-heitor", date: DAY, time: "10:00" }), rejectsWith("validation"));
    await updateDb((db) => {
      db.services!.find((s) => s.id === "corte-jimmy")!.active = false;
    });
    await assert.rejects(bookByAdmin({ customerId: cliente.id, serviceId: "corte-jimmy", date: DAY, time: "10:00" }), rejectsWith("validation"));
  });

  test("admin remarca; horário ocupado do mesmo profissional é recusado", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    await bookForCustomer(cliente2.id, [item("corte-heitor", "15:00")]);
    await assert.rejects(rescheduleByAdmin(id, DAY, "15:00"), rejectsWith("slot_unavailable"));
    const before = await rescheduleByAdmin(id, DAY, "16:00");
    assert.equal(before.time, "10:00");
    assert.equal((await readDb()).reservations.find((r) => r.id === id)!.time, "16:00");
  });

  test("corrida do admin: duas marcações no mesmo horário, só uma entra", async () => {
    const results = await Promise.allSettled([
      bookByAdmin({ customerId: cliente.id, serviceId: "corte-heitor", date: DAY, time: "11:00" }),
      bookByAdmin({ customerId: cliente2.id, serviceId: "corte-heitor", date: DAY, time: "11:00" }),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await active()).length, 1);
  });
});

describe("reservas do painel com escopo de barbeiro", () => {
  beforeEach(resetTestDb);
  const heitor: Scope = { all: false, professionalId: "heitor", userId: USERS.heitor.id };
  const byAdmin = (serviceId: string, time: string) => ({ customerId: cliente.id, serviceId, date: DAY, time });

  test("barbeiro não marca serviço fixo de outro profissional", async () => {
    await assert.rejects(bookByAdmin(byAdmin("corte-jimmy", "10:00"), heitor), (e) => rejectsWith("validation")(e) && Boolean((e as DomainError).fields?.serviceId));
    assert.equal((await active()).length, 0);
  });

  test("serviço sem profissional fixo marcado pelo barbeiro fica com ele", async () => {
    // Heitor com mais atendimentos no dia: sem escopo, o sistema escolheria o Jimmy.
    await bookForCustomer(cliente2.id, [item("corte-heitor", "15:00")]);
    const id = await bookByAdmin(byAdmin("barba-pigmentacao", "10:00"), heitor);
    assert.equal((await readDb()).reservations.find((r) => r.id === id)!.professionalId, "heitor");
  });

  test("serviço sem fixo com ele ocupado é recusado, mesmo com outro livre", async () => {
    await bookForCustomer(cliente2.id, [item("corte-heitor", "10:00")]);
    await assert.rejects(bookByAdmin(byAdmin("barba-pigmentacao", "10:00"), heitor), rejectsWith("slot_unavailable"));
  });

  test("barbeiro não remarca nem cancela reserva de colega", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-jimmy", "10:00")]);
    await assert.rejects(rescheduleByAdmin(id, OTHER_DAY, "15:00", heitor), rejectsWith("not_found"));
    assert.equal(await markCancelled(id, "admin", {}, heitor), null);
    const r = (await readDb()).reservations.find((r) => r.id === id)!;
    assert.deepEqual([r.date, r.time, r.cancelledAt], [DAY, "10:00", undefined]);
  });

  test("barbeiro remarca e cancela as dele", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    await rescheduleByAdmin(id, OTHER_DAY, "15:00", heitor);
    assert.ok(await markCancelled(id, "admin", {}, heitor));
  });
});

describe("ficha do barbeiro não cresce por reserva do painel", () => {
  beforeEach(resetTestDb);
  const heitor: Scope = { all: false, professionalId: "heitor", userId: USERS.heitor.id };
  const PAST = addDays(nowInStudio().date, -3);
  const inFicha = async (id: string) => ((await getScopedCustomerIds(heitor)) ?? new Set()).has(id) && (await getCustomer(id, heitor)) !== null;

  test("barbeiro não marca em data passada para cliente fora da ficha", async () => {
    await assert.rejects(
      bookByAdmin({ customerId: cliente.id, serviceId: "corte-heitor", date: PAST, time: "10:00" }, heitor, USERS.heitor.id),
      (e) => rejectsWith("validation")(e) && Boolean((e as DomainError).fields?.date),
    );
    assert.equal((await readDb()).reservations.length, 0);
    assert.equal(await inFicha(cliente.id), false);
  });

  test("barbeiro registra atendimento passado de cliente da ficha", async () => {
    await bookByAdmin({ customerId: cliente.id, serviceId: "corte-heitor", date: addDays(PAST, -7), time: "10:00" });
    await bookByAdmin({ customerId: cliente.id, serviceId: "corte-heitor", date: PAST, time: "10:00" }, heitor, USERS.heitor.id);
    assert.equal((await active()).length, 2);
  });

  test("reserva marcada pelo painel e cancelada não põe o cliente na ficha", async () => {
    const id = await bookByAdmin({ customerId: cliente.id, serviceId: "corte-heitor", date: DAY, time: "10:00" }, heitor, USERS.heitor.id);
    assert.equal(await inFicha(cliente.id), true);
    assert.ok(await markCancelled(id, "admin", {}, heitor));
    assert.equal(await inFicha(cliente.id), false);
  });

  test("reserva do próprio cliente, mesmo cancelada, mantém o cliente na ficha", async () => {
    const [id] = await bookForCustomer(cliente.id, [item("corte-heitor", "10:00")]);
    await cancelForCustomer(cliente.id, id);
    assert.equal(await inFicha(cliente.id), true);
  });
});
