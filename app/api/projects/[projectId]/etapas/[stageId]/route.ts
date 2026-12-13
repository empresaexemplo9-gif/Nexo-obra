import {
  ApiError, apiRoute, ensureFound, jsonBody, requireModulePermission, requireOrganizationContext, validationError,
} from "@/lib/server/backend";
import { auditoriaSe, avancoStatement, etapaEditada, exigirObra, validarPeriodoDaEtapa, type EtapaRow } from "@/lib/server/obra";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ projectId: string; stageId: string }> };
type Contexto = Awaited<ReturnType<typeof requireOrganizationContext>>;

async function exigirEtapa(context: Contexto, projectId: string, stageId: string) {
  return ensureFound(
    await context.db.prepare(
      `SELECT id, position, name, kind, planned_start, planned_end, planned_cents, budget_item_id, revision
       FROM project_stages WHERE id = ?1 AND organization_id = ?2 AND project_id = ?3`,
    ).bind(stageId, context.organization.id, projectId).first<EtapaRow>(),
    "Etapa",
  );
}

const defasada = () => new ApiError(409, "stale_revision", "Esta etapa foi alterada por outra pessoa. Atualize e tente de novo.");

export async function PATCH(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "projects", "edit");
    const { projectId, stageId } = await route.params;
    await exigirObra(context, projectId);
    const atual = await exigirEtapa(context, projectId, stageId);
    const parsed = etapaEditada.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const data = parsed.data;
    if (data.revision !== atual.revision) throw defasada();
    if (data.plannedCents !== undefined && data.plannedCents !== Number(atual.planned_cents) && !context.member.permissions.budgets.edit) {
      throw new ApiError(403, "budget_permission_required", "Seu perfil não pode alterar o valor previsto da etapa.");
    }
    const kind = data.kind ?? atual.kind;
    const marco = kind === "milestone";
    // Marco é uma data: não tem início nem valor.
    const inicio = marco ? null : data.plannedStart === undefined ? atual.planned_start : data.plannedStart;
    const fim = data.plannedEnd === undefined ? atual.planned_end : data.plannedEnd;
    const valor = marco ? 0 : data.plannedCents ?? Number(atual.planned_cents);
    validarPeriodoDaEtapa(inicio, fim);
    const proxima = atual.revision + 1;
    const resultados = await context.db.batch([
      context.db.prepare(
        `UPDATE project_stages SET name = ?1, kind = ?2, planned_start = ?3, planned_end = ?4, planned_cents = ?5, revision = ?6, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?7 AND organization_id = ?8 AND project_id = ?9 AND revision = ?10`,
      ).bind(data.name ?? atual.name, kind, inicio, fim, valor, proxima, stageId, context.organization.id, projectId, data.revision),
      auditoriaSe(context, "EXISTS (SELECT 1 FROM project_stages WHERE id = ?9 AND revision = ?10)", [stageId, proxima],
        "project_stage.updated", "project_stage", stageId, { projectId, fields: Object.keys(data).filter((campo) => campo !== "revision") }),
      avancoStatement(context, projectId),
    ]);
    if (!resultados[0].meta.changes) throw defasada();
    return Response.json({ updated: true, revision: proxima });
  });
}

export async function DELETE(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "projects", "edit");
    const { projectId, stageId } = await route.params;
    await exigirObra(context, projectId);
    const atual = await exigirEtapa(context, projectId, stageId);
    const revision = Number(new URL(request.url).searchParams.get("revision"));
    if (!Number.isInteger(revision) || revision < 1) throw validationError({ revision: ["Informe a revisão da etapa."] });
    if (revision !== atual.revision) throw defasada();
    const comMedicao = () => new ApiError(409, "stage_has_measurements", "Esta etapa tem medições e não pode ser excluída. Desfaça as medições antes.");
    const medicoes = await context.db.prepare("SELECT COUNT(*) AS total FROM project_measurements WHERE stage_id = ?1 AND organization_id = ?2")
      .bind(stageId, context.organization.id).first<{ total: number }>();
    if (Number(medicoes?.total ?? 0) > 0) throw comMedicao();
    const resultados = await context.db.batch([
      // A conferência se repete na instrução: medição lançada neste instante segura a etapa.
      context.db.prepare(
        `DELETE FROM project_stages WHERE id = ?1 AND organization_id = ?2 AND project_id = ?3 AND revision = ?4
           AND NOT EXISTS (SELECT 1 FROM project_measurements WHERE stage_id = ?1)`,
      ).bind(stageId, context.organization.id, projectId, revision),
      auditoriaSe(context, "NOT EXISTS (SELECT 1 FROM project_stages WHERE id = ?9)", [stageId],
        "project_stage.deleted", "project_stage", stageId, { projectId, name: atual.name }),
      avancoStatement(context, projectId),
    ]);
    if (!resultados[0].meta.changes) throw comMedicao();
    return new Response(null, { status: 204 });
  });
}
