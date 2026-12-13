// Tela de orçamento: edição de item, etapas, BDI, abas de análise e exportação.
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

import { installDom, stubFetch, findByText, textOf } from "./dom-harness.mjs";

const dom = installDom();
const React = (await import("react")).default;
const { act } = await import("react"), { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { BudgetsWorkspace } = await vite.ssrLoadModule("/components/budgets-workspace.tsx");
const { ordemAposMover } = await vite.ssrLoadModule("/components/orcamento/itens-tabela.tsx");

let container, reactRoot;
test.beforeEach(async () => {
  if (reactRoot) await act(async () => reactRoot.unmount()); container?.remove();
  container = document.createElement("div"); document.body.append(container); reactRoot = createRoot(container);
  globalThis.FormData = window.FormData;
});
test.after(async () => { if (reactRoot) await act(async () => reactRoot.unmount()); await vite.close(); dom.cleanup(); });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 15)); }); };
async function mount(props) { await act(async () => reactRoot.render(React.createElement(BudgetsWorkspace, props))); await settle(); }
const abrirAba = async (nome) => { await act(async () => findByText(container, nome, "[role=tab]").dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, button: 0 }))); await settle(); };
const enviar = async (form) => { await act(async () => form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }))); await settle(); };

const budget = { id: "b1", projectId: "p1", projectName: "Obra", code: "ORC", version: 2, status: "draft", directCostCents: 10000, bdiPercent: 20, marginPercent: 0, totalCents: 12000, itemCount: 2, bdiBreakdown: null };
const anterior = { ...budget, id: "b0", version: 1, status: "sent" };
const etapa = { id: "g1", kind: "group", parentItemId: null, code: null, description: "Fundação", unit: "", quantity: 1, unitCostCents: 0, unitPriceCents: 0, totalCents: 0, subtotalCents: 6000, costSubtotalCents: 5000, itemCount: 1, source: "manual", costType: "servico", calcMemory: "" };
const estaca = { id: "i1", kind: "item", parentItemId: "g1", code: "EST", description: "Estaca", unit: "un", quantity: 1, unitCostCents: 5000, unitPriceCents: 6000, totalCents: 6000, source: "manual", costType: "terceiros", calcMemory: "1 pilar" };
const piso = { id: "i2", kind: "item", parentItemId: null, code: null, description: "Piso", unit: "m²", quantity: 2, unitCostCents: 2500, unitPriceCents: 3000, totalCents: 6000, source: "manual", costType: "material", calcMemory: "" };
const itens = [etapa, estaca, piso];
const base = (extra = {}) => ({ "/api/budgets": { budgets: [budget, anterior] }, "/api/budget-library": { items: [] }, "/api/budgets/b1/items": { items: itens }, ...extra });
const props = { projects: [{ id: "p1", code: "P1", name: "Obra" }], query: "", canEdit: true };

test("tabela mostra etapa com subtotal, tipo de custo, memória e total igual à soma das linhas", async () => {
  stubFetch(base());
  await mount(props);
  const texto = textOf(container);
  assert.match(texto, /Fundação/); assert.match(texto, /1 item/); assert.match(texto, /Terceiros/); assert.match(texto, /Memória: 1 pilar/);
  const rodape = container.querySelector("tfoot");
  assert.match(textOf(rodape), /Total/); assert.match(textOf(rodape), /120,00/);
  assert.ok(findByText(container, "Exportar Excel", "button"));
  assert.ok(findByText(container, "Nova etapa", "button"));
  for (const aba of ["Itens", "Curva ABC", "Comparar versões", "Análise"]) assert.ok(findByText(container, aba, "[role=tab]"), aba);
});

test("editar item envia só campos do item; preço automático vai como null", async () => {
  const calls = stubFetch(base({ "/api/budgets/b1/items/i1": ({ body }) => ({ item: { ...estaca, ...body }, items: [etapa, { ...estaca, quantity: 3, totalCents: 18000 }, piso] }) }));
  await mount(props);
  await act(async () => container.querySelector('[aria-label="Editar Estaca"]').click());
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(dialog.querySelector('[name="unitPrice"]').value, "", "6000 = 5000 × 1,20 é o automático");
  assert.equal(dialog.querySelector('[name="unitCost"]').value, "50,00");
  assert.equal(dialog.querySelector('[name="calcMemory"]').value, "1 pilar");
  dialog.querySelector('[name="quantity"]').value = "3";
  await enviar(dialog.querySelector("form"));
  const patch = calls.find((c) => c.method === "PATCH");
  assert.equal(patch.path, "/api/budgets/b1/items/i1");
  assert.deepEqual(patch.body, { code: "EST", description: "Estaca", unit: "un", quantity: 3, unitCostCents: 5000, unitPriceCents: null, costType: "terceiros", parentItemId: "g1", calcMemory: "1 pilar" });
  assert.match(textOf(container), /180,00/);
  assert.equal(document.querySelector('[role="dialog"]'), null, "o diálogo fecha depois de salvar");
});

test("mover item para etapa usa o seletor da linha", async () => {
  let enviado;
  stubFetch(base({ "/api/budgets/b1/items/i2": ({ body, method }) => { enviado = { body, method }; return { item: piso, items: itens }; } }));
  await mount(props);
  const seletor = container.querySelector('[aria-label="Etapa de Piso"]');
  assert.deepEqual([...seletor.options].map((o) => o.textContent), ["Sem etapa", "Fundação"]);
  seletor.value = "g1";
  await act(async () => seletor.dispatchEvent(new window.Event("change", { bubbles: true })));
  await settle();
  assert.deepEqual(enviado, { method: "PATCH", body: { parentItemId: "g1" } });
});

test("reordenar troca vizinhos do mesmo nível e leva os filhos da etapa junto", () => {
  assert.deepEqual(ordemAposMover(itens, piso, -1), ["i2", "g1", "i1"]);
  assert.deepEqual(ordemAposMover(itens, etapa, 1), ["i2", "g1", "i1"]);
  assert.equal(ordemAposMover(itens, estaca, 1), null, "filho único não tem para onde ir");
  assert.equal(ordemAposMover(itens, etapa, -1), null);
  const outra = { ...estaca, id: "i3", description: "Bloco" };
  assert.deepEqual(ordemAposMover([etapa, estaca, outra, piso], outra, -1), ["g1", "i3", "i1", "i2"]);
});

test("orçamento enviado mostra o motivo e deixa os controles desabilitados", async () => {
  stubFetch({ ...base(), "/api/budgets": { budgets: [{ ...budget, status: "sent" }] } });
  await mount(props);
  assert.match(textOf(container), /Orçamento enviado não muda/);
  for (const rotulo of ["Editar Estaca", "Excluir Estaca", "Subir Piso"]) {
    const botao = container.querySelector(`[aria-label="${rotulo}"]`);
    assert.equal(botao.disabled, true, rotulo); assert.match(botao.title, /Copie para uma nova versão/);
  }
  assert.equal(container.querySelector('[aria-label="Etapa de Piso"]').disabled, true);
  assert.equal(findByText(container, "Editar BDI e margem", "button").disabled, true);
  assert.equal(findByText(container, "Nova etapa", "button"), null);
});

test("quem só vê não recebe controles de edição", async () => {
  stubFetch(base());
  await mount({ ...props, canEdit: false });
  assert.equal(container.querySelector('[aria-label="Editar Estaca"]'), null);
  assert.equal(findByText(container, "Editar BDI e margem", "button"), null);
  assert.ok(findByText(container, "Exportar Excel", "button"));
});

test("BDI composto: a tela envia as parcelas, não o percentual", async () => {
  let enviado;
  stubFetch({ ...base(), "/api/budgets/b1": ({ body, method }) => { if (method === "PATCH") enviado = body; return { budget }; } });
  await mount(props);
  await act(async () => findByText(container, "Editar BDI e margem", "button").click());
  const dialog = document.querySelector('[role="dialog"]');
  await act(async () => dialog.querySelector('[role="checkbox"]').click());
  const lucro = dialog.querySelector("#bdi-lucro");
  const definir = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  await act(async () => { definir.call(lucro, "10"); lucro.dispatchEvent(new window.Event("input", { bubbles: true })); });
  assert.match(textOf(dialog.querySelector("#bdi-percentual")), /10%/);
  await enviar(dialog.querySelector("form"));
  assert.deepEqual(enviado, { bdiBreakdown: { administracaoCentral: 0, seguro: 0, risco: 0, garantia: 0, despesaFinanceira: 0, lucro: 10, pis: 0, cofins: 0, iss: 0, cprb: 0 }, marginPercent: 0 });
});

test("Curva ABC e Análise mostram os dados e levam ao item", async () => {
  const analise = {
    abc: { totalCents: 12000, linhas: [{ itemId: "i1", code: "EST", description: "Estaca", unit: "un", quantity: 1, totalCents: 6000, sharePercent: 50, cumulativeCents: 6000, cumulativePercent: 50, classe: "A" }, { itemId: "i2", code: null, description: "Piso", unit: "m²", quantity: 2, totalCents: 6000, sharePercent: 50, cumulativeCents: 12000, cumulativePercent: 100, classe: "A" }], classes: { A: { count: 2, totalCents: 12000, sharePercent: 100 }, B: { count: 0, totalCents: 0, sharePercent: 0 }, C: { count: 0, totalCents: 0, sharePercent: 0 } } },
    costTypes: { costCents: 10000, totalCents: 12000, tipos: [{ costType: "material", label: "Material", count: 1, costCents: 5000, totalCents: 6000, sharePercent: 50 }] },
    issues: [{ type: "concentracao", severity: "aviso", itemId: "i2", itemDescription: "Piso", message: "Responde por 50% do total." }],
  };
  stubFetch(base({ "/api/budgets/b1/analysis": analise }));
  await mount(props);
  await abrirAba("Curva ABC");
  assert.match(textOf(container), /Classe A · 2 itens/); assert.match(textOf(container), /% acumulado/);
  await abrirAba("Análise");
  assert.match(textOf(container), /Por tipo de custo/); assert.match(textOf(container), /Responde por 50% do total/);
  await act(async () => findByText(container, "Ver item", "button").click()); await settle();
  assert.equal(findByText(container, "Itens", "[role=tab]").getAttribute("aria-selected"), "true");
  assert.ok(container.querySelector("#orcamento-item-i2"));
});

test("rota nova que responde 403 ou 404 vira erro na tela, sem quebrar", async () => {
  stubFetch(base({ "/api/budgets/b1/analysis": { __status: 403, error: "Seu acesso não permite esta operação." }, "/api/budgets/b1/compare": { __status: 404, error: "Orçamento de comparação não encontrado." } }));
  await mount(props);
  await abrirAba("Curva ABC");
  assert.match(textOf(container), /Seu acesso não permite esta operação/);
  assert.ok(findByText(container, "Tentar novamente", "button"));
  await abrirAba("Comparar versões");
  assert.match(textOf(container), /Orçamento de comparação não encontrado/);
  assert.ok(findByText(container, "Tentar novamente", "button"));
  await abrirAba("Análise");
  assert.match(textOf(container), /Seu acesso não permite esta operação/);
  await abrirAba("Itens");
  assert.match(textOf(container), /Estaca/, "a aba de itens continua funcionando");
});

test("resposta em formato inesperado vira erro, não tela quebrada", async () => {
  // Sem rota própria, o pedido cai em /api/budgets e volta a lista de orçamentos.
  stubFetch(base());
  await mount(props);
  await abrirAba("Comparar versões");
  assert.match(textOf(container), /formato inesperado/);
  await abrirAba("Curva ABC");
  assert.match(textOf(container), /formato inesperado/);
});

test("comparação lista alterados, incluídos e removidos", async () => {
  const linha = (itemId, description, quantity, unitPriceCents) => ({ itemId, code: null, description, unit: "un", quantity, unitPriceCents, totalCents: quantity * unitPriceCents });
  stubFetch(base({ "/api/budgets/b1/compare": { base: anterior, current: budget, comparison: {
    baseTotalCents: 10000, currentTotalCents: 12000, differenceCents: 2000, differencePercent: 20, unchangedCount: 0,
    added: [linha("n", "Impermeabilização", 1, 4000)], removed: [linha("r", "Demolição", 1, 3000)],
    changed: [{ code: null, description: "Estaca", unit: "un", before: linha("a", "Estaca", 1, 6000), after: linha("i1", "Estaca", 2, 6000), quantityChanged: true, priceChanged: false, quantityDelta: 1, unitPriceDeltaCents: 0, totalDeltaCents: 6000 }],
  } } }));
  await mount(props);
  await abrirAba("Comparar versões");
  const texto = textOf(container);
  assert.match(texto, /Incluídos nesta versão/); assert.match(texto, /Impermeabilização/); assert.match(texto, /Removidos da base/); assert.match(texto, /Demolição/);
  assert.match(texto, /1 → 2/); assert.match(texto, /\+R\$\s20,00/);
});
