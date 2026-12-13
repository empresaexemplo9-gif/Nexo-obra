import { avancoFisico, percentualPorEtapa, valorMedido } from "@/lib/obra";
import { apiRoute, requireModulePermission, requireOrganizationContext } from "@/lib/server/backend";
import { etapaParaCalculo, etapasDaObra, exigirObra, medicaoParaCalculo, medicoesDaObra } from "@/lib/server/obra";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ projectId: string }> };

// Previsto × realizado de custo da obra. Cada bloco só sai para quem lê o módulo dono do
// dado; sem acesso o bloco vem nulo, e sem orçamento aprovado o previsto vem nulo com motivo.
export async function GET(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "projects", "view");
    const { projectId } = await route.params;
    await exigirObra(context, projectId);
    const org = context.organization.id;
    const verOrcamento = context.member.permissions.budgets.view;
    const verCompras = context.member.permissions.purchases.view;

    const [etapas, medicoes] = await Promise.all([etapasDaObra(context, projectId), medicoesDaObra(context, projectId)]);
    const paraCalculo = etapas.map(etapaParaCalculo);
    const medidas = medicoes.map(medicaoParaCalculo);
    const executado = percentualPorEtapa(medidas);
    const servicos = paraCalculo.filter((etapa) => etapa.kind === "stage");
    const physical = {
      stages: servicos.length,
      measurements: medicoes.length,
      progressPercent: servicos.length ? avancoFisico(paraCalculo, medidas) : null,
      // Valor é dado de orçamento.
      plannedCents: verOrcamento ? servicos.reduce((soma, etapa) => soma + etapa.plannedCents, 0) : null,
      measuredCents: verOrcamento ? servicos.reduce((soma, etapa) => soma + valorMedido(etapa.plannedCents, executado.get(etapa.id) ?? 0), 0) : null,
    };

    let budget: null | { approved: null | { id: string; code: string; version: number; directCostCents: number; totalCents: number; approvedAt: string | null }; reason: string | null } = null;
    if (verOrcamento) {
      const aprovado = await context.db.prepare(
        `SELECT id, code, version, direct_cost_cents, total_cents, approved_at FROM budget_versions
         WHERE organization_id = ?1 AND project_id = ?2 AND status = 'approved'
         ORDER BY COALESCE(approved_at, '') DESC, version DESC, updated_at DESC LIMIT 1`,
      ).bind(org, projectId).first<{ id: string; code: string; version: number; direct_cost_cents: number; total_cents: number; approved_at: string | null }>();
      budget = aprovado
        ? { approved: { id: aprovado.id, code: aprovado.code, version: aprovado.version, directCostCents: Number(aprovado.direct_cost_cents), totalCents: Number(aprovado.total_cents), approvedAt: aprovado.approved_at }, reason: null }
        : { approved: null, reason: "Esta obra ainda não tem orçamento aprovado." };
    }

    let purchases: null | { committedCents: number; committedCount: number; committedWithoutValue: number; toBuyCount: number } = null;
    if (verCompras) {
      const compras = await context.db.prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status IN ('comprado', 'em_entrega', 'entregue') THEN purchased_total_cents END), 0) AS comprometido,
           COALESCE(SUM(CASE WHEN status IN ('comprado', 'em_entrega', 'entregue') THEN 1 ELSE 0 END), 0) AS comprados,
           COALESCE(SUM(CASE WHEN status IN ('comprado', 'em_entrega', 'entregue') AND purchased_total_cents IS NULL THEN 1 ELSE 0 END), 0) AS sem_valor,
           COALESCE(SUM(CASE WHEN status IN ('a_orcar', 'a_comprar') THEN 1 ELSE 0 END), 0) AS a_comprar
         FROM purchase_requests WHERE organization_id = ?1 AND project_id = ?2`,
      ).bind(org, projectId).first<{ comprometido: number; comprados: number; sem_valor: number; a_comprar: number }>();
      purchases = {
        committedCents: Number(compras?.comprometido ?? 0), committedCount: Number(compras?.comprados ?? 0),
        committedWithoutValue: Number(compras?.sem_valor ?? 0), toBuyCount: Number(compras?.a_comprar ?? 0),
      };
    }

    return Response.json({
      physical, budget, purchases,
      // Saldo do custo direto previsto depois das compras fechadas. Só existe com os dois lados.
      directCostBalanceCents: budget?.approved && purchases ? budget.approved.directCostCents - purchases.committedCents : null,
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
