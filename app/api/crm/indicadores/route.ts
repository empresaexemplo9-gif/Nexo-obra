import { z } from "zod";

import { buildIndicators } from "@/lib/crm-indicadores";
import { apiRoute, requireModulePermission, requireOrganizationContext, validationError } from "@/lib/server/backend";

export const dynamic = "force-dynamic";

// Indicadores comerciais da empresa da sessão, calculados no banco sobre todas as
// oportunidades — sem o limite da listagem do funil.
//
// Critério, o mesmo em todos os blocos:
// - "aberta" é a situação de agora (o funil é uma fotografia, não tem período);
// - "encerrada" (ganha ou perdida) entra quando a data de encerramento cai no período.
//   A data de encerramento é a da última mudança de etapa registrada no histórico; em
//   oportunidade antiga, sem histórico, vale a última atualização.
// As datas são comparadas pelo dia em UTC, como estão gravadas.

const querySchema = z.object({
  desde: z.string().date("Use a data no formato AAAA-MM-DD.").optional(),
  ate: z.string().date("Use a data no formato AAAA-MM-DD.").optional(),
}).superRefine((value, issue) => {
  if (value.desde && value.ate && value.desde > value.ate) {
    issue.addIssue({ code: "custom", path: ["ate"], message: "O fim do período vem depois do início." });
  }
});

// ?1 empresa, ?2 início (ou NULL), ?3 fim (ou NULL).
const scope = `WITH base AS (
    SELECT o.id, o.stage, o.estimated_value_cents AS value_cents, o.probability_percent, o.owner_member_id,
      o.next_action_at, o.lost_reason, o.source, o.created_at,
      CASE WHEN o.stage IN ('won', 'lost') THEN COALESCE(
        (SELECT MAX(a.occurred_at) FROM crm_activities a
          WHERE a.opportunity_id = o.id AND a.organization_id = o.organization_id AND a.kind = 'stage_change'),
        o.updated_at) END AS closed_at
    FROM crm_opportunities o WHERE o.organization_id = ?1
  ), escopo AS (
    SELECT *, CAST(ROUND(value_cents * probability_percent / 100.0) AS INTEGER) AS weighted_cents FROM base
    WHERE stage NOT IN ('won', 'lost')
       OR ((?2 IS NULL OR substr(closed_at, 1, 10) >= ?2) AND (?3 IS NULL OR substr(closed_at, 1, 10) <= ?3))
  )`;

const openCase = "CASE WHEN stage NOT IN ('won', 'lost') THEN 1 ELSE 0 END";
const wonCase = "CASE WHEN stage = 'won' THEN 1 ELSE 0 END";
const lostCase = "CASE WHEN stage = 'lost' THEN 1 ELSE 0 END";
const wonValue = "CASE WHEN stage = 'won' THEN value_cents ELSE 0 END";

export async function GET(request: Request) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "crm", "view");
    const url = new URL(request.url);
    const parsed = querySchema.safeParse({
      desde: url.searchParams.get("desde") || undefined,
      ate: url.searchParams.get("ate") || undefined,
    });
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const { desde = null, ate = null } = parsed.data;
    const run = <T>(sql: string) => context.db.prepare(`${scope} ${sql}`).bind(context.organization.id, desde, ate).all<T>();

    const [stages, closed, lossReasons, sources, owners, forecastRows] = await Promise.all([
      run<{ stage: string; count: number; value_cents: number; weighted_cents: number }>(
        `SELECT stage, COUNT(*) AS count, COALESCE(SUM(value_cents), 0) AS value_cents, COALESCE(SUM(weighted_cents), 0) AS weighted_cents
         FROM escopo GROUP BY stage`),
      run<{ won: number; lost: number; won_value_cents: number; won_cycle_days: number | null }>(
        `SELECT COALESCE(SUM(${wonCase}), 0) AS won, COALESCE(SUM(${lostCase}), 0) AS lost, COALESCE(SUM(${wonValue}), 0) AS won_value_cents,
           SUM(CASE WHEN stage = 'won' THEN julianday(closed_at) - julianday(created_at) END) AS won_cycle_days
         FROM escopo`),
      run<{ reason: string; count: number; value_cents: number }>(
        `SELECT MIN(TRIM(COALESCE(lost_reason, ''))) AS reason, COUNT(*) AS count, COALESCE(SUM(value_cents), 0) AS value_cents
         FROM escopo WHERE stage = 'lost' GROUP BY lower(TRIM(COALESCE(lost_reason, ''))) ORDER BY count DESC, value_cents DESC, reason LIMIT 50`),
      run<{ source: string; open: number; won: number; lost: number; won_value_cents: number }>(
        `SELECT MIN(TRIM(COALESCE(source, ''))) AS source, SUM(${openCase}) AS open, SUM(${wonCase}) AS won, SUM(${lostCase}) AS lost,
           SUM(${wonValue}) AS won_value_cents
         FROM escopo GROUP BY lower(TRIM(COALESCE(source, ''))) ORDER BY COUNT(*) DESC, source LIMIT 50`),
      run<{ owner_member_id: string | null; owner_name: string | null; open: number; won: number; lost: number; won_value_cents: number }>(
        `SELECT e.owner_member_id, MIN(m.name) AS owner_name, SUM(${openCase}) AS open, SUM(${wonCase}) AS won, SUM(${lostCase}) AS lost,
           SUM(${wonValue}) AS won_value_cents
         FROM escopo e LEFT JOIN members m ON m.id = e.owner_member_id AND m.organization_id = ?1
         GROUP BY e.owner_member_id ORDER BY won_value_cents DESC, open DESC, owner_name LIMIT 100`),
      run<{ month: string | null; count: number; weighted_cents: number }>(
        `SELECT CASE WHEN next_action_at IS NULL OR next_action_at = '' THEN NULL ELSE substr(next_action_at, 1, 7) END AS month,
           COUNT(*) AS count, COALESCE(SUM(weighted_cents), 0) AS weighted_cents
         FROM escopo WHERE stage NOT IN ('won', 'lost') GROUP BY month ORDER BY month`),
    ]);

    const summary = closed.results[0];
    const indicators = buildIndicators({
      stages: stages.results.map((row) => ({ stage: row.stage, count: Number(row.count), valueCents: Number(row.value_cents), weightedCents: Number(row.weighted_cents) })),
      closed: {
        won: Number(summary?.won ?? 0), lost: Number(summary?.lost ?? 0), wonValueCents: Number(summary?.won_value_cents ?? 0),
        wonCycleDaysSum: summary?.won_cycle_days === null || summary?.won_cycle_days === undefined ? null : Number(summary.won_cycle_days),
      },
      lossReasons: lossReasons.results.map((row) => ({ reason: row.reason ?? "", count: Number(row.count), valueCents: Number(row.value_cents) })),
      sources: sources.results.map((row) => ({ source: row.source ?? "", open: Number(row.open), won: Number(row.won), lost: Number(row.lost), wonValueCents: Number(row.won_value_cents) })),
      owners: owners.results.map((row) => ({
        ownerMemberId: row.owner_member_id, ownerName: row.owner_name,
        open: Number(row.open), won: Number(row.won), lost: Number(row.lost), wonValueCents: Number(row.won_value_cents),
      })),
      forecast: forecastRows.results.map((row) => ({ month: row.month, count: Number(row.count), weightedCents: Number(row.weighted_cents) })),
    });
    return Response.json({ period: { desde, ate }, ...indicators }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
