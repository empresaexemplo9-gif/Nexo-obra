import { ApiError, apiRoute, ensureFound, requireModulePermission, requireOrganizationContext } from "@/lib/server/backend";
import { auditoriaSe, avancoStatement, exigirObra, progressoDaObra } from "@/lib/server/obra";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ projectId: string; measurementId: string }> };

// Posterior: data de medição mais recente ou, na mesma data, lançada depois.
const POSTERIOR = `SELECT 1 FROM project_measurements n WHERE n.stage_id = project_measurements.stage_id AND n.organization_id = project_measurements.organization_id
  AND (n.measured_on > project_measurements.measured_on OR (n.measured_on = project_measurements.measured_on AND n.rowid > project_measurements.rowid))`;

/** Desfaz a última medição de uma etapa. Medição anterior não sai: o histórico não ganha buraco. */
export async function DELETE(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "projects", "edit");
    const { projectId, measurementId } = await route.params;
    await exigirObra(context, projectId);
    const org = context.organization.id;
    const medicao = ensureFound(
      await context.db.prepare(
        `SELECT id, stage_id, measured_on, percent, author_name, EXISTS (${POSTERIOR}) AS tem_posterior
         FROM project_measurements WHERE id = ?1 AND organization_id = ?2 AND project_id = ?3`,
      ).bind(measurementId, org, projectId).first<{ id: string; stage_id: string; measured_on: string; percent: number; author_name: string; tem_posterior: number }>(),
      "Medição",
    );
    const naoEUltima = () => new ApiError(409, "measurement_not_last", "Só a última medição da etapa pode ser desfeita.");
    if (medicao.tem_posterior) throw naoEUltima();
    const resultados = await context.db.batch([
      context.db.prepare(
        `DELETE FROM project_measurements WHERE id = ?1 AND organization_id = ?2 AND project_id = ?3 AND NOT EXISTS (${POSTERIOR})`,
      ).bind(measurementId, org, projectId),
      // O que foi desfeito fica na auditoria: etapa, data, percentual e quem tinha lançado.
      auditoriaSe(context, "NOT EXISTS (SELECT 1 FROM project_measurements WHERE id = ?9)", [measurementId],
        "project_measurement.deleted", "project_measurement", measurementId,
        { projectId, stageId: medicao.stage_id, measuredOn: medicao.measured_on, percent: Number(medicao.percent), authorName: medicao.author_name }),
      avancoStatement(context, projectId, { mesmoSemMedicao: true }),
    ]);
    if (!resultados[0].meta.changes) throw naoEUltima();
    return Response.json({ deleted: true, progressPercent: await progressoDaObra(context, projectId) });
  });
}
