import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";

import ExcelJS from "exceljs";

import { createHarness, orgA, orgB, params, permissions } from "./helpers/api-harness.mjs";

const h = await createHarness();
const lista = await h.load("/app/api/budgets/route.ts");
const versao = await h.load("/app/api/budgets/[budgetId]/route.ts");
const itens = await h.load("/app/api/budgets/[budgetId]/items/route.ts");
const umItem = await h.load("/app/api/budgets/[budgetId]/items/[itemId]/route.ts");
const ordem = await h.load("/app/api/budgets/[budgetId]/items/order/route.ts");
const copia = await h.load("/app/api/budgets/[budgetId]/copy/route.ts");
const relatorio = await h.load("/app/api/budgets/[budgetId]/report/route.ts");
const analise = await h.load("/app/api/budgets/[budgetId]/analysis/route.ts");
const comparacao = await h.load("/app/api/budgets/[budgetId]/compare/route.ts");
const planilha = await h.load("/app/api/budgets/[budgetId]/xlsx/route.ts");
const goinfra = await h.load("/app/api/budgets/goinfra/route.ts");
after(() => h.close());

const projetoA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", projetoA2 = "aaaaaaaa-aaaa-4aaa-8aaa-bbbbbbbbbbbb", projetoB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  h.reset();
  const db = h.db.sqlite;
  const projeto = (id, org, code, name) => db.prepare("INSERT INTO projects(id,organization_id,code,name,type,kind,status,created_at,updated_at) VALUES (?,?,?,?,'work','work','active',0,0)").run(id, org, code, name);
  projeto(projetoA, orgA, "OBR-1", "Casa Alfa"); projeto(projetoA2, orgA, "OBR-2", "Casa Gama"); projeto(projetoB, orgB, "OBR-1", "Galpão Beta");
  h.member("leitor", orgA, "Leitor", "member", permissions({ budgets: { view: true, edit: false } }));
  h.member("sem-acesso", orgA, "Sem acesso", "member", permissions({ budgets: { view: false, edit: false } }));
});

const json = async (pendente) => { const response = await pendente; return { status: response.status, body: await response.json() }; };
const pedir = (user, path, opcoes = {}) => h.request(user, path, opcoes);
const criar = (corpo, user = "owner", org = orgA) => json(lista.POST(pedir(user, "/api/budgets", { method: "POST", json: corpo, org })));
const orcamento = async (code = "ORC-1", extra = {}) => (await criar({ projectId: projetoA, code, ...extra })).body.budget;
const incluir = (id, items, user = "owner", org = orgA) => json(itens.POST(pedir(user, `/api/budgets/${id}/items`, { method: "POST", json: { items }, org }), params({ budgetId: id })));
const ler = (id, user = "owner", org = orgA) => json(itens.GET(pedir(user, `/api/budgets/${id}/items`, { org }), params({ budgetId: id })));
const cabecalho = async (id) => (await json(versao.GET(pedir("owner", `/api/budgets/${id}`), params({ budgetId: id })))).body.budget;
const mudar = (id, corpo, user = "owner", org = orgA) => json(versao.PATCH(pedir(user, `/api/budgets/${id}`, { method: "PATCH", json: corpo, org }), params({ budgetId: id })));
const editar = (id, itemId, corpo, user = "owner", org = orgA) => json(umItem.PATCH(pedir(user, `/api/budgets/${id}/items/${itemId}`, { method: "PATCH", json: corpo, org }), params({ budgetId: id, itemId })));
const excluir = (id, itemId, user = "owner", org = orgA) => json(umItem.DELETE(pedir(user, `/api/budgets/${id}/items/${itemId}`, { method: "DELETE", org }), params({ budgetId: id, itemId })));
const copiar = (id, user = "owner", org = orgA) => json(copia.POST(pedir(user, `/api/budgets/${id}/copy`, { method: "POST", org }), params({ budgetId: id })));
const auditorias = (action) => h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = ?").get(action).n;
const meioCentavo = { description: "Areia", unit: "m³", quantity: 0.5, unitCostCents: 101, unitPriceCents: 101 };

// ── 1. Arredondamento ─────────────────────────────────────────────────────────────────

test("total é a soma das linhas já arredondadas: 3 × (0,5 × R$ 1,01) = R$ 1,53", async () => {
  const b = await orcamento();
  const { status, body } = await incluir(b.id, [meioCentavo, { ...meioCentavo, description: "Brita" }, { ...meioCentavo, description: "Seixo" }]);
  assert.equal(status, 201);
  assert.deepEqual(body.items.map((i) => i.totalCents), [51, 51, 51]);
  const gravado = await cabecalho(b.id);
  assert.equal(gravado.totalCents, 153, "antes saía 152: ROUND(151,5)");
  assert.equal(gravado.directCostCents, 153);
  assert.equal(gravado.totalCents, body.items.reduce((s, i) => s + i.totalCents, 0));
});

test("a mesma regra vale na reprecificação, na cópia e no relatório", async () => {
  const b = await orcamento();
  // Preço automático: custo 101 × 1,00 = 101.
  await incluir(b.id, [1, 2, 3].map((n) => ({ description: `Linha ${n}`, quantity: 0.5, unitCostCents: 101 })));
  const reprecificado = await mudar(b.id, { bdiPercent: 100 });
  assert.equal(reprecificado.status, 200);
  assert.equal(reprecificado.body.budget.totalCents, 303, "3 × round(0,5 × 202)");
  assert.equal(reprecificado.body.budget.directCostCents, 153);
  await mudar(b.id, { bdiPercent: 0 });
  assert.equal((await cabecalho(b.id)).totalCents, 153);

  // Cabeçalho antigo, gravado pela regra anterior: a cópia nasce já corrigida.
  h.db.sqlite.prepare("UPDATE budget_versions SET total_cents = 152, direct_cost_cents = 152 WHERE id = ?").run(b.id);
  const nova = await copiar(b.id);
  assert.equal(nova.status, 201);
  assert.equal(nova.body.budget.totalCents, 153);
  assert.equal(nova.body.budget.directCostCents, 153);

  const html = await (await relatorio.GET(pedir("owner", `/api/budgets/${b.id}/report`), params({ budgetId: b.id }))).text();
  assert.match(html, /Total: <strong>R\$\s1,53<\/strong>/);
  assert.equal(html.match(/R\$\s0,51/g).length, 3);
});

// ── 2. Numeração de versão ────────────────────────────────────────────────────────────

test("versão conta por código dentro da obra; código de outra obra é recusado", async () => {
  const v1 = await criar({ projectId: projetoA, code: "ORC-1" });
  const v2 = await criar({ projectId: projetoA, code: "ORC-1" });
  assert.deepEqual([v1.body.budget.version, v2.body.budget.version], [1, 2]);
  const outraObra = await criar({ projectId: projetoA2, code: "ORC-1" });
  assert.equal(outraObra.status, 409, "antes virava a 'versão 3' de uma obra diferente");
  assert.equal(outraObra.body.code, "budget_code_in_use");
  assert.equal((await criar({ projectId: projetoA2, code: "ORC-2" })).body.budget.version, 1);
  // Outra empresa tem numeração própria para o mesmo código.
  const deB = await criar({ projectId: projetoB, code: "ORC-1" }, "owner-b", orgB);
  assert.equal(deB.status, 201);
  assert.equal(deB.body.budget.version, 1);
  // A cópia continua na mesma obra e segue a contagem.
  const copiada = await copiar(v1.body.budget.id);
  assert.equal(copiada.body.budget.version, 3);
  assert.equal(copiada.body.budget.projectId, projetoA);
  const obras = h.db.sqlite.prepare("SELECT COUNT(DISTINCT project_id) AS n FROM budget_versions WHERE organization_id = ? AND code = 'ORC-1'").get(orgA).n;
  assert.equal(obras, 1);
});

// ── 3. Editar e excluir item ──────────────────────────────────────────────────────────

test("edita item do rascunho, recalcula o total e audita", async () => {
  const b = await orcamento("ORC-1", { bdiPercent: 20 });
  const { body } = await incluir(b.id, [{ description: "Alvenaria", unit: "m²", quantity: 10, unitCostCents: 5000 }, { description: "Reboco", quantity: 2, unitCostCents: 1000, unitPriceCents: 1500 }]);
  const [alvenaria, reboco] = body.items;
  assert.equal(alvenaria.unitPriceCents, 6000, "automático: custo × 1,20");
  const editado = await editar(b.id, alvenaria.id, { description: "Alvenaria de vedação", quantity: 12.5, unitCostCents: 6000, costType: "material", calcMemory: "2 × (3,50 + 2,75)", code: "ALV-01" });
  assert.equal(editado.status, 200);
  assert.deepEqual(
    [editado.body.item.description, editado.body.item.quantity, editado.body.item.unitCostCents, editado.body.item.unitPriceCents, editado.body.item.totalCents, editado.body.item.costType, editado.body.item.calcMemory, editado.body.item.code],
    ["Alvenaria de vedação", 12.5, 6000, 7200, 90000, "material", "2 × (3,50 + 2,75)", "ALV-01"],
  );
  assert.equal((await cabecalho(b.id)).totalCents, 90000 + 3000);
  assert.equal((await cabecalho(b.id)).directCostCents, 75000 + 2000);
  // Preço digitado à mão não acompanha o custo; null devolve ao automático.
  assert.equal((await editar(b.id, reboco.id, { unitCostCents: 2000 })).body.item.unitPriceCents, 1500);
  assert.equal((await editar(b.id, reboco.id, { unitPriceCents: null })).body.item.unitPriceCents, 2400);
  assert.equal((await editar(b.id, reboco.id, { unitPriceCents: 999 })).body.item.unitPriceCents, 999);
  assert.equal(auditorias("budget.item_updated"), 4);
});

test("edição valida entrada e não aceita campo desconhecido nem total do navegador", async () => {
  const b = await orcamento();
  const [item] = (await incluir(b.id, [{ description: "Piso", quantity: 1, unitCostCents: 100 }])).body.items;
  assert.equal((await editar(b.id, item.id, {})).status, 400);
  assert.equal((await editar(b.id, item.id, { quantity: -1 })).status, 400);
  assert.equal((await editar(b.id, item.id, { unitCostCents: 10.5 })).status, 400);
  assert.equal((await editar(b.id, item.id, { totalCents: 1 })).status, 400);
  assert.equal((await editar(b.id, item.id, { costType: "brinde" })).status, 400);
  assert.equal((await editar(b.id, "nao-existe", { quantity: 2 })).status, 404);
  assert.equal((await cabecalho(b.id)).totalCents, 100);
});

test("exclui item do rascunho e recalcula; item de outra versão não é alcançado", async () => {
  const b = await orcamento(), outro = await orcamento("ORC-2");
  const [a, c] = (await incluir(b.id, [{ description: "Piso", quantity: 2, unitCostCents: 100 }, { description: "Rodapé", quantity: 1, unitCostCents: 50 }])).body.items;
  const [alheio] = (await incluir(outro.id, [{ description: "Telha", quantity: 1, unitCostCents: 900 }])).body.items;
  assert.equal((await excluir(b.id, alheio.id)).status, 404, "o item precisa ser desta versão");
  const resposta = await excluir(b.id, a.id);
  assert.equal(resposta.status, 200);
  assert.deepEqual(resposta.body.items.map((i) => i.id), [c.id]);
  assert.deepEqual([(await cabecalho(b.id)).totalCents, (await cabecalho(b.id)).itemCount], [50, 1]);
  assert.equal((await cabecalho(outro.id)).totalCents, 900);
  assert.equal(auditorias("budget.item_removed"), 1);
  assert.equal((await excluir(b.id, a.id)).status, 404);
});

test("item: outra empresa recebe 404, quem só vê recebe 403 e orçamento enviado responde 409", async () => {
  const b = await orcamento();
  const [item] = (await incluir(b.id, [{ description: "Piso", quantity: 2, unitCostCents: 100 }])).body.items;
  assert.equal((await editar(b.id, item.id, { quantity: 9 }, "owner-b", orgB)).status, 404);
  assert.equal((await excluir(b.id, item.id, "owner-b", orgB)).status, 404);
  assert.equal((await editar(b.id, item.id, { quantity: 9 }, "leitor")).status, 403);
  assert.equal((await excluir(b.id, item.id, "leitor")).status, 403);
  assert.equal((await incluir(b.id, [{ description: "Invasão", quantity: 1 }], "owner-b", orgB)).status, 404);
  assert.equal((await incluir(b.id, [{ description: "Sem permissão", quantity: 1 }], "leitor")).status, 403);

  assert.equal((await mudar(b.id, { status: "sent" })).status, 200);
  for (const resposta of [await editar(b.id, item.id, { quantity: 9 }), await excluir(b.id, item.id), await incluir(b.id, [{ description: "Tarde demais", quantity: 1 }])]) {
    assert.equal(resposta.status, 409);
    assert.equal(resposta.body.code, "budget_locked");
  }
  const reordenar = await json(ordem.PUT(pedir("owner", `/api/budgets/${b.id}/items/order`, { method: "PUT", json: { ids: [item.id] } }), params({ budgetId: b.id })));
  assert.equal(reordenar.status, 409);
  const gravado = h.db.sqlite.prepare("SELECT quantity FROM budget_items WHERE id = ?").get(item.id);
  assert.equal(gravado.quantity, 2);
  assert.equal((await cabecalho(b.id)).totalCents, 200);
});

test("o status é conferido dentro do UPDATE e do DELETE, não só na leitura anterior", async () => {
  const b = await orcamento();
  const [item] = (await incluir(b.id, [{ description: "Piso", quantity: 2, unitCostCents: 100 }])).body.items;
  // Simula o envio entre a leitura da rota e a escrita: a primeira consulta de status ainda
  // vê rascunho, e a versão é enviada antes do lote.
  const real = h.db.batch.bind(h.db);
  const enviarAntes = () => { h.db.batch = async (statements) => { h.db.sqlite.prepare("UPDATE budget_versions SET status = 'sent' WHERE id = ?").run(b.id); h.db.batch = real; return real(statements); }; };
  enviarAntes();
  const edicao = await editar(b.id, item.id, { quantity: 9 });
  assert.equal(edicao.status, 409);
  assert.equal(h.db.sqlite.prepare("SELECT quantity FROM budget_items WHERE id = ?").get(item.id).quantity, 2);
  h.db.sqlite.prepare("UPDATE budget_versions SET status = 'draft' WHERE id = ?").run(b.id);
  enviarAntes();
  assert.equal((await excluir(b.id, item.id)).status, 409);
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM budget_items WHERE id = ?").get(item.id).n, 1);
});

// ── 4. Etapas ─────────────────────────────────────────────────────────────────────────

test("etapas agrupam itens, somam subtotal e nunca entram no total", async () => {
  const b = await orcamento();
  const [fundacao] = (await incluir(b.id, [{ kind: "group", description: "Fundação", unitCostCents: 99999, unitPriceCents: 99999, quantity: 50 }])).body.items;
  assert.deepEqual([fundacao.kind, fundacao.totalCents, fundacao.subtotalCents, fundacao.itemCount], ["group", 0, 0, 0]);
  assert.equal((await cabecalho(b.id)).totalCents, 0, "valor mandado numa etapa é descartado");
  const { body } = await incluir(b.id, [
    { description: "Estaca", quantity: 4, unitCostCents: 1000, parentItemId: fundacao.id, costType: "terceiros", calcMemory: "4 pilares" },
    { description: "Bloco", quantity: 0.5, unitCostCents: 101, parentItemId: fundacao.id },
    { description: "Limpeza", quantity: 1, unitCostCents: 300 },
  ]);
  const grupo = body.items.find((i) => i.id === fundacao.id);
  assert.deepEqual([grupo.subtotalCents, grupo.costSubtotalCents, grupo.itemCount], [4051, 4051, 2]);
  assert.deepEqual(body.items.map((i) => [i.description, i.parentItemId === fundacao.id]), [["Fundação", false], ["Estaca", true], ["Bloco", true], ["Limpeza", false]]);
  const estaca = body.items[1];
  assert.deepEqual([estaca.kind, estaca.costType, estaca.calcMemory], ["item", "terceiros", "4 pilares"]);
  const gravado = await cabecalho(b.id);
  assert.deepEqual([gravado.totalCents, gravado.itemCount], [4351, 3], "a etapa não conta como item");
  assert.deepEqual((await ler(b.id)).body.items, body.items);
});

test("item só entra em etapa da mesma versão; etapa não vira item nem recebe valores", async () => {
  const b = await orcamento(), outro = await orcamento("ORC-2");
  const [etapa] = (await incluir(b.id, [{ kind: "group", description: "Estrutura" }])).body.items;
  const [etapaAlheia] = (await incluir(outro.id, [{ kind: "group", description: "Cobertura" }])).body.items;
  const [viga, pilar] = (await incluir(b.id, [{ description: "Viga", quantity: 1, unitCostCents: 100 }, { description: "Pilar", quantity: 1, unitCostCents: 200 }])).body.items.slice(1);
  assert.equal((await incluir(b.id, [{ description: "Laje", quantity: 1, parentItemId: etapaAlheia.id }])).status, 400);
  assert.equal((await editar(b.id, viga.id, { parentItemId: etapaAlheia.id })).body.code, "invalid_parent");
  assert.equal((await editar(b.id, viga.id, { parentItemId: pilar.id })).status, 400, "item comum não é etapa");
  const movido = await editar(b.id, viga.id, { parentItemId: etapa.id });
  assert.equal(movido.status, 200);
  assert.equal(movido.body.item.parentItemId, etapa.id);
  assert.equal(movido.body.items.find((i) => i.id === etapa.id).subtotalCents, 100);
  assert.equal((await editar(b.id, viga.id, { parentItemId: null })).body.item.parentItemId, null);
  assert.equal((await editar(b.id, etapa.id, { unitPriceCents: 500 })).body.code, "invalid_group_field");
  assert.equal((await editar(b.id, etapa.id, { description: "Superestrutura" })).body.item.description, "Superestrutura");
  assert.equal((await cabecalho(b.id)).totalCents, 300);
});

test("excluir etapa solta os itens em vez de apagá-los", async () => {
  const b = await orcamento();
  const [etapa] = (await incluir(b.id, [{ kind: "group", description: "Acabamento" }])).body.items;
  await incluir(b.id, [{ description: "Pintura", quantity: 10, unitCostCents: 100, parentItemId: etapa.id }, { description: "Piso", quantity: 1, unitCostCents: 500, parentItemId: etapa.id }]);
  const resposta = await excluir(b.id, etapa.id);
  assert.equal(resposta.status, 200);
  assert.equal(resposta.body.releasedItems, 2);
  assert.deepEqual(resposta.body.items.map((i) => [i.description, i.parentItemId]), [["Pintura", null], ["Piso", null]]);
  assert.equal((await cabecalho(b.id)).totalCents, 1500);
});

test("reordena as linhas num lote só e por sortOrder direto", async () => {
  const b = await orcamento();
  const [a, c, d] = (await incluir(b.id, ["A", "B", "C"].map((n) => ({ description: `Item ${n}`, quantity: 1, unitCostCents: 100 })))).body.items;
  const pedido = (ids, user = "owner", org = orgA) => json(ordem.PUT(pedir(user, `/api/budgets/${b.id}/items/order`, { method: "PUT", json: { ids }, org }), params({ budgetId: b.id })));
  const reordenado = await pedido([d.id, a.id, c.id]);
  assert.equal(reordenado.status, 200);
  assert.deepEqual(reordenado.body.items.map((i) => i.description), ["Item C", "Item A", "Item B"]);
  assert.equal((await pedido([a.id, a.id])).status, 400);
  assert.equal((await pedido([a.id], "owner-b", orgB)).status, 404);
  assert.equal((await pedido([a.id], "leitor")).status, 403);
  assert.equal((await editar(b.id, c.id, { sortOrder: 0 })).status, 200);
  assert.equal((await editar(b.id, d.id, { sortOrder: 5 })).body.items.at(-1).id, d.id);
  assert.equal(auditorias("budget.items_reordered"), 1);
});

test("a cópia leva etapas, tipo de custo, memória e composição do BDI", async () => {
  const b = await orcamento();
  const [etapa] = (await incluir(b.id, [{ kind: "group", description: "Fundação" }])).body.items;
  await incluir(b.id, [{ description: "Estaca", quantity: 2, unitCostCents: 1000, parentItemId: etapa.id, costType: "equipamento", calcMemory: "2 un" }]);
  await mudar(b.id, { bdiBreakdown: { administracaoCentral: 0, seguro: 0, risco: 0, garantia: 0, despesaFinanceira: 0, lucro: 10, pis: 0, cofins: 0, iss: 0, cprb: 0 } });
  const nova = (await copiar(b.id)).body.budget;
  assert.equal(nova.bdiPercent, 10);
  assert.equal(nova.bdiBreakdown.lucro, 10);
  const linhas = (await ler(nova.id)).body.items;
  assert.deepEqual(linhas.map((i) => [i.kind, i.description, i.costType, i.calcMemory]), [["group", "Fundação", "servico", ""], ["item", "Estaca", "equipamento", "2 un"]]);
  assert.equal(linhas[1].parentItemId, linhas[0].id);
  assert.notEqual(linhas[0].id, etapa.id);
  assert.equal(linhas[0].subtotalCents, 2200);
  assert.equal(nova.totalCents, 2200);
});

test("orçamento só com etapas não pode ser enviado", async () => {
  const b = await orcamento();
  await incluir(b.id, [{ kind: "group", description: "Fundação" }]);
  const envio = await mudar(b.id, { status: "sent" });
  assert.equal(envio.status, 409);
  assert.equal(envio.body.code, "empty_budget");
});

// ── 5. BDI e margem ───────────────────────────────────────────────────────────────────

const composicao = { administracaoCentral: 4, seguro: 0.4, risco: 1.27, garantia: 0.4, despesaFinanceira: 1.23, lucro: 7.4, pis: 0.65, cofins: 3, iss: 2.5, cprb: 0 };

test("composição do BDI: o servidor calcula o percentual e ignora o do navegador", async () => {
  const b = await orcamento();
  await incluir(b.id, [{ description: "Serviço", quantity: 1, unitCostCents: 100000 }, { description: "Preço fechado", quantity: 1, unitCostCents: 100000, unitPriceCents: 150000 }]);
  const { status, body } = await mudar(b.id, { bdiBreakdown: composicao, bdiPercent: 1 });
  assert.equal(status, 200);
  assert.equal(body.budget.bdiPercent, 22.88, "fórmula do Acórdão TCU 2622/2013");
  assert.deepEqual(body.budget.bdiBreakdown, composicao);
  assert.equal(body.budget.totalCents, 122880 + 150000, "o preço automático acompanha; o digitado fica");
  assert.deepEqual(JSON.parse(h.db.sqlite.prepare("SELECT bdi_breakdown_json AS j FROM budget_versions WHERE id = ?").get(b.id).j), composicao);

  // Percentual digitado direto apaga a composição, que deixaria de explicar o número.
  const direto = await mudar(b.id, { bdiPercent: 30, marginPercent: 10 });
  assert.deepEqual([direto.body.budget.bdiPercent, direto.body.budget.marginPercent, direto.body.budget.bdiBreakdown], [30, 10, null]);
  assert.equal(direto.body.budget.totalCents, 143000 + 150000);
});

test("composição inválida é recusada e orçamento enviado não muda BDI", async () => {
  const b = await orcamento();
  await incluir(b.id, [{ description: "Serviço", quantity: 1, unitCostCents: 1000 }]);
  assert.equal((await mudar(b.id, { bdiBreakdown: { ...composicao, iss: 60, cofins: 40 } })).status, 400);
  assert.equal((await mudar(b.id, { bdiBreakdown: { ...composicao, lucro: -2 } })).status, 400);
  assert.equal((await mudar(b.id, { bdiBreakdown: { lucro: 5 } })).status, 400, "faltando parcela");
  assert.equal((await mudar(b.id, { bdiBreakdown: { ...composicao, extra: 1 } })).status, 400);
  assert.equal((await mudar(b.id, { bdiBreakdown: composicao }, "leitor")).status, 403);
  assert.equal((await mudar(b.id, { bdiBreakdown: composicao }, "owner-b", orgB)).status, 404);
  assert.equal((await cabecalho(b.id)).bdiPercent, 0);
  await mudar(b.id, { status: "sent" });
  const travado = await mudar(b.id, { bdiBreakdown: composicao });
  assert.equal(travado.status, 409);
  assert.equal(travado.body.code, "budget_locked");
});

// ── 6. Análises ───────────────────────────────────────────────────────────────────────

test("análise devolve Curva ABC, tipos de custo e inconsistências com o item de origem", async () => {
  const b = await orcamento();
  const [etapa] = (await incluir(b.id, [{ kind: "group", description: "Etapa vazia" }])).body.items;
  const linhas = (await incluir(b.id, [
    { description: "Estrutura", quantity: 1, unitCostCents: 40000, unitPriceCents: 50000, costType: "material" },
    { description: "Alvenaria", quantity: 1, unitCostCents: 25000, unitPriceCents: 30000, costType: "mao_de_obra" },
    { description: "Reboco", quantity: 1, unitCostCents: 9000, unitPriceCents: 10000 },
    { description: "Pintura", quantity: 1, unitCostCents: 0, unitPriceCents: 6000 },
    { description: "Limpeza", quantity: 1, unitCostCents: 5000, unitPriceCents: 4000 },
  ])).body.items;
  const { status, body } = await json(analise.GET(pedir("leitor", `/api/budgets/${b.id}/analysis`), params({ budgetId: b.id })));
  assert.equal(status, 200, "quem só vê orçamento lê a análise");
  assert.equal(body.abc.totalCents, 100000);
  assert.deepEqual(body.abc.linhas.map((l) => [l.description, l.classe]), [["Estrutura", "A"], ["Alvenaria", "A"], ["Reboco", "B"], ["Pintura", "B"], ["Limpeza", "C"]]);
  assert.equal(body.abc.totalCents, (await cabecalho(b.id)).totalCents);
  assert.deepEqual(body.costTypes.tipos.map((t) => [t.costType, t.totalCents]), [["material", 50000], ["mao_de_obra", 30000], ["equipamento", 0], ["terceiros", 0], ["servico", 20000]]);
  const id = (descricao) => linhas.find((l) => l.description === descricao).id;
  const achados = body.issues.map((i) => [i.type, i.itemId]);
  assert.deepEqual(achados.sort(), [["concentracao", id("Estrutura")], ["custo_zero", id("Pintura")], ["grupo_vazio", etapa.id], ["preco_abaixo_do_custo", id("Limpeza")]].sort());
});

test("análise e comparação: outra empresa 404, sem permissão 403", async () => {
  const b = await orcamento(), outra = await orcamento("ORC-2");
  const deB = (await criar({ projectId: projetoB, code: "ORC-9" }, "owner-b", orgB)).body.budget;
  const analisar = (id, user, org = orgA) => analise.GET(pedir(user, `/api/budgets/${id}/analysis`, { org }), params({ budgetId: id }));
  const comparar = (id, com, user = "owner", org = orgA) => comparacao.GET(pedir(user, `/api/budgets/${id}/compare?with=${com}`, { org }), params({ budgetId: id }));
  assert.equal((await analisar(b.id, "owner-b", orgB)).status, 404);
  assert.equal((await analisar(b.id, "sem-acesso")).status, 403);
  assert.equal((await analisar("nao-existe", "owner")).status, 404);
  assert.equal((await comparar(b.id, outra.id)).status, 200);
  assert.equal((await comparar(b.id, deB.id)).status, 404, "a base é de outra empresa");
  assert.equal((await comparar(deB.id, b.id)).status, 404);
  assert.equal((await comparar(b.id, outra.id, "owner-b", orgB)).status, 404);
  assert.equal((await comparar(b.id, outra.id, "sem-acesso")).status, 403);
  assert.equal((await comparar(b.id, b.id)).status, 400);
  assert.equal((await comparacao.GET(pedir("owner", `/api/budgets/${b.id}/compare`), params({ budgetId: b.id }))).status, 400);
});

test("comparação entre versões mostra incluídos, removidos, alterados e a diferença", async () => {
  const v1 = await orcamento();
  await incluir(v1.id, [
    { code: "CONC", description: "Concreto", unit: "m³", quantity: 10, unitCostCents: 40000, unitPriceCents: 50000 },
    { description: "Pintura", unit: "m²", quantity: 100, unitCostCents: 1500, unitPriceCents: 2000 },
    { description: "Demolição", quantity: 1, unitCostCents: 20000, unitPriceCents: 30000 },
  ]);
  await mudar(v1.id, { status: "sent" });
  const v2 = (await copiar(v1.id)).body.budget;
  const linhas = (await ler(v2.id)).body.items;
  await editar(v2.id, linhas[0].id, { quantity: 12, description: "Concreto usinado" });
  await editar(v2.id, linhas[1].id, { unitPriceCents: 2200 });
  await excluir(v2.id, linhas[2].id);
  await incluir(v2.id, [{ description: "Impermeabilização", quantity: 20, unitCostCents: 3000, unitPriceCents: 4000 }]);
  const { status, body } = await json(comparacao.GET(pedir("owner", `/api/budgets/${v2.id}/compare?with=${v1.id}`), params({ budgetId: v2.id })));
  assert.equal(status, 200);
  assert.deepEqual([body.base.version, body.current.version], [1, 2]);
  const c = body.comparison;
  assert.deepEqual(c.added.map((l) => l.description), ["Impermeabilização"]);
  assert.deepEqual(c.removed.map((l) => l.description), ["Demolição"]);
  assert.deepEqual(c.changed.map((l) => [l.description, l.quantityChanged, l.priceChanged, l.totalDeltaCents]), [["Concreto usinado", true, false, 100000], ["Pintura", false, true, 20000]]);
  assert.deepEqual([c.baseTotalCents, c.currentTotalCents, c.differenceCents], [730000, 900000, 170000]);
  assert.equal(c.currentTotalCents, (await cabecalho(v2.id)).totalCents);
});

// ── 7. Excel ──────────────────────────────────────────────────────────────────────────

test("exporta Excel com as quatro abas e valores numéricos", async () => {
  const b = await orcamento("ORC-1", { marginPercent: 5 });
  const [etapa] = (await incluir(b.id, [{ kind: "group", description: "Fundação" }])).body.items;
  await incluir(b.id, [
    { code: "EST-1", description: "Estaca", unit: "un", quantity: 4, unitCostCents: 100000, unitPriceCents: 125050, parentItemId: etapa.id, costType: "terceiros", calcMemory: "4 pilares" },
    { description: "Areia", unit: "m³", quantity: 0.5, unitCostCents: 101, unitPriceCents: 101, costType: "material" },
  ]);
  await mudar(b.id, { bdiBreakdown: composicao });
  const resposta = await planilha.GET(pedir("leitor", `/api/budgets/${b.id}/xlsx`), params({ budgetId: b.id }));
  assert.equal(resposta.status, 200);
  assert.match(resposta.headers.get("Content-Type"), /spreadsheetml/);
  assert.match(resposta.headers.get("Content-Disposition"), /orcamento-ORC-1-v1\.xlsx/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await resposta.arrayBuffer()));
  assert.deepEqual(workbook.worksheets.map((s) => s.name), ["Sintético", "Analítico", "Curva ABC", "Resumo"]);
  const linha = (aba, n) => workbook.getWorksheet(aba).getRow(n).values.slice(1);

  assert.deepEqual(linha("Sintético", 2), ["Fundação", 1, 4000, 5002, 99.99]);
  assert.deepEqual(linha("Sintético", 3), ["Sem etapa", 1, 0.51, 0.51, 0.01]);
  assert.deepEqual(linha("Sintético", 4), ["Total", 2, 4000.51, 5002.51, 100]);

  assert.deepEqual(linha("Analítico", 1), ["Etapa", "Código", "Descrição", "Tipo", "Un.", "Qtd.", "Custo unit. (R$)", "Preço unit. (R$)", "Total (R$)", "Memória de cálculo"]);
  assert.deepEqual(linha("Analítico", 3), ["Fundação", "EST-1", "Estaca", "Terceiros", "un", 4, 1000, 1250.5, 5002, "4 pilares"]);
  const areia = workbook.getWorksheet("Analítico").getRow(4);
  assert.equal(areia.getCell(6).value, 0.5);
  assert.equal(typeof areia.getCell(9).value, "number", "dinheiro sai como número, não como texto");
  assert.equal(areia.getCell(9).value, 0.51);
  assert.equal(areia.getCell(9).numFmt, "#,##0.00");

  assert.deepEqual(linha("Curva ABC", 2), [1, "EST-1", "Estaca", "un", 4, 5002, 99.99, 99.99, "A"]);
  const resumo = Object.fromEntries(workbook.getWorksheet("Resumo").getSheetValues().filter(Boolean).map((r) => [r[1], r[2]]));
  assert.equal(resumo["Custo direto (R$)"], 4000.51);
  assert.equal(resumo["BDI (%)"], 22.88);
  assert.equal(resumo["Margem (%)"], 5);
  assert.equal(resumo["Total (R$)"], 5002.51);
  assert.equal(resumo["Lucro (L) (%)"], 7.4);
  assert.equal(resumo["ISS (I) (%)"], 2.5);
  assert.equal(resumo["Tributos somados (I) (%)"], 6.15);
  assert.equal(resumo["Terceiros"], 5002);
});

test("Excel: outra empresa 404 e sem permissão 403", async () => {
  const b = await orcamento();
  const baixar = (user, org = orgA) => planilha.GET(pedir(user, `/api/budgets/${b.id}/xlsx`, { org }), params({ budgetId: b.id }));
  assert.equal((await baixar("owner-b", orgB)).status, 404);
  assert.equal((await baixar("sem-acesso")).status, 403);
  assert.equal((await baixar("owner")).status, 200, "orçamento vazio também exporta");
});

// ── GOINFRA ───────────────────────────────────────────────────────────────────────────

test("item aceita origem GOINFRA e a consulta só devolve o que foi importado", async () => {
  const buscar = (q, user = "owner") => json(goinfra.GET(pedir(user, `/api/budgets/goinfra?q=${encodeURIComponent(q)}`)));
  const vazia = await buscar("escavação");
  assert.equal(vazia.status, 200);
  assert.deepEqual(vazia.body.items, []);
  assert.match(vazia.body.emptyReason, /Nenhuma tabela GOINFRA importada/);
  assert.equal((await buscar("e")).body.items.length, 0);
  assert.equal((await buscar("escavação", "sem-acesso")).status, 403);
  const b = await orcamento();
  const [item] = (await incluir(b.id, [{ code: "40101", description: "Escavação mecânica", unit: "m³", quantity: 3, unitCostCents: 850, source: "goinfra", sourceReference: "GOINFRA:obras:NaoDesonerado:2026-01:40101" }])).body.items;
  assert.deepEqual([item.source, item.sourceReference, item.totalCents], ["goinfra", "GOINFRA:obras:NaoDesonerado:2026-01:40101", 2550]);
  assert.equal((await incluir(b.id, [{ description: "Origem inventada", quantity: 1, source: "tabela-x" }])).status, 400);
});
