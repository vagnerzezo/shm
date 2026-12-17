// Teste de carga do acesso ao banco. SÓ roda no banco de TESTE (mesma trava do
// test-reset): zera o banco, enche com o volume do cenário e mede cada ação
// (tempo e bytes recebidos do banco) e um pico de 20 pessoas ao mesmo tempo.
//
// Uso: pnpm exec tsx --env-file=.env.test scripts/carga.ts [dias...]
//      (padrão: 90 365). No fim, zera o banco de novo.
//
// Cenário por dia: 17 reservas, 120 mensagens, 2 clientes novos, 20 avisos.

import { sql } from "drizzle-orm";
import type { Pool } from "pg";
import { assertTestDatabase, resetTestDb } from "./test-reset";
import { USERS } from "../tests/fixtures";

import { orm, updateDb } from "../app/_lib/db";
import * as t from "../app/_lib/db-schema";
import { addDays, nowInStudio } from "../app/_lib/availability";
import { addMessage, getCustomerUnreadCount, listConversations, getMessages, markConversationRead } from "../app/_lib/chat";
import { bookForCustomer, cancelForCustomer } from "../app/_lib/domain/bookings";
import { authenticate } from "../app/_lib/domain/account";
import { getBell, readPanelDb } from "../app/_lib/notifications";
import { getAgenda, getBookingBusy, getReservations } from "../app/_lib/reservations";
import { getCustomer, listCustomers } from "../app/_lib/customers";
import { parseFilters, queryHistory } from "../app/_lib/history";
import { runReminders } from "../app/_lib/reminders";
import { sendBookingConfirmedEmail } from "../app/_lib/email-templates/send";
import { toCustomer } from "../app/_lib/roles";
import { scopeOf } from "../app/_lib/access";
import { DEFAULT_SERVICES } from "../app/_lib/services";
import { weekStart } from "../app/_lib/agenda";

// Os imports não conectam ao banco; esta é a primeira coisa que roda.
assertTestDatabase();

// Bytes recebidos do banco: soma do que cada conexão do pool leu do socket.
const pool = (globalThis as unknown as { shmPool: Pool }).shmPool;
const sockets = new Set<{ bytesRead: number }>();
pool.on("connect", (client) => {
  const stream = (client as unknown as { connection: { stream: { bytesRead: number } } }).connection.stream;
  sockets.add(stream);
});
let closedBytes = 0;
pool.on("remove", (client) => {
  const stream = (client as unknown as { connection: { stream: { bytesRead: number } } }).connection.stream;
  closedBytes += stream.bytesRead;
  sockets.delete(stream);
});
const bytesRead = () => closedBytes + [...sockets].reduce((sum, s) => sum + s.bytesRead, 0);

const today = nowInStudio().date;
/** De hora em hora (os serviços de 45 min não se sobrepõem). */
const HOURS = ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00"];
/** 17 por dia: os 9 horários do Jimmy e 8 do Heitor. */
const DAY_SLOTS = [...HOURS.map((time) => ({ time, serviceId: "corte-jimmy" })), ...HOURS.slice(0, 8).map((time) => ({ time, serviceId: "corte-heitor" }))];

/** Enche o banco com `days` dias de movimento até hoje, e a agenda dos próximos 30 dias meio cheia. */
async function seed(days: number) {
  await resetTestDb();
  const customers: string[] = [];
  const users: (typeof t.users.$inferInsert)[] = [];
  for (let i = 0; i < Math.max(30, days * 2); i++) {
    const id = `carga-c${i}`;
    customers.push(id);
    users.push({ id, name: `Cliente ${i}`, phone: `5190${String(i).padStart(7, "0")}`, email: `c${i}@carga.test`, passwordHash: "x", createdAt: new Date(Date.now() - (i / 2) * 86_400_000) });
  }
  for (let i = 0; i < users.length; i += 1000) await orm.insert(t.users).values(users.slice(i, i + 1000));

  const reservations: (typeof t.reservations.$inferInsert)[] = [];
  const messages: (typeof t.messages.$inferInsert)[] = [];
  const notices: (typeof t.notifications.$inferInsert)[] = [];
  let n = 0;
  for (let d = -days; d <= 30; d++) {
    const date = addDays(today, d);
    // Futuro: só o Jimmy, para a agenda do Heitor ficar livre para os agendamentos medidos.
    const slots = d > 0 ? DAY_SLOTS.filter((x) => x.serviceId === "corte-jimmy") : DAY_SLOTS;
    for (const { time, serviceId } of slots) {
      const service = DEFAULT_SERVICES.find((s) => s.id === serviceId)!;
      reservations.push({
        id: `carga-r${n++}`,
        userId: customers[(n * 7) % customers.length],
        serviceId,
        professionalId: service.professionalId,
        date,
        time,
        priceCents: service.priceCents,
        ...(d < 0 && { attendance: n % 10 === 0 ? "faltou" : "compareceu" }),
        ...(n % 15 === 0 && { cancelledAt: new Date(), cancelledBy: "cliente" }),
      });
    }
    if (d > 0) continue;
    const at = new Date(`${date}T12:00:00-03:00`).getTime();
    for (let m = 0; m < 120; m++) {
      const customerId = customers[(d * 20 + Math.floor(m / 6) + 100000) % customers.length];
      messages.push({
        id: `carga-m${d}-${m}`,
        customerId,
        from: m % 2 ? "admin" : "cliente",
        text: `Mensagem ${m} do dia ${date}, com um texto de tamanho normal para conversa.`,
        createdAt: new Date(at + m * 60_000),
        readAt: d < 0 ? new Date(at + m * 60_000 + 600_000) : null,
        ...(m % 2 && { authorId: USERS.admin.id }),
      });
    }
    if (d > -31) {
      for (let k = 0; k < 20; k++) {
        notices.push({ id: `carga-n${d}-${k}`, kind: "reserva_marcada", at: new Date(at + k * 1000), text: `Aviso ${k}`, professionalId: k % 2 ? "heitor" : "jimmy" });
      }
    }
  }
  for (let i = 0; i < reservations.length; i += 1000) await orm.insert(t.reservations).values(reservations.slice(i, i + 1000));
  for (let i = 0; i < messages.length; i += 1000) await orm.insert(t.messages).values(messages.slice(i, i + 1000));
  for (let i = 0; i < notices.length; i += 1000) await orm.insert(t.notifications).values(notices.slice(i, i + 1000));
  await updateDb((db) => {
    db.reminder = { enabled: true, minutesBefore: 60 };
  });
  await orm.execute(sql`analyze`);
  const size = await orm.execute<{ size: string }>(sql`select pg_size_pretty(pg_database_size(current_database())) as size`);
  return { customers, reservations: reservations.length, messages: messages.length, users: users.length, size: size.rows[0].size };
}

type Measure = { ms: number; kb: number };
async function measure(fn: () => Promise<unknown>): Promise<Measure> {
  await fn(); // primeira vez aquece o pool e o cache
  const b = bytesRead();
  const start = performance.now();
  await fn();
  return { ms: Math.round(performance.now() - start), kb: Math.round((bytesRead() - b) / 102.4) / 10 };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function run(days: number) {
  const info = await seed(days);
  const admin = toCustomer((await orm.select().from(t.users).where(sql`id = ${USERS.admin.id}`))[0] as never);
  const heitorUser = toCustomer((await orm.select().from(t.users).where(sql`id = ${USERS.heitor.id}`))[0] as never);
  const someone = info.customers[3];
  let slot = 0;
  const free = () => {
    // A agenda do Heitor ficou livre nos próximos dias.
    const k = slot++;
    return { date: addDays(today, 2 + Math.floor(k / HOURS.length)), time: HOURS[k % HOURS.length] };
  };

  const single: Record<string, Measure> = {
    "Login": await measure(() => authenticate(USERS.cliente.email, USERS.cliente.password)),
    "Moldura do cliente (contador)": await measure(() => getCustomerUnreadCount(someone)),
    "Horários livres": await measure(() => getBookingBusy(someone)),
    "Reservas do cliente": await measure(() => getReservations(someone)),
    "Agenda da semana": await measure(() => getAgenda(weekStart(today), addDays(weekStart(today), 6))),
    "Moldura do painel (sino)": await measure(async () => getBell(admin, await readPanelDb(admin))),
    "Conversas (admin)": await measure(() => listConversations({ all: true }, { tab: "conversas", q: "", limit: 30 })),
    "Conversas (barbeiro)": await measure(() => listConversations(scopeOf(heitorUser), { tab: "conversas", q: "", limit: 30 })),
    "Abrir uma conversa": await measure(() => getMessages(someone)),
    "Ficha do cliente": await measure(() => getCustomer(someone)),
    "Clientes (lista)": await measure(() => listCustomers({ all: true }, { q: "", filter: "", sort: "nome", page: 1, pageSize: 25 })),
    "Histórico (tudo)": await measure(() => queryHistory(parseFilters({}), nowInStudio(), { all: true }, 1)),
    "Mandar mensagem": await measure(() => addMessage(someone, "cliente", "Oi, tudo bem?")),
    "Marcar conversa lida": await measure(() => markConversationRead(someone)),
    "Agendar": await measure(async () => {
      const { date, time } = free();
      await bookForCustomer(info.customers[slot % info.customers.length], [{ serviceId: "corte-heitor", date, time }]);
    }),
    "Agendar e cancelar": await measure(async () => {
      const { date, time } = free();
      const who = info.customers[(slot + 5) % info.customers.length];
      const [id] = await bookForCustomer(who, [{ serviceId: "corte-heitor", date, time }]);
      await cancelForCustomer(who, id);
    }),
    "E-mail de confirmação (leitura)": await measure(() => sendBookingConfirmedEmail(someone, ["carga-r1", "carga-r2"])),
    "Rodada do lembrete (ligado)": await measure(() => runReminders(new Date(), { email: async () => {}, emailReady: true })),
  };

  // Pico: 10 consultando, 5 agendando, 5 mandando mensagem, tudo ao mesmo tempo.
  const timed = async (kind: string, fn: () => Promise<unknown>) => {
    const s = performance.now();
    try {
      await fn();
      return { kind, ms: performance.now() - s, ok: true };
    } catch (e) {
      return { kind, ms: performance.now() - s, ok: false, error: String(e) };
    }
  };
  const jobs = [
    ...Array.from({ length: 10 }, (_, i) =>
      timed("consulta", () =>
        i % 3 === 0 ? getBookingBusy(info.customers[i]) : i % 3 === 1 ? getAgenda(today, addDays(today, 6)) : readPanelDb(admin).then((db) => getBell(admin, db)),
      ),
    ),
    ...Array.from({ length: 5 }, (_, i) => {
      const { date, time } = free();
      return timed("agendamento", () => bookForCustomer(info.customers[20 + i], [{ serviceId: "corte-heitor", date, time }]));
    }),
    ...Array.from({ length: 5 }, (_, i) => timed("mensagem", () => addMessage(info.customers[40 + i], "cliente", "Chegando!"))),
  ];
  const b = bytesRead();
  const peak = await Promise.all(jobs);
  const peakKb = Math.round((bytesRead() - b) / 1024);
  const byKind = Object.fromEntries(
    ["consulta", "agendamento", "mensagem"].map((k) => {
      const xs = peak.filter((p) => p.kind === k);
      return [k, { mediana: Math.round(median(xs.map((x) => x.ms))), pior: Math.round(Math.max(...xs.map((x) => x.ms))), falhas: xs.filter((x) => !x.ok).length }];
    }),
  );
  const errors = peak.filter((p) => !p.ok).map((p) => p.error);

  // Tráfego estimado por mês com o movimento do cenário (por dia):
  // 500 acessos: 400 de clientes (contador + horários livres ou reservas) e 100 da
  // equipe (moldura do painel + agenda ou conversas),
  // 17 agendamentos (+ e-mail), 120 mensagens (+ 120 marcações de lida),
  // 68 rodadas do lembrete e 17 e-mails de lembrete.
  const kb = (k: string) => single[k].kb;
  const perDay =
    400 * (kb("Moldura do cliente (contador)") + (kb("Horários livres") + kb("Reservas do cliente")) / 2) +
    100 * (kb("Moldura do painel (sino)") + (kb("Agenda da semana") + kb("Conversas (admin)")) / 2) +
    17 * (kb("Agendar") + kb("E-mail de confirmação (leitura)") * 2) +
    120 * (kb("Mandar mensagem") + kb("Marcar conversa lida")) +
    68 * kb("Rodada do lembrete (ligado)");
  const gbPerMonth = Math.round((perDay * 30) / 1024 / 1024 * 100) / 100;

  return { days, info: { ...info, customers: info.customers.length }, single, peak: byKind, peakKb, errors, gbPerMonth };
}

async function main() {
  const volumes = process.argv.slice(2).map(Number).filter(Boolean);
  const results = [];
  for (const days of volumes.length ? volumes : [90, 365]) {
    console.error(`\n== ${days} dias ==`);
    const r = await run(days);
    console.error(JSON.stringify(r, null, 2));
    results.push(r);
  }
  await resetTestDb();
  console.log(JSON.stringify(results));
  process.exit(0);
}

main().catch(async (e) => {
  console.error(e);
  process.exit(1);
});
