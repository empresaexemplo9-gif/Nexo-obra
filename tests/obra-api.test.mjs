import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";

import { createHarness, orgA, orgB, params, permissions } from "./helpers/api-harness.mjs";

const h = await createHarness();
const etapas = await h.load("/app/api/projects/[projectId]/etapas/route.ts");
const etapa = await h.load("/app/api/projects/[projectId]/etapas/[stageId]/route.ts");
const medicoes = await h.load("/app/api/projects/[projectId]/medicoes/route.ts");
const medicao = await h.load("/app/api/projects/[projectId]/medicoes/[measurementId]/route.ts");
const resultado = await h.load("/app/api/projects/[projectId]/resultado/route.ts");
const cronograma = await h.load("/app/api/schedule/route.ts");
after(() => h.close());

beforeEach(() => h.reset());

const sql = (texto, ...valores) => h.db.sqlite.prepare(texto).run(...valores);
const um = (texto, ...valores) => h.db.sqlite.prepare(texto).get(...valores);
const json = async (response) => ({ status: response.status, body: response.status === 204 ? null : await response.json() });
const base = (projeto = "p-a") => `/api/projects/${projeto}`;

const painel = async (user = "owner", projeto = "p-a", org = orgA) => json(await etapas.GET(h.request(user, `${base(projeto)}/etapas`, { org }), params({ projectId: projeto })));
const criar = async (corpo, user = "owner", projeto = "p-a", org = orgA) => json(await etapas.POST(h.request(user, `${base(projeto)}/etapas`, { method: "POST", json: corpo, org }), params({ projectId: projeto })));
const editar = async (id, corpo, user = "owner", projeto = "p-a", org = orgA) => json(await etapa.PATCH(h.request(user, `${base(projeto)}/etapas/${id}`, { method: "PATCH", json: corpo, org }), params({ projectId: projeto, stageId: id })));
const excluir = async (id, revision, user = "owner", projeto = "p-a", org = orgA) => json(await etapa.DELETE(h.request(user, `${base(projeto)}/etapas/${id}?revision=${revision}`, { method: "DELETE", org }), params({ projectId: projeto, stageId: id })));
let chave = 0;
const medir = async (corpo, user = "owner", projeto = "p-a", org = orgA) => json(await medicoes.POST(h.request(user, `${base(projeto)}/medicoes`, { method: "POST", json: { measuredOn: "2026-02-10", clientKey: `chave-${chave += 1}-abcdef`, ...corpo }, org }), params({ projectId: projeto })));
const historico = async (user = "owner", projeto = "p-a", org = orgA) => json(await medicoes.GET(h.request(user, `${base(projeto)}/medicoes`, { org }), params({ projectId: projeto })));
const desfazer = async (id, user = "owner", projeto = "p-a", org = orgA) => json(await medicao.DELETE(h.request(user, `${base(projeto)}/medicoes/${id}`, { method: "DELETE", org }), params({ projectId: projeto, measurementId: id })));
const custo = async (user = "owner", projeto = "p-a", org = orgA) => json(await resultado.GET(h.request(user, `${base(projeto)}/resultado`, { org }), params({ projectId: projeto })));
const avancoDaObra = (projeto = "p-a") => um("SELECT progress_percent, progress FROM projects WHERE id = ?", projeto);
const auditorias = (acao) => um("SELECT COUNT(*) AS n FROM audit_events WHERE action = ?", acao).n;

function orcamento(id, { org = orgA, projeto = "p-a", status = "approved", direto = 0, total = 0, versao = 1, aprovadoEm = null } = {}) {
  sql("INSERT INTO budget_versions(id,organization_id,project_id,code,version,status,direct_cost_cents,total_cents,approved_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,0,0)", id, org, projeto, `ORC-${id}`, versao, status, direto, total, aprovadoEm);
}
function item(id, orc, { ordem = 0, descricao = id, qtd = 1, preco = 0, kind = "item", pai = null } = {}) {
  sql("INSERT INTO budget_items(id,budget_version_id,parent_item_id,sort_order,description,unit,quantity,unit_cost_cents,unit_price_cents,kind) VALUES (?,?,?,?,?,'un',?,0,?,?)", id, orc, pai, ordem, descricao, qtd, preco, kind);
}

test("cria, lista com avanço, edita com revisão e reordena etapas e marcos", async () => {
  const fundacao = await criar({ name: "Fundação", plannedStart: "2026-01-05", plannedEnd: "2026-01-30", plannedCents: 100000 });
  assert.equal(fundacao.status, 201);
  const estrutura = await criar({ name: "Estrutura", plannedStart: "2026-02-01", plannedEnd: "2026-02-28", plannedCents: 300000 });
  const marco = await criar({ name: "Entrega das chaves", kind: "milestone", plannedStart: "2026-01-01", plannedEnd: "2026-06-30", plannedCents: 999 });
  assert.equal(marco.status, 201);
  assert.equal((await criar({ name: "Datas trocadas", plannedStart: "2026-03-10", plannedEnd: "2026-03-01" })).status, 400);
  assert.equal((await criar({ name: "x" })).status, 400);
  assert.equal((await criar({ name: "Campo estranho", organizationId: orgB })).status, 400, "campo fora do contrato é recusado");

  let lista = (await painel()).body;
  assert.deepEqual(lista.stages.map((s) => [s.name, s.kind, s.position, s.plannedCents, s.executedPercent]), [
    ["Fundação", "stage", 0, 100000, 0], ["Estrutura", "stage", 1, 300000, 0], ["Entrega das chaves", "milestone", 2, 0, 0],
  ]);
  assert.equal(lista.stages[2].plannedStart, null, "marco é uma data só e não tem valor");
  assert.equal(lista.progressPercent, 0);
  assert.equal(lista.forecast.status, "sem_base");
  assert.equal(lista.approvedBudget, null);
  assert.equal(avancoDaObra().progress_percent, 0);

  const ok = await editar(fundacao.body.id, { revision: 1, name: "Fundação e baldrame", plannedCents: 120000 });
  assert.equal(ok.status, 200); assert.equal(ok.body.revision, 2);
  const defasada = await editar(fundacao.body.id, { revision: 1, name: "Outra aba" });
  assert.equal(defasada.status, 409); assert.equal(defasada.body.code, "stale_revision");
  assert.equal(auditorias("project_stage.updated"), 1, "edição recusada não deixa auditoria");
  assert.equal((await editar(fundacao.body.id, { revision: 2 })).status, 400, "sem campo para mudar");
  assert.equal((await editar(fundacao.body.id, { revision: 2, plannedEnd: "2025-12-01" })).status, 400);

  const ordem = [marco.body.id, fundacao.body.id, estrutura.body.id];
  const reordenar = (order) => etapas.PATCH(h.request("owner", `${base()}/etapas`, { method: "PATCH", json: { order } }), params({ projectId: "p-a" }));
  assert.equal((await reordenar(ordem)).status, 200);
  assert.equal((await reordenar(ordem.slice(0, 2))).status, 409, "lista incompleta não reordena");
  lista = (await painel()).body;
  assert.deepEqual(lista.stages.map((s) => s.name), ["Entrega das chaves", "Fundação e baldrame", "Estrutura"]);

  assert.equal((await excluir(estrutura.body.id, 9)).status, 409, "revisão defasada");
  assert.equal((await excluir(estrutura.body.id, 1)).status, 204);
  assert.equal((await painel()).body.stages.length, 2);
});

test("etapa e medição de outra empresa respondem 404 e nada vaza", async () => {
  const a = await criar({ name: "Fundação", plannedCents: 100000 });
  const m = await medir({ stageId: a.body.id, percent: 10 });
  assert.equal(m.status, 201);
  // Empresa B não enxerga a obra de A, nem pela rota da própria obra.
  assert.equal((await painel("owner-b", "p-a", orgB)).status, 404);
  assert.equal((await historico("owner-b", "p-a", orgB)).status, 404);
  assert.equal((await custo("owner-b", "p-a", orgB)).status, 404);
  assert.equal((await criar({ name: "Invasão" }, "owner-b", "p-a", orgB)).status, 404);
  assert.equal((await editar(a.body.id, { revision: 1, name: "Invasão" }, "owner-b", "p-a", orgB)).status, 404);
  // Etapa de A pedida dentro da obra de B: 404, e a medição não entra.
  assert.equal((await editar(a.body.id, { revision: 1, name: "Invasão" }, "owner-b", "p-b", orgB)).status, 404);
  assert.equal((await excluir(a.body.id, 1, "owner-b", "p-b", orgB)).status, 404);
  const invasao = await medir({ stageId: a.body.id, percent: 5 }, "owner-b", "p-b", orgB);
  assert.equal(invasao.status, 404); assert.equal(invasao.body.code, "stage_not_found");
  assert.equal((await desfazer(m.body.id, "owner-b", "p-b", orgB)).status, 404);
  assert.equal((await desfazer(m.body.id, "owner-b", "p-a", orgB)).status, 404);
  assert.equal(um("SELECT COUNT(*) AS n FROM project_measurements").n, 1);
  assert.equal(um("SELECT name FROM project_stages WHERE id = ?", a.body.id).name, "Fundação");
  // Etapa de outra obra da mesma empresa também não serve.
  sql("INSERT INTO projects(id,organization_id,code,name,type,kind,status,created_at,updated_at) VALUES ('p-a2',?,'ARQ-2','Casa Gama','work','work','active',0,0)", orgA);
  assert.equal((await medir({ stageId: a.body.id, percent: 5 }, "owner", "p-a2")).status, 404);
});

test("sem permissão responde 403; valor é dado de orçamento", async () => {
  const a = await criar({ name: "Fundação", plannedCents: 100000 });
  h.member("leitor", orgA, "Leitor", "member", permissions({ projects: { view: true, edit: false }, budgets: { view: false, edit: false }, purchases: { view: false, edit: false } }));
  h.member("fora", orgA, "Fora", "member", permissions({ projects: { view: false, edit: false } }));
  h.member("obras", orgA, "Mestre", "member", permissions({ budgets: { view: true, edit: false } }));
  assert.equal((await painel("fora")).status, 403);
  assert.equal((await historico("fora")).status, 403);
  assert.equal((await custo("fora")).status, 403);
  assert.equal((await criar({ name: "Sem permissão" }, "leitor")).status, 403);
  assert.equal((await editar(a.body.id, { revision: 1, name: "Mudei" }, "leitor")).status, 403);
  assert.equal((await excluir(a.body.id, 1, "leitor")).status, 403);
  assert.equal((await medir({ stageId: a.body.id, percent: 10 }, "leitor")).status, 403);
  const m = await medir({ stageId: a.body.id, percent: 10 });
  assert.equal((await desfazer(m.body.id, "leitor")).status, 403);

  const visto = (await painel("leitor")).body;
  assert.equal(visto.stages[0].plannedCents, null, "quem não lê Orçamentos não vê o valor previsto");
  assert.equal(visto.stages[0].measuredCents, null);
  assert.equal(visto.stages[0].executedPercent, 10);
  assert.equal(visto.canEdit, false);
  assert.equal(visto.schedule.totalPlannedCents, null);

  // Quem edita obra mas não edita orçamento cria etapa, sem mexer em valor.
  assert.equal((await criar({ name: "Com valor", plannedCents: 5000 }, "obras")).status, 403);
  assert.equal((await criar({ name: "Sem valor" }, "obras")).status, 201);
  const etapaAtual = um("SELECT revision FROM project_stages WHERE id = ?", a.body.id);
  assert.equal((await editar(a.body.id, { revision: etapaAtual.revision, plannedCents: 1 }, "obras")).status, 403);
  assert.equal((await editar(a.body.id, { revision: etapaAtual.revision, name: "Fundação rasa" }, "obras")).status, 200);
});

test("medição soma por etapa, nunca passa de 100 e atualiza o avanço da obra", async () => {
  const a = await criar({ name: "Fundação", plannedStart: "2026-01-05", plannedEnd: "2026-01-30", plannedCents: 100000 });
  const b = await criar({ name: "Estrutura", plannedStart: "2026-02-01", plannedEnd: "2026-02-28", plannedCents: 300000 });
  const m1 = await medir({ stageId: a.body.id, percent: 60, measuredOn: "2026-01-20", note: "Sapatas concretadas" });
  assert.equal(m1.status, 201);
  assert.equal(m1.body.stage.executedPercent, 60);
  assert.equal(m1.body.progressPercent, 15, "100000 × 60 ÷ 400000");
  assert.deepEqual({ ...avancoDaObra() }, { progress_percent: 15, progress: 15 });

  const demais = await medir({ stageId: a.body.id, percent: 40.01 });
  assert.equal(demais.status, 409); assert.equal(demais.body.code, "measurement_over_100");
  assert.match(demais.body.error, /Restam 40/);
  assert.equal(auditorias("project_measurement.created"), 1, "medição recusada não deixa auditoria");
  assert.equal((await medir({ stageId: a.body.id, percent: 40 })).status, 201);
  assert.equal((await medir({ stageId: a.body.id, percent: 0.01 })).status, 409, "etapa fechada em 100");
  assert.equal((await medir({ stageId: b.body.id, percent: 25 })).status, 201);
  // (100000 × 100 + 300000 × 25) ÷ 400000 = 43,75 → 44
  assert.equal(avancoDaObra().progress_percent, 44);

  assert.equal((await medir({ stageId: b.body.id, percent: 0 })).status, 400);
  assert.equal((await medir({ stageId: b.body.id, percent: 101 })).status, 400);
  assert.equal((await medir({ stageId: b.body.id, percent: 1.234 })).status, 400, "até duas casas");
  assert.equal((await medir({ stageId: b.body.id, percent: 5, measuredOn: "2999-01-01" })).status, 400, "data futura");
  assert.equal((await medir({ stageId: b.body.id, percent: 5, clientKey: "curta" })).status, 400);

  const lista = (await painel()).body;
  assert.deepEqual(lista.stages.map((s) => [s.executedPercent, s.measuredCents, s.situation]), [[100, 100000, "concluida"], [25, 75000, "atrasada"]]);
  assert.equal(lista.progressPercent, 43.75);
  assert.equal(lista.measurementCount, 3);
  assert.equal(lista.forecast.status, "prevista");
  assert.deepEqual(lista.schedule.months.slice(0, 2).map((m) => [m.month, m.plannedCents, m.actualCents]), [["2026-01", 100000, 60000], ["2026-02", 300000, 115000]]);

  const h1 = (await historico()).body;
  assert.equal(h1.measurements.length, 3);
  assert.equal(h1.measurements.find((m) => m.id === m1.body.id).note, "Sapatas concretadas");
  assert.equal(h1.measurements.find((m) => m.id === m1.body.id).authorName, "Ana Dona");
  assert.equal(h1.measurements.find((m) => m.id === m1.body.id).removable, false, "só a última da etapa pode ser desfeita");

  // Etapa com medição não é excluída: o histórico não some em silêncio.
  const comMedicao = await excluir(b.body.id, 1);
  assert.equal(comMedicao.status, 409); assert.equal(comMedicao.body.code, "stage_has_measurements");
  assert.equal(um("SELECT COUNT(*) AS n FROM project_stages").n, 2);
  // Mudar o valor de uma etapa muda o peso e, com ele, o avanço da obra.
  assert.equal((await editar(b.body.id, { revision: 1, plannedCents: 100000 })).status, 200);
  assert.equal(avancoDaObra().progress_percent, 63, "(100 + 25) ÷ 2 = 62,5");
});

test("avanço com pesos iguais quando nenhuma etapa tem valor, e marco não pesa", async () => {
  sql("UPDATE projects SET progress_percent = 37, progress = 37 WHERE id = 'p-a'");
  const a = await criar({ name: "Demolição" });
  const b = await criar({ name: "Alvenaria" });
  const marco = await criar({ name: "Vistoria", kind: "milestone", plannedEnd: "2026-03-01" });
  assert.equal(avancoDaObra().progress_percent, 37, "antes da primeira medição o avanço informado à mão continua");
  await medir({ stageId: a.body.id, percent: 100 });
  assert.equal(avancoDaObra().progress_percent, 50);
  await medir({ stageId: marco.body.id, percent: 100 });
  assert.equal(avancoDaObra().progress_percent, 50, "marco atingido não mexe no avanço");
  await medir({ stageId: b.body.id, percent: 50 });
  assert.equal(avancoDaObra().progress_percent, 75);
});

test("clientKey repetido não mede duas vezes", async () => {
  const a = await criar({ name: "Fundação" });
  const corpo = { stageId: a.body.id, percent: 30, clientKey: "medicao-repetida-1" };
  const primeira = await medir(corpo);
  assert.equal(primeira.status, 201); assert.equal(primeira.body.created, true);
  const segunda = await medir(corpo);
  assert.equal(segunda.status, 200); assert.equal(segunda.body.created, false);
  assert.equal(segunda.body.id, primeira.body.id);
  assert.equal(segunda.body.stage.executedPercent, 30);
  assert.equal(um("SELECT COUNT(*) AS n, SUM(percent) AS soma FROM project_measurements").soma, 30);
  assert.equal(auditorias("project_measurement.created"), 1);
  const outra = await medir({ ...corpo, percent: 31 });
  assert.equal(outra.status, 409); assert.equal(outra.body.code, "client_key_reused");
  // A chave é única por empresa: a empresa B usa a mesma sem esbarrar em A.
  sql("INSERT INTO project_stages(id,organization_id,project_id,position,name) VALUES ('etapa-b',?,'p-b',0,'Fundação B')", orgB);
  const emB = await medir({ ...corpo, stageId: "etapa-b" }, "owner-b", "p-b", orgB);
  assert.equal(emB.status, 201);
});

test("desfazer vale só para a última medição da etapa, com auditoria", async () => {
  const a = await criar({ name: "Fundação" });
  const m1 = await medir({ stageId: a.body.id, percent: 20, measuredOn: "2026-01-10" });
  const m2 = await medir({ stageId: a.body.id, percent: 30, measuredOn: "2026-01-20" });
  const m3 = await medir({ stageId: a.body.id, percent: 10, measuredOn: "2026-01-20" });
  assert.equal(avancoDaObra().progress_percent, 60);
  for (const anterior of [m1, m2]) {
    const recusa = await desfazer(anterior.body.id);
    assert.equal(recusa.status, 409); assert.equal(recusa.body.code, "measurement_not_last");
  }
  assert.equal(auditorias("project_measurement.deleted"), 0);
  const feito = await desfazer(m3.body.id);
  assert.equal(feito.status, 200); assert.equal(feito.body.progressPercent, 50);
  const registro = um("SELECT metadata_json FROM audit_events WHERE action = 'project_measurement.deleted'");
  assert.deepEqual(JSON.parse(registro.metadata_json), { projectId: "p-a", stageId: a.body.id, measuredOn: "2026-01-20", percent: 10, authorName: "Ana Dona" });
  assert.equal((await desfazer(m3.body.id)).status, 404);
  assert.equal((await desfazer(m2.body.id)).status, 200);
  assert.equal((await desfazer(m1.body.id)).status, 200);
  assert.equal(avancoDaObra().progress_percent, 0, "sem medição, o avanço medido volta a zero");
  assert.equal((await excluir(a.body.id, 1)).status, 204, "sem medição a etapa pode sair");
});

test("gera etapas dos grupos do orçamento aprovado, sem duplicar", async () => {
  orcamento("orc-ok");
  item("g1", "orc-ok", { ordem: 0, descricao: "Serviços preliminares", kind: "group" });
  item("g1-a", "orc-ok", { ordem: 1, qtd: 2, preco: 15000, pai: "g1" });
  item("g1-b", "orc-ok", { ordem: 2, qtd: 1.5, preco: 3333, pai: "g1" });
  item("g2", "orc-ok", { ordem: 3, descricao: "Fundação", kind: "group" });
  item("g2-a", "orc-ok", { ordem: 4, qtd: 10, preco: 20000, pai: "g2" });
  item("solto", "orc-ok", { ordem: 5, qtd: 1, preco: 700 });
  const visto = (await painel()).body;
  assert.equal(visto.approvedBudget.id, "orc-ok");

  const gerar = await criar({ fromBudgetId: "orc-ok" });
  assert.equal(gerar.status, 201); assert.equal(gerar.body.created, 3);
  const lista = (await painel()).body;
  // 2 × 15000 + ROUND(1,5 × 3333 = 4999,5) = 30000 + 5000
  assert.deepEqual(lista.stages.map((s) => [s.name, s.plannedCents, s.fromBudget, s.position]), [
    ["Serviços preliminares", 35000, true, 0], ["Fundação", 200000, true, 1], ["Itens sem etapa no orçamento", 700, true, 2],
  ]);
  assert.equal(um("SELECT budget_item_id FROM project_stages WHERE name = 'Fundação'").budget_item_id, "g2");
  const repetir = await criar({ fromBudgetId: "orc-ok" });
  assert.equal(repetir.status, 409); assert.equal(repetir.body.code, "stages_already_generated");
  assert.equal(um("SELECT COUNT(*) AS n FROM project_stages").n, 3);
  assert.equal(auditorias("project_stage.generated_from_budget"), 1);
});

test("orçamento sem grupos vira uma etapa; não aprovado, de outra obra ou de outra empresa é recusado", async () => {
  orcamento("orc-plano");
  item("i1", "orc-plano", { qtd: 3, preco: 10000 });
  item("i2", "orc-plano", { ordem: 1, qtd: 1, preco: 5000 });
  const unica = await criar({ fromBudgetId: "orc-plano" });
  assert.equal(unica.status, 201); assert.equal(unica.body.created, 1);
  assert.deepEqual((await painel()).body.stages.map((s) => [s.name, s.plannedCents]), [["Orçamento ORC-orc-plano v1", 35000]]);
  assert.equal((await criar({ fromBudgetId: "orc-plano" })).status, 409);

  orcamento("orc-rascunho", { status: "draft" });
  const rascunho = await criar({ fromBudgetId: "orc-rascunho" });
  assert.equal(rascunho.status, 409); assert.equal(rascunho.body.code, "budget_not_approved");

  sql("INSERT INTO projects(id,organization_id,code,name,type,kind,status,created_at,updated_at) VALUES ('p-a2',?,'ARQ-2','Casa Gama','work','work','active',0,0)", orgA);
  orcamento("orc-outra-obra", { projeto: "p-a2" });
  const outraObra = await criar({ fromBudgetId: "orc-outra-obra" });
  assert.equal(outraObra.status, 409); assert.equal(outraObra.body.code, "budget_other_project");

  orcamento("orc-b", { org: orgB, projeto: "p-b" });
  assert.equal((await criar({ fromBudgetId: "orc-b" })).status, 404, "orçamento de outra empresa não existe para esta");
  assert.equal((await criar({ fromBudgetId: "nao-existe" })).status, 404);
  assert.equal(um("SELECT COUNT(*) AS n FROM project_stages").n, 1);

  h.member("obras", orgA, "Mestre", "member", permissions({ budgets: { view: false, edit: false } }));
  orcamento("orc-novo", { versao: 2 });
  assert.equal((await criar({ fromBudgetId: "orc-novo" }, "obras")).status, 403, "gerar do orçamento exige ler Orçamentos");
});

test("previsto × realizado de custo: orçamento aprovado mais recente, compras fechadas e avanço medido", async () => {
  let r = (await custo()).body;
  assert.deepEqual(r.budget, { approved: null, reason: "Esta obra ainda não tem orçamento aprovado." }, "sem aprovado o previsto é nulo, com motivo");
  assert.deepEqual(r.purchases, { committedCents: 0, committedCount: 0, committedWithoutValue: 0, toBuyCount: 0 });
  assert.equal(r.physical.progressPercent, null, "sem etapa não há avanço medido");
  assert.equal(r.directCostBalanceCents, null);

  orcamento("orc-1", { direto: 500000, total: 650000, aprovadoEm: "2026-01-10T12:00:00.000Z" });
  orcamento("orc-2", { direto: 800000, total: 1000000, versao: 2, aprovadoEm: "2026-02-10T12:00:00.000Z" });
  orcamento("orc-3", { direto: 1, total: 1, versao: 3, status: "draft" });
  orcamento("orc-b", { org: orgB, projeto: "p-b", direto: 7, total: 7, aprovadoEm: "2026-03-01T12:00:00.000Z" });
  const pedido = (id, numero, status, total, { org = orgA, projeto = "p-a" } = {}) =>
    sql("INSERT INTO purchase_requests(id,organization_id,number,project_id,title,status,purchased_total_cents,created_by_name) VALUES (?,?,?,?,?,?,?,'Ana')", id, org, numero, projeto, `Pedido ${numero}`, status, total);
  pedido("pc-1", 1, "comprado", 120000);
  pedido("pc-2", 2, "em_entrega", 80000);
  pedido("pc-3", 3, "entregue", 50000);
  pedido("pc-4", 4, "a_orcar", null);
  pedido("pc-5", 5, "a_comprar", null);
  pedido("pc-6", 6, "cancelado", 999999);
  pedido("pc-7", 7, "comprado", null);
  pedido("pc-8", 8, "comprado", 444444, { projeto: null });
  pedido("pc-b", 1, "comprado", 333333, { org: orgB, projeto: "p-b" });
  const a = await criar({ name: "Fundação", plannedCents: 100000 });
  await criar({ name: "Estrutura", plannedCents: 300000 });
  await medir({ stageId: a.body.id, percent: 50 });

  r = (await custo()).body;
  assert.deepEqual(r.budget.approved, { id: "orc-2", code: "ORC-orc-2", version: 2, directCostCents: 800000, totalCents: 1000000, approvedAt: "2026-02-10T12:00:00.000Z" });
  assert.deepEqual(r.purchases, { committedCents: 250000, committedCount: 4, committedWithoutValue: 1, toBuyCount: 2 });
  assert.equal(r.directCostBalanceCents, 550000);
  assert.deepEqual(r.physical, { stages: 2, measurements: 1, progressPercent: 12.5, plannedCents: 400000, measuredCents: 50000 });

  h.member("leitor", orgA, "Leitor", "member", permissions({ budgets: { view: false, edit: false }, purchases: { view: false, edit: false } }));
  const restrito = (await custo("leitor")).body;
  assert.equal(restrito.budget, null, "sem ler Orçamentos o bloco vem nulo");
  assert.equal(restrito.purchases, null);
  assert.equal(restrito.directCostBalanceCents, null);
  assert.equal(restrito.physical.progressPercent, 12.5);
  assert.equal(restrito.physical.measuredCents, null);
});

test("cronograma acrescenta caminho crítico e folga por projeto e põe tarefa sem prazo no fim", async () => {
  const tarefa = (id, titulo, { projeto = "p-a", org = orgA, pai = null, inicio = null, prazo = null, minutos = 0 } = {}) =>
    sql("INSERT INTO tasks(id,organization_id,project_id,title,parent_task_id,starts_at,due_at,estimated_minutes,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,0,0)", id, org, projeto, titulo, pai, inicio, prazo, minutos);
  // Segunda 02/03/2026 ao meio-dia UTC = mesma data em São Paulo.
  tarefa("t-sem", "Sem prazo");
  tarefa("t-a", "Locação", { inicio: "2026-03-02T12:00:00.000Z", prazo: "2026-03-04T12:00:00.000Z" });
  tarefa("t-b", "Escavação", { pai: "t-a", inicio: "2026-03-05T12:00:00.000Z", prazo: "2026-03-11T12:00:00.000Z" });
  tarefa("t-c", "Tapume", { pai: "t-a", inicio: "2026-03-05T12:00:00.000Z", prazo: "2026-03-06T12:00:00.000Z" });
  tarefa("t-outra", "Da empresa B", { projeto: "p-b", org: orgB, prazo: "2026-01-01T12:00:00.000Z" });
  const { status, body } = await json(await cronograma.GET(h.request("owner", "/api/schedule")));
  assert.equal(status, 200);
  assert.deepEqual(body.tasks.map((t) => t.id), ["t-a", "t-c", "t-b", "t-sem"], "por prazo, e sem prazo por último");
  const por = Object.fromEntries(body.tasks.map((t) => [t.id, t]));
  // Contrato antigo preservado.
  for (const campo of ["id", "projectId", "projectName", "title", "status", "priority", "assigneeName", "parentTaskId", "startsAt", "dueAt", "estimatedMinutes"]) assert.ok(Object.hasOwn(por["t-a"], campo), campo);
  assert.ok(!Object.hasOwn(por["t-a"], "description"));
  // A(3) → B(5) e A → C(2): fim em 11/03; C tem 3 dias úteis de folga.
  assert.deepEqual([por["t-a"].critical, por["t-b"].critical, por["t-c"].critical], [true, true, false]);
  assert.deepEqual([por["t-a"].slackDays, por["t-b"].slackDays, por["t-c"].slackDays], [0, 0, 3]);
  assert.equal(por["t-b"].earlyStart, "2026-03-05"); assert.equal(por["t-b"].earlyFinish, "2026-03-11");
  assert.equal(por["t-sem"].durationSource, "minimo");
  assert.equal(por["t-sem"].critical, false);
  assert.deepEqual(body.projects, [{ projectId: "p-a", start: "2026-03-02", finish: "2026-03-11", durationDays: 8, criticalCount: 2, hasCycle: false }]);
  assert.equal(body.truncated, false);

  h.member("fora", orgA, "Fora", "member", permissions({ schedule: { view: false, edit: false } }));
  assert.equal((await cronograma.GET(h.request("fora", "/api/schedule"))).status, 403);
});
