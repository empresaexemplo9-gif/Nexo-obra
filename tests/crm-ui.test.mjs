import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

import { findByText, installDom, stubFetch, textOf } from "./dom-harness.mjs";

const dom = installDom();
const React = (await import("react")).default;
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true } });
const { CrmWorkspace } = await vite.ssrLoadModule("/components/crm-workspace.tsx");
const { ProposalDocument } = await vite.ssrLoadModule("/components/proposal-document.tsx");
const { IndicatorsPanel } = await vite.ssrLoadModule("/components/crm/indicators-panel.tsx");
const { ClientDetail } = await vite.ssrLoadModule("/components/crm/clients-panel.tsx");
const { ProposalsWorkspace } = await vite.ssrLoadModule("/components/proposals-workspace.tsx");

let container, reactRoot;
const originalFormData = globalThis.FormData;
test.beforeEach(async () => {
  if (reactRoot) await act(async () => reactRoot.unmount());
  container?.remove();
  container = document.createElement("div"); document.body.append(container); reactRoot = createRoot(container);
  globalThis.FormData = window.FormData;
});
test.after(async () => { if (reactRoot) await act(async () => reactRoot.unmount()); await vite.close(); dom.cleanup(); globalThis.FormData = originalFormData; });
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); }); };
async function mount(Component, props) { await act(async () => reactRoot.render(React.createElement(Component, props))); await settle(); }
const submit = async (form) => { await act(async () => form.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }))); await settle(); };
const change = async (select, value) => {
  // O React guarda o último valor que escreveu no campo; o setter nativo passa por fora dele.
  Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set.call(select, value);
  await act(async () => select.dispatchEvent(new window.Event("change", { bubbles: true })));
  await settle();
};

const oportunidade = {
  id: "o1", clientId: "c1", clientName: "Marina Costa", title: "Reforma da cobertura", stage: "proposal",
  estimatedValueCents: 5_000_000, probabilityPercent: 40, ownerMemberId: "m1", ownerName: "Ana Dona",
  nextAction: "Enviar proposta", nextActionAt: "2026-07-15T13:00:00.000Z", wonProjectId: null, wonProjectName: null,
  lostReason: null, source: "Indicação", createdAt: "2026-03-01 12:00:00", updatedAt: "2026-03-02 12:00:00",
};
const stages = ["new", "diagnosis", "proposal", "negotiation", "won", "lost"];
const props = (extra = {}) => ({
  clients: [{ id: "c1", name: "Marina Costa", email: "marina@example.test", phone: null, document: null }],
  members: [{ id: "m1", name: "Ana Dona" }], query: "", canEdit: true, canConvert: true, onProjectsChanged: async () => {}, ...extra,
});

test("funil em colunas por etapa, com aviso quando a listagem foi cortada", async () => {
  stubFetch({ "/api/crm": { opportunities: [oportunidade], stages, total: 512, truncated: true } });
  await mount(CrmWorkspace, props());
  for (const etapa of ["Novo", "Diagnóstico", "Proposta", "Negociação", "Ganho", "Perdido"]) assert.ok(container.querySelector(`section[aria-label="Etapa ${etapa}"]`), etapa);
  assert.match(textOf(container.querySelector('section[aria-label="Etapa Proposta"]')), /Reforma da cobertura/);
  assert.match(textOf(container), /Mostrando 1 de 512 oportunidades/);
  assert.ok(container.querySelector('[aria-label="Etapa de Reforma da cobertura"]'), "mover de etapa por seletor, acessível por teclado");
});

test("mover para perda pede o motivo antes e só então grava", async () => {
  const calls = stubFetch({ "/api/crm": { opportunities: [oportunidade], stages, total: 1, truncated: false }, "/api/crm/o1": { opportunity: { ...oportunidade, stage: "lost", lostReason: "Preço" } } });
  await mount(CrmWorkspace, props());
  await change(container.querySelector('[aria-label="Etapa de Reforma da cobertura"]'), "lost");
  assert.equal(calls.filter((call) => call.method === "PATCH").length, 0, "nada é enviado sem o motivo");
  const dialog = document.querySelector('[role="dialog"]');
  assert.match(textOf(dialog), /Motivo da perda/);
  dialog.querySelector('[name="lostReason"]').value = "Preço acima do concorrente";
  await submit(dialog.querySelector("form"));
  const patch = calls.find((call) => call.method === "PATCH");
  assert.equal(patch.path, "/api/crm/o1");
  assert.equal(patch.body.stage, "lost");
  assert.equal(patch.body.lostReason, "Preço acima do concorrente");
});

test("ficha da oportunidade mostra a linha do tempo e registra contato", async () => {
  const calls = stubFetch({
    "/api/crm": { opportunities: [oportunidade], stages, total: 1, truncated: false },
    "/api/crm/o1/atividades": { activities: [{ id: "a1", opportunityId: "o1", opportunityTitle: null, kind: "stage_change", summary: "Novo → Proposta", occurredAt: "2026-03-02T12:00:00.000Z", authorName: "Ana Dona" }], total: 1, truncated: false, activity: {} },
  });
  await mount(CrmWorkspace, props());
  await act(async () => findByText(container, "Reforma da cobertura", "button").click());
  await settle();
  assert.match(textOf(container), /Voltar ao funil/);
  assert.match(textOf(container), /Novo → Proposta/);
  assert.match(textOf(container), /Mudança de etapa/);
  assert.match(textOf(container), /Indicação/, "origem do lead na ficha");
  const form = container.querySelector("form");
  form.querySelector('[name="summary"]').value = "Ligou pedindo visita";
  await submit(form);
  const post = calls.find((call) => call.method === "POST");
  assert.equal(post.path, "/api/crm/o1/atividades");
  assert.equal(post.body.kind, "call");
  assert.equal(post.body.summary, "Ligou pedindo visita");
  assert.ok(findByText(container, "Excluir", "button"), "excluir fica à vista, não em menu");
});

test("erro ao editar oportunidade fala em salvar, não em criar", async () => {
  // Sem Toaster montado, o aviso é lido do histórico do próprio sonner.
  const { toast } = await import("sonner");
  const antes = toast.getHistory().length;
  globalThis.fetch = async (url, init = {}) => init.method === "PATCH"
    ? Promise.reject(new TypeError(""))
    : new Response(JSON.stringify(String(url).includes("atividades") ? { activities: [], total: 0, truncated: false } : { opportunities: [oportunidade], stages, total: 1, truncated: false }), { status: 200 });
  await mount(CrmWorkspace, props());
  await act(async () => findByText(container, "Reforma da cobertura", "button").click());
  await settle();
  await act(async () => findByText(container, "Editar", "button").click());
  await submit(document.querySelector('[role="dialog"] form'));
  const avisos = toast.getHistory().slice(antes).map((aviso) => aviso.title);
  assert.deepEqual(avisos, ["Não foi possível salvar a oportunidade."]);
});

test("quem só lê não vê edição, registro de contato nem exclusão", async () => {
  stubFetch({ "/api/crm": { opportunities: [oportunidade], stages, total: 1, truncated: false }, "/api/crm/o1/atividades": { activities: [], total: 0, truncated: false } });
  await mount(CrmWorkspace, props({ canEdit: false, canConvert: false }));
  assert.equal(findByText(container, "Nova oportunidade", "button"), null);
  assert.equal(container.querySelector('[aria-label="Etapa de Reforma da cobertura"]'), null);
  await act(async () => findByText(container, "Reforma da cobertura", "button").click());
  await settle();
  assert.equal(findByText(container, "Registrar contato", "button"), null);
  assert.equal(findByText(container, "Excluir", "button"), null);
  assert.match(textOf(container), /Nenhum contato registrado/);
});

test("falha ao carregar o funil mostra o erro e oferece tentar de novo", async () => {
  stubFetch({ "/api/crm": { __status: 503, error: "Banco indisponível" } });
  await mount(CrmWorkspace, props());
  assert.match(textOf(container), /Banco indisponível/);
  assert.ok(findByText(container, "Tentar novamente", "button"));
});

test("documento da proposta mostra o cronograma em centavos exatos; sem parcelas fica como antes", async () => {
  const content = {
    heading: "Proposta", sectionsBefore: [], itemsTitle: "Investimento", discountCents: 0, sectionsAfter: [], closing: "",
    items: [{ id: "i", description: "Projeto", unit: "vb", quantity: 1, unitPriceCents: 100000 }],
  };
  const data = { code: "PROP-0001", title: "Projeto", organizationName: "Escritório A", timezone: "America/Sao_Paulo", recipientName: "Marina", projectName: null, issuedAt: null, validityDays: 15, content };
  await mount(ProposalDocument, { data });
  assert.doesNotMatch(textOf(container), /Cronograma de pagamento/);
  const parcelas = [
    { id: "a", descricao: "Entrada", percentual: 33.3333, vencimentoDias: 0 },
    { id: "b", descricao: "Segunda", percentual: 33.3333, vencimentoDias: 30 },
    { id: "c", descricao: "Entrega", percentual: 33.3334, data: "2027-01-15" },
  ];
  await mount(ProposalDocument, { data: { ...data, content: { ...content, parcelas } } });
  const texto = textOf(container).replace(/ /g, " ");
  assert.match(texto, /Cronograma de pagamento/);
  assert.match(texto, /Entrada\s*No aceite\s*R\$ 333,33/);
  assert.match(texto, /Segunda\s*30 dias após o aceite\s*R\$ 333,33/);
  assert.match(texto, /Entrega\s*15 de janeiro de 2027\s*R\$ 333,34/);
});

test("indicadores: números do servidor, 'Sem base' onde não há dado e filtro de período", async () => {
  const indicadores = {
    period: { desde: "2026-01-01", ate: "2026-03-31" },
    stages: [{ stage: "new", count: 2, valueCents: 150000, weightedCents: 20000 }, { stage: "won", count: 2, valueCents: 1200000, weightedCents: 1200000 }],
    open: { count: 2, valueCents: 150000, weightedCents: 20000 },
    conversion: { won: 2, lost: 3, closed: 5, rate: 0.4, averageTicketCents: 600000, averageCycleDays: null, wonValueCents: 1200000 },
    lossReasons: [{ reason: "Preço", count: 2, valueCents: 300000 }],
    sources: [{ source: "Indicação", open: 2, won: 1, lost: 1, wonValueCents: 800000, closed: 2, rate: 0.5 }, { source: "", open: 1, won: 0, lost: 0, wonValueCents: 0, closed: 0, rate: null }],
    owners: [{ ownerMemberId: null, ownerName: null, open: 1, won: 0, lost: 0, wonValueCents: 0, rate: null }],
    forecast: { months: null, undated: { count: 2, weightedCents: 20000 } },
  };
  const calls = stubFetch({ "/api/crm/indicadores": indicadores });
  await mount(IndicatorsPanel, {});
  const texto = textOf(container).replace(/\u00a0/g, " ");
  assert.match(calls[0].path, /^\/api\/crm\/indicadores\?desde=\d{4}-01-01&ate=\d{4}-\d{2}-\d{2}$/);
  assert.match(texto, /Taxa de conversão\s*40%\s*2 ganhas de 5 encerradas/);
  assert.match(texto, /Ticket médio das ganhas\s*R\$ 6\.000,00/);
  assert.match(texto, /Ciclo médio até o ganho\s*Sem base/);
  assert.match(texto, /Sem origem/);
  assert.match(texto, /Sem responsável/);
  assert.match(texto, /Sem base: nenhuma oportunidade aberta tem data de próximo passo/);
  assert.match(texto, /2 oportunidades abertas estão sem data/);
  container.querySelector('[name="desde"]').value = "2026-02-01";
  container.querySelector('[name="ate"]').value = "2026-02-28";
  await submit(container.querySelector("form"));
  assert.equal(calls.at(-1).path, "/api/crm/indicadores?desde=2026-02-01&ate=2026-02-28");
});

test("ficha do cliente: bloco sem permissão diz que o acesso não inclui, não que está vazio", async () => {
  stubFetch({ "/api/clients/c1/historico": {
    client: { id: "c1", name: "Marina Costa", document: null, email: "marina@example.test", phone: null, notes: "" },
    opportunities: [oportunidade], activities: [{ id: "a1", opportunityId: "o1", opportunityTitle: "Reforma da cobertura", kind: "meeting", summary: "Briefing", occurredAt: "2026-03-02T12:00:00.000Z", authorName: "Ana Dona" }],
    activitiesTotal: 1, activitiesTruncated: false, projects: null, proposals: [],
  } });
  await mount(ClientDetail, { clientId: "c1", canEdit: true, reloadKey: 0, onBack() {}, onEdit() {}, onDelete() {}, onOpenOpportunity() {} });
  const texto = textOf(container);
  assert.match(texto, /Marina Costa/);
  assert.match(texto, /Seu acesso não inclui projetos/);
  assert.match(texto, /Nenhuma proposta para este cliente/);
  assert.match(texto, /Reunião/);
  assert.match(texto, /Briefing/);
  assert.ok(findByText(container, "Excluir", "button"));
});

test("aba Propostas: gerar entrada + parcelas e ver o que o aceite fez no orçamento", async () => {
  const content = {
    heading: "Proposta", sectionsBefore: [], itemsTitle: "Investimento", discountCents: 0, sectionsAfter: [], closing: "",
    items: [{ id: "i", description: "Projeto", unit: "vb", quantity: 1, unitPriceCents: 100000 }],
  };
  const base = {
    id: "pr1", code: "PROP-0001", title: "Projeto Casa Alfa", status: "draft", projectId: "p1", projectName: "Casa Alfa", clientId: "c1", clientName: "Marina",
    recipientName: "Marina", recipientEmail: null, recipientPhone: null, totalCents: 100000, validityDays: 15, scheduledAt: null, scheduledChannel: null,
    issuedAt: null, sentAt: null, sentChannel: null, firstViewedAt: null, lastViewedAt: null, viewCount: 0, acceptedAt: null, acceptedName: null, acceptedDocument: null,
    budgetVersionId: "b1", budgetCode: "ORC-1", budgetVersion: 1, budgetStatus: "sent", acceptance: null,
    unseenNotice: false, createdByName: "Ana", createdAt: 1, updatedAt: 2, link: null, content,
  };
  const abrir = async (proposal) => {
    const calls = stubFetch({ "/api/proposals": { proposals: [proposal], now: 3 }, "/api/proposals/pr1": { proposal }, "/api/budgets": { budgets: [] } });
    await mount(ProposalsWorkspace, { projects: [], clients: [], query: "", canEdit: true, organizationName: "Escritório A", timezone: "America/Sao_Paulo" });
    await act(async () => findByText(container, /PROP-0001|Projeto Casa Alfa/, "button, a, tr, td").click());
    await settle();
    return calls;
  };
  const calls = await abrir(base);
  assert.match(textOf(container), /Cronograma de pagamento/);
  await act(async () => findByText(container, "Gerar parcelas", "button").click());
  await settle();
  const texto = textOf(container).replace(/\u00a0/g, " ");
  assert.match(texto, /100% em 4 parcelas: R\$ 1\.000,00/);
  assert.equal(container.querySelector('[aria-label="Descrição da parcela 1"]').value, "Entrada");
  await act(async () => findByText(container, "Salvar alterações", "button").click());
  await settle();
  const patch = calls.find((call) => call.method === "PATCH");
  assert.deepEqual(patch.body.content.parcelas.map((parcela) => parcela.percentual), [30, 23.3333, 23.3333, 23.3334]);

  if (reactRoot) await act(async () => reactRoot.unmount());
  reactRoot = createRoot(container);
  await abrir({ ...base, status: "accepted", acceptedAt: 5, acceptedName: "Marina Costa", budgetStatus: "approved",
    acceptance: { budget: "aprovado", budgetPreviousStatus: "sent", project: "valor_gravado", projectPreviousCents: 0, opportunities: 0 } });
  assert.match(textOf(container), /Orçamento ORC-1 v1 aprovado pelo aceite/);
  assert.match(textOf(container), /Valor aceito gravado no projeto Casa Alfa/);
  assert.equal(findByText(container, "Gerar parcelas", "button"), null, "aceita fica travada");
});
