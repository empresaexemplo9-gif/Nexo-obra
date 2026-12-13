import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";

import { createHarness, orgA, params } from "./helpers/api-harness.mjs";

const h = await createHarness();
const lista = await h.load("/app/api/proposals/route.ts");
const item = await h.load("/app/api/proposals/[proposalId]/route.ts");
const envio = await h.load("/app/api/proposals/[proposalId]/send/route.ts");
const aceite = await h.load("/app/api/proposta/[token]/accept/route.ts");
const servidor = await h.load("/lib/server/proposals.ts");
const regras = await h.load("/lib/proposals.ts");
after(() => h.close());

beforeEach(() => {
  h.reset();
  h.runtime.SESSION_SECRET = "segredo-de-sessao-com-mais-de-32-caracteres";
  h.db.sqlite.prepare("INSERT INTO clients(id,organization_id,name,created_at,updated_at) VALUES ('cli-a',?,'Marina Costa',0,0)").run(orgA);
});

const json = async (response) => ({ status: response.status, body: await response.json() });
const soma = (parcelas) => parcelas.reduce((total, parcela) => total + parcela.valorCents, 0);
const p = (extra) => ({ id: Math.random().toString(36).slice(2, 10), descricao: "Parcela", vencimentoDias: 0, ...extra });

async function nova(itens = [{ id: "x", description: "Projeto", unit: "vb", quantity: 1, unitPriceCents: 100000 }]) {
  const criada = await json(await lista.POST(h.request("owner", "/api/proposals", { method: "POST", json: { title: "Projeto", clientId: "cli-a" } })));
  const id = criada.body.proposal.id;
  const base = { ...criada.body.proposal.content, items: itens };
  const salvar = async (parcelas, extra = {}) => json(await item.PATCH(h.request("owner", `/api/proposals/${id}`, { method: "PATCH", json: { content: { ...base, ...extra, ...(parcelas ? { parcelas } : {}) } } }), params({ proposalId: id })));
  return { id, base, salvar };
}

test("total que não divide: a última parcela absorve o resto e a soma é exata", () => {
  const tres = regras.gerarParcelas({ entradaPercentual: 0, quantidade: 3, intervaloDias: 30 });
  assert.deepEqual(tres.map((parcela) => parcela.percentual), [33.3333, 33.3333, 33.3334]);
  assert.deepEqual(tres.map((parcela) => parcela.vencimentoDias), [30, 60, 90]);
  assert.equal(regras.parcelasProblem(tres, 100000), null);
  const emCentavos = regras.parcelasEmCentavos(tres, 100000);
  assert.deepEqual(emCentavos.map((parcela) => parcela.valorCents), [33333, 33333, 33334]);
  assert.equal(soma(emCentavos), 100000);

  // R$ 100,01 em três: 3333,67 → 3334, 3334, e a última fica com o que sobra.
  assert.deepEqual(regras.parcelasEmCentavos(tres, 10001).map((parcela) => parcela.valorCents), [3334, 3334, 3333]);

  for (const total of [1, 2, 7, 99, 100, 101, 33333, 1_234_567, 99_999_999]) {
    for (const [entrada, quantidade] of [[0, 3], [30, 3], [12.5, 7], [50, 1], [0, 11], [33.3333, 6], [100, 0]]) {
      const parcelas = regras.gerarParcelas({ entradaPercentual: entrada, quantidade, intervaloDias: 30 });
      assert.equal(regras.parcelasProblem(parcelas, total), null, `${entrada}% + ${quantidade}`);
      const calculadas = regras.parcelasEmCentavos(parcelas, total);
      assert.equal(soma(calculadas), total, `total ${total}, ${entrada}% + ${quantidade}`);
      assert.ok(calculadas.every((parcela) => Number.isInteger(parcela.valorCents) && parcela.valorCents >= 0));
    }
  }
});

test("entrada mais parcelas: descrição, vencimento e valores", () => {
  const parcelas = regras.gerarParcelas({ entradaPercentual: 30, quantidade: 3, intervaloDias: 30 });
  assert.deepEqual(parcelas.map((parcela) => parcela.descricao), ["Entrada", "Parcela 1 de 3", "Parcela 2 de 3", "Parcela 3 de 3"]);
  assert.deepEqual(parcelas.map((parcela) => parcela.percentual), [30, 23.3333, 23.3333, 23.3334]);
  assert.deepEqual(regras.parcelasEmCentavos(parcelas, 430000).map((parcela) => parcela.valorCents), [129000, 100333, 100333, 100334]);
  assert.equal(regras.parcelaVencimento({ vencimentoDias: 0, data: null }), "No aceite");
  assert.equal(regras.parcelaVencimento({ vencimentoDias: 30, data: null }), "30 dias após o aceite");
  assert.equal(regras.parcelaVencimento({ vencimentoDias: null, data: "2026-03-05" }), "5 de março de 2026");
});

test("validação pura: soma dos percentuais, soma dos valores e mistura", () => {
  assert.match(regras.parcelasProblem([p({ percentual: 50 }), p({ percentual: 49.99 })], 1000), /somam 99,99%/);
  assert.match(regras.parcelasProblem([p({ percentual: 60 }), p({ percentual: 60 })], 1000), /somam 120%/);
  assert.equal(regras.parcelasProblem([p({ percentual: 33.33 }), p({ percentual: 33.33 }), p({ percentual: 33.34 })], 1000), null);
  assert.match(regras.parcelasProblem([p({ valorCents: 500 }), p({ valorCents: 499 })], 1000), /Ajuste as parcelas/);
  assert.equal(regras.parcelasProblem([p({ valorCents: 500 }), p({ valorCents: 500 })], 1000), null);
  assert.match(regras.parcelasProblem([p({ valorCents: 500 }), p({ percentual: 50 })], 1000), /em todas/);
  assert.match(regras.parcelasProblem([p({ percentual: 99.99995 }), p({ percentual: 0.00005 })], 1000), /quatro casas/);
  assert.equal(regras.parcelasProblem(undefined, 1000), null);
  assert.equal(regras.parcelasProblem([], 1000), null);
  assert.deepEqual(regras.parcelasEmCentavos([p({ percentual: 50 })], 1000), [], "cronograma que não fecha não gera parcela");
});

test("o servidor recusa cronograma que não fecha com o total e aceita o que fecha", async () => {
  const proposta = await nova();
  const naoFecha = await proposta.salvar([p({ percentual: 50 }), p({ percentual: 40 })]);
  assert.equal(naoFecha.status, 400);
  assert.match(naoFecha.body.details.content.join(" "), /somam 90%/);
  assert.equal((await proposta.salvar([p({ valorCents: 50000 }), p({ valorCents: 49999 })])).status, 400, "um centavo a menos é recusado");
  assert.equal((await proposta.salvar([p({ percentual: 100, valorCents: 100000 })])).status, 400, "percentual e valor juntos");
  assert.equal((await proposta.salvar([{ id: "a", descricao: "Sem vencimento", percentual: 100 }])).status, 400);
  assert.equal((await proposta.salvar([p({ percentual: 100, data: "2026-02-30", vencimentoDias: undefined })])).status, 400, "data inexistente");
  assert.equal(JSON.parse(h.db.sqlite.prepare("SELECT content_json FROM proposals WHERE id = ?").get(proposta.id).content_json).parcelas, undefined, "nada inválido foi gravado");

  const fecha = await proposta.salvar([p({ descricao: "Entrada", valorCents: 30000 }), { id: "b", descricao: "Na entrega", valorCents: 70000, data: "2026-12-20" }]);
  assert.equal(fecha.status, 200);
  assert.equal(fecha.body.proposal.content.parcelas.length, 2);
  // Mudou o total sem ajustar as parcelas em valor: recusado. Em percentual, continua valendo.
  const desconto = await proposta.salvar([p({ valorCents: 30000 }), p({ valorCents: 70000 })], { discountCents: 1 });
  assert.equal(desconto.status, 400);
  assert.equal((await proposta.salvar(regras.gerarParcelas({ entradaPercentual: 40, quantidade: 2, intervaloDias: 15 }), { discountCents: 1 })).status, 200);
});

test("proposta antiga, sem parcelas, continua abrindo igual", async () => {
  const proposta = await nova();
  assert.equal((await proposta.salvar(null)).status, 200);
  const guardado = JSON.parse(h.db.sqlite.prepare("SELECT content_json FROM proposals WHERE id = ?").get(proposta.id).content_json);
  assert.equal("parcelas" in guardado, false);
  const lido = servidor.parseContent(JSON.stringify(guardado));
  assert.equal(lido.parcelas, undefined);
  assert.deepEqual(regras.parcelasEmCentavos(lido.parcelas, 100000), []);
  const aberta = await json(await item.GET(h.request("owner", `/api/proposals/${proposta.id}`), params({ proposalId: proposta.id })));
  assert.equal(aberta.status, 200);
});

test("a cópia aceita guarda as parcelas em centavos e com o vencimento resolvido", async () => {
  const proposta = await nova([{ id: "x", description: "Projeto", unit: "vb", quantity: 1, unitPriceCents: 100001 }]);
  const parcelas = [
    { id: "e", descricao: "Entrada", percentual: 33.3333, vencimentoDias: 0 },
    { id: "m", descricao: "Meio", percentual: 33.3333, vencimentoDias: 30 },
    { id: "f", descricao: "Entrega", percentual: 33.3334, data: "2027-01-15" },
  ];
  assert.equal((await proposta.salvar(parcelas)).status, 200);
  const saida = await json(await envio.POST(h.request("owner", `/api/proposals/${proposta.id}/send`, { method: "POST", json: { channel: "link" } }), params({ proposalId: proposta.id })));
  const token = saida.body.proposal.link.split("/proposta/")[1];
  const publica = servidor.publicProposalView(await servidor.loadProposalByToken(h.db, token));
  assert.equal(publica.content.parcelas.length, 3, "a página do cliente recebe o cronograma");

  const versao = h.db.sqlite.prepare("SELECT updated_at FROM proposals WHERE id = ?").get(proposta.id).updated_at;
  const antes = Date.now();
  const resposta = await aceite.POST(new Request(`https://platform.test/api/proposta/${token}/accept`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Marina Costa", agree: true, version: versao }),
  }), params({ token }));
  assert.equal(resposta.status, 200);
  const copia = JSON.parse(h.db.sqlite.prepare("SELECT accepted_snapshot_json FROM proposals WHERE id = ?").get(proposta.id).accepted_snapshot_json);
  assert.equal(copia.totalCents, 100001);
  assert.deepEqual(copia.parcelas.map((parcela) => parcela.valorCents), [33334, 33334, 33333]);
  assert.equal(soma(copia.parcelas), 100001);
  assert.equal(copia.content.parcelas.length, 3, "o conteúdo aceito também leva o cronograma como foi escrito");
  const dia = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  assert.equal(copia.parcelas[0].venceEm, dia(antes));
  assert.equal(copia.parcelas[1].venceEm, dia(antes + 30 * 86_400_000));
  assert.equal(copia.parcelas[2].venceEm, "2027-01-15");
});
