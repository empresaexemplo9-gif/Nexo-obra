import { z } from "zod";

import {
  avancoFisico, cronogramaFisicoFinanceiro, desvioDaEtapa, percentualPorEtapa, previsaoDeTermino, valorMedido,
  type EtapaCalculo, type MedicaoCalculo,
} from "@/lib/obra";
import { ApiError, ensureFound, type OrganizationContext } from "@/lib/server/backend";
import { usageDayKey } from "@/lib/server/usage";

export const MAX_ETAPAS = 200;

const dia = z.string().date();
const id = z.string().trim().min(1).max(64);

export const etapaNova = z.object({
  name: z.string().trim().min(2).max(160),
  kind: z.enum(["stage", "milestone"]).default("stage"),
  plannedStart: dia.nullable().optional(),
  plannedEnd: dia.nullable().optional(),
  plannedCents: z.number().int().nonnegative().max(100_000_000_000).optional(),
}).strict();

export const etapasDoOrcamento = z.object({ fromBudgetId: id }).strict();

export const etapaEditada = z.object({
  revision: z.number().int().positive(),
  name: z.string().trim().min(2).max(160).optional(),
  kind: z.enum(["stage", "milestone"]).optional(),
  plannedStart: dia.nullable().optional(),
  plannedEnd: dia.nullable().optional(),
  plannedCents: z.number().int().nonnegative().max(100_000_000_000).optional(),
}).strict().refine((valor) => Object.keys(valor).length > 1, "Informe ao menos um campo.");

export const ordemDasEtapas = z.object({ order: z.array(id).min(1).max(MAX_ETAPAS) }).strict();

export const medicaoNova = z.object({
  stageId: id,
  measuredOn: dia,
  // Incremento do período, com até duas casas.
  percent: z.number().positive().max(100).refine((valor) => Math.abs(valor * 100 - Math.round(valor * 100)) < 1e-6, "Use até duas casas decimais."),
  note: z.string().trim().max(500).default(""),
  clientKey: z.string().trim().min(8).max(80),
}).strict();

export const hojeDaObra = (context: OrganizationContext) => usageDayKey(Date.now(), context.organization.timezone);

export type ObraRow = { id: string; name: string; progress_percent: number };

/** A obra precisa ser da empresa da sessão. Fora dela, 404 — nunca "existe, mas não é sua". */
export async function exigirObra(context: OrganizationContext, projectId: string) {
  return ensureFound(
    await context.db.prepare("SELECT id, name, progress_percent FROM projects WHERE id = ?1 AND organization_id = ?2")
      .bind(projectId, context.organization.id).first<ObraRow>(),
    "Projeto",
  );
}

export type EtapaRow = {
  id: string; position: number; name: string; kind: "stage" | "milestone";
  planned_start: string | null; planned_end: string | null; planned_cents: number;
  budget_item_id: string | null; revision: number;
};

export type MedicaoRow = {
  id: string; stage_id: string; stage_name: string; measured_on: string; percent: number;
  note: string; client_key: string; author_name: string; created_at: string; ordem: number;
};

export async function etapasDaObra(context: OrganizationContext, projectId: string) {
  const { results } = await context.db.prepare(
    `SELECT id, position, name, kind, planned_start, planned_end, planned_cents, budget_item_id, revision
     FROM project_stages WHERE organization_id = ?1 AND project_id = ?2 ORDER BY position, created_at, id LIMIT ${MAX_ETAPAS + 50}`,
  ).bind(context.organization.id, projectId).all<EtapaRow>();
  return results;
}

export async function medicoesDaObra(context: OrganizationContext, projectId: string) {
  const { results } = await context.db.prepare(
    `SELECT m.id, m.stage_id, s.name AS stage_name, m.measured_on, m.percent, m.note, m.client_key, m.author_name, m.created_at, m.rowid AS ordem
     FROM project_measurements m
     INNER JOIN project_stages s ON s.id = m.stage_id AND s.organization_id = m.organization_id
     WHERE m.organization_id = ?1 AND m.project_id = ?2
     ORDER BY m.measured_on DESC, m.rowid DESC LIMIT 5000`,
  ).bind(context.organization.id, projectId).all<MedicaoRow>();
  return results;
}

export const etapaParaCalculo = (etapa: EtapaRow): EtapaCalculo => ({
  id: etapa.id, kind: etapa.kind === "milestone" ? "milestone" : "stage",
  plannedStart: etapa.planned_start, plannedEnd: etapa.planned_end, plannedCents: Number(etapa.planned_cents) || 0,
});

export const medicaoParaCalculo = (medicao: MedicaoRow): MedicaoCalculo => ({
  stageId: medicao.stage_id, measuredOn: medicao.measured_on, percent: Number(medicao.percent) || 0,
});

/** Última medição de cada etapa (data mais recente; no empate, a lançada por último). */
export function ultimasPorEtapa(medicoes: MedicaoRow[]) {
  const ultimas = new Map<string, MedicaoRow>();
  for (const medicao of medicoes) {
    const atual = ultimas.get(medicao.stage_id);
    if (!atual || medicao.measured_on > atual.measured_on || (medicao.measured_on === atual.measured_on && medicao.ordem > atual.ordem)) ultimas.set(medicao.stage_id, medicao);
  }
  return ultimas;
}

/**
 * Painel das etapas: avanço por etapa, desvio de prazo, curva e previsão. Valor previsto é
 * dado de orçamento: sem leitura de Orçamentos, os centavos saem nulos e a curva fica só
 * em percentual.
 */
export async function painelDaObra(context: OrganizationContext, projectId: string) {
  const [etapas, medicoes] = await Promise.all([etapasDaObra(context, projectId), medicoesDaObra(context, projectId)]);
  const verValores = context.member.permissions.budgets.view;
  const hoje = hojeDaObra(context);
  const paraCalculo = etapas.map(etapaParaCalculo);
  const medidas = medicoes.map(medicaoParaCalculo);
  const executado = percentualPorEtapa(medidas);
  const ultimas = ultimasPorEtapa(medicoes);
  const curva = cronogramaFisicoFinanceiro(paraCalculo, medidas, hoje);
  const stages = etapas.map((etapa, indice) => {
    const percentual = executado.get(etapa.id) ?? 0;
    const desvio = desvioDaEtapa(paraCalculo[indice], percentual, hoje);
    return {
      id: etapa.id, position: etapa.position, name: etapa.name, kind: paraCalculo[indice].kind,
      plannedStart: etapa.planned_start, plannedEnd: etapa.planned_end,
      plannedCents: verValores ? Number(etapa.planned_cents) || 0 : null,
      measuredCents: verValores ? valorMedido(Number(etapa.planned_cents) || 0, percentual) : null,
      fromBudget: Boolean(etapa.budget_item_id), revision: etapa.revision,
      executedPercent: percentual, remainingPercent: Math.round((100 - percentual) * 100) / 100,
      expectedPercent: desvio.expectedPercent, deviationPercent: desvio.deviationPercent, situation: desvio.situacao,
      lastMeasuredOn: ultimas.get(etapa.id)?.measured_on ?? null,
    };
  });
  return {
    etapas, medicoes,
    resposta: {
      stages,
      progressPercent: avancoFisico(paraCalculo, medidas),
      measurementCount: medicoes.length,
      schedule: {
        hasValues: verValores && curva.hasValues,
        totalPlannedCents: verValores ? curva.totalPlannedCents : null,
        unscheduledStages: curva.unscheduledStages,
        unscheduledCents: verValores ? curva.unscheduledCents : null,
        months: curva.months.map((mes) => verValores ? mes : { ...mes, plannedCents: null, actualCents: null, plannedCumCents: null, actualCumCents: null }),
      },
      forecast: previsaoDeTermino(paraCalculo, medidas, hoje),
      today: hoje,
      canEdit: context.member.permissions.projects.edit,
      canSeeValues: verValores,
      canEditValues: context.member.permissions.budgets.edit,
    },
  };
}

export function medicaoResponse(medicao: MedicaoRow, ultimas: Map<string, MedicaoRow>) {
  return {
    id: medicao.id, stageId: medicao.stage_id, stageName: medicao.stage_name, measuredOn: medicao.measured_on,
    percent: Number(medicao.percent), note: medicao.note, authorName: medicao.author_name, createdAt: medicao.created_at,
    // Só a última medição da etapa pode ser desfeita: o histórico não ganha buracos.
    removable: ultimas.get(medicao.stage_id)?.id === medicao.id,
  };
}

/**
 * Recalcula o avanço da obra dentro do próprio lote: média das etapas ponderada pelo valor
 * previsto (pesos iguais quando nenhuma tem valor; marco não pesa). É a mesma regra de
 * `avancoFisico` em lib/obra.ts, escrita em SQL para valer junto com a escrita. Por padrão
 * só mexe em obra que já tem medição: antes disso o avanço informado à mão continua valendo.
 */
export function avancoStatement(context: OrganizationContext, projectId: string, opcoes: { mesmoSemMedicao?: boolean } = {}) {
  const calculo = `(SELECT CAST(ROUND(CASE WHEN SUM(e.peso) > 0 THEN SUM(e.peso * e.feito) * 1.0 / SUM(e.peso) ELSE AVG(e.feito) END) AS INTEGER) FROM (
      SELECT MAX(s.planned_cents, 0) AS peso,
        MIN(100.0, COALESCE((SELECT SUM(m.percent) FROM project_measurements m WHERE m.stage_id = s.id AND m.organization_id = ?2), 0)) AS feito
      FROM project_stages s WHERE s.project_id = ?1 AND s.organization_id = ?2 AND s.kind = 'stage') e)`;
  return context.db.prepare(
    `UPDATE projects SET progress_percent = MAX(0, MIN(100, COALESCE(${calculo}, 0))), progress = MAX(0, MIN(100, COALESCE(${calculo}, 0))), updated_at = CURRENT_TIMESTAMP
     WHERE id = ?1 AND organization_id = ?2
       AND EXISTS (SELECT 1 FROM project_stages s WHERE s.project_id = ?1 AND s.organization_id = ?2 AND s.kind = 'stage')
       AND (?3 = 1 OR EXISTS (SELECT 1 FROM project_measurements m WHERE m.project_id = ?1 AND m.organization_id = ?2))`,
  ).bind(projectId, context.organization.id, opcoes.mesmoSemMedicao ? 1 : 0);
}

/**
 * Auditoria que só é gravada se a escrita do mesmo lote aconteceu. `condicao` é um trecho
 * SQL que usa ?9 em diante. Sem isso, uma escrita recusada pela própria cláusula WHERE
 * (soma acima de 100, revisão defasada) deixaria registro de algo que não ocorreu.
 */
export function auditoriaSe(
  context: OrganizationContext, condicao: string, valores: unknown[],
  action: string, entityType: string, entityId: string, metadata: Record<string, unknown> = {},
) {
  return context.db.prepare(
    `INSERT INTO audit_events (id, organization_id, actor_user_id, action, entity_type, entity_id, metadata_json, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE ${condicao}`,
  ).bind(crypto.randomUUID(), context.organization.id, context.member.externalUserId, action, entityType, entityId, JSON.stringify(metadata), Date.now(), ...valores);
}

export function validarPeriodoDaEtapa(inicio: string | null, fim: string | null) {
  if (inicio && fim && inicio > fim) throw new ApiError(400, "invalid_period", "O fim previsto não pode ser anterior ao início.");
}

export async function progressoDaObra(context: OrganizationContext, projectId: string) {
  const obra = await context.db.prepare("SELECT progress_percent FROM projects WHERE id = ?1 AND organization_id = ?2")
    .bind(projectId, context.organization.id).first<{ progress_percent: number }>();
  return Number(obra?.progress_percent ?? 0);
}
