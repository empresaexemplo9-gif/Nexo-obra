import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
const analise = await vite.ssrLoadModule("/lib/orcamento-analise.ts");
test.after(() => vite.close());

let sequencia = 0;
/** Linha de item; o total segue a regra do servidor: round(quantidade × unitário). */
function item(description, quantity, unitPriceCents, extra = {}) {
  const unitCostCents = extra.unitCostCents ?? Math.round(unitPriceCents * 0.8);
  return {
    id: extra.id ?? `i${++sequencia}`, kind: "item", parentItemId: null, code: null, description, unit: "un", quantity, unitPriceCents, unitCostCents,
    totalCents: Math.round(quantity * unitPriceCents), costTotalCents: Math.round(quantity * unitCostCents), costType: "servico", ...extra,
  };
}
const etapa = (id, description) => ({ id, kind: "group", parentItemId: null, code: null, description, unit: "", quantity: 1, unitPriceCents: 0, unitCostCents: 0, totalCents: 0, costTotalCents: 0, costType: "servico" });

test("Curva ABC: A até 80% acumulado, B até 95%, C o resto", () => {
  // Total R$ 1.000,00: 500 + 300 + 100 + 60 + 40. Acumulado: 50, 80, 90, 96, 100.
  const linhas = [item("Reboco", 1, 10000), item("Estrutura", 1, 50000), item("Limpeza", 1, 4000), item("Alvenaria", 1, 30000), item("Pintura", 1, 6000), etapa("g", "Etapa")];
  const curva = analise.curvaAbc(linhas);
  assert.equal(curva.totalCents, 100000);
  assert.deepEqual(curva.linhas.map((l) => [l.description, l.classe, l.cumulativePercent]), [
    ["Estrutura", "A", 50], ["Alvenaria", "A", 80], ["Reboco", "B", 90], ["Pintura", "B", 96], ["Limpeza", "C", 100],
  ]);
  assert.deepEqual(curva.classes.A, { count: 2, totalCents: 80000, sharePercent: 80 });
  assert.deepEqual(curva.classes.B, { count: 2, totalCents: 16000, sharePercent: 16 });
  assert.deepEqual(curva.classes.C, { count: 1, totalCents: 4000, sharePercent: 4 });
  assert.equal(curva.linhas[0].sharePercent, 50);
  assert.equal(curva.linhas.reduce((s, l) => s + l.totalCents, 0), curva.totalCents, "a etapa não entra");
});

test("Curva ABC: o maior item é sempre A e orçamento zerado não divide por zero", () => {
  const dominante = analise.curvaAbc([item("Fundação", 1, 90000), item("Placa", 1, 10000)]);
  assert.deepEqual(dominante.linhas.map((l) => l.classe), ["A", "B"]);
  const zerado = analise.curvaAbc([item("Sem preço", 1, 0)]);
  assert.equal(zerado.totalCents, 0);
  assert.deepEqual(zerado.linhas.map((l) => [l.classe, l.sharePercent, l.cumulativePercent]), [["C", 0, 0]]);
  assert.deepEqual(analise.curvaAbc([]).linhas, []);
});

test("resumo por tipo de custo soma centavos e mostra os cinco tipos", () => {
  const resumo = analise.resumoPorTipo([
    item("Cimento", 10, 3500, { costType: "material", unitCostCents: 3000 }),
    item("Areia", 0.5, 101, { costType: "material", unitCostCents: 101 }),
    item("Pedreiro", 8, 2500, { costType: "mao_de_obra", unitCostCents: 2000 }),
    etapa("g", "Etapa"),
  ]);
  assert.deepEqual(resumo.tipos.map((t) => t.costType), ["material", "mao_de_obra", "equipamento", "terceiros", "servico"]);
  const material = resumo.tipos[0];
  assert.equal(material.label, "Material");
  assert.equal(material.count, 2);
  assert.equal(material.totalCents, 35000 + 51);
  assert.equal(material.costCents, 30000 + 51);
  assert.equal(resumo.tipos[1].totalCents, 20000);
  assert.equal(resumo.tipos[2].count, 0);
  assert.equal(resumo.totalCents, 55051);
  assert.equal(resumo.costCents, 46051);
  assert.equal(material.sharePercent, 63.67);
});

test("comparação casa por código e, sem código, por descrição e unidade normalizadas", () => {
  const base = [
    item("Concreto fck 25", 10, 50000, { code: "CONC-25" }),
    item("Pintura Acrílica", 100, 2000),
    item("Demolição", 1, 30000),
    item("Limpeza final", 1, 5000),
  ];
  const atual = [
    item("Concreto usinado fck 25 MPa", 12, 50000, { code: "conc-25" }),
    item("  pintura   acrilica ", 100, 2200),
    item("Limpeza final", 1, 5000),
    item("Impermeabilização", 20, 4000),
    etapa("g", "Etapa nova"),
  ];
  const c = analise.compararVersoes(base, atual);
  assert.deepEqual(c.added.map((l) => l.description), ["Impermeabilização"]);
  assert.deepEqual(c.removed.map((l) => l.description), ["Demolição"]);
  assert.equal(c.unchangedCount, 1);
  assert.equal(c.changed.length, 2);
  const [concreto, pintura] = c.changed;
  assert.deepEqual([concreto.quantityChanged, concreto.priceChanged, concreto.quantityDelta, concreto.totalDeltaCents], [true, false, 2, 100000]);
  assert.deepEqual([pintura.quantityChanged, pintura.priceChanged, pintura.unitPriceDeltaCents, pintura.totalDeltaCents], [false, true, 200, 20000]);
  assert.equal(c.baseTotalCents, 500000 + 200000 + 30000 + 5000);
  assert.equal(c.currentTotalCents, 600000 + 220000 + 5000 + 80000);
  assert.equal(c.differenceCents, 170000);
  assert.equal(c.differencePercent, 23.13);
});

test("comparação: mesma descrição com unidade diferente não casa; repetidos casam em ordem", () => {
  const c = analise.compararVersoes(
    [item("Tubo PVC", 1, 1000, { unit: "m" }), item("Ponto", 1, 100), item("Ponto", 2, 100)],
    [item("Tubo PVC", 1, 1000, { unit: "un" }), item("Ponto", 1, 100), item("Ponto", 3, 100)],
  );
  assert.equal(c.added.length, 1);
  assert.equal(c.removed.length, 1);
  assert.equal(c.unchangedCount, 1);
  assert.deepEqual(c.changed.map((l) => [l.before.quantity, l.after.quantity]), [[2, 3]]);
});

test("inconsistências apontam o item de origem", () => {
  const linhas = [
    etapa("g-vazia", "Cobertura"),
    etapa("g-cheia", "Fundação"),
    item("Estaca", 10, 10000, { id: "estaca", parentItemId: "g-cheia", code: "F-01" }),
    item("Estaca repetida", 1, 10000, { id: "repetida", code: "f-01" }),
    item("Sem custo", 1, 500, { id: "sem-custo", unitCostCents: 0 }),
    item("Prejuízo", 1, 500, { id: "prejuizo", unitCostCents: 900 }),
    item("Sem quantidade", 0, 500, { id: "sem-qtd" }),
    item("Lona", 2, 300, { id: "lona-1" }),
    item("lona ", 3, 300, { id: "lona-2" }),
  ];
  const achadas = analise.inconsistencias(linhas);
  const de = (type) => achadas.filter((a) => a.type === type).map((a) => a.itemId);
  assert.deepEqual(de("grupo_vazio"), ["g-vazia"]);
  assert.deepEqual(de("custo_zero"), ["sem-custo"]);
  assert.deepEqual(de("preco_abaixo_do_custo"), ["prejuizo"]);
  assert.deepEqual(de("quantidade_zero"), ["sem-qtd"]);
  assert.deepEqual(de("duplicado"), ["repetida", "lona-2"]);
  assert.deepEqual(de("concentracao"), ["estaca"], "a estaca é R$ 1.000 de R$ 1.125");
  for (const achada of achadas) {
    assert.ok(linhas.some((l) => l.id === achada.itemId));
    assert.ok(achada.message.length > 5 && achada.itemDescription);
  }
  assert.match(achadas.find((a) => a.itemId === "repetida").message, /F-01/);
});

test("orçamento coerente não acusa nada; item único não é concentração", () => {
  assert.deepEqual(analise.inconsistencias([item("Único", 1, 1000)]), []);
  const quatro = [item("A", 1, 2500), item("B", 1, 2500), item("C", 1, 2500), item("D", 1, 2500)];
  assert.deepEqual(analise.inconsistencias(quatro), [], "25% cada fica abaixo do limite de 30%");
  assert.equal(analise.inconsistencias([item("A", 1, 3001), item("B", 1, 6999)]).filter((a) => a.type === "concentracao").length, 2);
});
