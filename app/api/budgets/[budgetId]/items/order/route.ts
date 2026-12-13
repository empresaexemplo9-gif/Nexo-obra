import { z } from "zod";

import { ApiError, apiRoute, auditStatement, jsonBody, requireFerramenta, requireModulePermission, requireOrganizationContext, validationError } from "@/lib/server/backend";
import { carregarLinhas, LIMITE_DE_LINHAS, MENSAGEM_TRAVADO, rascunhoDaEmpresa, versaoDaEmpresa } from "@/lib/server/orcamento";

export const dynamic = "force-dynamic";

// Ordem completa das linhas, de cima para baixo. Vai tudo num lote só: trocar duas linhas
// com dois pedidos separados deixaria a ordem pela metade se o segundo falhasse.
const orderSchema = z.object({
  ids: z.array(z.string().trim().min(1).max(64)).min(1).max(LIMITE_DE_LINHAS).refine((ids) => new Set(ids).size === ids.length, "Cada linha só pode aparecer uma vez."),
});

export async function PUT(request: Request, route: { params: Promise<{ budgetId: string }> }) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireFerramenta(context, "budgets");
    requireModulePermission(context, "budgets", "edit");
    const { budgetId } = await route.params;
    const budget = await versaoDaEmpresa(context.db, budgetId, context.organization.id);
    if (!budget) throw new ApiError(404, "not_found", "Orçamento não encontrado.");
    if (budget.status !== "draft") throw new ApiError(409, "budget_locked", MENSAGEM_TRAVADO);
    const parsed = orderSchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    // Linha de outra versão simplesmente não casa com o WHERE; o status vai no próprio UPDATE.
    const results = await context.db.batch([
      ...parsed.data.ids.map((id, index) => context.db.prepare(`UPDATE budget_items SET sort_order = ?1 WHERE id = ?2 AND budget_version_id = ?3 AND ${rascunhoDaEmpresa("?3", "?4")}`).bind(index, id, budgetId, context.organization.id)),
      context.db.prepare("UPDATE budget_versions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?1 AND organization_id = ?2 AND status = 'draft'").bind(budgetId, context.organization.id),
      auditStatement(context, "budget.items_reordered", "budget", budgetId, { count: parsed.data.ids.length }),
    ]);
    if (!results.slice(0, parsed.data.ids.length).some((result) => result?.meta?.changes)) throw new ApiError(409, "budget_changed", "O orçamento mudou em outro acesso. Recarregue para ver a situação atual.");
    return Response.json({ items: await carregarLinhas(context.db, budgetId) });
  });
}
