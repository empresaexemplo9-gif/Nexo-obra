import assert from "node:assert/strict";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
const obra = await vite.ssrLoadModule("/lib/obra.ts");
after(() => vite.close());

const A = { id: "A", kind: "stage", plannedStart: "2026-01-16", plannedEnd: "2026-02-14", plannedCents: 100000 };
const B = { id: "B", kind: "stage", plannedStart: "2026-02-01", plannedEnd: "2026-02-28", plannedCents: 300000 };
const MARCO = { id: "M", kind: "milestone", plannedStart: null, plannedEnd: "2026-02-20", plannedCents: 0 };
const medicoes = [
  { stageId: "A", measuredOn: "2026-01-20", percent: 50 },
  { stageId: "A", measuredOn: "2026-02-10", percent: 50 },
  { stageId: "B", measuredOn: "2026-02-10", percent: 25 },
];

test("avanço físico pondera pelo valor previsto; sem valor, pesos iguais; marco não pesa", () => {
  // (100000 × 100 + 300000 × 25) ÷ 400000 = 43,75
  assert.equal(obra.avancoFisico([A, B, MARCO], medicoes), 43.75);
  assert.equal(obra.avancoFisico([A, B, MARCO], [...medicoes, { stageId: "M", measuredOn: "2026-02-20", percent: 100 }]), 43.75, "marco medido não mexe no avanço");
  const semValor = [{ ...A, plannedCents: 0 }, { ...B, plannedCents: 0 }];
  assert.equal(obra.avancoFisico(semValor, medicoes), 62.5, "(100 + 25) ÷ 2");
  assert.equal(obra.avancoFisico([], []), 0);
  assert.equal(obra.percentualPorEtapa([{ stageId: "A", measuredOn: "2026-01-01", percent: 70 }, { stageId: "A", measuredOn: "2026-01-02", percent: 70 }]).get("A"), 100, "nunca passa de 100");
  assert.equal(obra.valorMedido(300000, 25), 75000);
});

test("cronograma físico-financeiro distribui o previsto por dia e fecha com o valor da etapa", () => {
  const c = obra.cronogramaFisicoFinanceiro([A, B, MARCO], medicoes, "2026-02-15");
  assert.equal(c.hasValues, true);
  assert.equal(c.totalPlannedCents, 400000);
  assert.deepEqual(c.months.map((m) => m.month), ["2026-01", "2026-02"]);
  // A tem 30 dias: 16 em janeiro (53.333) e 14 em fevereiro (46.667). B cai inteira em fevereiro.
  assert.deepEqual(c.months.map((m) => m.plannedCents), [53333, 346667]);
  assert.deepEqual(c.months.map((m) => m.plannedCumCents), [53333, 400000]);
  assert.deepEqual(c.months.map((m) => m.actualCents), [50000, 125000]);
  assert.deepEqual(c.months.map((m) => m.actualCumCents), [50000, 175000]);
  assert.deepEqual(c.months.map((m) => m.plannedCumPercent), [13.3, 100]);
  assert.deepEqual(c.months.map((m) => m.actualCumPercent), [12.5, 43.8]);
  assert.equal(c.unscheduledStages, 0);
});

test("mês futuro não tem realizado, etapa sem data fica fora do previsto e é declarada", () => {
  const c = obra.cronogramaFisicoFinanceiro([A, B, { id: "C", kind: "stage", plannedStart: null, plannedEnd: null, plannedCents: 50000 }], medicoes.slice(0, 1), "2026-01-25");
  assert.deepEqual(c.months.map((m) => m.actualCumCents), [50000, null]);
  assert.equal(c.unscheduledStages, 1);
  assert.equal(c.unscheduledCents, 50000);
  assert.equal(c.totalPlannedCents, 450000);
  assert.equal(c.months[1].plannedCumCents, 400000, "o previsto da curva não inclui o que não tem data");
  // Sem nenhum valor, a curva é física: percentuais com pesos iguais e centavos zerados.
  const fisica = obra.cronogramaFisicoFinanceiro([{ ...A, plannedCents: 0 }, { ...B, plannedCents: 0 }], medicoes, "2026-02-15");
  assert.equal(fisica.hasValues, false);
  assert.deepEqual(fisica.months.map((m) => m.plannedCents), [0, 0]);
  assert.deepEqual(fisica.months.map((m) => m.actualCumPercent), [25, 62.5]);
  assert.equal(fisica.months[1].plannedCumPercent, 100);
  assert.deepEqual(obra.cronogramaFisicoFinanceiro([], [], "2026-02-15").months, []);
});

test("desvio de prazo compara o que deveria estar pronto hoje com o medido", () => {
  // B: 28 dias; em 15/02 deveriam estar 15 ÷ 28 = 53,57 %; medido 25 %.
  assert.deepEqual(obra.desvioDaEtapa(B, 25, "2026-02-15"), { expectedPercent: 53.57, deviationPercent: -28.57, situacao: "atrasada" });
  assert.equal(obra.desvioDaEtapa(B, 80, "2026-02-15").situacao, "adiantada");
  assert.equal(obra.desvioDaEtapa(B, 0, "2026-01-10").situacao, "nao_iniciada");
  assert.equal(obra.desvioDaEtapa(B, 60, "2026-03-10").deviationPercent, -40, "depois do fim previsto, o esperado é 100");
  assert.equal(obra.desvioDaEtapa(B, 100, "2026-02-15").situacao, "concluida");
  assert.deepEqual(obra.desvioDaEtapa({ ...B, plannedStart: null }, 10, "2026-02-15"), { expectedPercent: null, deviationPercent: null, situacao: "sem_datas" });
  assert.equal(obra.desvioDaEtapa(MARCO, 0, "2026-02-19").situacao, "nao_iniciada");
  assert.equal(obra.desvioDaEtapa(MARCO, 0, "2026-02-20").situacao, "atrasada", "marco vence no próprio dia");
});

test("previsão de término usa o ritmo medido e diz sem base quando não há", () => {
  assert.equal(obra.previsaoDeTermino([A, B], [], "2026-02-15").status, "sem_base");
  assert.equal(obra.previsaoDeTermino([A, B], medicoes.slice(0, 1), "2026-02-15").status, "sem_base");
  assert.equal(obra.previsaoDeTermino([A, B], [medicoes[1], medicoes[2]], "2026-02-15").status, "sem_base", "duas medições no mesmo dia não dão ritmo");
  // De 20/01 (12,5 %) a 10/02 (43,75 %): 31,25 % em 21 dias = 1,488 %/dia.
  // Faltam 56,25 % → 38 dias a partir de hoje (15/02) = 25/03.
  const p = obra.previsaoDeTermino([A, B], medicoes, "2026-02-15");
  assert.deepEqual(p, { status: "prevista", date: "2026-03-25", percentPerDay: 1.488, measurements: 3 });
  assert.equal(obra.previsaoDeTermino([A, B], medicoes, "2026-02-01").date, "2026-03-20", "antes da última medição, conta a partir dela");
  const fim = obra.previsaoDeTermino([A], medicoes.slice(0, 2), "2026-03-01");
  assert.deepEqual(fim, { status: "concluida", date: "2026-02-10" });
});
