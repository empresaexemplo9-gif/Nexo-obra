import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";

import { createHarness, orgA, orgB, params } from "./helpers/api-harness.mjs";

const h = await createHarness();
const lista = await h.load("/app/api/proposals/route.ts");
const item = await h.load("/app/api/proposals/[proposalId]/route.ts");
const envio = await h.load("/app/api/proposals/[proposalId]/send/route.ts");
const aceite = await h.load("/app/api/proposta/[token]/accept/route.ts");
after(() => h.close());

const TOTAL = 250000 + 4 * 45000;

beforeEach(() => {
  h.reset();
  h.runtime.SESSION_SECRET = "segredo-de-sessao-com-mais-de-32-caracteres";
  const db = h.db.sqlite;
  db.prepare("INSERT INTO clients(id,organization_id,name,email,phone,created_at,updated_at) VALUES ('cli-a',?,'Marina Costa','marina@example.test','(62) 99999-0000',0,0)").run(orgA);
  db.prepare("UPDATE projects SET client_id = 'cli-a' WHERE id = 'p-a'").run();
  db.prepare("INSERT INTO budget_versions(id,organization_id,project_id,code,version,status,total_cents,created_at,updated_at) VALUES ('orc-a',?,'p-a','ORC-1',1,'sent',430000,0,0)").run(orgA);
  db.prepare("INSERT INTO budget_items(id,budget_version_id,sort_order,description,unit,quantity,unit_cost_cents,unit_price_cents) VALUES ('i1','orc-a',0,'Projeto executivo','vb',1,100000,250000)").run();
  db.prepare("INSERT INTO budget_items(id,budget_version_id,sort_order,description,unit,quantity,unit_cost_cents,unit_price_cents) VALUES ('i2','orc-a',1,'Acompanhamento de obra','visita',4,20000,45000)").run();
  // Empresa B com orçamento enviado e projeto zerado: nada disso pode mudar.
  db.prepare("INSERT INTO budget_versions(id,organization_id,project_id,code,version,status,total_cents,created_at,updated_at) VALUES ('orc-b',?,'p-b','ORC-1',1,'sent',1,0,0)").run(orgB);
});

const json = async (response) => ({ status: response.status, body: await response.json() });
const anonimo = (path, corpo) => new Request(`https://platform.test${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });

async function enviada(corpo = { title: "Projeto Casa Alfa", budgetVersionId: "orc-a" }) {
  const criada = await json(await lista.POST(h.request("owner", "/api/proposals", { method: "POST", json: corpo })));
  assert.equal(criada.status, 201);
  const id = criada.body.proposal.id;
  const saida = await json(await envio.POST(h.request("owner", `/api/proposals/${id}/send`, { method: "POST", json: { channel: "whatsapp" } }), params({ proposalId: id })));
  assert.equal(saida.status, 200);
  const token = saida.body.proposal.link.split("/proposta/")[1];
  const versao = h.db.sqlite.prepare("SELECT updated_at FROM proposals WHERE id = ?").get(id).updated_at;
  return { id, token, versao };
}
const aceitar = async ({ token, versao }, nome = "Marina Costa") => json(await aceite.POST(anonimo(`/api/proposta/${token}/accept`, { name: nome, agree: true, version: versao }), params({ token })));
const orcamento = (id = "orc-a") => ({ ...h.db.sqlite.prepare("SELECT status, approved_at FROM budget_versions WHERE id = ?").get(id) });
const projeto = (id = "p-a") => h.db.sqlite.prepare("SELECT budget_cents FROM projects WHERE id = ?").get(id).budget_cents;
const evento = (id) => h.db.sqlite.prepare("SELECT * FROM audit_events WHERE id = ?").get(`aceite:${id}`);
const detalhe = async (id) => (await json(await item.GET(h.request("owner", `/api/proposals/${id}`), params({ proposalId: id })))).body.proposal;

test("aceite aprova o orçamento enviado, grava o valor no projeto zerado e audita", async () => {
  const proposta = await enviada();
  const resposta = await aceitar(proposta);
  assert.equal(resposta.status, 200);
  assert.deepEqual(Object.keys(resposta.body).sort(), ["accepted", "acceptedAt", "acceptedName"], "a resposta pública não muda");

  assert.equal(orcamento().status, "approved");
  assert.ok(orcamento().approved_at, "approved_at preenchido");
  assert.equal(projeto(), TOTAL);

  const auditoria = evento(proposta.id);
  assert.equal(auditoria.organization_id, orgA);
  assert.equal(auditoria.action, "proposal.accepted");
  assert.equal(auditoria.actor_user_id, "owner", "fica em nome de quem enviou; o cliente não tem usuário");
  const dados = JSON.parse(auditoria.metadata_json);
  assert.equal(dados.ator, "cliente:Marina Costa");
  assert.equal(dados.orcamento, "aprovado");
  assert.equal(dados.orcamentoSituacaoAnterior, "sent");
  assert.equal(dados.projeto, "valor_gravado");
  assert.equal(dados.totalCents, TOTAL);
  const doOrcamento = h.db.sqlite.prepare("SELECT entity_id, organization_id FROM audit_events WHERE action = 'budget.approved_by_proposal'").all();
  assert.deepEqual(doOrcamento.map((linha) => ({ ...linha })), [{ entity_id: "orc-a", organization_id: orgA }]);

  const visto = await detalhe(proposta.id);
  assert.equal(visto.budgetStatus, "approved");
  assert.equal(visto.budgetCode, "ORC-1");
  assert.deepEqual(visto.acceptance, { budget: "aprovado", budgetPreviousStatus: "sent", project: "valor_gravado", projectPreviousCents: 0, opportunities: 0 });

  assert.equal(orcamento("orc-b").status, "sent", "orçamento de outra empresa não é tocado");
  assert.equal(projeto("p-b"), 0);
});

test("orçamento em rascunho não é forçado: o aceite vale e a auditoria diz por que não propagou", async () => {
  h.db.sqlite.prepare("UPDATE budget_versions SET status = 'draft' WHERE id = 'orc-a'").run();
  const proposta = await enviada();
  assert.equal((await aceitar(proposta)).status, 200);
  assert.equal(h.db.sqlite.prepare("SELECT status FROM proposals WHERE id = ?").get(proposta.id).status, "accepted");
  assert.deepEqual(orcamento(), { status: "draft", approved_at: null });
  const dados = JSON.parse(evento(proposta.id).metadata_json);
  assert.equal(dados.orcamento, "nao_propagado");
  assert.equal(dados.orcamentoSituacaoAnterior, "draft");
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'budget.approved_by_proposal'").get().n, 0);
  const visto = await detalhe(proposta.id);
  assert.equal(visto.acceptance.budget, "nao_propagado");
  assert.equal(visto.acceptance.budgetPreviousStatus, "draft");
  assert.equal(visto.budgetStatus, "draft");
});

test("orçamento rejeitado ou arquivado também fica como está", async () => {
  for (const situacao of ["rejected", "archived", "approved"]) {
    h.db.sqlite.prepare("UPDATE budget_versions SET status = ?, approved_at = NULL WHERE id = 'orc-a'").run(situacao);
    const proposta = await enviada({ title: `Proposta ${situacao}`, budgetVersionId: "orc-a" });
    assert.equal((await aceitar(proposta)).status, 200);
    assert.deepEqual(orcamento(), { status: situacao, approved_at: null }, situacao);
    assert.equal(JSON.parse(evento(proposta.id).metadata_json).orcamento, "nao_propagado");
  }
});

test("aceite repetido não duplica efeito", async () => {
  const proposta = await enviada();
  assert.equal((await aceitar(proposta)).status, 200);
  const aprovadoEm = orcamento().approved_at;
  // Entre os dois pedidos a equipe muda o que o aceite tinha gravado.
  h.db.sqlite.prepare("UPDATE projects SET budget_cents = 0 WHERE id = 'p-a'").run();
  h.db.sqlite.prepare("UPDATE budget_versions SET status = 'sent' WHERE id = 'orc-a'").run();

  const segunda = await aceitar(proposta, "Outra pessoa");
  assert.equal(segunda.status, 409);
  assert.equal(orcamento().status, "sent", "o segundo pedido não aprova de novo");
  assert.equal(orcamento().approved_at, aprovadoEm);
  assert.equal(projeto(), 0, "nem regrava o valor do projeto");
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action IN ('proposal.accepted', 'budget.approved_by_proposal')").get().n, 2);
  assert.equal(JSON.parse(evento(proposta.id).metadata_json).ator, "cliente:Marina Costa");
  assert.equal(h.db.sqlite.prepare("SELECT accepted_name FROM proposals WHERE id = ?").get(proposta.id).accepted_name, "Marina Costa");
});

test("valor que alguém já definiu no projeto não é sobrescrito", async () => {
  h.db.sqlite.prepare("UPDATE projects SET budget_cents = 999900 WHERE id = 'p-a'").run();
  const proposta = await enviada();
  assert.equal((await aceitar(proposta)).status, 200);
  assert.equal(projeto(), 999900);
  const dados = JSON.parse(evento(proposta.id).metadata_json);
  assert.equal(dados.projeto, "valor_mantido");
  assert.equal(dados.projetoValorAnteriorCents, 999900);
  assert.equal(orcamento().status, "approved", "o orçamento segue a própria regra");
});

test("proposta em branco, sem orçamento nem projeto, aceita sem tocar em mais nada", async () => {
  const criada = await json(await lista.POST(h.request("owner", "/api/proposals", { method: "POST", json: { title: "Consultoria avulsa", clientId: "cli-a" } })));
  const id = criada.body.proposal.id;
  const content = { ...criada.body.proposal.content, items: [{ id: "x", description: "Consultoria", unit: "h", quantity: 2, unitPriceCents: 15000 }] };
  await item.PATCH(h.request("owner", `/api/proposals/${id}`, { method: "PATCH", json: { content } }), params({ proposalId: id }));
  const saida = await json(await envio.POST(h.request("owner", `/api/proposals/${id}/send`, { method: "POST", json: { channel: "link" } }), params({ proposalId: id })));
  const token = saida.body.proposal.link.split("/proposta/")[1];
  const versao = h.db.sqlite.prepare("SELECT updated_at FROM proposals WHERE id = ?").get(id).updated_at;
  assert.equal((await aceitar({ token, versao })).status, 200);
  const dados = JSON.parse(evento(id).metadata_json);
  assert.equal(dados.orcamento, "sem_orcamento");
  assert.equal(dados.projeto, "sem_projeto");
  assert.equal(orcamento().status, "sent");
  assert.equal(projeto(), 0);
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM crm_activities").get().n, 0);
});

test("CRM só recebe anotação quando a oportunidade foi convertida neste projeto", async () => {
  const db = h.db.sqlite;
  // Ligada: convertida no projeto da proposta. Solta: mesmo cliente, aberta, sem vínculo.
  db.prepare("INSERT INTO crm_opportunities(id,organization_id,client_id,title,stage,probability_percent,won_project_id) VALUES ('op-ligada',?,'cli-a','Casa Alfa','won',100,'p-a')").run(orgA);
  db.prepare("INSERT INTO crm_opportunities(id,organization_id,client_id,title,stage,probability_percent) VALUES ('op-solta',?,'cli-a','Outra obra da Marina','proposal',60)").run(orgA);
  const proposta = await enviada();
  assert.equal((await aceitar(proposta)).status, 200);
  const notas = db.prepare("SELECT opportunity_id, organization_id, client_id, kind, summary, author_name FROM crm_activities").all();
  assert.equal(notas.length, 1);
  assert.equal(notas[0].opportunity_id, "op-ligada");
  assert.equal(notas[0].organization_id, orgA);
  assert.equal(notas[0].kind, "note");
  assert.match(notas[0].summary, /^Proposta PROP-0001 aceita pelo cliente/);
  assert.equal(notas[0].author_name, "Marina Costa (cliente)");
  assert.equal(db.prepare("SELECT stage FROM crm_opportunities WHERE id = 'op-solta'").get().stage, "proposal", "não adivinha vínculo pelo cliente");
  assert.equal(JSON.parse(evento(proposta.id).metadata_json).oportunidades, 1);
  assert.equal((await aceitar(proposta)).status, 409);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM crm_activities").get().n, 1);
});
