import {
  ApiError, apiRoute, jsonBody, requireModulePermission, requireOrganizationContext, validationError,
} from "@/lib/server/backend";
import {
  auditoriaSe, avancoStatement, exigirObra, hojeDaObra, medicaoNova, medicaoResponse, medicoesDaObra, progressoDaObra, ultimasPorEtapa,
} from "@/lib/server/obra";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ projectId: string }> };
type Contexto = Awaited<ReturnType<typeof requireOrganizationContext>>;

// Folga para a soma de números de ponto flutuante com duas casas.
const TOLERANCIA = 0.000001;

export async function GET(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "projects", "view");
    const { projectId } = await route.params;
    await exigirObra(context, projectId);
    const medicoes = await medicoesDaObra(context, projectId);
    const ultimas = ultimasPorEtapa(medicoes);
    return Response.json({
      measurements: medicoes.slice(0, 500).map((medicao) => medicaoResponse(medicao, ultimas)),
      total: medicoes.length,
      canEdit: context.member.permissions.projects.edit,
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

async function somaDaEtapa(context: Contexto, stageId: string) {
  const soma = await context.db.prepare("SELECT COALESCE(SUM(percent), 0) AS total FROM project_measurements WHERE stage_id = ?1 AND organization_id = ?2")
    .bind(stageId, context.organization.id).first<{ total: number }>();
  return Math.round(Number(soma?.total ?? 0) * 100) / 100;
}

/** Reenvio com a mesma chave: devolve a medição já gravada, sem medir de novo. */
async function repetida(context: Contexto, projectId: string, data: { clientKey: string; stageId: string; measuredOn: string; percent: number }) {
  const existente = await context.db.prepare(
    "SELECT id, project_id, stage_id, measured_on, percent FROM project_measurements WHERE organization_id = ?1 AND client_key = ?2",
  ).bind(context.organization.id, data.clientKey).first<{ id: string; project_id: string; stage_id: string; measured_on: string; percent: number }>();
  if (!existente) return null;
  const mesma = existente.project_id === projectId && existente.stage_id === data.stageId && existente.measured_on === data.measuredOn && Math.abs(Number(existente.percent) - data.percent) < TOLERANCIA;
  if (!mesma) throw new ApiError(409, "client_key_reused", "Esta chave já foi usada em outra medição. Recarregue a página e lance de novo.");
  return Response.json({
    created: false, id: existente.id,
    stage: { id: data.stageId, executedPercent: await somaDaEtapa(context, data.stageId) },
    progressPercent: await progressoDaObra(context, projectId),
  });
}

export async function POST(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "projects", "edit");
    const { projectId } = await route.params;
    await exigirObra(context, projectId);
    const parsed = medicaoNova.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const data = { ...parsed.data, percent: Math.round(parsed.data.percent * 100) / 100 };
    const org = context.organization.id;
    // A etapa vem do navegador: precisa ser desta obra e desta empresa.
    const etapa = await context.db.prepare("SELECT id, name FROM project_stages WHERE id = ?1 AND organization_id = ?2 AND project_id = ?3")
      .bind(data.stageId, org, projectId).first<{ id: string; name: string }>();
    if (!etapa) throw new ApiError(404, "stage_not_found", "Etapa não encontrada nesta obra.");
    if (data.measuredOn > hojeDaObra(context)) throw validationError({ measuredOn: ["A medição não pode ter data futura."] });

    const reenvio = await repetida(context, projectId, data);
    if (reenvio) return reenvio;

    const id = crypto.randomUUID();
    let resultados;
    try {
      resultados = await context.db.batch([
        // O teto de 100% é conferido na própria instrução: duas medições simultâneas não
        // somam acima do total, porque a segunda já enxerga a primeira.
        context.db.prepare(
          `INSERT INTO project_measurements (id, organization_id, project_id, stage_id, measured_on, percent, note, client_key, author_name, created_at)
           SELECT ?1, ?2, ?3, s.id, ?5, ?6, ?7, ?8, ?9, CURRENT_TIMESTAMP
           FROM project_stages s
           WHERE s.id = ?4 AND s.organization_id = ?2 AND s.project_id = ?3
             AND (SELECT COALESCE(SUM(m.percent), 0) FROM project_measurements m WHERE m.stage_id = s.id AND m.organization_id = ?2) + ?6 <= 100 + ${TOLERANCIA}`,
        ).bind(id, org, projectId, data.stageId, data.measuredOn, data.percent, data.note, data.clientKey, context.user.displayName),
        avancoStatement(context, projectId),
        auditoriaSe(context, "EXISTS (SELECT 1 FROM project_measurements WHERE id = ?9)", [id],
          "project_measurement.created", "project_measurement", id, { projectId, stageId: data.stageId, measuredOn: data.measuredOn, percent: data.percent }),
      ]);
    } catch (error) {
      // Dois envios da mesma chave ao mesmo tempo: o índice único recusa o segundo.
      if (String(error).includes("UNIQUE constraint")) {
        const outro = await repetida(context, projectId, data);
        if (outro) return outro;
      }
      throw error;
    }
    if (!resultados[0].meta.changes) {
      const feito = await somaDaEtapa(context, data.stageId);
      const resta = Math.max(0, Math.round((100 - feito) * 100) / 100);
      throw new ApiError(409, "measurement_over_100", resta > 0
        ? `A etapa já tem ${feito.toLocaleString("pt-BR")}% medidos. Restam ${resta.toLocaleString("pt-BR")}%.`
        : "Esta etapa já está 100% medida.");
    }
    return Response.json({
      created: true, id,
      stage: { id: data.stageId, executedPercent: await somaDaEtapa(context, data.stageId) },
      progressPercent: await progressoDaObra(context, projectId),
    }, { status: 201 });
  });
}
