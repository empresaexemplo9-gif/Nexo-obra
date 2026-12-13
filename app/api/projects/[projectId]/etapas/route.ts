import {
  ApiError, apiRoute, auditStatement, jsonBody, requireModulePermission, requireOrganizationContext, validationError,
} from "@/lib/server/backend";
import {
  MAX_ETAPAS, auditoriaSe, avancoStatement, etapaNova, etapasDaObra, etapasDoOrcamento, exigirObra, ordemDasEtapas,
  painelDaObra, validarPeriodoDaEtapa,
} from "@/lib/server/obra";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ projectId: string }> };
type Contexto = Awaited<ReturnType<typeof requireOrganizationContext>>;

export async function GET(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "projects", "view");
    const { projectId } = await route.params;
    await exigirObra(context, projectId);
    const { resposta } = await painelDaObra(context, projectId);
    // Gerar etapas do orçamento lê dado de Orçamentos: só quem lê aquele módulo vê a origem.
    const approvedBudget = context.member.permissions.budgets.view
      ? await context.db.prepare(
        `SELECT id, code, version FROM budget_versions WHERE organization_id = ?1 AND project_id = ?2 AND status = 'approved'
         ORDER BY COALESCE(approved_at, '') DESC, version DESC, updated_at DESC LIMIT 1`,
      ).bind(context.organization.id, projectId).first<{ id: string; code: string; version: number }>()
      : null;
    return Response.json({ ...resposta, approvedBudget }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

/** Etapas a partir dos grupos de um orçamento aprovado desta obra. Não duplica. */
async function gerarDoOrcamento(context: Contexto, projectId: string, budgetId: string) {
  // Ler grupos e subtotais é ler dado de Orçamentos.
  requireModulePermission(context, "budgets", "view");
  const org = context.organization.id;
  const orcamento = await context.db.prepare("SELECT id, code, version, status, project_id FROM budget_versions WHERE id = ?1 AND organization_id = ?2")
    .bind(budgetId, org).first<{ id: string; code: string; version: number; status: string; project_id: string | null }>();
  if (!orcamento) throw new ApiError(404, "budget_not_found", "Orçamento não encontrado nesta empresa.");
  if (orcamento.project_id !== projectId) throw new ApiError(409, "budget_other_project", "Este orçamento não é desta obra.");
  if (orcamento.status !== "approved") throw new ApiError(409, "budget_not_approved", "Só um orçamento aprovado gera as etapas da obra.");

  const jaGeradas = await context.db.prepare(
    `SELECT COUNT(*) AS total FROM project_stages WHERE organization_id = ?1 AND project_id = ?2
       AND (budget_item_id = ?3 OR budget_item_id IN (SELECT id FROM budget_items WHERE budget_version_id = ?3))`,
  ).bind(org, projectId, budgetId).first<{ total: number }>();
  if (Number(jaGeradas?.total ?? 0) > 0) throw new ApiError(409, "stages_already_generated", "As etapas deste orçamento já foram geradas nesta obra.");

  const subtotal = "COALESCE(SUM(ROUND(i.quantity * i.unit_price_cents)), 0)";
  const { results: grupos } = await context.db.prepare(
    `SELECT g.id, g.description, (SELECT ${subtotal} FROM budget_items i WHERE i.budget_version_id = g.budget_version_id AND i.parent_item_id = g.id AND i.kind = 'item') AS subtotal
     FROM budget_items g WHERE g.budget_version_id = ?1 AND g.kind = 'group' ORDER BY g.sort_order, g.id LIMIT ${MAX_ETAPAS}`,
  ).bind(budgetId).all<{ id: string; description: string; subtotal: number }>();
  // Itens fora de qualquer grupo: sem grupos, são o orçamento inteiro; com grupos, o resto.
  const soltos = await context.db.prepare(
    `SELECT ${subtotal} AS subtotal, COUNT(*) AS total FROM budget_items i WHERE i.budget_version_id = ?1 AND i.kind = 'item'
       AND (i.parent_item_id IS NULL OR i.parent_item_id NOT IN (SELECT id FROM budget_items WHERE budget_version_id = ?1 AND kind = 'group'))`,
  ).bind(budgetId).first<{ subtotal: number; total: number }>();

  // A origem fica em budget_item_id: o grupo, ou o próprio orçamento na etapa sem grupo.
  const novas: { id: string; name: string; cents: number; origem: string }[] = grupos.map((grupo) => ({
    id: crypto.randomUUID(), name: grupo.description.trim().slice(0, 160) || "Etapa", cents: Math.round(Number(grupo.subtotal) || 0), origem: grupo.id,
  }));
  if (!grupos.length) {
    novas.push({ id: crypto.randomUUID(), name: `Orçamento ${orcamento.code} v${orcamento.version}`.slice(0, 160), cents: Math.round(Number(soltos?.subtotal) || 0), origem: budgetId });
  } else if (Number(soltos?.total ?? 0) > 0) {
    novas.push({ id: crypto.randomUUID(), name: "Itens sem etapa no orçamento", cents: Math.round(Number(soltos?.subtotal) || 0), origem: budgetId });
  }
  const existentes = await etapasDaObra(context, projectId);
  if (existentes.length + novas.length > MAX_ETAPAS) throw new ApiError(409, "stage_limit", `Uma obra aceita até ${MAX_ETAPAS} etapas.`);

  // Cada INSERT confere, na própria instrução, que o orçamento segue aprovado nesta obra e
  // que aquela origem ainda não virou etapa: dois cliques ao mesmo tempo não duplicam.
  const resultados = await context.db.batch([
    ...novas.map((etapa) => context.db.prepare(
      `INSERT INTO project_stages (id, organization_id, project_id, position, name, kind, planned_cents, budget_item_id, revision, created_at, updated_at)
       SELECT ?1, ?2, ?3, (SELECT COALESCE(MAX(position), -1) + 1 FROM project_stages WHERE organization_id = ?2 AND project_id = ?3), ?4, 'stage', ?5, ?6, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
       WHERE EXISTS (SELECT 1 FROM budget_versions WHERE id = ?7 AND organization_id = ?2 AND project_id = ?3 AND status = 'approved')
         AND NOT EXISTS (SELECT 1 FROM project_stages WHERE organization_id = ?2 AND project_id = ?3 AND budget_item_id = ?6)`,
    ).bind(etapa.id, org, projectId, etapa.name, etapa.cents, etapa.origem, budgetId)),
    auditoriaSe(context, "EXISTS (SELECT 1 FROM project_stages WHERE id = ?9)", [novas[0].id],
      "project_stage.generated_from_budget", "project", projectId, { budgetId, stages: novas.length }),
    avancoStatement(context, projectId),
  ]);
  const criadas = resultados.slice(0, novas.length).reduce((soma, resultado) => soma + Number(resultado.meta.changes ?? 0), 0);
  if (!criadas) throw new ApiError(409, "stages_already_generated", "As etapas deste orçamento já foram geradas nesta obra.");
  return Response.json({ created: criadas }, { status: 201 });
}

export async function POST(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "projects", "edit");
    const { projectId } = await route.params;
    await exigirObra(context, projectId);
    const body = await jsonBody(request);
    if (body && typeof body === "object" && "fromBudgetId" in body) {
      const origem = etapasDoOrcamento.safeParse(body);
      if (!origem.success) throw validationError(origem.error.flatten().fieldErrors);
      return gerarDoOrcamento(context, projectId, origem.data.fromBudgetId);
    }
    const parsed = etapaNova.safeParse(body);
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const data = parsed.data;
    // Valor previsto é dado de orçamento, como o orçamento-base da obra.
    if (data.plannedCents && !context.member.permissions.budgets.edit) {
      throw new ApiError(403, "budget_permission_required", "Seu perfil não pode informar o valor previsto da etapa.");
    }
    const marco = data.kind === "milestone";
    const inicio = marco ? null : data.plannedStart ?? null;
    const fim = data.plannedEnd ?? null;
    validarPeriodoDaEtapa(inicio, fim);
    const id = crypto.randomUUID();
    const resultados = await context.db.batch([
      // O limite por obra é conferido na própria instrução.
      context.db.prepare(
        `INSERT INTO project_stages (id, organization_id, project_id, position, name, kind, planned_start, planned_end, planned_cents, revision, created_at, updated_at)
         SELECT ?1, ?2, ?3, (SELECT COALESCE(MAX(position), -1) + 1 FROM project_stages WHERE organization_id = ?2 AND project_id = ?3), ?4, ?5, ?6, ?7, ?8, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
         WHERE (SELECT COUNT(*) FROM project_stages WHERE organization_id = ?2 AND project_id = ?3) < ${MAX_ETAPAS}`,
      ).bind(id, context.organization.id, projectId, data.name, data.kind, inicio, fim, marco ? 0 : data.plannedCents ?? 0),
      auditoriaSe(context, "EXISTS (SELECT 1 FROM project_stages WHERE id = ?9)", [id], "project_stage.created", "project_stage", id, { projectId, kind: data.kind }),
      avancoStatement(context, projectId),
    ]);
    if (!resultados[0].meta.changes) throw new ApiError(409, "stage_limit", `Uma obra aceita até ${MAX_ETAPAS} etapas.`);
    return Response.json({ created: true, id }, { status: 201 });
  });
}

/** Reordena: recebe todos os ids das etapas da obra na nova ordem. */
export async function PATCH(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "projects", "edit");
    const { projectId } = await route.params;
    await exigirObra(context, projectId);
    const parsed = ordemDasEtapas.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const ordem = parsed.data.order;
    const atuais = new Set((await etapasDaObra(context, projectId)).map((etapa) => etapa.id));
    if (new Set(ordem).size !== ordem.length || ordem.length !== atuais.size || ordem.some((id) => !atuais.has(id))) {
      throw new ApiError(409, "stage_order_mismatch", "A lista de etapas mudou. Atualize a página e reordene de novo.");
    }
    await context.db.batch([
      ...ordem.map((id, position) => context.db.prepare(
        "UPDATE project_stages SET position = ?1, updated_at = CURRENT_TIMESTAMP WHERE id = ?2 AND organization_id = ?3 AND project_id = ?4",
      ).bind(position, id, context.organization.id, projectId)),
      auditStatement(context, "project_stage.reordered", "project", projectId, { stages: ordem.length }),
    ]);
    return Response.json({ reordered: true });
  });
}
