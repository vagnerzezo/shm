import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { getCustomers } from "../app/_lib/customers";
import { catalogOf } from "../app/_lib/catalog";
import { readDb, updateDb, type StoredReservation } from "../app/_lib/db";
import { authenticate } from "../app/_lib/domain/account";
import { addDays, nowInStudio } from "../app/_lib/availability";
import {
  createBarberAccess,
  getBarberAgenda,
  setAttendanceFor,
  linkAdminToProfessional,
  removeBarberAccess,
  removeProfessional,
  saveProfessional,
  setBarberPassword,
  setStaffEmail,
} from "../app/_lib/domain/barber";
import { bookForCustomer } from "../app/_lib/domain/bookings";
import { homeOf, roleOf, toCustomer } from "../app/_lib/roles";
import { createSessionToken, findSessionUser } from "../app/_lib/sessions";
import { resetTestDb } from "../scripts/test-reset";
import { rejectsWith, USERS } from "./fixtures";

const userById = async (id: string) => (await readDb()).users.find((u) => u.id === id);
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const NEW = { professionalId: "heitor", name: "Heitor Novo", email: "heitor.novo@shm.test", password: "senha-provisoria" };

describe("perfil barbeiro", () => {
  beforeEach(resetTestDb);

  test("test:reset deixa Heitor e Jimmy como barbeiros e o admin sem profissional", async () => {
    const heitor = await userById(USERS.heitor.id);
    const admin = await userById(USERS.admin.id);
    assert.equal(roleOf(heitor!), "barbeiro");
    assert.equal(heitor!.professionalId, "heitor");
    assert.equal((await userById(USERS.jimmy.id))!.professionalId, "jimmy");
    assert.equal(roleOf(admin!), "admin");
    assert.equal(admin!.professionalId, undefined);
  });

  test("roleOf e homeOf", () => {
    assert.equal(roleOf({ email: "a@b.c", role: "barbeiro" }), "barbeiro");
    assert.equal(roleOf({ email: "a@b.c" }), "cliente");
    assert.equal(roleOf({ email: "a@b.c", role: "admin" }), "admin");
    assert.equal(homeOf({ email: "a@b.c", role: "barbeiro" }), "/barbeiro");
    assert.equal(homeOf({ email: "a@b.c" }), "/reservas");
  });

  test("sessão do barbeiro traz o profissional", async () => {
    const { token } = await createSessionToken(USERS.heitor.id);
    const me = await findSessionUser(token);
    assert.equal(me?.role, "barbeiro");
    assert.equal(me?.professionalId, "heitor");
  });

  test("criar acesso para profissional inexistente é recusado", async () => {
    await assert.rejects(createBarberAccess({ ...NEW, professionalId: "ninguem" }), rejectsWith("validation"));
  });

  test("e-mail repetido é recusado", async () => {
    await assert.rejects(createBarberAccess({ ...NEW, email: USERS.cliente.email.toUpperCase() }), rejectsWith("email_taken"));
  });

  test("senha fora de 8–100 é recusada", async () => {
    await assert.rejects(createBarberAccess({ ...NEW, password: "1234567" }), rejectsWith("validation", "password"));
  });

  test("conta criada é barbeiro do profissional, entra com a senha e tem telefone vazio", async () => {
    const id = await createBarberAccess(NEW);
    const user = await userById(id);
    assert.equal(roleOf(user!), "barbeiro");
    assert.equal(user!.professionalId, "heitor");
    assert.equal(user!.phone, "");
    assert.equal(toCustomer(user!).professionalId, "heitor");
    assert.equal((await authenticate(NEW.email, NEW.password)).id, id);
  });

  test("barbeiro não aparece na lista de clientes", async () => {
    const ids = (await getCustomers()).map((c) => c.id);
    assert.ok(ids.includes(USERS.cliente.id));
    assert.ok(!ids.includes(USERS.heitor.id));
    assert.ok(!ids.includes(USERS.admin.id));
  });

  test("barbeiro não marca horário como cliente", async () => {
    await assert.rejects(
      bookForCustomer(USERS.heitor.id, [{ serviceId: "corte-jimmy", date: day(7), time: "10:00" }]),
      rejectsWith("forbidden"),
    );
  });

  test("renomear troca só o nome: o código fica e a conta, os serviços e as reservas continuam ligados", async () => {
    await saveProfessional({ id: "jimmy", name: "Jimmy Silva", color: "violet" });
    const db = await readDb();
    assert.equal(db.professionals!.find((p) => p.id === "jimmy")?.name, "Jimmy Silva");
    assert.equal((await userById(USERS.jimmy.id))!.professionalId, "jimmy");
    assert.equal(db.services!.find((s) => s.id === "corte-jimmy")?.professionalId, "jimmy");
    const { services, nameOf } = catalogOf(db);
    assert.equal(services.find((s) => s.id === "corte-jimmy")?.professionalName, "Jimmy Silva");
    assert.equal(nameOf("jimmy"), "Jimmy Silva");
  });

  test("profissional novo ganha código do nome, sem repetir um já usado", async () => {
    const id = await saveProfessional({ name: "João Paulo", color: "rose" });
    assert.equal(id, "joao-paulo");
    await removeProfessional(id);
    // Mesmo nome de quem foi removido: outro código, para o histórico do antigo não passar para o novo.
    const again = await saveProfessional({ name: "João Paulo", color: "rose" });
    assert.equal(again, "joao-paulo-2");
  });

  test("nome repetido entre os que atendem é recusado", async () => {
    await assert.rejects(saveProfessional({ name: "heitor", color: "rose" }), rejectsWith("validation", "name"));
  });

  test("profissional com conta ligada não é removido", async () => {
    const id = await saveProfessional({ name: "Novato", color: "rose" });
    await createBarberAccess({ ...NEW, professionalId: id });
    await assert.rejects(removeProfessional(id), rejectsWith("validation"));
    assert.ok(catalogOf(await readDb()).professionals.some((p) => p.id === id));
  });

  test("profissional ligado a um admin (\"Sou eu\") não é removido", async () => {
    const id = await saveProfessional({ name: "Novato", color: "rose" });
    await linkAdminToProfessional(USERS.admin.id, id);
    await assert.rejects(removeProfessional(id), rejectsWith("validation"));
    assert.ok(catalogOf(await readDb()).professionals.some((p) => p.id === id));
  });

  test("profissional sem conta, serviços nem horários é removido, mas o nome continua no histórico", async () => {
    const id = await saveProfessional({ name: "Novato", color: "rose" });
    await removeProfessional(id);
    const db = await readDb();
    assert.ok(!catalogOf(db).professionals.some((p) => p.id === id));
    assert.ok(db.professionals!.find((p) => p.id === id)?.removedAt);
    assert.equal(catalogOf(db).nameOf(id), "Novato");
    await assert.rejects(removeProfessional(id), rejectsWith("not_found"));
  });

  test("remover acesso apaga a conta e as sessões", async () => {
    const { token } = await createSessionToken(USERS.heitor.id);
    await removeBarberAccess(USERS.heitor.id);
    assert.equal(await userById(USERS.heitor.id), undefined);
    assert.equal(await findSessionUser(token), null);
  });

  test("admin define nova senha do barbeiro e encerra as sessões dele", async () => {
    const { token } = await createSessionToken(USERS.heitor.id);
    await setBarberPassword(USERS.heitor.id, "nova-senha-barbeiro");
    assert.equal(await findSessionUser(token), null);
    assert.equal((await authenticate(USERS.heitor.email, "nova-senha-barbeiro")).id, USERS.heitor.id);
  });

  test("nova senha curta ou para conta que não é de barbeiro é recusada", async () => {
    await assert.rejects(setBarberPassword(USERS.heitor.id, "curta"), rejectsWith("validation", "password"));
    await assert.rejects(setBarberPassword(USERS.cliente.id, "nova-senha-boa"), rejectsWith("forbidden"));
    await assert.rejects(setBarberPassword(USERS.admin.id, "nova-senha-boa"), rejectsWith("forbidden"));
  });

  test("remover acesso de conta de cliente é recusado", async () => {
    await assert.rejects(removeBarberAccess(USERS.cliente.id), rejectsWith("forbidden"));
    assert.ok(await userById(USERS.cliente.id));
  });

  test("admin ligado a um profissional continua admin; desligar limpa o campo", async () => {
    await linkAdminToProfessional(USERS.admin.id, "heitor");
    const linked = await userById(USERS.admin.id);
    assert.equal(roleOf(linked!), "admin");
    assert.equal(linked!.professionalId, "heitor");
    await linkAdminToProfessional(USERS.admin.id, null);
    assert.equal((await userById(USERS.admin.id))!.professionalId, undefined);
  });

  test("ligar admin a profissional inexistente ou ligar um cliente é recusado", async () => {
    await assert.rejects(linkAdminToProfessional(USERS.admin.id, "ninguem"), rejectsWith("validation"));
    await assert.rejects(linkAdminToProfessional(USERS.cliente.id, "heitor"), rejectsWith("forbidden"));
  });
});


describe("agenda do barbeiro e comparecimento", () => {
  const today = nowInStudio().date;
  const yesterday = addDays(today, -1);
  const tomorrow = addDays(today, 1);
  const r = (id: string, userId: string, serviceId: string, date: string, extra: Partial<StoredReservation> = {}) =>
    ({ id, userId, serviceId, date, time: "10:00", ...extra }) as StoredReservation;
  const heitor = { role: "barbeiro" as const, professionalId: "heitor" };
  const attendanceOf = async (id: string) => (await readDb()).reservations.find((x) => x.id === id)?.attendance;

  beforeEach(async () => {
    await resetTestDb();
    await updateDb((db) => {
      db.reservations.push(
        r("h-passada", USERS.cliente.id, "corte-heitor", yesterday, { professionalId: "heitor" }),
        r("j-passada", USERS.cliente2.id, "corte-jimmy", yesterday, { professionalId: "jimmy" }),
        // Serviço sem profissional fixo, atribuído ao Heitor.
        r("livre-heitor", USERS.cliente3.id, "barba-pigmentacao", yesterday, { time: "14:00", professionalId: "heitor" }),
        r("h-cancelada", USERS.cliente2.id, "corte-heitor", yesterday, {
          time: "16:00",
          professionalId: "heitor",
          cancelledAt: new Date().toISOString(),
          cancelledBy: "cliente",
        }),
        r("h-futura", USERS.cliente.id, "corte-heitor", tomorrow, { professionalId: "heitor" }),
        // Reserva antiga sem `professional`: vale o do serviço.
        r("h-antiga", USERS.cliente3.id, "corte-heitor", yesterday, { time: "11:00" }),
      );
    });
  });

  test("agenda do Heitor traz só as dele, sem canceladas, em ordem", async () => {
    const ids = (await getBarberAgenda("heitor", yesterday, tomorrow)).map((x) => x.id);
    assert.deepEqual(ids, ["h-passada", "h-antiga", "livre-heitor", "h-futura"]);
  });

  test("agenda respeita o intervalo", async () => {
    const ids = (await getBarberAgenda("heitor", tomorrow, tomorrow)).map((x) => x.id);
    assert.deepEqual(ids, ["h-futura"]);
  });

  test("barbeiro marca falta e desfaz na própria reserva", async () => {
    await setAttendanceFor(heitor, "h-passada", "faltou");
    assert.equal(await attendanceOf("h-passada"), "faltou");
    await setAttendanceFor(heitor, "h-passada", null);
    assert.equal(await attendanceOf("h-passada"), undefined);
  });

  test("barbeiro marcando reserva do colega recebe not_found", async () => {
    await assert.rejects(setAttendanceFor(heitor, "j-passada", "faltou"), rejectsWith("not_found"));
    assert.equal(await attendanceOf("j-passada"), undefined);
  });

  test("reserva inexistente: not_found", async () => {
    await assert.rejects(setAttendanceFor(heitor, "nao-existe", "faltou"), rejectsWith("not_found"));
  });

  test("reserva futura ou cancelada: validation", async () => {
    await assert.rejects(setAttendanceFor(heitor, "h-futura", "compareceu"), rejectsWith("validation"));
    await assert.rejects(setAttendanceFor(heitor, "h-cancelada", "faltou"), rejectsWith("validation"));
  });

  test("valor inválido: validation", async () => {
    await assert.rejects(setAttendanceFor(heitor, "h-passada", "talvez" as never), rejectsWith("validation", "attendance"));
  });

  test("admin marca qualquer uma", async () => {
    await setAttendanceFor({ role: "admin" }, "j-passada", "compareceu");
    assert.equal(await attendanceOf("j-passada"), "compareceu");
  });
});

describe("acesso ligado ao profissional: e-mail e senha", () => {
  beforeEach(resetTestDb);
  // Outro admin que também atende como Jimmy (como o "Heitor" virou admin pela tela Equipe).
  const linkedAdmin = async () => {
    await updateDb((db) => {
      const jimmy = db.users.find((u) => u.id === USERS.jimmy.id)!;
      jimmy.role = "admin";
    });
    return USERS.jimmy.id;
  };

  test("admin ligado a profissional também recebe nova senha, mas ninguém troca a própria por aqui", async () => {
    const id = await linkedAdmin();
    await setBarberPassword(id, "nova-senha-admin", USERS.admin.id);
    assert.equal((await authenticate(USERS.jimmy.email, "nova-senha-admin")).id, id);
    await assert.rejects(setBarberPassword(id, "outra-senha-boa", id), rejectsWith("forbidden"));
  });

  test("admin ligado a profissional pode ter o acesso removido, menos o próprio", async () => {
    const id = await linkedAdmin();
    await assert.rejects(removeBarberAccess(id, id), rejectsWith("forbidden"));
    await assert.rejects(removeBarberAccess(USERS.admin.id, id), rejectsWith("forbidden"));
    await removeBarberAccess(id, USERS.admin.id);
    assert.equal(await userById(id), undefined);
  });

  test("troca o e-mail do acesso e a pessoa passa a entrar com o novo", async () => {
    await setStaffEmail(USERS.admin.id, USERS.heitor.id, "  Heitor.Novo@SHM.test ");
    assert.equal((await userById(USERS.heitor.id))!.email, "heitor.novo@shm.test");
    assert.equal((await authenticate("heitor.novo@shm.test", USERS.heitor.password)).id, USERS.heitor.id);
    const id = await linkedAdmin();
    await setStaffEmail(USERS.admin.id, id, "jimmy.admin@shm.test");
    assert.equal((await userById(id))!.email, "jimmy.admin@shm.test");
  });

  test("e-mail inválido, repetido, de cliente ou o próprio é recusado", async () => {
    await assert.rejects(setStaffEmail(USERS.admin.id, USERS.heitor.id, "nao-e-email"), rejectsWith("validation", "email"));
    await assert.rejects(setStaffEmail(USERS.admin.id, USERS.heitor.id, USERS.cliente.email), rejectsWith("email_taken"));
    await assert.rejects(setStaffEmail(USERS.admin.id, USERS.cliente.id, "novo@shm.test"), rejectsWith("forbidden"));
    await assert.rejects(setStaffEmail(USERS.admin.id, USERS.admin.id, "novo@shm.test"), rejectsWith("forbidden"));
    await assert.rejects(setStaffEmail(USERS.heitor.id, USERS.jimmy.id, "novo@shm.test"), rejectsWith("forbidden"));
    assert.equal((await userById(USERS.heitor.id))!.email, USERS.heitor.email);
  });
});
