import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";

import { createHarness, orgA, orgB, permissions } from "./helpers/api-harness.mjs";

// Painel gerencial e busca global: números conferidos à mão, recorte por permissão e
// isolamento entre empresas. Rotas, SQL e migrações reais.

const h = await createHarness();
after(() => h.close());
beforeEach(() => h.reset());

const painel = await h.load("/lib/painel.ts");
const overview = await h.load("/app/api/overview/route.ts");
const search = await h.load("/app/api/search/route.ts");

const base = { hoje: "2026-06-15", desde: "2026-04-01", ate: "2026-06-30", projetos: null, tarefas: null, oportunidades: null, propostas: null, orcamentos: null, compras: null, cobrancas: null };
const projeto = (extra) => ({ id: "p1", code: "OBR-1", name: "Casa Alfa", kind: "work", status: "active", progressPercent: 40, startDate: "2026-01-01", targetDate: "2026-12-31", budgetCents: 0, ownerMemberId: null, ...extra });

test("avanço esperado é linear entre início e prazo, e sem datas não há previsão", () => {
  assert.equal(painel.avancoEsperado("2026-01-01", "2026-01-11", "2026-01-06"), 50);
  assert.equal(painel.avancoEsperado("2026-01-01", "2026-01-11", "2025-12-01"), 0);
  assert.equal(painel.avancoEsperado("2026-01-01", "2026-01-11", "2026-03-01"), 100);
  assert.equal(painel.avancoEsperado(null, "2026-01-11", "2026-01-06"), null);
  assert.equal(painel.avancoEsperado("2026-01-11", "2026-01-11", "2026-01-11"), null);
  assert.equal(painel.percentual(0, 0), null, "sem base não é 0%");
  assert.equal(painel.percentual(1, 3), 33);
});

test("obra atrasada e obra abaixo do ritmo viram alertas diferentes, com origem", () => {
  const saida = painel.montarPainel({ ...base, projetos: [
    projeto({ id: "atrasada", name: "Loja Beta", targetDate: "2026-06-01", progressPercent: 80 }),
    // 15/06 num intervalo de 01/01 a 31/12: 165 de 364 dias = 45% esperado; executado 10%.
    projeto({ id: "lenta", name: "Galpão Gama", progressPercent: 10 }),
    projeto({ id: "em-dia", name: "Casa Delta", progressPercent: 50 }),
    projeto({ id: "sem-prazo", name: "Estudo", targetDate: null }),
  ] });
  assert.equal(saida.projetos.ativos, 4);
  assert.equal(saida.projetos.atrasados, 1);
  assert.equal(saida.projetos.semPrazo, 1);
  assert.deepEqual(saida.alertas.map((a) => a.id), ["obra-atrasada:atrasada", "obra-ritmo:lenta"]);
  assert.match(saida.alertas[0].detalhe, /há 14 dia\(s\), com 80% executado/);
  assert.match(saida.alertas[1].detalhe, /deveria estar em 45% e está em 10%/);
  assert.ok(saida.alertas.every((a) => a.origem.length > 10));
  assert.equal(saida.tarefas, null, "bloco sem permissão continua nulo");
});

test("pontualidade só conta tarefa que tinha prazo; conversão sem encerradas é nula", () => {
  const tarefa = (id, extra) => ({ id, title: id, status: "done", priority: "normal", projectId: null, assigneeMemberId: "m1", dueDay: null, completedDay: "2026-05-10", ...extra });
  const saida = painel.montarPainel({ ...base,
    tarefas: [
      tarefa("no-prazo", { dueDay: "2026-05-10" }), tarefa("atrasou", { dueDay: "2026-05-01" }), tarefa("sem-prazo"),
      tarefa("fora-do-periodo", { completedDay: "2026-01-10", dueDay: "2026-01-10" }),
      tarefa("vencida", { status: "todo", completedDay: null, dueDay: "2026-06-01", priority: "high" }),
      tarefa("semana", { status: "in_progress", completedDay: null, dueDay: "2026-06-20", assigneeMemberId: null }),
    ],
    oportunidades: [{ id: "o1", title: "Reforma", stage: "proposal", valueCents: 100_000_00, probabilityPercent: 30, ownerMemberId: null, createdDay: "2026-05-01", updatedDay: "2026-05-02", nextActionDay: "2026-06-10" }],
  });
  assert.deepEqual({ ...saida.tarefas }, { abertas: 2, vencidas: 1, bloqueadas: 0, vencemEm7Dias: 1, semResponsavel: 1, concluidasNoPeriodo: 3, pontualidade: 50 });
  assert.equal(saida.comercial.conversao, null);
  assert.equal(saida.comercial.valorPonderadoCents, 30_000_00);
  assert.equal(saida.comercial.contatosAtrasados, 1);
  assert.deepEqual(saida.alertas.map((a) => a.id).sort(), ["oportunidade-parada:o1", "tarefa-vencida:vencida"]);
});

test("custo: vale o orçamento aprovado mais recente e o comprometido em compras", () => {
  const saida = painel.montarPainel({ ...base,
    projetos: [projeto({ progressPercent: 20 })],
    orcamentos: [
      { id: "b1", code: "ORC-1", version: 1, projectId: "p1", status: "approved", directCostCents: 50_000_00, totalCents: 70_000_00, approvedDay: "2026-03-01" },
      { id: "b2", code: "ORC-1", version: 2, projectId: "p1", status: "approved", directCostCents: 100_000_00, totalCents: 130_000_00, approvedDay: "2026-04-01" },
      { id: "b3", code: "ORC-1", version: 3, projectId: "p1", status: "draft", directCostCents: 1, totalCents: 1, approvedDay: null },
    ],
    compras: [
      { id: "c1", number: 1, title: "Cimento", projectId: "p1", status: "entregue", purchasedTotalCents: 40_000_00, orderedDay: "2026-05-05", expectedDeliveryDay: null, neededBy: null },
      { id: "c2", number: 2, title: "Aço", projectId: "p1", status: "comprado", purchasedTotalCents: 20_000_00, orderedDay: "2026-06-05", expectedDeliveryDay: "2026-06-10", neededBy: null },
      { id: "c3", number: 3, title: "Tinta", projectId: "p1", status: "a_orcar", purchasedTotalCents: null, orderedDay: null, expectedDeliveryDay: null, neededBy: null },
    ],
  });
  assert.equal(saida.custos.custoPrevistoCents, 100_000_00);
  assert.equal(saida.custos.comprometidoCents, 60_000_00);
  assert.equal(saida.custos.porObra[0].consumo, 60);
  assert.equal(saida.custos.pedidosAbertos, 1);
  assert.equal(saida.custos.entregasAtrasadas, 1);
  const ids = saida.alertas.map((a) => a.id);
  assert.ok(ids.includes("custo-adiantado:p1"), "60% do custo com 20% de avanço");
  assert.ok(ids.includes("entrega-atrasada:c2"));
  assert.deepEqual(saida.serie.map((m) => [m.mes, m.compradoCents]), [["2026-04", 0], ["2026-05", 40_000_00], ["2026-06", 20_000_00]]);
});

test("filtro por obra recorta tarefas, compras e cobranças", () => {
  const tarefa = (id, projectId) => ({ id, title: id, status: "todo", priority: "normal", projectId, assigneeMemberId: null, dueDay: null, completedDay: null });
  const saida = painel.montarPainel({ ...base, filtro: { projectId: "p1" }, projetos: [projeto(), projeto({ id: "p2" })], tarefas: [tarefa("a", "p1"), tarefa("b", "p2"), tarefa("c", null)] });
  assert.equal(saida.projetos.total, 1);
  assert.equal(saida.tarefas.abertas, 1);
});

function semear() {
  const db = h.db.sqlite;
  const hoje = new Date().toISOString();
  db.prepare("INSERT INTO clients(id,organization_id,name,email,created_at,updated_at) VALUES ('cli-a',?,'Marina Alfa','marina@alfa.test',?,?)").run(orgA, hoje, hoje);
  db.prepare("INSERT INTO clients(id,organization_id,name,email,created_at,updated_at) VALUES ('cli-b',?,'Marina Beta','marina@beta.test',?,?)").run(orgB, hoje, hoje);
  db.prepare("INSERT INTO tasks(id,organization_id,project_id,title,status,priority,due_at,created_at,updated_at) VALUES ('t-a',?,'p-a','Concretar laje','todo','high',?,?,?)").run(orgA, new Date(Date.now() - 3 * 86_400_000).toISOString(), hoje, hoje);
  db.prepare("INSERT INTO tasks(id,organization_id,project_id,title,status,priority,due_at,created_at,updated_at) VALUES ('t-b',?,'p-b','Concretar piso','todo','high',?,?,?)").run(orgB, hoje, hoje, hoje);
  db.prepare("INSERT INTO budget_versions(id,organization_id,project_id,code,version,status,direct_cost_cents,total_cents,approved_at,created_at,updated_at) VALUES ('b-a',?,'p-a','ORC-A',1,'approved',1000000,1300000,?,?,?)").run(orgA, hoje, hoje, hoje);
  db.prepare("INSERT INTO budget_versions(id,organization_id,project_id,code,version,status,direct_cost_cents,total_cents,approved_at,created_at,updated_at) VALUES ('b-b',?,'p-b','ORC-B',1,'approved',9999999,9999999,?,?,?)").run(orgB, hoje, hoje, hoje);
}

test("a rota devolve só a empresa da sessão e só os blocos que a pessoa pode ler", async () => {
  semear();
  const dono = await (await overview.GET(h.request("owner", "/api/overview"))).json();
  assert.equal(dono.painel.projetos.total, 1);
  assert.equal(dono.painel.tarefas.vencidas, 1);
  assert.equal(dono.painel.custos.custoPrevistoCents, 1_000_000, "o orçamento da empresa B não entra");
  assert.deepEqual(dono.painel.truncado, []);

  h.member("campo", orgA, "Pessoa de Campo", "member", permissions({ budgets: { view: false, edit: false }, purchases: { view: false, edit: false }, crm: { view: false, edit: false }, finance: { view: false, edit: false } }));
  const campo = await (await overview.GET(h.request("campo", "/api/overview"))).json();
  assert.equal(campo.painel.custos, null);
  assert.equal(campo.painel.comercial, null);
  assert.equal(campo.painel.cobrancas, null);
  assert.equal(campo.painel.tarefas.abertas, 1);

  h.member("fora", orgA, "Sem Painel", "member", permissions({ overview: { view: false, edit: false } }));
  assert.equal((await overview.GET(h.request("fora", "/api/overview"))).status, 403);
});

test("filtro com obra de outra empresa é recusado, e período invertido também", async () => {
  assert.equal((await overview.GET(h.request("owner", "/api/overview?projectId=p-b"))).status, 404);
  assert.equal((await overview.GET(h.request("owner", "/api/overview?projectId=p-a"))).status, 200);
  assert.equal((await overview.GET(h.request("owner", "/api/overview?desde=2026-05-01&ate=2026-01-01"))).status, 400);
  assert.equal((await overview.GET(h.request("owner", "/api/overview?desde=ontem"))).status, 400);
});

test("a busca acha em vários módulos, nunca na outra empresa nem no módulo sem permissão", async () => {
  semear();
  const buscar = async (q, user = "owner", org = orgA) => (await (await search.GET(h.request(user, `/api/search?q=${encodeURIComponent(q)}`, { org }))).json()).resultados;
  assert.deepEqual((await buscar("marina")).map((r) => r.id), ["cli-a"]);
  assert.deepEqual((await buscar("marina", "owner-b", orgB)).map((r) => r.id), ["cli-b"]);
  assert.deepEqual((await buscar("concretar")).map((r) => [r.tipo, r.id, r.projectId]), [["tarefa", "t-a", "p-a"]]);
  assert.deepEqual((await buscar("alfa")).map((r) => r.tipo).sort(), ["cliente", "obra", "orcamento"]);
  assert.deepEqual(await buscar("a"), [], "menos de dois caracteres não busca");
  assert.deepEqual(await buscar("%"), [], "curinga digitado é texto");

  h.member("campo", orgA, "Pessoa de Campo", "member", permissions({ crm: { view: false, edit: false }, budgets: { view: false, edit: false } }));
  assert.deepEqual((await buscar("alfa", "campo")).map((r) => r.tipo), ["obra"]);
});
