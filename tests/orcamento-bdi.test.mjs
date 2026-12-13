import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
const bdi = await vite.ssrLoadModule("/lib/orcamento-bdi.ts");
test.after(() => vite.close());

const zero = bdi.COMPOSICAO_BDI_VAZIA;

test("fórmula do Acórdão TCU 2622/2013 com exemplo conferido à mão", () => {
  // AC 4,00 · S 0,40 · R 1,27 · G 0,40 → 1 + 0,0607 = 1,0607
  // DF 1,23 → 1,0607 × 1,0123 = 1,07374661
  // L 7,40  → 1,07374661 × 1,074 = 1,15320385914
  // I = PIS 0,65 + COFINS 3,00 + ISS 2,50 + CPRB 0 = 6,15 → ÷ 0,9385 = 1,228773…
  // BDI = 22,88%
  const composicao = { administracaoCentral: 4, seguro: 0.4, risco: 1.27, garantia: 0.4, despesaFinanceira: 1.23, lucro: 7.4, pis: 0.65, cofins: 3, iss: 2.5, cprb: 0 };
  assert.equal(bdi.tributosBdi(composicao), 6.15);
  assert.equal(bdi.calcularBdi(composicao), 22.88);
});

test("cada parcela entra no lugar certo da fórmula", () => {
  assert.equal(bdi.calcularBdi(zero), 0);
  assert.equal(bdi.calcularBdi({ ...zero, lucro: 10 }), 10);
  assert.equal(bdi.calcularBdi({ ...zero, administracaoCentral: 2, seguro: 1, risco: 1, garantia: 1 }), 5, "AC, S, R e G somam entre si");
  assert.equal(bdi.calcularBdi({ ...zero, despesaFinanceira: 10, lucro: 10 }), 21, "DF e L multiplicam: 1,1 × 1,1");
  assert.equal(bdi.calcularBdi({ ...zero, iss: 5, cofins: 3, pis: 1, cprb: 1 }), 11.11, "tributos dividem: 1 ÷ 0,9");
  assert.equal(bdi.calcularBdi({ ...zero, cprb: 4.5 }), 4.71, "CPRB é tributo: 1 ÷ 0,955");
});

test("composição inválida é recusada com o motivo, nunca calculada", () => {
  assert.match(bdi.erroDaComposicaoBdi({ ...zero, lucro: -1 }), /Lucro/);
  assert.match(bdi.erroDaComposicaoBdi({ ...zero, risco: Number.NaN }), /Risco/);
  assert.match(bdi.erroDaComposicaoBdi({ ...zero, iss: 60, cofins: 40 }), /tributos/);
  assert.match(bdi.erroDaComposicaoBdi({ ...zero, lucro: 100, despesaFinanceira: 100 }), /passa de 200%/);
  assert.throws(() => bdi.calcularBdi({ ...zero, iss: 60, cofins: 40 }));
  assert.equal(bdi.erroDaComposicaoBdi(zero), null);
});

test("leitura do que está gravado não inventa composição", () => {
  const composicao = { ...zero, lucro: 8, iss: 3 };
  assert.deepEqual(bdi.lerComposicaoBdi(JSON.stringify(composicao)), composicao);
  assert.equal(bdi.lerComposicaoBdi(null), null);
  assert.equal(bdi.lerComposicaoBdi("{quebrado"), null);
  assert.equal(bdi.lerComposicaoBdi(JSON.stringify({ lucro: 8 })), null, "faltando parcela não vale");
});
