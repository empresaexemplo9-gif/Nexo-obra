import { ApiError, apiRoute, ensureFound, requireModulePermission, requireOrganizationContext } from "@/lib/server/backend";
import { lerComposicaoBdi } from "@/lib/orcamento-bdi";
import { budgetSelect, type BudgetRow } from "@/lib/server/budgets-records";
import { carregarLinhas } from "@/lib/server/orcamento";
import { exportarOrcamentoXlsx } from "@/lib/server/orcamento-xlsx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const situacao: Record<string, string> = { draft: "Rascunho", sent: "Enviado", approved: "Aprovado", rejected: "Recusado", archived: "Arquivado" };

export async function GET(request: Request, route: { params: Promise<{ budgetId: string }> }) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "budgets", "view");
    const { budgetId } = await route.params;
    const budget = ensureFound(await context.db.prepare(`${budgetSelect} WHERE b.id = ?1 AND b.organization_id = ?2`).bind(budgetId, context.organization.id).first<BudgetRow>(), "Orçamento");
    const linhas = await carregarLinhas(context.db, budgetId);
    let bytes: ExcelBuffer;
    try {
      bytes = await exportarOrcamentoXlsx({
        code: budget.code, version: budget.version, projectName: budget.project_name, organizationName: context.organization.name, statusLabel: situacao[budget.status] ?? budget.status,
        bdiPercent: budget.bdi_percent, marginPercent: budget.margin_percent, bdiBreakdown: lerComposicaoBdi(budget.bdi_breakdown_json),
      }, linhas);
    } catch { throw new ApiError(422, "xlsx_export", "Não foi possível gerar a planilha deste orçamento."); }
    const nome = `orcamento-${budget.code}-v${budget.version}.xlsx`;
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="orcamento.xlsx"; filename*=UTF-8''${encodeURIComponent(nome)}`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  });
}

type ExcelBuffer = Awaited<ReturnType<typeof exportarOrcamentoXlsx>>;
