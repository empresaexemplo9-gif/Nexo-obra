import { ApiError, apiRoute, requireModulePermission, requireOrganizationContext } from "@/lib/server/backend";
import { curvaAbc, inconsistencias, resumoPorTipo } from "@/lib/orcamento-analise";
import { carregarLinhas, versaoDaEmpresa } from "@/lib/server/orcamento";

export const dynamic = "force-dynamic";

// Curva ABC, resumo por tipo de custo e inconsistências da versão. Leitura pura: tudo sai
// das linhas gravadas, com a mesma regra de arredondamento do total.
export async function GET(request: Request, route: { params: Promise<{ budgetId: string }> }) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "budgets", "view");
    const { budgetId } = await route.params;
    if (!await versaoDaEmpresa(context.db, budgetId, context.organization.id)) throw new ApiError(404, "not_found", "Orçamento não encontrado.");
    const linhas = await carregarLinhas(context.db, budgetId);
    return Response.json({ abc: curvaAbc(linhas), costTypes: resumoPorTipo(linhas), issues: inconsistencias(linhas) }, { headers: { "Cache-Control": "private, no-store" } });
  });
}
