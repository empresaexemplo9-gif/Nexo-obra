import { ApiError, apiRoute, ensureFound, requireModulePermission, requireOrganizationContext, validationError } from "@/lib/server/backend";
import { compararVersoes } from "@/lib/orcamento-analise";
import { budgetResponse, budgetSelect, type BudgetRow } from "@/lib/server/budgets-records";
import { carregarLinhas } from "@/lib/server/orcamento";

export const dynamic = "force-dynamic";

// Compara esta versão com outra (`?with=`), que serve de base. As duas precisam ser da
// empresa da sessão; a de outra empresa responde 404, igual a uma que não existe.
export async function GET(request: Request, route: { params: Promise<{ budgetId: string }> }) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "budgets", "view");
    const { budgetId } = await route.params;
    const baseId = new URL(request.url).searchParams.get("with")?.trim() ?? "";
    if (!baseId || baseId.length > 64) throw validationError({ with: ["Informe a versão de comparação."] });
    if (baseId === budgetId) throw new ApiError(400, "same_budget", "Escolha outra versão para comparar.");
    const versao = (id: string) => context.db.prepare(`${budgetSelect} WHERE b.id = ?1 AND b.organization_id = ?2`).bind(id, context.organization.id).first<BudgetRow>();
    const current = ensureFound(await versao(budgetId), "Orçamento");
    const base = ensureFound(await versao(baseId), "Orçamento de comparação");
    const comparison = compararVersoes(await carregarLinhas(context.db, base.id), await carregarLinhas(context.db, current.id));
    return Response.json({ base: budgetResponse(base), current: budgetResponse(current), comparison }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
