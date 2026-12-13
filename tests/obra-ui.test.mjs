import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { installDom, stubFetch, textOf } from "./dom-harness.mjs";

// Telas da central da obra: estados de carregado, vazio, sem acesso e indisponível
// (o que a demonstração pública recebe, já que as rotas novas não existem lá).

const dom = installDom();
// O formulário é do jsdom; o FormData global do Node não o aceita.
globalThis.FormData = dom.window.FormData;
const React = (await import("react")).default;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: {
  "@": root,
  "next/image": fileURLToPath(new URL("./stubs/next-image.mjs", import.meta.url)),
  "next/link": fileURLToPath(new URL("./stubs/next-link.mjs", import.meta.url)),
} }, server: { middlewareMode: true } });
const { EtapasMedicoes } = await vite.ssrLoadModule("/components/obra/etapas-medicoes.tsx");
const { ResultadoCusto } = await vite.ssrLoadModule("/components/obra/resultado-custo.tsx");
const { ComprasDaObra } = await vite.ssrLoadModule("/components/obra/compras-da-obra.tsx");
const { ScheduleTimeline } = await vite.ssrLoadModule("/components/schedule-timeline.tsx");
after(async () => { await vite.close(); dom.cleanup(); });

let container; let reactRoot;
beforeEach(async () => {
  if (reactRoot) await act(async () => { reactRoot.unmount(); });
  container?.remove();
});

async function montar(elemento, rotas) {
  const calls = stubFetch(rotas);
  container = document.createElement("div");
  document.body.append(container);
  reactRoot = createRoot(container);
  await act(async () => { reactRoot.render(elemento); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  return calls;
}

const etapa = (extra) => ({
  id: "e1", position: 0, name: "Fundação", kind: "stage", plannedStart: "2026-01-05", plannedEnd: "2026-01-30", plannedCents: 100000, measuredCents: 60000,
  fromBudget: false, revision: 3, executedPercent: 60, remainingPercent: 40, expectedPercent: 100, deviationPercent: -40, situation: "atrasada", lastMeasuredOn: "2026-01-20", ...extra,
});
const painel = (extra = {}) => ({
  stages: [etapa(), etapa({ id: "e2", position: 1, name: "Entrega das chaves", kind: "milestone", plannedStart: null, plannedCents: 0, measuredCents: 0, executedPercent: 0, remainingPercent: 100, deviationPercent: 0, expectedPercent: 0, situation: "nao_iniciada", lastMeasuredOn: null })],
  progressPercent: 60, measurementCount: 1,
  schedule: { hasValues: true, totalPlannedCents: 100000, unscheduledStages: 0, unscheduledCents: 0, months: [{ month: "2026-01", plannedCents: 100000, actualCents: 60000, plannedCumCents: 100000, actualCumCents: 60000, plannedPercent: 100, actualPercent: 60, plannedCumPercent: 100, actualCumPercent: 60 }] },
  forecast: { status: "sem_base", reason: "Sem base: é preciso ao menos duas medições para calcular o ritmo." },
  today: "2026-02-15", canEdit: true, canSeeValues: true, canEditValues: true, approvedBudget: { id: "orc", code: "ORC-1", version: 2 }, ...extra,
});
const historico = { measurements: [{ id: "m1", stageId: "e1", stageName: "Fundação", measuredOn: "2026-01-20", percent: 60, note: "Sapatas", authorName: "Ana", removable: true }] };

test("etapas: tabela, desvio, curva, histórico e medição com chave de idempotência", async () => {
  let enviado = null;
  const calls = await montar(React.createElement(EtapasMedicoes, { projectId: "p1" }), {
    "/api/projects/p1/etapas": painel(),
    "/api/projects/p1/medicoes": ({ method, body }) => { if (method === "POST") { enviado = body; return { created: true }; } return historico; },
  });
  const texto = textOf(container);
  assert.match(texto, /Fundação/); assert.match(texto, /Entrega das chaves/); assert.match(texto, /Marco/);
  assert.match(texto, /R\$\s1\.000,00/); assert.match(texto, /Atrasada/); assert.match(texto, /-40 p\.p\./);
  assert.match(texto, /Gerar do orçamento aprovado \(ORC-1 v2\)/);
  assert.match(texto, /sem base — é preciso ao menos duas medições/);
  assert.match(texto, /jan\/26/); assert.match(texto, /Sapatas/); assert.match(texto, /Desfazer/);

  const medir = [...container.querySelectorAll("button")].find((b) => b.textContent.trim() === "Medir");
  await act(async () => medir.click());
  assert.match(textOf(document.body), /60% já medidos, restam 40%/);
  const form = document.body.querySelector("form");
  const campo = form.querySelector('input[name="percent"]');
  assert.equal(form.querySelector('label[for="medicao-percentual"]').textContent, "Executado no período (%)");
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(campo, "15.5");
  await act(async () => { campo.dispatchEvent(new window.Event("input", { bubbles: true })); });
  await act(async () => { form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 30)); });
  assert.equal(enviado.stageId, "e1"); assert.equal(enviado.percent, 15.5); assert.equal(enviado.measuredOn, "2026-02-15");
  assert.ok(enviado.clientKey.length >= 8);
  assert.ok(calls.filter((c) => c.path === "/api/projects/p1/etapas").length >= 2, "relê o painel depois de medir");
});

test("etapas: leitor não vê ações nem valores; lista vazia orienta", async () => {
  await montar(React.createElement(EtapasMedicoes, { projectId: "p1" }), {
    "/api/projects/p1/etapas": painel({ canEdit: false, canSeeValues: false, canEditValues: false, approvedBudget: null, stages: [etapa({ plannedCents: null, measuredCents: null })],
      schedule: { hasValues: false, totalPlannedCents: null, unscheduledStages: 0, unscheduledCents: null, months: [{ month: "2026-01", plannedCents: null, actualCents: null, plannedCumCents: null, actualCumCents: null, plannedPercent: 100, actualPercent: 60, plannedCumPercent: 100, actualCumPercent: 60 }] } }),
    "/api/projects/p1/medicoes": historico,
  });
  const texto = textOf(container);
  assert.doesNotMatch(texto, /Nova etapa|Medir|Desfazer|Gerar do orçamento|R\$/);
  assert.match(texto, /Fundação/);
  await act(async () => { reactRoot.unmount(); }); container.remove();
  await montar(React.createElement(EtapasMedicoes, { projectId: "p1" }), {
    "/api/projects/p1/etapas": painel({ stages: [], measurementCount: 0, progressPercent: 0, schedule: { hasValues: false, totalPlannedCents: 0, unscheduledStages: 0, unscheduledCents: 0, months: [] } }),
    "/api/projects/p1/medicoes": { measurements: [] },
  });
  assert.match(textOf(container), /Nenhuma etapa cadastrada/);
  assert.match(textOf(container), /Nenhuma medição registrada/);
  assert.match(textOf(container), /Informe início e fim previstos/);
});

test("rota indisponível (demonstração) mostra o erro e deixa tentar de novo, sem dado no lugar", async () => {
  await montar(React.createElement("div", null,
    React.createElement(EtapasMedicoes, { projectId: "p1" }),
    React.createElement(ResultadoCusto, { projectId: "p1" }),
    React.createElement(ComprasDaObra, { projectId: "p1" }),
  ), { "/api/compras": { __status: 403, error: "Esta ação não existe na demonstração." } });
  const texto = textOf(container);
  assert.match(texto, /Etapas e medições indisponíveis/);
  assert.match(texto, /Previsto × realizado indisponível/);
  assert.match(texto, /Pedidos indisponíveis/); assert.match(texto, /Esta ação não existe na demonstração/);
  assert.equal([...container.querySelectorAll("button")].filter((b) => b.textContent === "Tentar de novo").length, 3);
  assert.doesNotMatch(texto, /R\$/);
});

test("previsto × realizado: sem acesso, sem orçamento aprovado e com os dois lados", async () => {
  const fisico = { stages: 2, measurements: 1, progressPercent: 12.5, plannedCents: 400000, measuredCents: 50000 };
  await montar(React.createElement(ResultadoCusto, { projectId: "p1" }), { "/api/projects/p1/resultado": { physical: { ...fisico, plannedCents: null, measuredCents: null }, budget: null, purchases: null, directCostBalanceCents: null } });
  assert.match(textOf(container), /Sem acesso: seu perfil não lê Orçamentos/); assert.match(textOf(container), /Sem acesso: seu perfil não lê Compras/);
  assert.match(textOf(container), /12,5%/); assert.doesNotMatch(textOf(container), /R\$/);
  await act(async () => { reactRoot.unmount(); }); container.remove();
  await montar(React.createElement(ResultadoCusto, { projectId: "p1" }), { "/api/projects/p1/resultado": { physical: fisico, budget: { approved: null, reason: "Esta obra ainda não tem orçamento aprovado." }, purchases: { committedCents: 0, committedCount: 0, committedWithoutValue: 0, toBuyCount: 2 }, directCostBalanceCents: null } });
  assert.match(textOf(container), /ainda não tem orçamento aprovado/); assert.doesNotMatch(textOf(container), /Saldo do custo direto/);
  await act(async () => { reactRoot.unmount(); }); container.remove();
  await montar(React.createElement(ResultadoCusto, { projectId: "p1" }), { "/api/projects/p1/resultado": { physical: fisico, budget: { approved: { id: "o", code: "ORC-1", version: 2, directCostCents: 800000, totalCents: 1000000, approvedAt: null }, reason: null }, purchases: { committedCents: 250000, committedCount: 4, committedWithoutValue: 1, toBuyCount: 2 }, directCostBalanceCents: 550000 } });
  const texto = textOf(container);
  assert.match(texto, /R\$\s8\.000,00/); assert.match(texto, /R\$\s2\.500,00/); assert.match(texto, /R\$\s5\.500,00/); assert.match(texto, /1 sem valor registrado/); assert.match(texto, /31,3%/);
});

test("compras da obra lista pedidos reais e só mostra valor de compra fechada", async () => {
  const calls = await montar(React.createElement(ComprasDaObra, { projectId: "p 1" }), { "/api/compras": { requests: [
    { id: "a", code: "PC-0001", title: "Cimento", status: "comprado", neededBy: "2026-03-10", supplierName: "Depósito Sul", totalCents: 120000 },
    { id: "b", code: "PC-0002", title: "Areia", status: "a_orcar", neededBy: null, supplierName: null, totalCents: 99900 },
  ] } });
  assert.equal(calls[0].path, "/api/compras?projectId=p%201");
  const texto = textOf(container);
  assert.match(texto, /PC-0001/); assert.match(texto, /Comprado/); assert.match(texto, /R\$\s1\.200,00/); assert.match(texto, /A orçar/);
  assert.doesNotMatch(texto, /999,00/, "cotação não é valor comprado");
});

test("linha do tempo agrupa por projeto, destaca o caminho crítico e fica à vista", async () => {
  const agora = Date.now(); const diaMs = 86_400_000;
  const iso = (dias) => new Date(agora + dias * diaMs).toISOString();
  await montar(React.createElement(ScheduleTimeline, { groups: [
    { id: "p1", name: "Casa Alfa", tasks: [
      { id: "t1", title: "Locação", startsAt: iso(-3), dueAt: iso(2), status: "todo", critical: true, slackDays: 0 },
      { id: "t2", title: "Tapume", startsAt: iso(-3), dueAt: iso(-1), status: "todo", critical: false, slackDays: 3 },
      { id: "t3", title: "Sem data", startsAt: null, dueAt: null, status: "todo", critical: false, slackDays: null },
    ] },
    { id: "p2", name: "Galpão Beta", tasks: [{ id: "t4", title: "Projeto", startsAt: iso(-5), dueAt: iso(-4), status: "done", critical: true, slackDays: 0 }] },
  ] }), {});
  const texto = textOf(container);
  assert.equal(container.querySelector("details"), null, "não fica escondida");
  assert.match(texto, /Casa Alfa/); assert.match(texto, /Galpão Beta/); assert.match(texto, /Caminho crítico/);
  assert.match(texto, /crítica/); assert.match(texto, /folga de 3 d/); assert.match(texto, /concluída/); assert.doesNotMatch(texto, /Sem data/);
  assert.match(texto, /na linha vertical/);
  assert.equal(container.querySelectorAll(".bg-drap-danger[role=img]").length, 1, "tarefa concluída não é marcada como crítica");
  await act(async () => { reactRoot.unmount(); }); container.remove();
  await montar(React.createElement(ScheduleTimeline, { groups: [] }), {});
  assert.match(textOf(container), /Defina início e prazo/);
});
