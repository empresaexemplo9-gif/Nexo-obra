import { z } from "zod";

import { ApiError, apiRoute, auditStatement, jsonBody, requireFerramenta, requireModulePermission, requireOrganizationContext, validationError } from "@/lib/server/backend";
import { TIPOS_DE_CUSTO } from "@/lib/orcamento-analise";
import { carregarLinhas, fatorDePreco, MENSAGEM_TRAVADO, rascunhoDaEmpresa, recalcularTotais, versaoDaEmpresa } from "@/lib/server/orcamento";

export const dynamic = "force-dynamic";

const updateItemSchema = z.object({
  code: z.string().trim().max(40).nullable().optional(),
  description: z.string().trim().min(2).max(300).optional(),
  unit: z.string().trim().min(1).max(16).optional(),
  quantity: z.number().nonnegative().max(1_000_000).optional(),
  unitCostCents: z.number().int().nonnegative().max(100_000_000_000).optional(),
  // null devolve o preço ao automático: custo × (1 + BDI) × (1 + margem).
  unitPriceCents: z.number().int().nonnegative().max(100_000_000_000).nullable().optional(),
  costType: z.enum(TIPOS_DE_CUSTO).optional(),
  calcMemory: z.string().trim().max(2000).optional(),
  // null tira o item da etapa.
  parentItemId: z.string().trim().min(1).max(64).nullable().optional(),
  sortOrder: z.number().int().min(0).max(1_000_000).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Informe ao menos um campo.");

type RouteContext = { params: Promise<{ budgetId: string; itemId: string }> };
type Atual = { takeoff_json:string|null;cost_type:string;unit:string;description:string; id: string; kind: string; unit_cost_cents: number; unit_price_cents: number };

async function rascunhoComItem(request: Request, route: RouteContext) {
  const context = await requireOrganizationContext(request);
  requireFerramenta(context, "budgets");
  requireModulePermission(context, "budgets", "edit");
  const { budgetId, itemId } = await route.params;
  const budget = await versaoDaEmpresa(context.db, budgetId, context.organization.id);
  if (!budget) throw new ApiError(404, "not_found", "Orçamento não encontrado.");
  const item = await context.db.prepare("SELECT id,kind,unit,description,takeoff_json,cost_type,unit_cost_cents,unit_price_cents FROM budget_items WHERE id = ?1 AND budget_version_id = ?2").bind(itemId, budgetId).first<Atual>();
  if (!item) throw new ApiError(404, "not_found", "Item não encontrado.");
  if (budget.status !== "draft") throw new ApiError(409, "budget_locked", MENSAGEM_TRAVADO);
  return { context, budget, item, budgetId, itemId };
}

const mudou = () => new ApiError(409, "budget_changed", "O orçamento mudou em outro acesso. Recarregue para ver a situação atual.");

export async function PATCH(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const { context, budget, item, budgetId, itemId } = await rascunhoComItem(request, route);
    const parsed = updateItemSchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const data = parsed.data;
    const group = item.kind === "group";
    if (group && Object.keys(data).some((field) => field !== "description" && field !== "sortOrder")) {
      throw new ApiError(400, "invalid_group_field", "A etapa só tem nome e posição. Os valores ficam nos itens dela.");
    }
    if (data.parentItemId) {
      const grupo = await context.db.prepare("SELECT id FROM budget_items WHERE id = ?1 AND budget_version_id = ?2 AND kind = 'group'").bind(data.parentItemId, budgetId).first();
      if (!grupo) throw new ApiError(400, "invalid_parent", "A etapa escolhida não pertence a este orçamento.");
    }

    const columns: string[] = [];
    const values: unknown[] = [itemId, budgetId, context.organization.id];
    const add = (column: string, value: unknown) => { values.push(value); columns.push(`${column} = ?${values.length}`); };
    if(item.takeoff_json && data.costType!==undefined && item.cost_type!==data.costType)
      throw new ApiError(409,"takeoff_cost_type","O tipo de custo acompanha o levantamento. Crie uma linha avulsa para mudar a categoria.");
    if(item.takeoff_json && ((data.unit!==undefined && item.unit!==data.unit)||(data.description!==undefined && item.description!==data.description))){
      add("product_id",null);
      add("takeoff_json",JSON.stringify({...JSON.parse(item.takeoff_json),productId:null,edited:true}));
    }
    if (data.code !== undefined) add("code", data.code || null);
    if (data.description !== undefined) add("description", data.description);
    if (data.unit !== undefined) add("unit", data.unit);
    if (data.quantity !== undefined) add("quantity", data.quantity);
    if (data.costType !== undefined) add("cost_type", data.costType);
    if (data.calcMemory !== undefined) add("calc_memory", data.calcMemory);
    if (data.sortOrder !== undefined) add("sort_order", data.sortOrder);
    if (data.unitCostCents !== undefined) add("unit_cost_cents", data.unitCostCents);
    // Preço: o digitado vale; null volta ao automático; e quando só o custo muda, o preço
    // acompanha apenas se ainda era o automático (o preço digitado à mão fica).
    const factor = fatorDePreco(budget.bdi_percent, budget.margin_percent);
    const cost = data.unitCostCents ?? item.unit_cost_cents;
    const automatico = item.unit_price_cents === Math.round(item.unit_cost_cents * factor);
    if (typeof data.unitPriceCents === "number") add("unit_price_cents", data.unitPriceCents);
    else if (data.unitPriceCents === null || (data.unitCostCents !== undefined && automatico)) add("unit_price_cents", Math.round(cost * factor));
    if (data.parentItemId !== undefined) {
      // Relida dentro do UPDATE: só vale uma etapa desta mesma versão.
      values.push(data.parentItemId);
      columns.push(`parent_item_id = (SELECT g.id FROM budget_items g WHERE g.id = ?${values.length} AND g.budget_version_id = ?2 AND g.kind = 'group')`);
    }

    // O status é conferido dentro do próprio UPDATE: enviar o orçamento um instante antes
    // não pode deixar a edição passar.
    const results = await context.db.batch([
      context.db.prepare(`UPDATE budget_items SET ${columns.join(", ")} WHERE id = ?1 AND budget_version_id = ?2 AND ${rascunhoDaEmpresa("?2", "?3")}`).bind(...values),
      recalcularTotais(context.db, budgetId, context.organization.id),
      auditStatement(context, "budget.item_updated", "budget", budgetId, { itemId, fields: Object.keys(data) }),
    ]);
    if (!results[0]?.meta?.changes) throw mudou();
    const items = await carregarLinhas(context.db, budgetId);
    return Response.json({ item: items.find((linha) => linha.id === itemId) ?? null, items });
  });
}

export async function DELETE(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const { context, item, budgetId, itemId } = await rascunhoComItem(request, route);
    // Excluir a etapa não leva os itens junto: eles ficam soltos no orçamento. Apagar
    // serviços orçados por tabela exigiria uma confirmação que a etapa não merece.
    const results = await context.db.batch([
      context.db.prepare(`UPDATE budget_items SET parent_item_id = NULL WHERE parent_item_id = ?1 AND budget_version_id = ?2 AND ${rascunhoDaEmpresa("?2", "?3")}`).bind(itemId, budgetId, context.organization.id),
      context.db.prepare(`DELETE FROM budget_items WHERE id = ?1 AND budget_version_id = ?2 AND ${rascunhoDaEmpresa("?2", "?3")}`).bind(itemId, budgetId, context.organization.id),
      recalcularTotais(context.db, budgetId, context.organization.id),
      auditStatement(context, "budget.item_removed", "budget", budgetId, { itemId, kind: item.kind }),
    ]);
    if (!results[1]?.meta?.changes) throw mudou();
    return Response.json({ deleted: itemId, releasedItems: item.kind === "group" ? results[0]?.meta?.changes ?? 0 : 0, items: await carregarLinhas(context.db, budgetId) });
  });
}
