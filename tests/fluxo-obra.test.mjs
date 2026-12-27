import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { createHarness, orgA, orgB, params, permissions } from "./helpers/api-harness.mjs";

const h = await createHarness();
const { classificar } = await h.load("/lib/vistorias.ts");
const { conferirProposta } = await h.load("/lib/conferencia-proposta.ts");
const { conferirNota } = await h.load("/lib/conferencia-nota.ts");
const { usageDayKey } = await h.load("/lib/server/usage.ts");
const projectId = crypto.randomUUID();
beforeEach(() => {
  h.reset();
  h.runtime.SESSION_SECRET = "segredo-de-teste-grande-o-bastante-para-propostas";
  h.db.sqlite
    .prepare(
      "INSERT INTO projects(id,organization_id,code,name,type,kind,status,created_at,updated_at) VALUES (?,?,'T-101','Casa teste','work','work','active',0,0)",
    )
    .run(projectId, orgA);
});
after(() => h.close());

async function api(path, ids = {}, json, expected = 200, method = json ? "POST" : "GET", user = "owner") {
  const route = await h.load("/app/api/" + path + "/route.ts");
  const url = "/api/" + path.replace(/\[(\w+)\]/g, (_, id) => ids[id]);
  const res = await route[method](
    h.request(user, url, { method, json, org: user === "owner-b" ? orgB : orgA }),
    params(ids),
  );
  const data = await res.json();
  assert.equal(res.status, expected, path + " " + res.status + " " + JSON.stringify(data).slice(0, 300));
  return data;
}
function orcamento(n) {
  const id = crypto.randomUUID();
  h.db.sqlite
    .prepare(
      "INSERT INTO budget_versions(id,organization_id,project_id,code,version,status,total_cents,created_at,updated_at) VALUES (?,?,?,'TESTE',1,'draft',0,0,0)",
    )
    .run(id, orgA, projectId);
  const ins = h.db.sqlite.prepare(
    "INSERT INTO budget_items(id,budget_version_id,sort_order,description,unit,quantity,unit_cost_cents,unit_price_cents,cost_type) VALUES (?,?,?,?,'un',1,100,120,'material')",
  );
  for (let i = 1; i <= n; i++) ins.run(crypto.randomUUID(), id, i, "Material " + i);
  return id;
}
const takeoff = "layouts/[layoutId]/orcamento";
async function planta() {
  const { layout } = await api("layouts", {}, { name: "Teste", projectId, modelo: "apartamento" }, 201);
  const ids = { layoutId: layout.id };
  const input = {
    revision: 1,
    budgetId: null,
    code: "PISO",
    confirmed: true,
    rooms: [
      {
        roomId: layout.content.comodos[0].id,
        loss: 10,
        deduction: 0,
        coverage: 2,
        costCents: 10000,
        productId: null,
        previous: null,
      },
    ],
  };
  const { budgetId } = await api(takeoff, ids, input);
  const { items } = await api("budgets/[budgetId]/items", { budgetId });
  assert.equal(items[0].quantity, 14);
  assert.equal(items[0].unit, "cx");
  assert.equal(items[0].takeoff.area, 24);
  assert.equal(items[0].totalCents, 140000);
  return { budgetId, ids, input, item: items[0], layout };
}
test("Layout calcula caixas no servidor, detecta revisão antiga e protege orçamento enviado", async () => {
  const { budgetId, ids, input, item, layout } = await planta();
  await api(takeoff, ids, { ...input, budgetId }, 409);
  await api(takeoff, ids, input, 404, "POST", "owner-b");
  await api(
    "layouts/[layoutId]",
    ids,
    { name: "Teste atualizado", projectId, revision: 1, content: layout.content },
    200,
    "PUT",
  );
  await api(takeoff, ids, input, 409);
  const after = {
    ...input,
    budgetId,
    revision: 2,
    rooms: [
      {
        ...input.rooms[0],
        deduction: 4,
        previous: { id: item.id, quantity: 14, unitCostCents: 10000, unitPriceCents: 10000, revision: 1 },
      },
    ],
  };
  await api(takeoff, ids, after);
  const updated = await api("budgets/[budgetId]/items", { budgetId });
  assert.equal(updated.items.length, 1);
  assert.equal(updated.items[0].quantity, 11);
  assert.equal(updated.items[0].takeoff.revision, 2);
  h.db.sqlite.prepare("UPDATE budget_versions SET status='sent' WHERE id=?").run(budgetId);
  await api(takeoff, ids, after, 409);
});

test("assentamento usa área líquida e a cópia do orçamento mantém as origens", async () => {
  const { ids, input, budgetId, item } = await planta();
  const prev = { id: item.id, quantity: 14, unitCostCents: 10000, unitPriceCents: 10000, revision: 1 };
  await api(takeoff, ids, {
    ...input,
    budgetId,
    rooms: [{ ...input.rooms[0], previous: prev, labor: { costCents: 5000, previous: null } }],
  });
  const linhas = (await api("budgets/[budgetId]/items", { budgetId })).items;
  assert.equal(linhas[1].costType, "mao_de_obra");
  assert.equal(linhas[1].quantity, 24);
  assert.equal(linhas[1].totalCents, 120000);
  h.db.sqlite.prepare("UPDATE budget_versions SET status='sent' WHERE id=?").run(budgetId);
  const { budget } = await api("budgets/[budgetId]/copy", { budgetId }, {}, 201);
  const copy = (await api("budgets/[budgetId]/items", { budgetId: budget.id })).items;
  assert.deepEqual(
    copy.map((i) => i.takeoff),
    linhas.map((i) => i.takeoff),
  );
  assert.equal(budget.status, "draft");
  assert.equal(budget.version, 2);
});

test("205 materiais em dois pedidos, sem perder vínculo e sem repetir compra ativa", async () => {
  const budgetVersionId = orcamento(205);
  const payload = { title: "Compra completa", budgetVersionId };
  const created = await api("compras", {}, payload, 201);
  assert.deepEqual(
    created.orders.map((o) => o.count),
    [200, 5],
  );
  assert.equal(created.unlinked, 0);
  await api("compras", {}, payload, 409);
  const data = h.db.sqlite
    .prepare("SELECT count(DISTINCT budget_item_id) AS total,count(product_id) AS produtos FROM purchase_request_items")
    .get();
  assert.equal(data.total, 205);
  assert.equal(data.produtos, 205);
  assert.equal(h.db.sqlite.prepare("SELECT count(*) AS n FROM purchase_products").get().n, 205);
});

test("14 caixas, recebimento de 12 entra no estoque e a nota aponta R$ 60 sem faturar o saldo", async () => {
  const { budgetId, item } = await planta();
  const { id: requestId } = await api(
    "compras",
    {},
    {
      title: "Piso da obra",
      budgetVersionId: budgetId,
      budgetSelection: [
        {
          itemId: item.id,
          productId: null,
          createProduct: true,
          unit: item.unit,
          quantity: 14,
          description: item.description,
          costCents: 10000,
        },
      ],
    },
    201,
  );
  const ids = { requestId },
    path = "compras/[requestId]",
    notes = path + "/notas";
  const { items } = await api(path, ids);
  assert.ok(items[0].productId);
  const itemId = items[0].id;
  const { supplier } = await api("compras/fornecedores", {}, { name: "Azulejos" }, 201);
  const supplierId = supplier.id;
  await api(path + "/cotacoes", ids, { supplierId, deliveryDays: 3, prices: [{ itemId, unitPriceCents: 10000 }] }, 201);
  const detail = await api(path, ids);
  const escolher = await api(path + "/acoes", ids, {
    action: "escolher",
    quoteId: detail.quotes[0].id,
    revision: detail.request.revision,
  });
  const comprado = await api(path + "/acoes", ids, {
    action: "comprar",
    revision: escolher.request.revision,
    orderNumber: "123",
  });
  const parte = await api(path + "/acoes", ids, {
    action: "receber",
    revision: comprado.request.revision,
    items: [{ itemId, quantity: 12 }],
  });
  const revision = parte.request.revision;
  const nota = {
    number: "1/101",
    supplierId,
    totalCents: 126000,
    freightCents: 0,
    discountCents: 0,
    items: [{ itemId, unitPriceCents: 10500, quantity: 12 }],
  };
  await api(notes, ids, { revision, nota }, 400);
  nota.reason = "Pedir correção ao fornecedor";
  await api(notes, ids, { revision, nota });
  const hist = await api(notes, ids);
  assert.equal(hist.notes[0].data.resultado.diferencaPreco, 6000);
  assert.equal(hist.notes[0].data.resultado.detalhes[0].entregar, 2);
  assert.equal(hist.notes[0].data.resultado.detalhes[0].saldo, 0);
  await api(notes, ids, { revision: hist.revision, nota }, 409);
  await api(notes, ids, undefined, 404, "GET", "owner-b");
  await api(notes, ids, { revision: hist.revision, voidId: hist.notes[0].id, reason: "Nota corrigida" });
  await api(notes, ids, {
    revision: hist.revision + 1,
    nota: { ...nota, totalCents: 120000, items: [{ itemId, unitPriceCents: 10000, quantity: 12 }], reason: "" },
  });
  assert.equal((await api(notes, ids)).notes.length, 2);
  assert.equal(
    h.db.sqlite
      .prepare("SELECT sum(quantity) n FROM stock_movements WHERE product_id=? AND project_id=?")
      .get(items[0].productId, projectId).n,
    12,
  );
});
test("nota considera o faturado antes, o frete e o desconto", () => {
  const n = {
    supplierId: "f",
    number: "10",
    totalCents: 500,
    items: [{ itemId: "i", quantity: 5, unitPriceCents: 100 }],
    discountCents: 0,
    freightCents: 30,
    reason: "",
  };
  const r = conferirNota(
    [{ id: "i", quantity: 10, receivedQuantity: 8 }],
    { supplierId: "f", prices: { i: 100 }, freightCents: 50, discountCents: 10 },
    [n],
    n,
  );
  assert.equal(r.detalhes[0].saldo, -2);
  assert.equal(r.detalhes[0].entregar, 2);
  assert.equal(r.alertas.length, 4);
});
for (const n of [301, 2000])
  test("proposta de " + n + " linhas abre, confere, envia e permite leitura externa", async () => {
    const budgetVersionId = orcamento(n);
    const { proposal: p } = await api("proposals", {}, { title: "Proposta completa", budgetVersionId }, 201);
    const ids = { proposalId: p.id };
    assert.equal((await api("proposals/[proposalId]", ids)).proposal.content.items.length, n);
    const rows = (await api("budgets/[budgetId]/items", { budgetId: budgetVersionId })).items;
    assert.equal(conferirProposta(rows, p.content).changes.length, 0);
    const edit = structuredClone(p.content);
    edit.items.pop();
    edit.items[0].unit = "cx";
    edit.items[0].quantity = 2;
    edit.discountCents = 20;
    const diff = conferirProposta(rows, edit);
    assert.equal(diff.changes.length, 2);
    assert.equal(diff.delta, -20);
    const { proposal } = await api("proposals/[proposalId]/send", ids, { channel: "link" });
    const token = proposal.link.split("/proposta/")[1];
    const view = await h.load("/app/api/proposta/[token]/view/route.ts");
    const result = await view.POST(
      new Request("https://platform.test/api/proposta/" + token + "/view", { method: "POST" }),
      params({ token }),
    );
    assert.equal(result.status, 200);
  });
test("proposta divergente exige confirmação. Edição do link preserva conteúdo anterior", async () => {
  const budgetVersionId = orcamento(2);
  const { proposal: p } = await api("proposals", {}, { title: "Reforma da sala", budgetVersionId }, 201);
  const path = "proposals/[proposalId]",
    ids = { proposalId: p.id };
  p.content.items.pop();
  const { proposal: edited } = await api(path, ids, { content: p.content }, 200, "PATCH");
  await api(path + "/send", ids, { channel: "link" }, 409);
  await api(path + "/send", ids, { channel: "link", reviewed: true, updatedAt: edited.updatedAt });
  await api(path, ids, { title: "Reforma e pintura" }, 200, "PATCH");
  const { revisions } = await api(path + "/revisions", ids, undefined, 200, "GET");
  assert.equal(revisions.length, 1);
  const old = h.db.sqlite.prepare("SELECT snapshot_json FROM proposal_revisions WHERE proposal_id=?").get(p.id);
  assert.equal(JSON.parse(old.snapshot_json).title, p.title);
  assert.equal(JSON.parse(old.snapshot_json).content.items.length, 1);
});

test("vistoria classifica falta de evidência, cria tarefa e sai da pauta após revisão com outra foto", async () => {
  const today = usageDayKey(Date.now(), "America/Sao_Paulo");
  const entryId = crypto.randomUUID(),
    ids = { entryId },
    path = "diary/[entryId]/vistorias";
  await api(
    "diary",
    {},
    {
      id: entryId,
      projectId,
      entryDate: today,
      weather: "clear",
      workforceCount: 2,
      summary: "Visita à obra",
      blockers: "",
      occurrenceType: "none",
    },
    201,
  );
  const photoId = crypto.randomUUID(),
    newPhoto = crypto.randomUUID();
  for (const [i, id] of [photoId, newPhoto].entries())
    h.db.sqlite
      .prepare(
        "INSERT INTO diary_photos(id,organization_id,entry_id,slot,storage_key,name,mime_type,size_bytes,sha256,uploaded_by_name) VALUES (?,?,?,?,?,?,'image/jpeg',1,?,'Ana')",
      )
      .run(id, orgA, entryId, i + 1, id, id, id);
  const f = {
    id: crypto.randomUUID(),
    revision: 1,
    room: "Banheiro",
    subject: "Vão",
    measured: 76,
    expected: 80,
    tolerance: 1,
    unit: "cm",
    reference: "ARQ-1",
    page: "4",
    photoId,
    note: "Rever",
    responsible: "",
    memberId: "owner@" + orgA,
    due: today,
  };
  assert.equal(classificar({ ...f, measured: null }), "unknown");
  assert.equal(classificar({ ...f, photoId: null }), "unknown");
  assert.equal(classificar({ ...f, measured: 79 }), "ok");
  await api(path, ids, { ...f, photoId: crypto.randomUUID() }, 400);
  const r = await api(path, ids, f, 201);
  assert.equal(r.status, "different");
  assert.ok(r.taskId);
  const weekly = "projects/[projectId]/semana";
  const week = await api(weekly, { projectId });
  assert.ok(week.rows.find((i) => i.source === "Vistoria" && i.entryId === entryId));
  assert.ok(week.rows.find((i) => i.source === "Tarefa" && i.id === r.taskId));
  await api(weekly, { projectId }, undefined, 404, "GET", "owner-b");
  h.member("restrito", orgA, "Leitor", "member", permissions({ projects: { view: true, edit: false } }, false));
  const partial = await api(weekly, { projectId }, undefined, 200, "GET", "restrito");
  assert.equal(partial.rows.length, 0);
  assert.equal(partial.canPublish, false);
  await api(path, ids, undefined, 403, "GET", "restrito");
  const resolution = { id: f.id, measured: 80, opinion: "Conferido em campo", photoId };
  await api(path, ids, resolution, 400, "PATCH");
  await api(path, ids, { ...resolution, photoId: newPhoto }, 200, "PATCH");
  assert.equal((await api(path, ids)).list[0].resolution.photoId, newPhoto);
  assert.equal((await api(path, ids)).list[0].record.photoId, photoId);
  const closed = await api(weekly, { projectId });
  assert.ok(!closed.rows.some((i) => i.source === "Vistoria"));
  assert.equal(h.db.sqlite.prepare("SELECT status FROM tasks WHERE id=?").get(r.taskId).status, "done");
});
