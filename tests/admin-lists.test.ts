import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { scopeOf } from "../app/_lib/access";
import { addDays, nowInStudio } from "../app/_lib/availability";
import { conversationsFrom, getChatCustomer, listConversations, type Conversation } from "../app/_lib/chat";
import { customersFrom, getScopedCustomerIds, listCustomers, type CustomerFilter, type CustomerSort, type CustomerSummary } from "../app/_lib/customers";
import { dbQueryCount, readDb, updateDb } from "../app/_lib/db";
import { normalize } from "../app/_lib/format";
import { filterHistory, PAGE_SIZE, parseFilters, queryHistory, summarize } from "../app/_lib/history";
import { agendaFrom } from "../app/_lib/reservations";
import { toCustomer } from "../app/_lib/roles";
import { resetTestDb } from "../scripts/test-reset";
import { USERS } from "./fixtures";

// Clientes e Histórico paginados no banco têm que mostrar o mesmo que as
// contas antigas, feitas sobre o banco inteiro.

const now = nowInStudio();
const day = (n: number) => addDays(now.date, n);
const me = async (id: string) => toCustomer((await readDb()).users.find((u) => u.id === id)!);

// Nomes com acento, maiúsculas e espaço, para a busca e a ordem.
const NAMES = ["Álvaro Souza", "ana Clara", "Anabela", "Bruno", "Érica Lima", "Zé Carlos", "Íris", "Otávio", "Úrsula", "Çélia"];
const SERVICES = ["corte-heitor", "corte-jimmy", "barba-pigmentacao", "barba-heitor", "servico-removido"];

/** A ordem e os filtros da tela de Clientes antes da paginação no banco. */
function oldCustomerList(all: CustomerSummary[], q: string, filter: CustomerFilter, sort: CustomerSort) {
  const monthAgo = addDays(now.date, -30);
  const needle = normalize(q);
  const digits = q.replace(/\D/g, "");
  const byName = (a: CustomerSummary, b: CustomerSummary) => a.name.localeCompare(b.name, "pt-BR");
  return all
    .filter((c) => {
      if (needle && !normalize(`${c.name} ${c.email}`).includes(needle) && !(digits.length >= 3 && c.phone.includes(digits))) return false;
      if (filter === "marcado") return Boolean(c.nextBooking);
      if (filter === "sumidos") return !c.nextBooking && Boolean(c.lastVisit) && c.lastVisit!.date < monthAgo;
      if (filter === "nunca") return c.visits === 0;
      if (filter === "desativados") return Boolean(c.disabledAt);
      if (filter === "faltas") return c.missed > 0;
      return true;
    })
    .sort((a, b) => {
      if (sort === "recentes") return b.createdAt.localeCompare(a.createdAt);
      if (sort === "visitas") return b.visits - a.visits || byName(a, b);
      if (sort === "visita") {
        const ka = a.lastVisit ? `${a.lastVisit.date} ${a.lastVisit.time}` : "";
        const kb = b.lastVisit ? `${b.lastVisit.date} ${b.lastVisit.time}` : "";
        return kb.localeCompare(ka) || byName(a, b);
      }
      return byName(a, b);
    });
}

describe("listas paginadas do admin", () => {
  before(async () => {
    await resetTestDb();
    await updateDb((db) => {
      NAMES.forEach((name, i) => {
        db.users.push({
          id: `lista-${i}`,
          name,
          phone: `5199000${String(i).padStart(4, "0")}`,
          email: `lista${i}@shm.test`,
          passwordHash: "x",
          createdAt: new Date(Date.now() - i * 9 * 86_400_000).toISOString(),
          consent: { email: i % 2 === 0, mensagem: i % 3 === 0 },
          ...(i === 4 && { disabledAt: new Date().toISOString() }),
          ...(i === 5 && { createdBy: USERS.heitor.id }),
        });
      });
      // 70 reservas: passadas, faltas, canceladas, futuras, preço gravado ou não,
      // com e sem profissional gravado, serviço removido e horários repetidos.
      for (let i = 0; i < 70; i++) {
        const offset = (i % 23) - 15;
        db.reservations.push({
          id: `lista-r${i}`,
          userId: i % 11 === 10 ? USERS.cliente.id : `lista-${i % 9}`,
          serviceId: SERVICES[i % SERVICES.length],
          date: day(i % 7 === 0 ? -50 : offset),
          time: i % 4 === 0 ? "10:00" : `${String(9 + (i % 8)).padStart(2, "0")}:30`,
          ...(i % 6 === 0 && { priceCents: 4321 }),
          ...(i % 5 === 1 && { professionalId: "jimmy" }),
          ...(offset < 0 && i % 8 === 3 && { attendance: "faltou" as const }),
          ...(i % 9 === 4 && { cancelledAt: new Date().toISOString() }),
        });
      }
      // Mensagens: lidas e não lidas, dos dois lados, e horários repetidos (empate).
      for (let i = 0; i < 40; i++) {
        db.messages.push({
          id: `lista-m${i}`,
          customerId: i % 7 === 6 ? USERS.cliente.id : `lista-${i % 6}`,
          from: i % 3 === 0 ? "admin" : "cliente",
          text: `mensagem ${i}`,
          createdAt: new Date(Date.UTC(2026, 11, 1 + (i % 12), 12, i % 5 === 0 ? 0 : i)).toISOString(),
          ...(i % 4 === 0 && { readAt: new Date().toISOString() }),
        });
      }
    });
  });

  test("clientes: página, resumo, filtros, busca e ordem iguais às contas antigas", async () => {
    const db = await readDb();
    const scopes = [{ all: true } as const, scopeOf(await me(USERS.heitor.id)), scopeOf(await me(USERS.jimmy.id))];
    const filters: CustomerFilter[] = ["", "marcado", "sumidos", "nunca", "faltas", "desativados"];
    const sorts: CustomerSort[] = ["nome", "recentes", "visita", "visitas"];
    const monthAgo = addDays(now.date, -30);
    for (const scope of scopes) {
      const all = customersFrom(db, scope, "lista");
      // Cada filtro, cada ordem e cada busca (não todas as combinações: o banco de teste fica longe).
      const combos: [string, CustomerFilter, CustomerSort, number[]][] = [
        ...filters.map((f): [string, CustomerFilter, CustomerSort, number[]] => ["", f, "nome", [1, 2, 99]]),
        ...sorts.map((s): [string, CustomerFilter, CustomerSort, number[]] => ["", "", s, [1, 2]]),
        ...["ana", "ALVARO", "érica", "0003", "shm.test", "nada disso"].map((q): [string, CustomerFilter, CustomerSort, number[]] => [q, "", "visita", [1]]),
        ["a", "faltas", "visitas", [1, 2]],
      ];
      for (const [q, filter, sort, pagesToTry] of combos) {
        const expected = oldCustomerList(all, q, filter, sort);
        const pageSize = 4;
        const pages = Math.max(1, Math.ceil(expected.length / pageSize));
        for (const page of pagesToTry) {
          const got = await listCustomers(scope, { q, filter, sort, page, pageSize });
          const current = Math.min(page, pages);
          const label = `${JSON.stringify(scope)} q=${q} ${filter} ${sort} p${page}`;
          assert.equal(got.matched, expected.length, label);
          assert.equal(got.page, current, label);
          assert.equal(got.pages, pages, label);
          assert.deepEqual(got.rows, expected.slice((current - 1) * pageSize, current * pageSize), label);
          assert.deepEqual(
            got.stats,
            {
              total: all.length,
              recent: all.filter((c) => c.createdAt.slice(0, 10) >= monthAgo).length,
              withNext: all.filter((c) => c.nextBooking).length,
              email: all.filter((c) => c.consent.email).length,
              mensagem: all.filter((c) => c.consent.mensagem).length,
            },
            label,
          );
        }
      }
    }
  });

  test("histórico: página, resumo e cliente iguais às contas antigas", async () => {
    const db = await readDb();
    const admin = { all: true } as const;
    const scopes = [admin, scopeOf(await me(USERS.heitor.id))];
    const cases = [
      {},
      { q: "ana" },
      { q: "CORTE" },
      { q: "00003" },
      { cliente: "lista-1" },
      { cliente: "lista-1", situacao: "canceladas" },
      { cliente: "ninguem" },
      { profissional: "jimmy" },
      { profissional: "estudio" },
      { situacao: "realizados" },
      { situacao: "proximos" },
      { situacao: "faltas" },
      { de: day(-20), ate: day(-1) },
      { de: day(-10), q: "barba", situacao: "realizados" },
    ];
    for (const scope of scopes) {
      const all = agendaFrom(db, undefined, undefined, { includeCancelled: true, scope });
      for (const params of cases) {
        for (const pagina of ["1", "3", "99"]) {
          const filters = parseFilters({ ...params, pagina });
          const expected = filterHistory(all, filters, now);
          const pages = Math.max(1, Math.ceil(expected.length / PAGE_SIZE));
          const page = Math.min(filters.pagina, pages);
          const label = `${JSON.stringify(scope)} ${JSON.stringify(params)} p${pagina}`;
          const got = await queryHistory(filters, now, scope, filters.pagina);
          assert.equal(got.matched, expected.length, label);
          assert.equal(got.page, page, label);
          assert.deepEqual(got.rows, expected.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), label);
          assert.deepEqual(got.stats, summarize(expected, now), label);
          assert.deepEqual(got.customer, filters.cliente ? all.find((r) => r.customer.id === filters.cliente)?.customer : undefined, label);
        }
        const filters = parseFilters(params);
        assert.deepEqual((await queryHistory(filters, now, scope, "todas")).rows, filterHistory(all, filters, now), `todas ${JSON.stringify(params)}`);
      }
    }
    assert.ok(filterHistory(agendaFrom(db, undefined, undefined, { includeCancelled: true }), parseFilters({}), now).length > PAGE_SIZE * 2);
  });

  // 4 consultas cada: catálogo, contagem, ids da página e as linhas da página.
  test("histórico e clientes: poucas consultas, sem ler o banco inteiro", async () => {
    const before = dbQueryCount();
    await queryHistory(parseFilters({}), now, { all: true }, 1);
    await listCustomers({ all: true }, { q: "", filter: "", sort: "nome", page: 1, pageSize: 25 });
    assert.ok(dbQueryCount() - before <= 8, `${dbQueryCount() - before} consultas`);
  });

  test("chat: lista paginada, abas e busca iguais à lista antiga", async () => {
    const db = await readDb();
    const heitor = scopeOf(await me(USERS.heitor.id));
    /** A lista inteira com o filtro que a tela fazia no navegador. */
    const oldList = (all: Conversation[], tab: "conversas" | "todos", query: string) => {
      const q = normalize(query.trim());
      const digits = query.replace(/\D/g, "");
      const base = q || tab === "todos" ? all : all.filter((c) => c.lastMessage);
      return base.filter(
        ({ customer }) =>
          !q || normalize(customer.name).includes(q) || customer.email.includes(q) || (digits.length > 0 && customer.phone.includes(digits)),
      );
    };
    for (const scope of [{ all: true } as const, heitor]) {
      const allowed = await getScopedCustomerIds(scope);
      const all = conversationsFrom(db, allowed);
      for (const [tab, q] of [["conversas", ""], ["todos", ""], ["conversas", "ana"], ["todos", "ÁLVARO"], ["conversas", "0002"], ["todos", "shm.test"], ["conversas", "nada"]] as const) {
        const expected = oldList(all, tab, q);
        for (const limit of [3, 30]) {
          const label = `${JSON.stringify(scope)} ${tab} q=${q} ${limit}`;
          const got = await listConversations(scope, { tab, q, limit });
          assert.equal(got.matched, expected.length, label);
          assert.equal(got.total, all.length, label);
          assert.equal(got.withMessages, all.filter((c) => c.lastMessage).length, label);
          assert.deepEqual(got.conversations, expected.slice(0, limit), label);
        }
      }
      // Abre a conversa de quem o escopo vê, mesmo fora da página; de outro, não.
      for (const id of [USERS.cliente.id, "lista-3", USERS.heitor.id, "ninguem"]) {
        const customer = all.find((c) => c.customer.id === id)?.customer ?? null;
        assert.deepEqual(await getChatCustomer(scope, id), customer, `${JSON.stringify(scope)} ${id}`);
      }
    }
  });

  test("chat: lista com poucas consultas", async () => {
    const before = dbQueryCount();
    await listConversations({ all: true }, { tab: "conversas", q: "", limit: 30 });
    assert.ok(dbQueryCount() - before <= 3, `${dbQueryCount() - before} consultas`);
  });
});
