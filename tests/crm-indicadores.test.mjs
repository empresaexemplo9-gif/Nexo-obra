import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";

import { createHarness, orgA, orgB, permissions } from "./helpers/api-harness.mjs";

const h = await createHarness();
const rota = await h.load("/app/api/crm/indicadores/route.ts");
const conta = await h.load("/lib/crm-indicadores.ts");
after(() => h.close());

const ana = `owner@${orgA}`;
let caio;

// Carteira da empresa A, conferida à mão nos testes abaixo. Valores em centavos.
//   abertas:  o1 novo 100000×10%  | o2 proposta 300000×50% | o3 negociação 333333×33% | o4 novo 50000×20%
//   ganhas:   o5 800000 (10 dias, pela mudança de etapa) | o6 400000 (20 dias, pela atualização) | o10 999999 (dez/2025)
//   perdidas: o7 200000 "Preço" | o8 100000 "preço " | o9 70000 "Prazo"
beforeEach(() => {
  h.reset();
  caio = h.member("caio", orgA, "Caio Vendas");
  const db = h.db.sqlite;
  db.prepare("INSERT INTO clients(id,organization_id,name,created_at,updated_at) VALUES ('cli-a',?,'Marina',0,0)").run(orgA);
  db.prepare("INSERT INTO clients(id,organization_id,name,created_at,updated_at) VALUES ('cli-b',?,'Da B',0,0)").run(orgB);
  const inserir = db.prepare(`INSERT INTO crm_opportunities(id,organization_id,client_id,title,stage,estimated_value_cents,probability_percent,
    owner_member_id,next_action_at,lost_reason,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const a = (id, stage, valor, prob, dono, proximo, motivo, origem, criada, atualizada) =>
    inserir.run(id, orgA, "cli-a", id, stage, valor, prob, dono, proximo, motivo, origem, criada, atualizada);
  a("o1", "new", 100000, 10, ana, "2026-07-15T10:00:00-03:00", null, "Site", "2026-03-01 00:00:00", "2026-03-01 00:00:00");
  a("o2", "proposal", 300000, 50, caio, "2026-07-20T10:00:00-03:00", null, "Indicação", "2026-03-01 00:00:00", "2026-03-01 00:00:00");
  a("o3", "negotiation", 333333, 33, caio, "2026-08-05T10:00:00-03:00", null, "Indicação", "2026-03-01 00:00:00", "2026-03-01 00:00:00");
  a("o4", "new", 50000, 20, null, null, null, "", "2026-03-01 00:00:00", "2026-03-01 00:00:00");
  a("o5", "won", 800000, 100, ana, null, null, "Indicação", "2026-01-01 00:00:00", "2026-03-01 00:00:00");
  a("o6", "won", 400000, 100, caio, null, null, "Site", "2026-02-01 00:00:00", "2026-02-21 00:00:00");
  a("o7", "lost", 200000, 30, caio, null, "Preço", "Site", "2026-02-01 00:00:00", "2026-03-05 00:00:00");
  a("o8", "lost", 100000, 10, ana, null, "preço ", "Indicação", "2026-02-01 00:00:00", "2026-03-10 00:00:00");
  a("o9", "lost", 70000, 0, ana, null, "Prazo", "", "2026-02-01 00:00:00", "2026-03-15 00:00:00");
  a("o10", "won", 999999, 100, ana, null, null, "Site", "2025-12-10 00:00:00", "2025-12-20 00:00:00");
  // o5 foi ganha em 11/01 (histórico), embora tenha sido mexida depois, em 01/03.
  db.prepare("INSERT INTO crm_activities(id,organization_id,opportunity_id,client_id,kind,summary,occurred_at,author_name) VALUES ('a1',?,'o5','cli-a','stage_change','Negociação → Ganho','2026-01-11T00:00:00.000Z','Ana')").run(orgA);
  db.prepare("INSERT INTO crm_activities(id,organization_id,opportunity_id,client_id,kind,summary,occurred_at,author_name) VALUES ('a2',?,'o5','cli-a','note','Anotação posterior','2026-02-25T00:00:00.000Z','Ana')").run(orgA);
  // Empresa B: valores gritantes, para o vazamento aparecer em qualquer soma.
  inserir.run("b1", orgB, "cli-b", "b1", "won", 90_000_000, 100, null, null, null, "Site", "2026-01-01 00:00:00", "2026-01-02 00:00:00");
  inserir.run("b2", orgB, "cli-b", "b2", "new", 70_000_000, 100, null, "2026-07-01T10:00:00-03:00", null, "Site", "2026-01-01 00:00:00", "2026-01-02 00:00:00");
});

const ler = async (query = "", user = "owner", org = orgA) => {
  const response = await rota.GET(h.request(user, `/api/crm/indicadores${query}`, { org }));
  return { status: response.status, body: await response.json() };
};
const porChave = (linhas, chave) => Object.fromEntries(linhas.map((linha) => [linha[chave], linha]));

test("indicadores do primeiro trimestre batem com a conta feita à mão", async () => {
  const { status, body } = await ler("?desde=2026-01-01&ate=2026-03-31");
  assert.equal(status, 200);
  assert.deepEqual(body.period, { desde: "2026-01-01", ate: "2026-03-31" });

  const etapas = porChave(body.stages, "stage");
  assert.deepEqual(etapas.new, { stage: "new", count: 2, valueCents: 150000, weightedCents: 20000 });
  assert.deepEqual(etapas.proposal, { stage: "proposal", count: 1, valueCents: 300000, weightedCents: 150000 });
  assert.deepEqual(etapas.negotiation, { stage: "negotiation", count: 1, valueCents: 333333, weightedCents: 110000 }, "333333 × 33% = 109999,89 → 110000");
  assert.deepEqual(etapas.won, { stage: "won", count: 2, valueCents: 1200000, weightedCents: 1200000 }, "o10 fechou em dezembro e fica fora");
  assert.deepEqual(etapas.lost, { stage: "lost", count: 3, valueCents: 370000, weightedCents: 70000 });
  assert.deepEqual(body.open, { count: 4, valueCents: 783333, weightedCents: 280000 });

  assert.deepEqual(body.conversion, { won: 2, lost: 3, closed: 5, rate: 0.4, averageTicketCents: 600000, averageCycleDays: 15, wonValueCents: 1200000 });

  assert.deepEqual(body.lossReasons, [
    { reason: "Preço", count: 2, valueCents: 300000 },
    { reason: "Prazo", count: 1, valueCents: 70000 },
  ], "motivo é agrupado sem diferenciar maiúscula nem espaço");

  const origens = porChave(body.sources, "source");
  assert.deepEqual(origens["Indicação"], { source: "Indicação", open: 2, won: 1, lost: 1, wonValueCents: 800000, closed: 2, rate: 0.5 });
  assert.deepEqual(origens.Site, { source: "Site", open: 1, won: 1, lost: 1, wonValueCents: 400000, closed: 2, rate: 0.5 });
  assert.deepEqual(origens[""], { source: "", open: 1, won: 0, lost: 1, wonValueCents: 0, closed: 1, rate: 0 });

  const donos = porChave(body.owners, "ownerName");
  assert.deepEqual(donos["Ana Dona"], { ownerMemberId: ana, ownerName: "Ana Dona", open: 1, won: 1, lost: 2, wonValueCents: 800000, rate: 0.3333 });
  assert.deepEqual(donos["Caio Vendas"], { ownerMemberId: caio, ownerName: "Caio Vendas", open: 2, won: 1, lost: 1, wonValueCents: 400000, rate: 0.5 });
  assert.deepEqual(donos.null, { ownerMemberId: null, ownerName: null, open: 1, won: 0, lost: 0, wonValueCents: 0, rate: null });

  assert.deepEqual(body.forecast, {
    months: [{ month: "2026-07", count: 2, weightedCents: 160000 }, { month: "2026-08", count: 1, weightedCents: 110000 }],
    undated: { count: 1, weightedCents: 10000 },
  });
});

test("sem período entra tudo; período sem encerramento devolve null onde não há base", async () => {
  const tudo = (await ler()).body;
  assert.deepEqual(tudo.period, { desde: null, ate: null });
  assert.deepEqual(tudo.conversion, { won: 3, lost: 3, closed: 6, rate: 0.5, averageTicketCents: 733333, averageCycleDays: 13.3, wonValueCents: 2199999 });

  const vazio = (await ler("?desde=2030-01-01&ate=2030-12-31")).body;
  assert.equal(vazio.conversion.closed, 0);
  assert.equal(vazio.conversion.rate, null);
  assert.equal(vazio.conversion.averageTicketCents, null);
  assert.equal(vazio.conversion.averageCycleDays, null);
  assert.deepEqual(vazio.lossReasons, []);
  assert.equal(vazio.open.count, 4, "as abertas são a fotografia de agora, com ou sem período");

  h.db.sqlite.prepare("UPDATE crm_opportunities SET next_action_at = NULL WHERE organization_id = ?").run(orgA);
  const semData = (await ler()).body;
  assert.equal(semData.forecast.months, null, "sem data de próximo passo não há previsão");
  assert.deepEqual(semData.forecast.undated, { count: 4, weightedCents: 280000 });
});

test("cada empresa vê só os próprios números", async () => {
  const b = (await ler("", "owner-b", orgB)).body;
  assert.deepEqual(b.conversion, { won: 1, lost: 0, closed: 1, rate: 1, averageTicketCents: 90_000_000, averageCycleDays: 1, wonValueCents: 90_000_000 });
  assert.deepEqual(b.open, { count: 1, valueCents: 70_000_000, weightedCents: 70_000_000 });
  assert.deepEqual(b.owners, [{ ownerMemberId: null, ownerName: null, open: 1, won: 1, lost: 0, wonValueCents: 90_000_000, rate: 1 }]);
  const a = (await ler()).body;
  assert.equal(a.conversion.wonValueCents, 2199999, "nada da empresa B entra na A");
  assert.equal(a.open.valueCents, 783333);
});

test("não corta em 300: a conta é feita no banco sobre todas as oportunidades", async () => {
  const inserir = h.db.sqlite.prepare("INSERT INTO crm_opportunities(id,organization_id,client_id,title,stage,estimated_value_cents,probability_percent) VALUES (?,?,'cli-a',?,'new',1000,50)");
  for (let i = 0; i < 400; i += 1) inserir.run(`lote-${i}`, orgA, `Lote ${i}`);
  const { body } = await ler();
  assert.equal(body.open.count, 404);
  assert.equal(body.open.valueCents, 783333 + 400_000);
  assert.equal(body.open.weightedCents, 280000 + 200_000);
});

test("período inválido é 400 e quem não vê o CRM recebe 403", async () => {
  assert.equal((await ler("?desde=31/01/2026")).status, 400);
  assert.equal((await ler("?desde=2026-03-01&ate=2026-01-01")).status, 400);
  h.member("fora", orgA, "Sem CRM", "member", permissions({ crm: { view: false, edit: false } }));
  assert.equal((await ler("", "fora")).status, 403);
});

test("cálculo puro: razão, ticket, ciclo e previsão sem base", () => {
  assert.equal(conta.ratio(1, 3), 0.3333);
  assert.equal(conta.ratio(0, 0), null);
  assert.deepEqual(conta.conversionSummary({ won: 0, lost: 4, wonValueCents: 0, wonCycleDaysSum: null }),
    { won: 0, lost: 4, closed: 4, rate: 0, averageTicketCents: null, averageCycleDays: null, wonValueCents: 0 });
  assert.equal(conta.conversionSummary({ won: 3, lost: 0, wonValueCents: 1000, wonCycleDaysSum: 10 }).averageTicketCents, 333);
  assert.equal(conta.conversionSummary({ won: 3, lost: 0, wonValueCents: 1000, wonCycleDaysSum: 10 }).averageCycleDays, 3.3);
  assert.deepEqual(conta.forecast([]), { months: null, undated: { count: 0, weightedCents: 0 } });
  assert.deepEqual(conta.forecast([{ month: "2026-09", count: 1, weightedCents: 5 }, { month: null, count: 2, weightedCents: 7 }, { month: "2026-08", count: 1, weightedCents: 3 }]),
    { months: [{ month: "2026-08", count: 1, weightedCents: 3 }, { month: "2026-09", count: 1, weightedCents: 5 }], undated: { count: 2, weightedCents: 7 } });
});
