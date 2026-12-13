import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";

import { createHarness, orgA, orgB, params, permissions } from "./helpers/api-harness.mjs";

const h = await createHarness();
const lista = await h.load("/app/api/crm/route.ts");
const item = await h.load("/app/api/crm/[opportunityId]/route.ts");
const atividades = await h.load("/app/api/crm/[opportunityId]/atividades/route.ts");
const historico = await h.load("/app/api/clients/[clientId]/historico/route.ts");
after(() => h.close());

const cliA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const cliB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  h.reset();
  h.runtime.SESSION_SECRET = "segredo-de-sessao-com-mais-de-32-caracteres";
  const db = h.db.sqlite;
  db.prepare("INSERT INTO clients(id,organization_id,name,email,created_at,updated_at) VALUES (?,?,'Marina Costa','marina@example.test',0,0)").run(cliA, orgA);
  db.prepare("INSERT INTO clients(id,organization_id,name,created_at,updated_at) VALUES (?,?,'Cliente da B',0,0)").run(cliB, orgB);
  db.prepare("UPDATE projects SET client_id = ? WHERE id = 'p-a'").run(cliA);
});

const json = async (response) => ({ status: response.status, body: response.status === 204 ? null : await response.json() });
const criar = async (corpo = {}, user = "owner", org = orgA) => json(await lista.POST(h.request(user, "/api/crm", {
  method: "POST", org, json: { clientId: org === orgA ? cliA : cliB, title: "Reforma da cobertura", estimatedValueCents: 5_000_000, probabilityPercent: 40, ...corpo },
})));
const mover = async (id, corpo, user = "owner", org = orgA) => json(await item.PATCH(h.request(user, `/api/crm/${id}`, { method: "PATCH", json: corpo, org }), params({ opportunityId: id })));
const registrar = async (id, corpo, user = "owner", org = orgA) => json(await atividades.POST(h.request(user, `/api/crm/${id}/atividades`, { method: "POST", json: corpo, org }), params({ opportunityId: id })));
const linhaDoTempo = async (id, user = "owner", org = orgA) => json(await atividades.GET(h.request(user, `/api/crm/${id}/atividades`, { org }), params({ opportunityId: id })));

test("registra contato na oportunidade e devolve a linha do tempo com o autor da sessão", async () => {
  const { body } = await criar({ source: "Indicação" });
  assert.equal(body.opportunity.source, "Indicação");
  const id = body.opportunity.id;
  const criada = await registrar(id, { kind: "call", summary: "Ligou pedindo visita técnica", occurredAt: "2026-03-10T14:00:00-03:00" });
  assert.equal(criada.status, 201);
  assert.equal(criada.body.activity.authorName, "Ana Dona");
  assert.equal(criada.body.activity.occurredAt, "2026-03-10T17:00:00.000Z");
  await registrar(id, { kind: "visit", summary: "Visita feita, telhado medido", occurredAt: "2026-03-12T09:00:00-03:00" });

  const linha = await linhaDoTempo(id);
  assert.equal(linha.status, 200);
  assert.deepEqual(linha.body.activities.map((a) => a.kind), ["visit", "call"], "mais recente primeiro");
  assert.equal(linha.body.total, 2);
  assert.equal(linha.body.truncated, false);
  const gravada = h.db.sqlite.prepare("SELECT organization_id, client_id FROM crm_activities WHERE id = ?").get(criada.body.activity.id);
  assert.equal(gravada.organization_id, orgA);
  assert.equal(gravada.client_id, cliA, "o cliente vem da oportunidade, não do navegador");
});

test("contato inválido é recusado: tipo desconhecido, resumo vazio, data futura e mudança de etapa forjada", async () => {
  const id = (await criar()).body.opportunity.id;
  assert.equal((await registrar(id, { kind: "fax", summary: "Enviado" })).status, 400);
  assert.equal((await registrar(id, { kind: "call", summary: "" })).status, 400);
  assert.equal((await registrar(id, { kind: "call", summary: "Vou ligar", occurredAt: new Date(Date.now() + 86_400_000).toISOString() })).status, 400);
  assert.equal((await registrar(id, { kind: "stage_change", summary: "Novo → Ganho" })).status, 400, "mudança de etapa só o servidor grava");
  assert.equal((await registrar(id, { kind: "note", summary: "ok", organizationId: orgB })).status, 400, "campo fora do contrato é recusado");
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM crm_activities").get().n, 0);
});

test("outra empresa não lê nem escreve o histórico: 404", async () => {
  const id = (await criar()).body.opportunity.id;
  await registrar(id, { kind: "note", summary: "Cliente quer telha termoacústica" });
  assert.equal((await linhaDoTempo(id, "owner-b", orgB)).status, 404);
  assert.equal((await registrar(id, { kind: "note", summary: "Invasão" }, "owner-b", orgB)).status, 404);
  assert.equal((await mover(id, { stage: "proposal" }, "owner-b", orgB)).status, 404);
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM crm_activities").get().n, 1);
  const fichaDeB = await historico.GET(h.request("owner-b", `/api/clients/${cliA}/historico`, { org: orgB }), params({ clientId: cliA }));
  assert.equal(fichaDeB.status, 404);
});

test("sem permissão no CRM: quem só lê não registra (403) e quem não vê não lê (403)", async () => {
  const id = (await criar()).body.opportunity.id;
  h.member("leitor", orgA, "Leitor", "member", permissions({ crm: { view: true, edit: false } }));
  h.member("fora", orgA, "Sem CRM", "member", permissions({ crm: { view: false, edit: false } }));
  assert.equal((await registrar(id, { kind: "call", summary: "Tentativa" }, "leitor")).status, 403);
  assert.equal((await linhaDoTempo(id, "leitor")).status, 200);
  assert.equal((await linhaDoTempo(id, "fora")).status, 403);
  assert.equal((await mover(id, { stage: "proposal" }, "leitor")).status, 403);
  const ficha = await historico.GET(h.request("fora", `/api/clients/${cliA}/historico`), params({ clientId: cliA }));
  assert.equal(ficha.status, 403);
});

test("mudar de etapa grava sozinha a atividade de mudança; editar sem mudar etapa não grava", async () => {
  const id = (await criar()).body.opportunity.id;
  assert.equal((await mover(id, { title: "Reforma da cobertura e calhas" })).status, 200);
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM crm_activities").get().n, 0);
  assert.equal((await mover(id, { stage: "new" })).status, 200, "mesma etapa não é mudança");
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM crm_activities").get().n, 0);

  const movida = await mover(id, { stage: "proposal" });
  assert.equal(movida.status, 200);
  assert.equal(movida.body.opportunity.stage, "proposal");
  const linhas = h.db.sqlite.prepare("SELECT kind, summary, author_name, organization_id, client_id FROM crm_activities WHERE opportunity_id = ?").all(id);
  assert.equal(linhas.length, 1);
  assert.deepEqual({ ...linhas[0] }, { kind: "stage_change", summary: "Novo → Proposta", author_name: "Ana Dona", organization_id: orgA, client_id: cliA });
  const auditoria = h.db.sqlite.prepare("SELECT metadata_json FROM audit_events WHERE action = 'crm.opportunity_updated' ORDER BY created_at DESC, rowid DESC LIMIT 1").get();
  assert.equal(JSON.parse(auditoria.metadata_json).previousStage, "new");
});

test("mover para perda exige motivo; o motivo fica gravado e some ao reabrir", async () => {
  const id = (await criar()).body.opportunity.id;
  const semMotivo = await mover(id, { stage: "lost" });
  assert.equal(semMotivo.status, 400);
  assert.ok(semMotivo.body.details.lostReason, "o erro aponta o campo");
  assert.equal((await mover(id, { stage: "lost", lostReason: "  " })).status, 400);
  assert.equal((await mover(id, { stage: "lost", lostReason: null })).status, 400);
  assert.equal(h.db.sqlite.prepare("SELECT stage FROM crm_opportunities WHERE id = ?").get(id).stage, "new", "nada mudou");
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM crm_activities").get().n, 0);

  const perdida = await mover(id, { stage: "lost", lostReason: "Preço acima do concorrente" });
  assert.equal(perdida.status, 200);
  assert.equal(perdida.body.opportunity.lostReason, "Preço acima do concorrente");
  assert.equal(h.db.sqlite.prepare("SELECT summary FROM crm_activities WHERE opportunity_id = ?").get(id).summary, "Novo → Perdido · Preço acima do concorrente");
  assert.equal((await mover(id, { lostReason: "" })).status, 400, "perdida não fica sem motivo");
  assert.equal((await mover(id, { title: "Outro título" })).status, 200, "editar outro campo mantém o motivo");

  const reaberta = await mover(id, { stage: "negotiation" });
  assert.equal(reaberta.body.opportunity.lostReason, null);
  assert.equal((await criar({ stage: "lost" })).status, 400, "criar já perdida também pede motivo");
  assert.equal((await criar({ stage: "lost", lostReason: "Cliente desistiu da obra" })).status, 201);
});

test("a listagem diz quando cortou: total e truncated", async () => {
  const inserir = h.db.sqlite.prepare("INSERT INTO crm_opportunities(id,organization_id,client_id,title,stage) VALUES (?,?,?,?,'new')");
  for (let i = 0; i < 305; i += 1) inserir.run(`o-${i}`, orgA, cliA, `Oportunidade ${i}`);
  inserir.run("o-b", orgB, cliB, "Da outra empresa");
  const { body } = await json(await lista.GET(h.request("owner", "/api/crm")));
  assert.equal(body.opportunities.length, 300);
  assert.equal(body.total, 305);
  assert.equal(body.truncated, true);
  assert.ok(body.stages.includes("lost"), "o contrato anterior continua");
  const filtrada = await json(await lista.GET(h.request("owner", "/api/crm?q=Oportunidade%20304")));
  assert.equal(filtrada.body.total, 1);
  assert.equal(filtrada.body.truncated, false);
  const deB = await json(await lista.GET(h.request("owner-b", "/api/crm", { org: orgB })));
  assert.equal(deB.body.total, 1);
});

test("ficha do cliente reúne oportunidades, histórico, projetos e propostas conforme a permissão", async () => {
  const id = (await criar()).body.opportunity.id;
  await registrar(id, { kind: "meeting", summary: "Reunião de briefing" });
  await mover(id, { stage: "proposal" });
  h.db.sqlite.prepare("INSERT INTO proposals(id,organization_id,project_id,client_id,code,title,content_json,total_cents,status,link_nonce,created_by_name,created_at,updated_at) VALUES ('pr-1',?,'p-a',?,'PROP-0001','Proposta da cobertura','{}',120000,'sent','n','Ana',1,1)").run(orgA, cliA);
  h.db.sqlite.prepare("INSERT INTO proposals(id,organization_id,client_id,code,title,content_json,total_cents,status,link_nonce,created_by_name,created_at,updated_at) VALUES ('pr-b',?,?,'PROP-0001','Da outra','{}',1,'sent','n','Bruno',1,1)").run(orgB, cliB);

  const ficha = await json(await historico.GET(h.request("owner", `/api/clients/${cliA}/historico`), params({ clientId: cliA })));
  assert.equal(ficha.status, 200);
  assert.equal(ficha.body.client.name, "Marina Costa");
  assert.equal(ficha.body.opportunities.length, 1);
  assert.deepEqual(ficha.body.activities.map((a) => a.kind).sort(), ["meeting", "stage_change"]);
  assert.equal(ficha.body.activities[0].opportunityTitle, "Reforma da cobertura");
  assert.deepEqual(ficha.body.projects.map((p) => p.code), ["ARQ-1"]);
  assert.deepEqual(ficha.body.proposals.map((p) => p.id), ["pr-1"]);

  h.member("comercial", orgA, "Só CRM", "member", permissions({ projects: { view: false, edit: false }, budgets: { view: false, edit: false } }));
  const restrita = await json(await historico.GET(h.request("comercial", `/api/clients/${cliA}/historico`), params({ clientId: cliA })));
  assert.equal(restrita.status, 200);
  assert.equal(restrita.body.projects, null, "sem permissão o bloco vem null, não lista vazia");
  assert.equal(restrita.body.proposals, null);
  assert.equal(restrita.body.opportunities.length, 1);
});

test("excluir oportunidade leva o histórico junto; convertida não é excluída", async () => {
  const id = (await criar()).body.opportunity.id;
  await registrar(id, { kind: "note", summary: "Anotação" });
  await mover(id, { stage: "proposal" });
  const excluida = await item.DELETE(h.request("owner", `/api/crm/${id}`, { method: "DELETE" }), params({ opportunityId: id }));
  assert.equal(excluida.status, 204);
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM crm_activities").get().n, 0);

  const outra = (await criar()).body.opportunity.id;
  const convertida = await json(await item.POST(h.request("owner", `/api/crm/${outra}`, { method: "POST", json: { code: "OBR-77", kind: "work" } }), params({ opportunityId: outra })));
  assert.equal(convertida.status, 201);
  assert.equal(h.db.sqlite.prepare("SELECT summary FROM crm_activities WHERE opportunity_id = ? AND kind = 'stage_change'").get(outra).summary, "Novo → Ganho");
  const recusada = await item.DELETE(h.request("owner", `/api/crm/${outra}`, { method: "DELETE" }), params({ opportunityId: outra }));
  assert.equal(recusada.status, 409);
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM crm_activities WHERE opportunity_id = ?").get(outra).n, 1);
});
