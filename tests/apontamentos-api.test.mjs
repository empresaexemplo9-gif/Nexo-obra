import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";

import { createHarness, orgA, orgB, params, permissions } from "./helpers/api-harness.mjs";

// Apontamento de horas: cada um aponta as suas, o dia não passa de 24 h, e ninguém lê
// nem apaga horas de outra empresa.

const h = await createHarness();
const rota = await h.load("/app/api/apontamentos/route.ts");
const item = await h.load("/app/api/apontamentos/[entryId]/route.ts");
after(() => h.close());
beforeEach(() => {
  h.reset();
  h.db.sqlite.prepare("INSERT INTO tasks(id,organization_id,project_id,title,status,priority,created_at,updated_at) VALUES ('t-a',?,'p-a','Levantar alvenaria','todo','normal',0,0)").run(orgA);
  h.db.sqlite.prepare("INSERT INTO tasks(id,organization_id,project_id,title,status,priority,created_at,updated_at) VALUES ('t-b',?,'p-b','Tarefa da B','todo','normal',0,0)").run(orgB);
});

const ontem = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const json = async (resposta) => { const r = await resposta; return { status: r.status, body: r.status === 204 ? null : await r.json() }; };
const apontar = (corpo, user = "owner", org = orgA) => json(rota.POST(h.request(user, "/api/apontamentos", { method: "POST", json: { date: ontem, ...corpo }, org })));
const listar = (user = "owner", query = "", org = orgA) => json(rota.GET(h.request(user, `/api/apontamentos${query}`, { org })));

test("horas apontadas na tarefa herdam a obra dela e somam por pessoa e por obra", async () => {
  const a = await apontar({ taskId: "t-a", minutes: 150, note: "Fiadas 1 a 4" });
  assert.equal(a.status, 201);
  assert.equal(a.body.projectId, "p-a");
  await apontar({ projectId: "p-a", minutes: 90 });
  const lista = await listar();
  assert.equal(lista.body.entries.length, 2);
  assert.deepEqual(lista.body.totals.byMember, [{ memberId: `owner@${orgA}`, minutes: 240 }]);
  assert.deepEqual(lista.body.totals.byProject, [{ projectId: "p-a", projectName: "Casa Alfa", minutes: 240 }]);
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'time_entry.created'").get().n, 2);
});

test("o dia de uma pessoa não passa de 24 horas, e o que foi recusado não deixa rastro", async () => {
  assert.equal((await apontar({ projectId: "p-a", minutes: 1000 })).status, 201);
  const estouro = await apontar({ projectId: "p-a", minutes: 441 });
  assert.equal(estouro.status, 409);
  assert.equal(estouro.body.code, "day_overflow");
  assert.equal((await apontar({ projectId: "p-a", minutes: 440 })).status, 201);
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'time_entry.created'").get().n, 2);
  const amanha = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  assert.equal((await apontar({ projectId: "p-a", minutes: 60, date: amanha })).status, 400);
  assert.equal((await apontar({ minutes: 60 })).status, 400, "sem tarefa nem obra");
});

test("tarefa, obra e pessoa de outra empresa são recusadas", async () => {
  assert.equal((await apontar({ taskId: "t-b", minutes: 60 })).status, 404);
  assert.equal((await apontar({ projectId: "p-b", minutes: 60 })).status, 404);
  assert.equal((await apontar({ projectId: "p-a", minutes: 60, memberId: `owner-b@${orgB}` })).status, 404);
  await apontar({ projectId: "p-a", minutes: 60 });
  assert.equal((await listar("owner-b", "", orgB)).body.entries.length, 0);
});

test("sem a Equipe, a pessoa só aponta, vê e apaga as próprias horas", async () => {
  const campo = h.member("campo", orgA, "Pessoa de Campo", "member", permissions({ team: { view: false, edit: false } }));
  const doDono = (await apontar({ projectId: "p-a", minutes: 60 })).body.id;
  const minha = (await apontar({ taskId: "t-a", minutes: 30 }, "campo")).body.id;
  assert.equal((await apontar({ projectId: "p-a", minutes: 30, memberId: `owner@${orgA}` }, "campo")).status, 403);
  const vista = await listar("campo", `?memberId=${encodeURIComponent(`owner@${orgA}`)}`);
  assert.equal(vista.body.onlyOwn, true);
  assert.deepEqual(vista.body.entries.map((e) => e.memberId), [campo], "o filtro por outra pessoa é ignorado");
  const apagar = (id, user) => json(item.DELETE(h.request(user, `/api/apontamentos/${id}`, { method: "DELETE" }), params({ entryId: id })));
  assert.equal((await apagar(doDono, "campo")).status, 403);
  assert.equal((await apagar(minha, "campo")).status, 204);
  assert.equal((await apagar(doDono, "owner-b")).status, 403, "outra empresa nem chega ao registro");
  assert.equal((await apagar(doDono, "owner")).status, 204);

  h.member("leitor", orgA, "Só Leitura", "member", permissions({ tasks: { view: true, edit: false } }));
  assert.equal((await apontar({ projectId: "p-a", minutes: 30 }, "leitor")).status, 403);
});
