import { z } from "zod";

import { ApiError, apiRoute, auditStatement, jsonBody, requireModulePermission, requireOrganizationContext, validationError, requireFerramenta } from "@/lib/server/backend";
import { TIPOS_DE_CUSTO } from "@/lib/orcamento-analise";
import { carregarLinhas, fatorDePreco, LIMITE_DE_LINHAS, MENSAGEM_TRAVADO, rascunhoDaEmpresa, recalcularTotais, versaoDaEmpresa } from "@/lib/server/orcamento";

export const dynamic = "force-dynamic";

const itemSchema = z.object({
  // "group" é a etapa do orçamento: só tem descrição e soma os itens filhos.
  kind: z.enum(["item", "group"]).default("item"),
  parentItemId: z.string().trim().min(1).max(64).nullable().optional(),
  code: z.string().trim().max(40).nullable().optional(),
  description: z.string().trim().min(2).max(300),
  unit: z.string().trim().min(1).max(16).default("un"),
  quantity: z.number().nonnegative().max(1_000_000).default(1),
  unitCostCents: z.number().int().nonnegative().max(100_000_000_000).default(0),
  unitPriceCents: z.number().int().nonnegative().max(100_000_000_000).nullable().optional(),
  costType: z.enum(TIPOS_DE_CUSTO).default("servico"),
  calcMemory: z.string().trim().max(2000).default(""),
  source: z.enum(["manual", "library", "sinapi", "goinfra"]).default("manual"),
  sourceReference: z.string().trim().max(180).nullable().optional(),
});
const bulkSchema = z.object({ items: z.array(itemSchema).min(1).max(200) });

type RouteContext = { params: Promise<{ budgetId: string }> };

export async function GET(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireModulePermission(context, "budgets", "view");
    const { budgetId } = await route.params;
    if (!await versaoDaEmpresa(context.db, budgetId, context.organization.id)) throw new ApiError(404, "not_found", "Orçamento não encontrado.");
    const items=await carregarLinhas(context.db, budgetId);
    if(new URL(request.url).searchParams.get("compras")==="1"){
      requireModulePermission(context,"purchases","view");requireFerramenta(context,"purchases");requireFerramenta(context,"budgets");
      const used=await context.db.prepare(`SELECT pi.budget_item_id AS id, pr.number FROM purchase_request_items pi
        JOIN purchase_requests pr ON pr.id=pi.request_id AND pr.organization_id=pi.organization_id
        JOIN budget_items bi ON bi.id=pi.budget_item_id WHERE pi.organization_id=?1 AND bi.budget_version_id=?2 AND pr.status<>'cancelado'`)
        .bind(context.organization.id,budgetId).all<{id:string;number:number}>();
      return Response.json({items,ordered:Object.fromEntries(used.results.map(r=>[r.id,r.number]))});
    }
    return Response.json({items});
  });
}

export async function POST(request: Request, route: RouteContext) {
  return apiRoute(async () => {
    const context = await requireOrganizationContext(request);
    requireFerramenta(context, "budgets");
    requireModulePermission(context, "budgets", "edit");
    const { budgetId } = await route.params;
    const budget = await versaoDaEmpresa(context.db, budgetId, context.organization.id);
    if (!budget) throw new ApiError(404, "not_found", "Orçamento não encontrado.");
    if (budget.status !== "draft") throw new ApiError(409, "budget_locked", MENSAGEM_TRAVADO);
    const parsed = bulkSchema.safeParse(await jsonBody(request));
    if (!parsed.success) throw validationError(parsed.error.flatten().fieldErrors);
    const current = await context.db.prepare("SELECT COALESCE(MAX(sort_order), -1) AS max_order, COUNT(*) AS total FROM budget_items WHERE budget_version_id = ?1").bind(budgetId).first<{ max_order: number; total: number }>();
    if ((current?.total ?? 0) + parsed.data.items.length > LIMITE_DE_LINHAS) throw new ApiError(400, "budget_too_large", `Uma versão comporta até ${LIMITE_DE_LINHAS.toLocaleString("pt-BR")} linhas.`);
    // A etapa de destino precisa ser uma etapa desta mesma versão.
    const pais = [...new Set(parsed.data.items.filter((item) => item.kind === "item" && item.parentItemId).map((item) => item.parentItemId!))];
    for (const pai of pais) {
      const grupo = await context.db.prepare("SELECT id FROM budget_items WHERE id = ?1 AND budget_version_id = ?2 AND kind = 'group'").bind(pai, budgetId).first();
      if (!grupo) throw new ApiError(400, "invalid_parent", "A etapa escolhida não pertence a este orçamento.");
    }
    const factor = fatorDePreco(budget.bdi_percent, budget.margin_percent);
    const statements = parsed.data.items.map((item, index) => {
      const group = item.kind === "group";
      const unitPrice = group ? 0 : item.unitPriceCents ?? Math.round(item.unitCostCents * factor);
      // Só entra em rascunho: o status é conferido no próprio INSERT, e não antes dele, para
      // o item não cair numa versão enviada um instante antes (que deveria estar imutável).
      // A etapa é relida no INSERT: se ela sumiu no meio do caminho, o item entra solto.
      return context.db.prepare(`INSERT INTO budget_items (id, budget_version_id, parent_item_id, sort_order, code, description, unit, quantity, unit_cost_cents, unit_price_cents, source, source_reference, kind, cost_type, calc_memory)
        SELECT ?1, ?2, (SELECT id FROM budget_items WHERE id = ?3 AND budget_version_id = ?2 AND kind = 'group'), ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15
        WHERE ${rascunhoDaEmpresa("?2", "?16")}`).bind(
        crypto.randomUUID(), budgetId, group ? null : item.parentItemId ?? null, (current?.max_order ?? -1) + index + 1,
        group ? null : item.code || null, item.description, group ? "" : item.unit, group ? 1 : item.quantity, group ? 0 : item.unitCostCents, unitPrice,
        group ? "manual" : item.source, group ? null : item.sourceReference ?? null, item.kind, item.costType, group ? "" : item.calcMemory, context.organization.id);
    });
    statements.push(recalcularTotais(context.db, budgetId, context.organization.id));
    statements.push(auditStatement(context, "budget.items_added", "budget", budgetId, { count: parsed.data.items.length }));
    const results = await context.db.batch(statements);
    if (!results[0]?.meta?.changes) throw new ApiError(409, "budget_locked", MENSAGEM_TRAVADO);
    return Response.json({ items: await carregarLinhas(context.db, budgetId) }, { status: 201 });
  });
}
